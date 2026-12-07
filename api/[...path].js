import { timingSafeEqual } from "node:crypto";
import { findLiquiditySwings } from "../liquidity-swings-indicator.js";

const DELTA_API = "https://api.india.delta.exchange";
const HISTORY_SECONDS = 24 * 60 * 60;
const SETUPS = [
  { key: "1m14", resolution: "1m", pivotLookback: 14 },
  { key: "15m14", resolution: "15m", pivotLookback: 14 }
];
let lastSuccessfulExecution = null;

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

function latestUnbrokenSwing(swings) {
  return swings.reduce((latest, swing) => {
    if (swing.status === "broken") return latest;
    return !latest || swing.pivotTime > latest.pivotTime ? swing : latest;
  }, null);
}

async function fetchDeltaCandles(resolution, start, end) {
  const params = new URLSearchParams({
    resolution,
    symbol: "BTCUSD",
    start: String(start),
    end: String(end)
  });
  const deltaResponse = await fetch(`${DELTA_API}/v2/history/candles?${params}`, {
    headers: {
      accept: "application/json",
      "user-agent": "btc-liquidity-swings/1.0"
    },
    signal: AbortSignal.timeout(10_000)
  });

  if (!deltaResponse.ok || !deltaResponse.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`Delta candle request returned an invalid response (${deltaResponse.status})`);
  }

  let body;
  try {
    body = await deltaResponse.json();
  } catch (error) {
    throw new Error("Delta candle response was not valid JSON", { cause: error });
  }
  if (!body || typeof body !== "object" || !body.success || !Array.isArray(body.result)) {
    throw new Error("Delta candle response did not contain candle data");
  }
  if (body.result.some(candle => !candle || typeof candle !== "object")) {
    throw new Error("Delta candle response contained an invalid candle");
  }

  const allCandles = body.result.map(parseCandle);
  if (allCandles.some(candle =>
    !Number.isSafeInteger(candle.time) ||
    ![candle.open, candle.high, candle.low, candle.close, candle.volume]
      .every(Number.isFinite) ||
    candle.low > candle.high ||
    candle.volume < 0
  )) {
    throw new Error("Delta candle response contained invalid OHLCV values");
  }

  return allCandles
    .filter(candle => candle.time >= start && candle.time < end)
    .sort((left, right) => left.time - right.time);
}

export default async function handler(request, response) {
  let pathname;
  try {
    pathname = new URL(
      request.url ?? "/",
      `https://${request.headers.host ?? "localhost"}`
    ).pathname;
  } catch {
    return respond(response, 400, { error: "Invalid request URL" });
  }
  if (pathname !== "/api/liquidity-swings" && pathname !== "/api/last-execution") {
    return respond(response, 404, { error: "Not found" });
  }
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
  if (pathname === "/api/last-execution") {
    return respond(response, 200, { lastSuccessfulExecution });
  }

  const results = await Promise.all(SETUPS.map(async setup => {
    const candleSeconds = Number.parseInt(setup.resolution, 10) * 60;
    const end = Math.floor(Date.now() / (candleSeconds * 1000)) * candleSeconds;
    const start = end - HISTORY_SECONDS;

    try {
      const candles = await fetchDeltaCandles(setup.resolution, start, end);
      const swings = findLiquiditySwings(candles, setup.pivotLookback);
      return {
        key: setup.key,
        value: {
          resolution: setup.resolution,
          pivotLookback: setup.pivotLookback,
          start,
          end,
          candleCount: candles.length,
          high: latestUnbrokenSwing(swings.highs),
          low: latestUnbrokenSwing(swings.lows)
        }
      };
    } catch (error) {
      console.error(`Unable to calculate ${setup.key} BTCUSD swings`, error);
      return { key: setup.key, error };
    }
  }));
  const failedSetup = results.find(result => result.error);
  if (failedSetup) {
    return respond(response, 502, {
      error: `Unable to calculate ${failedSetup.key} BTCUSD swing levels`
    });
  }

  lastSuccessfulExecution = new Date().toISOString();
  return respond(response, 200, {
    symbol: "BTCUSD",
    lastSuccessfulExecution,
    setups: Object.fromEntries(results.map(({ key, value }) => [key, value]))
  });
}
