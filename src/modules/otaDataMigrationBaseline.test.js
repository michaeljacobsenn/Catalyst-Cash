import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  getMerchantIdentityRules,
  inferMerchantIdentity,
} from "../../shared/merchantIdentity.js";
import { getBrandAssetRegistry } from "./brandAssets/brandAssetRegistryCatalog.js";
import { getIssuerCardPicker } from "./issuerCardPickerCatalog.js";

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

function sha256(value) {
  return createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

const merchantRules = getMerchantIdentityRules();
const merchantSnapshot = {
  brandAliases: merchantRules.brandAliases,
  brandRewardCategory: merchantRules.brandRewardCategory,
  mccCategoryMap: merchantRules.mccCategoryMap,
  plaidCategoryToReward: merchantRules.plaidCategoryToReward,
  rewardCategoryKeywords: merchantRules.rewardCategoryKeywords,
  validRewardCategories: merchantRules.validRewardCategories,
};

const brandRegistry = getBrandAssetRegistry();
const brandSnapshot = {
  domains: brandRegistry.domains,
  institutionAliases: brandRegistry.institutionAliases,
  domainMetadata: brandRegistry.domainMetadata,
  officialIcons: brandRegistry.officialIcons,
};

const issuerPicker = getIssuerCardPicker();
const issuerSnapshot = {
  lastUpdated: issuerPicker.lastUpdated,
  institutions: issuerPicker.institutions,
  issuers: Object.fromEntries(
    Object.entries(issuerPicker.issuers).map(([issuer, entry]) => [
      issuer,
      {
        personal: entry.personal,
        business: entry.business,
        ...(entry.discontinued.length ? { discontinued: entry.discontinued } : {}),
      },
    ]),
  ),
  popular: issuerPicker.popular,
};

describe("OTA data migration baselines", () => {
  it("freezes the complete merchant-classifier snapshot", () => {
    expect({
      brands: Object.keys(merchantRules.brandAliases).length,
      aliases: Object.values(merchantRules.brandAliases).flat().length,
      brandCategories: Object.keys(merchantRules.brandRewardCategory).length,
      plaidMappings: Object.keys(merchantRules.plaidCategoryToReward).length,
      validCategories: merchantRules.validRewardCategories.length,
      keywordCategories: Object.keys(merchantRules.rewardCategoryKeywords).length,
      keywords: Object.values(merchantRules.rewardCategoryKeywords).flat().length,
      mccMappings: Object.keys(merchantRules.mccCategoryMap).length,
    }).toEqual({
      brands: 312,
      aliases: 634,
      brandCategories: 265,
      plaidMappings: 44,
      validCategories: 15,
      keywordCategories: 14,
      keywords: 73,
      mccMappings: 62,
    });
    expect(sha256(merchantSnapshot)).toBe(
      "70f2e515a796502398886e2e71e6b468d8cf4d346dbf16375880bc6e0da66d29",
    );
  });

  it("freezes the normalized brand registry and icon snapshot", () => {
    expect({
      merchantDomains: Object.keys(brandRegistry.domains.merchant).length,
      institutionDomains: Object.keys(brandRegistry.domains.institution).length,
      issuerDomains: Object.keys(brandRegistry.domains.issuer).length,
      assetDomains: Object.keys(brandRegistry.domains.asset).length,
      metadata: Object.keys(brandRegistry.domainMetadata).length,
      aliases: Object.keys(brandRegistry.institutionAliases).length,
      icons: Object.keys(brandRegistry.officialIcons).length,
    }).toEqual({
      merchantDomains: 882,
      institutionDomains: 87,
      issuerDomains: 88,
      assetDomains: 11,
      metadata: 3,
      aliases: 61,
      icons: 21,
    });
    expect(sha256(brandSnapshot)).toBe(
      "ec64727bc52dc05cb0d35999eb651cf3bc6b0dfe47bb8a9d0a999039e515031e",
    );
  });

  it("freezes the institution and issuer-card picker snapshot", () => {
    const issuers = Object.values(issuerPicker.issuers);
    expect({
      institutions: issuerPicker.institutions.length,
      issuers: issuers.length,
      personalCards: issuers.flatMap((entry) => entry.personal || []).length,
      businessCards: issuers.flatMap((entry) => entry.business || []).length,
      discontinuedTombstones: issuers.flatMap((entry) => entry.discontinued || []).length,
      popularIssuers: Object.keys(issuerPicker.popular).length,
    }).toEqual({
      institutions: 31,
      issuers: 30,
      personalCards: 221,
      businessCards: 60,
      discontinuedTombstones: 2,
      popularIssuers: 5,
    });
    expect(sha256(issuerSnapshot)).toBe(
      "0f908eb927a0f0a6f7f526f029498055ed101d6ef4b2799d878dd3906dde48b5",
    );
  });

  it("keeps insurance mappings intentionally inert", () => {
    for (const merchantName of [
      "GEICO AUTO PAYMENT",
      "STATE FARM INSURANCE",
      "PROGRESSIVE INSURANCE",
      "ALLSTATE INSURANCE",
      "LIBERTY MUTUAL INSURANCE",
      "TRAVELERS INSURANCE",
      "NATIONWIDE INSURANCE",
      "FARMERS INSURANCE",
    ]) {
      expect(inferMerchantIdentity({ merchantName })).toMatchObject({
        rewardCategory: null,
      });
    }
  });

  it("keeps discontinued cards as tombstones and DCU picker-only", () => {
    expect(issuerPicker.issuers.Other.discontinued).toEqual([
      "X1 Card",
      "BlockFi Rewards Visa Signature Card",
    ]);
    expect(issuerPicker.institutions).toContain("Digital Federal Credit Union (DCU)");
    expect(issuerPicker.issuers["Digital Federal Credit Union (DCU)"]).toBeUndefined();
  });
});
