import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogControlScopedNoticeInternals,
  createAlertLaneTransport,
  dispatchScopedOccurrenceNotices,
  scopedMonitoringContract,
  scopedOccurrenceDeadline,
  selectScopedNoticeTransport,
} from "./catalogControlScopedNotice.js";
import { runCatalogControlScheduled } from "./catalogControlScheduled.js";
import { flushCatalogControlAlerts } from "./catalogControlAlerts.js";

const ASSIGNMENT = "a".repeat(64);
const OCCURRENCE = "daily:2026-09-20";
const NOW = new Date("2026-09-20T13:30:00.000Z");
const open = [];

function database() {
  const sql = new DatabaseSync(":memory:");
  open.push(sql);
  for (const name of [
    "0029_catalog_control_heartbeats.sql",
    "0035_catalog_control_scoped_occurrences.sql",
    "0036_catalog_control_scoped_outbox_delivery.sql",
    "0037_catalog_control_scoped_occurrence_resolutions.sql",
  ]) sql.exec(readFileSync(new URL(`../../migrations/${name}`, import.meta.url), "utf8"));
  const db = {
    prepare(query) {
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async first() { return sql.prepare(query).get(...args) ?? null; },
        async all() { return { results: sql.prepare(query).all(...args) }; },
        async run() { return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; },
      };
      return statement;
    },
  };
  return { sql, db };
}

// A MISSING incident exactly as `observeMissing` writes it, plus its owed notice.
function seedMissing(sql, occurrence = OCCURRENCE, status = "MISSING") {
  sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, ?, ?, ?)")
    .run(ASSIGNMENT, occurrence, status, NOW.toISOString(), NOW.toISOString());
  sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)")
    .run(ASSIGNMENT, occurrence, `SCOPED OCCURRENCE INCOMPLETE: ${occurrence}.`, NOW.toISOString());
}

function outboxRow(sql, occurrence = OCCURRENCE) {
  return sql.prepare("SELECT * FROM catalog_control_scoped_occurrence_outbox WHERE occurrence = ?").get(occurrence);
}
function resolutionRow(sql, occurrence = OCCURRENCE) {
  return sql.prepare("SELECT * FROM catalog_control_scoped_occurrence_resolutions WHERE occurrence = ?").get(occurrence);
}
function alertRow(sql) {
  return sql.prepare("SELECT fingerprint, status, sent_at FROM catalog_control_alert_outbox").get();
}
function alertRows(sql) {
  return sql.prepare("SELECT fingerprint, status, message FROM catalog_control_alert_outbox ORDER BY fingerprint").all();
}

// A webhook that always accepts, so the alert lane reaches `sent` in one pass.
function webhook(responses = []) {
  const calls = [];
  const impl = vi.fn(async (url, init) => {
    calls.push(JSON.parse(init.body).content);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response("", { status: next ?? 200 });
  });
  return { impl, calls };
}

function environment(sql, db, extra = {}) {
  return {
    DB: db,
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://discord.com/api/webhooks/1/token",
    ...extra,
  };
}

const standing = { assignmentIdentity: ASSIGNMENT };

afterEach(() => open.splice(0).forEach((sql) => sql.close()));

