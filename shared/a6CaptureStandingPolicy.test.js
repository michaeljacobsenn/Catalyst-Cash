import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  a6StandingPolicyBinding,
  STANDING_CAPABILITY,
  standingCoreHash,
  standingReviewerBindingNonce,
  standingSigningBytes,
  validateA6CaptureStandingPolicy,
} from "./a6CaptureStandingPolicy.js";

globalThis.crypto ??= webcrypto;

const NOW = new Date("2026-09-18T17:00:00.000Z");
const START = "2026-09-18T00:00:00.000Z";
const END = "2026-09-19T00:00:00.000Z";
const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");
const spki = async (pair) => toBase64(await webcrypto.subtle.exportKey("spki", pair.publicKey));
const pair = () => webcrypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

async function fixture() {
  const subject = {
    scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", appSnapshotCommit: "a".repeat(40), manifestDigest: "0".repeat(64),
    runtimeRootHash: "1".repeat(64), selectionHash: "2".repeat(64), sourceGroupsHash: "3".repeat(64), releaseBindingHash: "4".repeat(64),
    allocation: { allocationId: "two-card", futureGroupStarts: [7, 7] },
    roles: { reviewerPrincipalId: "reviewer-principal", judgePrincipalId: "judge-principal" },
  };
  const official = { reviewer: await pair(), judge: await pair() };
  const officialRoleKeys = {
    reviewer: { credentialId: "official-reviewer", publicKeySpkiBase64: await spki(official.reviewer) },
    judge: { credentialId: "official-judge", publicKeySpkiBase64: await spki(official.judge) },
  };
  const scoped = { reviewer: await pair(), judge: await pair() };
  const roleKeys = {};
  for (const role of ["reviewer", "judge"]) {
    roleKeys[role] = { capability: STANDING_CAPABILITY, credentialId: `standing-${role}`, principalId: `${role}-principal`,
      publicKeySpkiBase64: await spki(scoped[role]), trustStoreSha256: "9".repeat(64), validFrom: START, validUntil: END };
  }
  const core = { schemaVersion: 2, type: "a6-capture-standing-policy", policyId: "standing-policy-20260918",
    ownerPrincipalId: "controller-owner", ownerEpoch: 1, windowStart: START, windowEnd: END, timezone: "America/New_York",
    localOccurrence: "09:00", maxCatchupsPerOccurrence: 1, maxRenewals: 6, capabilities: ["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"],
    binding: await a6StandingPolicyBinding(subject), roleKeys };
  return { subject, officialRoleKeys, official, scoped, core };
}

// Signs the core as given with the keys given: tests build exactly the approval they mean to refuse.
async function sign(core, keys, { reviewerAt = START, judgeAt = START, expiresAt = END, judgeNonce = null, judgeRole = "JUDGE",
  reviewerNonce = "reviewer-standing-nonce-01" } = {}) {
  const hash = await standingCoreHash(core);
  const one = async (role, roleName, key, nonce, issuedAt) => {
    const unsigned = { schemaVersion: 2, type: "a6-capture-standing-role-authorization", role: roleName, capability: STANDING_CAPABILITY,
      policyId: core.policyId, standingCoreHash: hash, credentialId: core.roleKeys[role].credentialId, principalId: core.roleKeys[role].principalId,
      signatureAlgorithm: "Ed25519", nonce, issuedAt, expiresAt };
    return { ...unsigned, signatureBase64: toBase64(await webcrypto.subtle.sign("Ed25519", key.privateKey, await standingSigningBytes(unsigned))) };
  };
  const reviewerAuthorization = await one("reviewer", "REVIEWER", keys.reviewer, reviewerNonce, reviewerAt);
  const judgeAuthorization = await one("judge", judgeRole, keys.judge, judgeNonce ?? await standingReviewerBindingNonce(reviewerAuthorization), judgeAt);
  return { ...core, reviewerAuthorization, judgeAuthorization };
}

const validate = (standing, f, overrides = {}) =>
  validateA6CaptureStandingPolicy(standing, { subject: f.subject, officialRoleKeys: f.officialRoleKeys, now: NOW, ...overrides });

