import { findLiquiditySwings } from "../../liquidity-swings-indicator.js";

const LIQUIDITY_PIVOT_LOOKBACK = 14;
const INTERNAL_PIVOT_LOOKBACK = 2;
const STOP_BUFFER_POINTS = 10;

export function classifySmcStructureBias(candles) {
  const swings = findLiquiditySwings(
    candles,
    LIQUIDITY_PIVOT_LOOKBACK,
    candles.length
  );
  const highs = swings.highs.slice(-2);
  const lows = swings.lows.slice(-2);
  if (highs.length < 2 || lows.length < 2) return "neutral";

  const [previousHigh, latestHigh] = highs;
  const [previousLow, latestLow] = lows;
  if (latestHigh.level > previousHigh.level && latestLow.level > previousLow.level) {
    return "bullish";
  }
  if (latestHigh.level < previousHigh.level && latestLow.level < previousLow.level) {
    return "bearish";
  }
  return "neutral";
}

function findMarketStructureShift(candles, internalPivots, sweep, side, lastIndex) {
  const pivots = (side === "long" ? internalPivots.highs : internalPivots.lows)
    .filter(pivot =>
      pivot.pivotTime > sweep.time &&
      pivot.confirmedAt > sweep.time
    );
  let nextPivotIndex = 0;
  let latestPivot = null;

  for (let index = sweep.index + 1; index < lastIndex; index += 1) {
    while (
      nextPivotIndex < pivots.length &&
      pivots[nextPivotIndex].confirmedAt < candles[index].time
    ) {
      latestPivot = pivots[nextPivotIndex];
      nextPivotIndex += 1;
    }
    if (!latestPivot) continue;

    const breaksStructure = side === "long"
      ? candles[index].close > latestPivot.level
      : candles[index].close < latestPivot.level;
    if (breaksStructure) {
      return { index, level: latestPivot.level };
    }
  }
  return null;
}

function findFvgRetest(candles, mssIndex, side, lastIndex) {
  for (let firstIndex = mssIndex - 2; firstIndex + 2 < lastIndex; firstIndex += 1) {
    const first = candles[firstIndex];
    const middle = candles[firstIndex + 1];
    const third = candles[firstIndex + 2];
    const formedIndex = firstIndex + 2;
    if (formedIndex < mssIndex) continue;

    if (side === "long") {
      const bottom = first.high;
      const top = third.low;
      const midpoint = (bottom + top) / 2;
      if (
        bottom < top &&
        middle.close > middle.open &&
        candles[lastIndex].low <= midpoint &&
        candles[lastIndex].high >= midpoint &&
        candles[lastIndex].low > bottom
      ) {
        return { index: formedIndex, bottom, top, midpoint };
      }
    } else {
      const top = first.low;
      const bottom = third.high;
      const midpoint = (bottom + top) / 2;
      if (
        bottom < top &&
        middle.close < middle.open &&
        candles[lastIndex].high >= midpoint &&
        candles[lastIndex].low <= midpoint &&
        candles[lastIndex].high < top
      ) {
        return { index: formedIndex, bottom, top, midpoint };
      }
    }
  }
  return null;
}

