// Retention, restart recovery, replay, budget preservation and local health,
// proved together rather than one at a time.
//
// Each of these holds on its own in the suites beside this one. What they do
// not establish is that they hold *at the same time*: that reclaiming residue
// does not quietly consume an occurrence, that an interrupted sweep leaves
// output still owned and still repairable, that a hold nobody settled is still
// outstanding afterwards with the bytes that explain it, and that a state which
// cannot account for itself still refuses to run.
//
// So every case here interleaves maintenance with real cycles and then asks the
// durable records — the events table, the budget ledger, the execution journal,
// the admission journals and the runtime's own evidence resolver — rather than
// asking any summary a run produced about itself.
//
// This is offline qualification. Nothing here activates unattended operation.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { budgetState } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import { DIAGNOSTIC_CAPTURE_DIRECTORY, MAINTENANCE_RETENTION } from "./freshness-state-maintenance.mjs";
import {
  OUTPUT_CLAIM_DIRECTORY,
  inspectDurableState,
  loadDurableRuntime,
  openDurableState,
} from "./apple-card-durable-lifecycle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const A5 = path.join(ROOT, "scripts/freshness-a5-integration.mjs");
const LIFECYCLE = path.join(ROOT, "scripts/apple-card-durable-lifecycle.mjs");
const MAINTENANCE = path.join(ROOT, "scripts/freshness-state-maintenance.mjs");
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const OCCURRENCE_A = "2026-07-10T12:00:00.000Z";
const OCCURRENCE_B = "2026-07-11T12:00:00.000Z";
const AGGREGATE = { daily: 10, monthly: 100 };
const DAY_MS = 86_400_000;
const EXPIRED = MAINTENANCE_RETENTION.diagnosticRetentionDays + 20;
const POLICY = JSON.stringify([{
  sourceId: "synthetic-apple-card-rewards-fixture",
  surfaceId: "REWARDS_CATALOG_SYNTHETIC",
  cadenceDays: 1,
  anchorAt: OCCURRENCE_A,
  category: "RECURRING_FRESHNESS",
}]);
const temporaryDirectories = [];
let runtime;

