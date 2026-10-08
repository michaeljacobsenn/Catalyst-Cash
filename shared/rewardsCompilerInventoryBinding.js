import { normalizeTrustedRewardsBaseline, hashAvailabilityRecordSet, hashRecordAvailabilityStates } from "./recordAvailability.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";
import { deriveRewardsAvailabilityRecords } from "./rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "./rewardsRecordInventory.js";

// V2 context is actual authoritative inventory, not caller-claimed contract fields.
export function resolveCompilerInventoryBinding({ trustedRewardsBaseline, envelope } = {}) {
  const baseline = normalizeTrustedRewardsBaseline(trustedRewardsBaseline);
  const records = deriveRewardsAvailabilityRecords(envelope?.REWARDS_CATALOG);
  const inventory = resolveRewardsRecordInventory(records);
  const section = envelope?.RECORD_CURRENTNESS?.sections?.find((entry) => entry?.payloadKey === "REWARDS_CATALOG");
  const projection = section?.recordAvailability;
  if (envelope?.RECORD_CURRENTNESS?.schemaVersion !== 2 || section?.authorizationMode !== "PER_RECORD"
    || projection?.schemaVersion !== 1 || projection?.type !== "rewards-record-availability"
    || projection?.authorizationMode !== "PER_RECORD") throw new TypeError("a6_compiler_inventory_header_invalid");
  const states = projection.recordStates;
  if (resolveRewardsRecordInventory(baseline.records) !== inventory
    || resolveRewardsRecordInventory(states) !== inventory
    || hashAvailabilityRecordSet(states) !== hashAvailabilityRecordSet(records)
    || projection.recordStatesHash !== hashRecordAvailabilityStates(states)
    || projection.baseline?.kind !== baseline.kind
    || projection.baseline?.releaseDigest !== baseline.releaseDigest
    || projection.baseline?.recordSetHash !== baseline.recordSetHash) {
    throw new TypeError("a6_compiler_inventory_binding_mismatch");
  }
  const eligible = states.filter((state) => state.status === "ELIGIBLE").length;
  const unavailable = states.filter((state) => state.status === "UNAVAILABLE").length;
  if (eligible + unavailable !== inventory.recordDenominator
    || projection.eligibleRecordCount !== eligible || projection.unavailableRecordCount !== unavailable) {
    throw new TypeError("a6_compiler_inventory_coverage_mismatch");
  }
  const { signature: _signature, ...unsignedEnvelope } = envelope;
  return Object.freeze({ ...inventory, eligibleRecordCount: eligible, unavailableRecordCount: unavailable,
    baselineHash: hashCatalogValueSync(baseline), envelopeHash: hashCatalogValueSync(unsignedEnvelope) });
}

export function validateCompilerInventoryBinding(attestation, context) {
  const actual = resolveCompilerInventoryBinding(context);
  if (attestation.appSnapshotCommit !== context.envelope.RECORD_CURRENTNESS.appSnapshotCommit
    || actual.recordDenominator !== 341 || attestation.inventoryContract !== actual.contractId
    || attestation.inventoryIdentitySetHash !== actual.identitySetHash
    || attestation.recordDenominator !== actual.recordDenominator
    || attestation.eligibleRecordCount !== actual.eligibleRecordCount
    || attestation.unavailableRecordCount !== actual.unavailableRecordCount
    || attestation.baselineHash !== actual.baselineHash || attestation.envelopeHash !== actual.envelopeHash) {
    throw new TypeError("a6_compiler_inventory_binding_mismatch");
  }
  return actual;
}
