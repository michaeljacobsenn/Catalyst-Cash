import { parseStoredJson } from "./json.js";
import { workerLog } from "./observability.js";
import { fetchPlaidJson, syncTransactionsForItem, writeSyncRow } from "./plaidSync.js";
import { recordPlaidUsageAttributionDaily } from "./plaidRoi.js";
import { getPlaidActionTimestamp, markPlaidAction } from "./plaidCooldowns.js";

export function hasPlaidBalancesPayload(payload = null) {
  return Array.isArray(payload?.accounts) && payload.accounts.length > 0;
}





export function hasPlaidTransactionsPayload(payload = null) {
  return Array.isArray(payload?.transactions) && payload.transactions.length > 0;
}





export function hasPlaidLiabilitiesPayload(payload = null) {
  const liabilities = payload?.liabilities;
  if (!liabilities || typeof liabilities !== "object") return false;
  return Object.values(liabilities).some((value) =>
    Array.isArray(value) ? value.length > 0 : Boolean(value && Object.keys(value).length > 0)
  );
}





export function hasLiabilityEligibleAccounts(payload = null) {
  return Array.isArray(payload?.accounts) && payload.accounts.some((account) => {
    const type = String(account?.type || "").toLowerCase();
    return type === "credit" || type === "loan";
  });
}





export function getPlaidDatasetAction(dataset) {
  return `dataset-${dataset}`;
}





export function bucketPlaidAttributionAccountCount(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === 0) return "0";
  if (safeCount === 1) return "1";
  if (safeCount <= 3) return "2-3";
  if (safeCount <= 7) return "4-7";
  return "8+";
}





export function getPlaidAttributionAccountBucket(result = {}) {
  const accounts = Array.isArray(result?.balancesPayload?.accounts) ? result.balancesPayload.accounts : null;
  return accounts ? bucketPlaidAttributionAccountCount(accounts.length) : "unknown";
}





export function getPlaidAttributionDatasets(result = {}) {
  const datasets = [];
  if (result?.balancesRefreshed) datasets.push("balances");
  if (result?.transactionsRefreshed) datasets.push("transactions");
  if (result?.liabilitiesRefreshed) datasets.push("liabilities");
  return datasets;
}





export function recordPlaidUsageAttributionBestEffort(ctx, env, {
  tier,
  source,
  result,
  itemCount = 1,
  accountCountBucket,
} = {}) {
  if (!env?.DB) return;
  const datasets = getPlaidAttributionDatasets(result);
  if (!datasets.length) return;

  const task = recordPlaidUsageAttributionDaily(env.DB, {
    tier: tier || "unknown",
    source,
    datasets,
    callCount: 1,
    itemCount,
    accountCountBucket: accountCountBucket || getPlaidAttributionAccountBucket(result),
  }).catch((error) => {
    workerLog(env, "warn", "plaid-roi", "Plaid usage attribution write failed", { error });
  });
  if (ctx?.waitUntil) ctx.waitUntil(task);
  else void task;
}





export async function getPlaidDatasetTimestamp(db, userId, itemId, dataset, syncRow = null) {
  const metaTimestamp = await getPlaidActionTimestamp(db, userId, getPlaidDatasetAction(dataset), itemId);
  if (metaTimestamp > 0) return metaTimestamp;

  if (!syncRow?.last_synced_at) return 0;
  const payload = parseStoredJson(syncRow?.[`${dataset}_json`], {});
  const hasPayload =
    dataset === "balances"
      ? hasPlaidBalancesPayload(payload)
      : dataset === "transactions"
        ? hasPlaidTransactionsPayload(payload)
        : hasPlaidLiabilitiesPayload(payload);
  if (!hasPayload) return 0;

  const fallbackTimestamp = new Date(`${syncRow.last_synced_at}Z`).getTime();
  return Number.isFinite(fallbackTimestamp) ? fallbackTimestamp : 0;
}





export async function markPlaidDatasetTimestamp(db, userId, itemId, dataset) {
  await markPlaidAction(db, userId, getPlaidDatasetAction(dataset), itemId);
}





