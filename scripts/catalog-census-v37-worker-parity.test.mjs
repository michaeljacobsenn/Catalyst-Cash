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
const V37_PATH = "catalog/census-role-migration-v37.1.json";
const V36_PATH = "catalog/census-role-migration-v36.1.json";
const V37 = JSON.parse(fs.readFileSync(path.join(ROOT, V37_PATH), "utf8"));
const V36_RAW = fs.readFileSync(path.join(ROOT, V36_PATH));
const V36 = JSON.parse(V36_RAW.toString("utf8"));
// The accepted R2 candidate, whose census is the v36.1 target exactly.
const SOURCE_COMMIT = "52a7722645fa147bea9e5cc22b48af5c31d39335";
const RECORD_CONTROL_VARS = ["BUNDLE_CANONICAL_HASH", "CONTRACT_HASH", "ENFORCEMENT_BUNDLE_HASH", "MANIFEST_BYTES_HASH",
  "PLAN_CANONICAL_HASH", "RELEASE_ID"].map((name) => "config:worker/wrangler.toml#[vars].CATALOG_RECORD_CONTROL_" + name);
const PIN_PROBE = "worker/src/routes/catalogRuntimeValidity.js#CATALOG_SIGNING_KEY_PIN_PROBE";
const EXPECTED_ADDITIONS = [
  ...RECORD_CONTROL_VARS.map((signal) => ["APP_RUNTIME_CONFIG", signal]),
  ["APP_RUNTIME_CONFIG", "claim:worker/src/routes/marketRoutes.js#DEFAULT_MARKET_IP_LIMIT"],
  ["PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY", "collection:" + PIN_PROBE],
  ["PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY", "collection:" + PIN_PROBE],
  ["PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY", "table:" + PIN_PROBE],
  ["PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY", "table:" + PIN_PROBE],
].map((pair) => pair.join(" ")).sort();
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function validate(artifact, summary, source = {}) {
  return validateCatalogCensusRoleMigration({ artifact, summary, predecessorArtifact: V36, predecessorRawBytes: V36_RAW, resolveChainedArtifact, ...source });
}

function selfHash(artifact) {
  const { artifactCanonicalHash: _artifactCanonicalHash, ...withoutArtifactHash } = artifact;
  artifact.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(withoutArtifactHash);
  return artifact;
}

describe("v37.1 chained migration for live Worker parity (G0)", () => {
  it("is the chain head and pins the byte-identical v36.1 predecessor", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V37_PATH);
    expect(V37.schemaVersion).toBe(6);
    expect(chainPolicyFor(V37.migrationId)).toEqual({ artifactPath: V36_PATH, rawSha256: crypto.createHash("sha256").update(V36_RAW).digest("hex"),
      artifactCanonicalHash: V36.artifactCanonicalHash, retainedAtCommit: SOURCE_COMMIT, sourceCommit: SOURCE_COMMIT,
      surfaceCensusScriptSha256: V37.sourceAttestation.surfaceCensusScriptSha256, surfaceContractSha256: V37.sourceAttestation.surfaceContractSha256 });
    expect(V37.predecessorAttestation.reproducedTargetSnapshotHash).toBe(catalogCensusRoleMigrationValueHash(V36.targetSnapshot));
    expect(V37.sourceAttestation.sourceCommit).toBe(SOURCE_COMMIT);
    // The source is the v36.1 target exactly: the census of 52a77226.
    for (const key of ["inventoryHash", "coverageUnitCount", "coverageUnitHash", "factUnitHash", "roleBindingHash", "unitSetHash"]) {
      expect(V37.sourceSnapshot[key]).toBe(V36.targetSnapshot[key]);
    }
    expect(validate(V37)).toEqual([]);
  });

  it("adds only the ported deterministic Worker units, maps the key-pin rotation, and retires nothing", () => {
    expect(V37.reconciliation).toMatchObject({ sourceUnitCount: 15646, targetUnitCount: 15657, mappedUnitCount: 6, identityMappedUnitCount: 0,
      collapsedSourceUnitCount: 0, addedUnitCount: 11, removedUnitCount: 0 });
    expect(V37.targetSnapshot.factUnitCount).toBe(V37.sourceSnapshot.factUnitCount);
    expect(V37.targetSnapshot.factUnitHash).toBe(V37.sourceSnapshot.factUnitHash);
    expect(V37.additions.every((addition) => addition.reason === "NEW_DETERMINISTIC_POLICY_UNIT"
      && addition.target.role === "CANONICAL_DETERMINISTIC")).toBe(true);
    expect(V37.additions.map((addition) => addition.target.surfaceId + " " + addition.target.signal).sort()).toEqual(EXPECTED_ADDITIONS);
    expect(V37.mappingGroups.map((group) => group.signal).sort()).toEqual([
      "collection:shared/catalogSigningKeys.js#PINNED_CATALOG_PUBLIC_KEYS",
      "config:worker/wrangler.toml#[vars].CATALOG_SIGNING_KEY_ID",
      "input:catalog/stale-table-registry.json",
      "semantic-registry:APP_RUNTIME_CONFIG",
      "semantic-registry:PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY",
      "table:shared/catalogSigningKeys.js#PINNED_CATALOG_PUBLIC_KEYS",
    ]);
    expect(V37.mappingGroups.every((group) => group.sourceRole === group.targetRole && group.sourceRole !== "CANONICAL_FACT")).toBe(true);
    expect(V37.identityMappings).toEqual([]); expect(V37.collapseMappings).toEqual([]); expect(V37.delistedEntities).toBeUndefined();
    expect(validateCensusSupersessionAuthorization(V37)).toEqual([]);
  });

  it("refuses an addition presented as a canonical fact", () => {
    const relabelled = structuredClone(V37);
    relabelled.additions[0].target.role = "CANONICAL_FACT";
    expect(validate(selfHash(relabelled))).not.toEqual([]);
  });

  it("requires the exact source at migration and floor authorization gates", () => {
    const exact = reproduceExactCatalogCensusSource({ artifact: V37, root: ROOT });
    expect(exact.error).toBeUndefined();
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V37_PATH });
    expect(result.ok).toBe(true);
    expect(validate(V37, result.summary, { sourceSummary: exact.sourceSummary, sourceSummaryRawBytes: exact.sourceSummaryRawBytes, sourceInputs: exact.sourceInputs })).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({ artifact: V37, predecessorArtifact: V36, predecessorRawBytes: V36_RAW, resolveChainedArtifact, root: ROOT }))
      .toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    expect(runSurfaceInventoryFloorCheck({ root: ROOT, migrationArtifactPath: V37_PATH }).migrationAuthorization)
      .toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    const substituted = structuredClone(V37);
    substituted.sourceSnapshot.inventoryHash = "0".repeat(64);
    selfHash(substituted);
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "v37-substituted-source-"));
    try {
      const artifactPath = path.join(directory, "artifact.json");
      fs.writeFileSync(artifactPath, JSON.stringify(substituted, null, 2) + "\n");
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath })).toMatchObject({ ok: false });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }, 240_000);
});
