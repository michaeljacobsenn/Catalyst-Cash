// The operating loop, composed from the real parts rather than from equivalents: the real
// calendar owner decides which occurrence is due, the real scoped-occurrence state machine
// claims and reports it, the real Worker route and SQL accept the report, the real monitor
// decides an occurrence is missing at the 09:30 deadline, and the real production dispatcher
// notifies. Only two things are injected, and both are provider edges: the Discord webhook
// and the Resend HTTP call. Nothing here reaches the network, installs a timer, activates a
// selection or issues authority.
//
// What this file does NOT cover, deliberately, because it is covered where the real thing
// lives: the generated selector and the exact tuple binding are proven inside the exact
// harness (freshness-exact-tuple-entry.node-test.mjs), and the Mac outbox's own provider
// lifecycle is proven in freshness-production-notification.test.mjs.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimCalendar, completeCalendar, initializeCalendar, latestCalendarOccurrence } from "./freshness-calendar-owner.mjs";
import { reserveBudget, settleReservation } from "./freshness-budget-ledger.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence, runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { scopedOccurrenceDeadline } from "../worker/src/routes/catalogControlScopedNotice.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const cleanups = [];
// 2026-03-08 is the spring-forward day: the occurrence is due at 09:00 EDT, which is
// 13:00Z, and its deadline is 13:30Z. Running the whole loop on a transition day is the
// point — an hour of drift here would put the deadline on the wrong side of the run.
const CIVIL = "2026-03-08";
const OCCURRENCE = `daily:${CIVIL}`;
const DUE = scopedOccurrenceDeadline(CIVIL).dueAt;
const DEADLINE = scopedOccurrenceDeadline(CIVIL).deadlineAt;
const RAN_AT = "2026-03-08T14:05:00.000Z";
const INSTALLED = "2026-03-07T12:00:00.000Z";
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const selectionHash = "a".repeat(64);
const cohortHash = crypto.createHash("sha256").update(JSON.stringify(cohort)).digest("hex");

function allocationFor({ futurePilotStarts = 20, validUntil = "2026-03-09T00:00:00.000Z", root }) {
  const allocation = {
    schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "loop-allocation",
    appSnapshotCommit: "b".repeat(40), manifestDigest: "c".repeat(64), runtimeRootHash: "d".repeat(64),
    selectionHash, sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64),
    ledgerPath: path.join(root, "allocation-ledger.jsonl"), ledgerPrefixSha256: "1".repeat(64),
    ledgerPrefixRecords: 431, ledgerPrefixStarts: 431, globalConsumedStarts: 431,
    pilotConsumedStarts: 1, groupConsumedStarts: [1, ...Array(9).fill(0)], futurePilotStarts,
    futureGroupStarts: Array(10).fill(Math.max(0, Math.floor(futurePilotStarts / 10))),
    choiceARemainingStarts: 118, reserveStarts: 31, globalCeiling: 600,
  };
  return { ...allocation, id: "loop-authority", epoch: 1, cohortHash, validFrom: "2026-03-08T00:00:00.000Z", validUntil, allocation };
}

function fixture({ now = RAN_AT, ...options } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "unattended-loop-")));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  // Installed the day before. A calendar created after an occurrence was due reports
  // NOT_DUE for it, which is correct and is why installation time matters to the loop.
  initializeCalendar(root, { owner: "loop-owner", now: INSTALLED });
  initializeScopedOccurrenceState(root, { owner: "loop-owner", now: INSTALLED });
  // The real 431/600 prefix, spent and settled the way the ledger records it, so an
  // allocation question in this file is answered by the same accounting as everywhere else.
  const budgetPath = path.join(root, "budget.json");
  fs.writeFileSync(budgetPath, JSON.stringify({ schemaVersion: 2, spent: 0, reservations: [] }));
  const prior = reserveBudget({ directory: root, runnerId: "loop-owner", requestId: "loop-preserved-431", estimate: 431, limit: 600, now: Date.parse(INSTALLED) });
  settleReservation({ directory: root, token: prior.token, actualCost: 431, now: Date.parse(INSTALLED) });
  const authority = allocationFor({ root, ...options });
  const input = { root, owner: "loop-owner", epoch: 1, now, authority, assignment: { selectionHash, stageRoot: root, cohort } };
  const worker = createScopedWorkerPipeline({
    context: { occurrence: OCCURRENCE, owner: input.owner, selectionHash, cohortHash },
    authority: { authorityId: authority.id, authorityEpoch: authority.epoch },
    pilot: { selectedRecords: cohort.map((recordId) => ({ recordId })) },
  });
  cleanups.push(() => worker.close());
  return { root, budgetPath, input, worker };
}

