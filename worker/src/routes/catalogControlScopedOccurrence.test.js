import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { handleCatalogControlRoute } from "./catalogControlRoutes.js";
import { monitorScopedOccurrences } from "./catalogControlScopedOccurrence.js";
import { runCatalogControlScheduled } from "./catalogControlScheduled.js";

const TOKEN = "p".repeat(48);
const cohort = Array.from({ length: 10 }, (_item, index) => `record-${index}`);
const assignmentIdentity = "9".repeat(64);
const cohortHash = "8".repeat(64);
const standing = { assignmentIdentity, authorityId: "scoped-authority", authorityEpoch: 1, cohort, cohortHash, denominator: 339, owner: "scoped-owner", selectionHash: "a".repeat(64), timeZone: "America/New_York", windowStart: "2026-03-07", windowEnd: "2026-03-09" };
function d1({ failAt = null } = {}) {
  const database = new DatabaseSync(":memory:");
  database.exec(readFileSync(new URL("../../migrations/0035_catalog_control_scoped_occurrences.sql", import.meta.url), "utf8"));
  let batches = 0;
  const prepare = (sql) => { let values = []; const statement = { bind(...next) { values = next; return statement; }, async run() { const result = database.prepare(sql).run(...values); return { success: true, meta: { changes: Number(result.changes) } }; }, async first() { return database.prepare(sql).get(...values) || null; } }; return statement; };
  return { database, prepare, async batch(statements) { batches += 1; database.exec("BEGIN IMMEDIATE"); try { const results = []; for (let index = 0; index < statements.length; index += 1) { if (failAt === index) throw new Error("fixture_batch_fault"); results.push(await statements[index].run()); } database.exec("COMMIT"); return results; } catch (error) { database.exec("ROLLBACK"); throw error; } }, batches: () => batches };
}
function env(db, overrides = {}) { return { DB: db, CATALOG_CONTROL_SCOPED_REPORT_TOKEN: TOKEN, CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(standing), CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *", ...overrides }; }
function report(overrides = {}) { return { assignmentIdentity, authority: { id: standing.authorityId, epoch: standing.authorityEpoch, cohortHash }, cohort, denominator: 339, liveness: { status: "completed" }, capture: { status: "completed" }, compilation: { status: "completed" }, delivery: { status: "completed" }, occurrence: "daily:2026-03-08", outcomes: cohort.map((recordId, index) => ({ recordId, status: index < 8 ? "eligible" : "debt", reasons: [index < 8 ? "qualified" : "unresolved"], evidenceHash: `${index}`.padStart(64, "a") })), owner: standing.owner, selectionHash: standing.selectionHash, status: "SCOPED", ...overrides }; }
async function dispatch(db, body, options = {}) { const request = new Request("https://test/api/admin/catalog-control/scoped-occurrence-report", { method: "POST", headers: { Authorization: `Bearer ${options.token ?? TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }); return handleCatalogControlRoute({ request, url: new URL(request.url), env: env(db, options.env), workerLog: vi.fn() }); }

// The D1 facade executes the migration SQL against node:sqlite and wraps every
// route batch in BEGIN IMMEDIATE/COMMIT, including an injected statement fault.
describe("scoped occurrence Worker/D1 boundary", () => {
  it("authenticates an assignment-keyed exact-ten report and retains outcomes, reasons, and evidence", async () => {
    const db = d1();
    expect((await dispatch(db, report())).status).toBe(201);
    expect((await dispatch(db, report({ status: "FULL" }))).status).toBe(400);
    expect((await dispatch(db, report({ assignmentIdentity: "0".repeat(64) }))).status).toBe(400);
    expect((await dispatch(db, report({ outcomes: report().outcomes.slice(0, 9) }))).status).toBe(400);
    expect((await dispatch(db, report({ outcomes: report().outcomes.map((row) => ({ ...row, evidenceHash: "bad" })) }))).status).toBe(400);
    expect((await dispatch(db, report(), { token: "wrong".repeat(12) })).status).toBe(401);
    const stored = db.database.prepare("SELECT assignment_identity, status, payload_json FROM catalog_control_scoped_occurrence_reports").get();
    expect(stored.assignment_identity).toBe(assignmentIdentity);
    expect(stored.status).toBe("COMPLETED");
    expect(JSON.parse(stored.payload_json).outcomes).toEqual(report().outcomes);
  });

  it("atomically retains every incident with one durable outbox message and resolves report-monitor races", async () => {
    const db = d1(), local0930 = new Date("2026-03-08T13:30:00.000Z");
    const responses = await Promise.all([monitorScopedOccurrences(env(db), { now: local0930 }), monitorScopedOccurrences(env(db), { now: local0930 }), dispatch(db, report())]);
    expect(responses[2].status).toBe(201);
    const rows = db.database.prepare("SELECT i.occurrence, i.status, o.assignment_identity AS outbox_identity FROM catalog_control_scoped_occurrence_incidents i LEFT JOIN catalog_control_scoped_occurrence_outbox o ON o.assignment_identity = i.assignment_identity AND o.occurrence = i.occurrence WHERE i.assignment_identity = ? ORDER BY i.occurrence").all(assignmentIdentity);
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ occurrence: "daily:2026-03-07", status: "MISSING", outbox_identity: assignmentIdentity })]));
    expect(rows.every((row) => row.outbox_identity === assignmentIdentity)).toBe(true);
    const completedIncident = rows.find((row) => row.occurrence === "daily:2026-03-08");
    expect(completedIncident === undefined || completedIncident.status === "LATE_COMPLETED").toBe(true);
    expect(db.batches()).toBeGreaterThanOrEqual(3);
  });

  it("does not downgrade a completed report and rejects a conflicting replay", async () => {
    const db = d1();
    await dispatch(db, report());
    const incomplete = report({ delivery: { status: "failed" } });
    expect((await dispatch(db, incomplete)).status).toBe(409);
    expect(db.database.prepare("SELECT status FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ?").get(assignmentIdentity).status).toBe("COMPLETED");
  });

  it("rolls back the actual SQL batch when outbox persistence faults, with no silent incident", async () => {
    const db = d1({ failAt: 1 });
    await expect(monitorScopedOccurrences(env(db), { now: new Date("2026-03-08T13:30:00.000Z") })).resolves.toMatchObject({ ok: false, error: "scoped_occurrence_atomic_persistence_failed" });
    expect(db.database.prepare("SELECT COUNT(*) AS count FROM catalog_control_scoped_occurrence_incidents").get().count).toBe(0);
    expect(db.database.prepare("SELECT COUNT(*) AS count FROM catalog_control_scoped_occurrence_outbox").get().count).toBe(0);
  });

  it("observes the same local 09:30 boundary during winter standard time", async () => {
    const db = d1(), winter = { ...standing, windowStart: "2026-11-08", windowEnd: "2026-11-08" };
    await expect(monitorScopedOccurrences(env(db, { CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(winter) }), { now: new Date("2026-11-08T14:30:00.000Z") })).resolves.toMatchObject({ ok: true, checked: true });
    expect(db.database.prepare("SELECT occurrence FROM catalog_control_scoped_occurrence_incidents").get()).toMatchObject({ occurrence: "daily:2026-11-08" });
  });

  it("calls the monitor only through the configured existing scheduler tick and fails closed without a binding", async () => {
    const monitorScopedOccurrences = vi.fn(async () => ({ ok: true, checked: true }));
    const dependencies = { monitorCatalogControl: vi.fn(async () => ({ ok: true, pendingAlertCount: 0 })), monitorScopedOccurrences, purgeCatalogControlHistory: vi.fn(), purgeExpiredAuditLogs: vi.fn(), resolveAuditLogRetentionDays: vi.fn(), publishLatestPublicCatalog: vi.fn(), fetchWithTimeout: vi.fn(), workerLog: vi.fn() };
    await runCatalogControlScheduled({ cron: "30 13 * * *", scheduledTime: Date.parse("2026-03-08T13:30:00.000Z") }, env(d1()), dependencies);
    expect(monitorScopedOccurrences).toHaveBeenCalledWith(expect.any(Object), { now: new Date("2026-03-08T13:30:00.000Z") });
    await runCatalogControlScheduled({ cron: "17 * * * *" }, env(d1()), dependencies);
    expect(monitorScopedOccurrences).toHaveBeenCalledOnce();
    await expect(runCatalogControlScheduled({ cron: "30 13 * * *" }, env(d1(), { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "" }), dependencies)).resolves.toMatchObject({ scopedOccurrence: null });
  });
});
