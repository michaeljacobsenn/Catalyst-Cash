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

  it("builds inert OTA/config shape with sanitized version and action overrides", () => {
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
      state: "foundation_only",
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
        rulesEngine: false,
        autoCancel: false,
      },
      killSwitches: {
        allSubscriptionSavings: true,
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
    expect(buildSubscriptionSavingsConfig({}).featureFlags.engine).toBe(false);
    expect(buildSubscriptionSavingsConfig({}).featureFlags.shadowMode).toBe(false);
  });

  it("keeps engine output disabled unless explicitly enabled", () => {
    const section = runSubscriptionSavingsEngineV1({
      transactions: [
        { transaction_id: "t1", date: "2026-01-01", amount: 12.99, name: "Video Membership" },
        { transaction_id: "t2", date: "2026-02-01", amount: 12.99, name: "Video Membership" },
      ],
    });

    expect(section.status).toBe("disabled");
    expect(section.items).toEqual([]);
    expect(validateAuditSavingsSection(section)).toMatchObject({ valid: true });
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
});
