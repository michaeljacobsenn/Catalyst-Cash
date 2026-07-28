import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildCatalogRecordWatchPlan,
  validateCatalogRecordWatchPlan,
} from "./catalog-record-watch-plan.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GENERATED_AT = "2026-07-28T04:00:00.000Z";
let cachedPlan;

async function realPlan() {
  cachedPlan ||= buildCatalogRecordWatchPlan({
    root: ROOT,
    generatedAt: GENERATED_AT,
  });
  return cachedPlan;
}

describe("catalog record watch plan", () => {
  it("derives the complete transport frontier from the typed 2,024-record contract", async () => {
    const plan = await realPlan();
    expect(plan).toMatchObject({
      schemaVersion: 1,
      type: "catalog-record-watch-plan",
      generatedAt: GENERATED_AT,
      externalSurfaceCount: 19,
      recordCount: 2024,
      counts: {
        watchableRecordCount: 927,
        sourceDiscoveryDebtCount: 1097,
        evidenceDebtRecordCount: 1210,
        tombstoneCount: 5,
        requiredAssertionCount: 10401,
        monetaryAssertionCount: 1745,
        lifecycleAssertionCount: 1504,
        sourceCandidateCount: 1035,
        uniqueSourceUrlCount: 480,
      },
    });
    expect(plan.surfaceSummaries).toHaveLength(19);
    expect(plan.surfaceSummaries.reduce((sum, surface) =>
      sum + surface.recordDenominator, 0)).toBe(2024);
    expect(plan.surfaceSummaries.find((surface) =>
      surface.surfaceId === "SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG")).toMatchObject({
        recordDenominator: 0,
        emptyActiveFrontier: true,
      });
    expect(plan.records.every((record) =>
      record.adapterContractHash === plan.typedAdapterContractHash
      && record.requiredAssertions.length > 0)).toBe(true);
    expect(plan.recordContractHash).toMatch(/^[a-f0-9]{64}$/);
    expect(plan.recordSetHash).toMatch(/^[a-f0-9]{64}$/);
    expect(plan.sourceUrlSetHash).toMatch(/^[a-f0-9]{64}$/);
    expect(plan.planCanonicalHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("routes every unwatchable record to explicit source-discovery debt", async () => {
    const plan = await realPlan();
    const unwatchable = plan.records.filter((record) => !record.transportEligible);
    expect(unwatchable).toHaveLength(plan.counts.sourceDiscoveryDebtCount);
    expect(unwatchable.every((record) =>
      record.watchState === "SOURCE_DISCOVERY_REQUIRED"
      && record.evidenceDebtReasonCodes.some((reason) =>
        reason === "SOURCE_DISCOVERY_REQUIRED"
        || reason === "INSUFFICIENT_SOURCE_CANDIDATES"))).toBe(true);
    expect(plan.records.filter((record) => record.transportEligible))
      .toHaveLength(plan.counts.watchableRecordCount);
  });

  it("fails closed on record removal, transport-state drift, or stale self hashes", async () => {
    const plan = await realPlan();

    const removed = structuredClone(plan);
    removed.records.pop();
    expect(() => validateCatalogRecordWatchPlan(removed, {
      expectedRecordContractHash: plan.recordContractHash,
    })).toThrow("catalog record watch plan record closure is invalid");

    const transportDrift = structuredClone(plan);
    const target = transportDrift.records.find((record) => record.transportEligible);
    target.transportEligible = false;
    expect(() => validateCatalogRecordWatchPlan(transportDrift))
      .toThrow(/transport state is inconsistent|record closure is invalid/);

    expect(() => validateCatalogRecordWatchPlan(plan, {
      expectedRecordContractHash: "f".repeat(64),
    })).toThrow("catalog record watch plan contract hash mismatch");
  });
});
