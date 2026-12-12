import { hashCatalogValueSync } from "./catalogValueHash.js";

// Direct approval is dated October 5; its original receipt instant was not exposed.
// recordedAt/effectiveFrom are the actual prospective record time, never a backdated receipt.
// Capacity ends at the existing October 7 expiry; this creates no capture or execution authority.
export const A6_FRESHNESS_CAPACITY = Object.freeze({
  "schemaVersion": 1,
  "type": "a6-freshness-capacity-binding",
  "grantId": "approved-freshness-accounting-1250-20261005",
  "predecessorGrantId": "approved-extension-600-20260910",
  "approvalReference": "Direct user message 2026-10-05 in Codex parent /root: Approve the freshness accounting correction and 103-request reservation within the existing 1,250 ceiling, preserving all usage and existing pilot limits. Proceed with implementation, qualification and the required Worker deployment.",
  "approvedDate": "2026-10-05",
  "approvalReceivedAt": null,
  "recordedAt": "2026-10-05T21:06:49.549Z",
  "effectiveFrom": "2026-10-05T21:06:49.549Z",
  "expiresAt": "2026-10-07T14:45:00.000Z",
  "ledgerPath": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
  "baselineLines": 870,
  "baselineStarts": 870,
  "baselineSha256": "60e0139a262ae2c754ff3bad8a39ba739ecafeca98ad487aa17e6a3eb030401b",
  "globalCeiling": 1250,
  "programmeStarts": 72,
  "reserveStarts": 31,
  "reservationStarts": 103,
  "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
  "futurePilotMaxStarts": 20,
  "futureGroupMaxStarts": 10
});

export function validateA6FreshnessCapacity(value) {
  const approved = A6_FRESHNESS_CAPACITY;
  if (!value || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join("\n") !== Object.keys(approved).sort().join("\n")
    || Object.keys(approved).some(key => value[key] !== approved[key])) {
    throw new TypeError("a6_freshness_capacity_invalid");
  }
  return approved;
}


// Reviewed design only. There is no approval instant, grant, active window or resolver override.
export const A6_PROSPECTIVE_WINDOW_DESIGN = Object.freeze({
  schemaVersion: 1, type: "a6-prospective-window-design", state: "INACTIVE", executionAuthority: false,
  sourceIntakeSha256: "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
  cancellationUrlSetSha256: "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
  baselineStarts: 884, baselineSha256: "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd",
  operatingCeilingBefore: 913, proposedOperatingCeiling: 1133, overallCeiling: 1250,
  maximumNewStarts: 249, generalMaximum: 245, programmeMaximum: 4, reservation: 103,
  maximumWindowMsAfterExplicitApproval: 86400000,
  phaseMaxima: Object.freeze({ integration: 237, registrationOnePay: 2, registrationPayPal: 2,
    anchor: 4, scoped: 4, scopedGroups: Object.freeze([2, 2]) }),
});

// Prospective window structure and time inspection only. Neither function authenticates approval.
// A live admission must separately match a reviewed recorded window, ledger prefix and trusted transport.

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

// A separate inactive pilot design. The historical v1 record/design and its validator above
// remain exact: this version cannot expand the retained 143-target transport policy.
export const A6_FINITE_PILOT_DESIGN = Object.freeze({
  schemaVersion: 2, type: "a6-finite-pilot-source-programme-design", state: "INACTIVE", executionAuthority: false,
  windows: 8, maximumNewStarts: 56, generalMaximum: 36, scopedMaximum: 20, scopedGroupMaximum: 10,
  maximumWindowMs: 86400000,
});
export const A6_FINITE_PILOT_DECISION = "AUTHORIZE_EXACT_FINITE_TWO_CARD_SOURCE_PROGRAMME";
const PROGRAMME_KEYS = ["programmeId", "baselineLines", "baselineStarts", "baselineSha256", "windows"];
const CHILD_KEYS = ["windowId", "civilDate", "effectiveFrom", "expiresAt", "predecessorWindowId"];
const nyDate = value => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const validWindowId = value => typeof value === "string" && /^approved-prospective-freshness-window-[A-Za-z0-9._:-]{1,120}$/.test(value);

