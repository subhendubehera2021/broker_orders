import { findLiquiditySwings } from "../liquidity-swings-indicator.js";

const DELTA_API = "https://api.india.delta.exchange";
const DELTA_WS = "wss://public-socket.india.delta.exchange";
const DELTA_DEMO_PRIVATE_WS = "wss://socket-ind.testnet.deltaex.org";
const DELTA_DEMO_ORDER_API = "https://trade.brinto.in/api/delta-demo/orders";
const DELTA_DEMO_PRODUCT_ID = 84;
const DELTA_DEMO_MAX_ORDER_SIZE = 118;
const MIN_INITIAL_STOP_LOSS_PERCENT = 0.05;
const CROSSED_STOP_REBASE_BUFFER_PERCENT = 0.02;
const PAPER_CONFIG = Object.freeze({
  positionSizeBtc: 0.118,
  contractSizeBtc: 0.001,
  leverage: 200
});
const PAPER_STRATEGIES = Object.freeze([
  Object.freeze({
    resolution: "15m",
    pivotLookback: 14,
    refreshIntervalMs: 15 * 60_000,
    breakEvenAtPercent: 0.5,
    trailingStartAtPercent: 0.9,
    trailingDistancePercent: 0.5
  }),
  Object.freeze({
    resolution: "1m",
    pivotLookback: 14,
    refreshIntervalMs: 60_000,
    breakEvenAtPercent: null,
    trailingStartAtPercent: 0.2,
    trailingDistancePercent: 0.2,
    candleBreakevenAtPercent: 0.2,
    candleTrailingStartAtPercent: 0.4,
    candleProfitLockAtPercent: 1,
    candleProfitLockToPercent: 0.85,
    maxInitialStopLossPercent: 0.2
  })
]);
const LEGACY_PAPER_STRATEGIES = Object.freeze([
  Object.freeze({
    ...PAPER_STRATEGIES[1],
    pivotLookback: 7,
    candleBreakevenAtPercent: undefined,
    candleTrailingStartAtPercent: undefined,
    candleProfitLockAtPercent: undefined,
    candleProfitLockToPercent: undefined,
    maxInitialStopLossPercent: undefined
  })
]);
const DEFAULT_PAPER_STRATEGY = PAPER_STRATEGIES[0];
const PAPER_ALARM_MS = 30_000;
const RUNTIME_SNAPSHOT_INTERVAL_MS = 30_000;
const POSITION_SNAPSHOT_INTERVAL_MS = 60_000;
const ADMIN_SESSION_COOKIE = "broker_admin_session";
const ADMIN_SESSION_TTL_MS = 60 * 60 * 1000;
const ADMIN_TABLES = Object.freeze({
  paper_runtime: Object.freeze({ primaryKey: "id", keyType: "number", label: "Paper runtime" }),
  paper_strategy_runtime: Object.freeze({
    primaryKey: "strategy_key",
    keyType: "string",
    label: "Strategy runtime"
  }),
  paper_orders: Object.freeze({ primaryKey: "id", keyType: "string", label: "Orders" }),
  paper_positions: Object.freeze({ primaryKey: "id", keyType: "string", label: "Positions" }),
  paper_trades: Object.freeze({ primaryKey: "id", keyType: "string", label: "Trades" }),
  paper_events: Object.freeze({ primaryKey: "id", keyType: "number", label: "Events" }),
  exchange_order_attempts: Object.freeze({
    primaryKey: "id",
    keyType: "string",
    label: "Demo order attempts",
    orderBy: "created_at"
  })
});
const ADMIN_API_PATHS = new Set([
  "/api/admin/tables",
  "/api/admin/table",
  "/api/admin/row",
  "/api/runtime/control",
  "/api/order-updates/connection"
]);

function paperStrategyKey(strategy) {
  return `${strategy.resolution}_${strategy.pivotLookback}`;
}

function findPaperStrategy(resolution, pivotLookback) {
  return PAPER_STRATEGIES.find(strategy =>
    strategy.resolution === resolution && strategy.pivotLookback === pivotLookback
  ) ?? LEGACY_PAPER_STRATEGIES.find(strategy =>
    strategy.resolution === resolution && strategy.pivotLookback === pivotLookback
  );
}

function paperTradeRemark(side, strategy = DEFAULT_PAPER_STRATEGY) {
  const minutes = Number.parseInt(strategy.resolution, 10);
  return `${side}_${minutes}_${strategy.pivotLookback}`;
}

function latestUnbrokenSwing(swings) {
  return swings.reduce((latest, swing) => {
    if (swing.status === "broken") return latest;
    return !latest || swing.pivotTime > latest.pivotTime ? swing : latest;
  }, null);
}

function constantTimeStringEquals(leftText, rightText) {
  const encoder = new TextEncoder();
  const supplied = encoder.encode(leftText);
  const expected = encoder.encode(rightText);
  let difference = supplied.length ^ expected.length;
  for (let index = 0; index < Math.max(supplied.length, expected.length); index += 1) {
    difference |= (supplied[index] ?? 0) ^ (expected[index] ?? 0);
  }
  return difference === 0;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function base64UrlToBytes(value) {
  try {
    const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    return null;
  }
}

async function signAdminSession(token, expiresAt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`admin-session:${expiresAt}`)
  );
  return new Uint8Array(signature);
}

async function signDeltaWebSocketAuth(apiSecret, timestamp) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(apiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`GET${timestamp}/live`)
  );
  return Array.from(new Uint8Array(signature), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

async function adminSessionMatches(request, expectedToken) {
  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .map(part => part.trim())
    .find(part => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
  if (!cookie) return false;

  const [expiresText, signatureText, ...extra] = cookie
    .slice(ADMIN_SESSION_COOKIE.length + 1)
    .split(".");
  const expiresAt = Number(expiresText);
  const now = Date.now();
  if (
    extra.length ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + ADMIN_SESSION_TTL_MS + 60_000
  ) {
    return false;
  }
  const supplied = base64UrlToBytes(signatureText);
  if (!supplied) return false;
  const expected = await signAdminSession(expectedToken, expiresAt);
  let difference = supplied.length ^ expected.length;
  for (let index = 0; index < Math.max(supplied.length, expected.length); index += 1) {
    difference |= (supplied[index] ?? 0) ^ (expected[index] ?? 0);
  }
  return difference === 0;
}

function validateDeltaDemoOrder(body) {
  const allowedFields = new Set([
    "product_id",
    "product_symbol",
    "client_order_id",
    "size",
    "side",
    "order_type",
    "stop_order_type",
    "stop_price",
    "limit_price",
    "stop_trigger_method",
    "time_in_force",
    "post_only",
    "reduce_only"
  ]);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Expected an order object" };
  }
  if (Object.keys(body).some(key => !allowedFields.has(key))) {
    return { error: "Order contains unsupported fields" };
  }
  if (
    body.client_order_id !== undefined &&
    (typeof body.client_order_id !== "string" ||
      body.client_order_id.length === 0 ||
      body.client_order_id.length > 64)
  ) {
    return { error: "client_order_id must be a non-empty string of at most 64 characters" };
  }
  if (body.product_id !== DELTA_DEMO_PRODUCT_ID || body.product_symbol !== "BTCUSD") {
    return { error: "Only the BTCUSD demo product (id 84) is supported" };
  }
  if (
    !Number.isSafeInteger(body.size) ||
    body.size < 1 ||
    body.size > DELTA_DEMO_MAX_ORDER_SIZE
  ) {
    return { error: `Order size must be an integer from 1 to ${DELTA_DEMO_MAX_ORDER_SIZE}` };
  }
  if (body.side !== "buy" && body.side !== "sell") {
    return { error: "Side must be buy or sell" };
  }
  if (body.order_type !== "limit_order" || body.stop_order_type !== "stop_loss_order") {
    return { error: "Only limit orders with stop_loss_order are supported" };
  }
  for (const field of ["stop_price", "limit_price"]) {
    if (
      typeof body[field] !== "string" ||
      !/^\d+(?:\.\d+)?$/.test(body[field]) ||
      !Number.isFinite(Number(body[field])) ||
      Number(body[field]) <= 0
    ) {
      return { error: `${field} must be a positive decimal string` };
    }
  }
  if (body.stop_trigger_method !== "last_traded_price") {
    return { error: "Only last_traded_price stop triggers are supported" };
  }
  if (body.time_in_force !== "gtc") {
    return { error: "Only gtc time_in_force is supported" };
  }
  if (typeof body.post_only !== "boolean" || typeof body.reduce_only !== "boolean") {
    return { error: "post_only and reduce_only must be booleans" };
  }
  return {
    order: {
      product_id: body.product_id,
      product_symbol: body.product_symbol,
      ...(body.client_order_id === undefined
        ? {}
        : { client_order_id: body.client_order_id }),
      size: body.size,
      side: body.side,
      order_type: body.order_type,
      stop_order_type: body.stop_order_type,
      stop_price: body.stop_price,
      limit_price: body.limit_price,
      stop_trigger_method: body.stop_trigger_method,
      time_in_force: body.time_in_force,
      post_only: body.post_only,
      reduce_only: body.reduce_only
    }
  };
}

export function calculateInitialExchangeStopPrice(
  entryPrice,
  candle,
  isLong,
  maxInitialStopLossPercent
) {
  const candleExtreme = isLong ? candle.low : candle.high;
  let stopPrice = candleExtreme;
  if (maxInitialStopLossPercent !== undefined) {
    const maxLossStop = isLong
      ? entryPrice * (1 - maxInitialStopLossPercent / 100)
      : entryPrice * (1 + maxInitialStopLossPercent / 100);
    const protectiveExtreme = isLong
      ? candleExtreme < entryPrice
      : candleExtreme > entryPrice;
    stopPrice = protectiveExtreme
      ? isLong
        ? Math.max(candleExtreme, maxLossStop)
        : Math.min(candleExtreme, maxLossStop)
      : maxLossStop;
  }

  const minimumDistanceStop = isLong
    ? entryPrice * (1 - MIN_INITIAL_STOP_LOSS_PERCENT / 100)
    : entryPrice * (1 + MIN_INITIAL_STOP_LOSS_PERCENT / 100);
  return isLong
    ? Math.min(stopPrice, minimumDistanceStop)
    : Math.max(stopPrice, minimumDistanceStop);
}

export function calculateExchangeStopUpdatePrice(
  desiredStopPrice,
  activeStopPrice,
  currentPrice,
  isLong
) {
  if (
    !Number.isFinite(desiredStopPrice) ||
    !Number.isFinite(currentPrice) ||
    currentPrice <= 0
  ) {
    return null;
  }

  const crossed = isLong
    ? currentPrice <= desiredStopPrice
    : currentPrice >= desiredStopPrice;
  if (!crossed) {
    return { stopPrice: desiredStopPrice, rebased: false };
  }

  const rebasedStopPrice = currentPrice * (
    isLong
      ? 1 - CROSSED_STOP_REBASE_BUFFER_PERCENT / 100
      : 1 + CROSSED_STOP_REBASE_BUFFER_PERCENT / 100
  );
  const stillTighter = !Number.isFinite(activeStopPrice) || (
    isLong
      ? rebasedStopPrice > activeStopPrice + 1e-9
      : rebasedStopPrice < activeStopPrice - 1e-9
  );
  if (!stillTighter) return null;

  return { stopPrice: rebasedStopPrice, rebased: true };
}

export function applyCandleProfitLock(
  stopPrice,
  entryPrice,
  favorableMovePercent,
  isLong,
  lockAtPercent,
  lockToPercent
) {
  if (
    !Number.isFinite(stopPrice) ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(favorableMovePercent) ||
    !Number.isFinite(lockAtPercent) ||
    !Number.isFinite(lockToPercent) ||
    favorableMovePercent + 1e-9 < lockAtPercent
  ) {
    return stopPrice;
  }

  const lockStopPrice = entryPrice * (
    1 + (isLong ? 1 : -1) * lockToPercent / 100
  );
  return isLong
    ? Math.max(stopPrice, lockStopPrice)
    : Math.min(stopPrice, lockStopPrice);
}

function paperOrderToDeltaDemoOrder(order) {
  const strategy = `${order.resolution}${order.pivot_lookback}`;
  return {
    product_id: DELTA_DEMO_PRODUCT_ID,
    product_symbol: "BTCUSD",
    ...(strategy === "1m14" || strategy === "15m14"
      ? { client_order_id: `${strategy}_${Date.now()}` }
      : {}),
    size: order.contract_count,
    side: order.order_side,
    order_type: "limit_order",
    stop_order_type: "stop_loss_order",
    stop_price: String(order.price),
    limit_price: String(order.price),
    stop_trigger_method: "last_traded_price",
    time_in_force: "gtc",
    post_only: true,
    reduce_only: false
  };
}

function exchangeOrderResponse(value, status, attemptId, logStatus) {
  return jsonResponse(value, status, {
    "x-order-attempt-id": attemptId,
    "x-order-log-status": logStatus
  });
}

function adminSessionCookie(value, request, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${ADMIN_SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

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
      const validation = validateDeltaDemoOrder(body);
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
        const destination = url.searchParams.get("next") === "/paper" ? "/paper" : "/database";
        return Response.redirect(new URL(destination, url), 302);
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

    if (url.pathname === "/order-updates") {
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (!expectedToken || !await adminSessionMatches(request, expectedToken)) {
        return Response.redirect(new URL("/login", url), 302);
      }
      return new Response(ORDER_UPDATES_HTML, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "x-frame-options": "DENY",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"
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

    if (url.pathname === "/api/runtime/status") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "GET" });
      }
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/runtime-status", request));
    }

    if (url.pathname === "/api/candles") {
      return getCandles();
    }

    if (url.pathname === "/api/liquidity-swings") {
      return getLiquiditySwings(url);
    }

    if (url.pathname === "/api/ltp") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/ltp", request));
    }

    if (url.pathname === "/api/paper/state") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/paper-state", request));
    }

    if (url.pathname === "/api/paper/events") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/paper-events", request));
    }

    if (url.pathname === "/events") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/events", request));
    }

    if (url.pathname === "/api/order-updates/events") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "GET" });
      }
      const expectedToken = env.ADMIN_TOKEN?.trim();
      if (!expectedToken) {
        return jsonResponse({ error: "Admin password is not configured on this Worker" }, 503);
      }
      if (!await adminSessionMatches(request, expectedToken)) {
        return jsonResponse({ error: "Admin session is missing or expired" }, 401);
      }
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/order-updates/events", request));
    }

    const page = url.pathname === "/candles"
      ? CANDLES_HTML
      : url.pathname === "/paper"
        ? PAPER_HTML
        : INDEX_HTML;
    return new Response(page, {
      headers: {
        "content-type": "text/html;charset=UTF-8",
        "cache-control": "no-store"
      }
    });
  }
};

async function getCandles() {
  const end = Math.floor(Date.now() / 60_000) * 60;
  const start = end - 24 * 60 * 60;
  const candles = await fetchDeltaCandles("1m", start, end);

  if (!candles) {
    return jsonResponse(
      { error: "Unable to load BTCUSD candle history from Delta Exchange" },
      502
    );
  }

  return jsonResponse({
    symbol: "BTCUSD",
    resolution: "1m",
    start,
    end,
    candles
  });
}

async function getLiquiditySwings(url) {
  const resolution = url.searchParams.get("resolution") ?? "15m";
  const pivotLookback = Number(url.searchParams.get("pivot") ?? 14);
  const allowedResolutions = new Set(["1m", "3m", "5m", "15m"]);
  const allowedPivots = new Set([5, 7, 14]);

  if (!allowedResolutions.has(resolution) || !allowedPivots.has(pivotLookback)) {
    return jsonResponse(
      { error: "Use a resolution of 1m, 3m, 5m, or 15m and a pivot of 5, 7, or 14" },
      400
    );
  }

  const candleSeconds = Number.parseInt(resolution, 10) * 60;
  const end = Math.floor(Date.now() / (candleSeconds * 1000)) * candleSeconds;
  const start = end - 24 * 60 * 60;
  const sourceCandles = await fetchDeltaCandles(resolution, start, end);

  if (!sourceCandles) {
    return jsonResponse(
      { error: `Unable to load ${resolution} BTCUSD history from Delta Exchange` },
      502
    );
  }

  const candles = sourceCandles.map(candle => ({
    time: Number(candle.time),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume)
  }));
  const validCandles = candles.every(candle =>
    Number.isSafeInteger(candle.time) &&
    [candle.open, candle.high, candle.low, candle.close, candle.volume]
      .every(Number.isFinite)
  );

  if (!validCandles) {
    return jsonResponse(
      { error: "Delta Exchange returned invalid 15-minute BTCUSD candles" },
      502
    );
  }

  return jsonResponse({
    symbol: "BTCUSD",
    resolution,
    pivotLookback,
    candleCount: candles.length,
    ...findLiquiditySwings(candles, pivotLookback)
  });
}

async function fetchDeltaCandles(resolution, start, end) {
  const params = new URLSearchParams({
    resolution,
    symbol: "BTCUSD",
    start: String(start),
    end: String(end)
  });
  const response = await fetch(`${DELTA_API}/v2/history/candles?${params}`, {
    headers: {
      accept: "application/json",
      "user-agent": "btc-ltp-dashboard/1.0"
    }
  });

  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    return null;
  }

  const body = await response.json();

  if (!body.success || !Array.isArray(body.result)) {
    return null;
  }

  return body.result
    .filter(candle => Number(candle.time) >= start && Number(candle.time) < end)
    .sort((left, right) => Number(left.time) - Number(right.time));
}

