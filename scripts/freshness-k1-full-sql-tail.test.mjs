// Synthetic SQL-engine differential only. Retained SQL is an INITIAL state; no missing C149 clock is recovered or inferred.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, describe, it } from "vitest";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
import { predictOriginalFullSqlTail as predict, compareOriginalFullSqlTail as compare } from "./freshness-k1-full-sql-tail.mjs";
const evidenceRoot = process.env.CURRENT884_C149_EVIDENCE_ROOT;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const decode = cell => cell[0] === "null" ? null : cell[0] === "integer" ? Number(cell[1]) : Buffer.from(cell[1], "hex").toString("utf8");
const encode = value => value === null ? ["null"] : typeof value === "number" ? ["integer", String(value)] : ["text", Buffer.from(value).toString("hex").toUpperCase()];
const names = ["retention-health.json", "source-observations.json", "work-plan.json", "run-summary.json", "request-admission.txt"];
const q = value => '"' + value.replaceAll('"', '""') + '"';
function fixture(document) {
  const initial = structuredClone(document.logicalAtRetention.logicalState), id = document.frame.attempt.attemptId, root = path.dirname(document.frame.namespace);
  const stateRoot = path.dirname(path.dirname(root)), base = Date.parse("2026-10-22T17:00:00.000Z"), clock = offset => new Date(base + offset).toISOString();
  const selected = document.frame.trace.slice(document.frame.trace.findIndex(row => row.method === "buildWorkPlan"));
  const by = name => selected.filter(row => row.method === name), plan = structuredClone(by("buildWorkPlan")[0]), preview = structuredClone(by("previewAttemptCommitState")[0]);
  plan.clocks = Array.from({ length: 10 }, (_, i) => clock(i + 1));
  plan.uuids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  preview.clocks = Array.from({ length: 8 }, (_, i) => clock(i + 11));
  const trace = [plan, preview], artifactTexts = names.map((name, i) => ({ name, text: i === 4 ? "SYNTHETIC_JOURNAL_ONLY\n" : canonical({ type: "SYNTHETIC_ARTIFACT_ONLY", name, transport: { hostScheduler: { totalWaitMs: 499.71500000000015 } } }) + "\n" }));
  for (const [i, artifact] of artifactTexts.entries()) {
    const mediaType = i === 4 ? "text/plain" : "application/json", value = i === 4 ? artifact.text : JSON.parse(artifact.text), stagedPath = path.join(stateRoot, "artifacts/inflight", id, artifact.name);
    trace.push({ method: "writeArtifact", arguments: i === 4 ? [id, artifact.name, value, mediaType] : [id, artifact.name, value], clocks: [], uuids: ["00000000-0000-4000-8000-" + String(i + 10).padStart(12, "0")], returned: null, completed: true });
    trace.push({ method: "recordArtifact", arguments: [id, { name: artifact.name, sha256: hash(artifact.text), byteLength: Buffer.byteLength(artifact.text), mediaType, stagedPath }], clocks: [clock(20 + i)], uuids: [], returned: null, completed: true });
  }
  const commit = structuredClone(by("commitAttempt")[0]); commit.clocks = [clock(60)]; commit.arguments[1].durationMs = 1019;
  const nested = structuredClone(preview); nested.clocks = Array.from({ length: 8 }, (_, i) => clock(40 + i));
  const publish = structuredClone(by("publish")[0]); publish.clocks = [clock(61)];
  const mark = structuredClone(by("markPublished")[0]); mark.clocks = Array.from({ length: 6 }, (_, i) => clock(62 + i)); mark.arguments[2] = clock(61);
  const remote = structuredClone(by("upsertRemoteDelivery")[0]); remote.clocks = [clock(69)]; remote.arguments[1].nextRetryAt = new Date(base + 68 + 15 * 60000).toISOString();
  trace.push(commit, nested, publish, mark, remote);
  for (const [i, row] of trace.entries()) { row.index = i; row.returned = null; }
  return { preRetention: initial, stateRoot, attemptId: id, trace, artifactTexts, startedMs: base - 1000, summaryMs: base + 19, retryClockMs: base + 68 };
}
function sqlEngineTarget(input) {
  const db = new DatabaseSync(":memory:"), state = structuredClone(input.preRetention), id = input.attemptId;
  const read = name => db.prepare("SELECT * FROM " + q(name)).all();
  const reset = timestamp => {
    for (const source of db.prepare("SELECT * FROM sources WHERE active=1 ORDER BY source_id").all()) {
      const observation = db.prepare("SELECT * FROM observations WHERE source_id=? AND attempt_id=?").get(source.source_id, id);
      db.prepare("INSERT INTO source_probation_attempts(attempt_id,source_id,epoch,outcome,observed_hash,accepted_hash,source_registry_hash,recipe_version,reason_code,recorded_at) VALUES (?,?,?,'RESET',?,?,?,?,?,?) ON CONFLICT(attempt_id,source_id) DO NOTHING")
        .run(id, source.source_id, db.prepare("SELECT epoch FROM attempts WHERE attempt_id=?").get(id).epoch, observation.observed_hash, source.accepted_hash, source.registry_hash, source.recipe_version, "STATUS_NOT_UNCHANGED", timestamp);
      db.prepare("UPDATE sources SET probation_successes=0,updated_at=? WHERE source_id=?").run(timestamp, source.source_id);
    }
  };
  try {
    db.exec("PRAGMA foreign_keys=OFF");
    for (const entry of state.schema.filter(s => s.type === "table" && s.sql)) db.exec(entry.sql);
    for (const t of state.tables) {
      const sql = "INSERT INTO " + q(t.name) + "(rowid," + t.columns.map(c => q(c.name)).join(",") + ") VALUES (" + Array(t.columns.length + 1).fill("?").join(",") + ")";
      for (const [rowid, cells] of t.rows) db.prepare(sql).run(BigInt(rowid), ...cells.map(decode));
    }
    for (const entry of state.schema.filter(s => s.type === "index" && s.sql)) db.exec(entry.sql);
    const plan = input.trace[0], surfaces = db.prepare("SELECT * FROM surfaces WHERE active=1 ORDER BY surface_id").all();
    for (const [i, surface] of surfaces.entries()) {
      const payload = { discoveredSurfaceId: surface.surface_id, reasonCode: surface.classification_status };
      const fingerprint = hash(canonical({ category: "UNOWNED_SURFACE", sourceId: null, factId: null, surfaceId: surface.surface_id, observationHash: null, payload }));
      db.prepare("INSERT INTO events(event_id,fingerprint,category,severity,source_id,fact_id,surface_id,attempt_id,observation_hash,accepted_hash_at_creation,status,payload_json,created_at,updated_at) VALUES (?,?,'UNOWNED_SURFACE','CRITICAL',NULL,NULL,?,NULL,NULL,NULL,'PENDING',?,?,?)")
        .run("evt-" + plan.uuids[i], fingerprint, surface.surface_id, canonical(payload), plan.clocks[2], plan.clocks[2]);
    }
    // The original savepoint rolls back both probation rows and their rowid allocation.
    db.exec("SAVEPOINT post_probation_preview"); reset(input.trace[1].clocks[0]); db.exec("ROLLBACK TO post_probation_preview; RELEASE post_probation_preview");
    for (let i = 0; i < 5; i++) {
      const record = input.trace[3 + 2 * i], a = record.arguments[1];
      db.prepare("INSERT INTO artifacts(attempt_id,name,sha256,byte_length,media_type,staged_path,created_at) VALUES (?,?,?,?,?,?,?)").run(id, a.name, a.sha256, a.byteLength, a.mediaType, a.stagedPath, record.clocks[0]);
    }
    db.exec("SAVEPOINT post_probation_preview"); reset(input.trace[13].clocks[0]); db.exec("ROLLBACK TO post_probation_preview; RELEASE post_probation_preview");
    const commit = input.trace[12]; db.prepare("UPDATE attempts SET state='COMMITTED',completed_at=?,summary_json=? WHERE attempt_id=?").run(commit.clocks[0], canonical(commit.arguments[1]), id);
    const publish = input.trace[14], mark = input.trace[15], destination = mark.arguments[1]; reset(mark.clocks[0]);
    db.prepare("UPDATE attempts SET published_at=?,artifact_path=? WHERE attempt_id=?").run(publish.clocks[0], destination, id);
    for (const artifact of read("artifacts")) db.prepare("UPDATE artifacts SET published_path=? WHERE attempt_id=? AND name=?").run(path.join(destination, artifact.name), id, artifact.name);
    const remote = input.trace[16], fields = remote.arguments[1];
    db.prepare("INSERT INTO remote_deliveries(delivery_id,attempt_id,endpoint_hash,status,attempt_count,http_status,error_code,response_hash,next_retry_at,created_at,updated_at,delivered_at) VALUES (?,?,NULL,'CONFIG_MISSING',1,NULL,?,NULL,?,?,?,NULL)")
      .run("remote:" + id, id, fields.errorCode, fields.nextRetryAt, remote.clocks[0], remote.clocks[0]);
    for (const t of state.tables) {
      t.rows = db.prepare("SELECT rowid AS _testRowid,* FROM " + q(t.name)).all().map(row => [String(row._testRowid), t.columns.map(c => encode(row[c.name]))]);
      t.rows.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
    }
    return state;
  } finally { db.close(); }
}
it("refuses caller-created models", () => { assert.throws(() => compare({ expected: {} }, {})); });
describe.runIf(Boolean(evidenceRoot))("synthetic complete23-table SQL tail mechanics", () => {
  let input, target, model;
  beforeAll(() => {
    const bytes = fs.readFileSync(path.join(evidenceRoot, "C149-original-full-public-diagnostic-v8.json"));
    assert.equal(hash(bytes), "dcca395a692302d1338b02bc06ade908d9aab7606b2371775a29a8ecee968de9");
    input = fixture(JSON.parse(bytes).diagnostic); target = sqlEngineTarget(input); model = predict(input);
  });
  it("matches independent in-memory SQLite execution across every complete typed table", () => {
    assert.equal(compare(model, target).comparedTables, 23); assert.deepEqual(compare(model, target).excludedTables, []);
    for (const key of ["completeSqlAndFiles", "preRetentionProvenanceQualified", "artifactBytesQualified", "workPlanQualified", "ownerContinuationAllowed", "executionAuthority", "counted"]) assert.equal(model[key], false);
    assert.equal(model.expected.tables.find(t => t.name === "artifacts").rows.length, 8);
    const probation = model.expected.tables.find(t => t.name === "source_probation_attempts");
    assert.deepEqual(probation.rows.map(([id]) => id), ["1", "2"]); assert.equal(Object.isFrozen(model.expected.tables), true);
  });
  it.each("artifacts attempts candidate_capture_receipts capture_objects census_checks events manifest_mutation_receipts observation_documents observation_fetch_passes observation_transport_provenance observations remote_deliveries schema_meta source_facts source_probation_attempts source_urls sources surface_checks surface_maintenance surface_slow_review_cycles surfaces verified_packet_evidence verified_packets".split(" "))("refuses any changed row in %s including unchanged baseline tables", name => {
    const changed = structuredClone(target), table = changed.tables.find(t => t.name === name);
    if (table.rows.length) table.rows[0][0] = "999999"; else table.rows.push(["1", table.columns.map(() => ["null"])]);
    assert.throws(() => compare(model, changed));
  });
  it.each(["schema", "pragma", "missing-table", "cloned-model"])("refuses %s comparison substitutions", fault => {
    const changed = structuredClone(target); if (fault === "schema") changed.schema[0].sql += " "; if (fault === "pragma") changed.pragmas.user_version++;
    if (fault === "missing-table") changed.tables.pop(); assert.throws(() => compare(fault === "cloned-model" ? structuredClone(model) : model, changed));
  });
  it.each([
    ["missing original artifact temp UUID", x => { x.trace[2].uuids = []; }],
    ["extra original artifact temp UUID", x => { x.trace[2].uuids.push("00000000-0000-4000-8000-000000000099"); }],
    ["non-finite JSON transport", x => { x.trace[2].arguments[2].transport.hostScheduler.totalWaitMs = Number.POSITIVE_INFINITY; }],
    ["registry drift", x => { const t = x.preRetention.tables.find(t => t.name === "schema_meta"), i = t.columns.findIndex(c => c.name === "value"); t.rows.find(([, cells]) => decode(cells[0]) === "registry_hash")[1][i] = encode("a".repeat(64)); }],
    ["missing artifact clock", x => { x.trace[3].clocks = []; }],
    ["extra entropy", x => { x.trace[3].uuids = ["00000000-0000-4000-8000-000000000099"]; }],
    ["out of order original clock", x => { x.trace[13].clocks[0] = x.trace[0].clocks[0]; }],
    ["artifact digest", x => { x.trace[3].arguments[1].sha256 = "a".repeat(64); }],
    ["artifact byte change", x => { x.artifactTexts[0].text += " "; }],
    ["remote retry clock", x => { x.retryClockMs++; }],
    ["summary duration", x => { x.summaryMs++; }],
    ["summary currentness", x => { x.trace[12].arguments[1].fullCurrent = true; }],
    ["foreign publication path", x => { x.trace[15].arguments[1] += "-other"; }],
    ["extra table", x => { x.preRetention.tables.push(structuredClone(x.preRetention.tables[0])); }],
    ["epoch conflict", x => { const t = x.preRetention.tables.find(t => t.name === "attempts"); t.rows[0][1][2] = encode("2000-01-01"); }],
  ])("refuses %s input", (label, change) => { const changed = structuredClone(input); change(changed); assert.throws(() => predict(changed)); });
  it("admits native fractional transport JSON with matching original artifact hash and length", () => {
    assert.equal(JSON.parse(input.artifactTexts[1].text).transport.hostScheduler.totalWaitMs, 499.71500000000015);
    assert.equal(compare(predict(input), target).comparedTables, 23);
  });
  it("rejects proxies without invoking their traps", () => {
    let calls = 0; const proxy = new Proxy(structuredClone(input), { getPrototypeOf() { calls++; return Object.prototype; }, ownKeys() { calls++; return []; } });
    assert.throws(() => predict(proxy)); assert.equal(calls, 0);
  });
  it("does not invoke getters", () => { let calls = 0; const changed = structuredClone(input); Object.defineProperty(changed, "trace", { enumerable: true, get() { calls++; return []; } }); assert.throws(() => predict(changed)); assert.equal(calls, 0); });
});
