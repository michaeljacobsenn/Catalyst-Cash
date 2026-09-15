import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_ARTIFACT_PATH,
  catalogCensusRoleMigrationValueHash,
  chainPolicyFor,
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import { validateCensusSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import { buildCatalogFloorMigrationAuthorization } from "./catalog-surface-floors.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V32_PATH = "catalog/census-role-migration-v32.1.json";
const V31_PATH = "catalog/census-role-migration-v31.1.json";
const V32 = JSON.parse(fs.readFileSync(path.join(ROOT, V32_PATH), "utf8"));
const V31_RAW = fs.readFileSync(path.join(ROOT, V31_PATH));
const V31 = JSON.parse(V31_RAW.toString("utf8"));
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function validate(artifact, summary) {
  return validateCatalogCensusRoleMigration({
    artifact,
    summary,
    predecessorArtifact: V31,
    predecessorRawBytes: V31_RAW,
    resolveChainedArtifact,
  });
}

describe("v32.1 chained migration for A6 authority revocation", () => {
  it("is the chain head and pins the byte-identical v31.1 predecessor", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V32_PATH);
    expect(V32.schemaVersion).toBe(4);
    expect(chainPolicyFor(V32.migrationId)).toEqual({
      artifactPath: V31_PATH,
      rawSha256: crypto.createHash("sha256").update(V31_RAW).digest("hex"),
      artifactCanonicalHash: V31.artifactCanonicalHash,
      reproducedAtCommit: "b118b0ed77a96ef47656389acf318a3c8e05f1fa",
    });
    expect(V32.predecessorAttestation.reproducedTargetSnapshotHash)
      .toBe(catalogCensusRoleMigrationValueHash(V31.targetSnapshot));
    expect(V32.sourceSnapshot.coverageUnitHash).toBe(V31.targetSnapshot.coverageUnitHash);
    expect(V32.sourceSnapshot.roleBindingHash).toBe(V31.targetSnapshot.roleBindingHash);
    expect(V32.sourceSnapshot.unitSetHash).toBe(V31.targetSnapshot.unitSetHash);
    expect(validate(V32)).toEqual([]);
  });

  it("adds only deterministic A6 lifecycle units without changing facts or retiring units", () => {
    expect(V32.reconciliation).toMatchObject({
      sourceUnitCount: 15527,
      targetUnitCount: 15585,
      identityMappedUnitCount: 0,
      collapsedSourceUnitCount: 0,
      addedUnitCount: 58,
      removedUnitCount: 0,
    });
    expect(V32.sourceSnapshot.factUnitCount).toBe(V32.targetSnapshot.factUnitCount);
    expect(V32.sourceSnapshot.factUnitHash).toBe(V32.targetSnapshot.factUnitHash);
    expect(V32.sourceSnapshot.derivedUnitHash).toBe(V32.targetSnapshot.derivedUnitHash);
    expect(V32.sourceSnapshot.replicaUnitHash).toBe(V32.targetSnapshot.replicaUnitHash);
    expect(V32.sourceSnapshot.assetUnitHash).toBe(V32.targetSnapshot.assetUnitHash);
    expect(V32.identityMappings).toEqual([]);
    expect(V32.collapseMappings).toEqual([]);
    expect(V32.delistedEntities).toBeUndefined();
    expect(new Set(V32.additions.map((addition) => addition.reason)))
      .toEqual(new Set(["NEW_DETERMINISTIC_POLICY_UNIT"]));
    expect([...new Set(V32.additions.map((addition) => addition.target.signal))].sort()).toEqual([
      "table:shared/a6AuthorityRevocation.js#CONTROL_KEYS",
      "table:shared/a6BoundedPilotAuthority.js#AUTHORITY_KEYS",
      "table:shared/a6BoundedPilotAuthority.js#ROLE_KEYS",
      "table:worker/src/lib/runtimeConfig.js#A6_AUTHORITY_ISSUANCE_BINDING_NAMES",
    ]);
    expect(V32.mappingGroups.map((group) => group.signal).sort()).toEqual([
      "input:catalog/stale-table-registry.json",
      "semantic-registry:APP_RUNTIME_CONFIG",
    ]);
    expect(validateCensusSupersessionAuthorization(V32)).toEqual([]);
  });

  it("authorizes the exact current census and does not authorize a removal", () => {
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V32_PATH });
    expect(result.ok).toBe(true);
    expect(validate(V32, result.summary)).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({
      artifact: V32,
      predecessorArtifact: V31,
      predecessorRawBytes: V31_RAW,
      resolveChainedArtifact,
    })).toMatchObject({
      ok: true,
      approvedCoverageRemovalCount: 0,
      approvedEntityRemovalCount: 0,
      approvedFactRemovalCount: 0,
    });
  }, 120_000);
});
