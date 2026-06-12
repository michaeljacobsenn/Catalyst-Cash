import { describe, expect, it } from "vitest";

import {
  annualizeRenewalCents,
  detectRenewalSavingsOpportunities,
  sumConfirmedAnnualSavingsCents,
} from "./savingsModel";

describe("renewals savings model", () => {
  it("annualizes monthly, yearly, and weekly renewal amounts", () => {
    expect(annualizeRenewalCents(1000, 1, "months")).toBe(12000);
    expect(annualizeRenewalCents(12000, 1, "years")).toBe(12000);
    expect(annualizeRenewalCents(500, 1, "weeks")).toBe(26000);
  });

  it("detects local price risers from stored renewal history", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "streaming-plus",
          name: "Streaming Plus",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
          priceHistory: [
            { date: "2026-02-01", amount: 10 },
            { date: "2026-03-01", amount: 10 },
            { date: "2026-04-01", amount: 15 },
          ],
        },
      ],
    });

    expect(opportunities).toHaveLength(1);
    expect(opportunities[0]).toMatchObject({
      kind: "price_hike",
      source: "local",
      name: "Streaming Plus",
      previousCycleCents: 1000,
      currentCycleCents: 1500,
      annualDeltaCents: 6000,
    });
  });

  it("merges worker price-hike and bundle signals without duplicating local matches", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "music",
          name: "Music Box",
          amount: 12,
          interval: 1,
          intervalUnit: "months",
        },
      ],
      priceHikes: [
        {
          id: "price-music",
          providerName: "Music Box",
          currentAmount: 12,
          previousMedianAmount: 10,
          confidence: "high",
        },
      ],
      bundleOpportunities: [
        {
          id: "bundle-1",
          bundleName: "Media Bundle",
          currentMonthlyAmount: 42,
          bundleMonthlyAmount: 35,
          serviceCount: 3,
        },
      ],
    });

    expect(opportunities.map((opportunity) => opportunity.kind)).toEqual(["bundle", "price_hike"]);
    expect(opportunities.find((opportunity) => opportunity.kind === "price_hike")?.annualDeltaCents).toBe(2400);
    expect(opportunities.find((opportunity) => opportunity.kind === "bundle")?.annualDeltaCents).toBe(8400);
  });

  it("sums confirmed annual savings without counting negative deltas", () => {
    expect(sumConfirmedAnnualSavingsCents([
      { beforeCents: 12000, afterCents: 6000 },
      { beforeCents: 5000, afterCents: 5000 },
      { beforeCents: 1000, afterCents: 2000 },
    ])).toBe(6000);
  });
});
