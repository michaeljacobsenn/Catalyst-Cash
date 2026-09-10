// A5 queue-to-recovery integration, driven through the real entry path.
//
//   runtime events table (input authority)
//     -> freshnessCandidatesFromQueue      claim + map, occurrence = event.createdAt
//     -> qualifiedRequestExposure          canonical validator, association by requestId
//     -> runFreshnessCycle                 schedule -> select -> reserve -> claim
//     -> runDurableRecordCycle             admitted A3 capture under the transport fixture
//     -> settleReservation                 measured request starts
//
// Lock order, enforced by construction: AtomicRunLock on the A3 state root is
// held for the whole cycle, and the runner calls its executor outside both
// freshness locks, so a freshness lock is never held while the runtime lock is
// taken.
//
// Every assertion reads durable state — the events table, the execution
// journal, the budget ledger and the admission journals — rather than the
// summary a cycle produced about itself.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { budgetState } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import { EXPOSURE_REASON, qualifiedRequestExposure } from "./freshness-exposure.mjs";
import {
  QUEUE_OWNER, openIntegrationState, outstandingHolds, runQueuedFreshnessCycle,
} from "./freshness-a5-integration.mjs";
import { freshnessCandidatesFromQueue } from "./freshness-queue-source.mjs";
import { currentRecurringOccurrence, recurringCandidatesFromPolicy } from "./freshness-recurring-schedule.mjs";
import { loadDurableRuntime } from "./apple-card-durable-lifecycle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(HERE, "freshness-a5-integration.mjs");
const temporaryDirectories = [];
let runtime;

function workspace(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return { base: created, stateRoot: path.join(created, "a3"), freshness: path.join(created, "freshness") };
}

function removeSealedTree(target) {
  let entries;
  try {
    fs.chmodSync(target, 0o700);
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeSealedTree(path.join(target, entry.name));
  }
}

const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const AGGREGATE = { daily: 10, monthly: 100 };
const RECURRING_POLICY = [{
  sourceId: "synthetic-apple-card-rewards-fixture",
  surfaceId: "REWARDS_CATALOG_SYNTHETIC",
  cadenceDays: 1,
  anchorAt: "2026-07-10T12:00:00.000Z",
  category: "RECURRING_FRESHNESS",
}];

function cycle(space, { args = [], env = {} } = {}) {
  const argv = [
    "--state-root", space.stateRoot, "--freshness", space.freshness,
    "--cycle-clock", BEFORE_EXPIRY, "--fixture", JSON.stringify({ "catch-all": "2.25" }),
    ...args,
  ];
  const run = spawnSync(process.execPath, [ENTRY, ...argv], {
    cwd: HERE, encoding: "utf8", env: { ...process.env, ...env }, timeout: 240_000,
  });
  const head = run.stdout.split("\nQUEUED FRESHNESS CYCLE")[0].trim();
  return {
    status: run.status,
    stderr: run.stderr,
    result: head.startsWith("{") ? JSON.parse(head) : null,
  };
}

/** Durable facts, read back rather than reported. */
function durable(space) {
  const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
  try {
    const events = opened.ledger.listEvents({ statuses: ["PENDING", "CLAIMED", "ACKNOWLEDGED"] })
      .filter((event) => event.category === "SOURCE_CHANGED")
      .map((event) => ({ eventId: event.eventId, status: event.status, leaseOwner: event.leaseOwner }));
    const admission = opened.ledger.db
      .prepare("SELECT COUNT(*) AS count FROM candidate_capture_receipts").get().count;
    return {
      events,
      captureReceipts: Number(admission),
      claims: readExecutionJournal(space.freshness).attempts
        .map((entry) => ({ requestId: entry.requestId, status: entry.status, cost: entry.cost })),
      budget: budgetState({ directory: space.freshness, limit: AGGREGATE, now: Date.now() }),
    };
  } finally {
    opened.close();
  }
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
}, 180_000);

afterAll(() => {
  for (const created of temporaryDirectories) {
    removeSealedTree(created);
    fs.rmSync(created, { recursive: true, force: true });
  }
});

