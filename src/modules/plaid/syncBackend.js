// Plaid backend sync transport and maintenance operations.

import { getBackendUrl } from "../backendUrl.js";
import { fetchWithRetry } from "../fetchWithRetry.js";
import { buildIdentityHeaders, clearIdentitySession } from "../identitySession.js";
import { log } from "../logger.js";
import { getSubscriptionState, isGatingEnforced } from "../subscription.js";

export const API_BASE = getBackendUrl();
export const LINK_TOKEN_TIMEOUT_MS = 20_000;
export const EXCHANGE_TIMEOUT_MS = 20_000;
export const SYNC_FORCE_TIMEOUT_MS = 120_000;
export const SYNC_STATUS_TIMEOUT_MS = 30_000;
export const DEFAULT_SYNC_STATUS_RETRIES = 20;

export function createAbortTimeout(ms, label = "Plaid request") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`${label} timed out`)), ms);
  return {
    signal: controller.signal,
    cancel: () => clearTimeout(timer),
  };
}

export function withPlaidTimeout(promiseFactory, ms, label) {
  let timer = null;
  return Promise.race([
    Promise.resolve().then(promiseFactory),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function formatPlaidRetryAfter(ms) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${totalMinutes % 60}m`;
  return `${totalMinutes}m`;
}

async function buildPlaidBackendHeaders(extra = {}) {
  const subscriptionState = await getSubscriptionState().catch(() => null);
  const tier = !isGatingEnforced() || subscriptionState?.tier === "pro" ? "pro" : "free";
  const subscriptionHeaders = {
    "X-Subscription-Tier": tier,
  };
  if (!isGatingEnforced()) {
    subscriptionHeaders["X-Catalyst-Testing"] = "1";
  }
  return buildIdentityHeaders({
    "Content-Type": "application/json",
    ...subscriptionHeaders,
    ...extra,
  });
}

export async function fetchPlaidBackend(url, init = {}, options = {}) {
  const requestTimeoutMs = options.timeoutMs || LINK_TOKEN_TIMEOUT_MS;
  const authBootstrapTimeoutMs = options.authBootstrapTimeoutMs || LINK_TOKEN_TIMEOUT_MS;
  const timeout = createAbortTimeout(requestTimeoutMs, "Plaid backend request");
  try {
    const headers = await withPlaidTimeout(
      () => buildPlaidBackendHeaders(init.headers || {}),
      authBootstrapTimeoutMs,
      "Plaid auth bootstrap"
    );
    let response = await fetchWithRetry(url, {
      ...init,
      headers,
      signal: init.signal || timeout.signal,
    }, { throwOnExhaustedHttp: false });

    if (response.status === 401) {
      await clearIdentitySession().catch(() => false);
      const retryHeaders = await withPlaidTimeout(
        () => buildPlaidBackendHeaders(init.headers || {}),
        authBootstrapTimeoutMs,
        "Plaid auth bootstrap"
      );
      response = await fetchWithRetry(url, {
        ...init,
        headers: retryHeaders,
        signal: init.signal || timeout.signal,
      }, { throwOnExhaustedHttp: false });
    }

    return response;
  } finally {
    timeout.cancel();
  }
}

/**
 * Force the backend to fetch fresh data from Plaid immediately
 * Used by Manual Sync. Respects backend tier cooldowns.
 */
export async function forceBackendSync(options = {}) {
  const body = {};
  if (options.connectionId) body.connectionId = options.connectionId;
  const res = await fetchPlaidBackend(`${API_BASE}/api/sync/force`, {
    method: "POST",
    body: JSON.stringify(body),
  }, {
    timeoutMs: SYNC_FORCE_TIMEOUT_MS,
    authBootstrapTimeoutMs: LINK_TOKEN_TIMEOUT_MS,
  });
  let payload = null;
  try {
    payload = await res.clone().json();
  } catch {
    payload = null;
  }
  const reconnectRequired =
    payload?.error === "reconnect_required" ||
    (Array.isArray(payload?.reconnectRequiredItemIds) && payload.reconnectRequiredItemIds.length > 0) ||
    (Array.isArray(payload?.failedItems) && payload.failedItems.some(item => item?.reconnectRequired));

  if (!res.ok) {
    if (res.status === 429) {
      void log.warn("plaid", `Force sync throttled by backend cooldown. Using cached D1 data.`);
      const retryAfterMs = Math.max(0, Number(payload?.retryAfterMs) || 0);
      return {
        success: false,
        throttled: true,
        status: res.status,
        retryAfterMs,
        message:
          retryAfterMs > 0
            ? `Next live sync in ${formatPlaidRetryAfter(retryAfterMs)}`
            : (payload?.message || "Manual sync is on cooldown."),
        reconnectRequired: false,
        failedItems: [],
      };
    }
    const message = payload?.message || `Force sync failed: HTTP ${res.status}`;
    void log.error("plaid", `Force sync failed: HTTP ${res.status}`, {
      reconnectRequired,
      message,
      failedItems: payload?.failedItems || [],
    });
    return {
      success: false,
      throttled: false,
      status: res.status,
      message,
      reconnectRequired,
      failedItems: payload?.failedItems || [],
    };
  }
  return {
    success: true,
    throttled: false,
    status: res.status,
    message: payload?.message || "Live sync completed.",
    reconnectRequired,
    failedItems: payload?.failedItems || [],
  };
}

export async function maintainBackendSync() {
  const res = await fetchPlaidBackend(`${API_BASE}/api/sync/maintain`, {
    method: "POST",
    body: JSON.stringify({}),
  }, {
    timeoutMs: SYNC_FORCE_TIMEOUT_MS,
    authBootstrapTimeoutMs: LINK_TOKEN_TIMEOUT_MS,
  });

  if (!res.ok) {
    if (res.status === 429) return { success: false, throttled: true };
    void log.warn("plaid", `Maintenance sync failed: HTTP ${res.status}`);
    return { success: false };
  }

  try {
    return await res.json();
  } catch {
    return { success: true };
  }
}

export async function fetchCachedSyncStatus() {
  const res = await fetchPlaidBackend(`${API_BASE}/api/sync/status`, {
    method: "POST",
    body: JSON.stringify({}),
  }, {
    timeoutMs: SYNC_STATUS_TIMEOUT_MS,
    authBootstrapTimeoutMs: LINK_TOKEN_TIMEOUT_MS,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    void log.warn("plaid", `sync status FAILED: HTTP ${res.status}: ${errBody.substring(0, 200)}`);
    throw new Error(`Sync status failed: ${res.status}`);
  }

  return res.json();
}
