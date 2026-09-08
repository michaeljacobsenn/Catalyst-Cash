import { versionedClassPolicies, assertionAuthority } from "./catalog-maintenance-authority-modes.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exactKeys,
  isCanonicalIso,
  isHash,
  isNonBlank,
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import { resolveNonExternalMaintenanceProofBridge } from "./catalog-non-external-maintenance-proof.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REGISTRY_PATH = "catalog/maintenance-surface-registry.json";
const DEFAULT_SEMANTIC_REGISTRY_PATH = "catalog/stale-table-registry.json";
const RECLASSIFIED_DETERMINISTIC_CONFIG_SURFACES = new Set([
  "BRAND_ASSET_REGISTRY",
  "MERCHANT_DATABASE",
]);
const NON_EXTERNAL_CLASSES = Object.freeze([
  "ASSET",
  "DERIVED_DELIVERY",
  "DETERMINISTIC_POLICY",
  "EDITORIAL_OR_BUSINESS",
  "INACTIVE_FUTURE",
  "REPLICA",
]);
const SURFACE_POLICY_KEYS = Object.freeze([
  "activationPolicy",
  "approverRole",
  "canonicalSurfaceIds",
  "maintenanceClass",
  "policyId",
  "reviewCadenceDays",
  "reviewerRole",
  "surfaceId",
]);
const CLASS_POLICY_KEYS = Object.freeze([
  "canonicalSurfaceCardinality",
  "policyId",
  "requiredAssertions",
  "reviewerApproverRequired",
]);
const RECEIPT_KEYS = Object.freeze([
  "approverRole",
  "assertions",
  "expiresAt",
  "gateContractHash",
  "maintainedValueHash",
  "observedAt",
  "policyContractHash",
  "reviewerRole",
  "schemaVersion",
  "surfaceId",
]);
const ASSERTION_KEYS = Object.freeze(["assertion", "evidenceHash", "passed"]);
const EXPECTED_REPLICA_TARGETS = Object.freeze({
  LEGACY_MERCHANT_CATEGORY_MAP: "MERCHANT_DATABASE",
  VALUATIONS_METADATA: "VALUATIONS",
});

const EXPECTED_CLASS_POLICIES = Object.freeze({
  ASSET: Object.freeze({
    policyId: "asset-integrity-v1",
    requiredAssertions: Object.freeze([
      "ASSET_AVAILABILITY",
      "ASSET_BYTE_HASH",
      "ASSET_DELIVERY_PARITY",
      "ASSET_DIMENSIONS_WHEN_RASTER",
      "ASSET_IDENTITY",
      "ASSET_SOURCE_APPROVAL",
    ]),
    canonicalSurfaceCardinality: "one",
    reviewerApproverRequired: true,
  }),
  DERIVED_DELIVERY: Object.freeze({
    policyId: "derived-delivery-v1",
    requiredAssertions: Object.freeze([
      "CANONICAL_INPUT_HASH",
      "DELIVERY_PARITY",
      "DERIVATION_TEST",
    ]),
    canonicalSurfaceCardinality: "one-or-more",
    reviewerApproverRequired: false,
  }),
  DETERMINISTIC_POLICY: Object.freeze({
    policyId: "deterministic-policy-v1",
    requiredAssertions: Object.freeze([
      "APPROVED_CONFIG_HASH",
      "DELIVERY_PARITY",
      "DETERMINISTIC_TEST",
    ]),
    canonicalSurfaceCardinality: "zero",
    reviewerApproverRequired: false,
  }),
  EDITORIAL_OR_BUSINESS: Object.freeze({
    policyId: "editorial-business-approval-v1",
    requiredAssertions: Object.freeze([
      "APPROVED_ARTIFACT_HASH",
      "DELIVERY_PARITY",
      "SCHEDULED_REVIEW",
    ]),
    canonicalSurfaceCardinality: "zero",
    reviewerApproverRequired: true,
  }),
  INACTIVE_FUTURE: Object.freeze({
    policyId: "inactive-future-v1",
    requiredAssertions: Object.freeze([
      "ACTIVATION_GATE_DISABLED",
      "ZERO_ACTIVE_RECORDS",
    ]),
    canonicalSurfaceCardinality: "zero",
    reviewerApproverRequired: false,
  }),
  REPLICA: Object.freeze({
    policyId: "canonical-replica-v1",
    requiredAssertions: Object.freeze([
      "CANONICAL_RECORD_IDENTITY_PARITY",
      "CANONICAL_RECORD_VALUE_PARITY",
      "DELIVERY_PARITY",
    ]),
    canonicalSurfaceCardinality: "one",
    reviewerApproverRequired: false,
  }),
});

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function sortedUnique(values) {
  return [...new Set(Array.isArray(values) ? values : [])].sort();
}

function arraysEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function cardinalityIsValid(kind, count) {
  if (kind === "zero") return count === 0;
  if (kind === "one") return count === 1;
  if (kind === "one-or-more") return count >= 1;
  return false;
}

function surfaceGateContractHash({
  policy,
  row,
  registrySurface,
  contractSurface,
  semanticBindings,
}) {
  return sha256Canonical({
    schemaVersion: policy.schemaVersion,
    contractVersion: policy.contractVersion,
    classPolicy: policy.classPolicies[row.maintenanceClass],
    surfacePolicy: row,
    registryBinding: {
      maintenanceClass: registrySurface.maintenanceClass,
      maintenanceGate: registrySurface.maintenanceGate,
    },
    surfaceContract: {
      id: contractSurface.id,
      owner: contractSurface.owner,
      risk: contractSurface.risk,
      classification: contractSurface.classification,
      maintenanceAdapter: contractSurface.maintenanceAdapter,
      evidenceClass: contractSurface.evidenceClass,
      sources: contractSurface.sources,
      freshness: contractSurface.freshness,
      delivery: contractSurface.delivery,
      factSchema: contractSurface.factSchema || null,
      lifecycleFields: contractSurface.lifecycleFields,
      lifecycleSchema: contractSurface.lifecycleSchema,
      signals: contractSurface.signals,
      signalRoles: contractSurface.signalRoles,
      execution: contractSurface.execution,
    },
    semanticBindings,
  });
}

function validateClassPolicies(policy, errors) {
  const actualClasses = Object.keys(policy.classPolicies || {}).sort();
  if (!arraysEqual(actualClasses, [...NON_EXTERNAL_CLASSES].sort())) {
    errors.push("CLASS_POLICY_CLOSURE_MISMATCH");
    return;
  }
  for (const maintenanceClass of NON_EXTERNAL_CLASSES) {
    const actual = policy.classPolicies[maintenanceClass];
    const expected = (policy.schemaVersion === 2
      ? versionedClassPolicies(EXPECTED_CLASS_POLICIES) : EXPECTED_CLASS_POLICIES)[maintenanceClass];
    if (!isPlainObject(actual) || !exactKeys(actual, policy.schemaVersion === 2
      ? [...CLASS_POLICY_KEYS, "assertionAuthority"] : CLASS_POLICY_KEYS)) {
      errors.push(maintenanceClass + ":CLASS_POLICY_SCHEMA_INVALID");
      continue;
    }
    if (sha256Canonical(actual) !== sha256Canonical(expected)) {
      errors.push(maintenanceClass + ":CLASS_POLICY_CONTRACT_DRIFT");
    }
  }
}

function semanticBindingsForSurface(registry, surfaceId) {
  const entries = Array.isArray(registry?.entries) ? registry.entries : [];
  return entries
    .filter((entry) => entry?.disposition === "owned" && entry?.surface === surfaceId)
    .map((entry) => ({
      signal: String(entry.kind || "table") + ":" + String(entry.path || "")
        + "#" + String(entry.binding || ""),
      role: entry.coverageRole || null,
      canonicalSignal: entry.canonicalSignal || null,
    }))
    .sort((left, right) => left.signal.localeCompare(right.signal));
}

