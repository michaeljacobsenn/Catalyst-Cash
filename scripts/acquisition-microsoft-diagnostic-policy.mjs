import { types } from "node:util";
import { A6_C249_CAPACITY_SHA256, A6_C249_SOURCE_DECISION, A6_C265_FINITE_CAPACITY,
  A6_C265_FINITE_CAPACITY_SHA256, validateA6RefreshSourceWindow } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";

export const MICROSOFT_DIAGNOSTIC_SCHEMA = 17;
export const MICROSOFT_DIAGNOSTIC_DECISION = "AUTHORIZE_ONE_NEW_MICROSOFT_GET_AFTER_C321_STOP";
export const C321_STOPPED_SOURCE = Object.freeze({
  windowId: "approved-prospective-freshness-window-C321-C265-SCOPED-RENEWAL",
  recordSha256: "6de866b49df49fa6b0c6ed481f94c7aaa302953c3e1a6c227bb2bde56769e471",
  expiresAt: "2026-11-21T00:07:22.595Z",
  ledgerSha256: "fccd7be04b24280495bc1a7da7e469cd114e4c16489b495c24cebe9e09e8038d",
  journalBytes: 791762,
  journalSha256: "fa7ae5ced760207153f12258f03e25549ceefb500dfea8e49235464ed6ed71ed",
  starts: 1372, newStarts: 5,
});
export const MICROSOFT_DIAGNOSTIC_POLICY = Object.freeze({
  schemaVersion: 1, type: "a6-one-microsoft-get-after-c321-stop",
  initialUrl: "https://account.microsoft.com/services", method: "GET", maximumStarts: 1,
  followRedirects: false, retry: false, fallback: false, authentication: false, pilotAuthority: false,
  maximumWindowMs: 3600000, maximumRetainedLocationBytes: 8192,
  rawLocationStorage: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE",
  capacityPolicySha256: A6_C265_FINITE_CAPACITY_SHA256,
  predecessorRecordSha256: C321_STOPPED_SOURCE.recordSha256,
});
export const MICROSOFT_DIAGNOSTIC_POLICY_SHA256 = hashCatalogValueSync(MICROSOFT_DIAGNOSTIC_POLICY);
export const MICROSOFT_DIAGNOSTIC_CAPACITY = Object.freeze({
  ...A6_C265_FINITE_CAPACITY,
  integrationMaximumFinalStarts: C321_STOPPED_SOURCE.starts + MICROSOFT_DIAGNOSTIC_POLICY.maximumStarts,
});
const PHASES = Object.freeze({ integration: 1, registrationOnePay: 0, registrationPayPal: 0,
  anchor: 0, scoped: 0, scopedGroups: Object.freeze([0, 0]) });

export const isMicrosoftDiagnostic = record => record?.schemaVersion === MICROSOFT_DIAGNOSTIC_SCHEMA;
const refuse = () => { throw new TypeError("Microsoft diagnostic record binding refused"); };

export function validateMicrosoftDiagnosticWindow(input) {
  if (!input || types.isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype) refuse();
  const descriptors = Object.getOwnPropertyDescriptors(input);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string" || !descriptors[key].enumerable
    || !Object.hasOwn(descriptors[key], "value"))) refuse();
  const { diagnosticPolicySha256, ...source } = input;
  const opening = C321_STOPPED_SOURCE, capacity = MICROSOFT_DIAGNOSTIC_CAPACITY;
  // Reuse the existing record shape, strict UTC representation, scope and ledger custody checks.
  validateA6RefreshSourceWindow({ ...source, schemaVersion: 8, approvalDecision: A6_C249_SOURCE_DECISION,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256, baselineStarts: 1124, baselineLines: 1124,
    operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
    phaseMaxima: { ...PHASES, integration: 237 } });
  const prior = source.refreshPredecessor;
  if (!isMicrosoftDiagnostic(source) || source.approvalDecision !== MICROSOFT_DIAGNOSTIC_DECISION
    || diagnosticPolicySha256 !== MICROSOFT_DIAGNOSTIC_POLICY_SHA256
    || source.transportPolicySha256 !== MICROSOFT_DIAGNOSTIC_POLICY_SHA256
    || source.capacityPolicySha256 !== A6_C265_FINITE_CAPACITY_SHA256
    || source.baselineStarts !== opening.starts || source.baselineLines !== opening.starts
    || source.baselineSha256 !== opening.ledgerSha256 || source.baselineProgrammeStarts !== 0
    || source.operatingCeilingBefore !== capacity.operatingCeiling || source.operatingCeiling !== capacity.operatingCeiling
    || source.globalCeiling !== capacity.globalCeiling
    || Date.parse(source.effectiveFrom) < Date.parse(opening.expiresAt)
    || source.approvedAt !== source.effectiveFrom
    || Date.parse(source.expiresAt) - Date.parse(source.effectiveFrom) > MICROSOFT_DIAGNOSTIC_POLICY.maximumWindowMs
    || prior.windowId !== opening.windowId || prior.recordSha256 !== opening.recordSha256
    || prior.journalPrefixBytes !== opening.journalBytes || prior.journalPrefixSha256 !== opening.journalSha256
    || hashCatalogValueSync(source.phaseMaxima) !== hashCatalogValueSync(PHASES)) refuse();
  return Object.freeze({ ...input, phaseMaxima: PHASES, refreshPredecessor: Object.freeze({ ...prior }) });
}
