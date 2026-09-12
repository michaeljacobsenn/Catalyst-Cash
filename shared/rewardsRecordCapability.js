import { isVerifiedCatalogEnvelope } from "./catalogEnvelopeSignature.js";
import {
  RECORD_AUTHORIZATION_MODES,
  validateRewardsAvailabilityProjection,
} from "./recordAvailability.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";
import { validateRecordCurrentnessPayload } from "./recordCurrentness.js";

const CAPABILITY_TYPE = "rewards-record-capability-v1";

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
  now,
} = {}) {
  if (!isVerifiedCatalogEnvelope(envelope)) {
    throw new TypeError("verified catalog envelope required");
  }
  const currentness = envelope.RECORD_CURRENTNESS;
  const currentnessErrors = validateRecordCurrentnessPayload(currentness, {
    now,
    trustedRewardsBaseline: trustedBaseline,
    expectedRewardsRecords: expectedRecords,
    rewardsEvidenceReceipt,
    evidenceRows,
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
    expectedRecords,
    rewardsEvidenceReceipt,
    releaseId: currentness.releaseId,
    appSnapshotCommit: currentness.appSnapshotCommit,
    now,
  });
  if (errors.length > 0) throw new TypeError("record capability invalid: " + errors.join("; "));
  const states = new Map(section.recordAvailability.recordStates.map((state) => [
    state.recordId,
    immutableState(state),
  ]));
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
    getRecord(recordId, at = now) {
      const state = states.get(String(recordId));
      if (!state || state.status !== "ELIGIBLE"
        || !isRewardsRecordCapabilityCurrent(capability, at)
        || Date.parse(state.expiresAt) <= (at instanceof Date ? at.getTime() : Date.parse(String(at)))) {
        return null;
      }
      return state;
    },
    getState(recordId, at = now) {
      const state = states.get(String(recordId));
      if (state?.status === "ELIGIBLE"
        && (!isRewardsRecordCapabilityCurrent(capability, at)
          || Date.parse(state.expiresAt) <= (at instanceof Date ? at.getTime() : Date.parse(String(at))))) {
        return null;
      }
      return state || null;
    },
  };
  return Object.freeze(capability);
}

export function isRewardsRecordCapability(capability) {
  return Boolean(capability)
    && capability.type === CAPABILITY_TYPE
    && capability.authorizationMode === RECORD_AUTHORIZATION_MODES.PER_RECORD
    && typeof capability.getRecord === "function"
    && typeof capability.getState === "function";
}

export function isRewardsRecordCapabilityCurrent(capability, now = new Date()) {
  if (!isRewardsRecordCapability(capability)) return false;
  const at = now instanceof Date ? now.getTime() : Date.parse(String(now));
  const expires = Date.parse(capability.expiresAt);
  return Number.isFinite(at) && Number.isFinite(expires) && expires > at;
}
