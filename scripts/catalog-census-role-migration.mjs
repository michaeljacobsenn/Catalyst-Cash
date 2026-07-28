#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCatalogSurfaceCensus,
  summarizeCatalogSurfaceCensus,
} from "./catalog-surface-census.mjs";
import { COVERAGE_UNIT_ROLES } from "./catalog-surface-inventory.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_ARTIFACT_PATH = "catalog/census-role-migration-v19.1.json";
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const ROLE_NAMES = Object.values(COVERAGE_UNIT_ROLES).sort();
const CHANGE_KINDS = new Set([
  "CANONICAL_TARGET_CHANGED",
  "IDENTITY_CHANGED",
  "ROLE_RECLASSIFIED",
  "SEMANTIC_IDENTITY_CHANGED",
  "SURFACE_MOVED",
  "VALUE_HASH_CHANGED",
]);
const REASONS = new Set([
  "EXPLICIT_ASSET_CLASSIFICATION",
  "EXPLICIT_DERIVED_DELIVERY_STATE",
  "EXPLICIT_DETERMINISTIC_POLICY",
  "CONTENT_PRESERVED_IDENTITY_CHANGE",
  "CONTROL_FLOW_NOT_EXTERNAL_FACT",
  "EXPLICIT_FACT_RECLASSIFICATION",
  "EXTRACTED_DERIVED_IMPLEMENTATION",
  "FAIL_CLOSED_REPLACEMENT",
  "LIFECYCLE_TOMBSTONE",
  "ROLE_METADATA_CONTENT_UPDATED",
  "SAME_BINDING_REPLICA",
  "SEMANTIC_OWNER_CORRECTION",
  "SOURCE_POLICY_RECLASSIFIED",
  "UNSIGNED_DELIVERY_RETIRED",
]);
const ADDITION_REASONS = new Set([
  "NEW_ASSET_UNIT",
  "NEW_DERIVED_DELIVERY_UNIT",
  "NEW_DETERMINISTIC_POLICY_UNIT",
  "NEW_FAIL_CLOSED_CLAIM",
  "NEW_REPLICA_UNIT",
  "NEW_SEMANTIC_SENTINEL",
]);
const GROUP_FIELDS = [
  "sourceSurfaceId",
  "targetSurfaceId",
  "signal",
  "origin",
  "sourceRole",
  "targetRole",
  "sourceCanonicalSignal",
  "targetCanonicalSignal",
  "changeKinds",
  "reasons",
];
const UNIT_FIELDS = [
  "coverageUnitId",
  "entityPath",
  "sourceCanonicalUnitId",
  "targetCanonicalUnitId",
  "sourceSemanticIdentityHash",
  "targetSemanticIdentityHash",
  "sourceValueHash",
  "targetValueHash",
];
const ENDPOINT_KEYS = [
  "surfaceId",
  "coverageUnitId",
  "signal",
  "origin",
  "entityPath",
  "role",
  "canonicalSignal",
  "canonicalUnitId",
  "semanticIdentityHash",
  "valueHash",
];
const TOP_KEYS = [
  "schemaVersion",
  "type",
  "migrationId",
  "sourceSnapshot",
  "targetSnapshot",
  "reconciliation",
  "mappingSchema",
  "mappingGroups",
  "identityMappings",
  "collapseMappings",
  "additions",
  "unchangedUnitSetHash",
  "mappingCanonicalHash",
  "identityMappingCanonicalHash",
  "collapseMappingCanonicalHash",
  "additionCanonicalHash",
  "artifactCanonicalHash",
];
const SOURCE_SNAPSHOT_KEYS = [
  "sourceCommit",
  "censusSchemaVersion",
  "contractVersion",
  "inventoryMetricVersion",
  "inventoryHash",
  "coverageUnitCount",
  "coverageUnitHash",
  "factUnitCount",
  "factUnitHash",
  "assetUnitCount",
  "assetUnitHash",
  "roleCounts",
  "roleBindingHash",
  "unitSetHash",
  "baselineCanonicalHash",
];
const TARGET_SNAPSHOT_KEYS = [
  "targetBaseCommit",
  "censusSchemaVersion",
  "contractVersion",
  "inventoryMetricVersion",
  "inventoryHash",
  "coverageUnitCount",
  "coverageUnitHash",
  "factUnitCount",
  "factUnitHash",
  "deterministicUnitCount",
  "deterministicUnitHash",
  "derivedUnitCount",
  "derivedUnitHash",
  "replicaUnitCount",
  "replicaUnitHash",
  "assetUnitCount",
  "assetUnitHash",
  "roleCounts",
  "inventoryRoleBindingHash",
  "roleBindingHash",
  "unitSetHash",
];
const RECONCILIATION_KEYS = [
  "sourceUnitCount",
  "targetUnitCount",
  "unchangedUnitCount",
  "mappedUnitCount",
  "identityMappedUnitCount",
  "collapsedSourceUnitCount",
  "addedUnitCount",
  "removedUnitCount",
  "mappingGroupCount",
];

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash("sha256").update(typeof value === "string" ? value : stableJson(value)).digest("hex");
}

function exactKeys(value, expected) {
  return Boolean(value)
    && typeof value === "object"
    && !Array.isArray(value)
    && stableJson(Object.keys(value).sort()) === stableJson([...expected].sort());
}

function sortedUniqueStrings(values, allowed = null) {
  return Array.isArray(values)
    && values.length > 0
    && new Set(values).size === values.length
    && values.every((value) => typeof value === "string" && value.length > 0 && (!allowed || allowed.has(value)))
    && values.every((value, index) => index === 0 || values[index - 1].localeCompare(value) < 0);
}

