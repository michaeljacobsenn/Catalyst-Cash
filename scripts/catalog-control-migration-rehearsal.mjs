// Rehearses the 0032-0038 cutover against an isolated local SQLite database, seeded to look
// like the live one. It never touches D1, Wrangler, the network or any credential: it builds
// a throwaway file database, applies the real migration files in order, and reports whether
// the data that existed before survived.
//
// It exists because "DROP the new tables" is not a recovery procedure for a migration that
// transforms data. 0036 renames the scoped outbox, recreates it with new columns, copies the
// rows across and drops the original. Dropping the new table afterwards would destroy the
// copied rows, not restore them, so the recovery path has to export first.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS = path.join(ROOT, "worker", "migrations");
// The pending set, in the order Wrangler would apply it.
export const PENDING = Object.freeze([
  "0032_a6_authority_controls.sql",
  "0033_a6_compiler_deliveries.sql",
  "0034_a6_active_authority.sql",
  "0035_catalog_control_scoped_occurrences.sql",
  "0036_catalog_control_scoped_outbox_delivery.sql",
  "0037_catalog_control_scoped_occurrence_resolutions.sql",
  "0038_catalog_control_scoped_outbox_escalation.sql",
]);
export const APPLIED = Object.freeze([
  "0029_catalog_control_heartbeats.sql",
  "0030_catalog_control_heartbeat_v5.sql",
  "0031_catalog_control_currentness.sql",
]);
// What a failure part-way through 0036 leaves behind, and what proves it.
export const TRANSFORMING = Object.freeze({
  migration: "0036_catalog_control_scoped_outbox_delivery.sql",
  table: "catalog_control_scoped_occurrence_outbox",
  legacyTable: "catalog_control_scoped_occurrence_outbox_legacy",
});

function sql(text) { return fs.readFileSync(path.join(MIGRATIONS, text), "utf8"); }
function hash(value) { return crypto.createHash("sha256").update(value).digest("hex"); }

export function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
}
// A content fingerprint that ignores row order but not row content, so "the rows survived"
// is a checkable claim rather than a count.
export function snapshot(db, tables = tableNames(db)) {
  return Object.fromEntries(tables.map((name) => {
    const rows = db.prepare(`SELECT * FROM ${name}`).all().map((row) => JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)))));
    return [name, { rows: rows.length, digest: hash(rows.sort().join("\n")) }];
  }));
}

// Rows shaped like the ones the live database already holds, including the two that make
// 0036 interesting: a pre-consumer outbox row, and an incident it must stay attached to.
export function seedRepresentative(db, { assignment = "b".repeat(64), days = ["2026-09-14", "2026-09-15"] } = {}) {
  const runColumns = ["attempt_id", "producer", "epoch", "status", "started_at", "completed_at", "received_at",
    "surface_contract_hash", "component_census_hash", "registry_hash", "inventory_hash", "state_hash",
    "queue_watermark", "attempt_manifest_hash", "counts_json", "payload_json"];
  db.prepare(`INSERT INTO catalog_control_runs (${runColumns.join(", ")}) VALUES (${runColumns.map(() => "?").join(", ")})`)
    .run("attempt-rehearsal", "source-watcher", "1", "completed", "2026-09-19T13:00:00.000Z", "2026-09-19T13:04:00.000Z",
      "2026-09-19T13:05:00.000Z", "c".repeat(64), "d".repeat(64), "e".repeat(64), "f".repeat(64), "0".repeat(64),
      "watermark", "1".repeat(64), "{}", "{}");
  db.prepare("INSERT INTO catalog_control_alert_outbox (fingerprint, alert_kind, message, status, attempt_count, next_attempt_at) VALUES (?, 'catalog-control', 'seeded', 'sent', 0, ?)")
    .run("seeded-alert", "2026-09-19T13:05:00.000Z");
  for (const [index, day] of days.entries()) {
    const occurrence = `daily:${day}`;
    db.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?, ?, ?, ?, ?)")
      .run(assignment, occurrence, index === 0 ? "MISSING" : "INCOMPLETE", `${day}T13:30:00.000Z`, `${day}T13:30:00.000Z`);
    db.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, status, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(assignment, occurrence, `SCOPED OCCURRENCE INCOMPLETE: ${occurrence}.`, index === 0 ? "pending" : "sent", `${day}T13:30:00.000Z`);
  }
  return { assignment, days };
}

export function openRehearsalDatabase(directory) {
  const file = path.join(directory, "rehearsal.sqlite");
  const db = new DatabaseSync(file);
  // Wrangler applies migrations against a database with foreign keys enforced; rehearsing
  // without them would hide exactly the failure a FOREIGN KEY clause is there to cause.
  db.exec("PRAGMA foreign_keys = ON;");
  for (const name of APPLIED) db.exec(sql(name));
  return { db, file };
}

export function applyPending(db, names = PENDING) {
  const applied = [];
  for (const name of names) { db.exec(sql(name)); applied.push(name); }
  return applied;
}

// The interruption this rehearsal is really about: 0036's first statement renames the table.
// If the run stops after it, the migration is unrecorded, the live table is gone and a
// `_legacy` table is sitting where nothing expects one.
export function simulateInterrupted0036(db) {
  db.exec(`ALTER TABLE ${TRANSFORMING.table} RENAME TO ${TRANSFORMING.legacyTable};`);
  return {
    state: "INTERRUPTED_AFTER_RENAME",
    tables: tableNames(db),
    liveTablePresent: tableNames(db).includes(TRANSFORMING.table),
    legacyTablePresent: tableNames(db).includes(TRANSFORMING.legacyTable),
  };
}

