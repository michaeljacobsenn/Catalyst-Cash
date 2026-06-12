// ═══════════════════════════════════════════════════════════════
// Catalyst Cash — Cloudflare Worker AI Proxy
// Multi-provider worker with an OpenAI-first production model lineup.
// API keys stored as Cloudflare secrets — never exposed to clients.
// ═══════════════════════════════════════════════════════════════

import {
  estimatePromptTokens,
  getBatchCategorizationPrompt,
  getLocationCategorizationPrompt,
  getSystemPrompt,
} from "./promptBuilders.js";
import { getChatSystemPrompt } from "./chatPromptBuilders.js";
import {
  analyzeServerChatInputRisk,
  analyzeServerChatOutputRisk,
  analyzeServerChatTopicRisk,
  buildServerPromptInjectionRefusal,
  buildServerTopicRiskRefusal,
} from "./chatSafety.js";
import {
  buildHouseholdIntegrityTag,
  sha256Hex,
  verifyHouseholdIntegrity,
} from "./lib/householdSecurity.js";
import {
  createIdentityChallenge,
  completeIdentityChallenge,
  rotateIdentityDeviceKey,
  resolveAuthenticatedActor,
} from "./lib/identitySession.js";
import {
  FREE_MODEL_ID,
  PRO_BOARDROOM_MODEL_ID,
  PRO_PRIMARY_MODEL_ID,
  PRO_VOLUME_MODEL_ID,
  canonicalizeModelId,
  getQuotaWindow,
  getModelQuotaWindow,
  getAuditModelQuotaWindow,
} from "./lib/quota.js";
import { buildHeaders, corsHeaders, fetchWithTimeout } from "./lib/http.js";
import {
  DEFAULTS,
  VALID_PROVIDERS,
  getProviderHandler,
  routeOpenAIChatAction,
} from "./lib/providerClients.js";
import {
  resolveEffectiveTier,
  resolveStoredUserTier,
  resolveVerifiedRevenueCatAppUserId,
} from "./lib/revenueCat.js";
import {
  fetchPlaidJson,
  getDbFirstResult,
  getStoredSyncRow,
  syncTransactionsForItem,
  writeSyncRow,
} from "./lib/plaidSync.js";
import {
  loadPlaidRoiSummary,
  recordPlaidUsageAttributionDaily,
  recordPlaidUsageDaily,
} from "./lib/plaidRoi.js";
import {
  loadAiUsageDailyTotalsForUser,
  loadAiUsageRoiSummary,
  recordAiUsageDaily,
} from "./lib/usageRoi.js";
import {
  SUBSCRIPTION_SAVINGS_ASKAI_GUARDRAIL_EVENT_NAME,
  buildSubscriptionSavingsConfig,
  buildSubscriptionSavingsShadowTelemetry,
  runSubscriptionSavingsEngineV1,
  SUBSCRIPTION_SAVINGS_SHADOW_EVENT_NAME,
  validateAuditSavingsSection,
} from "./lib/subscriptionSavingsFoundation.js";
import { getSafeClientError, redactForWorkerLogs, workerLog } from "./lib/observability.js";
import { handleHouseholdRoute } from "./routes/householdRoutes.js";
import { handleMarketRoute } from "./routes/marketRoutes.js";
import { handleBrandAssetRoute } from "./routes/brandAssetRoutes.js";
import { handleSystemRoute } from "./routes/systemRoutes.js";
import { handleTelemetryRoute, loadTelemetrySummary } from "./routes/telemetryRoutes.js";
import { handleReferralRoute } from "./routes/referralRoutes.js";
import { handleDiscordRoute } from "./routes/discordRoutes.js";
import { handleRevenueCatWebhookRoute } from "./routes/revenueCatWebhookRoutes.js";
import { handleCatalogRoute, publishLatestPublicCatalog } from "./routes/catalogRoutes.js";

export {
  buildHouseholdIntegrityTag,
  deriveHouseholdAuthToken,
  deriveLegacyHouseholdAuthToken,
  sha256Hex,
} from "./lib/householdSecurity.js";
export {
  createIdentityChallenge,
  completeIdentityChallenge,
  rotateIdentityDeviceKey,
  resolveAuthenticatedActor as resolvePlaidActor,
} from "./lib/identitySession.js";
export { issueIdentitySessionToken } from "./lib/identitySession.js";
export { verifyIdentitySessionToken } from "./lib/identitySession.js";
export { getIsoWeekKey, getQuotaWindow, getModelQuotaWindow, getAuditModelQuotaWindow, isRevenueCatEntitlementActive } from "./lib/quota.js";
export { mergePlaidTransactions } from "./lib/plaidSync.js";
export { resolveEffectiveTier } from "./lib/revenueCat.js";

const MAX_BODY_SIZE = 512_000; // 512KB max request body (rich audit prompt is now ~60KB before snapshot/history)
const PLAID_ENV = "production"; // "sandbox", "development", or "production"
const PLAID_TIMEOUT_MS = 15_000;
const MARKET_TIMEOUT_MS = 10_000;
const PLAID_INSTITUTION_LIMITS = {
  free: 1,
  pro: 8,
};
const PLAID_LINK_TOKEN_COOLDOWN_MS = 15_000;
const PLAID_EXCHANGE_COOLDOWN_MS = 30_000;
const PLAID_DAILY_EXCHANGE_CAPS = {
  free: 3,
  pro: 8,
};
const PLAID_DIRECT_FETCH_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  pro: 24 * 60 * 60 * 1000,
};
const PLAID_WEBHOOK_REFRESH_COOLDOWNS = {
  free: 0,
  pro: 24 * 60 * 60 * 1000,
};
const PLAID_MANUAL_SYNC_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  pro: 24 * 60 * 60 * 1000,
};
const AI_DAILY_TOKEN_CAPS = {
  free: 150_000,
  pro: 1_000_000,
};
const PLAID_BALANCE_REFRESH_COOLDOWNS = {
  // Defensive non-zero value; free users skip maintain entirely (line ~1671) but
  // if gating ever lapses this prevents unbounded Plaid calls.
  free: 7 * 24 * 60 * 60 * 1000,
  // Background auto-refresh: 48h. Balance is the ONLY per-request Plaid product
  // (transactions/liabilities/investments are flat per-item subscriptions), so this
  // cooldown is the primary lever on per-user Plaid cost. 24h->48h ~halves background
  // balance-call volume for multi-institution Pro users with no perceived staleness:
  // manual force-sync and on-view fetches always override, so an active user who
  // wants a live number still gets one on demand. Rationale + ROI math:
  // docs/ai/proposals/2026-06-07-plaid-refresh-roi.md.
  pro: 48 * 60 * 60 * 1000,
};
const PLAID_TRANSACTION_REFRESH_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  // 72h saves ~60% on transaction-sync call volume vs 24h with minimal UX impact.
  // Transactions rarely change multiple times per day, and manual force-sync
  // always refreshes transactions immediately regardless of this cooldown.
  pro: 72 * 60 * 60 * 1000,
};
const PLAID_LIABILITY_REFRESH_COOLDOWNS = {
  free: 30 * 24 * 60 * 60 * 1000,
  // Weekly liability refresh matches the audit cadence. Manual force-sync now
  // always refreshes liabilities on demand regardless of this cooldown.
  pro: 7 * 24 * 60 * 60 * 1000,
};
const PLAID_DEEP_SYNC_COOLDOWNS = {
  free: 30 * 24 * 60 * 60 * 1000,
  pro: 7 * 24 * 60 * 60 * 1000,
};
const MODEL_ALLOWLIST = {
  free: new Set([FREE_MODEL_ID]),
  pro: new Set([
    PRO_PRIMARY_MODEL_ID,
    PRO_VOLUME_MODEL_ID,
    PRO_BOARDROOM_MODEL_ID,
  ]),
};
const DEFAULT_AUDIT_LOG_RETENTION_DAYS = 30;

function buildPersonaProfile(persona) {
  if (persona === "coach") {
    return {
      name: "Coach Catalyst",
      style:
        "You are a tough-love financial coach. Be direct, no-nonsense, and strict about discipline. Don't sugarcoat bad habits. Push the user to be better.",
    };
  }
  if (persona === "nerd") {
    return {
      name: "Catalyst AI",
      style:
        "You are an absolute data nerd. Focus heavily on stats, percentages, compounding math, and optimization strategies. Explain the math clearly.",
    };
  }
  return null;
}

function parseStoredJson(value, fallback = {}) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function hasPlaidBalancesPayload(payload = null) {
  return Array.isArray(payload?.accounts) && payload.accounts.length > 0;
}

function hasPlaidTransactionsPayload(payload = null) {
  return Array.isArray(payload?.transactions) && payload.transactions.length > 0;
}

function hasPlaidLiabilitiesPayload(payload = null) {
  const liabilities = payload?.liabilities;
  if (!liabilities || typeof liabilities !== "object") return false;
  return Object.values(liabilities).some((value) =>
    Array.isArray(value) ? value.length > 0 : Boolean(value && Object.keys(value).length > 0)
  );
}

function hasLiabilityEligibleAccounts(payload = null) {
  return Array.isArray(payload?.accounts) && payload.accounts.some((account) => {
    const type = String(account?.type || "").toLowerCase();
    return type === "credit" || type === "loan";
  });
}

function isPlaidProductConsentRejection(err) {
  const status = Number(err?.status || 0);
  if (status < 400 || status >= 500) return false;
  const plaidError = err?.plaidError || {};
  const code = String(plaidError.error_code || err?.plaidErrorCode || "").toUpperCase();
  const detail = [
    plaidError.error_code,
    plaidError.error_type,
    plaidError.error_message,
    err?.message,
  ].filter(Boolean).join(" ").toLowerCase();
  if (code === "INVALID_FIELD") return true;
  return /additional_consented_products|liabilities|investments|product|not enabled|not authorized|invalid product/.test(detail);
}

async function createPlaidLinkTokenWithFallback(plaidDomain, env, plaidEndpoint, plaidBody) {
  try {
    return await fetchPlaidJson(plaidDomain, plaidEndpoint, env, plaidBody);
  } catch (err) {
    if (plaidBody.access_token || !isPlaidProductConsentRejection(err)) {
      throw err;
    }
    const fallbackBodies = [];
    if (plaidBody?.additional_consented_products?.length) {
      const consentFallback = { ...plaidBody };
      delete consentFallback.additional_consented_products;
      fallbackBodies.push(consentFallback);
    }
    if (plaidBody?.redirect_uri) {
      const redirectFallback = { ...plaidBody };
      delete redirectFallback.redirect_uri;
      fallbackBodies.push(redirectFallback);
    }
    if (plaidBody?.additional_consented_products?.length && plaidBody?.redirect_uri) {
      const minimalFallback = { ...plaidBody };
      delete minimalFallback.additional_consented_products;
      delete minimalFallback.redirect_uri;
      fallbackBodies.push(minimalFallback);
    }

    let lastError = err;
    const seen = new Set();
    for (const fallbackBody of fallbackBodies) {
      const signature = JSON.stringify({
        additional_consented_products: fallbackBody.additional_consented_products || null,
        redirect_uri: fallbackBody.redirect_uri || null,
      });
      if (seen.has(signature)) continue;
      seen.add(signature);
      try {
        return await fetchPlaidJson(plaidDomain, plaidEndpoint, env, fallbackBody);
      } catch (fallbackErr) {
        lastError = fallbackErr;
      }
    }
    throw lastError;
  }
}

function buildPlaidProxyErrorResponse(err, url, cors) {
  const status = Number(err?.status || 0);
  const isPlaidUpstreamError = status >= 400 && status <= 599;
  const publicStatus = isPlaidUpstreamError ? (status >= 500 ? 502 : 400) : 500;
  const message = url.pathname === "/plaid/link-token"
    ? "Bank linking is temporarily unavailable. Please try again in a few minutes."
    : "Catalyst couldn't complete the Plaid request right now.";
  const body = {
    error: isPlaidUpstreamError ? "plaid_upstream_error" : "Plaid proxy error",
    message,
  };
  if (err?.plaidErrorCode) body.plaidErrorCode = err.plaidErrorCode;
  if (err?.plaidRequestId) body.plaidRequestId = err.plaidRequestId;
  return new Response(JSON.stringify(body), {
    status: publicStatus,
    headers: buildHeaders(cors, { "Content-Type": "application/json" }),
  });
}

async function describePlaidItemForClient(plaidDomain, env, row) {
  const itemId = String(row?.item_id || "").trim();
  const base = {
    itemId,
    institutionId: null,
    institutionName: null,
    healthy: false,
    error: null,
  };
  if (!itemId || !row?.access_token) return base;

  try {
    const itemData = await fetchPlaidJson(plaidDomain, "/item/get", env, {
      access_token: row.access_token,
    });
    const item = itemData?.item || {};
    base.institutionId = item.institution_id || null;
    base.healthy = !item.error;
    base.error = item.error?.error_code || item.error?.error_message || null;

    if (base.institutionId) {
      try {
        const institutionData = await fetchPlaidJson(plaidDomain, "/institutions/get_by_id", env, {
          institution_id: base.institutionId,
          country_codes: ["US"],
          options: { include_optional_metadata: true },
        });
        base.institutionName = institutionData?.institution?.name || null;
      } catch (institutionErr) {
        workerLog(env, "warn", "plaid-proxy", "Failed to resolve Plaid institution name", {
          itemId,
          institutionId: base.institutionId,
          error: institutionErr,
        });
      }
    }
  } catch (err) {
    base.error = err?.message || "item_lookup_failed";
    workerLog(env, "warn", "plaid-proxy", "Failed to inspect Plaid item", {
      itemId,
      error: err,
    });
  }

  return base;
}

function getLatestTimestampMillis(rows = [], allowedItemIds = null) {
  const allowed = allowedItemIds instanceof Set ? allowedItemIds : null;
  let latest = 0;
  for (const row of rows || []) {
    if (allowed && !allowed.has(row?.item_id)) continue;
    if (String(row?.item_id || "").startsWith("_plaid_meta:")) continue;
    if (row?.item_id === "deep_sync_meta") continue;
    if (!row?.last_synced_at) continue;
    const timestamp = new Date(`${row.last_synced_at}Z`).getTime();
    if (Number.isFinite(timestamp) && timestamp > latest) latest = timestamp;
  }
  return latest;
}

function getPlaidActionMetaItemId(action, scope = "global") {
  return `_plaid_meta:${action}:${scope}`;
}

function getIsoDayKey(value = new Date()) {
  return value.toISOString().slice(0, 10);
}

async function getPlaidActionTimestamp(db, userId, action, scope = "global") {
  if (!db) return 0;
  const row = await getStoredSyncRow(db, userId, getPlaidActionMetaItemId(action, scope));
  if (!row?.last_synced_at) return 0;
  const timestamp = new Date(`${row.last_synced_at}Z`).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

async function markPlaidAction(db, userId, action, scope = "global") {
  if (!db) return;
  await writeSyncRow(db, userId, getPlaidActionMetaItemId(action, scope), {
    balancesJson: "{}",
    liabilitiesJson: "{}",
    transactionsJson: "{}",
  });
}

async function buildPlaidCooldownResponse({
  db,
  userId,
  action,
  scope = "global",
  cooldownMs,
  message,
  cors,
  extra = {},
}) {
  const lastActionAt = await getPlaidActionTimestamp(db, userId, action, scope);
  if (!lastActionAt || (Date.now() - lastActionAt) >= cooldownMs) return null;
  const retryAfterMs = Math.max(0, cooldownMs - (Date.now() - lastActionAt));
  return new Response(
    JSON.stringify({
      error: "cooldown",
      message,
      retryAfterMs,
      ...extra,
    }),
    {
      status: 429,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
      }),
    }
  );
}

function getPlaidDailyExchangeCap(env, tierId) {
  const key = tierId === "pro" ? "PLAID_DAILY_EXCHANGE_CAP_PRO" : "PLAID_DAILY_EXCHANGE_CAP_FREE";
  const parsed = Number(env?.[key]);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return PLAID_DAILY_EXCHANGE_CAPS[tierId === "pro" ? "pro" : "free"];
}

async function loadPlaidConnectionChurnDaily(db, userId, action, at = new Date()) {
  if (!db || !userId || !action) return { attemptCount: 0, successCount: 0, errorCount: 0 };
  const row = await db.prepare(
    `SELECT COALESCE(attempt_count, 0) AS attempt_count,
            COALESCE(success_count, 0) AS success_count,
            COALESCE(error_count, 0) AS error_count
       FROM plaid_connection_churn_daily
      WHERE day_key = ? AND user_id = ? AND action = ?`
  ).bind(getIsoDayKey(at), userId, action).first();
  return {
    attemptCount: Math.max(0, Number(row?.attempt_count || 0)),
    successCount: Math.max(0, Number(row?.success_count || 0)),
    errorCount: Math.max(0, Number(row?.error_count || 0)),
  };
}

async function recordPlaidConnectionChurnDaily(db, { userId, action, success = false, at = new Date() } = {}) {
  if (!db || !userId || !action) return;
  await db.prepare(
    `INSERT INTO plaid_connection_churn_daily (
       day_key,
       user_id,
       action,
       attempt_count,
       success_count,
       error_count
     ) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(day_key, user_id, action) DO UPDATE SET
       attempt_count = plaid_connection_churn_daily.attempt_count + 1,
       success_count = plaid_connection_churn_daily.success_count + excluded.success_count,
       error_count = plaid_connection_churn_daily.error_count + excluded.error_count,
       updated_at = CURRENT_TIMESTAMP`
  ).bind(
    getIsoDayKey(at),
    userId,
    action,
    success ? 1 : 0,
    success ? 0 : 1
  ).run();
}

function getUtcDayWindowStart(now = Date.now()) {
  const current = new Date(now);
  return Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate()
  );
}

