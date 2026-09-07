import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { budgetState, reserveBudget, reservationFacts, settleReservation } from "./freshness-budget-ledger.mjs";
import { EXECUTION_JOURNAL_FILE, readExecutionJournal, runFreshnessCycle } from "./freshness-run.mjs";
import { RESTORE_MARKER_FILE } from "./freshness-execution-journal.mjs";
import { BUDGET_LOCK, EXECUTION_LOCK, withLock, withStateTransaction } from "./freshness-state-locks.mjs";
import {
  LEDGER_FILE,
  MANIFEST_FILE,
  RECONCILIATION_FILE,
  assessRestore,
  captureFreshnessState,
  listSnapshots,
  pruneSnapshots,
  readJointFreshnessState,
  readSnapshot,
  restoreFreshnessState,
} from "./freshness-state-retention.mjs";
import { WORK_KIND } from "./freshness-work-selection.mjs";

// Real ledger, real runner, real locks, fake work, isolated temporary
// directories. Every restore here happens in a fixture the test created and
// deletes; nothing schedules, notifies or spends anything, and no repository
// state is restored over.

const NOW = Date.parse("2026-09-07T00:00:00.000Z");
const SELF = path.dirname(fileURLToPath(import.meta.url));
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
const restore = (options = {}) => restoreFreshnessState({ directory, backupDirectory, now: NOW, ...options });
const bytesOf = (name) => fs.readFileSync(path.join(directory, name));
const ledgerJson = () => JSON.parse(fs.readFileSync(path.join(directory, LEDGER_FILE), "utf8"));
const auditEntries = () => JSON.parse(fs.readFileSync(path.join(directory, RECONCILIATION_FILE), "utf8")).entries;
const idOf = (requestId) => String(requestId).split("#")[0];

