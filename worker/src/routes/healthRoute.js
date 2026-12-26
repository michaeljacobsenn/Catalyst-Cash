// GET /health — the Worker's liveness and catalog-control status (live parity, 764b0b00, /health 1.3).
//
// "ok" (200) only when every required secret is configured, the catalog-control binding is complete
// and states its adapter resolution truthfully, the live controller evaluation says the catalog is
// ready, and the serving proof holds; otherwise "degraded" (503). Each stage is evaluated only when
// the one before it passed, a failing check is reported as not ready (never thrown), and the
// response is never cached. The three readiness checks are injected so tests can drive each state.
import { getMissingRequiredWorkerSecrets } from "../lib/runtimeConfig.js";
import { loadCatalogControlLiveReadiness } from "./catalogControlLiveReadiness.js";
import { loadCatalogServingReadiness } from "./catalogRuntimeValidity.js";
import { loadCatalogPipelineStatus } from "./catalogVersions.js";

// Once the daily catalog has a version, health is about that catalog. A late run is reported but does
// not make the Worker unhealthy: the last good catalog is still served.
function dailyCatalogHealth({ env, cors, buildHeaders, DEFAULTS, requiredSecretsConfigured, pipeline }) {
  const ready = requiredSecretsConfigured && !pipeline.unavailable;
  return new Response(JSON.stringify({
    status: ready ? "ok" : "degraded",
    version: "1.4",
    providers: ["openai"],
    defaultProvider: "openai",
    defaultModel: DEFAULTS.openai,
    plaid: Boolean(env.PLAID_CLIENT_ID && env.PLAID_SECRET),
    requiredSecretsConfigured,
    catalogServingReady: !pipeline.unavailable,
    catalogRunOverdue: pipeline.overdue,
    catalogVersionId: pipeline.versionId,
    catalogLastRunAt: pipeline.lastRunAt,
  }), {
    status: ready ? 200 : 503,
    headers: buildHeaders(cors, { "Content-Type": "application/json", "Cache-Control": "no-store" }),
  });
}

export async function handleHealthRoute({
  env,
  cors,
  buildHeaders,
  DEFAULTS,
  getCatalogControlReadiness,
  getCatalogControlLiveReadiness = loadCatalogControlLiveReadiness,
  getCatalogServingReadiness = loadCatalogServingReadiness,
  getCatalogPipelineStatus = loadCatalogPipelineStatus,
}) {
  const healthNow = new Date();
  const requiredSecretsConfigured = getMissingRequiredWorkerSecrets(env).length === 0;
  const pipeline = await getCatalogPipelineStatus(env, { now: healthNow });
  if (pipeline) return dailyCatalogHealth({ env, cors, buildHeaders, DEFAULTS, requiredSecretsConfigured, pipeline });
  let catalogControlReadiness;
  try {
    // Live parity (764b0b00): "configured" means a complete binding that states
    // its adapter resolution truthfully; whether the catalog may be served is
    // decided by the live controller evaluation and the serving proof below.
    catalogControlReadiness = await getCatalogControlReadiness(env, { capture: true });
  } catch {
    catalogControlReadiness = { ready: false, errors: ["readiness_check_failed"] };
  }
  const catalogControlConfigured = catalogControlReadiness.ready === true;
  let catalogControlLiveReadiness = {
    catalogReady: false,
    livenessHealthy: false,
    reason: "configuration_unavailable",
  };
  if (catalogControlConfigured) {
    try {
      catalogControlLiveReadiness = await getCatalogControlLiveReadiness(env, {
        now: healthNow,
      });
    } catch {
      catalogControlLiveReadiness = {
        catalogReady: false,
        livenessHealthy: false,
        reason: "liveness_check_failed",
      };
    }
  }
  const catalogControlLiveReady = catalogControlConfigured
    && catalogControlLiveReadiness.catalogReady === true;
  const catalogControlLivenessHealthy = catalogControlConfigured
    && catalogControlLiveReadiness.livenessHealthy === true;
  let catalogServingReadiness = {
    catalogServingReady: false,
    reason: "catalog_control_not_ready",
  };
  if (catalogControlLiveReady) {
    try {
      catalogServingReadiness = await getCatalogServingReadiness(env, {
        now: healthNow,
      });
    } catch {
      catalogServingReadiness = {
        catalogServingReady: false,
        reason: "catalog_serving_check_failed",
      };
    }
  }
  const catalogServingReady = catalogControlLiveReady
    && catalogServingReadiness.catalogServingReady === true;
  const ready = requiredSecretsConfigured
    && catalogControlLiveReady
    && catalogServingReady;
  const catalogControlStatus = !catalogControlConfigured
    ? "unavailable"
    : !catalogControlLiveReady
      ? "awaiting_fresh_cycle"
      : !catalogServingReady
        ? "serving_blocked"
        : "ready";
  return new Response(
    JSON.stringify({
      status: ready ? "ok" : "degraded",
      version: "1.3",
      providers: ["openai"],
      defaultProvider: "openai",
      defaultModel: DEFAULTS.openai,
      plaid: Boolean(env.PLAID_CLIENT_ID && env.PLAID_SECRET),
      requiredSecretsConfigured,
      catalogControlConfigured,
      catalogControlLiveReady,
      catalogControlReady: catalogControlLiveReady,
      catalogControlLivenessHealthy,
      catalogServingReady,
      catalogControlStatus,
    }),
    {
      status: ready ? 200 : 503,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      }),
    },
  );
}
