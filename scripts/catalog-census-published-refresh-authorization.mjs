// Exact local substantive review and packaging transition; registration is not adoption.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
export const V40_ID = "catalog-census-role-migration-v40.1";
export const V40_AUTHORIZED_HASH = "f80f16a895837ae20a02ab53338785d71ade992199bc14e65acdb7ba0aba6e78";
export const V40_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v39.1.json",
  "rawSha256": "f016fa705f3cc26919c83ea4828a27938746680c5693066046418d3fe41bf9ab",
  "artifactCanonicalHash": "4fa594ae1480e8c0c3cee1f981b09b97db0d48a9a6caffc7029f1f06135c0dfc",
  "retainedAtCommit": "87f35dfae5d98bc22de5707de56756c17725d457",
  "sourceCommit": "87f35dfae5d98bc22de5707de56756c17725d457",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});
export function validatePublishedCensusRefreshAuthorization(artifact) {
  const { artifactCanonicalHash, ...base } = artifact;
  return artifactCanonicalHash === V40_AUTHORIZED_HASH && sha256Canonical(base) === V40_AUTHORIZED_HASH
    ? [] : ["PUBLISHED_CENSUS_REFRESH_EXACT_AUTHORIZATION_MISMATCH"];
}
