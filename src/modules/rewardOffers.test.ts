import { describe, expect, it } from "vitest";

import { getBestRewardOfferBoost, normalizeRewardOffers, rewardOfferMatches } from "./rewardOffers";

describe("rewardOffers", () => {
  it("normalizes and filters unusable offers", () => {
    expect(
      normalizeRewardOffers([
        { id: "ok", merchantName: "Target", percentBack: "10%" },
        { id: "invalid-date", merchantName: "Uber", percentBack: 5, expiresAt: "tomorrow" },
        { id: "missing-value", merchantName: "Amazon" },
        { id: "missing-target", percentBack: 5 },
      ])
    ).toEqual([
      expect.objectContaining({ id: "ok", merchantName: "Target", percentBack: 10 }),
      expect.objectContaining({ id: "invalid-date", merchantName: "Uber", expiresAt: null }),
    ]);
  });

  it("matches active merchant offers to the intended card", () => {
    expect(
      rewardOfferMatches({
        offer: { id: "target", cardId: "prime", merchantName: "Target", percentBack: 10 },
        card: { id: "prime", name: "Prime Visa", institution: "Chase" },
        category: "shopping",
        merchantName: "Target Store",
        referenceDate: new Date("2026-04-15T12:00:00"),
      })
    ).toBe(true);
  });

  it("computes the best value after minimum spend and caps", () => {
    expect(
      getBestRewardOfferBoost({
        offers: [
          { id: "small", cardId: "prime", merchantName: "Target", percentBack: 5 },
          { id: "best", cardId: "prime", merchantName: "Target", percentBack: 15, maxReward: 12 },
        ],
        card: { id: "prime", name: "Prime Visa", institution: "Chase" },
        merchantName: "Target",
        category: "shopping",
        spendAmount: 100,
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "best" }),
      value: 12,
      yieldBoost: 12,
    });
  });

  it("ignores expired offers and offers that have not met the minimum spend", () => {
    const card = { id: "prime", name: "Prime Visa", institution: "Chase" };

    expect(
      getBestRewardOfferBoost({
        offers: [
          { id: "expired", cardId: "prime", merchantName: "Target", percentBack: 25, expiresAt: "2026-04-01" },
          { id: "too-small", cardId: "prime", merchantName: "Target", fixedValue: 20, minSpend: 75 },
          { id: "eligible", cardId: "prime", merchantName: "Target", percentBack: 6 },
        ],
        card,
        merchantName: "Target",
        category: "shopping",
        spendAmount: 50,
        referenceDate: new Date("2026-04-15T12:00:00"),
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "eligible" }),
      value: 3,
      yieldBoost: 6,
    });
  });

  it("supports any-card category offers with customer-friendly category aliases", () => {
    const diningCard = { id: "amex", name: "Amex Gold", institution: "American Express" };
    expect(
      getBestRewardOfferBoost({
        offers: [
          { id: "any-dining", category: "dining", percentBack: 10 },
          { id: "gas", category: "gas", percentBack: 20 },
        ],
        card: diningCard,
        merchantName: "Local Restaurant",
        category: "Food & Drink",
        spendAmount: 100,
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "any-dining" }),
      value: 10,
      yieldBoost: 10,
    });
  });
});
