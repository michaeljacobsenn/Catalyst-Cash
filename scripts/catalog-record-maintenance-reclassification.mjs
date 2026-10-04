import { auditAdoptedRecordActivations } from "./catalog-record-refresh-authorization.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  exactKeys,
  isHash,
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import { auditAdoptedRecordSupersessions } from "./catalog-record-supersession.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REGISTRY_PATH = "catalog/maintenance-surface-registry.json";
const SOURCE_METRIC_VERSION = "catalog-external-records-v2";
const SOURCE_REGISTRY_VERSION = "2026-07-28.3";
const SOURCE_SURFACE_COUNT = 41;
const SOURCE_EXTERNAL_SURFACE_COUNT = 21;
const SOURCE_EXTERNAL_RECORD_COUNT = 3678;
const MIGRATION_ID = "catalog-record-maintenance-reclassification-v19.1";
const ROOT_KEYS = Object.freeze([
  "mappingCanonicalHash",
  "migrationId",
  "reclassifications",
  "reconciliation",
  "schemaVersion",
  "sourceMetricVersion",
  "sourceRegistryVersion",
  "targetMetricVersion",
  "targetRegistryVersion",
]);
const RECLASSIFICATION_KEYS = Object.freeze([
  "reasonCode",
  "sourceMaintenanceClass",
  "sourceSurfaceId",
  "targetMaintenanceClass",
  "targetMaintenanceGate",
  "targetPolicyId",
  "targetSurfaceId",
  "units",
]);
const UNIT_KEYS = Object.freeze(["recordId", "recordValueHash"]);
const RECONCILIATION_KEYS = Object.freeze([
  "reclassifiedUnitCount",
  "removedUnitCount",
  "sourceExternalRecordCount",
  "sourceExternalSurfaceCount",
  "sourceSurfaceCount",
  "targetExternalRecordCount",
  "targetExternalSurfaceCount",
  "targetSurfaceCount",
]);

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function artifactSelfHash(artifact) {
  const { mappingCanonicalHash: _ignored, ...base } = artifact;
  return sha256Canonical(base);
}

function targetExternalRecordCount(registry) {
  return (registry.surfaces || [])
    .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
    .reduce((sum, surface) => {
      const selector = registry.recordSelectors?.[surface.recordSelectorId];
      return sum + (Number.isSafeInteger(selector?.expectedCount) ? selector.expectedCount : 0);
    }, 0);
}

export async function buildBrandMaintenanceReclassificationUnits({
  root = DEFAULT_ROOT,
} = {}) {
  const domains = readJson(root, "catalog/sections/brand-asset-registry.json").domains || {};
  const units = [];
  for (const kind of ["asset", "institution", "issuer", "merchant"]) {
    for (const [key, domain] of Object.entries(domains[kind] || {})) {
      units.push({
        recordId: "brand-domain:" + kind + ":" + key,
        recordValueHash: sha256Canonical({ kind, key, domain }),
      });
    }
  }
  return units.sort((left, right) => compareCodePoints(left.recordId, right.recordId));
}

export async function buildMerchantMaintenanceReclassificationUnits({
  root = DEFAULT_ROOT,
} = {}) {
  const module = await import(pathToFileURL(
    path.join(root, "src/modules/merchantDatabase.js"),
  ).href);
  const merchants = module.getBundledMerchantPayloadEnvelope().payload.MERCHANT_DATABASE;
  return merchants.map(({ color: _presentationColor, ...merchant }) => ({
    recordId: "merchant:" + merchant.id,
    recordValueHash: sha256Canonical(merchant),
  })).sort((left, right) => compareCodePoints(left.recordId, right.recordId));
}

