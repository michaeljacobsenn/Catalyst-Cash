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
      try {
        const parsed = JSON.parse(errBody);
        detail = parsed.message || parsed.error_message || parsed.error || detail;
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
      try {
        const parsed = JSON.parse(errBody);
        detail = parsed.message || parsed.error || detail;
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
      throw error;
    }
    const data = await res.json();
    return { itemId: data.item_id };
  } finally {
    timeout.cancel();
  }
}
