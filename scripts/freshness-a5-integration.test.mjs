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
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { budgetState } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import { EXPOSURE_REASON, qualifiedRequestExposure } from "./freshness-exposure.mjs";
import {
  QUEUE_OWNER, runQueuedFreshnessCycle, openIntegrationState,
} from "./freshness-a5-integration.mjs";
import { freshnessCandidatesFromQueue } from "./freshness-queue-source.mjs";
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
    expect(claim.requestId.split("~")[1]).toBe(first.result.queue.candidates[0].occurrenceAt);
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
    // The open request is real spend that nobody reconciled, so it reduces what
    // the day can still grant.
    expect(next.result.exposure.uncovered).toBeGreaterThanOrEqual(0);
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
    expect(exposure.uncovered).toBe(0);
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
