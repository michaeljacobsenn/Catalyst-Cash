// Acceptance for the two lifecycle boundaries the independent review found at
// 1fc9cbaf, plus the two semantic clarifications it required.
//
// P1 — no run ownership. A contender ran startup recovery against a live
// owner's state, failed that owner's attempt as RUN_INTERRUPTED, and finished
// its own cycle while the owner was still working. Ownership is the runtime's
// AtomicRunLock, taken before reconciliation and held through finalization.
//
// P1 — candidate output preceded durable registration. A failure after the
// output was written left an orphan candidate that no later run could replace,
// because the writer requires a new path. Output must be materialized after the
// registration is durable, and a missing output must be repairable by replay.
//
// The ownership cases need two real processes: a lock that is only checked
// in-process proves nothing. The owner pauses at a handshake file immediately
// after `publisher.begin`, which is the exact window the review exploited.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DURABLE_LIFECYCLE_OUTCOMES as OUT,
  inspectDurableState,
  loadDurableRuntime,
  openDurableState,
} from "./apple-card-durable-lifecycle.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "scripts/apple-card-durable-lifecycle.mjs");
// The synthetic binding is observed at the record's artifact date and expires a
// day later. These are qualification control points either side of that expiry;
// neither is written into any binding.
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const AFTER_EXPIRY = "2026-07-12T00:00:00.000Z";
const temporaryDirectories = [];
let runtime;

function workspace(prefix) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(directory);
  return directory;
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
    const child = path.join(target, entry.name);
    if (entry.isDirectory()) removeSealedTree(child);
    else fs.chmodSync(child, 0o600);
  }
}

function invocation(state, { fixture = { "catch-all": "2.25" }, candidate = null, args = [] } = {}) {
  const argv = ["--state-root", state, "--fixture", JSON.stringify(fixture), ...args];
  if (candidate) argv.push("--candidate", candidate);
  return argv;
}

function cycle(state, options = {}) {
  const run = spawnSync(process.execPath, [ENTRY, ...invocation(state, options)], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...(options.env || {}) },
    timeout: 180_000,
  });
  const head = run.stdout.split("\nDURABLE RECORD CYCLE")[0].trim();
  return {
    status: run.status,
    stderr: run.stderr,
    result: head.startsWith("{") ? JSON.parse(head) : null,
  };
}

