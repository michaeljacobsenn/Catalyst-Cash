import {
  ARTIFACT_KEYS,
  CATALOG_MAINTENANCE_ADAPTER_GROUPS,
  CATALOG_MAINTENANCE_ADAPTER_SCHEMA_VERSION,
  CATALOG_MAINTENANCE_STATUSES,
  GROUP_VALUES,
  STATUS_VALUES,
  exactKeys,
  freezeArtifacts,
  isCanonicalIso,
  isHash,
  isNonBlank,
  isPlainObject,
  makeCheck,
  sha256Canonical,
  validateAdapterChecks,
  validateArtifact,
} from "./catalog-maintenance-adapter-contracts.mjs";
import { evaluateAdapterEvidence } from "./catalog-maintenance-adapter-groups.mjs";
import {
  CATALOG_MAINTENANCE_ADAPTER_VERSION,
  isResolvedCatalogMaintenanceLedgerEvidence,
} from "./catalog-maintenance-ledger-resolution.mjs";

export {
  CATALOG_MAINTENANCE_ADAPTER_GROUPS,
  CATALOG_MAINTENANCE_ADAPTER_SCHEMA_VERSION,
  CATALOG_MAINTENANCE_STATUSES,
};

const CURRENTNESS_KEYS = [
  "publicationId", "surfaceId", "contractCanonicalHash", "contractBytesHash",
  "censusCanonicalHash", "censusBytesHash", "inventoryHash",
  "coverageExportBytesHash", "appSnapshotCommit", "promotedManifestBytesHash",
  "releaseId", "evidenceHash", "publishedAt", "verifiedAt", "verifiedBy",
  "publicationArtifact", "verificationArtifact",
];
const TRUSTED_CURRENTNESS_RESOLVER = "catalog-control-ledger-v1";

function inventoryChecks(surface, censusSurface) {
  const inventory = censusSurface?.inventoryMetric;
  const signalCount = inventory?.signalCount;
  const entityCount = inventory?.entityCount;
  const collisionCount = inventory?.identityCollisionCount;
  const expectedSignalCount = Number.isSafeInteger(censusSurface?.signalCount)
    ? censusSurface.signalCount
    : Array.isArray(censusSurface?.signals)
      ? censusSurface.signals.length
      : null;
  const collisionMetricValid =
    Number.isSafeInteger(collisionCount) &&
    collisionCount >= 0 &&
    isHash(inventory?.identityCollisionHash);
  return [
    makeCheck({
      id: "semantic-inventory-present",
      group: "inventory",
      passed:
        censusSurface?.id === surface.id &&
        Number.isSafeInteger(signalCount) &&
        Number.isSafeInteger(expectedSignalCount) &&
        signalCount === expectedSignalCount &&
        Number.isSafeInteger(entityCount) &&
        entityCount > 0 &&
        isHash(inventory?.entityHash) &&
        isHash(inventory?.valueHash),
      failureCode: "SEMANTIC_INVENTORY_MISSING_OR_MISMATCHED",
      detail: `Expected ${String(expectedSignalCount)} census signal(s); census reports ${String(signalCount)} and ${String(entityCount)} semantic entities.`,
    }),
    makeCheck({
      id: "semantic-identity-collision-metric",
      group: "inventory",
      passed: collisionMetricValid,
      failureCode: "SEMANTIC_IDENTITY_COLLISION_METRIC_MISSING",
      detail: "A hashed, nonnegative identity-collision metric is mandatory.",
    }),
    makeCheck({
      id: "semantic-identity-collision-free",
      group: "inventory",
      passed: collisionMetricValid && collisionCount === 0,
      failureCode: "SEMANTIC_IDENTITY_COLLISION",
      detail: `Semantic inventory reports ${String(collisionCount)} identity collision(s).`,
    }),
  ];
}

