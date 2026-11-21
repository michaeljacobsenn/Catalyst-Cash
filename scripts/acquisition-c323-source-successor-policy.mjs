import { createHash } from "node:crypto";
import { types } from "node:util";
import { A6_C249_CAPACITY_SHA256, A6_C249_SOURCE_DECISION, A6_C265_FINITE_CAPACITY,
  A6_C322_DIAGNOSTIC_RECORD_SHA256, A6_C323_SOURCE_CAPACITY,
  validateA6RefreshSourceWindow } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { MICROSOFT_DIAGNOSTIC_POLICY } from "./acquisition-microsoft-diagnostic-policy.mjs";

export const C323_SOURCE_SCHEMA = 18;
export const C323_SOURCE_DECISION = "AUTHORIZE_EXACT_C323_PARTIAL_CANCELLATION_SOURCE_AND_COUNT";
export const C322_CONSUMED_DIAGNOSTIC = Object.freeze({
  windowId: "approved-prospective-freshness-window-C322-MICROSOFT-GET",
  recordSha256: A6_C322_DIAGNOSTIC_RECORD_SHA256,
  expiresAt: "2026-11-21T01:08:58.639Z",
  starts: 1373,
  ledgerBytes: 545844,
  ledgerSha256: "b54be4726e6c483683007498642eff23193e0b799a6828d97d4d928741bc7fc2",
  journalBytes: 793699,
  journalSha256: "7db8011c7966f722889daaf7d9bef1d58dc976fd98c001f0d11e34a0b8978c66",
  receiptSha256: "bb02ffebfd7b141e8f835e29a7ee2db1d78766b4f274a7fbbe65694e7839515a",
});
export { A6_C323_SOURCE_CAPACITY as C323_SOURCE_CAPACITY };
const scopeSha256 = "b6e0c7438556db1a99c5040f09c6abc84dab4623d6f7b8a53792ad5cdea77ae2";
const destinationPathSha256 = "e3e2232e64fa33af134dc31077b946b4936e86b783a9d2f0b8e86f2c40986e1e";
const pathHash = value => createHash("sha256").update(value).digest("hex");
const phases = Object.freeze({ integration: A6_C323_SOURCE_CAPACITY.integrationMaximum, registrationOnePay: 0,
  registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: Object.freeze([0, 0]) });
const refuse = () => { throw new TypeError("C323 partial successor record binding refused"); };
export const isC323SourceSuccessor = record => record?.schemaVersion === C323_SOURCE_SCHEMA;

export function c323SourceTransport(record) {
  return {
    schemaVersion: 1, type: "c323-exact-diagnostic-bound-source-transport",
    c322RecordSha256: C322_CONSUMED_DIAGNOSTIC.recordSha256,
    microsoftFirstQuerySpacePathSha256: destinationPathSha256,
    scopeSha256, requiredThrough: record.partialPlan.requiredThrough,
    targets: record.partialPlan.targets.map(row => ({
      phase: "integration", initialUrl: row.initialUrl, method: row.method,
      maximumStarts: row.maximumStarts, groupIndex: null, allowedRedirectHosts: [...row.allowedRedirectHosts],
    })),
  };
}

