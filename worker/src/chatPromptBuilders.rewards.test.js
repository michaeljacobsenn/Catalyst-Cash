import { describe, expect, it } from "vitest";

import { getChatSystemPrompt } from "./chatPromptBuilders.js";

describe("chat reward prompt trust boundary", () => {
  it("fails closed on client reward money in both chat brief and card tool", () => {
    const prompt = getChatSystemPrompt(
      null,
      {},
      [],
      [],
      [],
      null,
      "",
      null,
      null,
      "openai",
      "",
      [],
      null,
      null,
      {
        cards: [{ name: "Freedom Flex", balance: 0, limit: 5000 }],
        rewards: {
          activeOfferCount: 999,
          activeWelcomeBonusCount: 999,
          offers: [{
            cardName: "Freedom Flex",
            target: "Drugstores",
            benefit: "forbidden-chat-offer 91% back",
            minSpend: 910.01,
            maxReward: 920.02,
          }],
          welcomeBonuses: [{
            cardName: "Sapphire Preferred",
            reward: "forbidden-chat-bonus",
            rewardValue: 930.03,
            spendRemaining: 940.04,
            status: "on-track",
          }],
          cardIncentives: [
            {
              cardName: "Projected card",
              kind: "earnings_match",
              status: "tracking",
              projectedValue: 950.05,
              purchaseProjectionEligible: true,
            },
            {
              cardName: "Confirmed card",
              kind: "task_chain",
              status: "received",
              confirmedPayout: {
                valueUsd: 960.06,
                postedAt: "2026-07-21",
                confirmedAt: "2026-07-22T12:00:00.000Z",
                confirmationSource: "user",
              },
            },
          ],
          missedRewards: {
            totalMissedValue: 970.07,
            missedTransactionCount: 99,
            ruleEvidenceVerified: true,
            details: [{
              id: "chat-proof-ready",
              date: "2026-07-20",
              merchantName: "Grocer",
              usedCard: "Freedom Flex",
              optimalCard: "Verified Card",
              delta: 6.25,
              reasoning: "forbidden client ranking narrative",
              usedCardMatched: true,
              usedCardMatchConfidence: "high",
              sourceScopeComplete: true,
              ruleEvidenceVerified: true,
            }],
          },
        },
      },
      "Which card should I use for groceries?"
    );

    expect(prompt).toContain("card_portfolio:");
    expect(prompt).toContain("Reward tracking (server-qualified):");
    expect(prompt).toContain("1 activated offer tracker(s)");
    expect(prompt).toContain("1 active welcome-bonus tracker(s)");
    expect(prompt).toContain("2 incentive tracker(s)");
    expect(prompt).toContain("user-confirmed received incentive payouts $960.06");
    expect(prompt).toContain("evidence-qualified missed rewards $6.25 across 1 transaction(s)");
    expect(prompt).toContain("terms/values excluded");
    expect(prompt).not.toContain("forbidden-chat-offer");
    expect(prompt).not.toContain("forbidden-chat-bonus");
    expect(prompt).not.toContain("forbidden client ranking narrative");
    expect(prompt).not.toContain("$910.01");
    expect(prompt).not.toContain("$920.02");
    expect(prompt).not.toContain("$930.03");
    expect(prompt).not.toContain("$940.04");
    expect(prompt).not.toContain("$950.05");
    expect(prompt).not.toContain("$970.07");
    expect(prompt).not.toContain("999");
  });
});
