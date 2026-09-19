import { canonicalCatalogJson, isVerifiedCatalogEnvelope } from "./catalogEnvelopeSignature.js";
import { hashCatalogBytesSync, hashCatalogValueSync } from "./catalogValueHash.js";
import { acceptsNativeRewardsBridge } from "./nativeRewardsAuthority.js";
import { acceptsVerifiedCompilerDeliveryCapability } from "./a6CompilerDeliveryCapability.js";

export const RECORD_AVAILABILITY_SCHEMA_VERSION = 1;
export const RECORD_AVAILABILITY_TYPE = "rewards-record-availability";
export const RECORD_AUTHORIZATION_MODES = Object.freeze({
  FULL_SECTION: "FULL_SECTION",
  PER_RECORD: "PER_RECORD",
});
export const RECORD_AVAILABILITY_STATUSES = Object.freeze({
  ELIGIBLE: "ELIGIBLE",
  UNAVAILABLE: "UNAVAILABLE",
});
export const REWARDS_RECORD_DENOMINATOR = 339;
export const REWARDS_CARD_RECORD_DENOMINATOR = 324;
export const ROTATING_RECORD_DENOMINATOR = 15;

const HASH_PATTERN = /^[a-f0-9]{64}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const REASON_PATTERN = /^[A-Z][A-Z0-9_]{2,95}$/;
const BASELINE_KINDS = new Set(["BUILT_IN", "PREDECESSOR"]);
const TRUSTED_BASELINES = new WeakSet();
const ROOT_KEYS = Object.freeze([
  "authorizationMode",
  "baseline",
  "eligibleRecordCount",
  "recordStates",
  "recordStatesHash",
  "schemaVersion",
  "type",
  "unavailableRecordCount",
]);
const BASELINE_KEYS = Object.freeze(["kind", "recordSetHash", "releaseDigest"]);
const STATE_KEYS = Object.freeze([
  "appSnapshotCommit",
  "baselineRecordValueHash",
  "dependencies",
  "effectiveFrom",
  "effectiveThrough",
  "evidenceBindingHash",
  "expiresAt",
  "nativeBindingHash",
  "nativeBridgeHash",
  "observedAt",
  "parentReceiptRowHash",
  "parentRecordId",
  "proofTargetHash",
  "receiptRowHash",
  "recordId",
  "recordValueHash",
  "releaseId",
  "status",
  "surfaceId",
  "unavailableReasonCodes",
]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const required = [...expected].sort();
  return actual.length === required.length
    && actual.every((key, index) => key === required[index]);
}

