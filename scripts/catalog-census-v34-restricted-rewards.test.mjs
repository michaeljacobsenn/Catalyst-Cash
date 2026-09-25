import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_ARTIFACT_PATH,
  catalogCensusRoleMigrationValueHash,
  chainPolicyFor,
  preflightExactCatalogCensusSourcePolicy,
  reproduceExactCatalogCensusSource,
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import { evidencedFactAdmissionsFor, validateEvidencedFactAdmission } from "./catalog-evidenced-fact-admission.mjs";
import { validateCensusSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import { buildCatalogFloorMigrationAuthorization, runSurfaceInventoryFloorCheck } from "./catalog-surface-floors.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V34_PATH = "catalog/census-role-migration-v34.1.json";
const V33_PATH = "catalog/census-role-migration-v33.1.json";
const V34 = JSON.parse(fs.readFileSync(path.join(ROOT, V34_PATH), "utf8"));
const V33_RAW = fs.readFileSync(path.join(ROOT, V33_PATH));
const V33 = JSON.parse(V33_RAW.toString("utf8"));
const SOURCE_COMMIT = "8472e7d9c28d4fc9990814644fa59a400f4d1062";
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function validate(artifact, summary, source = {}) {
  return validateCatalogCensusRoleMigration({ artifact, summary, predecessorArtifact: V33, predecessorRawBytes: V33_RAW, resolveChainedArtifact, ...source });
}

function reproduceExactSourceSummary() {
  const exact = reproduceExactCatalogCensusSource({ artifact: V34, root: ROOT });
  if (exact.error) throw new Error(exact.error);
  return { summary: exact.sourceSummary, rawBytes: exact.sourceSummaryRawBytes, inputs: exact.sourceInputs };
}

function selfHash(artifact) {
  const { artifactCanonicalHash: _artifactCanonicalHash, ...withoutArtifactHash } = artifact;
  artifact.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(withoutArtifactHash);
  return artifact;
}

function writeTemporaryArtifact(prefix, artifact) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const artifactPath = path.join(directory, "artifact.json");
  fs.writeFileSync(artifactPath, JSON.stringify(artifact, null, 2) + "\n");
  return { directory, artifactPath };
}

