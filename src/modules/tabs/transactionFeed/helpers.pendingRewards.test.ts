import { describe, expect, it } from "vitest";

import { buildRewardComparison, isRewardEligibleTransaction } from "./helpers";

describe("pending reward opportunities", () => {
  it("excludes pending purchases from reward opportunity analysis", () => {
    const pendingPurchase = {
      amount: 80,
      category: "shopping",
      merchantName: "Pending Merchant",
      pending: true,
    };

    expect(isRewardEligibleTransaction(pendingPurchase)).toBe(false);
    expect(
      buildRewardComparison(
        pendingPurchase,
        [{ id: "best", name: "Capital One Venture X Rewards Credit Card" }] as never[],
        undefined
      )
    ).toBeNull();
  });
});
