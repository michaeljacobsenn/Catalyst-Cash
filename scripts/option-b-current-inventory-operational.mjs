// Reconstructed current341 basis only. No source acquisition, signing, selection or live authority.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Bytes, sha256Canonical, exactKeys, isCanonicalIso } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildCatalogRecordWatchPlan, validateCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { pilotInventoryContract } from "../shared/a6PilotInventory.js";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";
import { verifyHistoricalCurrent341Basis } from "./freshness-current341-historical-basis.mjs";
import { FROZEN_CURRENT341_PREPARATION as pins } from "./freshness-current341-preparation-consumption.mjs";
import { createExactTuple, exactTupleReference, verifyExactTuple } from "./freshness-exact-tuple.mjs";
import { EXECUTABLE_INPUTS, executableInputSourceBytes } from "./disposable-governed-tuple.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CURRENT341_OPERATIONAL_BASIS_BUILDER = "option-b-current-inventory-operational-basis/v2";
const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const FIELDS = ["cardName", "surfaceId", "recordId", "recordValueHash", "proofTargetHash", "adapterId",
  "adapterContractHash", "sourceAuthority", "freshnessSlaDays", "sourceUrl", "sourceHost", "allowedHosts",
  "claimSetHash", "rowFactHash", "sourcePolicyHash", "requiredAssertions"];
const fail = code => { throw new TypeError("current341 operational basis: " + code); };
const same = (left, right) => sha256Canonical(left) === sha256Canonical(right);
const key = row => row.surfaceId + "\0" + row.recordId;
const read = name => fs.readFileSync(path.join(ROOT, name));
const serialize = body => Buffer.from(JSON.stringify({ ...body, manifestDigest: sha256Canonical(body) }, null, 2) + "\n");

/** Pure reconciliation is not an authenticated receipt; only the complete builder authenticates its foundation. */
export function reconcileCurrent341Records({ catalog, plan, foundation }) {
  validateCatalogRecordWatchPlan(plan);
  const inventory = resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG));
  if (inventory.recordDenominator !== 341 || !same(inventory, foundation.recordInventory)
    || pilotInventoryContract(foundation).recordDenominator !== 341) fail("INVENTORY_MISMATCH");
  const records = plan.records.filter(row => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId));
  const catalogRecords = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  if (!same(resolveRewardsRecordInventory(records), inventory)
    || !same(records.map(row => [key(row), row.recordValueHash]).sort(),
      catalogRecords.map(row => [key(row), row.recordValueHash]).sort())) fail("WATCH_PLAN_ROSTER_MISMATCH");
  const targets = buildRewardsEvidenceTargets(catalog);
  const selectedRecords = foundation.selectedRecords.map(prior => {
    const row = records.find(candidate => key(candidate) === key(prior));
    const target = targets.find(candidate => candidate.cardName === prior.cardName);
    if (!row || !target || target.urlPolicyStatus !== "ALLOWED" || row.tombstone || !row.transportEligible
      || row.minimumAuthoritativeSources !== 1
      || row.additionalSourceRule !== "only-when-one-source-does-not-cover-all-required-fields"
      || !same(row.sourceCandidates, [{ url: target.sourceUrl, hostname: new URL(target.sourceUrl).hostname }])
      || prior.currentSemanticEvidence?.test !== false
      || prior.retainedPreparation?.currentOperationalProof !== false
      || prior.retainedPreparation?.operationalAuthorization !== false) fail("SELECTED_SOURCE_OR_DOMAIN_CHANGED");
    const derived = { cardName: target.cardName, surfaceId: row.surfaceId, recordId: row.recordId,
      recordValueHash: row.recordValueHash, proofTargetHash: row.proofTargetHash, adapterId: row.adapterId,
      adapterContractHash: row.adapterContractHash, sourceAuthority: row.sourceAuthority,
      freshnessSlaDays: row.freshnessSlaDays, sourceUrl: target.sourceUrl,
      sourceHost: new URL(target.sourceUrl).hostname, allowedHosts: target.allowedHosts,
      claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash,
      requiredAssertions: row.requiredAssertions };
    if (FIELDS.some(field => !same(derived[field], prior[field]))
      || row.adapterContractHash !== plan.typedAdapterContractHash) fail("CURRENT_CLAIM_BINDING_DRIFT");
    return { ...structuredClone(prior), ...derived };
  });
  if (!isExactA6PilotScope(SCOPE, selectedRecords.map(row => row.recordId))) fail("SCOPE_CHANGED");
  const sourceGroups = selectedRecords.map((row, index) => ({ index, sourceUrl: row.sourceUrl,
    sourceHost: row.sourceHost, recordIds: [row.recordId], nominalStarts: 1, maximumStarts: 5 }));
  if (!same(sourceGroups, foundation.sourceGroups)) fail("SOURCE_GROUP_BINDING_DRIFT");
  return { recordInventory: inventory, selectedRecords, sourceGroups };
}

