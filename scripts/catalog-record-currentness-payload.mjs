import { webcrypto } from "node:crypto";

import {
  DECISION_SECTION_SURFACES,
  hashCatalogValue,
  validateRecordCurrentnessPayload,
} from "../shared/recordCurrentness.js";
import {
  isCanonicalIso,
  isHash,
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  reconcileDecisionPayloadRecords,
} from "./catalog-decision-payload-record-binding.mjs";
import { hashCatalogRecordEvidenceState } from "./catalog-record-evidence.mjs";
import {
  hashRecordAvailabilityStates,
  normalizeTrustedRewardsBaseline,
  RECORD_AUTHORIZATION_MODES,
} from "../shared/recordAvailability.js";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { acceptsNativeRewardsBridge } from "../shared/nativeRewardsAuthority.js";

const DAY_MS = 86_400_000;
const VERIFIED = "VERIFIED";

function validateRecordEvidenceClosure(evidence) {
  const errors = [];
  if (!Array.isArray(evidence.rows)
    || !Array.isArray(evidence.surfaceSummaries)
    || !Array.isArray(evidence.nonExternalMaintenance?.surfaces)) {
    return ["RECORD_EVIDENCE_CLOSURE_SHAPE_INVALID"];
  }
  if (!isCanonicalIso(evidence.generatedAt)) {
    errors.push("RECORD_EVIDENCE_GENERATED_AT_INVALID");
  } else if (evidence.evidenceRowsHash !== hashCatalogRecordEvidenceState({
    generatedAt: evidence.generatedAt,
    rows: evidence.rows,
  })) {
    errors.push("RECORD_EVIDENCE_ROWS_HASH_MISMATCH");
  }
  if (evidence.externalRecordDenominator !== evidence.rows.length) {
    errors.push("RECORD_EVIDENCE_DENOMINATOR_MISMATCH");
  }
  if (evidence.externalRecordSurfaceCount !== evidence.surfaceSummaries.length) {
    errors.push("RECORD_EVIDENCE_EXTERNAL_SURFACE_COUNT_MISMATCH");
  }
  if (evidence.nonExternalMaintenance.surfaceCount
    !== evidence.nonExternalMaintenance.surfaces.length) {
    errors.push("RECORD_EVIDENCE_NON_EXTERNAL_SURFACE_COUNT_MISMATCH");
  }
  if (evidence.surfaceCount !== (
    evidence.surfaceSummaries.length + evidence.nonExternalMaintenance.surfaces.length
  )) {
    errors.push("RECORD_EVIDENCE_ALL_SURFACE_CLOSURE_MISMATCH");
  }
  if (evidence.nonExternalMaintenance.policyContractHash
    !== evidence.nonExternalMaintenanceContractHash) {
    errors.push("RECORD_EVIDENCE_NON_EXTERNAL_CONTRACT_HASH_MISMATCH");
  }

  const rowKeys = evidence.rows.map((row) => row.surfaceId + "\u0000" + row.recordId);
  if (new Set(rowKeys).size !== rowKeys.length) {
    errors.push("RECORD_EVIDENCE_RECORD_ID_COLLISION");
  }
  const externalSurfaceIds = evidence.surfaceSummaries.map((row) => row.surfaceId);
  if (new Set(externalSurfaceIds).size !== externalSurfaceIds.length) {
    errors.push("RECORD_EVIDENCE_EXTERNAL_SURFACE_COLLISION");
  }
  const nonExternalSurfaceIds = evidence.nonExternalMaintenance.surfaces
    .map((row) => row.surfaceId);
  if (new Set(nonExternalSurfaceIds).size !== nonExternalSurfaceIds.length) {
    errors.push("RECORD_EVIDENCE_NON_EXTERNAL_SURFACE_COLLISION");
  }
  if (externalSurfaceIds.some((surfaceId) => nonExternalSurfaceIds.includes(surfaceId))) {
    errors.push("RECORD_EVIDENCE_MAINTENANCE_CLASS_OVERLAP");
  }

  let summaryDenominator = 0;
  for (const summary of evidence.surfaceSummaries) {
    const rows = evidence.rows.filter((row) => row.surfaceId === summary.surfaceId);
    const verified = rows.filter((row) => row.state === VERIFIED).length;
    if (summary.denominator !== rows.length || summary.verified !== verified) {
      errors.push("RECORD_EVIDENCE_SURFACE_SUMMARY_MISMATCH:" + summary.surfaceId);
    }
    summaryDenominator += summary.denominator;
  }
  if (summaryDenominator !== evidence.rows.length) {
    errors.push("RECORD_EVIDENCE_SURFACE_DENOMINATOR_SUM_MISMATCH");
  }
  if (evidence.rows.some((row) => !externalSurfaceIds.includes(row.surfaceId))) {
    errors.push("RECORD_EVIDENCE_UNDECLARED_EXTERNAL_ROW");
  }
  return [...new Set(errors)].sort();
}

