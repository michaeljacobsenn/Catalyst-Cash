// What makes a cycle count. Every test here asks whether a day that should NOT count is
// refused — the module exists because "the Worker said COMPLETED" and "at least one record was
// eligible" were both passing days that observed almost nothing.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateCountedCycle, summariseCountedCycles, countedCycleVerdictHash, PILOT_SCOPE, SCOPED_CAMPAIGN_PREFIX } from "./freshness-cycle-acceptance.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

const retainedRows = Array.from({ length: 3 }, (_item, index) =>
  ({ host: "prior.test", transport: "https.request", type: "START", at: `2026-09-20T0${index}:00:00.000Z`, campaign: "prior-work" }));
const RETAINED_BYTES = Buffer.from(retainedRows.map((row) => JSON.stringify(row) + "\n").join(""));
const PREFIX = sha(RETAINED_BYTES);

/**
 * A real ledger file on disk. The acceptance module reads it rather than trusting the receipt,
 * so the tests have to produce one — which is the point: a receipt cannot vouch for itself.
 */
function ledgerFile({ scoped = 10, anchor = 10, foreign = 0, browserRows = 0, prefix = RETAINED_BYTES,
  scopedPrefix = SCOPED_CAMPAIGN_PREFIX, groups = 10 } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cycle-acceptance-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "acquisition-ledger.jsonl");
  const row = (campaign, index) => JSON.stringify({ host: `h${index}.test`, transport: "https.request",
    type: "START", at: `2026-09-22T12:${String(index).padStart(2, "0")}:00.000Z`, campaign }) + "\n";
  const appended = [
    ...Array.from({ length: scoped }, (_item, index) => row(scopedPrefix + (index % groups), index)),
    ...Array.from({ length: anchor }, (_item, index) => row(PILOT_ANCHOR_CAMPAIGN, index)),
    ...Array.from({ length: foreign }, (_item, index) => row("someone-elses-pass", index)),
    ...Array.from({ length: browserRows }, (_item, index) => JSON.stringify({ type: "BROWSER_SECONDS",
      seconds: 1, at: `2026-09-22T13:${String(index).padStart(2, "0")}:00.000Z`,
      campaign: SCOPED_CAMPAIGN_PREFIX + index }) + "\n"),
  ].join("");
  fs.writeFileSync(file, Buffer.concat([prefix, Buffer.from(appended)]));
  return file;
}
const COHORT = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];

function outcomes(eligibleCount, cohort = COHORT) {
  return cohort.map((recordId, index) => ({
    recordId,
    runtimeBindingPrepared: index < eligibleCount,
    reasonCodes: index < eligibleCount ? [] : ["SCOPED_FULL_EVIDENCE_CHANGED"],
  }));
}

function receipt({ eligible = 10, appended = 20, status = "COMPLETED", notification, compilation,
  occurrenceId = "daily:2026-09-22", cohort = COHORT } = {}) {
  return {
    mode: "PRODUCTION_SCOPED_RUN", code: 0,
    occurrence: { status, dispatched: 1, occurrence: occurrenceId },
    compilation: compilation ?? {
      ok: true, eligibleRecordCount: eligible, nativeReleaseId: "pilot-anchor-1",
      nativeBridgeHash: sha("bridge"), nativeReleaseDirectory: "/pilot/record-release/current",
      accounting: { recordDenominator: PILOT_SCOPE.recordDenominator, selectedRecordCount: cohort.length,
        eligibleRecordCount: eligible, selectedDebtRecordCount: cohort.length - eligible,
        unavailableRecordCount: PILOT_SCOPE.recordDenominator - cohort.length },
      outcomes: outcomes(eligible, cohort),
    },
    ledger: { before: { path: "/l", lines: 431, sha256: PREFIX },
      after: { path: "/l", lines: 431 + appended, sha256: sha("after" + appended) }, appended },
    notification: notification ?? (status === "COMPLETED"
      ? { status: "QUIET", messages: [] }
      : { status: "PUBLISHED", messages: [{ status: "PUBLISHED", occurrence: occurrenceId }] }),
    transport: [], operationalCredit: "NONE",
  };
}