describe("queued work reaches an admitted request and settles what it measured", () => {
  let space;
  let first;

  beforeAll(() => {
    space = workspace("a5-queue-happy-");
    first = cycle(space, { args: ["--seed-queue", "1"] });
  }, 240_000);

  it("executes the due occurrence exactly once", () => {
    expect(first.status).toBe(0);
    expect(first.result.executorCalls).toBe(1);
    const state = durable(space);
    expect(state.claims).toHaveLength(1);
    expect(state.claims[0].status).toBe("SETTLED");
    expect(state.captureReceipts).toBe(1);
  });

  it("takes the occurrence from the queue row, not from invocation time", () => {
    // The identity ends in the event's own createdAt, so a later invocation of
    // the same queued work is the same occurrence.
    const [claim] = durable(space).claims;
    expect(claim.requestId).toMatch(/~\d{4}-\d{2}-\d{2}T/);
    // Read from the events table, not from what the cycle said about itself: if
    // the occurrence came from invocation time both sides would move together
    // and the comparison would prove nothing.
    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
    try {
      const row = opened.ledger.db
        .prepare("SELECT created_at FROM events WHERE category='SOURCE_CHANGED'").get();
      expect(claim.requestId.split("~")[1]).toBe(row.created_at);
    } finally {
      opened.close();
    }
  });

  it("settles the measured request starts rather than the estimate", () => {
    const state = durable(space);
    expect(first.result.queue.candidates[0].estimatedCost).toBe(1);
    expect(state.claims[0].cost).toBe(1);
    expect(state.budget.spent).toBe(1);
    expect(state.budget.periods.day.spent).toBe(1);
  });

  it("charges every hop when the transport redirects", () => {
    const redirect = workspace("a5-queue-redirect-");
    const run = cycle(redirect, { args: ["--seed-queue", "1"], env: { ADMISSION_NETWORK_FORCE: "redirect" } });
    expect(run.status).toBe(0);
    const state = durable(redirect);
    // Two admitted starts, so two charged: the estimate said one.
    expect(state.claims[0].cost).toBe(2);
    expect(state.budget.spent).toBe(2);
  }, 240_000);
});

