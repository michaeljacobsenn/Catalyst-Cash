import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { validateUnsignedA6Authority } from "../shared/a6BoundedPilotAuthority.js";
import { validateA6CaptureStandingPolicy } from "../shared/a6CaptureStandingPolicy.js";
import { makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { runA6AuthorityCli } from "./a6-authority-cli.mjs";
import { assembleA6AuthorityRequest, buildA6AuthorityCore, createA6RolePacket } from "./a6-authority-issuance.mjs";
import { loadA6StandingSigningContext, provisionA6StandingCredentials, readStandingTrust } from "./a6-standing-credential.mjs";
import { assembleA6StandingPolicy, buildA6StandingCore, createA6StandingRoleAuthorization } from "./a6-standing-policy-issuance.mjs";

const NOW = new Date();
const at = (ms) => new Date(NOW.getTime() + ms);
const HOUR = 3_600_000;
const SCOPED_RUN = { schemaVersion: 1, type: "production-scoped-run", maintenanceRoot: "/tmp/m", owner: "catalystcash-mac-cycle", epoch: 1,
  policyFile: "/tmp/p.json", nativeReleaseDirectory: "/tmp/n", endpoint: "https://api.catalystcash.app/x", reportCredentialRef: "keychain:x", timeoutMs: 30_000 };
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

// A TEST official-host role context (for the per-authority review/judge packets only).
function officialContext(policy, material, role) {
  const key = policy.roleKeys[role];
  return { privateKey: crypto.KeyObject.from(material[role].privateKey), trustStore: { canonicalHash: key.trustStoreSha256 },
    trustedKey: { credentialId: key.credentialId, principalId: key.principalId, publicKey: crypto.KeyObject.from(material[role].publicKey),
      validFromMs: Date.parse(key.validFrom), validUntilMs: Date.parse(key.validUntil) } };
}

async function fixture({ windowStart = at(-HOUR).toISOString(), windowEnd = at(20 * HOUR).toISOString(), maxRenewals = 6, keyUntil = at(30 * HOUR).toISOString() } = {}) {
  const material = await signingMaterial();
  const draft = await makePolicy(material, { now: NOW, standingPolicy: { PLACEHOLDER_SIGNED_A6_CAPTURE_STANDING_POLICY_SCHEMA_3: "x" } });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "a6-standing-unit-")));
  roots.push(root);
  const provisioned = provisionA6StandingCredentials({ directory: path.join(root, "standing"), reviewerPrincipalId: draft.roles.reviewerPrincipalId,
    judgePrincipalId: draft.roles.judgePrincipalId, validFrom: at(-2 * HOUR).toISOString(), validUntil: keyUntil });
  const core = await buildA6StandingCore({ policyId: "two-card-standing-test", scopedRun: SCOPED_RUN, policy: draft,
    standingRoleKeys: provisioned.roleKeys, windowStart, windowEnd, maxRenewals });
  const context = (role) => loadA6StandingSigningContext({ role, credentialPath: provisioned.credentialPaths[role],
    trustFilePath: provisioned.trustFilePath, expectedTrustSha256: provisioned.trustStoreSha256, now: NOW });
  return { material, draft, core, provisioned, context, root };
}

async function signAll(f, { now = NOW } = {}) {
  const reviewerAuthorization = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: f.context("reviewer"), now });
  const judgeAuthorization = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "judge", context: f.context("judge"),
    reviewerAuthorization, now });
  return { reviewerAuthorization, judgeAuthorization };
}

