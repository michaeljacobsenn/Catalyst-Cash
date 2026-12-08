import { loadMonitorStatus } from "./catalogControlAlerts.js";
import { evaluateControlStatus } from "./catalogControlReadiness.js";
import { C341_PUBLIC_HOLD, c341PublicCatalogHeld } from "./catalogControlK1PilotPurpose.js";
import {
  expectedCatalogControlBindingFromEnv,
  parseBoundedHours,
} from "./catalogControlSchema.js";

const CATALOG_CONTROL_LIVE_HEALTH_CACHE = new WeakMap();
const CATALOG_CONTROL_LIVE_HEALTHY_TTL_MS = 30_000;
const CATALOG_CONTROL_LIVE_BLOCKED_TTL_MS = 2_000;

export async function loadCatalogControlLiveReadiness(env = {}, options = {}) {
  if (c341PublicCatalogHeld()) {
    return { catalogReady: false, livenessHealthy: false, reason: C341_PUBLIC_HOLD };
  }
  const now = options.now instanceof Date ? options.now : new Date();
  const nowMs = now.getTime();
  const staleHours = parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27);
  const expectedBinding = expectedCatalogControlBindingFromEnv(env);
  const cacheFingerprint = JSON.stringify({ staleHours, expectedBinding });
  const database = env.DB;
  const canCache = Boolean(
    database && (typeof database === "object" || typeof database === "function")
  );
  const cached = canCache ? CATALOG_CONTROL_LIVE_HEALTH_CACHE.get(database) : null;
  if (!options.bypassCache
    && cached
    && cached.fingerprint === cacheFingerprint
    && nowMs < cached.expiresAt) {
    return { ...cached.value };
  }

  const status = await loadMonitorStatus(database);
  const evaluation = evaluateControlStatus(status, now, staleHours, expectedBinding);
  const value = {
    catalogReady: evaluation.catalogReady === true,
    livenessHealthy: evaluation.livenessHealthy === true,
    reason: typeof evaluation.reason === "string" ? evaluation.reason : null,
  };
  if (canCache) {
    CATALOG_CONTROL_LIVE_HEALTH_CACHE.set(database, {
      fingerprint: cacheFingerprint,
      expiresAt: nowMs + (value.catalogReady
        ? CATALOG_CONTROL_LIVE_HEALTHY_TTL_MS
        : CATALOG_CONTROL_LIVE_BLOCKED_TTL_MS),
      value: { ...value },
    });
  }
  return value;
}