// A compiler projection shaped like the real one. `debt` is the honest withheld outcome: a
// record the run could not establish, carried into the report rather than dropped from it.
function compiled(claim, { eligible = 10 } = {}) {
  return {
    code: 0,
    accounting: { eligibleRecordCount: eligible },
    nativeOutcomes: cohort.map((recordId, n) => ({ recordId, runtimeBindingPrepared: n < eligible, reasonCodes: n < eligible ? [] : ["POLICY_DEBT"] })),
    reportCapability: {
      type: "private-scoped-report-projection", publicationAuthorization: false,
      occurrence: {
        occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner, ownerEpoch: claim.ownerEpoch,
        selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch, cohortHash: claim.authority.cohortHash,
        authorityHash: "9".repeat(64),
      },
    },
  };
}

async function runOccurrence(f, { eligible = 10, at = RAN_AT } = {}) {
  return runScopedOccurrence({
    ...f.input, now: at, completedAt: at, report: f.worker.reportScoped,
    execute: async (_root, claim, retain) => { const result = compiled(claim, { eligible }); retain(result); return result; },
  });
}

afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

describe("the occurrence the loop is about", () => {
  it("agrees on one 09:00 New York occurrence across the calendar and the Worker deadline", () => {
    // The Mac decides which occurrence is due; the Worker decides when its absence is an
    // incident. If these disagreed by an hour on a DST day the loop would alert on a run
    // that had not yet missed its window.
    expect(latestCalendarOccurrence(RAN_AT)).toMatchObject({ id: OCCURRENCE, civilDate: CIVIL, dueAt: DUE, timeZone: "America/New_York" });
    expect(Date.parse(DEADLINE) - Date.parse(DUE)).toBe(30 * 60_000);
    expect(Date.parse(RAN_AT)).toBeGreaterThan(Date.parse(DEADLINE));
  });
});

describe("1. a normal 09:00 occurrence", () => {
  it("runs, reports COMPLETED, raises no incident and sends nothing", async () => {
    const f = fixture();
    const outcome = await runOccurrence(f);
    expect(outcome.status).toBe("COMPLETED");
    const stored = await f.worker.status();
    expect(stored.report.status).toBe("COMPLETED");
    expect(stored.incident).toBeNull();
    expect(stored.outbox).toBeNull();
    const notices = await f.worker.dispatchNotices();
    expect(notices.ok).toBe(true);
    expect(notices.dispatched).toHaveLength(0);
    expect(f.worker.webhookPosts).toHaveLength(0);
  });
});

describe("2. the Mac is unavailable at the scheduled time", () => {
  it("records MISSING at the 09:30 deadline and notifies exactly once, with the occurrence named", async () => {
    const f = fixture();
    // Nothing ran. The Mac has produced nothing, so there is nothing local to send.
    const observed = await f.worker.monitor();
    expect(observed.ok).toBe(true);
    expect(observed.observations).toContainEqual({ occurrence: OCCURRENCE, missing: true, inserted: true });
    const notices = await f.worker.dispatchNotices();
    expect(notices.dispatched).toMatchObject([{ occurrence: OCCURRENCE, incident: "MISSING", status: "sent" }]);
    expect(f.worker.webhookPosts).toHaveLength(1);
    expect(f.worker.webhookPosts[0]).toContain(OCCURRENCE);
    // The notice carries the occurrence identity. The 27 h liveness dead-man does not, and
    // this is the assertion that keeps one from being read as the other.
    expect(notices.contract.substitutable).toBe(false);
    expect(notices.contract.occurrenceDeadline.at).toBe("09:30");
    expect(notices.contract.watcherLiveness.staleHours).toBe(27);
  });

  it("does not alert again on later ticks while the Mac stays down", async () => {
    const f = fixture();
    await f.worker.monitor();
    for (const at of ["2026-03-08T14:31:00.000Z", "2026-03-08T18:31:00.000Z", "2026-03-09T14:31:00.000Z"]) {
      await f.worker.monitor();
      await f.worker.dispatchNotices(at);
    }
    expect(f.worker.webhookPosts).toHaveLength(1);
  });

  it("says plainly that the email preference is not what the default channel satisfies", async () => {
    const f = fixture();
    await f.worker.monitor();
    const notices = await f.worker.dispatchNotices();
    expect(notices.channel).toBe("alert");
    expect(notices.preference).toMatchObject({ requested: "email", satisfied: false });
  });
});

