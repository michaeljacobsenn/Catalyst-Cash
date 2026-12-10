import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { createResendEmailTransport } from "../../../shared/catalogEmailNotice.js";
import { consumeScopedOccurrenceOutbox } from "./catalogControlScopedOutbox.js";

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
    "0038_catalog_control_scoped_outbox_escalation.sql",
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

// An incident exactly as its writer leaves it, plus its owed notice: `observeMissing` writes
// the MISSING text, `persistReport` the INCOMPLETE text. The text decides the lane, so a
// fixture that wrote the wrong one would be testing a row no writer produces.
function seedMissing(sql, occurrence = OCCURRENCE, status = "MISSING") {
  sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, ?, ?, ?)")
    .run(ASSIGNMENT, occurrence, status, NOW.toISOString(), NOW.toISOString());
  const text = status === "MISSING" ? `SCOPED OCCURRENCE MISSING: ${occurrence}.` : `SCOPED OCCURRENCE INCOMPLETE: ${occurrence}.`;
  sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)")
    .run(ASSIGNMENT, occurrence, text, NOW.toISOString());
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

describe("C341 outbox effect boundary", () => {
  const applyGate = (sql) => {
    sql.exec("CREATE TABLE test_effect_gate (send_allowed INTEGER, recovery_allowed INTEGER);"
      + "INSERT INTO test_effect_gate VALUES (1, 1)");
    return { send: { predicate: "EXISTS (SELECT 1 FROM test_effect_gate WHERE send_allowed = 1)", args: [] },
      recovery: { predicate: "EXISTS (SELECT 1 FROM test_effect_gate WHERE recovery_allowed = 1)", args: [] } };
  };
  it("settles exactly one admitted provider ACK across the send deadline during recovery", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const gates = applyGate(sql);
    const request = vi.fn(async (_url, init) => {
      expect(init.method).toBe("POST");
      sql.exec("UPDATE test_effect_gate SET send_allowed = 0");
      return Response.json({ id: "test-confirmed-id" });
    });
    const transport = createResendEmailTransport({ fetch: request, authorization: "Bearer re_example_test" });
    const input = { db, assignmentIdentity: ASSIGNMENT, occurrence: OCCURRENCE, transport, now: NOW.toISOString(),
      guard: gates.send, recoveryGuard: () => gates.recovery };
    expect(await consumeScopedOccurrenceOutbox(input)).toMatchObject({ status: "sent", attempted: 1 });
    expect(outboxRow(sql)).toMatchObject({ status: "sent", provider_id: "test-confirmed-id", claim_token: null });
    expect(await consumeScopedOccurrenceOutbox(input)).toMatchObject({ status: "sent", attempted: 0 });
    expect(request).toHaveBeenCalledOnce();
  });
  it("keeps the exact known receipt across 404 and reads again without POST", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const gates = applyGate(sql);
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'unknown', provider_id = ?, first_attempt_at = ?")
      .run("test-known-id", NOW.toISOString());
    const request = vi.fn(async (url, init) => {
      expect(init.method).toBe("GET");
      expect(new URL(url).pathname).toBe("/emails/test-known-id");
      return Response.json(request.mock.calls.length === 1 ? {} : { id: "test-known-id", last_event: "delivered" },
        { status: request.mock.calls.length === 1 ? 404 : 200 });
    });
    const transport = createResendEmailTransport({ fetch: request, authorization: "Bearer re_example_test" });
    const input = { db, assignmentIdentity: ASSIGNMENT, occurrence: OCCURRENCE, transport, now: NOW.toISOString(),
      guard: gates.recovery, reconcile: true };
    expect(await consumeScopedOccurrenceOutbox(input)).toMatchObject({ status: "unknown", attempted: 0 });
    expect(outboxRow(sql).provider_id).toBe("test-known-id");
    expect(await consumeScopedOccurrenceOutbox(input)).toMatchObject({ status: "sent", attempted: 0 });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("holds unknown or invalid provider identities before the adapter could resend", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const gates = applyGate(sql);
    const request = vi.fn();
    const transport = createResendEmailTransport({ fetch: request, authorization: "Bearer re_example_test" });
    for (const id of [null, "invalid receipt"]) {
      sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'unknown', provider_id = ?, first_attempt_at = ?")
        .run(id, NOW.toISOString());
      expect(await consumeScopedOccurrenceOutbox({ db, assignmentIdentity: ASSIGNMENT, occurrence: OCCURRENCE,
        transport, now: NOW.toISOString(), guard: gates.recovery, reconcile: true }))
        .toMatchObject({ status: "C341_STATUS_RECEIPT_REQUIRED", attempted: 0 });
    }
    expect(request).not.toHaveBeenCalled();
  });
});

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
// The email lane's idempotency cutoff also reads the wall clock, so it is pinned to the fixture
// clock; a case that needs a different wall clock sets it explicitly.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => vi.useRealTimers());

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
  it("uses email as soon as a credential exists, without a channel variable", () => {
    // Email is the channel of record. Configuring the credential is the whole opt-in.
    const { sql, db } = database();
    const selected = selectScopedNoticeTransport(
      environment(sql, db, { CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" }),
      { now: NOW, fetchImpl: vi.fn() }
    );
    expect(selected.channel).toBe("email");
    expect(selected.preference).toEqual({ requested: "email", satisfied: true, reason: "email_transport_configured" });
    expect(selected.missing.mode).toBe("RESEND_INJECTED");
  });

  it("falls back to the alert lane when no credential exists, and says so", () => {
    const { sql, db } = database();
    const selected = selectScopedNoticeTransport(environment(sql, db), { now: NOW });
    expect(selected.channel).toBe("alert");
    expect(selected.preference).toEqual({ requested: "email", satisfied: false, reason: "email_credential_absent" });
    expect(selected.missing.mode).toBe("ALERT_OUTBOX");
  });

  it("lets the operator force Discord deliberately, and distinguishes that from a typo", () => {
    const { sql, db } = database();
    const forced = selectScopedNoticeTransport(
      environment(sql, db, { CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "alert", CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" }),
      { now: NOW, fetchImpl: vi.fn() }
    );
    expect(forced.channel).toBe("alert");
    expect(forced.preference.reason).toBe("channel_alert_forced");
    const typo = selectScopedNoticeTransport(
      environment(sql, db, { CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "e-mail", CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" }),
      { now: NOW, fetchImpl: vi.fn() }
    );
    expect(typo.channel).toBe("alert");
    expect(typo.preference.reason).toBe("channel_not_recognized");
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
    // The recovery routes by origin, so the lane that must explode is the one carrying the
    // recovered occurrence; the missed run behind it rides its own lane and must still go out.
    const transports = { channel: "alert", missing: alertLane, incomplete: exploding, alert: alertLane, email: null, preference: { requested: "email", satisfied: false, reason: "fixture" } };
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, transports, standing });
    expect(result.ok).toBe(true);
    expect(result.resolutions).toMatchObject([{ occurrence: "daily:2026-09-19", state: "RESOLUTION_FAILED", error: "recovery lane down" }]);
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

// The ownership contract, proven rather than asserted in prose. Email is the channel of
// record; the question each case answers is WHICH component puts the actionable email in
// Michael's inbox, and whether any occurrence can produce two of them or none.
describe("notification ownership", () => {
  const emailEnv = (sql, db) => environment(sql, db, { CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" });
  function resend() {
    const posts = [];
    const impl = vi.fn(async (url, init) => {
      if (String(url).includes("discord")) { posts.push({ lane: "discord", text: JSON.parse(init.body).content }); return new Response("", { status: 200 }); }
      posts.push({ lane: "email", to: JSON.parse(init.body).to, text: JSON.parse(init.body).text });
      return new Response(JSON.stringify({ id: `prov-${posts.length}` }), { headers: { "content-type": "application/json" } });
    });
    return { impl, posts };
  }

  it("the Worker emails MISSING, because the Mac produced nothing and cannot", async () => {
    const { sql, db } = database();
    // Written the way observeMissing writes it: the Mac never ran.
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, 'MISSING', ?, ?)").run(ASSIGNMENT, OCCURRENCE, NOW.toISOString(), NOW.toISOString());
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)")
      .run(ASSIGNMENT, OCCURRENCE, `SCOPED OCCURRENCE MISSING: ${OCCURRENCE}. No local capture was reported at all by 09:30 America/New_York.`, NOW.toISOString());
    const { impl, posts } = resend();
    const result = await dispatchScopedOccurrenceNotices(emailEnv(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.channel).toBe("email");
    expect(result.preference.satisfied).toBe(true);
    expect(posts).toMatchObject([{ lane: "email", to: ["michaeljacobsenn@gmail.com"] }]);
    expect(posts[0].text).toContain("MISSING");
    expect(outboxRow(sql).status).toBe("sent");
  });

  it("the Mac owns the INCOMPLETE email, so the Worker's copy rides Discord and never doubles it", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "INCOMPLETE");
    const { impl, posts } = resend();
    const result = await dispatchScopedOccurrenceNotices(emailEnv(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.dispatched).toMatchObject([{ incident: "INCOMPLETE", channel: "alert", status: "sent" }]);
    expect(posts.filter((post) => post.lane === "email")).toHaveLength(0);
    expect(posts.filter((post) => post.lane === "discord")).toHaveLength(1);
  });

  it("a recovered MISSING is closed by email, on the same lane that raised it", async () => {
    const { sql, db } = database();
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, 'LATE_COMPLETED', ?, ?)").run(ASSIGNMENT, OCCURRENCE, NOW.toISOString(), NOW.toISOString());
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)")
      .run(ASSIGNMENT, OCCURRENCE, `SCOPED OCCURRENCE MISSING: ${OCCURRENCE}. No local capture was reported at all by 09:30 America/New_York.`, NOW.toISOString());
    const { impl, posts } = resend();
    const result = await dispatchScopedOccurrenceNotices(emailEnv(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.resolutions).toMatchObject([{ state: "SUPERSEDED", notified: true, closed: true }]);
    expect(posts).toMatchObject([{ lane: "email", to: ["michaeljacobsenn@gmail.com"] }]);
    expect(posts[0].text).toContain("RECOVERED");
    expect(outboxRow(sql).status).toBe("sent");
  });

  it("a recovered INCOMPLETE is closed on Discord, leaving the Mac's email lane alone", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    const { impl, posts } = resend();
    await dispatchScopedOccurrenceNotices(emailEnv(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(posts.filter((post) => post.lane === "email")).toHaveLength(0);
    expect(posts.filter((post) => post.lane === "discord")).toHaveLength(1);
  });

  it("never sends both an email and a Discord copy of the same notice", async () => {
    const { sql, db } = database();
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, 'MISSING', ?, ?)").run(ASSIGNMENT, OCCURRENCE, NOW.toISOString(), NOW.toISOString());
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)")
      .run(ASSIGNMENT, OCCURRENCE, `SCOPED OCCURRENCE MISSING: ${OCCURRENCE}. x`, NOW.toISOString());
    const { impl, posts } = resend();
    const env = emailEnv(sql, db);
    for (const day of [0, 1, 2]) await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + day * 86_400_000), fetchImpl: impl, standing });
    expect(posts).toHaveLength(1);
    expect(posts[0].lane).toBe("email");
  });

  it("falls back to Discord rather than omitting the notice when the credential is absent", async () => {
    // The preferred channel is not silently dropped: the notice still goes out, and the run
    // states that the preference was not met.
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, calls } = webhook();
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.channel).toBe("alert");
    expect(result.preference).toMatchObject({ requested: "email", satisfied: false, reason: "email_credential_absent" });
    expect(calls).toHaveLength(1);
    expect(outboxRow(sql).status).toBe("sent");
  });
});

