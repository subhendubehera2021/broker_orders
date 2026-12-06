import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  DeltaExchangeDemoClient,
  DeltaExchangeDemoError,
  type DeltaDemoCreateOrderInput,
} from "../src/delta-exchange-demo/client.js";

const clientOptions = {
  apiKey: "demo-api-key",
  apiSecret: "demo-api-secret",
  requestTimeoutMs: 1000,
};

describe("DeltaExchangeDemoClient", () => {
  it("places an order against the Demo host with the documented signature", async () => {
    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;
    const response = { success: true, result: { id: 123, state: "open" } };
    const client = new DeltaExchangeDemoClient(clientOptions, async (input, init) => {
      capturedUrl = input.toString();
      capturedInit = init;
      return Response.json(response);
    });
    const order: DeltaDemoCreateOrderInput = {
      product_id: 27,
      size: 2,
      side: "buy",
      order_type: "limit_order",
      limit_price: "59000",
    };

    assert.deepEqual(await client.placeOrder(order), response);
    assert.equal(capturedUrl, "https://cdn-ind.testnet.deltaex.org/v2/orders");
    assert.equal(capturedInit?.method, "POST");
    const headers = new Headers(capturedInit?.headers);
    assert.equal(headers.get("api-key"), "demo-api-key");
    assert.equal(headers.get("user-agent"), "broker-orders-api");
    assert.match(headers.get("timestamp") ?? "", /^\d+$/);
    const payload = JSON.stringify(order);
    assert.equal(
      headers.get("signature"),
      createHmac("sha256", clientOptions.apiSecret)
        .update(`POST${headers.get("timestamp")}/v2/orders${payload}`)
        .digest("hex"),
    );
    assert.equal(capturedInit?.body, payload);
  });

  it("surfaces API-level order rejections even when the response is HTTP 200", async () => {
    const client = new DeltaExchangeDemoClient(clientOptions, async () =>
      Response.json({
        success: false,
        error: { code: "insufficient_margin", message: "Not enough margin" },
      }),
    );

    await assert.rejects(
      client.placeOrder({
        product_id: 27,
        size: 2,
        side: "sell",
        order_type: "market_order",
      }),
      (error: unknown) =>
        error instanceof DeltaExchangeDemoError &&
        error.statusCode === 400 &&
        error.upstreamCode === "insufficient_margin" &&
        /Not enough margin/.test(error.message),
    );
  });

  it("looks up an order by ID with the signed GET path and no request body", async () => {
    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;
    const response = { success: true, result: { id: 123, size: 2 } };
    const client = new DeltaExchangeDemoClient(clientOptions, async (input, init) => {
      capturedUrl = input.toString();
      capturedInit = init;
      return Response.json(response);
    });

    assert.deepEqual(await client.getOrder(123), response);
    assert.equal(capturedUrl, "https://cdn-ind.testnet.deltaex.org/v2/orders/123");
    assert.equal(capturedInit?.method, "GET");
    assert.equal(capturedInit?.body, undefined);
    const headers = new Headers(capturedInit?.headers);
    assert.equal(
      headers.get("signature"),
      createHmac("sha256", clientOptions.apiSecret)
        .update(`GET${headers.get("timestamp")}/v2/orders/123`)
        .digest("hex"),
    );
  });

  it("signs modify and cancel requests with their HTTP method and exact payload", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = new DeltaExchangeDemoClient(clientOptions, async (input, init) => {
      calls.push({ url: input.toString(), init: init ?? {} });
      return Response.json({ success: true, result: { id: 123 } });
    });
    const modifyOrder = {
      id: 123,
      product_id: 84,
      limit_price: "45200",
      size: 2,
    };
    const cancelOrder = { id: 123, product_id: 84 };

    await client.modifyOrder(modifyOrder);
    await client.cancelOrder(cancelOrder);

    assert.equal(calls.length, 2);
    for (const [index, method, body] of [
      [0, "PUT", modifyOrder],
      [1, "DELETE", cancelOrder],
    ] as const) {
      const { url, init } = calls[index];
      assert.equal(url, "https://cdn-ind.testnet.deltaex.org/v2/orders");
      assert.equal(init.method, method);
      assert.equal(init.body, JSON.stringify(body));
      const headers = new Headers(init.headers);
      assert.equal(
        headers.get("signature"),
        createHmac("sha256", clientOptions.apiSecret)
          .update(`${method}${headers.get("timestamp")}/v2/orders${JSON.stringify(body)}`)
          .digest("hex"),
      );
    }
  });

  it("uses the dedicated bracket endpoint when changing bracket stop-loss prices", async () => {
    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;
    const client = new DeltaExchangeDemoClient(clientOptions, async (input, init) => {
      capturedUrl = input.toString();
      capturedInit = init;
      return Response.json({ success: true });
    });
    const order = {
      id: 123,
      product_id: 84,
      bracket_stop_loss_price: "44000",
      bracket_stop_loss_limit_price: "43900",
    };

    assert.deepEqual(await client.modifyBracketOrder(order), { success: true });
    assert.equal(capturedUrl, "https://cdn-ind.testnet.deltaex.org/v2/orders/bracket");
    assert.equal(capturedInit?.method, "PUT");
    assert.equal(capturedInit?.body, JSON.stringify(order));
    const headers = new Headers(capturedInit?.headers);
    assert.equal(
      headers.get("signature"),
      createHmac("sha256", clientOptions.apiSecret)
        .update(`PUT${headers.get("timestamp")}/v2/orders/bracket${JSON.stringify(order)}`)
        .digest("hex"),
    );
  });

  it("places a paired stop-loss and take-profit bracket on the Demo endpoint", async () => {
    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;
    const client = new DeltaExchangeDemoClient(clientOptions, async (input, init) => {
      capturedUrl = input.toString();
      capturedInit = init;
      return Response.json({ success: true });
    });
    const order = {
      product_id: 84,
      product_symbol: "BTCUSD",
      stop_loss_order: {
        order_type: "limit_order" as const,
        stop_price: "44000",
        limit_price: "43900",
      },
      take_profit_order: {
        order_type: "limit_order" as const,
        stop_price: "47000",
        limit_price: "46900",
      },
      bracket_stop_trigger_method: "last_traded_price" as const,
    };

    assert.deepEqual(await client.createPositionBracket(order), { success: true });
    assert.equal(capturedUrl, "https://cdn-ind.testnet.deltaex.org/v2/orders/bracket");
    assert.equal(capturedInit?.method, "POST");
    assert.equal(capturedInit?.body, JSON.stringify(order));
    const headers = new Headers(capturedInit?.headers);
    assert.equal(
      headers.get("signature"),
      createHmac("sha256", clientOptions.apiSecret)
        .update(`POST${headers.get("timestamp")}/v2/orders/bracket${JSON.stringify(order)}`)
        .digest("hex"),
    );
  });
});
