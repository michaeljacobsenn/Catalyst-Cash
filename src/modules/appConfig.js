import { log } from "./logger.js";

const APP_CONFIG_STORAGE_KEY = "ota_app_config_v1";
const MAX_STRING_LENGTH = 220;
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
  schemaVersion: 1,
  configVersion: "bundled-2026-06-07.1",
  generatedAt: null,
  applyMode: "next_app_restart",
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

function cleanPositiveInteger(value, fallback, { min = 1, max = 999999 } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return fallback;
  return number;
}

function cleanHexColor(value, fallback) {
  const text = String(value || "").trim();
  return /^#[0-9A-Fa-f]{6}$/.test(text) ? text : fallback;
}

function sanitizeNotificationConfig(value, fallback) {
  if (!isPlainObject(value)) return fallback;
  const route = cleanString(value.route, fallback.route, 32);
  return {
    enabled: cleanBoolean(value.enabled, fallback.enabled),
    id: cleanPositiveInteger(value.id, fallback.id),
    title: cleanString(value.title, fallback.title, 64),
    bodySingular: cleanString(value.bodySingular, fallback.bodySingular),
    bodyPlural: cleanString(value.bodyPlural, fallback.bodyPlural),
    route: ALLOWED_NOTIFICATION_ROUTES.has(route) ? route : fallback.route,
    iconColor: cleanHexColor(value.iconColor, fallback.iconColor),
    minDelayMinutes: cleanPositiveInteger(value.minDelayMinutes, fallback.minDelayMinutes, { min: 1, max: 10080 }),
  };
}

function normalizeAppConfigEnvelope(value) {
  if (!isPlainObject(value)) return null;
  if (isPlainObject(value.appConfig)) return value.appConfig;
  if (isPlainObject(value.payload?.appConfig)) return value.payload.appConfig;
  return value;
}

export function sanitizeAppConfig(value) {
  const config = normalizeAppConfigEnvelope(value);
  if (!isPlainObject(config)) return null;
  if (config.schemaVersion !== 1) return null;

  const plaidSyncReady = sanitizeNotificationConfig(
    config.notifications?.plaidSyncReady,
    DEFAULT_APP_CONFIG.notifications.plaidSyncReady
  );

  return {
    schemaVersion: 1,
    configVersion: cleanString(config.configVersion || config.version, DEFAULT_APP_CONFIG.configVersion, 80),
    generatedAt: cleanString(config.generatedAt, "", 40) || null,
    applyMode: cleanString(config.applyMode, DEFAULT_APP_CONFIG.applyMode, 40),
    notifications: {
      plaidSyncReady,
    },
  };
}

export function applyAppConfig(value, { source = "runtime" } = {}) {
  const nextConfig = sanitizeAppConfig(value);
  if (!nextConfig) return false;
  activeAppConfig = nextConfig;
  log.info("app-config", "Applied app config", {
    source,
    configVersion: nextConfig.configVersion,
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

export function getNotificationConfig(name) {
  return activeAppConfig.notifications?.[name] || DEFAULT_APP_CONFIG.notifications[name] || null;
}

export function getDefaultAppConfig() {
  return DEFAULT_APP_CONFIG;
}
