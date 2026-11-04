import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { V48_AUTHORIZED_HASH, V48_CHAIN_POLICY, validateFreshnessPolicyCensusAuthorization } from "./catalog-census-freshness-policy-authorization.mjs";
import { preflightExactCatalogCensusSourcePolicy, runCatalogCensusRoleMigrationCheck, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => { const rawBytes = fs.readFileSync(path.join(root, relative)); return { artifact: JSON.parse(rawBytes), rawBytes }; };
const candidate = read("catalog/census-role-migration-v48.1.json").artifact;
const previous = read(V48_CHAIN_POLICY.artifactPath);
const validate = artifact => validateCatalogCensusRoleMigration({ artifact, predecessorArtifact: previous.artifact, predecessorRawBytes: previous.rawBytes, resolveChainedArtifact: read });
const rehash = artifact => { const { artifactCanonicalHash: _ignored, ...base } = artifact; return { ...base, artifactCanonicalHash: sha256Canonical(base) }; };

describe("exact freshness deterministic-policy census successor", () => {
  it("retains every historical transition and admits only the exact additive policy delta", () => {
    expect(retainedCensusChain(root).paths).toContain("catalog/census-role-migration-v48.1.json");
    expect(candidate.artifactCanonicalHash).toBe(V48_AUTHORIZED_HASH);
    expect(validate(candidate)).toEqual([]);
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining(["catalog/census-role-migration-v47.1.json"]) });
    expect(candidate.reconciliation).toEqual({ sourceUnitCount: 15792, targetUnitCount: 15887, unchangedUnitCount: 15790,
      mappedUnitCount: 2, identityMappedUnitCount: 0, collapsedSourceUnitCount: 0, addedUnitCount: 95, removedUnitCount: 0, mappingGroupCount: 2 });
    expect(candidate.sourceSnapshot.factUnitCount).toBe(candidate.targetSnapshot.factUnitCount);
    expect(candidate.sourceSnapshot.factUnitHash).toBe(candidate.targetSnapshot.factUnitHash);
    expect(candidate.additions.every(value => value.target.role === "CANONICAL_DETERMINISTIC")).toBe(true);
    expect(candidate.mappingGroups.every(value => value.sourceRole === "DERIVED" && value.targetRole === "DERIVED")).toBe(true);
    expect(candidate.identityMappings).toEqual([]);
    expect(candidate.collapseMappings).toEqual([]);
    expect(candidate.delistedEntities).toBeUndefined();
  });
  it.each(["value", "addition", "parent", "source", "count"])("refuses self-rehashed %s drift", fault => {
    const altered = structuredClone(candidate);
    if (fault === "value") altered.mappingGroups[0].units[0].targetValueHash = "0".repeat(64);
    if (fault === "addition") altered.additions[0].target.role = "CANONICAL_FACT";
    if (fault === "parent") altered.predecessorAttestation.rawSha256 = "0".repeat(64);
    if (fault === "source") altered.sourceAttestation.sourceCommit = "0".repeat(40);
    if (fault === "count") altered.reconciliation.removedUnitCount = 1;
    expect(validateFreshnessPolicyCensusAuthorization(rehash(altered))).toEqual(["FRESHNESS_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH"]);
    expect(validate(rehash(altered))).toContain("FRESHNESS_POLICY_CENSUS_EXACT_AUTHORIZATION_MISMATCH");
  });
  it("refuses caller-substituted source policy before any replay", () => {
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: candidate, chainPolicy: { ...V48_CHAIN_POLICY, sourceCommit: "0".repeat(40) } }))
      .toMatchObject({ ok: false, error: "chainPolicy:OVERRIDE_FORBIDDEN" });
  });
  // Hosted Linux measured 250s with real durable TEST I/O; only the harness budget differs.
  it("qualifies exact historical main plus the actual current target and refuses current expiry", () => {
    const result = runCatalogCensusRoleMigrationCheck({ root });
    expect(result.errors).toEqual([]);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2035-01-01T12:00:00.000Z"));
      const expired = runCatalogCensusRoleMigrationCheck({ root });
      expect(expired.ok).toBe(false);
      expect(expired.errors.some(error => error.startsWith("CENSUS_ERROR SEMANTIC_EXEMPTION_EXPIRED "))).toBe(true);
    } finally { vi.useRealTimers(); }
  }, process.platform === "linux" ? 600000 : 180000);
});
