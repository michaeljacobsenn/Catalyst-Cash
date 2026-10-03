import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  isHash,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  canonicalIdleCashBenchmarkValue,
  canonicalRewardsRecordParts,
} from "./catalog-decision-record-values.mjs";
import { buildNonExternalMaintenanceContract } from "./catalog-non-external-maintenance.mjs";
import { auditRecordMaintenanceReclassification } from "./catalog-record-maintenance-reclassification.mjs";
import { readStaticCatalogBinding } from "./catalog-surface-inventory.mjs";
import { buildTypedRecordAdapterAudit } from "./catalog-typed-record-adapters.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REGISTRY_PATH = "catalog/maintenance-surface-registry.json";
const MAINTENANCE_CLASSES = new Set([
  "ASSET",
  "DERIVED_DELIVERY",
  "DETERMINISTIC_POLICY",
  "EDITORIAL_OR_BUSINESS",
  "EXTERNAL_RECORD",
  "INACTIVE_FUTURE",
  "REPLICA",
]);
const RECORD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,255}$/;
const SOURCE_FIELD_PATTERN = /^(?:source|sourceUrl|secondarySource|supportingSources|sources)$/i;
const DATE_FIELD_PATTERN = /^(?:verifiedAt|lastReviewed|reviewedAt|sourcedAt|observedAt)$/i;
const STATUS_FIELD_PATTERN = /^(?:status|evidenceStatus)$/i;
const SOURCE_RULE = "only-when-one-source-does-not-cover-all-required-fields";
const registeredLoaders = new Set();

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function normalizeValue(value) {
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([, child]) => child !== undefined && typeof child !== "function")
      .map(([key, child]) => [key, normalizeValue(child)]));
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    if (value === Number.POSITIVE_INFINITY) return "UNBOUNDED";
    if (value === Number.NEGATIVE_INFINITY) return "NEGATIVE_UNBOUNDED";
    return "NOT_A_NUMBER";
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

