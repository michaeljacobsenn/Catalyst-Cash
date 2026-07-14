export const OTA_DATA_SECTION_KEYS = Object.freeze({
  merchantIdentityRules: "MERCHANT_IDENTITY_RULES",
  brandAssetRegistry: "BRAND_ASSET_REGISTRY",
  issuerCardPicker: "ISSUER_CARD_PICKER",
});

export const OTA_DATA_SECTION_SCHEMA_VERSION = 1;

export const OTA_DATA_SECTION_BASELINES = Object.freeze({
  merchantIdentityRules: Object.freeze({
    brands: 294,
    aliases: 624,
    brandCategories: 247,
    plaidMappings: 44,
    validCategories: 15,
    keywordCategories: 14,
    keywords: 73,
    mccMappings: 62,
  }),
  brandAssetRegistry: Object.freeze({
    merchantDomains: 882,
    institutionDomains: 87,
    issuerDomains: 88,
    assetDomains: 11,
    institutionAliases: 61,
    domainMetadata: 3,
    officialIcons: 21,
  }),
  issuerCardPicker: Object.freeze({
    institutions: 30,
    issuers: 29,
    activeCards: 274,
  }),
});

const SECTION_LIMITS = Object.freeze({
  merchantIdentityRules: Object.freeze({
    bytes: 256 * 1024,
    brands: 1_000,
    aliasesPerBrand: 32,
    aliases: 8_000,
    brandCategories: 1_000,
    plaidMappings: 500,
    validCategories: 32,
    keywordCategories: 64,
    keywordsPerCategory: 64,
    keywords: 2_000,
    mccMappings: 1_000,
  }),
  brandAssetRegistry: Object.freeze({
    bytes: 512 * 1024,
    merchantDomains: 2_500,
    institutionDomains: 300,
    issuerDomains: 300,
    assetDomains: 100,
    totalDomains: 3_200,
    institutionAliases: 300,
    domainMetadata: 200,
    officialIcons: 200,
    svgPathLength: 16_384,
  }),
  issuerCardPicker: Object.freeze({
    bytes: 256 * 1024,
    institutions: 200,
    issuers: 200,
    cardsPerBucket: 250,
    cards: 5_000,
    popularPerIssuer: 20,
  }),
});

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const DATA_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SAFE_IDENTIFIER_PATTERN = /^[a-z0-9][a-z0-9_]{0,79}$/;
const ASCII_PRINTABLE_PATTERN = /^[\x20-\x7e]+$/;
const SUPPORTED_REWARD_CATEGORIES = new Set([
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "home_improvement",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "utilities",
  "shipping",
  "entertainment",
  "office_supply",
  "catch-all",
]);
const OFFICIAL_ICON_SOURCES = new Set(["simple-icons", "iconify-logos"]);
const SVG_PATH_PATTERN = /^[Mm][MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const BLOCKED_DOMAIN_SUFFIX_PATTERN = /(?:^|\.)(?:localhost|local|internal)$/;

class OtaDataValidationError extends Error {}

function fail(message) {
  throw new OtaDataValidationError(message);
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function utf8ByteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}

function inspectPayload(payload, sectionName, maxBytes) {
  let serialized;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    fail(sectionName + " must be JSON-serializable");
  }
  if (typeof serialized !== "string") fail(sectionName + " must be an object");
  if (utf8ByteLength(serialized) > maxBytes) {
    fail(sectionName + " exceeds the " + maxBytes + "-byte limit");
  }

  let visitedNodes = 0;
  const visit = (value, path, depth) => {
    visitedNodes += 1;
    if (visitedNodes > 30_000 || depth > 12) fail(path + " is too deeply nested or complex");
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        visit(value[index], path + "[" + index + "]", depth + 1);
      }
      return;
    }
    if (value && typeof value === "object") {
      if (!isPlainObject(value)) fail(path + " must be a plain object");
      for (const key of Object.keys(value)) {
        if (UNSAFE_OBJECT_KEYS.has(key)) fail(path + " contains forbidden key " + key);
        visit(value[key], path + "." + key, depth + 1);
      }
    }
  };
  visit(payload, sectionName, 0);
  if (!isPlainObject(payload)) fail(sectionName + " must be a plain object");
}

