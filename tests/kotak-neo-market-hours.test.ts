import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isAfterMarketHours } from "../src/kotak-neo/market-hours.js";

describe("isAfterMarketHours", () => {
  it("uses Indian market hours on weekdays", () => {
    assert.equal(isAfterMarketHours(new Date("2026-12-18T03:29:00Z")), true);
    assert.equal(isAfterMarketHours(new Date("2026-12-18T03:30:00Z")), false);
    assert.equal(isAfterMarketHours(new Date("2026-12-18T10:00:00Z")), false);
    assert.equal(isAfterMarketHours(new Date("2026-12-18T10:01:00Z")), true);
  });

  it("treats weekends as after-market hours", () => {
    assert.equal(isAfterMarketHours(new Date("2026-12-19T05:00:00Z")), true);
  });
});
