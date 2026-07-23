import { describe, expect, it } from "vitest";

import {
  buildSignupBonusPlannedSpendEvidence,
  buildSignupBonusTermsFingerprint,
} from "./signupBonusEvidence";
import { calculateSignupBonusProgress } from "./signupBonuses";

describe("signup bonus planned spend", () => {
  it("tracks whether already-planned eligible purchases cover the offer requirement", () => {
    const terms = {
      cardId: "card-1",
      rewardAmount: 200,
      rewardCurrency: "CASH",
      spendRequired: 500,
      startDate: "2026-07-01",
      endDate: "2026-08-01",
    };
    const termsFingerprint = buildSignupBonusTermsFingerprint(terms);
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "planned-bonus",
        ...terms,
        plannedEligibleSpend: 400,
        plannedSpendEvidence: buildSignupBonusPlannedSpendEvidence({
          cardId: "card-1",
          amount: 400,
          recordedAt: "2026-07-15",
          countedSpendAtRecord: 100,
          termsFingerprint,
          manualSpendFingerprintAtRecord: null,
        }),
        offerTermsSource: "user_approved",
        deadlineSource: "user_confirmed",
        userConfirmedAt: "2026-07-15",
        approvedTermsFingerprint: termsFingerprint,
      },
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", category: "Dining" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(progress.plannedEligibleSpend).toBe(400);
    expect(progress.remainingPlannedEligibleSpend).toBe(400);
    expect(progress.plannedSpendEvidenceStatus).toBe("fresh");
    expect(progress.plannedSpendCoversRequirement).toBe(true);
    expect(progress.latestEligibleTransactionDate).toBe("2026-07-10");
  });
});