describe("the 09:30 deadline schedule", () => {
  // One UTC cron cannot be 09:30 America/New_York all year, so two are declared and the
  // monitor's civil-time guard decides which one counts. These pin the pairing, because a
  // wrong pairing means either a missed-run alert an hour late or a false one an hour early.
  it("declares both deadline crons in the dev and release configs and binds the scoped job to each", async () => {
    // deploy:worker publishes wrangler.release.toml, not wrangler.toml, so a cron declared in
    // only one of them is either untested locally or never reaches the live Worker.
    for (const config of ["../../wrangler.toml", "../../wrangler.release.toml"]) {
      const wrangler = readFileSync(new URL(config, import.meta.url), "utf8");
      expect(wrangler, config).toContain('"30 13 * * *"');
      expect(wrangler, config).toContain('"30 14 * * *"');
    }
    const { sql, db } = database();
    seedMissing(sql);
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *,30 14 * * *" });
    const seen = [];
    for (const cron of ["30 13 * * *", "30 14 * * *", "17 * * * *", "0 4 * * *"]) {
      await runCatalogControlScheduled({ cron, scheduledTime: NOW.getTime() }, env, {
        monitorCatalogControl: async () => ({ ok: true, pendingAlertCount: 0 }),
        monitorScopedOccurrences: async () => { seen.push(cron); return { ok: true, checked: true, observations: [] }; },
        dispatchScopedOccurrenceNotices: async () => ({ ok: true, dispatched: [], reconciled: [], resolutions: [] }),
        publishLatestPublicCatalog: async () => null,
        workerLog: () => {},
      });
    }
    // Exactly the two deadline ticks run the scoped job; the others do not.
    expect(seen).toEqual(["30 13 * * *", "30 14 * * *"]);
  });

  it("still accepts a single binding, so the old configuration is not silently ignored", async () => {
    const { sql, db } = database();
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 14 * * *" });
    let ran = 0;
    await runCatalogControlScheduled({ cron: "30 14 * * *", scheduledTime: NOW.getTime() }, env, {
      monitorCatalogControl: async () => ({ ok: true, pendingAlertCount: 0 }),
      monitorScopedOccurrences: async () => { ran += 1; return { ok: true, checked: true, observations: [] }; },
      dispatchScopedOccurrenceNotices: async () => ({ ok: true, dispatched: [], reconciled: [], resolutions: [] }),
      workerLog: () => {},
    });
    expect(ran).toBe(1);
  });
});

