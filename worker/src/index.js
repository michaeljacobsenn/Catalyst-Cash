// ═══════════════════════════════════════════════════════════════
// Catalyst Cash — Cloudflare Worker AI Proxy
// Multi-provider worker with an OpenAI-first production model lineup.
// API keys stored as Cloudflare secrets — never exposed to clients.
// ═══════════════════════════════════════════════════════════════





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


import { buildHeaders, corsHeaders, fetchWithTimeout } from "./lib/http.js";




import {
  DEFAULTS,
} from "./lib/providerClients.js";
import {
  resolveVerifiedRevenueCatAppUserId,
} from "./lib/revenueCat.js";
import { loadPlaidRoiSummary } from "./lib/plaidRoi.js";
import {
  loadAiUsageRoiSummary,
} from "./lib/usageRoi.js";
import { redactForWorkerLogs, workerLog } from "./lib/observability.js";
import { validateRequiredWorkerSecrets } from "./lib/runtimeConfig.js";




import { updateAuditLogRow } from "./lib/auditLogStore.js";
import { handleHouseholdRoute } from "./routes/householdRoutes.js";
import { handleMarketRoute } from "./routes/marketRoutes.js";
import { handleBrandAssetRoute } from "./routes/brandAssetRoutes.js";
import { handleSystemRoute } from "./routes/systemRoutes.js";
import { handleTelemetryRoute, loadTelemetrySummary } from "./routes/telemetryRoutes.js";
import { handleTrialRoute } from "./routes/trialRoutes.js";
import { handleReferralRoute } from "./routes/referralRoutes.js";
import { handleDiscordRoute } from "./routes/discordRoutes.js";
import { handleRevenueCatWebhookRoute } from "./routes/revenueCatWebhookRoutes.js";
import {
  getCatalogControlReadiness,
  handleCatalogControlRoute,
} from "./routes/catalogControlRoutes.js";
import { runCatalogControlScheduled } from "./routes/catalogControlScheduled.js";
import { handleCatalogRoute } from "./routes/catalogRoutes.js";
import { handleCatalogVersionRoute } from "./routes/catalogVersions.js";
import { handlePlaidRoute } from "./routes/plaidRoutes.js";
import { handleAuditRoute } from "./routes/aiRoutes.js";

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
export { getIsoWeekKey, getQuotaWindow, getUtilityQuotaWindow, isRevenueCatEntitlementActive } from "./lib/quota.js";
export { mergePlaidTransactions } from "./lib/plaidSync.js";
export { resolveEffectiveTier } from "./lib/revenueCat.js";
export { RateLimiter, peekRateLimit, commitRateLimit } from "./lib/aiQuota.js";

const MARKET_TIMEOUT_MS = 10_000;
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

// ─── Main Handler ────────────────────────────────────────────
export default {
  async fetch(request, env, ctx) {
    validateRequiredWorkerSecrets(env, workerLog);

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
      ctx,
      workerLog,
    });
    if (revenueCatWebhookResponse) return revenueCatWebhookResponse;

    const catalogControlResponse = await handleCatalogControlRoute({
      request,
      url,
      env,
      workerLog,
    });
    if (catalogControlResponse) return catalogControlResponse;

    const systemResponse = await handleSystemRoute({
      request,
      url,
      env,
      cors,
      buildHeaders,
      DEFAULTS,
      getWorkerGatingMode,
      getCatalogControlReadiness,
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

    const trialResponse = await handleTrialRoute({
      request,
      url,
      env,
      cors,
      buildHeaders,
      fetchWithTimeout,
      resolveActor: resolveAuthenticatedActor,
    });
    if (trialResponse) return trialResponse;

    // ─── Referral Endpoints ──────────────────────────────────────
    if (url.pathname.startsWith("/referral/")) {
      return handleReferralRoute(request, env, url.pathname, cors);
    }

    const plaidResponse = await handlePlaidRoute({
      request,
      url,
      env,
      ctx,
      cors,
      buildHeaders,
      fetchWithTimeout,
      resolveAuthenticatedActor,
      workerLog,
      getPlaidCostTierId,
      getPlaidCooldownMs,
      isPlaidCostTierEnforced,
    });
    if (plaidResponse) return plaidResponse;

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
      env,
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

    const catalogVersionResponse = await handleCatalogVersionRoute({ request, url, env, cors, buildHeaders, workerLog });
    if (catalogVersionResponse) return catalogVersionResponse;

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

    const auditResponse = await handleAuditRoute({
      request,
      url,
      env,
      ctx,
      cors,
    });
    if (auditResponse) return auditResponse;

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
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runCatalogControlScheduled(controller, env));
  },
};
