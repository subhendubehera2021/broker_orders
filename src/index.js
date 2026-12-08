import { BtcLtpDurableObject } from "./durable-objects/btc-ltp.js";
import {
  ADMIN_API_PATHS,
  ADMIN_SESSION_TTL_MS,
  adminSessionCookie,
  adminSessionMatches,
  bytesToBase64Url,
  constantTimeStringEquals,
  jsonResponse,
  signAdminSession,
  validateDeltaOrder
} from "./lib/core.js";
import { getCandles, getLiquiditySwings } from "./services/market-data.js";
import { CANDLES_HTML, DATABASE_HTML, INDEX_HTML, LOGIN_HTML } from "./pages/index.js";

async function reportApiError(env, { endpoint, method, status, message }) {
  try {
    const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
    const response = await stub.fetch(new Request("https://btc-ltp.internal/monitoring/errors/record", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint, method, status, message })
    }));
    if (!response.ok) {
      console.error("Could not record API error in memory", response.status);
    }
  } catch (error) {
    console.error("Could not record API error in memory", error);
  }
}

async function trackApiCall(env, request, call) {
  let response;
  try {
    response = await call();
  } catch (error) {
    await reportApiError(env, {
      endpoint: new URL(request.url).pathname,
      method: request.method,
      status: null,
      message: error instanceof Error ? error.message : "API request failed"
    });
    throw error;
  }
  if (response.status < 400) return response;

  let message = `Request returned HTTP ${response.status}`;
  try {
    const body = await response.clone().json();
    if (typeof body?.error === "string") message = body.error;
  } catch {
    message = `Request returned HTTP ${response.status} with a non-JSON error`;
  }
  await reportApiError(env, {
    endpoint: new URL(request.url).pathname,
    method: request.method,
    status: response.status,
    message
  });
  return response;
}

