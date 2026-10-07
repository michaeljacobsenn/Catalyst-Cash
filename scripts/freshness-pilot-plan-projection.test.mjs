// The L3b plan projection and bootstrap release, over the REAL inputs: the catalog plan built in
// this checkout and the reviewed inactive synthetic binding of the committed pilot manifest. The oracles are the accepted runtime's own plan
// validator (run by the fixture on the plan it registers) and its own record-release reader (the
// empty-closure verification). The end-to-end registration of this bootstrap into a pilot state
// root, and a day run against it, is qualified in the exact lane
// (`freshness-pilot-environment-entry.node-test.mjs` via `scoped-native-anchor.mjs`).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCatalogRecordWatchPlan, validateCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { historicalPilotInventoryPlan } from "./test-helpers/historical-pilot-inventory.mjs";
import { reviewedSyntheticRecordBindings } from "./disposable-governed-tuple.mjs";
import { createDisposableNativeRewards } from "./test-helpers/disposable-native-rewards.mjs";
import { verifyRecordReleaseCandidate } from "./freshness-record-release-candidate.mjs";
import { writePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";
import { PILOT_GUIDANCE_CONTRACT_VERSION, buildPilotBootstrapRecordRelease, pilotGuidance } from "./freshness-pilot-bootstrap.mjs";
import {
  PILOT_IDENTITY_POLICY, PILOT_PLAN_MAX_AGE_MS, PILOT_PLAN_SURFACES, assertPilotPlanUsableAt, pilotCohortFromManifest,
  pilotIdentityPolicyHash, projectPilotRecordWatchPlan,
} from "./freshness-pilot-plan-projection.mjs";

const NOW = new Date(Date.now() - 60_000).toISOString();
const SNAPSHOT = "e".repeat(39) + "7";
const HISTORICAL_BYTES = fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url), "utf8");
const HISTORICAL = JSON.parse(HISTORICAL_BYTES);
const SYNTHETIC = { mode: "LOCAL_SYNTHETIC_PREP", enabled: false, transport: "SYNTHETIC_ONLY", runtimeAI: 0 };
const MANIFEST = { ...structuredClone(HISTORICAL), selectedRecords: reviewedSyntheticRecordBindings(HISTORICAL, SYNTHETIC) };
const key = (row) => row.surfaceId + "\u0000" + row.recordId;
let tmp, f, appPlan, appPlanBytes, hashJson, reconciliationVersion, built;

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-plan-projection-")));
  // This unchanged 339-authority suite regresses the pinned historical roster;
  // historical-pilot-inventory.test.mjs separately proves current 341 refusal.
  appPlan = historicalPilotInventoryPlan(await buildCatalogRecordWatchPlan({ generatedAt: NOW }), validateCatalogRecordWatchPlan);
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
// A hand edit the catalog's own validator catches: one record's debt dropped without its closure.
const withDebt = (plan) => ({ ...plan, records: plan.records.map((record) => record.evidenceDebtReasonCodes.length > 0
  && record === plan.records.find((row) => row.evidenceDebtReasonCodes.length > 0) ? { ...record, evidenceDebtReasonCodes: [] } : record) });
const refuses = (thunk, code) => {
  try { thunk(); } catch (error) { expect(error.code, error.message).toBe(code); return; }
  throw new Error("expected refusal " + code);
};

