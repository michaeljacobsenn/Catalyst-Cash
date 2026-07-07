/**
 * funnelAnalytics.js — Lightweight funnel + support-risk event tracking
 *
 * Tracks key conversion milestones, repeatable interaction events, and
 * operational health signals. Funnel milestones are once-ever locally and
 * retry network delivery only after a conservative backoff if the Worker did
 * not acknowledge them with a 204.
 *
 * Design decisions:
 *  - No PII — only event names, timestamps, device ID, and allowlisted context
 *  - Client-side analytics consent gates all telemetry dispatch
 *  - Support-risk events are non-idempotent because each occurrence matters
 */

import { Capacitor } from "@capacitor/core";
import { getBackendUrl } from "./backendUrl.js";
import { log } from "./logger.js";
import { getIntentAttributionForFunnelEvent } from "./onboarding/intentAnalyticsContext.js";
import { getOrCreateDeviceId } from "./subscription.js";
import { db } from "./utils.js";
const FUNNEL_EVENTS_KEY = "funnel-events";
const SUPPORT_EVENTS_KEY = "support-risk-events";
const TELEMETRY_ANALYTICS_ENABLED_KEY = "share-anonymous-usage-analytics";
const RECENT_GATE_HIT_KEY = "recent-free-gate-hit";
const MAX_SUPPORT_EVENTS = 100;
const MAX_CONTEXT_DEPTH = 3;
const MAX_CONTEXT_KEYS = 20;
const MAX_CONTEXT_ITEMS = 20;
const MAX_STRING_LENGTH = 200;
const MILESTONE_RETRY_BACKOFF_MS = 6 * 60 * 60 * 1000;
const GATE_ATTRIBUTION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FREE_GATE_TYPES = new Set(["history", "chat", "reward_offer"]);
const GATE_ATTRIBUTED_FUNNEL_EVENTS = new Set(["trial_started", "converted", "pro_unlocked"]);
const SAFE_PLAID_DATASETS = new Set(["balances", "transactions", "liabilities", "investments"]);
const TELEMETRY_ENVIRONMENTS = new Set(["production", "testflight", "development"]);
const MAX_BUILD_FIELD_LENGTH = 80;

let telemetryBuildContext = {};

function sanitizeBuildField(value, fallback = "unknown") {
  const text = String(value || "").trim();
  return (text || fallback).replace(/[^a-zA-Z0-9._:+-]/g, "_").slice(0, MAX_BUILD_FIELD_LENGTH);
}

function normalizeTelemetryEnvironment(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "prod" || normalized === "production" || normalized === "appstore" || normalized === "app_store") {
    return "production";
  }
  if (normalized === "testflight" || normalized === "beta") return "testflight";
  if (TELEMETRY_ENVIRONMENTS.has(normalized)) return normalized;
  return null;
}

function resolveDefaultTelemetryEnvironment() {
  return (
    normalizeTelemetryEnvironment(telemetryBuildContext.environment) ||
    normalizeTelemetryEnvironment(import.meta.env.VITE_CATALYST_BUILD_CHANNEL) ||
    normalizeTelemetryEnvironment(import.meta.env.VITE_APP_BUILD_CHANNEL) ||
    normalizeTelemetryEnvironment(import.meta.env.VITE_APP_ENVIRONMENT) ||
    (import.meta.env.PROD ? "production" : "development")
  );
}

function isInternalBuild(environment) {
  const explicitInternal =
    telemetryBuildContext.is_internal === true ||
    telemetryBuildContext.internal === true ||
    import.meta.env.VITE_CATALYST_INTERNAL_BUILD === "1" ||
    import.meta.env.VITE_INTERNAL_BUILD === "1" ||
    globalThis.__CATALYST_INTERNAL_BUILD === true;
  return explicitInternal || environment !== "production" || (import.meta.env.DEV === true && import.meta.env.PROD !== true) || !Capacitor.isNativePlatform();
}

export function setTelemetryBuildContext(context = {}) {
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    telemetryBuildContext = {};
    return getTelemetryBuildContext();
  }
  telemetryBuildContext = {
    ...telemetryBuildContext,
    ...(context.environment ? { environment: context.environment } : {}),
    ...(context.app_version || context.version ? { app_version: context.app_version || context.version } : {}),
    ...(context.build || context.buildNumber ? { build: context.build || context.buildNumber } : {}),
    ...(context.is_internal != null ? { is_internal: context.is_internal === true } : {}),
    ...(context.internal != null ? { internal: context.internal === true } : {}),
  };
  return getTelemetryBuildContext();
}