describe("A6 capture standing policy: scoped credentials and operator tooling", () => {
  it("the template placeholder is refused when an authority is assembled (the gap this closes)", async () => {
    const { material, draft } = await fixture();
    const core = buildA6AuthorityCore(draft, { now: NOW });
    const reviewer = await createA6RolePacket({ policy: draft, authorityCore: core, role: "reviewer", context: officialContext(draft, material, "reviewer"), now: NOW });
    const judge = await createA6RolePacket({ policy: draft, authorityCore: core, role: "judge", context: officialContext(draft, material, "judge"), reviewerPacket: reviewer, now: NOW });
    await expect(assembleA6AuthorityRequest({ policy: draft, authorityCore: core, reviewerPacket: reviewer, judgePacket: judge, now: NOW }))
      .rejects.toThrow(/a6_standing_invalid/);
  });

  it("provision → core → review → judge → assemble yields a policy the shipped validators accept, and an authority assembles from it", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    const policy = await assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization, judgeAuthorization, now: NOW });
    expect(policy.standingPolicy).toMatchObject({ schemaVersion: 2, ownerPrincipalId: "catalystcash-mac-cycle", ownerEpoch: 1, maxRenewals: 6 });
    expect(policy.standingPolicy.roleKeys.judge.capability).toBe("AUTHORIZE_CAPTURE_STANDING_POLICY");
    expect(policy.standingPolicy.roleKeys.judge.publicKeySpkiBase64).not.toBe(policy.roleKeys.judge.publicKeySpkiBase64);
    await expect(validateA6CaptureStandingPolicy(policy.standingPolicy, { subject: policy, officialRoleKeys: policy.roleKeys, now: NOW })).resolves.toBeTruthy();
    const core = buildA6AuthorityCore(policy, { now: NOW });
    const reviewer = await createA6RolePacket({ policy, authorityCore: core, role: "reviewer", context: officialContext(policy, f.material, "reviewer"), now: NOW });
    const judge = await createA6RolePacket({ policy, authorityCore: core, role: "judge", context: officialContext(policy, f.material, "judge"), reviewerPacket: reviewer, now: NOW });
    const authority = await assembleA6AuthorityRequest({ policy, authorityCore: core, reviewerPacket: reviewer, judgePacket: judge, now: NOW });
    await expect(validateUnsignedA6Authority(authority, policy, { now: NOW })).resolves.toBeTruthy();
  });

  it("signs only with the scoped key the core pins, for its own role, and never with an official-host key", async () => {
    const f = await fixture();
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: f.context("judge"), now: NOW }))
      .rejects.toThrow(/reviewer credential is not the pinned scoped standing key/);
    const official = { role: "reviewer", privateKey: crypto.KeyObject.from(f.material.reviewer.privateKey),
      roleKey: { ...f.core.roleKeys.reviewer, publicKeySpkiBase64: f.draft.roleKeys.reviewer.publicKeySpkiBase64 },
      trustedKey: { capability: "AUTHORIZE_CAPTURE_STANDING_POLICY" } };
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: official, now: NOW }))
      .rejects.toThrow(/not the pinned scoped standing key/);
    const officialCore = { ...f.core, roleKeys: { ...f.core.roleKeys, reviewer: { ...f.core.roleKeys.reviewer, publicKeySpkiBase64: f.draft.roleKeys.reviewer.publicKeySpkiBase64 } } };
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: officialCore, role: "reviewer", context: { ...official, roleKey: officialCore.roleKeys.reviewer }, now: NOW }))
      .rejects.toThrow(/official-host key cannot sign/);
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "judge", context: f.context("judge"), now: NOW }))
      .rejects.toThrow(/reviewer standing authorization does not verify/);
    const { reviewerAuthorization } = await signAll(f);
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: f.context("reviewer"),
      reviewerAuthorization, now: NOW })).rejects.toThrow(/reviewer signs first and alone/);
  });

  it("custody: refuses the wrong role file, an unprotected file, an unpinned trust file and a credential that does not derive its key", async () => {
    const f = await fixture();
    const { credentialPaths, trustFilePath, trustStoreSha256 } = f.provisioned;
    const load = (overrides) => () => loadA6StandingSigningContext({ role: "reviewer", credentialPath: credentialPaths.reviewer, trustFilePath,
      expectedTrustSha256: trustStoreSha256, now: NOW, ...overrides });
    expect(load({})()).toMatchObject({ role: "reviewer" });
    expect(load({ credentialPath: credentialPaths.judge })).toThrow(/PATH_UNSAFE/);
    expect(load({ expectedTrustSha256: "0".repeat(64) })).toThrow(/TRUST_HASH_MISMATCH/);
    expect(load({ now: at(40 * HOUR) })).toThrow(/KEY_NOT_LIVE/);
    fs.chmodSync(credentialPaths.reviewer, 0o644);
    expect(load({})).toThrow(/FILE_UNPROTECTED/);
    fs.chmodSync(credentialPaths.reviewer, 0o600);
    const credential = JSON.parse(fs.readFileSync(credentialPaths.reviewer, "utf8"));
    const foreign = crypto.generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    fs.writeFileSync(credentialPaths.reviewer, JSON.stringify({ ...credential, privateKeyPkcs8Base64: foreign }), { mode: 0o600 });
    expect(load({})).toThrow(/CREDENTIAL_KEY_MISMATCH/);
    expect(() => provisionA6StandingCredentials({ directory: path.join(f.root, "standing"), reviewerPrincipalId: "a", judgePrincipalId: "b",
      validFrom: NOW.toISOString(), validUntil: at(HOUR).toISOString() })).toThrow(/DIRECTORY_EXISTS/);
    expect(() => readStandingTrust(trustFilePath, trustStoreSha256)).not.toThrow();
  });

  it("refuses a judge authorization not bound to the exact reviewer authorization, a forged signature, an edited core and another policy", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    const other = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: f.context("reviewer"), now: NOW });
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization: other, judgeAuthorization, now: NOW }))
      .rejects.toThrow(/judge_not_bound_to_reviewer/);
    const forged = { ...judgeAuthorization, signatureBase64: reviewerAuthorization.signatureBase64 };
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization, judgeAuthorization: forged, now: NOW }))
      .rejects.toThrow(/role_signature_invalid/);
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: { ...f.core, maxRenewals: 99 }, reviewerAuthorization, judgeAuthorization, now: NOW }))
      .rejects.toThrow(/role_binding_invalid/);
    const otherRelease = { ...f.draft, releaseBindingHash: "e".repeat(64), allocation: { ...f.draft.allocation, releaseBindingHash: "e".repeat(64) } };
    await expect(assembleA6StandingPolicy({ policy: otherRelease, core: f.core, reviewerAuthorization, judgeAuthorization, now: NOW }))
      .rejects.toThrow(/binding_mismatch/);
  });

  it("bounds time by the window and the key, defaults expiry to the window end, and the judge countersigns only a currently valid reviewer", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    expect([reviewerAuthorization.expiresAt, judgeAuthorization.expiresAt]).toEqual([f.core.windowEnd, f.core.windowEnd]);
    const short = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: f.context("reviewer"),
      expiresAt: at(HOUR).toISOString(), now: NOW });
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "judge", context: f.context("judge"),
      reviewerAuthorization: short, now: at(2 * HOUR) })).rejects.toThrow(/reviewer standing authorization is not currently valid/);
    const shortJudge = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "judge", context: f.context("judge"),
      reviewerAuthorization: short, now: NOW });
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization: short, judgeAuthorization: shortJudge, now: at(2 * HOUR) }))
      .rejects.toThrow(/refused by the shipped validator \(a6_standing_role_binding_invalid\)/);
    const late = await fixture({ windowStart: at(HOUR).toISOString() });
    await expect(createA6StandingRoleAuthorization({ policy: late.draft, core: late.core, role: "reviewer", context: late.context("reviewer"), now: NOW }))
      .rejects.toThrow(/outside the standing window/);
    const longWindow = await fixture({ windowEnd: at(48 * HOUR).toISOString() });
    await expect(createA6StandingRoleAuthorization({ policy: longWindow.draft, core: longWindow.core, role: "reviewer", context: longWindow.context("reviewer"), now: NOW }))
      .rejects.toThrow(/role key's validity/);
  });

  it("reads the owner only from an exact scoped-run configuration and the keys only from principals of the policy", async () => {
    const f = await fixture();
    const build = (overrides) => buildA6StandingCore({ policyId: "x", scopedRun: SCOPED_RUN, policy: f.draft, standingRoleKeys: f.provisioned.roleKeys,
      windowStart: at(-HOUR).toISOString(), windowEnd: at(HOUR).toISOString(), maxRenewals: 6, ...overrides });
    const { timeoutMs: _missing, ...missing } = SCOPED_RUN;
    for (const bad of [missing, { ...SCOPED_RUN, extra: true }, { ...SCOPED_RUN, type: "scoped-run" }, { ...SCOPED_RUN, owner: "a".repeat(161) }]) {
      await expect(build({ scopedRun: bad })).rejects.toThrow(/scoped-run configuration is invalid/);
    }
    await expect(build({ scopedRun: { ...SCOPED_RUN, owner: "a".repeat(160) } })).resolves.toMatchObject({ ownerPrincipalId: "a".repeat(160) });
    const swapped = { reviewer: f.provisioned.roleKeys.judge, judge: f.provisioned.roleKeys.reviewer };
    await expect(build({ standingRoleKeys: swapped })).rejects.toThrow(/reviewer standing key must belong to the policy's reviewer principal/);
    await expect(build({ maxRenewals: 0 })).rejects.toThrow(/standing core is invalid/);
  });

  it("the CLI provisions, writes the core and the complete policy from protected inputs, write-once", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "a6-standing-cli-")));
    roots.push(dir);
    const put = (name, value) => { const file = path.join(dir, name); fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 }); return file; };
    const provisioned = await runA6AuthorityCli(["standing-provision", "--directory", path.join(dir, "keys"), "--reviewer-principal", "r-principal",
      "--judge-principal", "j-principal", "--valid-from", at(-HOUR).toISOString(), "--valid-until", at(10 * HOUR).toISOString()]);
    expect(provisioned.trustStoreSha256).toMatch(/^[a-f0-9]{64}$/);
    const coreOut = path.join(dir, "standing-core.json");
    await runA6AuthorityCli(["standing-core", "--policy", put("draft.json", f.draft), "--policy-id", "two-card-standing-test",
      "--scoped-run", put("scoped-run.json", SCOPED_RUN), "--standing-trust", f.provisioned.trustFilePath,
      "--standing-trust-sha256", f.provisioned.trustStoreSha256, "--window-start", f.core.windowStart, "--window-end", f.core.windowEnd,
      "--max-renewals", "6", "--output", coreOut]);
    expect(JSON.parse(fs.readFileSync(coreOut, "utf8"))).toEqual(f.core);
    const policyOut = path.join(dir, "issuance-policy.json");
    await runA6AuthorityCli(["standing-assemble", "--policy", path.join(dir, "draft.json"), "--standing-core", coreOut,
      "--reviewer-authorization", put("rev.json", reviewerAuthorization), "--judge-authorization", put("judge.json", judgeAuthorization), "--output", policyOut]);
    expect(JSON.parse(fs.readFileSync(policyOut, "utf8")).standingPolicy.judgeAuthorization).toEqual(judgeAuthorization);
    await expect(runA6AuthorityCli(["standing-core", "--policy", path.join(dir, "draft.json"), "--policy-id", "other", "--scoped-run",
      path.join(dir, "scoped-run.json"), "--standing-trust", f.provisioned.trustFilePath, "--standing-trust-sha256", f.provisioned.trustStoreSha256,
      "--window-start", f.core.windowStart, "--window-end", f.core.windowEnd, "--max-renewals", "6", "--output", coreOut])).rejects.toThrow();
    await expect(runA6AuthorityCli(["standing-core", "--policy", path.join(dir, "draft.json"), "--policy-id", "x", "--scoped-run", path.join(dir, "scoped-run.json"),
      "--standing-trust", f.provisioned.trustFilePath, "--standing-trust-sha256", "0".repeat(64), "--window-start", f.core.windowStart,
      "--window-end", f.core.windowEnd, "--max-renewals", "6", "--output", path.join(dir, "c2.json")])).rejects.toThrow(/TRUST_HASH_MISMATCH/);
  });
});
