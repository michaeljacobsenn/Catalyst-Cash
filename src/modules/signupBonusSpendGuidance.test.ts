import { describe, expect, it } from "vitest";

import {
  buildSignupBonusCatalogTermsFingerprint,
  buildSignupBonusTermsFingerprint,
} from "./signupBonusEvidence.js";
import { VALUATIONS, VALUATIONS_METADATA } from "./rewardsCatalog.js";
import {
  assessSignupBonusSpendGuidance,
  buildSignupBonusPurchaseProjection,
  type SignupBonusGuidanceProgress,
} from "./signupBonusSpendGuidance.js";

const REFERENCE_DATE = "2026-07-22";

function safeProgress(overrides: Partial<SignupBonusGuidanceProgress> = {}): SignupBonusGuidanceProgress {
  const bonus = {
    id: "bonus-1",
    cardId: "card-1",
    cardName: "Cash Card",
    rewardAmount: 500,
    rewardCurrency: "CASH",
    spendRequired: 3_000,
    startDate: "2026-07-01",
    endDate: "2026-08-20",
    sourceKind: "manual" as const,
    offerTermsSource: "user_approved" as const,
    deadlineSource: "user_confirmed" as const,
    userConfirmedAt: "2026-07-20",
    approvedTermsFingerprint: "",
    ...(overrides.bonus || {}),
  };
  bonus.approvedTermsFingerprint = buildSignupBonusTermsFingerprint(bonus);
  return {
    status: "behind",
    dataStatus: "live",
    transactionScopeComplete: true,
    remainingSpend: 800,
    rewardValue: 500,
    rewardValueEvidenceVerified: true,
    rewardValueSource: "cash",
    plannedSpendCoversRequirement: true,
    remainingPlannedEligibleSpend: 900,
    plannedSpendEvidenceStatus: "fresh",
    plannedSpendRecordedAt: "2026-07-20",
    plannedSpendValidThrough: "2026-08-03",
    ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== "bonus")),
    bonus,
  };
}

function catalogProgress(overrides: Partial<SignupBonusGuidanceProgress> = {}) {
  const reviewedAt = "2026-07-15";
  const source = "https://issuer.example.com/offer";
  const catalogVersion = "2026-07-15.1";
  const base = safeProgress();
  return safeProgress({
    ...overrides,
    bonus: {
      ...base.bonus,
      sourceKind: "catalog",
      catalogSourceUrl: source,
      catalogVersion,
      catalogTermsFingerprint: buildSignupBonusCatalogTermsFingerprint({
        id: "catalog-offer-1",
        rewardAmount: 500,
        rewardCurrency: "CASH",
        spendRequired: 3_000,
        spendWindowDays: 90,
        reviewedAt,
        source,
        catalogVersion,
      }),
      reviewedAt,
      ...(overrides.bonus || {}),
    },
  });
}

