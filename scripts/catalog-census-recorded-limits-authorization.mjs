// Exact census successor for the pinned starting catalog that records three cards' limits, and for the
// official travel portal names those cards need. The pin and the merchant name rules change; no card,
// offer or link in this repository does, and it authorizes no publish.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V54_ID = "catalog-census-role-migration-v54.1";
export const V54_AUTHORIZED_HASH = "c2326f78a8091686056f0dc79b52ae19de252b85da94b78e19bc8b6b953aca46";
export const V54_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v53.1.json",
  "rawSha256": "a9c67f03eddb36f7cf07268a1a6e8338c6496d48fb53b886f781173305a06e23",
  "artifactCanonicalHash": "397ec6d7b8de6a695f032359faa6bf47bff40941d0e446efaa21c7eab38b45d9",
  "retainedAtCommit": "ad0ec68d00f2594241a440ae0553234f99b6a887",
  "sourceCommit": "ad0ec68d00f2594241a440ae0553234f99b6a887",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "736db9769e11492578efe10a8c8ada15d02b42358925cad57ea0cd704898d11d",
});

export function validateRecordedLimitsCensusAuthorization(artifact) {
  if (!artifact || typeof artifact !== "object") return ["RECORDED_LIMITS_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
  const { artifactCanonicalHash, ...base } = artifact;
  return artifact.migrationId === V54_ID
    && artifactCanonicalHash === V54_AUTHORIZED_HASH
    && sha256Canonical(base) === V54_AUTHORIZED_HASH
    ? [] : ["RECORDED_LIMITS_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
