import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v19.1.json"), "utf8"),
);

function mappedUnits(artifact = ARTIFACT) {
  return artifact.mappingGroups.flatMap((group) => group.units.map((unit) => ({
    ...unit,
    sourceRole: group.sourceRole,
    targetRole: group.targetRole,
    reasons: group.reasons,
  })));
}

describe("v19.1 catalog census role migration provenance", () => {
  it("preserves the checkpoint no-loss reconciliation as immutable audit input", () => {
    expect(validateCatalogCensusRoleMigration({ artifact: ARTIFACT })).toEqual([]);
    expect(ARTIFACT.reconciliation).toMatchObject({
      sourceUnitCount: 15324,
      targetUnitCount: 15342,
      mappedUnitCount: 6094,
      identityMappedUnitCount: 1,
      addedUnitCount: 18,
      removedUnitCount: 0,
    });
    expect(ARTIFACT.reconciliation.unchangedUnitCount + ARTIFACT.reconciliation.mappedUnitCount)
      .toBe(ARTIFACT.reconciliation.sourceUnitCount);
    expect(ARTIFACT.reconciliation.sourceUnitCount + ARTIFACT.reconciliation.addedUnitCount)
      .toBe(ARTIFACT.reconciliation.targetUnitCount);
    expect(Object.values(ARTIFACT.targetSnapshot.roleCounts)
      .reduce((total, count) => total + count, 0))
      .toBe(ARTIFACT.targetSnapshot.coverageUnitCount);
  });

  it("binds every checkpoint replica to a canonical target without inflating checkpoint facts", () => {
    const replicas = mappedUnits().filter((unit) => unit.targetRole === "REPLICA");

    expect(replicas).toHaveLength(ARTIFACT.targetSnapshot.replicaUnitCount);
    for (const replica of replicas) {
      expect(replica.targetCanonicalUnitId).toMatch(/^cu:[a-f0-9]{64}$/);
      expect(replica.targetCanonicalUnitId).not.toBe(replica.coverageUnitId);
      if (replica.reasons.includes("SAME_BINDING_REPLICA")) {
        expect(replica.targetValueHash).toBe(replica.sourceValueHash);
      }
    }
    expect(ARTIFACT.targetSnapshot.roleCounts.CANONICAL_FACT)
      .toBe(ARTIFACT.targetSnapshot.factUnitCount);
  });

  it("detects removal from the immutable old-to-new mapping", () => {
    const attacked = structuredClone(ARTIFACT);
    attacked.mappingGroups[0].units.splice(0, 1);

    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toEqual(expect.arrayContaining([
      "artifactCanonicalHash:MISMATCH",
      "mappingCanonicalHash:MISMATCH",
    ]));
  });

  it("rejects a role-map edit that is not bound by the immutable artifact hash", () => {
    const attacked = structuredClone(ARTIFACT);
    attacked.mappingGroups[0].targetRole = "CANONICAL_FACT";
    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toContain("artifactCanonicalHash:MISMATCH");
    expect(errors).toContain("mappingCanonicalHash:MISMATCH");
  });
});
