/*
 * JavaScript adaptation of Smart Money Concepts [LuxAlgo],
 * CC BY-NC-SA 4.0: https://creativecommons.org/licenses/by-nc-sa/4.0/
 * © LuxAlgo
 *
 * This module provides data-only structure, order-block, equal-high/low,
 * and fair-value-gap analysis. It intentionally does not depend on
 * TradingView chart objects or browser APIs.
 */

export const BULLISH = 1;
export const BEARISH = -1;

export const STRUCTURE_BOS = "BOS";
export const STRUCTURE_CHOCH = "CHoCH";

function validateCandles(candles) {
  if (!Array.isArray(candles)) {
    throw new TypeError("Candles must be an array");
  }

  const ordered = candles.map((candle, index) => {
    if (
      !Number.isSafeInteger(candle?.time) ||
      ![candle.open, candle.high, candle.low, candle.close].every(
        value => typeof value === "number" && Number.isFinite(value)
      ) ||
      candle.low > candle.high
    ) {
      throw new TypeError(`Invalid OHLC candle at index ${index}`);
    }
    return candle;
  }).sort((left, right) => left.time - right.time);

  return ordered;
}

function isPivotHigh(candles, index, lookback) {
  for (let distance = 1; distance <= lookback; distance += 1) {
    if (
      candles[index].high < candles[index - distance].high ||
      candles[index].high <= candles[index + distance].high
    ) {
      return false;
    }
  }
  return true;
}

function isPivotLow(candles, index, lookback) {
  for (let distance = 1; distance <= lookback; distance += 1) {
    if (
      candles[index].low > candles[index - distance].low ||
      candles[index].low >= candles[index + distance].low
    ) {
    return false;
    }
  }
  return true;
}

export function findPivots(candles, lookback = 5) {
  const ordered = validateCandles(candles);
  if (!Number.isInteger(lookback) || lookback < 1) {
    throw new RangeError("lookback must be a positive integer");
  }

  const highs = [];
  const lows = [];
  for (let index = lookback; index + lookback < ordered.length; index += 1) {
    if (isPivotHigh(ordered, index, lookback)) {
      highs.push({
        index,
        time: ordered[index].time,
        level: ordered[index].high,
        confirmedIndex: index + lookback
      });
    }
    if (isPivotLow(ordered, index, lookback)) {
      lows.push({
        index,
        time: ordered[index].time,
        level: ordered[index].low,
        confirmedIndex: index + lookback
      });
    }
  }

  return { highs, lows };
}

export function findStructureEvents(candles, lookback = 5, internal = false) {
  const ordered = validateCandles(candles);
  if (!Number.isInteger(lookback) || lookback < 1) {
    throw new RangeError("lookback must be a positive integer");
  }

  const pivots = findPivots(ordered, lookback);
  let currentHigh = null;
  let currentLow = null;
  let trend = 0;
  let highCrossed = false;
  let lowCrossed = false;
  let nextHigh = 0;
  let nextLow = 0;
  const events = [];

  for (let index = 0; index < ordered.length; index += 1) {
    while (
      nextHigh < pivots.highs.length &&
      pivots.highs[nextHigh].confirmedIndex <= index
    ) {
      currentHigh = pivots.highs[nextHigh];
      highCrossed = false;
      nextHigh += 1;
    }
    while (
      nextLow < pivots.lows.length &&
      pivots.lows[nextLow].confirmedIndex <= index
    ) {
      currentLow = pivots.lows[nextLow];
      lowCrossed = false;
      nextLow += 1;
    }

    const candle = ordered[index];
    if (
      currentHigh &&
      !highCrossed &&
      candle.close > currentHigh.level
    ) {
      const type = trend === BEARISH ? STRUCTURE_CHOCH : STRUCTURE_BOS;
      trend = BULLISH;
      highCrossed = true;
      events.push({
        type,
        bias: BULLISH,
        side: "bullish",
        internal,
        time: candle.time,
        index,
        level: currentHigh.level,
        pivotTime: currentHigh.time
      });
    }
    if (
      currentLow &&
      !lowCrossed &&
      candle.close < currentLow.level
    ) {
      const type = trend === BULLISH ? STRUCTURE_CHOCH : STRUCTURE_BOS;
      trend = BEARISH;
      lowCrossed = true;
      events.push({
        type,
        bias: BEARISH,
        side: "bearish",
        internal,
        time: candle.time,
        index,
        level: currentLow.level,
        pivotTime: currentLow.time
      });
    }
  }

  return events;
}

export function findFairValueGaps(candles) {
  const ordered = validateCandles(candles);
  const gaps = [];

  for (let index = 2; index < ordered.length; index += 1) {
    const first = ordered[index - 2];
    const middle = ordered[index - 1];
    const third = ordered[index];

    if (third.low > first.high) {
      gaps.push({
        bias: BULLISH,
        side: "bullish",
        time: third.time,
        index,
        bottom: first.high,
        top: third.low,
        midpoint: (first.high + third.low) / 2
      });
    }
    if (third.high < first.low) {
      gaps.push({
        bias: BEARISH,
        side: "bearish",
        time: third.time,
        index,
        bottom: third.high,
        top: first.low,
        midpoint: (third.high + first.low) / 2
      });
    }
  }

  return gaps;
}

