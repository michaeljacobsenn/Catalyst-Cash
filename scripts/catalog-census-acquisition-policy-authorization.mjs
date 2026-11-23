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

export const V51_ID = "catalog-census-role-migration-v51.1";
export const V51_AUTHORIZED_HASH = "7cee7062b16e5f4ad23177ebd6364c2dba55d8b8811bea77742b07546f6f0534";
export const V51_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v50.1.json",
  "rawSha256": "c6b7c3a508eeec0fd95d77200a4dccea9666a607389b76daef8c4d5b6952e1a7",
  "artifactCanonicalHash": "1583b794676f3629807857ae453f03cac3ba605dbe0bfd5f91947f57f9941287",
  "retainedAtCommit": "bb3f2497a4856c57edb2a2631f0134276f93945b",
  "sourceCommit": "bb3f2497a4856c57edb2a2631f0134276f93945b",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});

export const V52_ID = "catalog-census-role-migration-v52.1";
export const V52_AUTHORIZED_HASH = "3b5e2ec83d2288b2d666e5f11bea14335bff101212444282cacf522515c71816";
export const V52_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v51.1.json",
  "rawSha256": "16aa315319fe9530270360934a78c157b8ae5de78049dcfd045fd4debd56206e",
  "artifactCanonicalHash": "7cee7062b16e5f4ad23177ebd6364c2dba55d8b8811bea77742b07546f6f0534",
  "retainedAtCommit": "575db5cc32a6660d9bdc3507cc2ac0e4d209113b",
  "sourceCommit": "575db5cc32a6660d9bdc3507cc2ac0e4d209113b",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});

export const V54_ID = "catalog-census-role-migration-v54.1";
export const V54_AUTHORIZED_HASH = "cfa70a91bffd3521516f1ddb353970ab95cafc221c97d3a2cae09bc0b802a07e";
export const V54_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v53.1.json",
  "rawSha256": "e5b1fbe52a6b5a2ae6867051cb714e5b216b5a069bdfea77f43c7afcdda15e38",
  "artifactCanonicalHash": "2f4d79f65b5f0199c6a2d1df3e1c391a0687876a232f5d87fa07109d975b704f",
  "retainedAtCommit": "a1fb235d0598d3e2ae4f876d883c214f180dd4ee",
  "sourceCommit": "a1fb235d0598d3e2ae4f876d883c214f180dd4ee",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});

export function validateAcquisitionPolicyCensusAuthorization(artifact) {
  if (!artifact || typeof artifact !== "object") return ["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
  const { artifactCanonicalHash, ...base } = artifact;
  const expectedHash = artifact.migrationId === V50_ID ? V50_AUTHORIZED_HASH
    : artifact.migrationId === V51_ID ? V51_AUTHORIZED_HASH
    : artifact.migrationId === V52_ID ? V52_AUTHORIZED_HASH
    : artifact.migrationId === V54_ID ? V54_AUTHORIZED_HASH : null;
  return expectedHash !== null
    && artifactCanonicalHash === expectedHash
    && sha256Canonical(base) === expectedHash
    ? [] : ["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
