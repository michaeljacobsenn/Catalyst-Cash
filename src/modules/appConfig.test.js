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
        paywallProofLed: { enabled: false, killSwitch: false },
      },
      paywall: {
        layoutVariant: "feature_led",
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
        featureOrder: ["rewards", "unknown", "value_proof", "rewards"],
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
      featureOrder: ["rewards", "value_proof"],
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
    expect(config.extraRootKey).toBeUndefined();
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
  });

  it("resolves paywall proof layout only behind the flag and honors kill switches", async () => {
    const { applyAppConfig, getFlag, getPaywallConfig } = await import("./appConfig.js");

    applyAppConfig({
      schemaVersion: 2,
      flags: {
        paywallProofLed: { enabled: false },
        valueProof: { enabled: true, killSwitch: true },
      },
      paywall: {
        layoutVariant: "proof_led",
      },
    });

    expect(getPaywallConfig().layoutVariant).toBe("feature_led");
    expect(getFlag("valueProof", true)).toBe(false);

    applyAppConfig({
      schemaVersion: 2,
      flags: {
        paywallProofLed: { enabled: true },
      },
      paywall: {
        layoutVariant: "proof_led",
      },
    });

    expect(getPaywallConfig().layoutVariant).toBe("proof_led");
  });

  it("hot-applies only flags and valueProof while leaving paywall restart-only", async () => {
    const { applyAppConfig, getPaywallConfig, getValueProofConfig } = await import("./appConfig.js");

    expect(getPaywallConfig().layoutVariant).toBe("feature_led");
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
      layoutVariant: "feature_led",
      headline: "Unlock your full Catalyst plan",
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
