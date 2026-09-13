import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_ARTIFACT_PATH,
  catalogCensusRoleMigrationValueHash,
  chainPolicyFor,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import { validateCensusSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import { buildCatalogFloorMigrationAuthorization } from "./catalog-surface-floors.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V30_PATH = "catalog/census-role-migration-v30.1.json";
const V29_PATH = "catalog/census-role-migration-v29.1.json";
const V30 = JSON.parse(fs.readFileSync(path.join(ROOT, V30_PATH), "utf8"));
const V29_RAW = fs.readFileSync(path.join(ROOT, V29_PATH));
const V29 = JSON.parse(V29_RAW.toString("utf8"));
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

// Recomputes every section hash so a mutation is judged on its content rather
// than refused for a stale hash.
function rehash(artifact) {
  const { artifactCanonicalHash: _ignored, ...base } = artifact;
  const next = {
    ...base,
    mappingCanonicalHash: catalogCensusRoleMigrationValueHash(base.mappingGroups),
    identityMappingCanonicalHash: catalogCensusRoleMigrationValueHash(base.identityMappings),
    collapseMappingCanonicalHash: catalogCensusRoleMigrationValueHash(base.collapseMappings),
    additionCanonicalHash: catalogCensusRoleMigrationValueHash(base.additions),
  };
  return { ...next, artifactCanonicalHash: catalogCensusRoleMigrationValueHash(next) };
}

function validate(artifact) {
  return validateCatalogCensusRoleMigration({
    artifact,
    predecessorArtifact: V29,
    predecessorRawBytes: V29_RAW,
    resolveChainedArtifact,
  });
}

function authorize(artifact) {
  return buildCatalogFloorMigrationAuthorization({
    artifact,
    predecessorArtifact: V29,
    predecessorRawBytes: V29_RAW,
    resolveChainedArtifact,
  });
}

describe("v30.1 chained migration for the accepted Option B rewards runtime", () => {
  it("is the chain head, pins the byte-identical v29.1 predecessor, and starts from its target", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V30_PATH);
    expect(V30.schemaVersion).toBe(4);
    expect(chainPolicyFor(V30.migrationId)).toEqual({
      artifactPath: V29_PATH,
      rawSha256: crypto.createHash("sha256").update(V29_RAW).digest("hex"),
      artifactCanonicalHash: V29.artifactCanonicalHash,
      reproducedAtCommit: "a1e6657f3602d92f39c6d3a075621ff8b7d51061",
    });
    expect(V30.predecessorAttestation.reproducedTargetSnapshotHash)
      .toBe(catalogCensusRoleMigrationValueHash(V29.targetSnapshot));
    expect(V30.sourceSnapshot.coverageUnitHash).toBe(V29.targetSnapshot.coverageUnitHash);
    expect(V30.sourceSnapshot.roleBindingHash).toBe(V29.targetSnapshot.roleBindingHash);
    expect(V30.sourceSnapshot.unitSetHash).toBe(V29.targetSnapshot.unitSetHash);
    expect(validate(V30)).toEqual([]);
  });

  it("moves only derived units and adds no canonical fact, tombstone, or delisting", () => {
    expect(V30.reconciliation).toMatchObject({
      sourceUnitCount: 15436,
      targetUnitCount: 15461,
      identityMappedUnitCount: 4,
      collapsedSourceUnitCount: 3,
      addedUnitCount: 28,
      removedUnitCount: 0,
    });
    expect(V30.sourceSnapshot.factUnitCount).toBe(V30.targetSnapshot.factUnitCount);
    expect(V30.sourceSnapshot.factUnitHash).toBe(V30.targetSnapshot.factUnitHash);
    expect(V30.delistedEntities).toBeUndefined();
    for (const mapping of [...V30.identityMappings, ...V30.collapseMappings]) {
      expect(mapping.source.role).toBe("DERIVED");
      expect(mapping.target.role).toBe("DERIVED");
    }
    expect(V30.identityMappings.map((mapping) => mapping.reasons)).toEqual([
      ["FAIL_CLOSED_REPLACEMENT"], ["FAIL_CLOSED_REPLACEMENT"],
      ["FAIL_CLOSED_REPLACEMENT"], ["FAIL_CLOSED_REPLACEMENT"],
    ]);
    expect(V30.collapseMappings.map((mapping) => mapping.reasons.join("+")).sort()).toEqual([
      "EXTRACTED_DERIVED_IMPLEMENTATION", "EXTRACTED_DERIVED_IMPLEMENTATION", "FAIL_CLOSED_REPLACEMENT",
    ]);
    expect(V30.additions.map((addition) => addition.reason)).not.toContain("NEW_SUPERSEDING_RECORD");
    expect(validateCensusSupersessionAuthorization(V30)).toEqual([]);
  });

  it("authorizes exactly the seven derived retirements for the floors, and nothing looser", () => {
    expect(authorize(V30)).toMatchObject({
      ok: true,
      approvedCoverageRemovalCount: 7,
      approvedEntityRemovalCount: 7,
      approvedFactRemovalCount: 0,
    });

    const replica = rehash({
      ...V30,
      collapseMappings: V30.collapseMappings.map((mapping, index) => (
        index === 0 ? { ...mapping, reasons: ["SAME_BINDING_REPLICA"] } : mapping
      )),
    });
    expect(validate(replica)).toEqual([]);
    expect(authorize(replica)).toMatchObject({ ok: true, approvedCoverageRemovalCount: 6, approvedEntityRemovalCount: 6 });

    const mixed = rehash({
      ...V30,
      collapseMappings: V30.collapseMappings.map((mapping, index) => (
        index === 0 ? { ...mapping, reasons: ["FAIL_CLOSED_REPLACEMENT", "SAME_BINDING_REPLICA"] } : mapping
      )),
    });
    expect(validate(mixed)).toEqual([]);
    expect(authorize(mixed)).toMatchObject({ ok: true, approvedCoverageRemovalCount: 6, approvedEntityRemovalCount: 6 });

    const tampered = { ...V30, collapseMappings: [] };
    expect(authorize(tampered).ok).toBe(false);
  });
});
