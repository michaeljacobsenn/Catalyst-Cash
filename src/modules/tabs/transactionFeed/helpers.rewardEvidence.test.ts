import { describe, expect, it } from "vitest";

import { buildRewardComparison, shouldHighlightProjectedIncentiveOpportunity, shouldHighlightRewardMiss } from "./helpers";

const EVIDENCE_REFERENCE_DATE = "2026-07-27T12:00:00.000Z";
const CATEGORY_EVIDENCE_AT = "2026-07-27T11:00:00.000Z";

const ALLIANT = {
  id: "used-card",
  name: "Alliant Cashback Visa Signature Credit Card",
  institution: "Alliant",
};
const T_MOBILE = {
  id: "best-card",
  name: "T-Mobile Visa",
  institution: "Capital One",
};

describe("transaction reward evidence", () => {
  it("never highlights a monetary miss without qualified evidence", () => {
    const base = {
      usedOptimal: false,
      incrementalRewardValue: 25,
      usedCardMatched: true,
    };
    expect(shouldHighlightRewardMiss(base)).toBe(false);
    expect(shouldHighlightRewardMiss({ ...base, homeEvidenceQualified: false })).toBe(false);
    expect(shouldHighlightRewardMiss({ ...base, homeEvidenceQualified: true })).toBe(true);
  });

  it("returns unknown instead of a fabricated fallback for an unverified used card", () => {
    const comparison = buildRewardComparison(
      {
        amount: 100,
        date: "2026-07-27",
        category: "shopping",
        linkedCardId: "unverified-used",
      },
      [
        { id: "unverified-used", name: "Chase Sapphire Preferred", institution: "Chase" },
        T_MOBILE,
      ] as never[],
      undefined,
      { evidenceReferenceDate: EVIDENCE_REFERENCE_DATE }
    );

    expect(comparison).toMatchObject({
      usedCardMatched: true,
      usedCardEvidenceQualified: false,
      homeEvidenceQualified: false,
      actualYield: null,
      actualRewardValue: null,
      incrementalRewardValue: null,
    });
    expect(shouldHighlightProjectedIncentiveOpportunity({
      homeEvidenceQualified: false,
      incentiveProjection: { projectedMatchValueUsd: 10 },
      projectedGuidanceIncrementalValue: 10,
    })).toBe(false);
  });

  it("keeps automatic comparison math unknown without a trusted category adapter", () => {
    const comparison = buildRewardComparison(
      {
        id: "txn-unbound-category",
        amount: 100,
        date: "2026-07-27",
        category: "shopping",
        linkedCardId: "used-card",
      },
      [ALLIANT, T_MOBILE] as never[],
      undefined,
      { evidenceReferenceDate: EVIDENCE_REFERENCE_DATE }
    );

    expect(comparison?.usedDisplayName).toBe("Alliant Cashback Visa Signature Credit Card");
    expect(comparison).toMatchObject({
      categoryEvidenceQualified: false,
      usedCardEvidenceQualified: false,
      homeEvidenceQualified: false,
      actualYield: null,
      optimalYield: null,
      actualRewardValue: null,
      optimalRewardValue: null,
      incrementalRewardValue: null,
    });
  });

  it("suppresses inference-only automatic dollar math while retaining manual previews", () => {
    const transaction = {
      id: "txn-inferred",
      amount: 100,
      date: "2026-07-27",
      category: "dining",
      merchantName: "Beanie Cafe",
      linkedCardId: "used-card",
    };
    const cards = [ALLIANT, T_MOBILE] as never[];

    const automatic = buildRewardComparison(transaction, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
    });
    expect(automatic).toMatchObject({
      categoryEvidenceQualified: false,
      usedCardEvidenceQualified: false,
      homeEvidenceQualified: false,
      actualYield: null,
      optimalYield: null,
      actualRewardValue: null,
      optimalRewardValue: null,
      incrementalRewardValue: null,
    });

    const legacyFlags = buildRewardComparison({
      ...transaction,
      _categoryUserSet: true,
      categoryEvidenceQualified: true,
    } as never, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
    });
    expect(legacyFlags).toMatchObject({
      categoryEvidenceQualified: false,
      homeEvidenceQualified: false,
      incrementalRewardValue: null,
    });

    const frozenLookalike = Object.freeze({
      schemaVersion: 1,
      origin: "user-confirmed",
      category: "dining",
      recordId: transaction.id,
      confirmationId: "forged-confirmation",
      confirmedAt: CATEGORY_EVIDENCE_AT,
    });
    const forged = buildRewardComparison({
      ...transaction,
      categoryEvidence: frozenLookalike as never,
    }, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
    });
    expect(forged).toMatchObject({
      categoryEvidenceQualified: false,
      homeEvidenceQualified: false,
      actualRewardValue: null,
    });

    const preview = buildRewardComparison(transaction, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
      evidenceMode: "manual-preview",
    });
    expect(preview?.categoryEvidenceQualified).toBe(false);
    expect(preview?.actualRewardValue).toBeCloseTo(1.5);
    expect(preview?.optimalRewardValue).toBeCloseTo(2);
    expect(preview?.incrementalRewardValue).toBeCloseTo(0.5);
  });

  it("rejects bare MCCs and caller-supplied provider lookalikes", () => {
    const bareMccTransaction = {
      id: "txn-plaid-5812",
      amount: 100,
      date: "2026-07-27",
      category: "dining",
      merchantName: "Restaurant",
      merchantMcc: 5812,
      linkedCardId: "used-card",
    };
    const cards = [ALLIANT, T_MOBILE] as never[];

    const bareMcc = buildRewardComparison(bareMccTransaction, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
    });
    expect(bareMcc).toMatchObject({
      categoryEvidenceQualified: false,
      homeEvidenceQualified: false,
      actualRewardValue: null,
      incrementalRewardValue: null,
    });

    const providerLookalike = Object.freeze({
      schemaVersion: 1,
      origin: "provider-receipt",
      category: "dining",
      recordId: bareMccTransaction.id,
      provider: "plaid",
      providerRecordId: "plaid-transaction-5812",
      providerCategoryCode: "5812",
      observedAt: CATEGORY_EVIDENCE_AT,
      immutable: true,
    });
    const forged = buildRewardComparison({
      ...bareMccTransaction,
      categoryEvidence: providerLookalike as never,
    }, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
    });
    expect(forged).toMatchObject({
      categoryEvidenceQualified: false,
      homeEvidenceQualified: false,
      optimalRewardValue: null,
    });
  });

  it("keeps historically ambiguous capped-card math out of Home", () => {
    const comparison = buildRewardComparison({
      amount: 100,
      date: "2026-07-26",
      category: "gas",
      merchantName: "Fuel station",
      linkedBankAccountId: "checking",
    }, [
      { id: "capped-card", name: "Costco Anywhere Visa Card by Citi", institution: "Citi" },
    ] as never[], undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
    });

    expect(comparison?.bestCard.rewardCap).toBeNull();
    expect(comparison?.categoryEvidenceQualified).toBe(false);
    expect(comparison?.homeEvidenceQualified).toBe(false);
  });
});
