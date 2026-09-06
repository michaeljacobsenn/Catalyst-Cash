import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  getMerchantIdentityRules,
  resetMerchantIdentityRulesForTests,
} from "../../shared/merchantIdentityRules.js";
import {
  getBrandAssetRegistry,
  resetBrandAssetRegistryForTests,
} from "./brandAssets/brandAssetRegistryCatalog.js";
import {
  getIssuerCardPicker,
  resetIssuerCardPickerForTests,
} from "./issuerCardPickerCatalog.js";
import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  injectCachedOTA,
  syncOTAData,
  validateSignedOtaCatalogEnvelope,
} from "./ota.js";
import {
  signCatalogEnvelope,
} from "../../shared/catalogEnvelopeSignature.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../shared/catalogSigningKeys.js";

const storage = new Map();
const TEST_SUBTLE = webcrypto.subtle;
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

function cloneSnapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

function createValidSections(suffix = "2") {
  const merchant = cloneSnapshot(getMerchantIdentityRules());
  merchant.dataVersion = "2026-07-27." + suffix;
  merchant.brandRewardCategory.starbucks = "travel";

  const brand = cloneSnapshot(getBrandAssetRegistry());
  brand.dataVersion = "2026-07-27." + suffix;
  brand.domains.merchant.starbucks = "starbucks-ota-" + suffix + ".example.com";

  const picker = cloneSnapshot(getIssuerCardPicker());
  picker.dataVersion = "2026-07-27." + suffix;
  const slateIndex = picker.issuers.Chase.personal.indexOf("Slate");
  if (slateIndex >= 0) {
    picker.issuers.Chase.personal[slateIndex] = "Slate OTA " + suffix;
  }

  return {
    MERCHANT_IDENTITY_RULES: merchant,
    BRAND_ASSET_REGISTRY: brand,
    ISSUER_CARD_PICKER: picker,
  };
}

function createUnsignedEnvelope(sections, options = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  return {
    schemaVersion: options.schemaVersion ?? 2,
    version: options.version || "2026-07-27.2",
    generatedAt,
    reviewedAt: options.reviewedAt || generatedAt,
    ...cloneSnapshot(sections),
    ...(options.extra || {}),
  };
}

async function signTestEnvelope(envelope) {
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

async function syncCatalog(catalog) {
  // The fetch path reads the body as text so it can be size-bounded before it
  // is parsed, so the stub models a real Response rather than only json().
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    const isCatalog = String(url).includes("/data/catalog.json");
    const value = isCatalog ? structuredClone(catalog) : null;
    return { ok: isCatalog, json: async () => value, text: async () => JSON.stringify(value) };
  }));
  await syncOTAData(verificationOptions());
}