describe("3. one catch-up after availability returns", () => {
  it("claims the missed occurrence exactly once and never a second time", () => {
    const f = fixture();
    const claim = claimCalendar(f.root, { owner: "loop-owner", epoch: 1, now: RAN_AT, online: true, awake: true,
      authority: { mode: "SIMULATED", id: "loop-sim", issuedAt: "2026-03-08T14:00:00.000Z", expiresAt: "2026-03-08T14:20:00.000Z" },
      budgetPath: f.budgetPath });
    expect(claim.status).toBe("SIMULATED_DISPATCH");
    expect(claim.occurrence).toBe(OCCURRENCE);
    const wake = (now, id) => claimCalendar(f.root, { owner: "loop-owner", epoch: 1, now, online: true, awake: true,
      authority: { mode: "SIMULATED", id, issuedAt: new Date(Date.parse(now) - 60_000).toISOString(), expiresAt: new Date(Date.parse(now) + 900_000).toISOString() },
      budgetPath: f.budgetPath });
    // A second wake while the first claim is unresolved does not start anything.
    expect(wake("2026-03-08T16:00:00.000Z", "loop-sim-2")).toMatchObject({ status: "RECONCILIATION_REQUIRED", occurrence: OCCURRENCE, dispatched: 0 });
    completeCalendar(f.root, { owner: "loop-owner", epoch: 1, now: "2026-03-08T14:10:00.000Z", occurrence: OCCURRENCE, claimToken: claim.claim.token, outcome: "SIMULATED_FAILED" });
    // And once it is resolved, a later wake on the same civil day resolves to the SAME
    // occurrence and returns its recorded status rather than claiming it again.
    expect(wake("2026-03-08T20:00:00.000Z", "loop-sim-3")).toMatchObject({ status: "SIMULATED_FAILED", occurrence: OCCURRENCE, dispatched: 0 });
    // The next civil day is a different occurrence: catch-up is once per day, not a backlog.
    expect(latestCalendarOccurrence("2026-03-09T14:05:00.000Z").id).toBe("daily:2026-03-09");
  });

  it("closes the incident with one combined notice when the missed-run notice never went out", async () => {
    const f = fixture();
    await f.worker.monitor();
    // The catch-up run reports before anyone dispatched the missed-run notice.
    expect((await runOccurrence(f)).status).toBe("COMPLETED");
    expect((await f.worker.status()).incident.status).toBe("LATE_COMPLETED");
    const notices = await f.worker.dispatchNotices();
    expect(notices.resolutions).toMatchObject([{ occurrence: OCCURRENCE, state: "SUPERSEDED", notified: true, closed: true }]);
    expect(f.worker.webhookPosts).toHaveLength(1);
    expect(f.worker.webhookPosts[0]).toContain("MISSED THEN RECOVERED");
    // Nothing is left owed. Before this dispatcher existed, this row stayed pending forever.
    expect(f.worker.outboxRows().every((row) => row.status === "sent")).toBe(true);
    expect((await f.worker.status()).resolution).toMatchObject({ notice_state: "SUPERSEDED" });
  });

  it("follows an already-delivered missed-run notice with exactly one recovery notice", async () => {
    const f = fixture();
    await f.worker.monitor();
    await f.worker.dispatchNotices();
    expect(f.worker.webhookPosts).toHaveLength(1);
    await runOccurrence(f);
    await f.worker.dispatchNotices("2026-03-08T15:00:00.000Z");
    expect(f.worker.webhookPosts).toHaveLength(2);
    expect(f.worker.webhookPosts[1]).toContain("RECOVERED");
    await f.worker.dispatchNotices("2026-03-09T15:00:00.000Z");
    expect(f.worker.webhookPosts).toHaveLength(2);
    expect(f.worker.resolutions()).toHaveLength(1);
  });
});

