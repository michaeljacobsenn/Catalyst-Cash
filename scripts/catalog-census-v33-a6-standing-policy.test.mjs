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
import { validateCensusSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import { buildCatalogFloorMigrationAuthorization, runSurfaceInventoryFloorCheck } from "./catalog-surface-floors.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V33_PATH = "catalog/census-role-migration-v33.1.json";
const V32_PATH = "catalog/census-role-migration-v32.1.json";
const V33 = JSON.parse(fs.readFileSync(path.join(ROOT, V33_PATH), "utf8"));
const V32_RAW = fs.readFileSync(path.join(ROOT, V32_PATH));
const V32 = JSON.parse(V32_RAW.toString("utf8"));
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function validate(artifact, summary, source = {}) {
  return validateCatalogCensusRoleMigration({ artifact, summary, predecessorArtifact: V32, predecessorRawBytes: V32_RAW, resolveChainedArtifact, ...source });
}

function reproduceExactSourceSummary() {
  const exact = reproduceExactCatalogCensusSource({ artifact: V33, root: ROOT });
  if (exact.error) throw new Error(exact.error);
  return { summary: exact.sourceSummary, rawBytes: exact.sourceSummaryRawBytes, inputs: exact.sourceInputs };
}

function selfHash(artifact) {
  const { artifactCanonicalHash: _artifactCanonicalHash, ...withoutArtifactHash } = artifact;
  artifact.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(withoutArtifactHash);
  return artifact;
}

function sourcePolicyMismatch(commit = "742bf2a00aac47b1f137835f8673ae155dc4294a") {
  const artifact = structuredClone(V33);
  artifact.sourceAttestation.sourceCommit = commit;
  artifact.sourceSnapshot.sourceCommit = commit;
  return selfHash(artifact);
}

describe("v33.1 chained migration for A6 authority standing policy", () => {
  it("is the chain head and pins the byte-identical v32.1 predecessor", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe(V33_PATH);
    expect(V33.schemaVersion).toBe(6);
    expect(chainPolicyFor(V33.migrationId)).toEqual({ artifactPath: V32_PATH, rawSha256: crypto.createHash("sha256").update(V32_RAW).digest("hex"), artifactCanonicalHash: V32.artifactCanonicalHash, retainedAtCommit: "742bf2a00aac47b1f137835f8673ae155dc4294a", sourceCommit: "0ab74cc64b9ea2498c64d9b4bff2b1cdcd61cdb7", surfaceCensusScriptSha256: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb", surfaceContractSha256: "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04" });
    expect(V33.predecessorAttestation.reproducedTargetSnapshotHash).toBe(catalogCensusRoleMigrationValueHash(V32.targetSnapshot));
    expect(V33.sourceSnapshot.coverageUnitCount).toBe(V32.targetSnapshot.coverageUnitCount);
    expect(V33.sourceSnapshot.sourceCommit).toBe(V33.sourceAttestation.sourceCommit);
    expect(V33.sourceSnapshot.inventoryHash).not.toBe(V32.targetSnapshot.inventoryHash);
    expect(V33.sourceSnapshot.roleBindingHash).toBe(V32.targetSnapshot.roleBindingHash);
    expect(V33.sourceSnapshot.unitSetHash).not.toBe(V32.targetSnapshot.unitSetHash);
    expect(validate(V33)).toEqual([]);
  });

  it("binds its source snapshot to exact-commit census bytes and refuses another source", () => {
    const source = reproduceExactSourceSummary();
    expect(validate(V33, null, { sourceSummary: source.summary, sourceSummaryRawBytes: source.rawBytes, sourceInputs: source.inputs })).toEqual([]);
    const mismatched = structuredClone(source.summary);
    mismatched.inventoryHash = "0".repeat(64);
    expect(validate(V33, null, { sourceSummary: mismatched, sourceSummaryRawBytes: source.rawBytes, sourceInputs: source.inputs }))
      .toEqual(expect.arrayContaining(["sourceSnapshot:EXACT_SOURCE_SUMMARY_MISMATCH", "sourceAttestation.sourceSummaryCanonicalHash:MISMATCH"]));
    const sourceInputsWithWrongContractHash = {
      ...source.inputs,
      surfaceContractRawBytes: Buffer.concat([source.inputs.surfaceContractRawBytes, Buffer.from(" ")]),
    };
    expect(validate(V33, null, { sourceSummary: source.summary, sourceSummaryRawBytes: source.rawBytes, sourceInputs: sourceInputsWithWrongContractHash }))
      .toContain("sourceAttestation.surfaceContractSha256:MISMATCH");
  }, 120_000);

  it("adds only deterministic A6 authority and standing-policy units without retiring facts", () => {
    expect(V33.reconciliation).toMatchObject({ sourceUnitCount: 15585, targetUnitCount: 15616, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0, addedUnitCount: 31, removedUnitCount: 0 });
    expect(V33.sourceSnapshot.factUnitCount).toBe(V33.targetSnapshot.factUnitCount);
    expect(V33.sourceSnapshot.factUnitHash).toBe(V33.targetSnapshot.factUnitHash);
    expect(V33.sourceSnapshot.derivedUnitHash).toBe(V33.targetSnapshot.derivedUnitHash);
    expect(V33.sourceSnapshot.replicaUnitHash).toBe(V33.targetSnapshot.replicaUnitHash);
    expect(V33.sourceSnapshot.assetUnitHash).toBe(V33.targetSnapshot.assetUnitHash);
    expect(V33.identityMappings).toEqual([]); expect(V33.collapseMappings).toEqual([]); expect(V33.delistedEntities).toBeUndefined();
    expect(new Set(V33.additions.map((addition) => addition.reason))).toEqual(new Set(["NEW_DETERMINISTIC_POLICY_UNIT"]));
    expect([...new Set(V33.additions.map((addition) => addition.target.signal))].sort()).toEqual(["table:shared/a6BoundedPilotAuthority.js#AUTHORITY_KEYS", "table:shared/a6BoundedPilotAuthority.js#POLICY_KEYS", "table:shared/a6CaptureStandingPolicy.js#AUTHORIZATION_KEYS", "table:shared/a6CaptureStandingPolicy.js#STANDING_KEYS"]);
    expect(V33.mappingGroups.map((group) => group.signal).sort()).toEqual(["input:catalog/stale-table-registry.json", "semantic-registry:APP_RUNTIME_CONFIG"]);
    expect(validateCensusSupersessionAuthorization(V33)).toEqual([]);
  });

  it("refuses untrusted source policy before cold or warm cache subprocesses", () => {
    const coldCalls = [];
    const substituted = sourcePolicyMismatch();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "v33-policy-cold-"));
    const artifactPath = path.join(directory, "artifact.json");
    fs.writeFileSync(artifactPath, JSON.stringify(substituted));
    try {
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath, onSubprocess: call => coldCalls.push(call) })).toMatchObject({ ok: false, errors: ["sourceAttestation:SOURCE_COMMIT_POLICY_MISMATCH"] });
      expect(buildCatalogFloorMigrationAuthorization({ artifact: substituted, predecessorArtifact: V32, predecessorRawBytes: V32_RAW, resolveChainedArtifact, root: ROOT, onSubprocess: call => coldCalls.push(call) })).toMatchObject({ ok: false, errors: ["MIGRATION_ARTIFACT_INVALID sourceAttestation:SOURCE_COMMIT_POLICY_MISMATCH"] });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
    expect(coldCalls).toEqual([]);
    expect(reproduceExactCatalogCensusSource({ artifact: V33, root: ROOT })).toMatchObject({ sourceSummary: expect.any(Object) });
    const warmCalls = [];
    const warmSubstitutedDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "v33-policy-warm-substituted-"));
    const warmSubstitutedPath = path.join(warmSubstitutedDirectory, "artifact.json");
    fs.writeFileSync(warmSubstitutedPath, JSON.stringify(substituted));
    try {
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: warmSubstitutedPath, onSubprocess: call => warmCalls.push(call) })).toMatchObject({ ok: false, errors: ["sourceAttestation:SOURCE_COMMIT_POLICY_MISMATCH"] });
    } finally { fs.rmSync(warmSubstitutedDirectory, { recursive: true, force: true }); }
    expect(buildCatalogFloorMigrationAuthorization({ artifact: substituted, predecessorArtifact: V32, predecessorRawBytes: V32_RAW, resolveChainedArtifact, root: ROOT, onSubprocess: call => warmCalls.push(call) })).toMatchObject({ ok: false, errors: ["MIGRATION_ARTIFACT_INVALID sourceAttestation:SOURCE_COMMIT_POLICY_MISMATCH"] });
    const unknown = selfHash({ ...structuredClone(V33), migrationId: "catalog-census-role-migration-v99.9" });
    const override = { ...chainPolicyFor(V33.migrationId), sourceCommit: "742bf2a00aac47b1f137835f8673ae155dc4294a" };
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: unknown })).toEqual({ ok: false, error: "sourceAttestation:TRUSTED_POLICY_REQUIRED" });
    const unknownDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "v33-policy-warm-"));
    const unknownArtifactPath = path.join(unknownDirectory, "artifact.json");
    fs.writeFileSync(unknownArtifactPath, JSON.stringify(unknown));
    try {
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: unknownArtifactPath, onSubprocess: call => warmCalls.push(call) })).toMatchObject({ ok: false, errors: ["sourceAttestation:TRUSTED_POLICY_REQUIRED"] });
      expect(buildCatalogFloorMigrationAuthorization({ artifact: unknown, predecessorArtifact: V32, predecessorRawBytes: V32_RAW, resolveChainedArtifact, root: ROOT, onSubprocess: call => warmCalls.push(call) })).toMatchObject({ ok: false, errors: ["MIGRATION_ARTIFACT_INVALID sourceAttestation:TRUSTED_POLICY_REQUIRED"] });
    } finally { fs.rmSync(unknownDirectory, { recursive: true, force: true }); }
    expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V33_PATH, chainPolicy: override, onSubprocess: call => warmCalls.push(call) })).toMatchObject({ ok: false, errors: ["chainPolicy:OVERRIDE_FORBIDDEN"] });
    expect(buildCatalogFloorMigrationAuthorization({ artifact: V33, predecessorArtifact: V32, predecessorRawBytes: V32_RAW, resolveChainedArtifact, root: ROOT, chainPolicy: override, onSubprocess: call => warmCalls.push(call) })).toMatchObject({ ok: false, errors: ["MIGRATION_ARTIFACT_INVALID chainPolicy:OVERRIDE_FORBIDDEN"] });
    expect(warmCalls).toEqual([]);
  });

  it("requires the exact source at migration and floor authorization gates", () => {
    const source = reproduceExactSourceSummary();
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V33_PATH });
    expect(result.ok).toBe(true); expect(validate(V33, result.summary, { sourceSummary: source.summary, sourceSummaryRawBytes: source.rawBytes, sourceInputs: source.inputs })).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({ artifact: V33, predecessorArtifact: V32, predecessorRawBytes: V32_RAW, resolveChainedArtifact, root: ROOT })).toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    expect(runSurfaceInventoryFloorCheck({ root: ROOT, migrationArtifactPath: V33_PATH }).migrationAuthorization).toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    const substituted = structuredClone(V33);
    const substitutedSummary = structuredClone(source.summary);
    substitutedSummary.inventoryHash = "0".repeat(64);
    const substitutedRawBytes = Buffer.from(JSON.stringify(substitutedSummary, null, 2) + "\n");
    substituted.sourceSnapshot.inventoryHash = substitutedSummary.inventoryHash;
    substituted.sourceAttestation.sourceSummaryCanonicalHash = catalogCensusRoleMigrationValueHash(substitutedSummary);
    substituted.sourceAttestation.sourceSummarySha256 = crypto.createHash("sha256").update(substitutedRawBytes).digest("hex");
    selfHash(substituted);
    const artifactPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "v33-substituted-source-")), "artifact.json");
    fs.writeFileSync(artifactPath, JSON.stringify(substituted, null, 2) + "\n");
    try {
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath })).toMatchObject({ ok: false, errors: expect.arrayContaining(["sourceSnapshot:EXACT_SOURCE_SUMMARY_MISMATCH", "sourceAttestation.sourceSummaryCanonicalHash:MISMATCH", "sourceAttestation.sourceSummarySha256:MISMATCH"]) });
      expect(buildCatalogFloorMigrationAuthorization({ artifact: substituted, predecessorArtifact: V32, predecessorRawBytes: V32_RAW, resolveChainedArtifact, root: ROOT })).toMatchObject({ ok: false, errors: expect.arrayContaining(["MIGRATION_ARTIFACT_INVALID sourceSnapshot:EXACT_SOURCE_SUMMARY_MISMATCH"]) });
    } finally { fs.rmSync(path.dirname(artifactPath), { recursive: true, force: true }); }
  }, 240_000);
});
