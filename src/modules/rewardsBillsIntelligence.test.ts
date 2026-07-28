import { afterEach, describe, expect, it } from "vitest";

import {
  buildBillRewardRecommendation as buildVerifiedBillRewardRecommendation,
  buildNearbyRewardIntelligence as buildVerifiedNearbyRewardIntelligence,
  getRewardCatalogFreshness,
} from "./rewardsBillsIntelligence";
import type { SignupBonusProgress } from "./signupBonuses";

const CATEGORY_EVIDENCE_AT = "2026-07-27T11:00:00.000Z";
const storage = new Map<string, string>();

function buildBillRewardRecommendation(
  input: Parameters<typeof buildVerifiedBillRewardRecommendation>[0]
) {
  return buildVerifiedBillRewardRecommendation({ ...input, evidenceMode: "manual-preview" });
}

function buildNearbyRewardIntelligence(
  input: Parameters<typeof buildVerifiedNearbyRewardIntelligence>[0]
) {
  return buildVerifiedNearbyRewardIntelligence({ ...input, evidenceMode: "manual-preview" });
}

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

describe("rewards and bills intelligence", () => {
  afterEach(() => {
    storage.clear();
  });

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

  it("builds a nearby recommendation with runner-up context", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const intelligence = buildNearbyRewardIntelligence({
      candidate: {
        id: "beanie",
        name: "Beanie Cafe",
        category: "dining",
        color: null,
        distanceMeters: 210,
        confidence: "medium",
        source: "inferred",
        descriptor: "Cafe",
        areaLabel: "Nearby",
      },
      cards: [
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
        { id: "dining", institution: "Chase", name: "Chase Freedom Flex" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(intelligence.bestCard?.id).toBe("dining");
    expect(intelligence.runnerUp?.id).toBe("flat");
    expect(intelligence.reason).toContain("Dining match");
    expect(intelligence.confidenceLabel).toBe("Good match");
    expect(intelligence.confidenceReasons).toContain("Likely merchant-category match");
    expect(intelligence.freshness.status).toBe("unverified");
    expect(intelligence.freshness.reviewedAt).toBeNull();
  });

  it("does not infer catalog currentness from a cached sync date", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-08-01T10:00:00.000Z");
    const freshness = getRewardCatalogFreshness(new Date("2026-10-10T10:00:00.000Z"));
    expect(freshness.status).toBe("unverified");
    expect(freshness.reviewedAt).toBeNull();
  });

  it("recommends moving a recurring bill to the stronger rewards card", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Beanie Cafe membership",
        amount: 100,
        category: "dining",
        chargedToId: "flat",
      },
      cards: [
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
        { id: "dining", institution: "Chase", name: "Chase Freedom Flex" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.action).toBe("move");
    expect(recommendation.bestCard?.id).toBe("dining");
    expect(recommendation.currentCard?.id).toBe("flat");
    expect(recommendation.valueEstimate).toBeGreaterThan(0);
    expect(recommendation.headline).toContain("Chase Freedom Flex");
    expect(recommendation.detail).toContain("Switch to Chase Freedom Flex");
    expect(recommendation.detail).not.toContain("chase_ur");
  });

  it("uses coaching language and user-facing card names for recurring bill confirmations", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "AMZN*PRIME",
        amount: 80,
        category: "subs",
        chargedToId: "prime",
      },
      cards: [
        { id: "prime", institution: "Chase", name: "Prime Visa" },
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.detail).toBe("Earning 5% cash back with Prime Visa on online shopping.");
    expect(recommendation.detail).not.toContain("chase_ur");
  });

  it("does not treat cloud, warranty, or AI subscriptions as streaming rewards", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const cards = [
      { id: "delta", institution: "American Express", name: "Delta SkyMiles Gold Business Card" },
      { id: "sapphire", institution: "Chase", name: "Chase Sapphire Preferred Card" },
      { id: "venture", institution: "Capital One", name: "Capital One Venture Rewards Credit Card" },
    ];

    const bills = ["iCloud+ 200GB", "AppleCare One", "ChatGPT"];
    for (const name of bills) {
      const recommendation = buildBillRewardRecommendation({
        bill: {
          name,
          amount: 25,
          category: "streaming",
          chargedToId: "delta",
        },
        cards,
        referenceDate: new Date("2026-05-01T12:00:00.000Z"),
      });

      expect(recommendation.rewardCategory).toBe("catch-all");
      expect(recommendation.detail).not.toContain("streaming");
      expect(recommendation.bestCard?.id).not.toBe("sapphire");
    }
  });

  it("suppresses rewards-card advice for vehicle financing and payment bills", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Acura ZDX",
        amount: 682,
        category: "gas",
        chargedTo: "Ally Savings Account",
      },
      cards: [
        { id: "venture", institution: "Capital One", name: "Capital One Venture Rewards Credit Card" },
        { id: "strata", institution: "Citi", name: "Citi Strata Premier Card" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.action).toBe("review");
    expect(recommendation.bestCard).toBeNull();
    expect(recommendation.detail).toBe("");
  });

  it("ignores unverified activated merchant offers when ranking recurring bills", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Spotify Family",
        amount: 100,
        category: "streaming",
        chargedToId: "flat",
      },
      cards: [
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
        { id: "offer-card", institution: "Capital One", name: "Capital One Quicksilver Cash Rewards Credit Card" },
      ],
      activeOffers: [{
        id: "spotify-capital-one",
        cardId: "offer-card",
        merchantName: "Spotify",
        percentBack: 10,
        expiresAt: "2026-05-31",
      }],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.action).toBe("keep");
    expect(recommendation.bestCard?.id).toBe("flat");
    expect(recommendation.activeOfferLabel).toBeNull();
    expect(recommendation.valueEstimate).toBe(0);
  });

  it("routes Amazon Prime Student to a Prime Visa rather than a generic catch-all card", () => {
    // Regression: bill literal "Prime Student" carries no "Amazon" substring,
    // so the old inference returned null/catch-all and Venture's 2x CAPITAL_ONE
    // beat Prime Visa's 5x Amazon bonus. We now alias Prime-family names → amazon.
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Prime Student",
        amount: 75,
        category: null,
        chargedToId: "venture",
      },
      cards: [
        { id: "venture", institution: "Capital One", name: "Capital One Venture Rewards Credit Card" },
        { id: "prime", institution: "Chase", name: "Prime Visa" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.bestCard?.id).toBe("prime");
    expect(recommendation.action).toBe("move");
  });

  it("maps Plaid-style 'Food and Drink' category strings to dining ranking", () => {
    // Regression: Plaid category 'Food and Drink' normalizes to 'food drink',
    // which used to leak into ranking as an unknown reward category. With no
    // category signal, ranking degenerated to catch-all and Venture won.
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Local Cafe Membership",
        amount: 200,
        category: "Food and Drink",
        chargedToId: "venture",
      },
      cards: [
        { id: "venture", institution: "Capital One", name: "Capital One Venture Rewards Credit Card" },
        { id: "dining", institution: "Chase", name: "Chase Freedom Flex" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.bestCard?.id).toBe("dining");
  });

  it("does not over-categorize generic 'Service' bills — they stay catch-all", () => {
    // Regression: Plaid's 'Service' / 'Services' shouldn't be promoted to any
    // specific reward category. Ranking should fall back to catch-all and we
    // should not assert dining/travel just because the merchant exists.
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Plaid Technologies Inc",
        amount: 10,
        category: "Services",
        chargedToId: "flat",
      },
      cards: [
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
        { id: "venture", institution: "Capital One", name: "Capital One Venture Rewards Credit Card" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    // We don't pin the winner here (catch-all preference depends on CPP) —
    // just verify the ranker received a defensible category and produced
    // one of the two reasonable winners.
    expect(["flat", "venture"]).toContain(recommendation.bestCard?.id);
  });

  it("does not infer shipping from Gym Membership wording", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Gym Membership",
        amount: 49,
        category: "health",
        chargedToId: "savor",
      },
      cards: [
        { id: "freedom", institution: "Chase", name: "Chase Freedom Unlimited" },
        { id: "savor", institution: "Capital One", name: "SavorOne Rewards" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.rewardCategory).toBe("catch-all");
    expect(recommendation.detail).toBe("");
    expect(recommendation.detail).not.toContain("shipping");
  });

  it("suppresses reasoning when a subscription category has no clear rewards category", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Neighborhood Club",
        amount: 35,
        category: "fitness",
        chargedToId: "flat",
      },
      cards: [
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
        { id: "freedom", institution: "Chase", name: "Chase Freedom Unlimited" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.rewardCategory).toBe("catch-all");
    expect(recommendation.detail).toBe("");
  });

  it("does not fall back to an arbitrary category when uncertain", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Member Services",
        amount: 20,
        category: "membership",
        chargedToId: "flat",
      },
      cards: [
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
        { id: "freedom", institution: "Chase", name: "Chase Freedom Unlimited" },
      ],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.rewardCategory).toBe("catch-all");
    expect(recommendation.detail).toBe("");
    expect(recommendation.detail).not.toContain("shipping");
  });

  it("includes active welcome bonus yield when ranking recurring bills", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-05-01T10:00:00.000Z");
    const signupBonusProgress: SignupBonusProgress = {
      bonus: {
        id: "bonus-1",
        cardId: "new-card",
        cardName: "Capital One Quicksilver Cash Rewards Credit Card",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        endDate: "2026-06-30",
      },
      card: { id: "new-card", institution: "Capital One", name: "Capital One Quicksilver Cash Rewards Credit Card" },
      trackedSpend: 0,
      manualSpent: 0,
      totalSpend: 400,
      remainingSpend: 100,
      progressPct: 80,
      effectiveStartDate: "2026-05-01",
      daysLeft: 60,
      requiredDailySpend: 1.67,
      rewardValue: 200,
      bonusYield: 40,
      matchedTransactionCount: 0,
      dataStatus: "live",
      status: "on-track",
    };
    const recommendation = buildBillRewardRecommendation({
      bill: {
        name: "Phone Plan",
        amount: 50,
        category: "catch-all",
        chargedToId: "flat",
      },
      cards: [
        { id: "flat", institution: "Citi", name: "Citi Double Cash Credit Card" },
        { id: "new-card", institution: "Capital One", name: "Capital One Quicksilver Cash Rewards Credit Card" },
      ],
      signupBonusProgress: [signupBonusProgress],
      referenceDate: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(recommendation.action).toBe("move");
    expect(recommendation.bestCard?.id).toBe("new-card");
    expect(recommendation.signupBonusLabel).toContain("$100 remaining");
    expect(recommendation.valueEstimate).toBe(19.25);
  });

  it("keeps unproved catalog incentive terms out of nearby and bill decisions", () => {
    const referenceDate = new Date("2026-07-20T12:00:00.000Z");
    const cardIncentives = [{
      id: "tracked-discover",
      definitionId: "incentive:discover-it-cash-back-cashback-match",
      kind: "earnings_match",
      cardId: "discover",
      cardName: "Discover it Cash Back",
      issuer: "Discover",
      status: "tracking",
      createdAt: "2026-07-13T20:00:00.000Z",
      updatedAt: "2026-07-13T20:00:00.000Z",
      accountOpenedAt: "2026-07-01",
      matchEndsAt: "2027-07-01",
      eligibilityConfirmedAt: "2026-07-13T20:00:00.000Z",
    }];
    const cards = [
      { id: "flat", institution: "Capital One", name: "Capital One Quicksilver Cash Rewards Credit Card" },
      { id: "discover", institution: "Discover", name: "Discover it Cash Back" },
    ];

    const nearby = buildNearbyRewardIntelligence({
      candidate: {
        id: "shop",
        name: "Local Shop",
        category: "shopping",
        color: null,
        distanceMeters: 100,
        confidence: "medium",
        source: "inferred",
        descriptor: "Shop",
        areaLabel: "Nearby",
      },
      cards,
      cardIncentives,
      spendAmount: 100,
      referenceDate,
    });
    expect(nearby.bestCard?.id).toBe("flat");
    expect(nearby.bestCard?.effectiveYield).toBe(1.5);
    expect(nearby.bestCard?.guidanceYield).toBe(1.5);
    expect(nearby.incentiveLabel).toBeNull();
    expect(nearby.incentiveCaveat).toBeNull();

    const bill = buildBillRewardRecommendation({
      bill: {
        name: "Local Shop membership",
        amount: 100,
        category: "shopping",
        chargedToId: "flat",
      },
      cards,
      cardIncentives,
      referenceDate,
    });
    expect(bill.action).toBe("keep");
    expect(bill.bestCard?.id).toBe("flat");
    expect(bill.valueEstimate).toBe(0);
    expect(bill.projectedValueEstimate).toBe(0);
    expect(bill.incentiveLabel).toBeNull();
    expect(bill.incentiveCaveat).toBeNull();
    expect(bill.detail).not.toContain("Projected first-year match");
  });
});
