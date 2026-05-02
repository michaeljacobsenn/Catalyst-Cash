import { log } from "../logger.js";
import { getSubscriptionState, INSTITUTION_LIMITS, isGatingEnforced } from "../subscription.js";
import { db } from "../utils.js";

const PLAID_STORAGE_KEY = "plaid-connections";
const PLAID_FREE_ACTIVE_CONNECTION_KEY = "plaid-free-active-connection-id";
const PLAID_FREE_ACTIVE_CONNECTION_CHANGED_AT_KEY = "plaid-free-active-connection-changed-at";
const PLAID_DISCONNECTED_ITEM_IDS_KEY = "plaid-disconnected-item-ids";
const MAX_DISCONNECTED_ITEM_IDS = 100;
let loggedDisconnectedStorageSuppression = false;

export const PLAID_MANUAL_SYNC_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  pro: 24 * 60 * 60 * 1000,
};

export const FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS = PLAID_MANUAL_SYNC_COOLDOWNS.free;

function normalizePlaidItemId(value) {
  return String(value || "").trim();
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

function sanitizeConnectionForStorage(connection = {}) {
  const { accessToken: _accessToken, ...rest } = connection;
  return {
    ...rest,
    accounts: dedupeConnectionAccounts(connection.accounts || []),
  };
}

export async function getConnections() {
  const stored = (await db.get(PLAID_STORAGE_KEY)) || [];
  if (!Array.isArray(stored) || stored.length === 0) return [];
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();

  const sanitized = stored.map(sanitizeConnectionForStorage);
  const uniqueConns = [];
  const seenIds = new Set();
  let deduplicated = false;
  let filteredDisconnected = false;

  for (let index = sanitized.length - 1; index >= 0; index -= 1) {
    const connection = sanitized[index];
    if (connection.id && disconnectedItemIds.has(normalizePlaidItemId(connection.id))) {
      filteredDisconnected = true;
      continue;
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

  return uniqueConns;
}

export async function saveConnections(connections) {
  await db.set(PLAID_STORAGE_KEY, (connections || []).map(sanitizeConnectionForStorage));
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
