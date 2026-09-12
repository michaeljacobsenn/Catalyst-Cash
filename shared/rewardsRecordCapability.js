import { isVerifiedCatalogEnvelope } from "./catalogEnvelopeSignature.js";
import {
  RECORD_AUTHORIZATION_MODES,
  validateRewardsAvailabilityProjection,
} from "./recordAvailability.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";
import { validateRecordCurrentnessPayload } from "./recordCurrentness.js";
import { deriveRewardsAvailabilityRecords } from "./rewardsRecordIdentity.js";

const issuedCapabilities = new WeakMap();
const CAPABILITY_TYPE = "rewards-record-capability-v1";

function evidenceRowsHash(generatedAt, rows) {
  return hashCatalogValueSync({
    schemaVersion: 1,
    type: "catalog-record-evidence-state",
    generatedAt,
    rows,
  });
}

function immutableState(state) {
  return Object.freeze({
    ...state,
    dependencies: Object.freeze([...state.dependencies]),
    unavailableReasonCodes: Object.freeze([...state.unavailableReasonCodes]),
  });
}

export function createRewardsRecordCapability({
  envelope,
  trustedBaseline,
  expectedRecords,
  rewardsEvidenceReceipt,
  evidenceRows,
  acceptedNativeBridgeCapability,
  now,
} = {}) {
  if (!isVerifiedCatalogEnvelope(envelope)) {
    throw new TypeError("verified catalog envelope required");
  }
  const currentness = envelope.RECORD_CURRENTNESS;
  evidenceRows ||= envelope.REWARDS_EVIDENCE?.recordEvidenceState?.rows;
  const canonicalExpectedRecords = deriveRewardsAvailabilityRecords(envelope.REWARDS_CATALOG);
  if (expectedRecords
    && JSON.stringify(expectedRecords) !== JSON.stringify(canonicalExpectedRecords)) {
    throw new TypeError("caller expected records do not match signed rewards payload");
  }
  if (!envelope.REWARDS_EVIDENCE
    || !Array.isArray(evidenceRows)
    || evidenceRowsHash(currentness?.generatedAt, evidenceRows) !== currentness?.evidenceRowsHash
    || (rewardsEvidenceReceipt
      && hashCatalogValueSync(rewardsEvidenceReceipt)
        !== hashCatalogValueSync(envelope.REWARDS_EVIDENCE))) {
    throw new TypeError("signed rewards evidence binding required");
  }
  const boundRewardsEvidenceReceipt = envelope.REWARDS_EVIDENCE;
  const currentnessErrors = validateRecordCurrentnessPayload(currentness, {
    now,
    signedEnvelope: envelope,
    trustedRewardsBaseline: trustedBaseline,
    expectedRewardsRecords: canonicalExpectedRecords,
    rewardsEvidenceReceipt: boundRewardsEvidenceReceipt,
    evidenceRows,
    acceptedNativeBridgeCapability,
  });
  if (currentnessErrors.length > 0) {
    throw new TypeError("record currentness invalid: " + currentnessErrors.join("; "));
  }
  const section = currentness?.sections?.find((candidate) =>
    candidate?.payloadKey === "REWARDS_CATALOG");
  if (currentness?.schemaVersion !== 2
    || section?.authorizationMode !== RECORD_AUTHORIZATION_MODES.PER_RECORD
    || !section.recordAvailability) {
    throw new TypeError("PER_RECORD rewards authorization is not present");
  }
  if (!envelope.REWARDS_CATALOG
    || section.payloadValueHash !== hashCatalogValueSync(envelope.REWARDS_CATALOG)) {
    throw new TypeError("PER_RECORD rewards payload binding is invalid");
  }
  const errors = validateRewardsAvailabilityProjection(section.recordAvailability, {
    trustedBaseline,
    signedEnvelope: envelope,
    expectedRecords: canonicalExpectedRecords,
    rewardsEvidenceReceipt: boundRewardsEvidenceReceipt,
    evidenceRows,
    releaseId: currentness.releaseId,
    appSnapshotCommit: currentness.appSnapshotCommit,
    generatedAt: currentness.generatedAt,
    now,
    acceptedNativeBridgeCapability,
  });
  if (errors.length > 0) throw new TypeError("record capability invalid: " + errors.join("; "));
  const states = new Map(section.recordAvailability.recordStates.map((state) => [
    state.recordId,
    immutableState(state),
  ]));
  function accessTime(at) {
    const requested = at instanceof Date ? at.getTime() : Date.parse(String(at));
    return Math.max(Date.now(), requested);
  }
  function stateIsCurrent(state, at) {
    const requestedAt = accessTime(at);
    if (!state || state.status !== "ELIGIBLE"
      || !Number.isFinite(requestedAt)
      || !isVerifiedCatalogEnvelope(envelope)
      || !isRewardsRecordCapabilityCurrent(capability, new Date(requestedAt))
      || Date.parse(state.expiresAt) <= requestedAt) {
      return false;
    }
    return state.dependencies.every((recordId) => {
      const dependency = states.get(recordId);
      return dependency?.status === "ELIGIBLE"
        && Date.parse(dependency.expiresAt) > requestedAt;
    });
  }
  const capability = {
    type: CAPABILITY_TYPE,
    authorizationMode: RECORD_AUTHORIZATION_MODES.PER_RECORD,
    releaseId: currentness.releaseId,
    appSnapshotCommit: currentness.appSnapshotCommit,
    expiresAt: currentness.expiresAt,
    sectionPayloadValueHash: section.payloadValueHash,
    recordStatesHash: section.recordAvailability.recordStatesHash,
    eligibleRecordCount: section.recordAvailability.eligibleRecordCount,
    unavailableRecordCount: section.recordAvailability.unavailableRecordCount,
    getRecord(recordId, at = new Date()) {
      const state = states.get(String(recordId));
      return stateIsCurrent(state, at) ? state : null;
    },
    getState(recordId, at = new Date()) {
      const state = states.get(String(recordId));
      if (state?.status === "ELIGIBLE" && !stateIsCurrent(state, at)) return null;
      return state || null;
    },
  };
  issuedCapabilities.set(capability, { envelope, revoked: false });
  return Object.freeze(capability);
}

export function isRewardsRecordCapability(capability) {
  return issuedCapabilities.has(capability);
}

export function isRewardsRecordCapabilityCurrent(capability, now = new Date()) {
  if (!isRewardsRecordCapability(capability)) return false;
  const authority = issuedCapabilities.get(capability);
  if (authority.revoked || !isVerifiedCatalogEnvelope(authority.envelope)) return false;
  const at = Math.max(Date.now(), now instanceof Date ? now.getTime() : Date.parse(String(now)));
  const expires = Date.parse(capability.expiresAt);
  return Number.isFinite(at) && Number.isFinite(expires) && expires > at;
}

export function revokeRewardsRecordCapability(capability) {
  const authority = issuedCapabilities.get(capability);
  if (authority) authority.revoked = true;
}
