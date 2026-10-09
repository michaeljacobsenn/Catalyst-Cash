import { V41_CHAIN_POLICY } from "./catalog-census-source-refresh-authorization.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { V40_CHAIN_POLICY, V40_AUTHORIZED_HASH } from "./catalog-census-published-refresh-authorization.mjs";
import { preflightExactCatalogCensusSourcePolicy,
  reproduceExactCatalogCensusSource, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
const root = path.resolve(import.meta.dirname, "..");
const read = relative => { const rawBytes = fs.readFileSync(path.join(root, relative)); return { artifact: JSON.parse(rawBytes), rawBytes }; };
const candidate = read("catalog/census-role-migration-v40.1.json").artifact;
const previous = read(V40_CHAIN_POLICY.artifactPath);
const gitJson = (relative, commit = V40_CHAIN_POLICY.sourceCommit) => JSON.parse(execFileSync("git", ["show", commit + ":" + relative], { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
const oldManifest = gitJson("catalog/evidence/published-factual-claims.json");
// V41 pins the exact v40 target, independent of later published reviews.
const manifest = gitJson("catalog/evidence/published-factual-claims.json", V41_CHAIN_POLICY.sourceCommit);
const oldShards = oldManifest.claimShards.map(ref => gitJson(ref.path));
const shards = manifest.claimShards.map(ref => gitJson(ref.path, V41_CHAIN_POLICY.sourceCommit));
const rows = (collection, kind) => collection.flatMap(shard => shard[kind]).sort((a,b) => a.claimId.localeCompare(b.claimId));
function validate(artifact = candidate, options = {}) {
  return validateCatalogCensusRoleMigration({ artifact, predecessorArtifact: previous.artifact,
    predecessorRawBytes: previous.rawBytes, resolveChainedArtifact: read, ...options });
}
function rehash(artifact) { const { artifactCanonicalHash: _ignored, ...base } = artifact; return { ...base, artifactCanonicalHash: sha256Canonical(base) }; }
describe("exact published local review successor", () => {
  it("retains the independently reviewed published predecessor beneath the source refresh", () => {
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining(["catalog/census-role-migration-v40.1.json"]) });
    expect(candidate.artifactCanonicalHash).toBe(V40_AUTHORIZED_HASH);
    expect(validate()).toEqual([]);
    expect(candidate.reconciliation).toMatchObject({ sourceUnitCount: 15715, targetUnitCount: 15715,
      unchangedUnitCount: 14645, mappedUnitCount: 1070, identityMappedUnitCount: 278,
      collapsedSourceUnitCount: 0, addedUnitCount: 0, removedUnitCount: 0 });
  });
  it("retains every competitor row byte-for-byte, including source and lifecycle evidence", () => {
    const oldRows = rows(oldShards, "competitorClaims");
    expect(oldRows).toHaveLength(266);
    expect(JSON.stringify(rows(shards, "competitorClaims"))).toBe(JSON.stringify(oldRows));
    const mapped = candidate.identityMappings.filter(mapping => mapping.source.surfaceId === "COMPETITOR_REFERENCE_CLAIMS");
    expect(mapped).toHaveLength(266);
    expect(mapped.every(mapping => mapping.source.entityPath === mapping.target.entityPath
      && mapping.source.role === mapping.target.role && mapping.reasons[0] === "EVIDENCED_FACT_REFRESH"
      && mapping.rationale.includes("No competitor recertification"))).toBe(true);
  });
  it("recertifies exactly sixteen unchanged numeric plan values against four canonical consumer sources", () => {
    const old = new Map(rows(oldShards, "productClaims").map(row => [row.claimId, row]));
    const refreshed = rows(shards, "productClaims").filter(row => old.has(row.claimId) && row.verifiedAt !== old.get(row.claimId).verifiedAt);
    expect(refreshed).toHaveLength(16);
    for (const row of refreshed) {
      expect(row.claimValue).toBe(old.get(row.claimId).claimValue);
      expect(row.canonicalTruthSurfaceId).toBe("PLAN_CATALOG");
      expect(row.primarySourceRefs.map(ref => ref.ref)).toEqual([
        "src/modules/planCatalog.js", "src/modules/subscription/tiers.js", "src/modules/subscription/gating.js", "src/modules/tabs/HistoryTab.tsx", row.sourcePath,
      ]);
      expect(row.verifiedAt).toBe("2026-10-04");
      expect(row.expiresAt).toBe("2026-10-11");
      expect(row.effectiveFrom).toBe(old.get(row.claimId).effectiveFrom);
    }
    expect(manifest.appStoreClaims).toEqual(oldManifest.appStoreClaims);
    const aliases = new Map(candidate.identityMappings.filter(mapping => mapping.source.surfaceId === "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS")
      .map(mapping => [mapping.source.entityPath.replace("$declared/claim:", ""), mapping.target.entityPath.replace("$declared/claim:", "")]));
    expect(manifest.blockers).toEqual(oldManifest.blockers.map(blocker => ({ ...blocker,
      claimIds: blocker.claimIds.map(id => aliases.get(id) || id).sort(),
    })));
  });
  it("rebinds exactly twelve privacy occurrences and preserves eleven unchanged facts' old lifecycle", () => {
    const old = oldShards.find(shard => shard.canonicalPath === "site/privacy.html").productClaims;
    const current = shards.find(shard => shard.canonicalPath === "site/privacy.html").productClaims;
    const oldIds = new Set(old.map(row => row.claimId)); const newIds = new Set(current.map(row => row.claimId));
    const removed = old.filter(row => !newIds.has(row.claimId)); const added = current.filter(row => !oldIds.has(row.claimId));
    expect(removed).toHaveLength(12); expect(added).toHaveLength(12);
    const mappings = candidate.identityMappings.filter(mapping => mapping.source.surfaceId === "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS");
    expect(mappings).toHaveLength(12);
    for (const row of added) {
      const mapping = mappings.find(mapping => mapping.target.entityPath.includes(row.claimId));
      const prior = removed.find(prior => mapping.source.entityPath.includes(prior.claimId));
      expect(prior).toBeDefined();
      if (row.claimValue === "2026-10-04") {
        expect(prior.claimValue).toBe("2026-06-29"); expect(row.verifiedAt).toBe("2026-10-04");
      } else {
        expect(row.candidateFact).toEqual(prior.candidateFact);
        expect(row.verifiedAt).toBe(prior.verifiedAt); expect(row.expiresAt).toBe(prior.expiresAt);
        expect(row.primarySourceRefs).toEqual(prior.primarySourceRefs);
      }
    }
  });
  it.each([
    artifact => { artifact.identityMappings[0].target.valueHash = "0".repeat(64); },
    artifact => { artifact.identityMappings.pop(); },
    artifact => { artifact.reconciliation.removedUnitCount = 1; },
    artifact => { artifact.sourceAttestation.sourceCommit = "a".repeat(40); },
  ])("rejects semantic, evidence, identity or accounting tampering despite self rehash", change => {
    const changed = structuredClone(candidate); change(changed);
    expect(validate(rehash(changed))).toContain("PUBLISHED_CENSUS_REFRESH_EXACT_AUTHORIZATION_MISMATCH");
  });
  it("rejects changed retained predecessor bytes", () => {
    expect(validate(candidate, { predecessorRawBytes: Buffer.concat([previous.rawBytes, Buffer.from(" ")]) }))
      .toContain("predecessorAttestation:RAW_HASH_MISMATCH");
  });
  it("authenticates exact source policy before any subprocess can execute", () => {
    const altered = structuredClone(candidate); altered.sourceAttestation.surfaceContractSha256 = "0".repeat(64);
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: altered }).ok).toBe(false);
    const stages = [];
    expect(reproduceExactCatalogCensusSource({ artifact: altered, root, onSubprocess: stage => stages.push(stage) }).ok).toBe(false);
    expect(stages).toEqual([]);
  });
});