describe("the pilot plan, projected from the real catalog plan", () => {
  it("refuses the obsolete production selection while the reviewed inactive binding preserves the exact scope", () => {
    refuses(() => project({ cohort: pilotCohortFromManifest(HISTORICAL) }), "PILOT_COHORT_RECORD_DRIFTED");
    expect(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url), "utf8")).toBe(HISTORICAL_BYTES);
    expect(MANIFEST.accounting).toEqual(HISTORICAL.accounting);
    expect(MANIFEST.policy).toEqual(HISTORICAL.policy);
    expect(MANIFEST.sourceGroups).toEqual(HISTORICAL.sourceGroups);
    expect(MANIFEST.selectedRecords.map(row => row.recordId)).toEqual(HISTORICAL.selectedRecords.map(row => row.recordId));
    const changed = [];
    for (const [index, row] of MANIFEST.selectedRecords.entries()) {
      const old = HISTORICAL.selectedRecords[index];
      if (JSON.stringify(row.requiredAssertions) !== JSON.stringify(old.requiredAssertions)) {
        changed.push(row.recordId);
        expect(row.retainedPreparation).toBeNull();
        expect(row.requiredAssertions.filter(value => value.fieldPath !== "/currency"))
          .toEqual(old.requiredAssertions.filter(value => value.fieldPath !== "/currency"));
      } else {
        expect(row.recordValueHash).toBe(old.recordValueHash);
        expect(row.retainedPreparation).toEqual(old.retainedPreparation);
      }
      expect(row.sourceUrl).toBe(old.sourceUrl);
      expect(row.sourceAuthority).toBe(old.sourceAuthority);
      expect(row.freshnessSlaDays).toBe(old.freshnessSlaDays);
    }
    expect(changed).toEqual(["rewards-card:l-l-bean-mastercard", "rewards-card:t-mobile-visa"]);
  });

  it.each([{ enabled: true }, { transport: "PINNED_HTTPS" }, { runtimeAI: 1 }])(
    "refuses an active, networked, or AI tuple: %j", change => {
      expect(() => reviewedSyntheticRecordBindings(HISTORICAL, { ...SYNTHETIC, ...change }))
        .toThrow("reviewed record binding requires inactive synthetic tuple");
    });

  it.each(["fact", "source", "order"])("refuses an altered historical predecessor: %s", fault => {
    const changed = structuredClone(HISTORICAL);
    if (fault === "fact") changed.selectedRecords[0].requiredAssertions[0].value = "unreviewed";
    if (fault === "source") changed.selectedRecords[0].sourceUrl += "?other=1";
    if (fault === "order") changed.selectedRecords.reverse();
    expect(() => reviewedSyntheticRecordBindings(changed, SYNTHETIC)).toThrow("reviewed historical record changed");
  });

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

  // Review L6/M1/L1/L2: every refusal the projection names, each reached by a real change to the
  // catalog plan or the manifest.
  const withRecord = (match, change, plan = appPlan) => ({ ...plan, records: plan.records.map((record) => match(record) ? change(record) : record) });
  const selected = MANIFEST.selectedRecords[0];
  const isSelected = (record) => key(record) === key(selected);
  const nonCohort = () => appPlan.records.find((record) => record.surfaceId === "REWARDS_CATALOG" && record.sourceCandidates.length === 0
    && record.requiredAssertions.some((assertion) => assertion.role === "LIFECYCLE_SOURCE")
    && record.requiredAssertions.some((assertion) => assertion.fieldPath === "/cardKey"));
  const isNonCohort = (record) => key(record) === key(nonCohort());

  it("refuses every drift of what the manifest pinned, not only the value", () => {
    const target = structuredClone(MANIFEST);
    target.selectedRecords[0].proofTargetHash = "0".repeat(64);
    refuses(() => project({ cohort: pilotCohortFromManifest(target) }), "PILOT_COHORT_RECORD_DRIFTED");
    for (const [field, value] of [["freshnessSlaDays", 30], ["sourceAuthority", "someone-else"], ["adapterId", "other-adapter"],
      ["adapterContractHash", "0".repeat(64)],
      ["requiredAssertions", selected.requiredAssertions.slice(1)]]) {
      refuses(() => project({ appPlan: withRecord(isSelected, (record) => ({ ...record, [field]: value })) }), "PILOT_COHORT_RECORD_DRIFTED");
    }
  });

  it("refuses a cohort record that cannot be a clean change-detection subject", () => {
    refuses(() => project({ appPlan: withRecord(isSelected, (record) => ({ ...record, tombstone: true })) }), "PILOT_COHORT_RECORD_TOMBSTONED");
    refuses(() => project({ appPlan: withRecord(isSelected, (record) => ({ ...record, minimumAuthoritativeSources: 2 })) }),
      "PILOT_COHORT_RECORD_NOT_EXTRACTABLE");
    refuses(() => project({ appPlan: withRecord(isSelected, (record) => ({ ...record, watchState: "WATCHABLE_WITH_EVIDENCE_DEBT",
      evidenceDebtReasonCodes: ["EMBEDDED_EVIDENCE_STATUS_NOT_VERIFIED"] })) }), "PILOT_COHORT_RECORD_HAS_CATALOG_DEBT");
  });

  it("refuses identity anchors the accepted HTML proof could never render, on any record", () => {
    const anchorOf = (record) => record.requiredAssertions.find((assertion) => assertion.fieldPath === "/cardKey");
    const withAnchor = (change) => withRecord(isNonCohort, (record) => ({ ...record,
      requiredAssertions: record.requiredAssertions.map((assertion) => assertion === anchorOf(record) ? change(assertion) : assertion) }));
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, value: "x".repeat(2049) })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, value: " padded" })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, type: "number", value: -0 })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, type: "number", value: 2 ** 60 })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, type: "number", value: "7" })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, type: "boolean", value: "true" })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, type: "null", value: 0 })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
    refuses(() => project({ appPlan: withAnchor((anchor) => ({ ...anchor, proofUnit: "record:/elsewhere" })) }), "PILOT_IDENTITY_ANCHOR_UNRENDERABLE");
  });

  it("refuses a surface policy the records do not share, an invalid identity policy, and a bad manifest", () => {
    refuses(() => project({ appPlan: withRecord(isNonCohort, (record) => ({ ...record, freshnessSlaDays: 3 })) }), "PILOT_SURFACE_POLICY_NOT_UNIFORM");
    refuses(() => project({ identityPolicy: { version: "v", anchorFieldPaths: ["/quarter", "/cardKey"] } }), "PILOT_IDENTITY_POLICY_INVALID");
    refuses(() => project({ identityPolicy: { version: "", anchorFieldPaths: ["/cardKey"] } }), "PILOT_IDENTITY_POLICY_INVALID");
    const duplicate = structuredClone(MANIFEST);
    duplicate.selectedRecords.push(structuredClone(duplicate.selectedRecords[0]));
    refuses(() => pilotCohortFromManifest(duplicate), "PILOT_MANIFEST_INVALID");
    const outside = structuredClone(MANIFEST);
    outside.selectedRecords[0].surfaceId = "PLAID";
    refuses(() => pilotCohortFromManifest(outside), "PILOT_MANIFEST_INVALID");
    const unpinned = structuredClone(MANIFEST);
    delete unpinned.selectedRecords[0].freshnessSlaDays;
    refuses(() => pilotCohortFromManifest(unpinned), "PILOT_MANIFEST_INVALID");
    const empty = { ...appPlan, records: appPlan.records.filter((record) => record.surfaceId !== "ROTATING_CATEGORIES"),
      surfaceSummaries: appPlan.surfaceSummaries.map((surface) => surface.surfaceId === "ROTATING_CATEGORIES" ? { ...surface, recordDenominator: 0 } : surface) };
    refuses(() => project({ appPlan: empty }), "PILOT_SURFACE_EMPTY");
  });

  it("carries a retired record with the lifecycle receipt it owes, as the accepted runtime requires", async () => {
    const tombstoned = withRecord(isNonCohort, (record) => ({ ...record, tombstone: true,
      evidenceDebtReasonCodes: [...new Set([...record.evidenceDebtReasonCodes, "TOMBSTONE_LIFECYCLE_PROOF_REQUIRED"])].sort() }));
    const { plan } = project({ appPlan: tombstoned });
    const record = plan.records.find(isNonCohort);
    expect(record.evidenceDebtReasonCodes).toEqual(expect.arrayContaining(["TOMBSTONE_LIFECYCLE_PROOF_REQUIRED", "TOMBSTONE_LIFECYCLE_RECEIPT_REQUIRED"]));
    const recordControl = await f.native("lib/record-control.mjs");
    expect(() => recordControl.validateCatalogRecordWatchPlan(plan)).not.toThrow();
  });
});

