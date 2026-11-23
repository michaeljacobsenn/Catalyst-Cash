// Pure synthetic inventory scenarios only; no original retention clocks are synthesized or native cycles executed.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { it } from "vitest";
import { predictOriginalScopedFreshRetention as predictScoped, predictOriginalRetainedFreshRetention as predictRetained,
  predictOriginalFullFreshRetention as predict, compareOriginalFullFreshRetention as compare } from "./freshness-k1-full-retention-prediction.mjs";
const DAY = 86400000, root = "/TEST/private/state", now = 500 * DAY + 10000, id = "full-TEST";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function fixture() {
  const inventory = [], paths = {}, age = String(BigInt(now - 1000) * 1000000n);
  const dir = relative => { const file = root + (relative ? "/" + relative : ""); inventory.push([file, { kind: "directory", identity: ["1", String(inventory.length + 1), "501", "16832", "2", "64", age, age] }]); return file; };
  const file = (relative, text) => { const file = root + "/" + relative, bytes = Buffer.from(text); inventory.push([file, { kind: "file", identity: ["1", String(inventory.length + 1), "501", "33152", "1", String(bytes.length), age, age], sha256: hash(bytes) }]); return file; };
  for (const name of ["", "untrusted", "untrusted/attempts", "untrusted/attempts/" + id, "untrusted/objects", "artifacts", "artifacts/attempts", "artifacts/diagnostics", "artifacts/inflight", "artifacts/inflight/" + id, "gateway", "gateway/proposals", "rollback"]) dir(name);
  paths.database = file("catalog-control.sqlite", "sqlite"); paths.wal = file("catalog-control.sqlite-wal", "wal"); paths.shm = file("catalog-control.sqlite-shm", "shm");
  const objectHash = "a".repeat(64); paths.object = file("untrusted/objects/" + objectHash + ".gz", "gzipfixture");
  const text = JSON.stringify({ schemaVersion: 4, captures: [{ objectHash, rawObjectHash: objectHash, receiptObjectHash: null }] }) + "\n";
  paths.metadata = file("untrusted/attempts/" + id + "/source." + hash(text) + ".json", text);
  paths.checkpoint = file("artifacts/inflight/" + id + "/checkpoint.json", "{}\n"); paths.journal = file("artifacts/inflight/" + id + "/request-admission.txt", "limits\n");
  paths.packet = file("gateway/proposals/proposal.json", "{}\n");
  const pins = { attemptIds: [id], captureMetadataPaths: [paths.metadata], captureObjectHashes: [objectHash], packetPaths: [paths.packet], artifactPaths: [] };
  const options = { stateRoot: root, inventory, metadata: [{ path: paths.metadata, text }], expectedPins: pins,
    captureInput: { stateRoot: root, nowMs: now, captureRetentionDays: 45, softQuotaBytes: 2 * 1024 ** 3, hardQuotaBytes: 4 * 1024 ** 3, pins },
    operationalInput: { stateRoot: root, nowMs: now + 1, attemptRetentionDays: 400, diagnosticRetentionDays: 90, inflightRetentionDays: 7, gatewayRetentionDays: 400, rollbackRetentionDays: 90,
      softQuotaBytes: 1024 ** 3, hardQuotaBytes: 2 * 1024 ** 3, pins, activeAttemptIds: [id] } };
  return { options, paths, dir, file, entry: p => inventory.find(([file]) => file === p)[1], metadataBytes: Buffer.byteLength(text) };
}
it("predicts zero deletion and exact independent file-byte usage, ignoring directory stat sizes", () => {
  const f = fixture(), model = predict(f.options), expected = model.expected;
  assert.deepEqual(expected.capture.retainedBytes, { attemptMetadata: f.metadataBytes, captureObjects: 11, total: f.metadataBytes + 11 });
  assert.deepEqual(expected.operational.retainedBytes, { attemptArtifacts: 0, diagnostics: 0, inflight: 10, gatewayPackets: 3, rollbackBundles: 0, sqlite: 12, total: 25 });
  assert.deepEqual(expected.capture.retainedPins, { metadataFiles: 1, objectHashes: 1 });
  assert.deepEqual(expected.operational.retainedPins, { attemptIds: 1, gatewayPackets: 1, rollbackBundles: 0 });
  assert.equal(expected.capture.removedMetadataFiles, 0); assert.equal(expected.operational.removedInflight, 0);
  assert.equal(expected.capture.quota.status, "WITHIN_LIMIT"); assert.equal(expected.operational.unresolvedInflight.namespaces, 0);
  assert.equal(model.completeSqlAndFiles, false); assert.equal(model.executionAuthority, false); assert.equal(model.counted, false);
  assert.equal(Object.isFrozen(expected.capture.retainedBytes), true);
  assert.equal(compare(model, expected).ownerContinuationAllowed, false);
});
it("rejects forged/cloned models and changed reports without any file allowance", () => {
  const f = fixture(), model = predict(f.options); assert.throws(() => compare(structuredClone(model), model.expected));
  const actual = structuredClone(model.expected); actual.capture.retainedBytes.total++; assert.throws(() => compare(model, actual));
});
it.each([
  ["metadata", 45, f => f.paths.metadata, f => f.options.captureInput.nowMs],
  ["capture object", 45, f => f.paths.object, f => f.options.captureInput.nowMs],
  ["owned inflight", 7, () => root + "/artifacts/inflight/" + id, f => f.options.operationalInput.nowMs],
  ["gateway packet", 400, f => f.paths.packet, f => f.options.operationalInput.nowMs],
])("refuses an older %s even when a supplied pin could have protected it", (label, days, target, clock) => {
  const f = fixture(); f.entry(target(f)).identity[6] = String(BigInt(clock(f) - days * DAY) * 1000000n - 1n); assert.throws(() => predict(f.options));
});
it("admits the exact integer cutoff and refuses old empty metadata attempt directories", () => {
  const f = fixture(); f.entry(f.paths.object).identity[6] = String(BigInt(now - 45 * DAY) * 1000000n); assert.doesNotThrow(() => predict(f.options));
  const g = fixture(), empty = g.dir("untrusted/attempts/empty-TEST"); g.entry(empty).identity[6] = String(BigInt(now - 46 * DAY) * 1000000n); assert.throws(() => predict(g.options));
});
it("handles a fresh rollback candidate but refuses an older one rather than assuming latest protection", () => {
  const f = fixture(), rollback = f.file("rollback/bundle.sqlite", "sql"); assert.equal(predict(f.options).expected.operational.retainedPins.rollbackBundles, 1);
  f.entry(rollback).identity[6] = String(BigInt(now - 91 * DAY) * 1000000n); assert.throws(() => predict(f.options));
});
it.each([
  ["different input pins", f => { f.options.captureInput.pins = { ...f.options.expectedPins, packetPaths: [] }; }],
  ["changed quota", f => { f.options.captureInput.hardQuotaBytes++; }],
  ["foreign state root", f => { f.options.operationalInput.stateRoot += "-other"; }],
  ["foreign active attempt", f => { f.options.operationalInput.activeAttemptIds = ["other"]; }],
  ["unexpected latest pointer", f => { f.file("artifacts/latest-complete.json", "{}\n"); }],
  ["unpaired sidecars", f => { f.options.inventory.splice(f.options.inventory.findIndex(([p]) => p === f.paths.shm), 1); }],
  ["journal sidecar", f => { f.file("catalog-control.sqlite-journal", "journal"); }],
  ["changed metadata bytes", f => { f.options.metadata[0].text += " "; }],
  ["missing metadata bytes", f => { f.options.metadata = []; }],
  ["missing pinned object", f => { f.options.inventory.splice(f.options.inventory.findIndex(([p]) => p === f.paths.object), 1); }],
  ["extra foreign inflight", f => { f.dir("artifacts/inflight/foreign-TEST"); }],
  ["mutable mode", f => { f.entry(f.paths.packet).identity[3] = String(0o100622); }],
  ["hardlinked file", f => { f.entry(f.paths.packet).identity[4] = "2"; }],
  ["duplicate inventory path", f => { f.options.inventory.push(f.options.inventory[0]); }],
  ["unknown capture object name", f => { f.file("untrusted/objects/unknown", "bytes"); }],
  ["unknown nested metadata directory", f => { f.dir("untrusted/attempts/" + id + "/nested"); }],
  ["outside owner byte cap", f => { f.entry(f.paths.database).identity[5] = String(256 * 1024 * 1024 + 1); }],
])("refuses %s", (label, mutate) => { const f = fixture(); mutate(f); assert.throws(() => predict(f.options)); });
it("rejects behavioral data without invoking getters", () => {
  let calls = 0; const f = fixture(); Object.defineProperty(f.options, "metadata", { enumerable: true, get() { calls++; return []; } });
  assert.throws(() => predict(f.options)); assert.equal(calls, 0);
});

