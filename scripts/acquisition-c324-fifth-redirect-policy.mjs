import { createHash } from "node:crypto";
import { types } from "node:util";
import { A6_C249_CAPACITY_SHA256, A6_C249_SOURCE_DECISION, A6_C265_FINITE_CAPACITY,
  A6_C265_FINITE_CAPACITY_SHA256, validateA6RefreshSourceWindow } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { MICROSOFT_DIAGNOSTIC_POLICY } from "./acquisition-microsoft-diagnostic-policy.mjs";

export const C324_DIAGNOSTIC_SCHEMA = 19;
export const C324_DIAGNOSTIC_DECISION = "AUTHORIZE_EXACT_C324_MICROSOFT_FIFTH_REDIRECT_DIAGNOSTIC";
export const C323_STOPPED_SUCCESSOR = Object.freeze({
  windowId: "approved-prospective-freshness-window-C323-PARTIAL-SOURCE-RENEWAL",
  recordSha256: "9cdf76a7229696e11c95e87315bb3d12fd8e6f8861f27999c74017207a9355ff",
  expiresAt: "2026-11-21T08:36:28.493Z",
  starts: 1378, ledgerBytes: 553215,
  ledgerSha256: "10ea31a97bb30369d033b0a3e717690e43a94e03e947d9e84fbbcd6177442ce9",
  journalBytes: 807865,
  journalSha256: "9938a4bb1570667e20439870039b5bd605873635acf5d02780db815c123ee5b0",
});
const hops = Object.freeze([
  ["account.microsoft.com", "3b1aeccb742dd4e6ff2ef93fca263ce696d4c31c262cc7a7251dbb418a883b64"],
  ["login.microsoftonline.com", "e3e2232e64fa33af134dc31077b946b4936e86b783a9d2f0b8e86f2c40986e1e"],
  ["login.live.com", "b3158f1529846c596529a1a7a341b02549ed51327111609f6cf9db16e105545b"],
  ["account.microsoft.com", "060e28eb55e6c2b6d13fb44704bf70973d29d5a3c71f883580619d6000afb9c1"],
  ["account.microsoft.com", "3b1aeccb742dd4e6ff2ef93fca263ce696d4c31c262cc7a7251dbb418a883b64"],
].map(([host, pathSha256]) => Object.freeze({ host, pathSha256 })));
export const C324_DIAGNOSTIC_POLICY = Object.freeze({ schemaVersion: 1, type: "c324-diagnostic-fifth-microsoft-redirect",
  initialUrl: MICROSOFT_DIAGNOSTIC_POLICY.initialUrl, method: "GET", maximumStarts: hops.length, hops,
  predecessorRecordSha256: C323_STOPPED_SUCCESSOR.recordSha256, maximumWindowMs: 3600000,
  maximumRetainedLocationBytes: MICROSOFT_DIAGNOSTIC_POLICY.maximumRetainedLocationBytes,
  rawLocationStorage: MICROSOFT_DIAGNOSTIC_POLICY.rawLocationStorage,
  privateTerminalLocationOnly: true, neverSixth: true, noPublicationEvidence: true,
  retry: false, fallback: false, authentication: false, pilotAuthority: false,
});
export const C324_DIAGNOSTIC_POLICY_SHA256 = hashCatalogValueSync(C324_DIAGNOSTIC_POLICY);
export const C324_DIAGNOSTIC_CAPACITY = Object.freeze({ ...A6_C265_FINITE_CAPACITY,
  integrationMaximumFinalStarts: C323_STOPPED_SUCCESSOR.starts + hops.length,
});
const phases = Object.freeze({ integration: hops.length, registrationOnePay: 0, registrationPayPal: 0,
  anchor: 0, scoped: 0, scopedGroups: Object.freeze([0, 0]) });
const refuse = () => { throw new TypeError("C324 fifth-redirect diagnostic binding refused"); };
export const isC324FifthRedirectDiagnostic = record => record?.schemaVersion === C324_DIAGNOSTIC_SCHEMA;

export function validateC324FifthRedirectDiagnostic(record) {
  if (!record || types.isProxy(record) || Object.getPrototypeOf(record) !== Object.prototype) refuse();
  const descriptors = Object.getOwnPropertyDescriptors(record);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string" || !descriptors[key].enumerable
    || !Object.hasOwn(descriptors[key], "value"))) refuse();
  const { diagnosticPolicySha256, ...shape } = record;
  validateA6RefreshSourceWindow({ ...shape, schemaVersion: 8, approvalDecision: A6_C249_SOURCE_DECISION,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256, baselineStarts: 1124, baselineLines: 1124,
    operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
    phaseMaxima: { ...phases, integration: 237 } });
  const prior = C323_STOPPED_SUCCESSOR, cap = C324_DIAGNOSTIC_CAPACITY, predecessor = shape.refreshPredecessor;
  const starts = Date.parse(shape.effectiveFrom), ends = Date.parse(shape.expiresAt);
  if (!isC324FifthRedirectDiagnostic(shape) || shape.approvalDecision !== C324_DIAGNOSTIC_DECISION
    || diagnosticPolicySha256 !== C324_DIAGNOSTIC_POLICY_SHA256 || shape.transportPolicySha256 !== diagnosticPolicySha256
    || shape.capacityPolicySha256 !== A6_C265_FINITE_CAPACITY_SHA256
    || shape.baselineStarts !== prior.starts || shape.baselineLines !== prior.starts
    || shape.baselineSha256 !== prior.ledgerSha256 || shape.baselineProgrammeStarts !== 0
    || shape.operatingCeilingBefore !== cap.operatingCeiling || shape.operatingCeiling !== cap.operatingCeiling
    || shape.globalCeiling !== cap.globalCeiling || shape.approvedAt !== shape.effectiveFrom
    || starts < Date.parse(prior.expiresAt) || ends - starts > C324_DIAGNOSTIC_POLICY.maximumWindowMs
    || predecessor.windowId !== prior.windowId || predecessor.recordSha256 !== prior.recordSha256
    || predecessor.journalPrefixBytes !== prior.journalBytes || predecessor.journalPrefixSha256 !== prior.journalSha256
    || hashCatalogValueSync(shape.phaseMaxima) !== hashCatalogValueSync(phases)) refuse();
  return Object.freeze({ ...record, phaseMaxima: phases, refreshPredecessor: Object.freeze({ ...predecessor }) });
}

export function validateC324DiagnosticHop({ initialUrl, phase, url, ordinal, method }) {
  const target = C324_DIAGNOSTIC_POLICY;
  if (initialUrl !== target.initialUrl || phase !== "integration" || method !== target.method
    || !Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > target.maximumStarts
    || (ordinal === 1 && url !== target.initialUrl)) refuse();
  const expected = hops[ordinal - 1], candidate = new URL(url);
  if (candidate.toString() !== url || candidate.protocol !== "https:" || candidate.hostname !== expected.host
    || candidate.port || candidate.username || candidate.password || candidate.hash
    || createHash("sha256").update(candidate.pathname).digest("hex") !== expected.pathSha256) refuse();
  return Object.freeze({ initialUrl, phase, url, ordinal, method, groupIndex: null,
    maximumStarts: target.maximumStarts, policySha256: C324_DIAGNOSTIC_POLICY_SHA256, executionAuthority: false });
}