export function getTelemetryBuildContext() {
  const environment = resolveDefaultTelemetryEnvironment();
  return {
    environment,
    app_version: sanitizeBuildField(
      telemetryBuildContext.app_version ||
      import.meta.env.VITE_CATALYST_APP_VERSION ||
      import.meta.env.VITE_APP_VERSION
    ),
    build: sanitizeBuildField(
      telemetryBuildContext.build ||
      import.meta.env.VITE_CATALYST_BUILD_NUMBER ||
      import.meta.env.VITE_APP_BUILD ||
      import.meta.env.VITE_BUILD_NUMBER
    ),
    is_internal: isInternalBuild(environment),
  };
}

export const VALID_PLAID_TELEMETRY_EVENTS = new Set([
  "plaid_link_started",
  "plaid_link_succeeded",
  "plaid_link_exited",
  "plaid_exchange_failed",
  "plaid_limit_blocked",
  "plaid_refresh_requested",
  "plaid_refresh_result",
  "plaid_stale_snapshot_seen",
  "plaid_reconnect_started",
  "plaid_reconnect_succeeded",
  "plaid_reconnect_failed",
  "manual_fallback_used",
  "ledger_preview_opened",
  "ledger_preview_upgraded",
  "plaid_cost_summary_joined_to_conversion",
]);

export const PLAID_TELEMETRY_CONTEXT_KEYS = new Set([
  "tier",
  "surface",
  "source",
  "reason",
  "reconnect",
  "manual",
  "background",
  "cooldownState",
  "result",
  "datasets",
  "limit",
  "existingConnectionCount",
  "existingItemCount",
  "connectionCount",
  "refreshedItemCount",
  "cachedItemCount",
  "failedItemCount",
  "retryAfterMs",
  "accountCountBucket",
  "transactionCountBucket",
  "cachedAgeBucket",
  "ageBucket",
  "durationBucket",
  "errorCode",
  "errorType",
  "status",
  "knownIssue",
  "retryable",
  "institutionId",
  "institutionIdKnown",
  "recordType",
  "count",
  "hasPlaid",
  "priorEventSeen",
  "daysSincePreview",
  "tierBefore",
  "plan",
  "linkedItemCount",
  "cost30d",
  "converted",
  "retained",
  "activeDays",
]);

export const VALID_INTERACTION_EVENTS = new Set([
  "paywall_view",
  "free_gate_hit",
  "demo_loaded",
  "demo_exited",
  "first_best_card_lookup",
  "value_proof_viewed",
  "value_proof_breakdown_opened",
  "freshness_badge_tapped",
  "savings_outcome_recorded",
  "potential_opportunities_viewed",
  "potential_opportunity_cta_tapped",
  "potential_opportunity_realized",
  "notification_tapped",
  "setup_module_completed",
  "setup_plan_preview_shown", "plan_card_viewed", "plan_card_cta_tapped",
]);

const REPEATABLE_FUNNEL_EVENTS = new Set([
  "goals_updated",
]);

const GOALS_UPDATED_SOURCES = new Set([
  "dashboard_plan_card",
  "results_goal_chip",
  "settings_direct",
]);

export const INTERACTION_CONTEXT_KEYS = new Set([
  "layoutVariant",
  "requestedVariant",
  "experimentArm",
  "cohort",
  "surface",
  "source",
  "mode",
  "category",
  "matchSource",
  "hasAmount",
  "healthy",
  "demo",
  "scenarioId",
  "ruleId",
  "outcome",
  "status",
  "badge",
  "variant",
  "reason",
  "gate",
  "tier",
  "priorRealAuditCountBucket",
  "qualifyingValueProof",
  "sourceCountBucket",
  "sourceTypes",
  "hasRealizedProof",
  "sourceType",
  "action",
  "realizedKind",
  "daysToRealizeBucket",
  "daysSinceFirstOpenBucket",
  "permissionGranted",
  "intents",
  "moneyFeeling",
  "coverage",
  "module",
  "intentCount",
  "numericCards", "primaryIntent", "intentOrderApplied",
]);

