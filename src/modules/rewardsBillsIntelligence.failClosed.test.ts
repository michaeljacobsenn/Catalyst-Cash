import { describe, expect, it } from "vitest";

import {
  buildBillRewardRecommendation as buildVerifiedBillRewardRecommendation,
  buildNearbyRewardIntelligence as buildVerifiedNearbyRewardIntelligence,
} from "./rewardsBillsIntelligence";

const CATEGORY_EVIDENCE_AT = "2026-07-27T11:00:00.000Z";
const storage = new Map<string, string>();

globalThis.localStorage = {
  getItem(key: string) {
    return storage.has(key) ? storage.get(key) || null : null;
  },
  setItem(key: string, value: string) {
    storage.set(key, String(value));
  },
  removeItem(key: string) {
    storage.delete(key);
  },
} as Storage;

function buildBillRewardRecommendation(
  input: Parameters<typeof buildVerifiedBillRewardRecommendation>[0],
) {
  return buildVerifiedBillRewardRecommendation({ ...input, evidenceMode: "manual-preview" });
}

function buildNearbyRewardIntelligence(
  input: Parameters<typeof buildVerifiedNearbyRewardIntelligence>[0],
) {
  return buildVerifiedNearbyRewardIntelligence({ ...input, evidenceMode: "manual-preview" });
}

describe("rewards and bills fail-closed boundaries", () => {
  it("fails closed when no trusted category boundary is integrated", () => {
    const recommendation = buildVerifiedBillRewardRecommendation({
      bill: {
        id: "bill-general",
        name: "General purchase",
        amount: 100,
        category: "shopping",
        chargedToId: "verified",
      },
      cards: [
        { id: "verified", institution: "Alliant", name: "Alliant Cashback Visa Signature Credit Card" },
        { id: "unverified", institution: "Chase", name: "Chase Freedom Unlimited" },
      ],
      referenceDate: new Date("2026-07-27T12:00:00.000Z"),
    });

    expect(recommendation).toMatchObject({
      categoryEvidenceQualified: false,
      bestCard: null,
      runnerUp: null,
      action: "review",
      valueEstimate: 0,
      projectedValueEstimate: 0,
    });
  });

  it("blocks inference-only automatic guidance while preserving manual previews", () => {
    const cards = [
      { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
      { id: "dining", institution: "Chase", name: "Chase Freedom Flex" },
    ];
    const bill = {
      id: "bill-beanie",
      name: "Beanie Cafe membership",
      amount: 100,
      category: "dining",
      chargedToId: "flat",
    };
    const candidate = {
      id: "beanie",
      name: "Beanie Cafe",
      category: "dining" as const,
      color: null,
      distanceMeters: 210,
      confidence: "medium" as const,
      source: "inferred" as const,
      descriptor: "Cafe",
      areaLabel: "Nearby",
    };
    const referenceDate = new Date("2026-07-27T12:00:00.000Z");

    const automaticBill = buildVerifiedBillRewardRecommendation({ bill, cards, referenceDate });
    expect(automaticBill).toMatchObject({
      categoryEvidenceQualified: false,
      bestCard: null,
      action: "review",
      detail: "",
      valueEstimate: 0,
      projectedValueEstimate: 0,
    });

    const previewBill = buildBillRewardRecommendation({ bill, cards, referenceDate });
    expect(previewBill.bestCard).not.toBeNull();
    expect(previewBill.valueEstimate).toBeGreaterThan(0);

    const automaticNearby = buildVerifiedNearbyRewardIntelligence({ candidate, cards, referenceDate });
    expect(automaticNearby).toMatchObject({
      categoryEvidenceQualified: false,
      bestCard: null,
      runnerUp: null,
      recommendationScore: 0,
    });

    const previewNearby = buildNearbyRewardIntelligence({ candidate, cards, referenceDate });
    expect(previewNearby.bestCard).not.toBeNull();
    expect(previewNearby.recommendationScore).toBeGreaterThan(0);

    const booleanAttempt = buildVerifiedBillRewardRecommendation({
      bill: { ...bill, categoryEvidenceQualified: true } as never,
      cards,
      referenceDate,
    });
    expect(booleanAttempt.categoryEvidenceQualified).toBe(false);
    expect(booleanAttempt.bestCard).toBeNull();

    const frozenLookalike = Object.freeze({
      schemaVersion: 1,
      origin: "user-confirmed",
      category: "dining",
      recordId: bill.id,
      confirmationId: "forged-confirmation",
      confirmedAt: CATEGORY_EVIDENCE_AT,
    });
    const forgedAttempt = buildVerifiedBillRewardRecommendation({
      bill: { ...bill, categoryEvidence: frozenLookalike as never },
      cards,
      referenceDate,
    });
    expect(forgedAttempt.categoryEvidenceQualified).toBe(false);
    expect(forgedAttempt.valueEstimate).toBe(0);

  });

});
