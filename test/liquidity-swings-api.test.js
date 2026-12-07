import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import handler from "../api/[...path].js";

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

test("returns both setup levels without candle data for a valid request", async () => {
  process.env.CRON_SECRET = "test-secret";
  const resolutions = [];
  globalThis.fetch = async url => {
    const deltaUrl = new URL(url);
    const resolution = deltaUrl.searchParams.get("resolution");
    resolutions.push(resolution);
    const interval = resolution === "1m" ? 60 : 15 * 60;
    const start = Number(deltaUrl.searchParams.get("start"));
    const result = Array.from({ length: 40 }, (_, index) => ({
      time: start + index * interval,
      open: 95,
      high: index === 20 ? 110 : 97,
      low: index === 20 ? 80 : 93,
      close: 95,
      volume: 1
    }));
    return new Response(JSON.stringify({ success: true, result }), {
      headers: { "content-type": "application/json" }
    });
  };
  const response = makeResponse();

  await handler(
    makeRequest({
      authorization: "Bearer test-secret"
    }),
    response
  );

  assert.equal(response.statusCode, 200);
  assert.deepEqual(new Set(resolutions), new Set(["1m", "15m"]));
  for (const key of ["1m14", "15m14"]) {
    const setup = response.body.setups[key];
    assert.equal(setup.resolution, key === "1m14" ? "1m" : "15m");
    assert.equal(setup.pivotLookback, 14);
    assert.equal(setup.candleCount, 40);
    assert.equal(setup.high.level, 110);
    assert.equal(setup.high.status, "qualified");
    assert.equal(setup.low.level, 80);
    assert.equal(setup.low.status, "qualified");
    assert.equal("candles" in setup, false);
  }
  assert.ok(Number.isFinite(Date.parse(response.body.lastSuccessfulExecution)));

  const statusResponse = makeResponse();
  await handler(
    makeRequest({
      url: "/api/last-execution",
      authorization: "Bearer test-secret"
    }),
    statusResponse
  );
  assert.equal(statusResponse.statusCode, 200);
  assert.equal(statusResponse.body.lastSuccessfulExecution, response.body.lastSuccessfulExecution);
});

test("returns an error when a Delta candle request fails", async () => {
  process.env.CRON_SECRET = "test-secret";
  globalThis.fetch = async () => {
    return new Response("unavailable", { status: 503 });
  };
  const beforeResponse = makeResponse();
  await handler(
    makeRequest({
      url: "/api/last-execution",
      authorization: "Bearer test-secret"
    }),
    beforeResponse
  );
  const response = makeResponse();

  await handler(makeRequest({ authorization: "Bearer test-secret" }), response);

  assert.equal(response.statusCode, 502);
  assert.match(response.body.error, /Unable to calculate/);
  const afterResponse = makeResponse();
  await handler(
    makeRequest({
      url: "/api/last-execution",
      authorization: "Bearer test-secret"
    }),
    afterResponse
  );
  assert.equal(afterResponse.body.lastSuccessfulExecution, beforeResponse.body.lastSuccessfulExecution);
});
