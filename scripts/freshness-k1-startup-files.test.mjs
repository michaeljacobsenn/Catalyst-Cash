// Original lock/ledger/publisher/proof operations in private TEMP only; not the configured entry or an authority witness.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, it } from "vitest";
import { inspectPilotReadonlyLogicalState } from "./freshness-pilot-readonly-snapshot.mjs";
import { writeAccountingProof } from "./freshness-pilot-anchor-build.mjs";
import { assertK1OriginalFailedStartupFiles } from "./freshness-k1-startup-files.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const inventory = root => {
  const rows = new Map();
  const walk = file => {
    const stat = fs.lstatSync(file, { bigint: true });
    const value = { kind: stat.isDirectory() ? "directory" : "file",
      identity: ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(name => String(stat[name])) };
    if (stat.isFile()) value.sha256 = hash(fs.readFileSync(file));
    rows.set(file, value);
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name));
  };
  walk(root); return rows;
};
let root, control, fixture;
const sourceIds = ["TEST-source-b", "TEST-source-a"];
async function originalOperations(existing) {
  const stateRoot = path.join(root, existing ? "existing-state" : "new-state"), runtime = path.join(root, "runtime");
  fs.mkdirSync(stateRoot, { mode: 0o700 });
  fs.mkdirSync(path.join(stateRoot, "retained-directory"), { mode: 0o700 });
  const journal = path.join(stateRoot, "pilot-anchor-renewal"); fs.mkdirSync(journal, { mode: 0o700 });
  fs.writeFileSync(path.join(journal, "retained.json"), '{"TEST":"retained"}', { flag: "wx", mode: 0o600 });
  const file = path.join(stateRoot, "catalog-control.sqlite"), now = new Date().toISOString();
  const open = () => new control.CatalogLedger(file, { clock: () => new Date(now), officialHostTrustPolicy: null, watcherTransportTrustPolicy: null });
  let ledger = open(); fs.chmodSync(file, 0o600);
  ledger.setMeta("registry_hash", "a".repeat(64)); ledger.setMeta("surface_hash", "b".repeat(64));
  for (const id of sourceIds) ledger.db.prepare("INSERT INTO sources(source_id,registry_hash,fetch_mode,recipe_version,active,registry_json,probation_successes,probation_required,updated_at) VALUES(? ,?,'HTTP','TEST-v1',1,'{}',2,3,?)").run(id, "c".repeat(64), now);
  if (existing) {
    new control.AttemptPublisher(path.join(stateRoot, "artifacts"), ledger);
    fs.mkdirSync(path.join(journal, "capture-proofs"), { mode: 0o700 });
  }
  ledger.close(); ledger = null;
  const logicalBefore = (await inspectPilotReadonlyLogicalState(stateRoot)).logicalState, before = inventory(stateRoot);
  const proofPath = path.join(journal, "capture-proofs", "accounting-proof-20261022T000000000Z-abcdef01.json");
  let proofBytes;
  const originalWrite = fs.writeFileSync;
  fs.writeFileSync = function (file, data, ...args) { if (file === proofPath) proofBytes = data; return originalWrite.call(fs, file, data, ...args); };
  try { writeAccountingProof(proofPath, { ledgerPath: path.join(root, "TEST-ledger.jsonl"), campaign: "pilot-record-anchor-capture",
    accountingModule: path.join(runtime, "lib/acquisition-grant-ledger.mjs"), maximumStarts: 4, openingStarts: 884 }); }
  finally { fs.writeFileSync = originalWrite; }
  const lock = new control.AtomicRunLock(stateRoot); lock.acquire();
  let attemptInput, attempt, namespace;
  try {
    ledger = open(); const publisher = new control.AttemptPublisher(path.join(stateRoot, "artifacts"), ledger);
    attemptInput = { runKind: "FULL", epoch: now.slice(0, 10), sourceIds: [...sourceIds] };
    attempt = ledger.beginAttempt(attemptInput); namespace = publisher.begin(attempt.attemptId);
    ledger.failAttempt(attempt.attemptId, "K1_TEST_STARTUP_HELD");
  } finally { ledger?.close(); lock.release(); }
  const logicalAfter = (await inspectPilotReadonlyLogicalState(stateRoot)).logicalState, after = inventory(stateRoot);
  return { before, after, stateRoot, proofPath, logicalBefore, logicalAfter, sourceIds,
    frame: { attemptInput, attempt, namespace, proofBytes, failureAt: now, failureSucceeded: true, ledgerClosed: true, released: true,
      executionAuthority: false, captureAllowed: false } };
}
beforeAll(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "K1-startup-files-TEST-"))); fs.chmodSync(root, 0o700);
  const runtime = path.join(root, "runtime");
  const archive = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL("./runtime-patches/base-runtime.json.gz", import.meta.url))));
  for (const [name, encoded] of archive) {
    const target = path.join(runtime, name); fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, Buffer.from(encoded, "base64"), { flag: "wx", mode: 0o600 });
  }
  assert.equal(hash(fs.readFileSync(path.join(runtime, "lib/control-plane.mjs"))), "627fdfd6a3b1d67aaa054a3d795b57415101ce71ea2d956c1c3b38d4d59892fd");
  control = await import(pathToFileURL(path.join(runtime, "lib/control-plane.mjs")).href);
  fixture = await originalOperations(false);
});
afterAll(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });
it("accepts complete original closed FAILED startup effects with new publisher/proof directories and no returned permission", () => {
  const prior = JSON.stringify([...fixture.before]), current = JSON.stringify([...fixture.after]);
  assert.equal(assertK1OriginalFailedStartupFiles(fixture), undefined);
  assert.equal(JSON.stringify([...fixture.before]), prior); assert.equal(JSON.stringify([...fixture.after]), current);
});
it("accepts existing publisher/proof directory identities while admitting only their necessary metadata changes", async () => {
  assert.equal(assertK1OriginalFailedStartupFiles(await originalOperations(true)), undefined);
});
for (const kind of ["extra-file", "deleted-retained", "changed-retained", "retained-inode", "changed-directory", "database-inode", "database-mode", "database-hardlink",
  "new-wal", "new-shm", "new-journal", "prior-wal", "prior-shm", "retained-lock", "proof-bytes", "proof-size", "proof-mode", "proof-hardlink", "proof-inode-owner",
  "missing-namespace", "namespace-file", "namespace-content", "extra-publisher-file", "missing-publisher-child", "unrelated-sql", "cleanup-not-confirmed", "capture-permission"])
  it("refuses " + kind + " without changing evidence", () => {
    const value = structuredClone(fixture), db = path.join(value.stateRoot, "catalog-control.sqlite");
    const retained = path.join(value.stateRoot, "pilot-anchor-renewal", "retained.json"), copy = () => structuredClone(value.after.get(value.proofPath));
    if (kind === "extra-file") value.after.set(path.join(value.stateRoot, "unknown"), copy());
    if (kind === "deleted-retained") value.after.delete(retained);
    if (kind === "changed-retained") value.after.get(retained).sha256 = "f".repeat(64);
    if (kind === "retained-inode") value.after.get(retained).identity[1] += "1";
    if (kind === "changed-directory") value.after.get(path.join(value.stateRoot, "retained-directory")).identity[6] += "1";
    if (kind === "database-inode") value.after.get(db).identity[1] += "1";
    if (kind === "database-mode") value.after.get(db).identity[3] = String(0o100644);
    if (kind === "database-hardlink") value.after.get(db).identity[4] = "2";
    for (const suffix of ["wal", "shm", "journal"]) if (kind === "new-" + suffix) value.after.set(db + "-" + suffix, copy());
    for (const suffix of ["wal", "shm"]) if (kind === "prior-" + suffix) value.before.set(db + "-" + suffix, copy());
    if (kind === "retained-lock") value.after.set(path.join(value.stateRoot, ".run-lock"), value.after.get(value.frame.namespace));
    if (kind === "proof-bytes") value.after.get(value.proofPath).sha256 = "f".repeat(64);
    if (kind === "proof-size") value.after.get(value.proofPath).identity[5] = "0";
    if (kind === "proof-mode") value.after.get(value.proofPath).identity[3] = String(0o100644);
    if (kind === "proof-hardlink") value.after.get(value.proofPath).identity[4] = "2";
    if (kind === "proof-inode-owner") value.after.get(value.proofPath).identity[2] += "1";
    if (kind === "missing-namespace") value.after.delete(value.frame.namespace);
    if (kind === "namespace-file") value.after.set(value.frame.namespace, copy());
    if (kind === "namespace-content") value.after.set(path.join(value.frame.namespace, "forbidden"), copy());
    if (kind === "extra-publisher-file") value.after.set(path.join(value.stateRoot, "artifacts", "attempts", "unknown"), copy());
    if (kind === "missing-publisher-child") value.after.delete(path.join(value.stateRoot, "artifacts", "diagnostics"));
    if (kind === "unrelated-sql") value.logicalAfter.pragmas.user_version++;
    if (kind === "cleanup-not-confirmed") value.frame.ledgerClosed = false;
    if (kind === "capture-permission") value.frame.captureAllowed = true;
    const stable = JSON.stringify({ before: [...value.before], after: [...value.after], frame: value.frame });
    assert.throws(() => assertK1OriginalFailedStartupFiles(value), /K1_TEST_STARTUP_(FILES|SQL)_REFUSED/);
    assert.equal(JSON.stringify({ before: [...value.before], after: [...value.after], frame: value.frame }), stable);
  });