describe("scoped-occurrence deadline", () => {
  it("is 09:00/09:30 civil New York and moves with daylight saving", () => {
    expect(scopedOccurrenceDeadline("2026-01-15")).toMatchObject({ dueAt: "2026-01-15T14:00:00.000Z", deadlineAt: "2026-01-15T14:30:00.000Z", utcOffsetMinutes: -300 });
    expect(scopedOccurrenceDeadline("2026-07-15")).toMatchObject({ dueAt: "2026-07-15T13:00:00.000Z", deadlineAt: "2026-07-15T13:30:00.000Z", utcOffsetMinutes: -240 });
    // Transition days: 09:00 is after the 02:00 shift on both, so each takes the NEW offset.
    expect(scopedOccurrenceDeadline("2026-03-08").utcOffsetMinutes).toBe(-240);
    expect(scopedOccurrenceDeadline("2026-03-07").utcOffsetMinutes).toBe(-300);
    expect(scopedOccurrenceDeadline("2026-11-01").utcOffsetMinutes).toBe(-300);
    expect(scopedOccurrenceDeadline("2026-10-31").utcOffsetMinutes).toBe(-240);
    expect(() => scopedOccurrenceDeadline("2026-9-1")).toThrow("SCOPED_OCCURRENCE_CIVIL_DATE_REQUIRED");
  });

  it("keeps the occurrence deadline and the watcher dead-man as two separate clocks", () => {
    const contract = scopedMonitoringContract({ CATALOG_CONTROL_STALE_HOURS: "27" });
    expect(contract.occurrenceDeadline).toMatchObject({ at: "09:30", timeZone: "America/New_York", carriesOccurrence: true });
    expect(contract.watcherLiveness).toMatchObject({ staleHours: 27, carriesOccurrence: false });
    expect(contract.substitutable).toBe(false);
    expect(scopedMonitoringContract({}).watcherLiveness.staleHours).toBe(27);
  });
});

describe("channel selection", () => {
  it("defaults to the alert lane and says the email preference is not met", () => {
    const { sql, db } = database();
    const selected = selectScopedNoticeTransport(environment(sql, db), { now: NOW });
    expect(selected.channel).toBe("alert");
    expect(selected.preference).toEqual({ requested: "email", satisfied: false, reason: "channel_alert_selected" });
    expect(selected.missing.mode).toBe("ALERT_OUTBOX");
  });

  it("fails closed to the alert lane when email is chosen without a credential", () => {
    const { sql, db } = database();
    const selected = selectScopedNoticeTransport(environment(sql, db, { CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "email" }), { now: NOW });
    expect(selected.channel).toBe("alert");
    expect(selected.preference).toEqual({ requested: "email", satisfied: false, reason: "email_credential_absent" });
  });

  it("moves only MISSING to email, leaving the Mac sole owner of the INCOMPLETE email", () => {
    const { sql, db } = database();
    const selected = selectScopedNoticeTransport(
      environment(sql, db, { CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "email", CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" }),
      { now: NOW, fetchImpl: vi.fn() }
    );
    expect(selected.channel).toBe("email");
    expect(selected.preference.satisfied).toBe(true);
    expect(selected.missing.mode).toBe("RESEND_INJECTED");
    expect(selected.incomplete.mode).toBe("ALERT_OUTBOX");
  });
});

describe("dispatching an owed notice", () => {
  it("delivers a MISSING notice over the live alert lane and goes terminal", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, calls } = webhook();
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.ok).toBe(true);
    expect(result.dispatched).toMatchObject([{ occurrence: OCCURRENCE, incident: "MISSING", channel: "alert", status: "sent" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(OCCURRENCE);
    expect(outboxRow(sql)).toMatchObject({ status: "sent", provider_id: `scoped-occurrence:${OCCURRENCE}` });
    expect(alertRows(sql)).toMatchObject([{ fingerprint: `scoped-occurrence:${OCCURRENCE}`, status: "sent" }]);
  });

  it("never sends twice for one occurrence, however many ticks run", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, calls } = webhook();
    const env = environment(sql, db);
    for (const at of [NOW, new Date(NOW.getTime() + 86_400_000), new Date(NOW.getTime() + 172_800_000)]) {
      await dispatchScopedOccurrenceNotices(env, { now: at, fetchImpl: impl, standing });
    }
    expect(calls).toHaveLength(1);
  });

  it("claims once when two dispatchers overlap", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, calls } = webhook();
    const env = environment(sql, db);
    const results = await Promise.all([
      dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl: impl, standing }),
      dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl: impl, standing }),
    ]);
    expect(calls).toHaveLength(1);
    expect(results.flatMap((row) => row.dispatched).filter((row) => row.status === "sent")).toHaveLength(1);
  });

  it("paces a backlog instead of alerting seven times at once", async () => {
    const { sql, db } = database();
    for (const day of ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18"]) seedMissing(sql, `daily:${day}`);
    const { impl, calls } = webhook();
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.dispatched).toHaveLength(catalogControlScopedNoticeInternals.DISPATCH_BATCH_SIZE);
    expect(calls).toHaveLength(catalogControlScopedNoticeInternals.DISPATCH_BATCH_SIZE);
    expect(sql.prepare("SELECT COUNT(*) AS n FROM catalog_control_scoped_occurrence_outbox WHERE status = 'pending'").get().n).toBe(2);
  });
});