describe("duplicate prevention on the email lane", () => {
  it("reuses one idempotency key across retries, so a resend cannot become a second email", async () => {
    const { sql, db } = database();
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, 'LATE_COMPLETED', ?, ?)").run(ASSIGNMENT, OCCURRENCE, NOW.toISOString(), NOW.toISOString());
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)")
      .run(ASSIGNMENT, OCCURRENCE, `SCOPED OCCURRENCE MISSING: ${OCCURRENCE}. x`, NOW.toISOString());
    const keys = [];
    let failFirst = true;
    const fetchImpl = vi.fn(async (_url, init) => {
      keys.push(init.headers["Idempotency-Key"]);
      if (failFirst) { failFirst = false; return new Response("{}", { status: 500, headers: { "content-type": "application/json" } }); }
      return new Response(JSON.stringify({ id: "prov-1" }), { headers: { "content-type": "application/json" } });
    });
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" });
    await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl, standing });
    await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 3_600_000), fetchImpl, standing });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[a-f0-9]{64}$/);
    // Same key both times: Resend deduplicates for 24 h, so the retry cannot deliver twice.
    expect(keys[1]).toBe(keys[0]);
  });
});

// A third review round, on corrections that had never themselves been reviewed. Each of these
// reproduces a defect that survived the fix which claimed to close it.
describe("defects found reviewing the corrections", () => {
  it("rotates through stuck recoveries instead of servicing the same three forever", async () => {
    // Sorting undelivered recoveries last relieved starvation for exactly one tick: a fresh row
    // sorts first only until its resolution row exists, then joins the stuck group behind the
    // same lowest-numbered days, which take the whole batch on every tick thereafter.
    const { sql, db } = database();
    const days = ["2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13", "2026-09-14", "2026-09-20"];
    for (const day of days) seedMissing(sql, `daily:${day}`, "LATE_COMPLETED");
    const env = { DB: db };
    const fetchImpl = vi.fn();
    const seen = new Map();
    for (let tick = 0; tick < 21; tick += 1) {
      const result = await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + tick * 86_400_000), fetchImpl, standing });
      for (const row of result.resolutions) if (row.occurrence) seen.set(row.occurrence, (seen.get(row.occurrence) || 0) + 1);
    }
    // Every owed recovery is tried repeatedly; none is abandoned.
    for (const day of days) expect(seen.get(`daily:${day}`) ?? 0).toBeGreaterThan(1);
    const counts = days.map((day) => seen.get(`daily:${day}`));
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(2);
  });

  it("reports the whole owed backlog, not just the rows that fit in this batch", async () => {
    const { sql, db } = database();
    for (const day of ["2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13", "2026-09-14"]) seedMissing(sql, `daily:${day}`);
    const result = await dispatchScopedOccurrenceNotices({ DB: db }, { now: NOW, fetchImpl: vi.fn(), standing });
    expect(result.dispatched.length).toBe(3);
    // A starved row is precisely the one that never appears in a batch, so the count must not
    // come from the batch.
    expect(result.owed).toBe(5);
  });

  it("contains a poisoned row instead of abandoning every healthy row behind it", async () => {
    const { sql, db } = database();
    seedMissing(sql, "daily:2026-09-18");
    seedMissing(sql, "daily:2026-09-19");
    // An identity that no longer matches makes consumeScopedOccurrenceOutbox throw, and rows
    // are taken in occurrence order, so the bad one is reached first.
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET idempotency_key = 'deadbeef' WHERE occurrence = 'daily:2026-09-18'").run();
    const { impl, calls } = webhook();
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(result.ok).toBe(true);
    expect(result.dispatched).toMatchObject([
      { occurrence: "daily:2026-09-18", status: "DISPATCH_FAILED" },
      { occurrence: "daily:2026-09-19", status: "sent" },
    ]);
    expect(calls).toHaveLength(1);
    expect(outboxRow(sql, "daily:2026-09-19").status).toBe("sent");
  });

  it("names a lane whose transport mode is not recognised", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const lane = { mode: "ALERT_OUTBOX", send: vi.fn(), reconcile: vi.fn() };
    const bad = { channel: "alert", missing: lane, incomplete: lane, alert: { mode: "TELEPATHY", send: vi.fn(), reconcile: vi.fn() }, preference: {} };
    expect(await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, transports: bad, standing }))
      .toEqual({ ok: false, error: "scoped_notice_transport_incomplete:alert" });
  });

  // The two escalation guards are NOT interchangeable, and each needs a case only it covers,
  // or a refactor can delete either one and keep the suite green.
  it("guard one: a permanent reconcile escalates a row that was merely unknown", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const env = { DB: db };
    const fetchImpl = vi.fn();
    // Reach `unknown` without ever being escalated: the webhook exists but the send is ambiguous.
    const lane = { mode: "ALERT_OUTBOX", send: vi.fn(async () => ({ kind: "UNKNOWN" })), reconcile: vi.fn(async () => ({ kind: "PERMANENT_AUTH" })) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, preference: {} };
    await dispatchScopedOccurrenceNotices(env, { now: NOW, transports, standing, fetchImpl });
    expect(outboxRow(sql).status).toBe("unknown");
    expect(outboxRow(sql).escalated_at).toBeNull();
    await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 3_600_000), transports, standing, fetchImpl });
    expect(outboxRow(sql).status).toBe("needs_attention");
  });

  it("guard two: an escalation survives a dispatcher that died mid-reconcile", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const env = { DB: db };
    const lane = { mode: "ALERT_OUTBOX", send: vi.fn(async () => ({ kind: "PERMANENT_AUTH" })), reconcile: vi.fn(async () => ({ kind: "UNKNOWN" })) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, preference: {} };
    await dispatchScopedOccurrenceNotices(env, { now: NOW, transports, standing });
    expect(outboxRow(sql).status).toBe("needs_attention");
    expect(outboxRow(sql).escalated_at).not.toBeNull();
    // A reconciler claims the escalated row and dies: `status` is now 'claimed', so the prior
    // status is gone and only escalated_at still records that it had been escalated.
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'claimed', claim_token = 'dead', claimed_at = ?").run(NOW.toISOString());
    await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + 600_000), transports, standing });
    expect(outboxRow(sql).status).toBe("needs_attention");
  });
});

