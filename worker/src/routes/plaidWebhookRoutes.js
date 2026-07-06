import { reserveRateLimit } from "../lib/aiQuota.js";
import { resolveStoredUserTier } from "../lib/revenueCat.js";
import { getStoredSyncRow } from "../lib/plaidSync.js";
import { recordPlaidUsageDaily } from "../lib/plaidRoi.js";
import { PLAID_WEBHOOK_REFRESH_COOLDOWNS } from "../lib/plaidConfig.js";
import {
  getPlaidDatasetTimestamp,
  recordPlaidUsageAttributionBestEffort,
  refreshPlaidItemCache,
} from "../lib/plaidCache.js";

const PLAID_WEBHOOK_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_PLAID_WEBHOOK_ITEM_LIMIT = 10;
const DEFAULT_PLAID_WEBHOOK_IP_LIMIT = 120;
const PLAID_WEBHOOK_MAX_AGE_SECONDS = 5 * 60;
const PLAID_WEBHOOK_KEY_CACHE_MS = 6 * 60 * 60 * 1000;
const plaidWebhookKeyCache = new Map();

function decodeBase64Url(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

function constantTimeEqual(left, right) {
  const leftBytes = new TextEncoder().encode(String(left || ""));
  const rightBytes = new TextEncoder().encode(String(right || ""));
  let mismatch = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    mismatch |= (leftBytes[index] || 0) ^ (rightBytes[index] || 0);
  }
  return mismatch === 0;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function getPlaidWebhookVerificationKey({ kid, env, plaidDomain, fetchWithTimeout }) {
  const now = Date.now();
  const cached = plaidWebhookKeyCache.get(kid);
  if (cached && cached.cacheUntil > now) return cached.key;

  const response = await fetchWithTimeout(
    `${plaidDomain}/webhook_verification_key/get`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: env.PLAID_CLIENT_ID,
        secret: env.PLAID_SECRET,
        key_id: kid,
      }),
    },
    8_000
  );
  if (!response.ok) throw new Error(`Plaid verification key request failed: ${response.status}`);

  const payload = await response.json();
  const key = payload?.key;
  if (
    !key ||
    key.kid !== kid ||
    key.alg !== "ES256" ||
    key.kty !== "EC" ||
    key.crv !== "P-256" ||
    key.use !== "sig" ||
    !key.x ||
    !key.y
  ) {
    throw new Error("Plaid returned an invalid webhook verification key");
  }

  const expiresAtMs = Number(key.expired_at) > 0 ? Number(key.expired_at) * 1000 : Number.POSITIVE_INFINITY;
  if (expiresAtMs <= now) throw new Error("Plaid returned an expired webhook verification key");
  plaidWebhookKeyCache.set(kid, {
    key,
    cacheUntil: Math.min(now + PLAID_WEBHOOK_KEY_CACHE_MS, expiresAtMs),
  });
  return key;
}

export async function verifyPlaidWebhook({ request, rawBody, env, plaidDomain, fetchWithTimeout, now = Date.now() }) {
  const token = String(request.headers.get("Plaid-Verification") || "").trim();
  if (token.length > 8_192) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) return false;

  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    return false;
  }
  const kid = String(header?.kid || "");
  if (header?.alg !== "ES256" || !/^[A-Za-z0-9_-]{1,128}$/.test(kid)) return false;

  const issuedAt = Number(payload?.iat);
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isInteger(issuedAt) || issuedAt > nowSeconds + 60 || nowSeconds - issuedAt > PLAID_WEBHOOK_MAX_AGE_SECONDS) {
    return false;
  }
  if (!/^[a-f0-9]{64}$/i.test(String(payload?.request_body_sha256 || ""))) return false;

  const jwk = await getPlaidWebhookVerificationKey({ kid, env, plaidDomain, fetchWithTimeout });
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  const signatureValid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    decodeBase64Url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!signatureValid) return false;

  const bodyHash = await sha256Hex(rawBody);
  return constantTimeEqual(bodyHash, payload.request_body_sha256);
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function sanitizeRateLimitKeyPart(value, fallback = "unknown") {
  const normalized = String(value || "").trim();
  if (!normalized) return fallback;
  return normalized.replace(/[^a-zA-Z0-9_.:@-]/g, "_").slice(0, 160);
}

function readClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "";
}

async function enforcePlaidWebhookRateLimit(request, env, itemId, { includeItem = true, includeIp = true } = {}) {
  if (!env?.RATE_LIMITER) return { allowed: true };
  const windowMs = parsePositiveInteger(env.PLAID_WEBHOOK_RATE_LIMIT_WINDOW_MS, PLAID_WEBHOOK_RATE_LIMIT_WINDOW_MS);
  const now = Date.now();
  const periodKey = `plaid-webhook:${Math.floor(now / windowMs)}`;
  const resetAt = (Math.floor(now / windowMs) + 1) * windowMs;
  const retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
  const itemLimit = parsePositiveInteger(env.PLAID_WEBHOOK_ITEM_LIMIT, DEFAULT_PLAID_WEBHOOK_ITEM_LIMIT);
  const ipLimit = parsePositiveInteger(env.PLAID_WEBHOOK_IP_LIMIT, DEFAULT_PLAID_WEBHOOK_IP_LIMIT);
  const checks = [];
  if (includeItem) {
    checks.push({
      key: `plaid-webhook-item-${sanitizeRateLimitKeyPart(itemId, "unknown-item")}`,
      limit: itemLimit,
    });
  }
  if (includeIp) {
    checks.push({
      key: `plaid-webhook-ip-${sanitizeRateLimitKeyPart(readClientIp(request), "unknown-ip")}`,
      limit: ipLimit,
    });
  }

  for (const check of checks) {
    const reserved = await reserveRateLimit({
      allowed: true,
      count: 0,
      remaining: check.limit,
      limit: check.limit,
      retryAfter,
      key: check.key,
      periodKey,
    }, env);
    if (!reserved.allowed) {
      return { allowed: false, retryAfter, limit: check.limit };
    }
  }

  return { allowed: true };
}

export async function handlePlaidWebhookRoute(context) {
  if (context.url.pathname !== "/plaid/webhook") return null;
  const { request, url: _url, env, ctx, cors, buildHeaders, fetchWithTimeout, plaidActor: _plaidActor, plaidDomain, reqBody, rawBody, workerLog, getPlaidCostTierId: _getPlaidCostTierId, getPlaidCooldownMs, isPlaidCostTierEnforced } = context;
  let _plaidEndpoint = "";
  let _plaidBody = {};

          // ── Plaid Webhook Receiver ────────────────────────
          const webhookCode = reqBody.webhook_code || "UNKNOWN";
          const itemId = reqBody.item_id || "";
          const preVerificationRateLimit = await enforcePlaidWebhookRateLimit(request, env, itemId, {
            includeItem: false,
            includeIp: true,
          });
          if (!preVerificationRateLimit.allowed) {
            return new Response(JSON.stringify({ error: "rate_limited" }), {
              status: 429,
              headers: buildHeaders(cors, {
                "Content-Type": "application/json",
                "Retry-After": String(preVerificationRateLimit.retryAfter),
              }),
            });
          }

          let verified = false;
          try {
            verified = await verifyPlaidWebhook({ request, rawBody, env, plaidDomain, fetchWithTimeout });
          } catch (error) {
            workerLog(env, "error", "plaid-webhook", "Webhook verification unavailable", { error });
            return new Response(JSON.stringify({ error: "webhook_verification_unavailable" }), {
              status: 503,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }
          if (!verified) {
            return new Response(JSON.stringify({ error: "invalid_webhook_signature" }), {
              status: 401,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }

          const itemRateLimit = await enforcePlaidWebhookRateLimit(request, env, itemId, {
            includeItem: true,
            includeIp: false,
          });
          if (!itemRateLimit.allowed) {
            return new Response(JSON.stringify({ error: "rate_limited" }), {
              status: 429,
              headers: buildHeaders(cors, {
                "Content-Type": "application/json",
                "Retry-After": String(itemRateLimit.retryAfter),
              }),
            });
          }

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
