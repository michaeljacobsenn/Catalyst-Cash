import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import {
  buildCatalogSurfaceCensus,
  summarizeCatalogSurfaceCensus,
} from "./catalog-surface-census.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v19.1.json"), "utf8"),
);
let cachedSummary;

function realSummary() {
  if (!cachedSummary) {
    const census = buildCatalogSurfaceCensus({ root: ROOT });
    expect(census.errors).toEqual([]);
    cachedSummary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  }
  return cachedSummary;
}

function allUnits(summary) {
  return summary.surfaces.flatMap((surface) =>
    surface.inventoryMetric.coverageUnits.map((unit) => ({ ...unit, surfaceId: surface.id })));
}

describe("v19.1 catalog census role migration", () => {
  it("reconciles every old unit to the current census with no removal", () => {
    const summary = realSummary();
    expect(validateCatalogCensusRoleMigration({ artifact: ARTIFACT, summary })).toEqual([]);
    expect(ARTIFACT.reconciliation).toMatchObject({
      sourceUnitCount: 15324,
      targetUnitCount: 15342,
      mappedUnitCount: 6094,
      identityMappedUnitCount: 1,
      addedUnitCount: 18,
      removedUnitCount: 0,
    });
    expect(summary.roleCounts).toEqual({
      ASSET: 786,
      CANONICAL_DETERMINISTIC: 2780,
      CANONICAL_FACT: 3164,
      DERIVED: 6529,
      REPLICA: 2083,
    });
  }, 90_000);

  it("binds every replica to a non-replica canonical unit without inflating facts", () => {
    const summary = realSummary();
    const units = allUnits(summary);
    const bySurfaceAndId = new Map(units.map((unit) => [`${unit.surfaceId}::${unit.id}`, unit]));
    const replicas = units.filter((unit) => unit.role === "REPLICA");
    const factIds = new Set(units
      .filter((unit) => unit.role === "CANONICAL_FACT")
      .map((unit) => `${unit.surfaceId}::${unit.id}`));

    expect(replicas).toHaveLength(summary.replicaUnitCount);
    expect(replicas).toHaveLength(2083);
    for (const replica of replicas) {
      const canonical = bySurfaceAndId.get(`${replica.surfaceId}::${replica.canonicalUnitId}`);
      expect(canonical).toBeDefined();
      expect(canonical.role).not.toBe("REPLICA");
      expect(canonical.semanticIdentityHash).toBe(replica.semanticIdentityHash);
      expect(factIds.has(`${replica.surfaceId}::${replica.id}`)).toBe(false);
    }
    expect(factIds.size).toBe(summary.factUnitCount);
  }, 90_000);

  it("fails if a genuine current record disappears after the migration", () => {
    const attacked = structuredClone(realSummary());
    const surface = attacked.surfaces.find((candidate) =>
      candidate.inventoryMetric.coverageUnits.some((unit) => unit.role === "CANONICAL_FACT"));
    const index = surface.inventoryMetric.coverageUnits.findIndex((unit) => unit.role === "CANONICAL_FACT");
    surface.inventoryMetric.coverageUnits.splice(index, 1);

    const errors = validateCatalogCensusRoleMigration({ artifact: ARTIFACT, summary: attacked });
    expect(errors).toEqual(expect.arrayContaining([
      "TARGET_UNIT_SET_HASH_MISMATCH",
    ]));
    expect(errors.some((error) => error.startsWith("MAPPING_TARGET_MISMATCH")
      || error.startsWith("UNCHANGED_UNIT_COUNT_MISMATCH"))).toBe(true);
  }, 90_000);

  it("rejects a role-map edit that is not bound by the immutable artifact hash", () => {
    const attacked = structuredClone(ARTIFACT);
    attacked.mappingGroups[0].targetRole = "CANONICAL_FACT";
    const errors = validateCatalogCensusRoleMigration({ artifact: attacked });
    expect(errors).toContain("artifactCanonicalHash:MISMATCH");
    expect(errors).toContain("mappingCanonicalHash:MISMATCH");
  });
});
