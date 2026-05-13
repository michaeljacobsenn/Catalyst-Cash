import { afterEach, describe, expect, it } from "vitest";

import { buildBillRewardRecommendation, buildNearbyRewardIntelligence, getRewardCatalogFreshness } from "./rewardsBillsIntelligence";
import type { SignupBonusProgress } from "./signupBonuses";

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

describe("rewards and bills intelligence", () => {
  afterEach(() => {
    storage.clear();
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
    expect(intelligence.freshness.status).toBe("fresh");
  });

  it("marks catalog status stale after the current review window", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-02-20T10:00:00.000Z");
    expect(getRewardCatalogFreshness(new Date("2026-05-01T10:00:00.000Z")).status).toBe("stale");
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
  });

  it("includes activated merchant offers when ranking recurring bills", () => {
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

    expect(recommendation.action).toBe("move");
    expect(recommendation.bestCard?.id).toBe("offer-card");
    expect(recommendation.activeOfferLabel).toContain("$10.00");
    expect(recommendation.valueEstimate).toBeGreaterThan(8);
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
    expect(recommendation.valueEstimate).toBeGreaterThan(19);
  });
});
