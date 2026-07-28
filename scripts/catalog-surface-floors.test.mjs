import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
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

function surfaceSummary(root, definitions, contractVersion = "fixture.1") {
  const surfaces = definitions.map((definition) => ({
    id: definition.id,
    signals: ["payload:" + definition.key],
  }));
  const components = definitions.map((definition) => ({
    path: definition.path,
    owners: [definition.id],
    rootSignals: ["payload:" + definition.key],
  }));
  const signals = definitions.map((definition) => ({
    signal: "payload:" + definition.key,
    owner: definition.id,
    coverageRole: "CANONICAL_FACT",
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
  it("covers every real surface and component with no exemption or pending ratchet", () => {
    const result = runSurfaceInventoryFloorCheck({ root: ROOT });
    expect(result.errors).toEqual([]);
    expect(result.ratchets).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.baseline.surfaces).toHaveLength(41);
    expect(result.summary.inventoryMetricVersion).toBe(SURFACE_INVENTORY_METRIC_VERSION);
    expect(result.summary.inventoryComponents.length).toBeGreaterThan(0);
    expect(result.baseline.reachability.paths).toEqual(
      result.summary.inventoryComponents
        .map((component) => component.path)
        .sort((left, right) => left.localeCompare(right)),
    );
    expect(result.baseline.reachability.paths).toEqual(expect.arrayContaining([
      "catalog/evidence/app-store-connect-storefront-proof.json",
      "catalog/evidence/published-pages-delivery-proof.json",
      "catalog/non-ast-maintained-assets.json",
    ]));
    expect(result.baseline.surfaces.map((surface) => surface.id)).toEqual(
      result.summary.surfaces.map((surface) => surface.id),
    );
  }, 90_000);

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
