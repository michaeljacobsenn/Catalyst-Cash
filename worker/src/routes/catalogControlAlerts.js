import {
  CATALOG_CONTROL_RUN_SELECT_COLUMNS,
  evaluateControlStatus,
} from "./catalogControlReadiness.js";
import {
  PRODUCER,
  RUN_RETENTION_DAYS,
  SENT_ALERT_RETENTION_DAYS,
  expectedCatalogControlBindingFromEnv,
  isValidDiscordWebhookUrl,
  parseBoundedHours,
  parseBoundedInteger,
} from "./catalogControlSchema.js";

const DEFAULT_WEBHOOK_TIMEOUT_MS = 10_000;

export async function loadMonitorStatus(db) {
  if (!db) {
    return {
      latest: null,
      latestLivenessAccepted: null,
      latestFullCurrent: null,
      monitor: null,
      pendingAlertCount: 0,
    };
  }
  const [latest, latestLivenessAccepted, latestFullCurrent, monitor, pendingAlerts] = await Promise.all([
    db.prepare(
      "SELECT " + CATALOG_CONTROL_RUN_SELECT_COLUMNS + " FROM catalog_control_runs " +
      "ORDER BY completed_at DESC, received_at DESC LIMIT 1"
    ).bind().first(),
    db.prepare(
      "SELECT " + CATALOG_CONTROL_RUN_SELECT_COLUMNS + " FROM catalog_control_runs " +
      "WHERE status IN ('completed', 'degraded') " +
      "ORDER BY completed_at DESC, received_at DESC LIMIT 1"
    ).bind().first(),
    db.prepare(
      "SELECT " + CATALOG_CONTROL_RUN_SELECT_COLUMNS + " FROM catalog_control_runs " +
      "WHERE status = 'completed' " +
      "ORDER BY completed_at DESC, received_at DESC LIMIT 1"
    ).bind().first(),
    db.prepare(
      "SELECT last_healthy_at, last_alert_fingerprint, last_alerted_at " +
      "FROM catalog_control_monitor WHERE monitor_id = ?"
    ).bind(PRODUCER).first(),
    db.prepare(
      "SELECT COUNT(*) AS pending_count FROM catalog_control_alert_outbox WHERE status IN ('pending', 'sending')"
    ).bind().first(),
  ]);
  return {
    latest: latest || null,
    latestLivenessAccepted: latestLivenessAccepted || null,
    latestFullCurrent: latestFullCurrent || null,
    monitor: monitor || null,
    pendingAlertCount: Number(pendingAlerts?.pending_count || 0),
  };
}

async function countPendingAlerts(db) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS pending_count FROM catalog_control_alert_outbox " +
    "WHERE status IN ('pending', 'sending')"
  ).bind().first();
  return Number(row?.pending_count || 0);
}

