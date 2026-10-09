import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  deriveExternalRecordRows,
  extractCatalogRecordSelectors,
} from "./catalog-record-census.mjs";
import {
  TYPED_RECORD_ADAPTERS,
  buildTypedRecordAdapterAudit,
  buildTypedRecordProofPolicy,
} from "./catalog-typed-record-adapters.mjs";

import { adoptedExternalRecordCount } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTERNAL_RECORD_COUNT = adoptedExternalRecordCount({ root: ROOT, base: 2024 });
const PINS = JSON.parse(
  fs.readFileSync(path.join(ROOT, JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/maintenance-surface-registry.json"), "utf8")).typedRecordAdapterPinsPath), "utf8"),
);
let cachedRecords;

async function realRecords() {
  if (!cachedRecords) {
    const extraction = await extractCatalogRecordSelectors({ root: ROOT });
    cachedRecords = deriveExternalRecordRows(extraction.registry, extraction.selectorResults);
  }
  return cachedRecords;
}

describe("surface-specific typed record adapters", () => {
  it("closes all 19 external surfaces, including the empty active provider frontier, with pinned shapes and no generic fallback", async () => {
    const records = await realRecords();
    const audit = buildTypedRecordAdapterAudit({ records, pins: PINS });
    expect(audit.errors).toEqual([]);
    expect(audit.adapterCount).toBe(19);
    expect(audit.surfaceSummaries).toHaveLength(19);
    expect(audit.surfaceSummaries.reduce((sum, surface) => sum + surface.recordCount, 0))
      .toBe(EXTERNAL_RECORD_COUNT);
    expect(audit.surfaceSummaries.every((surface) =>
      surface.validRecordCount === surface.recordCount)).toBe(true);
    expect(audit.surfaceSummaries.find((surface) =>
      surface.surfaceId === "SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG")).toMatchObject({
        recordCount: 0,
        validRecordCount: 0,
      });
    expect(Object.values(TYPED_RECORD_ADAPTERS).every((adapter) =>
      !adapter.adapterId.includes("generic"))).toBe(true);
  });

  it("requires exact typed assertions for every source-governed field", async () => {
    const records = await realRecords();
    const audit = buildTypedRecordAdapterAudit({ records, pins: PINS });
    const reward = records.find((record) =>
      record.surfaceId === "REWARDS_CATALOG" && record.recordId === "rewards-card:aeroplan");
    const policy = buildTypedRecordProofPolicy(reward, {
      adapterContractHash: audit.contractHash,
    });
    expect(policy.errors).toEqual([]);
    expect(policy.adapterId).toBe("rewards-catalog-typed-record-v2");
    expect(policy.requiredAssertions.length).toBeGreaterThan(5);
    expect(new Set(policy.requiredAssertions.map((assertion) => assertion.proofUnit)).size)
      .toBe(policy.requiredAssertions.length);
    expect(policy.requiredAssertions.every((assertion) =>
      assertion.proofUnit.startsWith("record:/")
      && /^[a-f0-9]{64}$/.test(assertion.valueHash))).toBe(true);
    expect(policy.monetaryProofUnits).toEqual(expect.arrayContaining([
      "record:/catch-all",
      "record:/dining",
      "record:/groceries",
    ]));
  });

  it("excludes only explicitly classified internal fields while keeping all risk fields bound", async () => {
    const records = await realRecords();
    const audit = buildTypedRecordAdapterAudit({ records, pins: PINS });
    const offer = records.find((record) => record.surfaceId === "PUBLIC_OFFERS");
    const offerPolicy = buildTypedRecordProofPolicy(offer, {
      adapterContractHash: audit.contractHash,
    });
    const offerPaths = new Set(offerPolicy.requiredAssertions.map((assertion) => assertion.fieldPath));
    expect(offerPaths.has("/id")).toBe(false);
    expect(offerPaths.has("/notes")).toBe(false);
    expect([...offerPaths].some((path) => path.startsWith("/cardMatchers/"))).toBe(false);
    expect(offerPaths.has("/fixedValue")).toBe(true);
    expect(offerPaths.has("/source")).toBe(true);
    expect(offerPaths.has("/title")).toBe(true);

    const welcome = records.find((record) =>
      record.surfaceId === "PUBLIC_WELCOME_BONUSES" && record.tombstone !== true);
    const welcomePolicy = buildTypedRecordProofPolicy(welcome, {
      adapterContractHash: audit.contractHash,
    });
    const welcomePaths = new Set(
      welcomePolicy.requiredAssertions.map((assertion) => assertion.fieldPath),
    );
    expect(welcomePaths.has("/id")).toBe(false);
    expect(welcomePaths.has("/rewardAmount")).toBe(true);
    expect(welcomePaths.has("/spendRequired")).toBe(true);
    expect(welcomePaths.has("/verifiedAt")).toBe(true);

    const reward = records.find((record) =>
      record.surfaceId === "REWARDS_CATALOG" && Object.hasOwn(record.value, "notes"));
    const rewardPolicy = buildTypedRecordProofPolicy(reward, {
      adapterContractHash: audit.contractHash,
    });
    const rewardPaths = new Set(rewardPolicy.requiredAssertions.map((assertion) => assertion.fieldPath));
    expect(rewardPaths.has("/cardKey")).toBe(true);
    expect(rewardPaths.has("/notes")).toBe(false);
    expect(rewardPolicy.monetaryProofUnits.length).toBeGreaterThan(0);

    const changedInternal = structuredClone(offer);
    changedInternal.value.id += "-changed";
    const changedPolicy = buildTypedRecordProofPolicy(changedInternal, {
      adapterContractHash: audit.contractHash,
    });
    expect(changedPolicy.proofTargetHash).not.toBe(offerPolicy.proofTargetHash);
  });

  it("fails closed on a new field until its surface shape pin is explicitly ratcheted", async () => {
    const records = structuredClone(await realRecords());
    const target = records.find((record) => record.surfaceId === "BANK_CATALOG");
    target.value.newExternalTerm = "must not slip through";
    const audit = buildTypedRecordAdapterAudit({ records, pins: PINS });
    expect(audit.errors).toContain("BANK_CATALOG:ADAPTER_SHAPE_HASH_DRIFT");
  });

  it("fails closed when a required risk field disappears", async () => {
    const records = structuredClone(await realRecords());
    const targets = records.filter((record) =>
      record.surfaceId === "AI_PROVIDER_AND_PRICING_CATALOG");
    targets.forEach((record) => {
      delete record.value.inputPerMillion;
    });
    const audit = buildTypedRecordAdapterAudit({ records, pins: PINS });
    expect(audit.errors).toContain("AI_PROVIDER_AND_PRICING_CATALOG:ADAPTER_SHAPE_HASH_DRIFT");
    expect(audit.errors.some((error) =>
      error.includes("AI_PROVIDER_AND_PRICING_CATALOG")
      && error.includes("REQUIRED_FIELD_MISSING:/inputPerMillion"))).toBe(true);
  });

  it("retains explicit embedded evidence debt even if a receipt is later supplied", async () => {
    const records = await realRecords();
    const audit = buildTypedRecordAdapterAudit({ records, pins: PINS });
    const offer = records.find((record) => record.surfaceId === "PUBLIC_OFFERS");
    const policy = buildTypedRecordProofPolicy(offer, {
      adapterContractHash: audit.contractHash,
    });
    expect(policy.embeddedEvidenceDebt).toEqual(expect.arrayContaining([
      "EMBEDDED_EVIDENCE_STATUS_NOT_VERIFIED",
      "EMBEDDED_EVIDENCE_DEBT_DECLARED",
    ]));
  });

  it("content-binds idle-cash controls as internal policy without adding external records", async () => {
    const records = await realRecords();
    const audit = buildTypedRecordAdapterAudit({ records, pins: PINS });
    const benchmark = records.find((record) =>
      record.recordId === "idle-benchmark:marcus:online-savings");
    expect(benchmark.surfaceId).toBe("IDLE_CASH_RATE_POLICY");
    expect(benchmark.value.apy).toBeGreaterThan(0);
    expect(benchmark.value.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(benchmark.value.sourceUrl).toMatch(/^https:\/\//);
    expect(benchmark.value.termsUrl).toMatch(/^https:\/\//);
    expect(benchmark.value.decisionControls).toEqual({
      accountEvidenceMaxAgeDays: 7,
      lastUpdated: benchmark.value.asOf,
      maxAgeDays: 7,
      minAnnualDeltaCents: 10_000,
    });

    const policy = buildTypedRecordProofPolicy(benchmark, {
      adapterContractHash: audit.contractHash,
    });
    expect(policy.errors).toEqual([]);
    expect(policy.requiredAssertions.every((assertion) =>
      !assertion.fieldPath.startsWith("/decisionControls/"))).toBe(true);

    const changed = structuredClone(benchmark);
    changed.value.decisionControls.minAnnualDeltaCents = 100_000;
    const changedPolicy = buildTypedRecordProofPolicy(changed, {
      adapterContractHash: audit.contractHash,
    });
    expect(changedPolicy.proofTargetHash).not.toBe(policy.proofTargetHash);
  });
});
