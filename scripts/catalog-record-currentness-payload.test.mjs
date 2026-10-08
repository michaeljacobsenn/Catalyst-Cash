import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

import {
  DECISION_SECTION_SURFACES,
  hashCatalogValue,
  validateRecordCurrentnessPayload,
} from "../shared/recordCurrentness.js";
import { FINANCIAL_POLICY_CATALOG } from "../shared/financialPolicy.js";
import {
  FINANCIAL_SAFETY_SUPPORT_RESOURCES,
} from "../shared/financialSafetySupportResources.js";
import {
  buildCatalogRecordEvidence,
  hashCatalogRecordEvidenceState,
} from "./catalog-record-evidence.mjs";
import { buildRecordCurrentnessPayload } from "./catalog-record-currentness-payload.mjs";

import { adoptedSupersessionTotals } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The welcome-bonus selector keeps every retired id as a tombstone, so its
// record count grows by exactly the adopted replacement identities.
const WELCOME_BONUS_RECORD_COUNT = 138 + adoptedSupersessionTotals({ root: ROOT }).replacementRecordCount;
const GENERATED_AT = "2026-07-28T04:00:00.000Z";
const EARLIEST_EXPIRY = "2026-07-28T18:00:00.000Z";
const DEFAULT_EXPIRY = "2026-07-29T03:00:00.000Z";
const HASH_C = "c".repeat(64);
const HASH_D = "d".repeat(64);
let BASE_CATALOG;
let BASE_EVIDENCE;

beforeAll(async () => {
  BASE_CATALOG = JSON.parse(
    fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"),
  );
  BASE_CATALOG.FINANCIAL_POLICY_CATALOG = structuredClone(FINANCIAL_POLICY_CATALOG);
  BASE_CATALOG.FINANCIAL_SAFETY_SUPPORT_RESOURCES = structuredClone(
    FINANCIAL_SAFETY_SUPPORT_RESOURCES,
  );
  BASE_EVIDENCE = await buildCatalogRecordEvidence({
    root: ROOT,
    asOf: GENERATED_AT,
  });
  expect(BASE_EVIDENCE.errors).toEqual([]);
});

function catalogFixture() {
  return structuredClone(BASE_CATALOG);
}

function evidenceFixture() {
  return structuredClone(BASE_EVIDENCE);
}

function updateEvidenceRowsHash(evidence) {
  evidence.evidenceRowsHash = hashCatalogRecordEvidenceState({
    generatedAt: evidence.generatedAt,
    rows: evidence.rows,
  });
}

function markExternalSurfaceVerified(evidence, surfaceId) {
  const rows = evidence.rows.filter((row) => row.surfaceId === surfaceId);
  if (rows.length === 0) throw new Error("missing real evidence rows for " + surfaceId);
  rows.forEach((row) => {
    row.state = "VERIFIED";
    row.reasonCodes = [];
    row.servingDisposition = "RECEIPT_BACKED";
    row.evidence = [{ expiresAt: DEFAULT_EXPIRY }];
  });
  const summary = evidence.surfaceSummaries.find((row) => row.surfaceId === surfaceId);
  summary.verified = rows.length;
  summary.evidenceDebt = 0;
  summary.inaccessible = 0;
  summary.rawBreadthPercent = 100;
  summary.fullyCurrent = true;
  updateEvidenceRowsHash(evidence);
}

function markNonExternalSurfaceCurrent(evidence, surfaceId, maintainedValueHash) {
  const summary = evidence.nonExternalMaintenance.surfaces
    .find((row) => row.surfaceId === surfaceId);
  summary.current = true;
  summary.state = "CURRENT";
  summary.receiptHash = HASH_C;
  summary.maintainedValueHash = maintainedValueHash;
  summary.expiresAt = EARLIEST_EXPIRY;
  summary.errors = [];
}

async function build(overrides = {}) {
  return buildRecordCurrentnessPayload({
    catalog: catalogFixture(),
    evidence: evidenceFixture(),
    releaseId: "record-currentness-release-test",
    appSnapshotCommit: "e".repeat(40),
    generatedAt: GENERATED_AT,
    ...overrides,
  });
}

function section(payload, payloadKey) {
  return payload.sections.find((row) => row.payloadKey === payloadKey);
}