const ADAPTER_SPECS = [
  ["AI_PROVIDER_AND_PRICING_CATALOG", "provider-model-price-and-routing-parity", ["external-source-lifecycle", "delivery-parity"]],
  ["APP_RUNTIME_CONFIG", "client-worker-config-schema-and-copy-parity", ["business-parity-approval", "delivery-parity"]],
  ["BANK_CATALOG", "official-bank-product-inventory", ["external-source-lifecycle", "delivery-parity"]],
  ["BRAND_ASSET_REGISTRY", "deterministic-brand-config-and-asset-parity", ["business-parity-approval", "assets", "delivery-parity"]],
  ["CANCELLATION_LINKS", "redirect-brand-action-validation", ["derived-telemetry-fixtures", "delivery-parity"]],
  ["CARD_ART", "asset-byte-dimension-and-identity", ["external-source-lifecycle", "assets", "delivery-parity"]],
  ["CARD_PRODUCT_VISUAL_THEMES", "theme-identity-and-contrast-review", ["business-parity-approval", "assets", "delivery-parity"]],
  ["CATALOG_ENDPOINT_ALLOWLIST", "surface-contract-and-delivery-parity", ["delivery-parity"]],
  ["CATALOG_SOURCE_COVERAGE_BASELINE", "source-coverage-regression-baseline", ["derived-telemetry-fixtures", "delivery-parity"]],
  ["COMPETITOR_REFERENCE_CLAIMS", "competitor-reference-claim-source-and-delivery", ["external-source-lifecycle", "delivery-parity"]],
  ["CURRENCY_REFERENCE_DATA", "iso-currency-and-cross-runtime-parity", ["external-source-lifecycle", "delivery-parity"]],
  ["FINANCIAL_GUIDANCE_POLICY", "approved-threshold-and-taxonomy-regression", ["business-parity-approval", "delivery-parity"]],
  ["FINANCIAL_SAFETY_SUPPORT_RESOURCES", "official-support-resource-lifecycle-and-delivery", ["external-source-lifecycle", "delivery-parity"]],
  ["HARDCODED_APP_FACTUAL_CLAIMS", "hardcoded-app-factual-claims-parity", ["delivery-parity"]],
  ["IDLE_CASH_RATE_POLICY", "rate-balance-fdic-relational-terms", ["external-source-lifecycle", "delivery-parity"]],
  ["INSTITUTION_IDENTITY_ALIASES", "alias-collision-telemetry-and-parity", ["derived-telemetry-fixtures", "delivery-parity"], { telemetryRequired: true }],
  ["ISSUER_BOOST_PROGRAMS", "issuer-boost-tier-and-eligibility", ["external-source-lifecycle", "delivery-parity"]],
  ["ISSUER_CARD_PICKER", "adopted-card-inventory-evaluation-and-delivery-parity", ["business-parity-approval", "delivery-parity"]],
  ["LEGACY_MERCHANT_CATEGORY_MAP", "legacy-map-parity-and-regression", ["derived-telemetry-fixtures", "delivery-parity"]],
  ["LOYALTY_PROGRAM_LOGO_ASSETS", "asset-byte-and-identity-parity", ["external-source-lifecycle", "assets", "delivery-parity"]],
  ["LOYALTY_PROGRAMS", "program-transfer-expiry-terms", ["external-source-lifecycle", "delivery-parity"]],
  ["MARKET_QUICK_ADD_UNIVERSE", "listing-symbol-name-and-lifecycle", ["external-source-lifecycle", "delivery-parity"]],
  ["MERCHANT_DATABASE", "deterministic-merchant-config-and-delivery-parity", ["business-parity-approval", "delivery-parity"]],
  ["MERCHANT_IDENTITY_RULES", "identity-collision-regression", ["derived-telemetry-fixtures", "delivery-parity"], { telemetryRequired: true }],
  ["NEGOTIATION_TEMPLATES", "cited-claim-and-copy-review", ["business-parity-approval", "delivery-parity"]],
  ["PLAID_COST_AND_ACCESS_POLICY", "vendor-price-limit-and-refresh-parity", ["external-source-lifecycle", "delivery-parity"]],
  ["PLAN_CATALOG", "approved-business-config-parity", ["business-parity-approval", "delivery-parity"], { billingParity: true }],
  ["PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY", "approved-privacy-policy-implementation-and-delivery-parity", ["business-parity-approval", "delivery-parity"]],
  ["PUBLISHED_PRODUCT_AND_POLICY_CLAIMS", "published-product-policy-delivery-parity", ["delivery-parity"]],
  ["PUBLIC_CARD_INCENTIVES", "incentive-qualification-and-lifecycle", ["external-source-lifecycle", "delivery-parity"]],
  ["PUBLIC_OFFERS", "offer-terms-and-lifecycle", ["external-source-lifecycle", "delivery-parity"]],
  ["PUBLIC_WELCOME_BONUSES", "welcome-bonus-relational-terms", ["external-source-lifecycle", "delivery-parity"]],
  ["RECURRING_DETECTION_POLICY", "telemetry-backed-cadence-regression", ["derived-telemetry-fixtures", "delivery-parity"], { telemetryRequired: true }],
  ["RETIREMENT_AND_PUBLIC_BENEFIT_POLICY", "retirement-public-benefit-effective-date-validation", ["external-source-lifecycle", "delivery-parity"]],
  ["REWARDS_CATALOG", "scoped-financial-terms", ["external-source-lifecycle", "delivery-parity"]],
  ["ROTATING_CATEGORIES", "quarter-lifecycle-state-machine", ["external-source-lifecycle", "delivery-parity"]],
  ["SETUP_DEFAULT_REGISTRY", "default-provenance-and-safety-review", ["business-parity-approval", "delivery-parity"]],
  ["SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG", "provider-claim-evidence-and-lifecycle", ["external-source-lifecycle", "derived-telemetry-fixtures", "delivery-parity"]],
  ["TAX_POLICY_TABLES", "tax-year-jurisdiction-and-effective-date-validation", ["external-source-lifecycle", "delivery-parity"]],
  ["VALUATIONS", "valuation-methodology-review", ["business-parity-approval", "delivery-parity"]],
  ["VALUATIONS_METADATA", "valuation-metadata-parity", ["derived-telemetry-fixtures", "delivery-parity"]],
];

