import { describe, expect, it } from "vitest";

import {
  buildSignupBonusManualSpendEvidence,
  buildSignupBonusPlannedSpendEvidence,
  buildSignupBonusTermsFingerprint,
} from "./signupBonusEvidence";
import {
  calculateSignupBonusProgress,
  getSignupBonusRewardValueEvidence,
  normalizeSignupBonuses,
} from "./signupBonuses";

function manualSpend(cardId: string, amount: number, transactionDate: string, merchant: string) {
  return {
    manualSpent: amount,
    manualSpendEvidence: buildSignupBonusManualSpendEvidence({
      cardId,
      amount,
      transactionDate,
      merchant,
      recordedAt: transactionDate,
    }),
  };
}

function evidencedPlan({
  planAmount = 400,
  countedSpendAtRecord = 100,
  recordedAt = "2026-07-15",
  manualAmount = 0,
}: {
  planAmount?: number;
  countedSpendAtRecord?: number;
  recordedAt?: string;
  manualAmount?: number;
} = {}) {
  const terms = {
    cardId: "card-1",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 500,
    startDate: "2026-07-01",
    endDate: "2026-08-15",
  };
  const termsFingerprint = buildSignupBonusTermsFingerprint(terms);
  const manual = manualAmount > 0
    ? manualSpend("card-1", manualAmount, "2026-07-10", "Corner Market")
    : { manualSpent: 0, manualSpendEvidence: null };
  return {
    id: "planned-bonus",
    ...terms,
    ...manual,
    plannedEligibleSpend: planAmount,
    plannedSpendEvidence: buildSignupBonusPlannedSpendEvidence({
      cardId: terms.cardId,
      amount: planAmount,
      recordedAt,
      countedSpendAtRecord,
      termsFingerprint,
      manualSpendFingerprintAtRecord: manual.manualSpendEvidence?.fingerprint || null,
    }),
    offerTermsSource: "user_approved" as const,
    deadlineSource: "user_confirmed" as const,
    userConfirmedAt: recordedAt,
    approvedTermsFingerprint: termsFingerprint,
  };
}

