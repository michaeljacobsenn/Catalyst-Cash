import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, expect, it, vi } from "vitest";
import {
  inflightJournals, loadDurableRuntime, openDurableState, syncSyntheticDurableManifest,
} from "./apple-card-durable-lifecycle.mjs";
import { resolveQualifiedRuntimeRoot } from "./apple-card-connected-capture.mjs";
import { runStateMaintenance } from "./freshness-state-maintenance.mjs";
import { runQueuedFreshnessCycle } from "./freshness-a5-integration.mjs";
import { qualifiedRequestExposure } from "./freshness-exposure.mjs";
import { reservationFacts } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";

// Adapted from the retained independent e5b84f61 closure probe. All state is
// disposable; the qualified runtime is read only and no executor may run.
const NOW = Date.parse("2026-09-10T12:00:00.000Z");
const OLD = new Date(NOW - 500 * 86_400_000);
let runtime;
let createRequestAdmissionControl;
beforeAll(async () => {
  runtime = await loadDurableRuntime();
  ({ createRequestAdmissionControl } = await import(
    path.join(resolveQualifiedRuntimeRoot(), "lib/request-admission.mjs")));
}, 180_000);

function snapshot(root) {
  const entries = {};
  function walk(directory) {
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      const key = path.relative(root, file);
      if (fs.lstatSync(file).isDirectory()) {
        entries[key] = "directory";
        walk(file);
      } else entries[key] = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    }
  }
  walk(root);
  return entries;
}

function age(...files) {
  for (const file of files) fs.utimesSync(file, OLD, OLD);
}

