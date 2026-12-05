import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type { DeltaDemoCreateOrderInput } from "../src/delta-exchange-demo/client.js";

const config: AppConfig = {
  host: "127.0.0.1",
  port: 3000,
  apiKey: "APP-KEY",
  webAccessPasscode: "APP-KEY",
  openOrderPriceStep: 1,
  autoSellStopLossRupees: 5,
  kotakNeo: {
    apiBaseUrl: "https://kotak.example/",
    financialKey: "test-financial-key",
    totpLoginPath: "test/login",
    totpValidatePath: "test/validate",
    scripMasterPath: "test/scrip-master",
    marginPath: "test/margin",
    quotesPath: "test/quotes/{neo_symbols}/{quote_type}",
    requestTimeoutMs: 1000,
  },
};

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("Delta Exchange Demo order route", () => {
  it("requires the app API key and submits the validated order", async () => {
    let submittedOrder: DeltaDemoCreateOrderInput | undefined;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async placeOrder(order) {
          submittedOrder = order;
          return { success: true, result: { id: 123 } };
        },
        async modifyOrder(order) {
          return { success: true, result: order };
        },
        async cancelOrder(order) {
          return { success: true, result: order };
        },
      },
    });
    apps.push(app);

    const payload = {
      product_id: 27,
      size: 2,
      side: "buy",
      order_type: "limit_order",
      limit_price: "59000",
    };
    const unauthorized = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders",
      payload,
    });
    assert.equal(unauthorized.statusCode, 401);
    assert.equal(submittedOrder, undefined);

    const response = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload,
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { success: true, result: { id: 123 } });
    assert.deepEqual(submittedOrder, payload);

    const marketSell = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        product_id: 27,
        size: 1,
        side: "sell",
        order_type: "market_order",
      },
    });
    assert.equal(marketSell.statusCode, 200);
    assert.deepEqual(submittedOrder, {
      product_id: 27,
      size: 1,
      side: "sell",
      order_type: "market_order",
    });
  });

  it("rejects limit orders without a limit price before contacting Delta", async () => {
    let called = false;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async placeOrder() {
          called = true;
          return {};
        },
      },
    });
    apps.push(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        product_id: 27,
        size: 1,
        side: "sell",
        order_type: "limit_order",
      },
    });

    assert.equal(response.statusCode, 400);
    assert.equal(called, false);
  });

  it("reports missing Delta Demo credentials without attempting an order", async () => {
    const app = buildApp({ config });
    apps.push(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        product_id: 27,
        size: 1,
        side: "buy",
        order_type: "market_order",
      },
    });

    assert.equal(response.statusCode, 503);
    assert.match(response.json().error, /credentials are not configured/);
  });

  it("modifies and cancels Delta Demo orders through the corresponding methods", async () => {
    let modifiedOrder: unknown;
    let cancelledOrder: unknown;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async placeOrder() {
          return { success: true };
        },
        async modifyOrder(order) {
          modifiedOrder = order;
          return { success: true, result: order };
        },
        async cancelOrder(order) {
          cancelledOrder = order;
          return { success: true, result: order };
        },
      },
    });
    apps.push(app);

    const modifyPayload = {
      id: 123,
      product_id: 84,
      limit_price: "45200",
      size: 2,
    };
    const modifyResponse = await app.inject({
      method: "PUT",
      url: "/api/delta-demo/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: modifyPayload,
    });
    assert.equal(modifyResponse.statusCode, 200);
    assert.deepEqual(modifiedOrder, modifyPayload);

    const cancelPayload = { id: 123, product_id: 84 };
    const cancelResponse = await app.inject({
      method: "DELETE",
      url: "/api/delta-demo/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: cancelPayload,
    });
    assert.equal(cancelResponse.statusCode, 200);
    assert.deepEqual(cancelledOrder, cancelPayload);
  });
});