const FORBIDDEN_PLAID_CONTEXT_KEY_PATTERN =
  /(?:access|public|processor)_?token|item_?id|account_?id|transaction_?id|account_?(?:name|mask|number)|official_?name|routing_?number|balance|amount|merchant|metadata|raw|plaid.*(?:account|transaction|institution|metadata)|error_?object/i;
const FORBIDDEN_INTERACTION_CONTEXT_KEY_PATTERN =
  /(?:access|public|processor)_?token|item_?id|account_?id|transaction_?id|card_?id|card_?name|account|balance|amount|merchant|name|metadata|raw|token/i;

function sanitizeTelemetryString(value) {
  return String(value ?? "")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[EMAIL]")
    .replace(/\b\d{3}[-.]?\d{3}[-.]?\d{4}\b/g, "[PHONE]")
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, "Bearer [REDACTED]")
    .replace(/sk-[A-Za-z0-9]{20,}/g, "[API_KEY]")
    .replace(/\b[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}\b/gi, "[UUID]")
    .replace(/\b[A-Za-z0-9]{32,}\b/g, "[TOKEN]")
    .slice(0, MAX_STRING_LENGTH);
}

function sanitizeTelemetryContext(value, depth = 0) {
  if (depth >= MAX_CONTEXT_DEPTH) return undefined;
  if (value == null) return value;
  if (typeof value === "string") return sanitizeTelemetryString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_CONTEXT_ITEMS)
      .map((item) => sanitizeTelemetryContext(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, MAX_CONTEXT_KEYS)
        .map(([key, item]) => [sanitizeTelemetryString(key), sanitizeTelemetryContext(item, depth + 1)])
        .filter(([, item]) => item !== undefined)
    );
  }
  return sanitizeTelemetryString(value);
}

function sanitizePlaidTelemetryValue(key, value) {
  if (value == null) return value;

  if (key === "datasets") {
    if (Array.isArray(value)) {
      const datasets = value
        .map(item => String(item || "").trim().toLowerCase())
        .filter(item => SAFE_PLAID_DATASETS.has(item));
      return datasets.length > 0 ? Array.from(new Set(datasets)) : undefined;
    }
    if (typeof value === "object") {
      const datasets = Object.entries(value)
        .filter(([, enabled]) => Boolean(enabled))
        .map(([dataset]) => String(dataset || "").trim().toLowerCase())
        .filter(dataset => SAFE_PLAID_DATASETS.has(dataset));
      return datasets.length > 0 ? Array.from(new Set(datasets)) : undefined;
    }
    const dataset = String(value || "").trim().toLowerCase();
    return SAFE_PLAID_DATASETS.has(dataset) ? [dataset] : undefined;
  }

  if (typeof value === "string") return sanitizeTelemetryString(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const sanitizedItems = value
      .slice(0, MAX_CONTEXT_ITEMS)
      .map(item => {
        if (typeof item === "string") return sanitizeTelemetryString(item);
        if (typeof item === "number") return Number.isFinite(item) ? item : undefined;
        if (typeof item === "boolean") return item;
        return undefined;
      })
      .filter(item => item !== undefined);
    return sanitizedItems.length > 0 ? sanitizedItems : undefined;
  }

  return undefined;
}

