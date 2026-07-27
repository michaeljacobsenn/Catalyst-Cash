import { describe, expect, it } from "vitest";

import { REWARDS_CATALOG, getCardMultiplier, rankOptimalCardsForManualPreview } from "./rewardsCatalog.js";

describe("July 2026 American Express catalog verification", () => {
  it("applies the current portal, hotel, and shared-cap rules", () => {
    expect(getCardMultiplier("American Express Business Gold Card", "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(1);
    expect(getCardMultiplier("American Express Business Gold Card", "travel", {}, { merchantName: "Amex Travel", merchantMcc: 4511 }).multiplier).toBe(3);
    expect(getCardMultiplier("The Business Platinum Card from American Express", "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(1);
    expect(getCardMultiplier("The Business Platinum Card from American Express", "travel", {}, { merchantName: "Amex Travel", merchantMcc: 4511 }).multiplier).toBe(5);

    expect(getCardMultiplier("Delta SkyMiles Platinum American Express Card", "groceries").multiplier).toBe(2);
    expect(getCardMultiplier("Delta SkyMiles Platinum American Express Card", "travel", {}, { merchantName: "Marriott Marquis" }).multiplier).toBe(3);
    expect(getCardMultiplier("Delta SkyMiles Platinum Business American Express Card", "dining").multiplier).toBe(1);
    expect(getCardMultiplier("Delta SkyMiles Platinum Business American Express Card", "travel", {}, { merchantName: "Marriott Marquis" }).multiplier).toBe(3);

    expect(getCardMultiplier("Marriott Bonvoy Bevy American Express Card", "dining")).toMatchObject({ multiplier: 4, base: 2, cap: 15000, capPeriod: "year", capKey: "bevy-dining-grocery" });
    expect(getCardMultiplier("Marriott Bonvoy Bevy American Express Card", "groceries")).toMatchObject({ multiplier: 4, base: 2, capKey: "bevy-dining-grocery" });
    expect(rankOptimalCardsForManualPreview(
      [{ id: "bevy", name: "Marriott Bonvoy Bevy American Express Card" }],
      "dining",
      {},
      { spendAmount: 100, usedCaps: { bevy: { "bevy-dining-grocery": 15000 } } }
    )[0]).toMatchObject({ multiplier: 4, effectiveYield: 1.54 });

    expect(getCardMultiplier("Marriott Bonvoy Brilliant American Express Card", "groceries").multiplier).toBe(2);
    expect(getCardMultiplier("The Platinum Card from American Express", "travel", {}, { merchantName: "Delta Air Lines" })).toMatchObject({ multiplier: 5 });
  });

  it("pins the current standard annual fees for the verified cohort", () => {
    const expectedFees = {
      "American Express Blue Business Cash Card": 0,
      "American Express Blue Business Plus Card": 0,
      "American Express Blue Cash Everyday Card": 0,
      "American Express Blue Cash Preferred Card": 95,
      "American Express Business Gold Card": 375,
      "The Business Platinum Card from American Express": 895,
      "Delta SkyMiles Blue American Express Card": 0,
      "Delta SkyMiles Gold American Express Card": 150,
      "Delta SkyMiles Gold Business American Express Card": 150,
      "Delta SkyMiles Platinum American Express Card": 350,
      "Delta SkyMiles Platinum Business American Express Card": 350,
      "Delta SkyMiles Reserve American Express Card": 650,
      "Delta SkyMiles Reserve Business American Express Card": 650,
      "American Express Gold Credit Card": 325,
      "American Express Graphite Business Cash Unlimited Card": 295,
      "Marriott Bonvoy Bevy American Express Card": 250,
      "Marriott Bonvoy Brilliant American Express Card": 650,
      "The Platinum Card from American Express": 895,
    };
    for (const [cardName, annualFee] of Object.entries(expectedFees)) {
      expect(REWARDS_CATALOG[cardName]).toMatchObject({ annualFee, lastReviewed: "2026-07-22" });
      expect(REWARDS_CATALOG[cardName].source).toMatch(/^https:\/\/www\.americanexpress\.com\//);
    }
  });
});
