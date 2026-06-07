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
  it("sanitizes remote Plaid sync-ready notification config", async () => {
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

  it("rejects unsupported schemas and unsafe notification fields", async () => {
    const { sanitizeAppConfig } = await import("./appConfig.js");

    expect(sanitizeAppConfig({ schemaVersion: 2 })).toBeNull();
    expect(sanitizeAppConfig({
      schemaVersion: 1,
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
});
