import assert from "node:assert/strict";
import test from "node:test";
import {
  validateLiquiditySwingOrderBlockGap
} from "../src/lib/liquidity-swing-order-block-filter.js";

test("an order block within 0.40% invalidates a liquidity swing", () => {
  const result = validateLiquiditySwingOrderBlockGap(
    { side: "high", level: 10_000 },
    [{ bottom: 10_010, top: 10_020 }],
    [{ bottom: 10_025, top: 10_050 }]
  );

  assert.equal(result.valid, false);
  assert.equal(result.blockingBlocks[0].timeframe, "1m");
  assert.equal(result.blockingBlocks[0].gap, 10);
  assert.ok(Math.abs(result.blockingBlocks[0].gapPercent - 0.1) < 1e-12);
});

test("an overlapping order block invalidates a swing with zero clearance", () => {
  const result = validateLiquiditySwingOrderBlockGap(
    { side: "low", level: 10_000 },
    [],
    [{ bottom: 9_990, top: 10_010 }]
  );

  assert.equal(result.valid, false);
  assert.equal(result.blockingBlocks[0].timeframe, "5m");
  assert.equal(result.blockingBlocks[0].gapPercent, 0);
});

test("a swing passes when every 1m and 5m order block is at least 0.40% away", () => {
  const result = validateLiquiditySwingOrderBlockGap(
    { side: "low", level: 10_000 },
    [{ bottom: 9_940, top: 9_960 }],
    [{ bottom: 9_900, top: 9_920 }]
  );

  assert.equal(result.valid, true);
  assert.deepEqual(result.blockingBlocks, []);
});

test("a swing passes when there are no active order blocks", () => {
  const result = validateLiquiditySwingOrderBlockGap(
    { side: "high", level: 10_000 },
    [],
    []
  );

  assert.equal(result.valid, true);
});

test("a swing ignores order blocks on the opposite side", () => {
  const highResult = validateLiquiditySwingOrderBlockGap(
    { side: "high", level: 10_000 },
    [{ bottom: 9_900, top: 9_950 }],
    []
  );
  const lowResult = validateLiquiditySwingOrderBlockGap(
    { side: "low", level: 10_000 },
    [{ bottom: 10_050, top: 10_100 }],
    []
  );

  assert.equal(highResult.valid, true);
  assert.equal(lowResult.valid, true);
  assert.deepEqual(highResult.blockingBlocks, []);
  assert.deepEqual(lowResult.blockingBlocks, []);
});

test("invalid swing and order-block inputs throw descriptive errors", () => {
  assert.throws(
    () => validateLiquiditySwingOrderBlockGap(
      { side: "middle", level: 10_000 },
      [],
      []
    ),
    /side 'high' or 'low'/
  );
  assert.throws(
    () => validateLiquiditySwingOrderBlockGap(
      { side: "high", level: 10_000 },
      [{ bottom: 10_100, top: 10_000 }],
      []
    ),
    /1m order block at index 0/
  );
});
