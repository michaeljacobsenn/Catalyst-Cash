import { describe, expect, it } from "vitest";

import brandAssetRegistry from "../catalog/sections/brand-asset-registry.json";
import issuerCardPicker from "../catalog/sections/issuer-card-picker.json";
import merchantIdentityRules from "../catalog/sections/merchant-identity-rules.json";
import {
  parseBrandAssetRegistryPayload,
  parseIssuerCardPickerPayload,
  parseMerchantIdentityRulesPayload,
  validateOtaDataSections,
} from "./otaDataSections.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function expectRejected(result, text) {
  expect(result.ok).toBe(false);
  expect(result.error).toContain(text);
}

describe("OTA data-section validators", () => {
  it("accepts all three generated complete snapshots and normalizes records", () => {
    const merchant = parseMerchantIdentityRulesPayload(merchantIdentityRules);
    const brand = parseBrandAssetRegistryPayload(brandAssetRegistry);
    const issuer = parseIssuerCardPickerPayload(issuerCardPicker, {
      now: new Date("2026-07-13T12:00:00.000Z"),
    });

    expect(merchant.ok).toBe(true);
    expect(brand.ok).toBe(true);
    expect(issuer.ok).toBe(true);
    expect(Object.getPrototypeOf(merchant.value.brandAliases)).toBeNull();
    expect(Object.getPrototypeOf(brand.value.domains.merchant)).toBeNull();
    expect(Object.getPrototypeOf(issuer.value.issuers)).toBeNull();
  });

  it("validates optional sections independently when present in a catalog", () => {
    expect(validateOtaDataSections({ unrelated: true })).toEqual({ ok: true, errors: [] });
    expect(
      validateOtaDataSections({
        MERCHANT_IDENTITY_RULES: merchantIdentityRules,
        BRAND_ASSET_REGISTRY: brandAssetRegistry,
        ISSUER_CARD_PICKER: issuerCardPicker,
      }),
    ).toEqual({ ok: true, errors: [] });

    const invalid = clone(brandAssetRegistry);
    invalid.officialIcons.apple.scale = 2;
    const result = validateOtaDataSections({
      MERCHANT_IDENTITY_RULES: merchantIdentityRules,
      BRAND_ASSET_REGISTRY: invalid,
      ISSUER_CARD_PICKER: issuerCardPicker,
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("scale");
  });

  it("rejects unknown fields and forbidden prototype-pollution keys in every section", () => {
    const merchantUnknown = clone(merchantIdentityRules);
    merchantUnknown.extra = true;
    expectRejected(parseMerchantIdentityRulesPayload(merchantUnknown), "exactly");

    const merchantPoisoned = clone(merchantIdentityRules);
    Object.defineProperty(merchantPoisoned.brandAliases, "__proto__", {
      enumerable: true,
      value: ["polluted"],
    });
    expectRejected(parseMerchantIdentityRulesPayload(merchantPoisoned), "forbidden key __proto__");

    const brandPoisoned = clone(brandAssetRegistry);
    Object.defineProperty(brandPoisoned.domainMetadata, "prototype", {
      enumerable: true,
      value: { needsLightPlate: true },
    });
    expectRejected(parseBrandAssetRegistryPayload(brandPoisoned), "forbidden key prototype");

    const issuerPoisoned = clone(issuerCardPicker);
    Object.defineProperty(issuerPoisoned.issuers, "constructor", {
      enumerable: true,
      value: { personal: [], business: [], discontinued: [] },
    });
    expectRejected(parseIssuerCardPickerPayload(issuerPoisoned), "forbidden key constructor");
  });

  it("enforces the complete-snapshot anti-truncation floors", () => {
    const merchant = clone(merchantIdentityRules);
    merchant.brandAliases = Object.fromEntries(Object.entries(merchant.brandAliases).slice(0, 220));
    expectRejected(parseMerchantIdentityRulesPayload(merchant), "brandAliases count");

    const brand = clone(brandAssetRegistry);
    brand.domains.merchant = Object.fromEntries(Object.entries(brand.domains.merchant).slice(0, 661));
    expectRejected(parseBrandAssetRegistryPayload(brand), "domains.merchant count");

    const issuer = clone(issuerCardPicker);
    for (const entry of Object.values(issuer.issuers)) {
      entry.personal = [];
      entry.business = [];
    }
    issuer.popular = {};
    expectRejected(parseIssuerCardPickerPayload(issuer), "active cards count");
  });

  it("enforces each section byte cap before accepting data", () => {
    const merchant = clone(merchantIdentityRules);
    merchant.dataVersion = "x".repeat(300_000);
    expectRejected(parseMerchantIdentityRulesPayload(merchant), "byte limit");

    const brand = clone(brandAssetRegistry);
    brand.officialIcons.apple.path = "M" + "0".repeat(530_000);
    expectRejected(parseBrandAssetRegistryPayload(brand), "byte limit");

    const issuer = clone(issuerCardPicker);
    issuer.dataVersion = "x".repeat(300_000);
    expectRejected(parseIssuerCardPickerPayload(issuer), "byte limit");
  });
});

describe("merchant identity OTA schema", () => {
  it("rejects ambiguous aliases, unsupported categories, and malformed MCCs", () => {
    const aliases = clone(merchantIdentityRules);
    aliases.brandAliases.doordash.push(aliases.brandAliases.instacart[0]);
    expectRejected(parseMerchantIdentityRulesPayload(aliases), "ambiguous");

    const category = clone(merchantIdentityRules);
    category.brandRewardCategory.amazon = "arbitrary";
    expectRejected(parseMerchantIdentityRulesPayload(category), "unsupported category");

    const mcc = clone(merchantIdentityRules);
    mcc.mccCategoryMap["12"] = mcc.mccCategoryMap["5411"];
    delete mcc.mccCategoryMap["5411"];
    expectRejected(parseMerchantIdentityRulesPayload(mcc), "four-digit MCC");
  });

  it("allows insurance only as the engine-nulled intermediate category", () => {
    const accepted = clone(merchantIdentityRules);
    accepted.brandRewardCategory.amazon = "insurance";
    expect(parseMerchantIdentityRulesPayload(accepted).ok).toBe(true);

    const rejected = clone(merchantIdentityRules);
    rejected.validRewardCategories.push("insurance");
    expectRejected(parseMerchantIdentityRulesPayload(rejected), "unsupported category");
  });
});

describe("brand asset OTA schema", () => {
  it.each([
    "https://example.com",
    "example.com:443",
    "example.com/path",
    "127.0.0.1",
    "localhost",
    "service.internal",
  ])("rejects non-host or non-public domain value %s", (domain) => {
    const payload = clone(brandAssetRegistry);
    payload.domains.merchant.netflix = domain;
    expectRejected(parseBrandAssetRegistryPayload(payload), "domain");
  });

  it.each([
    "url(https://example.com/x)",
    "red",
    "rgb(256, 0, 0)",
    "rgba(0, 0, 0, 2)",
  ])("rejects unsafe or out-of-range icon color %s", (color) => {
    const payload = clone(brandAssetRegistry);
    payload.officialIcons.apple.background = color;
    expectRejected(parseBrandAssetRegistryPayload(payload), "background");
  });

  it("rejects invalid viewBox, scale, path data, and legacy raw icon bodies", () => {
    const viewBox = clone(brandAssetRegistry);
    viewBox.officialIcons.apple.viewBox = "0 0 5000 24";
    expectRejected(parseBrandAssetRegistryPayload(viewBox), "4096");

    const scale = clone(brandAssetRegistry);
    scale.officialIcons.apple.scale = 0.1;
    expectRejected(parseBrandAssetRegistryPayload(scale), "scale");

    const path = clone(brandAssetRegistry);
    path.officialIcons.apple.path = "<script>alert(1)</script>";
    expectRejected(parseBrandAssetRegistryPayload(path), "SVG path");

    const body = clone(brandAssetRegistry);
    body.officialIcons.apple.body = "<path d=\"M0 0\"/>";
    expectRejected(parseBrandAssetRegistryPayload(body), "unknown field body");
  });

  it("requires alias and metadata references to exist in the registry", () => {
    const alias = clone(brandAssetRegistry);
    alias.institutionAliases.chase = "missing";
    expectRejected(parseBrandAssetRegistryPayload(alias), "unknown institution");

    const metadata = clone(brandAssetRegistry);
    metadata.domainMetadata["unknown.example"] = { needsLightPlate: true };
    expectRejected(parseBrandAssetRegistryPayload(metadata), "unknown domain");
  });
});

describe("issuer picker OTA schema", () => {
  it("rejects future dates, unsorted institutions, and missing issuer references", () => {
    const future = clone(issuerCardPicker);
    future.lastUpdated = "2099-01-01";
    expectRejected(
      parseIssuerCardPickerPayload(future, { now: new Date("2026-07-13T12:00:00.000Z") }),
      "future",
    );

    const unsorted = clone(issuerCardPicker);
    [unsorted.institutions[0], unsorted.institutions[1]] = [
      unsorted.institutions[1],
      unsorted.institutions[0],
    ];
    expectRejected(parseIssuerCardPickerPayload(unsorted), "sorted");

    const missingIssuer = clone(issuerCardPicker);
    missingIssuer.institutions.splice(
      missingIssuer.institutions.indexOf("Digital Federal Credit Union (DCU)"),
      1,
    );
    missingIssuer.institutions.splice(missingIssuer.institutions.length - 1, 0, "ZZZ Credit Union");
    missingIssuer.issuers["ZZZ Missing"] = {
      personal: [],
      business: [],
      discontinued: [],
    };
    expectRejected(parseIssuerCardPickerPayload(missingIssuer), "not in institutions");
  });

  it("allows picker-only institutions and discontinued-only tombstones", () => {
    const result = parseIssuerCardPickerPayload(issuerCardPicker);
    expect(result.ok).toBe(true);
    expect(result.value.institutions).toContain("Digital Federal Credit Union (DCU)");
    expect(result.value.issuers["Digital Federal Credit Union (DCU)"]).toBeUndefined();
    expect(result.value.issuers.Other.discontinued).toEqual([
      "X1 Card",
      "BlockFi Rewards Visa Signature Card",
    ]);
  });

  it("rejects popular references to missing or discontinued cards", () => {
    const missing = clone(issuerCardPicker);
    missing.popular.Chase[0] = "Unknown Chase Card";
    expectRejected(parseIssuerCardPickerPayload(missing), "missing or discontinued");

    const discontinued = clone(issuerCardPicker);
    discontinued.popular.Other = ["X1 Card"];
    expectRejected(parseIssuerCardPickerPayload(discontinued), "missing or discontinued");
  });
});
