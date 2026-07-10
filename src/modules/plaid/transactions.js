import { log } from "../logger.js";
import { inferMerchantIdentity } from "../../../shared/merchantIdentity.js";
import { categorizeBatch } from "../merchantMap.js";
import { db } from "../utils.js";
import { getConnections } from "./connectionState.js";
import { fetchCachedSyncStatus } from "./syncBackend.js";

export const TRANSACTIONS_STORAGE_KEY = "plaid-transactions";
const TRANSACTION_HISTORY_RETENTION_DAYS = 395;
let recurringCategoryInheritanceModulePromise;

function loadRecurringCategoryInheritanceModule() {
  recurringCategoryInheritanceModulePromise ||= import("../recurringCategoryInheritance.js");
  return recurringCategoryInheritanceModulePromise;
}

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
