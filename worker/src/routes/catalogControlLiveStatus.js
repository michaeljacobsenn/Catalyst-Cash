import {
  canonicalCatalogJson, signCatalogEnvelope, verifyCatalogEnvelopeSignature,
} from "../../../shared/catalogEnvelopeSignature.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS,
} from "../../../shared/catalogSigningKeys.js";
import { catalogRecordControlBindingFromEnv, normalizeCatalogRecordControlBinding } from "./catalogRecordControlBinding.js";
import { normalizeCatalogControlRuntimeVersion } from "./catalogControlRuntimeVersion.js";
import {
  ACTIONABLE_COUNT_KEYS, ADAPTER_STATUS_COUNT_KEYS, COUNT_KEYS, HASH_KEYS,
  HASH_PATTERN, RELEASE_KEYS, SOURCE_ELIGIBILITY_DEBT_KEYS,
  isValidAdapterResolutionCore, isValidCurrentnessCore,
} from "./catalogControlSchema.js";
const LIVE_STATUS_TYPE = "catalog-control-live-status-attestation";
const LIVE_STATUS_SCHEMA_VERSION = 2;
const LIVE_STATUS_WORKER_NAME = "catalystcash-api";
const LIVE_STATUS_MAX_AGE_MS = 5 * 60 * 1000;
const LIVE_STATUS_SERVING_MODES = Object.freeze({
  FULL_CURRENT: "FULL_CURRENT",
  BLOCK_ALL_UNVERIFIED: "BLOCK_ALL_UNVERIFIED",
});
function liveStatusKeys({ includeSignature = true } = {}) {
  const keys = [
    "schemaVersion", "type", "attestedAt", "workerName", "servingMode",
    "runtimeVersion", "publicCatalogCanonicalHash", "recordControl", "readiness",
    "livenessHealthy", "catalogReady", "releaseBindingCurrent", "contractCurrent",
    "reason", "latest", "latestLivenessAccepted", "latestFullCurrent",
    "pendingAlertCount", "staleHours", "expectedBinding",
  ];
  if (includeSignature) keys.push("signature");
  return Object.freeze(keys);
}
const RUNTIME_VERSION_KEYS = Object.freeze(["id", "tag", "timestamp"]);
const READINESS_KEYS = Object.freeze(["ready", "errors"]);
const RUN_SUMMARY_KEYS = Object.freeze([
  "attemptId", "status", "completedAt", "receivedAt", "release", "hashes",
  "adapterResolution", "counts", "currentness", "integrityValid",
]);
const EXPECTED_BINDING_SUMMARY_KEYS = Object.freeze([
  "releaseId", "appSnapshotCommit", "verifiedAt", "artifactCount", "surfaceCount",
  "componentCount", "adapterStatusCounts", "promotedManifestHashPrefix",
  "adapterResolutionHashPrefix", "releaseBindingReceiptHashPrefix",
]);
const ATTEMPT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{7,159}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const RELEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{7,127}$/;
const HASH_PREFIX_PATTERN = /^[a-f0-9]{12}$/;
const MAX_COUNTER = 10_000_000;

function isPlainRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasExactKeys(value, expectedKeys) {
  if (!isPlainRecord(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);
}

function isCanonicalIso(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function isSafeCounter(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNTER;
}

function canonicalEquals(left, right) {
  try {
    return canonicalCatalogJson(left) === canonicalCatalogJson(right);
  } catch {
    return false;
  }
}

function hasCurrentnessDebt(summary) {
  const currentness = summary.currentness;
  const debt = currentness.sourceEligibilityDebtCounts;
  return Boolean(
    currentness.reasons.length > 0
    || currentness.unresolvedSourceCount > 0
    || SOURCE_ELIGIBILITY_DEBT_KEYS.slice(1).some((key) => debt[key] > 0)
    || currentness.zeroFactRequiredSourceSurfaceCount > 0
    || currentness.zeroFactRequiredSourceSurfaceIds.length > 0
    || currentness.unresolvedSurfaceCount > 0
    || currentness.migrationRequiredCount > 0
    || currentness.overdueCount > 0
    || currentness.oldestPendingAt !== null
    || currentness.expectedSurfaceCount !== currentness.observedSurfaceCount
    || currentness.expectedComponentCount !== currentness.observedComponentCount
    || ACTIONABLE_COUNT_KEYS.some((key) => summary.counts[key] > 0)
  );
}

function isValidPublicRunSummary(summary) {
  if (
    !hasExactKeys(summary, RUN_SUMMARY_KEYS)
    || !ATTEMPT_ID_PATTERN.test(String(summary.attemptId || ""))
    || !["completed", "degraded"].includes(summary.status)
    || !isCanonicalIso(summary.completedAt)
    || !isCanonicalIso(summary.receivedAt)
    || Date.parse(summary.completedAt) > Date.parse(summary.receivedAt)
    || !hasExactKeys(summary.release, RELEASE_KEYS)
    || !COMMIT_PATTERN.test(String(summary.release.appSnapshotCommit || ""))
    || !RELEASE_ID_PATTERN.test(String(summary.release.releaseId || ""))
    || !isCanonicalIso(summary.release.verifiedAt)
    || Date.parse(summary.release.verifiedAt) > Date.parse(summary.completedAt)
    || !Number.isSafeInteger(summary.release.artifactCount)
    || summary.release.artifactCount < 8
    || !hasExactKeys(summary.hashes, HASH_KEYS)
    || HASH_KEYS.some((key) => !HASH_PATTERN.test(String(summary.hashes[key] || "")))
    || !hasExactKeys(summary.counts, COUNT_KEYS)
    || COUNT_KEYS.some((key) => !isSafeCounter(summary.counts[key]))
    || summary.counts.sourcesProcessed > summary.counts.sourcesTotal
    || !isValidAdapterResolutionCore(summary.adapterResolution)
    || !isValidCurrentnessCore(summary.currentness, {
      sourcesTotal: summary.counts.sourcesTotal,
      pendingEvents: summary.counts.pendingEvents,
      adapterResolution: summary.adapterResolution,
    })
    || summary.currentness.observedSurfaceCount !== summary.counts.surfacesDiscovered
    || summary.currentness.observedComponentCount !== summary.counts.componentsDiscovered
    || summary.currentness.expectedSurfaceCount !== summary.adapterResolution.surfaceCount
    || summary.currentness.fullyCurrent === hasCurrentnessDebt(summary)
    || (summary.status === "completed") !== summary.currentness.fullyCurrent
    || (summary.status === "completed" && !summary.adapterResolution.current)
    || summary.integrityValid !== true
  ) {
    return false;
  }
  return true;
}

function isFullCurrentRun(summary) {
  return Boolean(
    isValidPublicRunSummary(summary)
    && summary.status === "completed"
    && summary.counts.sourcesTotal > 0
    && summary.counts.sourcesProcessed === summary.counts.sourcesTotal
    && summary.adapterResolution.current === true
    && summary.adapterResolution.status === "FULL_PASS"
    && summary.adapterResolution.statusCounts.FULL_PASS
      === summary.adapterResolution.surfaceCount
    && summary.adapterResolution.currentnessBlockerCount === 0
    && summary.currentness.fullyCurrent === true
    && summary.currentness.reasons.length === 0
  );
}

function isBlockAllUnverifiedRun(summary) {
  return Boolean(
    isValidPublicRunSummary(summary)
    && summary.status === "degraded"
    && summary.counts.sourcesTotal > 0
    && summary.counts.sourcesProcessed === summary.counts.sourcesTotal
    && summary.adapterResolution.current === false
    && summary.adapterResolution.status === "BLOCKED"
    && summary.adapterResolution.statusCounts.BLOCKED > 0
    && summary.adapterResolution.statusCounts.MIGRATION_REQUIRED === 0
    && summary.adapterResolution.currentnessBlockerCount > 0
    && summary.currentness.fullyCurrent === false
    && summary.currentness.reasons.includes("ADAPTER_RESOLUTION_UNRESOLVED")
    && summary.currentness.reasons.includes("SURFACE_CHECKS_UNRESOLVED")
  );
}

function isValidExpectedBindingSummary(expectedBinding, latest) {
  if (
    !hasExactKeys(expectedBinding, EXPECTED_BINDING_SUMMARY_KEYS)
    || !RELEASE_ID_PATTERN.test(String(expectedBinding.releaseId || ""))
    || !COMMIT_PATTERN.test(String(expectedBinding.appSnapshotCommit || ""))
    || !isCanonicalIso(expectedBinding.verifiedAt)
    || !Number.isSafeInteger(expectedBinding.artifactCount)
    || expectedBinding.artifactCount < 8
    || !isSafeCounter(expectedBinding.surfaceCount)
    || expectedBinding.surfaceCount < 1
    || !isSafeCounter(expectedBinding.componentCount)
    || expectedBinding.componentCount < 1
    || !hasExactKeys(expectedBinding.adapterStatusCounts, ADAPTER_STATUS_COUNT_KEYS)
    || ADAPTER_STATUS_COUNT_KEYS.some(
      (key) => !isSafeCounter(expectedBinding.adapterStatusCounts[key]),
    )
    || !HASH_PREFIX_PATTERN.test(expectedBinding.promotedManifestHashPrefix || "")
    || !HASH_PREFIX_PATTERN.test(expectedBinding.adapterResolutionHashPrefix || "")
    || !HASH_PREFIX_PATTERN.test(expectedBinding.releaseBindingReceiptHashPrefix || "")
  ) {
    return false;
  }
  return Boolean(
    expectedBinding.releaseId === latest.release.releaseId
    && expectedBinding.appSnapshotCommit === latest.release.appSnapshotCommit
    && expectedBinding.verifiedAt === latest.release.verifiedAt
    && expectedBinding.artifactCount === latest.release.artifactCount
    && expectedBinding.surfaceCount === latest.adapterResolution.surfaceCount
    && expectedBinding.componentCount === latest.currentness.expectedComponentCount
    && canonicalEquals(
      expectedBinding.adapterStatusCounts,
      latest.adapterResolution.statusCounts,
    )
    && expectedBinding.promotedManifestHashPrefix
      === latest.hashes.promotedManifestBytesHash.slice(0, 12)
    && expectedBinding.adapterResolutionHashPrefix
      === latest.hashes.adapterResolutionCanonicalHash.slice(0, 12)
    && expectedBinding.releaseBindingReceiptHashPrefix
      === latest.hashes.releaseBindingReceiptCanonicalHash.slice(0, 12)
  );
}

function isValidLiveStatusAttestationPayload(
  attestation,
  {
    httpStatus,
    includeSignature,
    now,
  },
) {
  if (
    !(now instanceof Date)
    || !Number.isFinite(now.getTime())
    || ![200, 503].includes(httpStatus)
    || !hasExactKeys(attestation, liveStatusKeys({ includeSignature }))
    || attestation.schemaVersion !== LIVE_STATUS_SCHEMA_VERSION
    || attestation.type !== LIVE_STATUS_TYPE
    || attestation.workerName !== LIVE_STATUS_WORKER_NAME
    || !Object.values(LIVE_STATUS_SERVING_MODES).includes(attestation.servingMode)
    || !isCanonicalIso(attestation.attestedAt)
  ) {
    return false;
  }
  const attestedAtMs = Date.parse(attestation.attestedAt);
  const runtimeVersion = normalizeCatalogControlRuntimeVersion(
    attestation.runtimeVersion,
  );
  const recordControl = normalizeCatalogRecordControlBinding(
    attestation.recordControl,
  );
  const latest = attestation.latest;
  const latestFullCurrent = attestation.latestFullCurrent;
  if (
    attestedAtMs > now.getTime() + 30_000
    || now.getTime() - attestedAtMs > LIVE_STATUS_MAX_AGE_MS
    || !hasExactKeys(attestation.runtimeVersion, RUNTIME_VERSION_KEYS)
    || !runtimeVersion
    || !canonicalEquals(runtimeVersion, attestation.runtimeVersion)
    || !HASH_PATTERN.test(attestation.publicCatalogCanonicalHash || "")
    || !recordControl
    || !canonicalEquals(recordControl, attestation.recordControl)
    || !hasExactKeys(attestation.readiness, READINESS_KEYS)
    || attestation.readiness.ready !== true
    || !Array.isArray(attestation.readiness.errors)
    || attestation.readiness.errors.length !== 0
    || attestation.livenessHealthy !== true
    || attestation.releaseBindingCurrent !== true
    || attestation.contractCurrent !== true
    || !Number.isSafeInteger(attestation.pendingAlertCount)
    || attestation.pendingAlertCount !== 0
    || !Number.isFinite(attestation.staleHours)
    || attestation.staleHours < 1
    || attestation.staleHours > 168
    || !isValidPublicRunSummary(latest)
    || !canonicalEquals(latest, attestation.latestLivenessAccepted)
    || !isValidExpectedBindingSummary(attestation.expectedBinding, latest)
    || Date.parse(latest.completedAt) > attestedAtMs + 30_000
    || attestedAtMs - Date.parse(latest.completedAt)
      > attestation.staleHours * 60 * 60 * 1000
    || Date.parse(latest.receivedAt) > attestedAtMs + 30_000
    || (
      latestFullCurrent !== null
      && (
        !isFullCurrentRun(latestFullCurrent)
        || Date.parse(latestFullCurrent.completedAt) > Date.parse(latest.completedAt)
      )
    )
  ) {
    return false;
  }

  const derivedMode = isFullCurrentRun(latest)
    ? LIVE_STATUS_SERVING_MODES.FULL_CURRENT
    : isBlockAllUnverifiedRun(latest)
      ? LIVE_STATUS_SERVING_MODES.BLOCK_ALL_UNVERIFIED
      : null;
  if (
    attestation.servingMode !== derivedMode
    || (
      derivedMode === LIVE_STATUS_SERVING_MODES.FULL_CURRENT
      && (
        httpStatus !== 200
        || attestation.catalogReady !== true
        || attestation.reason !== null
        || !canonicalEquals(latestFullCurrent, latest)
      )
    )
    || (
      derivedMode === LIVE_STATUS_SERVING_MODES.BLOCK_ALL_UNVERIFIED
      && (
        httpStatus !== 503
        || attestation.catalogReady !== false
        || attestation.reason !== "catalog_action_required"
        || (
          latestFullCurrent !== null
          && Date.parse(latestFullCurrent.completedAt) >= Date.parse(latest.completedAt)
        )
      )
    )
  ) {
    return false;
  }
  return true;
}

export async function verifyCatalogControlLiveStatusAttestation(
  attestation,
  {
    httpStatus,
    now = new Date(),
    pinnedCatalogPublicKeys = PINNED_CATALOG_PUBLIC_KEYS,
    subtle,
  } = {},
) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return { valid: false, reason: "attestation_reference_time_invalid" };
  }
  if (!isValidLiveStatusAttestationPayload(attestation, {
    httpStatus,
    includeSignature: true,
    now,
  })) {
    return { valid: false, reason: "attestation_schema_invalid" };
  }
  const signature = await verifyCatalogEnvelopeSignature(attestation, {
    pinnedKeys: pinnedCatalogPublicKeys,
    subtle,
  });
  return signature.valid === true
    ? {
      valid: true,
      reason: null,
      algorithm: signature.algorithm,
      keyId: signature.keyId,
      servingMode: attestation.servingMode,
    }
    : { valid: false, reason: signature.reason };
}

