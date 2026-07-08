// REFERRAL ROUTES — Catalyst Cash Worker
//
// POST /referral/redeem   — Store a pending referral redemption
// POST /referral/confirm  — Confirm redemption after purchase verification
// GET  /referral/stats    — Get referral stats for a device
// POST /referral/register — Register a device's referral code

import { buildHeaders, corsHeaders, fetchWithTimeout } from "../lib/http.js";
import { resolveAuthenticatedActor } from "../lib/identitySession.js";
import { workerLog } from "../lib/observability.js";
import { isReferralIdentityRequired } from "../lib/runtimeConfig.js";
import { fetchRevenueCatSubscriber, getConfiguredEntitlementId } from "../lib/revenueCat.js";
import { getRevenueCatAppUserId } from "../lib/requestIdentity.js";
import { isRevenueCatEntitlementActive } from "../lib/quota.js";

const REFERRAL_CONFIRMATION_WINDOW_DAYS = 30;
const REFERRAL_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_REFERRAL_IDENTITY_LIMIT = 10;
const DEFAULT_REFERRAL_IP_LIMIT = 50;
const REFERRAL_APP_STORE_APP_ID = "6759579655";
const REFERRAL_REDEEM_URL_BASE = `https://apps.apple.com/redeem?ctx=offercodes&id=${REFERRAL_APP_STORE_APP_ID}&code=`;
const REFERRAL_OFFER_PLANS = new Set(["monthly", "annual"]);
// Referrer-side lifetime ceiling on minted reward months. 12 × $12.99 ≈ $156 gross
// (~7× the ~$22 referral CAC) — generous enough that no legitimate referrer hits it
// in year one, tight enough that a farming loop is bounded. Enforced at accrual in
// queueReferralRewards; see docs/proposals/2026-07-08-referral-reward-cap.md.
const MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT = 12;

const REFERRAL_TABLE_INIT = `
  CREATE TABLE IF NOT EXISTS referrals (
    code TEXT PRIMARY KEY,
    owner_device_id TEXT NOT NULL,
    owner_actor_id TEXT,
    owner_revenuecat_app_user_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS referral_redemptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    referee_device_id TEXT NOT NULL,
    referee_actor_id TEXT,
    referee_revenuecat_app_user_id TEXT,
    referee_code TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    redeemed_at TEXT NOT NULL DEFAULT (datetime('now')),
    confirmed_at TEXT,
    confirmed_revenuecat_app_user_id TEXT,
    UNIQUE(referee_device_id)
  );
  CREATE TABLE IF NOT EXISTS referral_rewards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    redemption_id INTEGER NOT NULL,
    beneficiary_role TEXT NOT NULL,
    beneficiary_actor_id TEXT,
    beneficiary_revenuecat_app_user_id TEXT,
    status TEXT NOT NULL DEFAULT 'earned',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    granted_at TEXT,
    UNIQUE(redemption_id, beneficiary_role)
  );
  CREATE TABLE IF NOT EXISTS referral_offer_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    plan TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'available',
    issued_to_actor_id TEXT,
    issued_to_rc_app_user_id TEXT,
    redemption_id INTEGER,
    issued_at TEXT,
    redeemed_at TEXT
  );
`;

let _tableInitialized = false;

async function ensureTables(db) {
  if (_tableInitialized) return;
  try {
    await db.exec(REFERRAL_TABLE_INIT);
  } catch { /* table creation is best-effort; migrations below handle existing DBs */ }

  const migrations = [
    "ALTER TABLE referrals ADD COLUMN owner_actor_id TEXT",
    "ALTER TABLE referrals ADD COLUMN owner_revenuecat_app_user_id TEXT",
    "ALTER TABLE referral_redemptions ADD COLUMN referee_actor_id TEXT",
    "ALTER TABLE referral_redemptions ADD COLUMN referee_revenuecat_app_user_id TEXT",
    "ALTER TABLE referral_redemptions ADD COLUMN confirmed_revenuecat_app_user_id TEXT",
    "ALTER TABLE referral_redemptions ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'",
    "ALTER TABLE referral_redemptions ADD COLUMN confirmed_at TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_redemptions_referee_actor ON referral_redemptions(referee_actor_id) WHERE referee_actor_id IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_redemptions_referee_rc ON referral_redemptions(referee_revenuecat_app_user_id) WHERE referee_revenuecat_app_user_id IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_referral_redemptions_code_status ON referral_redemptions(code, status)",
    "CREATE INDEX IF NOT EXISTS idx_referrals_owner_actor ON referrals(owner_actor_id)",
    "CREATE INDEX IF NOT EXISTS idx_referrals_owner_rc ON referrals(owner_revenuecat_app_user_id)",
    "CREATE INDEX IF NOT EXISTS idx_referral_rewards_actor_status ON referral_rewards(beneficiary_actor_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_referral_rewards_rc_status ON referral_rewards(beneficiary_revenuecat_app_user_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_referral_offer_codes_plan_status ON referral_offer_codes(plan, status, id)",
    "CREATE INDEX IF NOT EXISTS idx_referral_offer_codes_issued_rc ON referral_offer_codes(issued_to_rc_app_user_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_referral_offer_codes_redemption ON referral_offer_codes(redemption_id, status)",
  ];

  for (const migration of migrations) {
    try {
      await db.exec(migration);
    } catch { /* already applied or unsupported in older local test DBs */ }
  }
  _tableInitialized = true;
}

