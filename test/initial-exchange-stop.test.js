import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCandleProfitLock,
  calculateExchangeStopUpdatePrice,
  calculateInitialExchangeStopPrice,
  createInitialProtectiveStopPayload,
  createProtectiveStopUpdatePayload,
  shouldAttemptNewExchangeStopTarget
} from "../src/index.js";
import { PAPER_STRATEGIES } from "../src/lib/core.js";

const oneMinuteStrategy = PAPER_STRATEGIES.find(strategy =>
  strategy.resolution === "1m" && strategy.pivotLookback === 14
);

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

test("1m/14 initial stops keep 0.05%-0.10% risk limits", () => {
  assertPrice(
    calculateInitialExchangeStopPrice(
      100,
      { low: 99.99, high: 101 },
      true,
      oneMinuteStrategy.maxInitialStopLossPercent
    ),
    99.95
  );
  assertPrice(
    calculateInitialExchangeStopPrice(
      100,
      { low: 99, high: 100.01 },
      false,
      oneMinuteStrategy.maxInitialStopLossPercent
    ),
    100.05
  );
  assertPrice(
    calculateInitialExchangeStopPrice(
      100,
      { low: 99.5, high: 101 },
      true,
      oneMinuteStrategy.maxInitialStopLossPercent
    ),
    99.9
  );
  assertPrice(
    calculateInitialExchangeStopPrice(
      100,
      { low: 99, high: 100.5 },
      false,
      oneMinuteStrategy.maxInitialStopLossPercent
    ),
    100.1
  );
});

test("missing entry candles fall back to exactly 0.05% adverse from entry", () => {
  assertPrice(
    calculateInitialExchangeStopPrice(50_000, null, true, oneMinuteStrategy.maxInitialStopLossPercent),
    49_975
  );
  assertPrice(
    calculateInitialExchangeStopPrice(50_000, null, false, oneMinuteStrategy.maxInitialStopLossPercent),
    50_025
  );
  assertPrice(
    calculateInitialExchangeStopPrice(50_000, null, true, undefined),
    49_975
  );
  assertPrice(
    calculateInitialExchangeStopPrice(50_000, null, false, undefined),
    50_025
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

test("production stop updates use the existing order and side-aware 10-point limit buffer", () => {
  assert.deepEqual(createProtectiveStopUpdatePayload({
    stop_order_id: 1757369177,
    trade_side: "short",
    desired_stop_price: 48_063,
    size: 1
  }), {
    id: 1757369177,
    product_id: 27,
    limit_price: "48073",
    stop_price: "48063",
    size: 1
  });
  assert.deepEqual(createProtectiveStopUpdatePayload({
    stop_order_id: 1757369178,
    trade_side: "long",
    desired_stop_price: 48_063,
    size: 1
  }), {
    id: 1757369178,
    product_id: 27,
    limit_price: "48053",
    stop_price: "48063",
    size: 1
  });
});

test("initial production stops retain the filled size and use reduce_only true", () => {
  assert.deepEqual(createInitialProtectiveStopPayload({
    size: 118,
    side: "sell",
    stopPrice: 48_063,
    clientOrderId: "sl_1757369177"
  }), {
    product_id: 27,
    size: 118,
    side: "sell",
    order_type: "limit_order",
    stop_order_type: "stop_loss_order",
    stop_price: "48063",
    limit_price: "48053",
    stop_trigger_method: "last_traded_price",
    time_in_force: "gtc",
    reduce_only: true,
    client_order_id: "sl_1757369177"
  });
  assert.equal(createInitialProtectiveStopPayload({
    size: 118,
    side: "buy",
    stopPrice: 48_063,
    clientOrderId: "sl_1757369178"
  }).limit_price, "48073");
});

test("1m/14 locks 0.05% after +0.15% and protects 0.85% at +1%", () => {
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
