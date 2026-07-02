import { log } from "../logger.js";
import {
  API_BASE,
  EXCHANGE_TIMEOUT_MS,
  LINK_TOKEN_TIMEOUT_MS,
  createAbortTimeout,
  fetchPlaidBackend,
} from "./syncBackend.js";
import { getPlaidOAuthRedirectUri } from "./linkOAuth.js";

/**
 * Step 1: Get a Link token from our backend.
 * The backend calls Plaid's /link/token/create endpoint.
 */
export async function createLinkToken(options = {}) {
  const timeout = createAbortTimeout(LINK_TOKEN_TIMEOUT_MS, "Plaid link token");
  try {
    const body = {};
    if (options.replaceItemId) body.replaceItemId = options.replaceItemId;
    if (options.linkAttemptId) body.linkAttemptId = options.linkAttemptId;
    const redirectUri = options.redirectUri || getPlaidOAuthRedirectUri();
    if (redirectUri) body.redirectUri = redirectUri;
    const res = await fetchPlaidBackend(`${API_BASE}/plaid/link-token`, {
      method: "POST",
      body: JSON.stringify(body),
      signal: timeout.signal,
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      // Try to extract Plaid's specific error message
      let detail = `HTTP ${res.status}`;
      let serverError = "";
      let retryAfterMs = 0;
      try {
        const parsed = JSON.parse(errBody);
        detail = parsed.message || parsed.error_message || parsed.error || detail;
        serverError = String(parsed.error || "").trim();
        retryAfterMs = Number(parsed.retryAfterMs) || 0;
      } catch {
        /* not JSON */
      }
      const retryable = res.status === 429 || res.status >= 500;
      void (retryable ? log.warn : log.error)("plaid", "Link token request failed", {
        status: res.status,
        retryable,
        detail,
      });
      const message =
        res.status >= 500 && detail === `HTTP ${res.status}`
          ? "Bank linking is temporarily unavailable. Please try again in a few minutes."
          : detail || "Bank linking is temporarily unavailable. Please try again in a few minutes.";
      const error = new Error(message);
      error.status = res.status;
      error.retryable = retryable;
      if (serverError) error.serverError = serverError;
      if (retryAfterMs > 0) error.retryAfterMs = retryAfterMs;
      throw error;
    }
    const data = await res.json();
    return data.link_token;
  } catch (err) {
    if (!err?.status) {
      void log.warn("plaid", "Link token network request failed", { error: err?.message || err });
    }
    throw err;
  } finally {
    timeout.cancel();
  }
}

/**
 * Step 3: Exchange public_token for a worker-side Plaid item record.
 * The backend calls Plaid's /item/public_token/exchange.
 */
export async function exchangeToken(publicToken, options = {}) {
  const timeout = createAbortTimeout(EXCHANGE_TIMEOUT_MS, "Plaid exchange");
  try {
    const body = { publicToken };
    if (options.replaceItemId) body.replaceItemId = options.replaceItemId;
    if (options.linkAttemptId) body.linkAttemptId = options.linkAttemptId;
    const res = await fetchPlaidBackend(`${API_BASE}/plaid/exchange`, {
      method: "POST",
      body: JSON.stringify(body),
      signal: timeout.signal,
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      let detail = `HTTP ${res.status}`;
      let serverError = "";
      let retryAfterMs = 0;
      try {
        const parsed = JSON.parse(errBody);
        detail = parsed.message || parsed.error || detail;
        serverError = String(parsed.error || "").trim();
        retryAfterMs = Number(parsed.retryAfterMs) || 0;
      } catch {
        /* ignore non-JSON body */
      }
      const message =
        res.status >= 500 && detail === `HTTP ${res.status}`
          ? "Bank linking is temporarily unavailable. Please try again in a few minutes."
          : `Token exchange failed: ${detail}`;
      const error = new Error(message);
      error.status = res.status;
      error.retryable = res.status === 429 || res.status >= 500;
      if (serverError) error.serverError = serverError;
      if (retryAfterMs > 0) error.retryAfterMs = retryAfterMs;
      throw error;
    }
    const data = await res.json();
    return { itemId: data.item_id };
  } finally {
    timeout.cancel();
  }
}

/**
 * Metadata-only status read of a persisted link attempt against the worker's
 * D1 attempt table (no Plaid API involved). Returns { state, itemId?,
 * retryAfterMs?, lastErrorCode? }; unknown routes (worker not yet deployed)
 * and network failures degrade to { state: "absent" } so resume falls back to
 * a clean retry.
 */
export async function fetchLinkAttemptStatus(linkAttemptId) {
  const timeout = createAbortTimeout(LINK_TOKEN_TIMEOUT_MS, "Plaid link attempt status");
  try {
    const res = await fetchPlaidBackend(`${API_BASE}/plaid/link-attempt`, {
      method: "POST",
      body: JSON.stringify({ linkAttemptId }),
      signal: timeout.signal,
    });
    if (!res.ok) return { state: "absent" };
    const data = await res.json();
    const state = String(data?.state || "absent");
    return {
      state,
      ...(data?.itemId ? { itemId: String(data.itemId) } : {}),
      ...(Number.isFinite(Number(data?.retryAfterMs)) && Number(data.retryAfterMs) > 0
        ? { retryAfterMs: Number(data.retryAfterMs) }
        : {}),
      ...(data?.lastErrorCode ? { lastErrorCode: String(data.lastErrorCode) } : {}),
    };
  } catch (err) {
    void log.warn("plaid", "Link attempt status request failed", { error: err?.message || err });
    return { state: "absent" };
  } finally {
    timeout.cancel();
  }
}