describe("signup bonus CFO safeguards", () => {
  it("fails non-cash values closed and never treats a custom CPP as verified", () => {
    const bonus = {
      id: "points",
      cardId: "card-1",
      rewardAmount: 100000,
      rewardCurrency: "UNKNOWN_POINTS",
      spendRequired: 4000,
    };
    expect(getSignupBonusRewardValueEvidence(bonus, {}, new Date("2026-07-21T12:00:00Z")))
      .toMatchObject({ value: 0, verified: false, source: "unverified" });
    expect(getSignupBonusRewardValueEvidence(
      { ...bonus, rewardCurrency: "CHASE_UR" },
      {},
      new Date("2026-07-21T12:00:00Z")
    )).toMatchObject({ verified: false, source: "unverified" });
    expect(getSignupBonusRewardValueEvidence(
      { ...bonus, rewardCurrency: "FLYING_BLUE" },
      {},
      new Date("2026-07-27T12:00:00Z")
    )).toMatchObject({ value: 0, verified: false, source: "unverified", reviewedAt: null });
    expect(getSignupBonusRewardValueEvidence(
      bonus,
      { UNKNOWN_POINTS: 1.8 },
      new Date("2026-07-27T12:00:00Z")
    )).toMatchObject({ value: 0, verified: false, source: "unverified" });
    expect(getSignupBonusRewardValueEvidence(
      bonus,
      { UNKNOWN_POINTS: 1.8 },
      new Date("2026-07-27T12:00:00Z"),
      { evidenceMode: "manual-preview" }
    )).toMatchObject({ value: 1800, verified: false, source: "custom" });
    expect(getSignupBonusRewardValueEvidence(
      { ...bonus, rewardAmount: 300, rewardCurrency: "USD" },
      {},
      new Date("2026-07-21T12:00:00Z")
    )).toMatchObject({ value: 300, verified: true, source: "cash" });
  });

  it("keeps missing currency as evidence debt instead of defaulting it to cash", () => {
    const termsWithoutCurrency = {
      cardId: "legacy-card",
      rewardAmount: 500,
      rewardCurrency: "",
      spendRequired: 1000,
      startDate: "2026-07-01",
      endDate: "2026-08-31",
    };
    const normalized = normalizeSignupBonuses([{
      id: "legacy-missing-currency",
      ...termsWithoutCurrency,
      offerTermsSource: "user_approved",
      deadlineSource: "user_confirmed",
      userConfirmedAt: "2026-07-02",
      approvedTermsFingerprint: buildSignupBonusTermsFingerprint(termsWithoutCurrency),
    }])[0];

    expect(normalized).toMatchObject({
      rewardCurrency: "",
      offerTermsSource: "unknown",
      deadlineSource: "unknown",
    });
    expect(getSignupBonusRewardValueEvidence(normalized)).toMatchObject({
      value: 0,
      currency: "",
      verified: false,
      source: "unverified",
    });
    expect(calculateSignupBonusProgress({
      bonus: normalized,
      transactions: [],
      referenceDate: new Date("2026-07-21T12:00:00Z"),
    })).toMatchObject({
      rewardValue: 0,
      rewardValueEvidenceVerified: false,
      bonusYield: 0,
    });
  });

  it("treats a fresh complete empty transaction scope as verified zero spend", () => {
    const bonus = evidencedPlan({ planAmount: 500, countedSpendAtRecord: 0 });
    const incomplete = calculateSignupBonusProgress({
      bonus,
      transactions: [],
      referenceDate: new Date("2026-07-21T12:00:00Z"),
    });
    const complete = calculateSignupBonusProgress({
      bonus,
      transactions: [],
      transactionScopeComplete: true,
      referenceDate: new Date("2026-07-21T12:00:00Z"),
    });

    expect(incomplete).toMatchObject({
      dataStatus: "missing",
      plannedSpendEvidenceStatus: "data_incomplete",
      plannedSpendCoversRequirement: null,
    });
    expect(complete).toMatchObject({
      dataStatus: "live",
      trackedSpend: 0,
      matchedTransactionCount: 0,
      plannedSpendEvidenceStatus: "fresh",
      plannedSpendCoversRequirement: true,
    });
    const completeWithPriorCache = calculateSignupBonusProgress({
      bonus,
      transactions: [],
      transactionScopeComplete: true,
      progressCache: {
        "planned-bonus": {
          bonusId: "planned-bonus",
          cardId: "card-1",
          cardFingerprint: "bonus-card:card-1",
          termsFingerprint: bonus.approvedTermsFingerprint,
          rewardAmount: 200,
          rewardCurrency: "CASH",
          spendRequired: 500,
          trackedSpend: 250,
          effectiveStartDate: "2026-07-01",
          matchedTransactionCount: 2,
          updatedAt: "2026-07-20T12:00:00.000Z",
        },
      },
      referenceDate: new Date("2026-07-21T12:00:00Z"),
    });
    expect(completeWithPriorCache).toMatchObject({
      dataStatus: "live",
      trackedSpend: 0,
      matchedTransactionCount: 0,
      plannedSpendEvidenceStatus: "fresh",
      plannedSpendCoversRequirement: true,
    });

    const incompleteWithTransactions = calculateSignupBonusProgress({
      bonus: evidencedPlan(),
      transactions: [{ linkedCardId: "card-1", amount: 200, date: "2026-07-10", merchantName: "Store" }],
      transactionScopeIncomplete: true,
      referenceDate: new Date("2026-07-21T12:00:00Z"),
    });
    expect(incompleteWithTransactions).toMatchObject({
      dataStatus: "partial",
      trackedSpend: 200,
      plannedSpendEvidenceStatus: "data_incomplete",
      remainingPlannedEligibleSpend: null,
      plannedSpendCoversRequirement: null,
    });
  });

  it("accepts only an explicit attestation bound to the current offer terms", () => {
    const terms = {
      cardId: "card-1",
      rewardAmount: 200,
      rewardCurrency: "CASH",
      spendRequired: 500,
      startDate: "2026-07-01",
      endDate: "2026-08-01",
    };
    const normalized = normalizeSignupBonuses([{
      id: "attested",
      ...terms,
      offerTermsSource: "user_approved",
      deadlineSource: "user_confirmed",
      userConfirmedAt: "2026-07-02",
      approvedTermsFingerprint: buildSignupBonusTermsFingerprint(terms),
    }])[0];

    expect(normalized).toMatchObject({
      offerTermsSource: "user_approved",
      deadlineSource: "user_confirmed",
      userConfirmedAt: "2026-07-02",
    });
    expect(normalizeSignupBonuses([{ ...normalized, spendRequired: 600 }])[0]).toMatchObject({
      offerTermsSource: "unknown",
      deadlineSource: "unknown",
    });
  });

  it("excludes unverified legacy manual spend and consumes evidence once the same purchase syncs", () => {
    const legacy = calculateSignupBonusProgress({
      bonus: {
        id: "legacy-manual",
        cardId: "card-1",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        manualSpent: 125,
      },
      transactions: [],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });
    const reconciled = calculateSignupBonusProgress({
      bonus: {
        id: "evidenced-manual",
        cardId: "card-1",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        startDate: "2026-07-01",
        endDate: "2026-09-30",
        ...manualSpend("card-1", 125, "2026-07-10", "Corner Market"),
      },
      transactions: [{ linkedCardId: "card-1", amount: 125, date: "2026-07-10", merchantName: "Corner Market" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(legacy).toMatchObject({ manualSpent: 0, totalSpend: 0, manualSpendReconciliation: "unverified", dataStatus: "partial" });
    expect(reconciled).toMatchObject({ trackedSpend: 125, manualSpent: 0, totalSpend: 125, manualSpendReconciliation: "matched_live" });
  });

  it("rejects manual evidence recorded before its purchase or after the calculation date", () => {
    expect(buildSignupBonusManualSpendEvidence({
      cardId: "card-1",
      amount: 125,
      transactionDate: "2026-07-10",
      merchant: "Corner Market",
      recordedAt: "2026-07-09",
    })).toBeNull();

    const futureEvidence = buildSignupBonusManualSpendEvidence({
      cardId: "card-1",
      amount: 125,
      transactionDate: "2026-07-10",
      merchant: "Corner Market",
      recordedAt: "2026-07-22",
    });
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "future-evidence",
        cardId: "card-1",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        manualSpent: 125,
        manualSpendEvidence: futureEvidence,
      },
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(progress).toMatchObject({ manualSpent: 0, manualSpendReconciliation: "unverified" });
  });

  it("subtracts a bounded post-window refund only when it matches an in-window merchant", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "post-window-refund",
        cardId: "card-1",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        startDate: "2026-01-01",
        endDate: "2026-03-31",
      },
      transactions: [
        { linkedCardId: "card-1", amount: 100, date: "2026-03-20", merchantName: "Travel Shop" },
        { linkedCardId: "card-1", amount: 200, date: "2026-03-21", merchantName: "Travel Shop" },
        { linkedCardId: "card-1", amount: -100, date: "2026-04-10", merchantName: "Travel Shop", description: "Refund" },
        { linkedCardId: "card-1", amount: -50, date: "2026-04-11", merchantName: "Unrelated Store", description: "Refund" },
      ],
      referenceDate: new Date("2026-04-12T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(200);
    expect(progress.postWindowRefundAmount).toBe(100);
  });

  it("keeps legacy planned-spend scalars visible but never authorizes pace guidance", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "legacy-plan",
        cardId: "card-1",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        plannedEligibleSpend: 400,
      },
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", merchantName: "Store" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(progress).toMatchObject({
      plannedEligibleSpend: 400,
      remainingPlannedEligibleSpend: null,
      plannedSpendEvidenceStatus: "unverified",
      plannedSpendValidThrough: null,
      plannedSpendCoversRequirement: null,
    });
  });

  it("consumes only the unspent remainder of an attested plan", () => {
    const sufficient = calculateSignupBonusProgress({
      bonus: evidencedPlan(),
      transactions: [{ linkedCardId: "card-1", amount: 200, date: "2026-07-10", merchantName: "Store" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });
    const initiallyInsufficient = calculateSignupBonusProgress({
      bonus: evidencedPlan({ planAmount: 300 }),
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", merchantName: "Store" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });
    const stillInsufficientAfterSync = calculateSignupBonusProgress({
      bonus: evidencedPlan({ planAmount: 300 }),
      transactions: [{ linkedCardId: "card-1", amount: 300, date: "2026-07-10", merchantName: "Store" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(sufficient).toMatchObject({
      remainingSpend: 300,
      remainingPlannedEligibleSpend: 300,
      plannedSpendEvidenceStatus: "fresh",
      plannedSpendCoversRequirement: true,
    });
    expect(initiallyInsufficient).toMatchObject({
      remainingSpend: 400,
      remainingPlannedEligibleSpend: 300,
      plannedSpendCoversRequirement: false,
    });
    expect(stillInsufficientAfterSync).toMatchObject({
      remainingSpend: 200,
      remainingPlannedEligibleSpend: 100,
      plannedSpendCoversRequirement: false,
    });
  });

  it("does not consume a plan when one attested purchase moves from manual to live", () => {
    const bonus = evidencedPlan({ manualAmount: 100 });
    const beforeSync = calculateSignupBonusProgress({
      bonus,
      transactions: [],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });
    const afterSync = calculateSignupBonusProgress({
      bonus,
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", merchantName: "Corner Market" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(beforeSync).toMatchObject({
      totalSpend: 100,
      plannedSpendEvidenceStatus: "data_incomplete",
      plannedSpendCoversRequirement: null,
    });
    expect(afterSync).toMatchObject({
      trackedSpend: 100,
      manualSpent: 0,
      totalSpend: 100,
      remainingPlannedEligibleSpend: 400,
      plannedSpendEvidenceStatus: "fresh",
      plannedSpendCoversRequirement: true,
    });
  });

  it("expires plans and requires reconfirmation after future evidence, regressions, or refunds", () => {
    const expired = calculateSignupBonusProgress({
      bonus: evidencedPlan(),
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", merchantName: "Store" }],
      referenceDate: new Date("2026-07-30T12:00:00"),
    });
    const future = calculateSignupBonusProgress({
      bonus: evidencedPlan({ recordedAt: "2026-07-22" }),
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", merchantName: "Store" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });
    const regressed = calculateSignupBonusProgress({
      bonus: evidencedPlan(),
      transactions: [{ linkedCardId: "card-1", amount: 50, date: "2026-07-10", merchantName: "Store" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });
    const refunded = calculateSignupBonusProgress({
      bonus: evidencedPlan({ countedSpendAtRecord: 200 }),
      transactions: [
        { linkedCardId: "card-1", amount: 300, date: "2026-07-10", merchantName: "Store" },
        { linkedCardId: "card-1", amount: -100, date: "2026-07-20", merchantName: "Store", description: "Refund" },
      ],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(expired).toMatchObject({ plannedSpendEvidenceStatus: "expired", plannedSpendCoversRequirement: null });
    expect(future).toMatchObject({ plannedSpendEvidenceStatus: "needs_reconfirmation", plannedSpendCoversRequirement: null });
    expect(regressed).toMatchObject({ plannedSpendEvidenceStatus: "needs_reconfirmation", plannedSpendCoversRequirement: null });
    expect(refunded).toMatchObject({ plannedSpendEvidenceStatus: "needs_reconfirmation", plannedSpendCoversRequirement: null });
  });

  it("invalidates plan evidence when offer terms or manual-purchase evidence changes", () => {
    const original = evidencedPlan({ manualAmount: 100 });
    const changedTerms = calculateSignupBonusProgress({
      bonus: { ...original, spendRequired: 600 },
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", merchantName: "Corner Market" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });
    const removedManualEvidence = calculateSignupBonusProgress({
      bonus: { ...original, manualSpent: 0, manualSpendEvidence: null },
      transactions: [{ linkedCardId: "card-1", amount: 100, date: "2026-07-10", merchantName: "Corner Market" }],
      referenceDate: new Date("2026-07-21T12:00:00"),
    });

    expect(changedTerms).toMatchObject({ plannedSpendEvidenceStatus: "unverified", plannedSpendCoversRequirement: null });
    expect(removedManualEvidence).toMatchObject({ plannedSpendEvidenceStatus: "unverified", plannedSpendCoversRequirement: null });
  });
});
