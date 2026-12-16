import { findLiquiditySwings } from "../../liquidity-swings-indicator_v2.js";

const PIVOT_LOOKBACK = 14;
const MAX_PIVOT_LOOKBACK = 50;
const DEFAULT_SWING_INTERVAL_MINUTES = 15;
const SUPPORTED_SWING_INTERVALS = new Set([5, 15]);
const TARGET_PERCENT = 0.4;
const SLIPPAGE_POINTS = 4;
const FEE_PERCENT = 0.05;
export const BOS_VOLUME_LOOKBACK_CANDLES = 20;
export const BOS_MIN_RELATIVE_VOLUME = 1.5;

function assertCandles(candles, name) {
  if (!Array.isArray(candles)) {
    throw new TypeError(`${name} must be an array`);
  }
  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index];
    if (
      !Number.isSafeInteger(candle?.time) ||
      ![candle.open, candle.high, candle.low, candle.close, candle.volume].every(
        Number.isFinite,
      ) ||
      candle.low > candle.high ||
      candle.volume < 0
    ) {
      throw new Error(`Invalid ${name} candle at row ${index + 1}`);
    }
  }
}

function closeTrade(trade, status, exitPrice, exitTime, feePercent) {
  trade.status = status;
  trade.exitPrice = exitPrice;
  trade.exitTime = exitTime;
  trade.returnPercent =
    ((trade.side === "long" ? exitPrice - trade.entryPrice : trade.entryPrice - exitPrice) /
      trade.entryPrice) *
    100;
  trade.netProfitPerBtc = calculateNetProfitPerBtc(
    trade.side,
    trade.entryPrice,
    exitPrice,
    feePercent,
  );
}

function executionPrice(price, action, slippagePoints) {
  return price + (action === "buy" ? slippagePoints : -slippagePoints);
}

function closingAction(side) {
  return side === "long" ? "sell" : "buy";
}

function updateMaxFavorablePercent(trade, candle, slippagePoints) {
  const bestMarketPrice = trade.side === "long" ? candle.high : candle.low;
  const bestExitPrice = executionPrice(
    bestMarketPrice,
    closingAction(trade.side),
    slippagePoints,
  );
  const favorablePercent =
    ((trade.side === "long"
      ? bestExitPrice - trade.entryPrice
      : trade.entryPrice - bestExitPrice) /
      trade.entryPrice) *
    100;
  trade.maxFavorablePercent = Math.max(
    trade.maxFavorablePercent,
    favorablePercent,
  );
}

export function calculateNetProfitPerBtc(
  side,
  entryPrice,
  exitPrice,
  feePercent = FEE_PERCENT,
) {
  if (
    !["long", "short"].includes(side) ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(exitPrice) ||
    entryPrice <= 0 ||
    exitPrice <= 0 ||
    !Number.isFinite(feePercent) ||
    feePercent < 0
  ) {
    throw new RangeError("Invalid prices, side, or fee percentage for profit calculation");
  }
  const grossProfit =
    side === "long" ? exitPrice - entryPrice : entryPrice - exitPrice;
  const buyNotional = side === "long" ? entryPrice : exitPrice;
  const fees = buyNotional * (feePercent / 100);
  return grossProfit - fees;
}

function targetTriggerPrice(targetFillPrice, side, slippagePoints) {
  return side === "long"
    ? targetFillPrice + slippagePoints
    : targetFillPrice - slippagePoints;
}

function stopExitPrice(trade, candle, slippagePoints) {
  if (trade.side === "long") {
    const stopFill =
      candle.open <= trade.currentStopPrice
        ? candle.open
        : trade.currentStopPrice;
    return executionPrice(stopFill, "sell", slippagePoints);
  }
  const stopFill =
    candle.open >= trade.currentStopPrice
      ? candle.open
      : trade.currentStopPrice;
  return executionPrice(stopFill, "buy", slippagePoints);
}

function strategyName(
  side,
  swingIntervalMinutes,
  pivotLookback,
  stopCandleIntervalMinutes,
  riskRewardMultiple,
) {
  const suffix =
    riskRewardMultiple === undefined
      ? ""
      : `_1to${String(riskRewardMultiple).replace(".", "_")}`;
  return `${side}_${swingIntervalMinutes}m${pivotLookback}_${stopCandleIntervalMinutes}m_clow${suffix}`;
}

function summarize(
  trades,
  side,
  pivotLookback,
  swingIntervalMinutes,
  stopCandleIntervalMinutes,
  riskRewardMultiple,
  breakevenAt1R,
) {
  const sideTrades = trades.filter((trade) => trade.side === side);
  const closedTrades = sideTrades.filter((trade) => trade.status !== "open");
  const targetHits = sideTrades.filter((trade) => trade.status === "target").length;
  const stopHits = sideTrades.filter(
    (trade) => trade.status === "stop" && trade.exitReason !== "breakeven",
  ).length;
  const breakevenExits = sideTrades.filter(
    (trade) => trade.exitReason === "breakeven",
  ).length;
  return {
    strategy: strategyName(
      side,
      swingIntervalMinutes,
      pivotLookback,
      stopCandleIntervalMinutes,
      riskRewardMultiple,
    ),
    breakevenAt1R,
    totalTrades: sideTrades.length,
    targetHits,
    stopHits,
    breakevenExits,
    openTrades: sideTrades.length - closedTrades.length,
    targetHitRatePercent:
      closedTrades.length === 0 ? 0 : (targetHits / closedTrades.length) * 100,
    sumOfTradeReturnsPercent: closedTrades.reduce(
      (total, trade) => total + trade.returnPercent,
      0,
    ),
  };
}