function validateRoleCounts(value, expectedTotal, field, errors) {
  if (!exactKeys(value, ROLE_NAMES)) {
    errors.push(`${field}:EXACT_ROLE_KEYS_REQUIRED`);
    return;
  }
  const total = ROLE_NAMES.reduce((sum, role) => {
    const count = value[role];
    if (!Number.isSafeInteger(count) || count < 0) errors.push(`${field}.${role}:NONNEGATIVE_INTEGER_REQUIRED`);
    return sum + (Number.isSafeInteger(count) ? count : 0);
  }, 0);
  if (total !== expectedTotal) errors.push(`${field}:ROLE_TOTAL_MISMATCH ${total} != ${expectedTotal}`);
}

function validateEndpoint(endpoint, field, errors) {
  if (!exactKeys(endpoint, ENDPOINT_KEYS)) {
    errors.push(`${field}:EXACT_KEYS_REQUIRED`);
    return;
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(endpoint.surfaceId || "")) errors.push(`${field}.surfaceId:INVALID`);
  for (const key of ["coverageUnitId", "signal", "origin", "entityPath"]) {
    if (typeof endpoint[key] !== "string" || endpoint[key].length === 0) errors.push(`${field}.${key}:NONBLANK_REQUIRED`);
  }
  if (!ROLE_NAMES.includes(endpoint.role)) errors.push(`${field}.role:INVALID`);
  if (!HASH_PATTERN.test(endpoint.semanticIdentityHash || "")) errors.push(`${field}.semanticIdentityHash:INVALID`);
  if (!HASH_PATTERN.test(endpoint.valueHash || "")) errors.push(`${field}.valueHash:INVALID`);
  if (endpoint.canonicalSignal !== null && (typeof endpoint.canonicalSignal !== "string" || endpoint.canonicalSignal.length === 0)) {
    errors.push(`${field}.canonicalSignal:NULL_OR_NONBLANK_REQUIRED`);
  }
  if (endpoint.canonicalUnitId !== null && (typeof endpoint.canonicalUnitId !== "string" || endpoint.canonicalUnitId.length === 0)) {
    errors.push(`${field}.canonicalUnitId:NULL_OR_NONBLANK_REQUIRED`);
  }
  if ([COVERAGE_UNIT_ROLES.CANONICAL_FACT, COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC].includes(endpoint.role)) {
    if (endpoint.canonicalSignal !== null || endpoint.canonicalUnitId !== endpoint.coverageUnitId) {
      errors.push(`${field}:CANONICAL_SELF_BINDING_REQUIRED`);
    }
  } else if (endpoint.role === COVERAGE_UNIT_ROLES.REPLICA) {
    if (!endpoint.canonicalSignal?.startsWith("collection:") || !endpoint.canonicalUnitId) {
      errors.push(`${field}:REPLICA_TARGET_REQUIRED`);
    }
  } else if (endpoint.canonicalSignal !== null || endpoint.canonicalUnitId !== null) {
    errors.push(`${field}:NONCANONICAL_TARGET_FORBIDDEN`);
  }
}

function endpointIdentity(endpoint) {
  return stableJson([
    endpoint.coverageUnitId,
    endpoint.signal,
    endpoint.origin,
    endpoint.entityPath,
  ]);
}

function unitSetHash(units) {
  return sha256([...units].sort((left, right) => stableJson(left).localeCompare(stableJson(right))));
}

function roleBindingHash(units) {
  return sha256(units.map((unit) => [
    unit.surfaceId,
    unit.coverageUnitId,
    unit.signal,
    unit.role,
    unit.canonicalSignal,
    unit.canonicalUnitId,
    unit.semanticIdentityHash,
  ]).sort((left, right) => stableJson(left).localeCompare(stableJson(right))));
}

function endpointFromUnit(surfaceId, unit) {
  return {
    surfaceId,
    coverageUnitId: unit.id,
    signal: unit.signal,
    origin: unit.origin,
    entityPath: unit.entityPath,
    role: unit.role,
    canonicalSignal: unit.canonicalSignal || null,
    canonicalUnitId: unit.canonicalUnitId ?? null,
    semanticIdentityHash: unit.semanticIdentityHash,
    valueHash: unit.valueHash,
  };
}

function flattenSummary(summary) {
  return summary.surfaces.flatMap((surface) =>
    surface.inventoryMetric.coverageUnits.map((unit) => endpointFromUnit(surface.id, unit)))
    .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
}

function uniqueEndpointMap(endpoints, label) {
  const result = new Map();
  for (const endpoint of endpoints) {
    const identity = endpointIdentity(endpoint);
    if (result.has(identity)) throw new Error(`${label}_IDENTITY_DUPLICATE ${identity}`);
    result.set(identity, endpoint);
  }
  return result;
}

function remapSelector(remap, side) {
  const nested = remap?.[side];
  if (nested && typeof nested === "object" && !Array.isArray(nested)) return nested;
  const signal = remap?.[side + "Signal"];
  const entityPath = remap?.[side + "EntityPath"];
  return {
    ...(signal ? { signal } : {}),
    ...(entityPath ? { entityPath } : {}),
  };
}

function selectUniqueEndpoint(endpointMap, selector, label) {
  const allowed = new Set(["coverageUnitId", "entityPath", "origin", "signal", "surfaceId"]);
  if (!selector || typeof selector !== "object" || Array.isArray(selector)) {
    throw new Error(label + "_SELECTOR_OBJECT_REQUIRED");
  }
  const keys = Object.keys(selector);
  if (keys.length === 0 || keys.some((key) => !allowed.has(key))) {
    throw new Error(label + "_SELECTOR_INVALID " + stableJson(selector));
  }
  const matches = [...endpointMap].filter(([, endpoint]) =>
    keys.every((key) => endpoint[key] === selector[key]));
  if (matches.length !== 1) {
    throw new Error(label + "_NOT_UNIQUE " + stableJson(selector) + " " + matches.length);
  }
  return matches[0];
}

