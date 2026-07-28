import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v19.1.json"), "utf8"),
);

function groupedTargets(artifact = ARTIFACT) {
  return artifact.mappingGroups.flatMap((group) => group.units.map((unit) => ({
    coverageUnitId: unit.coverageUnitId,
    canonicalUnitId: unit.targetCanonicalUnitId,
    role: group.targetRole,
    reasons: group.reasons,
    valueHash: unit.targetValueHash,
  })));
}

function countedTargetUnits(artifact = ARTIFACT) {
  return [
    ...groupedTargets(artifact),
    ...artifact.identityMappings.map((mapping) => ({
      coverageUnitId: mapping.target.coverageUnitId,
      canonicalUnitId: mapping.target.canonicalUnitId,
      role: mapping.target.role,
      reasons: mapping.reasons,
      valueHash: mapping.target.valueHash,
    })),
    ...artifact.additions.map((addition) => ({
      coverageUnitId: addition.target.coverageUnitId,
      canonicalUnitId: addition.target.canonicalUnitId,
      role: addition.target.role,
      reasons: [addition.reason],
      valueHash: addition.target.valueHash,
    })),
  ];
}

describe("v19.1 catalog census role migration provenance", () => {
  it("reconciles current origin/main to the live v19.1 tree with zero unexplained loss", () => {
    expect(validateCatalogCensusRoleMigration({ artifact: ARTIFACT })).toEqual([]);
    expect(ARTIFACT).toMatchObject({
      schemaVersion: 3,
      sourceSnapshot: {
        sourceCommit: "62009a37ee3b47b6c906e6198b5f8daa75976031",
        coverageUnitCount: 15324,
        inventoryHash: "48eab57dd04d2ddd476265b0aa2927edaeaf2f28f4bff66fe75092265c23f6ea",
        baselineCanonicalHash: "faea44313e5b275e6b4324cbe68c2b5be9795d41296328090b3c370a0657058d",
      },
      targetSnapshot: {
        targetBaseCommit: "62009a37ee3b47b6c906e6198b5f8daa75976031",
        coverageUnitCount: 15407,
      },
      reconciliation: {
        sourceUnitCount: 15324,
        targetUnitCount: 15407,
        mappedUnitCount: 5800,
        identityMappedUnitCount: 49,
        collapsedSourceUnitCount: 27,
        addedUnitCount: 110,
        removedUnitCount: 0,
      },
    });
    const regularMappedCount = ARTIFACT.reconciliation.mappedUnitCount
      - ARTIFACT.reconciliation.collapsedSourceUnitCount;
    expect(ARTIFACT.reconciliation.unchangedUnitCount + ARTIFACT.reconciliation.mappedUnitCount)
      .toBe(ARTIFACT.reconciliation.sourceUnitCount);
    expect(ARTIFACT.reconciliation.unchangedUnitCount + regularMappedCount + ARTIFACT.reconciliation.addedUnitCount)
      .toBe(ARTIFACT.reconciliation.targetUnitCount);
  });

  it("passes against the real current worktree rather than only its embedded target snapshot", () => {
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.summary.coverageUnitCount).toBe(15407);
    expect(result.summary.inventoryHash).toBe(ARTIFACT.targetSnapshot.inventoryHash);
    expect(result.summary.roleBindingHash).toBe(ARTIFACT.targetSnapshot.inventoryRoleBindingHash);
  }, 180_000);

  it("keeps replicas outside the canonical-fact denominator", () => {
    const replicas = countedTargetUnits().filter((unit) => unit.role === "REPLICA");
    expect(replicas).toHaveLength(ARTIFACT.targetSnapshot.replicaUnitCount);
    for (const replica of replicas) {
      expect(replica.canonicalUnitId).toMatch(/^cu:[a-f0-9]{64}$/);
      expect(replica.canonicalUnitId).not.toBe(replica.coverageUnitId);
    }
    expect(ARTIFACT.targetSnapshot.roleCounts.CANONICAL_FACT)
      .toBe(ARTIFACT.targetSnapshot.factUnitCount);
    expect(ARTIFACT.targetSnapshot.factUnitCount + ARTIFACT.targetSnapshot.replicaUnitCount)
      .not.toBe(ARTIFACT.targetSnapshot.factUnitCount);
  });

  it("detects removal from the immutable old-to-new mapping", () => {
    const attacked = structuredClone(ARTIFACT);
    attacked.mappingGroups[0].units.splice(0, 1);

    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toEqual(expect.arrayContaining([
      "artifactCanonicalHash:MISMATCH",
      "mappingCanonicalHash:MISMATCH",
      "reconciliation:MAPPED_UNIT_COUNT_MISMATCH",
      "reconciliation:SOURCE_CLOSURE_MISMATCH",
    ]));
  });

  it("detects deletion of a proven many-to-one collapse", () => {
    const attacked = structuredClone(ARTIFACT);
    attacked.collapseMappings.splice(0, 1);

    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toEqual(expect.arrayContaining([
      "artifactCanonicalHash:MISMATCH",
      "collapseMappingCanonicalHash:MISMATCH",
      "reconciliation:COLLAPSED_SOURCE_UNIT_COUNT_MISMATCH",
      "reconciliation:MAPPED_UNIT_COUNT_MISMATCH",
      "reconciliation:SOURCE_CLOSURE_MISMATCH",
    ]));
  });

  it("rejects a canonical-fact value change without an explicit safe disposition", () => {
    const attacked = structuredClone(ARTIFACT);
    const index = attacked.identityMappings.findIndex((mapping) =>
      mapping.source.role === "CANONICAL_FACT" && mapping.source.valueHash !== mapping.target.valueHash);
    expect(index).toBeGreaterThanOrEqual(0);
    attacked.identityMappings[index].reasons = ["CONTENT_PRESERVED_IDENTITY_CHANGE"];

    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toContain(`identityMappings[${index}]:CANONICAL_FACT_VALUE_CHANGE_DISPOSITION_REQUIRED`);
  });
});
