import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";

test("backtest API rejects ranges longer than 365 days", async () => {
  const start = 1_700_000_000;
  const end = start + 366 * 24 * 60 * 60;
  const response = await worker.fetch(
    new Request(
      `https://backtest.test/api/backtest?start=${start}&end=${end}`,
    ),
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "The maximum backtest range is 365 days.",
  });
});

test("sweep reversal API rejects ranges longer than 365 days", async () => {
  const start = 1_700_000_000;
  const end = start + 366 * 24 * 60 * 60;
  const response = await worker.fetch(
    new Request(
      `https://backtest.test/api/sweep-reversal?start=${start}&end=${end}`,
    ),
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "The maximum backtest range is 365 days.",
  });
});

test("sweep reversal page is available at its dedicated route", async () => {
  const response = await worker.fetch(
    new Request("https://backtest.test/sweep-reversal"),
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(await response.text(), /Liquidity sweep reversal/);
});

test("BOS retest API rejects ranges longer than 365 days", async () => {
  const start = 1_700_000_000;
  const end = start + 366 * 24 * 60 * 60;
  const response = await worker.fetch(
    new Request(
      `https://backtest.test/api/bos-retest?start=${start}&end=${end}`,
    ),
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "The maximum backtest range is 365 days.",
  });
});

test("BOS retest page is available at its dedicated route", async () => {
  const response = await worker.fetch(
    new Request("https://backtest.test/bos-retest"),
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  const html = await response.text();
  assert.match(html, /Break of structure \+ retest/);
  assert.match(html, /Require BOS volume/);
});
