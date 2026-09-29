// Real durable occurrence + Worker SQL/transport composition with synthetic compiler
// capabilities. This does NOT qualify A/B signatures, selector, or real child capture.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence, runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const cleanups = [], now = "2026-03-08T14:05:00.000Z";
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds], selectionHash = "a".repeat(64);
const cohortHash = crypto.createHash("sha256").update(JSON.stringify(cohort)).digest("hex");
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scoped-worker-claim-")));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  initializeCalendar(root, { owner: "fixture-owner", now });
  initializeScopedOccurrenceState(root, { owner: "fixture-owner", now });
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "fixture-allocation",
    appSnapshotCommit: "b".repeat(40), manifestDigest: "c".repeat(64), runtimeRootHash: "d".repeat(64),
    selectionHash, sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64),
    ledgerPath: path.join(root, "allocation-ledger.jsonl"), ledgerPrefixSha256: "1".repeat(64),
    ledgerPrefixRecords: 431, ledgerPrefixStarts: 431, globalConsumedStarts: 431,
    pilotConsumedStarts: 1, groupConsumedStarts: [1, ...Array(9).fill(0)], futurePilotStarts: 50,
    futureGroupStarts: Array(10).fill(5), choiceARemainingStarts: 88, reserveStarts: 31, globalCeiling: 600 };
  const authority = { ...allocation, id: "fixture-authority", epoch: 1, cohortHash,
    validFrom: "2026-03-08T00:00:00.000Z", validUntil: "2026-03-09T00:00:00.000Z", allocation };
  const input = { root, owner: "fixture-owner", epoch: 1, now, authority,
    assignment: { selectionHash, stageRoot: root, cohort } };
  const worker = createScopedWorkerPipeline({ context: { occurrence: "daily:2026-03-08", owner: input.owner, selectionHash, cohortHash },
    authority: { authorityId: authority.id, authorityEpoch: authority.epoch }, pilot: { selectedRecords: cohort.map(recordId => ({ recordId })) } });
  cleanups.push(() => worker.close());
  return { input, worker };
}
function compiled(claim) {
  return { code: 0, accounting: { eligibleRecordCount: 8 },
    nativeOutcomes: cohort.map((recordId, n) => ({ recordId, runtimeBindingPrepared: n < 8, reasonCodes: n < 8 ? [] : ["POLICY_DEBT"] })),
    reportCapability: { type: "private-scoped-report-projection", publicationAuthorization: false,
      occurrence: { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner, ownerEpoch: claim.ownerEpoch,
        selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch, cohortHash: claim.authority.cohortHash, authorityHash: "9".repeat(64) } } };
}
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

describe("original claim reporting into the real Worker (synthetic compiler)", () => {
  it("persists one C, reports 8 eligible/2 debt over 339, delivers once, and suppresses replay", async () => {
    const { input, worker } = fixture();
    await worker.monitor();
    let claim, result;
    const execute = vi.fn(async (_stage, original) => {
      claim = original;
      expect(scopedOccurrenceStatus(input.root).rows[0]).toMatchObject({ status: "CLAIMED", claimToken: claim.claimToken });
      result = compiled(claim);
      return result;
    });
    expect(await runScopedOccurrence({ ...input, execute, report: worker.reportScoped })).toMatchObject({ status: "COMPLETED" });
    await worker.verify({ claim, compiled: result });
    const before = worker.snapshot();
    const conflict = structuredClone(worker.submissions[0]);
    conflict.outcomes[0].status = "debt";
    conflict.outcomes[0].reasons = ["CONFLICTING_EVIDENCE"];
    expect((await worker.dispatch(conflict)).status).toBe(409);
    expect(worker.snapshot()).toEqual(before);
    expect(await runScopedOccurrence({ ...input, execute, report: worker.reportScoped })).toMatchObject({ dispatched: 0 });
    expect(scopedOccurrenceStatus(input.root).rows).toHaveLength(1);
    expect(execute).toHaveBeenCalledOnce();
    expect(worker.submissions).toHaveLength(1);
    expect(worker.requests).toHaveLength(1);
  });

  it("projects old-claim substitution as ten debt outcomes, never a successful report", async () => {
    const { input, worker } = fixture();
    const execute = vi.fn(async (_stage, claim) => compiled({ ...claim, claimToken: "previous-claim" }));
    expect(await runScopedOccurrence({ ...input, execute, report: worker.reportScoped })).toMatchObject({ status: "FAILED", result: { reported: true } });
    const stored = await worker.status(), payload = JSON.parse(stored.report.payload_json);
    expect(stored.report.status).toBe("INCOMPLETE");
    expect(payload.outcomes).toHaveLength(10);
    expect(payload.outcomes.every(row => row.status === "debt" && row.reasons.includes("SCOPED_REPORT_CLAIM_MISMATCH"))).toBe(true);
    expect(worker.requests).toHaveLength(0);
    expect(scopedOccurrenceStatus(input.root).rows).toHaveLength(1);
  });

  it.each([false, true])("reconciles lost report acknowledgement without re-execution (execution failed=%s)", async failed => {
    const { input, worker } = fixture();
    const execute = vi.fn(async (_stage, claim) => { if (failed) throw new Error("FIXTURE_EXECUTION_FAILED"); return compiled(claim); });
    const report = vi.fn(async payload => { await worker.reportScoped(payload); throw new Error("FIXTURE_LOST_ACK"); });
    expect(await runScopedOccurrence({ ...input, execute, report })).toMatchObject({ status: "REPORT_PENDING" });
    const resend = vi.fn(worker.reportScoped);
    expect(await reconcileScopedOccurrence({ ...input, occurrence: "daily:2026-03-08", report: resend, status: worker.status }))
      .toMatchObject({ status: failed ? "FAILED" : "COMPLETED", reconciled: true, dispatched: 0 });
    expect(resend).not.toHaveBeenCalled();
    expect(await runScopedOccurrence({ ...input, execute, report })).toMatchObject({ dispatched: 0 });
    expect(execute).toHaveBeenCalledOnce();
    expect(worker.submissions).toHaveLength(1);
    expect(scopedOccurrenceStatus(input.root).rows).toHaveLength(1);
  });
});
