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
import { monitorCatalogPipeline } from "./catalogVersions.js";
import { monitorScopedOccurrences } from "./catalogControlScopedOccurrence.js";
import { dispatchScopedOccurrenceNotices } from "./catalogControlScopedNotice.js";

const FULL_MAINTENANCE_CRON = "0 4 * * *";

async function runDailyCatalogScheduled(controller, env, pipeline, dependencies) {
  const log = dependencies.workerLog || workerLog;
  const failure = pipeline.ok ? null : pipeline.error || new Error("catalog_control_alert_delivery_pending");
  if (failure) log(env, "error", "catalog-control", "Catalog control dead-man failed.", { error: failure, alerts: pipeline.alerts });
  const maintenance = [];
  if (controller?.cron === FULL_MAINTENANCE_CRON) {
    const purge = dependencies.purgeExpiredAuditLogs || purgeExpiredAuditLogs;
    const retentionDays = (dependencies.resolveAuditLogRetentionDays || resolveAuditLogRetentionDays)(env);
    maintenance.push(await runBestEffortMaintenance(
      env, "Audit log retention purge", () => purge(env.DB, retentionDays), log,
    ));
  }
  // A run that could not read the database or deliver an alert must not be recorded as a success.
  if (failure) throw failure;
  return { pipeline, maintenance };
}

async function runBestEffortMaintenance(env, label, job, log) {
  try {
    return await job();
  } catch (error) {
    log(env, "warn", "maintenance", label + " failed.", { error });
    return null;
  }
}

export async function runCatalogControlScheduled(controller, env, dependencies = {}) {
  // The daily catalog replaces the older publisher and its watchdog. Until its first version exists
  // this returns null and nothing below changes.
  const pipeline = await (dependencies.monitorCatalogPipeline || monitorCatalogPipeline)(env);
  if (pipeline) return runDailyCatalogScheduled(controller, env, pipeline, dependencies);

  const monitor = dependencies.monitorCatalogControl || monitorCatalogControl;
  const purgeControlHistory = dependencies.purgeCatalogControlHistory || purgeCatalogControlHistory;
  const purgeAuditLogs = dependencies.purgeExpiredAuditLogs || purgeExpiredAuditLogs;
  const resolveRetentionDays = dependencies.resolveAuditLogRetentionDays || resolveAuditLogRetentionDays;
  const publishCatalog = dependencies.publishLatestPublicCatalog || publishLatestPublicCatalog;
  const fetchWithDeadline = dependencies.fetchWithTimeout || fetchWithTimeout;
  const log = dependencies.workerLog || workerLog;
  // A comma-separated list, because one UTC cron cannot be 09:30 America/New_York all year.
  // Declaring both 13:30Z and 14:30Z covers EDT and EST: in each season exactly one of them
  // lands on 09:30 local and the other is an hour late, where the monitor's civil-time guard
  // either defers it (before the deadline) or finds the work already done (after it).
  const scopedBindings = String(env?.CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING || "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  const monitorScoped = dependencies.monitorScopedOccurrences || monitorScopedOccurrences;
  const dispatchScopedNotices = dependencies.dispatchScopedOccurrenceNotices || dispatchScopedOccurrenceNotices;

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
  // Observe, then notify, in that order and on the same tick: a MISSING row written by the
  // monitor is dispatched in the same run that wrote it, so an unattended missed occurrence
  // reaches its channel at the 09:30 America/New_York deadline itself rather than waiting on
  // the 27 h liveness clock. With the two-cron binding below the detecting tick IS 09:30 local
  // in both seasons; with no binding set at all this job does not run and nothing here happens.
  // The deadline is still enforced by the monitor's civil-time check, not by the schedule, so
  // an extra or early tick cannot make an occurrence look missed before it is.
  // Notification failure does not fail the tick the observation succeeded in — the row is
  // durable and the next tick retries it — but it is reported, so it cannot pass unnoticed.
  const scopedOccurrenceJob = scopedBindings.includes(String(controller?.cron || ""))
    ? Promise.resolve()
      .then(() => monitorScoped(env, { now: scheduledAt }))
      .then(async (observation) => {
        if (!observation?.ok) return observation;
        const notices = await Promise.resolve()
          .then(() => dispatchScopedNotices(env, { now: scheduledAt }))
          .catch((error) => {
            log(env, "error", "catalog-control", "Scoped occurrence notice dispatch failed.", { error });
            return { ok: false, error: "scoped_notice_dispatch_threw" };
          });
        if (!notices?.ok) log(env, "warn", "catalog-control", "Scoped occurrence notices were not dispatched.", { error: notices?.error });
        else {
          // `ok` only means the sweep ran. The rows carry whether anyone was actually told,
          // and an owed notice that never escalates is the failure this whole path exists to
          // prevent, so the per-row outcomes are surfaced rather than summarised away.
          const stalled = [...(notices.dispatched || []), ...(notices.reconciled || [])]
            .filter((row) => !["sent", "ABSENT"].includes(row.status));
          // `notified === false` alone missed the anomaly states, which carry neither key:
          // undefined === false is false, so RESOLUTION_LOST and RESOLUTION_FAILED were dropped
          // silently — and those are the two that mean something went wrong rather than slow.
          const unresolved = (notices.resolutions || []).filter((row) =>
            row.notified === false || row.closed === false || ["RESOLUTION_LOST", "RESOLUTION_FAILED"].includes(row.state));
          if (stalled.length || unresolved.length || Number(notices.owed || 0) > 0) {
            log(env, "warn", "catalog-control", "Scoped occurrence notices are still owed.", {
              stalled: stalled.map((row) => `${row.occurrence}:${row.status}`),
              unresolved: unresolved.map((row) => `${row.occurrence}:${row.state}${row.needsAttention ? ":needs_attention" : ""}`),
              // The whole backlog, not just this batch: a starved row is precisely the one that
              // never appears in a batch, so a batch-only count would never mention it.
              owed: Number(notices.owed || 0),
              channel: notices.channel,
              preferenceSatisfied: notices.preference?.satisfied === true,
            });
          }
        }
        return { ...observation, notices };
      })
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
  const requiredBindings = String(env?.CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING || "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  if (!requiredBindings.includes(String(controller?.cron || ""))) return { ok: false, error: "scoped_occurrence_tick_binding_not_configured" };
  const monitor = dependencies.monitorScopedOccurrences || monitorScopedOccurrences;
  const now = dependencies.now || (Number.isFinite(controller?.scheduledTime) ? new Date(controller.scheduledTime) : new Date());
  return monitor(env, { now });
}

export const catalogControlScheduledInternals = Object.freeze({
  FULL_MAINTENANCE_CRON,
});
