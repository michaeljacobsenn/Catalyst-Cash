import { resolveAuthenticatedActor } from "../lib/identitySession.js";

const TRIAL_PATH = "/api/trial/start";
const TRIAL_DURATION = "weekly";
const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_IDENTITY_LIMIT = 3;
const DEFAULT_IP_LIMIT = 12;

function json(payload, status, cors, buildHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: buildHeaders(cors, { "Content-Type": "application/json" }),
  });
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function sanitizeRateLimitKeyPart(value, fallback) {
  const normalized = String(value || "").trim();
  return (normalized || fallback).replace(/[^a-zA-Z0-9_.:@-]/g, "_").slice(0, 160);
}

function readClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  return forwarded ? forwarded.split(",")[0].trim() : "";
}

async function readRateCount(env, key, periodKey, commit) {
  if (!env?.RATE_LIMITER) return 0;
  const id = env.RATE_LIMITER.idFromName(key);
  const stub = env.RATE_LIMITER.get(id);
  const response = await stub.fetch(
    `http://internal/?periodKey=${encodeURIComponent(periodKey)}&commit=${commit ? "true" : "false"}`
  );
  const payload = await response.json();
  return Number(payload?.count || 0);
}

async function enforceTrialRateLimit(request, env, identity, action) {
  if (!env?.RATE_LIMITER) return { allowed: true };
  const windowMs = parsePositiveInteger(env.TRIAL_RATE_LIMIT_WINDOW_MS, RATE_LIMIT_WINDOW_MS);
  const window = Math.floor(Date.now() / windowMs);
  const periodKey = `trial-${action}:${window}`;
  const retryAfter = Math.max(1, Math.ceil((((window + 1) * windowMs) - Date.now()) / 1000));
  const statusCheck = action === "status";
  const checks = [
    {
      key: `trial-${action}-identity-${sanitizeRateLimitKeyPart(identity.actorId, "unknown-identity")}`,
      limit: parsePositiveInteger(
        statusCheck ? env.TRIAL_STATUS_IDENTITY_RATE_LIMIT : env.TRIAL_IDENTITY_RATE_LIMIT,
        statusCheck ? 30 : DEFAULT_IDENTITY_LIMIT
      ),
    },
    {
      key: `trial-${action}-ip-${sanitizeRateLimitKeyPart(readClientIp(request), "unknown-ip")}`,
      limit: parsePositiveInteger(
        statusCheck ? env.TRIAL_STATUS_IP_RATE_LIMIT : env.TRIAL_IP_RATE_LIMIT,
        statusCheck ? 120 : DEFAULT_IP_LIMIT
      ),
    },
  ];

  for (const check of checks) {
    if (await readRateCount(env, check.key, periodKey, false) >= check.limit) {
      return { allowed: false, retryAfter };
    }
  }
  await Promise.all(checks.map((check) => readRateCount(env, check.key, periodKey, true)));
  return { allowed: true };
}

function getEntitlementId(env) {
  return String(env.REVENUECAT_ENTITLEMENT_ID || "Catalyst Cash Pro").trim();
}

async function readExistingGrant(db, identity) {
  return db.prepare(
    `SELECT status, granted_at, expires_at
       FROM trial_grants
      WHERE actor_id = ? OR revenuecat_app_user_id = ? OR device_key_fingerprint = ?
      LIMIT 1`
  ).bind(identity.actorId, identity.revenueCatAppUserId, identity.activeDeviceKeyFingerprint).first();
}

function entitlementWasEverPresent(subscriber, entitlementId) {
  return Boolean(subscriber?.entitlements?.[entitlementId]);
}

async function fetchRevenueCatSubscriber(appUserId, env, fetchWithTimeout) {
  const response = await fetchWithTimeout(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${env.RC_API_KEY}`,
      },
    },
    8_000
  );
  if (!response.ok) throw new Error(`subscriber lookup failed (${response.status})`);
  return response.json();
}

async function grantPromotionalTrial(appUserId, env, fetchWithTimeout) {
  const response = await fetchWithTimeout(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}/entitlements/${encodeURIComponent(getEntitlementId(env))}/promotional`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${env.RC_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ duration: TRIAL_DURATION }),
    },
    8_000
  );
  if (!response.ok) throw new Error(`promotional grant failed (${response.status})`);
}