export const CATALOG_MAINTENANCE_ADAPTER_COUNT = ADAPTER_SPECS.length;

function freezeDefinition([surfaceId, adapter, groups, requirements = {}]) {
  const definition = {
    surfaceId,
    adapter,
    groups: Object.freeze([...groups]),
    requirements: Object.freeze({
      telemetryRequired: requirements.telemetryRequired === true,
      telemetryMinimumSamples: requirements.telemetryRequired === true ? 25 : 0,
      telemetryMaximumAgeDays: requirements.telemetryRequired === true ? 7 : 0,
      telemetryMaximumWindowDays: requirements.telemetryRequired === true ? 31 : 0,
      billingParity: requirements.billingParity === true,
    }),
    evaluate(context) {
      return evaluateAdapterEvidence({ ...context, definition });
    },
  };
  return Object.freeze(definition);
}

export const MAINTENANCE_ADAPTER_REGISTRY = Object.freeze(Object.fromEntries(
  ADAPTER_SPECS.map((spec) => {
    const definition = freezeDefinition(spec);
    return [definition.adapter, definition];
  }),
));

export function validateMaintenanceAdapterRegistry(
  contract,
  registry = MAINTENANCE_ADAPTER_REGISTRY,
) {
  const errors = [];
  const surfaces = Array.isArray(contract?.surfaces) ? contract.surfaces : [];
  const definitions = isPlainObject(registry) ? Object.values(registry) : [];
  if (surfaces.length !== CATALOG_MAINTENANCE_ADAPTER_COUNT) {
    errors.push(`CONTRACT_SURFACE_COUNT_EXPECTED_${CATALOG_MAINTENANCE_ADAPTER_COUNT}_GOT_${surfaces.length}`);
  }
  if (definitions.length !== CATALOG_MAINTENANCE_ADAPTER_COUNT) {
    errors.push(`ADAPTER_COUNT_EXPECTED_${CATALOG_MAINTENANCE_ADAPTER_COUNT}_GOT_${definitions.length}`);
  }
  const surfaceIds = new Set();
  const adapterNames = new Set();
  for (const [index, surface] of surfaces.entries()) {
    if (!isNonBlank(surface?.id, 192)) errors.push(`CONTRACT_SURFACE_${index}_ID_INVALID`);
    if (surfaceIds.has(surface?.id)) errors.push(`CONTRACT_SURFACE_DUPLICATE_${surface.id}`);
    surfaceIds.add(surface?.id);
    if (!isNonBlank(surface?.maintenanceAdapter, 192)) {
      errors.push(`CONTRACT_SURFACE_${surface?.id || index}_ADAPTER_INVALID`);
    }
  }
  for (const [key, definition] of Object.entries(isPlainObject(registry) ? registry : {})) {
    if (!isPlainObject(definition)) {
      errors.push(`ADAPTER_DEFINITION_INVALID_${key}`);
      continue;
    }
    if (key !== definition.adapter) errors.push(`ADAPTER_KEY_MISMATCH_${key}`);
    if (adapterNames.has(definition.adapter)) errors.push(`ADAPTER_NAME_DUPLICATE_${definition.adapter}`);
    adapterNames.add(definition.adapter);
    if (!surfaceIds.has(definition.surfaceId)) errors.push(`ADAPTER_SURFACE_UNKNOWN_${definition.surfaceId}`);
    if (typeof definition.evaluate !== "function") errors.push(`ADAPTER_NOT_EXECUTABLE_${key}`);
    if (!Array.isArray(definition.groups) || definition.groups.length === 0) {
      errors.push(`ADAPTER_GROUPS_MISSING_${key}`);
    } else {
      for (const group of definition.groups) {
        if (!GROUP_VALUES.has(group)) errors.push(`ADAPTER_GROUP_UNKNOWN_${key}_${group}`);
      }
    }
  }
  for (const surface of surfaces) {
    const definition = registry?.[surface.maintenanceAdapter];
    if (!definition) errors.push(`SURFACE_ADAPTER_MISSING_${surface.id}_${surface.maintenanceAdapter}`);
    else if (definition.surfaceId !== surface.id) {
      errors.push(`SURFACE_ADAPTER_MISMATCH_${surface.id}_${definition.surfaceId}`);
    }
  }
  return Object.freeze({
    ok: errors.length === 0,
    count: definitions.length,
    errors: Object.freeze([...new Set(errors)].sort()),
  });
}

