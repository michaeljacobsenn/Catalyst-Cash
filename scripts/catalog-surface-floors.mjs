#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCatalogSurfaceCensus,
  summarizeCatalogSurfaceCensus,
} from "./catalog-surface-census.mjs";
import {
  COVERAGE_UNIT_ROLES,
  SURFACE_INVENTORY_METRIC_VERSION,
} from "./catalog-surface-inventory.mjs";
import {
  DEFAULT_ARTIFACT_PATH as CHAINED_MIGRATION_ARTIFACT_PATH,
  chainPolicyFor,
  isChainedMigrationSchema,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FLOOR_PATH = "catalog/surface-inventory-floors.json";
// A floor ratchet may cite only the committed migration chain head; its
// predecessor is resolved from that artifact's own committed chain policy.
const FLOOR_POLICY = "semantic-entity-value-and-role-acceptance-v3";
const ENTITY_ID_ENCODING = "sha256-96-base64url";
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const ROLE_NAMES = Object.values(COVERAGE_UNIT_ROLES).sort();
const VALIDATED_MIGRATION_AUTHORIZATIONS = new WeakMap();

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function catalogFloorAcceptanceHash(acceptanceChanges) {
  if (!Array.isArray(acceptanceChanges)) throw new TypeError("acceptanceChanges must be an array");
  return crypto.createHash("sha256").update(stableJson(acceptanceChanges)).digest("hex");
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, expected, field, errors) {
  if (!isPlainObject(value)) {
    errors.push(`${field} must be an object`);
    return false;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    errors.push(`${field} keys must be exactly ${wanted.join(", ")}`);
    return false;
  }
  return true;
}

function positiveInteger(value, field, errors) {
  if (!Number.isSafeInteger(value) || value < 1) {
    errors.push(`${field} must be a positive safe integer`);
    return false;
  }
  return true;
}

function nonnegativeInteger(value, field, errors) {
  if (!Number.isSafeInteger(value) || value < 0) {
    errors.push(`${field} must be a nonnegative safe integer`);
    return false;
  }
  return true;
}

function nonBlankString(value, field, errors) {
  if (typeof value !== "string" || value.trim() !== value || value.length === 0) {
    errors.push(`${field} must be a non-blank trimmed string`);
    return false;
  }
  return true;
}

function hashString(value, field, errors) {
  if (typeof value !== "string" || !HASH_PATTERN.test(value)) {
    errors.push(`${field} must be a lowercase SHA-256 hash`);
    return false;
  }
  return true;
}

function validateUniqueRecords(records, key, field, errors) {
  if (!Array.isArray(records)) {
    errors.push(`${field} must be an array`);
    return;
  }
  const seen = new Set();
  records.forEach((record, index) => {
    const value = record?.[key];
    if (!nonBlankString(value, `${field}[${index}].${key}`, errors)) return;
    if (seen.has(value)) errors.push(`${field} contains duplicate ${value}`);
    seen.add(value);
  });
}

function validateStringSet(values, field, errors, { allowEmpty = false } = {}) {
  if (!Array.isArray(values) || (!allowEmpty && values.length === 0)) {
    errors.push(`${field} must be ${allowEmpty ? "an" : "a non-empty"} array`);
    return;
  }
  const seen = new Set();
  let prior = null;
  values.forEach((value, index) => {
    if (!nonBlankString(value, `${field}[${index}]`, errors)) return;
    if (seen.has(value)) errors.push(`${field} contains duplicate ${value}`);
    if (prior != null && prior.localeCompare(value) > 0) errors.push(`${field} must be sorted`);
    seen.add(value);
    prior = value;
  });
}

function validateRoleCounts(value, expectedTotal, field, errors) {
  if (!exactKeys(value, ROLE_NAMES, field, errors)) return;
  let total = 0;
  for (const role of ROLE_NAMES) {
    if (!nonnegativeInteger(value[role], `${field}.${role}`, errors)) return;
    total += value[role];
  }
  if (total !== expectedTotal) {
    errors.push(`${field} must sum to ${expectedTotal}, received ${total}`);
  }
}

export function validateSurfaceInventoryFloorBaseline(baseline) {
  const errors = [];
  if (!exactKeys(
    baseline,
    [
      "schemaVersion", "metricVersion", "policy", "entityIdEncoding", "contractVersion",
      "acceptedInventoryHash", "acceptedCoverageUnitCount", "acceptedCoverageUnitHash",
      "acceptedFactUnitCount", "acceptedFactUnitHash", "acceptedRoleBindingHash",
      "acceptedRoleCounts", "reachability", "surfaces",
    ],
    "baseline",
    errors,
  )) return errors;
  if (baseline.schemaVersion !== 3) errors.push("baseline.schemaVersion must be 3");
  if (baseline.metricVersion !== SURFACE_INVENTORY_METRIC_VERSION) {
    errors.push(`baseline.metricVersion must be ${SURFACE_INVENTORY_METRIC_VERSION}`);
  }
  if (baseline.policy !== FLOOR_POLICY) errors.push(`baseline.policy must be ${FLOOR_POLICY}`);
  if (baseline.entityIdEncoding !== ENTITY_ID_ENCODING) {
    errors.push(`baseline.entityIdEncoding must be ${ENTITY_ID_ENCODING}`);
  }
  nonBlankString(baseline.contractVersion, "baseline.contractVersion", errors);
  hashString(baseline.acceptedInventoryHash, "baseline.acceptedInventoryHash", errors);
  positiveInteger(baseline.acceptedCoverageUnitCount, "baseline.acceptedCoverageUnitCount", errors);
  hashString(baseline.acceptedCoverageUnitHash, "baseline.acceptedCoverageUnitHash", errors);
  nonnegativeInteger(baseline.acceptedFactUnitCount, "baseline.acceptedFactUnitCount", errors);
  hashString(baseline.acceptedFactUnitHash, "baseline.acceptedFactUnitHash", errors);
  hashString(baseline.acceptedRoleBindingHash, "baseline.acceptedRoleBindingHash", errors);
  validateRoleCounts(
    baseline.acceptedRoleCounts,
    baseline.acceptedCoverageUnitCount,
    "baseline.acceptedRoleCounts",
    errors,
  );
  if (exactKeys(baseline.reachability, ["acceptedPathHash", "paths"], "baseline.reachability", errors)) {
    hashString(baseline.reachability.acceptedPathHash, "baseline.reachability.acceptedPathHash", errors);
    validateStringSet(baseline.reachability.paths, "baseline.reachability.paths", errors);
  }
  validateUniqueRecords(baseline.surfaces, "id", "baseline.surfaces", errors);

  for (const [surfaceIndex, surface] of (baseline.surfaces || []).entries()) {
    const field = `baseline.surfaces[${surfaceIndex}]`;
    if (!exactKeys(
      surface,
      [
        "id", "minimumEntityCount", "minimumSignalCount", "minimumCoverageUnitCount",
        "requiredCoverageUnitIds", "minimumFactUnitCount", "requiredFactUnitIds",
        "acceptedRoleBindingHash", "acceptedRoleCounts", "signals",
      ],
      field,
      errors,
    )) continue;
    if (!/^[A-Z][A-Z0-9_]*$/.test(surface.id)) errors.push(`${field}.id must use SCREAMING_SNAKE_CASE`);
    positiveInteger(surface.minimumEntityCount, `${field}.minimumEntityCount`, errors);
    positiveInteger(surface.minimumSignalCount, `${field}.minimumSignalCount`, errors);
    positiveInteger(surface.minimumCoverageUnitCount, `${field}.minimumCoverageUnitCount`, errors);
    validateStringSet(surface.requiredCoverageUnitIds, `${field}.requiredCoverageUnitIds`, errors);
    nonnegativeInteger(surface.minimumFactUnitCount, `${field}.minimumFactUnitCount`, errors);
    validateStringSet(surface.requiredFactUnitIds, `${field}.requiredFactUnitIds`, errors, { allowEmpty: true });
    hashString(surface.acceptedRoleBindingHash, `${field}.acceptedRoleBindingHash`, errors);
    validateRoleCounts(
      surface.acceptedRoleCounts,
      surface.minimumCoverageUnitCount,
      `${field}.acceptedRoleCounts`,
      errors,
    );
    validateUniqueRecords(surface.signals, "signal", `${field}.signals`, errors);
    for (const [signalIndex, signal] of (surface.signals || []).entries()) {
      const signalField = `${field}.signals[${signalIndex}]`;
      if (!exactKeys(signal, ["signal", "minimumEntityCount", "origins"], signalField, errors)) continue;
      positiveInteger(signal.minimumEntityCount, `${signalField}.minimumEntityCount`, errors);
      validateUniqueRecords(signal.origins, "origin", `${signalField}.origins`, errors);
      for (const [originIndex, origin] of (signal.origins || []).entries()) {
        const originField = `${signalField}.origins[${originIndex}]`;
        if (!exactKeys(
          origin,
          ["origin", "path", "minimumEntityCount", "requiredEntityIds", "acceptedValueHash"],
          originField,
          errors,
        )) continue;
        nonBlankString(origin.path, `${originField}.path`, errors);
        positiveInteger(origin.minimumEntityCount, `${originField}.minimumEntityCount`, errors);
        validateStringSet(origin.requiredEntityIds, `${originField}.requiredEntityIds`, errors);
        hashString(origin.acceptedValueHash, `${originField}.acceptedValueHash`, errors);
      }
    }
  }
  return [...new Set(errors)].sort();
}

function by(records, key) {
  return new Map((records || []).map((record) => [record[key], record]));
}

function digestEntityIds(entityIds) {
  const digests = (entityIds || []).map((entityId) =>
    crypto.createHash("sha256").update(entityId).digest().subarray(0, 12).toString("base64url"))
    .sort((left, right) => left.localeCompare(right));
  if (new Set(digests).size !== digests.length) {
    throw new Error("ENTITY_ID_DIGEST_COLLISION");
  }
  return digests;
}

function addedAndRemoved(currentValues, baselineValues) {
  const current = new Set(currentValues || []);
  const baseline = new Set(baselineValues || []);
  return {
    added: [...current].filter((value) => !baseline.has(value)).sort(),
    removed: [...baseline].filter((value) => !current.has(value)).sort(),
  };
}

function pushAcceptance(changes, kind, id, detail = null) {
  changes.push({ kind, id, ...(detail ? { detail } : {}) });
}

function validateCollisionMetric(metric, field, errors) {
  if (
    !isPlainObject(metric)
    || !Number.isSafeInteger(metric.identityCollisionCount)
    || metric.identityCollisionCount < 0
    || !HASH_PATTERN.test(metric.identityCollisionHash || "")
  ) {
    errors.push(`IDENTITY_COLLISION_METRIC_INVALID ${field}`);
    return;
  }
  if (metric.identityCollisionCount > 0) {
    errors.push(`SEMANTIC_IDENTITY_COLLISION ${field}: ${metric.identityCollisionCount}`);
  }
}

function digestEntityId(entityId) {
  return crypto.createHash("sha256").update(entityId).digest()
    .subarray(0, 12).toString("base64url");
}

export function buildCatalogFloorMigrationAuthorization({
  artifact,
  predecessorArtifact,
  predecessorRawBytes,
  summary = null,
  chainPolicy,
  resolveChainedArtifact = null,
} = {}) {
  if (!isChainedMigrationSchema(artifact?.schemaVersion)) {
    return {
      ok: false,
      errors: ["MIGRATION_ARTIFACT_INVALID artifact.schemaVersion:EXPECTED_4"],
      approvedCoverageRemovalCount: 0,
      approvedEntityRemovalCount: 0,
      approvedFactRemovalCount: 0,
    };
  }
  const errors = validateCatalogCensusRoleMigration({
    artifact,
    summary,
    predecessorArtifact,
    predecessorRawBytes,
    ...(chainPolicy ? { chainPolicy } : {}),
    ...(resolveChainedArtifact ? { resolveChainedArtifact } : {}),
  });
  if (errors.length > 0) {
    return {
      ok: false,
      errors: errors.map((error) => "MIGRATION_ARTIFACT_INVALID " + error),
      approvedCoverageRemovalCount: 0,
      approvedEntityRemovalCount: 0,
      approvedFactRemovalCount: 0,
    };
  }
  const approvedCoverageRemovals = new Set();
  const approvedEntityRemovals = new Set();
  const approvedFactRemovals = new Set();
  const approveRemoval = (source) => {
    approvedCoverageRemovals.add(
      source.surfaceId + ":" + digestEntityId(source.coverageUnitId)
    );
    approvedEntityRemovals.add([
      source.surfaceId,
      source.signal,
      source.origin,
      digestEntityId(source.entityPath),
    ].join(":"));
  };
  for (const mapping of artifact.identityMappings) {
    approveRemoval(mapping.source);
    // A canonical fact unit may leave the inventory only through a validated
    // RECORD_TOMBSTONE identity mapping onto its own tombstone fact unit, so the
    // retired identity stays in the census rather than disappearing.
    if (mapping.reasons.includes("RECORD_TOMBSTONE")
      && mapping.source.role === COVERAGE_UNIT_ROLES.CANONICAL_FACT) {
      approvedFactRemovals.add(
        mapping.source.surfaceId + ":" + digestEntityId(mapping.source.coverageUnitId)
      );
    }
  }
  // The retired record's delivery mirrors collapse onto the same tombstone; no
  // other collapse mapping authorizes a floor removal.
  for (const mapping of artifact.collapseMappings) {
    if (mapping.reasons.includes("RECORD_TOMBSTONE")) approveRemoval(mapping.source);
  }
  // Index and mirror listings of a retired record id, validated by the migration
  // to name a tombstoned id and to be absent from the current census.
  for (const entry of artifact.delistedEntities || []) {
    approvedEntityRemovals.add([
      entry.surfaceId,
      entry.signal,
      entry.origin,
      digestEntityId(entry.entityPath),
    ].join(":"));
  }
  const authorization = Object.freeze({
    ok: true,
    errors: Object.freeze([]),
    approvedCoverageRemovalCount: approvedCoverageRemovals.size,
    approvedEntityRemovalCount: approvedEntityRemovals.size,
    approvedFactRemovalCount: approvedFactRemovals.size,
  });
  VALIDATED_MIGRATION_AUTHORIZATIONS.set(authorization, {
    approvedCoverageRemovals,
    approvedEntityRemovals,
    approvedFactRemovals,
  });
  return authorization;
}

function migrationApproves(authorization, kind, id) {
  const approved = VALIDATED_MIGRATION_AUTHORIZATIONS.get(authorization);
  if (!approved) return false;
  const approvals = kind === "coverage"
    ? approved.approvedCoverageRemovals
    : kind === "fact"
      ? approved.approvedFactRemovals
      : approved.approvedEntityRemovals;
  return approvals.has(id);
}

export function evaluateSurfaceInventoryFloors(summary, baseline, options = {}) {
  const blockingErrors = validateSurfaceInventoryFloorBaseline(baseline);
  const migrationAuthorization = options.migrationAuthorization || null;
  if (migrationAuthorization) {
    if (!migrationAuthorization.ok) {
      blockingErrors.push(...migrationAuthorization.errors);
    } else if (!VALIDATED_MIGRATION_AUTHORIZATIONS.has(migrationAuthorization)) {
      blockingErrors.push("MIGRATION_AUTHORIZATION_UNVERIFIED");
    }
  }
  const acceptanceChanges = [];
  const reachabilityChanges = [];
  if (!isPlainObject(summary) || !Array.isArray(summary.surfaces) || !Array.isArray(summary.inventoryComponents)) {
    blockingErrors.push("CENSUS_SUMMARY_INVALID surfaces and inventoryComponents are required");
    return {
      ok: false,
      errors: [...new Set(blockingErrors)].sort(),
      blockingErrors: [...new Set(blockingErrors)].sort(),
      acceptanceChanges,
      reachabilityChanges,
      ratchets: acceptanceChanges,
    };
  }
  if (summary.inventoryMetricVersion !== SURFACE_INVENTORY_METRIC_VERSION) {
    blockingErrors.push(`CENSUS_METRIC_VERSION_INVALID ${String(summary.inventoryMetricVersion)}`);
  }
  if (!HASH_PATTERN.test(summary.inventoryHash || "")) blockingErrors.push("CENSUS_INVENTORY_HASH_INVALID");
  if (!HASH_PATTERN.test(summary.coverageUnitHash || "")
    || !Number.isSafeInteger(summary.coverageUnitCount)
    || summary.coverageUnitCount < 1) {
    blockingErrors.push("CENSUS_COVERAGE_UNIT_METRIC_INVALID");
  }
  if (!HASH_PATTERN.test(summary.factUnitHash || "")
    || !Number.isSafeInteger(summary.factUnitCount)
    || summary.factUnitCount < 0) {
    blockingErrors.push("CENSUS_FACT_UNIT_METRIC_INVALID");
  }
  if (!HASH_PATTERN.test(summary.roleBindingHash || "")) {
    blockingErrors.push("CENSUS_ROLE_BINDING_HASH_INVALID");
  }
  validateRoleCounts(summary.roleCounts, summary.coverageUnitCount, "summary.roleCounts", blockingErrors);
  if (
    !Number.isSafeInteger(summary.identityCollisionCount)
    || summary.identityCollisionCount < 0
    || !HASH_PATTERN.test(summary.identityCollisionHash || "")
  ) {
    blockingErrors.push("CENSUS_IDENTITY_COLLISION_METRIC_INVALID");
  } else if (summary.identityCollisionCount > 0) {
    blockingErrors.push(`CENSUS_SEMANTIC_IDENTITY_COLLISION ${summary.identityCollisionCount}`);
  }
  if (!HASH_PATTERN.test(summary.reachabilityHash || "")) blockingErrors.push("CENSUS_REACHABILITY_HASH_INVALID");
  if (blockingErrors.length > 0) {
    return {
      ok: false,
      errors: [...new Set(blockingErrors)].sort(),
      blockingErrors: [...new Set(blockingErrors)].sort(),
      acceptanceChanges,
      reachabilityChanges,
      ratchets: acceptanceChanges,
    };
  }

  if (baseline.contractVersion !== summary.contractVersion) {
    pushAcceptance(acceptanceChanges, "CONTRACT_VERSION_CHANGED", "contract", `${baseline.contractVersion} -> ${summary.contractVersion}`);
  }
  if (baseline.acceptedInventoryHash !== summary.inventoryHash) {
    pushAcceptance(acceptanceChanges, "INVENTORY_HASH_CHANGED", "catalog", `${baseline.acceptedInventoryHash} -> ${summary.inventoryHash}`);
  }
  if (baseline.acceptedCoverageUnitHash !== summary.coverageUnitHash
    || baseline.acceptedCoverageUnitCount !== summary.coverageUnitCount) {
    pushAcceptance(
      acceptanceChanges,
      "COVERAGE_UNIT_SET_CHANGED",
      "catalog",
      `${baseline.acceptedCoverageUnitCount}/${baseline.acceptedCoverageUnitHash} -> ${summary.coverageUnitCount}/${summary.coverageUnitHash}`,
    );
  }
  if (baseline.acceptedFactUnitHash !== summary.factUnitHash
    || baseline.acceptedFactUnitCount !== summary.factUnitCount) {
    pushAcceptance(
      acceptanceChanges,
      "FACT_UNIT_SET_CHANGED",
      "catalog",
      `${baseline.acceptedFactUnitCount}/${baseline.acceptedFactUnitHash} -> ${summary.factUnitCount}/${summary.factUnitHash}`,
    );
  }
  if (baseline.acceptedRoleBindingHash !== summary.roleBindingHash) {
    pushAcceptance(acceptanceChanges, "ROLE_BINDING_HASH_CHANGED", "catalog", `${baseline.acceptedRoleBindingHash} -> ${summary.roleBindingHash}`);
  }

  const currentSurfaces = by(summary.surfaces, "id");
  const baselineSurfaces = by(baseline.surfaces, "id");
  for (const id of currentSurfaces.keys()) {
    if (!baselineSurfaces.has(id)) pushAcceptance(acceptanceChanges, "SURFACE_ADDED", id);
  }
  for (const id of baselineSurfaces.keys()) {
    if (!currentSurfaces.has(id)) blockingErrors.push(`SURFACE_REMOVED ${id}`);
  }

  for (const [id, current] of currentSurfaces) {
    const floor = baselineSurfaces.get(id);
    if (!floor) continue;
    const metric = current.inventoryMetric;
    if (!isPlainObject(metric) || !Array.isArray(metric.signals)) {
      blockingErrors.push(`SURFACE_METRIC_INVALID ${id}`);
      continue;
    }
    validateCollisionMetric(metric, `surface:${id}`, blockingErrors);
    if (!Array.isArray(metric.coverageUnitIds)
      || metric.coverageUnitCount !== metric.coverageUnitIds.length
      || !HASH_PATTERN.test(metric.coverageUnitHash || "")) {
      blockingErrors.push(`SURFACE_COVERAGE_UNIT_METRIC_INVALID ${id}`);
      continue;
    }
    if (!Array.isArray(metric.factUnitIds)
      || metric.factUnitCount !== metric.factUnitIds.length
      || !HASH_PATTERN.test(metric.factUnitHash || "")) {
      blockingErrors.push(`SURFACE_FACT_UNIT_METRIC_INVALID ${id}`);
      continue;
    }
    validateRoleCounts(metric.roleCounts, metric.coverageUnitCount, `surface:${id}.roleCounts`, blockingErrors);
    if (!HASH_PATTERN.test(metric.roleBindingHash || "")) {
      blockingErrors.push(`SURFACE_ROLE_BINDING_HASH_INVALID ${id}`);
      continue;
    }
    if (metric.coverageUnitCount < floor.minimumCoverageUnitCount) {
      blockingErrors.push(
        `SURFACE_COVERAGE_UNIT_SHRINK ${id}: current ${metric.coverageUnitCount} is below floor ${floor.minimumCoverageUnitCount}`,
      );
    }
    const coverageChanges = addedAndRemoved(
      digestEntityIds(metric.coverageUnitIds),
      floor.requiredCoverageUnitIds,
    );
    for (const unitId of coverageChanges.removed) {
      const removalId = `${id}:${unitId}`;
      if (!migrationApproves(migrationAuthorization, "coverage", removalId)) {
        blockingErrors.push(`COVERAGE_UNIT_REMOVED ${removalId}`);
      }
    }
    for (const unitId of coverageChanges.added) {
      pushAcceptance(acceptanceChanges, "COVERAGE_UNIT_ADDED", `${id}:${unitId}`);
    }
    if (metric.factUnitCount < floor.minimumFactUnitCount) {
      blockingErrors.push(
        `SURFACE_FACT_UNIT_SHRINK ${id}: current ${metric.factUnitCount} is below floor ${floor.minimumFactUnitCount}`,
      );
    }
    const factChanges = addedAndRemoved(digestEntityIds(metric.factUnitIds), floor.requiredFactUnitIds);
    for (const unitId of factChanges.removed) {
      const removalId = `${id}:${unitId}`;
      if (!migrationApproves(migrationAuthorization, "fact", removalId)) {
        blockingErrors.push(`FACT_UNIT_REMOVED ${removalId}`);
      }
    }
    for (const unitId of factChanges.added) {
      pushAcceptance(acceptanceChanges, "FACT_UNIT_ADDED", `${id}:${unitId}`);
    }
    if (metric.roleBindingHash !== floor.acceptedRoleBindingHash) {
      pushAcceptance(
        acceptanceChanges,
        "SURFACE_ROLE_BINDING_CHANGED",
        id,
        `${floor.acceptedRoleBindingHash} -> ${metric.roleBindingHash}`,
      );
    }
    if (metric.entityCount < floor.minimumEntityCount) {
      blockingErrors.push(`SURFACE_ENTITY_SHRINK ${id}: current ${metric.entityCount} is below floor ${floor.minimumEntityCount}`);
    }
    if (metric.signalCount < floor.minimumSignalCount) {
      blockingErrors.push(`SURFACE_SIGNAL_SHRINK ${id}: current ${metric.signalCount} is below floor ${floor.minimumSignalCount}`);
    }

    const currentSignals = by(metric.signals, "signal");
    const floorSignals = by(floor.signals, "signal");
    for (const signal of currentSignals.keys()) {
      if (!floorSignals.has(signal)) pushAcceptance(acceptanceChanges, "SIGNAL_ADDED", `${id}:${signal}`);
    }
    for (const signal of floorSignals.keys()) {
      if (!currentSignals.has(signal)) blockingErrors.push(`SIGNAL_REMOVED ${id}:${signal}`);
    }
    for (const [signal, currentSignal] of currentSignals) {
      const signalFloor = floorSignals.get(signal);
      if (!signalFloor) continue;
      validateCollisionMetric(currentSignal, `signal:${id}:${signal}`, blockingErrors);
      if (currentSignal.entityCount < signalFloor.minimumEntityCount) {
        blockingErrors.push(
          `SIGNAL_ENTITY_SHRINK ${id}:${signal}: current ${currentSignal.entityCount} is below floor ${signalFloor.minimumEntityCount}`,
        );
      }
      const currentOrigins = by(currentSignal.origins, "origin");
      const floorOrigins = by(signalFloor.origins, "origin");
      for (const origin of currentOrigins.keys()) {
        if (!floorOrigins.has(origin)) pushAcceptance(acceptanceChanges, "SIGNAL_ORIGIN_ADDED", `${id}:${signal}:${origin}`);
      }
      for (const origin of floorOrigins.keys()) {
        if (!currentOrigins.has(origin)) blockingErrors.push(`SIGNAL_ORIGIN_REMOVED ${id}:${signal}:${origin}`);
      }
      for (const [origin, currentOrigin] of currentOrigins) {
        const originFloor = floorOrigins.get(origin);
        if (!originFloor) continue;
        validateCollisionMetric(currentOrigin, `origin:${id}:${signal}:${origin}`, blockingErrors);
        if (currentOrigin.entityCount < originFloor.minimumEntityCount) {
          blockingErrors.push(
            `SIGNAL_ORIGIN_ENTITY_SHRINK ${id}:${signal}:${origin}: current ${currentOrigin.entityCount} is below floor ${originFloor.minimumEntityCount}`,
          );
        }
        let currentEntityIds;
        try {
          currentEntityIds = digestEntityIds(currentOrigin.entityIds);
        } catch (error) {
          blockingErrors.push(`${error.message} ${id}:${signal}:${origin}`);
          continue;
        }
        const entityChanges = addedAndRemoved(currentEntityIds, originFloor.requiredEntityIds);
        for (const entityId of entityChanges.removed) {
          const removalId = `${id}:${signal}:${origin}:${entityId}`;
          if (!migrationApproves(migrationAuthorization, "entity", removalId)) {
            blockingErrors.push(`ENTITY_REMOVED ${removalId}`);
          }
        }
        for (const entityId of entityChanges.added) {
          pushAcceptance(acceptanceChanges, "ENTITY_ADDED", `${id}:${signal}:${origin}:${entityId}`);
        }
        if (currentOrigin.valueHash !== originFloor.acceptedValueHash) {
          pushAcceptance(
            acceptanceChanges,
            "SIGNAL_ORIGIN_VALUE_CHANGED",
            `${id}:${signal}:${origin}`,
            `${originFloor.acceptedValueHash} -> ${currentOrigin.valueHash}`,
          );
        }
      }
    }
  }

  const currentPaths = summary.inventoryComponents.map((component) => component.path).sort();
  const pathChanges = addedAndRemoved(currentPaths, baseline.reachability.paths);
  for (const componentPath of pathChanges.added) {
    reachabilityChanges.push({ kind: "COMPONENT_REACHABLE", path: componentPath });
    pushAcceptance(acceptanceChanges, "COMPONENT_REACHABLE", componentPath);
  }
  for (const componentPath of pathChanges.removed) {
    reachabilityChanges.push({ kind: "COMPONENT_UNREACHABLE", path: componentPath });
    pushAcceptance(acceptanceChanges, "COMPONENT_UNREACHABLE", componentPath);
  }
  if (summary.reachabilityHash !== baseline.reachability.acceptedPathHash) {
    reachabilityChanges.push({
      kind: "REACHABILITY_HASH_CHANGED",
      from: baseline.reachability.acceptedPathHash,
      to: summary.reachabilityHash,
    });
  }

  const uniqueBlocking = [...new Set(blockingErrors)].sort();
  const sortedAcceptance = acceptanceChanges.sort((left, right) =>
    left.kind.localeCompare(right.kind) || left.id.localeCompare(right.id));
  const errors = [
    ...uniqueBlocking,
    ...sortedAcceptance.map((change) => `ACCEPTANCE_REQUIRED ${change.kind} ${change.id}${change.detail ? ` ${change.detail}` : ""}`),
  ];
  return {
    ok: errors.length === 0,
    errors,
    blockingErrors: uniqueBlocking,
    acceptanceChanges: sortedAcceptance,
    reachabilityChanges: reachabilityChanges.sort((left, right) =>
      left.kind.localeCompare(right.kind) || String(left.path || "").localeCompare(String(right.path || ""))),
    ratchets: sortedAcceptance,
  };
}

export function buildSurfaceInventoryFloorBaseline(
  summary,
  previousBaseline = null,
  { acceptanceHash = null, migrationAuthorization = null } = {},
) {
  if (previousBaseline) {
    const evaluation = evaluateSurfaceInventoryFloors(summary, previousBaseline, {
      migrationAuthorization,
    });
    if (evaluation.blockingErrors.length > 0) throw new Error(evaluation.blockingErrors.join("\n"));
    if (evaluation.acceptanceChanges.length > 0) {
      const expectedAcceptanceHash = catalogFloorAcceptanceHash(evaluation.acceptanceChanges);
      if (acceptanceHash !== expectedAcceptanceHash) {
        throw new Error(`ACCEPTANCE_HASH_REQUIRED ${expectedAcceptanceHash}`);
      }
    }
  }
  return {
    schemaVersion: 3,
    metricVersion: SURFACE_INVENTORY_METRIC_VERSION,
    policy: FLOOR_POLICY,
    entityIdEncoding: ENTITY_ID_ENCODING,
    contractVersion: summary.contractVersion,
    acceptedInventoryHash: summary.inventoryHash,
    acceptedCoverageUnitCount: summary.coverageUnitCount,
    acceptedCoverageUnitHash: summary.coverageUnitHash,
    acceptedFactUnitCount: summary.factUnitCount,
    acceptedFactUnitHash: summary.factUnitHash,
    acceptedRoleBindingHash: summary.roleBindingHash,
    acceptedRoleCounts: { ...summary.roleCounts },
    reachability: {
      acceptedPathHash: summary.reachabilityHash,
      paths: summary.inventoryComponents.map((component) => component.path)
        .sort((left, right) => left.localeCompare(right)),
    },
    surfaces: [...summary.surfaces]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((surface) => ({
        id: surface.id,
        minimumEntityCount: surface.inventoryMetric.entityCount,
        minimumSignalCount: surface.inventoryMetric.signalCount,
        minimumCoverageUnitCount: surface.inventoryMetric.coverageUnitCount,
        requiredCoverageUnitIds: digestEntityIds(surface.inventoryMetric.coverageUnitIds),
        minimumFactUnitCount: surface.inventoryMetric.factUnitCount,
        requiredFactUnitIds: digestEntityIds(surface.inventoryMetric.factUnitIds),
        acceptedRoleBindingHash: surface.inventoryMetric.roleBindingHash,
        acceptedRoleCounts: { ...surface.inventoryMetric.roleCounts },
        signals: [...surface.inventoryMetric.signals]
          .sort((left, right) => left.signal.localeCompare(right.signal))
          .map((signal) => ({
            signal: signal.signal,
            minimumEntityCount: signal.entityCount,
            origins: [...signal.origins]
              .sort((left, right) => left.origin.localeCompare(right.origin))
              .map((origin) => ({
                origin: origin.origin,
                path: origin.path,
                minimumEntityCount: origin.entityCount,
                requiredEntityIds: digestEntityIds(origin.entityIds),
                acceptedValueHash: origin.valueHash,
              })),
          })),
      })),
  };
}

export function runSurfaceInventoryFloorCheck({
  root = DEFAULT_ROOT,
  floorPath = DEFAULT_FLOOR_PATH,
  migrationArtifactPath = null,
  chainPolicy,
} = {}) {
  const census = buildCatalogSurfaceCensus({ root });
  if (census.errors.length > 0) {
    const blockingErrors = census.errors.map((error) => `CENSUS_ERROR ${error}`);
    return { ok: false, errors: blockingErrors, blockingErrors, acceptanceChanges: [], reachabilityChanges: [], ratchets: [] };
  }
  let summary;
  try {
    summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  } catch (error) {
    const blockingErrors = [`CENSUS_ERROR ${error.message}`];
    return { ok: false, errors: blockingErrors, blockingErrors, acceptanceChanges: [], reachabilityChanges: [], ratchets: [] };
  }
  const absoluteFloorPath = path.isAbsolute(floorPath) ? floorPath : path.join(root, floorPath);
  let baseline;
  try {
    baseline = JSON.parse(fs.readFileSync(absoluteFloorPath, "utf8"));
  } catch (error) {
    const blockingErrors = [`BASELINE_READ_ERROR ${error.message}`];
    return { ok: false, errors: blockingErrors, blockingErrors, acceptanceChanges: [], reachabilityChanges: [], ratchets: [], summary };
  }
  let migrationAuthorization = null;
  if (migrationArtifactPath !== null) {
    if (migrationArtifactPath !== CHAINED_MIGRATION_ARTIFACT_PATH) {
      const blockingErrors = ["MIGRATION_ARTIFACT_PATH_UNPINNED"];
      return {
        ok: false,
        errors: blockingErrors,
        blockingErrors,
        acceptanceChanges: [],
        reachabilityChanges: [],
        ratchets: [],
        summary,
        baseline,
        absoluteFloorPath,
      };
    }
    try {
      const artifact = JSON.parse(
        fs.readFileSync(path.join(root, CHAINED_MIGRATION_ARTIFACT_PATH), "utf8"),
      );
      const headPolicy = chainPolicyFor(artifact?.migrationId);
      if (!headPolicy) throw new Error("chain head has no committed chain policy");
      const predecessorRawBytes = fs.readFileSync(path.join(root, headPolicy.artifactPath));
      const predecessorArtifact = JSON.parse(predecessorRawBytes.toString("utf8"));
      migrationAuthorization = buildCatalogFloorMigrationAuthorization({
        artifact,
        predecessorArtifact,
        predecessorRawBytes,
        summary,
        ...(chainPolicy ? { chainPolicy } : {}),
        resolveChainedArtifact: (relative) => {
          try {
            const rawBytes = fs.readFileSync(path.join(root, relative));
            return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
          } catch {
            return null;
          }
        },
      });
    } catch (error) {
      const blockingErrors = ["MIGRATION_ARTIFACT_READ_ERROR " + error.message];
      return {
        ok: false,
        errors: blockingErrors,
        blockingErrors,
        acceptanceChanges: [],
        reachabilityChanges: [],
        ratchets: [],
        summary,
        baseline,
        absoluteFloorPath,
      };
    }
  }
  return {
    ...evaluateSurfaceInventoryFloors(summary, baseline, { migrationAuthorization }),
    summary,
    baseline,
    migrationAuthorization,
    absoluteFloorPath,
  };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const rawArgs = process.argv.slice(2);
  const acceptanceArguments = rawArgs.filter((arg) => arg.startsWith("--acceptance-hash="));
  const migrationArguments = rawArgs.filter((arg) => arg.startsWith("--migration-artifact="));
  const acceptanceHash = acceptanceArguments.length === 1
    ? acceptanceArguments[0].slice("--acceptance-hash=".length)
    : null;
  const migrationArtifactPath = migrationArguments.length === 1
    ? migrationArguments[0].slice("--migration-artifact=".length)
    : null;
  const args = new Set(rawArgs.filter((arg) =>
    !arg.startsWith("--acceptance-hash=") &&
    !arg.startsWith("--migration-artifact=")));
  const allowed = new Set(["--json", "--ratchet", "--print-baseline"]);
  const unknown = [...args].filter((arg) => !allowed.has(arg));
  if (unknown.length > 0 || acceptanceArguments.length > 1
    || migrationArguments.length > 1
    || (acceptanceHash !== null && !HASH_PATTERN.test(acceptanceHash))
    || (acceptanceHash !== null && !args.has("--ratchet"))
    || (migrationArtifactPath !== null && !args.has("--ratchet"))
    || (migrationArtifactPath !== null
      && migrationArtifactPath !== CHAINED_MIGRATION_ARTIFACT_PATH)
    || (args.has("--ratchet") && args.has("--print-baseline"))) {
    console.error(`Unsupported catalog floor arguments: ${unknown.join(", ") || "conflicting modes"}`);
    process.exitCode = 1;
  } else if (args.has("--print-baseline")) {
    const census = buildCatalogSurfaceCensus();
    if (census.errors.length > 0) {
      for (const error of census.errors) console.error(`CENSUS_ERROR ${error}`);
      process.exitCode = 1;
    } else {
      const summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
      console.log(JSON.stringify(buildSurfaceInventoryFloorBaseline(summary), null, 2));
    }
  } else {
    const result = runSurfaceInventoryFloorCheck({
      migrationArtifactPath,
    });
    if (args.has("--ratchet")) {
      if (result.blockingErrors.length > 0) {
        for (const error of result.blockingErrors) console.error(error);
        process.exitCode = 1;
      } else {
        const next = buildSurfaceInventoryFloorBaseline(
          result.summary,
          result.baseline,
          {
            acceptanceHash,
            migrationAuthorization: result.migrationAuthorization,
          },
        );
        fs.writeFileSync(result.absoluteFloorPath, JSON.stringify(next, null, 2) + "\n");
        console.log(`Catalog semantic inventory accepted across ${next.surfaces.length} surfaces.`);
      }
    } else if (!result.ok) {
      if (args.has("--json")) console.log(JSON.stringify(result, null, 2));
      else for (const error of result.errors) console.error(error);
      process.exitCode = 1;
    } else if (args.has("--json")) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `Catalog semantic inventory floors passed for ${result.summary.surfaceCount} surfaces; `
        + `${result.reachabilityChanges.length} non-blocking reachability change(s).`,
      );
    }
  }
}
