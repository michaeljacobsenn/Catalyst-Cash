// Exact additive source-classification transition; this authorizes no live operation.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V48_ID = "catalog-census-role-migration-v48.1";
export const V48_AUTHORIZED_HASH = "a16e4db792aa1d1018f4ae8199253cb7e796e18e7c46d9939ac422fcf899581f";
export const V48_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v47.1.json",
  "rawSha256": "ae1961c347784fce087afb4816eecfef7ecddff0d5c36f2d6641725631a441e3",
  "artifactCanonicalHash": "9eca957dc3ae3a739a3f9a11d9a7ebaa51c14c028c111ab1d757a730520ef6ce",
  "retainedAtCommit": "9dd0a98a1eddead5f7635823a1b71839d5a45efa",
  "sourceCommit": "9dd0a98a1eddead5f7635823a1b71839d5a45efa",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});

export function validateFreshnessPolicyCensusAuthorization(artifact) {
  if (!artifact || typeof artifact !== "object") return ["FRESHNESS_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
  const { artifactCanonicalHash, ...base } = artifact;
  return artifact.migrationId === V48_ID
    && artifactCanonicalHash === V48_AUTHORIZED_HASH
    && sha256Canonical(base) === V48_AUTHORIZED_HASH
    ? [] : ["FRESHNESS_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
