import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  getMerchantIdentityRules,
  inferMerchantIdentity,
} from "../../shared/merchantIdentity.js";
import {
  ASSET_DOMAINS,
  BRAND_DOMAIN_METADATA,
  CURATED_MERCHANT_DOMAINS,
  INSTITUTION_ALIASES,
  INSTITUTION_DOMAINS,
  ISSUER_DOMAINS,
  normalizeBrandDomain,
} from "./brandAssets/domainRegistry.js";
import { OFFICIAL_BRAND_ICONS } from "./brandAssets/officialBrandIcons.js";
import { INSTITUTIONS } from "./constants.js";
import { DEFAULT_CATALOG, DEFAULT_POPULAR } from "./issuerCards.js";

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

function normalizeDomains(domains) {
  return Object.fromEntries(
    Object.entries(domains).map(([key, value]) => [key, normalizeBrandDomain(value)]),
  );
}

function normalizeOfficialIcons(icons) {
  return Object.fromEntries(
    Object.entries(icons).map(([key, icon]) => {
      if (!icon.body) return [key, icon];
      const path = icon.body.match(/^<path d="([^"]+)"\/>$/)?.[1];
      return [key, { ...icon, body: undefined, path }];
    }),
  );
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

const brandSnapshot = {
  domains: {
    merchant: normalizeDomains(CURATED_MERCHANT_DOMAINS),
    institution: normalizeDomains(INSTITUTION_DOMAINS),
    issuer: normalizeDomains(ISSUER_DOMAINS),
    asset: normalizeDomains(ASSET_DOMAINS),
  },
  institutionAliases: INSTITUTION_ALIASES,
  domainMetadata: BRAND_DOMAIN_METADATA,
  officialIcons: normalizeOfficialIcons(OFFICIAL_BRAND_ICONS),
};

const issuerSnapshot = {
  lastUpdated: DEFAULT_CATALOG.lastUpdated,
  institutions: INSTITUTIONS,
  issuers: DEFAULT_CATALOG.issuers,
  popular: DEFAULT_POPULAR,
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
      brands: 294,
      aliases: 600,
      brandCategories: 247,
      plaidMappings: 44,
      validCategories: 15,
      keywordCategories: 14,
      keywords: 73,
      mccMappings: 62,
    });
    expect(sha256(merchantSnapshot)).toBe(
      "631e498188c069a789ab659d24cc1e538b42a387cddc1960dd1afe6587d041c3",
    );
  });

  it("freezes the normalized brand registry and icon snapshot", () => {
    expect({
      merchantDomains: Object.keys(CURATED_MERCHANT_DOMAINS).length,
      institutionDomains: Object.keys(INSTITUTION_DOMAINS).length,
      issuerDomains: Object.keys(ISSUER_DOMAINS).length,
      assetDomains: Object.keys(ASSET_DOMAINS).length,
      metadata: Object.keys(BRAND_DOMAIN_METADATA).length,
      aliases: Object.keys(INSTITUTION_ALIASES).length,
      icons: Object.keys(OFFICIAL_BRAND_ICONS).length,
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
    const issuers = Object.values(DEFAULT_CATALOG.issuers);
    expect({
      institutions: INSTITUTIONS.length,
      issuers: issuers.length,
      personalCards: issuers.flatMap((entry) => entry.personal || []).length,
      businessCards: issuers.flatMap((entry) => entry.business || []).length,
      discontinuedTombstones: issuers.flatMap((entry) => entry.discontinued || []).length,
      popularIssuers: Object.keys(DEFAULT_POPULAR).length,
    }).toEqual({
      institutions: 30,
      issuers: 29,
      personalCards: 215,
      businessCards: 59,
      discontinuedTombstones: 2,
      popularIssuers: 5,
    });
    expect(sha256(issuerSnapshot)).toBe(
      "d4f395b9d17e0527044999e65a65599a5399f9d62c241919bd84fc4aacf5b4ef",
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
    expect(DEFAULT_CATALOG.issuers.Other.discontinued).toEqual([
      "X1 Card",
      "BlockFi Rewards Visa Signature Card",
    ]);
    expect(INSTITUTIONS).toContain("Digital Federal Credit Union (DCU)");
    expect(DEFAULT_CATALOG.issuers["Digital Federal Credit Union (DCU)"]).toBeUndefined();
  });
});
