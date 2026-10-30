// Exact additive finite-pilot classification transition; this authorizes no live operation.
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V49_ID = "catalog-census-role-migration-v49.1";
export const V49_AUTHORIZED_HASH = "ebfae23c56a734cef9b22a228f525720007815b37282c56913472849721c0c7c";
export const V49_CHAIN_POLICY = Object.freeze({
  "artifactPath": "catalog/census-role-migration-v48.1.json",
  "rawSha256": "5127b9998e6a46ae6fe585b27798c22451af3f827ed33612907e62e8234f0ab1",
  "artifactCanonicalHash": "a16e4db792aa1d1018f4ae8199253cb7e796e18e7c46d9939ac422fcf899581f",
  "retainedAtCommit": "18f67c84fa16866e3543477441bc6891d4a1a389",
  "sourceCommit": "18f67c84fa16866e3543477441bc6891d4a1a389",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});

export function validateFinitePilotCensusAuthorization(artifact) {
  if (!artifact || typeof artifact !== "object") return ["FINITE_PILOT_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
  const { artifactCanonicalHash, ...base } = artifact;
  return artifact.migrationId === V49_ID
    && artifactCanonicalHash === V49_AUTHORIZED_HASH
    && sha256Canonical(base) === V49_AUTHORIZED_HASH
    ? [] : ["FINITE_PILOT_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];
}