function surfaceEvidenceHash(rows) {
  return sha256Canonical(rows.map((row) => ({
    surfaceId: row.surfaceId,
    recordId: row.recordId,
    recordValueHash: row.recordValueHash,
    proofTargetHash: row.proofTargetHash,
    adapterId: row.adapterId,
    state: row.state,
    servingDisposition: row.servingDisposition,
    evidence: row.evidence,
  })));
}

function isReceiptBackedRow(row, generatedMs) {
  const expiresAt = row.evidence?.[0]?.expiresAt;
  return row.state === VERIFIED
    && row.servingDisposition === "RECEIPT_BACKED"
    && Array.isArray(row.evidence)
    && row.evidence.length > 0
    && isCanonicalIso(expiresAt)
    && Date.parse(expiresAt) > generatedMs;
}

function availabilityRowKey(row) {
  return row.surfaceId + "\u0000" + row.recordId;
}

function unavailableRecordState({ row, derived, baseline, releaseId, appSnapshotCommit }) {
  if (!baseline || baseline.recordValueHash !== derived.recordValueHash) {
    throw new TypeError("unavailable rewards value differs from trusted baseline: " + row.recordId);
  }
  const parentRecordId = derived.surfaceId === "ROTATING_CATEGORIES"
    ? derived.parentRecordId
    : null;
  return {
    surfaceId: row.surfaceId,
    recordId: row.recordId,
    status: "UNAVAILABLE",
    recordValueHash: derived.recordValueHash,
    proofTargetHash: row.proofTargetHash,
    evidenceBindingHash: null,
    nativeBindingHash: null,
    nativeBridgeHash: null,
    receiptRowHash: null,
    parentRecordId,
    parentReceiptRowHash: null,
    observedAt: null,
    expiresAt: null,
    effectiveFrom: null,
    effectiveThrough: null,
    unavailableReasonCodes: row.reasonCodes.length > 0
      ? [...new Set(row.reasonCodes)].sort()
      : ["LEGITIMATE_RECORD_PROOF_UNAVAILABLE"],
    baselineRecordValueHash: baseline.recordValueHash,
    dependencies: parentRecordId ? [parentRecordId] : [],
    releaseId,
    appSnapshotCommit,
  };
}

