// REFERRAL PROGRAM — Catalyst Cash
//
// Give-one-get-one: both referrer and referee earn 1 free month
// of Pro. Benefits are only granted AFTER the referred user
// completes their first Pro purchase (verified via RevenueCat).
//
// Flow:
//   1. User A shares their code (CC-XXXXXX)
//   2. User B clicks the link → code stored as pending
//   3. User B redeems the code → server stores as "pending"
//   4. User B purchases Pro → client calls confirmReferral()
//   5. Server verifies purchase → promotes to "confirmed"
//   6. Both parties get credited
//
// Referral links are website-first: https://catalystcash.app/ref/{CODE}

import { Capacitor } from "@capacitor/core";
import { log } from "./logger.js";
import { getOrCreateDeviceId } from "./subscription.js";
import { db } from "./utils.js";

const REFERRAL_CODE_KEY = "referral-code";
const REFERRAL_REGISTERED_KEY = "referral-registered";
const REFERRAL_STATS_KEY = "referral-stats";
const PENDING_REFERRAL_KEY = "pending-referral-code";
const REFERRAL_REDEEMED_KEY = "referral-redeemed"; // has this device redeemed a referral?
const REFERRAL_CONFIRMED_KEY = "referral-confirmed"; // has the referral been purchase-confirmed?
const CODE_PREFIX = "CC";
const CODE_LENGTH = 6; // CC-XXXXXX (8 total chars with prefix + dash)
const MAX_REFERRAL_BONUS_MONTHS = 12; // Documents the worker-enforced per-account reward-month cap (MAX_REFERRAL_REWARD_MONTHS_PER_ACCOUNT). Not enforced client-side.
const REFERRAL_SYNC_COOLDOWN_MS = 5 * 60 * 1000;
const TRANSIENT_REFERRAL_ERROR_RE = /load failed|failed to fetch|network|timed out|timeout|offline|abort/i;
const REFERRAL_STATS_DEFAULTS = Object.freeze({
  totalReferred: 0,
  pendingReferred: 0,
  bonusMonthsEarned: 0,
  ownRedemptionStatus: null,
  bankedRewardMonths: 0,
  issuedRewardMonths: 0,
  grantedRewardMonths: 0,
  rewardStatus: null,
  offerCodeStatus: null,
  offerCodePlan: null,
  offerCode: null,
  offerCodeRedeemUrl: null,
});

let referralStatsSyncPromise = null;
let lastReferralStatsSyncAt = 0;
let lastReferralStatsSyncError = "";
let referralRegisterPromise = null;
let lastReferralRegisterAttemptAt = 0;
let lastReferralRegisterError = "";

function logReferralFailure(message, errorMessage, { transientAsInfo = true } = {}) {
  const normalized = String(errorMessage || "unknown");
  const logger = transientAsInfo && TRANSIENT_REFERRAL_ERROR_RE.test(normalized) ? log.info : log.warn;
  void logger("referral", message, { error: normalized });
}

async function copyText(text) {
  const normalizedText = String(text || "").trim();
  if (!normalizedText) return false;

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(normalizedText);
    return true;
  }

  if (typeof document === "undefined" || !document.body) return false;

  const textarea = document.createElement("textarea");
  textarea.value = normalizedText;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  textarea.style.top = "0";
  textarea.style.left = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } finally {
    textarea.remove();
  }

  return copied;
}

/**
 * Generate a random alphanumeric code of given length.
 */
function generateRandomCode(length = CODE_LENGTH) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Removed ambiguous: I, O, 0, 1
  let code = "";
  const array = new Uint8Array(length);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(array);
  } else {
    for (let i = 0; i < length; i++) array[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < length; i++) {
    code += chars[array[i] % chars.length];
  }
  return `${CODE_PREFIX}-${code}`;
}

