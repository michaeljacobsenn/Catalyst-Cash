import { afterEach, describe, expect, it, vi } from "vitest";

const storage = new Map();

globalThis.localStorage = {
  getItem(key) {
    return storage.has(key) ? storage.get(key) || null : null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
  removeItem(key) {
    storage.delete(key);
  },
  clear() {
    storage.clear();
  },
};

afterEach(() => {
  storage.clear();
  vi.resetModules();
});

describe("app config OTA", () => {
  it("accepts v1 Plaid sync-ready config and fills v2 defaults", async () => {
    const { sanitizeAppConfig } = await import("./appConfig.js");

    const config = sanitizeAppConfig({
      schemaVersion: 1,
      configVersion: "remote-1",
      generatedAt: "2026-06-07T12:00:00.000Z",
      notifications: {
        plaidSyncReady: {
          enabled: true,
          id: 5502,
          title: "Balances Ready",
          bodySingular: "One bank can refresh now.",
          bodyPlural: "{count} banks can refresh now.",
          route: "portfolio",
          iconColor: "#43F19A",
          minDelayMinutes: 10,
        },
      },
    });

    expect(config).toMatchObject({
      schemaVersion: 1,
      configVersion: "remote-1",
      flags: {
        paywallProofLed: { enabled: true, killSwitch: false },
        paywallIntentOrder: { enabled: false, killSwitch: false },
        freeRewardOfferLimit: { enabled: false, killSwitch: false },
      },
      experiments: {
        paywallProofLed: { enabled: true, rolloutPct: 100, salt: "proof-led-2026-06-14" },
      },
      paywall: {
        layoutVariant: "proof_led",
      },
      notifications: {
        plaidSyncReady: {
          id: 5502,
          title: "Balances Ready",
          bodyPlural: "{count} banks can refresh now.",
          minDelayMinutes: 10,
        },
      },
    });
  });

  it("keeps baked education copy byte-identical when no override exists", async () => {
    const { sanitizeAppConfig } = await import("./appConfig.js");
    const {
      CATALYST_METHOD_DESCRIPTION,
      CATALYST_METHOD_STEPS,
      CATALYST_METHOD_TITLE,
      getEducationCopy,
    } = await import("./methodFraming.js");

    expect(sanitizeAppConfig({ schemaVersion: 1 })?.education).toBeNull();
    expect(sanitizeAppConfig({ schemaVersion: 2 })?.education).toBeNull();
    expect(getEducationCopy()).toMatchObject({
      methodTitle: CATALYST_METHOD_TITLE,
      guideIntro: CATALYST_METHOD_DESCRIPTION,
      methodSteps: CATALYST_METHOD_STEPS,
    });
  });

  it("applies education copy only through restart-style resolution", async () => {
    const { applyAppConfig, cacheAppConfig } = await import("./appConfig.js");
    const { getEducationCopy } = await import("./methodFraming.js");

    expect(applyAppConfig({
      schemaVersion: 2,
      education: {
        methodTitle: "Remote loop title",
      },
    }, { source: "test", hotOnly: true })).toBe(true);
    expect(getEducationCopy().methodTitle).toBe("A repeatable loop for finding and keeping value.");

    expect(cacheAppConfig({
      schemaVersion: 2,
      configVersion: "remote-config-2026-06-12.2",
      generatedAt: "2026-06-12T20:00:00.000Z",
      education: {
        methodTitle: "Remote loop title",
        guideIntro: "Remote guide intro for the next app start.",
        methodSteps: [
          { title: "Remote brief", body: "Use the setup you already chose." },
          { title: "Remote act", body: "Pick the move that fits this week." },
          { title: "Remote repeat", body: "Bring the result into the next check-in." },
        ],
        tips: { dashboard: "Review the first card before you move on." },
      },
    })).toBe(true);

    vi.resetModules();
    const freshConfig = await import("./appConfig.js");
    const freshMethod = await import("./methodFraming.js");
    expect(freshConfig.injectCachedAppConfig()).toBe(true);
    expect(freshMethod.getEducationCopy()).toMatchObject({
      methodTitle: "Remote loop title",
      guideIntro: "Remote guide intro for the next app start.",
      methodSteps: [
        { title: "Remote brief", body: "Use the setup you already chose.", glyph: "📋" },
        { title: "Remote act", body: "Pick the move that fits this week.", glyph: "🎯" },
        { title: "Remote repeat", body: "Bring the result into the next check-in.", glyph: "🔁" },
      ],
      tips: { dashboard: "Review the first card before you move on." },
    });
  });

  it("sanitizes education copy claims, string lengths, tips, and structure", async () => {
    const { applyAppConfig, sanitizeAppConfig } = await import("./appConfig.js");
    const { DEFAULT_EDUCATION_CONFIG } = await import("./educationDefaults.js");
    const { getEducationCopy } = await import("./methodFraming.js");
    const tips = Object.fromEntries(Array.from({ length: 14 }, (_, index) => ["tip" + index, "Plain tip " + index]));
    tips.badClaim = "Guaranteed 20% improvement.";
    tips["bad key!"] = "Dropped key";

    const config = sanitizeAppConfig({
      schemaVersion: 2,
      education: {
        applyMode: "hot",
        methodTitle: "Guaranteed money in week one",
        guideIntro: "Remote intro without claims".repeat(20),
        methodSteps: [
          { title: "Remote safe", body: "x".repeat(240) },
          { title: "10% better", body: "Keep this fallback safe." },
          { title: "Remote repeat", body: "Costs $5/month to try." },
          { title: "Extra step", body: "Dropped by structure." },
        ],
        tips,
        unknown: "drop me",
      },
    });

    expect(config.education.applyMode).toBe("hot");
    expect(config.education.unknown).toBe("drop me");

    expect(applyAppConfig(config, { source: "test" })).toBe(true);
    const education = getEducationCopy();
    expect(education.methodTitle).toBe(DEFAULT_EDUCATION_CONFIG.methodTitle);
    expect(education.guideIntro).toHaveLength(220);
    expect(education.methodSteps).toHaveLength(3);
    expect(education.methodSteps[0]).toMatchObject({ title: "Remote safe", body: "x".repeat(180) });
    expect(education.methodSteps[1]).toMatchObject({
      title: DEFAULT_EDUCATION_CONFIG.methodSteps[1].title,
      body: "Keep this fallback safe.",
    });
    expect(education.methodSteps[2]).toMatchObject({
      title: "Remote repeat",
      body: DEFAULT_EDUCATION_CONFIG.methodSteps[2].body,
    });
    expect(Object.keys(education.tips)).toHaveLength(12);
    expect(education.tips.badClaim).toBeUndefined();
    expect(education.tips["bad key!"]).toBeUndefined();
    expect(education.unknown).toBeUndefined();
  });

  it("caches and injects app config for next boot", async () => {
    const { cacheAppConfig, getNotificationConfig, injectCachedAppConfig } = await import("./appConfig.js");

    expect(cacheAppConfig({
      schemaVersion: 1,
      configVersion: "remote-2",
      notifications: {
        plaidSyncReady: {
          enabled: false,
          title: "Remote title",
        },
      },
    })).toBe(true);

    vi.resetModules();
    const fresh = await import("./appConfig.js");
    expect(fresh.injectCachedAppConfig()).toBe(true);
    expect(fresh.getNotificationConfig("plaidSyncReady")).toMatchObject({
      enabled: false,
      title: "Remote title",
      route: "portfolio",
    });
    expect(getNotificationConfig("plaidSyncReady").enabled).toBe(true);
    expect(injectCachedAppConfig).toBeTypeOf("function");
  });

  it("accepts v2, rejects future schemas, and sanitizes unsafe notification fields", async () => {
    const { sanitizeAppConfig } = await import("./appConfig.js");

    expect(sanitizeAppConfig({ schemaVersion: 2 })).toMatchObject({ schemaVersion: 2 });
    expect(sanitizeAppConfig({ schemaVersion: 3 })).toBeNull();
    expect(sanitizeAppConfig({
      schemaVersion: 2,
      notifications: {
        plaidSyncReady: {
          id: -1,
          route: "external-site",
          iconColor: "red",
          minDelayMinutes: 0,
        },
      },
    })?.notifications.plaidSyncReady).toMatchObject({
      id: 5002,
      route: "portfolio",
      iconColor: "#2ECC71",
      minDelayMinutes: 5,
    });
  });

  it("sanitizes v2 paywall defaults, hot clamp, and notification tightening rules", async () => {
    const { sanitizeAppConfig } = await import("./appConfig.js");
    const longHeadline = "x".repeat(140);

    const config = sanitizeAppConfig({
      schemaVersion: 2,
      paywall: {
        applyMode: "hot",
        layoutVariant: "proof_led",
        headline: longHeadline,
        featureOrder: ["rewards", "unknown", "negotiation", "value_proof", "other", "rewards"],
        proofThresholds: {
          minRewardsCents: -1,
          minSavingsCents: 2500,
        },
      },
      valueProof: {
        applyMode: "invalid",
        minDisplayCents: -10,
      },
      notifications: {
        rules: {
          plaidSyncReady: {
            minQuietHours: 1,
            maxPerDay: 12,
            maxPerWeek: 12,
          },
          rewardCapNearing: {
            enabled: true,
            route: "external",
            minDelayMinutes: 0,
            minQuietHours: 1,
            maxPerDay: 24,
            maxPerWeek: 168,
            thresholdPct: 50,
          },
          renewalPriceRise: {
            daysBefore: 30,
            minAmountCents: 1000,
          },
        },
      },
      extraRootKey: true,
    });

    expect(config.paywall).toMatchObject({
      applyMode: "next_app_restart",
      layoutVariant: "proof_led",
      featureOrder: ["rewards", "negotiation", "value_proof", "other"],
      proofThresholds: {
        minRewardsCents: 500,
        minSavingsCents: 2500,
      },
    });
    expect(config.paywall.headline).toHaveLength(96);
    expect(config.valueProof).toMatchObject({
      applyMode: "hot",
      minDisplayCents: 100,
    });
    expect(config.notifications.rules.plaidSyncReady).toMatchObject({
      minQuietHours: 4,
      maxPerDay: 1,
      maxPerWeek: 5,
    });
    expect(config.notifications.rules.rewardCapNearing).toMatchObject({
      enabled: true,
      route: "portfolio",
      minDelayMinutes: 5,
      minQuietHours: 24,
      maxPerDay: 1,
      maxPerWeek: 5,
      thresholdPct: 85,
    });
    expect(config.notifications.rules.renewalPriceRise).toMatchObject({
      daysBefore: 7,
      minAmountCents: 25000,
    });
    expect(config.notifications.rules.missedRewardsWeekly).toMatchObject({
      minAmountCents: 200,
      maxPerWeek: 1,
    });
    expect(config.notifications.rules.promoEnding).toMatchObject({
      daysBefore: 7,
    });
    expect(config.extraRootKey).toBeUndefined();
  });

  it("sanitizes v2 experiment config with clamped rollout and salt limits", async () => {
    const { sanitizeAppConfig } = await import("./appConfig.js");
    const config = sanitizeAppConfig({
      schemaVersion: 2,
      experiments: {
        paywallProofLed: {
          enabled: true,
          rolloutPct: 101,
          salt: "x".repeat(80),
        },
      },
    });

    expect(config.experiments.paywallProofLed).toEqual({
      enabled: true,
      rolloutPct: 100,
      salt: "x".repeat(40),
    });

    expect(sanitizeAppConfig({
      schemaVersion: 2,
      experiments: {
        paywallProofLed: {
          enabled: true,
          rolloutPct: 37,
          salt: "paywall-june",
        },
      },
    }).experiments.paywallProofLed).toEqual({
      enabled: true,
      rolloutPct: 37,
      salt: "paywall-june",
    });
  });

  it("keeps the Stage 2 reward-offer experiment default off and preserves its eligibility cutoff", async () => {
    const { sanitizeAppConfig } = await import("./appConfig.js");
    const defaults = sanitizeAppConfig({ schemaVersion: 2 });
    expect(defaults.flags.freeRewardOfferLimit).toEqual({ enabled: false, killSwitch: false });
    expect(defaults.experiments.freeRewardOfferLimit).toEqual({
      enabled: false,
      rolloutPct: 0,
      salt: "reward-offer-stage2-2026-06-29",
      eligibleAfter: "",
    });

    const configured = sanitizeAppConfig({
      schemaVersion: 2,
      flags: { freeRewardOfferLimit: { enabled: true, killSwitch: true } },
      experiments: {
        freeRewardOfferLimit: {
          enabled: true,
          rolloutPct: 25,
          salt: "stage2-live",
          eligibleAfter: "2026-07-15T00:00:00.000Z",
        },
      },
    });
    expect(configured.flags.freeRewardOfferLimit).toEqual({ enabled: true, killSwitch: true });
    expect(configured.experiments.freeRewardOfferLimit).toEqual({
      enabled: true,
      rolloutPct: 25,
      salt: "stage2-live",
      eligibleAfter: "2026-07-15T00:00:00.000Z",
    });
  });

  it("keeps OTA notification rules disabled by default behind the kill switch flag", async () => {
    const { getDefaultAppConfig, getNotificationRuleConfig } = await import("./appConfig.js");

    expect(getDefaultAppConfig().flags.notificationRules).toMatchObject({
      enabled: false,
      killSwitch: false,
    });
    expect(getNotificationRuleConfig("renewalPriceRise")).toMatchObject({
      enabled: false,
      route: "cashflow",
      maxPerDay: 1,
      maxPerWeek: 5,
    });
    expect(getNotificationRuleConfig("rewardCapNearing")).toMatchObject({
      enabled: false,
      route: "portfolio",
      thresholdPct: 85,
    });
    expect(getNotificationRuleConfig("signupBonusDeadline")).toMatchObject({
      enabled: false,
      route: "portfolio",
      daysBefore: 21,
    });
    expect(getNotificationRuleConfig("benefitCreditExpiry")).toMatchObject({
      enabled: false,
      route: "portfolio",
      daysBefore: 21,
    });
    expect(getNotificationRuleConfig("trackedOfferExpiry")).toMatchObject({
      enabled: false,
      route: "portfolio",
      daysBefore: 21,
    });
    expect(getNotificationRuleConfig("missedRewardsWeekly")).toMatchObject({
      enabled: false,
      route: "portfolio",
      minAmountCents: 200,
      maxPerWeek: 1,
    });
    expect(getNotificationRuleConfig("promoEnding")).toMatchObject({
      enabled: false,
      route: "portfolio",
      daysBefore: 7,
    });
    expect(getNotificationRuleConfig("loyaltyExpiry")).toMatchObject({
      enabled: false,
      route: "portfolio",
      daysBefore: 30,
    });
  });

  it("resolves paywall flags only behind their switches and honors kill switches", async () => {
    const { applyAppConfig, getFlag, getPaywallConfig } = await import("./appConfig.js");

    expect(getPaywallConfig().paywallIntentOrder).toBe(false);

    applyAppConfig({
      schemaVersion: 2,
      flags: {
        paywallProofLed: { enabled: false },
        paywallIntentOrder: { enabled: true, killSwitch: true },
        valueProof: { enabled: true, killSwitch: true },
      },
      paywall: {
        layoutVariant: "proof_led",
      },
    });

    expect(getPaywallConfig().layoutVariant).toBe("feature_led");
    expect(getPaywallConfig().paywallIntentOrder).toBe(false);
    expect(getFlag("valueProof", true)).toBe(false);

    applyAppConfig({
      schemaVersion: 2,
      flags: {
        paywallProofLed: { enabled: true },
        paywallIntentOrder: { enabled: true },
      },
      paywall: {
        layoutVariant: "proof_led",
      },
    });

    expect(getPaywallConfig().layoutVariant).toBe("proof_led");
    expect(getPaywallConfig().paywallIntentOrder).toBe(true);
  });

  it("hot-applies only flags and valueProof while leaving paywall restart-only", async () => {
    const { applyAppConfig, getPaywallConfig, getValueProofConfig } = await import("./appConfig.js");

    expect(getPaywallConfig().layoutVariant).toBe("proof_led");
    expect(getValueProofConfig().minDisplayCents).toBe(100);

    expect(applyAppConfig({
      schemaVersion: 2,
      flags: {
        paywallProofLed: { enabled: true },
      },
      paywall: {
        layoutVariant: "proof_led",
        headline: "Remote proof headline",
      },
      valueProof: {
        applyMode: "hot",
        minDisplayCents: 777,
      },
    }, { source: "test", hotOnly: true })).toBe(true);

    expect(getPaywallConfig()).toMatchObject({
      layoutVariant: "proof_led",
      headline: "Your tracked value: {amount}.",
    });
    expect(getValueProofConfig().minDisplayCents).toBe(777);
  });

  it("does not let older remote config overwrite newer cached config", async () => {
    const { cacheAppConfig } = await import("./appConfig.js");

    expect(cacheAppConfig({
      schemaVersion: 2,
      configVersion: "remote-config-2026-06-12.1",
      generatedAt: "2026-06-12T00:00:00.000Z",
      valueProof: { minDisplayCents: 222 },
    })).toBe(true);
    expect(cacheAppConfig({
      schemaVersion: 2,
      configVersion: "remote-config-2026-06-11.1",
      generatedAt: "2026-06-11T00:00:00.000Z",
      valueProof: { minDisplayCents: 333 },
    })).toBe(false);

    vi.resetModules();
    const fresh = await import("./appConfig.js");
    expect(fresh.injectCachedAppConfig()).toBe(true);
    expect(fresh.getValueProofConfig().minDisplayCents).toBe(222);
  });
});
