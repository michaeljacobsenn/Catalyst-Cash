#!/usr/bin/env node
import { V50_ID, V50_CHAIN_POLICY, V51_ID, V51_CHAIN_POLICY, V52_ID, V52_CHAIN_POLICY, V54_ID, V54_CHAIN_POLICY } from "./catalog-census-acquisition-policy-authorization.mjs";
import { V49_ID, V49_CHAIN_POLICY } from "./catalog-census-finite-pilot-authorization.mjs";
import { V48_ID, V48_CHAIN_POLICY } from "./catalog-census-freshness-policy-authorization.mjs";
import { V47_ID, V47_CHAIN_POLICY } from "./catalog-census-github-closeout-authorization.mjs";
import {V46_ID,V46_CHAIN_POLICY} from "./catalog-full-owned-bonus-authorization.mjs";
import { V45_ID, V45_CHAIN_POLICY } from "./catalog-reservation-points-authorization.mjs";
import { V44_ID, V44_CHAIN_POLICY } from "./catalog-next-bonus-authorization.mjs";
import { V42_ID, V42_CHAIN_POLICY } from "./catalog-census-material-bonus-authorization.mjs";
import { V43_ID, V43_CHAIN_POLICY } from "./catalog-consolidated-bonus-authorization.mjs";
import crypto from "node:crypto";
import { V41_ID, V41_CHAIN_POLICY } from "./catalog-census-source-refresh-authorization.mjs";
import { V40_ID, V40_CHAIN_POLICY } from "./catalog-census-published-refresh-authorization.mjs";
import { V39_ID, V39_CHAIN_POLICY } from "./catalog-census-refresh-authorization.mjs";
import { execFileSync } from "node:child_process";
import { validateCensusSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import { EVIDENCED_FACT_ADMISSION_REASON, evidencedFactAdmissionsFor, validateEvidencedFactAdmission } from "./catalog-evidenced-fact-admission.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildCatalogSurfaceCensus,
  summarizeCatalogSurfaceCensus,
} from "./catalog-surface-census.mjs";
import { COVERAGE_UNIT_ROLES } from "./catalog-surface-inventory.mjs";
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXACT_SOURCE_CACHE = new Map();
// The committed chain head. Adopting a successor migration means moving this
// path forward in the same change that adds the successor's chain policy.
export const DEFAULT_ARTIFACT_PATH = "catalog/census-role-migration-v54.1.json";
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const ROLE_NAMES = Object.values(COVERAGE_UNIT_ROLES).sort();
const CHANGE_KINDS = new Set([
  "CANONICAL_TARGET_CHANGED",
  "IDENTITY_CHANGED",
  "ROLE_RECLASSIFIED",
  "SEMANTIC_IDENTITY_CHANGED",
  "SURFACE_MOVED",
  "VALUE_HASH_CHANGED",
]);
const REASONS = new Set([
  "EXPLICIT_ASSET_CLASSIFICATION",
  "EXPLICIT_DERIVED_DELIVERY_STATE",
  "EXPLICIT_DETERMINISTIC_POLICY",
  "CONTENT_PRESERVED_IDENTITY_CHANGE",
  "CONTROL_FLOW_NOT_EXTERNAL_FACT",
  "EXPLICIT_FACT_RECLASSIFICATION",
  "EVIDENCED_FACT_REFRESH",
  "EXTRACTED_DERIVED_IMPLEMENTATION",
  "FAIL_CLOSED_REPLACEMENT",
  "LIFECYCLE_TOMBSTONE",
  "RECORD_TOMBSTONE",
  "ROLE_METADATA_CONTENT_UPDATED",
  "SAME_BINDING_REPLICA",
  "SEMANTIC_OWNER_CORRECTION",
  "SOURCE_POLICY_RECLASSIFIED",
  "UNSIGNED_DELIVERY_RETIRED",
]);
const ADDITION_REASONS = new Set([
  "NEW_ASSET_UNIT",
  "NEW_DERIVED_DELIVERY_UNIT",
  "NEW_DETERMINISTIC_POLICY_UNIT",
  "NEW_FAIL_CLOSED_CLAIM",
  "NEW_REPLICA_UNIT",
  "NEW_SEMANTIC_SENTINEL",
  // A canonical fact record that replaces a record retired in the same
  // migration. Never assigned automatically: the builder assigns it only to the
  // units the caller names as superseding records, and validation ties every
  // such addition to a RECORD_TOMBSTONE mapping in the same table.
  "NEW_SUPERSEDING_RECORD",
  // A new canonical fact unit stated by retained official bytes. Never assigned
  // automatically: the builder assigns it only to the exact endpoints that
  // catalog-evidenced-fact-admission.mjs authorizes for the artifact's own
  // migrationId, and validation requires exactly that endpoint set.
  EVIDENCED_FACT_ADMISSION_REASON,
]);
// Offer supersession is expressed with existing unit identities only:
//   retired record fact unit  $/@id=<id>   --identity (RECORD_TOMBSTONE)-->  tombstone fact unit  $/@value=<id>
//   retired record delivery units          --collapse (RECORD_TOMBSTONE)-->   the same tombstone fact unit
//   superseding record units               --addition-->  NEW_SUPERSEDING_RECORD / delivery
// The tombstone keeps the retired identity in the census, so a superseded record
// never disappears, and the superseding record carries no inherited evidence.
const SUPERSESSION_SOURCE_PATH = /^\$\/@id=(.+)$/;
const SUPERSESSION_TOMBSTONE_PATH = /^\$\/@value=(.+)$/;
// Evidence-backed value refreshes of canonical facts keep their identity and cite
// the retained evidence artifact that proves the new value; the migration records
// identity continuity, the cited artifact carries the factual proof.
const EVIDENCE_REFERENCE_PATTERN = /\bevidence:[a-z0-9][a-z0-9.-]*#[a-f0-9]{64}\b/;
const GROUP_FIELDS = [
  "sourceSurfaceId",
  "targetSurfaceId",
  "signal",
  "origin",
  "sourceRole",
  "targetRole",
  "sourceCanonicalSignal",
  "targetCanonicalSignal",
  "changeKinds",
  "reasons",
];
const UNIT_FIELDS = [
  "coverageUnitId",
  "entityPath",
  "sourceCanonicalUnitId",
  "targetCanonicalUnitId",
  "sourceSemanticIdentityHash",
  "targetSemanticIdentityHash",
  "sourceValueHash",
  "targetValueHash",
];
const ENDPOINT_KEYS = [
  "surfaceId",
  "coverageUnitId",
  "signal",
  "origin",
  "entityPath",
  "role",
  "canonicalSignal",
  "canonicalUnitId",
  "semanticIdentityHash",
  "valueHash",
];
const V3_TOP_KEYS = [
  "schemaVersion",
  "type",
  "migrationId",
  "sourceSnapshot",
  "targetSnapshot",
  "reconciliation",
  "mappingSchema",
  "mappingGroups",
  "identityMappings",
  "collapseMappings",
  "additions",
  "unchangedUnitSetHash",
  "mappingCanonicalHash",
  "identityMappingCanonicalHash",
  "collapseMappingCanonicalHash",
  "additionCanonicalHash",
  "artifactCanonicalHash",
];
const V3_SOURCE_SNAPSHOT_KEYS = [
  "sourceCommit",
  "censusSchemaVersion",
  "contractVersion",
  "inventoryMetricVersion",
  "inventoryHash",
  "coverageUnitCount",
  "coverageUnitHash",
  "factUnitCount",
  "factUnitHash",
  "assetUnitCount",
  "assetUnitHash",
  "roleCounts",
  "roleBindingHash",
  "unitSetHash",
  "baselineCanonicalHash",
];
const V4_SOURCE_SNAPSHOT_KEYS = [
  "sourceCommit",
  "censusSchemaVersion",
  "contractVersion",
  "inventoryMetricVersion",
  "inventoryHash",
  "coverageUnitCount",
  "coverageUnitHash",
  "factUnitCount",
  "factUnitHash",
  "deterministicUnitCount",
  "deterministicUnitHash",
  "derivedUnitCount",
  "derivedUnitHash",
  "replicaUnitCount",
  "replicaUnitHash",
  "assetUnitCount",
  "assetUnitHash",
  "roleCounts",
  "inventoryRoleBindingHash",
  "roleBindingHash",
  "unitSetHash",
  "baselineCanonicalHash",
];
const PREDECESSOR_ATTESTATION_KEYS = [
  "artifactPath",
  "rawSha256",
  "artifactCanonicalHash",
  "reproducedAtCommit",
  "reproducedTargetSnapshotHash",
];
const RETAINED_PREDECESSOR_ATTESTATION_KEYS = [
  "artifactPath",
  "rawSha256",
  "artifactCanonicalHash",
  "retainedAtCommit",
  "reproducedTargetSnapshotHash",
];
const V4_TOP_KEYS = [...V3_TOP_KEYS, "predecessorAttestation"];
// Schema 5 is schema 4 plus `delistedEntities`: index and mirror entities (a
// baseline rowIds value, a module declaration entry) that name a record id
// retired by this same migration and therefore leave every listing except the
// tombstone. They are not coverage units, so no unit mapping can cite them.
const V5_TOP_KEYS = [...V4_TOP_KEYS, "delistedEntities"];
// Schema 6 records a reproducible exact-commit source independently from the
// byte-pinned predecessor. This is required when the predecessor artifact is
// retained but its target summary was synthesized rather than re-run at commit.
const SOURCE_ATTESTATION_KEYS = ["sourceCommit", "sourceSummarySha256", "sourceSummaryCanonicalHash", "surfaceCensusScriptSha256", "surfaceContractSha256"];
const V6_TOP_KEYS = [...V4_TOP_KEYS, "sourceAttestation"];
const DELISTED_ENTITY_KEYS = ["surfaceId", "signal", "origin", "entityPath", "retiredRecordId"];
const CHAINED_SCHEMA_VERSIONS = new Set([4, 5, 6]);
export function isChainedMigrationSchema(schemaVersion) {
  return CHAINED_SCHEMA_VERSIONS.has(schemaVersion);
}
// Each chained migration pins its own immediate predecessor. Policies are keyed by
// migrationId so that validating a predecessor applies that predecessor's own pin
// rather than the successor's, and so an unrecognised migrationId fails closed.
const MIGRATION_CHAIN_POLICIES = Object.freeze({
  "catalog-census-role-migration-v53.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v52.1.json",
    rawSha256: "5d852e37ad380b827b6f1cdf5fe13910452869f79e8116d6a7a92aa1c804df3c",
    artifactCanonicalHash: "3b5e2ec83d2288b2d666e5f11bea14335bff101212444282cacf522515c71816",
    retainedAtCommit: "3cd0d99398e5257b187d121a8a531fe13264165b",
    sourceCommit: "3cd0d99398e5257b187d121a8a531fe13264165b",
    surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
    surfaceContractSha256: "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
  }),
  [V54_ID]: V54_CHAIN_POLICY,
  [V52_ID]: V52_CHAIN_POLICY,
  [V51_ID]: V51_CHAIN_POLICY,
  [V50_ID]: V50_CHAIN_POLICY,
  [V49_ID]: V49_CHAIN_POLICY,
  [V48_ID]: V48_CHAIN_POLICY,
  [V47_ID]: V47_CHAIN_POLICY,
  [V46_ID]: V46_CHAIN_POLICY,
  [V45_ID]: V45_CHAIN_POLICY,
  [V44_ID]: V44_CHAIN_POLICY,
  [V43_ID]: V43_CHAIN_POLICY,
  [V42_ID]: V42_CHAIN_POLICY,
  [V41_ID]: V41_CHAIN_POLICY,
  [V40_ID]: V40_CHAIN_POLICY,
  [V39_ID]: V39_CHAIN_POLICY,
  // v38.1 (C1: the two-card pilot's scoped capture liveness — its approved scope and the report, judge-receipt and
  // semantic-source key sets — and the A6 capture standing policy schema 2's scoped standing credentials — the
  // standing capability, the pinned role-key key set and the new standing keys — all owned by APP_RUNTIME_CONFIG as
  // deterministic authorization protocol policy, as the A6 standing policy and pilot scopes are; additions and value
  // mappings only) chains to the immutable v37.1 head, with its source reproduced at eee1a054, whose census equals
  // the v37.1 target.
  "catalog-census-role-migration-v38.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v37.1.json",
    rawSha256: "eacc0698dafe1083641133545ecc0b8424b9752cebf4664d55fc4eb5d9b975ff",
    artifactCanonicalHash: "ef4357a8ebf5ed04dfdb7faeb0e9e74add764da15611e3c698641da5b508b12d",
    retainedAtCommit: "eee1a05426d1d732160ed7e6d339189d93b28070",
    sourceCommit: "eee1a05426d1d732160ed7e6d339189d93b28070",
    surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
    surfaceContractSha256: "648a840e78b61fa39e1e8ad7f3780cad8e6fd51ac104c5154a76342923e89d0a",
  }),
  // v37.1 (G0: the live 764b0b00 Worker's parity signals — the six record-control binding vars, the market
  // per-IP limit and the signing-key pin probe, owned as the live lineage owns them — plus the pinned catalog
  // signing key rotated to catalog-p256-2026-07-30; additions and value mappings only) chains to the immutable
  // v36.1 head, with its source reproduced at 52a77226, whose census equals the v36.1 target.
  "catalog-census-role-migration-v37.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v36.1.json",
    rawSha256: "177dc896706d623433591e7d58faab41057db0074664cc39d57f8d5661410217",
    artifactCanonicalHash: "22e2859aad669804d32322fa617afb62ecb8181e34a7e88ef1b48443634b380f",
    retainedAtCommit: "52a7722645fa147bea9e5cc22b48af5c31d39335",
    sourceCommit: "52a7722645fa147bea9e5cc22b48af5c31d39335",
    surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
    surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04",
  }),
  // v36.1 (R2: the approved A6 pilot capture scopes, one deterministic APP_RUNTIME_CONFIG unit per scope; additions
  // only) chains to the immutable v35.1 head, with its source reproduced at bc98c898, whose census equals the v35.1
  // target.
  "catalog-census-role-migration-v36.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v35.1.json",
    rawSha256: "93e0330ffa0fa1285bb5c9d8eb17e67f8d2935e2eb3c069b7865b5c4a25d6ed4",
    artifactCanonicalHash: "d5fe8ab15513534304f466122c8e4deeb862129f229e707081a4a9721948aee4",
    retainedAtCommit: "bc98c898d1acbe8e772d2c659838a110205b8fe8",
    sourceCommit: "bc98c898d1acbe8e772d2c659838a110205b8fe8",
    surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
    surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04",
  }),
  // v35.1 (evaluator-identity acceptance policy: the runtime's supported identities, the one
  // pinned v5 receipt and the per-identity provenance type; deterministic units only) chains
  // to the immutable v34.1 head, with its source reproduced at 5ebb0689, whose census equals
  // the v34.1 target.
  "catalog-census-role-migration-v35.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v34.1.json",
    rawSha256: "36bc4773a0ae1e55f48e4f931dc32f5b46386bdac2547688dba1c7a7a4f9d6fa",
    artifactCanonicalHash: "2d7746fd4c00da4279d5666092da35d5e7e644beaa7c337bc5420d2136ec3238",
    retainedAtCommit: "5ebb068906256df478bd9779345ca8ccbf45a808",
    sourceCommit: "5ebb068906256df478bd9779345ca8ccbf45a808",
    surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
    surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04",
  }),
  // v34.1 (restricted-reward programs: two evidence-bound canonical facts, the interim
  // card-to-program policy table, and the derived copy and module units that use them)
  // chains to the immutable v33.1 head, with its source reproduced at 8472e7d9, the
  // parent of the restricted-reward package, whose census equals the v33.1 target.
  "catalog-census-role-migration-v34.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v33.1.json",
    rawSha256: "153e276d2daac64388a7c15826a1dcbda2bd9e55bcc5d0e73bb55c7f52b2f20b",
    artifactCanonicalHash: "8c4b956bf87ac8a3a61e6b61d0328fbd8b9ff12a238f0f3602cae926d514ee8c",
    retainedAtCommit: "5b20d141dd7fecc5687553e2af1d8d4f7f696b74",
    sourceCommit: "8472e7d9c28d4fc9990814644fa59a400f4d1062",
    surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
    surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04",
  }),
  // v33.1 (A6 authority and standing-policy keys; deterministic units only)
  // chains to the immutable v32.1 head reproduced from the M2 base.
  "catalog-census-role-migration-v33.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v32.1.json",
    rawSha256: "d7e29fe7e9eab3524d100d92b7dbad16c9fab2c7a8ca74c1dac7929d5396e7a3",
    artifactCanonicalHash: "835daef399a47367ac58c0ef02a16ded8c12524f10011999e9d015d71ce638e5",
    retainedAtCommit: "742bf2a00aac47b1f137835f8673ae155dc4294a",
    sourceCommit: "0ab74cc64b9ea2498c64d9b4bff2b1cdcd61cdb7",
    surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb",
    surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04",
  }),
  // v32.1 (A6 revocation/supersession protocol keys; deterministic units only)
  // chains to v31.1, reproduced at its accepted census commit b118b0ed.
  "catalog-census-role-migration-v32.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v31.1.json",
    rawSha256: "c2ad49f03ad98b6f263909eee505570eb641fdfde3849c89ab02e296485a4e2a",
    artifactCanonicalHash: "6c03ffefa355880ede02aba800453eaf34ccf18eba170a2495b26316df19ec8b",
    reproducedAtCommit: "b118b0ed77a96ef47656389acf318a3c8e05f1fa",
  }),
  // v31.1 (bounded A6 authority issuance policy and runtime bindings; deterministic
  // units only) chains to v30.1, reproduced at its accepted census commit 53fc45d9.
  "catalog-census-role-migration-v31.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v30.1.json",
    rawSha256: "a279e83d1ffdf04338f1738e9cbcf446f8383fa23129427a7fc6cc86be9f8978",
    artifactCanonicalHash: "983a577f2faa0e4b8494129e12a20be7a071df284c1e9dabee904d927b2137cf",
    reproducedAtCommit: "53fc45d9cb2c0b00488167997945b4aae5d89e70",
  }),
  // v30.1 (accepted Option B per-record rewards runtime; derived units only) chains
  // to v29.1, reproduced at the accepted adoption commit a1e6657f.
  "catalog-census-role-migration-v30.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v29.1.json",
    rawSha256: "f82229944bf48a0491c94a1679b4389c2690bdf9b2f5e682849d50455c9c0c3e",
    artifactCanonicalHash: "3cab6792974dbd04059eed07bc8c857a24285f489f56e7f51ebc1b933e764cc3",
    reproducedAtCommit: "a1e6657f3602d92f39c6d3a075621ff8b7d51061",
  }),
  "catalog-census-role-migration-v29.1": Object.freeze({
  "artifactPath": "catalog/census-role-migration-v28.1.json",
  "rawSha256": "ccb06b42675e099afd28224527f6056583b29993ad6ce250732c6a7275880522",
  "artifactCanonicalHash": "14253bf56101ffcf70cf05ba4f35c56ca3d998ffd2b38fda3b635f6c091a157e",
  "reproducedAtCommit": "1ffcce0c94bf7e104f059f039253aa2ae7b4fa82"
}),
  "catalog-census-role-migration-v20.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v19.1.json",
    rawSha256: "6b0b3b5572e55030d9e54b95990fcc9fb26cc113f5e8fb7ed575b8c2d37eb066",
    artifactCanonicalHash: "a2de77d3b46837a5927a2ef954d1b3a5c8baf967339baba5f77638d39579e933",
    reproducedAtCommit: "82ea5b8fbd5b97649ffb2edde81f47573d61324d",
  }),
  "catalog-census-role-migration-v21.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v20.1.json",
    rawSha256: "66c4f0f175f6d8b5f765a41c9764a9f8c170b14c856dbb715652a578a38ff726",
    artifactCanonicalHash: "d3fd407d509679c8afa340159e424cebfa7c1905a6fee23851edd9ddd47a5c93",
    reproducedAtCommit: "e0f38daf8c8edfd70a654bd35992e0caaa665047",
  }),
  "catalog-census-role-migration-v22.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v21.1.json",
    rawSha256: "d337b0ada4e321a3303c5dcadd71e9822693293fe4366f4b0dc943ce3dc5b92d",
    artifactCanonicalHash: "98be05b65225503fcb20998f6b92664c91e7f5b11ec3630572d5d5b53d5f6c60",
    reproducedAtCommit: "b05c19fdd03454eac7401f2e716bd42526800d0d",
  }),
  "catalog-census-role-migration-v23.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v22.1.json",
    rawSha256: "5e17a6d57ddc7fcb84c9195a73075d717db507d240db8c20933c538fc72013bc",
    artifactCanonicalHash: "a7ae57363d00a1130a7cb0b4046bde3affa35689d26a62d0fccca47129cc03c7",
    reproducedAtCommit: "f0d4ad4a294ef7d15153358652ce7420c7280379",
  }),
  "catalog-census-role-migration-v24.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v23.1.json",
    rawSha256: "75c95face15b02f7be6c04c573048913bd49cb0677048696f73f870a82af9b63",
    artifactCanonicalHash: "3c59cf3881e866ed67c1c1c5751c19c7c8f6d4ff847bf0cae887c505d45ecc16",
    reproducedAtCommit: "167ebd629560537498fea9412b3720b908b60c1f",
  }),
  "catalog-census-role-migration-v25.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v24.1.json",
    rawSha256: "56b52f04a92ca0b618dd30bc966a92b49a7ecfd44272a4b3072a5195b8bde1fb",
    artifactCanonicalHash: "ec7683f55b0e96f723f075620c10b14428bed97ef533f91468dacaec6f59d9a2",
    reproducedAtCommit: "6c576b85c4c88fc469d990ff628c3ce0b6b1ba2c",
  }),
  "catalog-census-role-migration-v27.1": Object.freeze({
  "artifactPath": "catalog/census-role-migration-v26.1.json",
  "rawSha256": "a92c13fef3388897115ee04827da910e90dbfef6faf74258972bc1424d4f4ed9",
  "artifactCanonicalHash": "f2b6eba6bf3fc22e77b4e906727fe54e163ed8afe98282b661ed269ff1d13174",
  "reproducedAtCommit": "0420b7f29ff0f5322b3a080e262e6d32530e9add"
}),
  // v28.1 (offer supersession: Sapphire Preferred and Hyatt Business) chains to
  // v27.1; it becomes the head only when DEFAULT_ARTIFACT_PATH moves to it.
  "catalog-census-role-migration-v28.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v27.1.json",
    rawSha256: "0d233c5fe19b009348d94ff318bd3f44e2cdc5fdc93a629abff75d8ac0b11a40",
    artifactCanonicalHash: "99a20e67411a3a5a36e882cc5ba1e77248b2ef9458bc8d7460dc20d5d57628fb",
    reproducedAtCommit: "d7c0829e57cc6f97b36f4e7a9fe6634412ad0c69",
  }),
  "catalog-census-role-migration-v26.1": Object.freeze({
    artifactPath: "catalog/census-role-migration-v25.1.json",
    rawSha256: "3d1dd8668415f08b8f9c8323c520ef785b3933b0a1c6e5c196889a8dd17a1328",
    artifactCanonicalHash: "88c1f44a311f274401473eea6188d1d074b00b08993add527dd397c4816a14c2",
    reproducedAtCommit: "1b11118b4d91cd5dcfc955f06c9be7cc629522b8",
  }),
});
// The 13-identity runtime binding transition is a one-time v20.1 property, not a
// standing invariant of every chained migration.
const RUNTIME_BINDING_TRANSITION_MIGRATION_ID = "catalog-census-role-migration-v20.1";
const CHAIN_POLICY_FIELDS = ["artifactPath", "rawSha256", "artifactCanonicalHash", "reproducedAtCommit"];
const RETAINED_CHAIN_POLICY_FIELDS = ["artifactPath", "rawSha256", "artifactCanonicalHash", "retainedAtCommit"];
const EXACT_SOURCE_CHAIN_POLICY_FIELDS = [...RETAINED_CHAIN_POLICY_FIELDS, "sourceCommit", "surfaceCensusScriptSha256", "surfaceContractSha256"];
export function chainPolicyFor(migrationId) {
  return typeof migrationId === "string" && Object.hasOwn(MIGRATION_CHAIN_POLICIES, migrationId)
    ? MIGRATION_CHAIN_POLICIES[migrationId]
    : null;
}
// A caller may assert which policy it expects, but may never substitute one. The
// committed map is the only authority for which predecessor a migration chains to,
// so an asserted policy is accepted only when it is field-for-field identical to
// the resolved one, and any other value fails closed.
function chainPolicyAssertionMatches(asserted, resolved) {
  if (!asserted || typeof asserted !== "object" || Array.isArray(asserted)) return false;
  const fields = Object.hasOwn(resolved, "sourceCommit") ? EXACT_SOURCE_CHAIN_POLICY_FIELDS : Object.hasOwn(resolved, "retainedAtCommit") ? RETAINED_CHAIN_POLICY_FIELDS : CHAIN_POLICY_FIELDS;
  if (!exactKeys(asserted, fields)) return false;
  return fields.every((field) => asserted[field] === resolved[field]);
}

