import { describe, expect, it } from "vitest";

import { buildRewardDecisionPromptContext } from "./rewardsDecisionContext";

describe("rewards decision incentive evidence", () => {
  it("drops projected incentive dollars while preserving proof-ready user-confirmed payouts", () => {
    const context = buildRewardDecisionPromptContext({
      referenceDate: new Date("2026-07-20T12:00:00.000Z"),
      cardIncentives: [
        {
          id: "tracked-discover",
          definitionId: "incentive:discover-it-cash-back-cashback-match",
          kind: "earnings_match",
          cardId: "discover",
          cardName: "Discover it Cash Back",
          issuer: "Discover",
          status: "tracking",
          createdAt: "2026-07-13T20:00:00.000Z",
          updatedAt: "2026-07-13T20:00:00.000Z",
          accountOpenedAt: "2026-07-01",
          matchEndsAt: "2027-07-01",
          eligibilityConfirmedAt: "2026-07-13T20:00:00.000Z",
          projection: {
            estimatedValueUsd: 120,
            calculatedAt: "2026-07-13T20:00:00.000Z",
            label: "estimate",
          },
        },
        {
          id: "tracked-rise",
          definitionId: "incentive:chase-freedom-rise-autopay-25",
          kind: "task_chain",
          cardId: "rise",
          cardName: "Chase Freedom Rise",
          issuer: "Chase",
          status: "holding",
          createdAt: "2026-07-13T20:00:00.000Z",
          updatedAt: "2026-07-13T20:00:00.000Z",
          projection: {
            estimatedValueUsd: 25,
            calculatedAt: "2026-07-13T20:00:00.000Z",
            label: "estimate",
          },
        },
        {
          id: "received-rise",
          definitionId: "incentive:chase-freedom-rise-autopay-25",
          kind: "task_chain",
          cardId: "rise",
          cardName: "Chase Freedom Rise",
          issuer: "Chase",
          status: "received",
          createdAt: "2026-07-13T20:00:00.000Z",
          updatedAt: "2026-07-20T12:00:00.000Z",
          confirmedPayout: {
            valueUsd: 25,
            postedAt: "2026-07-19",
            confirmedAt: "2026-07-20T11:00:00.000Z",
            confirmationSource: "user",
          },
        },
      ],
    });

    expect(context?.cardIncentives).toEqual([
      expect.objectContaining({
        cardName: "Discover it Cash Back",
        valueStatus: "Tracking only",
        termsEvidenceVerified: false,
        purchaseProjectionEligible: false,
      }),
      expect.objectContaining({
        cardName: "Chase Freedom Rise",
        valueStatus: "Tracking only",
        termsEvidenceVerified: false,
        purchaseProjectionEligible: false,
      }),
      expect.objectContaining({
        cardName: "Chase Freedom Rise",
        valueStatus: "Confirmed received",
        confirmedPayout: {
          valueUsd: 25,
          postedAt: "2026-07-19",
          confirmedAt: "2026-07-20T11:00:00.000Z",
          confirmationSource: "user",
        },
      }),
    ]);
    expect(context?.cardIncentives[0]).not.toHaveProperty("projectedValue");
    expect(context?.cardIncentives[0]).not.toHaveProperty("confirmedPayout");
    expect(context?.cardIncentives[1]).not.toHaveProperty("projectedValue");
    expect(context?.rankingInstruction).toContain("user-confirmed received incentive payout");
  });

  it("omits missed-reward dollars unless the summary and detail evidence are verified", () => {
    const unverified = buildRewardDecisionPromptContext({
      missedRewards: {
        totalMissedValue: 99,
        ruleEvidenceVerified: false,
        details: [{ delta: 99, ruleEvidenceVerified: false }],
      },
    });
    expect(unverified).toBeNull();

    const verified = buildRewardDecisionPromptContext({
      missedRewards: {
        lookbackDays: 90,
        totalMissedValue: 12,
        totalTransactionsEvaluated: 3,
        missedTransactionCount: 2,
        ruleEvidenceVerified: true,
        details: [
          { merchantName: "Verified", delta: 12, ruleEvidenceVerified: true },
          { merchantName: "Rejected", delta: 900, ruleEvidenceVerified: false },
        ],
      },
    });
    expect(verified?.missedRewards).toMatchObject({
      totalMissedValue: 12,
      ruleEvidenceVerified: true,
      details: [{ merchantName: "Verified", delta: 12, ruleEvidenceVerified: true }],
    });
  });
});
