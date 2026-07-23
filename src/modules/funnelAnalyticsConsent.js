import { log } from "./logger.js";
import { db } from "./utils.js";

const FUNNEL_EVENTS_KEY = "funnel-events";
const SUPPORT_EVENTS_KEY = "support-risk-events";
const TELEMETRY_ANALYTICS_ENABLED_KEY = "share-anonymous-usage-analytics";
const TELEMETRY_DEVICE_ID_KEY = "telemetry-device-id-v1";
const TELEMETRY_CLEANUP_PENDING_KEY = "telemetry-cleanup-pending-v1";
const PRODUCT_MILESTONES_KEY = "product-milestones";
const RECENT_GATE_HIT_KEY = "recent-free-gate-hit";
const ESSENTIAL_PRODUCT_MILESTONES = new Set(["bank_connected", "first_export"]);

let consentRevision = 0;
let consentMutationPending = false;
let sessionCollectionBlocked = false;
let lastCleanupComplete = true;
let storageQueue = Promise.resolve();
let deviceIdPromise = null;
const activeRequests = new Set();

/**
 * Serialize local analytics mutations so revocation cleanup cannot race with
 * an already-started milestone write.
 * @template T
 * @param {() => Promise<T>} operation
 * @returns {Promise<T>}
 */
export function enqueueAnalyticsStorageOperation(operation) {
  const pending = storageQueue.catch(() => undefined).then(operation);
  storageQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function abortActiveTelemetryRequests() {
  for (const controller of activeRequests) controller.abort();
  activeRequests.clear();
}

export function registerActiveTelemetryRequest(controller) {
  if (controller) activeRequests.add(controller);
}

export function unregisterActiveTelemetryRequest(controller) {
  if (controller) activeRequests.delete(controller);
}

function isValidTelemetryDeviceId(value) {
  return typeof value === "string" && /^analytics_[A-Za-z0-9_-]{8,48}$/.test(value);
}

function createTelemetryDeviceId() {
  const randomPart = globalThis.crypto?.randomUUID?.().replace(/-/g, "") ||
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `analytics_${randomPart.slice(0, 48).padEnd(8, "0")}`;
}

export function getTelemetryConsentRevision() {
  return consentRevision;
}

export async function getOrCreateTelemetryDeviceId(expectedConsentRevision) {
  if (!deviceIdPromise) {
    const pending = (async () => {
      const storedId = await db.get(TELEMETRY_DEVICE_ID_KEY);
      if (isValidTelemetryDeviceId(storedId)) return storedId;

      const nextId = createTelemetryDeviceId();
      if (
        sessionCollectionBlocked || consentMutationPending ||
        expectedConsentRevision !== consentRevision
      ) {
        throw new Error("Analytics consent changed before identifier creation");
      }
      const persisted = await db.set(TELEMETRY_DEVICE_ID_KEY, nextId);
      if (persisted !== true) throw new Error("Could not persist telemetry identifier");
      if (
        sessionCollectionBlocked || consentMutationPending ||
        expectedConsentRevision !== consentRevision
      ) {
        await db.del(TELEMETRY_DEVICE_ID_KEY);
        throw new Error("Analytics consent changed during identifier creation");
      }
      return nextId;
    })();
    deviceIdPromise = pending;
    void pending.finally(() => {
      if (deviceIdPromise === pending) deviceIdPromise = null;
    }).catch(() => undefined);
  }
  return deviceIdPromise;
}

async function preserveEssentialProductMilestones() {
  try {
    const rawFunnelEvents = (await db.get(FUNNEL_EVENTS_KEY)) || {};
    const stored = await db.get(PRODUCT_MILESTONES_KEY);
    const milestones = stored && typeof stored === "object" && !Array.isArray(stored)
      ? { ...stored }
      : {};
    let changed = false;
    for (const eventName of ESSENTIAL_PRODUCT_MILESTONES) {
      const recordedAt = Number(rawFunnelEvents?.[eventName]?.recordedAt || rawFunnelEvents?.[eventName] || 0);
      if (recordedAt > 0 && !Number(milestones[eventName])) {
        milestones[eventName] = recordedAt;
        changed = true;
      }
    }
    if (changed && (await db.set(PRODUCT_MILESTONES_KEY, milestones)) !== true) {
      void log.warn("funnel", "Could not preserve local product milestone state during analytics cleanup");
    }
  } catch (error) {
    void log.warn("funnel", "Could not preserve local product milestone state during analytics cleanup", {
      error: error?.message,
    });
  }
}

async function clearStoredAnalyticsState() {
  deviceIdPromise = null;
  await preserveEssentialProductMilestones();
  const keys = [FUNNEL_EVENTS_KEY, SUPPORT_EVENTS_KEY, RECENT_GATE_HIT_KEY, TELEMETRY_DEVICE_ID_KEY];
  const deletionResults = await Promise.all(keys.map(async (key) => {
    try {
      await db.del(key);
      if ((await db.get(key)) == null) return true;
      await db.del(key);
      return (await db.get(key)) == null;
    } catch {
      return false;
    }
  }));
  const failedDeletes = deletionResults.filter((deleted) => !deleted).length;
  if (failedDeletes > 0) {
    void log.warn("funnel", "Analytics sharing is off, but local analytics cleanup was incomplete", {
      failedDeletes,
    });
  }
  lastCleanupComplete = failedDeletes === 0;
  return lastCleanupComplete;
}

async function clearCleanupPendingMarker() {
  try {
    await db.del(TELEMETRY_CLEANUP_PENDING_KEY);
    return (await db.get(TELEMETRY_CLEANUP_PENDING_KEY)) == null;
  } catch {
    return false;
  }
}

async function verifyDisabledAnalyticsCleanup() {
  sessionCollectionBlocked = true;
  abortActiveTelemetryRequests();
  const cleanupComplete = await clearStoredAnalyticsState();
  const markerCleared = cleanupComplete
    ? await clearCleanupPendingMarker()
    : false;
  lastCleanupComplete = cleanupComplete && markerCleared;
  return lastCleanupComplete;
}

export async function getTelemetryAnalyticsConsentState() {
  try {
    const [storedPreference, cleanupPending] = await Promise.all([
      db.get(TELEMETRY_ANALYTICS_ENABLED_KEY),
      db.get(TELEMETRY_CLEANUP_PENDING_KEY),
    ]);
    const cleanupComplete = storedPreference === false
      ? await verifyDisabledAnalyticsCleanup()
      : cleanupPending !== true && lastCleanupComplete;
    return {
      enabled: !sessionCollectionBlocked && storedPreference === true,
      readable: true,
      cleanupComplete,
      sessionBlocked: sessionCollectionBlocked,
      persistedEnabled: storedPreference === true,
    };
  } catch {
    // A storage read failure means we cannot prove consent. Make that
    // fail-closed decision authoritative for the rest of this runtime, not
    // merely descriptive in the returned state.
    sessionCollectionBlocked = true;
    abortActiveTelemetryRequests();
    return {
      enabled: false,
      readable: false,
      cleanupComplete: false,
      sessionBlocked: true,
      persistedEnabled: null,
    };
  }
}

export async function getTelemetryAnalyticsEnabled() {
  return (await getTelemetryAnalyticsConsentState()).enabled;
}

export async function isTelemetryCollectionEnabled() {
  if (consentMutationPending || sessionCollectionBlocked) return false;
  return getTelemetryAnalyticsEnabled();
}

export function setTelemetryAnalyticsEnabled(enabled) {
  const nextEnabled = enabled === true;
  const preferenceRevision = ++consentRevision;
  consentMutationPending = true;
  if (!nextEnabled) {
    sessionCollectionBlocked = true;
    abortActiveTelemetryRequests();
  }

  const operation = enqueueAnalyticsStorageOperation(async () => {
    if (nextEnabled) {
      if (!(await clearStoredAnalyticsState()) || !(await clearCleanupPendingMarker())) {
        throw new Error("Could not clear prior analytics state before enabling sharing");
      }
    }
    let persisted = false;
    try {
      persisted = await db.set(TELEMETRY_ANALYTICS_ENABLED_KEY, nextEnabled);
    } catch (error) {
      throw new Error("Could not persist analytics preference", { cause: error });
    }
    if (persisted !== true) throw new Error("Could not persist analytics preference");
    if (nextEnabled) {
      lastCleanupComplete = true;
      sessionCollectionBlocked = false;
    } else {
      const pendingSaved = await db.set(TELEMETRY_CLEANUP_PENDING_KEY, true).catch(() => false);
      const cleanupComplete = await clearStoredAnalyticsState();
      const markerCleared = cleanupComplete && pendingSaved === true
        ? await clearCleanupPendingMarker()
        : false;
      lastCleanupComplete = cleanupComplete && markerCleared;
      // Keep the immediate runtime gate closed even after the durable false
      // preference is acknowledged. Only a later explicit, fully successful
      // enable operation may clear a session-level collection block.
    }
    return nextEnabled;
  });

  return operation.finally(() => {
    if (preferenceRevision === consentRevision) consentMutationPending = false;
  });
}

export function retryTelemetryAnalyticsCleanup() {
  sessionCollectionBlocked = true;
  abortActiveTelemetryRequests();
  return enqueueAnalyticsStorageOperation(async () => {
    const storedPreference = await db.get(TELEMETRY_ANALYTICS_ENABLED_KEY);
    if (storedPreference !== false) {
      throw new Error("Analytics cleanup can only be retried while sharing is off");
    }
    const pendingSaved = await db.set(TELEMETRY_CLEANUP_PENDING_KEY, true);
    if (pendingSaved !== true || !(await clearStoredAnalyticsState()) || !(await clearCleanupPendingMarker())) {
      lastCleanupComplete = false;
      throw new Error("Local analytics cleanup is still incomplete");
    }
    lastCleanupComplete = true;
    return true;
  });
}

export function isEssentialProductMilestone(eventName) {
  return ESSENTIAL_PRODUCT_MILESTONES.has(eventName);
}

export async function recordEssentialProductMilestone(eventName, now = Date.now()) {
  if (!isEssentialProductMilestone(eventName)) return false;
  const stored = await db.get(PRODUCT_MILESTONES_KEY);
  const milestones = stored && typeof stored === "object" && !Array.isArray(stored)
    ? { ...stored }
    : {};
  if (Number(milestones[eventName]) > 0) return true;
  milestones[eventName] = now;
  return (await db.set(PRODUCT_MILESTONES_KEY, milestones)) === true;
}

export async function hasEssentialProductMilestone(eventName) {
  if (!isEssentialProductMilestone(eventName)) return false;
  try {
    const milestones = (await db.get(PRODUCT_MILESTONES_KEY)) || {};
    return Number(milestones[eventName]) > 0;
  } catch {
    return false;
  }
}
