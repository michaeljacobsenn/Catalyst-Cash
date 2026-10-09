import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { handleCatalogControlScopedOccurrenceRoute, monitorScopedOccurrences } from "./catalogControlScopedOccurrence.js";
import { A6_PILOT_SCOPES } from "../../../shared/a6PilotScopes.js";

it.each([false, true])("a report losing the SQL race has zero incident/outbox side effects (prior incident: %s)", async (priorIncident) => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../../migrations/0035_catalog_control_scoped_occurrences.sql", import.meta.url), "utf8"));
  const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
  const config = { assignmentIdentity: "a".repeat(64), authorityId: "authority", authorityEpoch: 1, cohort,
    cohortHash: "b".repeat(64), denominator: 339, owner: "owner", selectionHash: "c".repeat(64),
    timeZone: "America/New_York", windowStart: "2026-09-20", windowEnd: "2026-09-20" };
  let beforeRead = null;
  const DB = { prepare(query) { let args = []; const statement = {
    bind(...values) { args = values; return statement; },
    async first() { const row = sql.prepare(query).get(...args) ?? null;
      if (beforeRead && query.startsWith("SELECT status, payload_json")) { const hook = beforeRead; beforeRead = null; await hook(); }
      return row;
    },
    async run() { const result = sql.prepare(query).run(...args); return { meta: { changes: Number(result.changes) } }; },
  }; return statement; }, async batch(statements) { sql.exec("BEGIN IMMEDIATE"); try {
    const results = []; for (const statement of statements) results.push(await statement.run()); sql.exec("COMMIT"); return results;
  } catch (error) { sql.exec("ROLLBACK"); throw error; } } };
  const env = { DB, CATALOG_CONTROL_SCOPED_REPORT_TOKEN: "fixture".repeat(8), CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(config) };
  const complete = { assignmentIdentity: config.assignmentIdentity, authority: { id: config.authorityId, epoch: 1, cohortHash: config.cohortHash },
    cohort, denominator: 339, owner: config.owner, selectionHash: config.selectionHash, occurrence: "daily:2026-09-20", status: "SCOPED",
    liveness: { status: "completed" }, capture: { status: "completed" }, compilation: { status: "completed" }, delivery: { status: "completed" },
    outcomes: cohort.map(recordId => ({ recordId, status: "eligible", reasons: [], evidenceHash: "d".repeat(64) })) };
  const submit = body => { const request = new Request("https://fixture.invalid/api/admin/catalog-control/scoped-occurrence-report", {
    method: "POST", headers: { Authorization: `Bearer ${env.CATALOG_CONTROL_SCOPED_REPORT_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return handleCatalogControlScopedOccurrenceRoute({ request, url: new URL(request.url), env }); };
  const snapshot = () => ["reports", "incidents", "outbox"].map(table => sql.prepare(`SELECT * FROM catalog_control_scoped_occurrence_${table}`).all());
  try {
    if (priorIncident) await monitorScopedOccurrences(env, { now: new Date("2026-09-20T13:30:00.000Z") });
    let acceptedSnapshot;
    beforeRead = async () => { expect((await submit(complete)).status).toBe(201); acceptedSnapshot = snapshot(); };
    expect((await submit({ ...complete, capture: { status: "failed" } })).status).toBe(409);
    expect(snapshot()).toEqual(acceptedSnapshot);
  } finally { sql.close(); }
});
