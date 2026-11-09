import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence, recoverInterruptedScopedOccurrence, runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { CURRENT_REWARDS_RECORD_INVENTORY } from "../shared/rewardsRecordInventoryContracts.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const roots = [], now = "2026-09-20T13:05:00.000Z", owner = "recovery-owner";
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
function fixture(current = false) {
  const cohort = [...A6_PILOT_SCOPES[current ? "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" : "EXACT_TEN_RECORD_CAPTURE"].recordIds];
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scoped-recovery-"))); roots.push(root);
  initializeCalendar(root, { owner, now: "2026-09-20T12:00:00.000Z" }); initializeScopedOccurrenceState(root, { owner, now });
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "allocation", appSnapshotCommit: "a".repeat(40), manifestDigest: "b".repeat(64), runtimeRootHash: "c".repeat(64), selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64), ledgerPath: path.join(root, "ledger.jsonl"), ledgerPrefixSha256: "1".repeat(64), ledgerPrefixRecords: 431, ledgerPrefixStarts: 431, globalConsumedStarts: 431, pilotConsumedStarts: 1, groupConsumedStarts: [1, ...Array(9).fill(0)], futurePilotStarts: 50, futureGroupStarts: Array(10).fill(5), choiceARemainingStarts: 88, reserveStarts: 31, globalCeiling: 600 };
  const input = { root, owner, epoch: 1, now, assignment: { selectionHash: allocation.selectionHash, stageRoot: root, cohort }, authority: { ...allocation, allocation, id: "authority", epoch: 1, validFrom: "2026-09-20T12:00:00.000Z", validUntil: "2026-09-20T14:00:00.000Z", cohortHash: crypto.createHash("sha256").update(JSON.stringify([...cohort].sort())).digest("hex") } };
  if (current) {
    input.authority.allocation.groupConsumedStarts = [1, 0];
    input.authority.allocation.futureGroupStarts = [25, 25];
    input.admissionAuthorityHash = "2".repeat(64);
    input.authorityEvidence = { admissionCanonicalHash: input.admissionAuthorityHash,
      executionCanonicalHash: input.admissionAuthorityHash, executionBytesHash: "3".repeat(64) };
    input.assignment.inventoryBinding = { recordInventory: { ...CURRENT_REWARDS_RECORD_INVENTORY },
      manifestDigest: input.authority.manifestDigest, appSnapshotCommit: input.authority.appSnapshotCommit,
      selectionHash: input.assignment.selectionHash, authorityId: input.authority.id, authorityEpoch: input.authority.epoch,
      authorityHash: input.admissionAuthorityHash, cohortHash: input.authority.cohortHash };
  }
  return input;
}
function execution(code) { return { code, outcomes: cohort.map(recordId => ({ recordId, status: "debt", reasons: ["FIXTURE_DEBT"], evidenceHash: "e".repeat(64) })) }; }
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
it.each([0, 78])("recovers a real process exit after durable report persistence without executing again (code %i)", async code => {
  const input = fixture();
  const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(input)}, execute: async () => (${JSON.stringify(execution(code))}), report: async () => process.exit(73) });`], { encoding: "utf8", timeout: 10000 });
  expect(child.status, child.stderr).toBe(73);
  const row = scopedOccurrenceStatus(input.root).rows[0];
  expect(row.status).toBe("CLAIMED"); expect(row.result.code).toBe(code);
  const execute = vi.fn(), report = vi.fn();
  await expect(runScopedOccurrence({ ...input, execute, report })).resolves.toMatchObject({ status: "RECONCILIATION_REQUIRED", dispatched: 0 });
  await expect(reconcileScopedOccurrence({ ...input, occurrence: row.id, report, status: async () => ({ report: { status: code === 0 ? "COMPLETED" : "INCOMPLETE", payload_json: JSON.stringify(row.report.payload) } }) })).resolves.toMatchObject({ status: code === 0 ? "COMPLETED" : "FAILED", reconciled: true, dispatched: 0 });
  expect(execute).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled();
  expect(scopedOccurrenceStatus(input.root).rows[0].result.reported).toBe(true);
});
it.each(["throws", "empty-ack", "missing-payload"])("does not replay or mark accepted when remote status is %s", async kind => {
  const input = fixture(), report = vi.fn();
  await runScopedOccurrence({ ...input, execute: async () => execution(78), report: async () => { throw new Error("lost"); } });
  const status = async () => { if (kind === "throws") throw new Error("offline"); return kind === "empty-ack" ? { accepted: true } : { report: { status: "COMPLETED" } }; };
  await expect(reconcileScopedOccurrence({ ...input, occurrence: "daily:2026-09-20", report, status })).resolves.toMatchObject({ status: "REPORT_PENDING", reconciled: false });
  expect(report).not.toHaveBeenCalled();
});
it("replays exact refused payload after authoritative absence but never promotes execution success", async () => {
  const input = fixture(), execute = vi.fn(async (_root, claim) => { expect(claim).toMatchObject({ owner, ownerEpoch: 1, occurrence: "daily:2026-09-20", claimToken: expect.any(String), selectionHash: input.assignment.selectionHash }); return execution(78); });
  await runScopedOccurrence({ ...input, execute, report: async () => { throw new Error("lost"); } });
  const row = scopedOccurrenceStatus(input.root).rows[0], report = vi.fn(async payload => expect(payload).toEqual(row.report.payload));
  await expect(reconcileScopedOccurrence({ ...input, occurrence: row.id, report, status: async () => ({ report: null }) })).resolves.toMatchObject({ status: "FAILED", reconciled: true });
  expect(execute).toHaveBeenCalledOnce(); expect(report).toHaveBeenCalledOnce();
});

// A process that dies while the child is executing leaves a CLAIMED row with no report: the
// one shape neither the run (RECONCILIATION_REQUIRED) nor reconciliation (no digest) can move.
function interruptedFixture(exitCode = 74) {
  const input = fixture();
  const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(input)}, execute: async () => process.exit(${exitCode}), report: async () => { throw new Error("unreachable"); } });`], { encoding: "utf8" });
  expect(child.status, child.stderr).toBe(exitCode);
  const row = scopedOccurrenceStatus(input.root).rows[0];
  expect(row).toMatchObject({ status: "CLAIMED", claimPid: child.pid });
  expect(row.report).toBeUndefined();
  return { input, row };
}
it("closes an interrupted claim as FAILED with a refusal report, and never executes that day again", async () => {
  const { input, row } = interruptedFixture();
  const execute = vi.fn(), report = vi.fn(async (payload) => {
    expect(payload).toMatchObject({ occurrence: row.id, owner, selectionHash: input.assignment.selectionHash, status: "SCOPED", liveness: { status: "failed" }, capture: { status: "unavailable" }, compilation: { status: "unavailable" } });
    expect(payload.outcomes).toHaveLength(10);
    expect(new Set(payload.outcomes.map((item) => item.reasons.join()))).toEqual(new Set(["SCOPED_EXECUTION_INTERRUPTED"]));
    expect(payload.assignmentIdentity).toBe(row.assignmentIdentity);
  });
  await expect(runScopedOccurrence({ ...input, execute, report })).resolves.toMatchObject({ status: "RECONCILIATION_REQUIRED", occurrence: row.id, dispatched: 0 });
  await expect(recoverInterruptedScopedOccurrence({ ...input, occurrence: row.id, report })).resolves.toMatchObject({ status: "FAILED", interrupted: true, live: false, result: { code: 78, signal: "SCOPED_EXECUTION_INTERRUPTED", reported: true, interrupted: true } });
  expect(report).toHaveBeenCalledOnce();
  const closed = scopedOccurrenceStatus(input.root).rows[0];
  expect(closed).toMatchObject({ status: "FAILED", attempt: 1 });
  expect(closed.claimToken).toBeUndefined();
  // The day is settled: a later invocation replays the row and spawns nothing.
  await expect(runScopedOccurrence({ ...input, execute, report })).resolves.toMatchObject({ status: "FAILED", occurrence: row.id, dispatched: 0 });
  expect(execute).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledOnce();
  await expect(recoverInterruptedScopedOccurrence({ ...input, occurrence: row.id, report })).rejects.toThrow("SCOPED_INTERRUPTED_RECOVERY_REQUIRED");
});
it("refuses to touch a claim whose process is still alive", async () => {
  const { input, row } = interruptedFixture();
  const report = vi.fn();
  await expect(recoverInterruptedScopedOccurrence({ ...input, occurrence: row.id, report, isAlive: () => true })).resolves.toEqual({ status: "CLAIMED", occurrence: row.id, live: true, dispatched: 0 });
  expect(report).not.toHaveBeenCalled();
  expect(scopedOccurrenceStatus(input.root).rows[0]).toMatchObject({ status: "CLAIMED", claimToken: row.claimToken });
  // The current process is alive by definition: a row it claimed is not interrupted.
  const state = JSON.parse(fs.readFileSync(path.join(input.root, "scoped-occurrences.json"), "utf8"));
  state.rows[0].claimPid = process.pid; fs.writeFileSync(path.join(input.root, "scoped-occurrences.json"), JSON.stringify(state));
  await expect(recoverInterruptedScopedOccurrence({ ...input, occurrence: row.id, report })).resolves.toMatchObject({ status: "CLAIMED", live: true });
  // A pid this user may not signal (launchd, pid 1) answers EPERM: it exists, so it is treated as
  // alive — the safe direction — and the claim is left alone.
  state.rows[0].claimPid = 1; fs.writeFileSync(path.join(input.root, "scoped-occurrences.json"), JSON.stringify(state));
  await expect(recoverInterruptedScopedOccurrence({ ...input, occurrence: row.id, report })).resolves.toMatchObject({ status: "CLAIMED", live: true });
  expect(report).not.toHaveBeenCalled();
});
it("leaves an interrupted day REPORT_PENDING when the refusal report is not accepted, then reconciles it once", async () => {
  const { input, row } = interruptedFixture();
  await expect(recoverInterruptedScopedOccurrence({ ...input, occurrence: row.id, report: async () => { throw new Error("SCOPED_REPORT_UNAVAILABLE"); } })).resolves.toMatchObject({ status: "REPORT_PENDING", interrupted: true, result: { reported: false, interrupted: true } });
  const pending = scopedOccurrenceStatus(input.root).rows[0];
  expect(pending.report.accepted).toBe(false);
  const report = vi.fn(async (payload) => expect(payload).toEqual(pending.report.payload));
  await expect(reconcileScopedOccurrence({ ...input, occurrence: row.id, report, status: async () => ({ report: null }) })).resolves.toMatchObject({ status: "FAILED", reconciled: true });
  expect(report).toHaveBeenCalledOnce();
  expect(scopedOccurrenceStatus(input.root).rows[0].result).toMatchObject({ code: 78, reported: true, interrupted: true });
});
it("admits a genesis allocation with zero consumed pilot starts, and still refuses one with nothing left to grant", async () => {
  const input = fixture();
  const genesis = { ...input.authority.allocation, pilotConsumedStarts: 0, groupConsumedStarts: Array(10).fill(0) };
  const authority = { ...input.authority, allocation: genesis };
  const report = vi.fn(async () => {});
  await expect(runScopedOccurrence({ ...input, authority, execute: async () => execution(0), report })).resolves.toMatchObject({ status: "COMPLETED", dispatched: 1 });
  expect(report).toHaveBeenCalledOnce();
  const exhausted = { ...input.authority, allocation: { ...genesis, futurePilotStarts: 0, futureGroupStarts: Array(10).fill(0), choiceARemainingStarts: genesis.choiceARemainingStarts + genesis.futurePilotStarts } };
  const other = fixture();
  await expect(runScopedOccurrence({ ...other, authority: exhausted, execute: async () => execution(0), report })).rejects.toThrow("SCOPED_BUDGET_ADMISSION_REQUIRED");
  expect(scopedOccurrenceStatus(other.root).rows).toHaveLength(0);
});