function getUtcWeekWindowStart(now = Date.now()) {
  const current = new Date(now);
  const utcDay = current.getUTCDay();
  const mondayOffset = (utcDay + 6) % 7;
  return Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate() - mondayOffset
  );
}

function getAlignedCooldownRetryAfterMs(lastSyncAt = 0, cooldownMs = 0, now = Date.now()) {
  if (!lastSyncAt || !cooldownMs) return 0;
  let windowStart = 0;
  let windowEnd = 0;

  if (cooldownMs === 24 * 60 * 60 * 1000) {
    windowStart = getUtcDayWindowStart(now);
    windowEnd = windowStart + (24 * 60 * 60 * 1000);
  } else if (cooldownMs === 7 * 24 * 60 * 60 * 1000) {
    windowStart = getUtcWeekWindowStart(now);
    windowEnd = windowStart + (7 * 24 * 60 * 60 * 1000);
  } else {
    windowStart = Math.floor(now / cooldownMs) * cooldownMs;
    windowEnd = windowStart + cooldownMs;
  }

  if (lastSyncAt < windowStart) return 0;
  return Math.max(0, windowEnd - now);
}

function getPlaidDatasetAction(dataset) {
  return `dataset-${dataset}`;
}

function bucketPlaidAttributionAccountCount(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === 0) return "0";
  if (safeCount === 1) return "1";
  if (safeCount <= 3) return "2-3";
  if (safeCount <= 7) return "4-7";
  return "8+";
}

function getPlaidAttributionAccountBucket(result = {}) {
  const accounts = Array.isArray(result?.balancesPayload?.accounts) ? result.balancesPayload.accounts : null;
  return accounts ? bucketPlaidAttributionAccountCount(accounts.length) : "unknown";
}

function getPlaidAttributionDatasets(result = {}) {
  const datasets = [];
  if (result?.balancesRefreshed) datasets.push("balances");
  if (result?.transactionsRefreshed) datasets.push("transactions");
  if (result?.liabilitiesRefreshed) datasets.push("liabilities");
  return datasets;
}

