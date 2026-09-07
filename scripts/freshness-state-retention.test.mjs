import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { budgetState, reserveBudget } from "./freshness-budget-ledger.mjs";
import { EXECUTION_JOURNAL_FILE, readExecutionJournal, runFreshnessCycle } from "./freshness-run.mjs";
import { RESTORE_MARKER_FILE } from "./freshness-execution-journal.mjs";
import {
  LEDGER_FILE,
  MANIFEST_FILE,
  RECONCILIATION_FILE,
  assessRestore,
  captureFreshnessState,
  listSnapshots,
  pruneSnapshots,
  readJointFreshnessState,
  restoreFreshnessState,
} from "./freshness-state-retention.mjs";
import { WORK_KIND } from "./freshness-work-selection.mjs";

// Real ledger, real runner, fake work, isolated temporary directories. Nothing
// here schedules, notifies or spends anything.

const NOW = Date.parse("2026-09-07T00:00:00.000Z");
let directory;
let backupDirectory;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "freshness-state-"));
  backupDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "freshness-backup-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
  fs.rmSync(backupDirectory, { recursive: true, force: true });
});

function candidate(id, overrides = {}) {
  return {
    id, kind: WORK_KIND.MAINTENANCE, dueAt: NOW - 1_000, estimatedCost: 10,
    userImpact: "MEDIUM", retryCount: 0, ...overrides,
  };
}

const cycle = (options) => runFreshnessCycle({
  directory, runnerId: "test-runner", now: NOW, limit: 100,
  execute: async () => ({ cost: 10 }), ...options,
});

const capture = (options = {}) => captureFreshnessState({ directory, backupDirectory, now: NOW, ...options });
const bytesOf = (name) => fs.readFileSync(path.join(directory, name));
const ledgerJson = () => JSON.parse(fs.readFileSync(path.join(directory, LEDGER_FILE), "utf8"));

describe("a snapshot is the pair, taken without changing it", () => {
  it("captures both files and what they jointly say", async () => {
    await cycle({ candidates: [candidate("a"), candidate("b")] });
    const manifest = capture({ label: "after two settlements" });

    expect(manifest.files.map(([name]) => name).sort()).toEqual([EXECUTION_JOURNAL_FILE, LEDGER_FILE].sort());
    expect(manifest.coherence).toMatchObject({ readable: true, problems: [] });
    expect(manifest.accounting).toMatchObject({ spent: 20, outstanding: 0, settledCount: 2 });
    expect(manifest.execution.completedIds).toHaveLength(2);
    expect(manifest.label).toBe("after two settlements");
    // The pair has one identity, and it covers both halves.
    expect(manifest.jointIdentity).toMatch(/^[0-9a-f]{64}$/);
    for (const [name, digest] of manifest.files) {
      expect(fs.readFileSync(path.join(backupDirectory, manifest.snapshotId, name)))
        .toEqual(fs.readFileSync(path.join(directory, name)));
      expect(digest).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("does not expire a lease just by looking at it", async () => {
    // `budgetState` marks an expired hold PENDING_RECONCILIATION and persists
    // it. A backup that did that would be changing the accounting it is
    // supposed to be preserving.
    reserveBudget({ directory, runnerId: "r", requestId: "held#0@x", estimate: 10, limit: 100, now: NOW, leaseMs: 1_000 });
    const before = bytesOf(LEDGER_FILE);

    const manifest = capture({ now: NOW + 60_000 });

    expect(bytesOf(LEDGER_FILE)).toEqual(before);
    expect(ledgerJson().reservations[0].status).toBe("HELD");
    expect(manifest.accounting).toMatchObject({ outstanding: 10, unknownSpendHeld: 0 });
    // And the ledger still expires it when the ledger is asked to.
    expect(budgetState({ directory, limit: 100, now: NOW + 60_000 }).pendingReconciliation).toBe(1);
  });

  it("backs up state that does not validate, verbatim, and says so", async () => {
    await cycle({ candidates: [candidate("a")] });
    fs.writeFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), "{ not json");
    const before = bytesOf(EXECUTION_JOURNAL_FILE);

    const manifest = capture();

    expect(manifest.coherence.readable).toBe(false);
    expect(manifest.coherence.problems.join(" ")).toMatch(/not valid JSON/);
    expect(manifest.accounting).toBeNull();
    expect(fs.readFileSync(path.join(backupDirectory, manifest.snapshotId, EXECUTION_JOURNAL_FILE))).toEqual(before);
    expect(bytesOf(EXECUTION_JOURNAL_FILE)).toEqual(before);
  });

  it("never overwrites a snapshot that already exists", async () => {
    await cycle({ candidates: [candidate("a")] });
    const first = capture({ snapshotId: "fixed-id" });
    expect(() => capture({ snapshotId: "fixed-id" })).toThrow(/SNAPSHOT_EXISTS/);
    expect(listSnapshots({ backupDirectory })).toHaveLength(1);
    expect(first.snapshotId).toBe("fixed-id");
  });

  it("refuses to write a snapshot the disk cannot hold", async () => {
    await cycle({ candidates: [candidate("a")] });
    vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 1, bsize: 1 });
    expect(() => capture()).toThrow(/SNAPSHOT_SPACE_UNAVAILABLE/);
    expect(listSnapshots({ backupDirectory })).toHaveLength(0);
  });

  it("detects a snapshot edited after it was taken", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    const ledger = JSON.parse(fs.readFileSync(path.join(backupDirectory, manifest.snapshotId, LEDGER_FILE), "utf8"));
    ledger.spent = 0;
    ledger.reservations = [];
    fs.writeFileSync(path.join(backupDirectory, manifest.snapshotId, LEDGER_FILE), JSON.stringify(ledger, null, 2));

    const [listed] = listSnapshots({ backupDirectory });
    expect(listed.intact).toBe(false);
    expect(listed.problems.join(" ")).toMatch(/budget\.json does not match its digest/);
    expect(() => restoreFreshnessState({ directory, backupDirectory, snapshotId: manifest.snapshotId }))
      .not.toThrow();
    expect(restoreFreshnessState({ directory, backupDirectory, snapshotId: manifest.snapshotId }))
      .toMatchObject({ restored: false, reason: "BLOCKED" });
  });
});

