import { describe, expect, it } from "vitest";

import { getBestRewardOfferBoost, normalizeRewardOffers, rewardOfferMatches } from "./rewardOffers";

describe("rewardOffers", () => {
  it("normalizes and filters unusable offers", () => {
    expect(
      normalizeRewardOffers([
        { id: "ok", merchantName: "Target", percentBack: "10%" },
        { id: "missing-value", merchantName: "Amazon" },
        { id: "missing-target", percentBack: 5 },
      ])
    ).toEqual([
      expect.objectContaining({ id: "ok", merchantName: "Target", percentBack: 10 }),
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
});