export async function buildCurrent341OperationalBasis(options) {
  if (!exactKeys(options, ["frozenRoot", "manifestPath", "sourceCommit", "reconciledAt"])) fail("EXACT_OPTIONS_REQUIRED");
  const { frozenRoot, manifestPath, sourceCommit, reconciledAt } = options;
  if (!isCanonicalIso(reconciledAt) || Date.parse(reconciledAt) > Date.now()) fail("RECONCILIATION_TIME_INVALID");
  const basis = verifyHistoricalCurrent341Basis({ frozenRoot, manifestPath, sourceCommit });
  const foundationBytes = fs.readFileSync(manifestPath);
  if (sha256Bytes(foundationBytes) !== pins.manifestSha256) fail("FOUNDATION_CHANGED");
  const foundation = JSON.parse(foundationBytes), catalogBytes = read("public/data/catalog.json");
  if (Date.parse(reconciledAt) < Date.parse(foundation.preparedAt)
    || sha256Bytes(catalogBytes) !== foundation.inputs.catalogSha256) fail("FOUNDATION_CATALOG_OR_TIME_CHANGED");
  const tuple = createExactTuple({ applicationRoot: ROOT, implementationRoot: ROOT,
    applicationCommit: sourceCommit, implementationCommit: sourceCommit });
  const plan = await buildCatalogRecordWatchPlan({ root: ROOT, generatedAt: reconciledAt });
  const reconciled = reconcileCurrent341Records({ catalog: JSON.parse(catalogBytes), plan, foundation });
  const runtimeInputs = Object.fromEntries(Object.entries(EXECUTABLE_INPUTS).map(([runtimeFile, sourceFile]) =>
    [sourceFile, sha256Bytes(executableInputSourceBytes(runtimeFile, read(sourceFile)))]));
  verifyExactTuple({ tuple, applicationRoot: ROOT, implementationRoot: ROOT });
  if (sha256Bytes(fs.readFileSync(basis.fullCurrentUsage.ledgerPath)) !== basis.fullCurrentUsage.sha256
    || !fs.readFileSync(manifestPath).equals(foundationBytes)) fail("INPUT_CHANGED_DURING_RECONCILIATION");
  const body = {
    schemaVersion: 2, type: "option-b-supervised-pilot-package", preparedAt: reconciledAt,
    applicationSnapshotCommit: sourceCommit,
    applicationSnapshot: { baseCommit: sourceCommit, sourceTree: tuple.application.tree,
      qualification: "CLEAN_COMMITTED_SOURCE", sourceDigest: tuple.application.digest },
    deliveryTarget: "OFFLINE_QUALIFICATION_ONLY",
    evidenceAuthority: foundation.evidenceAuthority, authorityStatus: "INACTIVE_NO_EXECUTION_AUTHORITY",
    operationallyReady: false, recordInventory: reconciled.recordInventory,
    policy: structuredClone(foundation.policy),
    preparationQualification: { builder: CURRENT341_OPERATIONAL_BASIS_BUILDER, pilotScope: SCOPE,
      currentSemanticEvidence: "EVIDENCE_DEBT", currentSemanticClaimBindingDrift: [],
      freshRecordBoundProofRequired: true, authorizedStarts: 0, localReconciliationIsSourceObservation: false,
      retainedEvidenceDomain: "HISTORICAL_NOT_CURRENT_OPERATIONAL_PROOF",
      currentSelectedRecordsHash: sha256Canonical(reconciled.selectedRecords),
      sourceGroupsHash: sha256Canonical(reconciled.sourceGroups) },
    foundation: { sourceCommit: basis.sourceCommit, sourceTree: basis.sourceTree,
      sourceDigest: basis.sourceDigest, builderSha256: basis.builderSha256,
      manifestDigest: basis.manifestDigest, manifestSha256: basis.manifestSha256,
      historicalLedger: structuredClone(basis.historicalLedger),
      actualGrantLapseSha256: basis.actualGrantLapseSha256, reconstruction: basis.reconstruction },
    selectedRecords: reconciled.selectedRecords, sourceGroups: reconciled.sourceGroups,
    admissionGate: structuredClone(foundation.admissionGate),
    accounting: { ledgerPath: basis.fullCurrentUsage.ledgerPath, baselineStarts: basis.fullCurrentUsage.starts,
      baselineLedgerHash: basis.fullCurrentUsage.sha256, baselineLedgerBytes: basis.fullCurrentUsage.bytes,
      immutablePrefix: structuredClone(foundation.accounting.immutablePrefix),
      fullCurrentUsage: structuredClone(basis.fullCurrentUsage),
      capacityBinding: structuredClone(foundation.accounting.capacityBinding), capacityStatus: "EXPIRED",
      cumulativeCeiling: foundation.accounting.cumulativeCeiling, grantedStarts: 0,
      reservationStatus: "HISTORICAL_NOT_ACTIVE_PERMISSION", nominalPilotStarts: 2, maximumPilotStarts: 10,
      discoveryStarts: 0 },
    localMaintenanceTuple: exactTupleReference(tuple),
    inputs: { catalogSha256: sha256Bytes(catalogBytes), watchPlanCanonicalHash: plan.planCanonicalHash,
      watchPlanRecordContractHash: plan.recordContractHash, typedAdapterContractHash: plan.typedAdapterContractHash,
      executableWatcherInputs: runtimeInputs, builderSha256: sha256Bytes(read("scripts/option-b-current-inventory-operational.mjs")) },
    authority: structuredClone(foundation.authority),
    excludedDeliveryTargets: structuredClone(foundation.excludedDeliveryTargets),
  };
  return { bytes: serialize(body), tuple };
}

