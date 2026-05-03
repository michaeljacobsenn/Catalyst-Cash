import { log } from "../logger.js";
import { getSubscriptionState, INSTITUTION_LIMITS, isGatingEnforced } from "../subscription.js";
import { db } from "../utils.js";

const PLAID_STORAGE_KEY = "plaid-connections";
const PLAID_FREE_ACTIVE_CONNECTION_KEY = "plaid-free-active-connection-id";
const PLAID_FREE_ACTIVE_CONNECTION_CHANGED_AT_KEY = "plaid-free-active-connection-changed-at";
const PLAID_DISCONNECTED_ITEM_IDS_KEY = "plaid-disconnected-item-ids";
const PLAID_IGNORED_ACCOUNTS_KEY = "plaid-ignored-accounts";
const MAX_DISCONNECTED_ITEM_IDS = 100;
const MAX_IGNORED_PLAID_ACCOUNTS = 500;
let loggedDisconnectedStorageSuppression = false;

export const PLAID_MANUAL_SYNC_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  pro: 24 * 60 * 60 * 1000,
};

export const FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS = PLAID_MANUAL_SYNC_COOLDOWNS.free;

function normalizePlaidItemId(value) {
  return String(value || "").trim();
}

function normalizePlaidAccountId(value) {
  return String(value || "").trim();
}

function normalizeComparableText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeAccountMask(value) {
  return String(value || "").replace(/\D/g, "").slice(-4);
}

function normalizeConnectionAccountType(value) {
  return normalizeComparableText(value);
}

