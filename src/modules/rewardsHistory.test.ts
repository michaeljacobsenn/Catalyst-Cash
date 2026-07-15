import { describe, expect, it } from "vitest";

import {
  buildSignupBonusHistoryEntry,
  normalizeSignupBonusHistory,
  restoreExpiredSignupBonus,
} from "./rewardsHistory.js";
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
      endDate: "2026-07-01",
      manualSpent: 1_500,
    },
    card: null,
    trackedSpend: 0,
    manualSpent: 1_500,
    totalSpend: 1_500,
    remainingSpend: 2_500,
    progressPct: 37.5,
    effectiveStartDate: null,
    daysLeft: -14,
    requiredDailySpend: 0,
    rewardValue: 750,
    bonusYield: 18.75,
    matchedTransactionCount: 0,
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
      expiredAt: "2026-07-15T12:00:00.000Z",
    });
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
      { bonusId: "bonus-1", status: "expired", archivedAt: "2026-07-16T12:00:00Z" },
      { bonusId: "bonus-2", status: "tracking", archivedAt: "2026-07-16T12:00:00Z" },
    ]);

    expect(normalized).toHaveLength(1);
    expect(normalized[0]).toMatchObject({
      bonusId: "bonus-1",
      rewardAmount: 60_000,
      rewardCurrency: "CHASE_UR",
      archivedAt: "2026-07-15T12:00:00.000Z",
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
      endDate: null,
      manualSpent: 1_500,
    });
    expect(restoreExpiredSignupBonus({ ...entry, status: "completed" })).toBeNull();
  });
});
