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
const V31_PATH = "catalog/census-role-migration-v31.1.json";
const V30_PATH = "catalog/census-role-migration-v30.1.json";
const V31 = JSON.parse(fs.readFileSync(path.join(ROOT, V31_PATH), "utf8"));
const V30_RAW = fs.readFileSync(path.join(ROOT, V30_PATH));
const V30 = JSON.parse(V30_RAW.toString("utf8"));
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
    predecessorArtifact: V30,
    predecessorRawBytes: V30_RAW,
    resolveChainedArtifact,
  });
}

describe("v31.1 chained migration for bounded A6 authority issuance", () => {
  it("is the chain head and pins the byte-identical v30.1 predecessor", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V31_PATH);
    expect(V31.schemaVersion).toBe(4);
    expect(chainPolicyFor(V31.migrationId)).toEqual({
      artifactPath: V30_PATH,
      rawSha256: crypto.createHash("sha256").update(V30_RAW).digest("hex"),
      artifactCanonicalHash: V30.artifactCanonicalHash,
      reproducedAtCommit: "53fc45d9cb2c0b00488167997945b4aae5d89e70",
    });
    expect(V31.predecessorAttestation.reproducedTargetSnapshotHash)
      .toBe(catalogCensusRoleMigrationValueHash(V30.targetSnapshot));
    expect(V31.sourceSnapshot.coverageUnitHash).toBe(V30.targetSnapshot.coverageUnitHash);
    expect(V31.sourceSnapshot.roleBindingHash).toBe(V30.targetSnapshot.roleBindingHash);
    expect(V31.sourceSnapshot.unitSetHash).toBe(V30.targetSnapshot.unitSetHash);
    expect(validate(V31)).toEqual([]);
  });

  it("adds only deterministic A6 policy units without changing facts or retiring units", () => {
    expect(V31.reconciliation).toMatchObject({
      sourceUnitCount: 15461,
      targetUnitCount: 15527,
      identityMappedUnitCount: 0,
      collapsedSourceUnitCount: 0,
      addedUnitCount: 66,
      removedUnitCount: 0,
    });
    expect(V31.sourceSnapshot.factUnitCount).toBe(V31.targetSnapshot.factUnitCount);
    expect(V31.sourceSnapshot.factUnitHash).toBe(V31.targetSnapshot.factUnitHash);
    expect(V31.sourceSnapshot.derivedUnitHash).toBe(V31.targetSnapshot.derivedUnitHash);
    expect(V31.sourceSnapshot.replicaUnitHash).toBe(V31.targetSnapshot.replicaUnitHash);
    expect(V31.sourceSnapshot.assetUnitHash).toBe(V31.targetSnapshot.assetUnitHash);
    expect(V31.identityMappings).toEqual([]);
    expect(V31.collapseMappings).toEqual([]);
    expect(V31.delistedEntities).toBeUndefined();
    expect(new Set(V31.additions.map((addition) => addition.reason)))
      .toEqual(new Set(["NEW_DETERMINISTIC_POLICY_UNIT"]));
    expect([...new Set(V31.additions.map((addition) => addition.target.signal))].sort()).toEqual([
      "claim:shared/a6BoundedPilotAuthority.js#NESTED_CLAIM_9D52ED4A322A35CFB4A0",
      "table:shared/a6BoundedPilotAuthority.js#POLICY_BUDGET_KEYS",
      "table:shared/a6BoundedPilotAuthority.js#POLICY_KEYS",
      "table:shared/a6BoundedPilotAuthority.js#POLICY_ROLE_KEYS",
      "table:shared/a6BoundedPilotAuthority.js#POLICY_VALIDITY_KEYS",
      "table:shared/a6BoundedPilotAuthority.js#ROLE_KEYS",
      "table:shared/a6BoundedPilotAuthority.js#WATCHER_ENVIRONMENT_KEYS",
      "table:worker/src/lib/runtimeConfig.js#A6_AUTHORITY_ISSUANCE_BINDING_NAMES",
    ]);
    expect(V31.mappingGroups.map((group) => group.signal).sort()).toEqual([
      "input:catalog/stale-table-registry.json",
      "semantic-registry:APP_RUNTIME_CONFIG",
    ]);
    expect(validateCensusSupersessionAuthorization(V31)).toEqual([]);
  });

  it("authorizes the exact current census and does not authorize a removal", () => {
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V31_PATH });
    expect(result.ok).toBe(true);
    expect(validate(V31, result.summary)).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({
      artifact: V31,
      predecessorArtifact: V30,
      predecessorRawBytes: V30_RAW,
      resolveChainedArtifact,
    })).toMatchObject({
      ok: true,
      approvedCoverageRemovalCount: 0,
      approvedEntityRemovalCount: 0,
      approvedFactRemovalCount: 0,
    });
  }, 120_000);
});
