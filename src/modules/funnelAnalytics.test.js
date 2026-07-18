import { describe, it, expect, beforeEach, vi } from "vitest";

// Mock db
const mockDb = { store: {}, get: vi.fn(), set: vi.fn(), del: vi.fn() };
mockDb.get.mockImplementation((key) => Promise.resolve(Object.prototype.hasOwnProperty.call(mockDb.store, key) ? mockDb.store[key] : null));
mockDb.set.mockImplementation((key, value) => {
  mockDb.store[key] = value;
  return Promise.resolve();
});

vi.mock("./utils.js", () => ({ db: mockDb }));
vi.mock("./logger.js", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("./backendUrl.js", () => ({ getBackendUrl: () => "https://test.example.com" }));
vi.mock("./subscription.js", () => ({ getOrCreateDeviceId: () => Promise.resolve("test-device-123") }));
vi.mock("./identitySession.js", () => ({
  buildIdentityHeaders: () => Promise.resolve({ Authorization: "Bearer verified-session" }),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
  },
}));

const {
  createTelemetryExposureId,
  trackFunnel,
  trackRepeatableFunnel,
  hasFunnelEvent,
  getFunnelEvents,
  getFunnelDeliveryState,
  retryUndeliveredFunnelMilestones,
  setTelemetryBuildContext,
  trackSupportEvent,
  getTelemetryAnalyticsEnabled,
  setTelemetryAnalyticsEnabled,
  getSupportEvents,
  VALID_PLAID_TELEMETRY_EVENTS,
  VALID_FUNNEL_EVENTS,
  PLAID_TELEMETRY_CONTEXT_KEYS,
  isValidPlaidTelemetryEvent,
  buildPlaidTelemetryContext,
  trackPlaidTelemetry,
  buildInteractionTelemetryContext,
  trackInteraction,
  trackGoalsUpdated,
} = await import("./funnelAnalytics.js");


const REQUIRED_PHASE_0_PLAID_EVENTS = [
  "plaid_link_started",
  "plaid_link_succeeded",
  "plaid_link_exited",
  "plaid_exchange_failed",
  "plaid_limit_blocked",
  "plaid_refresh_requested",
  "plaid_refresh_result",
  "plaid_stale_snapshot_seen",
  "plaid_reconnect_started",
  "plaid_reconnect_succeeded",
  "plaid_reconnect_failed",
  "manual_fallback_used",
  "ledger_preview_opened",
  "ledger_preview_upgraded",
  "plaid_cost_summary_joined_to_conversion",
];

