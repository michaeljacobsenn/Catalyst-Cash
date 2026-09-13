import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildCatalogComponentGraph,
  buildCatalogSurfaceCensus,
  discoverCatalogSignals,
  summarizeCatalogSurfaceCensus,
  validateSurfaceContract,
} from "./catalog-surface-census.mjs";
import { SURFACE_INVENTORY_METRIC_VERSION } from "./catalog-surface-inventory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACT_TEMPLATE = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"),
);
const temporaryRoots = [];
let cachedRealCensus;

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function write(root, relative, content) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
}

function writeRegistry(root, entries = []) {
  write(root, "catalog/stale-table-registry.json", JSON.stringify({ schemaVersion: 5, entries }, null, 2) + "\n");
}

function staleTableEntry(overrides = {}) {
  const entry = {
    path: "src/modules/semanticFixture.js",
    binding: "PRICE_BADGE_TIERS",
    kind: "table",
    scope: "auto",
    disposition: "exempt",
    exemptionClass: "presentation-only",
    reason: "Static visual tiers do not encode financial product truth.",
    reviewedAt: "2026-07-25",
    owner: "product-operations",
    reviewedBy: "product-operations-reviewer",
    approvedBy: "product-operations-approver",
    approvedAt: "2026-07-25",
    expiresAt: "2027-01-21",
    ...overrides,
  };
  if (entry.disposition === "owned") {
    for (const key of [
      "exemptionClass", "owner", "reviewedBy", "approvedBy", "approvedAt", "expiresAt",
    ]) delete entry[key];
    entry.coverageRole ||= "DERIVED";
  }
  return entry;
}

function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-surface-census-"));
  temporaryRoots.push(root);
  const catalog = JSON.stringify({ schemaVersion: 3, REWARDS_CATALOG: {} });
  const merchants = JSON.stringify({ version: "1", MERCHANT_DATABASE: [] });
  write(root, "public/data/catalog.json", catalog);
  write(root, "site/data/catalog.json", catalog);
  write(root, "public/data/merchants.json", merchants);
  write(root, "site/data/merchants.json", merchants);
  write(root, "catalog/sections/brand-asset-registry.json", "{}");
  write(root, "catalog/evidence/source-coverage-baseline.json", "{}");
  write(root, "catalog/evidence/published-factual-claims.json", JSON.stringify({
    signalIds: [
      "input:catalog/evidence/published-factual-claims.json#competitorClaims",
      "input:catalog/evidence/published-factual-claims.json#productClaims",
    ],
    coverageUnits: {
      COMPETITOR_REFERENCE_CLAIMS: {
        coverageUnitCount: 1,
        coverageUnitHash: "42310b25f4d658f6c9769197d89cd28c78eccb2b3ee8deea2b3e82538b1bfbd4",
        coverageUnitIds: ["claim:competitor:12fb355c51f329a9e6efa61a608fa1da"],
      },
      PUBLISHED_PRODUCT_AND_POLICY_CLAIMS: {
        coverageUnitCount: 1,
        coverageUnitHash: "6ae4a86586792bba40ea2e83f5ac4174d778843fa1b3929ac9bcf79eca70a407",
        coverageUnitIds: ["claim:product:f5bf48aa40cad7891eb709fcf1fde128"],
      },
    },
    claimShards: [],
    appStoreClaims: [],
  }, null, 2) + "\n");
  write(root, "catalog/non-ast-maintained-assets.json", JSON.stringify({
    schemaVersion: 1,
    registryVersion: "2026-07-25.1",
    scanRoots: ["fixture.bin"],
    groups: [{
      id: "fixture-assets",
      signal: "asset-group:fixture-assets",
      surfaceId: "TEST_SURFACE",
      include: ["fixture.bin"],
    }],
    coveredElsewhere: [],
  }, null, 2) + "\n");
  write(root, "fixture.bin", "fixture\n");
  writeRegistry(root);
  write(root, "scripts/card-art/sources.json", "{}");
  write(root, "scripts/loyalty-logos/sources.json", "{}");
  write(root, "src/modules/issuerBoosts.ts", "export const issuerBoostFixture = true;\n");
  write(root, "src/modules/negotiation.js", "export const negotiationFixture = true;\n");
  write(root, "src/modules/ota.js", "const CATALOG_ENDPOINT_PAYLOAD_KEYS = makeKeys([\"REWARDS_CATALOG\", \"MERCHANT_DATABASE\", \"BRAND_ASSET_REGISTRY\"]);\n");
  write(root, "shared/otaDataSections.js", "export const OTA_DATA_SECTION_KEYS = makeKeys({ brandAssetRegistry: \"BRAND_ASSET_REGISTRY\" });\n");
  write(root, "worker/wrangler.toml", "\n");
  return root;
}

