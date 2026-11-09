// Uses the retained TEST boundary; no native child, SQLite connection, signing or acquisition.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, it } from "vitest";
import { predictRetainedC149PreRetention as predict, compareRetainedC149PreRetention as compare }
  from "./test-helpers/current884-retained-c149-pre-retention.mjs";
const evidenceRoot = process.env.CURRENT884_C149_EVIDENCE_ROOT, runtimeRoot = process.env.CURRENT884_C149_RUNTIME_ROOT;
it("refuses caller-created expected models", () => {
  assert.throws(() => compare({ expected: { tables: [] } }, { tables: [] }), /C149_PRE_RETENTION_PREDICTION_REFUSED/);
});
describe.runIf(Boolean(evidenceRoot && runtimeRoot))("fixed before-state pure SQL prediction", () => {
  let model, actual, envelope;
  beforeAll(async () => {
    model = await predict({ evidenceRoot, runtimeRoot });
    // The comparison target is obtained only after prediction has completed.
    envelope = JSON.parse(fs.readFileSync(path.join(evidenceRoot, "C149-original-full-public-diagnostic-v8.json"), "utf8")).diagnostic.logicalAtRetention;
    actual = envelope.logicalState;
  });
  it("matches all 22 supported complete typed tables, schema and pragmas", () => {
    const result = compare(model, actual);
    assert.equal(result.comparedTables.length, 22);
    assert.deepEqual(result.excludedTables, ["artifacts"]);
    for (const key of ["completeSqlAndFiles", "zeroPruningQualified", "ownerContinuationAllowed", "executionAuthority", "captureAllowed", "counted"])
      assert.equal(result[key], false);
    assert.equal(Object.isFrozen(model.expected.tables[0].rows), true);
    assert.equal(model.expected.tables.some(table => table.name === "artifacts"), false);
  });
  it.each(["attempts", "candidate_capture_receipts", "capture_objects", "census_checks", "events", "manifest_mutation_receipts",
    "observation_documents", "observation_fetch_passes", "observation_transport_provenance", "observations", "remote_deliveries",
    "schema_meta", "source_facts", "source_probation_attempts", "source_urls", "sources", "surface_checks", "surface_maintenance",
    "surface_slow_review_cycles", "surfaces", "verified_packet_evidence", "verified_packets"])(
    "refuses any changed or additional row in %s, including unchanged baseline tables", name => {
      const changed = structuredClone(actual), table = changed.tables.find(table => table.name === name);
      if (table.rows.length) table.rows[0][0] = "999999999";
      else table.rows.push(["1", table.columns.map(() => ["null"])]);
      assert.throws(() => compare(model, changed), /C149_PRE_RETENTION_PREDICTION_REFUSED/);
    });
  it.each(["type", "bytes", "missing-row", "extra-row", "schema", "pragma", "missing-table", "duplicate-table", "column"])(
    "refuses %s mismatches without converting them into allowlists", fault => {
      const changed = structuredClone(actual), table = changed.tables.find(table => table.name === "events");
      if (fault === "type") table.rows[0][1][0][0] = "blob";
      if (fault === "bytes") table.rows[0][1][0][1] += "20";
      if (fault === "missing-row") table.rows.pop();
      if (fault === "extra-row") table.rows.push(structuredClone(table.rows[0]));
      if (fault === "schema") changed.schema[0].sql += " ";
      if (fault === "pragma") changed.pragmas.user_version += 1;
      if (fault === "missing-table") changed.tables.pop();
      if (fault === "duplicate-table") changed.tables.push(structuredClone(table));
      if (fault === "column") table.columns[0].type = "BLOB";
      assert.throws(() => compare(model, changed), /C149_PRE_RETENTION_PREDICTION_REFUSED/);
    });
  it("withholds the whole artifact table and never treats unknown creation clocks as complete acceptance", () => {
    const changed = structuredClone(actual), artifacts = changed.tables.find(table => table.name === "artifacts");
    artifacts.rows = []; // Entire table is outside the claimed comparison, not selected columns with wildcard timestamps.
    const result = compare(model, changed);
    assert.equal(result.type, "C149_PARTIAL_PRE_RETENTION_DIAGNOSTIC_MATCH");
    assert.equal(result.completeSqlAndFiles, false);
    assert.equal(result.ownerContinuationAllowed, false);
    assert.equal(result.exclusionReason, "ORIGINAL_RECORD_ARTIFACT_PREWRITE_CLOCK_MISSING");
  });
  it("refuses a cloned expected model and the retention envelope instead of its logical-state payload", () => {
    assert.throws(() => compare(structuredClone(model), actual), /C149_PRE_RETENTION_PREDICTION_REFUSED/);
    assert.throws(() => compare(model, envelope), /C149_PRE_RETENTION_PREDICTION_REFUSED/);
  });
});
