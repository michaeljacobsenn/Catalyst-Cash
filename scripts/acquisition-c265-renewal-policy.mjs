// One non-pilot successor to the exact C265 historical source. This module
// checks record metadata. Only the existing fixed, reviewed adoption can
// authorize issuance.
import { types } from "node:util";
import { A6_C265_FINITE_SOURCE, A6_C265_FINITE_CAPACITY, A6_C249_CAPACITY_SHA256,
  A6_C249_SOURCE_DECISION, A6_FINITE_PILOT_DESIGN, A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256, validateA6RefreshSourceWindow }
  from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";

export const C265_SCOPED_RENEWAL_SCHEMA = 16;
export const C265_SCOPED_RENEWAL_DECISION = "AUTHORIZE_EXACT_C265_SCOPED_RENEWAL_AND_COUNT";
export const isC265ScopedRenewal = record => record?.schemaVersion === C265_SCOPED_RENEWAL_SCHEMA;
const source = A6_C265_FINITE_SOURCE;
const capacity = A6_C265_FINITE_CAPACITY;
const pilot = A6_FINITE_PILOT_DESIGN;
const HASH = /^[0-9a-f]{64}$/u;
const refuse = () => { throw new TypeError("C265_SCOPED_RENEWAL_RECORD_REFUSED"); };

function date(value) {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(at) || new Date(at).toISOString() !== value) refuse();
  return at;
}

function exact(value, keys) {
  if (!value || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
    || Reflect.ownKeys(value).length !== keys.length || !keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable && Object.hasOwn(descriptor, "value");
    })) refuse();
}

export function c265ScopedRenewalCapacity(maximumStarts) {
  if (!Number.isSafeInteger(maximumStarts) || maximumStarts < 1 || maximumStarts > 238) refuse();
  const opening = source.starts + maximumStarts;
  return {
    integrationMaximum: maximumStarts, integrationMaximumFinalStarts: opening,
    operatingCeiling: Math.max(capacity.operatingCeiling, opening + pilot.maximumNewStarts),
    globalCeiling: Math.max(capacity.globalCeiling, opening + pilot.generalMaximum + capacity.reservationStarts,
      opening + pilot.maximumNewStarts + capacity.reserveStarts),
    reservationStarts: capacity.reservationStarts, reserveStarts: capacity.reserveStarts,
  };
}

export function c265ScopedRenewalTransport(window) {
  return {
    schemaVersion: 1, type: "c265-exact-scoped-renewal-transport",
    openingSourceRecordSha256: source.recordSha256, approvedScopeSha256: window.renewalPlan.planSha256,
    stopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
    targets: window.renewalPlan.targets.map(row => ({
      phase: "integration", initialUrl: row.initialUrl, method: row.method,
      maximumStarts: row.maximumStarts, groupIndex: null, allowedRedirectHosts: [...row.allowedRedirectHosts],
    })),
  };
}

