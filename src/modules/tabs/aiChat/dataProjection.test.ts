import { describe, expect, it } from "vitest";

import { projectFinancialBriefForIntent } from "./dataProjection";
import type { CompactFinancialBrief } from "./transport";

function buildBrief(): CompactFinancialBrief {
  return {
    generatedAt: "2026-07-25T12:00:00.000Z",
    snapshotDate: "2026-07-25",
    currencyCode: "USD",
    compactState: null,
    profile: {
      preferredName: "Michael",
      birthYear: 1990,
      age: 36,
      payFrequency: "bi-weekly",
      incomeType: "salary",
      housingType: "rent",
      stateCode: "NY",
      intents: [],
      primaryIntent: null,
      moneyFeeling: null,
    },
    snapshot: { status: "GREEN", mode: "STANDARD", healthScore: 82, netWorth: 50000 },
    cash: { checking: 4000, vault: 8000, pending: 200, available: 2800, emergencyFloor: 1500, weeklySpendAllowance: 300 },
    income: { cycleNet: 2400, estimatedMonthly: 5200, sources: [] },
    credit: {
      creditScore: 740,
      creditUtilization: 10,
      totalCardDebt: 1000,
      totalCardLimit: 10000,
      overallUtilization: 10,
      linkedCardCount: 1,
      largestCardLimit: 10000,
      hasEstablishedRevolvingCredit: true,
    },
    debt: { totalNonCardDebt: 0, totalDebt: 1000, nonCardDebts: [] },
    cards: [{
      id: "card-1",
      name: "Rewards Card",
      canonicalProductName: "Rewards Card",
      institution: "Bank",
      balance: 1000,
      limit: 10000,
      utilization: 10,
      apr: 20,
      hasPromoApr: false,
      promoApr: null,
      promoAprExp: null,
      promoAprDaysAway: null,
      promoMonthlyPayoffNeeded: null,
      minPayment: 40,
      annualFee: null,
      annualFeeDue: null,
      annualFeeWaived: false,
      annualFeeDaysAway: null,
      ownedSince: null,
      ownedSinceEstimated: false,
      accountAgeMonths: null,
      isOldestAccount: false,
      cardType: "credit",
      statementCloseDay: null,
      paymentDueDay: null,
      last4: null,
      plaidLinked: true,
      reconnectRequired: false,
      balanceObservedAt: "2026-07-25T11:00:00.000Z",
      spend90Days: null,
      transactionCount90Days: null,
      lastUsedDate: null,
      daysSinceLastUse: null,
      earn: null,
      benefitCredits: null,
    }],
    rewardsComparison: {
      comparisonEligible: false,
      walletCardNames: ["Rewards Card"],
      eligibleCardCount: 0,
      walletCardCount: 1,
      globalEligibleRecordCount: 0,
      globalRecordCount: 339,
    },
    bankAccounts: [],
    portfolio: {
      totalTrackedInvestments: 12000,
      manualHoldingCount: 1,
      plaidInvestmentCount: 0,
      unpricedHoldingCount: 0,
      savingsGoals: [],
      otherAssets: [],
      buckets: [],
      holdings: [],
    },
    budget: { monthlyTarget: 3500, categoryCount: 0, categories: [] },
    renewals: { monthlyEstimate: 100, items: [] },
    detectedSubscriptions: { count: 0, items: [] },
    ledger: {
      fetchedAt: "2026-07-25T11:00:00.000Z",
      retainedCount: 0,
      dateRange: { from: null, to: null },
      totalSpent: 0,
      totalReceived: 0,
      totalRefunded: 0,
      totalTransfers: 0,
      excludedCount: 0,
      categoryTotals: [],
      recent: [],
    },
    planning: {
      tax: { isContractor: false, withholdingRate: null, quarterlyEstimate: null, filingStatus: null, dependents: null, stateCode: "NY" },
      retirement: {
        k401AnnualLimit: 24500,
        k401ContributedYtd: 5000,
        employerMatchPct: null,
        employerMatchLimit: null,
        vestingPct: null,
        rothAnnualLimit: 7500,
        rothContributedYtd: 1000,
        hsaEligible: null,
        hsaCoverageType: null,
        hsaAnnualLimit: null,
        hsaContributedYtd: null,
      },
      protection: { insuranceDeductibles: [], bigTicketItems: [], monthlyHousingCost: 1800 },
      policy: { status: "verified", jurisdiction: "US", taxYear: 2026, verifiedAt: "2026-07-25", hsa: null, retirement: null },
    },
    nearTerm: { totalDue14Days: 0, byFundingSource: [], items: [] },
    trends: [],
    auditHistory: [],
    rewards: null,
    cardReview: null,
  } as unknown as CompactFinancialBrief;
}

