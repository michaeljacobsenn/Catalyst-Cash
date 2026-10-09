#!/usr/bin/env node
import { resolveCompiledNativeRecordBindings } from "./rewards-native-record-consumer-compiler.mjs";
import { resolveAuthenticatedRewardsConsumerEvidence } from "./rewards-record-consumer-preparation.mjs";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exactKeys,
  isCanonicalIso,
  isHash,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  OFFICIAL_HOST_ATTESTATION_OWNERS,
  buildRewardsEvidenceTargets,
  stableHash,
  validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  SUPPORTED_PARSERS,
  SUPPORTED_VALUE_TYPES,
} from "./catalog-record-value-extractors.mjs";
import { evaluateNonExternalMaintenance } from "./catalog-non-external-maintenance.mjs";
import { auditRecordMaintenanceReclassification } from "./catalog-record-maintenance-reclassification.mjs";
import {
  extractCatalogRecordSelectors,
  validateCatalogRecordResults,
} from "./catalog-record-census.mjs";
import {
  artifactDateMatchesObservedAt,
  buildTypedRecordAdapterAudit,
  buildTypedRecordProofPolicy,
} from "./catalog-typed-record-adapters.mjs";
import {
  resolveCatalogRecordReceiptBridge,
} from "./catalog-record-receipt-bridge.mjs";
import {
  REWARDS_EVIDENCE_RECEIPT,
  REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION,
} from "../src/modules/rewardsEvidenceReceipt.js";
import { overlayCatalogRecordRows } from "./catalog-record-proposed-records.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY_MS = 86_400_000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const REWARDS_SURFACE = "REWARDS_CATALOG";
const VERIFIED = "VERIFIED";
const EVIDENCE_DEBT = "EVIDENCE_DEBT";
const INACCESSIBLE = "INACCESSIBLE";
const EVIDENCE_STATES = Object.freeze([VERIFIED, EVIDENCE_DEBT, INACCESSIBLE]);
export const requiresAuthenticatedNativeRecordProof = (surfaceId) =>
  surfaceId === "REWARDS_CATALOG" || surfaceId === "ROTATING_CATEGORIES";
const BINDING_KEYS = Object.freeze([
  "schemaVersion",
  "adapterId",
  "adapterContractHash",
  "surfaceId",
  "recordId",
  "recordValueHash",
  "proofTargetHash",
  "observedAt",
  "expiresAt",
  "sourceAuthority",
  "sources",
  "assertions",
  "officialHostAttestations",
]);
const ASSERTION_KEYS = Object.freeze([
  "entityKey",
  "fieldPath",
  "parser",
  "proofUnit",
  "valueHash",
  "sourceIndex",
  "sourceContentHash",
  "locator",
  "locatorHash",
  "valueType",
]);
const SOURCE_KEYS = Object.freeze([
  "url",
  "finalUrl",
  "contentHash",
  "captureHash",
  "observedAt",
  "redirectHosts",
]);
const HOST_ATTESTATION_KEYS = Object.freeze([
  "hostname",
  "reviewedBy",
  "approvedBy",
  "evidenceHash",
]);
const INACCESSIBLE_KEYS = Object.freeze([
  "surfaceId",
  "recordId",
  "reasonCode",
  "observedAt",
  "sourceUrl",
]);

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function canonicalIso(value) {
  return typeof value === "string" && isCanonicalIso(value);
}

export function hashCatalogRecordEvidenceState({ generatedAt, rows } = {}) {
  if (!canonicalIso(generatedAt)) {
    throw new TypeError("evidence generatedAt must be a canonical ISO timestamp");
  }
  if (!Array.isArray(rows)) throw new TypeError("evidence rows must be an array");
  return sha256Canonical({
    schemaVersion: 1,
    type: "catalog-record-evidence-state",
    generatedAt,
    rows,
  });
}

function bindingKey(surfaceId, recordId) {
  return surfaceId + "\u0000" + recordId;
}

function parseUrl(value, errors, field) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      errors.push(field + ":OFFICIAL_HTTPS_URL_REQUIRED");
      return null;
    }
    return parsed;
  } catch {
    errors.push(field + ":OFFICIAL_HTTPS_URL_REQUIRED");
    return null;
  }
}

