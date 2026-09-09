#!/usr/bin/env node
// When a candidate becomes due. Nothing else.
//
// This is one pure function feeding the work selector that already exists. It
// is not a scheduler: it holds no state, owns no queue, keeps no counter and
// decides nothing about whether work may run. Eligibility, priority, batching
// and affordability stay in freshness-work-selection.mjs; reservation stays in
// freshness-budget-ledger.mjs; deduplication stays in the execution journal.
//
// It does three things the runner needed and nobody owned:
//
//   - normalizes the timestamps a queue row may carry, and refuses the ones it
//     cannot read rather than treating them as due now;
//   - spreads work inside a bounded window with an offset derived from the work
//     itself and the occurrence it belongs to, so a restart recomputes the same
//     answer and never rerolls it;
//   - says why each deferred candidate is waiting and when it will next be
//     eligible, which is what a local status report has to be able to show.
//
// The offset is only ever added. Jitter exists to avoid a thundering herd, not
// to bring work forward, so no value of it can make a candidate eligible before
// the time the queue said.

import crypto from "node:crypto";

import { NOT_SELECTED } from "./freshness-work-selection.mjs";

export const DEFAULT_JITTER_MS = 0;
export const MAXIMUM_JITTER_MS = 6 * 60 * 60 * 1000;

/** The field a scheduled row carries its nominal occurrence in. */
export const OCCURRENCE_FIELD = "occurrenceAt";

export const SCHEDULE_REASON = Object.freeze({
  INVALID_DUE_AT: "INVALID_DUE_AT",
  INVALID_RETRY_AT: "INVALID_RETRY_AT",
});

const TIMESTAMP_FIELDS = Object.freeze([
  { field: "dueAt", reason: SCHEDULE_REASON.INVALID_DUE_AT },
  { field: "retryNotBefore", reason: SCHEDULE_REASON.INVALID_RETRY_AT },
]);

/**
 * The instant a queue timestamp names, or null when the row does not carry one.
 *
 * A queue row may state a time as epoch milliseconds or as an ISO instant.
 * Anything else — a bare date, a relative phrase, a number that is not a real
 * instant — is unreadable, and unreadable is not "now". Returning undefined
 * marks that so the caller can refuse the row instead of scheduling it.
 */
export function normalizeQueueTimestamp(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  // Round-tripping rejects the forms Date.parse accepts loosely, so a queue
  // cannot smuggle an ambiguous local-time string past this.
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) return undefined;
  return parsed;
}

/**
 * A bounded offset that depends only on what the work is and which occurrence
 * this is. Restarts, retries of the same occurrence and other processes all
 * recompute it identically, so nothing has to be stored to keep it stable, and
 * the next occurrence gets its own offset rather than inheriting this one.
 */
export function occurrenceKey(occurrenceAt) {
  return Number.isSafeInteger(occurrenceAt) ? new Date(occurrenceAt).toISOString() : null;
}

export function scheduleJitterMs({ id, revision, occurrenceAt, jitterMs }) {
  if (!Number.isSafeInteger(jitterMs) || jitterMs <= 0) return 0;
  // Serialized rather than concatenated: an id or revision containing the
  // separator must not be able to collide with a different triple.
  const seed = JSON.stringify([String(id), String(revision ?? ""), occurrenceKey(occurrenceAt)]);
  const digest = crypto.createHash("sha256").update(seed).digest();
  // 48 bits is far more range than any supported window and stays inside the
  // safe integer range, so the modulus is uniform enough and never wraps.
  const draw = Number(digest.readUIntBE(0, 6));
  return draw % (jitterMs + 1);
}

function validateJitter(jitterMs) {
  if (!Number.isSafeInteger(jitterMs) || jitterMs < 0 || jitterMs > MAXIMUM_JITTER_MS) {
    throw new Error(`INVALID_REQUEST: jitterMs must be an integer between 0 and ${MAXIMUM_JITTER_MS}`);
  }
  return jitterMs;
}

/**
 * Place every candidate on the clock and say which ones are ready.
 *
 * The returned candidates are the caller's own rows with their timestamps
 * normalized and `dueAt` moved to the scheduled instant, so the existing
 * selector applies its existing cadence, backoff and priority rules to them
 * without knowing scheduling happened. `pendingChange` still overrides being
 * due, exactly as it did, because a source known to have changed is not waiting
 * for a cadence.
 *
 * Only the current occurrence is scheduled. A candidate ten days late is one
 * piece of work that is ten days late, not ten pieces of work, so an outage
 * cannot produce a catch-up burst; `overdue` reports how late it is.
 */
export function scheduleFreshnessWork({
  candidates = [],
  now = Date.now(),
  jitterMs = DEFAULT_JITTER_MS,
} = {}) {
  validateJitter(jitterMs);
  if (!Number.isSafeInteger(now)) throw new Error("INVALID_REQUEST: invalid schedule clock");
  const scheduled = [];
  const deferred = [];
  const invalid = [];
  const overdue = [];

  for (const candidate of candidates) {
    const times = {};
    let rejected = null;
    for (const { field, reason } of TIMESTAMP_FIELDS) {
      const normalized = normalizeQueueTimestamp(candidate[field]);
      if (normalized === undefined) {
        rejected = reason;
        break;
      }
      times[field] = normalized;
    }
    if (rejected) {
      invalid.push({ id: candidate.id, reason: rejected });
      continue;
    }

    const nominal = times.dueAt;
    const offset = nominal === null
      ? 0
      : scheduleJitterMs({
        id: candidate.id,
        revision: candidate.revision,
        occurrenceAt: nominal,
        jitterMs,
      });
    const dueAt = nominal === null ? null : nominal + offset;
    const row = { ...candidate };
    if (dueAt === null) delete row.dueAt;
    else row.dueAt = dueAt;
    if (times.retryNotBefore === null) delete row.retryNotBefore;
    else row.retryNotBefore = times.retryNotBefore;
    // The occurrence travels with the row, so scheduling, reservation identity
    // and the execution claim all name the same one. It is the nominal due
    // instant: not now, not the jittered instant, not a retry backoff.
    if (nominal === null) delete row[OCCURRENCE_FIELD];
    else row[OCCURRENCE_FIELD] = nominal;
    scheduled.push(row);

    // Every applicable constraint has to be satisfied, so the moment this can
    // run is the latest of them, not the first one that happens to be checked.
    // Reporting a backoff that lapses in five seconds as the next eligible time
    // for work that is not due for a minute is simply wrong.
    const dueBlocks = dueAt !== null && dueAt > now && !candidate.pendingChange;
    const backoffBlocks = times.retryNotBefore !== null && times.retryNotBefore > now;
    if (dueBlocks || backoffBlocks) {
      const boundary = Math.max(
        dueBlocks ? dueAt : Number.NEGATIVE_INFINITY,
        backoffBlocks ? times.retryNotBefore : Number.NEGATIVE_INFINITY,
      );
      deferred.push({
        id: candidate.id,
        // The constraint that actually governs. On a tie the cadence is named,
        // because that is the one that recurs.
        reason: dueBlocks && boundary === dueAt ? NOT_SELECTED.NOT_YET_DUE : NOT_SELECTED.IN_RETRY_BACKOFF,
        nextEligibleAt: new Date(boundary).toISOString(),
      });
      continue;
    }
    if (dueAt !== null && dueAt < now) overdue.push({ id: candidate.id, overdueByMs: now - dueAt });
  }

  const waiting = deferred
    .map((entry) => Date.parse(entry.nextEligibleAt))
    .sort((left, right) => left - right);
  return {
    scheduled,
    deferred: deferred.sort((left, right) => String(left.id).localeCompare(String(right.id))),
    invalid: invalid.sort((left, right) => String(left.id).localeCompare(String(right.id))),
    overdue: overdue.sort((left, right) => String(left.id).localeCompare(String(right.id))),
    jitterMs,
    // The earliest moment any deferred candidate becomes eligible, so a local
    // status report can say when there will next be something to do.
    nextEligibleAt: waiting.length > 0 ? new Date(waiting[0]).toISOString() : null,
  };
}