describe("notification failure", () => {
  it("backs off rather than re-alerting when the webhook is down, then delivers once", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, calls } = webhook([500, 200]);
    const env = environment(sql, db);
    const first = await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl: impl, standing });
    expect(first.dispatched[0].status).toBe("retry");
    expect(outboxRow(sql).status).toBe("retry");
    expect(outboxRow(sql).next_at).not.toBeNull();
    // Still inside the backoff window: nothing is attempted.
    const early = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 1000), fetchImpl: impl, standing });
    expect(early.dispatched).toHaveLength(0);
    const later = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 3_600_000), fetchImpl: impl, standing });
    expect(later.dispatched[0].status).toBe("sent");
    expect(calls).toHaveLength(2);
  });

  it("holds an ambiguous send as unknown and reconciles it without a second send", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const env = environment(sql, db);
    const send = vi.fn(async () => ({ kind: "UNKNOWN" }));
    let answer = { kind: "UNKNOWN" };
    const lane = { mode: "ALERT_OUTBOX", channel: "alert", send, reconcile: vi.fn(async () => answer) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
    expect((await dispatchScopedOccurrenceNotices(env, { now: NOW, transports, standing })).dispatched[0].status).toBe("unknown");
    const late = new Date(NOW.getTime() + 86_400_000 + 60_000);
    // Past the 24 h ambiguity clock it escalates instead of looping, and still does not resend.
    expect((await dispatchScopedOccurrenceNotices(env, { now: late, transports, standing })).reconciled[0].status).toBe("needs_attention");
    // An escalated row is not re-sent on an ordinary tick; only a reconcile can move it.
    expect((await dispatchScopedOccurrenceNotices(env, { now: late, transports, standing })).dispatched).toHaveLength(0);
    answer = { kind: "ACCEPTED", providerId: `scoped-occurrence:${OCCURRENCE}` };
    expect((await dispatchScopedOccurrenceNotices(env, { now: late, transports, standing })).reconciled[0].status).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
  });

  it("re-queues rather than escalating when the lane authoritatively never received it", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const env = environment(sql, db);
    const send = vi.fn(async () => ({ kind: "UNKNOWN" }));
    const lane = { mode: "ALERT_OUTBOX", channel: "alert", send, reconcile: vi.fn(async () => ({ kind: "NOT_ACCEPTED" })) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
    await dispatchScopedOccurrenceNotices(env, { now: NOW, transports, standing });
    const late = new Date(NOW.getTime() + 86_400_000 + 60_000);
    expect((await dispatchScopedOccurrenceNotices(env, { now: late, transports, standing })).reconciled[0].status).toBe("retry");
    expect(send).toHaveBeenCalledOnce();
  });

  it("reconciles a claim abandoned by a dispatcher that died mid-send", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'claimed', claim_token = 'abandoned', claimed_at = ?, first_attempt_at = ?")
      .run(NOW.toISOString(), NOW.toISOString());
    const env = environment(sql, db);
    const send = vi.fn(async () => ({ kind: "ACCEPTED", providerId: "unused" }));
    const lane = { mode: "ALERT_OUTBOX", channel: "alert", send, reconcile: vi.fn(async () => ({ kind: "ACCEPTED", providerId: `scoped-occurrence:${OCCURRENCE}` })) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
    const fresh = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 60_000), transports, standing });
    expect(fresh.dispatched).toHaveLength(0);
    expect(fresh.reconciled).toHaveLength(0);
    const expired = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 600_000), transports, standing });
    expect(expired.reconciled[0].status).toBe("sent");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("late catch-up and recovery", () => {
  it("replaces an undelivered missed-run notice with one combined notice and closes the row", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    const { impl, calls } = webhook();
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.resolutions).toMatchObject([{ occurrence: OCCURRENCE, state: "SUPERSEDED", notified: true, closed: true }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("MISSED THEN RECOVERED");
    expect(result.dispatched).toHaveLength(0);
    const row = outboxRow(sql);
    expect(row.status).toBe("sent");
    expect(row.provider_id).toBe(`scoped-occurrence-recovered:${OCCURRENCE}`);
    expect(resolutionRow(sql)).toMatchObject({ notice_state: "SUPERSEDED", notified_at: NOW.toISOString() });
  });

  it("follows a delivered missed-run notice with exactly one recovery notice", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, calls } = webhook();
    const env = environment(sql, db);
    await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl: impl, standing });
    expect(outboxRow(sql).status).toBe("sent");
    sql.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = 'LATE_COMPLETED'").run();
    const later = new Date(NOW.getTime() + 7_200_000);
    const first = await dispatchScopedOccurrenceNotices(env, { now: later, fetchImpl: impl, standing });
    expect(first.resolutions).toMatchObject([{ state: "FOLLOW_UP", notified: true }]);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("RECOVERED");
    // Every later tick is silent: the resolution row is written once and is immutable.
    await dispatchScopedOccurrenceNotices(env, { now: new Date(later.getTime() + 86_400_000), fetchImpl: impl, standing });
    expect(calls).toHaveLength(2);
    expect(alertRows(sql)).toHaveLength(2);
  });

  it("leaves no permanently pending row for a recovered occurrence", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    const { impl } = webhook();
    await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(sql.prepare("SELECT COUNT(*) AS n FROM catalog_control_scoped_occurrence_outbox WHERE status != 'sent'").get().n).toBe(0);
  });

  it("does not drop the alert when the recovery notice cannot be delivered", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    const { impl, calls } = webhook([500, 200]);
    const env = environment(sql, db);
    const failed = await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl: impl, standing });
    expect(failed.resolutions).toMatchObject([{ state: "SUPERSEDED", notified: false }]);
    expect(resolutionRow(sql).notified_at).toBeNull();
    // The row stays owed, so the next tick tries again rather than treating it as closed.
    expect(outboxRow(sql).status).toBe("pending");
    const retried = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 3_600_000), fetchImpl: impl, standing });
    expect(retried.resolutions).toMatchObject([{ state: "SUPERSEDED", notified: true, closed: true }]);
    expect(calls).toHaveLength(2);
  });

  it("defers to a dispatch already in flight instead of racing its claim", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'claimed', claim_token = 'live', claimed_at = ?").run(NOW.toISOString());
    const { impl, calls } = webhook();
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.resolutions).toMatchObject([{ occurrence: OCCURRENCE, state: "DISPATCH_IN_FLIGHT" }]);
    expect(calls).toHaveLength(0);
    expect(resolutionRow(sql)).toBeUndefined();
  });
});

