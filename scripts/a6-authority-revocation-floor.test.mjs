import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import {
  buildA6AuthorityControlRequest,
} from "./a6-authority-issuance.mjs";
import {
  applyA6AuthorityControl,
  assertA6AuthorityNotRevoked,
  initializeA6AuthorityRevocationFloor,
  loadA6AuthorityRevocationFloor,
} from "./a6-authority-revocation-floor.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import {
  a6UnsignedAuthorityHash,
  verifySignedA6AuthorityControl,
} from "../shared/a6AuthorityRevocation.js";
import {
  makeAuthority,
  makePolicy,
  signingMaterial,
} from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";

async function fixture() {
  const stateRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "a6-floor-test-")));
  fs.chmodSync(stateRoot, 0o700);
  const root = path.join(stateRoot, "a6-authority-revocations");
  const material = await signingMaterial();
  const policy = await makePolicy(material);
  policy.stateRoot = stateRoot;
  const pinnedKeys = { "catalog-p256-2026-07-30": material.appPublicKeySpki };
  const sign = (authority) => signCatalogEnvelope(authority, {
    keyId: "catalog-p256-2026-07-30",
    privateKeyPkcs8: material.appPrivateKeyPkcs8,
  });
  const authority = await sign(await makeAuthority(material, policy));
  await initializeA6AuthorityRevocationFloor({ root, authority });
  return { root, material, policy, pinnedKeys, sign, authority };
}

async function signedControl(fixtureValue, options) {
  const floor = await loadA6AuthorityRevocationFloor(fixtureValue);
  const unsigned = await buildA6AuthorityControlRequest({
    ...fixtureValue,
    floor,
    ...options,
  });
  return fixtureValue.sign(unsigned);
}