export { BtcLtpDurableObject };
export {
  applyCandleProfitLock,
  calculateExchangeStopUpdatePrice,
  calculateInitialExchangeStopPrice,
  createInitialProtectiveStopPayload,
  createProtectiveStopUpdatePayload,
  shouldAttemptNewExchangeStopTarget
} from "./lib/core.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/admin/login") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (!expectedToken) {
        return jsonResponse({ error: "Admin password is not configured on this Worker" }, 503);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      if (
        typeof body?.password !== "string" ||
        body.password.length > 1024 ||
        !constantTimeStringEquals(body.password, expectedToken)
      ) {
        return jsonResponse({ error: "Admin password is incorrect" }, 401);
      }
      const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
      const signature = await signAdminSession(expectedToken, expiresAt);
      const session = `${expiresAt}.${bytesToBase64Url(signature)}`;
      return jsonResponse(
        { ok: true },
        200,
        { "set-cookie": adminSessionCookie(session, request, ADMIN_SESSION_TTL_MS / 1000) }
      );
    }

    if (url.pathname === "/api/admin/logout") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      return new Response(null, {
        status: 204,
        headers: {
          "cache-control": "no-store",
          "set-cookie": adminSessionCookie("", request, 0)
        }
      });
    }

    if (url.pathname === "/api/exchange/orders") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "POST" });
      }
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (!expectedToken) {
        return jsonResponse({ error: "Admin password is not configured on this Worker" }, 503);
      }
      if (!await adminSessionMatches(request, expectedToken)) {
        return jsonResponse({ error: "Admin session is missing or expired" }, 401);
      }
      if (!request.headers.get("content-type")?.includes("application/json")) {
        return jsonResponse({ error: "Expected application/json" }, 415);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      const validation = validateDeltaOrder(body, env);
      if (!validation.order) {
        return jsonResponse({ error: validation.error }, 400);
      }

      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(
        new Request(url.origin + "/exchange-order-placement", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(validation.order)
        })
      );
    }

    if (url.pathname === "/api/webhooks/delta/order-updates") {
      if (request.method !== "POST") {
        return jsonResponse(
          { error: "Method not allowed" },
          405,
          { allow: "POST" }
        );
      }

      const expectedToken = env.DELTA_WS_RELAY_TOKEN?.trim();
      if (!expectedToken) {
        return jsonResponse({ error: "Delta WebSocket relay token is not configured" }, 503);
      }
      const authorization = request.headers.get("authorization") ?? "";
      const bearerToken = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1] ?? "";
      if (!constantTimeStringEquals(bearerToken, expectedToken)) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      if (!request.headers.get("content-type")?.includes("application/json")) {
        return jsonResponse({ error: "Expected application/json" }, 415);
      }

      const contentLength = Number(request.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > 65_536) {
        return jsonResponse({ error: "Event payload is too large" }, 413);
      }
      const bodyText = await request.text();
      if (new TextEncoder().encode(bodyText).byteLength > 65_536) {
        return jsonResponse({ error: "Event payload is too large" }, 413);
      }

      let event;
      try {
        event = JSON.parse(bodyText);
      } catch {
        return jsonResponse({ error: "Expected a valid JSON event" }, 400);
      }
      if (!event || typeof event !== "object" || Array.isArray(event) || event.type !== "orders") {
        return jsonResponse({ error: "Expected a Delta orders WebSocket event" }, 400);
      }

      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(
        new Request(url.origin + "/delta-order-update-webhook", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: bodyText
        })
      );
    }

    if (url.pathname === "/login") {
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (expectedToken && await adminSessionMatches(request, expectedToken)) {
        return Response.redirect(new URL("/database", url), 302);
      }
      return new Response(LOGIN_HTML, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "x-frame-options": "DENY",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
        }
      });
    }

    if (url.pathname === "/database") {
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (!expectedToken || !await adminSessionMatches(request, expectedToken)) {
        return Response.redirect(new URL("/login", url), 302);
      }
      return new Response(DATABASE_HTML, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "x-frame-options": "DENY",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
        }
      });
    }

    if (ADMIN_API_PATHS.has(url.pathname)) {
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (!expectedToken) {
        return jsonResponse({ error: "Admin password is not configured on this Worker" }, 503);
      }
      if (!await adminSessionMatches(request, expectedToken)) {
        return jsonResponse({ error: "Admin session is missing or expired" }, 401);
      }
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + url.pathname.replace("/api", "") + url.search, request));
    }

    if (url.pathname === "/api/monitoring/errors") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "GET" });
      }
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/monitoring/errors", request));
    }

    if (url.pathname === "/api/monitoring/errors/clear") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "POST" });
      }
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (!expectedToken) {
        return jsonResponse({ error: "Admin password is not configured on this Worker" }, 503);
      }
      if (!await adminSessionMatches(request, expectedToken)) {
        return jsonResponse({ error: "Sign in as an admin to clear in-memory errors" }, 401);
      }
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/monitoring/errors/clear", request));
    }

    if (url.pathname === "/api/candles") {
      return trackApiCall(env, request, () => getCandles(env));
    }

    if (url.pathname === "/api/liquidity-swings") {
      return trackApiCall(env, request, () => getLiquiditySwings(url, env));
    }

    if (url.pathname === "/api/ltp") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/ltp", request));
    }

    if (url.pathname === "/events") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/events", request));
    }

    if (url.pathname === "/paper" || url.pathname.startsWith("/api/")) {
      return jsonResponse({ error: "Not found" }, 404);
    }

    const page = url.pathname === "/candles" ? CANDLES_HTML : INDEX_HTML;
    return new Response(page, {
      headers: {
        "content-type": "text/html;charset=UTF-8",
        "cache-control": "no-store"
      }
    });
  },

  scheduled(_controller, env, ctx) {
    const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
    ctx.waitUntil((async () => {
      const response = await stub.fetch(new Request("https://btc-ltp.internal/start", {
        method: "POST"
      }));
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`BTCUSD feed startup returned HTTP ${response.status}: ${detail}`);
      }
      await response.body?.cancel();
    })().catch(error => {
      console.error("Scheduled BTCUSD feed startup failed", error);
    }));
  }
};
