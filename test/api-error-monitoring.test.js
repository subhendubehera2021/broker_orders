import assert from "node:assert/strict";
import test from "node:test";
import { BtcLtpDurableObject } from "../src/durable-objects/btc-ltp.js";

test("failed Durable Object API responses are kept in memory", async () => {
  const object = Object.create(BtcLtpDurableObject.prototype);
  object.apiErrors = [];

  const response = await object.fetch(new Request("https://btc-ltp.internal/not-found"));
  assert.equal(response.status, 404);

  const { errors } = await (await object.fetch(
    new Request("https://btc-ltp.internal/monitoring/errors")
  )).json();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].endpoint, "/not-found");
  assert.equal(errors[0].status, 404);
});

test("in-memory API errors can be listed and cleared", async () => {
  const object = Object.create(BtcLtpDurableObject.prototype);
  object.apiErrors = [];

  const recordResponse = await object.fetch(new Request("https://btc-ltp.internal/monitoring/errors/record", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      endpoint: "/v2/history/candles",
      method: "GET",
      status: 502,
      message: "Delta candle request failed"
    })
  }));
  assert.equal(recordResponse.status, 202);

  const listResponse = await object.fetch(new Request("https://btc-ltp.internal/monitoring/errors"));
  const { errors } = await listResponse.json();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].endpoint, "/v2/history/candles");
  assert.equal(errors[0].status, 502);
  assert.equal(errors[0].message, "Delta candle request failed");

  const clearResponse = await object.fetch(new Request("https://btc-ltp.internal/monitoring/errors/clear", {
    method: "POST"
  }));
  assert.deepEqual(await clearResponse.json(), { cleared: 1 });
  assert.deepEqual((await (await object.fetch(
    new Request("https://btc-ltp.internal/monitoring/errors")
  )).json()).errors, []);
});