async function withTimeout(promise, timeoutMs = 350) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getReferralIdentity() {
  const deviceId = await getOrCreateDeviceId();
  let revenueCatAppUserId = null;
  let actorId = null;

  try {
    const { getRevenueCatAppUserId } = await import("./revenuecat.js");
    revenueCatAppUserId = await withTimeout(getRevenueCatAppUserId().catch(() => null));
  } catch { /* RevenueCat is optional for referral capture */ }

  try {
    const { getIdentitySession } = await import("./identitySession.js");
    const session = await withTimeout(getIdentitySession(false).catch(() => null), 750);
    actorId = String(session?.actorId || "").trim() || null;
    revenueCatAppUserId = revenueCatAppUserId || String(session?.revenueCatAppUserId || "").trim() || null;
  } catch { /* Protected identity may be unavailable on web or early boot */ }

  return { deviceId, revenueCatAppUserId, actorId };
}

function normalizeRewardPlan(plan) {
  const normalized = String(plan || "").trim().toLowerCase();
  if (normalized === "annual" || normalized === "yearly") return "annual";
  return "monthly";
}

function normalizeReferralStatsPayload(stats = {}, code = null) {
  const source = stats && typeof stats === "object" ? stats : {};
  return {
    code: source.code || code || null,
    totalReferred: source.totalReferred || 0,
    pendingReferred: source.pendingReferred || 0,
    bonusMonthsEarned: source.bonusMonthsEarned || 0,
    ownRedemptionStatus: source.ownRedemptionStatus || null,
    bankedRewardMonths: source.bankedRewardMonths || 0,
    issuedRewardMonths: source.issuedRewardMonths || 0,
    grantedRewardMonths: source.grantedRewardMonths || 0,
    rewardStatus: source.rewardStatus || null,
    offerCodeStatus: source.offerCodeStatus || null,
    offerCodePlan: source.offerCodePlan || null,
    offerCode: source.offerCode || null,
    offerCodeRedeemUrl: source.offerCodeRedeemUrl || source.redeemUrl || null,
  };
}

async function registerReferralCode(code, { force = false } = {}) {
  if (!code || !/^CC-[A-Z0-9]{6}$/.test(code)) return null;
  if (referralRegisterPromise) return referralRegisterPromise;
  const now = Date.now();
  if (!force && lastReferralRegisterError && now - lastReferralRegisterAttemptAt < REFERRAL_SYNC_COOLDOWN_MS) {
    return { ok: false, error: lastReferralRegisterError, throttled: true };
  }

  referralRegisterPromise = (async () => {
    try {
      lastReferralRegisterAttemptAt = Date.now();
      const identity = await getReferralIdentity();
      const registered = await db.get(REFERRAL_REGISTERED_KEY);
      const registrationKey = [
        code,
        identity.deviceId || "",
        identity.actorId || "",
        identity.revenueCatAppUserId || "",
      ].join(":");
      if (!force && (registered?.registrationKey === registrationKey)) {
        return { ok: true, status: "already_registered" };
      }

      const { fetchJson } = await import("./api.js");
      const result = await fetchJson("/referral/register", {
        method: "POST",
        body: JSON.stringify({
          code,
          deviceId: identity.deviceId,
          actorId: identity.actorId,
          revenueCatAppUserId: identity.revenueCatAppUserId,
        }),
      });

      if (result?.ok) {
        lastReferralRegisterError = "";
        await db.set(REFERRAL_REGISTERED_KEY, {
          registrationKey,
          code,
          deviceId: identity.deviceId,
          actorId: identity.actorId,
          revenueCatAppUserId: identity.revenueCatAppUserId,
          syncedAt: new Date().toISOString(),
        });
      }
      return result || null;
    } catch (err) {
      const errorMessage = String(err?.message || "registration_failed");
      if (errorMessage !== lastReferralRegisterError) {
        lastReferralRegisterError = errorMessage;
        logReferralFailure("Failed to register referral code", errorMessage);
      }
      return {
        ok: false,
        error: errorMessage,
        retryable: errorMessage.toLowerCase().includes("code already taken"),
      };
    }
  })();

  try {
    return await referralRegisterPromise;
  } finally {
    referralRegisterPromise = null;
  }
}

/**
 * Get the user's referral code, generating one if it doesn't exist.
 * The code is persisted in local DB and tied to the device ID.
 */
