// Conditional TEST association of an original unsigned bridge and its exact returned public ACKs.
// The existing compiler closes every artifact/provenance hash; this creates no authority.
import crypto from "node:crypto";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { copyOriginalFullSqlModelData as copy } from "./freshness-k1-full-sql-tail.mjs";
import { buildNativeRewardsBridgeCandidate } from "./rewards-native-record-consumer-compiler.mjs";
const names = ["host-approvals.json", "host-attestations.json", "judge-acknowledgements.json", "official-host-approval-sets.json", "receipt-bindings.json", "transport-provenance-receipts.json"];
const pins = ["sourceRegistryCanonicalHash", "watcherRuntimePackageRootHash", "officialHostRoleTrustStoreCanonicalHash", "watcherTransportTrustStoreCanonicalHash"];
const fail = () => { throw new Error("K1_TEST_SIGNED_BRIDGE_REFUSED"); };
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value, null, 2) + "\n").digest("hex");
export function assertK1TestSignedBridgeSeal(options) {
  const data = copy(options);
  if (!data || Object.keys(data).sort().join() !== "acknowledgements,receiptBridgeSha256,unsignedBridge"
    || !/^[a-f0-9]{64}$/.test(data.receiptBridgeSha256) || typeof data.receiptBridgeSha256 !== "string"
    || !Array.isArray(data.acknowledgements) || data.acknowledgements.length !== 2) fail();
  const original = data.unsignedBridge, collections = {}, contentArtifacts = [];
  if (!Array.isArray(original?.artifacts) || new Set(original.artifacts.map(artifact => artifact.name)).size !== original.artifacts.length) fail();
  for (const artifact of original.artifacts) {
    if (artifact.encoding !== "base64" || typeof artifact.bytesBase64 !== "string") fail();
    const bytes = Buffer.from(artifact.bytesBase64, "base64");
    if (bytes.toString("base64") !== artifact.bytesBase64) fail();
    if (names.includes(artifact.name)) collections[artifact.name] = JSON.parse(bytes.toString("utf8"));
    else contentArtifacts.push({ name: artifact.name, bytes });
  }
  if (!Array.isArray(collections["judge-acknowledgements.json"]) || collections["judge-acknowledgements.json"].length
    || collections["receipt-bindings.json"]?.length !== 2
    || data.acknowledgements.some((ack,index) => ack.recordId !== collections["receipt-bindings.json"][index].recordId)) fail();
  const arguments_ = { generatedAt: original.generatedAt, recordContractHash: original.recordContractHash,
    manifestId: original.watchManifest?.manifestId, provenance: Object.fromEntries(pins.map(key => [key, original[key]])), collections, contentArtifacts };
  if (canonicalCatalogJson(buildNativeRewardsBridgeCandidate(arguments_)) !== canonicalCatalogJson(original)) fail();
  collections["judge-acknowledgements.json"] = data.acknowledgements;
  if (hash(buildNativeRewardsBridgeCandidate(arguments_)) !== data.receiptBridgeSha256) fail();
  return Object.freeze({ bridgeExact: true, inputProvenanceQualified: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
}