const RECLASSIFICATIONS = Object.freeze([
  Object.freeze({
    sourceSurfaceId: "BRAND_ASSET_REGISTRY",
    targetSurfaceId: "BRAND_ASSET_REGISTRY",
    sourceMaintenanceClass: "EXTERNAL_RECORD",
    targetMaintenanceClass: "DETERMINISTIC_POLICY",
    targetMaintenanceGate: "deterministic-regression-and-parity",
    targetPolicyId: "deterministic-policy-v1",
    reasonCode: "BRAND_DOMAIN_LOOKUP_IS_DETERMINISTIC_PRESENTATION_POLICY",
    buildUnits: buildBrandMaintenanceReclassificationUnits,
  }),
  Object.freeze({
    sourceSurfaceId: "MERCHANT_DATABASE",
    targetSurfaceId: "MERCHANT_DATABASE",
    sourceMaintenanceClass: "EXTERNAL_RECORD",
    targetMaintenanceClass: "DETERMINISTIC_POLICY",
    targetMaintenanceGate: "deterministic-regression-and-parity",
    targetPolicyId: "deterministic-policy-v1",
    reasonCode: "CURATED_MERCHANT_CATEGORY_IS_DETERMINISTIC_PRODUCT_POLICY",
    buildUnits: buildMerchantMaintenanceReclassificationUnits,
  }),
]);

async function materializeMappings(root) {
  return Promise.all(RECLASSIFICATIONS.map(async ({ buildUnits, ...definition }) => ({
    ...definition,
    units: await buildUnits({ root }),
  })));
}

export async function buildRecordMaintenanceReclassificationArtifact({
  root = DEFAULT_ROOT,
  registry = null,
} = {}) {
  const resolvedRegistry = registry || readJson(root, DEFAULT_REGISTRY_PATH);
  const reclassifications = await materializeMappings(root);
  const targetSurfaceCount = (resolvedRegistry.surfaces || []).length;
  const targetExternalSurfaceCount = (resolvedRegistry.surfaces || [])
    .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD").length;
  const targetRecordCount = targetExternalRecordCount(resolvedRegistry);
  const reclassifiedUnitCount = reclassifications.reduce(
    (sum, mapping) => sum + mapping.units.length,
    0,
  );
  const base = {
    schemaVersion: 1,
    migrationId: MIGRATION_ID,
    sourceMetricVersion: SOURCE_METRIC_VERSION,
    targetMetricVersion: resolvedRegistry.recordMetricVersion,
    sourceRegistryVersion: SOURCE_REGISTRY_VERSION,
    targetRegistryVersion: resolvedRegistry.registryVersion,
    reclassifications,
    reconciliation: {
      sourceSurfaceCount: SOURCE_SURFACE_COUNT,
      targetSurfaceCount,
      sourceExternalSurfaceCount: SOURCE_EXTERNAL_SURFACE_COUNT,
      targetExternalSurfaceCount,
      sourceExternalRecordCount: SOURCE_EXTERNAL_RECORD_COUNT,
      targetExternalRecordCount: targetRecordCount,
      reclassifiedUnitCount,
      removedUnitCount: 0,
    },
  };
  return {
    ...base,
    mappingCanonicalHash: sha256Canonical(base),
  };
}

function invalidResult(registry) {
  return {
    schemaVersion: 1,
    mappingCanonicalHash: null,
    reclassifiedUnitCount: 0,
    sourceExternalRecordCount: SOURCE_EXTERNAL_RECORD_COUNT,
    targetExternalRecordCount: targetExternalRecordCount(registry),
    errors: ["MAINTENANCE_RECLASSIFICATION_ARTIFACT_INVALID"],
  };
}

