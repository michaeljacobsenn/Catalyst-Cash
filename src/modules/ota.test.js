import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  getMerchantDatabaseFromOtaEnvelope,
  injectCachedOTA,
  syncOTAData,
  validateCatalogPayload,
  validateMerchantOtaEnvelope,
  validateSignedOtaCatalogEnvelope,
} from "./ota.js";
import {
  extractCategoryByKeywords,
  getBundledMerchantPayloadEnvelope,
  MERCHANT_DATABASE,
  resetMerchantDatabaseToBundled,
} from "./merchantDatabase.js";
import {
  getActivePublicOffers,
  resetPublicOffersToBundled,
} from "./publicOffersCatalog.js";
import {
  getActivePublicWelcomeBonuses,
  resetPublicWelcomeBonusesToBundled,
} from "./publicWelcomeBonusCatalog.js";
import {
  getActivePublicCardIncentives,
  resetPublicCardIncentivesToBundled,
} from "./publicCardIncentiveCatalog.js";
import {
  getActiveLoyaltyProgramCatalog,
  resetLoyaltyProgramCatalogToBundled,
} from "./loyaltyProgramCatalog.js";
import {
  getActiveCardArtManifest,
  resetCardArtToBundled,
} from "./cardArt/index.js";
import {
  BUNDLED_IDLE_CASH_RATE_POLICY,
  getIdleCashRatePolicy,
  resetIdleCashRatePolicyForTests,
} from "./idleCashRatePolicy.js";
import {
  signCatalogEnvelope,
} from "../../shared/catalogEnvelopeSignature.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../shared/catalogSigningKeys.js";

const storage = new Map();
const TEST_SUBTLE = webcrypto.subtle;
const LEGACY_CATALOG_CACHE_KEYS = [
  "ota_brand_asset_registry",
  "ota_cancellation_links",
  "ota_card_art",
  "ota_catalog",
  "ota_catalog_reviewed_at",
  "ota_catalog_synced_at",
  "ota_catalog_version",
  "ota_idle_cash_rate_policy",
  "ota_issuer_card_picker",
  "ota_loyalty_programs",
  "ota_merchant_identity_rules",
  "ota_merchants",
  "ota_merchants_synced_at",
  "ota_merchants_version",
  "ota_negotiation_templates",
  "ota_public_card_incentives",
  "ota_public_offers",
  "ota_public_welcome_bonuses",
  "ota_rewards_evidence",
  "ota_rewards_package_v1",
  "ota_rotating_categories",
  "ota_valuations",
  "ota_valuations_metadata",
];

let testPrivateKeyPkcs8;
let testPinnedKeys;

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
    verifiedAt: "2026-07-27",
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
    verifiedAt: "2026-07-27",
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
  {
    id: "test-program",
    name: "Test Program",
    type: "other",
    currency: "TEST_POINTS",
    defaultCentsPerPoint: 1.2,
  },
];
const TEST_IDLE_CASH_RATE_POLICY = {
  ...BUNDLED_IDLE_CASH_RATE_POLICY,
  lastUpdated: "2026-07-27",
  benchmarkRates: [{
    ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0],
    apy: 3.5,
    asOf: "2026-07-27",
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
    sourcedAt: "2026-07-27",
  },
};
const TEST_MERCHANT_PAYLOAD = [
  {
    id: "test_cafe",
    name: "Test Cafe",
    category: "dining",
    color: "#123ABC",
  },
];

beforeAll(async () => {
  const keyPair = await TEST_SUBTLE.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  testPrivateKeyPkcs8 = Buffer.from(
    await TEST_SUBTLE.exportKey("pkcs8", keyPair.privateKey),
  ).toString("base64url");
  testPinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(
      await TEST_SUBTLE.exportKey("spki", keyPair.publicKey),
    ).toString("base64url"),
  };
});

function createUnsignedEnvelope(sections = {}, options = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  return {
    schemaVersion: options.schemaVersion ?? 2,
    version: options.version || "2026-07-27.test",
    generatedAt,
    reviewedAt: options.reviewedAt || generatedAt,
    ...structuredClone(sections),
  };
}

