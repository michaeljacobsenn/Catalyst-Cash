// Two reproduced defects in A5 checkpoint 2, both driven through the real
// runner.
//
// 1. `nextEligibleAt` reported the first constraint that happened to be
//    checked, not the one that actually governs. A candidate due in a minute
//    with a five-second retry backoff was reported as eligible in five seconds.
//    Eligibility is the latest of every applicable constraint, not the earliest.
//
// 2. Work identity had no occurrence in it. `id#retryCount@revision` is the
//    same string for today's due occurrence and tomorrow's, so the second one
//    was reported ALREADY_EXECUTED and never ran. The occurrence has to be part
//    of the identity that scheduling, reservation and the execution claim all
//    share — and it has to come from the nominal due time, never from now, the
//    jittered time or a retry backoff.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { budgetState, reservationFacts } from "./freshness-budget-ledger.mjs";
import { scheduleFreshnessWork } from "./freshness-due-schedule.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import { runFreshnessCycle, workRequestId } from "./freshness-run.mjs";
import { NOT_SELECTED } from "./freshness-work-selection.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(HERE, "freshness-run.mjs");
const temporaryDirectories = [];

function directory(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return created;
}

const at = (iso) => Date.parse(iso);
const NOW = at("2026-09-09T12:00:00.000Z");
const DAY = 86_400_000;
const KNOWN = { known: true, unresolvedRequests: 0 };
const AGGREGATE = { daily: 10, monthly: 100 };

function candidate(overrides = {}) {
  return { id: "record-a", revision: "rev-1", estimatedCost: 1, kind: "MAINTENANCE", ...overrides };
}

async function cycle(state, { candidates, now = NOW, ...options } = {}) {
  const executed = [];
  const summary = await runFreshnessCycle({
    directory: state,
    runnerId: "runner-a",
    limit: AGGREGATE,
    accounting: KNOWN,
    now,
    candidates,
    execute: async (item) => {
      executed.push(item.id);
      return { cost: 1 };
    },
    ...options,
  });
  return { summary, executed };
}

function claims(state) {
  return readExecutionJournal(state).attempts;
}

