import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type { SahiRouteClient } from "../src/sahi/routes.js";

const config: AppConfig = {
  host: "127.0.0.1",
  port: 3000,
  apiKey: "app-key",
  openOrderPriceStep: 1,
  autoSellStopLossRupees: 5,
  webAccessPasscode: "SKB9178",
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
  sahi: { keyId: "pk_test", secret: "sahi_sk_test", requestTimeoutMs: 1000 },
};

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("Sahi routes", () => {
  it("keeps the broker token server-side and protects account and order calls with the app key", async () => {
    let orderPayload: unknown;
    const client: SahiRouteClient = {
      async login(input) {
        assert.deepEqual(input, { totp: "123456" });
        return { accessToken: "private-token", expiresAt: "tomorrow" };
      },
      async getProfile(token) {
        assert.equal(token, "private-token");
        return { name: "Test User" };
      },
      async getFunds() {
        return { available: {} };
      },
      async getPositions() {
        return { positions: [] };
      },
      async getOrderBook() {
        return { orders: [] };
      },
      async getLtp() {
        return { data: {} };
      },
      async getQuotes() {
        return { data: {} };
      },
      async placeOrder(token, order) {
        assert.equal(token, "private-token");
        orderPayload = order;
        return { order_ids: ["order-1"] };
      },
      async modifyOrder() {
        return { order_id: "order-1" };
      },
      async cancelOrder() {
        return undefined;
      },
    };
    const app = buildApp({ config, sahiClient: client });
    apps.push(app);

    const rejectedLogin = await app.inject({
      method: "POST",
      url: "/api/sahi/auth/login",
      payload: { totp: "123456" },
    });
    assert.equal(rejectedLogin.statusCode, 401);

    const login = await app.inject({
      method: "POST",
      url: "/api/sahi/auth/login",
      headers: { "x-api-key": "app-key" },
      payload: { totp: "123456" },
    });
    assert.equal(login.statusCode, 200);
    assert.deepEqual(login.json(), { authenticated: true });
    assert.doesNotMatch(login.body, /private-token/);

    const profile = await app.inject({
      url: "/api/sahi/profile",
      headers: { "x-api-key": "app-key" },
    });
    assert.equal(profile.statusCode, 200);
    assert.deepEqual(profile.json(), { name: "Test User" });

    const deniedOrder = await app.inject({
      method: "POST",
      url: "/api/sahi/orders",
      payload: validOrder(),
    });
    assert.equal(deniedOrder.statusCode, 401);

    const placed = await app.inject({
      method: "POST",
      url: "/api/sahi/orders",
      headers: { "x-api-key": "app-key" },
      payload: validOrder(),
    });
    assert.equal(placed.statusCode, 201);
    assert.deepEqual(placed.json(), { order_ids: ["order-1"] });
    assert.deepEqual(orderPayload, validOrder());
  });

  it("rejects order prices that do not match the order type", async () => {
    const client = {
      async login() {
        return { accessToken: "private-token" };
      },
      async getProfile() { return {}; },
      async getFunds() { return {}; },
      async getPositions() { return {}; },
      async getOrderBook() { return {}; },
      async getLtp() { return {}; },
      async getQuotes() { return {}; },
      async placeOrder() { throw new Error("should not place"); },
      async modifyOrder() { return {}; },
      async cancelOrder() { return undefined; },
    } satisfies SahiRouteClient;
    const app = buildApp({ config, sahiClient: client });
    apps.push(app);

    await app.inject({
      method: "POST",
      url: "/api/sahi/auth/login",
      headers: { "x-api-key": "app-key" },
      payload: {},
    });
    const response = await app.inject({
      method: "POST",
      url: "/api/sahi/orders",
      headers: { "x-api-key": "app-key" },
      payload: { ...validOrder(), order_type: "MKT", price: 250000 },
    });
    assert.equal(response.statusCode, 400);
    assert.match(response.json().error, /Price, trigger price, or variant/);
  });
});

function validOrder() {
  return {
    exchange_segment: "NFO",
    symbol: "NIFTY29DEC26C24500",
    txn_type: "B",
    qty: 25,
    order_type: "LMT",
    product: "M",
    validity: "DAY",
    price: 249000,
  };
}