function nonBlankRationale(value, fallback) {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : fallback;
}

function requiresExplicitFactDisposition(source, target) {
  return source.valueHash !== target.valueHash
    && [source.role, target.role].includes(COVERAGE_UNIT_ROLES.CANONICAL_FACT);
}

function mappingReasons(source, target) {
  const reasons = [];
  if (target.role === COVERAGE_UNIT_ROLES.REPLICA) {
    reasons.push("SAME_BINDING_REPLICA");
  } else if (source.role !== target.role) {
    const reasonByRole = {
      [COVERAGE_UNIT_ROLES.ASSET]: "EXPLICIT_ASSET_CLASSIFICATION",
      [COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC]: "EXPLICIT_DETERMINISTIC_POLICY",
      [COVERAGE_UNIT_ROLES.CANONICAL_FACT]: "EXPLICIT_FACT_RECLASSIFICATION",
      [COVERAGE_UNIT_ROLES.DERIVED]: "EXPLICIT_DERIVED_DELIVERY_STATE",
    };
    if (reasonByRole[target.role]) reasons.push(reasonByRole[target.role]);
  }
  if (source.surfaceId !== target.surfaceId) reasons.push("SEMANTIC_OWNER_CORRECTION");
  if (reasons.length === 0) reasons.push("ROLE_METADATA_CONTENT_UPDATED");
  return [...new Set(reasons)].sort();
}

function additionReason(target) {
  if (target.signal.startsWith("semantic-registry:")) return "NEW_SEMANTIC_SENTINEL";
  if (target.signal.startsWith("table:src/modules/nearbyMerchants.ts#TRUSTED_")) {
    return "NEW_DETERMINISTIC_POLICY_UNIT";
  }
  if (target.signal.startsWith("claim:src/modules/rewardsBillsIntelligence.ts#")) {
    return "NEW_FAIL_CLOSED_CLAIM";
  }
  const reasonByRole = {
    [COVERAGE_UNIT_ROLES.ASSET]: "NEW_ASSET_UNIT",
    [COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC]: "NEW_DETERMINISTIC_POLICY_UNIT",
    [COVERAGE_UNIT_ROLES.DERIVED]: "NEW_DERIVED_DELIVERY_UNIT",
    [COVERAGE_UNIT_ROLES.REPLICA]: "NEW_REPLICA_UNIT",
  };
  const reason = reasonByRole[target.role];
  if (reason) return reason;
  throw new Error("UNCLASSIFIED_MIGRATION_ADDITION " + endpointIdentity(target));
}

function groupSameIdentityMappings(mappings) {
  const groups = new Map();
  for (const mapping of mappings) {
    if (endpointIdentity(mapping.source) !== endpointIdentity(mapping.target)) {
      throw new Error(`GROUPED_MAPPING_IDENTITY_CHANGED ${endpointIdentity(mapping.source)}`);
    }
    const group = {
      sourceSurfaceId: mapping.source.surfaceId,
      targetSurfaceId: mapping.target.surfaceId,
      signal: mapping.source.signal,
      origin: mapping.source.origin,
      sourceRole: mapping.source.role,
      targetRole: mapping.target.role,
      sourceCanonicalSignal: mapping.source.canonicalSignal,
      targetCanonicalSignal: mapping.target.canonicalSignal,
      changeKinds: mapping.changeKinds,
      reasons: mapping.reasons,
    };
    const key = stableJson(group);
    if (!groups.has(key)) groups.set(key, { ...group, units: [] });
    groups.get(key).units.push({
      coverageUnitId: mapping.source.coverageUnitId,
      entityPath: mapping.source.entityPath,
      sourceCanonicalUnitId: mapping.source.canonicalUnitId,
      targetCanonicalUnitId: mapping.target.canonicalUnitId,
      sourceSemanticIdentityHash: mapping.source.semanticIdentityHash,
      targetSemanticIdentityHash: mapping.target.semanticIdentityHash,
      sourceValueHash: mapping.source.valueHash,
      targetValueHash: mapping.target.valueHash,
    });
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      units: group.units.sort((left, right) => stableJson(left).localeCompare(stableJson(right))),
    }))
    .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
}

function roleCountsForUnits(units) {
  return Object.fromEntries(ROLE_NAMES.map((role) => [
    role,
    units.filter((unit) => unit.role === role).length,
  ]));
}

function sourceSnapshot(summary, { sourceCommit, baselineCanonicalHash }) {
  const units = flattenSummary(summary);
  return {
    sourceCommit,
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    roleCounts: roleCountsForUnits(units),
    roleBindingHash: roleBindingHash(units),
    unitSetHash: unitSetHash(units),
    baselineCanonicalHash,
  };
}

function targetSnapshot(summary, { targetBaseCommit }) {
  const units = flattenSummary(summary);
  return {
    targetBaseCommit,
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    deterministicUnitCount: summary.deterministicUnitCount,
    deterministicUnitHash: summary.deterministicUnitHash,
    derivedUnitCount: summary.derivedUnitCount,
    derivedUnitHash: summary.derivedUnitHash,
    replicaUnitCount: summary.replicaUnitCount,
    replicaUnitHash: summary.replicaUnitHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    roleCounts: { ...summary.roleCounts },
    inventoryRoleBindingHash: summary.roleBindingHash,
    roleBindingHash: roleBindingHash(units),
    unitSetHash: unitSetHash(units),
  };
}

