#!/usr/bin/env node
// Queue to recovery, offline, through the paths that already exist.
//
//   runtime events table          what work exists and when it became due
//     -> freshnessCandidatesFromQueue
//     -> qualifiedRequestExposure  what this state has started and not settled
//     -> runFreshnessCycle         schedule, select, reserve, claim
//     -> runDurableRecordCycle     one admitted A3 capture
//     -> settleReservation         the requests actually started
//
// Lock order is declared here and enforced by construction: the runtime's
// AtomicRunLock is taken when the A3 state opens and held for the whole cycle,
// and `runFreshnessCycle` calls its executor outside both freshness locks, so a
// freshness lock is never held while the runtime lock is acquired. Holding the
// runtime lock across the cycle is also what makes the exposure figure stable:
// no other process can start or settle a request in that state while this one
// is deciding what it may reserve.
//
// Nothing here is a second queue, ledger, counter, scheduler or replay
// authority. The events table decides what is due, the budget ledger decides
// what may be spent, the execution journal decides what has already run, and
// the admission journal decides what was actually requested.
//
// ZERO AUTHORITATIVE CREDIT and no acquisition: the transport is the runtime's
// controlled fixture, and this is intended to run inside the kernel-denial
// launcher on top of that.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildSyntheticFixtureBody, loadQualifiedRuntime,
} from "./apple-card-connected-capture.mjs";
import { SYNTHETIC_SOURCE_ID } from "./apple-card-connected-capture.mjs";
import {
  loadDurableRuntime, openDurableState, runDurableRecordCycle, syncSyntheticDurableManifest,
} from "./apple-card-durable-lifecycle.mjs";
import { reservationFacts } from "./freshness-budget-ledger.mjs";
import { exposureAccounting, qualifiedRequestExposure } from "./freshness-exposure.mjs";
import { freshnessCandidatesFromQueue, releaseQueueClaim } from "./freshness-queue-source.mjs";
import { runStateMaintenance } from "./freshness-state-maintenance.mjs";
import { recurringCandidatesFromPolicy, recurringPoliciesFromRuntime } from "./freshness-recurring-schedule.mjs";
import { RUN_OUTCOME, durablePendingWork, runFreshnessCycle } from "./freshness-run.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The configured actor whose capability covers the freshness queue categories. */
export const QUEUE_OWNER = "catalog-daily-investigator";

export { openDurableState as openIntegrationState };

/**
 * The source identity an admitted request is started under, derived from the
 * reservation that authorized it.
 *
 * The runtime's id grammar does not admit a reservation identity verbatim, so
 * this is a stable one-way derivation of it. Association needs no stored
 * mapping: any known hold can be hashed and compared, and an admitted request
 * naming something no hold hashes to is one this state cannot attribute.
 */
export function exposureSourceId(requestId) {
  return `fx-${crypto.createHash("sha256").update(String(requestId)).digest("hex").slice(0, 40)}`;
}

/**
 * Holds that are still outstanding, in admitted-request form, with what each
 * one actually reserved.
 *
 * The estimate matters: one authorization can start several requests — every
 * redirect hop and transport retry carries the same label — and a hold only
 * pays for as many as it reserved.
 */
export function outstandingHolds(directory) {
  return reservationFacts({ directory })
    .filter((entry) => entry.status !== "SETTLED" && entry.status !== "RELEASED")
    .map((entry) => ({ sourceId: exposureSourceId(entry.requestId), estimate: entry.estimate }));
}

/**
 * One integrated cycle.
 *
 * `accounting` is a function rather than a value on purpose. Exposure changes
 * as this cycle's own requests start, and a figure read once at the top would
 * be stale by the second candidate — the check-then-reserve race in another
 * guise. It is recomputed inside each reservation, from A3 state this process
 * holds the lock on, so what the ledger qualifies is what is true at that
 * moment.
 */
