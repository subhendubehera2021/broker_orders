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
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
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

  it("places BTC stop-market orders with either reduce-only setting", async () => {
    let submittedOrder: DeltaDemoCreateOrderInput | undefined;
    let placeOrderCalls = 0;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async placeOrder(order) {
          placeOrderCalls += 1;
          submittedOrder = order;
          return { success: true, result: { id: 987 } };
        },
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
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
      url: "/api/delta-demo/orders/btc-stop-market-entry",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        client_order_id: "btc-entry-demo-1",
        side: "sell",
        size: 1,
        reduce_only: false,
        stop_price: "44800",
      },
    });

    assert.equal(response.statusCode, 201, response.body);
    assert.deepEqual(submittedOrder, {
      product_id: 84,
      client_order_id: "btc-entry-demo-1",
      side: "sell",
      size: 1,
      reduce_only: false,
      order_type: "market_order",
      stop_order_type: "stop_loss_order",
      stop_price: "44800",
      stop_trigger_method: "last_traded_price",
      time_in_force: "gtc",
    });

    const reduceOnlyExit = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders/btc-stop-market-entry",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        client_order_id: "btc-entry-demo-2",
        side: "sell",
        size: 1,
        reduce_only: true,
        stop_price: "44800",
      },
    });
    assert.equal(reduceOnlyExit.statusCode, 201, reduceOnlyExit.body);
    assert.equal(placeOrderCalls, 2);
    assert.deepEqual(submittedOrder, {
      product_id: 84,
      client_order_id: "btc-entry-demo-2",
      side: "sell",
      size: 1,
      reduce_only: true,
      order_type: "market_order",
      stop_order_type: "stop_loss_order",
      stop_price: "44800",
      stop_trigger_method: "last_traded_price",
      time_in_force: "gtc",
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
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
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

  it("places a reduce-only SL for the filled quantity of an executed order", async () => {
    let lookedUpOrderId: number | undefined;
    const submittedOrders: DeltaDemoCreateOrderInput[] = [];
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async getOrder(orderId) {
          lookedUpOrderId = orderId;
          return {
            success: true,
            result: {
              id: orderId,
              product_id: 84,
              product_symbol: "BTCUSD",
              size: 118,
              unfilled_size: 0,
              side: orderId === 2181029800 ? "buy" : "sell",
            },
          };
        },
        async placeOrder(order) {
          submittedOrders.push(order);
          return { success: true, result: { id: 456 } };
        },
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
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
      url: "/api/delta-demo/orders/2181029800/stop-loss",
      headers: { "x-api-key": "APP-KEY" },
      payload: { size: 118, stop_price: "44800" },
    });

    assert.equal(response.statusCode, 201);
    assert.equal(lookedUpOrderId, 2181029800);
    assert.equal(response.json().source_order_id, 2181029800);
    assert.deepEqual(submittedOrders[0], {
      product_id: 84,
      product_symbol: "BTCUSD",
      size: 118,
      side: "sell",
      order_type: "limit_order",
      stop_order_type: "stop_loss_order",
      stop_price: "44800",
      limit_price: "44790",
      stop_trigger_method: "last_traded_price",
      time_in_force: "gtc",
      reduce_only: true,
    });

    const shortPositionResponse = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders/2181029801/stop-loss",
      headers: { "x-api-key": "APP-KEY" },
      payload: { size: 15, stop_limit_price: "47000" },
    });

    assert.equal(shortPositionResponse.statusCode, 201);
    assert.equal(submittedOrders[1]?.side, "buy");
    assert.equal(submittedOrders[1]?.size, 15);
    assert.equal(submittedOrders[1]?.limit_price, "47010");
  });

  it("modifies the price and quantity of a reduce-only stop-loss by its order ID", async () => {
    let modifiedOrder: unknown;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async getOrder(orderId) {
          return {
            success: true,
            result: {
              id: orderId,
              product_id: 84,
              product_symbol: "BTCUSD",
              stop_order_type: "stop_loss_order",
              reduce_only: orderId === 123,
              side: "sell",
              size: 2,
              unfilled_size: 1,
            },
          };
        },
        async placeOrder() {
          return { success: true };
        },
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
        },
        async modifyOrder(order) {
          modifiedOrder = order;
          return { success: true, result: order };
        },
        async cancelOrder(order) {
          return { success: true, result: order };
        },
      },
    });
    apps.push(app);

    const response = await app.inject({
      method: "PUT",
      url: "/api/delta-demo/orders/123/stop-loss",
      headers: { "x-api-key": "APP-KEY" },
      payload: { size: 2, stop_price: "44000" },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(modifiedOrder, {
      id: 123,
      product_id: 84,
      product_symbol: "BTCUSD",
      stop_price: "44000",
      limit_price: "43990",
      size: 2,
    });

    const entryOrderResponse = await app.inject({
      method: "PUT",
      url: "/api/delta-demo/orders/124/stop-loss",
      headers: { "x-api-key": "APP-KEY" },
      payload: { stop_limit_price: "44000" },
    });
    assert.equal(entryOrderResponse.statusCode, 409);
    assert.deepEqual(modifiedOrder, {
      id: 123,
      product_id: 84,
      product_symbol: "BTCUSD",
      stop_price: "44000",
      limit_price: "43990",
      size: 2,
    });
  });

  it("does not place an SL larger than the executed quantity", async () => {
    let placeCalled = false;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async getOrder(orderId) {
          return {
            success: true,
            result: {
              id: orderId,
              product_id: 84,
              size: 118,
              unfilled_size: 3,
              side: "buy",
            },
          };
        },
        async placeOrder() {
          placeCalled = true;
          return { success: true };
        },
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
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
      url: "/api/delta-demo/orders/123/stop-loss",
      headers: { "x-api-key": "APP-KEY" },
      payload: { size: 118, stop_limit_price: "44800" },
    });

    assert.equal(response.statusCode, 409);
    assert.equal(placeCalled, false);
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
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          modifiedOrder = order;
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

  it("places stop-limit entries with SL and TP brackets and updates both bracket legs", async () => {
    let placedOrder: unknown;
    let modifiedBracket: unknown;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async placeOrder(order) {
          placedOrder = order;
          return { success: true, result: { id: 321 } };
        },
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          modifiedBracket = order;
          return { success: true };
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

    const entryPayload = {
      product_id: 84,
      product_symbol: "BTCUSD",
      size: 1,
      side: "buy",
      order_type: "limit_order",
      stop_order_type: "stop_loss_order",
      stop_price: "45200",
      limit_price: "45300",
      bracket_stop_loss_price: "44000",
      bracket_stop_loss_limit_price: "43900",
      bracket_take_profit_price: "47000",
      bracket_take_profit_limit_price: "46900",
      bracket_stop_trigger_method: "mark_price",
    };
    const placeResponse = await app.inject({
      method: "POST",
      url: "/api/delta-demo/orders/bracket",
      headers: { "x-api-key": "APP-KEY" },
      payload: entryPayload,
    });
    assert.equal(placeResponse.statusCode, 200, placeResponse.body);
    assert.deepEqual(placedOrder, entryPayload);

    const updatePayload = {
      id: 321,
      product_id: 84,
      bracket_stop_loss_price: "44100",
      bracket_stop_loss_limit_price: "44000",
      bracket_take_profit_price: "47100",
      bracket_take_profit_limit_price: "47000",
    };
    const updateResponse = await app.inject({
      method: "PUT",
      url: "/api/delta-demo/orders/bracket",
      headers: { "x-api-key": "APP-KEY" },
      payload: updatePayload,
    });
    assert.equal(updateResponse.statusCode, 200, updateResponse.body);
    assert.deepEqual(modifiedBracket, updatePayload);
  });

  it("rejects bracket entries without both SL and TP legs", async () => {
    let called = false;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async placeOrder() {
          called = true;
          return {};
        },
        async createPositionBracket(order) {
          return { success: true, result: order };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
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
      url: "/api/delta-demo/orders/bracket",
      headers: { "x-api-key": "APP-KEY" },
      payload: {
        product_id: 84,
        size: 1,
        side: "buy",
        order_type: "limit_order",
        stop_order_type: "stop_loss_order",
        stop_price: "45200",
        limit_price: "45300",
        bracket_stop_loss_price: "44000",
        bracket_stop_loss_limit_price: "43900",
      },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(called, false);
  });

  it("creates a paired bracket for an existing position", async () => {
    let submittedBracket: unknown;
    const app = buildApp({
      config,
      deltaExchangeDemoClient: {
        async placeOrder(order) {
          return { success: true, result: order };
        },
        async createPositionBracket(order) {
          submittedBracket = order;
          return { success: true };
        },
        async modifyBracketOrder(order) {
          return { success: true, result: order };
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
      product_id: 84,
      product_symbol: "BTCUSD",
      stop_loss_order: {
        order_type: "limit_order",
        stop_price: "44000",
        limit_price: "43900",
      },
      take_profit_order: {
        order_type: "limit_order",
        stop_price: "47000",
        limit_price: "46900",
      },
      bracket_stop_trigger_method: "last_traded_price",
    };
    const response = await app.inject({
      method: "POST",
      url: "/api/delta-demo/positions/bracket",
      headers: { "x-api-key": "APP-KEY" },
      payload,
    });

    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(submittedBracket, payload);
  });
});
