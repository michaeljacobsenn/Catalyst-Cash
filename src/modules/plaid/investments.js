// Plaid investment holdings sync and merge helpers.

import {
  API_BASE,
  LINK_TOKEN_TIMEOUT_MS,
  SYNC_FORCE_TIMEOUT_MS,
  fetchPlaidBackend,
} from "./syncBackend.js";

function toFiniteMoney(value) {
  if (value == null || value === "") return null;
  const num = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(num) ? num : null;
}

export async function fetchInvestmentHoldings(options = {}) {
  const body = {};
  const itemId = String(options.itemId || options.connectionId || "").trim();
  if (itemId) body.itemId = itemId;
  const rawConnectionIds = Array.isArray(options.connectionIds)
    ? options.connectionIds
    : Array.isArray(options.itemIds)
      ? options.itemIds
      : [];
  const connectionIds = rawConnectionIds
    .map(value => String(value || "").trim())
    .filter(Boolean);
  if (connectionIds.length > 0) body.connectionIds = Array.from(new Set(connectionIds));

  const res = await fetchPlaidBackend(`${API_BASE}/plaid/investments/holdings`, {
    method: "POST",
    body: JSON.stringify(body),
  }, {
    timeoutMs: SYNC_FORCE_TIMEOUT_MS,
    authBootstrapTimeoutMs: LINK_TOKEN_TIMEOUT_MS,
  });
  const payload = await res.clone().json().catch(() => null);
  if (!res.ok) {
    const error = new Error(
      payload?.message || payload?.error || `Investment holdings sync failed: HTTP ${res.status}`
    );
    error.status = res.status;
    error.payload = payload;
    throw error;
  }
  return payload || {};
}

function normalizePlaidSecurityMap(securities = []) {
  const byId = new Map();
  for (const security of Array.isArray(securities) ? securities : []) {
    const id = String(security?.security_id || "").trim();
    if (id) byId.set(id, security);
  }
  return byId;
}

function normalizePlaidInvestmentHolding(holding, security, fallbackTimestamp) {
  const accountId = String(holding?.account_id || "").trim();
  const securityId = String(holding?.security_id || "").trim();
  if (!accountId || !securityId) return null;

  const quantity = toFiniteMoney(holding?.quantity);
  const price = toFiniteMoney(holding?.institution_price ?? security?.close_price);
  const reportedValue = toFiniteMoney(holding?.institution_value);
  const computedValue = quantity != null && price != null ? quantity * price : null;
  const value = reportedValue ?? computedValue;

  return {
    id: `plaid-holding:${accountId}:${securityId}`,
    accountId,
    securityId,
    symbol: security?.ticker_symbol || security?.proxy_security_id || null,
    name: security?.name || security?.ticker_symbol || "Holding",
    type: security?.type || null,
    quantity,
    price,
    value,
    costBasis: toFiniteMoney(holding?.cost_basis),
    isoCurrencyCode: holding?.iso_currency_code || security?.iso_currency_code || null,
    unofficialCurrencyCode: holding?.unofficial_currency_code || security?.unofficial_currency_code || null,
    lastSyncedAt: fallbackTimestamp || null,
  };
}

export function mergeInvestmentHoldingsIntoPlaidInvestments(plaidInvestments = [], holdingsResult = {}) {
  const holdingsByAccount = new Map();
  const syncByAccount = new Map();
  const syncedItems = new Map();
  const unavailableItems = new Map();
  const itemPayloads = holdingsResult?.holdingsByItem || {};

  for (const itemPayload of Object.values(itemPayloads)) {
    if (!itemPayload || typeof itemPayload !== "object") continue;
    const itemId = String(itemPayload.item_id || itemPayload.itemId || itemPayload.item?.item_id || "").trim();
    const securitiesById = normalizePlaidSecurityMap(itemPayload.securities);
    const syncedAt = itemPayload.last_synced_at || itemPayload.lastSyncedAt || holdingsResult.last_synced_at || null;
    if (itemId) {
      syncedItems.set(itemId, {
        syncedAt,
        accountIds: new Set((Array.isArray(itemPayload.accounts) ? itemPayload.accounts : [])
          .map(account => String(account?.account_id || "").trim())
          .filter(Boolean)),
      });
    }
    for (const holding of Array.isArray(itemPayload.holdings) ? itemPayload.holdings : []) {
      const securityId = String(holding?.security_id || "").trim();
      const normalized = normalizePlaidInvestmentHolding(holding, securitiesById.get(securityId), syncedAt);
      if (!normalized) continue;
      const existing = holdingsByAccount.get(normalized.accountId) || [];
      existing.push(normalized);
      holdingsByAccount.set(normalized.accountId, existing);
      if (syncedAt) syncByAccount.set(normalized.accountId, syncedAt);
    }
  }

  for (const item of Array.isArray(holdingsResult?.unavailableItems) ? holdingsResult.unavailableItems : []) {
    const itemId = String(item?.itemId || item?.item_id || "").trim();
    if (!itemId) continue;
    unavailableItems.set(itemId, String(item?.message || item?.reason || "Reconnect this institution to enable investment positions."));
  }

  return (Array.isArray(plaidInvestments) ? plaidInvestments : []).map(investment => {
    const accountId = String(investment?._plaidAccountId || "").trim();
    const connectionId = String(investment?._plaidConnectionId || "").trim();
    if (!accountId) return investment;
    if (!holdingsByAccount.has(accountId)) {
      if (connectionId && unavailableItems.has(connectionId)) {
        return {
          ...investment,
          _plaidHoldingsStatus: "unavailable",
          _plaidHoldingsUnavailableReason: unavailableItems.get(connectionId),
        };
      }
      const syncedItem = connectionId ? syncedItems.get(connectionId) : null;
      if (syncedItem && (!syncedItem.accountIds.size || syncedItem.accountIds.has(accountId))) {
        return {
          ...investment,
          holdings: [],
          _plaidHoldingsStatus: "empty",
          _plaidHoldingsLastSync: syncedItem.syncedAt || investment?._plaidHoldingsLastSync || null,
          _plaidHoldingsUnavailableReason: null,
        };
      }
      return investment;
    }
    const holdings = [...holdingsByAccount.get(accountId)].sort((left, right) => {
      const leftValue = Number(left?.value || 0);
      const rightValue = Number(right?.value || 0);
      return rightValue - leftValue;
    });
    return {
      ...investment,
      holdings,
      _plaidHoldingsStatus: "synced",
      _plaidHoldingsLastSync: syncByAccount.get(accountId) || investment?._plaidHoldingsLastSync || null,
      _plaidHoldingsUnavailableReason: null,
    };
  });
}

