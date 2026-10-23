// Native read-policy replay against private scratch SQL only. No original FULL/START, key use or activation.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, it } from "vitest";
import { predictOriginalFullCoverageSql as coverage, readOriginalFullCoverageSql as readCoverage, predictOriginalFullSqlTail as tail } from "./freshness-k1-full-sql-tail.mjs";
import { deriveOriginalFullPredictedWorkPlan as plan, deriveOriginalFullPredictedCommitPreview as preview } from "./freshness-k1-full-native-views.mjs";
import { originalFullSqlTailSyntheticFixture as fixture } from "./test-helpers/original-full-sql-tail-fixture.mjs";
const evidenceRoot = process.env.CURRENT884_C149_EVIDENCE_ROOT, runtimeRoot = process.env.CURRENT884_C149_RUNTIME_ROOT;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const json = value => JSON.stringify(value);
it("refuses forged model handles before opening a database", async () => {
  await assert.rejects(plan({ coverageModel: {}, runtimeRoot: "/", policies: {}, previewCall: {} }));
  await assert.rejects(preview({ tailModel: {}, runtimeRoot: "/", policies: {} }));
});
it("refuses behavioral options without invoking proxy traps or getters", async () => {
  let calls = 0; const proxy = new Proxy({}, { getPrototypeOf() { calls++; return Object.prototype; }, ownKeys() { calls++; return []; } });
  await assert.rejects(plan(proxy)); assert.equal(calls, 0);
  const options = {}; Object.defineProperty(options, "coverageModel", { enumerable: true, get() { calls++; return {}; } });
  await assert.rejects(plan(options)); assert.equal(calls, 0);
});
describe.runIf(Boolean(evidenceRoot && runtimeRoot))("predicted SQL native work-plan and preview replay", () => {
  let document, cov, options, result, policies;
  const readOnlyHashes = () => document.filesAfter.filter(([file, entry]) => entry.kind === "file" && (file.endsWith("/catalog-control.sqlite") || file.includes("/untrusted/") || file.includes("/gateway/verified-host-attestations/") || file.includes("/gateway/verified-host-approvals/")))
    .map(([file]) => [file, hash(fs.readFileSync(file))]);
  beforeAll(async () => {
    const bytes = fs.readFileSync(path.join(evidenceRoot, "C149-original-full-public-diagnostic-v8.json"));
    assert.equal(hash(bytes), "dcca395a692302d1338b02bc06ade908d9aab7606b2371775a29a8ecee968de9"); document = JSON.parse(bytes).diagnostic;
    policies = { officialHostTrustPolicy: { trustStorePath: path.join(evidenceRoot, "C149-public-witnesses-v8/public-trust/official-host.json"), expectedTrustStoreHash: "85532b0c2d6e32f245f9115c6d759d653849654f05201dce4ee72b06f6df14c6" },
      watcherTransportTrustPolicy: { trustStorePath: path.join(evidenceRoot, "C149-public-witnesses-v8/public-trust/watcher-transport.json"), expectedTrustStoreHash: "eb452582092f86e5bde7ee005bcc039a437a1b61aea7a00acff65ea608319a5b" } };
    cov = coverage({ preRetention: document.logicalAtRetention.logicalState, stateRoot: document.request.stateRoot, attemptId: document.frame.attempt.attemptId, buildCall: document.frame.trace.find(row => row.method === "buildWorkPlan") });
    options = { coverageModel: cov, runtimeRoot, policies, previewCall: document.frame.trace.find(row => row.method === "previewAttemptCommitState") };
    const before = readOnlyHashes(); result = await plan(options); assert.equal(json(readOnlyHashes()), json(before));
  });
  it("derives the historical scheduled return and first preview from INITIAL SQL and all18 original clocks", () => {
    assert.equal(json(result.scheduled), json(document.frame.trace.find(row => row.method === "buildWorkPlan").returned));
    assert.equal(json(result.preview), json(document.frame.trace.find(row => row.method === "previewAttemptCommitState").returned));
    const expected = { ...result.scheduled, aiTightFallback: result.preview.aiTightFallback, currentness: result.preview.currentness };
    assert.equal(json(result.workPlan), json(expected)); assert.equal(result.originalClockInputs, 18); assert.equal(result.previewDurableSqlUnchanged, true);
    for (const field of ["preRetentionProvenanceQualified", "completeSqlAndFiles", "ownerContinuationAllowed", "executionAuthority", "counted"]) assert.equal(result[field], false);
    assert.equal(result.workPlan.currentness.sourceEligibilityDebtCounts.officialOwnershipSources, 0);
  });
  it("replays only the supplied exact expected runtime identity", async () => {
    const identity = "0064defb59ff94a3c1768bac59cde1f53f08114e1a4660f8c77093b718075d86";
    const actual = await plan({ ...options, runtimeRootHash: identity });
    assert.equal(json(actual.workPlan), json(result.workPlan)); assert.equal(actual.atRestRuntimeRootHash, identity);
    for (const runtimeRootHash of ["0".repeat(64), "invalid", null]) await assert.rejects(plan({ ...options, runtimeRootHash }));
  });
  it("keeps coverage predictions privately branded and immutable", () => {
    assert.throws(() => readCoverage(structuredClone(cov))); assert.equal(Object.isFrozen(readCoverage(cov).tables[0].rows), true);
  });
  it("executes the second native preview against eight synthetic artifact rows and rolls back its rowids", async () => {
    const synthetic = fixture(document), model = tail(synthetic), before = readOnlyHashes();
    const actual = await preview({ tailModel: model, runtimeRoot, policies });
    assert.equal(json(actual.preview), json(result.preview)); assert.equal(actual.originalClockInputs, 8); assert.equal(actual.previewDurableSqlUnchanged, true);
    assert.equal(actual.ownerContinuationAllowed, false); assert.equal(json(readOnlyHashes()), json(before));
  });
  it.each(["missing-clock", "extra-clock", "out-of-order-clock", "wrong-attempt", "extra-uuid", "cloned-handle"])("refuses %s before native model execution", async fault => {
    const candidate = { ...options, previewCall: structuredClone(options.previewCall) };
    if (fault === "missing-clock") candidate.previewCall.clocks.pop(); if (fault === "extra-clock") candidate.previewCall.clocks.push(candidate.previewCall.clocks.at(-1));
    if (fault === "out-of-order-clock") candidate.previewCall.clocks[1] = "2000-01-01T00:00:00.000Z";
    if (fault === "wrong-attempt") candidate.previewCall.arguments[0] += "-other";
    if (fault === "extra-uuid") candidate.previewCall.uuids.push("00000000-0000-4000-8000-000000000099");
    if (fault === "cloned-handle") candidate.coverageModel = structuredClone(cov);
    await assert.rejects(plan(candidate));
  });
});
