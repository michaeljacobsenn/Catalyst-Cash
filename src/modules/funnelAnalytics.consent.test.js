import { beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = { store: {}, get: vi.fn(), set: vi.fn(), del: vi.fn() };

vi.mock("./utils.js", () => ({ db: mockDb }));
vi.mock("./logger.js", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("./backendUrl.js", () => ({ getBackendUrl: () => "https://test.example.com" }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));

const {
  getFunnelEvents,
  getSupportEvents,
  getTelemetryAnalyticsConsentState,
  getTelemetryAnalyticsEnabled,
  hasFunnelEvent,
  setTelemetryAnalyticsEnabled,
  retryTelemetryAnalyticsCleanup,
  trackFunnel,
  trackInteraction,
  trackPlaidTelemetry,
  trackSupportEvent,
} = await import("./funnelAnalytics.js");

describe("funnel analytics consent", () => {
  beforeEach(async () => {
    mockDb.store = { "share-anonymous-usage-analytics": true };
    mockDb.get.mockReset().mockImplementation((key) => Promise.resolve(
      Object.prototype.hasOwnProperty.call(mockDb.store, key) ? mockDb.store[key] : null
    ));
    mockDb.set.mockReset().mockImplementation((key, value) => {
      mockDb.store[key] = value;
      return Promise.resolve(true);
    });
    mockDb.del.mockReset().mockImplementation((key) => {
      delete mockDb.store[key];
      return Promise.resolve();
    });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    await setTelemetryAnalyticsEnabled(true);
    mockDb.get.mockClear();
    mockDb.set.mockClear();
    mockDb.del.mockClear();
  });

  it("fails closed for missing, corrupt, and unreadable consent", async () => {
    delete mockDb.store["share-anonymous-usage-analytics"];
    await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(false);
    mockDb.store["share-anonymous-usage-analytics"] = "true";
    await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(false);
    mockDb.store["share-anonymous-usage-analytics"] = true;
    mockDb.get.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(false);
    await expect(getTelemetryAnalyticsConsentState()).resolves.toMatchObject({
      enabled: false,
      readable: true,
      sessionBlocked: true,
      persistedEnabled: true,
    });

    // A later readable true preference cannot reopen collection implicitly.
    // Only a successful, explicit enable operation clears the session block.
    await expect(setTelemetryAnalyticsEnabled(true)).resolves.toBe(true);
    await expect(getTelemetryAnalyticsConsentState()).resolves.toMatchObject({
      enabled: true,
      sessionBlocked: false,
      persistedEnabled: true,
    });
  });

  it("persists explicit consent and clears analytics state on opt-out", async () => {
    mockDb.store["funnel-events"] = {
      setup_started: { recordedAt: 1 },
      bank_connected: { recordedAt: 2 },
    };
    mockDb.store["support-risk-events"] = [{ event: "restore_failed", ts: 1, context: {} }];
    mockDb.store["recent-free-gate-hit"] = { recordedAt: 1, context: { gate: "history" } };
    mockDb.store["telemetry-device-id-v1"] = "analytics_existing123";

    await setTelemetryAnalyticsEnabled(false);
    await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(false);
    expect(mockDb.store).not.toHaveProperty("funnel-events");
    expect(mockDb.store).not.toHaveProperty("support-risk-events");
    expect(mockDb.store).not.toHaveProperty("recent-free-gate-hit");
    expect(mockDb.store).not.toHaveProperty("telemetry-device-id-v1");
    expect(mockDb.store["product-milestones"]).toEqual({ bank_connected: 2 });

    await setTelemetryAnalyticsEnabled(true);
    await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(true);
  });

  it("starts re-consent with empty queues and a fresh analytics identifier", async () => {
    mockDb.store["share-anonymous-usage-analytics"] = false;
    mockDb.store["funnel-events"] = { setup_started: { recordedAt: 1 } };
    mockDb.store["support-risk-events"] = [{ event: "restore_failed", ts: 1, context: {} }];
    mockDb.store["recent-free-gate-hit"] = { recordedAt: 1, context: { gate: "history" } };
    mockDb.store["telemetry-device-id-v1"] = "analytics_stale123";
    await expect(setTelemetryAnalyticsEnabled(true)).resolves.toBe(true);
    expect(mockDb.store["share-anonymous-usage-analytics"]).toBe(true);
    expect(mockDb.store).not.toHaveProperty("funnel-events");
    expect(mockDb.store).not.toHaveProperty("support-risk-events");
    expect(mockDb.store).not.toHaveProperty("recent-free-gate-hit");
    expect(mockDb.store).not.toHaveProperty("telemetry-device-id-v1");
  });

  it("reports and durably retries incomplete opt-out cleanup", async () => {
    mockDb.store["funnel-events"] = { setup_started: { recordedAt: 1 } };
    mockDb.del.mockImplementation((key) => {
      if (key !== "funnel-events") delete mockDb.store[key];
      return Promise.resolve();
    });

    await expect(setTelemetryAnalyticsEnabled(false)).resolves.toBe(false);
    await expect(getTelemetryAnalyticsConsentState()).resolves.toMatchObject({
      enabled: false,
      readable: true,
      cleanupComplete: false,
    });
    expect(mockDb.store["telemetry-cleanup-pending-v1"]).toBe(true);

    mockDb.del.mockImplementation((key) => {
      delete mockDb.store[key];
      return Promise.resolve();
    });
    await expect(retryTelemetryAnalyticsCleanup()).resolves.toBe(true);
    await expect(getTelemetryAnalyticsConsentState()).resolves.toMatchObject({
      enabled: false,
      cleanupComplete: true,
    });
    expect(mockDb.store).not.toHaveProperty("telemetry-cleanup-pending-v1");
  });

  it("re-verifies a persisted opt-out after restart even when the cleanup marker could not be saved", async () => {
    mockDb.store["funnel-events"] = { setup_started: { recordedAt: 1 } };
    let failMarkerWrite = true;
    let failFunnelDelete = true;
    mockDb.set.mockImplementation((key, value) => {
      if (key === "telemetry-cleanup-pending-v1" && failMarkerWrite) {
        return Promise.resolve(false);
      }
      mockDb.store[key] = value;
      return Promise.resolve(true);
    });
    mockDb.del.mockImplementation((key) => {
      if (key !== "funnel-events" || !failFunnelDelete) {
        delete mockDb.store[key];
      }
      return Promise.resolve();
    });

    await expect(setTelemetryAnalyticsEnabled(false)).resolves.toBe(false);
    expect(mockDb.store["share-anonymous-usage-analytics"]).toBe(false);
    expect(mockDb.store).not.toHaveProperty("telemetry-cleanup-pending-v1");
    expect(mockDb.store).toHaveProperty("funnel-events");

    vi.resetModules();
    const restartedConsent = await import("./funnelAnalyticsConsent.js");
    await expect(restartedConsent.getTelemetryAnalyticsConsentState()).resolves.toMatchObject({
      enabled: false,
      cleanupComplete: false,
      sessionBlocked: true,
      persistedEnabled: false,
    });

    failMarkerWrite = false;
    failFunnelDelete = false;
    await expect(restartedConsent.getTelemetryAnalyticsConsentState()).resolves.toMatchObject({
      enabled: false,
      cleanupComplete: true,
      sessionBlocked: true,
      persistedEnabled: false,
    });
    expect(mockDb.store).not.toHaveProperty("funnel-events");
    expect(mockDb.store).not.toHaveProperty("telemetry-cleanup-pending-v1");
  });

  it("does not enable sharing when stale analytics state cannot be removed", async () => {
    mockDb.store["share-anonymous-usage-analytics"] = false;
    mockDb.store["funnel-events"] = { setup_started: { recordedAt: 1 } };
    mockDb.del.mockResolvedValue(undefined);
    await expect(setTelemetryAnalyticsEnabled(true)).rejects.toThrow(
      "Could not clear prior analytics state before enabling sharing"
    );
    expect(mockDb.store["share-anonymous-usage-analytics"]).toBe(false);
    expect(mockDb.store).toHaveProperty("funnel-events");
  });

  it.each([
    ["returns false", () => Promise.resolve(false)],
    ["rejects", () => Promise.reject(new Error("write failed"))],
  ])("fails closed for the session when an opt-out preference write %s", async (_label, failedWrite) => {
    mockDb.set.mockImplementationOnce(failedWrite);
    await expect(setTelemetryAnalyticsEnabled(false)).rejects.toThrow("Could not persist analytics preference");
    await expect(getTelemetryAnalyticsConsentState()).resolves.toMatchObject({
      enabled: false,
      readable: true,
      sessionBlocked: true,
      persistedEnabled: true,
    });
    expect(mockDb.del).not.toHaveBeenCalled();
    await expect(setTelemetryAnalyticsEnabled(true)).resolves.toBe(true);
  });

  it("gates outbound and local analytics collection after opt-out", async () => {
    vi.stubEnv("PROD", true);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await setTelemetryAnalyticsEnabled(false);
    await trackFunnel("setup_started");
    await trackSupportEvent("restore_failed", { reason: "corrupt" });
    await trackPlaidTelemetry("plaid_link_started", { tier: "free" });
    await trackInteraction("paywall_viewed", { layoutVariant: "feature_led" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await getFunnelEvents()).toEqual({});
    expect(await getSupportEvents()).toEqual([]);
  });

  it("keeps essential first-time product behavior local without collecting analytics", async () => {
    await setTelemetryAnalyticsEnabled(false);
    await expect(trackFunnel("bank_connected")).resolves.toBe(true);
    const firstRecordedAt = mockDb.store["product-milestones"].bank_connected;
    await expect(hasFunnelEvent("bank_connected")).resolves.toBe(true);
    await expect(trackFunnel("bank_connected")).resolves.toBe(true);
    expect(mockDb.store["product-milestones"].bank_connected).toBe(firstRecordedAt);
    expect(mockDb.store).not.toHaveProperty("funnel-events");
    expect(mockDb.store).not.toHaveProperty("telemetry-device-id-v1");
  });

  it("does not dispatch when consent is revoked while a telemetry identifier is loading", async () => {
    vi.stubEnv("PROD", true);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    let resolveIdentifierRead;
    let shouldDelayIdentifierRead = true;
    mockDb.get.mockImplementation((key) => {
      if (key === "telemetry-device-id-v1" && shouldDelayIdentifierRead) {
        shouldDelayIdentifierRead = false;
        return new Promise((resolve) => { resolveIdentifierRead = resolve; });
      }
      return Promise.resolve(Object.prototype.hasOwnProperty.call(mockDb.store, key) ? mockDb.store[key] : null);
    });
    const pendingDispatch = trackInteraction("paywall_viewed", { layoutVariant: "feature_led" });
    await vi.waitFor(() => expect(resolveIdentifierRead).toBeTypeOf("function"));
    const pendingOptOut = setTelemetryAnalyticsEnabled(false);
    resolveIdentifierRead(null);
    await expect(pendingDispatch).resolves.toBe(false);
    await expect(pendingOptOut).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockDb.store).not.toHaveProperty("telemetry-device-id-v1");
  });

  it("aborts an in-flight request and rotates the analytics-only identifier after re-consent", async () => {
    vi.stubEnv("PROD", true);
    let firstRequestSignal;
    const fetchMock = vi.fn()
      .mockImplementationOnce((_url, options) => {
        firstRequestSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      })
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const pendingDispatch = trackInteraction("paywall_viewed", { layoutVariant: "feature_led" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const firstIdentifier = mockDb.store["telemetry-device-id-v1"];
    await expect(setTelemetryAnalyticsEnabled(false)).resolves.toBe(false);
    await expect(pendingDispatch).resolves.toBe(false);
    expect(firstRequestSignal?.aborted).toBe(true);
    expect(mockDb.store).not.toHaveProperty("telemetry-device-id-v1");
    await setTelemetryAnalyticsEnabled(true);
    await expect(trackInteraction("paywall_viewed", { layoutVariant: "feature_led" })).resolves.toBe(true);
    const secondIdentifier = mockDb.store["telemetry-device-id-v1"];
    expect(secondIdentifier).toMatch(/^analytics_[A-Za-z0-9_-]{8,48}$/);
    expect(secondIdentifier).not.toBe(firstIdentifier);
    expect(fetchMock.mock.calls[1][1].headers["X-Device-ID"]).toBe(secondIdentifier);
  });
});
