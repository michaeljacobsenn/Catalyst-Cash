const PLAID_LINK_ATTEMPT_TTL_MS = 10 * 60 * 1000;
const PLAID_EXCHANGE_IN_PROGRESS_STALE_MS = 2 * 60 * 1000;
const PLAID_FAILED_RETRY_STALE_MS = 30 * 1000;
const MAX_LINK_ATTEMPT_ID_LENGTH = 180;

function toSqlTimestamp(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const time = Number.isFinite(date.getTime()) ? date : new Date();
  return time.toISOString().slice(0, 19).replace("T", " ");
}

function getSqlTimestampOffset(now, offsetMs) {
  return toSqlTimestamp(new Date(now.getTime() + offsetMs));
}

function normalizeAttemptId(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > MAX_LINK_ATTEMPT_ID_LENGTH) return "";
  return /^[a-z0-9._:-]+$/i.test(raw) ? raw : "";
}

function normalizeMode(value) {
  return value === "reconnect" ? "reconnect" : "new";
}

function normalizeOptionalId(value) {
  const raw = String(value || "").trim();
  return raw || null;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value || "")));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function resolvePlaidLinkAttemptId({ linkAttemptId, publicToken } = {}) {
  const provided = normalizeAttemptId(linkAttemptId);
  if (provided) return provided;
  const token = String(publicToken || "").trim();
  if (!token) return "";
  return `legacy-sha256:${await sha256Hex(token)}`;
}

export function normalizePlaidLinkAttemptId(value) {
  return normalizeAttemptId(value);
}

export function buildPlaidLinkAttemptTiming(now = new Date()) {
  const current = now instanceof Date ? now : new Date(now);
  return {
    nowSql: toSqlTimestamp(current),
    expiresAtSql: getSqlTimestampOffset(current, PLAID_LINK_ATTEMPT_TTL_MS),
    inProgressStaleBeforeSql: getSqlTimestampOffset(current, -PLAID_EXCHANGE_IN_PROGRESS_STALE_MS),
    failedRetryBeforeSql: getSqlTimestampOffset(current, -PLAID_FAILED_RETRY_STALE_MS),
  };
}

export async function recordPlaidLinkAttemptStarted(db, {
  userId,
  linkAttemptId,
  mode = "new",
  replaceItemId = null,
  now = new Date(),
} = {}) {
  const attemptId = normalizeAttemptId(linkAttemptId);
  if (!db || !userId || !attemptId) return;
  const timing = buildPlaidLinkAttemptTiming(now);
  await db.prepare(
    `INSERT INTO plaid_link_attempts (
       user_id,
       link_attempt_id,
       status,
       mode,
       replace_item_id,
       item_id,
       expires_at,
       last_error_code
     ) VALUES (?, ?, 'started', ?, ?, NULL, ?, NULL)
     ON CONFLICT(user_id, link_attempt_id) DO NOTHING`
  ).bind(
    userId,
    attemptId,
    normalizeMode(mode),
    normalizeOptionalId(replaceItemId),
    timing.expiresAtSql
  ).run();
}

function normalizeAttemptRow(row = null) {
  if (!row) return null;
  return {
    userId: row.user_id || null,
    linkAttemptId: row.link_attempt_id || null,
    status: row.status || null,
    mode: row.mode || null,
    replaceItemId: row.replace_item_id || null,
    itemId: row.item_id || null,
    updatedAt: row.updated_at || null,
    expiresAt: row.expires_at || null,
    lastErrorCode: row.last_error_code || null,
  };
}

export async function getPlaidLinkAttempt(db, userId, linkAttemptId) {
  const attemptId = normalizeAttemptId(linkAttemptId);
  if (!db || !userId || !attemptId) return null;
  const row = await db.prepare(
    `SELECT user_id, link_attempt_id, status, mode, replace_item_id, item_id,
            updated_at, expires_at, last_error_code
       FROM plaid_link_attempts
      WHERE user_id = ? AND link_attempt_id = ?`
  ).bind(userId, attemptId).first();
  return normalizeAttemptRow(row);
}

function getRetryAfterMs(updatedAt, staleMs, now = new Date()) {
  const updated = new Date(`${String(updatedAt || "").replace(" ", "T")}Z`).getTime();
  if (!Number.isFinite(updated)) return Math.ceil(staleMs / 1000) * 1000;
  return Math.max(0, updated + staleMs - now.getTime());
}

export function isPlaidLinkAttemptExpired(attempt, now = new Date()) {
  if (!attempt?.expiresAt) return false;
  const expires = new Date(`${String(attempt.expiresAt).replace(" ", "T")}Z`).getTime();
  return Number.isFinite(expires) && expires <= now.getTime();
}

export function resolvePlaidLinkAttemptReadState(attempt, now = new Date()) {
  if (!attempt) return { state: "absent" };
  if (attempt.status === "completed" && attempt.itemId) {
    return { state: "completed", itemId: attempt.itemId };
  }
  // Completed attempts stay idempotently readable forever; every other status
  // is dead once past its TTL. An expired 'exchanging' row cannot mask a live
  // exchange: claims renew expires_at to claim-time + TTL, so expiry implies
  // updated_at is at least TTL old — far past the in-progress stale window.
  if (isPlaidLinkAttemptExpired(attempt, now)) {
    return { state: "expired" };
  }
  if (attempt.status === "exchanging") {
    const retryAfterMs = getRetryAfterMs(attempt.updatedAt, PLAID_EXCHANGE_IN_PROGRESS_STALE_MS, now);
    if (retryAfterMs > 0) {
      return { state: "in_progress", retryAfterMs };
    }
  }
  if (attempt.status === "failed") {
    const retryAfterMs = getRetryAfterMs(attempt.updatedAt, PLAID_FAILED_RETRY_STALE_MS, now);
    if (retryAfterMs > 0) {
      return { state: "failed_recently", retryAfterMs, lastErrorCode: attempt.lastErrorCode || null };
    }
  }
  return { state: "claimable" };
}

