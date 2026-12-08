// The prospective source window is distinct from every historical successor grant.
// Only a reviewed recorded entry can be selected by production. The approved inactive design records none.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { validateAllTrailsDiagnosticWindow, allTrailsDiagnosticCapacity } from "./acquisition-alltrails-diagnostic-policy.mjs";
import { A6_C265_FINITE_SOURCE, a6FinitePilotProgrammeWindows, A6_C249_CAPACITY, A6_FINITE_PILOT_DESIGN, A6_PROSPECTIVE_WINDOW_DESIGN, A6_INTEGRATION_SETTLED_TARGETS, A6_MAX_DIAGNOSTIC_POLICY, isC341FinitePilotWindow, validateA6AcquisitionWindow } from "../shared/a6FreshnessCapacity.js";
import { BARKBOX_DIAGNOSTIC_POLICY, BARKBOX_DIAGNOSTIC_SCHEMA, validateBarkBoxDiagnosticWindow } from "./acquisition-barkbox-diagnostic-policy.mjs";
import { C260_COMPLETION_SCHEMA, C260_WIX_URL, C261_COMPLETION_SCHEMA,
  C263_COMPLETION_SCHEMA, C265_COMPLETION_SCHEMA, completionSourceCapacity, isCompletionSourceWindow, validateCancellationCompletionWindow } from "./acquisition-cancellation-completion-policy.mjs";
import { isC265ScopedRenewal, validateC265ScopedRenewalWindow, c265ScopedRenewalCapacity } from "./acquisition-c265-renewal-policy.mjs";
import { isMicrosoftDiagnostic, validateMicrosoftDiagnosticWindow,
  MICROSOFT_DIAGNOSTIC_CAPACITY } from "./acquisition-microsoft-diagnostic-policy.mjs";
import { C322_CONSUMED_DIAGNOSTIC, C324_CONSUMED_DIAGNOSTIC, C326_CONSUMED_DIAGNOSTIC, C327_CONSUMED_SOURCE_STOP,
  isC323SourceSuccessor, isC325SourceSuccessor, isC327SourceSuccessor, isC328SourceSuccessor,
  isPartialSourceSuccessor, partialSourceCapacity, partialSourcePredecessor,
  validatePartialSourceSuccessor } from "./acquisition-c323-source-successor-policy.mjs";
import { C324_DIAGNOSTIC_CAPACITY, isC324FifthRedirectDiagnostic,
  validateC324FifthRedirectDiagnostic } from "./acquisition-c324-fifth-redirect-policy.mjs";
import { C326_DIAGNOSTIC_CAPACITY, isC326FabFitFunDiagnostic,
  validateC326FabFitFunDiagnostic } from "./acquisition-c326-fabfitfun-diagnostic-policy.mjs";