export function validateRecordEvidenceBinding({
  binding,
  record,
  proofPolicy,
  surface,
  freshnessSlaDays,
  asOf,
}) {
  const errors = [];
  if (!exactKeys(binding, BINDING_KEYS)) return ["BINDING_SHAPE_INVALID"];
  if (binding.schemaVersion !== 2) errors.push("BINDING_SCHEMA_UNSUPPORTED");
  if (binding.adapterId !== proofPolicy.adapterId) errors.push("ADAPTER_ID_MISMATCH");
  if (binding.adapterContractHash !== proofPolicy.adapterContractHash) {
    errors.push("ADAPTER_CONTRACT_HASH_MISMATCH");
  }
  if (binding.surfaceId !== record.surfaceId || binding.recordId !== record.recordId) {
    errors.push("RECORD_IDENTITY_MISMATCH");
  }
  if (binding.recordValueHash !== sha256Canonical(record.value)) errors.push("RECORD_VALUE_HASH_MISMATCH");
  if (binding.proofTargetHash !== proofPolicy.proofTargetHash) errors.push("PROOF_TARGET_HASH_MISMATCH");
  if (binding.sourceAuthority !== surface.sourcePolicy.authority) errors.push("SOURCE_AUTHORITY_MISMATCH");
  for (const error of proofPolicy.errors || []) errors.push("ADAPTER_POLICY_INVALID:" + error);
  for (const debt of proofPolicy.embeddedEvidenceDebt || []) errors.push(debt);

  const slaDays = Number(freshnessSlaDays);
  if (!Number.isFinite(slaDays) || slaDays <= 0) errors.push("SURFACE_FRESHNESS_SLA_INVALID");
  if (!canonicalIso(binding.observedAt) || !canonicalIso(binding.expiresAt)) {
    errors.push("BINDING_LIFECYCLE_INVALID");
  } else {
    const observedMs = Date.parse(binding.observedAt);
    const expiresMs = Date.parse(binding.expiresAt);
    const asOfMs = Date.parse(asOf);
    if (observedMs > asOfMs + MAX_FUTURE_SKEW_MS) errors.push("BINDING_FUTURE_DATED");
    if (expiresMs <= asOfMs || expiresMs < observedMs) errors.push("BINDING_STALE");
    if (Number.isFinite(slaDays)) {
      if (asOfMs - observedMs > slaDays * DAY_MS) errors.push("BINDING_FRESHNESS_SLA_EXCEEDED");
      if (expiresMs - observedMs > slaDays * DAY_MS) errors.push("BINDING_EXPIRY_EXCEEDS_SLA");
    }
  }

  if (!Array.isArray(binding.sources)
    || binding.sources.length < surface.sourcePolicy.minimumAuthoritativeSources) {
    errors.push("AUTHORITATIVE_SOURCE_MINIMUM_UNMET");
  }
  const contentHashes = new Set();
  const controlledHosts = new Set();
  const sourceIdentities = new Set();
  const requestedUrls = new Set();
  const normalizedSources = Array.isArray(binding.sources) ? binding.sources : [];
  for (const [index, source] of normalizedSources.entries()) {
    const field = "sources[" + index + "]";
    if (!exactKeys(source, SOURCE_KEYS)) {
      errors.push(field + ":SOURCE_SHAPE_INVALID");
      continue;
    }
    const sourceIdentity = [
      source.url,
      source.finalUrl,
      source.contentHash,
      source.captureHash,
    ].join("\u0000");
    if (sourceIdentities.has(sourceIdentity) || requestedUrls.has(source.url)) {
      errors.push(field + ":SOURCE_DUPLICATE");
    }
    sourceIdentities.add(sourceIdentity);
    requestedUrls.add(source.url);
    if (!isHash(source.contentHash) || !isHash(source.captureHash)) {
      errors.push(field + ":SOURCE_HASH_INVALID");
    } else {
      contentHashes.add(source.contentHash);
    }
    if (!canonicalIso(source.observedAt) || source.observedAt !== binding.observedAt) {
      errors.push(field + ":SOURCE_OBSERVED_AT_MISMATCH");
    }
    const requested = parseUrl(source.url, errors, field + ".url");
    const final = parseUrl(source.finalUrl, errors, field + ".finalUrl");
    if (requested) controlledHosts.add(requested.hostname);
    if (final) controlledHosts.add(final.hostname);
    if (!Array.isArray(source.redirectHosts) || source.redirectHosts.length < 1
      || source.redirectHosts.some((host) => typeof host !== "string" || host.length > 253)) {
      errors.push(field + ":REDIRECT_CHAIN_INVALID");
    } else {
      source.redirectHosts.forEach((host) => controlledHosts.add(host));
      if (final && source.redirectHosts.at(-1) !== final.hostname) {
        errors.push(field + ":REDIRECT_CHAIN_FINAL_HOST_MISMATCH");
      }
    }
  }

  const expectedAssertions = new Map((proofPolicy.requiredAssertions || [])
    .map((assertion) => [assertion.proofUnit, assertion]));
  const actualProofUnits = new Set();
  if (!Array.isArray(binding.assertions)) {
    errors.push("FIELD_ASSERTIONS_REQUIRED");
  } else {
    for (const [index, assertion] of binding.assertions.entries()) {
      const field = "assertions[" + index + "]";
      if (!exactKeys(assertion, ASSERTION_KEYS)) {
        errors.push(field + ":ASSERTION_SHAPE_INVALID");
        continue;
      }
      if (actualProofUnits.has(assertion.proofUnit)) errors.push(field + ":PROOF_UNIT_DUPLICATE");
      actualProofUnits.add(assertion.proofUnit);
      const expected = expectedAssertions.get(assertion.proofUnit);
      if (!expected) {
        errors.push(field + ":PROOF_UNIT_UNEXPECTED");
        continue;
      }
      if (assertion.valueHash !== expected.valueHash) errors.push(field + ":VALUE_HASH_MISMATCH");
      if (!Number.isInteger(assertion.sourceIndex)
        || assertion.sourceIndex < 0
        || assertion.sourceIndex >= normalizedSources.length) {
        errors.push(field + ":SOURCE_INDEX_INVALID");
        continue;
      }
      const source = normalizedSources[assertion.sourceIndex];
      if (!source || assertion.sourceContentHash !== source.contentHash) {
        errors.push(field + ":SOURCE_CONTENT_HASH_MISMATCH");
      }
      if (typeof assertion.locator !== "string"
        || assertion.locator.trim() !== assertion.locator
        || assertion.locator.length < 1
        || assertion.locator.length > 1024) {
        errors.push(field + ":CONTENT_LOCATOR_INVALID");
      } else if (assertion.locatorHash !== sha256Canonical({
        sourceContentHash: assertion.sourceContentHash,
        locator: assertion.locator,
      })) {
        errors.push(field + ":CONTENT_LOCATOR_HASH_MISMATCH");
      }
      // The parser and value type are part of the binding, not decoration. This
      // validator sees the binding but not the source bytes, so it insists the
      // extraction the bridge performed used a parser the contract supports;
      // anything else is evidence debt rather than a soft pass.
      if (!SUPPORTED_PARSERS.includes(assertion.parser)) {
        errors.push(field + ":UNSUPPORTED_EXTRACTION_PARSER");
      }
      if (!SUPPORTED_VALUE_TYPES.includes(assertion.valueType)) {
        errors.push(field + ":UNSUPPORTED_EXTRACTION_VALUE_TYPE");
      }
      // The field the extraction resolved must be the field the adapter recipe
      // requires for this proof unit, and the entity must be this record. An
      // assertion that may address any field is how the right value from the
      // wrong field passed.
      if (assertion.fieldPath !== expected?.fieldPath) {
        errors.push(field + ":ASSERTION_FIELD_PATH_MISMATCH");
      }
      if (assertion.entityKey !== record.recordId) {
        errors.push(field + ":ASSERTION_ENTITY_MISMATCH");
      }
    }
  }
  if (JSON.stringify([...actualProofUnits].sort())
    !== JSON.stringify([...expectedAssertions.keys()].sort())) {
    errors.push("REQUIRED_FIELD_ASSERTIONS_INCOMPLETE");
  }

  const boundUrls = new Set(normalizedSources.flatMap((source) => [source?.url, source?.finalUrl]));
  for (const sourceUrl of proofPolicy.sourceUrlValues || []) {
    if (!boundUrls.has(sourceUrl)) errors.push("RECORD_SOURCE_URL_UNBOUND:" + sourceUrl);
  }
  for (const field of proofPolicy.artifactDateFields || []) {
    if (!artifactDateMatchesObservedAt(field.value, binding.observedAt)) {
      errors.push("ARTIFACT_OBSERVED_AT_MISMATCH:" + field.path);
    }
  }

  if (!Array.isArray(binding.officialHostAttestations)) {
    errors.push("OFFICIAL_HOST_ATTESTATIONS_REQUIRED");
  } else {
    const attestations = new Map();
    for (const [index, attestation] of binding.officialHostAttestations.entries()) {
      const field = "officialHostAttestations[" + index + "]";
      if (!exactKeys(attestation, HOST_ATTESTATION_KEYS)) {
        errors.push(field + ":ATTESTATION_SHAPE_INVALID");
        continue;
      }
      if (attestations.has(attestation.hostname)) errors.push(field + ":ATTESTATION_HOST_DUPLICATE");
      attestations.set(attestation.hostname, attestation);
      if (attestation.reviewedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer
        || attestation.approvedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.approver
        || attestation.reviewedBy === attestation.approvedBy) {
        errors.push(field + ":ATTESTATION_OWNERSHIP_INVALID");
      }
      if (!contentHashes.has(attestation.evidenceHash)) errors.push(field + ":ATTESTATION_EVIDENCE_UNBOUND");
    }
    if (JSON.stringify([...attestations.keys()].sort()) !== JSON.stringify([...controlledHosts].sort())) {
      errors.push("OFFICIAL_HOST_ATTESTATION_COVERAGE_INCOMPLETE");
    }
  }
  return [...new Set(errors)].sort();
}

