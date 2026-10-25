import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildNativeRewardsBridgeCandidate } from "./rewards-native-record-consumer-compiler.mjs";
import { assertK1TestSignedBridgeSeal } from "./freshness-k1-signed-bridge.mjs";
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value, null, 2) + "\n").digest("hex");
function fixture() {
  const bytes = Buffer.from("original TEST source"), digest = crypto.createHash("sha256").update(bytes).digest("hex");
  const bindings = [{ recordId: "one", surfaceId: "REWARDS_CATALOG" }, { recordId: "two", surfaceId: "REWARDS_CATALOG" }];
  const acknowledgements = bindings.map(binding => ({ recordId: binding.recordId, approvedAt: "2026-10-25T12:00:00.000Z", type: "TEST_PUBLIC_ACK" }));
  const args = { generatedAt: "2026-10-25T12:00:00.000Z", recordContractHash: "a".repeat(64), manifestId: "TEST-original-shared-bridge",
    provenance: Object.fromEntries(["sourceRegistryCanonicalHash", "watcherRuntimePackageRootHash", "officialHostRoleTrustStoreCanonicalHash", "watcherTransportTrustStoreCanonicalHash"].map(key => [key, "b".repeat(64)])),
    collections: { "host-approvals.json": [], "host-attestations.json": [], "judge-acknowledgements.json": [],
      "official-host-approval-sets.json": [], "receipt-bindings.json": bindings, "transport-provenance-receipts.json": [] },
    contentArtifacts: [{ name: "captures/" + digest + ".bin", bytes }] };
  const unsignedBridge = buildNativeRewardsBridgeCandidate(args);
  const signed = overrides => buildNativeRewardsBridgeCandidate({ ...args, ...overrides,
    collections: { ...args.collections, "judge-acknowledgements.json": acknowledgements, ...overrides?.collections } });
  return { args, acknowledgements, unsignedBridge, signed };
}
describe("C185 conditional complete shared-bridge association", () => {
  it("derives the exact signed bridge with the original compiler and grants no continuation", () => {
    const f = fixture(), result = assertK1TestSignedBridgeSeal({ unsignedBridge: f.unsignedBridge,
      acknowledgements: f.acknowledgements, receiptBridgeSha256: hash(f.signed()) });
    expect(result).toEqual({ bridgeExact: true, inputProvenanceQualified: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
  });
  it.each(["provenance", "collection", "content", "manifest"])("refuses hash-consistent %s substitution even with exact bindings and ACKs", kind => {
    const f = fixture(); let replacement;
    if (kind === "provenance") replacement = f.signed({ provenance: { ...f.args.provenance, sourceRegistryCanonicalHash: "c".repeat(64) } });
    if (kind === "collection") replacement = f.signed({ collections: { "host-approvals.json": [{ type: "TEST-substitution" }] } });
    if (kind === "manifest") replacement = f.signed({ manifestId: "TEST-substituted-manifest" });
    if (kind === "content") {
      const bytes = Buffer.from("substituted TEST source"), digest = crypto.createHash("sha256").update(bytes).digest("hex");
      replacement = f.signed({ contentArtifacts: [{ name: "captures/" + digest + ".bin", bytes }] });
    }
    expect(() => assertK1TestSignedBridgeSeal({ unsignedBridge: f.unsignedBridge,
      acknowledgements: f.acknowledgements, receiptBridgeSha256: hash(replacement) })).toThrow(/SIGNED_BRIDGE_REFUSED/);
  });
  it.each(["reordered", "missing", "changed"])("refuses %s ACK association", kind => {
    const f = fixture(), acknowledgements = structuredClone(f.acknowledgements);
    if (kind === "reordered") acknowledgements.reverse();
    if (kind === "missing") acknowledgements.pop();
    if (kind === "changed") acknowledgements[0].approvedAt = "2026-10-25T12:00:01.000Z";
    expect(() => assertK1TestSignedBridgeSeal({ unsignedBridge: f.unsignedBridge,
      acknowledgements, receiptBridgeSha256: hash(f.signed()) })).toThrow(/SIGNED_BRIDGE_REFUSED/);
  });
});
