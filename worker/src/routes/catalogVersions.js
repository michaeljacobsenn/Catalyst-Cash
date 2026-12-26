// The daily catalog: publish, roll back, serve, and notice when the job stops.
//
// The Mac job submits catalog content. This module decides whether it may go live, signs it, and
// keeps every version. The newest version is always the live one; a rollback re-signs an older
// version's content under a new date, because the app refuses anything dated before what it last
// accepted.

import { catalogPublisherAuthError } from "../lib/catalogPublisherAuth.js";
import { catalogSourceCanonicalHash } from "../lib/catalogSourceIntegrity.js";
import { registeredOfficialHosts } from "../lib/catalogTrustedHosts.js";
import { dailyLimitErrors, evaluateCatalogUpdate, isOwnPublish, isPublishId, liveLineage } from "../../../shared/catalogUpdateRules.js";
import { signDailyCatalogEnvelope } from "./catalogPublicSigning.js";
import { postDiscordAlert } from "./catalogControlAlerts.js";

const PUBLISH_PATH = "/api/catalog/versions";
const STATUS_PATH = "/api/catalog/status";
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const HOUR_MS = 60 * 60 * 1000;
const OVERDUE_AFTER_HOURS = 48;
const ALERT_REPEAT_MS = 24 * HOUR_MS;
const ENVELOPE_FIELDS = ["schemaVersion", "version", "catalogVersion", "generatedAt", "reviewedAt", "signature"];
const FORBIDDEN_CONTENT = [...ENVELOPE_FIELDS, "publicKey", "payload", "RECORD_CURRENTNESS", "REWARDS_EVIDENCE", "serverCatalog"];
const VERSION_COLUMNS = "version_id, catalog_version, kind, restored_from, publish_id, content_hash, changed_facts, added_rows, published_at";

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function catalogContent(envelope) {
  return Object.fromEntries(Object.entries(envelope).filter(([key]) => !ENVELOPE_FIELDS.includes(key)));
}

async function loadHead(db, columns = `${VERSION_COLUMNS}, payload_json`) {
  return db.prepare(`SELECT ${columns} FROM catalog_versions ORDER BY version_id DESC LIMIT 1`)
    .bind().first();
}

/** When a run last finished completely. Until one has, the first reviewed release starts the clock. */
async function loadLastRun(db) {
  const finished = await db.prepare("SELECT version_id, completed_at FROM catalog_pipeline_runs ORDER BY completed_at DESC LIMIT 1")
    .bind().first();
  if (finished) return finished;
  return db.prepare("SELECT version_id, published_at AS completed_at FROM catalog_versions WHERE kind = 'release' "
    + "ORDER BY version_id ASC LIMIT 1").bind().first();
}

const tableMissing = (error, table) => new RegExp(`no such table: (?:main\\.)?${table}\\b`, "i").test(String(error?.message || error));

async function tableAbsent(db, table) {
  try {
    await db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).bind().first();
    return false;
  } catch (error) {
    return tableMissing(error, table);
  }
}

/**
 * The live version, or null while nothing was ever published. That is so in two cases only: none of the
 * three tables exists yet, or all three do and neither a version nor a finished run was ever stored. Any
 * other combination means that the database is incomplete or damaged, and is never read as "not set up yet".
 */
async function loadHeadOrNone(db, columns) {
  let head;
  try {
    head = await loadHead(db, columns);
  } catch (error) {
    if (!tableMissing(error, "catalog_versions")) throw error;
    for (const table of ["catalog_pipeline_runs", "catalog_pipeline_alerts"]) {
      if (!await tableAbsent(db, table)) throw error;
    }
    return null;
  }
  if (head) return head;
  await db.prepare("SELECT alert_key FROM catalog_pipeline_alerts LIMIT 1").bind().first();
  const run = await db.prepare("SELECT version_id FROM catalog_pipeline_runs LIMIT 1").bind().first();
  if (run) throw new Error("catalog_versions_lost");
  return null;
}