function normalizeDisconnectedItemIds(value) {
  const seen = new Set();
  const normalized = [];
  for (const itemId of Array.isArray(value) ? value : []) {
    const id = normalizePlaidItemId(itemId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }
  return normalized.slice(0, MAX_DISCONNECTED_ITEM_IDS);
}

export async function getDisconnectedPlaidItemIds() {
  return new Set(normalizeDisconnectedItemIds(await db.get(PLAID_DISCONNECTED_ITEM_IDS_KEY)));
}

export async function rememberDisconnectedPlaidItemId(itemId) {
  const id = normalizePlaidItemId(itemId);
  if (!id) return [];
  const existing = normalizeDisconnectedItemIds(await db.get(PLAID_DISCONNECTED_ITEM_IDS_KEY));
  const next = [id, ...existing.filter(value => value !== id)].slice(0, MAX_DISCONNECTED_ITEM_IDS);
  await db.set(PLAID_DISCONNECTED_ITEM_IDS_KEY, next);
  return next;
}

export async function forgetDisconnectedPlaidItemId(itemId) {
  const id = normalizePlaidItemId(itemId);
  if (!id) return [];
  const next = normalizeDisconnectedItemIds(await db.get(PLAID_DISCONNECTED_ITEM_IDS_KEY)).filter(value => value !== id);
  if (next.length > 0) {
    await db.set(PLAID_DISCONNECTED_ITEM_IDS_KEY, next);
  } else {
    await db.del(PLAID_DISCONNECTED_ITEM_IDS_KEY);
  }
  return next;
}

async function forgetDisconnectedPlaidItemIds(itemIds = []) {
  const staleIds = new Set(Array.from(itemIds || []).map(normalizePlaidItemId).filter(Boolean));
  if (staleIds.size === 0) return [];
  const next = normalizeDisconnectedItemIds(await db.get(PLAID_DISCONNECTED_ITEM_IDS_KEY))
    .filter(value => !staleIds.has(value));
  if (next.length > 0) {
    await db.set(PLAID_DISCONNECTED_ITEM_IDS_KEY, next);
  } else {
    await db.del(PLAID_DISCONNECTED_ITEM_IDS_KEY);
  }
  return next;
}

function getConnectionIgnoredPlaidAccountIds(connection = {}) {
  return new Set(
    Array.from(connection?._ignoredPlaidAccountIds || [])
      .map(normalizePlaidAccountId)
      .filter(Boolean)
  );
}

function normalizeIgnoredPlaidAccountRecord(value = {}) {
  if (typeof value === "string") {
    const plaidAccountId = normalizePlaidAccountId(value);
    return plaidAccountId ? { plaidAccountId } : null;
  }
  if (!value || typeof value !== "object") return null;

  const plaidAccountId = normalizePlaidAccountId(value.plaidAccountId || value.accountId || value.id);
  const connectionId = normalizePlaidItemId(value.connectionId || value.itemId || value._plaidConnectionId);
  const type = normalizeConnectionAccountType(value.type || value.accountType);
  const subtype = normalizeConnectionAccountType(value.subtype);
  const mask = normalizeAccountMask(value.mask || value.last4);
  const institutionId = normalizeComparableText(value.institutionId);
  const institutionName = normalizeComparableText(value.institutionName || value.institution || value.bank);
  const name = normalizeComparableText(value.name);
  const officialName = normalizeComparableText(value.officialName);

  if (!plaidAccountId && !mask && !name && !officialName) return null;

  return {
    ...(plaidAccountId ? { plaidAccountId } : {}),
    ...(connectionId ? { connectionId } : {}),
    ...(institutionId ? { institutionId } : {}),
    ...(institutionName ? { institutionName } : {}),
    ...(type ? { type } : {}),
    ...(subtype ? { subtype } : {}),
    ...(mask ? { mask } : {}),
    ...(name ? { name } : {}),
    ...(officialName ? { officialName } : {}),
    deletedAt: typeof value.deletedAt === "string" ? value.deletedAt : new Date().toISOString(),
  };
}

function ignoredPlaidAccountKey(record = {}) {
  if (record.plaidAccountId) return `plaid:${record.plaidAccountId}`;
  return [
    "shape",
    record.institutionId || record.institutionName || "",
    record.type || "",
    record.subtype || "",
    record.mask || "",
    record.officialName || record.name || "",
  ].join(":");
}

function buildIgnoredPlaidAccountRecord(account = {}, connection = {}) {
  return normalizeIgnoredPlaidAccountRecord({
    plaidAccountId: account?.plaidAccountId || account?.accountId || account?.id,
    connectionId: connection?.id || account?._plaidConnectionId,
    institutionId: connection?.institutionId || account?.institutionId,
    institutionName: connection?.institutionName || account?.institution || account?.bank,
    type: account?.type,
    subtype: account?.subtype,
    mask: account?.mask || account?.last4,
    name: account?.name,
    officialName: account?.officialName,
    deletedAt: account?.deletedAt,
  });
}

export function doesPlaidAccountMatchIgnoredRecord(account = {}, connection = {}, ignoredRecord = {}) {
  const record = normalizeIgnoredPlaidAccountRecord(ignoredRecord);
  if (!record) return false;

  const accountId = normalizePlaidAccountId(account?.plaidAccountId || account?.accountId || account?.id);
  if (accountId && record.plaidAccountId && accountId === record.plaidAccountId) return true;

  const accountInstitutionId = normalizeComparableText(connection?.institutionId || account?.institutionId);
  const accountInstitutionName = normalizeComparableText(connection?.institutionName || account?.institution || account?.bank);
  const institutionMatches =
    (record.institutionId && accountInstitutionId && record.institutionId === accountInstitutionId) ||
    (record.institutionName && accountInstitutionName && record.institutionName === accountInstitutionName) ||
    (!record.institutionId && !record.institutionName);
  if (!institutionMatches) return false;

  const accountMask = normalizeAccountMask(account?.mask || account?.last4);
  const accountType = normalizeConnectionAccountType(account?.type || account?.accountType);
  const accountSubtype = normalizeConnectionAccountType(account?.subtype);
  if (record.mask && accountMask && record.mask === accountMask) {
    if (record.type && accountType && record.type !== accountType) return false;
    if (record.subtype && accountSubtype && record.subtype !== accountSubtype) return false;
    return true;
  }

  const accountName = normalizeComparableText(account?.name);
  const accountOfficialName = normalizeComparableText(account?.officialName);
  const recordName = record.officialName || record.name;
  if (!recordName || (!accountName && !accountOfficialName)) return false;
  if (record.type && accountType && record.type !== accountType) return false;
  if (record.subtype && accountSubtype && record.subtype !== accountSubtype) return false;
  return recordName === accountName || recordName === accountOfficialName;
}

export function filterIgnoredPlaidConnectionAccounts(connection = {}, ignoredAccounts = []) {
  const connectionIgnoredIds = getConnectionIgnoredPlaidAccountIds(connection);
  const normalizedIgnoredAccounts = (Array.isArray(ignoredAccounts) ? ignoredAccounts : [])
    .map(normalizeIgnoredPlaidAccountRecord)
    .filter(Boolean);

  return dedupeConnectionAccounts(connection.accounts || []).filter((account) => {
    const accountId = normalizePlaidAccountId(account?.plaidAccountId || account?.accountId || account?.id);
    if (accountId && connectionIgnoredIds.has(accountId)) return false;
    return !normalizedIgnoredAccounts.some(record => doesPlaidAccountMatchIgnoredRecord(account, connection, record));
  });
}

export async function getIgnoredPlaidAccounts() {
  const stored = await db.get(PLAID_IGNORED_ACCOUNTS_KEY);
  return (Array.isArray(stored) ? stored : [])
    .map(normalizeIgnoredPlaidAccountRecord)
    .filter(Boolean)
    .slice(0, MAX_IGNORED_PLAID_ACCOUNTS);
}

export async function rememberIgnoredPlaidAccount(account = {}, connection = {}) {
  const nextRecord = buildIgnoredPlaidAccountRecord(account, connection);
  if (!nextRecord) return [];

  const existing = await getIgnoredPlaidAccounts();
  const byKey = new Map();
  for (const record of [nextRecord, ...existing]) {
    const key = ignoredPlaidAccountKey(record);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, record);
  }
  const next = Array.from(byKey.values()).slice(0, MAX_IGNORED_PLAID_ACCOUNTS);
  await db.set(PLAID_IGNORED_ACCOUNTS_KEY, next);
  return next;
}