export async function getReferralCode() {
  try {
    const existing = await db.get(REFERRAL_CODE_KEY);
    if (existing && typeof existing === "string") {
      void registerReferralCode(existing).then(async (result) => {
        if (!result?.retryable) return;
        const replacement = generateRandomCode();
        await db.set(REFERRAL_CODE_KEY, replacement);
        await db.del(REFERRAL_REGISTERED_KEY);
        await registerReferralCode(replacement, { force: true });
      });
      return existing;
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const code = generateRandomCode();
      await db.set(REFERRAL_CODE_KEY, code);
      const result = await registerReferralCode(code, { force: true });
      if (!result?.retryable) return code;
    }

    return await db.get(REFERRAL_CODE_KEY);
  } catch (err) {
    void log.warn("referral", "Failed to get/generate referral code", { error: err?.message });
    return null;
  }
}

/**
 * Get referral statistics for the current user.
 * @returns {{ code: string|null, totalReferred: number, pendingReferred: number, bonusMonthsEarned: number, ownRedemptionStatus: string|null, bankedRewardMonths: number, issuedRewardMonths: number, grantedRewardMonths: number, rewardStatus: string|null, offerCodeStatus: string|null, offerCodePlan: string|null, offerCode: string|null, offerCodeRedeemUrl: string|null }}
 */
export async function getReferralStats() {
  try {
    const code = await getReferralCode();
    const stats = (await db.get(REFERRAL_STATS_KEY)) || REFERRAL_STATS_DEFAULTS;
    return normalizeReferralStatsPayload(stats, code);
  } catch {
    return normalizeReferralStatsPayload(REFERRAL_STATS_DEFAULTS, null);
  }
}

/**
 * Sync referral stats from the server.
 * Updates local cache with the latest confirmed/pending counts.
 */
export async function syncReferralStats({ force = false } = {}) {
  const now = Date.now();
  if (referralStatsSyncPromise) {
    return referralStatsSyncPromise;
  }
  if (!force && now - lastReferralStatsSyncAt < REFERRAL_SYNC_COOLDOWN_MS) {
    return null;
  }

  lastReferralStatsSyncAt = now;
  referralStatsSyncPromise = (async () => {
  try {
    const identity = await getReferralIdentity();
    const { fetchJson } = await import("./api.js");
    const query = new URLSearchParams({ deviceId: identity.deviceId });
    if (identity.actorId) query.set("actorId", identity.actorId);
    if (identity.revenueCatAppUserId) query.set("revenueCatAppUserId", identity.revenueCatAppUserId);
    const result = await fetchJson(`/referral/stats?${query.toString()}`);

    if (result?.ok) {
      lastReferralStatsSyncError = "";
      const stats = normalizeReferralStatsPayload(result, result.code || null);
      await db.set(REFERRAL_STATS_KEY, stats);
      if (result.rewardStatus === "granted") {
        void import("./revenuecat.js").then((mod) => mod.syncProStatus()).catch(() => {});
      }
      return stats;
    }
  } catch (err) {
    const errorMessage = String(err?.message || "unknown");
    if (errorMessage !== lastReferralStatsSyncError) {
      lastReferralStatsSyncError = errorMessage;
      logReferralFailure("Failed to sync referral stats", errorMessage);
    }
  }
  return null;
  })();

  try {
    return await referralStatsSyncPromise;
  } finally {
    referralStatsSyncPromise = null;
  }
}

/**
 * Update local referral stats after a successful referral credit.
 */
export async function recordReferralCredit() {
  try {
    const stats = (await db.get(REFERRAL_STATS_KEY)) || {
      totalReferred: 0,
      pendingReferred: 0,
      bonusMonthsEarned: 0,
    };
    stats.totalReferred = (stats.totalReferred || 0) + 1;
    stats.bonusMonthsEarned = (stats.bonusMonthsEarned || 0) + 1;
    await db.set(REFERRAL_STATS_KEY, stats);
    return stats;
  } catch (err) {
    void log.warn("referral", "Failed to record referral credit", { error: err?.message });
    return null;
  }
}