function sanitizeInteractionTelemetryValue(key, value) {
  if (value == null) return value;
  if (key === "intents" && Array.isArray(value)) {
    const intents = value
      .slice(0, MAX_CONTEXT_ITEMS)
      .map(item => sanitizeTelemetryString(item))
      .filter(Boolean);
    return intents.length > 0 ? Array.from(new Set(intents)) : undefined;
  }
  if (key === "sourceTypes" && Array.isArray(value)) {
    const sourceTypes = value
      .slice(0, MAX_CONTEXT_ITEMS)
      .map(item => sanitizeTelemetryString(item))
      .filter(Boolean);
    return sourceTypes.length > 0 ? Array.from(new Set(sourceTypes)) : undefined;
  }
  if (typeof value === "string") return sanitizeTelemetryString(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  return undefined;
}

export function isValidPlaidTelemetryEvent(eventName) {
  return VALID_PLAID_TELEMETRY_EVENTS.has(String(eventName || ""));
}

export function isValidInteractionEvent(eventName) {
  return VALID_INTERACTION_EVENTS.has(String(eventName || ""));
}

export function buildPlaidTelemetryContext(context = {}) {
  if (!context || typeof context !== "object" || Array.isArray(context)) return {};

  const safeEntries = [];
  for (const [rawKey, rawValue] of Object.entries(context)) {
    const key = String(rawKey || "").trim();
    if (!PLAID_TELEMETRY_CONTEXT_KEYS.has(key)) continue;
    if (FORBIDDEN_PLAID_CONTEXT_KEY_PATTERN.test(key)) continue;

    const value = sanitizePlaidTelemetryValue(key, rawValue);
    if (value === undefined) continue;
    safeEntries.push([key, value]);
    if (safeEntries.length >= PLAID_TELEMETRY_CONTEXT_KEYS.size) break;
  }

  return Object.fromEntries(safeEntries);
}

export function buildInteractionTelemetryContext(context = {}) {
  if (!context || typeof context !== "object" || Array.isArray(context)) return {};

  const safeEntries = [];
  for (const [rawKey, rawValue] of Object.entries(context)) {
    const key = String(rawKey || "").trim();
    if (!INTERACTION_CONTEXT_KEYS.has(key)) continue;
    if (key !== "hasAmount" && FORBIDDEN_INTERACTION_CONTEXT_KEY_PATTERN.test(key)) continue;

    const value = sanitizeInteractionTelemetryValue(key, rawValue);
    if (value === undefined) continue;
    safeEntries.push([key, value]);
    if (safeEntries.length >= INTERACTION_CONTEXT_KEYS.size) break;
  }

  return Object.fromEntries(safeEntries);
}

export async function getTelemetryAnalyticsEnabled() {
  try {
    const enabled = await db.get(TELEMETRY_ANALYTICS_ENABLED_KEY);
    return enabled !== false;
  } catch {
    return true;
  }
}

export async function setTelemetryAnalyticsEnabled(enabled) {
  const nextEnabled = enabled !== false;
  await db.set(TELEMETRY_ANALYTICS_ENABLED_KEY, nextEnabled);
  return nextEnabled;
}

// Funnel milestones — idempotent (first occurrence only)

const VALID_FUNNEL_EVENTS = new Set([
  "app_opened",
  "setup_started",
  "setup_intent_selected",
  "goals_updated",
  "setup_completed",
  "first_audit_completed",
  "backup_configured",
  "trial_started",
  "converted",
  "churned",
  "bank_connected",
  "first_export",
  "apple_id_linked",
  "pro_unlocked",
  "first_reward_offer_created",
  "first_qualifying_proof",
  "winback_scheduled",
]);

function normalizeFunnelEventRecord(record) {
  if (typeof record === "number" && Number.isFinite(record)) {
    return { recordedAt: record };
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const recordedAt = Number(record.recordedAt || record.ts || 0);
  if (!Number.isFinite(recordedAt) || recordedAt <= 0) return null;
  const normalized = { recordedAt };
  const deliveredAt = Number(record.deliveredAt || 0);
  const lastAttemptAt = Number(record.lastAttemptAt || 0);
  if (Number.isFinite(deliveredAt) && deliveredAt > 0) normalized.deliveredAt = deliveredAt;
  if (Number.isFinite(lastAttemptAt) && lastAttemptAt > 0) normalized.lastAttemptAt = lastAttemptAt;
  const context = buildInteractionTelemetryContext(record.context);
  if (Object.keys(context).length > 0) normalized.context = context;
  return normalized;
}

function normalizeFunnelEvents(rawEvents = {}) {
  if (!rawEvents || typeof rawEvents !== "object" || Array.isArray(rawEvents)) {
    return { events: {}, changed: Boolean(rawEvents) };
  }

  const events = {};
  let changed = false;
  for (const [eventName, record] of Object.entries(rawEvents)) {
    const normalized = normalizeFunnelEventRecord(record);
    if (!normalized) {
      changed = true;
      continue;
    }
    events[eventName] = normalized;
    if (record !== normalized) changed = true;
  }
  return { events, changed };
}

function shouldAttemptMilestoneDelivery(record, now = Date.now()) {
  if (!record?.recordedAt || record.deliveredAt) return false;
  if (!record.lastAttemptAt) return true;
  return now - record.lastAttemptAt >= MILESTONE_RETRY_BACKOFF_MS;
}

async function markMilestoneAttempt(eventName, events, now) {
  events[eventName] = { ...events[eventName], lastAttemptAt: now };
  await db.set(FUNNEL_EVENTS_KEY, events);
}

async function markMilestoneDelivered(eventName, events, now = Date.now()) {
  events[eventName] = { ...events[eventName], deliveredAt: now };
  await db.set(FUNNEL_EVENTS_KEY, events);
}

async function attemptMilestoneDelivery(eventName, events, now = Date.now()) {
  if (!shouldAttemptMilestoneDelivery(events[eventName], now)) return false;
  if (!import.meta.env.PROD || !(await getTelemetryAnalyticsEnabled())) return false;

  await markMilestoneAttempt(eventName, events, now);
  const delivered = await sendFunnelTelemetry(eventName, events[eventName]?.context, "funnel");
  if (delivered) await markMilestoneDelivered(eventName, events);
  return delivered;
}

/**
 * Record a funnel milestone. Idempotent locally; recorded-but-undelivered
 * milestones may retry after the backoff until the Worker returns 204.
 * @param {string} eventName - One of VALID_FUNNEL_EVENTS
 */
export async function trackFunnel(eventName, context = {}) {
  if (!VALID_FUNNEL_EVENTS.has(eventName)) return false;

  try {
    const { events, changed } = normalizeFunnelEvents((await db.get(FUNNEL_EVENTS_KEY)) || {});
    const now = Date.now();
    let shouldPersist = changed;
    if (!events[eventName]) {
      const intentAttribution = await getIntentAttributionForFunnelEvent(eventName);
      const gateAttribution = GATE_ATTRIBUTED_FUNNEL_EVENTS.has(eventName)
        ? await getRecentGateAttribution()
        : {};
      const safeContext = buildInteractionTelemetryContext({
        ...intentAttribution,
        ...context,
        ...gateAttribution,
      });
      events[eventName] = {
        recordedAt: now,
        ...(Object.keys(safeContext).length > 0 ? { context: safeContext } : {}),
      };
      shouldPersist = true;
    }

    if (shouldPersist) await db.set(FUNNEL_EVENTS_KEY, events);
    await attemptMilestoneDelivery(eventName, events, now);
    return true;
  } catch (err) {
    void log.warn("funnel", "Failed to track funnel event", { event: eventName, error: err?.message });
    return false;
  }
}

export async function trackRepeatableFunnel(eventName, context = {}) {
  if (!VALID_FUNNEL_EVENTS.has(eventName) || !REPEATABLE_FUNNEL_EVENTS.has(eventName)) return false;

  try {
    const safeContext = buildInteractionTelemetryContext(context);
    return await sendFunnelTelemetry(eventName, safeContext, "funnel");
  } catch (err) {
    void log.warn("funnel", "Failed to track repeatable funnel event", { event: eventName, error: err?.message });
    return false;
  }
}

export function trackGoalsUpdated(context = {}) {
  const source = GOALS_UPDATED_SOURCES.has(context?.source) ? context.source : "settings_direct";
  return trackRepeatableFunnel("goals_updated", {
    primaryIntent: context?.primaryIntent ?? null,
    intentCount: context?.intentCount,
    coverage: context?.coverage,
    source,
  });
}

export async function retryUndeliveredFunnelMilestones() {
  try {
    const { events, changed } = normalizeFunnelEvents((await db.get(FUNNEL_EVENTS_KEY)) || {});
    if (changed) await db.set(FUNNEL_EVENTS_KEY, events);
    const now = Date.now();
    await Promise.all(
      Object.keys(events)
        .filter((eventName) => VALID_FUNNEL_EVENTS.has(eventName))
        .map((eventName) => attemptMilestoneDelivery(eventName, events, now))
    );
    return true;
  } catch (err) {
    void log.warn("funnel", "Failed to retry funnel telemetry", { error: err?.message });
    return false;
  }
}

export async function trackAppOpened() {
  await trackFunnel("app_opened");
  await retryUndeliveredFunnelMilestones();
}

/**
 * Check whether a funnel milestone has been reached.
 * @param {string} eventName
 * @returns {Promise<boolean>}
 */
export async function hasFunnelEvent(eventName) {
  try {
    const { events } = normalizeFunnelEvents((await db.get(FUNNEL_EVENTS_KEY)) || {});
    return Boolean(events[eventName]?.recordedAt);
  } catch {
    return false;
  }
}

/**
 * Get all recorded funnel events with timestamps.
 * @returns {Promise<Record<string, number>>}
 */
export async function getFunnelEvents() {
  try {
    const { events } = normalizeFunnelEvents((await db.get(FUNNEL_EVENTS_KEY)) || {});
    return Object.fromEntries(Object.entries(events).map(([eventName, record]) => [eventName, record.recordedAt]));
  } catch {
    return {};
  }
}

export async function getFunnelDeliveryState() {
  try {
    const { events } = normalizeFunnelEvents((await db.get(FUNNEL_EVENTS_KEY)) || {});
    return events;
  } catch {
    return {};
  }
}

// Support-risk events — non-idempotent (each occurrence matters)

const VALID_SUPPORT_EVENTS = new Set([
  "restore_failed",
  "sync_failed",
  "plaid_reconnect_failed",
  "export_used",
  "vault_sync_failed",
  "recovery_restore_failed",
]);

/**
 * Record a support-risk event. Non-idempotent — every occurrence is logged.
 * @param {string} eventName - One of VALID_SUPPORT_EVENTS
 * @param {Record<string, unknown>} [context] - Optional context (no PII)
 */
export async function trackSupportEvent(eventName, context = {}) {
  if (!VALID_SUPPORT_EVENTS.has(eventName)) return false;

  try {
    const safeContext = isValidPlaidTelemetryEvent(eventName)
      ? buildPlaidTelemetryContext(context)
      : sanitizeTelemetryContext(context) || {};
    const events = (await db.get(SUPPORT_EVENTS_KEY)) || [];
    events.push({
      event: eventName,
      ts: Date.now(),
      context: safeContext,
    });

    const trimmed = events.length > MAX_SUPPORT_EVENTS ? events.slice(-MAX_SUPPORT_EVENTS) : events;
    await db.set(SUPPORT_EVENTS_KEY, trimmed);

    void sendFunnelTelemetry(eventName, safeContext, "support");
    return true;
  } catch (err) {
    void log.warn("funnel", "Failed to track support event", { event: eventName, error: err?.message });
    return false;
  }
}

/**
 * Get support-risk event history.
 * @returns {Promise<Array<{event: string, ts: number, context: Record<string, unknown>}>>}
 */
export async function getSupportEvents() {
  try {
    return (await db.get(SUPPORT_EVENTS_KEY)) || [];
  } catch {
    return [];
  }
}

// Repeatable interactions — no local milestone semantics

export async function trackInteraction(eventName, context = {}) {
  if (!isValidInteractionEvent(eventName)) return false;

  try {
    const safeContext = buildInteractionTelemetryContext(context);
    return await sendFunnelTelemetry(eventName, safeContext, "funnel");
  } catch (err) {
    void log.warn("funnel", "Failed to track interaction event", { event: eventName, error: err?.message });
    return false;
  }
}

export function getPriorRealAuditCountBucket(count) {
  const normalizedCount = Math.max(0, Math.floor(Number(count) || 0));
  if (normalizedCount === 0) return "0";
  if (normalizedCount === 1) return "1";
  if (normalizedCount <= 3) return "2-3";
  if (normalizedCount <= 7) return "4-7";
  if (normalizedCount <= 11) return "8-11";
  return "12+";
}

async function getRecentGateAttribution(now = Date.now()) {
  const stored = await db.get(RECENT_GATE_HIT_KEY).catch(() => null);
  const recordedAt = Number(stored?.recordedAt || 0);
  if (!recordedAt || now - recordedAt > GATE_ATTRIBUTION_MAX_AGE_MS) return {};
  return buildInteractionTelemetryContext(stored.context);
}

async function trackFreeGateHit(gate, context = {}) {
  if (!FREE_GATE_TYPES.has(gate)) return false;
  if (context.demo === true || context.isTest === true || context.test === true) return false;

  const safeContext = buildInteractionTelemetryContext({
    gate,
    tier: context.tier,
    priorRealAuditCountBucket: context.priorRealAuditCountBucket,
    qualifyingValueProof: context.qualifyingValueProof === true,
    surface: context.surface,
    cohort: context.cohort,
    experimentArm: context.experimentArm,
  });
  await db.set(RECENT_GATE_HIT_KEY, { recordedAt: Date.now(), context: safeContext });
  return trackInteraction("free_gate_hit", safeContext);
}

export function trackHistoryGateHit(context = {}) {
  return trackFreeGateHit("history", context);
}

export function trackChatGateHit(context = {}) {
  return trackFreeGateHit("chat", context);
}

export function trackRewardOfferGateHit(context = {}) {
  return trackFreeGateHit("reward_offer", context);
}

export function trackFirstRewardOfferCreated(context = {}) {
  if (context.demo === true || context.isTest === true || context.test === true) return Promise.resolve(false);
  const source = context.source === "catalog" ? "catalog" : "manual";
  return trackFunnel("first_reward_offer_created", {
    source,
    cohort: context.cohort,
  });
}

export async function trackPaywallView(layoutVariant = "feature_led", context = {}) {
  const gateAttribution = await getRecentGateAttribution();
  return trackInteraction("paywall_view", {
    ...context,
    ...gateAttribution,
    intentOrderApplied: context.intentOrderApplied === true,
    layoutVariant,
    surface: "paywall",
  });
}

export function trackDemoLoaded(scenarioId) {
  return trackInteraction("demo_loaded", { demo: true, scenarioId });
}

export function trackDemoExited(scenarioId) {
  return trackInteraction("demo_exited", { demo: true, scenarioId });
}

export function trackFirstBestCardLookup(context = {}) {
  return trackInteraction("first_best_card_lookup", { surface: "best_card", ...context });
}

export function trackValueProofViewed(context = {}) {
  return trackInteraction("value_proof_viewed", { surface: "value_proof", ...context });
}

export function trackValueProofBreakdownOpened(context = {}) {
  return trackInteraction("value_proof_breakdown_opened", { surface: "value_proof", ...context });
}

export function trackFreshnessBadgeTapped(context = {}) {
  return trackInteraction("freshness_badge_tapped", context);
}

export function trackSavingsOutcomeRecorded(context = {}) {
  return trackInteraction("savings_outcome_recorded", context);
}

export function trackPotentialOpportunitiesViewed(context = {}) {
  return trackInteraction("potential_opportunities_viewed", context);
}

export function trackPotentialOpportunityCtaTapped(context = {}) {
  return trackInteraction("potential_opportunity_cta_tapped", context);
}

export function trackPotentialOpportunityRealized(context = {}) {
  return trackInteraction("potential_opportunity_realized", context);
}

export function trackNotificationTapped(ruleId) {
  return trackInteraction("notification_tapped", { ruleId });
}

// Telemetry dispatch

async function sendFunnelTelemetry(eventName, context, type = "funnel") {
  if (!import.meta.env.PROD) return false;
  if (!(await getTelemetryAnalyticsEnabled())) return false;

  try {
    const deviceId = await getOrCreateDeviceId();
    const safeContext = sanitizeTelemetryContext(context);
    let identityHeaders = {};
    if (eventName === "free_gate_hit" || safeContext?.gate) {
      try {
        const { buildIdentityHeaders } = await import("./identitySession.js");
        identityHeaders = await buildIdentityHeaders();
      } catch {
        return false;
      }
    }
    const response = await fetch(`${getBackendUrl()}/api/v1/telemetry/funnel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Device-ID": deviceId,
        ...identityHeaders,
      },
      body: JSON.stringify({
        event: eventName,
        timestamp: new Date().toISOString(),
        type,
        telemetry: getTelemetryBuildContext(),
        ...(safeContext && Object.keys(safeContext).length > 0 ? { context: safeContext } : {}),
      }),
      keepalive: true,
    });
    return response.status === 204;
  } catch {
    return false;
  }
}

export async function trackPlaidTelemetry(eventName, context = {}, type = "funnel") {
  if (!isValidPlaidTelemetryEvent(eventName)) return false;

  try {
    const safeContext = buildPlaidTelemetryContext(context);
    return await sendFunnelTelemetry(eventName, safeContext, type === "support" ? "support" : "funnel");
  } catch (err) {
    void log.warn("funnel", "Failed to track Plaid telemetry event", { event: eventName, error: err?.message });
    return false;
  }
}

export { VALID_FUNNEL_EVENTS, VALID_SUPPORT_EVENTS, TELEMETRY_ANALYTICS_ENABLED_KEY };