const TARGET_SNAPSHOT_KEYS = [
  "targetBaseCommit",
  "censusSchemaVersion",
  "contractVersion",
  "inventoryMetricVersion",
  "inventoryHash",
  "coverageUnitCount",
  "coverageUnitHash",
  "factUnitCount",
  "factUnitHash",
  "deterministicUnitCount",
  "deterministicUnitHash",
  "derivedUnitCount",
  "derivedUnitHash",
  "replicaUnitCount",
  "replicaUnitHash",
  "assetUnitCount",
  "assetUnitHash",
  "roleCounts",
  "inventoryRoleBindingHash",
  "roleBindingHash",
  "unitSetHash",
];
const RECONCILIATION_KEYS = [
  "sourceUnitCount",
  "targetUnitCount",
  "unchangedUnitCount",
  "mappedUnitCount",
  "identityMappedUnitCount",
  "collapsedSourceUnitCount",
  "addedUnitCount",
  "removedUnitCount",
  "mappingGroupCount",
];

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash("sha256").update(typeof value === "string" ? value : stableJson(value)).digest("hex");
}

function exactKeys(value, expected) {
  return Boolean(value)
    && typeof value === "object"
    && !Array.isArray(value)
    && stableJson(Object.keys(value).sort()) === stableJson([...expected].sort());
}