export function findEqualHighsLows(candles, length = 3, threshold = 0.1) {
  const ordered = validateCandles(candles);
  if (!Number.isInteger(length) || length < 1) {
    throw new RangeError("length must be a positive integer");
  }
  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new RangeError("threshold must be a non-negative finite number");
  }

  const results = [];
  for (let index = length; index < ordered.length; index += 1) {
    let trueRangeSum = 0;
    for (let rangeIndex = index - length; rangeIndex <= index; rangeIndex += 1) {
      const candle = ordered[rangeIndex];
      const previousClose = rangeIndex > 0
        ? ordered[rangeIndex - 1].close
        : candle.open;
      trueRangeSum += Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - previousClose),
        Math.abs(candle.low - previousClose)
      );
    }
    const atr = trueRangeSum / (length + 1);

    const limit = atr * threshold;
    const current = ordered[index];
    const previousHigh = ordered[index - length];
    const previousLow = ordered[index - length];

    if (Math.abs(current.high - previousHigh.high) <= limit) {
      results.push({
        side: "high",
        time: current.time,
        index,
        level: current.high,
        previousIndex: index - length,
        previousLevel: previousHigh.high
      });
    }
    if (Math.abs(current.low - previousLow.low) <= limit) {
      results.push({
        side: "low",
        time: current.time,
        index,
        level: current.low,
        previousIndex: index - length,
        previousLevel: previousLow.low
      });
    }
  }

  return results;
}

export function findOrderBlocks(candles, structureEvents) {
  const ordered = validateCandles(candles);
  const events = Array.isArray(structureEvents)
    ? structureEvents
    : findStructureEvents(ordered);
  const blocks = [];

  for (const event of events) {
    const pivotIndex = event.pivotTime
      ? ordered.findIndex(candle => candle.time === event.pivotTime)
      : event.pivotIndex ?? event.index - 1;
    const start = Math.max(0, pivotIndex >= 0 ? pivotIndex : event.index - 1);
    const end = event.index;
    if (start < 0 || end <= start) continue;

    if (event.bias === BULLISH) {
      let candleIndex = start;
      for (let index = start; index <= end; index += 1) {
        if (ordered[index].low < ordered[candleIndex].low) candleIndex = index;
      }
      const candle = ordered[candleIndex];
      blocks.push({
        bias: BULLISH,
        side: "bullish",
        time: candle.time,
        index: candleIndex,
        top: Math.max(candle.open, candle.close, candle.high),
        bottom: Math.min(candle.open, candle.close, candle.low),
        structureType: event.type,
        structureTime: event.time
      });
    } else {
      let candleIndex = start;
      for (let index = start; index <= end; index += 1) {
        if (ordered[index].high > ordered[candleIndex].high) candleIndex = index;
      }
      const candle = ordered[candleIndex];
      blocks.push({
        bias: BEARISH,
        side: "bearish",
        time: candle.time,
        index: candleIndex,
        top: Math.max(candle.open, candle.close, candle.high),
        bottom: Math.min(candle.open, candle.close, candle.low),
        structureType: event.type,
        structureTime: event.time
      });
    }
  }

  return blocks;
}

export function findSwingOrderBlocks(candles, pivotLookback = 5) {
  const ordered = validateCandles(candles);
  const structure = findStructureEvents(ordered, pivotLookback, false);
  return findOrderBlocks(ordered, structure);
}

export function findInternalOrderBlocks(candles, internalLookback = 2) {
  const ordered = validateCandles(candles);
  const structure = findStructureEvents(ordered, internalLookback, true);
  return findOrderBlocks(ordered, structure);
}

export function analyzeSmartMoneyConcepts(
  candles,
  { pivotLookback = 5, equalLength = 3, equalThreshold = 0.1 } = {}
) {
  const ordered = validateCandles(candles);
  const swingStructure = findStructureEvents(ordered, pivotLookback, false);
  const internalStructure = findStructureEvents(ordered, 2, true);
  const fairValueGaps = findFairValueGaps(ordered);
  const equalHighsLows = findEqualHighsLows(
    ordered,
    equalLength,
    equalThreshold
  );

  return {
    pivots: findPivots(ordered, pivotLookback),
    swingStructure,
    internalStructure,
    swingOrderBlocks: findSwingOrderBlocks(ordered, pivotLookback),
    internalOrderBlocks: findInternalOrderBlocks(ordered, 2),
    orderBlocks: findSwingOrderBlocks(ordered, pivotLookback),
    fairValueGaps,
    equalHighsLows
  };
}
