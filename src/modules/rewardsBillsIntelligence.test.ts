import { afterEach, describe, expect, it } from "vitest";

import { buildBillRewardRecommendation, buildNearbyRewardIntelligence, getRewardCatalogFreshness } from "./rewardsBillsIntelligence";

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

  it("marks catalog status stale after a week", () => {
    localStorage.setItem("ota_catalog_synced_at", "2026-04-20T10:00:00.000Z");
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
});