export class BtcLtpDurableObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.engineEnabled = false;
    this.engineEnabledPromise = null;
    this.clients = new Set();
    this.paperClients = new Set();
    this.orderUpdatesClients = new Set();
    this.paperRevision = 0;
    this.socket = null;
    this.keepAliveTimer = null;
    this.reconnectTimer = null;
    this.privateSocket = null;
    this.privateSocketStatus = "off";
    this.privateWebSocketLastError = null;
    this.temporaryPrivateCredentials = null;
    this.privateReconnectTimer = null;
    this.privateReconnectAttempts = 0;
    this.privateHeartbeatTimer = null;
    this.privateHeartbeatAt = 0;
    this.privateCredentialsWarningLogged = false;
    this.startPromise = null;
    this.alarmScheduled = false;
    this.initializeDatabase();
    this.runtime = this.readRuntime();
    this.latest = null;
    this.lastLtpUpdatedAt = 0;
    this.lastPaperLtp = null;
    this.lastRuntimeSnapshotAt = Date.now();
    this.strategyRuntimeCache = new Map(PAPER_STRATEGIES.map(strategy => [
      paperStrategyKey(strategy),
      this.readStrategyRuntime(strategy)
    ]));
    this.pendingEntryCache = new Map(
      this.sql.exec(
        "SELECT * FROM paper_orders WHERE order_type = 'entry' AND status = 'pending'"
      ).toArray().map(order => [order.id, order])
    );
    this.exchangeProtectiveStopCache = new Map(
      this.sql.exec(
        "SELECT * FROM exchange_protective_stops WHERE status = 'active'"
      ).toArray().map(position => [String(position.entry_order_id), position])
    );
    this.lastExchangeStopSnapshotAt = new Map(
      [...this.exchangeProtectiveStopCache.keys()].map(orderId => [orderId, Date.now()])
    );
    this.exchangeStopUpdatesInFlight = new Set();
    this.openPositionCache = new Map(
      this.sql.exec("SELECT * FROM paper_positions WHERE status = 'open'")
        .toArray()
        .map(position => [position.id, position])
    );
    this.persistedStrategyRuntimeCache = new Map(
      [...this.strategyRuntimeCache].map(([key, runtime]) => [key, { ...runtime }])
    );
    this.persistedPositionCache = new Map(
      [...this.openPositionCache].map(([id, position]) => [id, { ...position }])
    );
    this.lastPositionSnapshotAt = new Map(
      [...this.openPositionCache.keys()].map(positionId => [positionId, Date.now()])
    );
    this.persistedRuntimeCandle = {
      candle_start: this.runtime.candle_start,
      candle_open: this.runtime.candle_open,
      candle_high: this.runtime.candle_high,
      candle_low: this.runtime.candle_low,
      candle_close: this.runtime.candle_close
    };
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/delta-order-update-webhook") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "POST" });
      }
      let event;
      try {
        event = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      if (!event || typeof event !== "object" || Array.isArray(event) || event.type !== "orders") {
        return jsonResponse({ error: "Expected a Delta orders WebSocket event" }, 400);
      }
      return this.handleDeltaOrderWebhook(event);
    }

    if (url.pathname === "/exchange-order-placement") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      const validation = validateDeltaDemoOrder(body);
      if (!validation.order) {
        return jsonResponse({ error: validation.error }, 400);
      }
      return this.submitDemoOrder(validation.order);
    }

    if (url.pathname === "/runtime-status") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      const enabled = await this.getEngineEnabled();
      return jsonResponse({
        enabled,
        feed: enabled
          ? this.socket?.readyState === WebSocket.OPEN ? "connected" : "connecting"
          : "off",
        orderUpdates: this.getPrivateWebSocketStatus(),
        ltp: this.latest?.ltp ?? null
      });
    }

    if (url.pathname === "/runtime/control") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      if (typeof body?.enabled !== "boolean") {
        return jsonResponse({ error: "enabled must be a boolean" }, 400);
      }
      await this.setEngineEnabled(body.enabled);
      if (body.enabled) {
        await this.ensureConnected();
      } else {
        await this.stopEngine();
      }
      return jsonResponse({
        enabled: this.engineEnabled,
        feed: this.engineEnabled
          ? this.socket?.readyState === WebSocket.OPEN ? "connected" : "connecting"
          : "off",
        orderUpdates: this.getPrivateWebSocketStatus()
      });
    }

    if (url.pathname === "/order-updates/connection") {
      if (request.method === "GET") {
        await this.getEngineEnabled();
        if (this.engineEnabled || this.privateWebSocketCredentials()) {
          this.connectPrivateWebSocket();
        }
        return jsonResponse(this.privateWebSocketConfiguration());
      }
      if (request.method === "POST") {
        await this.getEngineEnabled();
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Expected a JSON body" }, 400);
        }
        const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
        const apiSecret = typeof body?.apiSecret === "string" ? body.apiSecret.trim() : "";
        if (!apiKey || !apiSecret || apiKey.length > 512 || apiSecret.length > 512) {
          return jsonResponse({ error: "A valid API key and secret are required" }, 400);
        }
        this.setTemporaryPrivateCredentials({ apiKey, apiSecret });
        return jsonResponse(this.privateWebSocketConfiguration());
      }
      if (request.method === "DELETE") {
        await this.getEngineEnabled();
        this.setTemporaryPrivateCredentials(null);
        return jsonResponse(this.privateWebSocketConfiguration());
      }
      return jsonResponse(
        { error: "Method not allowed" },
        405,
        { allow: "GET, POST, DELETE" }
      );
    }

    if (url.pathname === "/admin/tables") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      const tables = Object.entries(ADMIN_TABLES).map(([name, config]) => ({
        name,
        label: config.label,
        primaryKey: config.primaryKey,
        count: this.sql.exec(`SELECT COUNT(*) AS count FROM ${name}`).toArray()[0].count
      }));
      return jsonResponse({ tables });
    }

    if (url.pathname === "/admin/table") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      const tableName = url.searchParams.get("name");
      const config = Object.hasOwn(ADMIN_TABLES, tableName)
        ? ADMIN_TABLES[tableName]
        : null;
      if (!config) return jsonResponse({ error: "Unknown table" }, 400);

      const requestedLimit = Number(url.searchParams.get("limit") ?? "50");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      if (
        !Number.isSafeInteger(requestedLimit) || requestedLimit < 1 ||
        !Number.isSafeInteger(offset) || offset < 0
      ) {
        return jsonResponse({ error: "Invalid pagination values" }, 400);
      }
      const limit = Math.min(requestedLimit, 100);
      const count = this.sql.exec(
        `SELECT COUNT(*) AS count FROM ${tableName}`
      ).toArray()[0].count;
      const columns = this.sql.exec(`PRAGMA table_info(${tableName})`)
        .toArray()
        .map(column => column.name);
      const rows = this.sql.exec(
        `SELECT * FROM ${tableName}
         ORDER BY ${config.orderBy ?? config.primaryKey} DESC, ${config.primaryKey} DESC
         LIMIT ? OFFSET ?`,
        limit,
        offset
      ).toArray();
      return jsonResponse({
        table: tableName,
        primaryKey: config.primaryKey,
        columns,
        rows,
        count,
        limit,
        offset
      });
    }

    if (url.pathname === "/admin/row") {
      if (request.method !== "DELETE") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      const tableName = body?.table;
      const config = Object.hasOwn(ADMIN_TABLES, tableName)
        ? ADMIN_TABLES[tableName]
        : null;
      if (!config) return jsonResponse({ error: "Unknown table" }, 400);
      const rowKey = config.keyType === "number" ? Number(body.id) : body.id;
      if (
        (config.keyType === "number" && !Number.isSafeInteger(rowKey)) ||
        (config.keyType === "string" && (typeof rowKey !== "string" || !rowKey))
      ) {
        return jsonResponse({ error: "Invalid row key" }, 400);
      }

      let deleted = 0;
      this.state.storage.transactionSync(() => {
        deleted = this.sql.exec(
          `DELETE FROM ${tableName} WHERE ${config.primaryKey} = ?`,
          rowKey
        ).rowsWritten;
        if (deleted && tableName === "paper_runtime") {
          this.sql.exec("INSERT OR IGNORE INTO paper_runtime (id) VALUES (1)");
          this.sql.exec(
            `UPDATE paper_runtime
             SET last_ltp = NULL, last_ltp_at = NULL, mark_price = NULL, change_24h = NULL
             WHERE last_ltp IS NOT NULL OR last_ltp_at IS NOT NULL
                OR mark_price IS NOT NULL OR change_24h IS NOT NULL`
          );
        }
        if (deleted && tableName === "paper_strategy_runtime") {
          this.sql.exec(
            "INSERT OR IGNORE INTO paper_strategy_runtime (strategy_key) VALUES (?)",
            rowKey
          );
        }
      });
      if (!deleted) return jsonResponse({ error: "Row not found" }, 404);
      if (tableName === "paper_runtime") {
        this.runtime = this.readRuntime();
        this.latest = null;
        this.lastLtpUpdatedAt = 0;
        this.lastPaperLtp = null;
        this.persistedRuntimeCandle = {
          candle_start: this.runtime.candle_start,
          candle_open: this.runtime.candle_open,
          candle_high: this.runtime.candle_high,
          candle_low: this.runtime.candle_low,
          candle_close: this.runtime.candle_close
        };
      }
      if (tableName === "paper_strategy_runtime") {
        const strategy = PAPER_STRATEGIES.find(
          item => paperStrategyKey(item) === rowKey
        );
        if (strategy) {
          const runtime = this.readStrategyRuntime(strategy);
          this.strategyRuntimeCache.set(rowKey, runtime);
          this.persistedStrategyRuntimeCache.set(rowKey, { ...runtime });
        }
      }
      if (tableName === "paper_orders") {
        this.pendingEntryCache.delete(rowKey);
      }
      if (tableName === "paper_positions") {
        this.openPositionCache.delete(rowKey);
        this.persistedPositionCache.delete(rowKey);
        this.lastPositionSnapshotAt.delete(rowKey);
      }
      this.paperRevision += 1;
      this.broadcastPaperState();
      return jsonResponse({
        deleted: true,
        table: tableName,
        id: rowKey,
        reset: tableName === "paper_runtime" || tableName === "paper_strategy_runtime"
      });
    }

    if (url.pathname === "/ltp") {
      const enabled = await this.getEngineEnabled();
      if (enabled) {
        this.ensureConnected().catch(error => console.error("Paper engine startup failed", error));
      }
      return jsonResponse({
        ...(this.latest ?? { symbol: "BTCUSD" }),
        enabled,
        status: !enabled
          ? "off"
          : this.socket?.readyState === WebSocket.OPEN ? "live" : "connecting",
        orderUpdates: this.getPrivateWebSocketStatus()
      });
    }

    if (url.pathname === "/paper-state") {
      if (await this.getEngineEnabled()) await this.ensureConnected();
      return jsonResponse(this.getPaperState());
    }

    if (url.pathname === "/events") {
      return this.createSseResponse(request);
    }

    if (url.pathname === "/paper-events") {
      return this.createSseResponse(
        request,
        this.paperClients,
        this.paperStateSnapshot()
      );
    }

    if (url.pathname === "/order-updates/events") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "GET" });
      }
      return this.createPrivateWebSocketSseResponse(request);
    }

    return new Response("Not found", { status: 404 });
  }

  async handleDeltaOrderWebhook(event) {
    const now = Date.now();
    const eventOrderId = Number(event.id);
    const filledSize = Number(event.filled_size);
    if (
      event.state === "closed" &&
      event.reduce_only === true &&
      Number.isSafeInteger(eventOrderId) &&
      Number.isSafeInteger(filledSize) &&
      filledSize > 0
    ) {
      const stop = this.sql.exec(
        "SELECT entry_order_id FROM exchange_protective_stops WHERE stop_order_id = ?",
        eventOrderId
      ).toArray()[0];
      if (stop) {
        this.sql.exec(
          "UPDATE exchange_protective_stops SET status = 'closed', updated_at = ? WHERE entry_order_id = ?",
          now,
          stop.entry_order_id
        );
        this.exchangeProtectiveStopCache.delete(String(stop.entry_order_id));
        return jsonResponse({ accepted: true, stopClosed: true }, 202);
      }
      return jsonResponse({ accepted: true, ignored: "unmatched_reduce_only_fill" }, 202);
    }

    if (
      event.state !== "closed" ||
      event.reduce_only !== false ||
      !Number.isSafeInteger(eventOrderId) ||
      !Number.isSafeInteger(filledSize) ||
      filledSize < 1 ||
      filledSize > DELTA_DEMO_MAX_ORDER_SIZE ||
      event.product_id !== DELTA_DEMO_PRODUCT_ID ||
      event.product_symbol !== "BTCUSD" ||
      typeof event.client_order_id !== "string"
    ) {
      return jsonResponse({ accepted: true, ignored: "not_a_filled_entry" }, 202);
    }
    const strategyMatch = /^(1m14|15m14)_\d+$/.exec(event.client_order_id);
    if (!strategyMatch) {
      return jsonResponse({ accepted: true, ignored: "unrecognized_client_order_id" }, 202);
    }
    const strategy = strategyMatch[1] === "1m14" ? PAPER_STRATEGIES[1] : PAPER_STRATEGIES[0];
    if (event.side !== "buy" && event.side !== "sell") {
      return jsonResponse({ error: "Filled order is missing a valid side" }, 400);
    }
    const entryPrice = Number(event.average_fill_price);
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
      return jsonResponse({ error: "Filled order is missing a valid average_fill_price" }, 400);
    }
    if (!await this.getEngineEnabled()) {
      return jsonResponse({ accepted: true, skipped: "paper_engine_off" }, 202);
    }

    const existing = this.sql.exec(
      "SELECT status FROM exchange_protective_stops WHERE entry_order_id = ?",
      eventOrderId
    ).toArray()[0];
    if (existing) {
      return jsonResponse({
        accepted: true,
        duplicate: true,
        stopStatus: existing.status
      }, 202);
    }

    const candle = await this.exchangeEntryCandle(event, strategy);
    if (!candle) {
      return jsonResponse({ error: "Could not load the entry candle for the filled order" }, 502);
    }

    const isLong = event.side === "buy";
    const stopPrice = calculateInitialExchangeStopPrice(
      entryPrice,
      candle,
      isLong,
      strategy.maxInitialStopLossPercent
    );
    if (
      !Number.isFinite(stopPrice) ||
      (isLong ? stopPrice >= entryPrice : stopPrice <= entryPrice)
    ) {
      return jsonResponse({ error: "Entry candle did not produce a protective stop price" }, 422);
    }

    const apiKey = this.env?.DELTA_DEMO_API_KEY?.trim();
    if (!apiKey) {
      return jsonResponse({ error: "Delta demo API key is not configured on this Worker" }, 503);
    }
    let upstream;
    try {
      upstream = await fetch(
        `${DELTA_DEMO_ORDER_API}/${encodeURIComponent(String(eventOrderId))}/stop-loss`,
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "x-api-key": apiKey
          },
          body: JSON.stringify({
            size: filledSize,
            stop_limit_price: String(stopPrice)
          })
        }
      );
    } catch (error) {
      console.error("Delta demo stop-loss request failed", eventOrderId, error);
      return jsonResponse({ error: "Stop-loss gateway request failed" }, 502);
    }

    let responseText;
    try {
      responseText = await upstream.text();
    } catch (error) {
      console.error("Could not read Delta demo stop-loss response", eventOrderId, error);
      return jsonResponse({ error: "Could not read the stop-loss gateway response" }, 502);
    }
    let responseBody;
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      return jsonResponse({ error: "Stop-loss gateway returned invalid JSON" }, 502);
    }
    const stopOrderId = Number(responseBody?.result?.id);
    const sourceOrderId = Number(responseBody?.source_order_id);
    if (
      !upstream.ok ||
      responseBody?.success !== true ||
      !Number.isSafeInteger(stopOrderId) ||
      stopOrderId < 1 ||
      sourceOrderId !== eventOrderId
    ) {
      const error = typeof responseBody?.error === "string"
        ? responseBody.error
        : `Stop-loss gateway returned HTTP ${upstream.status} or an unexpected response`;
      console.error("Delta demo stop-loss was not confirmed", eventOrderId, upstream.status, error);
      return jsonResponse({ error }, 502);
    }

    try {
      this.sql.exec(
        `INSERT INTO exchange_protective_stops (
          entry_order_id, stop_order_id, client_order_id, resolution, pivot_lookback,
          trade_side, size, entry_price, stop_price, desired_stop_price, best_price,
          stop_mode, trail_type, trail_started_candle, last_trail_candle_start,
          next_update_at, last_stop_error, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initial', ?, NULL, NULL, 0, NULL, 'active', ?, ?)`,
        eventOrderId,
        stopOrderId,
        event.client_order_id,
        strategy.resolution,
        strategy.pivotLookback,
        isLong ? "long" : "short",
        filledSize,
        entryPrice,
        stopPrice,
        stopPrice,
        entryPrice,
        strategy.candleTrailingStartAtPercent === undefined ? "percent" : "candle",
        now,
        now
      );
    } catch (error) {
      console.error("Could not record the confirmed Delta demo stop-loss", eventOrderId, error);
      return jsonResponse({ error: "Stop-loss was placed but could not be recorded" }, 500);
    }
    this.exchangeProtectiveStopCache.set(String(eventOrderId), {
      entry_order_id: eventOrderId,
      stop_order_id: stopOrderId,
      client_order_id: event.client_order_id,
      resolution: strategy.resolution,
      pivot_lookback: strategy.pivotLookback,
      trade_side: isLong ? "long" : "short",
      size: filledSize,
      entry_price: entryPrice,
      stop_price: stopPrice,
      desired_stop_price: stopPrice,
      best_price: entryPrice,
      stop_mode: "initial",
      trail_type: strategy.candleTrailingStartAtPercent === undefined ? "percent" : "candle",
      trail_started_candle: null,
      last_trail_candle_start: null,
      next_update_at: 0,
      last_stop_error: null,
      status: "active",
      created_at: now,
      updated_at: now
    });
    this.lastExchangeStopSnapshotAt.set(String(eventOrderId), now);

    return jsonResponse({
      accepted: true,
      stopLoss: {
        status: "active",
        entryOrderId: eventOrderId,
        stopOrderId,
        size: filledSize,
        stopLimitPrice: String(stopPrice)
      }
    }, 202);
  }

  async exchangeEntryCandle(event, strategy) {
    const rawTimestamp = Number(event.timestamp);
    const timestampSeconds = Number.isFinite(rawTimestamp) && rawTimestamp > 0
      ? Math.floor(rawTimestamp > 1e14
        ? rawTimestamp / 1e6
        : rawTimestamp > 1e11
          ? rawTimestamp / 1e3
          : rawTimestamp)
      : Math.floor(Date.parse(event.updated_at ?? event.created_at) / 1000);
    if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return null;

    const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
    const candleStart = Math.floor(timestampSeconds / candleSeconds) * candleSeconds;
    const runtime = this.strategyRuntimeCache.get(paperStrategyKey(strategy));
    if (
      runtime?.candle_start === candleStart &&
      Date.now() - this.lastLtpUpdatedAt <= 30_000 &&
      Number.isFinite(runtime.candle_high) &&
      Number.isFinite(runtime.candle_low)
    ) {
      return { high: runtime.candle_high, low: runtime.candle_low };
    }

    let candles;
    try {
      candles = await fetchDeltaCandles(
        strategy.resolution,
        candleStart,
        candleStart + candleSeconds
      );
    } catch (error) {
      console.error("Could not fetch the filled order's entry candle", error);
      return null;
    }
    const candle = candles?.find(item => Number(item.time) === candleStart);
    if (!candle) return null;
    const high = Number(candle.high);
    const low = Number(candle.low);
    return Number.isFinite(high) && Number.isFinite(low) ? { high, low } : null;
  }

  async submitPendingExchangeOrders(blockedGroups = new Set()) {
    const orders = this.sql.exec(
      `SELECT paper_orders.*
       FROM paper_orders
       LEFT JOIN exchange_order_attempts
         ON exchange_order_attempts.source_order_id = paper_orders.id
       WHERE paper_orders.order_type = 'entry'
         AND paper_orders.status = 'pending'
         AND exchange_order_attempts.id IS NULL
       ORDER BY paper_orders.created_at ASC
       LIMIT 100`
    ).toArray();

    for (const order of orders) {
      if (!this.engineEnabled) return;
      const group = `${order.resolution}:${order.pivot_lookback}:${order.trade_side}`;
      if (blockedGroups.has(group)) {
        console.error(
          "Holding new Delta demo order because a stale order cancellation is unresolved",
          order.id
        );
        continue;
      }
      const response = await this.submitDemoOrder(
        paperOrderToDeltaDemoOrder(order),
        { sourceOrderId: order.id, levelKey: order.level_key }
      );
      if (!response.ok) {
        console.error(
          "Automatic Delta demo order placement failed",
          order.id,
          response.status
        );
      }
    }
  }

  async submitDemoOrder(order, { sourceOrderId = null, levelKey = null } = {}) {
    const attemptId = crypto.randomUUID();
    if (sourceOrderId !== null) {
      const existing = this.sql.exec(
        "SELECT id, status FROM exchange_order_attempts WHERE source_order_id = ?",
        sourceOrderId
      ).toArray()[0];
      if (existing) {
        return exchangeOrderResponse(
          {
            error: "An exchange order attempt already exists for this paper order",
            id: existing.id,
            status: existing.status
          },
          409,
          existing.id,
          "existing"
        );
      }
    }

    const now = Date.now();
    try {
      this.sql.exec(
        `INSERT INTO exchange_order_attempts (
          id, source_order_id, level_key, request_payload, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'submitting', ?, ?)`,
        attemptId,
        sourceOrderId,
        levelKey,
        JSON.stringify(order),
        now,
        now
      );
    } catch (error) {
      console.error("Could not record Delta demo order attempt; order was not sent", error);
      return jsonResponse(
        { error: "Could not record the order attempt; no order was sent" },
        503
      );
    }

    let logStatus = "saved";
    const finalizeAttempt = (
      status,
      httpStatus,
      responsePayload,
      errorMessage,
      exchangeOrderId = null
    ) => {
      try {
        const updated = this.sql.exec(
          `UPDATE exchange_order_attempts
           SET status = ?, http_status = ?, response_payload = ?,
               error_message = ?, exchange_order_id = ?, updated_at = ?
           WHERE id = ? AND status = 'submitting'`,
          status,
          httpStatus,
          responsePayload,
          errorMessage,
          exchangeOrderId,
          Date.now(),
          attemptId
        ).rowsWritten;
        if (!updated) {
          logStatus = "incomplete";
          console.error("Delta demo order attempt record could not be finalized", attemptId);
        }
      } catch (error) {
        logStatus = "incomplete";
        console.error("Could not finalize Delta demo order attempt record", error);
      }
    };

    const apiKey = this.env?.DELTA_DEMO_API_KEY?.trim();
    if (!apiKey) {
      const error = "Delta demo API key is not configured on this Worker";
      finalizeAttempt("error", null, null, error);
      return exchangeOrderResponse({ error, attemptId }, 503, attemptId, logStatus);
    }

    let upstream;
    try {
      upstream = await fetch(DELTA_DEMO_ORDER_API, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-api-key": apiKey
        },
        body: JSON.stringify(order)
      });
    } catch (error) {
      console.error("Delta demo order placement request failed", error);
      finalizeAttempt(
        "unknown",
        null,
        null,
        error instanceof Error ? error.message : "Gateway request failed"
      );
      return exchangeOrderResponse(
        { error: "Gateway request failed; order outcome may be unknown", attemptId },
        502,
        attemptId,
        logStatus
      );
    }

    let responseText;
    try {
      responseText = await upstream.text();
    } catch (error) {
      finalizeAttempt(
        "unknown",
        upstream.status,
        null,
        error instanceof Error ? error.message : "Could not read the gateway response"
      );
      return exchangeOrderResponse(
        { error: "Could not read gateway response; order outcome may be unknown", attemptId },
        502,
        attemptId,
        logStatus
      );
    }

    let responseBody;
    let invalidJson = false;
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      invalidJson = true;
    }
    const success = upstream.ok && !invalidJson && responseBody?.success === true;
    const errorMessage = success
      ? null
      : invalidJson
        ? "Gateway returned a non-JSON response"
        : !upstream.ok
          ? `Gateway returned HTTP ${upstream.status}`
          : typeof responseBody?.error === "string"
            ? responseBody.error
            : "Gateway did not accept the order";
    const exchangeOrderId = Number.isSafeInteger(responseBody?.result?.id) &&
      responseBody.result.id > 0
      ? responseBody.result.id
      : null;
    finalizeAttempt(
      success ? "success" : "error",
      upstream.status,
      responseText,
      errorMessage,
      exchangeOrderId
    );
    if (invalidJson) {
      return exchangeOrderResponse(
        { error: "Delta demo order gateway returned an invalid response", attemptId },
        502,
        attemptId,
        logStatus
      );
    }
    if (!upstream.ok || !success) {
      return exchangeOrderResponse(
        responseBody,
        upstream.ok ? 502 : upstream.status,
        attemptId,
        logStatus
      );
    }
    return exchangeOrderResponse(responseBody, upstream.status, attemptId, logStatus);
  }

  async cancelStaleExchangeOrders() {
    const orders = this.sql.exec(
      `SELECT paper_orders.trade_side, paper_orders.resolution,
              paper_orders.pivot_lookback, exchange_order_attempts.id AS attempt_id,
              exchange_order_attempts.response_payload,
              exchange_order_attempts.exchange_order_id,
              exchange_order_attempts.cancel_status
       FROM paper_orders
       JOIN exchange_order_attempts
         ON exchange_order_attempts.source_order_id = paper_orders.id
       WHERE paper_orders.order_type = 'entry'
         AND paper_orders.status = 'cancelled'
         AND (
           exchange_order_attempts.status IN ('success', 'unknown', 'submitting')
           OR (exchange_order_attempts.status = 'error'
             AND exchange_order_attempts.http_status >= 500)
           OR exchange_order_attempts.exchange_order_id IS NOT NULL
         )
       ORDER BY paper_orders.updated_at ASC`
    ).toArray();
    const blockedGroups = new Set();

    for (const order of orders) {
      const group = `${order.resolution}:${order.pivot_lookback}:${order.trade_side}`;
      if (order.cancel_status === "success" || order.cancel_status === "not_open") continue;
      if (order.cancel_status !== null) {
        blockedGroups.add(group);
        continue;
      }

      let exchangeOrderId = order.exchange_order_id;
      if (!Number.isSafeInteger(exchangeOrderId) && order.response_payload) {
        try {
          const response = JSON.parse(order.response_payload);
          const responseId = response?.result?.id;
          if (Number.isSafeInteger(responseId) && responseId > 0) {
            exchangeOrderId = responseId;
          }
        } catch {
          exchangeOrderId = null;
        }
      }

      if (!Number.isSafeInteger(exchangeOrderId) || exchangeOrderId <= 0) {
        blockedGroups.add(group);
        const detail = "Exchange order ID is unavailable; cancellation could not be confirmed";
        this.sql.exec(
          `UPDATE exchange_order_attempts
           SET cancel_status = 'unknown', cancel_error_message = ?, updated_at = ?
           WHERE id = ? AND cancel_status IS NULL`,
          detail,
          Date.now(),
          order.attempt_id
        );
        console.error("Stale Delta demo order cannot be cancelled", order.attempt_id, detail);
        continue;
      }

      if (!await this.cancelDemoOrder(order.attempt_id, exchangeOrderId)) {
        blockedGroups.add(group);
      }
    }

    return blockedGroups;
  }

  async cancelDemoOrder(attemptId, exchangeOrderId) {
    const claimed = this.sql.exec(
      `UPDATE exchange_order_attempts
       SET exchange_order_id = ?, cancel_status = 'submitting',
           cancel_error_message = NULL, updated_at = ?
       WHERE id = ? AND cancel_status IS NULL`,
      exchangeOrderId,
      Date.now(),
      attemptId
    ).rowsWritten;
    if (!claimed) return false;

    const finalizeCancellation = (
      status,
      httpStatus,
      responsePayload,
      errorMessage
    ) => {
      try {
        const updated = this.sql.exec(
          `UPDATE exchange_order_attempts
           SET cancel_status = ?, cancel_http_status = ?,
               cancel_response_payload = ?, cancel_error_message = ?,
               cancelled_at = ?, updated_at = ?
           WHERE id = ? AND cancel_status = 'submitting'`,
          status,
          httpStatus,
          responsePayload,
          errorMessage,
          status === "success" ? Date.now() : null,
          Date.now(),
          attemptId
        ).rowsWritten;
        if (!updated) {
          console.error("Delta demo cancellation record could not be finalized", attemptId);
          return false;
        }
        return status === "success" || status === "not_open";
      } catch (error) {
        console.error("Could not finalize Delta demo cancellation record", error);
        return false;
      }
    };

    const apiKey = this.env?.DELTA_DEMO_API_KEY?.trim();
    if (!apiKey) {
      const error = "Delta demo API key is not configured on this Worker";
      finalizeCancellation("error", null, null, error);
      return false;
    }

    let upstream;
    try {
      upstream = await fetch(DELTA_DEMO_ORDER_API, {
        method: "DELETE",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-api-key": apiKey
        },
        body: JSON.stringify({
          id: exchangeOrderId,
          product_id: DELTA_DEMO_PRODUCT_ID
        })
      });
    } catch (error) {
      console.error("Delta demo order cancellation request failed", error);
      finalizeCancellation(
        "unknown",
        null,
        null,
        error instanceof Error ? error.message : "Gateway request failed"
      );
      return false;
    }

    let responseText;
    try {
      responseText = await upstream.text();
    } catch (error) {
      finalizeCancellation(
        "unknown",
        upstream.status,
        null,
        error instanceof Error ? error.message : "Could not read the gateway response"
      );
      return false;
    }

    let responseBody;
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      finalizeCancellation(
        "unknown",
        upstream.status,
        responseText,
        "Gateway returned a non-JSON response; cancellation outcome is unknown"
      );
      return false;
    }

    const alreadyNotOpen = upstream.status === 400 &&
      typeof responseBody?.error === "string" &&
      responseBody.error.includes("(open_order_not_found)");
    if (alreadyNotOpen) {
      return finalizeCancellation(
        "not_open",
        upstream.status,
        responseText,
        "Exchange reports the order is not open; proceeding with replacement"
      );
    }

    const result = responseBody?.result;
    const orderSize = Number(result?.size);
    const unfilledSize = Number(result?.unfilled_size);
    const fullyUnfilled = Number.isSafeInteger(orderSize) &&
      Number.isSafeInteger(unfilledSize) &&
      orderSize > 0 &&
      unfilledSize === orderSize;
    const cancelled = upstream.ok &&
      responseBody?.success === true &&
      result?.state === "cancelled" &&
      fullyUnfilled;
    const errorMessage = cancelled
      ? null
      : result?.state === "cancelled" && !fullyUnfilled
        ? "Order cancellation reported a fill or omitted unfilled-size details; replacement is held"
        : typeof responseBody?.error === "string"
          ? responseBody.error
          : result?.state
            ? `Cancellation not confirmed; exchange order state is ${result.state}`
            : `Gateway returned HTTP ${upstream.status} without confirming cancellation`;
    return finalizeCancellation(
      cancelled ? "success" : "error",
      upstream.status,
      responseText,
      errorMessage
    );
  }

  initializeDatabase() {
    const remarkMinute = String(Number.parseInt(DEFAULT_PAPER_STRATEGY.resolution, 10));
    const remarkPivot = String(DEFAULT_PAPER_STRATEGY.pivotLookback);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_runtime (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_ltp REAL,
        last_ltp_at INTEGER,
        mark_price REAL,
        change_24h REAL,
        candle_start INTEGER,
        candle_open REAL,
        candle_high REAL,
        candle_low REAL,
        candle_close REAL,
        last_swing_refresh_at INTEGER
      )`);
    this.sql.exec("INSERT OR IGNORE INTO paper_runtime (id) VALUES (1)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_strategy_runtime (
        strategy_key TEXT PRIMARY KEY,
        candle_start INTEGER,
        candle_open REAL,
        candle_high REAL,
        candle_low REAL,
        candle_close REAL,
        last_swing_refresh_at INTEGER
      )`);
    this.sql.exec(
      `INSERT OR IGNORE INTO paper_strategy_runtime (
        strategy_key, candle_start, candle_open, candle_high, candle_low,
        candle_close, last_swing_refresh_at
      )
      SELECT ?, candle_start, candle_open, candle_high, candle_low,
             candle_close, last_swing_refresh_at
      FROM paper_runtime WHERE id = 1`,
      paperStrategyKey(DEFAULT_PAPER_STRATEGY)
    );
    for (const strategy of PAPER_STRATEGIES.slice(1)) {
      this.sql.exec(
        "INSERT OR IGNORE INTO paper_strategy_runtime (strategy_key) VALUES (?)",
        paperStrategyKey(strategy)
      );
    }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_orders (
        id TEXT PRIMARY KEY,
        level_key TEXT NOT NULL,
        order_type TEXT NOT NULL,
        trade_side TEXT NOT NULL,
        order_side TEXT NOT NULL,
        remark TEXT NOT NULL DEFAULT '',
        resolution TEXT NOT NULL DEFAULT '15m',
        pivot_lookback INTEGER NOT NULL DEFAULT 14,
        price REAL NOT NULL,
        status TEXT NOT NULL,
        pivot_time INTEGER NOT NULL,
        zone_top REAL NOT NULL,
        zone_bottom REAL NOT NULL,
        quantity_btc REAL NOT NULL,
        contract_count INTEGER NOT NULL,
        leverage REAL NOT NULL,
        position_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        executed_at INTEGER,
        UNIQUE (level_key, order_type)
      )`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS paper_orders_status_idx ON paper_orders (order_type, status)"
    );
    const orderColumns = this.sql.exec("PRAGMA table_info(paper_orders)").toArray();
    if (!orderColumns.some(column => column.name === "remark")) {
      this.sql.exec("ALTER TABLE paper_orders ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
    }
    if (!orderColumns.some(column => column.name === "resolution")) {
      this.sql.exec("ALTER TABLE paper_orders ADD COLUMN resolution TEXT NOT NULL DEFAULT '15m'");
    }
    if (!orderColumns.some(column => column.name === "pivot_lookback")) {
      this.sql.exec(
        "ALTER TABLE paper_orders ADD COLUMN pivot_lookback INTEGER NOT NULL DEFAULT 14"
      );
    }
    this.sql.exec(
      `UPDATE paper_orders SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = ''`,
      remarkMinute,
      remarkPivot
    );
    this.sql.exec(
      `UPDATE paper_orders SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = lower(trade_side) || '_' || ? || '_' || ?`,
      remarkMinute,
      remarkPivot,
      `${remarkMinute}.0`,
      `${remarkPivot}.0`
    );
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_positions (
        id TEXT PRIMARY KEY,
        level_key TEXT NOT NULL UNIQUE,
        entry_order_id TEXT NOT NULL,
        trade_side TEXT NOT NULL,
        quantity_btc REAL NOT NULL,
        resolution TEXT NOT NULL DEFAULT '15m',
        pivot_lookback INTEGER NOT NULL DEFAULT 14,
        contract_count INTEGER NOT NULL,
        leverage REAL NOT NULL,
        entry_price REAL NOT NULL,
        stop_price REAL NOT NULL,
        remark TEXT NOT NULL DEFAULT '',
        best_price REAL,
        stop_mode TEXT NOT NULL DEFAULT 'initial',
        trail_type TEXT NOT NULL DEFAULT 'percent',
        trail_started_candle INTEGER,
        last_trail_candle_start INTEGER,
        margin_usd REAL NOT NULL,
        status TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        closed_at INTEGER,
        exit_price REAL,
        exit_reason TEXT,
        realized_pnl_usd REAL
      )`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS paper_positions_status_idx ON paper_positions (status)"
    );
    const positionColumnsBeforeRemark =
      this.sql.exec("PRAGMA table_info(paper_positions)").toArray();
    if (!positionColumnsBeforeRemark.some(column => column.name === "remark")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
    }
    if (!positionColumnsBeforeRemark.some(column => column.name === "resolution")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN resolution TEXT NOT NULL DEFAULT '15m'"
      );
    }
    if (!positionColumnsBeforeRemark.some(column => column.name === "pivot_lookback")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN pivot_lookback INTEGER NOT NULL DEFAULT 14"
      );
    }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_trades (
        id TEXT PRIMARY KEY,
        position_id TEXT NOT NULL UNIQUE,
        trade_side TEXT NOT NULL,
        remark TEXT NOT NULL DEFAULT '',
        quantity_btc REAL NOT NULL,
        resolution TEXT NOT NULL DEFAULT '15m',
        pivot_lookback INTEGER NOT NULL DEFAULT 14,
        contract_count INTEGER NOT NULL,
        leverage REAL NOT NULL,
        entry_price REAL NOT NULL,
        stop_price REAL NOT NULL,
        exit_price REAL NOT NULL,
        exit_reason TEXT NOT NULL,
        gross_pnl_usd REAL NOT NULL,
        outcome TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        closed_at INTEGER NOT NULL
      )`);
    const positionColumns = this.sql.exec("PRAGMA table_info(paper_positions)").toArray();
    if (!positionColumns.some(column => column.name === "best_price")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN best_price REAL");
    }
    if (!positionColumns.some(column => column.name === "stop_mode")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN stop_mode TEXT NOT NULL DEFAULT 'initial'"
      );
    }
    if (!positionColumns.some(column => column.name === "trail_type")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN trail_type TEXT NOT NULL DEFAULT 'percent'"
      );
    }
    if (!positionColumns.some(column => column.name === "trail_started_candle")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN trail_started_candle INTEGER");
    }
    if (!positionColumns.some(column => column.name === "last_trail_candle_start")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN last_trail_candle_start INTEGER");
    }
    this.sql.exec(
      "UPDATE paper_positions SET best_price = entry_price WHERE best_price IS NULL"
    );
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        level_key TEXT,
        position_id TEXT,
        details TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS exchange_order_attempts (
        id TEXT PRIMARY KEY,
        source_order_id TEXT,
        level_key TEXT,
        exchange_order_id INTEGER,
        request_payload TEXT NOT NULL,
        status TEXT NOT NULL,
        http_status INTEGER,
        response_payload TEXT,
        error_message TEXT,
        cancel_status TEXT,
        cancel_http_status INTEGER,
        cancel_response_payload TEXT,
        cancel_error_message TEXT,
        cancelled_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS exchange_protective_stops (
        entry_order_id INTEGER PRIMARY KEY,
        stop_order_id INTEGER NOT NULL UNIQUE,
        client_order_id TEXT NOT NULL UNIQUE,
        resolution TEXT NOT NULL,
        pivot_lookback INTEGER NOT NULL,
        trade_side TEXT NOT NULL,
        size INTEGER NOT NULL,
        entry_price REAL NOT NULL,
        stop_price REAL NOT NULL,
        desired_stop_price REAL,
        best_price REAL,
        stop_mode TEXT NOT NULL DEFAULT 'initial',
        trail_type TEXT NOT NULL DEFAULT 'percent',
        trail_started_candle INTEGER,
        last_trail_candle_start INTEGER,
        next_update_at INTEGER NOT NULL DEFAULT 0,
        last_stop_error TEXT,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
    const protectiveStopColumns =
      this.sql.exec("PRAGMA table_info(exchange_protective_stops)").toArray();
    if (!protectiveStopColumns.some(column => column.name === "desired_stop_price")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN desired_stop_price REAL");
    }
    if (!protectiveStopColumns.some(column => column.name === "best_price")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN best_price REAL");
    }
    if (!protectiveStopColumns.some(column => column.name === "stop_mode")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN stop_mode TEXT NOT NULL DEFAULT 'initial'"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "trail_type")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN trail_type TEXT NOT NULL DEFAULT 'percent'"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "trail_started_candle")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN trail_started_candle INTEGER");
    }
    if (!protectiveStopColumns.some(column => column.name === "last_trail_candle_start")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN last_trail_candle_start INTEGER"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "next_update_at")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN next_update_at INTEGER NOT NULL DEFAULT 0"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "last_stop_error")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN last_stop_error TEXT");
    }
    this.sql.exec(
      `UPDATE exchange_protective_stops
       SET desired_stop_price = stop_price WHERE desired_stop_price IS NULL`
    );
    this.sql.exec(
      `UPDATE exchange_protective_stops
       SET best_price = entry_price WHERE best_price IS NULL`
    );
    this.sql.exec("DROP TABLE IF EXISTS exchange_websocket_events");
    const exchangeAttemptColumns =
      this.sql.exec("PRAGMA table_info(exchange_order_attempts)").toArray();
    if (!exchangeAttemptColumns.some(column => column.name === "source_order_id")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN source_order_id TEXT");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "level_key")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN level_key TEXT");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "exchange_order_id")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN exchange_order_id INTEGER");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_status")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN cancel_status TEXT");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_http_status")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN cancel_http_status INTEGER");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_response_payload")) {
      this.sql.exec(
        "ALTER TABLE exchange_order_attempts ADD COLUMN cancel_response_payload TEXT"
      );
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_error_message")) {
      this.sql.exec(
        "ALTER TABLE exchange_order_attempts ADD COLUMN cancel_error_message TEXT"
      );
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancelled_at")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN cancelled_at INTEGER");
    }
    this.sql.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS exchange_order_attempts_source_order_idx
       ON exchange_order_attempts (source_order_id)
       WHERE source_order_id IS NOT NULL`
    );
    const tradeColumns = this.sql.exec("PRAGMA table_info(paper_trades)").toArray();
    if (!tradeColumns.some(column => column.name === "exit_reason")) {
      this.sql.exec(
        "ALTER TABLE paper_trades ADD COLUMN exit_reason TEXT NOT NULL DEFAULT 'stop_loss'"
      );
    }
    if (!tradeColumns.some(column => column.name === "remark")) {
      this.sql.exec("ALTER TABLE paper_trades ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
    }
    if (!tradeColumns.some(column => column.name === "resolution")) {
      this.sql.exec(
        "ALTER TABLE paper_trades ADD COLUMN resolution TEXT NOT NULL DEFAULT '15m'"
      );
    }
    if (!tradeColumns.some(column => column.name === "pivot_lookback")) {
      this.sql.exec(
        "ALTER TABLE paper_trades ADD COLUMN pivot_lookback INTEGER NOT NULL DEFAULT 14"
      );
    }
    this.sql.exec(
      `UPDATE paper_positions SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = ''`,
      remarkMinute,
      remarkPivot
    );
    this.sql.exec(
      `UPDATE paper_trades SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = ''`,
      remarkMinute,
      remarkPivot
    );
    this.sql.exec(
      `UPDATE paper_positions SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = lower(trade_side) || '_' || ? || '_' || ?`,
      remarkMinute,
      remarkPivot,
      `${remarkMinute}.0`,
      `${remarkPivot}.0`
    );
    this.sql.exec(
      `UPDATE paper_trades SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = lower(trade_side) || '_' || ? || '_' || ?`,
      remarkMinute,
      remarkPivot,
      `${remarkMinute}.0`,
      `${remarkPivot}.0`
    );
    this.sql.exec(
      `UPDATE paper_orders SET status = 'cancelled', updated_at = ?
       WHERE order_type = 'entry' AND status = 'pending'
         AND resolution = '1m' AND pivot_lookback = 7`,
      Date.now()
    );
  }

  readRuntime() {
    return this.sql.exec("SELECT * FROM paper_runtime WHERE id = 1").toArray()[0];
  }

  readStrategyRuntime(strategy) {
    return this.sql.exec(
      "SELECT * FROM paper_strategy_runtime WHERE strategy_key = ?",
      paperStrategyKey(strategy)
    ).toArray()[0];
  }

  async getEngineEnabled() {
    if (!this.engineEnabledPromise) {
      this.engineEnabledPromise = this.state.storage.get("engineEnabled").then(value => {
        this.engineEnabled = value === true;
        return this.engineEnabled;
      });
    }
    return this.engineEnabledPromise;
  }

  privateWebSocketCredentials() {
    if (this.temporaryPrivateCredentials) {
      return { ...this.temporaryPrivateCredentials, source: "temporary" };
    }
    const apiKey = this.env?.DELTA_DEMO_WS_API_KEY?.trim();
    const apiSecret = this.env?.DELTA_DEMO_WS_API_SECRET?.trim();
    return apiKey && apiSecret
      ? { apiKey, apiSecret, source: "worker_secrets" }
      : null;
  }

  privateWebSocketConfiguration() {
    return {
      status: this.getPrivateWebSocketStatus(),
      credentialSource: this.privateWebSocketCredentials()?.source ?? "none",
      paperEngineEnabled: this.engineEnabled,
      lastError: this.privateWebSocketLastError
    };
  }

  setTemporaryPrivateCredentials(credentials) {
    this.temporaryPrivateCredentials = credentials;
    this.privateCredentialsWarningLogged = false;
    this.privateReconnectAttempts = 0;
    if (this.privateReconnectTimer) clearTimeout(this.privateReconnectTimer);
    if (this.privateHeartbeatTimer) clearTimeout(this.privateHeartbeatTimer);
    this.privateReconnectTimer = null;
    this.privateHeartbeatTimer = null;
    this.privateHeartbeatAt = 0;

    const previousSocket = this.privateSocket;
    this.privateSocket = null;
    if (
      previousSocket &&
      (previousSocket.readyState === WebSocket.OPEN ||
        previousSocket.readyState === WebSocket.CONNECTING)
    ) {
      try {
        previousSocket.close(1000, "WebSocket credentials changed");
      } catch (error) {
        console.error("Could not close Delta private WebSocket after credential change", error);
      }
    }

    this.setPrivateWebSocketStatus("off");
    this.privateWebSocketLastError = null;
    if (this.engineEnabled || this.privateWebSocketCredentials()) {
      this.connectPrivateWebSocket();
    }
  }

  getPrivateWebSocketStatus() {
    if (!this.privateWebSocketCredentials()) {
      return this.engineEnabled ? "not_configured" : "off";
    }
    return this.privateSocketStatus === "off" ? "connecting" : this.privateSocketStatus;
  }

  setPrivateWebSocketStatus(status) {
    if (this.privateSocketStatus === status) return;
    this.privateSocketStatus = status;
    this.broadcastPaperState();
    this.broadcastPrivateWebSocketEvent("connection_status", { status });
  }

  async setEngineEnabled(enabled) {
    const current = await this.getEngineEnabled();
    if (current === enabled) return;
    await this.state.storage.put("engineEnabled", enabled);
    this.engineEnabled = enabled;
    this.engineEnabledPromise = Promise.resolve(enabled);
  }

  async ensureConnected() {
    if (!await this.getEngineEnabled()) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      if (!this.engineEnabled) return;
      if (!this.latest || Date.now() - this.lastLtpUpdatedAt > 30_000) {
        await this.loadInitialTicker();
      }
      if (!this.engineEnabled) return;
      for (const strategy of PAPER_STRATEGIES) {
        if (!this.engineEnabled) return;
        const strategyRuntime = this.strategyRuntimeCache.get(paperStrategyKey(strategy));
        if (
          !strategyRuntime.last_swing_refresh_at ||
          Date.now() - strategyRuntime.last_swing_refresh_at >= strategy.refreshIntervalMs
        ) {
          await this.refreshPaperLevels(strategy);
        }
      }
      if (!this.engineEnabled) return;
      if (this.socket?.readyState !== WebSocket.OPEN && !this.reconnectTimer) {
        await this.connectWebSocket();
      }
      if (!this.engineEnabled) return;
      this.connectPrivateWebSocket();
      if (!this.alarmScheduled) {
        const existingAlarm = await this.state.storage.getAlarm();
        if (!this.engineEnabled) return;
        if (existingAlarm === null) {
          await this.state.storage.setAlarm(Date.now() + PAPER_ALARM_MS);
        }
        if (!this.engineEnabled) {
          if (await this.state.storage.getAlarm() !== null) {
            await this.state.storage.deleteAlarm();
          }
          return;
        }
        this.alarmScheduled = true;
      }
      if (!this.engineEnabled) return;
      const blockedGroups = await this.cancelStaleExchangeOrders();
      if (!this.engineEnabled) return;
      await this.submitPendingExchangeOrders(blockedGroups);
    })();

    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async stopEngine() {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (!this.privateWebSocketCredentials()) {
      if (this.privateReconnectTimer) clearTimeout(this.privateReconnectTimer);
      if (this.privateHeartbeatTimer) clearTimeout(this.privateHeartbeatTimer);
    }
    this.keepAliveTimer = null;
    this.reconnectTimer = null;
    if (!this.privateWebSocketCredentials()) {
      this.privateReconnectTimer = null;
      this.privateHeartbeatTimer = null;
    }

    const socket = this.socket;
    this.socket = null;
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    ) {
      try {
        socket.close(1000, "Engine disabled");
      } catch (error) {
        console.error("Could not close Delta WebSocket after disabling engine", error);
      }
    }

    if (!this.privateWebSocketCredentials()) {
      const privateSocket = this.privateSocket;
      if (privateSocket) {
        this.broadcastPrivateWebSocketEvent("connection_stopped", {
          reason: "Paper engine disabled"
        });
      }
      this.privateSocket = null;
      this.privateHeartbeatAt = 0;
      this.setPrivateWebSocketStatus("off");
      if (
        privateSocket &&
        (privateSocket.readyState === WebSocket.OPEN ||
          privateSocket.readyState === WebSocket.CONNECTING)
      ) {
        try {
          privateSocket.close(1000, "Paper engine disabled");
        } catch (error) {
          console.error("Could not close Delta private WebSocket after disabling engine", error);
        }
      }
    }

    this.alarmScheduled = false;

    const latest = {
      ...(this.latest ?? {}),
      symbol: "BTCUSD",
      status: "off",
      enabled: false
    };
    await this.closeSseClients(
      this.clients,
      `data: ${JSON.stringify(latest)}\n\n`
    );
    await this.closeSseClients(
      this.paperClients,
      `data: ${JSON.stringify(this.paperStateSnapshot())}\n\n`
    );
    if (await this.state.storage.getAlarm() !== null) {
      await this.state.storage.deleteAlarm();
    }
    this.flushRuntimeSnapshot(Date.now());
  }

  async loadInitialTicker() {
    try {
      const response = await fetch(`${DELTA_API}/v2/tickers/BTCUSD`, {
        headers: {
          accept: "application/json",
          "user-agent": "btc-ltp-dashboard/1.0"
        }
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
        console.error("Delta REST bootstrap returned a non-JSON response", response.status);
        return;
      }
      const body = await response.json();
      if (!body.success || !body.result) {
        console.error("Delta REST bootstrap returned no BTCUSD ticker");
        return;
      }
      if (!this.engineEnabled) return;
      this.updateTicker(body.result);
    } catch (error) {
      console.error("Delta REST bootstrap failed", error);
    }
  }

  async connectWebSocket() {
    if (
      !this.engineEnabled ||
      this.socket?.readyState === WebSocket.OPEN ||
      this.socket?.readyState === WebSocket.CONNECTING
    ) return;

    try {
      const socket = new WebSocket(DELTA_WS);
      this.socket = socket;
      socket.addEventListener("open", () => {
        if (this.socket !== socket) return;
        socket.send(JSON.stringify({
          type: "subscribe",
          payload: {
            channels: [
              { name: "trades", symbols: ["BTCUSD"] },
              { name: "ticker", symbols: ["BTCUSD"] }
            ]
          }
        }));
        this.startKeepAlive();
      });
      socket.addEventListener("message", event => {
        if (this.socket === socket) this.handleMessage(event.data);
      });
      socket.addEventListener("close", () => {
        if (this.socket === socket) this.scheduleReconnect();
      });
      socket.addEventListener("error", () => {
        if (this.socket === socket) this.scheduleReconnect();
      });
    } catch (error) {
      console.error("Delta WebSocket connection failed", error);
      this.scheduleReconnect();
    }
  }

  handleMessage(raw) {
    try {
      const message = JSON.parse(raw);

      if (message.type === "trades" && message.sy === "BTCUSD") {
        this.updateTicker({
          symbol: message.sy,
          ltp: message.p,
          timestamp: message.t
        }, true);
        return;
      }

      if (message.type === "ticker") {
        for (const ticker of message.d ?? []) {
          if (ticker.s !== "BTCUSD") continue;
          this.updateMarkPrice(ticker.m);
        }
        return;
      }

      const payload = message.data ?? message.payload ?? message;
      if (Array.isArray(payload)) {
        payload.forEach(ticker => this.updateTicker(ticker));
        return;
      }
      if (payload.symbol === "BTCUSD") {
        this.updateTicker(payload);
      }
    } catch (error) {
      console.error("Invalid Delta WebSocket message", error);
    }
  }

  connectPrivateWebSocket() {
    const credentials = this.privateWebSocketCredentials();
    if (!credentials) {
      this.setPrivateWebSocketStatus("not_configured");
      if (!this.privateCredentialsWarningLogged) {
        this.privateCredentialsWarningLogged = true;
        this.broadcastPrivateWebSocketEvent("credentials_missing", {
          requiredSecrets: ["DELTA_DEMO_WS_API_KEY", "DELTA_DEMO_WS_API_SECRET"]
        });
      }
      return;
    }
    if (
      this.privateSocket?.readyState === WebSocket.OPEN ||
      this.privateSocket?.readyState === WebSocket.CONNECTING ||
      this.privateReconnectTimer
    ) return;

    this.setPrivateWebSocketStatus("connecting");
    this.privateWebSocketLastError = null;
    this.broadcastPrivateWebSocketEvent("connection_attempt", {
      endpoint: "Delta Exchange Demo private WebSocket"
    });

    try {
      const socket = new WebSocket(DELTA_DEMO_PRIVATE_WS);
      this.privateSocket = socket;
      socket.addEventListener("open", () => {
        if (this.privateSocket !== socket) return;
        this.broadcastPrivateWebSocketEvent("connection_open", {
          endpoint: "Delta Exchange Demo private WebSocket"
        });
        this.setPrivateWebSocketStatus("authenticating");
        try {
          socket.send(JSON.stringify({ type: "enable_heartbeat" }));
          this.broadcastPrivateWebSocketEvent("heartbeat_enabled");
          this.resetPrivateHeartbeatTimeout(socket);
        } catch (error) {
          this.broadcastPrivateWebSocketEvent("heartbeat_enable_error", {
            error: error instanceof Error ? error.message : String(error)
          });
        }
        this.authenticatePrivateWebSocket(
          socket,
          credentials.apiKey,
          credentials.apiSecret
        ).catch(error => {
          if (this.privateSocket !== socket) return;
          this.broadcastPrivateWebSocketEvent("authentication_error", {
            error: error instanceof Error ? error.message : String(error)
          });
          this.privateWebSocketLastError = error instanceof Error
            ? error.message
            : String(error);
          this.setPrivateWebSocketStatus("error");
          this.schedulePrivateWebSocketReconnect(60_000);
        });
      });
      socket.addEventListener("message", event => {
        if (this.privateSocket === socket) this.handlePrivateWebSocketMessage(socket, event.data);
      });
      socket.addEventListener("close", event => {
        if (this.privateSocket !== socket) return;
        this.broadcastPrivateWebSocketEvent("connection_closed", {
          code: event.code,
          reason: event.reason,
          wasClean: event.wasClean
        });
        this.schedulePrivateWebSocketReconnect();
      });
      socket.addEventListener("error", event => {
        if (this.privateSocket !== socket) return;
        this.privateWebSocketLastError = event.message || "WebSocket transport error";
        this.broadcastPrivateWebSocketEvent("connection_error", {
          message: this.privateWebSocketLastError
        });
        this.setPrivateWebSocketStatus("error");
        this.schedulePrivateWebSocketReconnect();
      });
    } catch (error) {
      this.privateWebSocketLastError = error instanceof Error
        ? error.message
        : String(error);
      this.broadcastPrivateWebSocketEvent("connection_error", {
        error: error instanceof Error ? error.message : String(error)
      });
      this.setPrivateWebSocketStatus("error");
      this.schedulePrivateWebSocketReconnect();
    }
  }

  async authenticatePrivateWebSocket(socket, apiKey, apiSecret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = await signDeltaWebSocketAuth(apiSecret, String(timestamp));
    if (
      this.privateSocket !== socket ||
      socket.readyState !== WebSocket.OPEN ||
      !this.privateWebSocketCredentials()
    ) return;
    socket.send(JSON.stringify({
      type: "key-auth",
      payload: {
        "api-key": apiKey,
        signature,
        timestamp
      }
    }));
    this.broadcastPrivateWebSocketEvent("authentication_sent", { timestamp });
  }

  handlePrivateWebSocketMessage(socket, raw) {
    const rawText = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    let message;
    try {
      message = JSON.parse(rawText);
    } catch (error) {
      this.broadcastPrivateWebSocketEvent("invalid_message", {
        error: error instanceof Error ? error.message : String(error),
        raw: rawText.slice(0, 16_384)
      });
      console.error("Invalid Delta private WebSocket message", error);
      return;
    }

    if (message.type === "heartbeat") {
      this.resetPrivateHeartbeatTimeout(socket);
      this.broadcastPrivateWebSocketEvent("heartbeat", { message });
      return;
    }
    if (message.type === "ping") {
      try {
        socket.send(JSON.stringify({ type: "pong" }));
        this.broadcastPrivateWebSocketEvent("ping_received", { message });
      } catch (error) {
        this.broadcastPrivateWebSocketEvent("pong_send_error", {
          error: error instanceof Error ? error.message : String(error)
        });
        this.schedulePrivateWebSocketReconnect();
      }
      return;
    }
    if (message.type === "key-auth") {
      this.broadcastPrivateWebSocketEvent(
        message.success === true ? "authentication_succeeded" : "authentication_failed",
        { message }
      );
      if (message.success !== true) {
        this.privateWebSocketLastError = [
          message.status,
          message.message
        ].filter(value => typeof value === "string" && value.length > 0).join(": ") ||
          "Authentication failed";
        this.setPrivateWebSocketStatus("authentication_failed");
        this.schedulePrivateWebSocketReconnect(60_000);
        return;
      }

      this.privateReconnectAttempts = 0;
      this.privateWebSocketLastError = null;
      this.setPrivateWebSocketStatus("authenticated");
      const channels = ["orders", "positions"].map(name => ({
        name,
        symbols: ["BTCUSD"]
      }));
      try {
        socket.send(JSON.stringify({
          type: "subscribe",
          payload: { channels }
        }));
        this.broadcastPrivateWebSocketEvent("subscription_sent", {
          channels: ["orders", "positions"],
          symbols: ["BTCUSD"]
        });
      } catch (error) {
        this.privateWebSocketLastError = error instanceof Error
          ? error.message
          : String(error);
        this.broadcastPrivateWebSocketEvent("subscription_error", {
          error: this.privateWebSocketLastError,
          channels: ["orders", "positions"],
          symbols: ["BTCUSD"]
        });
        this.setPrivateWebSocketStatus("error");
        this.schedulePrivateWebSocketReconnect();
      }
      return;
    }
    if (message.type === "subscriptions") {
      const channels = Array.isArray(message.channels) ? message.channels : [];
      const subscribedChannelNames = new Set(
        channels
          .filter(channel => channel && typeof channel.error !== "string")
          .map(channel => channel.name)
      );
      const failedChannels = channels.filter(
        channel => channel && typeof channel.error === "string"
      );
      const missingChannels = ["orders", "positions"]
        .filter(name => !subscribedChannelNames.has(name));
      const subscriptionFailed = failedChannels.length > 0 || missingChannels.length > 0;
      this.privateWebSocketLastError = subscriptionFailed
        ? failedChannels.map(channel => channel.error).join("; ") ||
          `Missing subscriptions: ${missingChannels.join(", ")}`
        : null;
      this.broadcastPrivateWebSocketEvent(
        subscriptionFailed ? "subscription_failed" : "subscription_succeeded",
        { message, missingChannels }
      );
      this.setPrivateWebSocketStatus(subscriptionFailed ? "subscription_error" : "connected");
      return;
    }

    const eventType = message.type === "orders"
      ? "order_update"
      : message.type === "positions"
        ? "position_update"
        : "private_message";
    this.broadcastPrivateWebSocketEvent(eventType, { message }, message);
  }

  resetPrivateHeartbeatTimeout(socket) {
    if (this.privateHeartbeatTimer) clearTimeout(this.privateHeartbeatTimer);
    this.privateHeartbeatAt = Date.now();
    this.privateHeartbeatTimer = setTimeout(() => {
      if (this.privateSocket !== socket) return;
      const elapsed = Date.now() - this.privateHeartbeatAt;
      if (elapsed < 35_000) {
        this.resetPrivateHeartbeatTimeout(socket);
        return;
      }
      this.broadcastPrivateWebSocketEvent("heartbeat_timeout", { elapsedMs: elapsed });
      this.privateWebSocketLastError = "Heartbeat timed out";
      this.setPrivateWebSocketStatus("error");
      this.schedulePrivateWebSocketReconnect();
    }, 35_000);
  }

  schedulePrivateWebSocketReconnect(delayMs = null) {
    if (!this.privateWebSocketCredentials() || this.privateReconnectTimer) return;
    if (this.privateHeartbeatTimer) clearTimeout(this.privateHeartbeatTimer);
    this.privateHeartbeatTimer = null;
    this.privateHeartbeatAt = 0;

    const socket = this.privateSocket;
    this.privateSocket = null;
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    ) {
      try {
        socket.close();
      } catch (error) {
        console.error("Could not close Delta private WebSocket before reconnect", error);
      }
    }

    this.privateReconnectAttempts += 1;
    const retryDelay = delayMs ?? Math.min(
      3_000 * (2 ** Math.min(this.privateReconnectAttempts - 1, 4)),
      60_000
    );
    this.setPrivateWebSocketStatus("reconnecting");
    this.broadcastPrivateWebSocketEvent("reconnect_scheduled", {
      attempt: this.privateReconnectAttempts,
      delayMs: retryDelay
    });
    this.privateReconnectTimer = setTimeout(() => {
      this.privateReconnectTimer = null;
      this.connectPrivateWebSocket();
    }, retryDelay);
  }

  broadcastPrivateWebSocketEvent(eventType, details = {}, message = null) {
    if (this.orderUpdatesClients.size === 0) return;
    const event = {
      eventType,
      timestamp: Date.now(),
      status: this.getPrivateWebSocketStatus(),
      credentialSource: this.privateWebSocketCredentials()?.source ?? "none",
      paperEngineEnabled: this.engineEnabled,
      lastError: this.privateWebSocketLastError,
      ...details
    };
    if (message !== null && event.message === undefined) event.message = message;
    for (const send of this.orderUpdatesClients) send(event);
  }

  updateTicker(ticker, isTrade = false) {
    const ltp = firstNumber(
      ticker.ltp,
      ticker.last_price,
      ticker.close
    );
    if (ltp === null) return;

    this.latest = {
      symbol: "BTCUSD",
      ltp,
      mark_price: numberOrNull(ticker.mark_price) ?? this.latest?.mark_price ?? null,
      change_24h: numberOrNull(ticker.ltp_change_24h) ?? this.latest?.change_24h ?? null,
      timestamp: toIsoTimestamp(ticker.timestamp) ?? new Date().toISOString()
    };

    if (isTrade) {
      this.processPaperTick(ltp);
    } else {
      this.lastPaperLtp = ltp;
      this.flushRuntimeSnapshot(Date.now());
    }
    this.lastLtpUpdatedAt = Date.now();
    this.broadcastLatest();
  }

  updateMarkPrice(value) {
    const markPrice = numberOrNull(value);
    if (markPrice === null || !this.latest) return;

    this.latest = { ...this.latest, mark_price: markPrice };
    this.broadcastLatest();
  }

  flushRuntimeSnapshot(now) {
    if (now - this.lastRuntimeSnapshotAt < RUNTIME_SNAPSHOT_INTERVAL_MS) return;

    const updatedRuntimes = [];
    const updatedPositions = [];
    let updatedRuntimeCandle = null;
    this.state.storage.transactionSync(() => {
      for (const strategy of PAPER_STRATEGIES) {
        const key = paperStrategyKey(strategy);
        const runtime = this.strategyRuntimeCache.get(key);
        const persisted = this.persistedStrategyRuntimeCache.get(key);
        const fields = [
          "candle_start", "candle_open", "candle_high", "candle_low",
          "candle_close", "last_swing_refresh_at"
        ];
        if (fields.every(field => runtime[field] === persisted[field])) continue;
        this.sql.exec(
          `UPDATE paper_strategy_runtime
           SET candle_start = ?, candle_open = ?, candle_high = ?, candle_low = ?,
               candle_close = ?, last_swing_refresh_at = ?
           WHERE strategy_key = ?`,
          runtime.candle_start,
          runtime.candle_open,
          runtime.candle_high,
          runtime.candle_low,
          runtime.candle_close,
          runtime.last_swing_refresh_at,
          key
        );
        updatedRuntimes.push([key, runtime]);
      }

      const candleFields = [
        "candle_start", "candle_open", "candle_high", "candle_low", "candle_close"
      ];
      if (candleFields.some(field =>
        this.runtime[field] !== this.persistedRuntimeCandle[field]
      )) {
        this.sql.exec(
          `UPDATE paper_runtime
           SET candle_start = ?, candle_open = ?, candle_high = ?, candle_low = ?,
               candle_close = ?
           WHERE id = 1`,
          this.runtime.candle_start,
          this.runtime.candle_open,
          this.runtime.candle_high,
          this.runtime.candle_low,
          this.runtime.candle_close
        );
        updatedRuntimeCandle = Object.fromEntries(
          candleFields.map(field => [field, this.runtime[field]])
        );
      }

      for (const position of this.openPositionCache.values()) {
        const persisted = this.persistedPositionCache.get(position.id);
        const changed = !persisted || [
          "best_price", "stop_price", "stop_mode",
          "trail_started_candle", "last_trail_candle_start"
        ].some(field => position[field] !== persisted[field]);
        const lastSnapshotAt = this.lastPositionSnapshotAt.get(position.id) ?? 0;
        if (changed && now - lastSnapshotAt >= POSITION_SNAPSHOT_INTERVAL_MS) {
          this.persistPositionSnapshot(position, now);
          updatedPositions.push(position);
        }
      }
    });

    for (const [key, runtime] of updatedRuntimes) {
      this.persistedStrategyRuntimeCache.set(key, { ...runtime });
    }
    if (updatedRuntimeCandle) this.persistedRuntimeCandle = updatedRuntimeCandle;
    for (const position of updatedPositions) {
      this.persistedPositionCache.set(position.id, { ...position });
      this.lastPositionSnapshotAt.set(position.id, now);
    }
    this.lastRuntimeSnapshotAt = now;
  }

  persistPositionSnapshot(position, now) {
    const persisted = this.persistedPositionCache.get(position.id);
    this.sql.exec(
      `UPDATE paper_positions
       SET best_price = ?, stop_price = ?, stop_mode = ?,
           trail_started_candle = ?, last_trail_candle_start = ?
       WHERE id = ? AND status = 'open'`,
      position.best_price,
      position.stop_price,
      position.stop_mode,
      position.trail_started_candle,
      position.last_trail_candle_start,
      position.id
    );
    if (!persisted || persisted.stop_price !== position.stop_price) {
      this.sql.exec(
        `UPDATE paper_orders SET price = ?, updated_at = ?
         WHERE id = ? AND order_type = 'stop' AND status = 'pending'`,
        position.stop_price,
        now,
        `stop:${position.id}`
      );
    }
  }

  processPaperTick(ltp) {
    const now = Date.now();
    const nowSeconds = Math.floor(now / 1000);
    const candlesByStrategy = new Map();
    for (const strategy of PAPER_STRATEGIES) {
      const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
      const candleStart = Math.floor(nowSeconds / candleSeconds) * candleSeconds;
      const strategyRuntime = this.strategyRuntimeCache.get(paperStrategyKey(strategy));
      const hasCurrentCandle = strategyRuntime.candle_start === candleStart;
      const completedCandle = !hasCurrentCandle && strategyRuntime.candle_start !== null
        ? {
            time: strategyRuntime.candle_start,
            high: strategyRuntime.candle_high,
            low: strategyRuntime.candle_low
          }
        : null;
      const candle = hasCurrentCandle
        ? {
            open: strategyRuntime.candle_open,
            high: Math.max(strategyRuntime.candle_high, ltp),
            low: Math.min(strategyRuntime.candle_low, ltp),
            close: ltp
          }
        : { open: ltp, high: ltp, low: ltp, close: ltp };
      candlesByStrategy.set(paperStrategyKey(strategy), {
        candleStart,
        candle,
        completedCandle
      });
    }
    const previousLtp = this.lastPaperLtp;

    if (previousLtp !== null) {
      for (const order of [...this.pendingEntryCache.values()]) {
        const strategy = findPaperStrategy(order.resolution, order.pivot_lookback);
        if (!strategy) {
          throw new Error(
            `Unknown paper strategy on order ${order.id}: ${order.resolution}/${order.pivot_lookback}`
          );
        }
        const crossed = order.trade_side === "long"
          ? previousLtp < order.price && ltp >= order.price
          : previousLtp > order.price && ltp <= order.price;
        if (crossed) {
          const strategyCandle = candlesByStrategy.get(paperStrategyKey(strategy)).candle;
          this.openPaperPosition(order, strategyCandle, now, strategy);
        }
      }
    }

    for (const position of [...this.openPositionCache.values()]) {
      const strategy = findPaperStrategy(position.resolution, position.pivot_lookback);
      if (!strategy) {
        throw new Error(
          `Unknown paper strategy on position ${position.id}: ${position.resolution}/${position.pivot_lookback}`
        );
      }
      const positionCandle = candlesByStrategy.get(paperStrategyKey(strategy));
      const managedPosition = this.managePaperStop(
        position,
        ltp,
        now,
        strategy,
        positionCandle.candleStart,
        positionCandle.completedCandle
      );
      const stopped = managedPosition.trade_side === "long"
        ? ltp <= managedPosition.stop_price
        : ltp >= managedPosition.stop_price;
      if (stopped) {
        this.closePaperPosition(managedPosition, now);
      } else {
        this.openPositionCache.set(managedPosition.id, managedPosition);
      }
    }

    for (const strategy of PAPER_STRATEGIES) {
      const key = paperStrategyKey(strategy);
      const strategyCandle = candlesByStrategy.get(key);
      const previous = this.strategyRuntimeCache.get(key);
      this.strategyRuntimeCache.set(key, {
        ...previous,
        candle_start: strategyCandle.candleStart,
        candle_open: strategyCandle.candle.open,
        candle_high: strategyCandle.candle.high,
        candle_low: strategyCandle.candle.low,
        candle_close: strategyCandle.candle.close
      });
    }

    const defaultCandle = candlesByStrategy.get(paperStrategyKey(DEFAULT_PAPER_STRATEGY));
    this.runtime = {
      ...this.runtime,
      last_ltp: null,
      last_ltp_at: null,
      mark_price: null,
      change_24h: null,
      candle_start: defaultCandle.candleStart,
      candle_open: defaultCandle.candle.open,
      candle_high: defaultCandle.candle.high,
      candle_low: defaultCandle.candle.low,
      candle_close: defaultCandle.candle.close
    };
    this.lastPaperLtp = ltp;
    this.lastLtpUpdatedAt = now;
    this.scheduleExchangeProtectiveStopUpdates(ltp, now, candlesByStrategy);
    this.flushRuntimeSnapshot(now);
    this.broadcastLatest();
    this.broadcastPaperState();
  }

  openPaperPosition(order, candle, now, strategy) {
    let stopPrice;
    if (strategy.maxInitialStopLossPercent === undefined) {
      stopPrice = order.trade_side === "long" ? candle.low : candle.high;
    } else {
      const stopDistance = order.price * strategy.maxInitialStopLossPercent / 100;
      const maxLossStop = order.trade_side === "long"
        ? order.price - stopDistance
        : order.price + stopDistance;
      const candleExtreme = order.trade_side === "long" ? candle.low : candle.high;
      const candleStopIsProtective = order.trade_side === "long"
        ? candleExtreme < order.price
        : candleExtreme > order.price;
      stopPrice = !Number.isFinite(candleExtreme)
        ? Number.NaN
        : !candleStopIsProtective
          ? maxLossStop
          : order.trade_side === "long"
            ? Math.max(candleExtreme, maxLossStop)
            : Math.min(candleExtreme, maxLossStop);
    }
    const validStop = order.trade_side === "long"
      ? stopPrice < order.price
      : stopPrice > order.price;

    if (!validStop) {
      this.state.storage.transactionSync(() => {
        this.sql.exec(
          "UPDATE paper_orders SET status = 'rejected', updated_at = ? WHERE id = ?",
          now,
          order.id
        );
        this.recordPaperEvent("entry_rejected", order.level_key, null, {
          reason: "Trigger candle extreme did not provide a protective stop",
          entryPrice: order.price,
          stopPrice
        }, now);
      });
      this.pendingEntryCache.delete(order.id);
      return;
    }

    const positionId = `position:${order.id}`;
    const contractCount = Math.round(
      PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.contractSizeBtc
    );
    const marginUsd = order.price * PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.leverage;
    const trailType = strategy.candleTrailingStartAtPercent === undefined
      ? "percent"
      : "candle";
    this.state.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE paper_orders
         SET status = 'filled', position_id = ?, executed_at = ?, updated_at = ?
         WHERE id = ?`,
        positionId,
        now,
        now,
        order.id
      );
      this.sql.exec(
        `INSERT INTO paper_positions (
          id, level_key, entry_order_id, trade_side, remark, resolution, pivot_lookback,
          quantity_btc, contract_count, leverage, entry_price, stop_price, best_price,
          stop_mode, trail_type, trail_started_candle, last_trail_candle_start,
          margin_usd, status, opened_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initial', ?, NULL, NULL, ?, 'open', ?)`,
        positionId,
        order.level_key,
        order.id,
        order.trade_side,
        order.remark || paperTradeRemark(order.trade_side, strategy),
        strategy.resolution,
        strategy.pivotLookback,
        PAPER_CONFIG.positionSizeBtc,
        contractCount,
        PAPER_CONFIG.leverage,
        order.price,
        stopPrice,
        order.price,
        trailType,
        marginUsd,
        now
      );
      this.sql.exec(
        `INSERT INTO paper_orders (
          id, level_key, order_type, trade_side, order_side, remark, resolution,
          pivot_lookback, price, status,
          pivot_time, zone_top, zone_bottom, quantity_btc, contract_count,
          leverage, position_id, created_at, updated_at
        ) VALUES (?, ?, 'stop', ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        `stop:${positionId}`,
        order.level_key,
        order.trade_side,
        order.trade_side === "long" ? "sell" : "buy",
        order.remark || paperTradeRemark(order.trade_side, strategy),
        strategy.resolution,
        strategy.pivotLookback,
        stopPrice,
        order.pivot_time,
        order.zone_top,
        order.zone_bottom,
        PAPER_CONFIG.positionSizeBtc,
        contractCount,
        PAPER_CONFIG.leverage,
        positionId,
        now,
        now
      );
      this.recordPaperEvent("entry_filled", order.level_key, positionId, {
        side: order.trade_side,
        entryPrice: order.price,
        stopPrice,
        quantityBtc: PAPER_CONFIG.positionSizeBtc
      }, now);
    });
    const position = {
      id: positionId,
      level_key: order.level_key,
      entry_order_id: order.id,
      trade_side: order.trade_side,
      remark: order.remark || paperTradeRemark(order.trade_side, strategy),
      resolution: strategy.resolution,
      pivot_lookback: strategy.pivotLookback,
      quantity_btc: PAPER_CONFIG.positionSizeBtc,
      contract_count: contractCount,
      leverage: PAPER_CONFIG.leverage,
      entry_price: order.price,
      stop_price: stopPrice,
      best_price: order.price,
      stop_mode: "initial",
      trail_type: trailType,
      trail_started_candle: null,
      last_trail_candle_start: null,
      margin_usd: marginUsd,
      status: "open",
      opened_at: now
    };
    this.pendingEntryCache.delete(order.id);
    this.openPositionCache.set(positionId, position);
    this.persistedPositionCache.set(positionId, { ...position });
    this.lastPositionSnapshotAt.set(positionId, now);
  }

  applyCompletedCandleToPosition(position, candle) {
    if (
      position.trail_type !== "candle" ||
      position.stop_mode !== "candle_trailing" ||
      position.trail_started_candle === null ||
      candle.time < position.trail_started_candle ||
      (position.last_trail_candle_start !== null &&
        candle.time <= position.last_trail_candle_start)
    ) {
      return position;
    }

    const isLong = position.trade_side === "long";
    const stopPrice = isLong
      ? Math.max(position.stop_price, candle.low)
      : Math.min(position.stop_price, candle.high);
    return {
      ...position,
      stop_price: stopPrice,
      last_trail_candle_start: candle.time
    };
  }

  applyCompletedCandleTrail(strategy, completedCandles, now) {
    if (strategy.candleTrailingStartAtPercent === undefined) return;

    const candles = [...completedCandles].sort((left, right) => left.time - right.time);
    for (const position of [...this.openPositionCache.values()]) {
      if (
        position.resolution !== strategy.resolution ||
        position.pivot_lookback !== strategy.pivotLookback ||
        position.trail_type !== "candle"
      ) {
        continue;
      }

      let updatedPosition = position;
      for (const candle of candles) {
        updatedPosition = this.applyCompletedCandleToPosition(updatedPosition, candle);
      }
      if (updatedPosition === position) continue;

      const currentLtp = this.latest?.ltp;
      const stopped = currentLtp !== null && currentLtp !== undefined &&
        (updatedPosition.trade_side === "long"
          ? currentLtp <= updatedPosition.stop_price
          : currentLtp >= updatedPosition.stop_price);
      if (stopped) {
        this.closePaperPosition(updatedPosition, now);
      } else {
        this.openPositionCache.set(updatedPosition.id, updatedPosition);
      }
    }
  }

  scheduleExchangeProtectiveStopUpdates(ltp, now, candlesByStrategy) {
    if (this.exchangeProtectiveStopCache.size === 0) return;
    const task = this.manageExchangeProtectiveStops(ltp, now, candlesByStrategy);
    this.state.waitUntil(task.catch(error => {
      console.error("Could not manage Delta demo protective stops", error);
    }));
  }

  async manageExchangeProtectiveStops(ltp, now, candlesByStrategy) {
    for (const [orderKey, position] of this.exchangeProtectiveStopCache) {
      const strategy = findPaperStrategy(position.resolution, position.pivot_lookback);
      if (!strategy) {
        console.error(
          "Unknown strategy on Delta demo protective stop",
          position.entry_order_id,
          position.resolution,
          position.pivot_lookback
        );
        continue;
      }
      const candleData = candlesByStrategy.get(paperStrategyKey(strategy));
      if (!candleData) continue;

      const updated = this.calculateExchangeProtectiveStop(
        position,
        ltp,
        strategy,
        candleData.candleStart,
        candleData.completedCandle
      );
      const changed = [
        "best_price",
        "desired_stop_price",
        "stop_mode",
        "trail_started_candle",
        "last_trail_candle_start"
      ].some(field => updated[field] !== position[field]);
      if (changed) this.exchangeProtectiveStopCache.set(orderKey, updated);

      const isLong = updated.trade_side === "long";
      const stopNeedsUpdate = updated.stop_price === null ||
        (isLong
          ? updated.desired_stop_price > updated.stop_price + 1e-9
          : updated.desired_stop_price < updated.stop_price - 1e-9);
      if (
        stopNeedsUpdate &&
        now >= updated.next_update_at &&
        !this.exchangeStopUpdatesInFlight.has(orderKey)
      ) {
        this.exchangeStopUpdatesInFlight.add(orderKey);
        const requestPosition = {
          ...updated,
          next_update_at: now + 1_000,
          updated_at: now
        };
        this.exchangeProtectiveStopCache.set(orderKey, requestPosition);
        await this.modifyExchangeProtectiveStop(requestPosition);
        continue;
      }

      const lastSnapshotAt = this.lastExchangeStopSnapshotAt.get(orderKey) ?? 0;
      if (changed && now - lastSnapshotAt >= POSITION_SNAPSHOT_INTERVAL_MS) {
        this.persistExchangeProtectiveStop(updated, now);
      }
    }
  }

  calculateExchangeProtectiveStop(position, ltp, strategy, candleStart, completedCandle) {
    const isLong = position.trade_side === "long";
    const previousBestPrice = position.best_price ?? position.entry_price;
    const bestPrice = isLong
      ? Math.max(previousBestPrice, ltp)
      : Math.min(previousBestPrice, ltp);
    const favorableMovePercent =
      (bestPrice - position.entry_price) / position.entry_price * (isLong ? 100 : -100);
    const usesCandleTrail = position.trail_type === "candle";
    const breakEvenReached = !usesCandleTrail &&
      strategy.breakEvenAtPercent !== null &&
      favorableMovePercent + 1e-9 >= strategy.breakEvenAtPercent;
    const trailingReached = favorableMovePercent + 1e-9 >= (
      usesCandleTrail
        ? strategy.candleTrailingStartAtPercent
        : strategy.trailingStartAtPercent
    );
    const candleBreakevenReached = usesCandleTrail &&
      strategy.candleBreakevenAtPercent !== undefined &&
      favorableMovePercent + 1e-9 >= strategy.candleBreakevenAtPercent;
    let stopMode = position.stop_mode;
    let desiredStopPrice = position.desired_stop_price ?? position.stop_price;
    let trailStartedCandle = position.trail_started_candle;
    let lastTrailCandleStart = position.last_trail_candle_start;

    if (usesCandleTrail) {
      if (stopMode === "initial" && candleBreakevenReached) {
        stopMode = "breakeven";
      }
      if (stopMode !== "candle_trailing" && trailingReached) {
        stopMode = "candle_trailing";
        trailStartedCandle = candleStart;
      } else if (position.stop_mode === "candle_trailing" && completedCandle) {
        const updatedPosition = this.applyCompletedCandleToPosition({
          ...position,
          best_price: bestPrice,
          stop_price: desiredStopPrice,
          trail_started_candle: trailStartedCandle,
          last_trail_candle_start: lastTrailCandleStart
        }, completedCandle);
        desiredStopPrice = updatedPosition.stop_price;
        lastTrailCandleStart = updatedPosition.last_trail_candle_start;
      }
    } else {
      if (stopMode === "initial" && breakEvenReached) {
        stopMode = "breakeven";
        desiredStopPrice = isLong
          ? Math.max(desiredStopPrice, position.entry_price)
          : Math.min(desiredStopPrice, position.entry_price);
      }

      if (trailingReached) {
        stopMode = "trailing";
        const trailDistance = strategy.trailingDistancePercent / 100;
        const trailingStop = isLong
          ? bestPrice * (1 - trailDistance)
          : bestPrice * (1 + trailDistance);
        desiredStopPrice = isLong
          ? Math.max(desiredStopPrice, trailingStop)
          : Math.min(desiredStopPrice, trailingStop);
      }
    }

    desiredStopPrice = applyCandleProfitLock(
      desiredStopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleBreakevenAtPercent,
      0
    );
    desiredStopPrice = applyCandleProfitLock(
      desiredStopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleProfitLockAtPercent,
      strategy.candleProfitLockToPercent
    );

    return {
      ...position,
      best_price: bestPrice,
      desired_stop_price: desiredStopPrice,
      stop_mode: stopMode,
      trail_started_candle: trailStartedCandle,
      last_trail_candle_start: lastTrailCandleStart
    };
  }

  async modifyExchangeProtectiveStop(position) {
    const orderKey = String(position.entry_order_id);
    try {
      const recordFailure = error => {
        const latestPosition = this.exchangeProtectiveStopCache.get(orderKey);
        if (!latestPosition) return;
        const now = Date.now();
        const failedPosition = {
          ...latestPosition,
          next_update_at: now + 5_000,
          last_stop_error: error,
          updated_at: now
        };
        this.exchangeProtectiveStopCache.set(orderKey, failedPosition);
        this.persistExchangeProtectiveStop(failedPosition, now);
        console.error(
          "Delta demo trailing stop update failed",
          position.entry_order_id,
          position.stop_order_id,
          error
        );
      };

      const apiKey = this.env?.DELTA_DEMO_API_KEY?.trim();
      if (!apiKey) {
        recordFailure("Delta demo API key is not configured on this Worker");
        return;
      }

      const currentPosition = this.exchangeProtectiveStopCache.get(orderKey);
      if (!currentPosition) return;
      const currentPrice = numberOrNull(this.latest?.ltp);
      const stopUpdate = calculateExchangeStopUpdatePrice(
        currentPosition.desired_stop_price,
        currentPosition.stop_price,
        currentPrice,
        currentPosition.trade_side === "long"
      );
      if (!stopUpdate) {
        recordFailure(
          currentPrice === null
            ? "Cannot validate trailing stop without a current BTCUSD price"
            : "Crossed trailing stop cannot be rebased without loosening the active stop"
        );
        return;
      }

      const updatePosition = {
        ...currentPosition,
        desired_stop_price: stopUpdate.stopPrice
      };
      if (stopUpdate.rebased) {
        this.exchangeProtectiveStopCache.set(orderKey, updatePosition);
        console.warn(
          "Rebased crossed Delta demo trailing stop",
          position.entry_order_id,
          position.stop_order_id,
          currentPrice,
          currentPosition.desired_stop_price,
          stopUpdate.stopPrice
        );
      }

      let upstream;
      try {
        upstream = await fetch(
          `${DELTA_DEMO_ORDER_API}/${encodeURIComponent(String(updatePosition.stop_order_id))}/stop-loss`,
          {
            method: "PUT",
            headers: {
              accept: "application/json",
              "content-type": "application/json",
              "x-api-key": apiKey
            },
            body: JSON.stringify({
              stop_limit_price: String(updatePosition.desired_stop_price),
              size: updatePosition.size
            })
          }
        );
      } catch (requestError) {
        recordFailure(requestError instanceof Error
          ? requestError.message
          : "Gateway request failed");
        return;
      }

      let responseText;
      try {
        responseText = await upstream.text();
      } catch (readError) {
        recordFailure(readError instanceof Error
          ? readError.message
          : "Could not read gateway response");
        return;
      }
      let responseBody;
      try {
        responseBody = JSON.parse(responseText);
      } catch {
        recordFailure("Stop-loss modification gateway returned invalid JSON");
        return;
      }
      if (
        !upstream.ok ||
        responseBody?.success !== true ||
        (responseBody?.source_order_id !== undefined &&
          Number(responseBody.source_order_id) !== Number(position.entry_order_id))
      ) {
        recordFailure(typeof responseBody?.error === "string"
          ? responseBody.error
          : `Stop-loss modification returned HTTP ${upstream.status}`);
        return;
      }

      const latestPosition = this.exchangeProtectiveStopCache.get(orderKey);
      if (!latestPosition) return;
      const resultStopOrderId = Number(responseBody?.result?.id);
      const now = Date.now();
      const updatedPosition = {
        ...latestPosition,
        stop_order_id: Number.isSafeInteger(resultStopOrderId) && resultStopOrderId > 0
          ? resultStopOrderId
          : latestPosition.stop_order_id,
        stop_price: updatePosition.desired_stop_price,
        next_update_at: now + 1_000,
        last_stop_error: null,
        updated_at: now
      };
      this.exchangeProtectiveStopCache.set(orderKey, updatedPosition);
      this.persistExchangeProtectiveStop(updatedPosition, now);
    } finally {
      this.exchangeStopUpdatesInFlight.delete(orderKey);
    }
  }

  persistExchangeProtectiveStop(position, now) {
    this.sql.exec(
      `UPDATE exchange_protective_stops
       SET stop_order_id = ?, stop_price = ?, desired_stop_price = ?, best_price = ?,
           stop_mode = ?, trail_type = ?, trail_started_candle = ?,
           last_trail_candle_start = ?, next_update_at = ?, last_stop_error = ?,
           updated_at = ?
       WHERE entry_order_id = ? AND status = 'active'`,
      position.stop_order_id,
      position.stop_price,
      position.desired_stop_price,
      position.best_price,
      position.stop_mode,
      position.trail_type,
      position.trail_started_candle,
      position.last_trail_candle_start,
      position.next_update_at,
      position.last_stop_error,
      now,
      position.entry_order_id
    );
    this.lastExchangeStopSnapshotAt.set(String(position.entry_order_id), now);
  }

  managePaperStop(position, ltp, now, strategy, candleStart, completedCandle) {
    const previousBestPrice = position.best_price ?? position.entry_price;
    const isLong = position.trade_side === "long";
    const bestPrice = isLong
      ? Math.max(previousBestPrice, ltp)
      : Math.min(previousBestPrice, ltp);
    const favorableMovePercent =
      (bestPrice - position.entry_price) / position.entry_price * (isLong ? 100 : -100);
    const usesCandleTrail = position.trail_type === "candle";
    const breakEvenReached = !usesCandleTrail &&
      strategy.breakEvenAtPercent !== null &&
      favorableMovePercent + 1e-9 >= strategy.breakEvenAtPercent;
    const trailingReached = favorableMovePercent + 1e-9 >= (
      usesCandleTrail
        ? strategy.candleTrailingStartAtPercent
        : strategy.trailingStartAtPercent
    );
    const candleBreakevenReached = usesCandleTrail &&
      strategy.candleBreakevenAtPercent !== undefined &&
      favorableMovePercent + 1e-9 >= strategy.candleBreakevenAtPercent;
    const previousMode = position.stop_mode;
    let stopMode = previousMode;
    let stopPrice = position.stop_price;
    let trailStartedCandle = position.trail_started_candle;
    let lastTrailCandleStart = position.last_trail_candle_start;

    if (usesCandleTrail) {
      if (stopMode === "initial" && candleBreakevenReached) {
        stopMode = "breakeven";
      }
      if (stopMode !== "candle_trailing" && trailingReached) {
        stopMode = "candle_trailing";
        trailStartedCandle = candleStart;
      } else if (position.stop_mode === "candle_trailing" && completedCandle) {
        const updatedPosition = this.applyCompletedCandleToPosition({
          ...position,
          best_price: bestPrice,
          stop_price: stopPrice,
          trail_started_candle: trailStartedCandle,
          last_trail_candle_start: lastTrailCandleStart
        }, completedCandle);
        stopPrice = updatedPosition.stop_price;
        lastTrailCandleStart = updatedPosition.last_trail_candle_start;
      }
    } else {
      if (stopMode === "initial" && breakEvenReached) {
        stopMode = "breakeven";
        stopPrice = isLong
          ? Math.max(stopPrice, position.entry_price)
          : Math.min(stopPrice, position.entry_price);
      }

      if (trailingReached) {
        stopMode = "trailing";
        const trailDistance = strategy.trailingDistancePercent / 100;
        const trailingStop = isLong
          ? bestPrice * (1 - trailDistance)
          : bestPrice * (1 + trailDistance);
        stopPrice = isLong
          ? Math.max(stopPrice, trailingStop)
          : Math.min(stopPrice, trailingStop);
      }
    }

    stopPrice = applyCandleProfitLock(
      stopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleBreakevenAtPercent,
      0
    );
    stopPrice = applyCandleProfitLock(
      stopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleProfitLockAtPercent,
      strategy.candleProfitLockToPercent
    );

    const bestChanged = bestPrice !== position.best_price;
    const stopChanged = stopPrice !== position.stop_price;
    const modeChanged = stopMode !== previousMode;
    const trailStateChanged =
      trailStartedCandle !== position.trail_started_candle ||
      lastTrailCandleStart !== position.last_trail_candle_start;
    if (!bestChanged && !stopChanged && !modeChanged && !trailStateChanged) return position;

    const managedPosition = {
      ...position,
      best_price: bestPrice,
      stop_price: stopPrice,
      stop_mode: stopMode,
      trail_started_candle: trailStartedCandle,
      last_trail_candle_start: lastTrailCandleStart
    };
    if (modeChanged) {
      this.state.storage.transactionSync(() => {
        this.persistPositionSnapshot(managedPosition, now);
        if (
          usesCandleTrail &&
          previousMode === "initial" &&
          candleBreakevenReached
        ) {
          this.recordPaperEvent("breakeven_activated", position.level_key, position.id, {
            stopPrice: position.entry_price,
            bestPrice
          }, now);
        }
        if (
          usesCandleTrail &&
          stopMode === "candle_trailing" &&
          previousMode !== "candle_trailing"
        ) {
          this.recordPaperEvent("trailing_activated", position.level_key, position.id, {
            trailingStartAtPercent: strategy.candleTrailingStartAtPercent,
            trailingMode: "completed_1m_candle",
            candleStart
          }, now);
        } else if (!usesCandleTrail && previousMode === "initial" && breakEvenReached) {
          this.recordPaperEvent("breakeven_activated", position.level_key, position.id, {
            stopPrice: position.entry_price,
            bestPrice
          }, now);
        }
        if (!usesCandleTrail && previousMode !== "trailing" && trailingReached) {
          this.recordPaperEvent("trailing_activated", position.level_key, position.id, {
            stopPrice,
            bestPrice,
            trailingDistancePercent: strategy.trailingDistancePercent
          }, now);
        }
      });
      this.persistedPositionCache.set(position.id, { ...managedPosition });
      this.lastPositionSnapshotAt.set(position.id, now);
    }

    return managedPosition;
  }

  closePaperPosition(position, now) {
    const exitPrice = position.stop_price;
    const direction = position.trade_side === "long" ? 1 : -1;
    const grossPnlUsd = (exitPrice - position.entry_price) *
      position.quantity_btc * direction;
    const outcome = grossPnlUsd < 0 ? "loss" : grossPnlUsd > 0 ? "profit" : "breakeven";
    const exitReason = position.stop_mode === "trailing" ||
      position.stop_mode === "candle_trailing"
      ? "trailing_stop"
      : position.stop_mode === "breakeven"
        ? "breakeven_stop"
        : "initial_stop";
    const tradeId = `trade:${position.id}`;

    this.state.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE paper_positions
         SET status = 'closed', best_price = ?, stop_price = ?, stop_mode = ?,
             trail_started_candle = ?, last_trail_candle_start = ?,
             closed_at = ?, exit_price = ?, exit_reason = ?, realized_pnl_usd = ?
         WHERE id = ?`,
        position.best_price,
        position.stop_price,
        position.stop_mode,
        position.trail_started_candle,
        position.last_trail_candle_start,
        now,
        exitPrice,
        exitReason,
        grossPnlUsd,
        position.id
      );
      this.sql.exec(
        `UPDATE paper_orders
         SET status = 'filled', price = ?, executed_at = ?, updated_at = ?
         WHERE id = ?`,
        position.stop_price,
        now,
        now,
        `stop:${position.id}`
      );
      this.sql.exec(
        `INSERT INTO paper_trades (
          id, position_id, trade_side, remark, resolution, pivot_lookback,
          quantity_btc, contract_count, leverage, entry_price, stop_price,
          exit_price, exit_reason, gross_pnl_usd,
          outcome, opened_at, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        tradeId,
        position.id,
        position.trade_side,
        position.remark ||
          paperTradeRemark(position.trade_side, {
            resolution: position.resolution,
            pivotLookback: position.pivot_lookback
          }),
        position.resolution,
        position.pivot_lookback,
        position.quantity_btc,
        position.contract_count,
        position.leverage,
        position.entry_price,
        position.stop_price,
        exitPrice,
        exitReason,
        grossPnlUsd,
        outcome,
        position.opened_at,
        now
      );
      this.recordPaperEvent("stop_filled", position.level_key, position.id, {
        exitPrice,
        grossPnlUsd,
        outcome,
        exitReason
      }, now);
    });
    this.openPositionCache.delete(position.id);
    this.persistedPositionCache.delete(position.id);
    this.lastPositionSnapshotAt.delete(position.id);
  }

  recordPaperEvent(eventType, levelKey, positionId, details, now = Date.now()) {
    this.sql.exec(
      `INSERT INTO paper_events (event_type, level_key, position_id, details, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      eventType,
      levelKey,
      positionId,
      JSON.stringify(details),
      now
    );
    this.paperRevision += 1;
  }

  async refreshPaperLevels(strategy) {
    const now = Date.now();
    const nowSeconds = Math.floor(now / 1000);
    const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
    const currentCandleStart = Math.floor(nowSeconds / candleSeconds) * candleSeconds;
    const start = currentCandleStart - 24 * 60 * 60;
    let sourceCandles;
    try {
      sourceCandles = await fetchDeltaCandles(strategy.resolution, start, nowSeconds + 1);
    } catch (error) {
      console.error(`Paper ${strategy.resolution}/${strategy.pivotLookback} swing refresh failed`, error);
      return;
    }

    if (!sourceCandles) {
      console.error(`Unable to refresh paper ${strategy.resolution}/${strategy.pivotLookback} levels`);
      return;
    }

    const candles = sourceCandles.map(candle => ({
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
      volume: Number(candle.volume)
    }));
    if (candles.some(candle =>
      !Number.isSafeInteger(candle.time) ||
      ![candle.open, candle.high, candle.low, candle.close, candle.volume]
        .every(Number.isFinite)
    )) {
      console.error(`Delta Exchange returned invalid ${strategy.resolution} paper candles`);
      return;
    }

    const completedCandles = candles.filter(candle => candle.time < currentCandleStart);
    const currentCandle = candles.find(candle => candle.time === currentCandleStart);
    const swings = findLiquiditySwings(
      completedCandles,
      strategy.pivotLookback,
      Math.max(completedCandles.length, 1)
    );
    const currentLtp = this.latest?.ltp ?? null;
    if (currentLtp === null) {
      console.error(`Cannot arm ${strategy.resolution}/${strategy.pivotLookback} levels without BTCUSD LTP`);
      return;
    }
    const latestHigh = latestUnbrokenSwing(swings.highs);
    const latestLow = latestUnbrokenSwing(swings.lows);
    const candidates = [
      ...(latestHigh && latestHigh.level > currentLtp
        ? [{ ...latestHigh, tradeSide: "long" }]
        : []),
      ...(latestLow && latestLow.level < currentLtp
        ? [{ ...latestLow, tradeSide: "short" }]
        : [])
    ].map(swing => ({
      ...swing,
      levelKey:
        `BTCUSD:${strategy.resolution}:${strategy.pivotLookback}:${swing.side}:${swing.pivotTime}`,
      orderId:
        `entry:BTCUSD:${strategy.resolution}:${strategy.pivotLookback}:${swing.side}:${swing.pivotTime}`
    }));
    const activeKeys = new Set(candidates.map(swing => swing.levelKey));
    const runtimeKey = paperStrategyKey(strategy);
    let refreshedRuntime;

    this.state.storage.transactionSync(() => {
      const pendingOrders = this.sql.exec(
        `SELECT id, level_key FROM paper_orders
         WHERE order_type = 'entry' AND status = 'pending'
           AND resolution = ? AND pivot_lookback = ?`,
        strategy.resolution,
        strategy.pivotLookback
      ).toArray();
      for (const order of pendingOrders) {
        if (activeKeys.has(order.level_key)) continue;
        this.sql.exec(
          "UPDATE paper_orders SET status = 'cancelled', updated_at = ? WHERE id = ?",
          now,
          order.id
        );
        this.recordPaperEvent("entry_cancelled", order.level_key, null, {
          reason: "Swing is no longer an active breakout level"
        }, now);
      }

      for (const swing of candidates) {
        const inserted = this.sql.exec(
          `INSERT OR IGNORE INTO paper_orders (
            id, level_key, order_type, trade_side, order_side, remark,
            resolution, pivot_lookback, price, status,
            pivot_time, zone_top, zone_bottom, quantity_btc, contract_count,
            leverage, created_at, updated_at
          ) VALUES (?, ?, 'entry', ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          swing.orderId,
          swing.levelKey,
          swing.tradeSide,
          swing.tradeSide === "long" ? "buy" : "sell",
          paperTradeRemark(swing.tradeSide, strategy),
          strategy.resolution,
          strategy.pivotLookback,
          swing.level,
          swing.pivotTime,
          swing.zoneTop,
          swing.zoneBottom,
          PAPER_CONFIG.positionSizeBtc,
          Math.round(PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.contractSizeBtc),
          PAPER_CONFIG.leverage,
          now,
          now
        );
        const reactivated = inserted.rowsWritten === 0 && this.sql.exec(
          `UPDATE paper_orders
           SET status = 'pending', price = ?, pivot_time = ?, zone_top = ?,
               zone_bottom = ?, updated_at = ?
           WHERE id = ? AND order_type = 'entry' AND status = 'cancelled'
             AND executed_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM exchange_order_attempts
               WHERE source_order_id = paper_orders.id
             )`,
          swing.level,
          swing.pivotTime,
          swing.zoneTop,
          swing.zoneBottom,
          now,
          swing.orderId
        ).rowsWritten > 0;
        if (inserted.rowsWritten > 0 || reactivated) {
          this.recordPaperEvent("entry_armed", swing.levelKey, null, {
            side: swing.tradeSide,
            level: swing.level
          }, now);
        }
      }

      if (currentCandle) {
        const runtime = this.strategyRuntimeCache.get(runtimeKey);
        const sameCandle = runtime.candle_start === currentCandleStart;
        const candleHigh = sameCandle
          ? Math.max(runtime.candle_high, currentCandle.high)
          : currentCandle.high;
        const candleLow = sameCandle
          ? Math.min(runtime.candle_low, currentCandle.low)
          : currentCandle.low;
        this.sql.exec(
          `UPDATE paper_strategy_runtime
           SET candle_start = ?, candle_open = ?, candle_high = ?, candle_low = ?,
               candle_close = ?, last_swing_refresh_at = ?
           WHERE strategy_key = ?`,
          currentCandleStart,
          sameCandle ? runtime.candle_open : currentCandle.open,
          candleHigh,
          candleLow,
          this.latest?.ltp ?? currentCandle.close,
          now,
          runtimeKey
        );
        refreshedRuntime = {
          ...runtime,
          candle_start: currentCandleStart,
          candle_open: sameCandle ? runtime.candle_open : currentCandle.open,
          candle_high: candleHigh,
          candle_low: candleLow,
          candle_close: this.latest?.ltp ?? currentCandle.close,
          last_swing_refresh_at: now
        };
      } else {
        const runtime = this.strategyRuntimeCache.get(runtimeKey);
        this.sql.exec(
          `UPDATE paper_strategy_runtime SET last_swing_refresh_at = ?
           WHERE strategy_key = ?`,
          now,
          runtimeKey
        );
        refreshedRuntime = {
          ...runtime,
          last_swing_refresh_at: now
        };
      }
    });

    this.strategyRuntimeCache.set(runtimeKey, refreshedRuntime);
    this.persistedStrategyRuntimeCache.set(runtimeKey, { ...refreshedRuntime });
    for (const [id, order] of this.pendingEntryCache) {
      if (
        order.resolution === strategy.resolution &&
        order.pivot_lookback === strategy.pivotLookback
      ) {
        this.pendingEntryCache.delete(id);
      }
    }
    const activeOrders = this.sql.exec(
      `SELECT * FROM paper_orders
       WHERE order_type = 'entry' AND status = 'pending'
         AND resolution = ? AND pivot_lookback = ?`,
      strategy.resolution,
      strategy.pivotLookback
    ).toArray();
    for (const order of activeOrders) {
      this.pendingEntryCache.set(order.id, order);
    }
    this.applyCompletedCandleTrail(strategy, completedCandles, now);
    this.broadcastPaperState();
  }

  getPaperState() {
    const ltp = this.latest?.ltp ?? null;
    const pendingOrders = this.sql.exec(
      `SELECT * FROM paper_orders
       WHERE order_type = 'entry' AND status = 'pending'
       ORDER BY created_at DESC LIMIT 100`
    ).toArray();
    const openPositions = [...this.openPositionCache.values()]
      .sort((left, right) => right.opened_at - left.opened_at)
      .map(position => ({
        ...position,
        unrealized_pnl_usd: ltp === null
          ? null
          : (ltp - position.entry_price) * position.quantity_btc *
            (position.trade_side === "long" ? 1 : -1)
      }));
    const recentTrades = this.sql.exec(
      "SELECT * FROM paper_trades ORDER BY closed_at DESC LIMIT 100"
    ).toArray();
    const realized = this.sql.exec(
      "SELECT COALESCE(SUM(gross_pnl_usd), 0) AS total FROM paper_trades"
    ).toArray()[0];
    const recentOrders = this.sql.exec(
      "SELECT * FROM paper_orders ORDER BY created_at DESC LIMIT 100"
    ).toArray();
    const recentEvents = this.sql.exec(
      "SELECT * FROM paper_events ORDER BY created_at DESC LIMIT 50"
    ).toArray();
    const realizedPnlUsd = realized.total;
    const unrealizedPnlUsd = openPositions.reduce(
      (total, position) => total + (position.unrealized_pnl_usd ?? 0),
      0
    );
    const marginUsedUsd = openPositions.reduce((total, position) => total + position.margin_usd, 0);

    return {
      mode: "PAPER ONLY",
      enabled: this.engineEnabled,
      feed: !this.engineEnabled
        ? "off"
        : this.socket?.readyState === WebSocket.OPEN ? "connected" : "connecting",
      orderUpdates: this.getPrivateWebSocketStatus(),
      symbol: "BTCUSD",
      ltp,
      strategy: {
        ...PAPER_CONFIG,
        contractCount: Math.round(
          PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.contractSizeBtc
        ),
        entryRules: "Long above swing highs; short below swing lows",
        fill: "At swing level",
        setups: PAPER_STRATEGIES.map(strategy => ({
          resolution: strategy.resolution,
          pivotLookback: strategy.pivotLookback,
          remarkPattern:
            `side_${Number.parseInt(strategy.resolution, 10)}_${strategy.pivotLookback}`,
          refreshIntervalSeconds: strategy.refreshIntervalMs / 1000,
          breakEvenAtPercent: strategy.breakEvenAtPercent,
          trailingStartAtPercent:
            strategy.candleTrailingStartAtPercent ?? strategy.trailingStartAtPercent,
          trailingDistancePercent: strategy.candleTrailingStartAtPercent === undefined
            ? strategy.trailingDistancePercent
            : null,
          candleTrailingStartAtPercent: strategy.candleTrailingStartAtPercent ?? null,
          maxInitialStopLossPercent: strategy.maxInitialStopLossPercent ?? null
        })),
        target: "No fixed target; close the full position when the stop is hit",
        sizePerSignal: "0.118 BTC for each setup signal; positions may overlap",
        reentry: "Once per swing level",
        feesAndFundingIncluded: false
      },
      summary: {
        pendingOrders: pendingOrders.length,
        openPositions: openPositions.length,
        realizedPnlUsd,
        unrealizedPnlUsd,
        marginUsedUsd
      },
      pendingOrders,
      openPositions,
      recentTrades,
      recentOrders,
      recentEvents
    };
  }

  async alarm() {
    this.alarmScheduled = false;
    if (!await this.getEngineEnabled()) {
      await this.stopEngine();
      return;
    }
    await this.ensureConnected();
    this.flushRuntimeSnapshot(Date.now());
  }

  broadcastLatest() {
    for (const send of this.clients) {
      try {
        send(`data: ${JSON.stringify(this.latest)}\n\n`);
      } catch {
        this.clients.delete(send);
      }
    }
  }

  paperStateSnapshot() {
    const ltp = this.latest?.ltp ?? null;
    const openPositions = [...this.openPositionCache.values()]
      .sort((left, right) => right.opened_at - left.opened_at)
      .map(position => ({
        ...position,
        unrealized_pnl_usd: ltp === null
          ? null
          : (ltp - position.entry_price) * position.quantity_btc *
            (position.trade_side === "long" ? 1 : -1)
      }));
    return {
      type: "paper-state",
      revision: this.paperRevision,
      enabled: this.engineEnabled,
      ltp,
      feed: !this.engineEnabled
        ? "off"
        : this.socket?.readyState === WebSocket.OPEN ? "connected" : "connecting",
      orderUpdates: this.getPrivateWebSocketStatus(),
      pendingOrders: [...this.pendingEntryCache.values()],
      openPositions
    };
  }

  broadcastPaperState() {
    if (this.paperClients.size === 0) return;
    const message = `data: ${JSON.stringify(this.paperStateSnapshot())}\n\n`;
    for (const send of this.paperClients) {
      send(message);
    }
  }

  async closeSseClients(clients, finalMessage) {
    await Promise.all([...clients].map(async send => {
      await send(finalMessage);
      await send.close();
    }));
  }

  async createSseResponse(
    request,
    clients = this.clients,
    initialData = this.latest ?? { symbol: "BTCUSD", status: "connecting" }
  ) {
    const enabled = await this.getEngineEnabled();
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    let closed = false;

    const close = async () => {
      if (closed) return;
      closed = true;
      clients.delete(send);
      try {
        await writer.close();
      } catch {
        return;
      }
    };
    const send = async text => {
      if (closed) return;
      try {
        await writer.write(encoder.encode(text));
      } catch {
        await close();
      }
    };
    send.close = close;

    const data = clients === this.paperClients
      ? this.paperStateSnapshot()
      : enabled
        ? initialData
        : {
          ...(this.latest ?? {}),
          symbol: "BTCUSD",
          status: "off",
          enabled: false
        };
    const initialMessage = `retry: 3000\n\ndata: ${JSON.stringify(data)}\n\n`;
    if (enabled) {
      clients.add(send);
      send(initialMessage);
      this.ensureConnected().catch(error => console.error("Paper engine startup failed", error));
    } else {
      send(initialMessage).then(close);
    }

    request.signal?.addEventListener("abort", () => {
      close();
    });

    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        "connection": "keep-alive",
        "x-content-type-options": "nosniff"
      }
    });
  }

  async createPrivateWebSocketSseResponse(request) {
    const enabled = await this.getEngineEnabled();
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    let closed = false;
    let keepAliveTimer = null;

    const close = async () => {
      if (closed) return;
      closed = true;
      this.orderUpdatesClients.delete(send);
      if (keepAliveTimer) clearInterval(keepAliveTimer);
      try {
        await writer.close();
      } catch {
        return;
      }
    };
    const send = async event => {
      if (closed) return;
      try {
        await writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      } catch {
        await close();
      }
    };

    this.orderUpdatesClients.add(send);
    await send({
      eventType: "connection_status",
      timestamp: Date.now(),
      status: this.getPrivateWebSocketStatus(),
      credentialSource: this.privateWebSocketCredentials()?.source ?? "none",
      paperEngineEnabled: enabled,
      lastError: this.privateWebSocketLastError
    });
    keepAliveTimer = setInterval(() => {
      if (closed) return;
      writer.write(encoder.encode(": keepalive\n\n")).catch(close);
    }, 15_000);
    request.signal?.addEventListener("abort", () => close());
    if (enabled || this.privateWebSocketCredentials()) this.connectPrivateWebSocket();

    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store, no-transform",
        "connection": "keep-alive",
        "x-content-type-options": "nosniff"
      }
    });
  }

  startKeepAlive() {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        try {
          this.socket.send(JSON.stringify({ type: "ping" }));
        } catch (error) {
          console.error("Delta WebSocket keep-alive failed", error);
          this.scheduleReconnect();
        }
      }
    }, 30_000);
  }

  scheduleReconnect() {
    if (!this.engineEnabled || this.reconnectTimer) return;
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = null;
    const socket = this.socket;
    this.socket = null;
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    ) {
      socket.close();
    }
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      await this.connectWebSocket();
    }, 3_000);
  }
}

function firstNumber(...values) {
  for (const value of values) {
    const number = numberOrNull(value);
    if (number !== null) return number;
  }
  return null;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toIsoTimestamp(value) {
  const timestamp = numberOrNull(value);
  return timestamp === null ? null : new Date(timestamp / 1000).toISOString();
}

function jsonResponse(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store",
      ...extraHeaders
    }
  });
}

const ORDER_UPDATES_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Delta Demo Order Updates</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: radial-gradient(circle at top, #18324d, #080d14 55%); color: #eef6ff; }
    main { width: min(1100px, calc(100% - 32px)); margin: 36px auto; padding: 28px; border: 1px solid #ffffff20; border-radius: 20px; background: #0d1624ed; box-shadow: 0 24px 80px #0008; }
    header { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 16px; }
    .eyebrow { color: #87a4c2; letter-spacing: .16em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(24px, 5vw, 32px); }
    nav { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 16px; }
    a { color: #85c7ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .badge { display: inline-flex; gap: 9px; align-items: center; padding: 9px 12px; border: 1px solid #ffffff25; border-radius: 999px; color: #f5d38b; font-size: 13px; font-weight: 700; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #f5b642; }
    .dot.live { background: #52d9a2; box-shadow: 0 0 12px #52d9a2; }
    .dot.error { background: #ff7777; }
    .notice { margin: 22px 0; padding: 14px 16px; border: 1px solid #ffffff18; border-radius: 10px; background: #142337; color: #a9bdd3; line-height: 1.5; }
    .events { display: grid; gap: 10px; }
    .event { padding: 13px 15px; border: 1px solid #ffffff18; border-radius: 10px; background: #101b2a; }
    .event-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .event-type { color: #eef6ff; font-weight: 700; overflow-wrap: anywhere; }
    time { color: #87a4c2; font-size: 12px; }
    pre { margin: 0; color: #a9bdd3; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
    #empty { padding: 24px; color: #87a4c2; text-align: center; border: 1px dashed #ffffff25; border-radius: 10px; }
    .credentials { margin: 22px 0; padding: 18px; border: 1px solid #ffffff18; border-radius: 12px; background: #142337; }
    .credentials h2 { margin: 0 0 12px; font-size: 18px; }
    .credential-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; align-items: end; }
    .credential-form label { display: grid; gap: 7px; color: #a9bdd3; font-size: 13px; }
    .credential-form input { width: 100%; padding: 10px 12px; border: 1px solid #ffffff30; border-radius: 8px; background: #080d14; color: #eef6ff; font: inherit; }
    button { border: 1px solid #ffffff30; border-radius: 8px; padding: 9px 13px; background: #18324d; color: #eef6ff; font: inherit; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .credential-note { margin: 10px 0; color: #87a4c2; font-size: 13px; line-height: 1.5; }
    #connection-message, #last-error { color: #f5d38b; }
    @media (max-width: 600px) { main { padding: 20px 14px; } }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <div class="eyebrow">Delta Exchange Demo · Private WebSocket</div>
        <h1>Order and position updates</h1>
        <nav><a href="/">Live price</a><a href="/candles">24-hour candles</a><a href="/paper">Paper trades</a><a href="/database">SQLite data</a></nav>
      </div>
      <span class="badge"><span id="status-dot" class="dot"></span><span id="status">Connecting to monitor…</span></span>
    </header>
    <div class="notice">
      Live WebSocket messages are streamed to this page only and are not saved. The monitor does not
      start the paper engine. Its private WebSocket can connect independently of the paper engine
      when temporary credentials or Worker secrets are available.
    </div>
    <section class="credentials">
      <h2>Connect Delta Demo WebSocket</h2>
      <p class="credential-note">Connection: <strong id="connection-status">Checking…</strong> · Credentials: <strong id="credential-source">—</strong></p>
      <p id="last-error" class="credential-note" role="status" aria-live="polite"></p>
      <form id="credentials-form" class="credential-form">
        <label>API key
          <input id="api-key" type="password" maxlength="512" autocomplete="off" spellcheck="false" required disabled>
        </label>
        <label>API secret
          <input id="api-secret" type="password" maxlength="512" autocomplete="off" spellcheck="false" required disabled>
        </label>
        <div>
          <button id="connect" type="submit" disabled>Connect WebSocket</button>
          <button id="clear" type="button" hidden disabled>Clear temporary credentials</button>
        </div>
      </form>
      <p id="connection-message" class="credential-note" role="status" aria-live="polite"></p>
      <p class="credential-note">Temporary credentials are held in server memory only, not saved to SQLite or browser storage, and are lost if the Durable Object restarts. Worker secrets are used when temporary credentials are cleared. Connecting here does not start the paper engine or place orders.</p>
    </section>
    <section id="events" class="events" aria-live="polite">
      <div id="empty">Waiting for live WebSocket events…</div>
    </section>
  </main>
  <script>
    const status = document.querySelector("#status");
    const statusDot = document.querySelector("#status-dot");
    const events = document.querySelector("#events");
    const empty = document.querySelector("#empty");
    const form = document.querySelector("#credentials-form");
    const apiKeyInput = document.querySelector("#api-key");
    const apiSecretInput = document.querySelector("#api-secret");
    const connectButton = document.querySelector("#connect");
    const clearButton = document.querySelector("#clear");
    const connectionMessage = document.querySelector("#connection-message");
    const maxEvents = 200;
    const source = new EventSource("/api/order-updates/events");

    function setControlsEnabled(enabled) {
      apiKeyInput.disabled = !enabled;
      apiSecretInput.disabled = !enabled;
      connectButton.disabled = !enabled;
      clearButton.disabled = !enabled;
    }

    function setStatus(value) {
      status.textContent = value.replaceAll("_", " ");
      document.querySelector("#connection-status").textContent = value.replaceAll("_", " ");
      statusDot.classList.toggle("live", value === "connected" || value === "subscribed");
      statusDot.classList.toggle("error", value === "error" || value === "authentication_failed" || value === "not_configured");
    }

    function updateConfiguration(state) {
      if (typeof state.status === "string") setStatus(state.status);
      if (typeof state.credentialSource === "string") {
        document.querySelector("#credential-source").textContent =
          state.credentialSource === "temporary"
            ? "temporary server memory"
            : state.credentialSource === "worker_secrets"
              ? "Worker secrets"
              : "not configured";
        clearButton.hidden = state.credentialSource !== "temporary";
      }
      if ("lastError" in state) {
        document.querySelector("#last-error").textContent = state.lastError || "";
      }
    }

    function appendEvent(event) {
      updateConfiguration(event);
      if (empty.isConnected) empty.remove();
      const card = document.createElement("article");
      card.className = "event";
      const head = document.createElement("div");
      head.className = "event-head";
      const label = document.createElement("span");
      label.className = "event-type";
      label.textContent = event.eventType || "WebSocket event";
      const timestamp = document.createElement("time");
      timestamp.dateTime = new Date(event.timestamp || Date.now()).toISOString();
      timestamp.textContent = new Date(event.timestamp || Date.now()).toLocaleString();
      const details = document.createElement("pre");
      const rest = { ...event };
      delete rest.eventType;
      delete rest.timestamp;
      details.textContent = JSON.stringify(rest, null, 2);
      head.append(label, timestamp);
      card.append(head, details);
      events.prepend(card);
      while (events.children.length > maxEvents) events.lastElementChild.remove();
    }

    source.onmessage = message => {
      try {
        appendEvent(JSON.parse(message.data));
      } catch {
        setStatus("invalid event received");
      }
    };
    source.onerror = () => {
      setStatus("monitor stream reconnecting");
      connectionMessage.textContent = "Status stream reconnecting…";
    };
    source.onopen = () => { connectionMessage.textContent = ""; };

    async function loadConfiguration() {
      try {
        const response = await fetch("/api/order-updates/connection", {
          cache: "no-store",
          credentials: "same-origin"
        });
        const result = await response.json();
        if (response.status === 401) {
          setControlsEnabled(false);
          connectionMessage.textContent = "Admin session expired. Sign in again to manage credentials.";
          return;
        }
        if (!response.ok) throw new Error(result.error || "Could not load WebSocket settings");
        setControlsEnabled(true);
        updateConfiguration(result);
      } catch (error) {
        connectionMessage.textContent = error.message;
      }
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      connectionMessage.textContent = "";
      let apiKey = apiKeyInput.value.trim();
      let apiSecret = apiSecretInput.value.trim();
      apiKeyInput.value = "";
      apiSecretInput.value = "";
      connectButton.disabled = true;
      try {
        const response = await fetch("/api/order-updates/connection", {
          method: "POST",
          cache: "no-store",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ apiKey, apiSecret })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not connect WebSocket");
        updateConfiguration(result);
        connectionMessage.textContent = "Connection started.";
      } catch (error) {
        connectionMessage.textContent = error.message;
      } finally {
        apiKey = "";
        apiSecret = "";
        apiKeyInput.value = "";
        apiSecretInput.value = "";
        setControlsEnabled(true);
      }
    });

    clearButton.addEventListener("click", async () => {
      clearButton.disabled = true;
      connectionMessage.textContent = "";
      try {
        const response = await fetch("/api/order-updates/connection", {
          method: "DELETE",
          cache: "no-store",
          credentials: "same-origin"
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not clear temporary credentials");
        updateConfiguration(result);
        connectionMessage.textContent = "Temporary credentials cleared.";
      } catch (error) {
        connectionMessage.textContent = error.message;
      } finally {
        setControlsEnabled(true);
      }
    });

    loadConfiguration();
  </script>
</body>
</html>`;

const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BTCUSD Live LTP</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: radial-gradient(circle at top, #18324d, #080d14 55%); color: #eef6ff; }
    main { width: min(560px, calc(100% - 32px)); padding: 32px; border: 1px solid #ffffff20; border-radius: 24px; background: #0d1624cc; box-shadow: 0 24px 80px #0008; }
    .eyebrow { color: #87a4c2; letter-spacing: .16em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 8px 0 28px; font-size: 22px; }
    .ltp { margin: 0; font-size: clamp(48px, 12vw, 76px); font-variant-numeric: tabular-nums; line-height: 1; }
    .meta { display: flex; gap: 12px; margin-top: 24px; color: #a9bdd3; }
    .badge { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; font-size: 13px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #f5b642; box-shadow: 0 0 14px currentColor; }
    .dot.live { background: #52d9a2; color: #52d9a2; }
    .engine-control { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 24px; padding: 14px; border: 1px solid #ffffff20; border-radius: 12px; }
    .engine-control small { display: block; margin-top: 5px; color: #a9bdd3; }
    button { border: 1px solid #ffffff30; border-radius: 8px; padding: 9px 13px; background: #18324d; color: #eef6ff; font: inherit; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    #control-message { min-height: 1.4em; color: #ff9a9a; font-size: 13px; }
    #login-link { color: #85c7ff; }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">Delta Exchange</div>
    <h1>BTCUSD Perpetual LTP</h1>
    <nav><a href="/">Live price</a><a href="/candles">Last 24 hours · 1 minute</a><a href="/paper">Paper trades</a><a href="/order-updates">Order updates</a><a href="/database">SQLite data</a></nav>
    <div class="engine-control">
      <div>
        <strong id="engine-state">Checking engine…</strong>
        <small>Off pauses the live feed and paper engine.</small>
      </div>
      <button id="engine-toggle" type="button" disabled>Checking…</button>
    </div>
    <p id="control-message" role="status"></p>
    <a id="login-link" href="/login" hidden>Sign in to control the engine</a>
    <p class="ltp" id="ltp">Connecting...</p>
    <div class="meta">
      <span id="mark"></span>
      <span class="badge"><span class="dot" id="dot"></span><span id="status">Connecting</span></span>
    </div>
  </main>
  <script>
    const ltp = document.querySelector("#ltp");
    const mark = document.querySelector("#mark");
    const status = document.querySelector("#status");
    const dot = document.querySelector("#dot");
    const engineState = document.querySelector("#engine-state");
    const engineToggle = document.querySelector("#engine-toggle");
    const controlMessage = document.querySelector("#control-message");
    const loginLink = document.querySelector("#login-link");
    let engineEnabled = false;
    let source = null;

    function setEngineEnabled(enabled, feed = enabled ? "connecting" : "off") {
      engineEnabled = enabled;
      engineState.textContent = enabled ? "Engine is on" : "Engine is off";
      engineToggle.textContent = enabled ? "Turn off" : "Turn on";
      status.textContent = enabled ? feed : "Off";
      if (enabled && !source) {
        source = new EventSource("/events");
        source.onmessage = handleFeedMessage;
        source.onerror = () => {
          status.textContent = engineEnabled ? "Reconnecting" : "Off";
          dot.classList.remove("live");
        };
      } else if (!enabled && source) {
        source.close();
        source = null;
        dot.classList.remove("live");
      }
    }

    function handleFeedMessage(event) {
      const data = JSON.parse(event.data);
      if (data.enabled === false || data.status === "off") {
        setEngineEnabled(false);
        return;
      }
      if (typeof data.ltp === "number") {
        ltp.textContent = "$" + data.ltp.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
        mark.textContent = data.mark_price ? "Mark $" + data.mark_price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "";
        status.textContent = "Live";
        dot.classList.add("live");
      } else {
        status.textContent = "Connecting";
      }
    }

    async function loadEngineStatus() {
      try {
        const response = await fetch("/api/runtime/status", { cache: "no-store" });
        const state = await response.json();
        if (!response.ok) throw new Error(state.error || "Could not read engine status");
        setEngineEnabled(state.enabled, state.feed);
      } catch (error) {
        engineState.textContent = "Engine status unavailable";
        controlMessage.textContent = error.message;
      } finally {
        engineToggle.disabled = false;
      }
    }

    engineToggle.addEventListener("click", async () => {
      engineToggle.disabled = true;
      controlMessage.textContent = "";
      loginLink.hidden = true;
      try {
        const response = await fetch("/api/runtime/control", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ enabled: !engineEnabled })
        });
        const state = await response.json();
        if (!response.ok) {
          if (response.status === 401) loginLink.hidden = false;
          throw new Error(state.error || "Could not change engine state");
        }
        setEngineEnabled(state.enabled, state.feed);
      } catch (error) {
        controlMessage.textContent = error.message;
      } finally {
        engineToggle.disabled = false;
      }
    });

    loadEngineStatus();
  </script>
</body>
</html>`;

const CANDLES_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BTCUSD 1-minute candles</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: radial-gradient(circle at top, #18324d, #080d14 55%); color: #eef6ff; }
    main { width: min(1120px, calc(100% - 32px)); margin: 40px auto; padding: 28px; border: 1px solid #ffffff20; border-radius: 20px; background: #0d1624ed; box-shadow: 0 24px 80px #0008; }
    header { display: flex; flex-wrap: wrap; align-items: end; gap: 16px; justify-content: space-between; margin-bottom: 20px; }
    .eyebrow { color: #87a4c2; letter-spacing: .16em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(22px, 5vw, 30px); }
    nav { display: flex; gap: 16px; margin-top: 18px; }
    a { color: #85c7ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .actions { display: flex; align-items: center; gap: 14px; color: #a9bdd3; font-size: 13px; }
    button { border: 1px solid #ffffff30; border-radius: 8px; padding: 9px 13px; background: #18324d; color: #eef6ff; font: inherit; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .swing-control { display: grid; gap: 4px; }
    select { border: 1px solid #ffffff30; border-radius: 8px; padding: 8px 10px; background: #142337; color: #eef6ff; font: inherit; }
    .table-wrap { max-height: 72vh; overflow: auto; border: 1px solid #ffffff18; border-radius: 10px; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; white-space: nowrap; }
    th, td { padding: 11px 14px; border-bottom: 1px solid #ffffff12; text-align: right; }
    th { position: sticky; top: 0; z-index: 1; background: #142337; color: #a9bdd3; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
    th:first-child, td:first-child { text-align: left; }
    tbody tr:hover { background: #ffffff09; }
    .message { padding: 16px; color: #a9bdd3; }
    .message.error { color: #ff9a9a; }
    .swing-section { margin-top: 32px; }
    .swing-heading { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 16px; margin-bottom: 12px; }
    .swing-heading h2 { margin: 8px 0 0; font-size: 22px; }
    .attribution { display: block; margin: 12px 0; color: #87a4c2; font-size: 12px; line-height: 1.5; }
    .status-qualified { color: #52d9a2; }
    .status-broken { color: #ff9a9a; }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <div class="eyebrow">Delta Exchange · BTCUSD Perpetual</div>
        <h1>Last 24 hours · 1-minute candles</h1>
        <nav><a href="/">Live price</a><a href="/candles">24-hour candles</a><a href="/paper">Paper trades</a><a href="/order-updates">Order updates</a><a href="/database">SQLite data</a></nav>
      </div>
      <div class="actions">
        <span id="updated" aria-live="polite">Loading candles…</span>
        <button id="refresh" type="button">Refresh</button>
      </div>
    </header>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Time</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Volume</th></tr></thead>
        <tbody id="candles"></tbody>
      </table>
      <div class="message" id="message" hidden></div>
    </div>
    <section class="swing-section">
      <header class="swing-heading">
        <div>
          <div class="eyebrow">BTCUSD Perpetual</div>
          <h2>Liquidity swings</h2>
        </div>
        <div class="actions">
          <span id="swing-updated" aria-live="polite">Loading swings…</span>
          <label class="swing-control">Interval
            <select id="swing-resolution">
              <option value="1m">1 minute</option>
              <option value="3m">3 minutes</option>
              <option value="5m">5 minutes</option>
              <option value="15m" selected>15 minutes</option>
            </select>
          </label>
          <label class="swing-control">Pivot points
            <select id="swing-pivot">
              <option value="5">5</option>
              <option value="7">7</option>
              <option value="14" selected>14</option>
            </select>
          </label>
          <button id="refresh-swings" type="button">Refresh swings</button>
        </div>
      </header>
      <p id="swing-config">Pivot points are counted on each side. A swing is confirmed after the selected number of following candles.</p>
      <small class="attribution">
        Adapted from Liquidity Swings by LuxAlgo. Noncommercial use under
        <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-NC-SA 4.0</a>.
      </small>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Side</th><th>Pivot time</th><th>Confirmed</th><th>Level</th><th>Zone</th><th>Intersections</th><th>Intersection volume</th><th>Status</th></tr></thead>
          <tbody id="swings"></tbody>
        </table>
        <div class="message" id="swing-message" hidden></div>
      </div>
    </section>
  </main>
  <script>
    const body = document.querySelector("#candles");
    const message = document.querySelector("#message");
    const updated = document.querySelector("#updated");
    const refresh = document.querySelector("#refresh");
    const swingsBody = document.querySelector("#swings");
    const swingMessage = document.querySelector("#swing-message");
    const swingUpdated = document.querySelector("#swing-updated");
    const refreshSwings = document.querySelector("#refresh-swings");
    const swingResolution = document.querySelector("#swing-resolution");
    const swingPivot = document.querySelector("#swing-pivot");
    const swingConfig = document.querySelector("#swing-config");

    async function loadCandles() {
      refresh.disabled = true;
      updated.textContent = "Loading candles…";
      message.hidden = true;

      try {
        const response = await fetch("/api/candles", { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load candle history");

        body.replaceChildren();
        for (const candle of result.candles.slice().reverse()) {
          const row = document.createElement("tr");
          const values = [
            new Date(Number(candle.time) * 1000).toLocaleString(),
            Number(candle.open).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.high).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.low).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.close).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.volume).toLocaleString(undefined, { maximumFractionDigits: 4 })
          ];
          for (const value of values) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.append(cell);
          }
          body.append(row);
        }

        updated.textContent = result.candles.length + " candles · Updated " + new Date().toLocaleTimeString();
      } catch (error) {
        message.textContent = error.message;
        message.classList.add("error");
        message.hidden = false;
        updated.textContent = "Update failed";
      } finally {
        refresh.disabled = false;
      }
    }

    async function loadLiquiditySwings() {
      refreshSwings.disabled = true;
      swingUpdated.textContent = "Loading swings…";
      swingMessage.hidden = true;
      swingMessage.classList.remove("error");

      try {
        const params = new URLSearchParams({
          resolution: swingResolution.value,
          pivot: swingPivot.value
        });
        const response = await fetch("/api/liquidity-swings?" + params, { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load liquidity swings");

        const swings = [
          ...result.highs.map(swing => ({ ...swing, side: "High" })),
          ...result.lows.map(swing => ({ ...swing, side: "Low" }))
        ].sort((left, right) => right.pivotTime - left.pivotTime);
        swingsBody.replaceChildren();

        for (const swing of swings) {
          const row = document.createElement("tr");
          const values = [
            swing.side,
            new Date(swing.pivotTime * 1000).toLocaleString(),
            new Date(swing.confirmedAt * 1000).toLocaleString(),
            Number(swing.level).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(swing.zoneTop).toLocaleString(undefined, { maximumFractionDigits: 2 }) +
              " – " +
              Number(swing.zoneBottom).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            String(swing.intersectionCount),
            Number(swing.intersectionVolume).toLocaleString(undefined, { maximumFractionDigits: 4 }),
            swing.status
          ];
          for (const value of values) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.append(cell);
          }
          row.lastElementChild.classList.add("status-" + swing.status);
          swingsBody.append(row);
        }

        swingUpdated.textContent = swings.length + " swings · " + result.candleCount +
          " " + result.resolution + " candles · Updated " + new Date().toLocaleTimeString();
        swingConfig.textContent = "Pivot lookback: " + result.pivotLookback +
          " candles on each side. Swings are confirmed after the " +
          result.pivotLookback + " following candles.";
        if (swings.length === 0) {
          swingMessage.textContent = "No confirmed pivot swings in the current 24-hour window.";
          swingMessage.hidden = false;
        }
      } catch (error) {
        swingMessage.textContent = error.message;
        swingMessage.classList.add("error");
        swingMessage.hidden = false;
        swingUpdated.textContent = "Update failed";
      } finally {
        refreshSwings.disabled = false;
      }
    }

    refresh.addEventListener("click", loadCandles);
    refreshSwings.addEventListener("click", loadLiquiditySwings);
    swingResolution.addEventListener("change", loadLiquiditySwings);
    swingPivot.addEventListener("change", loadLiquiditySwings);
    loadCandles();
    loadLiquiditySwings();
    setInterval(loadCandles, 60_000);
    setInterval(loadLiquiditySwings, 60_000);
  </script>
</body>
</html>`;

const PAPER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BTCUSD Paper Trading</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: radial-gradient(circle at top, #18324d, #080d14 55%); color: #eef6ff; }
    main { width: min(1240px, calc(100% - 32px)); margin: 36px auto; padding: 28px; border: 1px solid #ffffff20; border-radius: 20px; background: #0d1624ed; box-shadow: 0 24px 80px #0008; }
    header { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 16px; }
    .eyebrow { color: #87a4c2; letter-spacing: .16em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(24px, 5vw, 32px); }
    h2 { margin: 0 0 12px; font-size: 20px; }
    nav { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 16px; }
    a { color: #85c7ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .badge { display: inline-flex; gap: 8px; align-items: center; padding: 7px 10px; border: 1px solid #52d9a255; border-radius: 999px; color: #52d9a2; font-size: 12px; font-weight: 700; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
    button { border: 1px solid #ffffff30; border-radius: 8px; padding: 9px 13px; background: #18324d; color: #eef6ff; font: inherit; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .notice { margin: 22px 0; padding: 14px 16px; border: 1px solid #f5b64255; border-radius: 10px; background: #f5b6420d; color: #f5d38b; line-height: 1.5; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; margin: 20px 0 28px; }
    .card { padding: 16px; border: 1px solid #ffffff18; border-radius: 12px; background: #142337; }
    .label { color: #a9bdd3; font-size: 12px; }
    .value { margin-top: 8px; font-size: 22px; font-variant-numeric: tabular-nums; }
    .section { margin-top: 28px; }
    .table-wrap { overflow: auto; border: 1px solid #ffffff18; border-radius: 10px; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; white-space: nowrap; }
    th, td { padding: 10px 12px; border-bottom: 1px solid #ffffff12; text-align: left; }
    th { background: #142337; color: #a9bdd3; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
    td.numeric { text-align: right; }
    .positive { color: #52d9a2; }
    .negative { color: #ff9a9a; }
    .muted, .empty { color: #87a4c2; }
    .empty { padding: 16px; }
    #error { color: #ff9a9a; }
    @media (max-width: 600px) { main { padding: 20px 14px; } .value { font-size: 19px; } }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <div class="eyebrow">BTCUSD · Durable Object SQLite</div>
        <h1>Paper trading</h1>
        <nav><a href="/">Live price</a><a href="/candles">24-hour candles</a><a href="/order-updates">Order updates</a><a href="/database">SQLite data</a></nav>
      </div>
      <div class="actions">
        <span class="muted" id="updated" aria-live="polite">Not refreshed yet</span>
        <button id="refresh" type="button">Refresh data</button>
        <span class="badge"><span class="dot"></span>SIMULATION ONLY</span>
      </div>
    </header>
    <div class="notice">
      Paper positions are simulated; when enabled and configured, demo entry orders are also
      submitted. Two independent setups run: 15-minute/14-pivot uses the
      trigger candle's low/high as its initial stop, moves to entry at +0.50%, then trails 0.50% from
      best LTP after +0.90%; new 1-minute/14-pivot positions use the entry candle's low (long) or
      high (short) as the initial stop, capped at 0.20% risk from entry. If that candle extreme is
      not protective, the 0.20% cap is used. After +0.40%, candle trailing uses each completed
      1-minute candle's low (long) or high (short), only tightening the stop. Already-open
      1-minute positions keep their existing stop rules. Only the
      latest unbroken high and low per setup remain pending;
      older pending entries are canceled. Existing positions continue independently. There is no
      fixed target; each full position exits by its stop. Each signal uses 0.118 BTC (118 contracts)
      at 200x, so the two setups may overlap.
      P&amp;L is gross and excludes fees, funding, and slippage.
    </div>
    <div id="error" role="status" aria-live="polite"></div>
    <section class="cards" aria-label="Paper trading summary">
      <div class="card"><div class="label">BTCUSD LTP</div><div class="value" id="ltp">Connecting…</div></div>
      <div class="card"><div class="label">Feed</div><div class="value" id="feed">Connecting…</div></div>
      <div class="card"><div class="label">Pending entries</div><div class="value" id="pending-count">—</div></div>
      <div class="card"><div class="label">Open positions</div><div class="value" id="open-count">—</div></div>
      <div class="card"><div class="label">Realized gross P&amp;L</div><div class="value" id="realized">—</div></div>
      <div class="card"><div class="label">Unrealized gross P&amp;L</div><div class="value" id="unrealized">—</div></div>
      <div class="card"><div class="label">Estimated margin in use</div><div class="value" id="margin">—</div></div>
    </section>
    <section class="section">
      <h2>Pending entry orders</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Side</th><th>Remark</th><th>Entry level</th><th>BTC</th><th>Contracts</th><th>Pivot time</th><th>Status</th></tr></thead>
        <tbody id="pending-orders"></tbody>
      </table><div class="empty" id="pending-empty" hidden>No pending entry orders.</div></div>
    </section>
    <section class="section">
      <h2>Open positions</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Side</th><th>Remark</th><th>Entry</th><th>Best LTP</th><th>Stop</th><th>Stop mode</th><th>Mark-to-LTP P&amp;L</th><th>BTC</th><th>Contracts</th><th>Opened</th></tr></thead>
        <tbody id="positions"></tbody>
      </table><div class="empty" id="positions-empty" hidden>No open positions.</div></div>
    </section>
    <section class="section">
      <h2>Recent closed trades</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Side</th><th>Remark</th><th>Entry</th><th>Stop / exit</th><th>Exit reason</th><th>Gross P&amp;L</th><th>Outcome</th><th>Closed</th></tr></thead>
        <tbody id="trades"></tbody>
      </table><div class="empty" id="trades-empty" hidden>No closed trades yet.</div></div>
    </section>
    <section class="section">
      <h2>Recent engine events</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Time</th><th>Event</th><th>Level</th><th>Details</th></tr></thead>
        <tbody id="events"></tbody>
      </table><div class="empty" id="events-empty" hidden>No engine events yet.</div></div>
    </section>
  </main>
  <script>
    const formatPrice = value => value == null ? "—" : "$" + Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const formatUsd = value => value == null ? "—" : (Number(value) < 0 ? "-$" : "$") + Math.abs(Number(value)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const formatTime = value => value == null ? "—" : new Date(Number(value)).toLocaleString();
    const setText = (selector, value) => { document.querySelector(selector).textContent = value; };
    const refreshButton = document.querySelector("#refresh");
    let refreshInProgress = false;
    let refreshQueued = false;

    function renderRows(selector, emptySelector, rows, columns, emptyMessage) {
      const body = document.querySelector(selector);
      body.replaceChildren();
      document.querySelector(emptySelector).hidden = rows.length > 0;
      document.querySelector(emptySelector).textContent = emptyMessage;
      for (const rowData of rows) {
        const row = document.createElement("tr");
        for (const column of columns) {
          const cell = document.createElement("td");
          const value = column.value(rowData);
          cell.textContent = value == null ? "—" : String(value);
          if (column.numeric) cell.classList.add("numeric");
          if (column.pnl && Number(value) < 0) cell.classList.add("negative");
          if (column.pnl && Number(value) >= 0) cell.classList.add("positive");
          row.append(cell);
        }
        body.append(row);
      }
    }

    function renderPendingOrders(rows) {
      renderRows("#pending-orders", "#pending-empty", rows, [
        { value: row => row.trade_side.toUpperCase() },
        { value: row => row.remark },
        { value: row => formatPrice(row.price), numeric: true },
        { value: row => row.quantity_btc, numeric: true },
        { value: row => row.contract_count, numeric: true },
        { value: row => formatTime(row.pivot_time * 1000) },
        { value: row => row.status }
      ], "No pending entry orders.");
    }

    function renderOpenPositions(rows) {
      renderRows("#positions", "#positions-empty", rows, [
        { value: row => row.trade_side.toUpperCase() },
        { value: row => row.remark },
        { value: row => formatPrice(row.entry_price), numeric: true },
        { value: row => formatPrice(row.best_price), numeric: true },
        { value: row => formatPrice(row.stop_price), numeric: true },
        { value: row => row.stop_mode },
        { value: row => formatUsd(row.unrealized_pnl_usd), numeric: true, pnl: true },
        { value: row => row.quantity_btc, numeric: true },
        { value: row => row.contract_count, numeric: true },
        { value: row => formatTime(row.opened_at) }
      ], "No open positions.");
    }

    function updateLivePaperState(state) {
      setText("#ltp", formatPrice(state.ltp));
      setText("#feed", state.feed);
      setText("#pending-count", String(state.pendingOrders.length));
      setText("#open-count", String(state.openPositions.length));
      setText("#unrealized", formatUsd(state.openPositions.reduce(
        (total, position) => total + (position.unrealized_pnl_usd ?? 0),
        0
      )));
      setText("#margin", formatUsd(state.openPositions.reduce(
        (total, position) => total + position.margin_usd,
        0
      )));
      renderPendingOrders(state.pendingOrders);
      renderOpenPositions(state.openPositions);
    }

    async function refresh() {
      if (refreshInProgress) {
        refreshQueued = true;
        return;
      }
      refreshInProgress = true;
      refreshButton.disabled = true;
      refreshButton.textContent = "Refreshing…";
      try {
        const response = await fetch("/api/paper/state", { cache: "no-store" });
        const state = await response.json();
        if (!response.ok) throw new Error(state.error || "Could not load paper trading state");
        document.querySelector("#error").textContent = "";
        setText("#updated", "Updated " + new Date().toLocaleTimeString());
        setText("#ltp", formatPrice(state.ltp));
        setText("#feed", state.feed);
        setText("#pending-count", String(state.summary.pendingOrders));
        setText("#open-count", String(state.summary.openPositions));
        setText("#realized", formatUsd(state.summary.realizedPnlUsd));
        setText("#unrealized", formatUsd(state.summary.unrealizedPnlUsd));
        setText("#margin", formatUsd(state.summary.marginUsedUsd));

        renderPendingOrders(state.pendingOrders);
        renderOpenPositions(state.openPositions);
        renderRows("#trades", "#trades-empty", state.recentTrades, [
          { value: row => row.trade_side.toUpperCase() },
          { value: row => row.remark },
          { value: row => formatPrice(row.entry_price), numeric: true },
          { value: row => formatPrice(row.exit_price), numeric: true },
          { value: row => row.exit_reason },
          { value: row => formatUsd(row.gross_pnl_usd), numeric: true, pnl: true },
          { value: row => row.outcome },
          { value: row => formatTime(row.closed_at) }
        ], "No closed trades yet.");
        renderRows("#events", "#events-empty", state.recentEvents, [
          { value: row => formatTime(row.created_at) },
          { value: row => row.event_type },
          { value: row => row.level_key },
          { value: row => row.details }
        ], "No engine events yet.");
      } catch (error) {
        document.querySelector("#error").textContent = error.message;
        setText("#updated", "Refresh failed");
      } finally {
        refreshButton.disabled = false;
        refreshButton.textContent = "Refresh data";
        refreshInProgress = false;
        if (refreshQueued) {
          refreshQueued = false;
          refresh();
        }
      }
    }

    let lastPaperRevision = null;
    const paperEvents = new EventSource("/api/paper/events");
    paperEvents.onmessage = event => {
      const state = JSON.parse(event.data);
      if (state.type !== "paper-state") return;
      updateLivePaperState(state);
      if (state.enabled === false) {
        setText("#updated", "Engine paused");
        paperEvents.close();
        return;
      }
      setText("#updated", "Live · " + new Date().toLocaleTimeString());
      if (
        lastPaperRevision !== null &&
        state.revision !== lastPaperRevision
      ) {
        refresh();
      }
      lastPaperRevision = state.revision;
    };
    paperEvents.onerror = () => setText("#updated", "Live updates reconnecting…");
    refreshButton.addEventListener("click", refresh);
    refresh();
  </script>
</body>
</html>`;

const LOGIN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Admin login · BTCUSD</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #080d14; color: #eef6ff; }
    main { width: min(440px, calc(100% - 32px)); padding: 28px; border: 1px solid #ffffff20; border-radius: 14px; background: #101b2a; }
    .eyebrow { color: #87a4c2; letter-spacing: .14em; font-size: 12px; text-transform: uppercase; }
    h1 { margin: 8px 0; font-size: 26px; }
    p { color: #a9bdd3; line-height: 1.5; }
    label { display: block; margin: 18px 0 8px; color: #a9bdd3; }
    input, button { width: 100%; min-height: 42px; padding: 9px 12px; border: 1px solid #ffffff2a; border-radius: 8px; background: #0b1420; color: #eef6ff; font: inherit; }
    button { margin-top: 12px; cursor: pointer; background: #18324d; }
    button:hover { background: #244666; }
    button:disabled { cursor: wait; opacity: .6; }
    #error { min-height: 1.5em; margin-top: 12px; color: #ff9a9a; }
    a { color: #85c7ff; text-decoration: none; }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">BTCUSD · Durable Object SQLite</div>
    <h1>Admin login</h1>
    <p>Sign in to view and manage database records. Your session expires after one hour.</p>
    <form id="login-form">
      <label for="password">Admin password</label>
      <input id="password" type="password" autocomplete="current-password" required autofocus>
      <button id="submit" type="submit">Sign in</button>
    </form>
    <div id="error" role="alert" aria-live="polite"></div>
    <a href="/">Back to live price</a>
  </main>
  <script>
    const form = document.querySelector("#login-form");
    const password = document.querySelector("#password");
    const button = document.querySelector("#submit");
    const error = document.querySelector("#error");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      button.disabled = true;
      error.textContent = "";
      try {
        const response = await fetch("/api/admin/login", {
          method: "POST",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: password.value })
        });
        const result = await response.json();
        password.value = "";
        if (!response.ok) throw new Error(result.error || "Login failed");
        const destination = new URLSearchParams(location.search).get("next") === "/paper"
          ? "/paper"
          : "/database";
        location.replace(destination);
      } catch (loginError) {
        error.textContent = loginError.message;
      } finally {
        button.disabled = false;
      }
    });
  </script>
</body>
</html>`;

const DATABASE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SQLite data · BTCUSD</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: #080d14; color: #eef6ff; }
    main { width: min(1500px, calc(100% - 32px)); margin: 0 auto; padding: 32px 0; }
    header, .toolbar, .pagination { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; }
    header { justify-content: space-between; margin-bottom: 24px; }
    .eyebrow { color: #87a4c2; letter-spacing: .14em; font-size: 12px; text-transform: uppercase; }
    h1 { margin: 6px 0 0; font-size: clamp(24px, 5vw, 34px); }
    nav { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 12px; }
    a { color: #85c7ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    section, .notice { padding: 18px; border: 1px solid #ffffff20; border-radius: 12px; background: #101b2a; }
    .notice { margin-bottom: 18px; color: #f5d38b; line-height: 1.5; }
    label { display: block; margin-bottom: 8px; color: #a9bdd3; }
    input, select, button { min-height: 40px; padding: 8px 12px; border: 1px solid #ffffff2a; border-radius: 8px; background: #0b1420; color: #eef6ff; font: inherit; }
    input { width: 100%; margin-bottom: 12px; }
    button { cursor: pointer; background: #18324d; }
    button:hover { background: #244666; }
    button.danger { border-color: #ff777755; color: #ff9a9a; }
    button:disabled { cursor: not-allowed; opacity: .5; }
    .toolbar { margin-bottom: 14px; }
    .toolbar label { margin: 0; }
    .toolbar select { min-width: 230px; }
    .toolbar #logout { margin-left: auto; }
    .muted, #status { color: #a9bdd3; }
    #error { min-height: 1.5em; margin: 10px 0; color: #ff9a9a; }
    .table-wrap { overflow: auto; max-height: 70vh; border: 1px solid #ffffff20; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { min-width: 110px; max-width: 360px; padding: 9px 10px; border-bottom: 1px solid #ffffff14; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    th { position: sticky; top: 0; background: #142337; color: #a9bdd3; font-size: 11px; text-transform: uppercase; }
    td pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
    th:last-child, td:last-child { min-width: 90px; }
    .pagination { justify-content: flex-end; margin-top: 12px; }
    @media (max-width: 600px) { main { width: calc(100% - 20px); padding-top: 20px; } section { padding: 12px; } .toolbar #logout { margin-left: 0; } }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <div class="eyebrow">BTCUSD · Durable Object SQLite</div>
        <h1>Database records</h1>
        <nav><a href="/">Live price</a><a href="/candles">24-hour candles</a><a href="/paper">Paper trades</a><a href="/order-updates">Order updates</a></nav>
      </div>
    </header>
    <div class="notice">
      Deleting a record is permanent. Removing an open position stops the engine managing it;
      removing an order can allow the same swing level to be armed again. Runtime rows are reset
      to empty defaults because the engine requires them.
    </div>
    <section id="browser">
      <div class="toolbar">
        <label for="table-select">Table</label>
        <select id="table-select"></select>
        <button id="refresh" type="button">Refresh</button>
        <button id="logout" type="button">Lock</button>
      </div>
      <div id="status" role="status" aria-live="polite"></div>
      <div id="error" role="alert"></div>
      <div class="table-wrap">
        <table><thead id="table-head"></thead><tbody id="table-body"></tbody></table>
      </div>
      <div class="pagination">
        <button id="previous" type="button">Previous</button>
        <span id="page-label" class="muted"></span>
        <button id="next" type="button">Next</button>
      </div>
    </section>
  </main>
  <script>
    let offset = 0;
    let currentTable = "";
    let currentPrimaryKey = "";
    const pageSize = 50;
    const error = document.querySelector("#error");
    const status = document.querySelector("#status");
    const tableSelect = document.querySelector("#table-select");

    async function api(path, options = {}) {
      const response = await fetch(path, {
        ...options,
        cache: "no-store",
        credentials: "same-origin"
      });
      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error("The server returned an invalid response");
      }
      if (response.status === 401) {
        location.replace("/login");
        throw new Error("Your admin session expired. Please sign in again.");
      }
      if (!response.ok) throw new Error(result.error || "Database request failed");
      return result;
    }

    async function loadTables() {
      const result = await api("/api/admin/tables");
      const previousTable = currentTable;
      tableSelect.replaceChildren();
      for (const table of result.tables) {
        const option = document.createElement("option");
        option.value = table.name;
        option.textContent = table.label + " (" + table.count + ")";
        tableSelect.append(option);
      }
      currentTable = result.tables.some(table => table.name === previousTable)
        ? previousTable
        : result.tables[0]?.name || "";
      tableSelect.value = currentTable;
      return result.tables;
    }

    function displayValue(value) {
      if (value === null) return "NULL";
      if (typeof value === "object") return JSON.stringify(value);
      return String(value);
    }

    async function loadTable() {
      if (!currentTable) return;
      error.textContent = "";
      const query = new URLSearchParams({
        name: currentTable,
        limit: String(pageSize),
        offset: String(offset)
      });
      const result = await api("/api/admin/table?" + query);
      if (offset > 0 && offset >= result.count) {
        offset = result.count === 0 ? 0 : Math.floor((result.count - 1) / pageSize) * pageSize;
        return loadTable();
      }
      currentPrimaryKey = result.primaryKey;
      const head = document.querySelector("#table-head");
      const body = document.querySelector("#table-body");
      head.replaceChildren();
      body.replaceChildren();
      const heading = document.createElement("tr");
      for (const column of [...result.columns, "Actions"]) {
        const cell = document.createElement("th");
        cell.textContent = column;
        heading.append(cell);
      }
      head.append(heading);

      for (const rowData of result.rows) {
        const row = document.createElement("tr");
        for (const column of result.columns) {
          const cell = document.createElement("td");
          const value = document.createElement("pre");
          value.textContent = displayValue(rowData[column]);
          cell.append(value);
          row.append(cell);
        }
        const actionCell = document.createElement("td");
        const action = document.createElement("button");
        const isRuntime = currentTable === "paper_runtime" || currentTable === "paper_strategy_runtime";
        action.type = "button";
        action.className = "danger";
        action.textContent = isRuntime ? "Reset" : "Delete";
        action.addEventListener("click", () => removeRow(rowData, isRuntime));
        actionCell.append(action);
        row.append(actionCell);
        body.append(row);
      }

      const first = result.count === 0 ? 0 : offset + 1;
      const last = Math.min(offset + result.rows.length, result.count);
      status.textContent = result.count + " rows · " + currentTable;
      document.querySelector("#page-label").textContent =
        first + "–" + last + " of " + result.count;
      document.querySelector("#previous").disabled = offset === 0;
      document.querySelector("#next").disabled = offset + pageSize >= result.count;
    }

    async function removeRow(row, isRuntime) {
      const rowKey = row[currentPrimaryKey];
      const action = isRuntime ? "reset" : "permanently delete";
      if (!window.confirm("Are you sure you want to " + action + " this " + currentTable + " row?\\n\\n" + currentPrimaryKey + ": " + displayValue(rowKey))) return;
      try {
        await api("/api/admin/row", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ table: currentTable, id: rowKey })
        });
        await loadTables();
        await loadTable();
      } catch (requestError) {
        error.textContent = requestError.message;
      }
    }

    document.querySelector("#table-select").addEventListener("change", async () => {
      currentTable = tableSelect.value;
      offset = 0;
      try {
        await loadTable();
      } catch (requestError) {
        error.textContent = requestError.message;
      }
    });
    document.querySelector("#refresh").addEventListener("click", async () => {
      try {
        await loadTables();
        await loadTable();
      } catch (requestError) {
        error.textContent = requestError.message;
      }
    });
    document.querySelector("#previous").addEventListener("click", async () => {
      offset = Math.max(0, offset - pageSize);
      await loadTable().catch(requestError => { error.textContent = requestError.message; });
    });
    document.querySelector("#next").addEventListener("click", async () => {
      offset += pageSize;
      await loadTable().catch(requestError => { error.textContent = requestError.message; });
    });
    document.querySelector("#logout").addEventListener("click", async () => {
      await fetch("/api/admin/logout", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin"
      });
      location.replace("/login");
    });

    loadTables()
      .then(loadTable)
      .catch(requestError => { error.textContent = requestError.message; });
  </script>
</body>
</html>`;
