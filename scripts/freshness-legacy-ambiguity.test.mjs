// A legacy execution record cannot say which occurrence it completed.
//
// The previous correction treated `nominalOccurrence <= legacy.startedAt` as
// coverage. That is timestamp ordering, not evidence: a record written before
// occurrences existed carries no occurrence binding at all, so ordering it
// against a nominal due time establishes nothing. The rule reported every
// earlier occurrence as ALREADY_EXECUTED — two distinct ones, both "done",
// neither ever run.
//
// The correction is to refuse, not to guess. An occurrence whose completion
// would have to be inferred from an unbound legacy record is ambiguous and is
// reported as such: no reservation, no claim, no executor call, no charge, and
// nothing released. The historical record and its hold stay exactly as they
// are, and settlement and recovery keep working through the identities they
// were written under.
//
// Every legacy record here is produced by the real runner, because a
// hand-written one would carry a token the ledger never issued.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { budgetState, reservationFacts } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import { RUN_OUTCOME, runFreshnessCycle, workRequestId } from "./freshness-run.mjs";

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
const LEGACY_ID = "record-a#0@rev-1";

function candidate(overrides = {}) {
  return { id: "record-a", revision: "rev-1", estimatedCost: 1, kind: "MAINTENANCE", ...overrides };
}

async function cycle(state, { candidates, now = NOW, execute, ...options } = {}) {
  const executed = [];
  const summary = await runFreshnessCycle({
    directory: state,
    runnerId: "runner-a",
    limit: AGGREGATE,
    accounting: KNOWN,
    now,
    candidates,
    execute: execute ?? (async (item) => {
      executed.push(item.id);
      return { cost: 1 };
    }),
    ...options,
  });
  return { summary, executed };
}

const claims = (state) => readExecutionJournal(state).attempts;
const durable = (state) => ({
  claims: claims(state).map((entry) => ({ requestId: entry.requestId, status: entry.status, token: entry.token })),
  reservations: reservationFacts({ directory: state }).length,
  budget: budgetState({ directory: state, limit: AGGREGATE, now: NOW }),
});

/** A completed legacy record: an unscheduled caller, run for real. */
async function legacyCompletion(prefix) {
  const state = directory(prefix);
  const { executed } = await cycle(state, { candidates: [candidate()] });
  expect(executed).toEqual(["record-a"]);
  expect(claims(state).map((entry) => entry.requestId)).toEqual([LEGACY_ID]);
  expect(claims(state)[0].status).toBe("SETTLED");
  return state;
}

/** An interrupted legacy record: claimed, never finished, hold outstanding. */
async function legacyInterruption(prefix) {
  const state = directory(prefix);
  await cycle(state, {
    candidates: [candidate()],
    execute: async () => { throw new Error("interrupted mid-execution"); },
  });
  const [attempt] = claims(state);
  expect(attempt).toMatchObject({ requestId: LEGACY_ID, status: "STARTED" });
  expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).outstanding).toBe(1);
  return state;
}

function expectAmbiguous(summary, executed, before, state) {
  expect(executed).toEqual([]);
  expect(summary.alreadyExecutedIds).not.toContain("record-a");
  expect(summary.executorCalls).toBe(0);
  const attempt = summary.attempts.find((entry) => entry.id === "record-a");
  expect(attempt.outcome).toBe(RUN_OUTCOME.LEGACY_OCCURRENCE_AMBIGUOUS);
  expect(summary.legacyAmbiguousIds).toEqual(["record-a"]);
  expect(summary.needsReconciliation).toBe(true);
  // Durable state is untouched: no new claim, no new reservation, no charge,
  // and nothing released.
  expect(durable(state)).toEqual(before);
}

afterAll(() => {
  for (const created of temporaryDirectories) fs.rmSync(created, { recursive: true, force: true });
});

