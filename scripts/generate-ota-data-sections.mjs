import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OTA_DATA_SECTION_KEYS,
  parseBrandAssetRegistryPayload,
  parseIssuerCardPickerPayload,
  parseMerchantIdentityRulesPayload,
} from "../shared/otaDataSections.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECTION_PATHS = Object.freeze({
  [OTA_DATA_SECTION_KEYS.merchantIdentityRules]: path.join(
    ROOT,
    "catalog/sections/merchant-identity-rules.json",
  ),
  [OTA_DATA_SECTION_KEYS.brandAssetRegistry]: path.join(
    ROOT,
    "catalog/sections/brand-asset-registry.json",
  ),
  [OTA_DATA_SECTION_KEYS.issuerCardPicker]: path.join(
    ROOT,
    "catalog/sections/issuer-card-picker.json",
  ),
});
const PUBLIC_CATALOG_PATHS = [
  path.join(ROOT, "public/data/catalog.json"),
  path.join(ROOT, "site/data/catalog.json"),
];

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n");
}

function normalizeMatchKey(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function normalizeBrandAliases(record) {
  const owners = new Map();
  return Object.fromEntries(
    Object.entries(record).map(([brand, aliases]) => {
      const local = new Set();
      const normalizedAliases = [];
      for (const alias of aliases) {
        const normalized = normalizeMatchKey(alias);
        if (local.has(normalized)) continue;
        const owner = owners.get(normalized);
        if (owner && owner !== brand) {
          throw new Error("Ambiguous merchant alias " + alias + " belongs to " + owner + " and " + brand);
        }
        local.add(normalized);
        owners.set(normalized, brand);
        normalizedAliases.push(alias);
      }
      return [brand, normalizedAliases];
    }),
  );
}

async function generateMerchantIdentityRules() {
  const merchant = await import("../shared/merchantIdentity.js");
  const rules = merchant.getMerchantIdentityRules();
  return {
    schemaVersion: 1,
    dataVersion: "2026-07-13.1",
    mccCategoryMap: Object.fromEntries(
      Object.entries(rules.mccCategoryMap).map(([mcc, category]) => [String(mcc), category]),
    ),
    brandAliases: normalizeBrandAliases(rules.brandAliases),
    brandRewardCategory: rules.brandRewardCategory,
    plaidCategoryToReward: rules.plaidCategoryToReward,
    rewardCategoryKeywords: rules.rewardCategoryKeywords,
    validRewardCategories: [...rules.validRewardCategories],
  };
}

function normalizeIcon(icon, identifier) {
  if (!icon.body) return { ...icon };
  const match = icon.body.match(/^<path d="([^"]+)"\/>$/);
  if (!match) throw new Error("Unsupported legacy icon body for " + identifier);
  const { body: ignoredBody, ...rest } = icon;
  void ignoredBody;
  return { ...rest, path: match[1] };
}

async function generateBrandAssetRegistry() {
  const [domains, icons] = await Promise.all([
    import("../src/modules/brandAssets/domainRegistry.ts"),
    import("../src/modules/brandAssets/officialBrandIcons.ts"),
  ]);
  const normalizeDomains = (record) =>
    Object.fromEntries(
      Object.entries(record).map(([identifier, domain]) => [
        identifier,
        domains.normalizeBrandDomain(domain),
      ]),
    );
  return {
    schemaVersion: 1,
    dataVersion: "2026-07-13.1",
    domains: {
      merchant: normalizeDomains(domains.CURATED_MERCHANT_DOMAINS),
      institution: normalizeDomains(domains.INSTITUTION_DOMAINS),
      issuer: normalizeDomains(domains.ISSUER_DOMAINS),
      asset: normalizeDomains(domains.ASSET_DOMAINS),
    },
    institutionAliases: domains.INSTITUTION_ALIASES,
    domainMetadata: domains.BRAND_DOMAIN_METADATA,
    officialIcons: Object.fromEntries(
      Object.entries(icons.OFFICIAL_BRAND_ICONS).map(([identifier, icon]) => [
        identifier,
        normalizeIcon(icon, identifier),
      ]),
    ),
  };
}

async function generateIssuerCardPicker() {
  const [{ INSTITUTIONS }, { DEFAULT_CATALOG, DEFAULT_POPULAR }] = await Promise.all([
    import("../src/modules/constants.js"),
    import("../src/modules/issuerCards.js"),
  ]);
  return {
    schemaVersion: 1,
    dataVersion: "2026-07-13.1",
    lastUpdated: DEFAULT_CATALOG.lastUpdated,
    institutions: [...INSTITUTIONS],
    issuers: Object.fromEntries(
      Object.entries(DEFAULT_CATALOG.issuers).map(([issuer, entry]) => [
        issuer,
        {
          personal: [...(entry.personal || [])],
          business: [...(entry.business || [])],
          discontinued: [...(entry.discontinued || [])],
        },
      ]),
    ),
    popular: DEFAULT_POPULAR,
  };
}

