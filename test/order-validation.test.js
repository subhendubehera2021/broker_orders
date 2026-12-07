import assert from "node:assert/strict";
import test from "node:test";
import { validateDeltaOrder } from "../src/lib/core.js";

const productionOrder = {
  product_id: 27,
  size: 1,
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
  assert.deepEqual(validateDeltaOrder(productionOrder), {
    order: productionOrder
  });
});

test("production order validation rejects a product or size outside the configured limit", () => {
  assert.match(validateDeltaOrder({
    ...productionOrder,
    product_id: 84
  }).error, /product \(id 27\)/);
  assert.match(validateDeltaOrder({
    ...productionOrder,
    size: 2
  }).error, /from 1 to 1/);
});

test("production order validation rejects fields absent from the gateway schema", () => {
  assert.match(validateDeltaOrder({
    ...productionOrder,
    post_only: true
  }).error, /unsupported fields/);
});
