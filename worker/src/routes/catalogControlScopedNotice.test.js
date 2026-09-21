import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogControlScopedNoticeInternals,
  dispatchScopedOccurrenceNotices,
  scopedMonitoringContract,
  scopedOccurrenceDeadline,
  selectScopedNoticeTransport,
} from "./catalogControlScopedNotice.js";
import { runCatalogControlScheduled } from "./catalogControlScheduled.js";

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
    const transports = { channel: "alert", missing: lane, incomplete: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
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
    const transports = { channel: "alert", missing: lane, incomplete: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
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
    const transports = { channel: "alert", missing: lane, incomplete: lane, preference: { requested: "email", satisfied: false, reason: "fixture" } };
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