function json(data, status = 200, cors = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: buildHeaders(cors, { "Content-Type": "application/json" }),
  });
}

function rateLimitedJson(rateLimit, cors = "*") {
  return new Response(JSON.stringify({ error: "rate_limited" }), {
    status: 429,
    headers: buildHeaders(cors, {
      "Content-Type": "application/json",
      "Retry-After": String(rateLimit.retryAfter),
      "X-RateLimit-Limit": String(rateLimit.limit),
    }),
  });
}

/**
 * Verify a device has an active Pro entitlement via RevenueCat.
 * Returns true if the user has made a real purchase.
 */
function normalizeId(value) {
  const normalized = String(value || "").trim();
  return normalized || null;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeRewardPlan(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "yearly") return "annual";
  return REFERRAL_OFFER_PLANS.has(normalized) ? normalized : "monthly";
}

function buildOfferCodePayload(row) {
  if (!row?.code) return null;
  const code = String(row.code).trim();
  return {
    offerCode: code,
    plan: normalizeRewardPlan(row.plan),
    redeemUrl: `${REFERRAL_REDEEM_URL_BASE}${encodeURIComponent(code)}`,
  };
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function sanitizeRateLimitKeyPart(value, fallback = "unknown") {
  const normalized = String(value || "").trim();
  if (!normalized) return fallback;
  return normalized.replace(/[^a-zA-Z0-9_.:@-]/g, "_").slice(0, 160);
}

function readClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "";
}

function getReferralIdentityFromRequest(request, body = {}, authenticatedActor = null) {
  const allowLegacyBodyIdentity = !authenticatedActor && String(body?.allowLegacyBodyIdentity || "") === "test";
  return {
    deviceId: normalizeId(body?.deviceId) || normalizeId(request.headers.get("X-Device-ID")),
    actorId: normalizeId(authenticatedActor?.actorId) || (allowLegacyBodyIdentity ? normalizeId(body?.actorId) : null),
    revenueCatAppUserId:
      normalizeId(authenticatedActor?.revenueCatAppUserId) ||
      (allowLegacyBodyIdentity
        ? normalizeId(body?.revenueCatAppUserId) || normalizeId(getRevenueCatAppUserId(request))
        : null),
  };
}

function getReferralRateIdentity(identity) {
  return identity.actorId || identity.revenueCatAppUserId || identity.deviceId || "unknown-identity";
}

async function getIssuedReferralOfferCode(db, identity) {
  return db.prepare(
    `SELECT code, plan, status, redemption_id
      FROM referral_offer_codes
      WHERE status = 'issued'
        AND (issued_to_actor_id = ? OR issued_to_rc_app_user_id = ?)
      ORDER BY issued_at ASC, id ASC
      LIMIT 1`
  ).bind(identity.actorId, identity.revenueCatAppUserId).first();
}

async function getLatestReferralOfferCode(db, identity) {
  return db.prepare(
    `SELECT code, plan, status, redemption_id
      FROM referral_offer_codes
      WHERE status IN ('issued', 'redeemed')
        AND (issued_to_actor_id = ? OR issued_to_rc_app_user_id = ?)
      ORDER BY issued_at DESC, id DESC
      LIMIT 1`
  ).bind(identity.actorId, identity.revenueCatAppUserId).first();
}

async function updateRewardStatus(db, id, nextStatus, currentStatus) {
  const result = await db.prepare(
    "UPDATE referral_rewards SET status = ? WHERE id = ? AND status = ?"
  ).bind(nextStatus, id, currentStatus).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 1);
}

async function allocateReferralOfferCode(db, reward, identity, plan) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = await db.prepare(
      `SELECT id, code, plan
        FROM referral_offer_codes
        WHERE plan = ? AND status = 'available'
        ORDER BY id ASC
        LIMIT 1`
    ).bind(plan).first();
    if (!code) return null;

    const claimed = await db.prepare(
      `UPDATE referral_offer_codes
          SET status = 'issued',
              issued_to_actor_id = ?,
              issued_to_rc_app_user_id = ?,
              redemption_id = ?,
              issued_at = datetime('now')
        WHERE id = ? AND status = 'available'`
    ).bind(identity.actorId, identity.revenueCatAppUserId, reward.redemption_id, code.id).run();
    if (Number(claimed?.meta?.changes ?? claimed?.changes ?? 1) > 0) {
      return code;
    }
  }
  return null;
}

async function readReferralRateCount(env, key, periodKey) {
  if (!env?.RATE_LIMITER) return 0;
  const id = env.RATE_LIMITER.idFromName(key);
  const stub = env.RATE_LIMITER.get(id);
  const response = await stub.fetch(`http://internal/?periodKey=${encodeURIComponent(periodKey)}&commit=false`);
  const payload = await response.json();
  return Number(payload?.count || 0);
}

async function commitReferralRateCount(env, key, periodKey) {
  if (!env?.RATE_LIMITER) return 0;
  const id = env.RATE_LIMITER.idFromName(key);
  const stub = env.RATE_LIMITER.get(id);
  const response = await stub.fetch(`http://internal/?periodKey=${encodeURIComponent(periodKey)}&commit=true`);
  const payload = await response.json();
  return Number(payload?.count || 0);
}