export function buildCatalogCensusRoleMigrationArtifact({
  sourceSummary,
  targetSummary,
  sourceCommit,
  targetBaseCommit,
  baselineCanonicalHash,
  migrationId,
  identityRemaps = [],
  collapseRemaps = [],
}) {
  if (!sourceSummary || !targetSummary) throw new TypeError("sourceSummary and targetSummary are required");
  if (!COMMIT_PATTERN.test(sourceCommit || "") || !COMMIT_PATTERN.test(targetBaseCommit || "")) {
    throw new TypeError("sourceCommit and targetBaseCommit must be commit hashes");
  }
  if (!HASH_PATTERN.test(baselineCanonicalHash || "")) {
    throw new TypeError("baselineCanonicalHash must be a SHA-256 hash");
  }
  if (typeof migrationId !== "string" || migrationId.length === 0) {
    throw new TypeError("migrationId is required");
  }

  const sourceUnits = flattenSummary(sourceSummary);
  const targetUnits = flattenSummary(targetSummary);
  const sourceByIdentity = uniqueEndpointMap(sourceUnits, "SOURCE");
  const targetByIdentity = uniqueEndpointMap(targetUnits, "TARGET");
  const unchanged = [];
  const groupedMappings = [];
  const unmatchedSource = new Map();
  const unmatchedTarget = new Map(targetByIdentity);

  for (const [identity, source] of sourceByIdentity) {
    const target = targetByIdentity.get(identity);
    if (!target) {
      unmatchedSource.set(identity, source);
      continue;
    }
    if (stableJson(source) === stableJson(target)) {
      unmatchedTarget.delete(identity);
      unchanged.push(target);
    } else if (requiresExplicitFactDisposition(source, target)) {
      unmatchedSource.set(identity, source);
    } else {
      unmatchedTarget.delete(identity);
      groupedMappings.push({
        source,
        target,
        changeKinds: expectedChangeKinds(source, target),
        reasons: mappingReasons(source, target),
      });
    }
  }

  const identityMappings = [];
  for (const remap of identityRemaps) {
    const [sourceIdentity, source] = selectUniqueEndpoint(
      unmatchedSource,
      remapSelector(remap, "source"),
      "IDENTITY_REMAP_SOURCE",
    );
    const [targetIdentity, target] = selectUniqueEndpoint(
      unmatchedTarget,
      remapSelector(remap, "target"),
      "IDENTITY_REMAP_TARGET",
    );
    unmatchedSource.delete(sourceIdentity);
    unmatchedTarget.delete(targetIdentity);
    identityMappings.push({
      source,
      target,
      changeKinds: expectedChangeKinds(source, target),
      reasons: [...new Set(remap.reasons || ["SEMANTIC_OWNER_CORRECTION"])].sort(),
      rationale: nonBlankRationale(remap.rationale, "Explicit one-to-one semantic identity migration."),
    });
  }

  const collapseMappings = [];
  for (const remap of collapseRemaps) {
    const [sourceIdentity, source] = selectUniqueEndpoint(
      unmatchedSource,
      remapSelector(remap, "source"),
      "COLLAPSE_REMAP_SOURCE",
    );
    const [, target] = selectUniqueEndpoint(
      targetByIdentity,
      remapSelector(remap, "target"),
      "COLLAPSE_REMAP_TARGET",
    );
    unmatchedSource.delete(sourceIdentity);
    collapseMappings.push({
      source,
      target,
      changeKinds: expectedChangeKinds(source, target),
      reasons: [...new Set(remap.reasons || ["SAME_BINDING_REPLICA"])].sort(),
      rationale: nonBlankRationale(remap.rationale, "Explicit many-to-one representation collapse."),
    });
  }

  if (unmatchedSource.size > 0) {
    throw new Error(
      "UNMAPPED_SOURCE_UNITS " + [...unmatchedSource.values()].map((endpoint) => endpointIdentity(endpoint)).join(" "),
    );
  }

  const additions = [...unmatchedTarget.values()]
    .map((target) => ({ target, reason: additionReason(target) }))
    .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
  identityMappings.sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
  collapseMappings.sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
  const mappingGroups = groupSameIdentityMappings(groupedMappings);
  unchanged.sort((left, right) => stableJson(left).localeCompare(stableJson(right)));

  const artifact = {
    schemaVersion: 3,
    type: "catalog-census-role-migration",
    migrationId,
    sourceSnapshot: sourceSnapshot(sourceSummary, { sourceCommit, baselineCanonicalHash }),
    targetSnapshot: targetSnapshot(targetSummary, { targetBaseCommit }),
    reconciliation: {
      sourceUnitCount: sourceUnits.length,
      targetUnitCount: targetUnits.length,
      unchangedUnitCount: unchanged.length,
      mappedUnitCount: groupedMappings.length + identityMappings.length + collapseMappings.length,
      identityMappedUnitCount: identityMappings.length,
      collapsedSourceUnitCount: collapseMappings.length,
      addedUnitCount: additions.length,
      removedUnitCount: unmatchedSource.size,
      mappingGroupCount: mappingGroups.length,
    },
    mappingSchema: {
      groupFields: [...GROUP_FIELDS],
      unitFields: [...UNIT_FIELDS],
    },
    mappingGroups,
    identityMappings,
    collapseMappings,
    additions,
    unchangedUnitSetHash: unitSetHash(unchanged),
    mappingCanonicalHash: sha256(mappingGroups),
    identityMappingCanonicalHash: sha256(identityMappings),
    collapseMappingCanonicalHash: sha256(collapseMappings),
    additionCanonicalHash: sha256(additions),
  };
  artifact.artifactCanonicalHash = sha256(artifact);
  return artifact;
}

