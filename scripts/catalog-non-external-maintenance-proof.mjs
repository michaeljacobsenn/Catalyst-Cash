import { assertionAuthority } from "./catalog-maintenance-authority-modes.mjs";
import { requireProtectedStandingBaseline, standingArtifactHash } from "./catalog-standing-release.mjs";
import fs from "node:fs";
import path from "node:path";

import {
  canonicalJson,
  exactKeys,
  isCanonicalIso,
  isHash,
  isNonBlank,
  isPlainObject,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  buildCatalogSurfaceCensus,
  summarizeCatalogSurfaceCensus,
} from "./catalog-surface-census.mjs";

export const NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION = 1;

const TARGET_SET_TYPE = "validated-non-external-maintenance-target-set";
const BUNDLE_TYPE = "catalog-non-external-maintenance-proof-bundle";
const BRIDGE_TYPE = "validated-non-external-maintenance-proof-bridge";
const PROOF_TYPE = "catalog-non-external-maintenance-assertion-proof";
const MAX_PROOF_BYTES = 256 * 1024;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 86_400_000;
const TARGET_SETS = new WeakSet();
const TARGET_SET_INTERNALS = new WeakMap();
const PROOF_BRIDGES = new WeakSet();
const PROOF_BRIDGE_INTERNALS = new WeakMap();