import { validateApprovedLedgerBaseline } from "./acquisition-approved-extension.mjs";
import { freshnessReservationState, prospectiveReservationState } from "./acquisition-freshness-reservation.mjs";
import { validateAcquisitionRecord } from "./acquisition-grant-ledger.mjs";
import { a6PilotScope, a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { PROSPECTIVE_TRANSPORT_POLICY,
  validateProspectiveWindowTransportBinding, prospectiveWindowPolicySha256, validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { readC341AdoptedProgramme } from "./freshness-k1-pilot-purpose.mjs";

export const RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS = Object.freeze([]);
export const PROSPECTIVE_WINDOW_LAPSE_SUFFIX = ".prospective-window-lapses.jsonl";
const fail = (code, detail) => { throw Object.assign(new Error("prospective window: " + detail), { code }); };
const invalid = detail => fail("ACQUISITION_WINDOW_INVALID", detail);
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonicalJson = value => JSON.stringify(value, (_key, item) => item && !Array.isArray(item)
  && typeof item === "object" ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const instant = value => {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : null;
};
const witnessKeys = ["baselineSha256", "expiresAt", "observedAt", "recordSha256", "schemaVersion", "type", "windowId"];
const windowId = value => typeof value === "string" && /^approved-prospective-freshness-window-[A-Za-z0-9._:-]{1,120}$/.test(value);
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function ledgerRows(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 2 * 1024 * 1024 || bytes.at(-1) !== 10)
    fail("ACQUISITION_ACCOUNTING_UNREADABLE", "complete bounded ledger bytes required");
  return bytes.toString("utf8").split("\n").slice(0, -1).map(line => {
    let row;
    try { row = JSON.parse(line); } catch { fail("ACQUISITION_ACCOUNTING_UNREADABLE", "invalid ledger line"); }
    if (validateAcquisitionRecord(row) === null)
      fail("ACQUISITION_ACCOUNTING_UNREADABLE", "invalid ledger record");
    return row;
  });
}

function validateRecordedWindow(record) {
  if (isC326FabFitFunDiagnostic(record)) return validateC326FabFitFunDiagnostic(record);
  if (isC324FifthRedirectDiagnostic(record)) return validateC324FifthRedirectDiagnostic(record);
  if (isPartialSourceSuccessor(record)) return validatePartialSourceSuccessor(record);
  if (isMicrosoftDiagnostic(record)) return validateMicrosoftDiagnosticWindow(record);
  if (isC265ScopedRenewal(record)) return validateC265ScopedRenewalWindow(record);
  if (isCompletionSourceWindow(record)) return validateCancellationCompletionWindow(record);
  if (record?.schemaVersion === 7) return validateAllTrailsDiagnosticWindow(record);
  if (record?.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA) return validateBarkBoxDiagnosticWindow(record);
  return validateA6AcquisitionWindow(record);
}

function sourceWindowCapacity(window) {
  if (isC326FabFitFunDiagnostic(window)) return C326_DIAGNOSTIC_CAPACITY;
  if (isC324FifthRedirectDiagnostic(window)) return C324_DIAGNOSTIC_CAPACITY;
  if (isPartialSourceSuccessor(window)) return partialSourceCapacity(window);
  if (isMicrosoftDiagnostic(window)) return MICROSOFT_DIAGNOSTIC_CAPACITY;
  return isC265ScopedRenewal(window) ? c265ScopedRenewalCapacity(window.phaseMaxima.integration) : completionSourceCapacity(window);
}

function windowReservation(bytes, rows, window) {
  const capacity = sourceWindowCapacity(window) ?? (window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA ? A6_C249_CAPACITY
    : window.schemaVersion === 7 ? allTrailsDiagnosticCapacity(window) : null);
  return capacity ? Object.freeze({ ...freshnessReservationState(bytes, rows),
    globalCeiling: capacity.globalCeiling, generalCeiling: capacity.globalCeiling - capacity.reservationStarts })
    : prospectiveReservationState(bytes, rows, window);
}

/** Structural record + original historical/reservation prefixes. This authenticates no approval or transport. */
export function validateProspectiveWindowLedger(record, bytes, ledgerPath) {
  const window = validateRecordedWindow(record);
  if (ledgerPath !== window.ledgerPath) invalid("foreign ledger");
  const snapshot = Buffer.from(bytes instanceof Uint8Array ? bytes : []);
  const rows = ledgerRows(snapshot);
  validateApprovedLedgerBaseline(snapshot);
  let end = 0;
  for (let line = 0; line < window.baselineLines; line += 1) {
    const next = snapshot.indexOf(10, end);
    if (next < 0) fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "884 baseline missing");
    end = next + 1;
  }
  const prefix = snapshot.subarray(0, end), baselineRows = rows.slice(0, window.baselineLines);
  if (digest(prefix) !== window.baselineSha256 || baselineRows.filter(row => row.type === "START").length !== window.baselineStarts)
    fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "884 baseline altered");
  const baseline = freshnessReservationState(prefix, baselineRows);
  if (baseline.programmeStarts !== window.baselineProgrammeStarts) invalid("programme baseline changed");
  if ([2, 6, 9, 15].includes(window.schemaVersion)) {
    const programme = window.programme;
    const programmeRows = rows.slice(0, programme.baselineLines);
    const prefixEnd = snapshot.toString("utf8").split("\n").slice(0, programme.baselineLines).join("\n") + "\n";
    if (programmeRows.length !== programme.baselineLines || digest(Buffer.from(prefixEnd)) !== programme.baselineSha256
      || programmeRows.filter(row => row.type === "START").length !== programme.baselineStarts
      || rows.slice(window.baselineLines, programme.baselineLines).some(row => instant(row.at) >= instant(window.approvedAt)))
      fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "programme baseline must match complete retained prior history");
  }
  if (window.schemaVersion === 15) {
    const source = window.sourceBasis ?? A6_C265_FINITE_SOURCE;
    const sourceEnd = source.ledgerBytes;
    const predecessor = isC341FinitePilotWindow(window) ? C327_CONSUMED_SOURCE_STOP
      : [C322_CONSUMED_DIAGNOSTIC, C324_CONSUMED_DIAGNOSTIC, C326_CONSUMED_DIAGNOSTIC, C327_CONSUMED_SOURCE_STOP]
        .find(item => item.recordSha256 === source.diagnosticRecordSha256);
    if (snapshot.length < sourceEnd || snapshot[sourceEnd - 1] !== 10
      || digest(snapshot.subarray(0, sourceEnd)) !== source.ledgerSha256
      || (predecessor && digest(snapshot.subarray(0, predecessor.ledgerBytes)) !== predecessor.ledgerSha256)
      || (window.sourceBasis && (sourceEnd !== prefix.length
        || rows.slice(predecessor?.starts ?? A6_C265_FINITE_SOURCE.starts, source.starts)
          .some(row => row.acquisition?.recordSha256 !== source.recordSha256))))
      fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "C265 exact immutable ledger prefix changed");
  }
  const reservation = windowReservation(snapshot, rows, window);
  const latestAt = Math.max(...rows.map(row => instant(row.at)));
  return Object.freeze({ window, reservation, latestAt, recordSha256: digest(canonicalJson(window)) });
}


/**
 * Exact accounting at each recorded START, independent of today's expiry. This proves neither
 * human approval nor redirect/response provenance nor the original signed SCOPED request.
 * Future admission still requires the recorded resolver, durable journal and private transport.
 */