export function validateC323SourceSuccessor(record) {
  if (!record || types.isProxy(record) || Object.getPrototypeOf(record) !== Object.prototype) refuse();
  const descriptors = Object.getOwnPropertyDescriptors(record);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string" || !descriptors[key].enumerable
    || !Object.hasOwn(descriptors[key], "value"))) refuse();
  const { partialPlan, ...source } = record;
  validateA6RefreshSourceWindow({ ...source, schemaVersion: 8, approvalDecision: A6_C249_SOURCE_DECISION,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256, baselineStarts: 1124, baselineLines: 1124,
    operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
    phaseMaxima: { ...phases, integration: 237 } });
  const opening = C322_CONSUMED_DIAGNOSTIC, cap = A6_C323_SOURCE_CAPACITY, prior = source.refreshPredecessor;
  if (!partialPlan || types.isProxy(partialPlan) || Object.getPrototypeOf(partialPlan) !== Object.prototype
    || Reflect.ownKeys(partialPlan).length !== 2
    || !["targets", "requiredThrough"].every(key => {
      const entry = Object.getOwnPropertyDescriptor(partialPlan, key);
      return entry?.enumerable && Object.hasOwn(entry, "value");
    })) refuse();
  const effective = Date.parse(source.effectiveFrom), expiry = Date.parse(source.expiresAt), horizon = Date.parse(partialPlan.requiredThrough);
  if (!isC323SourceSuccessor(source) || source.approvalDecision !== C323_SOURCE_DECISION
    || source.baselineStarts !== opening.starts || source.baselineLines !== opening.starts
    || source.baselineSha256 !== opening.ledgerSha256 || source.baselineProgrammeStarts !== 0
    || source.operatingCeilingBefore !== A6_C265_FINITE_CAPACITY.operatingCeiling
    || source.operatingCeiling !== cap.operatingCeiling || source.globalCeiling !== cap.globalCeiling
    || source.capacityPolicySha256 !== hashCatalogValueSync(cap)
    || effective < Date.parse(opening.expiresAt) || source.approvedAt !== source.effectiveFrom
    || expiry - effective > 4 * 3600000 || !Number.isFinite(horizon) || new Date(horizon).toISOString() !== partialPlan.requiredThrough
    || expiry > horizon || horizon >= Date.parse("2026-11-27T20:16:56.954Z")
    || prior.windowId !== opening.windowId || prior.recordSha256 !== opening.recordSha256
    || prior.journalPrefixBytes !== opening.journalBytes || prior.journalPrefixSha256 !== opening.journalSha256
    || hashCatalogValueSync(source.phaseMaxima) !== hashCatalogValueSync(phases)
    || !Array.isArray(partialPlan.targets) || partialPlan.targets.length !== 135
    || hashCatalogValueSync(partialPlan.targets) !== scopeSha256
    || source.transportPolicySha256 !== hashCatalogValueSync(c323SourceTransport(record))) refuse();
  return Object.freeze(structuredClone(record));
}

/** One diagnostic-bound encoding exception; all admitted hops still require the owning transport gate. */
export function normalizeC323FirstMicrosoftQuerySpace({ window, phase, initialUrl, method, ordinal, status, location }) {
  if (!isC323SourceSuccessor(window) || phase !== "integration" || initialUrl !== MICROSOFT_DIAGNOSTIC_POLICY.initialUrl
    || method !== "GET" || ordinal !== 1 || status !== 302 || typeof location !== "string" || location.length > 8192
    || /[^\x20-\x7e]/u.test(location) || location.includes("#") || /\\|%(?![0-9a-f]{2})/iu.test(location)
    || !location.startsWith("https://login.microsoftonline.com/") || location.trim() !== location) return null;
  const boundary = location.indexOf("?");
  if (boundary < 0 || location.slice(0, boundary).includes(" ")) return null;
  let hasQueryValueSpace = false;
  for (const parameter of location.slice(boundary + 1).split("&")) {
    if (!parameter.includes(" ")) continue;
    const separator = parameter.indexOf("=");
    const value = parameter.slice(separator + 1);
    if (separator <= 0 || parameter.slice(0, separator).includes(" ") || value.trim() !== value) return null;
    hasQueryValueSpace = true;
  }
  if (!hasQueryValueSpace) return null;
  const encoded = location.replaceAll(" ", "%20");
  try {
    const candidate = new URL(encoded);
    if (candidate.toString() !== encoded || candidate.origin !== "https://login.microsoftonline.com"
      || candidate.username || candidate.password || candidate.hash
      || pathHash(candidate.pathname) !== destinationPathSha256) return null;
    return encoded;
  } catch { return null; }
}
