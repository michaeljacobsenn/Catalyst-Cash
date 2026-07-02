import { resolveEffectiveTier } from "../lib/revenueCat.js";
import { fetchPlaidJson, getDbFirstResult } from "../lib/plaidSync.js";
import {
  PLAID_EXCHANGE_COOLDOWN_MS,
  PLAID_INSTITUTION_LIMITS,
  PLAID_LINK_TOKEN_COOLDOWN_MS,
  PLAID_TIMEOUT_MS,
} from "../lib/plaidConfig.js";
import {
  buildPlaidCooldownResponse,
  getPlaidDailyExchangeCap,
  isPlaidUnlimitedExchangeActor,
  loadPlaidConnectionChurnDaily,
  markPlaidAction,
  recordPlaidConnectionChurnDaily,
} from "../lib/plaidCooldowns.js";
import {
  buildPlaidExchangeFailedRecentlyResponse,
  buildPlaidExchangeInProgressResponse,
  claimPlaidLinkAttemptForExchange,
  completePlaidLinkAttempt,
  failPlaidLinkAttempt,
  getPlaidLinkAttempt,
  normalizePlaidLinkAttemptId,
  recordPlaidLinkAttemptStarted,
  resolvePlaidLinkAttemptId,
  resolvePlaidLinkAttemptReadState,
} from "../lib/plaidLinkAttempts.js";
import { createPlaidLinkTokenWithFallback, describePlaidItemForClient } from "../lib/plaidLink.js";
import { handlePlaidLinkAttemptStatusRoute } from "./plaidLinkAttemptRoutes.js";
import { logUnlimitedActorBypass } from "../lib/unlimitedActor.js";

function getPlaidAttemptErrorCode(error) {
  return String(
    error?.plaidErrorCode ||
    error?.plaidError?.error_code ||
    error?.status ||
    error?.message ||
    "exchange_failed"
  ).slice(0, 120);
}

function buildPlaidExchangeIdempotentResponse(itemId, cors, buildHeaders) {
  return new Response(
    JSON.stringify({
      item_id: itemId,
      idempotent: true,
    }),
    {
      status: 200,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    }
  );
}

