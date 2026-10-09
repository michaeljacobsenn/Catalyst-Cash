import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { authenticateScopedAuthorityPair } from "./test-helpers/scoped-authority-pair.mjs";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { makeAuthority, makePolicy, makeStandingPolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
async function fixture() {
  const harnessRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-pair-")));
  roots.push(harnessRoot);
  const now = new Date(), a = await signingMaterial(), b = await signingMaterial();
  const policy = await makePolicy(a, { standingPolicy: await makeStandingPolicy(a, { now }) });
  policy.stateRoot = path.join(harnessRoot, "admission");
  const executionRoot = path.join(harnessRoot, "execution");
  fs.mkdirSync(policy.stateRoot, { mode: 0o700 }); fs.mkdirSync(executionRoot, { mode: 0o700 });
  const signA = value => signCatalogEnvelope(value, { keyId: "catalog-p256-2026-07-30", privateKeyPkcs8: a.appPrivateKeyPkcs8 });
  const signB = value => signCatalogEnvelope(value, { keyId: "test-execution", privateKeyPkcs8: b.appPrivateKeyPkcs8 });
  const admission = await signA(await makeAuthority(a, policy, now));
  const offlineTransport = { body: "local fixture only", log: path.join(harnessRoot, "dispatch.jsonl") };
  const execution = await signB({ ...admission, mode: "OFFLINE_QUALIFICATION", stateRoot: executionRoot,
    roles: { ...admission.roles, appSignerKeyId: "test-execution" }, offlineTransport, qualificationPublicKey: b.appPublicKeySpki });
  return { input: { admission, execution, policy, admissionKeys: { "catalog-p256-2026-07-30": a.appPublicKeySpki },
    executionKeyId: "test-execution", executionPublicKey: b.appPublicKeySpki, offlineTransport, harnessRoot, now }, signA, signB };
}

describe("paired TEST authority authentication prerequisite (not connected execution proof)", () => {
  it("authenticates independently pinned A/B with exact shared contract and different hashes", async () => {
    const { input } = await fixture();
    const result = await authenticateScopedAuthorityPair(input);
    expect(result).toEqual({ admissionHash: await a6UnsignedAuthorityHash(input.admission), executionHash: await a6UnsignedAuthorityHash(input.execution) });
    expect(result.admissionHash).not.toBe(result.executionHash);
  });
  it("rejects a self-selected B key even with a valid replacement signature", async () => {
    const { input } = await fixture(), replacement = await signingMaterial();
    input.execution = await signCatalogEnvelope({ ...input.execution, qualificationPublicKey: replacement.appPublicKeySpki },
      { keyId: input.executionKeyId, privateKeyPkcs8: replacement.appPrivateKeyPkcs8 });
    await expect(authenticateScopedAuthorityPair(input)).rejects.toThrow("SCOPED_PAIR_OFFLINE_BINDING_REQUIRED");
  });
  it("rejects a B signature from another key while retaining the pinned embedded key", async () => {
    const { input } = await fixture(), replacement = await signingMaterial();
    input.execution = await signCatalogEnvelope(input.execution, { keyId: input.executionKeyId, privateKeyPkcs8: replacement.appPrivateKeyPkcs8 });
    await expect(authenticateScopedAuthorityPair(input)).rejects.toThrow("SCOPED_PAIR_EXECUTION_SIGNATURE_INVALID");
  });
  it("rejects a swapped A pin", async () => {
    const { input } = await fixture(); input.admissionKeys["catalog-p256-2026-07-30"] = input.executionPublicKey;
    await expect(authenticateScopedAuthorityPair(input)).rejects.toThrow("authority_signature_invalid");
  });
  it("rejects otherwise-authentic altered allocation and role authorization", async () => {
    const { input, signB } = await fixture();
    for (const changed of [ { ...input.execution, allocation: { ...input.execution.allocation, futurePilotStarts: 40 } },
      { ...input.execution, roleAuthorizations: { ...input.execution.roleAuthorizations, judge: { ...input.execution.roleAuthorizations.judge, nonce: "replacement-nonce" } } } ]) {
      await expect(authenticateScopedAuthorityPair({ ...input, execution: await signB(changed) })).rejects.toThrow("SCOPED_PAIR_MISMATCH");
    }
  });
  it("rejects missing transport without substituting a live transport", async () => {
    const { input, signB } = await fixture(); input.execution = await signB({ ...input.execution, offlineTransport: null });
    await expect(authenticateScopedAuthorityPair(input)).rejects.toThrow("SCOPED_PAIR_OFFLINE_BINDING_REQUIRED");
  });
  it("rejects equal, nested and escaped state roots even when re-signed", async () => {
    const { input, signB } = await fixture();
    const nested = path.join(input.admission.stateRoot, "nested"); fs.mkdirSync(nested, { mode: 0o700 });
    for (const stateRoot of [input.admission.stateRoot, nested]) {
      await expect(authenticateScopedAuthorityPair({ ...input, execution: await signB({ ...input.execution, stateRoot }) })).rejects.toThrow("SCOPED_PAIR_FLOORS_OVERLAP");
    }
    const stateRoot = path.join(os.homedir(), ".config/catalystcash/catalog-control-v19-identities");
    await expect(authenticateScopedAuthorityPair({ ...input, execution: await signB({ ...input.execution, stateRoot }) })).rejects.toThrow("SCOPED_PAIR_PATH_ESCAPE");
  });
  it("rejects revoked flags on either otherwise-authentic authority", async () => {
    const { input, signA, signB } = await fixture();
    await expect(authenticateScopedAuthorityPair({ ...input, admission: await signA({ ...input.admission, revoked: true }) })).rejects.toThrow("request_invalid");
    await expect(authenticateScopedAuthorityPair({ ...input, execution: await signB({ ...input.execution, revoked: true }) })).rejects.toThrow("SCOPED_PAIR_MISMATCH");
  });
});
