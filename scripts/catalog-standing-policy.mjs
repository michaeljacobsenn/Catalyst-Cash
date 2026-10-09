import { verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";
import { exactKeys, isCanonicalIso, isHash, isNonBlank, isPlainObject,
  sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const STANDING_POLICY_ID = "owner-adopted-maintenance-v1";
const CAPABILITIES = new WeakMap();
const MANDATE_KEYS = ["schemaVersion", "type", "version", "status", "policyId",
  "baselines", "sourceAuthorityHash", "parserSetHash", "destinations",
  "limits", "rollbackPolicyHash", "permittedTransformations"];
const BASELINE_KEYS = ["surfaceId", "maintenanceClass", "maintainedValueHash",
  "gateContractHash", "artifactHash"];
const LIMIT_KEYS = ["requestsPerRun", "requestsPerDay", "requestsPerMonth",
  "concurrency", "hostIntervalMs", "requestTimeoutMs", "sourceDeadlineMs",
  "retries", "paidExecutionCents"];
const STATE_KEYS = ["schemaVersion", "type", "mandateHash", "mandateVersion",
  "revision", "ownerId", "adoptedAt", "validUntil", "revoked", "signature"];

function fail(reason) { throw new TypeError("standing policy: " + reason); }
function objectWithKeys(value, keys) {
  return isPlainObject(value) && exactKeys(value, keys);
}
function immutable(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(immutable);
    Object.freeze(value);
  }
  return value;
}

/** Candidate bytes never constitute adoption and contain no owner event. */
export function validateStandingMandate(candidate) {
  if (!objectWithKeys(candidate, MANDATE_KEYS)
    || candidate.schemaVersion !== 1
    || candidate.type !== "catalog-standing-maintenance-mandate"
    || candidate.policyId !== STANDING_POLICY_ID
    || candidate.status !== "INACTIVE"
    || !Number.isSafeInteger(candidate.version) || candidate.version < 1) fail("MANDATE_SCHEMA");
  for (const key of ["sourceAuthorityHash", "parserSetHash", "rollbackPolicyHash"]) {
    if (!isHash(candidate[key])) fail("MANDATE_BINDING:" + key);
  }
  if (!Array.isArray(candidate.baselines) || candidate.baselines.length === 0) fail("BASELINES");
  const seen = new Set();
  for (const baseline of candidate.baselines) {
    if (!objectWithKeys(baseline, BASELINE_KEYS)
      || !isNonBlank(baseline.surfaceId, 128)
      || !["EDITORIAL_OR_BUSINESS", "DETERMINISTIC_POLICY", "ASSET"].includes(baseline.maintenanceClass)
      || !isHash(baseline.maintainedValueHash) || !isHash(baseline.gateContractHash)
      || !isHash(baseline.artifactHash) || seen.has(baseline.surfaceId)) fail("BASELINE_BINDING");
    seen.add(baseline.surfaceId);
  }
  if (!Array.isArray(candidate.destinations)
    || new Set(candidate.destinations).size !== candidate.destinations.length
    || candidate.destinations.some((value) => !isNonBlank(value, 256))) fail("DESTINATIONS");
  if (JSON.stringify(candidate.permittedTransformations)
    !== JSON.stringify(["UNCHANGED_BASELINE_EVALUATION"])) fail("TRANSFORMATIONS");
  const limits = candidate.limits;
  if (!objectWithKeys(limits, LIMIT_KEYS)
    || Object.values(limits).some((value) => !Number.isSafeInteger(value) || value < 0)
    || limits.requestsPerRun < 1 || limits.requestsPerRun > 40
    || limits.requestsPerDay < limits.requestsPerRun
    || limits.requestsPerMonth < limits.requestsPerDay
    || limits.concurrency < 1 || limits.concurrency > 2
    || limits.hostIntervalMs < 2000
    || limits.requestTimeoutMs < 1 || limits.requestTimeoutMs > 15000
    || limits.sourceDeadlineMs < limits.requestTimeoutMs || limits.sourceDeadlineMs > 45000
    || limits.retries > 3 || limits.paidExecutionCents !== 0) fail("LIMITS");
  return sha256Canonical(candidate);
}

/**
 * Verify with the existing catalog release signature primitive. Both pinnedKeys
 * and expectedAuthorityHash must come from protected release configuration,
 * never from an acquisition result or the candidate. A current authority hash
 * binds revocation/version state; a valid older signature cannot override it.
 * No default trust roots or operational adoption are installed by this module.
 */
export async function resolveStandingMandate({
  candidate, authority, pinnedKeys = {}, expectedAuthorityHash, now,
} = {}) {
  const mandate = JSON.parse(JSON.stringify(candidate));
  const state = JSON.parse(JSON.stringify(authority));
  const mandateHash = validateStandingMandate(mandate);
  if (!isCanonicalIso(now) || !isHash(expectedAuthorityHash)
    || !objectWithKeys(state, STATE_KEYS)
    || state.schemaVersion !== 1 || state.type !== "catalog-owner-policy-adoption"
    || state.mandateHash !== mandateHash || state.mandateVersion !== mandate.version
    || !Number.isSafeInteger(state.revision) || state.revision < 1
    || !isNonBlank(state.ownerId, 128) || state.revoked !== false
    || !isCanonicalIso(state.adoptedAt) || !isCanonicalIso(state.validUntil)
    || Date.parse(state.adoptedAt) > Date.parse(now)
    || Date.parse(state.validUntil) <= Date.parse(now)
    || sha256Canonical(state) !== expectedAuthorityHash) fail("AUTHORITY_BINDING");
  const verified = await verifyCatalogEnvelopeSignature(state, { pinnedKeys });
  if (!verified.valid) fail("AUTHORITY_SIGNATURE:" + verified.reason);
  const capability = Object.freeze({ mandateHash, authorityHash: expectedAuthorityHash,
    version: mandate.version, revision: state.revision, adoptedAt: state.adoptedAt,
    validUntil: state.validUntil });
  CAPABILITIES.set(capability, immutable({ mandate, state }));
  return capability;
}

/** Recheck current protected authority at every use, including after revocation. */
export function requireStandingBaseline({
  capability, expectedAuthorityHash, surfaceId, maintenanceClass,
  maintainedValueHash, gateContractHash, artifactHash, now,
} = {}) {
  const stored = CAPABILITIES.get(capability);
  if (!stored || !isCanonicalIso(now)
    || expectedAuthorityHash !== capability.authorityHash
    || Date.parse(now) < Date.parse(capability.adoptedAt)
    || Date.parse(now) >= Date.parse(capability.validUntil)) fail("AUTHORITY_NOT_CURRENT");
  const baseline = stored.mandate.baselines.find((row) => row.surfaceId === surfaceId);
  if (!baseline || baseline.maintenanceClass !== maintenanceClass
    || baseline.maintainedValueHash !== maintainedValueHash
    || baseline.gateContractHash !== gateContractHash
    || baseline.artifactHash !== artifactHash) fail("BASELINE_CHANGED_OR_ABSENT");
  return baseline;
}
