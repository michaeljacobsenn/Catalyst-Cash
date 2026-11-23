// Conditional file-model mechanics only. No observed owner, original capture, signing credential or authority is exercised.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, afterEach, describe, it } from "vitest";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";
import { PILOT_RECORD_RELEASE_ARTIFACT_NAMES, writePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";
import { predictK1ProductionRecordReservation as productionReserve, predictK1ProductionSigningJournalAppend as productionAppend, predictK1TestRecordReservation as reserve, predictK1TestSigningJournalAppend as append,
  predictK1RetainedProductionSigningJournalAppend as retainedAppend,
  predictK1TestSignedReleaseWrite as releaseWrite, assertK1TestSigningFiles as compare } from "./freshness-k1-signing-files.mjs";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const ids = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds;
let root, journal, records, clockBase;
const at = offset => new Date(clockBase + offset).toISOString();
const recordFile = record => path.join(journal, "record-signing-reservations", hash(canonical({
  civilDate: record.civilDate, surfaceId: record.surfaceId, recordId: record.recordId })) + ".json");
const journalFile = () => path.join(journal, "record-judge-signing.jsonl");
function inventory() {
  const result = [];
  const walk = file => {
    const stat = fs.lstatSync(file, { bigint: true });
    const value = { kind: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "symlink",
      identity: ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])) };
    if (stat.isFile()) value.sha256 = hash(fs.readFileSync(file));
    result.push([file, value]);
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name));
  };
  walk(root); return result;
}
function unqualified(result) {
  assert.equal(result.inventoryExact, true);
  for (const field of ["inputProvenanceQualified", "ownerContinuationAllowed", "executionAuthority", "counted"]) assert.equal(result[field], false);
}
function writeReservation(record) {
  const model = reserve({ stateRoot: root, before: inventory(), record });
  fs.mkdirSync(path.dirname(recordFile(record)), { recursive: true, mode: 0o700 });
  fs.writeFileSync(recordFile(record), canonical(record) + "\n", { flag: "wx", mode: 0o600 });
  unqualified(compare(model, inventory())); return model;
}
function signingRow(record, type, tick) {
  const row = Object.fromEntries(["civilDate", "attemptId", "surfaceId", "recordId", "signingPath", "supervisor"].map(key => [key, record[key]]));
  return { ...row, type, at: at(tick), ...(type === "SIGNING_REQUESTED" ? {
    reservationSha256: hash(fs.readFileSync(recordFile(record))), dayOwnership: record.dayOwnership } : {}) };
}
function writeRow(row) {
  const previousText = fs.existsSync(journalFile()) ? fs.readFileSync(journalFile(), "utf8") : "";
  const model = append({ stateRoot: root, before: inventory(), previousText, row });
  fs.appendFileSync(journalFile(), JSON.stringify(row) + "\n", { mode: 0o600 });
  unqualified(compare(model, inventory())); return model;
}
beforeEach(() => {
  clockBase = Date.now();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "K1-signing-model-TEST-"))); fs.chmodSync(root, 0o700);
  fs.writeFileSync(path.join(root, "catalog-control.sqlite"), "TEST unchanged database marker", { mode: 0o600 });
  journal = path.join(root, "pilot-anchor-renewal"); fs.mkdirSync(journal, { mode: 0o700 });
  const owner = { canonicalClaimSha256: hash("TEST claim"), claimToken: crypto.randomUUID(),
    ownershipContextSha256: hash("TEST context"), route: "DAILY", scope: "TEST_OWNERSHIP_ONLY", executionAuthority: false,
    k1ReceiptSha256: hash("TEST receipt"), k1ContextDigest: hash("TEST K1 context"), k1Nonce: hash("TEST consumed nonce"), anchorClaimSha256: hash("TEST anchor") };
  const attemptId = "full-" + crypto.randomUUID();
  records = ids.map(recordId => ({ schemaVersion: 1, type: "pilot-record-signing-reservation", civilDate: "2026-10-25",
    attemptId, surfaceId: "REWARDS_CATALOG", recordId, signingPath: "K1_SUPERVISED", supervisor: "TEST-model-operator",
    configSha256: hash("TEST config"), anchorClaimSha256: owner.anchorClaimSha256, dayOwnership: owner,
    bindingSha256: hash("TEST binding " + recordId), reservedAt: at(0), executionAuthority: false }));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
