import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  buildExpectedCatalogControlBindings,
  buildUnconfiguredCatalogControlBindings,
  compareRequiredSourceSurfaceIds,
  compareUnconfiguredWranglerBindings,
  compareWranglerBindings,
  renderWranglerBindings,
  runCatalogControlBindingsCheck,
  validateReceiptForWorker,
} from "./catalog-control-bindings-check.mjs";

const CURRENT_SURFACE_COUNT = JSON.parse(
  fs.readFileSync(new URL("../catalog/surface-contract.json", import.meta.url), "utf8")
).surfaces.length;

const HASH_FIELDS = [
  "promotionManifestCanonicalHash",
  "promotedManifestBytesHash",
  "contractCanonicalHash",
  "contractBytesHash",
  "censusCanonicalHash",
  "censusBytesHash",
  "compactCensusProjectionCanonicalHash",
  "compactCensusProjectionBytesHash",
  "compactCensusReceiptCanonicalHash",
  "compactCensusReceiptBytesHash",
  "coverageExportCanonicalHash",
  "coverageExportBytesHash",
  "ledgerResolutionCanonicalHash",
  "ledgerResolutionBytesHash",
  "adapterResolutionCanonicalHash",
  "adapterResolutionBytesHash",
  "bundleManifestCanonicalHash",
  "bundleManifestBytesHash",
  "artifactIndexCanonicalHash",
  "factUnitHash",
  "assetUnitHash",
];

function makeReceipt(overrides = {}) {
  const receipt = {
    schemaVersion: 2,
    type: "catalog-control-release-binding",
    releaseId: "catalog-release-test-0001",
    appSnapshotCommit: "a".repeat(40),
    ...Object.fromEntries(HASH_FIELDS.map((field, index) => [
      field,
      ((index % 15) + 1).toString(16).repeat(64),
    ])),
    artifactCount: 86,
    surfaceCount: CURRENT_SURFACE_COUNT,
    factUnitCount: 100,
    assetUnitCount: 10,
    componentCount: 343,
    statusCounts: {
      BLOCKED: 0,
      FULL_PASS: CURRENT_SURFACE_COUNT,
      MIGRATION_REQUIRED: 0,
      REVIEW_READY: 0,
    },
    status: "FULL_PASS",
    current: true,
    verifiedAt: "2026-01-01T00:00:00.000Z",
    receiptCanonicalHash: "",
    ...overrides,
  };
  receipt.receiptCanonicalHash = sha256Canonical(Object.fromEntries(
    Object.entries(receipt).filter(([key]) => key !== "receiptCanonicalHash")
  ));
  return receipt;
}

function sentinelWrangler(receipt) {
  return Object.keys(buildExpectedCatalogControlBindings(receipt))
    .map((key) => key + ' = "UNSET"')
    .join("\n") + "\n";
}

