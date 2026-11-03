// Exact additive acquisition-policy classification; this authorizes no live operation.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V50_ID = "catalog-census-role-migration-v50.1";
export const V50_AUTHORIZED_HASH = "1583b794676f3629807857ae453f03cac3ba605dbe0bfd5f91947f57f9941287";
export const V50_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v49.1.json",
  "rawSha256": "f022a3b556ce0f87bd94280ce07ccc933f096b9ec408bf292d518f2fe4eb76a2",
  "artifactCanonicalHash": "ebfae23c56a734cef9b22a228f525720007815b37282c56913472849721c0c7c",
  "retainedAtCommit": "51e08deb8d1d9532aab5933332cf5b1e2024b4af",
  "sourceCommit": "51e08deb8d1d9532aab5933332cf5b1e2024b4af",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});

export function validateAcquisitionPolicyCensusAuthorization(artifact) {
  if (!artifact || typeof artifact !== "object") return ["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
  const { artifactCanonicalHash, ...base } = artifact;
  return artifact.migrationId === V50_ID
    && artifactCanonicalHash === V50_AUTHORIZED_HASH
    && sha256Canonical(base) === V50_AUTHORIZED_HASH
    ? [] : ["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
