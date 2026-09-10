// The bounded recurring path has to maintain its own disposable artifacts.
//
// Two classes of artifact were written by the durable lifecycle and swept by
// nothing: the raw admission bodies under `diagnostic-http/<attemptId>/`, and
// the exclusive output claims under `candidate-output-claims/<attemptId>.json`.
// They grow with every cycle and no existing sweep has ever looked at them.
//
// The hard part is not deletion, it is eligibility. Age is a necessary
// condition and never a sufficient one: a raw body is the only record of what a
// started request returned, and a claim is the only thing that distinguishes
// this state's output from somebody else's. Every case below therefore fixes
// what is *referenced* and then asks what maintenance did with it, rather than
// asking whether an mtime was old enough.
//
// Every fixture is disposable and every artifact is produced by the real entry
// points, so what is being swept is what the system actually writes.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DIAGNOSTIC_CAPTURE_DIRECTORY,
  MAINTENANCE_RETENTION,
  runStateMaintenance,
} from "./freshness-state-maintenance.mjs";
import {
  OUTPUT_CLAIM_DIRECTORY,
  inspectDurableState,
  loadDurableRuntime,
  openDurableState,
} from "./apple-card-durable-lifecycle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const LIFECYCLE = path.join(ROOT, "scripts/apple-card-durable-lifecycle.mjs");
const MAINTENANCE = path.join(ROOT, "scripts/freshness-state-maintenance.mjs");
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const DAY_MS = 86_400_000;
const temporaryDirectories = [];
let runtime;

function workspace(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return {
    base: created,
    stateRoot: path.join(created, "a3"),
    candidate: path.join(created, "candidate"),
  };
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

/** One real durable cycle, which is what produces both artifact classes. */
function cycle(space, { candidate = null, args = [] } = {}) {
  const argv = ["--state-root", space.stateRoot,
    "--fixture", JSON.stringify({ "catch-all": "2.25" }),
    "--cycle-clock", BEFORE_EXPIRY, ...args];
  if (candidate) argv.push("--candidate", candidate);
  const run = spawnSync(process.execPath, [LIFECYCLE, ...argv], {
    cwd: ROOT, encoding: "utf8", timeout: 240_000,
  });
  const head = run.stdout.split("\nDURABLE RECORD CYCLE")[0].trim();
  return { status: run.status, stderr: run.stderr, result: head.startsWith("{") ? JSON.parse(head) : null };
}

function inspect(space) {
  const opened = openDurableState({ runtime, stateRoot: space.stateRoot, lock: false });
  try {
    return inspectDurableState(opened);
  } finally {
    opened.close();
  }
}

/** Maintenance through the owned state, which is the entry the CLI also uses. */
function maintain(space, options = {}) {
  const opened = openDurableState({ runtime, stateRoot: space.stateRoot });
  try {
    return runStateMaintenance(opened, options);
  } finally {
    opened.close();
  }
}

function diagnosticRoot(space) {
  return path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
}

function claimRoot(space) {
  return path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY);
}

function listing(directory) {
  try {
    return fs.readdirSync(directory).sort();
  } catch {
    return [];
  }
}

/** Push an entry's mtime past any plausible retention window. */
function age(target, days) {
  const when = new Date(Date.now() - days * DAY_MS);
  fs.utimesSync(target, when, when);
}

