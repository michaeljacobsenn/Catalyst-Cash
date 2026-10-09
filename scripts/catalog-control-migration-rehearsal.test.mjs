import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PENDING,
  TRANSFORMING,
  applyPending,
  openRehearsalDatabase,
  recoverFrom0036,
  recoverFrom0037,
  recoverFrom0038,
  rehearse,
  repairInterrupted0036,
  seedRepresentative,
  simulateInterrupted0036,
  snapshot,
  tableNames,
} from "./catalog-control-migration-rehearsal.mjs";

const workspaces = [];
function workspace() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rehearsal-test-"));
  workspaces.push(directory);
  return directory;
}
function through0035() {
  const { db } = openRehearsalDatabase(workspace());
  applyPending(db, PENDING.slice(0, 4));
  const seeded = seedRepresentative(db);
  return { db, seeded };
}

afterEach(() => workspaces.splice(0).forEach((directory) => fs.rmSync(directory, { recursive: true, force: true })));

describe("the 0032-0038 rehearsal", () => {
  it("preserves every pre-consumer outbox row through 0036's rename/copy/drop", () => {
    const result = rehearse({ directory: workspace() });
    // Pin the count: "preserved" and "same number of rows" are both vacuously true of zero.
    expect(result.rowsBefore).toBe(2);
    expect(result.preserved).toBe(true);
    expect(result.rowsAfter).toBe(result.rowsBefore);
    expect(result.legacyTableDropped).toBe(true);
    expect(result.resolutionsTablePresent).toBe(true);
    expect(result.escalationColumnsPresent).toBe(true);
  });

  it("gives pre-consumer rows the legacy recipient so none can be mailed to the operator as new", () => {
    const result = rehearse({ directory: workspace() });
    expect(result.legacyRecipients).toEqual(["catalog@catalystcash.app"]);
    expect(result.legacyRecipients).not.toContain("michaeljacobsenn@gmail.com");
  });

  it("applies the whole pending set on a fresh database and keeps foreign keys enforced", () => {
    const { db } = openRehearsalDatabase(workspace());
    expect(() => applyPending(db)).not.toThrow();
    expect(db.prepare("PRAGMA foreign_keys").get().foreign_keys).toBe(1);
    for (const table of ["a6_active_authorities", "a6_authority_controls", "a6_authority_issuances", "a6_compiler_deliveries",
      "catalog_control_scoped_occurrence_reports", "catalog_control_scoped_occurrence_incidents",
      "catalog_control_scoped_occurrence_outbox", "catalog_control_scoped_occurrence_resolutions"]) {
      expect(tableNames(db)).toContain(table);
    }
  });

  it("refuses an outbox row with no incident behind it, before and after 0036", () => {
    const { db } = through0035();
    const orphan = () => db.prepare(`INSERT INTO ${TRANSFORMING.table} (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)`)
      .run("z".repeat(64), "daily:2026-09-30", "orphan", "2026-09-30T13:30:00.000Z");
    expect(orphan).toThrow();
    applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql"]);
    expect(orphan).toThrow();
  });
});