export function runLiquiditySwingBacktest({
  swingCandles,
  candles1m,
  stopCandles = candles1m,
  start,
  end,
  swingIntervalMinutes = DEFAULT_SWING_INTERVAL_MINUTES,
  pivotLookback = PIVOT_LOOKBACK,
  stopCandleIntervalMinutes = 1,
  riskRewardMultiple,
  targetPercent = TARGET_PERCENT,
  slippagePoints = SLIPPAGE_POINTS,
  feePercent = FEE_PERCENT,
  breakevenAt1R = false,
}) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) {
    throw new RangeError("start and end must be valid Unix seconds with start before end");
  }
  if (
    !Number.isSafeInteger(pivotLookback) ||
    pivotLookback < 1 ||
    pivotLookback > MAX_PIVOT_LOOKBACK
  ) {
    throw new RangeError(`pivotLookback must be an integer from 1 to ${MAX_PIVOT_LOOKBACK}`);
  }
  if (!SUPPORTED_SWING_INTERVALS.has(swingIntervalMinutes)) {
    throw new RangeError("swingIntervalMinutes must be 5 or 15");
  }
  if (![1, 5, 15].includes(stopCandleIntervalMinutes)) {
    throw new RangeError("stopCandleIntervalMinutes must be 1, 5, or 15");
  }
  if (
    riskRewardMultiple !== undefined &&
    (!Number.isFinite(riskRewardMultiple) ||
      riskRewardMultiple <= 0 ||
      riskRewardMultiple > 20)
  ) {
    throw new RangeError("riskRewardMultiple must be greater than 0 and at most 20");
  }
  if (!Number.isFinite(targetPercent) || targetPercent <= 0) {
    throw new RangeError("targetPercent must be a positive number");
  }
  if (!Number.isFinite(slippagePoints) || slippagePoints < 0) {
    throw new RangeError("slippagePoints must be a non-negative number");
  }
  if (!Number.isFinite(feePercent) || feePercent < 0) {
    throw new RangeError("feePercent must be a non-negative number");
  }
  if (typeof breakevenAt1R !== "boolean") {
    throw new TypeError("breakevenAt1R must be a boolean");
  }
  assertCandles(swingCandles, `${swingIntervalMinutes}-minute`);
  assertCandles(candles1m, "1-minute");
  assertCandles(stopCandles, `${stopCandleIntervalMinutes}-minute stop`);

  const ordered1m = [...candles1m].sort((left, right) => left.time - right.time);
  const stopCandlesByTime = new Map(
    stopCandles.map((candle) => [candle.time, candle]),
  );
  const swings = findLiquiditySwings(
    swingCandles,
    pivotLookback,
    Math.max(1, swingCandles.length),
  );
  const levels = [
    ...swings.highs.map((swing) => ({
      ...swing,
      side: "long",
      availableAt: swing.confirmedAt + swingIntervalMinutes * 60,
      triggered: false,
    })),
    ...swings.lows.map((swing) => ({
      ...swing,
      side: "short",
      availableAt: swing.confirmedAt + swingIntervalMinutes * 60,
      triggered: false,
    })),
  ];
  for (const side of ["long", "short"]) {
    const sideLevels = levels
      .filter((level) => level.side === side)
      .sort((left, right) => left.pivotTime - right.pivotTime);
    for (let index = 0; index < sideLevels.length - 1; index += 1) {
      sideLevels[index].invalidatedAt = sideLevels[index + 1].availableAt;
    }
  }
  const levelsBySide = {
    long: levels
      .filter((level) => level.side === "long")
      .sort((left, right) => left.availableAt - right.availableAt),
    short: levels
      .filter((level) => level.side === "short")
      .sort((left, right) => left.availableAt - right.availableAt),
  };
  const nextLevelIndex = { long: 0, short: 0 };
  const activeLevels = { long: null, short: null };
  const trades = [];
  const openTrades = [];
  const stopExcursionTrades = [];
  let previousClose;
  let ignoredInvalidStops = 0;
  let lastClose;

  for (const candle of ordered1m) {
    lastClose = candle.close;
    for (const side of ["long", "short"]) {
      while (
        nextLevelIndex[side] < levelsBySide[side].length &&
        levelsBySide[side][nextLevelIndex[side]].availableAt <= candle.time
      ) {
        activeLevels[side] = levelsBySide[side][nextLevelIndex[side]];
        nextLevelIndex[side] += 1;
      }
    }

    for (let index = 0; index < stopExcursionTrades.length; index += 1) {
      const trade = stopExcursionTrades[index];
      if (candle.time <= trade.entryTime) continue;
      if (candle.time < trade.stopActiveAt) {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
        continue;
      }
      trade.stopActive = true;

      const stopTouched =
        trade.side === "long"
          ? candle.low <= trade.currentStopPrice
          : candle.high >= trade.currentStopPrice;
      if (stopTouched) {
        stopExcursionTrades.splice(index, 1);
        index -= 1;
      } else {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
      }
    }

    for (let index = openTrades.length - 1; index >= 0; index -= 1) {
      const trade = openTrades[index];
      if (candle.time <= trade.entryTime) continue;
      if (candle.time < trade.stopActiveAt) {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
        continue;
      }
      trade.stopActive = true;

      const stopTouched =
        trade.side === "long"
          ? candle.low <= trade.currentStopPrice
          : candle.high >= trade.currentStopPrice;
      const targetTouched =
        trade.side === "long"
          ? candle.high >= trade.targetTriggerPrice
          : candle.low <= trade.targetTriggerPrice;

      if (stopTouched) {
        const exitedAtBreakeven = trade.breakevenActivated;
        closeTrade(
          trade,
          "stop",
          stopExitPrice(trade, candle, slippagePoints),
          candle.time,
          feePercent,
        );
        trade.exitReason = exitedAtBreakeven ? "breakeven" : "stop";
        openTrades.splice(index, 1);
      } else if (targetTouched) {
        trade.exitReason = "target";
        closeTrade(trade, "target", trade.targetPrice, candle.time, feePercent);
        openTrades.splice(index, 1);
      } else {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
        const risk = Math.abs(trade.entryPrice - trade.stopPrice);
        const reachedOneR =
          trade.side === "long"
            ? candle.high >= trade.entryPrice + risk
            : candle.low <= trade.entryPrice - risk;
        if (breakevenAt1R && !trade.breakevenActivated && reachedOneR) {
          trade.currentStopPrice = trade.entryPrice;
          trade.breakevenActivated = true;
          trade.breakevenTriggeredAt = candle.time;
        }
      }
    }

    if (previousClose !== undefined && candle.time >= start && candle.time < end) {
      for (const side of ["long", "short"]) {
        const level = activeLevels[side];
        if (!level || level.triggered) continue;
        if (
          level.invalidatedAt !== undefined &&
          candle.time >= level.invalidatedAt
        ) {
          continue;
        }

        const crossed =
          side === "long"
            ? previousClose <= level.level && candle.high >= level.level
            : previousClose >= level.level && candle.low <= level.level;
        if (!crossed) continue;

        level.triggered = true;
        const entryTriggerPrice =
          level.side === "long"
            ? Math.max(level.level, candle.open)
            : Math.min(level.level, candle.open);
        const entryPrice = executionPrice(
          entryTriggerPrice,
          level.side === "long" ? "buy" : "sell",
          slippagePoints,
        );
        const stopIntervalSeconds = stopCandleIntervalMinutes * 60;
        const stopCandleStart =
          Math.floor(candle.time / stopIntervalSeconds) * stopIntervalSeconds;
        const stopCandle = stopCandlesByTime.get(stopCandleStart);
        if (!stopCandle) {
          ignoredInvalidStops += 1;
          level.triggered = true;
          continue;
        }
        const stopPrice =
          level.side === "long" ? stopCandle.low : stopCandle.high;
        const stopIsProtective =
          level.side === "long" ? stopPrice < entryPrice : stopPrice > entryPrice;
        if (!stopIsProtective) {
          ignoredInvalidStops += 1;
          continue;
        }

        const risk = Math.abs(entryPrice - stopPrice);
        const targetDistance =
          riskRewardMultiple === undefined
            ? entryPrice * (targetPercent / 100)
            : risk * riskRewardMultiple;
        const targetPrice =
          level.side === "long"
            ? entryPrice + targetDistance
            : entryPrice - targetDistance;
        const targetTrigger = targetTriggerPrice(
          targetPrice,
          level.side,
          slippagePoints,
        );
        const trade = {
          strategy: strategyName(
            level.side,
            swingIntervalMinutes,
            pivotLookback,
            stopCandleIntervalMinutes,
            riskRewardMultiple,
          ),
          side: level.side,
          pivotTime: level.pivotTime,
          confirmedAt: level.confirmedAt,
          entryTime: candle.time,
          entryTriggerPrice,
          entryPrice,
          stopPrice,
          initialStopLossPercent:
            (Math.abs(entryPrice - stopPrice) / entryPrice) * 100,
          currentStopPrice: stopPrice,
          stopActiveAt: stopCandleStart + stopIntervalSeconds,
          stopActive: stopCandleStart + stopIntervalSeconds <= candle.time,
          targetPrice,
          targetPercentFromEntry:
            (Math.abs(targetPrice - entryPrice) / entryPrice) * 100,
          targetTriggerPrice: targetTrigger,
          maxFavorablePercent: 0,
          breakevenActivated: false,
          status: "open",
        };
        trades.push(trade);
        updateMaxFavorablePercent(trade, candle, slippagePoints);
        stopExcursionTrades.push(trade);

        const targetActiveOnEntryCandle =
          stopCandleIntervalMinutes === 1 || trade.stopActive;
        const targetTouchedOnEntryCandle =
          targetActiveOnEntryCandle &&
          (level.side === "long"
            ? candle.high >= targetTrigger
            : candle.low <= targetTrigger);
        if (targetTouchedOnEntryCandle) {
          trade.exitReason = "target";
          closeTrade(trade, "target", targetPrice, candle.time, feePercent);
        } else {
          openTrades.push(trade);
        }
      }
    }

    previousClose = candle.close;
  }

  for (const trade of trades) {
    if (trade.status === "open" && lastClose !== undefined) {
      trade.markPrice = executionPrice(
        lastClose,
        closingAction(trade.side),
        slippagePoints,
      );
      trade.netProfitPerBtc = calculateNetProfitPerBtc(
        trade.side,
        trade.entryPrice,
        trade.markPrice,
        feePercent,
      );
      trade.unrealizedReturnPercent =
        ((trade.side === "long"
          ? trade.markPrice - trade.entryPrice
          : trade.entryPrice - trade.markPrice) /
          trade.entryPrice) *
        100;
    }
  }

  trades.sort(
    (left, right) =>
      left.entryTime - right.entryTime ||
      left.strategy.localeCompare(right.strategy),
  );

  return {
    pivotLookback,
    swingIntervalMinutes,
    stopCandleIntervalMinutes,
    riskRewardMultiple,
    targetPercent,
    slippagePoints,
    feePercent,
    breakevenAt1R,
    ignoredInvalidStops,
    strategies: [
      summarize(
        trades,
        "long",
        pivotLookback,
        swingIntervalMinutes,
        stopCandleIntervalMinutes,
        riskRewardMultiple,
        breakevenAt1R,
      ),
      summarize(
        trades,
        "short",
        pivotLookback,
        swingIntervalMinutes,
        stopCandleIntervalMinutes,
        riskRewardMultiple,
        breakevenAt1R,
      ),
    ],
    trades,
  };
}

