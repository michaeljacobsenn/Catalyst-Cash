import assert from "node:assert/strict";
import test from "node:test";
import { boundedScopedCompilerInternals, compileVerifiedScopedOccurrence } from "./bounded-scoped-compiler.mjs";

const expected = { occurrence: "daily:2026-09-20", claimToken: "claim-token", owner: "owner", ownerEpoch: 1, authorityHash: "a".repeat(64), authorityEpoch: 1, cohortHash: "b".repeat(64), selectionHash: "c".repeat(64) };

test("refuses compilation before native intake when the published SCOPED attempt is unavailable", async () => {
  await assert.rejects(compileVerifiedScopedOccurrence({
    catalogLedger: { verifyPublishedAttempt: () => null }, attemptId: "scoped-attempt", expected,
    nativeRuntimeRoot: "/unreachable", releaseDirectory: "/unreachable", appSnapshotCommit: "e".repeat(40),
    asOf: "2026-09-20T13:05:00.000Z", pilot: {}, ledgerPath: "/unreachable",
  }), /PUBLISHED_ATTEMPT_REQUIRED/);
});

test("projects changed SCOPED native-replayed bytes as selected debt", () => {
  const record = { recordId: "record-0", recordValueHash: "a".repeat(64), proofTargetHash: "b".repeat(64), sourceUrl: "https://issuer.example/terms" };
  const fullBinding = { recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
    sources: [{ url: record.sourceUrl, captureHash: "c".repeat(64), contentHash: "d".repeat(64), sourceRole: "PRIMARY" }] };
  const receipt = { requestedUrl: record.sourceUrl, capture: { contentHash: "c".repeat(64) }, sourceRole: "PRIMARY" };
  assert.deepEqual(boundedScopedCompilerInternals.unchangedFullEvidence(record, { runtimeBindingPrepared: true },
    fullBinding, receipt, "e".repeat(64)), { recordId: record.recordId, runtimeBindingPrepared: false,
    reasonCodes: ["SCOPED_FULL_EVIDENCE_CHANGED"] });
});
