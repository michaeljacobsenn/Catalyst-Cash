import { requestImportantAutoBackup } from "../autoBackupSignals.js";
import { log } from "../logger.js";
import {
  getConnections,
  getPreferredFreeConnectionId,
  rememberDisconnectedPlaidItemId,
  rememberIgnoredPlaidAccount,
  saveConnections,
  setPreferredFreeConnectionId,
} from "./connectionState.js";
import { getConnectionPlaidAccountIds } from "./connectionPortfolio.js";
import { API_BASE, fetchPlaidBackend } from "./syncBackend.js";
import { TRANSACTIONS_STORAGE_KEY } from "./transactions.js";
import { db } from "../utils.js";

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

export async function removeConnection(connectionId) {
  const conns = await getConnections();
  const conn = conns.find(c => c.id === connectionId);
  const itemId = String(conn?.id || connectionId || "").trim();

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

export async function purgeBrokenConnections() {
  const conns = await getConnections();
  const broken = conns.filter(c => !c.id);
  if (broken.length > 0) {
    void log.warn(
      "plaid",
      `Purging ${broken.length} broken connection(s): ${broken.map(c => c.institutionName).join(", ")}`
    );
    await saveConnections(conns.filter(c => !broken.includes(c)));
  }
  return broken.length;
}
