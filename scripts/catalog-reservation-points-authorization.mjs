import crypto from "node:crypto";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
export const V45_ID="catalog-census-role-migration-v45.1";
export const V45_AUTHORIZED_HASH="b9cd330d5ea663e0833dc54d821d443fb9833819bc643363ab61aaf58b00eeae";
export const V45_CHAIN_POLICY=Object.freeze({
 artifactPath:"catalog/census-role-migration-v44.1.json",
 rawSha256:"111ec87efc43137730e6f33f2fe9e152a898586ef81216742ff8abf5c0de5733",
 artifactCanonicalHash:"e669278e4d1d594392f358fcd76430fcba758c2ff05190af89cb75509bdae1f4",
 retainedAtCommit:"31ffda5c3881708a0962fe7735a8f42f24e18121",
 sourceCommit:"31ffda5c3881708a0962fe7735a8f42f24e18121",
 surfaceCensusScriptSha256:"9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
 surfaceContractSha256:"648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
});
export const V19_7_COMPLETE_SELECTOR=Object.freeze({path:"scripts/test-fixtures/catalog-record-v19.7-complete-selector.json",rawSha256:"085b08a7f5b66266b82e589906d329a6fd6f9f101904706b3fe8962d9c374d64",sourceCommit:V45_CHAIN_POLICY.sourceCommit});
export function readV19_7CompleteSelector(readFile){const bytes=readFile(V19_7_COMPLETE_SELECTOR.path);if(crypto.createHash("sha256").update(bytes).digest("hex")!==V19_7_COMPLETE_SELECTOR.rawSha256)throw Error("RESERVATION_PREDECESSOR_SELECTOR_HASH_MISMATCH");const fixture=JSON.parse(bytes.toString("utf8"));if(fixture.sourceCommit!==V19_7_COMPLETE_SELECTOR.sourceCommit)throw Error("RESERVATION_PREDECESSOR_SELECTOR_COMMIT_MISMATCH");return fixture;}
export function validateReservationPointsAuthorization(artifact){const {artifactCanonicalHash,...base}=artifact;return artifact.migrationId===V45_ID&&artifactCanonicalHash===V45_AUTHORIZED_HASH&&sha256Canonical(base)===V45_AUTHORIZED_HASH?[]:["RESERVATION_POINTS_EXACT_AUTHORIZATION_MISMATCH"];}