/** Every daily publish of the last 24 hours that the live catalog is built on. Each counts once, by its version. */
async function recentUpdates(env, head, now) {
  const day = await env.DB.prepare(
    "SELECT version_id AS versionId, kind, restored_from AS restoredFrom, publish_id AS publishId, changed_facts AS changedFacts, "
    + "added_rows AS addedRows, summary_json AS summary, published_at AS publishedAt FROM catalog_versions WHERE published_at > ?",
  ).bind(new Date(now.getTime() - 24 * HOUR_MS).toISOString()).all();
  return liveLineage(day.results, head.version_id).filter(({ kind }) => kind === "daily")
    .map(({ kind: _kind, restoredFrom: _restoredFrom, summary, ...entry }) => ({ ...entry, changedRows: JSON.parse(summary).changedRows }));
}

async function insertVersion(env, { head, kind, content, contentHash, summary, restoredFrom = null, publishId = null, now }) {
  const versionId = Number(head?.version_id || 0) + 1;
  // Strictly after the live version even if clocks disagree, so every app sees it as newer.
  const at = new Date(Math.max(now.getTime(), head ? Date.parse(head.published_at) + 1 : 0)).toISOString();
  const catalogVersion = `daily-${at.slice(0, 10)}.${versionId}`;
  const envelope = await signDailyCatalogEnvelope({
    ...content, schemaVersion: 2, version: catalogVersion, catalogVersion, generatedAt: at, reviewedAt: at,
  }, env, { now });
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO catalog_versions (version_id, catalog_version, kind, restored_from, publish_id, content_hash, "
    + "changed_facts, added_rows, summary_json, payload_json, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(versionId, catalogVersion, kind, restoredFrom, publishId, contentHash, summary.changedFacts, summary.addedRows.length,
    JSON.stringify(summary), JSON.stringify(envelope), at).run();
  if (Number(result?.meta?.changes ?? 0) !== 1) return null;
  return { versionId, catalogVersion, kind, contentHash, publishedAt: at };
}

async function publishUpdate(env, body, head, now) {
  const { content } = body;
  if (!isPlainObject(content) || FORBIDDEN_CONTENT.some((key) => Object.hasOwn(content, key))) {
    return { status: 400, body: { error: "catalog_content_invalid" } };
  }
  if (!isPublishId(body.publishId)) return { status: 400, body: { error: "catalog_publish_id_invalid" } };
  const contentHash = await catalogSourceCanonicalHash(content);
  // A catalog whose hash is pinned in the Worker went through code review, so it may go beyond the
  // daily limits. It is the only way to publish the first version.
  const pinnedHash = String(env.CATALOG_PIPELINE_RELEASE_HASH || "").trim();
  const released = /^[a-f0-9]{64}$/.test(pinnedHash) && contentHash === pinnedHash;
  let summary = { changedRows: [], addedRows: [], removedRows: [], changedFacts: 0 };
  if (!released) {
    if (!head) return { status: 409, body: { error: "catalog_release_required" } };
    const evaluated = evaluateCatalogUpdate(catalogContent(JSON.parse(head.payload_json)), content, {
      now, reviews: body.reviews, trustedHosts: registeredOfficialHosts(),
    });
    summary = evaluated.summary;
    // Every publish in the last 24 hours counts, however many there were, while it is part of what is live.
    const errors = [...evaluated.errors, ...dailyLimitErrors(await recentUpdates(env, head, now), summary, now.getTime())];
    if (errors.length > 0) {
      return { status: 422, body: { error: "catalog_update_held", errors: errors.slice(0, 100), errorCount: errors.length } };
    }
  }
  const version = await insertVersion(env, {
    head, kind: released ? "release" : "daily", content, contentHash, summary, publishId: body.publishId, now,
  });
  return version
    ? { status: 201, body: { ok: true, ...version, summary } }
    : { status: 409, body: { error: "catalog_version_conflict" } };
}

/** Tells a publisher whether its own publish was stored, as which version, and what is live now. */
async function findPublish(env, body) {
  if (!isPublishId(body.publishId)) return { status: 400, body: { error: "catalog_publish_id_invalid" } };
  // The live version is read last, so a version published in between can only make the answer more careful.
  const own = await env.DB.prepare("SELECT version_id, content_hash FROM catalog_versions WHERE publish_id = ?").bind(body.publishId).first();
  const head = await loadHeadOrNone(env.DB, VERSION_COLUMNS);
  return { status: 200, body: {
    published: own ? { versionId: Number(own.version_id), contentHash: own.content_hash } : null,
    live: head ? { versionId: Number(head.version_id), contentHash: head.content_hash, publishId: head.publish_id } : null,
  } };
}

