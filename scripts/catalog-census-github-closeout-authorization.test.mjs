import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  V47_AUTHORIZED_HASH, V47_CHAIN_POLICY, V47_COMPETITOR_PACKAGING,
} from "./catalog-census-github-closeout-authorization.mjs";
import {
  chainPolicyFor,
  preflightExactCatalogCensusSourcePolicy, reproduceExactCatalogCensusSource,
  runCatalogCensusRoleMigrationCheck, validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";
import { discoverSemanticTables } from "./catalog-semantic-table-registry.mjs";

const root = path.resolve(import.meta.dirname, "..");
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const read = relative => {
  const rawBytes = fs.readFileSync(path.join(root, relative));
  return { artifact: JSON.parse(rawBytes), rawBytes };
};
const gitJson = relative => JSON.parse(execFileSync("git", [
  "show", V47_CHAIN_POLICY.sourceCommit + ":" + relative,
], { cwd: root, maxBuffer: 8 * 1024 * 1024 }));
const candidate = read("catalog/census-role-migration-v47.1.json").artifact;
const previous = read(V47_CHAIN_POLICY.artifactPath);
const oldManifest = gitJson("catalog/evidence/published-factual-claims.json");
const manifest = read("catalog/evidence/published-factual-claims.json").artifact;
const oldShards = oldManifest.claimShards.map(ref => gitJson(ref.path));
const shards = manifest.claimShards.map(ref => read(ref.path).artifact);
const rows = (collection, kind) => collection.flatMap(shard => shard[kind])
  .sort((a, b) => a.claimId.localeCompare(b.claimId));
const rehash = artifact => {
  const { artifactCanonicalHash: _ignored, ...base } = artifact;
  return { ...base, artifactCanonicalHash: sha256Canonical(base) };
};
const validate = artifact => validateCatalogCensusRoleMigration({
  artifact, predecessorArtifact: previous.artifact,
  predecessorRawBytes: previous.rawBytes, resolveChainedArtifact: read,
});

describe("isolated historical census replay", () => {
  // Hosted Linux measured 228s with real durable TEST I/O; only the harness budget differs.
  it("preserves pinned historical bytes after expiry while current classifications still expire", () => {
    const future = Date.parse("2035-01-01T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(future);
      const exact = reproduceExactCatalogCensusSource({ artifact: candidate, root });
      expect(exact.error).toBeUndefined();
      expect(sha(exact.sourceSummaryRawBytes)).toBe(candidate.sourceAttestation.sourceSummarySha256);
      expect(sha256Canonical(exact.sourceSummary)).toBe(candidate.sourceAttestation.sourceSummaryCanonicalHash);
      expect(Date.now()).toBe(future);
      expect(discoverSemanticTables(root).errors.some(error => error.startsWith("SEMANTIC_EXEMPTION_EXPIRED ")))
        .toBe(true);
    } finally {
      vi.useRealTimers();
    }
    // Reuses the exact replay cache, but independently evaluates the current
    // target with the actual clock and every unchanged migration constraint.
    const current = runCatalogCensusRoleMigrationCheck({ root, artifactPath: "catalog/census-role-migration-v47.1.json" });
    expect(current.errors.some(error => error.startsWith("sourceAttestation:"))).toBe(false);
    expect(current.errors).toContain("TARGET_SNAPSHOT_MISMATCH coverageUnitCount");
    // The separately reviewed additive C221 target needs its own successor;
    // historical replay must not waive that current-target obligation.
  }, process.platform === "linux" ? 600000 : 120000);
});

describe("exact GitHub census successor", () => {
  it("preserves the complete registered chain and accounts for every endpoint", () => {
    expect(retainedCensusChain(root).paths).toContain("catalog/census-role-migration-v47.1.json");
    expect(candidate.artifactCanonicalHash).toBe(V47_AUTHORIZED_HASH);
    expect(validate(candidate)).toEqual([]);
    expect(retainedCensusChain(root).errors).toEqual([]);
    expect(candidate.reconciliation).toEqual({
      sourceUnitCount: 15788, targetUnitCount: 15792, unchangedUnitCount: 14580,
      mappedUnitCount: 1208, identityMappedUnitCount: 266, collapsedSourceUnitCount: 0,
      addedUnitCount: 4, removedUnitCount: 0, mappingGroupCount: 7,
    });
    expect(candidate.collapseMappings).toEqual([]);
    expect(candidate.additions.map(entry => entry.target.origin).sort()).toEqual([
      "site/img/share-cardpointers-dark-20260716-3.png",
      "site/img/share-maxrewards-dark-20260716-3.png",
      "site/img/share-rocket-money-dark-20260716-3.png",
      "site/img/share-ynab-dark-20260716-3.png",
    ]);
  });

  it("keeps every competitor row and its lifecycle/debt exactly unchanged", () => {
    const oldRows = rows(oldShards, "competitorClaims");
    const currentRows = rows(shards, "competitorClaims");
    expect(currentRows).toEqual(oldRows);
    expect(sha256Canonical(currentRows)).toBe(V47_COMPETITOR_PACKAGING.completeRowsCanonicalHash);
    expect(currentRows).toHaveLength(V47_COMPETITOR_PACKAGING.count);
    expect(manifest.coverageUnits.COMPETITOR_REFERENCE_CLAIMS).toEqual(
      oldManifest.coverageUnits.COMPETITOR_REFERENCE_CLAIMS,
    );
    expect(candidate.identityMappings).toHaveLength(266);
    for (const mapping of candidate.identityMappings) {
      expect(mapping.source.surfaceId).toBe("COMPETITOR_REFERENCE_CLAIMS");
      expect(mapping.source.entityPath).toBe(mapping.target.entityPath);
      expect(mapping.source.role).toBe("CANONICAL_FACT");
      expect(mapping.target.role).toBe("CANONICAL_FACT");
      expect(mapping.source.valueHash).toBe(V47_COMPETITOR_PACKAGING.sourceValueHash);
      expect(mapping.target.valueHash).toBe(V47_COMPETITOR_PACKAGING.targetValueHash);
      expect(mapping.changeKinds).toEqual(["VALUE_HASH_CHANGED"]);
      expect(mapping.reasons).toEqual(["CONTROL_FLOW_NOT_EXTERNAL_FACT", "ROLE_METADATA_CONTENT_UPDATED"]);
    }
  });

  it("binds physical shards and exactly the already reviewed forty product metadata updates", () => {
    expect(sha(fs.readFileSync(path.join(root, "catalog/evidence/published-factual-claims.json"))))
      .toBe(V47_COMPETITOR_PACKAGING.targetManifestSha256);
    for (const ref of manifest.claimShards) {
      expect(sha(fs.readFileSync(path.join(root, ref.path)))).toBe(ref.sha256);
    }
    const oldRows = rows(oldShards, "productClaims");
    const currentRows = rows(shards, "productClaims");
    expect(currentRows.map(row => row.claimId)).toEqual(oldRows.map(row => row.claimId));
    const prior = new Map(oldRows.map(row => [row.claimId, row]));
    const changed = currentRows.filter(row => sha256Canonical(row) !== sha256Canonical(prior.get(row.claimId)));
    expect(changed).toHaveLength(40);
    expect(sha256Canonical(changed.map(row => row.claimId).sort()))
      .toBe("f85352da8b294cded352dc80ef26cb2e44a347db4596ba20828cc22f1f14ab8d");
    for (const row of currentRows) expect(row.claimValue).toBe(prior.get(row.claimId).claimValue);
    expect(manifest.appStoreClaims).toEqual(oldManifest.appStoreClaims);
    expect(manifest.blockers).toEqual(oldManifest.blockers);
    expect(manifest.coverageUnits).toEqual(oldManifest.coverageUnits);
  });

  it.each(["fact-refresh", "role", "row", "parent", "count"])(
    "refuses a self-rehashed unauthorized %s transition",
    fault => {
      const altered = structuredClone(candidate);
      if (fault === "fact-refresh") altered.identityMappings[0].reasons = ["EVIDENCED_FACT_REFRESH"];
      if (fault === "role") altered.identityMappings[0].target.role = "DERIVED";
      if (fault === "row") altered.identityMappings[0].target.entityPath += "-other";
      if (fault === "parent") altered.predecessorAttestation.rawSha256 = "0".repeat(64);
      if (fault === "count") altered.reconciliation.removedUnitCount = 1;
      expect(validate(rehash(altered))).toContain("GITHUB_CLOSEOUT_CENSUS_EXACT_AUTHORIZATION_MISMATCH");
    },
  );

  it("refuses an unknown head and caller-substituted source policy before replay", () => {
    const unknown = rehash({ ...candidate, migrationId: "catalog-census-role-migration-unregistered-TEST" });
    expect(preflightExactCatalogCensusSourcePolicy({ artifact: unknown }).ok).toBe(false);
    expect(chainPolicyFor(unknown.migrationId)).toBeNull();
    expect(preflightExactCatalogCensusSourcePolicy({
      artifact: candidate, chainPolicy: { ...V47_CHAIN_POLICY, sourceCommit: "0".repeat(40) },
    }).ok).toBe(false);
  });
});