async function signTestEnvelope(envelope = createUnsignedEnvelope()) {
  return signCatalogEnvelope(envelope, {
    privateKeyPkcs8: testPrivateKeyPkcs8,
    keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
    subtle: TEST_SUBTLE,
  });
}

function verificationOptions(overrides = {}) {
  return {
    pinnedKeys: testPinnedKeys,
    subtle: TEST_SUBTLE,
    ...overrides,
  };
}

function structuralCandidate(overrides = {}) {
  const generatedAt = new Date().toISOString();
  return {
    schemaVersion: 2,
    version: "2026-07-27.test",
    generatedAt,
    reviewedAt: generatedAt,
    CARD_ART: TEST_CARD_ART_PAYLOAD,
    signature: {
      algorithm: "ECDSA-P256-SHA256",
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      value: "A".repeat(86),
    },
    ...overrides,
  };
}

function response(value, ok = true) {
  return {
    ok,
    json: async () => structuredClone(value),
  };
}

async function syncWithResponses({
  primaryCatalog = null,
  fallbackCatalog = null,
  config = null,
} = {}) {
  const fetchMock = vi.fn(async (url) => {
    const text = String(url);
    if (text.endsWith("/config")) return response(config);
    if (text === "https://catalystcash.app/data/catalog.json") {
      return fallbackCatalog == null ? response(null, false) : response(fallbackCatalog);
    }
    if (text.endsWith("/data/catalog.json")) {
      return primaryCatalog == null ? response(null, false) : response(primaryCatalog);
    }
    return response(null, false);
  });
  vi.stubGlobal("fetch", fetchMock);
  await syncOTAData(verificationOptions());
  return fetchMock;
}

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