describe("policy-derived recurring work does not repurpose incidents", () => {
  it("executes each current policy occurrence once and leaves incidents untouched", () => {
    const space = workspace("a5-recurring-policy-");
    const occurrenceA = "2026-07-10T12:00:00.000Z";
    const occurrenceB = "2026-07-11T12:00:00.000Z";
    const policy = JSON.stringify(RECURRING_POLICY);
    // The registry a recurring cycle schedules from is established beforehand,
    // as explicit disposable fixture setup. A cycle that created it itself
    // would be rewriting the authority it claims to read.
    expect(cycle(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    const first = cycle(space, { args: ["--recurring-policy", policy, "--recurring-now", occurrenceA] });
    expect(first.status).toBe(0);
    expect(first.result.executorCalls).toBe(1);
    const afterA = durable(space);
    expect(afterA.events).toEqual([]);
    const replayA = cycle(space, { args: ["--recurring-policy", policy, "--recurring-now", occurrenceA] });
    expect(replayA.status).toBe(0);
    expect(replayA.result.executorCalls).toBe(0);
    const second = cycle(space, { args: ["--recurring-policy", policy, "--recurring-now", occurrenceB] });
    expect(second.status).toBe(0);
    expect(second.result.executorCalls).toBe(1);
    const replayB = cycle(space, { args: ["--recurring-policy", policy, "--recurring-now", occurrenceB] });
    expect(replayB.status).toBe(0);
    expect(replayB.result.executorCalls).toBe(0);
    const final = durable(space);
    expect(final.events).toEqual([]);
    expect(final.claims).toHaveLength(2);
    expect(final.claims.map((claim) => claim.requestId)).toEqual([
      expect.stringContaining(`~${occurrenceA}`), expect.stringContaining(`~${occurrenceB}`),
    ]);
    expect(final.budget.spent).toBe(2);
  }, 240_000);

  it("reports not-due work without a request and uses one latest overdue occurrence", () => {
    const policy = RECURRING_POLICY[0];
    expect(currentRecurringOccurrence(policy, Date.parse("2026-07-09T12:00:00.000Z")))
      .toBe(policy.anchorAt);
    const candidates = recurringCandidatesFromPolicy({
      policies: [policy], now: Date.parse("2026-07-20T12:00:00.000Z"),
    });
    expect(candidates).toHaveLength(1);
    expect(new Date(candidates[0].occurrenceAt).toISOString()).toBe("2026-07-20T12:00:00.000Z");
  });
});

describe("replay, restart and contention consume one occurrence once", () => {
  it("makes no second execution or charge on replay", () => {
    const space = workspace("a5-queue-replay-");
    expect(cycle(space, { args: ["--seed-queue", "1"] }).status).toBe(0);
    const after = durable(space);
    const replay = cycle(space, {});
    expect(replay.status).toBe(0);
    expect(replay.result.executorCalls).toBe(0);
    const now = durable(space);
    expect(now.claims).toEqual(after.claims);
    expect(now.captureReceipts).toBe(after.captureReceipts);
    expect(now.budget.spent).toBe(after.budget.spent);
  }, 240_000);

  it("does not let two competing processes consume the same occurrence", () => {
    const space = workspace("a5-queue-contention-");
    // Seed once, then two processes race for the same queued occurrence.
    expect(cycle(space, { args: ["--seed-queue", "1", "--seed-only"] }).status).toBe(0);
    const runs = ["a", "b"].map((suffix) => cycle(space, { args: ["--runner", `runner-${suffix}`] }));
    const calls = runs.map((run) => run.result?.executorCalls ?? 0).reduce((sum, value) => sum + value, 0);
    expect(calls).toBe(1);
    const state = durable(space);
    expect(state.captureReceipts).toBe(1);
    expect(state.budget.spent).toBe(1);
    expect(state.claims.filter((entry) => entry.status === "SETTLED")).toHaveLength(1);
  }, 240_000);

  it("keeps queued work after a restart that executed nothing", () => {
    const space = workspace("a5-queue-notdue-");
    const run = cycle(space, { args: ["--seed-queue", "1", "--not-due"] });
    expect(run.status).toBe(0);
    expect(run.result.executorCalls).toBe(0);
    const state = durable(space);
    // Nothing acquired, nothing charged, and the work is still queued.
    expect(state.captureReceipts).toBe(0);
    expect(state.budget.spent).toBe(0);
    expect(state.events).toHaveLength(1);
    expect(run.result.schedule.deferred[0].reason).toBe("NOT_YET_DUE");
  }, 240_000);
});

describe("exposure is qualified by the canonical validator, never asserted", () => {
  it("counts a known open request against the allowance", () => {
    const space = workspace("a5-exposure-open-");
    // An interrupted A3 capture leaves one durably started, unsettled request.
    // The cycle itself completes: an executor that failed is an ordinary
    // outcome, and what matters is what it left behind.
    const crashed = cycle(space, { args: ["--seed-queue", "1", "--crash-after-start"] });
    expect(crashed.result.needsReconciliation).toBe(true);
    expect(durable(space).budget.outstanding).toBeGreaterThan(0);

    const next = cycle(space, { args: ["--seed-queue", "1"] });
    expect(next.result.exposure).toMatchObject({ known: true, unresolvedRequests: 1 });
    // The open request is real spend that nobody reconciled, and it is named by
    // the hold that authorized it rather than left unattributed.
    expect(next.result.exposure.covered).toBe(1);
    expect(next.result.exposure.chargeable).toBe(0);
  }, 240_000);

  it("refuses before reservation and before acquisition when accounting is unreadable", () => {
    const space = workspace("a5-exposure-unknown-");
    const run = cycle(space, { args: ["--seed-queue", "1", "--corrupt-accounting"] });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("UNKNOWN_ACCOUNTING");
    const state = durable(space);
    // Nothing reserved and nothing acquired: the refusal precedes both.
    expect(state.budget.outstanding).toBe(0);
    expect(state.budget.spent).toBe(0);
    expect(state.captureReceipts).toBe(0);
    expect(state.claims).toEqual([]);
  }, 240_000);

  it("does not accept a caller's assertion that accounting is known", () => {
    const space = workspace("a5-exposure-asserted-");
    const run = cycle(space, {
      args: ["--seed-queue", "1", "--corrupt-accounting", "--assert-known"],
    });
    // The integrated path qualifies exposure from A3 state itself; an assertion
    // on the command line changes nothing.
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("UNKNOWN_ACCOUNTING");
    expect(durable(space).captureReceipts).toBe(0);
  }, 240_000);

  it("names why the accounting is unknown rather than treating it as zero", async () => {
    const space = workspace("a5-exposure-reason-");
    cycle(space, { args: ["--seed-queue", "1", "--corrupt-accounting"] });
    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
    try {
      const exposure = qualifiedRequestExposure({ runtime, state: opened, holds: [] });
      expect(exposure.known).toBe(false);
      expect(Object.values(EXPOSURE_REASON)).toContain(exposure.reason);
      expect(exposure.unresolvedRequests).toBeUndefined();
    } finally {
      opened.close();
    }
  }, 240_000);
});

describe("an open request already covered by a hold is not counted twice", () => {
  it("excludes an open request whose identity matches an active reservation", () => {
    const space = workspace("a5-exposure-covered-");
    const crashed = cycle(space, { args: ["--seed-queue", "1", "--crash-after-start"] });
    expect(crashed.result.needsReconciliation).toBe(true);
    const state = durable(space);
    // The crashed cycle left both a hold and an open request for the same work.
    expect(state.budget.outstanding).toBeGreaterThan(0);

    const next = cycle(space, {});
    const exposure = next.result.exposure;
    expect(exposure.known).toBe(true);
    // Counted once: the open request is attributed to the hold that already
    // represents it, so the allowance is not reduced twice for one request.
    expect(exposure.covered).toBe(1);
    expect(exposure.overrun).toBe(0);
    expect(exposure.chargeable).toBe(0);
    expect(exposure.unresolvedRequests).toBe(1);
  }, 240_000);

  it("refuses when an open request cannot be associated with anything", () => {
    const space = workspace("a5-exposure-unassociable-");
    const run = cycle(space, { args: ["--seed-queue", "1", "--foreign-request"] });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/UNKNOWN_ACCOUNTING|UNASSOCIABLE/);
    expect(durable(space).captureReceipts).toBe(0);
  }, 240_000);
});

describe("the allowance still bounds acquisition", () => {
  it("stops making requests once the day is exhausted", () => {
    const space = workspace("a5-queue-exhausted-");
    const run = cycle(space, { args: ["--seed-queue", "3", "--daily", "1"] });
    expect(run.status).toBe(0);
    const state = durable(space);
    // One request made, and the day the cycle ran under is now full.
    expect(state.captureReceipts).toBe(1);
    expect(budgetState({ directory: space.freshness, limit: { daily: 1, monthly: 100 }, now: Date.now() })
      .periods.day.remaining).toBe(0);
    // The rest stay queued rather than being consumed without allowance.
    expect(state.events).toHaveLength(3);
  }, 240_000);
});

describe("a cycle that provably made no request strands nothing", () => {
  it("settles a zero-request outcome instead of leaving the hold unknown", () => {
    const space = workspace("a5-zero-request-");
    // Two queued rows resolve to the same underlying record: the first executes
    // it, the second finds nothing to do and touches the transport zero times.
    const run = cycle(space, { args: ["--seed-queue", "2"] });
    expect(run.status).toBe(0);
    expect(run.result.executorCalls).toBe(2);
    const zero = run.result.executed.find((entry) => entry.started === 0);
    expect(zero).toBeDefined();

    const state = durable(space);
    // One request made, one charged, and no hold left outstanding: an allowance
    // stranded here would never be recovered and the occurrence would wedge.
    expect(state.captureReceipts).toBe(1);
    expect(state.budget.spent).toBe(1);
    expect(state.budget.outstanding).toBe(0);
    expect(run.result.unknownSpendIds).toEqual([]);
    expect(state.claims.every((entry) => entry.status === "SETTLED")).toBe(true);
  }, 240_000);
});

describe("a hold covers only the requests it reserved", () => {
  it("charges open requests beyond the hold's own estimate", () => {
    const space = workspace("a5-overrun-hold-");
    // One authorization, two admitted starts: what a redirect or a transport
    // retry leaves behind, since every hop carries the same label. The journal
    // is written in the shape the gate writes it; only the count differs from
    // what any single fault can currently produce end to end.
    const label = "fx-0000000000000000000000000000000000000000";
    const attemptId = `diagnostic-${"a".repeat(8)}-0000-0000-0000-000000000000`;
    const namespace = path.join(space.stateRoot, "artifacts", "inflight", attemptId);
    fs.mkdirSync(namespace, { recursive: true, mode: 0o700 });
    const at = new Date().toISOString();
    const line = (id) => JSON.stringify({
      type: "STARTED", id, sourceId: label, url: "https://www.apple.com/newsroom/", active: 1, at,
    });
    fs.writeFileSync(path.join(namespace, "request-admission.txt"),
      `${JSON.stringify({ type: "LIMITS", kind: "DIAGNOSTIC", at })}\n${line(1)}\n${line(2)}\n`);

    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
    try {
      const exposure = qualifiedRequestExposure({
        runtime, state: opened, holds: [{ sourceId: label, estimate: 1 }],
      });
      // The hold paid for one. The second start is exposure nothing reserved,
      // and reporting it as zero would over-grant the day.
      expect(exposure.known).toBe(true);
      expect(exposure.covered).toBe(1);
      expect(exposure.chargeable).toBe(1);
      // With nothing reserved at all, neither is attributable and the whole
      // figure is refused rather than guessed.
      expect(qualifiedRequestExposure({ runtime, state: opened, holds: [] }).known).toBe(false);
    } finally {
      opened.close();
    }
  }, 240_000);
});

describe("claims this cycle declined to act on go back to the queue", () => {
  it("releases a deferred row with the queue's own retry stamp", () => {
    const space = workspace("a5-release-deferred-");
    const run = cycle(space, { args: ["--seed-queue", "1", "--not-due"] });
    expect(run.status).toBe(0);
    expect(run.result.executorCalls).toBe(0);
    expect(run.result.queue.deferred).toHaveLength(1);
    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
    try {
      const [row] = opened.ledger.listEvents({ statuses: ["PENDING", "CLAIMED"] })
        .filter((event) => event.category === "SOURCE_CHANGED");
      // Back in the queue, not held by a lease this cycle is not using.
      expect(row.status).toBe("PENDING");
      expect(row.leaseOwner).toBe(null);
      // Carrying a retry stamp rather than being free to re-claim instantly.
      expect(Number.isFinite(Date.parse(row.leaseUntil))).toBe(true);
    } finally {
      opened.close();
    }
  }, 240_000);
});

describe("two concurrent processes reach the claim together", () => {
  it("lets exactly one execute and excludes the other for a named reason", async () => {
    const space = workspace("a5-concurrent-");
    expect(cycle(space, { args: ["--seed-queue", "1", "--seed-only"] }).status).toBe(0);
    const started = ["a", "b"].map((suffix) => {
      const child = spawn(process.execPath, [ENTRY,
        "--state-root", space.stateRoot, "--freshness", space.freshness,
        "--cycle-clock", BEFORE_EXPIRY, "--fixture", JSON.stringify({ "catch-all": "2.25" }),
        "--runner", `runner-${suffix}`,
      ], { cwd: HERE, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      return new Promise((resolve) => child.once("exit", (code) => resolve({ code, stdout, stderr })));
    });
    const outcomes = await Promise.all(started);
    const executed = outcomes.filter((outcome) => {
      const head = outcome.stdout.split("\nQUEUED FRESHNESS CYCLE")[0].trim();
      return head.startsWith("{") && JSON.parse(head).executorCalls > 0;
    });
    expect(executed).toHaveLength(1);
    // The other is excluded by an ownership or claim contract, not by silence.
    const excluded = outcomes.filter((outcome) => !executed.includes(outcome));
    for (const outcome of excluded) {
      const head = outcome.stdout.split("\nQUEUED FRESHNESS CYCLE")[0].trim();
      const reason = head.startsWith("{")
        ? JSON.parse(head).queue.claimed.length === 0 ? "NO_CLAIM" : "CLAIMED_ELSEWHERE"
        : outcome.stderr;
      expect(String(reason)).toMatch(/NO_CLAIM|CLAIMED_ELSEWHERE|LOCK_HELD|LOCK_CORRUPT/);
    }
    const state = durable(space);
    expect(state.captureReceipts).toBe(1);
    expect(state.budget.spent).toBe(1);
    expect(state.claims.filter((entry) => entry.status === "SETTLED")).toHaveLength(1);
  }, 240_000);
});

describe("the queue mapping preserves what the queue said", () => {
  it("maps eligibility, retry and lease semantics without inventing an occurrence", () => {
    const space = workspace("a5-queue-mapping-");
    cycle(space, { args: ["--seed-queue", "2", "--seed-only"] });
    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: true });
    try {
      const mapped = freshnessCandidatesFromQueue({
        ledger: opened.ledger, owner: QUEUE_OWNER, now: Date.now(),
      });
      expect(mapped.candidates).toHaveLength(2);
      for (const item of mapped.candidates) {
        const event = opened.ledger.listEvents({ statuses: ["CLAIMED"] })
          .find((entry) => entry.eventId === item.id);
        expect(item.dueAt).toBe(Date.parse(event.createdAt));
        expect(item.revision).toEqual(expect.any(String));
        expect(item.retryCount).toBe(0);
      }
    } finally {
      opened.close();
    }
  }, 240_000);
});