export async function forgetIgnoredPlaidAccountsForConnection(connection = {}) {
  const accounts = dedupeConnectionAccounts(connection?.accounts || []);
  if (accounts.length === 0) return { next: await getIgnoredPlaidAccounts(), removed: [] };

  const existing = await getIgnoredPlaidAccounts();
  const removed = [];
  const next = existing.filter((record) => {
    const shouldRestore = accounts.some(account =>
      doesPlaidAccountMatchIgnoredRecord(account, connection, record)
    );
    if (shouldRestore) removed.push(record);
    return !shouldRestore;
  });

  if (removed.length === 0) return { next: existing, removed: [] };
  if (next.length > 0) {
    await db.set(PLAID_IGNORED_ACCOUNTS_KEY, next);
  } else {
    await db.del(PLAID_IGNORED_ACCOUNTS_KEY);
  }
  return { next, removed };
}

function accountIdentityKey(account = {}) {
  const plaidId = String(account?.plaidAccountId || account?.id || "").trim();
  if (plaidId) return `plaid:${plaidId}`;

  const type = String(account?.type || "").trim().toLowerCase();
  const subtype = String(account?.subtype || "").trim().toLowerCase();
  const mask = String(account?.mask || "").trim();
  const name = String(account?.officialName || account?.name || "").trim().toLowerCase();
  if (!type && !subtype && !mask && !name) return null;
  return `shape:${type}:${subtype}:${mask}:${name}`;
}

