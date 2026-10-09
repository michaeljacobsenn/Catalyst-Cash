import { describe, expect, it } from "vitest";

import { getChatSystemPrompt } from "./chatPromptBuilders.js";

describe("chatPromptBuilders card portfolio and retention", () => {
  it("surfaces every card and ranks close/downgrade candidates first", () => {
    const prompt = getChatSystemPrompt(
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
      {
        profile: { payFrequency: "bi-weekly", incomeType: "salary" },
        income: { estimatedMonthly: 5400, cycleNet: 2500, sources: [] },
        snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 81, netWorth: 56000 },
        cash: { checking: 4200, vault: 9000, pending: 650, available: 3050 },
        credit: { totalCardDebt: 1200, totalCardLimit: 45000, overallUtilization: 2.7 },
        debt: { totalNonCardDebt: 0, totalDebt: 1200, nonCardDebts: [] },
        cards: [
          // Highest balance, no fee — previously crowded out everything else.
          { name: "Chase Freedom Unlimited", balance: 1200, limit: 8000, utilization: 15, annualFee: 0, accountAgeMonths: 30, spend90Days: 2400, transactionCount90Days: 44, daysSinceLastUse: 1 },
          { name: "Card Two", balance: 0, limit: 6000, utilization: 0, annualFee: 0, accountAgeMonths: 18, spend90Days: 800, transactionCount90Days: 12, daysSinceLastUse: 6 },
          { name: "Card Three", balance: 0, limit: 5000, utilization: 0, annualFee: 0, accountAgeMonths: 14, spend90Days: 300, transactionCount90Days: 4, daysSinceLastUse: 20 },
          { name: "Card Four", balance: 0, limit: 6000, utilization: 0, annualFee: 0, accountAgeMonths: 12, spend90Days: 100, transactionCount90Days: 2, daysSinceLastUse: 40 },
          // The actual close/downgrade candidate: paid off, unused, charging a fee.
          { name: "Chase Sapphire Reserve", balance: 0, limit: 20000, utilization: 0, annualFee: 550, annualFeeSource: "user_confirmed", annualFeeCurrencyCode: "USD", annualFeeDaysAway: 26, accountAgeMonths: 23, spend90Days: 0, transactionCount90Days: 0, daysSinceLastUse: null },
        ],
        renewals: { monthlyEstimate: 210, items: [] },
        trends: [],
        auditHistory: [],
      },
      "Should I close or downgrade any of my cards?"
    );

    // The dormant fee card must be present and ranked ahead of the high-balance one.
    expect(prompt).toContain("Chase Sapphire Reserve");
    expect(prompt.indexOf("Chase Sapphire Reserve")).toBeLessThan(prompt.indexOf("Chase Freedom Unlimited"));

    // Every card reaches the prompt — a 5th card used to be truncated away.
    for (const name of ["Card Two", "Card Three", "Card Four"]) {
      expect(prompt).toContain(name);
    }

    // Decision inputs render.
    expect(prompt).toContain("fee $550.00 in 26d");
    expect(prompt).toContain("age 23mo");
    expect(prompt).toContain("90d spend $0.00 over 0 txns");

    // Wallet-level line names the whole portfolio and flags the dormant fee card.
    expect(prompt).toContain("Cards Held (5)");
    expect(prompt).toContain("no 90-day spend: Chase Sapphire Reserve");
  });

  it("keeps the fee card visible in a large wallet and admits the truncation", () => {
    const filler = Array.from({ length: 10 }, (_, index) => ({
      name: `Filler Card ${index + 1}`,
      balance: 900 - index,
      limit: 5000,
      utilization: 4,
      annualFee: 0,
      spend90Days: 100,
      transactionCount90Days: 3,
    }));
    const prompt = getChatSystemPrompt(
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
      {
        profile: { payFrequency: "bi-weekly", incomeType: "salary" },
        income: { estimatedMonthly: 5400, cycleNet: 2500, sources: [] },
        snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 81, netWorth: 56000 },
        cash: { checking: 4200, vault: 9000 },
        credit: { totalCardDebt: 900, totalCardLimit: 70000, overallUtilization: 1.3 },
        debt: { totalNonCardDebt: 0, totalDebt: 900, nonCardDebts: [] },
        // Lowest balance, so balance-order would have dropped it entirely.
        cards: [
          ...filler,
          { name: "Chase Sapphire Reserve", balance: 0, limit: 20000, utilization: 0, annualFee: 550, annualFeeSource: "user_confirmed", annualFeeCurrencyCode: "USD", annualFeeDaysAway: 26, spend90Days: 0, transactionCount90Days: 0 },
        ],
        renewals: { monthlyEstimate: 0, items: [] },
        trends: [],
        auditHistory: [],
      },
      "Should I close any cards?"
    );

    expect(prompt).toContain("Chase Sapphire Reserve");
    expect(prompt).toContain("Showing 8 of 11 cards");
  });

  it("injects native keep/close verdicts for a retention question", () => {
    const prompt = getChatSystemPrompt(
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
      {
        profile: { payFrequency: "bi-weekly", incomeType: "salary" },
        income: { estimatedMonthly: 5400, cycleNet: 2500, sources: [] },
        snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 81, netWorth: 56000 },
        cash: { checking: 4200, vault: 9000 },
        credit: { totalCardDebt: 0, totalCardLimit: 23000, overallUtilization: 0 },
        debt: { totalNonCardDebt: 0, totalDebt: 0, nonCardDebts: [] },
        cards: [{ name: "Chase Sapphire Reserve", balance: 0, limit: 3000, annualFee: 550, annualFeeSource: "user_confirmed", annualFeeCurrencyCode: "USD" }],
        renewals: { monthlyEstimate: 0, items: [] },
        trends: [],
        auditHistory: [],
        cardReview: {
          utilizationNow: 0,
          notes: [],
          findings: [
            {
              cardName: "Chase Sapphire Reserve",
              verdict: "downgrade_candidate",
              reasons: ["Pays a 550 fee with no spend in the last 90 days."],
              blockers: ["Oldest tracked account; review long-term credit-age impact before closing."],
              annualFee: 550,
              annualFeeKnown: true,
              annualFeeWaived: false,
              creditsTracked: true,
              creditsCaptured: 0,
              netFeeCost: 550,
              minimumRewardValue: 0,
              spend90Days: 0,
              accountAgeMonths: 41,
              utilizationIfClosed: 0,
              utilizationDelta: 0,
            },
          ],
        },
      },
      "Should I close or downgrade any cards?"
    );

    expect(prompt).toContain("card_retention_review:");
    expect(prompt).toContain("Chase Sapphire Reserve -> downgrade_candidate");
    expect(prompt).toContain("net fee $550.00");
    expect(prompt).toContain("annualized baseline estimate $0.00/yr");
    expect(prompt).toContain("CLOSURE-CAUTIONS: Oldest tracked account");
    expect(prompt).toContain("treat each verdict as deterministic screening");
    expect(prompt).toContain("Verify current issuer benefits");
    expect(prompt).toContain("neither a guaranteed floor nor an exact annual total");
    expect(prompt).not.toContain("rewards floor");
  });

  it("does not print a null utilization delta as +nullpt", () => {
    const prompt = getChatSystemPrompt(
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
      {
        profile: { payFrequency: "bi-weekly", incomeType: "salary" },
        income: { estimatedMonthly: 5400, cycleNet: 2500, sources: [] },
        snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 81, netWorth: 56000 },
        cash: { checking: 4200, vault: 9000 },
        credit: { totalCardDebt: 0, totalCardLimit: 23000, overallUtilization: 0 },
        debt: { totalNonCardDebt: 0, totalDebt: 0, nonCardDebts: [] },
        cards: [{ name: "Chase Sapphire Reserve", balance: 0, limit: 3000, annualFee: 550 }],
        renewals: { monthlyEstimate: 0, items: [] },
        trends: [],
        auditHistory: [],
        cardReview: {
          utilizationNow: 0,
          notes: [],
          findings: [
            {
              cardName: "Chase Sapphire Reserve",
              verdict: "monitor",
              reasons: [],
              blockers: [],
              annualFee: 0,
              annualFeeKnown: false,
              annualFeeWaived: false,
              creditsTracked: false,
              creditsCaptured: null,
              netFeeCost: null,
              minimumRewardValue: null,
              spend90Days: null,
              accountAgeMonths: 41,
              utilizationIfClosed: 9.1,
              utilizationDelta: null,
            },
          ],
        },
      },
      "Should I close any cards?"
    );

    expect(prompt).toContain("fee unknown");
    expect(prompt).toContain("Annual-fee evidence was withheld by the server");
    expect(prompt).toContain("benefits untracked");
    expect(prompt).toContain("util if closed 9.1%");
    expect(prompt).not.toContain("nullpt");
    expect(prompt).not.toContain("+null");
  });

  it("omits the retention block when the question is not about keeping cards", () => {
    const prompt = getChatSystemPrompt(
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
      {
        profile: { payFrequency: "bi-weekly", incomeType: "salary" },
        income: { estimatedMonthly: 5400, cycleNet: 2500, sources: [] },
        snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 81, netWorth: 56000 },
        cash: { checking: 4200, vault: 9000 },
        credit: { totalCardDebt: 0, totalCardLimit: 23000, overallUtilization: 0 },
        debt: { totalNonCardDebt: 0, totalDebt: 0, nonCardDebts: [] },
        cards: [{ name: "Chase Sapphire Reserve", balance: 0, limit: 3000, annualFee: 550 }],
        renewals: { monthlyEstimate: 0, items: [] },
        trends: [],
        auditHistory: [],
        cardReview: { utilizationNow: 0, notes: [], findings: [{ cardName: "Chase Sapphire Reserve", verdict: "keep", reasons: [], blockers: [], annualFee: 550, annualFeeWaived: false, creditsCaptured: null, netFeeCost: 550, minimumRewardValue: null, spend90Days: null, accountAgeMonths: 41, utilizationIfClosed: 0, utilizationDelta: 0 }] },
      },
      "How much can I safely spend on groceries this week?"
    );

    expect(prompt).not.toContain("card_retention_review:");
    expect(prompt).not.toContain("fee $550.00");
    expect(prompt).not.toContain("net fee $550.00");
  });

  it("states the closed declared-universe boundary beside per-card earn facts", () => {
    const prompt = getChatSystemPrompt(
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
      {
        profile: { payFrequency: "bi-weekly", incomeType: "salary" },
        income: { estimatedMonthly: 5400, cycleNet: 2500, sources: [] },
        snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 81, netWorth: 56000 },
        cash: { checking: 4200, vault: 9000 },
        credit: { totalCardDebt: 0, totalCardLimit: 14000, overallUtilization: 0 },
        debt: { totalNonCardDebt: 0, totalDebt: 0, nonCardDebts: [] },
        cards: [
          { name: "Quicksilver Cash Rewards", balance: 0, limit: 8000, earn: { catalogMatched: true, categoryYields: { groceries: 1.5 } } },
          { name: "Unavailable Card", balance: 0, limit: 6000, earn: null },
        ],
        rewardsComparison: {
          comparisonEligible: false,
          eligibleCardCount: 1,
          walletCardCount: 2,
          globalEligibleRecordCount: 4,
          globalRecordCount: 339,
        },
        renewals: { monthlyEstimate: 0, items: [] },
        trends: [],
        auditHistory: [],
        cardReview: { utilizationNow: 0, notes: [], findings: [] },
      },
      "Which card should I use for groceries?"
    );

    expect(prompt).toContain("Rewards comparison authority: CLOSED");
    expect(prompt).toContain("1 of 2 wallet cards eligible");
    expect(prompt).toContain("4 of 339 global records");
    expect(prompt).toContain("single-card facts only");
    expect(prompt).toContain("Unavailable Card");
  });

  it("describes a merchant-restricted reward from the reviewed registry, never as a cpp value", () => {
    const prompt = getChatSystemPrompt(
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
      {
        profile: { payFrequency: "bi-weekly", incomeType: "salary" },
        income: { estimatedMonthly: 5400, cycleNet: 2500, sources: [] },
        snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 81, netWorth: 56000 },
        cash: { checking: 4200, vault: 9000 },
        credit: { totalCardDebt: 0, totalCardLimit: 14000, overallUtilization: 0 },
        debt: { totalNonCardDebt: 0, totalDebt: 0, nonCardDebts: [] },
        cards: [
          { name: "T-Mobile Visa", balance: 0, limit: 8000, earn: { catalogMatched: true, currency: "TMOBILE_REWARDS", centsPerPoint: 0, catchAllMultiplier: 2 } },
        ],
        rewardsComparison: {
          comparisonEligible: false,
          eligibleCardCount: 1,
          walletCardCount: 2,
          globalEligibleRecordCount: 4,
          globalRecordCount: 339,
        },
        renewals: { monthlyEstimate: 0, items: [] },
        trends: [],
        auditHistory: [],
        cardReview: { utilizationNow: 0, notes: [], findings: [] },
      },
      "Which card should I use for groceries?"
    );

    expect(prompt).toContain("paid in T-Mobile Rewards, redeemable only at T-Mobile (not cash; no cash value)");
    expect(prompt).not.toContain("TMOBILE_REWARDS @");
  });

});
