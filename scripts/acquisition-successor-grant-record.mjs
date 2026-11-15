#!/usr/bin/env node
// The exact successor-grant record for an approved acquisition programme, computed — never
// applied.
//
// A successor grant is recorded only in reviewed code (`RECORDED_SUCCESSOR_GRANTS` in
// `acquisition-approved-extension.mjs`), and four of its fields can only be known at the moment
// of approval: when it was approved, when it takes effect, the ledger prefix it stands on, and
// the approval it cites. Writing those by hand invites exactly the errors the resolver refuses
// (a non-canonical instant, a window past 45 days, a baseline that is not the ledger's prefix).
// This computes the record from the ledger's own bytes and the approval's inputs, validates it
// through the resolver the admission paths use, and prints it with the source line a reviewed
// commit would add. It reads the ledger and writes nothing; no ceiling changes until that commit.
import crypto from "node:crypto";
import { types } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  APPROVED_EXTENSION_GRANT_ID, MAX_SUCCESSOR_WINDOW_MS, SUCCESSOR_GRANT_TYPE, RECORDED_SUCCESSOR_GRANTS,
  resolveApprovedLedgerGrant, validateApprovedLedgerBaseline, validateSuccessorGrants,
} from "./acquisition-approved-extension.mjs";

import { inspectSettledCapacitySourceHistory } from "./acquisition-prospective-integration.mjs";
import { C249_TRANSPORT_POLICY, C249_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";
import { A6_C249_CAPACITY } from "../shared/a6FreshnessCapacity.js";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN } from "../shared/a6FreshnessCapacity.js";
import { a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { freshnessReservationState } from "./acquisition-freshness-reservation.mjs";

export const PROGRAMME_TIME_ZONE = "America/New_York";
const fail = (code, detail) => {
  throw Object.assign(new TypeError("successor grant record: " + code + (detail ? ": " + detail : "")), { code });
};
const canonical = (value, label) => {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) fail("INSTANT_INVALID", `${label} must be a canonical ISO instant`);
  return parsed;
};

/** The first instant of the civil day after `civilDate` in the programme's zone. */
export function endOfCivilDate(civilDate, timeZone = PROGRAMME_TIME_ZONE) {
  // Round-tripped, because the date parser is lenient: "2026-02-30" would otherwise become March 2 (review F8).
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(civilDate || "") || !Number.isFinite(Date.parse(civilDate + "T12:00:00Z"))
    || new Date(Date.parse(civilDate + "T12:00:00Z")).toISOString().slice(0, 10) !== civilDate) fail("CIVIL_DATE_INVALID", String(civilDate));
  const next = new Date(Date.parse(civilDate + "T12:00:00Z") + 86_400_000).toISOString().slice(0, 10);
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  // Every offset the zone can take; the one that lands on the next day's midnight is the answer.
  for (let hours = -14; hours <= 14; hours += 1) {
    const offset = (hours < 0 ? "-" : "+") + String(Math.abs(hours)).padStart(2, "0") + ":00";
    const instant = Date.parse(`${next}T00:00:00${offset}`);
    const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
    if (`${parts.year}-${parts.month}-${parts.day}` === next && parts.hour === "00" && parts.minute === "00") return instant;
  }
  return fail("CIVIL_DATE_UNRESOLVED", civilDate);
}

/**
 * Build and validate the record. `ledgerBytes` are the approved ledger's bytes at approval; the
 * record pins exactly those lines as its baseline, so any later rewrite of them refuses admission.
 */
export function buildSuccessorGrantRecord({ ledgerBytes, grantId, requestStarts, approvedAt, effectiveFrom, lastCycleCivilDate,
  approvalReference, predecessorGrantId = APPROVED_EXTENSION_GRANT_ID, browserSeconds = 1800, predecessors = [] }) {
  if (!Buffer.isBuffer(ledgerBytes) || ledgerBytes.length === 0 || ledgerBytes[ledgerBytes.length - 1] !== 10) {
    fail("LEDGER_BYTES_INVALID", "the ledger must be non-empty and end with a complete line");
  }
  const approved = canonical(approvedAt, "approvedAt");
  const effective = canonical(effectiveFrom, "effectiveFrom");
  const expiresAtMs = Math.min(endOfCivilDate(lastCycleCivilDate), effective + MAX_SUCCESSOR_WINDOW_MS);
  if (approved > effective) fail("WINDOW_INVALID", "effectiveFrom precedes the approval");
  const record = {
    schemaVersion: 1, type: SUCCESSOR_GRANT_TYPE, grantId, predecessorGrantId, requestStarts, browserSeconds,
    approvedAt, effectiveFrom, expiresAt: new Date(expiresAtMs).toISOString(),
    baselineLines: ledgerBytes.toString("utf8").split("\n").filter(Boolean).length,
    baselineSha256: crypto.createHash("sha256").update(ledgerBytes).digest("hex"),
    approvalReference,
  };
  const chain = [...predecessors, record];
  validateSuccessorGrants(chain);
  // The resolver the admission paths use must put this grant in force over these bytes.
  const resolved = resolveApprovedLedgerGrant(ledgerBytes, { successors: chain, now: new Date(effective) });
  if (resolved.grantId !== grantId || resolved.ceilings.requestStarts !== requestStarts) {
    fail("GRANT_NOT_IN_FORCE", `the resolver resolves ${resolved.grantId} (${resolved.ceilings.requestStarts}) over these bytes`);
  }
  return Object.freeze({ record: Object.freeze(record),
    // The whole chain: the constant is the recorded chain, so a second link's line carries the first (review F8).
    sourceLine: `export const RECORDED_SUCCESSOR_GRANTS = Object.freeze([${chain.map((grant) => JSON.stringify(grant)).join(", ")}]);` });
}