describe("record-currentness release payload builder", () => {
  it("binds a real multi-surface rewards payload one-to-one to all 341 current evidence rows", async () => {
    const catalog = catalogFixture();
    const evidence = evidenceFixture();
    markExternalSurfaceVerified(evidence, "REWARDS_CATALOG");
    markExternalSurfaceVerified(evidence, "ROTATING_CATEGORIES");
    const payload = await build({ catalog, evidence });

    expect(validateRecordCurrentnessPayload(payload, {
      now: new Date(GENERATED_AT),
    })).toEqual([]);
    expect(payload.sections.map((row) => row.payloadKey))
      .toEqual(Object.keys(DECISION_SECTION_SURFACES).sort());
    expect(section(payload, "REWARDS_CATALOG")).toMatchObject({
      payloadPresent: true,
      payloadValueHash: await hashCatalogValue(catalog.REWARDS_CATALOG),
      receiptBackedRecordCount: 341,
      recordDenominator: 341,
      withheldRecordCount: 0,
      current: true,
      surfaceStates: [
        { surfaceId: "REWARDS_CATALOG", verifiedRecords: 324, recordDenominator: 324, current: true },
        { surfaceId: "ROTATING_CATEGORIES", verifiedRecords: 17, recordDenominator: 17, current: true },
      ],
    });
    expect(section(payload, "REWARDS_CATALOG").surfaceStates
      .every((state) => state.evidenceHash !== null)).toBe(true);
    expect(payload.expiresAt).toBe(DEFAULT_EXPIRY);
  });

  it("withholds the full section when the decision payload is absent", async () => {
    const catalog = catalogFixture();
    const evidence = evidenceFixture();
    markExternalSurfaceVerified(evidence, "REWARDS_CATALOG");
    markExternalSurfaceVerified(evidence, "ROTATING_CATEGORIES");
    delete catalog.REWARDS_CATALOG;
    const payload = await build({ catalog, evidence });

    expect(section(payload, "REWARDS_CATALOG")).toMatchObject({
      payloadPresent: false,
      payloadValueHash: null,
      receiptBackedRecordCount: 0,
      recordDenominator: 341,
      withheldRecordCount: 341,
      current: false,
    });
  });

  it("withholds every record after one served value drifts from receipt-backed evidence", async () => {
    const catalog = catalogFixture();
    const evidence = evidenceFixture();
    markExternalSurfaceVerified(evidence, "REWARDS_CATALOG");
    markExternalSurfaceVerified(evidence, "ROTATING_CATEGORIES");
    const cardKey = Object.keys(catalog.REWARDS_CATALOG)
      .find((key) => catalog.REWARDS_CATALOG[key]?.abstract !== true);
    catalog.REWARDS_CATALOG[cardKey].annualFee = 987654;
    const payload = await build({ catalog, evidence });

    expect(section(payload, "REWARDS_CATALOG")).toMatchObject({
      receiptBackedRecordCount: 0,
      recordDenominator: 341,
      withheldRecordCount: 341,
      current: false,
      surfaceStates: [
        { surfaceId: "REWARDS_CATALOG", verifiedRecords: 0, current: false, evidenceHash: null },
        { surfaceId: "ROTATING_CATEGORIES", verifiedRecords: 0, current: false, evidenceHash: null },
      ],
    });
  });

  it("preserves exact partial evidence debt when payload records reconcile", async () => {
    const catalog = catalogFixture();
    const evidence = evidenceFixture();
    markExternalSurfaceVerified(evidence, "REWARDS_CATALOG");
    markExternalSurfaceVerified(evidence, "ROTATING_CATEGORIES");
    const row = evidence.rows.find((candidate) => candidate.surfaceId === "REWARDS_CATALOG");
    row.state = "EVIDENCE_DEBT";
    row.reasonCodes = ["RECEIPT_MISSING"];
    row.servingDisposition = "WITHHOLD";
    row.evidence = [];
    const summary = evidence.surfaceSummaries.find((candidate) =>
      candidate.surfaceId === "REWARDS_CATALOG");
    summary.verified -= 1;
    summary.evidenceDebt = 1;
    summary.rawBreadthPercent = Number(((summary.verified / summary.denominator) * 100).toFixed(2));
    summary.fullyCurrent = false;
    updateEvidenceRowsHash(evidence);

    const payload = await build({ catalog, evidence });
    expect(section(payload, "REWARDS_CATALOG")).toMatchObject({
      receiptBackedRecordCount: 340,
      recordDenominator: 341,
      withheldRecordCount: 1,
      current: false,
      surfaceStates: [
        { surfaceId: "REWARDS_CATALOG", verifiedRecords: 323, current: false },
        { surfaceId: "ROTATING_CATEGORIES", verifiedRecords: 17, current: true },
      ],
    });
  });

  it.each([
    ["expired", "2026-07-28T03:59:59.999Z"],
    ["equal-to-generation", GENERATED_AT],
  ])("does not convert %s external evidence into a fresh authorization", async (_label, expiresAt) => {
    const catalog = catalogFixture();
    const evidence = evidenceFixture();
    markExternalSurfaceVerified(evidence, "REWARDS_CATALOG");
    markExternalSurfaceVerified(evidence, "ROTATING_CATEGORIES");
    evidence.rows
      .filter((row) =>
        row.surfaceId === "REWARDS_CATALOG"
        || row.surfaceId === "ROTATING_CATEGORIES")
      .forEach((row) => {
        row.evidence[0].expiresAt = expiresAt;
      });
    updateEvidenceRowsHash(evidence);

    const payload = await build({ catalog, evidence });
    expect(section(payload, "REWARDS_CATALOG")).toMatchObject({
      receiptBackedRecordCount: 0,
      recordDenominator: 341,
      withheldRecordCount: 341,
      current: false,
      surfaceStates: [
        { surfaceId: "REWARDS_CATALOG", verifiedRecords: 0, current: false, evidenceHash: null },
        { surfaceId: "ROTATING_CATEGORIES", verifiedRecords: 0, current: false, evidenceHash: null },
      ],
    });
  });

  it("rejects an evidence artifact replayed into a later currentness generation", async () => {
    const evidence = evidenceFixture();
    await expect(build({
      evidence,
      generatedAt: "2026-07-28T05:00:00.000Z",
    })).rejects.toThrow(
      "record evidence generatedAt must match currentness generatedAt",
    );
  });

  it("rejects generation timestamp tampering that is not bound to the evidence state", async () => {
    const evidence = evidenceFixture();
    evidence.generatedAt = "2026-07-28T05:00:00.000Z";
    await expect(build({
      evidence,
      generatedAt: evidence.generatedAt,
    })).rejects.toThrow("RECORD_EVIDENCE_ROWS_HASH_MISMATCH");
  });

  it("keeps incomplete real financial-policy and tombstone payload contracts uncurrent", async () => {
    const catalog = catalogFixture();
    const evidence = evidenceFixture();
    for (const surfaceId of [
      "RETIREMENT_AND_PUBLIC_BENEFIT_POLICY",
      "TAX_POLICY_TABLES",
      "PUBLIC_WELCOME_BONUSES",
    ]) markExternalSurfaceVerified(evidence, surfaceId);

    const payload = await build({ catalog, evidence });
    expect(section(payload, "FINANCIAL_POLICY_CATALOG")).toMatchObject({
      receiptBackedRecordCount: 0,
      recordDenominator: 73,
      withheldRecordCount: 73,
      current: false,
    });
    expect(section(payload, "PUBLIC_WELCOME_BONUSES")).toMatchObject({
      receiptBackedRecordCount: 0,
      recordDenominator: WELCOME_BONUS_RECORD_COUNT,
      withheldRecordCount: WELCOME_BONUS_RECORD_COUNT,
      current: false,
    });
  });

  it("requires a non-external maintenance receipt to approve the exact served payload hash", async () => {
    const catalog = catalogFixture();
    const evidence = evidenceFixture();
    const approvedHash = await hashCatalogValue(catalog.NEGOTIATION_TEMPLATES);
    markNonExternalSurfaceCurrent(evidence, "NEGOTIATION_TEMPLATES", approvedHash);
    const approved = await build({ catalog, evidence });
    expect(section(approved, "NEGOTIATION_TEMPLATES")).toMatchObject({
      current: true,
      surfaceStates: [{ current: true, evidenceHash: expect.any(String) }],
    });
    expect(section(approved, "NEGOTIATION_TEMPLATES").surfaceStates[0].evidenceHash)
      .not.toBe(HASH_C);

    const changedCatalog = structuredClone(catalog);
    changedCatalog.NEGOTIATION_TEMPLATES.push({ id: "unapproved-template" });
    const changed = await build({ catalog: changedCatalog, evidence });
    expect(section(changed, "NEGOTIATION_TEMPLATES")).toMatchObject({
      current: false,
      surfaceStates: [{ current: false, evidenceHash: null }],
    });

    const unboundEvidence = evidenceFixture();
    markNonExternalSurfaceCurrent(unboundEvidence, "NEGOTIATION_TEMPLATES", HASH_D);
    const unbound = await build({ catalog, evidence: unboundEvidence });
    expect(section(unbound, "NEGOTIATION_TEMPLATES").current).toBe(false);
  });

  it("rejects evidence contract errors and summary-to-row drift", async () => {
    const invalidContract = evidenceFixture();
    invalidContract.errors = ["SURFACE_CLOSURE_INVALID"];
    await expect(build({ evidence: invalidContract }))
      .rejects.toThrow("record evidence contract errors must be empty");

    const drifted = evidenceFixture();
    drifted.surfaceSummaries.find((row) => row.surfaceId === "LOYALTY_PROGRAMS")
      .denominator += 1;
    await expect(build({ evidence: drifted }))
      .rejects.toThrow("RECORD_EVIDENCE_SURFACE_SUMMARY_MISMATCH:LOYALTY_PROGRAMS");

    const hashDrifted = evidenceFixture();
    hashDrifted.rows[0].recordValueHash = HASH_D;
    await expect(build({ evidence: hashDrifted }))
      .rejects.toThrow("RECORD_EVIDENCE_ROWS_HASH_MISMATCH");
  });

  it("rejects a malformed release identity or lifecycle instead of emitting an unsigned claim", async () => {
    await expect(build({ appSnapshotCommit: "not-a-commit" }))
      .rejects.toThrow("record currentness payload invalid");
    await expect(build({ generatedAt: "not-a-timestamp" }))
      .rejects.toThrow("generatedAt must be a canonical ISO timestamp");
  });
});
