import { A6_PILOT_SCOPES } from "./a6PilotScopes.js";

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;

const ALLOCATION_KEYS = [
  "allocationId", "appSnapshotCommit", "choiceARemainingStarts", "futureGroupStarts", "futurePilotStarts",
  "globalConsumedStarts", "globalCeiling", "groupConsumedStarts", "ledgerPath", "ledgerPrefixSha256",
  "ledgerPrefixRecords", "ledgerPrefixStarts", "manifestDigest", "pilotConsumedStarts", "releaseBindingHash", "reserveStarts",
  "runtimeRootHash", "schemaVersion", "selectionHash", "sourceGroupsHash", "type",
];

function plain(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function exact(value, keys) {
  return plain(value) && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function absolute(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  const segments = value.split("/").slice(1);
  return !value.endsWith("/") && segments.every((segment) => segment && segment !== "." && segment !== "..");
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function fail(code) {
  throw new TypeError("a6_allocation_" + code);
}

/**
 * Validates the signed authority's immutable accounting checkpoint. The caller
 * must separately compare the retained ledger prefix before admitting a START.
 */
// Per-group counters, one per source group of the manifest the allocation is bound to (by digest and groups hash).
// Their length is an approved scope's size; callers holding the manifest bind it to its exact groups.
const SCOPE_GROUP_COUNTS = new Set(Object.values(A6_PILOT_SCOPES).map((scope) => scope.recordIds.length));

export function validateA6PilotAllocation(allocation, binding) {
  if (!exact(allocation, ALLOCATION_KEYS) || allocation.schemaVersion !== 2
    || allocation.type !== "a6-pilot-start-allocation" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(allocation.allocationId || "")
    || !COMMIT.test(allocation.appSnapshotCommit || "") || !HASH.test(allocation.manifestDigest || "")
    || !HASH.test(allocation.runtimeRootHash || "") || !HASH.test(allocation.selectionHash || "")
    || !HASH.test(allocation.sourceGroupsHash || "") || !HASH.test(allocation.releaseBindingHash || "")
    || !HASH.test(allocation.ledgerPrefixSha256 || "") || !absolute(allocation.ledgerPath)
    || !count(allocation.ledgerPrefixRecords) || !count(allocation.ledgerPrefixStarts) || !count(allocation.globalConsumedStarts)
    || !count(allocation.pilotConsumedStarts) || !count(allocation.futurePilotStarts)
    || !count(allocation.choiceARemainingStarts) || !count(allocation.reserveStarts)
    || allocation.globalCeiling !== 600 || !Array.isArray(allocation.groupConsumedStarts)
    || !Array.isArray(allocation.futureGroupStarts) || !SCOPE_GROUP_COUNTS.has(allocation.groupConsumedStarts.length)
    || allocation.futureGroupStarts.length !== allocation.groupConsumedStarts.length || allocation.groupConsumedStarts.some((value) => !count(value))
    || allocation.futureGroupStarts.some((value) => !count(value))) fail("invalid");
  if (binding && (
    allocation.appSnapshotCommit !== binding.appSnapshotCommit || allocation.manifestDigest !== binding.manifestDigest
    || allocation.runtimeRootHash !== binding.runtimeRootHash || allocation.selectionHash !== binding.selectionHash
    || allocation.sourceGroupsHash !== binding.sourceGroupsHash || allocation.releaseBindingHash !== binding.releaseBindingHash
    || allocation.ledgerPath !== binding.ledgerPath
  )) fail("binding_invalid");
  const consumedPilot = allocation.groupConsumedStarts.reduce((total, value) => total + value, 0);
  const futurePilot = allocation.futureGroupStarts.reduce((total, value) => total + value, 0);
  if (!Number.isSafeInteger(consumedPilot) || !Number.isSafeInteger(futurePilot)
    || allocation.pilotConsumedStarts !== consumedPilot || allocation.futurePilotStarts !== futurePilot
    || allocation.globalConsumedStarts < allocation.pilotConsumedStarts
    || allocation.globalConsumedStarts + allocation.futurePilotStarts + allocation.choiceARemainingStarts
      + allocation.reserveStarts !== allocation.globalCeiling
    || allocation.ledgerPrefixStarts !== allocation.globalConsumedStarts) fail("accounting_invalid");
  return Object.freeze({ ...allocation, groupConsumedStarts: Object.freeze([...allocation.groupConsumedStarts]),
    futureGroupStarts: Object.freeze([...allocation.futureGroupStarts]) });
}

export function admitA6PilotStart(allocationInput, { globalStarts, pilotStarts, groupIndex, groupStarts, ledgerPrefixSha256 } = {}) {
  const allocation = validateA6PilotAllocation(allocationInput);
  if (!count(globalStarts) || !count(pilotStarts) || !Number.isSafeInteger(groupIndex) || groupIndex < 0 || groupIndex >= allocation.groupConsumedStarts.length
    || !count(groupStarts) || ledgerPrefixSha256 !== allocation.ledgerPrefixSha256) fail("admission_input_invalid");
  if (globalStarts < allocation.globalConsumedStarts || pilotStarts < allocation.pilotConsumedStarts
    || groupStarts < allocation.groupConsumedStarts[groupIndex]) fail("accounting_rollback");
  if (globalStarts >= allocation.globalCeiling) fail("global_exhausted");
  if (pilotStarts >= allocation.pilotConsumedStarts + allocation.futurePilotStarts) fail("pilot_exhausted");
  if (groupStarts >= allocation.groupConsumedStarts[groupIndex] + allocation.futureGroupStarts[groupIndex]) fail("group_exhausted");
  return Object.freeze({ globalLimit: allocation.globalCeiling,
    pilotLimit: allocation.pilotConsumedStarts + allocation.futurePilotStarts,
    groupLimit: allocation.groupConsumedStarts[groupIndex] + allocation.futureGroupStarts[groupIndex] });
}
