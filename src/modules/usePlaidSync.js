/**
 * Shared Plaid balance sync logic.
 * Uses module-level state so sync status persists across tab switches.
 * Used by DashboardTab and CardPortfolioTab to avoid code duplication.
 */
  import { App as CapApp } from "@capacitor/app";
  import { Capacitor } from "@capacitor/core";
  import { useCallback,useEffect,useRef,useState } from "react";
  import { normalizeAppError } from "./appErrors.js";
  import { haptic } from "./haptics.js";
  import { log } from "./logger.js";
  import { readOnlineStatus } from "./onlineStatus.js";
  import {
    PLAID_MANUAL_SYNC_COOLDOWNS,
    applyBalanceSync,
    ensureConnectionAccountsPresent,
    fetchAllBalancesAndLiabilities,
    fetchInvestmentHoldings,
    forceBackendSync,
    getConnections,
    maintainBackendSync,
    mergeInvestmentHoldingsIntoPlaidInvestments,
    reconcilePlaidConnectionAccess,
    saveConnectionLinks,
  } from "./plaid/portfolioFlow.js";
  import { fetchAllTransactions } from "./plaid/transactions.js";
  import { schedulePlaidReconnectNotification,schedulePlaidSyncReadyNotification } from "./notifications.js";
  import { getCurrentTier,getRawTier,isGatingEnforced } from "./subscription.js";

// ── Module-level sync state ──────────────────────────────────
// This ensures the sync spinner persists even when the user
// switches tabs (component unmount/remount). All mounted
// instances of usePlaidSync share the same underlying state.
let _isSyncing = false;
let _lastBackgroundSyncAt = 0;
const _subscribers = new Set();
const _syncStateSubscribers = new Set();
const BACKGROUND_PLAID_MAINTENANCE_MIN_INTERVAL_MS = 15 * 60 * 1000;
export const PLAID_STALE_SYNC_THRESHOLD_MS = 10 * 60 * 1000;
const DEFAULT_SYNC_STATE = {
  phase: "idle",
  requestedCount: 0,
  completedCount: 0,
  activeInstitution: "",
  message: "",
  warning: null,
  issues: [],
  background: false,
  updatedAt: 0,
};
let _syncState = { ...DEFAULT_SYNC_STATE };
function _notifySubs() {
  _subscribers.forEach(fn => fn(_isSyncing));
}
function _setSyncing(v) {
  _isSyncing = v;
  _notifySubs();
}
function _notifySyncStateSubs() {
  _syncStateSubscribers.forEach(fn => fn(_syncState));
}
function _setSyncState(next) {
  _syncState = {
    ..._syncState,
    ...next,
    updatedAt: Date.now(),
  };
  _notifySyncStateSubs();
}
function _resetSyncState() {
  _syncState = { ...DEFAULT_SYNC_STATE, updatedAt: Date.now() };
  _notifySyncStateSubs();
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const PLAID_REFRESH_WINDOWS = {
  free: {
    balances: 7 * DAY_MS,
    transactions: 7 * DAY_MS,
    liabilities: 30 * DAY_MS,
  },
  pro: {
    balances: DAY_MS,
    transactions: 3 * DAY_MS,
    liabilities: 7 * DAY_MS,
  },
};

export function parsePlaidSyncTimestamp(value) {
  if (!value) return 0;
  if (value instanceof Date) {
    const timestamp = value.getTime();
    return Number.isFinite(timestamp) ? timestamp : 0;
  }
  const raw = String(value).trim();
  if (!raw) return 0;

  // Plaid freshness coming from D1 often looks like `YYYY-MM-DD HH:MM:SS`
  // with no timezone. That value is UTC and must be interpreted as such
  // before formatting on the device.
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)
    ? raw
    : `${raw.replace(" ", "T")}Z`;

  const timestamp = new Date(normalized).getTime();
  if (Number.isFinite(timestamp)) return timestamp;

  const fallbackTimestamp = new Date(raw).getTime();
  return Number.isFinite(fallbackTimestamp) ? fallbackTimestamp : 0;
}

export function shouldRunBackgroundPlaidMaintenance(
  lastAttemptAt = 0,
  now = Date.now(),
  minIntervalMs = BACKGROUND_PLAID_MAINTENANCE_MIN_INTERVAL_MS
) {
  if (!lastAttemptAt) return true;
  return (now - lastAttemptAt) >= minIntervalMs;
}