function sortedUniqueStrings(values, allowed = null) {
  return Array.isArray(values)
    && values.length > 0
    && new Set(values).size === values.length
    && values.every((value) => typeof value === "string" && value.length > 0 && (!allowed || allowed.has(value)))
    && values.every((value, index) => index === 0 || values[index - 1].localeCompare(value) < 0);
}

function validateRoleCounts(value, expectedTotal, field, errors) {
  if (!exactKeys(value, ROLE_NAMES)) {
    errors.push(`${field}:EXACT_ROLE_KEYS_REQUIRED`);
    return;
  }
  const total = ROLE_NAMES.reduce((sum, role) => {
    const count = value[role];
    if (!Number.isSafeInteger(count) || count < 0) errors.push(`${field}.${role}:NONNEGATIVE_INTEGER_REQUIRED`);
    return sum + (Number.isSafeInteger(count) ? count : 0);
  }, 0);
  if (total !== expectedTotal) errors.push(`${field}:ROLE_TOTAL_MISMATCH ${total} != ${expectedTotal}`);
}

function validateEndpoint(endpoint, field, errors) {
  if (!exactKeys(endpoint, ENDPOINT_KEYS)) {
    errors.push(`${field}:EXACT_KEYS_REQUIRED`);
    return;
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(endpoint.surfaceId || "")) errors.push(`${field}.surfaceId:INVALID`);
  for (const key of ["coverageUnitId", "signal", "origin", "entityPath"]) {
    if (typeof endpoint[key] !== "string" || endpoint[key].length === 0) errors.push(`${field}.${key}:NONBLANK_REQUIRED`);
  }
  if (!ROLE_NAMES.includes(endpoint.role)) errors.push(`${field}.role:INVALID`);
  if (!HASH_PATTERN.test(endpoint.semanticIdentityHash || "")) errors.push(`${field}.semanticIdentityHash:INVALID`);
  if (!HASH_PATTERN.test(endpoint.valueHash || "")) errors.push(`${field}.valueHash:INVALID`);
  if (endpoint.canonicalSignal !== null && (typeof endpoint.canonicalSignal !== "string" || endpoint.canonicalSignal.length === 0)) {
    errors.push(`${field}.canonicalSignal:NULL_OR_NONBLANK_REQUIRED`);
  }
  if (endpoint.canonicalUnitId !== null && (typeof endpoint.canonicalUnitId !== "string" || endpoint.canonicalUnitId.length === 0)) {
    errors.push(`${field}.canonicalUnitId:NULL_OR_NONBLANK_REQUIRED`);
  }
  if ([COVERAGE_UNIT_ROLES.CANONICAL_FACT, COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC].includes(endpoint.role)) {
    if (endpoint.canonicalSignal !== null || endpoint.canonicalUnitId !== endpoint.coverageUnitId) {
      errors.push(`${field}:CANONICAL_SELF_BINDING_REQUIRED`);
    }
  } else if (endpoint.role === COVERAGE_UNIT_ROLES.REPLICA) {
    if (!endpoint.canonicalSignal?.startsWith("collection:") || !endpoint.canonicalUnitId) {
      errors.push(`${field}:REPLICA_TARGET_REQUIRED`);
    }
  } else if (endpoint.canonicalSignal !== null || endpoint.canonicalUnitId !== null) {
    errors.push(`${field}:NONCANONICAL_TARGET_FORBIDDEN`);
  }
}

function endpointIdentity(endpoint) {
  return stableJson([
    endpoint.coverageUnitId,
    endpoint.signal,
    endpoint.origin,
    endpoint.entityPath,
  ]);
}

function unitSetHash(units) {
  return sha256([...units].sort((left, right) => stableJson(left).localeCompare(stableJson(right))));
}

function roleBindingHash(units) {
  return sha256(units.map((unit) => [
    unit.surfaceId,
    unit.coverageUnitId,
    unit.signal,
    unit.role,
    unit.canonicalSignal,
    unit.canonicalUnitId,
    unit.semanticIdentityHash,
  ]).sort((left, right) => stableJson(left).localeCompare(stableJson(right))));
}

function endpointFromUnit(surfaceId, unit) {
  return {
    surfaceId,
    coverageUnitId: unit.id,
    signal: unit.signal,
    origin: unit.origin,
    entityPath: unit.entityPath,
    role: unit.role,
    canonicalSignal: unit.canonicalSignal || null,
    canonicalUnitId: unit.canonicalUnitId ?? null,
    semanticIdentityHash: unit.semanticIdentityHash,
    valueHash: unit.valueHash,
  };
}

function flattenSummary(summary) {
  return summary.surfaces.flatMap((surface) =>
    surface.inventoryMetric.coverageUnits.map((unit) => endpointFromUnit(surface.id, unit)))
    .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
}

function uniqueEndpointMap(endpoints, label) {
  const result = new Map();
  for (const endpoint of endpoints) {
    const identity = endpointIdentity(endpoint);
    if (result.has(identity)) throw new Error(`${label}_IDENTITY_DUPLICATE ${identity}`);
    result.set(identity, endpoint);
  }
  return result;
}

function remapSelector(remap, side) {
  const nested = remap?.[side];
  if (nested && typeof nested === "object" && !Array.isArray(nested)) return nested;
  const signal = remap?.[side + "Signal"];
  const entityPath = remap?.[side + "EntityPath"];
  return {
    ...(signal ? { signal } : {}),
    ...(entityPath ? { entityPath } : {}),
  };
}

function selectUniqueEndpoint(endpointMap, selector, label) {
  const allowed = new Set(["coverageUnitId", "entityPath", "origin", "signal", "surfaceId"]);
  if (!selector || typeof selector !== "object" || Array.isArray(selector)) {
    throw new Error(label + "_SELECTOR_OBJECT_REQUIRED");
  }
  const keys = Object.keys(selector);
  if (keys.length === 0 || keys.some((key) => !allowed.has(key))) {
    throw new Error(label + "_SELECTOR_INVALID " + stableJson(selector));
  }
  const matches = [...endpointMap].filter(([, endpoint]) =>
    keys.every((key) => endpoint[key] === selector[key]));
  if (matches.length !== 1) {
    throw new Error(label + "_NOT_UNIQUE " + stableJson(selector) + " " + matches.length);
  }
  return matches[0];
}

function nonBlankRationale(value, fallback) {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : fallback;
}

function requiresExplicitFactDisposition(source, target) {
  return source.valueHash !== target.valueHash
    && [source.role, target.role].includes(COVERAGE_UNIT_ROLES.CANONICAL_FACT);
}

function mappingReasons(source, target) {
  const reasons = [];
  if (target.role === COVERAGE_UNIT_ROLES.REPLICA) {
    reasons.push("SAME_BINDING_REPLICA");
  } else if (source.role !== target.role) {
    const reasonByRole = {
      [COVERAGE_UNIT_ROLES.ASSET]: "EXPLICIT_ASSET_CLASSIFICATION",
      [COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC]: "EXPLICIT_DETERMINISTIC_POLICY",
      [COVERAGE_UNIT_ROLES.CANONICAL_FACT]: "EXPLICIT_FACT_RECLASSIFICATION",
      [COVERAGE_UNIT_ROLES.DERIVED]: "EXPLICIT_DERIVED_DELIVERY_STATE",
    };
    if (reasonByRole[target.role]) reasons.push(reasonByRole[target.role]);
  }
  if (source.surfaceId !== target.surfaceId) reasons.push("SEMANTIC_OWNER_CORRECTION");
  if (reasons.length === 0) reasons.push("ROLE_METADATA_CONTENT_UPDATED");
  return [...new Set(reasons)].sort();
}

function additionReason(target, supersedingRecordIdentities = new Set(), evidencedFactTargets = new Set()) {
  if (supersedingRecordIdentities.has(endpointIdentity(target))
    && target.role === COVERAGE_UNIT_ROLES.CANONICAL_FACT) {
    return "NEW_SUPERSEDING_RECORD";
  }
  if (target.role === COVERAGE_UNIT_ROLES.CANONICAL_FACT && evidencedFactTargets.has(stableJson(target))) {
    return EVIDENCED_FACT_ADMISSION_REASON;
  }
  if (target.signal.startsWith("semantic-registry:")) return "NEW_SEMANTIC_SENTINEL";
  if (target.signal.startsWith("table:src/modules/nearbyMerchants.ts#TRUSTED_")) {
    return "NEW_DETERMINISTIC_POLICY_UNIT";
  }
  if (target.signal.startsWith("claim:src/modules/rewardsBillsIntelligence.ts#")) {
    return "NEW_FAIL_CLOSED_CLAIM";
  }
  const reasonByRole = {
    [COVERAGE_UNIT_ROLES.ASSET]: "NEW_ASSET_UNIT",
    [COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC]: "NEW_DETERMINISTIC_POLICY_UNIT",
    [COVERAGE_UNIT_ROLES.DERIVED]: "NEW_DERIVED_DELIVERY_UNIT",
    [COVERAGE_UNIT_ROLES.REPLICA]: "NEW_REPLICA_UNIT",
  };
  const reason = reasonByRole[target.role];
  if (reason) return reason;
  throw new Error("UNCLASSIFIED_MIGRATION_ADDITION " + endpointIdentity(target));
}

function groupSameIdentityMappings(mappings) {
  const groups = new Map();
  for (const mapping of mappings) {
    if (endpointIdentity(mapping.source) !== endpointIdentity(mapping.target)) {
      throw new Error(`GROUPED_MAPPING_IDENTITY_CHANGED ${endpointIdentity(mapping.source)}`);
    }
    const group = {
      sourceSurfaceId: mapping.source.surfaceId,
      targetSurfaceId: mapping.target.surfaceId,
      signal: mapping.source.signal,
      origin: mapping.source.origin,
      sourceRole: mapping.source.role,
      targetRole: mapping.target.role,
      sourceCanonicalSignal: mapping.source.canonicalSignal,
      targetCanonicalSignal: mapping.target.canonicalSignal,
      changeKinds: mapping.changeKinds,
      reasons: mapping.reasons,
    };
    const key = stableJson(group);
    if (!groups.has(key)) groups.set(key, { ...group, units: [] });
    groups.get(key).units.push({
      coverageUnitId: mapping.source.coverageUnitId,
      entityPath: mapping.source.entityPath,
      sourceCanonicalUnitId: mapping.source.canonicalUnitId,
      targetCanonicalUnitId: mapping.target.canonicalUnitId,
      sourceSemanticIdentityHash: mapping.source.semanticIdentityHash,
      targetSemanticIdentityHash: mapping.target.semanticIdentityHash,
      sourceValueHash: mapping.source.valueHash,
      targetValueHash: mapping.target.valueHash,
    });
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      units: group.units.sort((left, right) => stableJson(left).localeCompare(stableJson(right))),
    }))
    .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
}

function roleCountsForUnits(units) {
  return Object.fromEntries(ROLE_NAMES.map((role) => [
    role,
    units.filter((unit) => unit.role === role).length,
  ]));
}

function sourceSnapshot(summary, { sourceCommit, baselineCanonicalHash }) {
  const units = flattenSummary(summary);
  return {
    sourceCommit,
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    roleCounts: roleCountsForUnits(units),
    roleBindingHash: roleBindingHash(units),
    unitSetHash: unitSetHash(units),
    baselineCanonicalHash,
  };
}

function chainedSourceSnapshot(summary, { sourceCommit, baselineCanonicalHash }) {
  const units = flattenSummary(summary);
  return {
    sourceCommit,
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    deterministicUnitCount: summary.deterministicUnitCount,
    deterministicUnitHash: summary.deterministicUnitHash,
    derivedUnitCount: summary.derivedUnitCount,
    derivedUnitHash: summary.derivedUnitHash,
    replicaUnitCount: summary.replicaUnitCount,
    replicaUnitHash: summary.replicaUnitHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    roleCounts: { ...summary.roleCounts },
    inventoryRoleBindingHash: summary.roleBindingHash,
    roleBindingHash: roleBindingHash(units),
    unitSetHash: unitSetHash(units),
    baselineCanonicalHash,
  };
}

