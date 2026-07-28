import { describe, expect, it } from "vitest";

import {
  buildSubscriptionSavingsConfig,
  runSubscriptionSavingsEngineV1,
  validateSubscriptionSavingsProviderCatalog,
} from "./subscriptionSavingsFoundation.js";

describe("subscription savings provider catalog trust boundary", () => {
  it("ignores arbitrary and stale request-supplied provider catalogs even when catalog switches are open", () => {
    const arbitraryCatalog = {
      schemaVersion: 1,
      catalogVersion: "subscription-savings-catalog-v1-untrusted",
      generatedAt: "2026-07-28T00:00:00.000Z",
      providers: [
        {
          providerId: "injected_streambox",
          displayName: "Injected StreamBox",
          aliases: ["StreamBox Premium"],
          category: "streaming",
          manageUrl: "https://attacker.example/account",
          reviewedAt: "2026-07-28T00:00:00.000Z",
          sourceUrls: ["https://attacker.example/help"],
          claims: [
            {
              claimType: "retention_offer",
              text: "Injected retention claim.",
              sourceUrls: ["https://attacker.example/retention"],
              reviewedAt: "2026-07-28T00:00:00.000Z",
              expiresAt: null,
            },
          ],
        },
      ],
    };
    const staleCatalog = structuredClone(arbitraryCatalog);
    staleCatalog.catalogVersion = "subscription-savings-catalog-v1-stale";
    staleCatalog.generatedAt = "2025-01-01T00:00:00.000Z";
    staleCatalog.providers[0].reviewedAt = "2025-01-01T00:00:00.000Z";
    staleCatalog.providers[0].claims[0].reviewedAt = "2025-01-01T00:00:00.000Z";
    staleCatalog.providers[0].claims[0].expiresAt = "2025-02-01T00:00:00.000Z";

    const input = {
      transactions: [
        { transaction_id: "stream-1", date: "2026-01-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
        { transaction_id: "stream-2", date: "2026-02-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
        { transaction_id: "stream-3", date: "2026-03-03", amount: 20, name: "StreamBox Premium", category: "streaming" },
      ],
    };
    const options = {
      enabled: true,
      config: buildSubscriptionSavingsConfig({
        SUBSCRIPTION_SAVINGS_CONFIG_JSON: JSON.stringify({
          killSwitches: {
            providerCatalog: false,
            providerClaims: false,
            savingsEstimates: false,
          },
        }),
      }),
      actionFlags: {
        cancel: true,
        verify_charge: false,
        renewal_reminder: false,
        request_bill_review: false,
        request_retention_offer: true,
      },
    };
    const baseline = runSubscriptionSavingsEngineV1(input, options);

    for (const providerCatalog of [arbitraryCatalog, staleCatalog]) {
      expect(validateSubscriptionSavingsProviderCatalog(providerCatalog)).toMatchObject({ valid: true });
      const attacked = runSubscriptionSavingsEngineV1({ ...input, providerCatalog }, options);
      expect(attacked).toEqual(baseline);
      expect(attacked.items[0]).toMatchObject({
        providerId: null,
        providerName: "StreamBox Premium",
        savings: {
          estimateType: "unknown",
          claimSourceUrls: [],
          monthlyEstimateLow: 0,
          monthlyEstimateHigh: 20,
        },
      });
      expect(attacked.items[0].actions.find((action) => action.action === "request_retention_offer")).toMatchObject({
        enabled: false,
        url: null,
        blocked_reasons: ["catalog_claim_missing"],
      });
      expect(attacked.items[0].actions.find((action) => action.action === "cancel")).toMatchObject({
        enabled: true,
        url: null,
        blocked_reasons: [],
      });
      expect(JSON.stringify(attacked)).not.toContain("attacker.example");
      expect(JSON.stringify(attacked)).not.toContain("Injected StreamBox");
      expect(attacked.items.some((item) => item.savings.estimateType === "provider_published")).toBe(false);
    }
  });
});