it("lets a refusal narrow the failed lane, but never present a thrown run as fully completed", async () => {
  const narrowed = fixture(), report = vi.fn(async () => {});
  const failure = new Error("SCOPED_COMPILATION_FAILED"); failure.lanes = { liveness: "completed", capture: "completed", compilation: "failed", delivery: "completed" };
  await runScopedOccurrence({ ...narrowed, execute: async () => { throw failure; }, report });
  expect(report.mock.calls[0][0]).toMatchObject({ liveness: { status: "completed" }, capture: { status: "completed" }, compilation: { status: "failed" }, delivery: { status: "completed" } });
  expect(scopedOccurrenceStatus(narrowed.root).rows[0]).toMatchObject({ status: "FAILED", result: { code: 78, signal: "SCOPED_COMPILATION_FAILED" } });
  const forged = fixture(), forgedReport = vi.fn(async () => {});
  const lie = new Error("SCOPED_EXECUTOR_ERROR"); lie.lanes = { liveness: "completed", capture: "completed", compilation: "completed", delivery: "completed" };
  await runScopedOccurrence({ ...forged, execute: async () => { throw lie; }, report: forgedReport });
  expect(forgedReport.mock.calls[0][0]).toMatchObject({ liveness: { status: "failed" }, capture: { status: "unavailable" }, compilation: { status: "unavailable" } });
  const partial = fixture(), partialReport = vi.fn(async () => {});
  const malformed = new Error("SCOPED_EXECUTOR_ERROR"); malformed.lanes = { liveness: "completed" };
  await runScopedOccurrence({ ...partial, execute: async () => { throw malformed; }, report: partialReport });
  expect(partialReport.mock.calls[0][0]).toMatchObject({ liveness: { status: "failed" }, compilation: { status: "unavailable" } });
});