describe("v34.1 chained migration for restricted-reward programs", () => {
  it("is the chain head and pins the byte-identical v33.1 predecessor", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V34_PATH);
    expect(V34.schemaVersion).toBe(6);
    expect(chainPolicyFor(V34.migrationId)).toEqual({ artifactPath: V33_PATH, rawSha256: crypto.createHash("sha256").update(V33_RAW).digest("hex"), artifactCanonicalHash: V33.artifactCanonicalHash, retainedAtCommit: "5b20d141dd7fecc5687553e2af1d8d4f7f696b74", sourceCommit: SOURCE_COMMIT, surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb", surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04" });
    expect(V34.sourceAttestation.sourceCommit).toBe(SOURCE_COMMIT);
    expect(V34.predecessorAttestation.reproducedTargetSnapshotHash).toBe(catalogCensusRoleMigrationValueHash(V33.targetSnapshot));
    expect(V34.sourceSnapshot.sourceCommit).toBe(V34.sourceAttestation.sourceCommit);
    // The source is the v33.1 target exactly: the restricted-reward package's parent census.
    for (const key of ["inventoryHash", "coverageUnitCount", "coverageUnitHash", "factUnitHash", "roleBindingHash", "unitSetHash"]) {
      expect(V34.sourceSnapshot[key]).toBe(V33.targetSnapshot[key]);
    }
    expect(validate(V34)).toEqual([]);
  });

  it("binds its source snapshot to exact-commit census bytes and refuses another source", () => {
    const source = reproduceExactSourceSummary();
    expect(validate(V34, null, { sourceSummary: source.summary, sourceSummaryRawBytes: source.rawBytes, sourceInputs: source.inputs })).toEqual([]);
    const mismatched = structuredClone(source.summary);
    mismatched.inventoryHash = "0".repeat(64);
    expect(validate(V34, null, { sourceSummary: mismatched, sourceSummaryRawBytes: source.rawBytes, sourceInputs: source.inputs }))
      .toEqual(expect.arrayContaining(["sourceSnapshot:EXACT_SOURCE_SUMMARY_MISMATCH", "sourceAttestation.sourceSummaryCanonicalHash:MISMATCH"]));
  }, 120_000);

  it("adds two evidence-bound facts and the derived units that use them, retiring nothing", () => {
    expect(V34.reconciliation).toMatchObject({ sourceUnitCount: 15616, targetUnitCount: 15624, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0, addedUnitCount: 8, removedUnitCount: 0 });
    expect(V34.targetSnapshot.factUnitCount).toBe(V34.sourceSnapshot.factUnitCount + 2);
    expect(V34.sourceSnapshot.derivedUnitCount + 6).toBe(V34.targetSnapshot.derivedUnitCount);
    expect(V34.sourceSnapshot.deterministicUnitHash).toBe(V34.targetSnapshot.deterministicUnitHash);
    expect(V34.sourceSnapshot.replicaUnitHash).toBe(V34.targetSnapshot.replicaUnitHash);
    expect(V34.sourceSnapshot.assetUnitHash).toBe(V34.targetSnapshot.assetUnitHash);
    expect(V34.identityMappings).toEqual([]); expect(V34.collapseMappings).toEqual([]); expect(V34.delistedEntities).toBeUndefined();
    const bySignal = (reason) => [...new Set(V34.additions.filter((addition) => addition.reason === reason).map((addition) => addition.target.signal))].sort();
    expect(bySignal("NEW_EVIDENCED_FACT_UNIT")).toEqual(["table:shared/restrictedRewardPrograms.js#RESTRICTED_REWARD_CURRENCIES"]);
    expect(new Set(V34.additions.map((addition) => addition.reason))).toEqual(new Set(["NEW_EVIDENCED_FACT_UNIT", "NEW_DERIVED_DELIVERY_UNIT"]));
    expect(V34.additions.filter((addition) => addition.target.role === "CANONICAL_FACT").map((addition) => addition.reason)).toEqual(["NEW_EVIDENCED_FACT_UNIT", "NEW_EVIDENCED_FACT_UNIT"]);
    expect(V34.mappingGroups.map((group) => group.signal).sort()).toEqual(["input:catalog/stale-table-registry.json", "module:src/modules/rewardsCatalog.js", "semantic-registry:HARDCODED_APP_FACTUAL_CLAIMS", "semantic-registry:REWARDS_CATALOG"]);
    expect(V34.mappingGroups.every((group) => group.sourceRole === group.targetRole && group.sourceRole !== "CANONICAL_FACT")).toBe(true);
    expect(validateEvidencedFactAdmission(V34)).toEqual([]);
    expect(evidencedFactAdmissionsFor(V34.migrationId)).toHaveLength(2);
    expect(validateCensusSupersessionAuthorization(V34)).toEqual([]);
  });

  it("refuses a fact addition without its evidence-bound authorization", () => {
    const relabelled = structuredClone(V34);
    for (const addition of relabelled.additions) if (addition.reason === "NEW_EVIDENCED_FACT_UNIT") addition.reason = "NEW_DERIVED_DELIVERY_UNIT";
    expect(validate(selfHash(relabelled))).toEqual(expect.arrayContaining(["additions[6]:CANONICAL_FACT_ADDITION_DISPOSITION_REQUIRED", "additions[7]:CANONICAL_FACT_ADDITION_DISPOSITION_REQUIRED", "EVIDENCED_FACT_ADMISSION_EXACT_ENDPOINTS_MISMATCH"]));
    const altered = structuredClone(V34);
    altered.additions.find((addition) => addition.reason === "NEW_EVIDENCED_FACT_UNIT").target.valueHash = "1".repeat(64);
    expect(validate(selfHash(altered))).toContain("EVIDENCED_FACT_ADMISSION_EXACT_ENDPOINTS_MISMATCH");
  });

  it("refuses untrusted source policy before any subprocess", () => {
    const calls = [];
    const substituted = structuredClone(V34);
    substituted.sourceAttestation.sourceCommit = "5b20d141dd7fecc5687553e2af1d8d4f7f696b74";
    substituted.sourceSnapshot.sourceCommit = "5b20d141dd7fecc5687553e2af1d8d4f7f696b74";
    selfHash(substituted);
    const { directory, artifactPath } = writeTemporaryArtifact("v34-policy-", substituted);
    try {
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath, onSubprocess: (call) => calls.push(call) })).toMatchObject({ ok: false, errors: ["sourceAttestation:SOURCE_COMMIT_POLICY_MISMATCH"] });
      expect(buildCatalogFloorMigrationAuthorization({ artifact: substituted, predecessorArtifact: V33, predecessorRawBytes: V33_RAW, resolveChainedArtifact, root: ROOT, onSubprocess: (call) => calls.push(call) })).toMatchObject({ ok: false, errors: ["MIGRATION_ARTIFACT_INVALID sourceAttestation:SOURCE_COMMIT_POLICY_MISMATCH"] });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
    const override = { ...chainPolicyFor(V34.migrationId), sourceCommit: "5b20d141dd7fecc5687553e2af1d8d4f7f696b74" };
    expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V34_PATH, chainPolicy: override, onSubprocess: (call) => calls.push(call) })).toMatchObject({ ok: false, errors: ["chainPolicy:OVERRIDE_FORBIDDEN"] });
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: selfHash({ ...structuredClone(V34), migrationId: "catalog-census-role-migration-v99.9" }) })).toEqual({ ok: false, error: "sourceAttestation:TRUSTED_POLICY_REQUIRED" });
    expect(calls).toEqual([]);
  });

  it("requires the exact source at migration and floor authorization gates", () => {
    const source = reproduceExactSourceSummary();
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V34_PATH });
    expect(result.ok).toBe(true); expect(validate(V34, result.summary, { sourceSummary: source.summary, sourceSummaryRawBytes: source.rawBytes, sourceInputs: source.inputs })).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({ artifact: V34, predecessorArtifact: V33, predecessorRawBytes: V33_RAW, resolveChainedArtifact, root: ROOT })).toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    expect(runSurfaceInventoryFloorCheck({ root: ROOT, migrationArtifactPath: V34_PATH }).migrationAuthorization).toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    const substituted = structuredClone(V34);
    const substitutedSummary = structuredClone(source.summary);
    substitutedSummary.inventoryHash = "0".repeat(64);
    const substitutedRawBytes = Buffer.from(JSON.stringify(substitutedSummary, null, 2) + "\n");
    substituted.sourceSnapshot.inventoryHash = substitutedSummary.inventoryHash;
    substituted.sourceAttestation.sourceSummaryCanonicalHash = catalogCensusRoleMigrationValueHash(substitutedSummary);
    substituted.sourceAttestation.sourceSummarySha256 = crypto.createHash("sha256").update(substitutedRawBytes).digest("hex");
    selfHash(substituted);
    const { directory, artifactPath } = writeTemporaryArtifact("v34-substituted-source-", substituted);
    try {
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath })).toMatchObject({ ok: false, errors: expect.arrayContaining(["sourceSnapshot:EXACT_SOURCE_SUMMARY_MISMATCH", "sourceAttestation.sourceSummaryCanonicalHash:MISMATCH", "sourceAttestation.sourceSummarySha256:MISMATCH"]) });
      expect(buildCatalogFloorMigrationAuthorization({ artifact: substituted, predecessorArtifact: V33, predecessorRawBytes: V33_RAW, resolveChainedArtifact, root: ROOT })).toMatchObject({ ok: false, errors: expect.arrayContaining(["MIGRATION_ARTIFACT_INVALID sourceSnapshot:EXACT_SOURCE_SUMMARY_MISMATCH"]) });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }, 240_000);
});
