import { UTILITY_CHATS_PER_DAY, getQuotaWindow, getUtilityQuotaWindow } from "./quota.js";
import { loadAiUsageDailyTotalsForUser } from "./usageRoi.js";

const AI_DAILY_TOKEN_CAPS = {
  free: 150_000,
  pro: 1_000_000,
};

// ─── Rate Limiting (per-device, using Durable Objects) ─────────────
export class RateLimiter {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS counts (
        period_key TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0
      )
    `);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const periodKey = url.searchParams.get("periodKey") || "";
    const commit = url.searchParams.get("commit") === "true";
    const reserve = url.searchParams.get("reserve") === "true";
    const limit = Number(url.searchParams.get("limit"));

    if (reserve) {
      const rows = [...this.sql.exec("SELECT count FROM counts WHERE period_key = ?", periodKey)];
      const currentCount = rows[0]?.count ?? 0;
      if (!Number.isFinite(limit) || limit < 1 || currentCount >= limit) {
        return new Response(JSON.stringify({ count: currentCount, allowed: false, reserved: false }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      this.sql.exec(
        `INSERT INTO counts (period_key, count) VALUES (?, 1)
         ON CONFLICT(period_key) DO UPDATE SET count = count + 1`,
        periodKey
      );
    }

    if (commit) {
      this.sql.exec(
        `INSERT INTO counts (period_key, count) VALUES (?, 1)
         ON CONFLICT(period_key) DO UPDATE SET count = count + 1`,
        periodKey
      );
    }

    const rows = [...this.sql.exec("SELECT count FROM counts WHERE period_key = ?", periodKey)];
    const count = rows[0]?.count ?? 0;

    // GC stale period keys to prevent unbounded growth
    const gcRows = [...this.sql.exec("SELECT period_key FROM counts ORDER BY period_key DESC")];
    if (gcRows.length > 2) {
      for (const r of gcRows.slice(2)) {
        this.sql.exec("DELETE FROM counts WHERE period_key = ?", r.period_key);
      }
    }

    return new Response(JSON.stringify({
      count,
      ...(reserve ? { allowed: true, reserved: true } : {}),
    }), {
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function peekRateLimit(deviceId, tier, isChat, env) {
  const { limit, periodKey, resetAt } = getQuotaWindow(tier, isChat);
  const type = isChat ? "chat" : "audit";
  const identityKey = sanitizeRateLimitKeyPart(deviceId, "unknown");
  const limitName = `${tier}-${identityKey}-${type}`;

  const result = await peekNamedRateLimit({
    key: limitName,
    periodKey,
    limit,
    resetAt,
    env,
  });

  if (tier !== "free" || !isChat || !env.RATE_LIMITER) return result;

  const proChatKey = `pro-${identityKey}-chat`;
  const proChatId = env.RATE_LIMITER.idFromName(proChatKey);
  const proChatStub = env.RATE_LIMITER.get(proChatId);
  const proChatRes = await proChatStub.fetch(`http://internal/?periodKey=${encodeURIComponent(periodKey)}&commit=false`);
  const { count: proChatCount = 0 } = await proChatRes.json();
  const priorUsageOffset = Math.max(0, Number(proChatCount) || 0);
  if (priorUsageOffset <= 0) return result;

  const combinedCount = result.count + priorUsageOffset;
  return {
    ...result,
    allowed: combinedCount < result.limit,
    remaining: Math.max(0, result.limit - combinedCount),
    count: combinedCount,
    priorUsageOffset,
  };
}

export function sanitizeRateLimitKeyPart(value, fallback = "unknown") {
  const normalized = String(value || "").trim();
  if (!normalized) return fallback;
  return normalized.replace(/[^a-zA-Z0-9_.:@-]/g, "_").slice(0, 160);
}

export function isProductionRuntime(env = {}) {
  return String(env.NODE_ENV || "").toLowerCase() !== "test";
}

function readClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "";
}

function parseRateLimitMultiplier(env, key, fallback) {
  const raw = Number(env?.[key]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function getSecondaryLimit(baseLimit, multiplier, minimumExtra = 1) {
  if (!Number.isFinite(baseLimit)) return Number.MAX_SAFE_INTEGER;
  return Math.max(baseLimit + minimumExtra, Math.ceil(baseLimit * multiplier));
}

function getConfiguredSecondaryLimit(env, absoluteKey, multiplierKey, baseLimit, fallbackMultiplier, minimumExtra = 1) {
  const absolute = Number(env?.[absoluteKey]);
  if (Number.isFinite(absolute) && absolute > 0) return Math.floor(absolute);
  return getSecondaryLimit(baseLimit, parseRateLimitMultiplier(env, multiplierKey, fallbackMultiplier), minimumExtra);
}

async function peekNamedRateLimit({ key, periodKey, limit, resetAt, env }) {
  const retryAfter = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));

  if (!env.RATE_LIMITER) {
    // Fallback if DO is not bound
    return { allowed: true, remaining: limit, limit, retryAfter, count: 0, key, periodKey };
  }

  const id = env.RATE_LIMITER.idFromName(key);
  const stub = env.RATE_LIMITER.get(id);

  const res = await stub.fetch(`http://internal/?periodKey=${encodeURIComponent(periodKey)}&commit=false`);
  const { count } = await res.json();

  if (count >= limit) {
    return { allowed: false, remaining: 0, limit, retryAfter, count, key, periodKey };
  }

  return {
    allowed: true,
    remaining: limit - count,
    limit,
    retryAfter,
    count,
    key,
    periodKey,
  };
}

