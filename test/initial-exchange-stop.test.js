import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCandleProfitLock,
  calculateDeltaDemoEntryLimitPrice,
  calculateExchangeStopUpdatePrice,
  calculateInitialExchangeStopPrice,
  shouldAttemptNewExchangeStopTarget
} from "../src/index.js";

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

test("1m initial stops keep the 0.05% minimum and 10% maximum risk", () => {
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99.99, high: 101 }, true, 10),
    99.95
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99, high: 100.01 }, false, 10),
    100.05
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 85, high: 101 }, true, 10),
    90
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99, high: 115 }, false, 10),
    110
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 95, high: 101 }, true, 10),
    95
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99, high: 105 }, false, 10),
    105
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 100.1, high: 101 }, true, 10),
    90
  );
  assertPrice(
    calculateInitialExchangeStopPrice(100, { low: 99, high: 99.9 }, false, 10),
    110
  );
});

test("crossed trailing stops rebase 0.02% from live price without loosening the active stop", () => {
  assertPrice(
    calculateExchangeStopUpdatePrice(100.2, 99, 100, true).stopPrice,
    99.98
  );
  assertPrice(
    calculateExchangeStopUpdatePrice(99.8, 101, 100, false).stopPrice,
    100.02
  );
  assert.deepEqual(
    calculateExchangeStopUpdatePrice(99.5, 99, 100, true),
    { stopPrice: 99.5, rebased: false }
  );
  assert.equal(calculateExchangeStopUpdatePrice(100.2, 99.98, 100, true), null);
  assert.equal(calculateExchangeStopUpdatePrice(99.8, 100.02, 100, false), null);
});

test("failed stop target is not retried until the desired stop price changes", () => {
  const failedPosition = {
    desired_stop_price: 99_500,
    last_stop_error: "HTTP 400"
  };
  assert.equal(shouldAttemptNewExchangeStopTarget(failedPosition, 99_500), false);
  assert.equal(shouldAttemptNewExchangeStopTarget(failedPosition, 99_499.9), true);
  assert.equal(shouldAttemptNewExchangeStopTarget({
    ...failedPosition,
    last_stop_error: null
  }, 99_500), true);
});

test("1m/14 fee-adjusted breakeven triggers at +0.15% and profit lock protects +0.85%", () => {
  assertPrice(
    applyCandleProfitLock(99.8, 100, 0.149, true, 0.15, 0.05),
    99.8
  );
  assertPrice(
    applyCandleProfitLock(99.8, 100, 0.15, true, 0.15, 0.05),
    100.05
  );
  assertPrice(
    applyCandleProfitLock(100.2, 100, 0.15, false, 0.15, 0.05),
    99.95
  );
  assertPrice(
    applyCandleProfitLock(100.1, 100, 0.2, true, 0.15, 0.05),
    100.1
  );
  assertPrice(
    applyCandleProfitLock(99.9, 100, 0.2, false, 0.15, 0.05),
    99.9
  );
  assertPrice(
    applyCandleProfitLock(99.8, 100, 0.99, true, 1, 0.85),
    99.8
  );
  assertPrice(
    applyCandleProfitLock(99.8, 100, 1, true, 1, 0.85),
    100.85
  );
  assertPrice(
    applyCandleProfitLock(100.2, 100, 1, false, 1, 0.85),
    99.15
  );
  assertPrice(
    applyCandleProfitLock(100.9, 100, 1.2, true, 1, 0.85),
    100.9
  );
  assertPrice(
    applyCandleProfitLock(99.1, 100, 1.2, false, 1, 0.85),
    99.1
  );
});

test("automatic entry limit prices are buffered 10 points beyond the stop trigger", () => {
  assert.equal(calculateDeltaDemoEntryLimitPrice(50_000, "buy"), 50_010);
  assert.equal(calculateDeltaDemoEntryLimitPrice(50_000, "sell"), 49_990);
  assert.throws(() => calculateDeltaDemoEntryLimitPrice(5, "sell"), RangeError);
});
