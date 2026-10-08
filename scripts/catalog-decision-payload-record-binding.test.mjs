import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

import { DECISION_SECTION_SURFACES } from "../shared/recordCurrentness.js";
import { FINANCIAL_POLICY_CATALOG } from "../shared/financialPolicy.js";
import {
  buildCatalogRecordEvidence,
} from "./catalog-record-evidence.mjs";
import {
  deriveDecisionPayloadRecords,
  reconcileDecisionPayloadRecords,
  reconcileDerivedDecisionRecords,
} from "./catalog-decision-payload-record-binding.mjs";

import { adoptedSupersessionTotals } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The welcome-bonus selector keeps every retired id as a tombstone, so its
// record count grows by exactly the adopted replacement identities.
const WELCOME_BONUS_RECORD_COUNT = 138 + adoptedSupersessionTotals({ root: ROOT }).replacementRecordCount;
const AS_OF = "2026-07-28T04:00:00.000Z";
let CATALOG;
let EVIDENCE;

beforeAll(async () => {
  CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
  CATALOG.FINANCIAL_POLICY_CATALOG = structuredClone(FINANCIAL_POLICY_CATALOG);
  EVIDENCE = await buildCatalogRecordEvidence({ root: ROOT, asOf: AS_OF });
  expect(EVIDENCE.errors).toEqual([]);
});

function reconcile(payloadKey, payloadValue = CATALOG[payloadKey]) {
  return reconcileDecisionPayloadRecords({
    payloadKey,
    payloadValue,
    descriptors: DECISION_SECTION_SURFACES[payloadKey],
    evidenceRows: EVIDENCE.rows,
  });
}