function buildSignal(
  candles,
  liquiditySwings,
  internalPivots,
  bias,
  side,
  sweep,
  lastIndex
) {
  const mss = findMarketStructureShift(
    candles,
    internalPivots,
    sweep,
    side,
    lastIndex
  );
  if (!mss) return null;

  const fvg = findFvgRetest(candles, mss.index, side, lastIndex);
  if (!fvg) return null;

  const entryPrice = fvg.midpoint;
  const stopPrice = side === "long"
    ? sweep.extreme - STOP_BUFFER_POINTS
    : sweep.extreme + STOP_BUFFER_POINTS;
  const risk = side === "long"
    ? entryPrice - stopPrice
    : stopPrice - entryPrice;
  if (!Number.isFinite(risk) || risk <= 0) return null;

  const opposingSwings = side === "long"
    ? liquiditySwings.highs
      .filter(swing => swing.status !== "broken" && swing.level > entryPrice)
      .map(swing => swing.level)
    : liquiditySwings.lows
      .filter(swing => swing.status !== "broken" && swing.level < entryPrice)
      .map(swing => swing.level);
  const twoRTarget = side === "long"
    ? entryPrice + 2 * risk
    : entryPrice - 2 * risk;
  const nearestOpposingSwing = side === "long"
    ? Math.min(...opposingSwings)
    : Math.max(...opposingSwings);
  const targetPrice = opposingSwings.length === 0
    ? twoRTarget
    : side === "long"
      ? Math.min(twoRTarget, nearestOpposingSwing)
      : Math.max(twoRTarget, nearestOpposingSwing);
  if (
    !Number.isFinite(targetPrice) ||
    (side === "long" ? targetPrice <= entryPrice : targetPrice >= entryPrice)
  ) {
    return null;
  }

  const signalCandle = candles[lastIndex];
  const sweepCandle = candles[sweep.index];
  const mssCandle = candles[mss.index];
  const fvgCandle = candles[fvg.index];
  return {
    signalKey: `smc:15m-bias-1m:${side}:${fvgCandle.time}:${fvg.bottom}:${fvg.top}`,
    bias,
    side,
    signalTime: signalCandle.time,
    sweepTime: sweepCandle.time,
    sweepLevel: sweep.level,
    sweepExtreme: sweep.extreme,
    mssTime: mssCandle.time,
    mssLevel: mss.level,
    fvgTime: fvgCandle.time,
    fvgBottom: fvg.bottom,
    fvgTop: fvg.top,
    entryPrice,
    stopPrice,
    targetPrice
  };
}

export function findSmcRetestSignal(
  oneMinuteCandles,
  fifteenMinuteCandles,
  previouslySignaledFvgs = []
) {
  const bias = classifySmcStructureBias(fifteenMinuteCandles);
  if (bias === "neutral" || oneMinuteCandles.length < LIQUIDITY_PIVOT_LOOKBACK * 2 + 1) {
    return null;
  }

  const side = bias === "bullish" ? "long" : "short";
  const lastIndex = oneMinuteCandles.length - 1;
  const lastCandleTime = oneMinuteCandles[lastIndex].time;
  const liquiditySwings = findLiquiditySwings(
    oneMinuteCandles,
    LIQUIDITY_PIVOT_LOOKBACK,
    oneMinuteCandles.length
  );
  const internalPivots = findLiquiditySwings(
    oneMinuteCandles,
    INTERNAL_PIVOT_LOOKBACK,
    oneMinuteCandles.length
  );
  const sweptSwings = side === "long" ? liquiditySwings.lows : liquiditySwings.highs;
  const possibleSignals = [];

  for (const swing of sweptSwings) {
    if (swing.status === "broken" && swing.brokenAt <= lastCandleTime) continue;
    for (let index = 0; index < lastIndex; index += 1) {
      const candle = oneMinuteCandles[index];
      if (candle.time <= swing.confirmedAt) continue;
      const swept = side === "long"
        ? candle.low < swing.level && candle.close > swing.level
        : candle.high > swing.level && candle.close < swing.level;
      if (!swept) continue;

      const sweep = {
        index,
        time: candle.time,
        level: swing.level,
        extreme: side === "long" ? candle.low : candle.high
      };
      const signal = buildSignal(
        oneMinuteCandles,
        liquiditySwings,
        internalPivots,
        bias,
        side,
        sweep,
        lastIndex
      );
      if (
        signal &&
        !previouslySignaledFvgs.some(fvg =>
          fvg.side === signal.side &&
          fvg.fvgTime === signal.fvgTime &&
          fvg.fvgBottom === signal.fvgBottom &&
          fvg.fvgTop === signal.fvgTop
        )
      ) {
        possibleSignals.push(signal);
      }
    }
  }

  possibleSignals.sort((left, right) =>
    right.sweepTime - left.sweepTime || right.fvgTime - left.fvgTime
  );
  return possibleSignals[0] ?? null;
}