function workspace(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return {
    base: created,
    stateRoot: path.join(created, "a3"),
    freshness: path.join(created, "freshness"),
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

function a5(space, { args = [] } = {}) {
  const run = spawnSync(process.execPath, [A5,
    "--state-root", space.stateRoot, "--freshness", space.freshness,
    "--cycle-clock", BEFORE_EXPIRY, "--fixture", JSON.stringify({ "catch-all": "2.25" }),
    ...args,
  ], { cwd: HERE, encoding: "utf8", timeout: 240_000 });
  const head = run.stdout.split("\nQUEUED FRESHNESS CYCLE")[0].trim();
  return { status: run.status, stderr: run.stderr, result: head.startsWith("{") ? JSON.parse(head) : null };
}

function occurrence(space, now, { args = [] } = {}) {
  return a5(space, { args: ["--recurring-policy", POLICY, "--recurring-now", now, ...args] });
}

/** The standalone local maintenance path: its own process, no cycle at all. */
function maintain(space) {
  const run = spawnSync(process.execPath, [MAINTENANCE, "--state-root", space.stateRoot], {
    cwd: ROOT, encoding: "utf8", timeout: 240_000,
  });
  const head = run.stdout.split("\nSTATE MAINTENANCE")[0].trim();
  return { status: run.status, stderr: run.stderr, report: head.startsWith("{") ? JSON.parse(head) : null };
}

function lifecycle(space, { candidate = null, args = [] } = {}) {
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

/** Durable facts, read back. */
function durable(space) {
  const opened = openDurableState({ runtime, stateRoot: space.stateRoot, lock: false });
  try {
    const inspected = inspectDurableState(opened);
    return {
      attempts: inspected.attempts,
      inflightJournals: inspected.inflightJournals.map((journal) => ({
        attemptId: journal.attemptId, unresolvedReason: journal.unresolvedReason, text: journal.text,
      })),
      registeredCandidates: inspected.registeredCandidates.length,
      captureObjects: inspected.captureObjects,
      claims: readExecutionJournal(space.freshness).attempts
        .map((entry) => ({ requestId: entry.requestId, status: entry.status, cost: entry.cost })),
      budget: budgetState({ directory: space.freshness, limit: AGGREGATE, now: Date.now() }),
    };
  } finally {
    opened.close();
  }
}

/** The runtime's own evidence resolver, over this state's real evidence. */
function evidenceResolution(space) {
  const opened = openDurableState({ runtime, stateRoot: space.stateRoot, lock: false });
  try {
    const hashes = [];
    const capture = opened.ledger.db
      .prepare("SELECT object_hash FROM capture_objects ORDER BY object_hash LIMIT 1").get();
    if (capture) hashes.push(capture.object_hash);
    const artifact = opened.ledger.db.prepare(`
      SELECT a.sha256 FROM artifacts a JOIN attempts t ON t.attempt_id = a.attempt_id
      WHERE t.state = 'COMMITTED' AND a.published_path IS NOT NULL
      ORDER BY a.sha256 LIMIT 1
    `).get();
    if (artifact) hashes.push(artifact.sha256);
    expect(hashes.length).toBe(2);
    return opened.ledger.resolveEvidenceHashes(hashes)
      .map((entry) => ({ evidenceHash: entry.evidenceHash, kind: entry.kind, path: entry.path }));
  } finally {
    opened.close();
  }
}

function listing(directory) {
  try {
    return fs.readdirSync(directory).sort();
  } catch {
    return [];
  }
}

function age(target, days) {
  const when = new Date(Date.now() - days * DAY_MS);
  fs.utimesSync(target, when, when);
}

function captureRoot(space) {
  return path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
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

describe("repeated maintenance around a replayed schedule", () => {
  let space;
  let maintenancePasses;

  beforeAll(() => {
    space = workspace("local-op-replay-");
    expect(a5(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    maintenancePasses = [maintain(space)];
    for (const [now] of [[OCCURRENCE_A], [OCCURRENCE_A], [OCCURRENCE_B], [OCCURRENCE_B]]) {
      const run = occurrence(space, now);
      expect(run.status).toBe(0);
      // Maintenance between every step, in its own process, so an interleaved
      // sweep has every chance to consume an occurrence if it can.
      maintenancePasses.push(maintain(space));
      maintenancePasses.push(maintain(space));
    }
  }, 600_000);

  it("still executes twice and charges exactly twice", () => {
    const state = durable(space);
    expect(state.claims).toHaveLength(2);
    expect(state.claims.map((claim) => claim.requestId)).toEqual([
      expect.stringContaining(`~${OCCURRENCE_A}`), expect.stringContaining(`~${OCCURRENCE_B}`),
    ]);
    expect(state.claims.every((claim) => claim.status === "SETTLED")).toBe(true);
    expect(state.budget.spent).toBe(2);
    expect(state.budget.outstanding).toBe(0);
  });

  it("makes zero requests across every maintenance pass", () => {
    expect(maintenancePasses).toHaveLength(9);
    for (const pass of maintenancePasses) {
      expect(pass.status).toBe(0);
      expect(pass.report.requests).toBe(0);
    }
    // And no maintenance pass ever began an attempt.
    expect(durable(space).attempts.RUNNING).toBe(0);
  });

  it("replaying a completed occurrence after maintenance still costs nothing", () => {
    const before = durable(space);
    const replay = occurrence(space, OCCURRENCE_A);
    expect(replay.status).toBe(0);
    expect(replay.result.executorCalls).toBe(0);
    const after = durable(space);
    expect(after.claims).toEqual(before.claims);
    expect(after.budget.spent).toBe(before.budget.spent);
  }, 300_000);
});

describe("maintenance preserves accounting obligations it cannot settle", () => {
  it("keeps a non-empty outstanding hold and the bytes that explain it", () => {
    const space = workspace("local-op-outstanding-");
    expect(a5(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    // A settlement fault: the request starts and the settlement never lands, so
    // the hold stays outstanding and the namespace stays open. This is a real
    // obligation, not an empty report shape.
    occurrence(space, OCCURRENCE_A, { args: ["--crash-after-start"] });
    const before = durable(space);
    expect(before.budget.outstanding).toBeGreaterThan(0);
    const open = before.inflightJournals.filter((journal) => journal.unresolvedReason !== null);
    expect(open.length).toBeGreaterThan(0);

    // Age everything, so only the reference checks can save it.
    for (const name of listing(captureRoot(space))) age(path.join(captureRoot(space), name), EXPIRED);
    const pass = maintain(space);
    expect(pass.status).toBe(0);

    const after = durable(space);
    expect(after.budget.outstanding).toBe(before.budget.outstanding);
    expect(after.claims).toEqual(before.claims);
    // Byte-identical accounting: the journal is the record of what was started.
    expect(after.inflightJournals).toEqual(before.inflightJournals);
    // The raw bodies of an unsettled attempt are held, and the report says why.
    for (const journal of open) {
      expect(pass.report.diagnosticCaptures.removed).not.toContain(journal.attemptId);
    }
    expect(pass.report.issues).toContain("RETENTION_UNRESOLVED_INFLIGHT");
    expect(pass.report.health.unresolvedAccounting.namespaces).toBeGreaterThan(0);
  }, 480_000);

  it("keeps unknown accounting unreadable, and the next cycle still refuses", () => {
    const space = workspace("local-op-unknown-");
    expect(a5(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    expect(occurrence(space, OCCURRENCE_A).result.executorCalls).toBe(1);
    // A torn record the canonical validator cannot read. Nothing may turn that
    // into a number, least of all a cleanup pass.
    expect(a5(space, { args: ["--corrupt-accounting", "--seed-only"] }).status).toBe(0);
    const before = durable(space);
    const torn = before.inflightJournals.filter((journal) => journal.unresolvedReason !== null);
    expect(torn.length).toBeGreaterThan(0);

    for (const name of listing(captureRoot(space))) age(path.join(captureRoot(space), name), EXPIRED);
    const pass = maintain(space);
    expect(pass.status).toBe(0);
    expect(pass.report.requests).toBe(0);

    const after = durable(space);
    expect(after.inflightJournals).toEqual(before.inflightJournals);
    expect(after.budget.spent).toBe(before.budget.spent);
    // Still unknown, and still refused: maintenance did not make the state
    // runnable by removing the evidence that it is not.
    const next = occurrence(space, OCCURRENCE_B);
    expect(next.result.reconciliation).toContain("UNKNOWN_ACCOUNTING");
    expect(next.result.executorCalls).toBe(0);
  }, 600_000);
});

describe("interrupted maintenance and restart converge", () => {
  it("loses no ownership, repair dependency, obligation or occurrence identity", () => {
    const space = workspace("local-op-restart-");
    expect(a5(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    // A registered candidate with real output first, so there is a repair
    // dependency to lose. It has to precede the occurrence: once the record is
    // registered and current, a later cycle is correctly not due and writes no
    // output at all.
    expect(lifecycle(space, { candidate: space.candidate }).status).toBe(0);
    expect(occurrence(space, OCCURRENCE_A).result.executorCalls).toBe(1);
    const before = durable(space);
    const claimsBefore = listing(path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY));
    expect(claimsBefore.length).toBeGreaterThan(0);

    // Exactly what an interruption between "unlink the files" and "remove the
    // directory" leaves behind, in every capture directory at once.
    for (const name of listing(captureRoot(space))) {
      const directory = path.join(captureRoot(space), name);
      for (const file of listing(directory)) fs.rmSync(path.join(directory, file));
      age(directory, EXPIRED);
    }

    const first = maintain(space);
    expect(first.status).toBe(0);
    const second = maintain(space);
    expect(second.status).toBe(0);
    // Converged: the second pass has nothing left to do and says so cleanly.
    expect(second.report.diagnosticCaptures.removed).toEqual([]);
    expect(second.report.diagnosticCaptures.failures).toEqual([]);

    const after = durable(space);
    // Obligations and occurrence identity survive untouched.
    expect(after.claims).toEqual(before.claims);
    expect(after.budget.spent).toBe(before.budget.spent);
    expect(after.budget.outstanding).toBe(before.budget.outstanding);
    expect(after.registeredCandidates).toBe(before.registeredCandidates);
    // Ownership survives: the claims are still there because their output is.
    expect(listing(path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY))).toEqual(claimsBefore);

    // The repair dependency survives: remove the output and it rebuilds, with
    // no request and no new registration.
    fs.rmSync(space.candidate, { recursive: true, force: true });
    const repair = lifecycle(space, { candidate: space.candidate });
    expect(repair.status).toBe(0);
    expect(repair.result.outcome).toBe("REPAIRED_CANDIDATE_OUTPUT");
    expect(repair.result.fixtureCalls).toEqual([]);
    expect(fs.readdirSync(space.candidate).sort()).toEqual(["candidate.json", "status.json"]);

    // And the completed occurrence is still completed.
    const replay = occurrence(space, OCCURRENCE_A);
    expect(replay.result.executorCalls).toBe(0);
    expect(durable(space).claims).toEqual(before.claims);
  }, 600_000);
});

describe("the evidence path does not depend on what maintenance reclaims", () => {
  it("resolves the same evidence, to the same kinds and paths, before and after", () => {
    const space = workspace("local-op-evidence-");
    expect(a5(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    expect(lifecycle(space, { candidate: space.candidate }).status).toBe(0);
    expect(occurrence(space, OCCURRENCE_A).result.executorCalls).toBe(1);

    // The runtime resolves an acknowledgement's evidence to exactly two kinds:
    // a content-addressed capture object under untrusted/, and a published
    // read-only artifact under artifacts/. This is the dependency the
    // incident-pin narrowing actually rests on -- not the inability to clear an
    // incident, which would establish nothing either way.
    const before = evidenceResolution(space);
    expect(before.map((entry) => entry.kind).sort()).toEqual(["CAPTURE_OBJECT", "LEDGER_ARTIFACT"]);
    for (const entry of before) {
      expect(entry.path.startsWith(space.stateRoot)).toBe(true);
      expect(entry.path).not.toContain(DIAGNOSTIC_CAPTURE_DIRECTORY);
      expect(entry.path).not.toContain(OUTPUT_CLAIM_DIRECTORY);
    }

    fs.rmSync(space.candidate, { recursive: true, force: true });
    for (const name of listing(captureRoot(space))) age(path.join(captureRoot(space), name), EXPIRED);
    for (const name of listing(path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY))) {
      age(path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY, name), EXPIRED);
    }
    const pass = maintain(space);
    expect(pass.status).toBe(0);
    expect(pass.report.diagnosticCaptures.removed.length
      + pass.report.outputClaims.removed.length).toBeGreaterThan(0);

    expect(evidenceResolution(space)).toEqual(before);
  }, 480_000);
});

describe("the local health report separates what a reader must not conflate", () => {
  it("distinguishes safe retention, unresolved accounting, unsafe paths, failures and blocked growth", () => {
    const space = workspace("local-op-health-");
    expect(a5(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    expect(lifecycle(space, { candidate: space.candidate }).status).toBe(0);
    expect(occurrence(space, OCCURRENCE_A).result.executorCalls).toBe(1);

    // One of each, in one state: an expired reclaimable capture, an attempt
    // whose accounting never settled, an unsafe path, and a claim held by the
    // output it still names.
    const captures = listing(captureRoot(space));
    expect(captures.length).toBeGreaterThanOrEqual(2);
    for (const name of captures) age(path.join(captureRoot(space), name), EXPIRED);
    // The unsettled attempt must not be the one holding the claim, or its
    // residue would be held by accounting rather than by the output, and the
    // claim's own reason would be the wrong one to look at.
    const claimed = listing(path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY))
      .map((name) => name.replace(/\.json$/, ""));
    expect(claimed.length).toBe(1);
    const unsettled = captures.find((name) => !claimed.includes(name));
    expect(unsettled).toBeTruthy();
    const namespace = path.join(space.stateRoot, "artifacts", "inflight", unsettled);
    fs.mkdirSync(namespace, { recursive: true, mode: 0o700 });
    const limits = `${JSON.stringify({ type: "LIMITS", kind: "DIAGNOSTIC", at: BEFORE_EXPIRY })}\n`;
    const started = JSON.stringify({
      type: "STARTED", id: 1, sourceId: "fx-unsettled",
      url: "https://www.apple.com/newsroom/", active: 1, at: BEFORE_EXPIRY,
    });
    fs.writeFileSync(path.join(namespace, "request-admission.txt"), `${limits}${started}\n`, { mode: 0o600 });
    fs.symlinkSync(space.base, path.join(captureRoot(space), "linked-away"));

    const health = maintain(space).report.health;

    expect(health.type).toBe("catalog-state-maintenance-health");
    // The runtime's own report is carried whole, and its own validator accepts
    // it: the two can never drift apart.
    expect(runtime.validateRetentionHealthReport(health.retention)).toBe(health.retention);
    expect(health.retention.attemptId).toBe(health.maintenanceId);

    expect(health.safeRetention.removed).toBeGreaterThan(0);
    expect(health.unresolvedAccounting.namespaces).toBeGreaterThan(0);
    expect(health.unresolvedAccounting.residueHeld).toBeGreaterThan(0);
    expect(health.unsafePaths.entries).toBeGreaterThan(0);
    expect(health.cleanupFailures).toBe(0);
    expect(health.blockedByReference.total).toBeGreaterThan(0);
    expect(health.sweeps.outputClaims.blockedByReference.byReason.REPAIR_DEPENDENCY)
      .toBeGreaterThan(0);

    expect(health.issueCodes).toContain("RETENTION_UNSAFE_ENTRY");
    expect(health.issueCodes).toContain("RETENTION_UNRESOLVED_INFLIGHT");
    expect(health.clean).toBe(false);
    // Every code this report emits is gradable by the runtime's own severity
    // table, because the report uses the runtime's own vocabulary.
    for (const code of health.issueCodes) {
      expect(["CRITICAL", "HIGH"]).toContain(health.severities[code]);
    }
  }, 480_000);
});