function migrationResult(surface, adapter, code, detail) {
  return Object.freeze({
    schemaVersion: CATALOG_MAINTENANCE_ADAPTER_SCHEMA_VERSION,
    surfaceId: surface?.id || "UNKNOWN",
    adapter: adapter || surface?.maintenanceAdapter || "UNKNOWN",
    groups: Object.freeze([]),
    status: CATALOG_MAINTENANCE_STATUSES.MIGRATION_REQUIRED,
    executable: false,
    current: false,
    evidenceHash: sha256Canonical({}),
    checks: Object.freeze([]),
    promotionChecks: Object.freeze([]),
    evidence: Object.freeze([]),
    errors: Object.freeze([Object.freeze({ code, detail })]),
  });
}

function validateVerifiedCurrentness({
  publication,
  surface,
  evidenceHash,
  expectedContractCanonicalHash,
  expectedContractBytesHash,
  expectedCensusCanonicalHash,
  expectedCensusBytesHash,
  expectedInventoryHash,
  expectedPromotedRelease,
}) {
  if (publication == null) {
    return {
      status: CATALOG_MAINTENANCE_STATUSES.REVIEW_READY,
      checks: [makeCheck({
        id: "verified-published-currentness",
        group: "promotion",
        gate: "promotion",
        passed: false,
        failureCode: "VERIFIED_CURRENTNESS_PUBLICATION_PENDING",
        detail: "Adapter evidence passed; a separately resolved ledger publication is still required.",
      })],
    };
  }
  const errors = [];
  if (isPlainObject(publication) && exactKeys(publication, CURRENTNESS_KEYS)) {
    validateArtifact(publication.publicationArtifact, "publicationArtifact", errors);
    validateArtifact(publication.verificationArtifact, "verificationArtifact", errors);
    if (!isNonBlank(publication.publicationId, 192)) errors.push("publicationId:INVALID");
    if (publication.surfaceId !== surface.id) errors.push("surfaceId:MISMATCH");
    if (publication.contractCanonicalHash !== expectedContractCanonicalHash || !isHash(expectedContractCanonicalHash)) {
      errors.push("contractCanonicalHash:MISMATCH");
    }
    if (publication.contractBytesHash !== expectedContractBytesHash || !isHash(expectedContractBytesHash)) {
      errors.push("contractBytesHash:MISMATCH");
    }
    if (publication.censusCanonicalHash !== expectedCensusCanonicalHash || !isHash(expectedCensusCanonicalHash)) {
      errors.push("censusCanonicalHash:MISMATCH");
    }
    if (publication.censusBytesHash !== expectedCensusBytesHash || !isHash(expectedCensusBytesHash)) {
      errors.push("censusBytesHash:MISMATCH");
    }
    if (publication.inventoryHash !== expectedInventoryHash || !isHash(expectedInventoryHash)) {
      errors.push("inventoryHash:MISMATCH");
    }
    if (publication.evidenceHash !== evidenceHash) errors.push("evidenceHash:MISMATCH");
    for (const key of [
      "coverageExportBytesHash", "appSnapshotCommit", "promotedManifestBytesHash", "releaseId",
    ]) {
      if (publication[key] !== expectedPromotedRelease?.[key]) errors.push(`${key}:MISMATCH`);
    }
    if (!isCanonicalIso(publication.publishedAt) || !isCanonicalIso(publication.verifiedAt)
      || Date.parse(publication.publishedAt) > Date.parse(publication.verifiedAt)) {
      errors.push("currentnessTemporalOrder:INVALID");
    }
    if (publication.verifiedBy !== TRUSTED_CURRENTNESS_RESOLVER) errors.push("verifiedBy:UNTRUSTED_RESOLVER");
    if (publication.publicationArtifact?.subject !== `${surface.id}/currentness-publication`) {
      errors.push("publicationArtifact.subject:MISMATCH");
    }
    if (publication.verificationArtifact?.subject !== `${surface.id}/currentness-verification`) {
      errors.push("verificationArtifact.subject:MISMATCH");
    }
  } else {
    errors.push(`publication:KEYS_MUST_BE_${[...CURRENTNESS_KEYS].sort().join("+")}`);
  }
  const artifacts = [publication?.publicationArtifact, publication?.verificationArtifact]
    .filter((artifact) => isPlainObject(artifact) && exactKeys(artifact, ARTIFACT_KEYS));
  const passed = errors.length === 0;
  return {
    status: passed ? CATALOG_MAINTENANCE_STATUSES.FULL_PASS : CATALOG_MAINTENANCE_STATUSES.BLOCKED,
    checks: [makeCheck({
      id: "verified-published-currentness",
      group: "promotion",
      gate: "promotion",
      passed,
      failureCode: "VERIFIED_CURRENTNESS_PUBLICATION_INVALID",
      detail: passed
        ? `Resolved ledger publication ${publication.publicationId} matches all accepted hashes.`
        : errors.slice(0, 12).join("; "),
      artifacts,
    })],
  };
}

