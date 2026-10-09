// The app's A6 pilot delivery (signed catalog envelope + compiler attestation) built from TEST-only
// ephemeral keys, pinned only in the returned options. It exercises the app's real verification and
// admission and confers no production authority: the production pinned key refuses it.
import crypto from "node:crypto";
import fs from "node:fs";
import { compilerAttestationHash, signCompilerAttestation } from "../../shared/a6CompilerAttestation.js";
import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import { DECISION_SECTION_SURFACES, hashCatalogValue } from "../../shared/recordCurrentness.js";

export async function testPilotDelivery(receipt, catalog, instant) {
  const subtle = crypto.webcrypto.subtle;
  const storage = new Map();
  globalThis.localStorage ??= { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key), clear: () => storage.clear() };
  const pair = () => subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const [catalogKey, compilerKey] = [await pair(), await pair()];
  const pkcs8 = async (key) => Buffer.from(await subtle.exportKey("pkcs8", key.privateKey)).toString("base64url");
  const spki = async (key) => Buffer.from(await subtle.exportKey("spki", key.publicKey)).toString("base64url");
  const published = JSON.parse(fs.readFileSync(new URL("../../public/data/catalog.json", import.meta.url), "utf8"));
  const decision = { REWARDS_CATALOG: catalog, VALUATIONS: published.VALUATIONS };
  const generatedAt = new Date(Date.parse(instant) + 60_000);
  const sections = [];
  for (const payloadKey of Object.keys(DECISION_SECTION_SURFACES).sort()) {
    const surfaceStates = DECISION_SECTION_SURFACES[payloadKey].map((descriptor, index) => {
      const external = descriptor.maintenanceClass === "EXTERNAL_RECORD";
      return { surfaceId: descriptor.surfaceId, maintenanceClass: descriptor.maintenanceClass, current: true,
        verifiedRecords: external ? 1 : 0, recordDenominator: external ? 1 : 0, evidenceHash: (index % 2 === 0 ? "a" : "b").repeat(64) };
    });
    const recordDenominator = surfaceStates.reduce((sum, state) => sum + state.recordDenominator, 0);
    const present = Object.hasOwn(decision, payloadKey);
    sections.push({ payloadKey, payloadPresent: present, payloadValueHash: present ? await hashCatalogValue(decision[payloadKey], subtle) : null,
      surfaceStates, recordDenominator, receiptBackedRecordCount: recordDenominator, withheldRecordCount: 0, current: present });
  }
  const envelope = await signCatalogEnvelope({ schemaVersion: 2, version: instant.slice(0, 10) + ".1", generatedAt: generatedAt.toISOString(),
    reviewedAt: generatedAt.toISOString(), ...decision, REWARDS_EVIDENCE: receipt, VALUATIONS_METADATA: published.VALUATIONS_METADATA,
    RECORD_CURRENTNESS: { schemaVersion: 1, type: "catalog-record-currentness", recordMetricVersion: "catalog-external-records-v2",
      releaseId: "s3a-test-pilot-delivery", appSnapshotCommit: "d".repeat(40), generatedAt: generatedAt.toISOString(),
      expiresAt: new Date(generatedAt.getTime() + 86_400_000).toISOString(), recordContractHash: "a".repeat(64),
      evidenceRowsHash: "b".repeat(64), nonExternalMaintenanceContractHash: "c".repeat(64), sections } },
  { privateKeyPkcs8: await pkcs8(catalogKey), keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle });
  const { signature: _signature, ...unsigned } = envelope;
  const binding = { compilerKeyId: "test-key", authorityId: "test-authority", authorityEpoch: 1, appSnapshotCommit: "d".repeat(40),
    runtimeRootHash: "1".repeat(64), baselineHash: "2".repeat(64), nativeReleaseId: "s3a-test-release", destination: "pilot" };
  const attestation = await signCompilerAttestation({ type: "a6-compiler-delivery-attestation-v1", ...binding,
    evidenceHash: await compilerAttestationHash(receipt, { subtle }), envelopeHash: await compilerAttestationHash(unsigned, { subtle }),
    outcomesHash: "3".repeat(64), recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount: 1, selectedDebtRecordCount: 9,
    unavailableRecordCount: 338, occurrence: "daily:" + instant.slice(0, 10), sequence: 1, predecessorHash: null,
    compiledAt: generatedAt.toISOString(), expiresAt: new Date(generatedAt.getTime() + 300_000).toISOString() },
  { privateKeyPkcs8Base64Url: await pkcs8(compilerKey), subtle });
  const delivered = new Map();
  const options = { storage: { getItem: (key) => delivered.get(key) ?? null, setItem: (key, value) => delivered.set(key, String(value)),
    removeItem: (key) => delivered.delete(key) }, subtle, now: generatedAt,
    pinnedKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: await spki(catalogKey) },
    compilerAttestation: { publicKeySpkiBase64Url: await spki(compilerKey), binding } };
  return { value: { attestation, envelope }, options };
}