/** Entire reconstruction from fixed foundation/current source; no supplied body field becomes authority. */
export async function validateCurrent341OperationalBasis(bytes, { frozenRoot, manifestPath }) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 256 * 1024) fail("BASIS_BYTES_REQUIRED");
  const manifest = JSON.parse(bytes), { manifestDigest, ...body } = manifest;
  if (body.preparationQualification?.builder !== CURRENT341_OPERATIONAL_BASIS_BUILDER
    || manifestDigest !== sha256Canonical(body)) fail("BASIS_DIGEST_MISMATCH");
  if (body.deliveryTarget !== "OFFLINE_QUALIFICATION_ONLY" || body.authorityStatus !== "INACTIVE_NO_EXECUTION_AUTHORITY"
    || body.operationallyReady !== false || body.accounting?.grantedStarts !== 0
    || body.preparationQualification.currentSemanticEvidence !== "EVIDENCE_DEBT"
    || body.preparationQualification.freshRecordBoundProofRequired !== true) fail("INACTIVE_BASIS_REQUIRED");
  const rebuilt = await buildCurrent341OperationalBasis({ frozenRoot, manifestPath,
    sourceCommit: body.applicationSnapshotCommit, reconciledAt: body.preparedAt });
  if (!rebuilt.bytes.equals(bytes)) fail("BASIS_RECONSTRUCTION_MISMATCH");
  return Object.freeze({ type: "verified-inactive-current341-operational-basis",
    manifestDigest, recordInventory: pilotInventoryContract(manifest), authorizedStarts: 0,
    operationallyReady: false, operationalAuthorization: false, domain: "OFFLINE_QUALIFICATION_ONLY" });
}
