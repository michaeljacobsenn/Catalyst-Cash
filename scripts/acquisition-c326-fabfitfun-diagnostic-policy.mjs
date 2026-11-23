import { types } from "node:util";
import { A6_C249_CAPACITY_SHA256, A6_C249_SOURCE_DECISION, A6_C265_FINITE_CAPACITY,
  validateA6RefreshSourceWindow } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";

export const C326_DIAGNOSTIC_SCHEMA = 21;
export const C326_DIAGNOSTIC_DECISION = "AUTHORIZE_EXACT_C326_ONE_FABFITFUN_HEAD_NO_FOLLOW";
export const C325_STOPPED_SOURCE = Object.freeze({
  windowId: "approved-prospective-freshness-window-C325-PARTIAL-SOURCE-RENEWAL",
  recordSha256: "d3555d855c24029e853c940716484bc074384aa52cd1674982048d49cddd94ac",
  expiresAt: "2026-11-21T21:13:41.201Z",
  starts: 1428, ledgerBytes: 601313,
  ledgerSha256: "225fec2d20b7fb7492ab1b048f317fd953d2a0fb18b5d9477312526fc40e04e6",
  journalBytes: 903422,
  journalSha256: "997ccb368fdbae8d8f6a2a3084996254c44ca7158be9ea8742aa29413c4affdc",
});
export const C326_DIAGNOSTIC_CAPACITY = Object.freeze({
  ...A6_C265_FINITE_CAPACITY,
  globalCeiling: 1532, integrationMaximumFinalStarts: 1429,
});
export const C326_DIAGNOSTIC_CAPACITY_SHA256 = hashCatalogValueSync(C326_DIAGNOSTIC_CAPACITY);
export const C326_DIAGNOSTIC_POLICY = Object.freeze({
  schemaVersion: 1, type: "c326-one-fabfitfun-head-diagnostic",
  initialUrl: "https://legal.fabfitfun.com/", method: "HEAD", maximumStarts: 1,
  predecessorRecordSha256: C325_STOPPED_SOURCE.recordSha256,
  capacityPolicySha256: C326_DIAGNOSTIC_CAPACITY_SHA256,
  maximumWindowMs: 3_600_000, maximumRetainedLocationBytes: 8192,
  rawLocationStorage: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE",
  retry: false, followRedirects: false, authentication: false, fallback: false,
  publicationEvidence: false, pilotAuthority: false,
});
export const C326_DIAGNOSTIC_POLICY_SHA256 = hashCatalogValueSync(C326_DIAGNOSTIC_POLICY);
const phases = Object.freeze({ integration: 1, registrationOnePay: 0, registrationPayPal: 0,
  anchor: 0, scoped: 0, scopedGroups: Object.freeze([0, 0]) });
export const isC326FabFitFunDiagnostic = record => record?.schemaVersion === C326_DIAGNOSTIC_SCHEMA;
const refuse = () => { throw new TypeError("C326 FabFitFun diagnostic binding refused"); };

export function validateC326FabFitFunDiagnostic(input) {
  if (!input || types.isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype) refuse();
  const descriptors = Object.getOwnPropertyDescriptors(input);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string" || !descriptors[key].enumerable
    || !Object.hasOwn(descriptors[key], "value"))) refuse();
  const { diagnosticPolicySha256, ...shape } = input;
  validateA6RefreshSourceWindow({ ...shape, schemaVersion: 8, approvalDecision: A6_C249_SOURCE_DECISION,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256, baselineStarts: 1124, baselineLines: 1124,
    operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
    phaseMaxima: { ...phases, integration: 237 } });
  const prior = C325_STOPPED_SOURCE, cap = C326_DIAGNOSTIC_CAPACITY, predecessor = shape.refreshPredecessor;
  const starts = Date.parse(shape.effectiveFrom), ends = Date.parse(shape.expiresAt);
  if (!isC326FabFitFunDiagnostic(shape) || shape.approvalDecision !== C326_DIAGNOSTIC_DECISION
    || diagnosticPolicySha256 !== C326_DIAGNOSTIC_POLICY_SHA256 || shape.transportPolicySha256 !== diagnosticPolicySha256
    || shape.capacityPolicySha256 !== C326_DIAGNOSTIC_CAPACITY_SHA256
    || shape.baselineStarts !== prior.starts || shape.baselineLines !== prior.starts
    || shape.baselineSha256 !== prior.ledgerSha256 || shape.baselineProgrammeStarts !== 0
    || shape.operatingCeilingBefore !== cap.operatingCeiling || shape.operatingCeiling !== cap.operatingCeiling
    || shape.globalCeiling !== cap.globalCeiling || shape.approvedAt !== shape.effectiveFrom
    || starts < Date.parse(prior.expiresAt) || ends - starts > C326_DIAGNOSTIC_POLICY.maximumWindowMs
    || predecessor.windowId !== prior.windowId || predecessor.recordSha256 !== prior.recordSha256
    || predecessor.journalPrefixBytes !== prior.journalBytes || predecessor.journalPrefixSha256 !== prior.journalSha256
    || hashCatalogValueSync(shape.phaseMaxima) !== hashCatalogValueSync(phases)) refuse();
  return Object.freeze({ ...input, phaseMaxima: phases, refreshPredecessor: Object.freeze({ ...predecessor }) });
}
