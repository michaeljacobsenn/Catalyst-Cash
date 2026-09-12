import { describe, expect, it } from "vitest";

import { buildScrubber } from "../../scrubber.js";
import { shouldBlockRewardsComparison } from "../../../../worker/src/lib/rewardsComparisonGuardrail.js";
import { buildCompactFinancialBrief, compactChatAuditHistory, prepareScrubbedChatTransport } from "./transport";

describe("ai chat transport", () => {
  it("compacts audit history before sending it to the backend", () => {
    const history = Array.from({ length: 10 }, (_, index) => ({
      date: `2026-03-${String(index + 1).padStart(2, "0")}`,
      ts: `audit-${index}`,
      isTest: false,
      form: { checking: 0 },
      parsed: {
        netWorth: index * 1000,
        healthScore: { score: 90 - index, grade: "A" },
      },
      moveChecks: {},
    }));

    const compacted = compactChatAuditHistory(history as never[]);
    expect(compacted).toHaveLength(3);
    expect(compacted[0]).toEqual({
      date: "2026-03-01",
      ts: "audit-0",
      isTest: false,
      parsed: {
        netWorth: 0,
        healthScore: { score: 90, grade: "A" },
      },
      outcomes: [],
    });
  });

  it("scrubs the live message, context, and prior history before transport", () => {
    const scrubber = buildScrubber(
      [{ name: "Chase Sapphire Preferred", institution: "Chase" }],
      [{ name: "Netflix", chargedTo: "Chase Sapphire Preferred" }],
      { incomeSources: [{ name: "Acme Corp" }] }
    );

    const transport = prepareScrubbedChatTransport({
      latestUserMessage: "Should I use Chase Sapphire Preferred for Netflix?",
      promptContext: {
        cards: [{ name: "Chase Sapphire Preferred" }],
        renewals: [{ name: "Netflix" }],
        financialConfig: { incomeSources: [{ name: "Acme Corp" }] },
      },
      apiHistory: [{ role: "user", content: "I bank with Chase." }],
      scrub: scrubber.scrub,
    });

    // Public card product identity is deliberately preserved — it is what makes
    // fee, earn-rate, and keep/downgrade reasoning possible.
    expect(transport.snapshot).toContain("Chase Sapphire Preferred");
    expect(JSON.stringify(transport.promptContext)).toContain("Chase Sapphire Preferred");
    // User-authored labels are still replaced with placeholders.
    expect(JSON.stringify(transport.promptContext)).not.toContain("Netflix");
    expect(JSON.stringify(transport.promptContext)).not.toContain("Acme Corp");
    // The canonical product supplies analytical identity; a separately authored
    // institution label remains private and is replaced everywhere else.
    expect(JSON.stringify(transport.apiHistory)).toContain("Bank 1");
    expect(JSON.stringify(transport.apiHistory)).not.toContain("Chase");
  });

  it("retains closed rewards coverage through card-intent projection", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-09-12", parsed: { dashboardCard: [] } },
      financialConfig: { currencyCode: "USD" },
      cards: [{ id: "quick", name: "Quicksilver Cash Rewards", ownedSince: "2020-01-01" }],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);
    for (const [latestUserMessage, unsafeOutput] of [
      ["Which should I use for groceries?", "Choose Quicksilver; it earns more."],
      ["What should I pay with?", "Use Quicksilver."],
      ["Help me maximize grocery earnings.", "Quicksilver is optimal."],
      ["Which one is good for groceries?", "Quicksilver makes the most sense."],
      ["For groceries?", "Go with Quicksilver."],
      ["Which one is preferable?", "Quicksilver is preferable."],
    ]) {
      const transport = prepareScrubbedChatTransport({
        latestUserMessage,
        promptContext: { financialBrief: brief },
        apiHistory: [],
        scrub: (value) => value,
      });
      const projected = transport.promptContext.financialBrief as typeof brief;

      expect(projected.dataUse?.includedSections).toContain("rewardsComparison");
      expect(projected.rewardsComparison).toEqual(brief.rewardsComparison);
      expect(projected.rewardsComparison.comparisonEligible).toBe(false);
      expect(projected.rewardsComparison.walletCardNames).toEqual(["Quicksilver Cash Rewards"]);
      expect(shouldBlockRewardsComparison(projected, latestUserMessage, unsafeOutput)).toBe(true);
    }
  });

  it("compresses live finance state into a compact brief before transport", () => {
    const brief = buildCompactFinancialBrief({
      current: {
        date: "2026-03-26",
        parsed: {
          status: "GREEN",
          mode: "STANDARD",
          netWorth: 42000,
          healthScore: { score: 84, grade: "B" },
          compactState: {
            asOf: "2026-03-26T10:00:00.000Z",
            stage: "foundation",
            income: { stability: "stable", monthlySurplus: 2180, trailing3moAvg: 2000 },
            floor: { current: 11350, starterTarget: 1500, fullTarget: 12000, status: "starter_met" },
            debt: { totalBalance: 12600, highestApr: 24.99, hasRevolving: true, methodRecommended: "avalanche", targetDebt: "Card 1" },
            investing: { matchCaptured: null, matchAvailable: true, gate: "match_only", blockReason: "reserve gap" },
            surplusTarget: "reserve",
            topRisks: ["reserve-gap"],
            staleStageAfterDays: 7,
            staleBalancesAfterDays: 14,
          },
          dashboardCard: [
            { category: "Checking", amount: "$3,250" },
            { category: "Vault", amount: "$8,100" },
            { category: "Pending", amount: "$420" },
            { category: "Available", amount: "$2,180" },
          ],
        },
      },
      financialConfig: {
        preferredName: "Michael",
        birthYear: 1990,
        payFrequency: "bi-weekly",
        paycheckStandard: 2200,
        emergencyFloor: 1500,
        currencyCode: "USD",
        budgetCategories: [
          { name: "Groceries", group: "Everyday", monthlyTarget: 600 },
          { name: "Subscriptions", group: "Bills", monthlyTarget: 120 },
        ],
        plaidInvestments: [{ bucket: "Brokerage", _plaidBalance: 4800 }],
        holdings: {
          retirement: [{ symbol: "VTI", shares: 12.5 }],
        },
        incomeSources: [{ name: "Acme Corp", amount: 2200, frequency: "bi-weekly", type: "salary", nextDate: "2026-03-29" }],
        nonCardDebts: [{ name: "Student Loan", balance: 12000, apr: 5.5, minPayment: 180 }],
        onboardingProfile: {
          version: 1,
          intents: ["maximize_rewards", "cut_subscriptions"],
          moneyFeeling: "optimizing",
          capturedAt: "2026-07-05T00:00:00.000Z",
          completedModules: [],
        },
      },
      cards: [{ id: "card_1", name: "Chase Sapphire Preferred", institution: "Chase", balance: 600, limit: 12000, apr: 24.99, last4: "1234", _plaidAccountId: "acct_1" }],
      bankAccounts: [{ id: "bank_real_1", name: "Everyday Checking", bank: "Chase", accountType: "checking", balance: 3250, _plaidAccountId: "bank_acct_1" }],
      renewals: [{ name: "Netflix", amount: 15.49, interval: 1, intervalUnit: "months", nextDue: "2026-04-02" }],
      transactions: [
        { date: "2026-03-25", amount: 42.12, description: "Whole Foods", category: "Groceries", accountName: "Everyday Checking" },
        { date: "2026-03-24", amount: 2200, description: "Acme Payroll", category: "Income", isCredit: true, accountName: "Everyday Checking" },
      ],
      transactionsFetchedAt: "2026-03-26T10:00:00.000Z",
      history: [{ date: "2026-03-20", ts: "audit-1", isTest: false, parsed: { netWorth: 41000, healthScore: { score: 82, grade: "B" } } }],
      trendContext: [{ date: "2026-03-20", score: 82, status: "GREEN", checking: 2900, vault: 7900, totalDebt: 12600 }],
    } as never);

    expect(brief.snapshot.netWorth).toBe(42000);
    expect(brief.compactState?.stage).toBe("foundation");
    expect(brief.profile.preferredName).toBe("Michael");
    expect(brief.profile.intents).toEqual(["maximize_rewards", "cut_subscriptions"]);
    expect(brief.profile.primaryIntent).toBe("maximize_rewards");
    expect(brief.profile.moneyFeeling).toBe("optimizing");
    expect(brief.income.estimatedMonthly).toBeCloseTo(4766.67, 2);
    expect(brief.income.sources[0]?.name).toBe("Acme Corp");
    expect(brief.cards[0]).toMatchObject({
      id: "card-1",
      name: "Chase Sapphire Preferred",
      canonicalProductName: "Chase Sapphire Preferred",
      institution: "Chase",
      utilization: 5,
      last4: null,
      plaidLinked: true,
    });
    expect(JSON.stringify(brief)).not.toContain("card_1");
    expect(JSON.stringify(brief)).not.toContain("1234");
    expect(JSON.stringify(brief)).not.toContain("Everyday Checking");
    expect(JSON.stringify(brief)).not.toContain("bank_real_1");
    expect(JSON.stringify(brief)).not.toContain("bank_acct_1");
    expect(brief.bankAccounts[0]).toMatchObject({ id: "bank-1", name: "checking account 1", bank: "Bank 1" });
    expect(brief.budget.monthlyTarget).toBe(720);
    expect(brief.portfolio.totalTrackedInvestments).toBe(4800);
    expect(brief.portfolio.holdings[0]).toMatchObject({ bucket: "retirement", symbol: "VTI", shares: 12.5 });
    expect(brief.ledger).toMatchObject({
      fetchedAt: "2026-03-26T10:00:00.000Z",
      retainedCount: 2,
      totalSpent: 42.12,
      totalReceived: 2200,
    });
    expect(brief.ledger.recent[0]).toMatchObject({ description: "Whole Foods", category: "Groceries" });
    expect(brief.renewals.monthlyEstimate).toBeCloseTo(15.49);
    expect(brief.auditHistory).toHaveLength(1);
  });

  it("uses legacy utilization only when card limits cannot produce a value", () => {
    const brief = buildCompactFinancialBrief({
      current: null,
      financialConfig: { currencyCode: "USD", creditUtilization: 42 },
      cards: [{ id: "unknown", name: "Unknown limit", institution: "Bank", balance: 900 }],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.credit).toMatchObject({
      creditUtilization: 42,
      totalCardLimit: null,
      overallUtilization: null,
      largestCardLimit: null,
    });
  });

  it("keeps absent optional numbers null instead of fabricating zeroes", () => {
    const brief = buildCompactFinancialBrief({
      current: null,
      financialConfig: {
        currencyCode: "USD",
        birthYear: null,
        creditScore: null,
        creditUtilization: null,
        emergencyFloor: null,
      },
      cards: [],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.profile.birthYear).toBeNull();
    expect(brief.profile.age).toBeNull();
    expect(brief.cash.emergencyFloor).toBeNull();
    expect(brief.credit).toMatchObject({
      creditScore: null,
      creditUtilization: null,
      overallUtilization: null,
      largestCardLimit: null,
    });
  });

  it("folds a legacy checking buffer into the single checking-floor field", () => {
    const brief = buildCompactFinancialBrief({
      current: null,
      financialConfig: {
        currencyCode: "USD",
        emergencyFloor: 0,
        checkingBuffer: 900,
      },
      cards: [],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.cash.emergencyFloor).toBe(900);
    expect(brief.cash).not.toHaveProperty("checkingBuffer");
  });

  it("rolls stale renewals before compressing Ask AI financial context", () => {
    const brief = buildCompactFinancialBrief({
      current: {
        date: "2026-04-25",
        parsed: {
          dashboardCard: [],
        },
      },
      financialConfig: { currencyCode: "USD" },
      cards: [],
      renewals: [
        { name: "Weekly Membership", amount: 25, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-24" },
        { name: "Old One-Time", amount: 500, interval: 1, intervalUnit: "one-time", nextDue: "2026-04-24" },
      ],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.renewals.items).toEqual([
      expect.objectContaining({ name: "Weekly Membership", nextDue: "2026-05-01" }),
    ]);
  });

  it("normalizes renewal cadence before summarizing monthly Ask AI context", () => {
    const brief = buildCompactFinancialBrief({
      current: {
        date: "2026-04-25",
        parsed: {
          dashboardCard: [],
        },
      },
      financialConfig: { currencyCode: "USD" },
      cards: [],
      renewals: [
        { name: "Weekly Gym", amount: 25, interval: 1, intervalUnit: "weekly", nextDue: "2026-04-30" },
        { name: "Quarterly Insurance", amount: 300, interval: 1, intervalUnit: "quarterly", nextDue: "2026-05-15" },
        { name: "Daily Parking", amount: 4, interval: 1, intervalUnit: "days", nextDue: "2026-04-26" },
      ],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.renewals.monthlyEstimate).toBeCloseTo(330.45, 2);
  });

  it("transports detected subscription explicit cents without annual inflation", () => {
    const brief = buildCompactFinancialBrief({
      current: {
        date: "2026-04-25",
        parsed: {
          dashboardCard: [],
        },
      },
      financialConfig: { currencyCode: "USD" },
      cards: [],
      renewals: [],
      transactions: [
        { id: "annual-2025", date: "2025-04-01", amount: 120, description: "Annual Cloud Membership", category: "software" },
        { id: "annual-2026", date: "2026-04-01", amount: 120, description: "Annual Cloud Membership", category: "software" },
      ],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.detectedSubscriptions.count).toBe(1);
    expect(brief.detectedSubscriptions.items[0]).toMatchObject({
      name: "Annual Cloud Membership",
      cadence: "annual",
      cycleAmountCents: 12000,
      monthlyAmountCents: 1000,
      annualAmountCents: 12000,
    });
    expect(brief.detectedSubscriptions.items[0]).not.toHaveProperty("amount");
  });

  it("excludes skipped renewals from AskAI forecasts and emits compact stack context", () => {
    const brief = buildCompactFinancialBrief({
      current: {
        date: "2026-05-14",
        parsed: {
          dashboardCard: [],
        },
      },
      financialConfig: { currencyCode: "USD" },
      cards: [],
      renewals: [
        { name: "iCloud+", amount: 2.99, interval: 1, intervalUnit: "months", nextDue: "2026-05-20", chargedTo: "Apple", stackParentMerchant: "apple" },
        { name: "Apple Music", amount: 10.99, interval: 1, intervalUnit: "months", nextDue: "2026-05-22", chargedTo: "Apple", stackParentMerchant: "apple" },
        {
          name: "Apple TV+",
          amount: 9.99,
          interval: 1,
          intervalUnit: "months",
          nextDue: "2026-06-20",
          chargedTo: "Apple",
          stackParentMerchant: "apple",
          status: "skipped",
          originalRenewalDate: "2026-05-20",
          nextActiveRenewalDate: "2026-06-20",
        },
      ],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.renewals.monthlyEstimate).toBeCloseTo(13.98, 2);
    expect(brief.renewals.items.find((item) => item.name === "Apple TV+")?.monthlyAmount).toBe(0);
    expect(brief.renewals.stacks?.[0]).toMatchObject({
      parentMerchant: "apple",
      parentName: "Apple",
      total: 13.98,
      childCount: 3,
      flags: ["skipped"],
    });
  });

  it("preserves valued manual assets, promo timing, bank balance semantics, and ledger exclusions", () => {
    const brief = buildCompactFinancialBrief({
      current: {
        date: "2026-07-25",
        parsed: { dashboardCard: [] },
      },
      financialConfig: {
        currencyCode: "USD",
        holdings: {
          retirement: [
            { symbol: "ABC", shares: 2, lastKnownPrice: 50 },
            { symbol: "XYZ", manualValue: 250 },
            { symbol: "NOP", shares: 5 },
          ],
        },
        savingsGoals: [{ name: "Home repair", currentAmount: 400, targetAmount: 1000, targetDate: "2026-12-01" }],
        otherAssets: [{ name: "Treasury bill", value: 500, liquid: true }],
      },
      cards: [{
        id: "promo",
        name: "Promo Card",
        institution: "Bank",
        balance: 1200,
        limit: 5000,
        apr: 22,
        hasPromoApr: true,
        promoAprAmount: 0,
        promoAprExp: "2026-09-25",
      }],
      bankAccounts: [{
        id: "checking",
        name: "Checking",
        bank: "Bank",
        accountType: "checking",
        balance: 800,
        _plaidAvailable: 900,
        _plaidBalance: 1200,
        _plaidConnectionId: "connection-1",
        _plaidAccountId: "account-1",
        _plaidBalanceObservedAt: "2026-07-25T10:00:00.000Z",
      }],
      renewals: [],
      transactions: [
        { date: "2026-07-25", amount: 50, description: "Groceries", category: "Groceries" },
        { date: "2026-07-24", amount: 1000, description: "Payroll", category: "Income", isCredit: true },
        { date: "2026-07-23", amount: 20, description: "Store refund", category: "Shopping", isCredit: true },
        { date: "2026-07-22", amount: 300, description: "Savings transfer", category: "Transfer", isCredit: true },
        { date: "2026-07-21", amount: 100, description: "Card payment", category: "Payments" },
        { date: "2026-07-20", amount: 60, description: "Pending meal", category: "Dining", pending: true },
      ],
      transactionsFetchedAt: "2026-07-25T10:00:00.000Z",
      reconnectConnectionIds: new Set(["connection-1"]),
      history: [],
      trendContext: [],
    } as never);

    expect(brief.portfolio).toMatchObject({
      totalTrackedInvestments: 350,
      manualHoldingCount: 3,
      unpricedHoldingCount: 1,
    });
    expect(brief.portfolio.holdings).toEqual(expect.arrayContaining([
      expect.objectContaining({ symbol: "ABC", value: 100, valuationSource: "last known price" }),
      expect.objectContaining({ symbol: "XYZ", value: 250, valuationSource: "manual value" }),
      expect.objectContaining({ symbol: "NOP", value: null, valuationSource: null }),
    ]));
    expect(brief.portfolio.savingsGoals[0]).toMatchObject({
      name: "Home repair",
      currentAmount: 400,
      targetAmount: 1000,
      remainingAmount: 600,
      earmarked: true,
    });
    expect(brief.portfolio.otherAssets[0]).toEqual({ name: "Treasury bill", value: 500, liquid: true });

    expect(brief.cards[0]).toMatchObject({
      hasPromoApr: true,
      promoApr: 0,
      promoAprExp: "2026-09-25",
      promoMonthlyPayoffNeeded: 400,
    });
    expect(brief.bankAccounts[0]).toMatchObject({
      balance: 800,
      currentBalance: null,
      availableBalance: null,
      balanceKind: "manual",
      observedAt: null,
      reconnectRequired: true,
    });
    expect(brief.ledger).toMatchObject({
      totalSpent: 50,
      totalReceived: 1000,
      totalRefunded: 20,
      totalTransfers: 400,
      excludedCount: 4,
      retainedCount: 6,
    });
  });

  it("removes auxiliary financial context when intent classification needs clarification", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-25", parsed: { dashboardCard: [] } },
      financialConfig: { currencyCode: "USD", emergencyFloor: 1500 },
      cards: [],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);
    const transport = prepareScrubbedChatTransport({
      latestUserMessage: "Can you help with zorbles?",
      promptContext: {
        financialBrief: brief,
        rewardDecisionContext: { secretRewardFact: 1 },
        decisionRecommendations: [{ recommendation: "Sensitive recommendation" }],
        memoryBlock: "Sensitive financial memory",
        nativeActionPacket: { action: "Sensitive action" },
        budgetContext: { target: 9999 },
      },
      apiHistory: [],
      scrub: (value) => value,
    });

    expect((transport.promptContext.financialBrief as typeof brief).dataUse).toMatchObject({
      intent: "unknown",
      requiresClarification: true,
      includedSections: ["rewardsComparison"],
    });
    expect(transport.promptContext).toMatchObject({
      rewardDecisionContext: null,
      decisionRecommendations: [],
      memoryBlock: "",
      nativeActionPacket: null,
      budgetContext: null,
    });
    expect(JSON.stringify(transport.promptContext)).not.toContain("Sensitive");
    expect(JSON.stringify(transport.promptContext)).not.toContain("9999");
  });
});
