import { describe, expect, it } from "vitest";

import {
  getAlignedCooldownRetryAfterMs,
  getLatestTimestampMillis,
  getPlaidDailyExchangeCap,
} from "./plaidCooldowns.js";

describe("Plaid cooldown helpers", () => {
  it("aligns daily and weekly cooldowns to UTC windows", () => {
    const day = 24 * 60 * 60 * 1000;
    const week = 7 * day;
    const now = Date.parse("2026-06-12T12:00:00.000Z");

    expect(getAlignedCooldownRetryAfterMs(Date.parse("2026-06-12T01:00:00.000Z"), day, now)).toBe(12 * 60 * 60 * 1000);
    expect(getAlignedCooldownRetryAfterMs(Date.parse("2026-06-11T23:59:59.000Z"), day, now)).toBe(0);
    expect(getAlignedCooldownRetryAfterMs(Date.parse("2026-06-10T12:00:00.000Z"), week, now)).toBe(Date.parse("2026-06-15T00:00:00.000Z") - now);
  });

  it("filters metadata rows when finding the latest user-visible sync timestamp", () => {
    const latest = getLatestTimestampMillis([
      { item_id: "_plaid_meta:dataset-balances:item-1", last_synced_at: "2026-06-12 10:00:00" },
      { item_id: "deep_sync_meta", last_synced_at: "2026-06-12 11:00:00" },
      { item_id: "item-1", last_synced_at: "2026-06-12 09:00:00" },
      { item_id: "item-2", last_synced_at: "2026-06-12 08:00:00" },
    ], new Set(["item-1"]));

    expect(latest).toBe(Date.parse("2026-06-12T09:00:00.000Z"));
  });

  it("uses environment exchange caps before defaults", () => {
    expect(getPlaidDailyExchangeCap({ PLAID_DAILY_EXCHANGE_CAP_FREE: "5" }, "free")).toBe(5);
    expect(getPlaidDailyExchangeCap({}, "pro")).toBe(8);
  });
});