describe("A6 capture standing policy (schema 2)", () => {
  it("accepts scoped reviewer and judge authorizations bound to the exact policy, window and each other", async () => {
    const f = await fixture();
    await expect(validate(await sign(f.core, f.scoped), f)).resolves.toMatchObject({ maxRenewals: 6, ownerEpoch: 1 });
  });

  it("binds the judge to the exact reviewer authorization, and not before it", async () => {
    const f = await fixture();
    await expect(validate(await sign(f.core, f.scoped, { judgeNonce: "judge-signed-without-the-reviewer" }), f)).rejects.toThrow(/judge_not_bound_to_reviewer/);
    const other = await sign(f.core, f.scoped, { reviewerNonce: "another-reviewer-nonce-02" });
    const signed = await sign(f.core, f.scoped);
    await expect(validate({ ...signed, reviewerAuthorization: other.reviewerAuthorization }, f)).rejects.toThrow(/judge_not_bound_to_reviewer/);
    await expect(validate(await sign(f.core, f.scoped, { reviewerAt: "2026-09-18T01:00:00.000Z", judgeAt: START }), f))
      .rejects.toThrow(/judge_not_bound_to_reviewer/);
  });

  it("refuses wrong roles and wrong keys", async () => {
    const f = await fixture();
    await expect(validate(await sign(f.core, f.scoped, { judgeRole: "REVIEWER" }), f)).rejects.toThrow(/role_binding_invalid/);
    await expect(validate(await sign(f.core, { reviewer: f.scoped.judge, judge: f.scoped.judge }), f)).rejects.toThrow(/role_signature_invalid/);
    await expect(validate(await sign(f.core, { reviewer: f.official.reviewer, judge: f.official.judge }), f)).rejects.toThrow(/role_signature_invalid/);
  });

  it("never accepts an official-host key, or one key for both roles, as a standing key", async () => {
    const f = await fixture();
    const official = { ...f.core, roleKeys: { ...f.core.roleKeys,
      judge: { ...f.core.roleKeys.judge, publicKeySpkiBase64: f.officialRoleKeys.judge.publicKeySpkiBase64 } } };
    await expect(validate(await sign(official, { reviewer: f.scoped.reviewer, judge: f.official.judge }), f)).rejects.toThrow(/role_key_not_scoped/);
    const officialId = { ...f.core, roleKeys: { ...f.core.roleKeys, reviewer: { ...f.core.roleKeys.reviewer, credentialId: "official-reviewer" } } };
    await expect(validate(await sign(officialId, f.scoped), f)).rejects.toThrow(/role_key_not_scoped/);
    const shared = { ...f.core, roleKeys: { ...f.core.roleKeys, judge: { ...f.core.roleKeys.reviewer, principalId: "judge-principal" } } };
    await expect(validate(await sign(shared, { reviewer: f.scoped.reviewer, judge: f.scoped.reviewer }), f)).rejects.toThrow(/role_keys_not_separated/);
    const noCapability = { ...f.core, roleKeys: { ...f.core.roleKeys, judge: { ...f.core.roleKeys.judge, capability: "APPROVE_CATALOG_RECORD" } } };
    await expect(validate(await sign(noCapability, f.scoped), f)).rejects.toThrow(/role_keys_invalid/);
    const wrongPrincipal = { ...f.core, roleKeys: { ...f.core.roleKeys, judge: { ...f.core.roleKeys.judge, principalId: "reviewer-principal" } } };
    await expect(validate(await sign(wrongPrincipal, f.scoped), f)).rejects.toThrow(/role_keys_invalid/);
    await expect(validate(await sign(f.core, f.scoped), f, { officialRoleKeys: null })).rejects.toThrow(/official_role_keys_required/);
  });

  it("refuses another scope, policy or release, and a changed owner epoch, without re-approval", async () => {
    const f = await fixture();
    const signed = await sign(f.core, f.scoped);
    for (const change of [{ scope: "EXACT_TEN_RECORD_CAPTURE" }, { releaseBindingHash: "5".repeat(64) }, { manifestDigest: "6".repeat(64) },
      { allocation: { allocationId: "two-card", futureGroupStarts: [14, 14] } }]) {
      await expect(validate(signed, f, { subject: { ...f.subject, ...change } })).rejects.toThrow(/binding_mismatch/);
    }
    await expect(validate({ ...signed, ownerEpoch: 2 }, f)).rejects.toThrow(/role_binding_invalid/);
    await expect(validate({ ...signed, maxRenewals: 7 }, f)).rejects.toThrow(/role_binding_invalid/);
  });

  it("refuses expired, not-yet-valid and out-of-window authorizations, and schema 1", async () => {
    const f = await fixture();
    await expect(validate(await sign(f.core, f.scoped, { expiresAt: "2026-09-18T12:00:00.000Z" }), f)).rejects.toThrow(/role_binding_invalid/);
    await expect(validate(await sign(f.core, f.scoped, { reviewerAt: "2026-09-18T17:10:00.000Z", judgeAt: "2026-09-18T17:10:00.000Z" }), f))
      .rejects.toThrow(/role_binding_invalid/);
    await expect(validate(await sign(f.core, f.scoped), f, { now: new Date(END) })).rejects.toThrow(/window_invalid/);
    const schema1 = await sign(f.core, f.scoped);
    await expect(validate({ ...schema1, schemaVersion: 1 }, f)).rejects.toThrow(/a6_standing_invalid/);
  });
});