function targetSnapshot(summary, { targetBaseCommit }) {
  const units = flattenSummary(summary);
  return {
    targetBaseCommit,
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    deterministicUnitCount: summary.deterministicUnitCount,
    deterministicUnitHash: summary.deterministicUnitHash,
    derivedUnitCount: summary.derivedUnitCount,
    derivedUnitHash: summary.derivedUnitHash,
    replicaUnitCount: summary.replicaUnitCount,
    replicaUnitHash: summary.replicaUnitHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    roleCounts: { ...summary.roleCounts },
    inventoryRoleBindingHash: summary.roleBindingHash,
    roleBindingHash: roleBindingHash(units),
    unitSetHash: unitSetHash(units),
  };
}

export function buildCatalogCensusRoleMigrationArtifact({
  sourceSummary,
  targetSummary,
  sourceCommit,
  targetBaseCommit,
  baselineCanonicalHash,
  migrationId,
  predecessorAttestation = null,
  sourceAttestation = null,
  identityRemaps = [],
  collapseRemaps = [],
  supersedingRecords = [],
  delistedEntities = [],
}) {
  if (!sourceSummary || !targetSummary) throw new TypeError("sourceSummary and targetSummary are required");
  if (!COMMIT_PATTERN.test(sourceCommit || "") || !COMMIT_PATTERN.test(targetBaseCommit || "")) {
    throw new TypeError("sourceCommit and targetBaseCommit must be commit hashes");
  }
  if (!HASH_PATTERN.test(baselineCanonicalHash || "")) {
    throw new TypeError("baselineCanonicalHash must be a SHA-256 hash");
  }
  if (typeof migrationId !== "string" || migrationId.length === 0) {
    throw new TypeError("migrationId is required");
  }

  const sourceUnits = flattenSummary(sourceSummary);
  const targetUnits = flattenSummary(targetSummary);
  const sourceByIdentity = uniqueEndpointMap(sourceUnits, "SOURCE");
  const targetByIdentity = uniqueEndpointMap(targetUnits, "TARGET");
  const unchanged = [];
  const groupedMappings = [];
  const unmatchedSource = new Map();
  const unmatchedTarget = new Map(targetByIdentity);

  for (const [identity, source] of sourceByIdentity) {
    const target = targetByIdentity.get(identity);
    if (!target) {
      unmatchedSource.set(identity, source);
      continue;
    }
    if (stableJson(source) === stableJson(target)) {
      unmatchedTarget.delete(identity);
      unchanged.push(target);
    } else if (requiresExplicitFactDisposition(source, target)) {
      unmatchedSource.set(identity, source);
    } else {
      unmatchedTarget.delete(identity);
      groupedMappings.push({
        source,
        target,
        changeKinds: expectedChangeKinds(source, target),
        reasons: mappingReasons(source, target),
      });
    }
  }

  const identityMappings = [];
  for (const remap of identityRemaps) {
    const [sourceIdentity, source] = selectUniqueEndpoint(
      unmatchedSource,
      remapSelector(remap, "source"),
      "IDENTITY_REMAP_SOURCE",
    );
    const [targetIdentity, target] = selectUniqueEndpoint(
      unmatchedTarget,
      remapSelector(remap, "target"),
      "IDENTITY_REMAP_TARGET",
    );
    unmatchedSource.delete(sourceIdentity);
    unmatchedTarget.delete(targetIdentity);
    identityMappings.push({
      source,
      target,
      changeKinds: expectedChangeKinds(source, target),
      reasons: [...new Set(remap.reasons || ["SEMANTIC_OWNER_CORRECTION"])].sort(),
      rationale: nonBlankRationale(remap.rationale, "Explicit one-to-one semantic identity migration."),
    });
  }

  const collapseMappings = [];
  for (const remap of collapseRemaps) {
    const [sourceIdentity, source] = selectUniqueEndpoint(
      unmatchedSource,
      remapSelector(remap, "source"),
      "COLLAPSE_REMAP_SOURCE",
    );
    const [, target] = selectUniqueEndpoint(
      targetByIdentity,
      remapSelector(remap, "target"),
      "COLLAPSE_REMAP_TARGET",
    );
    unmatchedSource.delete(sourceIdentity);
    collapseMappings.push({
      source,
      target,
      changeKinds: expectedChangeKinds(source, target),
      reasons: [...new Set(remap.reasons || ["SAME_BINDING_REPLICA"])].sort(),
      rationale: nonBlankRationale(remap.rationale, "Explicit many-to-one representation collapse."),
    });
  }

  if (unmatchedSource.size > 0) {
    throw new Error(
      "UNMAPPED_SOURCE_UNITS " + [...unmatchedSource.values()].map((endpoint) => endpointIdentity(endpoint)).join(" "),
    );
  }

  const supersedingRecordIdentities = new Set(supersedingRecords.map((selector) => {
    const [identity] = selectUniqueEndpoint(unmatchedTarget, selector, "SUPERSEDING_RECORD");
    return identity;
  }));
  const evidencedFactTargets = new Set(evidencedFactAdmissionsFor(migrationId).map((entry) => stableJson(entry.target)));
  const additions = [...unmatchedTarget.values()]
    .map((target) => ({ target, reason: additionReason(target, supersedingRecordIdentities, evidencedFactTargets) }))
    .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
  identityMappings.sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
  collapseMappings.sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
  const mappingGroups = groupSameIdentityMappings(groupedMappings);
  unchanged.sort((left, right) => stableJson(left).localeCompare(stableJson(right)));

  const chained = predecessorAttestation !== null;
  const sourceAttested = sourceAttestation !== null;
  const delisted = [...delistedEntities]
    .map((entry) => ({ ...entry }))
    .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
  if (delisted.length > 0 && !chained) throw new TypeError("delistedEntities require a chained migration");
  if (sourceAttested && !chained) throw new TypeError("sourceAttestation requires a chained migration");
  const artifact = {
    schemaVersion: sourceAttested ? 6 : delisted.length > 0 ? 5 : chained ? 4 : 3,
    type: "catalog-census-role-migration",
    migrationId,
    ...(chained ? { predecessorAttestation: { ...predecessorAttestation } } : {}),
    ...(sourceAttested ? { sourceAttestation: { ...sourceAttestation } } : {}),
    sourceSnapshot: chained
      ? chainedSourceSnapshot(sourceSummary, { sourceCommit, baselineCanonicalHash })
      : sourceSnapshot(sourceSummary, { sourceCommit, baselineCanonicalHash }),
    targetSnapshot: targetSnapshot(targetSummary, { targetBaseCommit }),
    reconciliation: {
      sourceUnitCount: sourceUnits.length,
      targetUnitCount: targetUnits.length,
      unchangedUnitCount: unchanged.length,
      mappedUnitCount: groupedMappings.length + identityMappings.length + collapseMappings.length,
      identityMappedUnitCount: identityMappings.length,
      collapsedSourceUnitCount: collapseMappings.length,
      addedUnitCount: additions.length,
      removedUnitCount: unmatchedSource.size,
      mappingGroupCount: mappingGroups.length,
    },
    mappingSchema: {
      groupFields: [...GROUP_FIELDS],
      unitFields: [...UNIT_FIELDS],
    },
    mappingGroups,
    identityMappings,
    collapseMappings,
    additions,
    ...(delisted.length > 0 ? { delistedEntities: delisted } : {}),
    unchangedUnitSetHash: unitSetHash(unchanged),
    mappingCanonicalHash: sha256(mappingGroups),
    identityMappingCanonicalHash: sha256(identityMappings),
    collapseMappingCanonicalHash: sha256(collapseMappings),
    additionCanonicalHash: sha256(additions),
  };
  artifact.artifactCanonicalHash = sha256(artifact);
  return artifact;
}

function expandGroup(group) {
  return group.units.map((unit) => ({
    source: {
      surfaceId: group.sourceSurfaceId,
      coverageUnitId: unit.coverageUnitId,
      signal: group.signal,
      origin: group.origin,
      entityPath: unit.entityPath,
      role: group.sourceRole,
      canonicalSignal: group.sourceCanonicalSignal,
      canonicalUnitId: unit.sourceCanonicalUnitId,
      semanticIdentityHash: unit.sourceSemanticIdentityHash,
      valueHash: unit.sourceValueHash,
    },
    target: {
      surfaceId: group.targetSurfaceId,
      coverageUnitId: unit.coverageUnitId,
      signal: group.signal,
      origin: group.origin,
      entityPath: unit.entityPath,
      role: group.targetRole,
      canonicalSignal: group.targetCanonicalSignal,
      canonicalUnitId: unit.targetCanonicalUnitId,
      semanticIdentityHash: unit.targetSemanticIdentityHash,
      valueHash: unit.targetValueHash,
    },
    changeKinds: group.changeKinds,
    reasons: group.reasons,
  }));
}

function validateSnapshot(snapshot, keys, field, errors) {
  if (!exactKeys(snapshot, keys)) {
    errors.push(`${field}:EXACT_KEYS_REQUIRED`);
    return;
  }
  for (const key of Object.keys(snapshot).filter((key) => key.endsWith("Hash"))) {
    if (!HASH_PATTERN.test(snapshot[key] || "")) errors.push(`${field}.${key}:INVALID_HASH`);
  }
  for (const key of Object.keys(snapshot).filter((key) => key.endsWith("Count"))) {
    if (!Number.isSafeInteger(snapshot[key]) || snapshot[key] < 0) errors.push(`${field}.${key}:INVALID_COUNT`);
  }
  const commit = snapshot.sourceCommit || snapshot.targetBaseCommit;
  if (!COMMIT_PATTERN.test(commit || "")) errors.push(`${field}:INVALID_COMMIT`);
  validateRoleCounts(snapshot.roleCounts, snapshot.coverageUnitCount, `${field}.roleCounts`, errors);
  if (snapshot.factUnitCount !== snapshot.roleCounts?.CANONICAL_FACT) errors.push(`${field}:FACT_COUNT_ROLE_MISMATCH`);
  if (snapshot.assetUnitCount !== snapshot.roleCounts?.ASSET) errors.push(`${field}:ASSET_COUNT_ROLE_MISMATCH`);
}

function expectedChangeKinds(source, target) {
  const kinds = [];
  if (endpointIdentity(source) !== endpointIdentity(target)) kinds.push("IDENTITY_CHANGED");
  if (source.surfaceId !== target.surfaceId) kinds.push("SURFACE_MOVED");
  if (source.role !== target.role) kinds.push("ROLE_RECLASSIFIED");
  if (source.canonicalSignal !== target.canonicalSignal || source.canonicalUnitId !== target.canonicalUnitId) {
    kinds.push("CANONICAL_TARGET_CHANGED");
  }
  if (source.semanticIdentityHash !== target.semanticIdentityHash) kinds.push("SEMANTIC_IDENTITY_CHANGED");
  if (source.valueHash !== target.valueHash) kinds.push("VALUE_HASH_CHANGED");
  return kinds.sort();
}

function validateExplicitMapping(mapping, field, errors) {
  if (!exactKeys(mapping, ["source", "target", "changeKinds", "reasons", "rationale"])) {
    errors.push(`${field}:EXACT_KEYS_REQUIRED`);
    return false;
  }
  validateEndpoint(mapping.source, `${field}.source`, errors);
  validateEndpoint(mapping.target, `${field}.target`, errors);
  if (!sortedUniqueStrings(mapping.changeKinds, CHANGE_KINDS)) errors.push(`${field}.changeKinds:INVALID`);
  if (!sortedUniqueStrings(mapping.reasons, REASONS)) errors.push(`${field}.reasons:INVALID`);
  if (typeof mapping.rationale !== "string"
    || mapping.rationale !== mapping.rationale.trim()
    || mapping.rationale.length === 0
    || mapping.rationale.length > 1000) {
    errors.push(`${field}.rationale:TRIMMED_NONBLANK_MAX_1000_REQUIRED`);
  }
  const expectedKinds = expectedChangeKinds(mapping.source, mapping.target);
  if (expectedKinds.length === 0 || stableJson(expectedKinds) !== stableJson(mapping.changeKinds)) {
    errors.push(`${field}:CHANGE_KIND_MISMATCH`);
  }
  const explicitFactReasons = new Set([
    "CONTROL_FLOW_NOT_EXTERNAL_FACT",
    "EVIDENCED_FACT_REFRESH",
    "FAIL_CLOSED_REPLACEMENT",
    "LIFECYCLE_TOMBSTONE",
    "RECORD_TOMBSTONE",
    "SOURCE_POLICY_RECLASSIFIED",
  ]);
  if (requiresExplicitFactDisposition(mapping.source, mapping.target)
    && !mapping.reasons.some((reason) => explicitFactReasons.has(reason))) {
    errors.push(`${field}:CANONICAL_FACT_VALUE_CHANGE_DISPOSITION_REQUIRED`);
  }
  validateSupersessionMappingShape(mapping, field, errors);
  return true;
}

function supersessionRecordId(endpoint, pattern) {
  const match = pattern.exec(String(endpoint?.entityPath || ""));
  return match ? match[1] : null;
}