it.each(["objectHash", "rawObjectHash", "receiptObjectHash"])("refuses a coerced %s with consistent metadata bytes and inventory", field => {
  const f = fixture(), value = JSON.parse(f.options.metadata[0].text);
  value.captures[0][field] = ["a".repeat(64)];
  const text = JSON.stringify(value) + "\n"; f.options.metadata[0].text = text;
  const entry = f.entry(f.paths.metadata); entry.identity[5] = String(Buffer.byteLength(text)); entry.sha256 = hash(text);
  assert.throws(() => predict(f.options));
});

function scopedFixture() {
  const f=fixture(),priorId="full-00000000-0000-4000-8000-000000000000";
  f.dir("artifacts/attempts/"+priorId);f.options.expectedPins.attemptIds.push(priorId);
  const pointer={schemaVersion:1,attemptId:priorId,epoch:new Date(now-1000).toISOString().slice(0,10),completedAt:new Date(now-1000).toISOString(),
    artifactPath:root+"/artifacts/attempts/"+priorId,artifactManifestHash:"a".repeat(64),registryHash:"b".repeat(64),surfaceHash:"c".repeat(64)};
  f.options.priorLatestText=JSON.stringify(pointer)+"\n";f.paths.latest=f.file("artifacts/latest-complete.json",f.options.priorLatestText);return f;
}
it("SCOPED zero-deletion prediction retains the immutable qualified FULL pointer and both attempts",()=>{
  const f=scopedFixture(),model=predictScoped(f.options);
  assert.equal(model.expected.operational.retainedPins.attemptIds,2);assert.equal(model.zeroDeletionPredicted,true);assert.equal(model.executionAuthority,false);
  const {priorLatestText:_prior,...full}=f.options;assert.throws(()=>predict(full));
});
it.each(["hash","missing-pin","wrong-path","invalid-id","missing-text"])("SCOPED immutable pointer refuses %s",fault=>{
  const f=scopedFixture();
  if(fault==="hash")f.entry(f.paths.latest).sha256="0".repeat(64);
  if(fault==="missing-pin")f.options.expectedPins.attemptIds.pop();
  if(fault==="missing-text")delete f.options.priorLatestText;
  if(fault==="wrong-path"||fault==="invalid-id"){
    const v=JSON.parse(f.options.priorLatestText);if(fault==="wrong-path")v.artifactPath+="-other";else v.attemptId="scoped-other";
    f.options.priorLatestText=JSON.stringify(v)+"\n";const e=f.entry(f.paths.latest);e.sha256=hash(f.options.priorLatestText);e.identity[5]=String(Buffer.byteLength(f.options.priorLatestText));
  }
  assert.throws(()=>predictScoped(f.options));
});
it("retained finite inventory exceeds first-profile input size while preserving every no-deletion and pin check",()=>{
  const f=scopedFixture();f.dir("pilot-anchor-renewal");
  for(let i=0;i<1000;i++)f.file("pilot-anchor-renewal/retained-"+i+".json","TEST preserved receipt\n");
  assert.throws(()=>predictScoped(f.options));
  const model=predictRetained(f.options);assert.equal(model.zeroDeletionPredicted,true);assert.equal(model.executionAuthority,false);
  assert.equal(compare(model,model.expected).ownerContinuationAllowed,false);
  const bad=structuredClone(f.options);bad.expectedPins.captureObjectHashes.push("f".repeat(64));
  assert.throws(()=>predictRetained(bad));
  const over=structuredClone(f.options);over.metadata[0].text="X".repeat(2*1024*1024+1);
  assert.throws(()=>predictRetained(over));
});
