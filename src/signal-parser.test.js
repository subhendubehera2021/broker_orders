import assert from "node:assert/strict";
import test from "node:test";
import { parseSignalMessage, parseVipSignalMessage } from "./signal-parser.js";

test("parses a NIFTY option signal and uses the higher entry value", () => {
  const signal = parseSignalMessage(
    [
      "📊 F&O | 📦 DELIVERY",
      "",
      "🟢 BUY NIFTY PE 25750",
      "",
      "💰 Entry Range: ₹170.00 - ₹175.00",
      "🎯 Target: ₹203.00",
      "🛑 Stop Loss: ₹146.00",
      "⏳ Valid for: 1 day",
    ].join("\n"),
    "2026-12-11T11:32:32.000Z",
  );

  assert.deepEqual(signal, {
    side: "BUY",
    index: "NIFTY",
    option: "PE",
    strike: 25750,
    entryHigh: 175,
    target: 203,
    stopLoss: 146,
    validity: "1 day",
    sentAt: "2026-12-11T11:32:32.000Z",
  });
});

test("leaves missing NIFTY signal fields null", () => {
  assert.deepEqual(
    parseSignalMessage("BUY NIFTY CE 26000\nEntry Range: ₹90 - ₹95"),
    {
      side: "BUY",
      index: "NIFTY",
      option: "CE",
      strike: 26000,
      entryHigh: 95,
      target: null,
      stopLoss: null,
      validity: null,
      sentAt: null,
    },
  );
});

test("ignores messages without a NIFTY index", () => {
  assert.equal(parseSignalMessage("BUY BANKEX PE 50000"), null);
});

test("parses VIP channel format and uses the higher entry value", () => {
  const signal = parseVipSignalMessage(
    "🟢 BUY NIFTY 25750 PE\n💰 Entry : ₹140 - ₹144\n📊 Intraday Trade ⭐ ⭐",
    "2026-12-16T05:46:54.000Z",
  );

  assert.deepEqual(signal, {
    side: "BUY",
    index: "NIFTY",
    option: "PE",
    strike: 25750,
    entryLow: 140,
    entryHigh: 144,
    entryPrice: 144,
    target: null,
    stopLoss: null,
    validity: "Intraday Trade",
    sentAt: "2026-12-16T05:46:54.000Z",
  });
});

test("ignores non-NIFTY or differently formatted VIP messages", () => {
  assert.equal(parseVipSignalMessage("BUY BANKNIFTY 25750 PE\nEntry: ₹140 - ₹144"), null);
  assert.equal(parseVipSignalMessage("BUY NIFTY PE 25750\nEntry: ₹140 - ₹144"), null);
});
