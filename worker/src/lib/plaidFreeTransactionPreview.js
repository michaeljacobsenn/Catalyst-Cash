export const FREE_TRANSACTION_PREVIEW_LIMIT = 5;

function transactionTime(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function shouldRefreshTransactionsForTier({ tierId = "free", lastTransactionSyncAt = 0 } = {}) {
  if (tierId !== "free") return true;
  return !Number.isFinite(Number(lastTransactionSyncAt)) || Number(lastTransactionSyncAt) <= 0;
}

export function limitFreeTransactionPreview(payload, limit = FREE_TRANSACTION_PREVIEW_LIMIT) {
  const source = payload && typeof payload === "object" ? payload : {};
  const transactions = Array.isArray(source.transactions) ? source.transactions.filter(Boolean) : [];
  const normalizedLimit = Math.max(0, Math.floor(Number(limit) || 0));
  const sortedTransactions = [...transactions].sort((left, right) => {
    return transactionTime(right?.authorized_date || right?.date) - transactionTime(left?.authorized_date || left?.date);
  });
  const totalTransactions = Math.max(
    transactions.length,
    Number.isFinite(Number(source.total_transactions)) ? Math.max(0, Number(source.total_transactions)) : 0
  );

  return {
    ...source,
    transactions: sortedTransactions.slice(0, normalizedLimit),
    total_transactions: totalTransactions,
    preview_limited: totalTransactions > normalizedLimit,
    preview_limit: normalizedLimit,
  };
}
