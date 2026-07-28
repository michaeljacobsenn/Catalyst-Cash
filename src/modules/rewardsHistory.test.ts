import { describe, expect, it } from "vitest";

import {
  buildSignupBonusHistoryEntry,
  normalizeSignupBonusHistory,
  restoreExpiredSignupBonus,
  saveSignupBonusHistory,
} from "./rewardsHistory.js";
import { VALUATIONS, VALUATIONS_METADATA } from "./rewardsCatalog.js";
import { buildSignupBonusPayoutEvidence } from "./signupBonusPayoutEvidence.js";
import type { SignupBonusProgress } from "./signupBonuses.js";

function progress(status: SignupBonusProgress["status"]): SignupBonusProgress {
  return {
    bonus: {
      id: "bonus-1",
      cardId: "card-1",
      cardName: "Travel Card",
      rewardAmount: 60_000,
      rewardCurrency: "CHASE_UR",
      spendRequired: 4_000,
      startDate: "2026-04-01",
      endDate: "2026-07-01",
      manualSpent: 1_500,
    },
    card: null,
    trackedSpend: 0,
    manualSpent: 1_500,
    manualSpendReconciliation: "unverified",
    postWindowRefundAmount: 0,
    plannedEligibleSpend: null,
    remainingPlannedEligibleSpend: null,
    plannedSpendEvidenceStatus: "none",
    plannedSpendRecordedAt: null,
    plannedSpendValidThrough: null,
    plannedSpendCoversRequirement: null,
    totalSpend: 1_500,
    remainingSpend: 2_500,
    progressPct: 37.5,
    effectiveStartDate: null,
    daysLeft: -14,
    requiredDailySpend: 0,
    rewardValue: 750,
    rewardValueEvidenceVerified: true,
    rewardValueSource: "custom",
    rewardValueSourceUrl: null,
    rewardValueReviewedAt: null,
    bonusYield: 18.75,
    matchedTransactionCount: 0,
    latestEligibleTransactionDate: null,
    transactionScopeComplete: false,
    dataStatus: "live",
    status,
  };
}