// RECORD_TOMBSTONE and EVIDENCED_FACT_REFRESH carry structural obligations
// beyond the generic reason list, so they cannot be used as loose labels.
// (LIFECYCLE_TOMBSTONE keeps its historical v19.1 meaning and shape.)
function validateSupersessionMappingShape(mapping, field, errors) {
  const { source, target, reasons } = mapping;
  if (reasons.includes("RECORD_TOMBSTONE")) {
    const retiredId = supersessionRecordId(source, SUPERSESSION_SOURCE_PATH);
    const tombstoneId = supersessionRecordId(target, SUPERSESSION_TOMBSTONE_PATH);
    if (stableJson(reasons) !== stableJson(["RECORD_TOMBSTONE"])) {
      errors.push(`${field}:RECORD_TOMBSTONE_MUST_BE_THE_ONLY_REASON`);
    }
    if (!retiredId || !tombstoneId || retiredId !== tombstoneId) {
      errors.push(`${field}:RECORD_TOMBSTONE_IDENTITY_MISMATCH`);
    }
    // The tombstone list is a fact table of its own in the same surface; a
    // retired record's units may come from any table or delivery mirror of that
    // surface, so the origin may differ but the surface and identity may not.
    if (target.role !== COVERAGE_UNIT_ROLES.CANONICAL_FACT
      || source.surfaceId !== target.surfaceId
      || source.signal === target.signal) {
      errors.push(`${field}:RECORD_TOMBSTONE_TARGET_NOT_A_TOMBSTONE_FACT`);
    }
  }
  if (reasons.includes("EVIDENCED_FACT_REFRESH")) {
    if (stableJson(reasons) !== stableJson(["EVIDENCED_FACT_REFRESH"])
      || stableJson(mapping.changeKinds) !== stableJson(["VALUE_HASH_CHANGED"])
      || source.role !== COVERAGE_UNIT_ROLES.CANONICAL_FACT
      || target.role !== COVERAGE_UNIT_ROLES.CANONICAL_FACT) {
      errors.push(`${field}:EVIDENCED_FACT_REFRESH_REQUIRES_SAME_IDENTITY_FACT_VALUE_CHANGE`);
    }
    if (!EVIDENCE_REFERENCE_PATTERN.test(mapping.rationale || "")) {
      errors.push(`${field}:EVIDENCED_FACT_REFRESH_EVIDENCE_REFERENCE_REQUIRED`);
    }
  }
}

// Every superseding-record addition must sit in the same table (signal and
// origin) as a retired record fact unit that this migration tombstoned
// (identity-mapped with RECORD_TOMBSTONE), one for one, and every tombstoned
// retired record must be paired with exactly one superseding addition. A retired
// record with no successor is a plain retirement and must not be expressed
// through this reason; a successor without a tombstoned predecessor is an
// unexplained addition.
function validateSupersessionPairing(mappings, additions, errors) {
  const tombstonedByTable = new Map();
  for (const mapping of mappings) {
    if (!mapping.reasons.includes("RECORD_TOMBSTONE")
      || mapping.source.role !== COVERAGE_UNIT_ROLES.CANONICAL_FACT) continue;
    const key = stableJson([mapping.source.surfaceId, mapping.source.signal, mapping.source.origin]);
    tombstonedByTable.set(key, (tombstonedByTable.get(key) || 0) + 1);
  }
  const supersedingByTable = new Map();
  for (const addition of additions) {
    if (addition.reason !== "NEW_SUPERSEDING_RECORD") continue;
    const target = addition.target;
    if (target.role !== COVERAGE_UNIT_ROLES.CANONICAL_FACT
      || !supersessionRecordId(target, SUPERSESSION_SOURCE_PATH)) {
      errors.push("additions:NEW_SUPERSEDING_RECORD_MUST_BE_A_RECORD_FACT_UNIT");
      continue;
    }
    const key = stableJson([target.surfaceId, target.signal, target.origin]);
    supersedingByTable.set(key, (supersedingByTable.get(key) || 0) + 1);
  }
  const tables = new Set([...tombstonedByTable.keys(), ...supersedingByTable.keys()]);
  for (const key of tables) {
    if ((tombstonedByTable.get(key) || 0) !== (supersedingByTable.get(key) || 0)) {
      errors.push("supersession:TOMBSTONE_SUPERSEDING_RECORD_PARITY_MISMATCH " + key);
    }
  }
}

export function catalogCensusRoleMigrationValueHash(value) {
  return sha256(value);
}

function validatePredecessorAttestation(
  artifact,
  predecessorArtifact,
  predecessorRawBytes,
  errors,
  chainPolicy,
  resolveChainedArtifact = null,
) {
  const attestation = artifact.predecessorAttestation;
  const attestationKeys = artifact.schemaVersion === 6
    ? RETAINED_PREDECESSOR_ATTESTATION_KEYS : PREDECESSOR_ATTESTATION_KEYS;
  const commitField = artifact.schemaVersion === 6 ? "retainedAtCommit" : "reproducedAtCommit";
  if (!exactKeys(attestation, attestationKeys)) {
    errors.push("predecessorAttestation:EXACT_KEYS_REQUIRED");
    return;
  }
  if (attestation.artifactPath !== chainPolicy.artifactPath) {
    errors.push("predecessorAttestation.artifactPath:UNPINNED");
  }
  if (attestation.rawSha256 !== chainPolicy.rawSha256) {
    errors.push("predecessorAttestation.rawSha256:UNPINNED");
  }
  if (attestation.artifactCanonicalHash !== chainPolicy.artifactCanonicalHash) {
    errors.push("predecessorAttestation.artifactCanonicalHash:UNPINNED");
  }
  if (attestation[commitField] !== chainPolicy[commitField]) {
    errors.push(`predecessorAttestation.${commitField}:UNPINNED`);
  }
  if (!HASH_PATTERN.test(attestation.reproducedTargetSnapshotHash || "")) {
    errors.push("predecessorAttestation.reproducedTargetSnapshotHash:INVALID");
  }
  if (!predecessorArtifact || predecessorRawBytes == null) {
    errors.push("predecessorAttestation:VERIFIED_PREDECESSOR_REQUIRED");
    return;
  }
  let grandparentArtifact = null;
  let grandparentRawBytes = null;
  if (isChainedMigrationSchema(predecessorArtifact.schemaVersion)) {
    const predecessorPolicy = chainPolicyFor(predecessorArtifact.migrationId);
    if (!predecessorPolicy) {
      errors.push("predecessorAttestation:PREDECESSOR_CHAIN_POLICY_UNKNOWN");
      return;
    }
    if (!resolveChainedArtifact) {
      errors.push("predecessorAttestation:PREDECESSOR_CHAIN_UNRESOLVABLE");
      return;
    }
    const resolved = resolveChainedArtifact(predecessorPolicy.artifactPath);
    if (!resolved) {
      errors.push("predecessorAttestation:PREDECESSOR_CHAIN_UNRESOLVABLE");
      return;
    }
    grandparentArtifact = resolved.artifact;
    grandparentRawBytes = resolved.rawBytes;
  }
  const predecessorErrors = validateCatalogCensusRoleMigration({
    artifact: predecessorArtifact,
    predecessorArtifact: grandparentArtifact,
    predecessorRawBytes: grandparentRawBytes,
    resolveChainedArtifact,
  });
  if (predecessorErrors.length > 0) {
    errors.push("predecessorAttestation:PREDECESSOR_INVALID");
    return;
  }
  const rawHash = crypto.createHash("sha256").update(predecessorRawBytes).digest("hex");
  if (rawHash !== attestation.rawSha256) {
    errors.push("predecessorAttestation:RAW_HASH_MISMATCH");
  }
  if (predecessorArtifact.artifactCanonicalHash !== attestation.artifactCanonicalHash) {
    errors.push("predecessorAttestation:CANONICAL_HASH_MISMATCH");
  }
  if (
    sha256(predecessorArtifact.targetSnapshot) !==
    attestation.reproducedTargetSnapshotHash
  ) {
    errors.push("predecessorAttestation:TARGET_SNAPSHOT_HASH_MISMATCH");
  }
  if (artifact.schemaVersion !== 6 && artifact.sourceSnapshot.sourceCommit !== attestation.reproducedAtCommit) {
    errors.push("sourceSnapshot.sourceCommit:REPRODUCTION_COMMIT_MISMATCH");
  }
  if (
    artifact.sourceSnapshot.baselineCanonicalHash !==
    attestation.artifactCanonicalHash
  ) {
    errors.push("sourceSnapshot.baselineCanonicalHash:PREDECESSOR_MISMATCH");
  }
  if (artifact.schemaVersion !== 6) for (const key of TARGET_SNAPSHOT_KEYS.filter((key) => key !== "targetBaseCommit")) {
    if (
      stableJson(artifact.sourceSnapshot[key]) !==
      stableJson(predecessorArtifact.targetSnapshot[key])
    ) {
      errors.push(`sourceSnapshot:${key}:PREDECESSOR_TARGET_MISMATCH`);
    }
  }
}

function validateExactSourceAttestation(artifact, sourceSummary, sourceSummaryRawBytes, sourceInputs, errors) {
  const attestation = artifact.sourceAttestation;
  if (!exactKeys(attestation, SOURCE_ATTESTATION_KEYS)) {
    errors.push("sourceAttestation:EXACT_KEYS_REQUIRED");
    return;
  }
  if (attestation.sourceCommit !== artifact.sourceSnapshot.sourceCommit) {
    errors.push("sourceAttestation.sourceCommit:SOURCE_COMMIT_MISMATCH");
  }
  for (const key of SOURCE_ATTESTATION_KEYS.filter((key) => key !== "sourceCommit")) {
    if (!HASH_PATTERN.test(attestation[key] || "")) errors.push(`sourceAttestation.${key}:INVALID_HASH`);
  }
  if (sourceSummary != null) {
    const expectedSnapshot = chainedSourceSnapshot(sourceSummary, {
      sourceCommit: attestation.sourceCommit, baselineCanonicalHash: artifact.sourceSnapshot.baselineCanonicalHash,
    });
    if (stableJson(expectedSnapshot) !== stableJson(artifact.sourceSnapshot)) {
      errors.push("sourceSnapshot:EXACT_SOURCE_SUMMARY_MISMATCH");
    }
    if (sha256(sourceSummary) !== attestation.sourceSummaryCanonicalHash) {
      errors.push("sourceAttestation.sourceSummaryCanonicalHash:MISMATCH");
    }
    const raw = sourceSummaryRawBytes ?? Buffer.from(JSON.stringify(sourceSummary, null, 2) + "\n");
    if (crypto.createHash("sha256").update(raw).digest("hex") !== attestation.sourceSummarySha256) {
      errors.push("sourceAttestation.sourceSummarySha256:MISMATCH");
    }
  }
  if (sourceInputs != null) {
    if (!exactKeys(sourceInputs, ["surfaceCensusScriptRawBytes", "surfaceContractRawBytes"])) {
      errors.push("sourceAttestation:SOURCE_INPUTS_EXACT_KEYS_REQUIRED");
    } else {
      for (const [field, hashField] of [["surfaceCensusScriptRawBytes", "surfaceCensusScriptSha256"], ["surfaceContractRawBytes", "surfaceContractSha256"]]) {
        if (crypto.createHash("sha256").update(sourceInputs[field]).digest("hex") !== attestation[hashField]) {
          errors.push(`sourceAttestation.${hashField}:MISMATCH`);
        }
      }
    }
  }
}