function attemptWithDiagnostics(space) {
  const names = listing(diagnosticRoot(space));
  expect(names.length).toBeGreaterThan(0);
  return names[0];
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

describe("expired, unreferenced, owned artifacts are reclaimed", () => {
  let space;
  let attemptId;
  let report;

  beforeAll(() => {
    space = workspace("maintenance-reclaim-");
    expect(cycle(space, { candidate: space.candidate }).status).toBe(0);
    attemptId = attemptWithDiagnostics(space);
    // The candidate directory is the deliverable and lives outside the state
    // root. Removing it is what makes its claim reference nothing.
    fs.rmSync(space.candidate, { recursive: true, force: true });
    age(path.join(diagnosticRoot(space), attemptId), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);
    age(path.join(claimRoot(space), `${attemptId}.json`), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);
    report = maintain(space);
  }, 300_000);

  it("removes the raw bodies whose attempt is terminal and settled", () => {
    expect(report.diagnosticCaptures.removed).toEqual([attemptId]);
    expect(listing(diagnosticRoot(space))).not.toContain(attemptId);
  });

  it("keeps the claim its registration still depends on, output or no output", () => {
    // Deciding a claim's fate on whether its directory exists right now was
    // wrong in a way nothing could undo. A claim is only ever written from the
    // writer's allocation hook, which fires only for a directory the writer
    // exclusively created, so a claim deleted while its output was briefly
    // absent could never be rewritten — and the restored output would be
    // refused as unclaimed for good. The claim's lifetime belongs to the
    // registration that still names the directory, not to a single lstat.
    expect(report.outputClaims.removed).toEqual([]);
    expect(report.outputClaims.retained)
      .toContainEqual({ name: `${attemptId}.json`, reason: "REPAIR_DEPENDENCY" });
    expect(listing(claimRoot(space))).toEqual([`${attemptId}.json`]);
  });

  it("lets output come back after a sweep and still be recognised as its own", () => {
    // The hazard itself: absent at the moment of the sweep, present again
    // afterwards. The next cycle must accept the output rather than refuse it.
    expect(fs.existsSync(space.candidate)).toBe(false);
    const repair = cycle(space, { candidate: space.candidate });
    expect(repair.status).toBe(0);
    expect(repair.result.outcome).toBe("REPAIRED_CANDIDATE_OUTPUT");
    expect(repair.result.fixtureCalls).toEqual([]);
    const replay = cycle(space, { candidate: space.candidate });
    expect(replay.status).toBe(0);
    expect(replay.result.outcome).toBe("ALREADY_COMPLETE_NOT_DUE");
  }, 300_000);

  it("reclaims a genuinely orphaned claim with no registration", () => {
    const orphan = workspace("maintenance-orphan-");
    expect(cycle(orphan, { candidate: orphan.candidate }).status).toBe(0);
    const claims = listing(claimRoot(orphan));
    expect(claims).toHaveLength(1);
    // Explicit fixture removal of registration authority, not just its bytes.
    // This is not an operational deregistration or an acknowledgement path.
    const opened = openDurableState({ runtime, stateRoot: orphan.stateRoot });
    try {
      opened.ledger.db.prepare("DELETE FROM artifacts WHERE name = ?")
        .run("catalog-record-candidate.json");
    } finally { opened.close(); }
    expect(inspect(orphan).registeredCandidates).toEqual([]);
    fs.rmSync(orphan.candidate, { recursive: true, force: true });
    age(path.join(claimRoot(orphan), claims[0]), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);
    const orphaned = maintain(orphan);
    expect(orphaned.outputClaims.removed).toEqual(claims);
    expect(listing(claimRoot(orphan))).toEqual([]);
    expect(maintain(orphan).outputClaims.removed).toEqual([]);
  }, 300_000);

  it("makes no request and leaves the ledger's own accounting alone", () => {
    expect(report.requests).toBe(0);
    const state = inspect(space);
    expect(state.attempts.RUNNING).toBe(0);
    expect(state.publishedAttempts).toBeGreaterThan(0);
    expect(state.registeredCandidates.length).toBeGreaterThan(0);
  });
});

describe("age alone never proves eligibility", () => {
  let space;
  let attemptId;

  beforeAll(() => {
    space = workspace("maintenance-referenced-");
    expect(cycle(space, { candidate: space.candidate }).status).toBe(0);
    attemptId = attemptWithDiagnostics(space);
    age(path.join(claimRoot(space), `${attemptId}.json`), MAINTENANCE_RETENTION.diagnosticRetentionDays + 30);
  }, 300_000);

  // Each case ages exactly what it is about, so nothing survives by having been
  // written recently and nothing is reclaimed by an earlier case's sweep.
  const ageCaptures = () =>
    age(path.join(diagnosticRoot(space), attemptId), MAINTENANCE_RETENTION.diagnosticRetentionDays + 30);

  it("keeps a claim whose registration still names its directory", () => {
    const report = maintain(space);
    expect(report.outputClaims.removed).toEqual([]);
    expect(report.outputClaims.retained)
      .toContainEqual({ name: `${attemptId}.json`, reason: "REPAIR_DEPENDENCY" });
    expect(listing(claimRoot(space))).toEqual([`${attemptId}.json`]);
  });

  it("keeps the raw bodies of an attempt this process declares active", () => {
    ageCaptures();
    const report = maintain(space, { activeAttemptIds: [attemptId] });
    expect(report.diagnosticCaptures.removed).toEqual([]);
    expect(report.diagnosticCaptures.retained).toContainEqual({ name: attemptId, reason: "ACTIVE" });
  });

  it("keeps the raw bodies of an attempt whose accounting is unresolved", () => {
    // The only record of what a started request returned. Its namespace says
    // the accounting never settled, so the bytes are still evidence.
    const namespace = path.join(space.stateRoot, "artifacts", "inflight", attemptId);
    fs.mkdirSync(namespace, { recursive: true, mode: 0o700 });
    const limits = `${JSON.stringify({ type: "LIMITS", kind: "DIAGNOSTIC", at: BEFORE_EXPIRY })}\n`;
    const started = JSON.stringify({
      type: "STARTED", id: 1, sourceId: "fx-unsettled",
      url: "https://www.apple.com/newsroom/", active: 1, at: BEFORE_EXPIRY,
    });
    fs.writeFileSync(path.join(namespace, "request-admission.txt"), `${limits}${started}\n`, { mode: 0o600 });
    ageCaptures();
    const report = maintain(space);
    expect(report.diagnosticCaptures.removed).toEqual([]);
    expect(report.diagnosticCaptures.retained)
      .toContainEqual({ name: attemptId, reason: "UNRESOLVED_ACCOUNTING" });
    expect(listing(diagnosticRoot(space))).toContain(attemptId);
  });
});

describe("cleanup operates only on state this run owns", () => {
  let space;
  let outsider;

  beforeAll(() => {
    space = workspace("maintenance-foreign-");
    expect(cycle(space).status).toBe(0);
    outsider = path.join(space.base, "outside-the-state-root");
    fs.mkdirSync(outsider, { recursive: true });
    fs.writeFileSync(path.join(outsider, "keep.bin"), "not this state's business");
    fs.symlinkSync(outsider, path.join(diagnosticRoot(space), "linked-elsewhere"));
    fs.mkdirSync(path.join(diagnosticRoot(space), "not-an-attempt-of-this-state"), { mode: 0o700 });
    fs.writeFileSync(
      path.join(diagnosticRoot(space), "not-an-attempt-of-this-state", "0.bin"), "foreign");
    fs.mkdirSync(claimRoot(space), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(claimRoot(space), "unreadable.json"), "{ not json", { mode: 0o600 });
    for (const name of listing(diagnosticRoot(space))) {
      const target = path.join(diagnosticRoot(space), name);
      if (!fs.lstatSync(target).isSymbolicLink()) {
        age(target, MAINTENANCE_RETENTION.diagnosticRetentionDays + 40);
      }
    }
    age(path.join(claimRoot(space), "unreadable.json"), MAINTENANCE_RETENTION.diagnosticRetentionDays + 40);
  }, 300_000);

  it("never follows a symlink and never touches what it points at", () => {
    const report = maintain(space);
    expect(report.diagnosticCaptures.unsafeEntries).toBeGreaterThan(0);
    expect(listing(diagnosticRoot(space))).toContain("linked-elsewhere");
    expect(listing(outsider)).toEqual(["keep.bin"]);
  });

  it("leaves an entry no attempt of this state owns", () => {
    const report = maintain(space);
    expect(report.diagnosticCaptures.retained)
      .toContainEqual({ name: "not-an-attempt-of-this-state", reason: "UNKNOWN_OWNERSHIP" });
    expect(listing(diagnosticRoot(space))).toContain("not-an-attempt-of-this-state");
  });

  it("refuses cleanup on a claim it cannot read rather than guessing", () => {
    const report = maintain(space);
    expect(report.outputClaims.removed).not.toContain("unreadable.json");
    expect(report.outputClaims.retained)
      .toContainEqual({ name: "unreadable.json", reason: "UNKNOWN_OWNERSHIP" });
    expect(listing(claimRoot(space))).toContain("unreadable.json");
  });

  it("refuses to run at all without the state-root run lock", () => {
    const opened = openDurableState({ runtime, stateRoot: space.stateRoot, lock: false });
    try {
      expect(() => runStateMaintenance(opened)).toThrow(/inspection only/);
    } finally {
      opened.close();
    }
  });
});

describe("interruption followed by restart converges", () => {
  it("finishes a directory a previous sweep left half-removed", () => {
    const space = workspace("maintenance-restart-");
    expect(cycle(space).status).toBe(0);
    const attemptId = attemptWithDiagnostics(space);
    const directory = path.join(diagnosticRoot(space), attemptId);
    // Exactly what an interruption between "unlink the files" and "remove the
    // directory" leaves behind.
    for (const name of listing(directory)) fs.rmSync(path.join(directory, name));
    age(directory, MAINTENANCE_RETENTION.diagnosticRetentionDays + 10);
    const report = maintain(space);
    expect(report.diagnosticCaptures.removed).toEqual([attemptId]);
    expect(listing(diagnosticRoot(space))).not.toContain(attemptId);
    // And again, on a state where there is nothing left to do.
    const second = maintain(space);
    expect(second.diagnosticCaptures.removed).toEqual([]);
    expect(second.requests).toBe(0);
  }, 300_000);
});

describe("maintenance leaves candidate repair possible", () => {
  it("repairs a registered candidate whose directory was removed after a sweep", () => {
    const space = workspace("maintenance-repair-");
    expect(cycle(space, { candidate: space.candidate }).status).toBe(0);
    const before = inspect(space).registeredCandidates.length;
    expect(before).toBeGreaterThan(0);
    const report = maintain(space);
    expect(report.requests).toBe(0);
    // The claim is still there because the output is still there.
    expect(listing(claimRoot(space)).length).toBe(1);
    fs.rmSync(space.candidate, { recursive: true, force: true });
    // The registration recorded the directory it intended, so the next cycle
    // rebuilds it from the stored capture rather than requesting anything.
    const repair = cycle(space, { candidate: space.candidate });
    expect(repair.status).toBe(0);
    expect(repair.result.outcome).toBe("REPAIRED_CANDIDATE_OUTPUT");
    expect(repair.result.fixtureCalls).toEqual([]);
    expect(fs.readdirSync(space.candidate).sort()).toEqual(["candidate.json", "status.json"]);
    expect(inspect(space).registeredCandidates.length).toBeGreaterThanOrEqual(before);
  }, 300_000);
});

describe("the local maintenance entry runs without acquisition", () => {
  it("performs eligible maintenance from the command line and requests nothing", () => {
    const space = workspace("maintenance-cli-");
    expect(cycle(space, { candidate: space.candidate }).status).toBe(0);
    const attemptId = attemptWithDiagnostics(space);
    fs.rmSync(space.candidate, { recursive: true, force: true });
    age(path.join(diagnosticRoot(space), attemptId), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);
    age(path.join(claimRoot(space), `${attemptId}.json`), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);
    const captureObjectsBefore = inspect(space).captureObjects;
    const run = spawnSync(process.execPath, [MAINTENANCE, "--state-root", space.stateRoot], {
      cwd: ROOT, encoding: "utf8", timeout: 240_000,
    });
    expect(run.status).toBe(0);
    const head = run.stdout.split("\nSTATE MAINTENANCE")[0].trim();
    const report = JSON.parse(head);
    expect(report.requests).toBe(0);
    expect(report.diagnosticCaptures.removed).toEqual([attemptId]);
    // The claim stays: its registration still names the directory, so it is a
    // repair dependency however long ago it was written.
    expect(report.outputClaims.removed).toEqual([]);
    const after = inspect(space);
    // No attempt was begun, no namespace opened, no capture stored.
    expect(after.attempts.RUNNING).toBe(0);
    expect(after.captureObjects).toBe(captureObjectsBefore);
    expect(after.inflightNamespaces).toEqual([]);
  }, 300_000);
});
