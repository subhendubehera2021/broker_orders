import { findLiquiditySwings } from "../../liquidity-swings-indicator.js";

const DELTA_PRODUCT_ID = 27;
const DELTA_STOP_LIMIT_BUFFER_POINTS = 10;
const MIN_INITIAL_STOP_LOSS_PERCENT = 0.05;
const CROSSED_STOP_REBASE_BUFFER_PERCENT = 0.02;
const PAPER_CONFIG = Object.freeze({
  positionSizeBtc: 0.118,
  contractSizeBtc: 0.001,
  leverage: 200
});
const PAPER_STRATEGIES = Object.freeze([
  Object.freeze({
    resolution: "15m",
    pivotLookback: 14,
    refreshIntervalMs: 15 * 60_000,
    breakEvenAtPercent: 0.5,
    trailingStartAtPercent: 0.9,
    trailingDistancePercent: 0.5
  }),
  Object.freeze({
    resolution: "1m",
    pivotLookback: 14,
    refreshIntervalMs: 60_000,
    breakEvenAtPercent: null,
    trailingStartAtPercent: 0.2,
    trailingDistancePercent: 0.2,
    candleBreakevenAtPercent: 0.15,
    candleBreakevenToPercent: 0.05,
    candleTrailingStartAtPercent: 0.4,
    candleProfitLockAtPercent: 1,
    candleProfitLockToPercent: 0.85,
    maxInitialStopLossPercent: 0.1
  })
]);
const LEGACY_PAPER_STRATEGIES = Object.freeze([
  Object.freeze({
    ...PAPER_STRATEGIES[1],
    pivotLookback: 7,
    candleBreakevenAtPercent: undefined,
    candleBreakevenToPercent: undefined,
    candleTrailingStartAtPercent: undefined,
    candleProfitLockAtPercent: undefined,
    candleProfitLockToPercent: undefined,
    maxInitialStopLossPercent: undefined
  })
]);
const DEFAULT_PAPER_STRATEGY = PAPER_STRATEGIES[0];
const PAPER_ALARM_MS = 30_000;
const RUNTIME_SNAPSHOT_INTERVAL_MS = 30_000;
const POSITION_SNAPSHOT_INTERVAL_MS = 60_000;
const ADMIN_SESSION_COOKIE = "broker_admin_session";
const ADMIN_SESSION_TTL_MS = 60 * 60 * 1000;
const ADMIN_TABLES = Object.freeze({
  exchange_order_attempts: Object.freeze({
    primaryKey: "id",
    keyType: "string",
    label: "Order attempts",
    orderBy: "created_at",
    deletable: false
  }),
  smc_test_signals: Object.freeze({
    primaryKey: "id",
    keyType: "number",
    label: "SMC test signals",
    orderBy: "created_at"
  })
});
const ADMIN_API_PATHS = new Set([
  "/api/admin/tables",
  "/api/admin/table",
  "/api/admin/row"
]);

function paperStrategyKey(strategy) {
  return `${strategy.resolution}_${strategy.pivotLookback}`;
}

function findPaperStrategy(resolution, pivotLookback) {
  return PAPER_STRATEGIES.find(strategy =>
    strategy.resolution === resolution && strategy.pivotLookback === pivotLookback
  ) ?? LEGACY_PAPER_STRATEGIES.find(strategy =>
    strategy.resolution === resolution && strategy.pivotLookback === pivotLookback
  );
}