function validateInaccessibleDescriptors(descriptors, recordByKey) {
  const errors = [];
  const byKey = new Map();
  for (const [index, descriptor] of (Array.isArray(descriptors) ? descriptors : []).entries()) {
    if (!exactKeys(descriptor, INACCESSIBLE_KEYS)) {
      errors.push("inaccessibleRecords[" + index + "]:SHAPE_INVALID");
      continue;
    }
    const key = bindingKey(descriptor.surfaceId, descriptor.recordId);
    if (!recordByKey.has(key)) errors.push("inaccessibleRecords[" + index + "]:RECORD_UNKNOWN");
    if (byKey.has(key)) errors.push("inaccessibleRecords[" + index + "]:DUPLICATE");
    if (!/^[A-Z][A-Z0-9_]{2,95}$/.test(descriptor.reasonCode || "")) {
      errors.push("inaccessibleRecords[" + index + "]:REASON_INVALID");
    }
    if (!canonicalIso(descriptor.observedAt)) errors.push("inaccessibleRecords[" + index + "]:OBSERVED_AT_INVALID");
    const urlErrors = [];
    parseUrl(descriptor.sourceUrl, urlErrors, "inaccessibleRecords[" + index + "].sourceUrl");
    errors.push(...urlErrors);
    byKey.set(key, descriptor);
  }
  return { errors, byKey };
}