function assertExactKeys(value, requiredKeys, path) {
  if (!isPlainObject(value)) fail(path + " must be a plain object");
  const actual = Object.keys(value).sort();
  const expected = [...requiredKeys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail(path + " must contain exactly: " + expected.join(", "));
  }
}

function assertAllowedKeys(value, requiredKeys, optionalKeys, path) {
  if (!isPlainObject(value)) fail(path + " must be a plain object");
  const required = new Set(requiredKeys);
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(path + " contains unknown field " + key);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail(path + " is missing " + key);
  }
}

function assertSchemaHeader(payload, expectedKeys, sectionName, maxBytes) {
  inspectPayload(payload, sectionName, maxBytes);
  assertExactKeys(payload, expectedKeys, sectionName);
  if (payload.schemaVersion !== OTA_DATA_SECTION_SCHEMA_VERSION) {
    fail(sectionName + ".schemaVersion must be " + OTA_DATA_SECTION_SCHEMA_VERSION);
  }
  if (typeof payload.dataVersion !== "string" || !DATA_VERSION_PATTERN.test(payload.dataVersion)) {
    fail(sectionName + ".dataVersion is invalid");
  }
}

function assertCount(value, minimum, maximum, path) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    fail(path + " count must be between " + minimum + " and " + maximum);
  }
}

function truncationFloor(baseline) {
  return Math.ceil(baseline * 0.75);
}

function createRecord() {
  return Object.create(null);
}

function assertSafeIdentifier(value, path) {
  if (typeof value !== "string" || !SAFE_IDENTIFIER_PATTERN.test(value)) {
    fail(path + " has an invalid identifier");
  }
  return value;
}

function assertPrintableString(value, minimum, maximum, path) {
  if (
    typeof value !== "string" ||
    value.length < minimum ||
    value.length > maximum ||
    value.trim() !== value ||
    !ASCII_PRINTABLE_PATTERN.test(value)
  ) {
    fail(path + " must be a trimmed printable string between " + minimum + " and " + maximum + " characters");
  }
  return value;
}

