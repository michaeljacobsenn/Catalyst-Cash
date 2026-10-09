import crypto from "node:crypto";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V43_ID = "catalog-census-role-migration-v43.1";
export const V43_AUTHORIZED_HASH = "ed319aa03475595109a8a5d47fd1486c5107732e56d746932968a12db5d504a9";
export const V43_CHAIN_POLICY = Object.freeze({
  artifactPath: "catalog/census-role-migration-v42.1.json",
  rawSha256: "57af50a7f66d261e0a359db6f01dbf89779c450c2c7205c0679c2fd47eb8da0e",
  artifactCanonicalHash: "defdc75328f188f738f96272d1629e1b8a233ebb2e39bcea797dbdd9f93830bc",
  retainedAtCommit: "71b5b0ac26658f17deff4a15223acef641d2efe9",
  sourceCommit: "71b5b0ac26658f17deff4a15223acef641d2efe9",
  surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  surfaceContractSha256: "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
});
export const V19_6_ID = "catalog-record-supersession-v19.6";
export const V19_6_AUTHORIZED_HASH = "f56e89978d491470a00fdf1c75b10653fcc9035a3dc33f019ea21402552fb257";
export const V19_6_CHAIN_POLICY = Object.freeze({
  artifactPath: "catalog/record-supersession-v19.6.json",
  predecessorArtifactPath: "catalog/record-supersession-v19.5.json",
  predecessorRawSha256: "b97876e470747b2bb6be7145bd899bf47617d68b1dbbbfbe30fb2ac6b40a14cf",
  predecessorCanonicalHash: "601af0ca9b15ad2a1c079b2a86b951608212febda3a57dbd12b04ac0a4f2a0cb",
});
export const V19_5_COMPLETE_SELECTOR = Object.freeze({
  path: "scripts/test-fixtures/catalog-record-v19.5-complete-selector.json",
  rawSha256: "d805c2ac40b71482b219463fc4347fbcb6f1c9e0397401e6403e78409fa51e0d",
  sourceCommit: V43_CHAIN_POLICY.sourceCommit,
});
export function readV19_5CompleteSelector(readFile) {
  const bytes = readFile(V19_5_COMPLETE_SELECTOR.path);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== V19_5_COMPLETE_SELECTOR.rawSha256) throw Error("MATERIAL_PREDECESSOR_SELECTOR_HASH_MISMATCH");
  const fixture = JSON.parse(bytes.toString("utf8"));
  if (fixture.sourceCommit !== V19_5_COMPLETE_SELECTOR.sourceCommit) throw Error("MATERIAL_PREDECESSOR_SELECTOR_COMMIT_MISMATCH");
  return fixture;
}
export function validateConsolidatedBonusAuthorization(artifact) {
  const { artifactCanonicalHash, ...base } = artifact;
  const record = artifact.supersessionId === V19_6_ID;
  const expectedHash = record ? V19_6_AUTHORIZED_HASH : V43_AUTHORIZED_HASH;
  return (record || artifact.migrationId === V43_ID) && artifactCanonicalHash === expectedHash
    && sha256Canonical(base) === expectedHash ? [] : [record
      ? "CONSOLIDATED_RECORD_EXACT_AUTHORIZATION_MISMATCH" : "CONSOLIDATED_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