function buildRewardsVerification({
  root,
  rawRecords,
  contract,
  asOf,
}) {
  const catalog = readJson(root, "public/data/catalog.json");
  const artifact = readJson(root, "catalog/evidence/rewards-evidence-observations.json");
  const rewardsSurfaceContract = contract.surfaces.find((surface) => surface.id === REWARDS_SURFACE);
  const freshnessSlaDays = Number(rewardsSurfaceContract?.freshness?.tightDays);
  const validation = validateRewardsEvidenceArtifact(artifact, catalog, {
    now: new Date(asOf),
    freshnessSlaDays,
    enforcePromotedGate: false,
    // S3h (C-2): earlier generations resolve from the history store beside this root's artifact.
    historyStorePaths: [path.join(root, "catalog/evidence/history")],
  });
  const artifactErrors = [...validation.structuralErrors];
  if (artifact.policy?.hostAttestationOwners?.reviewer !== OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer
    || artifact.policy?.hostAttestationOwners?.approver !== OFFICIAL_HOST_ATTESTATION_OWNERS.approver) {
    artifactErrors.push("REWARDS_HOST_ATTESTATION_OWNERSHIP_INVALID");
  }

  const targetByName = new Map(buildRewardsEvidenceTargets(catalog)
    .map((target) => [target.cardName, target]));
  const observationByName = new Map((artifact.observations || [])
    .map((observation) => [observation.cardName, observation]));
  const debtNames = new Set(validation.promotedDebt.map((entry) => entry.cardName));
  const verifiedNames = new Set([...targetByName.values()]
    .filter((target) => target.cohort === "PROMOTED_VERIFIED" && !debtNames.has(target.cardName))
    .map((target) => target.cardName));
  const receiptNames = Object.keys(REWARDS_EVIDENCE_RECEIPT.rows || {});
  if (REWARDS_EVIDENCE_RECEIPT.schemaVersion !== REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION
    || REWARDS_EVIDENCE_RECEIPT.algorithmVersion !== artifact.algorithmVersion
    || REWARDS_EVIDENCE_RECEIPT.surfaceContractHash !== stableHash(rewardsSurfaceContract)
    || JSON.stringify([...receiptNames].sort()) !== JSON.stringify([...verifiedNames].sort())) {
    artifactErrors.push("REWARDS_RECEIPT_SET_OR_CONTRACT_INVALID");
  }

  const byRecordKey = new Map();
  for (const record of rawRecords.filter((row) => row.surfaceId === REWARDS_SURFACE)) {
    const cardName = record.value.cardKey;
    const target = targetByName.get(cardName);
    const receipt = REWARDS_EVIDENCE_RECEIPT.rows?.[cardName];
    const observation = observationByName.get(cardName);
    const receiptSourceUrl = String(receipt?.resolvedRow?.source || "");
    const rowErrors = artifactErrors.length > 0 ? ["REWARDS_EVIDENCE_ARTIFACT_STALE"] : [];
    if (receipt) {
      if (!target || !verifiedNames.has(cardName) || receipt.rowFactHash !== target.rowFactHash
        || receipt.claimSetHash !== target.claimSetHash
        || receipt.sourcePolicyHash !== target.sourcePolicyHash
        || receiptSourceUrl !== target.sourceUrl
        || receipt.contentHash !== observation?.contentHash
        || receipt.evidenceCaptureHash !== observation?.evidenceCapture?.captureHash
        || receipt.observedAt !== observation?.observedAt
        || JSON.stringify([...receipt.provedClaimIds].sort())
          !== JSON.stringify(target.claims.map((claim) => claim.id).sort())) {
        rowErrors.push("REWARDS_RECEIPT_BINDING_INVALID");
      }
      const observedMs = Date.parse(receipt.observedAt);
      const asOfMs = Date.parse(asOf);
      if (!Number.isFinite(observedMs) || observedMs > asOfMs + MAX_FUTURE_SKEW_MS
        || asOfMs - observedMs > freshnessSlaDays * DAY_MS) {
        rowErrors.push("REWARDS_RECEIPT_STALE_OR_FUTURE");
      }
    }
    byRecordKey.set(bindingKey(record.surfaceId, record.recordId), {
      // Schema v2 proves the modeled semantic claim roster, but not every
      // record-level risk field or a per-host reviewer+approver attestation.
      // Preserve it as reusable partial proof without promoting the record.
      receipt: null,
      partialEvidence: receipt && rowErrors.length === 0 ? {
        adapterId: "rewards-semantic-evidence-v4-partial",
        observedAt: receipt.observedAt,
        sourceUrl: receiptSourceUrl,
        contentHash: receipt.contentHash,
        captureHash: receipt.evidenceCaptureHash,
        sourcePolicyHash: receipt.sourcePolicyHash,
        provedClaimCount: receipt.provedClaimIds.length,
      } : null,
      errors: receipt && rowErrors.length === 0
        ? ["OFFICIAL_HOST_ATTESTATION_INCOMPLETE", "REQUIRED_RISK_FIELDS_INCOMPLETE"]
        : rowErrors,
    });
  }
  return { artifactErrors: [...new Set(artifactErrors)].sort(), byRecordKey };
}

