import { afterEach, describe, expect, it, vi } from "vitest";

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
  injectCachedOTA,
  syncOTAData,
  validateSignedOtaCatalogEnvelope,
} from "./ota.js";

const storage = new Map();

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

function cloneSnapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

function createValidSections(suffix = "2") {
  const merchant = cloneSnapshot(getMerchantIdentityRules());
  merchant.dataVersion = `2026-07-13.${suffix}`;
  merchant.brandRewardCategory.starbucks = "travel";

  const brand = cloneSnapshot(getBrandAssetRegistry());
  brand.dataVersion = `2026-07-13.${suffix}`;
  brand.domains.merchant.starbucks = `starbucks-ota-${suffix}.example.com`;

  const picker = cloneSnapshot(getIssuerCardPicker());
  picker.dataVersion = `2026-07-13.${suffix}`;
  const slateIndex = picker.issuers.Chase.personal.indexOf("Slate");
  if (slateIndex >= 0) picker.issuers.Chase.personal[slateIndex] = `Slate OTA ${suffix}`;

  return {
    MERCHANT_IDENTITY_RULES: merchant,
    BRAND_ASSET_REGISTRY: brand,
    ISSUER_CARD_PICKER: picker,
  };
}

function createEnvelope(sections, options = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  return {
    schemaVersion: 2,
    version: options.version || "2026-07-13.2",
    generatedAt,
    reviewedAt: generatedAt,
    ...sections,
    ...(options.extra || {}),
    signature: {
      algorithm: "HMAC-SHA256",
      keyId: "catalog-test-key",
      value: "abcdefghijklmnopqrstuvwxyzABCDEF0123456789-_",
      signedAt: generatedAt,
    },
  };
}

async function syncCatalog(catalog) {
  vi.stubGlobal("fetch", vi.fn(async (url) => ({
    ok: true,
    json: async () => String(url).includes("/data/catalog.json") ? catalog : null,
  })));
  await syncOTAData();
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
  it("accepts all three complete snapshots from the signed catalog allowlist", async () => {
    const sections = createValidSections();

    await syncCatalog(createEnvelope(sections));

    expect(getMerchantIdentityRules().brandRewardCategory.starbucks).toBe("travel");
    expect(getBrandAssetRegistry().domains.merchant.starbucks).toBe("starbucks-ota-2.example.com");
    expect(getIssuerCardPicker().issuers.Chase.personal).toContain("Slate OTA 2");
    expect(JSON.parse(localStorage.getItem("ota_merchant_identity_rules"))).toEqual(sections.MERCHANT_IDENTITY_RULES);
    expect(JSON.parse(localStorage.getItem("ota_brand_asset_registry"))).toEqual(sections.BRAND_ASSET_REGISTRY);
    expect(JSON.parse(localStorage.getItem("ota_issuer_card_picker"))).toEqual(sections.ISSUER_CARD_PICKER);
  });

  it("keeps a section's last-good snapshot and cache while applying valid siblings", async () => {
    const initial = createValidSections("2");
    await syncCatalog(createEnvelope(initial));

    const lastGoodMerchant = getMerchantIdentityRules();
    const lastGoodMerchantCache = localStorage.getItem("ota_merchant_identity_rules");
    const next = createValidSections("3");
    next.MERCHANT_IDENTITY_RULES.brandAliases = Object.fromEntries(
      Object.entries(next.MERCHANT_IDENTITY_RULES.brandAliases).slice(0, 2),
    );

    await syncCatalog(createEnvelope(next, { version: "2026-07-13.3" }));

    expect(getMerchantIdentityRules()).toBe(lastGoodMerchant);
    expect(localStorage.getItem("ota_merchant_identity_rules")).toBe(lastGoodMerchantCache);
    expect(getBrandAssetRegistry().domains.merchant.starbucks).toBe("starbucks-ota-3.example.com");
    expect(JSON.parse(localStorage.getItem("ota_brand_asset_registry"))).toEqual(next.BRAND_ASSET_REGISTRY);
  });

  it("hydrates valid caches independently and removes malformed caches without changing fallbacks", () => {
    const bundledMerchant = getMerchantIdentityRules();
    const bundledPicker = getIssuerCardPicker();
    const sections = createValidSections("4");
    localStorage.setItem("ota_merchant_identity_rules", JSON.stringify({ schemaVersion: 1 }));
    localStorage.setItem("ota_brand_asset_registry", JSON.stringify(sections.BRAND_ASSET_REGISTRY));
    localStorage.setItem("ota_issuer_card_picker", "{");

    injectCachedOTA();

    expect(getMerchantIdentityRules()).toBe(bundledMerchant);
    expect(localStorage.getItem("ota_merchant_identity_rules")).toBeNull();
    expect(getBrandAssetRegistry().domains.merchant.starbucks).toBe("starbucks-ota-4.example.com");
    expect(localStorage.getItem("ota_brand_asset_registry")).not.toBeNull();
    expect(getIssuerCardPicker()).toBe(bundledPicker);
    expect(localStorage.getItem("ota_issuer_card_picker")).toBeNull();
  });

  it("rejects the data sections before caching when the signed envelope is stale", async () => {
    const bundledMerchant = getMerchantIdentityRules();
    const bundledBrand = getBrandAssetRegistry();
    const bundledPicker = getIssuerCardPicker();
    const staleGeneratedAt = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();

    await syncCatalog(createEnvelope(createValidSections("5"), { generatedAt: staleGeneratedAt }));

    expect(getMerchantIdentityRules()).toBe(bundledMerchant);
    expect(getBrandAssetRegistry()).toBe(bundledBrand);
    expect(getIssuerCardPicker()).toBe(bundledPicker);
    expect(localStorage.getItem("ota_merchant_identity_rules")).toBeNull();
    expect(localStorage.getItem("ota_brand_asset_registry")).toBeNull();
    expect(localStorage.getItem("ota_issuer_card_picker")).toBeNull();
  });

  it("ignores unknown future sections while enforcing new-section envelope shapes", () => {
    const sections = createValidSections("6");
    const withUnknownSection = createEnvelope(sections, {
      extra: { FUTURE_DATA_SECTION: { schemaVersion: 1 } },
    });

    expect(validateSignedOtaCatalogEnvelope(withUnknownSection)).toMatchObject({ valid: true });
    expect(validateSignedOtaCatalogEnvelope({
      ...withUnknownSection,
      ISSUER_CARD_PICKER: [],
    })).toMatchObject({
      valid: false,
      reason: "issuer_card_picker_payload_not_object",
    });
  });
});
