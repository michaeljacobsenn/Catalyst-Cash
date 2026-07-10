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
  trackFunnel,
  hasFunnelEvent,
  getFunnelEvents,
  getFunnelDeliveryState,
  retryUndeliveredFunnelMilestones,
  getTelemetryBuildContext,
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
  VALID_INTERACTION_EVENTS,
  INTERACTION_CONTEXT_KEYS,
  buildInteractionTelemetryContext,
  trackInteraction,
  trackHistoryGateHit,
  trackChatGateHit,
  trackRewardOfferGateHit,
  trackFirstRewardOfferCreated,
  trackGoalsUpdated,
  trackPaywallView,
  trackPotentialOpportunitiesViewed,
  getPriorRealAuditCountBucket,
} = await import("./funnelAnalytics.js");

const { trackFirstQualifyingProof, getDaysSinceFirstOpenBucket } = await import("./valueProof/proofMilestone.js");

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
        "trial_started",
        "trial_value_notification",
        "trial_expired",
        "trial_converted",
      ]) {
        expect(VALID_FUNNEL_EVENTS.has(eventName)).toBe(true);
      }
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

  describe("Interaction telemetry allowlist and context sanitizer", () => {
    it("recognizes Phase 2 interaction events", () => {
      expect(Array.from(VALID_INTERACTION_EVENTS).sort()).toEqual([
        "demo_exited",
        "demo_loaded",
        "category_correction_saved",
        "first_best_card_lookup",
        "free_gate_hit",
        "freshness_badge_tapped",
        "loyalty_balance_updated",
        "loyalty_expiry_notification_opened",
        "loyalty_program_added",
        "missed_rewards_audit_section_generated",
        "notification_tapped",
        "paywall_viewed",
        "plan_card_cta_tapped",
        "plan_card_viewed",
        "potential_opportunities_viewed",
        "potential_opportunity_cta_tapped",
        "potential_opportunity_realized",
        "reward_rate_override_report_queued",
        "renewal_paused",
        "renewal_restored_with_date",
        "renewal_trial_flag_used",
        "savings_outcome_recorded",
        "setup_module_completed",
        "setup_plan_preview_shown",
        "value_proof_breakdown_opened",
        "value_proof_viewed",
      ].sort());
    });

    it("keeps only allowlisted low-risk interaction context", () => {
      const sanitized = buildInteractionTelemetryContext({
        layoutVariant: "proof_led",
        requestedVariant: "proof_led",
        experimentArm: "treatment",
        cohort: "stage2_treatment",
        surface: "paywall",
        source: "settings",
        mode: "best-card",
        category: "groceries",
        matchSource: "keyword",
        matchMode: "contains",
        hasAmount: true,
        healthy: true,
        demo: false,
        scenarioId: "payday_proof",
        ruleId: "payday-ready",
        outcome: "recorded",
        status: "success",
        badge: "stale",
        variant: "compact",
        reason: "tap",
        gate: "history",
        tier: "free",
        priorRealAuditCountBucket: "4-7",
        qualifyingValueProof: true,
        sourceCountBucket: "2-3",
        sourceTypes: ["missed_rewards", "welcome_bonus"],
        hasRealizedProof: false,
        sourceType: "detected_subscription",
        action: "track_subscription",
        realizedKind: "negotiated",
        daysToRealizeBucket: "0-1",
        daysSinceFirstOpenBucket: "4-7",
        permissionGranted: true,
        intents: ["escape_debt", "build_savings", "escape_debt"],
        moneyFeeling: "stressed",
        coverage: "complete",
        detailCount: 5,
        module: "debts",
        intentCount: 2,
        numericCards: 1,
        primaryIntent: "escape_debt",
        intentOrderApplied: true,
        merchantName: "Sensitive Store",
        amountCents: 12345,
        accountBalance: 1000,
        cardId: "card-secret",
        cardName: "Sensitive Card",
        raw: { nested: true },
      });

      expect(Object.keys(sanitized).sort()).toEqual(Array.from(INTERACTION_CONTEXT_KEYS).sort());
      expect(JSON.stringify(sanitized)).not.toContain("Sensitive Store");
      expect(JSON.stringify(sanitized)).not.toContain("card-secret");
      expect(JSON.stringify(sanitized)).not.toContain("12345");
      expect(sanitized.sourceTypes).toEqual(["missed_rewards", "welcome_bonus"]);
      expect(sanitized.intents).toEqual(["escape_debt", "build_savings"]);
      expect(sanitized.moneyFeeling).toBe("stressed");
      expect(sanitized.detailCount).toBe(5);
      expect(sanitized.module).toBe("debts");
      expect(sanitized.intentOrderApplied).toBe(true);
    });

    it("sends potential opportunity events with context only", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackPotentialOpportunitiesViewed({
        surface: "dashboard",
        sourceCountBucket: "2-3",
        sourceTypes: ["missed_rewards", "detected_subscription"],
        hasRealizedProof: false,
        tier: "free",
        merchantName: "Sensitive Store",
        amountCents: 1999,
        cardName: "Sensitive Card",
      })).resolves.toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const request = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(request).toMatchObject({
        event: "potential_opportunities_viewed",
        type: "funnel",
        context: {
          surface: "dashboard",
          sourceCountBucket: "2-3",
          sourceTypes: ["missed_rewards", "detected_subscription"],
          hasRealizedProof: false,
          tier: "free",
        },
      });
      expect(JSON.stringify(request)).not.toContain("Sensitive Store");
      expect(JSON.stringify(request)).not.toContain("1999");
      expect(JSON.stringify(request)).not.toContain("Sensitive Card");
    });

    it("sends valid interactions in production when consent is enabled", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackInteraction("paywall_viewed", { layoutVariant: "feature_led" })).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const request = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(request).toMatchObject({
        event: "paywall_viewed",
        type: "funnel",
        telemetry: {
          environment: "production",
          app_version: "unknown",
          build: "unknown",
          is_internal: false,
        },
        context: { layoutVariant: "feature_led" },
      });
    });

    it("records privacy-safe gate context and attributes paywall and verified unlock events", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackHistoryGateHit({
        tier: "free",
        priorRealAuditCountBucket: getPriorRealAuditCountBucket(5),
        qualifyingValueProof: true,
        surface: "history",
        exactAmount: 12345,
        merchantName: "Sensitive Store",
      })).resolves.toBe(true);
      await expect(trackPaywallView("proof_led", { source: "history" })).resolves.toBe(true);
      await expect(trackFunnel("trial_started")).resolves.toBe(true);
      await expect(trackFunnel("pro_unlocked")).resolves.toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(4);
      for (const call of fetchMock.mock.calls) {
        expect(call[1].headers.Authorization).toBe("Bearer verified-session");
        const payload = JSON.parse(call[1].body);
        expect(payload.context).toMatchObject({
          gate: "history",
          tier: "free",
          priorRealAuditCountBucket: "4-7",
          qualifyingValueProof: true,
        });
        expect(JSON.stringify(payload)).not.toContain("12345");
        expect(JSON.stringify(payload)).not.toContain("Sensitive Store");
      }
      const paywallPayload = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(paywallPayload.context.intentOrderApplied).toBe(false);
    });

    it("attributes Rewards paywall views to a blocked Stage 2 reward-offer intent", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackRewardOfferGateHit({
        tier: "free",
        cohort: "stage2_treatment",
        experimentArm: "treatment",
        surface: "rewards",
        priorRealAuditCountBucket: "2-3",
        qualifyingValueProof: true,
      })).resolves.toBe(true);
      await expect(trackPaywallView("proof_led", { source: "rewards" })).resolves.toBe(true);

      const paywallPayload = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(paywallPayload).toMatchObject({
        event: "paywall_viewed",
        context: {
          gate: "reward_offer",
          tier: "free",
          cohort: "stage2_treatment",
          experimentArm: "treatment",
          surface: "paywall",
          source: "rewards",
          qualifyingValueProof: true,
        },
      });
    });

    it("stubs later chat and reward-offer gates while excluding demo and test hits", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackChatGateHit({ tier: "free", demo: true })).resolves.toBe(false);
      await expect(trackRewardOfferGateHit({ tier: "free", isTest: true })).resolves.toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockDb.store["recent-free-gate-hit"]).toBeUndefined();
    });

    it("records the first real reward offer once with safe source and cohort context", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackFirstRewardOfferCreated({ demo: true, source: "manual" })).resolves.toBe(false);
      await expect(trackFirstRewardOfferCreated({
        source: "catalog",
        cohort: "stage2_treatment",
        experimentArm: "treatment",
        merchantName: "Sensitive Merchant",
        amountCents: 5000,
      })).resolves.toBe(true);
      await expect(trackFirstRewardOfferCreated({ source: "manual", cohort: "stage2_treatment" })).resolves.toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(payload).toMatchObject({
        event: "first_reward_offer_created",
        type: "funnel",
        context: {
          source: "catalog",
          cohort: "stage2_treatment",
        },
      });
      expect(payload.context).not.toHaveProperty("experimentArm");
      expect(JSON.stringify(payload)).not.toContain("Sensitive Merchant");
      expect(JSON.stringify(payload)).not.toContain("5000");
    });

    it("records the first qualifying proof once with only a coarse days-since-first-open bucket", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      const fiveDaysMs = 5 * 24 * 60 * 60 * 1000;
      mockDb.store["funnel-events"] = { app_opened: { recordedAt: Date.now() - fiveDaysMs } };

      await expect(trackFirstQualifyingProof({ demo: true })).resolves.toBe(false);
      await expect(trackFirstQualifyingProof({ isTest: true })).resolves.toBe(false);
      await expect(trackFirstQualifyingProof()).resolves.toBe(true);
      await expect(trackFirstQualifyingProof()).resolves.toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(payload).toMatchObject({
        event: "first_qualifying_proof",
        type: "funnel",
        context: { daysSinceFirstOpenBucket: "4-7" },
      });
      expect(Object.keys(payload.context)).toEqual(["daysSinceFirstOpenBucket"]);
    });

    it("buckets first-qualifying-proof timing without exact values", async () => {
      expect(getDaysSinceFirstOpenBucket(null)).toBe("unknown");
      expect(getDaysSinceFirstOpenBucket(-1)).toBe("unknown");
      expect(getDaysSinceFirstOpenBucket(0)).toBe("0");
      expect(getDaysSinceFirstOpenBucket(0.9)).toBe("0");
      expect(getDaysSinceFirstOpenBucket(2)).toBe("1-3");
      expect(getDaysSinceFirstOpenBucket(6)).toBe("4-7");
      expect(getDaysSinceFirstOpenBucket(10)).toBe("8-14");
      expect(getDaysSinceFirstOpenBucket(21)).toBe("15-30");
      expect(getDaysSinceFirstOpenBucket(90)).toBe("31+");
    });

    it("marks first qualifying proof unknown-bucket when no first open is recorded", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(trackFirstQualifyingProof()).resolves.toBe(true);

      const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(payload.context).toEqual({ daysSinceFirstOpenBucket: "unknown" });
    });

    it("attaches build metadata and marks TestFlight as internal", async () => {
      vi.stubEnv("PROD", true);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);
      setTelemetryBuildContext({ environment: "testflight", app_version: "9.9.9-test", build: "999" });

      expect(getTelemetryBuildContext()).toEqual({
        environment: "testflight",
        app_version: "9.9.9-test",
        build: "999",
        is_internal: true,
      });
      await expect(trackInteraction("paywall_viewed", { layoutVariant: "proof_led" })).resolves.toBe(true);

      const request = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(request.telemetry).toEqual({
        environment: "testflight",
        app_version: "9.9.9-test",
        build: "999",
        is_internal: true,
      });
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