function expandGroup(group) {
  return group.units.map((unit) => ({
    source: {
      surfaceId: group.sourceSurfaceId,
      coverageUnitId: unit.coverageUnitId,
      signal: group.signal,
      origin: group.origin,
      entityPath: unit.entityPath,
      role: group.sourceRole,
      canonicalSignal: group.sourceCanonicalSignal,
      canonicalUnitId: unit.sourceCanonicalUnitId,
      semanticIdentityHash: unit.sourceSemanticIdentityHash,
      valueHash: unit.sourceValueHash,
    },
    target: {
      surfaceId: group.targetSurfaceId,
      coverageUnitId: unit.coverageUnitId,
      signal: group.signal,
      origin: group.origin,
      entityPath: unit.entityPath,
      role: group.targetRole,
      canonicalSignal: group.targetCanonicalSignal,
      canonicalUnitId: unit.targetCanonicalUnitId,
      semanticIdentityHash: unit.targetSemanticIdentityHash,
      valueHash: unit.targetValueHash,
    },
    changeKinds: group.changeKinds,
    reasons: group.reasons,
  }));
}

function validateSnapshot(snapshot, keys, field, errors) {
  if (!exactKeys(snapshot, keys)) {
    errors.push(`${field}:EXACT_KEYS_REQUIRED`);
    return;
  }
  for (const key of Object.keys(snapshot).filter((key) => key.endsWith("Hash"))) {
    if (!HASH_PATTERN.test(snapshot[key] || "")) errors.push(`${field}.${key}:INVALID_HASH`);
  }
  for (const key of Object.keys(snapshot).filter((key) => key.endsWith("Count"))) {
    if (!Number.isSafeInteger(snapshot[key]) || snapshot[key] < 0) errors.push(`${field}.${key}:INVALID_COUNT`);
  }
  const commit = snapshot.sourceCommit || snapshot.targetBaseCommit;
  if (!COMMIT_PATTERN.test(commit || "")) errors.push(`${field}:INVALID_COMMIT`);
  validateRoleCounts(snapshot.roleCounts, snapshot.coverageUnitCount, `${field}.roleCounts`, errors);
  if (snapshot.factUnitCount !== snapshot.roleCounts?.CANONICAL_FACT) errors.push(`${field}:FACT_COUNT_ROLE_MISMATCH`);
  if (snapshot.assetUnitCount !== snapshot.roleCounts?.ASSET) errors.push(`${field}:ASSET_COUNT_ROLE_MISMATCH`);
}

function expectedChangeKinds(source, target) {
  const kinds = [];
  if (endpointIdentity(source) !== endpointIdentity(target)) kinds.push("IDENTITY_CHANGED");
  if (source.surfaceId !== target.surfaceId) kinds.push("SURFACE_MOVED");
  if (source.role !== target.role) kinds.push("ROLE_RECLASSIFIED");
  if (source.canonicalSignal !== target.canonicalSignal || source.canonicalUnitId !== target.canonicalUnitId) {
    kinds.push("CANONICAL_TARGET_CHANGED");
  }
  if (source.semanticIdentityHash !== target.semanticIdentityHash) kinds.push("SEMANTIC_IDENTITY_CHANGED");
  if (source.valueHash !== target.valueHash) kinds.push("VALUE_HASH_CHANGED");
  return kinds.sort();
}

function validateExplicitMapping(mapping, field, errors) {
  if (!exactKeys(mapping, ["source", "target", "changeKinds", "reasons", "rationale"])) {
    errors.push(`${field}:EXACT_KEYS_REQUIRED`);
    return false;
  }
  validateEndpoint(mapping.source, `${field}.source`, errors);
  validateEndpoint(mapping.target, `${field}.target`, errors);
  if (!sortedUniqueStrings(mapping.changeKinds, CHANGE_KINDS)) errors.push(`${field}.changeKinds:INVALID`);
  if (!sortedUniqueStrings(mapping.reasons, REASONS)) errors.push(`${field}.reasons:INVALID`);
  if (typeof mapping.rationale !== "string"
    || mapping.rationale !== mapping.rationale.trim()
    || mapping.rationale.length === 0
    || mapping.rationale.length > 1000) {
    errors.push(`${field}.rationale:TRIMMED_NONBLANK_MAX_1000_REQUIRED`);
  }
  const expectedKinds = expectedChangeKinds(mapping.source, mapping.target);
  if (expectedKinds.length === 0 || stableJson(expectedKinds) !== stableJson(mapping.changeKinds)) {
    errors.push(`${field}:CHANGE_KIND_MISMATCH`);
  }
  const explicitFactReasons = new Set([
    "CONTROL_FLOW_NOT_EXTERNAL_FACT",
    "FAIL_CLOSED_REPLACEMENT",
    "LIFECYCLE_TOMBSTONE",
    "SOURCE_POLICY_RECLASSIFIED",
  ]);
  if (requiresExplicitFactDisposition(mapping.source, mapping.target)
    && !mapping.reasons.some((reason) => explicitFactReasons.has(reason))) {
    errors.push(`${field}:CANONICAL_FACT_VALUE_CHANGE_DISPOSITION_REQUIRED`);
  }
  return true;
}