describe("restoring an older snapshot cannot erase charges or replay work", () => {
  /** Snapshot after `a`, then let `b` run, so the live state is strictly ahead. */
  async function snapshotThenAdvance() {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    await cycle({ candidates: [candidate("b")] });
    return manifest;
  }

  it("restores when nothing durable would be lost", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(assessment.lossless).toBe(true);
    expect(restoreFreshnessState({ directory, backupDirectory, snapshotId: manifest.snapshotId }))
      .toMatchObject({ restored: true, reason: "LOSSLESS" });
    expect(fs.existsSync(path.join(directory, RECONCILIATION_FILE))).toBe(false);
    expect(ledgerJson().spent).toBe(10);
  });

  it("refuses a restore that would erase a charge and re-run the work", async () => {
    const manifest = await snapshotThenAdvance();
    expect(ledgerJson().spent).toBe(20);

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    // Named exactly: the execution that would be forgotten and the money that
    // would stop being counted.
    expect(assessment.lossless).toBe(false);
    expect(assessment.discardable.requestIds.map((id) => id.split("#")[0])).toEqual(["b"]);
    expect(assessment.discardable.settledCost).toBe(10);

    expect(restoreFreshnessState({ directory, backupDirectory, snapshotId: manifest.snapshotId }))
      .toMatchObject({ restored: false, reason: "ACKNOWLEDGEMENT_REQUIRED" });
    // Nothing moved.
    expect(ledgerJson().spent).toBe(20);
    expect(readExecutionJournal(directory).attempts).toHaveLength(2);
  });

  it("is the difference between refusing and re-running: the replay the refusal prevents", async () => {
    const manifest = await snapshotThenAdvance();
    const executed = [];
    const execute = vi.fn(async (item) => { executed.push(item.id); return { cost: 10 }; });

    // With the refusal in place, `b` is still journalled, so a cycle offering it
    // again does not call the executor.
    const guarded = await cycle({ candidates: [candidate("b")], execute });
    expect(execute).not.toHaveBeenCalled();
    expect(guarded.alreadyExecutedIds).toEqual(["b"]);

    // Acknowledge the loss explicitly, and the same cycle now runs `b` a second
    // time. That is precisely what an unguarded restore would have caused.
    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(restoreFreshnessState({
      directory, backupDirectory, snapshotId: manifest.snapshotId, now: NOW, actor: "operator",
      discard: { requestIds: assessment.discardable.requestIds, settledCost: 10 },
    })).toMatchObject({ restored: true, reason: "ACKNOWLEDGED_LOSS" });

    const replayed = await cycle({ candidates: [candidate("b")], execute });
    expect(executed).toEqual(["b"]);
    expect(replayed.executedIds).toEqual(["b"]);
  });

  it("leaves the discarded executions and charges visible in the restored directory", async () => {
    const manifest = await snapshotThenAdvance();
    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    restoreFreshnessState({
      directory, backupDirectory, snapshotId: manifest.snapshotId, now: NOW, actor: "operator",
      discard: { requestIds: assessment.discardable.requestIds, settledCost: 10 },
    });

    const record = JSON.parse(fs.readFileSync(path.join(directory, RECONCILIATION_FILE), "utf8"));
    expect(record).toMatchObject({ snapshotId: manifest.snapshotId, actor: "operator", discardedSettledCost: 10 });
    expect(record.discardedRequestIds.map((id) => id.split("#")[0])).toEqual(["b"]);
    expect(record.discardedTokens).toHaveLength(1);
    // The ledger really did go backwards; the record is why that is visible.
    expect(ledgerJson().spent).toBe(10);
  });

  it("refuses an acknowledgement that does not match what would be lost", async () => {
    const manifest = await snapshotThenAdvance();
    const attempt = (discard, actor = "operator") => restoreFreshnessState({
      directory, backupDirectory, snapshotId: manifest.snapshotId, now: NOW, actor, discard,
    });

    expect(attempt({ requestIds: [], settledCost: 10 })).toMatchObject({ reason: "ACKNOWLEDGEMENT_MISMATCH" });
    const real = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId }).discardable.requestIds;
    expect(attempt({ requestIds: real, settledCost: 0 })).toMatchObject({ reason: "ACKNOWLEDGEMENT_MISMATCH" });
    expect(attempt({ requestIds: real, settledCost: 10 }, null)).toMatchObject({ reason: "ACTOR_REQUIRED" });
    expect(ledgerJson().spent).toBe(20);
  });

  it("refuses to restore over live state it cannot interpret", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    fs.writeFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), "{ not json");

    const outcome = restoreFreshnessState({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(outcome).toMatchObject({ restored: false, reason: "BLOCKED" });
    expect(outcome.assessment.blockers.join(" ")).toMatch(/live state journal is not valid JSON/);
    expect(fs.readFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), "utf8")).toBe("{ not json");
  });

  it("refuses a snapshot whose ledger claims more spending than the live one", async () => {
    await cycle({ candidates: [candidate("a"), candidate("b")] });
    const ahead = capture({ snapshotId: "ahead" });
    // A directory that never saw `b`: restoring `ahead` onto it would invent a
    // charge rather than restore one.
    fs.rmSync(directory, { recursive: true, force: true });
    fs.mkdirSync(directory);
    await cycle({ candidates: [candidate("a")] });

    const outcome = restoreFreshnessState({ directory, backupDirectory, snapshotId: ahead.snapshotId });
    expect(outcome).toMatchObject({ restored: false, reason: "BLOCKED" });
    expect(outcome.assessment.blockers.join(" ")).toMatch(/would invent charges/);
  });
});