export async function runQueuedFreshnessCycle({
  root = ROOT,
  runtime,
  state,
  freshnessDirectory,
  runnerId = "freshness-runner",
  limit,
  now = Date.now(),
  cycleNow = null,
  jitterMs = 0,
  fixtureBody = null,
  queueOwner = QUEUE_OWNER,
  executeRecordCycle = null,
  crashOnUnresolvedAccounting = false,
  // Accepted and ignored on purpose. Exposure on this path is qualified from A3
  // state; a caller saying its accounting is known does not make it so.
  callerAccounting = null,
  recurringPolicies = [],
  recurringFromRuntime = false,
  supportedSourceId = SYNTHETIC_SOURCE_ID,
  maintain = false,
  // Retention measures how long bytes have actually been on disk, so it reads
  // the real clock. `now` is a scheduling instant and may be pinned to make an
  // occurrence deterministic; using it here would make a state pinned to a past
  // occurrence believe nothing had aged.
  maintenanceNow = Date.now(),
} = {}) {
  void callerAccounting;
  fs.mkdirSync(freshnessDirectory, { recursive: true, mode: 0o700 });
  // Maintenance first, and deliberately before the schedule is consulted. It
  // acquires nothing and requests nothing, so a state whose occurrence is
  // already complete or not yet due still reclaims what it may — otherwise the
  // only cycles that could ever tidy up are the ones that also did work, and a
  // settled recurring policy would grow its residue forever. It runs before any
  // attempt exists, so this cycle's own artifacts cannot be in scope.
  const maintenance = maintain
    ? runStateMaintenance(state, { now: maintenanceNow, activeAttemptIds: [] })
    : null;
  let effectiveRecurringPolicies = recurringPolicies;
  let recurringUnresolved = [];
  if (recurringFromRuntime) {
    // Read, never write. The registry's source, fact and surface ownership and
    // its persisted cadence are the authority this schedule derives from;
    // synchronising a manifest here would deactivate every source absent from
    // it, overwrite the cadence, and then "derive" policy from what the call
    // had just imposed. Synthetic registry setup is explicit fixture work and
    // lives outside any recurring cycle.
    const resolved = recurringPoliciesFromRuntime({ ledger: state.ledger });
    effectiveRecurringPolicies = resolved.policies;
    recurringUnresolved = resolved.unresolved;
  }
  const recurringMode = recurringFromRuntime || effectiveRecurringPolicies.length > 0;
  if (recurringFromRuntime && recurringUnresolved.length > 0) {
    return refusedCycle({
      freshnessDirectory,
      queueOwner,
      reconciliation: recurringUnresolved.map((entry) => entry.reason),
      blocked: recurringUnresolved,
      unsupported: [],
      maintenance,
    });
  }
  // Claimed once. Asking the queue twice would take a lease on the first call
  // and then find nothing on the second.
  const queue = recurringMode
    ? { claimed: [], candidates: recurringCandidatesFromPolicy({ policies: effectiveRecurringPolicies, now }) }
    : freshnessCandidatesFromQueue({ ledger: state.ledger, owner: queueOwner, now });
  // The bounded implementation performs one record's capture. Work selected for
  // any other source is refused here, before a reservation exists and before
  // anything is requested, rather than being executed against a record it does
  // not name.
  const unsupported = recurringMode
    ? queue.candidates.filter((candidate) => candidate.sourceId !== supportedSourceId)
      .map((candidate) => ({ sourceId: candidate.sourceId, reason: "SOURCE_NOT_SUPPORTED" }))
    : [];
  if (unsupported.length > 0) {
    return refusedCycle({
      freshnessDirectory,
      queueOwner,
      reconciliation: unsupported.map((entry) => entry.reason),
      blocked: unsupported,
      unsupported,
      maintenance,
    });
  }
  const exposureNow = () => qualifiedRequestExposure({
    runtime, state, holds: outstandingHolds(freshnessDirectory),
  });
  let lastExposure = exposureNow();
  const accounting = () => {
    lastExposure = exposureNow();
    return exposureAccounting(lastExposure);
  };

  const executed = [];
  const summary = await runFreshnessCycle({
    directory: freshnessDirectory,
    runnerId,
    limit,
    accounting,
    now,
    jitterMs,
    candidates: queue.candidates,
    execute: async (candidate, { requestId }) => {
      const record = executeRecordCycle
        ? await executeRecordCycle({ candidate, requestId })
        : await runDurableRecordCycle({
          root,
          runtime,
          state,
          fixtureBody,
          cycleNow,
          recheck: candidate.recurring === true,
          // Bound to the source this work was selected for, and forbidden from
          // re-synchronising the registry it was scheduled from.
          sourceId: candidate.sourceId ?? supportedSourceId,
          syncRegistry: !candidate.recurring,
          crashOnUnresolvedAccounting,
          // The A3 source registry stays exactly as it is; only the admission
          // journal records which reservation authorized the request.
          journalSourceId: exposureSourceId(requestId),
        });
      // Measured, never estimated: every admitted start in this cycle's own
      // journal, redirects and retries included.
      const started = record?.accounting?.startedCount;
      const madeNoRequest = record?.accounting === null
        && Array.isArray(record?.fixtureCalls) && record.fixtureCalls.length === 0;
      executed.push({
        id: candidate.id,
        outcome: record?.outcome ?? null,
        started: Number.isSafeInteger(started) ? started : (madeNoRequest ? 0 : null),
      });
      if (Number.isSafeInteger(started)) return { cost: started };
      if (madeNoRequest) {
        // A cycle that opened no admission namespace and touched the transport
        // zero times spent nothing, and that is a measurement rather than an
        // assumption. Settling it at zero releases the hold; leaving it unknown
        // would strand the allowance and wedge the occurrence permanently,
        // because a stranded claim is never retried.
        return { cost: 0 };
      }
      // Anything else really is unmeasured: the hold stays outstanding.
      return {};
    },
  });

  // The queue keeps whatever this cycle did not finish. Completion is not
  // written back: acknowledging a maintenance event requires a registered
  // evidence packet, which is proof-path authority this integration does not
  // hold, so a finished occurrence is recorded in the execution journal and the
  // queue row simply stays claimed until its lease lapses.
  //
  // Every claimed row this cycle did not finish goes back, including the ones
  // that never reached an attempt at all: deferred by the schedule, refused as
  // unreadable, or dropped by the selector when the allowance ran out. Holding
  // a lease on work this cycle declined to do would hide it from every other
  // cycle for the length of the lease.
  const finished = new Set(summary.attempts
    .filter((attempt) => attempt.outcome === RUN_OUTCOME.EXECUTED
      || attempt.outcome === RUN_OUTCOME.ALREADY_EXECUTED)
    .map((attempt) => attempt.id));
  const deferred = [];
  for (const eventId of queue.claimed) {
    if (finished.has(eventId)) continue;
    try {
      releaseQueueClaim({
        ledger: state.ledger,
        owner: queueOwner,
        eventId,
        retryAt: new Date(now + 60_000).toISOString(),
        reasonCode: "FRESHNESS_CYCLE_INCOMPLETE",
      });
      deferred.push(eventId);
    } catch {
      // A row this cycle no longer owns is the queue's to resolve, not this
      // cycle's to force.
    }
  }

  return {
    ...summary,
    queue: {
      owner: queueOwner,
      mode: (recurringFromRuntime || effectiveRecurringPolicies.length > 0) ? "RECURRING_POLICY" : "INCIDENT_QUEUE",
      claimed: queue.claimed,
      deferred,
      candidates: queue.candidates.map((candidate) => ({
        id: candidate.id,
        occurrenceAt: new Date(candidate.dueAt).toISOString(),
        estimatedCost: candidate.estimatedCost,
        category: candidate.category,
      })),
    },
    exposure: lastExposure,
    unsupported,
    executed,
    maintenance,
  };
}

