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

  it("admits only fresh, exact, cash-valued receipt rows", () => {
    expect(getHomeRewardRuleEvidence("Alliant Cashback Visa Signature Credit Card", currentReference)).toMatchObject({
      eligible: true,
      cardKey: "Alliant Cashback Visa Signature Credit Card",
      currency: "CASH",
      evidenceAlgorithmVersion: "rewards-semantic-evidence-v4",
    });
    expect(getHomeRewardRuleEvidence("Chase Freedom Unlimited", currentReference)).toMatchObject({
      eligible: false,
      reason: "reward_rule_unverified",
    });
    expect(getHomeRewardRuleEvidence("Alliant Cashback Visa Signature Credit Card", new Date("2026-07-29T12:00:00.000Z"))).toMatchObject({
      eligible: false,
      reason: "evidence_receipt_stale",
    });
    expect(getHomeRewardRuleEvidence("American Airlines AAdvantage MileUp Card", currentReference)).toMatchObject({
      eligible: false,
      reason: "valuation_unverified",
    });
  });

  it("provides one strict multiplier entrypoint for automatic guidance", () => {
    expect(getVerifiedCardMultiplier({
      id: "verified",
      name: "Alliant Cashback Visa Signature Credit Card",
      rewardRateOverrides: { dining: 9 },
    }, "dining", {
      evidenceReferenceDate: currentReference,
      issuerBoosts: { dining: { factor: 10 } },
    })).toMatchObject({
      multiplier: 1.5,
      effectiveYield: 1.5,
      evidenceMode: "verified",
      evidenceQualified: true,
      rateOverrideApplied: false,
      issuerBoostApplied: false,
    });
    expect(getVerifiedCardMultiplier(
      { id: "unverified", name: "Chase Sapphire Preferred" },
      "dining",
      { evidenceReferenceDate: currentReference }
    )).toBeNull();
  });

  it("binds every receipt row to the exact resolved catalog row", () => {
    const receipt = getActiveRewardsEvidenceReceipt();
    expect(validateRewardsEvidenceReceipt(receipt)).toBe(true);

    const tamperedReceipt = structuredClone(receipt);
    tamperedReceipt.rows["Alliant Cashback Visa Signature Credit Card"].resolvedRow["catch-all"] = 9;
    expect(validateRewardsEvidenceReceipt(tamperedReceipt)).toBe(false);

    expect(injectOTACatalog({
      "Alliant Cashback Visa Signature Credit Card": {
        ...REWARDS_CATALOG["Alliant Cashback Visa Signature Credit Card"],
        "catch-all": 9,
      },
    }, null, null, receipt)).toBe(false);
    expect(REWARDS_CATALOG["Alliant Cashback Visa Signature Credit Card"]["catch-all"]).toBe(1.5);
  });

  it("fails automatic ranking closed while preserving an explicit manual preview", () => {
    const cards = [
      {
        id: "verified",
        name: "Alliant Cashback Visa Signature Credit Card",
        rewardRateOverrides: { dining: 9 },
      },
      { id: "unverified", name: "Chase Freedom Unlimited" },
      { id: "unknown", name: "Unknown Unlimited Card" },
      { id: "unvalued", name: "American Airlines AAdvantage MileUp Card" },
    ];
    const ranked = rankOptimalCards(cards, "dining", { CASH: 4 }, {
      evidenceReferenceDate: currentReference,
    });

    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({
      id: "verified",
      effectiveYield: 1.5,
      evidenceMode: "verified",
      evidenceQualified: true,
      rateOverrideApplied: false,
    });

    expect(rankOptimalCardsForManualPreview(cards, "dining")?.map((card) => card.id)).toContain("unknown");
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