/** Structural approval metadata only. This creates neither an approval nor an active registry entry. */
function validateLegacyA6FinitePilotWindow(value, allowProspectiveApproval = false) {
  dataObject(value, [...KEYS, "programme", "windowIndex", "predecessorRecordSha256"]);
  const design = A6_PROSPECTIVE_WINDOW_DESIGN, finite = A6_FINITE_PILOT_DESIGN, capacity = A6_FRESHNESS_CAPACITY;
  if (value.schemaVersion !== 2 || value.type !== A6_PROSPECTIVE_WINDOW_RECORD_TYPE
    || value.approvalDecision !== A6_FINITE_PILOT_DECISION || !validWindowId(value.windowId)
    || typeof value.approvalReference !== "string" || value.approvalReference.length < 32
    || value.approvalReference.length > 2048 || [...value.approvalReference].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    || !validHash(value.approvalReceiptSha256) || !validHash(value.transportPolicySha256)) fail("approval_metadata_invalid");
  const programme = value.programme;
  dataObject(programme, PROGRAMME_KEYS);
  if (typeof programme.programmeId !== "string" || !/^approved-finite-pilot-[A-Za-z0-9._:-]{1,120}$/.test(programme.programmeId)
    || !Number.isSafeInteger(programme.baselineLines) || programme.baselineLines < design.baselineStarts
    || !Number.isSafeInteger(programme.baselineStarts) || programme.baselineStarts < design.baselineStarts
    || programme.baselineStarts > programme.baselineLines || !validHash(programme.baselineSha256)
    || (programme.baselineLines === design.baselineStarts && (programme.baselineStarts !== design.baselineStarts
      || programme.baselineSha256 !== design.baselineSha256))
    || !Array.isArray(programme.windows) || programme.windows.length !== finite.windows
    || Reflect.ownKeys(programme.windows).length !== finite.windows + 1
    || !Number.isSafeInteger(value.windowIndex) || value.windowIndex < 0 || value.windowIndex >= finite.windows)
    fail("programme_invalid");
  const approved = instant(value.approvedAt), ids = new Set();
  const windows = programme.windows.map((child, index) => {
    dataObject(child, CHILD_KEYS);
    const from = instant(child.effectiveFrom), until = instant(child.expiresAt), prior = programme.windows[index - 1];
    if (!validWindowId(child.windowId) || ids.has(child.windowId) || typeof child.civilDate !== "string"
      || !/^\d{4}-\d{2}-\d{2}$/.test(child.civilDate) || nyDate(from) !== child.civilDate
      || until <= from || until - from > finite.maximumWindowMs || from < approved
      || (index === 0 ? (!allowProspectiveApproval && from !== approved) || child.predecessorWindowId !== null
        : child.predecessorWindowId !== prior.windowId || from < instant(prior.expiresAt)
          || Date.parse(child.civilDate + "T00:00:00.000Z") - Date.parse(prior.civilDate + "T00:00:00.000Z") !== 86400000))
      fail("programme_window_invalid");
    ids.add(child.windowId);
    return Object.freeze({ ...child });
  });
  const child = windows[value.windowIndex];
  const phaseMaxima = Object.freeze({ integration: 0, registrationOnePay: value.windowIndex === 0 ? 2 : 0,
    registrationPayPal: value.windowIndex === 0 ? 2 : 0, anchor: 4, scoped: value.windowIndex === 0 ? 0 : 4,
    scopedGroups: Object.freeze(value.windowIndex === 0 ? [0, 0] : [2, 2]) });
  if (value.ledgerPath !== capacity.ledgerPath || value.baselineLines !== design.baselineStarts
    || value.baselineStarts !== design.baselineStarts || value.baselineSha256 !== design.baselineSha256
    || value.baselineProgrammeStarts !== 0 || value.sourceIntakeSha256 !== design.sourceIntakeSha256
    || value.cancellationUrlSetSha256 !== design.cancellationUrlSetSha256
    || value.operatingCeilingBefore !== design.operatingCeilingBefore
    || value.operatingCeiling !== programme.baselineStarts + finite.maximumNewStarts
    || value.operatingCeiling > design.proposedOperatingCeiling || value.globalCeiling !== capacity.globalCeiling
    || value.reservationStarts !== capacity.reservationStarts || value.programmeStarts !== capacity.programmeStarts
    || value.reserveStarts !== capacity.reserveStarts || value.scope !== capacity.scope || !exactData(value.phaseMaxima, phaseMaxima)
    || value.windowId !== child.windowId || value.effectiveFrom !== child.effectiveFrom || value.expiresAt !== child.expiresAt
    || (value.windowIndex === 0 ? value.predecessorRecordSha256 !== null : !validHash(value.predecessorRecordSha256)))
    fail("programme_binding_invalid");
  return Object.freeze({ ...value, phaseMaxima,
    programme: Object.freeze({ ...programme, windows: Object.freeze(windows) }) });
}

/** Explicit version dispatch: v1 keeps its original strict validator and semantics. */
export function validateA6AcquisitionWindow(value) {
  return value?.schemaVersion === 15 ? validateA6C265FinitePilotWindow(value)
    : value?.schemaVersion === 8 ? validateA6RefreshSourceWindow(value)
    : value?.schemaVersion === 9 ? validateA6RefreshPilotWindow(value)
    : value?.schemaVersion === 5 ? validateA6CapacitySourceWindow(value)
    : value?.schemaVersion === 6 ? validateA6CapacityPilotWindow(value)
    : value?.schemaVersion === 4 ? validateA6MaxDiagnosticWindow(value)
    : value?.schemaVersion === 3 ? validateA6IntegrationSuccessorWindow(value)
    : value?.schemaVersion === 2 ? validateA6FinitePilotWindow(value) : validateA6ProspectiveAcquisitionWindow(value);
}
export function a6FinitePilotWindowContainsInterval(input, validFrom, validUntil) {
  const value = validateA6FinitePilotWindow(input), from = instant(validFrom), until = instant(validUntil);
  return until > from && from >= instant(value.effectiveFrom) && until <= instant(value.expiresAt);
}

