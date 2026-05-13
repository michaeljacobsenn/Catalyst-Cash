import { afterEach, describe, expect, it } from "vitest";

import { getCardMultiplier, getOptimalCard, getRewardsCatalogMetadata, rankOptimalCards } from "./rewardsCatalog.js";

const storage = new Map();

globalThis.localStorage = {
  getItem(key) {
    return storage.has(key) ? storage.get(key) : null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
  removeItem(key) {
    storage.delete(key);
  },
};

describe("rewardsCatalog merchant-aware bonuses", () => {
  afterEach(() => {
    storage.clear();
  });

  it("keeps DoorDash bonuses scoped to DoorDash merchants", () => {
    expect(getCardMultiplier("DoorDash Rewards Mastercard", "dining").multiplier).toBe(3);
    expect(
      getCardMultiplier("DoorDash Rewards Mastercard", "dining", {}, { merchantName: "DoorDash" }).multiplier
    ).toBe(4);
  });

  it("does not overstate Marriott hotel cards on generic travel", () => {
    expect(getCardMultiplier("Marriott Bonvoy Boundless", "travel").multiplier).toBe(2);
    expect(
      getCardMultiplier("Marriott Bonvoy Boundless", "travel", {}, { merchantName: "Courtyard by Marriott" }).multiplier
    ).toBe(6);
  });

  it("limits United travel bonuses to United flights and direct hotels", () => {
    expect(getCardMultiplier("United Explorer", "travel").multiplier).toBe(1);
    expect(
      getCardMultiplier("United Explorer", "travel", {}, { merchantName: "United Airlines" }).multiplier
    ).toBe(2);
    expect(
      getCardMultiplier("United Explorer", "travel", {}, { merchantName: "Hilton Garden Inn" }).multiplier
    ).toBe(2);
    expect(
      getCardMultiplier("United Explorer", "travel", {}, { merchantName: "Expedia Hotel Booking" }).multiplier
    ).toBe(1);
  });

  it("does not overstate portal-only travel bonuses on generic travel", () => {
    expect(getCardMultiplier("Chase Freedom Unlimited", "travel").multiplier).toBe(1.5);
    expect(
      getCardMultiplier("Chase Freedom Unlimited", "travel", {}, { merchantName: "Chase Travel Portal", bookingChannel: "Chase Travel" }).multiplier
    ).toBe(5);

    expect(getCardMultiplier("The Platinum Card from American Express", "travel", {}, { merchantName: "Hilton Garden Inn" }).multiplier).toBe(1);
    expect(
      getCardMultiplier("The Platinum Card from American Express", "travel", {}, { merchantName: "Delta Air Lines" }).multiplier
    ).toBe(5);
  });

  it("returns cap periods for capped cards", () => {
    localStorage.setItem("ota_rotating_categories", JSON.stringify({ "Discover it Cash Back": ["dining"] }));
    localStorage.setItem("reward-card-preferences", JSON.stringify({ "U.S. Bank Cash+ Visa Signature Card": { selectedCategories: ["streaming"] } }));
    expect(getCardMultiplier("American Express Blue Cash Preferred Card", "groceries").capPeriod).toBe("year");
    expect(getCardMultiplier("Citi Custom Cash Card", "dining").capPeriod).toBe("statement");
    expect(getCardMultiplier("Discover it Cash Back", "dining").capPeriod).toBe("quarter");
    expect(getCardMultiplier("U.S. Bank Cash+ Visa Signature Card", "streaming").capPeriod).toBe("quarter");
  });

  it("uses Autograph Journey travel tiers instead of treating all travel as 5x", () => {
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "travel", {}, { merchantName: "Hilton Garden Inn" }).multiplier).toBe(5);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(4);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "travel", {}, { merchantName: "Expedia" }).multiplier).toBe(3);
  });

  it("keeps store-specific cards scoped to their actual merchants", () => {
    expect(getCardMultiplier("Prime Visa", "online_shopping").multiplier).toBe(1);
    expect(getCardMultiplier("Amazon Business Prime Card", "online_shopping").multiplier).toBe(1);
    expect(getCardMultiplier("Amazon Store Card", "online_shopping").multiplier).toBe(1);
    expect(getCardMultiplier("My Best Buy Credit Cards", "online_shopping").multiplier).toBe(1);

    expect(getCardMultiplier("Prime Visa", "shopping", {}, { merchantName: "Amazon" }).multiplier).toBe(5);
    expect(getCardMultiplier("Amazon Business Prime Card", "shopping", {}, { merchantName: "Amazon Web Services" }).multiplier).toBe(5);
    expect(getCardMultiplier("Amazon Business Card", "shopping", {}, { merchantName: "AWS" }).multiplier).toBe(3);
    expect(getCardMultiplier("Amazon Store Card", "shopping", {}, { merchantName: "Amazon Marketplace" }).multiplier).toBe(5);
    expect(getCardMultiplier("My Best Buy Credit Cards", "shopping", {}, { merchantName: "Best Buy" }).multiplier).toBe(5);
  });

  it("distinguishes Prime Visa aliases from the non-Prime Amazon Visa", () => {
    expect(getCardMultiplier("Chase Amazon Prime Visa", "shopping", {}, { merchantName: "Amazon" }).multiplier).toBe(5);
    expect(getCardMultiplier("Chase Amazon Visa", "shopping", {}, { merchantName: "Amazon" }).multiplier).toBe(3);
  });
});