describe("signed OTA catalog envelope validation", () => {
  it("cryptographically verifies a pinned P-256 envelope without applying it", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    const result = await validateSignedOtaCatalogEnvelope(
      envelope,
      verificationOptions({ now: new Date(envelope.generatedAt) }),
    );

    expect(result).toMatchObject({
      valid: true,
      schemaVersion: 2,
      catalogVersion: "2026-07-27.test",
      signed: true,
      signatureVerified: true,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
    });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });

  it("rejects unsigned, HMAC, Ed25519, extra-metadata, and unknown-key signatures", async () => {
    const unsigned = createUnsignedEnvelope({ CARD_ART: TEST_CARD_ART_PAYLOAD });
    expect((await validateSignedOtaCatalogEnvelope(unsigned)).reason)
      .toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "HMAC-SHA256",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        value: "A".repeat(86),
      },
    })).reason).toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "Ed25519",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        value: "A".repeat(86),
      },
    })).reason).toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        value: "A".repeat(86),
        signedAt: unsigned.generatedAt,
      },
    })).reason).toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        keyId: "attacker-key",
        value: "A".repeat(86),
      },
    })).reason).toBe("signature_required_or_invalid");
  });

  it("rejects self-declared public keys before cryptographic verification", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    envelope.publicKey = testPinnedKeys[ACTIVE_CATALOG_SIGNING_KEY_ID];

    expect((await validateSignedOtaCatalogEnvelope(
      envelope,
      verificationOptions(),
    )).reason).toBe("self_declared_public_key_forbidden");
  });

  it("rejects a valid signature when the active key is not pinned", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));

    expect((await validateSignedOtaCatalogEnvelope(envelope, {
      pinnedKeys: {},
      subtle: TEST_SUBTLE,
    })).reason).toBe("signature_key_unpinned");
  });

  it("rejects a one-byte payload mutation after signing", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    envelope.CARD_ART["Test Card"].accent = "#654321";

    expect((await validateSignedOtaCatalogEnvelope(
      envelope,
      verificationOptions(),
    )).reason).toBe("signature_verification_failed");
  });

  it("rejects invalid, stale, and far-future generated timestamps", async () => {
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ generatedAt: "not-a-date" }),
    )).reason).toBe("invalid_generated_at");

    const stale = await signTestEnvelope(createUnsignedEnvelope(
      { CARD_ART: TEST_CARD_ART_PAYLOAD },
      { generatedAt: "2026-01-01T00:00:00.000Z" },
    ));
    expect((await validateSignedOtaCatalogEnvelope(
      stale,
      verificationOptions({ now: new Date("2026-07-27T00:00:00.000Z") }),
    )).reason).toBe("generated_at_stale");

    const future = await signTestEnvelope(createUnsignedEnvelope(
      { CARD_ART: TEST_CARD_ART_PAYLOAD },
      { generatedAt: "2026-07-27T01:00:00.000Z" },
    ));
    expect((await validateSignedOtaCatalogEnvelope(
      future,
      verificationOptions({ now: new Date("2026-07-27T00:00:00.000Z") }),
    )).reason).toBe("generated_at_in_future");
  });

  it("rejects malformed schema, version, payload, and known-section shapes", async () => {
    expect((await validateSignedOtaCatalogEnvelope(null)).reason)
      .toBe("envelope_not_object");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ schemaVersion: "2" }),
    )).reason).toBe("unsupported_schema_version");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ catalogVersion: "../bad" }),
    )).reason).toBe("invalid_catalog_version");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, payload: [] }),
    )).reason).toBe("payload_not_object");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, payload: {} }),
    )).reason).toBe("payload_empty");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, payload: { REWARDS_CATALOG: [] } }),
    )).reason).toBe("catalog_payload_not_object");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, PUBLIC_WELCOME_BONUSES: {} }),
    )).reason).toBe("public_welcome_bonuses_payload_not_array");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, RECORD_CURRENTNESS: [] }),
    )).reason).toBe("record_currentness_payload_not_object");
  });

  it("fails closed when WebCrypto verification is unavailable", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    expect((await validateSignedOtaCatalogEnvelope(envelope, {
      pinnedKeys: testPinnedKeys,
      subtle: {},
    })).reason).toBe("signature_verifier_unavailable");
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
      "Chase Marriott premium co-brand family": {
        abstract: true,
        currency: "MARRIOTT_BONVOY",
        "catch-all": 2,
      },
      "The Ritz-Carlton Credit Card": {
        variantOf: "Chase Marriott premium co-brand family",
        annualFee: 450,
      },
    })).toBe(true);
  });

  it("resolves variant parents by a unique catalog alias", () => {
    expect(validateCatalogPayload({
      "Premium Family": {
        currency: "POINTS",
        aliases: ["Legacy Premium Family"],
      },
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

describe("standalone merchant OTA payloads", () => {
  it("keeps bundled merchant extraction available as a read-only helper", () => {
    const bundledEnvelope = getBundledMerchantPayloadEnvelope();
    expect(getMerchantDatabaseFromOtaEnvelope(bundledEnvelope)?.length)
      .toBe(MERCHANT_DATABASE.length);
    expect(MERCHANT_DATABASE.find((merchant) => merchant.id === "starbucks")?.category)
      .toBe("dining");
    expect(extractCategoryByKeywords("Local Pizza Cafe")).toBe("dining");
  });

  it("extracts nested merchant arrays without granting trust", () => {
    const envelope = { payload: { MERCHANT_DATABASE: TEST_MERCHANT_PAYLOAD } };
    expect(getMerchantDatabaseFromOtaEnvelope(envelope)).toEqual(TEST_MERCHANT_PAYLOAD);
  });

  it("rejects bundled, unsigned, and versioned standalone merchant envelopes", async () => {
    expect(await validateMerchantOtaEnvelope(getBundledMerchantPayloadEnvelope()))
      .toEqual({ valid: false, reason: "standalone_merchant_catalog_disabled" });
    expect(await validateMerchantOtaEnvelope(TEST_MERCHANT_PAYLOAD))
      .toEqual({ valid: false, reason: "standalone_merchant_catalog_disabled" });
    expect(await validateMerchantOtaEnvelope({
      schemaVersion: 1,
      merchantVersion: "2026-07-27.test",
      payload: { MERCHANT_DATABASE: TEST_MERCHANT_PAYLOAD },
    })).toEqual({ valid: false, reason: "standalone_merchant_catalog_disabled" });
  });
});

describe("OTA catalog synchronization", () => {
  it("purges poisoned legacy section caches without mutating bundled guidance", async () => {
    for (const key of LEGACY_CATALOG_CACHE_KEYS) {
      localStorage.setItem(key, key === "ota_idle_cash_rate_policy"
        ? JSON.stringify(TEST_IDLE_CASH_RATE_POLICY)
        : JSON.stringify(TEST_PUBLIC_OFFERS_PAYLOAD));
    }

    expect(await injectCachedOTA(verificationOptions())).toBe(false);

    for (const key of LEGACY_CATALOG_CACHE_KEYS) {
      expect(localStorage.getItem(key)).toBeNull();
    }
    expect(getActivePublicOffers().some((offer) => offer.id === TEST_PUBLIC_OFFERS_PAYLOAD[0].id))
      .toBe(false);
    expect(getIdleCashRatePolicy()).toBe(BUNDLED_IDLE_CASH_RATE_POLICY);
  });

  it("applies and atomically caches a valid signed nonmonetary section", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));

    await syncWithResponses({ primaryCatalog: envelope });

    expect(JSON.parse(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)))
      .toEqual(envelope);
    expect(getActiveCardArtManifest()["Test Card"]).toMatchObject({
      path: TEST_CARD_ART_PAYLOAD["Test Card"].path,
      source: TEST_CARD_ART_PAYLOAD["Test Card"].source,
    });
    for (const key of LEGACY_CATALOG_CACHE_KEYS) {
      expect(localStorage.getItem(key)).toBeNull();
    }
  });

  it("re-verifies the atomic cached envelope before applying it", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    localStorage.setItem(
      OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
      JSON.stringify(envelope),
    );

    expect(await injectCachedOTA(verificationOptions())).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.path)
      .toBe(TEST_CARD_ART_PAYLOAD["Test Card"].path);
  });

  it("purges a one-byte-tampered cached envelope without applying it", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    envelope.CARD_ART["Test Card"].accent = "#654321";
    localStorage.setItem(
      OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
      JSON.stringify(envelope),
    );

    expect(await injectCachedOTA(verificationOptions())).toBe(false);
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });

  it("withholds every decision-sensitive section even after transport verification", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      PUBLIC_OFFERS: TEST_PUBLIC_OFFERS_PAYLOAD,
      PUBLIC_WELCOME_BONUSES: TEST_PUBLIC_WELCOME_BONUSES_PAYLOAD,
      PUBLIC_CARD_INCENTIVES: TEST_PUBLIC_CARD_INCENTIVES_PAYLOAD,
      LOYALTY_PROGRAMS: TEST_LOYALTY_PROGRAMS_PAYLOAD,
      IDLE_CASH_RATE_POLICY: TEST_IDLE_CASH_RATE_POLICY,
      MERCHANT_DATABASE: TEST_MERCHANT_PAYLOAD,
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));

    await syncWithResponses({ primaryCatalog: envelope });

    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).not.toBeNull();
    expect(getActivePublicOffers().some((offer) => offer.id === TEST_PUBLIC_OFFERS_PAYLOAD[0].id))
      .toBe(false);
    expect(getActivePublicWelcomeBonuses().some(
      (bonus) => bonus.id === TEST_PUBLIC_WELCOME_BONUSES_PAYLOAD[0].id,
    )).toBe(false);
    expect(getActivePublicCardIncentives().some(
      (incentive) => incentive.id === TEST_PUBLIC_CARD_INCENTIVES_PAYLOAD[0].id,
    )).toBe(false);
    expect(getActiveLoyaltyProgramCatalog().some(
      (program) => program.id === TEST_LOYALTY_PROGRAMS_PAYLOAD[0].id,
    )).toBe(false);
    expect(getIdleCashRatePolicy()).toBe(BUNDLED_IDLE_CASH_RATE_POLICY);
    expect(MERCHANT_DATABASE.some((merchant) => merchant.id === TEST_MERCHANT_PAYLOAD[0].id))
      .toBe(false);
    expect(getActiveCardArtManifest()["Test Card"]).toBeDefined();
  });

  it("rejects a tampered network envelope before caching or applying it", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    envelope.CARD_ART["Test Card"].accent = "#654321";

    await syncWithResponses({ primaryCatalog: envelope });

    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).not.toBeNull();
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });

  it("rejects unsigned and HMAC catalog responses", async () => {
    const unsigned = createUnsignedEnvelope({ CARD_ART: TEST_CARD_ART_PAYLOAD });
    await syncWithResponses({ primaryCatalog: unsigned });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();

    storage.clear();
    await syncWithResponses({
      primaryCatalog: {
        ...unsigned,
        signature: {
          algorithm: "HMAC-SHA256",
          keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
          value: "A".repeat(86),
        },
      },
    });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
  });

  it("requires the same signature verification on the fallback endpoint", async () => {
    const signedFallback = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    await syncWithResponses({ fallbackCatalog: signedFallback });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).not.toBeNull();

    storage.clear();
    resetCardArtToBundled();
    await syncWithResponses({
      fallbackCatalog: createUnsignedEnvelope({ CARD_ART: TEST_CARD_ART_PAYLOAD }),
    });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });

  it("rejects stale and unsupported-schema signed responses", async () => {
    const stale = await signTestEnvelope(createUnsignedEnvelope(
      { CARD_ART: TEST_CARD_ART_PAYLOAD },
      { generatedAt: "2026-01-01T00:00:00.000Z" },
    ));
    await syncWithResponses({ primaryCatalog: stale });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();

    storage.clear();
    const unsupported = await signTestEnvelope(createUnsignedEnvelope(
      { CARD_ART: TEST_CARD_ART_PAYLOAD },
      { schemaVersion: 99 },
    ));
    await syncWithResponses({ primaryCatalog: unsupported });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
  });

  it("rejects an invalid idle-cash policy before atomic caching", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      IDLE_CASH_RATE_POLICY: {
        ...TEST_IDLE_CASH_RATE_POLICY,
        benchmarkRates: [{
          ...TEST_IDLE_CASH_RATE_POLICY.benchmarkRates[0],
          termsUrl: "",
        }],
      },
    }));

    await syncWithResponses({ primaryCatalog: envelope });

    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(getIdleCashRatePolicy()).toBe(BUNDLED_IDLE_CASH_RATE_POLICY);
  });

  it("retains a previously verified atomic cache through a network failure", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    localStorage.setItem(
      OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
      JSON.stringify(envelope),
    );
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network unavailable");
    }));

    await syncOTAData(verificationOptions());

    expect(JSON.parse(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)))
      .toEqual(envelope);
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).not.toBeNull();
  });

  it("caches independently validated noncatalog app configuration", async () => {
    await syncWithResponses({
      config: {
        appConfig: {
          schemaVersion: 1,
          configVersion: "remote-config-2026-07-27.1",
          generatedAt: "2026-07-27T12:00:00.000Z",
          notifications: {
            plaidSyncReady: {
              enabled: true,
              title: "Bank Refresh Ready",
              bodyPlural: "{count} banks can refresh again.",
              minDelayMinutes: 15,
            },
          },
        },
      },
    });

    expect(localStorage.getItem("ota_app_config_version"))
      .toBe("remote-config-2026-07-27.1");
    expect(JSON.parse(localStorage.getItem("ota_app_config_v1"))
      .notifications.plaidSyncReady).toMatchObject({
        title: "Bank Refresh Ready",
        bodyPlural: "{count} banks can refresh again.",
        minDelayMinutes: 15,
      });
  });

  it("does not request or consume a standalone merchant endpoint", async () => {
    const fetchMock = await syncWithResponses();
    expect(fetchMock.mock.calls.map(([url]) => String(url)).some(
      (url) => url.includes("merchants.json"),
    )).toBe(false);
    expect(MERCHANT_DATABASE.some((merchant) => merchant.id === TEST_MERCHANT_PAYLOAD[0].id))
      .toBe(false);
  });

  it("permits unknown signed future sections without bypassing known-section schemas", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
      FUTURE_DATA_SECTION: { schemaVersion: 1 },
    }));
    expect(await validateSignedOtaCatalogEnvelope(
      envelope,
      verificationOptions(),
    )).toMatchObject({ valid: true, signatureVerified: true });

    const malformed = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
      ISSUER_CARD_PICKER: [],
    }));
    expect((await validateSignedOtaCatalogEnvelope(
      malformed,
      verificationOptions(),
    )).reason).toBe("issuer_card_picker_payload_not_object");
  });
});
