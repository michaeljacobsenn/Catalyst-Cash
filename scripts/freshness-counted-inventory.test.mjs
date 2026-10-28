// Labelled receipt/roster mutations: these do not authenticate or grant authority.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it as test, afterEach } from "vitest";
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
import { countedInventoryAgreement, countedInventoryMatches, projectScopedCompilationReceipt } from "./freshness-counted-inventory.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { evaluateCountedCycle } from "./freshness-cycle-acceptance.mjs";
import { CURRENT_REWARDS_RECORD_INVENTORY as CURRENT, LEGACY_REWARDS_RECORD_INVENTORY as LEGACY } from "../shared/rewardsRecordInventoryContracts.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";
const scope = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const h = character => character.repeat(64);
const copy = value => structuredClone(value);
const plan = await buildCatalogRecordWatchPlan({ generatedAt: "2026-10-11T11:00:00.000Z" });
const retained = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest-two-record.json", import.meta.url)));
const pilot = { ...copy(retained), schemaVersion: 2, recordInventory: { ...CURRENT },
  policy: { ...retained.policy, globalRecordDenominator: 341, currentUnavailableRecordCount: 341 } };
const { manifestDigest: _retainedDigest, ...pilotCore } = pilot;
pilot.manifestDigest = sha256Canonical(pilotCore);
const occurrence = { occurrence: "daily:2026-10-11", claimToken: "test-claim", owner: "test-owner", ownerEpoch: 1,
  selectionHash: h("a"), authorityHash: h("b"), authorityEpoch: 1, cohortHash: h("c") };
const receiptHashes = [h("d"), h("e")];
const provenance = { manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit,
  attemptId: "test-attempt", scopedOccurrence: occurrence, artifactReferences: {
    attemptBindingSha256: h("f"), dispatchBindingsSha256: h("1") },
  bindings: receiptHashes.map(receiptCanonicalHash => ({ receiptCanonicalHash })) };
