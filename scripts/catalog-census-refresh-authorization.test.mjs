import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { V39_CHAIN_POLICY, V39_AUTHORIZED_HASH, validateCensusRefreshAuthorization } from "./catalog-census-refresh-authorization.mjs";
import { preflightExactCatalogCensusSourcePolicy,
  reproduceExactCatalogCensusSource, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
const root = path.resolve(import.meta.dirname, "..");
const read = relative => {
  const rawBytes = fs.readFileSync(path.join(root, relative));
  return { artifact: JSON.parse(rawBytes), rawBytes };
};
const candidate = read("catalog/census-role-migration-v39.1.json").artifact;
const predecessor = read(V39_CHAIN_POLICY.artifactPath);
function validate(artifact = candidate, options = {}) {
  return validateCatalogCensusRoleMigration({ artifact, predecessorArtifact: predecessor.artifact,
    predecessorRawBytes: predecessor.rawBytes, resolveChainedArtifact: read, ...options });
}
function rehash(artifact) {
  const { artifactCanonicalHash: _ignored, ...base } = artifact;
  return { ...base, artifactCanonicalHash: sha256Canonical(base) };
}
describe("exact immutable v39 census candidate", () => {
  it("retains the independently reviewed exact v39 predecessor beneath the published successor", () => {
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining(["catalog/census-role-migration-v39.1.json"]) });
    expect(candidate.artifactCanonicalHash).toBe(V39_AUTHORIZED_HASH);
    expect(validate()).toEqual([]);
  });
  it("preserves every prior unit with five replacements and retained delivery tombstones", () => {
    expect(candidate.reconciliation).toMatchObject({ sourceUnitCount: 15703, targetUnitCount: 15715,
      identityMappedUnitCount: 35, collapsedSourceUnitCount: 10, addedUnitCount: 22, removedUnitCount: 0 });
    expect(candidate.identityMappings.filter(m => m.reasons.includes("RECORD_TOMBSTONE"))).toHaveLength(5);
    expect(candidate.additions.filter(a => a.reason === "NEW_SUPERSEDING_RECORD")).toHaveLength(5);
    expect(candidate.reconciliation.unchangedUnitCount + candidate.reconciliation.mappedUnitCount)
      .toBe(candidate.reconciliation.sourceUnitCount);
  });
  it.each([
    a => { a.identityMappings[0].target.valueHash = "0".repeat(64); },
    a => { a.identityMappings[0].rationale = "evidence:invented#" + "0".repeat(64); },
    a => { a.collapseMappings.pop(); },
    a => { a.additions.pop(); },
    a => { a.reconciliation.removedUnitCount = 1; },
    a => { a.sourceSnapshot.sourceCommit = "a".repeat(40); },
    a => { a.sourceAttestation.surfaceCensusScriptSha256 = "b".repeat(64); },
  ])("rejects unauthorized semantic or accounting changes after self rehash", change => {
    const altered = structuredClone(candidate); change(altered);
    const changed = rehash(altered);
    expect(validateCensusRefreshAuthorization(changed)).toEqual(["CENSUS_REFRESH_EXACT_AUTHORIZATION_MISMATCH"]);
    expect(validate(changed)).toContain("CENSUS_REFRESH_EXACT_AUTHORIZATION_MISMATCH");
  });
  it("rejects equal parsed predecessor data whose retained bytes changed", () => {
    expect(validate(candidate, { predecessorRawBytes: Buffer.concat([predecessor.rawBytes, Buffer.from(" ")]) }))
      .toContain("predecessorAttestation:RAW_HASH_MISMATCH");
  });
  it("refuses caller source-policy substitution", () => {
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: candidate,
      chainPolicy: { ...V39_CHAIN_POLICY, sourceCommit: "a".repeat(40) } }).error).toBe("chainPolicy:OVERRIDE_FORBIDDEN");
  });
  it("authenticates Git-selected execution inputs before starting any subprocess", () => {
    const altered = structuredClone(candidate);
    altered.sourceAttestation.surfaceCensusScriptSha256 = "0".repeat(64);
    const subprocesses = [];
    const result = reproduceExactCatalogCensusSource({ artifact: altered, root,
      onSubprocess: stage => subprocesses.push(stage) });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("sourceAttestation.surfaceCensusScriptSha256:POLICY_MISMATCH");
    expect(subprocesses).toEqual([]);
  });
});
