import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildCatalogRecordCensus } from "./catalog-record-census.mjs";
import {
  auditRecordMaintenanceReclassification,
} from "./catalog-record-maintenance-reclassification.mjs";

import { adoptedExternalRecordCount } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTERNAL_RECORD_COUNT = adoptedExternalRecordCount({ root: ROOT, base: 2024 });
const REGISTRY = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/maintenance-surface-registry.json"), "utf8"),
);
const ARTIFACT = JSON.parse(
  fs.readFileSync(path.join(ROOT, REGISTRY.maintenanceReclassificationPath), "utf8"),
);

function withSelfHash(artifact) {
  const copy = structuredClone(artifact);
  delete copy.mappingCanonicalHash;
  return {
    ...copy,
    mappingCanonicalHash: sha256Canonical(copy),
  };
}

describe("record maintenance reclassification audit", () => {
  it("preserves every reclassified unit while removing non-source rows from external currentness", async () => {
    const audit = await auditRecordMaintenanceReclassification({
      root: ROOT,
      registry: REGISTRY,
      artifact: ARTIFACT,
    });
    expect(audit.errors).toEqual([]);
    expect(audit).toMatchObject({
      reclassifiedUnitCount: 1654,
      sourceExternalRecordCount: 3678,
      targetExternalRecordCount: EXTERNAL_RECORD_COUNT,
    });
    expect(ARTIFACT.reclassifications).toHaveLength(2);
    const brand = ARTIFACT.reclassifications.find((mapping) =>
      mapping.sourceSurfaceId === "BRAND_ASSET_REGISTRY");
    const merchants = ARTIFACT.reclassifications.find((mapping) =>
      mapping.sourceSurfaceId === "MERCHANT_DATABASE");
    expect(brand).toMatchObject({
      sourceMaintenanceClass: "EXTERNAL_RECORD",
      targetMaintenanceClass: "DETERMINISTIC_POLICY",
      reasonCode: "BRAND_DOMAIN_LOOKUP_IS_DETERMINISTIC_PRESENTATION_POLICY",
    });
    expect(brand.units).toHaveLength(1068);
    expect(new Set(brand.units.map((unit) => unit.recordId)).size).toBe(1068);
    expect(merchants).toMatchObject({
      sourceMaintenanceClass: "EXTERNAL_RECORD",
      targetMaintenanceClass: "DETERMINISTIC_POLICY",
      reasonCode: "CURATED_MERCHANT_CATEGORY_IS_DETERMINISTIC_PRODUCT_POLICY",
    });
    expect(merchants.units).toHaveLength(586);
    expect(new Set(merchants.units.map((unit) => unit.recordId)).size).toBe(586);
  });

  it("fails closed if any reclassified unit disappears even when the artifact is rehashed", async () => {
    const tampered = structuredClone(ARTIFACT);
    tampered.reclassifications[0].units.pop();
    tampered.reconciliation.reclassifiedUnitCount -= 1;
    tampered.reconciliation.targetExternalRecordCount += 1;
    const rehashed = withSelfHash(tampered);
    const audit = await auditRecordMaintenanceReclassification({
      root: ROOT,
      registry: REGISTRY,
      artifact: rehashed,
    });
    expect(audit.errors).toEqual(expect.arrayContaining([
      "MAINTENANCE_RECLASSIFICATION_NO_LOSS_RECONCILIATION_INVALID",
      "BRAND_ASSET_REGISTRY:MAINTENANCE_RECLASSIFICATION_UNIT_SET_OR_VALUE_DRIFT",
    ]));
  });

  it("keeps all 41 surfaces maintained while deriving the lean target denominator", async () => {
    const census = await buildCatalogRecordCensus({ root: ROOT });
    expect(census.errors).toEqual([]);
    expect(census.surfaceCount).toBe(41);
    expect(census.externalRecordSurfaceCount).toBe(19);
    expect(census.externalRecordDenominator).toBe(EXTERNAL_RECORD_COUNT);
    expect(census.nonExternalMaintenanceSurfaceCount).toBe(22);
    expect(census.maintenanceReclassification).toMatchObject({
      reclassifiedUnitCount: 1654,
      sourceExternalRecordCount: 3678,
      targetExternalRecordCount: EXTERNAL_RECORD_COUNT,
    });
    expect(census.records.some((record) => ["BRAND_ASSET_REGISTRY", "MERCHANT_DATABASE"]
      .includes(record.surfaceId))).toBe(false);
  });
});