describe("the registered plan's age limit (review H1)", () => {
  it("allows a release up to exactly seven days after the plan, and refuses one millisecond later, a plan from the future, or an unknown date", () => {
    const plan = { generatedAt: "2026-09-01T00:00:00.000Z" };
    expect(assertPilotPlanUsableAt(plan, new Date(Date.parse(plan.generatedAt) + PILOT_PLAN_MAX_AGE_MS))).toBe(PILOT_PLAN_MAX_AGE_MS);
    refuses(() => assertPilotPlanUsableAt(plan, new Date(Date.parse(plan.generatedAt) + PILOT_PLAN_MAX_AGE_MS + 1)), "PILOT_PLAN_REBOOTSTRAP_REQUIRED");
    refuses(() => assertPilotPlanUsableAt(plan, "2026-08-31T23:59:59.999Z"), "PILOT_PLAN_FROM_THE_FUTURE");
    refuses(() => assertPilotPlanUsableAt({}, new Date()), "PILOT_PLAN_AGE_UNKNOWN");
    expect(PILOT_PLAN_MAX_AGE_MS).toBe(7 * 86_400_000);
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

  it("refuses a catalog plan its own builder would not accept (review I1)", () => {
    const edited = withDebt(appPlan);
    expect(() => buildPilotBootstrapRecordRelease({ appPlan: edited, manifest: MANIFEST, appSnapshotCommit: SNAPSHOT, generatedAt: NOW,
      hashJson, reconciliationVersion })).toThrow(expect.objectContaining({ code: "PILOT_APP_PLAN_INVALID" }));
  });
});
