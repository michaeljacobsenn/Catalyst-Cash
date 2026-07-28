import { describe, expect, it } from "vitest";

import { buildSignupBonusTermsFingerprint } from "../signupBonusEvidence.js";
import { VALUATIONS, VALUATIONS_METADATA } from "../rewardsCatalog.js";
import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import { buildPotentialOpportunities } from "./model";

const REFERENCE_DATE = "2026-07-21";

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

function withBonusOverrides<T extends ReturnType<typeof welcomeBonus>>(
  progress: T,
  overrides: Partial<T["bonus"]>
) {
  const bonus = { ...progress.bonus, ...overrides };
  bonus.approvedTermsFingerprint = buildSignupBonusTermsFingerprint(bonus);
  return { ...progress, bonus };
}

describe("potential opportunity welcome bonus candidates", () => {
  it("shows only actionable welcome bonuses and labels reward value, never required spend", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [{
        ...welcomeBonus({ rewardValue: 300, remainingSpend: 900 }),
        rewardValueSourceUrl: "https://issuer.example/reward-value",
        bonus: {
          ...welcomeBonus({ rewardValue: 300, remainingSpend: 900 }).bonus,
          catalogSourceUrl: "https://issuer.example/offer-terms",
        },
      }],
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(potential.items[0]).toMatchObject({
      id: expect.stringMatching(/^welcome-bonus:bonus-1:/),
      sourceType: "welcome_bonus",
      title: "Review the iCloud+ Card Bonus Deadline",
      amountCents: 30000,
      amountLabel: "Estimated bonus value",
      expiresAt: "2026-08-02",
      targetId: "bonus-1",
      action: "review_bonus_plan",
      evidenceLinks: [
        { label: "Offer Terms Source", url: "https://issuer.example/offer-terms" },
        { label: "Reward Value Source", url: "https://issuer.example/reward-value" },
      ],
    });
    expect(potential.items[0].detail).toContain("13 days left");
    expect(potential.items[0].detail).toContain("$900 remaining");
    expect(potential.items[0].detail).toContain("Do not spend extra");
    expect(potential.items[0].amountCents).not.toBe(90000);

    const deadlineToday = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        welcomeBonus({ id: "deadline-today", endDate: REFERENCE_DATE }),
      ],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(deadlineToday.items[0]?.detail).toContain("Deadline is today");
    expect(deadlineToday.items[0]?.detail).not.toContain("0 days left");

    const incompleteEvidence = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        { ...welcomeBonus(), bonus: { id: "missing-deadline" } },
        { ...welcomeBonus({ id: "zero-reward" }), rewardValue: 0 },
        { ...welcomeBonus({ id: "finished" }), remainingSpend: 0 },
        welcomeBonus({ id: "invalid-date", endDate: "2026-02-31" }),
      ],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(incompleteEvidence.items).toEqual([]);

    const pointsBonus = welcomeBonus({ id: "points", rewardValue: 750 });
    const unverifiedNonCash = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [withBonusOverrides(pointsBonus, { rewardCurrency: "CHASE_UR" })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(unverifiedNonCash.items).toEqual([]);

    const craftedCustom = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [withBonusOverrides({
        ...pointsBonus,
        rewardValueEvidenceVerified: true,
        rewardValueSource: "custom",
      }, { rewardCurrency: "CHASE_UR" })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(craftedCustom.items).toEqual([]);

    const rewardAmount = 60_000;
    const catalogValue = Math.round(((rewardAmount * VALUATIONS.FLYING_BLUE) / 100) * 100) / 100;
    const nonCash = buildPotentialOpportunities({
      referenceDate: "2026-07-27",
      signupBonusProgress: [withBonusOverrides({
        ...pointsBonus,
        rewardValue: catalogValue,
        rewardValueEvidenceVerified: true,
        rewardValueSource: "catalog",
        rewardValueSourceUrl: VALUATIONS_METADATA.FLYING_BLUE.source,
        rewardValueReviewedAt: VALUATIONS_METADATA.FLYING_BLUE.reviewedAt,
      }, { rewardAmount, rewardCurrency: "FLYING_BLUE" })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(nonCash.items).toEqual([]);

    const dollarBonus = welcomeBonus({ id: "dollars", rewardValue: 300 });
    const usd = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [withBonusOverrides(dollarBonus, { rewardCurrency: "USD" })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(usd.items[0]?.amountLabel).toBe("Estimated bonus value");
    expect(usd.items[0]?.detail).not.toContain("may differ at redemption");
  });

  it("rejects stale or unsupported bonus progress and down-ranks infeasible deadlines", () => {
    const unsupported = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        { ...welcomeBonus({ id: "stale-cache" }), dataStatus: "cached", cachedAt: "2026-07-01" },
        { ...welcomeBonus({ id: "stale-partial-cache" }), dataStatus: "partial", cachedAt: "2026-07-01" },
        { ...welcomeBonus({ id: "missing-progress" }), dataStatus: "missing", manualSpent: 0 },
      ],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(unsupported.items).toEqual([]);

    const ranked = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        {
          ...welcomeBonus({ id: "at-risk", rewardValue: 1000, remainingSpend: 2000, endDate: "2026-07-22" }),
          status: "behind",
          requiredDailySpend: 2000,
        },
        welcomeBonus({ id: "feasible", rewardValue: 200, remainingSpend: 400, endDate: "2026-08-02" }),
        {
          ...welcomeBonus({ id: "manual", rewardValue: 150, remainingSpend: 200, endDate: "2026-08-05" }),
          dataStatus: "missing",
          manualSpent: 300,
          effectiveStartDate: null,
        },
      ],
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(ranked.items[0].sourceKey).toBe("welcome-bonus:at-risk");
    const atRisk = ranked.items.find((item) => item.sourceKey === "welcome-bonus:at-risk");
    expect(atRisk?.title).toBe("Bonus Deadline at Risk: iCloud+ Card");
    expect(atRisk?.detail).toContain("planned purchases only");
    expect(ranked.items.find((item) => item.sourceKey === "welcome-bonus:manual")).toMatchObject({
      title: "Review the iCloud+ Card Bonus Status",
    });
    expect(ranked.items.find((item) => item.sourceKey === "welcome-bonus:manual")?.detail).toContain(
      "Manual progress only"
    );

    const freshPartial = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [{
        ...welcomeBonus({ id: "fresh-partial", rewardValue: 150, remainingSpend: 300, endDate: "2026-08-05" }),
        dataStatus: "partial",
        cachedAt: "2026-07-20",
      }],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(freshPartial.items[0]?.detail).toContain(
      "progress cached 2026-07-20"
    );
    expect(freshPartial.items[0]?.detail).not.toContain("/day");
  });

  it("prioritizes deadline urgency within a source rather than raw welcome-bonus value", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        welcomeBonus({ id: "far-large", rewardValue: 1000, daysLeft: 60, endDate: "2026-09-19" }),
        welcomeBonus({ id: "urgent", rewardValue: 200, daysLeft: 2, endDate: "2026-07-23" }),
      ],
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(potential.items[0].sourceKey).toBe("welcome-bonus:urgent");
    expect(potential.items.map((item) => item.sourceKey)).toEqual([
      "welcome-bonus:urgent",
    ]);
  });

  it.each(["unknown", "unsafe"] as const)(
    "keeps bonus tracking neutral and removes spend guidance when suitability is %s",
    (cardSpendSuitability) => {
      const potential = buildPotentialOpportunities({
        referenceDate: REFERENCE_DATE,
        signupBonusProgress: [{
          ...welcomeBonus({ rewardValue: 1000, remainingSpend: 2000, endDate: "2026-07-22" }),
          status: "behind",
          requiredDailySpend: 2000,
        }],
        cardSpendSuitability,
        isPro: true,
      });

      expect(potential.items[0]).toMatchObject({
        title: "Review the iCloud+ Card Bonus Status",
        actionLabel: "Review bonus status",
      });
      expect(potential.items[0]).not.toHaveProperty("amountCents");
      expect(potential.items[0]?.detail).toContain("not recommending extra spending");
      expect(potential.items[0]?.detail).not.toContain("/day");
      expect(potential.items[0]?.detail).not.toContain("$2,000 remaining");
    }
  );

  it("never trusts a coverage boolean without current, internally consistent plan evidence", () => {
    const forged = welcomeBonus({ rewardValue: 1000, remainingSpend: 2000, endDate: "2026-07-22" });
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [{
        ...forged,
        plannedSpendEvidenceStatus: "unverified",
        plannedSpendRecordedAt: null,
        plannedSpendValidThrough: null,
        remainingPlannedEligibleSpend: null,
        plannedSpendCoversRequirement: true,
        status: "behind",
      }],
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(potential.items[0]).toMatchObject({
      title: "Review the iCloud+ Card Bonus Status",
      actionLabel: "Review bonus status",
    });
    expect(potential.items[0]).not.toHaveProperty("amountCents");
    expect(potential.items[0]?.detail).not.toContain("/day");
  });

  it("never emits a monetary opportunity when reward currency is missing", () => {
    const forged = welcomeBonus({ rewardValue: 1000, remainingSpend: 2000 });
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [{
        ...forged,
        bonus: { ...forged.bonus, rewardCurrency: "" },
        rewardValueEvidenceVerified: true,
        rewardValueSource: "cash",
      }],
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(potential.items).toEqual([]);
  });

  it("rejects trivial, low-yield, and far-future welcome-bonus filler", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [
        welcomeBonus({ id: "trivial", rewardValue: 1, remainingSpend: 20 }),
        welcomeBonus({ id: "low-yield", rewardValue: 50, remainingSpend: 4000 }),
        welcomeBonus({
          id: "far-future",
          rewardValue: 500,
          remainingSpend: 1000,
          daysLeft: 180,
          endDate: "2027-01-17",
        }),
      ],
      isPro: true,
    });

    expect(potential.items).toEqual([]);
  });

  it("requires user-confirmed deadlines and fresh catalog evidence", () => {
    const base = welcomeBonus();
    const unconfirmed = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [withBonusOverrides(base, { deadlineSource: "unknown" })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(unconfirmed.items).toEqual([]);

    const staleCatalog = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [withBonusOverrides(base, {
          sourceKind: "catalog",
          reviewedAt: "2026-01-01",
      })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(staleCatalog.items).toEqual([]);

    const freshCatalog = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [withBonusOverrides(base, {
          sourceKind: "catalog",
          reviewedAt: "2026-07-20",
          catalogSourceUrl: "https://issuer.example/offer",
          catalogVersion: "2026-07-20.1",
          catalogTermsFingerprint: "sb1-fedcba9876543210",
      })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    expect(freshCatalog.items).toHaveLength(1);
  });

  it("versions Not Relevant IDs when material bonus evidence changes", () => {
    const before = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [welcomeBonus({ remainingSpend: 900 })],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    const hidden = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [welcomeBonus({ remainingSpend: 900 })],
      cardSpendSuitability: "safe",
      isPro: true,
      dispositions: [{
        id: before.items[0]?.id,
        sourceKey: before.items[0]?.sourceKey,
        status: "not_relevant",
        expiresAt: "2026-08-21T12:00:00.000Z",
      }],
    });
    expect(hidden.items).toEqual([]);

    const changed = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [welcomeBonus({ remainingSpend: 500 })],
      cardSpendSuitability: "safe",
      isPro: true,
      dispositions: [{
        id: before.items[0]?.id,
        sourceKey: before.items[0]?.sourceKey,
        status: "not_relevant",
        expiresAt: "2026-08-21T12:00:00.000Z",
      }],
    });
    expect(changed.items[0]?.sourceKey).toBe(before.items[0]?.sourceKey);
    expect(changed.items[0]?.id).not.toBe(before.items[0]?.id);
  });

  it("keeps Not Relevant identity stable across freshness-only bonus observations", () => {
    const beforeProgress = welcomeBonus({ remainingSpend: 900 });
    const refreshedProgress = {
      ...beforeProgress,
      latestEligibleTransactionDate: "2026-07-21",
      plannedSpendRecordedAt: "2026-07-21",
    };
    const before = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [beforeProgress],
      cardSpendSuitability: "safe",
      isPro: true,
    });
    const refreshed = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [refreshedProgress],
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(refreshed.items[0]?.id).toBe(before.items[0]?.id);
  });

  it("creates a bounded no-value payout follow-up and removes it after confirmation", () => {
    const base = welcomeBonus({ id: "payout", cardName: "Travel Card", remainingSpend: 0 });
    const targetReached = {
      ...base,
      status: "target_reached" as const,
      remainingSpend: 0,
      totalSpend: base.bonus.spendRequired,
      progressPct: 100,
    };
    const pending = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [targetReached],
      cardSpendSuitability: "unknown",
      isPro: true,
    });

    expect(pending.items).toEqual([
      expect.objectContaining({
        sourceKey: "welcome-bonus-payout:payout",
        sourceType: "welcome_bonus",
        title: "Confirm the Travel Card Bonus Payout",
        actionLabel: "Confirm Payout",
        action: "confirm_bonus_payout",
        targetId: "payout",
        expiresAt: "2026-11-30",
      }),
    ]);
    expect(pending.items[0]).not.toHaveProperty("amountCents");
    expect(pending.items[0]?.detail).toContain("no payout is counted in Value Proof");

    const confirmedAt = "2026-07-21T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: base.bonus.id,
      cardId: base.bonus.cardId,
      rewardCurrency: base.bonus.rewardCurrency,
      startDate: base.bonus.startDate,
      postedRewardAmount: base.bonus.rewardAmount,
      postedAt: REFERENCE_DATE,
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: {
        valueUsd: base.bonus.rewardAmount,
        centsPerPoint: 100,
        source: "cash",
        valuedAt: confirmedAt,
      },
    });
    expect(payoutEvidence).toBeTruthy();
    const confirmed = buildPotentialOpportunities({
      referenceDate: REFERENCE_DATE,
      signupBonusProgress: [{
        ...targetReached,
        bonus: { ...targetReached.bonus, payoutEvidence },
      }],
      isPro: true,
    });
    expect(confirmed.items).toEqual([]);

    const stale = buildPotentialOpportunities({
      referenceDate: "2026-12-01",
      signupBonusProgress: [targetReached],
      isPro: true,
    });
    expect(stale.items).toEqual([]);
  });
});
