// Exact GitHub evidence packaging transition; registration is not release authority.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V47_ID = "catalog-census-role-migration-v47.1";
export const V47_AUTHORIZED_HASH = "9eca957dc3ae3a739a3f9a11d9a7ebaa51c14c028c111ab1d757a730520ef6ce";
export const V47_CHAIN_POLICY = Object.freeze({
  artifactPath: "catalog/census-role-migration-v46.1.json",
  rawSha256: "67070c154ded1373abe9465206f98ed3b02f3f959576092763b862bcde7d764e",
  artifactCanonicalHash: "066c4260db77a899d461c2a559aef06f9e44e56c039aead491c537beaf46a80f",
  retainedAtCommit: "6400ec67910604e290b6cacbc119b94c5b235615",
  sourceCommit: "6400ec67910604e290b6cacbc119b94c5b235615",
  surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  surfaceContractSha256: "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
});

// The declared competitor inventory inherits the entire manifest shard roster.
// These pins describe packaging drift, with every competitor row, date, reference
// and debt unchanged. The ordinary published gate still validates physical shards.
export const V47_COMPETITOR_PACKAGING = Object.freeze({
  count: 266,
  completeRowsCanonicalHash: "f0c99141ec08e43c19e83b2a582837998baea115d150ccae262d3dfe64d45adc",
  coverageUnitHash: "6bf101c4a11417a8b0139b4e962d1a70c2f989369015eebf37939dee101b19c7",
  sourceManifestSha256: "3288eb8f4c1b986457b77d0b94cf0a54cc1ae20c61732fd7621473ec9b50a975",
  targetManifestSha256: "3ee2d5ddcb3f226dfba2092e90235e6664398abeb681b0219e5e620579ebcfa3",
  sourceValueHash: "4a050c15febbba6ce7bce62c744d015ab0cf1b9465ed1f2d2eebf59cf2d0f1a5",
  targetValueHash: "263d1734857d358d9fc8d167fd5b8b10f2793c739629cadef2dc98bd31d9bb44",
});

export function validateGitHubCloseoutCensusAuthorization(artifact) {
  if (!artifact || typeof artifact !== "object") return ["GITHUB_CLOSEOUT_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
  const { artifactCanonicalHash, ...base } = artifact;
  return artifact.migrationId === V47_ID
    && artifactCanonicalHash === V47_AUTHORIZED_HASH
    && sha256Canonical(base) === V47_AUTHORIZED_HASH
    ? [] : ["GITHUB_CLOSEOUT_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