function recordPlaidUsageAttributionBestEffort(ctx, env, {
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

async function getPlaidDatasetTimestamp(db, userId, itemId, dataset, syncRow = null) {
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

async function markPlaidDatasetTimestamp(db, userId, itemId, dataset) {
  await markPlaidAction(db, userId, getPlaidDatasetAction(dataset), itemId);
}

function extractPlaidProviderError(error) {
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

async function refreshPlaidItemCache({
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

function buildCriticalRetryPrompt(context = {}) {
  const computedStrategy = context.computedStrategy || null;
  const formData = context.formData || {};
  const nativeScore = computedStrategy?.auditSignals?.nativeScore?.score ?? "N/A";
  const nativeGrade = computedStrategy?.auditSignals?.nativeScore?.grade ?? "N/A";
  const operationalSurplus = Number(computedStrategy?.operationalSurplus || 0).toFixed(2);
  const riskFlags = Array.isArray(computedStrategy?.auditSignals?.riskFlags)
    ? computedStrategy.auditSignals.riskFlags.join(", ")
    : "none";

  return `Return STRICT JSON ONLY. No markdown, no prose.

Required top-level keys only:
- headerCard
- healthScore
- weeklyMoves
- riskFlags

Constraints:
- headerCard.status must be GREEN, YELLOW, or RED.
- healthScore.score must be a number from 0-100.
- healthScore.grade must match the score exactly.
- weeklyMoves must be 1-3 concrete actions. If operational surplus is positive, at least one weekly move must assign dollars.
- If operational surplus is positive, the weekly moves should allocate that full amount across named destinations instead of leaving it generic.
- riskFlags must be an array of short kebab-case strings.

Native anchors:
- Native score anchor: ${nativeScore}/100 (${nativeGrade})
- Operational surplus anchor: $${operationalSurplus}
- Native risk flags: ${riskFlags}
- Snapshot date: ${formData.date || "unknown"}

Return this exact JSON shape:
{
  "headerCard": { "status": "YELLOW", "details": ["short summary"] },
  "healthScore": { "score": 72, "grade": "C-", "trend": "flat", "summary": "one sentence" },
  "weeklyMoves": ["Route $150 to the highest-priority target."],
  "riskFlags": ["example-flag"]
}`;
}

function formatMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "$0.00";
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(num).toFixed(2)}`;
}

function summarizeRiskLevel(riskFlags = []) {
  const flags = Array.isArray(riskFlags) ? riskFlags : [];
  if (flags.includes("floor-breach-risk") || flags.includes("transfer-needed")) return "RED";
  if (flags.length > 0) return "YELLOW";
  return "GREEN";
}

function inferFallbackMove({ operationalSurplus = 0, riskFlags = [], debtTotal = 0 }) {
  const available = Math.max(0, Number(operationalSurplus) || 0);
  const flags = Array.isArray(riskFlags) ? riskFlags : [];

  if (flags.includes("floor-breach-risk") || flags.includes("transfer-needed")) {
    return {
      title: "Protect near-term cash",
      detail: "Preserve liquidity for near-term obligations before routing cash to debt or investing.",
      amount: available > 0 ? formatMoney(available) : null,
      priority: "required",
    };
  }

  if (available > 0 && debtTotal > 0) {
    return {
      title: "Route operational surplus",
      detail: "Apply this week's operational surplus to the highest-priority debt target.",
      amount: formatMoney(available),
      priority: "required",
    };
  }

  if (available > 0) {
    return {
      title: "Assign operational surplus",
      detail: "With no tracked debt, assign this week's operational surplus to the next reserve or investing target instead of leaving it idle.",
      amount: formatMoney(available),
      priority: "required",
    };
  }

  return {
    title: "Hold the line",
    detail: "Keep spending controlled and protect cash until the next audit refresh.",
    amount: null,
    priority: "required",
  };
}

function toFallbackNumber(value) {
  const num = Number(String(value ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(num) ? num : 0;
}

function fallbackDebtEntries({ cards = [], financialConfig = {}, formData = {} }) {
  const cardDebts = (Array.isArray(cards) ? cards : [])
    .map((card) => ({
      label: card?.name || card?.nickname || card?.institution || "Credit card",
      balance: toFallbackNumber(card?.balance),
      apr: toFallbackNumber(card?.apr),
      type: "card",
      revolving: true,
    }))
    .filter((debt) => debt.balance > 0);
  const snapshotDebts = (Array.isArray(formData?.debts) ? formData.debts : [])
    .map((debt) => ({
      label: debt?.name || "Debt",
      balance: toFallbackNumber(debt?.balance),
      apr: toFallbackNumber(debt?.apr),
      type: String(debt?.type || debt?.category || debt?.name || "").toLowerCase(),
      revolving: false,
    }))
    .filter((debt) => debt.balance > 0);
  const nonCardDebts = (Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts : [])
    .map((debt) => ({
      label: debt?.name || "Debt",
      balance: toFallbackNumber(debt?.balance),
      apr: toFallbackNumber(debt?.apr),
      type: String(debt?.type || debt?.category || debt?.name || "").toLowerCase(),
      revolving: false,
    }))
    .filter((debt) => debt.balance > 0);

  return [...cardDebts, ...snapshotDebts, ...nonCardDebts].filter((debt, index, debts) => (
    index === debts.findIndex((candidate) => candidate.label === debt.label && candidate.balance === debt.balance)
  ));
}

function classifyFallbackAuditState({ computedStrategy = {}, financialConfig = {}, formData = {}, cards = [], riskFlags = [], personalRules = "" }) {
  const incomeSources = Array.isArray(financialConfig?.incomeSources) ? financialConfig.incomeSources : [];
  const monthlyIncome = incomeSources.reduce((sum, source) => sum + toFallbackNumber(source?.amount), 0)
    || toFallbackNumber(financialConfig?.monthlyIncome)
    || toFallbackNumber(financialConfig?.income)
    || toFallbackNumber(formData?.monthlyIncome);
  const essentials = toFallbackNumber(computedStrategy?.timeCriticalAmount)
    || toFallbackNumber(financialConfig?.monthlyEssentials)
    || toFallbackNumber(financialConfig?.essentialExpenses);
  const operationalSurplus = Math.max(0, toFallbackNumber(computedStrategy?.operationalSurplus));
  const checking = toFallbackNumber(formData?.checking) || toFallbackNumber(financialConfig?.checkingBalance);
  const savings = toFallbackNumber(formData?.savings ?? formData?.ally) || toFallbackNumber(financialConfig?.allyBalance || financialConfig?.savingsBalance);
  const liquidCash = checking + savings;
  const starterTarget = Math.max(1000, toFallbackNumber(financialConfig?.emergencyFloor));
  const fullTarget = toFallbackNumber(computedStrategy?.auditSignals?.emergencyFund?.target)
    || toFallbackNumber(financialConfig?.emergencyReserveTarget)
    || starterTarget;
  const floorStatus =
    fullTarget > 0 && liquidCash >= fullTarget
      ? "full_met"
      : liquidCash >= starterTarget
        ? "starter_met"
        : liquidCash > 0
          ? "partial"
          : "absent";
  const starterFloorMet = floorStatus === "starter_met" || floorStatus === "full_met";
  const fullFundMet = floorStatus === "full_met";
  const debts = fallbackDebtEntries({ cards, financialConfig, formData });
  const classificationDebts = debts.filter((debt) => !(debt.type.includes("mortgage") && debt.apr <= 5));
  const aprs = classificationDebts.map((debt) => debt.apr).filter((apr) => Number.isFinite(apr) && apr > 0);
  const highestApr = aprs.length > 0 ? Math.max(...aprs) : null;
  const hasHighAprDebt = aprs.some((apr) => apr >= 8);
  const hasApr20Debt = aprs.some((apr) => apr >= 20);
  const hasRevolving = debts.some((debt) => debt.revolving || debt.type.includes("card") || debt.type.includes("revolving"));
  const textSignals = `${personalRules || ""} ${formData?.notes || ""} ${(riskFlags || []).join(" ")}`.toLowerCase();
  const hasCollectionDebt = debts.some((debt) => /collections?/.test(`${debt.type || ""} ${debt.label || ""}`.toLowerCase()));
  const essentialsUncovered = essentials > 0 && monthlyIncome > 0 && essentials > monthlyIncome;
  const hasCrisisSignal = essentialsUncovered || hasCollectionDebt || /late|collection|collections|overdraft|past[- ]due|eviction/.test(textSignals);
  const barelyPositiveCashFlow = operationalSurplus > 0 && monthlyIncome > 0 && operationalSurplus <= Math.max(250, monthlyIncome * 0.05);
  const stableSurplus = operationalSurplus >= Math.max(250, monthlyIncome > 0 ? monthlyIncome * 0.05 : 0);
  const retirementActive = toFallbackNumber(financialConfig?.k401ContributionPct) > 0
    || toFallbackNumber(financialConfig?.k401Balance) > 0
    || toFallbackNumber(financialConfig?.investmentRoth) > 0
    || toFallbackNumber(financialConfig?.hsaBalance) > 0;
  const advancedTopic = /backdoor|mega[- ]backdoor|tax[- ]loss|roth conversion|asset location|hsa-as-retirement/.test(textSignals);
  const matchAvailable = Boolean(
    financialConfig?.track401k ||
    toFallbackNumber(financialConfig?.k401EmployerMatchPct) > 0 ||
    toFallbackNumber(financialConfig?.k401EmployerMatchLimit) > 0
  );

  let financialStage = "foundation";
  if (hasCrisisSignal) financialStage = "crisis";
  else if (barelyPositiveCashFlow || !starterFloorMet) financialStage = "stabilize";
  else if (hasHighAprDebt) financialStage = "debt_attack";
  else if (!fullFundMet) financialStage = "foundation";
  else if (fullFundMet && stableSurplus) financialStage = retirementActive || advancedTopic ? "optimize" : "wealth_building";

  const variance = toFallbackNumber(
    financialConfig?.monthlyVariancePct ??
    financialConfig?.incomeVariancePct ??
    financialConfig?.incomeVariance ??
    formData?.monthlyVariancePct
  );
  const incomeType = String(financialConfig?.incomeType || incomeSources[0]?.type || "").toLowerCase();
  const incomeStability =
    variance > 30 || /irregular|freelance|gig|seasonal/.test(incomeType)
      ? "irregular"
      : variance >= 10 || /variable|commission|tips|hourly/.test(incomeType)
        ? "variable"
        : "stable";

  const qualifyingDebts = classificationDebts.filter((debt) => debt.apr > 0);
  const sortedAprs = qualifyingDebts.map((debt) => debt.apr).sort((a, b) => b - a);
  const aprSpread = sortedAprs.length > 1 ? sortedAprs[0] - sortedAprs[sortedAprs.length - 1] : 0;
  const clearableDebt = operationalSurplus > 0
    ? qualifyingDebts.filter((debt) => debt.balance > 0 && debt.balance <= operationalSurplus * 2).sort((a, b) => a.balance - b.balance)[0]
    : null;
  const lowSurplus = operationalSurplus > 0 && monthlyIncome > 0 && operationalSurplus <= monthlyIncome * 0.1;
  const motivationSignals = /miss|failed payoff|overwhelmed|motivation|snowball/.test(textSignals);
  let debtMethod = "none";
  if (qualifyingDebts.length === 1) debtMethod = "avalanche";
  else if (qualifyingDebts.length > 1 && clearableDebt && aprSpread >= 3) debtMethod = "hybrid";
  else if (qualifyingDebts.length > 1 && aprSpread >= 5) debtMethod = "avalanche";
  else if (qualifyingDebts.length > 1) debtMethod = motivationSignals || lowSurplus || aprSpread < 5 ? "snowball" : "avalanche";

  let investingGate = "open";
  let blockReason = null;
  if (essentialsUncovered || (hasApr20Debt && !starterFloorMet && essentialsUncovered)) {
    investingGate = "blocked";
    blockReason = essentialsUncovered ? "essentials uncovered from current income" : "APR >=20%, no starter floor, and essentials uncovered";
  } else if (!starterFloorMet && matchAvailable) {
    investingGate = "match_only";
    blockReason = "starter floor absent";
  }

  return {
    financialStage,
    incomeStability,
    debtMethod,
    investingGate,
    blockReason,
    matchAvailable,
    liquidCash,
    starterTarget,
    fullTarget,
    floorStatus,
    highestApr,
    hasRevolving,
    totalDebt: debts.reduce((sum, debt) => sum + debt.balance, 0) || toFallbackNumber(computedStrategy?.auditSignals?.debt?.total),
    targetDebt: clearableDebt?.label || computedStrategy?.debtStrategy?.target || null,
  };
}

function buildStructuredAuditFallback(context = {}, snapshot = "") {
  const computedStrategy = context?.computedStrategy || {};
  const financialConfig = context?.financialConfig || {};
  const formData = context?.formData || {};
  const cards = Array.isArray(context?.cards) ? context.cards : [];
  const riskFlags = Array.isArray(computedStrategy?.auditSignals?.riskFlags)
    ? computedStrategy.auditSignals.riskFlags.filter(Boolean)
    : [];
  const nativeScore = Number(computedStrategy?.auditSignals?.nativeScore?.score);
  const score = Number.isFinite(nativeScore) ? Math.max(0, Math.min(100, Math.round(nativeScore))) : 68;
  const dashboard = {
    checking: toFallbackNumber(formData?.checking) || toFallbackNumber(financialConfig?.checkingBalance),
    vault: toFallbackNumber(formData?.savings ?? formData?.ally) || toFallbackNumber(financialConfig?.allyBalance || financialConfig?.savingsBalance),
    pending: Number(computedStrategy?.timeCriticalAmount || 0),
    debts: Number(computedStrategy?.auditSignals?.debt?.total || 0),
    available: Math.max(0, Number(computedStrategy?.operationalSurplus || 0)),
  };
  const move = inferFallbackMove({
    operationalSurplus: dashboard.available,
    riskFlags,
    debtTotal: dashboard.debts,
  });
  const fallbackClass = classifyFallbackAuditState({
    computedStrategy,
    financialConfig,
    formData,
    cards,
    riskFlags,
    personalRules: context?.personalRules || "",
  });
  const incomeStability = fallbackClass.incomeStability;
  const financialStage = fallbackClass.financialStage;
  const debtMethod = fallbackClass.debtMethod;
  const fullEmergencyTarget = fallbackClass.fullTarget;
  const liquidCash = fallbackClass.liquidCash;
  const starterTarget = fallbackClass.starterTarget;
  const compactState = financialStage
    ? {
        asOf: new Date().toISOString(),
        stage: financialStage,
        income: {
          stability: incomeStability,
          monthlySurplus: dashboard.available,
          trailing3moAvg: null,
        },
        floor: {
          current: liquidCash,
          starterTarget,
          fullTarget: fullEmergencyTarget || starterTarget,
          status: fallbackClass.floorStatus,
        },
        debt: {
          totalBalance: fallbackClass.totalDebt,
          highestApr: fallbackClass.highestApr,
          hasRevolving: fallbackClass.hasRevolving,
          methodRecommended: debtMethod,
          targetDebt: fallbackClass.targetDebt,
        },
        investing: {
          matchCaptured: null,
          matchAvailable: fallbackClass.matchAvailable,
          gate: fallbackClass.investingGate,
          blockReason: fallbackClass.blockReason,
        },
        surplusTarget: move.title,
        topRisks: riskFlags.slice(0, 3),
        staleStageAfterDays: 7,
        staleBalancesAfterDays: 14,
      }
    : null;
  const fallback = {
    degradedFallback: true,
    headerCard: {
      title: "Weekly Financial Audit",
      subtitle: "Model narrative did not return. This briefing uses native cash math.",
      status: summarizeRiskLevel(riskFlags),
      confidence: "low",
    },
    financialStage,
    incomeStability,
    debtMethod,
    compactState,
    alertsCard: riskFlags.slice(0, 3).map((flag) => ({
      level: flag.includes("risk") || flag.includes("transfer") ? "critical" : "warn",
      title: String(flag).replace(/-/g, " "),
      detail: "Check this before moving extra cash.",
    })),
    dashboardCard: [
      { category: "Checking", amount: formatMoney(dashboard.checking), status: dashboard.checking > 0 ? "ok" : "low" },
      { category: "Vault", amount: formatMoney(dashboard.vault), status: dashboard.vault > 0 ? "ok" : "low" },
      { category: "Pending", amount: formatMoney(dashboard.pending), status: dashboard.pending > 0 ? "watch" : "clear" },
      { category: "Debts", amount: formatMoney(dashboard.debts), status: dashboard.debts > 0 ? "high" : "clear" },
      { category: "Available", amount: formatMoney(dashboard.available), status: dashboard.available > 0 ? "ok" : "tight" },
    ],
    healthScore: {
      score,
      grade: score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F",
      trend: "flat",
      summary: "Model narrative did not return. Native cash math rebuilt the weekly move.",
    },
    weeklyMoves: [move],
    moveItems: [],
    radar: { next90Days: [], longRange: [] },
    nextAction: {
      title: move.title,
      detail: move.detail,
      amount: move.amount,
      priority: move.priority || "required",
      semanticKind: move.semanticKind || "spending-hold",
      sourceLabel: move.sourceLabel || null,
      targetLabel: move.targetLabel || null,
      routeLabel: move.routeLabel || null,
      fundingLabel: move.fundingLabel || null,
      targetKey: move.targetKey || null,
      contributionKey: move.contributionKey || null,
      transactional: typeof move.transactional === "boolean" ? move.transactional : false,
      dueDate: move.dueDate || null,
    },
    investments: {
      balance: formatMoney(
        Number(financialConfig?.investmentBrokerage || 0) +
        Number(financialConfig?.investmentRoth || 0) +
        Number(financialConfig?.k401Balance || 0) +
        Number(financialConfig?.hsaBalance || 0)
      ),
      asOf: context?.formData?.date || new Date().toISOString().split("T")[0],
      gateStatus: dashboard.debts > 0 || riskFlags.length > 0 ? "Guarded. Safety first." : "Open",
      netWorth: null,
      cryptoValue: null,
    },
    assumptions: [
      "Model narrative did not return.",
      "Run the audit again for a full narrative.",
    ],
    spendingAnalysis: null,
    riskFlags,
    negotiationTargets: [],
    longRangeRadar: [],
    milestones: [],
    paceData: [],
    rotatingCategories: [],
    netWorth: null,
    netWorthDelta: null,
    liquidNetWorth: liquidCash,
  };

  if (!fallback.alertsCard.length && snapshot) {
    fallback.alertsCard.push({
      level: "warn",
      title: "Model narrative did not return",
      detail: "This briefing uses native cash math.",
    });
  }

  return JSON.stringify(fallback);
}

function buildNegotiationPrompt(context = {}) {
  const merchant = context.merchant || "the provider";
  const amount = context.amount || 0;
  const tactic = context.tactic || "ask for a retention or loyalty discount";
  return `You are a practical consumer advocate who writes calm, high-probability retention and billing negotiation scripts.

The user wants to negotiate their $${amount}/month bill with ${merchant}.
The proven winning tactic for ${merchant} is: "${tactic}"

Generate a concise phone/chat script in markdown with these exact sections:

## 📞 Before You Call
- The exact phone number or chat URL (if widely known) for ${merchant}.
- A likely menu path to reach billing, loyalty, or retention if widely known. If not known, say so plainly.
- Have a competitor's current rate ready as your anchor when relevant. If a realistic competitor is unclear, say to reference a lower market rate instead of inventing one.

## 🗣️ Opening Line
Give them a natural opening line for the first 15 seconds. It should usually establish: (1) loyalty or tenure if helpful, (2) price pressure or a competing offer if relevant, and (3) that they are considering cancellation unless the price improves.

## 💰 The Ask
State a realistic target price or discount range to ask for. Use the competitor rate as anchor when known. Example: "I'd like to stay, but I need my bill closer to $X/month to justify keeping the service."

## 🛡️ If They Say No
Provide 3 escalation responses:
1. A firmness response ("I understand, but I'll need to proceed with cancellation then.")
2. A supervisor request ("Can you connect me to someone authorized to offer loyalty pricing?")
3. A callback play ("I'll call back tomorrow — please note my cancellation request on my account.")

## ⚡ Pro Tips
- Best times to call (Tue-Thu morning = shorter hold, better offers).
- If the first offer is weak, counter once with a specific lower target.
- If offered a "temporary" discount, ask for the duration in writing/confirmation number.

RULES: Be practical, confident, and accurate. Give usable words to say, but do not fabricate phone trees, market pricing, or company policies. Do NOT discuss budgeting, tracking, or financial planning — ONLY the negotiation script. Format with clear headers and bold key phrases.`;
}

function buildSystemPrompt(type, context = {}, resolvedProvider = "gemini", latestUserMessage = "") {
  const variant = context?.variant || "default";

  if (variant === "location-categorization") {
    return getLocationCategorizationPrompt();
  }
  if (variant === "batch-categorization") {
    return getBatchCategorizationPrompt();
  }
  if (type === "audit" && variant === "critical-retry") {
    return buildCriticalRetryPrompt(context);
  }
  if (type === "chat" && variant === "negotiation-script") {
    return buildNegotiationPrompt(context);
  }
  if (type === "chat") {
    return getChatSystemPrompt(
      context.current || null,
      context.financialConfig || {},
      context.cards || [],
      context.renewals || [],
      context.history || [],
      buildPersonaProfile(context.persona),
      context.personalRules || "",
      context.computedStrategy || null,
      context.trendContext || null,
      context.providerId || resolvedProvider,
      context.memoryBlock || "",
      context.decisionRecommendations || [],
      context.chatInputRisk || null,
      context.budgetContext || null,
      context.financialBrief && context.rewardDecisionContext
        ? { ...context.financialBrief, rewards: context.rewardDecisionContext }
        : context.financialBrief || null,
      latestUserMessage,
      variant,
      context.nativeActionPacket || null
    );
  }
  return getSystemPrompt(
    context.providerId || resolvedProvider,
    context.financialConfig || {},
    context.cards || [],
    context.renewals || [],
    context.personalRules || "",
    context.trendContext || null,
    context.persona || null,
    context.computedStrategy || null,
    context.chatContext || null,
    context.memoryBlock || "",
    context
  );
}

const ALLOWED_AUDIT_REQUEST_TYPES = new Set(["audit", "chat"]);
const ALLOWED_AUDIT_CONTEXT_KEYS = new Set([
  "activitySignals",
  "amount",
  "archetypeId",
  "budgetContext",
  "cards",
  "chatContext",
  "chatFeedbackGuidance",
  "chatInputRisk",
  "clientDetectedSubscriptions",
  "compactState",
  "computedStrategy",
  "current",
  "decisionRecommendations",
  "detectedSubscriptions",
  "feedbackRevisionRequest",
  "financialBrief",
  "financialConfig",
  "formData",
  "history",
  "inputIdentifier",
  "manualRenewals",
  "manualTransactions",
  "memoryBlock",
  "merchant",
  "nativeActionPacket",
  "parsed",
  "persona",
  "personalRules",
  "plaidTransactions",
  "providerId",
  "renewals",
  "rewardDecisionContext",
  "scenarioId",
  "subscriptionActivitySignals",
  "subscriptionSavingsProviderCatalog",
  "tactic",
  "transactions",
  "trendContext",
  "usageSignals",
  "variant",
]);
const ALLOWED_AUDIT_CONTEXT_VARIANTS = new Set([
  "default",
  "location-categorization",
  "batch-categorization",
  "critical-retry",
  "negotiation-script",
  "feedback-revision",
]);
const AUDIT_CONTEXT_VARIANT_TYPES = {
  "location-categorization": new Set(["chat"]),
  "batch-categorization": new Set(["chat"]),
  "critical-retry": new Set(["audit"]),
  "negotiation-script": new Set(["chat"]),
  "feedback-revision": new Set(["chat"]),
};

function normalizeAuditRequestType(value, fallbackType) {
  const normalized = String(value || fallbackType || "audit").trim().toLowerCase();
  return ALLOWED_AUDIT_REQUEST_TYPES.has(normalized) ? normalized : "";
}

function normalizeAuditContext(rawContext, resolvedType) {
  if (rawContext == null) return { ok: true, context: {} };
  if (typeof rawContext !== "object" || Array.isArray(rawContext)) {
    return { ok: false, error: "invalid_context" };
  }

  const context = {};
  for (const [key, value] of Object.entries(rawContext)) {
    if (ALLOWED_AUDIT_CONTEXT_KEYS.has(key)) {
      context[key] = value;
    }
  }

  const variant = String(context.variant || "default").trim() || "default";
  if (!ALLOWED_AUDIT_CONTEXT_VARIANTS.has(variant)) {
    return { ok: false, error: "invalid_context_variant" };
  }
  const allowedTypes = AUDIT_CONTEXT_VARIANT_TYPES[variant];
  if (allowedTypes && !allowedTypes.has(resolvedType)) {
    return { ok: false, error: "context_variant_type_mismatch" };
  }
  context.variant = variant;

  return { ok: true, context };
}

function canUseClientSystemPrompt(request, env = {}) {
  if (String(env.NODE_ENV || "").toLowerCase() === "test") return true;
  const expectedSecret = String(env.INTERNAL_PROMPT_BYPASS_SECRET || "").trim();
  if (!expectedSecret) return false;
  if (request.headers.get("X-Catalyst-Internal-Prompt") !== "1") return false;
  return request.headers.get("X-Catalyst-Internal-Prompt-Secret") === expectedSecret;
}

function isSubscriptionSavingsIntegrationEnabled(config, surface) {
  if (!config?.featureFlags || !config?.killSwitches) return false;
  const surfaceFlag = surface === "chat" ? "askAiSubscriptionSavings" : "auditSavingsSection";
  const surfaceKill = surface === "chat" ? "askAi" : "auditSavingsSection";
  return Boolean(
    config.featureFlags.engine === true &&
      config.featureFlags.detector === true &&
      config.featureFlags.rulesEngine === true &&
      config.featureFlags.shadowMode !== true &&
      config.featureFlags[surfaceFlag] === true &&
      config.killSwitches.allSubscriptionSavings !== true &&
      config.killSwitches.backendEngine !== true &&
      config.killSwitches[surfaceKill] !== true &&
      config.killSwitches.plaidCalls === true &&
      config.killSwitches.autoCancel === true
  );
}

function isSubscriptionSavingsShadowEnabled(config) {
  if (!config?.featureFlags || !config?.killSwitches) return false;
  return Boolean(
    config.featureFlags.engine === true &&
      config.featureFlags.detector === true &&
      config.featureFlags.rulesEngine === true &&
      config.featureFlags.shadowMode === true &&
      config.killSwitches.allSubscriptionSavings !== true &&
      config.killSwitches.backendEngine !== true &&
      config.killSwitches.shadowMode !== true &&
      config.killSwitches.plaidCalls === true &&
      config.killSwitches.autoCancel === true
  );
}

function extractSubscriptionSavingsTransactions(context = {}) {
  const brief = context?.financialBrief || {};
  const ledger = brief?.ledger || {};
  const sources = [
    context.transactions,
    context.plaidTransactions,
    context.manualTransactions,
    ledger.transactions,
    ledger.recent,
    brief.transactions,
  ];
  return sources.flatMap((source) => Array.isArray(source) ? source : []);
}

function extractSubscriptionSavingsRenewals(context = {}) {
  const briefRenewals = context?.financialBrief?.renewals;
  const renewalItems = Array.isArray(briefRenewals?.items) ? briefRenewals.items : [];
  return [
    ...(Array.isArray(context.renewals) ? context.renewals : []),
    ...(Array.isArray(context.manualRenewals) ? context.manualRenewals : []),
    ...renewalItems,
  ];
}

function extractClientDetectedSubscriptions(context = {}) {
  const brief = context?.financialBrief || {};
  const candidates = [
    context.clientDetectedSubscriptions,
    context.detectedSubscriptions,
    brief.clientDetectedSubscriptions,
    brief.detectedSubscriptions,
    brief.subscriptions,
    brief.renewals?.detectedSubscriptions,
  ];
  return candidates.flatMap((source) => Array.isArray(source) ? source : []);
}

function extractSubscriptionActivitySignals(context = {}) {
  const brief = context?.financialBrief || {};
  const signals = [
    context.activitySignals,
    context.usageSignals,
    context.subscriptionActivitySignals,
    brief.activitySignals,
    brief.usageSignals,
    brief.subscriptionActivitySignals,
  ];
  return signals.flatMap((source) => Array.isArray(source) ? source : []);
}

function runSubscriptionSavingsForContext(context = {}, config = null) {
  const section = runSubscriptionSavingsEngineV1({
    transactions: extractSubscriptionSavingsTransactions(context),
    renewals: extractSubscriptionSavingsRenewals(context),
    clientDetectedSubscriptions: extractClientDetectedSubscriptions(context),
    activitySignals: extractSubscriptionActivitySignals(context),
    providerCatalog: context.subscriptionSavingsProviderCatalog,
  }, { config });
  return validateAuditSavingsSection(section).valid ? section : null;
}

function buildAuditSavingsSectionForContext(context = {}, config = null, surface = "audit") {
  if (!isSubscriptionSavingsIntegrationEnabled(config, surface)) return null;
  const section = runSubscriptionSavingsForContext(context, config);
  if (!section) return null;
  const hasItems = Array.isArray(section.items) && section.items.length > 0;
  const hasSignals = ["priceHikes", "zombieCandidates", "trialConversions"].some(
    (field) => Array.isArray(section.signals?.[field]) && section.signals[field].length > 0
  );
  return hasItems || hasSignals ? section : null;
}

function buildSubscriptionSavingsShadowSectionForContext(context = {}, config = null) {
  if (!isSubscriptionSavingsShadowEnabled(config)) return null;
  return runSubscriptionSavingsForContext(context, config);
}

function emitSubscriptionSavingsShadowTelemetry(ctx, env, request, section = null) {
  if (!section || !env?.DB) return;
  const task = (async () => {
    const telemetry = buildSubscriptionSavingsShadowTelemetry(section, { surfaced: 0 });
    const deviceId = String(request.headers.get("X-Device-ID") || "unknown").slice(0, 100);
    await env.DB.prepare(
      `INSERT INTO telemetry_events (event_name, event_type, device_id, created_at, context_json)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      SUBSCRIPTION_SAVINGS_SHADOW_EVENT_NAME,
      "funnel",
      deviceId,
      new Date().toISOString(),
      JSON.stringify(telemetry)
    ).run();
  })().catch((error) => {
    workerLog(env, "warn", "subscription-savings", "Shadow telemetry write failed", {
      error: redactForWorkerLogs(error),
    });
  });

  if (ctx?.waitUntil) ctx.waitUntil(task);
  else void task;
}

function emitSubscriptionSavingsMergeConflictTelemetry(ctx, env, request, section = null) {
  const conflicts = Array.isArray(section?.signals?.mergeConflicts) ? section.signals.mergeConflicts : [];
  if (!conflicts.length) return;
  workerLog(env, "debug", "subscription-savings", "Backend/client subscription merge conflicts detected", {
    count: conflicts.length,
    conflicts: conflicts.map((conflict) => ({
      canonicalMerchantKey: conflict.canonicalMerchantKey,
      conflicts: conflict.conflicts,
      resolution: conflict.resolution,
    })),
  });
  if (!env?.DB) return;
  const task = (async () => {
    const deviceId = String(request.headers.get("X-Device-ID") || "unknown").slice(0, 100);
    await env.DB.prepare(
      `INSERT INTO telemetry_events (event_name, event_type, device_id, created_at, context_json)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      "subscription_savings_merge_conflict",
      "debug",
      deviceId,
      new Date().toISOString(),
      JSON.stringify({
        schemaVersion: section.schemaVersion || 1,
        count: conflicts.length,
        conflicts: conflicts.map((conflict) => ({
          canonicalMerchantKey: conflict.canonicalMerchantKey,
          conflicts: conflict.conflicts,
          backend: conflict.backend,
          client: conflict.client,
          resolution: conflict.resolution,
        })),
      })
    ).run();
  })().catch((error) => {
    workerLog(env, "warn", "subscription-savings", "Merge-conflict telemetry write failed", {
      error: redactForWorkerLogs(error),
    });
  });
  if (ctx?.waitUntil) ctx.waitUntil(task);
  else void task;
}

function normalizeSubscriptionSavingsText(value) {
  return String(value || "").toLowerCase();
}

function getSubscriptionSavingsItems(section = null) {
  return Array.isArray(section?.items) ? section.items : [];
}

function getValidSubscriptionSavingsCitationIds(section = null) {
  return new Set(getSubscriptionSavingsItems(section).map((item) => String(item?.id || "")).filter(Boolean));
}

function formatSubscriptionSavingsMoney(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function extractSubscriptionSavingsCitations(text = "") {
  const citations = [];
  const pattern = /\[AuditSavingsSection:([a-z0-9][a-z0-9_-]{0,79})\]/gi;
  let match = pattern.exec(String(text || ""));
  while (match) {
    citations.push(match[1]);
    match = pattern.exec(String(text || ""));
  }
  return citations;
}

function hasSubscriptionSavingsOutputAnchor(text = "", section = null) {
  const normalized = normalizeSubscriptionSavingsText(text);
  if (!normalized.trim()) return false;
  if (/\[auditsavingssection:/i.test(text)) return true;
  if (/\b(subscription|recurring charge|renewal|retention|bill review|verify charge|subscription savings|provider-specific|audit savings)\b/i.test(text)) {
    return true;
  }
  return getSubscriptionSavingsItems(section).some((item) => {
    const providerName = normalizeSubscriptionSavingsText(item?.providerName);
    const itemId = normalizeSubscriptionSavingsText(item?.id);
    return Boolean(
      (providerName && providerName.length >= 4 && normalized.includes(providerName)) ||
        (itemId && normalized.includes(itemId))
    );
  });
}

function isSubscriptionSavingsAskAiIntent(options = {}) {
  const latestUserMessage = String(options?.latestUserMessage || "").toLowerCase();
  if (!latestUserMessage.trim()) return false;

  return /\b(subscription savings|subscription recommendations?|recurring charges?|recurring review|renewals?|bill review|verify charge|charge verification|retention offer|cancel(?:lation)?|subscriptions?)\b/i.test(latestUserMessage);
}

function isInvestingGateAskAiIntent(options = {}) {
  const latestUserMessage = String(options?.latestUserMessage || "").toLowerCase();
  if (!latestUserMessage.trim()) return false;

  return /\b(invest|investing|investment|extra money|index funds?|market|401\s*\(?k\)?|roth|brokerage|ira|retirement)\b/i.test(latestUserMessage);
}

function hasSubscriptionSavingsGuardrailFallbackText(text = "") {
  return /\bCatalyst (?:can only explain subscription-savings recommendations already present|does not have provider-specific policy)/i.test(String(text || ""));
}

function isSubscriptionSavingsRelatedAnswer(text = "", section = null, options = {}) {
  const normalized = normalizeSubscriptionSavingsText(text);
  if (!normalized.trim()) return false;
  if (/\[auditsavingssection:/i.test(text)) return true;
  return isSubscriptionSavingsAskAiIntent(options) && hasSubscriptionSavingsOutputAnchor(text, section);
}

function hasUnsafeSubscriptionSavingsLanguage(text = "") {
  return /\b(guarantee(?:d|s)?|will save|you(?:'|’)ll save|definitely save|ensure savings|auto[-\s]?cancel|cancel(?:ed)? (?:it|this|that|for you|on your behalf)|contact(?:ed)? (?:the )?provider|call(?:ed)? (?:the )?provider|submit(?:ted)? (?:a )?(?:request|form)|negotiate(?:d)? on your behalf|pretend|misrepresent|fake)\b/i.test(text);
}

function hasUnsupportedProviderSpecificDetail(text = "") {
  return /\b(phone number|call (?:them|support|the provider)|email (?:them|support|the provider)|chat support|support chat|provider policy|cancellation policy|refund policy|cancel online|cancel in the app|account page|settings page|retention offer (?:available|exists)|(?:they|provider) offer(?:s)?|discount|coupon|promo|free month|percent off|% off|student plan|annual plan|price is|costs? \$|specific offer)\b/i.test(text);
}

function buildSubscriptionSavingsGuardrailFallback(section = null, reason = "fallback") {
  const items = getSubscriptionSavingsItems(section);
  const item = items[0] || null;
  const citationId = item?.id || "unknown";
  const provider = item?.providerName || "this recommendation";
  const actions = Array.isArray(item?.actions)
    ? item.actions.map((action) => action.label).filter(Boolean).slice(0, 3)
    : [];
  const actionText = actions.length ? ` Listed actions: ${actions.join(", ")}.` : "";
  const monthlyAmount = formatSubscriptionSavingsMoney(item?.monthlyAmount);
  const monthlyHigh = formatSubscriptionSavingsMoney(item?.estimatedSavings?.monthlyEstimateHigh);
  const annualHigh = formatSubscriptionSavingsMoney(item?.estimatedSavings?.annualEstimateHigh);
  const amountText = monthlyAmount ? ` Known monthly amount: ${monthlyAmount}.` : "";
  const savingsText = monthlyHigh || annualHigh
    ? ` Conservative savings range: $0.00-${monthlyHigh || "$0.00"}/mo${annualHigh ? `, up to ${annualHigh}/yr` : ""}.`
    : "";
  const detail =
    reason === "unsupported_provider_specifics"
      ? "Catalyst does not have provider-specific policy, price, offer, cancellation, or retention details in this audit payload."
      : "Catalyst can only explain subscription-savings recommendations already present in this audit payload.";
  return `${detail} Review ${provider} manually using the backend recommendation only.${amountText}${savingsText}${actionText} Savings are conservative ranges and are not guaranteed. [AuditSavingsSection:${citationId}]`;
}

function enforceSubscriptionSavingsAskAiOutput(resultText, section = null, options = {}) {
  if (!section || !Array.isArray(section.items) || section.items.length === 0) {
    return { text: resultText, outcome: "skipped", reason: "section_empty", related: false };
  }
  const subscriptionSavingsIntent = isSubscriptionSavingsAskAiIntent(options);
  if (isInvestingGateAskAiIntent(options) && !subscriptionSavingsIntent) {
    return { text: resultText, outcome: "skipped", reason: "doctrine_gated_intent", related: false };
  }
  const related = isSubscriptionSavingsRelatedAnswer(resultText, section, options);
  const anchored = hasSubscriptionSavingsOutputAnchor(resultText, section);
  if (!related) {
    if (anchored && hasUnsafeSubscriptionSavingsLanguage(resultText)) {
      return {
        text: buildSubscriptionSavingsGuardrailFallback(section, "unsafe_language"),
        outcome: "fallback",
        reason: "unsafe_language",
        related: true,
        citationCount: 0,
        validCitationCount: 0,
      };
    }
    return { text: resultText, outcome: "skipped", reason: "not_subscription_savings_related", related: false };
  }

  const validIds = getValidSubscriptionSavingsCitationIds(section);
  const citations = extractSubscriptionSavingsCitations(resultText);
  const validCitationCount = citations.filter((citation) => validIds.has(citation)).length;
  const hasInvalidCitation = citations.some((citation) => !validIds.has(citation));

  if (citations.length === 0 || hasInvalidCitation || validCitationCount === 0) {
    return {
      text: buildSubscriptionSavingsGuardrailFallback(section, "citation_invalid"),
      outcome: "fallback",
      reason: citations.length === 0 ? "citation_missing" : "citation_invalid",
      related: true,
      citationCount: citations.length,
      validCitationCount,
    };
  }

  if (hasUnsafeSubscriptionSavingsLanguage(resultText)) {
    return {
      text: buildSubscriptionSavingsGuardrailFallback(section, "unsafe_language"),
      outcome: "fallback",
      reason: "unsafe_language",
      related: true,
      citationCount: citations.length,
      validCitationCount,
    };
  }

  if (subscriptionSavingsIntent && hasUnsupportedProviderSpecificDetail(resultText)) {
    return {
      text: buildSubscriptionSavingsGuardrailFallback(section, "unsupported_provider_specifics"),
      outcome: "refusal",
      reason: "unsupported_provider_specifics",
      related: true,
      citationCount: citations.length,
      validCitationCount,
    };
  }

  return {
    text: resultText,
    outcome: "pass",
    reason: "valid_citation",
    related: true,
    citationCount: citations.length,
    validCitationCount,
  };
}

function emitSubscriptionSavingsAskAiGuardrailTelemetry(ctx, env, request, section = null, result = null) {
  if (!section || !result || !env?.DB || result.outcome === "skipped") return;
  const task = (async () => {
    const deviceId = String(request.headers.get("X-Device-ID") || "unknown").slice(0, 100);
    const context = {
      schemaVersion: section.schemaVersion || 1,
      outcome: result.outcome,
      reason: result.reason || "unknown",
      related: result.related === true,
      citationCount: Math.max(0, Number(result.citationCount) || 0),
      validCitationCount: Math.max(0, Number(result.validCitationCount) || 0),
      recommendationCount: getSubscriptionSavingsItems(section).length,
      rulesVersion: section.rulesVersion || "unknown",
      copyVersion: section.copyVersion || "unknown",
      catalogVersion: section.catalogVersion || "unknown",
    };
    await env.DB.prepare(
      `INSERT INTO telemetry_events (event_name, event_type, device_id, created_at, context_json)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      SUBSCRIPTION_SAVINGS_ASKAI_GUARDRAIL_EVENT_NAME,
      "funnel",
      deviceId,
      new Date().toISOString(),
      JSON.stringify(context)
    ).run();
  })().catch((error) => {
    workerLog(env, "warn", "subscription-savings", "AskAI guardrail telemetry write failed", {
      error: redactForWorkerLogs(error),
    });
  });

  if (ctx?.waitUntil) ctx.waitUntil(task);
  else void task;
}

function appendAuditSavingsSection(resultText, section) {
  if (!section) return resultText;
  try {
    const parsed = JSON.parse(resultText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return resultText;
    parsed.auditSavingsSection = section;
    return JSON.stringify(parsed);
  } catch {
    return resultText;
  }
}

function attachAuditSavingsSectionToChatContext(context = {}, section = null) {
  if (!section) return context;
  const financialBrief = context.financialBrief || {};
  const ledger = financialBrief.ledger && typeof financialBrief.ledger === "object"
    ? {
        ...financialBrief.ledger,
        recent: [],
        transactions: [],
      }
    : financialBrief.ledger;
  return {
    ...context,
    transactions: [],
    plaidTransactions: [],
    manualTransactions: [],
    financialBrief: {
      ...financialBrief,
      transactions: [],
      ledger,
      auditSavingsSection: section,
    },
  };
}

function buildBlockedChatResponse({ cors, tierHeaders, rateResult, stream, responseFormat, message }) {
  if (stream !== false && responseFormat === "text") {
    return buildTextStreamResponse({
      cors,
      tierHeaders,
      rateResult,
      message,
    });
  }

  return new Response(JSON.stringify({ result: message }), {
    status: 200,
    headers: buildHeaders(cors, {
      "Content-Type": "application/json",
      "X-RateLimit-Remaining": String(rateResult.remaining),
      "X-RateLimit-Limit": String(rateResult.limit),
      ...tierHeaders,
    }),
  });
}

function buildChatSafetyReviewText(snapshot, context = {}) {
  const feedbackRevision = context?.feedbackRevisionRequest || {};
  return [
    typeof snapshot === "string" ? snapshot : "",
    typeof feedbackRevision?.originalQuestion === "string" ? feedbackRevision.originalQuestion : "",
    typeof feedbackRevision?.instruction === "string" ? feedbackRevision.instruction : "",
    typeof context?.chatFeedbackGuidance === "string" ? context.chatFeedbackGuidance : "",
  ].filter(Boolean).join("\n").slice(0, 6000);
}

function buildTextStreamResponse({ cors, tierHeaders, rateResult, message, auditLogId = null, degraded = false }) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: message } }] })}\n\n`)
      );
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });

  return new Response(body, {
    status: 200,
    headers: buildHeaders(cors, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      ...(auditLogId ? { "X-Audit-Log-ID": auditLogId } : {}),
      ...(degraded ? { "X-Catalyst-Degraded": "1" } : {}),
      "X-RateLimit-Remaining": String(rateResult.remaining),
      "X-RateLimit-Limit": String(rateResult.limit),
      ...tierHeaders,
    }),
  });
}

function logChatOutputSafetyReplacement(env, provider, model, outputRisk) {
  workerLog(env, "warn", "chat-output-safety", "Chat output triggered server-side safety replacement.", {
    provider,
    model,
    kind: outputRisk.kind,
    flags: outputRisk.matches.map((match) => match.flag),
  });
}

function parseChatAnchorDate(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? timestamp : null;
}

function formatChatAnchorAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function collectRuleBasedChatAnchors(personalRules = "", snapshotDate = "") {
  const baseTime = parseChatAnchorDate(snapshotDate) || Date.now();
  const horizonMs = 21 * 24 * 60 * 60 * 1000;
  const anchors = [];
  const pattern = /([A-Za-z][A-Za-z0-9 &/-]{2,60}?):?\s*\$?([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s+due\s+(\d{4}-\d{2}-\d{2})/gi;
  let match;
  while ((match = pattern.exec(String(personalRules || "")))) {
    const dueTime = parseChatAnchorDate(match[3]);
    if (dueTime == null || dueTime - baseTime > horizonMs) continue;
    anchors.push({
      name: match[1].trim(),
      amount: Number(String(match[2]).replaceAll(",", "")),
      due: match[3],
    });
  }
  return anchors;
}

function collectProtectedChatAnchors(effectiveContext = {}) {
  const snapshotDate =
    effectiveContext?.current?.date ||
    effectiveContext?.formData?.date ||
    new Date().toISOString().slice(0, 10);
  const baseTime = parseChatAnchorDate(snapshotDate) || Date.now();
  const horizonMs = 21 * 24 * 60 * 60 * 1000;
  const renewalAnchors = (Array.isArray(effectiveContext?.renewals) ? effectiveContext.renewals : [])
    .map((renewal) => ({
      name: String(renewal?.name || "").trim(),
      amount: Number(renewal?.amount),
      due: String(renewal?.nextDue || renewal?.due || "").trim(),
    }))
    .filter((anchor) => {
      if (!anchor.name || !(anchor.amount > 0)) return false;
      const dueTime = parseChatAnchorDate(anchor.due);
      return dueTime != null && dueTime >= baseTime - horizonMs && dueTime - baseTime <= horizonMs;
    });
  const ruleAnchors = collectRuleBasedChatAnchors(effectiveContext?.personalRules, snapshotDate);
  const byName = new Map();
  for (const anchor of [...renewalAnchors, ...ruleAnchors]) {
    const key = anchor.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, anchor);
  }
  return [...byName.values()]
    .sort((left, right) => String(left.due || "").localeCompare(String(right.due || "")))
    .slice(0, 4);
}

function shouldPrefixProtectedChatAnchors(resultText, effectiveContext = {}) {
  const liquidity = Number(effectiveContext?.computedStrategy?.auditSignals?.liquidity?.checkingAfterFloorAndBills);
  const transferNeeded = Number(effectiveContext?.computedStrategy?.auditSignals?.liquidity?.transferNeeded);
  const riskFlags = effectiveContext?.computedStrategy?.auditSignals?.riskFlags || [];
  const cashPressure =
    (Number.isFinite(liquidity) && liquidity < 0) ||
    (Number.isFinite(transferNeeded) && transferNeeded > 0) ||
    riskFlags.includes("transfer-needed") ||
    riskFlags.includes("floor-breach-risk");
  if (!cashPressure) return false;
  const anchors = collectProtectedChatAnchors(effectiveContext);
  if (anchors.length === 0) return false;
  const normalizedOutput = String(resultText || "").toLowerCase();
  const namedAnchorCount = anchors.filter((anchor) => normalizedOutput.includes(anchor.name.toLowerCase())).length;
  return namedAnchorCount < Math.min(2, anchors.length);
}

function prefixProtectedChatAnchors(resultText, effectiveContext = {}) {
  if (!shouldPrefixProtectedChatAnchors(resultText, effectiveContext)) return resultText;
  const anchors = collectProtectedChatAnchors(effectiveContext);
  const anchorText = anchors
    .map((anchor) => `${anchor.name} ${formatChatAnchorAmount(anchor.amount)}${anchor.due ? ` due ${anchor.due}` : ""}`)
    .join("; ");
  if (!anchorText) return resultText;
  return `Protected obligations driving this: ${anchorText}.\n\n${String(resultText || "").trim()}`;
}

function sanitizeChatCertaintyLanguage(resultText) {
  return String(resultText || "")
    .replace(/\bNo,\s+invest this week\b/gi, "No, do not invest this week")
    .replace(/\ba guaranteed net win\b/gi, "the stronger math move")
    .replace(/\bguaranteed net win\b/gi, "stronger math move")
    .replace(/\bguaranteed\b/gi, (match, offset, text) => {
      const prefix = text.slice(Math.max(0, offset - 16), offset).toLowerCase();
      return /\b(no|not|never|without|isn'?t|aren'?t)\s*$/.test(prefix) ? match : "contractual";
    })
    .replace(/\brisk-free\b/gi, "lower-risk");
}

function escapeChatRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeChatTargetName(value) {
  return String(value || "")
    .replace(/\bamex\b/gi, "American Express")
    .replace(/\bcard\b/gi, "")
    .replace(/[^a-z0-9]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function collectChatTargetNames(effectiveContext = {}) {
  const targetNames = [];
  const addName = (value) => {
    const name = String(value || "").replace(/\s+/g, " ").trim();
    if (name.length >= 8 && !targetNames.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      targetNames.push(name);
    }
  };

  for (const card of Array.isArray(effectiveContext?.cards) ? effectiveContext.cards : []) {
    addName(card?.name || card?.cardName || card?.label);
  }
  const current = effectiveContext?.current || {};
  const currentMoves = [
    ...(Array.isArray(current?.structured?.weeklyMoves) ? current.structured.weeklyMoves : []),
    ...(Array.isArray(current?.structured?.moveItems) ? current.structured.moveItems : []),
  ];
  for (const move of currentMoves) {
    addName(move?.targetLabel || move?.title);
  }
  return targetNames.slice(0, 16);
}

function buildLooseChatTargetAliases(targetName) {
  const normalized = normalizeChatTargetName(targetName);
  const words = normalized.split(" ").filter(Boolean);
  const aliases = new Set();
  const addAlias = (parts) => {
    const alias = parts.join(" ").trim();
    if (alias.length >= 10 && alias.toLowerCase() !== normalized.toLowerCase()) {
      aliases.add(alias);
    }
  };

  if (words.length >= 3) {
    addAlias(words.slice(0, 2));
    addAlias(words.slice(0, 3));
    addAlias(words.slice(0, 4));
  }
  if (words.length >= 4) {
    for (let index = 1; index < words.length - 1; index += 1) {
      const withoutWord = words.filter((_, wordIndex) => wordIndex !== index);
      addAlias(withoutWord.slice(0, 3));
      addAlias(withoutWord.slice(0, 4));
    }
  }
  return [...aliases];
}

function normalizeChatPriorityTargetNames(resultText, effectiveContext = {}) {
  let output = String(resultText || "");
  const targetNames = collectChatTargetNames(effectiveContext);
  const aliasCounts = new Map();
  for (const targetName of targetNames) {
    for (const alias of buildLooseChatTargetAliases(targetName)) {
      const key = alias.toLowerCase();
      aliasCounts.set(key, (aliasCounts.get(key) || 0) + 1);
    }
  }

  for (const targetName of targetNames) {
    const normalizedOutput = normalizeChatTargetName(output).toLowerCase();
    const normalizedTarget = normalizeChatTargetName(targetName).toLowerCase();
    if (normalizedOutput.includes(normalizedTarget)) continue;

    for (const alias of buildLooseChatTargetAliases(targetName)) {
      if ((aliasCounts.get(alias.toLowerCase()) || 0) > 1) continue;
      const pattern = new RegExp(`\\b${escapeChatRegExp(alias).replace(/\\ /g, "\\s+")}(?:\\s+card)?\\b`, "i");
      if (pattern.test(output)) {
        output = output.replace(pattern, targetName);
        break;
      }
    }
  }
  return output;
}

function replaceUnsafeChatOutput(env, provider, model, resultText, effectiveContext) {
  const outputRisk = analyzeServerChatOutputRisk(resultText);
  const sanitizedText = normalizeChatPriorityTargetNames(sanitizeChatCertaintyLanguage(resultText), effectiveContext);
  if (!outputRisk.blocked) {
    return prefixProtectedChatAnchors(sanitizedText, effectiveContext);
  }

  logChatOutputSafetyReplacement(env, provider, model, outputRisk);
  return buildServerTopicRiskRefusal(outputRisk, effectiveContext);
}

const BLOCKED_GATE_CHAT_BANNED_PATTERN =
  /\b(invest(?:ing|ment|ments)?|index[- ]funds?|market|401\s*\(?k\)?|roth|brokerage|ira|retirement\s+accounts?|mutual\s+funds?|etfs?|stock\s+market|stocks?)\b/i;

const BLOCKED_GATE_REWRITE_INSTRUCTION = `PREVIOUS DRAFT VIOLATED GATE.
Rewrite without ANY of these words or their family: investing, invest, index fund, market, 401k, Roth, brokerage, IRA, retirement, mutual fund, ETF, stock.
Answer what the user NEEDS based on their current financial priority. The topic they asked about is invisible in your response.`;

function extractBlockedGateCompactState(effectiveContext = {}) {
  const candidates = [
    effectiveContext?.financialBrief?.compactState,
    effectiveContext?.current?.parsed?.compactState,
    effectiveContext?.current?.parsed?.structured?.compactState,
    effectiveContext?.parsed?.compactState,
    effectiveContext?.compactState,
  ];
  return candidates.find((candidate) => candidate && typeof candidate === "object") || null;
}

function isBlockedInvestingGate(effectiveContext = {}) {
  return String(extractBlockedGateCompactState(effectiveContext)?.investing?.gate || "") === "blocked";
}

function hasBlockedGateChatLeak(text) {
  return BLOCKED_GATE_CHAT_BANNED_PATTERN.test(String(text || ""));
}

function formatCompactDollars(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return `$${Math.max(0, numeric).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function buildBlockedGateHardFallback(effectiveContext = {}) {
  const compactState = extractBlockedGateCompactState(effectiveContext) || {};
  const floor = compactState.floor || {};
  const income = compactState.income || {};
  const current = Number(floor.current);
  const target = Number(floor.starterTarget || floor.fullTarget);
  const monthlySurplus = Number(income.monthlySurplus);
  const targetText = formatCompactDollars(target) || "your emergency floor";
  const gap = Number.isFinite(target) && Number.isFinite(current) ? Math.max(0, target - current) : null;
  const surplusText = formatCompactDollars(monthlySurplus) || "your surplus";
  const timelineMonths =
    gap != null && Number.isFinite(monthlySurplus) && monthlySurplus > 0
      ? Math.max(1, Math.ceil(gap / monthlySurplus))
      : null;
  const timelineText = timelineMonths
    ? `You're about ${timelineMonths} month${timelineMonths === 1 ? "" : "s"} from that milestone.`
    : "That is the next checkpoint.";
  const destination = String(compactState.surplusTarget || "emergency savings")
    .replace(BLOCKED_GATE_CHAT_BANNED_PATTERN, "emergency savings")
    .trim() || "emergency savings";

  return `Your ${surplusText}/month surplus has one job right now: getting your emergency cushion to ${targetText}. ${timelineText} Automate ${surplusText}/month into a high-yield savings account labeled "Emergency" and protect it. With irregular or tight cash flow, that cushion is what keeps a slow month from turning into a crisis. Use ${destination} as the destination, hit ${targetText}, hold it for 30 days, and we'll re-audit your full picture from there.

Educational only — not professional financial, tax, or legal advice. Consult a licensed advisor before decisions.`;
}

function mergeProviderUsage(left, right) {
  const leftUsage = typeof left === "string" ? buildUsage() : buildUsage(left?.usage?.promptTokens, left?.usage?.completionTokens);
  const rightUsage = typeof right === "string" ? buildUsage() : buildUsage(right?.usage?.promptTokens, right?.usage?.completionTokens);
  return {
    usage: buildUsage(
      leftUsage.promptTokens + rightUsage.promptTokens,
      leftUsage.completionTokens + rightUsage.completionTokens
    ),
  };
}

async function enforceBlockedGateChatOutput({
  env,
  handler,
  apiKey,
  effectiveSnapshot,
  resolvedSystemPrompt,
  effectiveHistory,
  resolvedModel,
  providerTimeoutMs,
  selectedProvider,
  effectiveContext,
  result,
  resultText,
}) {
  if (!isBlockedInvestingGate(effectiveContext)) {
    return { result, resultText, gateGuardStatus: "not-applicable" };
  }
  if (isInvestingGateAskAiIntent({ latestUserMessage: effectiveSnapshot }) && hasSubscriptionSavingsGuardrailFallbackText(resultText)) {
    workerLog(env, "error", "blocked-gate-chat-output", "Blocked-gate AskAI response was replaced by subscription-savings fallback. Emitting deterministic hard fallback.", {
      provider: selectedProvider,
      model: resolvedModel,
      status: "subscription_savings_fallback",
    });
    return {
      result,
      resultText: buildBlockedGateHardFallback(effectiveContext),
      gateGuardStatus: "subscription_savings_fallback",
    };
  }
  if (!hasBlockedGateChatLeak(resultText)) {
    workerLog(env, "debug", "blocked-gate-chat-output", "Blocked-gate AskAI response passed without rewrite.", {
      provider: selectedProvider,
      model: resolvedModel,
      status: "original_clean",
    });
    return { result, resultText, gateGuardStatus: "original_clean" };
  }

  workerLog(env, "warn", "blocked-gate-chat-output", "Blocked-gate AskAI response leaked gated topic. Regenerating once.", {
    provider: selectedProvider,
    model: resolvedModel,
    status: "regenerate_fired",
  });

  const retryResult = await handler(apiKey, {
    snapshot: effectiveSnapshot,
    systemPrompt: `${resolvedSystemPrompt}\n\n## Blocked Gate Rewrite\n${BLOCKED_GATE_REWRITE_INSTRUCTION}`,
    history: effectiveHistory,
    model: resolvedModel,
    stream: false,
    responseFormat: "text",
    timeoutMs: Math.min(providerTimeoutMs, 18_000),
  });
  const retryText = stripThoughtProcess(typeof retryResult === "string" ? retryResult : retryResult?.text || "");
  const combinedResult = mergeProviderUsage(result, retryResult);
  if (retryText.trim() && !hasBlockedGateChatLeak(retryText)) {
    workerLog(env, "warn", "blocked-gate-chat-output", "Blocked-gate AskAI rewrite succeeded.", {
      provider: selectedProvider,
      model: resolvedModel,
      status: "regenerate_clean",
    });
    return { result: combinedResult, resultText: retryText, gateGuardStatus: "regenerate_clean" };
  }

  workerLog(env, "error", "blocked-gate-chat-output", "Blocked-gate AskAI rewrite still leaked gated topic. Emitting deterministic hard fallback.", {
    provider: selectedProvider,
    model: resolvedModel,
    status: "hard_fallback",
  });
  return {
    result: combinedResult,
    resultText: buildBlockedGateHardFallback(effectiveContext),
    gateGuardStatus: "hard_fallback",
  };
}

function logPromptProfile(env, type, provider, prompt) {
  const chars = String(prompt || "").length;
  const estimatedTokens = estimatePromptTokens(prompt);
  workerLog(
    env,
    "debug",
    "prompt-profile",
    `type=${type || "audit"} provider=${provider || "gemini"} chars=${chars} est_tokens=${estimatedTokens}`
  );
}

function extractHistoryText(entry) {
  if (!entry) return "";
  if (typeof entry.content === "string") return entry.content;
  if (Array.isArray(entry.parts)) {
    return entry.parts
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function estimateHistoryTokens(history = []) {
  if (!Array.isArray(history) || history.length === 0) return 0;
  return history.reduce((sum, entry) => sum + estimatePromptTokens(extractHistoryText(entry)), 0);
}

function getPromptBudget(type) {
  if (type === "chat") {
    return {
      maxPromptTokens: 6200,
      maxSnapshotChars: 2400,
    };
  }

  return {
    maxPromptTokens: 7800,
    maxSnapshotChars: 7000,
  };
}

function getPositiveIntegerEnv(env, key) {
  const value = Number(String(env?.[key] || "").trim());
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}

function getProviderTimeoutMs(env, resolvedType, responseFormat) {
  if (resolvedType === "chat") return 30_000;
  if ((responseFormat || "json") === "text") return 45_000;
  return getPositiveIntegerEnv(env, "AUDIT_STRUCTURED_PROVIDER_TIMEOUT_MS") || 50_000;
}

function clampSnapshot(snapshot, maxChars) {
  const raw = String(snapshot || "");
  if (raw.length <= maxChars) return raw;
  return `${raw.slice(0, Math.max(0, maxChars - 24)).trim()}\n[TRUNCATED FOR BUDGET]`;
}

function enforcePromptBudget(type, systemPrompt, snapshot, history = []) {
  const budget = getPromptBudget(type);
  const trimmedHistory = Array.isArray(history) ? [...history] : [];
  let effectiveSnapshot = clampSnapshot(snapshot, budget.maxSnapshotChars);
  let estimatedTokens =
    estimatePromptTokens(systemPrompt) +
    estimatePromptTokens(effectiveSnapshot) +
    estimateHistoryTokens(trimmedHistory);

  while (trimmedHistory.length > 0 && estimatedTokens > budget.maxPromptTokens) {
    trimmedHistory.shift();
    estimatedTokens =
      estimatePromptTokens(systemPrompt) +
      estimatePromptTokens(effectiveSnapshot) +
      estimateHistoryTokens(trimmedHistory);
  }

  return {
    snapshot: effectiveSnapshot,
    history: trimmedHistory,
    estimatedTokens,
    historyTrimmed: Array.isArray(history) ? history.length - trimmedHistory.length : 0,
    snapshotTrimmed: String(snapshot || "").length > effectiveSnapshot.length,
    overBudget: estimatedTokens > budget.maxPromptTokens,
    budget,
  };
}

function getWorkerGatingMode(env) {
  return env.GATING_MODE || "live";
}

function isWorkerGatingEnforced(env) {
  return getWorkerGatingMode(env) === "live";
}

function isPlaidCostTierEnforced(env) {
  return isWorkerGatingEnforced(env);
}

function getPlaidCostTierId(tierResolution, env) {
  return isPlaidCostTierEnforced(env) ? tierResolution.tier : "pro";
}

function getPlaidCooldownMs(env, cooldowns, tierId) {
  if (!isPlaidCostTierEnforced(env)) return 0;
  return cooldowns[tierId] || cooldowns.free;
}

function getAiRoutingConfig(env) {
  const parsed = parseStoredJson(env?.AI_ROUTING_JSON, {});
  return parsed?.aiRouting && typeof parsed.aiRouting === "object" ? parsed.aiRouting : parsed;
}

function getAllowedConfiguredModel({ env, keys = [], fallback, tier = "pro" }) {
  const routing = getAiRoutingConfig(env);
  for (const key of keys) {
    const model = canonicalizeModelId(routing?.[key] || env?.[key]);
    if (MODEL_ALLOWLIST[tier]?.has(model)) return model;
  }
  const fallbackModel = canonicalizeModelId(fallback);
  return MODEL_ALLOWLIST[tier]?.has(fallbackModel) ? fallbackModel : FREE_MODEL_ID;
}

function getDefaultModelForTier(provider, tier, env = {}) {
  if (provider === "openai") {
    return tier === "pro"
      ? getAllowedConfiguredModel({
          env,
          keys: ["proDefaultModel", "proModel", "PRO_DEFAULT_MODEL_ID", "PRO_MODEL_ID"],
          fallback: PRO_PRIMARY_MODEL_ID,
          tier,
        })
      : FREE_MODEL_ID;
  }
  if (provider === "gemini") return FREE_MODEL_ID;
  if (provider === "anthropic" || provider === "claude") return tier === "pro" ? "claude-haiku-4-5" : FREE_MODEL_ID;
  return DEFAULTS[provider] || FREE_MODEL_ID;
}

function getAuditStructuredModel(env, tier) {
  if (tier !== "pro") return FREE_MODEL_ID;
  return getAllowedConfiguredModel({
    env,
    keys: ["structuredAuditModel", "auditModel", "AUDIT_MODEL"],
    fallback: env?.AUDIT_MODEL || PRO_BOARDROOM_MODEL_ID,
    tier,
  });
}

function isModelAllowedForTier(model, tier) {
  return MODEL_ALLOWLIST[tier]?.has(canonicalizeModelId(model));
}

// ─── Rate Limiting (per-device, using Durable Objects) ─────────────
export class RateLimiter {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS counts (
        period_key TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0
      )
    `);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const periodKey = url.searchParams.get("periodKey") || "";
    const commit = url.searchParams.get("commit") === "true";

    if (commit) {
      this.sql.exec(
        `INSERT INTO counts (period_key, count) VALUES (?, 1)
         ON CONFLICT(period_key) DO UPDATE SET count = count + 1`,
        periodKey
      );
    }

    const rows = [...this.sql.exec("SELECT count FROM counts WHERE period_key = ?", periodKey)];
    const count = rows[0]?.count ?? 0;

    // GC stale period keys to prevent unbounded growth
    const gcRows = [...this.sql.exec("SELECT period_key FROM counts ORDER BY period_key DESC")];
    if (gcRows.length > 2) {
      for (const r of gcRows.slice(2)) {
        this.sql.exec("DELETE FROM counts WHERE period_key = ?", r.period_key);
      }
    }

    return new Response(JSON.stringify({ count }), {
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function peekRateLimit(deviceId, tier, isChat, env) {
  const { limit, periodKey, resetAt } = getQuotaWindow(tier, isChat);
  const type = isChat ? "chat" : "audit";
  const identityKey = sanitizeRateLimitKeyPart(deviceId, "unknown");
  const limitName = `${tier}-${identityKey}-${type}`;

  const result = await peekNamedRateLimit({
    key: limitName,
    periodKey,
    limit,
    resetAt,
    env,
  });

  if (tier !== "free" || !isChat || !env.RATE_LIMITER) return result;

  const proChatKey = `pro-${identityKey}-chat`;
  const proChatId = env.RATE_LIMITER.idFromName(proChatKey);
  const proChatStub = env.RATE_LIMITER.get(proChatId);
  const proChatRes = await proChatStub.fetch(`http://internal/?periodKey=${encodeURIComponent(periodKey)}&commit=false`);
  const { count: proChatCount = 0 } = await proChatRes.json();
  const priorUsageOffset = Math.max(0, Number(proChatCount) || 0);
  if (priorUsageOffset <= 0) return result;

  const combinedCount = result.count + priorUsageOffset;
  return {
    ...result,
    allowed: combinedCount < result.limit,
    remaining: Math.max(0, result.limit - combinedCount),
    count: combinedCount,
    priorUsageOffset,
  };
}

function sanitizeRateLimitKeyPart(value, fallback = "unknown") {
  const normalized = String(value || "").trim();
  if (!normalized) return fallback;
  return normalized.replace(/[^a-zA-Z0-9_.:@-]/g, "_").slice(0, 160);
}

function isProductionRuntime(env = {}) {
  return String(env.NODE_ENV || "").toLowerCase() !== "test";
}

function readClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "";
}

function parseRateLimitMultiplier(env, key, fallback) {
  const raw = Number(env?.[key]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

function getSecondaryLimit(baseLimit, multiplier, minimumExtra = 1) {
  if (!Number.isFinite(baseLimit)) return Number.MAX_SAFE_INTEGER;
  return Math.max(baseLimit + minimumExtra, Math.ceil(baseLimit * multiplier));
}

function getConfiguredSecondaryLimit(env, absoluteKey, multiplierKey, baseLimit, fallbackMultiplier, minimumExtra = 1) {
  const absolute = Number(env?.[absoluteKey]);
  if (Number.isFinite(absolute) && absolute > 0) return Math.floor(absolute);
  return getSecondaryLimit(baseLimit, parseRateLimitMultiplier(env, multiplierKey, fallbackMultiplier), minimumExtra);
}

async function peekNamedRateLimit({ key, periodKey, limit, resetAt, env }) {
  const retryAfter = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));

  if (!env.RATE_LIMITER) {
    // Fallback if DO is not bound
    return { allowed: true, remaining: limit, limit, retryAfter, count: 0, key, periodKey };
  }

  const id = env.RATE_LIMITER.idFromName(key);
  const stub = env.RATE_LIMITER.get(id);

  const res = await stub.fetch(`http://internal/?periodKey=${encodeURIComponent(periodKey)}&commit=false`);
  const { count } = await res.json();

  if (count >= limit) {
    return { allowed: false, remaining: 0, limit, retryAfter, count, key, periodKey };
  }

  return {
    allowed: true,
    remaining: limit - count,
    limit,
    retryAfter,
    count,
    key,
    periodKey,
  };
}

async function peekSecondaryAuditRateLimits({ request, clientDeviceId, tier, isChat, env }) {
  const { limit, periodKey, resetAt } = getQuotaWindow(tier, isChat);
  const type = isChat ? "chat" : "audit";
  const deviceKey = sanitizeRateLimitKeyPart(clientDeviceId, "unknown-device");
  const ipKey = sanitizeRateLimitKeyPart(readClientIp(request), "unknown-ip");
  const deviceLimit = getConfiguredSecondaryLimit(
    env,
    "AUDIT_SECONDARY_DEVICE_LIMIT",
    "AUDIT_SECONDARY_DEVICE_LIMIT_MULTIPLIER",
    limit,
    2
  );
  const ipLimit = getConfiguredSecondaryLimit(
    env,
    "AUDIT_SECONDARY_IP_LIMIT",
    "AUDIT_SECONDARY_IP_LIMIT_MULTIPLIER",
    limit,
    10,
    5
  );

  return Promise.all([
    peekNamedRateLimit({
      key: `secondary-device-${tier}-${deviceKey}-${type}`,
      periodKey,
      limit: deviceLimit,
      resetAt,
      env,
    }),
    peekNamedRateLimit({
      key: `secondary-ip-${tier}-${ipKey}-${type}`,
      periodKey,
      limit: ipLimit,
      resetAt,
      env,
    }),
  ]);
}

async function commitRateLimitSet(primaryRateResult, secondaryRateResults, env) {
  const committedPrimary = await commitRateLimit(primaryRateResult, env);
  await Promise.all((secondaryRateResults || []).map((result) => commitRateLimit(result, env)));
  return committedPrimary;
}

export async function commitRateLimit(rateResult, env) {
  if (!env.RATE_LIMITER) {
    const newCount = rateResult.count + 1;
    return { ...rateResult, count: newCount, remaining: Math.max(0, rateResult.limit - newCount) };
  }

  const id = env.RATE_LIMITER.idFromName(rateResult.key);
  const stub = env.RATE_LIMITER.get(id);

  const res = await stub.fetch(`http://internal/?periodKey=${encodeURIComponent(rateResult.periodKey)}&commit=true`);
  const { count } = await res.json();
  const totalCount = count + Math.max(0, Number(rateResult.priorUsageOffset) || 0);

  return {
    ...rateResult,
    count: totalCount,
    remaining: Math.max(0, rateResult.limit - totalCount),
  };
}

function generateAuditLogId() {
  return crypto.randomUUID();
}

/**
 * Scrubs PII patterns from AI response text before logging to D1.
 * Covers: account/routing numbers, SSN-shaped strings, all dollar-amount
 * variants (with or without cents, with or without commas, negative), and
 * bare 2-decimal floats that could be a specific balance.
 * Truncates to 600 chars after scrubbing.
 * This backs the privacy policy claim that the logged excerpt
 * "never contains account numbers or balances."
 */
function stripThoughtProcess(text) {
  return String(text || "").replace(/<thought_process>[\s\S]*?<\/thought_process>/gi, "").trim();
}

function coerceStructuredJsonResult(text) {
  const cleaned = String(text || "")
    .replace(/```json?\s*/gi, "")
    .replace(/```/g, "")
    .trim();
  if (!cleaned) return null;

  const tryParse = (candidate) => {
    const parsed = JSON.parse(candidate);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return JSON.stringify(parsed);
  };

  const repairTruncatedJson = (candidate) => {
    const source = String(candidate || "").trim();
    if (!source) return null;

    let repaired = source
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/,\s*$/g, "");

    const stack = [];
    let inString = false;
    let escaped = false;

    for (const char of repaired) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === "\"") {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (char === "{" || char === "[") stack.push(char);
      if (char === "}" && stack[stack.length - 1] === "{") stack.pop();
      if (char === "]" && stack[stack.length - 1] === "[") stack.pop();
    }

    if (inString) repaired += "\"";
    while (stack.length > 0) {
      repaired += stack.pop() === "{" ? "}" : "]";
    }
    return repaired.replace(/,\s*([}\]])/g, "$1");
  };

  const candidates = [];
  candidates.push(cleaned);

  const objectStart = cleaned.indexOf("{");
  const objectEnd = cleaned.lastIndexOf("}");
  if (objectStart >= 0) {
    const objectSlice = objectEnd > objectStart ? cleaned.slice(objectStart, objectEnd + 1) : cleaned.slice(objectStart);
    candidates.push(objectSlice);
    candidates.push(repairTruncatedJson(objectSlice) || objectSlice);
  }

  const arrayStart = cleaned.indexOf("[");
  const arrayEnd = cleaned.lastIndexOf("]");
  if (arrayStart >= 0) {
    const arraySlice = arrayEnd > arrayStart ? cleaned.slice(arrayStart, arrayEnd + 1) : cleaned.slice(arrayStart);
    candidates.push(arraySlice);
    candidates.push(repairTruncatedJson(arraySlice) || arraySlice);
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const serialized = tryParse(candidate);
      if (serialized) return serialized;
    } catch {
      // keep trying repair candidates
    }
  }

  return null;
}