describe("fixed reservation prediction", () => {
  it("compares exactly one new reservation and preserves every unrelated entry without granting owner provenance", () => {
    const model = writeReservation(records[0]); unqualified(compare(model, inventory()));
    assert.throws(() => compare(structuredClone(model), inventory()));
    assert.throws(() => reserve({ stateRoot: root, before: inventory(), record: records[0] }));
  });
  it.each(["extra-file", "database-bytes", "missing-reservation", "reservation-mode", "hardlink", "directory-mode", "unrelated-root-metadata"])("refuses %s after an otherwise valid reservation", fault => {
    const model = writeReservation(records[0]);
    if (fault === "extra-file") fs.writeFileSync(path.join(journal, "unexpected"), "TEST", { mode: 0o600 });
    if (fault === "database-bytes") fs.appendFileSync(path.join(root, "catalog-control.sqlite"), "changed");
    if (fault === "missing-reservation") fs.unlinkSync(recordFile(records[0]));
    if (fault === "reservation-mode") fs.chmodSync(recordFile(records[0]), 0o644);
    if (fault === "hardlink") fs.linkSync(recordFile(records[0]), path.join(journal, "link"));
    if (fault === "directory-mode") fs.chmodSync(path.dirname(recordFile(records[0])), 0o755);
    if (fault === "unrelated-root-metadata") fs.utimesSync(root, new Date(0), new Date(0));
    assert.throws(() => compare(model, inventory()));
  });
  it.each(["foreign-record", "K2", "authority-label", "invalid-time", "foreign-owner", "extra-field", "orphan-inventory"])("refuses input %s before a writer could run", fault => {
    const input = { stateRoot: root, before: inventory(), record: structuredClone(records[0]) };
    if (fault === "foreign-record") input.record.recordId = "TEST-foreign";
    if (fault === "K2") input.record.signingPath = "K2_DELEGATED";
    if (fault === "authority-label") input.record.executionAuthority = true;
    if (fault === "invalid-time") input.record.reservedAt = "not-a-time";
    if (fault === "foreign-owner") input.record.dayOwnership.executionAuthority = true;
    if (fault === "extra-field") input.record.allow = true;
    if (fault === "orphan-inventory") input.before = input.before.filter(([name]) => name !== journal).concat([[path.join(journal, "orphan"), input.before.find(([name]) => name.endsWith(".sqlite"))[1]]]);
    assert.throws(() => reserve(input));
  });
});
describe("fixed journal prefix and per-record ordering", () => {
  beforeEach(() => records.forEach(writeReservation));
  it("permits sibling signatures to settle in either order while preserving all four exact appends", () => {
    writeRow(signingRow(records[0], "SIGNING_REQUESTED", 1));
    writeRow(signingRow(records[1], "SIGNING_REQUESTED", 2));
    writeRow(signingRow(records[1], "SIGNED", 3)); writeRow(signingRow(records[0], "SIGNED", 4));
    assert.equal(fs.readFileSync(journalFile(), "utf8").trimEnd().split("\n").length, 4);
  });
  it.each(["unsigned-first", "duplicate-request", "duplicate-signed", "clock-regression", "foreign-attempt", "prefix-substitution", "torn-prefix", "blank-prefix", "foreign-owner"])("refuses journal input %s", fault => {
    writeRow(signingRow(records[0], "SIGNING_REQUESTED", 1));
    if (fault === "duplicate-signed") writeRow(signingRow(records[0], "SIGNED", 2));
    const input = { stateRoot: root, before: inventory(), previousText: fs.readFileSync(journalFile(), "utf8"),
      row: signingRow(records[0], fault === "duplicate-request" ? "SIGNING_REQUESTED" : "SIGNED", 3) };
    if (fault === "unsigned-first") input.row = signingRow(records[1], "SIGNED", 3);
    if (fault === "clock-regression") input.row.at = at(0);
    if (fault === "foreign-attempt") input.row.attemptId = "full-" + crypto.randomUUID();
    if (fault === "prefix-substitution") input.previousText = input.previousText.replace("SIGNING_REQUESTED", "SIGNED");
    if (fault === "torn-prefix") input.previousText = input.previousText.slice(0, -1);
    if (fault === "blank-prefix") { input.previousText = "\n" + input.previousText; fs.writeFileSync(journalFile(), input.previousText); input.before = inventory(); }
    if (fault === "foreign-owner") { input.row = signingRow(records[1], "SIGNING_REQUESTED", 3); input.row.dayOwnership = { ...input.row.dayOwnership, claimToken: crypto.randomUUID() }; }
    assert.throws(() => append(input));
  });
  it.each(["append-extra-row", "rewrite-prefix", "replace-inode", "public-mode"])("refuses physical journal %s", fault => {
    writeRow(signingRow(records[0], "SIGNING_REQUESTED", 1));
    const model = writeRow(signingRow(records[0], "SIGNED", 2));
    if (fault === "append-extra-row") fs.appendFileSync(journalFile(), "{}\n");
    if (fault === "rewrite-prefix") fs.writeFileSync(journalFile(), fs.readFileSync(journalFile(), "utf8").replace("TEST-model-operator", "TEST-other-operator"));
    if (fault === "replace-inode") { const bytes = fs.readFileSync(journalFile()); fs.renameSync(journalFile(), path.join(root, "old-journal")); fs.writeFileSync(journalFile(), bytes, { mode: 0o600 }); fs.unlinkSync(path.join(root, "old-journal")); }
    if (fault === "public-mode") fs.chmodSync(journalFile(), 0o644);
    assert.throws(() => compare(model, inventory()));
  });
});
describe("fixed signed-release file closure", () => {
  const artifact = name => Buffer.from(JSON.stringify({ TEST_CONDITIONAL_CONTENT_ONLY: name }) + "\n");
  function fixture() {
    const encoded = Object.fromEntries(PILOT_RECORD_RELEASE_ARTIFACT_NAMES.map(name => [name, artifact(name)]));
    const manifest = { type: "TEST_CONDITIONAL_NOT_A_NATIVE_RELEASE", files: 15 };
    const data = { encoded, manifest }, directory = path.join(root, "TEST-staging", "TEST-release");
    const files = [...Object.entries(encoded).map(([name, bytes]) => ({ name, sha256: hash(bytes), byteLength: bytes.length })),
      { name: "manifest.json", sha256: hash(JSON.stringify(manifest, null, 2) + "\n"), byteLength: Buffer.byteLength(JSON.stringify(manifest, null, 2) + "\n") }];
    return { data, directory, input: { stateRoot: root, before: inventory(), directory, files, umask: process.umask() } };
  }
  it("predicts the original writer's15 artifacts plus manifest with its observed umask and no SQL mutation", () => {
    const f = fixture(), model = releaseWrite(f.input);
    writePilotScopedRecordRelease(f.directory, f.data); unqualified(compare(model, inventory()));
    assert.throws(() => releaseWrite({ ...f.input, before: inventory() }));
  });
  it.each(["missing-artifact", "extra-artifact", "outside-root", "unsupported-umask"])("refuses release input %s", fault => {
    const f = fixture();
    if (fault === "missing-artifact") f.input.files.pop();
    if (fault === "extra-artifact") f.input.files.push({ ...f.input.files[0], name: "TEST-extra.json" });
    if (fault === "outside-root") f.input.directory = path.dirname(root);
    if (fault === "unsupported-umask") f.input.umask = 0;
    assert.throws(() => releaseWrite(f.input));
  });
  it.each(["extra-file", "changed-manifest", "missing-artifact", "wrong-mode", "changed-database"])("refuses release output %s", fault => {
    const f = fixture(), model = releaseWrite(f.input); writePilotScopedRecordRelease(f.directory, f.data);
    if (fault === "extra-file") fs.writeFileSync(path.join(f.directory, "TEST-extra"), "TEST", { mode: 0o600 });
    if (fault === "changed-manifest") fs.appendFileSync(path.join(f.directory, "manifest.json"), " ");
    if (fault === "missing-artifact") fs.unlinkSync(path.join(f.directory, PILOT_RECORD_RELEASE_ARTIFACT_NAMES[0]));
    if (fault === "wrong-mode") fs.chmodSync(path.join(f.directory, "manifest.json"), 0o666);
    if (fault === "changed-database") fs.appendFileSync(path.join(root, "catalog-control.sqlite"), "TEST mutation");
    assert.throws(() => compare(model, inventory()));
  });
});
it("rejects behavior-bearing input without invoking accessors or accepting forged model handles", () => {
  let calls = 0;
  assert.throws(() => reserve({ get stateRoot() { calls++; return root; } }));
  assert.throws(() => releaseWrite(new Proxy({}, { getPrototypeOf() { calls++; return Object.prototype; } })));
  assert.throws(() => compare({}, inventory())); assert.equal(calls, 0);
});