function mergeConnectionAccount(existing = {}, incoming = {}) {
  return {
    ...existing,
    ...incoming,
    linkedCardId: incoming.linkedCardId || existing.linkedCardId || null,
    linkedBankAccountId: incoming.linkedBankAccountId || existing.linkedBankAccountId || null,
    linkedInvestmentId: incoming.linkedInvestmentId || existing.linkedInvestmentId || null,
    balance: incoming.balance ?? existing.balance ?? null,
    liability: incoming.liability ?? existing.liability ?? null,
  };
}

export function dedupeConnectionAccounts(accounts = []) {
  const ordered = [];
  const byKey = new Map();

  for (const account of accounts || []) {
    if (!account) continue;
    const copy = { ...account };
    const key = accountIdentityKey(copy);
    if (!key) {
      ordered.push(copy);
      continue;
    }
    if (!byKey.has(key)) {
      byKey.set(key, copy);
      ordered.push(copy);
      continue;
    }
    const merged = mergeConnectionAccount(byKey.get(key), copy);
    byKey.set(key, merged);
    const index = ordered.findIndex(item => item === byKey.get(key) || accountIdentityKey(item) === key);
    if (index >= 0) ordered[index] = merged;
  }

  return ordered;
}

function accountsLikelyRepresentSamePlaidAccount(left = {}, right = {}) {
  const leftPlaidId = String(left?.plaidAccountId || left?.id || "").trim();
  const rightPlaidId = String(right?.plaidAccountId || right?.id || "").trim();
  if (leftPlaidId && rightPlaidId && leftPlaidId === rightPlaidId) return true;

  const leftMask = String(left?.mask || "").trim();
  const rightMask = String(right?.mask || "").trim();
  if (!leftMask || !rightMask || leftMask !== rightMask) return false;

  const leftType = String(left?.type || "").trim().toLowerCase();
  const rightType = String(right?.type || "").trim().toLowerCase();
  if (leftType && rightType && leftType !== rightType) return false;

  const leftSubtype = String(left?.subtype || "").trim().toLowerCase();
  const rightSubtype = String(right?.subtype || "").trim().toLowerCase();
  if (leftSubtype && rightSubtype && leftSubtype !== rightSubtype) return false;

  return true;
}

export function connectionAccountsOverlap(leftAccounts = [], rightAccounts = []) {
  const left = dedupeConnectionAccounts(leftAccounts || []);
  const right = dedupeConnectionAccounts(rightAccounts || []);
  if (left.length === 0 || right.length === 0) return false;
  return left.some((leftAccount) =>
    right.some((rightAccount) => accountsLikelyRepresentSamePlaidAccount(leftAccount, rightAccount))
  );
}

function sanitizeConnectionForStorage(connection = {}, ignoredAccounts = []) {
  const { accessToken: _accessToken, _ignoredPlaidAccountIds: _ignoredPlaidAccountIds, ...rest } = connection;
  const accountIds = getConnectionIgnoredPlaidAccountIds(connection);
  return {
    ...rest,
    accounts: filterIgnoredPlaidConnectionAccounts(connection, ignoredAccounts),
    ...(accountIds.size > 0 ? { _ignoredPlaidAccountIds: Array.from(accountIds) } : {}),
  };
}

