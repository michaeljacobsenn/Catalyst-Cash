import { Capacitor } from "@capacitor/core";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("./constants.js", () => ({ APP_VERSION: "2.0.0-test" }));

vi.mock("./subscription.js", () => ({
  isPro: vi.fn(async () => false),
  isGatingEnforced: vi.fn(() => false),
  getOrCreateDeviceId: vi.fn(async () => "device-test"),
}));

vi.mock("./revenuecat.js", () => ({
  getRevenueCatAppUserId: vi.fn(async () => null),
}));

vi.mock("./fetchWithRetry.js", () => ({ fetchWithRetry: vi.fn() }));

vi.mock("./utils.js", () => ({
  db: { get: vi.fn(async () => true), set: vi.fn(async () => undefined) },
}));

import { fetchGatingConfig, getBackendUrl, getLastConfigMetadata } from "./api.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function setHost(hostname = "127.0.0.1") {
  vi.stubGlobal("window", { location: { hostname } });
}

function mockConfigFetch(payload) {
  const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => payload }));
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

describe("backend URL selection", () => {
  it("uses the loopback-safe worker URL for /config on localhost and 127.0.0.1", async () => {
    setHost();
    const fetchSpy = mockConfigFetch({ gatingMode: "soft", minVersion: "2.0.0" });

    await expect(fetchGatingConfig()).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://catalystcash-api.portfoliopro-app.workers.dev/config",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("caches and exposes valid optional /config metadata without changing the gating shape", async () => {
    setHost();
    mockConfigFetch({
      schemaVersion: 1,
      configVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T13:00:00.000Z",
      ttlSeconds: 300,
      policyVersion: "worker-policy-v1",
      catalogVersion: "builtin-catalog",
      copyVersion: "builtin-copy",
      capabilities: { versionedConfig: true, remoteCopy: false },
      gatingMode: "live",
      minVersion: "2.0.0",
    });

    const config = await fetchGatingConfig({ forceRefresh: true });

    expect(config).toEqual({ gatingMode: "live", minVersion: "2.0.0" });
    expect(Object.keys(config)).toEqual(["gatingMode", "minVersion"]);
    expect(getLastConfigMetadata()).toEqual({
      schemaVersion: 1,
      configVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T13:00:00.000Z",
      ttlSeconds: 300,
      policyVersion: "worker-policy-v1",
      catalogVersion: "builtin-catalog",
      copyVersion: "builtin-copy",
      capabilities: { versionedConfig: true, remoteCopy: false },
    });
  });

  it("sanitizes malformed optional /config metadata without changing gating fallback behavior", async () => {
    setHost();
    mockConfigFetch({
      schemaVersion: "1",
      configVersion: "",
      generatedAt: "not-a-date",
      ttlSeconds: -1,
      policyVersion: null,
      catalogVersion: {},
      copyVersion: [],
      capabilities: { versionedConfig: "yes", remoteCopy: false },
      gatingMode: "soft",
      minVersion: "2.0.0",
    });

    const config = await fetchGatingConfig({ forceRefresh: true });

    expect(config).toEqual({ gatingMode: "soft", minVersion: "2.0.0" });
    expect(Object.keys(config)).toEqual(["gatingMode", "minVersion"]);
    expect(getLastConfigMetadata()).toEqual({ capabilities: { remoteCopy: false } });
  });

  it("honors valid server ttlSeconds for the config cache duration", async () => {
    setHost();
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          schemaVersion: 1,
          ttlSeconds: 1,
          gatingMode: "soft",
          minVersion: "2.0.0",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          schemaVersion: 1,
          ttlSeconds: 1,
          gatingMode: "live",
          minVersion: "2.1.0",
        }),
      });
    vi.stubGlobal("fetch", fetchSpy);

    await expect(fetchGatingConfig({ forceRefresh: true })).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });

    now += 999;
    await expect(fetchGatingConfig()).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    now += 2;
    await expect(fetchGatingConfig()).resolves.toEqual({
      gatingMode: "live",
      minVersion: "2.1.0",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("falls back to the existing cache duration when ttlSeconds is malformed", async () => {
    setHost();
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchSpy = mockConfigFetch({
      schemaVersion: 1,
      ttlSeconds: "1",
      gatingMode: "soft",
      minVersion: "2.0.0",
    });

    await expect(fetchGatingConfig({ forceRefresh: true })).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });

    now += 14 * 60 * 1000;
    await expect(fetchGatingConfig()).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(getLastConfigMetadata()).toEqual({ schemaVersion: 1 });
  });

  it("uses the workers hostname on native builds", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    setHost("catalystcash.app");

    expect(getBackendUrl()).toBe("https://catalystcash-api.portfoliopro-app.workers.dev");
  });

  it("uses the custom API domain on production web hosts", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    setHost("catalystcash.app");

    expect(getBackendUrl()).toBe("https://api.catalystcash.app");
  });
});
