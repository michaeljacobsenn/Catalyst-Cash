// Counted-cycle acceptance for the scoped pilot.
//
// A cycle "counting" has until now been prose in the runbook. The Worker marks a day COMPLETED
// when all four lanes complete, which an all-debt day satisfies: every lane ran, nothing was
// eligible, and the catalog learned nothing. `eligibleRecordCount > 0` is not enough either —
// one record out of ten is a day that mostly failed to observe anything, and counting it would
// let the seven-cycle programme finish without ever validating the agreed scope.
//
// So acceptance is evaluated here, from the production run receipt plus the observations no
// receipt can carry (the Worker's status, the monitoring tick). Every criterion is stated, and
// a cycle counts only when all of them hold. A failure is never rewritten as a pass: the result
// names the criterion, what was required and what was observed.
//
// This module decides nothing operational. It reads a receipt and returns a verdict.
import { createHash } from "node:crypto";
import { countedInventoryMatches } from "./freshness-counted-inventory.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { retainedPrefixBoundary, PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { A6_PILOT_RECORD_DENOMINATOR, A6_PILOT_SCOPES, a6PilotScope, isExactA6PilotScope } from "../shared/a6PilotScopes.js";

/**
 * The original ten-record scope's figures and campaign namespace, derived from the approved scope table and kept for
 * that scope's existing callers. A day is evaluated against its allocation's named scope (`dayScopeOf`), never these.
 */
export const PILOT_SCOPE = Object.freeze({
  recordDenominator: A6_PILOT_RECORD_DENOMINATOR,
  selectedRecordCount: A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds.length,
  surfaceIds: Object.freeze(["REWARDS_CATALOG", "ROTATING_CATEGORIES"]),
});

/** The ten-record scope's campaign namespace (one campaign per source group); see `PILOT_SCOPE`. */
export const SCOPED_CAMPAIGN_PREFIX = A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.campaignPrefix;
const TOKEN = /^[A-Z][A-Z0-9_]{2,63}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const fail = (code) => { throw Object.assign(new TypeError("cycle acceptance: " + code), { code }); };
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function criterion(id, name, satisfied, required, observed) {
  return Object.freeze({ id, name, satisfied: satisfied === true, required, observed });
}

/**
 * The coverage floor is how many of the ten selected records must be eligible for the day to
 * count. It is deliberately **required** rather than defaulted: a missing floor previously meant
 * "any number above zero", which is the exact weakness this module exists to remove. The
 * allocation states it per cycle, and it may not exceed the agreed selected-record count.
 */
/**
 * The day's approved scope, named by the allocation (the environment descriptor's acceptance block). Required: a day is
 * judged against exactly one scope's records and campaigns, never against whatever the compilation happens to hold.
 */
function dayScopeOf(allocation) {
  const scope = a6PilotScope(allocation?.scope);
  if (!scope) fail("PILOT_SCOPE_REQUIRED");
  return { name: allocation.scope, ...scope, size: scope.recordIds.length };
}

const countWord = (size) => (size === 10 ? "ten" : String(size));

function coverageFloorOf(allocation, scope) {
  const floor = allocation?.eligibleRecordCoverageFloor;
  if (!Number.isSafeInteger(floor) || floor < 1 || floor > scope.size) {
    fail("ELIGIBLE_COVERAGE_FLOOR_REQUIRED");
  }
  return floor;
}

/**
 * The day's acquisition, read from the ledger on disk and split by campaign.
 *
 * Three things this deliberately does not do. It does not take the run receipt's word for what
 * the ledger looked like — a receipt that reports its own "before" hash and is then checked
 * against that same hash proves nothing. It does not use a raw line delta, because the anchor
 * capture now appends to the same file and would be counted as scoped spend. And it does not
 * read the grant from `futurePilotStarts`, which is the cumulative remaining pilot budget rather
 * than one day's allowance.
 */
