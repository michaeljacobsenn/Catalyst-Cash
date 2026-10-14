// Prospective window structure and time inspection only. Neither function authenticates approval.
// A live admission must separately match a reviewed recorded window, ledger prefix and trusted transport.
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN } from "./a6FreshnessCapacity.js";

export const A6_PROSPECTIVE_WINDOW_RECORD_TYPE = "a6-prospective-acquisition-window-record";
export const A6_PROSPECTIVE_WINDOW_DECISION = "AUTHORIZE_EXACT_884_TO_1133_WINDOW_AND_SOURCE_SCOPE";
const KEYS = Object.freeze(["schemaVersion", "type", "windowId", "approvalDecision", "approvalReference",
  "approvalReceiptSha256", "approvedAt", "effectiveFrom", "expiresAt", "ledgerPath", "baselineLines",
  "baselineStarts", "baselineSha256", "baselineProgrammeStarts", "sourceIntakeSha256",
  "cancellationUrlSetSha256", "transportPolicySha256", "operatingCeilingBefore", "operatingCeiling",
  "globalCeiling", "reservationStarts", "programmeStarts", "reserveStarts", "scope", "phaseMaxima"]);
const fail = code => { throw new TypeError("a6_prospective_window_" + code); };
function dataObject(value, keys) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype || Reflect.ownKeys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key) && Object.getOwnPropertyDescriptor(value, key)?.enumerable
      && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), "value"))) fail("shape_invalid");
}
function exactData(value, expected) {
  if (expected === null || typeof expected !== "object") return value === expected;
  if (!value || Object.getPrototypeOf(value) !== Object.getPrototypeOf(expected)) return false;
  const keys = Reflect.ownKeys(expected);
  if (Reflect.ownKeys(value).length !== keys.length) return false;
  return keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, "value")
      && descriptor.enumerable === Object.getOwnPropertyDescriptor(expected, key).enumerable
      && exactData(descriptor.value, expected[key]);
  });
}
function instant(value) {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) fail("time_invalid");
  return parsed;
}
/** Metadata validation is not a source grant. Approval is authenticated only at recorded adoption. */
export function validateA6ProspectiveAcquisitionWindow(value) {
  dataObject(value, KEYS);
  const design = A6_PROSPECTIVE_WINDOW_DESIGN, capacity = A6_FRESHNESS_CAPACITY;
  if (value.schemaVersion !== 1 || value.type !== A6_PROSPECTIVE_WINDOW_RECORD_TYPE
    || value.approvalDecision !== A6_PROSPECTIVE_WINDOW_DECISION
    || typeof value.windowId !== "string" || !/^approved-prospective-freshness-window-[A-Za-z0-9._:-]{1,120}$/.test(value.windowId)
    || typeof value.approvalReference !== "string" || value.approvalReference.length < 32
    || value.approvalReference.length > 2048 || [...value.approvalReference].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) fail("approval_metadata_invalid");
  for (const field of ["approvalReceiptSha256", "transportPolicySha256"])
    if (typeof value[field] !== "string" || !/^[a-f0-9]{64}$/.test(value[field])) fail("approval_metadata_invalid");
  if (value.ledgerPath !== capacity.ledgerPath || value.baselineLines !== design.baselineStarts
    || value.baselineStarts !== design.baselineStarts || value.baselineSha256 !== design.baselineSha256
    || value.baselineProgrammeStarts !== 0 || value.sourceIntakeSha256 !== design.sourceIntakeSha256
    || value.cancellationUrlSetSha256 !== design.cancellationUrlSetSha256
    || value.operatingCeilingBefore !== design.operatingCeilingBefore || value.operatingCeiling !== design.proposedOperatingCeiling
    || value.globalCeiling !== capacity.globalCeiling || value.reservationStarts !== capacity.reservationStarts
    || value.programmeStarts !== capacity.programmeStarts || value.reserveStarts !== capacity.reserveStarts
    || value.scope !== capacity.scope || !exactData(value.phaseMaxima, design.phaseMaxima)) fail("design_binding_invalid");
  const approved = instant(value.approvedAt), effective = instant(value.effectiveFrom), expires = instant(value.expiresAt);
  if (approved !== effective || expires <= effective || expires - effective > design.maximumWindowMsAfterExplicitApproval)
    fail("window_invalid");
  return Object.freeze({ ...value, phaseMaxima: design.phaseMaxima });
}
export function a6ProspectiveWindowContainsInterval(input, validFrom, validUntil) {
  const value = validateA6ProspectiveAcquisitionWindow(input), from = instant(validFrom), until = instant(validUntil);
  return until > from && from >= instant(value.effectiveFrom) && until <= instant(value.expiresAt);
}
/** Even an in-window answer supplies no current grant, ledger allowance or activation authority. */
export function inspectA6ProspectiveWindowTime(input, now) {
  const value = validateA6ProspectiveAcquisitionWindow(input);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail("clock_invalid");
  const time = now.getTime(), starts = instant(value.effectiveFrom), ends = instant(value.expiresAt);
  return Object.freeze({ type: "a6-prospective-window-time-inspection",
    status: time < starts ? "FUTURE" : time >= ends ? "EXPIRED" : "IN_WINDOW_METADATA_ONLY",
    windowId: value.windowId, executionAuthority: false, grantAvailable: false, ledgerUsage: "NOT_READ" });
}
