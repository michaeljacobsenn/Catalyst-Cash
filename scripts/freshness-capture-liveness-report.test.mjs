import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { verifyScopedCaptureLiveness } from "../shared/a6ScopedCaptureLiveness.js";
import { makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildScopedCaptureLivenessReport, deliverScopedCaptureLivenessReport } from "./freshness-capture-liveness-report.mjs";
import { testBindings, testJudgeAcknowledgement } from "./test-helpers/scoped-capture-liveness-fixture.mjs";

const MANIFEST = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest-two-record.json", import.meta.url), "utf8"));
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const writePrivate = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 }); };

// A renewal's durable record, laid out as the real renewal and promotion leave it: the outcome and
// claim in the journal, and the release moved out of staging into `current` (world-readable files).
async function renewedDay({ promoteTo = "current" } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "liveness-report-")));
  roots.push(root);
  const stateRoot = path.join(root, "state");
  const material = await signingMaterial();
  const now = new Date();
  const base = await makePolicy(material, { now, standingPolicy: { pending: true } });
  const policy = { ...base, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", stateRoot, sourceGroupsHash: sha256Canonical(MANIFEST.sourceGroups),
    allocation: { ...base.allocation, sourceGroupsHash: sha256Canonical(MANIFEST.sourceGroups), groupConsumedStarts: [0, 0], futureGroupStarts: [7, 7],
      futurePilotStarts: 14, choiceARemainingStarts: 600 - base.allocation.globalConsumedStarts - 14 - 31 },
    budget: { ...base.budget, pilotMaxStarts: 14, sourceGroupMaxStarts: 7, choiceARemainingStarts: 600 - base.allocation.globalConsumedStarts - 14 - 31 } };
  const attemptId = "attempt-" + crypto.randomUUID().slice(0, 8);
  const generatedAt = new Date(now.getTime() - 60_000).toISOString();
  const judge = { credentialId: policy.roleKeys.judge.credentialId, privateKey: crypto.KeyObject.from(material.judge.privateKey) };
  const bindings = testBindings(MANIFEST.sourceGroups);
  const acknowledgements = bindings.map((binding, index) => testJudgeAcknowledgement({ binding, index, attemptId, approvedAt: generatedAt,
    appSnapshotCommit: policy.appSnapshotCommit, stateRoot, releaseBindingHash: policy.releaseBindingHash, judge }));
  const staged = path.join(stateRoot, "pilot-anchors", "staging", attemptId);
  const current = path.join(stateRoot, "pilot-anchors", "current");
  const releaseDir = promoteTo === "current" ? current : `${current}.superseded-20261003T120000Z-abcd1234`;
  fs.mkdirSync(releaseDir, { recursive: true });
  const releaseId = "pilot-anchor-" + attemptId;
  fs.writeFileSync(path.join(releaseDir, "manifest.json"), JSON.stringify({ releaseId, bundleCanonicalHash: "b".repeat(64) }));
  const embed = (name, value) => ({ name, encoding: "base64", bytesBase64: Buffer.from(JSON.stringify(value)).toString("base64") });
  fs.writeFileSync(path.join(releaseDir, "receipt-bridge.json"), JSON.stringify({ artifacts: [
    embed("judge-acknowledgements.json", acknowledgements), embed("receipt-bindings.json", bindings)] }));
  const civilDate = "2026-10-07";
  const days = path.join(stateRoot, "pilot-anchor-renewal", "anchor-days");
  writePrivate(path.join(days, civilDate + ".claim.json"), { claimedAt: new Date(now.getTime() - 300_000).toISOString() });
  writePrivate(path.join(days, civilDate + ".outcome.json"), { schemaVersion: 1, type: "pilot-anchor-renewal-report", civilDate, status: "RENEWED",
    meteredAttemptId: attemptId, receipt: { directory: staged, releaseId, bundleCanonicalHash: "b".repeat(64), generatedAt } });
  return { stateRoot, policy, civilDate, current, days, attemptId };
}

