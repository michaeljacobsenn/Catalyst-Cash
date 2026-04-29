import { describe, expect, it } from "vitest";

import { buildRewardDecisionPromptContext } from "./rewardsDecisionContext";

describe("rewards decision context", () => {
  it("summarizes activated offers and welcome bonuses for AI and audit decisions", () => {
    const context = buildRewardDecisionPromptContext({
      activeOffers: [
        {
          id: "offer-1",
          cardId: "card-1",
          cardName: "Freedom Unlimited",
          merchantName: "Target",
          category: "shopping",
          percentBack: 10,
          minSpend: 50,
          maxReward: 12,
          expiresAt: "2026-05-15",
          notes: "One use",
        },
      ],
      signupBonusProgress: [
        {
          bonus: {
            id: "bonus-1",
            cardId: "card-2",
            cardName: "Sapphire Preferred",
            rewardAmount: 60000,
            rewardCurrency: "CHASE_UR",
            spendRequired: 4000,
            endDate: "2026-07-01",
          },
          card: { id: "card-2", name: "Sapphire Preferred", institution: "Chase" },
          rewardValue: 900,
          remainingSpend: 1200,
          progressPct: 70,
          daysLeft: 63,
          requiredDailySpend: 19.05,
          bonusYield: 22.5,
          status: "on_track",
        } as never,
      ],
    });

    expect(context).toMatchObject({
      activeOfferCount: 1,
      activeWelcomeBonusCount: 1,
      offers: [
        expect.objectContaining({
          cardName: "Freedom Unlimited",
          target: "Target",
          benefit: "10% back",
          minSpend: 50,
          maxReward: 12,
        }),
      ],
      welcomeBonuses: [
        expect.objectContaining({
          cardName: "Sapphire Preferred",
          reward: "60,000 CHASE_UR",
          rewardValue: 900,
          spendRemaining: 1200,
          effectiveBonusYield: 22.5,
        }),
      ],
    });
    expect(context?.rankingInstruction).toContain("does not encourage unnecessary spending");
  });
});
