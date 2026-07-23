import { describe, expect, it } from "vitest";

import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import { buildValueProof } from "./model";

describe("value proof signup payout deduplication", () => {
  it("counts only one of two matching signup payouts on the same card and posting date", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const evidence = (bonusId: string) => buildSignupBonusPayoutEvidence({
      bonusId,
      cardId: "card-shared",
      rewardCurrency: "CASH",
      postedRewardAmount: 200,
      postedAt: "2026-07-18",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: { valueUsd: 200, centsPerPoint: 100, source: "cash", valuedAt: confirmedAt },
    });
    const first = evidence("bonus-first");
    const second = evidence("bonus-second");

    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      signupBonuses: [
        {
          id: "bonus-first",
          cardId: "card-shared",
          cardName: "Shared Card",
          rewardAmount: 200,
          rewardCurrency: "CASH",
          spendRequired: 500,
          payoutEvidence: first,
        },
        {
          id: "bonus-second",
          cardId: "card-shared",
          cardName: "Shared Card",
          rewardAmount: 200,
          rewardCurrency: "CASH",
          spendRequired: 500,
          payoutEvidence: second,
        },
      ],
    });

    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(result.totalAttestedCents).toBe(20_000);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({ label: "Received · Shared Card", valueStatus: "user_attested" }),
      expect.objectContaining({ label: "Possible Duplicate · Shared Card", valueStatus: "reversed" }),
    ]);
  });
});
