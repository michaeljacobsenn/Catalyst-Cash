import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CARD_INCENTIVE_ESTIMATE_LABEL,
  calculateEarningsMatchProjection,
  estimateEarningsMatchFromCatalogMath,
} from "./cardIncentiveEarningsMatch.js";

function transaction(overrides: Record<string, unknown> = {}) {
  return {
    id: "txn",
    date: "2026-07-05",
    amount: 100,
    category: "shopping",
    description: "Eligible purchase",
    linkedCardId: "discover",
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 6, 13, 12, 0, 0), toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("earnings-match incentive math", () => {
  it("matches only the post-cap eligible reward and never the purchase amount or original reward twice", () => {
    const projection = calculateEarningsMatchProjection([
      {
        transaction: transaction(),
        eligibleRewardValueUsd: 5,
        matchesTrackedCard: true,
      },
    ]);

    expect(projection).toEqual({
      eligibleRewardValueUsd: 5,
      estimatedMatchValueUsd: 5,
      eligibleTransactionCount: 1,
      excludedTransactionCount: 0,
      label: CARD_INCENTIVE_ESTIMATE_LABEL,
    });
    expect(projection.eligibleRewardValueUsd + projection.estimatedMatchValueUsd).toBe(10);
    expect(projection.estimatedMatchValueUsd).not.toBe(100);
  });

  it("never matches fees, interest, transfers, returns, cash equivalents, pending rows, or another card", () => {
    const excluded = [
      transaction({ id: "fee", category: "fees and interest", description: "Annual fee" }),
      transaction({ id: "interest", category: "fees and interest", description: "Purchase interest" }),
      transaction({ id: "transfer", category: "transfer", description: "Balance transfer" }),
      transaction({ id: "return", isCredit: true, description: "Merchant return" }),
      transaction({ id: "cash", description: "Cash advance" }),
      transaction({ id: "gift-card", description: "Gift card purchase" }),
      transaction({ id: "pending", pending: true }),
    ];

    const projection = calculateEarningsMatchProjection([
      {
        transaction: transaction({ id: "eligible" }),
        eligibleRewardValueUsd: 2,
        matchesTrackedCard: true,
      },
      ...excluded.map((entry) => ({
        transaction: entry,
        eligibleRewardValueUsd: 50,
        matchesTrackedCard: true,
      })),
      {
        transaction: transaction({ id: "other-card", linkedCardId: "other" }),
        eligibleRewardValueUsd: 50,
        matchesTrackedCard: false,
      },
    ]);

    expect(projection.eligibleRewardValueUsd).toBe(2);
    expect(projection.estimatedMatchValueUsd).toBe(2);
    expect(projection.eligibleTransactionCount).toBe(1);
    expect(projection.excludedTransactionCount).toBe(8);
  });

  it("applies the incentive after catalog cap and activated-offer math", () => {
    const projection = estimateEarningsMatchFromCatalogMath({
      cards: [
        {
          id: "discover",
          institution: "Discover",
          name: "Discover it Cash Back",
          activeRotatingCategories: ["gas"],
        },
      ],
      transactions: [
        transaction({
          id: "cap-filler",
          date: "2026-07-01",
          amount: 1500,
          category: "gas",
          description: "Fuel before match window",
        }),
        transaction({
          id: "matched",
          date: "2026-07-05",
          amount: 100,
          category: "gas",
          merchantName: "FuelCo",
        }),
      ],
      cardId: "discover",
      windowStart: "2026-07-05",
      windowEnd: "2027-07-05",
      activeOffers: [
        {
          id: "fuel-offer",
          cardId: "discover",
          category: "gas",
          percentBack: 10,
          startsAt: "2026-07-01",
          expiresAt: "2026-07-31",
        },
      ],
    });

    // The rotating cap is already consumed, so the normal reward is 1% base
    // plus the active 10% offer. Cashback Match adds one more $11, not $22.
    expect(projection.eligibleRewardValueUsd).toBe(11);
    expect(projection.estimatedMatchValueUsd).toBe(11);
  });

  it("applies a defined incentive cap only to the added match", () => {
    const projection = calculateEarningsMatchProjection(
      [{
        transaction: transaction(),
        eligibleRewardValueUsd: 20,
        matchesTrackedCard: true,
      }],
      { matchRate: 1, capAmount: 12 }
    );

    expect(projection.eligibleRewardValueUsd).toBe(20);
    expect(projection.estimatedMatchValueUsd).toBe(12);
  });
});
