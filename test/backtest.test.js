import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateNetProfitPerBtc,
  runLiquidityBosRetestBacktest,
  runLiquiditySwingBacktest,
  runLiquiditySweepReversalBacktest,
} from "../src/lib/backtest.js";

const interval1m = 60;
const bosIntervalSeconds = 5 * 60;
const confirmationTime = (pivotLookback = 14, swingIntervalMinutes = 15) =>
  (pivotLookback * 2 + 1) * swingIntervalMinutes * 60;

function createSwingCandles(
  pivotSide,
  {
    pivotLookback = 14,
    swingIntervalMinutes = 15,
    pivotHigh = 100,
    pivotLow = 80,
    baseHigh = 90,
    baseLow = 85,
  } = {},
) {
  return Array.from({ length: pivotLookback * 2 + 1 }, (_, index) => {
    const high =
      pivotSide === "high" && index === pivotLookback ? pivotHigh : baseHigh;
    const low =
      pivotSide === "low" && index === pivotLookback ? pivotLow : baseLow;
    return {
      time: index * swingIntervalMinutes * 60,
      open: (high + low) / 2,
      high,
      low,
      close: (high + low) / 2,
      volume: 1,
    };
  });
}

function candle(time, open, high, low, close) {
  return { time, open, high, low, close, volume: 1 };
}

function createSweepSwingCandles(side, sweepCandle) {
  const candles = Array.from({ length: 29 }, (_, index) => {
    const high = side === "short" && index === 14 ? 100 : 95;
    const low = side === "long" && index === 14 ? 80 : 90;
    return candle(index * 15 * 60, (high + low) / 2, high, low, (high + low) / 2);
  });
  return [...candles, sweepCandle];
}

function createBosRetestCandles(side, retestClose) {
  const candles = Array.from({ length: 29 }, (_, index) => {
    const high = side === "long" && index === 14 ? 100 : 95;
    const low = side === "short" && index === 14 ? 80 : 90;
    return candle(index * bosIntervalSeconds, (high + low) / 2, high, low, (high + low) / 2);
  });
  const bosTime = candles.length * bosIntervalSeconds;
  const bos =
    side === "long"
      ? candle(bosTime, 99, 102, 98, 101)
      : candle(bosTime, 81, 82, 78, 79);
  const retestTime = bosTime + bosIntervalSeconds;
  const retest =
    side === "long"
      ? candle(retestTime, 101, 103, 99, retestClose ?? 101)
      : candle(retestTime, 79, 81, 78, retestClose ?? 79);
  const confirmation =
    side === "long"
      ? candle(retestTime + bosIntervalSeconds, 105, 107, 104, 106)
      : candle(retestTime + bosIntervalSeconds, 78, 79.5, 77.5, 79);
  return [...candles, bos, retest, confirmation];
}

test("long breakout enters at the swing and exits at the 0.40% target", () => {
  const result = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("high"),
    candles1m: [
        candle(confirmationTime() - interval1m, 99, 99.5, 98.5, 99),
        candle(confirmationTime(), 99, 100.1, 98, 100),
        candle(confirmationTime() + interval1m, 100, 100.5, 99.5, 100.4),
    ],
      start: confirmationTime(),
      end: confirmationTime() + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].strategy, "long_15m14_1m_clow");
  assert.equal(result.trades[0].entryPrice, 100);
  assert.equal(result.trades[0].stopPrice, 98);
  assert.equal(result.trades[0].initialStopLossPercent, 2);
  assert.ok(Math.abs(result.trades[0].targetPercentFromEntry - 0.4) < 1e-10);
  assert.equal(result.trades[0].status, "target");
  assert.ok(Math.abs(result.trades[0].returnPercent - 0.4) < 1e-10);
  assert.ok(Math.abs(result.trades[0].maxFavorablePercent - 0.5) < 1e-10);
});

