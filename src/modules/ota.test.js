import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";

import {
  getMerchantDatabaseFromOtaEnvelope,
  injectCachedOTA,
  syncOTAData,
  validateCatalogPayload,
  validateMerchantOtaEnvelope,
  validateSignedOtaCatalogEnvelope,
} from "./ota.js";
import {
  getActiveRewardsEvidenceReceipt,
  getBuiltInRewardsCatalogMetadata,
} from "./rewardsCatalog.js";
import {
  extractCategoryByKeywords,
  getBundledMerchantPayloadEnvelope,
  MERCHANT_DATABASE,
  resetMerchantDatabaseToBundled,
} from "./merchantDatabase.js";
import { getActivePublicOffers, resetPublicOffersToBundled } from "./publicOffersCatalog.js";
import { resetPublicWelcomeBonusesToBundled } from "./publicWelcomeBonusCatalog.js";
import { resetPublicCardIncentivesToBundled } from "./publicCardIncentiveCatalog.js";
import { resetLoyaltyProgramCatalogToBundled } from "./loyaltyProgramCatalog.js";
import { resetCardArtToBundled } from "./cardArt/index.js";
import {
  BUNDLED_IDLE_CASH_RATE_POLICY,
  getIdleCashRatePolicy,
  resetIdleCashRatePolicyForTests,
} from "./idleCashRatePolicy.js";

const storage = new Map();

function getTimestampAfterBuiltInRewardsCatalog() {
  const { builtInReviewedAt } = getBuiltInRewardsCatalogMetadata();
  return new Date(Date.parse(builtInReviewedAt) + 1_000).toISOString();
}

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

const VALID_SIGNED_CATALOG_ENVELOPE = {
  schemaVersion: 2,
  catalogVersion: "2026-05-13.1",
  generatedAt: "2026-05-13T12:00:00.000Z",
  payload: {
    REWARDS_CATALOG: {
      "Signed Test Card": { currency: "CASH", "catch-all": 1 },
    },
    VALUATIONS: { CASH: 1 },
  },
  signature: {
    algorithm: "Ed25519",
    keyId: "catalog-key-2026-05",
    value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
    signedAt: "2026-05-13T12:01:00.000Z",
  },
  publicKey: {
    algorithm: "Ed25519",
    keyId: "catalog-key-2026-05",
    value: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789-_",
  },
};
const VALID_SIGNED_CATALOG_NOW = new Date("2026-05-14T12:00:00.000Z");
const TEST_PUBLIC_OFFERS_PAYLOAD = [
  {
    id: "pub:test-dining-credit",
    title: "Test Dining Credit",
    merchantName: "Test Merchant",
    category: "dining",
    cardName: "Chase Freedom Unlimited",
    fixedValue: 10,
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Unlimited"] }],
  },
];
const TEST_PUBLIC_WELCOME_BONUSES_PAYLOAD = [
  {
    id: "bonus:test-freedom-unlimited-200",
    issuer: "Chase",
    cardName: "Chase Freedom Unlimited",
    title: "Freedom Unlimited bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-05-27",
    source: "https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited",
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Unlimited"] }],
  },
];
const TEST_PUBLIC_CARD_INCENTIVES_PAYLOAD = [
  {
    id: "incentive:test-cashback-match",
    kind: "earnings_match",
    issuer: "Discover",
    cardName: "Discover it Cash Back",
    title: "Cashback Match",
    cardMatchers: [{ issuer: "Discover", names: ["Discover it Cash Back"] }],
    source: "https://www.discover.com/credit-cards/card-smarts/earn-more-rewards-with-cashback-match/",
    verifiedAt: "2026-07-13",
    reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
    qualification: {
      kind: "earnings_match",
      window: { minimumDays: 365, billingCycles: 12, rule: "whichever_longer" },
      postingWindow: { billingCycles: 2 },
      requiresManualEligibilityConfirmation: true,
    },
  },
];
const TEST_LOYALTY_PROGRAMS_PAYLOAD = [
  { id: "test-program", name: "Test Program", type: "other", currency: "TEST_POINTS", defaultCentsPerPoint: 1.2 },
];
const TEST_IDLE_CASH_RATE_POLICY = {
  ...BUNDLED_IDLE_CASH_RATE_POLICY,
  lastUpdated: "2026-07-22",
  benchmarkRates: [{
    ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0],
    apy: 3.5,
    asOf: "2026-07-22",
  }],
};
const TEST_CARD_ART_PAYLOAD = {
  "Test Card": {
    slug: "test-card",
    path: "/img/card-art/test-card.123456789abc.webp",
    retinaPath: "/img/card-art/test-card.123456789abc@2x.webp",
    bundled: false,
    aspect: 1.586,
    orientation: "landscape",
    accent: "#123456",
    source: "https://example.com/test-card",
    sourcedAt: "2026-07-16",
  },
};

