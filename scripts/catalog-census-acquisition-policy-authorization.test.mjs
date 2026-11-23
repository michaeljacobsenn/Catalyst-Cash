import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { V50_AUTHORIZED_HASH, V50_CHAIN_POLICY, V51_AUTHORIZED_HASH, V51_CHAIN_POLICY, V52_AUTHORIZED_HASH, V52_CHAIN_POLICY, V54_CHAIN_POLICY, validateAcquisitionPolicyCensusAuthorization } from "./catalog-census-acquisition-policy-authorization.mjs";
import { DEFAULT_ARTIFACT_PATH, preflightExactCatalogCensusSourcePolicy, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => { const rawBytes = fs.readFileSync(path.join(root, relative)); return { artifact: JSON.parse(rawBytes), rawBytes }; };
const candidate = read("catalog/census-role-migration-v50.1.json").artifact;
const previous = read(V50_CHAIN_POLICY.artifactPath);
const validate = (artifact, predecessorRawBytes = previous.rawBytes) => validateCatalogCensusRoleMigration({
  artifact, predecessorArtifact: previous.artifact, predecessorRawBytes, resolveChainedArtifact: read,
});
const rehash = artifact => { const { artifactCanonicalHash: _ignored, ...base } = artifact; return { ...base, artifactCanonicalHash: sha256Canonical(base) }; };

describe("exact acquisition-policy deterministic-policy census successor", () => {
  it("retains v49 and admits only 46 deterministic additions and two DERIVED metadata mappings", () => {
    expect(candidate.artifactCanonicalHash).toBe(V50_AUTHORIZED_HASH);
    expect(validate(candidate)).toEqual([]);
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining([V50_CHAIN_POLICY.artifactPath]) });
    expect(candidate.reconciliation).toEqual({ sourceUnitCount: 15902, targetUnitCount: 15948, unchangedUnitCount: 15900,
      mappedUnitCount: 2, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0, addedUnitCount: 46, removedUnitCount: 0, mappingGroupCount: 2 });
    expect(candidate.sourceSnapshot.factUnitCount).toBe(2554);
    expect(candidate.targetSnapshot.factUnitCount).toBe(2554);
    expect(candidate.sourceSnapshot.factUnitHash).toBe(candidate.targetSnapshot.factUnitHash);
    expect(candidate.additions.every(value => value.target.role === "CANONICAL_DETERMINISTIC"
      && value.target.surfaceId === "APP_RUNTIME_CONFIG"
      && ["A6_C237_CAPACITY", "A6_C237_EXCLUDED_TARGETS", "A6_INTEGRATION_SETTLED_TARGETS", "A6_INTEGRATION_SUCCESSOR_STOP_RULE", "A6_MAX_DIAGNOSTIC_POLICY"].map(binding => "table:shared/a6FreshnessCapacity.js#" + binding).includes(value.target.signal))).toBe(true);
    expect(candidate.mappingGroups.every(value => value.sourceRole === "DERIVED" && value.targetRole === "DERIVED"
      && value.origin === "catalog/stale-table-registry.json")).toBe(true);
    expect(candidate.identityMappings).toEqual([]);
    expect(candidate.collapseMappings).toEqual([]);
    expect(candidate.delistedEntities).toBeUndefined();
  });
  it.each(["digest", "addition", "parent", "source", "count", "downgrade"])("refuses self-rehashed %s drift", fault => {
    const altered = structuredClone(candidate);
    if (fault === "digest") altered.mappingGroups[0].units[0].targetValueHash = "0".repeat(64);
    if (fault === "addition") altered.additions[0].target.role = "CANONICAL_FACT";
    if (fault === "parent") altered.predecessorAttestation.rawSha256 = "0".repeat(64);
    if (fault === "source") altered.sourceAttestation.sourceCommit = "0".repeat(40);
    if (fault === "count") altered.reconciliation.removedUnitCount = 1;
    if (fault === "downgrade") { altered.schemaVersion = 4; delete altered.sourceAttestation; }
    const substituted = rehash(altered);
    expect(validateAcquisitionPolicyCensusAuthorization(substituted)).toEqual(["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
    expect(validate(substituted)).toContain("ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH");
  });
  it("refuses changed predecessor bytes even when the parsed predecessor is unchanged", () => {
    expect(validate(candidate, Buffer.concat([previous.rawBytes, Buffer.from("\n")]))).toContain("predecessorAttestation:RAW_HASH_MISMATCH");
  });
  it("refuses caller-substituted source policy before any replay", () => {
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: candidate, chainPolicy: { ...V50_CHAIN_POLICY, sourceCommit: "0".repeat(40) } }))
      .toMatchObject({ ok: false, error: "chainPolicy:OVERRIDE_FORBIDDEN" });
  });
});


