import { A6_PILOT_SCOPES } from "./a6PilotScopes.js";
import { validateA6FreshnessCapacity, validateA6ProspectiveAcquisitionWindow, validateA6FinitePilotWindow,
  a6FinitePilotProgrammeWindows, validateA6WindowCapacity } from "./a6FreshnessCapacity.js";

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
  const programme = allocation?.schemaVersion === 6;
  const capacityWindow = programme && [6, 9, 15].includes(allocation?.acquisitionWindow?.schemaVersion);
  const finite = allocation?.schemaVersion === 5 || programme;
  const prospective = allocation?.schemaVersion === 4 || finite;
  const successor = allocation?.schemaVersion === 3 || prospective;
  const keys = successor ? [...ALLOCATION_KEYS, "capacity", ...(prospective ? ["acquisitionWindow", ...(finite && !programme ? ["windowConsumedStarts", "windowGroupConsumedStarts"] : [])] : [])] : ALLOCATION_KEYS;
  if (!exact(allocation, keys) || ![2, 3, 4, 5, 6].includes(allocation.schemaVersion)
    || allocation.type !== "a6-pilot-start-allocation" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(allocation.allocationId || "")
    || !COMMIT.test(allocation.appSnapshotCommit || "") || !HASH.test(allocation.manifestDigest || "")
    || !HASH.test(allocation.runtimeRootHash || "") || !HASH.test(allocation.selectionHash || "")
    || !HASH.test(allocation.sourceGroupsHash || "") || !HASH.test(allocation.releaseBindingHash || "")
    || !HASH.test(allocation.ledgerPrefixSha256 || "") || !absolute(allocation.ledgerPath)
    || !count(allocation.ledgerPrefixRecords) || !count(allocation.ledgerPrefixStarts) || !count(allocation.globalConsumedStarts)
    || !count(allocation.pilotConsumedStarts) || !count(allocation.futurePilotStarts)
    || !count(allocation.choiceARemainingStarts) || !count(allocation.reserveStarts)
    || allocation.globalCeiling !== (capacityWindow ? allocation.acquisitionWindow.schemaVersion === 15 ? 1514 : allocation.acquisitionWindow.schemaVersion === 9 ? 1500 : 1278 : successor ? 1250 : 600) || !Array.isArray(allocation.groupConsumedStarts)
    || !Array.isArray(allocation.futureGroupStarts) || !SCOPE_GROUP_COUNTS.has(allocation.groupConsumedStarts.length)
    || allocation.futureGroupStarts.length !== allocation.groupConsumedStarts.length || allocation.groupConsumedStarts.some((value) => !count(value))
    || allocation.futureGroupStarts.some((value) => !count(value))) fail("invalid");
  if (successor) {
    const capacity = capacityWindow ? validateA6WindowCapacity(allocation.capacity, allocation.acquisitionWindow)
      : validateA6FreshnessCapacity(allocation.capacity);
    if (allocation.ledgerPath !== capacity.ledgerPath || allocation.globalConsumedStarts < capacity.baselineStarts
      || allocation.ledgerPrefixRecords < capacity.baselineLines || allocation.reserveStarts !== capacity.reserveStarts
      || allocation.futurePilotStarts > capacity.futurePilotMaxStarts || allocation.groupConsumedStarts.length !== 2
      || allocation.futureGroupStarts.some(value => value > capacity.futureGroupMaxStarts)
      || (!capacityWindow && allocation.globalConsumedStarts === capacity.baselineStarts && allocation.ledgerPrefixSha256 !== capacity.baselineSha256)
      || (binding && binding.scope !== capacity.scope)) fail("capacity_binding_invalid");
  }
  let acquisitionWindow = null;
  if (prospective) {
    acquisitionWindow = finite ? validateA6FinitePilotWindow(allocation.acquisitionWindow)
      : validateA6ProspectiveAcquisitionWindow(allocation.acquisitionWindow);
    const window = acquisitionWindow;
    if (allocation.ledgerPath !== window.ledgerPath || allocation.globalConsumedStarts < window.baselineStarts
      || allocation.ledgerPrefixRecords < window.baselineLines
      || (allocation.globalConsumedStarts === window.baselineStarts && allocation.ledgerPrefixSha256 !== window.baselineSha256)
      || allocation.globalConsumedStarts + allocation.futurePilotStarts > window.operatingCeiling
      || (!finite && (allocation.pilotConsumedStarts + allocation.futurePilotStarts > window.phaseMaxima.scoped
        || allocation.groupConsumedStarts.some((used, index) =>
          used + allocation.futureGroupStarts[index] > window.phaseMaxima.scopedGroups[index])))) fail("prospective_window_binding_invalid");
    if (programme && (a6FinitePilotProgrammeWindows(window)[0].windowId !== window.windowId
      || allocation.pilotConsumedStarts + allocation.futurePilotStarts > 20
      || allocation.groupConsumedStarts.some((used, index) => used + allocation.futureGroupStarts[index] > 10)))
      fail("finite_programme_binding_invalid");
    if (finite && !programme && (!count(allocation.windowConsumedStarts) || !Array.isArray(allocation.windowGroupConsumedStarts)
      || allocation.windowGroupConsumedStarts.length !== 2 || allocation.windowGroupConsumedStarts.some(used => !count(used))
      || allocation.windowGroupConsumedStarts.reduce((sum, used) => sum + used, 0) !== allocation.windowConsumedStarts
      || allocation.windowConsumedStarts > allocation.pilotConsumedStarts
      || allocation.windowGroupConsumedStarts.some((used, index) => used > allocation.groupConsumedStarts[index])
      || allocation.pilotConsumedStarts + allocation.futurePilotStarts > 20
      || allocation.groupConsumedStarts.some((used, index) => used + allocation.futureGroupStarts[index] > 10)
      || allocation.windowConsumedStarts + allocation.futurePilotStarts > window.phaseMaxima.scoped
      || allocation.windowGroupConsumedStarts.some((used, index) =>
        used + allocation.futureGroupStarts[index] > window.phaseMaxima.scopedGroups[index]))) fail("finite_window_binding_invalid");
  }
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
      + allocation.reserveStarts + (successor ? allocation.capacity.programmeStarts - allocation.futurePilotStarts : 0) !== allocation.globalCeiling
    || allocation.ledgerPrefixStarts !== allocation.globalConsumedStarts) fail("accounting_invalid");
  return Object.freeze({ ...allocation, ...(finite && !programme ? { windowGroupConsumedStarts: Object.freeze([...allocation.windowGroupConsumedStarts]) } : {}), ...(prospective ? { acquisitionWindow } : {}), groupConsumedStarts: Object.freeze([...allocation.groupConsumedStarts]),
    futureGroupStarts: Object.freeze([...allocation.futureGroupStarts]) });
}