test("short breakout uses breakout-candle high as stop", () => {
  const result = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("low"),
    candles1m: [
      candle(confirmationTime() - interval1m, 81, 81.5, 80.5, 81),
      candle(confirmationTime(), 81, 82, 79.9, 80),
      candle(confirmationTime() + interval1m, 80, 80.5, 79.5, 79.6),
    ],
    start: confirmationTime(),
    end: confirmationTime() + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].strategy, "short_15m14_1m_clow");
  assert.equal(result.trades[0].entryPrice, 80);
  assert.equal(result.trades[0].stopPrice, 82);
  assert.equal(result.trades[0].initialStopLossPercent, 2.5);
  assert.equal(result.trades[0].status, "target");
  assert.equal(result.strategies[1].targetHits, 1);
});

test("a later candle touching both stop and target is counted as a stop", () => {
  const result = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("high"),
    candles1m: [
      candle(confirmationTime() - interval1m, 99, 99.5, 98.5, 99),
      candle(confirmationTime(), 99, 100.1, 98, 100),
      candle(confirmationTime() + interval1m, 100, 100.5, 97.5, 99),
    ],
    start: confirmationTime(),
    end: confirmationTime() + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades[0].status, "stop");
  assert.equal(result.trades[0].exitPrice, 98);
  assert.ok(Math.abs(result.trades[0].maxFavorablePercent - 0.1) < 1e-10);
});

test("invalid breakout-candle stop distances are skipped", () => {
  const result = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("high"),
    candles1m: [
      candle(confirmationTime() - interval1m, 99, 99.5, 98.5, 99),
      candle(confirmationTime(), 100, 100.5, 100, 100.2),
    ],
    start: confirmationTime(),
    end: confirmationTime() + interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 0);
  assert.equal(result.ignoredInvalidStops, 1);
});

test("4-point slippage worsens buy and sell fills", () => {
  const longResult = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("high", {
      pivotHigh: 10_000,
      baseHigh: 9_000,
      baseLow: 8_500,
    }),
    candles1m: [
      candle(confirmationTime() - interval1m, 9_900, 9_950, 9_850, 9_900),
      candle(confirmationTime(), 9_900, 10_010, 9_800, 10_000),
      candle(confirmationTime() + interval1m, 10_000, 10_080, 9_900, 10_050),
      candle(confirmationTime() + 2 * interval1m, 10_050, 10_200, 10_000, 10_150),
      candle(confirmationTime() + 3 * interval1m, 10_150, 10_160, 9_790, 9_900),
    ],
    start: confirmationTime(),
    end: confirmationTime() + 4 * interval1m,
  });
  const shortResult = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("low", {
      pivotLow: 8_000,
      baseHigh: 9_000,
      baseLow: 8_500,
    }),
    candles1m: [
      candle(confirmationTime() - interval1m, 8_100, 8_150, 8_050, 8_100),
      candle(confirmationTime(), 8_100, 8_200, 7_990, 8_000),
      candle(confirmationTime() + interval1m, 8_000, 8_050, 7_950, 7_970),
    ],
    start: confirmationTime(),
    end: confirmationTime() + 2 * interval1m,
  });

  assert.equal(longResult.slippagePoints, 4);
  assert.equal(longResult.trades[0].entryTriggerPrice, 10_000);
  assert.equal(longResult.trades[0].entryPrice, 10_004);
  assert.equal(longResult.trades[0].status, "target");
  assert.equal(
    longResult.trades[0].targetTriggerPrice,
    longResult.trades[0].targetPrice + 4,
  );
  assert.equal(longResult.trades[0].exitPrice, longResult.trades[0].targetPrice);
  assert.ok(Math.abs(longResult.trades[0].returnPercent - 0.4) < 1e-10);
  assert.ok(
    Math.abs(
      longResult.trades[0].maxFavorablePercent -
        (((10_200 - 4 - 10_004) / 10_004) * 100),
    ) < 1e-10,
  );
  assert.equal(shortResult.trades[0].entryTriggerPrice, 8_000);
  assert.equal(shortResult.trades[0].entryPrice, 7_996);
  assert.equal(shortResult.trades[0].status, "target");
  assert.equal(
    shortResult.trades[0].targetTriggerPrice,
    shortResult.trades[0].targetPrice - 4,
  );
  assert.equal(shortResult.trades[0].exitPrice, shortResult.trades[0].targetPrice);
  assert.ok(Math.abs(shortResult.trades[0].returnPercent - 0.4) < 1e-10);
  assert.ok(
    Math.abs(
      shortResult.trades[0].maxFavorablePercent -
        (((7_996 - (7_950 + 4)) / 7_996) * 100),
    ) < 1e-10,
  );
});