function canonicalIso(value) {
  if (typeof value !== "string") return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function canonicalRecords(records) {
  return [...records]
    .map((row) => ({
      surfaceId: String(row?.surfaceId || ""),
      recordId: String(row?.recordId || ""),
      recordValueHash: String(row?.recordValueHash || ""),
    }))
    .sort((left, right) => left.surfaceId.localeCompare(right.surfaceId)
      || left.recordId.localeCompare(right.recordId));
}

function recordKey(row) {
  return row.surfaceId + "\u0000" + row.recordId;
}

function evidenceRowByKey(value) {
  if (value instanceof Map) return value;
  if (!Array.isArray(value)) return new Map();
  return new Map(value.map((row) => [recordKey(row), row]));
}

function decodeBase64Bytes(value) {
  try {
    const encoded = String(value || "");
    const binary = globalThis.atob(encoded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    let canonical = "";
    for (let offset = 0; offset < bytes.length;) {
      canonical += String.fromCharCode(...bytes.subarray(offset, offset += 0x8000));
    }
    return globalThis.btoa(canonical) === encoded ? bytes : null;
  } catch {
    return null;
  }
}

function nativeProofFromReceipt(receipt) {
  const bridge = receipt?.nativeRecordProofBridge;
  if (!isPlainObject(bridge) || bridge.schemaVersion !== 4) {
    return { bridgeHash: null, bindings: new Map() };
  }
  const { bundleCanonicalHash, ...base } = bridge;
  if (!HASH_PATTERN.test(bundleCanonicalHash || "")
    || hashCatalogValueSync(base) !== bundleCanonicalHash) {
    return { bridgeHash: null, bindings: new Map() };
  }
  if (!HASH_PATTERN.test(bridge.watchManifestCanonicalHash || "")
    || !HASH_PATTERN.test(bridge.bindingSetHash || "")
    || !Number.isSafeInteger(bridge.bindingCount)
    || bridge.bindingCount < 0
    || !Array.isArray(bridge.artifacts)
    || bridge.artifacts.length < 6) {
    return { bridgeHash: null, bindings: new Map() };
  }
  const names = bridge.artifacts.map((entry) => entry?.name);
  if (new Set(names).size !== names.length
    || JSON.stringify(names) !== JSON.stringify([...names].sort())) {
    return { bridgeHash: null, bindings: new Map() };
  }
  const metadata = [];
  let bindingBytes = null;
  for (const artifact of bridge.artifacts) {
    const bytes = decodeBase64Bytes(artifact?.bytesBase64);
    if (!isPlainObject(artifact)
      || typeof artifact.name !== "string"
      || typeof artifact.kind !== "string"
      || artifact.encoding !== "base64"
      || !Number.isSafeInteger(artifact.byteLength)
      || artifact.byteLength < 1
      || !HASH_PATTERN.test(artifact.bytesHash || "")
      || !bytes
      || bytes.length !== artifact.byteLength
      || hashCatalogBytesSync(bytes) !== artifact.bytesHash) {
      return { bridgeHash: null, bindings: new Map() };
    }
    metadata.push({ name: artifact.name, kind: artifact.kind,
      bytesHash: artifact.bytesHash, byteLength: artifact.byteLength });
    if (artifact.name === "receipt-bindings.json" && artifact.kind === "RECORD_BINDINGS") {
      bindingBytes = bytes;
    }
  }
  const manifest = bridge.watchManifest;
  if (!bindingBytes || !isPlainObject(manifest)
    || manifest.schemaVersion !== 1
    || manifest.type !== "catalog-record-watch-manifest"
    || manifest.generatedAt !== bridge.generatedAt
    || manifest.recordContractHash !== bridge.recordContractHash
    || JSON.stringify(manifest.artifacts) !== JSON.stringify(metadata)
    || manifest.artifactSetHash !== hashCatalogValueSync(metadata)) {
    return { bridgeHash: null, bindings: new Map() };
  }
  const { manifestCanonicalHash, ...manifestBase } = manifest;
  if (manifestCanonicalHash !== bridge.watchManifestCanonicalHash
    || hashCatalogValueSync(manifestBase) !== manifestCanonicalHash) {
    return { bridgeHash: null, bindings: new Map() };
  }
  let bindings;
  try {
    bindings = JSON.parse(new globalThis.TextDecoder("utf-8", { fatal: true }).decode(bindingBytes));
  } catch {
    return { bridgeHash: null, bindings: new Map() };
  }
  if (!Array.isArray(bindings)
    || bridge.bindingCount !== bindings.length
    || bridge.bindingSetHash !== hashCatalogValueSync(bindings)) {
    return { bridgeHash: null, bindings: new Map() };
  }
  return {
    bridgeHash: bundleCanonicalHash,
    bindings: new Map((Array.isArray(bindings) ? bindings : []).map((binding) => [
      recordKey(binding),
      binding,
    ])),
  };
}

export function hashAvailabilityRecordSet(records) {
  return hashCatalogValueSync(canonicalRecords(records).map((row) => [
    row.surfaceId,
    row.recordId,
    row.recordValueHash,
  ]));
}

export function hashRecordAvailabilityStates(states) {
  return hashCatalogValueSync(states);
}

function normalizeBaselineRecords(value) {
  if (!isPlainObject(value)
    || !BASELINE_KINDS.has(value.kind)
    || !HASH_PATTERN.test(String(value.releaseDigest || ""))
    || !Array.isArray(value.records)) {
    throw new TypeError("trusted rewards baseline is invalid");
  }
  const records = canonicalRecords(value.records);
  const keys = records.map(recordKey);
  if (records.length !== REWARDS_RECORD_DENOMINATOR
    || new Set(keys).size !== keys.length
    || records.filter((row) => row.surfaceId === "REWARDS_CATALOG").length
      !== REWARDS_CARD_RECORD_DENOMINATOR
    || records.filter((row) => row.surfaceId === "ROTATING_CATEGORIES").length
      !== ROTATING_RECORD_DENOMINATOR
    || records.some((row) => !row.recordId || !HASH_PATTERN.test(row.recordValueHash))) {
    throw new TypeError("trusted rewards baseline record closure is invalid");
  }
  return Object.freeze({
    kind: value.kind,
    releaseDigest: value.releaseDigest,
    recordSetHash: hashAvailabilityRecordSet(records),
    records: Object.freeze(records.map((row) => Object.freeze(row))),
  });
}

export function rewardsBaselineReleaseDigest({ kind, records }) {
  const canonical = canonicalRecords(records || []);
  return hashCatalogValueSync({
    schemaVersion: 1,
    type: "rewards-authoritative-baseline",
    kind,
    records: canonical,
  });
}

export function resolveTrustedRewardsBaseline(value) {
  const normalized = normalizeBaselineRecords(value);
  const actualDigest = rewardsBaselineReleaseDigest(normalized);
  if (actualDigest !== normalized.releaseDigest) {
    throw new TypeError("trusted rewards baseline digest mismatch");
  }
  TRUSTED_BASELINES.add(normalized);
  return normalized;
}

export function normalizeTrustedRewardsBaseline(value) {
  if (!TRUSTED_BASELINES.has(value)) {
    throw new TypeError("trusted rewards baseline capability required");
  }
  return value;
}

function validateStateIdentity(state, context) {
  const errors = [];
  if (!exactKeys(state, STATE_KEYS)) return ["record_availability_state_shape_invalid"];
  if (!TOKEN_PATTERN.test(state.releaseId || "")
    || !COMMIT_PATTERN.test(state.appSnapshotCommit || "")
    || state.releaseId !== context.releaseId
    || state.appSnapshotCommit !== context.appSnapshotCommit
    || !["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(state.surfaceId)
    || !state.recordId
    || !HASH_PATTERN.test(state.recordValueHash || "")
    || !HASH_PATTERN.test(state.proofTargetHash || "")) {
    errors.push("record_availability_state_identity_invalid");
  }
  const expected = context.expectedByKey?.get(recordKey(state));
  if (context.expectedByKey && (!expected || expected.recordValueHash !== state.recordValueHash)) {
    errors.push("record_availability_state_payload_mismatch");
  }
  if (!Array.isArray(state.dependencies)
    || new Set(state.dependencies).size !== state.dependencies.length
    || state.dependencies.some((recordId) => typeof recordId !== "string" || !recordId)) {
    errors.push("record_availability_state_dependencies_invalid");
  }
  return errors;
}

function validateEligibleState(state, generatedAt) {
  const errors = [];
  if (!HASH_PATTERN.test(state.evidenceBindingHash || "")
    || !HASH_PATTERN.test(state.nativeBindingHash || "")
    || !HASH_PATTERN.test(state.nativeBridgeHash || "")
    || state.baselineRecordValueHash !== null
    || state.unavailableReasonCodes.length !== 0
    || !canonicalIso(state.observedAt)
    || !canonicalIso(state.expiresAt)
    || !canonicalIso(generatedAt)
    || Date.parse(state.expiresAt) <= Date.parse(generatedAt)
    || Date.parse(state.expiresAt) <= Date.parse(state.observedAt)) {
    errors.push("record_availability_eligible_authority_invalid");
  }
  const intervalAbsent = state.effectiveFrom === null && state.effectiveThrough === null;
  const intervalPresent = canonicalIso(state.effectiveFrom)
    && canonicalIso(state.effectiveThrough)
    && Date.parse(state.effectiveThrough) > Date.parse(state.effectiveFrom);
  if (!intervalAbsent && !intervalPresent) {
    errors.push("record_availability_effective_interval_invalid");
  }
  if (state.surfaceId === "REWARDS_CATALOG") {
    if (!HASH_PATTERN.test(state.receiptRowHash || "")
      || state.parentRecordId !== null
      || state.parentReceiptRowHash !== null
      || state.dependencies.length !== 0) {
      errors.push("record_availability_rewards_association_invalid");
    }
  } else if (!/^rotating:.+:\d{4}-Q[1-4]$/.test(state.recordId)
    || !/^rewards-card:/.test(String(state.parentRecordId || ""))
    || !HASH_PATTERN.test(state.parentReceiptRowHash || "")
    || state.receiptRowHash !== null
    || state.dependencies.length !== 1
    || state.dependencies[0] !== state.parentRecordId) {
    errors.push("record_availability_rotating_association_invalid");
  }
  return errors;
}

function validateUnavailableState(state, baselineByKey) {
  const baseline = baselineByKey.get(recordKey(state));
  const errors = [];
  if (!baseline
    || state.baselineRecordValueHash !== baseline.recordValueHash
    || state.recordValueHash !== baseline.recordValueHash
    || state.evidenceBindingHash !== null
    || state.nativeBindingHash !== null
    || state.nativeBridgeHash !== null
    || state.receiptRowHash !== null
    || state.parentReceiptRowHash !== null
    || state.observedAt !== null
    || state.expiresAt !== null
    || state.effectiveFrom !== null
    || state.effectiveThrough !== null
    || !Array.isArray(state.unavailableReasonCodes)
    || state.unavailableReasonCodes.length === 0
    || new Set(state.unavailableReasonCodes).size !== state.unavailableReasonCodes.length
    || state.unavailableReasonCodes.some((reason) => !REASON_PATTERN.test(reason))) {
    errors.push("record_availability_unavailable_baseline_or_debt_invalid");
  }
  return errors;
}

export function validateRewardsAvailabilityProjection(projection, context = {}) {
  const errors = [];
  if (!exactKeys(projection, ROOT_KEYS)) return ["record_availability_shape_invalid"];
  if (projection.schemaVersion !== RECORD_AVAILABILITY_SCHEMA_VERSION
    || projection.type !== RECORD_AVAILABILITY_TYPE
    || projection.authorizationMode !== RECORD_AUTHORIZATION_MODES.PER_RECORD
    || !exactKeys(projection.baseline, BASELINE_KEYS)) {
    errors.push("record_availability_header_invalid");
  }
  let baseline;
  try {
    baseline = normalizeTrustedRewardsBaseline(context.trustedBaseline);
  } catch {
    errors.push("record_availability_trusted_baseline_required");
  }
  if (baseline && (projection.baseline.kind !== baseline.kind
    || projection.baseline.releaseDigest !== baseline.releaseDigest
    || projection.baseline.recordSetHash !== baseline.recordSetHash)) {
    errors.push("record_availability_baseline_mismatch");
  }
  if (!Array.isArray(projection.recordStates)) {
    errors.push("record_availability_states_invalid");
    return [...new Set(errors)].sort();
  }
  const states = projection.recordStates;
  const keys = states.map((state) => recordKey(state || {}));
  if (states.length !== REWARDS_RECORD_DENOMINATOR
    || new Set(keys).size !== keys.length
    || states.filter((state) => state?.surfaceId === "REWARDS_CATALOG").length
      !== REWARDS_CARD_RECORD_DENOMINATOR
    || states.filter((state) => state?.surfaceId === "ROTATING_CATEGORIES").length
      !== ROTATING_RECORD_DENOMINATOR) {
    errors.push("record_availability_identity_closure_invalid");
  }
  if (JSON.stringify(keys) !== JSON.stringify([...keys].sort())) {
    errors.push("record_availability_order_invalid");
  }
  const expected = context.expectedRecords
    ? [...context.expectedRecords].sort((left, right) => recordKey(left).localeCompare(recordKey(right)))
    : null;
  const expectedByKey = expected ? new Map(expected.map((row) => [recordKey(row), row])) : null;
  if (expected && (expected.length !== REWARDS_RECORD_DENOMINATOR
    || JSON.stringify(keys) !== JSON.stringify(expected.map(recordKey)))) {
    errors.push("record_availability_payload_identity_mismatch");
  }
  const baselineByKey = new Map((baseline?.records || []).map((row) => [recordKey(row), row]));
  const nativeProof = nativeProofFromReceipt(context.rewardsEvidenceReceipt);
  const nativeByKey = nativeProof.bindings;
  const evidenceByKey = evidenceRowByKey(context.evidenceRows);
  for (const state of states) {
    errors.push(...validateStateIdentity(state, {
      expectedByKey,
      releaseId: context.releaseId,
      appSnapshotCommit: context.appSnapshotCommit,
    }));
    if (!Array.isArray(state?.unavailableReasonCodes)) continue;
    if (state.status === RECORD_AVAILABILITY_STATUSES.ELIGIBLE) {
      errors.push(...validateEligibleState(state, context.generatedAt));
      const expectedRecord = expectedByKey?.get(recordKey(state));
      const receiptRow = context.rewardsEvidenceReceipt?.rows?.[expectedRecord?.cardKey];
      const nativeBinding = nativeByKey.get(recordKey(state));
      const evidenceRow = evidenceByKey.get(recordKey(state));
      if (!receiptRow
        || !evidenceRow
        || (state.surfaceId === "REWARDS_CATALOG"
          && (state.receiptRowHash !== hashCatalogValueSync(receiptRow)
            || receiptRow.recordEvidenceProvenance?.nativeBindingHash
              !== state.nativeBindingHash
            || receiptRow.recordEvidenceProvenance?.nativeProofTargetHash !== state.proofTargetHash))
        || (state.surfaceId === "ROTATING_CATEGORIES"
          && state.parentReceiptRowHash !== hashCatalogValueSync(receiptRow))
        || !nativeBinding
        || hashCatalogValueSync(nativeBinding) !== state.nativeBindingHash
        || nativeBinding.recordValueHash !== state.recordValueHash
        || nativeBinding.proofTargetHash !== state.proofTargetHash
        || nativeBinding.observedAt !== state.observedAt
        || nativeBinding.expiresAt !== state.expiresAt
        || nativeProof.bridgeHash !== state.nativeBridgeHash
        || !(acceptsNativeRewardsBridge(
          context.acceptedNativeBridgeCapability,
          state.nativeBridgeHash,
          context.appSnapshotCommit,
          context.now,
          ) || acceptsVerifiedCompilerDeliveryCapability(context.acceptedNativeBridgeCapability, context.signedEnvelope || context.envelope)
          || (isVerifiedCatalogEnvelope(context.signedEnvelope)
          && context.signedEnvelope.RECORD_CURRENTNESS?.appSnapshotCommit === context.appSnapshotCommit
          && context.signedEnvelope.RECORD_CURRENTNESS?.releaseId === context.releaseId
          && context.signedEnvelope.RECORD_CURRENTNESS?.sections?.some((section) => section.recordAvailability === projection)
          && context.signedEnvelope.REWARDS_EVIDENCE === context.rewardsEvidenceReceipt
          && context.signedEnvelope.REWARDS_EVIDENCE?.nativeRecordProofBridge?.bundleCanonicalHash === state.nativeBridgeHash))
        || hashCatalogValueSync(evidenceRow.evidence?.[0]) !== state.evidenceBindingHash
        || evidenceRow.proofTargetHash !== state.proofTargetHash
        || (state.surfaceId === "REWARDS_CATALOG"
          && receiptRow.observedAt !== state.observedAt)) {
        errors.push("record_availability_signed_association_invalid:" + state.recordId);
      }
    } else if (state.status === RECORD_AVAILABILITY_STATUSES.UNAVAILABLE) {
      errors.push(...validateUnavailableState(state, baselineByKey));
    } else {
      errors.push("record_availability_status_invalid");
    }
  }
  const eligible = states.filter((state) => state?.status === "ELIGIBLE").length;
  const unavailable = states.filter((state) => state?.status === "UNAVAILABLE").length;
  if (projection.eligibleRecordCount !== eligible
    || projection.unavailableRecordCount !== unavailable
    || eligible + unavailable !== REWARDS_RECORD_DENOMINATOR) {
    errors.push("record_availability_coverage_invalid");
  }
  if (projection.recordStatesHash !== hashRecordAvailabilityStates(states)) {
    errors.push("record_availability_states_hash_mismatch");
  }
  const byId = new Map(states.map((state) => [state.recordId, state]));
  for (const state of states.filter((candidate) => candidate?.status === "ELIGIBLE")) {
    if (state.dependencies.some((recordId) => byId.get(recordId)?.status !== "ELIGIBLE")) {
      errors.push("record_availability_dependency_unavailable:" + state.recordId);
    }
  }
  return [...new Set(errors)].sort();
}

export function canonicalAvailabilityJson(value) {
  return canonicalCatalogJson(value);
}
