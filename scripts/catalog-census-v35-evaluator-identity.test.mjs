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
  reproduceExactCatalogCensusSource,
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import { validateCensusSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import { buildCatalogFloorMigrationAuthorization, runSurfaceInventoryFloorCheck } from "./catalog-surface-floors.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V35_PATH = "catalog/census-role-migration-v35.1.json";
const V34_PATH = "catalog/census-role-migration-v34.1.json";
const V35 = JSON.parse(fs.readFileSync(path.join(ROOT, V35_PATH), "utf8"));
const V34_RAW = fs.readFileSync(path.join(ROOT, V34_PATH));
const V34 = JSON.parse(V34_RAW.toString("utf8"));
const SOURCE_COMMIT = "5ebb068906256df478bd9779345ca8ccbf45a808";
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function validate(artifact, summary, source = {}) {
  return validateCatalogCensusRoleMigration({ artifact, summary, predecessorArtifact: V34, predecessorRawBytes: V34_RAW, resolveChainedArtifact, ...source });
}

function selfHash(artifact) {
  const { artifactCanonicalHash: _artifactCanonicalHash, ...withoutArtifactHash } = artifact;
  artifact.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(withoutArtifactHash);
  return artifact;
}

describe("v35.1 chained migration for the evaluator-identity acceptance policy", () => {
  it("is the chain head and pins the byte-identical v34.1 predecessor", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V35_PATH);
    expect(V35.schemaVersion).toBe(6);
    expect(chainPolicyFor(V35.migrationId)).toEqual({ artifactPath: V34_PATH, rawSha256: crypto.createHash("sha256").update(V34_RAW).digest("hex"), artifactCanonicalHash: V34.artifactCanonicalHash, retainedAtCommit: SOURCE_COMMIT, sourceCommit: SOURCE_COMMIT, surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb", surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04" });
    expect(V35.predecessorAttestation.reproducedTargetSnapshotHash).toBe(catalogCensusRoleMigrationValueHash(V34.targetSnapshot));
    // The source is the v34.1 target exactly: the census of 5ebb0689.
    for (const key of ["inventoryHash", "coverageUnitCount", "coverageUnitHash", "factUnitHash", "roleBindingHash", "unitSetHash"]) {
      expect(V35.sourceSnapshot[key]).toBe(V34.targetSnapshot[key]);
    }
    expect(validate(V35)).toEqual([]);
  });

  it("adds only the three deterministic acceptance-policy tables and retires nothing", () => {
    expect(V35.reconciliation).toMatchObject({ sourceUnitCount: 15624, targetUnitCount: 15644, identityMappedUnitCount: 0,
      collapsedSourceUnitCount: 0, addedUnitCount: 20, removedUnitCount: 0 });
    expect(V35.targetSnapshot.factUnitCount).toBe(V35.sourceSnapshot.factUnitCount);
    expect(V35.targetSnapshot.factUnitHash).toBe(V35.sourceSnapshot.factUnitHash);
    expect(V35.targetSnapshot.derivedUnitHash).toBe(V35.sourceSnapshot.derivedUnitHash);
    expect(V35.additions.every((addition) => addition.reason === "NEW_DETERMINISTIC_POLICY_UNIT"
      && addition.target.role === "CANONICAL_DETERMINISTIC" && addition.target.surfaceId === "REWARDS_CATALOG")).toBe(true);
    expect([...new Set(V35.additions.map((addition) => addition.target.signal))].sort()).toEqual([
      "table:shared/catalogValueHash.js#NATIVE_DERIVED_PROVENANCE_TYPES",
      "table:src/modules/rewardsEvidenceRuntime.js#HISTORICAL_V5_REWARDS_EVIDENCE_OBSERVATIONS",
      "table:src/modules/rewardsEvidenceRuntime.js#HISTORICAL_V5_REWARDS_EVIDENCE_RECEIPT_HASHES",
      "table:src/modules/rewardsEvidenceRuntime.js#SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSIONS",
    ]);
    expect(V35.mappingGroups.map((group) => group.signal).sort()).toEqual(["input:catalog/stale-table-registry.json", "semantic-registry:REWARDS_CATALOG"]);
    expect(V35.mappingGroups.every((group) => group.sourceRole === group.targetRole && group.sourceRole !== "CANONICAL_FACT")).toBe(true);
    expect(V35.identityMappings).toEqual([]); expect(V35.collapseMappings).toEqual([]); expect(V35.delistedEntities).toBeUndefined();
    expect(validateCensusSupersessionAuthorization(V35)).toEqual([]);
  });

  it("refuses an addition presented as a canonical fact", () => {
    const relabelled = structuredClone(V35);
    relabelled.additions[0].target.role = "CANONICAL_FACT";
    expect(validate(selfHash(relabelled))).not.toEqual([]);
  });

  it("requires the exact source at migration and floor authorization gates", () => {
    const exact = reproduceExactCatalogCensusSource({ artifact: V35, root: ROOT });
    expect(exact.error).toBeUndefined();
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V35_PATH });
    expect(result.ok).toBe(true);
    expect(validate(V35, result.summary, { sourceSummary: exact.sourceSummary, sourceSummaryRawBytes: exact.sourceSummaryRawBytes, sourceInputs: exact.sourceInputs })).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({ artifact: V35, predecessorArtifact: V34, predecessorRawBytes: V34_RAW, resolveChainedArtifact, root: ROOT }))
      .toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    expect(runSurfaceInventoryFloorCheck({ root: ROOT, migrationArtifactPath: V35_PATH }).migrationAuthorization)
      .toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    const substituted = structuredClone(V35);
    substituted.sourceSnapshot.inventoryHash = "0".repeat(64);
    selfHash(substituted);
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "v35-substituted-source-"));
    try {
      const artifactPath = path.join(directory, "artifact.json");
      fs.writeFileSync(artifactPath, JSON.stringify(substituted, null, 2) + "\n");
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath })).toMatchObject({ ok: false });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }, 240_000);
});