export async function peekUtilityRateLimit(deviceId, tier, env) {
  const limit = parsePositiveInteger(env?.UTILITY_DAILY_LIMIT, UTILITY_CHATS_PER_DAY);
  const { periodKey, resetAt } = getUtilityQuotaWindow(new Date(), limit);
  const identityKey = sanitizeRateLimitKeyPart(deviceId, "unknown");
  return peekNamedRateLimit({
    key: `${tier}-${identityKey}-utility`,
    periodKey,
    limit,
    resetAt,
    env,
  });
}

export async function peekSecondaryAuditRateLimits({ request, clientDeviceId, tier, isChat, isUtility = false, env }) {
  const utilityLimit = parsePositiveInteger(env?.UTILITY_DAILY_LIMIT, UTILITY_CHATS_PER_DAY);
  const { limit, periodKey, resetAt } = isUtility
    ? getUtilityQuotaWindow(new Date(), utilityLimit)
    : getQuotaWindow(tier, isChat);
  const type = isUtility ? "utility" : isChat ? "chat" : "audit";
  const deviceKey = sanitizeRateLimitKeyPart(clientDeviceId, "unknown-device");
  const ipKey = sanitizeRateLimitKeyPart(readClientIp(request), "unknown-ip");
  const deviceLimit = getConfiguredSecondaryLimit(
    env,
    "AUDIT_SECONDARY_DEVICE_LIMIT",
    "AUDIT_SECONDARY_DEVICE_LIMIT_MULTIPLIER",
    limit,
    2
  );
  const ipLimit = getConfiguredSecondaryLimit(
    env,
    "AUDIT_SECONDARY_IP_LIMIT",
    "AUDIT_SECONDARY_IP_LIMIT_MULTIPLIER",
    limit,
    10,
    5
  );

  return Promise.all([
    peekNamedRateLimit({
      key: `secondary-device-${tier}-${deviceKey}-${type}`,
      periodKey,
      limit: deviceLimit,
      resetAt,
      env,
    }),
    peekNamedRateLimit({
      key: `secondary-ip-${tier}-${ipKey}-${type}`,
      periodKey,
      limit: ipLimit,
      resetAt,
      env,
    }),
  ]);
}

export async function commitRateLimitSet(primaryRateResult, secondaryRateResults, env) {
  const committedPrimary = await commitRateLimit(primaryRateResult, env);
  await Promise.all((secondaryRateResults || []).map((result) => commitRateLimit(result, env)));
  return committedPrimary;
}

export async function reserveRateLimitSet(primaryRateResult, secondaryRateResults, env) {
  const reservedPrimary = await reserveRateLimit(primaryRateResult, env);
  if (!reservedPrimary.allowed) return reservedPrimary;

  for (const secondaryRateResult of secondaryRateResults || []) {
    const reservedSecondary = await reserveRateLimit(secondaryRateResult, env);
    if (!reservedSecondary.allowed) return reservedSecondary;
  }
  return reservedPrimary;
}

export async function reserveRateLimit(rateResult, env) {
  if (!env.RATE_LIMITER) return commitRateLimit(rateResult, env);

  const id = env.RATE_LIMITER.idFromName(rateResult.key);
  const stub = env.RATE_LIMITER.get(id);
  const url = new URL("http://internal/");
  url.searchParams.set("periodKey", rateResult.periodKey);
  url.searchParams.set("reserve", "true");
  url.searchParams.set("limit", String(rateResult.limit));

  const res = await stub.fetch(url.toString());
  const { count, allowed } = await res.json();
  const totalCount = Number(count || 0) + Math.max(0, Number(rateResult.priorUsageOffset) || 0);

  return {
    ...rateResult,
    allowed: allowed !== false && totalCount <= rateResult.limit,
    count: totalCount,
    remaining: Math.max(0, rateResult.limit - totalCount),
  };
}

export async function commitRateLimit(rateResult, env) {
  if (!env.RATE_LIMITER) {
    const newCount = rateResult.count + 1;
    return { ...rateResult, count: newCount, remaining: Math.max(0, rateResult.limit - newCount) };
  }

  const id = env.RATE_LIMITER.idFromName(rateResult.key);
  const stub = env.RATE_LIMITER.get(id);

  const res = await stub.fetch(`http://internal/?periodKey=${encodeURIComponent(rateResult.periodKey)}&commit=true`);
  const { count } = await res.json();
  const totalCount = count + Math.max(0, Number(rateResult.priorUsageOffset) || 0);

  return {
    ...rateResult,
    count: totalCount,
    remaining: Math.max(0, rateResult.limit - totalCount),
  };
}

export function getAiDailyTokenCap(env, tier) {
  const key = tier === "pro" ? "AI_DAILY_TOKEN_CAP_PRO" : "AI_DAILY_TOKEN_CAP_FREE";
  const parsed = Number(env?.[key]);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return AI_DAILY_TOKEN_CAPS[tier === "pro" ? "pro" : "free"];
}

export async function checkAiUsageAbuseGuard(env, { userId, tier, projectedPromptTokens }) {
  const limit = getAiDailyTokenCap(env, tier);
  if (!env?.DB || !userId || !limit) {
    return { allowed: true, limit, usedTokens: 0, projectedTokens: projectedPromptTokens || 0 };
  }

  const used = await loadAiUsageDailyTotalsForUser(env.DB, userId);
  const numericProjectedPromptTokens = Number(projectedPromptTokens);
  const projectedTokens = Number.isFinite(numericProjectedPromptTokens)
    ? Math.max(0, Math.round(numericProjectedPromptTokens))
    : 0;
  return {
    allowed: used.totalTokens + projectedTokens <= limit,
    limit,
    usedTokens: used.totalTokens,
    requestCount: used.requestCount,
    projectedTokens,
  };
}