// Findings from the independent review of the corrections above. Each failed before its fix.
describe("defects found reviewing the second round", () => {
  const MISSING_TEXT = (occurrence) => `SCOPED OCCURRENCE MISSING: ${occurrence}. No local capture was reported at all by 09:30 America/New_York.`;
  function seedRow(sql, occurrence, incident, text = MISSING_TEXT(occurrence)) {
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, ?, ?, ?)").run(ASSIGNMENT, occurrence, incident, NOW.toISOString(), NOW.toISOString());
    sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)").run(ASSIGNMENT, occurrence, text, NOW.toISOString());
  }
  function resend() {
    const posts = [];
    const impl = vi.fn(async (url, init) => {
      if (String(url).includes("discord")) { posts.push({ lane: "discord", text: JSON.parse(init.body).content }); return new Response("", { status: 200 }); }
      posts.push({ lane: "email", text: JSON.parse(init.body).text });
      return new Response(JSON.stringify({ id: `prov-${posts.length}` }), { headers: { "content-type": "application/json" } });
    });
    return { impl, posts };
  }

  it("contains a recovery whose lane throws, names it, and still notifies the recoveries behind it", async () => {
    const { sql, db } = database();
    // Two recovered MISSING days. The first one's send throws — a lane adapter refusing the row.
    seedRow(sql, "daily:2026-09-18", "LATE_COMPLETED");
    seedRow(sql, "daily:2026-09-19", "LATE_COMPLETED");
    const sent = [];
    let throwFor = "daily:2026-09-18";
    const lane = { mode: "ALERT_OUTBOX",
      send: vi.fn(async (request) => { if (request.text.includes(throwFor)) throw new Error("adapter refused row"); sent.push(request.text); return { kind: "ACCEPTED", providerId: request.fingerprint }; }),
      reconcile: vi.fn(async () => ({ kind: "NOT_ACCEPTED" })) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, email: null, preference: {} };
    const first = await dispatchScopedOccurrenceNotices({ DB: db }, { now: NOW, transports, standing });
    expect(first.resolutions).toMatchObject([
      { occurrence: "daily:2026-09-18", state: "RESOLUTION_FAILED", error: "adapter refused row" },
      { occurrence: "daily:2026-09-19", state: "SUPERSEDED", notified: true, closed: true },
    ]);
    expect(sent).toHaveLength(1);
    // The failed row was stamped, so it no longer sorts first: the healthy row is not starved
    // of its bookkeeping and the culprit is retried, not re-thrown at the head of every tick.
    expect(resolutionRow(sql, "daily:2026-09-18").last_attempt_at).toBe(NOW.toISOString());
    throwFor = "never";
    const second = await dispatchScopedOccurrenceNotices({ DB: db }, { now: new Date(NOW.getTime() + 3_600_000), transports, standing });
    expect(second.resolutions).toMatchObject([{ occurrence: "daily:2026-09-18", state: "SUPERSEDED", notified: true, closed: true }]);
    expect(sent).toHaveLength(2);
  });

  it("keeps one occurrence on one lane when its incident flips MISSING -> INCOMPLETE after an ambiguous email send", async () => {
    const { sql, db } = database();
    seedRow(sql, OCCURRENCE, "MISSING");
    let ambiguous = true;
    const posts = [];
    const impl = vi.fn(async (url) => {
      if (String(url).includes("discord")) { posts.push("discord"); return new Response("", { status: 200 }); }
      posts.push("email");
      if (ambiguous) return new Response("", { status: 500 });
      // A retrieve by provider id, or a fresh send, both answer accepted.
      return new Response(JSON.stringify({ id: "prov-1" }), { headers: { "content-type": "application/json" } });
    });
    const env = environment(sql, db, { CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" });
    await dispatchScopedOccurrenceNotices(env, { now: NOW, fetchImpl: impl, standing });
    expect(["unknown", "retry"]).toContain(outboxRow(sql).status);
    // The Mac reports at 09:50 with a failed lane: the incident is now INCOMPLETE, but the
    // notice text, and therefore its lane, is the one the MISSING writer left.
    sql.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = 'INCOMPLETE' WHERE occurrence = ?").run(OCCURRENCE);
    ambiguous = false;
    for (const hours of [1, 2, 25, 26]) {
      await dispatchScopedOccurrenceNotices(env, { now: new Date(NOW.getTime() + hours * 3_600_000), fetchImpl: impl, standing });
    }
    expect(outboxRow(sql).status).toBe("sent");
    expect(posts).not.toContain("discord");
  });

  it("follows a notice on the lane that actually delivered it, not the lane its class takes today", async () => {
    // Delivered on Discord while no credential existed; the credential appears before the
    // catch-up. The follow-up closes it on Discord, where the operator saw the notice.
    const { sql, db } = database();
    seedRow(sql, OCCURRENCE, "MISSING");
    const { impl, posts } = resend();
    await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing });
    expect(outboxRow(sql)).toMatchObject({ status: "sent", provider_id: `scoped-occurrence:${OCCURRENCE}` });
    sql.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = 'LATE_COMPLETED' WHERE occurrence = ?").run(OCCURRENCE);
    const withCredential = environment(sql, db, { CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" });
    const result = await dispatchScopedOccurrenceNotices(withCredential, { now: new Date(NOW.getTime() + 3_600_000), fetchImpl: impl, standing });
    expect(result.resolutions).toMatchObject([{ state: "FOLLOW_UP", notified: true }]);
    expect(posts.map((post) => post.lane)).toEqual(["discord", "discord"]);
  });

  it("falls back to the alert lane for a follow-up when the email lane that delivered the notice has lost its credential", async () => {
    const { sql, db } = database();
    seedRow(sql, OCCURRENCE, "MISSING");
    const { impl, posts } = resend();
    await dispatchScopedOccurrenceNotices(environment(sql, db, { CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" }), { now: NOW, fetchImpl: impl, standing });
    expect(outboxRow(sql)).toMatchObject({ status: "sent", provider_id: "prov-1" });
    sql.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = 'LATE_COMPLETED' WHERE occurrence = ?").run(OCCURRENCE);
    const result = await dispatchScopedOccurrenceNotices(environment(sql, db), { now: new Date(NOW.getTime() + 3_600_000), fetchImpl: impl, standing });
    expect(result.resolutions).toMatchObject([{ state: "FOLLOW_UP", notified: true }]);
    // Not silently dropped: the close still reaches the operator, on the lane that still works.
    expect(posts.map((post) => post.lane)).toEqual(["email", "discord"]);
  });

  it("keeps a row escalated before 0038 escalated when a reconcile learns nothing", async () => {
    // A row escalated by the previous Worker carries needs_attention in `status` and no
    // `escalated_at`. The status term of the guard is what protects it; escalated_at alone
    // would not, because nothing had stamped it yet.
    const { sql, db } = database();
    seedMissing(sql);
    sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'needs_attention', first_attempt_at = ?, escalated_at = NULL").run(NOW.toISOString());
    const lane = { mode: "ALERT_OUTBOX", send: vi.fn(async () => ({ kind: "UNKNOWN" })), reconcile: vi.fn(async () => ({ kind: "UNKNOWN" })) };
    const transports = { channel: "alert", missing: lane, incomplete: lane, alert: lane, email: null, preference: {} };
    await dispatchScopedOccurrenceNotices({ DB: db }, { now: new Date(NOW.getTime() + 600_000), transports, standing });
    expect(outboxRow(sql).status).toBe("needs_attention");
    expect(outboxRow(sql).escalated_at).not.toBeNull();
  });
});

// Resend honours an Idempotency-Key for 24 h. Past that a POST under the same key can deliver a
// second copy, so the email lane never POSTs automatically once the window, measured from the
// earliest possible send, has (with margin) elapsed. Every case counts the POSTs the real Resend
// adapter actually makes; the alert-lane mocks elsewhere count only `send()` and cannot see a
// re-POST that travels through `reconcile()`.
describe("email lane: no automatic POST outside Resend's idempotency window", () => {
  const HOUR = 3_600_000;
  const at = (ms) => new Date(NOW.getTime() + ms);
  const PAST_WINDOW = 23 * HOUR + 60_000;
  const emailEnv = (sql, db) => environment(sql, db, { CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "re_TEST_key" });
  // Scripted Resend: "lost" throws (the response never arrives), a number answers that status,
  // anything else (or running out of answers) accepts with a fresh provider id.
  function resend(answers = []) {
    const posts = [];
    const impl = vi.fn(async (url, init) => {
      if (!String(url).startsWith("https://api.resend.com/")) return new Response("", { status: 204 });
      posts.push({ method: init.method, key: init.headers["Idempotency-Key"] });
      const next = answers.shift();
      if (next === "lost") throw new Error("response lost");
      if (typeof next === "number") return new Response("{}", { status: next, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ id: `prov-${posts.length}` }), { headers: { "content-type": "application/json" } });
    });
    return { impl, posts };
  }
  const tick = (sql, db, fetchImpl, when) => {
    vi.setSystemTime(when);
    return dispatchScopedOccurrenceNotices(emailEnv(sql, db), { now: when, fetchImpl, standing });
  };
  function setRow(sql, fields, occurrence = OCCURRENCE) {
    const keys = Object.keys(fields);
    sql.prepare(`UPDATE catalog_control_scoped_occurrence_outbox SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE occurrence = ?`)
      .run(...keys.map((key) => fields[key]), occurrence);
  }

  it("bounds the window exactly, and treats missing, unreadable or future evidence as outside it", async () => {
    const { RESEND_IDEMPOTENCY_SAFE_WINDOW_MS, resendPostWithinIdempotencyWindow } = await import("../../../shared/catalogEmailNotice.js");
    expect(RESEND_IDEMPOTENCY_SAFE_WINDOW_MS).toBe(23 * HOUR);
    const first = NOW.toISOString();
    expect(resendPostWithinIdempotencyWindow(first, first)).toBe(true);
    expect(resendPostWithinIdempotencyWindow(first, at(23 * HOUR - 1).toISOString())).toBe(true);
    expect(resendPostWithinIdempotencyWindow(first, at(23 * HOUR).toISOString())).toBe(false);
    expect(resendPostWithinIdempotencyWindow(at(HOUR).toISOString(), first)).toBe(false);
    for (const bad of [null, undefined, "", "2026-09-20", "not-a-date", 1_790_000_000_000]) expect(resendPostWithinIdempotencyWindow(bad, first)).toBe(false);
  });

  it("an accepted message is never posted again merely because delivery is unconfirmed", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, posts } = resend();
    expect((await tick(sql, db, impl, NOW)).dispatched).toMatchObject([{ channel: "email", status: "sent" }]);
    for (const hours of [1, 23, 25, 48, 72]) await tick(sql, db, impl, at(hours * HOUR));
    expect(posts).toHaveLength(1);
    expect(outboxRow(sql)).toMatchObject({ status: "sent", provider_id: "prov-1" });
  });

  it("a lost response is reconciled once inside the window under the same key, and never after acceptance", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, posts } = resend(["lost"]);
    expect((await tick(sql, db, impl, NOW)).dispatched[0].status).toBe("unknown");
    expect((await tick(sql, db, impl, at(HOUR))).reconciled[0].status).toBe("sent");
    for (const hours of [2, 25, 49]) await tick(sql, db, impl, at(hours * HOUR));
    expect(posts).toHaveLength(2);
    expect(posts[1].key).toBe(posts[0].key);
    expect(outboxRow(sql)).toMatchObject({ status: "sent", provider_id: "prov-2", first_attempt_at: NOW.toISOString() });
  });

  it("retries inside the window, then withholds every POST past it and keeps the row visibly owed", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, posts } = resend(["lost", "lost", "lost", "lost", "lost"]);
    await tick(sql, db, impl, NOW);
    await tick(sql, db, impl, at(HOUR));
    await tick(sql, db, impl, at(22 * HOUR));
    expect(posts).toHaveLength(3);
    const cut = await tick(sql, db, impl, at(PAST_WINDOW));
    expect(cut.reconciled).toMatchObject([{ status: "needs_attention", attempted: 0, withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" }]);
    for (const hours of [24, 25, 48, 96]) await tick(sql, db, impl, at(hours * HOUR));
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map((post) => post.key)).size).toBe(1);
    const row = outboxRow(sql);
    expect(row).toMatchObject({ status: "needs_attention", provider_id: null, first_attempt_at: NOW.toISOString(), escalated_at: at(PAST_WINDOW).toISOString() });
    expect((await tick(sql, db, impl, at(97 * HOUR))).owed).toBe(1);
  });

  it("measures from the earliest possible send, not the most recent retry", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    // 429 at the first send puts the row in `retry`; the retry 20 h later loses its response.
    const { impl, posts } = resend([429, "lost"]);
    expect((await tick(sql, db, impl, NOW)).dispatched[0].status).toBe("retry");
    expect((await tick(sql, db, impl, at(20 * HOUR))).dispatched[0].status).toBe("unknown");
    expect(posts).toHaveLength(2);
    // Only 3 h after the latest POST, but past the window opened by the first one.
    expect((await tick(sql, db, impl, at(PAST_WINDOW))).reconciled).toMatchObject([{ status: "needs_attention", withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" }]);
    expect(posts).toHaveLength(2);
    expect(outboxRow(sql).first_attempt_at).toBe(NOW.toISOString());
  });

  it("a retry row due after the window is withheld instead of sent", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const { impl, posts } = resend([429]);
    await tick(sql, db, impl, NOW);
    setRow(sql, { next_at: at(PAST_WINDOW).toISOString() });
    expect((await tick(sql, db, impl, at(PAST_WINDOW))).dispatched).toMatchObject([{ status: "needs_attention", attempted: 0, withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" }]);
    expect(posts).toHaveLength(1);
  });

  it("after a restart, a claim abandoned mid-send is reconciled inside the window and withheld outside it", async () => {
    for (const [elapsed, expectedPosts, status] of [[10 * 60_000, 1, "sent"], [PAST_WINDOW, 0, "needs_attention"]]) {
      const { sql, db } = database();
      seedMissing(sql);
      setRow(sql, { status: "claimed", claim_token: "dead-dispatcher", claimed_at: NOW.toISOString(), first_attempt_at: NOW.toISOString() });
      const { impl, posts } = resend();
      expect((await tick(sql, db, impl, at(elapsed))).reconciled[0].status).toBe(status);
      await tick(sql, db, impl, at(elapsed + 48 * HOUR));
      expect(posts).toHaveLength(expectedPosts);
      expect(outboxRow(sql).first_attempt_at).toBe(NOW.toISOString());
    }
  });

  it("an escalated row past the window stays escalated and is never posted again", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    const escalated = at(-6 * HOUR).toISOString();
    setRow(sql, { status: "needs_attention", first_attempt_at: at(-30 * HOUR).toISOString(), escalated_at: escalated, idempotency_key: null });
    const { impl, posts } = resend();
    for (const hours of [0, 1, 24]) await tick(sql, db, impl, at(hours * HOUR));
    expect(posts).toHaveLength(0);
    expect(outboxRow(sql)).toMatchObject({ status: "needs_attention", escalated_at: escalated });
  });

  it("missing, unreadable or future timing evidence never authorises a POST, and is not invented by the claim", async () => {
    for (const [status, firstAttemptAt] of [["unknown", null], ["unknown", "not-a-date"], ["unknown", at(2 * HOUR).toISOString()], ["retry", null], ["needs_attention", null]]) {
      const { sql, db } = database();
      seedMissing(sql);
      setRow(sql, { status, first_attempt_at: firstAttemptAt });
      const { impl, posts } = resend();
      await tick(sql, db, impl, NOW);
      await tick(sql, db, impl, at(HOUR));
      expect(posts).toHaveLength(0);
      expect(outboxRow(sql)).toMatchObject({ status: "needs_attention", first_attempt_at: firstAttemptAt });
    }
  });

  it("withheld rows do not starve a fresh ambiguous row of its reconcile inside the window", async () => {
    const { sql, db } = database();
    for (const day of ["2026-09-15", "2026-09-16", "2026-09-17"]) {
      seedMissing(sql, `daily:${day}`);
      setRow(sql, { status: "needs_attention", first_attempt_at: at(-30 * HOUR).toISOString(), escalated_at: at(-6 * HOUR).toISOString() }, `daily:${day}`);
    }
    seedMissing(sql);
    setRow(sql, { status: "unknown", first_attempt_at: at(-HOUR).toISOString() });
    const { impl, posts } = resend();
    const result = await tick(sql, db, impl, NOW);
    expect(result.reconciled[0]).toMatchObject({ occurrence: OCCURRENCE, status: "sent" });
    expect(posts).toHaveLength(1);
  });

  it("a recovery email is retried under one key inside the window from resolved_at, then withheld", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    // The writer's MISSING text routes the owed recovery to the email lane.
    sql.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = 'LATE_COMPLETED'").run();
    const { impl, posts } = resend(["lost", "lost", "lost"]);
    expect((await tick(sql, db, impl, NOW)).resolutions).toMatchObject([{ occurrence: OCCURRENCE, notified: false }]);
    await tick(sql, db, impl, at(HOUR));
    expect(posts).toHaveLength(2);
    const cut = await tick(sql, db, impl, at(PAST_WINDOW));
    expect(cut.resolutions).toMatchObject([{ occurrence: OCCURRENCE, notified: false, needsAttention: true, withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" }]);
    await tick(sql, db, impl, at(48 * HOUR));
    expect(posts).toHaveLength(2);
    expect(posts[1].key).toBe(posts[0].key);
    expect(resolutionRow(sql)).toMatchObject({ resolved_at: NOW.toISOString(), notified_at: null, last_attempt_at: at(48 * HOUR).toISOString() });
  });

  it("judges the cutoff at the wall clock when the cron run starts late", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    setRow(sql, { status: "unknown", first_attempt_at: NOW.toISOString() });
    const { impl, posts } = resend();
    // Scheduled inside the window, but the run actually starts after it has closed.
    vi.setSystemTime(at(PAST_WINDOW));
    const result = await dispatchScopedOccurrenceNotices(emailEnv(sql, db), { now: at(22 * HOUR), fetchImpl: impl, standing });
    expect(result.reconciled).toMatchObject([{ status: "needs_attention", withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" }]);
    expect(posts).toHaveLength(0);
  });

  it("a dispatcher that dies after a real POST leaves the boundary it wrote; the reconcile re-posts inside the window and is withheld past it", async () => {
    for (const [elapsed, expectedPosts, status] of [[10 * 60_000, 2, "sent"], [PAST_WINDOW, 1, "needs_attention"]]) {
      const { sql, db } = database();
      seedMissing(sql);
      // The Worker is evicted after Resend accepted the POST, before the outcome was written.
      let crash = true;
      const evicted = { prepare(query) {
        if (crash && query.includes("SET status = ?, provider_id = ?")) { crash = false; return { bind: () => ({ run: async () => { throw new Error("worker evicted"); } }) }; }
        return db.prepare(query);
      } };
      const { impl, posts } = resend();
      expect((await tick(sql, evicted, impl, NOW)).dispatched[0].status).toBe("DISPATCH_FAILED");
      expect(outboxRow(sql)).toMatchObject({ status: "claimed", first_attempt_at: NOW.toISOString() });
      expect(posts).toHaveLength(1);
      expect((await tick(sql, db, impl, at(elapsed))).reconciled[0].status).toBe(status);
      await tick(sql, db, impl, at(elapsed + 48 * HOUR));
      expect(posts).toHaveLength(expectedPosts);
      expect(new Set(posts.map((post) => post.key)).size).toBe(1);
    }
  });

  it("rotates escalated rows, so withheld rows cannot permanently starve a newer escalated row a reconcile could still settle", async () => {
    const { sql, db } = database();
    for (const day of ["2026-09-15", "2026-09-16", "2026-09-17"]) {
      seedMissing(sql, `daily:${day}`);
      setRow(sql, { status: "needs_attention", first_attempt_at: at(-30 * HOUR).toISOString(), escalated_at: at(-6 * HOUR).toISOString() }, `daily:${day}`);
    }
    seedMissing(sql);
    // Inside the window, escalated by an earlier refusal: a reconcile can still settle it.
    setRow(sql, { status: "needs_attention", first_attempt_at: at(-HOUR).toISOString(), escalated_at: at(-HOUR / 2).toISOString() });
    const { impl, posts } = resend();
    const ticks = [await tick(sql, db, impl, NOW), await tick(sql, db, impl, at(60_000))];
    expect(ticks.flatMap((result) => result.reconciled).filter((row) => row.occurrence === OCCURRENCE)).toMatchObject([{ status: "sent" }]);
    expect(posts).toHaveLength(1);
  });

  it("a first email for a row already attempted on another lane past the window is withheld: it fails closed and stays visible", async () => {
    // `first_attempt_at` does not record the lane. A row the alert lane tried 30 h ago, then
    // switched to email by a newly configured key, cannot prove no copy exists, so no POST.
    const { sql, db } = database();
    seedMissing(sql);
    setRow(sql, { status: "unknown", first_attempt_at: at(-30 * HOUR).toISOString() });
    const { impl, posts } = resend();
    expect((await tick(sql, db, impl, NOW)).reconciled).toMatchObject([{ channel: "email", status: "needs_attention", withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" }]);
    expect(posts).toHaveLength(0);
    expect((await tick(sql, db, impl, at(HOUR))).owed).toBe(1);
  });

  it("the cutoff is confined to the Resend lane: an alert-lane recovery past the window still delivers", async () => {
    const { sql, db } = database();
    seedMissing(sql, OCCURRENCE, "LATE_COMPLETED");
    const { impl, calls } = webhook([500]);
    vi.setSystemTime(NOW);
    expect((await dispatchScopedOccurrenceNotices(environment(sql, db), { now: NOW, fetchImpl: impl, standing })).resolutions).toMatchObject([{ notified: false }]);
    vi.setSystemTime(at(PAST_WINDOW));
    expect((await dispatchScopedOccurrenceNotices(environment(sql, db), { now: at(PAST_WINDOW), fetchImpl: impl, standing })).resolutions).toMatchObject([{ notified: true }]);
    expect(calls).toHaveLength(2);
  });

  it("judges a recovery email's cutoff at the wall clock when the cron run starts late", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    sql.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = 'LATE_COMPLETED'").run();
    const { impl, posts } = resend(["lost"]);
    await tick(sql, db, impl, NOW);
    expect(posts).toHaveLength(1);
    // Scheduled inside the window from resolved_at; actually running after it has closed.
    vi.setSystemTime(at(PAST_WINDOW));
    const late = await dispatchScopedOccurrenceNotices(emailEnv(sql, db), { now: at(22 * HOUR), fetchImpl: impl, standing });
    expect(late.resolutions).toMatchObject([{ notified: false, needsAttention: true, withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" }]);
    expect(posts).toHaveLength(1);
  });

  it("an accepted recovery email is not posted again", async () => {
    const { sql, db } = database();
    seedMissing(sql);
    sql.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = 'LATE_COMPLETED'").run();
    const { impl, posts } = resend();
    expect((await tick(sql, db, impl, NOW)).resolutions).toMatchObject([{ occurrence: OCCURRENCE, notified: true }]);
    for (const hours of [1, 25, 49]) await tick(sql, db, impl, at(hours * HOUR));
    expect(posts).toHaveLength(1);
  });
});