export function getMostRecentPlaidSyncTime(cards = [], bankAccounts = [], connectionIds = []) {
  const allowedConnectionIds = new Set(
    Array.from(connectionIds || []).map(id => String(id || "").trim()).filter(Boolean)
  );
  const getTimestamp = item => {
    const connectionId = String(item?._plaidConnectionId || "").trim();
    if (allowedConnectionIds.size > 0 && !allowedConnectionIds.has(connectionId)) {
      return null;
    }
    const raw = item?._plaidLastSync;
    if (!raw) return null;
    const timestamp = parsePlaidSyncTimestamp(raw);
    return Number.isFinite(timestamp) ? timestamp : null;
  };

  const timestamps = [...cards, ...bankAccounts]
    .map(getTimestamp)
    .filter(timestamp => Number.isFinite(timestamp));

  if (timestamps.length === 0) return null;
  return Math.max(...timestamps);
}

function getPerConnectionPlaidSyncTimes(cards = [], bankAccounts = [], connectionIds = []) {
  const ids = Array.from(connectionIds || []).map(id => String(id || "").trim()).filter(Boolean);
  return new Map(ids.map((id) => [id, getMostRecentPlaidSyncTime(cards, bankAccounts, [id]) || 0]));
}

function toTimestamp(value) {
  return parsePlaidSyncTimestamp(value);
}

function formatSyncAgeLabel(value) {
  const timestamp = toTimestamp(value);
  if (!timestamp) return "the last cached sync";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(timestamp));
  } catch {
    return "the last cached sync";
  }
}

export function formatPlaidSyncDateShort(value) {
  const timestamp = toTimestamp(value);
  if (!timestamp) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(timestamp));
  } catch {
    const date = new Date(timestamp);
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${month}/${day}`;
  }
}

function formatWindowDuration(ms) {
  if (!ms || ms <= 0) return "real time";
  if (ms === DAY_MS) return "24 hours";
  if (ms === 3 * DAY_MS) return "72 hours";
  if (ms === 7 * DAY_MS) return "7 days";
  if (ms === 30 * DAY_MS) return "30 days";
  const days = ms / DAY_MS;
  if (Number.isInteger(days) && days > 0) return `${days} day${days === 1 ? "" : "s"}`;
  const hours = ms / HOUR_MS;
  if (Number.isInteger(hours) && hours > 0) return `${hours} hour${hours === 1 ? "" : "s"}`;
  return `${Math.max(1, Math.round(ms / 60000))} minutes`;
}

function formatCompactDuration(ms) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${totalMinutes % 60}m`;
  return `${totalMinutes}m`;
}

function getUtcDayWindowStart(now = Date.now()) {
  const current = new Date(now);
  return Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate()
  );
}

function getUtcWeekWindowStart(now = Date.now()) {
  const current = new Date(now);
  const utcDay = current.getUTCDay();
  const mondayOffset = (utcDay + 6) % 7;
  return Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate() - mondayOffset
  );
}

function getAlignedCooldownWindow(cooldownMs, now = Date.now()) {
  if (!cooldownMs || cooldownMs <= 0) return null;
  if (cooldownMs === DAY_MS) {
    const start = getUtcDayWindowStart(now);
    return { start, end: start + DAY_MS };
  }
  if (cooldownMs === 7 * DAY_MS) {
    const start = getUtcWeekWindowStart(now);
    return { start, end: start + (7 * DAY_MS) };
  }
  const start = Math.floor(now / cooldownMs) * cooldownMs;
  return { start, end: start + cooldownMs };
}

export function getPlaidManualSyncRetryAfterMs(lastSyncAt = 0, cooldownMs = 0, now = Date.now()) {
  if (!lastSyncAt || !cooldownMs) return 0;
  const window = getAlignedCooldownWindow(cooldownMs, now);
  if (!window) return 0;
  if (lastSyncAt < window.start) return 0;
  return Math.max(0, window.end - now);
}

export function getPlaidRefreshWindowConfig({
  effectiveTierId = "free",
  gatingEnforced = false,
} = {}) {
  if (!gatingEnforced) return null;
  return PLAID_REFRESH_WINDOWS[effectiveTierId] || PLAID_REFRESH_WINDOWS.free;
}

export function buildPlaidRefreshCadenceCopy({
  effectiveTierId = "free",
  gatingEnforced = false,
} = {}) {
  const config = getPlaidRefreshWindowConfig({ effectiveTierId, gatingEnforced });
  if (!config) return "";
  return `Balance refreshes reopen every ${formatWindowDuration(config.balances)}. Transactions typically refresh every ${formatWindowDuration(config.transactions)}, and liabilities refresh every ${formatWindowDuration(config.liabilities)}.`;
}

function isSeverelyStaleSync(value, now = Date.now()) {
  const timestamp = toTimestamp(value);
  if (!timestamp) return false;
  return (now - timestamp) >= (24 * 60 * 60 * 1000);
}

export function shouldFetchTransactionsForSync({
  autoFetchTransactions = false,
  effectiveTierId = "free",
  gatingEnforced = false,
} = {}) {
  return Boolean(autoFetchTransactions && (!gatingEnforced || effectiveTierId === "pro"));
}