describe("capture-liveness reporter", () => {
  it("rechecks the original owner at dispatch and sends nothing after its permit expires", async () => {
    const day = await renewedDay();
    const report = await buildScopedCaptureLivenessReport({ stateRoot: day.stateRoot, civilDate: day.civilDate, policy: day.policy,
      sourceGroups: MANIFEST.sourceGroups, releaseDirectories: [day.current] });
    const directory = path.join(path.dirname(day.stateRoot), "test-delivery");
    fs.mkdirSync(directory, { mode: 0o700 });
    let attempts = 0;
    const deliver = () => deliverScopedCaptureLivenessReport({ report, policy: day.policy, directory, token: "testing-only-".repeat(4),
      fetchImpl: async () => { attempts++; throw new Error("TEST_FORBIDS_TRANSPORT"); },
      beforeDispatch() { throw new Error("TEST_PERMIT_EXPIRED_AT_DISPATCH"); } });
    await expect(deliver()).rejects.toThrow("TEST_PERMIT_EXPIRED_AT_DISPATCH");
    await expect(deliver()).rejects.toThrow("TEST_PERMIT_EXPIRED_AT_DISPATCH");
    expect(attempts).toBe(0);
  });
  it("finds the promoted release by its identity and builds a report the Worker's verifier accepts", async () => {
    const day = await renewedDay();
    const report = await buildScopedCaptureLivenessReport({ stateRoot: day.stateRoot, civilDate: day.civilDate, policy: day.policy,
      sourceGroups: MANIFEST.sourceGroups, releaseDirectories: [day.current] });
    expect(report).toMatchObject({ outcome: "SUCCEEDED", attemptId: day.attemptId, policyHash: await a6IssuancePolicyHash(day.policy) });
    await expect(verifyScopedCaptureLiveness(report, { policy: day.policy })).resolves.toMatchObject({ attemptId: day.attemptId });
  });

  it("finds a release a later promotion renamed aside", async () => {
    const day = await renewedDay({ promoteTo: "superseded" });
    const report = await buildScopedCaptureLivenessReport({ stateRoot: day.stateRoot, civilDate: day.civilDate, policy: day.policy,
      sourceGroups: MANIFEST.sourceGroups, releaseDirectories: [day.current] });
    expect(report.records).toHaveLength(2);
  });

  it("refuses a directory that is not the receipt's release, and reports a failed day as FAILED", async () => {
    const day = await renewedDay();
    const manifest = path.join(day.current, "manifest.json");
    fs.writeFileSync(manifest, JSON.stringify({ releaseId: "another-release", bundleCanonicalHash: "b".repeat(64) }));
    await expect(buildScopedCaptureLivenessReport({ stateRoot: day.stateRoot, civilDate: day.civilDate, policy: day.policy,
      sourceGroups: MANIFEST.sourceGroups, releaseDirectories: [day.current] })).rejects.toThrow(/RELEASE_NOT_FOUND/);
    const { releaseId } = JSON.parse(fs.readFileSync(path.join(day.days, day.civilDate + ".outcome.json"), "utf8")).receipt;
    fs.writeFileSync(manifest, JSON.stringify({ releaseId, bundleCanonicalHash: "c".repeat(64) }));
    await expect(buildScopedCaptureLivenessReport({ stateRoot: day.stateRoot, civilDate: day.civilDate, policy: day.policy,
      sourceGroups: MANIFEST.sourceGroups, releaseDirectories: [day.current] })).rejects.toThrow(/RELEASE_NOT_FOUND/);
    const outcomeFile = path.join(day.days, day.civilDate + ".outcome.json");
    fs.rmSync(outcomeFile);
    writePrivate(outcomeFile, { schemaVersion: 1, type: "pilot-anchor-renewal-report", civilDate: day.civilDate, status: "FAILED",
      stoppedAt: "ANCHOR_CAPTURE_FAILED", meteredAttemptId: null });
    await expect(buildScopedCaptureLivenessReport({ stateRoot: day.stateRoot, civilDate: day.civilDate, policy: day.policy,
      sourceGroups: MANIFEST.sourceGroups })).resolves.toMatchObject({ outcome: "FAILED", attemptId: `anchor-failed-${day.civilDate}`,
      failure: { stoppedAt: "ANCHOR_CAPTURE_FAILED" },
      completedAt: JSON.parse(fs.readFileSync(path.join(day.days, day.civilDate + ".claim.json"), "utf8")).claimedAt });
  });
});