function validateDeterministicPolicyCrossContract({
  row,
  contractSurface,
  semanticBindings,
}) {
  if (row?.maintenanceClass !== "DETERMINISTIC_POLICY") return [];
  const errors = [];
  const prefix = String(row?.surfaceId || "MISSING_SURFACE");
  if (contractSurface?.classification === "external") {
    errors.push(prefix + ":DETERMINISTIC_POLICY_EXTERNAL_CLASSIFICATION_FORBIDDEN");
  }
  if (Number(contractSurface?.sources?.minimumPrimarySources) > 0) {
    errors.push(prefix + ":DETERMINISTIC_POLICY_SOURCE_MINIMUM_FORBIDDEN");
  }
  if ([
    contractSurface?.execution?.upkeepExecutor,
    contractSurface?.execution?.expansionExecutor,
  ].includes("ai-external-research")) {
    errors.push(prefix + ":DETERMINISTIC_POLICY_AI_EXTERNAL_RESEARCH_FORBIDDEN");
  }
  if ((contractSurface?.factSchema?.requiredFactFields || [])
    .some((definition) => definition?.provenance === "source-content")) {
    errors.push(prefix + ":DETERMINISTIC_POLICY_SOURCE_CONTENT_FACT_FORBIDDEN");
  }
  if ((contractSurface?.lifecycleSchema || []).some((definition) =>
    ["registry-url", "source-content"].includes(definition?.provenance)
    || (RECLASSIFIED_DETERMINISTIC_CONFIG_SURFACES.has(prefix)
      && definition?.provenance === "evidence-metadata"))) {
    errors.push(prefix + ":DETERMINISTIC_POLICY_EXTERNAL_LIFECYCLE_PROVENANCE_FORBIDDEN");
  }
  if (Object.values(contractSurface?.signalRoles || {})
    .some((spec) => spec?.role === "CANONICAL_FACT")) {
    errors.push(prefix + ":DETERMINISTIC_POLICY_CANONICAL_FACT_SIGNAL_FORBIDDEN");
  }
  if ((semanticBindings || []).some((binding) => binding.role === "CANONICAL_FACT")) {
    errors.push(prefix + ":DETERMINISTIC_POLICY_SEMANTIC_CANONICAL_FACT_FORBIDDEN");
  }
  return errors;
}