describe("4. duplicate invocation and concurrent ownership", () => {
  it("runs the occurrence once when two invocations overlap", async () => {
    const f = fixture();
    const results = await Promise.allSettled([runOccurrence(f), runOccurrence(f)]);
    const completed = results.filter((row) => row.status === "fulfilled" && row.value.status === "COMPLETED");
    expect(completed).toHaveLength(1);
    expect(f.worker.submissions).toHaveLength(1);
  });

  it("refuses a second owner and a stale epoch rather than taking the occurrence over", async () => {
    const f = fixture();
    await expect(runScopedOccurrence({ ...f.input, owner: "other-owner", report: f.worker.reportScoped, execute: async () => compiled({}) }))
      .rejects.toThrow(/STALE_SCOPED_OWNER|STALE_CALENDAR_OWNER|INVALID_SCOPED_OWNER/);
    await expect(runScopedOccurrence({ ...f.input, epoch: 2, report: f.worker.reportScoped, execute: async () => compiled({}) }))
      .rejects.toThrow(/STALE_SCOPED_OWNER|STALE_CALENDAR_OWNER/);
    expect(f.worker.submissions).toHaveLength(0);
  });

  it("replays a completed occurrence without reporting or charging it again", async () => {
    const f = fixture();
    expect((await runOccurrence(f)).status).toBe("COMPLETED");
    // A replay is not an error — a scheduler that fires twice must be harmless — but it
    // must not produce a second report, because the Worker would see a second occurrence.
    expect((await runOccurrence(f)).status).toBe("COMPLETED");
    expect(f.worker.submissions).toHaveLength(1);
  });
});

describe("5. interruption and restart", () => {
  it("leaves the report pending when the run dies after executing, and refuses to advance until it is reconciled", async () => {
    const f = fixture();
    const failing = vi.fn(async () => { throw new Error("network partition during report"); });
    const interrupted = await runScopedOccurrence({
      ...f.input, report: failing,
      execute: async (_root, claim, retain) => { const result = compiled(claim); retain(result); return result; },
    });
    // The execution happened; only the report did not. That distinction is the whole point:
    // the run is not lost, and it is not counted as delivered either.
    expect(interrupted.status).toBe("REPORT_PENDING");
    expect(JSON.stringify(scopedOccurrenceStatus(f.root))).toContain("REPORT_PENDING");
    // A restart must not simply run again: the previous attempt may have reached the Worker.
    expect((await runOccurrence(f)).status).toBe("REPORT_PENDING");
    expect(f.worker.submissions).toHaveLength(0);
  });

  it("reconciles the pending report exactly once and then stands", async () => {
    const f = fixture();
    expect((await runScopedOccurrence({
      ...f.input, report: async () => { throw new Error("interrupted"); },
      execute: async (_root, claim, retain) => { const result = compiled(claim); retain(result); return result; },
    })).status).toBe("REPORT_PENDING");
    // Reconciliation asks the Worker what it actually holds before deciding to re-report;
    // that query is the whole reason a restart cannot duplicate a report.
    const reconciled = await reconcileScopedOccurrence({ root: f.root, owner: "loop-owner", epoch: 1,
      now: "2026-03-08T14:20:00.000Z", occurrence: OCCURRENCE, report: f.worker.reportScoped, status: f.worker.status });
    expect(reconciled.status).toBe("COMPLETED");
    expect(f.worker.submissions).toHaveLength(1);
    expect((await f.worker.status()).report.status).toBe("COMPLETED");
  });
});

