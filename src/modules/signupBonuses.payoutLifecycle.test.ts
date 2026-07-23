import { describe, expect, it } from "vitest";

import { partitionSignupBonusProgressForDecisions } from "./rewardsDecisionContext";
import { assessSignupBonusSpendGuidance } from "./signupBonusSpendGuidance";
import { buildSignupBonusPayoutEvidence } from "./signupBonusPayoutEvidence";
import { calculateSignupBonusProgress } from "./signupBonuses";

describe("signup bonus payout lifecycle", () => {
  it("terminalizes spend guidance and payout reminders after valid issuer receipt evidence", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-received",
      cardId: "card-received",
      rewardCurrency: "CASH",
      startDate: "2026-07-01",
      postedRewardAmount: 200,
      postedAt: "2026-07-19",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: { valueUsd: 200, centsPerPoint: 100, source: "cash", valuedAt: confirmedAt },
    });
    expect(payoutEvidence).toBeTruthy();

    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-received",
        cardId: "card-received",
        cardName: "Travel Card",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        startDate: "2026-07-01",
        endDate: "2026-09-30",
        manualSpent: 100,
        payoutEvidence,
      },
      referenceDate: new Date("2026-07-21T12:00:00.000Z"),
      transactionScopeComplete: true,
    });

    expect(progress).toMatchObject({
      status: "target_reached",
      remainingSpend: 500,
      progressPct: 0,
    });
    expect(partitionSignupBonusProgressForDecisions([progress])).toEqual({
      active: [],
      payoutFollowUp: [],
    });
    expect(assessSignupBonusSpendGuidance({
      progress,
      cardSpendSuitability: "safe",
      referenceDate: "2026-07-21",
    })).toMatchObject({
      allowed: false,
      denialReason: "inactive",
      activeWindow: false,
    });
  });
});
