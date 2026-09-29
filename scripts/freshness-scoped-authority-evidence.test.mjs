// Synthetic A/B identities and compiler results; real durable occurrence, Worker SQL,
// authenticated route and injected delivery. Not signature or qualified-child proof.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createScopedOccurrenceFixture } from "./test-helpers/scoped-occurrence-fixture.mjs";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { runScopedOccurrence, reconcileScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { retainScopedAttemptEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const cleanups = [], cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scoped-evidence-")));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const context = { occurrence: "daily:2026-09-20", owner: "fixture-owner", selectionHash: "a".repeat(64), cohortHash: hash(JSON.stringify(cohort)) };
  const authority = { authorityId: "fixture-authority", authorityEpoch: 1, appSnapshotCommit: "b".repeat(40),
    manifestDigest: "c".repeat(64), runtimeRootHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64),
    releaseBindingHash: "f".repeat(64), ledgerPath: path.join(root, "ledger.jsonl") };
  const pilot = { selectedRecords: cohort.map(recordId => ({ recordId })) };
  const input = createScopedOccurrenceFixture({ root, context, authority, pilot });
  input.admissionAuthorityHash = "1".repeat(64);
  input.authorityEvidence = { admissionCanonicalHash: input.admissionAuthorityHash,
    executionCanonicalHash: "2".repeat(64), executionBytesHash: "3".repeat(64) };
  const worker = createScopedWorkerPipeline({ context, authority, pilot });
  cleanups.push(worker.close);
  return { input, worker };
}
function execution(claim, retain) {
  const expected = { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
    ownerEpoch: claim.ownerEpoch, selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch,
    cohortHash: claim.authority.cohortHash, authorityHash: claim.authorityEvidence.executionBytesHash };
  const selected = { attemptId: "exact-attempt", expected };
  selected.authorityEvidence = retainScopedAttemptEvidence(claim, selected);
  retain(selected);
  return { code: 0, accounting: { eligibleRecordCount: 8 }, provenance: { attemptId: selected.attemptId },
    nativeOutcomes: cohort.map((recordId, n) => ({ recordId, runtimeBindingPrepared: n < 8, reasonCodes: n < 8 ? [] : ["POLICY_DEBT"] })),
    reportCapability: { type: "private-scoped-report-projection", publicationAuthorization: false,
      occurrence: expected, scopedObservation: { attemptId: selected.attemptId }, authorityEvidence: selected.authorityEvidence } };
}
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

it("retains distinct A-canonical/B-canonical/B-bytes with original C and exact attempt through SQL, recovery and one delivery", async () => {
  const { input, worker } = fixture();
  await worker.monitor();
  let original, compiled;
  const execute = vi.fn(async (_root, claim, retain) => {
    original = claim;
    expect(scopedOccurrenceStatus(input.root).rows[0].claimEvidence).toMatchObject(input.authorityEvidence);
    compiled = execution(claim, retain);
    return compiled;
  });
  const report = async payload => { await worker.reportScoped(payload); throw new Error("LOST_ACK"); };
  expect(await runScopedOccurrence({ ...input, execute, report })).toMatchObject({ status: "REPORT_PENDING" });
  const row = scopedOccurrenceStatus(input.root).rows[0], evidence = compiled.reportCapability.authorityEvidence;
  expect(row.executionEvidence).toEqual(evidence);
  expect(row.report.payload.authorityEvidence).toEqual(evidence);
  expect(evidence).toMatchObject({ ...input.authorityEvidence, claimToken: original.claimToken, attemptId: "exact-attempt" });
  const resend = vi.fn(worker.reportScoped);
  expect(await reconcileScopedOccurrence({ ...input, occurrence: row.id, report: resend, status: worker.status }))
    .toMatchObject({ status: "COMPLETED", reconciled: true });
  expect(resend).not.toHaveBeenCalled();
  await worker.verify({ claim: original, compiled });
  expect(JSON.parse((await worker.status()).report.payload_json).authorityEvidence).toEqual(evidence);
  expect(await runScopedOccurrence({ ...input, execute, report })).toMatchObject({ dispatched: 0 });
  expect(execute).toHaveBeenCalledOnce();
  expect(worker.requests).toHaveLength(1);
});

it.each(["admissionCanonicalHash", "executionCanonicalHash", "executionBytesHash", "claimToken", "attemptId"])("refuses otherwise-valid compiled substitution of %s at the durable report boundary", async field => {
  const { input, worker } = fixture();
  const execute = async (_root, claim, retain) => {
    const result = execution(claim, retain);
    result.reportCapability.authorityEvidence[field] = field.endsWith("Hash") ? "9".repeat(64) : "substituted";
    return result;
  };
  expect(await runScopedOccurrence({ ...input, execute, report: worker.reportScoped })).toMatchObject({ status: "FAILED", result: { reported: true } });
  const payload = JSON.parse((await worker.status()).report.payload_json);
  expect(payload.outcomes.every(row => row.status === "debt" && row.reasons.includes("SCOPED_AUTHORITY_EVIDENCE_MISMATCH"))).toBe(true);
  expect(payload.authorityEvidence).toEqual(scopedOccurrenceStatus(input.root).rows[0].executionEvidence);
  expect(payload.authorityEvidence[field]).not.toBe(field.endsWith("Hash") ? "9".repeat(64) : "substituted");
});

it.each(["admissionCanonicalHash", "executionCanonicalHash", "executionBytesHash", "claimToken", "attemptId"])("refuses substituted persisted report %s before recovery calls status or resend", async field => {
  const { input } = fixture();
  await runScopedOccurrence({ ...input, execute: async (_root, claim, retain) => execution(claim, retain), report: async () => { throw new Error("OFFLINE"); } });
  const file = path.join(input.root, "scoped-occurrences.json"), state = JSON.parse(fs.readFileSync(file, "utf8"));
  const row = state.rows[0];
  row.report.payload.authorityEvidence[field] = field.endsWith("Hash") ? "9".repeat(64) : "substituted";
  row.report.digest = hash(JSON.stringify(row.report.payload)); // valid digest, wrong original association
  fs.writeFileSync(file, JSON.stringify(state));
  const report = vi.fn(), status = vi.fn();
  await expect(reconcileScopedOccurrence({ ...input, occurrence: row.id, report, status })).rejects.toThrow("SCOPED_AUTHORITY_EVIDENCE_MISMATCH");
  expect(report).not.toHaveBeenCalled(); expect(status).not.toHaveBeenCalled();
});

it("retains admitted identities but an explicit absent attempt on standalone execution refusal", async () => {
  const { input, worker } = fixture();
  expect(await runScopedOccurrence({ ...input, execute: async () => { throw new Error("FIXTURE_REFUSED"); }, report: worker.reportScoped }))
    .toMatchObject({ status: "FAILED", result: { reported: true } });
  const payload = JSON.parse((await worker.status()).report.payload_json);
  expect(payload.authorityEvidence).toMatchObject({ ...input.authorityEvidence, attemptId: null });
  expect(payload.outcomes.every(row => row.status === "debt")).toBe(true);
  const before = worker.snapshot();
  payload.capture.status = "completed";
  expect((await worker.dispatch(payload)).status).toBe(400);
  expect(worker.snapshot()).toEqual(before);
});