describe("refusals", () => {
  it("refuses without a database, a clock or a configured assignment", async () => {
    const { sql, db } = database();
    expect(await dispatchScopedOccurrenceNotices({}, { now: NOW, standing })).toEqual({ ok: false, error: "scoped_notice_db_unavailable" });
    expect(await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW })).toEqual({ ok: false, error: "scoped_notice_not_configured" });
    expect(await dispatchScopedOccurrenceNotices(environment(sql, db), { now: new Date("nope"), standing })).toEqual({ ok: false, error: "scoped_notice_clock_unavailable" });
  });
});

describe("the live cron binding", () => {
  it("observes and then notifies on the same scoped tick", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, calls } = webhook();
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *" });
    const result = await runCatalogControlScheduled({ cron: "30 13 * * *", scheduledTime: NOW.getTime() }, env, {
      monitorCatalogControl: async () => ({ ok: true, pendingAlertCount: 0 }),
      monitorScopedOccurrences: async () => ({ ok: true, checked: true, observations: [{ occurrence: OCCURRENCE, missing: true, inserted: true }] }),
      dispatchScopedOccurrenceNotices: (environment_, options) => dispatchScopedOccurrenceNotices(environment_, { ...options, fetchImpl: impl, standing }),
      workerLog: () => {},
    });
    expect(result.scopedOccurrence.notices.ok).toBe(true);
    expect(result.scopedOccurrence.notices.dispatched[0].status).toBe("sent");
    expect(calls).toHaveLength(1);
  });

  it("keeps a successful observation when notification fails, and reports the failure", async () => {
    const { sql, db } = database();
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *" });
    const warnings = [];
    const result = await runCatalogControlScheduled({ cron: "30 13 * * *", scheduledTime: NOW.getTime() }, env, {
      monitorCatalogControl: async () => ({ ok: true, pendingAlertCount: 0 }),
      monitorScopedOccurrences: async () => ({ ok: true, checked: true, observations: [] }),
      dispatchScopedOccurrenceNotices: async () => { throw new Error("transport exploded"); },
      workerLog: (_env, level, _scope, message) => warnings.push(`${level}:${message}`),
    });
    expect(result.scopedOccurrence.ok).toBe(true);
    expect(result.scopedOccurrence.notices).toEqual({ ok: false, error: "scoped_notice_dispatch_threw" });
    expect(warnings.some((line) => line.startsWith("error:Scoped occurrence notice dispatch failed."))).toBe(true);
  });

  it("does not notify on a tick that is not the scoped one", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const dispatch = vi.fn();
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *" });
    await runCatalogControlScheduled({ cron: "*/5 * * * *", scheduledTime: NOW.getTime() }, env, {
      monitorCatalogControl: async () => ({ ok: true, pendingAlertCount: 0 }),
      dispatchScopedOccurrenceNotices: dispatch,
      workerLog: () => {},
    });
    expect(dispatch).not.toHaveBeenCalled();
  });
});