const capability = { appSnapshotCommit: provenance.appSnapshotCommit, nativeReleaseId: "test-full-release", bridgeHash: h("2") };
const full = { inventory: { ...CURRENT }, accounting: { recordDenominator: 341 }, nativeBridgeHash: capability.bridgeHash };
const inputs = { pilot, registeredPlan: copy(plan), releasePlan: copy(plan), full, capability, provenance, receiptHashes };
const make = () => {
  const agreement = countedInventoryAgreement(inputs);
  return { mode: "PRODUCTION_SCOPED_RUN", selectionHash: occurrence.selectionHash,
    occurrence: { occurrence: occurrence.occurrence, status: "COMPLETED", dispatched: 1 },
    execution: { attemptId: provenance.attemptId, scopedOccurrence: copy(occurrence) },
    admission: { authorityHash: occurrence.authorityHash, authorityEpoch: occurrence.authorityEpoch,
      manifestDigest: provenance.manifestDigest, appSnapshotCommit: provenance.appSnapshotCommit },
    notification: { status: "QUIET", messages: [] },
    compilation: { ok: true, ...copy(agreement), nativeReleaseId: capability.nativeReleaseId,
      nativeBridgeHash: capability.bridgeHash, provenance: copy(provenance),
      scopedObservation: { attemptId: provenance.attemptId, manifestDigest: provenance.manifestDigest, receiptHashes },
      accounting: { recordDenominator: 341, selectedRecordCount: 2 }, eligibleRecordCount: 2,
      outcomes: A6_PILOT_SCOPES[scope].recordIds.map(recordId => ({ recordId, runtimeBindingPrepared: true, reasonCodes: [] })) } };
};
test("current341 roster and witness survive serialized receipt; other counting criteria remain required", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "counted-inventory-"));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const prefix = Buffer.from("retained-prefix\n");
  const ledgerPath = path.join(root, "acquisition.jsonl");
  const writeLedger = count => fs.writeFileSync(ledgerPath, prefix.toString() + Array.from({ length: count }, () =>
    JSON.stringify({ type: "START", campaign: A6_PILOT_SCOPES[scope].campaignPrefix + "0" }) + "\n").join(""));
  writeLedger(2);
  const prepared = make();
  const compiled = { accounting: { ...prepared.compilation.accounting, eligibleRecordCount: 2 },
    nativeOutcomes: prepared.compilation.outcomes, recordInventory: prepared.compilation.recordInventory,
    inventoryWitness: prepared.compilation.inventoryWitness, provenance: prepared.compilation.provenance,
    reportCapability: { fullAnchor: { nativeReleaseId: capability.nativeReleaseId, nativeBridgeHash: capability.bridgeHash },
      scopedObservation: prepared.compilation.scopedObservation } };
  const receipt = JSON.parse(JSON.stringify({ ...prepared,
    compilation: projectScopedCompilationReceipt(compiled, "/test/full-release") }));
  const evaluate = overrides => evaluateCountedCycle({ receipt, allocation: { scope, scopedDayGrant: 2,
    anchorDayGrant: 0, eligibleRecordCoverageFloor: 2 }, ledgerPath, ledgerPrefixSha256: h("0"),
    ...overrides });
  assert.equal(countedInventoryMatches(receipt.compilation, receipt, scope), true);
  const args = { ledgerPrefixSha256: createHash("sha256").update(prefix).digest("hex"),
    anchorReceipt: { acquisition: { appendedStarts: 1, campaign: PILOT_ANCHOR_CAMPAIGN },
      evidenceUsableUntil: "2026-10-12T11:00:00.000Z", releaseId: capability.nativeReleaseId,
      receiptBridgeBundleCanonicalHash: capability.bridgeHash },
    asOf: new Date("2026-10-11T11:00:00.000Z"), workerStatus: { reportStatus: "COMPLETED", acceptedReports: 1, incident: false },
    tick: { observed: true } };
  const verdict = evaluate(args);
  assert.equal(verdict.counted, true, JSON.stringify(verdict.failures));
  assert.equal(verdict.criteria.find(row => row.id === "e3-scope").satisfied, true);
  for (const [override, failure] of [[{ workerStatus: null }, "e4"], [{ tick: null }, "e7"]]) {
    assert.ok(evaluate({ ...args, ...override }).failures.includes(failure));
  }
  for (const mutate of [
    r => { delete r.compilation.inventoryWitness; },
    r => { delete r.compilation.recordInventory; },
    r => { r.compilation.accounting.recordDenominator = 339; },
    r => { r.selectionHash = h("3"); },
  ]) {
    const altered = copy(receipt); mutate(altered);
    assert.ok(evaluate({ ...args, receipt: altered }).failures.includes("e3-scope"));
  }
  assert.throws(() => evaluate({ ...args, receipt: { ...receipt, mode: "SIMULATED_SCOPED_RUN" } }), /PRODUCTION_RUN_RECEIPT_REQUIRED/);
  writeLedger(0);
  assert.ok(evaluate(args).failures.includes("e2-growth"));
});

