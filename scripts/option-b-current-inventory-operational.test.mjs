// Current roster/claim reconciliation and inactive artifact refusal; actual accounting is read-only.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, it } from "vitest";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { FROZEN_CURRENT341_PREPARATION as pins } from "./freshness-current341-preparation-consumption.mjs";
import { requireReconciledOperationalPreparation } from "./option-b-protected-selection.mjs";
import { buildCurrent341OperationalBasis, reconcileCurrent341Records, validateCurrent341OperationalBasis,
  CURRENT341_OPERATIONAL_BASIS_BUILDER } from "./option-b-current-inventory-operational.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const frozenRoot = process.env.CURRENT341_FROZEN_SOURCE_ROOT, manifestPath = process.env.CURRENT341_PREPARATION_MANIFEST;
const sourceCommit = process.env.CURRENT341_HISTORICAL_SOURCE_COMMIT;
const mounted = Boolean(frozenRoot && manifestPath && fs.existsSync(manifestPath));
const mountedIt = it.runIf(mounted), nativeIt = it.runIf(mounted && Boolean(sourceCommit));
let foundation, catalog, plan;
beforeAll(async () => {
  if (!mounted) return;
  const bytes = fs.readFileSync(manifestPath); assert.equal(sha256Bytes(bytes), pins.manifestSha256);
  foundation = JSON.parse(bytes); catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json")));
  plan = await buildCatalogRecordWatchPlan({ root: ROOT });
}, 60000);
const reconcile = (f = foundation, p = plan, c = catalog) =>
  reconcileCurrent341Records({ foundation: f, plan: p, catalog: c });
function repairedPlan(value) {
  value.recordSetHash = sha256Canonical(value.records);
  value.sourceUrlSetHash = sha256Canonical([...new Set(value.records.flatMap(row => row.sourceCandidates.map(src => src.url)))].sort());
  const { planCanonicalHash: _prior, ...body } = value;
  value.planCanonicalHash = sha256Canonical(body); return value;
}
it.each(["root", "ledgerPath", "foundation", "grant", "tuple", "clock", "transport"])(
  "rejects caller %s override before reading any foundation or ledger", async field => {
    await assert.rejects(buildCurrent341OperationalBasis({ frozenRoot: "/untrusted", manifestPath: "/untrusted",
      sourceCommit: "0".repeat(40), reconciledAt: new Date().toISOString(), [field]: "override" }), /EXACT_OPTIONS_REQUIRED/);
  });
it.each(["invalid", "2099-01-01T00:00:00.000Z"])("rejects invalid/future reconciliation metadata: %s", async reconciledAt => {
  await assert.rejects(buildCurrent341OperationalBasis({ frozenRoot: "/untrusted", manifestPath: "/untrusted",
    sourceCommit: "0".repeat(40), reconciledAt }), /RECONCILIATION_TIME_INVALID/);
});
it("unknown builder with repaired digest refuses before native reconstruction", async () => {
  const body = { preparationQualification: { builder: "self-declared" } };
  const bytes = Buffer.from(JSON.stringify({ ...body, manifestDigest: sha256Canonical(body) }));
  await assert.rejects(validateCurrent341OperationalBasis(bytes, { frozenRoot: "/untrusted", manifestPath: "/untrusted" }),
    /BASIS_DIGEST_MISMATCH/);
});
it.each(["delivery", "ready", "grant", "authority", "freshness", "proof-waiver"])(
  "self-consistent %s promotion refuses before native reconstruction", async fault => {
    const body = { deliveryTarget: "OFFLINE_QUALIFICATION_ONLY", authorityStatus: "INACTIVE_NO_EXECUTION_AUTHORITY",
      operationallyReady: false, accounting: { grantedStarts: 0 }, preparationQualification: {
        builder: CURRENT341_OPERATIONAL_BASIS_BUILDER, currentSemanticEvidence: "EVIDENCE_DEBT", freshRecordBoundProofRequired: true } };
    if (fault === "delivery") body.deliveryTarget = "LOCAL_SUPERVISED_PILOT_ADMISSION";
    if (fault === "ready") body.operationallyReady = true;
    if (fault === "grant") body.accounting.grantedStarts = 1;
    if (fault === "authority") body.authorityStatus = "ACTIVE";
    if (fault === "freshness") body.preparationQualification.currentSemanticEvidence = "CURRENT";
    if (fault === "proof-waiver") body.preparationQualification.freshRecordBoundProofRequired = false;
    const bytes = Buffer.from(JSON.stringify({ ...body, manifestDigest: sha256Canonical(body) }));
    await assert.rejects(validateCurrent341OperationalBasis(bytes, { frozenRoot: "/untrusted", manifestPath: "/untrusted" }),
      /INACTIVE_BASIS_REQUIRED/);
  });
