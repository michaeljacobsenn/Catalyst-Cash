import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { validateBoundedPilotManifest } from "./bounded-pilot-entry.mjs";
import { assertPilotInventoryContract, pilotInventoryContract } from "../shared/a6PilotInventory.js";
import { REWARDS_RECORD_INVENTORIES, resolveRewardsInventoryDescriptor } from "../shared/rewardsRecordInventoryContracts.js";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { currentPilotTestCohort } from "./test-helpers/current-pilot-test-cohort.mjs";
import { buildPilotBootstrapRecordRelease } from "./freshness-pilot-bootstrap.mjs";
import { executableInputSourceBytes } from "./disposable-governed-tuple.mjs";

const legacy = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest-two-record.json", import.meta.url)));
const roots = [];
const close = body => { const { manifestDigest: _digest, ...rest } = body; return { ...rest, manifestDigest: sha256Canonical(rest) }; };
const current = () => close({ ...structuredClone(legacy), schemaVersion: 2,
  recordInventory: { ...REWARDS_RECORD_INVENTORIES.current341 },
  policy: { ...legacy.policy, globalRecordDenominator: 341, currentUnavailableRecordCount: 341 } });
const admission = manifest => validateBoundedPilotManifest(manifest, manifest.manifestDigest, manifest.applicationSnapshotCommit);
let child, appPlan;
beforeAll(async () => {
  appPlan = await buildCatalogRecordWatchPlan({ generatedAt: "2026-10-11T11:00:00.000Z" });
  // Execute the actual patched child reader, not a test reimplementation.
  const patch = fs.readFileSync(new URL("./runtime-patches/bounded-pilot.patch", import.meta.url), "utf8");
  const hunk = patch.split(/@@ -0,0 \+1,\d+ @@\n/)[1].split("\ndiff -ruN")[0];
  const lines = hunk.split("\n").filter(line => line.startsWith("+"));
  let source = lines.map(line => line.slice(1)).join("\n");
  source = source.replace('import { hashJson } from "./control-plane.mjs";',
    'import { sha256Canonical as hashJson } from "' + new URL("./catalog-maintenance-adapter-contracts.mjs", import.meta.url).href + '";')
    .replace('"./a6-pilot-inventory.mjs"', JSON.stringify(new URL("../shared/a6PilotInventory.js", import.meta.url).href));
  child = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
});
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const childAdmission = manifest => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-inventory-test-")); roots.push(root);
  const file = path.join(root, "manifest.json"); fs.writeFileSync(file, JSON.stringify(manifest));
  return child.readBoundedPilotManifest(file, manifest.manifestDigest, manifest.applicationSnapshotCommit);
};