export async function auditRecordMaintenanceReclassification({
  root = DEFAULT_ROOT,
  registry = null,
  artifact = null,
  selectorResults = null,
  adoptedSupersessions = undefined,
  adoptedActivations = undefined,
} = {}) {
  const resolvedRegistry = registry || readJson(root, DEFAULT_REGISTRY_PATH);
  const artifactPath = resolvedRegistry.maintenanceReclassificationPath;
  let resolvedArtifact = artifact;
  if (resolvedArtifact === null && typeof artifactPath === "string") {
    try {
      resolvedArtifact = readJson(root, artifactPath);
    } catch {
      resolvedArtifact = null;
    }
  }
  if (!isPlainObject(resolvedArtifact) || !exactKeys(resolvedArtifact, ROOT_KEYS)) {
    return invalidResult(resolvedRegistry);
  }

  const errors = [];
  if (resolvedArtifact.schemaVersion !== 1
    || resolvedArtifact.migrationId !== MIGRATION_ID) {
    errors.push("MAINTENANCE_RECLASSIFICATION_HEADER_INVALID");
  }
  if (resolvedArtifact.sourceMetricVersion !== SOURCE_METRIC_VERSION
    || resolvedArtifact.sourceRegistryVersion !== SOURCE_REGISTRY_VERSION
    || resolvedArtifact.targetMetricVersion !== resolvedRegistry.recordMetricVersion
    || resolvedArtifact.targetRegistryVersion !== resolvedRegistry.registryVersion) {
    errors.push("MAINTENANCE_RECLASSIFICATION_VERSION_BINDING_INVALID");
  }
  if (!isHash(resolvedArtifact.mappingCanonicalHash)
    || resolvedArtifact.mappingCanonicalHash !== artifactSelfHash(resolvedArtifact)) {
    errors.push("MAINTENANCE_RECLASSIFICATION_HASH_INVALID");
  }

  const mappings = Array.isArray(resolvedArtifact.reclassifications)
    ? resolvedArtifact.reclassifications
    : [];
  if (mappings.length !== RECLASSIFICATIONS.length
    || JSON.stringify(mappings.map((mapping) => mapping?.sourceSurfaceId))
      !== JSON.stringify(RECLASSIFICATIONS.map((definition) => definition.sourceSurfaceId))) {
    errors.push("MAINTENANCE_RECLASSIFICATION_MAPPING_CLOSURE_INVALID");
  }

  let reclassifiedUnitCount = 0;
  const allRecordIds = new Set();
  for (const [index, definition] of RECLASSIFICATIONS.entries()) {
    const mapping = mappings[index] || {};
    const targetSurface = (resolvedRegistry.surfaces || [])
      .find((surface) => surface.surfaceId === definition.targetSurfaceId);
    if (!exactKeys(mapping, RECLASSIFICATION_KEYS)
      || mapping.sourceSurfaceId !== definition.sourceSurfaceId
      || mapping.targetSurfaceId !== definition.targetSurfaceId
      || mapping.sourceMaintenanceClass !== definition.sourceMaintenanceClass
      || mapping.targetMaintenanceClass !== definition.targetMaintenanceClass
      || mapping.targetMaintenanceGate !== definition.targetMaintenanceGate
      || mapping.targetPolicyId !== definition.targetPolicyId
      || mapping.reasonCode !== definition.reasonCode
      || targetSurface?.maintenanceClass !== definition.targetMaintenanceClass
      || targetSurface?.maintenanceGate !== definition.targetMaintenanceGate
      || targetSurface?.recordSelectorId !== undefined
      || targetSurface?.sourcePolicy !== undefined) {
      errors.push(definition.sourceSurfaceId + ":MAINTENANCE_RECLASSIFICATION_TARGET_BINDING_INVALID");
    }

    const actualUnits = await definition.buildUnits({ root });
    const mappedUnits = Array.isArray(mapping.units) ? mapping.units : [];
    if (mappedUnits.some((unit) => !exactKeys(unit, UNIT_KEYS)
        || typeof unit.recordId !== "string"
        || !isHash(unit.recordValueHash))) {
      errors.push(definition.sourceSurfaceId + ":MAINTENANCE_RECLASSIFICATION_UNIT_SCHEMA_INVALID");
    }
    if (new Set(mappedUnits.map((unit) => unit.recordId)).size !== mappedUnits.length
      || JSON.stringify([...mappedUnits].sort((left, right) =>
        compareCodePoints(left.recordId, right.recordId))) !== JSON.stringify(mappedUnits)) {
      errors.push(definition.sourceSurfaceId + ":MAINTENANCE_RECLASSIFICATION_UNIT_ORDER_OR_IDENTITY_INVALID");
    }
    if (JSON.stringify(mappedUnits) !== JSON.stringify(actualUnits)) {
      errors.push(definition.sourceSurfaceId + ":MAINTENANCE_RECLASSIFICATION_UNIT_SET_OR_VALUE_DRIFT");
    }
    for (const unit of mappedUnits) {
      if (allRecordIds.has(unit.recordId)) {
        errors.push("MAINTENANCE_RECLASSIFICATION_GLOBAL_RECORD_ID_COLLISION");
      }
      allRecordIds.add(unit.recordId);
    }
    reclassifiedUnitCount += mappedUnits.length;
  }

  const reconciliation = resolvedArtifact.reconciliation;
  const targetSurfaceCount = (resolvedRegistry.surfaces || []).length;
  const targetExternalSurfaceCount = (resolvedRegistry.surfaces || [])
    .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD").length;
  const targetRecordCount = targetExternalRecordCount(resolvedRegistry);
  // Adopted record supersessions extend the v19.1 denominator by exactly their
  // replacement identities; the historical v19.1 target stays what it was, and
  // an invalid or unadopted chain contributes nothing.
  const supersessions = auditAdoptedRecordSupersessions({
    root,
    registry: resolvedRegistry,
    selectorResults: selectorResults || (await loadSelectorResults(root)),
    ...(adoptedSupersessions === undefined ? {} : { adopted: adoptedSupersessions }),
  });
  errors.push(...supersessions.errors);
  const activations = auditAdoptedRecordActivations({
    registry: resolvedRegistry, selectorResults: selectorResults || (await loadSelectorResults(root)),
    adoptedSupersessions: supersessions.adopted, readFile: relative => fs.readFileSync(path.join(root, relative)),
    ...(adoptedActivations === undefined ? {} : { adopted: adoptedActivations }),
  });
  errors.push(...activations.errors);
  const chainedTargetRecordCount = targetRecordCount - supersessions.replacementRecordCount - activations.activatedRecordCount;
  if (!isPlainObject(reconciliation)
    || !exactKeys(reconciliation, RECONCILIATION_KEYS)
    || reconciliation.sourceSurfaceCount !== SOURCE_SURFACE_COUNT
    || reconciliation.targetSurfaceCount !== targetSurfaceCount
    || reconciliation.sourceExternalSurfaceCount !== SOURCE_EXTERNAL_SURFACE_COUNT
    || reconciliation.targetExternalSurfaceCount !== targetExternalSurfaceCount
    || reconciliation.sourceExternalRecordCount !== SOURCE_EXTERNAL_RECORD_COUNT
    || reconciliation.targetExternalRecordCount !== chainedTargetRecordCount
    || reconciliation.reclassifiedUnitCount !== reclassifiedUnitCount
    || reconciliation.removedUnitCount !== 0
    || reconciliation.sourceSurfaceCount !== reconciliation.targetSurfaceCount
    || reconciliation.sourceExternalSurfaceCount
      !== reconciliation.targetExternalSurfaceCount + mappings.length
    || reconciliation.sourceExternalRecordCount
      !== reconciliation.targetExternalRecordCount + reconciliation.reclassifiedUnitCount) {
    errors.push("MAINTENANCE_RECLASSIFICATION_NO_LOSS_RECONCILIATION_INVALID");
  }

  return {
    schemaVersion: 1,
    mappingCanonicalHash: resolvedArtifact.mappingCanonicalHash,
    reclassifiedUnitCount,
    sourceExternalRecordCount: SOURCE_EXTERNAL_RECORD_COUNT,
    targetExternalRecordCount: targetRecordCount,
    activations,
    supersessions: {
      adopted: supersessions.adopted,
      artifacts: supersessions.artifacts,
      replacementRecordCount: supersessions.replacementRecordCount,
    },
    errors: [...new Set(errors)].sort(),
  };
}

async function loadSelectorResults(root) {
  // The census module imports this one; resolve it lazily so a direct audit
  // call still sees the same selector results the census evaluates.
  const census = await import(pathToFileURL(path.join(DEFAULT_ROOT, "scripts/catalog-record-census.mjs")).href);
  return (await census.extractCatalogRecordSelectors({ root })).selectorResults;
}