function validateChainedRuntimeBindingTransition(
  artifact,
  mappings,
  collapseMappings,
  additions,
  errors,
) {
  const coreNames = new Set([
    "IDENTITY_SESSION_SECRET",
    "OPENAI_API_KEY",
    "REVENUECAT_SECRET_KEY",
    "RC_API_KEY",
    "REVENUECAT_WEBHOOK_AUTH_TOKEN",
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
  ]);
  const catalogNames = new Set([
    "CATALOG_CONTROL_HEARTBEAT_TOKEN",
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
    "CATALOG_SIGNING_KEY_ID",
    "CATALOG_CONTROL_STATUS_TOKEN",
    "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  ]);
  const expectedLeafNames = new Set([...coreNames, ...catalogNames]);
  const runtimeOrigin = "worker/src/lib/runtimeConfig.js";
  const sourceSignal = "table:worker/src/lib/runtimeConfig.js#REQUIRED_WORKER_SECRETS";
  const coreTargetSignal =
    "table:worker/src/lib/runtimeConfig.js#CORE_LIVENESS_WORKER_SECRET_NAMES";
  const catalogTargetSignal =
    "collection:worker/src/lib/runtimeConfig.js#CATALOG_READINESS_WORKER_BINDING_NAMES";
  const catalogReplicaSignal =
    "table:worker/src/lib/runtimeConfig.js#CATALOG_READINESS_WORKER_BINDING_NAMES";
  const derivedTargetSignal =
    "table:worker/src/lib/runtimeConfig.js#REQUIRED_WORKER_SECRETS";

  if (artifact.identityMappings.length !== 13) {
    errors.push("chainedRuntimeBindings:EXACTLY_13_IDENTITY_MAPPINGS_REQUIRED");
  }
  const mappedLeafNames = new Set();
  for (const [index, mapping] of artifact.identityMappings.entries()) {
    const field = `chainedRuntimeBindings.identityMappings[${index}]`;
    const leafName = String(mapping.source?.entityPath || "").replace(/^\$\/@value=/, "");
    const expectedTargetSignal = coreNames.has(leafName)
      ? coreTargetSignal
      : catalogNames.has(leafName)
        ? catalogTargetSignal
        : null;
    if (
      mapping.source?.surfaceId !== "APP_RUNTIME_CONFIG" ||
      mapping.target?.surfaceId !== "APP_RUNTIME_CONFIG" ||
      mapping.source?.origin !== runtimeOrigin ||
      mapping.target?.origin !== runtimeOrigin ||
      mapping.source?.signal !== sourceSignal ||
      mapping.target?.signal !== expectedTargetSignal ||
      mapping.source?.entityPath !== `$/@value=${leafName}` ||
      mapping.target?.entityPath !== mapping.source?.entityPath
    ) {
      errors.push(`${field}:UNEXPECTED_LEAF_IDENTITY`);
    }
    if (
      !expectedLeafNames.has(leafName) ||
      mappedLeafNames.has(leafName)
    ) {
      errors.push(`${field}:LEAF_SET_MISMATCH`);
    }
    mappedLeafNames.add(leafName);
    if (
      mapping.source?.role !== COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC ||
      mapping.target?.role !== COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC ||
      mapping.source?.valueHash !== mapping.target?.valueHash ||
      mapping.changeKinds?.includes("ROLE_RECLASSIFIED") ||
      mapping.changeKinds?.includes("VALUE_HASH_CHANGED")
    ) {
      errors.push(`${field}:ROLE_OR_VALUE_CHANGE_FORBIDDEN`);
    }
  }
  if (
    mappedLeafNames.size !== expectedLeafNames.size ||
    [...expectedLeafNames].some((name) => !mappedLeafNames.has(name))
  ) {
    errors.push("chainedRuntimeBindings:LEGACY_LEAF_SET_MISMATCH");
  }

  if (collapseMappings.length !== 0 || artifact.reconciliation.collapsedSourceUnitCount !== 0) {
    errors.push("chainedRuntimeBindings:COLLAPSE_FORBIDDEN");
  }
  if (artifact.reconciliation.removedUnitCount !== 0) {
    errors.push("chainedRuntimeBindings:REMOVAL_FORBIDDEN");
  }
  if (additions.length !== 8 || artifact.reconciliation.addedUnitCount !== 8) {
    errors.push("chainedRuntimeBindings:EXACTLY_8_ADDITIONS_REQUIRED");
  }
  const replicaLeafNames = new Set();
  const derivedPaths = new Set();
  for (const [index, addition] of additions.entries()) {
    const target = addition.target;
    if (
      target?.role === COVERAGE_UNIT_ROLES.REPLICA &&
      target?.surfaceId === "APP_RUNTIME_CONFIG" &&
      target?.origin === runtimeOrigin &&
      target?.signal === catalogReplicaSignal &&
      catalogNames.has(String(target.entityPath || "").replace(/^\$\/@value=/, ""))
    ) {
      replicaLeafNames.add(target.entityPath.replace(/^\$\/@value=/, ""));
      continue;
    }
    if (
      target?.role === COVERAGE_UNIT_ROLES.DERIVED &&
      target?.surfaceId === "APP_RUNTIME_CONFIG" &&
      target?.origin === runtimeOrigin &&
      target?.signal === derivedTargetSignal &&
      ["$/@spread=0", "$/@spread=1"].includes(target.entityPath)
    ) {
      derivedPaths.add(target.entityPath);
      continue;
    }
    errors.push(`chainedRuntimeBindings.additions[${index}]:UNEXPECTED_ADDITION`);
  }
  if (
    replicaLeafNames.size !== 6 ||
    [...catalogNames].some((name) => !replicaLeafNames.has(name))
  ) {
    errors.push("chainedRuntimeBindings:EXACTLY_6_CATALOG_REPLICAS_REQUIRED");
  }
  if (
    derivedPaths.size !== 2 ||
    !derivedPaths.has("$/@spread=0") ||
    !derivedPaths.has("$/@spread=1")
  ) {
    errors.push("chainedRuntimeBindings:EXACTLY_2_DERIVED_SPREADS_REQUIRED");
  }
  for (const mapping of mappings) {
    if (
      mapping.source.role !== mapping.target.role ||
      mapping.changeKinds.includes("ROLE_RECLASSIFIED")
    ) {
      errors.push("chainedRuntimeBindings:ROLE_RECLASSIFICATION_FORBIDDEN");
      break;
    }
  }

  const transitionCredit = stableJson({
    identityMappings: artifact.identityMappings,
    additions: artifact.additions,
  }).toLowerCase();
  if (/(?:raw|currentness)/.test(transitionCredit)) {
    errors.push("chainedRuntimeBindings:RAW_OR_CURRENTNESS_CREDIT_FORBIDDEN");
  }
  const allowedValueOnlySignals = new Set([
    "input:catalog/evidence/source-coverage-baseline.json",
    "input:catalog/stale-table-registry.json",
    "semantic-registry:APP_RUNTIME_CONFIG",
  ]);
  for (const [index, group] of artifact.mappingGroups.entries()) {
    const valueOnly = stableJson(group.changeKinds) === stableJson(["VALUE_HASH_CHANGED"]);
    if (
      !valueOnly ||
      group.sourceRole !== COVERAGE_UNIT_ROLES.DERIVED ||
      group.targetRole !== COVERAGE_UNIT_ROLES.DERIVED ||
      !allowedValueOnlySignals.has(group.signal) ||
      stableJson(group.reasons) !== stableJson(["ROLE_METADATA_CONTENT_UPDATED"]) ||
      /(?:raw|currentness)/i.test(group.signal)
    ) {
      errors.push(`chainedRuntimeBindings.mappingGroups[${index}]:UNBOUNDED_MAPPING_GROUP`);
    }
  }

  const source = artifact.sourceSnapshot;
  const target = artifact.targetSnapshot;
  if (target.coverageUnitCount !== source.coverageUnitCount + 8) {
    errors.push("chainedRuntimeBindings:COVERAGE_COUNT_DELTA_MISMATCH");
  }
  for (const key of ["factUnitCount", "deterministicUnitCount", "assetUnitCount"]) {
    if (target[key] < source[key]) {
      errors.push(`chainedRuntimeBindings:${key}:DECREASE_FORBIDDEN`);
    }
  }
  const expectedRoleDeltas = {
    ASSET: 0,
    CANONICAL_DETERMINISTIC: 0,
    CANONICAL_FACT: 0,
    DERIVED: 2,
    REPLICA: 6,
  };
  for (const role of ROLE_NAMES) {
    if (target.roleCounts[role] - source.roleCounts[role] !== expectedRoleDeltas[role]) {
      errors.push(`chainedRuntimeBindings:ROLE_DELTA_MISMATCH:${role}`);
    }
  }
}

function delistedRecordIdOf(entityPath) {
  return /(?:@id|@value)=([^/]+)$/.exec(String(entityPath || ""))?.[1] || null;
}

// A delisted entity must name exactly one record id that this migration
// retires through a RECORD_TOMBSTONE mapping; nothing else may be delisted.
function validateDelistedEntities(artifact, mappings, collapseMappings, errors) {
  const retiredIds = new Set([...mappings, ...collapseMappings]
    .filter((mapping) => mapping.reasons.includes("RECORD_TOMBSTONE"))
    .map((mapping) => supersessionRecordId(mapping.source, SUPERSESSION_SOURCE_PATH))
    .filter(Boolean));
  const entries = Array.isArray(artifact.delistedEntities) ? artifact.delistedEntities : [];
  if (!Array.isArray(artifact.delistedEntities) || entries.length === 0) {
    errors.push("delistedEntities:NONEMPTY_ARRAY_REQUIRED");
    return [];
  }
  const accepted = [];
  const seen = new Set();
  for (const [index, entry] of entries.entries()) {
    const field = `delistedEntities[${index}]`;
    if (!exactKeys(entry, DELISTED_ENTITY_KEYS)
      || DELISTED_ENTITY_KEYS.some((key) => typeof entry[key] !== "string" || entry[key].length === 0)) {
      errors.push(`${field}:INVALID`);
      continue;
    }
    if (index > 0 && stableJson(entries[index - 1]).localeCompare(stableJson(entry)) >= 0) {
      errors.push("delistedEntities:SORTED_UNIQUE_REQUIRED");
    }
    const key = stableJson([entry.surfaceId, entry.signal, entry.origin, entry.entityPath]);
    if (seen.has(key)) errors.push(`${field}:DUPLICATE`);
    seen.add(key);
    if (delistedRecordIdOf(entry.entityPath) !== entry.retiredRecordId || !retiredIds.has(entry.retiredRecordId)) {
      errors.push(`${field}:NOT_A_TOMBSTONED_RECORD_ID`);
      continue;
    }
    accepted.push(entry);
  }
  return accepted;
}

// The delisted entity must be absent from the current census; a still-listed
// entity would be an idle approval that could later mask an unrelated removal.
function compareDelistedEntities(summary, delistedEntities, errors) {
  for (const [index, entry] of delistedEntities.entries()) {
    const origin = summary.surfaces.find((surface) => surface.id === entry.surfaceId)
      ?.inventoryMetric.signals.find((signal) => signal.signal === entry.signal)
      ?.origins.find((candidate) => candidate.origin === entry.origin);
    if (!origin) {
      errors.push(`delistedEntities[${index}]:ORIGIN_NOT_IN_CURRENT_CENSUS`);
    } else if (origin.entityIds.includes(entry.entityPath)) {
      errors.push(`delistedEntities[${index}]:ENTITY_STILL_LISTED`);
    }
  }
}

function compareCurrentTarget(summary, artifact, mappings, collapseMappings, additions, errors) {
  const current = flattenSummary(summary);
  const currentByIdentity = new Map();
  for (const endpoint of current) {
    const key = endpointIdentity(endpoint);
    if (currentByIdentity.has(key)) errors.push(`CURRENT_IDENTITY_DUPLICATE ${key}`);
    currentByIdentity.set(key, endpoint);
  }
  const mappedIdentities = new Set();
  for (const [index, mapping] of mappings.entries()) {
    const key = endpointIdentity(mapping.target);
    mappedIdentities.add(key);
    const actual = currentByIdentity.get(key);
    if (!actual || stableJson(actual) !== stableJson(mapping.target)) {
      errors.push(`MAPPING_TARGET_MISMATCH mappings[${index}] ${key}`);
    }
  }
  for (const [index, mapping] of collapseMappings.entries()) {
    const key = endpointIdentity(mapping.target);
    const actual = currentByIdentity.get(key);
    if (!actual || stableJson(actual) !== stableJson(mapping.target)) {
      errors.push(`COLLAPSE_TARGET_MISMATCH collapseMappings[${index}] ${key}`);
    }
  }
  const additionIdentities = new Set();
  for (const [index, addition] of additions.entries()) {
    const key = endpointIdentity(addition.target);
    additionIdentities.add(key);
    const actual = currentByIdentity.get(key);
    if (!actual || stableJson(actual) !== stableJson(addition.target)) {
      errors.push(`ADDITION_TARGET_MISMATCH additions[${index}] ${key}`);
    }
  }
  const unchanged = current.filter((endpoint) => {
    const key = endpointIdentity(endpoint);
    return !mappedIdentities.has(key) && !additionIdentities.has(key);
  });
  if (unchanged.length !== artifact.reconciliation.unchangedUnitCount) {
    errors.push(`UNCHANGED_UNIT_COUNT_MISMATCH ${unchanged.length} != ${artifact.reconciliation.unchangedUnitCount}`);
  }
  if (unitSetHash(unchanged) !== artifact.unchangedUnitSetHash) errors.push("UNCHANGED_UNIT_SET_HASH_MISMATCH");
  const reconstructedSource = [
    ...unchanged,
    ...mappings.map((mapping) => mapping.source),
    ...collapseMappings.map((mapping) => mapping.source),
  ];
  const reconstructedTarget = [
    ...unchanged,
    ...mappings.map((mapping) => mapping.target),
    ...additions.map((addition) => addition.target),
  ];
  if (unitSetHash(reconstructedSource) !== artifact.sourceSnapshot.unitSetHash) {
    errors.push("SOURCE_UNIT_SET_HASH_MISMATCH");
  }
  if (roleBindingHash(reconstructedSource) !== artifact.sourceSnapshot.roleBindingHash) {
    errors.push("SOURCE_ROLE_BINDING_HASH_MISMATCH");
  }
  if (unitSetHash(reconstructedTarget) !== artifact.targetSnapshot.unitSetHash) {
    errors.push("TARGET_UNIT_SET_HASH_MISMATCH");
  }
  if (roleBindingHash(reconstructedTarget) !== artifact.targetSnapshot.roleBindingHash) {
    errors.push("TARGET_ROLE_BINDING_HASH_MISMATCH");
  }
  const expectedTarget = artifact.targetSnapshot;
  const comparisons = {
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    deterministicUnitCount: summary.deterministicUnitCount,
    deterministicUnitHash: summary.deterministicUnitHash,
    derivedUnitCount: summary.derivedUnitCount,
    derivedUnitHash: summary.derivedUnitHash,
    replicaUnitCount: summary.replicaUnitCount,
    replicaUnitHash: summary.replicaUnitHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    roleCounts: summary.roleCounts,
    inventoryRoleBindingHash: summary.roleBindingHash,
  };
  for (const [key, actual] of Object.entries(comparisons)) {
    if (stableJson(actual) !== stableJson(expectedTarget[key])) errors.push(`TARGET_SNAPSHOT_MISMATCH ${key}`);
  }
}

export function validateCatalogCensusRoleMigration({
  artifact,
  summary = null,
  predecessorArtifact = null,
  predecessorRawBytes = null,
  sourceSummary = null,
  sourceSummaryRawBytes = null,
  sourceInputs = null,
  // Assertion only. The authoritative policy always comes from artifact.migrationId;
  // a non-identical value is rejected rather than honoured.
  chainPolicy = null,
  resolveChainedArtifact = null,
} = {}) {
  const errors = [];
  const schemaVersion = artifact?.schemaVersion;
  const topKeys = schemaVersion === 6 ? V6_TOP_KEYS : schemaVersion === 5 ? V5_TOP_KEYS : schemaVersion === 4 ? V4_TOP_KEYS : V3_TOP_KEYS;
  if (!exactKeys(artifact, topKeys)) return ["artifact:EXACT_KEYS_REQUIRED"];
  errors.push(...validateCensusSupersessionAuthorization(artifact));
  errors.push(...validateEvidencedFactAdmission(artifact));
  if (![3, 4, 5, 6].includes(schemaVersion)) errors.push("artifact.schemaVersion:EXPECTED_3_4_5_OR_6");
  if (artifact.type !== "catalog-census-role-migration") errors.push("artifact.type:INVALID");
  if (typeof artifact.migrationId !== "string" || artifact.migrationId.length === 0) errors.push("artifact.migrationId:INVALID");
  validateSnapshot(
    artifact.sourceSnapshot,
    isChainedMigrationSchema(schemaVersion) ? V4_SOURCE_SNAPSHOT_KEYS : V3_SOURCE_SNAPSHOT_KEYS,
    "sourceSnapshot",
    errors,
  );
  validateSnapshot(artifact.targetSnapshot, TARGET_SNAPSHOT_KEYS, "targetSnapshot", errors);
  if (isChainedMigrationSchema(schemaVersion)) {
    const resolvedChainPolicy = chainPolicyFor(artifact.migrationId);
    if (!resolvedChainPolicy) {
      errors.push("artifact.migrationId:UNKNOWN_CHAIN_POLICY");
    } else if (chainPolicy != null && !chainPolicyAssertionMatches(chainPolicy, resolvedChainPolicy)) {
      errors.push("chainPolicy:OVERRIDE_FORBIDDEN");
    } else {
      validatePredecessorAttestation(
        artifact,
        predecessorArtifact,
        predecessorRawBytes,
        errors,
        resolvedChainPolicy,
        resolveChainedArtifact,
      );
    }
    if (schemaVersion === 6) {
      validateExactSourceAttestation(artifact, sourceSummary, sourceSummaryRawBytes, sourceInputs, errors);
    }
  }
  if (!exactKeys(artifact.reconciliation, RECONCILIATION_KEYS)) errors.push("reconciliation:EXACT_KEYS_REQUIRED");
  if (!exactKeys(artifact.mappingSchema, ["groupFields", "unitFields"])
    || stableJson(artifact.mappingSchema.groupFields) !== stableJson(GROUP_FIELDS)
    || stableJson(artifact.mappingSchema.unitFields) !== stableJson(UNIT_FIELDS)) {
    errors.push("mappingSchema:INVALID");
  }
  if (!Array.isArray(artifact.mappingGroups)
    || !Array.isArray(artifact.identityMappings)
    || !Array.isArray(artifact.collapseMappings)
    || !Array.isArray(artifact.additions)) {
    errors.push("mappingGroups/identityMappings/collapseMappings/additions:ARRAYS_REQUIRED");
    return [...new Set(errors)].sort();
  }
  if (artifact.mappingGroups.some((group, index) => index > 0
    && stableJson(artifact.mappingGroups[index - 1]).localeCompare(stableJson(group)) >= 0)) {
    errors.push("mappingGroups:SORTED_UNIQUE_REQUIRED");
  }
  const mappings = [];
  for (const [groupIndex, group] of artifact.mappingGroups.entries()) {
    const field = `mappingGroups[${groupIndex}]`;
    if (!exactKeys(group, [...GROUP_FIELDS, "units"])) {
      errors.push(`${field}:EXACT_KEYS_REQUIRED`);
      continue;
    }
    if (!ROLE_NAMES.includes(group.sourceRole) || !ROLE_NAMES.includes(group.targetRole)) errors.push(`${field}:INVALID_ROLE`);
    if (!sortedUniqueStrings(group.changeKinds, CHANGE_KINDS)) errors.push(`${field}.changeKinds:INVALID`);
    if (!sortedUniqueStrings(group.reasons, REASONS)) errors.push(`${field}.reasons:INVALID`);
    if (!Array.isArray(group.units) || group.units.length === 0) {
      errors.push(`${field}.units:NONEMPTY_ARRAY_REQUIRED`);
      continue;
    }
    if (group.units.some((unit, index) => index > 0
      && stableJson(group.units[index - 1]).localeCompare(stableJson(unit)) >= 0)) {
      errors.push(`${field}.units:SORTED_UNIQUE_REQUIRED`);
    }
    for (const [unitIndex, unit] of group.units.entries()) {
      if (!exactKeys(unit, UNIT_FIELDS)) {
        errors.push(`${field}.units[${unitIndex}]:EXACT_KEYS_REQUIRED`);
        continue;
      }
      const [mapping] = expandGroup({ ...group, units: [unit] });
      validateEndpoint(mapping.source, `${field}.units[${unitIndex}].source`, errors);
      validateEndpoint(mapping.target, `${field}.units[${unitIndex}].target`, errors);
      const expectedKinds = expectedChangeKinds(mapping.source, mapping.target);
      if (expectedKinds.length === 0 || stableJson(expectedKinds) !== stableJson(group.changeKinds)) {
        errors.push(`${field}.units[${unitIndex}]:CHANGE_KIND_MISMATCH`);
      }
      if (group.reasons.includes("RECORD_TOMBSTONE") || group.reasons.includes("EVIDENCED_FACT_REFRESH")) {
        errors.push(`${field}.units[${unitIndex}]:SUPERSESSION_REASON_REQUIRES_EXPLICIT_MAPPING`);
      }
      if (requiresExplicitFactDisposition(mapping.source, mapping.target)) {
        errors.push(`${field}.units[${unitIndex}]:EXPLICIT_CANONICAL_FACT_DISPOSITION_REQUIRED`);
      }
      mappings.push(mapping);
    }
  }
  if (artifact.identityMappings.some((mapping, index) => index > 0
    && stableJson(artifact.identityMappings[index - 1]).localeCompare(stableJson(mapping)) >= 0)) {
    errors.push("identityMappings:SORTED_UNIQUE_REQUIRED");
  }
  for (const [index, mapping] of artifact.identityMappings.entries()) {
    const field = `identityMappings[${index}]`;
    if (validateExplicitMapping(mapping, field, errors)) mappings.push(mapping);
  }
  if (artifact.collapseMappings.some((mapping, index) => index > 0
    && stableJson(artifact.collapseMappings[index - 1]).localeCompare(stableJson(mapping)) >= 0)) {
    errors.push("collapseMappings:SORTED_UNIQUE_REQUIRED");
  }
  const collapseMappings = [];
  for (const [index, mapping] of artifact.collapseMappings.entries()) {
    const field = `collapseMappings[${index}]`;
    if (validateExplicitMapping(mapping, field, errors)) collapseMappings.push(mapping);
  }
  const additions = [];
  for (const [index, addition] of artifact.additions.entries()) {
    if (!exactKeys(addition, ["target", "reason"]) || !ADDITION_REASONS.has(addition.reason)) {
      errors.push(`additions[${index}]:INVALID`);
      continue;
    }
    validateEndpoint(addition.target, `additions[${index}].target`, errors);
    // A new canonical fact carries an explicit disposition: a superseding record or
    // an evidence-bound admission. No other reason may introduce one.
    if (addition.target?.role === COVERAGE_UNIT_ROLES.CANONICAL_FACT
      && !["NEW_SUPERSEDING_RECORD", EVIDENCED_FACT_ADMISSION_REASON].includes(addition.reason)) {
      errors.push(`additions[${index}]:CANONICAL_FACT_ADDITION_DISPOSITION_REQUIRED`);
    }
    additions.push(addition);
  }
  validateSupersessionPairing(mappings, additions, errors);
  const delistedEntities = schemaVersion === 5 ? validateDelistedEntities(artifact, mappings, collapseMappings, errors) : [];
  const sourceIdentities = [
    ...mappings.map((mapping) => endpointIdentity(mapping.source)),
    ...collapseMappings.map((mapping) => endpointIdentity(mapping.source)),
  ];
  const targetIdentities = [
    ...mappings.map((mapping) => endpointIdentity(mapping.target)),
    ...additions.map((addition) => endpointIdentity(addition.target)),
  ];
  if (new Set(sourceIdentities).size !== sourceIdentities.length) errors.push("MAPPING_SOURCE_IDENTITY_DUPLICATE");
  if (new Set(targetIdentities).size !== targetIdentities.length) errors.push("MAPPING_TARGET_IDENTITY_DUPLICATE");
  const reconciliation = artifact.reconciliation;
  const safeCounts = Object.values(reconciliation || {}).every((value) => Number.isSafeInteger(value) && value >= 0);
  if (!safeCounts) errors.push("reconciliation:NONNEGATIVE_INTEGERS_REQUIRED");
  if (reconciliation.mappingGroupCount !== artifact.mappingGroups.length) errors.push("reconciliation:MAPPING_GROUP_COUNT_MISMATCH");
  if (reconciliation.mappedUnitCount !== mappings.length + collapseMappings.length) {
    errors.push("reconciliation:MAPPED_UNIT_COUNT_MISMATCH");
  }
  if (reconciliation.identityMappedUnitCount !== artifact.identityMappings.length) {
    errors.push("reconciliation:IDENTITY_MAPPED_UNIT_COUNT_MISMATCH");
  }
  if (reconciliation.collapsedSourceUnitCount !== collapseMappings.length) {
    errors.push("reconciliation:COLLAPSED_SOURCE_UNIT_COUNT_MISMATCH");
  }
  if (reconciliation.addedUnitCount !== additions.length) errors.push("reconciliation:ADDED_UNIT_COUNT_MISMATCH");
  if (reconciliation.removedUnitCount !== 0) errors.push("reconciliation:REMOVALS_FORBIDDEN");
  if (reconciliation.sourceUnitCount
    !== reconciliation.unchangedUnitCount + mappings.length + collapseMappings.length) {
    errors.push("reconciliation:SOURCE_CLOSURE_MISMATCH");
  }
  if (reconciliation.targetUnitCount !== reconciliation.unchangedUnitCount + mappings.length + additions.length) {
    errors.push("reconciliation:TARGET_CLOSURE_MISMATCH");
  }
  if (reconciliation.sourceUnitCount !== artifact.sourceSnapshot.coverageUnitCount
    || reconciliation.targetUnitCount !== artifact.targetSnapshot.coverageUnitCount) {
    errors.push("reconciliation:SNAPSHOT_COUNT_MISMATCH");
  }
  const reconciledRoles = { ...artifact.sourceSnapshot.roleCounts };
  for (const mapping of mappings) {
    reconciledRoles[mapping.source.role] -= 1;
    reconciledRoles[mapping.target.role] += 1;
  }
  for (const mapping of collapseMappings) reconciledRoles[mapping.source.role] -= 1;
  for (const addition of additions) reconciledRoles[addition.target.role] += 1;
  if (stableJson(reconciledRoles) !== stableJson(artifact.targetSnapshot.roleCounts)) {
    errors.push("reconciliation:ROLE_COHORT_MISMATCH");
  }
  if (artifact.mappingCanonicalHash !== sha256(artifact.mappingGroups)) errors.push("mappingCanonicalHash:MISMATCH");
  if (artifact.identityMappingCanonicalHash !== sha256(artifact.identityMappings)) {
    errors.push("identityMappingCanonicalHash:MISMATCH");
  }
  if (artifact.collapseMappingCanonicalHash !== sha256(artifact.collapseMappings)) {
    errors.push("collapseMappingCanonicalHash:MISMATCH");
  }
  if (artifact.additionCanonicalHash !== sha256(artifact.additions)) errors.push("additionCanonicalHash:MISMATCH");
  if (!HASH_PATTERN.test(artifact.unchangedUnitSetHash || "")) errors.push("unchangedUnitSetHash:INVALID");
  const withoutArtifactHash = { ...artifact };
  delete withoutArtifactHash.artifactCanonicalHash;
  if (artifact.artifactCanonicalHash !== sha256(withoutArtifactHash)) errors.push("artifactCanonicalHash:MISMATCH");
  if (isChainedMigrationSchema(schemaVersion) && artifact.migrationId === RUNTIME_BINDING_TRANSITION_MIGRATION_ID) {
    validateChainedRuntimeBindingTransition(
      artifact,
      mappings,
      collapseMappings,
      additions,
      errors,
    );
  }
  if (summary) {
    compareCurrentTarget(summary, artifact, mappings, collapseMappings, additions, errors);
    compareDelistedEntities(summary, delistedEntities, errors);
  }
  return [...new Set(errors)].sort();
}

export function preflightExactCatalogCensusSourcePolicy({ artifact, chainPolicy = null } = {}) {
  if (artifact?.schemaVersion !== 6) return { ok: true };
  const policy = chainPolicyFor(artifact.migrationId);
  if (!policy || !exactKeys(policy, EXACT_SOURCE_CHAIN_POLICY_FIELDS)) {
    return { ok: false, error: "sourceAttestation:TRUSTED_POLICY_REQUIRED" };
  }
  if (chainPolicy != null && !chainPolicyAssertionMatches(chainPolicy, policy)) {
    return { ok: false, error: "chainPolicy:OVERRIDE_FORBIDDEN" };
  }
  if (!exactKeys(artifact.sourceAttestation, SOURCE_ATTESTATION_KEYS)
    || !exactKeys(artifact.sourceSnapshot, V4_SOURCE_SNAPSHOT_KEYS)) {
    return { ok: false, error: "sourceAttestation:EXACT_SHAPE_REQUIRED" };
  }
  if (artifact.sourceAttestation.sourceCommit !== policy.sourceCommit
    || artifact.sourceSnapshot.sourceCommit !== policy.sourceCommit) {
    return { ok: false, error: "sourceAttestation:SOURCE_COMMIT_POLICY_MISMATCH" };
  }
  for (const field of ["surfaceCensusScriptSha256", "surfaceContractSha256"]) {
    if (artifact.sourceAttestation[field] !== policy[field]) {
      return { ok: false, error: `sourceAttestation.${field}:POLICY_MISMATCH` };
    }
  }
  return { ok: true, policy };
}

export function reproduceExactCatalogCensusSource({ artifact, root = DEFAULT_ROOT, chainPolicy = null, onSubprocess = null } = {}) {
  if (artifact?.schemaVersion !== 6) return { sourceSummary: null, sourceSummaryRawBytes: null, sourceInputs: null };
  const preflight = preflightExactCatalogCensusSourcePolicy({ artifact, chainPolicy });
  if (!preflight.ok) return preflight;
  const policy = preflight.policy;
  const cacheKey = `${path.resolve(root)}:${policy.sourceCommit}:${policy.surfaceCensusScriptSha256}:${policy.surfaceContractSha256}`;
  const cached = EXACT_SOURCE_CACHE.get(cacheKey);
  if (cached) return {
    sourceSummary: structuredClone(cached.sourceSummary),
    sourceSummaryRawBytes: Buffer.from(cached.sourceSummaryRawBytes),
    sourceInputs: {
      surfaceCensusScriptRawBytes: Buffer.from(cached.sourceInputs.surfaceCensusScriptRawBytes),
      surfaceContractRawBytes: Buffer.from(cached.sourceInputs.surfaceContractRawBytes),
    },
  };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-census-exact-source-"));
  const checkout = path.join(directory, "source");
  try {
    onSubprocess?.("git worktree add");
    execFileSync("git", ["worktree", "add", "--detach", checkout, policy.sourceCommit], { cwd: root, stdio: "pipe" });
    const nodeModules = path.join(root, "node_modules");
    if (!fs.existsSync(nodeModules)) return { error: "sourceAttestation:NODE_MODULES_UNAVAILABLE" };
    const sourceInputs = {
      surfaceCensusScriptRawBytes: fs.readFileSync(path.join(checkout, "scripts/catalog-surface-census.mjs")),
      surfaceContractRawBytes: fs.readFileSync(path.join(checkout, "catalog/surface-contract.json")),
    };
    for (const [field, hashField] of [["surfaceCensusScriptRawBytes", "surfaceCensusScriptSha256"], ["surfaceContractRawBytes", "surfaceContractSha256"]]) {
      if (crypto.createHash("sha256").update(sourceInputs[field]).digest("hex") !== policy[hashField]) {
        return { error: `sourceAttestation.${hashField}:CHECKOUT_PIN_MISMATCH` };
      }
    }
    fs.symlinkSync(nodeModules, path.join(checkout, "node_modules"), "dir");
    onSubprocess?.("source census");
    // A historical snapshot is reproduced at its SHA-pinned commit time, only
    // inside this read-only child. The current target census keeps the actual
    // clock; no current exemption, evidence date or live grant is renewed here.
    const committedSeconds = execFileSync("git", ["show", "-s", "--format=%ct", policy.sourceCommit], {
      cwd: root, encoding: "utf8",
    }).trim();
    const committedMs = Number(committedSeconds) * 1000;
    if (!/^[1-9]\d{0,11}$/.test(committedSeconds) || !Number.isSafeInteger(committedMs)
      || !Number.isFinite(new Date(committedMs).getTime())) {
      return { error: "sourceAttestation:COMMITTED_REFERENCE_TIME_INVALID" };
    }
    const censusFile = fs.realpathSync(path.join(checkout, "scripts/catalog-surface-census.mjs"));
    const historicalReplay = `
      const NativeDate = globalThis.Date;
      const reference = ${committedMs};
      globalThis.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [reference])); }
        static now() { return reference; }
      };
      process.argv = [process.execPath, ${JSON.stringify(censusFile)}, "--json"];
      await import(${JSON.stringify(pathToFileURL(censusFile).href)});
    `;
    const sourceSummaryRawBytes = execFileSync(process.execPath, ["--input-type=module", "--eval", historicalReplay], {
      cwd: checkout,
      maxBuffer: 128 * 1024 * 1024,
    });
    if (crypto.createHash("sha256").update(sourceSummaryRawBytes).digest("hex")
      !== artifact.sourceAttestation.sourceSummarySha256) {
      return { error: "sourceAttestation:EXACT_SOURCE_REPLAY_BYTES_MISMATCH" };
    }
    const exactSource = { sourceSummary: JSON.parse(sourceSummaryRawBytes.toString("utf8")), sourceSummaryRawBytes, sourceInputs };
    EXACT_SOURCE_CACHE.set(cacheKey, exactSource);
    return {
      sourceSummary: structuredClone(exactSource.sourceSummary),
      sourceSummaryRawBytes: Buffer.from(exactSource.sourceSummaryRawBytes),
      sourceInputs: {
        surfaceCensusScriptRawBytes: Buffer.from(exactSource.sourceInputs.surfaceCensusScriptRawBytes),
        surfaceContractRawBytes: Buffer.from(exactSource.sourceInputs.surfaceContractRawBytes),
      },
    };
  } catch (error) {
    return { error: `sourceAttestation:EXACT_SOURCE_REPRODUCTION_FAILED ${error.message}` };
  } finally {
    try { onSubprocess?.("git worktree remove"); execFileSync("git", ["worktree", "remove", "--force", checkout], { cwd: root, stdio: "pipe" }); } catch { fs.rmSync(checkout, { recursive: true, force: true }); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

export function runCatalogCensusRoleMigrationCheck({
  root = DEFAULT_ROOT,
  artifactPath = DEFAULT_ARTIFACT_PATH,
  chainPolicy = null,
  onSubprocess = null,
} = {}) {
  const absoluteArtifactPath = path.isAbsolute(artifactPath) ? artifactPath : path.join(root, artifactPath);
  let artifact;
  let artifactRawBytes;
  try {
    artifactRawBytes = fs.readFileSync(absoluteArtifactPath);
    artifact = JSON.parse(artifactRawBytes.toString("utf8"));
  } catch (error) {
    return { ok: false, errors: [`ARTIFACT_READ_ERROR ${error.message}`], absoluteArtifactPath };
  }
  const sourcePreflight = preflightExactCatalogCensusSourcePolicy({ artifact, chainPolicy });
  if (!sourcePreflight.ok) return { ok: false, errors: [sourcePreflight.error], artifact, absoluteArtifactPath };
  const census = buildCatalogSurfaceCensus({ root });
  if (census.errors.length > 0) {
    return {
      ok: false,
      errors: census.errors.map((error) => `CENSUS_ERROR ${error}`),
      artifact,
      absoluteArtifactPath,
    };
  }
  const summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  let predecessorArtifact = null;
  let predecessorRawBytes = null;
  // The pinned artifact must be a chained one. Every chain control lives behind
  // schemaVersion 4, so accepting a schema 3 artifact here would let a downgrade
  // skip predecessor pinning, chain verification and the migrationId policy
  // lookup entirely while still reporting a green gate.
  if (!isChainedMigrationSchema(artifact.schemaVersion)) {
    return {
      ok: false,
      errors: ["CHAINED_ARTIFACT_REQUIRED"],
      artifact,
      summary,
      absoluteArtifactPath,
    };
  }
  {
    const chainPolicy = chainPolicyFor(artifact.migrationId);
    if (!chainPolicy) {
      return {
        ok: false,
        errors: ["UNKNOWN_CHAIN_POLICY"],
        artifact,
        summary,
        absoluteArtifactPath,
      };
    }
    if (artifact.predecessorAttestation?.artifactPath !== chainPolicy.artifactPath) {
      return {
        ok: false,
        errors: ["PREDECESSOR_PATH_UNPINNED"],
        artifact,
        summary,
        absoluteArtifactPath,
      };
    }
    try {
      const predecessorPath = path.join(root, chainPolicy.artifactPath);
      predecessorRawBytes = fs.readFileSync(predecessorPath);
      predecessorArtifact = JSON.parse(predecessorRawBytes.toString("utf8"));
    } catch (error) {
      return {
        ok: false,
        errors: [`PREDECESSOR_READ_ERROR ${error.message}`],
        artifact,
        summary,
        absoluteArtifactPath,
      };
    }
  }
  const exactSource = reproduceExactCatalogCensusSource({ artifact, root, chainPolicy, onSubprocess });
  if (exactSource.error) {
    return { ok: false, errors: [exactSource.error], artifact, summary, absoluteArtifactPath };
  }
  const errors = validateCatalogCensusRoleMigration({
    artifact,
    summary,
    predecessorArtifact,
    predecessorRawBytes,
    ...(artifact.schemaVersion === 6 ? exactSource : {}),
    resolveChainedArtifact: (relative) => {
      try {
        const rawBytes = fs.readFileSync(path.join(root, relative));
        return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
      } catch {
        return null;
      }
    },
  });
  return {
    ok: errors.length === 0,
    errors,
    artifact,
    artifactRawBytes,
    predecessorArtifact,
    predecessorRawBytes,
    summary,
    absoluteArtifactPath,
  };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const args = new Set(process.argv.slice(2));
  const unknown = [...args].filter((arg) => arg !== "--json");
  if (unknown.length > 0) {
    console.error(`Unsupported catalog census role migration arguments: ${unknown.join(", ")}`);
    process.exitCode = 1;
  } else {
    const result = runCatalogCensusRoleMigrationCheck();
    if (!result.ok) {
      if (args.has("--json")) console.log(JSON.stringify(result, null, 2));
      else for (const error of result.errors) console.error(error);
      process.exitCode = 1;
    } else if (args.has("--json")) {
      console.log(JSON.stringify({
        ok: true,
        migrationId: result.artifact.migrationId,
        sourceUnitCount: result.artifact.reconciliation.sourceUnitCount,
        targetUnitCount: result.artifact.reconciliation.targetUnitCount,
        mappedUnitCount: result.artifact.reconciliation.mappedUnitCount,
        collapsedSourceUnitCount: result.artifact.reconciliation.collapsedSourceUnitCount,
        addedUnitCount: result.artifact.reconciliation.addedUnitCount,
        roleCounts: result.summary.roleCounts,
        roleBindingHash: result.summary.roleBindingHash,
        artifactCanonicalHash: result.artifact.artifactCanonicalHash,
      }, null, 2));
    } else {
      console.log(
        `Catalog census role migration passed: ${result.artifact.reconciliation.sourceUnitCount} source units -> `
        + `${result.artifact.reconciliation.targetUnitCount} target units; `
        + `${result.artifact.reconciliation.mappedUnitCount} mapped `
        + `(${result.artifact.reconciliation.collapsedSourceUnitCount} collapsed), `
        + `${result.artifact.reconciliation.addedUnitCount} added, 0 removed.`,
      );
    }
  }
}