function validSurface(signals) {
  return {
    id: "TEST_SURFACE",
    name: "Test surface",
    classification: "derived",
    risk: "low",
    owner: "test-owner",
    maintenanceAdapter: "test-adapter",
    evidenceClass: "test-evidence",
    inventory: { kind: "derived", enumerator: "Enumerate all fixture members." },
    sources: { minimumPrimarySources: 0, officialOnly: false, singleSourcePolicy: "not-applicable" },
    freshness: { tightDays: 1, slowDays: 7 },
    expansion: { cadenceDays: 7, frontier: "Fixture frontier." },
    execution: {
      upkeepExecutor: "deterministic-census",
      expansionExecutor: "deterministic-census",
      aiResearchPolicy: "forbidden",
      closurePolicy: "proof-or-debt-required",
      activationPolicy: "active",
    },
    delivery: ["app-bundle"],
    lifecycleFields: ["reviewedAt", "status"],
    lifecycleSchema: [
      {
        path: "reviewedAt",
        provenance: "evidence-metadata",
        validationMode: "artifact-observed-at",
        type: "iso-temporal",
      },
      {
        path: "status",
        provenance: "deterministic-derived",
        validationMode: "declared-relation",
        type: "string",
      },
    ],
    signals,
    signalRoles: Object.fromEntries(signals.map((signal) => [
      signal,
      { role: signal.startsWith("asset-group:") ? "ASSET" : "DERIVED" },
    ])),
  };
}

function contractFor(signals) {
  return {
    candidateRule: CONTRACT_TEMPLATE.candidateRule,
    contractVersion: "test.4",
    discoveryRules: CONTRACT_TEMPLATE.discoveryRules,
    policy: CONTRACT_TEMPLATE.policy,
    schemaVersion: 4,
    surfaces: [validSurface(signals)],
  };
}

function ownAll(discovery) {
  return contractFor([...discovery.signals.keys()]);
}

function realCensus() {
  cachedRealCensus ||= buildCatalogSurfaceCensus({ root: ROOT });
  return cachedRealCensus;
}

