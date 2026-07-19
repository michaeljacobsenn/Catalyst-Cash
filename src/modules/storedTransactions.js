import { loadTransactionLinkOverrides } from "./transactionLinkOverrides.js";
import { db } from "./utils.js";

export const TRANSACTIONS_STORAGE_KEY = "plaid-transactions";
export const STORED_TRANSACTIONS_UPDATED_EVENT = "catalyst-stored-transactions-updated";
let lastKnownStoredTransactions = null;

function normalizeId(value) {
  return String(value || "").trim();
}

function collectPlaidAccountIds(connections = []) {
  const ids = new Set();
  for (const connection of Array.isArray(connections) ? connections : []) {
    for (const account of Array.isArray(connection?.accounts) ? connection.accounts : []) {
      const accountId = normalizeId(account?.plaidAccountId || account?.id);
      if (accountId) ids.add(accountId);
    }
  }
  return ids;
}

function collectPortfolioSourceIds(records = []) {
  const recordIds = new Set();
  const plaidAccountIds = new Set();
  for (const record of Array.isArray(records) ? records : []) {
    const id = normalizeId(record?.id);
    if (id) recordIds.add(id);
    const accountId = normalizeId(record?._plaidAccountId);
    if (accountId) plaidAccountIds.add(accountId);
  }
  return { recordIds, plaidAccountIds };
}

function dispatchStoredTransactionsUpdated(detail = {}) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(STORED_TRANSACTIONS_UPDATED_EVENT, { detail }));
  }
}

export function normalizeStoredTransactions(result) {
  const { transactions: _legacyTransactions, ...stored } = result && typeof result === "object" ? result : {};
  return {
    ...stored,
    data: result?.data || result?.transactions || [],
    fetchedAt: result?.fetchedAt || "",
  };
}

export async function loadStoredTransactionsState() {
  try {
    const stored = await db.get(TRANSACTIONS_STORAGE_KEY);
    const normalized = normalizeStoredTransactions(stored);
    lastKnownStoredTransactions = normalized;
    return {
      ...normalized,
      loading: false,
      ready: true,
      stale: false,
      error: null,
    };
  } catch (error) {
    if (lastKnownStoredTransactions) {
      return {
        ...lastKnownStoredTransactions,
        loading: false,
        ready: true,
        stale: true,
        error,
      };
    }
    return {
      data: null,
      fetchedAt: "",
      loading: false,
      ready: false,
      stale: true,
      error,
    };
  }
}

export async function persistStoredTransactionSnapshot(payload, detail = {}) {
  const normalized = normalizeStoredTransactions(payload);
  const saved = await db.set(TRANSACTIONS_STORAGE_KEY, normalized);
  if (saved !== true) {
    const error = new Error("Transaction storage write failed");
    error.code = "TRANSACTION_STORAGE_WRITE_FAILED";
    throw error;
  }
  lastKnownStoredTransactions = normalized;
  dispatchStoredTransactionsUpdated({
    fetchedAt: normalized.fetchedAt,
    count: normalized.data.length,
    ...detail,
  });
  return normalized;
}

export function applyStoredTransactionOverrides(records = [], overrides = {}) {
  return (records || []).map((record) => {
    const override = record?.id ? overrides[record.id] : null;
    if (!override) return record;
    return {
      ...record,
      linkedCardId: override.linkedCardId ?? null,
      linkedBankAccountId: override.linkedBankAccountId ?? null,
      ...(Object.hasOwn(override, "linkedInvestmentId") ? { linkedInvestmentId: override.linkedInvestmentId ?? null } : {}),
      ...(Object.hasOwn(override, "paymentSourceId") ? { paymentSourceId: override.paymentSourceId ?? null } : {}),
      ...(Object.hasOwn(override, "paymentSourceType") ? { paymentSourceType: override.paymentSourceType ?? null } : {}),
    };
  });
}

export function pruneOrphanedStoredTransactions(records = [], { cards = [], bankAccounts = [], connections = [] } = {}) {
  const cardSources = collectPortfolioSourceIds(cards);
  const bankSources = collectPortfolioSourceIds(bankAccounts);
  const activePlaidAccountIds = collectPlaidAccountIds(connections);
  for (const accountId of cardSources.plaidAccountIds) activePlaidAccountIds.add(accountId);
  for (const accountId of bankSources.plaidAccountIds) activePlaidAccountIds.add(accountId);

  return (Array.isArray(records) ? records : []).filter((record) => {
    const linkedCardId = normalizeId(record?.linkedCardId);
    const linkedBankAccountId = normalizeId(record?.linkedBankAccountId);
    const plaidAccountId = normalizeId(record?.accountId || record?.account_id);

    if (linkedCardId && !cardSources.recordIds.has(linkedCardId)) return false;
    if (linkedBankAccountId && !bankSources.recordIds.has(linkedBankAccountId)) return false;

    const hasPortfolioLink = Boolean(linkedCardId || linkedBankAccountId);
    if (plaidAccountId && !activePlaidAccountIds.has(plaidAccountId) && !hasPortfolioLink) return false;

    return true;
  });
}

export async function saveStoredTransactions(nextData = [], stored = {}) {
  const payload = {
    ...(stored || {}),
    data: Array.isArray(nextData) ? nextData : [],
    fetchedAt: stored?.fetchedAt || new Date().toISOString(),
  };
  return persistStoredTransactionSnapshot(payload);
}

export async function pruneStoredTransactionsForPortfolio(context = {}) {
  const stored = await loadStoredTransactionsState();
  if (!stored.ready) throw stored.error || new Error("Transaction storage is unavailable");
  const pruned = pruneOrphanedStoredTransactions(stored.data, context);
  const removed = stored.data.length - pruned.length;
  if (removed > 0) {
    await saveStoredTransactions(pruned, stored);
  }
  return { ...stored, data: pruned, removed };
}

export async function removeStoredTransaction(transactionId) {
  const id = normalizeId(transactionId);
  if (!id) return { removed: 0, data: [] };
  const stored = await loadStoredTransactionsState();
  if (!stored.ready) throw stored.error || new Error("Transaction storage is unavailable");
  const nextData = stored.data.filter(record => normalizeId(record?.id) !== id);
  const removed = stored.data.length - nextData.length;
  if (removed > 0) {
    await saveStoredTransactions(nextData, stored);
  }
  return { ...stored, data: nextData, removed };
}

export async function clearStoredTransactions() {
  const stored = await loadStoredTransactionsState();
  if (!stored.ready) throw stored.error || new Error("Transaction storage is unavailable");
  const removed = stored.data.length;
  if (removed > 0) {
    await saveStoredTransactions([], stored);
  }
  return { ...stored, data: [], removed };
}

export async function getHydratedStoredTransactions() {
  const [stored, overrides] = await Promise.all([
    loadStoredTransactionsState(),
    loadTransactionLinkOverrides(),
  ]);
  if (!stored.ready) throw stored.error || new Error("Transaction storage is unavailable");
  return {
    ...stored,
    overrides,
    data: applyStoredTransactionOverrides(stored.data, overrides),
  };
}

export function resetStoredTransactionMemoryForTests() {
  lastKnownStoredTransactions = null;
}
