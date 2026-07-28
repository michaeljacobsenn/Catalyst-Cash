import { describe, expect, it } from "vitest";

import { getPaywallConfig } from "../appConfig.js";
import { buildSignupBonusTermsFingerprint } from "../signupBonusEvidence.js";
import { buildValueProof } from "../valueProof/model";
import { qualifiesFoundMoneyProof } from "../valueProof/qualification";
import { buildPotentialOpportunities } from "./model";

const REFERENCE_DATE = "2026-07-21";

function rewardInput(totalDelta = 20) {
  return {
    totalMissedValue: totalDelta,
    missedTransactionCount: 8,
    lookbackDays: 90,
    reviewMerchantCount: 2,
    sourceStale: false,
    ruleEvidenceVerified: true,
    latestEvidenceAt: "2026-07-20",
    homeEligibleTransactionCount: 8,
    topReviewMerchants: [
      {
        merchantKey: "uber-eats",
        merchantName: "Uber Eats",
        totalDelta: totalDelta - 6,
        txnCount: 5,
        latestTransactionDate: "2026-07-20",
        transactionIds: ["uber-1", "uber-2", "uber-3", "uber-4", "uber-5"],
      },
      {
        merchantKey: "doordash",
        merchantName: "DoorDash",
        totalDelta: 6,
        txnCount: 3,
        latestTransactionDate: "2026-07-19",
        transactionIds: ["dash-1", "dash-2", "dash-3"],
      },
    ],
  };
}

function welcomeBonus({
  id = "bonus-1",
  cardName = "iCloud+ Card",
  rewardValue = 500,
  remainingSpend = 800,
  daysLeft = 12,
  endDate = "2026-08-02",
}: {
  id?: string;
  cardName?: string;
  rewardValue?: number;
  remainingSpend?: number;
  daysLeft?: number;
  endDate?: string;
} = {}) {
  const bonus = {
    id,
    cardId: `card-${id}`,
    cardName,
    rewardAmount: rewardValue,
    rewardCurrency: "CASH",
    spendRequired: Math.max(3_000, remainingSpend),
    startDate: "2026-05-01",
    endDate,
    sourceKind: "manual" as const,
    offerTermsSource: "user_approved" as const,
    deadlineSource: "user_confirmed" as const,
    userConfirmedAt: "2026-07-20",
    approvedTermsFingerprint: "",
  };
  bonus.approvedTermsFingerprint = buildSignupBonusTermsFingerprint(bonus);
  return {
    rewardValue,
    rewardValueEvidenceVerified: true,
    rewardValueSource: "cash" as const,
    remainingSpend,
    daysLeft,
    status: "on-track",
    dataStatus: "live",
    transactionScopeComplete: true,
    requiredDailySpend: remainingSpend / Math.max(1, daysLeft),
    manualSpent: 0,
    matchedTransactionCount: 2,
    latestEligibleTransactionDate: "2026-07-20",
    plannedSpendCoversRequirement: true,
    remainingPlannedEligibleSpend: remainingSpend,
    plannedSpendEvidenceStatus: "fresh",
    plannedSpendRecordedAt: "2026-07-20",
    plannedSpendValidThrough: endDate < "2026-08-03" ? endDate : "2026-08-03",
    effectiveStartDate: "2026-05-01",
    bonus,
    card: { id: `card-${id}`, name: cardName },
  };
}

function renewalOpportunity(overrides: Record<string, unknown> = {}) {
  return {
    id: "signal-renewal-1",
    kind: "price_hike",
    source: "worker",
    renewalId: "renewal-1",
    name: "YouTube TV",
    cadence: "monthly",
    annualDeltaCents: 12000,
    beforeCents: 120000,
    afterCents: 132000,
    detectedAt: "2026-07-18",
    confidence: "high",
    actionable: true,
    ...overrides,
  };
}

