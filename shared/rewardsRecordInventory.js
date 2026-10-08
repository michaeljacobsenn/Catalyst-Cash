import { hashCatalogValueSync } from "./catalogValueHash.js";

// Exact adopted rosters and addition values; inventory alone grants no eligibility.
const inventory = (contractId, recordDenominator, identitySetHash) =>
  Object.freeze({ contractId, recordDenominator, identitySetHash });
const LEGACY = inventory("rewards-inventory-legacy339-v1", 339,
  "ee2047a74f42395fc808b5850c4301eaf4e6a11815b42d227c3720b7832567f4");
const CURRENT = inventory("rewards-inventory-chase-q4-2026-341-v1", 341,
  "cf0bf341fe634e67401a7889a0cda90bc9ca16dddd20c4c4e109f21b25e9cb25");
const ADDITIONS_HASH = "3f27b2f913a3b2fd847bc1bcba23519769a6e423e854f0645aad742f99ab91af";
const isAddition = (row) => row.surfaceId === "ROTATING_CATEGORIES"
  && /^rotating:chase-freedom(?:-flex)?:2026-Q4$/.test(row.recordId);
const invalidInventory = (suffix) => new TypeError("rewards inventory " + suffix);
const key = (row) => row.surfaceId + "\0" + row.recordId;

export function resolveRewardsRecordInventory(records) {
  if (!Array.isArray(records) || records.some((row) => !row
    || typeof row.surfaceId !== "string" || typeof row.recordId !== "string"
    || !/^[a-f0-9]{64}$/.test(row.recordValueHash || ""))) throw invalidInventory("invalid");
  const sorted = [...records].sort((left, right) => key(left).localeCompare(key(right)));
  // The exact sorted tuple digest rejects duplicates and same-count substitutions.
  const identitySetHash = hashCatalogValueSync(sorted.map((row) => [row.surfaceId, row.recordId]));
  const contract = [LEGACY, CURRENT].find((candidate) =>
    candidate.identitySetHash === identitySetHash && candidate.recordDenominator === sorted.length);
  if (!contract) throw invalidInventory("identity invalid");
  if (contract === CURRENT && hashCatalogValueSync(sorted.filter(isAddition)
    .map((row) => [row.surfaceId, row.recordId, row.recordValueHash])) !== ADDITIONS_HASH) {
    throw invalidInventory("Q4 mismatch");
  }
  return contract;
}

export function legacyRewardsRecordSubset(records) {
  resolveRewardsRecordInventory(records);
  const subset = records.filter((row) => !isAddition(row));
  if (resolveRewardsRecordInventory(subset) !== LEGACY) throw invalidInventory("legacy");
  return subset;
}
