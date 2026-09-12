import { afterEach, describe, expect, it } from "vitest";

import {
  REWARDS_CATALOG,
  getActiveRewardsEvidenceReceipt,
  getCardAnnualFeeEvidence,
  getCardCatalogDefaults,
  getCardMultiplier,
  getHomeRewardRuleEvidence,
  getVerifiedCardMultiplier,
  injectOTACatalog,
  rankOptimalCards,
  rankOptimalCardsForManualPreview,
  validateRewardsEvidenceReceipt,
} from "./rewardsCatalog.js";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "../../shared/recordCurrentnessRuntime.js";

const TEST_RUNTIME_AUTHORIZATION = Object.freeze({
  releaseId: "test-runtime-release",
  payloadValueHash: "a".repeat(64),
  expiresAt: "2099-01-01T00:00:00.000Z",
});

function authorizeDecisionSection(payloadKey) {
  expect(grantDecisionSectionRuntimeAuthorization({
    ...TEST_RUNTIME_AUTHORIZATION,
    payloadKey,
  })).toBe(true);
}

afterEach(() => {
  revokeAllDecisionSectionRuntimeAuthorizations();
});

describe("Home reward rule evidence", () => {
  const currentReference = new Date(getActiveRewardsEvidenceReceipt().generatedAt);

  it("withholds every partial receipt row until its complete record binding exists", () => {
    expect(getHomeRewardRuleEvidence(
      "Alliant Cashback Visa Signature Credit Card",
      currentReference,
    )).toMatchObject({
      eligible: false,
      cardKey: "Alliant Cashback Visa Signature Credit Card",
      reason: "record_currentness_not_authorized",
    });
    authorizeDecisionSection("REWARDS_CATALOG");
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
      new Date(currentReference.getTime() + 2 * 24 * 60 * 60_000),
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

  it("withholds bundled annual fees without a fresh complete annual-fee binding", () => {
    const cardName = "American Express Graphite Business Cash Unlimited Card";
    expect(REWARDS_CATALOG[cardName].annualFee).toBe(295);
    expect(getCardAnnualFeeEvidence(cardName, currentReference)).toMatchObject({
      eligible: false,
      cardKey: cardName,
      annualFee: null,
      reason: "record_currentness_not_authorized",
    });
    authorizeDecisionSection("REWARDS_CATALOG");
    expect(getCardAnnualFeeEvidence(cardName, currentReference)).toMatchObject({
      eligible: false,
      cardKey: cardName,
      annualFee: null,
      reason: "annual_fee_unverified",
    });
    expect(getCardCatalogDefaults(cardName, { evidenceReferenceDate: currentReference })).toMatchObject({
      annualFee: null,
      pointValuation: null,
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
    authorizeDecisionSection("REWARDS_CATALOG");
    authorizeDecisionSection("VALUATIONS");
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

    const shadowedReceipt = structuredClone(receipt);
    shadowedReceipt.rows["Alliant Cashback Visa Signature Credit Card"].sourceUrl =
      shadowedReceipt.rows["Alliant Cashback Visa Signature Credit Card"].resolvedRow.source;
    expect(validateRewardsEvidenceReceipt(shadowedReceipt)).toBe(false);

    const legacyReceipt = structuredClone(receipt);
    legacyReceipt.schemaVersion = 1;
    expect(validateRewardsEvidenceReceipt(legacyReceipt)).toBe(false);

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
    authorizeDecisionSection("REWARDS_CATALOG");
    authorizeDecisionSection("VALUATIONS");
    expect(rankOptimalCards(cards, "dining", { CASH: 4 }, {
      evidenceReferenceDate: currentReference,
    })).toBeNull();

    expect(rankOptimalCardsForManualPreview(cards, "dining")?.map((card) => card.id))
      .toContain("unknown");
    expect(rankOptimalCards(cards, "dining", {}, {
      evidenceReferenceDate: new Date(currentReference.getTime() + 2 * 24 * 60 * 60_000),
    })).toBeNull();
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