/** Read-only intake for a new window type; a draft can never act as a successor or capacity. */
export function prepareInactiveFreshnessWindowDraft(input) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).sort().join("\n") !== "cancellationUrls\nledgerBytes") {
    fail("INACTIVE_WINDOW_INPUT_INVALID", "only the retained bytes and exact cancellation URL set are accepted");
  }
  const { ledgerBytes, cancellationUrls } = input, design = A6_PROSPECTIVE_WINDOW_DESIGN;
  if (!Buffer.isBuffer(ledgerBytes) || ledgerBytes.length === 0 || ledgerBytes.at(-1) !== 10
    || crypto.createHash("sha256").update(ledgerBytes).digest("hex") !== design.baselineSha256) {
    fail("INACTIVE_WINDOW_LEDGER_SNAPSHOT_CHANGED", "reconcile usage; never rebase the approved design silently");
  }
  validateApprovedLedgerBaseline(ledgerBytes);
  const rows = ledgerBytes.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const reservation = freshnessReservationState(ledgerBytes, rows);
  if (rows.length !== design.baselineStarts || reservation.totalStarts !== design.baselineStarts
    || reservation.programmeStarts !== 0 || reservation.nonProgrammeStarts !== design.baselineStarts) {
    fail("INACTIVE_WINDOW_ACCOUNTING_CHANGED", "the reviewed snapshot and reservation must still match");
  }
  if (!Array.isArray(cancellationUrls) || cancellationUrls.length !== 137
    || cancellationUrls.some(url => typeof url !== "string") || new Set(cancellationUrls).size !== 137) {
    fail("INACTIVE_WINDOW_TARGET_SET_CHANGED", "the exact integration targets are required");
  }
  const urls = [...cancellationUrls].sort();
  if (crypto.createHash("sha256").update(JSON.stringify(urls)).digest("hex") !== design.cancellationUrlSetSha256)
    fail("INACTIVE_WINDOW_TARGET_SET_CHANGED", "target scope cannot expand");
  const pilotUrls = Object.freeze(["https://www.onepay.com/credit-card",
    "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard"]);
  return Object.freeze({
    schemaVersion: 1, type: "a6-prospective-acquisition-window-draft", state: "INACTIVE",
    executionAuthority: false, grant: null, approvedAt: null, effectiveFrom: null, expiresAt: null,
    ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath,
    snapshot: Object.freeze({ lines: rows.length, starts: reservation.totalStarts,
      sha256: design.baselineSha256, programmeStarts: reservation.programmeStarts,
      nonProgrammeStarts: reservation.nonProgrammeStarts }),
    retainedCapacity: A6_FRESHNESS_CAPACITY, design,
    retainedGrantHistory: Object.freeze(RECORDED_SUCCESSOR_GRANTS.map(grant =>
      Object.freeze({ grantId: grant.grantId, predecessorGrantId: grant.predecessorGrantId,
        requestStarts: grant.requestStarts, approvedAt: grant.approvedAt,
        effectiveFrom: grant.effectiveFrom, expiresAt: grant.expiresAt, baselineSha256: grant.baselineSha256 }))),
    cancellationUrls: Object.freeze(urls), pilotUrls,
    attribution: Object.freeze({ integration: "GENERAL", registration: "GENERAL", anchor: "GENERAL",
      scoped: "PROGRAMME_ONLY_WITH_ORIGINAL_SIGNED_ATTRIBUTION",
      scopedCampaigns: Object.freeze(pilotUrls.map((_url, group) => a6PilotScopeCampaign(A6_FRESHNESS_CAPACITY.scope, group))) }),
    constraints: Object.freeze({ noPhaseBorrowing: true, allRedirectsCounted: true, noRetries: true,
      stopOn403Or429OrExhaustion: true, immutableHistoryAndLapseWitnesses: true,
      bootstrapFirstHopMinimum: 6, generalMinimum: 4, programmeMinimum: 2 }),
    next: "Qualify the distinct window resolver and original admission paths. Separate explicit current source approval must precede any timed record or START.",
  });
}

