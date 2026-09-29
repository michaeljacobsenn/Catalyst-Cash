// Synthetic compiler capabilities exercise the durable composition boundary, not signature authenticity.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const roots = [];
const now = "2026-03-08T13:05:00.000Z";
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const selectionHash = "a".repeat(64);
const cohortHash = crypto.createHash("sha256").update(JSON.stringify(cohort)).digest("hex");
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scoped-claim-binding-")));
  roots.push(root);
  initializeCalendar(root, { owner: "scoped-owner", now: "2026-03-08T12:00:00.000Z" });
  initializeScopedOccurrenceState(root, { owner: "scoped-owner", now });
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "scoped-allocation",
    appSnapshotCommit: "b".repeat(40), manifestDigest: "c".repeat(64), runtimeRootHash: "d".repeat(64),
    selectionHash, sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64),
    ledgerPath: path.join(root, "allocation-ledger.jsonl"), ledgerPrefixSha256: "1".repeat(64),
    ledgerPrefixRecords: 431, ledgerPrefixStarts: 431, globalConsumedStarts: 431,
    pilotConsumedStarts: 1, groupConsumedStarts: [1, ...Array(9).fill(0)], futurePilotStarts: 50,
    futureGroupStarts: Array(10).fill(5), choiceARemainingStarts: 88, reserveStarts: 31, globalCeiling: 600 };
  const authority = { ...allocation, id: "scoped-authority", epoch: 1, cohortHash,
    validFrom: "2026-03-08T12:00:00.000Z", validUntil: "2026-03-08T14:00:00.000Z", allocation };
  return { root, owner: "scoped-owner", epoch: 1, now, authority,
    assignment: { selectionHash, stageRoot: root, cohort } };
}
function compiled(claim) {
  return { code: 0, nativeOutcomes: cohort.map((recordId, index) => ({ recordId,
    runtimeBindingPrepared: index < 8, reasonCodes: index < 8 ? [] : ["POLICY_DEBT"] })),
  reportCapability: { type: "private-scoped-report-projection", publicationAuthorization: false,
    occurrence: { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
      ownerEpoch: claim.ownerEpoch, selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch,
      authorityHash: "9".repeat(64), cohortHash: claim.authority.cohortHash } } };
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("compiler capability belongs to the persisted occurrence claim", () => {
  it("persists C before execution, projects mixed outcomes, and never re-executes a completed occurrence", async () => {
    const input = fixture(), report = vi.fn(async () => undefined);
    const execute = vi.fn(async (_stage, claim) => {
      expect(scopedOccurrenceStatus(input.root).rows[0]).toMatchObject({ status: "CLAIMED", claimToken: claim.claimToken });
      return compiled(claim);
    });
    expect(await runScopedOccurrence({ ...input, execute, report })).toMatchObject({ status: "COMPLETED" });
    expect(report.mock.calls[0][0].outcomes.filter(row => row.status === "eligible")).toHaveLength(8);
    expect(report.mock.calls[0][0].outcomes.filter(row => row.status === "debt")).toHaveLength(2);
    expect(report.mock.calls[0][0].denominator).toBe(339);
    expect(await runScopedOccurrence({ ...input, execute, report })).toMatchObject({ dispatched: 0 });
    expect(execute).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
  });

  it.each(["claimToken", "occurrence", "owner", "ownerEpoch", "selectionHash", "authorityEpoch", "cohortHash", "missing"])("refuses an otherwise-valid compiler result with substituted %s", async field => {
    const input = fixture(), report = vi.fn(async () => undefined);
    const execute = vi.fn(async (_stage, claim) => {
      const result = compiled(claim);
      if (field === "missing") delete result.reportCapability;
      else result.reportCapability.occurrence[field] = typeof result.reportCapability.occurrence[field] === "number"
        ? result.reportCapability.occurrence[field] + 1 : `${result.reportCapability.occurrence[field]}-other`;
      return result;
    });
    expect(await runScopedOccurrence({ ...input, execute, report })).toMatchObject({ status: "FAILED", result: { code: 78, reported: true } });
    const payload = report.mock.calls[0][0];
    expect(payload.outcomes).toHaveLength(10);
    expect(payload.outcomes.every(row => row.status === "debt" && row.reasons.includes("SCOPED_REPORT_CLAIM_MISMATCH"))).toBe(true);
    expect(payload.capture.status).toBe("unavailable");
    await runScopedOccurrence({ ...input, execute, report });
    expect(execute).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
  });

  it("refuses an old compiler capability under a new durable claim without recapture", async () => {
    let old;
    const capture = vi.fn(async (_stage, claim) => { old = compiled(claim); return old; });
    expect(await runScopedOccurrence({ ...fixture(), execute: capture, report: async () => undefined })).toMatchObject({ status: "COMPLETED" });
    const input = fixture(), report = vi.fn(async () => undefined);
    const replay = vi.fn(async (_stage, claim) => {
      expect(claim.claimToken).not.toBe(old.reportCapability.occurrence.claimToken);
      return old;
    });
    expect(await runScopedOccurrence({ ...input, execute: replay, report })).toMatchObject({ status: "FAILED" });
    expect(report.mock.calls[0][0].outcomes.every(row => row.status === "debt")).toBe(true);
    expect(capture).toHaveBeenCalledOnce();
    expect(replay).toHaveBeenCalledOnce();
  });
});
