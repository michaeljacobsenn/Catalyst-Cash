import { describe, expect, it } from "vitest";

import { buildSignupBonusTermsFingerprint } from "../../signupBonusEvidence.js";
import { calculateSignupBonusProgress } from "../../signupBonuses.js";
import {
  buildBestCardSignupBonusProjection,
  buildBestCardYieldSemantics,
  buildEligibleSignupBonusProgressByCard,
} from "./signupBonusGuidance.js";

function progressFixture() {
  const bonus = {
    id: "bonus-1",
    cardId: "card-1",
    cardName: "Cash Card",
    rewardAmount: 500,
    rewardCurrency: "CASH",
    spendRequired: 3_000,
    startDate: "2026-07-01",
    endDate: "2026-08-20",
    plannedEligibleSpend: 900,
    sourceKind: "manual" as const,
    offerTermsSource: "user_approved" as const,
    deadlineSource: "user_confirmed" as const,
    userConfirmedAt: "2026-07-20",
    approvedTermsFingerprint: "",
    plannedSpendEvidence: null,
  };
  bonus.approvedTermsFingerprint = buildSignupBonusTermsFingerprint(bonus);
  const progress = calculateSignupBonusProgress({
    bonus,
    card: { id: "card-1", institution: "Issuer", name: "Cash Card" },
    transactions: [{ linkedCardId: "card-1", amount: 2_200, date: "2026-07-18", category: "Dining" }],
    referenceDate: new Date("2026-07-22T12:00:00.000Z"),
    transactionScopeComplete: true,
  });
  return {
    ...progress,
    plannedSpendCoversRequirement: true,
    remainingPlannedEligibleSpend: 900,
    plannedSpendEvidenceStatus: "fresh" as const,
    plannedSpendRecordedAt: "2026-07-20",
    plannedSpendValidThrough: "2026-08-03",
  };
}

describe("Best Card welcome-bonus guidance", () => {
  it("uses the same fail-closed policy as Home", () => {
    const progress = progressFixture();
    expect(buildEligibleSignupBonusProgressByCard({
      progressList: [progress],
      cardSpendSuitability: "safe",
      referenceDate: "2026-07-22",
    }).get("card-1")).toBe(progress);
    expect(buildEligibleSignupBonusProgressByCard({
      progressList: [{ ...progress, transactionScopeComplete: false }],
      cardSpendSuitability: "safe",
      referenceDate: "2026-07-22",
    })).toEqual(new Map());
    expect(buildEligibleSignupBonusProgressByCard({
      progressList: [progress],
      cardSpendSuitability: "unknown",
      referenceDate: "2026-07-22",
    })).toEqual(new Map());
  });

  it("returns a separate contingent projection without changing earned yield", () => {
    const signupBonusProjection = buildBestCardSignupBonusProjection({
      progress: progressFixture(),
      cardSpendSuitability: "safe",
      referenceDate: "2026-07-22",
      spendAmountUsd: 100,
      category: "dining",
      merchantName: "Cafe",
    });
    expect(signupBonusProjection).toMatchObject({
      projectedEligibleSpendUsd: 100,
      projectedBonusValueUsd: 16.67,
      projectedBonusYield: 16.67,
      label: "Projected Welcome Bonus Allocation",
    });
    expect(buildBestCardYieldSemantics({
      earnedYield: 3,
      signupBonusProjection,
    })).toEqual({
      effectiveYield: 3,
      guidanceYield: 19.67,
    });
  });
});
