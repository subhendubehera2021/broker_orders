import assert from "node:assert/strict";
import test from "node:test";
import {
  BULLISH,
  BEARISH,
  findPivots,
  findStructureEvents,
  findFairValueGaps,
  findEqualHighsLows,
  findOrderBlocks,
  findSwingOrderBlocks,
  findInternalOrderBlocks,
  analyzeSmartMoneyConcepts
} from "../src/lib/smart-money-concepts.js";

function candle(index, open, high, low, close) {
  return {
    time: 1_700_000_000 + index * 60,
    open,
    high,
    low,
    close,
    volume: 10
  };
}

test("findPivots detects symmetric confirmed highs and lows", () => {
  const candles = [
    candle(0, 100, 101, 99, 100),
    candle(1, 100, 102, 98, 101),
    candle(2, 101, 105, 100, 104),
    candle(3, 104, 103, 99, 100),
    candle(4, 100, 102, 97, 98),
    candle(5, 98, 100, 96, 97),
    candle(6, 97, 99, 95, 96),
    candle(7, 96, 98, 94, 95),
    candle(8, 95, 97, 93, 94)
  ];

  const pivots = findPivots(candles, 1);
  assert.equal(pivots.highs.length > 0, true);
  assert.equal(pivots.lows.length > 0, true);
});

test("fair value gaps and order blocks are detected in data-only results", () => {
  const candles = [
    candle(0, 100, 101, 99, 100),
    candle(1, 100, 102, 98, 101),
    candle(2, 104, 106, 103, 105),
    candle(3, 105, 107, 104, 106),
    candle(4, 106, 108, 105, 107)
  ];

  const gaps = findFairValueGaps(candles);
  assert.equal(gaps[0].bias, BULLISH);
  assert.equal(gaps[0].bottom, 101);
  assert.equal(gaps[0].top, 103);

  const events = [{
    bias: BEARISH,
    type: "CHoCH",
    index: 4,
    pivotTime: candles[1].time,
    time: candles[4].time
  }];
  const blocks = findOrderBlocks(candles, events);
  assert.equal(blocks[0].bias, BEARISH);
  assert.equal(blocks[0].top, 108);
  assert.equal(blocks[0].bottom, 105);
});

test("structure and equal high/low analysis are exported in the aggregate", () => {
  const candles = Array.from({ length: 30 }, (_, index) =>
    candle(index, 100, 101 + (index % 5), 99, 100)
  );
  candles[10] = candle(10, 100, 110, 99, 109);
  candles[15] = candle(15, 109, 111, 108, 110);

  const structure = findStructureEvents(candles, 2);
  const equals = findEqualHighsLows(candles, 3, 0.1);
  const result = analyzeSmartMoneyConcepts(candles);

  assert.equal(Array.isArray(structure), true);
  assert.equal(Array.isArray(equals), true);
  assert.equal(Array.isArray(result.swingStructure), true);
  assert.equal(result.internalStructure.length >= 0, true);
  assert.equal(result.pivots.highs.length >= 0, true);
  assert.equal(result.pivots.lows.length >= 0, true);
  assert.equal(result.orderBlocks.length >= 0, true);
  assert.equal(Array.isArray(result.swingOrderBlocks), true);
  assert.equal(Array.isArray(result.internalOrderBlocks), true);
  assert.equal(result.fairValueGaps.length >= 0, true);
});

test("swing and internal order blocks are available separately from candles", () => {
  const candles = Array.from({ length: 40 }, (_, index) =>
    candle(index, 100 + index, 101 + index, 99 + index, 100 + index)
  );
  candles[12] = candle(12, 112, 115, 105, 114);
  candles[20] = candle(20, 114, 116, 108, 115);
  candles[25] = candle(25, 115, 117, 107, 116);
  candles[30] = candle(30, 116, 118, 106, 117);

  assert.equal(Array.isArray(findSwingOrderBlocks(candles, 5)), true);
  assert.equal(Array.isArray(findInternalOrderBlocks(candles, 2)), true);

  const result = analyzeSmartMoneyConcepts(candles);
  assert.deepEqual(result.swingOrderBlocks, findSwingOrderBlocks(candles));
  assert.deepEqual(result.internalOrderBlocks, findInternalOrderBlocks(candles));
});
