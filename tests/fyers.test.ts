import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { FyersClient, type FyersClientOptions } from "../src/fyers/client.js";

const apiKey = "test-api-key";
const config: AppConfig = {
  host: "127.0.0.1",
  port: 3000,
  apiKey,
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
};

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("FyersClient", () => {
  it("creates an authorization URL using the supplied app and callback", () => {
    const client = new FyersClient({
      appId: "test-app-id",
      secretKey: "test-secret",
      redirectUri: "https://trade.brinto.in/api/fyers/auth/callback",
    });
    const url = client.createLoginUrl("csrf-state");

    assert.equal(url.origin, "https://api-t1.fyers.in");
    assert.equal(url.pathname, "/api/v3/generate-authcode");
    assert.equal(url.searchParams.get("client_id"), "test-app-id");
    assert.equal(
      url.searchParams.get("redirect_uri"),
      "https://trade.brinto.in/api/fyers/auth/callback",
    );
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("state"), "csrf-state");
  });

  it("supports both Fyers token request formats", async () => {
    for (const tokenRequestField of ["appIdHash", "APP_ID"] as const) {
      let capturedInit: RequestInit | undefined;
      const client = new FyersClient(
        {
          appId: "test-app-id",
          secretKey: "test-secret",
          redirectUri: "https://trade.brinto.in/api/fyers/auth/callback",
          tokenRequestField,
        },
        async (_input, init) => {
          capturedInit = init;
          return Response.json({ s: "ok", access_token: "fyers-access-token" });
        },
      );

      assert.equal(await client.generateAccessToken("authorization-code"), "fyers-access-token");
      assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
        grant_type: "authorization_code",
        [tokenRequestField]:
          tokenRequestField === "APP_ID"
            ? "test-app-id"
            : createHash("sha256").update("test-app-id:test-secret").digest("hex"),
        code: "authorization-code",
      });
    }
  });

  it("rejects unsuccessful or malformed token responses", async () => {
    const options: FyersClientOptions = {
      appId: "test-app-id",
      secretKey: "test-secret",
      redirectUri: "https://trade.brinto.in/api/fyers/auth/callback",
    };
    const rejected = new FyersClient(options, async () =>
      Response.json({ s: "error", message: "Invalid code" }, { status: 401 }),
    );
    await assert.rejects(rejected.generateAccessToken("bad-code"), /rejected the token request/);

    const malformed = new FyersClient(options, async () => Response.json({ s: "ok" }));
    await assert.rejects(malformed.generateAccessToken("code"), /invalid token response/);
  });
});

describe("Fyers generic login APIs", () => {
  it("uses one login and callback flow for multiple apps and shares session details", async () => {
    const app = buildApp({
      config,
      fyersClientFactory: (options) => ({
        createLoginUrl: (state) => {
          const url = new URL("https://fyers.example/login");
          url.searchParams.set("client_id", options.appId);
          url.searchParams.set("redirect_uri", options.redirectUri);
          url.searchParams.set("state", state);
          return url;
        },
        generateAccessToken: async (code) => `${options.appId}-${code}`,
      }),
    });
    apps.push(app);

    const loginPage = await app.inject("/fyers");
    assert.equal(loginPage.statusCode, 200);
    assert.equal(loginPage.headers["cache-control"], "no-store");
    assert.match(loginPage.body, /Fyers App ID/);
    assert.match(loginPage.body, /Fyers App Secret/);
    assert.match(loginPage.body, /api\/fyers\/auth\/login/);

    const logins = await Promise.all(
      [
        { appId: "tv-app-id", secretKey: "tv-secret", tokenRequestField: "appIdHash" },
        { appId: "p-app-id", secretKey: "p-secret", tokenRequestField: "APP_ID" },
      ].map(async (account) => {
        const response = await app.inject({
          method: "POST",
          url: "/api/fyers/auth/login",
          headers: { "x-api-key": apiKey },
          payload: {
            ...account,
            redirectUri: "https://trade.brinto.in/api/fyers/auth/callback",
          },
        });
        assert.equal(response.statusCode, 200);
        const body = response.json();
        assert.equal(body.appId, account.appId);
        const loginUrl = new URL(body.loginUrl);
        assert.equal(loginUrl.searchParams.get("client_id"), account.appId);
        assert.equal(
          loginUrl.searchParams.get("redirect_uri"),
          "https://trade.brinto.in/api/fyers/auth/callback",
        );
        return { appId: account.appId, state: body.state as string };
      }),
    );

    for (const login of logins) {
      const callback = await app.inject(
        `/api/fyers/auth/callback?auth_code=auth-code&state=${login.state}`,
      );
      assert.equal(callback.statusCode, 302);
      assert.equal(
        callback.headers.location,
        `/fyers?login=success&appId=${encodeURIComponent(login.appId)}`,
      );

      const session = await app.inject({
        url: `/api/fyers/auth/session-details?appId=${login.appId}`,
        headers: { "x-api-key": apiKey },
      });
      assert.equal(session.statusCode, 200);
      assert.equal(session.json().appId, login.appId);
      assert.equal(session.json().accessToken, `${login.appId}-auth-code`);
      assert.equal(typeof session.json().expiresAt, "string");
    }
  });

  it("requires the app key and validates the shared callback URL", async () => {
    let clientCreated = false;
    const app = buildApp({
      config,
      fyersClientFactory: () => {
        clientCreated = true;
        return {
          createLoginUrl: () => new URL("https://fyers.example/login"),
          generateAccessToken: async () => "token",
        };
      },
    });
    apps.push(app);

    const unauthorized = await app.inject({
      method: "POST",
      url: "/api/fyers/auth/login",
      payload: {
        appId: "app-id",
        secretKey: "secret",
        redirectUri: "https://trade.brinto.in/api/fyers/auth/callback",
        tokenRequestField: "appIdHash",
      },
    });
    assert.equal(unauthorized.statusCode, 401);
    assert.equal(clientCreated, false);

    const invalidRedirect = await app.inject({
      method: "POST",
      url: "/api/fyers/auth/login",
      headers: { "x-api-key": apiKey },
      payload: {
        appId: "app-id",
        secretKey: "secret",
        redirectUri: "https://trade.brinto.in/api/pfyers/auth/callback",
        tokenRequestField: "appIdHash",
      },
    });
    assert.equal(invalidRedirect.statusCode, 400);
    assert.equal(clientCreated, false);

    const unauthorizedSession = await app.inject(
      "/api/fyers/auth/session-details?appId=app-id",
    );
    assert.equal(unauthorizedSession.statusCode, 401);
  });
});