export function shouldEnforcePlaidSyncCooldown({
  gatingEnforced = false,
} = {}) {
  return Boolean(gatingEnforced);
}

export function hasCachedPlaidSnapshot(cards = [], bankAccounts = [], connectionIds = []) {
  const allowedConnectionIds = new Set(
    Array.from(connectionIds || []).map(id => String(id || "").trim()).filter(Boolean)
  );
  const belongsToAllowedConnection = item => {
    const connectionId = String(item?._plaidConnectionId || "").trim();
    if (allowedConnectionIds.size === 0) return Boolean(connectionId);
    return Boolean(connectionId) && allowedConnectionIds.has(connectionId);
  };

  const hasCachedData = item => {
    if (!belongsToAllowedConnection(item)) return false;
    return Boolean(
      item?._plaidLastSync ||
      item?._plaidBalance != null ||
      item?._plaidAvailable != null ||
      item?._plaidLimit != null
    );
  };

  return [...cards, ...bankAccounts].some(hasCachedData);
}

/**
 * Which connections may trigger a reconnect prompt. Mirrors the live-sync and
 * portfolio-repair paths (connectionState.js / inventoryRepair.js): a
 * _freeTierPaused connection is intentionally not synced or repaired, so it must
 * not nag a reconnect either. On Free only the active/kept-live institution is
 * unpaused; on Pro nothing is paused, so this is a no-op there.
 * @param {Array<{_needsReconnect?: boolean, _freeTierPaused?: boolean}>} connections
 */
export function selectReconnectPromptableConnections(connections = []) {
  if (!Array.isArray(connections)) return [];
  return connections.filter(
    connection => connection?._needsReconnect && !connection?._freeTierPaused
  );
}

export function summarizeSyncOutcome({
  requestedCount = 0,
  successCount = 0,
  pendingCount = 0,
  staleCount = 0,
  forceSyncSucceeded = true,
  hadCachedSnapshot = false,
  successMessage = "Balances synced successfully",
} = {}) {
  const normalizedRequestedCount = Math.max(requestedCount, successCount + pendingCount);
  const freshSuccessCount = Math.max(0, successCount - staleCount);

  if (freshSuccessCount > 0 && staleCount > 0) {
    return {
      kind: "info",
      message:
        staleCount === 1
          ? `Refreshed ${freshSuccessCount} institution. 1 is showing balances from the last sync — pull to refresh anytime.`
          : `Refreshed ${freshSuccessCount} institutions. ${staleCount} are showing balances from the last sync — pull to refresh anytime.`,
    };
  }

  if (staleCount > 0 && freshSuccessCount === 0) {
    return {
      kind: "info",
      message: "Showing balances from your last sync. Pull to refresh to check for newer numbers.",
    };
  }

  if (successCount > 0 && forceSyncSucceeded) {
    if (pendingCount > 0 || successCount < normalizedRequestedCount) {
      const institutionLabel = normalizedRequestedCount === 1 ? "institution" : "institutions";
      const pendingSuffix =
        pendingCount > 0
          ? ` ${pendingCount} ${pendingCount === 1 ? "institution is" : "institutions are"} still processing.`
          : " Some institutions still need another refresh.";
      return {
        kind: "info",
        message: `Synced ${successCount} of ${normalizedRequestedCount} linked ${institutionLabel}.${pendingSuffix}`,
      };
    }
    return { kind: "success", message: successMessage };
  }

  if (successCount > 0 && !forceSyncSucceeded) {
    return {
      kind: "info",
      message: "Catalyst loaded your last cached bank data, but live sync did not complete.",
    };
  }

  if (!forceSyncSucceeded && hadCachedSnapshot) {
    return {
      kind: "info",
      message: "Live sync did not complete, but Catalyst kept showing your most recent saved bank data.",
    };
  }

  if (pendingCount > 0) {
    return {
      kind: "info",
      message: "Plaid is still processing your refresh. Fresh balances should appear on the next live sync.",
    };
  }

  return null;
}

function appendSyncWarningDetail(base, extra) {
  const primary = String(base || "").trim();
  const detail = String(extra || "").trim();
  if (!primary) return detail || null;
  if (!detail) return primary;
  return `${primary} ${detail}`;
}

