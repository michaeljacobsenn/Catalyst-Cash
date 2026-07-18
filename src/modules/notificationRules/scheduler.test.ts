import { describe, expect, it, vi } from "vitest";

import {
  canScheduleNotificationRuleCandidate,
  evaluateAndScheduleNotificationRules,
  recordNotificationRuleDelivery,
} from "./scheduler";
import type { NotificationRuleCandidate, NotificationRuleConfig, NotificationRuleId } from "./rules";

const now = new Date("2026-06-11T12:00:00.000Z");

const config: NotificationRuleConfig = {
  enabled: true,
  id: 6101,
  title: "Notice",
  body: "Open Catalyst Cash to review your plan.",
  route: "cashflow",
  iconColor: "#E0A84D",
  minDelayMinutes: 5,
  minQuietHours: 24,
  maxPerDay: 1,
  maxPerWeek: 5,
  daysBefore: 7,
  minAmountCents: 25000,
};

const disabledConfig = { ...config, enabled: false };

function ruleConfig(ruleId: NotificationRuleId) {
  if (ruleId === "renewalPriceRise") return config;
  if (ruleId === "rewardCapNearing") return { ...disabledConfig, id: 6102, route: "portfolio", thresholdPct: 85 };
  return { ...disabledConfig, id: 6103, route: "portfolio", daysBefore: 21 };
}

function missedRewardsRuleConfig(ruleId: NotificationRuleId) {
  if (ruleId === "missedRewardsWeekly") {
    return {
      ...config,
      id: 6106,
      title: "Rewards Left on the Table",
      body: "Recent spending may have missed better card rewards. Open Catalyst Cash to tune next week's card choices.",
      route: "portfolio",
      maxPerWeek: 1,
      minAmountCents: 200,
    };
  }
  return { ...disabledConfig, id: ruleId === "benefitCreditExpiry" ? 6104 : ruleId === "trackedOfferExpiry" ? 6105 : 6103, route: "portfolio", daysBefore: 21 };
}

function loyaltyRuleConfig(ruleId: NotificationRuleId) {
  if (ruleId === "loyaltyExpiry") {
    return {
      ...config,
      id: 6108,
      title: "Points Expiring",
      route: "portfolio",
      daysBefore: 30,
    };
  }
  return { ...disabledConfig, id: 6199, route: "portfolio", daysBefore: 21 };
}

function trialValueRuleConfig(ruleId: NotificationRuleId) {
  if (ruleId === "trialValueSummary") {
    return { ...config, id: 6109, title: "Your Trial Results", route: "portfolio", maxPerWeek: 1 };
  }
  return { ...disabledConfig, id: 6199, route: "portfolio" };
}

const candidate: NotificationRuleCandidate = {
  ruleId: "renewalPriceRise",
  notificationId: 6101,
  title: config.title,
  body: config.body,
  route: config.route,
  iconColor: config.iconColor,
  minDelayMinutes: 5,
  dedupeKey: "renewal:large:2026-06-12",
  priority: 10,
};

function emptyLedger() {
  return {
    dayKey: null,
    dayCount: 0,
    weekKey: null,
    weekCountByRule: {},
    lastDeliveredAtByRule: {},
    deliveredAtByDedupeKey: {},
  } as never;
}

