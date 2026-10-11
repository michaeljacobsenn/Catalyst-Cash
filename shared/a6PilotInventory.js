import { LEGACY_REWARDS_RECORD_INVENTORY, CURRENT_REWARDS_RECORD_INVENTORY, resolveRewardsInventoryDescriptor } from "./rewardsRecordInventoryContracts.js";
import { isExactA6PilotScope } from "./a6PilotScopes.js";

// The selected acquisition scope stays the same. The signed manifest digest binds
// its inventory version; a bare count cannot establish current inventory authority.
export function pilotInventoryContract(manifest) {
  const legacy = LEGACY_REWARDS_RECORD_INVENTORY;
  const current = CURRENT_REWARDS_RECORD_INVENTORY;
  let contract;
  if (manifest?.schemaVersion === 1 && manifest.recordInventory === undefined) {
    contract = legacy;
  } else if (manifest?.schemaVersion === 2
    && resolveRewardsInventoryDescriptor(manifest.recordInventory) === current
    && isExactA6PilotScope("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
      manifest.selectedRecords?.map(record => record.recordId))) {
    contract = current;
  } else {
    throw new TypeError("bounded pilot inventory version invalid");
  }
  const policy = manifest.policy;
  if (!policy || policy.globalRecordDenominator !== contract.recordDenominator
    || policy.currentEligibleRecordCount !== 0
    || policy.currentUnavailableRecordCount !== contract.recordDenominator
    || policy.rotatingDemonstration !== "WITHHELD"
    || (contract === current && (policy.selectedTargetCount !== 2
      || policy.expectedEligibleAfterCompleteAuthority !== 2
      || policy.aggregateComparisons !== "CLOSED_UNLESS_THE_DECLARED_COMPARISON_UNIVERSE_IS_COMPLETE"))) {
    throw new TypeError("bounded pilot inventory policy invalid");
  }
  return contract;
}

export function assertPilotInventoryContract(manifest, actualInventory) {
  const expected = pilotInventoryContract(manifest);
  if (resolveRewardsInventoryDescriptor(actualInventory) !== expected) {
    throw new TypeError("bounded pilot inventory roster drifted");
  }
  return expected;
}
