import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildCatalogRecordWatchPlan,
  validateCatalogRecordWatchPlan,
} from "./catalog-record-watch-plan.mjs";

import { adoptedExternalRecordCount, adoptedSupersessionTotals } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTERNAL_RECORD_COUNT = adoptedExternalRecordCount({ root: ROOT, base: 2024 });
// Each retired record stays as a tombstone: one lifecycle assertion, two evidence
// debt codes and a discovery-required watch state per retired identity.
const RETIRED = adoptedSupersessionTotals({ root: ROOT }).retiredRecordCount;
const ACTIVATED = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/record-activation-v19.4.json"), "utf8")).activatedRecordIds.length;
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
  it("derives the complete transport frontier from the typed chain-implied record contract", async () => {
    const plan = await realPlan();
    expect(plan).toMatchObject({
      schemaVersion: 1,
      type: "catalog-record-watch-plan",
      generatedAt: GENERATED_AT,
      externalSurfaceCount: 19,
      recordCount: EXTERNAL_RECORD_COUNT,
      counts: {
        watchableRecordCount: 927 + ACTIVATED,
        sourceDiscoveryDebtCount: 1097 + RETIRED,
        evidenceDebtRecordCount: 1210 + RETIRED,
        tombstoneCount: 5 + RETIRED,
        // 10401 at v19.1 + 2 monetary facts added by the accepted Southwest
        // Priority correction (gas, dining) + one lifecycle assertion per tombstone.
        requiredAssertionCount: 10403 + RETIRED + 11,
        monetaryAssertionCount: 1747,
        lifecycleAssertionCount: 1504 + RETIRED + ACTIVATED,
        sourceCandidateCount: 1035 + ACTIVATED,
        uniqueSourceUrlCount: 481,
      },
    });
    const activated = plan.records.filter(record => record.recordId.endsWith(":2026-Q4"));
    expect(activated.map(record => [record.recordId, record.requiredAssertions.length]).sort()).toEqual([
      ["rotating:chase-freedom-flex:2026-Q4", 5], ["rotating:chase-freedom:2026-Q4", 6],
    ]);
    expect(new Set(activated.flatMap(record => record.sourceCandidates.map(source => source.url))).size).toBe(1);
    expect(plan.surfaceSummaries).toHaveLength(19);
    expect(plan.surfaceSummaries.reduce((sum, surface) =>
      sum + surface.recordDenominator, 0)).toBe(EXTERNAL_RECORD_COUNT);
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