describe("rewards catalog metadata", () => {
  afterEach(() => {
    storage.clear();
  });

  it("uses built-in metadata when no live catalog has synced", () => {
    const metadata = getRewardsCatalogMetadata(new Date("2026-05-01T12:00:00.000Z"));

    expect(metadata.source).toBe("built-in");
    expect(metadata.version).toBe("2026.05.13");
    expect(metadata.status).toBe("fresh");
  });

  it("reports stale live catalog metadata after the review window", () => {
    localStorage.setItem("ota_catalog_version", "2026.02.20");
    localStorage.setItem("ota_catalog_synced_at", "2026-02-20T10:00:00.000Z");
    localStorage.setItem("ota_catalog_reviewed_at", "2026-02-20T10:00:00.000Z");

    const metadata = getRewardsCatalogMetadata(new Date("2026-05-01T12:00:00.000Z"));

    expect(metadata.source).toBe("live");
    expect(metadata.version).toBe("2026.02.20");
    expect(metadata.status).toBe("stale");
    expect(metadata.isStale).toBe(true);
  });
});

describe("getOptimalCard", () => {
  it("falls back to base earnings for capped cards when cap usage is unknown in conservative mode", () => {
    const best = getOptimalCard(
      [
        { id: "bcp", name: "American Express Blue Cash Preferred Card" },
        { id: "flat", name: "Citi Double Cash Credit Card" },
      ],
      "groceries",
      {},
      { spendAmount: 120, capMode: "conservative" }
    );

    expect(best?.name).toBe("Citi Double Cash Credit Card");
    expect(best?.effectiveYield).toBe(3);
  });

  it("reads nested cap-usage maps by card and category", () => {
    const best = getOptimalCard(
      [
        { id: "bcp", name: "American Express Blue Cash Preferred Card" },
        { id: "flat", name: "Citi Double Cash Credit Card" },
      ],
      "groceries",
      {},
      {
        spendAmount: 200,
        capMode: "conservative",
        usedCaps: {
          bcp: { groceries: 6000 },
        },
      }
    );

    expect(best?.name).toBe("Citi Double Cash Credit Card");
    expect(best?.effectiveYield).toBe(3);
  });

  it("preserves card caveat notes on the selected recommendation", () => {
    const best = getOptimalCard(
      [{ id: "cfu", name: "Chase Freedom Unlimited" }],
      "travel",
      {},
      { merchantName: "Hilton Garden Inn" }
    );

    expect(best?.rewardNotes).toContain("Chase Travel");
    expect(best?.effectiveYield).toBe(2.25);
  });

  it("uses credit headroom and utilization as safety tie-breakers", () => {
    const best = getOptimalCard(
      [
        { id: "nearly-full", name: "Apple Card", balance: 980, limit: 1000 },
        { id: "roomy", name: "Citi Double Cash Credit Card", balance: 100, limit: 5000 },
      ],
      "shopping",
      {},
      { spendAmount: 75 }
    );

    expect(best?.id).toBe("roomy");
    expect(best?.availableCredit).toBe(4900);
  });

  it("returns a ranked stack for explanation and runner-up comparisons", () => {
    const ranked = rankOptimalCards(
      [
        { id: "flat", name: "Citi Double Cash Credit Card" },
        { id: "dining", name: "Chase Freedom Flex" },
      ],
      "dining"
    );

    expect(ranked?.[0]?.id).toBe("dining");
    expect(ranked?.[1]?.id).toBe("flat");
  });

  it("labels unknown imported cards as review-required instead of implying catalog precision", () => {
    const result = getCardMultiplier("Hudson Valley Credit Union credit card ···9876", "dining");

    expect(result.multiplier).toBe(1);
    expect(result.notes).toContain("Rewards unknown");
  });
});