function buildRewardsAvailabilityProjection({
  catalog,
  evidence,
  trustedBaseline,
  releaseId,
  appSnapshotCommit,
  generatedMs,
  expiries,
  rewardsEvidenceReceipt = null,
  acceptedNativeBridgeCapability,
}) {
  const baseline = normalizeTrustedRewardsBaseline(trustedBaseline);
  const evidenceRows = evidence.rows.filter((row) =>
    row.surfaceId === "REWARDS_CATALOG" || row.surfaceId === "ROTATING_CATEGORIES");
  const derived = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  const derivedKeys = new Set(derived.map(availabilityRowKey));
  if (derived.length !== 339 || derivedKeys.size !== derived.length) {
    throw new TypeError("rewards availability canonical identity closure invalid");
  }
  const derivedByKey = new Map(derived.map((record) => [availabilityRowKey(record), record]));
  const baselineByKey = new Map(baseline.records.map((record) => [availabilityRowKey(record), record]));
  const evidenceByKey = new Map(evidenceRows.map((row) => [availabilityRowKey(row), row]));
  const receiptRows = rewardsEvidenceReceipt?.rows || catalog.REWARDS_EVIDENCE?.rows || {};
  const states = derived.map((record) => {
    const key = availabilityRowKey(record);
    const row = evidenceByKey.get(key);
    if (!row) throw new TypeError("rewards availability evidence identity missing: " + record.recordId);
    const proof = row.evidence?.[0];
    const cardKey = record.cardKey;
    const receiptRow = receiptRows[cardKey];
    const eligible = isReceiptBackedRow(row, generatedMs)
      && reconciliationProofMatches(row, proof)
      && receiptRow
      && acceptsNativeRewardsBridge(acceptedNativeBridgeCapability,
        proof.authenticatedNativeBridgeHash, appSnapshotCommit, new Date(generatedMs));
    if (!eligible) {
      return unavailableRecordState({
        row,
        derived: record,
        baseline: baselineByKey.get(key),
        releaseId,
        appSnapshotCommit,
      });
    }
    const rotating = record.surfaceId === "ROTATING_CATEGORIES";
    const receiptRowHash = rotating ? null : sha256Canonical(receiptRow);
    if (!rotating && proof.receiptRowHash !== receiptRowHash) {
      throw new TypeError("rewards receipt row association mismatch: " + record.recordId);
    }
    const state = {
      surfaceId: row.surfaceId,
      recordId: row.recordId,
      status: "ELIGIBLE",
      recordValueHash: record.recordValueHash,
      proofTargetHash: row.proofTargetHash,
      evidenceBindingHash: sha256Canonical(proof),
      nativeBindingHash: proof.nativeBindingHash,
      nativeBridgeHash: proof.authenticatedNativeBridgeHash,
      receiptRowHash,
      parentRecordId: rotating ? record.parentRecordId : null,
      parentReceiptRowHash: rotating ? sha256Canonical(receiptRow) : null,
      observedAt: proof.observedAt,
      expiresAt: proof.expiresAt,
      effectiveFrom: proof.effectiveFrom || null,
      effectiveThrough: proof.effectiveThrough || null,
      unavailableReasonCodes: [],
      baselineRecordValueHash: null,
      dependencies: rotating ? [record.parentRecordId] : [],
      releaseId,
      appSnapshotCommit,
    };
    expiries.push(Date.parse(state.expiresAt));
    return state;
  }).sort((left, right) => availabilityRowKey(left).localeCompare(availabilityRowKey(right)));
  const eligibleById = new Map(states.map((state) => [state.recordId, state.status === "ELIGIBLE"]));
  for (let index = 0; index < states.length; index += 1) {
    const state = states[index];
    if (state.status === "ELIGIBLE"
      && state.dependencies.some((recordId) => eligibleById.get(recordId) !== true)) {
      const row = evidenceByKey.get(availabilityRowKey(state));
      states[index] = unavailableRecordState({
        row: { ...row, reasonCodes: ["DEPENDENCY_UNAVAILABLE"] },
        derived: derivedByKey.get(availabilityRowKey(state)),
        baseline: baselineByKey.get(availabilityRowKey(state)),
        releaseId,
        appSnapshotCommit,
      });
    }
  }
  const eligibleRecordCount = states.filter((state) => state.status === "ELIGIBLE").length;
  return {
    schemaVersion: 1,
    type: "rewards-record-availability",
    authorizationMode: RECORD_AUTHORIZATION_MODES.PER_RECORD,
    baseline: {
      kind: baseline.kind,
      releaseDigest: baseline.releaseDigest,
      recordSetHash: baseline.recordSetHash,
    },
    recordStates: states,
    recordStatesHash: hashRecordAvailabilityStates(states),
    eligibleRecordCount,
    unavailableRecordCount: states.length - eligibleRecordCount,
  };
}

function reconciliationProofMatches(row, proof) {
  return proof
    && isHash(proof.authenticatedNativeBridgeHash)
    && isHash(proof.nativeBindingHash)
    && isCanonicalIso(proof.observedAt)
    && isCanonicalIso(proof.expiresAt)
    && row.recordValueHash
    && row.proofTargetHash;
}

