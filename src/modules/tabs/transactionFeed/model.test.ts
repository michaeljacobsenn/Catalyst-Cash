import { describe, expect, it } from "vitest";

import {
  createTransactionFeedFilterState,
  buildLedgerReviewModeState,
  getTransactionFeedActiveDateRange,
  hasTransactionFeedFilters,
  normalizeLedgerReviewFilter,
  transactionFeedFilterReducer,
} from "./model";

describe("transaction feed model", () => {
  it("builds custom and rolling date ranges from reducer state", () => {
    const custom = createTransactionFeedFilterState({
      timeframe: "custom",
      customDateFrom: "2026-01-01",
      customDateTo: "2026-01-31",
    });
    expect(getTransactionFeedActiveDateRange(custom)).toEqual({ dateFrom: "2026-01-01", dateTo: "2026-01-31" });

    const rolling = createTransactionFeedFilterState({ timeframe: "3m" });
    expect(getTransactionFeedActiveDateRange(rolling, new Date("2026-06-12T12:00:00Z"))).toEqual({
      dateFrom: "2026-03-12",
      dateTo: "2026-06-12",
    });
  });

  it("clamps custom dates and resets filters without changing visible count", () => {
    const state = createTransactionFeedFilterState({
      searchQuery: "coffee",
      activeCategory: "food and drink",
      activeAccount: "Capital One - Checking",
      timeframe: "custom",
      customDateFrom: "2025-12-01",
      customDateTo: "2026-08-01",
      visibleCount: 140,
    });

    const clamped = transactionFeedFilterReducer(state, {
      type: "clampCustomDates",
      min: "2026-01-01",
      max: "2026-06-30",
    });
    expect(clamped.customDateFrom).toBe("2026-01-01");
    expect(clamped.customDateTo).toBe("2026-06-30");
    expect(hasTransactionFeedFilters(clamped)).toBe(true);

    const reset = transactionFeedFilterReducer(clamped, { type: "resetFilters" });
    expect(reset).toMatchObject({
      searchQuery: "",
      activeCategory: null,
      activeAccount: null,
      timeframe: "all",
      customDateFrom: "",
      customDateTo: "",
      visibleCount: 140,
    });
    expect(hasTransactionFeedFilters(reset)).toBe(false);
  });

  it("keeps pagination bounded for infinite scroll", () => {
    const state = createTransactionFeedFilterState({ visibleCount: 50 });
    expect(transactionFeedFilterReducer(state, { type: "showMore", increment: 30, max: 70 }).visibleCount).toBe(70);
    expect(transactionFeedFilterReducer(state, { type: "showMore", increment: 50 }).visibleCount).toBe(100);
  });

  it("normalizes the rewards review filter and preserves the free-tier gate", () => {
    expect(normalizeLedgerReviewFilter("reward-misses")).toEqual({
      type: "reward-misses",
      merchantKeys: [],
      transactionIds: [],
      confirmedOnly: false,
      homeEvidenceOnly: false,
      merchantScope: "all",
    });
    expect(normalizeLedgerReviewFilter("missed-rewards")).toEqual({
      type: "reward-misses",
      merchantKeys: [],
      transactionIds: [],
      confirmedOnly: false,
      homeEvidenceOnly: false,
      merchantScope: "all",
    });
    expect(normalizeLedgerReviewFilter({
      type: "reward-misses",
      merchantKeys: [" Uber Eats ", "UBER   EATS", "", 42, "Merchant Alpha", "Merchant Bravo", "Merchant Charlie", "Merchant Delta", "Merchant Echo", "Merchant Foxtrot", "Merchant Golf", "Merchant Hotel", "Merchant India"],
      confirmedOnly: true,
    })).toEqual({
      type: "reward-misses",
      merchantKeys: ["ubereats", "merchant alpha", "merchant bravo", "merchant charlie", "delta", "merchant echo", "merchant foxtrot", "merchant golf"],
      transactionIds: [],
      confirmedOnly: true,
      homeEvidenceOnly: false,
      merchantScope: "selected",
    });
    expect(normalizeLedgerReviewFilter({
      type: "reward-misses",
      merchantKeys: ["POS PURCHASE"],
      confirmedOnly: true,
    })).toEqual({
      type: "reward-misses",
      merchantKeys: [],
      transactionIds: [],
      confirmedOnly: true,
      homeEvidenceOnly: false,
      merchantScope: "selected",
    });
    expect(normalizeLedgerReviewFilter({ type: "expense", merchantKeys: ["Uber Eats"], confirmedOnly: true })).toBeNull();
    expect(normalizeLedgerReviewFilter("all")).toBeNull();

    const legacyFilter = normalizeLedgerReviewFilter("reward-misses");
    expect(buildLedgerReviewModeState({ filter: legacyFilter, proEnabled: false, reviewCount: 12 })).toEqual({
      active: true,
      filter: {
        type: "reward-misses",
        merchantKeys: [],
        transactionIds: [],
        confirmedOnly: false,
        homeEvidenceOnly: false,
        merchantScope: "all",
      },
      gated: true,
      title: "Rewards Decisions to Review · 12",
    });
    expect(buildLedgerReviewModeState({ filter: legacyFilter, proEnabled: true, reviewCount: 2 }).gated).toBe(false);
  });
});
