import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
export const V42_ID = "catalog-census-role-migration-v42.1";
export const V42_AUTHORIZED_HASH = "defdc75328f188f738f96272d1629e1b8a233ebb2e39bcea797dbdd9f93830bc";
export const V42_CHAIN_POLICY = Object.freeze({
  artifactPath: "catalog/census-role-migration-v41.1.json",
  rawSha256: "f4db9e576af98b6190d1e67f392688b836d58ee4821010d2b4ebef04a88a5fde",
  artifactCanonicalHash: "583749ff4ebeb4532061f10f525ff0aaf8234ca31e34420f5bd2d4da16c5847f",
  retainedAtCommit: "62572c67d64a12e7cdd5c8b588ee73bd91d30607",
  sourceCommit: "62572c67d64a12e7cdd5c8b588ee73bd91d30607",
  surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  surfaceContractSha256: "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
});
export function validateMaterialBonusCensusAuthorization(artifact) {
  const { artifactCanonicalHash, ...base } = artifact;
  return artifactCanonicalHash === V42_AUTHORIZED_HASH && sha256Canonical(base) === V42_AUTHORIZED_HASH
    ? [] : ["MATERIAL_BONUS_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