describe("Ask AI data projection", () => {
  it("limits a card question to relevant sections and publishes the disclosure", () => {
    const projected = projectFinancialBriefForIntent(buildBrief(), "Which card should I use for this purchase?");

    expect(projected.dataUse).toMatchObject({ intent: "cash+cards" });
    expect(projected.dataUse?.includedSections).toEqual(expect.arrayContaining(["cards", "credit", "debt", "ledger"]));
    expect(projected.rewardsComparison).toEqual({
      comparisonEligible: false,
      walletCardNames: ["Rewards Card"],
      eligibleCardCount: 0,
      walletCardCount: 1,
      globalEligibleRecordCount: 0,
      globalRecordCount: 339,
    });
    expect(projected.dataUse?.omittedSections).toEqual(expect.arrayContaining(["planning", "portfolio"]));
    expect(projected).not.toHaveProperty("planning");
    expect(projected).not.toHaveProperty("portfolio");
    expect(projected.profile.stateCode).toBe("");
    expect(projected.decisionSnapshot).toBeTruthy();
    expect(projected.scenarios).toBeTruthy();
  });

  it("labels reconnect fallback balances as user-sourced without inventing freshness", () => {
    const brief = buildBrief();
    brief.cards[0] = {
      ...brief.cards[0],
      reconnectRequired: true,
      balanceObservedAt: null,
    };
    const projected = projectFinancialBriefForIntent(brief, "Should I close this card?");
    const snapshot = projected.decisionSnapshot as {
      values?: Array<{ key: string; source: string; observedAt: string | null; confidence: string }>;
    };
    const cardBalance = snapshot.values?.find((field) => field.key === "card.card-1.balance");

    expect(cardBalance).toMatchObject({
      source: "user_reconnect_fallback",
      observedAt: null,
      confidence: "low",
    });
  });

  it("omits cards and investments for a recurring-expense question", () => {
    const projected = projectFinancialBriefForIntent(buildBrief(), "Which subscriptions renew next month?");

    expect(projected.dataUse?.intent).toBe("recurring");
    expect(projected.dataUse?.requiresClarification).toBe(false);
    expect(projected).toHaveProperty("renewals");
    expect(projected).toHaveProperty("detectedSubscriptions");
    expect(projected).not.toHaveProperty("cards");
    expect(projected).not.toHaveProperty("portfolio");
    expect(projected).not.toHaveProperty("profile");
    expect(projected).not.toHaveProperty("scenarios");
  });

  it("fails closed when the request is unrecognized", () => {
    const brief = buildBrief();
    brief.compactState = { stage: "debt_attack", debt: { totalBalance: 99999 } };
    const projected = projectFinancialBriefForIntent(brief, "Can you help with zorbles?");

    expect(projected.dataUse).toMatchObject({
      intent: "unknown",
      includedSections: ["rewardsComparison"],
      requiresClarification: true,
    });
    expect(projected.rewardsComparison).toEqual(brief.rewardsComparison);
    expect(projected).not.toHaveProperty("profile");
    expect(projected).not.toHaveProperty("compactState");
    expect(projected).not.toHaveProperty("cash");
    expect(projected).not.toHaveProperty("decisionSnapshot");
    expect(projected).not.toHaveProperty("scenarios");
  });

  it("includes the full brief only for an explicit broad request", () => {
    const brief = buildBrief();
    brief.compactState = { stage: "foundation" };
    const projected = projectFinancialBriefForIntent(brief, "Give me my full financial overview");

    expect(projected.dataUse).toMatchObject({
      intent: "broad",
      requiresClarification: false,
    });
    expect(projected).toHaveProperty("compactState");
    expect(projected).toHaveProperty("portfolio");
    expect(projected.profile.preferredName).toBe("Michael");
  });
});
