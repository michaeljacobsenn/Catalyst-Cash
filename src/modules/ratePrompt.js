/**
 * App Store rating prompt orchestration.
 *
 * The module records enough usage context to ask after a user has already seen
 * value, then dispatches a UI event. The App Store review page only opens after
 * the user taps the prompt CTA.
 */

import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { db } from "./utils.js";
import { log } from "./logger.js";

export const APP_STORE_ID = "6759579655";
export const APP_STORE_REVIEW_URL = `itms-apps://itunes.apple.com/app/id${APP_STORE_ID}?action=write-review`;
export const APP_STORE_REVIEW_WEB_URL = `https://apps.apple.com/us/app/catalyst-cash/id${APP_STORE_ID}?action=write-review`;
export const RATE_PROMPT_EVENT = "catalyst:rate-review-prompt";

const RATE_COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000;
const DISMISS_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_AUDITS_BEFORE_PROMPT = 3;
const MIN_USAGE_LAUNCHES = 3;
const MIN_USAGE_ACTIVE_DAYS = 2;
const MIN_SURFACES_BEFORE_PROMPT = 3;
const MIN_DEEP_SURFACE_VISITS = 8;
const MAX_ACTIVE_DAY_KEYS = 12;
const MAX_SURFACE_KEYS = 12;
const DB_KEY_STATE = "rate-prompt-state-v2";
const DB_KEY_LAST_PROMPTED = "rate-prompt-last-ts";
const DB_KEY_HAS_RATED = "rate-prompt-has-rated";
const SESSION_KEY_RECORDED = "catalyst-rate-session-recorded";
const SESSION_KEY_SHOWN = "catalyst-rate-prompt-shown";

const defaultState = {
  launchCount: 0,
  activeDayKeys: [],
  realAuditCount: 0,
  valueMoments: {},
  surfaceVisits: {},
  lastPromptedAt: null,
  lastDismissedAt: null,
  hasRated: false,
  suppressed: false,
};

function getWindow() {
  return typeof window !== "undefined" ? window : null;
}

function getSessionStorage() {
  try {
    return getWindow()?.sessionStorage || null;
  } catch {
    return null;
  }
}

function getDayKey(ts = Date.now()) {
  return new Date(ts).toISOString().slice(0, 10);
}

function normalizeState(raw, legacy = {}) {
  const state = raw && typeof raw === "object" ? raw : {};
  const valueMoments = state.valueMoments && typeof state.valueMoments === "object" ? state.valueMoments : {};
  const surfaceVisits = state.surfaceVisits && typeof state.surfaceVisits === "object" ? state.surfaceVisits : {};
  const activeDayKeys = Array.isArray(state.activeDayKeys) ? state.activeDayKeys.filter(Boolean) : [];
  return {
    ...defaultState,
    ...state,
    valueMoments,
    surfaceVisits,
    activeDayKeys: Array.from(new Set(activeDayKeys)).slice(-MAX_ACTIVE_DAY_KEYS),
    realAuditCount: Math.max(0, Number(state.realAuditCount || 0)),
    launchCount: Math.max(0, Number(state.launchCount || 0)),
    lastPromptedAt: state.lastPromptedAt || legacy.lastPromptedAt || null,
    hasRated: Boolean(state.hasRated || legacy.hasRated),
    suppressed: Boolean(state.suppressed),
  };
}

async function readState() {
  const [state, legacyLastPromptedAt, legacyHasRated] = await Promise.all([
    db.get(DB_KEY_STATE),
    db.get(DB_KEY_LAST_PROMPTED),
    db.get(DB_KEY_HAS_RATED),
  ]);
  return normalizeState(state, {
    lastPromptedAt: legacyLastPromptedAt ? Number(legacyLastPromptedAt) : null,
    hasRated: Boolean(legacyHasRated),
  });
}

async function writeState(nextState) {
  await db.set(DB_KEY_STATE, normalizeState(nextState));
}

