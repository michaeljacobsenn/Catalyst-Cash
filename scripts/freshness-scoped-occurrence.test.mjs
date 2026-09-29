import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence, runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const roots = [];
const now = "2026-03-08T13:05:00.000Z";
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const selectionHash = "a".repeat(64);
const hashMembers = (members) => crypto.createHash("sha256").update(JSON.stringify([...members].sort())).digest("hex");
function allocation(root) { return { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "scoped-allocation", appSnapshotCommit: "b".repeat(40), manifestDigest: "c".repeat(64), runtimeRootHash: "d".repeat(64), selectionHash, sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64), ledgerPath: path.join(root, "allocation-ledger.jsonl"), ledgerPrefixSha256: "1".repeat(64), ledgerPrefixRecords: 431, ledgerPrefixStarts: 431, globalConsumedStarts: 431, pilotConsumedStarts: 1, groupConsumedStarts: [1, ...Array(9).fill(0)], futurePilotStarts: 50, futureGroupStarts: Array(10).fill(5), choiceARemainingStarts: 88, reserveStarts: 31, globalCeiling: 600 }; }
function authority(root) { const signed = allocation(root); return { id: "scoped-authority", epoch: 1, validFrom: "2026-03-08T12:00:00.000Z", validUntil: "2026-03-08T14:00:00.000Z", selectionHash, cohortHash: hashMembers(cohort), allocation: signed, manifestDigest: signed.manifestDigest, runtimeRootHash: signed.runtimeRootHash, appSnapshotCommit: signed.appSnapshotCommit, sourceGroupsHash: signed.sourceGroupsHash, releaseBindingHash: signed.releaseBindingHash }; }
function root() { const value = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scoped-occurrence-"))); roots.push(value); initializeCalendar(value, { owner: "scoped-owner", now: "2026-03-08T12:00:00.000Z" }); initializeScopedOccurrenceState(value, { owner: "scoped-owner", now }); return value; }
function input(value, overrides = {}) { return { root: value, owner: "scoped-owner", epoch: 1, now, authority: authority(value), assignment: { selectionHash, stageRoot: value, cohort }, ...overrides }; }
function execution(code = 0) { return { code, signal: null, outcomes: cohort.map((recordId, index) => ({ recordId, status: index < 8 ? "eligible" : "debt", reasons: [index < 8 ? "qualified" : "unresolved"], evidenceHash: `${index}`.padStart(64, "a") })) }; }
afterEach(() => { for (const value of roots.splice(0)) fs.rmSync(value, { recursive: true, force: true }); });

describe("durable scoped occurrence wrapper", () => {
  it("claims once, injects a report carrying exactly ten real outcomes, and records actual completion time", async () => {
    const value = root(), execute = vi.fn(async () => execution()), report = vi.fn(async () => undefined);
    const first = await runScopedOccurrence(input(value, { execute, report, completedAt: "2026-03-08T13:06:00.000Z" }));
    const second = await runScopedOccurrence(input(value, { execute, report }));
    expect(first).toMatchObject({ status: "COMPLETED", occurrence: "daily:2026-03-08", dispatched: 1, result: { reported: true } });
    expect(second).toMatchObject({ status: "COMPLETED", dispatched: 0 });
    expect(execute).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ denominator: 339, cohort, outcomes: execution().outcomes }));
    expect(scopedOccurrenceStatus(value).rows[0]).toMatchObject({ dueAt: "2026-03-08T13:00:00.000Z", completedAt: "2026-03-08T13:06:00.000Z", authority: { id: "scoped-authority", epoch: 1, cohortHash: hashMembers(cohort) } });
  });

  it("uses the calendar owner’s latest-due catch-up boundary across DST", async () => {
    const value = root(), execute = vi.fn(async () => execution()), report = vi.fn(async () => undefined);
    await expect(runScopedOccurrence(input(value, { now: "2026-03-08T12:59:59.000Z", execute, report }))).resolves.toMatchObject({ status: "COMPLETED", occurrence: "daily:2026-03-07" });
    expect(execute).toHaveBeenCalledOnce();
    expect(scopedOccurrenceStatus(value).rows).toHaveLength(1);
  });

  it("retains a claimed failure when the protected executor supplies no evidence and does not replay it", async () => {
    const value = root(), execute = vi.fn(async () => ({ code: 0 })), report = vi.fn(async () => undefined);
    const result = await runScopedOccurrence(input(value, { execute, report }));
    expect(result).toMatchObject({ status: "FAILED", result: { code: 78, signal: "SCOPED_EXECUTION_EVIDENCE_REQUIRED", reported: true } });
    expect(scopedOccurrenceStatus(value).rows[0].report.payload).toMatchObject({ liveness: { status: "failed" }, capture: { status: "unavailable" }, compilation: { status: "unavailable" }, delivery: { status: "completed" }, outcomes: expect.arrayContaining([expect.objectContaining({ status: "debt", reasons: ["SCOPED_EXECUTION_EVIDENCE_REQUIRED"] })]) });
    expect(await runScopedOccurrence(input(value, { execute, report }))).toMatchObject({ status: "FAILED", dispatched: 0 });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("persists an exact report before send and reconciles the same payload without recapture", async () => {
    const value = root(), execute = vi.fn(async () => execution()), report = vi.fn(async () => { throw new Error("lost_ack"); });
    await expect(runScopedOccurrence(input(value, { execute, report }))).resolves.toMatchObject({ status: "REPORT_PENDING", result: { code: 0, reported: false } });
    const persisted = scopedOccurrenceStatus(value).rows[0].report;
    const replay = vi.fn(async (payload) => expect(payload).toEqual(persisted.payload));
    await expect(reconcileScopedOccurrence({ root: value, owner: "scoped-owner", epoch: 1, now, occurrence: "daily:2026-03-08", report: replay, status: async () => ({ payload: null, accepted: false }) })).resolves.toMatchObject({ status: "COMPLETED", reconciled: true });
    expect(execute).toHaveBeenCalledOnce();
    expect(replay).toHaveBeenCalledOnce();
  });

  it("projects ten native compiler outcomes into explicit eligible/debt rows", async () => {
    const value = root(), execute = vi.fn(async (_stage, claim) => ({ code: 0,
      reportCapability: { type: "private-scoped-report-projection", publicationAuthorization: false,
        occurrence: { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
          ownerEpoch: claim.ownerEpoch, selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch,
          cohortHash: claim.authority.cohortHash, authorityHash: "9".repeat(64) } },
      nativeOutcomes: cohort.map((recordId, index) => ({ recordId, runtimeBindingPrepared: index < 8, reasonCodes: index < 8 ? [] : ["POLICY_DEBT"] })) })), report = vi.fn(async () => undefined);
    await expect(runScopedOccurrence(input(value, { execute, report }))).resolves.toMatchObject({ status: "COMPLETED", result: { reported: true } });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ outcomes: expect.arrayContaining([expect.objectContaining({ recordId: cohort[0], status: "eligible", reasons: [], evidenceHash: expect.any(String) }), expect.objectContaining({ recordId: cohort[8], status: "debt", reasons: ["POLICY_DEBT"], evidenceHash: expect.any(String) })]) }));
  });

  it("retains a conflicting remote report as unresolved without selector replay", async () => {
    const value = root(), execute = vi.fn(async () => execution()), report = vi.fn(async () => { throw new Error("lost_ack"); });
    await runScopedOccurrence(input(value, { execute, report }));
    await expect(reconcileScopedOccurrence({ root: value, owner: "scoped-owner", epoch: 1, now, occurrence: "daily:2026-03-08", report: vi.fn(), status: async () => ({ payload: { wrong: true }, accepted: true }) })).resolves.toMatchObject({ status: "REPORT_CONFLICT" });
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each([["assignment", { assignment: null }, "SCOPED_ASSIGNMENT_REQUIRED"], ["authority", { authority: null }, "SCOPED_AUTHORITY_REQUIRED"], ["unsigned allocation", { authority: { ...authority("/tmp"), allocation: null } }, "a6_allocation_invalid"]])("refuses missing %s before spawn", async (_label, overrides, reason) => {
    const value = root(), execute = vi.fn(), report = vi.fn();
    await expect(runScopedOccurrence(input(value, { ...overrides, execute, report }))).rejects.toThrow(reason);
    expect(execute).not.toHaveBeenCalled();
    expect(scopedOccurrenceStatus(value).rows).toEqual([]);
  });
});