function validateSurfacePolicy({
  row,
  registrySurface,
  contractSurface,
  semanticBindings,
  allSurfaceIds,
  registryById,
  classPolicy,
}) {
  const errors = [];
  const prefix = String(row?.surfaceId || "MISSING_SURFACE");
  if (!isPlainObject(row) || !exactKeys(row, SURFACE_POLICY_KEYS)) {
    return [prefix + ":SURFACE_POLICY_SCHEMA_INVALID"];
  }
  if (!registrySurface || !contractSurface) errors.push(prefix + ":SURFACE_BINDING_MISSING");
  if (!NON_EXTERNAL_CLASSES.includes(row.maintenanceClass)) {
    errors.push(prefix + ":EXTERNAL_OR_UNKNOWN_CLASS_FORBIDDEN");
  }
  if (row.maintenanceClass !== registrySurface?.maintenanceClass) {
    errors.push(prefix + ":MAINTENANCE_CLASS_MISMATCH");
  }
  if (row.policyId !== classPolicy?.policyId) errors.push(prefix + ":POLICY_ID_MISMATCH");
  if (row.activationPolicy !== contractSurface?.execution?.activationPolicy) {
    errors.push(prefix + ":ACTIVATION_POLICY_MISMATCH");
  }
  if (!Number.isInteger(row.reviewCadenceDays)
    || row.reviewCadenceDays < 1
    || row.reviewCadenceDays !== contractSurface?.freshness?.tightDays) {
    errors.push(prefix + ":REVIEW_CADENCE_MISMATCH");
  }
  const canonicalSurfaceIds = sortedUnique(row.canonicalSurfaceIds);
  if (!arraysEqual(canonicalSurfaceIds, row.canonicalSurfaceIds)) {
    errors.push(prefix + ":CANONICAL_SURFACE_IDS_MUST_BE_SORTED_UNIQUE");
  }
  if (!cardinalityIsValid(classPolicy?.canonicalSurfaceCardinality, canonicalSurfaceIds.length)) {
    errors.push(prefix + ":CANONICAL_SURFACE_CARDINALITY_INVALID");
  }
  for (const canonicalSurfaceId of canonicalSurfaceIds) {
    if (!allSurfaceIds.has(canonicalSurfaceId)) {
      errors.push(prefix + ":CANONICAL_SURFACE_MISSING:" + canonicalSurfaceId);
    }
    if (canonicalSurfaceId === row.surfaceId) {
      errors.push(prefix + ":CANONICAL_SURFACE_SELF_REFERENCE");
    }
  }
  if (row.maintenanceClass === "REPLICA") {
    const target = canonicalSurfaceIds[0];
    if (target && registryById.get(target)?.maintenanceClass === "REPLICA") {
      errors.push(prefix + ":REPLICA_TARGET_CANNOT_BE_REPLICA");
    }
    if (target !== EXPECTED_REPLICA_TARGETS[row.surfaceId]) {
      errors.push(prefix + ":REPLICA_CANONICAL_TARGET_MISMATCH");
    }
  }
  if (classPolicy?.reviewerApproverRequired === true) {
    if (!isNonBlank(row.reviewerRole, 128) || !isNonBlank(row.approverRole, 128)) {
      errors.push(prefix + ":REVIEWER_AND_APPROVER_REQUIRED");
    } else {
      if (row.reviewerRole === row.approverRole) errors.push(prefix + ":REVIEWER_APPROVER_OVERLAP");
      if (row.reviewerRole === contractSurface?.owner) errors.push(prefix + ":OWNER_REVIEWER_OVERLAP");
      if (row.approverRole === contractSurface?.owner) errors.push(prefix + ":OWNER_APPROVER_OVERLAP");
    }
  } else if (row.reviewerRole !== null || row.approverRole !== null) {
    errors.push(prefix + ":UNEXPECTED_HUMAN_APPROVAL_ROLES");
  }
  if (!Array.isArray(contractSurface?.signals) || contractSurface.signals.length === 0) {
    errors.push(prefix + ":CONTRACT_SIGNALS_REQUIRED");
  }
  if (!Array.isArray(contractSurface?.delivery) || contractSurface.delivery.length === 0) {
    errors.push(prefix + ":DELIVERY_TARGET_REQUIRED");
  }
  errors.push(...validateDeterministicPolicyCrossContract({
    row,
    contractSurface,
    semanticBindings,
  }));
  return errors;
}