function cycleInChildProcess(state, { candidates, now = NOW, runnerId = "runner-a" }) {
  const script = `
    const { runFreshnessCycle } = await import(${JSON.stringify(RUN)});
    const executed = [];
    const summary = await runFreshnessCycle({ ...${JSON.stringify({
    directory: state, runnerId, limit: AGGREGATE, accounting: KNOWN, now, candidates,
  })}, execute: async (item) => { executed.push(item.id); return { cost: 1 }; } });
    process.stdout.write(JSON.stringify({ executed, executorCalls: summary.executorCalls }));
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8", timeout: 120_000,
  });
}

afterAll(() => {
  for (const created of temporaryDirectories) fs.rmSync(created, { recursive: true, force: true });
});

describe("the reported next eligible time is the one that actually governs", () => {
  it("reports the later constraint when the due time is after the backoff", async () => {
    const state = directory("occurrence-later-due-");
    const { summary, executed } = await cycle(state, {
      candidates: [candidate({ dueAt: NOW + 60_000, retryNotBefore: NOW + 5_000 })],
    });
    expect(executed).toEqual([]);
    const deferred = summary.schedule.deferred[0];
    // Five seconds is when the backoff lapses; it is not when this can run.
    expect(deferred.nextEligibleAt).toBe(new Date(NOW + 60_000).toISOString());
    expect(deferred.reason).toBe(NOT_SELECTED.NOT_YET_DUE);
    expect(summary.schedule.nextEligibleAt).toBe(new Date(NOW + 60_000).toISOString());
  }, 60_000);

  it("reports the later constraint when the backoff is after the due time", async () => {
    const state = directory("occurrence-later-backoff-");
    const { summary } = await cycle(state, {
      candidates: [candidate({ dueAt: NOW + 5_000, retryNotBefore: NOW + 60_000 })],
    });
    const deferred = summary.schedule.deferred[0];
    expect(deferred.nextEligibleAt).toBe(new Date(NOW + 60_000).toISOString());
    expect(deferred.reason).toBe(NOT_SELECTED.IN_RETRY_BACKOFF);
  }, 60_000);

  it("reports one boundary when both constraints fall at the same instant", () => {
    const scheduled = scheduleFreshnessWork({
      candidates: [candidate({ dueAt: NOW + 30_000, retryNotBefore: NOW + 30_000 })],
      now: NOW,
      jitterMs: 0,
    });
    expect(scheduled.deferred[0].nextEligibleAt).toBe(new Date(NOW + 30_000).toISOString());
    expect(scheduled.nextEligibleAt).toBe(new Date(NOW + 30_000).toISOString());
  });

  it("includes jitter in the boundary it reports", () => {
    const row = candidate({ dueAt: NOW + 10_000, retryNotBefore: NOW + 12_000 });
    const scheduled = scheduleFreshnessWork({ candidates: [row], now: NOW, jitterMs: 600_000 });
    const jittered = scheduled.scheduled[0].dueAt;
    expect(jittered).toBeGreaterThan(NOW + 12_000);
    expect(scheduled.deferred[0].nextEligibleAt).toBe(new Date(jittered).toISOString());
    expect(scheduled.deferred[0].reason).toBe(NOT_SELECTED.NOT_YET_DUE);
  });

  it("runs at the effective boundary and not one millisecond before it", async () => {
    const constrained = () => [candidate({ dueAt: NOW + 60_000, retryNotBefore: NOW + 5_000 })];
    const early = directory("occurrence-boundary-early-");
    expect((await cycle(early, { candidates: constrained(), now: NOW + 59_999 })).executed).toEqual([]);
    const exact = directory("occurrence-boundary-exact-");
    expect((await cycle(exact, { candidates: constrained(), now: NOW + 60_000 })).executed).toEqual(["record-a"]);
  }, 60_000);
});

describe("each nominal occurrence is its own work", () => {
  it("executes a later occurrence of unchanged work and suppresses each replay", async () => {
    const state = directory("occurrence-consecutive-");
    const dayOne = candidate({ dueAt: NOW });
    const dayTwo = candidate({ dueAt: NOW + DAY });

    const a = await cycle(state, { candidates: [dayOne] });
    expect(a.executed).toEqual(["record-a"]);

    const replayA = await cycle(state, { candidates: [dayOne] });
    expect(replayA.executed).toEqual([]);
    expect(replayA.summary.alreadyExecutedIds).toEqual(["record-a"]);

    const b = await cycle(state, { candidates: [dayTwo], now: NOW + DAY });
    expect(b.executed).toEqual(["record-a"]);

    const replayB = await cycle(state, { candidates: [dayTwo], now: NOW + DAY });
    expect(replayB.executed).toEqual([]);
    expect(replayB.summary.alreadyExecutedIds).toEqual(["record-a"]);

    // Two occurrences: two claims, two reservations, two settled requests.
    const settled = claims(state).filter((entry) => entry.status === "SETTLED");
    expect(settled).toHaveLength(2);
    expect(new Set(settled.map((entry) => entry.requestId)).size).toBe(2);
    expect(new Set(settled.map((entry) => entry.token)).size).toBe(2);
    expect(reservationFacts({ directory: state })).toHaveLength(2);
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW + DAY }).spent).toBe(2);
  }, 120_000);

  it("takes the occurrence from the nominal due time, not from now or jitter", () => {
    const row = candidate({ dueAt: NOW });
    const plain = scheduleFreshnessWork({ candidates: [row], now: NOW, jitterMs: 0 });
    const jittered = scheduleFreshnessWork({ candidates: [row], now: NOW + 1234, jitterMs: 600_000 });
    // Jitter moved the scheduled instant; the occurrence it belongs to did not.
    expect(jittered.scheduled[0].dueAt).not.toBe(plain.scheduled[0].dueAt);
    expect(workRequestId(jittered.scheduled[0])).toBe(workRequestId(plain.scheduled[0]));
    // A retry backoff is not an occurrence either.
    const delayed = scheduleFreshnessWork({
      candidates: [candidate({ dueAt: NOW, retryNotBefore: NOW + 900_000 })], now: NOW, jitterMs: 0,
    });
    expect(workRequestId(delayed.scheduled[0])).toBe(workRequestId(plain.scheduled[0]));
  });

  it("gives equivalent timestamp representations the same identity", () => {
    const asNumber = scheduleFreshnessWork({ candidates: [candidate({ dueAt: NOW })], now: NOW });
    const asIso = scheduleFreshnessWork({
      candidates: [candidate({ dueAt: new Date(NOW).toISOString() })], now: NOW,
    });
    expect(workRequestId(asIso.scheduled[0])).toBe(workRequestId(asNumber.scheduled[0]));
  });

  it("keeps retry semantics inside one occurrence", async () => {
    const state = directory("occurrence-retry-");
    const first = await cycle(state, { candidates: [candidate({ dueAt: NOW, retryCount: 0 })] });
    expect(first.executed).toEqual(["record-a"]);
    // A retry of the same occurrence is a different attempt and runs.
    const retry = await cycle(state, { candidates: [candidate({ dueAt: NOW, retryCount: 1 })] });
    expect(retry.executed).toEqual(["record-a"]);
    expect(new Set(claims(state).map((entry) => entry.requestId)).size).toBe(2);
  }, 60_000);

  it("keeps same-occurrence contention safe across processes", () => {
    const state = directory("occurrence-contention-");
    const candidates = [candidate({ dueAt: NOW - 1000 })];
    const runs = ["a", "b"].map((suffix) =>
      cycleInChildProcess(state, { candidates, runnerId: `runner-${suffix}` }));
    for (const run of runs) expect(run.status).toBe(0);
    const outcomes = runs.map((run) => JSON.parse(run.stdout));
    expect(outcomes.reduce((sum, outcome) => sum + outcome.executorCalls, 0)).toBe(1);
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).spent).toBe(1);
  }, 120_000);
});

describe("records written before occurrences existed are honoured, not reinterpreted", () => {
  const legacyId = "record-a#0@rev-1";

  /**
   * A genuine pre-change record: a caller that schedules nothing produces the
   * legacy identity through the real runner, with a real reservation and a real
   * accounting association. Hand-writing one would fabricate a token the ledger
   * never issued, which the runner rightly refuses.
   */
  async function withLegacyClaim(prefix) {
    const state = directory(prefix);
    const first = await cycle(state, { candidates: [candidate()] });
    expect(first.executed).toEqual(["record-a"]);
    expect(claims(state).map((entry) => entry.requestId)).toEqual([legacyId]);
    return state;
  }

  it("does not re-execute an occurrence a legacy claim already covered", async () => {
    const state = await withLegacyClaim("occurrence-legacy-covered-");
    // Due before the legacy attempt was claimed: that attempt plausibly covered
    // it, so it is not run again.
    const { executed, summary } = await cycle(state, { candidates: [candidate({ dueAt: NOW - 1000 })] });
    expect(executed).toEqual([]);
    expect(summary.alreadyExecutedIds).toEqual(["record-a"]);
    // The historical record is left exactly as it was.
    expect(claims(state).map((entry) => entry.requestId)).toEqual([legacyId]);
  }, 60_000);

  it("still runs an occurrence that falls after the legacy claim was made", async () => {
    const state = await withLegacyClaim("occurrence-legacy-later-");
    const { executed } = await cycle(state, {
      candidates: [candidate({ dueAt: NOW + DAY })], now: NOW + DAY,
    });
    expect(executed).toEqual(["record-a"]);
    expect(claims(state).map((entry) => entry.requestId).sort())
      .toEqual([legacyId, `${legacyId}~${new Date(NOW + DAY).toISOString()}`].sort());
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW + DAY }).spent).toBe(2);
  }, 60_000);

  it("leaves a caller that schedules nothing on the legacy identity", () => {
    expect(workRequestId(candidate())).toBe(legacyId);
  });
});
