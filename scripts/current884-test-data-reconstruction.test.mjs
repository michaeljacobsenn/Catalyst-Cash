// Reconstruct data for later TEST children without resetting the active ledger; no execution/admission installed.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, it } from "vitest";
import { buildCurrent884TestData, reconstructCurrent884TestDataAfterStarts, CURRENT884_TEST_DATA_PINS } from "./test-helpers/current884-test-data.mjs";
import { verifyCurrent884TestLedgerContinuity } from "./test-helpers/current884-test-ledger-continuity.mjs";
const ROOT = process.cwd(), roots = [];
const ledgerBytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  roots.push(root); fs.chmodSync(root, 0o700);
  fs.writeFileSync(path.join(root, "full884-seed.jsonl"), ledgerBytes, { mode: 0o400 });
  const ledger = path.join(root, "shared-acquisition-ledger.jsonl"); fs.writeFileSync(ledger, ledgerBytes, { mode: 0o600 });
  return { root, ledger, options: { root, ledgerBytes, sources, at: new Date(Date.now() - 60000).toISOString() } };
}
const append = (f, rows) => fs.appendFileSync(f.ledger, rows.map(row => JSON.stringify(row) + "\n").join(""));
function row(f, n, kind = "anchor") {
  const attempt = "a".repeat(32);
  return { type: "START", at: new Date(Date.parse(f.options.at) + n * 1000).toISOString(), host: "www.onepay.com",
    campaign: kind === "anchor" ? "pilot-record-anchor-capture" : kind === "registration"
      ? "pilot-real-page-registration-" + attempt : "approved-option-b-two-record-pilot-20260929-group-0",
    transport: kind === "anchor" ? "https.request" : kind === "registration" ? "accounted:" + attempt + ":" + n
      : "watcher-pinned-https:" + "a".repeat(64) };
}
it("every later phase reconstructs exact original descriptor/module bytes while preserving accumulated consumption", () => {
  const f = fixture(), initial = buildCurrent884TestData(f.options);
  const rows = [row(f, 1, "registration"), row(f, 2, "registration"), row(f, 3), row(f, 4, "scoped")];
  for (const [index, record] of rows.entries()) {
    append(f, [record]); const before = fs.readFileSync(f.ledger), rebuilt = reconstructCurrent884TestDataAfterStarts(f.options);
    assert.deepEqual(rebuilt, initial); assert.deepEqual(fs.readFileSync(f.ledger), before);
    assert.deepEqual(before.subarray(0, ledgerBytes.length), ledgerBytes);
    assert.equal(verifyCurrent884TestLedgerContinuity({ root: f.root, fixtureAt: f.options.at }).starts, 885 + index);
    assert.equal(rebuilt.descriptor.executionAdmission, "NOT_INSTALLED"); assert.equal(rebuilt.descriptor.authorizedStarts, 0);
    assert.equal(rebuilt.descriptor.operationalAuthorization, false); assert.equal(rebuilt.descriptor.counted, false);
    assert.throws(() => buildCurrent884TestData(f.options), /TEST_LEDGER_COPY_CHANGED/);
  }
});
it.each(["allowAppends", "ledgerPath", "seedPath", "qualification", "ceiling", "successors"])(
  "caller %s cannot switch the ordinary constructor or choose another accounting context", field => {
    const f = fixture();
    for (const build of [buildCurrent884TestData, reconstructCurrent884TestDataAfterStarts]) {
      assert.throws(() => build({ ...f.options, root: "/not-opened", [field]: true }), /EXACT_OPTIONS_REQUIRED/);
    }
  });
it.each(["unrepresented", "bad-counter", "unknown-host", "over913", "seed-writable", "seed-missing", "torn-ledger"])(
  "later reconstruction refuses %s instead of discarding or rebasing history", fault => {
    const f = fixture();
    if (fault === "unrepresented") append(f, [{ ...row(f, 1), campaign: "caller-new-phase" }]);
    if (fault === "bad-counter") append(f, [row(f, 2, "registration")]);
    if (fault === "unknown-host") append(f, [{ ...row(f, 1), host: "evil.example" }]);
    if (fault === "over913") append(f, Array.from({ length: 30 }, (_, n) => row(f, n + 1)));
    if (fault === "seed-writable") fs.chmodSync(path.join(f.root, "full884-seed.jsonl"), 0o600);
    if (fault === "seed-missing") fs.rmSync(path.join(f.root, "full884-seed.jsonl"));
    if (fault === "torn-ledger") fs.appendFileSync(f.ledger, "{");
    const before = fs.readFileSync(f.ledger);
    assert.throws(() => reconstructCurrent884TestDataAfterStarts(f.options));
    assert.deepEqual(fs.readFileSync(f.ledger), before);
  });