export async function claimPlaidLinkAttemptForExchange(db, {
  userId,
  linkAttemptId,
  mode = "new",
  replaceItemId = null,
  now = new Date(),
} = {}) {
  const attemptId = normalizeAttemptId(linkAttemptId);
  if (!db || !userId || !attemptId) return { state: "claimed", linkAttemptId: attemptId };
  const timing = buildPlaidLinkAttemptTiming(now);
  // Claimable = fresh 'started', anything non-completed past its TTL, or a
  // stale failed/exchanging row. 'completed' is excluded from the expiry
  // clause on purpose: replays of a finished exchange must stay idempotent
  // forever, never re-claim and re-call Plaid with a consumed public token.
  const { results } = await db.prepare(
    `INSERT INTO plaid_link_attempts (
       user_id,
       link_attempt_id,
       status,
       mode,
       replace_item_id,
       item_id,
       expires_at,
       last_error_code
     ) VALUES (?, ?, 'exchanging', ?, ?, NULL, ?, NULL)
     ON CONFLICT(user_id, link_attempt_id) DO UPDATE SET
       status = 'exchanging',
       mode = excluded.mode,
       replace_item_id = excluded.replace_item_id,
       item_id = NULL,
       updated_at = CURRENT_TIMESTAMP,
       expires_at = excluded.expires_at,
       last_error_code = NULL
     WHERE plaid_link_attempts.status = 'started'
        OR (plaid_link_attempts.status != 'completed' AND plaid_link_attempts.expires_at <= ?)
        OR (plaid_link_attempts.status = 'failed' AND plaid_link_attempts.updated_at <= ?)
        OR (plaid_link_attempts.status = 'exchanging' AND plaid_link_attempts.updated_at <= ?)
     RETURNING user_id, link_attempt_id, status, mode, replace_item_id, item_id,
               updated_at, expires_at, last_error_code`
  ).bind(
    userId,
    attemptId,
    normalizeMode(mode),
    normalizeOptionalId(replaceItemId),
    timing.expiresAtSql,
    timing.nowSql,
    timing.failedRetryBeforeSql,
    timing.inProgressStaleBeforeSql
  ).all();

  if (results?.length > 0) {
    return { state: "claimed", attempt: normalizeAttemptRow(results[0]), linkAttemptId: attemptId };
  }

  const attempt = await getPlaidLinkAttempt(db, userId, attemptId);
  const readState = resolvePlaidLinkAttemptReadState(attempt, now);
  return { ...readState, attempt, linkAttemptId: attemptId };
}

export async function completePlaidLinkAttempt(db, {
  userId,
  linkAttemptId,
  itemId,
} = {}) {
  const attemptId = normalizeAttemptId(linkAttemptId);
  const normalizedItemId = normalizeOptionalId(itemId);
  if (!db || !userId || !attemptId || !normalizedItemId) return;
  await db.prepare(
    `UPDATE plaid_link_attempts
        SET status = 'completed',
            item_id = ?,
            updated_at = CURRENT_TIMESTAMP,
            last_error_code = NULL
      WHERE user_id = ? AND link_attempt_id = ?`
  ).bind(normalizedItemId, userId, attemptId).run();
}

export async function failPlaidLinkAttempt(db, {
  userId,
  linkAttemptId,
  errorCode = null,
} = {}) {
  const attemptId = normalizeAttemptId(linkAttemptId);
  if (!db || !userId || !attemptId) return;
  await db.prepare(
    `UPDATE plaid_link_attempts
        SET status = 'failed',
            updated_at = CURRENT_TIMESTAMP,
            last_error_code = ?
      WHERE user_id = ? AND link_attempt_id = ? AND status = 'exchanging'`
  ).bind(normalizeOptionalId(errorCode), userId, attemptId).run();
}

export async function deleteExpiredPlaidLinkAttempts(db, userId, now = new Date()) {
  if (!db || !userId) return;
  const timing = buildPlaidLinkAttemptTiming(now);
  await db.prepare(
    `DELETE FROM plaid_link_attempts
      WHERE user_id = ? AND status != 'completed' AND expires_at <= ?`
  ).bind(userId, timing.nowSql).run();
}

export function buildPlaidExchangeInProgressResponse({ retryAfterMs = 10_000, cors, buildHeaders }) {
  return new Response(
    JSON.stringify({
      error: "exchange_in_progress",
      message: "Catalyst is already finishing this bank connection. Please wait a moment, then refresh your linked banks.",
      retryAfterMs,
    }),
    {
      status: 409,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
      }),
    }
  );
}

export function buildPlaidExchangeFailedRecentlyResponse({ retryAfterMs = 10_000, cors, buildHeaders }) {
  return new Response(
    JSON.stringify({
      error: "exchange_failed_recently",
      message: "This bank connection attempt failed moments ago. Please wait a moment, then try again.",
      retryAfterMs,
    }),
    {
      status: 409,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
      }),
    }
  );
}
