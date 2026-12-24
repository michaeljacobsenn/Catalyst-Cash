import { activeServiceNotices, sanitizeServiceNotices } from "../../shared/serviceNotices.js";
import { log } from "./logger.js";

const APP_CONFIG_STORAGE_KEY = "ota_app_config_v1";
const MAX_STRING_LENGTH = 220;
const REMOTE_CONFIG_VERSION_PATTERN = /^remote-config-\d{4}-\d{2}-\d{2}\.\d+$/;
const ALLOWED_APPLY_MODES = new Set(["next_app_restart", "hot"]);
const ALLOWED_PAYWALL_LAYOUTS = new Set(["feature_led", "proof_led"]);
const ALLOWED_PAYWALL_FEATURES = new Set(["value_proof", "audit", "negotiation", "rewards", "privacy", "other"]);
const TRACKED_VALUE_COPY = "Tracked value identified: {amount}";
const PAYWALL_VALUE_COPY = "Your tracked value: {amount}.";
const DISABLED_FLAG = { enabled: false, killSwitch: false };
const disabledPortfolioRule = (id, title, body, iconColor, extra = {}) => ({
  enabled: false,
  id,
  title,
  body,
  route: "portfolio",
  iconColor,
  minDelayMinutes: 5,
  minQuietHours: 24,
  maxPerDay: 1,
  maxPerWeek: 5,
  ...extra,
});
const ALLOWED_NOTIFICATION_ROUTES = new Set([
  "dashboard",
  "cashflow",
  "audit",
  "portfolio",
  "chat",
  "settings",
  "history",
  "results",
  "input",
]);

const DEFAULT_APP_CONFIG = Object.freeze({
  schemaVersion: 2,
  configVersion: "bundled-2026-06-20.1",
  generatedAt: "2026-06-20T00:00:00.000Z",
  applyMode: "next_app_restart",
  flags: {
    valueProof: { enabled: true, killSwitch: false },
    paywallProofLed: { enabled: true, killSwitch: false },
    paywallIntentOrder: DISABLED_FLAG,
    notificationRules: DISABLED_FLAG,
    referralOfferCodes: DISABLED_FLAG,
    freeRewardOfferLimit: DISABLED_FLAG,
    winbackNotifications: DISABLED_FLAG,
  },
  experiments: {
    paywallProofLed: { enabled: true, rolloutPct: 100, salt: "proof-led-2026-06-14" },
    freeRewardOfferLimit: {
      enabled: false,
      rolloutPct: 0,
      salt: "reward-offer-stage2-2026-06-29",
      eligibleAfter: "",
    },
  },
  paywall: {
    applyMode: "next_app_restart",
    layoutVariant: "proof_led",
    headline: PAYWALL_VALUE_COPY,
    subheadline: "See what Catalyst identified, then decide whether Pro’s extra audit, rewards, and planning capacity is worth it.",
    featureOrder: ["audit", "negotiation", "rewards", "privacy"],
    proofThresholds: {
      minRewardsCents: 500,
      minSavingsCents: 500,
    },
  },
  valueProof: {
    applyMode: "hot",
    enabled: true,
    minDisplayCents: 100,
    copyTemplates: {
      dashboard: TRACKED_VALUE_COPY,
      paywall: PAYWALL_VALUE_COPY,
      results: TRACKED_VALUE_COPY,
    },
  },
  education: null,
  notifications: {
    plaidSyncReady: {
      enabled: true,
      id: 5002,
      title: "Plaid Sync Ready",
      bodySingular: "Your linked bank is ready for another live balance refresh. Open Catalyst Cash to update your Money Snapshot.",
      bodyPlural: "{count} linked banks are ready for another live balance refresh. Open Catalyst Cash to update your Money Snapshot.",
      route: "portfolio",
      iconColor: "#2ECC71",
      minDelayMinutes: 5,
    },
    rules: {
      plaidSyncReady: {
        enabled: true,
        minQuietHours: 4,
        maxPerDay: 1,
        maxPerWeek: 5,
      },
      renewalPriceRise: disabledPortfolioRule(
        6101,
        "Bill Change Coming Up",
        "A larger tracked bill is due soon. Review its timing in Bills so your cash plan stays comfortable.",
        "#E0A84D",
        { route: "cashflow", daysBefore: 7, minAmountCents: 25000 }
      ),
      rewardCapNearing: disabledPortfolioRule(
        6102,
        "Reward Cap Nearly Used",
        "Review Rewards before your next purchase so the rest of your spending stays on the best card.",
        "#2ECC71",
        { thresholdPct: 85 }
      ),
      signupBonusDeadline: disabledPortfolioRule(
        6103,
        "Signup Bonus Deadline",
        "Review your bonus plan now and decide whether the remaining spend still fits your budget.",
        "#4F8DF7",
        { daysBefore: 21 }
      ),
      cardIncentiveDeadline: disabledPortfolioRule(
        6110,
        "Projected Match Deadline",
        "A confirmed first-year match window is ending soon. The projection posts later and is not realized until you mark it Confirmed received.",
        "#7B69D8",
        { daysBefore: 21 }
      ),
      benefitCreditExpiry: disabledPortfolioRule(
        6104,
        "Card Credit Expiring",
        "Review Rewards before the reset so an already-paid-for benefit does not go unused.",
        "#E0A84D",
        { daysBefore: 21 }
      ),
      trackedOfferExpiry: disabledPortfolioRule(
        6105,
        "Tracked Offer Expiring",
        "Review Rewards before the deadline so the remaining offer value does not get left behind.",
        "#2ECC71",
        { daysBefore: 21 }
      ),
      missedRewardsWeekly: disabledPortfolioRule(
        6106,
        "Rewards Left on the Table",
        "Recent card choices are worth reviewing. Open the Ledger decisions to improve the next purchase.",
        "#7B69D8",
        { maxPerWeek: 1, minAmountCents: 200 }
      ),
      promoEnding: disabledPortfolioRule(
        6107,
        "Promo",
        "Promo ending soon.",
        "#E0A84D",
        { daysBefore: 7 }
      ),
      loyaltyExpiry: disabledPortfolioRule(
        6108,
        "Points Expiring",
        "Review the activity estimate in Rewards and choose the simplest way to keep the balance active.",
        "#7B69D8",
        { daysBefore: 30 }
      ),
    },
  },
});