function buildIssueWarningMessage(allIssues = []) {
  if (allIssues.length === 0) return null;
  const reconnectCount = allIssues.filter((issue) => /reconnect/i.test(String(issue?.message || ""))).length;
  const issueNames = allIssues
    .slice(0, 2)
    .map((issue) => issue?.institutionName)
    .filter(Boolean)
    .join(", ");

  if (allIssues.length === 1) {
    return reconnectCount > 0
      ? `${issueNames || "This institution"} needs reconnect before live balances can resume.`
      : `${issueNames || "This institution"} is showing balances from the last sync. Pull to refresh anytime.`;
  }

  if (reconnectCount > 0) {
    return `${allIssues.length} linked institutions need review. ${reconnectCount} ${reconnectCount === 1 ? "needs" : "need"} reconnect.`;
  }
  return `${allIssues.length} institutions are showing balances from the last sync — no action needed.`;
}

// Cached/stale balances are normal in a cached-first model and should read as
// neutral info, not an error. Only reconnect-required issues are user-actionable.
function plaidIssuesNeedAction(issues = []) {
  return issues.some((issue) => /reconnect/i.test(String(issue?.message || "")));
}

export async function refreshTransactionsAfterSync({
  connectionIds = [],
  background = false,
  categorizeWithAi = true,
  fetchTransactions = fetchAllTransactions,
} = {}) {
  try {
    await fetchTransactions(30, {
      connectionIds,
      ...(categorizeWithAi === false ? { categorizeWithAi: false } : {}),
    });
    return { ok: true, warning: null };
  } catch (error) {
    const failure = normalizeAppError(error, { context: "sync" });
    log.warn("sync", "Transaction refresh after balance sync failed", {
      error: failure.rawMessage,
      kind: failure.kind,
      background,
      connectionCount: Array.isArray(connectionIds) ? connectionIds.length : 0,
    });
    return {
      ok: false,
      warning: background
        ? "Balances refreshed, but transaction history is still catching up. Recent spending may look older until the next refresh."
        : "Balances refreshed, but transaction history could not be updated right now. Recent spending may look older until the next refresh.",
    };
  }
}

/**
 * @param {Object} opts
 * @param {Array}  opts.cards
 * @param {Array}  opts.bankAccounts
 * @param {Object} opts.financialConfig
 * @param {Function} opts.setCards
 * @param {Function} opts.setBankAccounts
 * @param {Function} opts.setFinancialConfig
 * @param {unknown}  [opts.cardCatalog]
 * @param {string}   [opts.successMessage] custom toast on success
 * @param {boolean}  [opts.autoFetchTransactions] also pull transactions (Accounts tab)
 * @param {boolean}  [opts.autoMaintain] silent background Plaid upkeep on mount/foreground
 * @param {boolean}  [opts.portfolioReady] wait for local portfolio rehydration before syncing
 */
