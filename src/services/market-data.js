import { findLiquiditySwings } from "../../liquidity-swings-indicator.js";
import { configuredEndpoint, jsonResponse } from "../lib/core.js";

export async function getCandles(env) {
  const end = Math.floor(Date.now() / 60_000) * 60;
  const start = end - 24 * 60 * 60;
  const candles = await fetchDeltaCandles(env, "1m", start, end);

  if (!candles) {
    return jsonResponse(
      { error: "Unable to load BTCUSD candle history from Delta Exchange" },
      502
    );
  }

  return jsonResponse({
    symbol: "BTCUSD",
    resolution: "1m",
    start,
    end,
    candles
  });
}

export async function getLiquiditySwings(url, env) {
  const resolution = url.searchParams.get("resolution") ?? "15m";
  const pivotLookback = Number(url.searchParams.get("pivot") ?? 14);
  const allowedResolutions = new Set(["1m", "3m", "5m", "15m"]);
  const allowedPivots = new Set([5, 7, 14]);

  if (!allowedResolutions.has(resolution) || !allowedPivots.has(pivotLookback)) {
    return jsonResponse(
      { error: "Use a resolution of 1m, 3m, 5m, or 15m and a pivot of 5, 7, or 14" },
      400
    );
  }

  const candleSeconds = Number.parseInt(resolution, 10) * 60;
  const end = Math.floor(Date.now() / (candleSeconds * 1000)) * candleSeconds;
  const start = end - 24 * 60 * 60;
  const sourceCandles = await fetchDeltaCandles(env, resolution, start, end);

  if (!sourceCandles) {
    return jsonResponse(
      { error: `Unable to load ${resolution} BTCUSD history from Delta Exchange` },
      502
    );
  }

  const candles = sourceCandles.map(candle => ({
    time: Number(candle.time),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume)
  }));
  const validCandles = candles.every(candle =>
    Number.isSafeInteger(candle.time) &&
    [candle.open, candle.high, candle.low, candle.close, candle.volume]
      .every(Number.isFinite)
  );

  if (!validCandles) {
    return jsonResponse(
      { error: "Delta Exchange returned invalid 15-minute BTCUSD candles" },
      502
    );
  }

  return jsonResponse({
    symbol: "BTCUSD",
    resolution,
    pivotLookback,
    candleCount: candles.length,
    ...findLiquiditySwings(candles, pivotLookback)
  });
}

export async function fetchDeltaCandles(env, resolution, start, end) {
  const params = new URLSearchParams({
    resolution,
    symbol: "BTCUSD",
    start: String(start),
    end: String(end)
  });
  const deltaRestUrl = configuredEndpoint(env, "DELTA_REST_API_URL", "https:");
  const response = await fetch(`${deltaRestUrl}/v2/history/candles?${params}`, {
    headers: {
      accept: "application/json",
      "user-agent": "btc-ltp-dashboard/1.0"
    }
  });

  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    return null;
  }

  const body = await response.json();

  if (!body.success || !Array.isArray(body.result)) {
    return null;
  }

  return body.result
    .filter(candle => Number(candle.time) >= start && Number(candle.time) < end)
    .sort((left, right) => Number(left.time) - Number(right.time));
}
