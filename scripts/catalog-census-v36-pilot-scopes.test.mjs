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
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V36_PATH = "catalog/census-role-migration-v36.1.json";
const V35_PATH = "catalog/census-role-migration-v35.1.json";
const V36 = JSON.parse(fs.readFileSync(path.join(ROOT, V36_PATH), "utf8"));
const V35_RAW = fs.readFileSync(path.join(ROOT, V35_PATH));
const V35 = JSON.parse(V35_RAW.toString("utf8"));
// The base of the R2 package, whose census is the v35.1 target exactly.
const SOURCE_COMMIT = "bc98c898d1acbe8e772d2c659838a110205b8fe8";
const SCOPE_SIGNAL = "table:shared/a6PilotScopes.js#A6_PILOT_SCOPES";
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function validate(artifact, summary, source = {}) {
  return validateCatalogCensusRoleMigration({ artifact, summary, predecessorArtifact: V35, predecessorRawBytes: V35_RAW, resolveChainedArtifact, ...source });
}

function selfHash(artifact) {
  const { artifactCanonicalHash: _artifactCanonicalHash, ...withoutArtifactHash } = artifact;
  artifact.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(withoutArtifactHash);
  return artifact;
}

describe("v36.1 chained migration for the approved A6 pilot scopes", () => {
  it("is the chain head and pins the byte-identical v35.1 predecessor", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V36_PATH);
    expect(V36.schemaVersion).toBe(6);
    expect(chainPolicyFor(V36.migrationId)).toEqual({ artifactPath: V35_PATH, rawSha256: crypto.createHash("sha256").update(V35_RAW).digest("hex"),
      artifactCanonicalHash: V35.artifactCanonicalHash, retainedAtCommit: SOURCE_COMMIT, sourceCommit: SOURCE_COMMIT,
      surfaceCensusScriptSha256: V36.sourceAttestation.surfaceCensusScriptSha256, surfaceContractSha256: V36.sourceAttestation.surfaceContractSha256 });
    expect(V36.predecessorAttestation.reproducedTargetSnapshotHash).toBe(catalogCensusRoleMigrationValueHash(V35.targetSnapshot));
    expect(V36.sourceAttestation.sourceCommit).toBe(SOURCE_COMMIT);
    // The source is the v35.1 target exactly: the census of bc98c898.
    for (const key of ["inventoryHash", "coverageUnitCount", "coverageUnitHash", "factUnitHash", "roleBindingHash", "unitSetHash"]) {
      expect(V36.sourceSnapshot[key]).toBe(V35.targetSnapshot[key]);
    }
    expect(validate(V36)).toEqual([]);
  });

  it("adds exactly one deterministic APP_RUNTIME_CONFIG unit per approved scope and retires nothing", () => {
    expect(V36.reconciliation).toMatchObject({ sourceUnitCount: 15644, targetUnitCount: 15646, mappedUnitCount: 2, identityMappedUnitCount: 0,
      collapsedSourceUnitCount: 0, addedUnitCount: Object.keys(A6_PILOT_SCOPES).length, removedUnitCount: 0 });
    expect(V36.targetSnapshot.factUnitCount).toBe(V36.sourceSnapshot.factUnitCount);
    expect(V36.targetSnapshot.factUnitHash).toBe(V36.sourceSnapshot.factUnitHash);
    expect(V36.targetSnapshot.derivedUnitHash).toBe(V36.sourceSnapshot.derivedUnitHash);
    expect(V36.additions.every((addition) => addition.reason === "NEW_DETERMINISTIC_POLICY_UNIT" && addition.target.signal === SCOPE_SIGNAL
      && addition.target.role === "CANONICAL_DETERMINISTIC" && addition.target.surfaceId === "APP_RUNTIME_CONFIG")).toBe(true);
    expect(V36.additions.map((addition) => addition.target.entityPath).sort())
      .toEqual(Object.keys(A6_PILOT_SCOPES).map((name) => "$/" + name).sort());
    expect(V36.mappingGroups.map((group) => group.signal).sort()).toEqual(["input:catalog/stale-table-registry.json", "semantic-registry:APP_RUNTIME_CONFIG"]);
    expect(V36.mappingGroups.every((group) => group.sourceRole === group.targetRole && group.sourceRole !== "CANONICAL_FACT")).toBe(true);
    expect(V36.identityMappings).toEqual([]); expect(V36.collapseMappings).toEqual([]); expect(V36.delistedEntities).toBeUndefined();
    expect(validateCensusSupersessionAuthorization(V36)).toEqual([]);
  });

  it("refuses an addition presented as a canonical fact", () => {
    const relabelled = structuredClone(V36);
    relabelled.additions[0].target.role = "CANONICAL_FACT";
    expect(validate(selfHash(relabelled))).not.toEqual([]);
  });

  it("requires the exact source at migration and floor authorization gates", () => {
    const exact = reproduceExactCatalogCensusSource({ artifact: V36, root: ROOT });
    expect(exact.error).toBeUndefined();
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V36_PATH });
    expect(result.ok).toBe(true);
    expect(validate(V36, result.summary, { sourceSummary: exact.sourceSummary, sourceSummaryRawBytes: exact.sourceSummaryRawBytes, sourceInputs: exact.sourceInputs })).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({ artifact: V36, predecessorArtifact: V35, predecessorRawBytes: V35_RAW, resolveChainedArtifact, root: ROOT }))
      .toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    expect(runSurfaceInventoryFloorCheck({ root: ROOT, migrationArtifactPath: V36_PATH }).migrationAuthorization)
      .toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    const substituted = structuredClone(V36);
    substituted.sourceSnapshot.inventoryHash = "0".repeat(64);
    selfHash(substituted);
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "v36-substituted-source-"));
    try {
      const artifactPath = path.join(directory, "artifact.json");
      fs.writeFileSync(artifactPath, JSON.stringify(substituted, null, 2) + "\n");
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath })).toMatchObject({ ok: false });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }, 240_000);

  // The content pin itself is enforced by the floor check (catalog-surface-floors.mjs); this asserts the floors own it.
  it("records the scope table as an owned APP_RUNTIME_CONFIG signal and a reachable component in the floors", () => {
    const floors = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-inventory-floors.json"), "utf8"));
    const surface = floors.surfaces.find((entry) => entry.id === "APP_RUNTIME_CONFIG");
    const signal = JSON.stringify(surface).includes(SCOPE_SIGNAL);
    expect(signal).toBe(true);
    expect(floors.reachability.paths).toContain("shared/a6PilotScopes.js");
  });
});