export async function getConnections() {
  const stored = (await db.get(PLAID_STORAGE_KEY)) || [];
  if (!Array.isArray(stored) || stored.length === 0) return [];
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  const ignoredAccounts = await getIgnoredPlaidAccounts();

  const sanitized = stored.map(connection => sanitizeConnectionForStorage(connection, ignoredAccounts));
  const uniqueConns = [];
  const seenIds = new Set();
  const staleDisconnectedItemIds = new Set();
  let deduplicated = false;
  let filteredDisconnected = false;

  for (let index = sanitized.length - 1; index >= 0; index -= 1) {
    const connection = sanitized[index];
    const connectionId = normalizePlaidItemId(connection?.id);
    if (connectionId && disconnectedItemIds.has(connectionId)) {
      if ((connection.accounts || []).length > 0) {
        staleDisconnectedItemIds.add(connectionId);
      } else {
        filteredDisconnected = true;
        continue;
      }
    }
    if (connection.id && seenIds.has(connection.id)) {
      deduplicated = true;
      continue;
    }
    if (connection.id) seenIds.add(connection.id);
    uniqueConns.unshift(connection);
  }

  const hasLegacyTokens = stored.some((connection) => connection && "accessToken" in connection);
  const hasDedupedAccounts = sanitized.some((connection, index) => {
    const originalCount = Array.isArray(stored[index]?.accounts) ? stored[index].accounts.length : 0;
    const nextCount = Array.isArray(connection?.accounts) ? connection.accounts.length : 0;
    return nextCount !== originalCount;
  });
  if (deduplicated || hasLegacyTokens || hasDedupedAccounts || filteredDisconnected) {
    if (deduplicated) void log.warn("plaid", "Cleaned up duplicate connections from local storage.");
    if (filteredDisconnected && !loggedDisconnectedStorageSuppression) {
      loggedDisconnectedStorageSuppression = true;
      void log.info("plaid", "Suppressed disconnected Plaid items from local storage.");
    }
    if (hasDedupedAccounts) void log.warn("plaid", "Cleaned up duplicate Plaid accounts from local connection storage.");
    if (hasLegacyTokens) void log.warn("plaid", "Removed legacy access tokens from local connection storage.");
    await db.set(PLAID_STORAGE_KEY, uniqueConns);
  }
  if (staleDisconnectedItemIds.size > 0) {
    await forgetDisconnectedPlaidItemIds(staleDisconnectedItemIds);
    void log.warn("plaid", "Cleared stale Plaid disconnect markers for locally active connections.");
  }

  return uniqueConns;
}

export async function saveConnections(connections) {
  const ignoredAccounts = await getIgnoredPlaidAccounts();
  const sanitized = (connections || []).map(connection => sanitizeConnectionForStorage(connection, ignoredAccounts));
  await forgetDisconnectedPlaidItemIds(
    sanitized
      .filter(connection => (connection?.accounts || []).length > 0)
      .map(connection => connection?.id)
  );
  await db.set(PLAID_STORAGE_KEY, sanitized);
}

function sortConnectionsForPriority(connections = []) {
  return [...connections].sort((left, right) => {
    const leftReconnect = left?._needsReconnect ? 1 : 0;
    const rightReconnect = right?._needsReconnect ? 1 : 0;
    if (leftReconnect !== rightReconnect) return leftReconnect - rightReconnect;

    const leftLastSync = left?.lastSync ? new Date(left.lastSync).getTime() : 0;
    const rightLastSync = right?.lastSync ? new Date(right.lastSync).getTime() : 0;
    if (leftLastSync !== rightLastSync) return rightLastSync - leftLastSync;

    return String(left?.institutionName || "").localeCompare(String(right?.institutionName || ""));
  });
}

function choosePreferredFreeConnectionId(connections = [], preferredId = null) {
  const viableConnections = sortConnectionsForPriority((connections || []).filter((connection) => connection?.id));
  if (viableConnections.length === 0) return null;

  if (preferredId && viableConnections.some((connection) => connection.id === preferredId)) {
    return preferredId;
  }

  return viableConnections[0]?.id || null;
}

export function getPreferredFreeConnectionSwitchCooldownRemaining(lastChangedAt, now = Date.now()) {
  if (!lastChangedAt) return 0;
  const changedAtMs = new Date(lastChangedAt).getTime();
  if (!Number.isFinite(changedAtMs)) return 0;
  return Math.max(0, FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS - (now - changedAtMs));
}

export function shouldEnforcePreferredFreeConnectionSwitchCooldown({
  gatingEnforced = false,
  tier = "free",
  connectionCount = 0,
  limit = INSTITUTION_LIMITS.free,
} = {}) {
  return Boolean(gatingEnforced && tier === "free" && Number.isFinite(limit) && connectionCount > limit);
}