export function buildNonExternalMaintenanceContract({
  root = DEFAULT_ROOT,
  registry = null,
  contract = null,
  policy = null,
  semanticRegistry = null,
} = {}) {
  const resolvedRegistry = registry || readJson(root, DEFAULT_REGISTRY_PATH);
  const policyPath = resolvedRegistry.nonExternalMaintenancePoliciesPath;
  const resolvedPolicy = policy || (
    typeof policyPath === "string" ? readJson(root, policyPath) : null
  );
  const resolvedContract = contract || readJson(root, resolvedRegistry.surfaceContractPath);
  const resolvedSemanticRegistry = semanticRegistry || readJson(root, DEFAULT_SEMANTIC_REGISTRY_PATH);
  const errors = [];
  if (!isPlainObject(resolvedSemanticRegistry)
    || resolvedSemanticRegistry.schemaVersion !== 5
    || !Array.isArray(resolvedSemanticRegistry.entries)) {
    errors.push("SEMANTIC_REGISTRY_SCHEMA_INVALID");
  }
  if (!isPlainObject(resolvedPolicy)) {
    return {
      schemaVersion: 1,
      contractVersion: null,
      surfaceCount: 0,
      policyConfiguredSurfaceCount: 0,
      contractHash: null,
      classSummaries: {},
      surfaceSummaries: [],
      errors: ["NON_EXTERNAL_POLICY_REQUIRED"],
    };
  }
  if (![1, 2].includes(resolvedPolicy.schemaVersion)) errors.push("NON_EXTERNAL_POLICY_SCHEMA_VERSION_UNSUPPORTED");
  if (!isNonBlank(resolvedPolicy.contractVersion, 128)) errors.push("NON_EXTERNAL_POLICY_VERSION_REQUIRED");
  if (resolvedPolicy.semantics?.nonExternalNeverInflatesRawBreadth !== true
    || resolvedPolicy.semantics?.evidenceDebtFailsClosed !== true
    || !isNonBlank(resolvedPolicy.semantics?.policyReadyIsNotCurrent, 512)) {
    errors.push("NON_EXTERNAL_POLICY_SEMANTICS_INVALID");
  }
  validateClassPolicies(resolvedPolicy, errors);

  const registryRows = (resolvedRegistry.surfaces || [])
    .filter((surface) => surface.maintenanceClass !== "EXTERNAL_RECORD");
  const expectedIds = registryRows.map((surface) => surface.surfaceId).sort();
  const policyRows = Array.isArray(resolvedPolicy.surfaces) ? resolvedPolicy.surfaces : [];
  const policyIds = policyRows.map((row) => row?.surfaceId);
  if (!arraysEqual(policyIds, [...policyIds].sort())) errors.push("NON_EXTERNAL_POLICY_SURFACES_MUST_BE_SORTED");
  if (new Set(policyIds).size !== policyIds.length) errors.push("NON_EXTERNAL_POLICY_SURFACE_DUPLICATE");
  if (!arraysEqual([...policyIds].sort(), expectedIds)) errors.push("NON_EXTERNAL_POLICY_SURFACE_CLOSURE_MISMATCH");

  const registryById = new Map((resolvedRegistry.surfaces || []).map((surface) => [surface.surfaceId, surface]));
  const contractById = new Map((resolvedContract.surfaces || []).map((surface) => [surface.id, surface]));
  const allSurfaceIds = new Set(contractById.keys());
  const surfaceSummaries = policyRows.map((row) => {
    const registrySurface = registryById.get(row?.surfaceId);
    const contractSurface = contractById.get(row?.surfaceId);
    const classPolicy = resolvedPolicy.classPolicies?.[row?.maintenanceClass];
    const semanticBindings = semanticBindingsForSurface(
      resolvedSemanticRegistry,
      row?.surfaceId,
    );
    const surfaceErrors = validateSurfacePolicy({
      row,
      registrySurface,
      contractSurface,
      semanticBindings,
      allSurfaceIds,
      registryById,
      classPolicy,
    });
    errors.push(...surfaceErrors);
    return {
      surfaceId: row?.surfaceId || null,
      maintenanceClass: row?.maintenanceClass || null,
      policyId: row?.policyId || null,
      reviewCadenceDays: row?.reviewCadenceDays ?? null,
      canonicalSurfaceIds: sortedUnique(row?.canonicalSurfaceIds),
      gateContractHash: registrySurface && contractSurface && classPolicy
        ? surfaceGateContractHash({
          policy: resolvedPolicy,
          row,
          registrySurface,
          contractSurface,
          semanticBindings,
        })
        : null,
      policyConfigured: surfaceErrors.length === 0,
      current: false,
      state: surfaceErrors.length === 0 ? "POLICY_READY" : "POLICY_INVALID",
      errors: surfaceErrors,
    };
  }).sort((left, right) => String(left.surfaceId).localeCompare(String(right.surfaceId)));

  const uniqueErrors = [...new Set(errors)].sort();
  if (uniqueErrors.length > 0) {
    surfaceSummaries.forEach((surface) => {
      surface.policyConfigured = false;
      surface.current = false;
      surface.state = "POLICY_INVALID";
    });
  }
  const classSummaries = Object.fromEntries(NON_EXTERNAL_CLASSES.map((maintenanceClass) => {
    const surfaces = surfaceSummaries.filter((surface) => surface.maintenanceClass === maintenanceClass);
    return [maintenanceClass, {
      surfaceCount: surfaces.length,
      policyConfigured: surfaces.filter((surface) => surface.policyConfigured).length,
      current: 0,
      evidenceDebt: surfaces.length,
    }];
  }));
  const contractHash = sha256Canonical({
    schemaVersion: resolvedPolicy.schemaVersion,
    contractVersion: resolvedPolicy.contractVersion,
    policy: resolvedPolicy,
    gateContracts: surfaceSummaries.map((surface) => ({
      surfaceId: surface.surfaceId,
      gateContractHash: surface.gateContractHash,
    })),
  });
  return {
    schemaVersion: 1,
    contractVersion: resolvedPolicy.contractVersion,
    surfaceCount: surfaceSummaries.length,
    policyConfiguredSurfaceCount: surfaceSummaries.filter((surface) => surface.policyConfigured).length,
    contractHash,
    classSummaries,
    surfaceSummaries,
    errors: uniqueErrors,
  };
}

