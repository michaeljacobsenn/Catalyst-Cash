import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  catalogCensusRoleMigrationValueHash,
  chainPolicyFor,
  reproduceExactCatalogCensusSource,
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";
import { validateCensusSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import { buildCatalogFloorMigrationAuthorization, runSurfaceInventoryFloorCheck } from "./catalog-surface-floors.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V38_PATH = "catalog/census-role-migration-v38.1.json";
const V37_PATH = "catalog/census-role-migration-v37.1.json";
const V38 = JSON.parse(fs.readFileSync(path.join(ROOT, V38_PATH), "utf8"));
const V37_RAW = fs.readFileSync(path.join(ROOT, V37_PATH));
const V37 = JSON.parse(V37_RAW.toString("utf8"));
const V39 = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v39.1.json"), "utf8"));
// The qualified two-card checkpoint, whose census is the v37.1 target exactly.
const SOURCE_COMMIT = "eee1a05426d1d732160ed7e6d339189d93b28070";
const STANDING = "shared/a6CaptureStandingPolicy.js";
const LIVENESS = "shared/a6ScopedCaptureLiveness.js";
// Each added unit is one value of a new or widened deterministic key table (or the one capability claim).
const ADDED_TABLE_VALUES = {
  [STANDING + "#ROLE_KEY_KEYS"]: ["capability", "credentialId", "principalId", "publicKeySpkiBase64", "trustStoreSha256", "validFrom", "validUntil"],
  [STANDING + "#STANDING_KEYS"]: ["binding", "roleKeys"],
  [LIVENESS + "#SCOPED_CAPTURE_LIVENESS_SCOPES"]: ["EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY"],
  [LIVENESS + "#REPORT_KEYS"]: ["appSnapshotCommit", "attemptId", "completedAt", "failure", "outcome", "policyHash", "records",
    "releaseBindingHash", "schemaVersion", "scope", "sourceGroups", "stateRoot", "type"],
  [LIVENESS + "#RECEIPT_KEYS"]: ["actor", "capability", "credentialId", "decision", "eventIds", "eventScopeHash", "expiresAt", "issuedAt",
    "nonce", "schemaVersion", "signatureAlgorithm", "signatureBase64", "subjectHash", "type"],
  [LIVENESS + "#SEMANTIC_SOURCE_KEYS"]: ["contentHash", "extractionAlgorithm", "extractionContractHash", "officialHostApprovalHash",
    "registryEntryHash", "sourceId", "sourceRole", "url"],
};
const EXPECTED_ADDITIONS = [
  ["claim:" + STANDING + "#STANDING_CAPABILITY", "$"],
  ...Object.entries(ADDED_TABLE_VALUES).flatMap(([binding, values]) => values.map((value) => ["table:" + binding, "$/@value=" + value])),
].map(([signal, entityPath]) => "APP_RUNTIME_CONFIG " + signal + " " + entityPath).sort();
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function validate(artifact, summary, source = {}) {
  return validateCatalogCensusRoleMigration({ artifact, summary, predecessorArtifact: V37, predecessorRawBytes: V37_RAW, resolveChainedArtifact, ...source });
}

function selfHash(artifact) {
  const { artifactCanonicalHash: _artifactCanonicalHash, ...withoutArtifactHash } = artifact;
  artifact.artifactCanonicalHash = catalogCensusRoleMigrationValueHash(withoutArtifactHash);
  return artifact;
}

describe("v38.1 chained migration for scoped capture liveness and the A6 standing policy schema 2 (C1)", () => {
  it("remains an exact retained ancestor and pins the byte-identical v37.1 predecessor", () => {
    const retained = retainedCensusChain(ROOT);
    expect(retained.errors).toEqual([]);
    expect(retained.paths).toContain(V38_PATH);
    expect(V38.schemaVersion).toBe(6);
    expect(chainPolicyFor(V38.migrationId)).toEqual({ artifactPath: V37_PATH, rawSha256: crypto.createHash("sha256").update(V37_RAW).digest("hex"),
      artifactCanonicalHash: V37.artifactCanonicalHash, retainedAtCommit: SOURCE_COMMIT, sourceCommit: SOURCE_COMMIT,
      surfaceCensusScriptSha256: V38.sourceAttestation.surfaceCensusScriptSha256, surfaceContractSha256: V38.sourceAttestation.surfaceContractSha256 });
    expect(V38.predecessorAttestation.reproducedTargetSnapshotHash).toBe(catalogCensusRoleMigrationValueHash(V37.targetSnapshot));
    expect(V38.sourceAttestation.sourceCommit).toBe(SOURCE_COMMIT);
    // The source is the v37.1 target exactly: the census of eee1a054.
    for (const key of ["inventoryHash", "coverageUnitCount", "coverageUnitHash", "factUnitHash", "roleBindingHash", "unitSetHash"]) {
      expect(V38.sourceSnapshot[key]).toBe(V37.targetSnapshot[key]);
    }
    expect(validate(V38)).toEqual([]);
  });

  it("adds only the deterministic A6 protocol units, maps only the registry content, and retires nothing", () => {
    expect(V38.reconciliation).toMatchObject({ sourceUnitCount: 15657, targetUnitCount: 15703, mappedUnitCount: 2, identityMappedUnitCount: 0,
      collapsedSourceUnitCount: 0, addedUnitCount: 46, removedUnitCount: 0 });
    expect(V38.targetSnapshot.factUnitCount).toBe(V38.sourceSnapshot.factUnitCount);
    expect(V38.targetSnapshot.factUnitHash).toBe(V38.sourceSnapshot.factUnitHash);
    expect(V38.additions.every((addition) => addition.reason === "NEW_DETERMINISTIC_POLICY_UNIT"
      && addition.target.role === "CANONICAL_DETERMINISTIC")).toBe(true);
    expect(V38.additions.map((addition) => [addition.target.surfaceId, addition.target.signal, addition.target.entityPath].join(" ")).sort())
      .toEqual(EXPECTED_ADDITIONS);
    expect(V38.mappingGroups.map((group) => group.signal).sort()).toEqual([
      "input:catalog/stale-table-registry.json",
      "semantic-registry:APP_RUNTIME_CONFIG",
    ]);
    expect(V38.mappingGroups.every((group) => group.sourceRole === group.targetRole && group.sourceRole !== "CANONICAL_FACT")).toBe(true);
    expect(V38.identityMappings).toEqual([]); expect(V38.collapseMappings).toEqual([]); expect(V38.delistedEntities).toBeUndefined();
    expect(validateCensusSupersessionAuthorization(V38)).toEqual([]);
  });

  it("refuses an addition presented as a canonical fact", () => {
    const relabelled = structuredClone(V38);
    relabelled.additions[0].target.role = "CANONICAL_FACT";
    expect(validate(selfHash(relabelled))).not.toEqual([]);
  });

  it("refuses an addition moved to another surface", () => {
    const moved = structuredClone(V38);
    moved.additions[0].target.surfaceId = "PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY";
    expect(validate(selfHash(moved))).not.toEqual([]);
  });

  it("qualifies the authentic historical target and refuses v38 as the current migration or floor head", () => {
    const exact = reproduceExactCatalogCensusSource({ artifact: V38, root: ROOT });
    expect(exact.error).toBeUndefined();
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V38_PATH });
    // Target reconstruction uses unchanged units from the supplied census. The later
    // current census therefore cannot reconstruct v38 source/target hashes; the
    // independently reproduced historical source itself is still authenticated.
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("TARGET_SNAPSHOT_MISMATCH inventoryHash");
    const historicalTarget = reproduceExactCatalogCensusSource({ artifact: V39, root: ROOT });
    expect(historicalTarget.error).toBeUndefined();
    expect(chainPolicyFor(V39.migrationId).sourceCommit).toBe("46bf0f78472f621fc86e01442db9c40a64593e36");
    expect(historicalTarget.sourceSummary.inventoryHash).toBe(V38.targetSnapshot.inventoryHash);
    expect(validate(V38, historicalTarget.sourceSummary, exact)).toEqual([]);
    expect(buildCatalogFloorMigrationAuthorization({ artifact: V38, predecessorArtifact: V37, predecessorRawBytes: V37_RAW, resolveChainedArtifact, root: ROOT, summary: historicalTarget.sourceSummary }))
      .toMatchObject({ ok: true, approvedCoverageRemovalCount: 0, approvedEntityRemovalCount: 0, approvedFactRemovalCount: 0 });
    const floor = runSurfaceInventoryFloorCheck({ root: ROOT, migrationArtifactPath: V38_PATH });
    expect(floor).toMatchObject({ ok: false, errors: ["MIGRATION_ARTIFACT_PATH_UNPINNED"],
      blockingErrors: ["MIGRATION_ARTIFACT_PATH_UNPINNED"], acceptanceChanges: [], ratchets: [] });
    expect(floor.migrationAuthorization).toBeUndefined();
    const substituted = structuredClone(V38);
    substituted.sourceSnapshot.inventoryHash = "0".repeat(64);
    selfHash(substituted);
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "v38-substituted-source-"));
    try {
      const artifactPath = path.join(directory, "artifact.json");
      fs.writeFileSync(artifactPath, JSON.stringify(substituted, null, 2) + "\n");
      expect(runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath })).toMatchObject({ ok: false });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  // Hosted Linux exhausted the 240s ceiling while retaining every assertion.
  // Keep a finite host-specific ceiling for the unchanged full-source proof.
  }, process.platform === "linux" ? 600_000 : 240_000);
});