/** What already counts toward the daily limits, so the job plans with the same list this module decides by. */
async function listRecent(env, now) {
  const head = await loadHeadOrNone(env.DB, VERSION_COLUMNS);
  if (!head) return { status: 409, body: { error: "catalog_release_required" } };
  return { status: 200, body: { versionId: Number(head.version_id), recent: await recentUpdates(env, head, now) } };
}

/**
 * A job may undo only the version it published itself, back to the one before it. Restoring anything
 * else is somebody's decision, and has to say so.
 */
async function rollBack(env, body, head, now, options) {
  const restoreId = Number(body.restoreVersionId);
  if (body.deliberate !== true && !(isOwnPublish(body.publishId, { publishId: head?.publish_id }) && restoreId === Number(head.version_id) - 1)) {
    return { status: 409, body: { error: "catalog_rollback_not_own_version" } };
  }
  if (!head || !Number.isSafeInteger(restoreId) || restoreId < 1 || restoreId >= Number(head.version_id)) {
    return { status: 400, body: { error: "catalog_rollback_target_invalid" } };
  }
  const target = await env.DB.prepare("SELECT payload_json, content_hash FROM catalog_versions WHERE version_id = ?")
    .bind(restoreId).first();
  if (!target) return { status: 404, body: { error: "catalog_version_not_found" } };
  const content = catalogContent(JSON.parse(target.payload_json));
  const contentHash = await catalogSourceCanonicalHash(content);
  if (contentHash !== target.content_hash) return { status: 500, body: { error: "catalog_version_corrupt" } };
  const reason = String(body.reason || "unspecified").replace(/[^\w .,:-]/g, " ").slice(0, 200);
  const version = await insertVersion(env, {
    head, kind: "rollback", content, contentHash, restoredFrom: restoreId, now,
    summary: { changedRows: [], addedRows: [], removedRows: [], changedFacts: 0, reason },
  });
  if (!version) return { status: 409, body: { error: "catalog_version_conflict" } };
  const alert = await sendOnce(env, `rollback:${version.versionId}`,
    `Catalog rolled back: version ${head.version_id} was replaced with the content of version ${restoreId}. Reason: ${reason}.`,
    now, options);
  return { status: 201, body: { ok: true, ...version, restoredFrom: restoreId, alertSent: alert.sent } };
}

/** The job reports a run as finished only after reading the live version back and spot-checking it. */
async function completeRun(env, body, head, now) {
  if (!head || head.kind === "rollback" || body.contentHash !== head.content_hash) {
    return { status: 409, body: { error: "catalog_run_not_live", liveVersionId: Number(head?.version_id || 0) } };
  }
  const versionId = Number(head.version_id);
  // One statement decides and records, so a version published in between is never covered by this run.
  await env.DB.prepare("INSERT OR IGNORE INTO catalog_pipeline_runs (version_id, completed_at) "
    + "SELECT version_id, ? FROM catalog_versions WHERE version_id = ? AND version_id = (SELECT MAX(version_id) FROM catalog_versions)")
    .bind(now.toISOString(), versionId).run();
  const recorded = await env.DB.prepare("SELECT (SELECT completed_at FROM catalog_pipeline_runs WHERE version_id = ?) AS completedAt, "
    + "(SELECT MAX(version_id) FROM catalog_versions) AS liveVersionId").bind(versionId).first();
  return recorded?.completedAt
    ? { status: 200, body: { ok: true, versionId, completedAt: recorded.completedAt } }
    : { status: 409, body: { error: "catalog_run_not_live", liveVersionId: Number(recorded?.liveVersionId || 0) } };
}