function externalSurfaceState({
  evidence,
  surfaceId,
  expiries,
  payloadKey,
  payloadValueHash,
  reconciliation,
  generatedMs,
}) {
  const summary = evidence.surfaceSummaries.find((row) => row.surfaceId === surfaceId);
  if (!summary) throw new TypeError("record currentness missing external surface " + surfaceId);
  const rows = evidence.rows.filter((row) => row.surfaceId === surfaceId);
  if (rows.length !== summary.denominator
    || summary.verified !== rows.filter((row) => row.state === VERIFIED).length) {
    throw new TypeError("record currentness external surface summary mismatch " + surfaceId);
  }
  const surfaceBinding = reconciliation?.surfaceBindings?.[surfaceId];
  const bindingExact = reconciliation?.exact === true && surfaceBinding?.exact === true;
  const verifiedRows = bindingExact
    ? rows.filter((row) => isReceiptBackedRow(row, generatedMs))
    : [];
  const current = bindingExact
    && summary.fullyCurrent === true
    && summary.denominator > 0
    && verifiedRows.length === summary.denominator;
  if (current) {
    rows.forEach((row) => expiries.push(Date.parse(row.evidence[0].expiresAt)));
  }
  return {
    surfaceId,
    maintenanceClass: "EXTERNAL_RECORD",
    current,
    verifiedRecords: verifiedRows.length,
    recordDenominator: summary.denominator,
    evidenceHash: current ? sha256Canonical({
      schemaVersion: 1,
      type: "external-record-payload-evidence-binding",
      payloadKey,
      payloadValueHash,
      surfaceId,
      expectedRecordHash: surfaceBinding.expectedRecordHash,
      payloadRecordHash: surfaceBinding.payloadRecordHash,
      evidenceHash: surfaceEvidenceHash(rows),
    }) : null,
  };
}

function nonExternalSurfaceState({
  evidence,
  surfaceId,
  expiries,
  payloadKey,
  payloadPresent,
  payloadValueHash,
}) {
  const summary = evidence.nonExternalMaintenance?.surfaces
    ?.find((row) => row.surfaceId === surfaceId);
  if (!summary) throw new TypeError("record currentness missing non-external surface " + surfaceId);
  const current = payloadPresent
    && isHash(payloadValueHash)
    && summary.current === true
    && summary.maintainedValueHash === payloadValueHash
    && isHash(summary.receiptHash)
    && isCanonicalIso(summary.expiresAt);
  if (current) expiries.push(Date.parse(summary.expiresAt));
  return {
    surfaceId,
    maintenanceClass: summary.maintenanceClass,
    current,
    verifiedRecords: 0,
    recordDenominator: 0,
    evidenceHash: current ? sha256Canonical({
      schemaVersion: 1,
      type: "non-external-payload-maintenance-binding",
      payloadKey,
      payloadValueHash,
      surfaceId,
      maintenanceClass: summary.maintenanceClass,
      receiptHash: summary.receiptHash,
      maintainedValueHash: summary.maintainedValueHash,
    }) : null,
  };
}

