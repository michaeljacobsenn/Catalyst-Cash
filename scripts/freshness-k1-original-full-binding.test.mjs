// Refusal-only boundary tests. No native driver, context, owner, capture or production authority.
import assert from "node:assert/strict";
import {it} from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
import {authenticateCurrent884OriginalFullConfiguration,assertCurrent884OriginalFullConfigurationFiles,inspectCurrent884OriginalFullSourceClosure} from "./test-helpers/current884-original-full-binding.mjs";
import {recheckOriginalPilotTestFullBinding} from "./freshness-pilot-environment.mjs";
import {assertPilotK1OriginalFullLaunch} from "./freshness-pilot-day-state.mjs";
it.each([null,{}, {descriptor:{},config:{}}, {descriptor:{},config:{},authority:true}])("refuses ambient or incomplete TEST configuration %j",async input=>{
  await assert.rejects(()=>authenticateCurrent884OriginalFullConfiguration(input));
});
it.each([null,{},Object.freeze({type:"CURRENT884_ORIGINAL_FULL_CONFIGURATION_BINDING_TEST_ONLY",files:[],executionAuthority:false})])("refuses forged configuration brand %j",input=>{
  assert.throws(()=>assertCurrent884OriginalFullConfigurationFiles(input),/K1_ORIGINAL_FULL_CONFIGURATION_REFUSED/);
});
it("refuses synthetic FullBinding and caller request without opening an owner or reading files",async()=>{
  await assert.rejects(()=>recheckOriginalPilotTestFullBinding(Object.freeze({})),/ORIGINAL_FULL_BINDING_REQUIRED/);
  assert.throws(()=>assertPilotK1OriginalFullLaunch(Object.freeze({})),/DAY_K1_FULL_REQUEST_REFUSED/);
});
it("refuses hostile configuration without invoking a getter or proxy trap",async()=>{
  let calls=0;const getter=Object.defineProperty({},"descriptor",{get(){calls++;throw new Error("unused");}});
  const proxy=new Proxy({},{ownKeys(){calls++;throw new Error("unused");}});
  await assert.rejects(()=>authenticateCurrent884OriginalFullConfiguration(getter));
  await assert.rejects(()=>authenticateCurrent884OriginalFullConfiguration(proxy));assert.equal(calls,0);
});

function sourceFixture(){
  const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"original-full-bound-source-TEST-")));
  fs.chmodSync(directory,0o700);fs.writeFileSync(path.join(directory,"entry.mjs"),"// TEST source bytes only\n",{mode:0o600});
  const pin={mode:"100644",sha256:crypto.createHash("sha256").update(fs.readFileSync(path.join(directory,"entry.mjs"))).digest("hex")};
  const body={commit:"a".repeat(40),tree:"b".repeat(40),files:{"entry.mjs":pin}};
  return {directory,binding:{...body,digest:sha256Canonical(body)}};
}
function resignSource(f){const {digest:unused,...body}=f.binding;void unused;f.binding.digest=sha256Canonical(body);}
it("rechecks complete bound file bytes/mode without Git or granting context authentication",()=>{
  const f=sourceFixture();try{const result=inspectCurrent884OriginalFullSourceClosure(f);
    assert.deepEqual(result,{sourceFiles:1,sourceBytesExact:true,contextAuthenticated:false,executionAuthority:false,captureAllowed:false,counted:false});
    assert.equal(Object.isFrozen(result),true);
  }finally{fs.rmSync(f.directory,{recursive:true});}
});
it.each(["bytes","digest","mode","missing","symlink","traversal","absolute","empty","extra-pin"])("refuses changed bound source %s",fault=>{
  const f=sourceFixture();try{
    const file=path.join(f.directory,"entry.mjs");
    if(fault==="bytes")fs.appendFileSync(file,"// changed\n");
    if(fault==="digest")f.binding.digest="c".repeat(64);
    if(fault==="mode")fs.chmodSync(file,0o700);
    if(fault==="missing")fs.unlinkSync(file);
    if(fault==="symlink"){fs.renameSync(file,path.join(f.directory,"other.mjs"));fs.symlinkSync("other.mjs",file);}
    if(fault==="traversal"||fault==="absolute"){f.binding.files[fault==="traversal"?"../entry.mjs":file]=f.binding.files["entry.mjs"];delete f.binding.files["entry.mjs"];resignSource(f);}
    if(fault==="empty"){f.binding.files={};resignSource(f);}
    if(fault==="extra-pin"){f.binding.files["entry.mjs"].authority=true;resignSource(f);}
    assert.throws(()=>inspectCurrent884OriginalFullSourceClosure(f));
  }finally{fs.rmSync(f.directory,{recursive:true});}
});
it("refuses hostile source inventory before invoking caller behavior",()=>{
  let calls=0;const f=sourceFixture();try{f.binding.files=new Proxy({},{ownKeys(){calls++;return [];}});assert.throws(()=>inspectCurrent884OriginalFullSourceClosure(f));assert.equal(calls,0);
  }finally{fs.rmSync(f.directory,{recursive:true});}
});