function cloneValidSignedEnvelope(overrides = {}) {
  return {
    ...structuredClone(VALID_SIGNED_CATALOG_ENVELOPE),
    ...overrides,
  };
}

describe("signed OTA catalog envelope validation", () => {
  it("accepts a valid signed catalog envelope without applying it", () => {
    expect(
      validateSignedOtaCatalogEnvelope(VALID_SIGNED_CATALOG_ENVELOPE, {
        now: new Date("2026-05-14T12:00:00.000Z"),
      })
    ).toEqual({
      valid: true,
      schemaVersion: 2,
      catalogVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T12:00:00.000Z",
      signed: true,
    });
    expect(localStorage.getItem("ota_catalog")).toBeNull();
  });

  it("rejects malformed envelope, schema, version, and payload shapes", () => {
    expect(validateSignedOtaCatalogEnvelope(null).reason).toBe("envelope_not_object");
    expect(validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({ schemaVersion: "2" })).reason).toBe("unsupported_schema_version");
    expect(validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({ catalogVersion: "../bad" })).reason).toBe("invalid_catalog_version");
    expect(validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({ payload: [] }), { now: VALID_SIGNED_CATALOG_NOW }).reason).toBe("payload_not_object");
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        payload: { REWARDS_CATALOG: [] },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).toBe("catalog_payload_not_object");
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        payload: { PUBLIC_WELCOME_BONUSES: {} },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).toBe("public_welcome_bonuses_payload_not_array");
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        payload: { PUBLIC_WELCOME_BONUSES: [] },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).not.toBe("payload_empty");
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        payload: { PUBLIC_CARD_INCENTIVES: {} },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).toBe("public_card_incentives_payload_not_array");
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        payload: { LOYALTY_PROGRAMS: {} },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).toBe("loyalty_programs_payload_not_array");
  });

  it("rejects invalid, stale, and far-future generated timestamps", () => {
    expect(validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({ generatedAt: "not-a-date" })).reason).toBe("invalid_generated_at");
    expect(
      validateSignedOtaCatalogEnvelope(VALID_SIGNED_CATALOG_ENVELOPE, {
        now: new Date("2026-10-01T12:00:00.000Z"),
      }).reason
    ).toBe("generated_at_stale");
    expect(
      validateSignedOtaCatalogEnvelope(VALID_SIGNED_CATALOG_ENVELOPE, {
        now: new Date("2026-05-13T11:50:00.000Z"),
      }).reason
    ).toBe("generated_at_in_future");
  });

  it("validates optional signature and public key metadata shape", () => {
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        signature: {
          algorithm: "rsa",
          keyId: "catalog-key-2026-05",
          value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
        },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).toBe("invalid_signature_metadata");
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        publicKey: {
          algorithm: "Ed25519",
          keyId: "catalog-key-2026-06",
          value: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789-_",
        },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).toBe("signature_key_mismatch");
    expect(
      validateSignedOtaCatalogEnvelope(cloneValidSignedEnvelope({
        publicKey: {
          algorithm: "Ed25519",
          keyId: "catalog-key-2026-05",
          value: "<unsafe>",
        },
      }), { now: VALID_SIGNED_CATALOG_NOW }).reason
    ).toBe("invalid_public_key_metadata");
  });
});

