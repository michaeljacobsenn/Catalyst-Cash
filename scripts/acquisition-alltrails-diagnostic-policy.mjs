// Inactive fixed suffix only. Metadata does not authorize a request or start a clock.
import { A6_C237_CAPACITY, A6_C237_CAPACITY_SHA256, A6_C237_SOURCE_DECISION,
  validateA6CapacitySourceWindow } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";

export const ALLTRAILS_DIAGNOSTIC_POLICY = Object.freeze({ schemaVersion: 1,
  type: "a6-one-alltrails-get-diagnostic-after-1123", initialUrl: "https://www.alltrails.com/account",
  method: "GET", maximumStarts: 1, followRedirects: false, retry: false, fallback: false,
  preliminaryHead: false, authentication: false, pilotAuthority: false, maximumWindowMs: 3600000,
  maximumRetainedLocationBytes: 65536, rawLocationStorage: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE",
  predecessorTransportPolicySha256: "7b1d1ecd9912c5bdffb3039e9d3e04021bccc5cd4b0c959d559b238f57278c0f",
  capacityPolicySha256: A6_C237_CAPACITY_SHA256 });
export const ALLTRAILS_DIAGNOSTIC_POLICY_SHA256 = hashCatalogValueSync(ALLTRAILS_DIAGNOSTIC_POLICY);
export const ALLTRAILS_DIAGNOSTIC_DECISION = "AUTHORIZE_ONE_NEW_ALLTRAILS_GET_AFTER_1123";
const fail = () => { throw new TypeError("AllTrails diagnostic record binding refused"); };
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
export function validateAllTrailsDiagnosticWindow(value) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) fail();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string" || !descriptors[key].enumerable
    || !Object.hasOwn(descriptors[key], "value"))) fail();
  if (value.schemaVersion !== 7 || value.approvalDecision !== ALLTRAILS_DIAGNOSTIC_DECISION
    || value.diagnosticPolicySha256 !== ALLTRAILS_DIAGNOSTIC_POLICY_SHA256
    || value.transportPolicySha256 !== ALLTRAILS_DIAGNOSTIC_POLICY_SHA256
    || value.baselineStarts !== 1123 || value.baselineLines !== 1123 || !hash(value.baselineSha256)
    || value.operatingCeiling !== 1195 || value.globalCeiling !== 1278
    || hashCatalogValueSync(value.phaseMaxima) !== hashCatalogValueSync({ integration: 1,
      registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] })) fail();
  const effective = typeof value.effectiveFrom === "string" ? Date.parse(value.effectiveFrom) : NaN;
  const expires = typeof value.expiresAt === "string" ? Date.parse(value.expiresAt) : NaN;
  if (!Number.isFinite(effective) || !Number.isFinite(expires) || expires - effective > 3600000) fail();
  const { diagnosticPolicySha256: _policy, ...source } = value;
  // Preserve all existing exact shape, approval/time/reservation/scope checks.
  validateA6CapacitySourceWindow({ ...source, schemaVersion: 5, approvalDecision: A6_C237_SOURCE_DECISION,
    baselineStarts: 913, baselineLines: 913,
    phaseMaxima: { integration: 226, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] } });
  return Object.freeze({ ...value, phaseMaxima: Object.freeze({ ...value.phaseMaxima, scopedGroups: Object.freeze([0, 0]) }),
    sourcePredecessor: Object.freeze({ ...value.sourcePredecessor }) });
}
export function allTrailsDiagnosticCapacity(value) {
  validateAllTrailsDiagnosticWindow(value);
  return A6_C237_CAPACITY;
}
