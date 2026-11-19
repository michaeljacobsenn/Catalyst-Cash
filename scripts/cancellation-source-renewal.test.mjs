import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { assertCancellationSourceRenewalMatches, inspectCancellationRenewalArtifact, prepareCancellationSourceRenewal,
  previewCancellationSourceRenewal } from "./cancellation-source-renewal.mjs";

const retainedCloseoutCommit = "3a950e4701ca69c60b3069e433ea48341c6fc1f4";
const read = file => execFileSync("git", ["show", retainedCloseoutCommit + ":" + file], { maxBuffer: 4 * 1024 * 1024 });
const inputs = {
  catalogBytes: read("public/data/catalog.json"),
  contractBytes: read("catalog/surface-contract.json"),
  artifactBytes: read("catalog/evidence/cancellation-link-observations.json"),
};
const first = "2026-11-19T03:50:56.813Z";
const before = "2026-11-19T03:50:56.812Z";
const noonExample = "2026-11-19T17:00:00.000Z";
const last = "2026-11-20T14:17:25.590Z";
const freshReplacement = "2026-11-19T03:50:56.813Z";

test("scope exact expiry boundary, untouched safe capacity and no grant", () => {
  const prior = previewCancellationSourceRenewal(inputs, before);
  assert.equal(prior.targets.length, 0);
  assert.equal(prior.retained.length, 137);
  assert.equal(prior.accounting.minimumOperating, 1431);
  assert.equal(prior.accounting.minimumOverall, 1514);
  const at = previewCancellationSourceRenewal(inputs, first);
  assert.equal(at.targets.length, 1);
  assert.equal(at.targets[0].initialUrl, "https://account.adobe.com/plans");
  assert.equal(at.targets[0].method, "HEAD");
  assert.equal(at.targets[0].maximumStarts, 1);
  assert.equal(at.retained.length, 136);
  assert.equal(at.approvalClock, null);
  assert.equal(at.executionAuthority, false);
  assert.equal(at.grantAvailable, false);
});

test("historical comparison reproduces 72 targets /119 max and final 137/238 exactly", () => {
  const example = previewCancellationSourceRenewal(inputs, noonExample);
  assert.equal(example.targets.length, 72);
  assert.equal(example.retained.length, 65);
  assert.equal(example.accounting.maximumStarts, 119);
  assert.deepEqual(example.accounting, { maximumStarts: 119, projectedRefreshClose: 1486,
    projectedTotal: 1542, projectedGeneral: 1522, minimumOperating: 1542, minimumOverall: 1625,
    reservation: 103, remainingPilot: 56 });
  const full = previewCancellationSourceRenewal(inputs, last);
  assert.equal(full.targets.length, 137);
  assert.equal(full.accounting.maximumStarts, 238);
  assert.equal(full.accounting.minimumOperating, 1661);
  assert.equal(full.accounting.minimumOverall, 1744);
});

test("modified archived observations, noncanonical clocks, and changed SLA refuse", () => {
  assert.throws(() => previewCancellationSourceRenewal({ ...inputs, artifactBytes: Buffer.concat([inputs.artifactBytes, Buffer.from("\n")]) }, first),
    /ACCEPTED_ARTIFACT_CHANGED/);
  assert.throws(() => previewCancellationSourceRenewal(inputs, first.replace("Z", "+00:00")), /CLOCK_INVALID/);
  const contract = JSON.parse(inputs.contractBytes);
  contract.surfaces.find(surface => surface.id === "CANCELLATION_LINKS").freshness.tightDays++;
  assert.throws(() => previewCancellationSourceRenewal({ ...inputs, contractBytes: Buffer.from(JSON.stringify(contract)) }, first),
    /FRESHNESS_CONTRACT_CHANGED/);
});

function replaced() {
  const result = JSON.parse(inputs.artifactBytes);
  result.observations.find(row => row.url === "https://account.adobe.com/plans").observedAt = freshReplacement;
  result.generatedAt = freshReplacement;
  return result;
}
const bytes = value => Buffer.from(JSON.stringify(value));

test("structural replacement is held for actual issuer settlement and yields no authority", () => {
  const result = inspectCancellationRenewalArtifact(inputs, "2026-11-19T03:51:00.000Z", bytes(replaced()));
  assert.equal(result.refreshedCount, 1);
  assert.equal(result.retainedCount, 136);
  assert.equal(result.executionAuthority, false);
  assert.equal(result.authority, "HELD_RECORDED_ISSUER_SETTLEMENT_REQUIRED");
});

test("retained row rewrites, wrong request mode, and missing selected proof refuse", () => {
  const horizon = "2026-11-19T03:51:00.000Z";
  const retained = replaced();
  retained.observations.find(row => row.url !== "https://account.adobe.com/plans").observedAt = freshReplacement;
  assert.throws(() => inspectCancellationRenewalArtifact(inputs, horizon, bytes(retained)), /RETAINED_OBSERVATION_CHANGED/);
  const mode = replaced();
  mode.observations.find(row => row.url === "https://account.adobe.com/plans").method = "GET";
  assert.throws(() => inspectCancellationRenewalArtifact(inputs, horizon, bytes(mode)), /REPLACEMENT_SCOPE_CHANGED/);
  assert.throws(() => inspectCancellationRenewalArtifact(inputs, horizon, inputs.artifactBytes), /REPLACEMENT_NOT_CURRENT/);
});

const privateProofRoot = process.env.C301_HISTORICAL_SOURCE_PROOF_ROOT;
test.skipIf(!privateProofRoot)("mount exact private C265 prefixes read-only and refuse changed ledger or proposed capacity", () => {
  const ledger = path.resolve(privateProofRoot, "../real-source-evidence-20260910/acquisition-ledger.jsonl");
  const evidence = { ...inputs, ledgerBytes: fs.readFileSync(ledger), journalBytes: fs.readFileSync(ledger + ".prospective-integration-attempts.jsonl"),
    closeoutBytes: fs.readFileSync(path.join(privateProofRoot, "C265-EXACT-SOURCE-POSTRUN-RECONCILIATION.json")),
    adoptionBytes: fs.readFileSync(path.join(privateProofRoot, "C265-EXACT-POPULATED-SOURCE-ADOPTION.json")) };
  const now = Date.parse("2026-11-18T22:00:00.000Z");
  const scope = prepareCancellationSourceRenewal(evidence, noonExample, now);
  assert.equal(scope.openingHistoryVerified, true);
  assertCancellationSourceRenewalMatches(scope, evidence, now);
  assert.throws(() => assertCancellationSourceRenewalMatches({ ...scope,
    accounting: { ...scope.accounting, remainingPilot: 55 } }, evidence, now), /EXACT_SCOPE_CHANGED/);
  assert.throws(() => prepareCancellationSourceRenewal({ ...evidence,
    ledgerBytes: Buffer.concat([evidence.ledgerBytes, Buffer.from("\n")]) }, noonExample, now), /RECORDED_HISTORY_CHANGED/);
  assert.throws(() => prepareCancellationSourceRenewal(evidence, noonExample, Date.parse(noonExample)), /FUTURE_CUTOVER_REQUIRED/);
});