test("net profit subtracts a 0.05% fee from buy fills only", () => {
  const longProfit = calculateNetProfitPerBtc("long", 10_000, 10_100);
  const shortProfit = calculateNetProfitPerBtc("short", 10_100, 10_000);

  assert.ok(Math.abs(longProfit - (100 - 5)) < 1e-10);
  assert.ok(Math.abs(shortProfit - (100 - 5)) < 1e-10);
  assert.throws(
    () => calculateNetProfitPerBtc("long", 0, 100),
    /Invalid prices/,
  );
});

test("pivot length is configurable and reflected in the strategy name", () => {
  const result = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("high", {
      pivotLookback: 7,
    }),
    candles1m: [
      candle(confirmationTime(7) - interval1m, 99, 99.5, 98.5, 99),
      candle(confirmationTime(7), 99, 100.1, 98, 100),
    ],
    start: confirmationTime(7),
    end: confirmationTime(7) + interval1m,
    pivotLookback: 7,
    slippagePoints: 0,
  });

  assert.equal(result.pivotLookback, 7);
  assert.equal(result.trades[0].strategy, "long_15m7_1m_clow");
});

test("a newly confirmed swing invalidates the previous same-side level", () => {
  const swingCandles = [
    [90, 85],
    [100, 86],
    [90, 85],
    [110, 86],
    [90, 85],
  ].map(([high, low], index) => ({
    time: index * 15 * 60,
    open: (high + low) / 2,
    high,
    low,
    close: (high + low) / 2,
    volume: 1,
  }));
  const secondSwingAvailableAt = 5 * 15 * 60;
  const result = runLiquiditySwingBacktest({
    swingCandles,
    candles1m: [
      candle(secondSwingAvailableAt - interval1m, 99, 99.5, 98.5, 99),
      candle(secondSwingAvailableAt, 99, 101, 98, 100.5),
    ],
    start: secondSwingAvailableAt,
    end: secondSwingAvailableAt + interval1m,
    pivotLookback: 1,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 0);
});

test("5-minute swings use 5-minute confirmation and strategy naming", () => {
  const result = runLiquiditySwingBacktest({
    swingCandles: createSwingCandles("high", {
      pivotLookback: 1,
      swingIntervalMinutes: 5,
    }),
    candles1m: [
      candle(14 * 60, 99, 99.5, 98.5, 99),
      candle(15 * 60, 99, 100.1, 98, 100),
    ],
    start: 15 * 60,
    end: 16 * 60,
    pivotLookback: 1,
    swingIntervalMinutes: 5,
    slippagePoints: 0,
  });

  assert.equal(result.swingIntervalMinutes, 5);
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].strategy, "long_5m1_1m_clow");
});

test("pivot length must be between 1 and 50", () => {
  assert.throws(
    () =>
      runLiquiditySwingBacktest({
        swingCandles: createSwingCandles("high"),
        candles1m: [],
        start: confirmationTime(),
        end: confirmationTime() + interval1m,
        pivotLookback: 51,
      }),
    /integer from 1 to 50/,
  );
});

test("swing interval supports only 5 or 15 minutes", () => {
  assert.throws(
    () =>
      runLiquiditySwingBacktest({
        swingCandles: createSwingCandles("high"),
        candles1m: [],
        start: confirmationTime(),
        end: confirmationTime() + interval1m,
        swingIntervalMinutes: 3,
      }),
    /must be 5 or 15/,
  );
});