describe("0036 interrupted part-way", () => {
  it("leaves the live table gone and a _legacy table present, which is what to look for", () => {
    const { db } = through0035();
    const state = simulateInterrupted0036(db);
    expect(state).toMatchObject({ state: "INTERRUPTED_AFTER_RENAME", liveTablePresent: false, legacyTablePresent: true });
  });

  it("is repaired by renaming the legacy table back, losing nothing", () => {
    const { db } = through0035();
    const before = snapshot(db, [TRANSFORMING.table]);
    simulateInterrupted0036(db);
    repairInterrupted0036(db);
    expect(tableNames(db)).toContain(TRANSFORMING.table);
    expect(tableNames(db)).not.toContain(TRANSFORMING.legacyTable);
    expect(snapshot(db, [TRANSFORMING.table])).toEqual(before);
  });

  it("re-applies cleanly once repaired", () => {
    const { db } = through0035();
    simulateInterrupted0036(db);
    repairInterrupted0036(db);
    expect(() => applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql"])).not.toThrow();
    expect(db.prepare(`SELECT COUNT(*) AS n FROM ${TRANSFORMING.table}`).get().n).toBe(2);
  });
});

describe("recovery once the migrations are applied", () => {
  it("recovers 0036 by exporting first, because a bare DROP would destroy the copied rows", () => {
    const { db } = through0035();
    const before = db.prepare(`SELECT assignment_identity, occurrence, message, status, created_at FROM ${TRANSFORMING.table} ORDER BY occurrence`).all();
    applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql"]);
    // The pre-0036 rows exist nowhere else by now: the original table was dropped.
    expect(tableNames(db)).not.toContain(TRANSFORMING.legacyTable);
    const recovery = recoverFrom0036(db);
    expect(recovery).toMatchObject({ state: "RECOVERED_TO_0035", exported: 2 });
    const after = db.prepare(`SELECT assignment_identity, occurrence, message, status, created_at FROM ${TRANSFORMING.table} ORDER BY occurrence`).all();
    expect(after).toEqual(before);
  });

  it("coerces a status the 0035 shape cannot hold rather than dropping the row", () => {
    const { db } = through0035();
    applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql"]);
    db.exec("DROP TRIGGER IF EXISTS catalog_control_scoped_outbox_immutable;");
    db.prepare(`UPDATE ${TRANSFORMING.table} SET status = 'needs_attention' WHERE occurrence = 'daily:2026-09-14'`).run();
    const recovery = recoverFrom0036(db);
    expect(recovery.coerced).toBe(1);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM ${TRANSFORMING.table}`).get().n).toBe(2);
    expect(db.prepare(`SELECT status FROM ${TRANSFORMING.table} WHERE occurrence = 'daily:2026-09-14'`).get().status).toBe("pending");
  });

  it("recovers 0037 by dropping it, because it moves nothing", () => {
    const { db } = through0035();
    applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql", "0037_catalog_control_scoped_occurrence_resolutions.sql"]);
    const before = snapshot(db, [TRANSFORMING.table, "catalog_control_scoped_occurrence_incidents"]);
    expect(recoverFrom0037(db)).toEqual({ state: "RECOVERED_TO_0036", lossless: true });
    expect(tableNames(db)).not.toContain("catalog_control_scoped_occurrence_resolutions");
    expect(snapshot(db, [TRANSFORMING.table, "catalog_control_scoped_occurrence_incidents"])).toEqual(before);
  });

  it("recovers 0038 by dropping its two columns, and every other column keeps its bytes", () => {
    const { db } = through0035();
    applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql", "0037_catalog_control_scoped_occurrence_resolutions.sql"]);
    const tables = [TRANSFORMING.table, "catalog_control_scoped_occurrence_resolutions", "catalog_control_scoped_occurrence_incidents"];
    // A resolution row with a value in the column 0038 will add, so the drop has something to lose.
    db.prepare("INSERT INTO catalog_control_scoped_occurrence_resolutions (assignment_identity, occurrence, incident_status, notice_state, resolved_at, fingerprint) VALUES (?, 'daily:2026-09-14', 'LATE_COMPLETED', 'FOLLOW_UP', '2026-09-14T14:00:00.000Z', 'f')").run("b".repeat(64));
    const before = snapshot(db, tables);
    applyPending(db, ["0038_catalog_control_scoped_outbox_escalation.sql"]);
    const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
    expect(columns(TRANSFORMING.table)).toContain("escalated_at");
    expect(columns("catalog_control_scoped_occurrence_resolutions")).toContain("last_attempt_at");
    db.prepare(`UPDATE ${TRANSFORMING.table} SET escalated_at = '2026-09-15T00:00:00.000Z'`).run();
    db.prepare("UPDATE catalog_control_scoped_occurrence_resolutions SET last_attempt_at = '2026-09-15T00:00:00.000Z'").run();
    // The immutability triggers from 0036/0037 do not reference either column, so both updates
    // above went through and the columns are droppable (SQLite refuses to drop a trigger-bound one).
    expect(recoverFrom0038(db)).toEqual({ state: "RECOVERED_TO_0037", lossless: true });
    expect(columns(TRANSFORMING.table)).not.toContain("escalated_at");
    expect(columns("catalog_control_scoped_occurrence_resolutions")).not.toContain("last_attempt_at");
    expect(snapshot(db, tables)).toEqual(before);
    // And the rest of the recovery chain still runs from there.
    expect(recoverFrom0037(db)).toEqual({ state: "RECOVERED_TO_0036", lossless: true });
  });

  it("0038 is not re-appliable on its own, which is why it must never be edited after it is applied", () => {
    const { db } = through0035();
    applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql", "0037_catalog_control_scoped_occurrence_resolutions.sql", "0038_catalog_control_scoped_outbox_escalation.sql"]);
    expect(() => applyPending(db, ["0038_catalog_control_scoped_outbox_escalation.sql"])).toThrow(/duplicate column/);
  });
});