function ledgerGrowth({ ledgerPath, ledgerPrefixSha256, allocation, scope }) {
  if (typeof ledgerPath !== "string" || !ledgerPath) fail("LEDGER_PATH_REQUIRED");
  if (!HASH.test(ledgerPrefixSha256 || "")) fail("LEDGER_PREFIX_REQUIRED");
  const scopedGrant = allocation?.scopedDayGrant;
  const anchorGrant = allocation?.anchorDayGrant;
  if (!Number.isSafeInteger(scopedGrant) || scopedGrant < 0
    || !Number.isSafeInteger(anchorGrant) || anchorGrant < 0) fail("DAY_GRANT_REQUIRED");
  const bytes = fs.readFileSync(fs.realpathSync(ledgerPath));
  const boundary = retainedPrefixBoundary(bytes, ledgerPrefixSha256);
  const appended = boundary < 0 ? [] : bytes.subarray(boundary).toString("utf8")
    .split("\n").filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } });
  // Only request starts are acquisition. A row of another type is not a fetch, and counting one
  // as a fetch let a day with no scoped requests at all report ten.
  const starts = appended.filter((row) => row?.type === "START");
  const scoped = starts.filter((row) => typeof row.campaign === "string"
    && row.campaign.startsWith(scope.campaignPrefix)).length;
  const anchor = starts.filter((row) => row.campaign === PILOT_ANCHOR_CAMPAIGN).length;
  const foreign = appended.length - scoped - anchor;
  return { prefixRetained: boundary >= 0, appended: starts.length, rows: appended.length,
    scoped, anchor, foreign, scopedGrant, anchorGrant };
}

function compilationScope(compilation, scope, receipt) {
  const accounting = compilation?.accounting;
  if (!plain(accounting)) return { ok: false, observed: "compilation accounting absent" };
  // The count and the identities: the compiled outcomes are exactly the day's scope.
  const inventoryOk = accounting.recordDenominator === 341
    ? countedInventoryMatches(compilation, receipt, scope.name)
    : accounting.recordDenominator === A6_PILOT_RECORD_DENOMINATOR
      && ((compilation.recordInventory === undefined && compilation.inventoryWitness === undefined)
        || countedInventoryMatches(compilation, receipt, scope.name));
  const ok = inventoryOk
    && accounting.selectedRecordCount === scope.size
    && isExactA6PilotScope(scope.name, Array.isArray(compilation.outcomes) ? compilation.outcomes.map((outcome) => outcome?.recordId) : null);
  return { ok, observed: `denominator ${accounting.recordDenominator}, selected ${accounting.selectedRecordCount}` };
}

/**
 * Every selected record must be accounted for exactly once, and each record that is not eligible
 * must carry at least one reason. A day with a silent record is not a day that observed ten.
 */
function outcomeClosure(compilation, scope) {
  const outcomes = compilation?.outcomes;
  if (!Array.isArray(outcomes) || outcomes.length !== scope.size) {
    return { ok: false, observed: `outcomes ${Array.isArray(outcomes) ? outcomes.length : "absent"}` };
  }
  const ids = new Set();
  for (const outcome of outcomes) {
    if (!plain(outcome) || typeof outcome.recordId !== "string" || !outcome.recordId
      || ids.has(outcome.recordId) || typeof outcome.runtimeBindingPrepared !== "boolean"
      || !Array.isArray(outcome.reasonCodes)
      || outcome.reasonCodes.some((reason) => !TOKEN.test(reason))
      || (outcome.runtimeBindingPrepared ? outcome.reasonCodes.length !== 0 : outcome.reasonCodes.length < 1)) {
      return { ok: false, observed: "outcome closure invalid at " + (outcome?.recordId || "unknown") };
    }
    ids.add(outcome.recordId);
  }
  return { ok: true, observed: `${countWord(scope.size)} distinct outcomes` };
}

/**
 * Evaluate one cycle. `receipt` is the production scoped run's own receipt
 * (`productionScopedRunBridge`); `workerStatus` and `tick` are observed separately because the
 * Mac cannot vouch for the Worker's own view of the day.
 */
/**
 * Was the anchor this day compiled against itself metered, and is it still live?
 *
 * Requiring at least one anchor start inside the cycle's own ledger window would have been a
 * civil-day rule over a rolling one, and would refuse a correct cycle whose anchor was renewed
 * the evening before. So the anchor half is satisfied either by starts inside this window or by
 * the anchor's own build receipt, which carries its metering evidence and the instant its
 * evidence stops being usable.
 */