/** Reconstruct the exact finite record chain from its immutable approval root.
 * This is metadata only: live transport must also match the recorded resolver chain.
 */
export function a6FinitePilotProgrammeWindows(input) {
  const root = validateA6FinitePilotWindow(input);
  if (root.windowIndex !== 0 || root.predecessorRecordSha256 !== null) fail("programme_root_required");
  const records = [];
  for (const [windowIndex, child] of root.programme.windows.entries()) {
    records.push(validateA6FinitePilotWindow({ ...root, windowIndex, windowId: child.windowId,
      effectiveFrom: child.effectiveFrom, expiresAt: child.expiresAt,
      predecessorRecordSha256: windowIndex ? hashCatalogValueSync(records.at(-1)) : null,
      phaseMaxima: { integration: 0, registrationOnePay: windowIndex ? 0 : 2,
        registrationPayPal: windowIndex ? 0 : 2, anchor: 4, scoped: windowIndex ? 4 : 0,
        scopedGroups: windowIndex ? [2, 2] : [0, 0] } }));
  }
  return Object.freeze(records);
}

// One inactive integration continuation, never a generic grant chain or a pilot grant.
export const A6_INTEGRATION_SUCCESSOR_STOP_RULE = Object.freeze({ schemaVersion: 1,
  type: "a6-one-integration-successor-stop-rule", phase: "integration", http403: "TARGET",
  http429: "WINDOW", unknownOrUnsafe: "WINDOW", pilotException: false });
export const A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256 = hashCatalogValueSync(A6_INTEGRATION_SUCCESSOR_STOP_RULE);
export const A6_INTEGRATION_SUCCESSOR_DECISION = "AUTHORIZE_EXACT_902_INTEGRATION_SUCCESSOR_219";
export const A6_INTEGRATION_SETTLED_TARGETS = Object.freeze([
  "https://account.adobe.com/plans", "https://account.grammarly.com/subscription",
  "https://account.microsoft.com/services", "https://account.noom.com/",
  "https://account.proton.me/dashboard", "https://account.protonvpn.com/dashboard",
  "https://account.ring.com/account/subscription", "https://account.tidal.com/subscription",
]);
export function validateA6IntegrationSuccessorWindow(value) {
  dataObject(value, [...KEYS, "integrationPredecessor", "stopRuleSha256"]);
  const predecessor = value.integrationPredecessor;
  dataObject(predecessor, ["windowId", "recordSha256", "journalPrefixBytes", "journalPrefixSha256", "remainingTargetSetSha256"]);
  if (value.stopRuleSha256 !== A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256 || value.schemaVersion !== 3 || value.approvalDecision !== A6_INTEGRATION_SUCCESSOR_DECISION
    || value.baselineLines !== 902 || value.baselineStarts !== 902 || !validHash(value.baselineSha256)
    || !validWindowId(predecessor.windowId) || predecessor.windowId === value.windowId
    || !validHash(predecessor.recordSha256) || !validHash(predecessor.journalPrefixSha256)
    || !validHash(predecessor.remainingTargetSetSha256) || !Number.isSafeInteger(predecessor.journalPrefixBytes)
    || predecessor.journalPrefixBytes < 1 || predecessor.journalPrefixBytes > 2 * 1024 * 1024
    || !exactData(value.phaseMaxima, { integration: 219, registrationOnePay: 0, registrationPayPal: 0,
      anchor: 0, scoped: 0, scopedGroups: [0, 0] })) fail("integration_successor_binding_invalid");
  const { integrationPredecessor: _predecessor, stopRuleSha256: _stop, ...legacy } = value;
  validateA6ProspectiveAcquisitionWindow({ ...legacy, schemaVersion: 1, approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
    baselineLines: 884, baselineStarts: 884, baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256,
    phaseMaxima: A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima });
  return Object.freeze({ ...value, phaseMaxima: Object.freeze({ ...value.phaseMaxima, scopedGroups: Object.freeze([0, 0]) }),
    integrationPredecessor: Object.freeze({ ...predecessor }) });
}

