// Plaid link, sync, and cached connection state.

import { requestImportantAutoBackup } from "./autoBackupSignals.js";
import { log } from "./logger.js";
import { reviewPlaidDuplicateCandidates } from "./plaidDuplicateResolution.js";
import {
  FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS,
  getConnections,
  getDisconnectedPlaidItemIds,
  getIgnoredPlaidAccounts,
  getPreferredFreeConnectionId,
  getPreferredFreeConnectionSwitchCooldownRemaining,
  PLAID_MANUAL_SYNC_COOLDOWNS,
  rememberIgnoredPlaidAccount,
  rememberDisconnectedPlaidItemId,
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
import { configurePlaidLinkRuntime } from "./plaid/link.js";
import { db } from "./utils.js";
import { TRANSACTIONS_STORAGE_KEY } from "./plaid/transactions.js";
import { syncServerPlaidItemInventory as syncServerPlaidItemInventoryFromInventory } from "./plaid/inventory.js";
import { API_BASE, fetchPlaidBackend } from "./plaid/syncBackend.js";
import { scheduleInitialPlaidConnectionSync } from "./plaid/syncInitial.js";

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

export {
  TRANSACTIONS_STORAGE_KEY,
  fetchAllTransactions,
  fetchTransactions,
  filterTransactionsForConnection,
  getStoredTransactions,
  mapTransactionsFromSyncStatus,
  mergeStoredTransactionHistory,
} from "./plaid/transactions.js";

export {
  capturePlaidOAuthRedirect,
  connectBank,
  createLinkToken,
  exchangeToken,
  isPlaidLinkFlowActive,
  normalizePlaidLinkExitError,
  openPlaidLink,
  reconnectBank,
} from "./plaid/link.js";

export { normalizePlaidBalanceSnapshot } from "./plaid/balanceSnapshot.js";
export {
  fetchAllBalances,
  fetchAllBalancesAndLiabilities,
  fetchBalances,
  fetchBalancesAndLiabilities,
  fetchLiabilities,
  hydrateConnectionWithCachedCreditLimits,
  collectConnectionCreditLimits,
} from "./plaid/syncBalances.js";
export { forceBackendSync, maintainBackendSync } from "./plaid/syncBackend.js";
export {
  fetchInvestmentHoldings,
  mergeInvestmentHoldingsIntoPlaidInvestments,
} from "./plaid/investments.js";
export {
  applyBalanceSync,
  autoMatchAccounts,
  dedupePlaidPortfolioRecords,
  ensureConnectionAccountsPresent,
  fuzzyMatchCardName,
  reassignStoredPlaidLink,
  saveConnectionLinks,
} from "./plaid/matching.js";
export {
  deriveConnectionInventoryFromPortfolio,
  filterDisconnectedPlaidServerItems,
  fetchServerPlaidItems,
  mergeServerPlaidItemInventory,
  reconcileHealthyPlaidPortfolioLinks,
  reconcilePlaidConnectionAccess,
  syncServerPlaidItemInventory,
} from "./plaid/inventory.js";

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

configurePlaidLinkRuntime({
  syncServerPlaidItemInventory: syncServerPlaidItemInventoryFromInventory,
  scheduleInitialPlaidConnectionSync,
});

// ─── Transaction Fetching ─────────────────────────────────────

// ─── Auto-Matching Engine ─────────────────────────────────────

// ─── InputForm Auto-Fill Engine ───────────────────────────────

/**
 * Generate auto-fill suggestions for the weekly InputForm
 * based on the latest Plaid balance data.
 *
 * @param {Array} cards - Card portfolio with _plaidBalance fields
 * @param {Array} bankAccounts - Bank accounts with _plaidBalance fields
 * @returns {{ checking, vault, debts[] }}
 */