// Every case below reproduces a defect an independent reviewer proved against the first
// version of this dispatcher. Each one failed before the fix it names.
describe("defects found in review", () => {
  it("actually sends on the email channel, instead of failing every send as UNKNOWN", async () => {
    // The alert lane is addressed by fingerprint; the Resend adapter validates its request with
    // an EXACT key set. Passing the fingerprint to both made every email throw and be swallowed
    // as UNKNOWN, so a configured email channel delivered nothing while reporting satisfied.
    const { sql, db } = database();
    seedMissing(sql);
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push({ url: String(url), to: JSON.parse(init.body).to });
      return new Response(JSON.stringify({ id: "provider-1" }), { headers: { "content-type": "application/json" } });
    });
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "email", CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" });
    const result = await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl, standing });
    expect(result.channel).toBe("email");
    expect(result.dispatched).toMatchObject([{ channel: "email", status: "sent" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].to).toEqual(["michaeljacobsenn@gmail.com"]);
    expect(outboxRow(sql).provider_id).toBe("provider-1");
  });

  it("does not send a second copy after a transient failure the monitor's own flush recovers", async () => {
    // enqueueAlert's ON CONFLICT resets a `sent` row to `pending`, and monitorCatalogControl
    // flushes the whole queue unfiltered on every tick, so re-enqueuing a delivered fingerprint
    // sent the operator a duplicate and destroyed the sent_at evidence of the first.
    const { sql, db } = database();
    seedMissing(sql);
    const delivered = [];
    let failOnce = true;
    const fetchImpl = vi.fn(async (_url, init) => {
      if (failOnce) { failOnce = false; return new Response("", { status: 500 }); }
      delivered.push(JSON.parse(init.body).content);
      return new Response("", { status: 200 });
    });
    const env = environment(sql, db);
    await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl, standing });
    expect(outboxRow(sql).status).toBe("retry");
    // The dead-man monitor drains the queue with no fingerprint filter; this is what delivers
    // it, once the alert lane's own backoff (10 min after one failure) has elapsed.
    await flushCatalogControlAlerts(env, { now: new Date(NOW.getTime() + 1_200_000), fetchImpl });
    expect(delivered).toHaveLength(1);
    const sentAt = alertRow(sql).sent_at;
    await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 3_600_000), fetchImpl, standing });
    await flushCatalogControlAlerts(env, { now: new Date(NOW.getTime() + 3_700_000), fetchImpl });
    expect(delivered).toHaveLength(1);
    expect(outboxRow(sql).status).toBe("sent");
    expect(alertRow(sql).sent_at).toBe(sentAt);
  });

  it("finishes an occurrence whose dispatcher died mid-send and then recovered", async () => {
    // Deferring to ANY claim, with no expiry, deadlocked this row: both dispatch selects skip
    // LATE_COMPLETED occurrences, so resolveRecoveries is the only code that can finish it.
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'claimed', claim_token = 'dead', claimed_at = ?").run(NOW.toISOString());
    const { impl, calls } = webhook();
    const env = environment(sql, db);
    // While the claim is fresh it is still deferred to.
    const fresh = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 60_000), fetchImpl: impl, standing });
    expect(fresh.resolutions).toMatchObject([{ state: "DISPATCH_IN_FLIGHT" }]);
    expect(calls).toHaveLength(0);
    const expired = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 600_000), fetchImpl: impl, standing });
    expect(expired.resolutions).toMatchObject([{ state: "SUPERSEDED", notified: true, closed: true }]);
    expect(calls).toHaveLength(1);
    expect(outboxRow(sql).status).toBe("sent");
  });

  it("retries a close it lost, instead of leaving the row owed forever", async () => {
    // notified_at is written before the close. Selecting only on `notified_at IS NULL` made a
    // lost close permanent: notice delivered, row never terminal, nothing ever looked again.
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    const { impl, calls } = webhook();
    const env = environment(sql, db);
    // Simulate the interleaving: the resolution is recorded as notified, the close never landed.
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_resolutions (assignment_identity, occurrence, incident_status, notice_state, resolved_at, fingerprint, notified_at) VALUES (?, ?, 'LATE_COMPLETED', 'SUPERSEDED', ?, ?, ?)")
      .run(ASSIGNMENT, OCCURRENCE, NOW.toISOString(), `scoped-occurrence-recovered:${OCCURRENCE}`, NOW.toISOString());
    expect(outboxRow(sql).status).toBe("pending");
    const retried = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 3_600_000), fetchImpl: impl, standing });
    expect(retried.resolutions).toMatchObject([{ state: "SUPERSEDED", notified: true, closed: true }]);
    expect(outboxRow(sql).status).toBe("sent");
    // The notice was already delivered, so no second one is sent to close the books.
    expect(calls).toHaveLength(0);
  });

  it("escalates a webhook that can never work, instead of retrying it forever in silence", async () => {
    // The alert ladder treats "no webhook configured" as retryable and reports ok the whole way.
    const { sql, db } = database();
    seedMissing(sql);
    const env = { DB: db };
    const fetchImpl = vi.fn();
    for (let day = 0; day < 40; day += 1) {
      await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + day * 86_400_000), fetchImpl, standing });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(outboxRow(sql).status).toBe("needs_attention");
    // And reconciling must not demote it back to retry, or it loops between the two forever.
    await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 41 * 86_400_000), fetchImpl, standing });
    expect(outboxRow(sql).status).toBe("needs_attention");
  });

  it("does not claim the missed-run notice was undelivered when that is unknown", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'unknown', first_attempt_at = ?").run(NOW.toISOString());
    const { impl, calls } = webhook();
    await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toContain("had not been delivered");
    expect(calls[0]).toContain("whose delivery state was unknown");
  });
});