describe("held unknown spend survives the round trip", () => {
  /** A claimed execution nobody saw finish, with its money still held. */
  async function interrupted() {
    await cycle({
      candidates: [candidate("slow")],
      execute: async () => { throw new Error("process died"); },
    });
    return readJointFreshnessState({ directory });
  }

  it("captures and restores an unfinished execution with its hold intact", async () => {
    const before = await interrupted();
    expect(before.execution.startedIds).toHaveLength(1);
    expect(before.accounting.outstanding).toBe(10);

    const manifest = capture();
    expect(manifest.accounting).toMatchObject({ outstanding: 10, spent: 0 });
    expect(manifest.execution.startedIds.map((id) => id.split("#")[0])).toEqual(["slow"]);

    restoreFreshnessState({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    const after = readJointFreshnessState({ directory });
    expect(after.accounting).toEqual(before.accounting);
    expect(after.execution).toEqual(before.execution);

    // And the runner still reports it as unknown rather than re-running it.
    const next = await cycle({ candidates: [candidate("slow")] });
    expect(next.executorCalls).toBe(0);
    expect(next.unknownSpendIds).toEqual(["slow"]);
    expect(next.needsReconciliation).toBe(true);
  });

  it("will not drop a hold the snapshot cannot account for", async () => {
    const manifest = capture({ snapshotId: "empty-state" });
    await interrupted();

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(assessment.lossless).toBe(false);
    expect(assessment.discardable.tokens).toHaveLength(1);
    expect(restoreFreshnessState({ directory, backupDirectory, snapshotId: "empty-state" }))
      .toMatchObject({ restored: false, reason: "ACKNOWLEDGEMENT_REQUIRED" });
  });
});

describe("an interrupted restore fails closed", () => {
  it("stops the runner rather than letting it act on half a restore", async () => {
    await cycle({ candidates: [candidate("a")] });
    const before = { ledger: bytesOf(LEDGER_FILE), journal: bytesOf(EXECUTION_JOURNAL_FILE) };
    fs.writeFileSync(path.join(directory, RESTORE_MARKER_FILE), JSON.stringify({ snapshotId: "interrupted" }));

    await expect(cycle({ candidates: [candidate("b")] })).rejects.toThrow(/a restore did not finish/);
    expect(() => readExecutionJournal(directory)).toThrow(/a restore did not finish/);
    // Both files preserved exactly.
    expect(bytesOf(LEDGER_FILE)).toEqual(before.ledger);
    expect(bytesOf(EXECUTION_JOURNAL_FILE)).toEqual(before.journal);
    // And a capture still reports it rather than pretending the pair is sound.
    expect(capture().coherence).toMatchObject({ restoreInterrupted: true });
  });

  it("clears the marker only after both files are in place", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    restoreFreshnessState({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(fs.existsSync(path.join(directory, RESTORE_MARKER_FILE))).toBe(false);
    expect(readExecutionJournal(directory).attempts).toHaveLength(1);
  });
});

describe("pruning keeps what a reconciliation would need", () => {
  async function threeSnapshots() {
    const ids = [];
    for (const id of ["a", "b", "c"]) {
      await cycle({ candidates: [candidate(id)] });
      ids.push(capture({ snapshotId: `snap-${id}`, now: NOW + ids.length * 1000 }).snapshotId);
    }
    return ids;
  }

  it("removes the oldest and never the newest", async () => {
    const ids = await threeSnapshots();
    const outcome = pruneSnapshots({ backupDirectory, keep: 1 });

    expect(outcome.removed.sort()).toEqual([ids[0], ids[1]].sort());
    expect(listSnapshots({ backupDirectory }).map((entry) => entry.snapshotId)).toEqual([ids[2]]);
  });

  it("keeps a damaged snapshot instead of deleting the evidence", async () => {
    const ids = await threeSnapshots();
    fs.rmSync(path.join(backupDirectory, ids[0], MANIFEST_FILE));

    const outcome = pruneSnapshots({ backupDirectory, keep: 1 });
    expect(outcome.removed).toEqual([ids[1]]);
    expect(listSnapshots({ backupDirectory }).map((entry) => entry.snapshotId).sort()).toEqual([ids[0], ids[2]].sort());
  });

  it("pins a pre-outstanding reference while money is still held", async () => {
    capture({ snapshotId: "before-any-work", now: NOW });
    await cycle({ candidates: [candidate("x")] });
    capture({ snapshotId: "settled", now: NOW + 1_000 });
    await cycle({
      candidates: [candidate("y")], execute: async () => { throw new Error("died"); },
    });
    capture({ snapshotId: "outstanding", now: NOW + 2_000 });

    // `keep: 1` would leave only the newest. The most recent snapshot taken
    // before anything was outstanding is what a reconciliation would compare
    // against, so it is pinned instead of pruned.
    const outcome = pruneSnapshots({ backupDirectory, keep: 1, directory });
    expect(outcome.removed).toEqual(["before-any-work"]);
    expect(listSnapshots({ backupDirectory }).map((entry) => entry.snapshotId).sort())
      .toEqual(["outstanding", "settled"]);

    // With nothing outstanding, that pin is not applied.
    fs.rmSync(directory, { recursive: true, force: true });
    fs.mkdirSync(directory);
    expect(pruneSnapshots({ backupDirectory, keep: 1, directory }).removed).toEqual(["settled"]);
  });

  it("refuses to keep nothing", () => {
    expect(() => pruneSnapshots({ backupDirectory, keep: 0 })).toThrow(/keep at least one/);
  });
});