describe("funnelAnalytics", () => {
  it("creates ephemeral exposure identifiers accepted by the telemetry contract", () => {
    const exposureId = createTelemetryExposureId();
    expect(exposureId).toMatch(/^exp_[A-Za-z0-9_-]{8,48}$/);
    expect(buildInteractionTelemetryContext({ exposureId })).toEqual({ exposureId });
  });

  beforeEach(() => {
    mockDb.store = {};
    mockDb.get.mockClear();
    mockDb.set.mockClear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete globalThis.__CATALYST_INTERNAL_BUILD;
    setTelemetryBuildContext();
  });

  describe("trackFunnel", () => {
    it("allowlists setup intent and goal update funnel events", () => {
      expect(VALID_FUNNEL_EVENTS.has("setup_intent_selected")).toBe(true);
      expect(VALID_FUNNEL_EVENTS.has("goals_updated")).toBe(true);
      for (const eventName of [
        "trial_offer_seen",
        "trial_offer_deferred",
        "trial_started",
        "trial_value_notification",
        "trial_expired",
        "trial_converted",
      ]) {
        expect(VALID_FUNNEL_EVENTS.has(eventName)).toBe(true);
      }
    });

    it("persists repeatable trial-offer impressions and deferrals without local milestone semantics", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackRepeatableFunnel("trial_offer_seen", { source: "onboarding" })).resolves.toBe(true);
      await expect(trackRepeatableFunnel("trial_offer_seen", { source: "settings" })).resolves.toBe(true);
      await expect(trackRepeatableFunnel("trial_offer_deferred", { source: "onboarding" })).resolves.toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).event)).toEqual([
        "trial_offer_seen",
        "trial_offer_seen",
        "trial_offer_deferred",
      ]);
      expect(await getFunnelEvents()).toEqual({});
    });

    it("keeps direct and trial conversion event names explicit at the caller", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackFunnel("trial_started", { source: "onboarding" })).resolves.toBe(true);
      await expect(trackFunnel("converted", { source: "settings", plan: "yearly" })).resolves.toBe(true);
      const events = await getFunnelEvents();
      expect(events.trial_started).toBeGreaterThan(0);
      expect(events.converted).toBeGreaterThan(0);
      expect(events.trial_converted).toBeUndefined();
      expect(fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).event)).toEqual([
        "trial_started",
        "converted",
      ]);
    });

    it("records a valid funnel event", async () => {
      await trackFunnel("setup_started");
      const events = await getFunnelEvents();
      expect(events.setup_started).toBeGreaterThan(0);
    });

    it("is idempotent — second call does not overwrite timestamp", async () => {
      await trackFunnel("first_audit_completed");
      const firstTs = (await getFunnelEvents()).first_audit_completed;

      // Simulate passage of time
      await new Promise((r) => setTimeout(r, 5));
      await trackFunnel("first_audit_completed");
      const secondTs = (await getFunnelEvents()).first_audit_completed;

      expect(firstTs).toBe(secondTs);
    });

    it("captures primary intent and setup coverage on attributed milestones only once", async () => {
      mockDb.store["financial-config"] = {
        onboardingProfile: { intents: ["build_savings"], allModules: true },
      };
      await trackFunnel("first_audit_completed");
      let state = await getFunnelDeliveryState();
      expect(state.first_audit_completed.context).toEqual({ primaryIntent: "build_savings", coverage: "complete" });

      mockDb.store["financial-config"].onboardingProfile = { intents: ["escape_debt"], allModules: false };
      await trackFunnel("first_audit_completed");
      state = await getFunnelDeliveryState();
      expect(state.first_audit_completed.context).toEqual({ primaryIntent: "build_savings", coverage: "complete" });
    });

    it("ignores invalid event names", async () => {
      await trackFunnel("invalid_event_xyz");
      const events = await getFunnelEvents();
      expect(Object.keys(events)).toHaveLength(0);
    });

    it("records multiple distinct events", async () => {
      await trackFunnel("app_opened");
      await trackFunnel("setup_started");
      await trackFunnel("setup_completed");
      const events = await getFunnelEvents();
      expect(Object.keys(events)).toHaveLength(3);
    });

    it("sends repeatable goals_updated telemetry with safe context", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await trackGoalsUpdated({
        primaryIntent: "build_savings",
        intentCount: 2,
        coverage: "focused",
        source: "dashboard_plan_card",
      });
      await trackGoalsUpdated({
        primaryIntent: "escape_debt",
        intentCount: 1,
        coverage: "focused",
        source: "not_allowed",
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const firstPayload = JSON.parse(fetchMock.mock.calls[0][1].body);
      const secondPayload = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(firstPayload.event).toBe("goals_updated");
      expect(firstPayload.context).toMatchObject({
        primaryIntent: "build_savings",
        intentCount: 2,
        coverage: "focused",
        source: "dashboard_plan_card",
      });
      expect(secondPayload.context.source).toBe("settings_direct");
    });

    it("tracks Worker-204 delivery acknowledgements separately from local recording", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await trackFunnel("setup_started");
      const state = await getFunnelDeliveryState();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(state.setup_started.recordedAt).toBeGreaterThan(0);
      expect(state.setup_started.lastAttemptAt).toBeGreaterThan(0);
      expect(state.setup_started.deliveredAt).toBeGreaterThan(0);

      await trackFunnel("setup_started");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("retries recorded-but-undelivered milestones only after the backoff", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);
      mockDb.store["funnel-events"] = {
        setup_started: { recordedAt: 1000, lastAttemptAt: 1000 },
      };

      vi.spyOn(Date, "now").mockReturnValue(1000 + 60 * 1000);
      await retryUndeliveredFunnelMilestones();
      expect(fetchMock).not.toHaveBeenCalled();

      Date.now.mockReturnValue(1000 + 6 * 60 * 60 * 1000 + 1);
      await retryUndeliveredFunnelMilestones();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const state = await getFunnelDeliveryState();
      expect(state.setup_started.deliveredAt).toBeGreaterThan(0);
    });
  });

  describe("hasFunnelEvent", () => {
    it("returns false for unrecorded events", async () => {
      expect(await hasFunnelEvent("converted")).toBe(false);
    });

    it("returns true after recording", async () => {
      await trackFunnel("bank_connected");
      expect(await hasFunnelEvent("bank_connected")).toBe(true);
    });
  });

  describe("analytics consent", () => {
    it("defaults sharing anonymous usage analytics on and persists opt-out state", async () => {
      await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(true);
      await setTelemetryAnalyticsEnabled(false);
      await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(false);
      await setTelemetryAnalyticsEnabled(true);
      await expect(getTelemetryAnalyticsEnabled()).resolves.toBe(true);
    });

    it("gates funnel, support, Plaid, and interaction network dispatch while preserving local milestones", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);
      await setTelemetryAnalyticsEnabled(false);

      await trackFunnel("setup_started");
      await trackSupportEvent("restore_failed", { reason: "corrupt" });
      await trackPlaidTelemetry("plaid_link_started", { tier: "free" });
      await trackInteraction("paywall_viewed", { layoutVariant: "feature_led" });

      expect(fetchMock).not.toHaveBeenCalled();
      const events = await getFunnelEvents();
      expect(events.setup_started).toBeGreaterThan(0);
      expect(await getSupportEvents()).toHaveLength(1);
    });
  });

  describe("trackSupportEvent", () => {
    it("records a support-risk event", async () => {
      await trackSupportEvent("restore_failed", { reason: "corrupt" });
      const events = await getSupportEvents();
      expect(events).toHaveLength(1);
      expect(events[0].event).toBe("restore_failed");
      expect(events[0].context.reason).toBe("corrupt");
    });

    it("sanitizes support-risk context before storing it", async () => {
      await trackSupportEvent("restore_failed", {
        email: "founder@example.com",
        token: "1234567890abcdef".repeat(2),
      });
      const events = await getSupportEvents();
      expect(events[0].context.email).toBe("[EMAIL]");
      expect(events[0].context.token).toBe("[TOKEN]");
    });

    it("is non-idempotent — multiple calls create multiple entries", async () => {
      await trackSupportEvent("sync_failed");
      await trackSupportEvent("sync_failed");
      await trackSupportEvent("sync_failed");
      const events = await getSupportEvents();
      expect(events).toHaveLength(3);
    });

    it("ignores invalid support event names", async () => {
      await trackSupportEvent("not_a_real_event");
      const events = await getSupportEvents();
      expect(events).toHaveLength(0);
    });

    it("caps stored events at MAX_SUPPORT_EVENTS", async () => {
      // Fill beyond the cap
      for (let i = 0; i < 110; i++) {
        await trackSupportEvent("export_used");
      }
      const events = await getSupportEvents();
      expect(events.length).toBeLessThanOrEqual(100);
    });
  });

  describe("Plaid telemetry allowlist and context sanitizer", () => {
    it("recognizes every required Phase 0 Plaid event", () => {
      expect(Array.from(VALID_PLAID_TELEMETRY_EVENTS).sort()).toEqual(REQUIRED_PHASE_0_PLAID_EVENTS.sort());
      for (const eventName of REQUIRED_PHASE_0_PLAID_EVENTS) {
        expect(isValidPlaidTelemetryEvent(eventName)).toBe(true);
      }
    });

    it("rejects unknown Plaid telemetry events", async () => {
      expect(isValidPlaidTelemetryEvent("plaid_unknown_future_event")).toBe(false);
      await expect(trackPlaidTelemetry("plaid_unknown_future_event", { tier: "free" })).resolves.toBe(false);
    });

    it("keeps only allowlisted low-risk Plaid context fields", () => {
      const context = {
        tier: "free",
        surface: "dashboard",
        source: "manual_refresh",
        reason: "user_intent",
        reconnect: true,
        manual: false,
        background: true,
        cooldownState: "ready",
        result: "success",
        datasets: ["balances", "transactions", "liabilities", "investments", "identity"],
        limit: 1,
        existingConnectionCount: 1,
        existingItemCount: 1,
        connectionCount: 2,
        refreshedItemCount: 1,
        cachedItemCount: 3,
        failedItemCount: 0,
        retryAfterMs: 60000,
        accountCountBucket: "2-5",
        transactionCountBucket: "101-500",
        cachedAgeBucket: "1h-24h",
        ageBucket: "1d-7d",
        durationBucket: "<1s",
        errorCode: "ITEM_LOGIN_REQUIRED",
        errorType: "ITEM_ERROR",
        status: "blocked",
        knownIssue: true,
        retryable: false,
        institutionId: "ins_109508",
        institutionIdKnown: true,
        recordType: "preview",
        count: 4,
        hasPlaid: true,
        priorEventSeen: true,
        daysSincePreview: 3,
        tierBefore: "free",
        plan: "pro",
        linkedItemCount: 1,
        cost30d: 1.25,
        converted: true,
        retained: false,
        activeDays: 7,
        notAllowed: "drop-me",
      };

      const sanitized = buildPlaidTelemetryContext(context);
      expect(Object.keys(sanitized).sort()).toEqual(Array.from(PLAID_TELEMETRY_CONTEXT_KEYS).sort());
      expect(sanitized.datasets).toEqual(["balances", "transactions", "liabilities", "investments"]);
      expect(sanitized.notAllowed).toBeUndefined();
    });

    it("removes forbidden Plaid/account/token fields and sensitive raw values", () => {
      const longReason = "too long ".repeat(40);
      const sanitized = buildPlaidTelemetryContext({
        tier: "pro",
        reason: longReason,
        access_token: "access-secret",
        public_token: "public-secret",
        processor_token: "processor-secret",
        item_id: "item-secret",
        account_id: "account-secret",
        transaction_id: "transaction-secret",
        accountName: "Everyday Checking",
        officialAccountName: "Official Everyday Checking",
        accountMask: "1234",
        routingNumber: "011000015",
        accountNumber: "000123456789",
        balanceAmount: 1234.56,
        transactionAmount: 78.9,
        merchantName: "Sensitive Merchant",
        rawPlaidMetadata: { public_token: "nested-public" },
        rawErrorObject: { message: "nested-error" },
        rawInstitutionObject: { name: "Bank" },
        rawAccountObject: { name: "Checking" },
        rawTransactionObject: { merchant_name: "Merchant" },
      });

      expect(sanitized).toEqual({
        tier: "pro",
        reason: longReason.slice(0, 200),
      });
      const serialized = JSON.stringify(sanitized);
      expect(serialized).not.toContain("access-secret");
      expect(serialized).not.toContain("public-secret");
      expect(serialized).not.toContain("processor-secret");
      expect(serialized).not.toContain("item-secret");
      expect(serialized).not.toContain("account-secret");
      expect(serialized).not.toContain("transaction-secret");
      expect(serialized).not.toContain("Sensitive Merchant");
      expect(serialized).not.toContain("nested-public");
    });

    it("does not preserve nested raw Plaid-like objects under allowlisted keys", () => {
      const sanitized = buildPlaidTelemetryContext({
        tier: "free",
        surface: { rawAccount: { account_id: "acct-secret" } },
        reason: { rawError: { message: "Plaid error details" } },
        errorCode: "ITEM_LOGIN_REQUIRED",
      });

      expect(sanitized).toEqual({
        tier: "free",
        errorCode: "ITEM_LOGIN_REQUIRED",
      });
    });

    it("uses the Plaid sanitizer for the existing reconnect support event", async () => {
      await trackSupportEvent("plaid_reconnect_failed", {
        error: "raw error message",
        errorCode: "ITEM_LOGIN_REQUIRED",
        access_token: "access-secret",
      });
      const events = await getSupportEvents();
      expect(events).toHaveLength(1);
      expect(events[0].context).toEqual({ errorCode: "ITEM_LOGIN_REQUIRED" });
    });
  });
});
