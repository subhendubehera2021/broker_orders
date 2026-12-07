import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  DeltaExchangeProdClient,
  DeltaExchangeProdError,
  type DeltaProdCreateOrderInput,
} from "../src/delta-exchange-prod/client.js";

const clientOptions = {
  apiKey: "prod-api-key",
  apiSecret: "prod-api-secret",
  requestTimeoutMs: 1000,
};

describe("DeltaExchangeProdClient", () => {
  it("places a signed order against Delta India's production host", async () => {
    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;
    const response = { success: true, result: { id: 123, state: "open" } };
    const client = new DeltaExchangeProdClient(clientOptions, async (input, init) => {
      capturedUrl = input.toString();
      capturedInit = init;
      return Response.json(response);
    });
    const order: DeltaProdCreateOrderInput = {
      product_id: 27,
      size: 1,
      side: "buy",
      order_type: "limit_order",
      limit_price: "59000",
    };

    assert.deepEqual(await client.placeOrder(order), response);
    assert.equal(capturedUrl, "https://api.india.delta.exchange/v2/orders");
    assert.equal(capturedInit?.method, "POST");
    assert.equal(capturedInit?.body, JSON.stringify(order));
    const headers = new Headers(capturedInit?.headers);
    assert.equal(headers.get("api-key"), "prod-api-key");
    assert.equal(headers.get("user-agent"), "broker-orders-api");
    assert.equal(
      headers.get("signature"),
      createHmac("sha256", clientOptions.apiSecret)
        .update(`POST${headers.get("timestamp")}/v2/orders${JSON.stringify(order)}`)
        .digest("hex"),
    );
  });

  it("returns Delta's order rejection code and message", async () => {
    const client = new DeltaExchangeProdClient(clientOptions, async () =>
      Response.json({
        success: false,
        error: { code: "insufficient_margin", message: "Not enough margin" },
      }),
    );

    await assert.rejects(
      client.placeOrder({
        product_id: 27,
        size: 1,
        side: "buy",
        order_type: "market_order",
      }),
      (error: unknown) =>
        error instanceof DeltaExchangeProdError &&
        error.statusCode === 400 &&
        error.upstreamCode === "insufficient_margin" &&
        /Not enough margin/.test(error.message),
    );
  });
});
