import { describe, it, expect, beforeEach, vi } from "vitest";

// Mock db
const mockDb = { store: {}, get: vi.fn(), set: vi.fn(), del: vi.fn() };
mockDb.get.mockImplementation((key) => Promise.resolve(Object.prototype.hasOwnProperty.call(mockDb.store, key) ? mockDb.store[key] : null));
mockDb.set.mockImplementation((key, value) => {
  mockDb.store[key] = value;
  return Promise.resolve(true);
});
mockDb.del.mockImplementation((key) => {
  delete mockDb.store[key];
  return Promise.resolve();
});

vi.mock("./utils.js", () => ({ db: mockDb }));
vi.mock("./logger.js", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("./backendUrl.js", () => ({ getBackendUrl: () => "https://test.example.com" }));
vi.mock("./identitySession.js", () => ({
  buildIdentityHeaders: () => Promise.resolve({ Authorization: "Bearer verified-session" }),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
  },
}));

const {
  getTelemetryBuildContext, setTelemetryBuildContext, trackFunnel, VALID_INTERACTION_EVENTS, INTERACTION_CONTEXT_KEYS,
  buildInteractionTelemetryContext, trackInteraction, trackHistoryGateHit, trackChatGateHit,
  trackRewardOfferGateHit, trackFirstRewardOfferCreated, trackPaywallView,
  trackPotentialOpportunitiesViewed, getPriorRealAuditCountBucket,
} = await import("./funnelAnalytics.js");
const { trackFirstQualifyingProof, getDaysSinceFirstOpenBucket } = await import("./valueProof/proofMilestone.js");

describe("funnelAnalytics interaction telemetry", () => {
  beforeEach(() => {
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
    delete globalThis.__CATALYST_INTERNAL_BUILD;
    setTelemetryBuildContext();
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
        "potential_opportunity_action_recorded",
        "potential_opportunity_value_verified",
        "reward_rate_override_report_queued",
        "renewal_paused",
        "renewal_restored_with_date",
        "renewal_trial_flag_used",
        "savings_outcome_recorded",
        "setup_module_completed",
        "setup_plan_committed",
        "setup_personal_value_shown",
        "setup_plan_preview_shown",
        "value_proof_breakdown_opened",
        "value_proof_viewed",
      ].sort());
    });

    it("keeps only allowlisted low-risk interaction context", () => {
      const sanitized = buildInteractionTelemetryContext({
        layoutVariant: "proof_led",
        requestedVariant: "proof_led",
        effectiveLayout: "proof_led",
        experimentArm: "treatment",
        cohort: "stage2_treatment",
        exposureId: "exp_checkout-1234",
        configVersion: "paywall-v3",
        pricingState: "loaded",
        trialEligible: true,
        purchasePath: "trial",
        plan: "yearly",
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
        selectedAction: "escape_debt",
        personalValueReady: true,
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
      expect(sanitized.exposureId).toBe("exp_checkout-1234");
      expect(sanitized.effectiveLayout).toBe("proof_led");
      expect(sanitized.configVersion).toBe("paywall-v3");
      expect(sanitized.pricingState).toBe("loaded");
      expect(sanitized.trialEligible).toBe(true);
      expect(sanitized.purchasePath).toBe("trial");
      expect(sanitized.plan).toBe("yearly");
      expect(sanitized.moneyFeeling).toBe("stressed");
      expect(sanitized.detailCount).toBe(5);
      expect(sanitized.module).toBe("debts");
      expect(sanitized.intentOrderApplied).toBe(true);
      expect(sanitized.selectedAction).toBe("escape_debt");
      expect(sanitized.personalValueReady).toBe(true);
    });

    it("drops exposure identifiers that are not explicitly ephemeral", () => {
      expect(buildInteractionTelemetryContext({
        exposureId: "550e8400-e29b-41d4-a716-446655440000",
        configVersion: "paywall-v3",
      })).toEqual({ configVersion: "paywall-v3" });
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
        expect(call[1].headers).not.toHaveProperty("Authorization");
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

});