export function evaluateCatalogMaintenanceSurface({
  surface,
  censusSurface,
  definition,
  asOf,
  expectedContractCanonicalHash,
  expectedContractBytesHash,
  expectedCensusCanonicalHash,
  expectedCensusBytesHash,
  expectedInventoryHash,
  expectedCensusGraphHash,
  expectedPromotedRelease,
  ledgerResolution,
} = {}) {
  if (!isPlainObject(surface) || !isPlainObject(definition)) {
    return migrationResult(surface, definition?.adapter, "ADAPTER_CONTEXT_INVALID", "Surface and adapter definition are required.");
  }
  if (definition.surfaceId !== surface.id || definition.adapter !== surface.maintenanceAdapter) {
    return migrationResult(surface, definition.adapter, "ADAPTER_BINDING_MISMATCH", "Adapter definition does not match the surface contract binding.");
  }
  if (typeof definition.evaluate !== "function") {
    return migrationResult(surface, definition.adapter, "ADAPTER_NOT_EXECUTABLE", "Adapter evaluate function is missing.");
  }
  if (!isResolvedCatalogMaintenanceLedgerEvidence(ledgerResolution)) {
    return migrationResult(
      surface,
      definition.adapter,
      "LEDGER_RESOLUTION_REQUIRED",
      "Only a hash-read, typed, resolver-created immutable ledger resolution can be evaluated.",
    );
  }
  if (
    ledgerResolution.contractCanonicalHash !== expectedContractCanonicalHash
    || ledgerResolution.contractBytesHash !== expectedContractBytesHash
    || ledgerResolution.censusCanonicalHash !== expectedCensusCanonicalHash
    || ledgerResolution.censusBytesHash !== expectedCensusBytesHash
    || ledgerResolution.inventoryHash !== expectedInventoryHash
    || ledgerResolution.censusGraphHash !== expectedCensusGraphHash
  ) {
    return migrationResult(
      surface,
      definition.adapter,
      "LEDGER_RESOLUTION_BINDING_MISMATCH",
      "Ledger resolution does not match the expected contract or semantic inventory.",
    );
  }
  const binding = ledgerResolution.surfaceBindings?.find((entry) => entry.surfaceId === surface.id);
  if (
    binding?.adapter !== definition.adapter
    || binding?.adapterVersion !== CATALOG_MAINTENANCE_ADAPTER_VERSION
    || binding?.upkeepExecutor !== surface.execution?.upkeepExecutor
    || binding?.expansionExecutor !== surface.execution?.expansionExecutor
    || binding?.aiResearchPolicy !== surface.execution?.aiResearchPolicy
    || binding?.closurePolicy !== surface.execution?.closurePolicy
    || binding?.activationPolicy !== surface.execution?.activationPolicy
    || binding?.coverageUnitCount !== censusSurface?.coverageUnitCount
    || binding?.coverageUnitHash !== censusSurface?.coverageUnitHash
    || JSON.stringify(binding?.coverageUnitIds) !== JSON.stringify(censusSurface?.coverageUnitIds)
    || sha256Canonical(binding?.coverageUnitIds) !== binding?.coverageUnitHash
    || binding?.factUnitCount !== censusSurface?.factUnitCount
    || binding?.factUnitHash !== censusSurface?.factUnitHash
    || JSON.stringify(binding?.factUnitIds) !== JSON.stringify(censusSurface?.factUnitIds)
    || binding?.assetUnitCount !== censusSurface?.assetUnitCount
    || binding?.assetUnitHash !== censusSurface?.assetUnitHash
    || JSON.stringify(binding?.assetUnitIds) !== JSON.stringify(censusSurface?.assetUnitIds)
    || ledgerResolution.coverageExportBytesHash !== expectedPromotedRelease?.coverageExportBytesHash
    || ledgerResolution.appSnapshotCommit !== expectedPromotedRelease?.appSnapshotCommit
    || ledgerResolution.promotedManifestBytesHash !== expectedPromotedRelease?.promotedManifestBytesHash
    || ledgerResolution.releaseId !== expectedPromotedRelease?.releaseId
  ) {
    return migrationResult(
      surface,
      definition.adapter,
      "LEDGER_EXECUTION_BINDING_MISMATCH",
      "Ledger resolution does not match the surface adapter and cost-control execution policy.",
    );
  }
  const evaluatedSurface = {
    ...surface,
    coverageUnitCount: censusSurface?.coverageUnitCount,
    coverageUnitHash: censusSurface?.coverageUnitHash,
    coverageUnitIds: censusSurface?.coverageUnitIds,
    factUnitCount: censusSurface?.factUnitCount,
    factUnitHash: censusSurface?.factUnitHash,
    factUnitIds: censusSurface?.factUnitIds,
    assetUnitCount: censusSurface?.assetUnitCount,
    assetUnitHash: censusSurface?.assetUnitHash,
    assetUnitIds: censusSurface?.assetUnitIds,
    promotedRelease: {
      contractCanonicalHash: ledgerResolution.contractCanonicalHash,
      contractBytesHash: ledgerResolution.contractBytesHash,
      censusCanonicalHash: ledgerResolution.censusCanonicalHash,
      censusBytesHash: ledgerResolution.censusBytesHash,
      coverageExportBytesHash: ledgerResolution.coverageExportBytesHash,
      appSnapshotCommit: ledgerResolution.appSnapshotCommit,
      promotedManifestBytesHash: ledgerResolution.promotedManifestBytesHash,
      releaseId: ledgerResolution.releaseId,
    },
  };
  const evidence = ledgerResolution.evidenceBySurface?.[surface.id];
  const envelope = isPlainObject(evidence) ? evidence : {};
  const evidenceHash = sha256Canonical(envelope);
  let checks;
  try {
    checks = [
      ...inventoryChecks(surface, censusSurface),
      ...definition.evaluate({ surface: evaluatedSurface, evidence: envelope, asOf }),
    ];
  } catch (error) {
    return migrationResult(surface, definition.adapter, "ADAPTER_EXECUTION_FAILED", error instanceof Error ? error.message : String(error));
  }
  if (!validateAdapterChecks(checks)) {
    return migrationResult(surface, definition.adapter, "ADAPTER_RESULT_INVALID", "Adapter returned an invalid typed check set.");
  }
  const frozenChecks = Object.freeze([...checks]);
  const artifacts = freezeArtifacts(frozenChecks.flatMap((check) => check.evidence));
  if (frozenChecks.some((check) => !check.passed)) {
    return Object.freeze({
      schemaVersion: CATALOG_MAINTENANCE_ADAPTER_SCHEMA_VERSION,
      surfaceId: surface.id,
      adapter: definition.adapter,
      groups: definition.groups,
      status: CATALOG_MAINTENANCE_STATUSES.BLOCKED,
      executable: true,
      current: false,
      evidenceHash,
      checks: frozenChecks,
      promotionChecks: Object.freeze([]),
      evidence: artifacts,
      errors: Object.freeze([]),
    });
  }
  const promotion = validateVerifiedCurrentness({
    publication: ledgerResolution.currentnessBySurface?.[surface.id],
    surface,
    evidenceHash,
    expectedContractCanonicalHash,
    expectedContractBytesHash,
    expectedCensusCanonicalHash,
    expectedCensusBytesHash,
    expectedInventoryHash,
    expectedPromotedRelease,
  });
  return Object.freeze({
    schemaVersion: CATALOG_MAINTENANCE_ADAPTER_SCHEMA_VERSION,
    surfaceId: surface.id,
    adapter: definition.adapter,
    groups: definition.groups,
    status: promotion.status,
    executable: true,
    current: promotion.status === CATALOG_MAINTENANCE_STATUSES.FULL_PASS,
    evidenceHash,
    checks: frozenChecks,
    promotionChecks: Object.freeze(promotion.checks),
    evidence: freezeArtifacts([...artifacts, ...promotion.checks.flatMap((check) => check.evidence)]),
    errors: Object.freeze([]),
  });
}

