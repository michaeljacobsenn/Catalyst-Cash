import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_ARTIFACT_PATH,
  buildCatalogCensusRoleMigrationArtifact,
  catalogCensusRoleMigrationValueHash,
  chainPolicyFor,
  isChainedMigrationSchema,
  runCatalogCensusRoleMigrationCheck,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import {
  buildCatalogFloorMigrationAuthorization,
  evaluateSurfaceInventoryFloors,
} from "./catalog-surface-floors.mjs";
import { buildCatalogSurfaceCensus, summarizeCatalogSurfaceCensus } from "./catalog-surface-census.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V28 = "catalog-census-role-migration-v28.1";
const V28_PATH = "catalog/census-role-migration-v28.1.json";
const ARTIFACT = JSON.parse(fs.readFileSync(path.join(ROOT, V28_PATH), "utf8"));
const V27_RAW = fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v27.1.json"));
const V27 = JSON.parse(V27_RAW.toString("utf8"));
const resolveChainedArtifact = (relative) => {
  try {
    const rawBytes = fs.readFileSync(path.join(ROOT, relative));
    return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
  } catch {
    return null;
  }
};

function rehash(artifact) {
  const { artifactCanonicalHash: _ignored, ...base } = artifact;
  return { ...base, artifactCanonicalHash: catalogCensusRoleMigrationValueHash(base) };
}

function validate(artifact, options = {}) {
  return validateCatalogCensusRoleMigration({
    artifact,
    predecessorArtifact: V27,
    predecessorRawBytes: V27_RAW,
    resolveChainedArtifact,
    ...options,
  });
}

let cachedSummary;
function currentSummary() {
  if (!cachedSummary) {
    const census = buildCatalogSurfaceCensus({ root: ROOT });
    cachedSummary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  }
  return cachedSummary;
}

