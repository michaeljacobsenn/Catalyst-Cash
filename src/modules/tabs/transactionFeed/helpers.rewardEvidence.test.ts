import { describe, expect, it } from "vitest";

import { buildRewardComparison, shouldHighlightProjectedIncentiveOpportunity, shouldHighlightRewardMiss } from "./helpers";

const EVIDENCE_REFERENCE_DATE = "2026-07-27T12:00:00.000Z";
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

  it("builds automatic comparison math only from current receipt-backed cards", () => {
    const comparison = buildRewardComparison(
      {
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
    expect(comparison?.actualYield).toBe(1.5);
    expect(comparison?.optimalYield).toBe(2);
    expect(comparison?.actualRewardValue).toBeCloseTo(1.5);
    expect(comparison?.optimalRewardValue).toBeCloseTo(2);
    expect(comparison?.incrementalRewardValue).toBeCloseTo(0.5);
    expect(comparison?.homeEvidenceQualified).toBe(true);
  });

  it("discards unproved modifiers instead of letting them contaminate Home math", () => {
    const transaction = {
      amount: 100,
      date: "2026-07-27",
      category: "dining",
      merchantName: "Restaurant",
      linkedCardId: "used-card",
    };
    const cards = [ALLIANT, T_MOBILE] as never[];

    const sourced = buildRewardComparison(transaction, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
    });
    expect(sourced).toMatchObject({
      actualRewardValue: 1.5,
      optimalRewardValue: 2,
      incrementalRewardValue: 0.5,
      homeEvidenceQualified: true,
    });

    const offerAttempt = buildRewardComparison(transaction, cards, undefined, {
      evidenceReferenceDate: EVIDENCE_REFERENCE_DATE,
      activeOffers: [{
        id: "unverified-offer",
        cardId: "best-card",
        category: "dining",
        percentBack: 10,
        startsAt: "2026-07-01",
        expiresAt: "2026-08-01",
      }],
    });
    expect(offerAttempt?.homeEvidenceQualified).toBe(true);
    expect(offerAttempt?.bestCard.rewardOffer).toBeNull();
    expect(offerAttempt?.optimalYield).toBe(2);

    const overrideAttempt = buildRewardComparison(
      transaction,
      [
        { ...ALLIANT, rewardRateOverrides: { dining: 20 } },
        T_MOBILE,
      ] as never[],
      undefined,
      { evidenceReferenceDate: EVIDENCE_REFERENCE_DATE }
    );
    expect(overrideAttempt?.homeEvidenceQualified).toBe(true);
    expect(overrideAttempt?.actualYield).toBe(1.5);

    const predatingEvidence = buildRewardComparison(
      { ...transaction, date: "2026-07-26" },
      cards,
      undefined,
      { evidenceReferenceDate: EVIDENCE_REFERENCE_DATE }
    );
    expect(predatingEvidence?.homeEvidenceQualified).toBe(false);
    expect(predatingEvidence?.actualRewardValue).toBeNull();
    expect(predatingEvidence?.incrementalRewardValue).toBeNull();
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

    expect(comparison?.bestCard.rewardCap).toBe(7000);
    expect(comparison?.homeEvidenceQualified).toBe(false);
  });
});