/**
 * Damage this state's accounting the way a real interruption would, for
 * qualification. `torn` leaves a record the canonical validator cannot read;
 * `foreign` leaves a well-formed open request started under an identity no hold
 * in this state accounts for.
 */
export function damageAccounting(state, kind) {
  const attemptId = `diagnostic-${crypto.randomUUID()}`;
  const namespace = path.join(state.stateRoot, "artifacts", "inflight", attemptId);
  fs.mkdirSync(namespace, { recursive: true, mode: 0o700 });
  const limits = `${JSON.stringify({ type: "LIMITS", kind: "DIAGNOSTIC", at: new Date().toISOString() })}\n`;
  const started = JSON.stringify({
    type: "STARTED", id: 1, sourceId: "fx-not-a-hold-in-this-state",
    url: "https://www.apple.com/newsroom/", active: 1, at: new Date().toISOString(),
  });
  fs.writeFileSync(
    path.join(namespace, "request-admission.txt"),
    kind === "torn" ? `${limits}${started.slice(0, started.length / 2)}` : `${limits}${started}\n`,
    { mode: 0o600 },
  );
  return attemptId;
}

/**
 * A cycle that refused before selecting anything.
 *
 * `pending` is read from the execution journal and the budget ledger, because
 * an unresolved policy says nothing about whether this state has outstanding
 * work; reporting an empty shape here would claim otherwise.
 */
function refusedCycle({
  freshnessDirectory, queueOwner, reconciliation, blocked, unsupported, maintenance = null,
}) {
  const pending = durablePendingWork(freshnessDirectory);
  return {
    allowanceAvailable: false,
    executorCalls: 0,
    selectedIds: [], executedIds: [], alreadyExecutedIds: [], recoveredSettlementIds: [],
    claimedElsewhereIds: [], notReservedIds: [], legacyAmbiguousIds: [],
    settlementPendingIds: [...new Set(pending.settlementPending.map((entry) => entry.requestId.split("#")[0]))].sort(),
    unknownSpendIds: [...new Set(pending.unknownSpend.map((entry) => entry.requestId.split("#")[0]))].sort(),
    pending,
    pendingSource: "DURABLE",
    reconciliation,
    needsReconciliation: true,
    blocked,
    unsupported,
    noWork: true,
    idle: true,
    settledCost: 0,
    queue: { owner: queueOwner, mode: "RECURRING_POLICY", claimed: [], deferred: [], candidates: [] },
    exposure: null,
    executed: [],
    maintenance,
  };
}