async function updateState(updater) {
  const current = await readState();
  const next = normalizeState(await updater(current));
  await writeState(next);
  return next;
}

function canUseNativeReviewFlow() {
  const win = getWindow();
  if (win?.__E2E_FORCE_RATE_PROMPT__) return true;
  return Capacitor.isNativePlatform();
}

function cooldownRemainingMs(state, now = Date.now()) {
  const promptedAt = Number(state.lastPromptedAt || 0);
  const dismissedAt = Number(state.lastDismissedAt || 0);
  const nextPromptAt = promptedAt ? promptedAt + RATE_COOLDOWN_MS : 0;
  const nextDismissAt = dismissedAt ? dismissedAt + DISMISS_COOLDOWN_MS : 0;
  return Math.max(0, nextPromptAt - now, nextDismissAt - now);
}

function hasPositiveUsage(state) {
  if (state.realAuditCount >= MIN_AUDITS_BEFORE_PROMPT) return true;
  if (Object.keys(state.valueMoments || {}).length > 0) return true;
  return Object.keys(state.surfaceVisits || {}).length >= MIN_SURFACES_BEFORE_PROMPT;
}

function hasSufficientUsage(state) {
  if (state.realAuditCount >= MIN_AUDITS_BEFORE_PROMPT) return true;
  const sustainedUse = state.launchCount >= MIN_USAGE_LAUNCHES && (state.activeDayKeys || []).length >= MIN_USAGE_ACTIVE_DAYS;
  if (Object.keys(state.valueMoments || {}).length > 0) return sustainedUse;
  const surfaceCount = Object.keys(state.surfaceVisits || {}).length;
  const totalSurfaceVisits = Object.values(state.surfaceVisits || {}).reduce((sum, visit) => {
    const count = visit && typeof visit === "object" ? Number(visit.count || 0) : Number(visit || 0);
    return sum + Math.max(0, count);
  }, 0);
  return sustainedUse && surfaceCount >= MIN_SURFACES_BEFORE_PROMPT && totalSurfaceVisits >= MIN_DEEP_SURFACE_VISITS;
}

function isEligibleForPrompt(state, options = {}) {
  if (options.demoActive) return false;
  if (!canUseNativeReviewFlow()) return false;
  if (state.hasRated || state.suppressed) return false;
  if (cooldownRemainingMs(state) > 0) return false;
  if (!hasPositiveUsage(state)) return false;
  return hasSufficientUsage(state);
}

async function dispatchReviewPrompt(trigger, state) {
  const win = getWindow();
  if (!win) return false;

  const session = getSessionStorage();
  if (session?.getItem(SESSION_KEY_SHOWN) === "true") return false;
  session?.setItem(SESSION_KEY_SHOWN, "true");

  await writeState({ ...state, lastPromptedAt: Date.now() });
  const detail = {
    trigger,
    usage: {
      launchCount: state.launchCount,
      activeDays: (state.activeDayKeys || []).length,
      realAuditCount: state.realAuditCount,
      valueMomentCount: Object.keys(state.valueMoments || {}).length,
      surfaceCount: Object.keys(state.surfaceVisits || {}).length,
    },
  };
  win.__CATALYST_RATE_PROMPT_PENDING__ = detail;
  win.dispatchEvent(
    new CustomEvent(RATE_PROMPT_EVENT, {
      detail,
    })
  );
  void log.info("ratePrompt", "Rating prompt earned", { trigger });
  return true;
}

async function maybeDispatch(trigger, state, options = {}) {
  if (!isEligibleForPrompt(state, options)) return false;
  return dispatchReviewPrompt(trigger, state);
}

