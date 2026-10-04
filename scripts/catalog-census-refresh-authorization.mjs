// Exact independently reviewed authorization for the adopted v39.1 census successor.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
export const V39_ID = "catalog-census-role-migration-v39.1";
export const V39_AUTHORIZED_HASH = "4fa594ae1480e8c0c3cee1f981b09b97db0d48a9a6caffc7029f1f06135c0dfc";
export const V39_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v38.1.json",
  "rawSha256": "4fd1b72d6fddef60b0c3472c6a26fa812dd4e731a6c7d1de27a3f8b19e9b9cdb",
  "artifactCanonicalHash": "2c07a7b402ae1e8781e55bda17bf0c48bb385bc2744f016005834e2df09db91a",
  "retainedAtCommit": "46bf0f78472f621fc86e01442db9c40a64593e36",
  "sourceCommit": "46bf0f78472f621fc86e01442db9c40a64593e36",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});
export function validateCensusRefreshAuthorization(artifact) {
  const { artifactCanonicalHash, ...base } = artifact;
  return artifactCanonicalHash === V39_AUTHORIZED_HASH && sha256Canonical(base) === V39_AUTHORIZED_HASH
    ? [] : ["CENSUS_REFRESH_EXACT_AUTHORIZATION_MISMATCH"];
}