describe("prepared v28.1 offer-supersession migration (chained, not yet the head)", () => {
  it("is chain-valid against the pinned v27.1 predecessor and accounts for every unit", () => {
    expect(chainPolicyFor(V28)).toMatchObject({
      artifactPath: "catalog/census-role-migration-v27.1.json",
      reproducedAtCommit: "d7c0829e57cc6f97b36f4e7a9fe6634412ad0c69",
    });
    expect(isChainedMigrationSchema(ARTIFACT.schemaVersion)).toBe(true);
    expect(ARTIFACT.schemaVersion).toBe(5);
    expect(validate(ARTIFACT)).toEqual([]);
    expect(ARTIFACT.reconciliation).toMatchObject({
      sourceUnitCount: 15432,
      targetUnitCount: 15436,
      identityMappedUnitCount: 28,
      collapsedSourceUnitCount: 4,
      addedUnitCount: 8,
      removedUnitCount: 0,
    });
    const reasons = (list) => list.map((mapping) => mapping.reasons.join("+")).sort();
    expect(reasons(ARTIFACT.identityMappings).filter((r) => r === "RECORD_TOMBSTONE")).toHaveLength(2);
    expect(reasons(ARTIFACT.identityMappings).filter((r) => r === "EVIDENCED_FACT_REFRESH")).toHaveLength(26);
    expect(reasons(ARTIFACT.collapseMappings)).toEqual(["RECORD_TOMBSTONE", "RECORD_TOMBSTONE", "RECORD_TOMBSTONE", "RECORD_TOMBSTONE"]);
    expect(ARTIFACT.additions.filter((addition) => addition.reason === "NEW_SUPERSEDING_RECORD")).toHaveLength(2);
    expect(ARTIFACT.delistedEntities.map((entry) => entry.retiredRecordId).sort()).toEqual([
      "bonus:chase-sapphire-preferred-100000-5000-90",
      "bonus:chase-sapphire-preferred-100000-5000-90",
      "bonus:chase-world-of-hyatt-business-60000-5000-90",
    ]);
    for (const mapping of ARTIFACT.identityMappings.filter((m) => m.reasons.includes("EVIDENCED_FACT_REFRESH"))) {
      expect(mapping.rationale).toMatch(/evidence:[a-z0-9.-]+#[a-f0-9]{64}/);
      expect(mapping.changeKinds).toEqual(["VALUE_HASH_CHANGED"]);
    }
  });

  it("passes as the chain head only after the source-baseline write; before it, it refuses the census", { timeout: 120_000 }, () => {
    const result = runCatalogCensusRoleMigrationCheck({ root: ROOT, artifactPath: V28_PATH });
    if (DEFAULT_ARTIFACT_PATH === V28_PATH) {
      expect(result.ok).toBe(true);
      expect(result.errors).toEqual([]);
      return;
    }
    if (DEFAULT_ARTIFACT_PATH === "catalog/census-role-migration-v29.1.json") {
      expect(result.ok).toBe(false);
      expect(result.errors).toContain("TARGET_SNAPSHOT_MISMATCH inventoryHash");
      expect(result.errors).not.toContain("delistedEntities[0]:ENTITY_STILL_LISTED");
      return;
    }
    expect(DEFAULT_ARTIFACT_PATH).toBe("catalog/census-role-migration-v27.1.json");
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining(["delistedEntities[0]:ENTITY_STILL_LISTED", "TARGET_SNAPSHOT_MISMATCH inventoryHash"]));
  });

  it("refuses a tombstone mapping that does not point at the retired identity's own tombstone fact", () => {
    const [tombstone] = ARTIFACT.identityMappings.filter((m) => m.reasons.includes("RECORD_TOMBSTONE"));
    const otherTombstone = ARTIFACT.identityMappings.find((m) => m.reasons.includes("RECORD_TOMBSTONE") && m !== tombstone);
    const swapped = rehash({
      ...ARTIFACT,
      identityMappings: ARTIFACT.identityMappings.map((m) => (m === tombstone ? { ...m, target: otherTombstone.target } : m)),
    });
    expect(validate(swapped)).toEqual(expect.arrayContaining([expect.stringMatching(/RECORD_TOMBSTONE_IDENTITY_MISMATCH$/)]));

    const loosened = rehash({
      ...ARTIFACT,
      identityMappings: ARTIFACT.identityMappings.map((m) => (m === tombstone ? { ...m, reasons: ["RECORD_TOMBSTONE", "ROLE_METADATA_CONTENT_UPDATED"] } : m)),
    });
    expect(validate(loosened)).toEqual(expect.arrayContaining([expect.stringMatching(/RECORD_TOMBSTONE_MUST_BE_THE_ONLY_REASON$/)]));

    const relabeled = rehash({
      ...ARTIFACT,
      identityMappings: ARTIFACT.identityMappings.map((m) => (m === tombstone ? { ...m, reasons: ["FAIL_CLOSED_REPLACEMENT"] } : m)),
    });
    expect(validate(relabeled)).toEqual(expect.arrayContaining([expect.stringMatching(/TOMBSTONE_SUPERSEDING_RECORD_PARITY_MISMATCH/)]));
  });

  it("refuses a superseding record without a tombstoned predecessor in the same table", () => {
    const superseding = ARTIFACT.additions.find((a) => a.reason === "NEW_SUPERSEDING_RECORD");
    const orphan = rehash({
      ...ARTIFACT,
      additions: ARTIFACT.additions.map((a) => (a === superseding ? a : a)).concat([{
        target: { ...superseding.target, coverageUnitId: "cu:" + "f".repeat(64), entityPath: "$/@id=bonus:fixture-99999-1-1" },
        reason: "NEW_SUPERSEDING_RECORD",
      }]),
    });
    const errors = validate(orphan);
    expect(errors).toEqual(expect.arrayContaining([expect.stringMatching(/TOMBSTONE_SUPERSEDING_RECORD_PARITY_MISMATCH/)]));
    const demoted = rehash({
      ...ARTIFACT,
      additions: ARTIFACT.additions.map((a) => (a === superseding ? { ...a, reason: "NEW_REPLICA_UNIT" } : a)),
    });
    expect(validate(demoted)).toEqual(expect.arrayContaining([expect.stringMatching(/PARITY_MISMATCH|ROLE_COHORT_MISMATCH/)]));
  });

  it("refuses evidenced fact refreshes without an evidence reference or with identity/role drift", () => {
    const refresh = ARTIFACT.identityMappings.find((m) => m.reasons.includes("EVIDENCED_FACT_REFRESH"));
    const unreferenced = rehash({
      ...ARTIFACT,
      identityMappings: ARTIFACT.identityMappings.map((m) => (m === refresh ? { ...m, rationale: "value refreshed" } : m)),
    });
    expect(validate(unreferenced)).toEqual(expect.arrayContaining([expect.stringMatching(/EVIDENCE_REFERENCE_REQUIRED$/)]));
    const mixed = rehash({
      ...ARTIFACT,
      identityMappings: ARTIFACT.identityMappings.map((m) => (m === refresh ? { ...m, reasons: ["EVIDENCED_FACT_REFRESH", "SEMANTIC_OWNER_CORRECTION"] } : m)),
    });
    expect(validate(mixed)).toEqual(expect.arrayContaining([expect.stringMatching(/REQUIRES_SAME_IDENTITY_FACT_VALUE_CHANGE$/)]));
  });

  it("refuses delisted entities that do not name a tombstoned record id or claim schema 4", { timeout: 120_000 }, () => {
    const [entry] = ARTIFACT.delistedEntities;
    const foreign = rehash({
      ...ARTIFACT,
      delistedEntities: ARTIFACT.delistedEntities.map((e) => (e === entry
        ? { ...e, entityPath: e.entityPath.replace(e.retiredRecordId, "bonus:other-1-1-1"), retiredRecordId: "bonus:other-1-1-1" }
        : e)),
    });
    expect(validate(foreign)).toEqual(expect.arrayContaining(["delistedEntities[0]:NOT_A_TOMBSTONED_RECORD_ID"]));
    const mislabeled = rehash({ ...ARTIFACT, schemaVersion: 4 });
    expect(validate(mislabeled)).toEqual(["artifact:EXACT_KEYS_REQUIRED"]);
    const { delistedEntities: _dropped, ...withoutDelisting } = ARTIFACT;
    expect(validate(rehash({ ...withoutDelisting, schemaVersion: 4 }))).toEqual(expect.arrayContaining(["SUPERSESSION_SCHEMA_5_REQUIRED", "SUPERSESSION_EXACT_HISTORICAL_DELISTINGS_MISMATCH"]));
    expect(() => buildCatalogCensusRoleMigrationArtifact({
      sourceSummary: currentSummary(),
      targetSummary: currentSummary(),
      sourceCommit: "d7c0829e57cc6f97b36f4e7a9fe6634412ad0c69",
      targetBaseCommit: "d7c0829e57cc6f97b36f4e7a9fe6634412ad0c69",
      baselineCanonicalHash: V27.artifactCanonicalHash,
      migrationId: "fixture",
      delistedEntities: [ARTIFACT.delistedEntities[0]],
    })).toThrow(/require a chained migration/);
  });

  it("lets floors approve a fact-unit removal only through a validated RECORD_TOMBSTONE identity mapping", { timeout: 120_000 }, () => {
    const authorization = buildCatalogFloorMigrationAuthorization({
      artifact: ARTIFACT,
      predecessorArtifact: V27,
      predecessorRawBytes: V27_RAW,
      resolveChainedArtifact,
    });
    expect(authorization).toMatchObject({ ok: true, approvedFactRemovalCount: 2, approvedCoverageRemovalCount: 32, approvedEntityRemovalCount: 35 });

    const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-inventory-floors.json"), "utf8"));
    const summary = currentSummary();
    const blocked = evaluateSurfaceInventoryFloors(summary, baseline);
    const approved = evaluateSurfaceInventoryFloors(summary, baseline, { migrationAuthorization: authorization });
    const removals = (result) => result.blockingErrors.filter((error) => /^(FACT_UNIT|COVERAGE_UNIT|ENTITY)_REMOVED /.test(error));
    // Whatever removals the current tree carries relative to its floor, the
    // migration must clear exactly the superseded-record ones and nothing else.
    const cleared = removals(blocked).filter((error) => !removals(approved).includes(error));
    expect(cleared.every((error) => error.includes("PUBLIC_WELCOME_BONUSES"))).toBe(true);
    expect(approved.blockingErrors.filter((error) => !error.includes("CATALOG_SOURCE_COVERAGE_BASELINE"))).toEqual([]);
    if (removals(blocked).length > 0) {
      expect(removals(blocked).filter((error) => error.startsWith("FACT_UNIT_REMOVED "))).toHaveLength(2);
      expect(removals(approved).filter((error) => error.startsWith("FACT_UNIT_REMOVED "))).toHaveLength(0);
    }

    const [tombstone] = ARTIFACT.identityMappings.filter((m) => m.reasons.includes("RECORD_TOMBSTONE"));
    const relabeled = rehash({
      ...ARTIFACT,
      identityMappings: ARTIFACT.identityMappings.map((m) => (m === tombstone ? { ...m, reasons: ["LIFECYCLE_TOMBSTONE"] } : m)),
    });
    const weakened = buildCatalogFloorMigrationAuthorization({ artifact: relabeled, predecessorArtifact: V27, predecessorRawBytes: V27_RAW, resolveChainedArtifact });
    expect(weakened.ok).toBe(false);
    expect(weakened.approvedFactRemovalCount).toBe(0);
  });
});