describe("typed decision-payload record binding", () => {
  it("derives exact real census identities and values for closed payload contracts", () => {
    expect(reconcile("CANCELLATION_LINKS")).toMatchObject({
      exact: true,
      surfaceBindings: { CANCELLATION_LINKS: { expectedRecordCount: 202, payloadRecordCount: 202 } },
    });
    expect(reconcile("IDLE_CASH_RATE_POLICY")).toMatchObject({
      exact: true,
      surfaceBindings: { IDLE_CASH_RATE_POLICY: { expectedRecordCount: 2, payloadRecordCount: 2 } },
    });
    expect(reconcile("REWARDS_CATALOG")).toMatchObject({
      exact: true,
      surfaceBindings: {
        REWARDS_CATALOG: { expectedRecordCount: 324, payloadRecordCount: 324 },
        ROTATING_CATEGORIES: { expectedRecordCount: 17, payloadRecordCount: 17 },
      },
    });
  });

  it("rejects extra, missing, duplicate, drifted, and wrong-surface rows", () => {
    const derived = deriveDecisionPayloadRecords("REWARDS_CATALOG", CATALOG.REWARDS_CATALOG);
    expect(derived.errors).toEqual([]);
    const base = {
      payloadKey: "REWARDS_CATALOG",
      descriptors: DECISION_SECTION_SURFACES.REWARDS_CATALOG,
      evidenceRows: EVIDENCE.rows,
    };

    const missing = reconcileDerivedDecisionRecords({
      ...base,
      derivedRecords: derived.records.slice(1),
    });
    expect(missing.errors.some((error) => error.includes("PAYLOAD_RECORDS_MISSING:1"))).toBe(true);

    const extra = reconcileDerivedDecisionRecords({
      ...base,
      derivedRecords: [...derived.records, {
        ...derived.records[0],
        recordId: derived.records[0].recordId + ":extra",
      }],
    });
    expect(extra.errors.some((error) => error.includes("PAYLOAD_RECORDS_EXTRA:1"))).toBe(true);

    const duplicate = reconcileDerivedDecisionRecords({
      ...base,
      derivedRecords: [...derived.records, derived.records[0]],
    });
    expect(duplicate.errors).toContain("REWARDS_CATALOG:DUPLICATE_PAYLOAD_RECORD");

    const driftedRows = structuredClone(derived.records);
    driftedRows[0].recordValueHash = "f".repeat(64);
    const drifted = reconcileDerivedDecisionRecords({ ...base, derivedRecords: driftedRows });
    expect(drifted.errors.some((error) => error.includes("PAYLOAD_RECORD_VALUES_DRIFTED:1")))
      .toBe(true);

    const wrongSurfaceRows = structuredClone(derived.records);
    wrongSurfaceRows[0].surfaceId = "PUBLIC_OFFERS";
    const wrongSurface = reconcileDerivedDecisionRecords({
      ...base,
      derivedRecords: wrongSurfaceRows,
    });
    expect(wrongSurface.errors).toContain(
      "REWARDS_CATALOG:WRONG_SURFACE_MAPPING:PUBLIC_OFFERS",
    );
  });

  it("fails the whole multi-surface section if its rotating sub-surface loses closure", () => {
    const catalog = structuredClone(CATALOG.REWARDS_CATALOG);
    const cardKey = Object.keys(catalog).find((key) => catalog[key]?.rotatingCalendar);
    delete catalog[cardKey].rotatingCalendar;
    const result = reconcile("REWARDS_CATALOG", catalog);
    expect(result.exact).toBe(false);
    expect(result.surfaceBindings.REWARDS_CATALOG.exact).toBe(true);
    expect(result.surfaceBindings.ROTATING_CATEGORIES.exact).toBe(false);
    expect(result.errors.some((error) =>
      error.includes("ROTATING_CATEGORIES:PAYLOAD_RECORDS_MISSING"))).toBe(true);
  });

  it("exposes current payload-contract gaps instead of treating evidence as payload closure", () => {
    expect(reconcile("FINANCIAL_POLICY_CATALOG")).toMatchObject({
      exact: false,
      surfaceBindings: {
        RETIREMENT_AND_PUBLIC_BENEFIT_POLICY: { exact: true, payloadRecordCount: 3 },
        TAX_POLICY_TABLES: { exact: false, expectedRecordCount: 70, payloadRecordCount: 3 },
      },
    });
    expect(reconcile("PUBLIC_WELCOME_BONUSES")).toMatchObject({
      exact: false,
      surfaceBindings: {
        PUBLIC_WELCOME_BONUSES: { expectedRecordCount: WELCOME_BONUS_RECORD_COUNT, payloadRecordCount: 134 },
      },
    });
  });

  it("binds inherited template rates into each concrete rewards record without adding template rows", () => {
    const catalog = structuredClone(CATALOG.REWARDS_CATALOG);
    const templateKey = Object.keys(catalog).find((key) =>
      catalog[key]?.abstract === true && catalog[key]?.dining != null);
    const inheritingCards = Object.entries(catalog).filter(([, rules]) =>
      rules?.variantOf === templateKey);
    expect(templateKey).toBeTruthy();
    expect(inheritingCards.length).toBeGreaterThan(0);

    catalog[templateKey].dining = 99;
    const result = reconcile("REWARDS_CATALOG", catalog);

    expect(result.exact).toBe(false);
    expect(result.surfaceBindings.REWARDS_CATALOG).toMatchObject({
      expectedRecordCount: 324,
      payloadRecordCount: 324,
      exact: false,
    });
    expect(result.errors).toContain(
      `REWARDS_CATALOG:REWARDS_CATALOG:PAYLOAD_RECORD_VALUES_DRIFTED:${inheritingCards.length}`,
    );
  });

  it.each([
    ["lastUpdated", "2026-07-23"],
    ["maxAgeDays", 8],
    ["accountEvidenceMaxAgeDays", 8],
    ["minAnnualDeltaCents", 100_000],
  ])("binds idle-cash decision control %s without inflating its two-record denominator",
    (field, changedValue) => {
      const policy = structuredClone(CATALOG.IDLE_CASH_RATE_POLICY);
      policy[field] = changedValue;

      const result = reconcile("IDLE_CASH_RATE_POLICY", policy);

      expect(result.exact).toBe(false);
      expect(result.surfaceBindings.IDLE_CASH_RATE_POLICY).toMatchObject({
        expectedRecordCount: 2,
        payloadRecordCount: 2,
        exact: false,
      });
      expect(result.errors).toContain(
        "IDLE_CASH_RATE_POLICY:IDLE_CASH_RATE_POLICY:PAYLOAD_RECORD_VALUES_DRIFTED:1",
      );
    });
});