test("bare341, descriptor only, missing witness, substitutions and copied associations fail closed", () => {
  const mutations = [
    r => { delete r.compilation.recordInventory; delete r.compilation.inventoryWitness; },
    r => { delete r.compilation.inventoryWitness; },
    r => { delete r.compilation.recordInventory; },
    r => { r.compilation.nativeReleaseId = "other-full"; },
    r => { r.compilation.nativeBridgeHash = h("3"); },
    r => { r.admission.manifestDigest = h("3"); },
    r => { r.admission.appSnapshotCommit = "3".repeat(40); },
    r => { r.selectionHash = h("3"); },
    r => { r.execution.attemptId = "other-attempt"; },
    r => { r.occurrence.occurrence = "daily:2026-10-12"; },
    r => { r.execution.scopedOccurrence.claimToken = "other-claim"; },
    r => { r.admission.authorityHash = h("3"); },
    r => { r.compilation.provenance.artifactReferences.attemptBindingSha256 = h("3"); },
    r => { r.compilation.provenance.bindings[0].receiptCanonicalHash = h("3"); },
    r => { r.compilation.scopedObservation.receiptHashes = [h("3"), h("e")]; },
  ];
  for (const mutate of mutations) {
    const r = make(); mutate(r);
    assert.equal(countedInventoryMatches(r.compilation, r, scope), false);
  }
  assert.equal(countedInventoryMatches(make().compilation, make(), "EXACT_TEN_RECORD_CAPTURE"), false);
  for (const field of ["manifestDigest", "appSnapshotCommit", "attemptId", "scopedOccurrence", "fullAnchor"]) {
    const r = make();
    const witness = r.compilation.inventoryWitness;
    if (field === "scopedOccurrence") witness[field].occurrence = "daily:2026-10-12";
    else if (field === "fullAnchor") witness[field].nativeReleaseId = "other-anchor";
    else witness[field] = field === "appSnapshotCommit" ? "3".repeat(40) : field === "manifestDigest" ? h("3") : "other-attempt";
    const { witnessHash: _oldHash, ...core } = witness;
    witness.witnessHash = sha256Canonical(core);
    assert.equal(countedInventoryMatches(r.compilation, r, scope), false, field);
  }
});
test("registered and release roster identities, Q4 values, plan hashes and manifest inventory must agree", () => {
  const legacyPlan = copy(plan);
  legacyPlan.records = legacyPlan.records.filter(row => !/^rotating:chase-freedom(?:-flex)?:2026-Q4$/.test(row.recordId));
  const cases = [
    input => { input.registeredPlan.records.find(row => row.surfaceId === "REWARDS_CATALOG").recordId = "substituted-identity"; },
    input => { input.registeredPlan.records.push(copy(input.registeredPlan.records.find(row => row.surfaceId === "REWARDS_CATALOG"))); },
    input => { input.registeredPlan.records.find(row => /^rotating:chase-freedom(?:-flex)?:2026-Q4$/.test(row.recordId)).recordValueHash = h("3"); },
    input => { input.registeredPlan.planCanonicalHash = h("3"); },
    input => { input.releasePlan.recordContractHash = h("3"); },
    input => { input.releasePlan = copy(legacyPlan); },
    input => { input.pilot = copy(retained); },
    input => { input.full.inventory = { ...LEGACY }; input.full.accounting.recordDenominator = 339; },
    input => { input.full.nativeBridgeHash = h("3"); },
    input => { input.capability.appSnapshotCommit = "3".repeat(40); },
  ];
  for (const mutate of cases) {
    const input = copy(inputs); mutate(input);
    assert.throws(() => countedInventoryAgreement(input));
  }
});

test("legacy projection remains descriptor absent with the original compilation fields", () => {
  const compiled = { accounting: { recordDenominator: 339, selectedRecordCount: 2, eligibleRecordCount: 2 },
    nativeOutcomes: A6_PILOT_SCOPES[scope].recordIds.map(recordId => ({ recordId, runtimeBindingPrepared: true, reasonCodes: [] })),
    reportCapability: { fullAnchor: { nativeReleaseId: "legacy-full", nativeBridgeHash: h("2") } } };
  assert.deepEqual(projectScopedCompilationReceipt(compiled, "/legacy/full"), {
    ok: true, eligibleRecordCount: 2, nativeReleaseDirectory: "/legacy/full",
    nativeReleaseId: "legacy-full", nativeBridgeHash: h("2"), accounting: compiled.accounting, outcomes: compiled.nativeOutcomes,
  });
});

test("native signed execution bytes stay distinct from the canonical admission hash in counted inventory",()=>{
  const r=make(),bytesHash=h("4");
  r.authorityEvidence={admissionCanonicalHash:r.admission.authorityHash,executionCanonicalHash:r.admission.authorityHash,executionBytesHash:bytesHash};
  r.execution.scopedOccurrence.authorityHash=bytesHash;r.compilation.provenance.scopedOccurrence.authorityHash=bytesHash;
  r.compilation.inventoryWitness.scopedOccurrence.authorityHash=bytesHash;
  const {witnessHash:_old,...body}=r.compilation.inventoryWitness;r.compilation.inventoryWitness.witnessHash=sha256Canonical(body);
  assert.equal(countedInventoryMatches(r.compilation,r,scope),true);
  for(const mutate of [
    v=>{v.authorityEvidence.executionBytesHash=h("5");},
    v=>{v.authorityEvidence.executionCanonicalHash=h("5");},
    v=>{v.authorityEvidence.admissionCanonicalHash=h("5");},
    v=>{v.authorityEvidence.executionBytesHash=[bytesHash];},
    v=>{delete v.authorityEvidence;},
  ]){const v=copy(r);mutate(v);assert.equal(countedInventoryMatches(v.compilation,v,scope),false);}
});
