// Exact census successor for the daily per-row catalog. It classifies code and configuration; it
// authorizes no publish, and every catalog fact except one corrected link is unchanged.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V53_ID = "catalog-census-role-migration-v53.1";
export const V53_AUTHORIZED_HASH = "397ec6d7b8de6a695f032359faa6bf47bff40941d0e446efaa21c7eab38b45d9";
export const V53_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v52.1.json",
  "rawSha256": "5d852e37ad380b827b6f1cdf5fe13910452869f79e8116d6a7a92aa1c804df3c",
  "artifactCanonicalHash": "3b5e2ec83d2288b2d666e5f11bea14335bff101212444282cacf522515c71816",
  "retainedAtCommit": "3a950e4701ca69c60b3069e433ea48341c6fc1f4",
  "sourceCommit": "3a950e4701ca69c60b3069e433ea48341c6fc1f4",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
});

/** Why the one link moved. The migration's rationale carries this record's hash. */
export const V53_CLASSPASS_OBSERVATION = Object.freeze({
  "sourceUrl": "https://help.classpass.com/hc/en-us/articles/204578119-How-do-I-cancel-my-ClassPass-membership",
  "observedAt": "2026-12-24",
  "pageUpdated": "December 2026",
  "quote": "Click the red Cancel your membership link.",
  "replaces": "https://classpass.com/account/membership",
  "replacedStatus": 404
});

export function validateDailyCatalogCensusAuthorization(artifact) {
  if (!artifact || typeof artifact !== "object") return ["DAILY_CATALOG_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
  const { artifactCanonicalHash, ...base } = artifact;
  return artifact.migrationId === V53_ID
    && artifactCanonicalHash === V53_AUTHORIZED_HASH
    && sha256Canonical(base) === V53_AUTHORIZED_HASH
    ? [] : ["DAILY_CATALOG_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