export function runLiquiditySweepReversalBacktest({
  swingCandles,
  candles1m,
  start,
  end,
  pivotLookback = 14,
  targetRiskMultiple = 2,
  slippagePoints = SLIPPAGE_POINTS,
  feePercent = FEE_PERCENT,
  breakevenAt1R = false,
}) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) {
    throw new RangeError("start and end must be valid Unix seconds with start before end");
  }
  if (!Number.isSafeInteger(pivotLookback) || pivotLookback < 1 || pivotLookback > MAX_PIVOT_LOOKBACK) {
    throw new RangeError(`pivotLookback must be an integer from 1 to ${MAX_PIVOT_LOOKBACK}`);
  }
  if (!Number.isFinite(targetRiskMultiple) || targetRiskMultiple <= 0) {
    throw new RangeError("targetRiskMultiple must be a positive number");
  }
  if (!Number.isFinite(slippagePoints) || slippagePoints < 0) {
    throw new RangeError("slippagePoints must be a non-negative number");
  }
  if (!Number.isFinite(feePercent) || feePercent < 0) {
    throw new RangeError("feePercent must be a non-negative number");
  }
  if (typeof breakevenAt1R !== "boolean") {
    throw new TypeError("breakevenAt1R must be a boolean");
  }
  assertCandles(swingCandles, "15-minute");
  assertCandles(candles1m, "1-minute");

  const ordered15m = [...swingCandles].sort((left, right) => left.time - right.time);
  const ordered1m = [...candles1m].sort((left, right) => left.time - right.time);
  const swings = findLiquiditySwings(
    ordered15m,
    pivotLookback,
    Math.max(1, ordered15m.length),
  );
  const levels = {
    short: swings.highs
      .map((swing) => ({
        ...swing,
        availableAt: swing.confirmedAt + 15 * 60,
        triggered: false,
      }))
      .sort((left, right) => left.availableAt - right.availableAt),
    long: swings.lows
      .map((swing) => ({
        ...swing,
        availableAt: swing.confirmedAt + 15 * 60,
        triggered: false,
      }))
      .sort((left, right) => left.availableAt - right.availableAt),
  };
  const activeLevels = { long: null, short: null };
  const nextLevelIndex = { long: 0, short: 0 };
  const entriesByTime = new Map();
  let firstEntryIndex = 0;
  let ignoredInvalidStops = 0;

  for (const sweepCandle of ordered15m) {
    for (const side of ["long", "short"]) {
      while (
        nextLevelIndex[side] < levels[side].length &&
        levels[side][nextLevelIndex[side]].availableAt <= sweepCandle.time
      ) {
        activeLevels[side] = levels[side][nextLevelIndex[side]];
        nextLevelIndex[side] += 1;
      }
    }

    if (sweepCandle.time < start || sweepCandle.time >= end) continue;

    const sweepSignals = [];
    const shortLevel = activeLevels.short;
    if (
      shortLevel &&
      !shortLevel.triggered &&
      sweepCandle.high > shortLevel.level &&
      sweepCandle.close < shortLevel.level
    ) {
      shortLevel.triggered = true;
      sweepSignals.push({ side: "short", level: shortLevel, sweepCandle });
    }

    const longLevel = activeLevels.long;
    if (
      longLevel &&
      !longLevel.triggered &&
      sweepCandle.low < longLevel.level &&
      sweepCandle.close > longLevel.level
    ) {
      longLevel.triggered = true;
      sweepSignals.push({ side: "long", level: longLevel, sweepCandle });
    }
    if (sweepSignals.length === 0) continue;

    const firstEntryTime = sweepCandle.time + 15 * 60;
    while (
      firstEntryIndex < ordered1m.length &&
      ordered1m[firstEntryIndex].time < firstEntryTime
    ) {
      firstEntryIndex += 1;
    }
    const entryCandle = ordered1m[firstEntryIndex];
    if (!entryCandle || entryCandle.time >= end) continue;

    const entries = entriesByTime.get(entryCandle.time) ?? [];
    entries.push(...sweepSignals);
    entriesByTime.set(entryCandle.time, entries);
  }

  const trades = [];
  const openTrades = [];
  const stopExcursionTrades = [];
  let lastClose;

  for (const candle of ordered1m) {
    lastClose = candle.close;

    for (let index = stopExcursionTrades.length - 1; index >= 0; index -= 1) {
      const trade = stopExcursionTrades[index];
      if (candle.time < trade.stopActiveAt) {
        if (candle.time > trade.entryTime) {
          updateMaxFavorablePercent(trade, candle, slippagePoints);
        }
        continue;
      }
      trade.stopActive = true;
      const stopTouched =
        trade.side === "long"
          ? candle.low <= trade.currentStopPrice
          : candle.high >= trade.currentStopPrice;
      if (stopTouched) {
        stopExcursionTrades.splice(index, 1);
      } else {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
      }
    }

    for (let index = openTrades.length - 1; index >= 0; index -= 1) {
      const trade = openTrades[index];
      if (candle.time < trade.stopActiveAt) continue;
      trade.stopActive = true;
      const stopTouched =
        trade.side === "long"
          ? candle.low <= trade.currentStopPrice
          : candle.high >= trade.currentStopPrice;
      const targetTouched =
        trade.side === "long"
          ? candle.high >= trade.targetTriggerPrice
          : candle.low <= trade.targetTriggerPrice;

      if (stopTouched) {
        const exitedAtBreakeven = trade.breakevenActivated;
        closeTrade(
          trade,
          "stop",
          stopExitPrice(trade, candle, slippagePoints),
          candle.time,
          feePercent,
        );
        trade.exitReason = exitedAtBreakeven ? "breakeven" : "stop";
        openTrades.splice(index, 1);
      } else if (targetTouched) {
        trade.exitReason = "target";
        closeTrade(trade, "target", trade.targetPrice, candle.time, feePercent);
        openTrades.splice(index, 1);
      } else {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
        const risk = Math.abs(trade.entryPrice - trade.stopPrice);
        const reachedOneR =
          trade.side === "long"
            ? candle.high >= trade.entryPrice + risk
            : candle.low <= trade.entryPrice - risk;
        if (breakevenAt1R && !trade.breakevenActivated && reachedOneR) {
          trade.currentStopPrice = trade.entryPrice;
          trade.breakevenActivated = true;
          trade.breakevenTriggeredAt = candle.time;
        }
      }
    }

    const entries = entriesByTime.get(candle.time) ?? [];
    for (const signal of entries) {
      const side = signal.side;
      const entryTriggerPrice = candle.open;
      const entryPrice = executionPrice(
        entryTriggerPrice,
        side === "long" ? "buy" : "sell",
        slippagePoints,
      );
      const stopPrice =
        side === "long" ? signal.sweepCandle.low : signal.sweepCandle.high;
      const stopIsProtective =
        side === "long" ? stopPrice < entryPrice : stopPrice > entryPrice;
      if (!stopIsProtective) {
        ignoredInvalidStops += 1;
        continue;
      }

      const risk = Math.abs(entryPrice - stopPrice);
      const targetDistance = risk * targetRiskMultiple;
      const targetPrice =
        side === "long"
          ? entryPrice + targetDistance
          : entryPrice - targetDistance;
      const trade = {
        strategy: `${side}_15m${pivotLookback}_sweep_1m_1to${targetRiskMultiple}`,
        side,
        pivotTime: signal.level.pivotTime,
        confirmedAt: signal.level.confirmedAt,
        sweepTime: signal.sweepCandle.time,
        entryTime: candle.time,
        entryTriggerPrice,
        entryPrice,
        sweepLevel: signal.level.level,
        stopPrice,
        currentStopPrice: stopPrice,
        stopActiveAt: candle.time + 60,
        stopActive: false,
        initialStopLossPercent:
          (Math.abs(entryPrice - stopPrice) / entryPrice) * 100,
        targetPrice,
        targetPercentFromEntry: (targetDistance / entryPrice) * 100,
        targetTriggerPrice: targetTriggerPrice(targetPrice, side, slippagePoints),
        maxFavorablePercent: 0,
        breakevenActivated: false,
        status: "open",
      };
      trades.push(trade);
      updateMaxFavorablePercent(trade, candle, slippagePoints);
      stopExcursionTrades.push(trade);
      openTrades.push(trade);
    }
  }

  for (const trade of trades) {
    if (trade.status !== "open" || lastClose === undefined) continue;
    trade.markPrice = executionPrice(
      lastClose,
      closingAction(trade.side),
      slippagePoints,
    );
    trade.netProfitPerBtc = calculateNetProfitPerBtc(
      trade.side,
      trade.entryPrice,
      trade.markPrice,
      feePercent,
    );
    trade.unrealizedReturnPercent =
      ((trade.side === "long"
        ? trade.markPrice - trade.entryPrice
        : trade.entryPrice - trade.markPrice) /
        trade.entryPrice) *
      100;
  }

  const strategies = ["long", "short"].map((side) => {
    const sideTrades = trades.filter((trade) => trade.side === side);
    const closedTrades = sideTrades.filter((trade) => trade.status !== "open");
    const targetHits = sideTrades.filter((trade) => trade.status === "target").length;
    const stopHits = sideTrades.filter(
      (trade) => trade.exitReason === "stop",
    ).length;
    const breakevenExits = sideTrades.filter(
      (trade) => trade.exitReason === "breakeven",
    ).length;
    return {
      strategy: `${side}_15m${pivotLookback}_sweep_1m_1to${targetRiskMultiple}`,
      totalTrades: sideTrades.length,
      targetHits,
      stopHits,
      breakevenExits,
      openTrades: sideTrades.length - closedTrades.length,
      targetHitRatePercent:
        closedTrades.length === 0 ? 0 : (targetHits / closedTrades.length) * 100,
      sumOfTradeReturnsPercent: closedTrades.reduce(
        (total, trade) => total + trade.returnPercent,
        0,
      ),
    };
  });
  trades.sort(
    (left, right) =>
      left.entryTime - right.entryTime ||
      left.strategy.localeCompare(right.strategy),
  );

  return {
    pivotLookback,
    swingIntervalMinutes: 15,
    targetRiskMultiple,
    slippagePoints,
    feePercent,
    breakevenAt1R,
    ignoredInvalidStops,
    strategies,
    trades,
  };
}

