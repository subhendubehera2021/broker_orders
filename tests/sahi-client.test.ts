import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SahiClient } from "../src/sahi/client.js";

const config = {
  keyId: "pk_test",
  secret: "sahi_sk_test",
  requestTimeoutMs: 1000,
};

describe("SahiClient", () => {
  it("mints the access token using the REST API and includes TOTP when supplied", async () => {
    let request: { url: string; init: RequestInit } | undefined;
    const client = new SahiClient(config, async (input, init) => {
      request = { url: String(input), init: init ?? {} };
      return Response.json({
        access_token: "private-token",
        expires_at: "2026-12-20T06:00:00+05:30",
      });
    });

    const session = await client.login({ totp: "123456" });

    assert.deepEqual(session, {
      accessToken: "private-token",
      expiresAt: "2026-12-20T06:00:00+05:30",
    });
    assert.equal(request?.url, "https://apis.sahi.com/api/v1/apikeys/token");
    assert.equal(new Headers(request?.init.headers).get("content-type"), "application/json");
    assert.deepEqual(JSON.parse(String(request?.init.body)), {
      key_id: "pk_test",
      secret: "sahi_sk_test",
      totp: "123456",
    });
  });

  it("uses bearer authentication and paise order payloads with the documented REST paths", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const client = new SahiClient(config, async (input, init) => {
      requests.push({ url: String(input), init: init ?? {} });
      return Response.json({ order_ids: ["order-1"] }, { status: 201 });
    });

    await client.getLtp("private-token", "123,456");
    await client.placeOrder("private-token", {
      exchange_segment: "NFO",
      symbol: "NIFTY29DEC26C24500",
      txn_type: "B",
      qty: 25,
      order_type: "LMT",
      product: "M",
      validity: "DAY",
      price: 249000,
    });

    assert.equal(requests[0]?.url, "https://direct.sahi.com/v1/marketdata/ltp?i=123%2C456");
    assert.equal(new Headers(requests[0]?.init.headers).get("authorization"), "Bearer private-token");
    assert.equal(requests[1]?.url, "https://direct.sahi.com/v1/orders");
    assert.deepEqual(JSON.parse(String(requests[1]?.init.body)), {
      exchange_segment: "NFO",
      symbol: "NIFTY29DEC26C24500",
      txn_type: "B",
      qty: 25,
      order_type: "LMT",
      product: "M",
      validity: "DAY",
      price: 249000,
    });
  });

  it("rejects malformed TOTP and reports upstream HTTP failures", async () => {
    const client = new SahiClient(config, async () =>
      Response.json({ code: "INVALID_TOTP" }, { status: 401 }),
    );
    await assert.rejects(client.login({ totp: "123" }), /six-digit code/);
    await assert.rejects(client.login({ totp: "123456" }), (error: unknown) => {
      assert.equal((error as { statusCode?: number }).statusCode, 401);
      assert.equal((error as { upstreamCode?: string }).upstreamCode, "INVALID_TOTP");
      return true;
    });
  });
});
