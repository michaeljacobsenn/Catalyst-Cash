import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deriveRewardsAvailabilityRecords } from "./rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory, legacyRewardsRecordSubset } from "./rewardsRecordInventory.js";
import { hashRecordAvailabilityStates, resolveTrustedRewardsBaseline, rewardsBaselineReleaseDigest } from "./recordAvailability.js";
import { compilerAttestationHash, signCompilerAttestation, verifyCompilerAttestation } from "./a6CompilerAttestation.js";
import { resolveCompilerInventoryBinding } from "./rewardsCompilerInventoryBinding.js";
import { getRewardsRecordCoverage, resetRewardsRecords, suspendRewardsRecords } from "../src/modules/ota/rewardsRecordAdmission.js";

const at = "2026-10-08T20:00:00.000Z";
const catalog = JSON.parse(readFileSync(new URL("../public/data/catalog.json", import.meta.url), "utf8")).REWARDS_CATALOG;
async function fixture(selectedRecordCount = 10) {
  const records = deriveRewardsAvailabilityRecords(catalog), inventory = resolveRewardsRecordInventory(records);
  const trustedRewardsBaseline = resolveTrustedRewardsBaseline({ kind: "BUILT_IN", records,
    releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records }) });
  // Inventory-only fixture: no native associations or application admission authority.
  const recordStates = records.map((record) => ({ ...record, status: "UNAVAILABLE" }));
  const baseline = { kind: trustedRewardsBaseline.kind, releaseDigest: trustedRewardsBaseline.releaseDigest,
    recordSetHash: trustedRewardsBaseline.recordSetHash };
  const envelope = { REWARDS_CATALOG: structuredClone(catalog), REWARDS_EVIDENCE: { fixture: true },
    RECORD_CURRENTNESS: { schemaVersion: 2, appSnapshotCommit: "a".repeat(40), sections: [{ payloadKey: "REWARDS_CATALOG", authorizationMode: "PER_RECORD", recordAvailability: {
      schemaVersion: 1, type: "rewards-record-availability", authorizationMode: "PER_RECORD", baseline,
      recordStates, recordStatesHash: hashRecordAvailabilityStates(recordStates), eligibleRecordCount: 0, unavailableRecordCount: 341 } }] } };
  const inventoryContext = { trustedRewardsBaseline, envelope };
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const keys = { privateKeyPkcs8Base64Url: Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url"),
    publicKeySpkiBase64Url: Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url"), subtle: webcrypto.subtle };
  const unsigned = { type: "a6-compiler-delivery-attestation-v2", compilerKeyId: "test-key", authorityId: "test-authority",
    authorityEpoch: 1, appSnapshotCommit: "a".repeat(40), nativeReleaseId: "test-release", runtimeRootHash: "1".repeat(64),
    baselineHash: await compilerAttestationHash(trustedRewardsBaseline, keys), envelopeHash: await compilerAttestationHash(envelope, keys),
    evidenceHash: await compilerAttestationHash(envelope.REWARDS_EVIDENCE, keys), outcomesHash: "2".repeat(64),
    inventoryContract: inventory.contractId, inventoryIdentitySetHash: inventory.identitySetHash,
    recordDenominator: 341, selectedRecordCount, eligibleRecordCount: 0, selectedDebtRecordCount: selectedRecordCount, unavailableRecordCount: 341,
    occurrence: "daily:2026-10-08", destination: "isolated-test", sequence: 1, predecessorHash: null,
    compiledAt: at, expiresAt: "2026-10-08T20:05:00.000Z" };
  return { unsigned, keys, inventoryContext };
}

