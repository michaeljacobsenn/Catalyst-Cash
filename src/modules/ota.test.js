import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  injectCachedOTA,
  syncOTAData,
  validateSignedOtaCatalogEnvelope,
} from "./ota.js";
import { __resetSessionFloorForTests } from "./ota/acceptedReleaseFloor.js";
import { __resetAppliedReleaseDigestForTests } from "./ota.js";
import {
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
  isIdleCashRatePolicyDecisionReady,
  resetIdleCashRatePolicyForTests,
} from "./idleCashRatePolicy.js";
import {
  getActiveCancellationLinks,
  resetCancellationLinksToBundled,
} from "./tabs/renewals/helpers.ts";
import {
  getActiveNegotiableMerchants,
  resetNegotiationTemplatesToBundled,
} from "./negotiation.js";
import {
  signCatalogEnvelope,
} from "../../shared/catalogEnvelopeSignature.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../shared/catalogSigningKeys.js";
import {
  DECISION_SECTION_SURFACES,
  hashCatalogValue,
} from "../../shared/recordCurrentness.js";
import {
  DECISION_RUNTIME_PAYLOAD_KEYS,
  grantDecisionSectionRuntimeAuthorization,
  isDecisionSectionRuntimeAuthorized,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "../../shared/recordCurrentnessRuntime.js";
import {
  clearScheduledDecisionStateRevocationForTests,
} from "./ota/decisionStateRevocation.js";
import {
  FINANCIAL_POLICY_CATALOG,
  resetFinancialPolicyCatalog,
  resolveFinancialPolicy,
} from "../../shared/financialPolicy.js";
import {
  FINANCIAL_SAFETY_RESOURCE_COPY,
  FINANCIAL_SAFETY_SUPPORT_RESOURCES,
  resetFinancialSafetySupportResources,
} from "../../shared/financialSafetySupportResources.js";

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
const TEST_CANCELLATION_LINKS = {
  "test provider": "https://example.com/test-provider/account",
};
const TEST_NEGOTIATION_TEMPLATES = [{
  merchant: "Test Provider",
  aliases: ["Test Provider"],
  type: "Subscription",
  tactic: "Review the current account options before making a change.",
}];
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

async function buildRecordCurrentness(sectionPayloads) {
  const generatedAt = new Date();
  const allPayloads = Object.fromEntries(
    Object.keys(DECISION_SECTION_SURFACES).map((payloadKey) => [
      payloadKey,
      Object.hasOwn(sectionPayloads, payloadKey)
        ? sectionPayloads[payloadKey]
        : { placeholder: payloadKey },
    ]),
  );
  const sections = [];
  for (const payloadKey of Object.keys(DECISION_SECTION_SURFACES).sort()) {
    const surfaceStates = DECISION_SECTION_SURFACES[payloadKey].map((descriptor, index) => {
      const external = descriptor.maintenanceClass === "EXTERNAL_RECORD";
      return {
        surfaceId: descriptor.surfaceId,
        maintenanceClass: descriptor.maintenanceClass,
        current: true,
        verifiedRecords: external ? 1 : 0,
        recordDenominator: external ? 1 : 0,
        evidenceHash: (index % 2 === 0 ? "a" : "b").repeat(64),
      };
    });
    const recordDenominator = surfaceStates.reduce(
      (sum, state) => sum + state.recordDenominator,
      0,
    );
    const receiptBackedRecordCount = surfaceStates.reduce(
      (sum, state) => sum + state.verifiedRecords,
      0,
    );
    const payloadPresent = Object.hasOwn(sectionPayloads, payloadKey);
    sections.push({
      payloadKey,
      payloadPresent,
      payloadValueHash: payloadPresent
        ? await hashCatalogValue(allPayloads[payloadKey], TEST_SUBTLE)
        : null,
      surfaceStates,
      recordDenominator,
      receiptBackedRecordCount,
      withheldRecordCount: recordDenominator - receiptBackedRecordCount,
      current: payloadPresent,
    });
  }
  return {
    schemaVersion: 1,
    type: "catalog-record-currentness",
    recordMetricVersion: "catalog-external-records-v2",
    releaseId: "ota-record-currentness-test",
    appSnapshotCommit: "d".repeat(40),
    generatedAt: generatedAt.toISOString(),
    expiresAt: new Date(generatedAt.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    recordContractHash: "a".repeat(64),
    evidenceRowsHash: "b".repeat(64),
    nonExternalMaintenanceContractHash: "c".repeat(64),
    sections,
  };
}

function response(value, ok = true) {
  // The fetch path reads the body as text so it can be size-bounded before it
  // is parsed, so the stub models a real Response rather than only json().
  return {
    ok,
    json: async () => structuredClone(value),
    text: async () => JSON.stringify(value),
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
  clearScheduledDecisionStateRevocationForTests();
  // The accepted-release floor is module state like every other reset below.
  // Without this, a test that winds the clock back is measured against a
  // release an earlier test accepted, and refused as a rollback.
  __resetSessionFloorForTests();
  __resetAppliedReleaseDigestForTests();
  revokeAllDecisionSectionRuntimeAuthorizations();
  storage.clear();
  resetMerchantDatabaseToBundled();
  resetPublicOffersToBundled();
  resetPublicWelcomeBonusesToBundled();
  resetPublicCardIncentivesToBundled();
  resetLoyaltyProgramCatalogToBundled();
  resetCardArtToBundled();
  resetIdleCashRatePolicyForTests();
  resetCancellationLinksToBundled();
  resetNegotiationTemplatesToBundled();
  resetFinancialPolicyCatalog();
  resetFinancialSafetySupportResources();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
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
      CANCELLATION_LINKS: TEST_CANCELLATION_LINKS,
      NEGOTIATION_TEMPLATES: TEST_NEGOTIATION_TEMPLATES,
      FINANCIAL_POLICY_CATALOG,
      FINANCIAL_SAFETY_SUPPORT_RESOURCES,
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
    expect(getActiveCancellationLinks()).toEqual({});
    expect(getActiveNegotiableMerchants()).not.toEqual(expect.arrayContaining(TEST_NEGOTIATION_TEMPLATES));
    expect(resolveFinancialPolicy({ currencyCode: "USD", stateCode: "NY", taxYear: 2026 }))
      .toMatchObject({ status: "evidence_debt", policy: null });
    expect(FINANCIAL_SAFETY_RESOURCE_COPY.US.crisisImmediate)
      .not.toContain(FINANCIAL_SAFETY_SUPPORT_RESOURCES.US.crisis988.callOrText);
    expect(FINANCIAL_SAFETY_RESOURCE_COPY.US.crisisImmediate)
      .toContain("local emergency or crisis services");
    expect(MERCHANT_DATABASE.some((merchant) => merchant.id === TEST_MERCHANT_PAYLOAD[0].id))
      .toBe(false);
    expect(getActiveCardArtManifest()["Test Card"]).toBeDefined();
  });

  it("applies a decision-sensitive section only with fresh exact record authorization", async () => {
    const sections = {
      PUBLIC_OFFERS: TEST_PUBLIC_OFFERS_PAYLOAD,
      IDLE_CASH_RATE_POLICY: TEST_IDLE_CASH_RATE_POLICY,
      FINANCIAL_POLICY_CATALOG,
      FINANCIAL_SAFETY_SUPPORT_RESOURCES,
      CANCELLATION_LINKS: TEST_CANCELLATION_LINKS,
      NEGOTIATION_TEMPLATES: TEST_NEGOTIATION_TEMPLATES,
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    };
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      ...sections,
      RECORD_CURRENTNESS: await buildRecordCurrentness(sections),
    }));

    await syncWithResponses({ primaryCatalog: envelope });

    expect(getActivePublicOffers().some((offer) =>
      offer.id === TEST_PUBLIC_OFFERS_PAYLOAD[0].id)).toBe(true);
    expect(getIdleCashRatePolicy()).toMatchObject({ benchmarkRates: [{ apy: 3.5 }] });
    expect(isIdleCashRatePolicyDecisionReady()).toBe(true);
    expect(resolveFinancialPolicy({ currencyCode: "USD", stateCode: "NY", taxYear: 2026 }))
      .toMatchObject({ status: "verified", verifiedAt: "2026-07-25" });
    expect(FINANCIAL_SAFETY_RESOURCE_COPY.US.crisisImmediate)
      .toContain(FINANCIAL_SAFETY_SUPPORT_RESOURCES.US.crisis988.callOrText);
    expect(getActiveCancellationLinks()).toEqual(TEST_CANCELLATION_LINKS);
    expect(getActiveNegotiableMerchants()).toEqual(TEST_NEGOTIATION_TEMPLATES);
    expect(getActiveCardArtManifest()["Test Card"]).toBeDefined();
    expect([
      "CANCELLATION_LINKS",
      "FINANCIAL_POLICY_CATALOG",
      "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
      "IDLE_CASH_RATE_POLICY",
      "NEGOTIATION_TEMPLATES",
      "PUBLIC_OFFERS",
    ].every((payloadKey) => isDecisionSectionRuntimeAuthorized(payloadKey))).toBe(true);
  });

  it("revokes all 13 prior capabilities before a newer withholding release", async () => {
    for (const payloadKey of DECISION_RUNTIME_PAYLOAD_KEYS) {
      expect(grantDecisionSectionRuntimeAuthorization({
        payloadKey,
        releaseId: "prior-release",
        payloadValueHash: "a".repeat(64),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      })).toBe(true);
    }
    expect(DECISION_RUNTIME_PAYLOAD_KEYS.every(
      (payloadKey) => isDecisionSectionRuntimeAuthorized(payloadKey),
    )).toBe(true);

    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    await syncWithResponses({ primaryCatalog: envelope });

    expect(DECISION_RUNTIME_PAYLOAD_KEYS.every(
      (payloadKey) => !isDecisionSectionRuntimeAuthorized(payloadKey),
    )).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]).toBeDefined();
  });

  it("closes automatic entrypoints at signed expiry without another sync", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-28T12:00:00.000Z"));
    const sections = {
      FINANCIAL_POLICY_CATALOG,
      FINANCIAL_SAFETY_SUPPORT_RESOURCES,
      CANCELLATION_LINKS: TEST_CANCELLATION_LINKS,
    };
    const currentness = await buildRecordCurrentness(sections);
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      ...sections,
      RECORD_CURRENTNESS: currentness,
    }));

    await syncWithResponses({ primaryCatalog: envelope });
    expect(resolveFinancialPolicy({ currencyCode: "USD", stateCode: "NY", taxYear: 2026 }))
      .toMatchObject({ status: "verified" });
    expect(getActiveCancellationLinks()).toEqual(TEST_CANCELLATION_LINKS);

    vi.setSystemTime(new Date(currentness.expiresAt));
    expect(resolveFinancialPolicy({ currencyCode: "USD", stateCode: "NY", taxYear: 2026 }))
      .toMatchObject({ status: "evidence_debt", policy: null });
    expect(getActiveCancellationLinks()).toEqual({});
    expect(FINANCIAL_SAFETY_RESOURCE_COPY.US.crisisImmediate)
      .toContain("local emergency or crisis services");
  });

  it("rolls back all decision state when a later authorized injector rejects", async () => {
    const sections = {
      CANCELLATION_LINKS: TEST_CANCELLATION_LINKS,
      NEGOTIATION_TEMPLATES: [{ merchant: "Incomplete" }],
    };
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      ...sections,
      RECORD_CURRENTNESS: await buildRecordCurrentness(sections),
    }));

    await syncWithResponses({ primaryCatalog: envelope });

    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(getActiveCancellationLinks()).toEqual({});
    expect(isDecisionSectionRuntimeAuthorized("CANCELLATION_LINKS")).toBe(false);
    expect(isDecisionSectionRuntimeAuthorized("NEGOTIATION_TEMPLATES")).toBe(false);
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
