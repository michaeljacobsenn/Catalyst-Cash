import { describe, expect, it } from "vitest";

import {
  aggregateReviewMerchants,
  buildHomeRewardOpportunityEvidence,
  buildRewardDecisionPromptContext,
  isSignupBonusTransactionScopeComplete,
  normalizeReviewMerchantKey,
  prepareHomeRewardAnalysisScope,
} from "./rewardsDecisionContext";

describe("rewards decision context", () => {
  it("applies saved merchant-category corrections before Home reward analysis", () => {
    const scope = prepareHomeRewardAnalysisScope({
      transactions: [{
        id: "restaurant-1",
        date: "2026-07-20",
        amount: 40,
        merchantName: "Corrected Restaurant",
        category: "shopping",
      }],
      cards: [
        { id: "active", name: "Regions Prestige Visa Signature", type: "credit" },
        { id: "cancelled", name: "Cancelled", type: "credit", isCancelled: true },
        { id: "debit", name: "Debit", type: "debit" },
      ],
      merchantCategoryRules: [{
        id: "rule-1",
        pattern: "corrected restaurant",
        matchMode: "contains",
        label: "Dining",
        category: "dining",
        purpose: "category",
        _categoryUserSet: true,
        createdAt: "2026-07-20T12:00:00.000Z",
        updatedAt: "2026-07-20T12:00:00.000Z",
      }],
    });

    expect(scope.transactions[0]).toMatchObject({
      id: "restaurant-1",
      originalCategory: "shopping",
      category: "dining",
      categoryRuleId: "rule-1",
      _categoryUserSet: true,
    });
    expect(scope.cards.map((card) => card.id)).toEqual(["active"]);
  });
  it("requires a fresh full transaction scope for linked welcome-bonus cards", () => {
    const card = {
      id: "card-1",
      institution: "Issuer",
      name: "Card",
      _plaidConnectionId: "item-a",
    };
    expect(isSignupBonusTransactionScopeComplete({
      card,
      snapshot: { kind: "full", completeItemIds: ["item-a"] },
    })).toBe(true);
    expect(isSignupBonusTransactionScopeComplete({
      card,
      snapshot: { kind: "full", completeItemIds: ["item-b"] },
    })).toBe(false);
    expect(isSignupBonusTransactionScopeComplete({
      card: { ...card, _plaidManualFallback: true },
      snapshot: { kind: "full", completeItemIds: ["item-a"] },
    })).toBe(false);
  });

  it("can prove an override-linked card only from complete transaction scopes", () => {
    const card = { id: "manual-card", institution: "Issuer", name: "Card" };
    const transactions = [{ linkedCardId: "manual-card", itemId: "item-a" }];
    expect(isSignupBonusTransactionScopeComplete({
      card,
      transactions,
      snapshot: { kind: "full", completeItemIds: ["item-a"] },
    })).toBe(true);
    expect(isSignupBonusTransactionScopeComplete({
      card,
      transactions,
      snapshot: { kind: "preview", completeItemIds: ["item-a"] },
    })).toBe(false);
  });
  it("dedupes missed-reward transactions into per-merchant decisions ranked by potential value", () => {
    const merchants = aggregateReviewMerchants([
      { merchantName: "Starbucks #1041", delta: 0.35 },
      { merchantName: "STARBUCKS 2210", delta: 0.4 },
      { merchantName: "Amazon.com", delta: 6 },
      { merchantName: "Amazon Mktp", delta: 3.5 },
      { merchantName: "Uber Trip", delta: 1.25 },
      { merchantName: "", delta: 0.1 },
      { merchantName: "POS PURCHASE", delta: 100 },
    ]);

    // Generic billing descriptors are not actionable merchant decisions.
    expect(normalizeReviewMerchantKey("POS PURCHASE")).toBe("");
    // 7 raw transactions collapse into canonical merchants, biggest value first.
    expect(merchants.length).toBeLessThan(6);
    expect(merchants[0]).toMatchObject({ totalDelta: 9.5, txnCount: 2 });
    expect(merchants[0].merchantName.toLowerCase()).toContain("amazon");
    const starbucks = merchants.find((m) => m.merchantName.toLowerCase().includes("starbucks"));
    expect(starbucks).toMatchObject({ totalDelta: 0.75, txnCount: 2 });
    expect(merchants.find((m) => m.merchantName === "Other merchants")).toBeUndefined();
    expect(merchants.find((m) => m.merchantName === "POS PURCHASE")).toBeUndefined();
  });

  it("dedupes NYS DTF tax descriptor variants into one merchant key", () => {
    const merchants = aggregateReviewMerchants([
      { merchantName: "NYS DTF PIT Tax Paymnt", delta: 4.2 },
      { merchantName: "Nys Dtf Pit Rtn Paymen", delta: 2.3 },
    ]);

    expect(merchants).toHaveLength(1);
    expect(merchants[0]).toMatchObject({
      totalDelta: 6.5,
      txnCount: 2,
    });
  });

  it("builds Home evidence only from fresh, dated, reliable payment-source matches", () => {
    const evidence = buildHomeRewardOpportunityEvidence({
      sourceStale: false,
      sourceFetchedAt: "2026-07-21T12:00:00.000Z",
      referenceTime: "2026-07-21T12:00:00.000Z",
      missedTransactions: [
        { id: "amazon-1", merchantName: "Amazon.com", delta: 6, date: "2026-07-18", usedCardMatched: true, usedCardMatchConfidence: "high", sourceScopeComplete: true, ruleEvidenceVerified: true },
        { id: "amazon-2", merchantName: "Amazon Mktp", delta: 4, date: "2026-07-20", usedCardMatched: true, usedCardMatchConfidence: "medium", sourceScopeComplete: true, ruleEvidenceVerified: true },
        { id: "coffee-1", merchantName: "Coffee Shop", delta: 2, date: "2026-07-19", usedCardMatched: false, usedCardMatchConfidence: "bank", sourceScopeComplete: true, ruleEvidenceVerified: true },
        { merchantName: "Unmatched High", delta: 60, date: "2026-07-21", usedCardMatched: false, usedCardMatchConfidence: "high", sourceScopeComplete: true, ruleEvidenceVerified: true },
        { merchantName: "Guessed Card", delta: 50, date: "2026-07-21", usedCardMatched: true, usedCardMatchConfidence: "low", sourceScopeComplete: true, ruleEvidenceVerified: true },
        { merchantName: "Unknown Card", delta: 40, date: "2026-07-21", usedCardMatched: true, usedCardMatchConfidence: "none", sourceScopeComplete: true, ruleEvidenceVerified: true },
        { merchantName: "Bad Date", delta: 30, date: "2026-02-31", usedCardMatched: true, usedCardMatchConfidence: "high", sourceScopeComplete: true, ruleEvidenceVerified: true },
        { merchantName: "POS PURCHASE", delta: 100, date: "2026-07-21", usedCardMatched: true, usedCardMatchConfidence: "high", sourceScopeComplete: true, ruleEvidenceVerified: true },
      ],
    });

    expect(evidence).toMatchObject({
      sourceStale: false,
      sourceFetchedAt: "2026-07-21T12:00:00.000Z",
      latestEvidenceAt: "2026-07-20",
      homeEligibleTransactionCount: 3,
      reviewMerchantCount: 2,
    });
    expect(evidence.topReviewMerchants).toEqual([
      expect.objectContaining({
        merchantKey: "amazon",
        totalDelta: 10,
        txnCount: 2,
        latestTransactionDate: "2026-07-20",
      }),
      expect.objectContaining({
        totalDelta: 2,
        txnCount: 1,
        latestTransactionDate: "2026-07-19",
      }),
    ]);
    expect(JSON.stringify(evidence)).not.toContain("Unmatched High");
    expect(JSON.stringify(evidence)).not.toContain("Guessed Card");
    expect(JSON.stringify(evidence)).not.toContain("Unknown Card");
    expect(JSON.stringify(evidence)).not.toContain("Bad Date");
    expect(JSON.stringify(evidence)).not.toContain("POS PURCHASE");
  });

  it("rejects an otherwise valid Home reward row without verified rule evidence", () => {
    const evidence = buildHomeRewardOpportunityEvidence({
      sourceStale: false,
      sourceFetchedAt: "2026-07-21T12:00:00.000Z",
      referenceTime: "2026-07-21T12:00:00.000Z",
      missedTransactions: [{
        merchantName: "Amazon",
        delta: 20,
        date: "2026-07-20",
        usedCardMatched: true,
        usedCardMatchConfidence: "high",
        sourceScopeComplete: true,
        ruleEvidenceVerified: false,
      }],
    });

    expect(evidence.homeEligibleTransactionCount).toBe(0);
    expect(evidence.topReviewMerchants).toEqual([]);
  });

  it("fails closed for stale stored-transaction snapshots", () => {
    const evidence = buildHomeRewardOpportunityEvidence({
      sourceStale: true,
      sourceFetchedAt: "2026-07-20T12:00:00.000Z",
      referenceTime: "2026-07-21T12:00:00.000Z",
      missedTransactions: [
        { merchantName: "Amazon", delta: 20, date: "2026-07-20", usedCardMatched: true, usedCardMatchConfidence: "high" },
      ],
    });

    expect(evidence).toEqual({
      sourceStale: true,
      sourceFetchedAt: "2026-07-20T12:00:00.000Z",
      latestEvidenceAt: null,
      homeEligibleTransactionCount: 0,
      reviewMerchantCount: 0,
      topReviewMerchants: [],
    });
  });

  it("fails closed when source freshness cannot be verified or exceeds eight days", () => {
    const transaction = {
      id: "amazon-1",
      merchantName: "Amazon",
      delta: 20,
      date: "2026-07-20",
      usedCardMatched: true,
      usedCardMatchConfidence: "high",
      sourceScopeComplete: true,
      ruleEvidenceVerified: true,
    };
    for (const sourceFetchedAt of [
      null,
      "not-a-date",
      "2026-07-13T11:59:59.999Z",
      "2026-07-22T12:00:00.000Z",
    ]) {
      const evidence = buildHomeRewardOpportunityEvidence({
        sourceStale: false,
        sourceFetchedAt,
        referenceTime: "2026-07-21T12:00:00.000Z",
        missedTransactions: [transaction],
      });
      expect(evidence).toMatchObject({
        sourceStale: true,
        homeEligibleTransactionCount: 0,
        reviewMerchantCount: 0,
      });
    }

    const boundaryEvidence = buildHomeRewardOpportunityEvidence({
      sourceStale: false,
      sourceFetchedAt: "2026-07-13T12:00:00.000Z",
      referenceTime: "2026-07-21T12:00:00.000Z",
      missedTransactions: [transaction],
    });
    expect(boundaryEvidence).toMatchObject({
      sourceStale: false,
      homeEligibleTransactionCount: 1,
      reviewMerchantCount: 1,
    });
  });

  it("summarizes activated offers and welcome bonuses for AI and audit decisions", () => {
    const context = buildRewardDecisionPromptContext({
      referenceDate: new Date("2026-06-07T12:00:00"),
      activeOffers: [
        {
          id: "offer-1",
          cardId: "card-1",
          cardName: "Freedom Unlimited",
          merchantName: "Target",
          category: "shopping",
          percentBack: 10,
          minSpend: 50,
          maxReward: 12,
          expiresAt: "2026-07-15",
          notes: "One use",
        },
      ],
      signupBonusProgress: [
        {
          bonus: {
            id: "bonus-1",
            cardId: "card-2",
            cardName: "Sapphire Preferred",
            rewardAmount: 60000,
            rewardCurrency: "CHASE_UR",
            spendRequired: 4000,
            endDate: "2026-07-01",
          },
          card: { id: "card-2", name: "Sapphire Preferred", institution: "Chase" },
          rewardValue: 900,
          remainingSpend: 1200,
          progressPct: 70,
          daysLeft: 63,
          requiredDailySpend: 19.05,
          bonusYield: 22.5,
          status: "on_track",
        } as never,
      ],
    });

    expect(context).toMatchObject({
      activeOfferCount: 1,
      activeWelcomeBonusCount: 1,
      offers: [
        expect.objectContaining({
          cardName: "Freedom Unlimited",
          target: "Target",
          benefit: "10% back",
          minSpend: 50,
          maxReward: 12,
        }),
      ],
      welcomeBonuses: [
        expect.objectContaining({
          cardName: "Sapphire Preferred",
          reward: "60,000 CHASE_UR",
          rewardValue: 900,
          spendRemaining: 1200,
          effectiveBonusYield: 22.5,
        }),
      ],
    });
    expect(context?.rankingInstruction).toContain("does not encourage unnecessary spending");
  });

  it("keeps target-reached and expired welcome bonuses out of active ranking value", () => {
    const context = buildRewardDecisionPromptContext({
      signupBonusProgress: [
        {
          bonus: {
            id: "bonus-complete",
            cardId: "card-1",
            cardName: "SavorOne",
            rewardAmount: 200,
            rewardCurrency: "CASH",
            spendRequired: 500,
            endDate: "2026-07-01",
          },
          card: { id: "card-1", name: "SavorOne", institution: "Capital One" },
          rewardValue: 200,
          remainingSpend: 0,
          progressPct: 100,
          daysLeft: 30,
          requiredDailySpend: 0,
          bonusYield: 40,
          status: "target_reached",
        } as never,
        {
          bonus: {
            id: "bonus-active",
            cardId: "card-2",
            cardName: "Freedom",
            rewardAmount: 200,
            rewardCurrency: "CASH",
            spendRequired: 500,
            endDate: "2026-08-01",
          },
          card: { id: "card-2", name: "Freedom", institution: "Chase" },
          rewardValue: 200,
          remainingSpend: 200,
          progressPct: 60,
          daysLeft: 60,
          requiredDailySpend: 3.34,
          bonusYield: 40,
          status: "on-track",
        } as never,
      ],
    });

    expect(context).toMatchObject({
      activeWelcomeBonusCount: 1,
      retiredWelcomeBonusCount: 1,
      welcomeBonuses: [expect.objectContaining({ cardName: "Freedom" })],
      retiredWelcomeBonuses: [expect.objectContaining({ cardName: "SavorOne", status: "target_reached" })],
    });
    expect(context?.rankingInstruction).toContain("Spend-target-reached or expired welcome bonus trackers are follow-up cleanup items");
  });

  it("hides expired, future, and fully used activated offers from Best Card ranking context", () => {
    const context = buildRewardDecisionPromptContext({
      referenceDate: new Date("2026-06-07T12:00:00"),
      activeOffers: [
        {
          id: "expires-today",
          cardId: "card-1",
          cardName: "Freedom Flex",
          merchantName: "Walgreens",
          percentBack: 10,
          maxReward: 10,
          expiresAt: "2026-06-07",
        },
        {
          id: "expired",
          cardId: "card-2",
          cardName: "SavorOne",
          merchantName: "G2A",
          percentBack: 8,
          maxReward: 12,
          expiresAt: "2026-06-06",
        },
        {
          id: "future",
          cardId: "card-3",
          cardName: "Blue Cash Everyday",
          merchantName: "H Mart",
          percentBack: 5,
          maxReward: 15,
          startsAt: "2026-06-08",
          expiresAt: "2026-06-30",
        },
        {
          id: "used",
          cardId: "card-4",
          cardName: "Prime Visa",
          merchantName: "Amazon",
          percentBack: 5,
          maxReward: 10,
          usedValue: 10,
          expiresAt: "2026-06-30",
        },
      ],
    });

    expect(context).toMatchObject({
      activeOfferCount: 1,
      offers: [expect.objectContaining({ cardName: "Freedom Flex", target: "Walgreens", expiresAt: "2026-06-07" })],
    });
    expect(context?.rankingInstruction).toContain("Expired or fully used activated offers are hidden");
  });

  it("gives Ask AI projected-vs-confirmed labels without turning checklist credit into purchase yield", () => {
    const context = buildRewardDecisionPromptContext({
      referenceDate: new Date("2026-07-20T12:00:00.000Z"),
      cardIncentives: [
        {
          id: "tracked-discover",
          definitionId: "incentive:discover-it-cash-back-cashback-match",
          kind: "earnings_match",
          cardId: "discover",
          cardName: "Discover it Cash Back",
          issuer: "Discover",
          status: "tracking",
          createdAt: "2026-07-13T20:00:00.000Z",
          updatedAt: "2026-07-13T20:00:00.000Z",
          accountOpenedAt: "2026-07-01",
          matchEndsAt: "2027-07-01",
          eligibilityConfirmedAt: "2026-07-13T20:00:00.000Z",
          projection: {
            estimatedValueUsd: 120,
            calculatedAt: "2026-07-13T20:00:00.000Z",
            label: "estimate",
          },
        },
        {
          id: "tracked-rise",
          definitionId: "incentive:chase-freedom-rise-autopay-25",
          kind: "task_chain",
          cardId: "rise",
          cardName: "Chase Freedom Rise",
          issuer: "Chase",
          status: "holding",
          createdAt: "2026-07-13T20:00:00.000Z",
          updatedAt: "2026-07-13T20:00:00.000Z",
          projection: {
            estimatedValueUsd: 25,
            calculatedAt: "2026-07-13T20:00:00.000Z",
            label: "estimate",
          },
        },
      ],
    });

    expect(context?.cardIncentives).toEqual([
      expect.objectContaining({
        cardName: "Discover it Cash Back",
        earnedNowLabel: "Earned now",
        projectedLabel: "Projected first-year match",
        issuerReportedLabel: "Issuer-reported",
        confirmedLabel: "Confirmed received",
        projectedValue: 120,
        confirmedValue: 0,
        purchaseProjectionEligible: true,
      }),
      expect.objectContaining({
        cardName: "Chase Freedom Rise",
        projectedLabel: "Projected checklist credit — not realized",
        projectedValue: 25,
        confirmedValue: 0,
        purchaseProjectionEligible: false,
      }),
    ]);
    expect(context?.rankingInstruction).toContain("Projected value is never realized");
    expect(context?.rankingInstruction).toContain("Never turn a fixed checklist credit into per-purchase yield");
  });
});