describe("signup bonus spend guidance policy", () => {
  it("allows only a live, complete, safe tracker with current terms, valuation, and planned-purchase evidence", () => {
    expect(assessSignupBonusSpendGuidance({
      progress: safeProgress(),
      cardSpendSuitability: "safe",
      referenceDate: REFERENCE_DATE,
    })).toMatchObject({
      allowed: true,
      denialReason: "allowed",
      daysLeft: 30,
      transactionEvidenceComplete: true,
      plannedEvidenceFresh: true,
    });
  });

  it.each([
    ["unsafe spending", safeProgress(), "unsafe", "unsafe_spending"],
    ["unknown spending safety", safeProgress(), "unknown", "unsafe_spending"],
    ["cached transactions", safeProgress({ dataStatus: "cached" }), "safe", "incomplete_transactions"],
    ["partial transactions", safeProgress({ dataStatus: "partial" }), "safe", "incomplete_transactions"],
    ["missing transactions", safeProgress({ dataStatus: "missing" }), "safe", "incomplete_transactions"],
    ["incomplete scope", safeProgress({ transactionScopeComplete: false }), "safe", "incomplete_transactions"],
    ["missing start", safeProgress({ bonus: { startDate: null } }), "safe", "missing_window"],
    ["unconfirmed terms", safeProgress({ bonus: { offerTermsSource: "unknown" } }), "safe", "unconfirmed_terms"],
    ["unconfirmed deadline", safeProgress({ bonus: { deadlineSource: "unknown" } }), "safe", "unconfirmed_terms"],
    ["unverified point value", safeProgress({ bonus: { rewardCurrency: "CHASE_UR" }, rewardValueEvidenceVerified: false }), "safe", "unverified_value"],
    ["crafted custom point value", safeProgress({
      bonus: { rewardAmount: 60_000, rewardCurrency: "FLYING_BLUE" },
      rewardValue: 900,
      rewardValueEvidenceVerified: true,
      rewardValueSource: "custom",
    }), "safe", "unverified_value"],
    ["malformed cash value", safeProgress({ rewardValue: "$500" }), "safe", "unverified_value"],
    ["expired plan", safeProgress({ plannedSpendEvidenceStatus: "expired" }), "safe", "unconfirmed_plan"],
    ["short plan", safeProgress({ remainingPlannedEligibleSpend: 799 }), "safe", "unconfirmed_plan"],
    ["target reached", safeProgress({ status: "target_reached", remainingSpend: 0 }), "safe", "inactive"],
    ["payout already received", safeProgress({ bonus: { payoutEvidence: { version: 1 } } }), "safe", "inactive"],
    ["expired offer", safeProgress({ status: "expired" }), "safe", "inactive"],
  ] as const)("denies %s", (_label, progress, suitability, denialReason) => {
    expect(assessSignupBonusSpendGuidance({
      progress,
      cardSpendSuitability: suitability,
      referenceDate: REFERENCE_DATE,
    })).toMatchObject({ allowed: false, denialReason });
  });

  it("rejects legacy catalog valuation metadata without a content-bound receipt", () => {
    const progress = safeProgress({
      bonus: { rewardAmount: 60_000, rewardCurrency: "FLYING_BLUE" },
      rewardValue: Math.round(((60_000 * VALUATIONS.FLYING_BLUE) / 100) * 100) / 100,
      rewardValueEvidenceVerified: true,
      rewardValueSource: "catalog",
      rewardValueSourceUrl: VALUATIONS_METADATA.FLYING_BLUE.source,
      rewardValueReviewedAt: VALUATIONS_METADATA.FLYING_BLUE.reviewedAt,
    });
    expect(assessSignupBonusSpendGuidance({
      progress,
      cardSpendSuitability: "safe",
      referenceDate: "2026-07-27",
    })).toMatchObject({ allowed: false, denialReason: "unverified_value", rewardValueEvidenceVerified: false });
    expect(assessSignupBonusSpendGuidance({
      progress: { ...progress, rewardValue: 900 },
      cardSpendSuitability: "safe",
      referenceDate: "2026-07-27",
    })).toMatchObject({ allowed: false, denialReason: "unverified_value" });
    expect(assessSignupBonusSpendGuidance({
      progress,
      cardSpendSuitability: "safe",
      referenceDate: "2026-08-03",
    })).toMatchObject({ allowed: false, denialReason: "unverified_value" });
  });

  it("requires complete, current catalog provenance for catalog offers", () => {
    expect(assessSignupBonusSpendGuidance({
      progress: catalogProgress(),
      cardSpendSuitability: "safe",
      referenceDate: REFERENCE_DATE,
    }).allowed).toBe(true);
    expect(assessSignupBonusSpendGuidance({
      progress: catalogProgress({ bonus: { reviewedAt: "2026-04-01" } }),
      cardSpendSuitability: "safe",
      referenceDate: REFERENCE_DATE,
    })).toMatchObject({ allowed: false, denialReason: "stale_catalog" });
    expect(assessSignupBonusSpendGuidance({
      progress: catalogProgress({ bonus: { catalogSourceUrl: "" } }),
      cardSpendSuitability: "safe",
      referenceDate: REFERENCE_DATE,
    })).toMatchObject({ allowed: false, denialReason: "stale_catalog" });
  });
});

describe("signup bonus purchase projection", () => {
  it("requires explicit eligible spend and never invents a purchase amount", () => {
    expect(buildSignupBonusPurchaseProjection({
      progress: safeProgress(),
      cardSpendSuitability: "safe",
      referenceDate: REFERENCE_DATE,
      spendAmountUsd: 0,
      category: "dining",
    })).toBeNull();
    expect(buildSignupBonusPurchaseProjection({
      progress: safeProgress(),
      cardSpendSuitability: "safe",
      referenceDate: REFERENCE_DATE,
      spendAmountUsd: 100,
      merchantName: "Neighborhood gift card store",
    })).toBeNull();
  });

  it("caps eligible spend at the remaining requirement and keeps the value contingent", () => {
    expect(buildSignupBonusPurchaseProjection({
      progress: safeProgress(),
      cardSpendSuitability: "safe",
      referenceDate: REFERENCE_DATE,
      spendAmountUsd: 1_000,
      category: "dining",
      merchantName: "Cafe",
    })).toEqual({
      bonusId: "bonus-1",
      cardId: "card-1",
      projectedEligibleSpendUsd: 800,
      projectedBonusValueUsd: 133.33,
      projectedBonusYield: 13.33,
      remainingSpendUsd: 800,
      daysLeft: 30,
      label: "Projected Welcome Bonus Allocation",
      caveat: "Conditional on completing the full issuer requirement; not earned now.",
    });
  });

  it("inherits every policy denial", () => {
    expect(buildSignupBonusPurchaseProjection({
      progress: safeProgress(),
      cardSpendSuitability: "unsafe",
      referenceDate: REFERENCE_DATE,
      spendAmountUsd: 100,
      category: "dining",
    })).toBeNull();
  });
});
