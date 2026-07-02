import { db } from "../utils.js";

const PLAID_LINK_ATTEMPT_KEY = "plaid-link-attempt";

// A resumed OAuth handoff must re-initialize Plaid Link with the SAME link
// token, so the token is part of the persisted record. Tokens are short-lived
// (~4h new, ~30m update mode) and cannot exchange anything without a signed
// identity session; the TTLs below keep a record from outliving its token.
export const PLAID_LINK_ATTEMPT_OAUTH_RESUME_WINDOW_MS = 25 * 60 * 1000;
export const PLAID_LINK_ATTEMPT_NEW_TTL_MS = 4 * 60 * 60 * 1000;
export const PLAID_LINK_ATTEMPT_RECONNECT_TTL_MS = 25 * 60 * 1000;

function normalizeAttemptRecord(value) {
  if (!value || typeof value !== "object") return null;
  const linkAttemptId = String(value.linkAttemptId || "").trim();
  const linkToken = String(value.linkToken || "").trim();
  const createdAt = Number(value.createdAt);
  if (!linkAttemptId || !linkToken || !Number.isFinite(createdAt) || createdAt <= 0) return null;
  const mode = value.mode === "reconnect" ? "reconnect" : "new";
  const oauthStartedAt = Number(value.oauthStartedAt);
  return {
    linkAttemptId,
    linkToken,
    mode,
    replaceItemId: String(value.replaceItemId || "").trim() || null,
    institutionId: String(value.institutionId || "").trim() || null,
    institutionName: String(value.institutionName || "").trim() || null,
    surface: String(value.surface || "").trim() || null,
    phase: value.phase === "oauth_pending" ? "oauth_pending" : "started",
    createdAt,
    oauthStartedAt: Number.isFinite(oauthStartedAt) && oauthStartedAt > 0 ? oauthStartedAt : null,
    pendingRedirectUri: String(value.pendingRedirectUri || "").trim() || null,
  };
}

export async function savePlaidLinkAttempt(record) {
  const normalized = normalizeAttemptRecord(record);
  if (!normalized) return null;
  await db.set(PLAID_LINK_ATTEMPT_KEY, normalized);
  return normalized;
}

export async function loadPlaidLinkAttempt() {
  return normalizeAttemptRecord(await db.get(PLAID_LINK_ATTEMPT_KEY));
}

export async function clearPlaidLinkAttempt() {
  await db.del(PLAID_LINK_ATTEMPT_KEY);
}

export async function updatePlaidLinkAttempt(patch = {}) {
  const existing = await loadPlaidLinkAttempt();
  if (!existing) return null;
  return savePlaidLinkAttempt({ ...existing, ...patch });
}

/**
 * "resumable"   — OAuth started recently enough that re-initializing Link with
 *                 the persisted token + redirect URI is expected to work.
 * "retryable"   — the record is fresh but OAuth never started or its resume
 *                 window lapsed; offer a clean retry, never a resume.
 * "expired"     — past the hard TTL; discard silently.
 */
export function resolvePlaidLinkAttemptFreshness(record, now = Date.now()) {
  const normalized = normalizeAttemptRecord(record);
  if (!normalized) return "expired";
  const hardTtl = normalized.mode === "reconnect"
    ? PLAID_LINK_ATTEMPT_RECONNECT_TTL_MS
    : PLAID_LINK_ATTEMPT_NEW_TTL_MS;
  if (now - normalized.createdAt >= hardTtl) return "expired";
  if (
    normalized.phase === "oauth_pending" &&
    normalized.oauthStartedAt &&
    now - normalized.oauthStartedAt < PLAID_LINK_ATTEMPT_OAUTH_RESUME_WINDOW_MS
  ) {
    return "resumable";
  }
  return "retryable";
}
