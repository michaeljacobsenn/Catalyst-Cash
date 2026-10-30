import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { V49_AUTHORIZED_HASH, V49_CHAIN_POLICY, validateFinitePilotCensusAuthorization } from "./catalog-census-finite-pilot-authorization.mjs";
import { DEFAULT_ARTIFACT_PATH, preflightExactCatalogCensusSourcePolicy, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => { const rawBytes = fs.readFileSync(path.join(root, relative)); return { artifact: JSON.parse(rawBytes), rawBytes }; };
const candidate = read("catalog/census-role-migration-v49.1.json").artifact;
const previous = read(V49_CHAIN_POLICY.artifactPath);
const validate = (artifact, predecessorRawBytes = previous.rawBytes) => validateCatalogCensusRoleMigration({
  artifact, predecessorArtifact: previous.artifact, predecessorRawBytes, resolveChainedArtifact: read,
});
const rehash = artifact => { const { artifactCanonicalHash: _ignored, ...base } = artifact; return { ...base, artifactCanonicalHash: sha256Canonical(base) }; };

describe("exact finite-pilot deterministic-policy census successor", () => {
  it("retains v48 and admits only fifteen deterministic additions and two DERIVED metadata mappings", () => {
    expect(DEFAULT_ARTIFACT_PATH).toBe("catalog/census-role-migration-v49.1.json");
    expect(candidate.artifactCanonicalHash).toBe(V49_AUTHORIZED_HASH);
    expect(validate(candidate)).toEqual([]);
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining([V49_CHAIN_POLICY.artifactPath]) });
    expect(candidate.reconciliation).toEqual({ sourceUnitCount: 15887, targetUnitCount: 15902, unchangedUnitCount: 15885,
      mappedUnitCount: 2, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0, addedUnitCount: 15, removedUnitCount: 0, mappingGroupCount: 2 });
    expect(candidate.sourceSnapshot.factUnitCount).toBe(2554);
    expect(candidate.targetSnapshot.factUnitCount).toBe(2554);
    expect(candidate.sourceSnapshot.factUnitHash).toBe(candidate.targetSnapshot.factUnitHash);
    expect(candidate.additions.every(value => value.target.role === "CANONICAL_DETERMINISTIC"
      && value.target.surfaceId === "APP_RUNTIME_CONFIG"
      && ["table:shared/a6FreshnessCapacity.js#A6_FINITE_PILOT_DESIGN", "table:shared/a6FreshnessCapacity.js#PROGRAMME_KEYS"].includes(value.target.signal))).toBe(true);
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
    expect(validateFinitePilotCensusAuthorization(substituted)).toEqual(["FINITE_PILOT_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
    expect(validate(substituted)).toContain("FINITE_PILOT_CENSUS_EXACT_AUTHORIZATION_MISMATCH");
  });
  it("refuses changed predecessor bytes even when the parsed predecessor is unchanged", () => {
    expect(validate(candidate, Buffer.concat([previous.rawBytes, Buffer.from("\n")]))).toContain("predecessorAttestation:RAW_HASH_MISMATCH");
  });
  it("refuses caller-substituted source policy before any replay", () => {
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: candidate, chainPolicy: { ...V49_CHAIN_POLICY, sourceCommit: "0".repeat(40) } }))
      .toMatchObject({ ok: false, error: "chainPolicy:OVERRIDE_FORBIDDEN" });
  });
});
