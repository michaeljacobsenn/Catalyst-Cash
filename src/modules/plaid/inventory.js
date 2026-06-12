import { log } from "../logger.js";
import { getSubscriptionState, INSTITUTION_LIMITS, isGatingEnforced } from "../subscription.js";
import { API_BASE, fetchPlaidBackend } from "./syncBackend.js";
import { deriveConnectionInventoryFromPortfolio, reconcileHealthyPlaidPortfolioLinks } from "./inventoryRepair.js";
import {
  getConnections,
  getDisconnectedPlaidItemIds,
  getPreferredFreeConnectionId,
  resolvePlaidConnectionAccessState,
  saveConnections,
  setPreferredFreeConnectionId,
} from "./connectionState.js";
import {
  materializeManualFallbackForConnections,
  removeDisconnectedPlaidPortfolioRecords,
} from "./connectionPortfolio.js";

const INSTITUTION_ALIASES = {
  "american express": "American Express",
  "american express card": "American Express",
  amex: "American Express",
  "bank of america": "Bank of America",
  barclays: "Barclays",
  "barclays bank": "Barclays",
  "barclays - cards": "Barclays",
  "barclays card": "Barclays",
  "barclays cards": "Barclays",
  "barclays us": "Barclays",
  "barclays bank delaware": "Barclays",
  "capital one": "Capital One",
  "capital one 360": "Capital One",
  "capital one checking": "Capital One",
  "capital one savings": "Capital One",
  "360 checking": "Capital One",
  "360 savings": "Capital One",
  "360 performance savings": "Capital One",
  chase: "Chase",
  "jpmorgan chase": "Chase",
  "chase bank": "Chase",
  citibank: "Citi",
  citi: "Citi",
  "citi cards": "Citi",
  "citibank online": "Citi",
  "citibank na": "Citi",
  "citicards": "Citi",
  "citi retail services": "Citi",
  discover: "Discover",
  "discover bank": "Discover",
  "discover financial": "Discover",
  fnbo: "FNBO",
  "first national bank of omaha": "FNBO",
  "goldman sachs": "Goldman Sachs",
  "marcus by goldman sachs": "Goldman Sachs",
  "goldman sachs bank usa": "Goldman Sachs",
  hsbc: "HSBC",
  "hsbc bank": "HSBC",
  "navy federal": "Navy Federal",
  "navy federal credit union": "Navy Federal",
  penfed: "PenFed",
  "pentagon federal credit union": "PenFed",
  "penfed credit union": "PenFed",
  synchrony: "Synchrony",
  "synchrony bank": "Synchrony",
  "synchrony financial": "Synchrony",
  "td bank": "TD Bank",
  "td bank na": "TD Bank",
  "us bank": "US Bank",
  "u.s. bank": "US Bank",
  "us bank na": "US Bank",
  usaa: "USAA",
  "usaa savings bank": "USAA",
  "usaa federal savings bank": "USAA",
  "wells fargo": "Wells Fargo",
  "wells fargo bank": "Wells Fargo",
  ally: "Ally",
  "ally bank": "Ally",
  "ally financial": "Ally",
};

function normalizeInstitution(plaidName) {
  if (!plaidName) return null;
  const lower = plaidName.toLowerCase().trim();

  // Exact match
  if (INSTITUTION_ALIASES[lower]) return INSTITUTION_ALIASES[lower];

  // Fuzzy fallback: strip common Plaid suffixes and try again
  const stripped = lower
    .replace(/\s*-\s*(cards?|online|banking|credit|na|bank)$/i, "")
    .replace(/\s+(credit union|bank|na|financial|card services?|savings bank|online)$/i, "")
    .trim();
  if (stripped !== lower && INSTITUTION_ALIASES[stripped]) return INSTITUTION_ALIASES[stripped];

  // Last resort: check if any alias key is a prefix of the Plaid name
  for (const [alias, canonical] of Object.entries(INSTITUTION_ALIASES)) {
    if (lower.startsWith(alias + " ") || lower.startsWith(alias + "-")) return canonical;
  }

  return plaidName;
}

