import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";

test("scheduled trigger asks the BTCUSD Durable Object to start the feed", async () => {
  let objectName;
  let internalRequest;
  let scheduledTask;
  const namespace = {
    idFromName(name) {
      objectName = name;
      return "btc-object-id";
    },
    get(id) {
      assert.equal(id, "btc-object-id");
      return {
        async fetch(request) {
          internalRequest = request;
          return new Response(null, { status: 202 });
        }
      };
    }
  };
  const ctx = {
    waitUntil(promise) {
      scheduledTask = promise;
    }
  };

  worker.scheduled({}, { BTC_LTP: namespace }, ctx);
  await scheduledTask;

  assert.equal(objectName, "btc-usd");
  assert.equal(new URL(internalRequest.url).pathname, "/start");
  assert.equal(internalRequest.method, "POST");
});
