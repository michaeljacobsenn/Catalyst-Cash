import { resolveStoredUserTier } from "../lib/revenueCat.js";
import { getStoredSyncRow } from "../lib/plaidSync.js";
import { recordPlaidUsageDaily } from "../lib/plaidRoi.js";
import { PLAID_WEBHOOK_REFRESH_COOLDOWNS } from "../lib/plaidConfig.js";
import {
  getPlaidDatasetTimestamp,
  recordPlaidUsageAttributionBestEffort,
  refreshPlaidItemCache,
} from "../lib/plaidCache.js";

export async function handlePlaidWebhookRoute(context) {
  if (context.url.pathname !== "/plaid/webhook") return null;
  const { request: _request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor: _plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId: _getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          // ── Plaid Webhook Receiver ────────────────────────
          const webhookCode = reqBody.webhook_code || "UNKNOWN";
          const itemId = reqBody.item_id || "";

          // Webhook received — process below

          // Trigger async sync logic using waitUntil
          if (env.DB && (webhookCode === "SYNC_UPDATES_AVAILABLE" || webhookCode === "DEFAULT_UPDATE" || webhookCode === "INITIAL_UPDATE")) {
            // Define async sync task without blocking response
            const performSync = async () => {
              const { results: itemResults } = await env.DB.prepare("SELECT user_id, access_token FROM plaid_items WHERE item_id = ?").bind(itemId).all();
              if (!itemResults || itemResults.length === 0) return;

              const { user_id, access_token } = itemResults[0];

              // --- Tier Rate Limiting ---
              const tierId = await resolveStoredUserTier(user_id, env, {
                isWorkerGatingEnforced: isPlaidCostTierEnforced,
              });
              if (tierId === "free") {
                // Free users: manual sync only — ignore webhook
                return; // Completely ignore webhooks for free users
              }

              // Pro webhook refreshes should keep connected institutions reasonably fresh
              // without waiting longer than the manual sync cadence.
              const itemCooldown = getPlaidCooldownMs(env, PLAID_WEBHOOK_REFRESH_COOLDOWNS, tierId);
              const syncRow = await getStoredSyncRow(env.DB, user_id, itemId);
              const itemLastSync = await getPlaidDatasetTimestamp(
                env.DB,
                user_id,
                itemId,
                "transactions",
                syncRow
              );
              const now = Date.now();
              if (itemCooldown > 0 && itemLastSync > 0 && (now - itemLastSync) < itemCooldown) {
                // Item cooldown not elapsed — skip
                return;
              }
              // --------------------------
              const result = await refreshPlaidItemCache({
                db: env.DB,
                userId: user_id,
                itemId,
                accessToken: access_token,
                plaidDomain,
                env,
                existingRow: syncRow,
                refreshBalances: true,
                refreshTransactions: true,
              });
              await recordPlaidUsageDaily(env.DB, {
                userId: user_id,
                itemId,
                source: "webhook",
                balancesRefreshed: result.balancesRefreshed,
                transactionsRefreshed: result.transactionsRefreshed,
                liabilitiesRefreshed: result.liabilitiesRefreshed,
              });
              recordPlaidUsageAttributionBestEffort(ctx, env, {
                tier: "unknown",
                source: "webhook",
                result,
              });
              // Balance sync persisted to D1
            };

            // Use ctx.waitUntil to keep the worker alive for the async sync
            ctx.waitUntil(
              performSync().catch((error) => {
                workerLog(env, "error", "plaid-webhook", "Background sync failed", { error, itemId });
              })
            );
          }

          return new Response(
            JSON.stringify({ received: true }),
            { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) }
          );
        
}


