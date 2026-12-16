import {
  BOS_MIN_RELATIVE_VOLUME,
  BOS_VOLUME_LOOKBACK_CANDLES,
  runLiquiditySwingBacktest,
  runLiquidityBosRetestBacktest,
  runLiquiditySweepReversalBacktest,
} from "./lib/backtest.js";
import { BACKTEST_HTML } from "./pages/backtest.js";
import { BOS_RETEST_HTML } from "./pages/bos-retest.js";
import { SWEEP_REVERSAL_HTML } from "./pages/sweep-reversal.js";

const DELTA_API = "https://api.india.delta.exchange";
const MAX_RANGE_SECONDS = 365 * 24 * 60 * 60;
const CANDLE_CHUNK_SIZE = 1900;
const CANDLE_INTERVALS = Object.freeze({ "1m": 60, "5m": 300, "15m": 900 });
const DEFAULT_PIVOT_LOOKBACK = 14;
const MAX_PIVOT_LOOKBACK = 50;
const DEFAULT_SWING_INTERVAL_MINUTES = 15;
const SUPPORTED_SWING_INTERVALS = new Set([5, 15]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json;charset=UTF-8",
      "cache-control": "no-store",
    },
  });
}

function normalizeCandles(candles, start, end, resolution) {
  const normalized = candles
    .filter((candle) => Number(candle.time) >= start && Number(candle.time) < end)
    .map((candle) => ({
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
      volume: Number(candle.volume),
    }))
    .sort((left, right) => left.time - right.time);

  for (let index = 0; index < normalized.length; index += 1) {
    const candle = normalized[index];
    if (
      !Number.isSafeInteger(candle.time) ||
      ![candle.open, candle.high, candle.low, candle.close, candle.volume].every(
        Number.isFinite,
      ) ||
      candle.low > candle.high ||
      candle.high < Math.max(candle.open, candle.close) ||
      candle.low > Math.min(candle.open, candle.close) ||
      candle.volume < 0
    ) {
      throw new Error(`Delta Exchange returned an invalid ${resolution} candle`);
    }
  }
  return normalized;
}

async function fetchDeltaCandles(resolution, start, end) {
  const interval = CANDLE_INTERVALS[resolution];
  const candles = [];

  for (
    let chunkStart = Math.floor(start / interval) * interval;
    chunkStart < end;
    chunkStart += CANDLE_CHUNK_SIZE * interval
  ) {
    const chunkEnd = Math.min(end, chunkStart + CANDLE_CHUNK_SIZE * interval);
    const params = new URLSearchParams({
      resolution,
      symbol: "BTCUSD",
      start: String(chunkStart),
      end: String(chunkEnd),
    });
    const response = await fetch(`${DELTA_API}/v2/history/candles?${params}`, {
      headers: {
        accept: "application/json",
        "user-agent": "btc-liquidity-backtest/1.0",
      },
    });

    if (!response.ok) {
      throw new Error(`Delta Exchange ${resolution} candle request failed (HTTP ${response.status})`);
    }
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error(`Delta Exchange returned a non-JSON ${resolution} candle response`);
    }

    const body = await response.json();
    if (!body?.success || !Array.isArray(body.result)) {
      throw new Error(`Delta Exchange returned invalid ${resolution} candle data`);
    }
    candles.push(...normalizeCandles(body.result, chunkStart, chunkEnd, resolution));
  }

  return candles;
}