function ineligible(reason, cors, buildHeaders, extra = {}) {
  return json({ ok: true, eligible: false, reason, ...extra }, 200, cors, buildHeaders);
}

export async function handleTrialRoute({
  request,
  url,
  env,
  cors,
  buildHeaders,
  fetchWithTimeout,
  resolveActor = resolveAuthenticatedActor,
  now = () => new Date(),
}) {
  if (url.pathname !== TRIAL_PATH) return null;
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405, cors, buildHeaders);
  }
  if (!env.DB || !env.RC_API_KEY) {
    return json({ error: "Trial service is not configured" }, 503, cors, buildHeaders);
  }

  const identity = await resolveActor(request, env.DB, env).catch(() => null);
  if (!identity?.actorId || !identity.revenueCatAppUserId || !identity.activeDeviceKeyFingerprint) {
    return json({ error: "Invalid or missing identity session" }, 401, cors, buildHeaders);
  }

  const body = await request.json().catch(() => ({}));
  const action = body?.action === "status" ? "status" : "start";
  const existing = await readExistingGrant(env.DB, identity);
  if (existing) {
    return ineligible("already_claimed", cors, buildHeaders, {
      trialEndsAt: existing.expires_at || null,
    });
  }

  const rateLimit = await enforceTrialRateLimit(request, env, identity, action);
  if (!rateLimit.allowed) {
    return json({ error: "Too many trial requests", retryAfter: rateLimit.retryAfter }, 429, cors, buildHeaders);
  }

  let subscriber;
  try {
    subscriber = await fetchRevenueCatSubscriber(identity.revenueCatAppUserId, env, fetchWithTimeout);
  } catch {
    return json({ error: "Unable to verify trial eligibility" }, 502, cors, buildHeaders);
  }
  if (entitlementWasEverPresent(subscriber?.subscriber, getEntitlementId(env))) {
    return ineligible("existing_pro_history", cors, buildHeaders);
  }
  if (action === "status") {
    return json({ ok: true, eligible: true }, 200, cors, buildHeaders);
  }

  const requestedAt = now();
  const expiresAt = new Date(requestedAt.getTime() + TRIAL_DURATION_MS).toISOString();
  const reservation = await env.DB.prepare(
    `INSERT OR IGNORE INTO trial_grants
      (actor_id, revenuecat_app_user_id, device_key_fingerprint, status, requested_at, expires_at)
     VALUES (?, ?, ?, 'granting', ?, ?)`
  ).bind(
    identity.actorId,
    identity.revenueCatAppUserId,
    identity.activeDeviceKeyFingerprint,
    requestedAt.toISOString(),
    expiresAt
  ).run();
  if (Number(reservation?.meta?.changes ?? reservation?.changes ?? 0) !== 1) {
    return ineligible("already_claimed", cors, buildHeaders);
  }

  try {
    await grantPromotionalTrial(identity.revenueCatAppUserId, env, fetchWithTimeout);
    await env.DB.prepare(
      `UPDATE trial_grants
          SET status = 'granted', granted_at = ?, expires_at = ?
        WHERE actor_id = ? AND status = 'granting'`
    ).bind(requestedAt.toISOString(), expiresAt, identity.actorId).run();
  } catch {
    await env.DB.prepare(
      "DELETE FROM trial_grants WHERE actor_id = ? AND status = 'granting'"
    ).bind(identity.actorId).run().catch(() => null);
    return json({ error: "Unable to start trial" }, 502, cors, buildHeaders);
  }

  return json({ ok: true, eligible: false, started: true, trialEndsAt: expiresAt }, 201, cors, buildHeaders);
}

export { TRIAL_DURATION, TRIAL_DURATION_MS };