it.each(["reservation", "first-request"])("refuses array-coerced FULL attemptId in %s with matching bytes and hashes", kind => {
  const record = { ...records[0], attemptId: [records[0].attemptId] };
  if (kind === "reservation") {
    assert.throws(() => reserve({ stateRoot: root, before: inventory(), record }));
  } else {
    // Deliberately malformed conditional data; the hash/length match, so only the typed contract should refuse it.
    fs.mkdirSync(path.dirname(recordFile(record)), { mode: 0o700 });
    fs.writeFileSync(recordFile(record), canonical(record) + "\n", { mode: 0o600 });
    const row = signingRow(record, "SIGNING_REQUESTED", 1);
    assert.equal(row.reservationSha256, hash(fs.readFileSync(recordFile(record))));
    assert.throws(() => append({ stateRoot: root, before: inventory(), previousText: "", row }));
  }
});


it("C215 fixed production-scope models preserve TEST refusal and never grant authority", () => {
  const record = structuredClone(records[0]); record.dayOwnership.scope = "K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY";
  assert.throws(() => reserve({ stateRoot: root, before: inventory(), record }));
  assert.throws(() => productionReserve({ stateRoot: root, before: inventory(), record: records[0] }));
  const model = productionReserve({ stateRoot: root, before: inventory(), record });
  fs.mkdirSync(path.dirname(recordFile(record)), { recursive: true, mode: 0o700 });
  fs.writeFileSync(recordFile(record), canonical(record) + "\n", { flag: "wx", mode: 0o600 });
  unqualified(compare(model, inventory()));
  const row = { civilDate: record.civilDate, attemptId: record.attemptId, surfaceId: record.surfaceId, recordId: record.recordId,
    signingPath: record.signingPath, supervisor: record.supervisor, type: "SIGNING_REQUESTED", at: at(2),
    reservationSha256: hash(fs.readFileSync(recordFile(record))), dayOwnership: record.dayOwnership };
  assert.throws(() => append({ stateRoot: root, before: inventory(), previousText: "", row }));
  const journalModel = productionAppend({ stateRoot: root, before: inventory(), previousText: "", row });
  fs.writeFileSync(journalFile(), JSON.stringify(row) + "\n", { flag: "wx", mode: 0o600 });
  unqualified(compare(journalModel, inventory()));
  const foreign = { ...row, dayOwnership: records[0].dayOwnership };
  assert.throws(() => productionAppend({ stateRoot: root, before: inventory(), previousText: JSON.stringify(row) + "\n", row: foreign }));
});