export function validateProspectiveWindowRecords(records) {
  if (!Array.isArray(records)) invalid("record list required");
  const windows = records.map(validateRecordedWindow);
  const renewal = windows.find(isC265ScopedRenewal);
  const successorProgramme = windows.filter(window => window.schemaVersion === 15);
  const microsoft = windows.find(isMicrosoftDiagnostic);
  const partial = windows.find(isC323SourceSuccessor);
  const diagnosticFifth = windows.find(isC324FifthRedirectDiagnostic);
  const successor = windows.find(isC325SourceSuccessor);
  const fabfitfun = windows.find(isC326FabFitFunDiagnostic);
  const remainder = windows.find(isC327SourceSuccessor);
  const afterRateLimit = windows.find(isC328SourceSuccessor);
  if (afterRateLimit && !successorProgramme.length) {
    if (windows.length !== 19 || windows[18] !== afterRateLimit || windows[17] !== remainder)
      invalid("one exact post429 successor after C327 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 18)), prior = historical[17];
    if (afterRateLimit.refreshPredecessor.windowId !== prior.windowId
      || afterRateLimit.refreshPredecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(afterRateLimit.effectiveFrom) < instant(prior.expiresAt)
      || historical.some(window => window.windowId === afterRateLimit.windowId)) invalid("C328 predecessor changed");
    return Object.freeze(windows);
  }
  if (remainder && !successorProgramme.length) {
    if (windows.length !== 18 || windows[17] !== remainder || fabfitfun !== windows[16])
      invalid("one exact remainder successor after C326 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 17)), prior = historical[16];
    if (remainder.refreshPredecessor.windowId !== prior.windowId
      || remainder.refreshPredecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(remainder.effectiveFrom) < instant(prior.expiresAt)
      || historical.some(window => window.windowId === remainder.windowId)) invalid("C327 predecessor changed");
    return Object.freeze(windows);
  }
  if (fabfitfun && !successorProgramme.length) {
    if (windows.length !== 17 || windows[16] !== fabfitfun || successor !== windows[15])
      invalid("one exact FabFitFun diagnostic after C325 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 16)), prior = historical[15];
    if (fabfitfun.refreshPredecessor.windowId !== prior.windowId
      || fabfitfun.refreshPredecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(fabfitfun.effectiveFrom) < instant(prior.expiresAt)
      || historical.some(window => window.windowId === fabfitfun.windowId)) invalid("C326 predecessor changed");
    return Object.freeze(windows);
  }
  if (successor && !successorProgramme.length) {
    if (windows.length !== 16 || windows[15] !== successor || diagnosticFifth !== windows[14])
      invalid("one exact source successor after C324 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 15)), prior = historical[14];
    if (successor.refreshPredecessor.windowId !== prior.windowId
      || successor.refreshPredecessor.recordSha256 !== digest(canonicalJson(prior))
      || canonicalJson(successor.partialPlan.targets) !== canonicalJson(historical[13].partialPlan.targets)
      || instant(successor.effectiveFrom) < instant(prior.expiresAt)
      || historical.some(window => window.windowId === successor.windowId)) invalid("C325 predecessor changed");
    return Object.freeze(windows);
  }
  if (diagnosticFifth && !successorProgramme.length) {
    if (windows.length !== 15 || windows[14] !== diagnosticFifth || partial !== windows[13])
      invalid("one exact fifth-hop diagnostic after C323 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 14)), prior = historical[13];
    if (diagnosticFifth.refreshPredecessor.windowId !== prior.windowId
      || diagnosticFifth.refreshPredecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(diagnosticFifth.effectiveFrom) < instant(prior.expiresAt)
      || historical.some(window => window.windowId === diagnosticFifth.windowId)) invalid("C324 predecessor changed");
    return Object.freeze(windows);
  }
  if (partial && !successorProgramme.length) {
    if (windows.length !== 14 || windows[13] !== partial || microsoft !== windows[12])
      invalid("one exact partial source successor after C322 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 13)), diagnostic = historical[12];
    if (partial.refreshPredecessor.windowId !== diagnostic.windowId
      || partial.refreshPredecessor.recordSha256 !== digest(canonicalJson(diagnostic))
      || canonicalJson(partial.partialPlan.targets) !== canonicalJson(historical[11].renewalPlan.targets.slice(2))
      || instant(partial.effectiveFrom) < instant(diagnostic.expiresAt)
      || historical.some(window => window.windowId === partial.windowId)) invalid("C323 partial source predecessor changed");
    return Object.freeze(windows);
  }
  if (microsoft && !partial) {
    if (windows.length !== 13 || windows[12] !== microsoft || renewal !== windows[11])
      invalid("one exact Microsoft diagnostic after C321 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 12)), prior = historical[11];
    if (microsoft.refreshPredecessor.windowId !== prior.windowId
      || microsoft.refreshPredecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(microsoft.effectiveFrom) < instant(prior.expiresAt)
      || historical.some(window => window.windowId === microsoft.windowId)) invalid("Microsoft diagnostic predecessor changed");
    return Object.freeze(windows);
  }
  if (renewal && !successorProgramme.length) {
    if (windows.length !== 12 || windows[11] !== renewal) invalid("one exact scoped renewal after C265 required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 11));
    const prior = historical[10];
    if (prior?.schemaVersion !== C265_COMPLETION_SCHEMA || renewal.refreshPredecessor.windowId !== prior.windowId
      || digest(canonicalJson(prior)) !== A6_C265_FINITE_SOURCE.recordSha256
      || instant(renewal.effectiveFrom) < instant(prior.expiresAt)
      || historical.some(window => window.windowId === renewal.windowId)) invalid("scoped renewal predecessor changed");
    return Object.freeze(windows);
  }
  if (successorProgramme.length) {
    const prefixLength = afterRateLimit ? 19 : remainder ? 18 : successor ? 16 : partial ? 14 : renewal ? 12 : 11;
    if (windows.length !== prefixLength + 8 || successorProgramme.length !== 8
      || windows.slice(0, prefixLength).some(window => window.schemaVersion === 15))
      invalid("exact source prefix and complete eight-window C265 programme required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, prefixLength)), source = historical.at(-1);
    const first = successorProgramme[0], expected = a6FinitePilotProgrammeWindows(first), basis = first.sourceBasis;
    const sourceIdentity = digest(canonicalJson(source));
    const sourcePredecessor = isPartialSourceSuccessor(source) ? partialSourcePredecessor(source) : null;
    const plan = sourcePredecessor ? source.partialPlan : source.renewalPlan;
    const sourceMatches = isC341FinitePilotWindow(first)
      ? isC328SourceSuccessor(source) && basis.recordSha256 === sourceIdentity
        && instant(basis.lastSettledAt) >= instant(source.effectiveFrom)
        && instant(basis.lastSettledAt) < instant(source.expiresAt)
      : renewal ? Boolean(basis && plan
      && basis.recordSha256 === sourceIdentity && basis.requiredThrough === plan.requiredThrough
      && (sourcePredecessor ? basis.diagnosticRecordSha256 === sourcePredecessor.recordSha256
        && basis.maximumSourceStarts === sourcePredecessor.starts - A6_C265_FINITE_SOURCE.starts + source.phaseMaxima.integration
        : !Object.hasOwn(basis, "diagnosticRecordSha256") && basis.maximumSourceStarts === source.phaseMaxima.integration)
      && instant(basis.lastSettledAt) >= instant(source.effectiveFrom) && instant(basis.lastSettledAt) < instant(source.expiresAt))
      : !basis && source.schemaVersion === C265_COMPLETION_SCHEMA && sourceIdentity === A6_C265_FINITE_SOURCE.recordSha256;
    if (!sourceMatches || instant(first.approvedAt) < instant(source.expiresAt)
      || canonicalJson(windows.slice(prefixLength)) !== canonicalJson(expected)
      || new Set(windows.map(window => window.windowId)).size !== windows.length)
      invalid("C265 finite source identity, expired source interval or exact programme chain changed");
    return Object.freeze(windows);
  }
  const finalTwo = windows.find(window => window.schemaVersion === C265_COMPLETION_SCHEMA);
  if (finalTwo) {
    if (windows.length !== 11 || windows[10] !== finalTwo) invalid("one exact final-two completion successor required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 10));
    const prior = historical[9], predecessor = finalTwo.refreshPredecessor;
    if (prior?.schemaVersion !== C263_COMPLETION_SCHEMA || predecessor.windowId !== prior.windowId
      || predecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(finalTwo.approvedAt) <= instant(prior.effectiveFrom)
      || historical.some(window => window.windowId === finalTwo.windowId))
      invalid("final-two predecessor or approval interval changed");
    return Object.freeze(windows);
  }
  const post429 = windows.find(window => window.schemaVersion === C263_COMPLETION_SCHEMA);
  if (post429) {
    if (windows.length !== 10 || windows[9] !== post429) invalid("one exact post429 completion successor required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 9));
    const prior = historical[8], predecessor = post429.refreshPredecessor;
    if (prior?.schemaVersion !== C261_COMPLETION_SCHEMA || predecessor.windowId !== prior.windowId
      || predecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(post429.approvedAt) <= instant(prior.effectiveFrom)
      || historical.some(window => window.windowId === post429.windowId))
      invalid("post429 predecessor or approval interval changed");
    return Object.freeze(windows);
  }
  const wixLast = windows.find(window => window.schemaVersion === C261_COMPLETION_SCHEMA);
  if (wixLast) {
    if (windows.length !== 9 || windows[8] !== wixLast) invalid("one exact Wix-last successor required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 8));
    const prior = historical[7], predecessor = wixLast.refreshPredecessor;
    if (prior?.schemaVersion !== C260_COMPLETION_SCHEMA || predecessor.windowId !== prior.windowId
      || predecessor.recordSha256 !== digest(canonicalJson(prior))
      || instant(wixLast.approvedAt) <= instant(prior.effectiveFrom)
      || historical.some(window => window.windowId === wixLast.windowId)) invalid("Wix-last predecessor or approval interval changed");
    return Object.freeze(windows);
  }
  const completion = windows.find(window => window.schemaVersion === C260_COMPLETION_SCHEMA);
  if (completion) {
    if (windows.length !== 8 || windows[7] !== completion) invalid("one exact completion after the BarkBox diagnostic required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 7));
    const diagnostic = historical[6], predecessor = completion.refreshPredecessor;
    if (diagnostic?.schemaVersion !== BARKBOX_DIAGNOSTIC_SCHEMA || predecessor.windowId !== diagnostic.windowId
      || predecessor.recordSha256 !== digest(canonicalJson(diagnostic))
      || instant(completion.approvedAt) <= instant(diagnostic.effectiveFrom)
      || historical.some(window => window.windowId === completion.windowId))
      invalid("completion predecessor or approval interval changed");
    return Object.freeze(windows);
  }
  if (windows.some(window => window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA)) {
    const diagnostic = windows[6];
    if (windows.length !== 7 || diagnostic?.schemaVersion !== BARKBOX_DIAGNOSTIC_SCHEMA)
      invalid("one exact BarkBox diagnostic after the refresh is required");
    const historical = validateProspectiveWindowRecords(windows.slice(0, 6));
    const refresh = historical[5], predecessor = diagnostic.refreshPredecessor;
    if (refresh.schemaVersion !== 8 || predecessor.windowId !== refresh.windowId
      || predecessor.recordSha256 !== digest(canonicalJson(refresh))
      || instant(diagnostic.effectiveFrom) < instant(refresh.expiresAt)
      || historical.some(window => window.windowId === diagnostic.windowId))
      invalid("BarkBox diagnostic predecessor or approval interval changed");
    return Object.freeze(windows);
  }
  const refresh = windows.find(window => window.schemaVersion === 8);
  if (refresh) {
    const historical = validateProspectiveWindowRecords(windows.slice(0, 5));
    const programme = windows.slice(6), prior = refresh.refreshPredecessor;
    if (![6, 14].includes(windows.length) || windows[5] !== refresh || historical[4]?.schemaVersion !== 7
      || prior.windowId !== historical[4].windowId || prior.recordSha256 !== digest(canonicalJson(historical[4]))
      || instant(refresh.effectiveFrom) <= instant(historical[4].expiresAt)
      || windows.filter(window => window.schemaVersion === 8).length !== 1
      || programme.some(window => window.schemaVersion !== 9
        || window.sourceRecordSha256 !== digest(canonicalJson(refresh))
        || instant(window.approvedAt) < instant(refresh.expiresAt)))
      invalid("exact retained five-window prefix, one refresh and optional complete later programme required");
    if (programme.length) {
      const first = programme[0], descriptor = canonicalJson(first.programme);
      const common = window => canonicalJson(Object.fromEntries(Object.entries(window).filter(([key]) =>
        !["windowId", "effectiveFrom", "expiresAt", "phaseMaxima", "windowIndex", "predecessorRecordSha256"].includes(key))));
      if (first.predecessorRecordSha256 !== null) invalid("refresh programme root predecessor changed");
      for (const [index, window] of programme.entries()) {
        if (window.windowIndex !== index || canonicalJson(window.programme) !== descriptor || common(window) !== common(first)
          || index && window.predecessorRecordSha256 !== digest(canonicalJson(programme[index - 1])))
          invalid("refresh programme order, predecessor or approval changed");
      }
    }
    if (new Set(windows.map(window => window.windowId)).size !== windows.length) invalid("duplicate refresh identity");
    return Object.freeze(windows);
  }
  if (windows.some(window => window.schemaVersion === 9)) invalid("refresh programme requires exact refresh predecessor");
  const finite = windows.filter(window => [2, 6, 9, 15].includes(window.schemaVersion)), legacy = windows.filter(window => window.schemaVersion === 1);
  const successors = windows.filter(window => window.schemaVersion === 3);
  const diagnostic = windows.find(window => window.schemaVersion === 4);
  const capacitySource = windows.find(window => window.schemaVersion === 5);
  const allTrails = windows.find(window => window.schemaVersion === 7);
  if (diagnostic) {
    const prior = diagnostic.diagnosticPredecessor;
    if (!(allTrails ? [5, 13] : capacitySource ? [4, 12] : [3, 11]).includes(windows.length) || (!capacitySource && windows.length === 11 && (finite.length !== 8
      || finite[0].programme.baselineLines !== 913 || finite[0].programme.baselineStarts !== 913))
      || windows[2] !== diagnostic || windows[0].schemaVersion !== 1
      || windows[1].schemaVersion !== 3 || prior.windowId !== windows[1].windowId
      || prior.recordSha256 !== digest(canonicalJson(windows[1]))
      || instant(diagnostic.effectiveFrom) <= instant(windows[1].effectiveFrom))
      invalid("one exact retained legacy/successor/diagnostic prefix and optional complete eight-window programme required");
  }
  if (capacitySource) {
    const prior = capacitySource.sourcePredecessor;
    if (!diagnostic || windows[3] !== capacitySource || prior.windowId !== diagnostic.windowId
      || prior.recordSha256 !== digest(canonicalJson(diagnostic))
      || instant(capacitySource.effectiveFrom) <= instant(diagnostic.effectiveFrom)
      || windows.filter(window => window.schemaVersion === 5).length !== 1
      || (finite.length && (finite.some(window => window.schemaVersion !== 6
        || window.sourceRecordSha256 !== digest(canonicalJson(capacitySource)))
        || finite[0].programme.baselineStarts < 913 || finite[0].programme.baselineStarts > 1139)))
      invalid("exact one capacity-source record and its complete finite programme required");
  } else if (finite.some(window => window.schemaVersion === 6)) invalid("capacity programme requires retained capacity source");
  if (allTrails) {
    const prior = allTrails.sourcePredecessor;
    if (!capacitySource || windows[4] !== allTrails || windows.filter(window => window.schemaVersion === 7).length !== 1
      || prior.windowId !== capacitySource.windowId || prior.recordSha256 !== digest(canonicalJson(capacitySource))
      || instant(allTrails.effectiveFrom) <= instant(capacitySource.effectiveFrom)
      || (finite.length && finite[0].programme.baselineStarts !== 1124))
      invalid("one exact fifth AllTrails diagnostic and optional complete post1124 programme required");
  }
  if (successors.length > 1 || (successors.length && (legacy.length !== 1 || windows[0] !== legacy[0]
    || windows[1] !== successors[0]))) invalid("exactly one retained legacy root and one integration successor required");
  if (successors.length) {
    const successor = successors[0], prior = successor.integrationPredecessor, root = legacy[0];
    const remaining = PROSPECTIVE_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration"
      && !A6_INTEGRATION_SETTLED_TARGETS.includes(target.initialUrl)).map(target => target.initialUrl).sort();
    if (prior.windowId !== root.windowId || prior.recordSha256 !== digest(canonicalJson(root))
      || instant(successor.effectiveFrom) <= instant(root.effectiveFrom)
      || prior.remainingTargetSetSha256 !== digest(JSON.stringify(remaining))) invalid("successor predecessor/remaining targets changed");
  }
  if ((!finite.length && legacy.length > 1) || legacy.length > 1 || (finite.length && finite.length !== 8))
    invalid("one complete finite eight-window programme and at most one retained legacy window required");
  if (finite.length) {
    const first = finite[0], descriptor = canonicalJson(first.programme);
    const common = window => canonicalJson(Object.fromEntries(Object.entries(window).filter(([key]) =>
      !["windowId", "effectiveFrom", "expiresAt", "phaseMaxima", "windowIndex", "predecessorRecordSha256"].includes(key))));
    for (let index = 0; index < finite.length; index++) {
      const window = finite[index];
      if (window.windowIndex !== index || canonicalJson(window.programme) !== descriptor || common(window) !== common(first)
        || (index && window.predecessorRecordSha256 !== digest(canonicalJson(finite[index - 1]))))
        invalid("finite record order, predecessor, approval or scope changed");
    }
    if (legacy.length && !successors.length && !(instant(legacy[0].expiresAt) <= instant(first.effectiveFrom)
      || instant(legacy[0].effectiveFrom) >= instant(finite.at(-1).expiresAt)))
      invalid("legacy window overlaps the entire finite programme interval");
  }
  if (windows.some((window, index) => index && ![3, 4, 5, 7].includes(window.schemaVersion) && instant(window.effectiveFrom) < instant(windows[index - 1].expiresAt))
    || new Set(windows.map(window => window.windowId)).size !== windows.length) invalid("window order/overlap/identity changed");
  return Object.freeze(windows);
}

export function inspectProspectiveWindowStartHistory(record, bytes, ledgerPath, records = [record]) {
  const windows = validateProspectiveWindowRecords(records);
  const snapshot = Buffer.from(bytes instanceof Uint8Array ? bytes : []);
  const binding = validateProspectiveWindowLedger(record, snapshot, ledgerPath), window = binding.window;
  if (!windows.some(candidate => canonicalJson(candidate) === canonicalJson(window))) invalid("selected record absent from retained history");
  const rows = ledgerRows(snapshot), later = rows.slice(A6_PROSPECTIVE_WINDOW_DESIGN.baselineStarts), scope = a6PilotScope(window.scope);
  const states = new Map(windows.map(candidate => {
    validateProspectiveWindowTransportBinding(candidate);
    return [candidate.windowId, { window: candidate, recordSha256: digest(canonicalJson(candidate)), starts: 0,
      phaseStarts: { integration: 0, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0 },
      untouchedStarts: 0,
      scopedGroups: [0, 0], attempts: new Map(), targets: new Set() }];
  }));
  const groups = [0, 0], attemptOwners = new Set();
  let lastAt = Math.max(...rows.slice(0, A6_PROSPECTIVE_WINDOW_DESIGN.baselineStarts).map(row => instant(row.at))), observedStarts = A6_PROSPECTIVE_WINDOW_DESIGN.baselineStarts;
  for (const row of later) {
    const meta = row.acquisition, at = instant(row.at), state = states.get(meta?.windowId), owner = state?.window;
    if (row.type !== "START" || !meta || !state || meta.recordSha256 !== state.recordSha256
      || meta.policySha256 !== prospectiveWindowPolicySha256(owner) || at < instant(owner.effectiveFrom)
      || at >= instant(owner.expiresAt) || at < lastAt) invalid("foreign historical START does not match exact window/time/prefix");
    if (owner.schemaVersion === 4 && (meta.phase !== "integration" || meta.initialUrl !== A6_MAX_DIAGNOSTIC_POLICY.initialUrl
      || meta.method !== "HEAD" || meta.ordinal !== 1 || meta.url !== meta.initialUrl)) invalid("diagnostic exact one HEAD required");
    if (owner.schemaVersion === 3 && (meta.phase !== "integration"
      || A6_INTEGRATION_SETTLED_TARGETS.includes(meta.initialUrl))) invalid("successor target/phase outside remaining subset");
    const hop = validateProspectiveWindowTransportHop(owner, { phase: meta.phase, initialUrl: meta.initialUrl,
      url: meta.url, method: meta.method, ordinal: meta.ordinal });
    if (meta.phase === "scoped") {
      if (row.campaign !== a6PilotScopeCampaign(window.scope, hop.groupIndex))
        invalid("historical SCOPED campaign differs; signed request remains separately required");
      state.scopedGroups[hop.groupIndex] += 1; groups[hop.groupIndex] += 1;
      if (state.scopedGroups[hop.groupIndex] > owner.phaseMaxima.scopedGroups[hop.groupIndex]) invalid("historical group ceiling");
    } else if (row.campaign.startsWith(scope.campaignPrefix)) invalid("GENERAL cannot claim programme attribution");
    const key = meta.phase + "\n" + meta.initialUrl, prior = state.attempts.get(meta.attemptId);
    if (!prior) {
      if (meta.ordinal !== 1 || state.targets.has(key) || attemptOwners.has(meta.attemptId))
        invalid("historical repeated target, cross-window attempt or missing first hop");
      state.targets.add(key); attemptOwners.add(meta.attemptId);
    } else if (prior.key !== key || prior.campaign !== row.campaign || prior.ordinal + 1 !== meta.ordinal)
      invalid("historical attempt reused or hop sequence changed");
    state.attempts.set(meta.attemptId, { key, campaign: row.campaign, ordinal: meta.ordinal });
    state.starts += 1; state.phaseStarts[meta.phase] += 1;
    if ([C261_COMPLETION_SCHEMA, C263_COMPLETION_SCHEMA, C265_COMPLETION_SCHEMA].includes(owner.schemaVersion) && meta.initialUrl !== C260_WIX_URL
      && ++state.untouchedStarts > completionSourceCapacity(owner).untouchedMaximum) invalid("historical Wix-last untouched ceiling");
    if (state.phaseStarts[meta.phase] > owner.phaseMaxima[meta.phase]) invalid("historical phase ceiling");
    if (owner.schemaVersion === 3 && state.starts > 219) invalid("successor aggregate ceiling");
    const sourceCeiling = sourceWindowCapacity(owner)?.integrationMaximumFinalStarts
      ?? (owner.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA
        ? BARKBOX_DIAGNOSTIC_POLICY.baselineStarts + BARKBOX_DIAGNOSTIC_POLICY.maximumStarts : null);
    if (++observedStarts > (sourceCeiling ?? (owner.schemaVersion === 8 ? 1361 : owner.schemaVersion === 7 ? 1124 : owner.schemaVersion === 5 ? 1139 : owner.schemaVersion === 4 ? 913 : owner.schemaVersion === 3 ? 1121 : owner.operatingCeiling))) invalid("historical START exceeds its own operating ceiling");
    lastAt = at;
  }
  const capacityOwner = windows.findLast(window => isCompletionSourceWindow(window) || isC265ScopedRenewal(window)
    || isPartialSourceSuccessor(window) || isC326FabFitFunDiagnostic(window))
    || windows.find(candidate => [8, 9].includes(candidate.schemaVersion))
    || windows.find(candidate => [5, 6].includes(candidate.schemaVersion));
  const reservation = capacityOwner ? windowReservation(snapshot, rows, capacityOwner) : binding.reservation;
  const finite = windows.find(candidate => [2, 6, 9, 15].includes(candidate.schemaVersion));
  // Each START was checked against its own recorded ceiling above. Later retained
  // windows must not make inspection of an earlier window erase or reject usage.
  if (reservation.totalStarts > reservation.globalCeiling
    || reservation.nonProgrammeStarts > reservation.generalCeiling) invalid("historical aggregate/operating/GENERAL/reservation ceiling");
  if (finite) {
    const diagnostic = windows.find(candidate => candidate.schemaVersion === 4);
    if (diagnostic) {
      validateProspectiveWindowLedger(diagnostic, snapshot, ledgerPath);
      if (states.get(diagnostic.windowId).starts !== 1) invalid("finite programme must retain the single diagnostic START");
    }
    const programmeStates = [...states.values()].filter(state => [2, 6, 9, 15].includes(state.window.schemaVersion));
    const starts = programmeStates.reduce((sum, state) => sum + state.starts, 0);
    const general = programmeStates.reduce((sum, state) => sum + state.starts - state.phaseStarts.scoped, 0);
    if (starts > A6_FINITE_PILOT_DESIGN.maximumNewStarts || general > A6_FINITE_PILOT_DESIGN.generalMaximum
      || reservation.programmeStarts > A6_FINITE_PILOT_DESIGN.scopedMaximum
      || groups.some(count => count > A6_FINITE_PILOT_DESIGN.scopedGroupMaximum)) invalid("finite programme/GENERAL/SCOPED/group ceiling");
    const prefix = rows.slice(0, finite.programme.baselineLines);
    if (prefix.length !== finite.programme.baselineLines
      || rows.slice(finite.programme.baselineLines).some(row => row.acquisition?.windowId !== undefined
        && [1, 3, 4, 5, 7, 8].includes(states.get(row.acquisition.windowId)?.window.schemaVersion) && instant(row.at) < instant(finite.effectiveFrom)))
      invalid("programme prefix does not include all earlier legacy usage");
  }
  for (const state of states.values()) if (state.window.schemaVersion === 1
    && (state.starts > 249 || state.starts - state.phaseStarts.scoped > 245)) invalid("legacy aggregate ceiling");
  if (finite?.schemaVersion === 15 && later.slice(finite.baselineStarts - A6_PROSPECTIVE_WINDOW_DESIGN.baselineStarts)
    .some(row => states.get(row.acquisition.windowId)?.window.schemaVersion !== 15))
    invalid("C265 source prefix may only gain finite programme STARTs");
  const selected = states.get(window.windowId);
  return Object.freeze({ type: "prospective-start-history-metadata", status: "HISTORICAL_WINDOW_START_BINDINGS_ONLY",
    windowId: window.windowId, recordSha256: binding.recordSha256, policySha256: prospectiveWindowPolicySha256(window),
    starts: selected.starts, phaseStarts: Object.freeze(selected.phaseStarts), scopedGroups: Object.freeze(selected.scopedGroups),
    attempts: selected.attempts.size, cumulativeScopedStarts: reservation.programmeStarts, cumulativeScopedGroups: Object.freeze(groups),
    windows: Object.freeze([...states.values()].map(state => Object.freeze({ windowId: state.window.windowId,
      recordSha256: state.recordSha256, starts: state.starts, phaseStarts: Object.freeze(state.phaseStarts),
      scopedGroups: Object.freeze(state.scopedGroups) }))),
    executionAuthority: false, approvalAuthenticated: false, redirectProvenanceVerified: false,
    signedProgrammeAuthorityVerified: false });
}
/** Only reviewed production records can enter recorded inspection. Empty means held, without I/O. */
export function inspectRecordedProspectiveStartHistory(bytes, { ledgerPath } = {}) {
  if (!RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length)
    return Object.freeze({ status: "HELD_NOT_RECORDED", executionAuthority: false });
  return inspectProspectiveWindowStartHistory(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS[0], bytes, ledgerPath, RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS);
}

function checkPrivateRegular(fd) {
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
    || stat.size > 2 * 1024 * 1024) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness must be private regular owner file");
  return stat;
}
function readWitnesses(file) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) {
    if (error.code === "ENOENT") return new Map();
    fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness cannot be opened");
  }
  let text;
  try {
    const before = checkPrivateRegular(fd);
    text = fs.readFileSync(fd, "utf8");
    const after = checkPrivateRegular(fd);
    if (fs.realpathSync(file) !== file || [after, fs.lstatSync(file)].some(current =>
      ["dev", "ino", "size", "mtimeMs", "ctimeMs", "nlink", "mode", "uid"].some(key => before[key] !== current[key])))
      fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness changed during read");
  } finally { fs.closeSync(fd); }
  if (text && !text.endsWith("\n")) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "torn witness");
  const result = new Map();
  for (const line of text.split("\n").filter(Boolean)) {
    let row;
    try { row = JSON.parse(line); } catch { fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "invalid witness JSON"); }
    if (!row || Object.getPrototypeOf(row) !== Object.prototype || Object.keys(row).sort().join("\n") !== witnessKeys.join("\n")
      || row.schemaVersion !== 1 || row.type !== "a6-prospective-window-lapse" || !windowId(row.windowId)
      || !hash(row.recordSha256) || !hash(row.baselineSha256) || instant(row.expiresAt) === null
      || instant(row.observedAt) === null || instant(row.observedAt) < instant(row.expiresAt))
      fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "malformed witness");
    const prior = result.get(row.windowId);
    if (prior && (prior.recordSha256 !== row.recordSha256 || prior.expiresAt !== row.expiresAt
      || prior.baselineSha256 !== row.baselineSha256)) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "conflicting witness");
    result.set(row.windowId, row);
  }
  return result;
}
function witnessLapse(file, binding, observedAt) {
  const window = binding.window;
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, type: "a6-prospective-window-lapse",
    windowId: window.windowId, expiresAt: window.expiresAt, observedAt: new Date(observedAt).toISOString(),
    baselineSha256: window.baselineSha256, recordSha256: binding.recordSha256 }) + "\n");
  let fd, created = false;
  try {
    try { fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      try {
        fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW
          | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
        created = true;
      } catch (race) {
        if (race.code !== "EEXIST") throw race;
        fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
      }
    }
    checkPrivateRegular(fd);
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written < 1) throw new Error("no append progress");
      offset += written;
    }
    fs.fsyncSync(fd);
    if (created) {
      const directory = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    }
  } catch (error) {
    fail("ACQUISITION_WINDOW_WITNESS_UNWRITABLE", "expiry could not be durably witnessed: " + String(error.code || error.message));
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/**
 * Qualification can bind disposable records to this same resolver. No admission accepts the resulting
 * function or its caller-supplied records. Production below closes over the reviewed empty registry.
 * Call inside the existing ledger lock when later used for admission; this never appends a START.
 */
function windowState(windows, bytes, ledgerPath, now, file) {
  if (windows.length === 0) return Object.freeze({ status: "HELD_NOT_RECORDED", window: null, executionAuthority: false });
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) invalid("unreadable clock");
  const witnesses = readWitnesses(file), bindings = windows.map(window => validateProspectiveWindowLedger(window, bytes, ledgerPath));
  for (const witness of witnesses.values()) {
    const binding = bindings.find(item => item.window.windowId === witness.windowId);
    if (!binding || witness.recordSha256 !== binding.recordSha256 || witness.expiresAt !== binding.window.expiresAt
      || witness.baselineSha256 !== binding.window.baselineSha256)
      fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness does not match retained recorded window");
  }
  const expiryClock = Math.max(now.getTime(), bindings[0].latestAt, ...[...witnesses.values()].map(w => instant(w.observedAt)));
  const successor = bindings.find(item => item.window.schemaVersion === 3 && expiryClock >= instant(item.window.effectiveFrom));
  const diagnostic = bindings.find(item => item.window.schemaVersion === 4 && expiryClock >= instant(item.window.effectiveFrom));
  const finite = bindings.find(item => [2, 6, 9, 15].includes(item.window.schemaVersion) && expiryClock >= instant(item.window.effectiveFrom));
  const refresh = bindings.find(item => item.window.schemaVersion === 8 && expiryClock >= instant(item.window.effectiveFrom));
  const capacitySource = bindings.find(item => item.window.schemaVersion === 5 && expiryClock >= instant(item.window.effectiveFrom));
  const allTrails = bindings.find(item => item.window.schemaVersion === 7 && expiryClock >= instant(item.window.effectiveFrom));
  const barkBox = bindings.find(item => item.window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA
    && expiryClock >= instant(item.window.effectiveFrom));
  const completion = bindings.findLast(item => (isCompletionSourceWindow(item.window) || isC265ScopedRenewal(item.window) || isPartialSourceSuccessor(item.window))
    && expiryClock >= instant(item.window.effectiveFrom));
  const microsoft = bindings.find(item => isMicrosoftDiagnostic(item.window) && expiryClock >= instant(item.window.effectiveFrom));
  const fifth = bindings.find(item => isC324FifthRedirectDiagnostic(item.window) && expiryClock >= instant(item.window.effectiveFrom));
  const fabfitfun = bindings.find(item => isC326FabFitFunDiagnostic(item.window) && expiryClock >= instant(item.window.effectiveFrom));
  const c265Finite = finite?.window.schemaVersion === 15;
  const eligible = c265Finite ? bindings.filter(item => item.window.schemaVersion === 15)
    : (isC328SourceSuccessor(completion?.window) || isC327SourceSuccessor(completion?.window)) ? [completion] : fabfitfun ? [fabfitfun]
    : isC325SourceSuccessor(completion?.window) ? [completion]
      : fifth ? [fifth] : isC323SourceSuccessor(completion?.window) ? [completion] : microsoft ? [microsoft] : completion ? [completion] : barkBox ? [barkBox] : finite ? bindings.filter(item => [2, 6, 9, 15].includes(item.window.schemaVersion)) : refresh ? [refresh] : allTrails ? [allTrails] : capacitySource ? [capacitySource] : diagnostic ? [diagnostic] : successor ? bindings.filter(item => item.window.schemaVersion !== 1) : bindings;
  const binding = eligible.find(item => expiryClock < instant(item.window.expiresAt)) || eligible.at(-1), window = binding.window;
  const witnessed = witnesses.get(window.windowId), expired = !!witnessed || expiryClock >= instant(window.expiresAt);
  const clockRollback = now.getTime() < expiryClock;
  return { binding, witnessed, bindings, witnesses, expiryClock,
    status: clockRollback && windows.length > 1 ? "CLOCK_ROLLBACK" : expired ? "EXPIRED"
      : now.getTime() < instant(window.effectiveFrom) ? "FUTURE" : "RECORDED_WINDOW_BOUND_METADATA",
    window, windows, reservation: binding.reservation, recordSha256: binding.recordSha256,
    lapseWitnessed: !!witnessed, executionAuthority: false };
}
function bindWindowResolver(records, lapseWitnessFileFor) {
  const windows = validateProspectiveWindowRecords(records);
  const metadata = state => {
    const { binding: _binding, witnessed: _witnessed, bindings: _bindings, witnesses: _witnesses, expiryClock: _expiryClock, ...result } = state;
    return result;
  };
  const resolve = (bytes, { ledgerPath, now = new Date() } = {}) => {
    if (!windows.length) return windowState(windows);
    const file = lapseWitnessFileFor(ledgerPath), state = windowState(windows, bytes, ledgerPath, now, file);
    for (const binding of state.bindings) if (state.expiryClock >= instant(binding.window.expiresAt)
      && !state.witnesses.has(binding.window.windowId)) witnessLapse(file, binding, state.expiryClock);
    return Object.freeze({ ...metadata(state), lapseWitnessed: state.status === "EXPIRED" || !!state.witnessed });
  };
  Object.defineProperty(resolve, "inspect", { value: (bytes, { ledgerPath, now = new Date() } = {}) => {
    if (!windows.length) return windowState(windows);
    const state = windowState(windows, bytes, ledgerPath, now, lapseWitnessFileFor(ledgerPath));
    const history = inspectProspectiveWindowStartHistory(state.window, bytes, ledgerPath, windows);
    return Object.freeze({ ...metadata(state), history, readOnly: true, approvalAuthenticated: false,
      lapseRecordingRequired: state.bindings.some(binding => state.expiryClock >= instant(binding.window.expiresAt)
        && !state.witnesses.has(binding.window.windowId)) });
  } });
  return Object.freeze(resolve);
}
function qualificationDirectory(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory))
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "explicit disposable witness directory required");
  const temporary = fs.realpathSync(os.tmpdir()), resolved = path.resolve(directory);
  if (!resolved.startsWith(temporary + path.sep) || !path.basename(resolved).startsWith("prospective-window-TEST-"))
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "witness must be confined to disposable TEMP");
  let fd;
  try {
    if (fs.realpathSync(resolved) !== resolved) throw new Error("linked directory");
    fd = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700)
      throw new Error("nonprivate directory");
    return { directory: resolved, dev: stat.dev, ino: stat.ino };
  } catch {
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "canonical private owned TEMP directory required");
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
/** Disposable-only factory. A caller cannot select the operational witness or provide a path callback. */
export function prospectiveWindowResolverUnder(records, options) {
  if (!options || Object.getPrototypeOf(options) !== Object.prototype
    || Reflect.ownKeys(options).length !== 1 || !Object.hasOwn(options, "witnessDirectory")
    || !Object.hasOwn(Object.getOwnPropertyDescriptor(options, "witnessDirectory"), "value"))
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "only a disposable witness directory is accepted");
  const identity = qualificationDirectory(options.witnessDirectory);
  const resolve = bindWindowResolver(records, () => path.join(identity.directory, "TEST-window-lapses.jsonl"));
  const verify = () => {
    const current = qualificationDirectory(identity.directory);
    if (current.dev !== identity.dev || current.ino !== identity.ino)
      fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "disposable witness directory replaced");
  };
  const confined = (bytes, input) => { verify(); return resolve(bytes, input); };
  Object.defineProperty(confined, "inspect", { value: (bytes, input) => { verify(); return resolve.inspect(bytes, input); } });
  return Object.freeze(confined);
}
const productionWitness = (ledgerPath) => ledgerPath + PROSPECTIVE_WINDOW_LAPSE_SUFFIX;
const resolveOriginalRecordedWindow = bindWindowResolver(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, productionWitness);

/** The private adopted programme is distinct from the original inactive registries. */
export function readRecordedNativeProgramme() {
  return validateProspectiveWindowRecords(readC341AdoptedProgramme()?.records ?? RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS);
}

export function resolveRecordedProspectiveWindow(bytes, input) {
  const adopted = readC341AdoptedProgramme();
  if (!adopted) return resolveOriginalRecordedWindow(bytes, input);
  return bindWindowResolver(adopted.records, productionWitness)(bytes, { ledgerPath: input?.ledgerPath, now: new Date() });
}

/** Actual-clock, fixed recorded-window inspection only; caller records/clocks cannot authorize production. */
export function inspectRecordedProspectiveWindow(bytes, { ledgerPath } = {}) {
  const adopted = readC341AdoptedProgramme();
  const resolve = adopted ? bindWindowResolver(adopted.records, productionWitness) : resolveOriginalRecordedWindow;
  return resolve.inspect(bytes, { ledgerPath, now: new Date() });
}
