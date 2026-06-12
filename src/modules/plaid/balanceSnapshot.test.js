import { describe, expect, it } from "vitest";

import { normalizePlaidBalanceSnapshot } from "./balanceSnapshot.js";

describe("normalizePlaidBalanceSnapshot", () => {
  it("derives credit limits only when requested", () => {
    expect(normalizePlaidBalanceSnapshot({ current: 40, available: 60 }, null, { deriveLimit: true })).toEqual({
      available: 60,
      current: 40,
      limit: 100,
      currency: "USD",
    });

    expect(normalizePlaidBalanceSnapshot({ current: 40, available: 60 })).toEqual({
      available: 60,
      current: 40,
      limit: null,
      currency: "USD",
    });
  });

  it("uses fallback values without inventing invalid money fields", () => {
    expect(normalizePlaidBalanceSnapshot({ current: "bad" }, { current: 12, available: 8, limit: 20 })).toEqual({
      available: 8,
      current: null,
      limit: null,
      currency: "USD",
    });
  });
});
