import { describe, expect, it } from "vitest";

import { injectOTACatalog } from "../../rewardsCatalog.js";
import { buildRewardComparison } from "./helpers";

describe("transaction reward evidence", () => {
  it("builds a reward comparison with actual and best-card value", () => {
    const comparison = buildRewardComparison(
      {
        amount: 100,
        category: "shopping",
        accountName: "Quicksilver",
        institution: "Capital One",
      },
      [
        { id: "used", name: "Quicksilver Cash Rewards" },
        { id: "best", name: "Apple Card" },
      ] as never[],
      undefined
    );

    expect(comparison?.usedDisplayName).toBe("Quicksilver Cash Rewards");
    expect(comparison?.actualYield).toBe(1.5);
    expect(comparison?.optimalYield).toBe(2);
    expect(comparison?.actualRewardValue).toBeCloseTo(1.5);
    expect(comparison?.optimalRewardValue).toBeCloseTo(2);
    expect(comparison?.incrementalRewardValue).toBeCloseTo(0.5);
    expect(comparison?.usedOptimal).toBe(false);
  });

  it("qualifies Home reward math only when the exact Ledger comparison is source-backed and unboosted", () => {
    const transaction = {
      amount: 100,
      date: "2026-07-20",
      category: "dining",
      merchantName: "Restaurant",
      linkedCardId: "used-card",
    };
    const cards = [
      { id: "used-card", name: "Platinum Mastercard", institution: "Capital One" },
      { id: "best-card", name: "Regions Prestige Visa Signature", institution: "Regions" },
    ] as never[];
    const evidenceReferenceDate = "2026-07-22T12:00:00.000Z";

    const sourced = buildRewardComparison(transaction, cards, undefined, { evidenceReferenceDate });
    expect(sourced).toMatchObject({
      actualRewardValue: 0,
      optimalRewardValue: 3,
      incrementalRewardValue: 3,
      homeEvidenceQualified: true,
    });

    const offerBoosted = buildRewardComparison(transaction, cards, undefined, {
      evidenceReferenceDate,
      activeOffers: [{
        id: "unverified-offer",
        cardId: "best-card",
        category: "dining",
        percentBack: 10,
        startsAt: "2026-07-01",
        expiresAt: "2026-08-01",
      }],
    });
    expect(offerBoosted?.homeEvidenceQualified).toBe(false);

    const manuallyOverridden = buildRewardComparison(
      transaction,
      [
        { id: "used-card", name: "Platinum Mastercard", institution: "Capital One", rewardRateOverrides: { dining: 20 } },
        cards[1],
      ] as never[],
      undefined,
      { evidenceReferenceDate }
    );
    expect(manuallyOverridden?.homeEvidenceQualified).toBe(false);

    const predatingEvidence = buildRewardComparison(
      { ...transaction, date: "2026-07-01" },
      cards,
      undefined,
      { evidenceReferenceDate }
    );
    expect(predatingEvidence?.homeEvidenceQualified).toBe(false);
  });

  it("keeps historically ambiguous capped-card math out of Home", () => {
    injectOTACatalog({
      "Synthetic Sourced Capped Card": {
        currency: "CASH",
        dining: 5,
        "catch-all": 1,
        caps: { dining: 1000 },
        capPeriods: { dining: "quarter" },
        source: "https://issuer.example/synthetic-capped-card",
        lastReviewed: "2026-07-10",
      },
    });
    const comparison = buildRewardComparison({
      amount: 100,
      date: "2026-07-20",
      category: "dining",
      merchantName: "Restaurant",
      linkedCardId: "used-card",
    }, [
      { id: "used-card", name: "Platinum Mastercard", institution: "Capital One" },
      { id: "capped-card", name: "Synthetic Sourced Capped Card", institution: "Issuer" },
    ] as never[], undefined, {
      evidenceReferenceDate: "2026-07-22T12:00:00.000Z",
    });

    expect(comparison?.bestCard.rewardCap).toBe(1000);
    expect(comparison?.homeEvidenceQualified).toBe(false);
  });
});
