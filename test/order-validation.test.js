import assert from "node:assert/strict";
import test from "node:test";
import { validateDeltaOrder } from "../src/lib/core.js";

const env = { DELTA_ORDER_SIZE: "118" };
const productionOrder = {
  product_id: 27,
  size: 118,
  side: "buy",
  order_type: "limit_order",
  stop_order_type: "stop_loss_order",
  stop_price: "49000",
  limit_price: "49010",
  stop_trigger_method: "last_traded_price",
  time_in_force: "gtc",
  reduce_only: false,
  client_order_id: "1m14_123456789"
};

test("production order validation accepts and forwards the production payload shape", () => {
  assert.deepEqual(validateDeltaOrder(productionOrder, env), {
    order: productionOrder
  });
});

test("production order size comes from configuration and cannot be overridden", () => {
  assert.deepEqual(validateDeltaOrder({
    ...productionOrder,
    size: undefined
  }, env), {
    order: productionOrder
  });
  assert.match(validateDeltaOrder({
    ...productionOrder,
    size: 1
  }, env).error, /configured by DELTA_ORDER_SIZE \(118\)/);
  assert.match(validateDeltaOrder(productionOrder, {}).error, /DELTA_ORDER_SIZE/);
});

test("production order validation rejects an unsupported product", () => {
  assert.match(validateDeltaOrder({
    ...productionOrder,
    product_id: 84
  }, env).error, /product \(id 27\)/);
});

test("production order validation rejects fields absent from the gateway schema", () => {
  assert.match(validateDeltaOrder({
    ...productionOrder,
    post_only: true
  }, env).error, /unsupported fields/);
});