function mergeLocalConnectionInventoryRows(connections = []) {
  const grouped = new Map();
  const groupedKeysByName = new Map();

  for (const connection of Array.isArray(connections) ? connections : []) {
    if (!connection?.id) continue;
    const idKey = `id:${String(connection.id)}`;
    const nameKey = normalizeConnectionInstitutionKey(connection);
    const targetKey = grouped.has(idKey) ? idKey : (nameKey ? groupedKeysByName.get(nameKey) : undefined) || idKey;
    const existing = grouped.get(targetKey);

    if (!existing) {
      grouped.set(targetKey, {
        ...connection,
        accounts: mergeConnectionAccountRows(connection.accounts, []),
      });
      if (nameKey) groupedKeysByName.set(nameKey, targetKey);
      continue;
    }

    const keepExistingIdentity = Boolean(existing?._serverOnly && !connection?._serverOnly);
    const primary = keepExistingIdentity ? existing : connection;
    const secondary = keepExistingIdentity ? connection : existing;
    grouped.set(targetKey, {
      ...primary,
      institutionName: primary.institutionName || secondary.institutionName,
      institutionId: primary.institutionId || secondary.institutionId || null,
      institutionLogo: primary.institutionLogo || secondary.institutionLogo || null,
      accounts: mergeConnectionAccountRows(existing.accounts, connection.accounts),
      _needsReconnect: Boolean(existing._needsReconnect || connection._needsReconnect),
      _pendingSync: Boolean(existing._pendingSync || connection._pendingSync),
      _serverOnly: Boolean(existing._serverOnly && connection._serverOnly),
      _serverItemError: existing._serverItemError || connection._serverItemError || null,
    });
    if (nameKey) groupedKeysByName.set(nameKey, targetKey);
  }

  return Array.from(grouped.values());
}

export async function reconcilePlaidConnectionAccess(cards = [], bankAccounts = [], options = {}) {
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  const baseConnections = await getConnections();
  const trustedConnectionIds = new Set(
    (Array.isArray(baseConnections) ? baseConnections : [])
      .map(connection => String(connection?.id || "").trim())
      .filter(Boolean)
  );
  const derivedConnections = deriveConnectionInventoryFromPortfolio(
    cards,
    bankAccounts,
    options?.plaidInvestments || []
  ).filter(connection => !disconnectedItemIds.has(String(connection?.id || "").trim()));
  const localConnections = mergeLocalConnectionInventoryRows([...baseConnections, ...derivedConnections]);
  const inventoryState = options?.includeServerInventory
    ? await syncServerPlaidItemInventory(localConnections)
    : { connections: localConnections };
  const connections = inventoryState.connections;
  const subscriptionState = await getSubscriptionState();
  const gatingEnforced = isGatingEnforced();
  const limit = gatingEnforced ? (INSTITUTION_LIMITS[subscriptionState?.tier] || INSTITUTION_LIMITS.free) : Infinity;
  const preferredId = await getPreferredFreeConnectionId();
  const {
    activeFreeConnectionId,
    connectionsChanged,
    nextConnections,
    pausedConnectionIds,
    syncableConnectionIds,
    syncableConnections,
  } = resolvePlaidConnectionAccessState(connections, {
    gatingEnforced,
    tier: subscriptionState?.tier || "free",
    limit,
    preferredId,
  });

  if (connectionsChanged) {
    await saveConnections(nextConnections);
  }

  if (activeFreeConnectionId !== preferredId) {
    await setPreferredFreeConnectionId(activeFreeConnectionId, { force: true });
  }

  const nonCardDebts = options?.nonCardDebts || [];
  const disconnectedCleanupState =
    disconnectedItemIds.size > 0
      ? removeDisconnectedPlaidPortfolioRecords(cards, bankAccounts, options?.plaidInvestments || [], Array.from(disconnectedItemIds), {
          removeDetachedManualFallbacks: true,
          nonCardDebts,
        })
      : {
          updatedCards: cards,
          updatedBankAccounts: bankAccounts,
          updatedPlaidInvestments: options?.plaidInvestments || [],
          updatedNonCardDebts: nonCardDebts,
          cardsChanged: false,
          bankAccountsChanged: false,
          plaidInvestmentsChanged: false,
          nonCardDebtsChanged: false,
        };

  const fallbackState =
    pausedConnectionIds.length > 0
      ? materializeManualFallbackForConnections(disconnectedCleanupState.updatedCards, disconnectedCleanupState.updatedBankAccounts, pausedConnectionIds, {
          keepLinkMetadata: true,
          nonCardDebts: disconnectedCleanupState.updatedNonCardDebts,
        })
      : {
          updatedCards: disconnectedCleanupState.updatedCards,
          updatedBankAccounts: disconnectedCleanupState.updatedBankAccounts,
          updatedNonCardDebts: disconnectedCleanupState.updatedNonCardDebts,
          cardsChanged: disconnectedCleanupState.cardsChanged,
          bankAccountsChanged: disconnectedCleanupState.bankAccountsChanged,
          nonCardDebtsChanged: disconnectedCleanupState.nonCardDebtsChanged,
          changed: disconnectedCleanupState.cardsChanged || disconnectedCleanupState.bankAccountsChanged || disconnectedCleanupState.nonCardDebtsChanged,
      };

  const repairState = reconcileHealthyPlaidPortfolioLinks(
    nextConnections,
    fallbackState.updatedCards,
    fallbackState.updatedBankAccounts,
    disconnectedCleanupState.updatedPlaidInvestments,
    { trustedConnectionIds }
  );

  if (repairState.connectionsChanged) {
    await saveConnections(repairState.updatedConnections);
  }

  return {
    connections: repairState.updatedConnections,
    syncableConnections,
    syncableConnectionIds,
    pausedConnectionIds,
    activeFreeConnectionId,
    updatedCards: repairState.updatedCards,
    updatedBankAccounts: repairState.updatedBankAccounts,
    updatedPlaidInvestments: repairState.updatedPlaidInvestments,
    updatedNonCardDebts: fallbackState.updatedNonCardDebts,
    cardsChanged: repairState.cardsChanged || fallbackState.cardsChanged || disconnectedCleanupState.cardsChanged,
    bankAccountsChanged: repairState.bankAccountsChanged || fallbackState.bankAccountsChanged || disconnectedCleanupState.bankAccountsChanged,
    plaidInvestmentsChanged: repairState.plaidInvestmentsChanged || disconnectedCleanupState.plaidInvestmentsChanged,
    nonCardDebtsChanged: fallbackState.nonCardDebtsChanged || disconnectedCleanupState.nonCardDebtsChanged || false,
    repairedPortfolioLinks: repairState.repairedCount,
  };
}