/** Read-only exact1124 closeout intake; carries no dates, registry adoption or source permission. */
export function prepareInactiveCancellationRefreshDraft(input) {
  if (!input || types.isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).sort().join("\n") !== "journalPath\nledgerBytes\nrecords"
    || Reflect.ownKeys(input).some(key => !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key), "value")))
    fail("INACTIVE_REFRESH_INPUT_INVALID");
  const { ledgerBytes, records, journalPath } = input;
  if (!Buffer.isBuffer(ledgerBytes) || !Array.isArray(records) || records.length !== 5
    || !path.isAbsolute(journalPath || "")) fail("INACTIVE_REFRESH_INPUT_INVALID");
  const journal = fs.readFileSync(journalPath);
  const settled = inspectSettledCapacitySourceHistory(records, ledgerBytes, journalPath);
  const rows = ledgerBytes.toString("utf8").trimEnd().split("\n");
  if (settled.starts !== 1124 || rows.length !== 1124 || settled.programmeStarts !== 0
    || settled.requests !== 240 || settled.sourceSettledTargets !== 123
    || !journal.length || journal.at(-1) !== 10 || !fs.readFileSync(journalPath).equals(journal))
    fail("INACTIVE_REFRESH_CLOSEOUT_CHANGED");
  const events = journal.toString("utf8").trimEnd().split("\n").map(JSON.parse), tail = events.at(-1);
  if (tail.type !== "DIAGNOSTIC_RESPONSE" || tail.windowId !== records[4].windowId || tail.status !== 403
    || tail.nextUrl !== null || events.at(-2)?.type !== "STOP") fail("INACTIVE_REFRESH_CLOSEOUT_CHANGED");
  return Object.freeze({ type: "a6-inactive-cancellation-refresh-draft", state: "INACTIVE",
    approvedAt: null, effectiveFrom: null, expiresAt: null, grant: null, executionAuthority: false,
    baselineStarts: 1124, baselineLines: 1124, baselineSha256: crypto.createHash("sha256").update(ledgerBytes).digest("hex"),
    journalPrefixBytes: journal.length, journalPrefixSha256: crypto.createHash("sha256").update(journal).digest("hex"),
    retainedWindows: records.length, retainedRequests: settled.requests, sourceMaximumStarts: 237,
    maximumPostRefresh: 1361, proposedCapacity: A6_C249_CAPACITY, pilotStartsPreserved: 56,
    transportPolicySha256: C249_TRANSPORT_POLICY_SHA256,
    targets: C249_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration"),
    activeOperatingCeiling: 1195, activeOverallCeiling: 1278, sourceAuthority: 0 });
}

async function main(argv) {
  const flags = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith("--") || argv[index + 1] === undefined || flags.has(argv[index])) {
      fail("USAGE", "--ledger <path> --grant-id <id> --request-starts <n> --approved-at <iso> --effective-from <iso> "
        + "--last-cycle-civil-date YYYY-MM-DD --approval-reference <text>");
    }
    flags.set(argv[index], argv[index + 1]);
  }
  const ledger = flags.get("--ledger");
  if (!ledger || !path.isAbsolute(ledger)) fail("USAGE", "--ledger must be an absolute path");
  return buildSuccessorGrantRecord({ ledgerBytes: fs.readFileSync(ledger), grantId: flags.get("--grant-id"),
    requestStarts: Number(flags.get("--request-starts")), approvedAt: flags.get("--approved-at"),
    effectiveFrom: flags.get("--effective-from"), lastCycleCivilDate: flags.get("--last-cycle-civil-date"),
    approvalReference: flags.get("--approval-reference") });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((output) => { process.stdout.write(JSON.stringify(output, null, 2) + "\n"); }, (error) => {
    process.stderr.write(JSON.stringify({ refused: error?.code ?? "UNEXPECTED_FAILURE", detail: String(error?.message || error) }) + "\n");
    process.exitCode = 78;
  });
}

// New window records are adopted only by a separately approved reviewed change, never CLI/env data.
// The inactive design choice records none and changes neither the original chain nor actual ceilings.
export { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
export function inspectRecordedProspectiveWindows() {
  return Object.freeze({ type: "recorded-prospective-window-inspection",
    recordedWindows: RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length, status: "HELD_NOT_RECORDED",
    executionAuthority: false, actualOperatingCeiling: A6_PROSPECTIVE_WINDOW_DESIGN.operatingCeilingBefore });
}
