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
import { reconcileCatalogFloorHistory } from "./catalog-floor-migration-history.mjs";
import { captureCatalogFloorCurrentCensus, verifyCatalogFloorInputs } from "./catalog-floor-input-snapshot.mjs";
import {
  DEFAULT_ARTIFACT_PATH as CHAINED_MIGRATION_ARTIFACT_PATH,
  chainPolicyFor,
  isChainedMigrationSchema,
  preflightExactCatalogCensusSourcePolicy,
  reproduceExactCatalogCensusSource,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FLOOR_PATH = "catalog/surface-inventory-floors.json";
// A floor ratchet may cite only the committed migration chain head; its
// predecessor is resolved from that artifact's own committed chain policy.
const FLOOR_POLICY = "semantic-entity-value-and-role-acceptance-v4";
// v3 baselines stay readable so a committed v3 file can be carried forward; a
// v4 evaluation of a v3 baseline always reports the policy step as an
// acceptance change, so it can never pass until a ratchet binds it.
const READABLE_FLOOR_POLICIES = new Set([
  "semantic-entity-value-and-role-acceptance-v3",
  FLOOR_POLICY,
]);
const ENTITY_ID_ENCODING = "sha256-96-base64url";
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const ROLE_NAMES = Object.values(COVERAGE_UNIT_ROLES).sort();
const VALIDATED_MIGRATION_AUTHORIZATIONS = new WeakMap();
// A DERIVED unit may leave the inventory through a chained collapse mapping only
// for these reasons: its implementation moved out of a census-owned origin, or a
// fail-closed result replaced it. Canonical facts and deterministic policy units
// never retire through a collapse; they keep the identity-mapping-only rule.
const DERIVED_RETIREMENT_REASONS = new Set([
  "EXTRACTED_DERIVED_IMPLEMENTATION",
  "FAIL_CLOSED_REPLACEMENT",
]);
// Governed derivative listings are origins that a canonical producer rewrites
// wholesale under that producer's own gate: the rewards evidence receipt
// (catalog:rewards-evidence:receipt:check binds its rows to the accepted evidence
// artifact), its published mirrors (catalog:rewards:sync:check binds them to the
// bundled receipt), and the source coverage baseline (its writer refuses any
// membership change without a digest-bound row-membership-change approval).
// Row-level entity churn in these listings is an acceptance-required change that
// the ratchet hash binds, never a silent pass and never a blocking inventory
// loss. Structural fields remain coverage units and keep the migration-only
// removal rule, and no canonical fact lives in any of them. The receipt and its
// mirrors churn as whole origins; in the source coverage baseline only the
// REWARDS_EVIDENCE rowIds pin churns with the receipt, and every other listing
// there (welcome-bonus rowIds, debt, exemptions) keeps the migration rule.
const GOVERNED_DERIVATIVE_LISTING_ORIGINS = Object.freeze({
  CATALOG_SOURCE_COVERAGE_BASELINE: Object.freeze({
    "input:catalog/evidence/source-coverage-baseline.json": Object.freeze({
      "catalog/evidence/source-coverage-baseline.json": "rewards-evidence-row-pins",
    }),
  }),
  REWARDS_CATALOG: Object.freeze({
    "table:src/modules/rewardsEvidenceReceipt.js#REWARDS_EVIDENCE_RECEIPT": Object.freeze({
      "src/modules/rewardsEvidenceReceipt.js": "origin",
    }),
    "payload:REWARDS_EVIDENCE": Object.freeze({
      "public/data/catalog.json": "origin",
      "site/data/catalog.json": "origin",
    }),
  }),
});
const REWARDS_EVIDENCE_ROW_PIN_PATH_PREFIX = "$/sections/REWARDS_EVIDENCE/rowIds/@value=";
// The published REWARDS_CATALOG payload lists every card the bundled catalog
// composes from its source modules, so it is the roster a receipt pin may name.
const REWARDS_CATALOG_ROSTER = Object.freeze({
  surfaceId: "REWARDS_CATALOG",
  signal: "payload:REWARDS_CATALOG",
  origin: "public/data/catalog.json",
});
function governedListingChurn(surfaceId, signal, origin) {
  return GOVERNED_DERIVATIVE_LISTING_ORIGINS[surfaceId]?.[signal]?.[origin] || null;
}
// A removed baseline pin is churn only when it names a card that the published
// catalog still lists; a pin whose card left the catalog is a real removal.
function rewardsEvidenceRowPinDigests(summary) {
  const cards = summary.surfaces.find((surface) => surface.id === REWARDS_CATALOG_ROSTER.surfaceId)
    ?.inventoryMetric?.signals?.find((signal) => signal.signal === REWARDS_CATALOG_ROSTER.signal)
    ?.origins?.find((candidate) => candidate.origin === REWARDS_CATALOG_ROSTER.origin)
    ?.entityIds || [];
  const digests = new Set();
  for (const entityPath of cards) {
    const match = /^\$\/([^/@][^/]*)$/.exec(String(entityPath));
    if (match) digests.add(digestEntityId(REWARDS_EVIDENCE_ROW_PIN_PATH_PREFIX + match[1]));
  }
  return digests;
}
function governedListingAccepts(churn, entityId, rowPinDigests) {
  if (churn === "origin") return true;
  if (churn === "rewards-evidence-row-pins") return rowPinDigests.has(entityId);
  return false;
}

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
  if (!READABLE_FLOOR_POLICIES.has(baseline.policy)) {
    errors.push(`baseline.policy must be one of ${[...READABLE_FLOOR_POLICIES].join(", ")}`);
  }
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
  baselineRawBytes = null,
  inputSnapshot = null,
  summary = null,
  chainPolicy,
  resolveChainedArtifact = null,
  root = DEFAULT_ROOT,
  onSubprocess = null,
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
  let authorizedArtifacts = [artifact];
  let supplementalListings = [];
  let historyEvidence = null;
  if (baselineRawBytes != null) {
    const history = reconcileCatalogFloorHistory({
      root, artifact, baselineRawBytes, summary, chainPolicy, onSubprocess, inputSnapshot,
    });
    if (!history.ok) return {
      ok: false, errors: history.errors, approvedCoverageRemovalCount: 0,
      approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0,
    };
    authorizedArtifacts = history.artifacts;
    supplementalListings = history.listings;
    inputSnapshot = history.inputSnapshot;
    historyEvidence = { policySha256: history.policySha256, links: history.receipt };
  } else {
    const sourcePreflight = preflightExactCatalogCensusSourcePolicy({ artifact, chainPolicy });
    if (!sourcePreflight.ok) {
      return {
        ok: false,
        errors: ["MIGRATION_ARTIFACT_INVALID " + sourcePreflight.error],
        approvedCoverageRemovalCount: 0,
        approvedEntityRemovalCount: 0,
        approvedFactRemovalCount: 0,
      };
    }
    const sourceEvidence = artifact?.schemaVersion === 6
      ? reproduceExactCatalogCensusSource({ artifact, root, chainPolicy, onSubprocess })
      : { sourceSummary: null, sourceSummaryRawBytes: null, sourceInputs: null };
    if (artifact?.schemaVersion === 6 && (sourceEvidence.error
      || sourceEvidence.sourceSummary == null || sourceEvidence.sourceSummaryRawBytes == null || sourceEvidence.sourceInputs == null)) {
      return {
        ok: false,
        errors: ["MIGRATION_ARTIFACT_INVALID sourceAttestation:EXACT_SOURCE_EVIDENCE_REQUIRED"],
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
      ...sourceEvidence,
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
  for (const artifact of authorizedArtifacts) {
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
    // The retired record's delivery mirrors collapse onto the same tombstone. A
    // DERIVED source may also retire through a collapse whose every reason is a
    // derived-retirement reason; no other collapse mapping authorizes a removal.
    for (const mapping of artifact.collapseMappings) {
      if (mapping.reasons.includes("RECORD_TOMBSTONE")) approveRemoval(mapping.source);
      else if (
        mapping.source.role === COVERAGE_UNIT_ROLES.DERIVED
        && mapping.reasons.length > 0
        && mapping.reasons.every((reason) => DERIVED_RETIREMENT_REASONS.has(reason))
      ) {
        approveRemoval(mapping.source);
      }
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
  }
  // Exact supplemental module listings never authorize coverage or fact loss.
  for (const listing of supplementalListings) {
    approvedEntityRemovals.add([
      listing.surfaceId, listing.signal, listing.origin, digestEntityId(listing.entityPath),
    ].join(":"));
  }
  const authorization = Object.freeze({
    ok: true,
    errors: Object.freeze([]),
    approvedCoverageRemovalCount: approvedCoverageRemovals.size,
    approvedEntityRemovalCount: approvedEntityRemovals.size,
    approvedFactRemovalCount: approvedFactRemovals.size,
    ...(historyEvidence ? { historyEvidence } : {}),
  });
  VALIDATED_MIGRATION_AUTHORIZATIONS.set(authorization, {
    approvedCoverageRemovals,
    approvedEntityRemovals,
    approvedFactRemovals,
    inputSnapshot,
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
    } else {
      const snapshot = VALIDATED_MIGRATION_AUTHORIZATIONS.get(migrationAuthorization).inputSnapshot;
      if (snapshot) blockingErrors.push(...verifyCatalogFloorInputs(snapshot, { summary, baseline }));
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

  if (baseline.policy !== FLOOR_POLICY) {
    pushAcceptance(acceptanceChanges, "POLICY_CHANGED", "floors", `${baseline.policy} -> ${FLOOR_POLICY}`);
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
  const rowPinDigests = rewardsEvidenceRowPinDigests(summary);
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

    // Removals are gathered before any shrink floor is judged, so that a floor
    // may fall only by exactly the removals the chain head (or a generated
    // evidence-delivery origin's acceptance) explains; every other removal blocks.
    const coverageChanges = addedAndRemoved(
      digestEntityIds(metric.coverageUnitIds),
      floor.requiredCoverageUnitIds,
    );
    let approvedCoverageRemovals = 0;
    for (const unitId of coverageChanges.removed) {
      const removalId = `${id}:${unitId}`;
      if (migrationApproves(migrationAuthorization, "coverage", removalId)) approvedCoverageRemovals += 1;
      else blockingErrors.push(`COVERAGE_UNIT_REMOVED ${removalId}`);
    }
    for (const unitId of coverageChanges.added) {
      pushAcceptance(acceptanceChanges, "COVERAGE_UNIT_ADDED", `${id}:${unitId}`);
    }
    if (metric.coverageUnitCount + approvedCoverageRemovals < floor.minimumCoverageUnitCount) {
      blockingErrors.push(
        `SURFACE_COVERAGE_UNIT_SHRINK ${id}: current ${metric.coverageUnitCount} is below floor ${floor.minimumCoverageUnitCount}`,
      );
    }
    const factChanges = addedAndRemoved(digestEntityIds(metric.factUnitIds), floor.requiredFactUnitIds);
    let approvedFactRemovals = 0;
    for (const unitId of factChanges.removed) {
      const removalId = `${id}:${unitId}`;
      if (migrationApproves(migrationAuthorization, "fact", removalId)) approvedFactRemovals += 1;
      else blockingErrors.push(`FACT_UNIT_REMOVED ${removalId}`);
    }
    for (const unitId of factChanges.added) {
      pushAcceptance(acceptanceChanges, "FACT_UNIT_ADDED", `${id}:${unitId}`);
    }
    if (metric.factUnitCount + approvedFactRemovals < floor.minimumFactUnitCount) {
      blockingErrors.push(
        `SURFACE_FACT_UNIT_SHRINK ${id}: current ${metric.factUnitCount} is below floor ${floor.minimumFactUnitCount}`,
      );
    }
    if (metric.roleBindingHash !== floor.acceptedRoleBindingHash) {
      pushAcceptance(
        acceptanceChanges,
        "SURFACE_ROLE_BINDING_CHANGED",
        id,
        `${floor.acceptedRoleBindingHash} -> ${metric.roleBindingHash}`,
      );
    }

    const currentSignals = by(metric.signals, "signal");
    const floorSignals = by(floor.signals, "signal");
    for (const signal of currentSignals.keys()) {
      if (!floorSignals.has(signal)) pushAcceptance(acceptanceChanges, "SIGNAL_ADDED", `${id}:${signal}`);
    }
    // An origin's floor entities are all explained when each one is a removal the
    // chain head approved; a whole signal is explained when every origin is.
    const originExplained = (signal, originFloor) => originFloor.requiredEntityIds.length > 0
      && originFloor.requiredEntityIds.every((entityId) =>
        migrationApproves(migrationAuthorization, "entity", `${id}:${signal}:${originFloor.origin}:${entityId}`));
    let approvedSignalRemovals = 0;
    let explainedEntityRemovals = 0;
    for (const [signal, signalFloor] of floorSignals) {
      if (currentSignals.has(signal)) continue;
      if (signalFloor.origins.length > 0
        && signalFloor.origins.every((originFloor) => originExplained(signal, originFloor))) {
        approvedSignalRemovals += 1;
        explainedEntityRemovals += signalFloor.origins
          .reduce((total, originFloor) => total + originFloor.requiredEntityIds.length, 0);
      } else {
        blockingErrors.push(`SIGNAL_REMOVED ${id}:${signal}`);
      }
    }
    for (const [signal, currentSignal] of currentSignals) {
      const signalFloor = floorSignals.get(signal);
      if (!signalFloor) continue;
      validateCollisionMetric(currentSignal, `signal:${id}:${signal}`, blockingErrors);
      const currentOrigins = by(currentSignal.origins, "origin");
      const floorOrigins = by(signalFloor.origins, "origin");
      for (const origin of currentOrigins.keys()) {
        if (!floorOrigins.has(origin)) pushAcceptance(acceptanceChanges, "SIGNAL_ORIGIN_ADDED", `${id}:${signal}:${origin}`);
      }
      let signalExplainedRemovals = 0;
      for (const [origin, originFloor] of floorOrigins) {
        if (currentOrigins.has(origin)) continue;
        if (originExplained(signal, originFloor)) {
          signalExplainedRemovals += originFloor.requiredEntityIds.length;
        } else {
          blockingErrors.push(`SIGNAL_ORIGIN_REMOVED ${id}:${signal}:${origin}`);
        }
      }
      for (const [origin, currentOrigin] of currentOrigins) {
        const originFloor = floorOrigins.get(origin);
        if (!originFloor) continue;
        validateCollisionMetric(currentOrigin, `origin:${id}:${signal}:${origin}`, blockingErrors);
        let currentEntityIds;
        try {
          currentEntityIds = digestEntityIds(currentOrigin.entityIds);
        } catch (error) {
          blockingErrors.push(`${error.message} ${id}:${signal}:${origin}`);
          continue;
        }
        const churn = governedListingChurn(id, signal, origin);
        const entityChanges = addedAndRemoved(currentEntityIds, originFloor.requiredEntityIds);
        let originExplainedRemovals = 0;
        for (const entityId of entityChanges.removed) {
          const removalId = `${id}:${signal}:${origin}:${entityId}`;
          if (migrationApproves(migrationAuthorization, "entity", removalId)) {
            originExplainedRemovals += 1;
          } else if (churn && governedListingAccepts(churn, entityId, rowPinDigests)) {
            originExplainedRemovals += 1;
            pushAcceptance(acceptanceChanges, "GOVERNED_LISTING_ENTITY_REMOVED", removalId);
          } else {
            blockingErrors.push(`ENTITY_REMOVED ${removalId}`);
          }
        }
        for (const entityId of entityChanges.added) {
          pushAcceptance(acceptanceChanges, "ENTITY_ADDED", `${id}:${signal}:${origin}:${entityId}`);
        }
        if (currentOrigin.entityCount + originExplainedRemovals < originFloor.minimumEntityCount) {
          blockingErrors.push(
            `SIGNAL_ORIGIN_ENTITY_SHRINK ${id}:${signal}:${origin}: current ${currentOrigin.entityCount} is below floor ${originFloor.minimumEntityCount}`,
          );
        }
        if (currentOrigin.valueHash !== originFloor.acceptedValueHash) {
          pushAcceptance(
            acceptanceChanges,
            "SIGNAL_ORIGIN_VALUE_CHANGED",
            `${id}:${signal}:${origin}`,
            `${originFloor.acceptedValueHash} -> ${currentOrigin.valueHash}`,
          );
        }
        signalExplainedRemovals += originExplainedRemovals;
      }
      if (currentSignal.entityCount + signalExplainedRemovals < signalFloor.minimumEntityCount) {
        blockingErrors.push(
          `SIGNAL_ENTITY_SHRINK ${id}:${signal}: current ${currentSignal.entityCount} is below floor ${signalFloor.minimumEntityCount}`,
        );
      }
      explainedEntityRemovals += signalExplainedRemovals;
    }
    if (metric.entityCount + explainedEntityRemovals < floor.minimumEntityCount) {
      blockingErrors.push(`SURFACE_ENTITY_SHRINK ${id}: current ${metric.entityCount} is below floor ${floor.minimumEntityCount}`);
    }
    if (metric.signalCount + approvedSignalRemovals < floor.minimumSignalCount) {
      blockingErrors.push(`SURFACE_SIGNAL_SHRINK ${id}: current ${metric.signalCount} is below floor ${floor.minimumSignalCount}`);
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
  let inputSnapshot = null;
  let summary;
  if (migrationArtifactPath !== null) {
    try {
      const actual = captureCatalogFloorCurrentCensus({ root });
      inputSnapshot = actual.inputSnapshot;
      summary = actual.summary;
    } catch (error) {
      const blockingErrors = ["FLOOR_CURRENT_CENSUS_PROOF_FAILED " + error.message];
      return { ok: false, errors: blockingErrors, blockingErrors, acceptanceChanges: [], reachabilityChanges: [], ratchets: [] };
    }
  } else {
    const census = buildCatalogSurfaceCensus({ root });
    if (census.errors.length > 0) {
      const blockingErrors = census.errors.map((error) => `CENSUS_ERROR ${error}`);
      return { ok: false, errors: blockingErrors, blockingErrors, acceptanceChanges: [], reachabilityChanges: [], ratchets: [] };
    }
    try {
      summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
    } catch (error) {
      const blockingErrors = [`CENSUS_ERROR ${error.message}`];
      return { ok: false, errors: blockingErrors, blockingErrors, acceptanceChanges: [], reachabilityChanges: [], ratchets: [] };
    }
  }
  const absoluteFloorPath = path.isAbsolute(floorPath) ? floorPath : path.join(root, floorPath);
  let baseline;
  let baselineRawBytes;
  try {
    baselineRawBytes = fs.readFileSync(absoluteFloorPath);
    baseline = JSON.parse(baselineRawBytes.toString("utf8"));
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
        baselineRawBytes,
        inputSnapshot,
        predecessorArtifact,
        predecessorRawBytes,
        summary,
        root,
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
        const snapshot = VALIDATED_MIGRATION_AUTHORIZATIONS.get(result.migrationAuthorization)?.inputSnapshot;
        if (snapshot) {
          const drift = verifyCatalogFloorInputs(snapshot, { summary: result.summary, baseline: result.baseline });
          if (drift.length) throw new Error(drift.join("; "));
        }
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