it("persists current341 at claim-time through real interruption, REPORT_PENDING and reconciliation", async () => {
  const input = fixture(true), binding = structuredClone(input.assignment.inventoryBinding);
  const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(input)},
      execute: async () => process.exit(74), report: async () => { throw new Error("unreachable"); } });`],
    { encoding: "utf8", timeout: 10000 });
  expect(child.status, child.stderr).toBe(74);
  const claimed = scopedOccurrenceStatus(input.root).rows[0];
  expect(claimed.inventoryBinding).toEqual(binding);
  expect(claimed.report).toBeUndefined();
  await expect(recoverInterruptedScopedOccurrence({ ...input, occurrence: claimed.id,
    report: async () => { throw new Error("ack_lost"); } })).resolves.toMatchObject({ status: "REPORT_PENDING" });
  const pending = scopedOccurrenceStatus(input.root).rows[0];
  expect(pending.report.payload).toMatchObject({ denominator: 341, inventoryBinding: binding,
    authorityEvidence: { attemptId: null, admissionCanonicalHash: binding.authorityHash } });
  const report = vi.fn(async payload => expect(payload).toEqual(pending.report.payload));
  await expect(reconcileScopedOccurrence({ ...input, occurrence: claimed.id, report,
    status: async () => ({ report: null }) })).resolves.toMatchObject({ status: "FAILED", reconciled: true });
  expect(report).toHaveBeenCalledOnce();
  expect(scopedOccurrenceStatus(input.root).rows[0].inventoryBinding).toEqual(binding);
  const execute = vi.fn();
  await expect(runScopedOccurrence({ ...input, execute, report })).resolves.toMatchObject({ status: "FAILED", dispatched: 0 });
  expect(execute).not.toHaveBeenCalled();
});
it.each(["manifestDigest", "appSnapshotCommit", "authorityHash", "recordInventory"])(
  "refuses mutated current341 assignment before durable claim: %s", async field => {
    const input = fixture(true), execute = vi.fn(), report = vi.fn();
    if (field === "recordInventory") input.assignment.inventoryBinding.recordInventory.recordDenominator = 339;
    else input.assignment.inventoryBinding[field] = field === "appSnapshotCommit" ? "0".repeat(40) : "0".repeat(64);
    await expect(runScopedOccurrence({ ...input, execute, report })).rejects.toThrow("SCOPED_INVENTORY_BINDING_REQUIRED");
    expect(execute).not.toHaveBeenCalled();
    expect(scopedOccurrenceStatus(input.root).rows).toEqual([]);
  });

it("reports the validated claim-time341binding despite mutation of the caller assignment", async () => {
  const input = fixture(true), original = structuredClone(input.assignment.inventoryBinding);
  const report = vi.fn(async () => {});
  await expect(runScopedOccurrence({ ...input, report, execute: async () => {
    input.assignment.inventoryBinding.manifestDigest = "0".repeat(64);
    throw new Error("SCOPED_EXECUTION_INTERRUPTED");
  } })).resolves.toMatchObject({ status: "FAILED" });
  expect(report.mock.calls[0][0].inventoryBinding).toEqual(original);
  expect(scopedOccurrenceStatus(input.root).rows[0].inventoryBinding).toEqual(original);
});
