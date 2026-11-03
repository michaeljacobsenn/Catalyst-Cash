// The prospective source window is distinct from every historical successor grant.
// Only a reviewed recorded entry can be selected by production. The approved inactive design records none.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { validateAllTrailsDiagnosticWindow, allTrailsDiagnosticCapacity } from "./acquisition-alltrails-diagnostic-policy.mjs";
import { A6_FINITE_PILOT_DESIGN, A6_PROSPECTIVE_WINDOW_DESIGN, A6_INTEGRATION_SETTLED_TARGETS, A6_MAX_DIAGNOSTIC_POLICY, validateA6AcquisitionWindow } from "../shared/a6FreshnessCapacity.js";
import { validateApprovedLedgerBaseline } from "./acquisition-approved-extension.mjs";
import { freshnessReservationState, prospectiveReservationState } from "./acquisition-freshness-reservation.mjs";
import { validateAcquisitionRecord } from "./acquisition-grant-ledger.mjs";
import { a6PilotScope, a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { PROSPECTIVE_TRANSPORT_POLICY,
  validateProspectiveWindowTransportBinding, prospectiveWindowPolicySha256, validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";

export const RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS = Object.freeze([
  {
    "schemaVersion": 1,
    "type": "a6-prospective-acquisition-window-record",
    "windowId": "approved-prospective-freshness-window-C232-20261103T142511696Z",
    "approvalDecision": "AUTHORIZE_EXACT_884_TO_1133_WINDOW_AND_SOURCE_SCOPE",
    "approvalReference": "Direct user in Codex thread01a11946-1edd-7e03-8e23-7d8f29d8f7f0 message msg_01a1a1cc-bc10-7441-9210-90669ad5f4fb at 2026-11-03T14:25:11.696Z: Proceed as you advise. Exact C232 proposal SHA256 8b4aecdcf8e63fed6c74689614a5e5adfe5874eef8aea5924c44b178ee06f882. Integration-only237STARTs; other12held; whole-window403/429 stop.",
    "approvalReceiptSha256": "c0f5e722d176cdf7068cf8bf4e820de4a039d8cdc831b18307fe43f505e4925d",
    "approvedAt": "2026-11-03T14:25:11.696Z",
    "effectiveFrom": "2026-11-03T14:25:11.696Z",
    "expiresAt": "2026-11-04T14:25:11.696Z",
    "ledgerPath": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
    "baselineLines": 884,
    "baselineStarts": 884,
    "baselineSha256": "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd",
    "baselineProgrammeStarts": 0,
    "sourceIntakeSha256": "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
    "cancellationUrlSetSha256": "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
    "transportPolicySha256": "03852f94113ac06ea24baebadd7bd3f5f74cad28b2c8664f8b7fdbfb1806a7e2",
    "operatingCeilingBefore": 913,
    "operatingCeiling": 1133,
    "globalCeiling": 1250,
    "reservationStarts": 103,
    "programmeStarts": 72,
    "reserveStarts": 31,
    "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
    "phaseMaxima": {
      "integration": 237,
      "registrationOnePay": 2,
      "registrationPayPal": 2,
      "anchor": 4,
      "scoped": 4,
      "scopedGroups": [
        2,
        2
      ]
    }
  },
  {
    "schemaVersion": 3,
    "type": "a6-prospective-acquisition-window-record",
    "windowId": "approved-prospective-freshness-window-C233-20261103T152211569Z",
    "approvalDecision": "AUTHORIZE_EXACT_902_INTEGRATION_SUCCESSOR_219",
    "approvalReference": "Directuser Codexthread01a11946-1edd-7e03-8e23-7d8f29d8f7f0 messagemsg_01a1a200-eaf1-7bf3-8ca2-4202e90f9b7c at2026-11-03T15:22:11.569Z: Approve this exact new source grant. ExactrequestSHAdba0f7a51c1c3d2c99959a89eecced53e510522ab905b71c065884a2aad0c400;129remainingURLs219STARTs,902\u21921121,operating1133,overall1250,res103,otherphases0;integration403TARGET/429WINDOW.",
    "approvalReceiptSha256": "e4ac60536ba11f51db7ee1ed331e6cb256c19765b780934be7fe006e4eb2577c",
    "approvedAt": "2026-11-03T15:22:11.569Z",
    "effectiveFrom": "2026-11-03T15:22:11.569Z",
    "expiresAt": "2026-11-04T15:22:11.569Z",
    "ledgerPath": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
    "baselineLines": 902,
    "baselineStarts": 902,
    "baselineSha256": "d0b12ac4fd96cc177d25b4672c4ed9a5231aee83dee91d879d48031732087b24",
    "baselineProgrammeStarts": 0,
    "sourceIntakeSha256": "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
    "cancellationUrlSetSha256": "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
    "transportPolicySha256": "03852f94113ac06ea24baebadd7bd3f5f74cad28b2c8664f8b7fdbfb1806a7e2",
    "operatingCeilingBefore": 913,
    "operatingCeiling": 1133,
    "globalCeiling": 1250,
    "reservationStarts": 103,
    "programmeStarts": 72,
    "reserveStarts": 31,
    "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
    "phaseMaxima": {
      "integration": 219,
      "registrationOnePay": 0,
      "registrationPayPal": 0,
      "anchor": 0,
      "scoped": 0,
      "scopedGroups": [
        0,
        0
      ]
    },
    "stopRuleSha256": "be781c05ce12e4b56642ae0ada53851bab0396e8b35067dddbd55b2e5719af66",
    "integrationPredecessor": {
      "windowId": "approved-prospective-freshness-window-C232-20261103T142511696Z",
      "recordSha256": "de6f618249550f4b046842beee527aa3c2d8aeb4d93ca42ccd5ce566ebbb3b06",
      "journalPrefixBytes": 35468,
      "journalPrefixSha256": "0232ce71e547cef5102f5a969049e5179cde279eb67fa1f363a833792f764cad",
      "remainingTargetSetSha256": "ce4e9b0074753a62a92d529a3077676a1028cf024cb5178a7aa868d550dedb3b"
    }
  },
  {
    "schemaVersion": 4,
    "type": "a6-prospective-acquisition-window-record",
    "windowId": "approved-prospective-freshness-window-C236-A1-20261103T210214716Z",
    "approvalDecision": "AUTHORIZE_ONE_ADDITIONAL_MAX_HEAD_DIAGNOSTIC_AFTER_912",
    "approvalReference": "Direct user message msg_01a1a338-3ebc-7301-9969-feebed22dc38 in Codex thread 01a11946-1edd-7e03-8e23-7d8f29d8f7f0 at 2026-11-03T21:02:14.716Z: explicit A1 one HEAD max1 START within1hour; no follow/retry/fallback/auth; private retention as specified. Exact request SHA256 e6a3626d19077d0ce2e0c4d5ddf8298b535506f38b253360c95d8df3613f8c35; no other authority.",
    "approvalReceiptSha256": "7d353e2afd38ed51280d70f10b1e483a4ac6898cd714bd484f352b77c35e23d0",
    "approvedAt": "2026-11-03T21:02:14.716Z",
    "effectiveFrom": "2026-11-03T21:02:14.716Z",
    "expiresAt": "2026-11-03T22:02:14.716Z",
    "ledgerPath": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
    "baselineLines": 912,
    "baselineStarts": 912,
    "baselineSha256": "a059e6e336c81db4e13c3579a9b406cfa74ff03f2267ffbe308feb7c8fd57c2d",
    "baselineProgrammeStarts": 0,
    "sourceIntakeSha256": "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
    "cancellationUrlSetSha256": "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
    "transportPolicySha256": "03852f94113ac06ea24baebadd7bd3f5f74cad28b2c8664f8b7fdbfb1806a7e2",
    "operatingCeilingBefore": 913,
    "operatingCeiling": 1133,
    "globalCeiling": 1250,
    "reservationStarts": 103,
    "programmeStarts": 72,
    "reserveStarts": 31,
    "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
    "phaseMaxima": {
      "integration": 1,
      "registrationOnePay": 0,
      "registrationPayPal": 0,
      "anchor": 0,
      "scoped": 0,
      "scopedGroups": [
        0,
        0
      ]
    },
    "diagnosticPolicySha256": "c5163f5a5cfdf27dcb29cb289cc3e9952c683f383252cd9707c77f15c03351c3",
    "diagnosticPredecessor": {
      "windowId": "approved-prospective-freshness-window-C233-20261103T152211569Z",
      "recordSha256": "d575f1b70b85e03058422a6992cdc8c6d83b04e61b9c4765e6a4f43e5cb13157",
      "journalPrefixBytes": 51910,
      "journalPrefixSha256": "8b3b7e4d5a7f93cfaf30634bb499cb5a12a27f7c1ac9c5616c0c005099fb2eab"
    }
  },
  {
    "schemaVersion": 5,
    "type": "a6-prospective-acquisition-window-record",
    "windowId": "approved-prospective-freshness-window-C237-20261103T215058181Z",
    "approvalDecision": "AUTHORIZE_EXACT_913_SOURCE_226_CAPACITY_1278",
    "approvalReference": "Direct user in Codex thread01a11946-1edd-7e03-8e23-7d8f29d8f7f0 message msg_01a1a364-da84-70c2-bded-d20e551f29d4 at2026-11-03T21:50:58.181Z: Approve this exact new source/count grant. Request SHA256 a7ae4f65c349b80d5fc637116d0e85d2463ce4c3a0c7f17b97042075132b5f5d;123targets/max226STARTs/1195operating/1278overall/res103;no otherphases.",
    "approvalReceiptSha256": "da30c1852810abd7772197647c7c2811e749218b1f7452b656bf298cf8c8c09c",
    "approvedAt": "2026-11-03T21:50:58.181Z",
    "effectiveFrom": "2026-11-03T21:50:58.181Z",
    "expiresAt": "2026-11-04T21:50:58.181Z",
    "ledgerPath": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
    "baselineLines": 913,
    "baselineStarts": 913,
    "baselineSha256": "371be70f5c4e029c05563675adcfb0f75eaf421cc04fdb16f9372e84cbff3a83",
    "baselineProgrammeStarts": 0,
    "sourceIntakeSha256": "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
    "cancellationUrlSetSha256": "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
    "transportPolicySha256": "7b1d1ecd9912c5bdffb3039e9d3e04021bccc5cd4b0c959d559b238f57278c0f",
    "operatingCeilingBefore": 913,
    "operatingCeiling": 1195,
    "globalCeiling": 1278,
    "reservationStarts": 103,
    "programmeStarts": 72,
    "reserveStarts": 31,
    "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
    "phaseMaxima": {
      "integration": 226,
      "registrationOnePay": 0,
      "registrationPayPal": 0,
      "anchor": 0,
      "scoped": 0,
      "scopedGroups": [
        0,
        0
      ]
    },
    "sourcePredecessor": {
      "windowId": "approved-prospective-freshness-window-C236-A1-20261103T210214716Z",
      "recordSha256": "9ad484043d4060ca0a23b763c8899878e6bbdc8c0126b7612912f326c9c229ad",
      "journalPrefixBytes": 53878,
      "journalPrefixSha256": "42c40e2e860a5bc0ca500c3f2604fb400db0f62039dd6f20b809fb451b8782d2"
    },
    "capacityPolicySha256": "f1e338908b25e96d47612f78a38344f11361d1bc28b1b3356556da4892d01573",
    "stopRuleSha256": "be781c05ce12e4b56642ae0ada53851bab0396e8b35067dddbd55b2e5719af66"
  },
  {
    "schemaVersion": 7,
    "type": "a6-prospective-acquisition-window-record",
    "windowId": "approved-prospective-freshness-window-C238-20261103T231954756Z",
    "approvalDecision": "AUTHORIZE_ONE_NEW_ALLTRAILS_GET_AFTER_1123",
    "approvalReference": "DirectuserinCodexthread01a11946-1edd-7e03-8e23-7d8f29d8f7f0 message msg_01a1a3b6-4884-7840-84f5-0cd98f932275 at 2026-11-03T23:19:54.756Z:Approve this exact one-hour, one-GET grant. ExactrequestSHA256 ef6332850f918728973f0b3d158e3db18f622974df160cb82e23b173ac4b7097;onefixedGET/noHEAD/nofollow/noretry/fallback/auth;1123to1124;otherphaseszero.",
    "approvalReceiptSha256": "ab25392e97109ba636159577ba5746dd3087514460cc21f807ca66f8c9eebaae",
    "approvedAt": "2026-11-03T23:19:54.756Z",
    "effectiveFrom": "2026-11-03T23:19:54.756Z",
    "expiresAt": "2026-11-04T00:19:54.756Z",
    "ledgerPath": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
    "baselineLines": 1123,
    "baselineStarts": 1123,
    "baselineSha256": "0d3feb1a76329aebddb9c8e25fc7a54f94d90964efcb8d18418ee80e4530811f",
    "baselineProgrammeStarts": 0,
    "sourceIntakeSha256": "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
    "cancellationUrlSetSha256": "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
    "transportPolicySha256": "ee102c22b41cccec730754e30dffef4469a1b0312134aff94affeafc0150d067",
    "operatingCeilingBefore": 913,
    "operatingCeiling": 1195,
    "globalCeiling": 1278,
    "reservationStarts": 103,
    "programmeStarts": 72,
    "reserveStarts": 31,
    "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
    "phaseMaxima": {
      "integration": 1,
      "registrationOnePay": 0,
      "registrationPayPal": 0,
      "anchor": 0,
      "scoped": 0,
      "scopedGroups": [
        0,
        0
      ]
    },
    "sourcePredecessor": {
      "windowId": "approved-prospective-freshness-window-C237-20261103T215058181Z",
      "recordSha256": "f3d42382e4342b9eab0bffa94452cf17635253ea5b480d63750a6815d05fb507",
      "journalPrefixBytes": 387785,
      "journalPrefixSha256": "810ad2ff3546e2d7259e94faa6120b9d5820de44b67963276d5e4720b6b10ccc"
    },
    "capacityPolicySha256": "f1e338908b25e96d47612f78a38344f11361d1bc28b1b3356556da4892d01573",
    "stopRuleSha256": "be781c05ce12e4b56642ae0ada53851bab0396e8b35067dddbd55b2e5719af66",
    "diagnosticPolicySha256": "ee102c22b41cccec730754e30dffef4469a1b0312134aff94affeafc0150d067"
  }
]);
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

/** Structural record + original historical/reservation prefixes. This authenticates no approval or transport. */
export function validateProspectiveWindowLedger(record, bytes, ledgerPath) {
  const window = record?.schemaVersion === 7 ? validateAllTrailsDiagnosticWindow(record) : validateA6AcquisitionWindow(record);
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
  if ([2, 6].includes(window.schemaVersion)) {
    const programme = window.programme;
    const programmeRows = rows.slice(0, programme.baselineLines);
    const prefixEnd = snapshot.toString("utf8").split("\n").slice(0, programme.baselineLines).join("\n") + "\n";
    if (programmeRows.length !== programme.baselineLines || digest(Buffer.from(prefixEnd)) !== programme.baselineSha256
      || programmeRows.filter(row => row.type === "START").length !== programme.baselineStarts
      || rows.slice(window.baselineLines, programme.baselineLines).some(row => instant(row.at) >= instant(window.approvedAt)))
      fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "programme baseline must match complete retained prior history");
  }
  const capacity = window.schemaVersion === 7 ? allTrailsDiagnosticCapacity(window) : null;
  const reservation = capacity ? Object.freeze({ ...freshnessReservationState(snapshot, rows),
    globalCeiling: capacity.globalCeiling, generalCeiling: capacity.globalCeiling - capacity.reservationStarts })
    : prospectiveReservationState(snapshot, rows, window);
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
  const windows = records.map(record => record?.schemaVersion === 7
    ? validateAllTrailsDiagnosticWindow(record) : validateA6AcquisitionWindow(record));
  const finite = windows.filter(window => [2, 6].includes(window.schemaVersion)), legacy = windows.filter(window => window.schemaVersion === 1);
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
    if (state.phaseStarts[meta.phase] > owner.phaseMaxima[meta.phase]) invalid("historical phase ceiling");
    if (owner.schemaVersion === 3 && state.starts > 219) invalid("successor aggregate ceiling");
    if (++observedStarts > (owner.schemaVersion === 7 ? 1124 : owner.schemaVersion === 5 ? 1139 : owner.schemaVersion === 4 ? 913 : owner.schemaVersion === 3 ? 1121 : owner.operatingCeiling)) invalid("historical START exceeds its own operating ceiling");
    lastAt = at;
  }
  const capacityOwner = windows.find(candidate => [5, 6].includes(candidate.schemaVersion));
  const reservation = capacityOwner ? prospectiveReservationState(snapshot, rows, capacityOwner) : binding.reservation;
  const finite = windows.find(candidate => [2, 6].includes(candidate.schemaVersion));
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
    const programmeStates = [...states.values()].filter(state => [2, 6].includes(state.window.schemaVersion));
    const starts = programmeStates.reduce((sum, state) => sum + state.starts, 0);
    const general = programmeStates.reduce((sum, state) => sum + state.starts - state.phaseStarts.scoped, 0);
    if (starts > A6_FINITE_PILOT_DESIGN.maximumNewStarts || general > A6_FINITE_PILOT_DESIGN.generalMaximum
      || reservation.programmeStarts > A6_FINITE_PILOT_DESIGN.scopedMaximum
      || groups.some(count => count > A6_FINITE_PILOT_DESIGN.scopedGroupMaximum)) invalid("finite programme/GENERAL/SCOPED/group ceiling");
    const prefix = rows.slice(0, finite.programme.baselineLines);
    if (prefix.length !== finite.programme.baselineLines
      || rows.slice(finite.programme.baselineLines).some(row => row.acquisition?.windowId !== undefined
        && [1, 3, 4, 5, 7].includes(states.get(row.acquisition.windowId)?.window.schemaVersion) && instant(row.at) < instant(finite.effectiveFrom)))
      invalid("programme prefix does not include all earlier legacy usage");
  }
  for (const state of states.values()) if (state.window.schemaVersion === 1
    && (state.starts > 249 || state.starts - state.phaseStarts.scoped > 245)) invalid("legacy aggregate ceiling");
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
  const finite = bindings.find(item => [2, 6].includes(item.window.schemaVersion) && expiryClock >= instant(item.window.effectiveFrom));
  const capacitySource = bindings.find(item => item.window.schemaVersion === 5 && expiryClock >= instant(item.window.effectiveFrom));
  const allTrails = bindings.find(item => item.window.schemaVersion === 7 && expiryClock >= instant(item.window.effectiveFrom));
  const eligible = finite ? bindings.filter(item => [2, 6].includes(item.window.schemaVersion)) : allTrails ? [allTrails] : capacitySource ? [capacitySource] : diagnostic ? [diagnostic] : successor ? bindings.filter(item => item.window.schemaVersion !== 1) : bindings;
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
export const resolveRecordedProspectiveWindow = bindWindowResolver(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS,
  ledgerPath => ledgerPath + PROSPECTIVE_WINDOW_LAPSE_SUFFIX);

/** Actual-clock, fixed recorded-window inspection only; caller records/clocks cannot authorize production. */
export function inspectRecordedProspectiveWindow(bytes, { ledgerPath } = {}) {
  return resolveRecordedProspectiveWindow.inspect(bytes, { ledgerPath, now: new Date() });
}