export function repairInterrupted0036(db) {
  db.exec(`DROP TABLE IF EXISTS ${TRANSFORMING.table};`);
  db.exec(`ALTER TABLE ${TRANSFORMING.legacyTable} RENAME TO ${TRANSFORMING.table};`);
  return { state: "REVERTED_TO_0035", tables: tableNames(db) };
}

// Recovery from an APPLIED 0036. The rows only exist in the new table by then, so they are
// exported before anything is dropped, and re-inserted into the 0035 shape afterwards.
export function recoverFrom0036(db) {
  const rows = db.prepare(`SELECT assignment_identity, occurrence, message, status, created_at FROM ${TRANSFORMING.table}`).all();
  const exported = rows.map((row) => ({ ...row, status: ["pending", "sent"].includes(row.status) ? row.status : "pending" }));
  db.exec("DROP TRIGGER IF EXISTS catalog_control_scoped_outbox_immutable;");
  db.exec("DROP TRIGGER IF EXISTS catalog_control_scoped_outbox_key_immutable;");
  db.exec(`DROP TABLE ${TRANSFORMING.table};`);
  db.exec(sql("0035_catalog_control_scoped_occurrences.sql"));
  const insert = db.prepare(`INSERT INTO ${TRANSFORMING.table} (assignment_identity, occurrence, message, status, created_at) VALUES (?, ?, ?, ?, ?)`);
  for (const row of exported) insert.run(row.assignment_identity, row.occurrence, row.message, row.status, row.created_at);
  return { state: "RECOVERED_TO_0035", exported: exported.length, coerced: exported.filter((row, index) => row.status !== rows[index].status).length };
}

// 0038 adds two nullable columns that no trigger, index or key references, so its recovery is
// two DROP COLUMNs. Every other column keeps its bytes, which the caller can check by snapshot.
export function recoverFrom0038(db) {
  db.exec("ALTER TABLE catalog_control_scoped_occurrence_outbox DROP COLUMN escalated_at;");
  db.exec("ALTER TABLE catalog_control_scoped_occurrence_resolutions DROP COLUMN last_attempt_at;");
  return { state: "RECOVERED_TO_0037", lossless: true };
}

// 0037 adds a table and two triggers and moves nothing, so its recovery really is a drop.
// Run after recoverFrom0038 on a database that has 0038, or the outbox keeps `escalated_at`.
export function recoverFrom0037(db) {
  db.exec("DROP TRIGGER IF EXISTS catalog_control_scoped_resolution_notified_once;");
  db.exec("DROP TRIGGER IF EXISTS catalog_control_scoped_resolution_immutable;");
  db.exec("DROP TABLE IF EXISTS catalog_control_scoped_occurrence_resolutions;");
  return { state: "RECOVERED_TO_0036", lossless: true };
}

export function rehearse({ directory } = {}) {
  const workspace = directory || fs.mkdtempSync(path.join(os.tmpdir(), "catalog-control-rehearsal-"));
  const { db, file } = openRehearsalDatabase(workspace);
  // Up to 0035 first: that is the shape the live database will be in when a pre-consumer
  // outbox row can exist, which is the only state in which 0036 has anything to move.
  applyPending(db, ["0032_a6_authority_controls.sql", "0033_a6_compiler_deliveries.sql", "0034_a6_active_authority.sql", "0035_catalog_control_scoped_occurrences.sql"]);
  const seeded = seedRepresentative(db);
  const scopedTables = ["catalog_control_scoped_occurrence_incidents", "catalog_control_scoped_occurrence_outbox"];
  const before = snapshot(db, scopedTables);
  const legacyRows = db.prepare(`SELECT assignment_identity, occurrence, message, status, created_at FROM ${TRANSFORMING.table} ORDER BY occurrence`).all();
  applyPending(db, ["0036_catalog_control_scoped_outbox_delivery.sql", "0037_catalog_control_scoped_occurrence_resolutions.sql", "0038_catalog_control_scoped_outbox_escalation.sql"]);
  const afterRows = db.prepare(`SELECT assignment_identity, occurrence, message, status, created_at, recipient, sender, idempotency_key, provider_id FROM ${TRANSFORMING.table} ORDER BY occurrence`).all();
  const preserved = legacyRows.length === afterRows.length && legacyRows.every((row, index) =>
    row.assignment_identity === afterRows[index].assignment_identity && row.occurrence === afterRows[index].occurrence
    && row.message === afterRows[index].message && row.status === afterRows[index].status && row.created_at === afterRows[index].created_at);
  const result = {
    workspace, file, seeded,
    tables: tableNames(db),
    before,
    preserved,
    rowsBefore: legacyRows.length,
    rowsAfter: afterRows.length,
    // 0036 deliberately gives pre-consumer rows the legacy recipient, so a message written
    // before there was any consumer can never be mailed to the operator as if it were new.
    legacyRecipients: [...new Set(afterRows.map((row) => row.recipient))],
    senders: [...new Set(afterRows.map((row) => row.sender))],
    legacyTableDropped: !tableNames(db).includes(TRANSFORMING.legacyTable),
    resolutionsTablePresent: tableNames(db).includes("catalog_control_scoped_occurrence_resolutions"),
    // 0038's two columns, by name, so a sequence that skipped it cannot report success.
    escalationColumnsPresent: db.prepare(`PRAGMA table_info(${TRANSFORMING.table})`).all().some((row) => row.name === "escalated_at")
      && db.prepare("PRAGMA table_info(catalog_control_scoped_occurrence_resolutions)").all().some((row) => row.name === "last_attempt_at"),
  };
  db.close();
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(rehearse(), null, 2));
}