test("1R breakeven moves stop to entry; baseline remains unchanged", () => {
  const candles1m = [
    candle(confirmationTime() - interval1m, 99, 99.5, 98.5, 99),
    candle(confirmationTime(), 99, 100.1, 99.8, 100),
    candle(confirmationTime() + interval1m, 100, 100.25, 99.9, 100.1),
    candle(confirmationTime() + 2 * interval1m, 100.1, 100.3, 99.9, 100),
  ];
  const input = {
    swingCandles: createSwingCandles("high"),
    candles1m,
    start: confirmationTime(),
    end: confirmationTime() + 3 * interval1m,
    slippagePoints: 0,
  };
  const baseline = runLiquiditySwingBacktest(input);
  const breakeven = runLiquiditySwingBacktest({
    ...input,
    breakevenAt1R: true,
  });

  assert.equal(baseline.trades[0].status, "open");
  assert.equal(baseline.trades[0].breakevenActivated, false);
  assert.equal(breakeven.trades[0].status, "stop");
  assert.equal(breakeven.trades[0].exitReason, "breakeven");
  assert.equal(breakeven.trades[0].exitPrice, breakeven.trades[0].entryPrice);
  assert.equal(breakeven.trades[0].breakevenActivated, true);
  assert.equal(breakeven.strategies[0].breakevenExits, 1);
});

test("15m breakout-candle stop activates after close and targets 5R", () => {
  const breakout15mTime = confirmationTime();
  const swingCandles = createSwingCandles("high");
  const breakout15mCandle = candle(
    breakout15mTime,
    99,
    101.5,
    99.8,
    101,
  );
  const result = runLiquiditySwingBacktest({
    swingCandles,
    stopCandles: [...swingCandles, breakout15mCandle],
    candles1m: [
      candle(breakout15mTime - interval1m, 99, 99.5, 98.5, 99),
      candle(breakout15mTime, 99, 100.1, 99.8, 100),
      candle(breakout15mTime + interval1m, 100, 100.5, 99.8, 100.3),
      candle(breakout15mTime + 15 * 60, 100.3, 101.1, 100.2, 101),
    ],
    start: breakout15mTime,
    end: breakout15mTime + 16 * 60,
    swingIntervalMinutes: 15,
    pivotLookback: 14,
    stopCandleIntervalMinutes: 15,
    riskRewardMultiple: 5,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].strategy, "long_15m14_15m_clow_1to5");
  assert.equal(result.trades[0].stopPrice, 99.8);
  assert.equal(result.trades[0].stopActiveAt, breakout15mTime + 15 * 60);
  assert.ok(Math.abs(result.trades[0].targetPrice - 101) < 1e-10);
  assert.ok(Math.abs(result.trades[0].targetPercentFromEntry - 1) < 1e-10);
  assert.equal(result.trades[0].status, "target");
  assert.ok(Math.abs(result.trades[0].returnPercent - 1) < 1e-10);

  const stopResult = runLiquiditySwingBacktest({
    swingCandles,
    stopCandles: [...swingCandles, breakout15mCandle],
    candles1m: [
      candle(breakout15mTime - interval1m, 99, 99.5, 98.5, 99),
      candle(breakout15mTime, 99, 100.1, 99.8, 100),
      candle(breakout15mTime + interval1m, 100, 100.5, 99.8, 100.3),
      candle(breakout15mTime + 15 * 60, 100.3, 100.4, 99.7, 99.8),
    ],
    start: breakout15mTime,
    end: breakout15mTime + 16 * 60,
    swingIntervalMinutes: 15,
    pivotLookback: 14,
    stopCandleIntervalMinutes: 15,
    riskRewardMultiple: 5,
    slippagePoints: 0,
  });

  assert.equal(stopResult.trades[0].status, "stop");
  assert.equal(stopResult.trades[0].exitPrice, 99.8);
});

