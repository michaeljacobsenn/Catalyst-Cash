import { webcrypto } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { compilerAttestationHash, signCompilerAttestation } from "../../../shared/a6CompilerAttestation.js";
import { A6_ISOLATED_PILOT_CACHE_KEY, applyCachedIsolatedPilotDelivery, applyIsolatedPilotDelivery, rollbackIsolatedPilotDelivery, validateIsolatedPilotDelivery } from "./a6IsolatedPilotDelivery.js";

const hash = (digit) => digit.repeat(64);
const now = new Date("2026-09-18T21:00:00.000Z");

async function fixture() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8Base64Url = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const publicKeySpkiBase64Url = Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
  const envelope = { release: "isolated", REWARDS_EVIDENCE: { receipt: "fixture" } };
  const attestation = await signCompilerAttestation({
    type: "a6-compiler-delivery-attestation-v1", compilerKeyId: "test-key", authorityId: "test-authority", authorityEpoch: 1,
    appSnapshotCommit: "a".repeat(40), nativeReleaseId: "test-release", runtimeRootHash: hash("1"), baselineHash: hash("4"), evidenceHash: await compilerAttestationHash(envelope.REWARDS_EVIDENCE, { subtle: webcrypto.subtle }), envelopeHash: await compilerAttestationHash(envelope, { subtle: webcrypto.subtle }), outcomesHash: hash("2"),
    recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount: 8, selectedDebtRecordCount: 2, unavailableRecordCount: 331,
    occurrence: "daily:2026-09-18", destination: "pilot", sequence: 1, predecessorHash: null, compiledAt: now.toISOString(), expiresAt: "2026-09-18T21:05:00.000Z",
  }, { privateKeyPkcs8Base64Url, subtle: webcrypto.subtle });
  return { delivery: { attestation, envelope }, options: { now, subtle: webcrypto.subtle, compilerAttestation: { publicKeySpkiBase64Url, binding: { compilerKeyId: "test-key", authorityId: "test-authority", authorityEpoch: 1, appSnapshotCommit: "a".repeat(40), runtimeRootHash: hash("1"), baselineHash: hash("4"), nativeReleaseId: "test-release", destination: "pilot" } }, verifyEnvelope: async () => ({ valid: true }) } };
}

describe("isolated compiler pilot OTA delivery", () => {
  it("withholds tampering and expiry before it invokes the existing OTA application path", async () => {
    const { delivery, options } = await fixture();
    const applyEnvelope = async () => ({ accepted: true });
    await expect(validateIsolatedPilotDelivery({ ...delivery, envelope: { ...delivery.envelope, release: "tampered" } }, options)).resolves.toMatchObject({ valid: false, reason: "a6_isolated_pilot_attestation_binding_mismatch" });
    await expect(validateIsolatedPilotDelivery(delivery, { ...options, now: new Date("2026-09-18T21:05:00.000Z") })).resolves.toMatchObject({ valid: false, reason: "a6_compiler_attestation_expired" });
    await expect(applyIsolatedPilotDelivery({ ...delivery, envelope: { ...delivery.envelope, release: "tampered" } }, { ...options, applyEnvelope })).resolves.toMatchObject({ accepted: false });
  });
  it("does not let an injected application stub manufacture an isolated cache", async () => {
    const { delivery, options } = await fixture();
    const values = new Map();
    const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    const applyEnvelope = async () => ({ accepted: true, admission: "ADMITTED" });
    await expect(applyIsolatedPilotDelivery(delivery, { ...options, storage, applyEnvelope })).resolves.toMatchObject({ accepted: true });
    expect(storage.getItem(A6_ISOLATED_PILOT_CACHE_KEY)).toBeNull();
    await expect(applyCachedIsolatedPilotDelivery({ ...options, storage, applyEnvelope })).resolves.toMatchObject({ accepted: false, admission: "a6_isolated_pilot_cache_missing" });
  });
  it("refuses rollback targets absent from the isolated cache without a fallback application", async () => {
    const { delivery, options } = await fixture();
    const values = new Map([[A6_ISOLATED_PILOT_CACHE_KEY, JSON.stringify(delivery)]]);
    const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    const applyEnvelope = vi.fn(async () => ({ accepted: true }));
    await expect(rollbackIsolatedPilotDelivery({ ...delivery, envelope: { ...delivery.envelope, release: "other" } }, { ...options, storage, applyEnvelope })).resolves.toEqual({ accepted: false, admission: "a6_isolated_pilot_rollback_target_missing" });
    expect(applyEnvelope).not.toHaveBeenCalled();
  });
});