function normalizeMatchKey(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function assertRecord(value, minimum, maximum, path) {
  if (!isPlainObject(value)) fail(path + " must be a plain object");
  assertCount(Object.keys(value).length, minimum, maximum, path);
}

function parseMerchantIdentityRulesUnsafe(payload) {
  const section = OTA_DATA_SECTION_KEYS.merchantIdentityRules;
  const limits = SECTION_LIMITS.merchantIdentityRules;
  const baseline = OTA_DATA_SECTION_BASELINES.merchantIdentityRules;
  assertSchemaHeader(
    payload,
    [
      "schemaVersion",
      "dataVersion",
      "mccCategoryMap",
      "brandAliases",
      "brandRewardCategory",
      "plaidCategoryToReward",
      "rewardCategoryKeywords",
      "validRewardCategories",
    ],
    section,
    limits.bytes,
  );

  if (!Array.isArray(payload.validRewardCategories)) {
    fail(section + ".validRewardCategories must be an array");
  }
  assertCount(
    payload.validRewardCategories.length,
    truncationFloor(baseline.validCategories),
    limits.validCategories,
    section + ".validRewardCategories",
  );
  const validCategorySet = new Set();
  const validRewardCategories = payload.validRewardCategories.map((category, index) => {
    assertPrintableString(category, 1, 40, section + ".validRewardCategories[" + index + "]");
    if (!SUPPORTED_REWARD_CATEGORIES.has(category)) {
      fail(section + ".validRewardCategories contains unsupported category " + category);
    }
    if (validCategorySet.has(category)) {
      fail(section + ".validRewardCategories contains duplicate " + category);
    }
    validCategorySet.add(category);
    return category;
  });
  if (!validCategorySet.has("catch-all")) {
    fail(section + ".validRewardCategories must include catch-all");
  }

  assertRecord(
    payload.brandAliases,
    truncationFloor(baseline.brands),
    limits.brands,
    section + ".brandAliases",
  );
  const brandAliases = createRecord();
  const globallySeenAliases = new Map();
  let totalAliases = 0;
  for (const [brand, aliases] of Object.entries(payload.brandAliases)) {
    assertSafeIdentifier(brand, section + ".brandAliases key");
    if (!Array.isArray(aliases)) fail(section + ".brandAliases." + brand + " must be an array");
    assertCount(aliases.length, 1, limits.aliasesPerBrand, section + ".brandAliases." + brand);
    const localAliases = new Set();
    brandAliases[brand] = aliases.map((alias, index) => {
      assertPrintableString(alias, 1, 80, section + ".brandAliases." + brand + "[" + index + "]");
      const normalized = normalizeMatchKey(alias);
      if (!normalized) fail(section + ".brandAliases." + brand + " contains an empty normalized alias");
      if (localAliases.has(normalized)) fail(section + ".brandAliases." + brand + " contains a duplicate alias");
      const existingBrand = globallySeenAliases.get(normalized);
      if (existingBrand && existingBrand !== brand) {
        fail(section + ".brandAliases alias " + alias + " is ambiguous between " + existingBrand + " and " + brand);
      }
      localAliases.add(normalized);
      globallySeenAliases.set(normalized, brand);
      totalAliases += 1;
      return alias;
    });
  }
  assertCount(totalAliases, truncationFloor(baseline.aliases), limits.aliases, section + ".brandAliases total");

  assertRecord(
    payload.brandRewardCategory,
    truncationFloor(baseline.brandCategories),
    limits.brandCategories,
    section + ".brandRewardCategory",
  );
  const brandRewardCategory = createRecord();
  for (const [brand, category] of Object.entries(payload.brandRewardCategory)) {
    assertSafeIdentifier(brand, section + ".brandRewardCategory key");
    if (!Object.hasOwn(brandAliases, brand)) {
      fail(section + ".brandRewardCategory." + brand + " has no brandAliases entry");
    }
    if (category !== "insurance" && !validCategorySet.has(category)) {
      fail(section + ".brandRewardCategory." + brand + " has unsupported category " + String(category));
    }
    brandRewardCategory[brand] = category;
  }

  assertRecord(
    payload.plaidCategoryToReward,
    truncationFloor(baseline.plaidMappings),
    limits.plaidMappings,
    section + ".plaidCategoryToReward",
  );
  const plaidCategoryToReward = createRecord();
  const normalizedPlaidKeys = new Set();
  for (const [plaidCategory, rewardCategory] of Object.entries(payload.plaidCategoryToReward)) {
    assertPrintableString(plaidCategory, 1, 120, section + ".plaidCategoryToReward key");
    const normalized = normalizeMatchKey(plaidCategory);
    if (!normalized || normalizedPlaidKeys.has(normalized)) {
      fail(section + ".plaidCategoryToReward contains a duplicate normalized key");
    }
    normalizedPlaidKeys.add(normalized);
    if (!validCategorySet.has(rewardCategory)) {
      fail(section + ".plaidCategoryToReward." + plaidCategory + " has unsupported category");
    }
    plaidCategoryToReward[plaidCategory] = rewardCategory;
  }

  assertRecord(
    payload.rewardCategoryKeywords,
    truncationFloor(baseline.keywordCategories),
    limits.keywordCategories,
    section + ".rewardCategoryKeywords",
  );
  const rewardCategoryKeywords = createRecord();
  const globallySeenKeywords = new Map();
  let totalKeywords = 0;
  for (const [category, keywords] of Object.entries(payload.rewardCategoryKeywords)) {
    if (!validCategorySet.has(category)) {
      fail(section + ".rewardCategoryKeywords has unsupported category " + category);
    }
    if (!Array.isArray(keywords)) fail(section + ".rewardCategoryKeywords." + category + " must be an array");
    assertCount(keywords.length, 1, limits.keywordsPerCategory, section + ".rewardCategoryKeywords." + category);
    const localKeywords = new Set();
    rewardCategoryKeywords[category] = keywords.map((keyword, index) => {
      assertPrintableString(keyword, 1, 80, section + ".rewardCategoryKeywords." + category + "[" + index + "]");
      const normalized = normalizeMatchKey(keyword);
      if (!normalized || localKeywords.has(normalized)) {
        fail(section + ".rewardCategoryKeywords." + category + " contains a duplicate keyword");
      }
      const existingCategory = globallySeenKeywords.get(normalized);
      if (existingCategory && existingCategory !== category) {
        fail(section + ".rewardCategoryKeywords keyword " + keyword + " is ambiguous");
      }
      localKeywords.add(normalized);
      globallySeenKeywords.set(normalized, category);
      totalKeywords += 1;
      return keyword;
    });
  }
  assertCount(totalKeywords, truncationFloor(baseline.keywords), limits.keywords, section + ".rewardCategoryKeywords total");

  assertRecord(
    payload.mccCategoryMap,
    truncationFloor(baseline.mccMappings),
    limits.mccMappings,
    section + ".mccCategoryMap",
  );
  const mccCategoryMap = createRecord();
  for (const [mccText, category] of Object.entries(payload.mccCategoryMap)) {
    if (!/^\d{4}$/.test(mccText)) fail(section + ".mccCategoryMap key must be a four-digit MCC");
    const mcc = Number(mccText);
    if (mcc < 1000 || mcc > 9999) fail(section + ".mccCategoryMap key is out of range");
    if (!validCategorySet.has(category)) {
      fail(section + ".mccCategoryMap." + mccText + " has unsupported category");
    }
    mccCategoryMap[mccText] = category;
  }

  return {
    schemaVersion: OTA_DATA_SECTION_SCHEMA_VERSION,
    dataVersion: payload.dataVersion,
    mccCategoryMap,
    brandAliases,
    brandRewardCategory,
    plaidCategoryToReward,
    rewardCategoryKeywords,
    validRewardCategories,
  };
}

function assertDomain(value, path) {
  assertPrintableString(value, 4, 253, path);
  if (value !== value.toLowerCase()) fail(path + " must be lowercase");
  if (value.includes("://") || /[/?#@:\s]/.test(value)) {
    fail(path + " must be a bare public hostname without scheme, path, credentials, port, query, or fragment");
  }
  if (BLOCKED_DOMAIN_SUFFIX_PATTERN.test(value) || /^\d+(?:\.\d+){3}$/.test(value)) {
    fail(path + " must be a public DNS hostname");
  }
  const labels = value.split(".");
  if (labels.length < 2 || labels.some((label) => !DOMAIN_LABEL_PATTERN.test(label))) {
    fail(path + " is not a valid DNS hostname");
  }
  if (!/^[a-z]{2,63}$/.test(labels[labels.length - 1])) {
    fail(path + " has an invalid top-level domain");
  }
  return value;
}

function assertCssColor(value, path) {
  assertPrintableString(value, 4, 64, path);
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return value;
  const match = value.match(/^(rgb|rgba)\(([^)]+)\)$/);
  if (!match) fail(path + " must be a hex, rgb(), or rgba() color");
  const parts = match[2].split(",").map((part) => part.trim());
  const expectedParts = match[1] === "rgb" ? 3 : 4;
  if (parts.length !== expectedParts) fail(path + " has the wrong color component count");
  for (let index = 0; index < 3; index += 1) {
    if (!/^\d{1,3}$/.test(parts[index])) fail(path + " RGB components must be integers");
    const component = Number(parts[index]);
    if (component < 0 || component > 255) fail(path + " RGB component is out of range");
  }
  if (expectedParts === 4) {
    if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(parts[3])) fail(path + " alpha component is out of range");
    const alpha = Number(parts[3]);
    if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) fail(path + " alpha component is out of range");
  }
  return value;
}