async function enforceReferralRateLimit(request, env, action, identity) {
  if (!env?.RATE_LIMITER) return { allowed: true };

  const windowMs = parsePositiveInteger(env?.REFERRAL_RATE_LIMIT_WINDOW_MS, REFERRAL_RATE_LIMIT_WINDOW_MS);
  const now = Date.now();
  const periodKey = `referral:${action}:${Math.floor(now / windowMs)}`;
  const resetAt = (Math.floor(now / windowMs) + 1) * windowMs;
  const retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
  const defaultLimit = DEFAULT_REFERRAL_IDENTITY_LIMIT;
  const identityLimit = parsePositiveInteger(
    env?.[`REFERRAL_${action.toUpperCase()}_IDENTITY_LIMIT`] || env?.REFERRAL_IDENTITY_LIMIT,
    defaultLimit
  );
  const ipLimit = parsePositiveInteger(
    env?.[`REFERRAL_${action.toUpperCase()}_IP_LIMIT`] || env?.REFERRAL_IP_LIMIT,
    DEFAULT_REFERRAL_IP_LIMIT
  );
  const identityKey = sanitizeRateLimitKeyPart(getReferralRateIdentity(identity), "unknown-identity");
  const ipKey = sanitizeRateLimitKeyPart(readClientIp(request), "unknown-ip");
  const checks = [
    { key: `referral-${action}-identity-${identityKey}`, limit: identityLimit },
    { key: `referral-${action}-ip-${ipKey}`, limit: ipLimit },
  ];

  for (const check of checks) {
    const count = await readReferralRateCount(env, check.key, periodKey);
    if (count >= check.limit) {
      return {
        allowed: false,
        limit: check.limit,
        retryAfter,
      };
    }
  }

  await Promise.all(checks.map((check) => commitReferralRateCount(env, check.key, periodKey)));
  return { allowed: true };
}

function buildIdentityLookup(identity, columns) {
  const clauses = [];
  const values = [];
  const hasProtectedIdentity = Boolean(identity.actorId || identity.revenueCatAppUserId);
  if (!hasProtectedIdentity && identity.deviceId && columns.deviceId) {
    clauses.push(`${columns.deviceId} = ?`);
    values.push(identity.deviceId);
  }
  if (identity.actorId && columns.actorId) {
    clauses.push(`${columns.actorId} = ?`);
    values.push(identity.actorId);
  }
  if (identity.revenueCatAppUserId && columns.revenueCatAppUserId) {
    clauses.push(`${columns.revenueCatAppUserId} = ?`);
    values.push(identity.revenueCatAppUserId);
  }
  return { where: clauses.length ? clauses.join(" OR ") : "1 = 0", values };
}

function identitiesOverlap(a, b) {
  const hasComparableProtectedIdentity = Boolean(
    (a.actorId && b.actorId) ||
    (a.revenueCatAppUserId && b.revenueCatAppUserId)
  );
  const protectedIdentityMatches = Boolean(
    (a.actorId && b.actorId && a.actorId === b.actorId) ||
    (a.revenueCatAppUserId && b.revenueCatAppUserId && a.revenueCatAppUserId === b.revenueCatAppUserId)
  );
  if (hasComparableProtectedIdentity) return protectedIdentityMatches;
  return Boolean(a.deviceId && b.deviceId && a.deviceId === b.deviceId);
}

function getEntitlement(subscriber, entitlementId) {
  const entitlements = subscriber?.entitlements || {};
  return (
    entitlements[entitlementId] ||
    entitlements.pro ||
    entitlements.Pro ||
    entitlements["catalyst-pro"] ||
    null
  );
}

function isEntitlementActive(entitlement, now = new Date()) {
  if (!entitlement) return false;
  if (!entitlement.expires_date) return true;
  const expiresAt = Date.parse(entitlement.expires_date);
  return Number.isFinite(expiresAt) && expiresAt >= now.getTime();
}

function getEntitlementPurchaseDate(entitlement) {
  return (
    normalizeId(entitlement?.purchase_date) ||
    normalizeId(entitlement?.latest_purchase_date) ||
    normalizeId(entitlement?.original_purchase_date) ||
    null
  );
}

function isPurchaseAfterRedemption(purchaseDate, redeemedAt) {
  const purchasedAtMs = Date.parse(String(purchaseDate || ""));
  const redeemedAtMs = Date.parse(String(redeemedAt || "").replace(" ", "T") + "Z");
  if (!Number.isFinite(purchasedAtMs) || !Number.isFinite(redeemedAtMs)) return false;
  return purchasedAtMs + 60_000 >= redeemedAtMs;
}

