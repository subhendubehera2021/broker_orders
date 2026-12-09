import assert from "node:assert/strict";
import test from "node:test";
import { BtcLtpDurableObject } from "../src/index.js";
import { PAPER_STRATEGIES } from "../src/lib/core.js";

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

test("a stale-order cancellation failure does not block a new swing entry", async () => {
  const strategy = PAPER_STRATEGIES[0];
  const candidate = {
    levelKey: "auto-swing:BTCUSD:1m:14:high:1700000060",
    strategy,
    swingSide: "high",
    pivotTime: 1700000060,
    level: 50_000
  };
  const staleAttempt = {
    id: "attempt-1",
    level_key: "auto-swing:BTCUSD:1m:14:high:1700000000",
    request_payload: JSON.stringify({ side: "buy" }),
    status: "success",
    http_status: 200,
    response_payload: JSON.stringify({ result: { id: 123 } }),
    exchange_order_id: 123,
    cancel_status: null
  };
  const durableObject = Object.create(BtcLtpDurableObject.prototype);
  durableObject.env = { DELTA_ORDER_SIZE: "1" };
  durableObject.latest = { ltp: 50_000 };
  durableObject.lastLtpUpdatedAt = Date.now();
  durableObject.sql = {
    exec(query) {
      assert.match(query, /FROM exchange_order_attempts/);
      return { toArray: () => [staleAttempt] };
    }
  };
  durableObject.latestAutomaticSwingCandidates = async currentStrategy =>
    currentStrategy === strategy ? [candidate] : [];
  durableObject.recordApiError = () => {};

  let cancellationAttempts = 0;
  durableObject.cancelDeltaOrder = async () => {
    cancellationAttempts += 1;
    return false;
  };
  const submittedOrders = [];
  durableObject.submitDeltaOrder = async (order, metadata) => {
    submittedOrders.push({ order, metadata });
    return new Response(JSON.stringify({ accepted: true }), { status: 201 });
  };

  const result = await durableObject.scanAutomaticSwingEntries();

  assert.equal(cancellationAttempts, 1);
  assert.equal(submittedOrders.length, 1);
  assert.equal(submittedOrders[0].metadata.levelKey, candidate.levelKey);
  assert.equal(result.placed, 1);
});

test("disabling 15m/14 auto entries skips that scan and cancels its stale order", async () => {
  const strategy = PAPER_STRATEGIES[1];
  const candidate = {
    levelKey: "auto-swing:BTCUSD:1m:14:high:1700000060",
    strategy,
    swingSide: "high",
    pivotTime: 1700000060,
    level: 50_000
  };
  const staleAttempt = {
    id: "attempt-15m",
    level_key: "auto-swing:BTCUSD:15m:14:high:1700000000",
    request_payload: JSON.stringify({ side: "buy" }),
    status: "success",
    http_status: 200,
    response_payload: null,
    exchange_order_id: 123,
    cancel_status: null
  };
  const durableObject = Object.create(BtcLtpDurableObject.prototype);
  durableObject.env = {
    DELTA_ORDER_SIZE: "1",
    AUTO_ENTRY_15M14_ENABLED: "false"
  };
  durableObject.latest = { ltp: 50_000 };
  durableObject.lastLtpUpdatedAt = Date.now();
  durableObject.sql = {
    exec(query) {
      assert.match(query, /FROM exchange_order_attempts/);
      return { toArray: () => [staleAttempt] };
    }
  };
  const scannedResolutions = [];
  durableObject.latestAutomaticSwingCandidates = async currentStrategy => {
    scannedResolutions.push(currentStrategy.resolution);
    return currentStrategy === strategy ? [candidate] : [];
  };
  durableObject.recordApiError = () => {};
  const cancellations = [];
  durableObject.cancelDeltaOrder = async (...args) => {
    cancellations.push(args);
    return false;
  };
  const submittedOrders = [];
  durableObject.submitDeltaOrder = async (order, metadata) => {
    submittedOrders.push({ order, metadata });
    return new Response(JSON.stringify({ accepted: true }), { status: 201 });
  };

  const result = await durableObject.scanAutomaticSwingEntries();

  assert.deepEqual(scannedResolutions, ["1m"]);
  assert.deepEqual(cancellations, [["attempt-15m", 123]]);
  assert.equal(submittedOrders.length, 1);
  assert.equal(submittedOrders[0].metadata.levelKey, candidate.levelKey);
  assert.equal(result.placed, 1);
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
