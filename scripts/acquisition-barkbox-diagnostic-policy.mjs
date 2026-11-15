// Inactive metadata for one later BarkBox diagnostic. A new reviewed adoption is required.
import { types } from "node:util";
import { A6_C249_CAPACITY, A6_C249_CAPACITY_SHA256, A6_C249_SOURCE_DECISION,
  validateA6RefreshSourceWindow } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";

export const BARKBOX_DIAGNOSTIC_SCHEMA = 10;
export const BARKBOX_DIAGNOSTIC_DECISION = "AUTHORIZE_ONE_NEW_BARKBOX_HEAD_AFTER_1245";
export const BARKBOX_DIAGNOSTIC_POLICY = Object.freeze({
  schemaVersion: 1, type: "a6-one-barkbox-head-diagnostic-after-stopped-refresh",
  initialUrl: "https://www.barkbox.com/account", method: "HEAD", maximumStarts: 1,
  followRedirects: false, retry: false, fallback: false, authentication: false, pilotAuthority: false,
  maximumWindowMs: 3600000, maximumRetainedLocationBytes: 65536,
  rawLocationStorage: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE",
  capacityPolicySha256: A6_C249_CAPACITY_SHA256,
  baselineStarts: 1245, predecessorStarts: 121, predecessorClaims: 73,
});
export const BARKBOX_DIAGNOSTIC_POLICY_SHA256 = hashCatalogValueSync(BARKBOX_DIAGNOSTIC_POLICY);
const PHASE_MAXIMA = Object.freeze({
  integration: 1, registrationOnePay: 0, registrationPayPal: 0, anchor: 0,
  scoped: 0, scopedGroups: Object.freeze([0, 0]),
});
const fail = () => { throw new TypeError("BarkBox diagnostic record binding refused"); };

export function validateBarkBoxDiagnosticWindow(value) {
  if (!value || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) fail();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string" || !descriptors[key].enumerable
    || !Object.hasOwn(descriptors[key], "value"))) fail();
  if (value.schemaVersion !== BARKBOX_DIAGNOSTIC_SCHEMA || value.approvalDecision !== BARKBOX_DIAGNOSTIC_DECISION
    || value.diagnosticPolicySha256 !== BARKBOX_DIAGNOSTIC_POLICY_SHA256
    || value.transportPolicySha256 !== BARKBOX_DIAGNOSTIC_POLICY_SHA256
    || value.baselineStarts !== BARKBOX_DIAGNOSTIC_POLICY.baselineStarts
    || value.baselineLines !== BARKBOX_DIAGNOSTIC_POLICY.baselineStarts
    || value.operatingCeilingBefore !== A6_C249_CAPACITY.operatingCeiling
    || hashCatalogValueSync(value.phaseMaxima) !== hashCatalogValueSync(PHASE_MAXIMA)) fail();
  const { diagnosticPolicySha256: _diagnosticPolicySha256, ...source } = value;
  // Keep the existing shape, custody, time, capacity, reservation and scope checks.
  validateA6RefreshSourceWindow({ ...source, schemaVersion: 8, approvalDecision: A6_C249_SOURCE_DECISION,
    baselineStarts: 1124, baselineLines: 1124, operatingCeilingBefore: 1195,
    phaseMaxima: { ...PHASE_MAXIMA, integration: 237 } });
  if (Date.parse(value.expiresAt) - Date.parse(value.effectiveFrom) > BARKBOX_DIAGNOSTIC_POLICY.maximumWindowMs) fail();
  return Object.freeze({ ...value, phaseMaxima: PHASE_MAXIMA,
    refreshPredecessor: Object.freeze({ ...value.refreshPredecessor }) });
}
