import fs from "node:fs";
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { restrictedProgramCurrencyMismatch } from "./generate-rewards-evidence-receipt.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { buildCurrentPilotTestPlan, currentPilotTestCohort, retainedPilotSourceSelections } from "./test-helpers/current-pilot-test-cohort.mjs";

const AT = "2026-10-08T12:00:00.000Z";
const key = row => row.surfaceId + "\0" + row.recordId;
const bytes = () => fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url));
const digest = data => createHash("sha256").update(data).digest("hex");
let current, projected;
beforeAll(async () => {
  current = await buildCatalogRecordWatchPlan({ generatedAt: AT });
  projected = await buildCurrentPilotTestPlan({ generatedAt: AT, hashJson: sha256Canonical });
});

describe("the explicitly disposable current341 pilot test plan", () => {
  it("preserves every current record and complete pinned facts while the original339 manifest still refuses", () => {
    const before = digest(bytes());
    expect(projected.recordCount).toBe(341);
    const expected = current.records.filter(row => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId));
    expect(projected.records.map(key).sort()).toEqual(expected.map(key).sort());
    for (const row of projected.records) {
      const original = expected.find(candidate => key(candidate) === key(row));
      for (const field of ["recordValueHash", "proofTargetHash", "adapterId", "adapterContractHash", "sourceAuthority", "freshnessSlaDays", "requiredAssertions"]) {
        expect(JSON.stringify(row[field]), key(row) + " " + field).toBe(JSON.stringify(original[field]));
      }
    }
    expect(() => projectPilotRecordWatchPlan({ appPlan: current,
      cohort: pilotCohortFromManifest(retainedPilotSourceSelections()), generatedAt: AT, hashJson: sha256Canonical }))
      .toThrow("PILOT_COHORT_RECORD_DRIFTED");
    expect(digest(bytes())).toBe(before);
  });

  it("gives only the ten explicit TEST source selections descriptors, keeps both Q4 additions unavailable and confers no guidance authority", () => {
    const ids = new Set(currentPilotTestCohort(current).map(key));
    expect(ids.size).toBe(10);
    expect(projected.records.filter(row => row.deterministicExtractionEligible).map(key).sort()).toEqual([...ids].sort());
    for (const row of projected.records) expect(row.automaticMonetaryGuidanceEligible).toBe(false);
    const additions = projected.records.filter(row => row.surfaceId === "ROTATING_CATEGORIES" && row.recordId.endsWith(":2026-Q4")
      && ["rotating:chase-freedom:2026-Q4", "rotating:chase-freedom-flex:2026-Q4"].includes(row.recordId));
    expect(additions).toHaveLength(2);
    expect(additions.every(row => !row.deterministicExtractionEligible && row.evidenceDebtReasonCodes.length > 0)).toBe(true);
  });

  it("keeps the production compiler's independent currency guard effective after adopting restricted tokens", () => {
    const catalog = JSON.parse(fs.readFileSync(new URL("../public/data/catalog.json", import.meta.url))).REWARDS_CATALOG;
    for (const [card, token] of [["T-Mobile Visa", "TMOBILE_REWARDS"], ["L.L.Bean Mastercard", "LLBEAN_BEAN_BUCKS"]]) {
      expect(catalog[card].currency).toBe(token);
      expect(restrictedProgramCurrencyMismatch(catalog[card], [card])).toBeNull();
      expect(restrictedProgramCurrencyMismatch({ ...catalog[card], currency: "CASH" }, [card])).toBe(token);
      expect(restrictedProgramCurrencyMismatch({ ...catalog[card], currency: "CASH" }, ["synthetic-variant", card])).toBe(token);
    }
  });

  it("refuses tampered plan bytes before deriving a TEST cohort", () => {
    const altered = structuredClone(current);
    altered.records[0].recordValueHash = "0".repeat(64);
    expect(() => currentPilotTestCohort(altered)).toThrow();
  });
});
