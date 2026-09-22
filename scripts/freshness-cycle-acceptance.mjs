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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { retainedPrefixBoundary, PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";

/** The agreed pilot scope. The compiler enforces the same two numbers (`bounded-scoped-compiler.mjs`). */
export const PILOT_SCOPE = Object.freeze({
  recordDenominator: 339,
  selectedRecordCount: 10,
  surfaceIds: Object.freeze(["REWARDS_CATALOG", "ROTATING_CATEGORIES"]),
});

/** The scoped cycle's own campaigns, one per source group. */
export const SCOPED_CAMPAIGN_PREFIX = "approved-option-b-supervised-pilot-20260912-group-";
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
function coverageFloorOf(allocation) {
  const floor = allocation?.eligibleRecordCoverageFloor;
  if (!Number.isSafeInteger(floor) || floor < 1 || floor > PILOT_SCOPE.selectedRecordCount) {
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
function ledgerGrowth({ ledgerPath, ledgerPrefixSha256, allocation }) {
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
  const scoped = appended.filter((row) => typeof row?.campaign === "string"
    && row.campaign.startsWith(SCOPED_CAMPAIGN_PREFIX)).length;
  const anchor = appended.filter((row) => row?.campaign === PILOT_ANCHOR_CAMPAIGN).length;
  const foreign = appended.length - scoped - anchor;
  return { prefixRetained: boundary >= 0, appended: appended.length, scoped, anchor, foreign, scopedGrant, anchorGrant };
}

function compilationScope(compilation) {
  const accounting = compilation?.accounting;
  if (!plain(accounting)) return { ok: false, observed: "compilation accounting absent" };
  const ok = accounting.recordDenominator === PILOT_SCOPE.recordDenominator
    && accounting.selectedRecordCount === PILOT_SCOPE.selectedRecordCount;
  return { ok, observed: `denominator ${accounting.recordDenominator}, selected ${accounting.selectedRecordCount}` };
}

/**
 * Every selected record must be accounted for exactly once, and each record that is not eligible
 * must carry at least one reason. A day with a silent record is not a day that observed ten.
 */
function outcomeClosure(compilation) {
  const outcomes = compilation?.outcomes;
  if (!Array.isArray(outcomes) || outcomes.length !== PILOT_SCOPE.selectedRecordCount) {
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
  return { ok: true, observed: `ten distinct outcomes` };
}

/**
 * Evaluate one cycle. `receipt` is the production scoped run's own receipt
 * (`productionScopedRunBridge`); `workerStatus` and `tick` are observed separately because the
 * Mac cannot vouch for the Worker's own view of the day.
 */
export function evaluateCountedCycle({
  receipt, allocation, ledgerPath, ledgerPrefixSha256, workerStatus = null, tick = null,
} = {}) {
  if (!plain(receipt) || receipt.mode !== "PRODUCTION_SCOPED_RUN") fail("PRODUCTION_RUN_RECEIPT_REQUIRED");
  if (!plain(allocation)) fail("ALLOCATION_REQUIRED");
  const floor = coverageFloorOf(allocation);
  const occurrence = receipt.occurrence;
  const compilation = receipt.compilation;
  const growth = ledgerGrowth({ ledgerPath, ledgerPrefixSha256, allocation });
  const occurrenceId = plain(occurrence) && typeof occurrence.occurrence === "string" ? occurrence.occurrence : null;
  if (!occurrenceId) fail("OCCURRENCE_IDENTITY_REQUIRED");
  const civilDate = (/:(\d{4}-\d\d-\d\d)$/u.exec(occurrenceId) || [])[1] || null;
  if (!civilDate) fail("OCCURRENCE_CIVIL_DATE_REQUIRED");
  // Notices are judged for *this* occurrence only. A clean day that also settled a leftover from
  // an earlier day publishes a notice for that leftover, and previously failed for it.
  const ownNotices = plain(receipt.notification) && Array.isArray(receipt.notification.messages)
    ? receipt.notification.messages.filter((message) => message?.occurrence === occurrenceId).length
    : null;
  const scope = compilationScope(compilation);
  const closure = outcomeClosure(compilation);
  const eligible = Number.isSafeInteger(compilation?.eligibleRecordCount) ? compilation.eligibleRecordCount : null;

  const criteria = [
    criterion("e1", "execution completed through the claim-bound path",
      plain(occurrence) && occurrence.status === "COMPLETED" && occurrence.dispatched === 1,
      "occurrence COMPLETED, dispatched once",
      plain(occurrence) ? `${occurrence.status}, dispatched ${occurrence.dispatched}` : "no occurrence"),

    criterion("e2-growth", "each campaign stayed inside its own day grant",
      growth.scoped >= 1 && growth.scoped <= growth.scopedGrant
        && growth.anchor >= 1 && growth.anchor <= growth.anchorGrant && growth.foreign === 0,
      `scoped 1..${growth.scopedGrant}, anchor 1..${growth.anchorGrant}, no foreign campaign`,
      `scoped ${growth.scoped}, anchor ${growth.anchor}, foreign ${growth.foreign}`),

    criterion("e2-prefix", "the ledger on disk still opens with the retained prefix",
      growth.prefixRetained,
      `prefix ${ledgerPrefixSha256.slice(0, 16)}… at offset 0`,
      growth.prefixRetained ? "retained" : "not found at the front of the file"),

    criterion("e3-compiled", "the day compiled against a FULL anchor",
      compilation?.ok === true && HASH.test(compilation.nativeBridgeHash || ""),
      "compilation ok with a named anchor",
      compilation?.ok === true ? `anchor ${String(compilation.nativeReleaseId)}` : `failed: ${compilation?.code || "absent"}`),

    criterion("e3-scope", "the compile covered the agreed pilot scope",
      scope.ok, `denominator ${PILOT_SCOPE.recordDenominator}, selected ${PILOT_SCOPE.selectedRecordCount}`, scope.observed),

    criterion("e3-closure", "every selected record has an accounted outcome",
      closure.ok, "ten distinct outcomes, each eligible or reasoned", closure.observed),

    criterion("e3-coverage", "eligible records met the agreed coverage floor",
      eligible !== null && eligible >= floor,
      `eligibleRecordCount >= ${floor} of ${PILOT_SCOPE.selectedRecordCount}`,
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
  return Object.freeze({ ...verdict, verdictHash: createHash("sha256")
    .update(JSON.stringify({ ...verdict, criteria: criteria.map((entry) => [entry.id, entry.satisfied]) }))
    .digest("hex") });
}

/**
 * Programme-level roll-up. Counts only cycles whose verdict counted, and refuses to treat a
 * repeated occurrence as two cycles — the seven must be seven distinct civil days.
 */
export function summariseCountedCycles(verdicts, { required = 7 } = {}) {
  if (!Array.isArray(verdicts) || !Number.isSafeInteger(required) || required < 1) fail("VERDICT_SET_REQUIRED");
  const days = new Map();
  const seenOccurrences = new Set();
  const seenHashes = new Set();
  for (const entry of verdicts) {
    const verdict = plain(entry) && plain(entry.verdict) ? entry.verdict : null;
    if (!verdict || verdict.type !== "scoped-pilot-counted-cycle-verdict"
      || !/^\d{4}-\d\d-\d\d$/u.test(verdict.civilDate || "") || typeof verdict.occurrence !== "string"
      || !HASH.test(verdict.verdictHash || "")) {
      fail("VERDICT_ENTRY_INVALID");
    }
    // The day is whatever the verdict itself is about. A caller-supplied label, if given, must
    // agree with it rather than replace it.
    if (typeof entry.civilDate === "string" && entry.civilDate !== verdict.civilDate) fail("VERDICT_CIVIL_DATE_MISMATCH");
    if (days.has(verdict.civilDate)) fail("DUPLICATE_CIVIL_DATE");
    if (seenOccurrences.has(verdict.occurrence)) fail("DUPLICATE_OCCURRENCE");
    if (seenHashes.has(verdict.verdictHash)) fail("DUPLICATE_VERDICT");
    days.set(verdict.civilDate, verdict);
    seenOccurrences.add(verdict.occurrence);
    seenHashes.add(verdict.verdictHash);
  }
  const counted = [...days.entries()].filter(([, verdict]) => verdict.counted).map(([date]) => date).sort();
  return Object.freeze({
    schemaVersion: 1,
    type: "scoped-pilot-cycle-programme-summary",
    required,
    observedDays: days.size,
    countedDays: counted.length,
    countedCivilDates: Object.freeze(counted),
    complete: counted.length >= required,
    notCounted: Object.freeze([...days.entries()].filter(([, verdict]) => !verdict.counted)
      .map(([date, verdict]) => ({ civilDate: date, failures: verdict.failures }))),
  });
}

// Invoked from the runbook on each cycle day, against that day's receipt. There is no scheduled
// caller by design: whether a day counted is a judgement recorded by a person reading the
// verdict, not something the unattended run decides about itself.
//
//   node scripts/freshness-cycle-acceptance.mjs --receipt <run-receipt.json> \
//     --allocation <allocation.json> --ledger <acquisition-ledger.jsonl> \
//     --ledger-prefix <sha256 recorded before the day> \
//     [--worker-status <status.json>] [--tick <tick.json>]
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
