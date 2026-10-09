import crypto from "node:crypto";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V44_ID = "catalog-census-role-migration-v44.1";
export const V44_AUTHORIZED_HASH = "e669278e4d1d594392f358fcd76430fcba758c2ff05190af89cb75509bdae1f4";
export const V44_CHAIN_POLICY = Object.freeze({
  artifactPath: "catalog/census-role-migration-v43.1.json",
  rawSha256: "665e799fda11eecf3ff225c4da0e00b20bd920fd8a4ad5bc5b65001d4caf3c5c",
  artifactCanonicalHash: "ed319aa03475595109a8a5d47fd1486c5107732e56d746932968a12db5d504a9",
  retainedAtCommit: "bfbe9337a89029037bd7068acb3d8eeed41c76d4",
  sourceCommit: "bfbe9337a89029037bd7068acb3d8eeed41c76d4",
  surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  surfaceContractSha256: "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
});
export const V19_7_ID = "catalog-record-supersession-v19.7";
export const V19_7_AUTHORIZED_HASH = "274f585ed964f00e0e8cbf2a979e6e8285e18cd2b4c331418e1d3970cbb278e6";
export const V19_7_CHAIN_POLICY = Object.freeze({
  artifactPath: "catalog/record-supersession-v19.7.json",
  predecessorArtifactPath: "catalog/record-supersession-v19.6.json",
  predecessorRawSha256: "52c83f49253639ad93817b174d2142ee296e12b1d69c49f13e71abd9975fc85d",
  predecessorCanonicalHash: "f56e89978d491470a00fdf1c75b10653fcc9035a3dc33f019ea21402552fb257",
});
export const V19_6_COMPLETE_SELECTOR = Object.freeze({
  path: "scripts/test-fixtures/catalog-record-v19.6-complete-selector.json",
  rawSha256: "faf9cd627dece2b36e05a39ac0224231e5f2cb2cf1cb6ae4826cbb766893f684",
  sourceCommit: V44_CHAIN_POLICY.sourceCommit,
});
export function readV19_6CompleteSelector(readFile) {
  const bytes = readFile(V19_6_COMPLETE_SELECTOR.path);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== V19_6_COMPLETE_SELECTOR.rawSha256) throw Error("MATERIAL_PREDECESSOR_SELECTOR_HASH_MISMATCH");
  const fixture = JSON.parse(bytes.toString("utf8"));
  if (fixture.sourceCommit !== V19_6_COMPLETE_SELECTOR.sourceCommit) throw Error("MATERIAL_PREDECESSOR_SELECTOR_COMMIT_MISMATCH");
  return fixture;
}
export function validateNextBonusAuthorization(artifact) {
  const { artifactCanonicalHash, ...base } = artifact;
  const record = artifact.supersessionId === V19_7_ID;
  const expectedHash = record ? V19_7_AUTHORIZED_HASH : V44_AUTHORIZED_HASH;
  return (record || artifact.migrationId === V44_ID) && artifactCanonicalHash === expectedHash
    && sha256Canonical(base) === expectedHash ? [] : [record
      ? "NEXT_BONUS_RECORD_EXACT_AUTHORIZATION_MISMATCH" : "NEXT_BONUS_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
