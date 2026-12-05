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
});