// A second review round of the fixes above found these. Each failed before its fix.
describe("defects found re-reviewing the fixes", () => {
  it("does not lower an escalation when a reconcile learns nothing", async () => {
    // PERMANENT_AUTH matches no reconcile branch in the outbox state machine, so it fell
    // through to the `unknown` default and wrote that back over `needs_attention`. The row
    // then looked merely ambiguous for a day — precisely the window an operator would act in.
    const { sql, db } = database();
    seedMissing(sql);
    const env = { DB: db };
    const fetchImpl = vi.fn();
    expect((await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl, standing })).dispatched[0].status).toBe("needs_attention");
    for (const hours of [1, 6, 23]) {
      await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + hours * 3_600_000), fetchImpl, standing });
      expect(outboxRow(sql).status).toBe("needs_attention");
    }
  });

  it("recovers and delivers once the webhook is repaired", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const broken = { DB: db };
    await dispatchScopedOccurrenceNotices(broken, { now: NOW, fetchImpl: vi.fn(), standing });
    expect(outboxRow(sql).status).toBe("needs_attention");
    // The dead-man monitor's own unfiltered flush is what drains the queued alert.
    const { impl, calls } = webhook();
    const fixed = environment(sql, db);
    const later = new Date(NOW.getTime() + 2 * 86_400_000);
    await flushCatalogControlAlerts(fixed, { now: later, fetchImpl: impl });
    expect(calls).toHaveLength(1);
    await dispatchScopedOccurrenceNotices(fixed, { now: later, fetchImpl: impl, standing });
    expect(outboxRow(sql).status).toBe("sent");
    expect(calls).toHaveLength(1);
  });

  it("refuses a transports bundle missing a lane instead of half-running the sweep", async () => {
    // resolveRecoveries runs first inside the same try, so a throw there used to abandon the
    // MISSING dispatch behind it and report only a generic failure.
    const { sql, db } = database();
    seedMissing(sql, "daily:2026-09-19", "LATE_COMPLETED");
    seedMissing(sql, OCCURRENCE, "MISSING");
    const lane = { mode: "ALERT_OUTBOX", send: vi.fn(), reconcile: vi.fn() };
    const legacy = { channel: "alert", missing: lane, incomplete: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, transports: legacy, standing });
    expect(result).toEqual({ ok: false, error: "scoped_notice_transport_incomplete:alert" });
    expect(lane.send).not.toHaveBeenCalled();
    // And nothing was half-done.
    expect(outboxRow(sql, OCCURRENCE).status).toBe("pending");
  });

  it("still dispatches a missed run when a recovery cannot be resolved", async () => {
    const { sql, db } = database();
    seedMissing(sql, "daily:2026-09-19", "LATE_COMPLETED");
    seedMissing(sql, OCCURRENCE, "MISSING");
    const { impl, calls } = webhook();
    const exploding = { mode: "ALERT_OUTBOX", send: vi.fn(async () => { throw new Error("recovery lane down"); }), reconcile: vi.fn() };
    const alertLane = createAlertLaneTransport({ env: environment(sql, db), now: NOW, fetchImpl: impl });
    const transports = { channel: "alert", missing: alertLane, incomplete: alertLane, alert: exploding, preference: { requested: "email", satisfied: false, reason: "fixture" } };
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, transports, standing });
    expect(result.ok).toBe(true);
    expect(result.resolutions).toMatchObject([{ state: "RESOLUTION_FAILED" }]);
    // The missed run is still notified: the two obligations are independent.
    expect(result.dispatched).toMatchObject([{ occurrence: OCCURRENCE, status: "sent" }]);
    expect(calls).toHaveLength(1);
  });

  it("names a recovery notice that has been owed for a day as needing attention", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    const env = { DB: db };
    const fetchImpl = vi.fn();
    const first = await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl, standing });
    expect(first.resolutions).toMatchObject([{ notified: false, needsAttention: false }]);
    const late = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 86_400_000 + 1000), fetchImpl, standing });
    expect(late.resolutions).toMatchObject([{ notified: false, needsAttention: true }]);
  });
});