function normalizeIdentity(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function identityDiscriminator(value) {
  return sha256Canonical(String(value)).slice(0, 12);
}

function hashIds(ids) {
  return sha256Canonical([...ids].sort());
}

function collectLifecycleHints(value) {
  const sourceUrls = new Set();
  const dates = new Set();
  const statuses = new Set();
  const seen = new Set();

  function visit(current, field = "", depth = 0) {
    if (depth > 16 || current == null) return;
    if (typeof current === "string") {
      if (SOURCE_FIELD_PATTERN.test(field) && /^https:\/\//i.test(current)) sourceUrls.add(current);
      if (DATE_FIELD_PATTERN.test(field)) dates.add(current);
      if (STATUS_FIELD_PATTERN.test(field)) statuses.add(current);
      return;
    }
    if (typeof current !== "object" || seen.has(current)) return;
    seen.add(current);
    if (Array.isArray(current)) {
      current.forEach((child) => visit(child, field, depth + 1));
      return;
    }
    Object.entries(current).forEach(([key, child]) => visit(child, key, depth + 1));
  }

  visit(value);
  return {
    sourceUrls: [...sourceUrls].sort(),
    observedDates: [...dates].sort(),
    statuses: [...statuses].sort(),
  };
}

function makeRecord(recordId, value, options = {}) {
  const normalized = normalizeValue(value);
  return {
    recordId: String(recordId),
    value: normalized,
    lifecycle: collectLifecycleHints(normalized),
    tombstone: options.tombstone === true,
  };
}

function selectorResult(records, exclusions = {}, tombstones = {}) {
  return { records, exclusions, tombstones };
}

function ensureExtensionLoader(root) {
  const loader = pathToFileURL(path.join(root, "scripts/node-extension-loader.mjs")).href;
  if (registeredLoaders.has(loader)) return;
  register(loader, import.meta.url);
  registeredLoaders.add(loader);
}

async function importRootModule(root, relativePath) {
  ensureExtensionLoader(root);
  return import(pathToFileURL(path.join(root, relativePath)).href);
}

function staticBinding(root, componentPath, binding) {
  return readStaticCatalogBinding({ root, componentPath, binding });
}

async function selectAiProviderPricing(root) {
  const module = await importRootModule(root, "worker/src/lib/usageRoi.js");
  const records = Object.entries(module.getAiUsagePricing({})).map(([modelId, pricing]) =>
    makeRecord(`ai-price:${modelId}`, { modelId, ...pricing }));
  return selectorResult(records);
}

async function selectBankProducts(root) {
  const { BANK_CATALOG } = await importRootModule(root, "src/modules/bankCatalog.js");
  const records = [];
  const excluded = [];
  const placeholders = new Set([
    "Other Checking Account",
    "Other Money Market Account",
    "Other Savings Account",
  ]);
  for (const [bank, products] of Object.entries(BANK_CATALOG.banks || {})) {
    for (const accountType of ["checking", "savings"]) {
      for (const product of products?.[accountType] || []) {
        const recordId = `bank-product:${normalizeIdentity(bank)}:${accountType}:${normalizeIdentity(product)}`;
        if (bank === "Other" && placeholders.has(product)) excluded.push(recordId);
        else records.push(makeRecord(recordId, { bank, accountType, product }));
      }
    }
  }
  return selectorResult(records, { "bank-setup-other-placeholders": excluded });
}

async function selectBrandDomains(root) {
  const domains = readJson(root, "catalog/sections/brand-asset-registry.json").domains || {};
  const records = [];
  for (const kind of ["merchant", "institution", "issuer", "asset"]) {
    for (const [key, domain] of Object.entries(domains[kind] || {})) {
      records.push(makeRecord(`brand-domain:${kind}:${key}`, { kind, key, domain }));
    }
  }
  return selectorResult(records);
}

async function selectCancellationLinks(root) {
  const links = staticBinding(root, "src/modules/tabs/renewals/helpers.ts", "CANCELLATION_LINKS");
  return selectorResult(Object.entries(links).map(([alias, url]) =>
    makeRecord(`cancellation:${normalizeIdentity(alias)}:${identityDiscriminator(alias)}`, { alias, url })));
}

async function selectCompetitorClaims(root) {
  const publishedClaims = readJson(root, "catalog/evidence/published-factual-claims.json");
  const declaration = publishedClaims.coverageUnits?.COMPETITOR_REFERENCE_CLAIMS;
  if (!declaration || declaration.coverageUnitCount !== declaration.coverageUnitIds?.length) {
    throw new Error("COMPETITOR_REFERENCE_CLAIMS declared count does not match its id set");
  }
  if (declaration.coverageUnitHash !== hashIds(declaration.coverageUnitIds)) {
    throw new Error("COMPETITOR_REFERENCE_CLAIMS declared hash does not match its id set");
  }

  const claims = [];
  for (const descriptor of publishedClaims.claimShards || []) {
    const shardPath = path.join(root, descriptor.path);
    const shardBytes = fs.readFileSync(shardPath);
    if (sha256Bytes(shardBytes) !== descriptor.sha256) {
      throw new Error(`COMPETITOR_REFERENCE_CLAIMS shard hash drift: ${descriptor.path}`);
    }
    const shard = JSON.parse(shardBytes.toString("utf8"));
    for (const claim of shard.competitorClaims || []) claims.push(claim);
  }

  const records = claims.map((claim) => makeRecord(`claim:${claim.claimId}`, {
    claimId: claim.claimId,
    claimType: claim.claimType,
    claimValue: claim.claimValue,
    officialSourceUrl: claim.officialSourceUrl,
    officialSourceLocator: claim.officialSourceLocator,
    observedAt: claim.observedAt,
    effectiveFrom: claim.effectiveFrom,
    expiresAt: claim.expiresAt,
    status: claim.status,
  }));
  const actualIds = records.map((record) => record.recordId).sort();
  if (JSON.stringify(actualIds) !== JSON.stringify([...declaration.coverageUnitIds].sort())) {
    throw new Error("COMPETITOR_REFERENCE_CLAIMS shard records do not match the declared id set");
  }
  return selectorResult(records);
}

async function selectCurrencies(root) {
  const { CURRENCIES } = await importRootModule(root, "src/modules/currency.js");
  return selectorResult(CURRENCIES.map(({ label: _derivedLabel, ...currency }) =>
    makeRecord(`currency:${currency.code}`, currency)));
}

async function selectFinancialSafetyResources(root) {
  const { FINANCIAL_SAFETY_SUPPORT_RESOURCES } = await importRootModule(
    root,
    "shared/financialSafetySupportResources.js",
  );
  return selectorResult(Object.entries(FINANCIAL_SAFETY_SUPPORT_RESOURCES.US || {}).map(([key, value]) =>
    makeRecord(`safety-resource:US:${key}`, { key, ...value })));
}

async function selectIdleCashPolicy(root) {
  const module = await importRootModule(root, "src/modules/idleCashRatePolicy.js");
  const policy = module.BUNDLED_IDLE_CASH_RATE_POLICY;
  return selectorResult([
    ...policy.benchmarkRates.map((benchmark) =>
      makeRecord(
        "idle-benchmark:marcus:online-savings",
        canonicalIdleCashBenchmarkValue(policy, benchmark),
      )),
    makeRecord("deposit-insurance:US:FDIC", policy.depositInsurance),
  ]);
}

async function selectIssuerBoosts(root) {
  const programs = [
    ["bofa_preferred_rewards", staticBinding(root, "src/modules/issuerBoosts.ts", "BOFA_PREFERRED_REWARDS_TIERS")],
    ["us_bank_smartly", staticBinding(root, "src/modules/issuerBoosts.ts", "US_BANK_SMARTLY_TIERS")],
  ];
  const records = programs.flatMap(([programId, tiers]) => Object.entries(tiers).map(([tierKey, tier]) =>
    makeRecord(`issuer-boost:${programId}:${tierKey}`, { programId, tierKey, ...tier })));
  return selectorResult(records);
}

async function selectLoyaltyPrograms(root) {
  const module = await importRootModule(root, "src/modules/loyaltyProgramCatalog.js");
  const programs = module.getBundledLoyaltyProgramCatalog();
  const records = programs.map((program) => {
    const {
      aliases: _deterministicAliases,
      defaultCentsPerPoint: _valuation,
      logoUrl: _asset,
      ...externalProgram
    } = program;
    return makeRecord(`loyalty-program:${program.id}`, externalProgram);
  });
  return selectorResult(records);
}

async function selectMarketQuickAdd(root) {
  const module = await importRootModule(root, "src/modules/tickerCatalog.js");
  const groups = [
    ["stock", module.POPULAR_STOCKS],
    ["fund", module.POPULAR_FUNDS],
    ["crypto", module.POPULAR_CRYPTO],
  ];
  return selectorResult(groups.flatMap(([assetClass, values]) => values.map((entry) =>
    makeRecord(`market:${assetClass}:${String(entry.symbol).toUpperCase()}`, { assetClass, ...entry }))));
}

async function selectMerchants(root) {
  const module = await importRootModule(root, "src/modules/merchantDatabase.js");
  const merchants = module.getBundledMerchantPayloadEnvelope().payload.MERCHANT_DATABASE;
  return selectorResult(merchants.map(({ color: _presentationColor, ...merchant }) =>
    makeRecord(`merchant:${merchant.id}`, merchant)));
}

async function selectPlaidCostAccess(root) {
  const pricingModule = await importRootModule(root, "worker/src/lib/plaidRoi.js");
  const pricingRecords = Object.entries(pricingModule.getPlaidPricing({})).map(([unitKey, price]) =>
    makeRecord(`plaid-price:${unitKey}`, { unitKey, price }));
  const retiredIncidentIds = ["plaid-incident:KI756737"];
  return selectorResult(
    [
      ...pricingRecords,
      makeRecord(
        retiredIncidentIds[0],
        { knownIssueId: "KI756737", institutionId: "ins_33", status: "retired" },
        { tombstone: true },
      ),
    ],
    {},
    { "retired-plaid-incidents": retiredIncidentIds },
  );
}

async function selectPublicCardIncentives(root) {
  const module = await importRootModule(root, "src/modules/publicCardIncentiveCatalog.js");
  const rows = module.getBundledPublicCardIncentivesPayloadEnvelope().payload.PUBLIC_CARD_INCENTIVES;
  return selectorResult(rows.map((row) => makeRecord(row.id, row)));
}

async function selectPublicOffers(root) {
  const module = await importRootModule(root, "src/modules/publicOffersCatalog.js");
  const rows = module.getBundledPublicOffersPayloadEnvelope().payload.PUBLIC_OFFERS;
  return selectorResult(rows.map((row) => makeRecord(row.id, row)));
}

async function selectPublicWelcomeBonuses(root) {
  const module = await importRootModule(root, "src/modules/publicWelcomeBonusCatalog.js");
  const rows = module.getBundledPublicWelcomeBonusesPayloadEnvelope().payload.PUBLIC_WELCOME_BONUSES;
  const tombstoneIds = [...module.RETIRED_PUBLIC_WELCOME_BONUS_IDS];
  return selectorResult(
    [
      ...rows.map((row) => makeRecord(row.id, row)),
      ...tombstoneIds.map((recordId) => makeRecord(recordId, { id: recordId, status: "retired" }, { tombstone: true })),
    ],
    {},
    { "retired-public-welcome-bonuses": tombstoneIds },
  );
}

async function selectRetirementBenefits(root) {
  const { RETIREMENT_AND_PUBLIC_BENEFIT_POLICY } = await importRootModule(
    root,
    "shared/retirementPublicBenefitPolicy.js",
  );
  return selectorResult(Object.entries(RETIREMENT_AND_PUBLIC_BENEFIT_POLICY.US || {}).map(([key, value]) =>
    makeRecord(`retirement-benefit:US:${key}`, { key, ...value })));
}

async function selectRewardsCatalog(root) {
  const { REWARDS_CATALOG } = await importRootModule(root, "src/modules/rewardsCatalog.js");
  const records = [];
  const excluded = [];
  for (const [cardKey, rules] of Object.entries(REWARDS_CATALOG)) {
    const recordId = `rewards-card:${normalizeIdentity(cardKey)}`;
    if (rules?.abstract === true) {
      excluded.push(recordId);
      continue;
    }
    const { recordValue } = canonicalRewardsRecordParts(REWARDS_CATALOG, cardKey);
    records.push(makeRecord(recordId, recordValue));
  }
  return selectorResult(records, { "abstract-rewards-family-template": excluded });
}

async function selectRotatingCategories(root) {
  const { REWARDS_CATALOG } = await importRootModule(root, "src/modules/rewardsCatalog.js");
  const records = [];
  const excluded = {};
  for (const [cardKey, rules] of Object.entries(REWARDS_CATALOG)) {
    if (rules?.abstract === true) continue;
    const { rotatingCalendar } = canonicalRewardsRecordParts(REWARDS_CATALOG, cardKey);
    if (!rotatingCalendar) continue;
    for (const [quarter, terms] of Object.entries(rotatingCalendar)) {
      const recordId = `rotating:${normalizeIdentity(cardKey)}:${quarter}`;
      if (terms?.status === "tba" && Array.isArray(terms.categories) && terms.categories.length === 0) {
        const cohortId = `unannounced-${quarter.toLowerCase()}-rotating-slots`;
        (excluded[cohortId] ||= []).push(recordId);
      } else {
        records.push(makeRecord(recordId, { cardKey, quarter, ...terms }));
      }
    }
  }
  return selectorResult(records, excluded);
}

async function selectSubscriptionSavingsProviders(root) {
  const { SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG_SEED } = await importRootModule(
    root,
    "worker/src/lib/subscriptionSavingsFoundation.js",
  );
  return selectorResult((SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG_SEED.providers || []).map((provider) =>
    makeRecord(`subscription-provider:${provider.providerId}`, provider)));
}

async function selectTaxPolicyRecords(root) {
  const brackets = staticBinding(root, "src/modules/fire.js", "FEDERAL_BRACKETS_2026");
  const deductions = staticBinding(root, "src/modules/fire.js", "STANDARD_DEDUCTION_2026");
  const stateRates = staticBinding(root, "src/modules/fire.js", "STATE_TAX_RATES");
  const { FINANCIAL_POLICY_CATALOG } = await importRootModule(root, "shared/financialPolicy.js");
  const policy = FINANCIAL_POLICY_CATALOG.US[2026];
  const records = [];
  for (const [filingStatus, values] of Object.entries(brackets)) {
    values.forEach((bracket, index) => records.push(makeRecord(
      `tax:US:2026:federal-bracket:${filingStatus}:${index + 1}`,
      { filingStatus, bracketNumber: index + 1, ...bracket },
    )));
  }
  for (const [filingStatus, deductionCents] of Object.entries(deductions)) {
    records.push(makeRecord(
      `tax:US:2026:standard-deduction:${filingStatus}`,
      { filingStatus, deductionCents },
    ));
  }
  for (const [stateCode, rateBps] of Object.entries(stateRates)) {
    records.push(makeRecord(`tax:US:2026:state-rate:${stateCode}`, { stateCode, rateBps }));
  }
  for (const [family, value] of [
    ["hsa", policy.hsa],
    ["retirement", policy.retirement],
    ["estimated-tax", policy.estimatedTax],
  ]) {
    records.push(makeRecord(`tax:US:2026:policy:${family}`, {
      jurisdiction: policy.jurisdiction,
      taxYear: policy.taxYear,
      verifiedAt: policy.verifiedAt,
      ...value,
    }));
  }
  return selectorResult(records);
}

const SELECTOR_IMPLEMENTATIONS = Object.freeze({
  "ai-provider-pricing-v1": selectAiProviderPricing,
  "bank-products-v1": selectBankProducts,
  "brand-domains-v1": selectBrandDomains,
  "cancellation-links-v1": selectCancellationLinks,
  "competitor-reference-claims-v1": selectCompetitorClaims,
  "currency-reference-v1": selectCurrencies,
  "financial-safety-resources-v1": selectFinancialSafetyResources,
  "idle-cash-policy-v1": selectIdleCashPolicy,
  "issuer-boost-tiers-v1": selectIssuerBoosts,
  "loyalty-programs-v1": selectLoyaltyPrograms,
  "market-quick-add-v1": selectMarketQuickAdd,
  "merchant-database-v1": selectMerchants,
  "plaid-cost-access-v1": selectPlaidCostAccess,
  "public-card-incentives-v1": selectPublicCardIncentives,
  "public-offers-v1": selectPublicOffers,
  "public-welcome-bonuses-v1": selectPublicWelcomeBonuses,
  "retirement-public-benefit-policy-v1": selectRetirementBenefits,
  "rewards-catalog-v1": selectRewardsCatalog,
  "rotating-categories-v1": selectRotatingCategories,
  "subscription-provider-catalog-v1": selectSubscriptionSavingsProviders,
  "tax-policy-records-v1": selectTaxPolicyRecords,
});

function surfaceMap(registry) {
  return new Map((registry.surfaces || []).map((surface) => [surface.surfaceId, surface]));
}

export function deriveExternalRecordRows(registry, selectorResults) {
  const rows = [];
  for (const surface of registry.surfaces || []) {
    if (surface.maintenanceClass !== "EXTERNAL_RECORD") continue;
    const result = selectorResults[surface.recordSelectorId];
    for (const record of result?.records || []) rows.push({ surfaceId: surface.surfaceId, ...record });
  }
  return rows.sort((left, right) =>
    left.surfaceId.localeCompare(right.surfaceId) || left.recordId.localeCompare(right.recordId));
}

function compareCohorts({ selectorId, kind, declared, actual, allowUnpinnedHashes, errors }) {
  const declaredIds = new Set();
  for (const cohort of declared || []) {
    const field = `${selectorId}:${kind}:${cohort.cohortId || "MISSING"}`;
    if (!cohort.cohortId || declaredIds.has(cohort.cohortId)) errors.push(`${field}:DUPLICATE_OR_MISSING_COHORT`);
    declaredIds.add(cohort.cohortId);
    const expectedIds = [...new Set(cohort.recordIds || [])].sort();
    const actualIds = [...new Set(actual?.[cohort.cohortId] || [])].sort();
    if (JSON.stringify(expectedIds) !== JSON.stringify(actualIds)) errors.push(`${field}:RECORD_SET_DRIFT`);
    const actualHash = hashIds(actualIds);
    if (cohort.expectedIdHash == null) {
      if (!allowUnpinnedHashes) errors.push(`${field}:EXPECTED_ID_HASH_REQUIRED`);
    } else if (!isHash(cohort.expectedIdHash) || cohort.expectedIdHash !== actualHash) {
      errors.push(`${field}:ID_HASH_DRIFT`);
    }
  }
  for (const cohortId of Object.keys(actual || {})) {
    if (!declaredIds.has(cohortId)) errors.push(`${selectorId}:${kind}:${cohortId}:UNDECLARED_COHORT`);
  }
}

function validateRegistry({ root, registry, contract, selectorResults, allowUnpinnedHashes, errors }) {
  if (registry.schemaVersion !== 1) errors.push("REGISTRY_SCHEMA_VERSION_UNSUPPORTED");
  if (!registry.recordMetricVersion) errors.push("RECORD_METRIC_VERSION_REQUIRED");
  if (!registry.typedRecordAdapterPinsPath
    || !fs.existsSync(path.join(root, registry.typedRecordAdapterPinsPath))) {
    errors.push("TYPED_RECORD_ADAPTER_PINS_REQUIRED");
  }
  if (!registry.nonExternalMaintenancePoliciesPath
    || !fs.existsSync(path.join(root, registry.nonExternalMaintenancePoliciesPath))) {
    errors.push("NON_EXTERNAL_MAINTENANCE_POLICIES_REQUIRED");
  }
  if (!registry.maintenanceReclassificationPath
    || !fs.existsSync(path.join(root, registry.maintenanceReclassificationPath))) {
    errors.push("MAINTENANCE_RECLASSIFICATION_REQUIRED");
  }
  const surfaces = registry.surfaces || [];
  const ids = surfaces.map((surface) => surface.surfaceId);
  if (new Set(ids).size !== ids.length) errors.push("DUPLICATE_MAINTENANCE_SURFACE_ID");
  if (JSON.stringify(ids) !== JSON.stringify([...ids].sort())) errors.push("MAINTENANCE_SURFACES_MUST_BE_SORTED");
  const contractIds = (contract.surfaces || []).map((surface) => surface.id).sort();
  if (JSON.stringify([...ids].sort()) !== JSON.stringify(contractIds)) errors.push("SURFACE_CONTRACT_MAINTENANCE_REGISTRY_DRIFT");

  const referencedSelectors = new Set();
  for (const surface of surfaces) {
    if (!MAINTENANCE_CLASSES.has(surface.maintenanceClass)) {
      errors.push(`${surface.surfaceId}:UNKNOWN_MAINTENANCE_CLASS`);
      continue;
    }
    if (registry.maintenanceGates?.[surface.maintenanceClass] !== surface.maintenanceGate) {
      errors.push(`${surface.surfaceId}:MAINTENANCE_GATE_MISMATCH`);
    }
    if (surface.maintenanceClass === "EXTERNAL_RECORD") {
      if (!surface.recordSelectorId || !registry.recordSelectors?.[surface.recordSelectorId]) {
        errors.push(`${surface.surfaceId}:RECORD_SELECTOR_REQUIRED`);
      } else {
        if (referencedSelectors.has(surface.recordSelectorId)) errors.push(`${surface.recordSelectorId}:SELECTOR_REUSED`);
        referencedSelectors.add(surface.recordSelectorId);
      }
      if (surface.sourcePolicy?.minimumAuthoritativeSources !== 1) {
        errors.push(`${surface.surfaceId}:SURFACE_SOURCE_MINIMUM_MUST_BE_ONE`);
      }
      if (surface.sourcePolicy?.additionalSourceRule !== SOURCE_RULE) {
        errors.push(`${surface.surfaceId}:SURFACE_ADDITIONAL_SOURCE_RULE_REQUIRED`);
      }
      if (surface.sourcePolicy?.requiredFieldPolicy !== "surface-contract-lifecycle-schema") {
        errors.push(`${surface.surfaceId}:REQUIRED_FIELD_POLICY_INVALID`);
      }
    } else if (surface.recordSelectorId || surface.sourcePolicy) {
      errors.push(`${surface.surfaceId}:NON_EXTERNAL_SURFACE_CANNOT_SELECT_EXTERNAL_RECORDS`);
    }
  }

  for (const [selectorId, selector] of Object.entries(registry.recordSelectors || {})) {
    if (!referencedSelectors.has(selectorId)) errors.push(`${selectorId}:ORPHAN_RECORD_SELECTOR`);
    if (!SELECTOR_IMPLEMENTATIONS[selectorId]) errors.push(`${selectorId}:SELECTOR_IMPLEMENTATION_MISSING`);
    if (!Number.isInteger(selector.expectedCount) || selector.expectedCount < 0) {
      errors.push(`${selectorId}:EXPECTED_COUNT_INVALID`);
    }
    for (const rootDescriptor of selector.roots || []) {
      if (!rootDescriptor.file || !rootDescriptor.binding) errors.push(`${selectorId}:INVALID_ROOT_DESCRIPTOR`);
      else if (!fs.existsSync(path.join(root, rootDescriptor.file))) errors.push(`${selectorId}:ROOT_FILE_MISSING:${rootDescriptor.file}`);
    }
    const result = selectorResults[selectorId];
    if (!result) {
      errors.push(`${selectorId}:SELECTOR_RESULT_MISSING`);
      continue;
    }
    const recordIds = result.records.map((record) => record.recordId).sort();
    if (new Set(recordIds).size !== recordIds.length) errors.push(`${selectorId}:DUPLICATE_RECORD_ID`);
    recordIds.forEach((recordId) => {
      if (!RECORD_ID_PATTERN.test(recordId)) errors.push(`${selectorId}:INVALID_RECORD_ID:${recordId}`);
    });
    if (recordIds.length !== selector.expectedCount) errors.push(`${selectorId}:RECORD_COUNT_DRIFT:${recordIds.length}/${selector.expectedCount}`);
    const actualIdHash = hashIds(recordIds);
    if (selector.expectedIdHash == null) {
      if (!allowUnpinnedHashes) errors.push(`${selectorId}:EXPECTED_ID_HASH_REQUIRED`);
    } else if (!isHash(selector.expectedIdHash) || selector.expectedIdHash !== actualIdHash) {
      errors.push(`${selectorId}:RECORD_ID_HASH_DRIFT`);
    }
    compareCohorts({
      selectorId,
      kind: "exclusion",
      declared: selector.exclusions,
      actual: result.exclusions,
      allowUnpinnedHashes,
      errors,
    });
    compareCohorts({
      selectorId,
      kind: "tombstone",
      declared: selector.tombstones,
      actual: result.tombstones,
      allowUnpinnedHashes,
      errors,
    });
    const tombstoneIds = new Set(Object.values(result.tombstones || {}).flat());
    for (const tombstoneId of tombstoneIds) {
      const row = result.records.find((record) => record.recordId === tombstoneId);
      if (!row || row.tombstone !== true) errors.push(`${selectorId}:TOMBSTONE_ROW_MISSING:${tombstoneId}`);
    }
  }
}

export function validateCatalogRecordResults({
  root = DEFAULT_ROOT,
  registry,
  contract,
  selectorResults,
  allowUnpinnedHashes = false,
}) {
  const errors = [];
  validateRegistry({ root, registry, contract, selectorResults, allowUnpinnedHashes, errors });
  const rows = deriveExternalRecordRows(registry, selectorResults);
  const globalIds = new Map();
  for (const row of rows) {
    const prior = globalIds.get(row.recordId);
    if (prior) errors.push(`GLOBAL_RECORD_ID_COLLISION:${row.recordId}:${prior}:${row.surfaceId}`);
    else globalIds.set(row.recordId, row.surfaceId);
  }
  return { errors: [...new Set(errors)].sort(), rows };
}

export async function extractCatalogRecordSelectors({ root = DEFAULT_ROOT } = {}) {
  const registry = readJson(root, DEFAULT_REGISTRY_PATH);
  const selectorResults = {};
  const errors = [];
  for (const selectorId of Object.keys(registry.recordSelectors || {}).sort()) {
    const implementation = SELECTOR_IMPLEMENTATIONS[selectorId];
    if (!implementation) continue;
    try {
      selectorResults[selectorId] = await implementation(root);
    } catch (error) {
      errors.push(`${selectorId}:SELECTOR_FAILED:${String(error?.message || error)}`);
      selectorResults[selectorId] = selectorResult([]);
    }
  }
  return { registry, selectorResults, errors };
}

function selectorPins(registry, selectorResults) {
  return Object.fromEntries(Object.keys(registry.recordSelectors || {}).sort().map((selectorId) => {
    const result = selectorResults[selectorId] || selectorResult([]);
    const selector = registry.recordSelectors[selectorId];
    return [selectorId, {
      expectedCount: result.records.length,
      expectedIdHash: hashIds(result.records.map((record) => record.recordId)),
      exclusions: Object.fromEntries((selector.exclusions || []).map((cohort) => [
        cohort.cohortId,
        hashIds(result.exclusions?.[cohort.cohortId] || []),
      ])),
      tombstones: Object.fromEntries((selector.tombstones || []).map((cohort) => [
        cohort.cohortId,
        hashIds(result.tombstones?.[cohort.cohortId] || []),
      ])),
    }];
  }));
}

export async function buildCatalogRecordCensus({
  root = DEFAULT_ROOT,
  allowUnpinnedHashes = false,
} = {}) {
  const { registry, selectorResults, errors: extractionErrors } = await extractCatalogRecordSelectors({ root });
  const contract = readJson(root, registry.surfaceContractPath);
  const maintenanceReclassification = await auditRecordMaintenanceReclassification({ root, registry, selectorResults });
  const validation = validateCatalogRecordResults({
    root,
    registry,
    contract,
    selectorResults,
    allowUnpinnedHashes,
  });
  const nonExternalMaintenance = buildNonExternalMaintenanceContract({
    root,
    registry,
    contract,
  });
  const typedAdapterPins = readJson(root, registry.typedRecordAdapterPinsPath);
  const typedAdapterAudit = buildTypedRecordAdapterAudit({
    records: validation.rows,
    pins: typedAdapterPins,
    externalSurfaceIds: (registry.surfaces || [])
      .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
      .map((surface) => surface.surfaceId),
  });
  const rows = validation.rows.map(({ value, ...record }) => ({
    ...record,
    valueHash: sha256Canonical(value),
  }));
  const classCounts = Object.fromEntries([...MAINTENANCE_CLASSES].sort().map((maintenanceClass) => [
    maintenanceClass,
    (registry.surfaces || []).filter((surface) => surface.maintenanceClass === maintenanceClass).length,
  ]));
  const surfaceById = surfaceMap(registry);
  const surfaceSummaries = Object.values(selectorResults).length === 0 ? [] : Object.entries(selectorResults)
    .map(([selectorId, result]) => {
      const surface = [...surfaceById.values()].find((candidate) => candidate.recordSelectorId === selectorId);
      const surfaceRows = rows.filter((row) => row.surfaceId === surface?.surfaceId);
      return {
        surfaceId: surface?.surfaceId || null,
        selectorId,
        recordCount: surfaceRows.length,
        recordIdHash: hashIds(surfaceRows.map((row) => row.recordId)),
        recordValueHash: sha256Canonical(surfaceRows.map((row) => [row.recordId, row.valueHash])),
        exclusionCount: Object.values(result.exclusions || {}).flat().length,
        tombstoneCount: Object.values(result.tombstones || {}).flat().length,
      };
    })
    .sort((left, right) => String(left.surfaceId).localeCompare(String(right.surfaceId)));
  const recordIdHash = hashIds(rows.map((row) => `${row.surfaceId}:${row.recordId}`));
  const recordValueHash = sha256Canonical(rows.map((row) => [row.surfaceId, row.recordId, row.valueHash]));
  const contractHash = sha256Canonical({
    recordMetricVersion: registry.recordMetricVersion,
    registryVersion: registry.registryVersion,
    maintenanceRegistryHash: sha256Canonical(registry),
    surfaceContractHash: sha256Canonical(contract),
    typedAdapterContractHash: typedAdapterAudit.contractHash,
    nonExternalMaintenanceContractHash: nonExternalMaintenance.contractHash,
    maintenanceReclassificationHash: maintenanceReclassification.mappingCanonicalHash,
    surfaceSummaries,
  });
  const errors = [...new Set([
    ...extractionErrors,
    ...validation.errors,
    ...typedAdapterAudit.errors,
    ...nonExternalMaintenance.errors,
    ...maintenanceReclassification.errors,
  ])].sort();
  return {
    schemaVersion: 1,
    recordMetricVersion: registry.recordMetricVersion,
    registryVersion: registry.registryVersion,
    surfaceCount: registry.surfaces.length,
    maintenanceClassSurfaceCounts: classCounts,
    externalRecordSurfaceCount: classCounts.EXTERNAL_RECORD,
    externalRecordDenominator: rows.length,
    recordIdHash,
    recordValueHash,
    contractHash,
    typedAdapterContractHash: typedAdapterAudit.contractHash,
    typedAdapterSurfaceSummaries: typedAdapterAudit.surfaceSummaries,
    nonExternalMaintenanceContractHash: nonExternalMaintenance.contractHash,
    nonExternalMaintenanceSurfaceCount: nonExternalMaintenance.surfaceCount,
    nonExternalPolicyConfiguredSurfaceCount: nonExternalMaintenance.policyConfiguredSurfaceCount,
    nonExternalMaintenanceClassSummaries: nonExternalMaintenance.classSummaries,
    nonExternalMaintenanceSurfaceSummaries: nonExternalMaintenance.surfaceSummaries,
    maintenanceReclassification,
    surfaceSummaries,
    records: rows,
    pins: selectorPins(registry, selectorResults),
    errors,
  };
}

function summaryForCli(census, includePins) {
  const summary = {
    schemaVersion: census.schemaVersion,
    recordMetricVersion: census.recordMetricVersion,
    registryVersion: census.registryVersion,
    surfaceCount: census.surfaceCount,
    maintenanceClassSurfaceCounts: census.maintenanceClassSurfaceCounts,
    externalRecordSurfaceCount: census.externalRecordSurfaceCount,
    externalRecordDenominator: census.externalRecordDenominator,
    recordIdHash: census.recordIdHash,
    recordValueHash: census.recordValueHash,
    contractHash: census.contractHash,
    typedAdapterContractHash: census.typedAdapterContractHash,
    typedAdapterSurfaceSummaries: census.typedAdapterSurfaceSummaries,
    nonExternalMaintenanceContractHash: census.nonExternalMaintenanceContractHash,
    nonExternalMaintenanceSurfaceCount: census.nonExternalMaintenanceSurfaceCount,
    nonExternalPolicyConfiguredSurfaceCount: census.nonExternalPolicyConfiguredSurfaceCount,
    nonExternalMaintenanceClassSummaries: census.nonExternalMaintenanceClassSummaries,
    nonExternalMaintenanceSurfaceSummaries: census.nonExternalMaintenanceSurfaceSummaries,
    maintenanceReclassification: census.maintenanceReclassification,
    surfaceSummaries: census.surfaceSummaries,
    errors: census.errors,
  };
  if (includePins) summary.pins = census.pins;
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const allowUnpinnedHashes = process.argv.includes("--allow-unpinned");
  const includePins = process.argv.includes("--pins");
  const census = await buildCatalogRecordCensus({ allowUnpinnedHashes });
  process.stdout.write(`${JSON.stringify(summaryForCli(census, includePins), null, 2)}\n`);
  if (census.errors.length > 0) process.exitCode = 1;
}
