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
  OVERSIZED: "OVERSIZED",
  SECTION_PREVALIDATION_FAILED: "SECTION_PREVALIDATION_FAILED",
  OLDER_THAN_BUILT_IN: "OLDER_THAN_BUILT_IN",
  REFUSED_BY_FLOOR: "REFUSED_BY_FLOOR",
});

// A signed envelope is still untrusted input. Nothing in the signature bounds
// how large it is, and parsing then applying an arbitrarily large payload is a
// way to lose a working client to a publishing mistake.
export const MAX_CANDIDATE_BYTES = 8 * 1024 * 1024;

/**
 * Every mutable section, paired with a predicate that answers "would this
 * apply?" without applying it.
 *
 * The injectors validate and mutate in one step, which is why a candidate whose
 * seventh section was malformed used to leave the first six applied and the
 * client's previous state destroyed. These are the same checks the injectors
 * run, called first and separately.
 */
function sectionPrevalidators() {
  return {
    CANCELLATION_LINKS: async (payload) => {
      const { getCancellationLinksFromOtaEnvelope, isValidCancellationLinksMap } =
        await import("../tabs/renewals/helpers");
      // The same shape resolution the injector performs: a bare map, or a
      // payload envelope to unwrap first.
      const bare = payload && typeof payload === "object" && !Array.isArray(payload)
        && !("CANCELLATION_LINKS" in payload) && !("payload" in payload);
      return isValidCancellationLinksMap(bare ? payload : getCancellationLinksFromOtaEnvelope(payload));
    },
    FINANCIAL_POLICY_CATALOG: async (payload) => {
      const { validateFinancialPolicyCatalog } = await import("../../../shared/financialPolicy.js");
      return validateFinancialPolicyCatalog(payload);
    },
    FINANCIAL_SAFETY_SUPPORT_RESOURCES: async (payload) => {
      const { validateFinancialSafetySupportResources } = await import("../../../shared/financialSafetySupportResources.js");
      return validateFinancialSafetySupportResources(payload);
    },
    NEGOTIATION_TEMPLATES: async (payload) => {
      const { isValidNegotiationTemplatesPayload } = await import("../negotiation.js");
      return isValidNegotiationTemplatesPayload(payload);
    },
    PUBLIC_OFFERS: async (payload) => {
      const { isValidPublicOffersPayload } = await import("../publicOffersCatalog.js");
      return isValidPublicOffersPayload(payload);
    },
    PUBLIC_WELCOME_BONUSES: async (payload) => {
      const { isValidPublicWelcomeBonusesPayload } = await import("../publicWelcomeBonusCatalog.js");
      return isValidPublicWelcomeBonusesPayload(payload);
    },
    PUBLIC_CARD_INCENTIVES: async (payload) => {
      const { validatePublicCardIncentivesPayload } = await import("../publicCardIncentiveCatalog.js");
      return validatePublicCardIncentivesPayload(payload);
    },
    LOYALTY_PROGRAMS: async (payload) => {
      const { isValidLoyaltyProgramCatalogPayload } = await import("../loyaltyProgramCatalog.js");
      return isValidLoyaltyProgramCatalogPayload(payload);
    },
  };
}

/** The sections this module can check before they are applied. */
export function prevalidatedSectionKeys() {
  return Object.keys(sectionPrevalidators()).sort();
}

/** Refuse a candidate too large to be worth parsing into live state. */
export function candidateWithinBounds(envelope, maxBytes = MAX_CANDIDATE_BYTES) {
  let bytes = 0;
  try {
    bytes = JSON.stringify(envelope)?.length ?? 0;
  } catch {
    return { ok: false, bytes: null, reason: "CANDIDATE_NOT_SERIALIZABLE" };
  }
  return bytes > maxBytes
    ? { ok: false, bytes, maxBytes, reason: "CANDIDATE_OVER_MAX_BYTES" }
    : { ok: true, bytes, maxBytes, reason: null };
}

/**
 * Run every available section predicate before anything mutates.
 *
 * `extraValidators` carries the checks that live in ota.js rather than in a
 * section module, so the caller does not have to duplicate this loop.
 */
export async function prevalidateCatalogSections(envelope, { extraValidators = {} } = {}) {
  const failures = [];
  const validators = { ...sectionPrevalidators(), ...extraValidators };
  for (const [payloadKey, validate] of Object.entries(validators).sort(([left], [right]) => left.localeCompare(right))) {
    const payload = envelope?.[payloadKey];
    if (payload == null) continue;
    let valid = false;
    try {
      valid = Boolean(await validate(payload));
    } catch (error) {
      failures.push({ payloadKey, reason: `threw: ${error?.message || error}` });
      continue;
    }
    if (!valid) failures.push({ payloadKey, reason: "failed its section validator" });
  }
  return { ok: failures.length === 0, failures };
}

/**
 * Sections this build does not know how to apply.
 *
 * Reported, never fatal and never silently activated: a newer backend must not
 * turn on a field this client cannot handle, and an old client must not refuse
 * an otherwise good release because it has grown a section.
 */
export function unsupportedCandidateSections(envelope, knownSectionKeys) {
  const known = new Set(knownSectionKeys);
  return Object.keys(envelope || {})
    .filter((key) => /^[A-Z][A-Z0-9_]+$/.test(key) && !known.has(key))
    .sort();
}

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
  extraValidators = {},
  knownSectionKeys = [],
  maxBytes,
} = {}) {
  if (!isVerified(envelope)) {
    return { admitted: false, outcome: ADMISSION.NOT_VERIFIED, discardStoredEnvelope: false, identity: null };
  }
  if (!isValid(envelope)) {
    return { admitted: false, outcome: ADMISSION.INVALID, discardStoredEnvelope: false, identity: null };
  }
  const bounds = candidateWithinBounds(envelope, maxBytes);
  if (!bounds.ok) {
    log.warn("ota", `Refused an oversized catalog envelope: ${bounds.bytes} bytes over ${bounds.maxBytes}.`);
    return { admitted: false, outcome: ADMISSION.OVERSIZED, discardStoredEnvelope: false, identity: null, bounds };
  }
  // Every section is checked before any of them is applied. Failing here costs
  // the client nothing: its existing state has not been touched.
  const prevalidation = await prevalidateCatalogSections(envelope, { extraValidators });
  if (!prevalidation.ok) {
    log.warn("ota", "Refused a catalog envelope before applying it: "
      + prevalidation.failures.map((entry) => `${entry.payloadKey} ${entry.reason}`).join("; "));
    return {
      admitted: false,
      outcome: ADMISSION.SECTION_PREVALIDATION_FAILED,
      discardStoredEnvelope: false,
      identity: null,
      prevalidation,
    };
  }
  const unsupportedSections = unsupportedCandidateSections(envelope, knownSectionKeys);
  if (unsupportedSections.length > 0) {
    // Visible, not fatal, and not activated.
    log.warn("ota", `Catalog envelope carries sections this build does not apply: ${unsupportedSections.join(", ")}.`);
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
  return {
    admitted: true,
    outcome: ADMISSION.ADMITTED,
    decision: floor.decision,
    discardStoredEnvelope: false,
    identity: floor.identity,
    bounds,
    unsupportedSections,
  };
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
