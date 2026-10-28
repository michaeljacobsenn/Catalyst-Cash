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
