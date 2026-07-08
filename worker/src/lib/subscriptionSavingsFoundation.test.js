import { describe, expect, it, vi } from "vitest";

import {
  AUDIT_SAVINGS_SECTION_EXAMPLES,
  SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS,
  SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
  SUBSCRIPTION_SAVINGS_SHADOW_EVENT_NAME,
  buildSubscriptionSavingsShadowTelemetry,
  buildSubscriptionSavingsConfig,
  getAuditSavingsSectionJsonSchema,
  getSubscriptionSavingsProviderCatalogJsonSchema,
  runSubscriptionSavingsEngineV1,
  validateAuditSavingsSection,
  validateSubscriptionSavingsProviderCatalog,
} from "./subscriptionSavingsFoundation.js";

describe("subscription savings foundation", () => {
  function runPriceHikeScenario({ latestAmount, threshold = 0.1, transactions = null }) {
    return runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-06-15",
        transactions: transactions || [
          { transaction_id: "price-1", date: "2026-03-01", amount: 100, name: "PriceEdge Premium", category: "streaming" },
          { transaction_id: "price-2", date: "2026-04-01", amount: 100, name: "PriceEdge Premium", category: "streaming" },
          { transaction_id: "price-3", date: "2026-05-01", amount: latestAmount, name: "PriceEdge Premium", category: "streaming" },
        ],
      },
      {
        enabled: true,
        config: buildSubscriptionSavingsConfig({
          SUBSCRIPTION_SAVINGS_CONFIG_JSON: JSON.stringify({
            thresholds: { priceHikePct: threshold },
          }),
        }),
      }
    );
  }

  it("defines strict v1 schemas and validates bundled examples", () => {
    expect(getAuditSavingsSectionJsonSchema()).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        schemaVersion: { enum: [1] },
        generatedBy: { enum: ["backend"] },
      },
    });
    expect(getSubscriptionSavingsProviderCatalogJsonSchema()).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        schemaVersion: { enum: [1] },
      },
    });

    expect(validateAuditSavingsSection(AUDIT_SAVINGS_SECTION_EXAMPLES.disabledEmpty)).toMatchObject({
      valid: true,
      status: "disabled",
      itemCount: 0,
    });
    expect(validateAuditSavingsSection(AUDIT_SAVINGS_SECTION_EXAMPLES.sourcedProviderPublishedExample)).toMatchObject({
      valid: true,
      status: "limited",
      itemCount: 1,
    });
  });

  it("rejects guaranteed savings and enabled actions without per-action flags", () => {
    const guaranteed = structuredClone(AUDIT_SAVINGS_SECTION_EXAMPLES.disabledEmpty);
    guaranteed.totals.savingsGuarantee = true;
    expect(validateAuditSavingsSection(guaranteed)).toEqual({
      valid: false,
      reason: "guaranteed_savings_not_allowed",
    });

    const enabledAction = structuredClone(AUDIT_SAVINGS_SECTION_EXAMPLES.sourcedProviderPublishedExample);
    enabledAction.items[0].actions[0].enabled = true;
    expect(validateAuditSavingsSection(enabledAction)).toEqual({
      valid: false,
      reason: "item_action_enabled_without_flag",
    });
  });

  it("rejects provider-published savings claims without source URLs", () => {
    const section = structuredClone(AUDIT_SAVINGS_SECTION_EXAMPLES.sourcedProviderPublishedExample);
    section.items[0].savings.claimSourceUrls = [];
    expect(validateAuditSavingsSection(section)).toEqual({
      valid: false,
      reason: "provider_savings_claim_missing_sources",
    });
  });

  it("keeps the provider catalog seed claim-free and requires sourced provider claims", () => {
    expect(validateSubscriptionSavingsProviderCatalog({
      schemaVersion: 1,
      catalogVersion: SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
      generatedAt: "2026-05-13T00:00:00.000Z",
      providers: [],
    })).toEqual({
      valid: true,
      schemaVersion: 1,
      catalogVersion: SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
      count: 0,
    });

    const catalogWithUnsourcedClaim = {
      schemaVersion: 1,
      catalogVersion: "subscription-savings-catalog-v1-test",
      generatedAt: "2026-05-13T00:00:00.000Z",
      providers: [
        {
          providerId: "example_provider",
          displayName: "Example Provider",
          aliases: ["Example Provider"],
          category: "streaming",
          manageUrl: "https://example.com/account",
          reviewedAt: "2026-05-13T00:00:00.000Z",
          sourceUrls: ["https://example.com/help"],
          claims: [
            {
              claimType: "retention_offer",
              text: "Example-only claim.",
              sourceUrls: [],
              reviewedAt: "2026-05-13T00:00:00.000Z",
              expiresAt: null,
            },
          ],
        },
      ],
    };
    expect(validateSubscriptionSavingsProviderCatalog(catalogWithUnsourcedClaim)).toEqual({
      valid: false,
      reason: "provider_claim_missing_sources",
    });
  });

  it("builds default-on OTA/config shape with sanitized version and action overrides", () => {
    const config = buildSubscriptionSavingsConfig({
      SUBSCRIPTION_SAVINGS_CONFIG_JSON: JSON.stringify({
        versions: {
          rulesVersion: "subscription-savings-rules-v1.1",
          copyVersion: "../bad",
        },
        providerCatalogUrl: "https://catalystcash.app/data/subscription-providers.json",
        featureFlags: {
          engine: true,
          auditSavingsSection: true,
          detector: true,
          autoCancel: true,
        },
        actionFlags: {
          cancel: true,
          auto_cancel: true,
        },
      }),
    });

    expect(config).toMatchObject({
      schemaVersion: 1,
      state: "backend_canonical",
      rulesVersion: "subscription-savings-rules-v1.1",
      copyVersion: "subscription-savings-copy-v1",
      catalogVersion: SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
      ota: {
        providerCatalogUrl: "https://catalystcash.app/data/subscription-providers.json",
        applyMode: "next_app_restart",
        signedCatalogRequired: true,
      },
      featureFlags: {
        engine: true,
        auditSavingsSection: true,
        detector: true,
        shadowMode: false,
        rulesEngine: true,
        autoCancel: false,
      },
      killSwitches: {
        allSubscriptionSavings: false,
        backendEngine: false,
        shadowMode: true,
        autoCancel: true,
        plaidCalls: true,
      },
      actionPolicy: {
        allowedActions: SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS,
        manualUserInitiatedOnly: true,
        appRenderOnly: true,
      },
    });
    expect(config.actionPolicy.perActionFlags.cancel).toBe(true);
    expect(config.actionPolicy.perActionFlags.auto_cancel).toBeUndefined();
    expect(buildSubscriptionSavingsConfig({}).featureFlags.engine).toBe(true);
    expect(buildSubscriptionSavingsConfig({}).featureFlags.shadowMode).toBe(false);
  });

  it("keeps the backend kill switch able to disable default-on output", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        transactions: [
          { transaction_id: "t1", date: "2026-01-01", amount: 12.99, name: "Video Membership" },
          { transaction_id: "t2", date: "2026-02-01", amount: 12.99, name: "Video Membership" },
        ],
      },
      {
        config: buildSubscriptionSavingsConfig({
          SUBSCRIPTION_SAVINGS_CONFIG_JSON: JSON.stringify({
            killSwitches: { backendEngine: true },
          }),
        }),
      }
    );

    expect(section.status).toBe("disabled");
    expect(section.items).toEqual([]);
    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true });
  });

  it("does not count BNPL installment lanes as subscription-savings spend", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        transactions: [
          { transaction_id: "affirm-1", date: "2026-01-01", amount: 50, name: "Affirm Pay in 4" },
          { transaction_id: "affirm-2", date: "2026-01-15", amount: 50, name: "Affirm Pay in 4" },
        ],
        clientDetectedSubscriptions: [
          {
            id: "bnpl-client",
            name: "Affirm Pay in 4",
            evidenceLevel: "probable_bnpl",
            cycleAmountCents: 5000,
            monthlyAmountCents: 10833,
          },
        ],
      },
      { enabled: true }
    );

    expect(section.status).toBe("unavailable");
    expect(section.items).toEqual([]);
    expect(section.totals.monthlyKnownSpend).toBe(0);
  });

  it("runs from config only when engine, detector, rules, and kill switch state allow it", () => {
    const config = buildSubscriptionSavingsConfig({
      SUBSCRIPTION_SAVINGS_CONFIG_JSON: JSON.stringify({
        featureFlags: {
          engine: true,
          detector: true,
          rulesEngine: true,
        },
        killSwitches: {
          allSubscriptionSavings: false,
        },
      }),
    });

    const section = runSubscriptionSavingsEngineV1(
      {
        transactions: [
          { transaction_id: "member-1", date: "2026-01-10", amount: 8, name: "Cloud Membership", category: "software" },
          { transaction_id: "member-2", date: "2026-02-10", amount: 8, name: "Cloud Membership", category: "software" },
        ],
      },
      { config }
    );

    expect(section.status).toBe("ready");
    expect(section.items).toHaveLength(1);
    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true });
  });


  it("detects recurring subscriptions from existing transactions without Plaid calls", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const section = runSubscriptionSavingsEngineV1(
      {
        transactions: [
          { transaction_id: "stream-1", date: "2026-01-03", amount: 14.99, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-2", date: "2026-02-03", amount: 14.99, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-3", date: "2026-03-04", amount: 15.49, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "coffee-1", date: "2026-03-05", amount: 6.25, name: "Coffee Shop", category: "dining" },
          { transaction_id: "payroll-1", date: "2026-03-05", amount: -2500, name: "Payroll Deposit", category: "payroll" },
        ],
      },
      {
        enabled: true,
        actionFlags: {
          cancel: true,
          verify_charge: true,
          renewal_reminder: true,
          request_bill_review: true,
          request_retention_offer: true,
        },
      }
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true, status: "ready", itemCount: 1 });
    expect(section.totals).toMatchObject({
      monthlyKnownSpend: 15.16,
      estimatedMonthlySavingsLow: 0,
      estimatedAnnualSavingsLow: 0,
      savingsGuarantee: false,
    });
    expect(section.totals.estimatedMonthlySavingsHigh).toBeCloseTo(15.16, 2);
    expect(section.items[0]).toMatchObject({
      providerName: "StreamBox Premium",
      category: "subscription",
      source: "existing_app_record",
      confidence: "high",
      savings: {
        monthlyEstimate: null,
        monthlyEstimateLow: 0,
      },
    });
    expect(section.items[0].actions.map((action) => action.action)).toEqual([
      "verify_charge",
      "renewal_reminder",
      "cancel",
      "request_bill_review",
      "request_retention_offer",
    ]);
    expect(section.items[0].actions.find((action) => action.action === "request_bill_review")).toMatchObject({
      enabled: false,
      blocked_reasons: ["not_bill_review_candidate"],
    });
    expect(section.items[0].actions.find((action) => action.action === "request_retention_offer")).toMatchObject({
      enabled: false,
      blocked_reasons: ["catalog_claim_missing"],
    });
  });

  it("classifies manual bill renewals and suppresses cancellation before bill review", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        renewals: [
          {
            name: "Electric Utility",
            amount: 120,
            interval: 1,
            intervalUnit: "months",
            nextDue: "2026-05-20",
            category: "utilities",
          },
        ],
      },
      {
        enabled: true,
        actionFlags: {
          cancel: true,
          verify_charge: true,
          renewal_reminder: true,
          request_bill_review: true,
          request_retention_offer: false,
        },
      }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true, status: "ready", itemCount: 1 });
    expect(section.items[0]).toMatchObject({
      providerName: "Electric Utility",
      category: "bill",
      source: "user_entered",
      monthlyAmount: 120,
      savings: {
        monthlyEstimateLow: 0,
        monthlyEstimateHigh: 12,
        annualEstimateHigh: 144,
      },
    });
    expect(section.items[0].actions.find((action) => action.action === "cancel")).toMatchObject({
      enabled: false,
      blocked_reasons: ["essential_bill_review_first"],
    });
    expect(section.items[0].actions.find((action) => action.action === "request_bill_review")).toMatchObject({
      enabled: true,
      blocked_reasons: [],
    });
  });

  it("allows retention-offer action only when a sourced provider catalog claim backs it", () => {
    const providerCatalog = {
      schemaVersion: 1,
      catalogVersion: "subscription-savings-catalog-v1-test",
      generatedAt: "2026-05-13T00:00:00.000Z",
      providers: [
        {
          providerId: "streambox",
          displayName: "StreamBox",
          aliases: ["StreamBox Premium"],
          category: "streaming",
          manageUrl: "https://example.com/account",
          reviewedAt: "2026-05-13T00:00:00.000Z",
          sourceUrls: ["https://example.com/help"],
          claims: [
            {
              claimType: "retention_offer",
              text: "Sourced retention option exists.",
              sourceUrls: ["https://example.com/retention"],
              reviewedAt: "2026-05-13T00:00:00.000Z",
              expiresAt: null,
            },
          ],
        },
      ],
    };

    const section = runSubscriptionSavingsEngineV1(
      {
        providerCatalog,
        transactions: [
          { transaction_id: "stream-1", date: "2026-01-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-2", date: "2026-02-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-3", date: "2026-03-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
        ],
      },
      {
        enabled: true,
        actionFlags: {
          cancel: false,
          verify_charge: false,
          renewal_reminder: false,
          request_bill_review: false,
          request_retention_offer: true,
        },
      }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true, status: "ready", itemCount: 1 });
    expect(section.items[0]).toMatchObject({
      providerId: "streambox",
      providerName: "StreamBox",
      savings: {
        estimateType: "provider_published",
        claimSourceUrls: ["https://example.com/retention"],
        monthlyEstimateLow: 0,
        monthlyEstimateHigh: 4,
      },
    });
    expect(section.items[0].actions.find((action) => action.action === "request_retention_offer")).toMatchObject({
      enabled: true,
      blocked_reasons: [],
    });
    expect(section.items[0].actions.find((action) => action.action === "cancel")).toMatchObject({
      enabled: false,
      blocked_reasons: ["action_flag_disabled"],
    });
  });

  it("uses backend detections as canonical and lets client detections fill unprocessed gaps", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        transactions: [
          { transaction_id: "stream-1", date: "2026-01-03", amount: 14.99, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-2", date: "2026-02-03", amount: 14.99, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-3", date: "2026-03-03", amount: 14.99, name: "StreamBox Premium", category: "streaming" },
        ],
        clientDetectedSubscriptions: [
          { name: "StreamBox Premium", monthlyAmount: 19.99, cadence: "annual", category: "streaming" },
          { name: "NewsBox", monthlyAmount: 7.99, cadence: "monthly", category: "news" },
        ],
      },
      { enabled: true }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true, status: "ready", itemCount: 2 });
    expect(section.items.map((item) => item.providerName)).toEqual(["StreamBox Premium", "NewsBox"]);
    expect(section.items.find((item) => item.providerName === "StreamBox Premium")).toMatchObject({
      source: "existing_app_record",
      monthlyAmount: 14.99,
      cadence: "monthly",
    });
    expect(section.items.find((item) => item.providerName === "NewsBox")).toMatchObject({
      source: "client_detector",
      monthlyAmount: 7.99,
    });
    expect(section.signals.mergeConflicts).toHaveLength(1);
    expect(section.signals.mergeConflicts[0]).toMatchObject({
      canonicalMerchantKey: "streambox_premium",
      resolution: "backend_wins",
      conflicts: expect.arrayContaining(["cadence", "monthly_amount"]),
    });
  });

  it("normalizes annual client detections without 12x monthly inflation", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        clientDetectedSubscriptions: [
          {
            name: "Annual Cloud",
            cadence: "annual",
            cycleAmountCents: 12000,
            monthlyAmountCents: 1000,
            annualAmountCents: 12000,
            category: "software",
          },
          {
            name: "Annual Bare Amount",
            cadence: "annual",
            amount: 120,
            category: "software",
          },
        ],
      },
      { enabled: true }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true, status: "ready", itemCount: 2 });
    expect(section.items.find((item) => item.providerName === "Annual Cloud")).toMatchObject({
      source: "client_detector",
      cadence: "annual",
      monthlyAmount: 10,
      annualAmount: 120,
    });
    expect(section.items.find((item) => item.providerName === "Annual Bare Amount")).toMatchObject({
      source: "client_detector",
      cadence: "annual",
      monthlyAmount: 10,
      annualAmount: 120,
    });
  });

  it("surfaces price hikes, zombie candidates, and trial conversions separately from subscription items", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-05-16",
        transactions: [
          { transaction_id: "price-1", date: "2026-01-05", amount: 10, name: "PriceBox Premium", category: "streaming" },
          { transaction_id: "price-2", date: "2026-02-05", amount: 10, name: "PriceBox Premium", category: "streaming" },
          { transaction_id: "price-3", date: "2026-03-05", amount: 10, name: "PriceBox Premium", category: "streaming" },
          { transaction_id: "price-4", date: "2026-04-05", amount: 12, name: "PriceBox Premium", category: "streaming" },
          { transaction_id: "trial-1", date: "2026-04-12", amount: 0.99, name: "TrialBox", category: "software" },
          { transaction_id: "trial-2", date: "2026-05-12", amount: 9.99, name: "TrialBox", category: "software" },
          { transaction_id: "trial-3", date: "2026-06-12", amount: 9.99, name: "TrialBox", category: "software" },
        ],
      },
      { enabled: true, referenceDate: "2026-05-16" }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true });
    expect(section.signals.priceHikes[0]).toMatchObject({
      providerName: "PriceBox Premium",
      currentAmount: 12,
      previousMedianAmount: 10,
      confidence: "high",
    });
    expect(section.signals.trialConversions[0]).toMatchObject({
      providerName: "TrialBox",
      trialAmount: 0.99,
      paidAmount: 9.99,
      confidence: "high",
    });
    expect(section.signals.zombieCandidates.length).toBeGreaterThan(0);
    expect(section.signals.zombieCandidates[0]).toMatchObject({
      lastActivityDate: null,
    });
  });

  it("surfaces known service bundle opportunities as advisory signals", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-05-16",
        renewals: [
          { id: "icloud", name: "iCloud+", amount: 12.99, interval: 1, intervalUnit: "months", chargedTo: "Apple" },
          { id: "music", name: "Apple Music", amount: 16.99, interval: 1, intervalUnit: "months", chargedTo: "Apple" },
          { id: "tv", name: "Apple TV+", amount: 12.99, interval: 1, intervalUnit: "months", chargedTo: "Apple" },
        ],
      },
      { enabled: true, referenceDate: "2026-05-16" }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true });
    expect(section.signals.bundleOpportunities[0]).toMatchObject({
      bundleName: "Apple One",
      serviceCount: 3,
      bundleMonthlyAmount: 37.95,
      confidence: "high",
    });
  });

  it("treats the price-hike threshold as exclusive and respects custom overrides", () => {
    expect(runPriceHikeScenario({ latestAmount: 110 }).signals.priceHikes).toEqual([]);
    expect(runPriceHikeScenario({ latestAmount: 109.99 }).signals.priceHikes).toEqual([]);

    const flagged = runPriceHikeScenario({ latestAmount: 110.01 }).signals.priceHikes;
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatchObject({
      providerName: "PriceEdge Premium",
      previousMedianAmount: 100,
      currentAmount: 110.01,
    });

    const customThreshold = runPriceHikeScenario({ latestAmount: 105.01, threshold: 0.05 }).signals.priceHikes;
    expect(customThreshold).toHaveLength(1);
  });

  it("uses only the trailing six-month median window for price-hike detection", () => {
    const section = runPriceHikeScenario({
      latestAmount: 110.01,
      transactions: [
        { transaction_id: "old", date: "2025-12-01", amount: 200, name: "WindowBox Premium", category: "streaming" },
        { transaction_id: "five-month", date: "2026-01-15", amount: 100, name: "WindowBox Premium", category: "streaming" },
        { transaction_id: "recent", date: "2026-04-15", amount: 100, name: "WindowBox Premium", category: "streaming" },
        { transaction_id: "latest", date: "2026-06-15", amount: 110.01, name: "WindowBox Premium", category: "streaming" },
      ],
    });

    expect(section.signals.priceHikes).toHaveLength(1);
    expect(section.signals.priceHikes[0]).toMatchObject({
      previousMedianAmount: 100,
      currentAmount: 110.01,
      evidence: expect.objectContaining({
        priorChargeCount: 2,
      }),
    });
    expect(section.signals.priceHikes[0].evidence.transactionIds).not.toContain("old");
  });

  it("does not flag a price hike with fewer than two prior charges in the trailing window", () => {
    const section = runPriceHikeScenario({
      latestAmount: 150,
      transactions: [
        { transaction_id: "only-prior", date: "2026-04-15", amount: 100, name: "SparseBox Premium", category: "streaming" },
        { transaction_id: "latest", date: "2026-06-15", amount: 150, name: "SparseBox Premium", category: "streaming" },
      ],
    });

    expect(section.signals.priceHikes).toEqual([]);
  });

  it("suppresses zombie candidates when recent merchant activity exists", () => {
    const nonBillingActivity = runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-06-15",
        renewals: [{ name: "ActivityBox", amount: 12, interval: 1, intervalUnit: "months", nextDue: "2026-06-20", category: "subscription" }],
        transactions: [
          { transaction_id: "activity-1", date: "2026-06-01", amount: 4, name: "ActivityBox", category: "dining" },
        ],
      },
      { enabled: true, referenceDate: "2026-06-15" }
    );
    expect(nonBillingActivity.signals.zombieCandidates).toEqual([]);

    const explicitActivity = runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-06-15",
        renewals: [{ name: "LoginBox", amount: 12, interval: 1, intervalUnit: "months", nextDue: "2026-06-20", category: "subscription" }],
        activitySignals: [{ id: "login-1", date: "2026-06-01", merchantName: "LoginBox", type: "login" }],
      },
      { enabled: true, referenceDate: "2026-06-15" }
    );
    expect(explicitActivity.signals.zombieCandidates).toEqual([]);
  });

  it("assigns zombie confidence from available activity signal strength", () => {
    const low = runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-06-15",
        renewals: [{ name: "LowBox", amount: 12, interval: 1, intervalUnit: "months", nextDue: "2026-06-20", category: "subscription" }],
      },
      { enabled: true, referenceDate: "2026-06-15" }
    );
    expect(low.signals.zombieCandidates[0]).toMatchObject({ providerName: "LowBox", confidence: "low" });

    const medium = runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-06-15",
        transactions: [
          { transaction_id: "med-1", date: "2026-03-01", amount: 12, name: "MediumBox", category: "streaming" },
          { transaction_id: "med-2", date: "2026-04-01", amount: 12, name: "MediumBox", category: "streaming" },
          { transaction_id: "med-3", date: "2026-05-01", amount: 12, name: "MediumBox", category: "streaming" },
        ],
      },
      { enabled: true, referenceDate: "2026-06-15" }
    );
    expect(medium.signals.zombieCandidates[0]).toMatchObject({ providerName: "MediumBox", confidence: "medium" });

    const high = runSubscriptionSavingsEngineV1(
      {
        referenceDate: "2026-06-15",
        renewals: [{ name: "HighBox", amount: 12, interval: 1, intervalUnit: "months", nextDue: "2026-06-20", category: "subscription" }],
        activitySignals: [{ id: "other-login", date: "2026-06-01", merchantName: "OtherBox", type: "login" }],
      },
      { enabled: true, referenceDate: "2026-06-15" }
    );
    expect(high.signals.zombieCandidates[0]).toMatchObject({ providerName: "HighBox", confidence: "high" });
  });

  it("builds aggregate-only shadow telemetry from generated recommendations", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        transactions: [
          { transaction_id: "stream-1", date: "2026-01-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-2", date: "2026-02-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
          { transaction_id: "stream-3", date: "2026-03-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
        ],
      },
      { enabled: true }
    );

    const telemetry = buildSubscriptionSavingsShadowTelemetry(section);
    expect(SUBSCRIPTION_SAVINGS_SHADOW_EVENT_NAME).toBe("subscription_savings_shadow_generated");
    expect(telemetry).toMatchObject({
      mode: "shadow",
      detected: 1,
      surfaced: 0,
      actionTypeCounts: {
        cancel: 1,
        verify_charge: 1,
        renewal_reminder: 1,
        request_bill_review: 1,
        request_retention_offer: 1,
      },
      estimatedMonthlySavingsLow: 0,
      estimatedMonthlySavingsHigh: 20,
      savingsGuarantee: false,
    });
    expect(JSON.stringify(telemetry)).not.toContain("StreamBox");
    expect(JSON.stringify(telemetry)).not.toContain("stream-1");
  });

  it("surfaces skipped renewals as advisory signals without cancelling them", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        renewals: [
          {
            name: "Netflix",
            amount: 15,
            interval: 1,
            intervalUnit: "months",
            nextDue: "2026-06-20",
            category: "subscription",
            status: "skipped",
            skipDate: "2026-05-14",
            originalRenewalDate: "2026-05-20",
            nextActiveRenewalDate: "2026-06-20",
          },
        ],
      },
      { enabled: true }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true });
    expect(section.items[0]).toMatchObject({
      providerName: "Netflix",
      status: "skipped",
      monthlyAmount: 0,
      skipDate: "2026-05-14",
      originalRenewalDate: "2026-05-20",
      nextActiveRenewalDate: "2026-06-20",
    });
    expect(section.totals.monthlyKnownSpend).toBe(0);
    expect(section.signals.skippedRenewals[0]).toMatchObject({
      providerName: "Netflix",
      canonicalMerchantKey: "netflix",
    });
  });

  it("groups known parent billing merchants into subscription stacks with unidentified fallback", () => {
    const section = runSubscriptionSavingsEngineV1(
      {
        transactions: [
          { transaction_id: "apple-1", date: "2026-01-01", amount: 2.99, name: "APPLE.COM/BILL ICLOUD", category: "subscription" },
          { transaction_id: "apple-2", date: "2026-02-01", amount: 2.99, name: "APPLE.COM/BILL ICLOUD", category: "subscription" },
          { transaction_id: "mystery-1", date: "2026-01-05", amount: 4.99, name: "APPLE.COM/BILL", category: "subscription" },
          { transaction_id: "mystery-2", date: "2026-02-05", amount: 4.99, name: "APPLE.COM/BILL", category: "subscription" },
          { transaction_id: "google-1", date: "2026-01-08", amount: 13.99, name: "GOOGL*YOUTUBE PREMIUM", category: "subscription" },
          { transaction_id: "google-2", date: "2026-02-08", amount: 13.99, name: "GOOGL*YOUTUBE PREMIUM", category: "subscription" },
          { transaction_id: "amazon-1", date: "2026-01-09", amount: 14.99, name: "AMZN*PRIME", category: "subscription" },
          { transaction_id: "amazon-2", date: "2026-02-09", amount: 14.99, name: "AMZN*PRIME", category: "subscription" },
        ],
      },
      { enabled: true }
    );

    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true });
    expect(section.stacks.map((stack) => stack.parentMerchant)).toEqual(expect.arrayContaining(["apple", "google", "amazon"]));
    const appleStack = section.stacks.find((stack) => stack.parentMerchant === "apple");
    expect(appleStack).toMatchObject({
      parentName: "Apple",
      childCount: 2,
      flags: ["review"],
    });
    expect(appleStack.children.map((child) => child.providerName)).toEqual(expect.arrayContaining(["iCloud+", "APPLE.COM BILL"]));
    expect(appleStack.children.find((child) => child.providerName === "APPLE.COM BILL")?.flags).toContain("review");
  });
});