describe("notification rule scheduler", () => {
  it("records delivery and blocks same-day, duplicate, and cooldown repeats", () => {
    expect(canScheduleNotificationRuleCandidate({ candidate, config, ledger: emptyLedger(), now })).toBe(true);
    const delivered = recordNotificationRuleDelivery({ candidate, ledger: emptyLedger(), now });

    expect(canScheduleNotificationRuleCandidate({
      candidate: { ...candidate, dedupeKey: "renewal:other:2026-06-12" },
      config,
      ledger: delivered as never,
      now: new Date("2026-06-11T18:00:00.000Z"),
    })).toBe(false);
    expect(canScheduleNotificationRuleCandidate({ candidate, config, ledger: delivered as never, now: new Date("2026-06-12T13:00:00.000Z") })).toBe(false);
  });

  it("resets the daily ceiling after the day changes while preserving once-ever dedupe", () => {
    const delivered = recordNotificationRuleDelivery({ candidate, ledger: emptyLedger(), now });

    expect(canScheduleNotificationRuleCandidate({
      candidate: { ...candidate, dedupeKey: "renewal:new:2026-06-13" },
      config,
      ledger: delivered as never,
      now: new Date("2026-06-12T13:00:00.000Z"),
    })).toBe(true);
    expect(canScheduleNotificationRuleCandidate({ candidate, config, ledger: delivered as never, now: new Date("2026-06-12T13:00:00.000Z") })).toBe(false);
  });

  it("skips when demo or the OTA kill switch flag is off", async () => {
    const scheduleNotification = vi.fn(async () => true);
    await expect(evaluateAndScheduleNotificationRules({
      demoActive: true,
      deps: { scheduleNotification, now: () => now },
    })).resolves.toMatchObject({ scheduled: false, reason: "demo" });

    await expect(evaluateAndScheduleNotificationRules({
      deps: { getFlagValue: () => false, scheduleNotification, now: () => now },
    })).resolves.toMatchObject({ scheduled: false, reason: "flag_disabled" });
    expect(scheduleNotification).not.toHaveBeenCalled();
  });

  it("schedules one eligible local rule and writes the ledger", async () => {
    const scheduleNotification = vi.fn(async () => true);
    const writeLedger = vi.fn(async () => true);

    await expect(evaluateAndScheduleNotificationRules({
      renewals: [{ id: "large", name: "Private", amount: 300, interval: 1, intervalUnit: "months", nextDue: "2026-06-12" }],
      cards: [],
      financialConfig: {} as never,
      deps: {
        getFlagValue: () => true,
        getRuleConfig: ruleConfig,
        loadUsedCaps: async () => ({}),
        loadSignupBonusProgress: async () => [],
        scheduleNotification,
        readLedger: async () => emptyLedger(),
        writeLedger,
        now: () => now,
      },
    })).resolves.toMatchObject({ scheduled: true, ruleId: "renewalPriceRise" });

    expect(scheduleNotification).toHaveBeenCalledWith(expect.objectContaining({
      id: 6101,
      route: "cashflow",
      ruleId: "renewalPriceRise",
    }));
    expect(writeLedger).toHaveBeenCalledTimes(1);
  });

  it("schedules weekly missed rewards from the shared reward decision context", async () => {
    const scheduleNotification = vi.fn(async () => true);
    const writeLedger = vi.fn(async () => true);

    await expect(evaluateAndScheduleNotificationRules({
      cards: [],
      financialConfig: {} as never,
      deps: {
        getFlagValue: () => true,
        getRuleConfig: missedRewardsRuleConfig,
        loadUsedCaps: async () => ({}),
        loadCardBenefits: async () => [],
        loadTrackedOffers: async () => [],
        loadRewardDecisionContext: async () => ({
          signupBonusProgress: [],
          missedRewards: {
            totalMissedValue: 5,
            missedTransactionCount: 2,
            details: [{ merchantName: "Private Cafe", optimalCard: "Gold Card", delta: 3 }],
          },
        }),
        isPro: async () => false,
        scheduleNotification,
        readLedger: async () => emptyLedger(),
        writeLedger,
        now: () => now,
      },
    })).resolves.toMatchObject({ scheduled: true, ruleId: "missedRewardsWeekly", dedupeKey: "missed-rewards:2026-06-08" });

    expect(scheduleNotification).toHaveBeenCalledWith(expect.objectContaining({
      id: 6106,
      route: "portfolio",
      ruleId: "missedRewardsWeekly",
    }));
    expect(scheduleNotification.mock.calls[0]?.[0]?.body).not.toContain("Private Cafe");
    expect(writeLedger).toHaveBeenCalledTimes(1);
  });

  it("loads local loyalty balances and schedules the expiry rule", async () => {
    const scheduleNotification = vi.fn(async () => true);

    await expect(evaluateAndScheduleNotificationRules({
      cards: [],
      financialConfig: {} as never,
      deps: {
        getFlagValue: () => true,
        getRuleConfig: loyaltyRuleConfig,
        loadUsedCaps: async () => ({}),
        loadCardBenefits: async () => [],
        loadTrackedOffers: async () => [],
        loadLoyaltyPrograms: async () => [{
          id: "hotel",
          name: "Hotel Points",
          balance: 12000,
          status: "active",
          expirationMode: "fixed",
          expiresAt: "2026-06-20",
        }],
        loadRewardDecisionContext: async () => ({ signupBonusProgress: [], missedRewards: null }),
        isPro: async () => false,
        scheduleNotification,
        readLedger: async () => emptyLedger(),
        writeLedger: async () => true,
        now: () => now,
      },
    })).resolves.toMatchObject({ scheduled: true, ruleId: "loyaltyExpiry" });

    expect(scheduleNotification).toHaveBeenCalledWith(expect.objectContaining({
      id: 6108,
      route: "portfolio",
      ruleId: "loyaltyExpiry",
    }));
  });

  it("schedules and marks the day-5 trial value notification once", async () => {
    const scheduleNotification = vi.fn(async () => true);
    const markTrialValueNotification = vi.fn(async () => true);
    const trialNow = new Date("2026-07-14T12:00:00.000Z");

    await expect(evaluateAndScheduleNotificationRules({
      cards: [],
      financialConfig: {} as never,
      deps: {
        getFlagValue: () => true,
        getRuleConfig: trialValueRuleConfig,
        loadUsedCaps: async () => ({}),
        loadCardBenefits: async () => [],
        loadTrackedOffers: async () => [],
        loadRewardDecisionContext: async () => ({ signupBonusProgress: [], missedRewards: null }),
        loadTrialValue: async () => ({
          startedAt: "2026-07-09T12:00:00.000Z",
          expiresAt: "2026-07-16T12:00:00.000Z",
          valueCents: 2475,
        }),
        markTrialValueNotification,
        scheduleNotification,
        readLedger: async () => emptyLedger(),
        writeLedger: async () => true,
        now: () => trialNow,
      },
    })).resolves.toMatchObject({ scheduled: true, ruleId: "trialValueSummary" });

    expect(scheduleNotification).toHaveBeenCalledWith(expect.objectContaining({
      id: 6109,
      body: "Tracked value changed during your trial. Open the summary to separate confirmed savings, estimates, and potential opportunities.",
      ruleId: "trialValueSummary",
    }));
    expect(markTrialValueNotification).toHaveBeenCalledTimes(1);
  });
});
