import { describe, expect, it } from "vitest";

import { buildSignupBonusTermsFingerprint } from "../signupBonusEvidence.js";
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
  cardName = "Travel Card",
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
    name: "Music",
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

describe("potential opportunities lifecycle and ranking", () => {
  it("limits the panel to three and diversifies only among economically close decisions", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      missedRewards: rewardInput(20),
      signupBonusProgress: [
        welcomeBonus({ id: "bonus-1", daysLeft: 12 }),
        welcomeBonus({ id: "bonus-2", daysLeft: 20, endDate: "2026-08-10" }),
      ],
      renewalSavingsOpportunities: [
        renewalOpportunity(),
        renewalOpportunity({ id: "renewal-2", renewalId: "renewal-2", name: "Video", annualDeltaCents: 9000 }),
      ],
      idleCash: {
        accounts: [{ id: "savings-1", accountType: "savings", balance: 10000, apy: 0.4, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" }],
      },
      cardSpendSuitability: "safe",
      isPro: true,
      maxItems: 99,
    });

    expect(potential.items).toHaveLength(3);
    expect(new Set(potential.items.map((item) => item.sourceType)).size).toBeGreaterThanOrEqual(2);
    expect(potential.items.every((item) => (item.rankFactors?.expectedValueCents || 0) > 0)).toBe(true);
    expect(potential.sourceCountBucket).toBe("2-3");
  });

  it("backfills the next-best item only after selecting distinct sources", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        welcomeBonus({ id: "urgent", endDate: "2026-07-23" }),
        welcomeBonus({ id: "next", endDate: "2026-08-02" }),
      ],
      renewalSavingsOpportunities: [
        renewalOpportunity({ id: "renewal-a", renewalId: "renewal-a" }),
        renewalOpportunity({ id: "renewal-b", renewalId: "renewal-b", name: "Video" }),
      ],
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(potential.items).toHaveLength(3);
    expect(potential.items[0]?.sourceKey).toBe("welcome-bonus:urgent");
    expect(potential.items.some((item) => item.sourceType === "renewal_savings")).toBe(true);
    expect(potential.items.some((item) => item.sourceKey === "welcome-bonus:next")).toBe(true);
  });

  it("snoozes a stable source family even when its evidence instance changes", () => {
    const baseInput = {
      referenceDate: REFERENCE_DATE,
      referenceTime: "2026-07-21T12:00:00.000Z",
      missedRewards: rewardInput(20),
      isPro: true,
    };
    const before = buildPotentialOpportunities(baseInput);
    const snoozedId = before.items[0].id;
    const snoozedSourceKey = before.items[0].sourceKey;
    const snooze = {
      sourceKey: snoozedSourceKey,
      resumeAt: "2026-08-20",
    };

    const hidden = buildPotentialOpportunities({ ...baseInput, snoozes: [snooze] });
    expect(hidden.items).toEqual([]);
    expect(hidden.dismissedItems[0]).toMatchObject({
      id: snoozedId,
      snoozedUntil: "2026-08-20",
    });
    expect(hidden.dismissedCount).toBe(1);

    const changedEvidence = buildPotentialOpportunities({
      ...baseInput,
      missedRewards: rewardInput(31),
      snoozes: [snooze],
    });
    expect(changedEvidence.items).toEqual([]);
    expect(changedEvidence.dismissedItems).toHaveLength(1);
    expect(changedEvidence.dismissedItems[0].id).not.toBe(snoozedId);
    expect(changedEvidence.dismissedItems[0].sourceKey).toBe(snoozedSourceKey);
    expect(changedEvidence.dismissedItems[0].targetId).toBe(before.items[0].targetId);

    const resumed = buildPotentialOpportunities({
      ...baseInput,
      referenceDate: "2026-08-20",
      referenceTime: "2026-08-20T12:00:00.000Z",
      snoozes: [snooze],
    });
    expect(resumed.items).toHaveLength(1);
    expect(resumed.dismissedItems).toEqual([]);
  });

  it("invalidates a snooze when a revised deadline now expires before its resume time", () => {
    const laterDeadline = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      referenceTime: "2026-07-21T12:00:00.000Z",
      signupBonusProgress: [welcomeBonus({ endDate: "2026-08-10", daysLeft: 20 })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    const snooze = {
      sourceKey: laterDeadline.items[0]?.sourceKey,
      resumeAt: "2026-08-05T12:00:00.000Z",
    };
    expect(buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      referenceTime: "2026-07-21T12:00:00.000Z",
      signupBonusProgress: [welcomeBonus({ endDate: "2026-08-10", daysLeft: 20 })],
      cardSpendSuitability: "safe",
      isPro: true,
      snoozes: [snooze],
    }).dismissedItems).toHaveLength(1);

    const revisedEarlier = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      referenceTime: "2026-07-21T12:00:00.000Z",
      signupBonusProgress: [welcomeBonus({ endDate: "2026-07-25", daysLeft: 4 })],
      cardSpendSuitability: "safe",
      isPro: true,
      snoozes: [snooze],
    });
    expect(revisedEarlier.items).toHaveLength(1);
    expect(revisedEarlier.dismissedItems).toEqual([]);

    const resumeBeforeExpiry = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      referenceTime: "2026-07-21T12:00:00.000Z",
      signupBonusProgress: [welcomeBonus({ endDate: "2026-08-08", daysLeft: 18 })],
      cardSpendSuitability: "safe",
      isPro: true,
      snoozes: [snooze],
    });
    expect(resumeBeforeExpiry.items).toEqual([]);
    expect(resumeBeforeExpiry.dismissedItems).toHaveLength(1);
  });

  it("keeps a later-today snooze active through the candidate's final local day", () => {
    const resumeAt = new Date(2026, 6, 21, 22, 0, 0, 0).toISOString();
    const sourceKey = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [welcomeBonus({ endDate: REFERENCE_DATE, daysLeft: 1 })],
      cardSpendSuitability: "safe",
      isPro: true,
    }).items[0]?.sourceKey;
    const result = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      referenceTime: new Date(2026, 6, 21, 12, 0, 0, 0).toISOString(),
      signupBonusProgress: [welcomeBonus({ endDate: REFERENCE_DATE, daysLeft: 1 })],
      cardSpendSuitability: "safe",
      isPro: true,
      snoozes: [{ sourceKey, resumeAt }],
    });
    expect(result.items).toEqual([]);
    expect(result.dismissedItems[0]?.snoozedUntil).toBe(resumeAt);
  });

  it("hides an exact not-relevant evidence instance but resurfaces materially changed evidence", () => {
    const baseInput = {
      referenceDate: REFERENCE_DATE,
      missedRewards: rewardInput(20),
      isPro: true,
    };
    const before = buildPotentialOpportunities(baseInput);
    const disposition = {
      id: before.items[0]?.id,
      sourceKey: before.items[0]?.sourceKey,
      status: "not_relevant",
      expiresAt: "2026-07-21T13:00:00.000Z",
    };
    const hidden = buildPotentialOpportunities({ ...baseInput, dispositions: [disposition] });
    expect(hidden.items).toEqual([]);
    expect(hidden.notRelevantItems).toEqual([before.items[0]]);

    const changed = buildPotentialOpportunities({
      ...baseInput,
      missedRewards: rewardInput(31),
      dispositions: [disposition],
    });
    expect(changed.items).toHaveLength(1);
    expect(changed.items[0]?.id).not.toBe(disposition.id);
    expect(changed.notRelevantItems).toEqual([]);

    const expired = buildPotentialOpportunities({
      ...baseInput,
      referenceTime: "2026-07-21T13:00:00.000Z",
      dispositions: [disposition],
    });
    expect(expired.items).toEqual([before.items[0]]);
    expect(expired.notRelevantItems).toEqual([]);
  });

  it("resumes timestamp snoozes on the user's local calendar day", () => {
    const localResume = new Date(2026, 7, 20, 22, 0, 0, 0).toISOString();
    const sourceKey = buildPotentialOpportunities({
      referenceDate: "2026-08-19",
      missedRewards: rewardInput(20),
      isPro: true,
    }).items[0]?.sourceKey;
    const snooze = { sourceKey, resumeAt: localResume };

    const before = buildPotentialOpportunities({
      referenceDate: "2026-08-19",
      missedRewards: rewardInput(20),
      snoozes: [snooze],
      isPro: true,
    });
    expect(before.items).toEqual([]);

    const resumed = buildPotentialOpportunities({
      referenceDate: "2026-08-20",
      missedRewards: rewardInput(20),
      snoozes: [snooze],
      isPro: true,
    });
    expect(resumed.items).toHaveLength(1);
  });

  it("keeps a same-day snooze hidden until its exact resume instant", () => {
    const sourceKey = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: rewardInput(20),
      isPro: true,
    }).items[0]?.sourceKey;
    const snooze = {
      sourceKey,
      resumeAt: "2026-07-21T12:15:00.000Z",
    };
    const beforeResume = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      referenceTime: "2026-07-21T12:00:00.000Z",
      missedRewards: rewardInput(20),
      snoozes: [snooze],
      isPro: true,
    });
    expect(beforeResume.items).toEqual([]);
    expect(beforeResume.dismissedItems[0]?.snoozedUntil).toBe(snooze.resumeAt);

    const afterResume = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      referenceTime: "2026-07-21T12:16:00.000Z",
      missedRewards: rewardInput(20),
      snoozes: [snooze],
      isPro: true,
    });
    expect(afterResume.items).toHaveLength(1);
    expect(afterResume.dismissedItems).toEqual([]);
  });

  it("resurfaces a materially different reward target while keeping the same cohort snoozed", () => {
    const base = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: rewardInput(20),
      isPro: true,
    });
    const snooze = {
      sourceKey: base.items[0]?.sourceKey,
      resumeAt: "2026-08-20",
    };
    const changedTarget = rewardInput(30);
    changedTarget.topReviewMerchants = [
      {
        merchantKey: "best-buy",
        merchantName: "Best Buy",
        totalDelta: 30,
        txnCount: 2,
        latestTransactionDate: "2026-07-20",
        transactionIds: ["best-buy-1", "best-buy-2"],
      },
    ];

    const resurfaced = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      missedRewards: changedTarget,
      snoozes: [snooze],
      isPro: true,
    });

    expect(resurfaced.items).toHaveLength(1);
    expect(resurfaced.items[0]?.targetId).toBe("best-buy");
    expect(resurfaced.items[0]?.sourceKey).not.toBe(snooze.sourceKey);
  });

  it("applies snoozing before source diversity so the next valid item can surface", () => {
    const input = {
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        welcomeBonus({ id: "urgent", daysLeft: 2, endDate: "2026-07-23" }),
        welcomeBonus({ id: "next", daysLeft: 12, endDate: "2026-08-02" }),
      ],
      cardSpendSuitability: "safe" as const,
      isPro: true,
    };
    const before = buildPotentialOpportunities(input);
    expect(before.items[0].sourceKey).toBe("welcome-bonus:urgent");

    const after = buildPotentialOpportunities({
      ...input,
      snoozes: [{ sourceKey: "welcome-bonus:urgent", resumeAt: "2026-07-22T12:00:00.000Z" }],
    });
    expect(after.items[0].sourceKey).toBe("welcome-bonus:next");
    expect(after.dismissedItems[0].sourceKey).toBe("welcome-bonus:urgent");
  });

  it("keeps an explicitly restored lower-ranked opportunity visible under the three-slot cap", () => {
    const input = {
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        welcomeBonus({ id: "urgent", daysLeft: 2, endDate: "2026-07-23" }),
        welcomeBonus({ id: "next", daysLeft: 12, endDate: "2026-08-02" }),
      ],
      renewalSavingsOpportunities: [
        renewalOpportunity({ id: "renewal-a", renewalId: "renewal-a" }),
        renewalOpportunity({ id: "renewal-b", renewalId: "renewal-b", name: "Video" }),
      ],
      cardSpendSuitability: "safe" as const,
      isPro: true,
    };
    const ranked = buildPotentialOpportunities(input);
    const hiddenCandidate = "renewal-savings:price_hike:renewal-b";
    expect(ranked.items.some((item) => item.sourceKey === hiddenCandidate)).toBe(false);

    const restored = buildPotentialOpportunities({ ...input, pinnedSourceKey: hiddenCandidate });
    expect(restored.items).toHaveLength(3);
    expect(restored.items[0]?.sourceKey).toBe(hiddenCandidate);
  });

  it("redacts idle-cash details for free users without leaking exact account data", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      idleCash: {
        accounts: [{ id: "private-savings-id", accountType: "savings", balance: 10000, apy: 0.4, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" }],
      },
      isPro: false,
    });

    expect(potential.items[0]).toMatchObject({
      sourceType: "idle_cash",
      title: "Savings Rate Gap Worth Reviewing",
      detail: "$250-$500/yr gross pre-tax annual estimate after a conservative standard FDIC coverage cap; exact account and benchmark details require Pro.",
      restricted: true,
      action: "unlock_detection",
    });
    expect(potential.items[0].amountCents).toBeUndefined();
    expect(JSON.stringify(potential.items[0])).not.toContain("private-savings-id");
  });

  it("carries the official benchmark URL only with the detailed Pro rate signal", () => {
    const input = {
      referenceDate: "2026-07-22",
      idleCash: {
        accounts: [{ id: "savings-1", accountType: "savings", balance: 10000, apy: 0.4, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" }],
      },
    };
    const pro = buildPotentialOpportunities({ ...input, isPro: true });
    const free = buildPotentialOpportunities({ ...input, isPro: false });

    expect(pro.items[0]?.sourceUrl).toMatch(/^https:\/\//);
    expect(free.items[0]?.sourceUrl).toBeUndefined();
  });

  it("excludes demo and test data at the model boundary", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      excludeDemo: true,
      missedRewards: rewardInput(100),
      signupBonusProgress: [welcomeBonus()],
      renewalSavingsOpportunities: [renewalOpportunity()],
      isPro: true,
    });

    expect(potential.excludedDemo).toBe(true);
    expect(potential.items).toEqual([]);
    expect(potential.dismissedItems).toEqual([]);
    expect(potential.notRelevantItems).toEqual([]);
    expect(potential.sourceTypes).toEqual([]);
    expect(potential.sourceCountBucket).toBe("0");
  });
});