describe("versioned complete-inventory compiler binding", () => {
  it.each([10, 2])("binds the actual341 inventory without changing selected scope%s", async (count) => {
    const { unsigned, keys, inventoryContext } = await fixture(count);
    const signed = await signCompilerAttestation(unsigned, { ...keys, inventoryContext });
    await expect(verifyCompilerAttestation(signed, { ...keys, inventoryContext, now: at }))
      .resolves.toMatchObject({ recordDenominator: 341, selectedRecordCount: count, eligibleRecordCount: 0, unavailableRecordCount: 341 });
    expect(resolveCompilerInventoryBinding(inventoryContext).identitySetHash).toBe(unsigned.inventoryIdentitySetHash);
    const states = inventoryContext.envelope.RECORD_CURRENTNESS.sections[0].recordAvailability.recordStates;
    expect(states.filter((row) => /rotating:chase-freedom(?:-flex)?:2026-Q4/.test(row.recordId)))
      .toEqual(expect.arrayContaining([expect.objectContaining({ status: "UNAVAILABLE" }), expect.objectContaining({ status: "UNAVAILABLE" })]));
  });
  it("refuses bare341 claims, serialized baseline authority, and341 under legacyv1", async () => {
    const { unsigned, keys, inventoryContext } = await fixture();
    await expect(signCompilerAttestation(unsigned, keys)).rejects.toThrow("trusted rewards baseline capability required");
    await expect(signCompilerAttestation(unsigned, { ...keys, inventoryContext: {
      ...inventoryContext, trustedRewardsBaseline: structuredClone(inventoryContext.trustedRewardsBaseline) } }))
      .rejects.toThrow("trusted rewards baseline capability required");
    const { inventoryContract: _contract, inventoryIdentitySetHash: _identities, ...legacy } = unsigned;
    await expect(signCompilerAttestation({ ...legacy, type: "a6-compiler-delivery-attestation-v1" }, keys))
      .rejects.toThrow("a6_compiler_attestation_invalid");
  });
  it.each([
    ["snapshot substitution", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.appSnapshotCommit = "b".repeat(40); }],
    ["currentness version", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.schemaVersion = 1; }],
    ["section authorization", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.sections[0].authorizationMode = "FULL_SECTION"; }],
    ["projection version", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.sections[0].recordAvailability.schemaVersion = 2; }],
    ["projection type", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.sections[0].recordAvailability.type = "forged"; }],
    ["projection authorization", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.sections[0].recordAvailability.authorizationMode = "FULL_SECTION"; }],
    ["substituted identity", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.sections[0].recordAvailability.recordStates[0].recordId = "rewards-card:fake"; }],
    ["forged same-count payload", (ctx) => { const old = ctx.envelope.REWARDS_CATALOG["Chase Freedom"]; delete ctx.envelope.REWARDS_CATALOG["Chase Freedom"]; ctx.envelope.REWARDS_CATALOG["Unapproved Freedom"] = old; }],
    ["missing Q4", (ctx) => { delete ctx.envelope.REWARDS_CATALOG["Chase Freedom Flex"].rotatingCalendar["2026-Q4"]; }],
    ["changed Q4 value", (ctx) => { ctx.envelope.REWARDS_CATALOG["Chase Freedom"].rotatingCalendar["2026-Q4"].categories = ["forged"]; }],
    ["baseline descriptor substitution", (ctx) => { ctx.envelope.RECORD_CURRENTNESS.sections[0].recordAvailability.baseline.releaseDigest = "0".repeat(64); }],
  ])("refuses%s even when signed inventory fields still claim the approved constants", async (_name, mutate) => {
    const { unsigned, keys, inventoryContext } = await fixture();
    mutate(inventoryContext);
    const projection = inventoryContext.envelope.RECORD_CURRENTNESS.sections[0].recordAvailability;
    projection.recordStatesHash = hashRecordAvailabilityStates(projection.recordStates);
    await expect(signCompilerAttestation({ ...unsigned, envelopeHash: await compilerAttestationHash(inventoryContext.envelope, keys) },
      { ...keys, inventoryContext })).rejects.toThrow();
  });
  it("refuses a legacy baseline mixed with current341, replay alterations and a rolled-back clock", async () => {
    const { unsigned, keys, inventoryContext } = await fixture();
    const signed = await signCompilerAttestation(unsigned, { ...keys, inventoryContext });
    const records = legacyRewardsRecordSubset(inventoryContext.trustedRewardsBaseline.records);
    const legacy = resolveTrustedRewardsBaseline({ kind: "BUILT_IN", records,
      releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records }) });
    await expect(verifyCompilerAttestation(signed, { ...keys, now: at,
      inventoryContext: { ...inventoryContext, trustedRewardsBaseline: legacy } })).rejects.toThrow("inventory_binding_mismatch");
    await expect(verifyCompilerAttestation({ ...signed, sequence: 2 }, { ...keys, inventoryContext, now: at }))
      .rejects.toThrow("a6_compiler_attestation_signature_invalid");
    await expect(verifyCompilerAttestation(signed, { ...keys, inventoryContext, now: "2026-10-08T19:59:59.000Z" }))
      .rejects.toThrow("a6_compiler_attestation_clock_before_compilation");
    await expect(verifyCompilerAttestation(signed, { ...keys, inventoryContext, now: "2026-10-08T20:05:00.000Z" }))
      .rejects.toThrow("a6_compiler_attestation_expired");
  });
  it("reports all bundled341 rows unavailable after reset or suspension", () => {
    resetRewardsRecords();
    expect(getRewardsRecordCoverage(catalog)).toEqual({ eligible: 0, unavailable: 341, denominator: 341 });
    const legacyCatalog = structuredClone(catalog);
    delete legacyCatalog["Chase Freedom"].rotatingCalendar["2026-Q4"];
    delete legacyCatalog["Chase Freedom Flex"].rotatingCalendar["2026-Q4"];
    expect(getRewardsRecordCoverage(legacyCatalog)).toEqual({ eligible: 0, unavailable: 339, denominator: 339 });
    expect(getRewardsRecordCoverage(catalog)).toEqual({ eligible: 0, unavailable: 341, denominator: 341 });
    expect(() => getRewardsRecordCoverage()).toThrow();
    suspendRewardsRecords();
    expect(getRewardsRecordCoverage(catalog)).toEqual({ eligible: 0, unavailable: 341, denominator: 341 });
  });
});
