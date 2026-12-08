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

  it("signs production modify and cancel requests using their exact method and body", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = new DeltaExchangeProdClient(clientOptions, async (input, init) => {
      calls.push({ url: input.toString(), init: init ?? {} });
      return Response.json({ success: true, result: { id: 123 } });
    });
    const modification = { id: 123, product_id: 27, limit_price: "60100" };
    const cancellation = { id: 123, product_id: 27 };

    await client.modifyOrder(modification);
    await client.cancelOrder(cancellation);

    assert.equal(calls.length, 2);
    for (const [index, method, body] of [
      [0, "PUT", modification],
      [1, "DELETE", cancellation],
    ] as const) {
      const { url, init } = calls[index];
      assert.equal(url, "https://api.india.delta.exchange/v2/orders");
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
});