export async function signCatalogControlLiveStatusAttestation(
  unsignedAttestation,
  env,
  options = {},
) {
  const keyId = String(env?.CATALOG_SIGNING_KEY_ID || "").trim();
  const privateKeyPkcs8 = String(
    env?.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || "",
  ).trim();
  if (keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID || !privateKeyPkcs8) {
    throw new Error("catalog_control_status_signing_unavailable");
  }
  if (!isValidLiveStatusAttestationPayload(unsignedAttestation, {
    httpStatus: options.httpStatus,
    includeSignature: false,
    now: options.now,
  })) {
    throw new Error("catalog_control_status_attestation_invalid");
  }
  const signed = await signCatalogEnvelope(unsignedAttestation, {
    keyId,
    privateKeyPkcs8,
    subtle: options.subtle,
  });
  const verification = await verifyCatalogControlLiveStatusAttestation(
    signed,
    {
      httpStatus: options.httpStatus,
      now: options.now,
      pinnedCatalogPublicKeys:
        options.pinnedCatalogPublicKeys || PINNED_CATALOG_PUBLIC_KEYS,
      subtle: options.subtle,
    },
  );
  if (verification.valid !== true) {
    throw new Error(
      "catalog_control_status_signature_unverifiable:" + verification.reason,
    );
  }
  return signed;
}

