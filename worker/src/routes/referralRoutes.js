// ═══════════════════════════════════════════════════════════════
// REFERRAL ROUTES — Catalyst Cash Worker
//
// POST /referral/redeem   — Store a pending referral redemption
// POST /referral/confirm  — Confirm redemption after purchase verification
// GET  /referral/stats    — Get referral stats for a device
// POST /referral/register — Register a device's referral code
// ═══════════════════════════════════════════════════════════════

import { buildHeaders, corsHeaders } from "../lib/http.js";
import { workerLog } from "../lib/observability.js";
import { fetchRevenueCatSubscriber, getConfiguredEntitlementId } from "../lib/revenueCat.js";
import { getRevenueCatAppUserId } from "../lib/requestIdentity.js";
import { isRevenueCatEntitlementActive } from "../lib/quota.js";

const REFERRAL_CONFIRMATION_WINDOW_DAYS = 30;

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

function getReferralIdentityFromRequest(request, body = {}) {
  return {
    deviceId: normalizeId(body?.deviceId),
    actorId: normalizeId(body?.actorId),
    revenueCatAppUserId: normalizeId(body?.revenueCatAppUserId) || normalizeId(getRevenueCatAppUserId(request)),
  };
}

function buildIdentityLookup(identity, columns) {
  const clauses = [];
  const values = [];
  if (identity.deviceId && columns.deviceId) {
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
  return Boolean(
    (a.deviceId && b.deviceId && a.deviceId === b.deviceId) ||
    (a.actorId && b.actorId && a.actorId === b.actorId) ||
    (a.revenueCatAppUserId && b.revenueCatAppUserId && a.revenueCatAppUserId === b.revenueCatAppUserId)
  );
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
    const appUserId = identity.revenueCatAppUserId || identity.deviceId;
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
    const isRealPurchase =
      productId.includes("monthly") ||
      productId.includes("yearly") ||
      productId.includes("annual") ||
      productId.includes("lifetime");

    return isRealPurchase ? { verified: true, productId } : { verified: false };
  } catch (err) {
    workerLog(env, "error", "referral", `RevenueCat verification failed: ${err.message}`);
    return { verified: false };
  }
}

/**
 * POST /referral/register
 * Register a referral code for a device. Called on first app boot.
 */
async function handleRegister(request, env, cors) {
  const body = await request.json().catch(() => null);
  const code = normalizeCode(body?.code);
  const identity = getReferralIdentityFromRequest(request, body);
  const { deviceId, actorId, revenueCatAppUserId } = identity;

  if (!code || !deviceId) return json({ error: "Missing code or deviceId" }, 400, cors);
  if (!/^CC-[A-Z0-9]{6}$/.test(code)) return json({ error: "Invalid code format" }, 400, cors);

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
async function handleRedeem(request, env, cors) {
  const body = await request.json().catch(() => null);
  const code = normalizeCode(body?.code);
  const identity = getReferralIdentityFromRequest(request, body);
  const { deviceId, actorId, revenueCatAppUserId } = identity;
  const refereeCode = normalizeCode(body?.refereeCode);

  if (!code || !deviceId) return json({ error: "Missing code or deviceId" }, 400, cors);
  if (!/^CC-[A-Z0-9]{6}$/.test(code)) return json({ error: "Invalid referral code format" }, 400, cors);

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
        ? "Referral saved! Your bonus will activate when your friend subscribes."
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
    message: "Referral saved! Your bonus month will activate when your friend joins Pro.",
    referrerDeviceId: referral.owner_device_id,
  }, 200, cors);
}

/**
 * POST /referral/confirm
 * Called after a purchase is detected. Verifies the purchase via RevenueCat
 * and promotes the redemption from pending → confirmed.
 */
async function handleConfirm(request, env, cors) {
  const body = await request.json().catch(() => null);
  const identity = getReferralIdentityFromRequest(request, body);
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
    `SELECT id, code, status, redeemed_at FROM referral_redemptions WHERE status = 'pending' AND (${lookup.where}) LIMIT 1`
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

  // Look up the referrer for logging
  const referral = await db.prepare("SELECT owner_device_id FROM referrals WHERE code = ?").bind(redemption.code).first();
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
    message: planLabel === "Lifetime"
      ? "Referral confirmed! Your Lifetime purchase qualified this referral reward."
      : `Referral confirmed! You and your friend both earned a free month of Pro (${planLabel} plan).`,
  }, 200, cors);
}

/**
 * GET /referral/stats?deviceId=...
 * Get referral stats for a device. Only counts CONFIRMED redemptions.
 */
async function handleStats(request, env, cors) {
  const url = new URL(request.url);
  const identity = {
    deviceId: normalizeId(url.searchParams.get("deviceId")),
    actorId: normalizeId(url.searchParams.get("actorId")),
    revenueCatAppUserId: normalizeId(url.searchParams.get("revenueCatAppUserId")) || normalizeId(getRevenueCatAppUserId(request)),
  };
  const { deviceId } = identity;

  if (!deviceId) return json({ error: "Missing deviceId" }, 400, cors);

  const db = env.DB;
  if (!db) return json({ error: "Service unavailable" }, 503, cors);

  await ensureTables(db);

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
    bonusMonthsEarned: Math.min(totalReferred, 12), // Capped at 12
    ownRedemptionStatus: ownRedemption?.status || null,
  }, 200, cors);
}

/**
 * Main router for /referral/* routes.
 */
export async function handleReferralRoute(request, env, path, cors) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(cors) });
  }

  if (path === "/referral/register" && request.method === "POST") {
    return handleRegister(request, env, cors);
  }
  if (path === "/referral/redeem" && request.method === "POST") {
    return handleRedeem(request, env, cors);
  }
  if (path === "/referral/confirm" && request.method === "POST") {
    return handleConfirm(request, env, cors);
  }
  if (path === "/referral/stats" && request.method === "GET") {
    return handleStats(request, env, cors);
  }

  return json({ error: "Not found" }, 404, cors);
}

export { REFERRAL_CONFIRMATION_WINDOW_DAYS };
