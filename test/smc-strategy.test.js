import assert from "node:assert/strict";
import test from "node:test";
import {
  classifySmcStructureBias,
  findSmcRetestSignal
} from "../src/lib/smc-strategy.js";

function makeCandles(length, intervalSeconds, candle) {
  return Array.from({ length }, (_, index) => ({
    time: 1_700_000_000 + index * intervalSeconds,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: 10
  }));
}

function bullishBiasCandles() {
  const candles = makeCandles(80, 900, {
    open: 50_050,
    high: 50_100,
    low: 49_900,
    close: 50_000
  });
  candles[20] = { ...candles[20], high: 51_000 };
  candles[25] = { ...candles[25], low: 48_000 };
  candles[45] = { ...candles[45], high: 52_000 };
  candles[50] = { ...candles[50], low: 49_000 };
  return candles;
}

function bearishBiasCandles() {
  const candles = makeCandles(80, 900, {
    open: 50_050,
    high: 50_100,
    low: 49_900,
    close: 50_000
  });
  candles[20] = { ...candles[20], high: 52_000 };
  candles[25] = { ...candles[25], low: 49_000 };
  candles[45] = { ...candles[45], high: 51_000 };
  candles[50] = { ...candles[50], low: 48_000 };
  return candles;
}

test("SMC structure bias is bullish only when the latest confirmed highs and lows rise", () => {
  assert.equal(classifySmcStructureBias(bullishBiasCandles()), "bullish");
  assert.equal(classifySmcStructureBias(bearishBiasCandles()), "bearish");
  assert.equal(classifySmcStructureBias(makeCandles(20, 900, {
    open: 50_000,
    high: 50_100,
    low: 49_900,
    close: 50_000
  })), "neutral");
});

test("SMC long signal requires 15m bullish bias, a swept low, MSS, and 50% FVG retest", () => {
  const candles = makeCandles(45, 60, {
    open: 50_050,
    high: 50_100,
    low: 50_025,
    close: 50_060
  });
  candles[10] = { ...candles[10], high: 51_000 };
  candles[20] = { ...candles[20], low: 50_000 };
  candles[36] = { ...candles[36], low: 49_980, close: 50_020 };
  candles[37] = { ...candles[37], high: 50_110 };
  candles[38] = { ...candles[38], high: 50_120 };
  candles[39] = { ...candles[39], high: 50_110 };
  candles[40] = { ...candles[40], high: 50_100 };
  candles[41] = {
    ...candles[41],
    open: 50_100,
    high: 50_140,
    low: 50_080,
    close: 50_130
  };
  candles[42] = {
    ...candles[42],
    open: 50_130,
    high: 50_170,
    low: 50_120,
    close: 50_160
  };
  candles[43] = {
    ...candles[43],
    open: 50_200,
    high: 50_220,
    low: 50_180,
    close: 50_210
  };
  candles[44] = {
    ...candles[44],
    open: 50_180,
    high: 50_200,
    low: 50_159,
    close: 50_190
  };

  const signal = findSmcRetestSignal(candles, bullishBiasCandles());

  assert.deepEqual({
    side: signal?.side,
    bias: signal?.bias,
    sweepLevel: signal?.sweepLevel,
    sweepExtreme: signal?.sweepExtreme,
    mssLevel: signal?.mssLevel,
    fvgBottom: signal?.fvgBottom,
    fvgTop: signal?.fvgTop,
    entryPrice: signal?.entryPrice,
    stopPrice: signal?.stopPrice,
    targetPrice: signal?.targetPrice
  }, {
    side: "long",
    bias: "bullish",
    sweepLevel: 50_000,
    sweepExtreme: 49_980,
    mssLevel: 50_120,
    fvgBottom: 50_140,
    fvgTop: 50_180,
    entryPrice: 50_160,
    stopPrice: 49_970,
    targetPrice: 50_540
  });
});

test("SMC short signal mirrors the sweep, MSS, FVG retest, stop, and target rules", () => {
  const candles = makeCandles(45, 60, {
    open: 49_950,
    high: 49_975,
    low: 49_900,
    close: 49_950
  });
  candles[10] = { ...candles[10], low: 49_000 };
  candles[20] = { ...candles[20], high: 50_000 };
  candles[36] = { ...candles[36], high: 50_020, close: 49_980 };
  candles[37] = { ...candles[37], low: 49_900 };
  candles[38] = { ...candles[38], low: 49_880 };
  candles[39] = { ...candles[39], low: 49_900 };
  candles[40] = { ...candles[40], low: 49_910 };
  candles[41] = {
    ...candles[41],
    open: 49_900,
    high: 49_940,
    low: 49_880,
    close: 49_870
  };
  candles[42] = {
    ...candles[42],
    open: 49_870,
    high: 49_890,
    low: 49_820,
    close: 49_850
  };
  candles[43] = {
    ...candles[43],
    open: 49_850,
    high: 49_860,
    low: 49_800,
    close: 49_810
  };
  candles[44] = {
    ...candles[44],
    open: 49_820,
    high: 49_871,
    low: 49_810,
    close: 49_830
  };

  const signal = findSmcRetestSignal(candles, bearishBiasCandles());

  assert.deepEqual({
    side: signal?.side,
    bias: signal?.bias,
    sweepLevel: signal?.sweepLevel,
    sweepExtreme: signal?.sweepExtreme,
    mssLevel: signal?.mssLevel,
    fvgBottom: signal?.fvgBottom,
    fvgTop: signal?.fvgTop,
    entryPrice: signal?.entryPrice,
    stopPrice: signal?.stopPrice,
    targetPrice: signal?.targetPrice
  }, {
    side: "short",
    bias: "bearish",
    sweepLevel: 50_000,
    sweepExtreme: 50_020,
    mssLevel: 49_880,
    fvgBottom: 49_860,
    fvgTop: 49_880,
    entryPrice: 49_870,
    stopPrice: 50_030,
    targetPrice: 49_550
  });

  const repeatedRetestCandles = [
    ...candles,
    { ...candles.at(-1), time: candles.at(-1).time + 60 }
  ];
  const repeatedSignal = findSmcRetestSignal(
    repeatedRetestCandles,
    bearishBiasCandles()
  );
  assert.equal(repeatedSignal?.signalKey, signal?.signalKey);

  const ignoredSignal = findSmcRetestSignal(
    repeatedRetestCandles,
    bearishBiasCandles(),
    [{
      side: signal.side,
      fvgTime: signal.fvgTime,
      fvgBottom: signal.fvgBottom,
      fvgTop: signal.fvgTop
    }]
  );
  assert.equal(ignoredSignal, null);
});