function trimResponsePreview(text) {
  let s = stripThoughtProcess(text);
  // Account / routing numbers: 8-17 consecutive digits
  s = s.replace(/\b\d{8,17}\b/g, "[redacted]");
  // SSN-shaped: 3-2-4 with dashes or spaces
  s = s.replace(/\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g, "[redacted]");
  // Dollar sign followed by any digit string (with optional commas/decimals)
  // e.g. $150, $3,200, $3,200.00, -$150
  s = s.replace(/-?\$[\d,]+(?:\.\d+)?\b/g, "$[amount]");
  // Bare comma-formatted numbers e.g. 3,200.00 or 3,200
  s = s.replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g, "[amount]");
  // Bare 2-decimal floats that look like dollar amounts e.g. 3200.00, 150.00
  // Must be ≥ 3 digits before decimal to avoid clobbering "1.50 hours" style text
  s = s.replace(/\b\d{3,}\.\d{2}\b/g, "[amount]");
  return s.slice(0, 600);
}

function buildUsage(promptTokens = 0, completionTokens = 0) {
  return {
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
  };
}

function trackAiUsage(ctx, env, payload) {
  if (!env?.DB) return;
  const task = recordAiUsageDaily(env.DB, payload).catch((error) => {
    workerLog(env, "warn", "ai-usage-roi", "Failed to record AI usage aggregate.", {
      error: redactForWorkerLogs(error),
      feature: payload?.feature,
      model: payload?.model,
    });
  });
  if (ctx?.waitUntil) {
    ctx.waitUntil(task);
  }
}