/** Deliver an alert unless the same one went out within the repeat window. */
async function sendOnce(env, key, message, now, options = {}) {
  let previous = null;
  try {
    previous = await env.DB.prepare("SELECT last_sent_at FROM catalog_pipeline_alerts WHERE alert_key = ?").bind(key).first();
  } catch { /* Without the record of sent alerts, sending twice is better than not sending. */ }
  if (previous && now.getTime() - Date.parse(previous.last_sent_at) < (options.repeatMs ?? ALERT_REPEAT_MS)) {
    return { sent: false, reason: "already_sent" };
  }
  let delivery;
  try {
    delivery = await (options.sendAlert || postDiscordAlert)(env, message);
  } catch {
    delivery = { ok: false, error: "alert_delivery_failed" };
  }
  // Recorded only once delivered, so a failed alert is retried on the next hourly check.
  if (!delivery?.ok) return { sent: false, reason: delivery?.error || "alert_delivery_failed" };
  try {
    await env.DB.prepare("INSERT INTO catalog_pipeline_alerts (alert_key, last_sent_at) VALUES (?, ?) "
      + "ON CONFLICT(alert_key) DO UPDATE SET last_sent_at = excluded.last_sent_at").bind(key, now.toISOString()).run();
  } catch (error) {
    // The alert did go out, so what it reports still counts as done. The hourly check reports the rest.
    return { sent: true, reason: "alert_not_recorded", error };
  }
  return { sent: true, reason: null };
}

async function sendNotice(env, body, now, options) {
  const key = String(body.key || "");
  const message = String(body.message || "").trim();
  if (!/^[a-z0-9:-]{3,80}$/.test(key) || message.length < 10 || message.length > 1500) {
    return { status: 400, body: { error: "catalog_notice_invalid" } };
  }
  const alert = await sendOnce(env, `notice:${key}`, message, now, options);
  return { status: alert.sent || alert.reason === "already_sent" ? 200 : 502, body: { ok: alert.sent, reason: alert.reason } };
}

/**
 * Whether the daily catalog is in charge. Null means nothing has been published yet, or the tables
 * do not exist yet, and the older publishing path still applies. A database that cannot answer is
 * reported as `unavailable`, never as "nothing published".
 */
export async function loadCatalogPipelineStatus(env, options = {}) {
  if (typeof env?.DB?.prepare !== "function") return null;
  let head;
  let lastRun;
  try {
    head = await loadHeadOrNone(env.DB, VERSION_COLUMNS);
    if (!head) return null;
    lastRun = await loadLastRun(env.DB);
  } catch (error) {
    return { unavailable: true, error };
  }
  const now = options.now instanceof Date ? options.now : new Date();
  const overdueAfterHours = options.overdueAfterHours ?? OVERDUE_AFTER_HOURS;
  const lastRunMs = Date.parse(lastRun?.completed_at);
  return {
    versionId: Number(head.version_id),
    catalogVersion: head.catalog_version,
    kind: head.kind,
    restoredFrom: head.restored_from ?? null,
    contentHash: head.content_hash,
    publishedAt: head.published_at,
    lastRunAt: lastRun?.completed_at ?? null,
    overdue: !Number.isFinite(lastRunMs) || now.getTime() - lastRunMs > overdueAfterHours * HOUR_MS,
  };
}

