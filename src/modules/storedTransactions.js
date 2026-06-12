import { getStoredTransactions, TRANSACTIONS_STORAGE_KEY } from "./plaid/transactions.js";
import { loadTransactionLinkOverrides } from "./transactionLinkOverrides.js";
import { db } from "./utils.js";

export const STORED_TRANSACTIONS_UPDATED_EVENT = "catalyst-stored-transactions-updated";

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
  return {
    data: result?.data || result?.transactions || [],
    fetchedAt: result?.fetchedAt || "",
  };
}

export function applyStoredTransactionOverrides(records = [], overrides = {}) {
  return (records || []).map((record) => {
    const override = record?.id ? overrides[record.id] : null;
    if (!override) return record;
    return {
      ...record,
      linkedCardId: override.linkedCardId ?? null,
      linkedBankAccountId: override.linkedBankAccountId ?? null,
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
  await db.set(TRANSACTIONS_STORAGE_KEY, payload);
  dispatchStoredTransactionsUpdated({ fetchedAt: payload.fetchedAt, count: payload.data.length });
  return payload;
}

export async function pruneStoredTransactionsForPortfolio(context = {}) {
  const stored = normalizeStoredTransactions(await getStoredTransactions());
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
  const stored = normalizeStoredTransactions(await getStoredTransactions());
  const nextData = stored.data.filter(record => normalizeId(record?.id) !== id);
  const removed = stored.data.length - nextData.length;
  if (removed > 0) {
    await saveStoredTransactions(nextData, stored);
  }
  return { ...stored, data: nextData, removed };
}

export async function clearStoredTransactions() {
  const stored = normalizeStoredTransactions(await getStoredTransactions());
  const removed = stored.data.length;
  if (removed > 0) {
    await saveStoredTransactions([], stored);
  }
  return { ...stored, data: [], removed };
}

export async function getHydratedStoredTransactions() {
  const [stored, overrides] = await Promise.all([
    getStoredTransactions(),
    loadTransactionLinkOverrides(),
  ]);
  const normalized = normalizeStoredTransactions(stored);
  return {
    ...normalized,
    overrides,
    data: applyStoredTransactionOverrides(normalized.data, overrides),
  };
}
