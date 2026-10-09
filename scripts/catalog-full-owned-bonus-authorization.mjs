import crypto from "node:crypto";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
export const V46_ID="catalog-census-role-migration-v46.1";
export const V46_AUTHORIZED_HASH="066c4260db77a899d461c2a559aef06f9e44e56c039aead491c537beaf46a80f";
export const V46_CHAIN_POLICY=Object.freeze({
  "artifactPath": "catalog/census-role-migration-v45.1.json",
  "rawSha256": "7cfb042a1ca4251790601fa64a17b3f92f96dd52037b46394b293e6b2c7d76cb",
  "artifactCanonicalHash": "b9cd330d5ea663e0833dc54d821d443fb9833819bc643363ab61aaf58b00eeae",
  "retainedAtCommit": "d262ca9d91b5ecf62c4698979d88eaeb04a12950",
  "sourceCommit": "d262ca9d91b5ecf62c4698979d88eaeb04a12950",
  "surfaceCensusScriptSha256": "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
  "surfaceContractSha256": "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a"
});
export const V19_8_ID="catalog-record-supersession-v19.8";
export const V19_8_AUTHORIZED_HASH="1aa527a33457edb788146f69e6bce142b4239402789f9f9450d9bb8fe810ee44";
export const V19_8_CHAIN_POLICY=Object.freeze({
  "artifactPath": "catalog/record-supersession-v19.8.json",
  "predecessorArtifactPath": "catalog/record-supersession-v19.7.json",
  "predecessorRawSha256": "06499af3e61e2625fcd8f9996870b26f9f75381aaf142be384180c0a9f978290",
  "predecessorCanonicalHash": "274f585ed964f00e0e8cbf2a979e6e8285e18cd2b4c331418e1d3970cbb278e6"
});
export const V19_7_V45_COMPLETE_SELECTOR=Object.freeze({
  "path": "scripts/test-fixtures/catalog-record-v19.7-v45-complete-selector.json",
  "rawSha256": "2ee604be29207fdac121e9738d1f98f68efebf7401f4c4b02f81c83d490d618e",
  "sourceCommit": "d262ca9d91b5ecf62c4698979d88eaeb04a12950"
});
export function readV19_7V45CompleteSelector(readFile){const bytes=readFile(V19_7_V45_COMPLETE_SELECTOR.path);if(crypto.createHash("sha256").update(bytes).digest("hex")!==V19_7_V45_COMPLETE_SELECTOR.rawSha256)throw Error("FULL_OWNED_PREDECESSOR_SELECTOR_HASH_MISMATCH");const fixture=JSON.parse(bytes.toString("utf8"));if(fixture.sourceCommit!==V19_7_V45_COMPLETE_SELECTOR.sourceCommit)throw Error("FULL_OWNED_PREDECESSOR_SELECTOR_COMMIT_MISMATCH");return fixture;}
export function validateFullOwnedBonusAuthorization(artifact){const {artifactCanonicalHash,...base}=artifact;const record=artifact.supersessionId===V19_8_ID;const expectedHash=record?V19_8_AUTHORIZED_HASH:V46_AUTHORIZED_HASH;return (record||artifact.migrationId===V46_ID)&&artifactCanonicalHash===expectedHash&&sha256Canonical(base)===expectedHash?[]:[record?"FULL_OWNED_RECORD_EXACT_AUTHORIZATION_MISMATCH":"FULL_OWNED_CENSUS_EXACT_AUTHORIZATION_MISMATCH"];}
