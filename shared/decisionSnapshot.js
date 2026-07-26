import { sanitizeUntrustedFinancialText } from "./untrustedFinancialData.js";

function finiteDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
}

function valuesConflict(left, right) {
  if (left == null || right == null) return false;
  if (typeof left === "number" && typeof right === "number") {
    const tolerance = Math.max(1, Math.abs(left) * 0.01, Math.abs(right) * 0.01);
    return Math.abs(left - right) > tolerance;
  }
  return String(left) !== String(right);
}

export function decisionValue(key, value, {
  unit = null,
  source = "derived",
  observedAt = null,
  verifiedAt = null,
  confidence = "medium",
  maxAgeDays = 14,
  referenceAt = null,
} = {}) {
  const observed = finiteDate(observedAt);
  const reference = finiteDate(referenceAt) || new Date();
  const ageDays = observed ? Math.max(0, (reference.getTime() - observed.getTime()) / 86400000) : null;
  return {
    key: sanitizeUntrustedFinancialText(key, { fallback: "value", maxLength: 100 }),
    value: value ?? null,
    unit: unit ? sanitizeUntrustedFinancialText(unit, { maxLength: 24 }) : null,
    source: sanitizeUntrustedFinancialText(source, { fallback: "derived", maxLength: 40 }),
    observedAt: observed ? observed.toISOString() : null,
    verifiedAt: finiteDate(verifiedAt)?.toISOString() || (verifiedAt ? String(verifiedAt).slice(0, 10) : null),
    confidence: ["high", "medium", "low"].includes(confidence) ? confidence : "medium",
    stale: ageDays == null ? null : ageDays > Math.max(1, Number(maxAgeDays) || 14),
  };
}

/**
 * @param {{
 *   asOf?: string,
 *   currencyCode?: string,
 *   fields?: Array<{ key: string, value: unknown, unit?: string | null, source?: string, observedAt?: string | null, verifiedAt?: string | null, confidence?: string, maxAgeDays?: number }>
 * }} [input]
 */
export function buildDecisionSnapshot({ asOf = new Date().toISOString(), currencyCode = "USD", fields = [] } = {}) {
  const referenceAt = finiteDate(asOf) || new Date();
  const normalizedFields = (Array.isArray(fields) ? fields : [])
    .filter((field) => field && typeof field === "object" && field.key)
    .slice(0, 80)
    .map((field) => decisionValue(field.key, field.value, { ...field, referenceAt }));
  const byKey = new Map();
  for (const field of normalizedFields) {
    const entries = byKey.get(field.key) || [];
    entries.push(field);
    byKey.set(field.key, entries);
  }

  const conflicts = [];
  for (const [key, entries] of byKey.entries()) {
    const sources = new Set(entries.map((entry) => entry.source));
    const distinct = entries.some((entry, index) => entries.slice(index + 1).some((other) => valuesConflict(entry.value, other.value)));
    if (sources.size > 1 && distinct) {
      conflicts.push({
        key,
        sources: [...sources],
        values: entries.map((entry) => entry.value),
        resolution: "Prefer the freshest live source; ask the user when freshness does not resolve the conflict.",
      });
    }
  }

  return {
    schema: "DecisionSnapshot.v1",
    asOf: referenceAt.toISOString(),
    currencyCode: String(currencyCode || "USD").toUpperCase(),
    values: normalizedFields,
    conflicts,
    staleKeys: [...new Set(normalizedFields.filter((field) => field.stale === true).map((field) => field.key))],
    provenanceComplete: normalizedFields.length > 0 && normalizedFields.every((field) => field.source && (field.observedAt || field.verifiedAt)),
  };
}