export async function recordAppRatingSession(options = {}) {
  if (options.demoActive || !canUseNativeReviewFlow()) return false;

  try {
    const session = getSessionStorage();
    if (!options.force && session?.getItem(SESSION_KEY_RECORDED) === "true") return false;
    session?.setItem(SESSION_KEY_RECORDED, "true");

    const nextState = await updateState((state) => {
      const dayKey = getDayKey();
      const activeDayKeys = Array.from(new Set([...(state.activeDayKeys || []), dayKey])).slice(-MAX_ACTIVE_DAY_KEYS);
      return {
        ...state,
        launchCount: Number(state.launchCount || 0) + 1,
        activeDayKeys,
      };
    });
    return maybeDispatch("sustained_usage", nextState, options);
  } catch (err) {
    void log.warn("ratePrompt", "Usage tracking failed", { error: err });
    return false;
  }
}

export async function maybeRequestReview(realAuditCount, options = {}) {
  if (options.demoActive || !canUseNativeReviewFlow()) return false;

  try {
    const safeAuditCount = Math.max(0, Number(realAuditCount || 0));
    const nextState = await updateState((state) => ({
      ...state,
      realAuditCount: Math.max(Number(state.realAuditCount || 0), safeAuditCount),
    }));
    return maybeDispatch(`audit_count_${safeAuditCount}`, nextState, options);
  } catch (err) {
    void log.warn("ratePrompt", "Audit-count rating prompt failed", { error: err });
    return false;
  }
}

export async function recordAppRatingSurfaceVisit(surface, options = {}) {
  if (options.demoActive || !canUseNativeReviewFlow()) return false;

  try {
    const surfaceKey = String(surface || "").trim();
    if (!surfaceKey) return false;
    const now = Date.now();
    const nextState = await updateState((state) => {
      const existingVisits = state.surfaceVisits || {};
      const existingKeys = Object.keys(existingVisits);
      const activeKeys = existingKeys.includes(surfaceKey)
        ? existingKeys
        : [...existingKeys, surfaceKey].slice(-MAX_SURFACE_KEYS);
      const surfaceVisits = activeKeys.reduce((acc, key) => {
        acc[key] = existingVisits[key] || { count: 0, firstSeenAt: now, lastSeenAt: null };
        return acc;
      }, {});
      const current = surfaceVisits[surfaceKey] || { count: 0, firstSeenAt: now, lastSeenAt: null };
      surfaceVisits[surfaceKey] = {
        ...current,
        count: Number(current.count || 0) + 1,
        lastSeenAt: now,
      };
      return {
        ...state,
        surfaceVisits,
      };
    });
    return maybeDispatch(`surface_${surfaceKey}`, nextState, options);
  } catch (err) {
    void log.warn("ratePrompt", "Surface usage rating prompt failed", { error: err });
    return false;
  }
}

export async function maybeRequestReviewForValue(trigger, options = {}) {
  if (options.demoActive || !canUseNativeReviewFlow()) return false;

  try {
    const valueKey = String(trigger || "value_moment");
    const nextState = await updateState((state) => ({
      ...state,
      valueMoments: {
        ...(state.valueMoments || {}),
        [valueKey]: state.valueMoments?.[valueKey] || Date.now(),
      },
    }));
    return maybeDispatch(`value_moment_${valueKey}`, nextState, options);
  } catch (err) {
    void log.warn("ratePrompt", "Value-moment rating prompt failed", { error: err });
    return false;
  }
}

export async function openAppStoreReview() {
  try {
    await App.openUrl({ url: APP_STORE_REVIEW_URL });
    void log.info("ratePrompt", "App Store review page opened");
    return true;
  } catch (err) {
    void log.warn("ratePrompt", "Native App Store review link failed", { error: err });
    const win = getWindow();
    if (win) win.location.href = APP_STORE_REVIEW_WEB_URL;
    return false;
  }
}

export async function markReviewPromptDismissed({ forever = false } = {}) {
  await updateState((state) => ({
    ...state,
    lastDismissedAt: Date.now(),
    suppressed: forever ? true : state.suppressed,
  }));
}

export async function markUserHasRated() {
  await updateState((state) => ({
    ...state,
    hasRated: true,
    ratedAt: Date.now(),
  }));
  await db.set(DB_KEY_HAS_RATED, true);
}

export const __ratePromptInternals = {
  isEligibleForPrompt,
  normalizeState,
  getDayKey,
};
