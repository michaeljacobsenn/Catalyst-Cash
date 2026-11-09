// Read-only preclaim diagnostics. This module grants no execution or K1 presence authority.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readAnchorRenewalConfiguration, civilDateOf } from "./freshness-pilot-anchor-renewal.mjs";
import { readPilotDayState } from "./freshness-pilot-day-state.mjs";
import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { resolveApprovedLedgerGrant } from "./acquisition-approved-extension.mjs";
import { inspectRecordedProspectiveWindow } from "./acquisition-prospective-window.mjs";
import { FRESHNESS_SUCCESSOR_GRANT, freshnessReservationState } from "./acquisition-freshness-reservation.mjs";
import { A6_FRESHNESS_CAPACITY } from "../shared/a6FreshnessCapacity.js";

// Pure civil-time classification; production diagnostics never accept an injected clock.
export function pilotInvocationCivilEligibility(now) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("PRECLAIM_CLOCK_INVALID");
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York",
    hour: "2-digit", hourCycle: "h23" }).format(now));
  return Object.freeze({ civilDate: civilDateOf(now), eligibleToday: hour >= 9,
    action: hour >= 9 ? "TODAY_ONLY" : "STAND_DOWN_BEFORE_0900" });
}
function protectedLedger(file) {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.resolve(file) !== file
    || fs.realpathSync(file) !== file) throw new Error("PRECLAIM_LEDGER_UNSAFE");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid()
      || (stat.mode & 0o077) !== 0 || stat.size < 1 || stat.size > 16 * 1024 * 1024)
      throw new Error("PRECLAIM_LEDGER_UNSAFE");
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    if (bytes.length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs
      || after.nlink !== 1 || (after.mode & 0o077) !== 0) throw new Error("PRECLAIM_LEDGER_CHANGED");
    return bytes;
  } finally { fs.closeSync(fd); }
}
function grantDiagnostic(config, now) {
  try {
    const bytes = protectedLedger(config.ledgerPath);
    const ledger = readAcquisitionLedger(config.ledgerPath);
    if (ledger.malformed !== 0 || !protectedLedger(config.ledgerPath).equals(bytes))
      throw new Error("PRECLAIM_LEDGER_CHANGED_OR_MALFORMED");
    // Read only the fixed recorded registry and its original prefix/history/lapse checks.
    // A caller cannot supply a record, clock, witness destination or resolver to this path.
    const prospective = inspectRecordedProspectiveWindow(bytes, { ledgerPath: config.ledgerPath });
    if (!protectedLedger(config.ledgerPath).equals(bytes)) throw new Error("PRECLAIM_LEDGER_CHANGED");
    if (prospective.status !== "HELD_NOT_RECORDED") {
      if (config.ledgerPath !== A6_FRESHNESS_CAPACITY.ledgerPath)
        return { status: "UNQUALIFIED_LEDGER", starts: ledger.starts, executionAuthority: false, lapseWitnessWritten: false };
      const window = prospective.window, reservation = prospective.reservation, history = prospective.history;
      const current = prospective.status === "RECORDED_WINDOW_BOUND_METADATA"
        && !prospective.lapseWitnessed && !prospective.lapseRecordingRequired;
      // Match the original private production collector's conservative FULL allowance.
      // This diagnostic never creates a claim or replaces its later fresh authority checks.
      const allowance = current && window && reservation && history
        && Number.isSafeInteger(config.maximumStarts) && config.maximumStarts > 0
        && reservation.totalStarts + config.maximumStarts <= Math.min(window.operatingCeiling, window.globalCeiling)
        && reservation.nonProgrammeStarts + config.maximumStarts <= reservation.generalCeiling
        && history.phaseStarts.anchor + config.maximumStarts <= window.phaseMaxima.anchor;
      const status = allowance ? "CURRENT_DIAGNOSTIC_ONLY" : current ? "EXHAUSTED"
        : ["EXPIRED", "FUTURE"].includes(prospective.status) ? prospective.status : "UNREADABLE_OR_UNQUALIFIED";
      return { status,
        family: "RECORDED_PROSPECTIVE_METADATA_ONLY", grantId: window?.windowId ?? null,
        recordSha256: prospective.recordSha256 ?? null, starts: ledger.starts, reservation,
        approvalAuthenticated: false, executionAuthority: false, lapseWitnessWritten: false };
    }
    // No prospective record exists: retain the historical legacy diagnostic exactly.
    // The admission resolver normally records lapse witnesses. Diagnostics explicitly omit that
    // mutable sink; this result cannot grant allowance or substitute for authoritative admission.
    const grant = resolveApprovedLedgerGrant(bytes, { now, successors: [FRESHNESS_SUCCESSOR_GRANT],
      lapseWitnessFile: null });
    if (grant.grantId !== FRESHNESS_SUCCESSOR_GRANT.grantId)
      return { status: "EXPIRED", grantId: grant.grantId, starts: ledger.starts, lapsed: grant.lapsed,
        executionAuthority: false, lapseWitnessWritten: false };
    if (config.ledgerPath !== A6_FRESHNESS_CAPACITY.ledgerPath)
      return { status: "UNQUALIFIED_LEDGER", starts: ledger.starts, executionAuthority: false };
    const reservation = freshnessReservationState(bytes, ledger.records);
    return { status: grant.grantId === FRESHNESS_SUCCESSOR_GRANT.grantId ? "CURRENT_DIAGNOSTIC_ONLY" : "EXPIRED",
      grantId: grant.grantId, starts: ledger.starts, lapsed: grant.lapsed,
      reservation, executionAuthority: false, lapseWitnessWritten: false };
  } catch {
    return { status: "UNREADABLE_OR_UNQUALIFIED", executionAuthority: false, lapseWitnessWritten: false };
  }
}

/** Actual clock only, no executor, credential resolution, floor creation or ledger append. */
export function inspectPilotPreclaimReadiness(config) {
  const now = new Date();
  const eligibility = pilotInvocationCivilEligibility(now);
  const dayState = readPilotDayState(config, now);
  const grant = grantDiagnostic(config, now);
  const stoppedAt = !dayState.newDayAllowed ? "PILOT_DAY_" + dayState.state
    : !eligibility.eligibleToday ? "PILOT_BEFORE_0900"
      : grant.status !== "CURRENT_DIAGNOSTIC_ONLY" ? "PILOT_ACQUISITION_GRANT_UNAVAILABLE"
        : "PILOT_K1_PRESENCE_UNAVAILABLE";
  return Object.freeze({ schemaVersion: 1, type: "pilot-preclaim-readiness", observedAt: now.toISOString(),
    status: "HOLD", qualification: "NOT_OPERATIONAL_QUALIFICATION", code: 78, launchAllowed: false, counted: false, claimCreated: false,
    stoppedAt, eligibility, dayState, grant,
    presence: "UNAVAILABLE_NAME_IS_NOT_PRESENCE", availability: "NOT_QUALIFIED",
    scopedAuthorityAndFloor: "NOT_QUALIFIED",
    action: dayState.action ?? "Do not claim a day. Genuine K1 presence, actual availability and authenticated selected authority/floor preflight remain required." });
}
export function pilotPreclaimCLI(args) {
  if (args.length !== 2 || args[0] !== "--root") throw new Error("PRECLAIM_USAGE_ROOT_ONLY");
  return inspectPilotPreclaimReadiness(readAnchorRenewalConfiguration(args[1]));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = pilotPreclaimCLI(process.argv.slice(2));
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    process.exitCode = result.code;
  } catch {
    process.stderr.write("PRECLAIM_DIAGNOSTIC_REFUSED\n"); process.exitCode = 78;
  }
}