describe("rewards catalog payload validation", () => {
  it("accepts the complete bundled production rewards catalog", async () => {
    const envelope = JSON.parse(await readFile("public/data/catalog.json", "utf8"));
    expect(validateCatalogPayload(envelope.REWARDS_CATALOG)).toBe(true);
  });

  it("accepts cards with a direct currency", () => {
    expect(validateCatalogPayload({
      "Direct Card": { currency: "CASH", "catch-all": 2 },
    })).toBe(true);
  });

  it("accepts a variant whose currency resolves through an in-payload parent", () => {
    expect(validateCatalogPayload({
      "Chase Marriott premium co-brand family": { abstract: true, currency: "MARRIOTT_BONVOY", "catch-all": 2 },
      "The Ritz-Carlton Credit Card": { variantOf: "Chase Marriott premium co-brand family", annualFee: 450 },
    })).toBe(true);
  });

  it("resolves variant parents by a unique catalog alias", () => {
    expect(validateCatalogPayload({
      "Premium Family": { currency: "POINTS", aliases: ["Legacy Premium Family"] },
      "Premium Variant": { variantOf: "Legacy Premium Family" },
    })).toBe(true);
  });

  it("rejects variants whose parent is missing", () => {
    expect(validateCatalogPayload({
      "Orphan Variant": { variantOf: "Missing Family" },
    })).toBe(false);
  });

  it("rejects inheritance cycles that never resolve a currency", () => {
    expect(validateCatalogPayload({
      "Cycle A": { variantOf: "Cycle B" },
      "Cycle B": { variantOf: "Cycle A" },
    })).toBe(false);
  });

  it("still rejects non-variant cards without a currency", () => {
    expect(validateCatalogPayload({
      "Incomplete Card": { "catch-all": 1 },
    })).toBe(false);
  });

  it("does not exempt mobile-wallet reward multipliers from bounds checks", () => {
    expect(validateCatalogPayload({
      "Invalid Wallet Card": { currency: "CASH", mobileWallet: 25 },
    })).toBe(false);
  });
});

describe("merchant OTA payload envelopes", () => {
  it("validates the bundled merchant payload envelope without changing runtime data", () => {
    const bundledEnvelope = getBundledMerchantPayloadEnvelope();
    const generatedAt = new Date(bundledEnvelope.generatedAt);
    expect(Number.isFinite(generatedAt.getTime())).toBe(true);
    const result = validateMerchantOtaEnvelope(bundledEnvelope, {
      now: new Date(generatedAt.getTime() + 60_000),
    });

    expect(result).toMatchObject({
      valid: true,
      schemaVersion: 1,
      merchantVersion: bundledEnvelope.version || bundledEnvelope.merchantVersion,
      count: MERCHANT_DATABASE.length,
      signed: false,
    });
    expect(getMerchantDatabaseFromOtaEnvelope(bundledEnvelope)?.length).toBe(MERCHANT_DATABASE.length);
    expect(MERCHANT_DATABASE.find((merchant) => merchant.id === "starbucks")?.category).toBe("dining");
    expect(extractCategoryByKeywords("Local Pizza Cafe")).toBe("dining");
  });

  it("accepts a versioned merchant payload envelope", () => {
    const envelope = {
      schemaVersion: 1,
      merchantVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T12:00:00.000Z",
      payload: {
        MERCHANT_DATABASE: [
          { id: "test_cafe", name: "Test Cafe", category: "dining", color: "#123ABC" },
        ],
      },
      signature: {
        algorithm: "Ed25519",
        keyId: "merchant-key-2026-05",
        value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
      },
      publicKey: {
        algorithm: "Ed25519",
        keyId: "merchant-key-2026-05",
        value: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789-_",
      },
    };

    expect(validateMerchantOtaEnvelope(envelope, { now: new Date("2026-05-14T12:00:00.000Z") })).toMatchObject({
      valid: true,
      schemaVersion: 1,
      merchantVersion: "2026-05-13.1",
      count: 1,
      signed: true,
    });
  });

  it("rejects malformed merchant payload envelopes fail-closed", () => {
    const base = {
      schemaVersion: 1,
      merchantVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T12:00:00.000Z",
    };

    expect(validateMerchantOtaEnvelope({ ...base, payload: { MERCHANT_DATABASE: [] } }, { now: new Date("2026-05-14T12:00:00.000Z") }).reason).toBe("invalid_merchant_database");
    expect(validateMerchantOtaEnvelope({ ...base, payload: { MERCHANT_DATABASE: [{ id: "bad id", name: "Bad", category: "dining", color: "#123456" }] } }, { now: new Date("2026-05-14T12:00:00.000Z") }).reason).toBe("invalid_merchant_database");
    expect(validateMerchantOtaEnvelope({ ...base, payload: { MERCHANT_DATABASE: [{ id: "ok", name: "Bad", category: "dining", color: "red" }] } }, { now: new Date("2026-05-14T12:00:00.000Z") }).reason).toBe("invalid_merchant_database");
  });
});