it.each(["MATCH","incomplete-prior","same-day-new-attempt","reused-presence","TEST-history","clock-regression","replay-signed"])("C292 retains prior completed signing days and refuses %s",fault=>{
  const appendRow=(r,predict=retainedAppend)=>{
    const previousText=fs.existsSync(journalFile())?fs.readFileSync(journalFile(),"utf8"):"";
    const input={stateRoot:root,before:inventory(),previousText,row:r},model=predict(input);
    fs.appendFileSync(journalFile(),JSON.stringify(r)+"\n",{mode:0o600});unqualified(compare(model,inventory()));
  };
  const first=records.map(r=>({...structuredClone(r),dayOwnership:{...r.dayOwnership,scope:"K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY"}}));
  const second=first.map(r=>({...structuredClone(r),civilDate:"2026-10-26",attemptId:"full-"+crypto.randomUUID(),
    dayOwnership:{...r.dayOwnership,claimToken:crypto.randomUUID(),k1Nonce:hash("TEST next presence")}}));
  second[1].attemptId=second[0].attemptId;second[1].dayOwnership=structuredClone(second[0].dayOwnership);
  const persist=r=>{const model=productionReserve({stateRoot:root,before:inventory(),record:r});
    fs.mkdirSync(path.dirname(recordFile(r)),{recursive:true,mode:0o700});fs.writeFileSync(recordFile(r),canonical(r)+"\n",{flag:"wx",mode:0o600});unqualified(compare(model,inventory()));};
  [...first,...second].forEach(persist);
  first.forEach((r,i)=>{appendRow(signingRow(r,"SIGNING_REQUESTED",1+i*2),productionAppend);
    if(!(fault==="incomplete-prior"&&i===1))appendRow(signingRow(r,"SIGNED",2+i*2),productionAppend);});
  const row=signingRow(second[0],"SIGNING_REQUESTED",86400001),prefix=fs.readFileSync(journalFile(),"utf8");
  assert.throws(()=>productionAppend({stateRoot:root,before:inventory(),previousText:prefix,row}));
  if(fault==="same-day-new-attempt")row.civilDate=first[0].civilDate;
  if(fault==="reused-presence")row.dayOwnership={...row.dayOwnership,k1Nonce:first[0].dayOwnership.k1Nonce};
  if(fault==="TEST-history")row.dayOwnership={...row.dayOwnership,scope:"TEST_OWNERSHIP_ONLY"};
  if(fault==="clock-regression")row.at=at(0);
  if(!["MATCH","replay-signed"].includes(fault)){
    assert.throws(()=>retainedAppend({stateRoot:root,before:inventory(),previousText:prefix,row}));
    assert.equal(fs.readFileSync(journalFile(),"utf8"),prefix);return;
  }
  appendRow(row);appendRow(signingRow(second[0],"SIGNED",86400002));
  appendRow(signingRow(second[1],"SIGNING_REQUESTED",86400003));appendRow(signingRow(second[1],"SIGNED",86400004));
  assert.equal(fs.readFileSync(journalFile(),"utf8").trim().split("\n").length,8);
  if(fault==="replay-signed")assert.throws(()=>retainedAppend({stateRoot:root,before:inventory(),
    previousText:fs.readFileSync(journalFile(),"utf8"),row:signingRow(second[0],"SIGNED",86400005)}));
});