let activeAppConfig = DEFAULT_APP_CONFIG;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value, fallback = "", maxLength = MAX_STRING_LENGTH) {
  const text = Array.from(String(value ?? ""))
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return fallback;
  return text.slice(0, maxLength);
}

function cleanBoolean(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function cleanInteger(value, fallback, { min = 0, max = 999999 } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return fallback;
  return number;
}

function cleanClampedInteger(value, fallback, { min = 0, max = 100 } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function cleanHexColor(value, fallback) {
  const text = String(value || "").trim();
  return /^#[0-9A-Fa-f]{6}$/.test(text) ? text : fallback;
}

function cleanApplyMode(value, fallback = DEFAULT_APP_CONFIG.applyMode) {
  const mode = cleanString(value, fallback, 40);
  return ALLOWED_APPLY_MODES.has(mode) ? mode : fallback;
}

function cleanStringArray(value, fallback, { maxItems = 12, maxLength = 48, allowedValues = null } = {}) {
  if (!Array.isArray(value)) return [...fallback];
  const cleanValues = [];
  const seen = new Set();
  for (const item of value) {
    const cleaned = cleanString(item, "", maxLength);
    if (!cleaned || seen.has(cleaned)) continue;
    if (allowedValues && !allowedValues.has(cleaned)) continue;
    seen.add(cleaned);
    cleanValues.push(cleaned);
    if (cleanValues.length >= maxItems) break;
  }
  return cleanValues.length ? cleanValues : [...fallback];
}

function sanitizeFlagsConfig(value, fallback = DEFAULT_APP_CONFIG.flags) {
  const source = isPlainObject(value) ? value : {};
  return Object.fromEntries(
    Object.entries(fallback).map(([name, flagFallback]) => {
      const flag = isPlainObject(source[name]) ? source[name] : {};
      return [
        name,
        {
          enabled: cleanBoolean(flag.enabled, flagFallback.enabled),
          killSwitch: cleanBoolean(flag.killSwitch, flagFallback.killSwitch),
        },
      ];
    })
  );
}

function sanitizeExperimentConfig(value, fallback) {
  const source = isPlainObject(value) ? value : {};
  const sanitized = {
    enabled: cleanBoolean(source.enabled, fallback.enabled),
    rolloutPct: cleanClampedInteger(source.rolloutPct, fallback.rolloutPct, { min: 0, max: 100 }),
    salt: cleanString(source.salt, fallback.salt, 40),
  };
  if (Object.prototype.hasOwnProperty.call(fallback, "eligibleAfter")) {
    sanitized.eligibleAfter = cleanString(source.eligibleAfter, fallback.eligibleAfter, 40);
  }
  return sanitized;
}

function sanitizeExperimentsConfig(value, fallback = DEFAULT_APP_CONFIG.experiments) {
  const source = isPlainObject(value) ? value : {};
  return Object.fromEntries(
    Object.entries(fallback).map(([name, experimentFallback]) => [
      name,
      sanitizeExperimentConfig(source[name], experimentFallback),
    ])
  );
}

function sanitizePaywallConfig(value, fallback = DEFAULT_APP_CONFIG.paywall) {
  const source = isPlainObject(value) ? value : {};
  const layoutVariant = cleanString(source.layoutVariant, fallback.layoutVariant, 40);
  const proofThresholds = isPlainObject(source.proofThresholds) ? source.proofThresholds : {};
  return {
    applyMode: "next_app_restart",
    layoutVariant: ALLOWED_PAYWALL_LAYOUTS.has(layoutVariant) ? layoutVariant : fallback.layoutVariant,
    headline: cleanString(source.headline, fallback.headline, 96),
    subheadline: cleanString(source.subheadline, fallback.subheadline, 160),
    featureOrder: cleanStringArray(source.featureOrder, fallback.featureOrder, {
      maxItems: 12,
      maxLength: 48,
      allowedValues: ALLOWED_PAYWALL_FEATURES,
    }),
    proofThresholds: {
      minRewardsCents: cleanInteger(proofThresholds.minRewardsCents, fallback.proofThresholds.minRewardsCents, { min: 0, max: 1000000 }),
      minSavingsCents: cleanInteger(proofThresholds.minSavingsCents, fallback.proofThresholds.minSavingsCents, { min: 0, max: 1000000 }),
    },
  };
}

function sanitizeValueProofConfig(value, fallback = DEFAULT_APP_CONFIG.valueProof) {
  const source = isPlainObject(value) ? value : {};
  const copyTemplates = isPlainObject(source.copyTemplates) ? source.copyTemplates : {};
  return {
    applyMode: cleanApplyMode(source.applyMode, fallback.applyMode),
    enabled: cleanBoolean(source.enabled, fallback.enabled),
    minDisplayCents: cleanInteger(source.minDisplayCents, fallback.minDisplayCents, { min: 0, max: 1000000 }),
    copyTemplates: {
      dashboard: cleanString(copyTemplates.dashboard, fallback.copyTemplates.dashboard, 160),
      paywall: cleanString(copyTemplates.paywall, fallback.copyTemplates.paywall, 160),
      results: cleanString(copyTemplates.results, fallback.copyTemplates.results, 160),
    },
  };
}

function sanitizeNotificationConfig(value, fallback) {
  if (!isPlainObject(value)) return { ...fallback };
  const route = cleanString(value.route, fallback.route, 32);
  return {
    enabled: cleanBoolean(value.enabled, fallback.enabled),
    id: cleanInteger(value.id, fallback.id, { min: 1, max: 999999 }),
    title: cleanString(value.title, fallback.title, 64),
    bodySingular: cleanString(value.bodySingular, fallback.bodySingular),
    bodyPlural: cleanString(value.bodyPlural, fallback.bodyPlural),
    route: ALLOWED_NOTIFICATION_ROUTES.has(route) ? route : fallback.route,
    iconColor: cleanHexColor(value.iconColor, fallback.iconColor),
    minDelayMinutes: cleanInteger(value.minDelayMinutes, fallback.minDelayMinutes, { min: 1, max: 10080 }),
  };
}

function sanitizeNotificationRuleConfig(value, fallback) {
  const source = isPlainObject(value) ? value : {};
  const quietHours = cleanInteger(source.minQuietHours, fallback.minQuietHours, { min: 0, max: 168 });
  const maxPerDay = cleanInteger(source.maxPerDay, fallback.maxPerDay, { min: 0, max: fallback.maxPerDay });
  const maxPerWeek = cleanInteger(source.maxPerWeek, fallback.maxPerWeek, { min: 0, max: fallback.maxPerWeek });
  const route = cleanString(source.route, fallback.route, 32);
  const base = {
    enabled: cleanBoolean(source.enabled, fallback.enabled),
    minQuietHours: Math.max(quietHours, fallback.minQuietHours),
    maxPerDay: Math.min(maxPerDay, fallback.maxPerDay),
    maxPerWeek: Math.min(maxPerWeek, fallback.maxPerWeek),
  };
  if (fallback.id != null) {
    base.id = cleanInteger(source.id, fallback.id, { min: 1, max: 999999 });
    base.title = cleanString(source.title, fallback.title, 64);
    base.body = cleanString(source.body, fallback.body, 220);
    base.route = ALLOWED_NOTIFICATION_ROUTES.has(route) ? route : fallback.route;
    base.iconColor = cleanHexColor(source.iconColor, fallback.iconColor);
    base.minDelayMinutes = cleanInteger(source.minDelayMinutes, fallback.minDelayMinutes, { min: fallback.minDelayMinutes, max: 10080 });
  }
  if (fallback.daysBefore != null) {
    const daysBefore = cleanInteger(source.daysBefore, fallback.daysBefore, { min: 0, max: fallback.daysBefore });
    base.daysBefore = Math.min(daysBefore, fallback.daysBefore);
  }
  if (fallback.minAmountCents != null) {
    const minAmountCents = cleanInteger(source.minAmountCents, fallback.minAmountCents, { min: 0, max: 10000000 });
    base.minAmountCents = Math.max(minAmountCents, fallback.minAmountCents);
  }
  if (fallback.thresholdPct != null) {
    const thresholdPct = cleanInteger(source.thresholdPct, fallback.thresholdPct, { min: 0, max: 100 });
    base.thresholdPct = Math.max(thresholdPct, fallback.thresholdPct);
  }
  return base;
}

function sanitizeNotificationRulesConfig(value, fallback = DEFAULT_APP_CONFIG.notifications.rules) {
  const source = isPlainObject(value) ? value : {};
  return Object.fromEntries(
    Object.entries(fallback).map(([name, ruleFallback]) => [name, sanitizeNotificationRuleConfig(source[name], ruleFallback)])
  );
}

function normalizeAppConfigEnvelope(value) {
  if (!isPlainObject(value)) return null;
  if (isPlainObject(value.appConfig)) return value.appConfig;
  if (isPlainObject(value.payload?.appConfig)) return value.payload.appConfig;
  return value;
}

function mergeHotSections(currentConfig, nextConfig) {
  return {
    ...currentConfig,
    schemaVersion: nextConfig.schemaVersion,
    configVersion: nextConfig.configVersion,
    generatedAt: nextConfig.generatedAt,
    flags: nextConfig.flags,
    notices: nextConfig.notices,
    valueProof: nextConfig.valueProof.applyMode === "hot" ? nextConfig.valueProof : currentConfig.valueProof,
  };
}

function parseConfigTimestamp(value) {
  const parsed = new Date(String(value || ""));
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

function compareConfigVersion(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  if (!REMOTE_CONFIG_VERSION_PATTERN.test(left) || !REMOTE_CONFIG_VERSION_PATTERN.test(right)) return null;
  return left.localeCompare(right);
}

function isRemoteConfigOlderThanCached(remoteConfig, cachedConfig) {
  if (!isPlainObject(cachedConfig)) return false;
  const remoteTime = parseConfigTimestamp(remoteConfig.generatedAt);
  const cachedTime = parseConfigTimestamp(cachedConfig.generatedAt);
  if (remoteTime && cachedTime) return remoteTime < cachedTime;
  const versionCompare = compareConfigVersion(remoteConfig.configVersion, cachedConfig.configVersion);
  if (versionCompare != null) return versionCompare < 0;
  return true;
}

function readCachedAppConfig() {
  try {
    const cached = localStorage.getItem(APP_CONFIG_STORAGE_KEY);
    if (!cached) return null;
    return sanitizeAppConfig(JSON.parse(cached));
  } catch {
    return null;
  }
}

export function sanitizeAppConfig(value) {
  const config = normalizeAppConfigEnvelope(value);
  if (!isPlainObject(config)) return null;
  if (config.schemaVersion == null) return null;
  if (config.schemaVersion > DEFAULT_APP_CONFIG.schemaVersion) return null;
  if (![1, 2].includes(config.schemaVersion)) return null;

  const plaidSyncReady = sanitizeNotificationConfig(
    config.notifications?.plaidSyncReady,
    DEFAULT_APP_CONFIG.notifications.plaidSyncReady
  );

  return {
    schemaVersion: config.schemaVersion,
    configVersion: cleanString(config.configVersion || config.version, DEFAULT_APP_CONFIG.configVersion, 80),
    generatedAt: cleanString(config.generatedAt, "", 40) || null,
    applyMode: cleanApplyMode(config.applyMode, DEFAULT_APP_CONFIG.applyMode),
    flags: sanitizeFlagsConfig(config.flags),
    experiments: sanitizeExperimentsConfig(config.experiments),
    paywall: sanitizePaywallConfig(config.paywall),
    valueProof: sanitizeValueProofConfig(config.valueProof),
    education: isPlainObject(config.education) ? config.education : null,
    notices: sanitizeServiceNotices(config.notices),
    notifications: {
      plaidSyncReady,
      rules: sanitizeNotificationRulesConfig(config.notifications?.rules),
    },
  };
}

export function applyAppConfig(value, { source = "runtime", hotOnly = false } = {}) {
  const nextConfig = sanitizeAppConfig(value);
  if (!nextConfig) return false;
  activeAppConfig = hotOnly ? mergeHotSections(activeAppConfig, nextConfig) : nextConfig;
  log.info("app-config", "Applied app config", {
    source,
    configVersion: nextConfig.configVersion,
    hotOnly,
  });
  return true;
}

export function injectCachedAppConfig() {
  try {
    const cached = localStorage.getItem(APP_CONFIG_STORAGE_KEY);
    if (!cached) return false;
    if (applyAppConfig(JSON.parse(cached), { source: "cache" })) return true;
    localStorage.removeItem(APP_CONFIG_STORAGE_KEY);
  } catch (error) {
    log.warn("app-config", "Failed to inject cached app config", { error: error?.message || String(error) });
  }
  return false;
}

export function cacheAppConfig(value) {
  const nextConfig = sanitizeAppConfig(value);
  if (!nextConfig) return false;
  try {
    const cachedConfig = readCachedAppConfig();
    if (cachedConfig && isRemoteConfigOlderThanCached(nextConfig, cachedConfig)) {
      log.info("app-config", "Remote app config is older than cached config. Keeping cached config.", {
        remoteVersion: nextConfig.configVersion,
        cachedVersion: cachedConfig.configVersion,
      });
      return false;
    }
    localStorage.setItem(APP_CONFIG_STORAGE_KEY, JSON.stringify(nextConfig));
    localStorage.setItem("ota_app_config_version", nextConfig.configVersion);
    localStorage.setItem("ota_app_config_synced_at", new Date().toISOString());
    return true;
  } catch (error) {
    log.warn("app-config", "Failed to cache app config", { error: error?.message || String(error) });
    return false;
  }
}

export function getAppConfig() {
  return activeAppConfig;
}

export function getFlag(name, fallback = false) {
  const defaultFlag = DEFAULT_APP_CONFIG.flags[name];
  if (defaultFlag?.killSwitch === true) return false;
  const flag = activeAppConfig.flags?.[name];
  if (!flag) return Boolean(fallback);
  return flag.killSwitch === true ? false : flag.enabled === true;
}

export function getExperimentConfig(name) {
  return activeAppConfig.experiments?.[name] || DEFAULT_APP_CONFIG.experiments[name] || null;
}

export function getPaywallConfig() {
  const paywall = activeAppConfig.paywall || DEFAULT_APP_CONFIG.paywall;
  return {
    ...paywall,
    layoutVariant: paywall.layoutVariant === "proof_led" && getFlag("paywallProofLed") ? "proof_led" : "feature_led",
    paywallIntentOrder: getFlag("paywallIntentOrder"),
  };
}

export function getValueProofConfig() {
  return activeAppConfig.valueProof || DEFAULT_APP_CONFIG.valueProof;
}

export function getEducationConfig() {
  return activeAppConfig.education;
}

export function getServiceNotices() {
  return activeServiceNotices(activeAppConfig.notices);
}

export function getNotificationConfig(name) {
  return activeAppConfig.notifications?.[name] || DEFAULT_APP_CONFIG.notifications[name] || null;
}

export function getNotificationRuleConfig(name) {
  return activeAppConfig.notifications?.rules?.[name] || DEFAULT_APP_CONFIG.notifications.rules[name] || null;
}

export function getDefaultAppConfig() {
  return DEFAULT_APP_CONFIG;
}
