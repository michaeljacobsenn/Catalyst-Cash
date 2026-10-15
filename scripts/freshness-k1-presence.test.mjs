import crypto from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { K1_TOUCHID_KEY_ID, validateK1PresenceChallenge, k1PresencePayload,
  inspectK1PresenceSignature, inspectProductionK1Route } from "./freshness-k1-presence.mjs";

const challenge = () => ({ schemaVersion: 1, type: "pilot-k1-presence-challenge",
  purpose: "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS", signingPath: "K1_SUPERVISED",
  scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", civilDate: "2026-10-14",
  ownerPrincipalId: "TEST-presence-owner", ownerEpoch: 1, configSha256: "a".repeat(64),
  stageDigest: "b".repeat(64), manifestDigest: "c".repeat(64), tupleDigest: "d".repeat(64),
  authorityDigest: "e".repeat(64), floorDigest: "f".repeat(64), sourceWindowDigest: "0".repeat(64),
  nonce: "1".repeat(64), appSnapshotCommit: "2".repeat(40), implementationCommit: "3".repeat(40),
  issuedAt: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-14T13:20:00.000Z" });
const now = new Date("2026-10-14T13:01:00.000Z");
async function signed(overrides = {}) {
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pin = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
  const expectedChallenge = { ...challenge(), ...overrides };
  const receipt = await signCatalogEnvelope(expectedChallenge, { privateKeyPkcs8, keyId: K1_TOUCHID_KEY_ID });
  return { expectedChallenge, receipt, pinnedKeys: { [K1_TOUCHID_KEY_ID]: pin }, now };
}
describe("inactive K1 Touch ID challenge foundation", () => {
  it("preserves exact immutable flat binding and fixed human-specific signature domain", () => {
    const value = challenge(), validated = validateK1PresenceChallenge(value, now);
    expect(validated).toEqual(value); expect(Object.isFrozen(validated)).toBe(true);
    value.tupleDigest = "9".repeat(64); expect(validated.tupleDigest).toBe("d".repeat(64));
    expect(k1PresencePayload(validated)).toMatch(/^CatalystCash\/catalog-envelope\/v1\nECDSA-P256-SHA256\ncatalystcash-k1-touchid-v1\n\{/);
  });
  it.each(["purpose", "type", "signingPath", "scope"])("refuses wrong domain field %s", field => {
    expect(() => validateK1PresenceChallenge({ ...challenge(), [field]: "OTHER" }, now)).toThrow("K1_DOMAIN");
  });
  it("refuses extra/missing/symbol/accessor/nonplain fields without invoking getters", () => {
    const extra = { ...challenge(), approved: true }, missing = challenge(); delete missing.nonce;
    const symbol = { ...challenge(), [Symbol("authority")]: true };
    let calls = 0; const getter = challenge();
    Object.defineProperty(getter, "tupleDigest", { enumerable: true, get() { calls += 1; return "a".repeat(64); } });
    for (const input of [extra, missing, symbol, getter, Object.assign(Object.create(null), challenge())])
      expect(() => validateK1PresenceChallenge(input, now)).toThrow("K1_CHALLENGE_SHAPE");
    expect(calls).toBe(0);
  });
  it.each([
    ["nonce", "a".repeat(63)], ["authorityDigest", "A".repeat(64)], ["appSnapshotCommit", "a".repeat(39)],
    ["ownerPrincipalId", "owner\\newline"], ["ownerEpoch", true], ["ownerEpoch", 2147483648],
  ])("refuses invalid exact binding %s=%s", (field, value) => {
    expect(() => validateK1PresenceChallenge({ ...challenge(), [field]: value }, now)).toThrow();
  });
  it.each([
    ["2026-10-14T13:00:00.000Z", "2026-10-14T13:00:00.000Z"],
    ["2026-10-14T13:00:00.000Z", "2026-10-14T13:30:00.001Z"],
    ["2026-10-14T12:59:59.999Z", "2026-10-14T13:20:00.000Z"],
    ["2026-10-15T03:50:00.000Z", "2026-10-15T04:10:00.000Z"],
    ["2026-10-14T13:00:00Z", "2026-10-14T13:20:00.000Z"],
  ])("refuses non-today/same-day or overlong interval %s/%s", (issuedAt, expiresAt) => {
    expect(() => validateK1PresenceChallenge({ ...challenge(), issuedAt, expiresAt }, now)).toThrow();
  });
  it.each(["2026-10-14T12:59:59.999Z", "2026-10-14T13:20:00.000Z", "2026-10-15T13:01:00.000Z"])(
    "refuses not-current clock %s", clock => {
      expect(() => validateK1PresenceChallenge(challenge(), new Date(clock))).toThrow("K1_NOT_CURRENT_TODAY");
    });
  it("validates EST/EDT today boundaries without historical catch-up", () => {
    for (const [civilDate, issuedAt] of [["2026-01-14", "2026-01-14T14:00:00.000Z"],
      ["2026-07-14", "2026-07-14T13:00:00.000Z"]]) {
      const expiresAt = new Date(Date.parse(issuedAt) + 1200000).toISOString();
      expect(validateK1PresenceChallenge({ ...challenge(), civilDate, issuedAt, expiresAt }, new Date(issuedAt)).civilDate).toBe(civilDate);
    }
    expect(() => validateK1PresenceChallenge(challenge(), new Date(NaN))).toThrow("K1_CLOCK");
  });
  it("inspects TEST-key cryptographic match while refusing all presence/claim authority", async () => {
    const input = await signed(), result = await inspectK1PresenceSignature(input);
    expect(result.valid).toBe(true); expect(result.executionAuthority).toBe(false);
    expect(result.humanPresenceQualified).toBe(false); expect(result.claimAllowed).toBe(false);
    const copy = await inspectK1PresenceSignature({ ...input, receipt: JSON.parse(JSON.stringify(input.receipt)) });
    expect(copy.valid).toBe(true); expect(copy.claimAllowed).toBe(false);
  });
  it("refuses changed tuple/nonce/key/domain and missing actual inspection clock", async () => {
    const input = await signed();
    for (const field of ["tupleDigest", "nonce", "sourceWindowDigest", "floorDigest"])
      await expect(inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt, [field]: "9".repeat(64) } })).rejects.toThrow("K1_RECEIPT_BINDING");
    await expect(inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt,
      signature: { ...input.receipt.signature, keyId: "other-key" } } })).rejects.toThrow("K1_RECEIPT_BINDING");
    await expect(inspectK1PresenceSignature({ ...input, now: null })).rejects.toThrow("K1_CLOCK");
    await expect(inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt, approved: true } })).rejects.toThrow("K1_CHALLENGE_SHAPE");
  });
  it("refuses invalid or unpinned signature without granting even a claim", async () => {
    const input = await signed();
    const missing = await inspectK1PresenceSignature({ ...input, pinnedKeys: {} });
    const broken = await inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt,
      signature: { ...input.receipt.signature, value: "A".repeat(86) } } });
    expect(missing.valid).toBe(false); expect(broken.valid).toBe(false);
    expect(missing.claimAllowed).toBe(false); expect(broken.executionAuthority).toBe(false);
  });
  it("genuine A/B receipt substitution during key import cannot validate the wrong challenge", async () => {
    const inputA = await signed(), inputB = await signed({ floorDigest: "4".repeat(64) });
    const mutable = { ...inputA.receipt, signature: { ...inputB.receipt.signature } };
    const subtle = globalThis.crypto.subtle, originalImport = subtle.importKey.bind(subtle);
    let imports = 0;
    const spy = vi.spyOn(subtle, "importKey").mockImplementation((...args) => {
      imports++; Object.assign(mutable, inputB.receipt); return originalImport(...args);
    });
    let result;
    try { result = await inspectK1PresenceSignature({ ...inputA, receipt: mutable, pinnedKeys: inputB.pinnedKeys }); }
    finally { spy.mockRestore(); }
    expect(imports).toBe(1); expect(mutable.floorDigest).toBe(inputB.expectedChallenge.floorDigest);
    expect(result).toMatchObject({ valid: false, executionAuthority: false, humanPresenceQualified: false, claimAllowed: false });
    expect(await inspectK1PresenceSignature(inputB)).toMatchObject({ valid: true, claimAllowed: false });
  });
  it("flat challenge and receipt snapshots read data descriptors rather than Proxy get traps", async () => {
    const input = await signed(); let reads = 0;
    const trap = value => new Proxy(value, { get() { reads++; throw new Error("get trap must not execute"); } });
    expect(validateK1PresenceChallenge(trap(input.expectedChallenge), now)).toEqual(input.expectedChallenge);
    const receipt = trap({ ...input.receipt, signature: trap(input.receipt.signature) });
    expect(await inspectK1PresenceSignature({ ...input, receipt, expectedChallenge: trap(input.expectedChallenge) }))
      .toMatchObject({ valid: true, claimAllowed: false, humanPresenceQualified: false });
    expect(reads).toBe(0);
  });
  it("production empty pins HOLD without invoking native helper or claiming", () => {
    expect(inspectProductionK1Route()).toMatchObject({ status: "HOLD", code: 78, pinnedHumanKeys: 0,
      executionAuthority: false, claimAllowed: false, nativeHelperInvoked: false });
  });

  it("schema2 includes the complete-context digest in the immutable signed challenge", async () => {
    const input = await signed({ schemaVersion: 2, contextDigest: "4".repeat(64) });
    const validated = validateK1PresenceChallenge(input.expectedChallenge, now);
    expect(validated.contextDigest).toBe("4".repeat(64));
    expect(k1PresencePayload(validated)).toContain('"contextDigest":"' + "4".repeat(64) + '"');
    expect(await inspectK1PresenceSignature(input)).toMatchObject({ valid: true, executionAuthority: false,
      humanPresenceQualified: false, claimAllowed: false });
  });
  it.each(["missing", "short", "uppercase", "extra-legacy", "wrong-version"])("refuses schema2 context %s", kind => {
    const input = { ...challenge(), schemaVersion: 2, contextDigest: "4".repeat(64) };
    if (kind === "missing") delete input.contextDigest;
    if (kind === "short") input.contextDigest = "4".repeat(63);
    if (kind === "uppercase") input.contextDigest = "A".repeat(64);
    if (kind === "extra-legacy") input.schemaVersion = 1;
    if (kind === "wrong-version") input.schemaVersion = 3;
    expect(() => validateK1PresenceChallenge(input, now)).toThrow();
  });
  it("context and version changes cannot reuse a valid signed receipt", async () => {
    const input = await signed({ schemaVersion: 2, contextDigest: "4".repeat(64) });
    await expect(inspectK1PresenceSignature({ ...input,
      expectedChallenge: { ...input.expectedChallenge, contextDigest: "5".repeat(64) } })).rejects.toThrow("K1_RECEIPT_BINDING");
    const legacy = await signed();
    await expect(inspectK1PresenceSignature({ ...input, receipt: legacy.receipt })).rejects.toThrow("K1_RECEIPT_BINDING");
    const changedReceipt = { ...input.receipt, contextDigest: "5".repeat(64) };
    expect(await inspectK1PresenceSignature({ ...input, expectedChallenge: { ...input.expectedChallenge, contextDigest: "5".repeat(64) },
      receipt: changedReceipt })).toMatchObject({ valid: false, claimAllowed: false });
  });
});