afterEach(() => {
  storage.clear();
  resetMerchantIdentityRulesForTests();
  resetBrandAssetRegistryForTests();
  resetIssuerCardPickerForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("OTA runtime data sections", () => {
  it("applies nonmonetary sections atomically while withholding merchant identity", async () => {
    const bundledMerchant = getMerchantIdentityRules();
    const sections = createValidSections();
    const envelope = await signTestEnvelope(createUnsignedEnvelope(sections));

    await syncCatalog(envelope);

    expect(getMerchantIdentityRules()).toBe(bundledMerchant);
    expect(getMerchantIdentityRules().brandRewardCategory.starbucks).not.toBe("travel");
    expect(getBrandAssetRegistry().domains.merchant.starbucks)
      .toBe("starbucks-ota-2.example.com");
    expect(getIssuerCardPicker().issuers.Chase.personal).toContain("Slate OTA 2");
    expect(JSON.parse(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)))
      .toEqual(envelope);
    expect(localStorage.getItem("ota_merchant_identity_rules")).toBeNull();
    expect(localStorage.getItem("ota_brand_asset_registry")).toBeNull();
    expect(localStorage.getItem("ota_issuer_card_picker")).toBeNull();
  });

  it("rejects an invalid sibling without partially applying valid sections", async () => {
    const initialSections = createValidSections("2");
    const initialEnvelope = await signTestEnvelope(
      createUnsignedEnvelope(initialSections),
    );
    await syncCatalog(initialEnvelope);

    const lastGoodBrand = getBrandAssetRegistry();
    const lastGoodPicker = getIssuerCardPicker();
    const lastGoodCache = localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
    const next = createValidSections("3");
    next.MERCHANT_IDENTITY_RULES.brandAliases = Object.fromEntries(
      Object.entries(next.MERCHANT_IDENTITY_RULES.brandAliases).slice(0, 2),
    );
    const invalidEnvelope = await signTestEnvelope(createUnsignedEnvelope(
      next,
      { version: "2026-07-27.3" },
    ));

    await syncCatalog(invalidEnvelope);

    expect(getBrandAssetRegistry()).toBe(lastGoodBrand);
    expect(getIssuerCardPicker()).toBe(lastGoodPicker);
    expect(getBrandAssetRegistry().domains.merchant.starbucks)
      .toBe("starbucks-ota-2.example.com");
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY))
      .toBe(lastGoodCache);
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).not.toBeNull();
  });

  it("re-verifies one atomic cache and purges all legacy section caches", async () => {
    const sections = createValidSections("4");
    const envelope = await signTestEnvelope(createUnsignedEnvelope(sections));
    localStorage.setItem(
      OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
      JSON.stringify(envelope),
    );
    localStorage.setItem("ota_merchant_identity_rules", JSON.stringify({ schemaVersion: 1 }));
    localStorage.setItem("ota_brand_asset_registry", JSON.stringify(sections.BRAND_ASSET_REGISTRY));
    localStorage.setItem("ota_issuer_card_picker", "{");

    expect(await injectCachedOTA(verificationOptions())).toBe(true);

    expect(getMerchantIdentityRules().brandRewardCategory.starbucks).not.toBe("travel");
    expect(getBrandAssetRegistry().domains.merchant.starbucks)
      .toBe("starbucks-ota-4.example.com");
    expect(getIssuerCardPicker().issuers.Chase.personal).toContain("Slate OTA 4");
    expect(localStorage.getItem("ota_merchant_identity_rules")).toBeNull();
    expect(localStorage.getItem("ota_brand_asset_registry")).toBeNull();
    expect(localStorage.getItem("ota_issuer_card_picker")).toBeNull();
  });

  it("purges a tampered atomic cache before any section can apply", async () => {
    const envelope = await signTestEnvelope(
      createUnsignedEnvelope(createValidSections("5")),
    );
    envelope.BRAND_ASSET_REGISTRY.domains.merchant.starbucks =
      "attacker.example.com";
    localStorage.setItem(
      OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
      JSON.stringify(envelope),
    );

    expect(await injectCachedOTA(verificationOptions())).toBe(false);

    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(getBrandAssetRegistry().domains.merchant.starbucks)
      .not.toBe("attacker.example.com");
    expect(getIssuerCardPicker().issuers.Chase.personal)
      .not.toContain("Slate OTA 5");
  });

  it("rejects stale signed data sections before caching", async () => {
    const staleGeneratedAt = "2026-01-01T00:00:00.000Z";
    const envelope = await signTestEnvelope(createUnsignedEnvelope(
      createValidSections("6"),
      { generatedAt: staleGeneratedAt },
    ));

    await syncCatalog(envelope);

    expect(getMerchantIdentityRules().brandRewardCategory.starbucks).not.toBe("travel");
    expect(getBrandAssetRegistry().domains.merchant.starbucks)
      .not.toBe("starbucks-ota-6.example.com");
    expect(getIssuerCardPicker().issuers.Chase.personal)
      .not.toContain("Slate OTA 6");
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
  });

  it("rejects unsigned data sections before any runtime mutation", async () => {
    const envelope = createUnsignedEnvelope(createValidSections("7"));

    await syncCatalog(envelope);

    expect(getMerchantIdentityRules().brandRewardCategory.starbucks).not.toBe("travel");
    expect(getBrandAssetRegistry().domains.merchant.starbucks)
      .not.toBe("starbucks-ota-7.example.com");
    expect(getIssuerCardPicker().issuers.Chase.personal)
      .not.toContain("Slate OTA 7");
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
  });

  it("ignores unknown signed future sections while enforcing known-section shapes", async () => {
    const withUnknownSection = await signTestEnvelope(createUnsignedEnvelope(
      createValidSections("8"),
      { extra: { FUTURE_DATA_SECTION: { schemaVersion: 1 } } },
    ));
    expect(await validateSignedOtaCatalogEnvelope(
      withUnknownSection,
      verificationOptions(),
    )).toMatchObject({ valid: true, signatureVerified: true });

    const malformed = await signTestEnvelope(createUnsignedEnvelope({
      ...createValidSections("9"),
      ISSUER_CARD_PICKER: [],
    }));
    expect(await validateSignedOtaCatalogEnvelope(
      malformed,
      verificationOptions(),
    )).toMatchObject({
      valid: false,
      reason: "issuer_card_picker_payload_not_object",
    });
  });
});
