import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildCatalogFloorMigrationAuthorization,
  buildSurfaceInventoryFloorBaseline,
  catalogFloorAcceptanceHash,
  evaluateSurfaceInventoryFloors,
  runSurfaceInventoryFloorCheck,
} from "./catalog-surface-floors.mjs";
import {
  buildSurfaceInventoryMetrics,
  SURFACE_INVENTORY_METRIC_VERSION,
} from "./catalog-surface-inventory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-surface-floors-"));
  temporaryRoots.push(root);
  return root;
}

function writeJson(root, relative, value) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, JSON.stringify(value, null, 2) + "\n");
}

function surfaceSummary(
  root,
  definitions,
  contractVersion = "fixture.1",
  coverageRole = "CANONICAL_FACT",
) {
  const signalOf = (definition) => definition.signal || "payload:" + definition.key;
  const surfaces = [...new Set(definitions.map((definition) => definition.id))].map((id) => ({
    id,
    signals: definitions.filter((definition) => definition.id === id).map(signalOf),
  }));
  const components = definitions.map((definition) => ({
    path: definition.path,
    owners: [definition.id],
    rootSignals: [signalOf(definition)],
  }));
  const signals = definitions.map((definition) => ({
    signal: signalOf(definition),
    owner: definition.id,
    coverageRole: definition.coverageRole || coverageRole,
    origins: [{ origin: definition.path, path: definition.path, sha256: "fixture" }],
  }));
  const graph = { errors: [], components, signals, imports: [] };
  const inventory = buildSurfaceInventoryMetrics({ root, contract: { surfaces }, graph });
  expect(inventory.errors).toEqual([]);
  const metrics = new Map(inventory.surfaces.map((metric) => [metric.id, metric]));
  return {
    contractVersion,
    inventoryMetricVersion: inventory.metricVersion,
    inventoryHash: inventory.inventoryHash,
    coverageUnitCount: inventory.coverageUnitCount,
    coverageUnitHash: inventory.coverageUnitHash,
    factUnitCount: inventory.factUnitCount,
    factUnitHash: inventory.factUnitHash,
    roleCounts: inventory.roleCounts,
    roleBindingHash: inventory.roleBindingHash,
    identityCollisionCount: inventory.identityCollisionCount,
    identityCollisionHash: inventory.identityCollisionHash,
    reachabilityHash: inventory.reachabilityHash,
    surfaces: surfaces.map((surface) => {
      const metric = metrics.get(surface.id);
      return {
        id: surface.id,
        inventoryCount: metric.inventoryCount,
        inventoryMetric: { metricVersion: inventory.metricVersion, ...metric },
      };
    }),
    inventoryComponents: inventory.components,
  };
}

function merchantRows(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `merchant-${index + 1}`,
    category: index % 2 === 0 ? "Dining" : "Travel",
    aliases: [`merchant ${index + 1}`],
  }));
}

