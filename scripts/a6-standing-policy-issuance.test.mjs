import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { validateUnsignedA6Authority } from "../shared/a6BoundedPilotAuthority.js";
import { validateA6CaptureStandingPolicy } from "../shared/a6CaptureStandingPolicy.js";
import { makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { runA6AuthorityCli } from "./a6-authority-cli.mjs";
import { assembleA6AuthorityRequest, buildA6AuthorityCore, createA6RolePacket } from "./a6-authority-issuance.mjs";
import { assembleA6StandingPolicy, buildA6StandingCore, createA6StandingRoleAuthorization } from "./a6-standing-policy-issuance.mjs";

const NOW = new Date();
const at = (ms) => new Date(NOW.getTime() + ms);
const HOUR = 3_600_000;
const SCOPED_RUN = { schemaVersion: 1, type: "production-scoped-run", maintenanceRoot: "/tmp/m", owner: "catalystcash-mac-cycle", epoch: 1,
  policyFile: "/tmp/p.json", nativeReleaseDirectory: "/tmp/n", endpoint: "https://api.catalystcash.app/x", reportCredentialRef: "keychain:x", timeoutMs: 30_000 };

// A TEST role context in the exact shape the runtime's role tooling returns, for the policy's key.
function contextFor(policy, material, role) {
  const key = policy.roleKeys[role];
  return {
    privateKey: crypto.KeyObject.from(material[role].privateKey),
    trustStore: { canonicalHash: key.trustStoreSha256 },
    trustedKey: { credentialId: key.credentialId, principalId: key.principalId, publicKey: crypto.KeyObject.from(material[role].publicKey),
      validFromMs: Date.parse(key.validFrom), validUntilMs: Date.parse(key.validUntil) },
  };
}

async function fixture({ windowStart = at(-HOUR).toISOString(), windowEnd = at(20 * HOUR).toISOString(), maxRenewals = 6 } = {}) {
  const material = await signingMaterial();
  const draft = await makePolicy(material, { now: NOW, standingPolicy: { PLACEHOLDER_SIGNED_A6_CAPTURE_STANDING_POLICY_SCHEMA_3: "x" } });
  const core = buildA6StandingCore({ policyId: "two-card-standing-test", scopedRun: SCOPED_RUN, windowStart, windowEnd, maxRenewals });
  return { material, draft, core };
}

async function signAll({ material, draft, core }) {
  const reviewerAuthorization = await createA6StandingRoleAuthorization({ policy: draft, core, role: "reviewer", context: contextFor(draft, material, "reviewer"), now: NOW });
  const judgeAuthorization = await createA6StandingRoleAuthorization({ policy: draft, core, role: "judge", context: contextFor(draft, material, "judge"),
    reviewerAuthorization, now: NOW });
  return { reviewerAuthorization, judgeAuthorization };
}

describe("A6 capture standing policy: production operator tooling", () => {
  it("the placeholder the templates carry is refused when an authority is assembled (the gap this closes)", async () => {
    const { material, draft } = await fixture();
    const core = buildA6AuthorityCore(draft, { now: NOW });
    const reviewer = await createA6RolePacket({ policy: draft, authorityCore: core, role: "reviewer", context: contextFor(draft, material, "reviewer"), now: NOW });
    const judge = await createA6RolePacket({ policy: draft, authorityCore: core, role: "judge", context: contextFor(draft, material, "judge"), reviewerPacket: reviewer, now: NOW });
    await expect(assembleA6AuthorityRequest({ policy: draft, authorityCore: core, reviewerPacket: reviewer, judgePacket: judge, now: NOW }))
      .rejects.toThrow(/a6_standing_invalid/);
  });

  it("core → review → judge → assemble yields a policy the shipped validators accept, and an authority assembles from it", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    const policy = await assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization, judgeAuthorization, now: NOW });
    expect(policy.standingPolicy).toMatchObject({ ownerPrincipalId: "catalystcash-mac-cycle", ownerEpoch: 1, maxRenewals: 6 });
    await expect(validateA6CaptureStandingPolicy(policy.standingPolicy, { roleKeys: policy.roleKeys, now: NOW })).resolves.toBeTruthy();
    expect(judgeAuthorization.nonce).toBe(Buffer.from(crypto.createHash("sha256")
      .update(JSON.stringify(Object.fromEntries(Object.entries(reviewerAuthorization).sort(([a], [b]) => a.localeCompare(b))))).digest("hex"), "hex").toString("base64url"));
    const core = buildA6AuthorityCore(policy, { now: NOW });
    const reviewer = await createA6RolePacket({ policy, authorityCore: core, role: "reviewer", context: contextFor(policy, f.material, "reviewer"), now: NOW });
    const judge = await createA6RolePacket({ policy, authorityCore: core, role: "judge", context: contextFor(policy, f.material, "judge"), reviewerPacket: reviewer, now: NOW });
    const authority = await assembleA6AuthorityRequest({ policy, authorityCore: core, reviewerPacket: reviewer, judgePacket: judge, now: NOW });
    await expect(validateUnsignedA6Authority(authority, policy, { now: NOW })).resolves.toBeTruthy();
  });

  it("keeps the roles separate: a judge needs the verified reviewer authorization, and neither role can sign with the other's credential", async () => {
    const f = await fixture();
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "judge", context: contextFor(f.draft, f.material, "judge"), now: NOW }))
      .rejects.toThrow(/reviewer standing authorization does not verify/);
    const wrong = { ...contextFor(f.draft, f.material, "judge"), trustedKey: contextFor(f.draft, f.material, "judge").trustedKey };
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: wrong, now: NOW }))
      .rejects.toThrow(/credential differs from the exact policy trust-store binding/);
    const { reviewerAuthorization } = await signAll(f);
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: contextFor(f.draft, f.material, "reviewer"),
      reviewerAuthorization, now: NOW })).rejects.toThrow(/reviewer signs first and alone/);
    const shared = { ...f.draft, roleKeys: { ...f.draft.roleKeys, judge: { ...f.draft.roleKeys.reviewer } } };
    await expect(createA6StandingRoleAuthorization({ policy: shared, core: f.core, role: "reviewer", context: contextFor(shared, f.material, "reviewer"), now: NOW }))
      .rejects.toThrow(/role_key_invalid|distinct credentials/);
  });

  it("refuses a judge authorization not bound to the exact reviewer authorization, a forged signature and an edited core", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    const other = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: contextFor(f.draft, f.material, "reviewer"), now: NOW });
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization: other, judgeAuthorization, now: NOW }))
      .rejects.toThrow(/not bound to the exact reviewer authorization/);
    const forged = { ...judgeAuthorization, signatureBase64: reviewerAuthorization.signatureBase64 };
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization, judgeAuthorization: forged, now: NOW }))
      .rejects.toThrow(/judge standing authorization does not verify/);
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: { ...f.core, maxRenewals: 99 }, reviewerAuthorization, judgeAuthorization, now: NOW }))
      .rejects.toThrow(/reviewer standing authorization does not verify/);
  });

  it("bounds authorization time by the standing window and the role key, and refuses malformed terms", async () => {
    const f = await fixture({ windowStart: at(HOUR).toISOString() });
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer", context: contextFor(f.draft, f.material, "reviewer"), now: NOW }))
      .rejects.toThrow(/outside the standing window/);
    const g = await fixture({ windowEnd: at(48 * HOUR).toISOString() });
    await expect(createA6StandingRoleAuthorization({ policy: g.draft, core: g.core, role: "reviewer", context: contextFor(g.draft, g.material, "reviewer"), now: NOW }))
      .rejects.toThrow(/role key's validity/);
    await expect(createA6StandingRoleAuthorization({ policy: g.draft, core: g.core, role: "reviewer", context: contextFor(g.draft, g.material, "reviewer"),
      expiresAt: at(10 * HOUR).toISOString(), now: NOW })).resolves.toMatchObject({ expiresAt: at(10 * HOUR).toISOString() });
    expect(() => buildA6StandingCore({ policyId: "x", scopedRun: { ...SCOPED_RUN, epoch: 0 }, windowStart: f.core.windowStart, windowEnd: f.core.windowEnd, maxRenewals: 6 }))
      .toThrow(/scoped-run configuration is invalid/);
    expect(() => buildA6StandingCore({ policyId: "x", scopedRun: SCOPED_RUN, windowStart: f.core.windowEnd, windowEnd: f.core.windowStart, maxRenewals: 6 }))
      .toThrow(/standing window is invalid/);
    expect(() => buildA6StandingCore({ policyId: "x", scopedRun: SCOPED_RUN, windowStart: f.core.windowStart, windowEnd: f.core.windowEnd, maxRenewals: 0 }))
      .toThrow(/standing core is invalid/);
    const legacy = { ...f.draft, schemaVersion: 1 };
    delete legacy.standingPolicy; delete legacy.allocation;
    await expect(createA6StandingRoleAuthorization({ policy: legacy, core: f.core, role: "reviewer", context: contextFor(f.draft, f.material, "reviewer"), now: NOW }))
      .rejects.toThrow();
  });

  it("defaults each authorization's expiry to the window end, so nothing lapses before the last day", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    expect([reviewerAuthorization.expiresAt, judgeAuthorization.expiresAt]).toEqual([f.core.windowEnd, f.core.windowEnd]);
  });

  it("assemble defers to the shipped validator: an authorization that has expired by assembly is refused", async () => {
    const f = await fixture();
    const reviewerAuthorization = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "reviewer",
      context: contextFor(f.draft, f.material, "reviewer"), expiresAt: at(HOUR).toISOString(), now: NOW });
    const judgeAuthorization = await createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "judge",
      context: contextFor(f.draft, f.material, "judge"), reviewerAuthorization, now: NOW });
    await expect(assembleA6StandingPolicy({ policy: f.draft, core: f.core, reviewerAuthorization, judgeAuthorization, now: at(2 * HOUR) }))
      .rejects.toThrow(/refused by the shipped validator \(a6_standing_role_binding_invalid\)/);
    // And the judge will not countersign a reviewer authorization that is no longer valid.
    await expect(createA6StandingRoleAuthorization({ policy: f.draft, core: f.core, role: "judge", context: contextFor(f.draft, f.material, "judge"),
      reviewerAuthorization, now: at(2 * HOUR) })).rejects.toThrow(/reviewer standing authorization is not currently valid/);
  });

  it("reads the owner only from an exact scoped-run configuration, under the bridge's own owner rule", () => {
    const build = (scopedRun) => buildA6StandingCore({ policyId: "x", scopedRun, windowStart: at(-HOUR).toISOString(), windowEnd: at(HOUR).toISOString(), maxRenewals: 6 });
    const { timeoutMs: _missing, ...missing } = SCOPED_RUN;
    for (const bad of [missing, { ...SCOPED_RUN, extra: true }, { ...SCOPED_RUN, type: "scoped-run" }, { ...SCOPED_RUN, owner: "a".repeat(161) }]) {
      expect(() => build(bad)).toThrow(/scoped-run configuration is invalid/);
    }
    expect(build({ ...SCOPED_RUN, owner: "a".repeat(160) }).ownerPrincipalId).toHaveLength(160);
  });

  it("the CLI writes the core from a protected scoped-run file and the complete policy from protected inputs, write-once", async () => {
    const f = await fixture();
    const { reviewerAuthorization, judgeAuthorization } = await signAll(f);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "a6-standing-cli-")));
    const put = (name, value) => { const file = path.join(dir, name); fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 }); return file; };
    const scopedRun = put("scoped-run.json", SCOPED_RUN);
    const coreOut = path.join(dir, "standing-core.json");
    await runA6AuthorityCli(["standing-core", "--policy-id", "two-card-standing-test", "--scoped-run", scopedRun,
      "--window-start", f.core.windowStart, "--window-end", f.core.windowEnd, "--max-renewals", "6", "--output", coreOut]);
    expect(JSON.parse(fs.readFileSync(coreOut, "utf8"))).toEqual(f.core);
    expect(fs.statSync(coreOut).mode & 0o777).toBe(0o600);
    const policyOut = path.join(dir, "issuance-policy.json");
    await runA6AuthorityCli(["standing-assemble", "--policy", put("draft.json", f.draft), "--standing-core", coreOut,
      "--reviewer-authorization", put("rev.json", reviewerAuthorization), "--judge-authorization", put("judge.json", judgeAuthorization), "--output", policyOut]);
    expect(JSON.parse(fs.readFileSync(policyOut, "utf8")).standingPolicy.judgeAuthorization).toEqual(judgeAuthorization);
    await expect(runA6AuthorityCli(["standing-core", "--policy-id", "other", "--scoped-run", scopedRun,
      "--window-start", f.core.windowStart, "--window-end", f.core.windowEnd, "--max-renewals", "6", "--output", coreOut])).rejects.toThrow();
    fs.chmodSync(scopedRun, 0o644);
    await expect(runA6AuthorityCli(["standing-core", "--policy-id", "x", "--scoped-run", scopedRun, "--window-start", f.core.windowStart,
      "--window-end", f.core.windowEnd, "--max-renewals", "6", "--output", path.join(dir, "c2.json")])).rejects.toThrow(/protected regular file/);
    await expect(runA6AuthorityCli(["standing-review", "--policy", put("d2.json", f.draft), "--standing-core", coreOut, "--credential", "/x",
      "--output", path.join(dir, "r.json")])).rejects.toThrow(/missing --runtime/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
