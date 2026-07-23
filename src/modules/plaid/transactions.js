import { log } from "../logger.js";
import { inferMerchantIdentity } from "../../../shared/merchantIdentity.js";
import { categorizeBatch } from "../merchantMap.js";
import { getConnections } from "./connectionState.js";
import { fetchCachedSyncStatus } from "./syncBackend.js";
import { buildTransactionAccountItemMap, reconcileTransactionSnapshot } from "./transactionSnapshot.js";
import {
  loadStoredTransactionsState,
  persistStoredTransactionSnapshot,
  TRANSACTIONS_STORAGE_KEY,
} from "../storedTransactions.js";

export { TRANSACTIONS_STORAGE_KEY };
const TRANSACTION_HISTORY_RETENTION_DAYS = 395;
let recurringCategoryInheritanceModulePromise;

function loadRecurringCategoryInheritanceModule() {
  recurringCategoryInheritanceModulePromise ||= import("../recurringCategoryInheritance.js");
  return recurringCategoryInheritanceModulePromise;
}

export function mergeStoredTransactionHistory(previousData = [], nextData = [], options = {}) {
  return reconcileTransactionSnapshot(previousData, nextData, {
    retentionDays: Number.isFinite(options.retentionDays)
      ? Math.max(1, Number(options.retentionDays))
      : TRANSACTION_HISTORY_RETENTION_DAYS,
  }).data;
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
      pendingTransactionId: t.pending_transaction_id || null,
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
      itemId: conn.id || null,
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
 * Includes the deterministic on-device categorization pipeline.
 * @param {number} [days=30] - How many days back
 * @param {{ maxTransactions?: number }} [options]
 * @returns {{ transactions: Array, fetchedAt: string }}
 */
export async function fetchAllTransactions(days = 30, options = {}) {
  const maxTransactions = Number.isFinite(options.maxTransactions) ? Math.max(0, Number(options.maxTransactions)) : Infinity;
  const allowedConnectionIds = new Set(
    Array.from(options.connectionIds || []).map(id => String(id || "").trim()).filter(Boolean)
  );
  const conns = (await getConnections()).filter(conn =>
    allowedConnectionIds.size === 0 || allowedConnectionIds.has(String(conn?.id || "").trim())
  );
  let all = [];
  const successfullyFetchedConnectionIds = new Set();
  const cachedStatusData = await fetchCachedSyncStatus();

  for (const conn of conns) {
    try {
      const txns = await fetchTransactions(conn.id, days, { cachedStatusData });
      all = all.concat(txns);
      successfullyFetchedConnectionIds.add(String(conn.id || "").trim());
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

  const transactionListTruncated = Number.isFinite(maxTransactions) && all.length > maxTransactions;
  if (Number.isFinite(maxTransactions)) {
    all = all.slice(0, maxTransactions);
  }

  // On-device mapping: learned corrections first, then bundled merchant rules.
  const localMapResult = await categorizeBatch(all.map(t => ({ description: t.description })));

  for (const t of all) {
    const desc = t.description;
    const localMatch = localMapResult.get(desc);
    if (localMatch) {
      t.category = localMatch.category;
      t._categorySource = localMatch.confidence === "high" ? "local_merchant" : "learned_merchant";
    }
  }

  const { applyRecurringSeriesCategories } = await loadRecurringCategoryInheritanceModule();
  all = applyRecurringSeriesCategories(all);

  const fetchedAt = new Date().toISOString();
  const previousStored = await loadStoredTransactionsState();
  if (!previousStored.ready) {
    throw previousStored.error || new Error("Transaction storage is unavailable");
  }
  const rawTransactionSnapshot = cachedStatusData?.transactionSnapshot || null;
  const transactionSnapshot = transactionListTruncated
    ? {
        ...(rawTransactionSnapshot || {}),
        kind: "preview",
        completeItemIds: [],
      }
    : rawTransactionSnapshot?.kind === "full"
      ? {
        ...rawTransactionSnapshot,
        completeItemIds: Array.from(rawTransactionSnapshot.completeItemIds || [])
          .map(itemId => String(itemId || "").trim())
          .filter(itemId => itemId && successfullyFetchedConnectionIds.has(itemId)),
      }
      : rawTransactionSnapshot;
  const reconciliation = reconcileTransactionSnapshot(previousStored.data, all, {
    retentionDays: TRANSACTION_HISTORY_RETENTION_DAYS,
    snapshot: transactionSnapshot,
    previousSnapshot: previousStored.transactionSnapshot,
    accountItemMap: buildTransactionAccountItemMap(conns),
  });
  const nextStored = {
    ...previousStored,
    data: reconciliation.data,
    fetchedAt,
    lastFetchedCount: all.length,
    historyRetainedDays: TRANSACTION_HISTORY_RETENTION_DAYS,
    ...(transactionSnapshot && !reconciliation.stale ? { transactionSnapshot } : {}),
    ...(all.length === 0 && previousStored.data.length > 0 && !reconciliation.authoritative
      ? { lastEmptyFetchAt: fetchedAt }
      : {}),
  };
  if (all.length === 0 && previousStored.data.length > 0 && !reconciliation.authoritative) {
    void log.warn("plaid", "Preserved Plaid transaction cache because the snapshot scope was not proven complete.");
  }
  if (reconciliation.pendingReplacements.length > 0) {
    const { migratePendingTransactionDecision } = await import("../renewalLedgerLinks/actions.js");
    for (const replacement of reconciliation.pendingReplacements) {
      const postedTransaction = reconciliation.data.find((transaction) => transaction.id === replacement.postedId);
      if (postedTransaction) {
        try {
          await migratePendingTransactionDecision(replacement.pendingId, postedTransaction);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          void log.warn(
            "plaid",
            `Pending transaction decision migration skipped for ${replacement.pendingId} and ${replacement.postedId}: ${message}`
          );
        }
      }
    }
  }
  return persistStoredTransactionSnapshot(nextStored, {
    authoritative: reconciliation.authoritative,
    stale: reconciliation.stale,
    pendingReplacements: reconciliation.pendingReplacements,
    removedIds: reconciliation.removedIds,
  });
}

/**
 * Get locally stored transactions (no network call).
 * @returns {{ data: Array, fetchedAt: string } | null}
 */
export async function getStoredTransactions() {
  const stored = await loadStoredTransactionsState();
  if (!stored.ready) throw stored.error || new Error("Transaction storage is unavailable");
  return stored;
}
