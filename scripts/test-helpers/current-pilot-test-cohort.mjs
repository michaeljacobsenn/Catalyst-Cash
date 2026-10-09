// Disposable current341 TEST plan only. The retained339 manifest supplies source identities;
// its old value/adapter/proof pins remain unchanged and still refuse against current341.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { buildCatalogRecordWatchPlan, validateCatalogRecordWatchPlan } from "../catalog-record-watch-plan.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "../freshness-pilot-plan-projection.mjs";

const MANIFEST_DIGEST = "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a";
const PINNED = ["adapterId", "adapterContractHash", "sourceAuthority", "freshnessSlaDays", "requiredAssertions"];
const ADDITIONS = ["rotating:chase-freedom-flex:2026-Q4", "rotating:chase-freedom:2026-Q4"];
const key = row => row.surfaceId + "\0" + row.recordId;
const fail = code => { throw new TypeError("CURRENT_PILOT_TEST_" + code); };

export function retainedPilotSourceSelections() {
  const bytes = fs.readFileSync(new URL("../../catalog/option-b-pilot-manifest.json", import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== MANIFEST_DIGEST) fail("RETAINED_MANIFEST_BYTES");
  const manifest = JSON.parse(bytes);
  if (manifest.policy.globalRecordDenominator !== 339 || manifest.selectedRecords.length !== 10
    || manifest.operationallyReady !== false) fail("RETAINED_MANIFEST_SCOPE");
  return manifest;
}

export function currentPilotTestCohort(appPlan) {
  validateCatalogRecordWatchPlan(appPlan);
  const records = appPlan.records.filter(row => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId));
  const rotating = records.filter(row => row.surfaceId === "ROTATING_CATEGORIES");
  if (records.length !== 341 || rotating.length !== 17 || !ADDITIONS.every(id => rotating.some(row => row.recordId === id))) {
    fail("CURRENT_FULL_INVENTORY");
  }
  const selected = retainedPilotSourceSelections().selectedRecords;
  const cohort = selected.map(sourceSelection => {
    const record = records.find(row => key(row) === key(sourceSelection));
    if (!record || !record.sourceCandidates.some(source => source.url === sourceSelection.sourceUrl)) {
      fail("CURRENT_SOURCE_NOT_IN_PLAN");
    }
    return {
      surfaceId: record.surfaceId, recordId: record.recordId,
      recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
      sourceUrl: sourceSelection.sourceUrl,
      pinned: Object.fromEntries(PINNED.map(field => [field, structuredClone(record[field])])),
    };
  });
  if (new Set(cohort.map(key)).size !== 10) fail("DISTINCT_SOURCE_SELECTIONS");
  return cohort;
}

export async function buildCurrentPilotTestPlan({ generatedAt, hashJson }) {
  const appPlan = await buildCatalogRecordWatchPlan({ generatedAt });
  const cohort = currentPilotTestCohort(appPlan);
  // Keep the production drift refusal visible; this TEST fixture is not a manifest regeneration.
  let refused = false;
  try {
    projectPilotRecordWatchPlan({ appPlan, cohort: pilotCohortFromManifest(retainedPilotSourceSelections()), generatedAt, hashJson });
  } catch (error) {
    if (error.code !== "PILOT_COHORT_RECORD_DRIFTED") throw error;
    refused = true;
  }
  if (!refused) fail("HISTORICAL_MANIFEST_MUST_REFUSE");
  const result = projectPilotRecordWatchPlan({ appPlan, cohort, hashJson, generatedAt });
  if (result.plan.recordCount !== 341 || result.plan.records.some(row => !recordsMatch(appPlan, row))) {
    fail("CURRENT_FIELDS_DRIFTED");
  }
  return result.plan;
}

function recordsMatch(appPlan, row) {
  const original = appPlan.records.find(candidate => key(candidate) === key(row));
  return original && ["recordValueHash", "proofTargetHash", ...PINNED].every(field =>
    JSON.stringify(row[field]) === JSON.stringify(original[field]));
}
