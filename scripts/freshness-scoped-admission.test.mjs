import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAuthenticatedScopedContext, admitAuthenticatedScopedOccurrence } from "./freshness-scoped-admission.mjs";
import { initializeA6AuthorityRevocationFloor, loadA6AuthorityRevocationFloor, applyA6AuthorityControl } from "./a6-authority-revocation-floor.mjs";
import { buildA6AuthorityControlRequest } from "./a6-authority-issuance.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";
import { signingMaterial, makePolicy, makeAuthority, makeStandingPolicy, signTestStandingPolicy } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
const roots = [], keyId = "catalog-p256-2026-07-30", now = "2026-10-15T14:00:00.000Z";
let f;
const tree = root => fs.readdirSync(root, { recursive: true }).sort().map(name => {
  const file = path.join(root, name), stat = fs.lstatSync(file);
  return [name, stat.mode & 0o777, stat.isFile() ? fs.readFileSync(file).toString("base64") : null];
});
beforeEach(async () => {
  const stateRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "auth-context-TEST-")));
  roots.push(stateRoot); fs.chmodSync(stateRoot, 0o700);
  const material = await signingMaterial(), instant = new Date(now);
  const standingPolicy = await makeStandingPolicy(material, { now: instant });
  const policy = await makePolicy(material, { now: instant, standingPolicy });
  policy.stateRoot = stateRoot; policy.ledgerPath = path.join(stateRoot, "TEST-ledger.jsonl");
  policy.allocation.ledgerPath = policy.ledgerPath;
  policy.standingPolicy = await signTestStandingPolicy(policy, { now: instant });
  const sign = value => signCatalogEnvelope(value, { keyId, privateKeyPkcs8: material.appPrivateKeyPkcs8 });
  const authority = await sign(await makeAuthority(material, policy, instant));
  const floorRoot = path.join(stateRoot, "a6-authority-revocations");
  await initializeA6AuthorityRevocationFloor({ root: floorRoot, authority });
  const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
  const input = { assignment: { selectionHash: policy.selectionHash, cohort }, owner: "controller-owner", ownerEpoch: 1, now,
    trusted: { authority, policy, pinnedKeys: { [keyId]: material.appPublicKeySpki }, floorRoot, cohort } };
  f = { stateRoot, material, sign, floorRoot, input };
});
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
describe("C104 immutable authenticated local context observation, not a production permit", () => {
  it("observes genuine signed local authority and floor with no file or occurrence changes", async () => {
    const before = tree(f.stateRoot), observed = await readAuthenticatedScopedContext(f.input);
    expect(observed).toMatchObject({ type: "authenticated-scoped-local-context", verifiedAt: now,
      floorSequence: 0, floorControlHash: null, authorityHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      executionAuthority: false, claimAllowed: false, workerCurrentnessQualified: false });
    expect(tree(f.stateRoot)).toEqual(before);
    expect(Object.isFrozen(observed.authority.allocation.futureGroupStarts)).toBe(true);
    expect(Object.isFrozen(observed.authority.allocation)).toBe(true);
    expect(() => { observed.authority.allocation.futureGroupStarts[0]++; }).toThrow();
  });
  it("preserves the existing admission return contract over the same authenticated bytes", async () => {
    const observed = await readAuthenticatedScopedContext(f.input);
    expect(await admitAuthenticatedScopedOccurrence(f.input)).toEqual({ authority: observed.authority,
      authorityHash: observed.authorityHash, floorSequence: observed.floorSequence });
  });
  it.each(["owner", "epoch", "selection", "cohort", "trusted-cohort", "policy", "unsigned", "unpinned", "expired"])(
    "refuses %s drift without writing or reconstructing a floor", async kind => {
      const input = structuredClone(f.input);
      if (kind === "owner") input.owner += "-other";
      if (kind === "epoch") input.ownerEpoch++;
      if (kind === "selection") input.assignment.selectionHash = "0".repeat(64);
      if (kind === "cohort") input.assignment.cohort.pop();
      if (kind === "trusted-cohort") input.trusted.cohort.pop();
      if (kind === "policy") input.trusted.policy.selectionHash = "0".repeat(64);
      if (kind === "unsigned") input.trusted.authority.signature.value = "A".repeat(86);
      if (kind === "unpinned") input.trusted.pinnedKeys = {};
      if (kind === "expired") input.now = new Date(Date.parse(input.trusted.authority.validUntil) + 1).toISOString();
      const before = tree(f.stateRoot);
      await expect(readAuthenticatedScopedContext(input)).rejects.toThrow();
      expect(tree(f.stateRoot)).toEqual(before);
    });
  it.each(["getter", "proxy", "sparse", "symbol", "nonplain"])("rejects %s input before any verification or trap", async kind => {
    let input = structuredClone(f.input), calls = 0;
    if (kind === "getter") Object.defineProperty(input.trusted.authority, "selectionHash",
      { enumerable: true, get() { calls++; throw new Error("unexpected getter"); } });
    if (kind === "proxy") input.trusted.authority = new Proxy(input.trusted.authority,
      { ownKeys() { calls++; throw new Error("unexpected trap"); } });
    if (kind === "sparse") delete input.assignment.cohort[0];
    if (kind === "symbol") input.trusted.authority[Symbol("untrusted")] = true;
    if (kind === "nonplain") Object.setPrototypeOf(input.assignment, null);
    await expect(readAuthenticatedScopedContext(input)).rejects.toThrow("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    expect(calls).toBe(0);
  });
  it("later caller mutation during real key import cannot replace the authenticated context", async () => {
    const expectedId = f.input.trusted.authority.authorityId, expectedStarts = f.input.trusted.authority.allocation.futureGroupStarts[0];
    const subtle = globalThis.crypto.subtle, original = subtle.importKey.bind(subtle);
    let changed = false;
    vi.spyOn(subtle, "importKey").mockImplementation(async (...args) => {
      if (!changed) { changed = true; f.input.assignment.selectionHash = "0".repeat(64);
        f.input.trusted.authority.authorityId = "caller-replacement";
        f.input.trusted.authority.allocation.futureGroupStarts[0] = 999; }
      return original(...args);
    });
    const observed = await readAuthenticatedScopedContext(f.input);
    expect(changed).toBe(true); expect(observed.authority.id).toBe(expectedId);
    expect(observed.authority.allocation.futureGroupStarts[0]).toBe(expectedStarts);
  });
  it("invalid captured signature cannot be replaced with a good caller signature during key import", async () => {
    const good = f.input.trusted.authority.signature;
    f.input.trusted.authority.signature = { ...good, value: "A".repeat(86) };
    const subtle = globalThis.crypto.subtle, original = subtle.importKey.bind(subtle);
    vi.spyOn(subtle, "importKey").mockImplementation(async (...args) => {
      f.input.trusted.authority.signature = good; return original(...args);
    });
    await expect(readAuthenticatedScopedContext(f.input)).rejects.toThrow(/signature/);
  });
  it.each(["missing", "malformed", "missing-root"])("a %s local floor refuses without repairing or creating evidence", async kind => {
    const genesis = path.join(f.floorRoot, "genesis.json");
    if (kind === "missing-root") fs.rmSync(f.floorRoot, { recursive: true });
    else if (kind === "missing") fs.unlinkSync(genesis); else fs.writeFileSync(genesis, "{");
    const before = tree(f.stateRoot); await expect(readAuthenticatedScopedContext(f.input)).rejects.toThrow();
    expect(tree(f.stateRoot)).toEqual(before);
  });
  it("a subsequently revoked authority refuses on the next read and leaves the control chain intact", async () => {
    await readAuthenticatedScopedContext(f.input);
    const trusted = f.input.trusted, instant = new Date(now);
    const floor = await loadA6AuthorityRevocationFloor({ root: f.floorRoot, policy: trusted.policy, now: instant, pinnedKeys: trusted.pinnedKeys });
    const unsigned = await buildA6AuthorityControlRequest({ policy: trusted.policy, authority: trusted.authority, floor, action: "REVOKE", now: instant, pinnedKeys: trusted.pinnedKeys });
    const control = await f.sign(unsigned);
    await applyA6AuthorityControl({ root: f.floorRoot, policy: trusted.policy, control, now: instant, pinnedKeys: trusted.pinnedKeys });
    const before = tree(f.stateRoot);
    await expect(readAuthenticatedScopedContext(f.input)).rejects.toThrow("AUTHORITY_REVOKED");
    expect(tree(f.stateRoot)).toEqual(before);
  });

  it("reports the authenticated successor floor control hash without repairing or claiming", async () => {
    const trusted = f.input.trusted, instant = new Date(now);
    const floor = await loadA6AuthorityRevocationFloor({ root: f.floorRoot, policy: trusted.policy, now: instant, pinnedKeys: trusted.pinnedKeys });
    const successor = await makeAuthority(f.material, trusted.policy, instant, { authorityEpoch: 2,
      supersedes: { authorityId: trusted.authority.authorityId, authorityEpoch: 1,
        unsignedAuthorityHash: await a6UnsignedAuthorityHash(trusted.authority) } });
    const unsigned = await buildA6AuthorityControlRequest({ policy: trusted.policy, authority: trusted.authority, floor,
      action: "SUPERSEDE", successorAuthority: successor, now: instant, pinnedKeys: trusted.pinnedKeys });
    await applyA6AuthorityControl({ root: f.floorRoot, policy: trusted.policy, control: await f.sign(unsigned),
      now: instant, pinnedKeys: trusted.pinnedKeys });
    trusted.authority = await f.sign(successor);
    const before = tree(f.stateRoot), observed = await readAuthenticatedScopedContext(f.input);
    const retainedFloor = JSON.parse(fs.readFileSync(path.join(f.floorRoot, "floor.json")));
    expect(observed).toMatchObject({ floorSequence: 1, floorControlHash: retainedFloor.controlHash,
      authority: { epoch: 2 }, executionAuthority: false, claimAllowed: false, workerCurrentnessQualified: false });
    expect(observed.floorControlHash).toMatch(/^[a-f0-9]{64}$/);
    expect(tree(f.stateRoot)).toEqual(before);
  });

  it("a floor root removed during verification is not recreated by the local reader", async () => {
    const subtle = globalThis.crypto.subtle, original = subtle.importKey.bind(subtle);
    let removed = false;
    vi.spyOn(subtle, "importKey").mockImplementation(async (...args) => {
      if (!removed) { removed = true; fs.rmSync(f.floorRoot, { recursive: true }); }
      return original(...args);
    });
    await expect(readAuthenticatedScopedContext(f.input)).rejects.toThrow();
    expect(removed).toBe(true); expect(fs.readdirSync(f.stateRoot)).toEqual([]);
  });
});