function evaluateReceipt({
  receipt,
  summary,
  row,
  classPolicy,
  contractHash,
  asOf,
  target,
  proofByHash,
  usedProofHashes,
}) {
  const errors = [];
  const prefix = summary.surfaceId;
  if (!isPlainObject(receipt) || !exactKeys(receipt, RECEIPT_KEYS)) {
    return [prefix + ":MAINTENANCE_RECEIPT_SCHEMA_INVALID"];
  }
  if (receipt.schemaVersion !== 2) errors.push(prefix + ":RECEIPT_SCHEMA_VERSION_INVALID");
  if (receipt.surfaceId !== summary.surfaceId) errors.push(prefix + ":RECEIPT_SURFACE_MISMATCH");
  if (receipt.policyContractHash !== contractHash) errors.push(prefix + ":RECEIPT_POLICY_CONTRACT_MISMATCH");
  if (receipt.gateContractHash !== summary.gateContractHash) errors.push(prefix + ":RECEIPT_GATE_CONTRACT_MISMATCH");
  if (!isHash(receipt.maintainedValueHash)) {
    errors.push(prefix + ":RECEIPT_MAINTAINED_VALUE_HASH_INVALID");
  }
  if (!target
    || target.surfaceId !== summary.surfaceId
    || target.maintenanceClass !== row.maintenanceClass
    || target.policyId !== row.policyId
    || target.gateContractHash !== summary.gateContractHash) {
    errors.push(prefix + ":AUTHORITATIVE_MAINTENANCE_TARGET_MISSING");
  } else if (receipt.maintainedValueHash !== target.maintainedValueHash) {
    errors.push(prefix + ":RECEIPT_MAINTAINED_VALUE_TARGET_MISMATCH");
  }
  if (receipt.reviewerRole !== row.reviewerRole) errors.push(prefix + ":RECEIPT_REVIEWER_ROLE_MISMATCH");
  if (receipt.approverRole !== row.approverRole) errors.push(prefix + ":RECEIPT_APPROVER_ROLE_MISMATCH");
  if (!isCanonicalIso(receipt.observedAt) || !isCanonicalIso(receipt.expiresAt)) {
    errors.push(prefix + ":RECEIPT_TEMPORAL_FORMAT_INVALID");
  } else {
    const observed = Date.parse(receipt.observedAt);
    const expires = Date.parse(receipt.expiresAt);
    const now = Date.parse(asOf);
    const ceiling = observed + row.reviewCadenceDays * 86_400_000;
    if (observed > now) errors.push(prefix + ":RECEIPT_FROM_FUTURE");
    if (expires <= now) errors.push(prefix + ":RECEIPT_EXPIRED");
    if (expires < observed || expires > ceiling) errors.push(prefix + ":RECEIPT_EXPIRY_CEILING_INVALID");
  }
  const assertions = Array.isArray(receipt.assertions) ? receipt.assertions : [];
  if (!arraysEqual(
    assertions.map((assertion) => assertion?.assertion),
    classPolicy.requiredAssertions,
  )) {
    errors.push(prefix + ":RECEIPT_ASSERTION_SET_MISMATCH");
  }
  for (const assertion of assertions) {
    if (!isPlainObject(assertion) || !exactKeys(assertion, ASSERTION_KEYS)) {
      errors.push(prefix + ":RECEIPT_ASSERTION_SCHEMA_INVALID");
      continue;
    }
    if (assertion.passed !== true) {
      errors.push(prefix + ":RECEIPT_ASSERTION_FAILED:" + assertion.assertion);
    }
    if (!isHash(assertion.evidenceHash)) {
      errors.push(prefix + ":RECEIPT_ASSERTION_HASH_INVALID:" + assertion.assertion);
      continue;
    }
    const proof = proofByHash.get(assertion.evidenceHash);
    if (!proof) {
      errors.push(prefix + ":RECEIPT_ASSERTION_PROOF_UNRESOLVED:" + assertion.assertion);
      continue;
    }
    if (usedProofHashes.has(assertion.evidenceHash)) {
      errors.push(prefix + ":RECEIPT_ASSERTION_PROOF_REUSED:" + assertion.assertion);
      continue;
    }
    usedProofHashes.add(assertion.evidenceHash);
    const reviewerRole = proof.reviewer?.role ?? null;
    const approverRole = proof.approval?.role ?? null;
    if (proof.surfaceId !== summary.surfaceId
      || proof.maintenanceClass !== row.maintenanceClass
      || proof.policyId !== row.policyId
      || proof.gateContractHash !== summary.gateContractHash
      || proof.targetKind !== target?.targetKind
      || proof.maintainedValueHash !== receipt.maintainedValueHash
      || proof.assertion !== assertion.assertion
      || proof.decision !== "PASS"
      || proof.observedAt !== receipt.observedAt
      || reviewerRole !== row.reviewerRole
      || approverRole !== row.approverRole) {
      errors.push(prefix + ":RECEIPT_ASSERTION_PROOF_BINDING_MISMATCH:" + assertion.assertion);
    }
    if (classPolicy.reviewerApproverRequired === true
      && (proof.reviewer?.actorId === proof.approval?.actorId
        || reviewerRole === approverRole)) {
      errors.push(prefix + ":RECEIPT_ASSERTION_INDEPENDENT_APPROVAL_MISSING:" + assertion.assertion);
    }
  }
  return [...new Set(errors)].sort();
}

