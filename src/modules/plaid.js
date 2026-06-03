// Plaid link, sync, and cached connection state.

import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { batchCategorizeTransactions } from "./api.js";
import { getBackendUrl } from "./backendUrl.js";
import { fetchWithRetry } from "./fetchWithRetry.js";
import { requestImportantAutoBackup } from "./autoBackupSignals.js";
import { buildIdentityHeaders, clearIdentitySession } from "./identitySession.js";
import { getIssuerCards } from "./issuerCards.js";
import { log } from "./logger.js";
import { inferMerchantIdentity } from "../../shared/merchantIdentity.js";
import { categorizeBatch, learn } from "./merchantMap.js";
import {
  findLikelyBankDuplicates,
  findLikelyCardDuplicates,
  reviewPlaidDuplicateCandidates,
} from "./plaidDuplicateResolution.js";
import { trackPlaidTelemetry, trackSupportEvent } from "./funnelAnalytics.js";
import { recordFirstBankConnectionValue } from "./valueMoments.js";
import {
  FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS,
  connectionAccountsOverlap,
  dedupeConnectionAccounts,
  filterIgnoredPlaidConnectionAccounts,
  forgetIgnoredPlaidAccountsForConnection,
  forgetDisconnectedPlaidItemId,
  getConnections,
  getDisconnectedPlaidItemIds,
  getIgnoredPlaidAccounts,
  getPreferredFreeConnectionId,
  getPreferredFreeConnectionSwitchCooldownRemaining,
  PLAID_MANUAL_SYNC_COOLDOWNS,
  rememberIgnoredPlaidAccount,
  rememberDisconnectedPlaidItemId,
  resolvePlaidConnectionAccessState,
  saveConnections,
  setPreferredFreeConnectionId,
  shouldEnforcePreferredFreeConnectionSwitchCooldown,
} from "./plaid/connectionState.js";
import {
  disconnectConnectionPortfolioRecords,
  getConnectionPlaidAccountIds,
  materializeManualFallbackForConnections,
  removeDisconnectedPlaidPortfolioRecords,
} from "./plaid/connectionPortfolio.js";
import { getPlaidAutoFill } from "./plaid/autoFill.js";
import { getSubscriptionState, INSTITUTION_LIMITS, isGatingEnforced } from "./subscription.js";
import { db } from "./utils.js";

export {
  FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS,
  disconnectConnectionPortfolioRecords,
  getConnections,
  getConnectionPlaidAccountIds,
  getDisconnectedPlaidItemIds,
  getIgnoredPlaidAccounts,
  reviewPlaidDuplicateCandidates,
  getPlaidAutoFill,
  getPreferredFreeConnectionId,
  getPreferredFreeConnectionSwitchCooldownRemaining,
  materializeManualFallbackForConnections,
  PLAID_MANUAL_SYNC_COOLDOWNS,
  removeDisconnectedPlaidPortfolioRecords,
  setPreferredFreeConnectionId,
  shouldEnforcePreferredFreeConnectionSwitchCooldown,
};

const PLAID_CREDIT_LIMIT_CACHE_KEY = "plaid-credit-limit-cache";
const API_BASE = getBackendUrl();
const LINK_TOKEN_TIMEOUT_MS = 20_000;
const EXCHANGE_TIMEOUT_MS = 20_000;
const SYNC_FORCE_TIMEOUT_MS = 120_000;
const SYNC_STATUS_TIMEOUT_MS = 30_000;
const DEFAULT_SYNC_STATUS_RETRIES = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const PLAID_LINK_UI_TIMEOUT_MS = 600_000; // 10 minutes
const PLAID_OAUTH_HANDOFF_TIMEOUT_MS = 90_000;
const PLAID_OAUTH_RETURN_GRACE_MS = 12_000;
const PLAID_OAUTH_REDIRECT_EVENT = "catalyst-plaid-oauth-redirect";
const PLAID_NATIVE_OAUTH_REDIRECT_URI = "https://catalystcash.app/plaid-oauth";
const PLAID_LEGACY_OAUTH_REDIRECT_URI = "catalystcash://plaid-oauth";
const DISCOVER_INSTITUTION_ID = "ins_33";
const DISCOVER_KNOWN_ISSUE_ID = "KI756737";
const DISCOVER_KNOWN_ISSUE_MESSAGE =
  "Discover is temporarily unavailable through Plaid. Plaid is tracking elevated Discover errors (KI756737). Track this card manually for now and try again after Plaid resolves the issue.";
let activePlaidLinkPromise = null;
let pendingPlaidOAuthRedirectUri = null;

const INVESTMENT_ACCOUNT_SUBTYPES = new Set([
  "401a",
  "401k",
  "403b",
  "457b",
  "529",
  "brokerage",
  "cash isa",
  "crypto exchange",
  "education savings account",
  "fixed annuity",
  "gic",
  "health reimbursement arrangement",
  "hsa",
  "ira",
  "isa",
  "lif",
  "life insurance",
  "lira",
  "lrif",
  "lrsp",
  "non custodial wallet",
  "non taxable brokerage account",
  "pension",
  "profit sharing plan",
  "rdsp",
  "resp",
  "retirement",
  "rif",
  "rlif",
  "roth",
  "roth 401k",
  "rrif",
  "rrsp",
  "sep ira",
  "simple ira",
  "sipp",
  "stock plan",
  "tfsa",
  "trust",
  "ugma",
  "utma",
  "variable annuity",
]);

function normalizePlaidAccountType(value) {
  return String(value || "").trim().toLowerCase();
}

function isMerrillInstitution(value) {
  return /\bmerrill\b/i.test(String(value || ""));
}

function isMerrillInvestmentLikeAccount(account = {}, institutionName = "") {
  if (!isMerrillInstitution(institutionName)) return false;
  const name = normText([account.officialName, account.name].filter(Boolean).join(" "));
  const subtype = normalizePlaidAccountType(account.subtype);
  if (!name && !subtype) return false;

  if (
    name.includes("cash management account") ||
    /\bcma\b/.test(name) ||
    name.includes("brokerage") ||
    name.includes("merrill edge") ||
    name.includes("investment") ||
    name.includes("ira") ||
    subtype === "brokerage"
  ) {
    return true;
  }

  return false;
}

function isPlaidInvestmentAccount(account = {}, institutionName = "") {
  const type = normalizePlaidAccountType(account.type);
  const subtype = normalizePlaidAccountType(account.subtype);
  if (type === "investment") return true;
  if (isMerrillInvestmentLikeAccount(account, institutionName)) return true;
  return (!type || type === "other") && INVESTMENT_ACCOUNT_SUBTYPES.has(subtype);
}

function getPlaidAccountType(account = {}, institutionName = "") {
  return isPlaidInvestmentAccount(account, institutionName) ? "investment" : account.type;
}

function getPlaidOAuthRedirectUri() {
  const override =
    typeof window !== "undefined" && typeof window.__PLAID_OAUTH_REDIRECT_URI__ === "string"
      ? window.__PLAID_OAUTH_REDIRECT_URI__.trim()
      : "";
  if (override) return override;
  try {
    return Capacitor.isNativePlatform() ? PLAID_NATIVE_OAUTH_REDIRECT_URI : null;
  } catch {
    return null;
  }
}

function isPlaidOAuthRedirectUri(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    return (
      parsed.searchParams.has("oauth_state_id") ||
      parsed.href.includes("oauth_state_id=") ||
      parsed.href.startsWith(`${PLAID_LEGACY_OAUTH_REDIRECT_URI}?`) ||
      host.includes("plaid-oauth") ||
      path.includes("plaid-oauth")
    );
  } catch {
    return url.includes("oauth_state_id=");
  }
}

export function capturePlaidOAuthRedirect(url) {
  if (!isPlaidOAuthRedirectUri(url)) return false;
  pendingPlaidOAuthRedirectUri = url;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PLAID_OAUTH_REDIRECT_EVENT, { detail: { url } }));
  }
  return true;
}

function getPlaidLinkErrorField(err, metadata, key) {
  return err?.[key] || metadata?.[key] || metadata?.error?.[key] || metadata?.link_session_exit?.[key] || null;
}

function getPlaidInstitution(metadata = {}) {
  return metadata?.institution || metadata?.link_session_exit?.institution || metadata?.metadata?.institution || {};
}

function getPlaidInstitutionId(metadata = {}) {
  const institution = getPlaidInstitution(metadata);
  return String(institution?.institution_id || metadata?.institution_id || "").trim() || undefined;
}

function bucketPlaidAccountCount(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === 0) return "0";
  if (safeCount === 1) return "1";
  if (safeCount <= 3) return "2-3";
  if (safeCount <= 5) return "4-5";
  if (safeCount <= 10) return "6-10";
  return "11+";
}

function bucketPlaidDuration(durationMs) {
  const safeDuration = Math.max(0, Number(durationMs) || 0);
  if (safeDuration < 5_000) return "<5s";
  if (safeDuration < 30_000) return "5-30s";
  if (safeDuration < 120_000) return "30-120s";
  return "120s+";
}

