import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { FyersClient } from "../src/fyers/client.js";

const config: AppConfig = {
  host: "127.0.0.1",
  port: 3000,
  apiKey: "test-api-key",
  webAccessPasscode: "SKB9178",
  openOrderPriceStep: 1,
  autoSellStopLossRupees: 5,
  kotakNeo: {
    apiBaseUrl: "https://kotak.example/",
    financialKey: "financial-key",
    totpLoginPath: "login",
    totpValidatePath: "validate",
    scripMasterPath: "scrip-master",
    marginPath: "margin",
    quotesPath: "quotes/{neo_symbols}/{quote_type}",
    requestTimeoutMs: 1000,
  },
  fyers: {
    appId: "test-app-id",
    secretKey: "test-secret",
    redirectUri: "https://example.test/api/fyers/auth/callback",
    requestTimeoutMs: 1000,
  },
};

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("FyersClient", () => {
  it("creates the Fyers authorization URL with the configured callback and state", () => {
    const client = new FyersClient(config.fyers!);
    const url = client.createLoginUrl("csrf-state");

    assert.equal(url.origin, "https://api-t1.fyers.in");
    assert.equal(url.pathname, "/api/v3/generate-authcode");
    assert.equal(url.searchParams.get("client_id"), "test-app-id");
    assert.equal(url.searchParams.get("redirect_uri"), config.fyers!.redirectUri);
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("state"), "csrf-state");
  });

  it("exchanges the authorization code using the server-side app hash", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const client = new FyersClient(config.fyers!, async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return Response.json({ s: "ok", access_token: "fyers-access-token" });
    });

    assert.equal(await client.generateAccessToken("authorization-code"), "fyers-access-token");
    assert.equal(capturedUrl, "https://api-t1.fyers.in/api/v3/validate-authcode");
    assert.equal(capturedInit?.method, "POST");
    assert.equal(new Headers(capturedInit?.headers).get("content-type"), "application/json");
    assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
      grant_type: "authorization_code",
      appIdHash: createHash("sha256").update("test-app-id:test-secret").digest("hex"),
      code: "authorization-code",
    });
  });

  it("uses APP_ID instead of appIdHash for PFyers token exchange", async () => {
    let capturedInit: RequestInit | undefined;
    const client = new FyersClient(
      { ...config.fyers!, tokenRequestAppId: true },
      async (_input, init) => {
        capturedInit = init;
        return Response.json({ s: "ok", access_token: "pfyers-access-token" });
      },
    );

    assert.equal(await client.generateAccessToken("authorization-code"), "pfyers-access-token");
    assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
      grant_type: "authorization_code",
      appId: "test-app-id",
      code: "authorization-code",
    });
  });

  it("rejects unsuccessful or malformed token responses", async () => {
    const rejected = new FyersClient(config.fyers!, async () =>
      Response.json({ s: "error", message: "Invalid code" }, { status: 401 }),
    );
    await assert.rejects(rejected.generateAccessToken("bad-code"), /rejected the token request/);

    const malformed = new FyersClient(config.fyers!, async () => Response.json({ s: "ok" }));
    await assert.rejects(malformed.generateAccessToken("code"), /invalid token response/);
  });
});

