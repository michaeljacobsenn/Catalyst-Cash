import { describe, expect, it } from "vitest";

import {
  formatCatalogDateLabel,
  formatCompactCurrency,
  formatLatestCatalogDateLabel,
  formatMatchSourceLabel,
  formatMerchantSurfaceLabel,
  formatRewardCategoryLabel,
  formatRewardNumber,
  formatRewardRate,
  formatRewardRateShort,
  formatTightCardLabel,
  formatValuationLabel,
  readCatalogServerDate,
} from "./format.js";

describe("card wizard format helpers", () => {
  it("formats reward numbers and rates", () => {
    expect(formatRewardNumber(3)).toBe("3");
    expect(formatRewardNumber(2.345)).toBe("2.35");
    expect(formatRewardRate(3, "CASH")).toBe("3% cash back");
    expect(formatRewardRate(2.5, "CHASE_UR")).toBe("2.5x points");
    expect(formatRewardRateShort(5, "CASH")).toBe("5%");
    expect(formatRewardRateShort(3, "AMEX_MR")).toBe("3x");
  });

  it("formats compact currency without cents", () => {
    expect(formatCompactCurrency(999)).toBe("$999");
    expect(formatCompactCurrency(1250)).toBe("$1.3k");
    expect(formatCompactCurrency(12000)).toBe("$12k");
  });

  it("formats reward categories and merchant labels", () => {
    expect(formatRewardCategoryLabel(null)).toBe("Everyday spending");
    expect(formatRewardCategoryLabel("online_shopping")).toBe("Online shopping");
    expect(formatRewardCategoryLabel("home_improvement")).toBe("Home Improvement");
    expect(formatMerchantSurfaceLabel("VISA CHECKCARD TARGET PURCHASE", "groceries")).toBe("Target");
    expect(formatMerchantSurfaceLabel("IRS DMV DTF", "gas")).toBe("Gas purchase");
  });

  it("formats compact card, source, and valuation labels", () => {
    expect(formatTightCardLabel("Chase Freedom Unlimited Rewards Card")).toBe("Chase Freedom Unlimited");
    expect(formatMatchSourceLabel("ai")).toBe("AI match");
    expect(formatMatchSourceLabel("unknown")).toBe("Saved merchant");
    expect(formatValuationLabel("CAPITAL_ONE")).toBe("Cap One");
    expect(formatValuationLabel("CUSTOM_POINTS")).toBe("CUSTOM POINTS");
  });

  it("formats catalog dates", () => {
    expect(formatCatalogDateLabel("remote-config-2026-06-12.1")).toBe("06/12/2026");
    expect(formatLatestCatalogDateLabel(["2026-06-10", "catalog-2026-06-12"])).toBe("06/12/2026");
    expect(readCatalogServerDate("catalog.server-2026-06-12")).toBe("2026-06-12");
  });
});
