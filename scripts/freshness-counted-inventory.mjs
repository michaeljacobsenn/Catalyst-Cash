// Inventory agreement is constructed only after the existing FULL and SCOPED verifiers.
// Its canonical hash detects edits; it is not an independent signature or authority grant.
import { verifyScopedAuthorityPairEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { pilotInventoryContract } from "../shared/a6PilotInventory.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { CURRENT_REWARDS_RECORD_INVENTORY, resolveRewardsInventoryDescriptor } from "../shared/rewardsRecordInventoryContracts.js";

const HASH = /^[a-f0-9]{64}$/u;
const SURFACES = new Set(["REWARDS_CATALOG", "ROTATING_CATEGORIES"]);
const same = (left, right) => sha256Canonical(left) === sha256Canonical(right);
const fail = () => { throw new TypeError("scoped compiler: COUNTED_INVENTORY_AGREEMENT_INVALID"); };

export function countedInventoryAgreement({ pilot, registeredPlan, releasePlan, full, capability, provenance, receiptHashes }) {
  const inventory = pilotInventoryContract(pilot);
  for (const plan of [registeredPlan, releasePlan]) {
    if (!plan || !Array.isArray(plan.records)
      || !HASH.test(plan.planCanonicalHash || "") || !HASH.test(plan.recordContractHash || "")
      || resolveRewardsRecordInventory(plan.records.filter(row => SURFACES.has(row.surfaceId))) !== inventory) fail();
  }
  if (registeredPlan.planCanonicalHash !== releasePlan.planCanonicalHash
    || registeredPlan.recordContractHash !== releasePlan.recordContractHash
    || !same(registeredPlan, releasePlan)
    || resolveRewardsInventoryDescriptor(full.inventory) !== inventory
    || full.accounting.recordDenominator !== inventory.recordDenominator
    || full.nativeBridgeHash !== capability.bridgeHash
    || pilot.manifestDigest !== provenance.manifestDigest
    || pilot.applicationSnapshotCommit !== provenance.appSnapshotCommit
    || capability.appSnapshotCommit !== provenance.appSnapshotCommit) fail();
  const core = {
    schemaVersion: 1, type: "verified-counted-inventory-agreement",
    recordInventory: { ...inventory },
    planCanonicalHash: registeredPlan.planCanonicalHash, recordContractHash: registeredPlan.recordContractHash,
    fullAnchor: { nativeReleaseId: capability.nativeReleaseId, nativeBridgeHash: capability.bridgeHash },
    manifestDigest: provenance.manifestDigest, appSnapshotCommit: provenance.appSnapshotCommit,
    attemptId: provenance.attemptId, scopedOccurrence: structuredClone(provenance.scopedOccurrence),
    artifactReferences: structuredClone(provenance.artifactReferences),
    receiptHashes: [...receiptHashes].sort(),
  };
  return Object.freeze({ recordInventory: Object.freeze({ ...inventory }),
    inventoryWitness: Object.freeze({ ...core, witnessHash: sha256Canonical(core) }) });
}

// Counted-cycle receipts retain the existing verified associations. This checks agreement
// with those associations, not authenticity of an arbitrary caller-created JSON document.
export function countedInventoryMatches(compilation, receipt, scopeName) {
  try {
    const inventory = resolveRewardsInventoryDescriptor(compilation.recordInventory);
    if (inventory === CURRENT_REWARDS_RECORD_INVENTORY && scopeName !== "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY") return false;
    if (compilation.accounting?.recordDenominator !== inventory.recordDenominator) return false;
    const witness = compilation.inventoryWitness;
    if (!witness || Object.keys(witness).sort().join("|") !== [
      "schemaVersion", "type", "recordInventory", "planCanonicalHash", "recordContractHash", "fullAnchor",
      "manifestDigest", "appSnapshotCommit", "attemptId", "scopedOccurrence", "artifactReferences", "receiptHashes", "witnessHash",
    ].sort().join("|")) return false;
    const { witnessHash, ...core } = witness;
    const provenance = compilation.provenance;
    const observation = compilation.scopedObservation;
    const occurrence = witness.scopedOccurrence;
    // Native occurrence context pins signed execution bytes; admission pins the unsigned canonical authority.
    // Both exact associations are required when the original bridge retains its verified authority pair.
    const pair = receipt.authorityEvidence === undefined ? null
      : verifyScopedAuthorityPairEvidence(receipt.authorityEvidence, receipt.admission?.authorityHash);
    const authorityBinding = pair === null ? occurrence?.authorityHash === receipt.admission?.authorityHash
      : pair.executionCanonicalHash === receipt.admission?.authorityHash && occurrence?.authorityHash === pair.executionBytesHash;
    return HASH.test(witnessHash || "") && witnessHash === sha256Canonical(core)
      && witness.schemaVersion === 1 && witness.type === "verified-counted-inventory-agreement"
      && same(witness.recordInventory, compilation.recordInventory)
      && HASH.test(witness.planCanonicalHash || "") && HASH.test(witness.recordContractHash || "")
      && typeof witness.fullAnchor?.nativeReleaseId === "string"
      && witness.fullAnchor.nativeReleaseId === compilation.nativeReleaseId
      && HASH.test(witness.fullAnchor.nativeBridgeHash || "")
      && witness.fullAnchor.nativeBridgeHash === compilation.nativeBridgeHash
      && HASH.test(witness.manifestDigest || "") && witness.manifestDigest === receipt.admission?.manifestDigest
      && /^[a-f0-9]{40}$/u.test(witness.appSnapshotCommit || "")
      && witness.appSnapshotCommit === receipt.admission?.appSnapshotCommit
      && witness.attemptId === receipt.execution?.attemptId
      && occurrence?.occurrence === receipt.occurrence?.occurrence
      && occurrence.selectionHash === receipt.selectionHash
      && authorityBinding
      && occurrence.authorityEpoch === receipt.admission?.authorityEpoch
      && same(occurrence, receipt.execution.scopedOccurrence)
      && witness.manifestDigest === provenance?.manifestDigest
      && witness.appSnapshotCommit === provenance.appSnapshotCommit
      && witness.attemptId === provenance.attemptId && same(occurrence, provenance.scopedOccurrence)
      && HASH.test(witness.artifactReferences?.attemptBindingSha256 || "")
      && HASH.test(witness.artifactReferences?.dispatchBindingsSha256 || "")
      && same(witness.artifactReferences, provenance.artifactReferences)
      && observation?.attemptId === witness.attemptId && observation.manifestDigest === witness.manifestDigest
      && Array.isArray(witness.receiptHashes) && witness.receiptHashes.length === 2
      && new Set(witness.receiptHashes).size === 2 && witness.receiptHashes.every(value => HASH.test(value))
      && same(witness.receiptHashes, [...observation.receiptHashes].sort())
      && same(witness.receiptHashes, provenance.bindings.map(entry => (entry.binding || entry).receiptCanonicalHash).sort());
  } catch { return false; }
}

export function projectScopedCompilationReceipt(compiled, nativeReleaseDirectory) {
  return {
    ok: true, eligibleRecordCount: compiled.accounting.eligibleRecordCount, nativeReleaseDirectory,
    nativeReleaseId: compiled.reportCapability?.fullAnchor?.nativeReleaseId ?? null,
    nativeBridgeHash: compiled.reportCapability?.fullAnchor?.nativeBridgeHash ?? null,
    accounting: { ...compiled.accounting },
    ...(compiled.recordInventory ? { recordInventory: structuredClone(compiled.recordInventory),
      inventoryWitness: structuredClone(compiled.inventoryWitness), provenance: structuredClone(compiled.provenance),
      scopedObservation: structuredClone(compiled.reportCapability?.scopedObservation) } : {}),
    outcomes: (Array.isArray(compiled.nativeOutcomes) ? compiled.nativeOutcomes : []).map(outcome => ({
      recordId: outcome?.recordId ?? null, runtimeBindingPrepared: outcome?.runtimeBindingPrepared,
      reasonCodes: [...(outcome?.reasonCodes || [])] })),
  };
}
