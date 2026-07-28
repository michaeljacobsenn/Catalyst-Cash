import { describe, expect, it } from "vitest";

import {
  buildRewardOfferTermsFingerprint,
  normalizeRewardOffers,
  type RewardOffer,
} from "../rewardOffers";
import {
  evaluateNotificationRules,
  evaluateBenefitCreditExpiryRule,
  evaluateCardIncentiveDeadlineRule,
  evaluatePromoEndingRule,
  evaluateTrackedOfferExpiryRule,
  evaluateMissedRewardsWeeklyRule,
  evaluateLoyaltyExpiryRule,
  evaluateRenewalPriceRiseRule,
  evaluateRewardCapNearingRule,
  evaluateSignupBonusDeadlineRule,
  evaluateTrialValueSummaryRule,
  type NotificationRuleConfig,
} from "./rules";

function confirmedOffer(offer: RewardOffer, confirmedAt = "2026-01-01") {
  const draft: RewardOffer = {
    ...offer,
    termsSource: "user_confirmed",
    termsConfirmedAt: confirmedAt,
  };
  draft.termsFingerprint = buildRewardOfferTermsFingerprint(draft);
  return normalizeRewardOffers([draft])[0] as RewardOffer;
}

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

  it("selects intro pricing and free-trial endings without leaking provider details", () => {
    const candidate = evaluatePromoEndingRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6107, daysBefore: 7 },
      renewals: [
        { id: "trial", name: "Private Trial", amount: 12, introPrice: 0, freeTrial: true, introEndsAt: "2026-06-16", interval: 1, intervalUnit: "months" },
      ],
    });

    expect(candidate).toMatchObject({
      ruleId: "promoEnding",
      notificationId: 6107,
      dedupeKey: "promo-ending:trial:2026-06-16",
    });
    expect(candidate?.title).not.toContain("Private Trial");
    expect(candidate?.body).not.toContain("Private Trial");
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

  it("labels match deadlines as projected and waits for user confirmation before realization", () => {
    const candidate = evaluateCardIncentiveDeadlineRule({
      now: new Date("2026-07-13T12:00:00.000Z"),
      config: { ...baseConfig, id: 6110, daysBefore: 21 },
      incentives: [{
        id: "tracked-discover",
        definitionId: "incentive:discover-it-cash-back-cashback-match",
        kind: "earnings_match",
        cardId: "discover",
        cardName: "Discover it Cash Back",
        issuer: "Discover",
        status: "tracking",
        createdAt: "2026-07-01T12:00:00.000Z",
        updatedAt: "2026-07-13T12:00:00.000Z",
        accountOpenedAt: "2025-07-20",
        matchEndsAt: "2026-07-20",
        eligibilityConfirmedAt: "2025-07-20T12:00:00.000Z",
      }],
    });

    expect(candidate).toMatchObject({
      ruleId: "cardIncentiveDeadline",
      notificationId: 6110,
      title: "A first-year match window is closing",
      dedupeKey: "card-incentive:tracked-discover:2026-07-20",
    });
    expect(candidate?.body).toContain("Earned now");
    expect(candidate?.body).toContain("issuer-reported match");
    expect(candidate?.body).toContain("stays potential");
    expect(candidate?.body).toContain("Confirmed received");
    expect(evaluateCardIncentiveDeadlineRule({
      now: new Date("2026-07-13T12:00:00.000Z"),
      config: { ...baseConfig, id: 6110, daysBefore: 21 },
      incentives: [{
        id: "unconfirmed",
        definitionId: "incentive:discover-it-cash-back-cashback-match",
        kind: "earnings_match",
        cardId: "discover",
        cardName: "Discover it Cash Back",
        issuer: "Discover",
        status: "tracking",
        createdAt: "2026-07-01T12:00:00.000Z",
        updatedAt: "2026-07-13T12:00:00.000Z",
        accountOpenedAt: "2025-07-20",
        matchEndsAt: "2026-07-20",
      }],
    })).toBeNull();
  });

  it("selects unused benefit credits before reset or expiry", () => {
    expect(evaluateBenefitCreditExpiryRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6104, daysBefore: 21 },
      benefits: [
        { id: "credit-1", cardName: "Reserve", name: "Travel credit", amount: 300, usedAmount: 250, cadence: "annual", nextReset: "2026-06-20", status: "active" },
        { id: "credit-2", cardName: "Gold", name: "Dining credit", amount: 10, usedAmount: 10, cadence: "monthly", nextReset: "2026-06-15", status: "active" },
      ],
    })).toMatchObject({
      ruleId: "benefitCreditExpiry",
      notificationId: 6104,
      dedupeKey: "benefit-credit:credit-1:2026-06-20",
    });
  });

  it("selects tracked offers with confirmed terms and suppresses unverified monetary reminders", () => {
    const now = new Date("2026-06-11T12:00:00Z");
    const config = { ...baseConfig, id: 6105, daysBefore: 21 };
    const unverified = {
      id: "offer-1",
      cardId: "card-1",
      merchantName: "Target",
      fixedValue: 20,
      maxReward: 20,
      usedValue: 5,
      expiresAt: "2026-06-18",
      termsSource: "catalog_reference",
    } as const;
    expect(evaluateTrackedOfferExpiryRule({
      now,
      config,
      offers: [unverified],
    })).toBeNull();

    expect(evaluateTrackedOfferExpiryRule({
      now,
      config,
      offers: [
        confirmedOffer(unverified),
        confirmedOffer({ id: "offer-2", cardId: "card-2", merchantName: "Used", fixedValue: 10, maxReward: 10, usedValue: 10, expiresAt: "2026-06-15" }),
      ],
    })).toMatchObject({
      ruleId: "trackedOfferExpiry",
      notificationId: 6105,
      dedupeKey: "tracked-offer:offer-1:2026-06-18",
    });
  });

  it("selects fixed loyalty expirations for everyone and inactivity risks only for Pro", () => {
    const fixed = {
      id: "fixed",
      name: "Hotel Points",
      balance: 12000,
      status: "active",
      expirationMode: "fixed",
      expiresAt: "2026-06-20",
    } as never;
    expect(evaluateLoyaltyExpiryRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6108, daysBefore: 30 },
      programs: [fixed],
    })).toMatchObject({ ruleId: "loyaltyExpiry" });
    expect(evaluateLoyaltyExpiryRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6108, daysBefore: 30 },
      programs: [fixed],
    })?.dedupeKey.split(":" )).toEqual(["loyalty-expiry", "fixed", "2026-06-20"]);

    const inactivity = {
      id: "inactive",
      name: "Airline Miles",
      balance: 20000,
      status: "active",
      expirationMode: "inactivity",
      lastActivityDate: "2025-06-20",
      inactivityMonths: 12,
    } as never;
    expect(evaluateLoyaltyExpiryRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6108, daysBefore: 30 },
      programs: [inactivity],
      proEnabled: false,
    })).toBeNull();
    expect(evaluateLoyaltyExpiryRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6108, daysBefore: 30 },
      programs: [inactivity],
      proEnabled: true,
    })?.ruleId).toBe("loyaltyExpiry");
  });

  it("limits missed rewards coaching to one weekly aggregate without leaking purchase details", () => {
    const freeCandidate = evaluateMissedRewardsWeeklyRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6106, minAmountCents: 200, maxPerWeek: 1 },
      missedRewards: {
        totalMissedValue: 4.25,
        missedTransactionCount: 2,
        details: [{ merchantName: "Private Cafe", optimalCard: "Gold Card", delta: 3 }],
      },
      proEnabled: false,
    });

    expect(freeCandidate).toMatchObject({
      ruleId: "missedRewardsWeekly",
      notificationId: 6106,
      dedupeKey: "missed-rewards:2026-06-08",
    });
    expect(freeCandidate?.body).not.toContain("Private Cafe");

    const proCandidate = evaluateMissedRewardsWeeklyRule({
      now: new Date("2026-06-11T12:00:00Z"),
      config: { ...baseConfig, id: 6106, minAmountCents: 200, maxPerWeek: 1 },
      missedRewards: {
        totalMissedValue: 4.25,
        missedTransactionCount: 2,
        details: [{ merchantName: "Private Cafe", optimalCard: "Gold Card", delta: 3 }],
      },
      proEnabled: true,
    });
    expect(proCandidate?.body).not.toContain("Private Cafe");
    expect(proCandidate?.body).not.toContain("Gold Card");
    expect(proCandidate?.body).toContain("2 recent card choices");
  });

  it("sends one deterministic value summary on days 5–7 and never before day 5", () => {
    const trial = {
      startedAt: "2026-07-09T12:00:00.000Z",
      expiresAt: "2026-07-16T12:00:00.000Z",
      valueCents: 2475,
    };
    const config = { ...baseConfig, id: 6109, maxPerWeek: 1 };

    expect(evaluateTrialValueSummaryRule({ trial, config, now: new Date("2026-07-14T12:00:00.000Z") })).toMatchObject({
      ruleId: "trialValueSummary",
      notificationId: 6109,
      title: "Your trial has tracked activity to review",
      body: "Tracked value changed during your trial. Open the summary to separate confirmed savings, estimates, and potential opportunities.",
    });
    expect(evaluateTrialValueSummaryRule({ trial, config, now: new Date("2026-07-14T12:00:00.000Z") })?.body).not.toContain("$24.75");

    expect(evaluateRenewalPriceRiseRule({
      now: new Date("2026-02-20T12:00:00Z"),
      config: { ...baseConfig, daysBefore: 14, minAmountCents: 100 },
      renewals: [{ name: "Invalid date", amount: 300, interval: 1, intervalUnit: "months", nextDue: "2026-02-31" }],
    })).toBeNull();
    expect(evaluateTrialValueSummaryRule({ trial, config, now: new Date("2026-07-13T23:59:59.000Z") })).toBeNull();
    expect(evaluateTrialValueSummaryRule({ trial, config, now: new Date("2026-07-16T12:00:00.000Z") })).toBeNull();
    expect(evaluateTrialValueSummaryRule({ trial: { ...trial, alreadySent: true }, config, now: new Date("2026-07-14T12:00:00.000Z") })).toBeNull();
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