async function getBacktest(url) {
  const start = Number(url.searchParams.get("start"));
  const requestedEnd = Number(url.searchParams.get("end"));
  const pivotLookback = Number(
    url.searchParams.get("pivot") ?? DEFAULT_PIVOT_LOOKBACK,
  );
  const swingIntervalMinutes = Number(
    url.searchParams.get("interval") ?? DEFAULT_SWING_INTERVAL_MINUTES,
  );
  const now = Math.floor(Date.now() / 60) * 60;

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start <= 0 ||
    requestedEnd <= start
  ) {
    return jsonResponse({ error: "Provide valid Unix-second start and end values." }, 400);
  }
  if (requestedEnd - start > MAX_RANGE_SECONDS) {
    return jsonResponse({ error: "The maximum backtest range is 365 days." }, 400);
  }
  if (
    !Number.isSafeInteger(pivotLookback) ||
    pivotLookback < 1 ||
    pivotLookback > MAX_PIVOT_LOOKBACK
  ) {
    return jsonResponse(
      { error: `Pivot length must be an integer from 1 to ${MAX_PIVOT_LOOKBACK}.` },
      400,
    );
  }
  if (!SUPPORTED_SWING_INTERVALS.has(swingIntervalMinutes)) {
    return jsonResponse({ error: "Swing interval must be 5 or 15 minutes." }, 400);
  }

  const end = Math.min(requestedEnd, now);
  if (start >= end) {
    return jsonResponse({ error: "The selected range does not include completed candles yet." }, 400);
  }

  try {
    const candleStart1m = Math.max(0, start - 60);
    const swingResolution = `${swingIntervalMinutes}m`;
    const swingIntervalSeconds = CANDLE_INTERVALS[swingResolution];
    const swingPivotContext =
      swingIntervalMinutes === 15
        ? Math.max(pivotLookback, 14)
        : pivotLookback;
    const pivotContextSeconds =
      24 * 60 * 60 + 2 * swingPivotContext * swingIntervalSeconds;
    const swingCandleStart = Math.max(0, start - pivotContextSeconds);
    const [candles1m, swingCandles, extra15mCandles] = await Promise.all([
      fetchDeltaCandles("1m", candleStart1m, end),
      fetchDeltaCandles(swingResolution, swingCandleStart, end),
      swingIntervalMinutes === 15
        ? Promise.resolve(null)
        : fetchDeltaCandles(
            "15m",
            Math.max(0, start - 24 * 60 * 60 - 28 * 15 * 60),
            end,
          ),
    ]);
    const candles15m = extra15mCandles ?? swingCandles;
    const backtestInput = {
      candles1m,
      swingCandles,
      start,
      end,
      swingIntervalMinutes,
      pivotLookback,
      targetPercent: 0.4,
    };
    const backtest = runLiquiditySwingBacktest(backtestInput);
    const breakevenVariant = runLiquiditySwingBacktest({
      ...backtestInput,
      breakevenAt1R: true,
    });
    const riskRewardInput = {
      candles1m,
      swingCandles: candles15m,
      stopCandles: candles15m,
      start,
      end,
      swingIntervalMinutes: 15,
      pivotLookback: 14,
      stopCandleIntervalMinutes: 15,
      riskRewardMultiple: 5,
    };
    const riskRewardStrategy = runLiquiditySwingBacktest(riskRewardInput);
    const riskRewardBreakevenVariant = runLiquiditySwingBacktest({
      ...riskRewardInput,
      breakevenAt1R: true,
    });
    const candleCounts = {
      oneMinute: candles1m.length,
      swingCandles: swingCandles.length,
      fifteenMinute: candles15m.length,
    };
    const riskRewardCandleCounts = {
      oneMinute: candles1m.length,
      swingCandles: candles15m.length,
      fifteenMinute: candles15m.length,
    };

    return jsonResponse({
      symbol: "BTCUSD",
      start,
      end,
      candleCounts,
      ...backtest,
      breakevenVariant: {
        ...breakevenVariant,
        candleCounts,
      },
      riskRewardStrategy: {
        ...riskRewardStrategy,
        candleCounts: riskRewardCandleCounts,
        breakevenVariant: {
          ...riskRewardBreakevenVariant,
          candleCounts: riskRewardCandleCounts,
        },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown backtest error";
    return jsonResponse({ error: `Unable to run backtest: ${message}` }, 502);
  }
}

async function getSweepReversalBacktest(url) {
  const start = Number(url.searchParams.get("start"));
  const requestedEnd = Number(url.searchParams.get("end"));
  const now = Math.floor(Date.now() / 60) * 60;

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start <= 0 ||
    requestedEnd <= start
  ) {
    return jsonResponse({ error: "Provide valid Unix-second start and end values." }, 400);
  }
  if (requestedEnd - start > MAX_RANGE_SECONDS) {
    return jsonResponse({ error: "The maximum backtest range is 365 days." }, 400);
  }

  const end = Math.min(requestedEnd, now);
  if (start >= end) {
    return jsonResponse({ error: "The selected range does not include completed candles yet." }, 400);
  }

  try {
    const candleStart1m = Math.max(0, start - 60);
    const candleStart15m = Math.max(0, start - 24 * 60 * 60 - 28 * 15 * 60);
    const [candles1m, swingCandles] = await Promise.all([
      fetchDeltaCandles("1m", candleStart1m, end),
      fetchDeltaCandles("15m", candleStart15m, end),
    ]);
    const input = {
      candles1m,
      swingCandles,
      start,
      end,
      pivotLookback: 14,
      targetRiskMultiple: 2,
    };
    const baseline = runLiquiditySweepReversalBacktest(input);
    const breakevenVariant = runLiquiditySweepReversalBacktest({
      ...input,
      breakevenAt1R: true,
    });
    const candleCounts = {
      oneMinute: candles1m.length,
      fifteenMinute: swingCandles.length,
    };

    return jsonResponse({
      symbol: "BTCUSD",
      start,
      end,
      candleCounts,
      ...baseline,
      breakevenVariant: {
        ...breakevenVariant,
        candleCounts,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown backtest error";
    return jsonResponse({ error: `Unable to run sweep-reversal backtest: ${message}` }, 502);
  }
}

async function getBosRetestBacktest(url) {
  const start = Number(url.searchParams.get("start"));
  const requestedEnd = Number(url.searchParams.get("end"));
  const now = Math.floor(Date.now() / 60) * 60;

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start <= 0 ||
    requestedEnd <= start
  ) {
    return jsonResponse({ error: "Provide valid Unix-second start and end values." }, 400);
  }
  if (requestedEnd - start > MAX_RANGE_SECONDS) {
    return jsonResponse({ error: "The maximum backtest range is 365 days." }, 400);
  }

  const end = Math.min(requestedEnd, now);
  if (start >= end) {
    return jsonResponse({ error: "The selected range does not include completed candles yet." }, 400);
  }

  try {
    const candleStart1m = Math.max(0, start - 60);
    const swingIntervalMinutes = 5;
    const swingResolution = `${swingIntervalMinutes}m`;
    const candleStartSwing =
      Math.max(0, start - 24 * 60 * 60 - 28 * swingIntervalMinutes * 60);
    const [candles1m, swingCandles] = await Promise.all([
      fetchDeltaCandles("1m", candleStart1m, end),
      fetchDeltaCandles(swingResolution, candleStartSwing, end),
    ]);
    const input = {
      candles1m,
      swingCandles,
      start,
      end,
      swingIntervalMinutes,
      pivotLookback: 14,
      maxRetestCandles: 20,
    };
    const baseline = runLiquidityBosRetestBacktest(input);
    const breakevenVariant = runLiquidityBosRetestBacktest({
      ...input,
      breakevenAt1R: true,
    });
    const volumeInput = {
      ...input,
      volumeLookbackCandles: BOS_VOLUME_LOOKBACK_CANDLES,
      minimumRelativeVolume: BOS_MIN_RELATIVE_VOLUME,
    };
    const volumeVariant = runLiquidityBosRetestBacktest(volumeInput);
    const volumeBreakevenVariant = runLiquidityBosRetestBacktest({
      ...volumeInput,
      breakevenAt1R: true,
    });
    const candleCounts = {
      oneMinute: candles1m.length,
      swingCandles: swingCandles.length,
    };

    return jsonResponse({
      symbol: "BTCUSD",
      start,
      end,
      candleCounts,
      ...baseline,
      volumeFilter: {
        lookbackCandles: BOS_VOLUME_LOOKBACK_CANDLES,
        minimumRelativeVolume: BOS_MIN_RELATIVE_VOLUME,
      },
      volumeVariant: {
        ...volumeVariant,
        candleCounts,
        breakevenVariant: {
          ...volumeBreakevenVariant,
          candleCounts,
        },
      },
      breakevenVariant: {
        ...breakevenVariant,
        candleCounts,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown backtest error";
    return jsonResponse({ error: `Unable to run BOS-retest backtest: ${message}` }, 502);
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/api/bos-retest") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed." }, 405);
      }
      return getBosRetestBacktest(url);
    }
    if (url.pathname === "/api/sweep-reversal") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed." }, 405);
      }
      return getSweepReversalBacktest(url);
    }
    if (url.pathname === "/api/backtest") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed." }, 405);
      }
      return getBacktest(url);
    }
    if (url.pathname === "/" && request.method === "GET") {
      return new Response(BACKTEST_HTML, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "cache-control": "no-store",
        },
      });
    }
    if (url.pathname === "/bos-retest" && request.method === "GET") {
      return new Response(BOS_RETEST_HTML, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "cache-control": "no-store",
        },
      });
    }
    if (url.pathname === "/sweep-reversal" && request.method === "GET") {
      return new Response(SWEEP_REVERSAL_HTML, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "cache-control": "no-store",
        },
      });
    }
    return jsonResponse({ error: "Not found." }, 404);
  },
};