describe("A6 protected authority revocation floor", () => {
  it("uses stable unsigned identity across randomized P-256 signatures", async () => {
    const value = await fixture();
    const unsigned = await makeAuthority(value.material, value.policy);
    const first = await value.sign(unsigned);
    const second = await value.sign(unsigned);
    expect(first.signature.value).not.toBe(second.signature.value);
    expect(await a6UnsignedAuthorityHash(first)).toBe(await a6UnsignedAuthorityHash(second));
    expect(first.authorityId).toBe(second.authorityId);
  });

  it("persists terminal revocation across reload and refuses replay or expired use", async () => {
    const value = await fixture();
    const control = await signedControl(value, { authority: value.authority, action: "REVOKE" });
    await expect(applyA6AuthorityControl({ ...value, control })).resolves.toMatchObject({
      sequence: 1,
      action: "REVOKE",
    });
    await expect(assertA6AuthorityNotRevoked(value)).rejects.toThrow("AUTHORITY_REVOKED");
    await expect(applyA6AuthorityControl({ ...value, control })).resolves.toMatchObject({
      sequence: 1,
      action: "REVOKE",
    });
    const reloaded = await loadA6AuthorityRevocationFloor(value);
    expect(reloaded.sequence).toBe(1);
    expect(reloaded.active).toBeNull();
    await expect(verifySignedA6AuthorityControl(control, value.policy, {
      now: new Date(Date.now() + 365 * 24 * 60 * 60_000),
      pinnedKeys: value.pinnedKeys,
    })).resolves.toBe(control);
    await expect(assertA6AuthorityNotRevoked({
      ...value,
      now: new Date(Date.parse(value.authority.validUntil) + 1),
    })).rejects.toThrow("authority_time_invalid");
  });

  it("advances only to the exact valid successor and rejects stale or cross-release controls", async () => {
    const value = await fixture();
    const predecessorHash = await a6UnsignedAuthorityHash(value.authority);
    const successorUnsigned = await makeAuthority(value.material, value.policy, new Date(), {
      authorityEpoch: 2,
      supersedes: {
        authorityId: value.authority.authorityId,
        authorityEpoch: 1,
        unsignedAuthorityHash: predecessorHash,
      },
    });
    const control = await signedControl(value, {
      authority: value.authority,
      action: "SUPERSEDE",
      successorAuthority: successorUnsigned,
    });
    await applyA6AuthorityControl({ ...value, control });
    const successor = await value.sign(successorUnsigned);
    await expect(assertA6AuthorityNotRevoked({ ...value, authority: successor })).resolves.toMatchObject({
      authorityEpoch: 2,
      floorSequence: 1,
    });
    await expect(assertA6AuthorityNotRevoked(value)).rejects.toThrow("AUTHORITY_REVOKED");
    const crossRelease = structuredClone(value.policy);
    crossRelease.releaseBindingHash = "9".repeat(64);
    await expect(verifySignedA6AuthorityControl(control, crossRelease, {
      pinnedKeys: value.pinnedKeys,
    })).rejects.toThrow("control_invalid");
  });

  it("constructs revoke and supersede from an expired but valid signed predecessor", async () => {
    for (const action of ["REVOKE", "SUPERSEDE"]) {
      const value = await fixture();
      const now = new Date(Date.parse(value.authority.validUntil) + 1_000);
      const predecessorHash = await a6UnsignedAuthorityHash(value.authority);
      const successorAuthority = action === "SUPERSEDE"
        ? await makeAuthority(value.material, value.policy, now, { authorityEpoch: 2, supersedes: {
          authorityId: value.authority.authorityId, authorityEpoch: 1,
          unsignedAuthorityHash: predecessorHash,
        } })
        : null;
      const floor = await loadA6AuthorityRevocationFloor({ ...value, now });
      await expect(buildA6AuthorityControlRequest({ ...value, floor, now, action,
        successorAuthority })).resolves.toMatchObject({ action, authorityEpoch: 1 });
    }
  });

  it("fails closed for missing, corrupt, truncated, or partially committed floor state", async () => {
    const missing = await fixture();
    fs.unlinkSync(path.join(missing.root, "genesis.json"));
    await expect(loadA6AuthorityRevocationFloor(missing)).rejects.toThrow();

    const corrupt = await fixture();
    fs.writeFileSync(path.join(corrupt.root, "genesis.json"), "{}\n", { mode: 0o600 });
    await expect(loadA6AuthorityRevocationFloor(corrupt)).rejects.toThrow("GENESIS_INVALID");

    const partial = await fixture();
    const control = await signedControl(partial, { authority: partial.authority, action: "REVOKE" });
    await applyA6AuthorityControl({ ...partial, control });
    fs.unlinkSync(path.join(partial.root, "floor.json"));
    await expect(loadA6AuthorityRevocationFloor(partial)).rejects.toThrow();

    const truncated = await fixture();
    const truncatedControl = await signedControl(truncated, { authority: truncated.authority, action: "REVOKE" });
    await applyA6AuthorityControl({ ...truncated, control: truncatedControl });
    fs.writeFileSync(path.join(truncated.root, "floor.json"), "{\n", { mode: 0o600 });
    await expect(loadA6AuthorityRevocationFloor(truncated)).rejects.toThrow("HEAD_INVALID");
  });

  it("repairs only forward after an event/head crash and a verified dead writer", async () => {
    const value = await fixture();
    const control = await signedControl(value, { authority: value.authority, action: "REVOKE" });
    await expect(applyA6AuthorityControl({ ...value, control, fault: "after-event" }))
      .rejects.toThrow("INJECTED_AFTER_EVENT");
    expect(fs.existsSync(path.join(value.root, "events/control-000000000001.json"))).toBe(true);
    expect(fs.existsSync(path.join(value.root, "floor.json"))).toBe(false);

    const lock = path.join(value.root, ".revocation-floor.lock");
    fs.mkdirSync(lock, { mode: 0o700 });
    fs.writeFileSync(path.join(lock, "owner.json"), JSON.stringify({
      pid: 2_147_483_647,
      token: "00000000-0000-4000-8000-000000000000",
    }) + "\n", { mode: 0o600 });
    await expect(applyA6AuthorityControl({ ...value, control })).resolves.toMatchObject({ sequence: 1 });
    expect((await loadA6AuthorityRevocationFloor(value)).sequence).toBe(1);
  });

  it("recovers an empty first-event directory and never mutates a wrong floor root", async () => {
    const value = await fixture();
    const control = await signedControl(value, { authority: value.authority, action: "REVOKE" });
    await expect(applyA6AuthorityControl({ ...value, control, fault: "before-event" }))
      .rejects.toThrow("INJECTED_BEFORE_EVENT");
    expect((await loadA6AuthorityRevocationFloor(value)).sequence).toBe(0);
    await expect(applyA6AuthorityControl({ ...value, control })).resolves.toMatchObject({ sequence: 1 });

    const wrong = path.join(path.dirname(value.root), "wrong-floor");
    expect(fs.existsSync(wrong)).toBe(false);
    await expect(applyA6AuthorityControl({ ...value, root: wrong, control }))
      .rejects.toThrow("WRONG_FLOOR_ROOT");
    expect(fs.existsSync(wrong)).toBe(false);
  });

  it("recovers a dead runtime admission lock but never breaks a live lock", async () => {
    const value = await fixture();
    const runtime = path.join(path.dirname(value.root), "runtime-floor");
    fs.mkdirSync(runtime, { mode: 0o700 });
    for (const [source, target] of [
      ["scripts/runtime-patches/bounded-executable/revocation-floor.mjs", "a6-authority-revocation-floor.mjs"],
      ["shared/catalogEnvelopeSignature.js", "catalog-envelope-signature.mjs"],
    ]) fs.copyFileSync(source, path.join(runtime, target));
    fs.writeFileSync(path.join(runtime, "catalog-signing-keys.mjs"),
      `export const ACTIVE_CATALOG_SIGNING_KEY_ID = "catalog-p256-2026-07-30";\nexport const PINNED_CATALOG_PUBLIC_KEYS = Object.freeze({ "catalog-p256-2026-07-30": ${JSON.stringify(value.material.appPublicKeySpki)} });\n`);
    const { withA6ActiveAuthority } = await import(pathToFileURL(
      path.join(runtime, "a6-authority-revocation-floor.mjs"),
    ).href);
    const lock = path.join(value.root, ".revocation-floor.lock");
    fs.mkdirSync(lock, { mode: 0o700 });
    fs.writeFileSync(path.join(lock, "owner.json"), JSON.stringify({
      pid: 2_147_483_647,
      token: "00000000-0000-4000-8000-000000000000",
    }) + "\n", { mode: 0o600 });
    expect(withA6ActiveAuthority({ root: value.root, authority: value.authority }, () => "admitted"))
      .toBe("admitted");

    fs.mkdirSync(lock, { mode: 0o700 });
    fs.writeFileSync(path.join(lock, "owner.json"), JSON.stringify({
      pid: process.pid,
      token: "00000000-0000-4000-8000-000000000001",
    }) + "\n", { mode: 0o600 });
    expect(() => withA6ActiveAuthority({ root: value.root, authority: value.authority }, () => null))
      .toThrow("CONCURRENT_CONTROL");
  });

  it("runtime enforces the complete signed control and exact head schema", async () => {
    const value = await fixture();
    const predecessorHash = await a6UnsignedAuthorityHash(value.authority);
    const successorUnsigned = await makeAuthority(value.material, value.policy, new Date(), {
      authorityEpoch: 2,
      supersedes: { authorityId: value.authority.authorityId, authorityEpoch: 1,
        unsignedAuthorityHash: predecessorHash },
    });
    const control = await signedControl(value, { authority: value.authority, action: "SUPERSEDE",
      successorAuthority: successorUnsigned });
    await applyA6AuthorityControl({ ...value, control });
    const successor = await value.sign(successorUnsigned);
    const runtime = path.join(path.dirname(value.root), "runtime-exact-floor");
    fs.mkdirSync(runtime, { mode: 0o700 });
    fs.copyFileSync("scripts/runtime-patches/bounded-executable/revocation-floor.mjs",
      path.join(runtime, "a6-authority-revocation-floor.mjs"));
    fs.copyFileSync("shared/catalogEnvelopeSignature.js", path.join(runtime, "catalog-envelope-signature.mjs"));
    fs.writeFileSync(path.join(runtime, "catalog-signing-keys.mjs"),
      `export const ACTIVE_CATALOG_SIGNING_KEY_ID = "catalog-p256-2026-07-30";\nexport const PINNED_CATALOG_PUBLIC_KEYS = Object.freeze({ "catalog-p256-2026-07-30": ${JSON.stringify(value.material.appPublicKeySpki)} });\n`);
    const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(
      path.join(runtime, "a6-authority-revocation-floor.mjs"),
    ).href);
    expect(verifyA6RuntimeRevocationFloor({ root: value.root, authority: successor }))
      .toMatchObject({ sequence: 1, activeAuthorityId: successor.authorityId });
    const eventFile = path.join(value.root, "events/control-000000000001.json");
    const storedControl = JSON.parse(fs.readFileSync(eventFile));
    for (const signature of [
      { ...storedControl.signature, algorithm: "ECDSA-P256-SHA384" },
      { ...storedControl.signature, extra: true },
      { ...storedControl.signature, value: storedControl.signature.value + "=" },
    ]) {
      fs.writeFileSync(eventFile, JSON.stringify({ ...storedControl, signature }) + "\n", { mode: 0o600 });
      expect(() => verifyA6RuntimeRevocationFloor({ root: value.root, authority: successor }))
        .toThrow("CONTROL_SIGNATURE_INVALID");
    }
    fs.writeFileSync(eventFile, JSON.stringify(storedControl) + "\n", { mode: 0o600 });
    const headFile = path.join(value.root, "floor.json");
    const head = JSON.parse(fs.readFileSync(headFile));
    fs.writeFileSync(headFile, JSON.stringify({ ...head, policyHash: "0".repeat(64) }) + "\n", { mode: 0o600 });
    expect(() => verifyA6RuntimeRevocationFloor({ root: value.root, authority: successor }))
      .toThrow("HEAD_INVALID");
    fs.writeFileSync(headFile, JSON.stringify({ ...head, extra: true }) + "\n", { mode: 0o600 });
    expect(() => verifyA6RuntimeRevocationFloor({ root: value.root, authority: successor }))
      .toThrow("HEAD_INVALID");
  });

  it("runtime refuses a validly signed control that is not yet effective", async () => {
    const value = await fixture();
    const future = new Date(Date.now() + 10 * 60_000);
    const floor = await loadA6AuthorityRevocationFloor({ ...value, now: future });
    const unsigned = await buildA6AuthorityControlRequest({ ...value, floor, now: future,
      authority: value.authority, action: "REVOKE" });
    const control = await value.sign(unsigned);
    await applyA6AuthorityControl({ ...value, control, now: future });
    const runtime = path.join(path.dirname(value.root), "runtime-future-floor");
    fs.mkdirSync(runtime, { mode: 0o700 });
    fs.copyFileSync("scripts/runtime-patches/bounded-executable/revocation-floor.mjs",
      path.join(runtime, "a6-authority-revocation-floor.mjs"));
    fs.copyFileSync("shared/catalogEnvelopeSignature.js", path.join(runtime, "catalog-envelope-signature.mjs"));
    fs.writeFileSync(path.join(runtime, "catalog-signing-keys.mjs"),
      `export const ACTIVE_CATALOG_SIGNING_KEY_ID = "catalog-p256-2026-07-30";\nexport const PINNED_CATALOG_PUBLIC_KEYS = Object.freeze({ "catalog-p256-2026-07-30": ${JSON.stringify(value.material.appPublicKeySpki)} });\n`);
    const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(
      path.join(runtime, "a6-authority-revocation-floor.mjs"),
    ).href);
    expect(() => verifyA6RuntimeRevocationFloor({ root: value.root, authority: value.authority }))
      .toThrow("CONTROL_INVALID");
  });

  it("serializes concurrent control writers and leaves an exact durable chain", async () => {
    const value = await fixture();
    const control = await signedControl(value, { authority: value.authority, action: "REVOKE" });
    const results = await Promise.allSettled([
      applyA6AuthorityControl({ ...value, control }),
      applyA6AuthorityControl({ ...value, control }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await loadA6AuthorityRevocationFloor(value)).sequence).toBe(1);
  });
});
