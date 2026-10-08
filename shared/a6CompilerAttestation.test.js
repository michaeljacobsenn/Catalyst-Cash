import { createHash, webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { compilerAttestationHash, compilerAttestationPayload, isApprovedA6ScopeSize, signCompilerAttestation, verifyCompilerAttestation } from "./a6CompilerAttestation.js";
import { A6_PILOT_SCOPES } from "./a6PilotScopes.js";

const H = (digit) => digit.repeat(64);
const at = "2026-09-18T21:00:00.000Z";
const base = () => ({
  type: "a6-compiler-delivery-attestation-v1", compilerKeyId: "test-compiler-p256", authorityId: "authority-test-1", authorityEpoch: 1,
  appSnapshotCommit: "a".repeat(40), nativeReleaseId: "release-test-1", runtimeRootHash: H("1"), baselineHash: H("4"), evidenceHash: H("5"), envelopeHash: H("2"), outcomesHash: H("3"),
  recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount: 8, selectedDebtRecordCount: 2, unavailableRecordCount: 331,
  occurrence: "daily:2026-09-18", destination: "isolated-pilot", sequence: 1, predecessorHash: null, compiledAt: at, expiresAt: "2026-09-18T21:05:00.000Z",
});

describe("a6 compiler delivery attestation", () => {
  it("verifies unchanged v1 signed bytes produced by the pre-repair implementation", async () => {
    // Original module SHA256 0656132c854475f9ace19a0846ae5d4a315caca1d50e6996675bb7b68872a555.
    // Disposable key: only its public key and signature are retained.
    const signed = { ...base(), signature: "Ihx4R9NK2G5jB6f8s4LSlroI_jdqwXnTvwbOyb93Ln0ytH0YU4hWVMBfzQPFjm-nvqqv-W7aKSJjtGzV_1oV3Q" };
    expect(createHash("sha256").update(compilerAttestationPayload(signed)).digest("hex"))
      .toBe("37b8adb2050ef62687bcd387760174f089a8a8243a7f53c8a47addce803556cd");
    await expect(verifyCompilerAttestation(signed, {
      publicKeySpkiBase64Url: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEaL_Vq4hF3Rt4Y-B25GOhv8wPTQlnLerzODLcEnCDoe28syrsF6mmLsQ3kRttic_MKiLj07Gk2laZI1xMK7c2QQ",
      subtle: webcrypto.subtle, now: new Date(at),
    })).resolves.toEqual(signed);
  });

  it("binds the complete 339/ten/mixed compiler result and detects alteration", async () => {
    const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const privateKeyPkcs8Base64Url = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
    const publicKeySpkiBase64Url = Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
    const signed = await signCompilerAttestation(base(), { privateKeyPkcs8Base64Url, subtle: webcrypto.subtle });
    await expect(verifyCompilerAttestation(signed, { publicKeySpkiBase64Url, subtle: webcrypto.subtle, now: new Date(at), binding: { destination: "isolated-pilot", occurrence: "daily:2026-09-18" } })).resolves.toMatchObject({ eligibleRecordCount: 8, selectedDebtRecordCount: 2 });
    await expect(verifyCompilerAttestation({ ...signed, eligibleRecordCount: 7 }, { publicKeySpkiBase64Url, subtle: webcrypto.subtle, now: new Date(at) })).rejects.toThrow("a6_compiler_attestation_invalid");
    await expect(verifyCompilerAttestation(signed, { publicKeySpkiBase64Url, subtle: webcrypto.subtle, now: new Date("2026-09-18T21:05:00.000Z") })).rejects.toThrow("a6_compiler_attestation_expired");
  });
  it("makes predecessor and sequence part of the signed replay chain", async () => {
    const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const privateKeyPkcs8Base64Url = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
    const publicKeySpkiBase64Url = Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
    const signed = await signCompilerAttestation({ ...base(), sequence: 2, predecessorHash: H("9") }, { privateKeyPkcs8Base64Url, subtle: webcrypto.subtle });
    const digest = await compilerAttestationHash(signed, { subtle: webcrypto.subtle });
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    await expect(verifyCompilerAttestation({ ...signed, predecessorHash: H("8") }, { publicKeySpkiBase64Url, subtle: webcrypto.subtle, now: new Date(at) })).rejects.toThrow("a6_compiler_attestation_signature_invalid");
  });
});

// The attestation module states the approved scope sizes itself (so the app bundle does not carry the scope table); it
// must accept exactly the sizes of the approved scopes, no more and no fewer.
describe("approved scope sizes", () => {
  it("are exactly the approved scopes' sizes", () => {
    const sizes = new Set(Object.values(A6_PILOT_SCOPES).map((scope) => scope.recordIds.length));
    for (let count = 0; count <= 339; count += 1) expect(isApprovedA6ScopeSize(count), String(count)).toBe(sizes.has(count));
    expect(isApprovedA6ScopeSize("10")).toBe(false);
  });
});
