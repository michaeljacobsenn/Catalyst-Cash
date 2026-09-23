// The L3b plan projection and bootstrap release, over the REAL inputs: the catalog plan built in
// this checkout and the committed pilot manifest. The oracles are the accepted runtime's own plan
// validator (run by the fixture on the plan it registers) and its own record-release reader (the
// empty-closure verification). The end-to-end registration of this bootstrap into a pilot state
// root, and a day run against it, is qualified in the exact lane
// (`freshness-pilot-environment-entry.node-test.mjs` via `scoped-native-anchor.mjs`).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { createDisposableNativeRewards } from "./test-helpers/disposable-native-rewards.mjs";
import { verifyRecordReleaseCandidate } from "./freshness-record-release-candidate.mjs";
import { writePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";
import { PILOT_GUIDANCE_CONTRACT_VERSION, buildPilotBootstrapRecordRelease, pilotGuidance } from "./freshness-pilot-bootstrap.mjs";
import {
  PILOT_IDENTITY_POLICY, PILOT_PLAN_SURFACES, pilotCohortFromManifest, pilotIdentityPolicyHash, projectPilotRecordWatchPlan,
} from "./freshness-pilot-plan-projection.mjs";

const NOW = new Date(Date.now() - 60_000).toISOString();
const SNAPSHOT = "e".repeat(39) + "7";
const MANIFEST = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url), "utf8"));
const key = (row) => row.surfaceId + "\u0000" + row.recordId;
let tmp, f, appPlan, appPlanBytes, hashJson, reconciliationVersion, built;

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-plan-projection-")));
  appPlan = await buildCatalogRecordWatchPlan({ generatedAt: NOW });
  appPlanBytes = JSON.stringify(appPlan);
  // The fixture registers whatever plan its factory returns, after running the accepted
  // runtime's own `validateCatalogRecordWatchPlan` over it — so creating it at all is the
  // runtime's acceptance of the projected plan.
  f = await createDisposableNativeRewards({ now: NOW, snapshot: SNAPSHOT, parent: tmp,
    selected: MANIFEST.selectedRecords.map((row) => row.recordId),
    planFactory: async ({ hashJson: runtimeHash }) => {
      hashJson = runtimeHash;
      return projectPilotRecordWatchPlan({ appPlan, cohort: pilotCohortFromManifest(MANIFEST), hashJson: runtimeHash, generatedAt: NOW }).plan;
    } });
  reconciliationVersion = (await f.native("lib/record-denominator-reconciliation.mjs")).RECORD_DENOMINATOR_RECONCILIATION_VERSION;
  built = buildPilotBootstrapRecordRelease({ appPlan, manifest: MANIFEST, appSnapshotCommit: SNAPSHOT, generatedAt: NOW,
    hashJson, reconciliationVersion });
}, 180_000);

