import { getDbFirstResult } from "./plaidSync.js";
import { workerLog, redactForWorkerLogs } from "./observability.js";
import { recordAiUsageDaily } from "./usageRoi.js";

const DEFAULT_AUDIT_LOG_RETENTION_DAYS = 30;

export function generateAuditLogId() {
  return crypto.randomUUID();
}



export function stripThoughtProcess(text) {
  return String(text || "").replace(/<thought_process>[\s\S]*?<\/thought_process>/gi, "").trim();
}



export function trimResponsePreview(text) {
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



export function buildUsage(promptTokens = 0, completionTokens = 0, cachedPromptTokens = 0) {
  return {
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    cachedPromptTokens: Number.isFinite(cachedPromptTokens) ? cachedPromptTokens : 0,
  };
}



function getMonthWindow(at = new Date()) {
  const source = at instanceof Date ? at : new Date(at);
  const year = source.getUTCFullYear();
  const month = source.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0));
  const toSqlTimestamp = (value) => value.toISOString().slice(0, 19).replace("T", " ");
  return {
    start: toSqlTimestamp(start),
    end: toSqlTimestamp(end),
  };
}



export async function countUsefulMonthlyAuditLogsByModel(db, { userId, model, at = new Date() } = {}) {
  if (!db || !userId || !model) return null;
  const { start, end } = getMonthWindow(at);
  const row = await db.prepare(
    `SELECT COALESCE(COUNT(*), 0) AS count
       FROM audit_log
      WHERE user_id = ?
        AND model = ?
        AND created_at >= ?
        AND created_at < ?
        AND COALESCE(hit_degraded_fallback, 0) = 0`
  ).bind(userId, model, start, end).first();
  return Math.max(0, Number(row?.count || 0));
}



export function trackAiUsage(ctx, env, payload) {
  if (!env?.DB) return null;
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
  return task;
}



export function extractSSEText(parsed) {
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



export function mergeUsage(provider, parsed, usage) {
  if (!parsed || !usage) return usage;

  if (provider === "openai" && parsed.usage) {
    return buildUsage(
      parsed.usage.prompt_tokens || 0,
      parsed.usage.completion_tokens || 0,
      parsed.usage.prompt_tokens_details?.cached_tokens || 0
    );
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



export async function insertAuditLogRow(db, row) {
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



export async function updateAuditLogRow(db, logId, updates = {}) {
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



export async function captureStreamAuditLog(db, logId, provider, response) {
  if (!db || !logId || !response) return buildUsage();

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
  return usage;
}



export function resolveAuditLogRetentionDays(env) {
  const configured = parseInt(String(env?.AUDIT_LOG_RETENTION_DAYS || DEFAULT_AUDIT_LOG_RETENTION_DAYS), 10);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_AUDIT_LOG_RETENTION_DAYS;
}



export async function purgeExpiredAuditLogs(db, retentionDays) {
  if (!db) return;
  await db.prepare("DELETE FROM audit_log WHERE created_at < datetime('now', ?)").bind(`-${retentionDays} days`).run();
}