function compareCurrentTarget(summary, artifact, mappings, collapseMappings, additions, errors) {
  const current = flattenSummary(summary);
  const currentByIdentity = new Map();
  for (const endpoint of current) {
    const key = endpointIdentity(endpoint);
    if (currentByIdentity.has(key)) errors.push(`CURRENT_IDENTITY_DUPLICATE ${key}`);
    currentByIdentity.set(key, endpoint);
  }
  const mappedIdentities = new Set();
  for (const [index, mapping] of mappings.entries()) {
    const key = endpointIdentity(mapping.target);
    mappedIdentities.add(key);
    const actual = currentByIdentity.get(key);
    if (!actual || stableJson(actual) !== stableJson(mapping.target)) {
      errors.push(`MAPPING_TARGET_MISMATCH mappings[${index}] ${key}`);
    }
  }
  for (const [index, mapping] of collapseMappings.entries()) {
    const key = endpointIdentity(mapping.target);
    const actual = currentByIdentity.get(key);
    if (!actual || stableJson(actual) !== stableJson(mapping.target)) {
      errors.push(`COLLAPSE_TARGET_MISMATCH collapseMappings[${index}] ${key}`);
    }
  }
  const additionIdentities = new Set();
  for (const [index, addition] of additions.entries()) {
    const key = endpointIdentity(addition.target);
    additionIdentities.add(key);
    const actual = currentByIdentity.get(key);
    if (!actual || stableJson(actual) !== stableJson(addition.target)) {
      errors.push(`ADDITION_TARGET_MISMATCH additions[${index}] ${key}`);
    }
  }
  const unchanged = current.filter((endpoint) => {
    const key = endpointIdentity(endpoint);
    return !mappedIdentities.has(key) && !additionIdentities.has(key);
  });
  if (unchanged.length !== artifact.reconciliation.unchangedUnitCount) {
    errors.push(`UNCHANGED_UNIT_COUNT_MISMATCH ${unchanged.length} != ${artifact.reconciliation.unchangedUnitCount}`);
  }
  if (unitSetHash(unchanged) !== artifact.unchangedUnitSetHash) errors.push("UNCHANGED_UNIT_SET_HASH_MISMATCH");
  const reconstructedSource = [
    ...unchanged,
    ...mappings.map((mapping) => mapping.source),
    ...collapseMappings.map((mapping) => mapping.source),
  ];
  const reconstructedTarget = [
    ...unchanged,
    ...mappings.map((mapping) => mapping.target),
    ...additions.map((addition) => addition.target),
  ];
  if (unitSetHash(reconstructedSource) !== artifact.sourceSnapshot.unitSetHash) {
    errors.push("SOURCE_UNIT_SET_HASH_MISMATCH");
  }
  if (roleBindingHash(reconstructedSource) !== artifact.sourceSnapshot.roleBindingHash) {
    errors.push("SOURCE_ROLE_BINDING_HASH_MISMATCH");
  }
  if (unitSetHash(reconstructedTarget) !== artifact.targetSnapshot.unitSetHash) {
    errors.push("TARGET_UNIT_SET_HASH_MISMATCH");
  }
  if (roleBindingHash(reconstructedTarget) !== artifact.targetSnapshot.roleBindingHash) {
    errors.push("TARGET_ROLE_BINDING_HASH_MISMATCH");
  }
  const expectedTarget = artifact.targetSnapshot;
  const comparisons = {
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    deterministicUnitCount: summary.deterministicUnitCount,
    deterministicUnitHash: summary.deterministicUnitHash,
    derivedUnitCount: summary.derivedUnitCount,
    derivedUnitHash: summary.derivedUnitHash,
    replicaUnitCount: summary.replicaUnitCount,
    replicaUnitHash: summary.replicaUnitHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    roleCounts: summary.roleCounts,
    inventoryRoleBindingHash: summary.roleBindingHash,
  };
  for (const [key, actual] of Object.entries(comparisons)) {
    if (stableJson(actual) !== stableJson(expectedTarget[key])) errors.push(`TARGET_SNAPSHOT_MISMATCH ${key}`);
  }
}

