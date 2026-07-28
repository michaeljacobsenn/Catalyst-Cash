import { describe, expect, it } from "vitest";

import {
  REWARDS_CATALOG,
  getActiveRewardsEvidenceReceipt,
  getCardMultiplier,
  getHomeRewardRuleEvidence,
  getVerifiedCardMultiplier,
  injectOTACatalog,
  rankOptimalCards,
  rankOptimalCardsForManualPreview,
  validateRewardsEvidenceReceipt,
} from "./rewardsCatalog.js";

describe("Home reward rule evidence", () => {
  const currentReference = new Date("2026-07-27T12:00:00.000Z");

  it("withholds every partial receipt row until its complete record binding exists", () => {
    expect(getHomeRewardRuleEvidence(
      "Alliant Cashback Visa Signature Credit Card",
      currentReference,
    )).toMatchObject({
      eligible: false,
      cardKey: "Alliant Cashback Visa Signature Credit Card",
      reason: "record_evidence_binding_missing",
    });
    expect(getHomeRewardRuleEvidence(
      "Chase Freedom Unlimited",
      currentReference,
    )).toMatchObject({
      eligible: false,
      reason: "reward_rule_unverified",
    });
    expect(getHomeRewardRuleEvidence(
      "Alliant Cashback Visa Signature Credit Card",
      new Date("2026-07-29T12:00:00.000Z"),
    )).toMatchObject({
      eligible: false,
      reason: "evidence_receipt_stale",
    });
    expect(getHomeRewardRuleEvidence(
      "American Airlines AAdvantage MileUp Card",
      currentReference,
    )).toMatchObject({
      eligible: false,
      reason: "record_evidence_binding_missing",
    });
  });

  it("keeps the automatic multiplier entrypoint closed without a complete binding", () => {
    expect(getVerifiedCardMultiplier({
      id: "partial",
      name: "Alliant Cashback Visa Signature Credit Card",
      rewardRateOverrides: { dining: 9 },
    }, "dining", {
      evidenceReferenceDate: currentReference,
      issuerBoosts: { dining: { factor: 10 } },
    })).toBeNull();
    expect(getVerifiedCardMultiplier(
      { id: "unverified", name: "Chase Sapphire Preferred" },
      "dining",
      { evidenceReferenceDate: currentReference },
    )).toBeNull();
  });

  it("keeps partial evidence structurally reusable but rejects unsigned mutation", () => {
    const receipt = getActiveRewardsEvidenceReceipt();
    expect(validateRewardsEvidenceReceipt(receipt)).toBe(true);

    const tamperedReceipt = structuredClone(receipt);
    tamperedReceipt.rows["Alliant Cashback Visa Signature Credit Card"]
      .resolvedRow["catch-all"] = 9;
    expect(validateRewardsEvidenceReceipt(tamperedReceipt)).toBe(false);

    expect(injectOTACatalog({
      "Alliant Cashback Visa Signature Credit Card": {
        ...REWARDS_CATALOG["Alliant Cashback Visa Signature Credit Card"],
        "catch-all": 9,
      },
    }, null, null, receipt)).toBe(false);
    expect(REWARDS_CATALOG["Alliant Cashback Visa Signature Credit Card"]["catch-all"])
      .toBe(1.5);
  });

  it("rejects a self-consistent one-row forged receipt without a verified envelope", () => {
    const receipt = structuredClone(getActiveRewardsEvidenceReceipt());
    const cardName = "Alliant Cashback Visa Signature Credit Card";
    const forgedCatalog = {
      [cardName]: {
        ...REWARDS_CATALOG[cardName],
        "catch-all": 20,
      },
    };
    receipt.rows = {
      [cardName]: {
        ...receipt.rows[cardName],
        resolvedRow: forgedCatalog[cardName],
        claimSetHash: "a".repeat(64),
        contentHash: "b".repeat(64),
        evidenceCaptureHash: "c".repeat(64),
        rowFactHash: "d".repeat(64),
        sourcePolicyHash: "e".repeat(64),
      },
    };

    expect(injectOTACatalog(
      forgedCatalog,
      null,
      null,
      receipt,
    )).toBe(false);
    expect(REWARDS_CATALOG[cardName]["catch-all"]).toBe(1.5);
  });

  it("fails automatic ranking closed while preserving an explicit manual preview", () => {
    const cards = [
      {
        id: "partial",
        name: "Alliant Cashback Visa Signature Credit Card",
        rewardRateOverrides: { dining: 9 },
      },
      { id: "unverified", name: "Chase Freedom Unlimited" },
      { id: "unknown", name: "Unknown Unlimited Card" },
      { id: "unvalued", name: "American Airlines AAdvantage MileUp Card" },
    ];
    expect(rankOptimalCards(cards, "dining", { CASH: 4 }, {
      evidenceReferenceDate: currentReference,
    })).toEqual([]);

    expect(rankOptimalCardsForManualPreview(cards, "dining")?.map((card) => card.id))
      .toContain("unknown");
    expect(rankOptimalCards(cards, "dining", {}, {
      evidenceReferenceDate: new Date("2026-07-29T12:00:00.000Z"),
    })).toEqual([]);
  });

  it("marks zero-value manual rate overrides as overrides instead of trusted catalog math", () => {
    expect(getCardMultiplier("Regions Prestige Visa Signature", "dining", {}, {
      card: {
        id: "regions",
        name: "Regions Prestige Visa Signature",
        rewardRateOverrides: { dining: 0 },
      },
    })).toMatchObject({
      multiplier: 0,
      effectiveYield: 0,
      rateOverrideApplied: true,
    });
  });
});