export function evaluateNonExternalMaintenance({
  root = DEFAULT_ROOT,
  asOf = new Date().toISOString(),
  receipts = [],
  registry = null,
  contract = null,
  policy = null,
  semanticRegistry = null,
} = {}) {
  if (!isCanonicalIso(asOf)) throw new TypeError("asOf must be a canonical ISO timestamp");
  const policyContract = buildNonExternalMaintenanceContract({
    root,
    registry,
    contract,
    policy,
    semanticRegistry,
  });
  const resolvedRegistry = registry || readJson(root, DEFAULT_REGISTRY_PATH);
  const resolvedPolicy = policy || readJson(root, resolvedRegistry.nonExternalMaintenancePoliciesPath);
  const rowById = new Map(resolvedPolicy.surfaces.map((row) => [row.surfaceId, row]));
  const noProofPackage = receipts == null
    || (Array.isArray(receipts) && receipts.length === 0);
  let proofPackage = null;
  let proofPackageError = null;
  if (!noProofPackage) {
    try {
      proofPackage = resolveNonExternalMaintenanceProofBridge(receipts, { root, asOf });
    } catch {
      proofPackageError = "UNTRUSTED_MAINTENANCE_PROOF_PACKAGE";
    }
  }
  const expectedSurfaceIds = policyContract.surfaceSummaries.map((surface) => surface.surfaceId);
  if (proofPackage && (
    proofPackage.policyContractHash !== policyContract.contractHash
    || !arraysEqual(
      proofPackage.targets.map((target) => target.surfaceId),
      expectedSurfaceIds,
    )
  )) {
    proofPackageError = "MAINTENANCE_PROOF_PACKAGE_CONTRACT_MISMATCH";
    proofPackage = null;
  }

  const packageReceipts = proofPackage?.receipts || [];
  const receiptById = new Map();
  const targetById = new Map((proofPackage?.targets || []).map((target) => [
    target.surfaceId,
    target,
  ]));
  const proofByHash = new Map((proofPackage?.proofs || []).map((proof) => [
    proof.evidenceHash,
    proof.document,
  ]));
  const usedProofHashes = new Set();
  const errors = [...policyContract.errors];
  for (const receipt of packageReceipts) {
    if (receiptById.has(receipt?.surfaceId)) {
      errors.push(String(receipt?.surfaceId) + ":DUPLICATE_MAINTENANCE_RECEIPT");
    }
    receiptById.set(receipt?.surfaceId, receipt);
  }
  for (const surfaceId of receiptById.keys()) {
    if (!rowById.has(surfaceId)) {
      errors.push(String(surfaceId) + ":UNKNOWN_MAINTENANCE_RECEIPT_SURFACE");
    }
  }

  const surfaces = policyContract.surfaceSummaries.map((summary) => {
    const row = rowById.get(summary.surfaceId);
    const classPolicy = resolvedPolicy.classPolicies[row?.maintenanceClass];
    const receipt = receiptById.get(summary.surfaceId);
    const receiptErrors = policyContract.errors.length > 0
      ? ["POLICY_CONTRACT_INVALID"]
      : proofPackageError
        ? [proofPackageError]
        : receipt == null
          ? ["MAINTENANCE_RECEIPT_MISSING"]
          : evaluateReceipt({
            receipt,
            summary,
            row,
            classPolicy,
            contractHash: policyContract.contractHash,
            asOf,
            target: targetById.get(summary.surfaceId),
            proofByHash,
            usedProofHashes,
          });
    const current = receiptErrors.length === 0;
    return {
      ...summary,
      current,
      state: current ? "CURRENT" : "EVIDENCE_DEBT",
      receiptHash: current ? sha256Canonical(receipt) : null,
      maintainedValueHash: current ? receipt.maintainedValueHash : null,
      expiresAt: current ? receipt.expiresAt : null,
      errors: receiptErrors,
    };
  });
  const classSummaries = Object.fromEntries(NON_EXTERNAL_CLASSES.map((maintenanceClass) => {
    const rows = surfaces.filter((surface) => surface.maintenanceClass === maintenanceClass);
    const current = rows.filter((surface) => surface.current).length;
    return [maintenanceClass, {
      surfaceCount: rows.length,
      policyConfigured: rows.filter((surface) => surface.policyConfigured).length,
      current,
      evidenceDebt: rows.length - current,
    }];
  }));
  return {
    schemaVersion: 1,
    asOf,
    contractVersion: policyContract.contractVersion,
    policyContractHash: policyContract.contractHash,
    surfaceCount: surfaces.length,
    currentSurfaceCount: surfaces.filter((surface) => surface.current).length,
    evidenceDebtSurfaceCount: surfaces.filter((surface) => !surface.current).length,
    receiptValidationErrorSurfaceCount: surfaces.filter((surface) =>
      surface.errors.length > 0 && !surface.errors.includes("MAINTENANCE_RECEIPT_MISSING")).length,
    classSummaries,
    surfaces,
    verifiedAssertionObservations: (proofPackage?.proofs || []).map(({ document }) => ({
      surfaceId: document.surfaceId, assertion: document.assertion, evaluatedAt: document.observedAt,
      authorityMode: assertionAuthority({ ...document,
        reviewerApproverRequired: resolvedPolicy.classPolicies[document.maintenanceClass].reviewerApproverRequired }),
    })),
    errors: [...new Set(errors)].sort(),
  };
}
