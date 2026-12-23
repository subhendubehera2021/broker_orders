export const KOTAK_ORDER_URL = "https://trade.brinto.in/api/bharati/kotak-neo/options/nifty/order";

export function isVipChannelOrderEnabled(env) {
  return env.KOTAK_VIP_CHANNEL_ORDERS_ENABLED?.trim().toLowerCase() === "true";
}

export function isLemonnOrderEnabled(env) {
  return env.KOTAK_LEMONN_ORDERS_ENABLED?.trim().toLowerCase() === "true";
}

export function createKotakOrderTag(signal) {
  const entryPrice = signal.entryPrice ?? signal.entryHigh;
  if (signal.index !== "NIFTY"
    || !Number.isSafeInteger(signal.strike)
    || signal.strike <= 0
    || !Number.isFinite(entryPrice)
    || entryPrice <= 0) {
    throw new Error("Cannot create an order tag without a valid NIFTY strike and entry price.");
  }

  const priceTag = String(entryPrice).replace(".", "");
  return `nifty${signal.strike}${priceTag}`;
}

export function buildKotakOrder(signal, env, tag) {
  if (signal.side !== "BUY" || signal.index !== "NIFTY") {
    throw new Error("Only BUY NIFTY signals are eligible for automatic orders.");
  }
  const entryPrice = signal.entryPrice ?? signal.entryHigh;
  if (!["CE", "PE"].includes(signal.option)
    || !Number.isSafeInteger(signal.strike)
    || signal.strike <= 0
    || !Number.isFinite(entryPrice)
    || entryPrice <= 0) {
    throw new Error("Signal is missing a valid option, strike, or entry price.");
  }
  if (typeof tag !== "string" || !tag) {
    throw new Error("An idempotency tag is required for every order.");
  }

  const symbolPrefix = env.KOTAK_NIFTY_SYMBOL_PREFIX?.trim();
  if (!symbolPrefix || !/^NIFTY[A-Z0-9]*$/.test(symbolPrefix)) {
    throw new Error("Set KOTAK_NIFTY_SYMBOL_PREFIX, for example NIFTY26D15.");
  }

  const quantity = env.KOTAK_ORDER_QUANTITY?.trim() || "65";
  if (!/^[1-9]\d*$/.test(quantity)) {
    throw new Error("KOTAK_ORDER_QUANTITY must be a positive whole number.");
  }

  return {
    tradingSymbol: `${symbolPrefix}${signal.strike}${signal.option}`,
    transactionType: "B",
    quantity,
    product: "NRML",
    orderType: "L",
    price: String(entryPrice),
    validity: "DAY",
    tag,
  };
}
