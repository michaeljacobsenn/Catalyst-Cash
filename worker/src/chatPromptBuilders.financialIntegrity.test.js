import { describe, expect, it } from "vitest";

import { getChatSystemPrompt } from "./chatPromptBuilders.js";

function promptFor(financialBrief, message) {
  return getChatSystemPrompt(
    null,
    {},
    [],
    [],
    [],
    null,
    "",
    null,
    null,
    "openai",
    "",
    [],
    null,
    null,
    financialBrief,
    message
  );
}

describe("chat prompt financial-integrity rendering", () => {
  it("discloses unknown debt balances and invalid ledger rows without inventing zero totals", () => {
    const prompt = promptFor({
      generatedAt: "2026-07-25T12:00:00.000Z",
      cash: {},
      credit: { totalCardDebt: null, totalCardLimit: null, overallUtilization: null },
      debt: {
        totalNonCardDebt: null,
        totalDebt: null,
        nonCardDebts: [{ name: "Unknown loan", balance: null, apr: 12, minPayment: null }],
      },
      cards: [{ name: "Unknown card", balance: null, limit: null, apr: 22 }],
      ledger: {
        retainedCount: 0,
        totalSpent: 0,
        totalReceived: 0,
        totalRefunded: 0,
        totalTransfers: 0,
        excludedCount: 0,
        invalidAmountCount: 2,
        categoryTotals: [],
        recent: [],
      },
      nearTerm: { totalDue14Days: 0, byFundingSource: [], items: [] },
      budget: { monthlyTarget: null, categoryCount: 0, categories: [] },
      renewals: { monthlyEstimate: 0, items: [] },
      detectedSubscriptions: { count: 0, items: [] },
    }, "Review my debt and recent transactions");

    expect(prompt).toContain("Balance coverage: 1 card and 1 non-card balance(s) unknown");
    expect(prompt).toContain("invalid-amount rows excluded 2");
    expect(prompt).not.toContain("totals card $0.00");
    expect(prompt).not.toContain("totals non-card $0.00");
  });

  it("legacy prompt context ignores last-known-price investment estimates", () => {
    const prompt = getChatSystemPrompt(
      null,
      {
        currencyCode: "USD",
        holdings: {
          roth: [
            { symbol: "ABC", shares: 2, lastKnownPrice: 9137 },
            { symbol: "PRIVATE", manualValue: 250 },
          ],
        },
      },
      [],
      [],
      [],
      null,
      "",
      null,
      null,
      "openai",
      "",
      [],
      null,
      null,
      null,
      "How should I invest my portfolio?"
    );

    expect(prompt).toContain("Roth IRA: ~$250.00 (2 holdings)");
    expect(prompt).not.toContain("9137");
    expect(prompt).not.toContain("18274");
  });

  it("withholds a zero investment total when every source lacks a valuation", () => {
    const prompt = promptFor({
      generatedAt: "2026-07-25T12:00:00.000Z",
      profile: {},
      snapshot: {},
      cash: {},
      credit: {},
      debt: { totalNonCardDebt: 0, totalDebt: 0, nonCardDebts: [] },
      cards: [],
      portfolio: {
        totalTrackedInvestments: null,
        manualHoldingCount: 1,
        plaidInvestmentCount: 1,
        unpricedHoldingCount: 1,
        unpricedInvestmentSourceCount: 2,
        savingsGoals: [],
        otherAssets: [],
        buckets: [{ bucket: "retirement", balance: null, sourceCount: 2, unpricedSourceCount: 2, sourceTypes: ["linked", "manual holdings"] }],
        holdings: [{ symbol: "ABC", value: null, valuationSource: null }],
      },
      planning: { retirement: {} },
      nearTerm: { totalDue14Days: 0, byFundingSource: [], items: [] },
    }, "How should I invest my portfolio?");

    expect(prompt).toContain("2 investment source(s) lack a usable valuation");
    expect(prompt).not.toContain("investments $0.00");
  });
});
