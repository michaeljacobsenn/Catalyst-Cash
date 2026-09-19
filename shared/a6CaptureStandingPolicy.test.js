import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  standingCoreHash,
  standingSigningBytes,
  validateA6CaptureStandingPolicy,
} from "./a6CaptureStandingPolicy.js";

globalThis.crypto ??= webcrypto;

const NOW = new Date("2026-09-18T17:00:00.000Z");
const START = "2026-09-18T00:00:00.000Z";
const END = "2026-09-19T00:00:00.000Z";
const toBase64 = (bytes) => Buffer.from(bytes).toString("base64");

async function fixture() {
  const reviewer = await webcrypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const judge = await webcrypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const roleKeys = {
    reviewer: { credentialId: "reviewer-credential", principalId: "reviewer-principal",
      publicKeySpkiBase64: toBase64(await webcrypto.subtle.exportKey("spki", reviewer.publicKey)), validFrom: START, validUntil: END },
    judge: { credentialId: "judge-credential", principalId: "judge-principal",
      publicKeySpkiBase64: toBase64(await webcrypto.subtle.exportKey("spki", judge.publicKey)), validFrom: START, validUntil: END },
  };
  const standing = {
    schemaVersion: 1, type: "a6-capture-standing-policy", policyId: "standing-policy-20260918",
    ownerPrincipalId: "controller-owner", ownerEpoch: 1, windowStart: START, windowEnd: END,
    timezone: "America/New_York", localOccurrence: "09:00", maxCatchupsPerOccurrence: 1, maxRenewals: 8,
    capabilities: ["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"], reviewerAuthorization: null, judgeAuthorization: null,
  };
  const hash = await standingCoreHash(standing);
  for (const [name, role, capability, key] of [["reviewer", "REVIEWER", "AUTHORIZE_CAPTURE_STANDING_POLICY", reviewer.privateKey],
    ["judge", "JUDGE", "AUTHORIZE_CAPTURE_STANDING_POLICY", judge.privateKey]]) {
    const core = { schemaVersion: 1, type: "a6-capture-standing-role-authorization", role, capability,
      policyId: standing.policyId, standingCoreHash: hash, credentialId: roleKeys[name].credentialId,
      principalId: roleKeys[name].principalId, signatureAlgorithm: "Ed25519",
      nonce: name + "-standing-nonce-0001", issuedAt: START, expiresAt: END };
    standing[name + "Authorization"] = { ...core,
      signatureBase64: toBase64(await webcrypto.subtle.sign("Ed25519", key, await standingSigningBytes(core))) };
  }
  return { standing, roleKeys };
}

describe("A6 capture standing policy", () => {
  it("requires separately signed reviewer and judge authorization for the exact civil window", async () => {
    const value = await fixture();
    await expect(validateA6CaptureStandingPolicy(value.standing, { roleKeys: value.roleKeys, now: NOW })).resolves.toMatchObject({
      policyId: "standing-policy-20260918", timezone: "America/New_York", localOccurrence: "09:00",
    });
  });

  it("refuses a changed window or a missing standing capability without inventing an approval", async () => {
    const value = await fixture();
    await expect(validateA6CaptureStandingPolicy({ ...value.standing, windowEnd: "2026-09-20T00:00:00.000Z" }, {
      roleKeys: value.roleKeys, now: NOW,
    })).rejects.toThrow("role_binding_invalid");
    await expect(validateA6CaptureStandingPolicy({ ...value.standing, capabilities: ["CAPTURE_EXACT_COHORT"] }, {
      roleKeys: value.roleKeys, now: NOW,
    })).rejects.toThrow("invalid");
  });
});