async function generateSections() {
  const [merchantIdentityRules, brandAssetRegistry, issuerCardPicker] = await Promise.all([
    generateMerchantIdentityRules(),
    generateBrandAssetRegistry(),
    generateIssuerCardPicker(),
  ]);
  return {
    [OTA_DATA_SECTION_KEYS.merchantIdentityRules]: merchantIdentityRules,
    [OTA_DATA_SECTION_KEYS.brandAssetRegistry]: brandAssetRegistry,
    [OTA_DATA_SECTION_KEYS.issuerCardPicker]: issuerCardPicker,
  };
}

function validateSections(sections) {
  const validations = [
    [
      OTA_DATA_SECTION_KEYS.merchantIdentityRules,
      parseMerchantIdentityRulesPayload(sections[OTA_DATA_SECTION_KEYS.merchantIdentityRules]),
    ],
    [
      OTA_DATA_SECTION_KEYS.brandAssetRegistry,
      parseBrandAssetRegistryPayload(sections[OTA_DATA_SECTION_KEYS.brandAssetRegistry]),
    ],
    [
      OTA_DATA_SECTION_KEYS.issuerCardPicker,
      parseIssuerCardPickerPayload(sections[OTA_DATA_SECTION_KEYS.issuerCardPicker]),
    ],
  ];
  const errors = validations
    .filter(([, result]) => !result.ok)
    .map(([section, result]) => section + ": " + result.error);
  if (errors.length) throw new Error(errors.join("\n"));
}

function readCanonicalSections() {
  return Object.fromEntries(
    Object.entries(SECTION_PATHS).map(([section, filePath]) => [section, readJson(filePath)]),
  );
}

function assertGeneratedParity(generated, canonical) {
  const errors = [];
  for (const section of Object.values(OTA_DATA_SECTION_KEYS)) {
    if (canonicalJson(generated[section]) !== canonicalJson(canonical[section])) {
      errors.push(section + " does not match the migration output from current bundled data");
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

function assertUnpublished() {
  const errors = [];
  for (const filePath of PUBLIC_CATALOG_PATHS) {
    const catalog = readJson(filePath);
    for (const section of Object.values(OTA_DATA_SECTION_KEYS)) {
      if (Object.hasOwn(catalog, section)) {
        errors.push(path.relative(ROOT, filePath) + " unexpectedly publishes " + section);
      }
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

function publishSections(sections) {
  const hasCompatibilityFlag = process.argv.includes("--compatibility-build-live");
  const hasEnvironmentConfirmation = process.env.OTA_DATA_COMPATIBILITY_BUILD_LIVE === "1";
  if (!hasCompatibilityFlag || !hasEnvironmentConfirmation) {
    throw new Error(
      "Publishing is build-first: require --compatibility-build-live and OTA_DATA_COMPATIBILITY_BUILD_LIVE=1",
    );
  }
  for (const filePath of PUBLIC_CATALOG_PATHS) {
    const catalog = readJson(filePath);
    for (const section of Object.values(OTA_DATA_SECTION_KEYS)) {
      catalog[section] = sections[section];
    }
    writeJson(filePath, catalog);
  }
}

const shouldCheck = process.argv.includes("--check");
const shouldWriteSections = process.argv.includes("--write-sections");
const shouldPublish = process.argv.includes("--publish");
const allowPublished = process.argv.includes("--allow-published");

if ([shouldCheck, shouldWriteSections, shouldPublish].filter(Boolean).length !== 1) {
  throw new Error("Choose exactly one of --check, --write-sections, or --publish");
}

const generated = await generateSections();
validateSections(generated);

if (shouldWriteSections) {
  for (const [section, filePath] of Object.entries(SECTION_PATHS)) {
    writeJson(filePath, generated[section]);
  }
  console.log("Generated 3 validated OTA data-section snapshots.");
} else {
  const canonical = readCanonicalSections();
  validateSections(canonical);
  assertGeneratedParity(generated, canonical);

  if (shouldPublish) {
    publishSections(canonical);
    console.log("Published 3 validated OTA data sections to public and site catalogs.");
  } else {
    if (!allowPublished) assertUnpublished();
    console.log("Validated 3 unpublished OTA data-section snapshots with bundled-source parity.");
  }
}
