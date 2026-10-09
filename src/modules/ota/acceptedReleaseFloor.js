// A durable floor at the last OTA release this client actually accepted.
//
// The built-in comparison only rules out a release older than the shipped
// bundle. A client that accepted release 3 will still accept a correctly signed
// release 2, because 2 is newer than the bundle. Signing does not help — both
// are genuinely signed — so ordering has to be enforced by the client against
// what it last accepted.
//
// Two things this got wrong the first time, both of which defeated it entirely:
//
//   A corrupt or unreadable floor read as "no floor yet", which is the one
//   state that permits anything. Damaging a single localStorage value turned
//   the protection off. Absent and unreadable are now different answers, and
//   only the first is permissive.
//
//   Identity was the date, version and releaseId — labels the publisher
//   chooses. Two different payloads carrying the same three labels compared
//   equal, so a rollback wearing the right name passed as "the same release".
//   Identity is now the digest of the exact bytes the signature was verified
//   over.

import { catalogEnvelopeSignaturePayload } from "../../../shared/catalogEnvelopeSignature.js";
import { log } from "../logger.js";

export const ACCEPTED_RELEASE_FLOOR_KEY = "ota_accepted_release_floor_v2";
const SAFE_TOKEN_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const SAFE_DIGEST_PATTERN = /^[a-f0-9]{64}$/;

export const FLOOR_STATE = Object.freeze({
  ABSENT: "ABSENT",
  VALID: "VALID",
  UNREADABLE: "UNREADABLE",
});

export const FLOOR_DECISION = Object.freeze({
  NEWER: "NEWER",
  SAME_RELEASE: "SAME_RELEASE",
  OLDER_THAN_ACCEPTED: "OLDER_THAN_ACCEPTED",
  CONTENT_CONFLICT: "CONTENT_CONFLICT",
  UNORDERABLE: "UNORDERABLE",
  DOWNGRADE_UNKNOWN: "DOWNGRADE_UNKNOWN",
  NO_FLOOR: "NO_FLOOR",
});

// The last floor this session established. A durable record that becomes
// unreadable mid-session must not lose a floor the client already knows.
let sessionFloor = null;

export function __resetSessionFloorForTests() {
  sessionFloor = null;
}

