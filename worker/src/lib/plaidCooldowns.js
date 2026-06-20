import { buildHeaders } from "./http.js";
import { getStoredSyncRow, writeSyncRow } from "./plaidSync.js";
import { PLAID_DAILY_EXCHANGE_CAPS } from "./plaidConfig.js";
import {
  isUnlimitedActor,
  logUnlimitedActorBypass,
  parseUnlimitedActorIds,
} from "./unlimitedActor.js";

export function getLatestTimestampMillis(rows = [], allowedItemIds = null) {
  const allowed = allowedItemIds instanceof Set ? allowedItemIds : null;
  let latest = 0;
  for (const row of rows || []) {
    if (allowed && !allowed.has(row?.item_id)) continue;
    if (String(row?.item_id || "").startsWith("_plaid_meta:")) continue;
    if (row?.item_id === "deep_sync_meta") continue;
    if (!row?.last_synced_at) continue;
    const timestamp = new Date(`${row.last_synced_at}Z`).getTime();
    if (Number.isFinite(timestamp) && timestamp > latest) latest = timestamp;
  }
  return latest;
}





export function getPlaidActionMetaItemId(action, scope = "global") {
  return `_plaid_meta:${action}:${scope}`;
}





export function getIsoDayKey(value = new Date()) {
  return value.toISOString().slice(0, 10);
}





export async function getPlaidActionTimestamp(db, userId, action, scope = "global") {
  if (!db) return 0;
  const row = await getStoredSyncRow(db, userId, getPlaidActionMetaItemId(action, scope));
  if (!row?.last_synced_at) return 0;
  const timestamp = new Date(`${row.last_synced_at}Z`).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}





export async function markPlaidAction(db, userId, action, scope = "global") {
  if (!db) return;
  await writeSyncRow(db, userId, getPlaidActionMetaItemId(action, scope), {
    balancesJson: "{}",
    liabilitiesJson: "{}",
    transactionsJson: "{}",
  });
}





export async function buildPlaidCooldownResponse({
  env,
  db,
  userId,
  actorId,
  action,
  scope = "global",
  cooldownMs,
  message,
  cors,
  workerLog,
  bypassSubsystem = "plaid-connection",
  bypassLimit,
  extra = {},
}) {
  const lastActionAt = await getPlaidActionTimestamp(db, userId, action, scope);
  if (!lastActionAt || (Date.now() - lastActionAt) >= cooldownMs) return null;
  const retryAfterMs = Math.max(0, cooldownMs - (Date.now() - lastActionAt));
  if (isPlaidUnlimitedExchangeActor(env, actorId)) {
    logUnlimitedActorBypass(workerLog, env, {
      actorId,
      subsystem: bypassSubsystem,
      limit: bypassLimit || `${action}-cooldown`,
      action,
      scope,
      retryAfterMs,
      cooldownMs,
    });
    return null;
  }
  return new Response(
    JSON.stringify({
      error: "cooldown",
      message,
      retryAfterMs,
      ...extra,
    }),
    {
      status: 429,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
      }),
    }
  );
}





export function getPlaidDailyExchangeCap(env, tierId) {
  const key = tierId === "pro" ? "PLAID_DAILY_EXCHANGE_CAP_PRO" : "PLAID_DAILY_EXCHANGE_CAP_FREE";
  const parsed = Number(env?.[key]);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return PLAID_DAILY_EXCHANGE_CAPS[tierId === "pro" ? "pro" : "free"];
}





export function parsePlaidUnlimitedExchangeActorIds(value) {
  return parseUnlimitedActorIds(value);
}





export function isPlaidUnlimitedExchangeActor(env, actorId) {
  return isUnlimitedActor(env, actorId, { includeLegacyPlaid: true });
}





export async function loadPlaidConnectionChurnDaily(db, userId, action, at = new Date()) {
  if (!db || !userId || !action) return { attemptCount: 0, successCount: 0, errorCount: 0 };
  const row = await db.prepare(
    `SELECT COALESCE(attempt_count, 0) AS attempt_count,
            COALESCE(success_count, 0) AS success_count,
            COALESCE(error_count, 0) AS error_count
       FROM plaid_connection_churn_daily
      WHERE day_key = ? AND user_id = ? AND action = ?`
  ).bind(getIsoDayKey(at), userId, action).first();
  return {
    attemptCount: Math.max(0, Number(row?.attempt_count || 0)),
    successCount: Math.max(0, Number(row?.success_count || 0)),
    errorCount: Math.max(0, Number(row?.error_count || 0)),
  };
}





export async function recordPlaidConnectionChurnDaily(db, { userId, action, success = false, at = new Date() } = {}) {
  if (!db || !userId || !action) return;
  await db.prepare(
    `INSERT INTO plaid_connection_churn_daily (
       day_key,
       user_id,
       action,
       attempt_count,
       success_count,
       error_count
     ) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(day_key, user_id, action) DO UPDATE SET
       attempt_count = plaid_connection_churn_daily.attempt_count + 1,
       success_count = plaid_connection_churn_daily.success_count + excluded.success_count,
       error_count = plaid_connection_churn_daily.error_count + excluded.error_count,
       updated_at = CURRENT_TIMESTAMP`
  ).bind(
    getIsoDayKey(at),
    userId,
    action,
    success ? 1 : 0,
    success ? 0 : 1
  ).run();
}





export function getUtcDayWindowStart(now = Date.now()) {
  const current = new Date(now);
  return Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate()
  );
}





export function getUtcWeekWindowStart(now = Date.now()) {
  const current = new Date(now);
  const utcDay = current.getUTCDay();
  const mondayOffset = (utcDay + 6) % 7;
  return Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate() - mondayOffset
  );
}





export function getAlignedCooldownRetryAfterMs(lastSyncAt = 0, cooldownMs = 0, now = Date.now()) {
  if (!lastSyncAt || !cooldownMs) return 0;
  let windowStart = 0;
  let windowEnd = 0;

  if (cooldownMs === 24 * 60 * 60 * 1000) {
    windowStart = getUtcDayWindowStart(now);
    windowEnd = windowStart + (24 * 60 * 60 * 1000);
  } else if (cooldownMs === 7 * 24 * 60 * 60 * 1000) {
    windowStart = getUtcWeekWindowStart(now);
    windowEnd = windowStart + (7 * 24 * 60 * 60 * 1000);
  } else {
    windowStart = Math.floor(now / cooldownMs) * cooldownMs;
    windowEnd = windowStart + cooldownMs;
  }

  if (lastSyncAt < windowStart) return 0;
  return Math.max(0, windowEnd - now);
}