function isWithinConfirmationWindow(redeemedAt, now = new Date()) {
  const redeemedAtMs = Date.parse(String(redeemedAt || "").replace(" ", "T") + "Z");
  if (!Number.isFinite(redeemedAtMs)) return false;
  return now.getTime() - redeemedAtMs <= REFERRAL_CONFIRMATION_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

function isRealPurchaseProduct(productId, purchase = null) {
  const normalizedProductId = normalizeId(productId) || "";
  const isPromotional = purchase?.store === "promotional" || normalizedProductId.startsWith("rc_promo_");
  return Boolean(normalizedProductId && !isPromotional && (
    normalizedProductId.includes("monthly") ||
    normalizedProductId.includes("yearly") ||
    normalizedProductId.includes("annual") ||
    normalizedProductId.includes("lifetime")
  ));
}

function hasRealPurchaseHistory(subscriber) {
  const subscriptions = subscriber?.subscriptions || {};
  for (const [productId, subscription] of Object.entries(subscriptions)) {
    if (isRealPurchaseProduct(productId, subscription)) return true;
  }

  const nonSubscriptions = subscriber?.non_subscriptions || {};
  for (const [productId, purchases] of Object.entries(nonSubscriptions)) {
    const purchaseList = Array.isArray(purchases) ? purchases : [purchases];
    if (purchaseList.some((purchase) => isRealPurchaseProduct(productId, purchase))) return true;
  }

  const entitlements = subscriber?.entitlements || {};
  return Object.values(entitlements).some((entitlement) => {
    const productId = entitlement?.product_identifier || entitlement?.product_id;
    const subscription = subscriptions[productId] || null;
    return isRealPurchaseProduct(productId, subscription);
  });
}

/**
 * Verify a RevenueCat subscriber has an active Pro entitlement.
 * Returns true only for app-user ids RevenueCat knows about.
 */
async function verifyPurchase(identity, env, redeemedAt) {
  if (!env.REVENUECAT_SECRET_KEY) {
    workerLog(env, "warn", "referral", "No REVENUECAT_SECRET_KEY — skipping purchase verification");
    return { verified: false };
  }

  try {
    const appUserId = identity.revenueCatAppUserId;
    if (!appUserId) return { verified: false };
    const data = await fetchRevenueCatSubscriber(appUserId, env, { cacheTtlSeconds: 60 });
    const entitlementId = getConfiguredEntitlementId(env);
    const pro = getEntitlement(data?.subscriber, entitlementId);
    const active = data?.subscriber?.entitlements?.[entitlementId]
      ? isRevenueCatEntitlementActive(data?.subscriber, entitlementId)
      : isEntitlementActive(pro);
    if (!pro || !active) return { verified: false };
    const purchaseDate = getEntitlementPurchaseDate(pro);
    if (!isPurchaseAfterRedemption(purchaseDate, redeemedAt)) return { verified: false };

    // Must be attached to a real subscription product, not a manual local flag.
    const productId = pro.product_identifier || "";
    const subscription = data?.subscriber?.subscriptions?.[productId] || null;
    return isRealPurchaseProduct(productId, subscription) ? { verified: true, productId } : { verified: false };
  } catch (err) {
    workerLog(env, "error", "referral", `RevenueCat verification failed: ${err.message}`);
    return { verified: false };
  }
}

async function grantPromotionalMonth(appUserId, env) {
  const entitlementId = getConfiguredEntitlementId(env);
  const response = await fetchWithTimeout(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}/entitlements/${encodeURIComponent(entitlementId)}/promotional`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${env.REVENUECAT_SECRET_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ duration: "monthly" }),
    },
    8_000
  );
  if (!response.ok) {
    throw new Error(`RevenueCat promotional grant failed (${response.status})`);
  }
}

async function processEarnedReward(identity, env, options = {}) {
  if (!env.DB || !identity.revenueCatAppUserId) {
    return { status: "unavailable" };
  }

  const plan = normalizeRewardPlan(options.plan);
  const planExplicit = options.planExplicit === true;
  const issuedCode = await getIssuedReferralOfferCode(env.DB, identity);
  if (issuedCode) {
    return { status: "code_issued", ...buildOfferCodePayload(issuedCode) };
  }

  const reward = await env.DB.prepare(
    `SELECT id, redemption_id FROM referral_rewards
      WHERE status = 'earned'
        AND (beneficiary_actor_id = ? OR beneficiary_revenuecat_app_user_id = ?)
      ORDER BY created_at ASC
      LIMIT 1`
  ).bind(identity.actorId, identity.revenueCatAppUserId).first();
  if (!reward) return { status: "none" };

  const rewardClaimed = await updateRewardStatus(env.DB, reward.id, "granting", "earned");
  if (rewardClaimed === 0) {
    const issuedAfterRace = await getIssuedReferralOfferCode(env.DB, identity);
    if (issuedAfterRace) return { status: "code_issued", ...buildOfferCodePayload(issuedAfterRace) };
    return { status: "already_processing" };
  }

  try {
    const code = await allocateReferralOfferCode(env.DB, reward, identity, plan);
    if (code) {
      const moved = await updateRewardStatus(env.DB, reward.id, "code_issued", "granting");
      if (moved === 0) {
        await env.DB.prepare(
          "UPDATE referral_offer_codes SET status = 'void' WHERE id = ? AND status = 'issued'"
        ).bind(code.id).run();
        return { status: "already_processing" };
      }
      return { status: "code_issued", ...buildOfferCodePayload(code) };
    }

    if (planExplicit) {
      await updateRewardStatus(env.DB, reward.id, "earned", "granting");
      return { status: "unavailable", plan };
    }

    if (!env.REVENUECAT_SECRET_KEY) {
      await updateRewardStatus(env.DB, reward.id, "earned", "granting");
      return { status: "unavailable" };
    }

    const subscriber = await fetchRevenueCatSubscriber(identity.revenueCatAppUserId, env, { cacheTtlSeconds: 60 });
    const entitlementId = getConfiguredEntitlementId(env);
    const revenueCatSubscriber = subscriber?.subscriber;
    if (!hasRealPurchaseHistory(revenueCatSubscriber)) {
      await updateRewardStatus(env.DB, reward.id, "earned", "granting");
      return { status: "awaiting_conversion" };
    }

    if (isRevenueCatEntitlementActive(revenueCatSubscriber, entitlementId)) {
      await updateRewardStatus(env.DB, reward.id, "earned", "granting");
      return { status: "banked" };
    }

    await grantPromotionalMonth(identity.revenueCatAppUserId, env);
    await env.DB.prepare(
      "UPDATE referral_rewards SET status = 'granted', granted_at = datetime('now') WHERE id = ? AND status = 'granting'"
    ).bind(reward.id).run();
    return { status: "granted" };
  } catch (error) {
    await updateRewardStatus(env.DB, reward.id, "earned", "granting");
    throw error;
  }
}

async function queueReferralRewards(db, redemption, referrer, env) {
  const referrerActorId = referrer?.owner_actor_id || null;
  const referrerRevenueCatAppUserId = referrer?.owner_revenuecat_app_user_id || null;

  // Referrer-side cap, enforced at accrual so liability never banks past the ceiling
  // (leaves processEarnedReward's grant-time state machine untouched). Counts the
  // referrer's existing rewards across every non-void status, per identity regardless
  // of role, using the same actor-or-RC lookup as handleStats. A referrer with both
  // ids NULL (never re-registered) can't be counted and escapes the cap — a
  // pre-existing identity gap, unchanged here. NOTE: COUNT + INSERT is not atomic on
  // D1 (no transaction), so a concurrent confirm can overshoot by one — acceptable at
  // current volume.
  let referrerAtCap = false;
  if (referrerActorId || referrerRevenueCatAppUserId) {
    const rewardCountRow = await db.prepare(
      `SELECT COUNT(*) as cnt FROM referral_rewards
        WHERE status IN ('earned', 'granting', 'code_issued', 'granted')
          AND (beneficiary_actor_id = ? OR beneficiary_revenuecat_app_user_id = ?)`
    ).bind(referrerActorId, referrerRevenueCatAppUserId).first();
    referrerAtCap = Number(rewardCountRow?.cnt || 0) >= MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT;
  }

  if (referrerAtCap) {
    workerLog(
      env,
      "info",
      "referral",
      `Referrer at reward cap (${MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT}); minting referee-only reward for redemption ${redemption.id}`
    );
  } else {
    await db.prepare(
      "INSERT OR IGNORE INTO referral_rewards (redemption_id, beneficiary_role, beneficiary_actor_id, beneficiary_revenuecat_app_user_id) VALUES (?, 'referrer', ?, ?)"
    ).bind(redemption.id, referrerActorId, referrerRevenueCatAppUserId).run();
  }

  await db.prepare(
    "INSERT OR IGNORE INTO referral_rewards (redemption_id, beneficiary_role, beneficiary_actor_id, beneficiary_revenuecat_app_user_id) VALUES (?, 'referee', ?, ?)"
  ).bind(redemption.id, redemption.referee_actor_id || null, redemption.referee_revenuecat_app_user_id || null).run();
}

/**
 * POST /referral/register
 * Register a referral code for a device. Called on first app boot.
 */
async function handleRegister(request, env, cors, authenticatedActor) {
  const body = await request.json().catch(() => null);
  const code = normalizeCode(body?.code);
  const identity = getReferralIdentityFromRequest(
    request,
    { ...body, allowLegacyBodyIdentity: env.NODE_ENV === "test" ? "test" : "" },
    authenticatedActor
  );
  const { deviceId, actorId, revenueCatAppUserId } = identity;

  if (!code || !deviceId) return json({ error: "Missing code or deviceId" }, 400, cors);
  if (!/^CC-[A-Z0-9]{6}$/.test(code)) return json({ error: "Invalid code format" }, 400, cors);

  const rateLimit = await enforceReferralRateLimit(request, env, "register", identity);
  if (!rateLimit.allowed) return rateLimitedJson(rateLimit, cors);

  const db = env.DB;
  if (!db) return json({ error: "Service unavailable" }, 503, cors);

  await ensureTables(db);

  // Check if code already exists
  const existing = await db.prepare(
    "SELECT code, owner_device_id, owner_actor_id, owner_revenuecat_app_user_id FROM referrals WHERE code = ?"
  ).bind(code).first();
  if (existing) {
    const existingIdentity = {
      deviceId: existing.owner_device_id,
      actorId: existing.owner_actor_id,
      revenueCatAppUserId: existing.owner_revenuecat_app_user_id,
    };
    if (identitiesOverlap(identity, existingIdentity)) {
      await db.prepare(
        "UPDATE referrals SET owner_actor_id = COALESCE(owner_actor_id, ?), owner_revenuecat_app_user_id = COALESCE(owner_revenuecat_app_user_id, ?) WHERE code = ?"
      ).bind(actorId, revenueCatAppUserId, code).run();
      await db.prepare(
        `UPDATE referral_rewards
            SET beneficiary_actor_id = COALESCE(beneficiary_actor_id, ?),
                beneficiary_revenuecat_app_user_id = COALESCE(beneficiary_revenuecat_app_user_id, ?)
          WHERE beneficiary_role = 'referrer'
            AND redemption_id IN (SELECT id FROM referral_redemptions WHERE code = ?)`
      ).bind(actorId, revenueCatAppUserId, code).run();
      return json({ ok: true, status: "already_registered" }, 200, cors);
    }
    // Code collision (extremely unlikely) — ask client to regenerate
    return json({ error: "Code already taken", retryable: true }, 409, cors);
  }

  await db.prepare(
    "INSERT INTO referrals (code, owner_device_id, owner_actor_id, owner_revenuecat_app_user_id) VALUES (?, ?, ?, ?)"
  ).bind(code, deviceId, actorId, revenueCatAppUserId).run();
  workerLog(env, "info", "referral", `Registered code ${code} for device ${deviceId.slice(0, 8)}...`);
  return json({ ok: true, status: "registered" }, 201, cors);
}

/**
 * POST /referral/redeem
 * Store a PENDING referral redemption. Benefits are not granted until confirmed.
 */
async function handleRedeem(request, env, cors, authenticatedActor) {
  const body = await request.json().catch(() => null);
  const code = normalizeCode(body?.code);
  const identity = getReferralIdentityFromRequest(
    request,
    { ...body, allowLegacyBodyIdentity: env.NODE_ENV === "test" ? "test" : "" },
    authenticatedActor
  );
  const { deviceId, actorId, revenueCatAppUserId } = identity;
  const refereeCode = normalizeCode(body?.refereeCode);

  if (!code || !deviceId) return json({ error: "Missing code or deviceId" }, 400, cors);
  if (!/^CC-[A-Z0-9]{6}$/.test(code)) return json({ error: "Invalid referral code format" }, 400, cors);

  const rateLimit = await enforceReferralRateLimit(request, env, "redeem", identity);
  if (!rateLimit.allowed) return rateLimitedJson(rateLimit, cors);

  const db = env.DB;
  if (!db) return json({ error: "Service unavailable" }, 503, cors);

  await ensureTables(db);

  // Check if the code exists and get the owner
  const referral = await db.prepare(
    "SELECT code, owner_device_id, owner_actor_id, owner_revenuecat_app_user_id FROM referrals WHERE code = ?"
  ).bind(code).first();
  if (!referral) return json({ error: "Referral code not found" }, 404, cors);

  // Prevent self-referral
  if (refereeCode === code || identitiesOverlap(identity, {
    deviceId: referral.owner_device_id,
    actorId: referral.owner_actor_id,
    revenueCatAppUserId: referral.owner_revenuecat_app_user_id,
  })) {
    return json({ error: "You can't use your own referral code" }, 400, cors);
  }

  // Check if this device already redeemed any referral
  const lookup = buildIdentityLookup(identity, {
    deviceId: "referee_device_id",
    actorId: "referee_actor_id",
    revenueCatAppUserId: "referee_revenuecat_app_user_id",
  });
  const existing = await db.prepare(
    `SELECT id, status FROM referral_redemptions WHERE ${lookup.where} LIMIT 1`
  ).bind(...lookup.values).first();
  if (existing) {
    return json({
      ok: true,
      status: existing.status,
      alreadyRedeemed: true,
      message: existing.status === "pending"
        ? "Referral saved. It will qualify after your first eligible Pro purchase."
        : "Referral already confirmed.",
    }, 200, cors);
  }

  // Record the redemption as PENDING
  await db.prepare(
    "INSERT INTO referral_redemptions (code, referee_device_id, referee_actor_id, referee_revenuecat_app_user_id, referee_code, status) VALUES (?, ?, ?, ?, ?, 'pending')"
  ).bind(code, deviceId, actorId, revenueCatAppUserId, refereeCode || null).run();

  workerLog(env, "info", "referral", `Code ${code} redeemed (pending) by device ${deviceId.slice(0, 8)}...`);

  return json({
    ok: true,
    status: "pending",
    message: "Referral saved. It will qualify after your first eligible Pro purchase.",
    referrerDeviceId: referral.owner_device_id,
  }, 200, cors);
}

/**
 * POST /referral/confirm
 * Called after a purchase is detected. Verifies the purchase via RevenueCat
 * and promotes the redemption from pending → confirmed.
 */
async function handleConfirm(request, env, cors, authenticatedActor) {
  const body = await request.json().catch(() => null);
  const identity = getReferralIdentityFromRequest(
    request,
    { ...body, allowLegacyBodyIdentity: env.NODE_ENV === "test" ? "test" : "" },
    authenticatedActor
  );
  const { deviceId, actorId, revenueCatAppUserId } = identity;

  if (!deviceId) return json({ error: "Missing deviceId" }, 400, cors);

  const db = env.DB;
  if (!db) return json({ error: "Service unavailable" }, 503, cors);

  await ensureTables(db);

  // Find pending redemption for this device
  const lookup = buildIdentityLookup(identity, {
    deviceId: "referee_device_id",
    actorId: "referee_actor_id",
    revenueCatAppUserId: "referee_revenuecat_app_user_id",
  });
  const redemption = await db.prepare(
    `SELECT id, code, status, redeemed_at, referee_actor_id, referee_revenuecat_app_user_id FROM referral_redemptions WHERE status = 'pending' AND (${lookup.where}) LIMIT 1`
  ).bind(...lookup.values).first();

  if (!redemption) {
    // Check if already confirmed
    const confirmed = await db.prepare(
      `SELECT id FROM referral_redemptions WHERE status = 'confirmed' AND (${lookup.where}) LIMIT 1`
    ).bind(...lookup.values).first();
    if (confirmed) {
      return json({ ok: true, status: "already_confirmed" }, 200, cors);
    }
    return json({ ok: true, status: "no_pending_referral" }, 200, cors);
  }

  if (!isWithinConfirmationWindow(redemption.redeemed_at)) {
    await db.prepare(
      "UPDATE referral_redemptions SET status = 'expired' WHERE id = ? AND status = 'pending'"
    ).bind(redemption.id).run();
    return json({
      ok: false,
      status: "expired",
      message: `Referral expired. Referrals must convert to Pro within ${REFERRAL_CONFIRMATION_WINDOW_DAYS} days.`,
    }, 200, cors);
  }

  // Verify the purchase through RevenueCat
  const purchaseResult = await verifyPurchase(identity, env, redemption.redeemed_at);
  if (!purchaseResult.verified) {
    return json({
      ok: false,
      status: "pending",
      message: "Your referral bonus is pending — it will activate once you subscribe to Pro.",
    }, 200, cors);
  }

  // Promote to confirmed
  await db.prepare(
    "UPDATE referral_redemptions SET status = 'confirmed', confirmed_at = datetime('now'), referee_actor_id = COALESCE(referee_actor_id, ?), referee_revenuecat_app_user_id = COALESCE(referee_revenuecat_app_user_id, ?), confirmed_revenuecat_app_user_id = ? WHERE id = ?"
  ).bind(actorId, revenueCatAppUserId, revenueCatAppUserId, redemption.id).run();

  // Queue one durable reward for each side. Rewards remain banked while paid Pro is active,
  // so the promotional month never overlaps (and wastes) an App Store billing term.
  const referral = await db.prepare(
    "SELECT owner_device_id, owner_actor_id, owner_revenuecat_app_user_id FROM referrals WHERE code = ?"
  ).bind(redemption.code).first();
  await queueReferralRewards(db, redemption, referral, env);
  const referrerId = referral?.owner_device_id || "unknown";

  // Build product-aware confirmation message
  const pid = purchaseResult.productId || "";
  const planLabel = pid.includes("lifetime") ? "Lifetime" : pid.includes("annual") || pid.includes("yearly") ? "Annual" : "Monthly";

  workerLog(env, "info", "referral", `Referral ${redemption.code} confirmed! Referee: ${deviceId.slice(0, 8)}..., Referrer: ${referrerId.slice(0, 8)}..., Plan: ${planLabel}`);

  return json({
    ok: true,
    status: "confirmed",
    bonusType: planLabel === "Lifetime" ? "lifetime_referral" : "free_month",
    plan: planLabel.toLowerCase(),
    referrerDeviceId: referrerId,
    rewardStatus: "earned",
    message: planLabel === "Lifetime"
      ? "Referral confirmed! Your Lifetime purchase qualified this referral reward."
      : `Referral confirmed! You and your friend each banked a month of Pro (${planLabel} plan).`,
  }, 200, cors);
}

/**
 * POST /referral/reward/claim
 * Explicitly claim the next earned reward. Stats polling is read-only.
 */
async function handleClaimReward(request, env, cors, authenticatedActor) {
  const body = await request.json().catch(() => ({}));
  const identity = getReferralIdentityFromRequest(
    request,
    { ...body, allowLegacyBodyIdentity: env.NODE_ENV === "test" ? "test" : "" },
    authenticatedActor
  );
  const { deviceId } = identity;

  if (!deviceId) return json({ error: "Missing deviceId" }, 400, cors);

  const db = env.DB;
  if (!db) return json({ error: "Service unavailable" }, 503, cors);

  await ensureTables(db);

  const rawPlan = String(body?.plan || "").trim();
  const planExplicit = rawPlan.length > 0;
  const plan = normalizeRewardPlan(rawPlan);
  const reward = await processEarnedReward(identity, env, { plan, planExplicit }).catch((error) => {
    workerLog(env, "error", "referral", `Reward claim failed: ${error.message}`);
    return { status: "earned" };
  });

  return json({
    ok: true,
    rewardStatus: reward.status,
    status: reward.status,
    plan: reward.plan || plan,
    offerCode: reward.offerCode || null,
    redeemUrl: reward.redeemUrl || null,
  }, 200, cors);
}

/**
 * GET /referral/stats?deviceId=...
 * Get referral stats for a device. Only counts CONFIRMED redemptions.
 */
async function handleStats(request, env, cors, authenticatedActor) {
  const url = new URL(request.url);
  const identity = getReferralIdentityFromRequest(request, {
    deviceId: normalizeId(url.searchParams.get("deviceId")),
    actorId: normalizeId(url.searchParams.get("actorId")),
    revenueCatAppUserId: normalizeId(url.searchParams.get("revenueCatAppUserId")),
    allowLegacyBodyIdentity: env.NODE_ENV === "test" ? "test" : "",
  }, authenticatedActor);
  const { deviceId } = identity;

  if (!deviceId) return json({ error: "Missing deviceId" }, 400, cors);

  const db = env.DB;
  if (!db) return json({ error: "Service unavailable" }, 503, cors);

  await ensureTables(db);

  const bankedRewardRow = await db.prepare(
    `SELECT COUNT(*) as cnt FROM referral_rewards
      WHERE status = 'earned'
        AND (beneficiary_actor_id = ? OR beneficiary_revenuecat_app_user_id = ?)`
  ).bind(identity.actorId, identity.revenueCatAppUserId).first();
  const issuedRewardRow = await db.prepare(
    `SELECT COUNT(*) as cnt FROM referral_rewards
      WHERE status = 'code_issued'
        AND (beneficiary_actor_id = ? OR beneficiary_revenuecat_app_user_id = ?)`
  ).bind(identity.actorId, identity.revenueCatAppUserId).first();
  const grantedRewardRow = await db.prepare(
    `SELECT COUNT(*) as cnt FROM referral_rewards
      WHERE status = 'granted'
        AND (beneficiary_actor_id = ? OR beneficiary_revenuecat_app_user_id = ?)`
  ).bind(identity.actorId, identity.revenueCatAppUserId).first();
  const latestOfferCode = await getLatestReferralOfferCode(db, identity);
  const offerCodePayload = buildOfferCodePayload(latestOfferCode);
  const bankedRewardMonths = Number(bankedRewardRow?.cnt || 0);
  const issuedRewardMonths = Number(issuedRewardRow?.cnt || 0);
  const grantedRewardMonths = Number(grantedRewardRow?.cnt || 0);
  const rewardStatus = latestOfferCode?.status === "issued"
    ? "code_issued"
    : latestOfferCode?.status === "redeemed"
      ? "granted"
      : bankedRewardMonths > 0
        ? "earned"
        : grantedRewardMonths > 0
          ? "granted"
          : "none";

  // Get the device's referral code
  const ownerLookup = buildIdentityLookup(identity, {
    deviceId: "owner_device_id",
    actorId: "owner_actor_id",
    revenueCatAppUserId: "owner_revenuecat_app_user_id",
  });
  const codeRow = await db.prepare(`SELECT code FROM referrals WHERE ${ownerLookup.where} LIMIT 1`).bind(...ownerLookup.values).first();

  // Count CONFIRMED redemptions only (not pending)
  let totalReferred = 0;
  let pendingCount = 0;
  if (codeRow?.code) {
    const confirmedRow = await db.prepare(
      "SELECT COUNT(*) as cnt FROM referral_redemptions WHERE code = ? AND status = 'confirmed'"
    ).bind(codeRow.code).first();
    totalReferred = confirmedRow?.cnt || 0;

    const pendingRow = await db.prepare(
      "SELECT COUNT(*) as cnt FROM referral_redemptions WHERE code = ? AND status = 'pending'"
    ).bind(codeRow.code).first();
    pendingCount = pendingRow?.cnt || 0;
  }

  // Check if THIS device has a pending referral it redeemed
  const redemptionLookup = buildIdentityLookup(identity, {
    deviceId: "referee_device_id",
    actorId: "referee_actor_id",
    revenueCatAppUserId: "referee_revenuecat_app_user_id",
  });
  const ownRedemption = await db.prepare(
    `SELECT status FROM referral_redemptions WHERE ${redemptionLookup.where} LIMIT 1`
  ).bind(...redemptionLookup.values).first();

  return json({
    ok: true,
    code: codeRow?.code || null,
    totalReferred,
    pendingReferred: pendingCount,
    bonusMonthsEarned: bankedRewardMonths + issuedRewardMonths + grantedRewardMonths,
    ownRedemptionStatus: ownRedemption?.status || null,
    rewardStatus,
    bankedRewardMonths,
    issuedRewardMonths,
    grantedRewardMonths,
    offerCodeStatus: latestOfferCode?.status || null,
    offerCodePlan: offerCodePayload?.plan || null,
    offerCode: latestOfferCode?.status === "issued" ? offerCodePayload?.offerCode || null : null,
    offerCodeRedeemUrl: latestOfferCode?.status === "issued" ? offerCodePayload?.redeemUrl || null : null,
  }, 200, cors);
}

/**
 * Main router for /referral/* routes.
 */
export async function handleReferralRoute(request, env, path, cors) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(cors) });
  }

  const authenticatedActor = await resolveAuthenticatedActor(request, env.DB, env).catch(() => null);
  // Emergency-only: disabling REQUIRE_REFERRAL_IDENTITY falls back to the
  // caller-controlled device id. Rate limits and RevenueCat verification remain,
  // but spoofed ownership/redemption is possible until enforcement is restored.
  if (!authenticatedActor && env.NODE_ENV !== "test" && isReferralIdentityRequired(env)) {
    return json({ error: "Invalid or missing identity session" }, 401, cors);
  }

  if (path === "/referral/register" && request.method === "POST") {
    return handleRegister(request, env, cors, authenticatedActor);
  }
  if (path === "/referral/redeem" && request.method === "POST") {
    return handleRedeem(request, env, cors, authenticatedActor);
  }
  if (path === "/referral/confirm" && request.method === "POST") {
    return handleConfirm(request, env, cors, authenticatedActor);
  }
  if (path === "/referral/reward/claim" && request.method === "POST") {
    return handleClaimReward(request, env, cors, authenticatedActor);
  }
  if (path === "/referral/stats" && request.method === "GET") {
    return handleStats(request, env, cors, authenticatedActor);
  }

  return json({ error: "Not found" }, 404, cors);
}

export { REFERRAL_CONFIRMATION_WINDOW_DAYS, MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT };
