#!/usr/bin/env node
// The maintenance queue as the freshness runner's input authority.
//
// This is a mapping, not a queue. The runtime's events table decides what work
// exists, when it became due, who holds it and when it may be retried; this
// file translates those rows into the candidate shape the existing runner
// already understands, and translates nothing back that the queue did not say.
//
// The occurrence is the event's own `createdAt`. That is when the queue
// determined this work became due, it survives re-enqueues of the same
// fingerprint, and it is stable across restarts — unlike invocation time, which
// would make every cycle look like a new occurrence and execute the same work
// again. Nothing here derives an occurrence from the clock.

import crypto from "node:crypto";

import { WORK_KIND } from "./freshness-work-selection.mjs";

/**
 * Categories whose work a freshness cycle is allowed to act on.
 *
 * Every one of these says a source needs re-checking. `NEW_BASELINE` is
 * deliberately absent: the runtime enqueues it when an observation records a
 * first baseline, so it is a by-product of execution, and feeding it back in as
 * input makes the loop consume its own output forever. Categories that a
 * re-check can itself re-raise are safe here because the queue fingerprints
 * them: a repeat keeps the original occurrence, which the execution journal has
 * already accounted for.
 */
export const FRESHNESS_QUEUE_CATEGORIES = Object.freeze([
  "SOURCE_CHANGED",
  "SOURCE_FLAKY",
  "FETCH_ERROR",
  "RECIPE_THIN",
]);

const DISCOVERY_CATEGORIES = new Set(["NEW_BASELINE"]);
const URGENT_SEVERITIES = new Set(["CRITICAL", "HIGH"]);

/** Default cost of one queued item, in admitted requests. Settlement measures the truth. */
export const DEFAULT_ESTIMATED_REQUESTS = 1;

/**
 * What the work *is*, independent of when it is scheduled or how often it has
 * recurred. `occurrences` and `updatedAt` deliberately take no part: a
 * re-enqueue of the same fingerprint is the same work, and letting it change
 * the revision would turn one occurrence into two.
 */
export function queueWorkRevision(event) {
  return crypto.createHash("sha256").update(JSON.stringify([
    event.category, event.sourceId ?? null, event.factId ?? null, event.surfaceId ?? null,
    event.observationHash ?? null, event.payload?.reasonCode ?? null,
  ])).digest("hex").slice(0, 12);
}

/**
 * One queue row as a candidate.
 *
 * `retryNotBefore` is the row's own `lease_until`, which is exactly what
 * `releaseClaim` writes when it defers work, so the runner's backoff and the
 * queue's retry are the same fact rather than two. `retryCount` stays zero:
 * the queue counts recurrences of a fingerprint, not retries of an attempt, and
 * reading it as a retry count would change identity every time the same work
 * recurred.
 */
export function queueEventToCandidate(event, { estimatedRequests = DEFAULT_ESTIMATED_REQUESTS } = {}) {
  const retryNotBefore = event.status === "PENDING" && event.leaseUntil
    ? Date.parse(event.leaseUntil)
    : null;
  const candidate = {
    id: event.eventId,
    revision: queueWorkRevision(event),
    kind: DISCOVERY_CATEGORIES.has(event.category) ? WORK_KIND.DISCOVERY : WORK_KIND.MAINTENANCE,
    dueAt: Date.parse(event.createdAt),
    estimatedCost: estimatedRequests,
    userImpact: URGENT_SEVERITIES.has(event.severity) ? "HIGH" : "MEDIUM",
    urgent: event.severity === "CRITICAL",
    retryCount: 0,
    category: event.category,
    sourceId: event.sourceId ?? null,
  };
  if (retryNotBefore !== null) candidate.retryNotBefore = retryNotBefore;
  return candidate;
}

/**
 * Claim what this owner may take, and map it.
 *
 * The claim is the queue's own lease, so a competing runner cannot take the
 * same row while this one holds it, and an abandoned lease returns to the queue
 * by the queue's own expiry rule rather than by anything invented here.
 */
export function freshnessCandidatesFromQueue({
  ledger,
  owner,
  now = Date.now(),
  limit = 25,
  leaseSeconds = 1800,
  categories = FRESHNESS_QUEUE_CATEGORIES,
  estimatedRequests = DEFAULT_ESTIMATED_REQUESTS,
} = {}) {
  if (!Number.isSafeInteger(now)) throw new Error("INVALID_REQUEST: invalid queue clock");
  const claimed = ledger.claimPending({ owner, limit, leaseSeconds, categories });
  return {
    claimed: claimed.map((event) => event.eventId),
    candidates: claimed.map((event) => queueEventToCandidate(event, { estimatedRequests })),
  };
}

/**
 * Hand a row back to the queue with the queue's own retry semantics.
 *
 * Used when a cycle did not complete the work. Completion is not expressed
 * here: acknowledging a maintenance event requires a registered evidence
 * packet, which is proof-path authority this integration does not hold.
 */
export function releaseQueueClaim({ ledger, owner, eventId, retryAt, reasonCode }) {
  ledger.releaseClaim(eventId, { owner, retryAt, reasonCode });
}