export async function buildRecordCurrentnessPayload({
  catalog,
  evidence,
  releaseId,
  appSnapshotCommit,
  generatedAt,
  rewardsAuthorizationMode = RECORD_AUTHORIZATION_MODES.FULL_SECTION,
  trustedRewardsBaseline = null,
  rewardsEvidenceReceipt = null,
  acceptedNativeBridgeCapability = null,
  subtle = webcrypto.subtle,
} = {}) {
  if (!isPlainObject(catalog)) throw new TypeError("catalog must be a plain object");
  if (!isPlainObject(evidence) || evidence.schemaVersion !== 2
    || evidence.type !== "catalog-record-evidence") {
    throw new TypeError("record evidence artifact is invalid");
  }
  if (!Array.isArray(evidence.errors) || evidence.errors.length > 0) {
    throw new TypeError("record evidence contract errors must be empty");
  }
  const closureErrors = validateRecordEvidenceClosure(evidence);
  if (closureErrors.length > 0) {
    throw new TypeError("record evidence closure invalid: " + closureErrors.join("; "));
  }
  if (!isHash(evidence.recordContractHash)
    || !isHash(evidence.evidenceRowsHash)
    || !isHash(evidence.nonExternalMaintenanceContractHash)) {
    throw new TypeError("record evidence contract hashes are invalid");
  }
  if (!isCanonicalIso(generatedAt)) {
    throw new TypeError("generatedAt must be a canonical ISO timestamp");
  }
  if (evidence.generatedAt !== generatedAt) {
    throw new TypeError("record evidence generatedAt must match currentness generatedAt");
  }
  const generatedMs = Date.parse(generatedAt);

  const expiries = [];
  const sections = [];
  const schemaVersion = rewardsAuthorizationMode === RECORD_AUTHORIZATION_MODES.PER_RECORD ? 2 : 1;
  if (![RECORD_AUTHORIZATION_MODES.FULL_SECTION, RECORD_AUTHORIZATION_MODES.PER_RECORD]
    .includes(rewardsAuthorizationMode)) {
    throw new TypeError("unsupported record authorization mode");
  }
  for (const payloadKey of Object.keys(DECISION_SECTION_SURFACES).sort()) {
    const descriptors = DECISION_SECTION_SURFACES[payloadKey];
    const payloadPresent = Object.hasOwn(catalog, payloadKey);
    const payloadValueHash = payloadPresent
      ? await hashCatalogValue(catalog[payloadKey], subtle)
      : null;
    const hasExternalRecords = descriptors.some((descriptor) =>
      descriptor.maintenanceClass === "EXTERNAL_RECORD");
    const reconciliation = payloadPresent && hasExternalRecords
      ? reconcileDecisionPayloadRecords({
        payloadKey,
        payloadValue: catalog[payloadKey],
        descriptors,
        evidenceRows: evidence.rows,
      })
      : null;
    const surfaceStates = descriptors.map((descriptor) =>
      descriptor.maintenanceClass === "EXTERNAL_RECORD"
        ? externalSurfaceState({
          evidence,
          surfaceId: descriptor.surfaceId,
          expiries,
          payloadKey,
          payloadValueHash,
          reconciliation,
          generatedMs,
        })
        : nonExternalSurfaceState({
          evidence,
          surfaceId: descriptor.surfaceId,
          expiries,
          payloadKey,
          payloadPresent,
          payloadValueHash,
        }));
    const recordDenominator = surfaceStates.reduce(
      (sum, state) => sum + state.recordDenominator,
      0,
    );
    const receiptBackedRecordCount = surfaceStates.reduce(
      (sum, state) => sum + state.verifiedRecords,
      0,
    );
    const withheldRecordCount = recordDenominator - receiptBackedRecordCount;
    const perRecord = payloadKey === "REWARDS_CATALOG"
      && rewardsAuthorizationMode === RECORD_AUTHORIZATION_MODES.PER_RECORD;
    if (perRecord && (!payloadPresent || !reconciliation?.exact)) {
      throw new TypeError("PER_RECORD requires the complete exact rewards payload");
    }
    const recordAvailability = perRecord
      ? buildRewardsAvailabilityProjection({
        catalog,
        evidence,
        trustedBaseline: trustedRewardsBaseline,
        releaseId,
        appSnapshotCommit,
        generatedMs,
        expiries,
        rewardsEvidenceReceipt,
        acceptedNativeBridgeCapability,
      })
      : null;
    sections.push({
      payloadKey,
      payloadPresent,
      payloadValueHash,
      surfaceStates,
      recordDenominator,
      receiptBackedRecordCount,
      withheldRecordCount,
      current: payloadPresent
        && surfaceStates.every((state) => state.current)
        && withheldRecordCount === 0,
      ...(schemaVersion === 2 ? {
        authorizationMode: perRecord
          ? RECORD_AUTHORIZATION_MODES.PER_RECORD
          : RECORD_AUTHORIZATION_MODES.FULL_SECTION,
        recordAvailability,
      } : {}),
    });
  }

  const expiryCeiling = generatedMs + DAY_MS;
  const validExpiries = expiries.filter((value) => Number.isFinite(value) && value > generatedMs);
  const expiresAt = new Date(
    validExpiries.length > 0 ? Math.min(expiryCeiling, ...validExpiries) : expiryCeiling,
  ).toISOString();
  const payload = {
    schemaVersion,
    type: "catalog-record-currentness",
    recordMetricVersion: evidence.recordMetricVersion,
    releaseId,
    appSnapshotCommit,
    generatedAt,
    expiresAt,
    recordContractHash: evidence.recordContractHash,
    evidenceRowsHash: evidence.evidenceRowsHash,
    nonExternalMaintenanceContractHash: evidence.nonExternalMaintenanceContractHash,
    sections,
  };
  const errors = validateRecordCurrentnessPayload(payload, {
    now: new Date(generatedAt),
    trustedRewardsBaseline,
    rewardsEvidenceReceipt,
    evidenceRows: evidence.rows,
    acceptedNativeBridgeCapability,
    expectedRewardsRecords: schemaVersion === 2
      ? deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG)
      : undefined,
  });
  if (errors.length > 0) {
    throw new TypeError("record currentness payload invalid: " + errors.join("; "));
  }
  return payload;
}