export function extractPlaidProviderError(error) {
  const rawMessage = error instanceof Error ? error.message : String(error || "");
  const jsonStart = rawMessage.indexOf("{");
  let parsed = null;

  if (jsonStart >= 0) {
    const jsonCandidate = rawMessage.slice(jsonStart);
    try {
      parsed = JSON.parse(jsonCandidate);
    } catch {
      parsed = null;
    }
  }

  const errorCode = String(parsed?.error_code || parsed?.errorCode || "").trim() || null;
  const errorType = String(parsed?.error_type || parsed?.errorType || "").trim() || null;
  const displayMessage =
    String(parsed?.display_message || parsed?.displayMessage || parsed?.error_message || parsed?.errorMessage || "").trim() || null;

  const reconnectRequiredCodes = new Set([
    "ITEM_LOGIN_REQUIRED",
    "INVALID_ACCESS_TOKEN",
    "ACCESS_NOT_GRANTED",
    "USER_PERMISSION_REVOKED",
    "NO_AUTH_ACCOUNTS",
    "ITEM_LOCKED",
  ]);

  return {
    rawMessage,
    errorCode,
    errorType,
    displayMessage,
    reconnectRequired: Boolean(errorCode && reconnectRequiredCodes.has(errorCode)),
  };
}





export async function refreshPlaidItemCache({
  db,
  userId,
  itemId,
  accessToken,
  plaidDomain,
  env,
  existingRow = null,
  refreshBalances = false,
  refreshTransactions = false,
  refreshLiabilities = false,
  ignoreTransactionErrors = false,
}) {
  const existingBalances = parseStoredJson(existingRow?.balances_json, {});
  const existingLiabilities = parseStoredJson(existingRow?.liabilities_json, {});
  const existingTransactions = parseStoredJson(existingRow?.transactions_json, {});

  let balancesPayload = existingBalances;
  let liabilitiesPayload = existingLiabilities;
  let transactionsPayload = existingTransactions;

  let balancesRefreshed = false;
  let transactionsRefreshed = false;
  let liabilitiesRefreshed = false;

  const needsBalanceFetchForLiabilities =
    refreshLiabilities &&
    !refreshBalances &&
    !hasPlaidBalancesPayload(existingBalances);

  if (refreshBalances || needsBalanceFetchForLiabilities) {
    balancesPayload = await fetchPlaidJson(plaidDomain, "/accounts/get", env, {
      access_token: accessToken,
    });
    balancesRefreshed = refreshBalances || needsBalanceFetchForLiabilities;
  }

  if (refreshTransactions) {
    try {
      const { mergedTransactions } = await syncTransactionsForItem({
        db,
        userId,
        itemId,
        accessToken,
        plaidDomain,
        env,
      });
      transactionsPayload = mergedTransactions;
      transactionsRefreshed = true;
    } catch (error) {
      if (!ignoreTransactionErrors) throw error;
      workerLog(env, "warn", "plaid-sync", "Transaction refresh failed; preserved existing ledger cache", {
        error,
        itemId,
      });
    }
  }

  if (refreshLiabilities && hasLiabilityEligibleAccounts(balancesPayload)) {
    liabilitiesPayload = await fetchPlaidJson(plaidDomain, "/liabilities/get", env, {
      access_token: accessToken,
    });
    liabilitiesRefreshed = true;
  }

  if (balancesRefreshed || transactionsRefreshed || liabilitiesRefreshed) {
    await writeSyncRow(db, userId, itemId, {
      balancesJson: JSON.stringify(balancesPayload),
      liabilitiesJson: JSON.stringify(liabilitiesPayload),
      transactionsJson: JSON.stringify(transactionsPayload),
    });
  }

  const timestampUpdates = [];
  if (balancesRefreshed) timestampUpdates.push(markPlaidDatasetTimestamp(db, userId, itemId, "balances"));
  if (transactionsRefreshed) timestampUpdates.push(markPlaidDatasetTimestamp(db, userId, itemId, "transactions"));
  if (liabilitiesRefreshed) timestampUpdates.push(markPlaidDatasetTimestamp(db, userId, itemId, "liabilities"));
  await Promise.all(timestampUpdates);

  return {
    balancesRefreshed,
    transactionsRefreshed,
    liabilitiesRefreshed,
    balancesPayload,
    liabilitiesPayload,
    transactionsPayload,
  };
}