export function buildCatalogControlLiveStatusResponse(
  readiness,
  evaluation,
  staleHours,
  expectedBinding,
  env,
  now,
) {
  const runtimeVersion = normalizeCatalogControlRuntimeVersion(env?.CF_VERSION_METADATA);
  const publicCatalogCanonicalHash = String(
    env?.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH || "",
  ).trim();
  const recordControl = normalizeCatalogRecordControlBinding(
    catalogRecordControlBindingFromEnv(env),
  );
  const noAlertBacklog = Number(evaluation.pendingAlertCount || 0) === 0;
  const reason = !noAlertBacklog && evaluation.catalogReady
    ? "alert_delivery_pending"
    : evaluation.reason;
  const expectedBindingSummary = {
    releaseId: expectedBinding.releaseId || null,
    appSnapshotCommit: expectedBinding.appSnapshotCommit || null,
    verifiedAt: expectedBinding.verifiedAt || null,
    artifactCount: expectedBinding.artifactCount || null,
    surfaceCount: expectedBinding.surfaceCount || null,
    componentCount: expectedBinding.componentCount || null,
    adapterStatusCounts: expectedBinding.adapterStatusCounts,
    promotedManifestHashPrefix: expectedBinding.promotedManifestBytesHash.slice(0, 12),
    adapterResolutionHashPrefix: expectedBinding.adapterResolutionCanonicalHash.slice(0, 12),
    releaseBindingReceiptHashPrefix:
      expectedBinding.releaseBindingReceiptCanonicalHash.slice(0, 12),
  };
  const status = evaluation.catalogReady ? 200 : 503;
  const servingMode = evaluation.catalogReady
    ? LIVE_STATUS_SERVING_MODES.FULL_CURRENT
    : LIVE_STATUS_SERVING_MODES.BLOCK_ALL_UNVERIFIED;
  const candidate = {
    schemaVersion: LIVE_STATUS_SCHEMA_VERSION,
    type: LIVE_STATUS_TYPE,
    attestedAt: now.toISOString(),
    workerName: LIVE_STATUS_WORKER_NAME,
    servingMode,
    runtimeVersion,
    publicCatalogCanonicalHash,
    recordControl,
    readiness,
    livenessHealthy: evaluation.livenessHealthy,
    catalogReady: evaluation.catalogReady,
    releaseBindingCurrent: evaluation.releaseBindingCurrent,
    contractCurrent: evaluation.releaseBindingCurrent,
    reason,
    latest: evaluation.latest,
    latestLivenessAccepted: evaluation.latestLivenessAccepted,
    latestFullCurrent: evaluation.latestFullCurrent,
    pendingAlertCount: evaluation.pendingAlertCount,
    staleHours,
    expectedBinding: expectedBindingSummary,
  };
  if (isValidLiveStatusAttestationPayload(candidate, {
    httpStatus: status,
    includeSignature: false,
    now,
  })) {
    return { payload: candidate, status, signable: true };
  }
  return {
    payload: {
      ok: false,
      runtimeVersion,
      publicCatalogCanonicalHash: readiness.ready
        ? publicCatalogCanonicalHash
        : null,
      recordControl: readiness.ready ? recordControl : null,
      readiness,
      livenessHealthy: evaluation.livenessHealthy,
      catalogReady: evaluation.catalogReady,
      releaseBindingCurrent: evaluation.releaseBindingCurrent,
      contractCurrent: evaluation.releaseBindingCurrent,
      reason,
      latest: evaluation.latest,
      latestLivenessAccepted: evaluation.latestLivenessAccepted,
      latestFullCurrent: evaluation.latestFullCurrent,
      pendingAlertCount: evaluation.pendingAlertCount,
      staleHours,
      expectedBinding: expectedBindingSummary,
    },
    status: 503,
    signable: false,
  };
}