describe("OTA rewards catalog sync", () => {
  afterEach(() => {
    storage.clear();
    resetMerchantDatabaseToBundled();
    resetPublicOffersToBundled();
    resetPublicWelcomeBonusesToBundled();
    resetPublicCardIncentivesToBundled();
    resetLoyaltyProgramCatalogToBundled();
    resetCardArtToBundled();
    resetIdleCashRatePolicyForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("removes malformed cached idle-cash JSON without blocking later OTA sections", async () => {
    localStorage.setItem("ota_idle_cash_rate_policy", "{malformed");
    localStorage.setItem("ota_public_offers", JSON.stringify(TEST_PUBLIC_OFFERS_PAYLOAD));

    injectCachedOTA();

    await vi.waitFor(() => {
      expect(getActivePublicOffers().map((offer) => offer.id)).toContain(TEST_PUBLIC_OFFERS_PAYLOAD[0].id);
    });
    expect(localStorage.getItem("ota_idle_cash_rate_policy")).toBeNull();
    expect(getIdleCashRatePolicy()).toBe(BUNDLED_IDLE_CASH_RATE_POLICY);
  });

  it("does not downgrade the bundled rewards catalog with an older remote payload", async () => {
    localStorage.setItem("ota_catalog", JSON.stringify({ "Old Cached Card": { currency: "CASH", "catch-all": 1 } }));
    localStorage.setItem("ota_catalog_version", "2026-04-01");
    localStorage.setItem("ota_catalog_synced_at", "2026-04-01T00:00:00.000Z");
    localStorage.setItem("ota_valuations", JSON.stringify({ CASH: 1 }));
    localStorage.setItem("ota_card_art", JSON.stringify(TEST_CARD_ART_PAYLOAD));

    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-04-26",
            generatedAt: "2026-04-26T00:00:00.000Z",
            reviewedAt: "2026-04-26T00:00:00.000Z",
            REWARDS_CATALOG: {
              "Remote Older Card": { currency: "CASH", "catch-all": 2 },
            },
            VALUATIONS: { CASH: 1 },
          }
        : { MERCHANT_DATABASE: [{ id: "merchant-1", name: "Test Merchant", category: "catch-all", color: "#64748b" }] },
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_catalog")).toBeNull();
    expect(localStorage.getItem("ota_catalog_version")).toBeNull();
    expect(localStorage.getItem("ota_catalog_synced_at")).toBeNull();
    expect(localStorage.getItem("ota_valuations")).toBeNull();
    expect(JSON.parse(localStorage.getItem("ota_card_art"))).toEqual(TEST_CARD_ART_PAYLOAD);
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).toBeNull();
  });

  it("keeps valid signed card art available when an unrelated rewards section fails strict validation", async () => {
    const generatedAt = new Date().toISOString();
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-07-16.1",
            generatedAt,
            reviewedAt: generatedAt,
            REWARDS_CATALOG: {
              "Invalid Unrelated Card": { "catch-all": 2 },
            },
            CARD_ART: TEST_CARD_ART_PAYLOAD,
            signature: {
              algorithm: "Ed25519",
              keyId: "catalog-key-2026-05",
              value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
              signedAt: generatedAt,
            },
            publicKey: {
              algorithm: "Ed25519",
              keyId: "catalog-key-2026-05",
              value: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789-_",
            },
          }
        : null,
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_catalog")).toBeNull();
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).not.toBeNull();
    expect(JSON.parse(localStorage.getItem("ota_card_art"))).toEqual(TEST_CARD_ART_PAYLOAD);
  });

  it("caches app config from the Worker config payload", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("/config")
        ? {
            appConfig: {
              schemaVersion: 1,
              configVersion: "remote-config-2026-06-07.1",
              generatedAt: "2026-06-07T12:00:00.000Z",
              notifications: {
                plaidSyncReady: {
                  enabled: true,
                  title: "Bank Refresh Ready",
                  bodyPlural: "{count} banks can refresh again.",
                  minDelayMinutes: 15,
                },
              },
            },
          }
        : null,
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_app_config_version")).toBe("remote-config-2026-06-07.1");
    expect(JSON.parse(localStorage.getItem("ota_app_config_v1")).notifications.plaidSyncReady).toMatchObject({
      title: "Bank Refresh Ready",
      bodyPlural: "{count} banks can refresh again.",
      minDelayMinutes: 15,
    });
  });

  it("keeps an existing newer cached catalog when the remote endpoint rolls back", async () => {
    const cachedCatalog = { "Newer Cached Card": { currency: "CASH", "catch-all": 3 } };
    const cachedReviewedAt = getTimestampAfterBuiltInRewardsCatalog();
    localStorage.setItem("ota_catalog", JSON.stringify(cachedCatalog));
    localStorage.setItem("ota_catalog_version", "future-cache-test");
    localStorage.setItem("ota_catalog_reviewed_at", cachedReviewedAt);
    localStorage.setItem("ota_catalog_synced_at", cachedReviewedAt);
    localStorage.setItem("ota_rewards_package_v1", JSON.stringify({
      schemaVersion: 1,
      catalog: cachedCatalog,
      evidenceReceipt: getActiveRewardsEvidenceReceipt(),
      valuations: null,
      valuationsMetadata: null,
      reviewedAt: cachedReviewedAt,
      version: "future-cache-test",
    }));

    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-04-26",
            generatedAt: "2026-04-26T00:00:00.000Z",
            reviewedAt: "2026-04-26T00:00:00.000Z",
            REWARDS_CATALOG: {
              "Remote Older Card": { currency: "CASH", "catch-all": 2 },
            },
          }
        : { MERCHANT_DATABASE: [{ id: "merchant-1", name: "Test Merchant", category: "catch-all", color: "#64748b" }] },
    })));

    await syncOTAData();

    expect(JSON.parse(localStorage.getItem("ota_catalog"))).toEqual(cachedCatalog);
    expect(localStorage.getItem("ota_catalog_version")).toBe("future-cache-test");
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).toBeNull();
  });

  it("accepts future catalog payloads with scoped bonus rules and structured caps", async () => {
    const generatedAt = new Date().toISOString();
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-07-15.2",
            generatedAt,
            reviewedAt: generatedAt,
            REWARDS_CATALOG: {
              "Future Scoped Card": {
                currency: "CASH",
                "catch-all": 1,
                caps: { flight: { amount: 500_000, period: "year" } },
                bonusRules: [
                  { merchantBrands: ["delta", "amex travel"], categories: ["travel"], multiplier: 5, capKey: "flight" },
                ],
              },
            },
            REWARDS_EVIDENCE: structuredClone(getActiveRewardsEvidenceReceipt()),
          }
        : { MERCHANT_DATABASE: [{ id: "merchant-1", name: "Test Merchant", category: "catch-all", color: "#64748b" }] },
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_catalog_version")).toBe("2026-07-15.2");
    expect(JSON.parse(localStorage.getItem("ota_catalog"))["Future Scoped Card"].caps.flight).toEqual({
      amount: 500_000,
      period: "year",
    });
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).toBeNull();
  });

  it("caches public offers, welcome bonuses, card incentives, loyalty programs, and the idle-cash rate policy when the catalog envelope is valid", async () => {
    const generatedAt = new Date().toISOString();
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-05-27.1",
            generatedAt,
            reviewedAt: generatedAt,
            PUBLIC_OFFERS: TEST_PUBLIC_OFFERS_PAYLOAD,
            PUBLIC_WELCOME_BONUSES: TEST_PUBLIC_WELCOME_BONUSES_PAYLOAD,
            CARD_ART: TEST_CARD_ART_PAYLOAD,
            PUBLIC_CARD_INCENTIVES: TEST_PUBLIC_CARD_INCENTIVES_PAYLOAD,
            LOYALTY_PROGRAMS: TEST_LOYALTY_PROGRAMS_PAYLOAD,
            IDLE_CASH_RATE_POLICY: TEST_IDLE_CASH_RATE_POLICY,
            signature: {
              algorithm: "Ed25519",
              keyId: "catalog-key-2026-05",
              value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
              signedAt: generatedAt,
            },
            publicKey: {
              algorithm: "Ed25519",
              keyId: "catalog-key-2026-05",
              value: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789-_",
            },
          }
        : null,
    })));

    await syncOTAData();

    expect(JSON.parse(localStorage.getItem("ota_public_offers"))).toEqual(TEST_PUBLIC_OFFERS_PAYLOAD);
    expect(JSON.parse(localStorage.getItem("ota_public_welcome_bonuses"))).toEqual(TEST_PUBLIC_WELCOME_BONUSES_PAYLOAD);
    expect(JSON.parse(localStorage.getItem("ota_public_card_incentives"))).toEqual(TEST_PUBLIC_CARD_INCENTIVES_PAYLOAD);
    expect(JSON.parse(localStorage.getItem("ota_loyalty_programs"))).toEqual(TEST_LOYALTY_PROGRAMS_PAYLOAD);
    expect(JSON.parse(localStorage.getItem("ota_idle_cash_rate_policy"))).toEqual(TEST_IDLE_CASH_RATE_POLICY);
    expect(getIdleCashRatePolicy()).toMatchObject({
      lastUpdated: "2026-07-22",
      benchmarkRates: [{ apy: 3.5, asOf: "2026-07-22" }],
    });
  });

  it("rejects an invalid idle-cash rate policy without caching or applying it", async () => {
    const generatedAt = new Date().toISOString();
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-07-22.1",
            generatedAt,
            reviewedAt: generatedAt,
            IDLE_CASH_RATE_POLICY: {
              ...TEST_IDLE_CASH_RATE_POLICY,
              benchmarkRates: [{
                ...TEST_IDLE_CASH_RATE_POLICY.benchmarkRates[0],
                termsUrl: "",
              }],
            },
            signature: {
              algorithm: "Ed25519",
              keyId: "catalog-key-2026-05",
              value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
              signedAt: generatedAt,
            },
          }
        : null,
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_idle_cash_rate_policy")).toBeNull();
    expect(getIdleCashRatePolicy()).toBe(BUNDLED_IDLE_CASH_RATE_POLICY);
  });

  it("does not cache public offers or welcome bonuses when catalog signature metadata is invalid", async () => {
    const generatedAt = new Date().toISOString();
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-05-27.1",
            generatedAt,
            reviewedAt: generatedAt,
            PUBLIC_OFFERS: TEST_PUBLIC_OFFERS_PAYLOAD,
            PUBLIC_WELCOME_BONUSES: TEST_PUBLIC_WELCOME_BONUSES_PAYLOAD,
            signature: {
              algorithm: "rsa",
              keyId: "catalog-key-2026-05",
              value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
              signedAt: generatedAt,
            },
          }
        : null,
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_public_offers")).toBeNull();
    expect(localStorage.getItem("ota_public_welcome_bonuses")).toBeNull();
    expect(localStorage.getItem("ota_card_art")).toBeNull();
  });

  it("does not cache public offers or welcome bonuses when the catalog envelope is stale", async () => {
    const staleGeneratedAt = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 2,
            version: "2026-05-27.1",
            generatedAt: staleGeneratedAt,
            reviewedAt: staleGeneratedAt,
            PUBLIC_OFFERS: TEST_PUBLIC_OFFERS_PAYLOAD,
            PUBLIC_WELCOME_BONUSES: TEST_PUBLIC_WELCOME_BONUSES_PAYLOAD,
            CARD_ART: TEST_CARD_ART_PAYLOAD,
          }
        : null,
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_public_offers")).toBeNull();
    expect(localStorage.getItem("ota_public_welcome_bonuses")).toBeNull();
    expect(localStorage.getItem("ota_card_art")).toBeNull();
  });

  it("rejects newer rewards catalog payloads with an unsupported schema version", async () => {
    const newerReviewedAt = getTimestampAfterBuiltInRewardsCatalog();
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            schemaVersion: 99,
            version: "future-schema-test",
            reviewedAt: newerReviewedAt,
            REWARDS_CATALOG: {
              "Unsupported Schema Card": { currency: "CASH", "catch-all": 2 },
            },
          }
        : { MERCHANT_DATABASE: [{ id: "merchant-1", name: "Test Merchant", category: "catch-all", color: "#64748b" }] },
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_catalog")).toBeNull();
    expect(localStorage.getItem("ota_catalog_version")).toBeNull();
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).not.toBeNull();
  });

  it("caches versioned merchant envelopes through the existing merchant OTA path", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? null
        : {
            schemaVersion: 1,
            merchantVersion: "2026-05-13.1",
            generatedAt: "2026-05-13T12:00:00.000Z",
            payload: {
              MERCHANT_DATABASE: [
                { id: "test_cafe", name: "Test Cafe", category: "dining", color: "#123ABC" },
              ],
            },
          },
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_merchants_version")).toBe("2026-05-13.1");
    expect(JSON.parse(localStorage.getItem("ota_merchants"))).toEqual([
      { id: "test_cafe", name: "Test Cafe", category: "dining", color: "#123ABC" },
    ]);
  });

  it("rejects malformed merchant envelopes without replacing bundled data", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? null
        : {
            schemaVersion: 1,
            merchantVersion: "2026-05-13.1",
            generatedAt: "2026-05-13T12:00:00.000Z",
            payload: {
              MERCHANT_DATABASE: [
                { id: "bad merchant", name: "Bad Merchant", category: "dining", color: "#123ABC" },
              ],
            },
          },
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_merchants")).toBeNull();
    expect(MERCHANT_DATABASE.find((merchant) => merchant.id === "starbucks")?.category).toBe("dining");
  });
});
