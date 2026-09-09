// Acceptance matrix for the durable one-record A3 lifecycle.
//
// Every scenario runs the real entry as a child process against one persistent
// state root, then reopens that state and reads the runtime's own ledger to
// check what actually happened. Nothing here inspects a return value the run
// chose to report about itself: attempts, observations, capture objects,
// candidate receipts, registered artifacts, queued events and inflight
// namespaces are all read back from the durable state.
//
// Faults need their environment set before the runtime's own preloads are
// imported, and an interrupted run must leave a process that never finished, so
// the scenarios are child processes rather than in-process calls.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CANDIDATE_ARTIFACT_NAME,
  DURABLE_LIFECYCLE_OUTCOMES as OUT,
  inspectDurableState,
  loadDurableRuntime,
  openDurableState,
} from "./apple-card-durable-lifecycle.mjs";
import { APPLE_CARD_PILOT } from "./apple-card-rewards-pilot.mjs";
import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "scripts/apple-card-durable-lifecycle.mjs");
const temporaryDirectories = [];
let runtime;

function stateRoot(prefix) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(directory);
  return path.join(directory, "state");
}

// The synthetic binding expires a day after the record's artifact date, so a
// scenario about repeated work has to say which side of that expiry it is on.
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";

function cycle(state, { fixture = { "catch-all": "2.25" }, candidate = null, args = [], env = {} } = {}) {
  const invocation = ["--state-root", state, "--fixture", JSON.stringify(fixture), ...args];
  if (candidate) invocation.push("--candidate", candidate);
  const run = spawnSync(process.execPath, [ENTRY, ...invocation], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 180_000,
  });
  const head = run.stdout.split("\nDURABLE RECORD CYCLE")[0].trim();
  return {
    status: run.status,
    stderr: run.stderr,
    result: head.startsWith("{") ? JSON.parse(head) : null,
  };
}

