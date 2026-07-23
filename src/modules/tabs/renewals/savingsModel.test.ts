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
          originalIndex: 0,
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
      detectedAt: "2026-04-01",
      confidence: "medium",
      actionable: true,
    });
  });

  it("does not turn a one-time purchase edit into annual subscription savings", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "one-time-furniture",
          originalIndex: 0,
          name: "Furniture Purchase",
          amount: 600,
          interval: 1,
          intervalUnit: "one-time",
          priceHistory: [
            { date: "2026-06-01", amount: 450 },
            { date: "2026-07-01", amount: 600 },
          ],
        },
      ],
    });

    expect(opportunities).toEqual([]);
  });

  it("uses the same content identity as savings outcomes when a renewal has no explicit id", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [{
        originalIndex: 4,
        name: "Streaming Plus",
        amount: 15,
        previousAmount: 10,
        interval: 1,
        intervalUnit: "months",
      }],
    });

    expect(opportunities).toHaveLength(1);
    expect(opportunities[0]?.renewalId).toMatch(/^renewal-streaming-plus-/);
    expect(opportunities[0]?.renewalId).not.toBe("4");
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
          detectedAt: "2026-07-18",
        },
      ],
      bundleOpportunities: [
        {
          id: "bundle-1",
          bundleName: "Media Bundle",
          currentMonthlyAmount: 42,
          bundleMonthlyAmount: 35,
          serviceCount: 3,
          confidence: "high",
          detectedAt: "2026-07-19",
        },
      ],
    });

    expect(opportunities.map((opportunity) => opportunity.kind)).toEqual(["bundle", "price_hike"]);
    expect(opportunities.find((opportunity) => opportunity.kind === "price_hike")?.annualDeltaCents).toBe(2400);
    expect(opportunities.find((opportunity) => opportunity.kind === "bundle")).toMatchObject({
      annualDeltaCents: 8400,
      detectedAt: "2026-07-19",
      confidence: "high",
      actionable: false,
    });
  });

  it("prefers an exact worker identity over a broader token match", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "acme",
          originalIndex: 0,
          name: "Acme",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
        },
        {
          id: "acme-video",
          originalIndex: 1,
          name: "Acme Video",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
        },
      ],
      priceHikes: [
        {
          id: "price-acme",
          providerName: "Acme",
          currentAmount: 15,
          previousMedianAmount: 10,
          confidence: "high",
          detectedAt: "2026-07-18",
        },
      ],
    });

    expect(opportunities).toHaveLength(1);
    expect(opportunities[0]).toMatchObject({
      id: "signal:price-acme",
      renewalId: "acme",
      source: "worker",
    });
  });

  it("does not match worker merchants through payment methods or notes", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "unrelated-streaming",
          originalIndex: 0,
          name: "Hulu",
          chargedTo: "Apple Card",
          source: "Paid through Apple",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
        },
      ],
      priceHikes: [
        {
          id: "price-apple",
          providerName: "Apple",
          currentAmount: 15,
          previousMedianAmount: 10,
          confidence: "high",
          detectedAt: "2026-07-18",
        },
      ],
    });

    expect(opportunities).toEqual([]);
  });

  it("does not match a short worker identity inside a longer token", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "maxwell",
          originalIndex: 0,
          name: "Maxwell",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
        },
      ],
      priceHikes: [
        {
          id: "price-max",
          providerName: "Max",
          currentAmount: 15,
          previousMedianAmount: 10,
          confidence: "high",
          detectedAt: "2026-07-18",
        },
      ],
    });

    expect(opportunities).toEqual([]);
  });

  it("fails closed when multiple renewals share the best token-boundary match", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "acme-video",
          originalIndex: 0,
          name: "Acme Video",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
        },
        {
          id: "acme-music",
          originalIndex: 1,
          name: "Acme Music",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
        },
      ],
      priceHikes: [
        {
          id: "price-acme",
          providerName: "Acme",
          currentAmount: 15,
          previousMedianAmount: 10,
          confidence: "high",
          detectedAt: "2026-07-18",
        },
      ],
    });

    expect(opportunities).toEqual([]);
  });

  it("prefers richer worker evidence over an overlapping local candidate", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "video",
          originalIndex: 0,
          name: "Video Plus",
          amount: 15,
          interval: 1,
          intervalUnit: "months",
          priceHistory: [
            { date: "2026-04-01", amount: 10 },
            { date: "2026-05-01", amount: 10 },
            { date: "2026-06-01", amount: 15 },
          ],
        },
      ],
      priceHikes: [
        {
          id: "worker-video",
          providerName: "Video Plus",
          currentAmount: 15,
          previousMedianAmount: 10,
          confidence: "high",
          detectedAt: "2026-06-01",
        },
      ],
    });

    expect(opportunities).toHaveLength(1);
    expect(opportunities[0]).toMatchObject({
      id: "signal:worker-video",
      source: "worker",
      renewalId: "video",
      detectedAt: "2026-06-01",
      confidence: "high",
      actionable: true,
    });
  });

  it("does not promote invalid calendar dates into local evidence", () => {
    const opportunities = detectRenewalSavingsOpportunities({
      renewals: [
        {
          id: "invalid-date",
          originalIndex: 0,
          name: "Invalid Date",
          amount: 15,
          previousAmount: 10,
          interval: 1,
          intervalUnit: "months",
          priceHistory: [
            { date: "2026-05-01", amount: 10 },
            { date: "2026-02-31", amount: 15 },
          ],
        },
      ],
    });

    expect(opportunities).toHaveLength(1);
    expect(opportunities[0]).toMatchObject({
      source: "local",
      confidence: "low",
      actionable: true,
    });
    expect(opportunities[0].detectedAt).toBeUndefined();
  });

  it("sums confirmed annual savings without counting negative deltas", () => {
    expect(sumConfirmedAnnualSavingsCents([
      { beforeCents: 12000, afterCents: 6000 },
      { beforeCents: 5000, afterCents: 5000 },
      { beforeCents: 1000, afterCents: 2000 },
    ])).toBe(6000);
  });
});