async function fixture() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maintenance-correction-")));
  const events = [];
  const traced = { ...runtime };
  for (const name of ["reconcileStartupAttempts", "pruneUntrustedCaptures", "pruneOperationalArtifacts"]) {
    traced[name] = (...args) => {
      events.push({ name, pins: [...(args[2]?.pins?.attemptIds ?? [])] });
      return runtime[name](...args);
    };
  }
  const stateRoot = path.join(base, "state");
  let state = openDurableState({ runtime: traced, stateRoot });
  await syncSyntheticDurableManifest({ runtime, state });
  const { attemptId } = state.ledger.beginAttempt({
    runKind: "DIAGNOSTIC", epoch: "2026-09-10", sourceIds: [],
  });
  const capture = path.join(stateRoot, "diagnostic-http", attemptId);
  fs.mkdirSync(capture, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(capture, "1.bin"), "disposable capture material", { mode: 0o600 });
  age(capture);
  return {
    base, events, traced, attemptId, capture,
    get state() { return state; },
    reopen() {
      state.close();
      state = openDurableState({ runtime: traced, stateRoot });
    },
    close() {
      state.close();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

it("preserves journal-less accounting through three reopen rounds and aggregate refusal, then permits resolved cleanup", async () => {
  const f = await fixture();
  try {
    const namespace = f.state.publisher.begin(f.attemptId);
    const journal = path.join(namespace, runtime.REQUEST_JOURNAL_NAME);
    age(namespace);
    const material = snapshot(f.capture);
    expect(fs.existsSync(journal)).toBe(false);
    const directory = path.join(f.base, "freshness");
    const executor = vi.fn(async () => { throw new Error("executor must not run"); });
    for (let pass = 0; pass < 3; pass += 1) {
      f.reopen();
      expect(inflightJournals(f.state)).toMatchObject([
        { attemptId: f.attemptId, present: false, unresolvedReason: "journalUnreadable" },
      ]);
      f.events.length = 0;
      const report = runStateMaintenance(f.state, { now: NOW });
      // Check disk before the pin trace: reverting the fix must reproduce loss
      // of the actual durable namespace, not just a different helper argument.
      expect(fs.existsSync(namespace)).toBe(true);
      expect(fs.existsSync(journal)).toBe(false);
      expect(snapshot(f.capture)).toEqual(material);
      expect(f.events.map((event) => event.name)).toEqual([
        "reconcileStartupAttempts", "pruneUntrustedCaptures", "pruneOperationalArtifacts",
      ]);
      expect(f.events[1].pins).toContain(f.attemptId);
      expect(f.events[2].pins).toContain(f.attemptId);
      expect(f.state.ledger.retentionPins().attemptIds).not.toContain(f.attemptId);
      expect(f.state.ledger.getAttempt(f.attemptId).state).toBe("FAILED");
      expect(report.diagnosticCaptures.retained).toContainEqual({
        name: f.attemptId, reason: "UNRESOLVED_ACCOUNTING",
      });
      expect(report.issues).toContain("RETENTION_UNRESOLVED_INFLIGHT");
      expect(report.health.clean).toBe(false);
      expect(report.requests).toBe(0);
      const result = await runQueuedFreshnessCycle({
        runtime: f.traced, state: f.state, freshnessDirectory: directory,
        limit: { daily: 10, monthly: 100 }, now: NOW, maintain: true, maintenanceNow: NOW,
        recurringPolicies: [{
          sourceId: "synthetic-apple-card-rewards-fixture", surfaceId: "REWARDS_CATALOG_SYNTHETIC",
          cadenceDays: 1, anchorAt: "2026-07-10T12:00:00.000Z", category: "RECURRING_FRESHNESS",
        }],
        executeRecordCycle: executor,
      });
      expect(result.queue.candidates.length).toBeGreaterThan(0);
      expect(result.reconciliation).toContain("UNKNOWN_ACCOUNTING");
      expect(result.executorCalls).toBe(0);
      expect(executor).not.toHaveBeenCalled();
      expect(reservationFacts({ directory })).toEqual([]);
      expect(readExecutionJournal(directory).attempts).toEqual([]);
      expect(f.state.ledger.db.prepare("SELECT COUNT(*) AS n FROM attempts").get().n).toBe(1);
      expect(f.state.ledger.db.prepare("SELECT COUNT(*) AS n FROM candidate_capture_receipts").get().n).toBe(0);
      expect(qualifiedRequestExposure({ runtime, state: f.state })).toMatchObject({
        known: false, reason: "MISSING_JOURNAL", attemptId: f.attemptId,
      });
      expect(inflightJournals(f.state)[0].unresolvedReason).toBe("journalUnreadable");
      expect(result.maintenance.health.clean).toBe(false);
      expect(result.maintenance.requests).toBe(0);
      expect(snapshot(f.capture)).toEqual(material);
    }
    f.reopen();
    // Controlled zero-start accounting from the runtime API, not hand-written
    // events or removal of pins. This is not operational reconciliation authority.
    createRequestAdmissionControl(namespace, { kind: "DIAGNOSTIC" });
    expect(runtime.readAdmissionJournal(journal).reasonCode).toBe(null);
    age(namespace, f.capture);
    f.events.length = 0;
    const resolved = runStateMaintenance(f.state, { now: NOW });
    expect(f.events[2].pins).not.toContain(f.attemptId);
    expect(resolved.operational.removedInflight).toBe(1);
    expect(resolved.diagnosticCaptures.removed).toEqual([f.attemptId]);
    expect(fs.existsSync(namespace)).toBe(false);
    expect(fs.existsSync(f.capture)).toBe(false);
    f.reopen();
    const replay = runStateMaintenance(f.state, { now: NOW });
    expect(replay.operational.removedInflight).toBe(0);
    expect(replay.diagnosticCaptures.removed).toEqual([]);
    expect(replay.health.clean).toBe(true);
    expect(qualifiedRequestExposure({ runtime, state: f.state }).known).toBe(true);
  } finally { f.close(); }
}, 180_000);

it("refuses explicit null identity before mutation and permits the omitted generated default", async () => {
  const f = await fixture();
  try {
    const before = snapshot(f.state.stateRoot);
    f.events.length = 0;
    let failure;
    try { runStateMaintenance(f.state, { now: NOW, maintenanceId: null }); }
    catch (error) { failure = error; }
    // Soft assertions preserve all original failure observations in the red log.
    expect.soft(failure?.code).toBe("MAINTENANCE_ID_INVALID");
    expect.soft(f.events).toEqual([]);
    expect.soft(snapshot(f.state.stateRoot)).toEqual(before);
    expect.soft(f.state.ledger.getAttempt(f.attemptId).state).toBe("RUNNING");
    const report = runStateMaintenance(f.state, { now: NOW });
    expect(report.maintenanceId).toMatch(/^maintenance-[0-9a-f-]{36}$/);
    expect(f.state.ledger.getAttempt(f.attemptId).state).toBe("FAILED");
    expect(report.diagnosticCaptures.removed).toEqual([f.attemptId]);
    expect(fs.existsSync(f.capture)).toBe(false);
    expect(report.requests).toBe(0);
  } finally { f.close(); }
}, 180_000);
