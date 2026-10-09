// One case per verifier guard: each report below is judge-signed and internally consistent except
// for the one property under test, so the exact refusal code names the guard that fired.
import crypto from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";

import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { scopedCaptureLivenessAllowed, verifyScopedCaptureLiveness } from "../shared/a6ScopedCaptureLiveness.js";
import { makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { testCaptureLivenessReport } from "./test-helpers/scoped-capture-liveness-fixture.mjs";

const MANIFEST = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest-two-record.json", import.meta.url), "utf8"));
const MINUTE = 60_000;

async function fixture() {
  const now = new Date();
  const material = await signingMaterial();
  const base = await makePolicy(material, { now, standingPolicy: { pending: true } });
  const groupsHash = sha256Canonical(MANIFEST.sourceGroups);
  const choiceA = 600 - base.allocation.globalConsumedStarts - 14 - 31;
  const policy = { ...base, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", sourceGroupsHash: groupsHash,
    allocation: { ...base.allocation, sourceGroupsHash: groupsHash, groupConsumedStarts: [0, 0], futureGroupStarts: [7, 7], futurePilotStarts: 14,
      choiceARemainingStarts: choiceA },
    budget: { ...base.budget, pilotMaxStarts: 14, sourceGroupMaxStarts: 7, choiceARemainingStarts: choiceA } };
  const judge = { credentialId: policy.roleKeys.judge.credentialId, privateKey: crypto.KeyObject.from(material.judge.privateKey) };
  const report = async (overrides = {}, forPolicy = policy) => testCaptureLivenessReport({ policy: forPolicy, policyHash: await a6IssuancePolicyHash(forPolicy),
    sourceGroups: MANIFEST.sourceGroups, attemptId: "attempt-guard", completedAt: new Date(now.getTime() - MINUTE).toISOString(), judge, ...overrides });
  return { now, policy, report };
}
const refusal = (promise) => promise.then(() => "accepted", (error) => error.code);

describe("scoped capture liveness: every guard, isolated", () => {
  it("accepts a consistent, judge-signed, fresh two-card report", async () => {
    const f = await fixture();
    await expect(verifyScopedCaptureLiveness(await f.report(), { policy: f.policy, now: f.now })).resolves.toMatchObject({ attemptId: "attempt-guard" });
  });

  it("refuses a report from the future", async () => {
    const f = await fixture();
    const ahead = new Date(f.now.getTime() + 10 * MINUTE).toISOString();
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ completedAt: ahead }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_from_the_future");
  });

  it("refuses a stale report at the configured bound", async () => {
    const f = await fixture();
    const twoHoursAgo = new Date(f.now.getTime() - 120 * MINUTE).toISOString();
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ completedAt: twoHoursAgo }), { policy: f.policy, now: f.now, maxAgeMs: 60 * MINUTE })))
      .toBe("a6_capture_liveness_stale");
  });

  it("refuses a properly signed source that is not the policy's registered URL for the record", async () => {
    const f = await fixture();
    const elsewhere = (binding) => ({ ...binding, sources: binding.sources.map((source) => ({ ...source, url: "https://www.paypal.com/elsewhere" })) });
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ bindingTransform: elsewhere }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_source_not_registered");
  });

  it("refuses source groups that do not hash to the policy's", async () => {
    const f = await fixture();
    const report = await f.report();
    report.sourceGroups[0] = { ...report.sourceGroups[0], maximumStarts: 6 };
    expect(await refusal(verifyScopedCaptureLiveness(report, { policy: f.policy, now: f.now }))).toBe("a6_capture_liveness_source_groups_mismatch");
  });

  it("refuses a completion time more than one judge-receipt lifetime after the approvals (the reporter cannot extend freshness)", async () => {
    const f = await fixture();
    const completedAt = new Date(f.now.getTime() - MINUTE).toISOString();
    const approvedAt = new Date(f.now.getTime() - 62 * MINUTE).toISOString();
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ completedAt, approvedAt }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_acknowledgement_time_invalid");
  });

  it("refuses approvals signed outside the judge key's validity", async () => {
    const f = await fixture();
    const late = { ...f.policy, roleKeys: { ...f.policy.roleKeys, judge: { ...f.policy.roleKeys.judge, validFrom: f.now.toISOString() } } };
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({}, late), { policy: late, now: f.now })))
      .toBe("a6_capture_liveness_judge_receipt_time_invalid");
  });

  it("refuses approvals signed after the judge key's validity ended", async () => {
    const f = await fixture();
    const ended = { ...f.policy, roleKeys: { ...f.policy.roleKeys, judge: { ...f.policy.roleKeys.judge, validUntil: f.now.toISOString() } } };
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({}, ended), { policy: ended, now: f.now })))
      .toBe("a6_capture_liveness_judge_receipt_time_invalid");
  });

  it("refuses a judge receipt that outlives one judge-receipt lifetime (60 min)", async () => {
    const f = await fixture();
    const long = (receipt) => ({ ...receipt, expiresAt: new Date(Date.parse(receipt.issuedAt) + 61 * MINUTE).toISOString() });
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ receiptTransform: long }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_judge_receipt_time_invalid");
  });

  it("refuses a validly signed receipt from another actor or for another capability", async () => {
    const f = await fixture();
    for (const change of [{ actor: "catalog-maintenance-reviewer" }, { capability: "APPROVE_OFFICIAL_HOST" }]) {
      const altered = (receipt) => ({ ...receipt, ...change });
      expect(await refusal(verifyScopedCaptureLiveness(await f.report({ receiptTransform: altered }), { policy: f.policy, now: f.now })), JSON.stringify(change))
        .toBe("a6_capture_liveness_judge_receipt_invalid");
    }
  });

  it("refuses a validly signed decision other than APPROVED", async () => {
    const f = await fixture();
    const rejected = (ack) => ({ ...ack, decision: "REJECTED" });
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ ackTransform: rejected }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_acknowledgement_invalid");
  });

  it("refuses approvals made more than five minutes after the reported completion", async () => {
    const f = await fixture();
    const completedAt = new Date(f.now.getTime() - 20 * MINUTE).toISOString();
    const approvedAt = new Date(f.now.getTime() - 14 * MINUTE).toISOString();
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ completedAt, approvedAt }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_acknowledgement_time_invalid");
    const withinSkew = new Date(f.now.getTime() - 16 * MINUTE).toISOString();
    await expect(verifyScopedCaptureLiveness(await f.report({ completedAt, approvedAt: withinSkew }), { policy: f.policy, now: f.now }))
      .resolves.toMatchObject({ attemptId: "attempt-guard" });
  });

  it("refuses a consistent report signed by a key that is not the policy's judge key", async () => {
    const f = await fixture();
    const impostor = { credentialId: f.policy.roleKeys.judge.credentialId, privateKey: crypto.generateKeyPairSync("ed25519").privateKey };
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ judge: impostor }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_judge_signature_invalid");
  });

  it("refuses approvals signed for another governed release", async () => {
    const f = await fixture();
    expect(await refusal(verifyScopedCaptureLiveness(await f.report({ releaseBindingHash: "e".repeat(64) }), { policy: f.policy, now: f.now })))
      .toBe("a6_capture_liveness_acknowledgement_binding_invalid");
  });

  it("is available only to the approved two-card scope", async () => {
    const f = await fixture();
    const ten = { ...f.policy, scope: "EXACT_TEN_RECORD_CAPTURE" };
    expect(scopedCaptureLivenessAllowed(ten)).toBe(false);
    expect(scopedCaptureLivenessAllowed({ ...f.policy, schemaVersion: 1 })).toBe(false);
    expect(scopedCaptureLivenessAllowed(f.policy)).toBe(true);
    expect(await refusal(verifyScopedCaptureLiveness(await f.report(), { policy: ten, now: f.now }))).toBe("a6_capture_liveness_scope_not_approved");
  });
});
