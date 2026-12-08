import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type { DeltaProdCreateOrderInput } from "../src/delta-exchange-prod/client.js";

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

describe("Delta Exchange production order route", () => {
  it("requires the app API key and submits an order to the production client", async () => {
    let submittedOrder: DeltaProdCreateOrderInput | undefined;
    const app = buildApp({
      config,
      deltaExchangeProdClient: {
        async placeOrder(order) {
          submittedOrder = order;
          return { success: true, result: { id: 456 } };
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
      size: 1,
      side: "buy",
      order_type: "limit_order",
      limit_price: "59000",
    };
    const unauthorized = await app.inject({
      method: "POST",
      url: "/api/delta-prod/orders",
      payload,
    });
    assert.equal(unauthorized.statusCode, 401);
    assert.equal(submittedOrder, undefined);

    const response = await app.inject({
      method: "POST",
      url: "/api/delta-prod/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload,
    });

    assert.equal(response.statusCode, 201, response.body);
    assert.deepEqual(response.json(), { success: true, result: { id: 456 } });
    assert.deepEqual(submittedOrder, payload);
  });

  it("validates limit price before contacting production", async () => {
    let called = false;
    const app = buildApp({
      config,
      deltaExchangeProdClient: {
        async placeOrder() {
          called = true;
          return {};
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

    const response = await app.inject({
      method: "POST",
      url: "/api/delta-prod/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        product_id: 27,
        size: 1,
        side: "buy",
        order_type: "limit_order",
      },
    });

    assert.equal(response.statusCode, 400);
    assert.equal(called, false);
  });

  it("modifies and cancels production orders through the corresponding methods", async () => {
    let modifiedOrder: unknown;
    let cancelledOrder: unknown;
    const app = buildApp({
      config,
      deltaExchangeProdClient: {
        async placeOrder(order) {
          return { success: true, result: order };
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

    const modification = {
      id: 123,
      product_id: 27,
      limit_price: "60100",
      size: 2,
    };
    const modifyResponse = await app.inject({
      method: "PUT",
      url: "/api/delta-prod/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: modification,
    });
    assert.equal(modifyResponse.statusCode, 200, modifyResponse.body);
    assert.deepEqual(modifiedOrder, modification);

    const cancellation = { id: 123, product_id: 27 };
    const cancelResponse = await app.inject({
      method: "DELETE",
      url: "/api/delta-prod/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: cancellation,
    });
    assert.equal(cancelResponse.statusCode, 200, cancelResponse.body);
    assert.deepEqual(cancelledOrder, cancellation);
  });

  it("rejects invalid modify and cancel requests before contacting production", async () => {
    let calls = 0;
    const app = buildApp({
      config,
      deltaExchangeProdClient: {
        async placeOrder() {
          calls += 1;
          return {};
        },
        async modifyOrder() {
          calls += 1;
          return {};
        },
        async cancelOrder() {
          calls += 1;
          return {};
        },
      },
    });
    apps.push(app);

    const invalidModify = await app.inject({
      method: "PUT",
      url: "/api/delta-prod/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: { id: 123, product_id: 27 },
    });
    const invalidCancel = await app.inject({
      method: "DELETE",
      url: "/api/delta-prod/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: { product_id: 27 },
    });

    assert.equal(invalidModify.statusCode, 400);
    assert.equal(invalidCancel.statusCode, 400);
    assert.equal(calls, 0);
  });

  it("does not place live orders when production credentials are missing", async () => {
    const app = buildApp({ config });
    apps.push(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/delta-prod/orders",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        product_id: 27,
        size: 1,
        side: "buy",
        order_type: "market_order",
      },
    });

    assert.equal(response.statusCode, 503);
    assert.match(response.json().error, /production API credentials are not configured/);
  });
});