export function validateCatalogCensusRoleMigration({ artifact, summary = null } = {}) {
  const errors = [];
  if (!exactKeys(artifact, TOP_KEYS)) return ["artifact:EXACT_KEYS_REQUIRED"];
  if (artifact.schemaVersion !== 3) errors.push("artifact.schemaVersion:EXPECTED_3");
  if (artifact.type !== "catalog-census-role-migration") errors.push("artifact.type:INVALID");
  if (typeof artifact.migrationId !== "string" || artifact.migrationId.length === 0) errors.push("artifact.migrationId:INVALID");
  validateSnapshot(artifact.sourceSnapshot, SOURCE_SNAPSHOT_KEYS, "sourceSnapshot", errors);
  validateSnapshot(artifact.targetSnapshot, TARGET_SNAPSHOT_KEYS, "targetSnapshot", errors);
  if (!exactKeys(artifact.reconciliation, RECONCILIATION_KEYS)) errors.push("reconciliation:EXACT_KEYS_REQUIRED");
  if (!exactKeys(artifact.mappingSchema, ["groupFields", "unitFields"])
    || stableJson(artifact.mappingSchema.groupFields) !== stableJson(GROUP_FIELDS)
    || stableJson(artifact.mappingSchema.unitFields) !== stableJson(UNIT_FIELDS)) {
    errors.push("mappingSchema:INVALID");
  }
  if (!Array.isArray(artifact.mappingGroups)
    || !Array.isArray(artifact.identityMappings)
    || !Array.isArray(artifact.collapseMappings)
    || !Array.isArray(artifact.additions)) {
    errors.push("mappingGroups/identityMappings/collapseMappings/additions:ARRAYS_REQUIRED");
    return [...new Set(errors)].sort();
  }
  if (artifact.mappingGroups.some((group, index) => index > 0
    && stableJson(artifact.mappingGroups[index - 1]).localeCompare(stableJson(group)) >= 0)) {
    errors.push("mappingGroups:SORTED_UNIQUE_REQUIRED");
  }
  const mappings = [];
  for (const [groupIndex, group] of artifact.mappingGroups.entries()) {
    const field = `mappingGroups[${groupIndex}]`;
    if (!exactKeys(group, [...GROUP_FIELDS, "units"])) {
      errors.push(`${field}:EXACT_KEYS_REQUIRED`);
      continue;
    }
    if (!ROLE_NAMES.includes(group.sourceRole) || !ROLE_NAMES.includes(group.targetRole)) errors.push(`${field}:INVALID_ROLE`);
    if (!sortedUniqueStrings(group.changeKinds, CHANGE_KINDS)) errors.push(`${field}.changeKinds:INVALID`);
    if (!sortedUniqueStrings(group.reasons, REASONS)) errors.push(`${field}.reasons:INVALID`);
    if (!Array.isArray(group.units) || group.units.length === 0) {
      errors.push(`${field}.units:NONEMPTY_ARRAY_REQUIRED`);
      continue;
    }
    if (group.units.some((unit, index) => index > 0
      && stableJson(group.units[index - 1]).localeCompare(stableJson(unit)) >= 0)) {
      errors.push(`${field}.units:SORTED_UNIQUE_REQUIRED`);
    }
    for (const [unitIndex, unit] of group.units.entries()) {
      if (!exactKeys(unit, UNIT_FIELDS)) {
        errors.push(`${field}.units[${unitIndex}]:EXACT_KEYS_REQUIRED`);
        continue;
      }
      const [mapping] = expandGroup({ ...group, units: [unit] });
      validateEndpoint(mapping.source, `${field}.units[${unitIndex}].source`, errors);
      validateEndpoint(mapping.target, `${field}.units[${unitIndex}].target`, errors);
      const expectedKinds = expectedChangeKinds(mapping.source, mapping.target);
      if (expectedKinds.length === 0 || stableJson(expectedKinds) !== stableJson(group.changeKinds)) {
        errors.push(`${field}.units[${unitIndex}]:CHANGE_KIND_MISMATCH`);
      }
      if (requiresExplicitFactDisposition(mapping.source, mapping.target)) {
        errors.push(`${field}.units[${unitIndex}]:EXPLICIT_CANONICAL_FACT_DISPOSITION_REQUIRED`);
      }
      mappings.push(mapping);
    }
  }
  if (artifact.identityMappings.some((mapping, index) => index > 0
    && stableJson(artifact.identityMappings[index - 1]).localeCompare(stableJson(mapping)) >= 0)) {
    errors.push("identityMappings:SORTED_UNIQUE_REQUIRED");
  }
  for (const [index, mapping] of artifact.identityMappings.entries()) {
    const field = `identityMappings[${index}]`;
    if (validateExplicitMapping(mapping, field, errors)) mappings.push(mapping);
  }
  if (artifact.collapseMappings.some((mapping, index) => index > 0
    && stableJson(artifact.collapseMappings[index - 1]).localeCompare(stableJson(mapping)) >= 0)) {
    errors.push("collapseMappings:SORTED_UNIQUE_REQUIRED");
  }
  const collapseMappings = [];
  for (const [index, mapping] of artifact.collapseMappings.entries()) {
    const field = `collapseMappings[${index}]`;
    if (validateExplicitMapping(mapping, field, errors)) collapseMappings.push(mapping);
  }
  const additions = [];
  for (const [index, addition] of artifact.additions.entries()) {
    if (!exactKeys(addition, ["target", "reason"]) || !ADDITION_REASONS.has(addition.reason)) {
      errors.push(`additions[${index}]:INVALID`);
      continue;
    }
    validateEndpoint(addition.target, `additions[${index}].target`, errors);
    additions.push(addition);
  }
  const sourceIdentities = [
    ...mappings.map((mapping) => endpointIdentity(mapping.source)),
    ...collapseMappings.map((mapping) => endpointIdentity(mapping.source)),
  ];
  const targetIdentities = [
    ...mappings.map((mapping) => endpointIdentity(mapping.target)),
    ...additions.map((addition) => endpointIdentity(addition.target)),
  ];
  if (new Set(sourceIdentities).size !== sourceIdentities.length) errors.push("MAPPING_SOURCE_IDENTITY_DUPLICATE");
  if (new Set(targetIdentities).size !== targetIdentities.length) errors.push("MAPPING_TARGET_IDENTITY_DUPLICATE");
  const reconciliation = artifact.reconciliation;
  const safeCounts = Object.values(reconciliation || {}).every((value) => Number.isSafeInteger(value) && value >= 0);
  if (!safeCounts) errors.push("reconciliation:NONNEGATIVE_INTEGERS_REQUIRED");
  if (reconciliation.mappingGroupCount !== artifact.mappingGroups.length) errors.push("reconciliation:MAPPING_GROUP_COUNT_MISMATCH");
  if (reconciliation.mappedUnitCount !== mappings.length + collapseMappings.length) {
    errors.push("reconciliation:MAPPED_UNIT_COUNT_MISMATCH");
  }
  if (reconciliation.identityMappedUnitCount !== artifact.identityMappings.length) {
    errors.push("reconciliation:IDENTITY_MAPPED_UNIT_COUNT_MISMATCH");
  }
  if (reconciliation.collapsedSourceUnitCount !== collapseMappings.length) {
    errors.push("reconciliation:COLLAPSED_SOURCE_UNIT_COUNT_MISMATCH");
  }
  if (reconciliation.addedUnitCount !== additions.length) errors.push("reconciliation:ADDED_UNIT_COUNT_MISMATCH");
  if (reconciliation.removedUnitCount !== 0) errors.push("reconciliation:REMOVALS_FORBIDDEN");
  if (reconciliation.sourceUnitCount
    !== reconciliation.unchangedUnitCount + mappings.length + collapseMappings.length) {
    errors.push("reconciliation:SOURCE_CLOSURE_MISMATCH");
  }
  if (reconciliation.targetUnitCount !== reconciliation.unchangedUnitCount + mappings.length + additions.length) {
    errors.push("reconciliation:TARGET_CLOSURE_MISMATCH");
  }
  if (reconciliation.sourceUnitCount !== artifact.sourceSnapshot.coverageUnitCount
    || reconciliation.targetUnitCount !== artifact.targetSnapshot.coverageUnitCount) {
    errors.push("reconciliation:SNAPSHOT_COUNT_MISMATCH");
  }
  const reconciledRoles = { ...artifact.sourceSnapshot.roleCounts };
  for (const mapping of mappings) {
    reconciledRoles[mapping.source.role] -= 1;
    reconciledRoles[mapping.target.role] += 1;
  }
  for (const mapping of collapseMappings) reconciledRoles[mapping.source.role] -= 1;
  for (const addition of additions) reconciledRoles[addition.target.role] += 1;
  if (stableJson(reconciledRoles) !== stableJson(artifact.targetSnapshot.roleCounts)) {
    errors.push("reconciliation:ROLE_COHORT_MISMATCH");
  }
  if (artifact.mappingCanonicalHash !== sha256(artifact.mappingGroups)) errors.push("mappingCanonicalHash:MISMATCH");
  if (artifact.identityMappingCanonicalHash !== sha256(artifact.identityMappings)) {
    errors.push("identityMappingCanonicalHash:MISMATCH");
  }
  if (artifact.collapseMappingCanonicalHash !== sha256(artifact.collapseMappings)) {
    errors.push("collapseMappingCanonicalHash:MISMATCH");
  }
  if (artifact.additionCanonicalHash !== sha256(artifact.additions)) errors.push("additionCanonicalHash:MISMATCH");
  if (!HASH_PATTERN.test(artifact.unchangedUnitSetHash || "")) errors.push("unchangedUnitSetHash:INVALID");
  const withoutArtifactHash = { ...artifact };
  delete withoutArtifactHash.artifactCanonicalHash;
  if (artifact.artifactCanonicalHash !== sha256(withoutArtifactHash)) errors.push("artifactCanonicalHash:MISMATCH");
  if (summary) compareCurrentTarget(summary, artifact, mappings, collapseMappings, additions, errors);
  return [...new Set(errors)].sort();
}