describe("6. source failure and honest withheld debt", () => {
  it("carries the debt into the report instead of shrinking the cohort to what succeeded", async () => {
    const f = fixture();
    const outcome = await runOccurrence(f, { eligible: 6 });
    expect(outcome.status).toBe("COMPLETED");
    const submitted = f.worker.submissions[0];
    // The denominator and the cohort never move. Four records are reported as debt.
    expect(submitted.denominator).toBe(339);
    expect(submitted.outcomes).toHaveLength(10);
    expect(submitted.outcomes.filter((row) => row.status === "debt")).toHaveLength(4);
    expect(submitted.outcomes.filter((row) => row.status === "eligible")).toHaveLength(6);
    expect(submitted.outcomes.every((row) => row.evidenceHash)).toBe(true);
  });
});

describe("7. an ambiguous notification never becomes a second one", () => {
  it("holds UNKNOWN, escalates on its own clock and reconciles without re-sending", async () => {
    const f = fixture();
    await f.worker.monitor();
    const send = vi.fn(async () => ({ kind: "UNKNOWN" }));
    let answer = { kind: "UNKNOWN" };
    const lane = { mode: "ALERT_OUTBOX", send, reconcile: vi.fn(async () => answer) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
    const dispatch = async (at) => (await import("../worker/src/routes/catalogControlScopedNotice.js"))
      .dispatchScopedOccurrenceNotices(f.worker.env, { now: new Date(at), transports, standing: f.worker.standing });
    expect((await dispatch("2026-03-08T14:31:00.000Z")).dispatched[0].status).toBe("unknown");
    expect((await dispatch("2026-03-09T14:32:00.000Z")).reconciled[0].status).toBe("needs_attention");
    answer = { kind: "ACCEPTED", providerId: `scoped-occurrence:${OCCURRENCE}` };
    expect((await dispatch("2026-03-09T14:33:00.000Z")).reconciled[0].status).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
    expect(f.worker.webhookPosts).toHaveLength(0);
  });
});

describe("8. an exhausted allocation or an expired authority refuses safely", () => {
  it("refuses to run with no starts left, and reports nothing", async () => {
    const f = fixture({ futurePilotStarts: 0 });
    await expect(runOccurrence(f)).rejects.toThrow();
    expect(f.worker.submissions).toHaveLength(0);
    expect((await f.worker.status()).report).toBeNull();
  });

  it("refuses to run under an authority whose window has closed", async () => {
    const f = fixture({ validUntil: "2026-03-08T01:00:00.000Z" });
    await expect(runOccurrence(f)).rejects.toThrow();
    expect(f.worker.submissions).toHaveLength(0);
  });

  it("leaves the accounting untouched on every refusal", async () => {
    const f = fixture({ futurePilotStarts: 0 });
    // The budget ledger is the file that actually exists and actually records consumption;
    // comparing a path nothing ever creates would have passed against any implementation.
    const before = fs.readFileSync(f.budgetPath);
    expect(JSON.parse(before).spent).toBe(431);
    await expect(runOccurrence(f)).rejects.toThrow();
    expect(fs.readFileSync(f.budgetPath)).toEqual(before);
    expect(JSON.parse(fs.readFileSync(f.budgetPath, "utf8")).spent).toBe(431);
  });
});

describe("9. nothing here is operational", () => {
  it("installs no timer, activates nothing and reaches no network", async () => {
    const f = fixture();
    // The real proof that nothing dials out: replace the ambient fetch with one that throws,
    // and run the whole loop against it. `worker.requests` alone would have held even if the
    // dispatcher had reached globalThis.fetch, because only the Resend fixture populates it.
    const ambient = globalThis.fetch;
    const reached = [];
    globalThis.fetch = (...args) => { reached.push(args[0]); throw new Error("NETWORK_REACHED"); };
    try {
      await runOccurrence(f);
      await f.worker.monitor();
      const notices = await f.worker.dispatchNotices();
      expect(notices.ok).toBe(true);
    } finally {
      globalThis.fetch = ambient;
    }
    expect(reached).toEqual([]);
    expect(f.worker.requests).toHaveLength(0);
    // Every entry in the root is durable local state; none of it is a loaded agent.
    expect(fs.readdirSync(f.root).some((name) => name.endsWith(".plist"))).toBe(false);
    expect((await f.worker.status()).report.status).toBe("COMPLETED");
  });
});
