import { describe, expect, it } from "vitest";

import { isRewardReviewCardActive } from "./rewardReviewEligibility";
import { partitionSignupBonusProgressForDecisions } from "./rewardsDecisionContext";

describe("reward decision lifecycle boundaries", () => {
  it("keeps target-reached payout follow-ups separate from active spend guidance", () => {
    const active = { status: "on-track", bonus: { id: "active" } };
    const awaitingPayout = { status: "target_reached", bonus: { id: "awaiting" } };
    const received = { status: "behind", bonus: { id: "received", payoutEvidence: { version: 1 } } };
    const expired = { status: "expired", bonus: { id: "expired" } };

    expect(partitionSignupBonusProgressForDecisions([
      active,
      awaitingPayout,
      received,
      expired,
    ] as never)).toEqual({
      active: [active],
      payoutFollowUp: [awaitingPayout],
    });
  });

  it("uses one active credit-card boundary for Home and Ledger reward review", () => {
    expect(isRewardReviewCardActive({ id: "active", name: "Card", type: "credit" })).toBe(true);
    expect(isRewardReviewCardActive({ id: "legacy", name: "Card" })).toBe(true);
    expect(isRewardReviewCardActive({ id: "debit", name: "Debit", type: "debit" })).toBe(false);
    expect(isRewardReviewCardActive({ id: "archived", name: "Card", type: "credit", status: "archived" } as never)).toBe(false);
  });
});
