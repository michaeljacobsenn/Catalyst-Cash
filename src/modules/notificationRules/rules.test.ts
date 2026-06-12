import { describe, expect, it } from "vitest";

import {
  evaluateNotificationRules,
  evaluateRenewalPriceRiseRule,
  evaluateRewardCapNearingRule,
  evaluateSignupBonusDeadlineRule,
  type NotificationRuleConfig,
} from "./rules";

const baseConfig: NotificationRuleConfig = {
  enabled: true,
  id: 6101,
  title: "Notice",
  body: "Open Catalyst Cash to review your plan.",
  route: "portfolio",
  iconColor: "#2ECC71",
  minDelayMinutes: 5,
  minQuietHours: 24,
  maxPerDay: 1,
  maxPerWeek: 5,
};

describe("notification rule evaluators", () => {
  it("selects an upcoming large renewal without leaking bill details into copy", () => {
    const candidate = evaluateRenewalPriceRiseRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6101, daysBefore: 7, minAmountCents: 25000 },
      renewals: [
        { id: "small", name: "Small", amount: 20, interval: 1, intervalUnit: "months", nextDue: "2026-06-12" },
        { id: "large", name: "Private Merchant", amount: 300, interval: 1, intervalUnit: "months", nextDue: "2026-06-13" },
      ],
    });

    expect(candidate).toMatchObject({
      ruleId: "renewalPriceRise",
      notificationId: 6101,
      route: "portfolio",
      dedupeKey: "renewal:large:2026-06-13",
    });
    expect(candidate?.title).not.toContain("Private Merchant");
    expect(candidate?.body).not.toContain("300");
  });

  it("does not fabricate renewal candidates outside the baked window", () => {
    expect(evaluateRenewalPriceRiseRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, daysBefore: 7, minAmountCents: 25000 },
      renewals: [{ name: "Annual", amount: 500, interval: 1, intervalUnit: "years", nextDue: "2026-06-30" }],
    })).toBeNull();
  });

  it("selects a reward cap only when persisted cap usage is near but not over the limit", () => {
    expect(evaluateRewardCapNearingRule({
      config: { ...baseConfig, id: 6102, thresholdPct: 85 },
      cards: [{ id: "card-1", name: "Rewards", cap: 1500 } as never],
      usedCaps: { "card-1": 1300 },
    })).toMatchObject({ ruleId: "rewardCapNearing", dedupeKey: "reward-cap:card-1" });

    expect(evaluateRewardCapNearingRule({
      config: { ...baseConfig, id: 6102, thresholdPct: 85 },
      cards: [{ id: "card-1", name: "Rewards", cap: 1500 } as never],
      usedCaps: { "card-1": 1500 },
    })).toBeNull();
  });

  it("selects active signup bonus deadlines from cached progress only", () => {
    expect(evaluateSignupBonusDeadlineRule({
      config: { ...baseConfig, id: 6103, daysBefore: 21 },
      progress: [
        { bonus: { id: "bonus-1", cardId: "card-1", rewardAmount: 500, rewardCurrency: "USD", spendRequired: 3000 }, daysLeft: 12, remainingSpend: 100, status: "behind" } as never,
        { bonus: { id: "bonus-2", cardId: "card-2", rewardAmount: 500, rewardCurrency: "USD", spendRequired: 3000 }, daysLeft: 5, remainingSpend: 0, status: "completed" } as never,
      ],
    })).toMatchObject({ ruleId: "signupBonusDeadline", dedupeKey: "signup-bonus:bonus-1" });
  });

  it("orders candidates by operational priority", () => {
    const configs = {
      renewalPriceRise: { ...baseConfig, id: 6101, route: "cashflow", daysBefore: 7, minAmountCents: 25000 },
      rewardCapNearing: { ...baseConfig, id: 6102, thresholdPct: 85 },
      signupBonusDeadline: { ...baseConfig, id: 6103, daysBefore: 21 },
    };

    const candidates = evaluateNotificationRules({
      now: new Date("2026-06-11T12:00:00Z"),
      configs,
      renewals: [{ id: "large", name: "Large", amount: 300, interval: 1, intervalUnit: "months", nextDue: "2026-06-12" }],
      cards: [{ id: "card-1", name: "Rewards", cap: 1500 } as never],
      usedCaps: { "card-1": 1300 },
      signupBonusProgress: [{ bonus: { id: "bonus-1", cardId: "card-1", rewardAmount: 500, rewardCurrency: "USD", spendRequired: 3000 }, daysLeft: 12, remainingSpend: 100, status: "behind" } as never],
    });

    expect(candidates.map((candidate) => candidate.ruleId)).toEqual(["renewalPriceRise", "rewardCapNearing", "signupBonusDeadline"]);
  });
});