function anchorAccounted({ growth, anchorReceipt, compilation, asOf }) {
  if (growth.anchor >= 1) return { ok: true, observed: `${growth.anchor} anchor start(s) in this window` };
  if (!plain(anchorReceipt)) return { ok: false, observed: "no anchor starts and no anchor build receipt" };
  const metered = plain(anchorReceipt.acquisition)
    && Number.isSafeInteger(anchorReceipt.acquisition.appendedStarts)
    && anchorReceipt.acquisition.appendedStarts >= 1
    && anchorReceipt.acquisition.campaign === PILOT_ANCHOR_CAMPAIGN;
  const usableUntil = Date.parse(anchorReceipt.evidenceUsableUntil);
  const live = Number.isFinite(usableUntil) && usableUntil > asOf.getTime();
  // A receipt for *some* anchor proves nothing about the one this day used. It must name the
  // release and the bridge the compile actually read.
  const bound = anchorReceipt.releaseId === compilation?.nativeReleaseId
    && anchorReceipt.receiptBridgeBundleCanonicalHash === compilation?.nativeBridgeHash
    && HASH.test(compilation?.nativeBridgeHash || "");
  return { ok: metered && live && bound,
    observed: `receipt ${metered ? "metered" : "unmetered"}, ${live ? "live" : "expired"} at ${asOf.toISOString()}`
      + `, ${bound ? "bound to this day's anchor" : "not the anchor this day compiled against"}` };
}

/**
 * `ledgerPrefixSha256` is the ledger as it stood **before this cycle's first acquisition** —
 * which is the anchor renewal when the anchor is renewed inside the cycle. Snapshotting it
 * between the anchor and the scoped run hides the anchor's spend and refuses a correct day.
 */
export function evaluateCountedCycle({
  receipt, allocation, ledgerPath, ledgerPrefixSha256, anchorReceipt = null,
  asOf = new Date(), workerStatus = null, tick = null,
} = {}) {
  if (!plain(receipt) || receipt.mode !== "PRODUCTION_SCOPED_RUN") fail("PRODUCTION_RUN_RECEIPT_REQUIRED");
  if (!plain(allocation)) fail("ALLOCATION_REQUIRED");
  const dayScope = dayScopeOf(allocation);
  const floor = coverageFloorOf(allocation, dayScope);
  const occurrence = receipt.occurrence;
  const compilation = receipt.compilation;
  const growth = ledgerGrowth({ ledgerPath, ledgerPrefixSha256, allocation, scope: dayScope });
  const anchorEvidence = anchorAccounted({ growth, anchorReceipt, compilation, asOf });
  const occurrenceId = plain(occurrence) && typeof occurrence.occurrence === "string" ? occurrence.occurrence : null;
  if (!occurrenceId) fail("OCCURRENCE_IDENTITY_REQUIRED");
  const civilDate = civilDateOfOccurrence(occurrenceId);
  if (!civilDate) fail("OCCURRENCE_CIVIL_DATE_REQUIRED");
  // Notices are judged for *this* occurrence only. A clean day that also settled a leftover from
  // an earlier day publishes a notice for that leftover, and previously failed for it.
  const ownNotices = plain(receipt.notification) && Array.isArray(receipt.notification.messages)
    ? receipt.notification.messages.filter((message) => message?.occurrence === occurrenceId).length
    : null;
  const scope = compilationScope(compilation, dayScope, receipt);
  const closure = outcomeClosure(compilation, dayScope);
  const eligible = Number.isSafeInteger(compilation?.eligibleRecordCount) ? compilation.eligibleRecordCount : null;

  const criteria = [
    criterion("e1", "execution completed through the claim-bound path",
      plain(occurrence) && occurrence.status === "COMPLETED" && occurrence.dispatched === 1,
      "occurrence COMPLETED, dispatched once",
      plain(occurrence) ? `${occurrence.status}, dispatched ${occurrence.dispatched}` : "no occurrence"),

    criterion("e2-growth", "the day's own acquisition stayed inside its grant",
      growth.scoped >= 1 && growth.scoped <= growth.scopedGrant
        && growth.anchor <= growth.anchorGrant && growth.foreign === 0,
      `scoped 1..${growth.scopedGrant}, anchor 0..${growth.anchorGrant}, no foreign or non-START row`,
      `scoped ${growth.scoped}, anchor ${growth.anchor}, other ${growth.foreign}`),

    criterion("e2-anchor", "the anchor this day used was itself metered and still live",
      anchorEvidence.ok, "anchor starts in this window, or a metered and unexpired anchor receipt",
      anchorEvidence.observed),

    criterion("e2-prefix", "the ledger on disk still opens with the retained prefix",
      growth.prefixRetained,
      `prefix ${ledgerPrefixSha256.slice(0, 16)}… at offset 0`,
      growth.prefixRetained ? "retained" : "not found at the front of the file"),

    criterion("e3-compiled", "the day compiled against a FULL anchor",
      compilation?.ok === true && HASH.test(compilation.nativeBridgeHash || ""),
      "compilation ok with a named anchor",
      compilation?.ok === true ? `anchor ${String(compilation.nativeReleaseId)}` : `failed: ${compilation?.code || "absent"}`),

    criterion("e3-scope", "the compile covered the agreed pilot scope",
      scope.ok, `denominator ${compilation?.accounting?.recordDenominator === 341 ? 341 : A6_PILOT_RECORD_DENOMINATOR}, selected ${dayScope.size}`, scope.observed),

    criterion("e3-closure", "every selected record has an accounted outcome",
      closure.ok, `${countWord(dayScope.size)} distinct outcomes, each eligible or reasoned`, closure.observed),

    criterion("e3-coverage", "eligible records met the agreed coverage floor",
      eligible !== null && eligible >= floor,
      `eligibleRecordCount >= ${floor} of ${dayScope.size}`,
      eligible === null ? "no eligible count" : `${eligible} eligible`),

    criterion("e4", "the Worker holds exactly one accepted report for the day",
      plain(workerStatus) && workerStatus.reportStatus === "COMPLETED"
        && workerStatus.acceptedReports === 1 && workerStatus.incident === false,
      "one 201-accepted report, status COMPLETED, no incident",
      plain(workerStatus)
        ? `${workerStatus.reportStatus}, accepted ${workerStatus.acceptedReports}, incident ${workerStatus.incident}`
        : "not observed"),

    criterion("e6", "notice discipline matches the day's own outcome",
      ownNotices !== null && ownNotices === (occurrence?.status === "COMPLETED" ? 0 : 1),
      occurrence?.status === "COMPLETED" ? "no notice for this occurrence" : "exactly one notice for this occurrence",
      ownNotices === null ? "no notification record" : `${ownNotices} notice(s) for ${occurrenceId}`),

    criterion("e7", "the monitoring tick observed the day",
      plain(tick) && tick.observed === true,
      "one 09:30 tick observation",
      plain(tick) ? `observed ${tick.observed}` : "not observed"),
  ];

  const failures = criteria.filter((entry) => !entry.satisfied).map((entry) => entry.id);
  const verdict = {
    schemaVersion: 1,
    type: "scoped-pilot-counted-cycle-verdict",
    // Identity first. Without it one verdict object could be presented as seven days: the hash
    // bound only the outcome, and the programme roll-up deduped on a date the caller supplied.
    occurrence: occurrenceId,
    civilDate,
    anchor: { nativeReleaseId: compilation?.nativeReleaseId ?? null, nativeBridgeHash: compilation?.nativeBridgeHash ?? null },
    ledgerPath,
    ledgerPrefixSha256,
    counted: failures.length === 0,
    coverageFloor: floor,
    eligibleRecordCount: eligible,
    appendedStarts: growth.appended,
    scopedStarts: growth.scoped,
    anchorStarts: growth.anchor,
    criteria,
    failures,
  };
  return Object.freeze({ ...verdict, verdictHash: countedCycleVerdictHash(verdict) });
}

