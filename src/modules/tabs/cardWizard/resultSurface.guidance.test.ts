import { describe, expect, it } from "vitest";

import type { CardIncentivePurchaseProjection } from "../../cardIncentiveRecommendationTypes.js";
import { buildContextSlot, type BestCardResultCard } from "./resultSurface.js";

function winner(overrides: Partial<BestCardResultCard> = {}): BestCardResultCard {
  return {
    id: "card-1",
    institution: "Issuer",
    name: "Card",
    multiplier: 3,
    currentMultiplier: 3,
    effectiveYield: 3,
    isFlexible: false,
    potentialMax: null,
    baseMultiplier: 1,
    currency: "CASH",
    cap: null,
    usedCap: 0,
    blendedMsg: null,
    isCappedOut: false,
    cpp: 1,
    utilization: 0,
    rotating: null,
    mobileWallet: null,
    issuerCategory: null,
    effectiveCategory: "dining",
    ...overrides,
  };
}

const signupBonusProjection = {
  bonusId: "bonus-1",
  cardId: "card-1",
  projectedEligibleSpendUsd: 100,
  projectedBonusValueUsd: 16.67,
  projectedBonusYield: 16.67,
  remainingSpendUsd: 800,
  daysLeft: 30,
  label: "Projected Welcome Bonus Allocation" as const,
  caveat: "Conditional on completing the full issuer requirement; not earned now." as const,
};

const cardIncentiveProjection: CardIncentivePurchaseProjection = {
  incentiveId: "incentive-1",
  definitionId: "definition-1",
  cardId: "card-1",
  cardName: "Card",
  earnedRewardValueUsd: 3,
  projectedMatchValueUsd: 3,
  projectedTotalValueUsd: 6,
  earnedYield: 3,
  projectedMatchYield: 3,
  guidanceYield: 6,
  earnedLabel: "Earned now",
  projectedLabel: "Projected first-year match",
  issuerReportedLabel: "Issuer-reported",
  caveat: "Estimate only. The issuer reports the final match after the earning window; it is not realized until you confirm the posting.",
};

describe("Best Card contingent guidance surface", () => {
  it("labels a welcome bonus as modeled and explicitly not earned", () => {
    expect(buildContextSlot(winner({ signupBonusProjection }), false, 100)).toMatchObject({
      label: "Projected Welcome Bonus Allocation",
      value: "+16.67% modeled",
      detail: expect.stringContaining("not earned now"),
    });
  });

  it("itemizes welcome-bonus and first-year-match projections instead of hiding either", () => {
    const slot = buildContextSlot(winner({ signupBonusProjection, cardIncentiveProjection }), false, 100);
    expect(slot).toMatchObject({
      label: "Contingent Guidance",
      value: "+19.67% modeled",
    });
    expect(slot.detail).toContain("Welcome bonus: $16.67");
    expect(slot.detail).toContain("First-year match: $3.00");
    expect(slot.detail).toContain("Neither is earned now");
  });
});