/** Start a cycle that will stop at the handshake and wait to be released. */
function pausedOwner(state, handshake, options = {}) {
  const child = spawn(
    process.execPath,
    [ENTRY, ...invocation(state, { ...options, args: [...(options.args || []), "--pause-after-begin", handshake] })],
    { cwd: ROOT, env: { ...process.env, ...(options.env || {}) }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const exited = new Promise((resolve) => {
    child.once("exit", (code) => resolve({ status: code, stdout, stderr }));
  });
  return { child, exited };
}

async function waitForFile(file, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for " + file);
}

function inspect(state) {
  // Inspection never takes the lock: reading a state root must not be able to
  // evict its owner, and these assertions run while an owner is still working.
  const opened = openDurableState({ runtime, stateRoot: state, lock: false });
  try {
    return inspectDurableState(opened);
  } finally {
    opened.close();
  }
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
}, 180_000);

afterAll(() => {
  for (const directory of temporaryDirectories) {
    removeSealedTree(directory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("state-root ownership", () => {
  it("refuses a contender while a live owner holds the lock, and the owner finishes", async () => {
    const base = workspace("durable-lock-live-");
    const state = path.join(base, "state");
    const handshake = path.join(base, "owner-handshake");
    const owner = pausedOwner(state, handshake, { candidate: path.join(base, "candidate-owner") });
    try {
      await waitForFile(handshake + ".ready");
      const beforeContender = inspect(state);
      expect(beforeContender.attempts.RUNNING).toBe(1);

      const contender = cycle(state, { candidate: path.join(base, "candidate-contender") });
      expect(contender.status).not.toBe(0);
      expect(contender.stderr).toContain("LOCK_HELD");
      expect(contender.result).toBe(null);

      // The contender ran no recovery and touched nothing: the owner's attempt
      // is still RUNNING, not failed as interrupted.
      const during = inspect(state);
      expect(during.attempts).toEqual({ RUNNING: 1, COMMITTED: 0, FAILED: 0 });
      expect(during.runningAttemptIds).toEqual(beforeContender.runningAttemptIds);
      expect(during.publishedAttempts).toBe(0);
      expect(fs.existsSync(path.join(base, "candidate-contender"))).toBe(false);
    } finally {
      fs.writeFileSync(handshake + ".go", "release\n");
    }
    const finished = await owner.exited;
    expect(finished.status).toBe(0);
    const after = inspect(state);
    expect(after.attempts).toEqual({ RUNNING: 0, COMMITTED: 1, FAILED: 0 });
    expect(after.publishedAttempts).toBe(1);
    expect(after.registeredCandidates).toHaveLength(1);
    expect(fs.existsSync(path.join(base, "candidate-owner", "candidate.json"))).toBe(true);
  }, 180_000);

  it("keeps a dead owner's lock until it is stale, then recovers its attempt", async () => {
    const base = workspace("durable-lock-dead-");
    const state = path.join(base, "state");
    const handshake = path.join(base, "owner-handshake");
    const owner = pausedOwner(state, handshake);
    await waitForFile(handshake + ".ready");
    const beforeKill = inspect(state);
    const ownerAttempt = beforeKill.runningAttemptIds[0];
    owner.child.kill("SIGKILL");
    await owner.exited;

    // This lock test pauses before admission creates its journal. Seed the
    // interrupted namespace with the runtime's valid empty accounting record so
    // takeover remains focused on ownership/recovery; missing or malformed
    // journal refusal is covered by the unknown-accounting cases below.
    const journalPath = path.join(
      state, "artifacts", "inflight", ownerAttempt, runtime.REQUEST_JOURNAL_NAME);
    fs.writeFileSync(journalPath, JSON.stringify({
      type: "LIMITS",
      kind: "DIAGNOSTIC",
      requests: 8,
      concurrency: 2,
      sourceTimeoutMs: 120000,
      hostStartIntervalMs: 1000,
    }) + "\n");

    // A dead owner is not automatically evictable: takeover is bounded by the
    // lock's own staleness window, so a crash cannot be raced immediately.
    const early = cycle(state, { candidate: path.join(base, "candidate-early") });
    expect(early.status).not.toBe(0);
    expect(early.stderr).toContain("LOCK_HELD");
    expect(inspect(state).attempts.RUNNING).toBe(1);

    const takeover = cycle(state, {
      candidate: path.join(base, "candidate-takeover"),
      args: ["--lock-stale-ms", "0"],
    });
    expect(takeover.status).toBe(0);
    expect(takeover.result.recovery.interruptedFailed).toEqual([ownerAttempt]);
    expect(takeover.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
    const after = inspect(state);
    expect(after.failedAttemptErrorCodes).toEqual(["RUN_INTERRUPTED"]);
    expect(after.publishedAttempts).toBe(1);
  }, 180_000);
});

describe("candidate output and durable registration recover together", () => {
  it.each(["artifact-write", "commit", "publish"])(
    "leaves no orphan output when %s fails",
    (fault) => {
      const base = workspace(`durable-fault-${fault}-`);
      const state = path.join(base, "state");
      const candidate = path.join(base, "candidate-1");
      const failed = cycle(state, { candidate, args: ["--fault", fault] });
      expect(failed.status).not.toBe(0);
      const after = inspect(state);
      expect(after.publishedAttempts).toBe(0);
      expect(after.registeredCandidates).toEqual([]);
      expect(after.attempts.COMMITTED + after.attempts.RUNNING).toBe(0);
      // The output is the last thing to appear, so a failure before publication
      // cannot leave a candidate that no later run is allowed to replace.
      expect(fs.existsSync(candidate)).toBe(false);

      const repaired = cycle(state, { candidate });
      expect(repaired.status).toBe(0);
      expect(repaired.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
      expect(fs.existsSync(path.join(candidate, "candidate.json"))).toBe(true);
    },
    180_000,
  );

  it("repairs a missing output by replay, without making a new request", () => {
    const base = workspace("durable-materialize-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    const failed = cycle(state, { candidate, args: ["--fault", "materialize"] });
    expect(failed.status).not.toBe(0);
    // Publication succeeded, so the registration is durable and the only thing
    // missing is the output on disk.
    const afterFailure = inspect(state);
    expect(afterFailure.publishedAttempts).toBe(1);
    expect(afterFailure.registeredCandidates).toHaveLength(1);
    expect(afterFailure.registeredCandidates[0].document.candidateDirectory).toBe(candidate);
    expect(fs.existsSync(candidate)).toBe(false);

    const repair = cycle(state, { candidate });
    expect(repair.status).toBe(0);
    expect(repair.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repair.result.attemptId).toBe(null);
    expect(repair.result.fixtureCalls).toEqual([]);
    expect(repair.result.replay).toBe(true);
    const written = JSON.parse(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8"));
    expect(written.status).toBe("INACTIVE");
    expect(written.recordValueHash).toBe(afterFailure.registeredCandidates[0].recordValueHash);
    // Repair goes through the same capability validation, from the stored
    // capture bytes, and registers nothing new.
    const after = inspect(state);
    expect(after.registeredCandidates).toHaveLength(1);
    expect(after.publishedAttempts).toBe(1);
    expect(after.candidateReceipts).toBe(afterFailure.candidateReceipts);
  }, 180_000);

  it("refuses to overwrite foreign output and preserves unrelated output", () => {
    const base = workspace("durable-foreign-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    const unrelated = path.join(base, "unrelated");
    fs.mkdirSync(unrelated, { recursive: true });
    fs.writeFileSync(path.join(unrelated, "keep.txt"), "unrelated bytes\n");

    cycle(state, { candidate, args: ["--fault", "materialize"] });
    fs.mkdirSync(candidate, { recursive: true });
    fs.writeFileSync(path.join(candidate, "candidate.json"), "{\"foreign\":true}\n");

    const conflict = cycle(state, { candidate });
    expect(conflict.status).not.toBe(0);
    expect(conflict.stderr).toContain("CANDIDATE_OUTPUT_CONFLICT");
    expect(JSON.parse(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8")))
      .toEqual({ foreign: true });
    expect(fs.readFileSync(path.join(unrelated, "keep.txt"), "utf8")).toBe("unrelated bytes\n");
  }, 180_000);
});

describe("interrupted requests are retried, not replayed", () => {
  it("names a bounded retry, carries the unresolved exposure, and caps it", () => {
    const base = workspace("durable-retry-");
    const state = path.join(base, "state");
    const crash = () => cycle(state, {
      args: ["--crash-on-unresolved-accounting"],
      env: { ADMISSION_SETTLEMENT_FAULT: "eio" },
    });

    expect(crash().status).not.toBe(0);
    const retry = cycle(state, { candidate: path.join(base, "candidate-1") });
    expect(retry.status).toBe(0);
    expect(retry.result.replay).toBe(false);
    expect(retry.result.retry).toMatchObject({
      authorized: true,
      reason: "PRIOR_REQUEST_UNRESOLVED",
      unresolvedNamespaces: 1,
      unresolvedRequests: 1,
      maximumUnresolvedNamespaces: 3,
    });
    // The requests that were started and never settled stay visible: future
    // aggregate budgeting has to charge for them, not lose them.
    expect(retry.result.unresolvedExposure.knownRequests).toBe(1);
    expect(retry.result.unresolvedExposure.unknownAccounting).toEqual({
      namespaces: 0,
      reasons: [],
    });
    expect(retry.result.unresolvedExposure.attemptIds).toHaveLength(1);
    expect(retry.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);

    crash();
    crash();
    const capped = cycle(state, { candidate: path.join(base, "candidate-2"), args: ["--recheck"] });
    expect(capped.status).not.toBe(0);
    expect(capped.stderr).toContain("UNRESOLVED_EXPOSURE_LIMIT");
    const after = inspect(state);
    expect(after.inflightJournals.filter((j) => j.unresolvedReason).length).toBe(3);
    expect(fs.existsSync(path.join(base, "candidate-2"))).toBe(false);
  }, 240_000);

  it("refuses new work when retained accounting is unknown, without rewriting its journal", () => {
    const cases = [
      ["missing", "journalUnreadable", (journalPath) => fs.rmSync(journalPath)],
      ["torn", "journalUnreadable", (journalPath) => fs.appendFileSync(journalPath, '{"type":"SETTLED"')],
      ["null", "journalUnreadable", (journalPath) => fs.appendFileSync(journalPath, "null\n")],
      ["unsupported", "schemaUnsupported", (journalPath) => fs.appendFileSync(journalPath, '{"type":"UNSUPPORTED"}\n')],
      ["duplicate", "lifecycleInvalid", (journalPath) => fs.appendFileSync(journalPath,
        '{"type":"STARTED","id":1,"sourceId":"synthetic-apple-card","url":"https://www.apple.com/legal/card"}\n')],
      ["mismatched-settlement", "associationInvalid", (journalPath) => fs.appendFileSync(journalPath,
        '{"type":"SETTLED","id":1,"sourceId":"synthetic-apple-card","url":"https://www.apple.com/wrong"}\n')],
    ];
    for (const [label, reasonCode, mutate] of cases) {
      const base = workspace(`durable-unknown-${label}-`);
      const state = path.join(base, "state");
      const candidate = path.join(base, "candidate-1");
      expect(cycle(state, { args: ["--crash-on-unresolved-accounting"],
        env: { ADMISSION_SETTLEMENT_FAULT: "eio" } }).status).not.toBe(0);
      const crashed = inspect(state);
      const attemptId = crashed.inflightNamespaces[0];
      const journalPath = path.join(state, "artifacts", "inflight", attemptId, runtime.REQUEST_JOURNAL_NAME);
      mutate(journalPath);
      const mutated = fs.existsSync(journalPath) ? fs.readFileSync(journalPath) : null;

      const refused = cycle(state, { candidate });
      expect(refused.status, label).not.toBe(0);
      expect(refused.stderr, label).toContain("UNKNOWN_REQUEST_ACCOUNTING");
      expect(fs.existsSync(candidate), label).toBe(false);
      const after = inspect(state);
      expect(after.attempts, label).toEqual({ RUNNING: 0, COMMITTED: 0, FAILED: 1 });
      expect(after.inflightNamespaces, label).toContain(attemptId);
      expect(after.inflightJournals.find((journal) => journal.attemptId === attemptId)
        .unresolvedReason, label).toBe(reasonCode);
      expect(fs.existsSync(journalPath) ? fs.readFileSync(journalPath) : null, label).toEqual(mutated);
    }
  }, 240_000);

  it("permits safe completed replay while retaining unknown accounting", () => {
    const base = workspace("durable-unknown-replay-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    const completed = cycle(state, {
      candidate,
      args: ["--cycle-clock", BEFORE_EXPIRY],
    });
    expect(completed.status).toBe(0);
    expect(completed.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);

    const interrupted = cycle(state, {
      args: ["--recheck", "--cycle-clock", BEFORE_EXPIRY, "--crash-on-unresolved-accounting"],
      env: { ADMISSION_SETTLEMENT_FAULT: "eio" },
    });
    expect(interrupted.status).not.toBe(0);
    const crashed = inspect(state);
    const attemptId = crashed.runningAttemptIds[0];
    const journalPath = path.join(state, "artifacts", "inflight", attemptId, runtime.REQUEST_JOURNAL_NAME);
    fs.appendFileSync(journalPath,
      '{"type":"SETTLED","id":1,"sourceId":"synthetic-apple-card","url":"https://www.apple.com/wrong"}\n');
    const unknownBytes = fs.readFileSync(journalPath);

    const replay = cycle(state, { args: ["--cycle-clock", BEFORE_EXPIRY] });
    expect(replay.status).toBe(0);
    expect(replay.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
    expect(replay.result.replay).toBe(true);
    expect(replay.result.retry).toBe(null);
    expect(replay.result.attemptId).toBe(null);
    expect(replay.result.fixtureCalls).toEqual([]);
    expect(replay.result.unresolvedExposure.knownRequests).toBe(0);
    expect(replay.result.unresolvedExposure.unknownAccounting).toEqual({
      namespaces: 1,
      reasons: ["associationInvalid"],
    });
    const after = inspect(state);
    expect(after.attempts).toEqual({ RUNNING: 0, COMMITTED: 1, FAILED: 1 });
    expect(after.inflightJournals.find((journal) => journal.attemptId === attemptId)
      .unresolvedReason).toBe("associationInvalid");
    expect(fs.readFileSync(journalPath)).toEqual(unknownBytes);
  }, 180_000);

  it("reports a not-due cycle as replay with no retry", () => {
    const base = workspace("durable-replay-flag-");
    const state = path.join(base, "state");
    cycle(state, {
      candidate: path.join(base, "candidate-1"),
      args: ["--cycle-clock", BEFORE_EXPIRY],
    });
    const replay = cycle(state, { args: ["--cycle-clock", BEFORE_EXPIRY] });
    expect(replay.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
    expect(replay.result.replay).toBe(true);
    expect(replay.result.retry).toBe(null);
    expect(replay.result.unresolvedExposure.knownRequests).toBe(0);
    expect(replay.result.unresolvedExposure.unknownAccounting).toEqual({
      namespaces: 0,
      reasons: [],
    });
  }, 180_000);
});

describe("dueness is driven by an advancing cycle clock", () => {
  let base;
  let state;
  let first;

  beforeAll(() => {
    base = workspace("durable-clock-");
    state = path.join(base, "state");
    first = cycle(state, {
      candidate: path.join(base, "candidate-1"),
      args: ["--cycle-clock", BEFORE_EXPIRY],
    });
  }, 180_000);

  it("holds the work not due before the registered evidence expires", () => {
    expect(first.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
    expect(first.result.cycleClock).toMatchObject({ now: BEFORE_EXPIRY, source: "supplied" });
    const held = cycle(state, { args: ["--cycle-clock", BEFORE_EXPIRY] });
    expect(held.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
    expect(held.result.fixtureCalls).toEqual([]);
    expect(held.result.attemptId).toBe(null);
  }, 180_000);

  it("becomes due once the clock advances past the expiry", () => {
    const due = cycle(state, { args: ["--cycle-clock", AFTER_EXPIRY] });
    expect(due.result.outcome).not.toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
    expect(due.result.attemptId).not.toBe(null);
    expect(due.result.accounting.startedCount).toBe(1);
    expect(due.result.cycleClock).toMatchObject({ now: AFTER_EXPIRY, source: "supplied" });
  }, 180_000);

  it("is due under the real clock, because the synthetic evidence is long expired", () => {
    const real = cycle(state, { args: ["--recheck"] });
    expect(real.result.cycleClock.source).toBe("real");
    expect(real.result.attemptId).not.toBe(null);
  }, 180_000);

  it("cannot move the evidence clock or earn credit at any cycle clock", () => {
    const late = cycle(state, {
      candidate: path.join(base, "candidate-late"),
      args: ["--cycle-clock", AFTER_EXPIRY, "--recheck"],
    });
    // The cycle clock decides only whether work is due. The binding it would
    // register still observes the record's own artifact date and still expires
    // a day later, and the credit is still none.
    expect(late.result.derived.bindingObservedAt).toBe(first.result.derived.bindingObservedAt);
    expect(late.result.asOf).toBe(first.result.asOf);
    expect(late.result.credit.authoritativeCredit).toBe("NONE");
    const after = inspect(state);
    expect(after.acceptedSources).toBe(0);
    for (const entry of after.registeredCandidates) {
      expect(entry.document.expiresAt).toBe(first.result.registration.expiresAt);
      expect(entry.document.authoritativeCredit).toBe("NONE");
    }
  }, 180_000);
});
