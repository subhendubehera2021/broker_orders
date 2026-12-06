import assert from "node:assert/strict";
import test from "node:test";
import { calculateInitialExchangeStopPrice } from "../src/index.js";

function assertPrice(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should be near ${expected}`);
}

test("15m initial stops keep at least 0.05% distance for long and short entries", () => {
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 100, high: 101 }, true, undefined),
    99.95
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99, high: 100 }, false, undefined),
    100.05
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99.99, high: 100.01 }, true, undefined),
    99.95
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99.99, high: 100.01 }, false, undefined),
    100.05
  );
});

test("1m initial stops keep the 0.05% minimum and 0.20% maximum risk", () => {
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99.99, high: 101 }, true, 0.2),
    99.95
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99, high: 100.01 }, false, 0.2),
    100.05
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99.5, high: 101 }, true, 0.2),
    99.8
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99, high: 100.5 }, false, 0.2),
    100.2
  );
});