describe("versioned pilot inventory admission, before any authority or transport", () => {
  it("retains schema1 legacy339 and admits schema2 only for the exact current341 two-card scope", () => {
    expect(pilotInventoryContract(legacy)).toBe(REWARDS_RECORD_INVENTORIES.legacy339);
    expect(pilotInventoryContract(current())).toBe(REWARDS_RECORD_INVENTORIES.current341);
    for (const manifest of [legacy, current()]) { expect(admission(manifest).manifestDigest).toBe(manifest.manifestDigest);
      expect(childAdmission(manifest).manifestDigest).toBe(manifest.manifestDigest); }
  });
  it.each([
    ["count relabel", m => { m.schemaVersion = 1; }],
    ["missing contract", m => { delete m.recordInventory; }],
    ["unknown contract", m => { m.recordInventory.contractId = "unapproved"; }],
    ["wrong roster", m => { m.recordInventory.identitySetHash = "0".repeat(64); }],
    ["extra descriptor field", m => { m.recordInventory.authorized = true; }],
    ["legacy descriptor", m => { m.recordInventory = { ...REWARDS_RECORD_INVENTORIES.legacy339 }; }],
    ["missing member", m => { m.selectedRecords.pop(); }],
    ["duplicate member", m => { m.selectedRecords[1] = structuredClone(m.selectedRecords[0]); }],
    ["substituted member", m => { m.selectedRecords[0].recordId = "rewards-card:unapproved"; }],
    ["ten scope", m => { m.selectedRecords = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url))).selectedRecords; }],
    ["count only", m => { m.policy.globalRecordDenominator = 342; m.policy.currentUnavailableRecordCount = 342; }],
    ["eligibility grant", m => { m.policy.currentEligibleRecordCount = 2; }],
    ["rotating grant", m => { m.policy.rotatingDemonstration = "ENABLED"; }],
    ["open aggregates", m => { m.policy.aggregateComparisons = "OPEN"; }],
    ["activation", m => { m.operationallyReady = true; }],
  ])("both local and actual child validators refuse %s", (_label, mutate) => {
    const body = current(); mutate(body); const manifest = close(body);
    expect(() => admission(manifest)).toThrow();
    expect(() => childAdmission(manifest)).toThrow();
  });
  it("holds the inventory to the authenticated manifest digest and expected snapshot", () => {
    const manifest = current(); manifest.recordInventory.identitySetHash = "1".repeat(64);
    expect(() => admission(manifest)).toThrow(/self-consistent/);
    expect(() => childAdmission(manifest)).toThrow(/CANONICAL/);
    const intact = current();
    expect(() => validateBoundedPilotManifest(intact, intact.manifestDigest, "0".repeat(40))).toThrow(/snapshot/);
  });
  it("uses one reviewed contract definition in the runtime source closure", () => {
    const bytes = fs.readFileSync(new URL("../shared/a6PilotInventory.js", import.meta.url));
    const transformed = executableInputSourceBytes("lib/a6-pilot-inventory.mjs", bytes).toString();
    expect(transformed).toContain('"./rewards-record-inventory-contracts.mjs"');
    expect(transformed).toContain('"./a6-pilot-scopes.mjs"');
    expect(transformed).not.toContain(".js");
    expect(() => resolveRewardsInventoryDescriptor({ ...REWARDS_RECORD_INVENTORIES.current341, authority: true })).toThrow();
  });
  it("checks actual roster and adopted Q4 values independently of a descriptor", () => {
    const rows = deriveRewardsAvailabilityRecords(JSON.parse(fs.readFileSync(new URL("../public/data/catalog.json", import.meta.url))).REWARDS_CATALOG);
    expect(assertPilotInventoryContract(current(), resolveRewardsRecordInventory(rows))).toBe(REWARDS_RECORD_INVENTORIES.current341);
    expect(() => assertPilotInventoryContract(legacy, resolveRewardsRecordInventory(rows))).toThrow(/drifted/);
    const changed = structuredClone(rows); changed[0].recordId = "rewards-card:substitution";
    expect(() => resolveRewardsRecordInventory(changed)).toThrow();
    const values = structuredClone(rows); values.find(row => row.recordId === "rotating:chase-freedom:2026-Q4").recordValueHash = "0".repeat(64);
    expect(() => resolveRewardsRecordInventory(values)).toThrow(/Q4/);
  });
  it("bootstraps only the actual current roster with TEST current pins and grants no record eligibility", () => {
    const manifest = current(); const cohort = currentPilotTestCohort(appPlan);
    manifest.selectedRecords = manifest.selectedRecords.map(row => {
      const actual = cohort.find(record => record.recordId === row.recordId);
      return { ...row, ...actual.pinned, recordValueHash: actual.recordValueHash, proofTargetHash: actual.proofTargetHash };
    });
    const closed = close(manifest);
    const result = buildPilotBootstrapRecordRelease({ appPlan, manifest: closed,
      appSnapshotCommit: closed.applicationSnapshotCommit, generatedAt: appPlan.generatedAt,
      hashJson: sha256Canonical, reconciliationVersion: "catalog-record-denominator-reconciliation-v1" });
    expect(result.plan.recordCount).toBe(341);
    expect(result.plan.records.filter(row => row.transportEligible)).toHaveLength(2);
    expect(result.plan.records.every(row => row.automaticMonetaryGuidanceEligible === false)).toBe(true);
  });
});