export function admitA6PilotStart(allocationInput, { globalStarts, pilotStarts, groupIndex, groupStarts, ledgerPrefixSha256, windowId, windowStarts, windowGroupStarts } = {}) {
  const allocation = validateA6PilotAllocation(allocationInput);
  if (!count(globalStarts) || !count(pilotStarts) || !Number.isSafeInteger(groupIndex) || groupIndex < 0 || groupIndex >= allocation.groupConsumedStarts.length
    || !count(groupStarts) || ledgerPrefixSha256 !== allocation.ledgerPrefixSha256) fail("admission_input_invalid");
  if (globalStarts < allocation.globalConsumedStarts || pilotStarts < allocation.pilotConsumedStarts
    || groupStarts < allocation.groupConsumedStarts[groupIndex]) fail("accounting_rollback");
  if (globalStarts >= allocation.globalCeiling) fail("global_exhausted");
  if ([4, 5, 6].includes(allocation.schemaVersion) && globalStarts >= allocation.acquisitionWindow.operatingCeiling) fail("window_exhausted");
  if (allocation.schemaVersion === 6) {
    if (!a6FinitePilotProgrammeWindows(allocation.acquisitionWindow).slice(1).some(window => window.windowId === windowId)
      || !count(windowStarts) || !count(windowGroupStarts) || windowGroupStarts > windowStarts
      || windowStarts > pilotStarts - allocation.pilotConsumedStarts
      || windowGroupStarts > groupStarts - allocation.groupConsumedStarts[groupIndex]) fail("finite_observed_accounting_invalid");
    if (pilotStarts >= 20 || groupStarts >= 10 || windowStarts >= 4 || windowGroupStarts >= 2) fail("finite_exhausted");
  }
  if (allocation.schemaVersion === 5) {
    if (windowId !== allocation.acquisitionWindow.windowId || !count(windowStarts) || !count(windowGroupStarts)
      || windowStarts < allocation.windowConsumedStarts || windowGroupStarts < allocation.windowGroupConsumedStarts[groupIndex]
      || windowStarts - allocation.windowConsumedStarts !== pilotStarts - allocation.pilotConsumedStarts
      || windowGroupStarts - allocation.windowGroupConsumedStarts[groupIndex] !== groupStarts - allocation.groupConsumedStarts[groupIndex])
      fail("finite_observed_accounting_invalid");
    if (pilotStarts >= 20 || groupStarts >= 10 || windowStarts >= 4 || windowGroupStarts >= 2) fail("finite_exhausted");
  }
  if (pilotStarts >= allocation.pilotConsumedStarts + allocation.futurePilotStarts) fail("pilot_exhausted");
  if (groupStarts >= allocation.groupConsumedStarts[groupIndex] + allocation.futureGroupStarts[groupIndex]) fail("group_exhausted");
  return Object.freeze({ globalLimit: [4, 5, 6].includes(allocation.schemaVersion)
    ? Math.min(allocation.globalCeiling, allocation.acquisitionWindow.operatingCeiling) : allocation.globalCeiling,
    pilotLimit: allocation.pilotConsumedStarts + allocation.futurePilotStarts,
    groupLimit: allocation.groupConsumedStarts[groupIndex] + allocation.futureGroupStarts[groupIndex] });
}
