// Do not import real expired capacity before the existing TEST loader is installed.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
import {readC217RetainedScopedTestData} from "./test-helpers/c217-scoped-test-authority.mjs";
import {verifyCurrent884TestLedgerContinuity} from "./test-helpers/current884-test-ledger-continuity.mjs";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {test} from "node:test";
test("C217 scoped TEST producer imports no authority/capacity policy before the existing data hook",()=>{
  const module=new URL("./test-helpers/c217-scoped-test-authority.mjs",import.meta.url).href;
  const result=spawnSync(process.execPath,["--input-type=module","-e",
    'const {registerHooks}=await import("node:module");registerHooks({load(url,c,next){if(url.endsWith("/shared/a6FreshnessCapacity.js"))throw Error("PREMATURE_CAPACITY_IMPORT");return next(url,c);}});'
    +'const helper=await import('+JSON.stringify(module)+');if(typeof helper.addC217ScopedRuntimeTestOverlays!=="function")throw Error("MISSING_FIXED_OVERLAY");'],
    {cwd:new URL("..",pathToFileURL(import.meta.filename)),encoding:"utf8",timeout:10000});
  assert.equal(result.error,undefined);assert.equal(result.signal,null);assert.equal(result.status,0,result.stderr);
});

test("C217 retained TEST data requires exact FULL prefix and refuses changed context or foreign appends",async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"bounded-offline-current884-")));
  fs.chmodSync(root,0o700);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const seed=fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl",import.meta.url));
  fs.writeFileSync(path.join(root,"full884-seed.jsonl"),seed,{mode:0o400,flag:"wx"});
  const fixtureAt=new Date(Date.now()-1000).toISOString(),marker="a".repeat(32);
  const full=[0,1].map((group)=>({type:"START",campaign:"pilot-record-anchor-capture",
    host:["www.onepay.com","www.paypal.com"][group],at:new Date(Date.now()-500+group).toISOString(),
    transport:"accounted:"+marker+":"+(group+1)}));
  const bytes=Buffer.concat([seed,Buffer.from(full.map(row=>JSON.stringify(row)+"\n").join(""))]);
  const ledger=path.join(root,"shared-acquisition-ledger.jsonl");fs.writeFileSync(ledger,bytes,{mode:0o600,flag:"wx"});
  const data={descriptor:{fixtureAt}},context={root,data,operationalAuthorization:false,counted:false,
    contextDigest:"b".repeat(64),tuple:{implementation:{commit:"c".repeat(40)}}},f={fault:"SCOPED_OBSERVATION",context};
  const boundary={root,fixtureAt,contextDigest:context.contextDigest,sourceCommit:context.tuple.implementation.commit,
    dataSha256:sha256Canonical(data),openingStarts:884,fullClosingStarts:886,
    fullPrefixSha256:crypto.createHash("sha256").update(bytes).digest("hex"),fullAttemptMarker:marker};
  const file=path.join(root,"c217-test-full-ledger-boundary.json");fs.writeFileSync(file,JSON.stringify(boundary),{flag:"wx",mode:0o600});
  assert.equal(await readC217RetainedScopedTestData(f),data);
  assert.throws(()=>verifyCurrent884TestLedgerContinuity({root,fixtureAt}),/UNREPRESENTED_TEST_PHASE/);
  context.contextDigest="d".repeat(64);await assert.rejects(()=>readC217RetainedScopedTestData(f),/C217_TEST_FULL_BOUNDARY_REQUIRED/);
  context.contextDigest=boundary.contextDigest;
  fs.writeFileSync(ledger,Buffer.from(bytes.toString().replace('"accounted:'+marker+':1"','"accounted:'+"e".repeat(32)+':1"')));
  await assert.rejects(()=>readC217RetainedScopedTestData(f),/FULL_SCOPED_PREFIX_CHANGED/);
  fs.writeFileSync(ledger,Buffer.concat([bytes,Buffer.from(JSON.stringify({...full[0],at:new Date().toISOString()})+"\n")]));
  await assert.rejects(()=>readC217RetainedScopedTestData(f),/UNREPRESENTED_TEST_PHASE|FULL_SCOPED_TAIL_REFUSED/);
});

test("original pinned lock uses a token UUID and one atomic-write UUID, with exact persisted bytes",
  {skip:!process.env.C215_READONLY_NATIVE_SOURCE},async()=>{
  const nativeRoot=process.env.C215_READONLY_NATIVE_SOURCE;
  const integrity=await import(pathToFileURL(path.join(nativeRoot,"lib/runtime-package-integrity.mjs")).href);
  assert.equal(integrity.verifyRuntimePackageIntegrity({root:nativeRoot}).rootHash,"d076e608b3a07c2bd9de4f435cb7cf33bd963db0037038f2dbf93475f850b123");
  const {AtomicRunLock}=await import(pathToFileURL(path.join(nativeRoot,"lib/control-plane.mjs")).href);
  assert.equal(crypto.createHash("sha256").update(AtomicRunLock.prototype.acquire.toString()).digest("hex"),
    "ecc420d3676dfa23ba5f87f231e945a06d95ef2e6fb12432342cf0f5139dfb65");
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"c217-lock-oracle-")));
  fs.chmodSync(root,0o700);const clocks=[],uuids=[],original=crypto.randomUUID;
  const lock=new AtomicRunLock(root,{clock:()=>{const value=new Date();clocks.push(value.toISOString());return value;}});
  try{
    crypto.randomUUID=(...args)=>{const value=original(...args);uuids.push(value);return value;};
    const acquired=lock.acquire();crypto.randomUUID=original;
    assert.equal(uuids.length,2);assert.equal(clocks.length,2);
    assert.deepEqual(acquired,{token:uuids[0],acquiredAt:clocks[1]});
    const expected=JSON.stringify({pid:process.pid,token:uuids[0],acquiredAt:clocks[0]})+"\n";
    const file=path.join(root,".run-lock/owner.json");
    assert.equal(fs.readFileSync(file,"utf8"),expected);assert.equal(fs.statSync(file).mode&0o777,0o600);
    lock.release();assert.equal(fs.existsSync(path.dirname(file)),false);
  }finally{crypto.randomUUID=original;fs.rmSync(root,{recursive:true,force:true});}
});