function assertViewBox(value, path) {
  assertPrintableString(value, 7, 80, path);
  const parts = value.split(/\s+/);
  if (parts.length !== 4) fail(path + " must contain exactly four numbers");
  const numbers = parts.map((part) => Number(part));
  if (numbers.some((number) => !Number.isFinite(number))) fail(path + " must contain finite numbers");
  if (numbers[2] <= 0 || numbers[3] <= 0 || numbers[2] > 4096 || numbers[3] > 4096) {
    fail(path + " dimensions must be positive and no larger than 4096");
  }
  return value;
}

function assertSvgPath(value, maximumLength, path) {
  if (typeof value !== "string" || value.length < 2 || value.length > maximumLength) {
    fail(path + " length is invalid");
  }
  if (
    /[<>"']|url\s*\(|javascript|data:|style|script/i.test(value) ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ||
    !SVG_PATH_PATTERN.test(value)
  ) {
    fail(path + " contains disallowed SVG path content");
  }
  return value;
}

function parseDomainRecord(value, minimum, maximum, path) {
  assertRecord(value, minimum, maximum, path);
  const output = createRecord();
  for (const [identifier, domain] of Object.entries(value)) {
    assertSafeIdentifier(identifier, path + " key");
    output[identifier] = assertDomain(domain, path + "." + identifier);
  }
  return output;
}

function parseBrandAssetRegistryUnsafe(payload) {
  const section = OTA_DATA_SECTION_KEYS.brandAssetRegistry;
  const limits = SECTION_LIMITS.brandAssetRegistry;
  const baseline = OTA_DATA_SECTION_BASELINES.brandAssetRegistry;
  assertSchemaHeader(
    payload,
    [
      "schemaVersion",
      "dataVersion",
      "domains",
      "institutionAliases",
      "domainMetadata",
      "officialIcons",
    ],
    section,
    limits.bytes,
  );
  assertExactKeys(payload.domains, ["merchant", "institution", "issuer", "asset"], section + ".domains");

  const domains = {
    merchant: parseDomainRecord(
      payload.domains.merchant,
      truncationFloor(baseline.merchantDomains),
      limits.merchantDomains,
      section + ".domains.merchant",
    ),
    institution: parseDomainRecord(
      payload.domains.institution,
      truncationFloor(baseline.institutionDomains),
      limits.institutionDomains,
      section + ".domains.institution",
    ),
    issuer: parseDomainRecord(
      payload.domains.issuer,
      truncationFloor(baseline.issuerDomains),
      limits.issuerDomains,
      section + ".domains.issuer",
    ),
    asset: parseDomainRecord(
      payload.domains.asset,
      truncationFloor(baseline.assetDomains),
      limits.assetDomains,
      section + ".domains.asset",
    ),
  };
  const totalDomains = Object.values(domains).reduce((sum, record) => sum + Object.keys(record).length, 0);
  assertCount(totalDomains, 1, limits.totalDomains, section + ".domains total");

  assertRecord(
    payload.institutionAliases,
    truncationFloor(baseline.institutionAliases),
    limits.institutionAliases,
    section + ".institutionAliases",
  );
  const knownInstitutionKeys = new Set([
    ...Object.keys(domains.institution),
    ...Object.keys(domains.issuer),
  ]);
  const institutionAliases = createRecord();
  for (const [alias, target] of Object.entries(payload.institutionAliases)) {
    assertPrintableString(alias, 1, 80, section + ".institutionAliases key");
    assertSafeIdentifier(target, section + ".institutionAliases." + alias);
    if (!knownInstitutionKeys.has(target)) {
      fail(section + ".institutionAliases." + alias + " targets an unknown institution");
    }
    institutionAliases[alias] = target;
  }

  assertRecord(
    payload.domainMetadata,
    truncationFloor(baseline.domainMetadata),
    limits.domainMetadata,
    section + ".domainMetadata",
  );
  const knownDomains = new Set(Object.values(domains).flatMap((record) => Object.values(record)));
  const domainMetadata = createRecord();
  for (const [domain, metadata] of Object.entries(payload.domainMetadata)) {
    assertDomain(domain, section + ".domainMetadata key");
    if (!knownDomains.has(domain)) fail(section + ".domainMetadata contains an unknown domain");
    assertExactKeys(metadata, ["needsLightPlate"], section + ".domainMetadata." + domain);
    if (typeof metadata.needsLightPlate !== "boolean") {
      fail(section + ".domainMetadata." + domain + ".needsLightPlate must be boolean");
    }
    domainMetadata[domain] = { needsLightPlate: metadata.needsLightPlate };
  }

  assertRecord(
    payload.officialIcons,
    truncationFloor(baseline.officialIcons),
    limits.officialIcons,
    section + ".officialIcons",
  );
  const officialIcons = createRecord();
  for (const [identifier, icon] of Object.entries(payload.officialIcons)) {
    assertSafeIdentifier(identifier, section + ".officialIcons key");
    const path = section + ".officialIcons." + identifier;
    assertAllowedKeys(
      icon,
      ["source", "title", "path", "viewBox", "background", "scale"],
      ["fill", "border"],
      path,
    );
    if (!OFFICIAL_ICON_SOURCES.has(icon.source)) fail(path + ".source is unsupported");
    assertPrintableString(icon.title, 1, 120, path + ".title");
    assertSvgPath(icon.path, limits.svgPathLength, path + ".path");
    assertViewBox(icon.viewBox, path + ".viewBox");
    assertCssColor(icon.background, path + ".background");
    if (icon.fill != null) assertCssColor(icon.fill, path + ".fill");
    if (icon.border != null) assertCssColor(icon.border, path + ".border");
    if (typeof icon.scale !== "number" || !Number.isFinite(icon.scale) || icon.scale < 0.25 || icon.scale > 1.25) {
      fail(path + ".scale must be between 0.25 and 1.25");
    }
    officialIcons[identifier] = {
      source: icon.source,
      title: icon.title,
      path: icon.path,
      viewBox: icon.viewBox,
      ...(icon.fill == null ? {} : { fill: icon.fill }),
      background: icon.background,
      ...(icon.border == null ? {} : { border: icon.border }),
      scale: icon.scale,
    };
  }

  return {
    schemaVersion: OTA_DATA_SECTION_SCHEMA_VERSION,
    dataVersion: payload.dataVersion,
    domains,
    institutionAliases,
    domainMetadata,
    officialIcons,
  };
}

function assertIsoDateNotFuture(value, now, path) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(path + " must be an ISO date");
  }
  const timestamp = Date.parse(value + "T00:00:00.000Z");
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    fail(path + " must be a valid calendar date");
  }
  const reference = now instanceof Date ? now : new Date(now || Date.now());
  if (!Number.isFinite(reference.getTime())) fail(path + " validation reference date is invalid");
  const today = Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth(), reference.getUTCDate());
  if (timestamp > today) fail(path + " must not be in the future");
  return value;
}