test("short sweep enters on the first 1m candle after the 15m close and targets 2R", () => {
  const sweepTime = 29 * 15 * 60;
  const result = runLiquiditySweepReversalBacktest({
    swingCandles: createSweepSwingCandles(
      "short",
      candle(sweepTime, 99, 101, 98.5, 99.5),
    ),
    candles1m: [
      candle(sweepTime + 15 * 60 - interval1m, 99, 99.5, 98.5, 99),
      candle(sweepTime + 15 * 60, 99.5, 100, 99, 99.5),
      candle(sweepTime + 15 * 60 + interval1m, 99.5, 99.8, 96.5, 97),
    ],
    start: 0,
    end: sweepTime + 15 * 60 + 2 * interval1m,
    slippagePoints: 0,
  });

  const [trade] = result.trades;
  assert.equal(result.trades.length, 1);
  assert.equal(trade.side, "short");
  assert.equal(trade.sweepTime, sweepTime);
  assert.equal(trade.entryTime, sweepTime + 15 * 60);
  assert.equal(trade.entryPrice, 99.5);
  assert.equal(trade.stopPrice, 101);
  assert.equal(trade.targetPrice, 96.5);
  assert.equal(trade.status, "target");
  assert.ok(
    Math.abs(trade.returnPercent - (100 * (99.5 - 96.5)) / 99.5) < 1e-10,
  );
});

test("long sweep mirrors the signal and uses the sweep low as its stop", () => {
  const sweepTime = 29 * 15 * 60;
  const result = runLiquiditySweepReversalBacktest({
    swingCandles: createSweepSwingCandles(
      "long",
      candle(sweepTime, 81, 84, 79, 81),
    ),
    candles1m: [
      candle(sweepTime + 15 * 60, 85, 85.5, 84.5, 85),
      candle(sweepTime + 15 * 60 + interval1m, 85, 84, 79, 80),
    ],
    start: 0,
    end: sweepTime + 15 * 60 + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].side, "long");
  assert.equal(result.trades[0].stopPrice, 79);
  assert.equal(result.trades[0].targetPrice, 97);
  assert.equal(result.trades[0].status, "stop");
});