describe("Fyers login routes", () => {
  it("shows a token only to the browser session that completed OAuth and clears it on logout", async () => {
    const app = buildApp({
      config,
      fyersClient: {
        createLoginUrl: (state) => new URL(`https://fyers.example/login?state=${state}`),
        generateAccessToken: async (code) => `access-${code}`,
      },
    });
    apps.push(app);

    const page = await app.inject("/fyers");
    assert.equal(page.statusCode, 200);
    assert.equal(page.headers["cache-control"], "no-store");
    assert.match(page.body, /Fyers access token/);

    const login = await app.inject("/api/fyers/auth/login");
    assert.equal(login.statusCode, 200);
    assert.equal(login.headers["cache-control"], "no-store");
    const state = new URL(login.json().loginUrl).searchParams.get("state");
    const stateCookie = String(login.headers["set-cookie"]).split(";")[0];
    assert.ok(state);

    const callback = await app.inject({
      url: `/api/fyers/auth/callback?auth_code=sample-code&state=${state}`,
      headers: { cookie: stateCookie },
    });
    assert.equal(callback.statusCode, 302);
    assert.equal(callback.headers.location, "/fyers?login=success");
    const cookies = Array.isArray(callback.headers["set-cookie"])
      ? callback.headers["set-cookie"]
      : [String(callback.headers["set-cookie"])];
    const sessionCookie = cookies.find((cookie) => cookie.startsWith("fyers_ui_session="));
    assert.ok(sessionCookie);

    const tokenSession = await app.inject({
      url: "/api/fyers/auth/session",
      headers: { cookie: sessionCookie!.split(";")[0] },
    });
    assert.equal(tokenSession.statusCode, 200);
    assert.equal(tokenSession.headers["cache-control"], "no-store");
    assert.deepEqual(tokenSession.json(), {
      authenticated: true,
      accessToken: "access-sample-code",
    });
    assert.deepEqual((await app.inject("/api/fyers/auth/session")).json(), {
      authenticated: false,
    });

    const logout = await app.inject({
      method: "POST",
      url: "/api/fyers/auth/logout",
      headers: { cookie: sessionCookie!.split(";")[0] },
    });
    assert.deepEqual(logout.json(), { authenticated: false });
    assert.deepEqual(
      (
        await app.inject({
          url: "/api/fyers/auth/session",
          headers: { cookie: sessionCookie!.split(";")[0] },
        })
      ).json(),
      { authenticated: false },
    );
  });

  it("rejects callbacks without the browser's OAuth state cookie", async () => {
    let exchanged = false;
    const app = buildApp({
      config,
      fyersClient: {
        createLoginUrl: (state) => new URL(`https://fyers.example/login?state=${state}`),
        generateAccessToken: async () => {
          exchanged = true;
          return "token";
        },
      },
    });
    apps.push(app);
    const login = await app.inject("/api/fyers/auth/login");
    const state = new URL(login.json().loginUrl).searchParams.get("state");

    const callback = await app.inject(
      `/api/fyers/auth/callback?auth_code=sample-code&state=${state}`,
    );

    assert.equal(callback.statusCode, 302);
    assert.equal(callback.headers.location, "/fyers?login=failed");
    assert.equal(exchanged, false);
  });

  it("keeps TV Historical Data Fyers login and token session separate", async () => {
    const app = buildApp({
      config: { ...config, fyersTvHistorical: config.fyers },
      fyersClient: {
        createLoginUrl: (state) => new URL(`https://primary.example/login?state=${state}`),
        generateAccessToken: async (code) => `primary-${code}`,
      },
      fyersTvHistoricalClient: {
        createLoginUrl: (state) => new URL(`https://tv.example/login?state=${state}`),
        generateAccessToken: async (code) => `tv-${code}`,
      },
    });
    apps.push(app);

    const page = await app.inject("/fyers/tv-historical");
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /Fyers · TV Historical Data/);
    assert.match(page.body, /\/api\/fyers\/tv-historical\/auth\/session/);

    assert.deepEqual(
      (await app.inject("/api/fyers/tv-historical/auth/session")).json(),
      { authenticated: false, appId: "test-app-id" },
    );

    const login = await app.inject("/api/fyers/tv-historical/auth/login");
    const state = new URL(login.json().loginUrl).searchParams.get("state");
    const stateCookie = String(login.headers["set-cookie"]).split(";")[0];
    assert.ok(state);
    assert.match(stateCookie, /^fyers_tv_historical_oauth_state=/);

    const callback = await app.inject({
      url: `/api/fyers/tv-historical/auth/callback?auth_code=sample-code&state=${state}`,
      headers: { cookie: stateCookie },
    });
    assert.equal(callback.headers.location, "/fyers/tv-historical?login=success");
    const cookies = Array.isArray(callback.headers["set-cookie"])
      ? callback.headers["set-cookie"]
      : [String(callback.headers["set-cookie"])];
    const sessionCookie = cookies.find((cookie) =>
      cookie.startsWith("fyers_tv_historical_ui_session="),
    );
    assert.ok(sessionCookie);

    const tvSession = await app.inject({
      url: "/api/fyers/tv-historical/auth/session",
      headers: { cookie: sessionCookie!.split(";")[0] },
    });
    assert.deepEqual(tvSession.json(), {
      authenticated: true,
      accessToken: "tv-sample-code",
      appId: "test-app-id",
    });
    assert.deepEqual(
      (await app.inject("/api/fyers/auth/session", {
        headers: { cookie: sessionCookie!.split(";")[0] },
      })).json(),
      { authenticated: false },
    );
  });

  it("provides an isolated PFyers browser token session", async () => {
    const app = buildApp({
      config: { ...config, pfyers: config.fyers },
      pfyersClient: {
        createLoginUrl: (state) => new URL(`https://pfyers.example/login?state=${state}`),
        generateAccessToken: async (code) => `pfyers-${code}`,
      },
    });
    apps.push(app);

    const page = await app.inject("/pfyers");
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /PFyers login/);
    assert.match(page.body, /\/api\/pfyers\/auth\/session/);

    const login = await app.inject("/api/pfyers/auth/login");
    const state = new URL(login.json().loginUrl).searchParams.get("state");
    const stateCookie = String(login.headers["set-cookie"]).split(";")[0];
    assert.ok(state);
    assert.match(stateCookie, /^pfyers_oauth_state=/);

    const callback = await app.inject({
      url: `/api/pfyers/auth/callback?auth_code=sample-code&state=${state}`,
      headers: { cookie: stateCookie },
    });
    assert.equal(callback.headers.location, "/pfyers?login=success");
    const cookies = Array.isArray(callback.headers["set-cookie"])
      ? callback.headers["set-cookie"]
      : [String(callback.headers["set-cookie"])];
    const sessionCookie = cookies.find((cookie) => cookie.startsWith("pfyers_ui_session="));
    assert.ok(sessionCookie);

    assert.deepEqual(
      (
        await app.inject({
          url: "/api/pfyers/auth/session",
          headers: { cookie: sessionCookie!.split(";")[0] },
        })
      ).json(),
      { authenticated: true, accessToken: "pfyers-sample-code" },
    );
  });
});