function assertUniqueStringList(value, minimum, maximum, maximumLength, path) {
  if (!Array.isArray(value)) fail(path + " must be an array");
  assertCount(value.length, minimum, maximum, path);
  const seen = new Set();
  return value.map((entry, index) => {
    assertPrintableString(entry, 1, maximumLength, path + "[" + index + "]");
    const normalized = entry.toLowerCase();
    if (seen.has(normalized)) fail(path + " contains a case-insensitive duplicate");
    seen.add(normalized);
    return entry;
  });
}

function parseIssuerCardPickerUnsafe(payload, options) {
  const section = OTA_DATA_SECTION_KEYS.issuerCardPicker;
  const limits = SECTION_LIMITS.issuerCardPicker;
  const baseline = OTA_DATA_SECTION_BASELINES.issuerCardPicker;
  assertSchemaHeader(
    payload,
    ["schemaVersion", "dataVersion", "lastUpdated", "institutions", "issuers", "popular"],
    section,
    limits.bytes,
  );

  const institutions = assertUniqueStringList(
    payload.institutions,
    truncationFloor(baseline.institutions),
    limits.institutions,
    120,
    section + ".institutions",
  );
  if (institutions[institutions.length - 1] !== "Other") {
    fail(section + ".institutions must place Other last");
  }
  const sortableInstitutions = institutions.slice(0, -1);
  const sortedInstitutions = [...sortableInstitutions].sort((left, right) => left.localeCompare(right));
  if (sortableInstitutions.some((institution, index) => institution !== sortedInstitutions[index])) {
    fail(section + ".institutions must be sorted before Other");
  }
  const institutionSet = new Set(institutions);

  assertRecord(
    payload.issuers,
    truncationFloor(baseline.issuers),
    limits.issuers,
    section + ".issuers",
  );
  const issuers = createRecord();
  const activeCardsByIssuer = new Map();
  const discontinuedCardsByIssuer = new Map();
  let totalCards = 0;
  let totalActiveCards = 0;
  for (const [issuer, entry] of Object.entries(payload.issuers)) {
    assertPrintableString(issuer, 1, 120, section + ".issuers key");
    if (!institutionSet.has(issuer)) fail(section + ".issuers." + issuer + " is not in institutions");
    const entryPath = section + ".issuers." + issuer;
    assertExactKeys(entry, ["personal", "business", "discontinued"], entryPath);
    const personal = assertUniqueStringList(entry.personal, 0, limits.cardsPerBucket, 140, entryPath + ".personal");
    const business = assertUniqueStringList(entry.business, 0, limits.cardsPerBucket, 140, entryPath + ".business");
    const discontinued = assertUniqueStringList(
      entry.discontinued,
      0,
      limits.cardsPerBucket,
      140,
      entryPath + ".discontinued",
    );
    const activeSet = new Set();
    for (const cardName of [...personal, ...business]) {
      const normalized = cardName.toLowerCase();
      if (activeSet.has(normalized)) fail(entryPath + " duplicates a card across personal and business");
      activeSet.add(normalized);
    }
    const discontinuedSet = new Set(discontinued.map((cardName) => cardName.toLowerCase()));
    for (const cardName of activeSet) {
      if (discontinuedSet.has(cardName)) fail(entryPath + " lists an active card as discontinued");
    }
    activeCardsByIssuer.set(issuer, activeSet);
    discontinuedCardsByIssuer.set(issuer, discontinuedSet);
    totalActiveCards += personal.length + business.length;
    totalCards += personal.length + business.length + discontinued.length;
    issuers[issuer] = { personal, business, discontinued };
  }
  assertCount(
    totalActiveCards,
    truncationFloor(baseline.activeCards),
    limits.cards,
    section + ".issuers active cards",
  );
  assertCount(totalCards, 1, limits.cards, section + ".issuers total cards");

  assertRecord(payload.popular, 0, limits.issuers, section + ".popular");
  const popular = createRecord();
  for (const [issuer, cardNames] of Object.entries(payload.popular)) {
    assertPrintableString(issuer, 1, 120, section + ".popular key");
    if (!Object.hasOwn(issuers, issuer)) fail(section + ".popular." + issuer + " has no issuer entry");
    const parsedNames = assertUniqueStringList(
      cardNames,
      1,
      limits.popularPerIssuer,
      140,
      section + ".popular." + issuer,
    );
    const activeSet = activeCardsByIssuer.get(issuer);
    const discontinuedSet = discontinuedCardsByIssuer.get(issuer);
    for (const cardName of parsedNames) {
      const normalized = cardName.toLowerCase();
      if (!activeSet.has(normalized) || discontinuedSet.has(normalized)) {
        fail(section + ".popular." + issuer + " references a missing or discontinued card " + cardName);
      }
    }
    popular[issuer] = parsedNames;
  }

  return {
    schemaVersion: OTA_DATA_SECTION_SCHEMA_VERSION,
    dataVersion: payload.dataVersion,
    lastUpdated: assertIsoDateNotFuture(payload.lastUpdated, options.now, section + ".lastUpdated"),
    institutions,
    issuers,
    popular,
  };
}