describe("rewards history model", () => {
  it("archives only terminal bonus states with an explicit event timestamp", () => {
    expect(buildSignupBonusHistoryEntry({
      progress: progress("on-track"),
      cardName: "Travel Card",
      archivedAt: "2026-07-15T12:00:00.000Z",
    })).toBeNull();

    expect(buildSignupBonusHistoryEntry({
      progress: progress("expired"),
      cardName: "Travel Card",
      archivedAt: "2026-07-15T12:00:00.000Z",
    })).toMatchObject({
      bonusId: "bonus-1",
      status: "expired",
      totalSpend: 1_500,
      remainingSpend: 2_500,
      archivedAt: "2026-07-15T12:00:00.000Z",
      completedAt: null,
      expiredAt: "2026-07-01T00:00:00.000Z",
      rewardValue: 750,
      rewardValueEvidenceVerified: false,
      rewardValueSource: "custom",
    });

    expect(buildSignupBonusHistoryEntry({
      progress: progress("target_reached"),
      cardName: "Travel Card",
      archivedAt: "2026-07-15T12:00:00.000Z",
    })).toMatchObject({
      bonusId: "bonus-1",
      status: "target_reached",
      archivedAt: "2026-07-15T12:00:00.000Z",
      completedAt: null,
      expiredAt: null,
    });
  });

  it("copies valid payout evidence without treating archive time as completion time", () => {
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-1",
      cardId: "card-1",
      rewardCurrency: "CHASE_UR",
      startDate: "2026-04-01",
      postedRewardAmount: 60_000,
      postedAt: "2026-07-10",
      confirmedAt: "2026-07-12T12:00:00.000Z",
      referenceTime: "2026-07-12T12:01:00.000Z",
      valuation: {
        valueUsd: 750,
        centsPerPoint: 1.25,
        source: "custom",
        valuedAt: "2026-07-12T11:59:00.000Z",
      },
    });
    expect(payoutEvidence).toBeTruthy();
    const completed = progress("target_reached");
    completed.bonus.payoutEvidence = payoutEvidence;
    const archived = buildSignupBonusHistoryEntry({
      progress: completed,
      cardName: "Travel Card",
      archivedAt: "2026-07-15T12:00:00.000Z",
    });

    expect(archived).toMatchObject({
      startDate: "2026-04-01",
      completedAt: null,
      archivedAt: "2026-07-15T12:00:00.000Z",
      payoutEvidence: {
        postedRewardAmount: 60_000,
        postedAt: "2026-07-10",
        confirmedAt: "2026-07-12T12:00:00.000Z",
        valuation: { valueUsd: 750, source: "custom" },
      },
    });
    expect(normalizeSignupBonusHistory([archived])[0]?.payoutEvidence).toEqual(payoutEvidence);
    expect(normalizeSignupBonusHistory([{
      ...archived,
      payoutEvidence: { ...payoutEvidence, postedRewardAmount: 61_000 },
    }])[0]?.payoutEvidence).toBeUndefined();
  });

  it("retains a payout confirmed after the tracker was archived", () => {
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-1",
      cardId: "card-1",
      rewardCurrency: "CHASE_UR",
      startDate: "2026-04-01",
      postedRewardAmount: 60_000,
      postedAt: "2026-07-19",
      confirmedAt: "2026-07-20T12:00:00.000Z",
      referenceTime: "2026-07-20T12:01:00.000Z",
      valuation: null,
    });
    expect(payoutEvidence).toBeTruthy();

    const normalized = normalizeSignupBonusHistory([{
      bonusId: "bonus-1",
      cardId: "card-1",
      cardName: "Travel Card",
      rewardAmount: 60_000,
      rewardCurrency: "CHASE_UR",
      spendRequired: 4_000,
      totalSpend: 4_000,
      remainingSpend: 0,
      progressPct: 100,
      status: "target_reached",
      startDate: "2026-04-01",
      archivedAt: "2026-07-15T12:00:00.000Z",
      payoutEvidence,
    }]);

    expect(normalized[0]?.payoutEvidence).toEqual(payoutEvidence);
  });

  it("normalizes legacy archive data and rejects duplicates or unsupported statuses", () => {
    const normalized = normalizeSignupBonusHistory([
      {
        bonusId: "bonus-1",
        cardId: "card-1",
        cardName: "Travel Card",
        rewardAmount: "60000",
        rewardCurrency: "chase_ur",
        rewardValue: "750",
        spendRequired: "4000",
        totalSpend: "1500",
        remainingSpend: "2500",
        progressPct: "37.5",
        status: "expired",
        archivedAt: "2026-07-15T12:00:00Z",
      },
      {
        bonusId: "bonus-legacy-complete",
        cardId: "card-2",
        status: "completed",
        archivedAt: "2026-07-14T12:00:00Z",
        completedAt: "2026-07-14T12:00:00Z",
      },
      { bonusId: "bonus-1", status: "expired", archivedAt: "2026-07-16T12:00:00Z" },
      { bonusId: "bonus-2", status: "tracking", archivedAt: "2026-07-16T12:00:00Z" },
    ]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toMatchObject({
      bonusId: "bonus-1",
      rewardAmount: 60_000,
      rewardCurrency: "CHASE_UR",
      rewardValue: 0,
      rewardValueEvidenceVerified: false,
      rewardValueSource: "unverified",
      archivedAt: "2026-07-15T12:00:00.000Z",
    });
    expect(normalized[1]).toMatchObject({
      bonusId: "bonus-legacy-complete",
      status: "target_reached",
      completedAt: "2026-07-14T12:00:00.000Z",
    });
  });

  it("preserves custom CPP as a manual estimate but verifies only exact catalog provenance", () => {
    const base = {
      bonusId: "bonus-custom-value",
      cardId: "card-1",
      cardName: "Travel Card",
      rewardAmount: 60_000,
      rewardCurrency: "FLYING_BLUE",
      rewardValue: 750,
      status: "target_reached",
      archivedAt: "2026-07-27T12:00:00.000Z",
    };

    expect(normalizeSignupBonusHistory([base])[0]).toMatchObject({
      rewardValue: 0,
      rewardValueEvidenceVerified: false,
      rewardValueSource: "unverified",
    });
    expect(normalizeSignupBonusHistory([{
      ...base,
      rewardValueEvidenceVerified: true,
      rewardValueSource: "custom",
    }])[0]).toMatchObject({
      rewardValue: 750,
      rewardValueEvidenceVerified: false,
      rewardValueSource: "custom",
      rewardValueSourceUrl: null,
      rewardValueReviewedAt: null,
    });

    const catalogValue = Math.round(((base.rewardAmount * VALUATIONS.FLYING_BLUE) / 100) * 100) / 100;
    expect(normalizeSignupBonusHistory([{
      ...base,
      rewardValue: catalogValue,
      rewardValueEvidenceVerified: true,
      rewardValueSource: "catalog",
      rewardValueSourceUrl: VALUATIONS_METADATA.FLYING_BLUE.source,
      rewardValueReviewedAt: VALUATIONS_METADATA.FLYING_BLUE.reviewedAt,
    }])[0]).toMatchObject({
      rewardValue: catalogValue,
      rewardValueEvidenceVerified: true,
      rewardValueSource: "catalog",
    });
    expect(normalizeSignupBonusHistory([{
      ...base,
      rewardValue: catalogValue,
      rewardValueEvidenceVerified: true,
      rewardValueSource: "catalog",
      rewardValueSourceUrl: "https://attacker.example/value",
      rewardValueReviewedAt: VALUATIONS_METADATA.FLYING_BLUE.reviewedAt,
    }])[0]).toMatchObject({
      rewardValue: 0,
      rewardValueEvidenceVerified: false,
      rewardValueSource: "unverified",
    });
  });

  it("does not let a crafted cash archive inflate its reward amount", () => {
    expect(normalizeSignupBonusHistory([{
      bonusId: "cash-inflation",
      cardId: "card-1",
      cardName: "Cash Card",
      rewardAmount: 200,
      rewardCurrency: "CASH",
      rewardValue: 20_000,
      rewardValueEvidenceVerified: true,
      rewardValueSource: "cash",
      status: "target_reached",
      archivedAt: "2026-07-27T12:00:00.000Z",
    }])[0]).toMatchObject({
      rewardAmount: 200,
      rewardValue: 0,
      rewardValueEvidenceVerified: false,
      rewardValueSource: "unverified",
    });
  });

  it("restores only expired records and removes the stale deadline", () => {
    const entry = buildSignupBonusHistoryEntry({
      progress: progress("expired"),
      cardName: "Travel Card",
      archivedAt: "2026-07-15T12:00:00.000Z",
    });
    expect(entry).toBeTruthy();
    if (!entry) throw new Error("Expected an expired history entry");
    expect(restoreExpiredSignupBonus(entry)).toMatchObject({
      id: "bonus-1",
      cardId: "card-1",
      startDate: "2026-04-01",
      endDate: null,
      manualSpent: 1_500,
    });
    expect(restoreExpiredSignupBonus({ ...entry, status: "target_reached" })).toBeNull();
  });

  it("treats an explicit storage rejection as a failed History write", async () => {
    await expect(saveSignupBonusHistory([], {
      get: async () => null,
      set: async () => false,
    })).rejects.toThrow("signup_bonus_history_write_failed");
    await expect(saveSignupBonusHistory([], {
      get: async () => null,
      set: async () => undefined,
    })).rejects.toThrow("signup_bonus_history_write_failed");
  });
});