function configuredEndpoint(env, name, protocol) {
  const value = env?.[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not configured`);
  }
  const url = new URL(value);
  if (url.protocol !== protocol || url.username || url.password) {
    throw new Error(`${name} must be a ${protocol} URL without embedded credentials`);
  }
  return url.toString().replace(/\/+$/, "");
}

function paperTradeRemark(side, strategy = DEFAULT_PAPER_STRATEGY) {
  const minutes = Number.parseInt(strategy.resolution, 10);
  return `${side}_${minutes}_${strategy.pivotLookback}`;
}

function latestUnbrokenSwing(swings) {
  return swings.reduce((latest, swing) => {
    if (swing.status === "broken") return latest;
    return !latest || swing.pivotTime > latest.pivotTime ? swing : latest;
  }, null);
}

function constantTimeStringEquals(leftText, rightText) {
  const encoder = new TextEncoder();
  const supplied = encoder.encode(leftText);
  const expected = encoder.encode(rightText);
  let difference = supplied.length ^ expected.length;
  for (let index = 0; index < Math.max(supplied.length, expected.length); index += 1) {
    difference |= (supplied[index] ?? 0) ^ (expected[index] ?? 0);
  }
  return difference === 0;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function base64UrlToBytes(value) {
  try {
    const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    return null;
  }
}

async function signAdminSession(token, expiresAt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`admin-session:${expiresAt}`)
  );
  return new Uint8Array(signature);
}

async function adminSessionMatches(request, expectedToken) {
  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .map(part => part.trim())
    .find(part => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
  if (!cookie) return false;

  const [expiresText, signatureText, ...extra] = cookie
    .slice(ADMIN_SESSION_COOKIE.length + 1)
    .split(".");
  const expiresAt = Number(expiresText);
  const now = Date.now();
  if (
    extra.length ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + ADMIN_SESSION_TTL_MS + 60_000
  ) {
    return false;
  }
  const supplied = base64UrlToBytes(signatureText);
  if (!supplied) return false;
  const expected = await signAdminSession(expectedToken, expiresAt);
  let difference = supplied.length ^ expected.length;
  for (let index = 0; index < Math.max(supplied.length, expected.length); index += 1) {
    difference |= (supplied[index] ?? 0) ^ (expected[index] ?? 0);
  }
  return difference === 0;
}

export function configuredOrderSize(env) {
  const value = env?.DELTA_ORDER_SIZE;
  if (
    typeof value !== "string" ||
    !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  ) {
    return null;
  }
  return Number(value);
}

export function validateDeltaOrder(body, env) {
  const allowedFields = new Set([
    "product_id",
    "client_order_id",
    "size",
    "side",
    "order_type",
    "stop_order_type",
    "stop_price",
    "limit_price",
    "stop_trigger_method",
    "time_in_force",
    "reduce_only"
  ]);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Expected an order object" };
  }
  if (Object.keys(body).some(key => !allowedFields.has(key))) {
    return { error: "Order contains unsupported fields" };
  }
  if (
    typeof body.client_order_id !== "string" ||
    body.client_order_id.length === 0 ||
    body.client_order_id.length > 64
  ) {
    return { error: "client_order_id is required and must be at most 64 characters" };
  }
  if (body.product_id !== DELTA_PRODUCT_ID) {
    return { error: "Only the BTCUSD production product (id 27) is supported" };
  }
  const orderSize = configuredOrderSize(env);
  if (orderSize === null) {
    return { error: "DELTA_ORDER_SIZE must be configured as a positive integer" };
  }
  if (body.size !== undefined && body.size !== orderSize) {
    return { error: `Order size is configured by DELTA_ORDER_SIZE (${orderSize})` };
  }
  if (body.side !== "buy" && body.side !== "sell") {
    return { error: "Side must be buy or sell" };
  }
  if (body.order_type !== "limit_order" || body.stop_order_type !== "stop_loss_order") {
    return { error: "Only limit orders with stop_loss_order are supported" };
  }
  for (const field of ["stop_price", "limit_price"]) {
    if (
      typeof body[field] !== "string" ||
      !/^\d+(?:\.\d+)?$/.test(body[field]) ||
      !Number.isFinite(Number(body[field])) ||
      Number(body[field]) <= 0
    ) {
      return { error: `${field} must be a positive decimal string` };
    }
  }
  if (body.stop_trigger_method !== "last_traded_price") {
    return { error: "Only last_traded_price stop triggers are supported" };
  }
  if (body.time_in_force !== "gtc") {
    return { error: "Only gtc time_in_force is supported" };
  }
  if (typeof body.reduce_only !== "boolean") {
    return { error: "reduce_only must be a boolean" };
  }
  return {
    order: {
      product_id: body.product_id,
      client_order_id: body.client_order_id,
      size: orderSize,
      side: body.side,
      order_type: body.order_type,
      stop_order_type: body.stop_order_type,
      stop_price: body.stop_price,
      limit_price: body.limit_price,
      stop_trigger_method: body.stop_trigger_method,
      time_in_force: body.time_in_force,
      reduce_only: body.reduce_only
    }
  };
}

export function createSwingEntryOrderPayload({
  resolution,
  pivotLookback,
  swingSide,
  pivotTime,
  level,
  size
}) {
  if (
    !["1m", "15m"].includes(resolution) ||
    !Number.isSafeInteger(pivotLookback) ||
    pivotLookback < 1 ||
    !["high", "low"].includes(swingSide) ||
    !Number.isSafeInteger(pivotTime) ||
    pivotTime <= 0 ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    !Number.isFinite(level) ||
    level <= 0
  ) {
    throw new RangeError("Liquidity-swing order details are invalid");
  }
  const side = swingSide === "high" ? "buy" : "sell";
  const suffix = pivotTime * 2 + (swingSide === "low" ? 1 : 0);
  if (!Number.isSafeInteger(suffix)) {
    throw new RangeError("Liquidity-swing client order ID is invalid");
  }
  const limitPrice = level + (
    side === "buy"
      ? DELTA_STOP_LIMIT_BUFFER_POINTS
      : -DELTA_STOP_LIMIT_BUFFER_POINTS
  );
  if (limitPrice <= 0) {
    throw new RangeError("Liquidity-swing limit price must be positive");
  }
  return {
    product_id: DELTA_PRODUCT_ID,
    size,
    side,
    order_type: "limit_order",
    stop_order_type: "stop_loss_order",
    stop_price: String(level),
    limit_price: String(limitPrice),
    stop_trigger_method: "last_traded_price",
    time_in_force: "gtc",
    reduce_only: false,
    client_order_id: `${resolution}${pivotLookback}_${suffix}`
  };
}

export function calculateInitialExchangeStopPrice(
  entryPrice,
  candle,
  isLong,
  maxInitialStopLossPercent
) {
  if (!candle) {
    return isLong
      ? entryPrice * (1 - MIN_INITIAL_STOP_LOSS_PERCENT / 100)
      : entryPrice * (1 + MIN_INITIAL_STOP_LOSS_PERCENT / 100);
  }

  const candleExtreme = isLong ? candle.low : candle.high;
  let stopPrice = candleExtreme;
  if (maxInitialStopLossPercent !== undefined) {
    const maxLossStop = isLong
      ? entryPrice * (1 - maxInitialStopLossPercent / 100)
      : entryPrice * (1 + maxInitialStopLossPercent / 100);
    const protectiveExtreme = isLong
      ? candleExtreme < entryPrice
      : candleExtreme > entryPrice;
    stopPrice = protectiveExtreme
      ? isLong
        ? Math.max(candleExtreme, maxLossStop)
        : Math.min(candleExtreme, maxLossStop)
      : maxLossStop;
  }

  const minimumDistanceStop = isLong
    ? entryPrice * (1 - MIN_INITIAL_STOP_LOSS_PERCENT / 100)
    : entryPrice * (1 + MIN_INITIAL_STOP_LOSS_PERCENT / 100);
  return isLong
    ? Math.min(stopPrice, minimumDistanceStop)
    : Math.max(stopPrice, minimumDistanceStop);
}

export function calculateExchangeStopUpdatePrice(
  desiredStopPrice,
  activeStopPrice,
  currentPrice,
  isLong
) {
  if (
    !Number.isFinite(desiredStopPrice) ||
    !Number.isFinite(currentPrice) ||
    currentPrice <= 0
  ) {
    return null;
  }

  const crossed = isLong
    ? currentPrice <= desiredStopPrice
    : currentPrice >= desiredStopPrice;
  if (!crossed) {
    return { stopPrice: desiredStopPrice, rebased: false };
  }

  const rebasedStopPrice = currentPrice * (
    isLong
      ? 1 - CROSSED_STOP_REBASE_BUFFER_PERCENT / 100
      : 1 + CROSSED_STOP_REBASE_BUFFER_PERCENT / 100
  );
  const stillTighter = !Number.isFinite(activeStopPrice) || (
    isLong
      ? rebasedStopPrice > activeStopPrice + 1e-9
      : rebasedStopPrice < activeStopPrice - 1e-9
  );
  if (!stillTighter) return null;

  return { stopPrice: rebasedStopPrice, rebased: true };
}

export function createProtectiveStopUpdatePayload(position) {
  const isLong = position.trade_side === "long";
  if (
    !Number.isSafeInteger(position.stop_order_id) ||
    position.stop_order_id < 1 ||
    !Number.isSafeInteger(position.size) ||
    position.size < 1 ||
    (!isLong && position.trade_side !== "short")
  ) {
    throw new RangeError("Protective-stop update details are invalid");
  }
  const { stop_price, limit_price } = protectiveStopPrices(
    position.desired_stop_price,
    isLong ? "sell" : "buy"
  );
  return {
    id: position.stop_order_id,
    product_id: DELTA_PRODUCT_ID,
    limit_price,
    stop_price,
    size: position.size
  };
}

export function createInitialProtectiveStopPayload({
  size,
  side,
  stopPrice,
  clientOrderId
}) {
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    typeof clientOrderId !== "string" ||
    clientOrderId.length === 0 ||
    clientOrderId.length > 64
  ) {
    throw new RangeError("Initial protective-stop details are invalid");
  }
  const prices = protectiveStopPrices(stopPrice, side);
  return {
    product_id: DELTA_PRODUCT_ID,
    size,
    side,
    order_type: "limit_order",
    stop_order_type: "stop_loss_order",
    ...prices,
    stop_trigger_method: "last_traded_price",
    time_in_force: "gtc",
    reduce_only: true,
    client_order_id: clientOrderId
  };
}

function protectiveStopPrices(stopPriceValue, side) {
  const stopPrice = Number(stopPriceValue);
  if (
    !Number.isFinite(stopPrice) ||
    stopPrice <= 0 ||
    (side !== "buy" && side !== "sell")
  ) {
    throw new RangeError("Protective-stop prices are invalid");
  }
  const limitPrice = stopPrice + (
    side === "buy"
      ? DELTA_STOP_LIMIT_BUFFER_POINTS
      : -DELTA_STOP_LIMIT_BUFFER_POINTS
  );
  if (limitPrice <= 0) {
    throw new RangeError("Protective-stop limit price must be positive");
  }
  return {
    stop_price: String(stopPrice),
    limit_price: String(limitPrice)
  };
}

export function shouldAttemptNewExchangeStopTarget(position, desiredStopPrice) {
  if (!position.last_stop_error) return true;
  return !Number.isFinite(position.desired_stop_price) ||
    Math.abs(desiredStopPrice - position.desired_stop_price) > 1e-9;
}

export function applyCandleProfitLock(
  stopPrice,
  entryPrice,
  favorableMovePercent,
  isLong,
  lockAtPercent,
  lockToPercent
) {
  if (
    !Number.isFinite(stopPrice) ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(favorableMovePercent) ||
    !Number.isFinite(lockAtPercent) ||
    !Number.isFinite(lockToPercent) ||
    favorableMovePercent + 1e-9 < lockAtPercent
  ) {
    return stopPrice;
  }

  const lockStopPrice = entryPrice * (
    1 + (isLong ? 1 : -1) * lockToPercent / 100
  );
  return isLong
    ? Math.max(stopPrice, lockStopPrice)
    : Math.min(stopPrice, lockStopPrice);
}

function exchangeOrderResponse(value, status, attemptId, logStatus) {
  return jsonResponse(value, status, {
    "x-order-attempt-id": attemptId,
    "x-order-log-status": logStatus
  });
}

function adminSessionCookie(value, request, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${ADMIN_SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

export function firstNumber(...values) {
  for (const value of values) {
    const number = numberOrNull(value);
    if (number !== null) return number;
  }
  return null;
}

export function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function toIsoTimestamp(value) {
  const timestamp = numberOrNull(value);
  return timestamp === null ? null : new Date(timestamp / 1000).toISOString();
}

export function jsonResponse(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store",
      ...extraHeaders
    }
  });
}


export {
  DELTA_PRODUCT_ID,
  MIN_INITIAL_STOP_LOSS_PERCENT,
  CROSSED_STOP_REBASE_BUFFER_PERCENT,
  PAPER_CONFIG,
  PAPER_STRATEGIES,
  LEGACY_PAPER_STRATEGIES,
  DEFAULT_PAPER_STRATEGY,
  PAPER_ALARM_MS,
  RUNTIME_SNAPSHOT_INTERVAL_MS,
  POSITION_SNAPSHOT_INTERVAL_MS,
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_MS,
  ADMIN_TABLES,
  ADMIN_API_PATHS,
  paperStrategyKey,
  findPaperStrategy,
  configuredEndpoint,
  paperTradeRemark,
  latestUnbrokenSwing,
  constantTimeStringEquals,
  bytesToBase64Url,
  base64UrlToBytes,
  signAdminSession,
  adminSessionMatches,
  exchangeOrderResponse,
  adminSessionCookie
};
export { findLiquiditySwings };
