import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  buildCatalogRecordCensus,
  buildRotatingCategoriesSelector,
  deriveExternalRecordRows,
  extractCatalogRecordSelectors,
  validateCatalogRecordResults,
} from "./catalog-record-census.mjs";

import { adoptedExternalRecordCount } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTERNAL_RECORD_COUNT = adoptedExternalRecordCount({ root: ROOT, base: 2024 });
const CONTRACT = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
let cachedCensus;
let cachedExtraction;

function realCensus() {
  cachedCensus ||= buildCatalogRecordCensus({ root: ROOT });
  return cachedCensus;
}

function realExtraction() {
  cachedExtraction ||= extractCatalogRecordSelectors({ root: ROOT });
  return cachedExtraction;
}

describe("record-level catalog census", () => {
  it("classifies all 41 surfaces while deriving exactly the chain-implied external records", async () => {
    const census = await realCensus();
    expect(census.errors).toEqual([]);
    expect(census.surfaceCount).toBe(41);
    expect(census.externalRecordSurfaceCount).toBe(19);
    expect(census.externalRecordDenominator).toBe(EXTERNAL_RECORD_COUNT);
    expect(census.nonExternalMaintenanceSurfaceCount).toBe(22);
    expect(census.nonExternalPolicyConfiguredSurfaceCount).toBe(22);
    expect(census.nonExternalMaintenanceContractHash).toMatch(/^[a-f0-9]{64}$/);
    expect(census.nonExternalMaintenanceSurfaceSummaries.every((surface) =>
      surface.policyConfigured && !surface.current)).toBe(true);
    expect(census.maintenanceClassSurfaceCounts).toEqual({
      ASSET: 2,
      DERIVED_DELIVERY: 3,
      DETERMINISTIC_POLICY: 8,
      EDITORIAL_OR_BUSINESS: 7,
      EXTERNAL_RECORD: 19,
      INACTIVE_FUTURE: 0,
      REPLICA: 2,
    });
    expect(census.recordIdHash).toMatch(/^[a-f0-9]{64}$/);
    expect(census.recordValueHash).toMatch(/^[a-f0-9]{64}$/);
    expect(census.contractHash).toMatch(/^[a-f0-9]{64}$/);
    expect(census.maintenanceReclassification).toMatchObject({
      reclassifiedUnitCount: 1654,
      sourceExternalRecordCount: 3678,
      targetExternalRecordCount: EXTERNAL_RECORD_COUNT,
      errors: [],
    });
  });

  it("derives the denominator from pinned per-surface contracts instead of an aggregate literal", async () => {
    const { registry } = await realExtraction();
    const expected = registry.surfaces
      .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
      .reduce((sum, surface) => sum + registry.recordSelectors[surface.recordSelectorId].expectedCount, 0);
    expect(registry).not.toHaveProperty("aggregateExpectedCount");
    expect(expected).toBe(EXTERNAL_RECORD_COUNT);
    expect((await realCensus()).externalRecordDenominator).toBe(expected);
    expect((await realCensus()).surfaceSummaries.reduce((sum, surface) => sum + surface.recordCount, 0))
      .toBe(expected);
  });

  it("does not let collection, table, or delivery replicas inflate external currentness", async () => {
    const { registry, selectorResults } = await realExtraction();
    const baselineRows = deriveExternalRecordRows(registry, selectorResults);
    const replicaSelectorId = "synthetic-replica-table-v1";
    const replicaRecordId = "replica:synthetic-row";
    const registryWithReplicaSelector = structuredClone(registry);
    registryWithReplicaSelector.recordSelectors[replicaSelectorId] = {
      selectorVersion: 1,
      roots: [{ file: "catalog/sections/issuer-card-picker.json", binding: "/cards" }],
      idStrategy: "replica:<id>",
      expectedCount: 1,
      expectedIdHash: sha256Canonical([replicaRecordId]),
      exclusions: [],
      tombstones: [],
    };
    registryWithReplicaSelector.surfaces.find((surface) => surface.surfaceId === "ISSUER_CARD_PICKER")
      .recordSelectorId = replicaSelectorId;
    const resultsWithReplica = {
      ...selectorResults,
      [replicaSelectorId]: {
        records: [{ recordId: replicaRecordId, value: { id: "synthetic-row" }, lifecycle: {}, tombstone: false }],
        exclusions: {},
        tombstones: {},
      },
    };
    const rows = deriveExternalRecordRows(registryWithReplicaSelector, resultsWithReplica);
    const validation = validateCatalogRecordResults({
      root: ROOT,
      registry: registryWithReplicaSelector,
      contract: CONTRACT,
      selectorResults: resultsWithReplica,
    });
    expect(rows).toHaveLength(baselineRows.length);
    expect(rows.some((row) => row.recordId === replicaRecordId)).toBe(false);
    expect(validation.errors).toContain(
      "ISSUER_CARD_PICKER:NON_EXTERNAL_SURFACE_CANNOT_SELECT_EXTERNAL_RECORDS",
    );
  });

  it("fails closed if a genuine external record disappears", async () => {
    const { registry, selectorResults } = await realExtraction();
    const selectorId = "public-offers-v1";
    const removed = selectorResults[selectorId].records[0];
    const missingOne = {
      ...selectorResults,
      [selectorId]: {
        ...selectorResults[selectorId],
        records: selectorResults[selectorId].records.slice(1),
      },
    };
    const validation = validateCatalogRecordResults({
      root: ROOT,
      registry,
      contract: CONTRACT,
      selectorResults: missingOne,
    });
    expect(validation.rows).toHaveLength(EXTERNAL_RECORD_COUNT - 1);
    expect(validation.rows.some((row) => row.recordId === removed.recordId)).toBe(false);
    expect(validation.errors).toContain("public-offers-v1:RECORD_COUNT_DRIFT:104/105");
    expect(validation.errors).toContain("public-offers-v1:RECORD_ID_HASH_DRIFT");
  });

  it("pins every deliberate exclusion and retained lifecycle tombstone", async () => {
    const { registry, selectorResults } = await realExtraction();
    expect(selectorResults["bank-products-v1"].records).toHaveLength(330);
    expect(selectorResults["bank-products-v1"].exclusions["bank-setup-other-placeholders"])
      .toHaveLength(3);
    expect(selectorResults["rewards-catalog-v1"].records).toHaveLength(324);
    expect(selectorResults["rewards-catalog-v1"].exclusions["abstract-rewards-family-template"])
      .toHaveLength(1);
    expect(selectorResults["rotating-categories-v1"].records).toHaveLength(17);
    expect(selectorResults["rotating-categories-v1"].exclusions["unannounced-2026-q4-rotating-slots"])
      .toEqual(["rotating:discover-it-cash-back:2026-Q4", "rotating:discover-it-student-cash-back:2026-Q4", "rotating:discover-nhl-credit-card:2026-Q4"]);
    expect(selectorResults["rotating-categories-v1"].exclusions["unannounced-2027-q1-rotating-slots"])
      .toEqual(["rotating:chase-freedom-flex:2027-Q1", "rotating:chase-freedom:2027-Q1", "rotating:discover-it-cash-back:2027-Q1", "rotating:discover-it-student-cash-back:2027-Q1", "rotating:discover-nhl-credit-card:2027-Q1"]);
    expect(selectorResults["subscription-provider-catalog-v1"].records).toHaveLength(0);
    // The source-backed successor retains 134 active rows and eleven immutable retired IDs.
    expect(selectorResults["public-welcome-bonuses-v1"].records).toHaveLength(145);
    expect(selectorResults["public-welcome-bonuses-v1"].tombstones["retired-public-welcome-bonuses"])
      .toHaveLength(11);
    expect(selectorResults["plaid-cost-access-v1"].tombstones["retired-plaid-incidents"])
      .toEqual(["plaid-incident:KI756737"]);
    expect(selectorResults["plaid-cost-access-v1"].records.find(
      (record) => record.recordId === "plaid-incident:KI756737",
    )).toMatchObject({
      tombstone: true,
      value: { institutionId: "ins_33", knownIssueId: "KI756737", status: "retired" },
    });
    for (const selector of Object.values(registry.recordSelectors)) {
      expect(selector.expectedIdHash).toMatch(/^[a-f0-9]{64}$/);
      for (const cohort of [...selector.exclusions, ...selector.tombstones]) {
        expect(cohort.expectedIdHash).toMatch(/^[a-f0-9]{64}$/);
      }
    }
  });

  it("uses collision-safe identities without collapsing punctuation-distinct records", async () => {
    const { selectorResults } = await realExtraction();
    const cancellationRows = selectorResults["cancellation-links-v1"].records;
    const appleTvRows = cancellationRows.filter((row) => ["apple tv", "apple tv+"].includes(row.value.alias));
    expect(appleTvRows).toHaveLength(2);
    expect(new Set(appleTvRows.map((row) => row.recordId))).toHaveProperty("size", 2);
    const rewardsRows = selectorResults["rewards-catalog-v1"].records;
    const oneKeyRows = rewardsRows.filter((row) => ["One Key Card", "One Key+ Card"].includes(row.value.cardKey));
    expect(oneKeyRows).toHaveLength(2);
    expect(new Set(oneKeyRows.map((row) => row.recordId))).toHaveProperty("size", 2);
  });

  it("enforces surface-specific one-authority minimums with conditional extra sourcing", async () => {
    const { registry } = await realExtraction();
    const externalSurfaces = registry.surfaces.filter((surface) =>
      surface.maintenanceClass === "EXTERNAL_RECORD");
    expect(externalSurfaces).toHaveLength(19);
    expect(new Set(externalSurfaces.map((surface) => surface.sourcePolicy.authority)).size)
      .toBeGreaterThan(10);
    for (const surface of externalSurfaces) {
      expect(surface.sourcePolicy.minimumAuthoritativeSources).toBe(1);
      expect(surface.sourcePolicy.additionalSourceRule)
        .toBe("only-when-one-source-does-not-cover-all-required-fields");
      expect(surface.sourcePolicy.requiredFieldPolicy).toBe("surface-contract-lifecycle-schema");
    }
  });

  it("fails registry closure if a new upkeep-bearing surface is not classified", async () => {
    const { registry, selectorResults } = await realExtraction();
    const expandedContract = structuredClone(CONTRACT);
    expandedContract.surfaces.push({ id: "UNCLASSIFIED_UPKEEP_SURFACE" });
    const validation = validateCatalogRecordResults({
      root: ROOT,
      registry,
      contract: expandedContract,
      selectorResults,
    });
    expect(validation.errors).toContain("SURFACE_CONTRACT_MAINTENANCE_REGISTRY_DRIFT");
  });
});