afterAll(() => {
  f?.cleanup();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const project = (overrides = {}) => projectPilotRecordWatchPlan({ appPlan, cohort: pilotCohortFromManifest(MANIFEST), hashJson,
  generatedAt: NOW, ...overrides });
const refuses = (thunk, code) => {
  try { thunk(); } catch (error) { expect(error.code, error.message).toBe(code); return; }
  throw new Error("expected refusal " + code);
};

describe("the pilot plan, projected from the real catalog plan", () => {
  it("keeps every record of both surfaces, carries identity, values, sources and debt, and the runtime registers it", () => {
    const { plan, projection } = project();
    const scoped = appPlan.records.filter((record) => PILOT_PLAN_SURFACES.includes(record.surfaceId));
    expect(f.plan.planCanonicalHash).toBe(plan.planCanonicalHash);
    expect(plan.schemaVersion).toBe(2);
    expect(plan.recordCount).toBe(scoped.length);
    expect(plan.surfaceSummaries.map((surface) => [surface.surfaceId, surface.recordDenominator]))
      .toEqual(PILOT_PLAN_SURFACES.map((surfaceId) => [surfaceId, scoped.filter((record) => record.surfaceId === surfaceId).length]));
    const byKey = new Map(plan.records.map((record) => [key(record), record]));
    for (const app of scoped) {
      const record = byKey.get(key(app));
      expect(record, key(app)).toBeTruthy();
      for (const field of ["recordValueHash", "proofTargetHash", "adapterId", "adapterContractHash", "sourceAuthority", "freshnessSlaDays"]) {
        expect(record[field], `${key(app)}.${field}`).toEqual(app[field]);
      }
      expect(record.requiredAssertions).toEqual(app.requiredAssertions);
      expect(record.sourceCandidates.map((source) => source.url)).toEqual(app.sourceCandidates.map((source) => source.url).sort());
      // The catalog's own debt is never dropped.
      for (const code of app.evidenceDebtReasonCodes) expect(record.evidenceDebtReasonCodes).toContain(code);
      expect(record.recordIdentity.canonicalEntityId).toBe(app.surfaceId + ":" + app.recordId);
      expect(record.recordIdentity.identityPolicyHash).toBe(pilotIdentityPolicyHash(PILOT_IDENTITY_POLICY, hashJson));
    }
    // Exactly the manifest's records are extractable, each through its manifest source.
    const ready = plan.records.filter((record) => record.deterministicExtractionEligible);
    expect(ready.map(key).sort()).toEqual(MANIFEST.selectedRecords.map(key).sort());
    for (const record of ready) {
      const selected = MANIFEST.selectedRecords.find((row) => key(row) === key(record));
      expect(record.sourceCandidates.filter((source) => source.descriptorAvailable).map((source) => source.url)).toEqual([selected.sourceUrl]);
      expect(record.evidenceDebtReasonCodes).toEqual(["RECEIPT_MISSING"]);
    }
    // Every other record says why it is not extractable in the pilot, and the accounting adds up.
    const discovery = scoped.filter((record) => record.sourceCandidates.length === 0).length;
    expect(plan.counts.sourceDiscoveryDebtCount).toBe(discovery);
    expect(plan.counts.sourceDescriptorDebtRecordCount).toBe(scoped.length - discovery - ready.length);
    expect(Object.values(projection.transitions).reduce((sum, count) => sum + count, 0)).toBe(scoped.length);
    const carried = plan.records.find((record) => record.evidenceDebtReasonCodes.includes("EMBEDDED_EVIDENCE_STATUS_NOT_VERIFIED"));
    if (scoped.some((record) => record.evidenceDebtReasonCodes.includes("EMBEDDED_EVIDENCE_STATUS_NOT_VERIFIED"))) {
      expect(carried.evidenceDebtReasonCodes).toContain("SOURCE_DESCRIPTOR_REQUIRED");
    }
  });

  it("is deterministic, independent of the catalog plan's record order, and leaves the catalog plan untouched", () => {
    const first = project().plan;
    expect(project().plan).toEqual(first);
    expect(project({ appPlan: { ...appPlan, records: [...appPlan.records].reverse() } }).plan).toEqual(first);
    expect(JSON.stringify(appPlan)).toBe(appPlanBytes);
  });

  it("gives the pilot descriptor to the manifest's source only, even when the catalog lists another for that record", () => {
    const selected = MANIFEST.selectedRecords[0];
    const extra = { url: "https://aaa.example.com/second-source", hostname: "aaa.example.com" };
    const widened = { ...appPlan, records: appPlan.records.map((record) => key(record) === key(selected)
      ? { ...record, sourceCandidates: [...record.sourceCandidates, extra] } : record) };
    const record = project({ appPlan: widened }).plan.records.find((row) => key(row) === key(selected));
    expect(record.sourceCandidates.map((source) => [source.url, source.descriptorAvailable]))
      .toEqual([[extra.url, false], [selected.sourceUrl, true]]);
    expect(record.deterministicExtractionEligible).toBe(true);
  });

  it("refuses inputs that would silently change what the pilot proves", () => {
    const manifest = structuredClone(MANIFEST);
    manifest.selectedRecords[0].recordValueHash = "0".repeat(64);
    refuses(() => project({ cohort: pilotCohortFromManifest(manifest) }), "PILOT_COHORT_RECORD_DRIFTED");
    const moved = structuredClone(MANIFEST);
    moved.selectedRecords[0].sourceUrl = "https://www.example.com/not-a-catalog-source";
    refuses(() => project({ cohort: pilotCohortFromManifest(moved) }), "PILOT_COHORT_SOURCE_NOT_IN_CATALOG");
    const absent = structuredClone(MANIFEST);
    absent.selectedRecords[0].recordId = "rewards-card:not-in-the-catalog";
    refuses(() => project({ cohort: pilotCohortFromManifest(absent) }), "PILOT_COHORT_NOT_IN_APP_PLAN");
    refuses(() => project({ identityPolicy: { version: "none", anchorFieldPaths: ["/not-a-field"] } }), "PILOT_IDENTITY_ANCHOR_MISSING");
    const dropped = { ...appPlan, records: appPlan.records.filter((record) => key(record) !== key(appPlan.records.find((row) => row.surfaceId === "ROTATING_CATEGORIES"))) };
    refuses(() => project({ appPlan: dropped }), "PILOT_SURFACE_DENOMINATOR_MISMATCH");
    const renamed = { ...appPlan, records: appPlan.records.map((record) => record.surfaceId === "REWARDS_CATALOG" && record.watchState === "WATCHABLE"
      && !MANIFEST.selectedRecords.some((row) => key(row) === key(record)) ? { ...record, watchState: "SOMETHING_NEW" } : record) };
    refuses(() => project({ appPlan: renamed }), "PILOT_APP_WATCH_STATE_UNKNOWN");
    refuses(() => project({ appPlan: built.plan }), "PILOT_APP_PLAN_INVALID");
  });
});

describe("the bootstrap record release built from it", () => {
  it("is the empty closure the accepted runtime's reader verifies, with the guidance the environment pins", async () => {
    expect(built.plan.planCanonicalHash).toBe(f.plan.planCanonicalHash);
    expect(built.guidance).toEqual(pilotGuidance(hashJson));
    expect(built.guidance.contractVersion).toBe(PILOT_GUIDANCE_CONTRACT_VERSION);
    expect(built.release.manifest.automaticGuidanceControlContractHash).toBe(built.guidance.controlContractHash);
    expect(built.release.manifest.automaticGuidanceEnforcementBundleHash).toBe(built.guidance.enforcementBundleHash);
    expect(built.receipt).toMatchObject({ acquisition: "NONE", signatures: "NONE", planCanonicalHash: built.plan.planCanonicalHash });
    const directory = writePilotScopedRecordRelease(path.join(tmp, "bootstrap"), built.release);
    const verified = await verifyRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: SNAPSHOT, now: new Date().toISOString(),
      priorRuntime: f.runtimeRoot });
    expect(verified).toMatchObject({ proofAuthentication: "EMPTY_CLOSURE_VERIFIED", bundleCanonicalHash: built.release.manifest.bundleCanonicalHash });
  });
});