describe("catalog control immutable release binding", () => {
  it("maps every immutable receipt field and exact FULL_PASS count into Worker vars", () => {
    const receipt = makeReceipt();
    const bindings = buildExpectedCatalogControlBindings(receipt);

    expect(Object.keys(bindings)).toHaveLength(32);
    expect(bindings.CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH)
      .toBe(receipt.receiptCanonicalHash);
    expect(bindings.CATALOG_CONTROL_BUNDLE_MANIFEST_CANONICAL_HASH)
      .toBe(receipt.bundleManifestCanonicalHash);
    expect(bindings.CATALOG_CONTROL_ARTIFACT_INDEX_CANONICAL_HASH)
      .toBe(receipt.artifactIndexCanonicalHash);
    expect(bindings.CATALOG_CONTROL_SURFACE_COUNT).toBe(String(CURRENT_SURFACE_COUNT));
    expect(bindings.CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT).toBe(String(CURRENT_SURFACE_COUNT));
    expect(bindings.CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT).toBe("0");
    expect(bindings.CATALOG_CONTROL_ADAPTER_STATUS).toBe("FULL_PASS");
    expect(bindings.CATALOG_CONTROL_ADAPTER_CURRENT).toBe("true");
  });

  it("accepts only the complete explicit fail-closed sentinel set before promotion", () => {
    const expected = buildUnconfiguredCatalogControlBindings();
    const wrangler = Object.entries(expected)
      .map(([key, value]) => key + ' = "' + value + '"')
      .join("\n") + "\n";

    expect(compareUnconfiguredWranglerBindings(wrangler).ok).toBe(true);
    expect(expected.CATALOG_CONTROL_ARTIFACT_COUNT).toBe("-1");
    expect(expected.CATALOG_CONTROL_ADAPTER_CURRENT).toBe("false");

    const partial = wrangler.replace(
      'CATALOG_CONTROL_RELEASE_ID = "UNSET"',
      'CATALOG_CONTROL_RELEASE_ID = "partially-configured"',
    );
    expect(compareUnconfiguredWranglerBindings(partial).ok).toBe(false);
  });

  it("renders and then exactly compares all Wrangler pins", () => {
    const receipt = makeReceipt();
    const rendered = renderWranglerBindings(sentinelWrangler(receipt), receipt);
    const comparison = compareWranglerBindings(rendered, receipt);

    expect(comparison.ok).toBe(true);
    expect(rendered).toContain(
      'CATALOG_CONTROL_RELEASE_ID = "catalog-release-test-0001"'
    );
  });

  it("rejects missing, duplicate, stale, and legacy Wrangler bindings", () => {
    const receipt = makeReceipt();
    const rendered = renderWranglerBindings(sentinelWrangler(receipt), receipt);
    const stale = rendered
      .replace(/CATALOG_CONTROL_COMPONENT_COUNT = "343"\n/, "")
      .replace(
        'CATALOG_CONTROL_SURFACE_COUNT = "' + CURRENT_SURFACE_COUNT + '"',
        'CATALOG_CONTROL_SURFACE_COUNT = "' + CURRENT_SURFACE_COUNT +
          '"\nCATALOG_CONTROL_SURFACE_COUNT = "' + CURRENT_SURFACE_COUNT + '"'
      ) + ["CATALOG_CONTROL", "SURFACE_CONTRACT_HASH"].join("_") + ' = "legacy"\n';

    const comparison = compareWranglerBindings(stale, receipt);
    expect(comparison.ok).toBe(false);
    expect(comparison.errors.join(" ")).toMatch(/COMPONENT_COUNT/);
    expect(comparison.errors.join(" ")).toMatch(/SURFACE_COUNT/);
    expect(comparison.errors.join(" ")).toMatch(/obsolete/);
  });

  it("rejects receipt tampering, forged zeros, and any non-FULL_PASS migration state", () => {
    const tampered = makeReceipt();
    tampered.contractBytesHash = "0".repeat(64);
    expect(validateReceiptForWorker(tampered).join(" ")).toMatch(/CONTENT_HASH_MISMATCH/);

    const forgedZero = makeReceipt({ componentCount: 0 });
    expect(validateReceiptForWorker(forgedZero).join(" ")).toMatch(/COMPONENT_COUNT_INVALID/);

    const migration = makeReceipt({
      statusCounts: {
        BLOCKED: 0,
        FULL_PASS: CURRENT_SURFACE_COUNT - 1,
        MIGRATION_REQUIRED: 1,
        REVIEW_READY: 0,
      },
      status: "MIGRATION_REQUIRED",
      current: false,
    });
    expect(validateReceiptForWorker(migration).join(" ")).toMatch(/FULL_PASS_REQUIRED/);
  });

  it("keeps Worker required-source surface ids exactly synchronized with the contract", () => {
    const contract = {
      surfaces: [
        { id: "NO_SOURCE", sources: { minimumPrimarySources: 0 } },
        { id: "SOURCE_B", sources: { minimumPrimarySources: 2 } },
        { id: "SOURCE_A", sources: { minimumPrimarySources: 1 } },
      ],
    };

    expect(compareRequiredSourceSurfaceIds(contract, ["SOURCE_A", "SOURCE_B"]).ok).toBe(true);
    expect(compareRequiredSourceSurfaceIds(contract, ["SOURCE_B", "SOURCE_A"]).ok).toBe(false);
    expect(compareRequiredSourceSurfaceIds(contract, ["SOURCE_A"]).ok).toBe(false);
  });

  it("fails closed when CI has no tracked immutable receipt", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-binding-check-"));
    const output = { log() {}, error() {} };
    try {
      const result = await runCatalogControlBindingsCheck({ root, output });
      expect(result.ok).toBe(false);
      expect(result.errors.join(" ")).toMatch(/receipt is missing/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
