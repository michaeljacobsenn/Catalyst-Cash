import {
  DECISION_SECTION_SURFACES,
} from "./recordCurrentness.js";

export const DECISION_RUNTIME_PAYLOAD_KEYS = Object.freeze(
  Object.keys(DECISION_SECTION_SURFACES).sort(),
);

const PAYLOAD_KEY_SET = new Set(DECISION_RUNTIME_PAYLOAD_KEYS);
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const RELEASE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const runtimeCapabilities = new Map();
const runtimeListeners = new Set();
let runtimeRevision = 0;
let runtimeExpiryTimer = null;
let servedRowWindows = null;

const MAX_TIMEOUT_MS = 2_147_483_647;

function canonicalExpiry(value) {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) return null;
  return parsed;
}

function notifyRuntimeAuthorizationChange() {
  runtimeRevision += 1;
  for (const listener of [...runtimeListeners]) listener();
}

function clearRuntimeExpiryTimer() {
  if (runtimeExpiryTimer == null) return;
  clearTimeout(runtimeExpiryTimer);
  runtimeExpiryTimer = null;
}

function scheduleRuntimeExpiryTimer() {
  clearRuntimeExpiryTimer();
  if (typeof setTimeout !== "function") return;
  const systemClockExpiries = [...runtimeCapabilities.values()]
    .filter((capability) => capability.usesSystemClock === true)
    .map((capability) => capability.expiresMs);
  if (systemClockExpiries.length === 0) return;

  const delayMs = Math.min(
    MAX_TIMEOUT_MS,
    Math.max(0, Math.min(...systemClockExpiries) - Date.now()),
  );
  runtimeExpiryTimer = setTimeout(() => {
    runtimeExpiryTimer = null;
    const nowMs = Date.now();
    let removed = false;
    for (const [payloadKey, capability] of runtimeCapabilities) {
      if (capability.usesSystemClock === true && capability.expiresMs <= nowMs) {
        runtimeCapabilities.delete(payloadKey);
        removed = true;
      }
    }
    if (removed) notifyRuntimeAuthorizationChange();
    scheduleRuntimeExpiryTimer();
  }, delayMs);
  runtimeExpiryTimer?.unref?.();
}

export function subscribeDecisionRuntimeAuthorizations(listener) {
  if (typeof listener !== "function") return () => {};
  runtimeListeners.add(listener);
  return () => runtimeListeners.delete(listener);
}

export function getDecisionRuntimeRevision() {
  return runtimeRevision;
}

export function grantDecisionSectionRuntimeAuthorization(capability, options = {}) {
  const payloadKey = String(capability?.payloadKey || "");
  const expiresMs = canonicalExpiry(capability?.expiresAt);
  const usesSystemClock = options.now === undefined;
  const nowMs = options.now instanceof Date
    ? options.now.getTime()
    : Number.isFinite(Number(options.now))
      ? Number(options.now)
      : Date.now();
  if (!PAYLOAD_KEY_SET.has(payloadKey)
    || !RELEASE_ID_PATTERN.test(String(capability?.releaseId || ""))
    || !HASH_PATTERN.test(String(capability?.payloadValueHash || ""))
    || !Number.isFinite(nowMs)
    || expiresMs == null
    || expiresMs <= nowMs) {
    return false;
  }
  const next = Object.freeze({
    payloadKey,
    releaseId: String(capability.releaseId),
    payloadValueHash: String(capability.payloadValueHash),
    expiresAt: String(capability.expiresAt),
    expiresMs,
    usesSystemClock,
    // Present only for the daily catalog: when each row was last confirmed.
    rowChecks: capability.rowChecks ? Object.freeze({ ...capability.rowChecks }) : null,
  });
  const previous = runtimeCapabilities.get(payloadKey);
  runtimeCapabilities.set(payloadKey, next);
  scheduleRuntimeExpiryTimer();
  if (!previous
    || previous.releaseId !== next.releaseId
    || previous.payloadValueHash !== next.payloadValueHash
    || previous.expiresAt !== next.expiresAt
    || Boolean(previous.rowChecks) !== Boolean(next.rowChecks)) {
    notifyRuntimeAuthorizationChange();
  }
  return true;
}

export function revokeDecisionSectionRuntimeAuthorization(payloadKey) {
  if (runtimeCapabilities.delete(String(payloadKey || ""))) {
    scheduleRuntimeExpiryTimer();
    notifyRuntimeAuthorizationChange();
  }
}

export function revokeAllDecisionSectionRuntimeAuthorizations() {
  clearRuntimeExpiryTimer();
  if (runtimeCapabilities.size === 0) return;
  runtimeCapabilities.clear();
  notifyRuntimeAuthorizationChange();
}

export function isDecisionSectionRuntimeAuthorized(payloadKey, options = {}) {
  const normalizedKey = String(payloadKey || "");
  const capability = runtimeCapabilities.get(normalizedKey);
  if (!capability) return false;
  const nowMs = options.now instanceof Date
    ? options.now.getTime()
    : Number.isFinite(Number(options.now))
      ? Number(options.now)
      : Date.now();
  if (!Number.isFinite(nowMs) || capability.expiresMs <= nowMs) {
    runtimeCapabilities.delete(normalizedKey);
    scheduleRuntimeExpiryTimer();
    notifyRuntimeAuthorizationChange();
    return false;
  }
  return true;
}

export function getDecisionSectionRuntimeAuthorization(payloadKey, options = {}) {
  if (!isDecisionSectionRuntimeAuthorized(payloadKey, options)) return null;
  const capability = runtimeCapabilities.get(String(payloadKey));
  if (!capability) return null;
  const { usesSystemClock: _usesSystemClock, ...publicCapability } = capability;
  return { ...publicCapability };
}

/**
 * When the daily catalog last confirmed this row: an instant, null when it never did, or undefined
 * when the section did not come from a daily catalog and its older rules apply.
 */
export function getDecisionRowCheck(payloadKey, rowId, options = {}) {
  if (!isDecisionSectionRuntimeAuthorized(payloadKey, options)) return undefined;
  const checks = runtimeCapabilities.get(String(payloadKey))?.rowChecks;
  if (!checks) return undefined;
  return Object.hasOwn(checks, rowId) ? checks[rowId] : null;
}

/**
 * The windows of the last accepted release. They outlive its authorizations on purpose: a section
 * the catalog switched off must stay off when the app falls back to the rows it shipped with.
 */
export function setDecisionRowWindows(windows) {
  const next = windows ? Object.freeze({ ...windows }) : null;
  if (JSON.stringify(next) === JSON.stringify(servedRowWindows)) return;
  servedRowWindows = next;
  notifyRuntimeAuthorizationChange();
}

/** The served window for a section, or undefined when only the app's own maximum applies. */
export function getDecisionRowWindowDays(payloadKey) {
  return servedRowWindows?.[String(payloadKey)];
}