export async function claimReferralReward(plan = "monthly") {
  const selectedPlan = normalizeRewardPlan(plan);
  try {
    const identity = await getReferralIdentity();
    const { fetchJson } = await import("./api.js");
    const result = await fetchJson("/referral/reward/claim", {
      method: "POST",
      body: JSON.stringify({
        deviceId: identity.deviceId,
        actorId: identity.actorId,
        revenueCatAppUserId: identity.revenueCatAppUserId,
        plan: selectedPlan,
      }),
    });

    if (result?.ok) {
      lastReferralStatsSyncAt = 0;
      const freshStats = await syncReferralStats({ force: true }).catch(() => null);
      if (!freshStats) {
        const cachedStats = normalizeReferralStatsPayload(await db.get(REFERRAL_STATS_KEY));
        const nextStats = normalizeReferralStatsPayload({
          ...cachedStats,
          rewardStatus: result.rewardStatus || result.status || cachedStats.rewardStatus,
          offerCodeStatus: result.offerCode ? "issued" : cachedStats.offerCodeStatus,
          offerCodePlan: result.plan || cachedStats.offerCodePlan,
          offerCode: result.offerCode || cachedStats.offerCode,
          offerCodeRedeemUrl: result.redeemUrl || cachedStats.offerCodeRedeemUrl,
        }, cachedStats.code || null);
        await db.set(REFERRAL_STATS_KEY, nextStats);
      }
    }

    return {
      ok: result?.ok === true,
      status: result?.status || result?.rewardStatus || "unknown",
      rewardStatus: result?.rewardStatus || result?.status || "unknown",
      plan: result?.plan || selectedPlan,
      offerCode: result?.offerCode || null,
      redeemUrl: result?.redeemUrl || null,
      error: result?.error || null,
    };
  } catch (err) {
    void log.warn("referral", "Referral reward claim failed", { error: err?.message });
    return { ok: false, status: "error", rewardStatus: "error", plan: selectedPlan, error: "Network error. Try again later." };
  }
}

/**
 * Share the user's referral link via the native Share sheet.
 * Falls back to clipboard on web.
 */
export async function shareReferralLink() {
  const code = await getReferralCode();
  if (!code) return false;

  const url = `https://catalystcash.app/ref/${code}`;
  const text = `I use Catalyst Cash to track my financial health every week. Use my referral link and we both bank a month of Pro after your first eligible purchase: ${url}`;

  try {
    if (Capacitor.isNativePlatform()) {
      const { Share } = await import("@capacitor/share");
      const capability = await Share.canShare().catch(() => ({ value: true }));
      if (capability?.value) {
        await Share.share({
          title: "Give a month, get a month of Catalyst Cash Pro",
          text,
          url,
          dialogTitle: "Share your referral link",
        });
        return true;
      }
    } else if (navigator.share) {
      await navigator.share({ title: "Catalyst Cash Referral", text, url });
      return true;
    }
  } catch (err) {
    // User cancellation is expected from share sheet
    const msg = String(err?.message || "");
    if (msg.includes("cancel") || msg.includes("abort")) return false;
    void log.warn("referral", "Share referral failed", { error: msg });
  }

  try {
    const copied = await copyText(url);
    if (copied) {
      window.toast?.success?.("Referral link copied. Paste it anywhere.");
      return true;
    }
  } catch (err) {
    void log.warn("referral", "Referral clipboard fallback failed", { error: err?.message });
  }

  window.toast?.error?.("Could not open the share sheet. Please copy your referral code manually.");
  return false;
}

/**
 * Store a pending referral code from a deep link for later redemption.
 */
export async function storePendingReferral(code) {
  if (!code || typeof code !== "string") return;
  const normalized = code.toUpperCase().trim();
  if (!/^CC-[A-Z0-9]{6}$/.test(normalized)) return;
  await db.set(PENDING_REFERRAL_KEY, normalized);
}

/**
 * Check if there's a pending referral code to redeem.
 */
export async function getPendingReferral() {
  return (await db.get(PENDING_REFERRAL_KEY)) || null;
}

/**
 * Clear the pending referral after successful redemption.
 */
export async function clearPendingReferral() {
  await db.del(PENDING_REFERRAL_KEY);
}

/**
 * Check if this device has already redeemed a referral code.
 */
export async function hasRedeemedReferral() {
  return Boolean(await db.get(REFERRAL_REDEEMED_KEY));
}

/**
 * Check if this device's referral has been purchase-confirmed.
 */
export async function isReferralConfirmed() {
  return Boolean(await db.get(REFERRAL_CONFIRMED_KEY));
}

/**
 * Mark this device as having redeemed a referral (pending state).
 */
