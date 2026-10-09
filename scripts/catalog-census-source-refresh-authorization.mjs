// Exact source-backed candidate authorization; registration is separate from adoption.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
export const V41_ID = "catalog-census-role-migration-v41.1";
export const V41_AUTHORIZED_HASH = "583749ff4ebeb4532061f10f525ff0aaf8234ca31e34420f5bd2d4da16c5847f";
export const V41_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v40.1.json",
  "rawSha256": "0588c34c3f2104d0ec99e71d765cfe7fa3e40a4b44b1bda7abc092ae3536ee6e",
  "artifactCanonicalHash": "f80f16a895837ae20a02ab53338785d71ade992199bc14e65acdb7ba0aba6e78",
  "retainedAtCommit": "17ede7bed7c6b7037d451cfc696fef2f82d244d9",
  "sourceCommit": "17ede7bed7c6b7037d451cfc696fef2f82d244d9",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});
export function validateSourceCensusRefreshAuthorization(artifact) {
  const { artifactCanonicalHash, ...base } = artifact;
  return artifactCanonicalHash === V41_AUTHORIZED_HASH && sha256Canonical(base) === V41_AUTHORIZED_HASH
    ? [] : ["SOURCE_CENSUS_REFRESH_EXACT_AUTHORIZATION_MISMATCH"];
}