function argumentValue(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} requires a value`);
  return value;
}

/**
 * Seed the queue with work, through the ledger's own enqueue path.
 * Qualification input: it creates queue rows, and nothing else.
 */
export function seedQueuedWork({ state, count }) {
  const seeded = [];
  for (let index = 0; index < count; index += 1) {
    const event = state.ledger.enqueueControlEvent({
      category: "SOURCE_CHANGED",
      severity: "MEDIUM",
      sourceId: null,
      factId: `fact-${index}`,
      surfaceId: null,
      payload: { reasonCode: "REFRESH_DUE" },
    });
    seeded.push(event?.eventId ?? null);
  }
  return seeded;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const stateRoot = argumentValue(args, "--state-root");
  const freshnessDirectory = argumentValue(args, "--freshness");
  if (!stateRoot || !freshnessDirectory) throw new Error("--state-root and --freshness are required");
  const cycleNow = argumentValue(args, "--cycle-clock");
  const recurringNow = argumentValue(args, "--recurring-now");
  const recurringPolicy = argumentValue(args, "--recurring-policy");
  const recurringFromRuntime = args.includes("--recurring");
  const daily = argumentValue(args, "--daily");
  const limit = { daily: daily === null ? 10 : Number(daily), monthly: 100 };
  const fixtureArgument = argumentValue(args, "--fixture");
  if (args.includes("--crash-after-start")) process.env.ADMISSION_SETTLEMENT_FAULT = "eio";
  const runtime = await loadDurableRuntime();
  await loadQualifiedRuntime();
  let state = null;
  try {
    // Inside the guard: a contender that cannot take the run lock has to report
    // that as a reason, not as an uncaught stack.
    state = openDurableState({ runtime, stateRoot });
    const seed = argumentValue(args, "--seed-queue");
    if (seed) seedQueuedWork({ state, count: Number(seed) });
    if (args.includes("--corrupt-accounting")) damageAccounting(state, "torn");
    if (args.includes("--foreign-request")) damageAccounting(state, "foreign");
    if (args.includes("--seed-synthetic-registry")) {
      // Explicit disposable fixture setup, and the only place synthetic
      // registry initialization belongs. It is a separate action: no cycle runs
      // in the same invocation, so it can never be part of recurring execution.
      await syncSyntheticDurableManifest({ runtime, state });
      process.stdout.write(`${JSON.stringify({ seededSyntheticRegistry: true }, null, 2)}\n`);
    } else if (args.includes("--seed-only")) {
      process.stdout.write(`${JSON.stringify({ seeded: Number(seed || 0) }, null, 2)}\n`);
    } else {
      // Read after any seeding: queue rows are stamped by the ledger's own
      // clock, and a cycle clock taken before them would find its own input not
      // yet due. `--cycle-clock` pins only the A3 evidence cycle.
      const now = recurringNow === null ? Date.now() : Date.parse(recurringNow);
      const result = await runQueuedFreshnessCycle({
        runtime,
        state,
        freshnessDirectory,
        runnerId: argumentValue(args, "--runner") || "freshness-runner",
        limit,
        // `--not-due` runs the cycle from an instant before the rows were
        // queued, which is what "nothing is due yet" actually looks like.
        now: now - (args.includes("--not-due") ? 60_000 : 0),
        cycleNow,
        recurringPolicies: recurringPolicy === null ? [] : JSON.parse(recurringPolicy),
        recurringFromRuntime,
        // Explicit and local: maintenance is a thing this invocation was asked
        // to do, never a side effect of scheduling.
        maintain: args.includes("--maintain"),
        crashOnUnresolvedAccounting: args.includes("--crash-after-start"),
        callerAccounting: args.includes("--assert-known")
          ? { known: true, unresolvedRequests: 0 }
          : null,
        fixtureBody: fixtureArgument === null
          ? null
          : await buildSyntheticFixtureBody({ overrides: JSON.parse(fixtureArgument) }),
      });
      const { attempts, ...reportable } = result;
      process.stdout.write(`${JSON.stringify({ ...reportable, attempts }, null, 2)}\n`);
      process.stdout.write("\nQUEUED FRESHNESS CYCLE. Authoritative credit: NONE.\n");
      if (result.reconciliation.includes("UNKNOWN_ACCOUNTING")) {
        process.stderr.write(`UNKNOWN_ACCOUNTING: ${result.exposure.reason} (${result.exposure.validatorReason ?? "n/a"})\n`);
        process.exitCode = 1;
      }
    }
  } catch (error) {
    process.stderr.write(`${String(error?.code || "RUN_FAILED")}: ${String(error?.message || error)}\n`);
    process.exitCode = 1;
  } finally {
    state?.close();
  }
}