describe("potential opportunities model", () => {
  it("keeps every estimate out of realized value proof totals and qualification", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      missedRewards: rewardInput(42),
      signupBonusProgress: [welcomeBonus()],
      renewalSavingsOpportunities: [renewalOpportunity()],
      idleCash: {
        accounts: [{ id: "cash-1", accountType: "savings", balance: 5000, apy: 0.4, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" }],
      },
      isPro: true,
    });
    const realized = buildValueProof({ period: "ytd", referenceDate: REFERENCE_DATE });

    expect(potential.items.some((item) => (item.amountCents || 0) > 0)).toBe(true);
    expect(realized.totalFoundCents).toBe(0);
    expect(realized.foundLines).toEqual([]);
    expect(
      qualifiesFoundMoneyProof(
        { display: realized, loading: false, shouldDisplay: true, minDisplayCents: 500 },
        getPaywallConfig().proofThresholds
      )
    ).toBe(false);
  });

  it("requires material merchant-level reward evidence and ignores aggregate filler", () => {
    const weak = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: {
        totalMissedValue: 80,
        missedTransactionCount: 261,
        lookbackDays: 90,
        sourceStale: false,
        ruleEvidenceVerified: true,
        latestEvidenceAt: "2026-07-20",
        topReviewMerchants: [
          {
            merchantKey: "merchant-a",
            merchantName: "Merchant A",
            totalDelta: 9.99,
            txnCount: 1,
            latestTransactionDate: "2026-07-20",
          },
          {
            merchantKey: "merchant-b",
            merchantName: "Merchant B",
            totalDelta: 4.99,
            txnCount: 25,
            latestTransactionDate: "2026-07-20",
          },
        ],
      },
      isPro: true,
    });
    expect(weak.items).toEqual([]);

    const noBreakdown = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: {
        totalMissedValue: 80,
        missedTransactionCount: 261,
        sourceStale: false,
        latestEvidenceAt: "2026-07-20",
      },
      isPro: true,
    });
    expect(noBreakdown.items).toEqual([]);

    const material = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      cardSpendSuitability: "safe",
      missedRewards: {
        totalMissedValue: 20,
        missedTransactionCount: 47,
        lookbackDays: 90,
        sourceStale: false,
        ruleEvidenceVerified: true,
        latestEvidenceAt: "2026-07-20",
        topReviewMerchants: [
          {
            merchantKey: "ebay",
            merchantName: "eBay",
            totalDelta: 10,
            txnCount: 4,
            latestTransactionDate: "2026-07-20",
            transactionIds: ["ebay-1", "ebay-2", "ebay-3", "ebay-4"],
          },
          {
            merchantKey: "amazon",
            merchantName: "Amazon",
            totalDelta: 5,
            txnCount: 2,
            latestTransactionDate: "2026-07-19",
            transactionIds: ["amazon-1", "amazon-2"],
          },
          {
            merchantKey: "tiny-delta",
            merchantName: "Tiny Delta",
            totalDelta: 4.99,
            txnCount: 50,
            latestTransactionDate: "2026-07-20",
          },
        ],
      },
      isPro: true,
    });

    expect(material.items).toHaveLength(1);
    expect(material.items[0]).toMatchObject({
      sourceType: "missed_rewards",
      title: "Better Card Choices: eBay and 1 More",
      amountCents: 1500,
      amountLabel: "Estimated gap",
      amountSuffix: "/90d",
      observedAt: "2026-07-20",
      expiresAt: "2026-10-18",
      targetId: "amazon,ebay",
      merchantKeys: ["amazon", "ebay"],
      action: "review_best_card",
    });
    expect(material.items[0].detail).toContain("6 matched card uses");
    expect(material.items[0].detail).toContain("modeled gap");
    expect(JSON.stringify(material.items[0])).not.toContain("47");
    expect(JSON.stringify(material.items[0])).not.toContain("Tiny Delta");

    const unverifiedAggregate = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      cardSpendSuitability: "safe",
      missedRewards: {
        ...rewardInput(20),
        ruleEvidenceVerified: false,
      },
      isPro: true,
    });
    expect(unverifiedAggregate.items).toEqual([]);
  });

  it("discloses the Pro gate before a free user opens reward review", () => {
    const free = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: rewardInput(20),
      cardSpendSuitability: "safe",
      isPro: false,
    });

    expect(free.items[0]).toMatchObject({
      sourceType: "missed_rewards",
      action: "review_best_card",
      actionLabel: "See Pro details",
      title: "Card Reward Review Available",
      restricted: true,
    });
    expect(free.items[0]).not.toHaveProperty("amountCents");
    expect(free.items[0]).not.toHaveProperty("merchantKeys");
    expect(free.items[0]).not.toHaveProperty("targetId");
    expect(JSON.stringify(free.items[0])).not.toContain("Uber Eats");
    expect(JSON.stringify(free.items[0])).not.toContain("DoorDash");
  });

  it("suppresses card optimization under unsafe debt signals and stays neutral when safety is unknown", () => {
    const unsafe = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: rewardInput(20),
      cardSpendSuitability: "unsafe",
      isPro: true,
    });
    expect(unsafe.items).toEqual([]);

    const unknown = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: rewardInput(20),
      cardSpendSuitability: "unknown",
      isPro: true,
    });
    expect(unknown.items[0]).toMatchObject({
      sourceType: "missed_rewards",
      title: "Card Reward Evidence Needs Review",
      actionLabel: "Review Ledger rows",
      action: "review_best_card",
    });
    expect(unknown.items[0]).not.toHaveProperty("amountCents");
    expect(unknown.items[0].detail).toContain("safety are not verified");
    expect(unknown.items[0].detail).toContain("do not increase card spending");
    expect(JSON.stringify(unknown.items[0])).not.toContain("Better Card");
  });

  it("fails closed for stale or expired reward evidence", () => {
    const staleSource = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: { ...rewardInput(20), sourceStale: true },
      isPro: true,
    });
    expect(staleSource.items).toEqual([]);

    const expiredEvidence = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: {
        ...rewardInput(20),
        latestEvidenceAt: "2026-04-01",
        topReviewMerchants: rewardInput(20).topReviewMerchants.map((merchant) => ({
          ...merchant,
          latestTransactionDate: "2026-04-01",
        })),
      },
      isPro: true,
    });
    expect(expiredEvidence.items).toEqual([]);
  });

  it("never turns recurring bills or BNPL liabilities into Home opportunities", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      detectedSubscriptions: [
        { id: "subscription-1", name: "Streaming", amountCents: 1999 },
        { id: "bnpl-1", name: "Pay in 4", remainingAmountCents: 10000, evidenceLevel: "probable_bnpl" },
      ],
      isPro: true,
    } as never);

    expect(potential.items).toEqual([]);
    expect(JSON.stringify(potential)).not.toContain("subscription-1");
    expect(JSON.stringify(potential)).not.toContain("bnpl-1");
  });


  it("does not let a minimum reward gap displace a much larger idle-cash opportunity", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      maxItems: 3,
      missedRewards: rewardInput(15),
      signupBonusProgress: [welcomeBonus({ id: "bonus" })],
      cardSpendSuitability: "safe",
      renewalSavingsOpportunities: [renewalOpportunity()],
      idleCash: {
        accounts: [{ id: "cash-1", accountType: "savings", balance: 12500, apy: 0, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" }],
      },
      isPro: true,
    });

    expect(potential.items.map((item) => item.sourceType)).toContain("idle_cash");
    expect(potential.items.map((item) => item.sourceType)).not.toContain("missed_rewards");
  });

  it("expires stale and low-confidence signals while accepting absolute or relative materiality", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      renewalSavingsOpportunities: [
        renewalOpportunity({ id: "small", renewalId: "small", annualDeltaCents: 2499 }),
        renewalOpportunity({ id: "stale", detectedAt: "2026-04-01" }),
        renewalOpportunity({ id: "low", confidence: "low" }),
        renewalOpportunity({ id: "missing-confidence", confidence: null }),
        renewalOpportunity({ id: "shallow", renewalId: "shallow", annualDeltaCents: 5999, beforeCents: 200000, afterCents: 205999 }),
        renewalOpportunity({ id: "invalid-date", detectedAt: "2026-02-31" }),
        renewalOpportunity({ id: "relative", renewalId: "relative", annualDeltaCents: 3000, beforeCents: 30000, afterCents: 33000 }),
        renewalOpportunity({ id: "absolute", renewalId: "absolute", annualDeltaCents: 12000, beforeCents: 200000, afterCents: 212000 }),
      ],
      isPro: true,
    });

    expect(potential.items).toHaveLength(2);
    expect(potential.items.map((item) => item.targetId).sort()).toEqual(["absolute", "relative"]);
    expect(potential.items[0]).toMatchObject({
      sourceType: "renewal_savings",
      title: "Review the YouTube TV Price Increase",
      amountLabel: "Increase",
      amountSuffix: "/yr",
      observedAt: "2026-07-18",
      expiresAt: "2026-09-16",
      action: "review_renewal_savings",
    });
  });

  it("keeps bundle comparisons out of dashboard opportunities even when a caller marks one actionable", () => {
    const advisoryBundle = renewalOpportunity({
      id: "bundle-signal",
      kind: "bundle",
      renewalId: "bundle-target",
      name: "Media Bundle",
      annualDeltaCents: 8400,
      beforeCents: 50400,
      afterCents: 42000,
      actionable: false,
    });
    expect(buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      renewalSavingsOpportunities: [advisoryBundle],
      isPro: true,
    }).items).toEqual([]);

    const stillAdvisory = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      renewalSavingsOpportunities: [{ ...advisoryBundle, actionable: true }],
      isPro: true,
    });
    expect(stillAdvisory.items).toEqual([]);
  });

  it("keeps renewal identity stable when a worker signal ID changes", () => {
    const first = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      renewalSavingsOpportunities: [renewalOpportunity({ id: "worker-signal-a" })],
      isPro: true,
    });
    const second = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      renewalSavingsOpportunities: [renewalOpportunity({ id: "worker-signal-b" })],
      isPro: true,
    });

    expect(second.items[0]).toMatchObject({
      id: first.items[0].id,
      sourceKey: first.items[0].sourceKey,
      targetId: first.items[0].targetId,
    });
  });

});