const allocation = { scope: "EXACT_TEN_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 10 };
const worker = { reportStatus: "COMPLETED", acceptedReports: 1, incident: false };
const tick = { observed: true };

const ASOF = new Date("2026-09-22T13:00:00.000Z");
const evaluate = (overrides = {}) => evaluateCountedCycle({
  receipt: receipt(overrides.receipt ?? {}),
  allocation: overrides.allocation ?? allocation,
  ledgerPath: overrides.ledgerPath ?? ledgerFile(overrides.ledger ?? {}),
  ledgerPrefixSha256: overrides.ledgerPrefixSha256 ?? PREFIX,
  anchorReceipt: "anchorReceipt" in overrides ? overrides.anchorReceipt : null,
  asOf: overrides.asOf ?? ASOF,
  workerStatus: "workerStatus" in overrides ? overrides.workerStatus : worker,
  tick: "tick" in overrides ? overrides.tick : tick,
});

describe("a clean day counts", () => {
  it("passes every criterion when the whole cohort is eligible", () => {
    const verdict = evaluate();
    expect(verdict.counted).toBe(true);
    expect(verdict.failures).toEqual([]);
    expect(verdict.criteria.map((entry) => entry.id)).toEqual([
      "e1", "e2-growth", "e2-anchor", "e2-prefix", "e3-compiled", "e3-scope", "e3-closure", "e3-coverage", "e4", "e6", "e7",
    ]);
    expect(verdict.eligibleRecordCount).toBe(10);
    expect(verdict.verdictHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("process completion alone does not count", () => {
  it("refuses an all-debt day the Worker marked COMPLETED", () => {
    // Every lane completed and the Worker is satisfied; nothing was observed to be current.
    const verdict = evaluate({ receipt: { eligible: 0 } });
    expect(verdict.counted).toBe(false);
    expect(verdict.failures).toEqual(["e3-coverage"]);
    expect(verdict.criteria.find((entry) => entry.id === "e1").satisfied).toBe(true);
    expect(verdict.criteria.find((entry) => entry.id === "e4").satisfied).toBe(true);
  });

  it("refuses a day whose compilation failed even though the run reported", () => {
    const verdict = evaluate({ receipt: { compilation: { ok: false, code: "RECORD_RELEASE_STALE" } } });
    expect(verdict.counted).toBe(false);
    expect(verdict.failures).toEqual(expect.arrayContaining(["e3-compiled", "e3-scope", "e3-closure", "e3-coverage"]));
    expect(verdict.criteria.find((entry) => entry.id === "e3-compiled").observed).toContain("RECORD_RELEASE_STALE");
  });
});

describe("one eligible record does not count", () => {
  it("refuses nine-of-ten changed against a full-cohort floor", () => {
    const verdict = evaluate({ receipt: { eligible: 1 } });
    expect(verdict.counted).toBe(false);
    expect(verdict.failures).toEqual(["e3-coverage"]);
    expect(verdict.criteria.find((entry) => entry.id === "e3-coverage").observed).toBe("1 eligible");
  });

  it("counts a reduced cohort only when the allocation says so explicitly", () => {
    expect(evaluate({ receipt: { eligible: 6 }, allocation: { scope: "EXACT_TEN_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 6 } }).counted).toBe(true);
    expect(evaluate({ receipt: { eligible: 5 }, allocation: { scope: "EXACT_TEN_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 6 } }).counted).toBe(false);
  });

  it("refuses to evaluate at all when no coverage floor is stated", () => {
    // A missing floor used to mean "anything above zero"; that is the weakness being removed.
    expect(() => evaluate({ allocation: { scope: "EXACT_TEN_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20 } })).toThrow(/ELIGIBLE_COVERAGE_FLOOR_REQUIRED/);
    // Nor without a named approved scope.
    expect(() => evaluate({ allocation: { scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 10 } })).toThrow(/PILOT_SCOPE_REQUIRED/);
    expect(() => evaluate({ allocation: { scope: "EXACT_NINE_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 9 } })).toThrow(/PILOT_SCOPE_REQUIRED/);
    expect(() => evaluate({ allocation: { scope: "EXACT_TEN_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 0 } }))
      .toThrow(/ELIGIBLE_COVERAGE_FLOOR_REQUIRED/);
    expect(() => evaluate({ allocation: { scope: "EXACT_TEN_RECORD_CAPTURE", scopedDayGrant: 20, anchorDayGrant: 20, eligibleRecordCoverageFloor: 11 } }))
      .toThrow(/ELIGIBLE_COVERAGE_FLOOR_REQUIRED/);
  });
});

describe("the agreed pilot scope is enforced, not assumed", () => {
  it("refuses a compile over a different denominator or a shrunken cohort", () => {
    const narrowed = receipt();
    narrowed.compilation.accounting = { ...narrowed.compilation.accounting, recordDenominator: 120 };
    expect(evaluateCountedCycle({ receipt: narrowed, allocation, ledgerPath: ledgerFile(), ledgerPrefixSha256: PREFIX, workerStatus: worker, tick })
      .failures).toContain("e3-scope");

    const shrunk = receipt();
    shrunk.compilation.accounting = { ...shrunk.compilation.accounting, selectedRecordCount: 4 };
    expect(evaluateCountedCycle({ receipt: shrunk, allocation, ledgerPath: ledgerFile(), ledgerPrefixSha256: PREFIX, workerStatus: worker, tick })
      .failures).toContain("e3-scope");
  });

  it("refuses a day where a selected record has no outcome, or a duplicate one", () => {
    const missing = receipt();
    missing.compilation.outcomes = missing.compilation.outcomes.slice(0, 9);
    expect(evaluateCountedCycle({ receipt: missing, allocation, ledgerPath: ledgerFile(), ledgerPrefixSha256: PREFIX, workerStatus: worker, tick })
      .failures).toContain("e3-closure");

    const duplicated = receipt();
    duplicated.compilation.outcomes[9] = { ...duplicated.compilation.outcomes[0] };
    expect(evaluateCountedCycle({ receipt: duplicated, allocation, ledgerPath: ledgerFile(), ledgerPrefixSha256: PREFIX, workerStatus: worker, tick })
      .failures).toContain("e3-closure");
  });

  it("refuses an ineligible record that carries no reason, and an eligible one that carries a reason", () => {
    const silent = receipt({ eligible: 9 });
    silent.compilation.outcomes[9] = { recordId: COHORT[9], runtimeBindingPrepared: false, reasonCodes: [] };
    expect(evaluateCountedCycle({ receipt: silent, allocation, ledgerPath: ledgerFile(), ledgerPrefixSha256: PREFIX, workerStatus: worker, tick })
      .failures).toContain("e3-closure");

    const contradictory = receipt();
    contradictory.compilation.outcomes[0] = { recordId: COHORT[0], runtimeBindingPrepared: true, reasonCodes: ["SCOPED_FULL_EVIDENCE_CHANGED"] };
    expect(evaluateCountedCycle({ receipt: contradictory, allocation, ledgerPath: ledgerFile(), ledgerPrefixSha256: PREFIX, workerStatus: worker, tick })
      .failures).toContain("e3-closure");
  });
});

// The limited two-record pilot (PayPal Cashback, OnePay CashRewards; floor 2 of 2). The same criteria, sized to its
// scope: both records must be eligible, its starts are metered under its own campaign namespace, and nothing of the
// ten-record scope stands in for it.
describe("the two-record scope is its own exact scope", () => {
  const TWO = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY;
  const twoAllocation = { scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", scopedDayGrant: 4, anchorDayGrant: 4, eligibleRecordCoverageFloor: 2 };
  const twoLedger = (overrides = {}) => ledgerFile({ scoped: 2, anchor: 2, scopedPrefix: TWO.campaignPrefix, groups: 2, ...overrides });
  const two = (receiptOverrides = {}, overrides = {}) => evaluate({ allocation: twoAllocation, ledgerPath: twoLedger(overrides.ledger),
    receipt: { cohort: [...TWO.recordIds], eligible: 2, appended: 4, ...receiptOverrides }, ...overrides.rest });

  it("counts a day on which both selected records are eligible", () => {
    const verdict = two();
    expect(verdict.failures).toEqual([]);
    expect(verdict.counted).toBe(true);
    expect(verdict.eligibleRecordCount).toBe(2);
    expect(verdict.criteria.find((entry) => entry.id === "e3-closure").observed).toBe("2 distinct outcomes");
  });

  it("does not count a day on which a selected record's evidence changed", () => {
    const verdict = two({ eligible: 1 });
    expect(verdict.counted).toBe(false);
    expect(verdict.failures).toEqual(["e3-coverage"]);
  });

  it("refuses a missing, duplicated or substituted selected record, and the ten-record compile", () => {
    const [onepay, paypal] = TWO.recordIds;
    for (const cohort of [[onepay], [onepay, onepay], [onepay, "rewards-card:t-mobile-visa"], [paypal, onepay, "rewards-card:t-mobile-visa"]]) {
      const verdict = two({ cohort, eligible: cohort.length });
      expect(verdict.counted, JSON.stringify(cohort)).toBe(false);
      expect(verdict.failures, JSON.stringify(cohort)).toEqual(expect.arrayContaining(["e3-scope"]));
    }
    const ten = two({ cohort: COHORT, eligible: 10 });
    expect(ten.counted).toBe(false);
    expect(ten.failures).toEqual(expect.arrayContaining(["e3-scope"]));
  });

  it("refuses a floor below the whole scope or above it, and a ten-record allocation for a two-record day", () => {
    expect(() => two({}, { rest: { allocation: { ...twoAllocation, eligibleRecordCoverageFloor: 3 } } })).toThrow(/ELIGIBLE_COVERAGE_FLOOR_REQUIRED/);
    const tenAllocation = two({}, { rest: { allocation: { ...allocation, scopedDayGrant: 4, anchorDayGrant: 4 } } });
    expect(tenAllocation.counted).toBe(false);
    expect(tenAllocation.failures).toEqual(expect.arrayContaining(["e3-scope"]));
  });

  it("does not meter the ten-record scope's starts as this scope's, nor this scope's as the ten-record scope's", () => {
    const crossed = two({}, { ledger: { scopedPrefix: SCOPED_CAMPAIGN_PREFIX } });
    expect(crossed.counted).toBe(false);
    expect(crossed.failures).toEqual(expect.arrayContaining(["e2-growth"]));
    const reverse = evaluate({ ledgerPath: ledgerFile({ scopedPrefix: TWO.campaignPrefix, groups: 2 }) });
    expect(reverse.counted).toBe(false);
    expect(reverse.failures).toEqual(expect.arrayContaining(["e2-growth"]));
  });
});

describe("acquisition accounting is read from the ledger, not from the receipt", () => {
  it("refuses a day whose scoped or anchor spend exceeded its own grant", () => {
    expect(evaluate({ ledger: { scoped: 21, anchor: 10 } }).failures).toContain("e2-growth");
    expect(evaluate({ ledger: { scoped: 10, anchor: 21 } }).failures).toContain("e2-growth");
    expect(evaluate({ ledger: { scoped: 20, anchor: 20 } }).failures).not.toContain("e2-growth");
  });

  it("refuses a day that observed nothing", () => {
    // A receipt reporting a zero delta used to pass; a cycle that fetched nothing observed
    // nothing.
    expect(evaluate({ ledger: { scoped: 0, anchor: 10 } }).failures).toContain("e2-growth");
  });

  it("counts only request starts, not any other ledger row", () => {
    // Ten browser-second rows are not ten fetches. This previously counted as a full day.
    const verdict = evaluate({ ledger: { scoped: 0, anchor: 10, browserRows: 10 } });
    expect(verdict.scopedStarts).toBe(0);
    expect(verdict.failures).toContain("e2-growth");
  });

  it("refuses appended rows belonging to neither campaign", () => {
    expect(evaluate({ ledger: { scoped: 10, anchor: 10, foreign: 1 } }).failures).toContain("e2-growth");
  });

  it("counts the two campaigns separately rather than as one line delta", () => {
    const verdict = evaluate({ ledger: { scoped: 12, anchor: 10 } });
    expect(verdict).toMatchObject({ scopedStarts: 12, anchorStarts: 10, appendedStarts: 22 });
  });

  it("refuses when the ledger on disk no longer opens with the retained prefix", () => {
    const rewritten = Buffer.from(retainedRows.map((row, index) =>
      JSON.stringify(index === 0 ? { ...row, campaign: "rewritten" } : row) + "\n").join(""));
    const verdict = evaluate({ ledger: { prefix: rewritten } });
    expect(verdict.failures).toContain("e2-prefix");
    expect(verdict.counted).toBe(false);
  });

  it("is not satisfiable by a receipt that reports its own before-hash", () => {
    // The receipt's ledger block is ignored entirely: a lying receipt against a good ledger
    // still passes, and an honest receipt against a rewritten ledger still fails.
    const lying = receipt();
    lying.ledger = { before: { path: "/l", lines: 0, sha256: sha("invented") },
      after: { path: "/l", lines: 0, sha256: sha("invented") }, appended: 0 };
    expect(evaluateCountedCycle({ receipt: lying, allocation, ledgerPath: ledgerFile(),
      ledgerPrefixSha256: PREFIX, workerStatus: worker, tick }).failures).not.toContain("e2-prefix");
  });
});

describe("the backend and notice halves are observed, not assumed", () => {
  it("refuses when the Worker did not accept exactly one report, or raised an incident", () => {
    expect(evaluate({ workerStatus: null }).failures).toContain("e4");
    expect(evaluate({ workerStatus: { reportStatus: "COMPLETED", acceptedReports: 2, incident: false } }).failures).toContain("e4");
    expect(evaluate({ workerStatus: { reportStatus: "COMPLETED", acceptedReports: 1, incident: true } }).failures).toContain("e4");
    expect(evaluate({ workerStatus: { reportStatus: "INCOMPLETE", acceptedReports: 1, incident: false } }).failures).toContain("e4");
  });

  it("requires silence on a clean day and exactly one notice otherwise", () => {
    expect(evaluate({ receipt: { notification: { status: "PUBLISHED",
      messages: [{ status: "PUBLISHED", occurrence: "daily:2026-09-22" }] } } }).failures).toContain("e6");
    const failed = evaluate({ receipt: { status: "FAILED", notification: { status: "QUIET", messages: [] } } });
    expect(failed.failures).toEqual(expect.arrayContaining(["e1", "e6"]));
  });

  it("does not punish a clean day for a notice about an earlier day", () => {
    // Settling yesterday's leftover publishes a notice keyed to yesterday's occurrence. That is
    // correct behaviour and must not make today uncountable.
    const verdict = evaluate({ receipt: { notification: { status: "PUBLISHED",
      messages: [{ status: "PUBLISHED", occurrence: "daily:2026-09-21" }] } } });
    expect(verdict.failures).not.toContain("e6");
    expect(verdict.counted).toBe(true);
  });

  it("refuses a day the monitoring tick did not observe", () => {
    expect(evaluate({ tick: null }).failures).toContain("e7");
    expect(evaluate({ tick: { observed: false } }).failures).toContain("e7");
  });
});

describe("the programme roll-up", () => {
  const counted = (date) => ({ verdict: evaluate({ receipt: { occurrenceId: "daily:" + date } }) });
  const notCounted = (date) => ({ verdict: evaluate({ receipt: { occurrenceId: "daily:" + date, eligible: 0 } }) });

  it("counts only days whose verdict counted", () => {
    const summary = summariseCountedCycles([
      counted("2026-09-22"), notCounted("2026-09-23"), counted("2026-09-24"),
    ]);
    expect(summary).toMatchObject({ observedDays: 3, countedDays: 2, complete: false, required: 7 });
    expect(summary.countedCivilDates).toEqual(["2026-09-22", "2026-09-24"]);
    expect(summary.notCounted).toEqual([{ civilDate: "2026-09-23", failures: ["e3-coverage"] }]);
  });

  it("completes only at the required number of counted days", () => {
    const days = Array.from({ length: 7 }, (_item, index) => counted(`2026-09-${22 + index}`));
    expect(summariseCountedCycles(days).complete).toBe(true);
    expect(summariseCountedCycles(days.slice(0, 6)).complete).toBe(false);
  });

  it("refuses one verdict replayed as seven days", () => {
    // The verdict now identifies its own occurrence, and the roll-up dedupes on that and on the
    // verdict hash rather than on a label the caller supplies. Replay was previously accepted.
    const one = counted("2026-09-22");
    expect(() => summariseCountedCycles(Array.from({ length: 7 }, () => one)))
      .toThrow(/DUPLICATE_VERDICT/);
  });

  it("refuses a caller label that disagrees with the verdict's own day", () => {
    expect(() => summariseCountedCycles([{ civilDate: "2026-09-30", verdict: counted("2026-09-22").verdict }]))
      .toThrow(/VERDICT_CIVIL_DATE_MISMATCH/);
  });

  it("refuses the identical verdict presented twice", () => {
    const one = counted("2026-09-22");
    expect(() => summariseCountedCycles([one, one])).toThrow(/DUPLICATE_VERDICT/);
  });
});

describe("the verdict is about a specific day and anchor", () => {
  it("binds the occurrence, its civil date and the anchor it compiled against", () => {
    const verdict = evaluate();
    expect(verdict).toMatchObject({ occurrence: "daily:2026-09-22", civilDate: "2026-09-22" });
    expect(verdict.anchor.nativeBridgeHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("gives two different days different verdict hashes", () => {
    expect(evaluate({ receipt: { occurrenceId: "daily:2026-09-22" } }).verdictHash)
      .not.toBe(evaluate({ receipt: { occurrenceId: "daily:2026-09-23" } }).verdictHash);
  });

  it("refuses a receipt whose occurrence carries no civil date", () => {
    expect(() => evaluate({ receipt: { occurrenceId: "daily" } })).toThrow(/OCCURRENCE_CIVIL_DATE_REQUIRED/);
  });
});

describe("the anchor half is a rolling window, not a civil day", () => {
  const anchorReceipt = (overrides = {}) => ({
    type: "scoped-pilot-anchor-build-receipt",
    releaseId: "pilot-anchor-1",
    receiptBridgeBundleCanonicalHash: sha("bridge"),
    acquisition: { campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10 },
    evidenceUsableUntil: "2026-09-23T06:00:00.000Z",
    ...overrides,
  });

  it("accepts an anchor renewed inside this cycle's own window", () => {
    expect(evaluate({ ledger: { scoped: 10, anchor: 10 } }).failures).not.toContain("e2-anchor");
  });

  it("accepts an anchor renewed earlier, on its own metered receipt", () => {
    // The evening-before renewal is the normal case; requiring anchor starts inside the cycle's
    // window would refuse a correct day.
    const verdict = evaluate({ ledger: { scoped: 10, anchor: 0 }, anchorReceipt: anchorReceipt() });
    expect(verdict.failures).not.toContain("e2-anchor");
    expect(verdict.counted).toBe(true);
  });

  it("refuses an anchor with no starts and no receipt", () => {
    expect(evaluate({ ledger: { scoped: 10, anchor: 0 } }).failures).toContain("e2-anchor");
  });

  it("refuses an anchor receipt that shows no metering", () => {
    expect(evaluate({ ledger: { scoped: 10, anchor: 0 },
      anchorReceipt: anchorReceipt({ acquisition: { campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 0 } }) })
      .failures).toContain("e2-anchor");
    expect(evaluate({ ledger: { scoped: 10, anchor: 0 }, anchorReceipt: anchorReceipt({ acquisition: null }) })
      .failures).toContain("e2-anchor");
  });

  it("refuses an anchor whose evidence had already expired by the run", () => {
    expect(evaluate({ ledger: { scoped: 10, anchor: 0 },
      anchorReceipt: anchorReceipt({ evidenceUsableUntil: "2026-09-22T12:00:00.000Z" }) })
      .failures).toContain("e2-anchor");
  });

  it("refuses a receipt for some other anchor than the one the day compiled against", () => {
    // A metered, live receipt still proves nothing unless it names this day's release and bridge.
    expect(evaluate({ ledger: { scoped: 10, anchor: 0 },
      anchorReceipt: anchorReceipt({ releaseId: "pilot-anchor-from-another-day" }) })
      .failures).toContain("e2-anchor");
    expect(evaluate({ ledger: { scoped: 10, anchor: 0 },
      anchorReceipt: anchorReceipt({ receiptBridgeBundleCanonicalHash: sha("a different bridge") }) })
      .failures).toContain("e2-anchor");
    expect(evaluate({ ledger: { scoped: 10, anchor: 0 }, anchorReceipt: { evidenceUsableUntil: "2099-01-01T00:00:00.000Z",
      acquisition: { campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10 } } }).failures).toContain("e2-anchor");
  });
});

describe("a carried verdict hash is not evidence", () => {
  it("refuses seven copies of one day relabelled as seven days", () => {
    // The civil date is derived from the occurrence, so editing the label and recomputing the
    // hash no longer buys a second day. This exact set passed before the derivation.
    const base = evaluate();
    const relabelled = Array.from({ length: 7 }, (_item, index) => {
      const verdict = { ...base, civilDate: `2026-09-${22 + index}` };
      delete verdict.verdictHash;
      return { verdict: { ...verdict, verdictHash: countedCycleVerdictHash(verdict) } };
    });
    expect(() => summariseCountedCycles(relabelled)).toThrow(/VERDICT_CIVIL_DATE_MISMATCH/);
  });

  it("refuses a criteria row whose stated reasoning was rewritten", () => {
    const verdict = { ...evaluate() };
    verdict.criteria = verdict.criteria.map((entry) => ({ ...entry, observed: "looked fine to me" }));
    expect(() => summariseCountedCycles([{ verdict }])).toThrow(/VERDICT_HASH_MISMATCH/);
  });

  it("refuses a verdict whose fields were edited after it was produced", () => {
    // The day is left alone so this targets the hash check rather than the date derivation.
    const verdict = { ...evaluate({ receipt: { eligible: 0 } }) };
    verdict.counted = true;
    verdict.failures = [];
    verdict.eligibleRecordCount = 10;
    expect(() => summariseCountedCycles([{ verdict }])).toThrow(/VERDICT_HASH_MISMATCH/);
  });

  it("recomputes the same hash for an untouched verdict", () => {
    const verdict = evaluate();
    expect(countedCycleVerdictHash(verdict)).toBe(verdict.verdictHash);
  });
});

describe("a contested civil day counts for nobody, and says so", () => {
  it("reports the conflict rather than discarding the whole summary", () => {
    const first = evaluate({ receipt: { occurrenceId: "daily:2026-09-22" } });
    const second = evaluate({ receipt: { occurrenceId: "daily:2026-09-22", eligible: 3 } });
    // Two different verdicts for one day: a re-run, or a settled leftover.
    const summary = summariseCountedCycles([{ verdict: first }, { verdict: second },
      { verdict: evaluate({ receipt: { occurrenceId: "daily:2026-09-23" } }) }]);
    expect(summary.conflictedCivilDates).toEqual(["2026-09-22"]);
    expect(summary.countedCivilDates).toEqual(["2026-09-23"]);
    expect(summary.observedDays).toBe(2);
  });
});