export function usePlaidSync({
  cards,
  bankAccounts,
  financialConfig,
  setCards,
  setBankAccounts,
  setFinancialConfig,
  cardCatalog = null,
  successMessage = "Balances synced successfully",
  autoFetchTransactions = false,
  autoMaintain = false,
  portfolioReady = true,
}) {
  const [syncing, setSyncing] = useState(_isSyncing);
  const [syncState, setSyncState] = useState(_syncState);
  const cardsRef = useRef(cards);
  const bankAccountsRef = useRef(bankAccounts);
  const financialConfigRef = useRef(financialConfig);

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

  useEffect(() => {
    bankAccountsRef.current = bankAccounts;
  }, [bankAccounts]);

  useEffect(() => {
    financialConfigRef.current = financialConfig;
  }, [financialConfig]);

  // Subscribe to module-level sync state changes
  useEffect(() => {
    const handler = v => setSyncing(v);
    _subscribers.add(handler);
    // Re-sync on mount in case state changed while unmounted
    setSyncing(_isSyncing);
    return () => _subscribers.delete(handler);
  }, []);

  useEffect(() => {
    const handler = next => setSyncState(next);
    _syncStateSubscribers.add(handler);
    setSyncState(_syncState);
    return () => _syncStateSubscribers.delete(handler);
  }, []);

  const sync = useCallback(async (options = {}) => {
    const background = options.background === true;
    if (_isSyncing) return;
    if (!portfolioReady) {
      if (!background && window.toast) window.toast.info("Portfolio is still loading. Try again in a moment.");
      return;
    }

    // Offline guard to avoid cryptic network errors.
    if (!readOnlineStatus()) {
      if (!background && window.toast) window.toast.info("You're offline. Connect to the internet to sync.");
      return;
    }

    // 1. Check for existing connections
    const conns = await getConnections();
    const connectionNameById = new Map(
      (conns || [])
        .map((connection) => [String(connection?.id || "").trim(), String(connection?.institutionName || connection?.name || "Linked institution").trim()])
        .filter(([connectionId]) => connectionId)
    );
    if (conns.length === 0) {
      if (!background && window.toast) window.toast.info("No bank connections. Connect via Settings > Bank Connections.");
      return;
    }
    const reconnectRequired = conns.filter(conn => conn?._needsReconnect);
    if (reconnectRequired.length === conns.length) {
      void schedulePlaidReconnectNotification(reconnectRequired).catch(() => {});
      if (!background && window.toast) {
        window.toast.info("Your linked banks need to be reconnected in Settings > Bank Connections before balances can sync.");
      }
      return;
    }

    // 2. Resolve which connections are actually allowed to live-sync on this tier.
    const tier = await getCurrentTier();
    const rawTier = await getRawTier();
    const gatingEnforced = isGatingEnforced();
    const localCards = cardsRef.current || cards;
    const localBankAccounts = bankAccountsRef.current || bankAccounts;
    const localFinancialConfig = financialConfigRef.current || financialConfig;
    const accessState = await reconcilePlaidConnectionAccess(localCards, localBankAccounts, {
      plaidInvestments: localFinancialConfig?.plaidInvestments || [],
      nonCardDebts: localFinancialConfig?.nonCardDebts || [],
    });
    const syncConnectionIds = accessState.syncableConnectionIds.filter(connectionId => {
      const connection = accessState.connections.find(conn => conn?.id === connectionId);
      return connection && !connection._needsReconnect;
    });
    // Only prompt a reconnect for institutions the app actually live-syncs.
    // _freeTierPaused (non-kept-live on Free) connections are excluded — see
    // selectReconnectPromptableConnections.
    const accessReconnectRequired = selectReconnectPromptableConnections(accessState.connections || []);
    if (accessReconnectRequired.length > 0) {
      void schedulePlaidReconnectNotification(accessReconnectRequired).catch(() => {});
    }

    if (accessState.cardsChanged) {
      setCards(accessState.updatedCards);
    }
    if (accessState.bankAccountsChanged) {
      setBankAccounts(accessState.updatedBankAccounts);
    }
    if (accessState.plaidInvestmentsChanged && typeof setFinancialConfig === "function") {
      setFinancialConfig({
        type: "SET_FIELD",
        field: "plaidInvestments",
        value: accessState.updatedPlaidInvestments || [],
      });
    }
    if (accessState.nonCardDebtsChanged && typeof setFinancialConfig === "function") {
      setFinancialConfig({
        type: "SET_FIELD",
        field: "nonCardDebts",
        value: accessState.updatedNonCardDebts || [],
      });
    }

    if (!background && gatingEnforced && rawTier.id === "free" && accessState.pausedConnectionIds.length > 0 && window.toast) {
      window.toast.info("Free keeps live sync on one linked institution. Extra bank links stay as editable manual snapshots until you upgrade.");
    }

    if (syncConnectionIds.length === 0) {
      if (!background && window.toast) {
        window.toast.info(
          reconnectRequired.length === conns.length
            ? "Your linked banks need to be reconnected in Settings > Bank Connections before balances can sync."
            : "Choose one active bank in Settings > Bank Connections or reconnect a linked institution before syncing."
        );
      }
      return;
    }

    if (background && !shouldRunBackgroundPlaidMaintenance(_lastBackgroundSyncAt)) {
      return;
    }

    const cooldown = PLAID_MANUAL_SYNC_COOLDOWNS[tier.id] || PLAID_MANUAL_SYNC_COOLDOWNS.free;
    const cooldownEnforced = shouldEnforcePlaidSyncCooldown({ gatingEnforced });
    const latestCardsBeforeSync = cardsRef.current || cards;
    const latestBanksBeforeSync = bankAccountsRef.current || bankAccounts;
    const lastSyncAt = getMostRecentPlaidSyncTime(latestCardsBeforeSync, latestBanksBeforeSync, syncConnectionIds);
    const preSyncTimestamps = getPerConnectionPlaidSyncTimes(latestCardsBeforeSync, latestBanksBeforeSync, syncConnectionIds);
    if (!background && cooldownEnforced && lastSyncAt) {
      const remainingMs = getPlaidManualSyncRetryAfterMs(lastSyncAt, cooldown, Date.now());
      if (remainingMs > 0) {
        const timeStr = formatCompactDuration(remainingMs);

        void schedulePlaidSyncReadyNotification(new Date(Date.now() + remainingMs), {
          institutionCount: syncConnectionIds.length,
        }).catch(() => {});
        if (window.toast) {
          window.toast.info(`Next live sync in ${timeStr}. We'll notify you if notifications are enabled.`);
        }
        return;
      }
    }

    _setSyncing(true);
    _setSyncState({
      phase: "syncing",
      requestedCount: syncConnectionIds.length,
      completedCount: 0,
      activeInstitution: syncConnectionIds.length === 1 ? "your linked account" : "your linked accounts",
      message: background ? "Refreshing linked accounts…" : "Syncing linked accounts…",
      warning: null,
      issues: [],
      background,
    });
    if (background) {
      _lastBackgroundSyncAt = Date.now();
    }

    // 3. Force backend to perform a live Plaid sync
    let forceSyncSucceeded = true;
    let forceSyncResult = {
      success: true,
      throttled: false,
      status: 200,
      message: "",
      reconnectRequired: false,
      failedItems: [],
    };
    try {
      if (background) {
        const maintainResult = await maintainBackendSync();
        forceSyncSucceeded = Boolean(maintainResult?.success);
      } else {
        forceSyncResult = await forceBackendSync({
          connectionId: gatingEnforced && rawTier.id === "free" ? syncConnectionIds[0] : null,
        });
        forceSyncSucceeded = Boolean(forceSyncResult?.success);
      }
    } catch (e) {
      forceSyncSucceeded = false;
      const failure = normalizeAppError(e, { context: "sync" });
      log.warn("sync", "Manual force sync preflight issue", { error: failure.rawMessage, kind: failure.kind });
    }

    // 4. Fetch and apply balances from D1 Worker cache
    try {
      let progressCompleted = 0;
      const results = await fetchAllBalancesAndLiabilities({
        connectionIds: syncConnectionIds,
        maxRetries: background ? 0 : undefined,
        onProgress: ({ completed = 0, total = syncConnectionIds.length, institutionName = "" }) => {
          progressCompleted = completed;
          _setSyncState({
            phase: "syncing",
            requestedCount: total,
            completedCount: completed,
            activeInstitution: institutionName,
            message:
              completed >= total
                ? "Finalizing synced balances…"
                : `Syncing ${Math.min(completed + 1, total)} of ${total}: ${institutionName}`,
            warning: null,
            issues: [],
            background,
          });
        },
      });
      let allCards = [...(cardsRef.current || cards || [])];
      let allBanks = [...(bankAccountsRef.current || bankAccounts || [])];
      let allInvests = [...((financialConfigRef.current || financialConfig)?.plaidInvestments || [])];
      let allDebts = [...((financialConfigRef.current || financialConfig)?.nonCardDebts || [])];
      let investmentsChanged = false;
      let debtsChanged = false;
      let restoredCount = 0;
      let successCount = 0;
      let pendingCount = 0;
      const requestedCount = syncConnectionIds.length;
      const forceFailureIssues = (Array.isArray(forceSyncResult?.failedItems) ? forceSyncResult.failedItems : []).map((item) => {
        const connectionId = String(item?.itemId || "").trim();
        const mappedName = connectionNameById.get(connectionId);
        const fallbackName =
          mappedName ||
          String(item?.institutionName || item?.name || item?.itemId || "Linked institution").trim();
        return {
          institutionName: fallbackName,
          pending: false,
          message: item?.reconnectRequired
            ? `${item?.message || "Reconnect required."} Reconnect this institution in Settings > Bank Connections.`
            : String(item?.message || forceSyncResult?.message || "Live sync failed before fresh balances were returned."),
          reconnectRequired: Boolean(item?.reconnectRequired),
        };
      });
      const reconnectFailureIssues = forceFailureIssues.filter(issue => issue.reconnectRequired);
      if (reconnectFailureIssues.length > 0) {
        void schedulePlaidReconnectNotification(
          reconnectFailureIssues.map(issue => ({
            id: issue.institutionName,
            institutionName: issue.institutionName,
            _needsReconnect: true,
          }))
        ).catch(() => {});
      }

      for (const res of results) {
        if (!res._error && !res._pendingSync) {
          const hydratedState = ensureConnectionAccountsPresent(
            res,
            allCards,
            allBanks,
            cardCatalog,
            allInvests,
            { allowLikelyDuplicates: false, nonCardDebts: allDebts }
          );
          restoredCount +=
            hydratedState.importedCards +
            hydratedState.importedBankAccounts +
            hydratedState.importedPlaidInvestments +
            (hydratedState.importedNonCardDebts || 0);
          if (hydratedState.importedNonCardDebts > 0) {
            allDebts = hydratedState.updatedNonCardDebts;
            debtsChanged = true;
          }
          const syncData = applyBalanceSync(
            res,
            hydratedState.updatedCards,
            hydratedState.updatedBankAccounts,
            hydratedState.updatedPlaidInvestments,
            hydratedState.updatedNonCardDebts || allDebts
          );
          allCards = syncData.updatedCards;
          allBanks = syncData.updatedBankAccounts;
          if (syncData.updatedPlaidInvestments) {
            allInvests = syncData.updatedPlaidInvestments;
            investmentsChanged = true;
          }
          if (syncData.updatedNonCardDebts) {
            allDebts = syncData.updatedNonCardDebts;
            debtsChanged = true;
          }
          await saveConnectionLinks(res);
          successCount++;
        } else if (res?._pendingSync) {
          pendingCount++;
        }
      }

      const investmentConnectionIds = Array.from(new Set(
        allInvests
          .map(account => String(account?._plaidConnectionId || "").trim())
          .filter(connectionId => connectionId && syncConnectionIds.includes(connectionId))
      ));
      if (!background && investmentConnectionIds.length > 0) {
        try {
          const holdingsResult = await fetchInvestmentHoldings({ connectionIds: investmentConnectionIds });
          const mergedInvestments = mergeInvestmentHoldingsIntoPlaidInvestments(allInvests, holdingsResult);
          const changed = mergedInvestments.length !== allInvests.length ||
            mergedInvestments.some((account, index) => account !== allInvests[index]);
          if (changed) {
            allInvests = mergedInvestments;
            investmentsChanged = true;
          }
        } catch (error) {
          log.warn("sync", "Investment holdings sync did not complete", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      setCards(allCards);
      setBankAccounts(allBanks);
      if (investmentsChanged) {
        setFinancialConfig({
          type: "SET_FIELD",
          field: "plaidInvestments",
          value: allInvests,
        });
      }
      if (debtsChanged) {
        setFinancialConfig({
          type: "SET_FIELD",
          field: "nonCardDebts",
          value: allDebts,
        });
      }

      const hadCachedSnapshot = hasCachedPlaidSnapshot(cardsRef.current || cards, bankAccountsRef.current || bankAccounts, syncConnectionIds);
      const issueResults = results.filter(result => result?._error || result?._pendingSync);
      const issues = issueResults.map(result => ({
        institutionName: result?.institutionName || "Linked institution",
        pending: Boolean(result?._pendingSync),
        message: result?._pendingSync
          ? "Fresh balances are still processing."
          : "Live sync did not complete.",
      }));
      const staleIssues = results
        .filter(result => result && !result._error && !result._pendingSync)
        .map((result) => {
          const connectionId = String(result?.id || "").trim();
          if (!connectionId || !syncConnectionIds.includes(connectionId)) return null;
          const before = preSyncTimestamps.get(connectionId) || 0;
          const after = Math.max(toTimestamp(result?.lastSync), toTimestamp(result?.lastLiabilitySync));
          if (after <= 0) return null;
          if (forceSyncSucceeded && after > before) return null;
          const latestCachedLabel = formatSyncAgeLabel(result?.lastSync || result?.lastLiabilitySync);
          const severeStale = isSeverelyStaleSync(result?.lastSync || result?.lastLiabilitySync);
          const reconnectRequired = Boolean(forceSyncResult?.reconnectRequired);
          const cooldownHold = Boolean(forceSyncResult?.throttled);

          return {
            institutionName: result?.institutionName || "Linked institution",
            pending: false,
            message: reconnectRequired
              ? `Reconnect required in Settings. Cached balances from ${latestCachedLabel}.`
              : !forceSyncSucceeded
                ? `Cached balances from ${latestCachedLabel}.${cooldownHold ? " Waiting for the next Plaid refresh window." : " Waiting for the next live sync."}${severeStale ? " Verify before acting." : ""}`
                : `Cached balances from ${latestCachedLabel}. Waiting for the next live sync.`,
          };
        })
        .filter(Boolean);
      const allIssues = [...forceFailureIssues, ...issues, ...staleIssues].filter((issue, index, list) => {
        const key = `${issue?.institutionName || ""}::${issue?.message || ""}`;
        return list.findIndex((entry) => `${entry?.institutionName || ""}::${entry?.message || ""}` === key) === index;
      });
      const syncOutcome = summarizeSyncOutcome({
        requestedCount,
        successCount,
        pendingCount,
        staleCount: staleIssues.length,
        forceSyncSucceeded,
        hadCachedSnapshot,
        successMessage,
      });

      if (syncOutcome) {
        if (background) {
          const shouldRefreshTransactionsInBackground = !gatingEnforced || tier.id === "pro";
          let transactionRefresh = { ok: true, warning: null };
          if (shouldRefreshTransactionsInBackground) {
            transactionRefresh = await refreshTransactionsAfterSync({
              connectionIds: syncConnectionIds,
              background: true,
              categorizeWithAi: false,
            });
          }
          const issueWarning = buildIssueWarningMessage(allIssues);
          const warningMessage = appendSyncWarningDetail(issueWarning, transactionRefresh.warning);
          if (allIssues.length > 0 || !transactionRefresh.ok) {
            const needsAction = plaidIssuesNeedAction(allIssues);
            const issueHeaderCount = allIssues.length > 0 ? allIssues.length : 1;
            _setSyncState({
              phase: "warning",
              requestedCount,
              completedCount: progressCompleted || requestedCount,
              activeInstitution: "",
              message: needsAction
                ? `Sync finished with ${issueHeaderCount} issue${issueHeaderCount === 1 ? "" : "s"}.`
                : "Balances shown are from your last sync.",
              warning: warningMessage,
              issues: allIssues,
              background: true,
            });
          } else {
            _resetSyncState();
          }
        } else if (syncOutcome.kind === "success") {
          haptic.success();
          if (window.toast) window.toast.success(syncOutcome.message);
          if (restoredCount > 0 && window.toast) {
            window.toast.info(
              `Restored ${restoredCount} ${restoredCount === 1 ? "linked account" : "linked accounts"} while syncing.`
            );
          }
          if (shouldFetchTransactionsForSync({
            autoFetchTransactions,
            effectiveTierId: tier.id,
            gatingEnforced,
          })) {
            const transactionRefresh = await refreshTransactionsAfterSync({
              connectionIds: syncConnectionIds,
              background: false,
            });
            if (!transactionRefresh.ok && window.toast) {
              window.toast.info(transactionRefresh.warning);
            }
          }
          _resetSyncState();
        } else {
          if (window.toast) window.toast.info(forceSyncSucceeded ? syncOutcome.message : (forceSyncResult?.message || syncOutcome.message));
          if (restoredCount > 0) {
            window.toast?.info?.(
              `Restored ${restoredCount} ${restoredCount === 1 ? "linked account" : "linked accounts"} while syncing.`
            );
          }
          if (allIssues.length > 0) {
            const needsAction = plaidIssuesNeedAction(allIssues);
            _setSyncState({
              phase: "warning",
              requestedCount,
              completedCount: progressCompleted || requestedCount,
              activeInstitution: "",
              message: needsAction
                ? `Sync finished with ${allIssues.length} issue${allIssues.length === 1 ? "" : "s"}.`
                : "Balances shown are from your last sync.",
              warning: buildIssueWarningMessage(allIssues),
              issues: allIssues,
              background,
            });
          } else {
            _resetSyncState();
          }
        }
      } else {
        const firstErr = results.find(r => r._error)?._error || "No connections available";
        const reconnectCount = reconnectRequired.length;
        if (!background && reconnectCount > 0 && window.toast) {
          window.toast.error(
            reconnectCount === conns.length
              ? "Sync unavailable until your Plaid connections are reconnected in Settings."
              : `Sync failed for active connections. ${reconnectCount} linked bank${reconnectCount > 1 ? "s" : ""} also need reconnection in Settings.`
          );
        } else if (!background && window.toast) {
          window.toast.error(`Sync failed: ${firstErr}`);
        }
        if (allIssues.length > 0) {
          const issueNames = allIssues.slice(0, 2).map(issue => issue.institutionName).join(", ");
          _setSyncState({
            phase: "warning",
            requestedCount,
            completedCount: progressCompleted || requestedCount,
            activeInstitution: "",
            message: "Sync did not fully complete.",
            warning:
              allIssues.length === 1
                ? `${issueNames} could not be refreshed. ${allIssues[0].message}`
                : `${issueNames}${allIssues.length > 2 ? " and others" : ""} could not be refreshed.`,
            issues: allIssues,
            background,
          });
        } else {
          _resetSyncState();
        }
      }
    } catch (e) {
      const failure = normalizeAppError(e, { context: "sync" });
      log.error("sync", "Balance sync failed", { error: failure.rawMessage, kind: failure.kind });
      if (!background && window.toast) window.toast.error(failure.userMessage);
      _setSyncState({
        phase: "warning",
        requestedCount: syncConnectionIds.length,
        completedCount: 0,
        activeInstitution: "",
        message: "Sync did not complete.",
        warning: failure.userMessage,
        issues: [],
        background,
      });
    } finally {
      _setSyncing(false);
    }
  }, [
    cards,
    bankAccounts,
    financialConfig,
    setCards,
    setBankAccounts,
    setFinancialConfig,
    successMessage,
    autoFetchTransactions,
    portfolioReady,
  ]);

  useEffect(() => {
    if (!autoMaintain || !portfolioReady) return;

    let cancelled = false;
    let resumeHandle = null;

    const runBackgroundSync = () => {
      if (cancelled) return;
      void sync({ background: true });
    };

    runBackgroundSync();

    const onVisibility = () => {
      if (!document.hidden) runBackgroundSync();
    };

    document.addEventListener("visibilitychange", onVisibility);

    if (Capacitor.isNativePlatform()) {
      CapApp.addListener("resume", () => {
        setTimeout(runBackgroundSync, 1500);
      }).then(handle => {
        resumeHandle = handle;
      }).catch(() => {});
    }

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      resumeHandle?.remove?.().catch?.(() => {});
    };
  }, [autoMaintain, sync]);

  return { syncing, sync, syncState };
}