export function runCatalogCensusRoleMigrationCheck({
  root = DEFAULT_ROOT,
  artifactPath = DEFAULT_ARTIFACT_PATH,
} = {}) {
  const absoluteArtifactPath = path.isAbsolute(artifactPath) ? artifactPath : path.join(root, artifactPath);
  let artifact;
  try {
    artifact = JSON.parse(fs.readFileSync(absoluteArtifactPath, "utf8"));
  } catch (error) {
    return { ok: false, errors: [`ARTIFACT_READ_ERROR ${error.message}`], absoluteArtifactPath };
  }
  const census = buildCatalogSurfaceCensus({ root });
  if (census.errors.length > 0) {
    return {
      ok: false,
      errors: census.errors.map((error) => `CENSUS_ERROR ${error}`),
      artifact,
      absoluteArtifactPath,
    };
  }
  const summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  const errors = validateCatalogCensusRoleMigration({ artifact, summary });
  return { ok: errors.length === 0, errors, artifact, summary, absoluteArtifactPath };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const args = new Set(process.argv.slice(2));
  const unknown = [...args].filter((arg) => arg !== "--json");
  if (unknown.length > 0) {
    console.error(`Unsupported catalog census role migration arguments: ${unknown.join(", ")}`);
    process.exitCode = 1;
  } else {
    const result = runCatalogCensusRoleMigrationCheck();
    if (!result.ok) {
      if (args.has("--json")) console.log(JSON.stringify(result, null, 2));
      else for (const error of result.errors) console.error(error);
      process.exitCode = 1;
    } else if (args.has("--json")) {
      console.log(JSON.stringify({
        ok: true,
        migrationId: result.artifact.migrationId,
        sourceUnitCount: result.artifact.reconciliation.sourceUnitCount,
        targetUnitCount: result.artifact.reconciliation.targetUnitCount,
        mappedUnitCount: result.artifact.reconciliation.mappedUnitCount,
        collapsedSourceUnitCount: result.artifact.reconciliation.collapsedSourceUnitCount,
        addedUnitCount: result.artifact.reconciliation.addedUnitCount,
        roleCounts: result.summary.roleCounts,
        roleBindingHash: result.summary.roleBindingHash,
        artifactCanonicalHash: result.artifact.artifactCanonicalHash,
      }, null, 2));
    } else {
      console.log(
        `Catalog census role migration passed: ${result.artifact.reconciliation.sourceUnitCount} source units -> `
        + `${result.artifact.reconciliation.targetUnitCount} target units; `
        + `${result.artifact.reconciliation.mappedUnitCount} mapped `
        + `(${result.artifact.reconciliation.collapsedSourceUnitCount} collapsed), `
        + `${result.artifact.reconciliation.addedUnitCount} added, 0 removed.`,
      );
    }
  }
}
