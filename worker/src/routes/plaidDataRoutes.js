import { parseStoredJson } from "../lib/json.js";
import { resolveEffectiveTier } from "../lib/revenueCat.js";
import { fetchPlaidJson, getDbFirstResult, getStoredSyncRow, syncTransactionsForItem, writeSyncRow } from "../lib/plaidSync.js";
import { recordPlaidUsageDaily } from "../lib/plaidRoi.js";
import { PLAID_DIRECT_FETCH_COOLDOWNS } from "../lib/plaidConfig.js";
import {
  extractPlaidProviderError,
  getPlaidDatasetTimestamp,
  markPlaidDatasetTimestamp,
  recordPlaidUsageAttributionBestEffort,
} from "../lib/plaidCache.js";
import { isUnlimitedActor, logUnlimitedActorBypass } from "../lib/unlimitedActor.js";
import { limitFreeTransactionPreview } from "../lib/plaidFreeTransactionPreview.js";

async function handlePlaidBalancesRoute(context) {
  if (context.url.pathname !== "/plaid/balances") return null;
  const { request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let plaidEndpoint = "";
  let plaidBody = {};

          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
          const unlimitedPlaidBypass = isUnlimitedActor(env, plaidActor.actorId, { includeLegacyPlaid: true });
          let accessToken = reqBody.accessToken || "";
          let itemId = String(reqBody.itemId || "").trim();
          if (accessToken && env.DB) {
            const ownedToken = await getDbFirstResult(
              env.DB,
              "SELECT access_token FROM plaid_items WHERE access_token = ? AND user_id = ?",
              [accessToken, plaidActor.userId]
            );
            accessToken = ownedToken?.access_token || "";
          }
          if (!accessToken && itemId && env.DB) {
            const itemRow = await getDbFirstResult(
              env.DB,
              "SELECT access_token FROM plaid_items WHERE item_id = ? AND user_id = ?",
              [itemId, plaidActor.userId]
            );
            accessToken = itemRow?.access_token || "";
          }
          if (!accessToken) {
            return new Response(JSON.stringify({ error: "Plaid item not found for actor" }), {
              status: 404,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }
          if (!itemId && env.DB) {
            itemId = (
              await getDbFirstResult(
                env.DB,
                "SELECT item_id FROM plaid_items WHERE access_token = ? AND user_id = ?",
                [accessToken, plaidActor.userId]
              )
            )?.item_id || "";
          }
          const cachedBalancesRow = itemId ? await getStoredSyncRow(env.DB, plaidActor.userId, itemId) : null;
          const cachedBalancesPayload = parseStoredJson(cachedBalancesRow?.balances_json, {});
          const directFetchCooldownMs = getPlaidCooldownMs(env, PLAID_DIRECT_FETCH_COOLDOWNS, tierId);
          const directBalancesTimestamp = itemId
            ? await getPlaidDatasetTimestamp(env.DB, plaidActor.userId, itemId, "balances", cachedBalancesRow)
            : 0;
          if (cachedBalancesPayload?.accounts?.length && directBalancesTimestamp > 0 && (Date.now() - directBalancesTimestamp) < directFetchCooldownMs) {
            if (unlimitedPlaidBypass) {
              logUnlimitedActorBypass(workerLog, env, {
                actorId: plaidActor.actorId,
                subsystem: "plaid-data",
                limit: "plaid-direct-balances-cooldown",
                tier: tierId,
                itemId,
                retryAfterMs: Math.max(0, directFetchCooldownMs - (Date.now() - directBalancesTimestamp)),
              });
            } else {
            return new Response(JSON.stringify(cachedBalancesPayload), {
              status: 200,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
            }
          }
          plaidEndpoint = "/accounts/get";
          plaidBody = {
            client_id: env.PLAID_CLIENT_ID,
            secret: env.PLAID_SECRET,
            access_token: accessToken,
          };
          const plaidData = await fetchPlaidJson(plaidDomain, plaidEndpoint, env, plaidBody);
          if (itemId) {
            await writeSyncRow(env.DB, plaidActor.userId, itemId, {
              balancesJson: JSON.stringify(plaidData),
            });
            await markPlaidDatasetTimestamp(env.DB, plaidActor.userId, itemId, "balances");
            await recordPlaidUsageDaily(env.DB, {
              userId: plaidActor.userId,
              itemId,
              source: "direct-balances",
              balancesRefreshed: true,
            });
            recordPlaidUsageAttributionBestEffort(ctx, env, {
              tier: tierId,
              source: "direct-balances",
              result: {
                balancesRefreshed: true,
                balancesPayload: plaidData,
              },
            });
          }
          return new Response(JSON.stringify(plaidData), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        
}

async function handlePlaidInvestmentsHoldingsRoute(context) {
  if (context.url.pathname !== "/plaid/investments/holdings") return null;
  const { request: _request, url: _url, env, ctx: _ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId: _getPlaidCostTierId, getPlaidCooldownMs: _getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          if (!env.DB) {
            return new Response(JSON.stringify({ error: "DB not configured" }), {
              status: 500,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }

          const requestedIds = [
            reqBody.itemId,
            reqBody.connectionId,
            ...(Array.isArray(reqBody.itemIds) ? reqBody.itemIds : []),
            ...(Array.isArray(reqBody.connectionIds) ? reqBody.connectionIds : []),
          ]
            .map(value => String(value || "").trim())
            .filter(Boolean);
          const requestedSet = new Set(requestedIds);
          const { results: itemRows } = requestedSet.size > 0
            ? await env.DB.prepare("SELECT access_token, item_id FROM plaid_items WHERE user_id = ?")
                .bind(plaidActor.userId)
                .all()
            : await env.DB.prepare("SELECT access_token, item_id FROM plaid_items WHERE user_id = ?")
                .bind(plaidActor.userId)
                .all();
          const targetRows = (itemRows || []).filter(row => {
            const itemId = String(row?.item_id || "").trim();
            return requestedSet.size === 0 || requestedSet.has(itemId);
          });

          if (!targetRows.length) {
            return new Response(JSON.stringify({ error: "No Plaid investment items found" }), {
              status: 404,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }

          const holdingsByItem = {};
          const unavailableItems = [];
          const syncedAt = new Date().toISOString();

          for (const row of targetRows) {
            const itemId = String(row?.item_id || "").trim() || "default";
            try {
              const plaidData = await fetchPlaidJson(plaidDomain, "/investments/holdings/get", env, {
                access_token: row.access_token,
              });
              holdingsByItem[itemId] = {
                ...plaidData,
                item_id: itemId,
                last_synced_at: syncedAt,
              };
              await markPlaidDatasetTimestamp(env.DB, plaidActor.userId, itemId, "holdings");
            } catch (err) {
              const providerError = extractPlaidProviderError(err);
              const detail = [
                providerError.errorCode,
                providerError.errorType,
                providerError.rawMessage,
              ].filter(Boolean).join(" ").toLowerCase();
              const needsConsent = /product|consent|not enabled|not authorized|investments/.test(detail);
              unavailableItems.push({
                itemId,
                reason: needsConsent ? "investment_consent_required" : "holdings_unavailable",
                message: needsConsent
                  ? "Reconnect this institution to enable investment positions."
                  : "Plaid could not return positions for this institution yet.",
              });
              workerLog(env, "warn", "plaid-investments", "Investment holdings fetch failed", {
                itemId,
                errorCode: providerError.errorCode,
                errorType: providerError.errorType,
              });
            }
          }

          return new Response(JSON.stringify({
            success: Object.keys(holdingsByItem).length > 0,
            holdingsByItem,
            unavailableItems,
            last_synced_at: syncedAt,
          }), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        
}

async function handlePlaidLiabilitiesRoute(context) {
  if (context.url.pathname !== "/plaid/liabilities") return null;
  const { request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let plaidEndpoint = "";
  let plaidBody = {};

          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
          const unlimitedPlaidBypass = isUnlimitedActor(env, plaidActor.actorId, { includeLegacyPlaid: true });
          let accessToken = reqBody.accessToken || "";
          let itemId = String(reqBody.itemId || "").trim();
          if (accessToken && env.DB) {
            const ownedToken = await getDbFirstResult(
              env.DB,
              "SELECT access_token FROM plaid_items WHERE access_token = ? AND user_id = ?",
              [accessToken, plaidActor.userId]
            );
            accessToken = ownedToken?.access_token || "";
          }
          if (!accessToken && itemId && env.DB) {
            const itemRow = await getDbFirstResult(
              env.DB,
              "SELECT access_token FROM plaid_items WHERE item_id = ? AND user_id = ?",
              [itemId, plaidActor.userId]
            );
            accessToken = itemRow?.access_token || "";
          }
          if (!accessToken) {
            return new Response(JSON.stringify({ error: "Plaid item not found for actor" }), {
              status: 404,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }
          if (!itemId && env.DB) {
            itemId = (
              await getDbFirstResult(
                env.DB,
                "SELECT item_id FROM plaid_items WHERE access_token = ? AND user_id = ?",
                [accessToken, plaidActor.userId]
              )
            )?.item_id || "";
          }
          const cachedLiabilitiesRow = itemId ? await getStoredSyncRow(env.DB, plaidActor.userId, itemId) : null;
          const cachedLiabilitiesPayload = parseStoredJson(cachedLiabilitiesRow?.liabilities_json, {});
          const directFetchCooldownMs = getPlaidCooldownMs(env, PLAID_DIRECT_FETCH_COOLDOWNS, tierId);
          const directLiabilitiesTimestamp = itemId
            ? await getPlaidDatasetTimestamp(env.DB, plaidActor.userId, itemId, "liabilities", cachedLiabilitiesRow)
            : 0;
          if (cachedLiabilitiesPayload?.liabilities && directLiabilitiesTimestamp > 0 && (Date.now() - directLiabilitiesTimestamp) < directFetchCooldownMs) {
            if (unlimitedPlaidBypass) {
              logUnlimitedActorBypass(workerLog, env, {
                actorId: plaidActor.actorId,
                subsystem: "plaid-data",
                limit: "plaid-direct-liabilities-cooldown",
                tier: tierId,
                itemId,
                retryAfterMs: Math.max(0, directFetchCooldownMs - (Date.now() - directLiabilitiesTimestamp)),
              });
            } else {
            return new Response(JSON.stringify(cachedLiabilitiesPayload), {
              status: 200,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
            }
          }
          plaidEndpoint = "/liabilities/get";
          plaidBody = {
            client_id: env.PLAID_CLIENT_ID,
            secret: env.PLAID_SECRET,
            access_token: accessToken,
          };
          const plaidData = await fetchPlaidJson(plaidDomain, plaidEndpoint, env, plaidBody);
          if (itemId) {
            await writeSyncRow(env.DB, plaidActor.userId, itemId, {
              liabilitiesJson: JSON.stringify(plaidData),
            });
            await markPlaidDatasetTimestamp(env.DB, plaidActor.userId, itemId, "liabilities");
            await recordPlaidUsageDaily(env.DB, {
              userId: plaidActor.userId,
              itemId,
              source: "direct-liabilities",
              liabilitiesRefreshed: true,
            });
            recordPlaidUsageAttributionBestEffort(ctx, env, {
              tier: tierId,
              source: "direct-liabilities",
              result: {
                liabilitiesRefreshed: true,
              },
            });
          }
          return new Response(JSON.stringify(plaidData), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        
}

async function handlePlaidTransactionsRoute(context) {
  if (context.url.pathname !== "/plaid/transactions") return null;
  const { request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
          const unlimitedPlaidBypass = isUnlimitedActor(env, plaidActor.actorId, { includeLegacyPlaid: true });
          const itemId =
            reqBody.itemId ||
            (
              await getDbFirstResult(
                env.DB,
                "SELECT item_id FROM plaid_items WHERE access_token = ? AND user_id = ?",
                [reqBody.accessToken, plaidActor.userId]
              )
            )?.item_id;

          if (!itemId) {
            return new Response(JSON.stringify({ error: "Plaid item not found for actor" }), {
              status: 404,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }
          const cachedTransactionsRow = await getStoredSyncRow(env.DB, plaidActor.userId, itemId);
          const cachedTransactionsPayload = parseStoredJson(cachedTransactionsRow?.transactions_json, {});
          const directFetchCooldownMs = getPlaidCooldownMs(env, PLAID_DIRECT_FETCH_COOLDOWNS, tierId);
          const directTransactionsTimestamp = await getPlaidDatasetTimestamp(
            env.DB,
            plaidActor.userId,
            itemId,
            "transactions",
            cachedTransactionsRow
          );
          if (Array.isArray(cachedTransactionsPayload?.transactions) && cachedTransactionsPayload.transactions.length > 0) {
            if (tierId === "free") {
              return new Response(JSON.stringify(limitFreeTransactionPreview(cachedTransactionsPayload)), {
                status: 200,
                headers: buildHeaders(cors, { "Content-Type": "application/json" }),
              });
            }
            if (directTransactionsTimestamp > 0 && (Date.now() - directTransactionsTimestamp) < directFetchCooldownMs) {
              if (unlimitedPlaidBypass) {
                logUnlimitedActorBypass(workerLog, env, {
                  actorId: plaidActor.actorId,
                  subsystem: "plaid-data",
                  limit: "plaid-direct-transactions-cooldown",
                  tier: tierId,
                  itemId,
                  retryAfterMs: Math.max(0, directFetchCooldownMs - (Date.now() - directTransactionsTimestamp)),
                });
              } else {
              return new Response(JSON.stringify(cachedTransactionsPayload), {
                status: 200,
                headers: buildHeaders(cors, { "Content-Type": "application/json" }),
              });
              }
            }
          }
          if (tierId === "free") {
            return new Response(JSON.stringify({
              error: "upgrade_required",
              message: "Use the cached ledger on Free, or upgrade for additional live Plaid transaction refreshes.",
            }), {
              status: 403,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }

          const itemRow = await getDbFirstResult(
            env.DB,
            "SELECT access_token FROM plaid_items WHERE item_id = ? AND user_id = ?",
            [itemId, plaidActor.userId]
          );
          if (!itemRow?.access_token) {
            return new Response(JSON.stringify({ error: "Plaid item not found for actor" }), {
              status: 404,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }

          const { mergedTransactions } = await syncTransactionsForItem({
            db: env.DB,
            userId: plaidActor.userId,
            itemId,
            accessToken: itemRow.access_token,
            plaidDomain,
            env,
          });
          await markPlaidDatasetTimestamp(env.DB, plaidActor.userId, itemId, "transactions");
          await recordPlaidUsageDaily(env.DB, {
            userId: plaidActor.userId,
            itemId,
            source: "direct-transactions",
            transactionsRefreshed: true,
          });
          recordPlaidUsageAttributionBestEffort(ctx, env, {
            tier: tierId,
            source: "direct-transactions",
            result: { transactionsRefreshed: true },
          });

          return new Response(JSON.stringify(mergedTransactions), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        
}
export async function handlePlaidDataRoute(context) {
  for (const handler of [handlePlaidBalancesRoute, handlePlaidInvestmentsHoldingsRoute, handlePlaidLiabilitiesRoute, handlePlaidTransactionsRoute]) {
    const response = await handler(context);
    if (response) return response;
  }
  return null;
}
