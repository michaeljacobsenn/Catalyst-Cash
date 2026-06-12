import { requestImportantAutoBackup } from "../autoBackupSignals.js";
import {
  connectionAccountsOverlap,
  dedupeConnectionAccounts,
  filterIgnoredPlaidConnectionAccounts,
  forgetDisconnectedPlaidItemId,
  forgetIgnoredPlaidAccountsForConnection,
  getConnections,
  getIgnoredPlaidAccounts,
  saveConnections,
} from "./connectionState.js";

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

function filterIgnoredConnectionAccounts(connection = {}, ignoredAccounts = []) {
  const ignored = getIgnoredPlaidAccountIds(connection);
  const locallyFiltered = ignored.size === 0
    ? dedupeConnectionAccounts(connection.accounts || [])
    : dedupeConnectionAccounts(connection.accounts || []).filter(
    account => !ignored.has(normalizePlaidAccountId(account?.plaidAccountId || account?.id))
  );
  return filterIgnoredPlaidConnectionAccounts({ ...connection, accounts: locallyFiltered }, ignoredAccounts);
}

export async function persistConnection(connection, itemId, options = {}) {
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