describe("an unbound legacy record cannot complete an occurrence", () => {
  it("refuses two distinct earlier occurrences instead of calling both done", async () => {
    const state = await legacyCompletion("legacy-two-earlier-");
    const before = durable(state);

    const first = await cycle(state, { candidates: [candidate({ dueAt: NOW - DAY })] });
    expectAmbiguous(first.summary, first.executed, before, state);

    const second = await cycle(state, { candidates: [candidate({ dueAt: NOW - 2 * DAY })] });
    expectAmbiguous(second.summary, second.executed, before, state);
  }, 120_000);

  it("refuses an occurrence whose nominal time equals the legacy claim time", async () => {
    const state = await legacyCompletion("legacy-equal-");
    const before = durable(state);
    const claimedAt = Date.parse(claims(state)[0].startedAt);
    const { summary, executed } = await cycle(state, { candidates: [candidate({ dueAt: claimedAt })] });
    expectAmbiguous(summary, executed, before, state);
  }, 60_000);

  it("refuses an occurrence against an interrupted legacy execution and keeps its hold", async () => {
    const state = await legacyInterruption("legacy-interrupted-");
    const before = durable(state);
    const { summary, executed } = await cycle(state, { candidates: [candidate({ dueAt: NOW - DAY })] });
    expectAmbiguous(summary, executed, before, state);
    // Ambiguity never releases an outstanding hold or resolves an unfinished
    // execution: both are still exactly as they were.
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).outstanding).toBe(1);
    expect(claims(state)[0].status).toBe("STARTED");
    expect(summary.unknownSpendIds).toContain("record-a");
  }, 60_000);

  it("refuses a later occurrence too, because ordering never established coverage", async () => {
    const state = await legacyCompletion("legacy-later-");
    const before = durable(state);
    const { summary, executed } = await cycle(state, {
      candidates: [candidate({ dueAt: NOW + DAY })], now: NOW + DAY,
    });
    expectAmbiguous(summary, executed, before, state);
  }, 60_000);
});

describe("everything unambiguous is unaffected", () => {
  it("runs a different work identity that has no legacy record", async () => {
    const state = await legacyCompletion("legacy-other-work-");
    const other = { ...candidate({ dueAt: NOW - DAY }), id: "record-b", revision: "rev-b" };
    const { summary, executed } = await cycle(state, { candidates: [other, candidate({ dueAt: NOW - DAY })] });
    expect(executed).toEqual(["record-b"]);
    expect(summary.legacyAmbiguousIds).toEqual(["record-a"]);
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).spent).toBe(2);
  }, 60_000);

  it("keeps occurrence-aware replay and later occurrences where no legacy record exists", async () => {
    const state = directory("legacy-clean-");
    const dayOne = { ...candidate({ dueAt: NOW }), id: "record-c", revision: "rev-c" };
    const dayTwo = { ...dayOne, dueAt: NOW + DAY };

    expect((await cycle(state, { candidates: [dayOne] })).executed).toEqual(["record-c"]);
    expect((await cycle(state, { candidates: [dayOne] })).executed).toEqual([]);
    expect((await cycle(state, { candidates: [dayTwo], now: NOW + DAY })).executed).toEqual(["record-c"]);
    expect((await cycle(state, { candidates: [dayTwo], now: NOW + DAY })).executed).toEqual([]);
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW + DAY }).spent).toBe(2);
  }, 120_000);

  it("leaves an unscheduled caller on its own identity and lets it replay", async () => {
    const state = await legacyCompletion("legacy-unscheduled-");
    expect(workRequestId(candidate())).toBe(LEGACY_ID);
    const { summary, executed } = await cycle(state, { candidates: [candidate()] });
    expect(executed).toEqual([]);
    expect(summary.alreadyExecutedIds).toEqual(["record-a"]);
    expect(summary.legacyAmbiguousIds).toEqual([]);
  }, 60_000);

  it("still recovers a measured cost that was never charged, by its own identity", async () => {
    const state = directory("legacy-recovery-");
    // A crash after the work finished and before it was charged, on the legacy
    // identity. Recovery reads the journal, not the candidates, so it is
    // unaffected by ambiguity.
    await cycle(state, {
      candidates: [candidate()],
      execute: async () => ({ cost: 3 }),
      leaseMs: 1,
    });
    const journal = readExecutionJournal(state);
    const [attempt] = journal.attempts;
    expect(attempt.status).toBe("SETTLED");
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).spent).toBe(3);
  }, 60_000);
});
