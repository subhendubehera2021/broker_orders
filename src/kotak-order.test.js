import assert from "node:assert/strict";
import test from "node:test";
import {
  buildKotakOrder,
  createKotakOrderTag,
  isLemonnOrderEnabled,
  isVipChannelOrderEnabled,
} from "./kotak-order.js";

test("builds a BUY order using the configured prefix and parsed entry high", () => {
  const signal = {
    side: "BUY",
    index: "NIFTY",
    option: "PE",
    strike: 25750,
    entryHigh: 175,
  };
  assert.deepEqual(
    buildKotakOrder(signal, {
      KOTAK_NIFTY_SYMBOL_PREFIX: "NIFTY26D15",
      KOTAK_ORDER_QUANTITY: "65",
    }, createKotakOrderTag(signal)),
    {
      tradingSymbol: "NIFTY26D1525750PE",
      transactionType: "B",
      quantity: "65",
      product: "NRML",
      orderType: "L",
      price: "175",
      validity: "DAY",
      tag: "nifty25750175",
    },
  );
});

test("generates tags from the NIFTY strike and order price", () => {
  assert.equal(
    createKotakOrderTag({
      index: "NIFTY",
      strike: 25600,
      entryPrice: 149,
    }),
    "nifty25600149",
  );
  assert.notEqual(
    createKotakOrderTag({ index: "NIFTY", strike: 25600, entryPrice: 149 }),
    createKotakOrderTag({ index: "NIFTY", strike: 25600, entryPrice: 150 }),
  );
});

test("uses an explicitly selected lower entry price", () => {
  const signal = {
    side: "BUY",
    index: "NIFTY",
    option: "PE",
    strike: 25750,
    entryLow: 140,
    entryHigh: 144,
    entryPrice: 140,
  };
  const order = buildKotakOrder(signal, {
    KOTAK_NIFTY_SYMBOL_PREFIX: "NIFTY26D15",
  }, createKotakOrderTag(signal));

  assert.equal(order.price, "140");
  assert.equal(order.tag, "nifty25750140");
});

test("VIP channel orders remain disabled unless explicitly enabled", () => {
  assert.equal(isVipChannelOrderEnabled({}), false);
  assert.equal(isVipChannelOrderEnabled({ KOTAK_VIP_CHANNEL_ORDERS_ENABLED: "false" }), false);
  assert.equal(isVipChannelOrderEnabled({ KOTAK_VIP_CHANNEL_ORDERS_ENABLED: "TRUE" }), true);
});

test("Lemonn channel orders remain disabled unless explicitly enabled", () => {
  assert.equal(isLemonnOrderEnabled({}), false);
  assert.equal(isLemonnOrderEnabled({ KOTAK_LEMONN_ORDERS_ENABLED: "false" }), false);
  assert.equal(isLemonnOrderEnabled({ KOTAK_LEMONN_ORDERS_ENABLED: "TRUE" }), true);
});

test("rejects signals without valid order fields", () => {
  assert.throws(
    () => buildKotakOrder({
      side: "BUY",
      index: "NIFTY",
      option: "PE",
      strike: null,
      entryHigh: 175,
    }, { KOTAK_NIFTY_SYMBOL_PREFIX: "NIFTY26D15" }, "tag"),
    /valid option, strike, or entry price/,
  );
});