export async function postDiscordAlert(env, message, fetchImpl = fetch, timeoutMs = DEFAULT_WEBHOOK_TIMEOUT_MS) {
  const webhook = String(env?.DISCORD_CATALOG_CONTROL_WEBHOOK_URL || "").trim();
  if (!webhook) return { ok: false, error: "catalog_control_webhook_not_configured" };
  if (!isValidDiscordWebhookUrl(webhook)) {
    return { ok: false, error: "catalog_control_webhook_invalid" };
  }

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), timeoutMs);
  try {
    const deliveryUrl = new URL(webhook);
    deliveryUrl.searchParams.set("wait", "true");
    const response = await fetchImpl(deliveryUrl.href, {
      method: "POST",
      redirect: "error",
      signal: abortController.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: String(message).slice(0, 1900),
        allowed_mentions: { parse: [] },
      }),
    });
    if (!response.ok) {
      return { ok: false, error: "catalog_control_webhook_failed_" + response.status };
    }
    return { ok: true };
  } catch (error) {
    if (abortController.signal.aborted) {
      return { ok: false, error: "catalog_control_webhook_timeout" };
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function loadAlertOutboxRow(db, fingerprint) {
  // last_error is selected because a caller needs to tell a webhook that is merely down from
  // one that is misconfigured: the retry ladder treats both as retryable, and only the error
  // code distinguishes "try again" from "this will never succeed".
  return db.prepare(
    "SELECT fingerprint, status, attempt_count, next_attempt_at, sent_at, last_error " +
    "FROM catalog_control_alert_outbox WHERE fingerprint = ?"
  ).bind(fingerprint).first();
}

export async function enqueueAlert(db, fingerprint, alertKind, message, now) {
  await db.prepare(
    "INSERT INTO catalog_control_alert_outbox (" +
      "fingerprint, alert_kind, message, status, attempt_count, next_attempt_at" +
    ") VALUES (?, ?, ?, 'pending', 0, ?) " +
    "ON CONFLICT(fingerprint) DO UPDATE SET " +
      "alert_kind = excluded.alert_kind, message = excluded.message, " +
      "status = CASE WHEN catalog_control_alert_outbox.status = 'sent' THEN 'pending' " +
        "ELSE catalog_control_alert_outbox.status END, " +
      "attempt_count = CASE WHEN catalog_control_alert_outbox.status = 'sent' THEN 0 " +
        "ELSE catalog_control_alert_outbox.attempt_count END, " +
      "next_attempt_at = CASE WHEN catalog_control_alert_outbox.status = 'sent' THEN excluded.next_attempt_at " +
        "ELSE catalog_control_alert_outbox.next_attempt_at END, " +
      "last_error = CASE WHEN catalog_control_alert_outbox.status = 'sent' THEN NULL " +
        "ELSE catalog_control_alert_outbox.last_error END, " +
      "sent_at = CASE WHEN catalog_control_alert_outbox.status = 'sent' THEN NULL " +
        "ELSE catalog_control_alert_outbox.sent_at END, " +
      "lease_until = CASE WHEN catalog_control_alert_outbox.status = 'sent' THEN NULL " +
        "ELSE catalog_control_alert_outbox.lease_until END, " +
      "updated_at = CURRENT_TIMESTAMP"
  ).bind(fingerprint, alertKind, String(message).slice(0, 1900), now.toISOString()).run();
}

function alertBackoffMinutes(attemptCount) {
  return Math.min(360, 5 * (2 ** Math.min(6, Math.max(0, attemptCount))));
}

async function requeueExpiredAlertLeases(db, now) {
  await db.prepare(
    "UPDATE catalog_control_alert_outbox SET " +
    "status = 'pending', lease_until = NULL, next_attempt_at = ?, updated_at = CURRENT_TIMESTAMP " +
    "WHERE status = 'sending' AND lease_until <= ?"
  ).bind(now.toISOString(), now.toISOString()).run();
}

async function claimAlert(db, fingerprint, now) {
  const leaseUntil = new Date(now.getTime() + 2 * 60 * 1000);
  const result = await db.prepare(
    "UPDATE catalog_control_alert_outbox SET " +
    "status = 'sending', lease_until = ?, updated_at = CURRENT_TIMESTAMP " +
    "WHERE fingerprint = ? AND status = 'pending' AND next_attempt_at <= ?"
  ).bind(leaseUntil.toISOString(), fingerprint, now.toISOString()).run();
  return Number(result?.meta?.changes || 0) === 1;
}

async function loadPendingAlerts(db, now, fingerprint) {
  const common =
    "SELECT fingerprint, alert_kind, message, attempt_count " +
    "FROM catalog_control_alert_outbox " +
    "WHERE status = 'pending' AND next_attempt_at <= ?";
  const statement = fingerprint
    ? db.prepare(common + " AND fingerprint = ? ORDER BY created_at ASC LIMIT 10").bind(now.toISOString(), fingerprint)
    : db.prepare(common + " ORDER BY created_at ASC LIMIT 10").bind(now.toISOString());
  const result = await statement.all();
  return result?.results || [];
}

async function markAlertSent(db, fingerprint, now) {
  await db.prepare(
    "UPDATE catalog_control_alert_outbox SET " +
    "status = 'sent', sent_at = ?, lease_until = NULL, last_error = NULL, updated_at = CURRENT_TIMESTAMP " +
    "WHERE fingerprint = ? AND status = 'sending'"
  ).bind(now.toISOString(), fingerprint).run();
}

async function markAlertRetry(db, fingerprint, attemptCount, errorCode, now) {
  const nextAttemptAt = new Date(now.getTime() + alertBackoffMinutes(attemptCount) * 60 * 1000);
  await db.prepare(
    "UPDATE catalog_control_alert_outbox SET " +
    "status = 'pending', attempt_count = ?, next_attempt_at = ?, lease_until = NULL, " +
    "last_error = ?, updated_at = CURRENT_TIMESTAMP " +
    "WHERE fingerprint = ? AND status = 'sending'"
  ).bind(attemptCount, nextAttemptAt.toISOString(), errorCode, fingerprint).run();
}

export async function flushCatalogControlAlerts(env, options = {}) {
  const db = env?.DB;
  if (!db) return { ok: false, error: "catalog_control_db_unavailable", sent: 0, pending: 0 };
  const now = options.now || new Date();
  await requeueExpiredAlertLeases(db, now);
  const alerts = await loadPendingAlerts(db, now, options.fingerprint);
  let sent = 0;

  for (const alert of alerts) {
    if (!await claimAlert(db, alert.fingerprint, now)) continue;
    const nextAttemptCount = Number(alert.attempt_count || 0) + 1;
    let result;
    try {
      result = await postDiscordAlert(
        env,
        alert.message,
        options.fetchImpl,
        parseBoundedInteger(
          options.webhookTimeoutMs ?? env.CATALOG_CONTROL_WEBHOOK_TIMEOUT_MS,
          DEFAULT_WEBHOOK_TIMEOUT_MS,
          1,
          30_000
        )
      );
    } catch {
      result = { ok: false, error: "catalog_control_webhook_exception" };
    }

    if (result.ok) {
      await markAlertSent(db, alert.fingerprint, now);
      await persistAlertMarker(db, alert.fingerprint, now).catch(() => {});
      sent += 1;
    } else {
      await markAlertRetry(db, alert.fingerprint, nextAttemptCount, result.error, now);
    }
  }

  const pending = await countPendingAlerts(db);
  return { ok: true, sent, pending, attempted: alerts.length };
}

async function shouldSuppressAlert(db, fingerprint, now, repeatHours) {
  const row = await loadAlertOutboxRow(db, fingerprint);
  if (!row) return false;
  if (row.status !== "sent") return false;
  const previous = Date.parse(row.sent_at || "");
  return Number.isFinite(previous) && now.getTime() - previous < repeatHours * 60 * 60 * 1000;
}

async function persistAlertMarker(db, fingerprint, now) {
  await db.prepare(
    "INSERT INTO catalog_control_monitor (monitor_id, last_alert_fingerprint, last_alerted_at, updated_at) " +
    "VALUES (?, ?, ?, CURRENT_TIMESTAMP) " +
    "ON CONFLICT(monitor_id) DO UPDATE SET " +
    "last_alert_fingerprint = excluded.last_alert_fingerprint, " +
    "last_alerted_at = excluded.last_alerted_at, updated_at = CURRENT_TIMESTAMP"
  ).bind(PRODUCER, fingerprint, now.toISOString()).run();
}

async function emitDedupeAlert(env, fingerprint, message, options = {}) {
  const db = env?.DB;
  if (!db) return { ok: false, error: "catalog_control_db_unavailable" };
  const now = options.now || new Date();
  const repeatHours = parseBoundedHours(env.CATALOG_CONTROL_ALERT_REPEAT_HOURS, 24);
  if (await shouldSuppressAlert(db, fingerprint, now, repeatHours)) {
    return { ok: true, suppressed: true, alertDelivery: { ok: true, sent: 0, pending: 0, attempted: 0 } };
  }
  await enqueueAlert(db, fingerprint, options.alertKind || "catalog-control", message, now);
  const delivery = await flushCatalogControlAlerts(env, { ...options, now, fingerprint });
  const current = await loadAlertOutboxRow(db, fingerprint);
  return {
    ok: true,
    queued: Boolean(current && current.status !== "sent"),
    alertDelivery: delivery,
  };
}

export async function alertFailedHeartbeat(env, heartbeat, options = {}) {
  const degraded = heartbeat.status === "degraded";
  const reasonCodes = heartbeat.currentness?.reasons?.length
    ? heartbeat.currentness.reasons.join(".")
    : "degraded";
  const fingerprint = degraded
    ? "catalog-action-required:" + reasonCodes
    : "run:" + heartbeat.attemptId + ":" + heartbeat.status;
  const counts = heartbeat.counts;
  const message = degraded
    ? (
      "CATALOG CONTROL ACTION REQUIRED: source watcher completed its full run, but the catalog is not current. " +
      "Attempt=" + heartbeat.attemptId + ", pending=" + counts.pendingEvents +
      ", broken=" + counts.brokenSource +
      ", unresolvedSources=" + Number(heartbeat.currentness?.unresolvedSourceCount || 0) + "."
    )
    : (
      "CATALOG CONTROL ALERT: source watcher reported FAILED for " + heartbeat.attemptId + ". " +
      "Pending=" + counts.pendingEvents +
      ", broken=" + counts.brokenSource +
      ", corrupt=" + counts.stateCorrupt +
      ", unowned=" + (counts.unownedSurfaces + counts.unownedComponents) + "."
    );
  return emitDedupeAlert(env, fingerprint, message, options);
}

export async function purgeCatalogControlHistory(env, options = {}) {
  const db = env?.DB;
  if (!db) return { ok: false, error: "catalog_control_db_unavailable" };
  const now = options.now || new Date();
  const runCutoff = new Date(now.getTime() - RUN_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const alertCutoff = new Date(now.getTime() - SENT_ALERT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const [runs, alerts] = await Promise.all([
    db.prepare(
      "DELETE FROM catalog_control_runs WHERE datetime(received_at) < datetime(?)"
    ).bind(runCutoff).run(),
    db.prepare(
      "DELETE FROM catalog_control_alert_outbox WHERE status = 'sent' AND datetime(sent_at) < datetime(?)"
    ).bind(alertCutoff).run(),
  ]);
  return {
    ok: true,
    deletedRuns: Number(runs?.meta?.changes || 0),
    deletedAlerts: Number(alerts?.meta?.changes || 0),
  };
}

export async function monitorCatalogControl(env, options = {}) {
  const db = env?.DB;
  if (!db) return { ok: false, error: "catalog_control_db_unavailable" };
  const now = options.now || new Date();
  const retryDelivery = await flushCatalogControlAlerts(env, { ...options, now });
  const staleHours = parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27);
  const status = await loadMonitorStatus(db);
  const evaluation = evaluateControlStatus(
    status,
    now,
    staleHours,
    expectedCatalogControlBindingFromEnv(env)
  );

  if (evaluation.livenessHealthy && evaluation.catalogReady) {
    await db.prepare(
      "INSERT INTO catalog_control_monitor (monitor_id, last_healthy_at, last_alert_fingerprint, last_alerted_at, updated_at) " +
      "VALUES (?, ?, NULL, NULL, CURRENT_TIMESTAMP) " +
      "ON CONFLICT(monitor_id) DO UPDATE SET " +
      "last_healthy_at = excluded.last_healthy_at, last_alert_fingerprint = NULL, " +
      "last_alerted_at = NULL, updated_at = CURRENT_TIMESTAMP"
    ).bind(PRODUCER, evaluation.latestLivenessAccepted.completedAt).run();
    return {
      ok: true,
      healthy: retryDelivery.pending === 0,
      livenessHealthy: true,
      catalogReady: true,
      reason: retryDelivery.pending > 0 ? "alert_delivery_pending" : null,
      latest: evaluation.latest,
      latestLivenessAccepted: evaluation.latestLivenessAccepted,
      latestFullCurrent: evaluation.latestFullCurrent,
      pendingAlertCount: retryDelivery.pending,
      retryDelivery,
    };
  }

  if (evaluation.livenessHealthy) {
    const currentness = evaluation.latestLivenessAccepted?.currentness;
    const reasonCodes = currentness?.reasons?.length
      ? currentness.reasons.join(".")
      : evaluation.reason;
    const fingerprint = "catalog-action-required:" + reasonCodes;
    const message =
      "CATALOG CONTROL ACTION REQUIRED: watcher liveness is healthy, but the catalog is not current. " +
      "Reason=" + evaluation.reason +
      ", unresolvedSources=" + Number(currentness?.unresolvedSourceCount || 0) +
      ", unresolvedSurfaces=" + Number(currentness?.unresolvedSurfaceCount || 0) +
      ", migrationRequired=" + Number(currentness?.migrationRequiredCount || 0) +
      ", overdue=" + Number(currentness?.overdueCount || 0) + ".";
    const result = await emitDedupeAlert(
      env,
      fingerprint,
      message,
      { ...options, now, alertKind: "catalog-action-required" }
    );
    const pendingAlertCount = Math.max(
      Number(retryDelivery.pending || 0),
      Number(result.alertDelivery?.pending || 0)
    );
    return {
      ...result,
      healthy: false,
      livenessHealthy: true,
      catalogReady: false,
      reason: evaluation.reason,
      latest: evaluation.latest,
      latestLivenessAccepted: evaluation.latestLivenessAccepted,
      latestFullCurrent: evaluation.latestFullCurrent,
      pendingAlertCount,
      retryDelivery,
    };
  }

  const latestRunIssue = evaluation.reason?.startsWith("latest_attempt_")
    ? evaluation.latest
    : null;
  const reason = evaluation.reason || "unknown";
  const attempt = latestRunIssue?.attemptId ||
    evaluation.latestLivenessAccepted?.attemptId ||
    evaluation.latestFullCurrent?.attemptId ||
    "none";
  const fingerprint = latestRunIssue
    ? "run:" + latestRunIssue.attemptId + ":" + latestRunIssue.status
    : "deadman:" + reason + ":" + attempt;
  const message = latestRunIssue
    ? (
      "CATALOG CONTROL ALERT: latest source-watcher attempt " + latestRunIssue.attemptId +
      " is " + latestRunIssue.status.toUpperCase() + ". A prior live run does not clear this incident."
    )
    : (
      "CATALOG CONTROL DEAD-MAN: no accepted full watcher execution inside " +
      staleHours + "h (last=" + (evaluation.ageHours == null ? "never" : evaluation.ageHours + "h") +
      ", attempt=" + attempt + "). The Mac, LaunchAgent, watcher, or heartbeat delivery may have failed."
    );
  const result = await emitDedupeAlert(
    env,
    fingerprint,
    message,
    {
      ...options,
      now,
      alertKind: latestRunIssue
        ? (latestRunIssue.status === "failed" ? "run-failure" : "run-degraded")
        : "dead-man",
    }
  );
  const pendingAlertCount = Math.max(
    Number(retryDelivery.pending || 0),
    Number(result.alertDelivery?.pending || 0)
  );
  return {
    ...result,
    healthy: false,
    livenessHealthy: false,
    catalogReady: false,
    reason,
    latest: evaluation.latest,
    latestLivenessAccepted: evaluation.latestLivenessAccepted,
    latestFullCurrent: evaluation.latestFullCurrent,
    pendingAlertCount,
    retryDelivery,
  };
}