/**
 * The hash a verdict must carry. Exported so the roll-up can recompute it rather than trust it:
 * a verdict that merely *carries* a hash proves nothing about whether its fields were edited.
 */
export function countedCycleVerdictHash(verdict) {
  const { verdictHash: _carried, ...core } = verdict;
  // The whole criteria rows, not just `[id, satisfied]`: their stated requirement and what was
  // observed are the verdict's reasoning, and a hash that ignored them let those be rewritten.
  return createHash("sha256").update(JSON.stringify(core)).digest("hex");
}

/** The civil day an occurrence is about. `daily:YYYY-MM-DD` is the bridge's own id format. */
export function civilDateOfOccurrence(occurrence) {
  const match = /^daily:(\d{4}-\d\d-\d\d)$/u.exec(typeof occurrence === "string" ? occurrence : "");
  return match ? match[1] : null;
}

/**
 * Programme-level roll-up. Counts only cycles whose verdict counted, and refuses to treat a
 * repeated occurrence as two cycles — the seven must be seven distinct civil days.
 */
export function summariseCountedCycles(verdicts, { required = 7 } = {}) {
  if (!Array.isArray(verdicts) || !Number.isSafeInteger(required) || required < 1) fail("VERDICT_SET_REQUIRED");
  const days = new Map();
  const conflicts = new Map();
  const seenHashes = new Set();
  for (const entry of verdicts) {
    const verdict = plain(entry) && plain(entry.verdict) ? entry.verdict : null;
    if (!verdict || verdict.type !== "scoped-pilot-counted-cycle-verdict"
      || typeof verdict.occurrence !== "string" || !HASH.test(verdict.verdictHash || "")) {
      fail("VERDICT_ENTRY_INVALID");
    }
    // The day is derived from the occurrence, never read from the field beside it. Carrying it
    // was enough to let one day's verdict be relabelled seven times and pass.
    const derived = civilDateOfOccurrence(verdict.occurrence);
    if (!derived || derived !== verdict.civilDate) fail("VERDICT_CIVIL_DATE_MISMATCH");
    // The day is whatever the verdict itself is about. A caller-supplied label, if given, must
    // agree with it rather than replace it.
    if (typeof entry.civilDate === "string" && entry.civilDate !== derived) fail("VERDICT_CIVIL_DATE_MISMATCH");
    // A carried hash is not evidence; recompute it. Editing a verdict's fields consistently
    // would otherwise let one good day be presented as seven edited ones.
    if (countedCycleVerdictHash(verdict) !== verdict.verdictHash) fail("VERDICT_HASH_MISMATCH");
    // An exact replay — the same verdict presented twice — is a mistake worth refusing outright.
    // Two *different* verdicts for one day are a real situation (a re-run, or a day that settled
    // a leftover); the occurrence id is the civil day here, so these always share it. The honest
    // answer is to report the conflict and count the day for nobody, not to discard the summary.
    if (seenHashes.has(verdict.verdictHash)) fail("DUPLICATE_VERDICT");
    seenHashes.add(verdict.verdictHash);
    if (days.has(derived)) {
      conflicts.set(derived, [...(conflicts.get(derived) || [days.get(derived)]), verdict]);
    }
    days.set(derived, verdict);
  }
  for (const date of conflicts.keys()) days.delete(date);
  const counted = [...days.entries()].filter(([, verdict]) => verdict.counted).map(([date]) => date).sort();
  return Object.freeze({
    schemaVersion: 1,
    type: "scoped-pilot-cycle-programme-summary",
    required,
    observedDays: days.size + conflicts.size,
    countedDays: counted.length,
    countedCivilDates: Object.freeze(counted),
    complete: counted.length >= required,
    notCounted: Object.freeze([...days.entries()].filter(([, verdict]) => !verdict.counted)
      .map(([date, verdict]) => ({ civilDate: date, failures: verdict.failures }))),
    // A contested day counts for nobody until it is resolved, and says so.
    conflictedCivilDates: Object.freeze([...conflicts.keys()].sort()),
  });
}