function bucketPlaidSnapshotAge(value, now = Date.now()) {
  const timestamp = (() => {
    if (!value) return 0;
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : 0;
    if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
    const raw = String(value).trim();
    if (!raw) return 0;
    const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw.replace(" ", "T")}Z`;
    const parsed = new Date(normalized).getTime();
    if (Number.isFinite(parsed)) return parsed;
    const fallback = new Date(raw).getTime();
    return Number.isFinite(fallback) ? fallback : 0;
  })();
  if (!timestamp) return undefined;
  const ageMs = Math.max(0, now - timestamp);
  if (ageMs < DAY_MS) return "<1d";
  if (ageMs < 3 * DAY_MS) return "1-3d";
  if (ageMs < 7 * DAY_MS) return "3-7d";
  return "7d+";
}

function isKnownPlaidLinkIssue(error = {}) {
  return Boolean(error?.knownIssueId);
}

function emitPlaidTelemetry(eventName, context = {}) {
  try {
    void trackPlaidTelemetry(eventName, context).catch(() => {});
  } catch {
    // Telemetry is best-effort and must never affect Plaid Link.
  }
}

function getConnectionInstitutionId(connection = {}) {
  return String(connection?.institutionId || connection?.institution_id || "").trim() || undefined;
}

function getConnectionAccountCount(connection = {}) {
  return Array.isArray(connection?.accounts) ? connection.accounts.length : 0;
}

function getReconnectErrorCode(err = {}) {
  return String(err?.code || err?.error_code || err?.status || "").trim() || undefined;
}

function getReconnectErrorType(err = {}) {
  return String(err?.type || err?.error_type || "").trim() || undefined;
}

async function emitPlaidReconnectTelemetry(eventName, connection = {}, context = {}) {
  try {
    const subState = await getSubscriptionState().catch(() => null);
    const institutionId = context.institutionId || getConnectionInstitutionId(connection);
    emitPlaidTelemetry(eventName, {
      tier: subState?.tier || "free",
      surface: "settings",
      ageBucket: bucketPlaidSnapshotAge(connection?.lastSync || connection?._plaidLastSync || connection?._syncPendingSince),
      institutionIdKnown: Boolean(institutionId),
      ...(institutionId ? { institutionId } : {}),
      accountCountBucket: bucketPlaidAccountCount(
        context.accountCount ?? getConnectionAccountCount(connection)
      ),
      ...context,
    });
  } catch {
    // Reconnect telemetry is best-effort and must never affect repair flow.
  }
}

export function normalizePlaidLinkExitError(err, metadata = {}) {
  const institution = getPlaidInstitution(metadata);
  const institutionId = String(institution?.institution_id || metadata?.institution_id || "").trim();
  const institutionName = String(institution?.name || metadata?.institution_name || "").trim();
  const errorCode = getPlaidLinkErrorField(err, metadata, "error_code");
  const errorType = getPlaidLinkErrorField(err, metadata, "error_type");
  const defaultMessage =
    getPlaidLinkErrorField(err, metadata, "display_message") ||
    getPlaidLinkErrorField(err, metadata, "error_message") ||
    "Plaid Link exited";
  const isDiscover =
    institutionId === DISCOVER_INSTITUTION_ID || institutionName.toLowerCase().includes("discover");
  const isInstitutionOutage =
    errorCode === "INSTITUTION_NOT_RESPONDING" || errorType === "INSTITUTION_ERROR";
  const normalized = new Error(isDiscover && isInstitutionOutage ? DISCOVER_KNOWN_ISSUE_MESSAGE : defaultMessage);

  if (errorCode) normalized.code = errorCode;
  if (errorType) normalized.type = errorType;
  if (institutionId) normalized.institutionId = institutionId;
  if (institutionName || isDiscover) normalized.institutionName = institutionName || "Discover";
  if (isDiscover && isInstitutionOutage) {
    normalized.knownIssueId = DISCOVER_KNOWN_ISSUE_ID;
    normalized.retryable = false;
  }

  return normalized;
}

function consumePlaidOAuthRedirectUri() {
  const value = pendingPlaidOAuthRedirectUri;
  pendingPlaidOAuthRedirectUri = null;
  return value;
}

function peekPlaidOAuthRedirectUri() {
  return pendingPlaidOAuthRedirectUri;
}

export function isPlaidLinkFlowActive() {
  return Boolean(activePlaidLinkPromise);
}

function createAbortTimeout(ms, label = "Plaid request") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`${label} timed out`)), ms);
  return {
    signal: controller.signal,
    cancel: () => clearTimeout(timer),
  };
}

function withPlaidTimeout(promiseFactory, ms, label) {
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

function normalizeSyncFetchArgs(retryCountOrOptions = 0, maybeOptions = {}) {
  if (retryCountOrOptions && typeof retryCountOrOptions === "object") {
    return { retryCount: 0, options: retryCountOrOptions };
  }
  return {
    retryCount: Number.isFinite(retryCountOrOptions) ? retryCountOrOptions : 0,
    options: maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {},
  };
}

function getSyncStatusMaxRetries(options = {}) {
  const maxRetries = Number(options.maxRetries);
  return Number.isFinite(maxRetries) && maxRetries >= 0
    ? Math.floor(maxRetries)
    : DEFAULT_SYNC_STATUS_RETRIES;
}

function markConnectionPendingSync(conn) {
  if (!conn) return;
  conn._pendingSync = true;
  conn._syncStatus = "pending";
  conn._syncPendingSince = conn._syncPendingSince || new Date().toISOString();
}

function clearConnectionPendingSync(conn) {
  if (!conn) return;
  delete conn._pendingSync;
  delete conn._syncStatus;
  delete conn._syncPendingSince;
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

async function fetchPlaidBackend(url, init = {}, options = {}) {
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

function addDerivedPortfolioConnection(map, connectionId, institutionName, account) {
  const id = String(connectionId || "").trim();
  if (!id) return;
  const existing = map.get(id) || {
    id,
    institutionName: institutionName || "Linked bank",
    accounts: [],
  };
  existing.institutionName = existing.institutionName || institutionName || "Linked bank";
  const accountKey = String(account?.plaidAccountId || account?.id || "").trim();
  if (accountKey && !(existing.accounts || []).some(item => String(item?.plaidAccountId || item?.id || "") === accountKey)) {
    existing.accounts = [...(existing.accounts || []), account];
  }
  map.set(id, existing);
}

export function deriveConnectionInventoryFromPortfolio(cards = [], bankAccounts = [], plaidInvestments = []) {
  const map = new Map();
  (Array.isArray(cards) ? cards : []).forEach(card => {
    addDerivedPortfolioConnection(
      map,
      card?._plaidConnectionId,
      card?.institution || card?.issuer || "Card issuer",
      {
        id: card?._plaidAccountId || card?.id,
        plaidAccountId: card?._plaidAccountId || null,
        linkedCardId: card?.id || null,
      }
    );
  });
  (Array.isArray(bankAccounts) ? bankAccounts : []).forEach(account => {
    addDerivedPortfolioConnection(
      map,
      account?._plaidConnectionId,
      account?.bank || "Linked bank",
      {
        id: account?._plaidAccountId || account?.id,
        plaidAccountId: account?._plaidAccountId || null,
        linkedBankAccountId: account?.id || null,
      }
    );
  });
  (Array.isArray(plaidInvestments) ? plaidInvestments : []).forEach(account => {
    addDerivedPortfolioConnection(
      map,
      account?._plaidConnectionId,
      account?.institution || "Investment account",
      {
        id: account?._plaidAccountId || account?.id,
        plaidAccountId: account?._plaidAccountId || null,
        linkedInvestmentId: account?.id || null,
      }
    );
  });
  return Array.from(map.values());
}

function normalizeTrustedPlaidConnectionIds(ids = []) {
  if (ids instanceof Set) {
    return new Set(Array.from(ids).map(id => String(id || "").trim()).filter(Boolean));
  }
  return new Set((Array.isArray(ids) ? ids : []).map(id => String(id || "").trim()).filter(Boolean));
}

function normalizeConnectionAccountId(account) {
  return String(account?.plaidAccountId || account?.id || account?.accountId || "").trim();
}

function shouldRepairPlaidPortfolioLink(connection, trustedConnectionIds) {
  const connectionId = String(connection?.id || "").trim();
  if (!connectionId) return false;
  if (trustedConnectionIds?.size > 0 && !trustedConnectionIds.has(connectionId) && !connection?._serverBacked) return false;
  if (connection?._needsReconnect || connection?._freeTierPaused || connection?._serverItemError) return false;
  if (connection?._serverOnly && (!Array.isArray(connection.accounts) || connection.accounts.length === 0)) return false;
  return true;
}

function getConnectionRepairIds(connection = {}) {
  return Array.from(new Set([
    String(connection?.id || "").trim(),
    ...(Array.isArray(connection?._previousPlaidConnectionIds)
      ? connection._previousPlaidConnectionIds.map(id => String(id || "").trim())
      : []),
  ].filter(Boolean)));
}

function buildRepairableConnectionAccountIndex(connections = [], trustedConnectionIds = new Set()) {
  const accountIndex = new Map();
  (Array.isArray(connections) ? connections : []).forEach((connection, connectionIndex) => {
    if (!shouldRepairPlaidPortfolioLink(connection, trustedConnectionIds)) return;
    const repairConnectionIds = getConnectionRepairIds(connection);
    (Array.isArray(connection.accounts) ? connection.accounts : []).forEach((account, accountIndexInConnection) => {
      const accountId = normalizeConnectionAccountId(account);
      if (!accountId) return;
      for (const repairConnectionId of repairConnectionIds) {
        accountIndex.set(`${repairConnectionId}|${accountId}`, {
          account,
          connection,
          connectionIndex,
          accountIndex: accountIndexInConnection,
        });
      }
    });
  });
  return accountIndex;
}

function cloneConnectionsForRepair(connections = []) {
  return (Array.isArray(connections) ? connections : []).map(connection => ({
    ...connection,
    accounts: Array.isArray(connection?.accounts)
      ? connection.accounts.map(account => ({ ...account }))
      : connection?.accounts,
  }));
}

export function reconcileHealthyPlaidPortfolioLinks(connections = [], cards = [], bankAccounts = [], plaidInvestments = [], options = {}) {
  const trustedConnectionIds = normalizeTrustedPlaidConnectionIds(options.trustedConnectionIds);
  const updatedConnections = cloneConnectionsForRepair(connections);
  const accountIndex = buildRepairableConnectionAccountIndex(updatedConnections, trustedConnectionIds);
  const repairedKeys = new Set();
  let connectionsChanged = false;

  const updatedCards = (Array.isArray(cards) ? cards : []).map(card => {
    const connectionId = String(card?._plaidConnectionId || "").trim();
    const accountId = String(card?._plaidAccountId || "").trim();
    if (!card?._plaidManualFallback || !connectionId || !accountId) return card;
    const match = accountIndex.get(`${connectionId}|${accountId}`);
    if (!match) return card;

    const plaidBalance = normalizePlaidBalanceSnapshot(match.account?.balance, {
      current: card._plaidBalance ?? card.balance,
      available: card._plaidAvailable,
      limit: card._plaidLimit ?? card.limit ?? card.creditLimit,
    }, { deriveLimit: true });
    const nextCard = {
      ...card,
      _plaidManualFallback: false,
      _plaidAccountId: accountId,
      _plaidConnectionId: match.connection.id || connectionId,
      _plaidLastSync: match.connection.lastSync || match.connection.lastLiabilitySync || card._plaidLastSync,
    };
    if (plaidBalance.current !== null && plaidBalance.current !== undefined) nextCard._plaidBalance = plaidBalance.current;
    if (plaidBalance.available !== null && plaidBalance.available !== undefined) nextCard._plaidAvailable = plaidBalance.available;
    if (plaidBalance.limit !== null && plaidBalance.limit !== undefined) nextCard._plaidLimit = plaidBalance.limit;

    const linkedAccount = updatedConnections[match.connectionIndex]?.accounts?.[match.accountIndex];
    if (linkedAccount && linkedAccount.linkedCardId !== card.id) {
      linkedAccount.linkedCardId = card.id;
      connectionsChanged = true;
    }
    repairedKeys.add(`card:${card.id}`);
    return nextCard;
  });

  const updatedBankAccounts = (Array.isArray(bankAccounts) ? bankAccounts : []).map(account => {
    const connectionId = String(account?._plaidConnectionId || "").trim();
    const accountId = String(account?._plaidAccountId || "").trim();
    if (!account?._plaidManualFallback || !connectionId || !accountId) return account;
    const match = accountIndex.get(`${connectionId}|${accountId}`);
    if (!match) return account;

    const nextAccount = {
      ...account,
      _plaidManualFallback: false,
      _plaidAccountId: accountId,
      _plaidConnectionId: match.connection.id || connectionId,
      _plaidLastSync: match.connection.lastSync || account._plaidLastSync,
    };
    if (match.account?.balance?.current !== null && match.account?.balance?.current !== undefined) {
      nextAccount._plaidBalance = match.account.balance.current;
    }
    if (match.account?.balance?.available !== null && match.account?.balance?.available !== undefined) {
      nextAccount._plaidAvailable = match.account.balance.available;
    }

    const linkedAccount = updatedConnections[match.connectionIndex]?.accounts?.[match.accountIndex];
    if (linkedAccount && linkedAccount.linkedBankAccountId !== account.id) {
      linkedAccount.linkedBankAccountId = account.id;
      connectionsChanged = true;
    }
    repairedKeys.add(`bank:${account.id}`);
    return nextAccount;
  });

  const updatedPlaidInvestments = (Array.isArray(plaidInvestments) ? plaidInvestments : []).map(investment => {
    const connectionId = String(investment?._plaidConnectionId || "").trim();
    const accountId = String(investment?._plaidAccountId || "").trim();
    if (!investment?._plaidManualFallback || !connectionId || !accountId) return investment;
    const match = accountIndex.get(`${connectionId}|${accountId}`);
    if (!match) return investment;

    const nextInvestment = {
      ...investment,
      _plaidManualFallback: false,
      _plaidAccountId: accountId,
      _plaidConnectionId: match.connection.id || connectionId,
      _plaidLastSync: match.connection.lastSync || investment._plaidLastSync,
    };
    if (match.account?.balance?.current !== null && match.account?.balance?.current !== undefined) {
      nextInvestment._plaidBalance = match.account.balance.current;
    }

    const linkedAccount = updatedConnections[match.connectionIndex]?.accounts?.[match.accountIndex];
    if (linkedAccount && linkedAccount.linkedInvestmentId !== investment.id) {
      linkedAccount.linkedInvestmentId = investment.id;
      connectionsChanged = true;
    }
    repairedKeys.add(`investment:${investment.id}`);
    return nextInvestment;
  });

  const cardsChanged = updatedCards.some((card, index) => card !== cards[index]);
  const bankAccountsChanged = updatedBankAccounts.some((account, index) => account !== bankAccounts[index]);
  const plaidInvestmentsChanged = updatedPlaidInvestments.some((account, index) => account !== plaidInvestments[index]);

  return {
    updatedCards,
    updatedBankAccounts,
    updatedPlaidInvestments,
    updatedConnections,
    cardsChanged,
    bankAccountsChanged,
    plaidInvestmentsChanged,
    connectionsChanged,
    repairedCount: repairedKeys.size,
  };
}

function mergeLocalConnectionInventoryRows(connections = []) {
  const grouped = new Map();
  const groupedKeysByName = new Map();

  for (const connection of Array.isArray(connections) ? connections : []) {
    if (!connection?.id) continue;
    const idKey = `id:${String(connection.id)}`;
    const nameKey = normalizeConnectionInstitutionKey(connection);
    const targetKey = grouped.has(idKey) ? idKey : (nameKey ? groupedKeysByName.get(nameKey) : undefined) || idKey;
    const existing = grouped.get(targetKey);

    if (!existing) {
      grouped.set(targetKey, {
        ...connection,
        accounts: mergeConnectionAccountRows(connection.accounts, []),
      });
      if (nameKey) groupedKeysByName.set(nameKey, targetKey);
      continue;
    }

    const keepExistingIdentity = Boolean(existing?._serverOnly && !connection?._serverOnly);
    const primary = keepExistingIdentity ? existing : connection;
    const secondary = keepExistingIdentity ? connection : existing;
    grouped.set(targetKey, {
      ...primary,
      institutionName: primary.institutionName || secondary.institutionName,
      institutionId: primary.institutionId || secondary.institutionId || null,
      institutionLogo: primary.institutionLogo || secondary.institutionLogo || null,
      accounts: mergeConnectionAccountRows(existing.accounts, connection.accounts),
      _needsReconnect: Boolean(existing._needsReconnect || connection._needsReconnect),
      _pendingSync: Boolean(existing._pendingSync || connection._pendingSync),
      _serverOnly: Boolean(existing._serverOnly && connection._serverOnly),
      _serverItemError: existing._serverItemError || connection._serverItemError || null,
    });
    if (nameKey) groupedKeysByName.set(nameKey, targetKey);
  }

  return Array.from(grouped.values());
}

export async function reconcilePlaidConnectionAccess(cards = [], bankAccounts = [], options = {}) {
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  const baseConnections = await getConnections();
  const trustedConnectionIds = new Set(
    (Array.isArray(baseConnections) ? baseConnections : [])
      .map(connection => String(connection?.id || "").trim())
      .filter(Boolean)
  );
  const derivedConnections = deriveConnectionInventoryFromPortfolio(
    cards,
    bankAccounts,
    options?.plaidInvestments || []
  ).filter(connection => !disconnectedItemIds.has(String(connection?.id || "").trim()));
  const localConnections = mergeLocalConnectionInventoryRows([...baseConnections, ...derivedConnections]);
  const inventoryState = options?.includeServerInventory
    ? await syncServerPlaidItemInventory(localConnections)
    : { connections: localConnections };
  const connections = inventoryState.connections;
  const subscriptionState = await getSubscriptionState();
  const gatingEnforced = isGatingEnforced();
  const limit = gatingEnforced ? (INSTITUTION_LIMITS[subscriptionState?.tier] || INSTITUTION_LIMITS.free) : Infinity;
  const preferredId = await getPreferredFreeConnectionId();
  const {
    activeFreeConnectionId,
    connectionsChanged,
    nextConnections,
    pausedConnectionIds,
    syncableConnectionIds,
    syncableConnections,
  } = resolvePlaidConnectionAccessState(connections, {
    gatingEnforced,
    tier: subscriptionState?.tier || "free",
    limit,
    preferredId,
  });

  if (connectionsChanged) {
    await saveConnections(nextConnections);
  }

  if (activeFreeConnectionId !== preferredId) {
    await setPreferredFreeConnectionId(activeFreeConnectionId, { force: true });
  }

  const nonCardDebts = options?.nonCardDebts || [];
  const disconnectedCleanupState =
    disconnectedItemIds.size > 0
      ? removeDisconnectedPlaidPortfolioRecords(cards, bankAccounts, options?.plaidInvestments || [], Array.from(disconnectedItemIds), {
          removeDetachedManualFallbacks: true,
          nonCardDebts,
        })
      : {
          updatedCards: cards,
          updatedBankAccounts: bankAccounts,
          updatedPlaidInvestments: options?.plaidInvestments || [],
          updatedNonCardDebts: nonCardDebts,
          cardsChanged: false,
          bankAccountsChanged: false,
          plaidInvestmentsChanged: false,
          nonCardDebtsChanged: false,
        };

  const fallbackState =
    pausedConnectionIds.length > 0
      ? materializeManualFallbackForConnections(disconnectedCleanupState.updatedCards, disconnectedCleanupState.updatedBankAccounts, pausedConnectionIds, {
          keepLinkMetadata: true,
          nonCardDebts: disconnectedCleanupState.updatedNonCardDebts,
        })
      : {
          updatedCards: disconnectedCleanupState.updatedCards,
          updatedBankAccounts: disconnectedCleanupState.updatedBankAccounts,
          updatedNonCardDebts: disconnectedCleanupState.updatedNonCardDebts,
          cardsChanged: disconnectedCleanupState.cardsChanged,
          bankAccountsChanged: disconnectedCleanupState.bankAccountsChanged,
          nonCardDebtsChanged: disconnectedCleanupState.nonCardDebtsChanged,
          changed: disconnectedCleanupState.cardsChanged || disconnectedCleanupState.bankAccountsChanged || disconnectedCleanupState.nonCardDebtsChanged,
      };

  const repairState = reconcileHealthyPlaidPortfolioLinks(
    nextConnections,
    fallbackState.updatedCards,
    fallbackState.updatedBankAccounts,
    disconnectedCleanupState.updatedPlaidInvestments,
    { trustedConnectionIds }
  );

  if (repairState.connectionsChanged) {
    await saveConnections(repairState.updatedConnections);
  }

  return {
    connections: repairState.updatedConnections,
    syncableConnections,
    syncableConnectionIds,
    pausedConnectionIds,
    activeFreeConnectionId,
    updatedCards: repairState.updatedCards,
    updatedBankAccounts: repairState.updatedBankAccounts,
    updatedPlaidInvestments: repairState.updatedPlaidInvestments,
    updatedNonCardDebts: fallbackState.updatedNonCardDebts,
    cardsChanged: repairState.cardsChanged || fallbackState.cardsChanged || disconnectedCleanupState.cardsChanged,
    bankAccountsChanged: repairState.bankAccountsChanged || fallbackState.bankAccountsChanged || disconnectedCleanupState.bankAccountsChanged,
    plaidInvestmentsChanged: repairState.plaidInvestmentsChanged || disconnectedCleanupState.plaidInvestmentsChanged,
    nonCardDebtsChanged: fallbackState.nonCardDebtsChanged || disconnectedCleanupState.nonCardDebtsChanged || false,
    repairedPortfolioLinks: repairState.repairedCount,
  };
}

export async function fetchServerPlaidItems() {
  const res = await fetchPlaidBackend(`${API_BASE}/plaid/items`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Plaid item inventory failed: ${text || `HTTP ${res.status}`}`);
  }
  return res.json();
}

function buildServerOnlyConnection(item) {
  const needsReconnect = Boolean(item?.error);
  return {
    id: item.itemId,
    institutionName: item.institutionName || "Bank connection",
    institutionId: item.institutionId || null,
    institutionLogo: null,
    accounts: [],
    _needsReconnect: needsReconnect,
    _pendingSync: !needsReconnect,
    _serverOnly: true,
    _serverBacked: true,
    _serverItemError: item.error || null,
  };
}

function mergeServerInventoryIntoLocalConnection(connection, item) {
  if (!item) return connection;
  const needsReconnect = Boolean(item.error);
  const hasLocalAccounts = Array.isArray(connection?.accounts) && connection.accounts.length > 0;
  const remainsServerOnly = Boolean(connection?._serverOnly && !hasLocalAccounts);
  return {
    ...connection,
    institutionName: connection?.institutionName || item.institutionName || "Bank connection",
    institutionId: connection?.institutionId || item.institutionId || null,
    _needsReconnect: needsReconnect,
    _serverItemError: item.error || null,
    _pendingSync: needsReconnect ? false : Boolean(connection?._pendingSync || remainsServerOnly),
    _serverOnly: remainsServerOnly,
    _serverBacked: true,
  };
}

function normalizeConnectionInstitutionKey(value) {
  const normalized = normalizeInstitution(value?.institutionName || value?.name || "");
  const key = String(normalized || value?.institutionName || value?.name || "")
    .trim()
    .toLowerCase()
    .replace(/\s*-\s*(cards?|online|banking|credit|na|bank)$/i, "")
    .replace(/\s+(credit union|bank|na|financial|card services?|savings bank|online)$/i, "")
    .replace(/\s+/g, " ");
  return key;
}

function mergeConnectionAccountRows(left = [], right = []) {
  const seen = new Set();
  const merged = [];
  for (const account of [...(left || []), ...(right || [])]) {
    const key = String(account?.plaidAccountId || account?.id || "").trim() || JSON.stringify(account || {});
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(account);
  }
  return merged;
}

export function mergeServerPlaidItemInventory(localConnections = [], serverItems = []) {
  const filteredServerItems = (Array.isArray(serverItems) ? serverItems : []).filter(item => item?.itemId);
  const local = Array.isArray(localConnections) ? localConnections.filter(Boolean) : [];
  const localById = new Map(local.map(connection => [String(connection?.id || ""), connection]).filter(([id]) => id));
  const consumedLocalIds = new Set();
  const nextConnections = [];

  for (const item of filteredServerItems) {
    const itemId = String(item.itemId);
    let localMatch = localById.get(itemId);

    if (!localMatch) {
      const itemNameKey = normalizeConnectionInstitutionKey(item);
      localMatch = local.find(connection => {
        const connectionId = String(connection?.id || "");
        if (!connectionId || consumedLocalIds.has(connectionId) || connection?._serverOnly) return false;
        return itemNameKey && normalizeConnectionInstitutionKey(connection) === itemNameKey;
      });
    }

    if (localMatch) {
      const localId = String(localMatch.id || "");
      if (localId) consumedLocalIds.add(localId);
      const baseConnection = localId && localId !== itemId
        ? {
            ...localMatch,
            id: itemId,
            _previousPlaidConnectionIds: Array.from(new Set([
              ...(Array.isArray(localMatch._previousPlaidConnectionIds) ? localMatch._previousPlaidConnectionIds : []),
              localId,
            ].filter(Boolean))),
          }
        : localMatch;
      const mergedConnection = mergeServerInventoryIntoLocalConnection(baseConnection, item);
      nextConnections.push({
        ...mergedConnection,
        accounts: mergeConnectionAccountRows(localMatch.accounts, mergedConnection.accounts),
      });
    } else {
      nextConnections.push(buildServerOnlyConnection(item));
    }
  }

  for (const connection of local) {
    const id = String(connection?.id || "");
    if (!id || consumedLocalIds.has(id)) continue;
    if (connection?._serverOnly) continue;
    nextConnections.push(connection);
  }

  return nextConnections;
}

export function filterDisconnectedPlaidServerItems(serverItems = [], disconnectedItemIds = new Set()) {
  const ids = disconnectedItemIds instanceof Set ? disconnectedItemIds : new Set(disconnectedItemIds || []);
  return (Array.isArray(serverItems) ? serverItems : []).filter(item => {
    const itemId = String(item?.itemId || "").trim();
    return itemId && !ids.has(itemId);
  });
}

function didConnectionInventoryChange(left, right) {
  return JSON.stringify(left || null) !== JSON.stringify(right || null);
}

