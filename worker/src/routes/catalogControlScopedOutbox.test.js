import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { consumeScopedOccurrenceOutbox } from "./catalogControlScopedOutbox.js";
import { createResendEmailTransport } from "../../../scripts/freshness-notification-transport.mjs";
const roots = [], now = "2026-09-20T13:30:00.000Z", late = "2026-09-21T13:31:00.000Z";
function fixture(legacy = false) {
  const sql = new DatabaseSync(":memory:"); roots.push(sql);
  const migrate = name => sql.exec(readFileSync(new URL(`../../migrations/${name}`, import.meta.url), "utf8"));
  migrate("0035_catalog_control_scoped_occurrences.sql");
  sql.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, 'MISSING', ?, ?)").run("assignment", "daily:2026-09-20", now, now);
  const insert = () => sql.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)").run("assignment", "daily:2026-09-20", "Fixture incomplete", now);
  if (legacy) insert(); migrate("0036_catalog_control_scoped_outbox_delivery.sql"); migrate("0037_catalog_control_scoped_occurrence_resolutions.sql"); migrate("0038_catalog_control_scoped_outbox_escalation.sql"); if (!legacy) insert();
  const db = { prepare(query) { let args = []; const statement = { bind(...values) { args = values; return statement; }, async first() { return sql.prepare(query).get(...args) ?? null; }, async run() { return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; } }; return statement; } };
  return { sql, db, assignmentIdentity: "assignment", occurrence: "daily:2026-09-20", now };
}
afterEach(() => roots.splice(0).forEach(sql => sql.close()));
it.each([false, true])("claims once under concurrency and sends persisted recipient through injected Resend (legacy %s)", async legacy => {
  const f = fixture(legacy), requests = [], fetch = vi.fn(async (_url, init) => { requests.push(init); return new Response(JSON.stringify({ id: "provider-fixture" })); });
  const transport = createResendEmailTransport({ fetch, authorization: "fixture authorization" });
  const results = await Promise.all([consumeScopedOccurrenceOutbox({ ...f, transport }), consumeScopedOccurrenceOutbox({ ...f, transport })]);
  expect(results.some(row => row.status === "sent")).toBe(true); expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(requests[0].body).to).toEqual([legacy ? "catalog@catalystcash.app" : "michaeljacobsenn@gmail.com"]);
  const row = f.sql.prepare("SELECT * FROM catalog_control_scoped_occurrence_outbox").get();
  expect(requests[0].headers["Idempotency-Key"]).toBe(row.idempotency_key);
  expect(() => f.sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET recipient = ?").run("replacement@example.invalid")).toThrow("immutable");
  expect(() => f.sql.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET idempotency_key = ?").run("replacement")).toThrow("immutable");
  await consumeScopedOccurrenceOutbox({ ...f, transport }); expect(fetch).toHaveBeenCalledOnce();
});
it.each(["ACCEPTED", "NOT_ACCEPTED"])("keeps 24-hour ambiguity unsendable until authoritative %s reconciliation", async kind => {
  const f = fixture(), send = vi.fn(async () => ({ kind: "UNKNOWN" }));
  let answer = { kind: "UNKNOWN" };
  const transport = { mode: "SYNTHETIC", send, reconcile: vi.fn(async () => answer) };
  expect((await consumeScopedOccurrenceOutbox({ ...f, transport })).status).toBe("unknown");
  expect((await consumeScopedOccurrenceOutbox({ ...f, transport, now: late, reconcile: true })).status).toBe("needs_attention");
  await consumeScopedOccurrenceOutbox({ ...f, transport, now: late }); expect(send).toHaveBeenCalledOnce();
  answer = kind === "ACCEPTED" ? { kind, providerId: "provider-fixture" } : { kind };
  expect((await consumeScopedOccurrenceOutbox({ ...f, transport, now: late, reconcile: true })).status).toBe(kind === "ACCEPTED" ? "sent" : "retry");
  expect(send).toHaveBeenCalledOnce();
});
it("recovers an expired in-flight claim by reconciliation and rejects the old token's completion", async () => {
  const f = fixture(); let finish;
  const transport = { mode: "SYNTHETIC", send: vi.fn(() => new Promise(resolve => { finish = resolve; })), reconcile: vi.fn(async () => ({ kind: "ACCEPTED", providerId: "authoritative-provider" })) };
  const pending = consumeScopedOccurrenceOutbox({ ...f, transport });
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  expect((await consumeScopedOccurrenceOutbox({ ...f, transport, now: "2026-09-20T13:36:00.000Z", reconcile: true })).status).toBe("sent");
  finish({ kind: "UNKNOWN" }); expect((await pending).status).toBe("STALE_CLAIM");
  expect(f.sql.prepare("SELECT status, provider_id FROM catalog_control_scoped_occurrence_outbox").get()).toMatchObject({ status: "sent", provider_id: "authoritative-provider" });
  expect(transport.send).toHaveBeenCalledOnce();
});