export async function markReferralRedeemed(code) {
  await db.set(REFERRAL_REDEEMED_KEY, { code, ts: new Date().toISOString(), status: "pending" });
}

/**
 * Mark this device's referral as purchase-confirmed.
 */
export async function markReferralConfirmed() {
  const redeemed = await db.get(REFERRAL_REDEEMED_KEY);
  if (redeemed && typeof redeemed === "object") {
    redeemed.status = "confirmed";
    redeemed.confirmedAt = new Date().toISOString();
    await db.set(REFERRAL_REDEEMED_KEY, redeemed);
  }
  await db.set(REFERRAL_CONFIRMED_KEY, true);
}

/**
 * Redeem a referral code via the worker API.
 * This stores the redemption as PENDING — no benefits until purchase is confirmed.
 *
 * @param {string} code - The referral code to redeem (e.g. "CC-XXXXXX")
 * @returns {Promise<{ ok: boolean, status?: string, error?: string, message?: string }>}
 */
export async function redeemReferralCode(code) {
  if (!code || typeof code !== "string") return { ok: false, error: "Invalid code" };

  const normalized = code.toUpperCase().trim();
  if (!/^CC-[A-Z0-9]{6}$/.test(normalized)) return { ok: false, error: "Invalid referral code format" };

  // Prevent self-referral
  const myCode = await getReferralCode();
  if (myCode === normalized) return { ok: false, error: "You can't use your own referral code" };

  // Check if already redeemed
  if (await hasRedeemedReferral()) return { ok: false, error: "You've already used a referral code" };

  try {
    const identity = await getReferralIdentity();
    const { fetchJson } = await import("./api.js");
    const result = await fetchJson("/referral/redeem", {
      method: "POST",
      body: JSON.stringify({
        code: normalized,
        deviceId: identity.deviceId,
        actorId: identity.actorId,
        revenueCatAppUserId: identity.revenueCatAppUserId,
        refereeCode: myCode, // So the worker knows who the referee is
      }),
    });

    if (result?.ok) {
      await markReferralRedeemed(normalized);
      await clearPendingReferral();
      return {
        ok: true,
        status: result.status || "pending",
        message: result.message || "Referral saved. It will qualify after your first eligible Pro purchase.",
      };
    }

    return { ok: false, error: result?.error || "Redemption failed" };
  } catch (err) {
    void log.warn("referral", "Referral redemption failed", { error: err?.message });
    return { ok: false, error: "Network error. Try again later." };
  }
}

/**
 * Confirm a pending referral after the user makes their first purchase.
 * Should be called whenever a successful RevenueCat purchase is detected.
 *
 * @returns {Promise<{ ok: boolean, status?: string, message?: string }>}
 */
export async function confirmReferral() {
  // Skip if no pending referral or already confirmed
  const redeemed = await db.get(REFERRAL_REDEEMED_KEY);
  if (!redeemed) return { ok: true, status: "no_referral" };
  if (await isReferralConfirmed()) return { ok: true, status: "already_confirmed" };

  const MAX_RETRIES = 3;
  let lastError = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const identity = await getReferralIdentity();
      const { fetchJson } = await import("./api.js");
      const result = await fetchJson("/referral/confirm", {
        method: "POST",
        body: JSON.stringify({
          deviceId: identity.deviceId,
          actorId: identity.actorId,
          revenueCatAppUserId: identity.revenueCatAppUserId,
        }),
      });

      if (result?.status === "confirmed" || result?.status === "already_confirmed") {
        await markReferralConfirmed();
        await syncReferralStats().catch(() => null);
        void log.info("referral", "Referral confirmed after purchase", { status: result.status, attempt });
        return { ok: true, status: "confirmed", message: result.message };
      }

      // Still pending — purchase not verified yet on server side (not retryable)
      return { ok: true, status: result?.status || "pending", message: result?.message };
    } catch (err) {
      lastError = err;
      const isTransient = TRANSIENT_REFERRAL_ERROR_RE.test(String(err?.message || ""));
      if (!isTransient || attempt >= MAX_RETRIES - 1) break;
      // Exponential backoff: 1s, 2s, 4s
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }

  logReferralFailure("Referral confirmation failed after retries", lastError?.message);
  return { ok: false, status: "error" };
}

export { MAX_REFERRAL_BONUS_MONTHS };