function percent(numerator, denominator) {
  return denominator === 0 ? 0 : Number(((numerator / denominator) * 100).toFixed(2));
}

export async function buildCatalogRecordEvidence(options = {}) {
  if (Object.hasOwn(options, "receiptBindings")) {
    throw new TypeError(
      "receiptBindings is prohibited; pass a validated hash-closed receiptBridge capability",
    );
  }
  const {
    root = DEFAULT_ROOT,
    asOf = new Date().toISOString(),
    receiptBridge = null,
    nativeReceiptBridge = null,
    authenticatedRewardsConsumerEvidence = null,
    inaccessibleRecords = [],
    maintenanceReceipts = [],
    proposedRecords = [],
  } = options;
  if (!canonicalIso(asOf)) throw new TypeError("asOf must be a canonical ISO timestamp");
  if (!Array.isArray(proposedRecords)) throw new TypeError("proposedRecords must be an array");
  if (authenticatedRewardsConsumerEvidence !== null && nativeReceiptBridge !== null) {
    throw new TypeError("choose one authenticated native or joined consumer evidence capability");
  }
  const joined = authenticatedRewardsConsumerEvidence === null ? null
    : resolveAuthenticatedRewardsConsumerEvidence(authenticatedRewardsConsumerEvidence, asOf);
  const nativeResolution = resolveCompiledNativeRecordBindings(joined?.nativeCapability ?? nativeReceiptBridge, asOf);
  const nativeByKey = new Map(nativeResolution.bindings.map((binding) => [bindingKey(binding.surfaceId, binding.recordId), binding]));
  const compilerOutcomeByKey = new Map((joined?.compilerOutcomes || []).map((outcome) => [
    bindingKey("REWARDS_CATALOG", outcome.recordId), outcome,
  ]));
  const bridgeResolution = resolveCatalogRecordReceiptBridge(receiptBridge);
  const receiptBindings = bridgeResolution.bindings;
  const extraction = await extractCatalogRecordSelectors({ root });
  const contract = readJson(root, extraction.registry.surfaceContractPath);
  const validation = validateCatalogRecordResults({
    root,
    registry: extraction.registry,
    contract,
    selectorResults: extraction.selectorResults,
  });
  const rawRecords = overlayCatalogRecordRows(validation.rows, proposedRecords);
  const maintenanceReclassification = await auditRecordMaintenanceReclassification({
    root,
    registry: extraction.registry,
  });
  const nonExternalMaintenance = evaluateNonExternalMaintenance({
    root,
    asOf,
    receipts: maintenanceReceipts,
    registry: extraction.registry,
    contract,
  });
  const typedAdapterPins = readJson(root, extraction.registry.typedRecordAdapterPinsPath);
  const typedAdapterAudit = buildTypedRecordAdapterAudit({
    records: rawRecords,
    pins: typedAdapterPins,
    externalSurfaceIds: (extraction.registry.surfaces || [])
      .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
      .map((surface) => surface.surfaceId),
  });
  const recordByKey = new Map(rawRecords.map((record) => [
    bindingKey(record.surfaceId, record.recordId),
    record,
  ]));
  const errors = [
    ...extraction.errors,
    ...validation.errors,
    ...typedAdapterAudit.errors,
    ...nonExternalMaintenance.errors,
    ...maintenanceReclassification.errors,
  ];
  const surfaceById = new Map(extraction.registry.surfaces.map((surface) => [surface.surfaceId, surface]));
  const contractById = new Map(contract.surfaces.map((surface) => [surface.id, surface]));
  const externalSurfaceIds = extraction.registry.surfaces
    .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
    .map((surface) => surface.surfaceId)
    .sort();

  const rewards = buildRewardsVerification({ root, rawRecords, contract, asOf });
  const recordContractHash = sha256Canonical({
    recordMetricVersion: extraction.registry.recordMetricVersion,
    registryVersion: extraction.registry.registryVersion,
    maintenanceRegistryHash: sha256Canonical(extraction.registry),
    surfaceContractHash: sha256Canonical(contract),
    typedAdapterContractHash: typedAdapterAudit.contractHash,
    nonExternalMaintenanceContractHash: nonExternalMaintenance.policyContractHash,
    maintenanceReclassificationHash: maintenanceReclassification.mappingCanonicalHash,
    recordIdHash: sha256Canonical(rawRecords.map((record) => [
      record.surfaceId,
      record.recordId,
    ])),
    recordValueHash: sha256Canonical(rawRecords.map((record) => [
      record.surfaceId,
      record.recordId,
      sha256Canonical(record.value),
    ])),
  });
  if (bridgeResolution.recordContractHash
    && bridgeResolution.recordContractHash !== recordContractHash) {
    errors.push("RECEIPT_BRIDGE_RECORD_CONTRACT_MISMATCH");
  }

  const bindingByKey = new Map();
  for (const [index, binding] of (Array.isArray(receiptBindings) ? receiptBindings : []).entries()) {
    const key = bindingKey(binding?.surfaceId, binding?.recordId);
    if (!recordByKey.has(key)) errors.push("receiptBindings[" + index + "]:RECORD_UNKNOWN");
    if (bindingByKey.has(key)) errors.push("receiptBindings[" + index + "]:DUPLICATE");
    bindingByKey.set(key, binding);
  }
  const inaccessible = validateInaccessibleDescriptors(inaccessibleRecords, recordByKey);
  errors.push(...inaccessible.errors);
  const contractSystemHealthy = errors.length === 0;

  const rows = rawRecords.map((record) => {
    const key = bindingKey(record.surfaceId, record.recordId);
    const surface = surfaceById.get(record.surfaceId);
    const rewardResult = rewards.byRecordKey.get(key);
    const proofPolicy = buildTypedRecordProofPolicy(record, {
      adapterContractHash: typedAdapterAudit.contractHash,
    });
    const binding = bindingByKey.get(key);
    const nativeBinding = nativeByKey.get(key);
    const compilerOutcome = compilerOutcomeByKey.get(key);
    const inaccessibleRecord = inaccessible.byKey.get(key);
    let state = EVIDENCE_DEBT;
    let reasonCodes = ["RECEIPT_MISSING"];
    let evidence = [];

    if (inaccessibleRecord) {
      state = INACCESSIBLE;
      reasonCodes = [inaccessibleRecord.reasonCode];
      evidence = [{
        adapterId: "explicit-inaccessible-source-v1",
        observedAt: inaccessibleRecord.observedAt,
        sourceUrl: inaccessibleRecord.sourceUrl,
      }];
    } else if (!contractSystemHealthy) {
      reasonCodes = ["CATALOG_RECORD_CONTRACT_INVALID"];
    } else if (nativeBinding) {
      const sameRecord = nativeBinding.recordValueHash === sha256Canonical(record.value)
        && nativeBinding.adapterId === proofPolicy.adapterId
        && nativeBinding.adapterContractHash === proofPolicy.adapterContractHash
        && nativeBinding.proofTargetHash === proofPolicy.proofTargetHash;
      const expiresMs = Date.parse(nativeBinding.expiresAt);
      if (!sameRecord || !Number.isFinite(expiresMs) || expiresMs <= Date.parse(asOf)) {
        reasonCodes = ["AUTHENTICATED_NATIVE_RECORD_OR_LIFECYCLE_MISMATCH"];
      } else {
        state = VERIFIED;
        reasonCodes = [];
        evidence = [{
          adapterId: nativeBinding.adapterId, adapterContractHash: nativeBinding.adapterContractHash,
          observedAt: nativeBinding.observedAt, expiresAt: nativeBinding.expiresAt,
          sourceUrls: nativeBinding.sources.map((source) => source.url).sort(),
          contentHashes: nativeBinding.sources.map((source) => source.contentHash).sort(),
          assertedFieldCount: nativeBinding.assertions.length,
          authenticatedNativeBridgeHash: nativeResolution.bridgeHash,
          nativeBindingHash: sha256Canonical(nativeBinding),
          receiptRowHash: nativeResolution.receipt?.rows?.[record.value.cardKey]
            ? sha256Canonical(nativeResolution.receipt.rows[record.value.cardKey])
            : null,
        }];
      }
    } else if (compilerOutcome?.runtimeBindingPrepared === false
      && requiresAuthenticatedNativeRecordProof(record.surfaceId)) {
      reasonCodes = [...new Set(compilerOutcome.reasonCodes)].sort();
    } else if (binding) {
      if (requiresAuthenticatedNativeRecordProof(record.surfaceId)) {
        reasonCodes = ["AUTHENTICATED_NATIVE_RECORD_PROOF_REQUIRED"];
        if (rewardResult?.partialEvidence) evidence = [rewardResult.partialEvidence];
      } else {
      const bindingErrors = validateRecordEvidenceBinding({
        binding,
        record,
        proofPolicy,
        surface,
        freshnessSlaDays: contractById.get(record.surfaceId)?.freshness?.tightDays,
        asOf,
      });
      if (bindingErrors.length === 0) {
        state = VERIFIED;
        reasonCodes = [];
        evidence = [{
          adapterId: binding.adapterId,
          adapterContractHash: binding.adapterContractHash,
          observedAt: binding.observedAt,
          expiresAt: binding.expiresAt,
          sourceUrls: binding.sources.map((source) => source.url).sort(),
          contentHashes: binding.sources.map((source) => source.contentHash).sort(),
          assertedFieldCount: binding.assertions.length,
        }];
      } else {
        reasonCodes = bindingErrors;
        if (rewardResult?.partialEvidence) evidence = [rewardResult.partialEvidence];
      }
      }
    } else if (rewardResult?.partialEvidence) {
      reasonCodes = rewardResult.errors;
      evidence = [rewardResult.partialEvidence];
    } else if (rewardResult?.errors?.length) {
      reasonCodes = rewardResult.errors;
    } else if (record.tombstone) {
      reasonCodes = ["TOMBSTONE_LIFECYCLE_RECEIPT_REQUIRED"];
    } else if (proofPolicy.embeddedEvidenceDebt.length > 0) {
      reasonCodes = proofPolicy.embeddedEvidenceDebt;
    }

    const automaticMonetaryGuidanceEligible = state === VERIFIED
      && !record.tombstone
      && proofPolicy.monetaryProofUnits.length > 0;

    return {
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      recordValueHash: sha256Canonical(record.value),
      proofTargetHash: proofPolicy.proofTargetHash,
      adapterId: proofPolicy.adapterId,
      riskCriticalProofUnitCount: proofPolicy.requiredAssertions
        .filter((assertion) => assertion.role !== "LIFECYCLE_SOURCE").length,
      lifecycleProofUnitCount: proofPolicy.requiredAssertions
        .filter((assertion) => assertion.role === "LIFECYCLE_SOURCE").length,
      monetaryProofUnitCount: proofPolicy.monetaryProofUnits.length,
      state,
      reasonCodes,
      servingDisposition: state === VERIFIED ? "RECEIPT_BACKED" : "WITHHOLD",
      automaticMonetaryGuidanceEligible,
      tombstone: record.tombstone === true,
      partialEvidence: nativeBinding ? false : Boolean(rewardResult?.partialEvidence),
      evidence,
    };
  }).sort((left, right) =>
    left.surfaceId.localeCompare(right.surfaceId) || left.recordId.localeCompare(right.recordId));

  const stateCounts = Object.fromEntries(EVIDENCE_STATES.map((state) => [
    state,
    rows.filter((row) => row.state === state).length,
  ]));
  const surfaceSummaries = externalSurfaceIds.map((surfaceId) => {
    const surfaceRows = rows.filter((row) => row.surfaceId === surfaceId);
    const states = Object.fromEntries(EVIDENCE_STATES.map((state) => [
      state,
      surfaceRows.filter((row) => row.state === state).length,
    ]));
    return {
      surfaceId,
      sourceAuthority: surfaceById.get(surfaceId).sourcePolicy.authority,
      freshnessSlaDays: contractById.get(surfaceId).freshness.tightDays,
      denominator: surfaceRows.length,
      verified: states.VERIFIED,
      evidenceDebt: states.EVIDENCE_DEBT,
      inaccessible: states.INACCESSIBLE,
      rawBreadthPercent: percent(states.VERIFIED, surfaceRows.length),
      emptyActiveFrontier: surfaceRows.length === 0,
      fullyCurrent: surfaceRows.length > 0 && states.VERIFIED === surfaceRows.length,
    };
  });
  const evidenceRowsHash = hashCatalogRecordEvidenceState({ generatedAt: asOf, rows });
  // This builder cannot self-assert serving enforcement. A release may set this
  // only after the app verifies a pinned-key signature over the exact contract
  // and per-record eligibility artifact.
  const releaseBound = false;
  const verified = stateCounts.VERIFIED;
  const withheld = stateCounts.EVIDENCE_DEBT + stateCounts.INACCESSIBLE;
  const monetaryEligible = rows.filter((row) => row.automaticMonetaryGuidanceEligible).length;
  const partialEvidenceRecords = rows.filter((row) => row.partialEvidence).length;
  const denominator = rows.length;
  const externalCurrentSurfaceCount = surfaceSummaries
    .filter((surface) => surface.fullyCurrent).length;
  const currentSurfaceCount = externalCurrentSurfaceCount
    + nonExternalMaintenance.currentSurfaceCount;
  const maintenanceClassSummaries = {
    ...nonExternalMaintenance.classSummaries,
    EXTERNAL_RECORD: {
      surfaceCount: externalSurfaceIds.length,
      current: externalCurrentSurfaceCount,
      evidenceDebt: externalSurfaceIds.length - externalCurrentSurfaceCount,
      verifiedRecords: verified,
      recordDenominator: denominator,
    },
  };
  return {
    schemaVersion: 2,
    type: "catalog-record-evidence",
    generatedAt: asOf,
    recordMetricVersion: extraction.registry.recordMetricVersion,
    registryVersion: extraction.registry.registryVersion,
    surfaceCount: extraction.registry.surfaces.length,
    externalRecordSurfaceCount: externalSurfaceIds.length,
    externalRecordDenominator: denominator,
    recordContractHash,
    typedAdapterContractHash: typedAdapterAudit.contractHash,
    nonExternalMaintenanceContractHash: nonExternalMaintenance.policyContractHash,
    maintenanceReclassification,
    evidenceRowsHash,
    rawEvidence: {
      numerator: verified,
      denominator,
      percent: percent(verified, denominator),
      fullCurrent: verified === denominator && errors.length === 0,
    },
    serving: {
      receiptBacked: verified,
      withheld,
      policyCovered: verified + withheld,
      denominator,
      policyCoveragePercent: percent(verified + withheld, denominator),
      releaseBound,
      safeServingNumerator: releaseBound ? verified + withheld : verified,
      safeServingPercent: percent(releaseBound ? verified + withheld : verified, denominator),
    },
    evidenceStateCounts: stateCounts,
    evidenceCurrentness: {
      currentSurfaceCount,
      surfaceDenominator: extraction.registry.surfaces.length,
      percent: percent(currentSurfaceCount, extraction.registry.surfaces.length),
      fullCurrent: currentSurfaceCount === extraction.registry.surfaces.length
        && errors.length === 0,
    },
    maintenanceClassSummaries,
    nonExternalMaintenance,
    partialEvidenceRecordCount: partialEvidenceRecords,
    automaticMonetaryGuidance: {
      eligible: monetaryEligible,
      verifiedButIneligible: verified - monetaryEligible,
      withheldUnverified: withheld,
      denominator,
    },
    surfaceSummaries,
    rows,
    errors: [...new Set(errors)].sort(),
  };
}

