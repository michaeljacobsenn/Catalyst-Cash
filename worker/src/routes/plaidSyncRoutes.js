import { parseStoredJson } from "../lib/json.js";
import { resolveEffectiveTier } from "../lib/revenueCat.js";
import { getStoredSyncRow } from "../lib/plaidSync.js";
import { recordPlaidUsageDaily } from "../lib/plaidRoi.js";
import { buildPlaidTransactionSnapshotStatus } from "../lib/plaidTransactionSnapshotStatus.js";
import { buildPlaidFailedItem, buildPlaidSyncOutcome, buildPlaidSyncResponse } from "../lib/plaidSyncOutcome.js";
import {
  PLAID_BALANCE_REFRESH_COOLDOWNS,
  PLAID_DEEP_SYNC_COOLDOWNS,
  PLAID_LIABILITY_REFRESH_COOLDOWNS,
  PLAID_MANUAL_SYNC_COOLDOWNS,
  PLAID_TRANSACTION_REFRESH_COOLDOWNS,
} from "../lib/plaidConfig.js";
import {
  getAlignedCooldownRetryAfterMs,
  getLatestTimestampMillis,
} from "../lib/plaidCooldowns.js";
import { isUnlimitedActor, logUnlimitedActorBypass } from "../lib/unlimitedActor.js";
import {
  limitFreeTransactionPreview,
  shouldRefreshTransactionsForTier,
} from "../lib/plaidFreeTransactionPreview.js";
import {
  extractPlaidProviderError,
  getPlaidDatasetTimestamp,
  hasPlaidBalancesPayload,
  hasPlaidLiabilitiesPayload,
  hasPlaidTransactionsPayload,
  recordPlaidUsageAttributionBestEffort,
  refreshPlaidItemCache,
} from "../lib/plaidCache.js";

const SQL_UTC_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/;
const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|[+-]\d{2}:\d{2})$/;

