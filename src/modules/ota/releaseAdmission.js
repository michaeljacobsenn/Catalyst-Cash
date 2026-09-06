// Whether a signed catalog envelope is allowed to be applied at all.
//
// Extracted from ota.js so the acceptance path reads as one question with one
// answer, and so the module that grew when the rollback floor was added shrinks
// rather than swells.
//
// Ordering matters here in a way it did not before. The admission checks run
// *before* any decision state is revoked: a refused rollback must leave the
// client's existing, newer, still-valid state exactly as it was. Revoking first
// and refusing second tore down live monetary authorization on the strength of
// an envelope that was then thrown away.

import {
  clearCachedCatalogOverrideIfOlderThanBuiltIn,
  isRemoteCatalogOlderThanBuiltIn,
} from "./rewardsCatalogPackage.js";
import { evaluateCandidateAgainstFloor, recordAcceptedRelease } from "./acceptedReleaseFloor.js";
import { log } from "../logger.js";

export const ADMISSION = Object.freeze({
  ADMITTED: "ADMITTED",
  NOT_VERIFIED: "NOT_VERIFIED",
  INVALID: "INVALID",
  OLDER_THAN_BUILT_IN: "OLDER_THAN_BUILT_IN",
  REFUSED_BY_FLOOR: "REFUSED_BY_FLOOR",
});

/**
 * Decide admission without changing any live state.
 *
 * `discardStoredEnvelope` is returned rather than performed, so the caller owns
 * every mutation and a refusal cannot quietly clear something on its way out.
 * Only the built-in rollback case asks for it: that envelope is older than the
 * bundle, so anything cached from it is worthless. A floor refusal asks for
 * nothing, because what the client already has is newer than what it just
 * refused.
 */
export async function admitCatalogEnvelope(envelope, {
  isVerified,
  isValid,
  storage,
  subtle,
} = {}) {
  if (!isVerified(envelope)) {
    return { admitted: false, outcome: ADMISSION.NOT_VERIFIED, discardStoredEnvelope: false, identity: null };
  }
  if (!isValid(envelope)) {
    return { admitted: false, outcome: ADMISSION.INVALID, discardStoredEnvelope: false, identity: null };
  }
  if (isRemoteCatalogOlderThanBuiltIn(envelope)) {
    return { admitted: false, outcome: ADMISSION.OLDER_THAN_BUILT_IN, discardStoredEnvelope: true, identity: null };
  }
  // The built-in comparison only rules out a release older than the shipped
  // bundle. A correctly signed release older than the one this client already
  // accepted passes it, so the accepted floor is checked too.
  const floor = await evaluateCandidateAgainstFloor(envelope, { storage, subtle });
  if (floor.refuse) {
    log.warn("ota", `Refused catalog envelope against the accepted-release floor: ${floor.decision}.`);
    return {
      admitted: false,
      outcome: ADMISSION.REFUSED_BY_FLOOR,
      decision: floor.decision,
      discardStoredEnvelope: false,
      identity: floor.identity,
    };
  }
  return { admitted: true, outcome: ADMISSION.ADMITTED, decision: floor.decision, discardStoredEnvelope: false, identity: floor.identity };
}

/** Perform the discard an admission refusal asked for, if any. */
export function applyAdmissionSideEffects(admission, { removeStoredEnvelope }) {
  if (!admission.discardStoredEnvelope) return;
  removeStoredEnvelope();
  clearCachedCatalogOverrideIfOlderThanBuiltIn();
}

/**
 * Commit the floor for a release that fully applied.
 *
 * The durable write is part of acceptance, not a courtesy afterwards. A client
 * that cannot record what it accepted cannot order the next release against it,
 * so a failed commit is reported to the caller instead of being logged and
 * forgotten. The caller decides what to do; it is no longer able to accept
 * silently while the protection it depends on was never written.
 */
export async function commitAcceptedRelease(envelope, { identity, storage, subtle } = {}) {
  const outcome = await recordAcceptedRelease(envelope, { identity, storage, subtle });
  if (!outcome.recorded) {
    log.warn("ota", `Accepted-release floor was not committed: ${outcome.reason}.`);
  }
  return outcome;
}