test("sweep stop wins when a 1m candle touches both stop and 2R target", () => {
  const sweepTime = 29 * 15 * 60;
  const result = runLiquiditySweepReversalBacktest({
    swingCandles: createSweepSwingCandles(
      "short",
      candle(sweepTime, 99, 101, 98.5, 99.5),
    ),
    candles1m: [
      candle(sweepTime + 15 * 60, 99.5, 100, 99, 99.5),
      candle(sweepTime + 15 * 60 + interval1m, 99.5, 101.5, 96, 99),
    ],
    start: 0,
    end: sweepTime + 15 * 60 + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades[0].status, "stop");
  assert.equal(result.trades[0].exitPrice, 101);
});

test("sweep breakeven stop activates after +1R and is checked on the next 1m candle", () => {
  const sweepTime = 29 * 15 * 60;
  const result = runLiquiditySweepReversalBacktest({
    swingCandles: createSweepSwingCandles(
      "long",
      candle(sweepTime, 81, 84, 79, 81),
    ),
    candles1m: [
      candle(sweepTime + 15 * 60, 85, 85.5, 84.5, 85),
      candle(sweepTime + 15 * 60 + interval1m, 85, 91.5, 85.1, 90),
      candle(sweepTime + 15 * 60 + 2 * interval1m, 90, 90.1, 84.9, 85),
    ],
    start: 0,
    end: sweepTime + 15 * 60 + 3 * interval1m,
    slippagePoints: 0,
    breakevenAt1R: true,
  });

  const [trade] = result.trades;
  assert.equal(trade.breakevenActivated, true);
  assert.equal(trade.stopActive, true);
  assert.equal(trade.currentStopPrice, trade.entryPrice);
  assert.equal(trade.status, "stop");
  assert.equal(trade.exitReason, "breakeven");
  assert.equal(trade.exitPrice, trade.entryPrice);
});

test("long 5m BOS retest requires a 5m confirmation before the 1m entry", () => {
  const retestCloseTime = (29 + 2) * bosIntervalSeconds;
  const confirmationCloseTime = retestCloseTime + bosIntervalSeconds;
  const result = runLiquidityBosRetestBacktest({
    swingCandles: createBosRetestCandles("long"),
    candles1m: [
      candle(confirmationCloseTime, 102, 102.5, 101.5, 102),
      candle(confirmationCloseTime + interval1m, 102, 108.5, 101.5, 108),
    ],
    start: 0,
    end: confirmationCloseTime + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].side, "long");
  assert.equal(result.trades[0].breakoutTime, 29 * bosIntervalSeconds);
  assert.equal(result.trades[0].retestTime, 30 * bosIntervalSeconds);
  assert.equal(result.trades[0].entryTime, confirmationCloseTime);
  assert.equal(result.trades[0].strategy, "long_5m14_bos_retest_1m_trailing");
  assert.equal(result.trades[0].sweepLevel, 100);
  assert.equal(result.trades[0].stopPrice, 99);
  assert.equal(result.trades[0].entryPrice, 102);
  assert.equal("targetPrice" in result.trades[0], false);
  assert.equal(result.trades[0].trailingStarted, true);
  assert.equal(result.trades[0].status, "open");
});

test("5m BOS volume filter compares breakout volume with the previous 20 candles", () => {
  const swingCandles = createBosRetestCandles("long");
  const breakoutIndex = 29;
  const retestCloseTime = (breakoutIndex + 2) * bosIntervalSeconds;
  const confirmationCloseTime = retestCloseTime + bosIntervalSeconds;
  const input = {
    swingCandles,
    candles1m: [
      candle(confirmationCloseTime, 102, 102.5, 101.5, 102),
      candle(confirmationCloseTime + interval1m, 102, 108.5, 101.5, 108),
    ],
    start: 0,
    end: confirmationCloseTime + 2 * interval1m,
    slippagePoints: 0,
    minimumRelativeVolume: 1.5,
  };
  const belowThreshold = runLiquidityBosRetestBacktest(input);

  assert.equal(belowThreshold.trades.length, 0);
  assert.equal(belowThreshold.ignoredLowVolumeBreakouts, 1);

  swingCandles[breakoutIndex] = {
    ...swingCandles[breakoutIndex],
    volume: 1.5,
  };
  const atThreshold = runLiquidityBosRetestBacktest({
    ...input,
    swingCandles,
  });

  assert.equal(atThreshold.trades.length, 1);
  assert.equal(atThreshold.trades[0].averagePriorVolume, 1);
  assert.equal(atThreshold.trades[0].relativeBreakoutVolume, 1.5);
  assert.equal(atThreshold.ignoredLowVolumeBreakouts, 0);
});

test("short 5m BOS retest requires 5m confirmation and leaves target open-ended", () => {
  const retestCloseTime = (29 + 2) * bosIntervalSeconds;
  const confirmationCloseTime = retestCloseTime + bosIntervalSeconds;
  const result = runLiquidityBosRetestBacktest({
    swingCandles: createBosRetestCandles("short"),
    candles1m: [
      candle(confirmationCloseTime, 79, 79.5, 78.5, 79),
      candle(confirmationCloseTime + interval1m, 79, 79.2, 74.8, 75),
    ],
    start: 0,
    end: confirmationCloseTime + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].side, "short");
  assert.equal(result.trades[0].stopPrice, 81);
  assert.equal("targetPrice" in result.trades[0], false);
  assert.equal(result.trades[0].trailingStarted, true);
  assert.equal(result.trades[0].status, "open");
});

test("5m BOS retest is cancelled if the 5m confirmation candle hits the retest stop", () => {
  const retestCloseTime = (29 + 2) * bosIntervalSeconds;
  const swingCandles = createBosRetestCandles("long");
  swingCandles[31] = candle(retestCloseTime, 102, 103, 98.5, 101);
  const result = runLiquidityBosRetestBacktest({
    swingCandles,
    candles1m: [candle(retestCloseTime + bosIntervalSeconds, 102, 102.5, 101.5, 102)],
    start: 0,
    end: retestCloseTime + bosIntervalSeconds + interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 0);
  assert.equal(result.ignoredUnconfirmedRetests, 1);

  const failedConfirmationCandles = createBosRetestCandles("long");
  failedConfirmationCandles[31] = candle(retestCloseTime, 102, 103, 99.2, 99.5);
  const failedConfirmation = runLiquidityBosRetestBacktest({
    swingCandles: failedConfirmationCandles,
    candles1m: [candle(retestCloseTime + bosIntervalSeconds, 102, 102.5, 101.5, 102)],
    start: 0,
    end: retestCloseTime + bosIntervalSeconds + interval1m,
    slippagePoints: 0,
  });

  assert.equal(failedConfirmation.trades.length, 0);
  assert.equal(failedConfirmation.ignoredUnconfirmedRetests, 1);
});

test("5m BOS retest requires a close through structure and a retest close back", () => {
  const bosCandles = createBosRetestCandles("long");
  const bos = { ...bosCandles[29], close: 99.5 };
  const retestCloseTime = (29 + 2) * bosIntervalSeconds;
  const noBreak = runLiquidityBosRetestBacktest({
    swingCandles: [...bosCandles.slice(0, 29), bos, bosCandles[30]],
    candles1m: [
      candle(retestCloseTime, 100.5, 101.2, 100.2, 101),
      candle(retestCloseTime + interval1m, 102, 102.5, 101.5, 102),
    ],
    start: 0,
    end: retestCloseTime + 2 * interval1m,
    slippagePoints: 0,
  });
  const failedRetest = runLiquidityBosRetestBacktest({
    swingCandles: createBosRetestCandles("long", 99),
    candles1m: [
      candle(retestCloseTime, 100.5, 101.2, 100.2, 101),
      candle(retestCloseTime + interval1m, 102, 102.5, 101.5, 102),
    ],
    start: 0,
    end: retestCloseTime + 2 * interval1m,
    slippagePoints: 0,
  });

  assert.equal(noBreak.trades.length, 0);
  assert.equal(failedRetest.trades.length, 0);
});

test("5m BOS retest breakeven activates after 1R and exits on a later 1m candle", () => {
  const retestCloseTime = (29 + 2) * bosIntervalSeconds;
  const confirmationCloseTime = retestCloseTime + bosIntervalSeconds;
  const result = runLiquidityBosRetestBacktest({
    swingCandles: createBosRetestCandles("long"),
    candles1m: [
      candle(confirmationCloseTime, 102, 102.5, 101.5, 102),
      candle(confirmationCloseTime + interval1m, 102, 105.1, 101.5, 104),
      candle(confirmationCloseTime + 2 * interval1m, 104, 104.5, 101.9, 102),
    ],
    start: 0,
    end: confirmationCloseTime + 3 * interval1m,
    slippagePoints: 0,
    breakevenAt1R: true,
  });

  assert.equal(result.trades[0].breakevenActivated, true);
  assert.equal(result.trades[0].status, "stop");
  assert.equal(result.trades[0].exitReason, "breakeven");
  assert.equal(result.trades[0].exitPrice, result.trades[0].entryPrice);
});


test("5m BOS runner trails a newly confirmed higher low and exits at that stop", () => {
  const retestCloseTime = (29 + 2) * bosIntervalSeconds;
  const confirmationCloseTime = retestCloseTime + bosIntervalSeconds;
  const swingCandles = createBosRetestCandles("long");
  for (let index = 32; index <= 60; index += 1) {
    const low = index === 45 ? 103 : 104;
    swingCandles.push(candle(index * bosIntervalSeconds, 107, 110, low, 107));
  }
  const trailAvailableAt = 60 * bosIntervalSeconds;
  const result = runLiquidityBosRetestBacktest({
    swingCandles,
    candles1m: [
      candle(confirmationCloseTime, 102, 102.5, 101.5, 102),
      candle(confirmationCloseTime + interval1m, 102, 105.1, 101.5, 104),
      candle(trailAvailableAt, 104, 104.5, 102.9, 103),
    ],
    start: 0,
    end: trailAvailableAt + interval1m,
    slippagePoints: 0,
  });

  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].currentStopPrice, 103);
  assert.equal(result.trades[0].status, "stop");
  assert.equal(result.trades[0].exitReason, "structure_trail");
  assert.equal(result.trades[0].exitPrice, 103);
  assert.equal(result.strategies[0].trailingExits, 1);
});