describe("catalog surface inventory floors", () => {
  it("retains the historical floor snapshot as non-operational audit input", () => {
    const baseline = JSON.parse(
      fs.readFileSync(path.join(ROOT, "catalog/surface-inventory-floors.json"), "utf8"),
    );
    expect(baseline.surfaces).toHaveLength(41);
    expect(baseline.metricVersion).toBe(SURFACE_INVENTORY_METRIC_VERSION);
    expect(baseline.reachability.paths).toEqual(
      [...baseline.reachability.paths].sort((left, right) => left.localeCompare(right)),
    );
    expect(baseline.reachability.paths).toEqual(expect.arrayContaining([
      "catalog/evidence/app-store-connect-storefront-proof.json",
      "catalog/evidence/published-pages-delivery-proof.json",
      "catalog/non-ast-maintained-assets.json",
    ]));
    const surfaceIds = baseline.surfaces.map((surface) => surface.id);
    expect(new Set(surfaceIds).size).toBe(41);
    expect(surfaceIds).toEqual(
      [...surfaceIds].sort((left, right) => left.localeCompare(right)),
    );
  });

  it("keeps the committed reachability floor bound to the real census", () => {
    const checked = runSurfaceInventoryFloorCheck({ root: ROOT });
    expect(checked.ok, checked.errors.join("\n")).toBe(true);
    expect(checked.summary.inventoryComponents.map(component => component.path).sort((left, right) => left.localeCompare(right)))
      .toEqual(checked.baseline.reachability.paths);
    expect(checked.summary.reachabilityHash).toBe(checked.baseline.reachability.acceptedPathHash);
  }, 120_000);

  it("keeps replicas of asset or derived state out of fact counts and rejects chained replicas", () => {
    const root = temporaryRoot();
    const sourcePath = "src/modules/replicaCatalog.js";
    const canonicalSignal = "collection:src/modules/replicaCatalog.js#REPLICA_CATALOG";
    const replicaSignal = "table:src/modules/replicaCatalog.js#REPLICA_CATALOG";
    const absolute = path.join(root, sourcePath);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, "export const REPLICA_CATALOG = [{ id: \"one\" }];\n");

    const buildInventory = (canonicalRole) => {
      const graph = {
        errors: [],
        components: [{
          path: sourcePath,
          owners: ["TEST_SURFACE"],
          rootSignals: [canonicalSignal, replicaSignal],
        }],
        signals: [
          {
            signal: canonicalSignal,
            owner: "TEST_SURFACE",
            coverageRole: canonicalRole,
            ...(canonicalRole === "REPLICA" ? { canonicalSignal: replicaSignal } : {}),
            origins: [{ origin: sourcePath, path: sourcePath, sha256: "fixture" }],
          },
          {
            signal: replicaSignal,
            owner: "TEST_SURFACE",
            coverageRole: "REPLICA",
            canonicalSignal,
            origins: [{ origin: sourcePath, path: sourcePath, sha256: "fixture" }],
          },
        ],
        imports: [],
      };
      return buildSurfaceInventoryMetrics({
        root,
        contract: { surfaces: [{ id: "TEST_SURFACE", signals: [canonicalSignal, replicaSignal] }] },
        graph,
      });
    };

    for (const canonicalRole of ["ASSET", "DERIVED"]) {
      const inventory = buildInventory(canonicalRole);
      expect(inventory.errors).toEqual([]);
      expect(inventory.factUnitCount).toBe(0);
      expect(inventory.replicaUnitCount).toBeGreaterThan(0);
    }
    expect(buildInventory("REPLICA").errors).toContain(
      `REPLICA_CANONICAL_ROLE_INVALID TEST_SURFACE ${replicaSignal} ${canonicalSignal}`,
    );
  });

  it("content-addresses stable policy-registry sections without field-level denominator inflation", () => {
    const root = temporaryRoot();
    const sourcePath = "catalog/stale-table-registry.json";
    const signal = `input:${sourcePath}`;
    const buildInventory = (entries) => {
      writeJson(root, sourcePath, { schemaVersion: 5, entries });
      return buildSurfaceInventoryMetrics({
        root,
        contract: { surfaces: [{ id: "CATALOG_SOURCE_COVERAGE_BASELINE", signals: [signal] }] },
        graph: {
          errors: [],
          components: [{
            path: sourcePath,
            owners: ["CATALOG_SOURCE_COVERAGE_BASELINE"],
            rootSignals: [signal],
          }],
          signals: [{
            signal,
            owner: "CATALOG_SOURCE_COVERAGE_BASELINE",
            coverageRole: "DERIVED",
            origins: [{ origin: sourcePath, path: sourcePath, sha256: "fixture" }],
          }],
          imports: [],
        },
      });
    };

    const first = buildInventory([
      { path: "src/one.js", binding: "ONE", disposition: "owned", surface: "TEST" },
    ]);
    const changed = buildInventory([
      { path: "src/one.js", binding: "ONE", disposition: "owned", surface: "TEST" },
      { path: "src/two.js", binding: "TWO", disposition: "owned", surface: "TEST" },
    ]);

    expect(first.errors).toEqual([]);
    expect(changed.errors).toEqual([]);
    expect(first.coverageUnitCount).toBe(2);
    expect(changed.coverageUnitCount).toBe(2);
    expect(first.factUnitCount).toBe(0);
    expect(changed.factUnitCount).toBe(0);
    expect(first.coverageUnitHash).toBe(changed.coverageUnitHash);
    expect(first.inventoryHash).not.toBe(changed.inventoryHash);
  });

  it("fails a MERCHANT_DATABASE collapse from 585 entries to one", () => {
    const root = temporaryRoot();
    const definition = { id: "MERCHANT_DATABASE", key: "MERCHANT_DATABASE", path: "catalog/merchants.json" };
    writeJson(root, definition.path, { MERCHANT_DATABASE: merchantRows(585) });
    const initial = surfaceSummary(root, [definition]);
    const baseline = buildSurfaceInventoryFloorBaseline(initial);

    writeJson(root, definition.path, { MERCHANT_DATABASE: merchantRows(1) });
    const shrunken = surfaceSummary(root, [definition]);
    const result = evaluateSurfaceInventoryFloors(shrunken, baseline);

    expect(shrunken.surfaces[0].inventoryCount).toBeLessThan(initial.surfaces[0].inventoryCount);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.startsWith("SURFACE_ENTITY_SHRINK MERCHANT_DATABASE"))).toBe(true);
    expect(result.errors.some((error) => error.includes("SIGNAL_ORIGIN_ENTITY_SHRINK"))).toBe(true);
    expect(result.errors.some((error) => error.includes("ENTITY_REMOVED"))).toBe(true);
    expect(result.errors.some((error) => error.includes("COVERAGE_UNIT_REMOVED"))).toBe(true);
    expect(result.errors.some((error) => error.includes("FACT_UNIT_REMOVED"))).toBe(true);
  });

  it("fails closed when a newly discovered surface has no explicit floor", () => {
    const root = temporaryRoot();
    const merchant = { id: "MERCHANT_DATABASE", key: "MERCHANT_DATABASE", path: "catalog/merchants.json" };
    const newSurface = { id: "NEW_FINANCIAL_SURFACE", key: "NEW_FINANCIAL_SURFACE", path: "catalog/new.json" };
    writeJson(root, merchant.path, { MERCHANT_DATABASE: merchantRows(3) });
    writeJson(root, newSurface.path, { NEW_FINANCIAL_SURFACE: [{ id: "new-1" }] });
    const baseline = buildSurfaceInventoryFloorBaseline(surfaceSummary(root, [merchant]));
    const result = evaluateSurfaceInventoryFloors(surfaceSummary(root, [merchant, newSurface]), baseline);

    expect(result.ok).toBe(false);
    expect(result.errors).toContain("ACCEPTANCE_REQUIRED SURFACE_ADDED NEW_FINANCIAL_SURFACE");
  });

  it("reports legitimate growth and ratchets it without permitting a later decrease", () => {
    const root = temporaryRoot();
    const definition = { id: "MERCHANT_DATABASE", key: "MERCHANT_DATABASE", path: "catalog/merchants.json" };
    writeJson(root, definition.path, { MERCHANT_DATABASE: merchantRows(3) });
    const initial = surfaceSummary(root, [definition]);
    const baseline = buildSurfaceInventoryFloorBaseline(initial);

    writeJson(root, definition.path, { MERCHANT_DATABASE: merchantRows(4) });
    const grown = surfaceSummary(root, [definition]);
    const growth = evaluateSurfaceInventoryFloors(grown, baseline);
    expect(growth.ok).toBe(false);
    expect(growth.ratchets.some((ratchet) => ratchet.kind === "ENTITY_ADDED")).toBe(true);

    expect(() => buildSurfaceInventoryFloorBaseline(grown, baseline)).toThrow(/ACCEPTANCE_HASH_REQUIRED/);
    const ratcheted = buildSurfaceInventoryFloorBaseline(grown, baseline, {
      acceptanceHash: catalogFloorAcceptanceHash(growth.acceptanceChanges),
    });
    expect(evaluateSurfaceInventoryFloors(grown, ratcheted)).toMatchObject({ ok: true, ratchets: [] });
    expect(() => buildSurfaceInventoryFloorBaseline(initial, ratcheted)).toThrow(/SHRINK/);
  });

  it("rejects forged removal authorization and schema-v3 artifacts", () => {
    const root = temporaryRoot();
    const definition = {
      id: "MIGRATION_FIXTURE",
      key: "MIGRATION_FIXTURE",
      path: "catalog/migration-fixture.json",
    };
    const row = (id) => ({ id, label: id });
    writeJson(root, definition.path, { MIGRATION_FIXTURE: [row("one"), row("two")] });
    const initial = surfaceSummary(root, [definition], "fixture.1", "DERIVED");
    const baseline = buildSurfaceInventoryFloorBaseline(initial);

    writeJson(root, definition.path, { MIGRATION_FIXTURE: [row("two"), row("three")] });
    const changed = surfaceSummary(root, [definition], "fixture.1", "DERIVED");
    const blocked = evaluateSurfaceInventoryFloors(changed, baseline);
    const coverageRemovals = blocked.blockingErrors
      .filter((error) => error.startsWith("COVERAGE_UNIT_REMOVED "))
      .map((error) => error.slice("COVERAGE_UNIT_REMOVED ".length));
    const entityRemovals = blocked.blockingErrors
      .filter((error) => error.startsWith("ENTITY_REMOVED "))
      .map((error) => error.slice("ENTITY_REMOVED ".length));
    expect(coverageRemovals).toHaveLength(1);
    expect(entityRemovals).toHaveLength(1);

    const forged = {
      ok: true,
      errors: [],
      approvedCoverageRemovals: new Set(coverageRemovals),
      approvedEntityRemovals: new Set(entityRemovals),
    };
    const rejected = evaluateSurfaceInventoryFloors(changed, baseline, {
      migrationAuthorization: forged,
    });
    expect(rejected.blockingErrors).toEqual(["MIGRATION_AUTHORIZATION_UNVERIFIED"]);
    expect(() => buildSurfaceInventoryFloorBaseline(changed, baseline, {
      acceptanceHash: catalogFloorAcceptanceHash(rejected.acceptanceChanges),
      migrationAuthorization: forged,
    })).toThrow(/MIGRATION_AUTHORIZATION_UNVERIFIED/);

    const predecessor = JSON.parse(
      fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v19.1.json"), "utf8"),
    );
    expect(buildCatalogFloorMigrationAuthorization({ artifact: predecessor })).toMatchObject({
      ok: false,
      errors: ["MIGRATION_ARTIFACT_INVALID artifact.schemaVersion:EXPECTED_4"],
    });
  });

  it("binds governed derivative listing churn into the ratchet hash instead of blocking", () => {
    const root = temporaryRoot();
    const definition = { id: "REWARDS_CATALOG", key: "REWARDS_EVIDENCE", path: "public/data/catalog.json" };
    const receipt = (names) => ({
      REWARDS_EVIDENCE: {
        algorithmVersion: "rewards-semantic-evidence-v5",
        freshnessSlaDays: 1,
        rows: Object.fromEntries(names.map((name) => [name, { rowFactHash: `hash-${name}`, observedAt: "2026-09-12T02:08:00.000Z" }])),
      },
    });
    writeJson(root, definition.path, receipt(["Alpha Card", "Beta Card"]));
    const initial = surfaceSummary(root, [definition], "fixture.1", "DERIVED");
    const baseline = buildSurfaceInventoryFloorBaseline(initial);

    writeJson(root, definition.path, receipt(["Beta Card", "Gamma Card"]));
    const churned = surfaceSummary(root, [definition], "fixture.1", "DERIVED");
    const evaluation = evaluateSurfaceInventoryFloors(churned, baseline);
    expect(evaluation.blockingErrors).toEqual([]);
    expect(evaluation.ok).toBe(false);
    const kinds = evaluation.acceptanceChanges.map((change) => change.kind);
    expect(kinds).toContain("GOVERNED_LISTING_ENTITY_REMOVED");
    expect(kinds).toContain("ENTITY_ADDED");
    expect(() => buildSurfaceInventoryFloorBaseline(churned, baseline)).toThrow(/ACCEPTANCE_HASH_REQUIRED/);
    const ratcheted = buildSurfaceInventoryFloorBaseline(churned, baseline, {
      acceptanceHash: catalogFloorAcceptanceHash(evaluation.acceptanceChanges),
    });
    expect(evaluateSurfaceInventoryFloors(churned, ratcheted)).toMatchObject({ ok: true, ratchets: [] });

    // Structural fields of the listing are coverage units and keep the
    // migration-only removal rule; churn acceptance does not reach them.
    const { algorithmVersion: _dropped, ...withoutStructure } = receipt(["Beta Card", "Gamma Card"]).REWARDS_EVIDENCE;
    writeJson(root, definition.path, { REWARDS_EVIDENCE: withoutStructure });
    const structural = evaluateSurfaceInventoryFloors(surfaceSummary(root, [definition], "fixture.1", "DERIVED"), ratcheted);
    expect(structural.blockingErrors.some((error) => error.startsWith("COVERAGE_UNIT_REMOVED REWARDS_CATALOG:"))).toBe(true);
  });

  it("accepts a retired REWARDS_EVIDENCE baseline pin only for a card the catalog still lists", () => {
    const root = temporaryRoot();
    const catalog = { id: "REWARDS_CATALOG", key: "REWARDS_CATALOG", path: "public/data/catalog.json", coverageRole: "CANONICAL_FACT" };
    const baselineDefinition = {
      id: "CATALOG_SOURCE_COVERAGE_BASELINE", key: "baseline", path: "catalog/evidence/source-coverage-baseline.json",
      signal: "input:catalog/evidence/source-coverage-baseline.json", coverageRole: "DERIVED",
    };
    const catalogRows = { "Alpha Card": { "catch-all": 1 }, "Beta Card": { "catch-all": 2 }, "Gamma Card": { "catch-all": 1 } };
    const baselineFile = (rewardsRows, bonusRows) => ({
      sections: {
        REWARDS_EVIDENCE: { rowIds: rewardsRows },
        PUBLIC_WELCOME_BONUSES: { rowIds: bonusRows },
      },
    });
    const writeCatalog = (rows) => writeJson(root, catalog.path, { REWARDS_CATALOG: rows });
    writeCatalog(catalogRows);
    writeJson(root, baselineDefinition.path, baselineFile(["Alpha Card", "Beta Card"], ["bonus:one", "bonus:two"]));
    const definitions = [catalog, baselineDefinition];
    const floors = buildSurfaceInventoryFloorBaseline(surfaceSummary(root, definitions));

    // Alpha Card leaves the receipt pin but stays in the catalog: governed churn.
    writeJson(root, baselineDefinition.path, baselineFile(["Beta Card", "Gamma Card"], ["bonus:one", "bonus:two"]));
    const churned = evaluateSurfaceInventoryFloors(surfaceSummary(root, definitions), floors);
    expect(churned.blockingErrors).toEqual([]);
    expect(churned.acceptanceChanges.filter((change) => change.kind === "GOVERNED_LISTING_ENTITY_REMOVED")).toHaveLength(1);

    // A welcome-bonus pin in the same origin is not receipt churn.
    writeJson(root, baselineDefinition.path, baselineFile(["Alpha Card", "Beta Card"], ["bonus:one"]));
    const bonus = evaluateSurfaceInventoryFloors(surfaceSummary(root, definitions), floors);
    expect(bonus.blockingErrors.some((error) => error.startsWith("ENTITY_REMOVED CATALOG_SOURCE_COVERAGE_BASELINE:"))).toBe(true);

    // A receipt pin whose card also left the catalog is a real removal.
    const { "Alpha Card": _gone, ...remainingRows } = catalogRows;
    writeCatalog(remainingRows);
    writeJson(root, baselineDefinition.path, baselineFile(["Beta Card"], ["bonus:one", "bonus:two"]));
    const retired = evaluateSurfaceInventoryFloors(surfaceSummary(root, definitions), floors);
    expect(retired.blockingErrors.some((error) => error.startsWith("ENTITY_REMOVED CATALOG_SOURCE_COVERAGE_BASELINE:"))).toBe(true);
  });

  it("keeps every unlisted origin blocking on entity removal under the same policy", () => {
    const root = temporaryRoot();
    const definition = { id: "REWARDS_CATALOG", key: "REWARDS_EVIDENCE", path: "site/data/other.json" };
    const receipt = (names) => ({
      REWARDS_EVIDENCE: { rows: Object.fromEntries(names.map((name) => [name, { rowFactHash: `hash-${name}` }])) },
    });
    writeJson(root, definition.path, receipt(["Alpha Card", "Beta Card"]));
    const baseline = buildSurfaceInventoryFloorBaseline(surfaceSummary(root, [definition], "fixture.1", "DERIVED"));
    writeJson(root, definition.path, receipt(["Beta Card", "Gamma Card"]));
    const evaluation = evaluateSurfaceInventoryFloors(surfaceSummary(root, [definition], "fixture.1", "DERIVED"), baseline);
    expect(evaluation.blockingErrors.some((error) => error.startsWith("ENTITY_REMOVED REWARDS_CATALOG:payload:REWARDS_EVIDENCE:site/data/other.json:"))).toBe(true);
    expect(evaluation.blockingErrors.some((error) => error.startsWith("SIGNAL_ORIGIN_ENTITY_SHRINK"))).toBe(false);
    expect(evaluation.acceptanceChanges.map((change) => change.kind)).not.toContain("GOVERNED_LISTING_ENTITY_REMOVED");
  });

  it("reads a v3 baseline once and binds the policy step into the first v4 ratchet", () => {
    const root = temporaryRoot();
    const definition = { id: "MERCHANT_DATABASE", key: "MERCHANT_DATABASE", path: "catalog/merchants.json" };
    writeJson(root, definition.path, { MERCHANT_DATABASE: merchantRows(2) });
    const summary = surfaceSummary(root, [definition]);
    const previous = { ...buildSurfaceInventoryFloorBaseline(summary), policy: "semantic-entity-value-and-role-acceptance-v3" };
    const evaluation = evaluateSurfaceInventoryFloors(summary, previous);
    expect(evaluation.blockingErrors).toEqual([]);
    expect(evaluation.acceptanceChanges).toEqual([
      { kind: "POLICY_CHANGED", id: "floors", detail: "semantic-entity-value-and-role-acceptance-v3 -> semantic-entity-value-and-role-acceptance-v4" },
    ]);
    const ratcheted = buildSurfaceInventoryFloorBaseline(summary, previous, {
      acceptanceHash: catalogFloorAcceptanceHash(evaluation.acceptanceChanges),
    });
    expect(ratcheted.policy).toBe("semantic-entity-value-and-role-acceptance-v4");
    expect(evaluateSurfaceInventoryFloors(summary, ratcheted)).toMatchObject({ ok: true, ratchets: [] });
    const unknown = { ...previous, policy: "semantic-entity-value-and-role-acceptance-v2" };
    expect(evaluateSurfaceInventoryFloors(summary, unknown).blockingErrors).toEqual([
      "baseline.policy must be one of semantic-entity-value-and-role-acceptance-v3, semantic-entity-value-and-role-acceptance-v4",
    ]);
  });

  it("rejects malformed floors and reports census failures instead of going green", () => {
    const root = temporaryRoot();
    const definition = { id: "MERCHANT_DATABASE", key: "MERCHANT_DATABASE", path: "catalog/merchants.json" };
    writeJson(root, definition.path, { MERCHANT_DATABASE: merchantRows(2) });
    const summary = surfaceSummary(root, [definition]);
    const invalid = buildSurfaceInventoryFloorBaseline(summary);
    invalid.surfaces[0].minimumEntityCount = 0;
    expect(evaluateSurfaceInventoryFloors(summary, invalid).errors).toContain(
      "baseline.surfaces[0].minimumEntityCount must be a positive safe integer",
    );

    const censusFailure = runSurfaceInventoryFloorCheck({ root: temporaryRoot() });
    expect(censusFailure.ok).toBe(false);
    expect(censusFailure.errors.every((error) => error.startsWith("CENSUS_ERROR"))).toBe(true);
  });
});
