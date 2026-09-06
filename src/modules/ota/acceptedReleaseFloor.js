// A durable floor at the last OTA release this client actually accepted.
//
// The existing rollback check compares a candidate against the *built-in*
// catalog. That stops a signed release older than the shipped bundle, and
// nothing else: a client that accepted release 3 will still accept a correctly
// signed release 2, because 2 is newer than the bundle. Signing does not help
// here — both are genuinely signed — so ordering has to be enforced by the
// client against what it last accepted.
//
// Ordering is read only from fields the signature covers. The envelope is
// signed whole, minus the signature block, so reviewedAt, version and the
// record-currentness releaseId are all inside it; nothing here consults an
// unsigned sibling or a locally derived timestamp.
//
// The floor only ever moves forward, and only after an envelope has been fully
// accepted. A partial application must not raise it, or the next candidate is
// measured against a release the client never finished installing.

import { log } from "../logger.js";

export const ACCEPTED_RELEASE_FLOOR_KEY = "ota_accepted_release_floor_v1";
const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;

export const FLOOR_DECISION = Object.freeze({
  NEWER: "NEWER",
  SAME_RELEASE: "SAME_RELEASE",
  OLDER_THAN_ACCEPTED: "OLDER_THAN_ACCEPTED",
  UNORDERABLE: "UNORDERABLE",
  NO_FLOOR: "NO_FLOOR",
});

function parseReleaseTimestamp(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const normalized = /^\d{4}[.-]\d{2}[.-]\d{2}$/.test(text) ? text.replace(/\./g, "-") : text;
  const parsed = new Date(normalized);
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

function safeText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text && SAFE_VERSION_PATTERN.test(text) ? text : null;
}

/**
 * The signed ordering identity of an envelope, or null when it has none.
 *
 * An envelope that cannot be ordered is not treated as new. Refusing it is the
 * only safe reading: "I cannot tell whether this is a rollback" and "this is
 * not a rollback" are different answers.
 */
export function releaseOrderingIdentity(envelope) {
  if (!envelope || typeof envelope !== "object") return null;
  const reviewedAt = parseReleaseTimestamp(envelope.reviewedAt || envelope.catalogReviewedAt);
  if (reviewedAt === null) return null;
  return {
    reviewedAt,
    version: safeText(envelope.version || envelope.catalogVersion),
    releaseId: safeText(envelope?.RECORD_CURRENTNESS?.releaseId),
  };
}

/**
 * Compare a candidate against the recorded floor.
 *
 * Two releases reviewed at the same instant with different versions cannot be
 * ordered from signed data alone, so they are refused rather than guessed at.
 * Re-presenting the identical release is not a rollback and is allowed through
 * as SAME_RELEASE, which keeps an unchanged poll from tearing down valid state.
 */
export function compareToAcceptedFloor(candidate, floor) {
  if (!floor) return FLOOR_DECISION.NO_FLOOR;
  if (!candidate) return FLOOR_DECISION.UNORDERABLE;
  if (candidate.reviewedAt > floor.reviewedAt) return FLOOR_DECISION.NEWER;
  if (candidate.reviewedAt < floor.reviewedAt) return FLOOR_DECISION.OLDER_THAN_ACCEPTED;
  if (candidate.version && floor.version && candidate.version === floor.version) {
    if (candidate.releaseId && floor.releaseId && candidate.releaseId !== floor.releaseId) {
      return FLOOR_DECISION.UNORDERABLE;
    }
    return FLOOR_DECISION.SAME_RELEASE;
  }
  return FLOOR_DECISION.UNORDERABLE;
}

/**
 * The recorded floor, or null when there is none.
 *
 * A corrupt record is reported and treated as absent rather than repaired. It
 * cannot be trusted to order anything, and inventing a floor from damaged bytes
 * would be worse than falling back to the built-in comparison.
 */
export function readAcceptedReleaseFloor(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(ACCEPTED_RELEASE_FLOOR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const reviewedAt = Number(parsed?.reviewedAt);
    if (!Number.isFinite(reviewedAt)) throw new Error("reviewedAt is not a finite number");
    return {
      reviewedAt,
      version: safeText(parsed?.version),
      releaseId: safeText(parsed?.releaseId),
    };
  } catch (error) {
    log.warn("ota", `Accepted-release floor is unreadable and is being ignored: ${error?.message || error}`);
    return null;
  }
}

/**
 * Raise the floor to a fully accepted release.
 *
 * Monotonic by construction: a write that would move the floor backwards is
 * refused, so a late or reordered success cannot undo the protection.
 */
export function recordAcceptedRelease(envelope, storage = globalThis.localStorage) {
  const identity = releaseOrderingIdentity(envelope);
  if (!identity) return { recorded: false, reason: "NO_SIGNED_ORDERING_FIELDS" };
  const existing = readAcceptedReleaseFloor(storage);
  if (existing && identity.reviewedAt < existing.reviewedAt) {
    return { recorded: false, reason: "WOULD_LOWER_THE_FLOOR" };
  }
  try {
    storage?.setItem(ACCEPTED_RELEASE_FLOOR_KEY, JSON.stringify(identity));
    return { recorded: true, reason: null, floor: identity };
  } catch (error) {
    // A floor that cannot be persisted is a real weakening of the next
    // session's protection, so it is reported rather than swallowed.
    log.warn("ota", `Could not persist the accepted-release floor: ${error?.message || error}`);
    return { recorded: false, reason: "STORAGE_UNAVAILABLE" };
  }
}

/**
 * Whether this candidate must be refused because the client already accepted a
 * newer release. Unorderable candidates are refused too.
 */
export function isCandidateBelowAcceptedFloor(envelope, storage = globalThis.localStorage) {
  const decision = compareToAcceptedFloor(releaseOrderingIdentity(envelope), readAcceptedReleaseFloor(storage));
  return {
    refuse: decision === FLOOR_DECISION.OLDER_THAN_ACCEPTED || decision === FLOOR_DECISION.UNORDERABLE,
    decision,
  };
}