export async function fetchServerPlaidItems() {
  const res = await fetchPlaidBackend(`${API_BASE}/plaid/items`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Plaid item inventory failed: ${text || `HTTP ${res.status}`}`);
  }
  return res.json();
}

function buildServerOnlyConnection(item) {
  const needsReconnect = Boolean(item?.error);
  return {
    id: item.itemId,
    institutionName: item.institutionName || "Bank connection",
    institutionId: item.institutionId || null,
    institutionLogo: null,
    accounts: [],
    _needsReconnect: needsReconnect,
    _pendingSync: !needsReconnect,
    _serverOnly: true,
    _serverBacked: true,
    _serverItemError: item.error || null,
  };
}

function mergeServerInventoryIntoLocalConnection(connection, item) {
  if (!item) return connection;
  const needsReconnect = Boolean(item.error);
  const hasLocalAccounts = Array.isArray(connection?.accounts) && connection.accounts.length > 0;
  const remainsServerOnly = Boolean(connection?._serverOnly && !hasLocalAccounts);
  return {
    ...connection,
    institutionName: connection?.institutionName || item.institutionName || "Bank connection",
    institutionId: connection?.institutionId || item.institutionId || null,
    _needsReconnect: needsReconnect,
    _serverItemError: item.error || null,
    _pendingSync: needsReconnect ? false : Boolean(connection?._pendingSync || remainsServerOnly),
    _serverOnly: remainsServerOnly,
    _serverBacked: true,
  };
}

function normalizeConnectionInstitutionKey(value) {
  const normalized = normalizeInstitution(value?.institutionName || value?.name || "");
  const key = String(normalized || value?.institutionName || value?.name || "")
    .trim()
    .toLowerCase()
    .replace(/\s*-\s*(cards?|online|banking|credit|na|bank)$/i, "")
    .replace(/\s+(credit union|bank|na|financial|card services?|savings bank|online)$/i, "")
    .replace(/\s+/g, " ");
  return key;
}

function mergeConnectionAccountRows(left = [], right = []) {
  const seen = new Set();
  const merged = [];
  for (const account of [...(left || []), ...(right || [])]) {
    const key = String(account?.plaidAccountId || account?.id || "").trim() || JSON.stringify(account || {});
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(account);
  }
  return merged;
}

export function mergeServerPlaidItemInventory(localConnections = [], serverItems = []) {
  const filteredServerItems = (Array.isArray(serverItems) ? serverItems : []).filter(item => item?.itemId);
  const local = Array.isArray(localConnections) ? localConnections.filter(Boolean) : [];
  const localById = new Map(local.map(connection => [String(connection?.id || ""), connection]).filter(([id]) => id));
  const consumedLocalIds = new Set();
  const nextConnections = [];

  for (const item of filteredServerItems) {
    const itemId = String(item.itemId);
    let localMatch = localById.get(itemId);

    if (!localMatch) {
      const itemNameKey = normalizeConnectionInstitutionKey(item);
      localMatch = local.find(connection => {
        const connectionId = String(connection?.id || "");
        if (!connectionId || consumedLocalIds.has(connectionId) || connection?._serverOnly) return false;
        return itemNameKey && normalizeConnectionInstitutionKey(connection) === itemNameKey;
      });
    }

    if (localMatch) {
      const localId = String(localMatch.id || "");
      if (localId) consumedLocalIds.add(localId);
      const baseConnection = localId && localId !== itemId
        ? {
            ...localMatch,
            id: itemId,
            _previousPlaidConnectionIds: Array.from(new Set([
              ...(Array.isArray(localMatch._previousPlaidConnectionIds) ? localMatch._previousPlaidConnectionIds : []),
              localId,
            ].filter(Boolean))),
          }
        : localMatch;
      const mergedConnection = mergeServerInventoryIntoLocalConnection(baseConnection, item);
      nextConnections.push({
        ...mergedConnection,
        accounts: mergeConnectionAccountRows(localMatch.accounts, mergedConnection.accounts),
      });
    } else {
      nextConnections.push(buildServerOnlyConnection(item));
    }
  }

  for (const connection of local) {
    const id = String(connection?.id || "");
    if (!id || consumedLocalIds.has(id)) continue;
    if (connection?._serverOnly) continue;
    nextConnections.push(connection);
  }

  return nextConnections;
}

export function filterDisconnectedPlaidServerItems(serverItems = [], disconnectedItemIds = new Set()) {
  const ids = disconnectedItemIds instanceof Set ? disconnectedItemIds : new Set(disconnectedItemIds || []);
  return (Array.isArray(serverItems) ? serverItems : []).filter(item => {
    const itemId = String(item?.itemId || "").trim();
    return itemId && !ids.has(itemId);
  });
}

function didConnectionInventoryChange(left, right) {
  return JSON.stringify(left || null) !== JSON.stringify(right || null);
}

export async function syncServerPlaidItemInventory(existingConnections = null) {
  const localConnections = Array.isArray(existingConnections) ? existingConnections : await getConnections();
  try {
    const inventory = await fetchServerPlaidItems();
    const disconnectedItemIds = await getDisconnectedPlaidItemIds();
    const rawServerItems = Array.isArray(inventory?.items) ? inventory.items.filter(item => item?.itemId) : [];
    const serverItems = filterDisconnectedPlaidServerItems(rawServerItems, disconnectedItemIds);
    const nextConnections = mergeServerPlaidItemInventory(localConnections, serverItems);
    const hiddenItems = nextConnections.filter(connection => connection?._serverOnly);
    const changed =
      nextConnections.length !== localConnections.length ||
      nextConnections.some((connection, index) => didConnectionInventoryChange(connection, localConnections[index]));
    if (changed) await saveConnections(nextConnections);
    return {
      connections: nextConnections,
      serverItemCount: serverItems.length,
      suppressedServerItemCount: rawServerItems.length - serverItems.length,
      hiddenItemCount: hiddenItems.length,
      hiddenItems,
      changed,
    };
  } catch (error) {
    void log.warn("plaid", "Could not reconcile server Plaid items", {
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      connections: localConnections,
      serverItemCount: localConnections.length,
      hiddenItemCount: 0,
      hiddenItems: [],
      changed: false,
      error,
    };
  }
}


export { deriveConnectionInventoryFromPortfolio, reconcileHealthyPlaidPortfolioLinks } from "./inventoryRepair.js";