export function validateC265ScopedRenewalWindow(input) {
  if (!isC265ScopedRenewal(input) || types.isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).some(key => typeof key !== "string" || !Object.getOwnPropertyDescriptor(input, key)?.enumerable
      || !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key), "value"))) refuse();
  const { renewalPlan, ...ordinary } = input;
  exact(renewalPlan, ["type", "schemaVersion", "requiredThrough", "approvalClock", "executionAuthority", "grantAvailable",
    "baseline", "accounting", "policy", "targets", "retained", "planSha256", "openingHistoryVerified"]);
  const { baseline, accounting, policy, targets, retained, planSha256, openingHistoryVerified, ...rest } = renewalPlan;
  exact(baseline, ["artifactSha256", "sourceRecordSha256", "ledgerSha256", "journalSha256", "starts", "programmeUsed",
    "catalogSha256", "contractSha256"]);
  exact(accounting, ["maximumStarts", "projectedRefreshClose", "projectedTotal", "projectedGeneral",
    "minimumOperating", "minimumOverall", "reservation", "remainingPilot"]);
  const expectedPolicy = { oneAttemptPerTarget: true, redirectsCounted: true, authentication: false, retries: false,
    fallback: false, http403: "TARGET_STOP", http429: "WINDOW_STOP", onUnsafeOrUnresolved: "HOLD" };
  exact(policy, Object.keys(expectedPolicy));
  if (renewalPlan.type !== "c265-cancellation-scoped-renewal-proposal" || renewalPlan.schemaVersion !== 1
    || renewalPlan.approvalClock !== null || renewalPlan.executionAuthority !== false || renewalPlan.grantAvailable !== false
    || openingHistoryVerified !== true || !HASH.test(baseline.catalogSha256) || !HASH.test(baseline.contractSha256)
    || hashCatalogValueSync(policy) !== hashCatalogValueSync(expectedPolicy)
    || hashCatalogValueSync({ ...rest, baseline, accounting, policy, targets, retained }) !== planSha256
    || baseline.artifactSha256 !== source.artifactSha256 || baseline.sourceRecordSha256 !== source.recordSha256
    || baseline.ledgerSha256 !== source.ledgerSha256 || baseline.journalSha256 !== source.journalSha256
    || baseline.starts !== source.starts || baseline.programmeUsed !== 0
    || !Array.isArray(targets) || !Array.isArray(retained) || targets.length + retained.length !== 137) refuse();
  const horizon = date(renewalPlan.requiredThrough);
  if (horizon < date(input.expiresAt) || horizon > date(input.effectiveFrom) + 7 * 86_400_000) refuse();
  const rowKeys = ["initialUrl", "previousObservedAt", "expiresAt", "previousObservationSha256"];
  for (const row of targets) exact(row, [...rowKeys, "method", "maximumStarts", "allowedRedirectHosts"]);
  for (const row of retained) exact(row, rowKeys);
  const all = [...targets, ...retained];
  const urls = new Set();
  for (const row of all) {
    const url = new URL(row.initialUrl);
    if (url.toString() !== row.initialUrl || url.protocol !== "https:" || url.username || url.password
      || urls.has(row.initialUrl) || !HASH.test(row.previousObservationSha256)
      || date(row.expiresAt) !== date(row.previousObservedAt) + 7 * 86_400_000) refuse();
    urls.add(row.initialUrl);
  }
  const starts = targets.reduce((sum, row) => {
    if (date(row.expiresAt) > horizon || !["HEAD", "GET"].includes(row.method)
      || !Number.isSafeInteger(row.maximumStarts) || row.maximumStarts < 1 || row.maximumStarts > 6
      || !Array.isArray(row.allowedRedirectHosts) || row.allowedRedirectHosts.length > row.maximumStarts
      || new Set(row.allowedRedirectHosts).size !== row.allowedRedirectHosts.length
      || !row.allowedRedirectHosts.includes(new URL(row.initialUrl).hostname)
      || row.allowedRedirectHosts.some(host => typeof host !== "string" || !/^[a-z0-9.-]+$/u.test(host))) refuse();
    return sum + row.maximumStarts;
  }, 0);
  if (retained.some(row => date(row.expiresAt) <= horizon)) refuse();
  const fresh = c265ScopedRenewalCapacity(starts);
  const phaseMaxima = { integration: starts, registrationOnePay: 0, registrationPayPal: 0,
    anchor: 0, scoped: 0, scopedGroups: [0, 0] };
  if (input.approvalDecision !== C265_SCOPED_RENEWAL_DECISION || input.baselineStarts !== source.starts
    || input.baselineLines !== source.starts || input.baselineSha256 !== source.ledgerSha256
    || input.operatingCeilingBefore !== capacity.operatingCeiling || input.operatingCeiling !== fresh.operatingCeiling
    || input.globalCeiling !== fresh.globalCeiling || input.capacityPolicySha256 !== hashCatalogValueSync(fresh)
    || input.stopRuleSha256 !== A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256
    || input.refreshPredecessor?.recordSha256 !== source.recordSha256
    || input.refreshPredecessor.journalPrefixBytes !== source.journalBytes
    || input.refreshPredecessor.journalPrefixSha256 !== source.journalSha256
    || hashCatalogValueSync(input.phaseMaxima) !== hashCatalogValueSync(phaseMaxima)
    || accounting.maximumStarts !== starts || accounting.minimumOperating !== fresh.operatingCeiling
    || accounting.minimumOverall !== fresh.globalCeiling || accounting.reservation !== capacity.reservationStarts
    || accounting.remainingPilot !== pilot.maximumNewStarts || accounting.projectedRefreshClose !== source.starts + starts
    || accounting.projectedTotal !== source.starts + starts + pilot.maximumNewStarts
    || accounting.projectedGeneral !== source.starts + starts + pilot.generalMaximum
    || input.transportPolicySha256 !== hashCatalogValueSync(c265ScopedRenewalTransport(input))) refuse();
  validateA6RefreshSourceWindow({ ...ordinary, schemaVersion: 8, approvalDecision: A6_C249_SOURCE_DECISION,
    baselineStarts: 1124, baselineLines: 1124, operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256, phaseMaxima: { ...phaseMaxima, integration: 237 } });
  return Object.freeze(structuredClone(input));
}
