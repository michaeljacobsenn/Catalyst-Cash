#!/usr/bin/env node
// Deterministic recurring freshness preparation.
//
// Incident rows are deliberately not inputs here. A recurring policy supplies
// the source identity, cadence and a stable UTC anchor. The selected occurrence
// is the latest policy boundary at or before invocation time, or the next
// boundary before the anchor. A delayed run therefore processes one occurrence,
// never an unbounded catch-up series.
//
// The anchor convention is explicit: `anchorAt` is a canonical UTC instant
// adopted by the local policy document. It is not invocation time, observation
// time or an incident createdAt. Callers must provide it; silently choosing a
// clock-derived anchor would make restarts produce different identities.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DAY_MS = 86_400_000;
const POLICY_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../catalog/recurring-scheduling-policy.json");

export const RECURRING_SCHEDULING_POLICY = Object.freeze(JSON.parse(fs.readFileSync(POLICY_FILE, "utf8")));
export const DEFAULT_RECURRING_ANCHOR = RECURRING_SCHEDULING_POLICY.defaultAnchorAt;

function canonicalInstant(value, field) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))
    || new Date(Date.parse(value)).toISOString() !== value) {
    throw new Error(`INVALID_POLICY: ${field} must be a canonical UTC instant`);
  }
  return Date.parse(value);
}

function positiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`INVALID_POLICY: ${field} must be a positive integer`);
  return value;
}

function policyRevision(policy) {
  return crypto.createHash("sha256").update(JSON.stringify([
    policy.policyVersion,
    policy.sourceId, policy.surfaceId, policy.cadenceDays, policy.anchorAt,
    policy.estimatedCost, policy.category,
  ])).digest("hex").slice(0, 12);
}

/** Return the selected occurrence without deriving identity from invocation time. */
export function currentRecurringOccurrence(policy, now) {
  if (!policy || typeof policy !== "object") throw new Error("INVALID_POLICY: policy must be an object");
  if (typeof policy.sourceId !== "string" || policy.sourceId.trim() === "") throw new Error("INVALID_POLICY: sourceId is required");
  const anchor = canonicalInstant(policy.anchorAt, "anchorAt");
  const cadenceDays = positiveInteger(policy.cadenceDays, "cadenceDays");
  if (!Number.isSafeInteger(now)) throw new Error("INVALID_REQUEST: invalid schedule clock");
  if (now < anchor) return new Date(anchor).toISOString();
  const cadenceMs = cadenceDays * DAY_MS;
  const occurrenceAt = anchor + Math.floor((now - anchor) / cadenceMs) * cadenceMs;
  return new Date(occurrenceAt).toISOString();
}

/** Build ordinary freshness candidates for the latest due occurrence only. */
export function recurringCandidatesFromPolicy({ policies = [], now = Date.now() } = {}) {
  if (!Array.isArray(policies)) throw new Error("INVALID_POLICY: policies must be an array");
  const candidates = [];
  for (const policy of policies) {
    const occurrenceAt = currentRecurringOccurrence(policy, now);
    candidates.push({
      id: policy.sourceId,
      revision: policyRevision(policy),
      kind: policy.kind || "MAINTENANCE",
      dueAt: Date.parse(occurrenceAt),
      occurrenceAt: Date.parse(occurrenceAt),
      estimatedCost: policy.estimatedCost ?? 1,
      userImpact: policy.userImpact || "MEDIUM",
      urgent: policy.urgent === true,
      retryCount: 0,
      category: policy.category || "RECURRING_FRESHNESS",
      sourceId: policy.sourceId,
      recurring: true,
      policyVersion: policy.policyVersion,
    });
  }
  return candidates.sort((left, right) => String(left.id).localeCompare(String(right.id)));
}

/** Resolve recurring policy from the runtime's imported source-fact ownership. */
export function recurringPoliciesFromRuntime({
  ledger, schedulingPolicy = RECURRING_SCHEDULING_POLICY, estimatedCost = 1,
} = {}) {
  const rows = ledger.db.prepare(`
    SELECT src.source_id AS sourceId, sf.surface_id AS surfaceId, s.manifest_json AS manifest
    FROM sources src
    LEFT JOIN source_facts sf ON sf.source_id = src.source_id
    LEFT JOIN surfaces s ON s.surface_id = sf.surface_id AND s.active = 1
    WHERE src.active = 1
    ORDER BY src.source_id, sf.surface_id, sf.fact_id
  `).all();
  const grouped = new Map();
  for (const row of rows) {
    const list = grouped.get(row.sourceId) || [];
    list.push({
      sourceId: row.sourceId,
      surfaceId: row.surfaceId,
      manifest: row.manifest === null ? null : JSON.parse(row.manifest),
    });
    grouped.set(row.sourceId, list);
  }
  const policies = [];
  const unresolved = [];
  for (const [sourceId, bindings] of grouped) {
    if (bindings.some((binding) => binding.surfaceId === null || binding.manifest === null)) {
      unresolved.push({ sourceId, reason: "MISSING_SURFACE_OWNERSHIP" });
      continue;
    }
    const unique = new Map(bindings.map((binding) => [binding.surfaceId, binding]));
    if (unique.size !== 1) { unresolved.push({ sourceId, reason: "AMBIGUOUS_SURFACE_OWNERSHIP" }); continue; }
    const binding = [...unique.values()][0];
    const cadenceDays = binding.manifest.expansionCadenceDays;
    const explicitAnchor = schedulingPolicy.overrides?.[sourceId]?.anchorAt;
    const anchorAt = explicitAnchor ?? schedulingPolicy.defaultAnchorAt;
    try {
      positiveInteger(cadenceDays, `surface ${binding.surfaceId}.expansionCadenceDays`);
      canonicalInstant(anchorAt, `anchorAt for ${sourceId}`);
    } catch (error) {
      unresolved.push({ sourceId, reason: error.message });
      continue;
    }
    policies.push({
      sourceId, surfaceId: binding.surfaceId, cadenceDays, anchorAt, estimatedCost,
      policyVersion: schedulingPolicy.policyVersion,
    });
  }
  return { policies, unresolved };
}
