import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import handler from "../api/liquidity-swings.js";

const originalFetch = globalThis.fetch;
const originalSecret = process.env.CRON_SECRET;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalSecret === undefined) {
    delete process.env.CRON_SECRET;
  } else {
    process.env.CRON_SECRET = originalSecret;
  }
});

function makeResponse() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(value) {
      this.body = JSON.parse(value);
    }
  };
}

function makeRequest({ method = "GET", url = "/api/liquidity-swings", authorization } = {}) {
  return {
    method,
    url,
    headers: {
      host: "example.test",
      ...(authorization ? { authorization } : {})
    }
  };
}

test("rejects requests without the configured bearer token", async () => {
  process.env.CRON_SECRET = "test-secret";
  globalThis.fetch = async () => {
    assert.fail("Delta should not be called for an unauthorized request");
  };
  const response = makeResponse();

  await handler(makeRequest(), response);

  assert.equal(response.statusCode, 401);
  assert.deepEqual(response.body, { error: "Unauthorized" });
});

test("returns swing levels without candle data for a valid request", async () => {
  process.env.CRON_SECRET = "test-secret";
  let deltaUrl;
  globalThis.fetch = async url => {
    deltaUrl = new URL(url);
    const start = Number(deltaUrl.searchParams.get("start"));
    const result = Array.from({ length: 15 }, (_, index) => ({
      time: start + index * 60,
      open: 99,
      high: index === 7 ? 110 : 100,
      low: 98,
      close: 99,
      volume: 1
    }));
    return new Response(JSON.stringify({ success: true, result }), {
      headers: { "content-type": "application/json" }
    });
  };
  const response = makeResponse();

  await handler(
    makeRequest({
      url: "/api/liquidity-swings?resolution=1m&pivot=5",
      authorization: "Bearer test-secret"
    }),
    response
  );

  assert.equal(response.statusCode, 200);
  assert.equal(deltaUrl.searchParams.get("symbol"), "BTCUSD");
  assert.equal(deltaUrl.searchParams.get("resolution"), "1m");
  assert.equal(response.body.candleCount, 15);
  assert.equal("candles" in response.body, false);
  assert.equal(response.body.pivotLookback, 5);
  assert.equal(response.body.highs.length, 1);
  assert.equal(response.body.highs[0].level, 110);
  assert.equal(response.body.highs[0].status, "qualified");
});

test("rejects unsupported resolution and pivot values", async () => {
  process.env.CRON_SECRET = "test-secret";
  globalThis.fetch = async () => {
    assert.fail("Delta should not be called for invalid parameters");
  };
  const response = makeResponse();

  await handler(
    makeRequest({
      url: "/api/liquidity-swings?resolution=2m&pivot=14",
      authorization: "Bearer test-secret"
    }),
    response
  );

  assert.equal(response.statusCode, 400);
});