function parseReleaseTimestamp(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const normalized = /^\d{4}[.-]\d{2}[.-]\d{2}$/.test(text) ? text.replace(/\./g, "-") : text;
  const parsed = new Date(normalized);
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

function safeToken(value) {
  return typeof value === "string" && SAFE_TOKEN_PATTERN.test(value.trim()) ? value.trim() : null;
}

async function sha256Hex(text, subtle = globalThis.crypto?.subtle) {
  if (!subtle) return null;
  const bytes = new TextEncoder().encode(text);
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The signed ordering identity of an envelope, or null when it has none.
 *
 * `contentDigest` is taken over `catalogEnvelopeSignaturePayload`, which is
 * exactly the bytes the signature was verified against — context, algorithm,
 * key id and the canonical envelope minus its signature block. That makes it
 * the only field here that a publisher cannot reuse across different content.
 *
 * An envelope that cannot be identified is not treated as new. "I cannot tell
 * whether this is a rollback" and "this is not a rollback" are different
 * answers.
 */
export async function releaseOrderingIdentity(envelope, options = {}) {
  if (!envelope || typeof envelope !== "object") return null;
  const reviewedAt = parseReleaseTimestamp(envelope.reviewedAt || envelope.catalogReviewedAt);
  if (reviewedAt === null) return null;
  let contentDigest = null;
  try {
    contentDigest = await sha256Hex(catalogEnvelopeSignaturePayload(envelope), options.subtle);
  } catch {
    contentDigest = null;
  }
  // Without a content digest there is nothing that distinguishes two payloads
  // wearing the same labels, so the identity is refused rather than weakened.
  if (!contentDigest) return null;
  return {
    reviewedAt,
    version: safeToken(envelope.version || envelope.catalogVersion),
    releaseId: safeToken(envelope?.RECORD_CURRENTNESS?.releaseId),
    contentDigest,
  };
}

function validateStoredFloor(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  // Exact types, not coercion. Number(null) is 0, which reads as the epoch and
  // makes every candidate look newer.
  if (typeof parsed.reviewedAt !== "number" || !Number.isFinite(parsed.reviewedAt)) return null;
  if (typeof parsed.contentDigest !== "string" || !SAFE_DIGEST_PATTERN.test(parsed.contentDigest)) return null;
  for (const key of ["version", "releaseId"]) {
    if (parsed[key] !== null && safeToken(parsed[key]) === null) return null;
  }
  return {
    reviewedAt: parsed.reviewedAt,
    version: parsed.version ?? null,
    releaseId: parsed.releaseId ?? null,
    contentDigest: parsed.contentDigest,
  };
}

/**
 * Read the floor, distinguishing "never accepted anything" from "cannot tell".
 *
 * Only the first permits a candidate through. The second falls back to whatever
 * this session already knows, and refuses when it knows nothing.
 */
export function readAcceptedReleaseFloor(storage = globalThis.localStorage) {
  let raw;
  try {
    raw = storage?.getItem?.(ACCEPTED_RELEASE_FLOOR_KEY);
  } catch (error) {
    log.warn("ota", `Accepted-release floor could not be read: ${error?.message || error}`);
    return { state: FLOOR_STATE.UNREADABLE, floor: sessionFloor };
  }
  if (raw === null || raw === undefined) {
    // Genuine first use only when nothing in this session established a floor
    // either; otherwise the durable record went missing under us.
    return sessionFloor
      ? { state: FLOOR_STATE.UNREADABLE, floor: sessionFloor }
      : { state: FLOOR_STATE.ABSENT, floor: null };
  }
  let validated = null;
  try {
    validated = validateStoredFloor(JSON.parse(raw));
  } catch {
    validated = null;
  }
  if (!validated) {
    log.warn("ota", "Accepted-release floor is malformed; treating the floor as unknown.");
    return { state: FLOOR_STATE.UNREADABLE, floor: sessionFloor };
  }
  // Never let a durable record move the known floor backwards.
  if (sessionFloor && validated.reviewedAt < sessionFloor.reviewedAt) {
    return { state: FLOOR_STATE.VALID, floor: sessionFloor };
  }
  sessionFloor = validated;
  return { state: FLOOR_STATE.VALID, floor: validated };
}

/** Compare a candidate against a floor reading. */
export function compareToAcceptedFloor(candidate, reading) {
  if (!candidate) return FLOOR_DECISION.UNORDERABLE;
  if (!reading || reading.state === FLOOR_STATE.ABSENT) return FLOOR_DECISION.NO_FLOOR;
  const floor = reading.floor;
  if (reading.state === FLOOR_STATE.UNREADABLE && !floor) return FLOOR_DECISION.DOWNGRADE_UNKNOWN;
  if (!floor) return FLOOR_DECISION.NO_FLOOR;
  if (candidate.contentDigest === floor.contentDigest) return FLOOR_DECISION.SAME_RELEASE;
  if (candidate.reviewedAt > floor.reviewedAt) return FLOOR_DECISION.NEWER;
  if (candidate.reviewedAt < floor.reviewedAt) return FLOOR_DECISION.OLDER_THAN_ACCEPTED;
  // Same instant, different bytes. The labels cannot order these and the
  // content says they are not the same release.
  return FLOOR_DECISION.CONTENT_CONFLICT;
}

const PERMITTED_DECISIONS = new Set([
  FLOOR_DECISION.NEWER,
  FLOOR_DECISION.SAME_RELEASE,
  FLOOR_DECISION.NO_FLOOR,
]);

/** Whether this candidate may be accepted, and why. */
export async function evaluateCandidateAgainstFloor(envelope, options = {}) {
  const storage = options.storage ?? globalThis.localStorage;
  const identity = await releaseOrderingIdentity(envelope, options);
  const decision = compareToAcceptedFloor(identity, readAcceptedReleaseFloor(storage));
  return { refuse: !PERMITTED_DECISIONS.has(decision), decision, identity };
}

/**
 * Raise the floor to a fully accepted release.
 *
 * The write is read back before it is reported as done. A storage object that
 * silently drops writes, or is missing entirely, previously produced
 * `recorded: true` because an optional call did nothing.
 */
export async function recordAcceptedRelease(envelope, options = {}) {
  const storage = options.storage ?? globalThis.localStorage;
  const identity = options.identity ?? await releaseOrderingIdentity(envelope, options);
  if (!identity) return { recorded: false, reason: "NO_SIGNED_ORDERING_IDENTITY" };
  const reading = readAcceptedReleaseFloor(storage);
  const existing = reading.floor;
  if (existing && identity.contentDigest !== existing.contentDigest) {
    if (identity.reviewedAt < existing.reviewedAt) {
      return { recorded: false, reason: "WOULD_LOWER_THE_FLOOR" };
    }
    if (identity.reviewedAt === existing.reviewedAt) {
      // Equal date, different bytes: committing either one would silently pick
      // a winner between two releases nothing can order.
      return { recorded: false, reason: "CONFLICTS_WITH_THE_RECORDED_FLOOR" };
    }
  }
  if (typeof storage?.setItem !== "function") {
    return { recorded: false, reason: "STORAGE_UNAVAILABLE" };
  }
  try {
    storage.setItem(ACCEPTED_RELEASE_FLOOR_KEY, JSON.stringify(identity));
    const confirmed = validateStoredFloor(JSON.parse(storage.getItem(ACCEPTED_RELEASE_FLOOR_KEY)));
    if (!confirmed || confirmed.contentDigest !== identity.contentDigest) {
      return { recorded: false, reason: "WRITE_NOT_OBSERVED" };
    }
  } catch (error) {
    log.warn("ota", `Could not persist the accepted-release floor: ${error?.message || error}`);
    return { recorded: false, reason: "STORAGE_UNAVAILABLE" };
  }
  // The session floor is raised only once the durable write is confirmed, so an
  // in-memory floor never claims more than the disk does.
  sessionFloor = identity;
  return { recorded: true, reason: null, floor: identity };
}