function getAiDailyTokenCap(env, tier) {
  const key = tier === "pro" ? "AI_DAILY_TOKEN_CAP_PRO" : "AI_DAILY_TOKEN_CAP_FREE";
  const parsed = Number(env?.[key]);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return AI_DAILY_TOKEN_CAPS[tier === "pro" ? "pro" : "free"];
}

async function checkAiUsageAbuseGuard(env, { userId, tier, projectedPromptTokens }) {
  const limit = getAiDailyTokenCap(env, tier);
  if (!env?.DB || !userId || !limit) {
    return { allowed: true, limit, usedTokens: 0, projectedTokens: projectedPromptTokens || 0 };
  }

  const used = await loadAiUsageDailyTotalsForUser(env.DB, userId);
  const numericProjectedPromptTokens = Number(projectedPromptTokens);
  const projectedTokens = Number.isFinite(numericProjectedPromptTokens)
    ? Math.max(0, Math.round(numericProjectedPromptTokens))
    : 0;
  return {
    allowed: used.totalTokens + projectedTokens <= limit,
    limit,
    usedTokens: used.totalTokens,
    requestCount: used.requestCount,
    projectedTokens,
  };
}

function extractSSEText(parsed) {
  if (parsed?.type === "content_block_delta" && parsed.delta?.type === "text_delta") {
    return parsed.delta.text || "";
  }
  if (parsed?.choices?.[0]?.delta?.content) {
    return parsed.choices[0].delta.content;
  }
  if (parsed?.candidates?.[0]?.content?.parts?.[0]?.text) {
    return parsed.candidates[0].content.parts[0].text;
  }
  return "";
}