// Invoked from the runbook on each cycle day, against that day's receipt. There is no scheduled
// caller by design: whether a day counted is a judgement recorded by a person reading the
// verdict, not something the unattended run decides about itself.
//
//   node scripts/freshness-cycle-acceptance.mjs --receipt <run-receipt.json> \
//     --allocation <allocation.json> --ledger <acquisition-ledger.jsonl> \
//     --ledger-prefix <sha256 recorded before the cycle's FIRST acquisition> \
//     [--anchor-receipt <anchor-build-receipt.json>] [--as-of <iso>] \
//     [--worker-status <status.json>] [--tick <tick.json>]
//
// `--anchor-receipt` is how an anchor renewed before this cycle's ledger window is
// accounted for; without it such a day fails `e2-anchor` though it is correct.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    if (argv.length % 2) fail("FLAG_VALUE_PAIRS_REQUIRED");
    const values = {};
    for (let index = 0; index < argv.length; index += 2) {
      if (!argv[index].startsWith("--") || values[argv[index]] !== undefined) fail("INVALID_FLAG");
      values[argv[index]] = argv[index + 1];
    }
    const read = (flag) => values[flag] ? JSON.parse(fs.readFileSync(values[flag], "utf8")) : null;
    const verdict = evaluateCountedCycle({
      receipt: read("--receipt"), allocation: read("--allocation"),
      ledgerPath: values["--ledger"], ledgerPrefixSha256: values["--ledger-prefix"],
      anchorReceipt: read("--anchor-receipt"),
      ...(values["--as-of"] ? { asOf: new Date(values["--as-of"]) } : {}),
      workerStatus: read("--worker-status"), tick: read("--tick"),
    });
    process.stdout.write(JSON.stringify(verdict, null, 2) + "\n");
    // A day that did not count exits non-zero, so a runbook step cannot record it as one.
    if (!verdict.counted) process.exitCode = 78;
  } catch (error) {
    process.stdout.write(JSON.stringify({ counted: false, code: error?.code || "CYCLE_ACCEPTANCE_ERROR",
      message: String(error?.message || error) }, null, 2) + "\n");
    process.exitCode = 78;
  }
}