function summarizeStatuses(results) {
  const counts = Object.fromEntries([...STATUS_VALUES].sort().map((status) => [status, 0]));
  for (const result of results) counts[result.status] += 1;
  let status = CATALOG_MAINTENANCE_STATUSES.REVIEW_READY;
  if (counts.MIGRATION_REQUIRED > 0) status = CATALOG_MAINTENANCE_STATUSES.MIGRATION_REQUIRED;
  else if (counts.BLOCKED > 0) status = CATALOG_MAINTENANCE_STATUSES.BLOCKED;
  else if (results.length > 0 && counts.FULL_PASS === results.length) status = CATALOG_MAINTENANCE_STATUSES.FULL_PASS;
  return { status, counts: Object.freeze(counts) };
}

export function evaluateCatalogMaintenanceAdapters({
  contract,
  census,
  registry = MAINTENANCE_ADAPTER_REGISTRY,
  asOf,
  expectedContractCanonicalHash,
  expectedContractBytesHash,
  expectedCensusCanonicalHash,
  expectedCensusBytesHash,
  expectedInventoryHash = census?.inventoryHash,
  expectedPromotedRelease,
  ledgerResolution,
} = {}) {
  const validation = validateMaintenanceAdapterRegistry(contract, registry);
  const surfaces = Array.isArray(contract?.surfaces) ? contract.surfaces : [];
  const censusById = new Map((Array.isArray(census?.surfaces) ? census.surfaces : [])
    .map((surface) => [surface.id, surface]));
  const results = surfaces.map((surface) => {
    const definition = registry?.[surface.maintenanceAdapter];
    if (!definition) {
      return migrationResult(surface, surface.maintenanceAdapter, "SURFACE_ADAPTER_MISSING", "No registered executable adapter exists.");
    }
    return evaluateCatalogMaintenanceSurface({
      surface,
      censusSurface: censusById.get(surface.id),
      definition,
      asOf,
      expectedContractCanonicalHash,
      expectedContractBytesHash,
      expectedCensusCanonicalHash,
      expectedCensusBytesHash,
      expectedInventoryHash,
      expectedCensusGraphHash: census?.reachabilityHash,
      expectedPromotedRelease,
      ledgerResolution,
    });
  });
  const summary = summarizeStatuses(results);
  const status = validation.ok ? summary.status : CATALOG_MAINTENANCE_STATUSES.MIGRATION_REQUIRED;
  const evidenceHash = sha256Canonical(results.map((result) => ({
    surfaceId: result.surfaceId,
    evidenceHash: result.evidenceHash,
  })).sort((left, right) => left.surfaceId.localeCompare(right.surfaceId)));
  return Object.freeze({
    schemaVersion: CATALOG_MAINTENANCE_ADAPTER_SCHEMA_VERSION,
    status,
    current: validation.ok && status === CATALOG_MAINTENANCE_STATUSES.FULL_PASS,
    evidenceHash,
    resolutionCanonicalHash: isResolvedCatalogMaintenanceLedgerEvidence(ledgerResolution)
      ? ledgerResolution.resolutionCanonicalHash
      : null,
    registry: validation,
    counts: summary.counts,
    surfaces: Object.freeze(results),
  });
}