export function runLiquidityBosRetestBacktest({
  swingCandles,
  candles1m,
  start,
  end,
  swingIntervalMinutes = 5,
  pivotLookback = 14,
  maxRetestCandles = 20,
  slippagePoints = SLIPPAGE_POINTS,
  feePercent = FEE_PERCENT,
  breakevenAt1R = false,
  volumeLookbackCandles = BOS_VOLUME_LOOKBACK_CANDLES,
  minimumRelativeVolume = 0,
}) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) {
    throw new RangeError("start and end must be valid Unix seconds with start before end");
  }
  if (
    !Number.isSafeInteger(pivotLookback) ||
    pivotLookback < 1 ||
    pivotLookback > MAX_PIVOT_LOOKBACK
  ) {
    throw new RangeError(`pivotLookback must be an integer from 1 to ${MAX_PIVOT_LOOKBACK}`);
  }
  if (!SUPPORTED_SWING_INTERVALS.has(swingIntervalMinutes)) {
    throw new RangeError("swingIntervalMinutes must be 5 or 15");
  }
  if (!Number.isSafeInteger(maxRetestCandles) || maxRetestCandles < 1) {
    throw new RangeError("maxRetestCandles must be a positive integer");
  }
  if (!Number.isSafeInteger(volumeLookbackCandles) || volumeLookbackCandles < 1) {
    throw new RangeError("volumeLookbackCandles must be a positive integer");
  }
  if (!Number.isFinite(minimumRelativeVolume) || minimumRelativeVolume < 0) {
    throw new RangeError("minimumRelativeVolume must be a non-negative number");
  }
  if (!Number.isFinite(slippagePoints) || slippagePoints < 0) {
    throw new RangeError("slippagePoints must be a non-negative number");
  }
  if (!Number.isFinite(feePercent) || feePercent < 0) {
    throw new RangeError("feePercent must be a non-negative number");
  }
  if (typeof breakevenAt1R !== "boolean") {
    throw new TypeError("breakevenAt1R must be a boolean");
  }
  assertCandles(swingCandles, `${swingIntervalMinutes}-minute`);
  assertCandles(candles1m, "1-minute");

  const ordered15m = [...swingCandles].sort((left, right) => left.time - right.time);
  const ordered1m = [...candles1m].sort((left, right) => left.time - right.time);
  const swingIntervalSeconds = swingIntervalMinutes * 60;
  const swingCandleByTime = new Map(
    ordered15m.map((candle) => [candle.time, candle]),
  );
  const swings = findLiquiditySwings(
    ordered15m,
    pivotLookback,
    Math.max(1, ordered15m.length),
  );
  const levels = {
    long: swings.highs
      .map((swing) => ({
        ...swing,
        availableAt: swing.confirmedAt + swingIntervalSeconds,
        consumed: false,
      }))
      .sort((left, right) => left.availableAt - right.availableAt),
    short: swings.lows
      .map((swing) => ({
        ...swing,
        availableAt: swing.confirmedAt + swingIntervalSeconds,
        consumed: false,
      }))
      .sort((left, right) => left.availableAt - right.availableAt),
  };
  const trailingLevels = {
    long: swings.lows
      .map((swing) => ({
        level: swing.level,
        availableAt: swing.confirmedAt + swingIntervalSeconds,
      }))
      .sort((left, right) => left.availableAt - right.availableAt),
    short: swings.highs
      .map((swing) => ({
        level: swing.level,
        availableAt: swing.confirmedAt + swingIntervalSeconds,
      }))
      .sort((left, right) => left.availableAt - right.availableAt),
  };
  const activeLevels = { long: null, short: null };
  const nextLevelIndex = { long: 0, short: 0 };
  const retests = [];
  let ignoredLowVolumeBreakouts = 0;
  let previous15mClose;

  for (let index = 0; index < ordered15m.length; index += 1) {
    const candle = ordered15m[index];
    for (const side of ["long", "short"]) {
      while (
        nextLevelIndex[side] < levels[side].length &&
        levels[side][nextLevelIndex[side]].availableAt <= candle.time
      ) {
        activeLevels[side] = levels[side][nextLevelIndex[side]];
        activeLevels[side].breakout = null;
        nextLevelIndex[side] += 1;
      }

      const level = activeLevels[side];
      if (!level || candle.time < start || candle.time >= end) continue;

      if (level.breakout) {
        if (index > level.breakout.index + maxRetestCandles) {
          level.consumed = true;
          level.breakout = null;
          continue;
        }
        const closedBackThrough =
          side === "long"
            ? candle.close <= level.level
            : candle.close >= level.level;
        if (closedBackThrough) {
          level.consumed = true;
          level.breakout = null;
          continue;
        }
        const retestTouched =
          side === "long"
            ? candle.low <= level.level
            : candle.high >= level.level;
        if (retestTouched) {
          retests.push({
            side,
            level,
            candle,
            breakoutTime: level.breakout.time,
            breakoutVolume: level.breakout.volume,
            averagePriorVolume: level.breakout.averagePriorVolume,
            relativeBreakoutVolume: level.breakout.relativeVolume,
          });
          level.consumed = true;
          level.breakout = null;
        }
        continue;
      }

      if (level.consumed || previous15mClose === undefined) continue;
      const brokeStructure =
        side === "long"
          ? previous15mClose <= level.level && candle.close > level.level
          : previous15mClose >= level.level && candle.close < level.level;
      if (brokeStructure) {
        const priorCandles = ordered15m.slice(
          Math.max(0, index - volumeLookbackCandles),
          index,
        );
        const averagePriorVolume =
          priorCandles.length === volumeLookbackCandles
            ? priorCandles.reduce((total, prior) => total + prior.volume, 0) /
              volumeLookbackCandles
            : null;
        const relativeVolume =
          averagePriorVolume > 0 ? candle.volume / averagePriorVolume : null;
        if (
          minimumRelativeVolume > 0 &&
          (relativeVolume === null || relativeVolume < minimumRelativeVolume)
        ) {
          ignoredLowVolumeBreakouts += 1;
          continue;
        }
        level.breakout = {
          index,
          time: candle.time,
          volume: candle.volume,
          averagePriorVolume,
          relativeVolume,
        };
      }
    }
    previous15mClose = candle.close;
  }

  const entriesByTime = new Map();
  let ignoredUnconfirmedRetests = 0;
  let ignoredInvalidStops = 0;
  let minuteSearchIndex = 0;
  for (const retest of retests) {
    const retestCloseTime = retest.candle.time + swingIntervalSeconds;
    const confirmationCandle = swingCandleByTime.get(retestCloseTime);
    if (!confirmationCandle) {
      ignoredUnconfirmedRetests += 1;
      continue;
    }
    const confirmationStopTouched =
      retest.side === "long"
        ? confirmationCandle.low <= retest.candle.low
        : confirmationCandle.high >= retest.candle.high;
    const confirmed =
      retest.side === "long"
        ? confirmationCandle.close > retest.level.level
        : confirmationCandle.close < retest.level.level;
    if (confirmationStopTouched || !confirmed) {
      ignoredUnconfirmedRetests += 1;
      continue;
    }
    const entryTime = confirmationCandle.time + swingIntervalSeconds;
    if (entryTime >= end) {
      ignoredUnconfirmedRetests += 1;
      continue;
    }
    while (
      minuteSearchIndex < ordered1m.length &&
      ordered1m[minuteSearchIndex].time < entryTime
    ) {
      minuteSearchIndex += 1;
    }
    const entryCandle = ordered1m[minuteSearchIndex];
    if (!entryCandle || entryCandle.time !== entryTime || entryCandle.time >= end) {
      ignoredUnconfirmedRetests += 1;
      continue;
    }
    const entries = entriesByTime.get(entryCandle.time) ?? [];
    entries.push(retest);
    entriesByTime.set(entryCandle.time, entries);
  }

  const trades = [];
  const openTrades = [];
  const stopExcursionTrades = [];
  const nextTrailingIndex = { long: 0, short: 0 };
  let lastClose;
  for (const candle of ordered1m) {
    lastClose = candle.close;
    const newTrailingLevels = { long: [], short: [] };
    for (const side of ["long", "short"]) {
      while (
        nextTrailingIndex[side] < trailingLevels[side].length &&
        trailingLevels[side][nextTrailingIndex[side]].availableAt <= candle.time
      ) {
        newTrailingLevels[side].push(
          trailingLevels[side][nextTrailingIndex[side]],
        );
        nextTrailingIndex[side] += 1;
      }
    }

    for (let index = stopExcursionTrades.length - 1; index >= 0; index -= 1) {
      const trade = stopExcursionTrades[index];
      if (candle.time <= trade.entryTime) continue;
      if (candle.time < trade.stopActiveAt) {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
        continue;
      }
      trade.stopActive = true;
      if (trade.trailingStarted) {
        for (const swing of newTrailingLevels[trade.side]) {
          if (swing.availableAt <= trade.trailingStartedAt) continue;
          const tightensStop =
            trade.side === "long"
              ? swing.level > trade.currentStopPrice
              : swing.level < trade.currentStopPrice;
          if (tightensStop) {
            trade.currentStopPrice = swing.level;
            trade.currentStopReason = "structure_trail";
          }
        }
      }
      const stopTouched =
        trade.side === "long"
          ? candle.low <= trade.currentStopPrice
          : candle.high >= trade.currentStopPrice;
      if (stopTouched) {
        stopExcursionTrades.splice(index, 1);
      } else {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
      }
    }

    for (let index = openTrades.length - 1; index >= 0; index -= 1) {
      const trade = openTrades[index];
      if (candle.time <= trade.entryTime || candle.time < trade.stopActiveAt) continue;
      trade.stopActive = true;
      const stopTouched =
        trade.side === "long"
          ? candle.low <= trade.currentStopPrice
          : candle.high >= trade.currentStopPrice;
      if (stopTouched) {
        const exitReason =
          trade.currentStopReason === "structure_trail"
            ? "structure_trail"
            : trade.breakevenActivated
              ? "breakeven"
              : "stop";
        closeTrade(
          trade,
          "stop",
          stopExitPrice(trade, candle, slippagePoints),
          candle.time,
          feePercent,
        );
        trade.exitReason = exitReason;
        openTrades.splice(index, 1);
      } else {
        updateMaxFavorablePercent(trade, candle, slippagePoints);
        const risk = Math.abs(trade.entryPrice - trade.stopPrice);
        const reachedOneR =
          trade.side === "long"
            ? candle.high >= trade.entryPrice + risk
            : candle.low <= trade.entryPrice - risk;
        if (!trade.trailingStarted && reachedOneR) {
          trade.trailingStarted = true;
          trade.trailingStartedAt = candle.time;
        }
        if (breakevenAt1R && trade.trailingStarted && !trade.breakevenActivated) {
          trade.currentStopPrice = trade.entryPrice;
          trade.currentStopReason = "breakeven";
          trade.breakevenActivated = true;
          trade.breakevenTriggeredAt = candle.time;
        }
      }
    }

    for (const retest of entriesByTime.get(candle.time) ?? []) {
      const side = retest.side;
      const entryTriggerPrice = candle.open;
      const entryPrice = executionPrice(
        entryTriggerPrice,
        side === "long" ? "buy" : "sell",
        slippagePoints,
      );
      const stopPrice =
        side === "long" ? retest.candle.low : retest.candle.high;
      const stopIsProtective =
        side === "long" ? stopPrice < entryPrice : stopPrice > entryPrice;
      if (!stopIsProtective) {
        ignoredInvalidStops += 1;
        continue;
      }

      const risk = Math.abs(entryPrice - stopPrice);
      const trade = {
        strategy: `${side}_${swingIntervalMinutes}m${pivotLookback}_bos_retest_1m_trailing`,
        side,
        sweepLevel: retest.level.level,
        swingTime: retest.level.pivotTime,
        breakoutTime: retest.breakoutTime,
        breakoutVolume: retest.breakoutVolume,
        averagePriorVolume: retest.averagePriorVolume,
        relativeBreakoutVolume: retest.relativeBreakoutVolume,
        retestTime: retest.candle.time,
        entryTime: candle.time,
        entryTriggerPrice,
        entryPrice,
        stopPrice,
        currentStopPrice: stopPrice,
        currentStopReason: "initial_stop",
        stopActiveAt: candle.time + 60,
        stopActive: false,
        initialStopLossPercent: (risk / entryPrice) * 100,
        maxFavorablePercent: 0,
        breakevenActivated: false,
        trailingStarted: false,
        trailingStartedAt: null,
        status: "open",
      };
      trades.push(trade);
      updateMaxFavorablePercent(trade, candle, slippagePoints);
      stopExcursionTrades.push(trade);
      openTrades.push(trade);
    }
  }

  for (const trade of trades) {
    if (trade.status !== "open" || lastClose === undefined) continue;
    trade.markPrice = executionPrice(
      lastClose,
      closingAction(trade.side),
      slippagePoints,
    );
    trade.netProfitPerBtc = calculateNetProfitPerBtc(
      trade.side,
      trade.entryPrice,
      trade.markPrice,
      feePercent,
    );
    trade.unrealizedReturnPercent =
      ((trade.side === "long"
        ? trade.markPrice - trade.entryPrice
        : trade.entryPrice - trade.markPrice) /
        trade.entryPrice) *
      100;
  }

  const strategies = ["long", "short"].map((side) => {
    const sideTrades = trades.filter((trade) => trade.side === side);
    const closedTrades = sideTrades.filter((trade) => trade.status !== "open");
    return {
      strategy: `${side}_${swingIntervalMinutes}m${pivotLookback}_bos_retest_1m_trailing`,
      totalTrades: sideTrades.length,
      trailingExits: sideTrades.filter(
        (trade) => trade.exitReason === "structure_trail",
      ).length,
      stopHits: sideTrades.filter(
        (trade) => trade.exitReason === "stop",
      ).length,
      breakevenExits: sideTrades.filter(
        (trade) => trade.exitReason === "breakeven",
      ).length,
      openTrades: sideTrades.length - closedTrades.length,
      sumOfTradeReturnsPercent: closedTrades.reduce(
        (total, trade) => total + trade.returnPercent,
        0,
      ),
    };
  });
  trades.sort(
    (left, right) =>
      left.entryTime - right.entryTime ||
      left.strategy.localeCompare(right.strategy),
  );

  return {
    pivotLookback,
    swingIntervalMinutes,
    maxRetestCandles,
    exitModel: "structure_trailing",
    slippagePoints,
    feePercent,
    breakevenAt1R,
    volumeLookbackCandles,
    minimumRelativeVolume,
    ignoredLowVolumeBreakouts,
    ignoredUnconfirmedRetests,
    ignoredInvalidStops,
    strategies,
    trades,
  };
}