function cliSummary(artifact) {
  return {
    schemaVersion: artifact.schemaVersion,
    type: artifact.type,
    generatedAt: artifact.generatedAt,
    recordMetricVersion: artifact.recordMetricVersion,
    registryVersion: artifact.registryVersion,
    surfaceCount: artifact.surfaceCount,
    externalRecordSurfaceCount: artifact.externalRecordSurfaceCount,
    externalRecordDenominator: artifact.externalRecordDenominator,
    recordContractHash: artifact.recordContractHash,
    typedAdapterContractHash: artifact.typedAdapterContractHash,
    nonExternalMaintenanceContractHash: artifact.nonExternalMaintenanceContractHash,
    maintenanceReclassification: artifact.maintenanceReclassification,
    evidenceRowsHash: artifact.evidenceRowsHash,
    rawEvidence: artifact.rawEvidence,
    serving: artifact.serving,
    evidenceStateCounts: artifact.evidenceStateCounts,
    evidenceCurrentness: artifact.evidenceCurrentness,
    maintenanceClassSummaries: artifact.maintenanceClassSummaries,
    nonExternalMaintenance: artifact.nonExternalMaintenance,
    partialEvidenceRecordCount: artifact.partialEvidenceRecordCount,
    automaticMonetaryGuidance: artifact.automaticMonetaryGuidance,
    surfaceSummaries: artifact.surfaceSummaries,
    errors: artifact.errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const artifact = await buildCatalogRecordEvidence();
  process.stdout.write(JSON.stringify(cliSummary(artifact), null, 2) + "\n");
  if (artifact.errors.length > 0) process.exitCode = 1;
}