async function alertRecordReadable(env) {
  try {
    await env.DB.prepare("SELECT alert_key FROM catalog_pipeline_alerts LIMIT 1").bind().first();
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Hourly. Returns null while the daily catalog is not in charge. */
export async function monitorCatalogPipeline(env, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const status = await loadCatalogPipelineStatus(env, { now, overdueAfterHours: options.overdueAfterHours });
  if (!status) return null;
  const record = status.unavailable ? { ok: false, error: status.error } : await alertRecordReadable(env);
  if (!record.ok) {
    // The record of sent alerts is in the same database, so this one repeats hourly until it recovers.
    const delivery = await Promise.resolve((options.sendAlert || postDiscordAlert)(env,
      "Catalog database cannot be read completely. Apps keep the last catalog they accepted; the hourly check will try again."))
      .catch(() => null);
    return { ok: false, unavailable: true, error: record.error, overdue: null, versionId: null, alerts: [{ sent: Boolean(delivery?.ok), reason: "catalog_database_unavailable" }] };
  }
  const alerts = [];
  if (status.overdue) {
    const label = options.drill ? "DRILL: " : "";
    alerts.push(await sendOnce(env, options.drill ? `drill-overdue:${status.versionId}` : "overdue",
      `${label}Daily catalog check is late. Last completed run: ${status.lastRunAt || "never"}. `
      + "The last good catalog is still being served, and rows will hide as they age out.", now, options));
  }
  if (status.kind === "rollback" && !options.drill) {
    alerts.push(await sendOnce(env, `rollback:${status.versionId}`,
      `Catalog rolled back: version ${status.versionId} restored the content of version ${status.restoredFrom}.`,
      now, { ...options, repeatMs: Infinity }));
  }
  return {
    ok: alerts.every((alert) => (alert.sent ? !alert.reason : alert.reason === "already_sent")),
    error: alerts.find((alert) => alert.error)?.error,
    overdue: status.overdue,
    versionId: status.versionId,
    alerts,
  };
}

/** The live version as stored, or null when the older path should answer. */
export async function serveCatalogVersion({ env, cors, buildHeaders, request }) {
  if (typeof env?.DB?.prepare !== "function") return null;
  let head;
  try {
    head = await loadHeadOrNone(env.DB);
  } catch {
    return new Response(JSON.stringify({ error: "catalog_database_unavailable" }), {
      status: 503, headers: buildHeaders(cors, { "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": "300" }),
    });
  }
  if (!head) return null;
  const etag = `"catalog-${head.version_id}"`;
  const headers = buildHeaders(cors, {
    "Content-Type": "application/json",
    // Short, so a rollback reaches apps quickly.
    "Cache-Control": "public, max-age=300, must-revalidate",
    ETag: etag,
    "X-Catalog-Source": "daily",
    "X-Catalog-Version-Id": String(head.version_id),
  });
  return request?.headers?.get("If-None-Match") === etag
    ? new Response(null, { status: 304, headers })
    : new Response(head.payload_json, { status: 200, headers });
}

export async function handleCatalogVersionRoute({ request, url, env, cors, buildHeaders, workerLog, now = new Date(), sendAlert }) {
  if (url.pathname !== PUBLISH_PATH && url.pathname !== STATUS_PATH) return null;
  const respond = ({ status, body }) => new Response(JSON.stringify(body), {
    status, headers: buildHeaders(cors, { "Content-Type": "application/json", "Cache-Control": "no-store" }),
  });
  if (url.pathname === STATUS_PATH) {
    if (request.method !== "GET") return respond({ status: 405, body: { error: "Method not allowed" } });
    const status = await loadCatalogPipelineStatus(env, { now });
    return respond(status && !status.unavailable ? { status: 200, body: status } : { status: 503, body: { error: "catalog_unavailable" } });
  }
  if (request.method !== "POST") return respond({ status: 405, body: { error: "Method not allowed" } });
  if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY_BYTES) {
    return respond({ status: 413, body: { error: "catalog_request_too_large" } });
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return respond({ status: 413, body: { error: "catalog_request_too_large" } });
  const authError = await catalogPublisherAuthError({ request, url, body: text, env, now: now.getTime() });
  if (authError) return respond({ status: 401, body: { error: "Unauthorized" } });
  try {
    const body = JSON.parse(text);
    if (body?.action === "notice") return respond(await sendNotice(env, body, now, { sendAlert }));
    if (body?.action === "find-publish") return respond(await findPublish(env, body));
    if (body?.action === "recent") return respond(await listRecent(env, now));
    if (body?.action === "drill-overdue") {
      const result = await monitorCatalogPipeline(env, { now, overdueAfterHours: 0, drill: true, sendAlert });
      return respond({ status: result?.ok ? 200 : 502, body: result || { error: "catalog_unavailable" } });
    }
    const head = await loadHeadOrNone(env.DB);
    if (Number(body?.baseVersionId) !== Number(head?.version_id || 0)) {
      return respond({ status: 409, body: { error: "catalog_version_conflict", liveVersionId: Number(head?.version_id || 0) } });
    }
    if (body.action === "complete") return respond(await completeRun(env, body, head, now));
    if (body.action === "publish") return respond(await publishUpdate(env, body, head, now));
    if (body.action === "rollback") return respond(await rollBack(env, body, head, now, { sendAlert }));
    return respond({ status: 400, body: { error: "catalog_action_invalid" } });
  } catch (error) {
    if (typeof workerLog === "function") workerLog(env, "error", "catalog", "Catalog version request failed", { error });
    return respond({ status: 500, body: { error: "catalog_version_failed" } });
  }
}