mountedIt("current341 exact2 identities/claims match authentic foundation while retaining historical dates and zero proof", () => {
  const result = reconcile();
  assert.equal(result.recordInventory.recordDenominator, 341);
  assert.deepEqual(result.selectedRecords, foundation.selectedRecords);
  assert.deepEqual(result.sourceGroups, foundation.sourceGroups);
  assert.equal(result.selectedRecords.length, 2);
  assert.equal(Object.hasOwn(result, "operationalAuthorization"), false);
  for (const record of result.selectedRecords) {
    assert.equal(record.retainedPreparation.currentOperationalProof, false);
    assert.equal(record.retainedPreparation.operationalAuthorization, false);
    assert.match(record.currentSemanticEvidence.observedAt, /^2026-09-12/);
  }
});
mountedIt.each(["recordValueHash", "proofTargetHash", "adapterContractHash", "sourceAuthority", "freshnessSlaDays",
  "sourceUrl", "claimSetHash", "rowFactHash", "sourcePolicyHash", "allowedHosts", "requiredAssertions"])(
  "rejects foundation-to-current %s drift without a same-count waiver", field => {
    const f = structuredClone(foundation), row = f.selectedRecords[0];
    row[field] = field === "freshnessSlaDays" ? row[field] + 1 : field === "allowedHosts" ? ["evil.example"]
      : field === "requiredAssertions" ? [] : "changed";
    assert.throws(() => reconcile(f), /CURRENT_CLAIM_BINDING_DRIFT/);
  });
mountedIt.each(["test", "current-proof", "operational"])("rejects retained evidence domain relabel: %s", fault => {
  const f = structuredClone(foundation), row = f.selectedRecords[0];
  if (fault === "test") row.currentSemanticEvidence.test = true;
  if (fault === "current-proof") row.retainedPreparation.currentOperationalProof = true;
  if (fault === "operational") row.retainedPreparation.operationalAuthorization = true;
  assert.throws(() => reconcile(f), /SELECTED_SOURCE_OR_DOMAIN_CHANGED/);
});
mountedIt("repaired plan self-hashes cannot admit a same-count substituted current roster", () => {
  const p = structuredClone(plan), row = p.records.find(r => r.surfaceId === "ROTATING_CATEGORIES");
  row.recordId = "rotating:injected:2026-Q3";
  p.records.sort((a, b) => (a.surfaceId + "\0" + a.recordId) < (b.surfaceId + "\0" + b.recordId) ? -1 : 1);
  assert.throws(() => reconcile(foundation, repairedPlan(p)), /inventory identity invalid/);
});
mountedIt("repaired plan self-hashes cannot renew or substitute the selected proof target", () => {
  const p = structuredClone(plan), id = foundation.selectedRecords[0].recordId;
  p.records.find(row => row.recordId === id).proofTargetHash = "0".repeat(64);
  assert.throws(() => reconcile(foundation, repairedPlan(p)), /CURRENT_CLAIM_BINDING_DRIFT/);
});
mountedIt("source group budget/host rebinding remains refused", () => {
  const f = structuredClone(foundation); f.sourceGroups[0].maximumStarts += 1;
  assert.throws(() => reconcile(f), /SOURCE_GROUP_BINDING_DRIFT/);
});
nativeIt("mounted full reconstruction binds current tuple/full884; repaired hash substitution refuses and no activation qualifies", async () => {
  const ledger = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl";
  const before = fs.readFileSync(ledger), lapse = fs.readFileSync(ledger + ".grant-lapses.jsonl");
  const reconciledAt = new Date().toISOString();
  const { bytes, tuple } = await buildCurrent341OperationalBasis({ frozenRoot, manifestPath, sourceCommit, reconciledAt });
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.recordInventory.recordDenominator, 341); assert.equal(manifest.selectedRecords.length, 2);
  assert.equal(manifest.accounting.baselineStarts, 884); assert.equal(manifest.accounting.grantedStarts, 0);
  assert.equal(manifest.localMaintenanceTuple.digest, tuple.digest);
  assert.equal(tuple.enabled, false); assert.equal(tuple.transport, "SYNTHETIC_ONLY");
  const receipt = await validateCurrent341OperationalBasis(bytes, { frozenRoot, manifestPath });
  assert.equal(receipt.operationalAuthorization, false); assert.equal(receipt.authorizedStarts, 0);
  assert.equal(receipt.operationallyReady, false);
  assert.throws(() => requireReconciledOperationalPreparation(manifest), /SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
  const altered = structuredClone(manifest); altered.inputs.typedAdapterContractHash = "0".repeat(64);
  const { manifestDigest: _old, ...body } = altered;
  const changed = Buffer.from(JSON.stringify({ ...body, manifestDigest: sha256Canonical(body) }, null, 2) + "\n");
  await assert.rejects(validateCurrent341OperationalBasis(changed, { frozenRoot, manifestPath }), /BASIS_RECONSTRUCTION_MISMATCH/);
  assert.deepEqual(fs.readFileSync(ledger), before); assert.deepEqual(fs.readFileSync(ledger + ".grant-lapses.jsonl"), lapse);
  console.log("CURRENT341_RECONCILED_BASIS " + JSON.stringify({ manifestSha256: sha256Bytes(bytes),
    manifestDigest: manifest.manifestDigest, sourceCommit, tupleDigest: tuple.digest, ledgerSha256: sha256Bytes(before),
    selected: 2, inventory: 341, authorizedStarts: 0, operationallyReady: false, domain: receipt.domain }));
}, 90000);
