import { timingSafeEqual } from "node:crypto";
import { findLiquiditySwings } from "../liquidity-swings-indicator.js";

const DELTA_API = "https://api.india.delta.exchange";
const ALLOWED_RESOLUTIONS = new Set(["1m", "3m", "5m", "15m"]);
const ALLOWED_PIVOTS = new Set([5, 7, 14]);
const HISTORY_SECONDS = 24 * 60 * 60;

function respond(response, status, body) {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  response.end(JSON.stringify(body));
}

function hasValidBearerToken(request, expectedToken) {
  const authorization = request.headers.authorization;
  const token = typeof authorization === "string"
    ? /^Bearer\s+(\S+)$/i.exec(authorization)?.[1] ?? ""
    : "";
  const supplied = Buffer.from(token);
  const expected = Buffer.from(expectedToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function parseCandle(candle) {
  return {
    time: Number(candle.time),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume)
  };
}

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("allow", "GET");
    return respond(response, 405, { error: "Method not allowed" });
  }

  const expectedToken = process.env.CRON_SECRET?.trim();
  if (!expectedToken) {
    return respond(response, 503, { error: "CRON_SECRET is not configured" });
  }
  if (!hasValidBearerToken(request, expectedToken)) {
    return respond(response, 401, { error: "Unauthorized" });
  }

  let url;
  try {
    url = new URL(request.url ?? "/", `https://${request.headers.host ?? "localhost"}`);
  } catch {
    return respond(response, 400, { error: "Invalid request URL" });
  }

  const resolution = url.searchParams.get("resolution") ?? "15m";
  const pivotLookback = Number(url.searchParams.get("pivot") ?? 14);
  if (!ALLOWED_RESOLUTIONS.has(resolution) || !ALLOWED_PIVOTS.has(pivotLookback)) {
    return respond(response, 400, {
      error: "Use a resolution of 1m, 3m, 5m, or 15m and a pivot of 5, 7, or 14"
    });
  }

  const candleSeconds = Number.parseInt(resolution, 10) * 60;
  const end = Math.floor(Date.now() / (candleSeconds * 1000)) * candleSeconds;
  const start = end - HISTORY_SECONDS;
  const params = new URLSearchParams({
    resolution,
    symbol: "BTCUSD",
    start: String(start),
    end: String(end)
  });

  let deltaResponse;
  try {
    deltaResponse = await fetch(`${DELTA_API}/v2/history/candles?${params}`, {
      headers: {
        accept: "application/json",
        "user-agent": "btc-liquidity-swings/1.0"
      },
      signal: AbortSignal.timeout(10_000)
    });
  } catch (error) {
    console.error("Delta candle request failed", error);
    return respond(response, 502, { error: "Unable to load BTCUSD candle history from Delta Exchange" });
  }

  if (!deltaResponse.ok || !deltaResponse.headers.get("content-type")?.includes("application/json")) {
    console.error("Delta candle request returned an invalid response", deltaResponse.status);
    return respond(response, 502, { error: "Unable to load BTCUSD candle history from Delta Exchange" });
  }

  let body;
  try {
    body = await deltaResponse.json();
  } catch (error) {
    console.error("Delta candle response was not valid JSON", error);
    return respond(response, 502, { error: "Delta Exchange returned an invalid candle response" });
  }
  if (!body || typeof body !== "object" || !body.success || !Array.isArray(body.result)) {
    console.error("Delta candle response did not contain candle data");
    return respond(response, 502, { error: "Delta Exchange returned an invalid candle response" });
  }

  if (body.result.some(candle => !candle || typeof candle !== "object")) {
    console.error("Delta candle response contained an invalid candle");
    return respond(response, 502, { error: "Delta Exchange returned invalid BTCUSD candle data" });
  }

  const allCandles = body.result.map(parseCandle);
  if (allCandles.some(candle =>
    !Number.isSafeInteger(candle.time) ||
    ![candle.open, candle.high, candle.low, candle.close, candle.volume]
      .every(Number.isFinite) ||
    candle.low > candle.high ||
    candle.volume < 0
  )) {
    console.error("Delta candle response contained invalid OHLCV values");
    return respond(response, 502, { error: "Delta Exchange returned invalid BTCUSD candle data" });
  }

  const candles = allCandles
    .filter(candle => candle.time >= start && candle.time < end)
    .sort((left, right) => left.time - right.time);
  let swings;
  try {
    swings = findLiquiditySwings(candles, pivotLookback);
  } catch (error) {
    console.error("Delta returned invalid BTCUSD candles", error);
    return respond(response, 502, { error: "Delta Exchange returned invalid BTCUSD candle data" });
  }

  return respond(response, 200, {
    symbol: "BTCUSD",
    resolution,
    pivotLookback,
    start,
    end,
    candleCount: candles.length,
    candles,
    ...swings
  });
}
