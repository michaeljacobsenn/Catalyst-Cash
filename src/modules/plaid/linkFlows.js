import { trackSupportEvent } from "../funnelAnalytics.js";
import { recordFirstBankConnectionValue } from "../valueMoments.js";
import { getPlaidLinkRuntime, openPlaidLink } from "./link.js";
import { exchangeToken } from "./linkToken.js";
import { getPlaidAccountType } from "./linkAccountTypes.js";
import { persistConnection } from "./linkPersistence.js";
import { clearPlaidLinkAttempt } from "./linkAttemptState.js";
import {
  bucketPlaidAccountCount,
  bucketPlaidDuration,
  emitPlaidReconnectTelemetry,
  getConnectionAccountCount,
  getReconnectErrorCode,
  getReconnectErrorType,
  isKnownPlaidLinkIssue,
} from "./linkOAuth.js";
import {
  connectionAccountsOverlap,
  getConnections,
  saveConnections,
} from "./connectionState.js";

function createPlaidLinkAttemptId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `attempt:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
}

/**
 * Full Link flow: open Link → exchange token → store connection.
 * Returns the new connection object.
 */
async function runLinkFlow({
  onSuccess,
  onError,
  skipLimit = false,
  replaceItemId = null,
  linkAttemptId = null,
  resume = null,
} = {}) {
  const attemptId = linkAttemptId || createPlaidLinkAttemptId();
  try {
    const { publicToken, metadata } = await openPlaidLink({
      skipLimit,
      replaceItemId,
      linkAttemptId: attemptId,
      resume,
    });
    // Update mode preserves the existing Plaid Item and access token. Only a
    // brand-new Link flow may exchange its public token.
    const { itemId } = replaceItemId
      ? { itemId: replaceItemId }
      : await exchangeToken(publicToken, { linkAttemptId: attemptId });
    void clearPlaidLinkAttempt().catch(() => {});

    const connection = await persistConnection({
      institutionName: metadata.institution?.name || "Unknown Bank",
      institutionId: metadata.institution?.institution_id || null,
      institutionLogo: metadata.institution?.logo || null,
      accounts: (metadata.accounts || []).map(a => ({
        plaidAccountId: a.id,
        name: a.name,
        officialName: a.official_name || a.name,
        type: getPlaidAccountType(a, metadata.institution?.name), // "depository" | "credit" | "loan" | "investment"
        subtype: a.subtype, // "checking" | "savings" | "credit card" | etc.
        mask: a.mask, // last 4 digits
        linkedCardId: null, // Will be auto-matched
        linkedBankAccountId: null,
        balance: null,
      })),
    }, itemId, { restoreSelectedIgnoredAccounts: !replaceItemId });

    if (onSuccess) await onSuccess(connection);
    getPlaidLinkRuntime().scheduleInitialPlaidConnectionSync(itemId);
    return connection;
  } catch (err) {
    // Keep the persisted record when the handoff can still finish out-of-band:
    // a dropped OAuth deep link (resume window) or a server-side exchange that
    // is already running (next status check reconciles the completed item).
    if (!err?.oauthIncomplete && err?.serverError !== "exchange_in_progress") {
      void clearPlaidLinkAttempt().catch(() => {});
    }
    if (onError) onError(err);
    else throw err;
  }
}

/**
 * Resume an interrupted OAuth handoff from a persisted attempt record. The
 * no-double-complete guarantee is the worker's atomic claim on
 * (user, linkAttemptId) — this reuses the persisted attempt id so a replayed
 * exchange is idempotent, never a second Plaid exchange call.
 */
export async function resumePlaidLinkFlow(record, receivedRedirectUri, { onSuccess, onError } = {}) {
  return runLinkFlow({
    skipLimit: true,
    replaceItemId: record?.replaceItemId || null,
    linkAttemptId: record?.linkAttemptId || null,
    resume: {
      linkToken: record?.linkToken || null,
      receivedRedirectUri: receivedRedirectUri || null,
    },
    onSuccess,
    onError,
  });
}

export async function connectBank(onSuccess, onError) {
  return runLinkFlow({
    onSuccess: async (connection) => {
      void recordFirstBankConnectionValue();
      if (onSuccess) await onSuccess(connection);
    },
    onError,
  });
}

export async function reconnectBank(connection, onSuccess, onError) {
  const reconnectStartedAt = Date.now();
  void emitPlaidReconnectTelemetry("plaid_reconnect_started", connection);
  return runLinkFlow({
    skipLimit: true,
    replaceItemId: connection?.id || null,
    onSuccess: async nextConnection => {
      const conns = await getConnections();
      const merged = conns.map(conn =>
        conn.id === nextConnection.id ||
        conn.id === connection?.id ||
        (
          conn.institutionId &&
          nextConnection.institutionId &&
          conn.institutionId === nextConnection.institutionId &&
          connectionAccountsOverlap(conn.accounts || [], nextConnection.accounts || [])
        )
          ? { ...nextConnection, _needsReconnect: false }
          : conn
      );
      await saveConnections(merged);
      void emitPlaidReconnectTelemetry("plaid_reconnect_succeeded", nextConnection, {
        durationBucket: bucketPlaidDuration(Date.now() - reconnectStartedAt),
        accountCountBucket: bucketPlaidAccountCount(getConnectionAccountCount(nextConnection)),
      });
      if (onSuccess) await onSuccess(nextConnection);
    },
    onError: (err) => {
      void emitPlaidReconnectTelemetry("plaid_reconnect_failed", connection, {
        durationBucket: bucketPlaidDuration(Date.now() - reconnectStartedAt),
        errorCode: getReconnectErrorCode(err),
        errorType: getReconnectErrorType(err),
        retryable: Boolean(err?.retryable),
        knownIssue: isKnownPlaidLinkIssue(err),
      });
      void trackSupportEvent("plaid_reconnect_failed", { error: err?.message || "unknown" });
      if (onError) onError(err);
      else throw err;
    },
  });
}