export async function syncServerPlaidItemInventory(existingConnections = null) {
  const localConnections = Array.isArray(existingConnections) ? existingConnections : await getConnections();
  try {
    const inventory = await fetchServerPlaidItems();
    const disconnectedItemIds = await getDisconnectedPlaidItemIds();
    const rawServerItems = Array.isArray(inventory?.items) ? inventory.items.filter(item => item?.itemId) : [];
    const serverItems = filterDisconnectedPlaidServerItems(rawServerItems, disconnectedItemIds);
    const nextConnections = mergeServerPlaidItemInventory(localConnections, serverItems);
    const hiddenItems = nextConnections.filter(connection => connection?._serverOnly);
    const changed =
      nextConnections.length !== localConnections.length ||
      nextConnections.some((connection, index) => didConnectionInventoryChange(connection, localConnections[index]));
    if (changed) await saveConnections(nextConnections);
    return {
      connections: nextConnections,
      serverItemCount: serverItems.length,
      suppressedServerItemCount: rawServerItems.length - serverItems.length,
      hiddenItemCount: hiddenItems.length,
      hiddenItems,
      changed,
    };
  } catch (error) {
    void log.warn("plaid", "Could not reconcile server Plaid items", {
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      connections: localConnections,
      serverItemCount: localConnections.length,
      hiddenItemCount: 0,
      hiddenItems: [],
      changed: false,
      error,
    };
  }
}

function toFiniteMoney(value) {
  if (value == null || value === "") return null;
  const num = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(num) ? num : null;
}

function normalizePlaidAccountId(value) {
  return String(value || "").trim();
}

function getIgnoredPlaidAccountIds(connection = {}) {
  return new Set(
    Array.from(connection?._ignoredPlaidAccountIds || [])
      .map(normalizePlaidAccountId)
      .filter(Boolean)
  );
}

function withIgnoredPlaidAccountId(connection = {}, plaidAccountId) {
  const accountId = normalizePlaidAccountId(plaidAccountId);
  if (!accountId) return connection;
  const ignored = getIgnoredPlaidAccountIds(connection);
  ignored.add(accountId);
  return {
    ...connection,
    _ignoredPlaidAccountIds: Array.from(ignored),
    accounts: (connection.accounts || []).filter(
      account => normalizePlaidAccountId(account?.plaidAccountId || account?.id) !== accountId
    ),
  };
}

function filterIgnoredConnectionAccounts(connection = {}, ignoredAccounts = []) {
  const ignored = getIgnoredPlaidAccountIds(connection);
  const locallyFiltered = ignored.size === 0
    ? dedupeConnectionAccounts(connection.accounts || [])
    : dedupeConnectionAccounts(connection.accounts || []).filter(
    account => !ignored.has(normalizePlaidAccountId(account?.plaidAccountId || account?.id))
  );
  return filterIgnoredPlaidConnectionAccounts({ ...connection, accounts: locallyFiltered }, ignoredAccounts);
}

export async function purgeStoredTransactionsForConnection(connection) {
  const plaidAccountIds = getConnectionPlaidAccountIds(connection);
  if (plaidAccountIds.size === 0) return 0;
  return purgeStoredTransactionsForPlaidAccountIds(plaidAccountIds);
}

export async function purgeStoredTransactionsForPlaidAccountIds(plaidAccountIds = []) {
  const accountIds = plaidAccountIds instanceof Set
    ? plaidAccountIds
    : new Set(
        Array.from(plaidAccountIds || [])
          .map(value => String(value || "").trim())
          .filter(Boolean)
      );
  if (accountIds.size === 0) return 0;
  const stored = await db.get(TRANSACTIONS_STORAGE_KEY);
  const transactions = Array.isArray(stored?.data) ? stored.data : [];
  if (!transactions.length) return 0;

  const filtered = transactions.filter((transaction) => {
    const accountId = String(transaction?.accountId || transaction?.account_id || "").trim();
    return !accountId || !accountIds.has(accountId);
  });

  const removed = transactions.length - filtered.length;
  if (removed > 0) {
    await db.set(TRANSACTIONS_STORAGE_KEY, {
      data: filtered,
      fetchedAt: stored?.fetchedAt || new Date().toISOString(),
    });
  }

  return removed;
}

export async function detachStoredPlaidAccount({
  connectionId,
  plaidAccountId,
  account: accountMetadata,
  institutionName,
  institutionId,
  type,
  subtype,
  mask,
  last4,
  name,
  officialName,
} = {}) {
  let normalizedConnectionId = String(connectionId || "").trim();
  const normalizedPlaidAccountId = normalizePlaidAccountId(plaidAccountId);
  if (!normalizedPlaidAccountId) return false;

  const conns = await getConnections();
  let idx = normalizedConnectionId
    ? conns.findIndex((connection) => String(connection?.id || "").trim() === normalizedConnectionId)
    : -1;
  if (idx < 0) {
    idx = conns.findIndex((connection) =>
      (connection?.accounts || []).some(
        candidate => normalizePlaidAccountId(candidate?.plaidAccountId || candidate?.id) === normalizedPlaidAccountId
      )
    );
    if (idx >= 0) normalizedConnectionId = String(conns[idx]?.id || "").trim();
  }

  const accountRecord = {
    ...(accountMetadata || {}),
    plaidAccountId: normalizedPlaidAccountId,
    ...(normalizedConnectionId ? { connectionId: normalizedConnectionId } : {}),
    ...(institutionName ? { institutionName } : {}),
    ...(institutionId ? { institutionId } : {}),
    ...(type ? { type } : {}),
    ...(subtype ? { subtype } : {}),
    ...(mask ? { mask } : {}),
    ...(last4 ? { last4 } : {}),
    ...(name ? { name } : {}),
    ...(officialName ? { officialName } : {}),
  };
  if (idx < 0) {
    await rememberIgnoredPlaidAccount(accountRecord);
    await purgeStoredTransactionsForPlaidAccountIds([normalizedPlaidAccountId]).catch(() => 0);
    requestImportantAutoBackup("plaid-account-detached");
    return true;
  }

  const account = (conns[idx].accounts || []).find(
    candidate => normalizePlaidAccountId(candidate?.plaidAccountId || candidate?.id) === normalizedPlaidAccountId
  );
  await rememberIgnoredPlaidAccount(
    {
      ...(account || {}),
      ...accountRecord,
      plaidAccountId: normalizedPlaidAccountId,
      connectionId: normalizedConnectionId,
    },
    conns[idx]
  );
  const nextConnection = withIgnoredPlaidAccountId(conns[idx], normalizedPlaidAccountId);
  conns[idx] = nextConnection;
  await saveConnections(conns);
  await purgeStoredTransactionsForPlaidAccountIds([normalizedPlaidAccountId]).catch(() => 0);
  requestImportantAutoBackup("plaid-account-detached");
  return true;
}

/**
 * Remove a connection by id.
 */
export async function removeConnection(connectionId) {
  const conns = await getConnections();
  const conn = conns.find(c => c.id === connectionId);
  const itemId = String(conn?.id || connectionId || "").trim();

  // Revoke the item on the server side using the worker-stored access token.
  if (itemId) {
    const res = await fetchPlaidBackend(`${API_BASE}/plaid/disconnect`, {
      method: "POST",
      body: JSON.stringify({ itemId }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(detail || `Plaid disconnect failed: HTTP ${res.status}`);
    }
    await rememberDisconnectedPlaidItemId(itemId);
  }

  await saveConnections(conns.filter(c => c.id !== itemId && c.id !== connectionId));
  const preferredId = await getPreferredFreeConnectionId();
  if (preferredId && (preferredId === connectionId || preferredId === itemId)) {
    await setPreferredFreeConnectionId(null, { force: true });
  }
  requestImportantAutoBackup("plaid-disconnected");
}

/**
 * Purge connections that are missing an item ID.
 * Metadata-only rows remain valid after the token-storage migration.
 * Should be called once on app startup.
 */
export async function purgeBrokenConnections() {
  const conns = await getConnections();
  const broken = conns.filter(c => !c.id);
  if (broken.length > 0) {
    void log.warn("plaid", 
      `Purging ${broken.length} broken connection(s): ${broken.map(c => c.institutionName).join(", ")}`
    );
    await saveConnections(conns.filter(c => !broken.includes(c)));
  }
  return broken.length;
}

// ─── Plaid Link Flow ──────────────────────────────────────────

/**
 * Step 1: Get a Link token from our backend.
 * The backend calls Plaid's /link/token/create endpoint.
 */
export async function createLinkToken(options = {}) {
  const timeout = createAbortTimeout(LINK_TOKEN_TIMEOUT_MS, "Plaid link token");
  try {
    const body = {};
    if (options.replaceItemId) body.replaceItemId = options.replaceItemId;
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
 * Step 2: Open the Plaid Link UI.
 * This loads the Plaid Link SDK dynamically (only when needed).
 * Returns the public_token and metadata from the Link session.
 */
export async function openPlaidLink(options = {}) {
  if (activePlaidLinkPromise) {
    void log.info("plaid", "Reusing active Link flow");
    return activePlaidLinkPromise;
  }

  activePlaidLinkPromise = withPlaidTimeout(async () => {
    const { skipLimit = false, replaceItemId = null } = options;

    const inventoryState = await syncServerPlaidItemInventory();
    const conns = inventoryState.connections;
    const reconnect = Boolean(replaceItemId);
    const surface = options.surface || (reconnect ? "reconnect" : "plaid_link");
    const existingConnectionCount = Math.max(conns.length, inventoryState.serverItemCount || 0);
    let subState = null;
    try {
      subState = await getSubscriptionState();
    } catch (err) {
      void log.warn("plaid", "Subscription state unavailable:", err?.message || err);
    }
    const tierId = subState?.tier || "free";

    if (!skipLimit) {
      const limit = INSTITUTION_LIMITS[tierId] || INSTITUTION_LIMITS.free;

      const countedConnections = existingConnectionCount;
      if (isGatingEnforced() && countedConnections >= limit) {
        emitPlaidTelemetry("plaid_limit_blocked", {
          tier: tierId,
          limit,
          existingConnectionCount: countedConnections,
          source: "client",
          surface,
        });
        const hiddenText = inventoryState.hiddenItemCount > 0
          ? ` ${inventoryState.hiddenItemCount} hidden bank connection${inventoryState.hiddenItemCount === 1 ? "" : "s"} were restored to the repair list. Repair or remove one before linking another bank.`
          : "";
        throw new Error(`Institution limit reached. Your ${tierId === "pro" ? "Pro" : "Free"} plan allows up to ${limit} bank connections.${hiddenText}`);
      }
    }

    // Dynamically load Plaid Link SDK if not already loaded
    if (!window.Plaid) {
      void log.info("plaid", "Loading Plaid Link SDK from CDN...");
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
        
        const timer = setTimeout(() => {
          reject(new Error("Plaid Link SDK failed to load within 10 seconds. Please disable content blockers or adblockers and try again."));
        }, 10000);

        script.onload = () => {
          clearTimeout(timer);
          void log.info("plaid", "SDK script loaded");
          resolve();
        };
        script.onerror = e => {
          clearTimeout(timer);
          void log.error("plaid", "SDK script FAILED to load", { error: e });
          reject(new Error("Failed to load Plaid Link SDK. Check network connectivity."));
        };
        document.head.appendChild(script);
      });
    }
    if (!window.Plaid) {
      throw new Error("Plaid Link SDK loaded but window.Plaid is undefined");
    }

    void log.info("plaid", "Creating link token...");
    let linkToken;
    try {
      linkToken = await createLinkToken({ replaceItemId });
      void log.info("plaid", "Link token obtained:", linkToken ? "OK" : "EMPTY");
    } catch (e) {
      if (!e?.status) {
        void log.warn("plaid", "Could not create Plaid Link token", {
          retryable: Boolean(e?.retryable),
          error: e?.message || e,
        });
      }
      throw e;
    }

    emitPlaidTelemetry("plaid_link_started", {
      tier: tierId,
      surface,
      reconnect,
      existingConnectionCount,
    });

    return new Promise((resolve, reject) => {
      void log.info("plaid", "Creating Plaid.create handler...");
      let settled = false;
      let timeoutId = null;
      let oauthTimeoutId = null;
      let oauthReturnTimeoutId = null;
      let oauthInProgress = false;
      let handler = null;
      let nativeUrlHandle = null;
      let nativeStateHandle = null;
      let resumedRedirectUri = null;
      let latestEventMetadata = null;
      const incompleteOAuthMessage =
        "Bank connection did not finish. Return to Catalyst Cash and try again when your bank is ready.";
      const clearOAuthTimers = () => {
        if (oauthTimeoutId) {
          clearTimeout(oauthTimeoutId);
          oauthTimeoutId = null;
        }
        if (oauthReturnTimeoutId) {
          clearTimeout(oauthReturnTimeoutId);
          oauthReturnTimeoutId = null;
        }
      };
      const cleanup = () => {
        window.removeEventListener(PLAID_OAUTH_REDIRECT_EVENT, handleOAuthRedirect);
        if (nativeUrlHandle?.remove) {
          void nativeUrlHandle.remove().catch(() => {});
        }
        if (nativeStateHandle?.remove) {
          void nativeStateHandle.remove().catch(() => {});
        }
      };
      const finish = (fn) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        clearOAuthTimers();
        cleanup();
        fn();
      };
      const rejectIncompleteOAuth = (message = incompleteOAuthMessage) => {
        try {
          handler?.exit?.({ force: true });
        } catch {
          /* best-effort close */
        }
        finish(() => reject(new Error(message)));
      };
      const startOAuthHandoffTimer = () => {
        if (oauthTimeoutId || settled) return;
        oauthTimeoutId = setTimeout(() => {
          rejectIncompleteOAuth(incompleteOAuthMessage);
        }, PLAID_OAUTH_HANDOFF_TIMEOUT_MS);
      };
      const startOAuthReturnGraceTimer = () => {
        if (settled || !oauthInProgress || resumedRedirectUri) return;
        if (oauthReturnTimeoutId) clearTimeout(oauthReturnTimeoutId);
        oauthReturnTimeoutId = setTimeout(() => {
          if (!settled && oauthInProgress && !resumedRedirectUri) {
            rejectIncompleteOAuth(
              "Bank connection was not completed. Tap Return in Plaid and try again when your bank is ready."
            );
          }
        }, PLAID_OAUTH_RETURN_GRACE_MS);
      };

      const openHandler = (receivedRedirectUri = null) => {
        const config = {
          token: linkToken,
          onSuccess: (publicToken, metadata) => {
            emitPlaidTelemetry("plaid_link_succeeded", {
              tier: tierId,
              surface,
              reconnect,
              institutionId: getPlaidInstitutionId(metadata),
              accountCountBucket: bucketPlaidAccountCount(metadata?.accounts?.length),
            });
            finish(() => resolve({ publicToken, metadata }));
          },
          onExit: (err, metadata) => {
            if (oauthInProgress && !err) {
              void log.info("plaid", "Plaid OAuth handoff started; waiting for app redirect");
              startOAuthHandoffTimer();
              return;
            }
            if (err) {
              const normalizedError = normalizePlaidLinkExitError(err, metadata || latestEventMetadata);
              emitPlaidTelemetry("plaid_link_exited", {
                tier: tierId,
                surface,
                reconnect,
                institutionId: normalizedError?.institutionId || getPlaidInstitutionId(metadata || latestEventMetadata),
                errorCode: normalizedError?.code || getPlaidLinkErrorField(err, metadata || latestEventMetadata, "error_code"),
                errorType: normalizedError?.type || getPlaidLinkErrorField(err, metadata || latestEventMetadata, "error_type"),
                knownIssue: isKnownPlaidLinkIssue(normalizedError),
              });
              finish(() => reject(normalizedError));
            } else {
              emitPlaidTelemetry("plaid_link_exited", {
                tier: tierId,
                surface,
                reconnect,
                institutionId: getPlaidInstitutionId(metadata || latestEventMetadata),
                knownIssue: false,
              });
              finish(() => reject(new Error("cancelled")));
            }
          },
          onEvent: (eventName, metadata) => {
            latestEventMetadata = metadata || latestEventMetadata;
            const normalizedEvent = String(eventName || "").toUpperCase();
            const normalizedView = String(metadata?.view_name || "").toLowerCase();
            if (normalizedEvent === "OPEN_OAUTH" || normalizedView === "oauth") {
              oauthInProgress = true;
              startOAuthHandoffTimer();
            }
          },
        };
        if (receivedRedirectUri) {
          config.receivedRedirectUri = receivedRedirectUri;
        }
        handler = window.Plaid.create(config);
        try {
          handler.open();
          void log.info("plaid", receivedRedirectUri ? "handler.open() called with OAuth redirect" : "handler.open() called");
        } catch (err) {
          finish(() => reject(new Error(err?.message || "Plaid Link failed to open")));
        }
      };

      function handleOAuthRedirect(event) {
        const eventRedirectUri = event?.detail?.url;
        const redirectUri = eventRedirectUri || consumePlaidOAuthRedirectUri();
        if (!redirectUri || settled) return;
        if (eventRedirectUri && pendingPlaidOAuthRedirectUri === eventRedirectUri) {
          pendingPlaidOAuthRedirectUri = null;
        }
        if (redirectUri === resumedRedirectUri) return;
        resumedRedirectUri = redirectUri;
        oauthInProgress = false;
        clearOAuthTimers();
        try {
          handler?.destroy?.();
        } catch {
          /* best-effort reset before resuming OAuth */
        }
        void log.info("plaid", "Resuming Plaid Link from OAuth redirect");
        openHandler(redirectUri);
      }

      window.addEventListener(PLAID_OAUTH_REDIRECT_EVENT, handleOAuthRedirect);
      try {
        if (Capacitor.isNativePlatform()) {
          CapApp.addListener("appUrlOpen", (event) => {
            if (capturePlaidOAuthRedirect(event?.url || "")) {
              void log.info("plaid", "Captured Plaid OAuth app redirect");
            }
          })
            .then(handle => {
              nativeUrlHandle = handle;
              if (settled) void handle.remove().catch(() => {});
            })
            .catch(error => {
              void log.warn("plaid", "Could not attach native Plaid OAuth redirect listener", {
                error: error?.message || String(error),
              });
            });
          CapApp.addListener("appStateChange", (state) => {
            if (state?.isActive && oauthInProgress && !peekPlaidOAuthRedirectUri()) {
              startOAuthReturnGraceTimer();
            }
          })
            .then(handle => {
              nativeStateHandle = handle;
              if (settled) void handle.remove().catch(() => {});
            })
            .catch(() => {
              /* app state is only used to recover cancelled external OAuth handoffs */
            });
        }
      } catch {
        /* Web and test environments do not need a native appUrlOpen listener. */
      }

      const initialRedirectUri =
        options.receivedRedirectUri ||
        consumePlaidOAuthRedirectUri() ||
        (typeof window !== "undefined" && isPlaidOAuthRedirectUri(window.location?.href || "")
          ? window.location.href
          : null);

      timeoutId = setTimeout(() => {
        try {
          handler?.exit?.({ force: true });
        } catch {
          /* best-effort close */
        }
        finish(() => reject(new Error("Plaid Link timed out. Please try again.")));
      }, PLAID_LINK_UI_TIMEOUT_MS);

      openHandler(initialRedirectUri);
    });
  }, PLAID_LINK_UI_TIMEOUT_MS + 10000, "Plaid Link flow").finally(() => {
    activePlaidLinkPromise = null;
  });

  return activePlaidLinkPromise;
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

/**
 * Full Link flow: open Link → exchange token → store connection.
 * Returns the new connection object.
 */
async function persistConnection(connection, itemId, options = {}) {
  const conns = await getConnections();
  let idx = conns.findIndex(c => c.id === itemId);
  if (idx < 0 && connection.institutionId) {
    idx = conns.findIndex(c =>
      c.institutionId === connection.institutionId &&
      connectionAccountsOverlap(c.accounts || [], connection.accounts || [])
    );
  }
  const existingConnection = idx >= 0 ? conns[idx] : null;
  const restoredIgnoredAccountIds = new Set();
  let ignoredPlaidAccounts = await getIgnoredPlaidAccounts();
  if (options.restoreSelectedIgnoredAccounts) {
    const restoreResult = await forgetIgnoredPlaidAccountsForConnection({
      ...connection,
      id: itemId,
    });
    for (const record of restoreResult.removed || []) {
      const accountId = normalizePlaidAccountId(record?.plaidAccountId);
      if (accountId) restoredIgnoredAccountIds.add(accountId);
    }
    ignoredPlaidAccounts = restoreResult.next || await getIgnoredPlaidAccounts();
  }
  const selectedPlaidAccountIds = new Set(
    (connection.accounts || [])
      .map(account => normalizePlaidAccountId(account?.plaidAccountId || account?.id))
      .filter(Boolean)
  );
  const ignoredPlaidAccountIds = Array.from(getIgnoredPlaidAccountIds(existingConnection || {}))
    .filter(accountId => !restoredIgnoredAccountIds.has(accountId) && !selectedPlaidAccountIds.has(accountId));
  const normalized = {
    id: itemId,
    institutionName: connection.institutionName,
    institutionId: connection.institutionId,
    institutionLogo: connection.institutionLogo || null,
    accounts: filterIgnoredConnectionAccounts({
      ...connection,
      _ignoredPlaidAccountIds: ignoredPlaidAccountIds,
    }, ignoredPlaidAccounts),
    lastSync: null,
    _needsReconnect: false,
    _pendingSync: true,
    _syncStatus: "pending",
    _syncPendingSince: new Date().toISOString(),
    ...(ignoredPlaidAccountIds.length > 0 ? { _ignoredPlaidAccountIds: ignoredPlaidAccountIds } : {}),
  };

  if (idx >= 0) {
    const oldAccounts = dedupeConnectionAccounts(conns[idx].accounts || []);
    if (!normalized.accounts.length && oldAccounts.length) {
      normalized.accounts = filterIgnoredConnectionAccounts({
        ...conns[idx],
        accounts: oldAccounts,
        _ignoredPlaidAccountIds: ignoredPlaidAccountIds,
      }, ignoredPlaidAccounts);
    }
    normalized.institutionName = normalized.institutionName || conns[idx].institutionName;
    normalized.institutionId = normalized.institutionId || conns[idx].institutionId;
    normalized.institutionLogo = normalized.institutionLogo || conns[idx].institutionLogo || null;
    for (const newAcct of normalized.accounts) {
      const oldMatch = oldAccounts.find(oa =>
        (oa.plaidAccountId && oa.plaidAccountId === newAcct.plaidAccountId) ||
        (oa.mask === newAcct.mask &&
          oa.type === newAcct.type &&
          (!oa.subtype || !newAcct.subtype || oa.subtype === newAcct.subtype))
      );
      if (oldMatch) {
        newAcct.linkedCardId = oldMatch.linkedCardId || null;
        newAcct.linkedBankAccountId = oldMatch.linkedBankAccountId || null;
        newAcct.linkedInvestmentId = oldMatch.linkedInvestmentId || null;
      }
    }
    normalized.accounts = dedupeConnectionAccounts(normalized.accounts);
    conns[idx] = normalized;
  } else {
    conns.push({ ...normalized, accounts: dedupeConnectionAccounts(normalized.accounts) });
  }
  await forgetDisconnectedPlaidItemId(itemId);
  await saveConnections(conns);
  requestImportantAutoBackup("plaid-connected");
  return normalized;
}

async function runLinkFlow({ onSuccess, onError, skipLimit = false, replaceItemId = null } = {}) {
  try {
    const { publicToken, metadata } = await openPlaidLink({ skipLimit, replaceItemId });
    const { itemId } = replaceItemId
      ? { itemId: replaceItemId }
      : await exchangeToken(publicToken, { replaceItemId });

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
    scheduleInitialPlaidConnectionSync(itemId);
    return connection;
  } catch (err) {
    if (onError) onError(err);
    else throw err;
  }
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

// ─── Balance Fetching ─────────────────────────────────────────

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

async function runInitialPlaidConnectionSync(connectionId) {
  const id = String(connectionId || "").trim();
  if (!id) return;
  try {
    const result = await forceBackendSync({ connectionId: id });
    if (!result?.success) {
      void log.info("plaid", "Initial Plaid sync queued but did not complete immediately", {
        connectionId: id,
        message: result?.message || "pending",
        throttled: Boolean(result?.throttled),
      });
      return;
    }
    await fetchBalancesAndLiabilities(id, { maxRetries: 0 }).catch(error => {
      void log.info("plaid", "Initial Plaid sync completed before cached status was readable", {
        connectionId: id,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  } catch (error) {
    void log.warn("plaid", "Initial Plaid background sync failed", {
      connectionId: id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function scheduleInitialPlaidConnectionSync(connectionId) {
  const id = String(connectionId || "").trim();
  if (!id) return;
  void runInitialPlaidConnectionSync(id);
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

async function fetchCachedSyncStatus() {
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

function getPlaidCreditLimitCacheKey(institutionName, mask) {
  const normalizedInstitution = normText(normalizeInstitution(institutionName) || institutionName);
  const last4 = normDigits(mask).slice(-4);
  if (!normalizedInstitution || !last4) return null;
  return `${normalizedInstitution}::${last4}`;
}

export function normalizePlaidBalanceSnapshot(balance = null, fallback = null, options = {}) {
  const deriveLimit = options.deriveLimit === true;
  const current = toFiniteMoney(balance?.current ?? fallback?.current);
  const available = toFiniteMoney(balance?.available ?? fallback?.available);
  const explicitLimit = toFiniteMoney(balance?.limit ?? (deriveLimit ? fallback?.limit : null));
  const derivedLimit =
    explicitLimit != null
      ? explicitLimit
      : deriveLimit && current != null && available != null
        ? Math.max(0, current + available)
        : null;

  return {
    available,
    current,
    limit: derivedLimit,
    currency: balance?.iso_currency_code || fallback?.currency || "USD",
  };
}

export function hydrateConnectionWithCachedCreditLimits(connection, cache = {}) {
  if (!connection || !Array.isArray(connection.accounts)) return connection;
  for (const acct of connection.accounts) {
    if (acct?.type !== "credit") continue;
    const key = getPlaidCreditLimitCacheKey(connection.institutionName, acct.mask);
    if (!key) continue;
    const cachedLimit = toFiniteMoney(cache[key]);
    if (cachedLimit == null || cachedLimit <= 0) continue;
    acct.balance = normalizePlaidBalanceSnapshot(acct.balance, { limit: cachedLimit }, { deriveLimit: true });
  }
  return connection;
}

export function collectConnectionCreditLimits(connection, existingCache = {}) {
  const nextCache = { ...(existingCache || {}) };
  if (!connection || !Array.isArray(connection.accounts)) return nextCache;
  for (const acct of connection.accounts) {
    if (acct?.type !== "credit") continue;
    const key = getPlaidCreditLimitCacheKey(connection.institutionName, acct.mask);
    const limit = toFiniteMoney(acct?.balance?.limit);
    if (!key || limit == null || limit <= 0) continue;
    nextCache[key] = limit;
  }
  return nextCache;
}

async function reconcileConnectionCreditLimitCache(connection) {
  const currentCache = ((await db.get(PLAID_CREDIT_LIMIT_CACHE_KEY)) || {});
  hydrateConnectionWithCachedCreditLimits(connection, currentCache);
  const nextCache = collectConnectionCreditLimits(connection, currentCache);
  if (JSON.stringify(nextCache) !== JSON.stringify(currentCache)) {
    await db.set(PLAID_CREDIT_LIMIT_CACHE_KEY, nextCache);
  }
}

/**
 * Fetch fresh balances for a connection from Plaid.
 * Our backend calls Plaid's /accounts/balance/get.
 */
export async function fetchBalances(connectionId, retryCountOrOptions = 0, maybeOptions = {}) {
  const { retryCount, options } = normalizeSyncFetchArgs(retryCountOrOptions, maybeOptions);
  const maxRetries = getSyncStatusMaxRetries(options);
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  if (disconnectedItemIds.has(String(connectionId || "").trim())) {
    throw new Error(`Connection ${connectionId} was disconnected`);
  }
  const conns = await getConnections();
  const conn = conns.find(c => c.id === connectionId);
  if (!conn) throw new Error(`Connection ${connectionId} not found`);
  conn.accounts = filterIgnoredConnectionAccounts(conn);

  const data = await fetchCachedSyncStatus();
  if (!data.hasData) {
    if (retryCount < maxRetries) {
      const backoffMs = Math.min(2000 * Math.pow(2, Math.floor(retryCount / 3)), 8000);
      void log.info("plaid", `No pre-fetched sync data available for connection ${connectionId} yet. Retrying in ${backoffMs}ms (attempt ${retryCount + 1}/${maxRetries})...`);
      await new Promise(resolve => setTimeout(resolve, backoffMs));
      const latestDisconnectedItemIds = await getDisconnectedPlaidItemIds();
      if (latestDisconnectedItemIds.has(String(connectionId || "").trim())) {
        throw new Error(`Connection ${connectionId} was disconnected`);
      }
      return fetchBalances(connectionId, retryCount + 1, options);
    }
    void log.info("plaid", `No pre-fetched sync data available for connection ${connectionId} yet. Waiting for Webhook.`);
    markConnectionPendingSync(conn);
    await saveConnections(conns);
    return { ...conn };
  }

  const { accounts } = data.balances || { accounts: [] };

  // Update stored balances
  for (const acct of conn.accounts) {
    const fresh = accounts.find(a => a.account_id === acct.plaidAccountId);
    if (fresh) {
      acct.balance = normalizePlaidBalanceSnapshot(fresh.balances, acct.balance, {
        deriveLimit: acct.type === "credit",
      });
      void log.info("plaid", 
        `  → ${acct.name}: bal=${acct.balance?.current}, limit=${acct.balance?.limit}, avail=${acct.balance?.available}`
      );
    }
  }
  await reconcileConnectionCreditLimitCache(conn);
  const balanceFreshness = data.sync_freshness?.[connectionId]?.balances || null;
  conn.lastSync = balanceFreshness || conn.lastSync || data.last_synced_at || new Date().toISOString();
  conn._needsReconnect = false;
  clearConnectionPendingSync(conn);
  await saveConnections(conns);

  return conn;
}

/**
 * Fetch balances for ALL connections.
 */
export async function fetchAllBalances() {
  const conns = await getConnections();
  const results = [];
  for (const conn of conns) {
    try {
      results.push(await fetchBalances(conn.id));
    } catch (e) {
      results.push({ ...conn, _error: e.message });
    }
  }
  return results;
}

// ─── Liabilities Fetching (Credit Card Metadata) ─────────────

/**
 * Fetch credit card liabilities for a connection from Plaid.
 * Returns enriched metadata: APR, statement close date, payment due date,
 * minimum payment, last payment amount/date.
 *
 * Plaid's /liabilities/get response shape for credit cards:
 *   liabilities.credit[]: { account_id, aprs[], last_payment_amount,
 *     last_payment_date, last_statement_balance, last_statement_issue_date,
 *     minimum_payment_amount, next_payment_due_date }
 */
export async function fetchLiabilities(connectionId, retryCountOrOptions = 0, maybeOptions = {}) {
  const { retryCount, options } = normalizeSyncFetchArgs(retryCountOrOptions, maybeOptions);
  const maxRetries = getSyncStatusMaxRetries(options);
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  if (disconnectedItemIds.has(String(connectionId || "").trim())) {
    throw new Error(`Connection ${connectionId} was disconnected`);
  }
  const conns = await getConnections();
  const conn = conns.find(c => c.id === connectionId);
  if (!conn) throw new Error("Connection not found");
  conn.accounts = filterIgnoredConnectionAccounts(conn);

  const res = await fetchPlaidBackend(`${API_BASE}/api/sync/status`, {
    method: "POST",
    body: JSON.stringify({}),
  }, {
    timeoutMs: SYNC_STATUS_TIMEOUT_MS,
    authBootstrapTimeoutMs: LINK_TOKEN_TIMEOUT_MS,
  });
  if (!res.ok) throw new Error(`Liabilities fetch failed: ${res.status}`);
  const data = await res.json();
  if (!data.hasData) {
    if (retryCount < maxRetries) {
      const backoffMs = Math.min(2000 * Math.pow(2, Math.floor(retryCount / 3)), 8000);
      void log.info("plaid", `No liability sync data for ${connectionId} yet. Retrying in ${backoffMs}ms (attempt ${retryCount + 1}/${maxRetries})...`);
      await new Promise(resolve => setTimeout(resolve, backoffMs));
      const latestDisconnectedItemIds = await getDisconnectedPlaidItemIds();
      if (latestDisconnectedItemIds.has(String(connectionId || "").trim())) {
        throw new Error(`Connection ${connectionId} was disconnected`);
      }
      return fetchLiabilities(connectionId, retryCount + 1, options);
    }
    markConnectionPendingSync(conn);
    await saveConnections(conns);
    return { ...conn };
  }

  // Plaid returns { liabilities: { credit: [...], student: [...], mortgage: [...] }, accounts: [...] }
  const creditLiabilities = data.liabilities?.liabilities?.credit || [];
  const studentLiabilities = data.liabilities?.liabilities?.student || [];
  const mortgageLiabilities = data.liabilities?.liabilities?.mortgage || [];
  const liabilityAccounts = data.liabilities?.accounts || [];

  // Store liabilities data on matching connection accounts
  for (const acct of conn.accounts) {
    if (acct.type !== "credit") continue;
    const liabilityAccount = liabilityAccounts.find(a => a.account_id === acct.plaidAccountId);
    if (liabilityAccount?.balances) {
      acct.balance = normalizePlaidBalanceSnapshot(liabilityAccount.balances, acct.balance, { deriveLimit: true });
      void log.info("plaid",
        `  → liability account ${acct.name}: bal=${acct.balance?.current}, limit=${acct.balance?.limit}, avail=${acct.balance?.available}`
      );
    }
    const liability = creditLiabilities.find(l => l.account_id === acct.plaidAccountId);
    if (liability) {
      acct.liability = {
        // APR: Plaid returns an array of APR breakdowns (purchase, balance_transfer, cash_advance)
        aprs: (liability.aprs || []).map(a => ({
          type: a.apr_type, // "purchase_apr" | "balance_transfer_apr" | "cash_advance_apr"
          percentage: a.apr_percentage,
          balanceSubject: a.balance_subject_to_apr,
        })),
        purchaseApr: (liability.aprs || []).find(a => a.apr_type === "purchase_apr")?.apr_percentage ?? null,
        lastPaymentAmount: liability.last_payment_amount,
        lastPaymentDate: liability.last_payment_date,
        lastStatementBalance: liability.last_statement_balance,
        lastStatementDate: liability.last_statement_issue_date,
        minimumPayment: liability.minimum_payment_amount,
        nextPaymentDueDate: liability.next_payment_due_date,
      };
    }
  }

  // Loan accounts (student / auto / personal / business / mortgage).
  // Balance always comes from the /accounts half of the payload (Phase 1).
  // Phase 2: also map rich terms (APR / minimum / due date) for student & mortgage loans where
  // Plaid provides them. Personal/auto/business loans are usually in NEITHER liability array →
  // they stay balance-only. Every field is nullable; we never invent values.
  for (const acct of conn.accounts) {
    if (acct.type !== "loan") continue;
    const liabilityAccount = liabilityAccounts.find(a => a.account_id === acct.plaidAccountId);
    if (liabilityAccount?.balances) {
      acct.balance = normalizePlaidBalanceSnapshot(liabilityAccount.balances, acct.balance, { deriveLimit: false });
      void log.info("plaid",
        `  → loan account ${acct.name}: bal=${acct.balance?.current}`
      );
    }

    const studentLiability = studentLiabilities.find(l => l.account_id === acct.plaidAccountId);
    if (studentLiability) {
      acct.liability = {
        kind: "student",
        apr: studentLiability.interest_rate_percentage ?? null,
        minimumPayment: studentLiability.minimum_payment_amount ?? null,
        nextPaymentDueDate: studentLiability.next_payment_due_date ?? null,
        repaymentPlan: studentLiability.repayment_plan?.type ?? null,
        loanStatus: studentLiability.loan_status?.type ?? null,
        expectedPayoffDate: studentLiability.expected_payoff_date ?? null,
        outstandingInterest: studentLiability.outstanding_interest_amount ?? null,
      };
      void log.info("plaid",
        `  → student loan ${acct.name}: apr=${acct.liability.apr}, min=${acct.liability.minimumPayment}`
      );
      continue;
    }

    const mortgageLiability = mortgageLiabilities.find(l => l.account_id === acct.plaidAccountId);
    if (mortgageLiability) {
      acct.liability = {
        kind: "mortgage",
        apr: mortgageLiability.interest_rate?.percentage ?? null,
        interestRateType: mortgageLiability.interest_rate?.type ?? null,
        minimumPayment: mortgageLiability.next_monthly_payment ?? null,
        nextPaymentDueDate: mortgageLiability.next_payment_due_date ?? null,
        escrowBalance: mortgageLiability.escrow_balance ?? null,
        maturityDate: mortgageLiability.maturity_date ?? null,
        ytdPrincipalPaid: mortgageLiability.ytd_principal_paid ?? null,
      };
      void log.info("plaid",
        `  → mortgage ${acct.name}: apr=${acct.liability.apr}, payment=${acct.liability.minimumPayment}`
      );
    }
  }
  await reconcileConnectionCreditLimitCache(conn);

  const liabilityFreshness = data.sync_freshness?.[connectionId]?.liabilities || null;
  conn.lastLiabilitySync = liabilityFreshness || conn.lastLiabilitySync || data.last_synced_at || new Date().toISOString();
  conn._needsReconnect = false;
  clearConnectionPendingSync(conn);
  await saveConnections(conns);
  return conn;
}

/**
 * Fetch balances AND liabilities for a connection in parallel.
 * This is the preferred method — one call gets everything.
 */
export async function fetchBalancesAndLiabilities(connectionId, options = {}) {
  // Run sequentially to avoid concurrent read→modify→save race condition.
  // Both functions read connections, modify, and saveConnections();
  // running them in parallel causes the last writer to overwrite the other's changes.
  const balanceResult = await fetchBalances(connectionId, options);
  let pendingSync = Boolean(balanceResult?._pendingSync);
  try {
    const liabilityResult = await fetchLiabilities(connectionId, options);
    pendingSync = pendingSync || Boolean(liabilityResult?._pendingSync);
  } catch (e) {
    void log.warn("plaid", `liabilities skipped for ${connectionId}: ${e.message}`);
  }
  const conns = await getConnections();
  const fresh = conns.find(c => c.id === connectionId);
  if (pendingSync && fresh) {
    markConnectionPendingSync(fresh);
    await saveConnections(conns);
    return { ...fresh };
  }
  return fresh;
}

/**
 * Fetch balances + liabilities for ALL connections in parallel.
 */
export async function fetchAllBalancesAndLiabilities(options = {}) {
  const allowedConnectionIds = new Set(
    Array.from(options.connectionIds || []).map(id => String(id || "").trim()).filter(Boolean)
  );
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
  let conns = await getConnections();
  if (allowedConnectionIds.size > 0) {
    conns = conns.filter(conn => allowedConnectionIds.has(String(conn?.id || "").trim()));
  }

  // Deduplicate only true duplicate items. Separate same-bank logins can legitimately share
  // an institutionId, so same-institution rows must also share at least one account identity.
  const dedupedConnections = [];
  for (const conn of conns) {
    const existingIndex = dedupedConnections.findIndex(existing => {
      if (existing?.id && conn?.id && existing.id === conn.id) return true;
      if (!existing?.institutionId || !conn?.institutionId) return false;
      if (existing.institutionId !== conn.institutionId) return false;
      return connectionAccountsOverlap(existing.accounts || [], conn.accounts || []);
    });
    if (existingIndex < 0) {
      dedupedConnections.push(conn);
      continue;
    }

    const previous = dedupedConnections[existingIndex];
    dedupedConnections[existingIndex] = {
      ...previous,
      ...conn,
      institutionName: conn.institutionName || previous.institutionName,
      institutionId: conn.institutionId || previous.institutionId,
      institutionLogo: conn.institutionLogo || previous.institutionLogo || null,
      accounts: dedupeConnectionAccounts([...(previous.accounts || []), ...(conn.accounts || [])]),
      _needsReconnect: Boolean(previous._needsReconnect || conn._needsReconnect),
      _freeTierPaused: Boolean(previous._freeTierPaused || conn._freeTierPaused),
    };
  }
  if (dedupedConnections.length < conns.length) {
    const removed = conns.length - dedupedConnections.length;
    conns = dedupedConnections;
    await saveConnections(conns);
    void log.warn("plaid", `Deduped overlapping Plaid connections: removed ${removed} duplicate(s), ${conns.length} remaining`);
  }

  const results = [];
  for (let i = 0; i < conns.length; i++) {
    const conn = conns[i];
    onProgress?.({
      phase: "syncing",
      current: i + 1,
      completed: i,
      total: conns.length,
      institutionName: conn.institutionName || "Bank",
    });
    try {
      const result = await fetchBalancesAndLiabilities(conn.id, options);
      results.push(result);
      onProgress?.({
        phase: "syncing",
        current: i + 1,
        completed: i + 1,
        total: conns.length,
        institutionName: conn.institutionName || "Bank",
        result,
      });
    } catch (e) {
      void log.warn("plaid", `sync failed for ${conn.institutionName}: ${e.message}`);
      const result = { ...conn, _error: e.message };
      results.push(result);
      onProgress?.({
        phase: "syncing",
        current: i + 1,
        completed: i + 1,
        total: conns.length,
        institutionName: conn.institutionName || "Bank",
        result,
      });
    }
  }
  return results;
}

export async function fetchInvestmentHoldings(options = {}) {
  const body = {};
  const itemId = String(options.itemId || options.connectionId || "").trim();
  if (itemId) body.itemId = itemId;
  const rawConnectionIds = Array.isArray(options.connectionIds)
    ? options.connectionIds
    : Array.isArray(options.itemIds)
      ? options.itemIds
      : [];
  const connectionIds = rawConnectionIds
    .map(value => String(value || "").trim())
    .filter(Boolean);
  if (connectionIds.length > 0) body.connectionIds = Array.from(new Set(connectionIds));

  const res = await fetchPlaidBackend(`${API_BASE}/plaid/investments/holdings`, {
    method: "POST",
    body: JSON.stringify(body),
  }, {
    timeoutMs: SYNC_FORCE_TIMEOUT_MS,
    authBootstrapTimeoutMs: LINK_TOKEN_TIMEOUT_MS,
  });
  const payload = await res.clone().json().catch(() => null);
  if (!res.ok) {
    const error = new Error(
      payload?.message || payload?.error || `Investment holdings sync failed: HTTP ${res.status}`
    );
    error.status = res.status;
    error.payload = payload;
    throw error;
  }
  return payload || {};
}

function normalizePlaidSecurityMap(securities = []) {
  const byId = new Map();
  for (const security of Array.isArray(securities) ? securities : []) {
    const id = String(security?.security_id || "").trim();
    if (id) byId.set(id, security);
  }
  return byId;
}

function normalizePlaidInvestmentHolding(holding, security, fallbackTimestamp) {
  const accountId = String(holding?.account_id || "").trim();
  const securityId = String(holding?.security_id || "").trim();
  if (!accountId || !securityId) return null;

  const quantity = toFiniteMoney(holding?.quantity);
  const price = toFiniteMoney(holding?.institution_price ?? security?.close_price);
  const reportedValue = toFiniteMoney(holding?.institution_value);
  const computedValue = quantity != null && price != null ? quantity * price : null;
  const value = reportedValue ?? computedValue;

  return {
    id: `plaid-holding:${accountId}:${securityId}`,
    accountId,
    securityId,
    symbol: security?.ticker_symbol || security?.proxy_security_id || null,
    name: security?.name || security?.ticker_symbol || "Holding",
    type: security?.type || null,
    quantity,
    price,
    value,
    costBasis: toFiniteMoney(holding?.cost_basis),
    isoCurrencyCode: holding?.iso_currency_code || security?.iso_currency_code || null,
    unofficialCurrencyCode: holding?.unofficial_currency_code || security?.unofficial_currency_code || null,
    lastSyncedAt: fallbackTimestamp || null,
  };
}

export function mergeInvestmentHoldingsIntoPlaidInvestments(plaidInvestments = [], holdingsResult = {}) {
  const holdingsByAccount = new Map();
  const syncByAccount = new Map();
  const syncedItems = new Map();
  const unavailableItems = new Map();
  const itemPayloads = holdingsResult?.holdingsByItem || {};

  for (const itemPayload of Object.values(itemPayloads)) {
    if (!itemPayload || typeof itemPayload !== "object") continue;
    const itemId = String(itemPayload.item_id || itemPayload.itemId || itemPayload.item?.item_id || "").trim();
    const securitiesById = normalizePlaidSecurityMap(itemPayload.securities);
    const syncedAt = itemPayload.last_synced_at || itemPayload.lastSyncedAt || holdingsResult.last_synced_at || null;
    if (itemId) {
      syncedItems.set(itemId, {
        syncedAt,
        accountIds: new Set((Array.isArray(itemPayload.accounts) ? itemPayload.accounts : [])
          .map(account => String(account?.account_id || "").trim())
          .filter(Boolean)),
      });
    }
    for (const holding of Array.isArray(itemPayload.holdings) ? itemPayload.holdings : []) {
      const securityId = String(holding?.security_id || "").trim();
      const normalized = normalizePlaidInvestmentHolding(holding, securitiesById.get(securityId), syncedAt);
      if (!normalized) continue;
      const existing = holdingsByAccount.get(normalized.accountId) || [];
      existing.push(normalized);
      holdingsByAccount.set(normalized.accountId, existing);
      if (syncedAt) syncByAccount.set(normalized.accountId, syncedAt);
    }
  }

  for (const item of Array.isArray(holdingsResult?.unavailableItems) ? holdingsResult.unavailableItems : []) {
    const itemId = String(item?.itemId || item?.item_id || "").trim();
    if (!itemId) continue;
    unavailableItems.set(itemId, String(item?.message || item?.reason || "Reconnect this institution to enable investment positions."));
  }

  return (Array.isArray(plaidInvestments) ? plaidInvestments : []).map(investment => {
    const accountId = String(investment?._plaidAccountId || "").trim();
    const connectionId = String(investment?._plaidConnectionId || "").trim();
    if (!accountId) return investment;
    if (!holdingsByAccount.has(accountId)) {
      if (connectionId && unavailableItems.has(connectionId)) {
        return {
          ...investment,
          _plaidHoldingsStatus: "unavailable",
          _plaidHoldingsUnavailableReason: unavailableItems.get(connectionId),
        };
      }
      const syncedItem = connectionId ? syncedItems.get(connectionId) : null;
      if (syncedItem && (!syncedItem.accountIds.size || syncedItem.accountIds.has(accountId))) {
        return {
          ...investment,
          holdings: [],
          _plaidHoldingsStatus: "empty",
          _plaidHoldingsLastSync: syncedItem.syncedAt || investment?._plaidHoldingsLastSync || null,
          _plaidHoldingsUnavailableReason: null,
        };
      }
      return investment;
    }
    const holdings = [...holdingsByAccount.get(accountId)].sort((left, right) => {
      const leftValue = Number(left?.value || 0);
      const rightValue = Number(right?.value || 0);
      return rightValue - leftValue;
    });
    return {
      ...investment,
      holdings,
      _plaidHoldingsStatus: "synced",
      _plaidHoldingsLastSync: syncByAccount.get(accountId) || investment?._plaidHoldingsLastSync || null,
      _plaidHoldingsUnavailableReason: null,
    };
  });
}

// ─── Transaction Fetching ─────────────────────────────────────

export const TRANSACTIONS_STORAGE_KEY = "plaid-transactions";
const PLAID_AI_CATEGORIZATION_COOLDOWN_KEY = "plaid-ai-categorization-cooldown-until";
const PLAID_AI_CATEGORIZATION_FAILURE_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const PLAID_AI_CATEGORIZATION_MAX_BATCH = 40;
const TRANSACTION_HISTORY_RETENTION_DAYS = 395;

function normalizeTransactionDateKey(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().slice(0, 10);
}

function getRetentionCutoffDateKey(days = TRANSACTION_HISTORY_RETENTION_DAYS) {
  const date = new Date();
  date.setDate(date.getDate() - Math.max(1, Number(days) || TRANSACTION_HISTORY_RETENTION_DAYS));
  return date.toISOString().slice(0, 10);
}

export function mergeStoredTransactionHistory(previousData = [], nextData = [], options = {}) {
  const retentionDays = Number.isFinite(options.retentionDays)
    ? Math.max(1, Number(options.retentionDays))
    : TRANSACTION_HISTORY_RETENTION_DAYS;
  const cutoffDate = getRetentionCutoffDateKey(retentionDays);
  const map = new Map();

  for (const transaction of Array.isArray(previousData) ? previousData : []) {
    if (!transaction?.id) continue;
    map.set(String(transaction.id), transaction);
  }

  for (const transaction of Array.isArray(nextData) ? nextData : []) {
    if (!transaction?.id) continue;
    const id = String(transaction.id);
    map.set(id, { ...(map.get(id) || {}), ...transaction });
  }

  return [...map.values()]
    .filter(transaction => {
      const dateKey = normalizeTransactionDateKey(transaction?.date);
      return !dateKey || dateKey >= cutoffDate;
    })
    .sort((left, right) => normalizeTransactionDateKey(right?.date).localeCompare(normalizeTransactionDateKey(left?.date)));
}

/**
 * Format a Date as YYYY-MM-DD for Plaid API.
 */
/**
 * Fetch transactions for a single connection from Plaid.
 * @param {string} connectionId
 * @param {number} [_days=30] - Reserved for future per-call transaction windows
 * @returns {Array} Normalized transaction array
 */
export function mapTransactionsFromSyncStatus(connection, data) {
  const conn = connection;
  if (!conn) return [];
  if (!data.hasData) return [];

  const raw = filterTransactionsForConnection(data.transactions?.transactions || [], conn);

  // Normalize Plaid transaction format → app format
  return raw.map(t => {
    const linkedAccount = conn.accounts.find(a => a.plaidAccountId === t.account_id) || {};
    // Plaid v2 returns FOOD_AND_DRINK (upper snake_case) → "food and drink"
    const rawCat = t.personal_finance_category?.primary || t.category?.[0] || "";
    const rawSub = t.personal_finance_category?.detailed || t.category?.[1] || "";
    const merchantName = t.merchant_name || null;
    const merchantMcc = t.merchant_category_code || t.mcc || null;
    const merchantId = t.merchant_entity_id || t.counterparties?.[0]?.entity_id || null;
    const merchantWebsite = t.website || t.counterparties?.[0]?.website || null;
    const merchantIdentity = inferMerchantIdentity({
      merchantId,
      merchantName,
      description: t.name || merchantName || "Unknown",
      category: rawCat.replace(/_/g, " ").toLowerCase().trim(),
      subcategory: rawSub.replace(/_/g, " ").toLowerCase().trim(),
      mcc: merchantMcc,
      website: merchantWebsite,
    });
    return {
      id: t.transaction_id,
      date: t.date,
      amount: Math.abs(t.amount), // Plaid: positive = debit, negative = credit
      isCredit: t.amount < 0, // Refunds, deposits
      description: merchantName || t.name || "Unknown",
      name: t.name || merchantName || "Unknown",
      merchantName,
      merchantId,
      merchantMcc: merchantIdentity.merchantMcc,
      merchantKey: merchantIdentity.merchantKey,
      merchantBrand: merchantIdentity.merchantBrand,
      merchantConfidence: merchantIdentity.confidence,
      merchantWebsite,
      category: rawCat.replace(/_/g, " ").toLowerCase().trim(),
      subcategory: rawSub.replace(/_/g, " ").toLowerCase().trim(),
      institution: conn.institutionName,
      accountId: t.account_id,
      accountName: linkedAccount.name || "",
      accountType: linkedAccount.subtype || "",
      linkedCardId: linkedAccount.linkedCardId || null,
      linkedBankAccountId: linkedAccount.linkedBankAccountId || null,
      pending: t.pending || false,
    };
  });
}

export async function fetchTransactions(connectionId, _days = 30, options = {}) {
  const conns = await getConnections();
  const conn = conns.find(c => c.id === connectionId);
  if (!conn) throw new Error(`Connection ${connectionId} not found`);

  try {
    const data = options.cachedStatusData || await fetchCachedSyncStatus();
    return mapTransactionsFromSyncStatus(conn, data);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void log.warn("plaid", `fetchTransactions FAILED for ${conn.institutionName}: ${message}`);
    throw error instanceof Error ? error : new Error(message);
  }
}

export function filterTransactionsForConnection(transactions = [], connection = null) {
  if (!Array.isArray(transactions) || transactions.length === 0) return [];
  const accountIds = new Set(
    (connection?.accounts || [])
      .map(account => account?.plaidAccountId)
      .filter(Boolean)
  );
  if (accountIds.size === 0) return transactions.filter(Boolean);
  return transactions.filter(transaction => accountIds.has(transaction?.account_id));
}

/**
 * Fetch transactions for ALL connections and store locally.
 * Includes On-Device AI Categorization Engine pipeline.
 * @param {number} [days=30] - How many days back
 * @param {{ maxTransactions?: number, categorizeWithAi?: boolean }} [options]
 * @returns {{ transactions: Array, fetchedAt: string }}
 */
export async function fetchAllTransactions(days = 30, options = {}) {
  const maxTransactions = Number.isFinite(options.maxTransactions) ? Math.max(0, Number(options.maxTransactions)) : Infinity;
  const categorizeWithAi = options.categorizeWithAi !== false;
  const allowedConnectionIds = new Set(
    Array.from(options.connectionIds || []).map(id => String(id || "").trim()).filter(Boolean)
  );
  const conns = (await getConnections()).filter(conn =>
    allowedConnectionIds.size === 0 || allowedConnectionIds.has(String(conn?.id || "").trim())
  );
  let all = [];
  const cachedStatusData = await fetchCachedSyncStatus();

  for (const conn of conns) {
    try {
      const txns = await fetchTransactions(conn.id, days, { cachedStatusData });
      all = all.concat(txns);
      void log.info("plaid", `Fetched ${txns.length} transactions from ${conn.institutionName}`);
    } catch (e) {
      void log.warn("plaid", `Transaction fetch skipped for ${conn.institutionName}: ${e.message}`);
    }
  }

  // Sort newest first, deduplicate by transaction ID
  const seen = new Set();
  all = all
    .filter(t => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  if (Number.isFinite(maxTransactions)) {
    all = all.slice(0, maxTransactions);
  }

  // --- AI CATEGORIZATION PIPELINE ---
  
  // 1. First pass: On-Device fast mapping via merchantMap.js baseline/user history
  const localMapResult = await categorizeBatch(all.map(t => ({ description: t.description })));
  
  const uncategorizedItems = new Map(); // desc -> list of transaction objects
  
  for (let t of all) {
    const desc = t.description;
    const localMatch = localMapResult.get(desc);
    if (localMatch) {
      t.category = localMatch.category; // overwrite raw Plaid category
    } else {
      // It's unknown. Collect it for the AI fallback.
      if (!uncategorizedItems.has(desc)) {
        uncategorizedItems.set(desc, []);
      }
      uncategorizedItems.get(desc).push(t);
    }
  }

  // 2. Second pass: AI Fallback for unknowns
  const uniqueUnknowns = Array.from(uncategorizedItems.keys());
  if (categorizeWithAi && uniqueUnknowns.length > 0) {
    const storage = typeof localStorage !== "undefined" ? localStorage : null;
    const cooldownUntil = Number(storage?.getItem(PLAID_AI_CATEGORIZATION_COOLDOWN_KEY) || 0);
    if (cooldownUntil > Date.now()) {
      void log.warn("plaid", "AI categorization cooldown active; skipping retry for uncategorized merchants.");
    } else {
      const batchedUnknowns = uniqueUnknowns.slice(0, PLAID_AI_CATEGORIZATION_MAX_BATCH);
      void log.warn("plaid", `Sending ${batchedUnknowns.length} unknown merchants to AI Categorization Engine...`);
      const aiCategoryMap = await batchCategorizeTransactions(batchedUnknowns);
      if (!aiCategoryMap || Object.keys(aiCategoryMap).length === 0) {
        storage?.setItem(
          PLAID_AI_CATEGORIZATION_COOLDOWN_KEY,
          String(Date.now() + PLAID_AI_CATEGORIZATION_FAILURE_COOLDOWN_MS)
        );
      } else {
        storage?.removeItem(PLAID_AI_CATEGORIZATION_COOLDOWN_KEY);
      }

      // 3. Apply AI results and learn them so we never hit the AI again for these
      for (const [desc, category] of Object.entries(aiCategoryMap)) {
        if (!category) continue;

        // Update the transaction objects in memory
        const txnsToUpdate = uncategorizedItems.get(desc) || [];
        for (const t of txnsToUpdate) {
          t.category = category;
        }

        // Learn it locally (saves to IndexedDB)
        await learn(desc, category);
      }
    }
  }
  
  // ----------------------------------

  const stored = { data: all, fetchedAt: new Date().toISOString() };
  const previousStored = await db.get(TRANSACTIONS_STORAGE_KEY);
  const previousData = Array.isArray(previousStored?.data) ? previousStored.data : [];
  const mergedData = mergeStoredTransactionHistory(previousData, stored.data);
  const shouldPreserveNonEmptyCache =
    stored.data.length === 0 &&
    previousData.length > 0 &&
    conns.length > 0 &&
    options.preserveNonEmptyCache !== false;
  const nextStored = shouldPreserveNonEmptyCache
    ? {
        ...previousStored,
        data: previousData,
        fetchedAt: previousStored?.fetchedAt || stored.fetchedAt,
        lastEmptyFetchAt: stored.fetchedAt,
      }
    : {
        ...previousStored,
        data: mergedData,
        fetchedAt: stored.fetchedAt,
        lastFetchedCount: stored.data.length,
        historyRetainedDays: TRANSACTION_HISTORY_RETENTION_DAYS,
      };
  if (shouldPreserveNonEmptyCache) {
    void log.warn("plaid", "Preserved non-empty Plaid transaction cache after an empty sync result.");
  }
  await db.set(TRANSACTIONS_STORAGE_KEY, nextStored);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("catalyst-stored-transactions-updated", { detail: { fetchedAt: nextStored.fetchedAt } }));
  }
  return nextStored;
}

/**
 * Get locally stored transactions (no network call).
 * @returns {{ data: Array, fetchedAt: string } | null}
 */
export async function getStoredTransactions() {
  return await db.get(TRANSACTIONS_STORAGE_KEY);
}

// ─── Auto-Matching Engine ─────────────────────────────────────

/**
 * INSTITUTION NAME NORMALIZATION
 * Maps Plaid's institution names to the app's INSTITUTIONS list.
 */
const INSTITUTION_ALIASES = {
  "american express": "American Express",
  "american express card": "American Express",
  amex: "American Express",
  "bank of america": "Bank of America",
  barclays: "Barclays",
  "barclays bank": "Barclays",
  "barclays - cards": "Barclays",
  "barclays card": "Barclays",
  "barclays cards": "Barclays",
  "barclays us": "Barclays",
  "barclays bank delaware": "Barclays",
  "capital one": "Capital One",
  "capital one 360": "Capital One",
  "capital one checking": "Capital One",
  "capital one savings": "Capital One",
  "360 checking": "Capital One",
  "360 savings": "Capital One",
  "360 performance savings": "Capital One",
  chase: "Chase",
  "jpmorgan chase": "Chase",
  "chase bank": "Chase",
  citibank: "Citi",
  citi: "Citi",
  "citi cards": "Citi",
  "citibank online": "Citi",
  "citibank na": "Citi",
  "citicards": "Citi",
  "citi retail services": "Citi",
  discover: "Discover",
  "discover bank": "Discover",
  "discover financial": "Discover",
  fnbo: "FNBO",
  "first national bank of omaha": "FNBO",
  "goldman sachs": "Goldman Sachs",
  "marcus by goldman sachs": "Goldman Sachs",
  "goldman sachs bank usa": "Goldman Sachs",
  hsbc: "HSBC",
  "hsbc bank": "HSBC",
  "navy federal": "Navy Federal",
  "navy federal credit union": "Navy Federal",
  penfed: "PenFed",
  "pentagon federal credit union": "PenFed",
  "penfed credit union": "PenFed",
  synchrony: "Synchrony",
  "synchrony bank": "Synchrony",
  "synchrony financial": "Synchrony",
  "td bank": "TD Bank",
  "td bank na": "TD Bank",
  "us bank": "US Bank",
  "u.s. bank": "US Bank",
  "us bank na": "US Bank",
  usaa: "USAA",
  "usaa savings bank": "USAA",
  "usaa federal savings bank": "USAA",
  "wells fargo": "Wells Fargo",
  "wells fargo bank": "Wells Fargo",
  ally: "Ally",
  "ally bank": "Ally",
  "ally financial": "Ally",
};

function normalizeInstitution(plaidName) {
  if (!plaidName) return null;
  const lower = plaidName.toLowerCase().trim();

  // Exact match
  if (INSTITUTION_ALIASES[lower]) return INSTITUTION_ALIASES[lower];

  // Fuzzy fallback: strip common Plaid suffixes and try again
  const stripped = lower
    .replace(/\s*-\s*(cards?|online|banking|credit|na|bank)$/i, "")
    .replace(/\s+(credit union|bank|na|financial|card services?|savings bank|online)$/i, "")
    .trim();
  if (stripped !== lower && INSTITUTION_ALIASES[stripped]) return INSTITUTION_ALIASES[stripped];

  // Last resort: check if any alias key is a prefix of the Plaid name
  for (const [alias, canonical] of Object.entries(INSTITUTION_ALIASES)) {
    if (lower.startsWith(alias + " ") || lower.startsWith(alias + "-")) return canonical;
  }

  return plaidName;
}

function normText(v) {
  return String(v || "")
    .toLowerCase()
    .trim();
}

function normDigits(v) {
  return String(v || "").replace(/\D/g, "");
}

function extractLast4(card) {
  if (!card) return null;
  const direct = [card.last4, card.mask].map(normDigits).find(v => v.length >= 4);
  if (direct) return direct.slice(-4);

  const notesMatch = String(card.notes || "").match(/···\s?(\d{4})/);
  if (notesMatch) return notesMatch[1];
  return null;
}

function sameInstitution(a, b) {
  // Normalize both sides through the alias table so
  // "Amex" matches "American Express", "Chase Bank" matches "Chase", etc.
  const normA = normalizeInstitution(a) || a;
  const normB = normalizeInstitution(b) || b;
  return normText(normA) === normText(normB);
}

function sameConnection(record, connectionId) {
  return Boolean(
    record?._plaidConnectionId &&
      connectionId &&
      String(record._plaidConnectionId).trim() === String(connectionId).trim()
  );
}

function normalizedAccountName(account) {
  return normText(account?.officialName || account?.name);
}

function normalizePlaidDepositoryAccountType(account) {
  const subtype = normText(account?.subtype);
  const name = normText(account?.officialName || account?.name);
  if (
    subtype.includes("saving") ||
    subtype.includes("money market") ||
    subtype === "cd" ||
    subtype.includes("certificate") ||
    subtype === "hsa" ||
    name.includes("saving") ||
    name.includes("vault") ||
    name.includes("money market") ||
    name.includes("certificate")
  ) {
    return "savings";
  }
  return "checking";
}

function displayAccountTypeLabel(accountType) {
  return accountType === "savings" ? "Savings" : "Checking";
}

function buildPlaidCashAccountName(account, accountType) {
  const rawName = String(account?.officialName || account?.name || "").trim();
  if (rawName) return rawName;
  const last4 = normDigits(account?.mask).slice(-4);
  return `${displayAccountTypeLabel(accountType)} account${last4 ? ` ···${last4}` : ""}`;
}

function isGenericPlaidCardName(name) {
  const lower = normText(name).replace(/[^a-z0-9]+/g, " ").trim();
  if (!lower) return true;
  if ([
    "card",
    "credit",
    "credit card",
    "visa",
    "visa card",
    "mastercard",
    "master card",
    "mastercard credit card",
    "platinum",
    "platinum card",
    "rewards",
    "rewards card",
  ].includes(lower)) return true;
  // Plaid (notably Chase) often returns placeholder names like "CARD XXXX",
  // "CARD 1234", or "VISA ····5678". After the alnum normalization above these
  // collapse to e.g. "card xxxx" / "card 1234", which the exact list misses.
  // Treat any generic descriptor followed only by a mask token as generic so the
  // import uses the cleaner issuer fallback instead of persisting the placeholder.
  return /^(?:card|credit|credit card|visa|visa card|mastercard|master card|amex|american express|discover|platinum|platinum card|rewards|rewards card)(?:\s+[x0-9]+)$/.test(lower);
}

function buildPlaidCardFallbackName(institution, account) {
  const last4 = normDigits(account?.mask).slice(-4);
  const issuer = String(institution || "Imported").trim();
  return `${issuer} credit card${last4 ? ` ···${last4}` : ""}`;
}

/**
 * Map a Plaid loan account subtype to a short debt-type label for display.
 * (decisionRules classifies by NAME, not this field — this is display-only.)
 */
function plaidLoanDebtType(account) {
  const subtype = normText(account?.subtype);
  if (subtype.includes("student")) return "student-loan";
  if (subtype.includes("mortgage") || subtype.includes("home equity") || subtype === "heloc") return "mortgage";
  if (subtype.includes("auto")) return "auto-loan";
  if (subtype.includes("personal")) return "personal-loan";
  if (subtype.includes("business") || subtype.includes("commercial")) return "business-loan";
  if (subtype.includes("line of credit") || subtype === "loc") return "line-of-credit";
  return "loan";
}

/**
 * Build an audit-legible loan name. decisionRules.classifyDebtKind matches the NAME string
 * for "student loan" / "auto" / "mortgage" / "personal loan" — so we fold the loan kind into
 * the name (not just the type field) to keep student-loan guardrails firing.
 */
function buildPlaidLoanName(institution, account) {
  const rawName = String(account?.officialName || account?.name || "").trim();
  const subtype = normText(account?.subtype);
  const kindLabel =
    subtype.includes("student") ? "Student Loan"
    : (subtype.includes("mortgage")) ? "Mortgage"
    : (subtype.includes("home equity") || subtype === "heloc") ? "Home Equity Loan"
    : subtype.includes("auto") ? "Auto Loan"
    : subtype.includes("personal") ? "Personal Loan"
    : (subtype.includes("business") || subtype.includes("commercial")) ? "Business Loan"
    : subtype.includes("line of credit") ? "Personal Line of Credit"
    : "Loan";
  // Prefer Plaid's own name when it already reads like a loan; otherwise synthesize one
  // that the audit can classify (institution + kind).
  if (rawName) {
    const lowerName = normText(rawName);
    const alreadyKindLabeled = /(loan|mortgage|heloc|line of credit)/.test(lowerName);
    if (alreadyKindLabeled) return rawName;
    return `${rawName} ${kindLabel}`.trim();
  }
  const issuer = String(institution || "Imported").trim();
  const last4 = normDigits(account?.mask).slice(-4);
  return `${issuer} ${kindLabel}${last4 ? ` ···${last4}` : ""}`.trim();
}

/** Find an already-Plaid-linked debt for this account (link repair on re-sync). */
function findDebtMatchForPlaidAccount(nonCardDebts = [], acct, connectionId) {
  const matchByPlaidId = nonCardDebts.find(d => d?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;
  // Fall back to a same-connection record that lost its account id (rare).
  return findUnique(
    nonCardDebts.filter(d => sameConnection(d, connectionId) && !d?._plaidAccountId)
  );
}

/** Repair a linked debt's balance/link metadata in place. Returns true if anything changed. */
function repairDebtPlaidLink(debt, acct, connection, plaidBalance) {
  let changed = false;
  if (debt._plaidAccountId !== acct.plaidAccountId) { debt._plaidAccountId = acct.plaidAccountId; changed = true; }
  if (debt._plaidConnectionId !== connection.id) { debt._plaidConnectionId = connection.id; changed = true; }
  const nextBalance = plaidBalance?.current;
  if (nextBalance != null && debt._plaidBalance !== nextBalance) {
    debt._plaidBalance = nextBalance;
    debt.balance = nextBalance;
    changed = true;
  }
  return changed;
}

/**
 * Likely-duplicate manual debts for an incoming Plaid loan: same institution OR closely
 * matching name, and a balance within 2% (or $50). Surfaced as a duplicate candidate so the
 * user merges rather than double-counting. Mirrors findLikelyBankDuplicates' intent.
 */
function findLikelyDebtDuplicates(manualDebts = [], { institution, name, balance } = {}) {
  const targetName = normText(name);
  const targetBalance = Number(balance);
  const hasBalance = Number.isFinite(targetBalance) && targetBalance > 0;
  return manualDebts
    .map((debt) => {
      const debtBalance = Number(debt?.balance);
      const balanceClose =
        hasBalance && Number.isFinite(debtBalance) && debtBalance > 0
          ? Math.abs(debtBalance - targetBalance) <= Math.max(50, targetBalance * 0.02)
          : false;
      const debtName = normText(debt?.name);
      const nameOverlap =
        targetName && debtName &&
        (debtName.includes(targetName) || targetName.includes(debtName) ||
          (institution && debtName.includes(normText(institution))));
      return balanceClose && nameOverlap ? { debt } : null;
    })
    .filter(Boolean);
}

function findUnique(items) {
  return Array.isArray(items) && items.length === 1 ? items[0] : null;
}

function isCancelledCardRecord(card) {
  return Boolean(card?.isCancelled || card?.cancelledAt || String(card?.status || "").toLowerCase() === "cancelled");
}

function findCancelledCardMatchForPlaidAccount(cards = [], acct, normalizedInst, connectionId) {
  const cancelledCards = cards.filter(isCancelledCardRecord);
  const matchByPlaidId = cancelledCards.find(c => c?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;

  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  if (!acctLast4) return null;

  const candidates = cancelledCards.filter(c => sameInstitution(c?.institution, normalizedInst) && extractLast4(c) === acctLast4);
  return findUnique(candidates.filter(c => sameConnection(c, connectionId))) || findUnique(candidates);
}

function findCardMatchForPlaidAccount(cards = [], acct, normalizedInst, connectionId) {
  const activeCards = cards.filter(card => !isCancelledCardRecord(card));
  const matchByPlaidId = activeCards.find(c => c?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;

  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  if (!acctLast4) return null;

  const candidates = activeCards.filter(c => sameInstitution(c?.institution, normalizedInst) && extractLast4(c) === acctLast4);
  const sameConnectionMatch = findUnique(candidates.filter(c => sameConnection(c, connectionId)));
  if (sameConnectionMatch) return sameConnectionMatch;

  // Manual cards have no Plaid id yet. These are safe to attach by issuer + last4.
  return findUnique(candidates.filter(c => !c?._plaidAccountId));
}

function findBankMatchForPlaidAccount(bankAccounts = [], acct, normalizedInst, connectionId) {
  const matchByPlaidId = bankAccounts.find(b => b?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;

  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  const acctType = normalizePlaidDepositoryAccountType(acct);
  const acctName = normalizedAccountName(acct);
  const candidates = bankAccounts.filter(account => {
    if (!sameInstitution(account?.bank, normalizedInst)) return false;
    const effectiveAccountType = account?._plaidAccountTypeOverride || account?.accountType;
    if (effectiveAccountType && effectiveAccountType !== acctType && !account?._plaidAccountTypeOverride) return false;
    const accountLast4 = extractLast4(account);
    if (acctLast4 && accountLast4) return accountLast4 === acctLast4;
    return acctName && normText(account?.name) === acctName;
  });

  const sameConnectionMatch = findUnique(candidates.filter(account => sameConnection(account, connectionId)));
  if (sameConnectionMatch) return sameConnectionMatch;
  return findUnique(candidates.filter(account => !account?._plaidAccountId));
}

function repairCardPlaidLink(card, acct, connection, plaidBalance) {
  if (!card) return false;
  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  const before = JSON.stringify([
    card._plaidAccountId,
    card._plaidConnectionId,
    card.mask,
    card.last4,
    card._plaidBalance,
    card._plaidAvailable,
    card._plaidLimit,
    card._plaidManualFallback,
  ]);

  card._plaidAccountId = acct.plaidAccountId;
  card._plaidConnectionId = connection.id;
  card._plaidManualFallback = false;
  if (!card.mask && acct.mask) card.mask = acct.mask;
  if (!card.last4 && acctLast4) card.last4 = acctLast4;
  if (plaidBalance.current !== null && plaidBalance.current !== undefined) card._plaidBalance = plaidBalance.current;
  if (plaidBalance.available !== null && plaidBalance.available !== undefined) card._plaidAvailable = plaidBalance.available;
  if (plaidBalance.limit !== null && plaidBalance.limit !== undefined) card._plaidLimit = plaidBalance.limit;

  return before !== JSON.stringify([
    card._plaidAccountId,
    card._plaidConnectionId,
    card.mask,
    card.last4,
    card._plaidBalance,
    card._plaidAvailable,
    card._plaidLimit,
    card._plaidManualFallback,
  ]);
}

function repairBankPlaidLink(account, acct, connection) {
  if (!account) return false;
  const before = JSON.stringify([
    account._plaidAccountId,
    account._plaidConnectionId,
    account._plaidBalance,
    account._plaidAvailable,
    account._plaidManualFallback,
  ]);

  account._plaidAccountId = acct.plaidAccountId;
  account._plaidConnectionId = connection.id;
  account._plaidManualFallback = false;
  if (acct.balance?.current !== null && acct.balance?.current !== undefined) account._plaidBalance = acct.balance.current;
  if (acct.balance?.available !== null && acct.balance?.available !== undefined) account._plaidAvailable = acct.balance.available;

  return before !== JSON.stringify([
    account._plaidAccountId,
    account._plaidConnectionId,
    account._plaidBalance,
    account._plaidAvailable,
    account._plaidManualFallback,
  ]);
}

function cardDedupeKey(card) {
  const inst = normText(normalizeInstitution(card?.institution) || card?.institution);
  const name = normText(card?.name || card?.nickname);
  const last4 = extractLast4(card);
  if (!inst || !name) return null;
  if (last4) return `card|${inst}|${name}|${last4}`;
  if (card?._plaidConnectionId) return `card|${inst}|${name}|conn:${String(card._plaidConnectionId)}`;
  return null;
}

function bankDedupeKey(account) {
  const bank = normText(normalizeInstitution(account?.bank) || account?.bank);
  const name = normText(account?.name);
  const type = normText(account?.accountType);
  const last4 = extractLast4(account);
  if (!bank || !name) return null;
  if (last4) return `bank|${bank}|${type}|${name}|${last4}`;
  if (account?._plaidConnectionId) return `bank|${bank}|${type}|${name}|conn:${String(account._plaidConnectionId)}`;
  return null;
}

function countFilledFields(record, fields) {
  return fields.reduce((score, field) => {
    const value = record?.[field];
    return score + (value !== null && value !== undefined && value !== "" ? 1 : 0);
  }, 0);
}

function pickBestCardRecord(group) {
  return group
    .map((card, index) => ({
      card,
      index,
      score:
        countFilledFields(card, [
          "annualFee",
          "annualFeeDue",
          "apr",
          "statementCloseDay",
          "paymentDueDay",
          "minPayment",
          "limit",
        ]) +
        (String(card?.notes || "").startsWith("Auto-imported from Plaid") ? 0 : 1) +
        (String(card?.id || "").startsWith("plaid_") ? 0 : 1),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.card;
}

function pickBestBankRecord(group) {
  return group
    .map((account, index) => ({
      account,
      index,
      score:
        countFilledFields(account, ["apy", "notes", "_plaidBalance", "_plaidAvailable"]) +
        (String(account?.id || "").startsWith("plaid_") ? 0 : 1),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.account;
}

function mergePlaidMetadata(keeper, duplicate, plaidFields) {
  const merged = { ...duplicate, ...keeper };
  for (const field of plaidFields) {
    if (duplicate?.[field] !== null && duplicate?.[field] !== undefined && duplicate?.[field] !== "") {
      merged[field] = duplicate[field];
    }
  }
  for (const [field, value] of Object.entries(duplicate || {})) {
    if (merged[field] === null || merged[field] === undefined || merged[field] === "") {
      merged[field] = value;
    }
  }
  if (keeper?._plaidManualFallback === false || duplicate?._plaidManualFallback === false) {
    merged._plaidManualFallback = false;
  }
  return merged;
}

export function dedupePlaidPortfolioRecords(cards = [], bankAccounts = []) {
  const cardGroups = new Map();
  for (const card of cards) {
    const key = cardDedupeKey(card);
    if (!key) continue;
    if (!cardGroups.has(key)) cardGroups.set(key, []);
    cardGroups.get(key).push(card);
  }

  const removedCardIds = new Set();
  const cardReplacements = new Map();
  for (const group of cardGroups.values()) {
    if (group.length < 2) continue;
    const keeper = pickBestCardRecord(group);
    if (!keeper) continue;
    let merged = { ...keeper };
    for (const duplicate of group) {
      if (duplicate === keeper) continue;
      merged = mergePlaidMetadata(merged, duplicate, [
        "_plaidAccountId",
        "_plaidConnectionId",
        "_plaidBalance",
        "_plaidAvailable",
      "_plaidLimit",
      "_plaidManualFallback",
      "_plaidReviewRequired",
      "_plaidReviewReason",
      "mask",
      "last4",
      ]);
      removedCardIds.add(duplicate.id);
    }
    cardReplacements.set(keeper.id, merged);
  }

  const bankGroups = new Map();
  for (const account of bankAccounts) {
    const key = bankDedupeKey(account);
    if (!key) continue;
    if (!bankGroups.has(key)) bankGroups.set(key, []);
    bankGroups.get(key).push(account);
  }

  const removedBankIds = new Set();
  const bankReplacements = new Map();
  for (const group of bankGroups.values()) {
    if (group.length < 2) continue;
    const keeper = pickBestBankRecord(group);
    if (!keeper) continue;
    let merged = { ...keeper };
    for (const duplicate of group) {
      if (duplicate === keeper) continue;
      merged = mergePlaidMetadata(merged, duplicate, [
        "_plaidAccountId",
        "_plaidConnectionId",
        "_plaidBalance",
        "_plaidAvailable",
        "_plaidManualFallback",
      ]);
      removedBankIds.add(duplicate.id);
    }
    bankReplacements.set(keeper.id, merged);
  }

  return {
    cards: cards
      .filter(card => !removedCardIds.has(card?.id))
      .map(card => cardReplacements.get(card?.id) || card),
    bankAccounts: bankAccounts
      .filter(account => !removedBankIds.has(account?.id))
      .map(account => bankReplacements.get(account?.id) || account),
    changed: removedCardIds.size > 0 || removedBankIds.size > 0,
    removedCardCount: removedCardIds.size,
    removedBankAccountCount: removedBankIds.size,
  };
}

/**
 * Auto-match Plaid accounts to existing cards and bank accounts.
 *
 * Matching strategy (in priority order):
 *   1. Exact mask (last 4) + institution match → high confidence
 *   2. Institution + account name substring match → medium confidence
 *   3. Unmatched accounts are flagged for manual linking
 *
 * @param {Object} connection - Plaid connection with accounts
 * @param {Array} cards - Current card-portfolio array
 * @param {Array} bankAccounts - Current bank-accounts array
 * @returns {Object} { matched, unmatched, newCards, newBankAccounts }
 */
export function fuzzyMatchCardName(plaidName, catalogNames) {
  if (!plaidName || !catalogNames || !catalogNames.length) return plaidName;

  // exact match
  const exact = catalogNames.find(c => c.toLowerCase() === plaidName.toLowerCase());
  if (exact) return exact;

  // Tokenize based on alphanumeric chars
  const getTokens = str =>
    str
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter(Boolean);
  const plaidTokens = getTokens(plaidName);

  let bestMatch = null;
  let bestScore = 0;

  for (const catName of catalogNames) {
    const catTokens = getTokens(catName);
    let matchCount = 0;

    for (const pt of plaidTokens) {
      if (catTokens.includes(pt)) {
        matchCount++;
      }
    }

    // Bonus for subset matching (if plaid tokens are fully contained)
    if (matchCount === plaidTokens.length && matchCount > bestScore) {
      bestScore = matchCount + 10;
      bestMatch = catName;
    } else if (matchCount > bestScore && matchCount >= plaidTokens.length / 2) {
      bestScore = matchCount;
      bestMatch = catName;
    }
  }

  return bestMatch || plaidName;
}

export function autoMatchAccounts(
  connection,
  cards = [],
  bankAccounts = [],
  cardCatalog = null,
  plaidInvestments = [],
  options = {}
) {
  const allowLikelyDuplicates = options?.allowLikelyDuplicates !== false;
  const nonCardDebts = Array.isArray(options?.nonCardDebts) ? options.nonCardDebts : [];
  const matched = [];
  const unmatched = [];
  const newCards = [];
  const newBankAccounts = [];
  const newPlaidInvestments = [];
  const newNonCardDebts = [];
  const reclassifiedBankPlaidAccountIds = new Set();
  let repairedLinks = 0;
  /** @type {Array<{ kind: "card" | "bank" | "debt", plaidAccountId: string, importedId: string, importedLabel: string, institution: string, existingIds: string[] }>} */
  const duplicateCandidates = [];

  const normalizedInst = normalizeInstitution(connection.institutionName);
  const ignoredPlaidAccountIds = getIgnoredPlaidAccountIds(connection);

  for (const acct of connection.accounts) {
    const plaidAccountId = normalizePlaidAccountId(acct?.plaidAccountId || acct?.id);
    if (plaidAccountId && ignoredPlaidAccountIds.has(plaidAccountId)) {
      unmatched.push(acct);
      continue;
    }
    let linkedId = null;
    let linkedType = null; // "card" | "bank"

    if (acct.type === "credit") {
      const acctLast4 = normDigits(acct.mask).slice(-4) || null;
      const rawPlaidCardName = String(acct.officialName || acct.name || "").trim();
      const acctName = normText(rawPlaidCardName);
      const plaidBalance = normalizePlaidBalanceSnapshot(acct.balance, null, { deriveLimit: true });

      const cancelledCardMatch = findCancelledCardMatchForPlaidAccount(cards, acct, normalizedInst, connection.id);
      if (cancelledCardMatch) {
        unmatched.push(acct);
        continue;
      }

      // Try to match to existing card
      const cardMatch = findCardMatchForPlaidAccount(cards, acct, normalizedInst, connection.id);

      const duplicateMatches =
        !cardMatch && acctName
          ? findLikelyCardDuplicates(
              cards.filter((card) => !card?._plaidAccountId && !isCancelledCardRecord(card)),
              {
              institution: normalizedInst,
              name: acct.officialName || acct.name,
              last4: acctLast4,
              }
            )
          : [];

      if (cardMatch) {
        if (repairCardPlaidLink(cardMatch, acct, connection, plaidBalance)) repairedLinks += 1;
        linkedId = cardMatch.id;
        linkedType = "card";
        acct.linkedCardId = cardMatch.id;
      } else if (duplicateMatches.length > 0 && !allowLikelyDuplicates) {
        // In background hydration paths, avoid silently materializing likely duplicates.
      } else {
        // Prepare a new card record for user to review
        const catCards =
          cardCatalog && normalizedInst ? getIssuerCards(normalizedInst, cardCatalog).map(c => c.name) : [];
        const catalogMiss = catCards.length === 0;
        const genericPlaidName = isGenericPlaidCardName(rawPlaidCardName);
        const reviewReasons = [
          catalogMiss ? "issuer-catalog-miss" : null,
          genericPlaidName ? "generic-plaid-name" : null,
        ].filter(Boolean);
        const bestName = genericPlaidName
          ? buildPlaidCardFallbackName(normalizedInst, acct)
          : fuzzyMatchCardName(rawPlaidCardName, catCards);

        const newCard = {
          id: `plaid_${acct.plaidAccountId}`,
          name: bestName,
          institution: normalizedInst || "Other",
          nickname: "",
          limit: plaidBalance.limit,
          mask: acct.mask || null,
          last4: acctLast4,
          annualFee: null,
          annualFeeDue: "",
          annualFeeWaived: false,
          notes: `Auto-imported from Plaid (···${acct.mask || "?"})${reviewReasons.length > 0 ? ". Review card name and rewards before relying on Best Card rankings." : ""}`,
          apr: null,
          hasPromoApr: false,
          promoAprAmount: null,
          promoAprExp: "",
          statementCloseDay: null,
          paymentDueDay: null,
          minPayment: null,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidBalance: plaidBalance.current,
          _plaidAvailable: plaidBalance.available,
          _plaidLimit: plaidBalance.limit,
          ...(reviewReasons.length > 0
            ? {
                _plaidReviewRequired: true,
                _plaidReviewReason: reviewReasons.join(","),
              }
            : {}),
        };
        newCards.push(newCard);
        linkedId = newCard.id;
        linkedType = "card";
        acct.linkedCardId = newCard.id;
        if (duplicateMatches.length > 0) {
          duplicateCandidates.push({
            kind: /** @type {"card"} */ ("card"),
            plaidAccountId: acct.plaidAccountId,
            importedId: newCard.id,
            importedLabel: bestName,
            institution: normalizedInst || "Other",
            existingIds: duplicateMatches.map((match) => match.card?.id).filter(Boolean),
          });
        }
      }
    } else if (isPlaidInvestmentAccount(acct, connection.institutionName)) {
      // Try to match to existing plaid investment
      const matchByPlaidId = plaidInvestments.find(i => i._plaidAccountId === acct.plaidAccountId);
      const misclassifiedBank = bankAccounts.find(
        b => b?._plaidAccountId === acct.plaidAccountId || (acct.linkedBankAccountId && b?.id === acct.linkedBankAccountId)
      );
      if (matchByPlaidId) {
        linkedId = matchByPlaidId.id;
        linkedType = "investment";
        acct.linkedInvestmentId = matchByPlaidId.id;
        acct.linkedBankAccountId = null;
        if (misclassifiedBank?._plaidAccountId) reclassifiedBankPlaidAccountIds.add(misclassifiedBank._plaidAccountId);
        if (misclassifiedBank?.id) reclassifiedBankPlaidAccountIds.add(`id:${misclassifiedBank.id}`);
      } else {
        // Heuristic bucket classification
        const n = normText(acct.officialName || acct.name);
        let bucket = "brokerage";
        if (n.includes("roth") || n.includes("ira") || n.includes("rollover")) bucket = "roth";
        else if (n.includes("401k") || n.includes("401(k)")) bucket = "k401";
        else if (n.includes("hsa") || n.includes("health savings")) bucket = "hsa";
        else if (n.includes("crypto") || n.includes("bitcoin") || n.includes("coinbase")) bucket = "crypto";

        const newInv = {
          id: misclassifiedBank?.id || `plaid_${acct.plaidAccountId}`,
          institution: misclassifiedBank?.bank || normalizedInst || "Other",
          name: misclassifiedBank?.name || acct.officialName || acct.name,
          bucket, // roth, k401, brokerage, hsa, crypto
          ...(misclassifiedBank?.notes ? { notes: misclassifiedBank.notes } : {}),
          _plaidBalance: acct.balance?.current ?? misclassifiedBank?._plaidBalance ?? (Number(misclassifiedBank?.balance) || 0),
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
        };
        newPlaidInvestments.push(newInv);
        linkedId = newInv.id;
        linkedType = "investment";
        acct.linkedInvestmentId = newInv.id;
        acct.linkedBankAccountId = null;
        if (misclassifiedBank?._plaidAccountId) reclassifiedBankPlaidAccountIds.add(misclassifiedBank._plaidAccountId);
        if (misclassifiedBank?.id) reclassifiedBankPlaidAccountIds.add(`id:${misclassifiedBank.id}`);
      }
    } else if (acct.type === "depository") {
      const accountType = normalizePlaidDepositoryAccountType(acct);
      // Try to match to existing bank account
      const bankMatch = findBankMatchForPlaidAccount(bankAccounts, acct, normalizedInst, connection.id);
      const duplicateMatches = !bankMatch
        ? findLikelyBankDuplicates(bankAccounts.filter((account) => !account?._plaidAccountId), {
            bank: normalizedInst,
            accountType,
            name: buildPlaidCashAccountName(acct, accountType),
          })
        : [];

      if (bankMatch) {
        if (repairBankPlaidLink(bankMatch, acct, connection)) repairedLinks += 1;
        linkedId = bankMatch.id;
        linkedType = "bank";
        acct.linkedBankAccountId = bankMatch.id;
      } else if (duplicateMatches.length > 0 && !allowLikelyDuplicates) {
        // In background hydration paths, avoid silently materializing likely duplicates.
      } else {
        // Prepare a new bank account record
        const newBank = {
          id: `plaid_${acct.plaidAccountId}`,
          bank: normalizedInst || "Other",
          accountType,
          name: buildPlaidCashAccountName(acct, accountType),
          apy: null,
          notes: `Auto-imported from Plaid (···${acct.mask || "?"})`,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidBalance: acct.balance?.current ?? null,
          _plaidAvailable: acct.balance?.available ?? null,
        };
        newBankAccounts.push(newBank);
        linkedId = newBank.id;
        linkedType = "bank";
        acct.linkedBankAccountId = newBank.id;
        if (duplicateMatches.length > 0) {
          duplicateCandidates.push({
            kind: /** @type {"bank"} */ ("bank"),
            plaidAccountId: acct.plaidAccountId,
            importedId: newBank.id,
            importedLabel: newBank.name,
            institution: normalizedInst || "Other",
            existingIds: duplicateMatches.map((match) => match.account?.id).filter(Boolean),
          });
        }
      }
    } else if (acct.type === "loan") {
      // Loans (student / auto / personal / business / mortgage) → tracked nonCardDebts.
      // Phase 1: balance-only. Rich liability terms (APR, due date, repayment plan)
      // are layered in by fetchLiabilities (Phase 2). The audit (decisionRules) classifies
      // by NAME, not type, so the imported name must be audit-legible.
      const debtMatch = findDebtMatchForPlaidAccount(nonCardDebts, acct, connection.id);
      const importedName = buildPlaidLoanName(normalizedInst, acct);
      const plaidLoanBalance = normalizePlaidBalanceSnapshot(acct.balance, null, { deriveLimit: false });

      if (debtMatch) {
        // Existing Plaid-linked debt: repair link/balance in place rather than re-create.
        if (repairDebtPlaidLink(debtMatch, acct, connection, plaidLoanBalance)) repairedLinks += 1;
        linkedId = debtMatch.id;
        linkedType = "debt";
        acct.linkedDebtId = debtMatch.id;
      } else {
        const duplicateMatches = findLikelyDebtDuplicates(
          nonCardDebts.filter((debt) => !debt?._plaidAccountId),
          { institution: normalizedInst, name: importedName, balance: plaidLoanBalance.current }
        );

        if (duplicateMatches.length > 0 && !allowLikelyDuplicates) {
          // Background hydration: avoid silently materializing a likely duplicate.
        } else {
          const newDebt = {
            id: `plaid_${acct.plaidAccountId}`,
            name: importedName,
            balance: plaidLoanBalance.current ?? 0,
            minPayment: 0,
            apr: 0,
            type: plaidLoanDebtType(acct),
            linkedAssetId: null,
            notes: `Auto-imported from Plaid (···${acct.mask || "?"})`,
            _plaidAccountId: acct.plaidAccountId,
            _plaidConnectionId: connection.id,
            _plaidBalance: plaidLoanBalance.current ?? null,
          };
          newNonCardDebts.push(newDebt);
          linkedId = newDebt.id;
          linkedType = "debt";
          acct.linkedDebtId = newDebt.id;
          if (duplicateMatches.length > 0) {
            duplicateCandidates.push({
              kind: /** @type {"debt"} */ ("debt"),
              plaidAccountId: acct.plaidAccountId,
              importedId: newDebt.id,
              importedLabel: newDebt.name,
              institution: normalizedInst || "Other",
              existingIds: duplicateMatches.map((match) => match.debt?.id).filter(Boolean),
            });
          }
        }
      }
    }

    if (linkedId) {
      matched.push({ plaidAccount: acct, linkedId, linkedType });
    } else {
      unmatched.push(acct);
    }
  }

  return { matched, unmatched, newCards, newBankAccounts, newPlaidInvestments, newNonCardDebts, duplicateCandidates, repairedLinks, reclassifiedBankPlaidAccountIds };
}

function mergeUniqueById(existing = [], incoming = []) {
  if (!Array.isArray(incoming) || incoming.length === 0) return [...existing];
  const map = new Map((existing || []).map(item => [item?.id, item]));
  for (const item of incoming) {
    if (item?.id && !map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export function ensureConnectionAccountsPresent(
  connection,
  cards = [],
  bankAccounts = [],
  cardCatalog = null,
  plaidInvestments = [],
  options = {}
) {
  const nonCardDebts = Array.isArray(options?.nonCardDebts) ? options.nonCardDebts : [];
  const {
    newCards,
    newBankAccounts,
    newPlaidInvestments,
    newNonCardDebts = [],
    duplicateCandidates = [],
    repairedLinks = 0,
    reclassifiedBankPlaidAccountIds = new Set(),
  } = autoMatchAccounts(
    connection,
    cards,
    bankAccounts,
    cardCatalog,
    plaidInvestments,
    options
  );

  return {
    updatedCards: mergeUniqueById(cards, newCards),
    updatedBankAccounts: mergeUniqueById(bankAccounts, newBankAccounts).filter((account) => {
      const plaidAccountId = String(account?._plaidAccountId || "").trim();
      const recordId = String(account?.id || "").trim();
      return (
        (!plaidAccountId || !reclassifiedBankPlaidAccountIds.has(plaidAccountId)) &&
        (!recordId || !reclassifiedBankPlaidAccountIds.has(`id:${recordId}`))
      );
    }),
    updatedPlaidInvestments: mergeUniqueById(plaidInvestments, newPlaidInvestments),
    // Existing debts may have been mutated in place by repairDebtPlaidLink (balance refresh);
    // mergeUniqueById preserves those mutations and appends any newly imported loans.
    updatedNonCardDebts: mergeUniqueById(nonCardDebts, newNonCardDebts),
    importedCards: newCards.length,
    importedBankAccounts: newBankAccounts.length,
    importedPlaidInvestments: newPlaidInvestments.length,
    importedNonCardDebts: newNonCardDebts.length,
    duplicateCandidates,
    changed:
      repairedLinks > 0 ||
      reclassifiedBankPlaidAccountIds.size > 0 ||
      newCards.length > 0 ||
      newBankAccounts.length > 0 ||
      newPlaidInvestments.length > 0 ||
      newNonCardDebts.length > 0,
  };
}

/**
 * Persist in-memory account link IDs back to storage.
 * Without this, refresh fetches a stale connection with null links.
 */
export async function saveConnectionLinks(connection) {
  if (!connection?.id || !Array.isArray(connection.accounts)) return;

  const conns = await getConnections();
  const idx = conns.findIndex(c => c.id === connection.id);
  if (idx < 0) return;

  const linkByAccountId = new Map(
    dedupeConnectionAccounts(connection.accounts).map(a => [
      a.plaidAccountId,
      {
        linkedCardId: a.linkedCardId,
        linkedBankAccountId: a.linkedBankAccountId,
        linkedInvestmentId: a.linkedInvestmentId,
      },
    ])
  );

  conns[idx].accounts = dedupeConnectionAccounts((conns[idx].accounts || []).map(acct => {
    const patch = linkByAccountId.get(acct.plaidAccountId);
    if (!patch) return acct;
    return {
      ...acct,
      linkedCardId: patch.linkedCardId ?? acct.linkedCardId ?? null,
      linkedBankAccountId: patch.linkedBankAccountId ?? acct.linkedBankAccountId ?? null,
      linkedInvestmentId: patch.linkedInvestmentId ?? acct.linkedInvestmentId ?? null,
    };
  }));

  await saveConnections(conns);
}

/**
 * @param {{
 *   connectionId: string,
 *   plaidAccountId: string,
 *   linkedCardId?: string | null,
 *   linkedBankAccountId?: string | null,
 * }} params
 */
export async function reassignStoredPlaidLink({
  connectionId,
  plaidAccountId,
  linkedCardId = null,
  linkedBankAccountId = null,
}) {
  const normalizedConnectionId = String(connectionId || "").trim();
  const normalizedPlaidAccountId = String(plaidAccountId || "").trim();
  if (!normalizedConnectionId || !normalizedPlaidAccountId) return false;

  const conns = await getConnections();
  const idx = conns.findIndex((connection) => String(connection?.id || "").trim() === normalizedConnectionId);
  if (idx < 0) return false;

  let changed = false;
  conns[idx].accounts = (conns[idx].accounts || []).map((account) => {
    if (String(account?.plaidAccountId || "").trim() !== normalizedPlaidAccountId) return account;
    changed = true;
    return {
      ...account,
      linkedCardId,
      linkedBankAccountId,
    };
  });

  if (!changed) return false;
  await saveConnections(conns);
  return true;
}

/**
 * Apply balance sync results to cards and bank accounts.
 * Updates the balance field on matched records.
 *
 * @param {Object} connection - Refreshed connection with updated balances
 * @param {Array} cards - Current card-portfolio
 * @param {Array} bankAccounts - Current bank-accounts
 * @returns {{ updatedCards, updatedBankAccounts, balanceSummary }}
 */
export function applyBalanceSync(connection, cards = [], bankAccounts = [], plaidInvestments = [], nonCardDebts = []) {
  const updatedCards = [...cards];
  const updatedBankAccounts = [...bankAccounts];
  const updatedPlaidInvestments = [...plaidInvestments];
  const updatedNonCardDebts = [...nonCardDebts];
  const balanceSummary = [];
  const connectionAccounts = filterIgnoredConnectionAccounts(connection || {});
  if (connection && Array.isArray(connection.accounts)) {
    connection.accounts = connectionAccounts;
  }

  for (const acct of connectionAccounts) {
    if (!acct.balance && !acct.liability) continue;

    // Self-healing fallback: recover link via plaid account id, then by institution + last4 mask.
    let fallbackCard = !acct.linkedCardId ? updatedCards.find(c => c._plaidAccountId === acct.plaidAccountId && !isCancelledCardRecord(c)) : null;
    // Last-resort: match by institution + last4 when plaid IDs have changed (e.g. after reconnect)
    if (!acct.linkedCardId && !fallbackCard && acct.type === "credit") {
      const inst = normalizeInstitution(connection.institutionName);
      const acctLast4 = normDigits(acct.mask).slice(-4) || null;
      if (inst && acctLast4) {
        fallbackCard = updatedCards.find(c => !isCancelledCardRecord(c) && sameInstitution(c.institution, inst) && extractLast4(c) === acctLast4);
        if (fallbackCard) {
          void log.warn("plaid", 
            `applyBalanceSync: matched card "${fallbackCard.nickname || fallbackCard.name}" by institution+last4 (${inst} ···${acctLast4})`
          );
          // Repair the stale plaid account id for future syncs
          fallbackCard._plaidAccountId = acct.plaidAccountId;
          fallbackCard._plaidConnectionId = connection.id;
          fallbackCard._plaidManualFallback = false;
        }
      }
    }
    if (!acct.linkedCardId && fallbackCard) acct.linkedCardId = fallbackCard.id;

    if (acct.linkedCardId) {
      const idx = updatedCards.findIndex(c => c.id === acct.linkedCardId);
      if (idx >= 0) {
        if (isCancelledCardRecord(updatedCards[idx])) continue;
        const oldBal = updatedCards[idx]._plaidBalance;
        const card = updatedCards[idx];
        const liab = acct.liability || {};
        const plaidBalance = normalizePlaidBalanceSnapshot(acct.balance, {
          current: card._plaidBalance ?? card.balance,
          available: card._plaidAvailable,
          limit: card._plaidLimit ?? card.limit ?? card.creditLimit,
        }, { deriveLimit: true });

        // Extract payment due day from Plaid's next_payment_due_date (ISO string → day-of-month)
        const plaidDueDay = liab.nextPaymentDueDate ? new Date(liab.nextPaymentDueDate).getUTCDate() : null;

        // Extract statement close day from Plaid's last_statement_issue_date
        // Statement typically closes ~21 days before payment due date
        const plaidStmtDay = liab.lastStatementDate ? new Date(liab.lastStatementDate).getUTCDate() : null;

        updatedCards[idx] = {
          ...card,
          // ── Balance data (always overwrite with latest) ──
          _plaidBalance: plaidBalance.current ?? card._plaidBalance,
          _plaidAvailable: plaidBalance.available ?? card._plaidAvailable,
          _plaidLimit: plaidBalance.limit ?? card._plaidLimit,
          _plaidLastSync: connection.lastSync || connection.lastLiabilitySync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidManualFallback: false,
          // ── Liability metadata (store raw for reference) ──
          _plaidLiability: liab,
          // ── Plaid-wins: authoritative data overwrites local when Plaid provides it ──
          limit: plaidBalance.limit ?? card.limit ?? null,
          apr: liab.purchaseApr != null ? liab.purchaseApr : (card.apr ?? null),
          statementCloseDay: plaidStmtDay != null ? plaidStmtDay : (card.statementCloseDay ?? null),
          paymentDueDay: plaidDueDay != null ? plaidDueDay : (card.paymentDueDay ?? null),
          minPayment: liab.minimumPayment != null ? liab.minimumPayment : (card.minPayment ?? null),
        };
        void log.info("plaid", 
          `synced card "${updatedCards[idx].nickname || updatedCards[idx].name}": bal=${plaidBalance.current}, limit=${updatedCards[idx].limit}`
        );
        balanceSummary.push({
          name: updatedCards[idx].nickname || updatedCards[idx].name,
          type: "credit",
          balance: plaidBalance.current,
          previous: oldBal,
        });
      }
    }

    let fallbackBank = !acct.linkedBankAccountId
      ? updatedBankAccounts.find(b => b._plaidAccountId === acct.plaidAccountId)
      : null;
    // Last-resort: match by institution + name/subtype when plaid IDs have changed
    if (!acct.linkedBankAccountId && !fallbackBank && acct.type === "depository") {
      const inst = normalizeInstitution(connection.institutionName);
      const acctLast4 = normDigits(acct.mask).slice(-4) || null;
      const acctType = normalizePlaidDepositoryAccountType(acct);
      if (inst) {
        fallbackBank = updatedBankAccounts.find(
          b =>
            sameInstitution(b.bank, inst) &&
            // Match by mask/last4 in notes (e.g. "Auto-imported from Plaid (···8744)")
            ((acctLast4 && String(b.notes || "").includes(`···${acctLast4}`)) ||
              // Match by subtype (checking/savings) + institution when only 1 of that type at that bank
              (acctType === (b._plaidAccountTypeOverride || b.accountType) &&
                updatedBankAccounts.filter(bb => sameInstitution(bb.bank, inst) && (bb._plaidAccountTypeOverride || bb.accountType) === acctType)
                  .length === 1))
        );
        if (fallbackBank) {
          void log.warn("plaid", 
            `applyBalanceSync: matched bank "${fallbackBank.name}" by institution+mask/subtype (${inst})`
          );
          fallbackBank._plaidAccountId = acct.plaidAccountId;
          fallbackBank._plaidConnectionId = connection.id;
          fallbackBank._plaidManualFallback = false;
        }
      }
    }
    if (!acct.linkedBankAccountId && fallbackBank) acct.linkedBankAccountId = fallbackBank.id;

    if (acct.linkedBankAccountId) {
      const idx = updatedBankAccounts.findIndex(b => b.id === acct.linkedBankAccountId);
      if (idx >= 0) {
        const oldBal = updatedBankAccounts[idx]._plaidBalance;
        updatedBankAccounts[idx] = {
          ...updatedBankAccounts[idx],
          _plaidBalance: acct.balance?.current ?? updatedBankAccounts[idx]._plaidBalance,
          _plaidAvailable: acct.balance?.available ?? updatedBankAccounts[idx]._plaidAvailable,
          _plaidLastSync: connection.lastSync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidManualFallback: false,
        };
        balanceSummary.push({
          name: updatedBankAccounts[idx].name,
          type: acct.subtype || "depository",
          balance: acct.balance.available ?? acct.balance.current,
          previous: oldBal,
        });
      }
    }

    const fallbackInv = !acct.linkedInvestmentId
      ? updatedPlaidInvestments.find(i => i._plaidAccountId === acct.plaidAccountId)
      : null;
    if (!acct.linkedInvestmentId && fallbackInv) acct.linkedInvestmentId = fallbackInv.id;

    if (acct.linkedInvestmentId) {
      const idx = updatedPlaidInvestments.findIndex(i => i.id === acct.linkedInvestmentId);
      if (idx >= 0) {
        const oldBal = updatedPlaidInvestments[idx]._plaidBalance;
        updatedPlaidInvestments[idx] = {
          ...updatedPlaidInvestments[idx],
          _plaidBalance: acct.balance.current,
          _plaidLastSync: connection.lastSync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
        };
        balanceSummary.push({
          name: updatedPlaidInvestments[idx].name,
          type: "investment",
          balance: acct.balance.current,
          previous: oldBal,
        });
      }
    }

    // ── Loan accounts → linked nonCardDebts (balance-only, Phase 1) ──
    const fallbackDebt = !acct.linkedDebtId
      ? updatedNonCardDebts.find(d => d._plaidAccountId === acct.plaidAccountId)
      : null;
    if (!acct.linkedDebtId && fallbackDebt) acct.linkedDebtId = fallbackDebt.id;

    if (acct.linkedDebtId && acct.type === "loan") {
      const idx = updatedNonCardDebts.findIndex(d => d.id === acct.linkedDebtId);
      if (idx >= 0) {
        const existingDebt = updatedNonCardDebts[idx];
        const oldBal = existingDebt._plaidBalance;
        const nextBalance = acct.balance?.current;
        const liab = acct.liability || null;
        // Phase 2: Plaid-wins on terms it actually returns (student/mortgage). Each field is
        // applied ONLY when Plaid provides a non-null value, so personal/auto loans with no
        // liability object keep their existing (often manual) values — no zero-injection.
        const plaidApr = liab && liab.apr != null ? Number(liab.apr) : null;
        const plaidMin = liab && liab.minimumPayment != null ? Number(liab.minimumPayment) : null;
        const plaidDueDay = liab?.nextPaymentDueDate
          ? new Date(liab.nextPaymentDueDate).getUTCDate()
          : null;
        updatedNonCardDebts[idx] = {
          ...existingDebt,
          // Plaid-wins for balance on linked loans.
          ...(nextBalance != null ? { balance: nextBalance } : {}),
          ...(plaidApr != null && Number.isFinite(plaidApr) ? { apr: plaidApr } : {}),
          ...(plaidMin != null && Number.isFinite(plaidMin) ? { minPayment: plaidMin } : {}),
          ...(plaidDueDay != null && Number.isFinite(plaidDueDay) ? { dueDay: plaidDueDay } : {}),
          _plaidBalance: nextBalance ?? existingDebt._plaidBalance,
          ...(liab ? { _plaidLiability: liab } : {}),
          _plaidLastSync: connection.lastSync || connection.lastLiabilitySync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidManualFallback: false,
        };
        balanceSummary.push({
          name: updatedNonCardDebts[idx].name,
          type: "loan",
          balance: nextBalance,
          previous: oldBal,
        });
      }
    }
  }

  return { updatedCards, updatedBankAccounts, updatedPlaidInvestments, updatedNonCardDebts, balanceSummary };
}

// ─── InputForm Auto-Fill Engine ───────────────────────────────

/**
 * Generate auto-fill suggestions for the weekly InputForm
 * based on the latest Plaid balance data.
 *
 * @param {Array} cards - Card portfolio with _plaidBalance fields
 * @param {Array} bankAccounts - Bank accounts with _plaidBalance fields
 * @returns {{ checking, vault, debts[] }}
 */