/** Replace only the manifest's summary blocks, leaving files and digests alone. */
function forgeSummaries(snapshotId, summaries) {
  const manifestPath = path.join(backupDirectory, snapshotId, MANIFEST_FILE);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  fs.writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, ...summaries }, null, 2)}\n`);
  return manifest;
}

describe("a snapshot is the pair, taken without changing it", () => {
  it("captures both files and what they jointly say", async () => {
    await cycle({ candidates: [candidate("a"), candidate("b")] });
    const manifest = capture({ label: "after two settlements" });

    expect(manifest.files.map(([name]) => name).sort()).toEqual([EXECUTION_JOURNAL_FILE, LEDGER_FILE].sort());
    expect(manifest.coherence).toMatchObject({ readable: true, problems: [] });
    expect(manifest.accounting).toMatchObject({ spent: 20, outstanding: 0, settledCount: 2 });
    expect(manifest.execution.completedIds).toHaveLength(2);
    expect(manifest.label).toBe("after two settlements");
    expect(manifest.jointIdentity).toMatch(/^[0-9a-f]{64}$/);
    for (const [name, digest] of manifest.files) {
      expect(fs.readFileSync(path.join(backupDirectory, manifest.snapshotId, name)))
        .toEqual(fs.readFileSync(path.join(directory, name)));
      expect(digest).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("does not expire a lease just by looking at it", async () => {
    // `budgetState` marks an expired hold PENDING_RECONCILIATION and persists
    // it. A backup that did that would be changing the accounting it exists to
    // preserve.
    reserveBudget({ directory, runnerId: "r", requestId: "held#0@x", estimate: 10, limit: 100, now: NOW, leaseMs: 1_000 });
    const before = bytesOf(LEDGER_FILE);

    const manifest = capture({ now: NOW + 60_000 });

    expect(bytesOf(LEDGER_FILE)).toEqual(before);
    expect(ledgerJson().reservations[0].status).toBe("HELD");
    expect(manifest.accounting).toMatchObject({ outstanding: 10, unknownSpendHeld: 0 });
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
});

describe("a snapshot is judged by its bytes, not by what its manifest says about them", () => {
  it("refuses a manifest whose summaries were replaced with a newer pair's", async () => {
    // The review's probe, exactly. Run a, capture, run b; then swap only the
    // manifest's accounting and execution blocks for the live pair's, leaving
    // both captured files, their digests and the joint identity untouched.
    // Against the previous code this listed intact, restored LOSSLESS with no
    // acknowledgement, dropped spent 20 -> 10, and let b run a second time.
    const calls = [];
    const execute = vi.fn(async (item) => { calls.push(item.id); return { cost: 10 }; });
    await cycle({ candidates: [candidate("a")], execute });
    capture({ snapshotId: "after-a" });
    await cycle({ candidates: [candidate("b")], execute });
    expect(ledgerJson().spent).toBe(20);

    const live = readJointFreshnessState({ directory });
    const before = forgeSummaries("after-a", { accounting: live.accounting, execution: live.execution });
    const after = JSON.parse(fs.readFileSync(path.join(backupDirectory, "after-a", MANIFEST_FILE), "utf8"));
    expect(after.files).toEqual(before.files);
    expect(after.jointIdentity).toBe(before.jointIdentity);

    const listed = listSnapshots({ backupDirectory })[0];
    // The bytes really are intact; what is wrong is the story told about them.
    expect(listed.intact).toBe(true);
    expect(listed.usable).toBe(false);
    expect(listed.problems.join(" ")).toMatch(/accounting summary does not describe the captured ledger/);
    expect(listed.problems.join(" ")).toMatch(/execution summary does not describe the captured journal/);

    const outcome = restore({ snapshotId: "after-a" });
    expect(outcome).toMatchObject({ restored: false, reason: "BLOCKED" });
    expect(ledgerJson().spent).toBe(20);
    expect(readExecutionJournal(directory).attempts).toHaveLength(2);

    const replay = await cycle({ candidates: [candidate("b")], execute });
    expect(calls).toEqual(["a", "b"]);
    expect(replay.alreadyExecutedIds).toEqual(["b"]);
  });

  it("recomputes every decision fact rather than reading the summaries at all", async () => {
    await cycle({ candidates: [candidate("a")] });
    capture({ snapshotId: "honest" });
    // Blank the summaries entirely: a reader that needed them would fall over,
    // and one that recomputes simply finds them wrong.
    forgeSummaries("honest", { accounting: null, execution: null });

    const read = readSnapshot({ backupDirectory, snapshotId: "honest" });
    expect(read.usable).toBe(false);
    // The recomputed state is still complete and correct.
    expect(read.state.accounting).toMatchObject({ spent: 10, settledCount: 1 });
    expect(read.state.execution.completedIds.map(idOf)).toEqual(["a"]);
  });

  it("refuses a snapshot holding a file its manifest does not list", async () => {
    await cycle({ candidates: [candidate("a")] });
    capture({ snapshotId: "extra" });
    fs.writeFileSync(path.join(backupDirectory, "extra", RECONCILIATION_FILE),
      JSON.stringify({ schemaVersion: 1, entries: [] }));

    const read = readSnapshot({ backupDirectory, snapshotId: "extra" });
    expect(read.intact).toBe(false);
    expect(read.problems.join(" ")).toMatch(/is in the snapshot and not in the manifest/);
    expect(restore({ snapshotId: "extra" })).toMatchObject({ restored: false, reason: "BLOCKED" });
  });

  it("refuses a file the snapshot format does not allow at all", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture({ snapshotId: "smuggled" });
    fs.writeFileSync(path.join(backupDirectory, "smuggled", "extra.json"), "{}");
    const manifestPath = path.join(backupDirectory, "smuggled", MANIFEST_FILE);
    fs.writeFileSync(manifestPath, `${JSON.stringify({
      ...manifest, files: [...manifest.files, ["extra.json", "0".repeat(64)]],
    }, null, 2)}\n`);

    expect(readSnapshot({ backupDirectory, snapshotId: "smuggled" }).problems.join(" "))
      .toMatch(/extra\.json is in the snapshot and the format does not allow it/);
  });

  it("detects a snapshot edited after it was taken, and keeps it for forensics", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    const snapshotLedger = path.join(backupDirectory, manifest.snapshotId, LEDGER_FILE);
    fs.writeFileSync(snapshotLedger, JSON.stringify({ schemaVersion: 2, spent: 0, reservations: [] }, null, 2));

    const [listed] = listSnapshots({ backupDirectory });
    expect(listed.intact).toBe(false);
    expect(listed.usable).toBe(false);
    expect(listed.problems.join(" ")).toMatch(/budget\.json does not match its digest/);
    // Still listed, still readable: a damaged snapshot is evidence.
    expect(fs.existsSync(snapshotLedger)).toBe(true);
    expect(restore({ snapshotId: manifest.snapshotId })).toMatchObject({ restored: false, reason: "BLOCKED" });
  });

  it("refuses captured bytes that do not validate, however intact they are", async () => {
    await cycle({ candidates: [candidate("a")] });
    fs.writeFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), "{ not json");
    const manifest = capture({ snapshotId: "broken-pair" });

    const read = readSnapshot({ backupDirectory, snapshotId: "broken-pair" });
    expect(read.intact).toBe(true);
    expect(read.usable).toBe(false);
    expect(read.problems.join(" ")).toMatch(/captured journal is not valid JSON/);
    expect(manifest.coherence.readable).toBe(false);
  });
});

describe("restoring cannot erase charges or replay work", () => {
  async function snapshotThenAdvance() {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture({ snapshotId: "after-a" });
    await cycle({ candidates: [candidate("b")] });
    return manifest;
  }

  it("restores when nothing durable would be lost", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(assessment).toMatchObject({ lossless: true, preview: true, acknowledgementRequired: null });
    expect(restore({ snapshotId: manifest.snapshotId }))
      .toMatchObject({ restored: true, reason: "LOSSLESS" });
    expect(fs.existsSync(path.join(directory, RECONCILIATION_FILE))).toBe(false);
    expect(ledgerJson().spent).toBe(10);
    expect(readExecutionJournal(directory).attempts).toHaveLength(1);
  });

  it("names the execution and the charge that would be lost, and refuses without an acknowledgement", async () => {
    const manifest = await snapshotThenAdvance();
    expect(ledgerJson().spent).toBe(20);

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(assessment.lossless).toBe(false);
    expect(assessment.discardable.requestIds.map(idOf)).toEqual(["b"]);
    expect(assessment.discardable.tokens).toHaveLength(1);
    expect(assessment.discardable.settledCost).toBe(10);
    expect(assessment.acknowledgementRequired).toEqual(assessment.discardable);

    expect(restore({ snapshotId: manifest.snapshotId }))
      .toMatchObject({ restored: false, reason: "ACKNOWLEDGEMENT_REQUIRED" });
    expect(ledgerJson().spent).toBe(20);
    expect(readExecutionJournal(directory).attempts).toHaveLength(2);
  });

  it("is the difference between refusing and re-running", async () => {
    const manifest = await snapshotThenAdvance();
    const executed = [];
    const execute = vi.fn(async (item) => { executed.push(item.id); return { cost: 10 }; });

    const guarded = await cycle({ candidates: [candidate("b")], execute });
    expect(execute).not.toHaveBeenCalled();
    expect(guarded.alreadyExecutedIds).toEqual(["b"]);

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId });
    expect(restore({
      snapshotId: manifest.snapshotId, actor: "operator", discard: assessment.acknowledgementRequired,
    })).toMatchObject({ restored: true, reason: "ACKNOWLEDGED_LOSS" });

    const replayed = await cycle({ candidates: [candidate("b")], execute });
    expect(executed).toEqual(["b"]);
    expect(replayed.executedIds).toEqual(["b"]);
  });

  it("refuses a snapshot that would move a record backwards even at equal spend", async () => {
    // Same aggregate spending on both sides, and the same request id and token
    // in both. What differs is that the snapshot has the attempt STARTED and
    // the live journal has it SETTLED. Those are not interchangeable.
    await cycle({ candidates: [candidate("slow")], execute: async () => { throw new Error("died"); } });
    const started = capture({ snapshotId: "started" });
    expect(started.accounting.spent).toBe(0);

    const journal = readExecutionJournal(directory);
    const [attempt] = journal.attempts;
    settleReservation({ directory, token: attempt.token, actualCost: 0, now: NOW });
    fs.writeFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), `${JSON.stringify({
      ...journal,
      attempts: [{ ...attempt, status: "SETTLED", cost: 0, finishedAt: new Date(NOW).toISOString(), settledAt: new Date(NOW).toISOString() }],
    }, null, 2)}\n`);

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: "started" });
    expect(assessment.discardable.settledCost).toBe(0);
    expect(assessment.discardable.requestIds).toEqual([]);
    expect(assessment.lossless).toBe(false);
    expect(assessment.discardable.regressed).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "EXECUTION", from: "SETTLED", to: "STARTED" }),
      expect.objectContaining({ kind: "ACCOUNTING", from: "SETTLED", to: "HELD" }),
    ]));
    expect(restore({ snapshotId: "started" })).toMatchObject({ reason: "ACKNOWLEDGEMENT_REQUIRED" });
  });

  it("refuses an acknowledgement that does not match what would be lost", async () => {
    const manifest = await snapshotThenAdvance();
    const required = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId })
      .acknowledgementRequired;
    const attempt = (discard, actor = "operator") => restore({ snapshotId: manifest.snapshotId, actor, discard });

    expect(attempt({ ...required, requestIds: [] })).toMatchObject({ reason: "ACKNOWLEDGEMENT_MISMATCH" });
    expect(attempt({ ...required, settledCost: 0 })).toMatchObject({ reason: "ACKNOWLEDGEMENT_MISMATCH" });
    expect(attempt({ ...required, tokens: [] })).toMatchObject({ reason: "ACKNOWLEDGEMENT_MISMATCH" });
    expect(attempt(required, null)).toMatchObject({ reason: "ACTOR_REQUIRED" });
    expect(ledgerJson().spent).toBe(20);
  });

  it("will not let an acknowledgement get past state that could not be read", async () => {
    const manifest = await snapshotThenAdvance();
    const required = assessRestore({ directory, backupDirectory, snapshotId: manifest.snapshotId })
      .acknowledgementRequired;
    fs.writeFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), "{ not json");

    const outcome = restore({ snapshotId: manifest.snapshotId, actor: "operator", discard: required });
    expect(outcome).toMatchObject({ restored: false, reason: "BLOCKED" });
    expect(outcome.assessment.blockers.join(" ")).toMatch(/live state journal is not valid JSON/);
    expect(fs.readFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), "utf8")).toBe("{ not json");
  });

  it("refuses a snapshot claiming more spending than the live ledger", async () => {
    await cycle({ candidates: [candidate("a"), candidate("b")] });
    capture({ snapshotId: "ahead" });
    fs.rmSync(directory, { recursive: true, force: true });
    fs.mkdirSync(directory);
    await cycle({ candidates: [candidate("a")] });

    const outcome = restore({ snapshotId: "ahead" });
    expect(outcome).toMatchObject({ restored: false, reason: "BLOCKED" });
    expect(outcome.assessment.blockers.join(" ")).toMatch(/would invent charges/);
  });

  it("still consumes an isolated snapshot after unrelated live changes it does carry", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    expect(restore({ snapshotId: manifest.snapshotId }).reason).toBe("LOSSLESS");
    expect(ledgerJson().spent).toBe(10);
  });
});

describe("the audit record is exact, and survives what comes after it", () => {
  async function acknowledgedLoss(snapshotId, actor) {
    await cycle({ candidates: [candidate("a")] });
    capture({ snapshotId });
    await cycle({ candidates: [candidate("b")] });
    const required = assessRestore({ directory, backupDirectory, snapshotId }).acknowledgementRequired;
    return restore({ snapshotId, actor, discard: required });
  }

  it("records exactly what was discarded, and what it cannot promise", async () => {
    const outcome = await acknowledgedLoss("after-a", "operator");
    expect(outcome.reason).toBe("ACKNOWLEDGED_LOSS");

    const [entry] = auditEntries();
    expect(entry).toMatchObject({ snapshotId: "after-a", actor: "operator", discardedSettledCost: 10 });
    expect(entry.discardedRequestIds.map(idOf)).toEqual(["b"]);
    expect(entry.discardedTokens).toHaveLength(1);
    expect(entry.note).toMatch(/does not stop an in-flight executor/);
    expect(outcome.limitation).toMatch(/does not prove an in-flight executor stopped/);
    expect(ledgerJson().spent).toBe(10);
  });

  it("carries earlier audit records through a later capture and restore", async () => {
    // The record of the first acknowledged loss must not be deleted by
    // restoring a snapshot taken before it happened.
    await acknowledgedLoss("first", "operator-one");
    expect(auditEntries()).toHaveLength(1);

    const secondBase = capture({ snapshotId: "second-base", now: NOW + 1_000 });
    expect(secondBase.files.map(([name]) => name)).toContain(RECONCILIATION_FILE);
    await cycle({ candidates: [candidate("c")] });
    const required = assessRestore({ directory, backupDirectory, snapshotId: "second-base" }).acknowledgementRequired;
    restore({ snapshotId: "second-base", actor: "operator-two", discard: required, now: NOW + 2_000 });

    const entries = auditEntries();
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.actor)).toEqual(["operator-one", "operator-two"]);
  });

  it("does not lose a live audit record when the snapshot predates the log", async () => {
    await acknowledgedLoss("first", "operator-one");
    // "first" was captured before any audit record existed, so it carries none.
    expect(readSnapshot({ backupDirectory, snapshotId: "first" }).bytes[RECONCILIATION_FILE]).toBeNull();

    await cycle({ candidates: [candidate("d")] });
    const required = assessRestore({ directory, backupDirectory, snapshotId: "first" }).acknowledgementRequired;
    restore({ snapshotId: "first", actor: "operator-three", discard: required, now: NOW + 3_000 });

    const entries = auditEntries();
    expect(entries.map((entry) => entry.actor)).toEqual(["operator-one", "operator-three"]);
  });
});

describe("assessment and replacement are one transaction", () => {
  it("refuses a reservation and a settlement that landed after the preview", async () => {
    // A pre-lock assessment is a preview. Acting on it after the world moved is
    // exactly the case that erased a granted reservation.
    await cycle({ candidates: [candidate("a")] });
    capture({ snapshotId: "before-more-work" });
    await cycle({ candidates: [candidate("b")] });
    const stale = assessRestore({ directory, backupDirectory, snapshotId: "before-more-work" })
      .acknowledgementRequired;

    const late = reserveBudget({
      directory, runnerId: "late-runner", requestId: "late#0@x", estimate: 20, limit: 100, now: NOW,
    });
    expect(late.granted).toBe(true);
    settleReservation({ directory, token: late.token, actualCost: 5, now: NOW });

    const outcome = restore({ snapshotId: "before-more-work", actor: "operator", discard: stale });
    expect(outcome).toMatchObject({ restored: false, reason: "ACKNOWLEDGEMENT_MISMATCH" });
    // The re-assessment under the locks sees the newer facts the preview missed.
    expect(outcome.assessment.discardable.settledCost).toBe(15);
    expect(outcome.assessment.discardable.tokens).toHaveLength(2);
    expect(ledgerJson().spent).toBe(25);
    expect(reservationFacts({ directory }).some((entry) => entry.requestId === "late#0@x")).toBe(true);
  });

  it("holds the accounting lock across the write, so nothing can be granted mid-restore", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    const realWrite = fs.writeFileSync;
    let duringWrite = null;
    vi.spyOn(fs, "writeFileSync").mockImplementation((target, ...rest) => {
      if (path.basename(String(target)) === LEDGER_FILE && duringWrite === null) {
        // The old code copied here holding only the execution lock, and this
        // reservation was GRANTED and then erased.
        try {
          duringWrite = reserveBudget({
            directory, runnerId: "concurrent", requestId: "late#0@x", estimate: 20, limit: 100, now: NOW,
          });
        } catch (error) {
          duringWrite = { error: error.message };
        }
      }
      return realWrite(target, ...rest);
    });

    const outcome = restore({ snapshotId: manifest.snapshotId });
    expect(outcome.reason).toBe("LOSSLESS");
    // Same process: the lock module refuses a re-entrant acquisition rather
    // than quietly writing beside a transaction that already holds it.
    expect(duringWrite.error).toMatch(/STATE_LOCK_REENTERED/);
    expect(ledgerJson().reservations.some((entry) => entry.requestId === "late#0@x")).toBe(false);
  });

  it("writes the bytes it verified, not whatever the backup holds by then", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture({ snapshotId: "verified" });
    const verified = fs.readFileSync(path.join(backupDirectory, "verified", LEDGER_FILE));
    const realWrite = fs.writeFileSync;
    let swapped = false;
    vi.spyOn(fs, "writeFileSync").mockImplementation((target, ...rest) => {
      if (path.basename(String(target)) === LEDGER_FILE && !swapped) {
        swapped = true;
        // Change the backup after verification and before the write lands.
        realWrite(path.join(backupDirectory, "verified", LEDGER_FILE),
          JSON.stringify({ schemaVersion: 2, spent: 0, reservations: [] }, null, 2));
      }
      return realWrite(target, ...rest);
    });

    expect(restore({ snapshotId: "verified" }).reason).toBe("LOSSLESS");
    expect(swapped).toBe(true);
    expect(bytesOf(LEDGER_FILE)).toEqual(verified);
    expect(ledgerJson().spent).toBe(10);
    // And the tampered snapshot is no longer usable for the next restore.
    expect(listSnapshots({ backupDirectory })[0].usable).toBe(false);
    expect(manifest.snapshotId).toBe("verified");
  });

  it("excludes a real second process for as long as the transaction is open", () => {
    // Bounded and deterministic: the child is given a hard deadline, and the
    // test fails if it manages to reserve while the transaction is held.
    const child = path.join(directory, "reserve-child.mjs");
    fs.writeFileSync(child, [
      `import { reserveBudget } from ${JSON.stringify(path.join(SELF, "freshness-budget-ledger.mjs"))};`,
      "const [directory] = process.argv.slice(2);",
      "const outcome = reserveBudget({ directory, runnerId: 'child', requestId: 'child#0@x',"
        + " estimate: 5, limit: 100, now: Date.now() });",
      "process.stdout.write(JSON.stringify(outcome));",
    ].join("\n"));

    const blocked = withStateTransaction(directory, () =>
      spawnSync(process.execPath, [child, directory], { encoding: "utf8", timeout: 1_500 }));

    // Killed at the deadline while still waiting for the accounting lock.
    expect(blocked.stdout || "").toBe("");
    expect(blocked.status).not.toBe(0);
    expect(blocked.signal ?? blocked.error?.code).toBeTruthy();

    // The same call succeeds once the transaction has released, so what was
    // proved is exclusion and not a broken child.
    const after = spawnSync(process.execPath, [child, directory], { encoding: "utf8", timeout: 15_000 });
    expect(after.status).toBe(0);
    expect(JSON.parse(after.stdout)).toMatchObject({ granted: true });
  }, 40_000);

  it("takes the two locks in one order and refuses the other", () => {
    expect(() => withLock(directory, BUDGET_LOCK, () => withLock(directory, EXECUTION_LOCK, () => null)))
      .toThrow(/STATE_LOCK_ORDER/);
    expect(() => withLock(directory, EXECUTION_LOCK, () => withLock(directory, EXECUTION_LOCK, () => null)))
      .toThrow(/STATE_LOCK_REENTERED/);
    // The order the runner uses is the order that works.
    expect(withStateTransaction(directory, () => "ok")).toBe("ok");
    expect(fs.existsSync(path.join(directory, EXECUTION_LOCK))).toBe(false);
    expect(fs.existsSync(path.join(directory, BUDGET_LOCK))).toBe(false);
  });
});

describe("an unfinished restore fences every reader of the pair", () => {
  it("stops the runner and the public accounting APIs alike", async () => {
    await cycle({ candidates: [candidate("a")] });
    const before = { ledger: bytesOf(LEDGER_FILE), journal: bytesOf(EXECUTION_JOURNAL_FILE) };
    fs.writeFileSync(path.join(directory, RESTORE_MARKER_FILE), JSON.stringify({ snapshotId: "interrupted" }));

    await expect(cycle({ candidates: [candidate("b")] })).rejects.toThrow(/a restore did not finish/);
    expect(() => readExecutionJournal(directory)).toThrow(/a restore did not finish/);
    // The accounting half is the part that was not fenced before.
    expect(() => reserveBudget({
      directory, runnerId: "r", requestId: "x#0@y", estimate: 1, limit: 100, now: NOW,
    })).toThrow(/a restore did not finish/);
    expect(() => budgetState({ directory, limit: 100, now: NOW })).toThrow(/a restore did not finish/);
    expect(() => reservationFacts({ directory })).toThrow(/a restore did not finish/);
    expect(() => settleReservation({ directory, token: "t", actualCost: 1, now: NOW })).toThrow(/a restore did not finish/);

    expect(bytesOf(LEDGER_FILE)).toEqual(before.ledger);
    expect(bytesOf(EXECUTION_JOURNAL_FILE)).toEqual(before.journal);
    // Read-only forensic capture is the documented exception.
    expect(capture().coherence).toMatchObject({ restoreInterrupted: true });
  });

  it("clears the marker only after both files are in place", async () => {
    await cycle({ candidates: [candidate("a")] });
    const manifest = capture();
    restore({ snapshotId: manifest.snapshotId });
    expect(fs.existsSync(path.join(directory, RESTORE_MARKER_FILE))).toBe(false);
    expect(readExecutionJournal(directory).attempts).toHaveLength(1);
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(10);
  });
});

describe("held unknown spend survives the round trip", () => {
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
    expect(manifest.execution.startedIds.map(idOf)).toEqual(["slow"]);

    const outcome = restore({ snapshotId: manifest.snapshotId });
    expect(outcome.reason).toBe("LOSSLESS");
    // Named, because a restore proves nothing about whether it stopped.
    expect(outcome.inFlightExecutions.map(idOf)).toEqual(["slow"]);
    const after = readJointFreshnessState({ directory });
    expect(after.accounting).toEqual(before.accounting);
    expect(after.execution).toEqual(before.execution);

    const next = await cycle({ candidates: [candidate("slow")] });
    expect(next.executorCalls).toBe(0);
    expect(next.unknownSpendIds).toEqual(["slow"]);
    expect(next.needsReconciliation).toBe(true);
  });

  it("will not drop a hold the snapshot cannot account for", async () => {
    capture({ snapshotId: "empty-state" });
    await interrupted();

    const assessment = assessRestore({ directory, backupDirectory, snapshotId: "empty-state" });
    expect(assessment.lossless).toBe(false);
    expect(assessment.discardable.tokens).toHaveLength(1);
    expect(restore({ snapshotId: "empty-state" })).toMatchObject({ reason: "ACKNOWLEDGEMENT_REQUIRED" });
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

  it("keeps an unusable snapshot instead of deleting the evidence", async () => {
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
    await cycle({ candidates: [candidate("y")], execute: async () => { throw new Error("died"); } });
    capture({ snapshotId: "outstanding", now: NOW + 2_000 });

    const outcome = pruneSnapshots({ backupDirectory, keep: 1, directory });
    expect(outcome.removed).toEqual(["before-any-work"]);
    expect(listSnapshots({ backupDirectory }).map((entry) => entry.snapshotId).sort())
      .toEqual(["outstanding", "settled"]);

    fs.rmSync(directory, { recursive: true, force: true });
    fs.mkdirSync(directory);
    expect(pruneSnapshots({ backupDirectory, keep: 1, directory }).removed).toEqual(["settled"]);
  });

  it("refuses to keep nothing", () => {
    expect(() => pruneSnapshots({ backupDirectory, keep: 0 })).toThrow(/keep at least one/);
  });
});

describe("takeover acceptance boundaries", () => {
  it.each([{ cost: 7 }, { owner: "different-runner" }])("refuses an inconsistent pair with %j even when summaries agree", async (patch) => {
    await cycle({ candidates: [candidate("a")] });
    const journal = JSON.parse(bytesOf(EXECUTION_JOURNAL_FILE));
    Object.assign(journal.attempts[0], patch);
    fs.writeFileSync(path.join(directory, EXECUTION_JOURNAL_FILE), JSON.stringify(journal));
    capture({ snapshotId: "inconsistent" });
    expect(readSnapshot({ backupDirectory, snapshotId: "inconsistent" }).usable).toBe(false);
    expect(restore({ snapshotId: "inconsistent" }).restored).toBe(false);
  });

  it("cannot clear an unfinished restore by restoring an unchanged pair", async () => {
    await cycle({ candidates: [candidate("a")] });
    capture({ snapshotId: "clean" });
    fs.writeFileSync(path.join(directory, RESTORE_MARKER_FILE), "{}");
    expect(restore({ snapshotId: "clean" }).restored).toBe(false);
    expect(fs.existsSync(path.join(directory, RESTORE_MARKER_FILE))).toBe(true);
  });

  it("preserves malformed reconciliation history instead of treating it as empty", async () => {
    await cycle({ candidates: [candidate("a")] });
    capture({ snapshotId: "before-b" });
    await cycle({ candidates: [candidate("b")] });
    const required = assessRestore({ directory, backupDirectory, snapshotId: "before-b" }).acknowledgementRequired;
    const damaged = '{"schemaVersion":1,"entries":[{"actor":"prior"';
    fs.writeFileSync(path.join(directory, RECONCILIATION_FILE), damaged);
    expect(restore({ snapshotId: "before-b", actor: "operator", discard: required }).restored).toBe(false);
    expect(bytesOf(RECONCILIATION_FILE).toString()).toBe(damaged);
  });

  it("refuses discarding a running claim and lets its real completion settle once", async () => {
    capture({ snapshotId: "empty" });
    let finish;
    let started;
    const ready = new Promise((resolve) => { started = resolve; });
    const running = cycle({ candidates: [candidate("a")], execute: async () => {
      started();
      return new Promise((resolve) => { finish = resolve; });
    } });
    await ready;
    const assessment = assessRestore({ directory, backupDirectory, snapshotId: "empty" });
    const outcome = restore({ snapshotId: "empty", actor: "operator", discard: assessment.acknowledgementRequired });
    finish({ cost: 10 });
    await running;
    expect(outcome.restored).toBe(false);
    expect(ledgerJson().spent).toBe(10);
    const execute = vi.fn(async () => ({ cost: 10 }));
    await cycle({ candidates: [candidate("a")], execute });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("completion across a lossless restore", () => {
  it("keeps the live claim so the suspended executor settles and cannot replay", async () => {
    let finish;
    let started;
    const ready = new Promise((resolve) => { started = resolve; });
    const running = cycle({ candidates: [candidate("live")], execute: async () => {
      started();
      return new Promise((resolve) => { finish = resolve; });
    } });
    await ready;
    capture({ snapshotId: "running" });
    const outcome = restore({ snapshotId: "running" });
    finish({ cost: 10 });
    await running;
    expect(outcome.reason).toBe("LOSSLESS");
    expect(ledgerJson().spent).toBe(10);
    const execute = vi.fn(async () => ({ cost: 10 }));
    await cycle({ candidates: [candidate("live")], execute });
    expect(execute).not.toHaveBeenCalled();
  });
});
