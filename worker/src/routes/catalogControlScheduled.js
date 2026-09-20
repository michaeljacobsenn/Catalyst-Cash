import {
  purgeExpiredAuditLogs,
  resolveAuditLogRetentionDays,
} from "../lib/auditLogStore.js";
import { fetchWithTimeout } from "../lib/http.js";
import { workerLog } from "../lib/observability.js";
import { publishLatestPublicCatalog } from "./catalogRoutes.js";
import {
  monitorCatalogControl,
  purgeCatalogControlHistory,
} from "./catalogControlRoutes.js";
import { monitorScopedOccurrences } from "./catalogControlScopedOccurrence.js";

const FULL_MAINTENANCE_CRON = "0 4 * * *";

async function runBestEffortMaintenance(env, label, job, log) {
  try {
    return await job();
  } catch (error) {
    log(env, "warn", "maintenance", label + " failed.", { error });
    return null;
  }
}

export async function runCatalogControlScheduled(controller, env, dependencies = {}) {
  const monitor = dependencies.monitorCatalogControl || monitorCatalogControl;
  const purgeControlHistory = dependencies.purgeCatalogControlHistory || purgeCatalogControlHistory;
  const purgeAuditLogs = dependencies.purgeExpiredAuditLogs || purgeExpiredAuditLogs;
  const resolveRetentionDays = dependencies.resolveAuditLogRetentionDays || resolveAuditLogRetentionDays;
  const publishCatalog = dependencies.publishLatestPublicCatalog || publishLatestPublicCatalog;
  const fetchWithDeadline = dependencies.fetchWithTimeout || fetchWithTimeout;
  const log = dependencies.workerLog || workerLog;
  const scopedBinding = String(env?.CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING || "").trim();
  const monitorScoped = dependencies.monitorScopedOccurrences || monitorScopedOccurrences;

  const monitorJob = Promise.resolve()
    .then(() => monitor(env))
    .then((result) => {
      if (!result?.ok) {
        throw new Error("catalog_control_monitor_failed:" + (result?.error || "unknown"));
      }
      const pendingDeliveries = Number(result.pendingAlertCount || 0);
      if (pendingDeliveries > 0) {
        throw new Error("catalog_control_alert_delivery_pending:" + pendingDeliveries);
      }
      return result;
    })
    .catch((error) => {
      log(env, "error", "catalog-control", "Catalog control dead-man failed.", { error });
      throw error;
    });

  const maintenanceJobs = [];
  let catalogPublicationJob = Promise.resolve(null);
  if (controller?.cron === FULL_MAINTENANCE_CRON) {
    const retentionDays = resolveRetentionDays(env);
    maintenanceJobs.push(
      runBestEffortMaintenance(
        env,
        "Audit log retention purge",
        () => purgeAuditLogs(env.DB, retentionDays),
        log
      ),
      runBestEffortMaintenance(
        env,
        "Catalog-control history purge",
        () => purgeControlHistory(env),
        log
      )
    );
    catalogPublicationJob = Promise.resolve()
      .then(() => publishCatalog(env, { fetchWithTimeout: fetchWithDeadline, workerLog: log }))
      .catch((error) => {
        log(env, "error", "catalog", "Scheduled public catalog publication failed.", { error });
        throw error;
      });
  }

  const scheduledAt = Number.isFinite(controller?.scheduledTime) ? new Date(controller.scheduledTime) : new Date();
  const scopedOccurrenceJob = scopedBinding && controller?.cron === scopedBinding
    ? Promise.resolve().then(() => monitorScoped(env, { now: scheduledAt }))
    : Promise.resolve(null);
  const [monitorResult, publicationResult, maintenanceResult, scopedOccurrenceResult] = await Promise.allSettled([
    monitorJob,
    catalogPublicationJob,
    Promise.all(maintenanceJobs),
    scopedOccurrenceJob,
  ]);
  if (monitorResult.status === "rejected") throw monitorResult.reason;
  if (publicationResult.status === "rejected") throw publicationResult.reason;
  if (scopedOccurrenceResult.status === "rejected" || scopedOccurrenceResult.value?.ok === false) throw scopedOccurrenceResult.reason || new Error("scoped_occurrence_monitor_failed:" + scopedOccurrenceResult.value?.error);

  return {
    monitor: monitorResult.value,
    publication: publicationResult.value,
    maintenance: maintenanceResult.status === "fulfilled" ? maintenanceResult.value : [],
    scopedOccurrence: scopedOccurrenceResult.status === "fulfilled" ? scopedOccurrenceResult.value : null,
  };
}

export async function runCatalogControlScopedOccurrenceScheduled(controller, env, dependencies = {}) {
  const requiredBinding = String(env?.CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING || "").trim();
  if (!requiredBinding || controller?.cron !== requiredBinding) return { ok: false, error: "scoped_occurrence_tick_binding_not_configured" };
  const monitor = dependencies.monitorScopedOccurrences || monitorScopedOccurrences;
  const now = dependencies.now || (Number.isFinite(controller?.scheduledTime) ? new Date(controller.scheduledTime) : new Date());
  return monitor(env, { now });
}

export const catalogControlScheduledInternals = Object.freeze({
  FULL_MAINTENANCE_CRON,
});