describe("exact C249 capacity classification", () => {
  it("adds seven deterministic units to retained v50 and conserves all fact units", () => {
    const { artifact } = read("catalog/census-role-migration-v51.1.json");
    const predecessor = read(V51_CHAIN_POLICY.artifactPath);
    expect(artifact.artifactCanonicalHash).toBe(V51_AUTHORIZED_HASH);
    expect(validateCatalogCensusRoleMigration({
      artifact, predecessorArtifact: predecessor.artifact,
      predecessorRawBytes: predecessor.rawBytes, resolveChainedArtifact: read,
    })).toEqual([]);
    expect(artifact.reconciliation).toMatchObject({
      addedUnitCount: 7, removedUnitCount: 0, mappedUnitCount: 2,
      identityMappedUnitCount: 0, collapsedSourceUnitCount: 0,
    });
    expect(artifact.targetSnapshot.factUnitCount).toBe(artifact.sourceSnapshot.factUnitCount);
    expect(artifact.targetSnapshot.factUnitHash).toBe(artifact.sourceSnapshot.factUnitHash);
    expect(artifact.additions.every(({ target }) => target.role === "CANONICAL_DETERMINISTIC"
      && target.surfaceId === "APP_RUNTIME_CONFIG"
      && target.signal === "table:shared/a6FreshnessCapacity.js#A6_C249_CAPACITY")).toBe(true);
    const substituted = structuredClone(artifact);
    substituted.additions[0].target.role = "CANONICAL_FACT";
    expect(validateAcquisitionPolicyCensusAuthorization(rehash(substituted)))
      .toEqual(["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
  });
});

describe("exact C265 finite capacity classification", () => {
  it("adds seven deterministic units to retained v51 with no fact or unit removal", () => {
    const { artifact } = read("catalog/census-role-migration-v52.1.json"), predecessor = read(V52_CHAIN_POLICY.artifactPath);
    expect(artifact.artifactCanonicalHash).toBe(V52_AUTHORIZED_HASH);
    expect(validateCatalogCensusRoleMigration({ artifact, predecessorArtifact: predecessor.artifact,
      predecessorRawBytes: predecessor.rawBytes, resolveChainedArtifact: read })).toEqual([]);
    expect(artifact.reconciliation).toMatchObject({ addedUnitCount: 7, removedUnitCount: 0,
      mappedUnitCount: 2, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0 });
    expect(artifact.targetSnapshot.factUnitCount).toBe(artifact.sourceSnapshot.factUnitCount);
    expect(artifact.targetSnapshot.factUnitHash).toBe(artifact.sourceSnapshot.factUnitHash);
    expect(artifact.additions.every(({ target }) => target.role === "CANONICAL_DETERMINISTIC"
      && target.surfaceId === "APP_RUNTIME_CONFIG"
      && target.signal === "table:shared/a6FreshnessCapacity.js#A6_C265_FINITE_CAPACITY")).toBe(true);
    const changed = structuredClone(artifact); changed.additions[0].target.role = "CANONICAL_FACT";
    expect(validateAcquisitionPolicyCensusAuthorization(rehash(changed)))
      .toEqual(["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
  });
});

it("retains v52 facts and adds only the guarded Worker scoped binding name", () => {
  const { artifact } = read("catalog/census-role-migration-v53.1.json");
  const predecessor = read("catalog/census-role-migration-v52.1.json");
  expect(validateCatalogCensusRoleMigration({ artifact, predecessorArtifact: predecessor.artifact,
    predecessorRawBytes: predecessor.rawBytes, resolveChainedArtifact: read })).toEqual([]);
  expect(artifact.reconciliation).toMatchObject({ addedUnitCount: 1, removedUnitCount: 0, mappedUnitCount: 2,
    identityMappedUnitCount: 0, collapsedSourceUnitCount: 0 });
  expect(artifact.targetSnapshot.factUnitHash).toBe(artifact.sourceSnapshot.factUnitHash);
  expect(artifact.additions).toMatchObject([{ target: { role: "CANONICAL_DETERMINISTIC", surfaceId: "APP_RUNTIME_CONFIG",
    signal: "claim:shared/a6ScopedCaptureLiveness.js#A6_SCOPED_CAPTURE_RELEASE_BINDING" } }]);
});

it("accepts only the exact v54 acquisition-policy registrations over retained v53", () => {
  expect(DEFAULT_ARTIFACT_PATH).toBe("catalog/census-role-migration-v54.1.json");
  const { artifact } = read(DEFAULT_ARTIFACT_PATH);
  const predecessor = read(V54_CHAIN_POLICY.artifactPath);
  expect(validateCatalogCensusRoleMigration({ artifact, predecessorArtifact: predecessor.artifact,
    predecessorRawBytes: predecessor.rawBytes, resolveChainedArtifact: read })).toEqual([]);
  expect(artifact.reconciliation).toMatchObject({ addedUnitCount: 24, removedUnitCount: 0, mappedUnitCount: 2,
    identityMappedUnitCount: 0, collapsedSourceUnitCount: 0 });
  expect(artifact.targetSnapshot.factUnitHash).toBe(artifact.sourceSnapshot.factUnitHash);
  expect(artifact.additions.every(({ target }) => target.role === "CANONICAL_DETERMINISTIC"
    && target.surfaceId === "APP_RUNTIME_CONFIG")).toBe(true);
  const altered = structuredClone(artifact);
  altered.additions[0].target.role = "CANONICAL_FACT";
  expect(validateAcquisitionPolicyCensusAuthorization(rehash(altered)))
    .toEqual(["ACQUISITION_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
});
