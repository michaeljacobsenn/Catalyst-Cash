import { describe, expect, it } from "vitest";

import { buildSignupBonusTermsFingerprint } from "../signupBonusEvidence.js";
import { buildPotentialOpportunities } from "./model";

function payoutProgress() {
  const bonus = {
    id: "payout-admin",
    cardId: "card-payout-admin",
    cardName: "Travel Card",
    rewardAmount: 500,
    rewardCurrency: "CASH",
    spendRequired: 3_000,
    startDate: "2026-05-01",
    endDate: "2026-08-02",
    sourceKind: "manual" as const,
    offerTermsSource: "user_approved" as const,
    deadlineSource: "user_confirmed" as const,
    userConfirmedAt: "2026-07-20",
    approvedTermsFingerprint: "",
  };
  bonus.approvedTermsFingerprint = buildSignupBonusTermsFingerprint(bonus);
  return {
    rewardValue: 500,
    remainingSpend: 0,
    status: "target_reached",
    dataStatus: "live",
    transactionScopeComplete: true,
    totalSpend: 3_000,
    progressPct: 100,
    latestEligibleTransactionDate: "2026-07-20",
    bonus,
    card: { id: bonus.cardId, name: bonus.cardName },
  };
}

describe("potential opportunity CFO ranking", () => {
  it("keeps zero-value payout administration behind three positive-value decisions", () => {
    const potential = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      missedRewards: {
        totalMissedValue: 30,
        missedTransactionCount: 8,
        lookbackDays: 90,
        reviewMerchantCount: 1,
        sourceStale: false,
        ruleEvidenceVerified: true,
        latestEvidenceAt: "2026-07-20",
        homeEligibleTransactionCount: 8,
        topReviewMerchants: [{
          merchantKey: "uber-eats",
          merchantName: "Uber Eats",
          totalDelta: 30,
          txnCount: 8,
          latestTransactionDate: "2026-07-20",
          transactionIds: Array.from({ length: 8 }, (_, index) => `uber-${index + 1}`),
        }],
      },
      signupBonusProgress: [payoutProgress()],
      renewalSavingsOpportunities: [
        {
          id: "renewal-1",
          kind: "price_hike",
          source: "worker",
          renewalId: "renewal-1",
          name: "Music",
          cadence: "monthly",
          annualDeltaCents: 18_000,
          beforeCents: 120_000,
          afterCents: 138_000,
          detectedAt: "2026-07-18",
          confidence: "high",
          actionable: true,
        },
        {
          id: "renewal-2",
          kind: "price_hike",
          source: "worker",
          renewalId: "renewal-2",
          name: "Video",
          cadence: "monthly",
          annualDeltaCents: 12_000,
          beforeCents: 96_000,
          afterCents: 108_000,
          detectedAt: "2026-07-18",
          confidence: "high",
          actionable: true,
        },
      ],
      idleCash: {
        accounts: [{
          id: "savings-1",
          accountType: "savings",
          balance: 10_000,
          apy: 0.4,
          balanceObservedAt: "2026-07-20",
          apyObservedAt: "2026-07-20",
        }],
      },
      cardSpendSuitability: "safe",
      isPro: true,
    });

    expect(potential.items).toHaveLength(3);
    expect(potential.items.every((item) => (item.rankFactors?.expectedValueCents || 0) > 0)).toBe(true);
    expect(potential.items.some((item) => item.action === "confirm_bonus_payout")).toBe(false);
  });
});
