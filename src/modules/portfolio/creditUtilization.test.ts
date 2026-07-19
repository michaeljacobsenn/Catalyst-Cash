import { describe, expect, it } from "vitest";

import { computeCreditUtilizationSummary } from "./creditUtilization.js";

describe("computeCreditUtilizationSummary", () => {
  it("ignores ineligible cards and clamps negative balances", () => {
    const summary = computeCreditUtilizationSummary([
      { cardType: "credit", balance: -50, limit: 1000 },
      { cardType: "credit", _plaidBalance: 250, _plaidLimit: 5000 },
      { cardType: "charge", balance: 900, limit: 0 },
      { type: "business", balance: 800, limit: 1000 },
      { isCancelled: true, balance: 700, limit: 1000 },
    ] as never[]);

    expect(summary).toMatchObject({
      totalCreditBalance: 250,
      totalCreditLimit: 6000,
      creditUtilization: 250 / 6000 * 100,
      gaugeUtilization: 250 / 6000 * 100,
      largestCreditLimit: 5000,
      eligibleCardCount: 2,
      modeledCardCount: 2,
      unmodeledCardCount: 0,
      hasKnownLimit: true,
      isPartial: false,
    });
  });

  it("caps the gauge at 100 percent when balances exceed limits", () => {
    const summary = computeCreditUtilizationSummary([
      { cardType: "credit", balance: 1800, limit: 1000 },
    ] as never[]);

    expect(summary.creditUtilization).toBe(180);
    expect(summary.gaugeUtilization).toBe(100);
  });

  it("pairs balances only with their own known positive limits and reports partial coverage", () => {
    const summary = computeCreditUtilizationSummary([
      { balance: 300, creditLimit: 3000 },
      { balance: 700, limit: null },
      { balance: 500, limit: 0 },
    ] as never[]);

    expect(summary).toMatchObject({
      totalCreditBalance: 300,
      totalCreditLimit: 3000,
      creditUtilization: 10,
      eligibleCardCount: 3,
      modeledCardCount: 1,
      unmodeledCardCount: 2,
      hasKnownLimit: true,
      isPartial: true,
    });
  });

  it("uses the visible manual balance when a Plaid-linked card is in fallback mode", () => {
    const summary = computeCreditUtilizationSummary([
      {
        balance: 200,
        _plaidBalance: 900,
        _plaidManualFallback: true,
        _plaidLimit: 1000,
      },
    ] as never[]);

    expect(summary.creditUtilization).toBe(20);
    expect(summary.totalCreditBalance).toBe(200);
  });

  it("returns unknown utilization when no eligible card has a known limit", () => {
    const summary = computeCreditUtilizationSummary([
      { balance: 900 },
      { balance: 300, limit: 0 },
    ] as never[]);

    expect(summary).toMatchObject({
      totalCreditBalance: 0,
      totalCreditLimit: 0,
      creditUtilization: null,
      gaugeUtilization: 0,
      largestCreditLimit: null,
      eligibleCardCount: 2,
      modeledCardCount: 0,
      unmodeledCardCount: 2,
      hasKnownLimit: false,
      isPartial: false,
    });
  });
});