function hasValidCalendarDate(match) {
  const year = Number(match?.[1]);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function hasValidClockTime(match) {
  const hour = Number(match?.[4]);
  const minute = Number(match?.[5]);
  const second = Number(match?.[6]);
  return hour >= 0 && hour <= 23
    && minute >= 0 && minute <= 59
    && second >= 0 && second <= 59;
}

export function normalizePlaidSyncFreshnessTimestamp(value) {
  if (typeof value !== "string" || value.trim() !== value) return null;
  const sqlMatch = SQL_UTC_TIMESTAMP_PATTERN.exec(value);
  const isoMatch = ISO_TIMESTAMP_PATTERN.exec(value);
  const match = sqlMatch || isoMatch;
  if (!match || !hasValidCalendarDate(match) || !hasValidClockTime(match)) return null;
  const candidate = sqlMatch ? value.replace(" ", "T") + "Z" : value;
  const timestamp = Date.parse(candidate);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

async function handlePlaidMaintainRoute(context) {
  if (context.url.pathname !== "/api/sync/maintain") return null;
  const { request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody: _reqBody, workerLog, getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });

          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
          const unlimitedPlaidBypass = isUnlimitedActor(env, plaidActor.actorId, { includeLegacyPlaid: true });
          if (tierId === "free") {
            return new Response(JSON.stringify({
              success: true,
              skipped: true,
              reason: "manual_only",
            }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          const { results: maintainItems } = await env.DB.prepare("SELECT access_token, item_id FROM plaid_items WHERE user_id = ?").bind(plaidActor.userId).all();
          if (!maintainItems || maintainItems.length === 0) {
            return new Response(JSON.stringify({ error: "No plaid items found" }), { status: 404, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          const balanceCooldownMs = getPlaidCooldownMs(env, PLAID_BALANCE_REFRESH_COOLDOWNS, tierId);
          const transactionCooldownMs = getPlaidCooldownMs(env, PLAID_TRANSACTION_REFRESH_COOLDOWNS, tierId);
          const liabilityCooldownMs = getPlaidCooldownMs(env, PLAID_LIABILITY_REFRESH_COOLDOWNS, tierId);
          const now = Date.now();
          const refreshedItemIds = [];
          let balancesRefreshed = 0;
          let transactionsRefreshed = 0;
          let liabilitiesRefreshed = 0;

          for (const item of maintainItems) {
            const syncItemId = item.item_id || "default";
            const existingRow = await getStoredSyncRow(env.DB, plaidActor.userId, syncItemId);
            const cachedBalances = parseStoredJson(existingRow?.balances_json, {});
            const cachedTransactions = parseStoredJson(existingRow?.transactions_json, {});
            const cachedLiabilities = parseStoredJson(existingRow?.liabilities_json, {});
            const balancesTimestamp = await getPlaidDatasetTimestamp(env.DB, plaidActor.userId, syncItemId, "balances", existingRow);
            const transactionsTimestamp = await getPlaidDatasetTimestamp(env.DB, plaidActor.userId, syncItemId, "transactions", existingRow);
            const liabilitiesTimestamp = await getPlaidDatasetTimestamp(env.DB, plaidActor.userId, syncItemId, "liabilities", existingRow);

            const refreshBalances =
              !hasPlaidBalancesPayload(cachedBalances) ||
              balanceCooldownMs <= 0 ||
              balancesTimestamp <= 0 ||
              (now - balancesTimestamp) >= balanceCooldownMs ||
              unlimitedPlaidBypass;
            const refreshTransactions =
              !hasPlaidTransactionsPayload(cachedTransactions) ||
              transactionCooldownMs <= 0 ||
              transactionsTimestamp <= 0 ||
              (now - transactionsTimestamp) >= transactionCooldownMs ||
              unlimitedPlaidBypass;
            const refreshLiabilities =
              !hasPlaidLiabilitiesPayload(cachedLiabilities) ||
              liabilityCooldownMs <= 0 ||
              liabilitiesTimestamp <= 0 ||
              (now - liabilitiesTimestamp) >= liabilityCooldownMs ||
              unlimitedPlaidBypass;

            if (!refreshBalances && !refreshTransactions && !refreshLiabilities) continue;
            if (unlimitedPlaidBypass) {
              logUnlimitedActorBypass(workerLog, env, {
                actorId: plaidActor.actorId,
                subsystem: "plaid-sync",
                limit: "plaid-maintain-dataset-cooldowns",
                tier: tierId,
                itemId: syncItemId,
                balancesWasFresh: hasPlaidBalancesPayload(cachedBalances) && balancesTimestamp > 0 && (now - balancesTimestamp) < balanceCooldownMs,
                transactionsWasFresh: hasPlaidTransactionsPayload(cachedTransactions) && transactionsTimestamp > 0 && (now - transactionsTimestamp) < transactionCooldownMs,
                liabilitiesWasFresh: hasPlaidLiabilitiesPayload(cachedLiabilities) && liabilitiesTimestamp > 0 && (now - liabilitiesTimestamp) < liabilityCooldownMs,
              });
            }

            try {
              const result = await refreshPlaidItemCache({
                db: env.DB,
                userId: plaidActor.userId,
                itemId: syncItemId,
                accessToken: item.access_token,
                plaidDomain,
                env,
                existingRow,
                refreshBalances,
                refreshTransactions,
                refreshLiabilities,
              });
              await recordPlaidUsageDaily(env.DB, {
                userId: plaidActor.userId,
                itemId: syncItemId,
                source: "maintenance",
                balancesRefreshed: result.balancesRefreshed,
                transactionsRefreshed: result.transactionsRefreshed,
                liabilitiesRefreshed: result.liabilitiesRefreshed,
              });
              recordPlaidUsageAttributionBestEffort(ctx, env, {
                tier: tierId,
                source: "maintenance",
                result,
              });
              refreshedItemIds.push(syncItemId);
              if (result.balancesRefreshed) balancesRefreshed += 1;
              if (result.transactionsRefreshed) transactionsRefreshed += 1;
              if (result.liabilitiesRefreshed) liabilitiesRefreshed += 1;
            } catch (err) {
              workerLog(env, "warn", "plaid-sync", "Maintenance sync item failed", {
                error: err,
                itemId: syncItemId,
              });
            }
          }

          return new Response(JSON.stringify({
            success: true,
            refreshedItemIds,
            balancesRefreshed,
            transactionsRefreshed,
            liabilitiesRefreshed,
          }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
        
}

async function handlePlaidForceSyncRoute(context) {
  if (context.url.pathname !== "/api/sync/force") return null;
  const { request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          // Manually trigger a sync for a user, respecting the tier cooldown.
          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          const requestBody = reqBody && typeof reqBody === "object" ? reqBody : {};
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
          const unlimitedPlaidBypass = isUnlimitedActor(env, plaidActor.actorId, { includeLegacyPlaid: true });

          const { results: syncResults } = await env.DB.prepare("SELECT * FROM sync_data WHERE user_id = ?").bind(plaidActor.userId).all();
          let lastSyncTime = 0;

          const cooldownMs = getPlaidCooldownMs(env, PLAID_MANUAL_SYNC_COOLDOWNS, tierId);

          const { results: itemResults } = await env.DB.prepare("SELECT access_token, item_id FROM plaid_items WHERE user_id = ?").bind(plaidActor.userId).all();
          if (!itemResults || itemResults.length === 0) {
            return new Response(JSON.stringify({ error: "No plaid items found" }), { status: 404, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          let targetItems = itemResults;
          let limitedToItemId = null;
          const requestedItemId = String(requestBody?.connectionId || "").trim();
          const matchedRequestedItem = requestedItemId
            ? itemResults.find(item => String(item.item_id || "") === requestedItemId)
            : null;

          if (matchedRequestedItem) {
            targetItems = [matchedRequestedItem];
            limitedToItemId = matchedRequestedItem.item_id || "default";
          }

          if (tierId === "free") {
            const selectedItem = matchedRequestedItem || itemResults[0];
            if (!selectedItem) {
              return new Response(JSON.stringify({ error: "No plaid items found" }), { status: 404, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
            }
            targetItems = [selectedItem];
            limitedToItemId = selectedItem.item_id || "default";
          }
          const cooldownItemIds = new Set(
            targetItems
              .map(item => String(item?.item_id || "").trim())
              .filter(Boolean)
          );
          lastSyncTime = getLatestTimestampMillis(syncResults || [], cooldownItemIds.size > 0 ? cooldownItemIds : null);

          const now = Date.now();
          const retryAfterMs = getAlignedCooldownRetryAfterMs(lastSyncTime, cooldownMs, now);
          if (retryAfterMs > 0) {
            if (unlimitedPlaidBypass) {
              logUnlimitedActorBypass(workerLog, env, {
                actorId: plaidActor.actorId,
                subsystem: "plaid-sync",
                limit: "plaid-manual-sync-cooldown",
                tier: tierId,
                retryAfterMs,
                limitedToItemId,
              });
            } else {
            return new Response(JSON.stringify({
              error: "cooldown",
              message: tierId === "pro" ? "Daily live sync already used for the current window." : "Weekly live sync already used for the current window.",
              cooldownMs,
              retryAfterMs,
              tier: tierId,
              limitedToItemId,
            }), { status: 429, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
            }
          }

          const syncedItemIds = [];
          const failedItems = [];
          for (const item of targetItems) {
            const { access_token, item_id: syncItemId } = item;
            try {
              const normalizedItemId = syncItemId || "default";
              const existingRow = await getStoredSyncRow(env.DB, plaidActor.userId, normalizedItemId);
              const lastTransactionSyncAt = await getPlaidDatasetTimestamp(
                env.DB,
                plaidActor.userId,
                normalizedItemId,
                "transactions",
                existingRow
              );
              // Manual sync should complete before we return so the client can read fresh data immediately.
              const result = await refreshPlaidItemCache({
                db: env.DB,
                userId: plaidActor.userId,
                itemId: normalizedItemId,
                accessToken: access_token,
                plaidDomain,
                env,
                existingRow,
                refreshBalances: true,
                refreshTransactions: shouldRefreshTransactionsForTier({ tierId, lastTransactionSyncAt }),
                refreshLiabilities: true,
                ignoreTransactionErrors: true,
              });
              await recordPlaidUsageDaily(env.DB, {
                userId: plaidActor.userId,
                itemId: syncItemId || "default",
                source: "manual",
                balancesRefreshed: result.balancesRefreshed,
                transactionsRefreshed: result.transactionsRefreshed,
                liabilitiesRefreshed: result.liabilitiesRefreshed,
              });
              recordPlaidUsageAttributionBestEffort(ctx, env, {
                tier: tierId,
                source: "manual",
                result,
              });
              syncedItemIds.push(normalizedItemId);
            } catch (err) {
              const providerError = extractPlaidProviderError(err);
              failedItems.push(buildPlaidFailedItem({
                itemId: syncItemId || "default",
                providerError,
                fallbackMessage: "Live Plaid sync failed.",
              }));
              workerLog(env, "warn", "plaid-sync", "Manual sync item failed", {
                error: err,
                itemId: syncItemId || "default",
              });
            }
          }

          const outcome = buildPlaidSyncOutcome({
            syncedItemIds,
            failedItems,
            limitedToItemId,
          });
          return buildPlaidSyncResponse(outcome, buildHeaders(cors, { "Content-Type": "application/json" }));
}

async function handlePlaidDeepSyncRoute(context) {
  if (context.url.pathname !== "/api/sync/deep") return null;
  const { request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody: _reqBody, workerLog, getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          // On-demand deep sync: liabilities-only enrichment.
          // Deep sync is intentionally paid-only under live gating because Plaid usage is the primary marginal cost.
          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const deepTierId = getPlaidCostTierId(tierResolution, env);
          const unlimitedPlaidBypass = isUnlimitedActor(env, plaidActor.actorId, { includeLegacyPlaid: true });

          if (deepTierId === "free") {
            return new Response(JSON.stringify({ error: "upgrade_required", message: "Deep sync is a Pro feature." }), { status: 403, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          const { results: deepSyncResults } = await env.DB.prepare("SELECT last_synced_at FROM sync_data WHERE user_id = ? AND item_id = 'deep_sync_meta'").bind(plaidActor.userId).all();
          let lastDeepSync = 0;
          if (deepSyncResults && deepSyncResults.length > 0 && deepSyncResults[0].last_synced_at) {
            lastDeepSync = new Date(deepSyncResults[0].last_synced_at + "Z").getTime();
          }
          const deepCooldown = getPlaidCooldownMs(env, PLAID_DEEP_SYNC_COOLDOWNS, deepTierId);
          if (deepCooldown > 0 && lastDeepSync > 0 && (Date.now() - lastDeepSync) < deepCooldown) {
            if (unlimitedPlaidBypass) {
              logUnlimitedActorBypass(workerLog, env, {
                actorId: plaidActor.actorId,
                subsystem: "plaid-sync",
                limit: "plaid-deep-sync-cooldown",
                tier: deepTierId,
                retryAfterMs: Math.max(0, deepCooldown - (Date.now() - lastDeepSync)),
              });
            } else {
              return new Response(JSON.stringify({ error: "cooldown", message: "Deep sync on cooldown (7 days)" }), { status: 429, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
            }
          }

          const { results: deepItems } = await env.DB.prepare("SELECT access_token, item_id FROM plaid_items WHERE user_id = ?").bind(plaidActor.userId).all();
          if (!deepItems || deepItems.length === 0) {
            return new Response(JSON.stringify({ error: "No plaid items" }), { status: 404, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          const syncedItemIds = [];
          const failedItems = [];
          for (const dItem of deepItems) {
            const itemId = dItem.item_id || "default";
            try {
              const result = await refreshPlaidItemCache({
                db: env.DB,
                userId: plaidActor.userId,
                itemId,
                accessToken: dItem.access_token,
                plaidDomain,
                env,
                existingRow: await getStoredSyncRow(env.DB, plaidActor.userId, itemId),
                refreshLiabilities: true,
              });
              await recordPlaidUsageDaily(env.DB, {
                userId: plaidActor.userId,
                itemId,
                source: "deep",
                balancesRefreshed: result.balancesRefreshed,
                transactionsRefreshed: result.transactionsRefreshed,
                liabilitiesRefreshed: result.liabilitiesRefreshed,
              });
              recordPlaidUsageAttributionBestEffort(ctx, env, {
                tier: deepTierId,
                source: "deep",
                result,
              });
              syncedItemIds.push(itemId);
            } catch (err) {
              const providerError = extractPlaidProviderError(err);
              failedItems.push(buildPlaidFailedItem({
                itemId,
                providerError,
                fallbackMessage: "Deep Plaid sync failed.",
              }));
              workerLog(env, "warn", "plaid-sync", "Deep sync item failed", {
                error: err,
                itemId,
              });
            }
          }

          const outcome = buildPlaidSyncOutcome({
            syncedItemIds,
            failedItems,
          });
          if (outcome.status !== 200) {
            return buildPlaidSyncResponse(outcome, buildHeaders(cors, { "Content-Type": "application/json" }));
          }

          await env.DB.prepare(
            `INSERT INTO sync_data (user_id, item_id, balances_json) VALUES (?, 'deep_sync_meta', '{}')
             ON CONFLICT(user_id, item_id) DO UPDATE SET last_synced_at=CURRENT_TIMESTAMP`
          ).bind(plaidActor.userId).run();

          return buildPlaidSyncResponse(outcome, buildHeaders(cors, { "Content-Type": "application/json" }));
}

async function handlePlaidSyncStatusRoute(context) {
  if (context.url.pathname !== "/api/sync/status") return null;
  const { request, url: _url, env, ctx: _ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain: _plaidDomain, reqBody: _reqBody, workerLog: _workerLog, getPlaidCostTierId, getPlaidCooldownMs: _getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          // Frontend requests latest data from D1, entirely bypassing Plaid
          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);

          const { results } = await env.DB.prepare("SELECT * FROM sync_data WHERE user_id = ?").bind(plaidActor.userId).all();
          if (!results || results.length === 0) {
            return new Response(JSON.stringify({ hasData: false }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          const payloadRows = results.filter((row) => {
            const itemId = String(row?.item_id || "");
            return itemId && !itemId.startsWith("_plaid_meta:") && itemId !== "deep_sync_meta";
          });
          const freshnessRows = new Map();
          for (const row of results) {
            const itemId = String(row?.item_id || "");
            if (!itemId.startsWith("_plaid_meta:dataset-")) continue;
            const [, action = "", scope = ""] = itemId.split(":");
            const dataset = action.replace(/^dataset-/, "");
            if (!scope) continue;
            const entry = freshnessRows.get(scope) || {};
            entry[dataset] = normalizePlaidSyncFreshnessTimestamp(row?.last_synced_at);
            freshnessRows.set(scope, entry);
          }
          if (payloadRows.length === 0) {
            return new Response(JSON.stringify({ hasData: false }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          const aggregatePayload = (rows, key) => {
            const aggregated = {};
            for (const row of rows) {
              try {
                const parsed = JSON.parse(row?.[key] || "{}");
                if (!parsed || typeof parsed !== "object") continue;

                if (Array.isArray(parsed.accounts)) {
                  aggregated.accounts = [...(aggregated.accounts || []), ...parsed.accounts];
                }

                if (Array.isArray(parsed.transactions)) {
                  aggregated.transactions = [...(aggregated.transactions || []), ...parsed.transactions];
                  aggregated.total_transactions =
                    Number(aggregated.total_transactions || 0) + Number(parsed.total_transactions || parsed.transactions.length || 0);
                }

                const liabilities = parsed.liabilities;
                if (liabilities && typeof liabilities === "object") {
                  aggregated.liabilities = aggregated.liabilities || {};
                  for (const [liabilityKey, liabilityValue] of Object.entries(liabilities)) {
                    if (Array.isArray(liabilityValue)) {
                      aggregated.liabilities[liabilityKey] = [
                        ...(aggregated.liabilities[liabilityKey] || []),
                        ...liabilityValue,
                      ];
                    } else {
                      aggregated.liabilities[liabilityKey] = liabilityValue;
                    }
                  }
                }
              } catch {
                // Ignore malformed cached payloads for individual items.
              }
            }
            return aggregated;
          };

          const latestSyncedAt = [...payloadRows]
            .map(result => normalizePlaidSyncFreshnessTimestamp(result?.last_synced_at))
            .filter(Boolean)
            .sort()
            .at(-1) || null;

          const transactionPayload = aggregatePayload(payloadRows, "transactions_json");
          return new Response(JSON.stringify({
            hasData: true,
            last_synced_at: latestSyncedAt,
            balances: aggregatePayload(payloadRows, "balances_json"),
            liabilities: aggregatePayload(payloadRows, "liabilities_json"),
            transactions: tierId === "free" ? limitFreeTransactionPreview(transactionPayload) : transactionPayload,
            transactionSnapshot: buildPlaidTransactionSnapshotStatus(payloadRows, freshnessRows, tierId === "free" ? "preview" : "full"),
            sync_freshness: Object.fromEntries(freshnessRows),
          }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
        
}
export async function handlePlaidSyncRoute(context) {
  for (const handler of [handlePlaidMaintainRoute, handlePlaidForceSyncRoute, handlePlaidDeepSyncRoute, handlePlaidSyncStatusRoute]) {
    const response = await handler(context);
    if (response) return response;
  }
  return null;
}