describe("exact supersession authorization boundaries", () => {
  it.each([
    ["forged suffix path", a => { a.delistedEntities[0].entityPath = "$/forged/unrelated/@id=" + a.delistedEntities[0].retiredRecordId; }, "SUPERSESSION_EXACT_HISTORICAL_DELISTINGS_MISMATCH"],
    ["foreign surface", a => { a.delistedEntities[0].surfaceId = "PUBLIC_WELCOME_BONUSES"; }, "SUPERSESSION_EXACT_HISTORICAL_DELISTINGS_MISMATCH"],
    ["missing delisting", a => { a.delistedEntities.pop(); }, "SUPERSESSION_EXACT_HISTORICAL_DELISTINGS_MISMATCH"],
    ["fake evidence", a => { a.identityMappings.find(m => m.reasons.includes("EVIDENCED_FACT_REFRESH")).rationale = "evidence:nonexistent-package#" + "0".repeat(64); }, "SUPERSESSION_EXACT_IDENTITY_OR_EVIDENCE_MISMATCH"],
    ["borrowed evidence", a => {
      const mappings = a.identityMappings.filter(m => m.reasons.includes("EVIDENCED_FACT_REFRESH"));
      const other = mappings.find(m => m.source.surfaceId === "CANCELLATION_LINKS");
      mappings.find(m => m.source.surfaceId === "REWARDS_CATALOG").rationale = other.rationale;
    }, "SUPERSESSION_EXACT_IDENTITY_OR_EVIDENCE_MISMATCH"],
    ["unrelated equal-count replacement", a => { a.additions.find(x => x.reason === "NEW_SUPERSEDING_RECORD").target.entityPath = "$/@id=bonus:unrelated-1-1-1"; }, "SUPERSESSION_EXACT_ADDITIONS_MISMATCH"],
    ["unrelated delivery addition", a => { a.additions.find(x => x.reason === "NEW_DERIVED_DELIVERY_UNIT").target.entityPath = "$/@id=bonus:unrelated-1-1-1"; }, "SUPERSESSION_EXACT_ADDITIONS_MISMATCH"],
    ["wrong tombstone signal", a => { a.identityMappings.find(m => m.reasons.includes("RECORD_TOMBSTONE")).target.signal = "table:foreign#TOMBSTONES"; }, "SUPERSESSION_EXACT_IDENTITY_OR_EVIDENCE_MISMATCH"],
    ["wrong collapse origin", a => { a.collapseMappings[0].source.origin = "unrelated.json"; }, "SUPERSESSION_EXACT_COLLAPSE_MISMATCH"],
  ])("refuses %s even after recomputing artifact hashes", (_name, mutate, error) => {
    const a = structuredClone(ARTIFACT);
    mutate(a);
    a.identityMappingCanonicalHash = catalogCensusRoleMigrationValueHash(a.identityMappings);
    a.collapseMappingCanonicalHash = catalogCensusRoleMigrationValueHash(a.collapseMappings);
    a.additionCanonicalHash = catalogCensusRoleMigrationValueHash(a.additions);
    const forged = rehash(a);
    expect(validate(forged)).toContain(error);
    const authorization = buildCatalogFloorMigrationAuthorization({
      artifact: forged, predecessorArtifact: V27, predecessorRawBytes: V27_RAW, resolveChainedArtifact,
    });
    expect(authorization.ok).toBe(false);
    expect(authorization.approvedFactRemovalCount).toBe(0);
  });
});