describe("catalog surface census", () => {
  it("owns every signal and transitive component in the real repository", () => {
    const result = realCensus();
    expect(result.errors).toEqual([]);
    expect(result.contract.schemaVersion).toBe(4);
    expect(result.contract.surfaces).toHaveLength(41);
    const summary = summarizeCatalogSurfaceCensus(result.contract, result.discovery, result.graph);
    expect(summary.inventoryMetricVersion).toBe(SURFACE_INVENTORY_METRIC_VERSION);
    expect(summary.discoveredSignalCount).toBe(result.discovery.signals.size);
    expect(summary.semanticTableCount).toBe(
      summary.ownedSemanticTableCount + summary.exemptSemanticTableCount,
    );
    expect(summary.componentCount).toBe(summary.components.length);
    expect(summary.importEdgeCount).toBe(summary.imports.length);
    expect(summary.coverageUnitCount).toBeGreaterThan(0);
    expect(summary.exemptionDebtCount).toBe(63);
    expect(
      Object.values(summary.roleCounts)
        .reduce((total, count) => total + count, 0),
    ).toBe(summary.coverageUnitCount);
    expect(summary.roleCounts.CANONICAL_FACT).toBeGreaterThan(0);
    expect(summary.roleCounts.CANONICAL_DETERMINISTIC).toBeGreaterThan(0);
    expect(summary.roleCounts.DERIVED).toBeGreaterThan(0);
    expect(summary.roleCounts.ASSET).toBeGreaterThan(0);
    expect(summary.roleCounts.REPLICA).toBeGreaterThan(0);
    expect(summary.factUnitCount).toBe(summary.roleCounts.CANONICAL_FACT);
    expect(summary.replicaUnitCount).toBe(summary.roleCounts.REPLICA);
    expect(result.discovery.nonAstAssetGroups.length).toBeGreaterThan(0);
    expect(result.discovery.nonAstAssetGroups.every((group) => group.files.length > 0)).toBe(true);
    expect(summary.components.map((component) => component.path)).toEqual(expect.arrayContaining([
      "catalog/evidence/app-store-connect-storefront-proof.json",
      "catalog/evidence/published-pages-delivery-proof.json",
      "catalog/evidence/source-coverage-baseline.json",
      "catalog/non-ast-maintained-assets.json",
      "scripts/card-art/sources.json",
      "scripts/loyalty-logos/sources.json",
      "src/modules/cardArt/manifest.js",
      "src/modules/cardProductIdentity.js",
      "src/modules/issuerBoosts.ts",
      "src/modules/fire.js",
      "src/modules/negotiation.js",
    ]));
    const sourceRegistryMetrics = new Map(summary.surfaces.flatMap((surface) =>
      surface.inventoryMetric.signals.map((metric) => [metric.signal, metric])));
    const cardArtSources = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/card-art/sources.json"), "utf8"),
    ).sources;
    const loyaltyLogoSources = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/loyalty-logos/sources.json"), "utf8"),
    ).sources;
    expect(sourceRegistryMetrics.get("input:scripts/card-art/sources.json").coverageUnitCount)
      .toBe(Object.keys(cardArtSources).length);
    expect(sourceRegistryMetrics.get("input:scripts/loyalty-logos/sources.json").coverageUnitCount)
      .toBe(Object.keys(loyaltyLogoSources).length);
    const owners = new Map(result.graph.signals.map((record) => [record.signal, record.owner]));
    expect(owners.get("table:src/modules/fire.js#FEDERAL_BRACKETS_2026")).toBe("TAX_POLICY_TABLES");
    expect(owners.get("table:src/modules/fire.js#STANDARD_DEDUCTION_2026")).toBe("TAX_POLICY_TABLES");
    expect(owners.get("table:src/modules/fire.js#STATE_TAX_RATES")).toBe("TAX_POLICY_TABLES");
  // The repository-wide AST census exceeded 90 seconds only in the complete
  // hosted lane; this bound covers that measured contention and stays finite.
  }, 180_000);

  it("uses one authoritative document per fact without inferring a blanket floor from risk", () => {
    const { contract } = realCensus();
    expect(contract.surfaces.filter((surface) =>
      Number(surface.sources.minimumPrimarySources) > 1)).toEqual([]);
    expect(contract.surfaces.filter((surface) =>
      surface.sources.minimumPrimarySources === 1
      && surface.sources.singleSourcePolicy !== "documented-tight-fallback")).toEqual([]);
    expect(contract.surfaces.filter((surface) =>
      surface.sources.minimumPrimarySources === 1
      && surface.sources.singleSourcePolicy === "documented-tight-fallback").length).toBeGreaterThan(0);
    for (const risk of ["critical", "high"]) {
      expect(new Set(
        contract.surfaces
          .filter((surface) => surface.risk === risk)
          .map((surface) => surface.sources.minimumPrimarySources),
      )).toEqual(new Set([0, 1]));
    }
  });

  it("discovers source, published-claim, and non-AST manifests as owned roots", () => {
    const result = realCensus();
    expect([...result.discovery.signals.keys()]).toEqual(expect.arrayContaining([
      "asset-group:card-art-binaries",
      "asset-group:published-delivery-proof",
      "asset-group:setup-import-templates",
      "input:catalog/evidence/published-factual-claims.json#competitorClaims",
      "input:catalog/evidence/published-factual-claims.json#productClaims",
      "input:catalog/evidence/source-coverage-baseline.json",
      "input:catalog/non-ast-maintained-assets.json",
      "input:catalog/stale-table-registry.json",
      "input:scripts/card-art/sources.json",
      "input:scripts/loyalty-logos/sources.json",
    ]));
    const owners = new Map(result.graph.signals.map((record) => [record.signal, record.owner]));
    expect(owners.get("input:catalog/evidence/source-coverage-baseline.json")).toBe("CATALOG_SOURCE_COVERAGE_BASELINE");
    expect(owners.get("input:catalog/non-ast-maintained-assets.json")).toBe("CATALOG_SOURCE_COVERAGE_BASELINE");
    expect(owners.get("input:scripts/card-art/sources.json")).toBe("CARD_ART");
    expect(owners.get("input:scripts/loyalty-logos/sources.json")).toBe("LOYALTY_PROGRAM_LOGO_ASSETS");
    expect(owners.get("asset-group:card-art-binaries")).toBe("CARD_ART");
    expect(owners.get("asset-group:setup-import-templates")).toBe("SETUP_DEFAULT_REGISTRY");
    expect(owners.get("asset-group:published-delivery-proof")).toBe("PUBLISHED_PRODUCT_AND_POLICY_CLAIMS");
  }, 40_000);

  it("fails closed when a new payload category is not classified", () => {
    const root = createFixture();
    const nextCatalog = JSON.stringify({ REWARDS_CATALOG: {}, NEW_FINANCIAL_SURFACE: [] });
    write(root, "public/data/catalog.json", nextCatalog);
    write(root, "site/data/catalog.json", nextCatalog);
    const discovery = discoverCatalogSignals(root);
    const owned = [...discovery.signals.keys()].filter((signal) => signal !== "payload:NEW_FINANCIAL_SURFACE");
    expect(validateSurfaceContract(contractFor(owned), discovery)).toContain(
      "UNOWNED_SURFACE payload:NEW_FINANCIAL_SURFACE discovered at public/data/catalog.json, site/data/catalog.json",
    );
  });

  it("fails closed when a new mirrored data file introduces an unclassified category", () => {
    const root = createFixture();
    const payload = JSON.stringify({ NEW_ADVISORY_CATALOG: [] });
    write(root, "public/data/advisory.json", payload);
    write(root, "site/data/advisory.json", payload);
    const discovery = discoverCatalogSignals(root);
    const owned = [...discovery.signals.keys()].filter((signal) => signal !== "payload:NEW_ADVISORY_CATALOG");
    expect(validateSurfaceContract(contractFor(owned), discovery)).toContain(
      "UNOWNED_SURFACE payload:NEW_ADVISORY_CATALOG discovered at public/data/advisory.json, site/data/advisory.json",
    );
  });

  it("fails closed when a new catalog module or collection is not classified", () => {
    const root = createFixture();
    write(root, "src/modules/NewFinancialCatalog.js", "export const NEW_FINANCIAL_CATALOG = [];\n");
    const discovery = discoverCatalogSignals(root);
    const owned = [...discovery.signals.keys()].filter((signal) => !signal.includes("NewFinancialCatalog"));
    const errors = validateSurfaceContract(contractFor(owned), discovery);
    expect(errors.some((error) => error.startsWith("UNOWNED_SURFACE module:src/modules/NewFinancialCatalog.js"))).toBe(true);
    expect(errors.some((error) => error.startsWith("UNOWNED_SURFACE collection:src/modules/NewFinancialCatalog.js#NEW_FINANCIAL_CATALOG"))).toBe(true);
  });

  it("fails closed when a stale semantic table is not owned or explicitly exempted", () => {
    const root = createFixture();
    write(root, "src/modules/semanticFixture.js", "export const STATE_TAX_THRESHOLDS = [{ ceiling: 1 }];\n");
    const discovery = discoverCatalogSignals(root);
    expect(discovery.errors).toContain(
      "UNCLASSIFIED_SEMANTIC_TABLE src/modules/semanticFixture.js#STATE_TAX_THRESHOLDS",
    );
  });

  it("preserves a registered nested-claim identity when UI wrappers change", () => {
    const root = createFixture();
    const claimPath = "src/modules/PrivacyNotice.tsx";
    const claimBinding = "NESTED_CLAIM_0123456789ABCDEFFEDC";
    const claimLocator = "We do not sell your personal data.";
    write(root, claimPath, [
      "export function PrivacyNotice() {",
      "  return <p>We do not sell your personal data.</p>;",
      "}",
      "",
    ].join("\n"));
    writeRegistry(root, [staleTableEntry({
      path: claimPath,
      binding: claimBinding,
      kind: "claim",
      disposition: "owned",
      surface: "TEST_SURFACE",
      locator: claimLocator,
    })]);

    const before = discoverCatalogSignals(root);
    expect(before.errors).toEqual([]);
    expect(before.semanticTables.map((entry) => entry.binding)).toContain(claimBinding);

    write(root, claimPath, [
      "export function PrivacyNotice() {",
      "  return <DialogSurface><section><p>We do not sell your personal data.</p></section></DialogSurface>;",
      "}",
      "",
    ].join("\n"));
    const after = discoverCatalogSignals(root);
    expect(after.errors).toEqual([]);
    expect(after.semanticTables.map((entry) => entry.binding)).toContain(claimBinding);
    expect(after.signals.has("claim:" + claimPath + "#" + claimBinding)).toBe(true);
  });

  it("accepts a narrow semantic exemption and rejects registry-to-contract owner drift", () => {
    const root = createFixture();
    write(root, "src/modules/semanticFixture.js", "export const PRICE_BADGE_TIERS = [{ label: 'Plus' }];\n");
    writeRegistry(root, [staleTableEntry()]);
    const exemptDiscovery = discoverCatalogSignals(root);
    expect(exemptDiscovery.errors).toEqual([]);
    expect(exemptDiscovery.semanticTables).toHaveLength(1);
    expect(exemptDiscovery.signals.has("table:src/modules/semanticFixture.js#PRICE_BADGE_TIERS")).toBe(false);

    writeRegistry(root, [staleTableEntry({
      disposition: "owned",
      surface: "TEST_SURFACE",
    })]);
    const ownedDiscovery = discoverCatalogSignals(root);
    const semanticSignal = "table:src/modules/semanticFixture.js#PRICE_BADGE_TIERS";
    const driftContract = contractFor(
      [...ownedDiscovery.signals.keys()].filter((signal) => signal !== semanticSignal),
    );
    driftContract.surfaces.push({
      ...validSurface([semanticSignal]),
      id: "SECOND_SURFACE",
      name: "Second surface",
      maintenanceAdapter: "second-adapter",
      owner: "second-owner",
    });
    expect(validateSurfaceContract(driftContract, ownedDiscovery)).toContain(
      "SEMANTIC_TABLE_OWNER_MISMATCH table:src/modules/semanticFixture.js#PRICE_BADGE_TIERS registry=TEST_SURFACE contract=SECOND_SURFACE",
    );
  });

  it("binds exempt semantic-table content into the census summary hash material", () => {
    const root = createFixture();
    write(root, "src/modules/semanticFixture.js", "export const PRICE_BADGE_TIERS = [{ label: 'Plus' }];\n");
    writeRegistry(root, [staleTableEntry()]);
    const firstDiscovery = discoverCatalogSignals(root);
    const firstGraph = buildCatalogComponentGraph(root, ownAll(firstDiscovery), firstDiscovery);
    const firstSummary = summarizeCatalogSurfaceCensus(ownAll(firstDiscovery), firstDiscovery, firstGraph);

    write(root, "src/modules/semanticFixture.js", "export const PRICE_BADGE_TIERS = [{ label: 'Core' }];\n");
    const secondDiscovery = discoverCatalogSignals(root);
    const secondGraph = buildCatalogComponentGraph(root, ownAll(secondDiscovery), secondDiscovery);
    const secondSummary = summarizeCatalogSurfaceCensus(ownAll(secondDiscovery), secondDiscovery, secondGraph);

    expect(secondSummary.semanticTableCount).toBe(firstSummary.semanticTableCount);
    expect(secondSummary.semanticTables[0].sha256).not.toBe(firstSummary.semanticTables[0].sha256);
    expect(JSON.stringify(secondSummary)).not.toBe(JSON.stringify(firstSummary));
  });

  it("rejects mirror drift even when every discovered key has an owner", () => {
    const root = createFixture();
    write(root, "site/data/catalog.json", JSON.stringify({ REWARDS_CATALOG: {}, SITE_ONLY: [] }));
    const discovery = discoverCatalogSignals(root);
    expect(validateSurfaceContract(ownAll(discovery), discovery)).toContain(
      "site/data/catalog.json catalog surface keys do not match public/data/catalog.json",
    );
  });

  it("fails closed on an unresolved relative import", () => {
    const root = createFixture();
    write(root, "src/modules/NewFinancialCatalog.js", "import data from './missing.js';\nexport const NEW_FINANCIAL_CATALOG = data;\n");
    const discovery = discoverCatalogSignals(root);
    const graph = buildCatalogComponentGraph(root, ownAll(discovery), discovery);
    expect(graph.errors).toContain("UNRESOLVED_RELATIVE_IMPORT src/modules/NewFinancialCatalog.js -> ./missing.js");
  });

  it("ignores JSDoc import types while still following executable imports", () => {
    const root = createFixture();
    write(
      root,
      "src/modules/NewFinancialCatalog.js",
      "/** @param {import('./missing-types.js').CatalogInput} input */\nexport const NEW_FINANCIAL_CATALOG = [];\n",
    );
    const discovery = discoverCatalogSignals(root);
    const graph = buildCatalogComponentGraph(root, ownAll(discovery), discovery);
    expect(graph.errors).toEqual([]);
  });

  it("changes the census for an equal-count transitive dependency substitution", () => {
    const root = createFixture();
    write(root, "src/modules/catalogDependency.js", "export const VALUE = 'first';\n");
    write(root, "src/modules/NewFinancialCatalog.js", "import { VALUE } from './catalogDependency.js';\nexport const NEW_FINANCIAL_CATALOG = [VALUE];\n");
    const discovery = discoverCatalogSignals(root);
    const contract = ownAll(discovery);
    const first = buildCatalogComponentGraph(root, contract, discovery);
    write(root, "src/modules/catalogDependency.js", "export const VALUE = 'other';\n");
    const second = buildCatalogComponentGraph(root, contract, discovery);
    const firstHash = first.components.find((component) => component.path === "src/modules/catalogDependency.js").sha256;
    const secondHash = second.components.find((component) => component.path === "src/modules/catalogDependency.js").sha256;
    expect(second.components).toHaveLength(first.components.length);
    expect(secondHash).not.toBe(firstHash);
  });

  it("rejects duplicate ownership, stale declarations, and invalid lifecycle fields", () => {
    const discovery = { errors: [], signals: new Map([["payload:KNOWN", new Set(["fixture"])]]) };
    const first = validSurface(["payload:KNOWN", "payload:REMOVED"]);
    first.lifecycleFields = ["reviewedAt", "reviewedAt", "bad-field"];
    const second = { ...validSurface(["payload:KNOWN"]), id: "SECOND_SURFACE", name: "Second surface" };
    const invalidContract = contractFor(first.signals);
    invalidContract.surfaces = [first, second];
    const errors = validateSurfaceContract(invalidContract, discovery);
    expect(errors).toContain("Signal payload:KNOWN is assigned to both TEST_SURFACE and SECOND_SURFACE");
    expect(errors).toContain("STALE_SURFACE_SIGNAL payload:REMOVED declared by TEST_SURFACE was not discovered");
    expect(errors).toContain("surfaces[0].lifecycleFields[] contains duplicate reviewedAt");
    expect(errors).toContain("surfaces[0].lifecycleFields[] has invalid lifecycle path bad-field");
  });

  it("rejects incomplete ownership policy and unsafe source rules", () => {
    const surface = validSurface(["payload:KNOWN"]);
    surface.owner = "";
    surface.classification = "external";
    surface.sources = { minimumPrimarySources: 0, officialOnly: true, singleSourcePolicy: "documented-tight-fallback" };
    surface.freshness = { tightDays: 8, slowDays: 7 };
    const invalidContract = contractFor(surface.signals);
    invalidContract.surfaces = [surface];
    const errors = validateSurfaceContract(
      invalidContract,
      { errors: [], signals: new Map([["payload:KNOWN", new Set(["fixture"])]]) },
    );
    expect(errors).toContain("surfaces[0].owner must be a non-blank trimmed string");
    expect(errors).toContain("surfaces[0] is external and must require at least one primary source");
    expect(errors).toContain("surfaces[0] with no source requirement must use singleSourcePolicy not-applicable");
    expect(errors).toContain("surfaces[0].freshness.tightDays cannot exceed slowDays");
  });
});