async function handlePlaidItemsRoute(context) {
  if (context.url.pathname !== "/plaid/items") return null;
  const { request: _request, url: _url, env, ctx: _ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody: _reqBody, workerLog: _workerLog, getPlaidCostTierId: _getPlaidCostTierId, getPlaidCooldownMs: _getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          const { results: itemRows } = await env.DB.prepare(
            "SELECT access_token, item_id FROM plaid_items WHERE user_id = ?"
          ).bind(plaidActor.userId).all();
          const items = [];
          for (const row of itemRows || []) {
            items.push(await describePlaidItemForClient(plaidDomain, env, row));
          }
          return new Response(
            JSON.stringify({
              count: items.length,
              items,
            }),
            {
              status: 200,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            }
          );
        
}

async function handlePlaidLinkTokenRoute(context) {
  if (context.url.pathname !== "/plaid/link-token") return null;
  const { request: _request, url, env, ctx: _ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId: _getPlaidCostTierId, getPlaidCooldownMs: _getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let plaidEndpoint = "";
  let plaidBody = {};

          const replaceItemId = String(reqBody.replaceItemId || "").trim();
          const linkTokenCooldownResponse = await buildPlaidCooldownResponse({
            env,
            db: env.DB,
            userId: plaidActor.userId,
            actorId: plaidActor.actorId,
            action: "link-token",
            scope: replaceItemId || "global",
            cooldownMs: PLAID_LINK_TOKEN_COOLDOWN_MS,
            message: "Please wait a moment before starting another Plaid connection flow.",
            cors,
            workerLog,
            bypassLimit: "plaid-link-token-cooldown",
          });
          if (linkTokenCooldownResponse) return linkTokenCooldownResponse;

          const replacementItem = replaceItemId
            ? await getDbFirstResult(
                env.DB,
                "SELECT user_id, access_token FROM plaid_items WHERE item_id = ? AND user_id = ?",
                [replaceItemId, plaidActor.userId]
              )
            : null;
          if (replaceItemId && !replacementItem?.access_token) {
            return new Response(
              JSON.stringify({
                error: "plaid_item_not_found",
                message: "This bank connection is no longer active. Remove it, then link the bank again if you still use it.",
              }),
              {
                status: 404,
                headers: buildHeaders(cors, { "Content-Type": "application/json" }),
              }
            );
          }

          plaidEndpoint = "/link/token/create";
          const webhookUrl = env.PLAID_WEBHOOK_URL || `${url.origin}/plaid/webhook`;
          plaidBody = {
            client_id: env.PLAID_CLIENT_ID,
            secret: env.PLAID_SECRET,
            client_name: "Catalyst Cash",
            country_codes: ["US"],
            language: "en",
            user: { client_user_id: plaidActor.userId },
            webhook: webhookUrl,
          };
          const requestedRedirectUri = String(reqBody.redirectUri || "").trim();
          if (requestedRedirectUri === "https://catalystcash.app/plaid-oauth") {
            plaidBody.redirect_uri = requestedRedirectUri;
          }
          if (replacementItem?.access_token) {
            plaidBody.access_token = replacementItem.access_token;
            plaidBody.additional_consented_products = ["liabilities", "investments"];
          } else {
            plaidBody.products = ["transactions"];
            plaidBody.additional_consented_products = ["liabilities", "investments"];
          }
          const plaidData = await createPlaidLinkTokenWithFallback(plaidDomain, env, plaidEndpoint, plaidBody);
          const linkAttemptId = normalizePlaidLinkAttemptId(reqBody.linkAttemptId);
          if (linkAttemptId) {
            await recordPlaidLinkAttemptStarted(env.DB, {
              userId: plaidActor.userId,
              linkAttemptId,
              mode: replacementItem?.access_token ? "reconnect" : "new",
              replaceItemId,
            });
          }
          await markPlaidAction(env.DB, plaidActor.userId, "link-token", replaceItemId || "global");
          return new Response(JSON.stringify({ link_token: plaidData.link_token }), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        
}

async function handlePlaidExchangeRoute(context) {
  if (context.url.pathname !== "/plaid/exchange") return null;
  const { request, url: _url, env, ctx: _ctx, cors, buildHeaders, fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId, getPlaidCooldownMs: _getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let plaidEndpoint = "";
  let plaidBody = {};

          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
          const replaceItemId = String(reqBody.replaceItemId || "").trim();
          const exchangeAction = replaceItemId ? "reconnect-exchange" : "new-exchange";
          const linkAttemptId = await resolvePlaidLinkAttemptId({
            linkAttemptId: reqBody.linkAttemptId,
            publicToken: reqBody.publicToken,
          });
          const existingAttempt = await getPlaidLinkAttempt(env.DB, plaidActor.userId, linkAttemptId);
          const existingAttemptState = resolvePlaidLinkAttemptReadState(existingAttempt);
          if (existingAttemptState.state === "completed" && existingAttemptState.itemId) {
            return buildPlaidExchangeIdempotentResponse(existingAttemptState.itemId, cors, buildHeaders);
          }
          if (existingAttemptState.state === "in_progress") {
            return buildPlaidExchangeInProgressResponse({
              retryAfterMs: existingAttemptState.retryAfterMs,
              cors,
              buildHeaders,
            });
          }
          if (existingAttemptState.state === "failed_recently") {
            return buildPlaidExchangeFailedRecentlyResponse({
              retryAfterMs: existingAttemptState.retryAfterMs,
              cors,
              buildHeaders,
            });
          }
          const exchangeCooldownResponse = await buildPlaidCooldownResponse({
            env,
            db: env.DB,
            userId: plaidActor.userId,
            actorId: plaidActor.actorId,
            action: "exchange",
            scope: replaceItemId || "global",
            cooldownMs: PLAID_EXCHANGE_COOLDOWN_MS,
            message: "Please wait a moment before trying to connect or reconnect this bank again.",
            cors,
            workerLog,
            bypassLimit: "plaid-exchange-cooldown",
          });
          if (exchangeCooldownResponse) return exchangeCooldownResponse;

          const { results: existingItems } = await env.DB.prepare(
            "SELECT access_token, item_id FROM plaid_items WHERE user_id = ?"
          ).bind(plaidActor.userId).all();
          const replacementItem = replaceItemId
            ? await getDbFirstResult(
                env.DB,
                "SELECT user_id, access_token FROM plaid_items WHERE item_id = ? AND user_id = ?",
                [replaceItemId, plaidActor.userId]
              )
            : null;
          if (replaceItemId && !replacementItem?.access_token) {
            return new Response(
              JSON.stringify({
                error: "plaid_item_not_found",
                message: "This bank connection is no longer active. Remove it, then link the bank again if you still use it.",
              }),
              {
                status: 404,
                headers: buildHeaders(cors, { "Content-Type": "application/json" }),
              }
            );
          }
          const isReconnectExchange = Boolean(replacementItem?.access_token);
          const existingCount = Math.max(0, (existingItems?.length || 0) - (isReconnectExchange ? 1 : 0));
          const institutionLimit = PLAID_INSTITUTION_LIMITS[tierId] || PLAID_INSTITUTION_LIMITS.free;

          if (!isReconnectExchange && existingCount >= institutionLimit) {
            return new Response(
              JSON.stringify({
                error: "institution_limit",
                message: `Your ${tierId === "pro" ? "Pro" : "Free"} plan allows up to ${institutionLimit} Plaid institution${institutionLimit === 1 ? "" : "s"}.`,
              }),
              {
                status: 403,
                headers: buildHeaders(cors, { "Content-Type": "application/json" }),
              }
            );
          }

          const dailyExchangeCap = getPlaidDailyExchangeCap(env, tierId);
          const dailyExchangeUsage = await loadPlaidConnectionChurnDaily(
            env.DB,
            plaidActor.userId,
            exchangeAction
          );
          if (dailyExchangeUsage.attemptCount >= dailyExchangeCap) {
            const allowlistedExchangeActor = isPlaidUnlimitedExchangeActor(env, plaidActor.actorId);
            if (allowlistedExchangeActor) {
              logUnlimitedActorBypass(workerLog, env, {
                actorId: plaidActor.actorId,
                subsystem: "plaid-connection",
                limit: "plaid-daily-exchange-cap",
                tier: tierId,
                action: exchangeAction,
                attempts: dailyExchangeUsage.attemptCount,
                configuredLimit: dailyExchangeCap,
              });
            } else {
              workerLog(env, "warn", "plaid-connection-churn", "Daily Plaid connection exchange cap reached.", {
                tier: tierId,
                action: exchangeAction,
                attempts: dailyExchangeUsage.attemptCount,
                limit: dailyExchangeCap,
              });
              return new Response(
                JSON.stringify({
                  error: "connection_churn_limit",
                  message: "Too many bank connection attempts today. Please try again tomorrow or use the existing cached balances.",
                  limit: dailyExchangeCap,
                  attempts: dailyExchangeUsage.attemptCount,
                }),
                {
                  status: 429,
                  headers: buildHeaders(cors, {
                    "Content-Type": "application/json",
                    "Retry-After": String(24 * 60 * 60),
                  }),
                }
              );
            }
          }

          const attemptClaim = await claimPlaidLinkAttemptForExchange(env.DB, {
            userId: plaidActor.userId,
            linkAttemptId,
            mode: replaceItemId ? "reconnect" : "new",
            replaceItemId,
          });
          if (attemptClaim.state === "completed" && attemptClaim.itemId) {
            return buildPlaidExchangeIdempotentResponse(attemptClaim.itemId, cors, buildHeaders);
          }
          if (attemptClaim.state === "in_progress") {
            return buildPlaidExchangeInProgressResponse({
              retryAfterMs: attemptClaim.retryAfterMs,
              cors,
              buildHeaders,
            });
          }
          if (attemptClaim.state === "failed_recently") {
            return buildPlaidExchangeFailedRecentlyResponse({
              retryAfterMs: attemptClaim.retryAfterMs,
              cors,
              buildHeaders,
            });
          }

          plaidEndpoint = "/item/public_token/exchange";
          plaidBody = {
            client_id: env.PLAID_CLIENT_ID,
            secret: env.PLAID_SECRET,
            public_token: reqBody.publicToken,
          };

          let plaidData;
          try {
            const plaidRes = await fetchWithTimeout(`${plaidDomain}${plaidEndpoint}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(plaidBody),
            }, PLAID_TIMEOUT_MS);

            if (!plaidRes.ok) throw new Error("Plaid exchange failed");
            plaidData = await plaidRes.json();
            await recordPlaidConnectionChurnDaily(env.DB, {
              userId: plaidActor.userId,
              action: exchangeAction,
              success: true,
            });
          } catch (exchangeErr) {
            await recordPlaidConnectionChurnDaily(env.DB, {
              userId: plaidActor.userId,
              action: exchangeAction,
              success: false,
            });
            await failPlaidLinkAttempt(env.DB, {
              userId: plaidActor.userId,
              linkAttemptId,
              errorCode: getPlaidAttemptErrorCode(exchangeErr),
            });
            throw exchangeErr;
          }

          // Store Access Token + Item ID mapping in D1
          if (env.DB) {
            if (replacementItem?.access_token) {
              try {
                await fetchPlaidJson(plaidDomain, "/item/remove", env, {
                  access_token: replacementItem.access_token,
                });
              } catch (removeErr) {
                workerLog(env, "warn", "plaid-proxy", "Failed to revoke replaced Plaid item", {
                  error: removeErr,
                  replaceItemId,
                });
              }
            }
            if (replaceItemId && replaceItemId !== plaidData.item_id) {
              await env.DB.prepare("DELETE FROM sync_data WHERE user_id = ? AND item_id = ?").bind(plaidActor.userId, replaceItemId).run();
              await env.DB.prepare("DELETE FROM plaid_items WHERE item_id = ? AND user_id = ?").bind(replaceItemId, plaidActor.userId).run();
            }
            await env.DB.prepare(
              "INSERT OR REPLACE INTO plaid_items (item_id, user_id, access_token, transactions_cursor) VALUES (?, ?, ?, ?)"
            ).bind(plaidData.item_id, plaidActor.userId, plaidData.access_token, null).run();
          }
          await completePlaidLinkAttempt(env.DB, {
            userId: plaidActor.userId,
            linkAttemptId,
            itemId: plaidData.item_id,
          });
          await markPlaidAction(env.DB, plaidActor.userId, "exchange", replaceItemId || "global");

          return new Response(
            JSON.stringify({
              item_id: plaidData.item_id,
            }),
            {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            }
          );
        
}

async function handlePlaidDisconnectRoute(context) {
  if (context.url.pathname !== "/plaid/disconnect") return null;
  const { request: _request, url: _url, env, ctx: _ctx, cors, buildHeaders, fetchWithTimeout: _fetchWithTimeout, plaidActor, plaidDomain, reqBody, workerLog, getPlaidCostTierId: _getPlaidCostTierId, getPlaidCooldownMs: _getPlaidCooldownMs, isPlaidCostTierEnforced: _isPlaidCostTierEnforced } = context;
  let plaidEndpoint = "";
  let plaidBody = {};

          let accessToken = reqBody.accessToken || "";
          const itemId = String(reqBody.itemId || "").trim();
          let ownedItemId = "";
          let ownedUserId = plaidActor.userId;

          if (accessToken && env.DB) {
            const ownedToken = await getDbFirstResult(
              env.DB,
              "SELECT user_id, item_id, access_token FROM plaid_items WHERE access_token = ? AND user_id = ?",
              [accessToken, plaidActor.userId]
            );
            accessToken = ownedToken?.access_token || "";
            ownedItemId = ownedToken?.item_id || "";
            ownedUserId = ownedToken?.user_id || plaidActor.userId;
          }

          if (!accessToken && itemId && env.DB) {
            const itemRow = await getDbFirstResult(
              env.DB,
              "SELECT user_id, item_id, access_token FROM plaid_items WHERE item_id = ? AND user_id = ?",
              [itemId, plaidActor.userId]
            );
            accessToken = itemRow?.access_token || "";
            ownedItemId = itemRow?.item_id || itemId;
            ownedUserId = itemRow?.user_id || plaidActor.userId;
          }

          if (!accessToken) {
            return new Response(JSON.stringify({ error: "Plaid item not found for actor" }), {
              status: 404,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }

          plaidEndpoint = "/item/remove";
          plaidBody = {
            client_id: env.PLAID_CLIENT_ID,
            secret: env.PLAID_SECRET,
            access_token: accessToken,
          };
          try {
            await fetchPlaidJson(plaidDomain, plaidEndpoint, env, plaidBody);
          } catch (removeErr) {
            const errorCode = String(removeErr?.plaidErrorCode || removeErr?.plaidError?.error_code || "").toUpperCase();
            if (errorCode !== "INVALID_ACCESS_TOKEN") {
              throw removeErr;
            }
            workerLog(env, "warn", "plaid-proxy", "Plaid item was already invalid during disconnect; cleaning local rows.", {
              itemId: ownedItemId || itemId || null,
              error: removeErr,
            });
          }
          if (env.DB && ownedItemId) {
            await env.DB.prepare("DELETE FROM sync_data WHERE user_id = ? AND item_id = ?").bind(ownedUserId, ownedItemId).run();
            await env.DB.prepare("DELETE FROM plaid_items WHERE item_id = ? AND user_id = ?").bind(ownedItemId, plaidActor.userId).run();
          }
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        
}
export async function handlePlaidConnectionRoute(context) {
  for (const handler of [handlePlaidItemsRoute, handlePlaidLinkTokenRoute, handlePlaidExchangeRoute, handlePlaidLinkAttemptStatusRoute, handlePlaidDisconnectRoute]) {
    const response = await handler(context);
    if (response) return response;
  }
  return null;
}