function formatPlaidCooldownDuration(ms) {
  const minsLeft = Math.max(1, Math.ceil(ms / 60000));
  const hoursLeft = Math.floor(minsLeft / 60);
  const daysLeft = Math.floor(hoursLeft / 24);

  if (daysLeft > 0) {
    return `${daysLeft} day${daysLeft > 1 ? "s" : ""} ${hoursLeft % 24}h`;
  }
  if (hoursLeft > 0) {
    return `${hoursLeft}h ${minsLeft % 60}m`;
  }
  return `${minsLeft} min`;
}

async function getPreferredFreeConnectionChangedAt() {
  return (await db.get(PLAID_FREE_ACTIVE_CONNECTION_CHANGED_AT_KEY)) || null;
}

export async function getPreferredFreeConnectionId() {
  return (await db.get(PLAID_FREE_ACTIVE_CONNECTION_KEY)) || null;
}

export async function setPreferredFreeConnectionId(connectionId, options = {}) {
  const force = options.force === true;
  const normalizedId = String(connectionId || "").trim() || null;
  const currentId = await getPreferredFreeConnectionId();

  if (!force && normalizedId && currentId && normalizedId !== currentId) {
    const subscriptionState = await getSubscriptionState();
    const connections = await getConnections();
    const shouldEnforceCooldown = shouldEnforcePreferredFreeConnectionSwitchCooldown({
      gatingEnforced: isGatingEnforced(),
      tier: subscriptionState?.tier || "free",
      connectionCount: connections.length,
      limit: INSTITUTION_LIMITS[subscriptionState?.tier] || INSTITUTION_LIMITS.free,
    });

    if (shouldEnforceCooldown) {
      const lastChangedAt = await getPreferredFreeConnectionChangedAt();
      const remainingMs = getPreferredFreeConnectionSwitchCooldownRemaining(lastChangedAt);
      if (remainingMs > 0) {
        throw new Error(`You can switch your active live bank again in ${formatPlaidCooldownDuration(remainingMs)}.`);
      }
    }
  }

  await db.set(PLAID_FREE_ACTIVE_CONNECTION_KEY, normalizedId);

  if (!normalizedId) {
    await db.del(PLAID_FREE_ACTIVE_CONNECTION_CHANGED_AT_KEY);
  } else if (!force && normalizedId !== currentId) {
    await db.set(PLAID_FREE_ACTIVE_CONNECTION_CHANGED_AT_KEY, new Date().toISOString());
  }

  return normalizedId;
}

export function resolvePlaidConnectionAccessState(
  connections = [],
  {
    gatingEnforced = false,
    tier = "free",
    limit = INSTITUTION_LIMITS.free,
    preferredId = null,
  } = {}
) {
  const activeConnectionId =
    gatingEnforced && tier === "free" ? choosePreferredFreeConnectionId(connections, preferredId) : null;

  const nextConnections = connections.map((connection) => {
    const shouldPause =
      gatingEnforced &&
      tier === "free" &&
      limit !== Infinity &&
      connections.length > limit &&
      connection?.id &&
      connection.id !== activeConnectionId;

    return {
      ...connection,
      _freeTierPaused: shouldPause,
    };
  });

  const pausedConnectionIds = nextConnections
    .filter((connection) => connection?._freeTierPaused)
    .map((connection) => String(connection.id || "").trim())
    .filter(Boolean);

  const syncableConnections = nextConnections.filter((connection) => !connection?._freeTierPaused);
  const syncableConnectionIds = syncableConnections
    .map((connection) => String(connection.id || "").trim())
    .filter(Boolean);

  return {
    nextConnections,
    pausedConnectionIds,
    syncableConnections,
    syncableConnectionIds,
    activeFreeConnectionId:
      gatingEnforced && tier === "free" && activeConnectionId ? activeConnectionId : null,
    connectionsChanged:
      nextConnections.length !== connections.length ||
      nextConnections.some(
        (connection, index) =>
          Boolean(connection?._freeTierPaused) !== Boolean(connections[index]?._freeTierPaused)
      ),
  };
}