it("the original constructor still works without a seed; the later-child path requires a validated immutable seed", () => {
  const f = fixture(); fs.rmSync(path.join(f.root, "full884-seed.jsonl"));
  assert.equal(buildCurrent884TestData(f.options).descriptor.ledger.starts, 884);
  assert.throws(() => reconstructCurrent884TestDataAfterStarts(f.options), /ENOENT/);
});


function fullContextFixture() {
  const f=fixture(),initial=buildCurrent884TestData(f.options),digest=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
  append(f,[row(f,1,"registration"),row(f,2,"registration"),
    {...row(f,3),transport:"accounted:"+"b".repeat(32)+":1"},
    {...row(f,4),transport:"accounted:"+"b".repeat(32)+":2"}]);
  const stateRoot=path.join(f.root,"state"),civilDate=f.options.at.slice(0,10),claim=Buffer.from('{"TEST":"component-binding-only"}\n');
  const claims=path.join(stateRoot,"pilot-anchor-renewal/cycle-days");fs.mkdirSync(claims,{recursive:true,mode:0o700});
  const claimFile=path.join(claims,civilDate+".claim.json");fs.writeFileSync(claimFile,claim,{mode:0o600});
  const context={root:f.root,contextDigest:"c".repeat(64),mode:"OFFLINE_QUALIFICATION",operationalAuthorization:false,counted:false,
    tuple:{implementation:{commit:"d".repeat(40)}},data:{descriptor:{fixtureAt:f.options.at}},anchor:{originalFullRegistrationTest:true,stateRoot}};
  const boundary={type:"ORIGINAL_FULL_SCOPED_PREFIX_TEST_ONLY",contextDigest:context.contextDigest,sourceCommit:context.tuple.implementation.commit,
    openingStarts:886,fullClosingStarts:888,fullAttemptMarker:"b".repeat(32),fullPrefixSha256:digest(fs.readFileSync(f.ledger)),
    canonicalClaimSha256:digest(claim),civilDate,captureAttemptId:"full-"+"a".repeat(8)+"-"+"a".repeat(4)+"-"+"a".repeat(4)+"-"+"a".repeat(4)+"-"+"a".repeat(12)};
  const boundaryFile=path.join(f.root,"original-full-TEST-completion-prefix.json");fs.writeFileSync(boundaryFile,JSON.stringify(boundary),{mode:0o600});
  fs.writeFileSync(path.join(f.root,"native-anchor-child-ticket.json"),JSON.stringify({type:"fixed-current884-native-anchor-child",contextDigest:context.contextDigest,fullRequest:JSON.stringify({openingStarts:886})}),{mode:0o600});
  return {...f,initial,context,boundary,boundaryFile,claimFile};
}
it("C192 reconstructs unchanged data at actual FULL888 and SCOPED890 through the bound reader, while default stays strict",()=>{
  const f=fullContextFixture();
  for(const scoped of [false,true]){
    if(scoped)append(f,[row(f,5,"scoped"),{...row(f,6,"scoped"),host:"www.paypal.com",campaign:"approved-option-b-two-record-pilot-20260929-group-1"}]);
    const before=fs.readFileSync(f.ledger);
    assert.throws(()=>reconstructCurrent884TestDataAfterStarts(f.options),/UNREPRESENTED_TEST_PHASE/);
    assert.deepEqual(reconstructCurrent884TestDataAfterStarts(f.options,f.context),f.initial);
    assert.deepEqual(fs.readFileSync(f.ledger),before);assert.equal(f.initial.descriptor.executionAdmission,"NOT_INSTALLED");
    assert.equal(f.initial.descriptor.authorizedStarts,0);assert.equal(f.initial.descriptor.counted,false);
  }
});
it.each(["root","fixtureAt","mode","counted","profile","contextDigest","sourceCommit","prefixHash","claim"])(
  "C192 refuses mismatched%s FULL reconstruction context without rewriting consumption",fault=>{
    const f=fullContextFixture();
    if(fault==="root")f.context.root=f.root+"-foreign";
    if(fault==="fixtureAt")f.context.data.descriptor.fixtureAt=new Date().toISOString();
    if(fault==="mode")f.context.mode="PRODUCTION";
    if(fault==="counted")f.context.counted=true;
    if(fault==="profile")f.context.anchor.originalFullRegistrationTest=false;
    if(fault==="contextDigest")f.context.contextDigest="e".repeat(64);
    if(fault==="sourceCommit")f.context.tuple.implementation.commit="e".repeat(40);
    if(fault==="prefixHash"){f.boundary.fullPrefixSha256="e".repeat(64);fs.writeFileSync(f.boundaryFile,JSON.stringify(f.boundary));}
    if(fault==="claim")fs.writeFileSync(f.claimFile,'{"TEST":"changed"}\n');
    const before=fs.readFileSync(f.ledger);assert.throws(()=>reconstructCurrent884TestDataAfterStarts(f.options,f.context));
    assert.deepEqual(fs.readFileSync(f.ledger),before);
  });