// One additional HEAD observation, only after a separately authenticated future approval.
export const A6_MAX_DIAGNOSTIC_POLICY = Object.freeze({ schemaVersion: 1,
  type: "a6-one-max-location-diagnostic", initialUrl: "https://auth.max.com/subscription", method: "HEAD",
  maximumStarts: 1, followRedirects: false, retry: false, fallback: false, pilotAuthority: false,
  maximumRetainedLocationBytes: 65536, rawLocationStorage: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE" });
export const A6_MAX_DIAGNOSTIC_POLICY_SHA256 = hashCatalogValueSync(A6_MAX_DIAGNOSTIC_POLICY);
export const A6_MAX_DIAGNOSTIC_DECISION = "AUTHORIZE_ONE_ADDITIONAL_MAX_HEAD_DIAGNOSTIC_AFTER_912";
export function validateA6MaxDiagnosticWindow(value) {
  dataObject(value, [...KEYS, "diagnosticPredecessor", "diagnosticPolicySha256"]);
  const prior = value.diagnosticPredecessor;
  dataObject(prior, ["windowId", "recordSha256", "journalPrefixBytes", "journalPrefixSha256"]);
  if (value.schemaVersion !== 4 || value.approvalDecision !== A6_MAX_DIAGNOSTIC_DECISION
    || value.diagnosticPolicySha256 !== A6_MAX_DIAGNOSTIC_POLICY_SHA256
    || value.baselineLines !== 912 || value.baselineStarts !== 912 || !validHash(value.baselineSha256)
    || !validWindowId(prior.windowId) || prior.windowId === value.windowId || !validHash(prior.recordSha256)
    || !validHash(prior.journalPrefixSha256) || !Number.isSafeInteger(prior.journalPrefixBytes)
    || prior.journalPrefixBytes < 1 || prior.journalPrefixBytes > 2 * 1024 * 1024
    || !exactData(value.phaseMaxima, { integration: 1, registrationOnePay: 0, registrationPayPal: 0,
      anchor: 0, scoped: 0, scopedGroups: [0, 0] })) fail("max_diagnostic_binding_invalid");
  const { diagnosticPredecessor: _prior, diagnosticPolicySha256: _policy, ...legacy } = value;
  validateA6ProspectiveAcquisitionWindow({ ...legacy, schemaVersion: 1, approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
    baselineLines: 884, baselineStarts: 884, baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256,
    phaseMaxima: A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima });
  return Object.freeze({ ...value, phaseMaxima: Object.freeze({ ...value.phaseMaxima, scopedGroups: Object.freeze([0, 0]) }),
    diagnosticPredecessor: Object.freeze({ ...prior }) });
}

// Reviewed inactive count-policy only. No grant time or source permission is carried here.
export const A6_C237_CAPACITY = Object.freeze({ schemaVersion: 2, type: "a6-inactive-1278-capacity-policy",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 913, baselineStarts: 913,
  globalCeiling: 1278, operatingCeiling: 1195, reservationStarts: 103, programmeStarts: 72, reserveStarts: 31,
  futurePilotMaxStarts: 20, futureGroupMaxStarts: 10, scope: A6_FRESHNESS_CAPACITY.scope });
export const A6_C237_CAPACITY_SHA256 = hashCatalogValueSync(A6_C237_CAPACITY);
export const A6_C237_SOURCE_DECISION = "AUTHORIZE_EXACT_913_SOURCE_226_CAPACITY_1278";
export const A6_C237_PILOT_DECISION = "AUTHORIZE_EXACT_FINITE_TWO_CARD_PROGRAMME_AFTER_913_SOURCE";
export const A6_C237_EXCLUDED_TARGETS = Object.freeze([...A6_INTEGRATION_SETTLED_TARGETS,
  "https://account.uber.com/membership", "https://accounts.intuit.com/", "https://admin.shopify.com/settings/billing",
  "https://app.dashlane.com/settings/subscription", "https://app.whoop.com/account", "https://apps.apple.com/account/subscriptions"]);
export function validateA6CapacitySourceWindow(value) {
  dataObject(value, [...KEYS, "sourcePredecessor", "capacityPolicySha256", "stopRuleSha256"]);
  const prior = value.sourcePredecessor;
  dataObject(prior, ["windowId", "recordSha256", "journalPrefixBytes", "journalPrefixSha256"]);
  if (value.schemaVersion !== 5 || value.approvalDecision !== A6_C237_SOURCE_DECISION
    || value.capacityPolicySha256 !== A6_C237_CAPACITY_SHA256 || value.stopRuleSha256 !== A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256
    || value.baselineLines !== 913 || value.baselineStarts !== 913 || !validHash(value.baselineSha256)
    || value.operatingCeiling !== 1195 || value.globalCeiling !== 1278
    || !validWindowId(prior.windowId) || prior.windowId === value.windowId || !validHash(prior.recordSha256)
    || !validHash(prior.journalPrefixSha256) || !Number.isSafeInteger(prior.journalPrefixBytes)
    || prior.journalPrefixBytes < 1 || prior.journalPrefixBytes > 2 * 1024 * 1024
    || !exactData(value.phaseMaxima, { integration: 226, registrationOnePay: 0, registrationPayPal: 0,
      anchor: 0, scoped: 0, scopedGroups: [0, 0] })) fail("capacity_source_binding_invalid");
  const { sourcePredecessor: _prior, capacityPolicySha256: _capacity, stopRuleSha256: _stop, ...legacy } = value;
  validateA6ProspectiveAcquisitionWindow({ ...legacy, schemaVersion: 1, approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
    baselineLines: 884, baselineStarts: 884, baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256,
    operatingCeiling: 1133, globalCeiling: 1250, phaseMaxima: A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima });
  return Object.freeze({ ...value, phaseMaxima: Object.freeze({ ...value.phaseMaxima, scopedGroups: Object.freeze([0, 0]) }),
    sourcePredecessor: Object.freeze({ ...prior }) });
}
export function validateA6CapacityPilotWindow(value) {
  dataObject(value, [...KEYS, "programme", "windowIndex", "predecessorRecordSha256", "sourceRecordSha256", "capacityPolicySha256"]);
  if (value.schemaVersion !== 6 || value.approvalDecision !== A6_C237_PILOT_DECISION
    || value.capacityPolicySha256 !== A6_C237_CAPACITY_SHA256 || !validHash(value.sourceRecordSha256)
    || value.programme?.baselineStarts < 913 || value.programme?.baselineStarts > 1139
    || value.programme?.baselineLines !== value.programme?.baselineStarts
    || value.operatingCeiling !== value.programme.baselineStarts + 56 || value.globalCeiling !== 1278)
    fail("capacity_pilot_binding_invalid");
  const { sourceRecordSha256: _source, capacityPolicySha256: _capacity, ...legacy } = value;
  const validated = validateLegacyA6FinitePilotWindow({ ...legacy, schemaVersion: 2, approvalDecision: A6_FINITE_PILOT_DECISION,
    operatingCeiling: Math.min(value.programme.baselineStarts, 1077) + 56, globalCeiling: 1250,
    programme: { ...value.programme, baselineStarts: Math.min(value.programme.baselineStarts, 1077) } });
  return Object.freeze({ ...value, phaseMaxima: validated.phaseMaxima, programme: Object.freeze({ ...value.programme,
    windows: validated.programme.windows }) });
}
export function validateA6FinitePilotWindow(value) {
  return value?.schemaVersion === 15 ? validateA6C265FinitePilotWindow(value)
    : value?.schemaVersion === 9 ? validateA6RefreshPilotWindow(value)
    : value?.schemaVersion === 6 ? validateA6CapacityPilotWindow(value) : validateLegacyA6FinitePilotWindow(value);
}
export function a6WindowCapacity(input) {
  const window = validateA6AcquisitionWindow(input);
  if (isC341FinitePilotWindow(window)) return a6C341FiniteCapacity(window.sourceBasis);
  return window.schemaVersion === 15 ? (window.sourceBasis ? a6C265RenewedFiniteCapacity(window.sourceBasis) : A6_C265_FINITE_CAPACITY)
    : [8, 9].includes(window.schemaVersion) ? A6_C249_CAPACITY
    : [5, 6].includes(window.schemaVersion) ? A6_C237_CAPACITY : A6_FRESHNESS_CAPACITY;
}
export function validateA6WindowCapacity(value, window) {
  const expected = a6WindowCapacity(window);
  if (!exactData(value, expected)) fail("owning_capacity_invalid");
  return expected;
}

// Approved inactive refresh design. A recorded timed grant is a separate decision.
export const A6_C249_CAPACITY = Object.freeze({ ...A6_C237_CAPACITY,
  schemaVersion: 3, type: "a6-inactive-1500-refresh-capacity-policy", baselineLines: 1124, baselineStarts: 1124,
  globalCeiling: 1500, operatingCeiling: 1417 });
export const A6_C249_CAPACITY_SHA256 = hashCatalogValueSync(A6_C249_CAPACITY);
export const A6_C249_SOURCE_DECISION = "AUTHORIZE_EXACT_1124_REFRESH_237_CAPACITY_1500";
export const A6_C249_PILOT_DECISION = "AUTHORIZE_EXACT_FINITE_TWO_CARD_PROGRAMME_AFTER_1124_REFRESH";
export function validateA6RefreshSourceWindow(value) {
  dataObject(value, [...KEYS, "refreshPredecessor", "capacityPolicySha256", "stopRuleSha256"]);
  const prior = value.refreshPredecessor;
  dataObject(prior, ["windowId", "recordSha256", "journalPrefixBytes", "journalPrefixSha256"]);
  if (value.schemaVersion !== 8 || value.approvalDecision !== A6_C249_SOURCE_DECISION
    || value.capacityPolicySha256 !== A6_C249_CAPACITY_SHA256 || value.stopRuleSha256 !== A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256
    || value.baselineLines !== 1124 || value.baselineStarts !== 1124 || !validHash(value.baselineSha256)
    || value.operatingCeilingBefore !== 1195 || value.operatingCeiling !== 1417 || value.globalCeiling !== 1500
    || !validWindowId(prior.windowId) || prior.windowId === value.windowId || !validHash(prior.recordSha256)
    || !validHash(prior.journalPrefixSha256) || !Number.isSafeInteger(prior.journalPrefixBytes)
    || prior.journalPrefixBytes < 1 || prior.journalPrefixBytes > 2 * 1024 * 1024
    || !exactData(value.phaseMaxima, { integration: 237, registrationOnePay: 0, registrationPayPal: 0,
      anchor: 0, scoped: 0, scopedGroups: [0, 0] })) fail("refresh_source_binding_invalid");
  const { refreshPredecessor: _prior, capacityPolicySha256: _capacity, stopRuleSha256: _stop, ...legacy } = value;
  validateA6ProspectiveAcquisitionWindow({ ...legacy, schemaVersion: 1, approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
    baselineLines: 884, baselineStarts: 884, baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256,
    operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250,
    phaseMaxima: A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima });
  return Object.freeze({ ...value, phaseMaxima: Object.freeze({ ...value.phaseMaxima, scopedGroups: Object.freeze([0, 0]) }),
    refreshPredecessor: Object.freeze({ ...prior }) });
}
export function validateA6RefreshPilotWindow(value) {
  dataObject(value, [...KEYS, "programme", "windowIndex", "predecessorRecordSha256", "sourceRecordSha256", "capacityPolicySha256"]);
  if (value.schemaVersion !== 9 || value.approvalDecision !== A6_C249_PILOT_DECISION
    || value.capacityPolicySha256 !== A6_C249_CAPACITY_SHA256 || !validHash(value.sourceRecordSha256)
    || !Number.isSafeInteger(value.programme?.baselineStarts) || value.programme.baselineStarts < 1124
    || value.programme.baselineStarts > 1361 || value.programme.baselineLines !== value.programme.baselineStarts
    || value.operatingCeilingBefore !== 1195 || value.operatingCeiling !== value.programme.baselineStarts + 56
    || value.globalCeiling !== 1500) fail("refresh_pilot_binding_invalid");
  const validated = validateA6CapacityPilotWindow({ ...value, schemaVersion: 6, approvalDecision: A6_C237_PILOT_DECISION,
    capacityPolicySha256: A6_C237_CAPACITY_SHA256, operatingCeilingBefore: 913,
    operatingCeiling: Math.min(value.programme.baselineStarts, 1139) + 56, globalCeiling: 1278,
    programme: { ...value.programme, baselineStarts: Math.min(value.programme.baselineStarts, 1139),
      baselineLines: Math.min(value.programme.baselineLines, 1139) } });
  return Object.freeze({ ...value, phaseMaxima: validated.phaseMaxima,
    programme: Object.freeze({ ...value.programme, windows: validated.programme.windows }) });
}

// Exact accepted source identity. These facts grant no approval, dates or transport authority.
export const A6_C265_FINITE_SOURCE = Object.freeze({
  recordSha256: "886b4218b64b474421d0f99bb00706175ca4bf692140af60f895ea5d93f44ebc",
  ledgerBytes: 541154, ledgerSha256: "f42996828d42d659b2b17fa0e8f4a1f74bacacdb77c906169f1489de63ccaa24",
  journalBytes: 783954, journalSha256: "5a03db2e9d1133db835e39d62a4100a312e6845c6b3d4232adb77a71d0c6a35d",
  starts: 1367, journalRequests: 483,
  artifactSha256: "61985650a9fb846f89858c68da0c388758f3a972deea32705395b570f01644f5",
  closeoutSha256: "52875b56e0511aea07057ab2a9d8fe0ee3ba4556a107ad951972c25ef6491ac1",
  adoptionSha256: "84cdef2c4d80ed786fa6047d4415fe2b803da302716f08599d8b9114d9245f58",
});
export const A6_C265_FINITE_CAPACITY = Object.freeze({ ...A6_C237_CAPACITY,
  schemaVersion: 8, type: "a6-inactive-1514-post-c265-finite-pilot-capacity-policy",
  baselineLines: 1367, baselineStarts: 1367, globalCeiling: 1514, operatingCeiling: 1431 });
export const A6_C265_FINITE_CAPACITY_SHA256 = hashCatalogValueSync(A6_C265_FINITE_CAPACITY);
export const A6_C265_FINITE_PILOT_DECISION = "AUTHORIZE_EXACT_FINITE_TWO_CARD_PROGRAMME_AFTER_C265_1367";
export const A6_C265_RENEWED_FINITE_PILOT_DECISION = "AUTHORIZE_EXACT_FINITE_TWO_CARD_PROGRAMME_AFTER_C265_SCOPED_RENEWAL";

export function a6C265ScopedRenewalCapacity(maximumStarts) {
  if (!Number.isSafeInteger(maximumStarts) || maximumStarts < 1 || maximumStarts > 238) fail("c265_scoped_maximum_invalid");
  const policy = A6_C265_FINITE_CAPACITY, pilot = A6_FINITE_PILOT_DESIGN;
  const opening = A6_C265_FINITE_SOURCE.starts + maximumStarts;
  return Object.freeze({
    integrationMaximum: maximumStarts, integrationMaximumFinalStarts: opening,
    operatingCeiling: Math.max(policy.operatingCeiling, opening + pilot.maximumNewStarts),
    globalCeiling: Math.max(policy.globalCeiling, opening + pilot.generalMaximum + policy.reservationStarts,
      opening + pilot.maximumNewStarts + policy.reserveStarts),
    reservationStarts: policy.reservationStarts, reserveStarts: policy.reserveStarts,
  });
}

export const A6_C322_DIAGNOSTIC_RECORD_SHA256 = "a495be9daf1fcce8b240ea9ead1633f5a439aa71cad351b4c33c3cdc58f16283";
export const A6_C323_SOURCE_CAPACITY = Object.freeze({
  integrationMaximum: 234, integrationMaximumFinalStarts: 1607,
  operatingCeiling: 1663, globalCeiling: 1746, reservationStarts: 103, reserveStarts: 31,
});
export const A6_C324_DIAGNOSTIC_RECORD_SHA256 = "5582bed51be1b099dc6e23a9ba86059d9995e2d9561af7e2620afd519849897a";
export const A6_C325_SOURCE_CAPACITY = Object.freeze({
  integrationMaximum: 234, integrationMaximumFinalStarts: 1617,
  operatingCeiling: 1673, globalCeiling: 1756, reservationStarts: 103, reserveStarts: 31,
});
export const A6_C326_DIAGNOSTIC_RECORD_SHA256 = "fd67447763d5144fb5a8015bf3cfb7a44873228f69431592cea09f9817388e28";
export const A6_C327_SOURCE_CAPACITY = Object.freeze({
  integrationMaximum: 191, integrationMaximumFinalStarts: 1620,
  operatingCeiling: 1676, globalCeiling: 1759, reservationStarts: 103, reserveStarts: 31,
});
export const A6_C327_STOPPED_SOURCE_RECORD_SHA256 = "b8fac9982509c7ccdf7eac084c941ba562e669649b82ba4ec5550026f333c7bf";
export const A6_C328_SOURCE_CAPACITY = Object.freeze({ ...A6_C327_SOURCE_CAPACITY, integrationMaximum: 116 });
export const A6_C341_FINITE_PILOT_DECISION = "AUTHORIZE_EXACT_C341_SUPERVISED_TWO_CARD_PROGRAMME";
export const A6_C341_SOURCE_HISTORY = Object.freeze({
  recordSha256: "219032398e2b27c6de58b73fa0a15fa78ad3e3eda896f2c777a7a38d4018f119",
  artifactSha256: "47b47e808e38ac6e23c5438f23763334a1f4d839fec8a5a909b34499fc445ce0",
  ledgerSha256: "165f859fbfa2fb7ea9c2ac1a74e9faeb91ce4cbfe867e636762bc21ba1f327f6",
  ledgerBytes: 755994,
  journalSha256: "466d2e23b296c3d4212f93d047730b5d2a30f0479df862288309042cd07c8961",
  journalBytes: 1206447,
  starts: 1618,
  journalRequests: 734,
  lastSettledAt: "2026-11-23T02:22:26.201Z",
});

export function isC341FinitePilotWindow(window) {
  return window?.schemaVersion === 15 && window.approvalDecision === A6_C341_FINITE_PILOT_DECISION;
}

export function a6C341FiniteCapacity(basis) {
  dataObject(basis, [...Object.keys(A6_C341_SOURCE_HISTORY), "purposeCoreId"]);
  if (!validHash(basis.purposeCoreId)
    || Object.entries(A6_C341_SOURCE_HISTORY).some(([key, value]) => basis[key] !== value)) {
    fail("c341_archival_source_binding_invalid");
  }
  return Object.freeze({ ...A6_C265_FINITE_CAPACITY,
    schemaVersion: 10, type: "a6-c341-supervised-two-card-pilot-capacity",
    baselineLines: basis.starts, baselineStarts: basis.starts, baselineSha256: basis.ledgerSha256,
    operatingCeiling: A6_C328_SOURCE_CAPACITY.operatingCeiling, globalCeiling: A6_C328_SOURCE_CAPACITY.globalCeiling });
}

const retainedSourceCapacity = new Map([
  [A6_C322_DIAGNOSTIC_RECORD_SHA256, { capacity: A6_C323_SOURCE_CAPACITY, maximumSourceStarts: 240, minimumClose: 1508 }],
  [A6_C324_DIAGNOSTIC_RECORD_SHA256, { capacity: A6_C325_SOURCE_CAPACITY, maximumSourceStarts: 250, minimumClose: 1518 }],
  [A6_C326_DIAGNOSTIC_RECORD_SHA256, { capacity: A6_C327_SOURCE_CAPACITY, maximumSourceStarts: 253, minimumClose: 1536 }],
  [A6_C327_STOPPED_SOURCE_RECORD_SHA256, { capacity: A6_C328_SOURCE_CAPACITY, maximumSourceStarts: 253, minimumClose: 1568 }],
]);
export function a6C265RenewedFiniteCapacity(basis) {
  const partial = basis && Object.hasOwn(basis, "diagnosticRecordSha256");
  dataObject(basis, ["recordSha256", "artifactSha256", "ledgerSha256", "ledgerBytes", "journalSha256",
    "journalBytes", "starts", "journalRequests", "maximumSourceStarts", "lastSettledAt", "requiredThrough",
    ...(partial ? ["diagnosticRecordSha256"] : [])]);
  const prior = A6_C265_FINITE_SOURCE;
  const retained = retainedSourceCapacity.get(basis.diagnosticRecordSha256);
  if (partial && (!retained || basis.maximumSourceStarts !== retained.maximumSourceStarts || basis.starts < retained.minimumClose))
    fail("c323_finite_source_basis_invalid");
  const selected = partial ? retained.capacity : a6C265ScopedRenewalCapacity(basis.maximumSourceStarts);
  if (!["recordSha256", "artifactSha256", "ledgerSha256", "journalSha256"].every(key => validHash(basis[key]) && basis[key] !== prior[key])
    || !Number.isSafeInteger(basis.starts) || basis.starts <= prior.starts || basis.starts > selected.integrationMaximumFinalStarts
    || !Number.isSafeInteger(basis.ledgerBytes) || basis.ledgerBytes <= prior.ledgerBytes || basis.ledgerBytes > 2 * 1024 * 1024
    || !Number.isSafeInteger(basis.journalBytes) || basis.journalBytes <= prior.journalBytes || basis.journalBytes > 2 * 1024 * 1024
    || basis.journalRequests !== prior.journalRequests + basis.starts - prior.starts
    || instant(basis.lastSettledAt) > instant(basis.requiredThrough)) fail("c265_renewed_finite_source_basis_invalid");
  return Object.freeze({ ...A6_C265_FINITE_CAPACITY, schemaVersion: 9,
    type: "a6-inactive-post-c265-scoped-renewal-finite-pilot-capacity-policy",
    baselineLines: basis.starts, baselineStarts: basis.starts, baselineSha256: basis.ledgerSha256,
    operatingCeiling: selected.operatingCeiling, globalCeiling: selected.globalCeiling });
}

/** Exact successor metadata only. Populated production adoption and original signed intake remain separate. */
export function validateA6C265FinitePilotWindow(value) {
  const renewed = value?.approvalDecision === A6_C265_RENEWED_FINITE_PILOT_DECISION;
  const isolated = isC341FinitePilotWindow(value);
  dataObject(value, [...KEYS, "programme", "windowIndex", "predecessorRecordSha256", "sourceRecordSha256", "capacityPolicySha256",
    ...(renewed || isolated ? ["sourceBasis"] : [])]);
  const source = renewed || isolated ? value.sourceBasis : A6_C265_FINITE_SOURCE;
  const capacity = isolated ? a6C341FiniteCapacity(source)
    : renewed ? a6C265RenewedFiniteCapacity(source) : A6_C265_FINITE_CAPACITY;
  if (value.schemaVersion !== 15 || (!renewed && !isolated && value.approvalDecision !== A6_C265_FINITE_PILOT_DECISION)
    || value.capacityPolicySha256 !== hashCatalogValueSync(capacity) || value.sourceRecordSha256 !== source.recordSha256
    || value.baselineLines !== source.starts || value.baselineStarts !== source.starts || value.baselineSha256 !== source.ledgerSha256
    || value.programme?.baselineLines !== source.starts || value.programme?.baselineStarts !== source.starts
    || value.programme?.baselineSha256 !== source.ledgerSha256 || value.operatingCeilingBefore !== capacity.operatingCeiling
    || value.operatingCeiling !== source.starts + A6_FINITE_PILOT_DESIGN.maximumNewStarts || value.globalCeiling !== capacity.globalCeiling
    || ((renewed || isolated) && instant(value.approvedAt) <= instant(source.lastSettledAt))
    || (renewed && instant(value.approvedAt) > instant(source.requiredThrough)))
    fail("c265_finite_pilot_binding_invalid");
  const { sourceRecordSha256: _source, capacityPolicySha256: _capacity, sourceBasis: _basis, ...legacy } = value;
  const validated = validateLegacyA6FinitePilotWindow({ ...legacy, schemaVersion: 2,
    approvalDecision: A6_FINITE_PILOT_DECISION, baselineLines: 884, baselineStarts: 884,
    baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, operatingCeilingBefore: 913,
    operatingCeiling: 1133, globalCeiling: 1250,
    programme: { ...value.programme, baselineLines: 1077, baselineStarts: 1077 } }, isolated);
  return Object.freeze({ ...value, phaseMaxima: validated.phaseMaxima,
    ...(renewed || isolated ? { sourceBasis: Object.freeze({ ...source }) } : {}),
    programme: Object.freeze({ ...value.programme, windows: validated.programme.windows }) });
}