function parseWithGuard(parser, payload, options) {
  try {
    return { ok: true, value: parser(payload, options || {}) };
  } catch (error) {
    if (error instanceof OtaDataValidationError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Unexpected validator failure" };
  }
}

export function parseMerchantIdentityRulesPayload(payload) {
  return parseWithGuard(parseMerchantIdentityRulesUnsafe, payload);
}

export function parseBrandAssetRegistryPayload(payload) {
  return parseWithGuard(parseBrandAssetRegistryUnsafe, payload);
}

export function parseIssuerCardPickerPayload(payload, options = {}) {
  return parseWithGuard(parseIssuerCardPickerUnsafe, payload, options);
}

export function parseOtaDataSection(sectionKey, payload, options = {}) {
  switch (sectionKey) {
    case OTA_DATA_SECTION_KEYS.merchantIdentityRules:
      return parseMerchantIdentityRulesPayload(payload);
    case OTA_DATA_SECTION_KEYS.brandAssetRegistry:
      return parseBrandAssetRegistryPayload(payload);
    case OTA_DATA_SECTION_KEYS.issuerCardPicker:
      return parseIssuerCardPickerPayload(payload, options);
    default:
      return { ok: false, error: "Unknown OTA data section " + String(sectionKey) };
  }
}

export function validateMerchantIdentityRulesPayload(payload) {
  return parseMerchantIdentityRulesPayload(payload).ok;
}

export function validateBrandAssetRegistryPayload(payload) {
  return parseBrandAssetRegistryPayload(payload).ok;
}

export function validateIssuerCardPickerPayload(payload, options = {}) {
  return parseIssuerCardPickerPayload(payload, options).ok;
}

export function validateOtaDataSections(catalog, options = {}) {
  if (!isPlainObject(catalog)) {
    return { ok: false, errors: ["Catalog must be a plain object"] };
  }
  const errors = [];
  for (const sectionKey of Object.values(OTA_DATA_SECTION_KEYS)) {
    if (catalog[sectionKey] == null) continue;
    const result = parseOtaDataSection(sectionKey, catalog[sectionKey], options);
    if (!result.ok) errors.push(result.error);
  }
  return { ok: errors.length === 0, errors };
}
