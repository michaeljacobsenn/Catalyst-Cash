const DEFAULT_RETENTION_DAYS = 395;

function normalizeId(value) {
  return String(value || "").trim();
}
function dateKey(value) {
  const raw = normalizeId(value);
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

function timestamp(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function scopeFor(transaction, accountItemMap) {
  const itemId = normalizeId(transaction?.itemId || transaction?.item_id || transaction?._plaidConnectionId);
  if (itemId) return itemId;
  const accountId = normalizeId(transaction?.accountId || transaction?.account_id);
  return accountId ? normalizeId(accountItemMap.get(accountId)) : "";
}

function retentionCutoff(retentionDays, now) {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - retentionDays);
  return cutoff.toISOString().slice(0, 10);
}

export function buildTransactionAccountItemMap(connections = []) {
  const result = new Map();
  for (const connection of Array.isArray(connections) ? connections : []) {
    const itemId = normalizeId(connection?.id || connection?.itemId);
    if (!itemId) continue;
    for (const account of Array.isArray(connection?.accounts) ? connection.accounts : []) {
      const accountId = normalizeId(account?.plaidAccountId || account?.accountId || account?.id);
      if (accountId) result.set(accountId, itemId);
    }
  }
  return result;
}

export function reconcileTransactionSnapshot(previous = [], incoming = [], options = {}) {
  const snapshot = options.snapshot && typeof options.snapshot === "object" ? options.snapshot : null;
  const previousSnapshot = options.previousSnapshot && typeof options.previousSnapshot === "object"
    ? options.previousSnapshot
    : null;
  const accountItemMap = options.accountItemMap instanceof Map ? options.accountItemMap : new Map();
  const completeItemIds = new Set(
    snapshot?.kind === "full"
      ? Array.from(snapshot.completeItemIds || []).map(normalizeId).filter(Boolean)
      : []
  );
  const stale = Boolean(
    snapshot?.lastSyncedAt &&
    previousSnapshot?.lastSyncedAt &&
    timestamp(snapshot.lastSyncedAt) < timestamp(previousSnapshot.lastSyncedAt)
  );
  const authoritative = snapshot?.kind === "full" && completeItemIds.size > 0 && !stale;
  const byId = new Map();

  for (const transaction of Array.isArray(previous) ? previous : []) {
    const id = normalizeId(transaction?.id || transaction?.transaction_id);
    if (!id) continue;
    const provenScope = completeItemIds.has(scopeFor(transaction, accountItemMap));
    if (authoritative && provenScope) continue;
    byId.set(id, transaction);
  }

  for (const transaction of Array.isArray(incoming) ? incoming : []) {
    const id = normalizeId(transaction?.id || transaction?.transaction_id);
    if (!id) continue;
    byId.set(id, { ...(byId.get(id) || {}), ...transaction });
  }

  const pendingReplacements = [];
  for (const transaction of byId.values()) {
    const postedId = normalizeId(transaction?.id || transaction?.transaction_id);
    const pendingId = normalizeId(transaction?.pendingTransactionId || transaction?.pending_transaction_id);
    if (!postedId || !pendingId || transaction?.pending === true || postedId === pendingId) continue;
    pendingReplacements.push({ pendingId, postedId });
    byId.delete(pendingId);
  }

  const retentionDays = Number.isFinite(options.retentionDays)
    ? Math.max(1, Number(options.retentionDays))
    : DEFAULT_RETENTION_DAYS;
  const cutoff = retentionCutoff(retentionDays, options.now instanceof Date ? options.now : new Date());
  const data = [...byId.values()]
    .filter((transaction) => {
      const transactionDate = dateKey(transaction?.date || transaction?.authorized_date);
      return !transactionDate || transactionDate >= cutoff;
    })
    .sort((left, right) => dateKey(right?.date).localeCompare(dateKey(left?.date)));

  const retainedIds = new Set(data.map((transaction) => normalizeId(transaction?.id || transaction?.transaction_id)));
  const previousIds = new Set(
    (Array.isArray(previous) ? previous : [])
      .map((transaction) => normalizeId(transaction?.id || transaction?.transaction_id))
      .filter(Boolean)
  );

  return {
    data,
    authoritative,
    stale,
    pendingReplacements,
    removedIds: [...previousIds].filter((id) => !retainedIds.has(id)),
  };
}
