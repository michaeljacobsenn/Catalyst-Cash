import { coerceNextAction, formatNextActionText } from "./utils/auditModel.js";
import { AUDIT_HISTORY_RETENTION_LIMIT } from "./planCatalog.js";

function hasStructuredNextAction(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Boolean(String(value.title || value.detail || value.amount || "").trim());
}

function getLegacyNextActionSource(parsed) {
  if (hasStructuredNextAction(parsed?.structured?.nextAction)) {
    return parsed.structured.nextAction;
  }
  if (typeof parsed?.sections?.nextAction === "string" && parsed.sections.nextAction.trim()) {
    return parsed.sections.nextAction;
  }
  return parsed?.structured?.nextAction || "";
}

export function normalizeParsedAuditNextAction(parsed) {
  if (!parsed || typeof parsed !== "object") return parsed;
  const nextAction = coerceNextAction(getLegacyNextActionSource(parsed));
  return {
    ...parsed,
    structured: {
      ...(parsed.structured || {}),
      nextAction,
    },
    sections: {
      ...(parsed.sections || {}),
      nextAction: formatNextActionText(nextAction),
    },
  };
}

export function normalizeAuditRecordNextAction(record) {
  if (!record || typeof record !== "object") return record;
  return {
    ...record,
    parsed: normalizeParsedAuditNextAction(record.parsed),
  };
}

export function normalizeAuditHistoryNextAction(history) {
  return Array.isArray(history) ? history.map((audit) => normalizeAuditRecordNextAction(audit)) : history;
}

export function applyAuditHistoryRetention(history, limit = AUDIT_HISTORY_RETENTION_LIMIT) {
  const normalized = normalizeAuditHistoryNextAction(history);
  if (!Array.isArray(normalized)) return [];
  const numericLimit = Number(limit);
  const retentionLimit = Number.isFinite(numericLimit)
    ? Math.max(0, Math.floor(numericLimit))
    : AUDIT_HISTORY_RETENTION_LIMIT;
  return normalized.slice(0, retentionLimit);
}

export function normalizeBackupPayloadAuditRecords(backup) {
  if (!backup || typeof backup !== "object" || !backup.data || typeof backup.data !== "object") return backup;
  const data = { ...backup.data };
  if ("current-audit" in data) data["current-audit"] = normalizeAuditRecordNextAction(data["current-audit"]);
  if ("audit-history" in data) data["audit-history"] = applyAuditHistoryRetention(data["audit-history"]);
  return {
    ...backup,
    data,
  };
}

export { AUDIT_HISTORY_RETENTION_LIMIT };