describe("rotating quarter cohort extraction", () => {
  const calendar = terms => ({ "Chase Freedom": { rotatingCalendar: terms } });
  const pending = { status: "tba", categories: [] };
  it("omits an empty Q4 cohort once all its records are announced", () => {
    const selected = buildRotatingCategoriesSelector(calendar({ "2026-Q4": { categories: ["dining"] } }));
    expect(selected.records).toHaveLength(1);
    expect(selected.exclusions).toEqual({});
  });
  it.each(["2026-Q5", "2026-q4", "next-quarter", "2026-Q4-extra"])("rejects malformed quarter %s before assigning a cohort", quarter => {
    expect(() => buildRotatingCategoriesSelector(calendar({ [quarter]: pending }))).toThrow("ROTATING_QUARTER_ID_INVALID");
  });
  it("does not authorize a syntactically valid future cohort absent from the registry", async () => {
    const real = await realExtraction();
    const changed = structuredClone(real.selectorResults);
    const future = buildRotatingCategoriesSelector(calendar({ "2099-Q1": pending }));
    changed["rotating-categories-v1"].exclusions = {
      ...changed["rotating-categories-v1"].exclusions, ...future.exclusions,
    };
    const result = validateCatalogRecordResults({ root: ROOT, contract: CONTRACT,
      registry: real.registry, selectorResults: changed });
    expect(result.errors.some(error => error.includes("2099-q1"))).toBe(true);
  });
});
