import assert from "node:assert/strict";
import test from "node:test";
import { BtcLtpDurableObject } from "../src/index.js";

test("a client order ID is durably claimed once and duplicate claims are not inserted", () => {
  const attempts = new Map();
  const durableObject = Object.create(BtcLtpDurableObject.prototype);
  durableObject.state = {
    storage: {
      transactionSync(callback) {
        return callback();
      }
    }
  };
  durableObject.sql = {
    exec(query, ...values) {
      if (query.includes("FROM exchange_order_attempts WHERE client_order_id = ?")) {
        const row = attempts.get(values[0]);
        return { toArray: () => row ? [{ ...row }] : [] };
      }
      if (query.includes("INSERT INTO exchange_order_attempts")) {
        const [id, clientOrderId, levelKey, requestPayload] = values;
        assert.equal(attempts.has(clientOrderId), false);
        attempts.set(clientOrderId, {
          id,
          client_order_id: clientOrderId,
          level_key: levelKey,
          request_payload: requestPayload,
          status: "submitting"
        });
        return { rowsWritten: 1, toArray: () => [] };
      }
      assert.fail(`Unexpected SQL in idempotency test: ${query}`);
    }
  };
  const order = {
    client_order_id: "1m14_3400000000",
    side: "buy",
    stop_price: "50000"
  };

  const first = durableObject.reserveDeltaOrderAttempt(order, "auto-swing:BTCUSD:1m:14:high:1700000000");
  const duplicate = durableObject.reserveDeltaOrderAttempt({
    ...order,
    stop_price: "50001"
  }, "auto-swing:BTCUSD:1m:14:high:1700000000");

  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.attempt.id, first.attempt.id);
  assert.equal(duplicate.attempt.request_payload, JSON.stringify(order));
  assert.equal(attempts.size, 1);
});

test("admin deletion cannot erase the order-attempt deduplication ledger", async () => {
  const durableObject = Object.create(BtcLtpDurableObject.prototype);
  const response = await durableObject.handleRequest(new Request(
    "https://btc-ltp.internal/admin/row",
    {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ table: "exchange_order_attempts", id: "attempt-1" })
    }
  ));

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /retained as the duplicate-prevention ledger/);
});
