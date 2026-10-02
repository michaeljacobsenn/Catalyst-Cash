// A TEST schema-2 standing policy signer, free of any test-runner import so that vitest suites and
// node:test suites (the exact lane) share one fixture. Disposable keys only; never production.
import { webcrypto } from "node:crypto";

import {
  a6StandingPolicyBinding,
  STANDING_CAPABILITY,
  standingCoreHash,
  standingReviewerBindingNonce,
  standingSigningBytes,
} from "../../shared/a6CaptureStandingPolicy.js";

const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");

/**
 * A TEST schema-2 standing policy for `subject` (an issuance policy or an authority): two disposable
 * scoped standing keys (never the official-host keys), the exact binding, the reviewer authorization,
 * then the judge authorization bound to it.
 */
export async function signTestStandingPolicy(subject, { now = new Date(), windowBeforeMs = 60 * 60_000, windowAfterMs = 60 * 60_000,
  windowStart = null, windowEnd = null, maxRenewals = 8, owner = "controller-owner", ownerEpoch = 1, policyId = "test-standing-policy" } = {}) {
  const start = windowStart || new Date(now.getTime() - windowBeforeMs).toISOString();
  const end = windowEnd || new Date(now.getTime() + windowAfterMs).toISOString();
  const keyFrom = new Date(Date.parse(start) - 24 * 60 * 60_000).toISOString();
  const keyUntil = new Date(Date.parse(end) + 24 * 60 * 60_000).toISOString();
  const pairs = {};
  const roleKeys = {};
  for (const [role, principalId] of [["reviewer", subject.roles.reviewerPrincipalId], ["judge", subject.roles.judgePrincipalId]]) {
    pairs[role] = await webcrypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    roleKeys[role] = { capability: STANDING_CAPABILITY, credentialId: `test-standing-${role}-credential`, principalId,
      publicKeySpkiBase64: toBase64(await webcrypto.subtle.exportKey("spki", pairs[role].publicKey)),
      trustStoreSha256: "9".repeat(64), validFrom: keyFrom, validUntil: keyUntil };
  }
  const core = {
    schemaVersion: 2, type: "a6-capture-standing-policy", policyId, ownerPrincipalId: owner, ownerEpoch, windowStart: start, windowEnd: end,
    timezone: "America/New_York", localOccurrence: "09:00", maxCatchupsPerOccurrence: 1, maxRenewals,
    capabilities: ["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"], binding: await a6StandingPolicyBinding(subject), roleKeys,
  };
  const hash = await standingCoreHash(core);
  const sign = async (role, nonce) => {
    const unsigned = { schemaVersion: 2, type: "a6-capture-standing-role-authorization", role: role.toUpperCase(),
      capability: STANDING_CAPABILITY, policyId, standingCoreHash: hash, credentialId: roleKeys[role].credentialId,
      principalId: roleKeys[role].principalId, signatureAlgorithm: "Ed25519", nonce, issuedAt: start, expiresAt: end };
    return { ...unsigned, signatureBase64: toBase64(await webcrypto.subtle.sign("Ed25519", pairs[role].privateKey, await standingSigningBytes(unsigned))) };
  };
  const reviewerAuthorization = await sign("reviewer", "reviewer-standing-nonce-0001");
  const judgeAuthorization = await sign("judge", await standingReviewerBindingNonce(reviewerAuthorization));
  return { ...core, reviewerAuthorization, judgeAuthorization };
}