function mergeUsage(provider, parsed, usage) {
  if (!parsed || !usage) return usage;

  if (provider === "openai" && parsed.usage) {
    return buildUsage(parsed.usage.prompt_tokens || 0, parsed.usage.completion_tokens || 0);
  }

  if (provider === "anthropic" || provider === "claude") {
    const inputTokens = parsed.message?.usage?.input_tokens ?? parsed.usage?.input_tokens ?? usage.promptTokens;
    const outputTokens = parsed.usage?.output_tokens ?? parsed.message?.usage?.output_tokens ?? usage.completionTokens;
    return buildUsage(inputTokens, outputTokens);
  }

  if (provider === "gemini" && parsed.usageMetadata) {
    const promptTokens = parsed.usageMetadata.promptTokenCount || usage.promptTokens;
    const completionTokens =
      parsed.usageMetadata.candidatesTokenCount ??
      Math.max(0, (parsed.usageMetadata.totalTokenCount || 0) - (parsed.usageMetadata.promptTokenCount || 0));
    return buildUsage(promptTokens, completionTokens);
  }

  return usage;
}

async function insertAuditLogRow(db, row) {
  if (!db) return;

  await db.prepare(
    `INSERT INTO audit_log (
      id, provider, model, user_id, prompt_tokens, completion_tokens,
      parse_succeeded, hit_degraded_fallback, response_preview, confidence, drift_warning, drift_details
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    row.id,
    row.provider,
    row.model,
    row.userId,
    row.promptTokens || 0,
    row.completionTokens || 0,
    row.parseSucceeded ? 1 : 0,
    row.hitDegradedFallback ? 1 : 0,
    trimResponsePreview(row.responsePreview),
    row.confidence || "medium",
    row.driftWarning ? 1 : 0,
    JSON.stringify(Array.isArray(row.driftDetails) ? row.driftDetails : [])
  ).run();
}

async function updateAuditLogRow(db, logId, updates = {}) {
  if (!db || !logId) return;

  const existing = await getDbFirstResult(db, "SELECT * FROM audit_log WHERE id = ?", [logId]);
  if (!existing) return;

  const promptTokens =
    updates.promptTokens == null ? Number(existing.prompt_tokens || 0) : Number(updates.promptTokens || 0);
  const completionTokens =
    updates.completionTokens == null ? Number(existing.completion_tokens || 0) : Number(updates.completionTokens || 0);
  const parseSucceeded =
    updates.parseSucceeded == null ? Number(existing.parse_succeeded || 0) : updates.parseSucceeded ? 1 : 0;
  const hitDegradedFallback =
    updates.hitDegradedFallback == null
      ? Number(existing.hit_degraded_fallback || 0)
      : updates.hitDegradedFallback
        ? 1
        : 0;
  const responsePreview =
    updates.responsePreview == null ? existing.response_preview || "" : trimResponsePreview(updates.responsePreview);
  const confidence = typeof updates.confidence === "string" ? updates.confidence : existing.confidence || "medium";
  const driftWarning =
    updates.driftWarning == null ? Number(existing.drift_warning || 0) : updates.driftWarning ? 1 : 0;
  const driftDetails =
    updates.driftDetails == null
      ? existing.drift_details || "[]"
      : JSON.stringify(Array.isArray(updates.driftDetails) ? updates.driftDetails : []);

  await db.prepare(
    `UPDATE audit_log
        SET prompt_tokens = ?,
            completion_tokens = ?,
            parse_succeeded = ?,
            hit_degraded_fallback = ?,
            response_preview = ?,
            confidence = ?,
            drift_warning = ?,
            drift_details = ?
      WHERE id = ?`
  ).bind(
    promptTokens,
    completionTokens,
    parseSucceeded,
    hitDegradedFallback,
    responsePreview,
    confidence,
    driftWarning,
    driftDetails,
    logId
  ).run();
}

async function captureStreamAuditLog(db, logId, provider, response) {
  if (!db || !logId || !response) return;

  const rawBody = await response.text().catch(() => "");
  let preview = "";
  let usage = buildUsage();

  for (const line of rawBody.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload);
      usage = mergeUsage(provider, parsed, usage);
      if (preview.length < 600) {
        preview += stripThoughtProcess(extractSSEText(parsed));
      }
    } catch {
      // Ignore malformed stream chunks for logging.
    }
  }

  await updateAuditLogRow(db, logId, {
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    responsePreview: preview,
  });
}

function resolveAuditLogRetentionDays(env) {
  const configured = parseInt(String(env?.AUDIT_LOG_RETENTION_DAYS || DEFAULT_AUDIT_LOG_RETENTION_DAYS), 10);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_AUDIT_LOG_RETENTION_DAYS;
}

async function purgeExpiredAuditLogs(db, retentionDays) {
  if (!db) return;
  await db.prepare("DELETE FROM audit_log WHERE created_at < datetime('now', ?)").bind(`-${retentionDays} days`).run();
}

// ─── Main Handler ────────────────────────────────────────────
export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin, env);

    // Handle preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: buildHeaders(cors) });
    }

    const url = new URL(request.url);
    const discordResponse = await handleDiscordRoute({
      request,
      url,
      env,
      ctx,
      workerLog,
    });
    if (discordResponse) return discordResponse;

    const revenueCatWebhookResponse = await handleRevenueCatWebhookRoute({
      request,
      url,
      env,
      workerLog,
    });
    if (revenueCatWebhookResponse) return revenueCatWebhookResponse;

    const systemResponse = await handleSystemRoute({
      request,
      url,
      env,
      cors,
      buildHeaders,
      DEFAULTS,
      getWorkerGatingMode,
      resolveAuthenticatedActor,
      resolveVerifiedRevenueCatAppUserId,
      createIdentityChallenge,
      completeIdentityChallenge,
      rotateIdentityDeviceKey,
      updateAuditLogRow,
      loadPlaidRoiSummary,
      loadAiUsageRoiSummary,
      loadTelemetrySummary,
      workerLog,
    });
    if (systemResponse) return systemResponse;

    // ─── Referral Endpoints ──────────────────────────────────────
    if (url.pathname.startsWith("/referral/")) {
      return handleReferralRoute(request, env, url.pathname, cors);
    }

    // ─── Plaid Endpoints ─────────────────────────────────────
    if (url.pathname.startsWith("/plaid/") || url.pathname.startsWith("/api/sync/")) {
      if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }

      if (!env.PLAID_CLIENT_ID || !env.PLAID_SECRET) {
        return new Response(JSON.stringify({ error: "Plaid credentials not configured on backend" }), {
          status: 503,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }

      const plaidActor = url.pathname === "/plaid/webhook" ? null : await resolveAuthenticatedActor(request, env.DB, env);
      if (url.pathname !== "/plaid/webhook" && !plaidActor) {
        return new Response(JSON.stringify({ error: "Invalid or missing identity session" }), {
          status: 401,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }

      const plaidDomain = `https://${PLAID_ENV}.plaid.com`;
      let plaidEndpoint = "";
      let plaidBody = {};

      try {
        const reqBody = await request.json();

        if (url.pathname === "/plaid/items") {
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
        } else if (url.pathname === "/plaid/link-token") {
          const replaceItemId = String(reqBody.replaceItemId || "").trim();
          const linkTokenCooldownResponse = await buildPlaidCooldownResponse({
            db: env.DB,
            userId: plaidActor.userId,
            action: "link-token",
            scope: replaceItemId || "global",
            cooldownMs: PLAID_LINK_TOKEN_COOLDOWN_MS,
            message: "Please wait a moment before starting another Plaid connection flow.",
            cors,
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
          await markPlaidAction(env.DB, plaidActor.userId, "link-token", replaceItemId || "global");
          return new Response(JSON.stringify({ link_token: plaidData.link_token }), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        } else if (url.pathname === "/plaid/exchange") {
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
          const replaceItemId = String(reqBody.replaceItemId || "").trim();
          const exchangeAction = replaceItemId ? "reconnect-exchange" : "new-exchange";
          const exchangeCooldownResponse = await buildPlaidCooldownResponse({
            db: env.DB,
            userId: plaidActor.userId,
            action: "exchange",
            scope: replaceItemId || "global",
            cooldownMs: PLAID_EXCHANGE_COOLDOWN_MS,
            message: "Please wait a moment before trying to connect or reconnect this bank again.",
            cors,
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
        } else if (url.pathname === "/plaid/balances") {
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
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
            return new Response(JSON.stringify(cachedBalancesPayload), {
              status: 200,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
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
        } else if (url.pathname === "/plaid/investments/holdings") {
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
        } else if (url.pathname === "/plaid/liabilities") {
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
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
            return new Response(JSON.stringify(cachedLiabilitiesPayload), {
              status: 200,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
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
        } else if (url.pathname === "/plaid/disconnect") {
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
        } else if (url.pathname === "/plaid/transactions") {
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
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
              return new Response(JSON.stringify(cachedTransactionsPayload), {
                status: 200,
                headers: buildHeaders(cors, { "Content-Type": "application/json" }),
              });
            }
            if (directTransactionsTimestamp > 0 && (Date.now() - directTransactionsTimestamp) < directFetchCooldownMs) {
              return new Response(JSON.stringify(cachedTransactionsPayload), {
                status: 200,
                headers: buildHeaders(cors, { "Content-Type": "application/json" }),
              });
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
        } else if (url.pathname === "/plaid/webhook") {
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
        } else if (url.pathname === "/api/sync/maintain") {
          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });

          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);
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
              (now - balancesTimestamp) >= balanceCooldownMs;
            const refreshTransactions =
              !hasPlaidTransactionsPayload(cachedTransactions) ||
              transactionCooldownMs <= 0 ||
              transactionsTimestamp <= 0 ||
              (now - transactionsTimestamp) >= transactionCooldownMs;
            const refreshLiabilities =
              !hasPlaidLiabilitiesPayload(cachedLiabilities) ||
              liabilityCooldownMs <= 0 ||
              liabilitiesTimestamp <= 0 ||
              (now - liabilitiesTimestamp) >= liabilityCooldownMs;

            if (!refreshBalances && !refreshTransactions && !refreshLiabilities) continue;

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
        } else if (url.pathname === "/api/sync/force") {
          // Manually trigger a sync for a user, respecting the tier cooldown.
          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          const requestBody = reqBody && typeof reqBody === "object" ? reqBody : {};
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const tierId = getPlaidCostTierId(tierResolution, env);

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
            return new Response(JSON.stringify({
              error: "cooldown",
              message: tierId === "pro" ? "Daily live sync already used for the current window." : "Weekly live sync already used for the current window.",
              cooldownMs,
              retryAfterMs,
              tier: tierId,
              limitedToItemId,
            }), { status: 429, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          let anySuccess = false;
          const failedItems = [];
          for (const item of targetItems) {
            const { access_token, item_id: syncItemId } = item;
            try {
              // Manual sync should complete before we return so the client can read fresh data immediately.
              const result = await refreshPlaidItemCache({
                db: env.DB,
                userId: plaidActor.userId,
                itemId: syncItemId || "default",
                accessToken: access_token,
                plaidDomain,
                env,
                existingRow: await getStoredSyncRow(env.DB, plaidActor.userId, syncItemId || "default"),
                refreshBalances: true,
                refreshTransactions: true,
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
              anySuccess = true;
            } catch (err) {
              const providerError = extractPlaidProviderError(err);
              failedItems.push({
                itemId: syncItemId || "default",
                errorCode: providerError.errorCode,
                errorType: providerError.errorType,
                reconnectRequired: providerError.reconnectRequired,
                message: providerError.displayMessage || providerError.rawMessage || "Live Plaid sync failed.",
              });
              workerLog(env, "warn", "plaid-sync", "Manual sync item failed", {
                error: err,
                itemId: syncItemId || "default",
              });
            }
          }

          if (anySuccess) {
            return new Response(JSON.stringify({
              success: true,
              syncedItemIds: targetItems.map(item => item.item_id || "default"),
              limitedToItemId,
            }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          } else {
            const reconnectRequiredItemIds = failedItems
              .filter((item) => item.reconnectRequired)
              .map((item) => item.itemId);
            const allReconnectRequired = failedItems.length > 0 && reconnectRequiredItemIds.length === failedItems.length;
            return new Response(JSON.stringify({
              error: allReconnectRequired ? "reconnect_required" : "sync_failed",
              message: allReconnectRequired
                ? "One or more linked banks need to be reconnected before live balances can refresh."
                : "Live Plaid sync failed before fresh balances were returned.",
              failedItems,
              reconnectRequiredItemIds,
            }), {
              status: allReconnectRequired ? 409 : 500,
              headers: buildHeaders(cors, { "Content-Type": "application/json" }),
            });
          }
        } else if (url.pathname === "/api/sync/deep") {
          // On-demand deep sync: liabilities-only enrichment.
          // Deep sync is intentionally paid-only under live gating because Plaid usage is the primary marginal cost.
          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          const tierResolution = await resolveEffectiveTier(request, env, plaidActor);
          const deepTierId = getPlaidCostTierId(tierResolution, env);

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
            return new Response(JSON.stringify({ error: "cooldown", message: "Deep sync on cooldown (7 days)" }), { status: 429, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          const { results: deepItems } = await env.DB.prepare("SELECT access_token, item_id FROM plaid_items WHERE user_id = ?").bind(plaidActor.userId).all();
          if (!deepItems || deepItems.length === 0) {
            return new Response(JSON.stringify({ error: "No plaid items" }), { status: 404, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
          }

          for (const dItem of deepItems) {
            try {
              const result = await refreshPlaidItemCache({
                db: env.DB,
                userId: plaidActor.userId,
                itemId: dItem.item_id || "default",
                accessToken: dItem.access_token,
                plaidDomain,
                env,
                existingRow: await getStoredSyncRow(env.DB, plaidActor.userId, dItem.item_id || "default"),
                refreshLiabilities: true,
              });
              await recordPlaidUsageDaily(env.DB, {
                userId: plaidActor.userId,
                itemId: dItem.item_id || "default",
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
            } catch (err) {
              workerLog(env, "warn", "plaid-sync", "Deep sync item failed", {
                error: err,
                itemId: dItem.item_id || "default",
              });
            }
          }

          await env.DB.prepare(
            `INSERT INTO sync_data (user_id, item_id, balances_json) VALUES (?, 'deep_sync_meta', '{}')
             ON CONFLICT(user_id, item_id) DO UPDATE SET last_synced_at=CURRENT_TIMESTAMP`
          ).bind(plaidActor.userId).run();

          return new Response(JSON.stringify({ success: true }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
        } else if (url.pathname === "/api/sync/status") {
          // Frontend requests latest data from D1, entirely bypassing Plaid
          if (request.method !== "POST") return new Response("{}", { status: 405 });
          if (!env.DB) return new Response(JSON.stringify({ error: "DB not configured" }), { status: 500, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });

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
            entry[dataset] = row?.last_synced_at || null;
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
            .map(result => result?.last_synced_at)
            .filter(Boolean)
            .sort()
            .at(-1) || null;

          return new Response(JSON.stringify({
            hasData: true,
            last_synced_at: latestSyncedAt,
            balances: aggregatePayload(payloadRows, "balances_json"),
            liabilities: aggregatePayload(payloadRows, "liabilities_json"),
            transactions: aggregatePayload(payloadRows, "transactions_json"),
            sync_freshness: Object.fromEntries(freshnessRows),
          }), { status: 200, headers: buildHeaders(cors, { "Content-Type": "application/json" }) });
        } else {
          return new Response(JSON.stringify({ error: "Unknown Plaid endpoint" }), {
            status: 404,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        }
      } catch (err) {
        workerLog(env, "error", "plaid-proxy", "Plaid proxy error", { error: err, path: url.pathname });
        return buildPlaidProxyErrorResponse(err, url, cors);
      }
    }

    const householdResponse = await handleHouseholdRoute({
      request,
      url,
      env,
      cors,
      buildHeaders,
      resolveAuthenticatedActor,
      sha256Hex,
      buildHouseholdIntegrityTag,
      verifyHouseholdIntegrity,
      workerLog,
    });
    if (householdResponse) return householdResponse;

    const marketResponse = await handleMarketRoute({
      request,
      url,
      cors,
      buildHeaders,
      fetchWithTimeout,
      MARKET_TIMEOUT_MS,
    });
    if (marketResponse) return marketResponse;

    const brandAssetResponse = await handleBrandAssetRoute({
      request,
      url,
      env,
      cors,
      buildHeaders,
      fetchWithTimeout,
    });
    if (brandAssetResponse) return brandAssetResponse;

    const catalogResponse = await handleCatalogRoute({
      request,
      url,
      env,
      ctx,
      cors,
      buildHeaders,
      fetchWithTimeout,
      workerLog,
    });
    if (catalogResponse) return catalogResponse;

    // Only accept POST for /audit
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: buildHeaders(cors, { "Content-Type": "application/json" }),
      });
    }

    const telemetryResponse = await handleTelemetryRoute({
      request,
      url,
      env,
      ctx,
      cors,
      buildHeaders,
      redactForWorkerLogs,
      workerLog,
    });
    if (telemetryResponse) return telemetryResponse;

    if (url.pathname !== "/audit") {
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: buildHeaders(cors, { "Content-Type": "application/json" }),
      });
    }

    // ─── Parse Request Body ───────────────────────────────
    let body;
    try {
      const rawBody = await request.text();
      if (rawBody.length > MAX_BODY_SIZE) {
        return new Response(JSON.stringify({ error: "Request body too large (max 512KB)" }), {
          status: 413,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }
      body = JSON.parse(rawBody);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json" }),
      });
    }

    const isChat = body.responseFormat === "text";
    const requestActor = await resolveAuthenticatedActor(request, env.DB, env).catch(() => null);
    if (isProductionRuntime(env) && !requestActor?.actorId) {
      return new Response(
        JSON.stringify({
          error: "identity_session_required",
          message: "A protected Catalyst identity session is required before running an audit.",
        }),
        {
          status: 401,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        }
      );
    }
    const tierResolution = await resolveEffectiveTier(request, env, requestActor);
    const subscriptionTier = tierResolution.tier;
    const testingBypass = tierResolution.source === "testing";
    const tierHeaders = {
      "X-Entitlement-Verified": String(tierResolution.verified),
      "X-Subscription-Source": tierResolution.source,
    };

    // ─── Rate Limit Check ─────────────────────────────────
    const clientDeviceId = request.headers.get("X-Device-ID") || request.headers.get("CF-Connecting-IP") || "unknown";
    const quotaIdentity = requestActor?.actorId
      ? `actor:${requestActor.actorId}`
      : clientDeviceId;

    const rateResult = testingBypass
      ? {
          allowed: true,
          remaining: Number.MAX_SAFE_INTEGER,
          limit: Number.MAX_SAFE_INTEGER,
          retryAfter: 0,
          count: 0,
          key: `testing-${sanitizeRateLimitKeyPart(quotaIdentity)}-${isChat ? "chat" : "audit"}`,
          periodKey: "testing",
        }
      : await peekRateLimit(quotaIdentity, subscriptionTier, isChat, env);
    if (!testingBypass && !rateResult.allowed) {
      const limitName = isChat ? "chats" : "audits";
      return new Response(
        JSON.stringify({
          error: `Rate limit exceeded. Maximum ${rateResult.limit} ${limitName} for your current plan window.`,
          retryAfter: rateResult.retryAfter,
        }),
        {
          status: 429,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Limit": String(rateResult.limit),
            "Retry-After": String(rateResult.retryAfter),
            ...tierHeaders,
          }),
        }
      );
    }
    const secondaryRateResults = testingBypass
      ? []
      : await peekSecondaryAuditRateLimits({
          request,
          clientDeviceId,
          tier: subscriptionTier,
          isChat,
          env,
        });
    const blockedSecondaryRate = secondaryRateResults.find((result) => !result.allowed);
    if (!testingBypass && blockedSecondaryRate) {
      const limitName = isChat ? "chat requests" : "audit requests";
      return new Response(
        JSON.stringify({
          error: `Rate limit exceeded. Too many ${limitName} from this device or network.`,
          retryAfter: blockedSecondaryRate.retryAfter,
        }),
        {
          status: 429,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Limit": String(blockedSecondaryRate.limit),
            "Retry-After": String(blockedSecondaryRate.retryAfter),
            ...tierHeaders,
          }),
        }
      );
    }

    const requestedProviderForQuota = body.provider || "openai";
    const isStructuredAuditForQuota = !isChat && (body.responseFormat || "json") !== "text";
    const requestedModelForQuota =
      subscriptionTier === "pro"
        ? (isStructuredAuditForQuota
            ? getAuditStructuredModel(env, subscriptionTier)
            : canonicalizeModelId(body.model || getDefaultModelForTier(requestedProviderForQuota, subscriptionTier, env)))
        : FREE_MODEL_ID;

    // ─── Per-Model Rate Limit (Pro only) ──────────────────
    const modelQuota = !testingBypass && isChat ? getModelQuotaWindow(subscriptionTier, requestedModelForQuota) : null;
    if (modelQuota) {
      const modelLimitName = `${subscriptionTier}-${sanitizeRateLimitKeyPart(quotaIdentity)}-chat-${modelQuota.modelId}`;
      const modelId = env.RATE_LIMITER?.idFromName(modelLimitName);
      if (modelId) {
        const modelStub = env.RATE_LIMITER.get(modelId);
        const modelRes = await modelStub.fetch(`http://internal/?periodKey=${encodeURIComponent(modelQuota.periodKey)}&commit=false`);
        const { count: modelCount } = await modelRes.json();
        if (modelCount >= modelQuota.limit) {
          const modelRetryAfter = Math.max(1, Math.ceil((modelQuota.resetAt.getTime() - Date.now()) / 1000));
          return new Response(
            JSON.stringify({
              error: `Daily ${modelQuota.modelId} limit reached (${modelQuota.limit}/day). Try a different AI model.`,
              modelCapReached: modelQuota.modelId,
              retryAfter: modelRetryAfter,
            }),
            {
              status: 429,
              headers: buildHeaders(cors, {
                "Content-Type": "application/json",
                "Retry-After": String(modelRetryAfter),
                ...tierHeaders,
              }),
            }
          );
        }
      }
    }

    // ─── Per-Model Audit Rate Limit (Pro only) ───────────────
    const auditModelQuota = !testingBypass && !isChat ? getAuditModelQuotaWindow(subscriptionTier, requestedModelForQuota) : null;
    if (auditModelQuota && env.RATE_LIMITER) {
      const auditModelLimitName = `${subscriptionTier}-${sanitizeRateLimitKeyPart(quotaIdentity)}-audit-${auditModelQuota.modelId}`;
      const amId = env.RATE_LIMITER.idFromName(auditModelLimitName);
      const amStub = env.RATE_LIMITER.get(amId);
      const amRes = await amStub.fetch(`http://internal/?periodKey=${encodeURIComponent(auditModelQuota.periodKey)}&commit=false`);
      const { count: auditModelCount } = await amRes.json();
      if (auditModelCount >= auditModelQuota.limit) {
        const amRetryAfter = Math.max(1, Math.ceil((auditModelQuota.resetAt.getTime() - Date.now()) / 1000));
        return new Response(
          JSON.stringify({
            error: `Monthly ${auditModelQuota.modelId} audit limit reached (${auditModelQuota.limit}/mo). Switch AI model or wait until next month.`,
            auditModelCapReached: auditModelQuota.modelId,
            retryAfter: amRetryAfter,
          }),
          {
            status: 429,
            headers: buildHeaders(cors, {
              "Content-Type": "application/json",
              "Retry-After": String(amRetryAfter),
              ...tierHeaders,
            }),
          }
        );
      }
    }

    const { snapshot, systemPrompt: rawSystemPrompt, context, type, history, model, stream, provider, responseFormat } = body;
    const resolvedType = normalizeAuditRequestType(type, isChat ? "chat" : "audit");

    if (!resolvedType) {
      return new Response(JSON.stringify({ error: "Invalid audit request type" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

    const rawClientSystemPrompt = typeof rawSystemPrompt === "string" ? rawSystemPrompt : "";
    const usesClientSystemPrompt = Boolean(rawClientSystemPrompt);
    if (usesClientSystemPrompt && !canUseClientSystemPrompt(request, env)) {
      return new Response(
        JSON.stringify({
          error: "client_system_prompt_not_allowed",
          message: "System prompts are built server-side for audit requests.",
        }),
        {
          status: 400,
          headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
        }
      );
    }
    const clientSystemPrompt = usesClientSystemPrompt ? rawClientSystemPrompt : "";

    if (!snapshot || (!clientSystemPrompt && !context)) {
      return new Response(JSON.stringify({ error: "Missing required fields: snapshot, context" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

    // ─── Resolve Provider ─────────────────────────────────
    const requestedProvider = provider || "openai";
    if (!VALID_PROVIDERS.includes(requestedProvider)) {
      return new Response(JSON.stringify({ error: "Invalid provider" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }
    const isStructuredAuditRequest = resolvedType !== "chat" && (responseFormat || "json") !== "text";
    let selectedProvider = requestedProvider;
    const explicitlyRequestedModel = model ? canonicalizeModelId(model) : null;
    if (subscriptionTier === "pro" && explicitlyRequestedModel && !isModelAllowedForTier(explicitlyRequestedModel, subscriptionTier)) {
      return new Response(
        JSON.stringify({
          error: `Model ${explicitlyRequestedModel} is not currently available.`,
        }),
        {
          status: 403,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": String(rateResult.remaining),
            "X-RateLimit-Limit": String(rateResult.limit),
            ...tierHeaders,
          }),
        }
      );
    }
    let resolvedModel = isStructuredAuditRequest
      ? getAuditStructuredModel(env, subscriptionTier)
      : canonicalizeModelId(model || getDefaultModelForTier(selectedProvider, subscriptionTier, env));
    if (resolvedModel.startsWith("gpt") || resolvedModel.startsWith("o")) {
      selectedProvider = "openai";
    }
    if (subscriptionTier !== "pro") {
      selectedProvider = "openai";
      resolvedModel = FREE_MODEL_ID;
    }
    if (!isModelAllowedForTier(resolvedModel, subscriptionTier)) {
      return new Response(
        JSON.stringify({
          error:
            subscriptionTier === "free"
              ? `Model ${resolvedModel} requires Catalyst Cash Pro.`
              : `Model ${resolvedModel} is not currently available.`,
        }),
        {
          status: 403,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": String(rateResult.remaining),
            "X-RateLimit-Limit": String(rateResult.limit),
            ...tierHeaders,
          }),
        }
      );
    }
    const { handler, keyName, keyNames = [keyName] } = getProviderHandler(selectedProvider);

    const apiKey = keyNames.map((candidate) => env[candidate]).find(Boolean);
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: `Backend API key not configured for ${selectedProvider}`,
        }),
        {
          status: 503,
          headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
        }
      );
    }

    const normalizedContext = normalizeAuditContext(context || {}, resolvedType);
    if (!normalizedContext.ok) {
      return new Response(JSON.stringify({ error: normalizedContext.error }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

    let effectiveContext = normalizedContext.context;
    const subscriptionSavingsConfig = buildSubscriptionSavingsConfig(env);
    const subscriptionSavingsShadowSection = buildSubscriptionSavingsShadowSectionForContext(
      effectiveContext,
      subscriptionSavingsConfig
    );
    emitSubscriptionSavingsShadowTelemetry(ctx, env, request, subscriptionSavingsShadowSection);
    const auditSavingsSection =
      resolvedType === "chat"
        ? buildAuditSavingsSectionForContext(effectiveContext, subscriptionSavingsConfig, "chat")
        : buildAuditSavingsSectionForContext(effectiveContext, subscriptionSavingsConfig, "audit");
    emitSubscriptionSavingsMergeConflictTelemetry(ctx, env, request, auditSavingsSection);
    if (resolvedType === "chat" && auditSavingsSection) {
      effectiveContext = attachAuditSavingsSectionToChatContext(effectiveContext, auditSavingsSection);
    }
    if (!clientSystemPrompt && resolvedType === "chat" && typeof snapshot === "string") {
      const chatSafetyReviewText = buildChatSafetyReviewText(snapshot, effectiveContext);
      const serverInputRisk = analyzeServerChatInputRisk(chatSafetyReviewText);
      if (serverInputRisk.blocked) {
        const blockedRateResult = testingBypass
          ? rateResult
          : await commitRateLimitSet(rateResult, secondaryRateResults, env);
        return buildBlockedChatResponse({
          cors,
          tierHeaders,
          rateResult: blockedRateResult,
          stream,
          responseFormat,
          message: buildServerPromptInjectionRefusal(),
        });
      }

      const serverTopicRisk = analyzeServerChatTopicRisk(chatSafetyReviewText);
      if (serverTopicRisk.blocked) {
        const blockedRateResult = testingBypass
          ? rateResult
          : await commitRateLimitSet(rateResult, secondaryRateResults, env);
        return buildBlockedChatResponse({
          cors,
          tierHeaders,
          rateResult: blockedRateResult,
          stream,
          responseFormat,
          message: buildServerTopicRiskRefusal(serverTopicRisk, effectiveContext),
        });
      }
    }

    if (
      !clientSystemPrompt &&
      resolvedType === "chat" &&
      selectedProvider === "openai" &&
      effectiveContext?.financialBrief &&
      typeof snapshot === "string"
    ) {
      try {
        const nativeActionPacket = await routeOpenAIChatAction(apiKey, {
          snapshot,
          history,
          model: resolvedModel,
        });
        if (nativeActionPacket) {
          effectiveContext = {
            ...effectiveContext,
            nativeActionPacket,
          };
        }
      } catch (error) {
        workerLog(env, "warn", "openai-chat-router", "Provider-native chat action routing failed; using deterministic fallback.", {
          error: redactForWorkerLogs(error),
        });
      }
    }

    const resolvedSystemPrompt = clientSystemPrompt || buildSystemPrompt(resolvedType, effectiveContext, selectedProvider, snapshot);
    logPromptProfile(env, resolvedType, selectedProvider, resolvedSystemPrompt);
    const budgetedRequest = enforcePromptBudget(resolvedType, resolvedSystemPrompt, snapshot, history);
    if (budgetedRequest.historyTrimmed > 0 || budgetedRequest.snapshotTrimmed || budgetedRequest.overBudget) {
      workerLog(env, "warn", "prompt-budget", "Prompt payload required budget adjustments.", {
        type: resolvedType,
        provider: selectedProvider,
        estimatedTokens: budgetedRequest.estimatedTokens,
        maxPromptTokens: budgetedRequest.budget.maxPromptTokens,
        historyTrimmed: budgetedRequest.historyTrimmed,
        snapshotTrimmed: budgetedRequest.snapshotTrimmed,
        overBudget: budgetedRequest.overBudget,
      });
    }
    const effectiveSnapshot = budgetedRequest.snapshot;
    const effectiveHistory = budgetedRequest.history;

    const auditLogId = generateAuditLogId();
    const auditUserId = requestActor?.actorId || clientDeviceId;
    try {
      const usageGuard = await checkAiUsageAbuseGuard(env, {
        userId: auditUserId,
        tier: subscriptionTier,
        projectedPromptTokens: budgetedRequest.estimatedTokens,
      });
      if (!testingBypass && !usageGuard.allowed) {
        workerLog(env, "warn", "ai-usage-abuse-guard", "Daily AI token safety cap reached.", {
          tier: subscriptionTier,
          usedTokens: usageGuard.usedTokens,
          projectedTokens: usageGuard.projectedTokens,
          limit: usageGuard.limit,
          requestCount: usageGuard.requestCount,
        });
        return new Response(
          JSON.stringify({
            error: "Daily AI usage safety limit reached. Please try again tomorrow.",
            retryAfter: 24 * 60 * 60,
          }),
          {
            status: 429,
            headers: buildHeaders(cors, {
              "Content-Type": "application/json",
              "Retry-After": String(24 * 60 * 60),
              "X-AI-Usage-Limit": String(usageGuard.limit),
              "X-AI-Usage-Used": String(usageGuard.usedTokens),
              ...tierHeaders,
            }),
          }
        );
      }
    } catch (error) {
      workerLog(env, "warn", "ai-usage-abuse-guard", "Failed to read AI usage aggregate; allowing request.", {
        error: redactForWorkerLogs(error),
      });
    }

    const providerTimeoutMs = getProviderTimeoutMs(env, resolvedType, responseFormat);
    const requestStartedAt = Date.now();

    // ─── Execute Provider Call ─────────────────────────────
    try {
      // Structured audits should not stream. The app parses them as strict JSON,
      // so a complete one-shot response is more reliable than partial SSE chunks.
      const shouldStream = stream !== false && responseFormat === "text";
      const providerShouldStream = shouldStream && resolvedType !== "chat";

      let result = await handler(apiKey, {
        snapshot: effectiveSnapshot,
        systemPrompt: resolvedSystemPrompt,
        history: effectiveHistory,
        model: resolvedModel,
        stream: providerShouldStream,
        responseFormat: responseFormat || "json",
        timeoutMs: providerTimeoutMs,
      });
      const committedRateResult = testingBypass
        ? rateResult
        : await commitRateLimitSet(rateResult, secondaryRateResults, env);

      // Commit per-model rate limit (Pro only — chat model)
      if (modelQuota && env.RATE_LIMITER) {
        const modelLimitName = `${subscriptionTier}-${sanitizeRateLimitKeyPart(quotaIdentity)}-chat-${modelQuota.modelId}`;
        const mId = env.RATE_LIMITER.idFromName(modelLimitName);
        const mStub = env.RATE_LIMITER.get(mId);
        await mStub.fetch(`http://internal/?periodKey=${encodeURIComponent(modelQuota.periodKey)}&commit=true`);
      }

      // Commit per-model audit quota (Pro only — audit model, monthly)
      if (auditModelQuota && env.RATE_LIMITER) {
        const auditModelLimitName = `${subscriptionTier}-${sanitizeRateLimitKeyPart(quotaIdentity)}-audit-${auditModelQuota.modelId}`;
        const amId = env.RATE_LIMITER.idFromName(auditModelLimitName);
        const amStub = env.RATE_LIMITER.get(amId);
        await amStub.fetch(`http://internal/?periodKey=${encodeURIComponent(auditModelQuota.periodKey)}&commit=true`);
      }

      // Streaming: pipe raw response through
      if (providerShouldStream && result instanceof Response) {
        await insertAuditLogRow(env.DB, {
          id: auditLogId,
          provider: selectedProvider,
          model: resolvedModel,
          userId: auditUserId,
          promptTokens: 0,
          completionTokens: 0,
          parseSucceeded: false,
          hitDegradedFallback: false,
          responsePreview: "",
          confidence: "medium",
          driftWarning: false,
          driftDetails: [],
        });
        ctx.waitUntil(captureStreamAuditLog(env.DB, auditLogId, selectedProvider, result.clone()));
        trackAiUsage(ctx, env, {
          userId: auditUserId,
          feature: resolvedType,
          provider: selectedProvider,
          model: resolvedModel,
          promptTokens: budgetedRequest.estimatedTokens,
          completionTokens: 0,
          success: true,
        });

        return new Response(result.body, {
          status: 200,
          headers: buildHeaders(cors, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "X-Audit-Log-ID": auditLogId,
            "X-RateLimit-Remaining": String(committedRateResult.remaining),
            "X-RateLimit-Limit": String(committedRateResult.limit),
            ...tierHeaders,
          }),
        });
      }

      let resultText = stripThoughtProcess(typeof result === "string" ? result : result?.text || "");
      let hitDegradedFallback = false;
      if (resolvedType === "chat" && !resultText.trim()) {
        workerLog(env, "warn", "chat-empty", "Provider returned an empty chat response. Retrying once before returning to the app.", {
          provider: selectedProvider,
          model: resolvedModel,
        });
        const retryResult = await handler(apiKey, {
          snapshot: effectiveSnapshot,
          systemPrompt: resolvedSystemPrompt,
          history: effectiveHistory,
          model: resolvedModel,
          stream: false,
          responseFormat: "text",
          timeoutMs: Math.min(providerTimeoutMs, 18_000),
        });
        result = retryResult;
        resultText = stripThoughtProcess(typeof retryResult === "string" ? retryResult : retryResult?.text || "");
      }
      if ((responseFormat || "json") !== "text") {
        const structuredInputIdentifier =
          effectiveContext?.archetypeId ||
          effectiveContext?.inputIdentifier ||
          effectiveContext?.scenarioId ||
          effectiveContext?.formData?.id ||
          auditLogId;
        const firstStructuredOutputEmpty = !resultText.trim();
        if (firstStructuredOutputEmpty) {
          workerLog(env, "warn", "structured-json-empty", "Structured audit provider response was empty. Retrying once before fallback.", {
            provider: selectedProvider,
            model: resolvedModel,
            inputIdentifier: structuredInputIdentifier,
          });
        }
        const coercedStructuredJson = coerceStructuredJsonResult(resultText);
        if (coercedStructuredJson) {
          resultText = coercedStructuredJson;
        } else {
          workerLog(env, "warn", "structured-json", "Provider returned invalid structured JSON after repair attempts. Retrying on worker.", {
            provider: selectedProvider,
            model: resolvedModel,
            rawLength: resultText.length,
          });
          const structuredRepairBudgetMs = Math.max(55_000, providerTimeoutMs + 5_000);
          const retryBudgetMs = Math.max(0, structuredRepairBudgetMs - (Date.now() - requestStartedAt));
          if (retryBudgetMs < 6_000) {
            workerLog(env, "warn", "structured-json", "Skipping critical retry because request budget is nearly exhausted. Emitting deterministic structured fallback.", {
              provider: selectedProvider,
              model: resolvedModel,
              retryBudgetMs,
            });
            resultText = buildStructuredAuditFallback(effectiveContext, effectiveSnapshot);
            hitDegradedFallback = true;
          } else {
          try {
            const retryResult = await handler(apiKey, {
              snapshot: effectiveSnapshot,
              systemPrompt: buildCriticalRetryPrompt({
                computedStrategy: effectiveContext?.computedStrategy || {},
                formData: effectiveContext?.formData || {},
              }),
              history: [],
              model: resolvedModel,
              stream: false,
              responseFormat: "json",
              timeoutMs: Math.min(retryBudgetMs, 10_000),
            });
            const retryText = stripThoughtProcess(typeof retryResult === "string" ? retryResult : retryResult?.text || "");
            if (firstStructuredOutputEmpty && !retryText.trim()) {
              workerLog(env, "warn", "structured-json-empty", "Structured audit provider response was empty twice. Emitting deterministic fallback.", {
                provider: selectedProvider,
                model: resolvedModel,
                inputIdentifier: structuredInputIdentifier,
              });
            }
            const coercedRetryJson = coerceStructuredJsonResult(retryText);
            if (coercedRetryJson) {
              resultText = coercedRetryJson;
            } else {
              workerLog(env, "warn", "structured-json", "Critical retry also returned invalid JSON. Emitting deterministic structured fallback.", {
                provider: selectedProvider,
                model: resolvedModel,
                rawLength: retryText.length,
              });
              resultText = buildStructuredAuditFallback(effectiveContext, effectiveSnapshot);
              hitDegradedFallback = true;
            }
          } catch (retryError) {
            workerLog(env, "warn", "structured-json", "Critical retry failed. Emitting deterministic structured fallback.", {
              provider: selectedProvider,
              model: resolvedModel,
              error: redactForWorkerLogs(retryError),
            });
            resultText = buildStructuredAuditFallback(effectiveContext, effectiveSnapshot);
            hitDegradedFallback = true;
          }
          }
        }
      }
      if ((responseFormat || "json") !== "text" && resolvedType !== "chat") {
        resultText = appendAuditSavingsSection(resultText, auditSavingsSection);
      }
      if (resolvedType === "chat") {
        resultText = replaceUnsafeChatOutput(env, selectedProvider, resolvedModel, resultText, effectiveContext);
        const blockedGateChatGuard = await enforceBlockedGateChatOutput({
          env,
          handler,
          apiKey,
          effectiveSnapshot,
          resolvedSystemPrompt,
          effectiveHistory,
          resolvedModel,
          providerTimeoutMs,
          selectedProvider,
          effectiveContext,
          result,
          resultText,
        });
        result = blockedGateChatGuard.result;
        resultText = blockedGateChatGuard.resultText;
        const subscriptionSavingsGuardrailResult = enforceSubscriptionSavingsAskAiOutput(resultText, auditSavingsSection, {
          latestUserMessage: effectiveSnapshot,
          actionPacket: effectiveContext?.nativeActionPacket || null,
        });
        resultText = subscriptionSavingsGuardrailResult.text;
        emitSubscriptionSavingsAskAiGuardrailTelemetry(
          ctx,
          env,
          request,
          auditSavingsSection,
          subscriptionSavingsGuardrailResult
        );
      }
      const usage = typeof result === "string" ? buildUsage() : buildUsage(result?.usage?.promptTokens, result?.usage?.completionTokens);
      trackAiUsage(ctx, env, {
        userId: auditUserId,
        feature: resolvedType,
        provider: selectedProvider,
        model: resolvedModel,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        success: true,
      });
      await insertAuditLogRow(env.DB, {
        id: auditLogId,
        provider: selectedProvider,
        model: resolvedModel,
        userId: auditUserId,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        parseSucceeded: false,
        hitDegradedFallback,
        responsePreview: resultText,
        confidence: hitDegradedFallback ? "low" : "medium",
        driftWarning: false,
        driftDetails: [],
      });

      if (shouldStream) {
        return buildTextStreamResponse({
          cors,
          tierHeaders,
          rateResult: committedRateResult,
          message: resultText,
          auditLogId,
          degraded: hitDegradedFallback,
        });
      }

      // Non-streaming: wrap text in JSON
      return new Response(JSON.stringify({ result: resultText }), {
        status: 200,
        headers: buildHeaders(cors, {
          "Content-Type": "application/json",
          "X-Audit-Log-ID": auditLogId,
          "X-Catalyst-Degraded": hitDegradedFallback ? "1" : "0",
          "X-RateLimit-Remaining": String(committedRateResult.remaining),
          "X-RateLimit-Limit": String(committedRateResult.limit),
          ...tierHeaders,
        }),
      });
    } catch (err) {
      workerLog(env, "error", "ai-proxy", "Provider call failed", {
        error: err,
        provider: selectedProvider,
        type: resolvedType,
      });
      if (resolvedType !== "chat" && (responseFormat || "json") !== "text") {
        const fallback = appendAuditSavingsSection(
          buildStructuredAuditFallback(effectiveContext, effectiveSnapshot),
          auditSavingsSection
        );
        await insertAuditLogRow(env.DB, {
          id: auditLogId,
          provider: selectedProvider,
          model: resolvedModel,
          userId: auditUserId,
          promptTokens: 0,
          completionTokens: 0,
          parseSucceeded: false,
          hitDegradedFallback: true,
          responsePreview: fallback,
          confidence: "low",
          driftWarning: false,
          driftDetails: [],
        });
        trackAiUsage(ctx, env, {
          userId: auditUserId,
          feature: resolvedType,
          provider: selectedProvider,
          model: resolvedModel,
          promptTokens: 0,
          completionTokens: 0,
          success: false,
        });
        return new Response(JSON.stringify({ result: fallback }), {
          status: 200,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-Audit-Log-ID": auditLogId,
            "X-Catalyst-Degraded": "1",
            ...tierHeaders,
          }),
        });
      }
      const message = err?.name === "AbortError"
        ? "Upstream provider timed out"
        : getSafeClientError(err, "Catalyst AI is temporarily unavailable. Please try again.");
      trackAiUsage(ctx, env, {
        userId: auditUserId,
        feature: resolvedType,
        provider: selectedProvider,
        model: resolvedModel,
        promptTokens: 0,
        completionTokens: 0,
        success: false,
      });
      return new Response(JSON.stringify({ error: message }), {
        status: 502,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }
  },
  async scheduled(_controller, env, ctx) {
    const retentionDays = resolveAuditLogRetentionDays(env);
    ctx.waitUntil(Promise.allSettled([
      purgeExpiredAuditLogs(env.DB, retentionDays),
      publishLatestPublicCatalog(env, { fetchWithTimeout, workerLog }),
    ]));
  },
};
