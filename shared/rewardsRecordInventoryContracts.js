// Closed inventory identities. These describe a roster; they grant no record eligibility.
const inventory = (contractId, recordDenominator, identitySetHash) =>
  Object.freeze({ contractId, recordDenominator, identitySetHash });
export const REWARDS_RECORD_INVENTORIES = Object.freeze({
  legacy339: inventory("rewards-inventory-legacy339-v1", 339,
    "ee2047a74f42395fc808b5850c4301eaf4e6a11815b42d227c3720b7832567f4"),
  current341: inventory("rewards-inventory-chase-q4-2026-341-v1", 341,
    "cf0bf341fe634e67401a7889a0cda90bc9ca16dddd20c4c4e109f21b25e9cb25"),
});

export function resolveRewardsInventoryDescriptor(value) {
  const fields = ["contractId", "identitySetHash", "recordDenominator"];
  if (!value || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join("\n") !== fields.join("\n")) {
    throw new TypeError("rewards inventory descriptor invalid");
  }
  const contract = Object.values(REWARDS_RECORD_INVENTORIES).find(candidate =>
    fields.every(field => value[field] === candidate[field]));
  if (!contract) throw new TypeError("rewards inventory descriptor unknown");
  return contract;
}