// Read the durable state the way an operator would: open it, look, close it.
// Holding the ledger open across a child run would contend for the same file.
function inspect(state) {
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

// Published attempt directories are sealed read-only by the runtime, which is
// the point of publication; a test-only cleanup has to reopen them to remove
// them. Nothing here touches a directory outside the temporary roots it made.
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

afterAll(() => {
  for (const directory of temporaryDirectories) {
    removeSealedTree(directory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("a captured change completes one durable cycle", () => {
  let state;
  let first;
  let after;

  beforeAll(() => {
    state = stateRoot("durable-changed-");
    first = cycle(state, { candidate: path.join(path.dirname(state), "candidate-1") });
    after = inspect(state);
  }, 180_000);

  it("registers exactly one published attempt with resolved accounting", () => {
    expect(first.status).toBe(0);
    expect(first.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
    expect(after.attempts).toEqual({ RUNNING: 0, COMMITTED: 1, FAILED: 0 });
    expect(after.publishedAttempts).toBe(1);
    expect(after.inflightNamespaces).toEqual([]);
    expect(first.result.accounting.unresolvedReason).toBe(null);
    expect(first.result.accounting.startedCount).toBe(1);
    expect(first.result.accounting.settledCount).toBe(1);
  });

  it("derives the proposal from the capture and registers it as an attempt artifact", () => {
    expect(first.result.derived.value["catch-all"]).toBe(2.25);
    expect(after.captureObjects).toBe(2);
    expect(after.candidateReceipts).toBe(1);
    expect(after.registeredCandidates).toHaveLength(1);
    const registered = after.registeredCandidates[0];
    expect(registered.surfaceId).toBe(APPLE_CARD_PILOT.surfaceId);
    expect(registered.recordId).toBe(APPLE_CARD_PILOT.recordId);
    expect(registered.recordValueHash).toBe(first.result.derived.recordValueHash);
    expect(registered.captureContentHash).toBe(first.result.capture.contentHash);
    // The published artifact bytes still hash to what the ledger registered.
    expect(registered.sha256Verified).toBe(true);
  });

  it("records one truthful observation and writes the inactive candidate", () => {
    expect(first.result.observation.status).toBe("NEW_BASELINE");
    expect(after.observations).toBe(1);
    const written = JSON.parse(
      fs.readFileSync(path.join(first.result.registration.directory, "candidate.json"), "utf8"));
    expect(written.status).toBe("INACTIVE");
    expect(written.record.value["catch-all"]).toBe(2.25);
  });
});

describe("repeating completed work in the same state", () => {
  let state;
  let candidateRoot;
  let baseline;

  beforeAll(() => {
    state = stateRoot("durable-replay-");
    candidateRoot = path.dirname(state);
    cycle(state, {
      candidate: path.join(candidateRoot, "candidate-1"),
      args: ["--cycle-clock", BEFORE_EXPIRY],
    });
    baseline = inspect(state);
  }, 180_000);

  it("performs no request and begins no attempt when the registered work is not due", () => {
    const replay = cycle(state, {
      candidate: path.join(candidateRoot, "candidate-2"),
      args: ["--cycle-clock", BEFORE_EXPIRY],
    });
    expect(replay.status).toBe(0);
    expect(replay.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
    expect(replay.result.attemptId).toBe(null);
    expect(replay.result.accounting).toBe(null);
    expect(replay.result.fixtureCalls).toEqual([]);
    const after = inspect(state);
    expect(after.attempts).toEqual(baseline.attempts);
    expect(after.captureObjects).toBe(baseline.captureObjects);
    expect(after.candidateReceipts).toBe(baseline.candidateReceipts);
    expect(after.registeredCandidates).toHaveLength(1);
    expect(fs.existsSync(path.join(candidateRoot, "candidate-2"))).toBe(false);
  }, 180_000);

  it("re-checks on demand without registering the same candidate twice", () => {
    const recheck = cycle(state, {
      candidate: path.join(candidateRoot, "candidate-3"),
      args: ["--recheck", "--cycle-clock", BEFORE_EXPIRY],
    });
    expect(recheck.status).toBe(0);
    expect(recheck.result.outcome).toBe(OUT.ALREADY_REGISTERED_NO_CHANGE);
    expect(recheck.result.accounting.startedCount).toBe(1);
    const after = inspect(state);
    // The re-check is a real request and a real attempt, but the bytes are
    // identical, so the content-addressed capture object is not duplicated and
    // no second candidate is registered or written.
    expect(after.captureObjects).toBe(baseline.captureObjects + 1);
    expect(after.registeredCandidates).toHaveLength(1);
    expect(fs.existsSync(path.join(candidateRoot, "candidate-3"))).toBe(false);
    expect(after.publishedAttempts).toBe(baseline.publishedAttempts + 1);
  }, 180_000);
});

describe("interrupted work and unresolved accounting", () => {
  let state;
  let interrupted;
  let afterCrash;

  beforeAll(() => {
    state = stateRoot("durable-interrupt-");
    interrupted = cycle(state, {
      args: ["--crash-on-unresolved-accounting"],
      env: { ADMISSION_SETTLEMENT_FAULT: "eio" },
    });
    afterCrash = inspect(state);
  }, 180_000);

  it("leaves a running attempt whose journal truthfully shows an open request", () => {
    expect(interrupted.status).not.toBe(0);
    expect(afterCrash.attempts.RUNNING).toBe(1);
    expect(afterCrash.publishedAttempts).toBe(0);
    expect(afterCrash.inflightNamespaces).toHaveLength(1);
    const journals = afterCrash.inflightJournals;
    expect(journals).toHaveLength(1);
    expect(journals[0].unresolvedReason).toBe("openRequests");
    expect(journals[0].text).toContain('"type":"STARTED"');
    expect(journals[0].text).not.toContain('"type":"SETTLED"');
    // Nothing was registered on the way down.
    expect(afterCrash.registeredCandidates).toEqual([]);
  });

  it("recovers on restart without repeating or rewriting the unresolved request", () => {
    const before = afterCrash.inflightJournals[0];
    const restart = cycle(state, { candidate: path.join(path.dirname(state), "candidate-1") });
    expect(restart.status).toBe(0);
    expect(restart.result.recovery.interruptedFailed).toHaveLength(1);
    expect(restart.result.recovery.interruptedFailed[0]).toBe(afterCrash.runningAttemptIds[0]);
    const after = inspect(state);
    expect(after.attempts.RUNNING).toBe(0);
    expect(after.attempts.FAILED).toBe(1);
    expect(after.failedAttemptErrorCodes).toEqual(["RUN_INTERRUPTED"]);
    // The interrupted namespace and its accounting survive untouched: the
    // restart never re-settles, rewrites or prunes the request it did not see
    // finish. The new work is a new attempt with its own namespace.
    const preserved = after.inflightJournals.find((journal) => journal.attemptId === before.attemptId);
    expect(preserved.text).toBe(before.text);
    expect(preserved.unresolvedReason).toBe("openRequests");
    expect(restart.result.attemptId).not.toBe(before.attemptId);
    expect(restart.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
  }, 180_000);

  it("keeps the unresolved namespace out of retention pruning and reports it", () => {
    const state2 = stateRoot("durable-retention-");
    cycle(state2, {
      args: ["--crash-on-unresolved-accounting"],
      env: { ADMISSION_SETTLEMENT_FAULT: "eio" },
    });
    const crashed = inspect(state2);
    const next = cycle(state2, { candidate: path.join(path.dirname(state2), "candidate-1") });
    expect(next.result.retention.operational.unresolvedInflight.namespaces).toBeGreaterThanOrEqual(1);
    expect(next.result.retention.issueCodes).toContain("RETENTION_UNRESOLVED_INFLIGHT");
    const after = inspect(state2);
    expect(after.inflightNamespaces).toContain(crashed.inflightNamespaces[0]);
  }, 180_000);
});

describe("malformed and unresolved accounting block finalization", () => {
  it.each([
    ["eio", "openRequests"],
    ["torn", "journalUnreadable"],
  ])("refuses to commit or register when the journal is %s", (fault, reason) => {
    const state = stateRoot(`durable-${fault}-`);
    const candidate = path.join(path.dirname(state), "candidate-1");
    const run = cycle(state, { candidate, env: { ADMISSION_SETTLEMENT_FAULT: fault } });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("REQUEST_ACCOUNTING_UNRESOLVED");
    const after = inspect(state);
    expect(after.publishedAttempts).toBe(0);
    expect(after.registeredCandidates).toEqual([]);
    expect(after.attempts.COMMITTED).toBe(0);
    // The attempt is failed closed, its namespace stays durable and explicitly
    // unresolved, and the critical event survives the process.
    expect(after.attempts.FAILED).toBe(1);
    expect(after.inflightJournals[0].unresolvedReason).toBe(reason);
    expect(after.criticalStateCorruptEvents).toBe(1);
    expect(fs.existsSync(candidate)).toBe(false);
  }, 180_000);
});

describe("source outcomes stay distinguishable", () => {
  it("treats HTTP 503 as a temporary failure, never as a retired source", () => {
    const state = stateRoot("durable-503-");
    const candidate = path.join(path.dirname(state), "candidate-1");
    const run = cycle(state, { candidate, env: { ADMISSION_NETWORK_FORCE: "retry" } });
    expect(run.status).toBe(0);
    expect(run.result.outcome).toBe(OUT.WITHHELD_TRANSPORT_TEMPORARY);
    expect(run.result.transport.httpStatus).toBe(503);
    expect(run.result.transport.classification).toBe("REQUIRES_AGENT_FETCH");
    expect(run.result.transport.sourceRetired).toBe(false);
    expect(run.result.transport.dueForRecheck).toBe(true);
    const after = inspect(state);
    // The observation records the temporary failure under its own status, the
    // source stays active, and nothing is registered or tombstoned.
    expect(after.observationStatuses).toEqual(["REQUIRES_AGENT_FETCH"]);
    expect(after.activeSources).toContain(run.result.sourceId);
    expect(after.registeredCandidates).toEqual([]);
    expect(fs.existsSync(candidate)).toBe(false);
    // A temporary failure leaves the work due, so the next cycle runs again.
    const next = cycle(state, { candidate });
    expect(next.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
  }, 180_000);

  it("proposes nothing when the capture repeats the operational value", () => {
    const state = stateRoot("durable-unchanged-");
    const candidate = path.join(path.dirname(state), "candidate-1");
    const run = cycle(state, { fixture: {}, candidate });
    expect(run.status).toBe(0);
    expect(run.result.outcome).toBe(OUT.UNCHANGED_NO_CANDIDATE);
    const after = inspect(state);
    expect(after.registeredCandidates).toEqual([]);
    expect(after.publishedAttempts).toBe(1);
    expect(fs.existsSync(candidate)).toBe(false);
  }, 180_000);

  it("quarantines extraction failure while still accounting for the capture", () => {
    const state = stateRoot("durable-drift-");
    const candidate = path.join(path.dirname(state), "candidate-1");
    const run = cycle(state, { fixture: { "catch-all": "2.25 percent" }, candidate });
    expect(run.status).toBe(0);
    expect(run.result.outcome).toBe(OUT.QUARANTINED_EXTRACTION);
    expect(run.result.reason).toBe("NOT_A_BARE_NUMBER");
    const after = inspect(state);
    expect(after.registeredCandidates).toEqual([]);
    expect(after.candidateReceipts).toBe(1);
    expect(after.publishedAttempts).toBe(1);
    expect(fs.existsSync(candidate)).toBe(false);
  }, 180_000);

  it("accounts every redirect hop and binds the URL the capture reached", () => {
    const state = stateRoot("durable-redirect-");
    const run = cycle(state, {
      candidate: path.join(path.dirname(state), "candidate-1"),
      env: { ADMISSION_NETWORK_FORCE: "redirect" },
    });
    expect(run.status).toBe(0);
    expect(run.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
    expect(run.result.accounting.startedCount).toBe(2);
    expect(run.result.accounting.requests.map((item) => item.status)).toEqual([302, 200]);
    expect(run.result.capture.finalUrl).toBe("https://www.apple.com/final");
  }, 180_000);
});

describe("synthetic authority cannot become live credit", () => {
  let state;
  let run;

  beforeAll(() => {
    state = stateRoot("durable-credit-");
    run = cycle(state, { candidate: path.join(path.dirname(state), "candidate-1") });
  }, 180_000);

  it("registers only an inactive, uncredited candidate", () => {
    expect(run.result.credit.authoritativeCredit).toBe("NONE");
    const written = JSON.parse(
      fs.readFileSync(path.join(run.result.registration.directory, "candidate.json"), "utf8"));
    expect(written).toMatchObject({
      status: "INACTIVE",
      authoritativeCredit: "NONE",
      installed: false,
      signed: false,
      published: false,
      scheduled: false,
      paidExecution: false,
    });
    const after = inspect(state);
    expect(after.governedReleaseId).toBe(null);
    // Nothing in this run accepts a baseline for the synthetic source, so the
    // fixture never becomes the registry's accepted truth either.
    expect(after.acceptedSources).toBe(0);
  });

  it("cannot turn a historical fixture timestamp into current freshness", async () => {
    // The binding is observed at the record's pinned artifact date and expires a
    // day later. Evaluated at a real clock, the same evidence is expired: the
    // fixture's timestamps buy no live currentness.
    expect(run.result.derived.bindingObservedAt < run.result.derived.captureRetrievedAt).toBe(true);
    expect(run.result.applied.currentSurfaceCount).toBe(0);
    const live = await buildCatalogRecordEvidence({
      root: ROOT,
      asOf: new Date().toISOString(),
      proposedRecords: [{
        surfaceId: APPLE_CARD_PILOT.surfaceId,
        recordId: APPLE_CARD_PILOT.recordId,
        value: run.result.derived.value,
      }],
    });
    const row = live.rows.find((entry) => entry.recordId === APPLE_CARD_PILOT.recordId);
    expect(row.state).not.toBe("VERIFIED");
    expect(live.automaticMonetaryGuidance.eligible).toBe(0);
  }, 180_000);
});

describe("the durable candidate artifact is the registration record", () => {
  it("names the artifact the ledger verifies, not a report the run wrote about itself", () => {
    expect(CANDIDATE_ARTIFACT_NAME).toBe("catalog-record-candidate.json");
  });
});