const BUNDLE_KEYS = Object.freeze([
  "artifacts",
  "bundleCanonicalHash",
  "generatedAt",
  "policyContractHash",
  "proofCount",
  "receiptCount",
  "receipts",
  "schemaVersion",
  "targetSetHash",
  "type",
]);
const ARTIFACT_KEYS = Object.freeze([
  "byteLength",
  "bytesBase64",
  "bytesHash",
  "encoding",
  "kind",
  "name",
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
const RECEIPT_ASSERTION_KEYS = Object.freeze(["assertion", "evidenceHash", "passed"]);
const PROOF_KEYS = Object.freeze([
  "approval",
  "assertion",
  "decision",
  "evidence",
  "gateContractHash",
  "maintainedValueHash",
  "maintenanceClass",
  "observedAt",
  "policyId",
  "reviewer",
  "schemaVersion",
  "surfaceId",
  "targetKind",
  "type",
]);
const REVIEW_KEYS = Object.freeze(["actorId", "reviewedAt", "role"]);
const APPROVAL_KEYS = Object.freeze(["actorId", "approvedAt", "role"]);
const EVIDENCE_KEYS = Object.freeze(["body", "mediaType"]);
const EVIDENCE_BODY_KEYS = Object.freeze([
  "artifactHash",
  "assertion",
  "maintainedValueHash",
  "policyId",
  "result",
  "schemaVersion",
  "summary",
  "surfaceId",
  "targetSetHash",
  "type",
  "verifier",
]);
const TARGET_KINDS = Object.freeze({
  ASSET: "ASSET_ROSTER",
  DERIVED_DELIVERY: "DERIVATION_OUTPUT",
  DETERMINISTIC_POLICY: "SERVED_CONFIG_SET",
  EDITORIAL_OR_BUSINESS: "SERVED_CONFIG_SET",
  INACTIVE_FUTURE: "ACTIVATION_STATE",
  REPLICA: "REPLICA_PARITY",
});

function fail(message) {
  throw new TypeError("non-external maintenance proof: " + message);
}

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function exactSorted(values) {
  return Array.isArray(values)
    && new Set(values).size === values.length
    && JSON.stringify(values) === JSON.stringify([...values].sort(compareCodePoints));
}

function canonicalProofBytes(value) {
  return Buffer.from(JSON.stringify(value, null, 2) + "\n", "utf8");
}

function normalizedBytes(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string") return Buffer.from(value, "utf8");
  fail("proof documents must be strings, Buffers, or Uint8Arrays");
}

function canonicalSelfHash(value, hashField) {
  const copy = { ...value };
  delete copy[hashField];
  return sha256Canonical(copy);
}

function normalizedOriginPath(root, origin) {
  if (!isNonBlank(origin, 2048)) fail("census unit origin is missing");
  const relativePath = origin.split("#", 1)[0];
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.split("/").includes("..")) {
    fail("census unit origin is unsafe: " + origin);
  }
  const absolutePath = path.resolve(root, ...relativePath.split("/"));
  if (absolutePath !== root && !absolutePath.startsWith(root + path.sep)) {
    fail("census unit origin escapes the repository: " + origin);
  }
  let stat;
  try {
    stat = fs.lstatSync(absolutePath);
  } catch {
    fail("census unit origin is missing: " + relativePath);
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    fail("census unit origin must be a regular non-symlink file: " + relativePath);
  }
  return { absolutePath, relativePath };
}

function projectUnit(unit) {
  return {
    id: unit.id,
    signal: unit.signal,
    origin: unit.origin,
    entityPath: unit.entityPath,
    role: unit.role,
    canonicalUnitId: unit.canonicalUnitId,
    semanticIdentityHash: unit.semanticIdentityHash,
    valueHash: unit.valueHash,
  };
}

function projectSurface(surface, units = surface?.inventoryMetric?.coverageUnits || []) {
  const projectedUnits = units.map(projectUnit).sort((left, right) =>
    compareCodePoints(left.id, right.id));
  return {
    surfaceId: surface.id,
    classification: surface.classification,
    coverageUnitCount: surface.coverageUnitCount,
    coverageUnitHash: surface.coverageUnitHash,
    roleBindingHash: surface.roleBindingHash,
    valueHash: surface.inventoryMetric.valueHash,
    selectedUnitCount: projectedUnits.length,
    selectedUnitHash: sha256Canonical(projectedUnits),
  };
}

function primaryUnitsForClass(maintenanceClass, units) {
  if (maintenanceClass === "ASSET") return units.filter((unit) => unit.role === "ASSET");
  if (maintenanceClass === "DERIVED_DELIVERY") {
    return units.filter((unit) => unit.role === "DERIVED");
  }
  return units;
}

function assertTargetInputs({ policyContract, policy }) {
  if (!isPlainObject(policyContract)
    || !isHash(policyContract.contractHash)
    || !Array.isArray(policyContract.surfaceSummaries)
    || !Array.isArray(policyContract.errors)
    || policyContract.errors.length > 0) {
    fail("a valid non-external policy contract is required");
  }
  if (!isPlainObject(policy)
    || !isPlainObject(policy.classPolicies)
    || !Array.isArray(policy.surfaces)
    || policy.surfaces.length !== policyContract.surfaceSummaries.length) {
    fail("policy and policy-contract surface closure must match");
  }
}

function fileBindingsForUnits(root, units, cache) {
  const paths = [...new Set(units.map((unit) => normalizedOriginPath(root, unit.origin).relativePath))]
    .sort(compareCodePoints);
  return paths.map((relativePath) => {
    if (!cache.has(relativePath)) {
      const { absolutePath } = normalizedOriginPath(root, relativePath);
      cache.set(relativePath, Object.freeze({
        relativePath,
        bytesHash: sha256Bytes(fs.readFileSync(absolutePath)),
      }));
    }
    return cache.get(relativePath);
  });
}

function targetForSurface({ root, row, summary, surface, surfaceById, contractById, fileCache }) {
  const classPolicy = row.classPolicy;
  const allUnits = surface.inventoryMetric.coverageUnits || [];
  const primaryUnits = primaryUnitsForClass(row.maintenanceClass, allUnits);
  if (allUnits.length < 1 && row.maintenanceClass !== "INACTIVE_FUTURE") {
    fail(row.surfaceId + " has no census-maintained units");
  }
  if (primaryUnits.length < 1 && !["INACTIVE_FUTURE", "REPLICA"].includes(row.maintenanceClass)) {
    fail(row.surfaceId + " has no units for target kind " + TARGET_KINDS[row.maintenanceClass]);
  }
  const canonicalTargets = row.canonicalSurfaceIds.map((surfaceId) => {
    const canonicalSurface = surfaceById.get(surfaceId);
    if (!canonicalSurface) fail(row.surfaceId + " canonical target is absent from the census");
    return projectSurface(canonicalSurface);
  });
  const targetUnits = [
    ...allUnits,
    ...row.canonicalSurfaceIds.flatMap((surfaceId) =>
      surfaceById.get(surfaceId)?.inventoryMetric?.coverageUnits || []),
  ];
  const fileBindings = fileBindingsForUnits(root, targetUnits, fileCache);
  const descriptor = {
    schemaVersion: NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION,
    surfaceId: row.surfaceId,
    maintenanceClass: row.maintenanceClass,
    policyId: row.policyId,
    targetKind: TARGET_KINDS[row.maintenanceClass],
    activationPolicy: row.activationPolicy,
    deliveryTargets: [...(contractById.get(row.surfaceId)?.delivery || [])].sort(compareCodePoints),
    surfaceSnapshot: projectSurface(surface),
    primaryTarget: projectSurface(surface, primaryUnits),
    canonicalTargets,
    sourceFileCount: fileBindings.length,
    sourceFileSetHash: sha256Canonical(fileBindings),
  };
  return Object.freeze({
    surfaceId: row.surfaceId,
    maintenanceClass: row.maintenanceClass,
    policyId: row.policyId,
    reviewCadenceDays: row.reviewCadenceDays,
    reviewerRole: row.reviewerRole,
    approverRole: row.approverRole,
    reviewerApproverRequired: classPolicy.reviewerApproverRequired,
    requiredAssertions: Object.freeze([...classPolicy.requiredAssertions]),
    ...(classPolicy.assertionAuthority ? { assertionAuthority: classPolicy.assertionAuthority,
      standingArtifactHash: standingArtifactHash({ surfaceId: row.surfaceId, fileBindings,
        sourceFileSetHash: descriptor.sourceFileSetHash }) } : {}),
    gateContractHash: summary.gateContractHash,
    targetKind: descriptor.targetKind,
    maintainedValueHash: sha256Canonical(descriptor),
    sourceFileCount: fileBindings.length,
    sourceFileSetHash: descriptor.sourceFileSetHash,
    fileBindings: Object.freeze(fileBindings),
  });
}

function publicTarget(target) {
  return {
    surfaceId: target.surfaceId,
    maintenanceClass: target.maintenanceClass,
    policyId: target.policyId,
    reviewCadenceDays: target.reviewCadenceDays,
    reviewerRole: target.reviewerRole,
    approverRole: target.approverRole,
    reviewerApproverRequired: target.reviewerApproverRequired,
    requiredAssertions: [...target.requiredAssertions],
    ...(target.assertionAuthority ? { assertionAuthority: target.assertionAuthority,
      standingArtifactHash: target.standingArtifactHash } : {}),
    gateContractHash: target.gateContractHash,
    targetKind: target.targetKind,
    maintainedValueHash: target.maintainedValueHash,
    sourceFileCount: target.sourceFileCount,
    sourceFileSetHash: target.sourceFileSetHash,
  };
}

function requireTargetSet(targetSet) {
  if (!TARGET_SETS.has(targetSet)) {
    fail("targetSet must be a census-derived target capability");
  }
  return TARGET_SET_INTERNALS.get(targetSet);
}

function verifyOriginBindings(root, internal) {
  const resolvedRoot = path.resolve(root);
  if (resolvedRoot !== internal.root) fail("proof capability belongs to a different repository root");
  for (const binding of internal.originBindings) {
    const { absolutePath } = normalizedOriginPath(resolvedRoot, binding.relativePath);
    if (sha256Bytes(fs.readFileSync(absolutePath)) !== binding.bytesHash) {
      fail("authoritative target file changed after proof validation: " + binding.relativePath);
    }
  }
}

export function buildNonExternalMaintenanceTargetSet({
  root,
  policyContract,
  policy,
  contract = null,
  standingAuthority = null,
} = {}) {
  if (!isNonBlank(root, 4096)) fail("root is required");
  assertTargetInputs({ policyContract, policy });
  const resolvedRoot = path.resolve(root);
  const censusResult = buildCatalogSurfaceCensus({ root: resolvedRoot });
  if (censusResult.errors.length > 0) {
    fail("catalog census failed: " + censusResult.errors.slice(0, 8).join("; "));
  }
  const resolvedContract = contract || censusResult.contract;
  if (canonicalJson(censusResult.contract) !== canonicalJson(resolvedContract)) {
    fail("census did not use the supplied surface contract");
  }
  const census = summarizeCatalogSurfaceCensus(
    resolvedContract,
    censusResult.discovery,
    censusResult.graph,
  );
  const surfaceById = new Map(census.surfaces.map((surface) => [surface.id, surface]));
  const contractById = new Map(resolvedContract.surfaces.map((surface) => [surface.id, surface]));
  const summaryById = new Map(policyContract.surfaceSummaries.map((surface) => [
    surface.surfaceId,
    surface,
  ]));
  const fileCache = new Map();
  const targets = policy.surfaces.map((policyRow) => {
    const summary = summaryById.get(policyRow.surfaceId);
    const surface = surfaceById.get(policyRow.surfaceId);
    const classPolicy = policy.classPolicies[policyRow.maintenanceClass];
    if (!summary || !surface || !classPolicy
      || summary.maintenanceClass !== policyRow.maintenanceClass
      || summary.policyId !== policyRow.policyId
      || summary.reviewCadenceDays !== policyRow.reviewCadenceDays
      || canonicalJson(summary.canonicalSurfaceIds) !== canonicalJson(policyRow.canonicalSurfaceIds)) {
      fail(policyRow.surfaceId + " policy, contract, and census binding mismatch");
    }
    return targetForSurface({
      root: resolvedRoot,
      row: { ...policyRow, classPolicy },
      summary,
      surface,
      surfaceById,
      contractById,
      fileCache,
    });
  }).sort((left, right) => compareCodePoints(left.surfaceId, right.surfaceId));
  if (targets.length !== policyContract.surfaceCount
    || new Set(targets.map((target) => target.surfaceId)).size !== targets.length) {
    fail("target surface closure mismatch");
  }
  const publicTargets = targets.map(publicTarget);
  const targetSetHash = sha256Canonical(publicTargets);
  const publicValue = Object.freeze({
    schemaVersion: NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION,
    type: TARGET_SET_TYPE,
    policyContractHash: policyContract.contractHash,
    censusInventoryHash: census.inventoryHash,
    surfaceCount: targets.length,
    targetSetHash,
  });
  const originBindings = [...fileCache.values()].sort((left, right) =>
    compareCodePoints(left.relativePath, right.relativePath));
  TARGET_SETS.add(publicValue);
  TARGET_SET_INTERNALS.set(publicValue, {
    root: resolvedRoot,
    policyContractHash: policyContract.contractHash,
    targets,
    targetSetHash,
    originBindings,
    standingAuthority,
  });
  return publicValue;
}

export function describeNonExternalMaintenanceProofRequirements(targetSet) {
  const internal = requireTargetSet(targetSet);
  return internal.targets.flatMap((target) => target.requiredAssertions.map((assertion) => ({
    schemaVersion: NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION,
    surfaceId: target.surfaceId,
    maintenanceClass: target.maintenanceClass,
    policyId: target.policyId,
    gateContractHash: target.gateContractHash,
    targetKind: target.targetKind,
    maintainedValueHash: target.maintainedValueHash,
    assertion,
    reviewCadenceDays: target.reviewCadenceDays,
    targetSetHash: internal.targetSetHash,
    reviewerRole: target.reviewerRole,
    approverRole: target.approverRole,
    reviewerApproverRequired: assertionAuthority({ ...target, assertion }) === "INDEPENDENT_HUMAN_REVIEW",
    ...(target.assertionAuthority ? { authorityMode: assertionAuthority({ ...target, assertion }),
      standingArtifactHash: target.standingArtifactHash } : {}),
  })));
}

function proofKey(surfaceId, assertion) {
  return String(surfaceId) + "\u0000" + String(assertion);
}

function validateStandingProof(requirement, body, now) {
  const expected = requireProtectedStandingBaseline({
    capability: requirement.standingAuthority, root: requirement.root, now,
    surfaceId: requirement.surfaceId, maintenanceClass: requirement.maintenanceClass,
    maintainedValueHash: requirement.maintainedValueHash, gateContractHash: requirement.gateContractHash,
    artifactHash: requirement.standingArtifactHash,
  });
  for (const [key, value] of Object.entries(expected)) {
    if (body[key] !== value) fail("standing proof authority binding mismatch: " + key);
  }
}

function validateEvidence(evidence, requirement, field) {
  if (!isPlainObject(evidence)
    || !exactKeys(evidence, EVIDENCE_KEYS)
    || evidence.mediaType !== "application/json"
    || typeof evidence.body !== "string"
    || evidence.body.length < 3
    || evidence.body.length > 64 * 1024) {
    fail(field + ".evidence is invalid");
  }
  let body;
  try {
    body = JSON.parse(evidence.body);
  } catch {
    fail(field + ".evidence.body must be JSON");
  }
  const { artifactHash, ...bodyBase } = isPlainObject(body) ? body : {};
  if (!isPlainObject(body)
    || !exactKeys(body, requirement.authorityMode === "STANDING_MANDATE"
      ? [...EVIDENCE_BODY_KEYS, "mandateHash", "authorityHash", "ownerAdoptedAt"] : EVIDENCE_BODY_KEYS)
    || !isHash(artifactHash)
    || artifactHash !== sha256Canonical(bodyBase)
    || body.schemaVersion !== NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION
    || body.type !== "catalog-non-external-maintenance-verification-result"
    || body.surfaceId !== requirement.surfaceId
    || body.policyId !== requirement.policyId
    || body.assertion !== requirement.assertion
    || body.maintainedValueHash !== requirement.maintainedValueHash
    || body.targetSetHash !== requirement.targetSetHash
    || body.result !== "PASS"
    || !isNonBlank(body.summary, 2048)
    || !isNonBlank(body.verifier, 256)
    || canonicalProofBytes(body).toString("utf8") !== evidence.body) {
    fail(field + ".evidence.body must be one exact target-bound self-hashed verification result");
  }
  if (requirement.authorityMode === "STANDING_MANDATE") {
    validateStandingProof(requirement, body, requirement.validatedAt);
  }
}

function validateIndependentReview(document, requirement, generatedAt, field) {
  if (!requirement.reviewerApproverRequired) {
    if (document.reviewer !== null || document.approval !== null) {
      fail(field + " has unexpected human approval roles");
    }
    return;
  }
  if (!isPlainObject(document.reviewer)
    || !exactKeys(document.reviewer, REVIEW_KEYS)
    || !isPlainObject(document.approval)
    || !exactKeys(document.approval, APPROVAL_KEYS)
    || document.reviewer.role !== requirement.reviewerRole
    || document.approval.role !== requirement.approverRole
    || document.reviewer.role === document.approval.role
    || !isNonBlank(document.reviewer.actorId, 256)
    || !isNonBlank(document.approval.actorId, 256)
    || document.reviewer.actorId === document.approval.actorId
    || !isCanonicalIso(document.reviewer.reviewedAt)
    || !isCanonicalIso(document.approval.approvedAt)
    || Date.parse(document.reviewer.reviewedAt) > Date.parse(document.approval.approvedAt)
    || Date.parse(document.approval.approvedAt) > Date.parse(generatedAt)) {
    fail(field + " is missing distinct proof-bound reviewer and approver ownership");
  }
  // A fresh observation cannot renew an expired scheduled human review.
  if (requirement.assertion === "SCHEDULED_REVIEW"
    && Date.parse(generatedAt) - Date.parse(document.reviewer.reviewedAt)
      >= requirement.reviewCadenceDays * DAY_MS) {
    fail(field + " has a stale scheduled review");
  }
}

function validateProofDocument(document, requirement, generatedAt, field) {
  if (!isPlainObject(document)
    || !exactKeys(document, PROOF_KEYS)
    || document.schemaVersion !== NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION
    || document.type !== PROOF_TYPE
    || document.surfaceId !== requirement.surfaceId
    || document.maintenanceClass !== requirement.maintenanceClass
    || document.policyId !== requirement.policyId
    || document.gateContractHash !== requirement.gateContractHash
    || document.targetKind !== requirement.targetKind
    || document.maintainedValueHash !== requirement.maintainedValueHash
    || document.assertion !== requirement.assertion
    || document.decision !== "PASS"
    || document.observedAt !== generatedAt) {
    fail(field + " does not bind the exact surface, policy, assertion, and maintained target");
  }
  validateIndependentReview(document, requirement, generatedAt, field);
  validateEvidence(document.evidence, { ...requirement, validatedAt: generatedAt }, field);
}

function decodeProofArtifacts(artifacts, requirements, generatedAt) {
  if (!Array.isArray(artifacts) || artifacts.length !== requirements.length) {
    fail("proof artifact closure mismatch");
  }
  const requirementByKey = new Map(requirements.map((requirement) => [
    proofKey(requirement.surfaceId, requirement.assertion),
    requirement,
  ]));
  const proofByKey = new Map();
  const proofByHash = new Map();
  const names = artifacts.map((artifact) => artifact?.name);
  if (!exactSorted(names)) fail("proof artifacts must have unique canonical names");
  for (const [index, artifact] of artifacts.entries()) {
    const field = "artifacts[" + index + "]";
    if (!isPlainObject(artifact)
      || !exactKeys(artifact, ARTIFACT_KEYS)
      || artifact.kind !== "ASSERTION_PROOF"
      || artifact.encoding !== "base64"
      || !isHash(artifact.bytesHash)
      || artifact.name !== "proofs/" + artifact.bytesHash + ".json"
      || !Number.isSafeInteger(artifact.byteLength)
      || artifact.byteLength < 1
      || artifact.byteLength > MAX_PROOF_BYTES
      || typeof artifact.bytesBase64 !== "string") {
      fail(field + " shape is invalid");
    }
    const bytes = Buffer.from(artifact.bytesBase64, "base64");
    if (bytes.toString("base64") !== artifact.bytesBase64
      || bytes.length !== artifact.byteLength
      || sha256Bytes(bytes) !== artifact.bytesHash) {
      fail(field + " immutable bytes do not match their content hash");
    }
    let document;
    try {
      document = JSON.parse(bytes.toString("utf8"));
    } catch {
      fail(field + " proof content must be JSON");
    }
    if (!canonicalProofBytes(document).equals(bytes)) {
      fail(field + " proof content must be exact canonical bytes");
    }
    const key = proofKey(document.surfaceId, document.assertion);
    const requirement = requirementByKey.get(key);
    if (!requirement || proofByKey.has(key) || proofByHash.has(artifact.bytesHash)) {
      fail(field + " is extra, duplicated, or reused");
    }
    validateProofDocument(document, requirement, generatedAt, field);
    proofByKey.set(key, { document, evidenceHash: artifact.bytesHash });
    proofByHash.set(artifact.bytesHash, document);
  }
  if (proofByKey.size !== requirementByKey.size) fail("proof assertion closure is incomplete");
  return { proofByKey, proofByHash };
}

function receiptExpiry(target, observedAt, proofResolution) {
  const review = proofResolution.proofByKey.get(proofKey(target.surfaceId, "SCHEDULED_REVIEW"));
  const start = review ? Math.min(Date.parse(observedAt), Date.parse(review.document.reviewer.reviewedAt))
    : Date.parse(observedAt);
  return new Date(start + target.reviewCadenceDays * DAY_MS).toISOString();
}

function validateReceipt(receipt, target, proofResolution, usedProofHashes, field) {
  if (!isPlainObject(receipt)
    || !exactKeys(receipt, RECEIPT_KEYS)
    || receipt.schemaVersion !== 2
    || receipt.surfaceId !== target.surfaceId
    || receipt.policyContractHash !== proofResolution.policyContractHash
    || receipt.gateContractHash !== target.gateContractHash
    || receipt.maintainedValueHash !== target.maintainedValueHash
    || receipt.observedAt !== proofResolution.generatedAt
    || receipt.reviewerRole !== target.reviewerRole
    || receipt.approverRole !== target.approverRole) {
    fail(field + " does not bind its exact census-derived target");
  }
  const expectedExpiry = receiptExpiry(target, receipt.observedAt, proofResolution);
  if (receipt.expiresAt !== expectedExpiry) fail(field + " expiry is not policy-derived");
  if (!Array.isArray(receipt.assertions)
    || canonicalJson(receipt.assertions.map((assertion) => assertion?.assertion))
      !== canonicalJson(target.requiredAssertions)) {
    fail(field + " assertion set is incomplete or reordered");
  }
  for (const [index, assertion] of receipt.assertions.entries()) {
    const requirementKey = proofKey(target.surfaceId, assertion?.assertion);
    const resolvedProof = proofResolution.proofByKey.get(requirementKey);
    if (!isPlainObject(assertion)
      || !exactKeys(assertion, RECEIPT_ASSERTION_KEYS)
      || assertion.passed !== true
      || !isHash(assertion.evidenceHash)
      || !resolvedProof
      || assertion.evidenceHash !== resolvedProof.evidenceHash
      || usedProofHashes.has(assertion.evidenceHash)) {
      fail(field + ".assertions[" + index + "] is unresolved, forged, or reused");
    }
    usedProofHashes.add(assertion.evidenceHash);
  }
}

function expectedRequirements(targetInternal) {
  return targetInternal.targets.flatMap((target) =>
    target.requiredAssertions.map((assertion) => ({
      ...publicTarget(target),
      assertion,
      targetSetHash: targetInternal.targetSetHash,
      reviewerApproverRequired: assertionAuthority({ ...target, assertion }) === "INDEPENDENT_HUMAN_REVIEW",
      authorityMode: assertionAuthority({ ...target, assertion }),
      standingAuthority: targetInternal.standingAuthority, root: targetInternal.root,
    })));
}

function packageFromProofDocuments(targetInternal, generatedAt, proofDocuments,
  expected = expectedRequirements(targetInternal)) {
  if (!Array.isArray(proofDocuments) || proofDocuments.length !== expected.length) {
    fail("exactly one proof document is required for every policy assertion");
  }
  const artifacts = proofDocuments.map((value) => {
    const bytes = normalizedBytes(value);
    if (bytes.length < 1 || bytes.length > MAX_PROOF_BYTES) fail("proof document size is invalid");
    let document;
    try {
      document = JSON.parse(bytes.toString("utf8"));
    } catch {
      fail("proof document must be JSON");
    }
    if (!canonicalProofBytes(document).equals(bytes)) {
      fail("proof document must use exact canonical JSON bytes");
    }
    const bytesHash = sha256Bytes(bytes);
    return {
      name: "proofs/" + bytesHash + ".json",
      kind: "ASSERTION_PROOF",
      bytesHash,
      byteLength: bytes.length,
      encoding: "base64",
      bytesBase64: bytes.toString("base64"),
    };
  }).sort((left, right) => compareCodePoints(left.name, right.name));
  const proofResolution = decodeProofArtifacts(artifacts, expected, generatedAt);
  return { artifacts, proofResolution };
}

function brandBridge(bundle, targetInternal, proofResolution, assertionOnly = false) {
  const publicValue = Object.freeze({
    schemaVersion: NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION,
    type: assertionOnly ? "validated-maintenance-assertion-observations" : BRIDGE_TYPE,
    generatedAt: bundle.generatedAt,
    policyContractHash: bundle.policyContractHash,
    targetSetHash: bundle.targetSetHash,
    receiptCount: bundle.receiptCount,
    proofCount: bundle.proofCount,
    bundleCanonicalHash: bundle.bundleCanonicalHash,
  });
  PROOF_BRIDGES.add(publicValue);
  PROOF_BRIDGE_INTERNALS.set(publicValue, {
    root: targetInternal.root,
    originBindings: targetInternal.originBindings,
    bundle: structuredClone(bundle),
    receipts: structuredClone(bundle.receipts),
    proofs: [...proofResolution.proofByHash.entries()].map(([evidenceHash, document]) => ({
      evidenceHash,
      document: structuredClone(document),
    })),
    targets: targetInternal.targets.map(publicTarget),
    assertionOnly,
    authorityRequirements: expectedRequirements(targetInternal).filter((row) =>
      row.authorityMode === "STANDING_MANDATE" && proofResolution.proofByKey.has(proofKey(row.surfaceId, row.assertion))),
  });
  return publicValue;
}

export function validateNonExternalMaintenanceProofBundle(bundle, { targetSet, asOf } = {}) {
  const targetInternal = requireTargetSet(targetSet);
  verifyOriginBindings(targetInternal.root, targetInternal);
  if (!isPlainObject(bundle)
    || !exactKeys(bundle, BUNDLE_KEYS)
    || bundle.schemaVersion !== NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION
    || bundle.type !== BUNDLE_TYPE
    || !isCanonicalIso(bundle.generatedAt)
    || bundle.policyContractHash !== targetInternal.policyContractHash
    || bundle.targetSetHash !== targetInternal.targetSetHash
    || bundle.receiptCount !== targetInternal.targets.length
    || !Number.isSafeInteger(bundle.proofCount)
    || !isHash(bundle.bundleCanonicalHash)
    || bundle.bundleCanonicalHash !== canonicalSelfHash(bundle, "bundleCanonicalHash")) {
    fail("bundle header, target binding, or self hash is invalid");
  }
  if (asOf !== undefined && (!isCanonicalIso(asOf)
    || Date.parse(bundle.generatedAt) > Date.parse(asOf) + MAX_FUTURE_SKEW_MS)) {
    fail("bundle generatedAt is outside the accepted validation window");
  }
  const expected = expectedRequirements(targetInternal);
  const proofResolution = decodeProofArtifacts(bundle.artifacts, expected, bundle.generatedAt);
  proofResolution.generatedAt = bundle.generatedAt;
  proofResolution.policyContractHash = bundle.policyContractHash;
  if (bundle.proofCount !== proofResolution.proofByHash.size) {
    fail("bundle proof count mismatch");
  }
  if (!Array.isArray(bundle.receipts)
    || bundle.receipts.length !== targetInternal.targets.length
    || JSON.stringify(bundle.receipts.map((receipt) => receipt?.surfaceId))
      !== JSON.stringify(targetInternal.targets.map((target) => target.surfaceId))) {
    fail("bundle receipt surface closure mismatch");
  }
  const usedProofHashes = new Set();
  bundle.receipts.forEach((receipt, index) => validateReceipt(
    receipt,
    targetInternal.targets[index],
    proofResolution,
    usedProofHashes,
    "receipts[" + index + "]",
  ));
  if (usedProofHashes.size !== proofResolution.proofByHash.size) {
    fail("unbound proof content exists");
  }
  return brandBridge(bundle, targetInternal, proofResolution);
}

export function buildNonExternalMaintenanceProofBridge({
  targetSet,
  generatedAt,
  proofDocuments,
} = {}) {
  const targetInternal = requireTargetSet(targetSet);
  if (!isCanonicalIso(generatedAt)) fail("generatedAt must be a canonical ISO timestamp");
  verifyOriginBindings(targetInternal.root, targetInternal);
  const built = packageFromProofDocuments(targetInternal, generatedAt, proofDocuments);
  built.proofResolution.generatedAt = generatedAt;
  built.proofResolution.policyContractHash = targetInternal.policyContractHash;
  const receipts = targetInternal.targets.map((target) => ({
    schemaVersion: 2,
    surfaceId: target.surfaceId,
    policyContractHash: targetInternal.policyContractHash,
    gateContractHash: target.gateContractHash,
    maintainedValueHash: target.maintainedValueHash,
    observedAt: generatedAt,
    expiresAt: receiptExpiry(target, generatedAt, built.proofResolution),
    reviewerRole: target.reviewerRole,
    approverRole: target.approverRole,
    assertions: target.requiredAssertions.map((assertion) => ({
      assertion,
      passed: true,
      evidenceHash: built.proofResolution.proofByKey
        .get(proofKey(target.surfaceId, assertion)).evidenceHash,
    })),
  }));
  const base = {
    schemaVersion: NON_EXTERNAL_MAINTENANCE_PROOF_SCHEMA_VERSION,
    type: BUNDLE_TYPE,
    generatedAt,
    policyContractHash: targetInternal.policyContractHash,
    targetSetHash: targetInternal.targetSetHash,
    receiptCount: receipts.length,
    receipts,
    proofCount: built.artifacts.length,
    artifacts: built.artifacts,
  };
  return validateNonExternalMaintenanceProofBundle({
    ...base,
    bundleCanonicalHash: sha256Canonical(base),
  }, { targetSet, asOf: generatedAt });
}

export function resolveNonExternalMaintenanceProofBridge(bridge, { root, asOf } = {}) {
  if (!PROOF_BRIDGES.has(bridge)) {
    fail("receipts must be a validated hash-closed proof bridge capability");
  }
  const internal = PROOF_BRIDGE_INTERNALS.get(bridge);
  if (!isNonBlank(root, 4096)) fail("root is required to revalidate the authoritative target files");
  verifyOriginBindings(root, internal);
  if (internal.assertionOnly && asOf !== undefined) {
    if (!isCanonicalIso(asOf)) fail("invalid consumption time");
    for (const proof of internal.proofs) {
      const target = internal.targets.find((row) => row.surfaceId === proof.document.surfaceId);
      const observed = Date.parse(proof.document.observedAt);
      if (observed > Date.parse(asOf)
        || Date.parse(asOf) >= observed + target.reviewCadenceDays * DAY_MS) fail("proof observation expired or from future");
    }
  }
  for (const requirement of internal.authorityRequirements) {
    const proof = internal.proofs.find((item) => item.document.surfaceId === requirement.surfaceId
      && item.document.assertion === requirement.assertion);
    validateStandingProof({ ...requirement, root }, JSON.parse(proof.document.evidence.body), asOf);
  }
  return {
    policyContractHash: bridge.policyContractHash,
    targetSetHash: bridge.targetSetHash,
    bundleCanonicalHash: bridge.bundleCanonicalHash,
    receipts: structuredClone(internal.receipts),
    proofs: structuredClone(internal.proofs),
    targets: structuredClone(internal.targets),
  };
}

export function serializeNonExternalMaintenanceProofBridge(bridge) {
  if (!PROOF_BRIDGES.has(bridge)) {
    fail("bridge must be a validated hash-closed proof capability");
  }
  if (PROOF_BRIDGE_INTERNALS.get(bridge).assertionOnly) fail("assertion observations are not a receipt bundle");
  return structuredClone(PROOF_BRIDGE_INTERNALS.get(bridge).bundle);
}

/** Validate selected real proofs without supplying unrelated assertions or issuing receipts. */
export function buildNonExternalMaintenanceAssertionBridge({ targetSet, generatedAt, proofDocuments }) {
  const internal = requireTargetSet(targetSet);
  if (!isCanonicalIso(generatedAt) || !Array.isArray(proofDocuments) || proofDocuments.length === 0) {
    fail("assertion observations require a time and nonempty proof list");
  }
  verifyOriginBindings(internal.root, internal);
  const keys = new Set(proofDocuments.map((value) => {
    const document = JSON.parse(normalizedBytes(value).toString("utf8"));
    return proofKey(document.surfaceId, document.assertion);
  }));
  const expected = expectedRequirements(internal).filter((row) => keys.has(proofKey(row.surfaceId, row.assertion)));
  const built = packageFromProofDocuments(internal, generatedAt, proofDocuments, expected);
  const bundle = { generatedAt, policyContractHash: internal.policyContractHash,
    targetSetHash: internal.targetSetHash, receiptCount: 0, proofCount: built.artifacts.length,
    receipts: [], artifacts: built.artifacts };
  return brandBridge({ ...bundle, bundleCanonicalHash: sha256Canonical(bundle) },
    internal, built.proofResolution, true);
}
