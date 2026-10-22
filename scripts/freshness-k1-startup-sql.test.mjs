// Actual original CatalogLedger transactions in disposable TEST state; no configured child or live-cycle claim.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, it } from "vitest";
import { inspectPilotReadonlyLogicalState } from "./freshness-pilot-readonly-snapshot.mjs";
import { assertK1OriginalFailedStartupSql } from "./freshness-k1-startup-sql.mjs";
let root, ledger, before, after, frame;
const sourceIds = ["TEST-source-b", "TEST-source-a"];
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const tbl = (state, name) => state.tables.find(value => value.name === name);
const col = (table, name) => table.columns.findIndex(value => value.name === name);
const decode = value => Buffer.from(value[1], "hex").toString("utf8");
const cellText = value => ["text", Buffer.from(value).toString("hex").toUpperCase()];
const check = (patch = {}) => assertK1OriginalFailedStartupSql({ before, after, frame, sourceIds, ...patch });
beforeAll(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "K1-startup-SQL-TEST-"))); fs.chmodSync(root, 0o700);
  const runtime = path.join(root, "runtime"), stateRoot = path.join(root, "state");
  fs.mkdirSync(stateRoot, { mode: 0o700 });
  const archive = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL("./runtime-patches/base-runtime.json.gz", import.meta.url))));
  for (const [name, encoded] of archive) {
    const target = path.join(runtime, name);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, Buffer.from(encoded, "base64"), { flag: "wx", mode: 0o600 });
  }
  assert.equal(hash(fs.readFileSync(path.join(runtime, "lib/control-plane.mjs"))), "627fdfd6a3b1d67aaa054a3d795b57415101ce71ea2d956c1c3b38d4d59892fd");
  const { CatalogLedger } = await import(pathToFileURL(path.join(runtime, "lib/control-plane.mjs")).href);
  let now = "2026-10-22T12:00:00.000Z"; // Explicit fixed TEST clock, never an operational receipt date.
  ledger = new CatalogLedger(path.join(stateRoot, "catalog-control.sqlite"), {
    clock: () => new Date(now), officialHostTrustPolicy: null, watcherTransportTrustPolicy: null,
  });
  ledger.setMeta("registry_hash", "a".repeat(64)); ledger.setMeta("surface_hash", "b".repeat(64));
  for (const [index, id] of [...sourceIds, "TEST-inactive"].entries()) ledger.db.prepare(
    "INSERT INTO sources(source_id,registry_hash,fetch_mode,recipe_version,active,registry_json,accepted_hash,probation_successes,probation_required,updated_at) VALUES(?,?,'HTTP',?,?,'{}',?,7,3,?)"
  ).run(id, String(index + 1).repeat(64), "TEST-recipe-" + index, index < 2 ? 1 : 0, index === 0 ? "c".repeat(64) : null, now);
  const old = ledger.beginAttempt({ runKind: "FULL", epoch: now.slice(0, 10), sourceIds });
  ledger.failAttempt(old.attemptId, "TEST_PRIOR_FAILURE");
  ledger.db.exec("UPDATE attempts SET rowid=7; UPDATE source_probation_attempts SET rowid=rowid+19; "
    + "UPDATE sources SET probation_successes=7; CREATE TABLE unrelated(i INTEGER,r REAL,t TEXT,b BLOB); "
    + "INSERT INTO unrelated VALUES(9223372036854775807,1.0000000000000002,CAST(X'ff80' AS TEXT),X'00ff')");
  for (const name of fs.readdirSync(stateRoot)) fs.chmodSync(path.join(stateRoot, name), 0o600);
  before = (await inspectPilotReadonlyLogicalState(stateRoot)).logicalState;
  now = "2026-10-22T12:01:00.000Z";
  const attemptInput = { runKind: "FULL", epoch: now.slice(0, 10), sourceIds: [...sourceIds] };
  const attempt = ledger.beginAttempt(attemptInput);
  now = "2026-10-22T12:01:01.000Z";
  ledger.failAttempt(attempt.attemptId, "K1_TEST_STARTUP_HELD");
  ledger.close(); ledger = null;
  after = (await inspectPilotReadonlyLogicalState(stateRoot)).logicalState;
  frame = { attemptInput, attempt, failureAt: now };
});
afterAll(() => { ledger?.close(); if (root) fs.rmSync(root, { recursive: true, force: true }); });
it("accepts only original FAILED transaction with two RESETs, retained prior rows, sparse rowids and inactive source unchanged", () => {
  const beforeBytes = JSON.stringify(before), afterBytes = JSON.stringify(after), frameBytes = JSON.stringify(frame);
  assert.equal(check(), undefined);
  assert.equal(JSON.stringify(before), beforeBytes); assert.equal(JSON.stringify(after), afterBytes); assert.equal(JSON.stringify(frame), frameBytes);
  const attempts = tbl(after, "attempts"), probation = tbl(after, "source_probation_attempts");
  assert.equal(attempts.rows.find(row => decode(row[1][col(attempts, "attempt_id")]) === frame.attempt.attemptId)[0], "8");
  assert.deepEqual(probation.rows.filter(row => decode(row[1][0]) === frame.attempt.attemptId).map(row => row[0]), ["22", "23"]);
});
for (const kind of ["extra-row", "missing-reset", "duplicate-reset", "reset-rowid", "reset-observed-hash", "reset-accepted-hash",
  "reset-registry-hash", "reset-recipe", "reset-time", "wrong-reset-source", "attempt-rowid", "attempt-state", "attempt-error", "attempt-published",
  "prior-attempt", "inactive-source", "source-other-column", "source-probation", "source-time", "unrelated-integer", "unrelated-real", "unrelated-text", "unrelated-blob",
  "extra-table", "schema-rootpage", "schema-sql", "schema-rowid", "pragma"]) it("refuses unmodeled " + kind + " while preserving supplied evidence", () => {
  const changed = structuredClone(after), attempts = tbl(changed, "attempts"), sources = tbl(changed, "sources"), probation = tbl(changed, "source_probation_attempts");
  const attempt = attempts.rows.find(row => decode(row[1][0]) === frame.attempt.attemptId);
  const reset = probation.rows.find(row => decode(row[1][0]) === frame.attempt.attemptId);
  const active = sources.rows.find(row => decode(row[1][0]) === sourceIds[0]);
  if (kind === "extra-row") tbl(changed, "unrelated").rows.push(["2", structuredClone(tbl(changed, "unrelated").rows[0][1])]);
  if (kind === "missing-reset") probation.rows.splice(probation.rows.indexOf(reset), 1);
  if (kind === "duplicate-reset") probation.rows.push(structuredClone(reset));
  if (kind === "reset-rowid") reset[0] = "24";
  const resetChanges = { "reset-observed-hash": ["observed_hash", "d".repeat(64)], "reset-accepted-hash": ["accepted_hash", "e".repeat(64)],
    "reset-registry-hash": ["source_registry_hash", "f".repeat(64)], "reset-recipe": ["recipe_version", "TEST-other"],
    "reset-time": ["recorded_at", frame.attempt.startedAt], "wrong-reset-source": ["source_id", "TEST-inactive"] };
  if (resetChanges[kind]) { const [name, value] = resetChanges[kind]; reset[1][col(probation, name)] = cellText(value); }
  if (kind === "attempt-rowid") attempt[0] = "9";
  for (const [key, name, value] of [["attempt-state", "state", "RUNNING"], ["attempt-error", "error_code", "TEST_OTHER"],
    ["attempt-published", "published_at", frame.failureAt]]) if (kind === key) attempt[1][col(attempts, name)] = cellText(value);
  if (kind === "prior-attempt") attempts.rows.find(row => row !== attempt)[1][col(attempts, "error_code")] = cellText("TEST_CHANGED");
  if (kind === "inactive-source") sources.rows.find(row => decode(row[1][0]) === "TEST-inactive")[1][col(sources, "updated_at")] = cellText(frame.failureAt);
  if (kind === "source-other-column") active[1][col(sources, "registry_json")] = cellText('{"changed":true}');
  if (kind === "source-probation") active[1][col(sources, "probation_successes")] = ["integer", "1"];
  if (kind === "source-time") active[1][col(sources, "updated_at")] = cellText(frame.attempt.startedAt);
  if (kind.startsWith("unrelated-")) {
    const index = ["integer", "real", "text", "blob"].indexOf(kind.slice(10));
    tbl(changed, "unrelated").rows[0][1][index][1] += "00";
  }
  if (kind === "extra-table") changed.tables.push({ name: "TEST-unknown", columns: [], rows: [] });
  if (kind === "schema-rootpage") changed.schema[0].rootpage = "999";
  if (kind === "schema-sql") changed.schema[0].sql += " ";
  if (kind === "schema-rowid") changed.schema[0].rowid = "999";
  if (kind === "pragma") changed.pragmas.user_version += 1;
  const retained = JSON.stringify(changed); assert.throws(() => check({ after: changed }), /K1_TEST_STARTUP_SQL_REFUSED/);
  assert.equal(JSON.stringify(changed), retained);
});
for (const kind of ["foreign-source", "duplicate-source", "foreign-registry", "foreign-surface", "wrong-count", "wrong-epoch", "invalid-uuid", "time-order", "extra-attempt-input", "extra-attempt-receipt", "running-baseline", "unpublished-commit-baseline", "rowid-exhaustion"])
  it("refuses startup precondition " + kind, () => {
    const changed = structuredClone(frame), baseline = structuredClone(before), observed = structuredClone(after); let ids = sourceIds;
    if (kind === "foreign-source") ids = [sourceIds[0], "TEST-other"];
    if (kind === "duplicate-source") ids = [sourceIds[0], sourceIds[0]];
    if (kind === "foreign-registry") changed.attempt.registryHash = "d".repeat(64);
    if (kind === "foreign-surface") changed.attempt.surfaceHash = "d".repeat(64);
    if (kind === "wrong-count") changed.attempt.scopedSourceCount = 1;
    if (kind === "wrong-epoch") changed.attemptInput.epoch = changed.attempt.epoch = "2026-10-21";
    if (kind === "invalid-uuid") changed.attempt.attemptId = "full-TEST-forged";
    if (kind === "time-order") changed.failureAt = "2026-10-22T11:00:00.000Z";
    if (kind === "extra-attempt-input") changed.attemptInput.delta = [];
    if (kind === "extra-attempt-receipt") changed.attempt.captureAllowed = true;
    if (["running-baseline", "unpublished-commit-baseline"].includes(kind)) {
      const priorId = tbl(baseline, "attempts").rows[0][0], state = kind === "running-baseline" ? "RUNNING" : "COMMITTED";
      for (const value of [baseline, observed]) { const attempts = tbl(value, "attempts");
        attempts.rows.find(row => row[0] === priorId)[1][col(attempts, "state")] = cellText(state); }
    }
    if (kind === "rowid-exhaustion") tbl(baseline, "attempts").rows[0][0] = "9223372036854775807";
    assert.throws(() => check({ before: baseline, after: observed, frame: changed, sourceIds: ids }), /K1_TEST_STARTUP_SQL_REFUSED/);
  });
