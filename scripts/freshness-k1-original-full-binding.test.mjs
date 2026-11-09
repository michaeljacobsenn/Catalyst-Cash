// Refusal-only boundary tests. No native driver, context, owner, capture or production authority.
import assert from "node:assert/strict";
import {it} from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
import {authenticateCurrent884OriginalFullConfiguration,assertCurrent884OriginalFullConfigurationFiles,inspectCurrent884OriginalFullSourceClosure,assertCurrent884OriginalFullLoadedContext} from "./test-helpers/current884-original-full-binding.mjs";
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

function loadedFixture(){
  const c={root:"/TEST/root",applicationRoot:"/TEST/application",implementationRoot:"/TEST/implementation",candidateRoot:"/TEST/candidate",
    tuple:{digest:"a".repeat(64),implementation:{files:{"entry.mjs":{sha256:"b".repeat(64)}}}}};
  return {c,digest:"c".repeat(64),loaded:Object.freeze({...structuredClone(c),contextDigest:"c".repeat(64),role:"native-driver"})};
}
function withLoaded(descriptor,run){
  const key=Symbol.for("CatalystCash.current884.runtimeTest"),previous=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,...descriptor});
  try{return run();}finally{if(previous)Object.defineProperty(globalThis,key,previous);else delete globalThis[key];}
}
it("binds reread context identity and complete tuple to the loaded native-driver association only",()=>{
  const f=loadedFixture();withLoaded({value:f.loaded},()=>assert.equal(assertCurrent884OriginalFullLoadedContext(f.c,f.digest),undefined));
});
it.each(["context-digest","tuple-digest","tuple-files","root","applicationRoot","implementationRoot","candidateRoot","role","not-frozen"])("refuses changed loaded-context association %s",fault=>{
  const f=loadedFixture();let loaded=f.loaded;
  if(fault==="context-digest")f.digest="d".repeat(64);
  else if(fault==="tuple-digest")f.c.tuple.digest="d".repeat(64);
  else if(fault==="tuple-files")f.c.tuple.implementation.files={};
  else if(fault==="role")loaded=Object.freeze({...f.loaded,role:"native-anchor"});
  else if(fault==="not-frozen")loaded={...f.loaded};
  else f.c[fault]+="-substituted";
  withLoaded({value:loaded},()=>assert.throws(()=>assertCurrent884OriginalFullLoadedContext(f.c,f.digest)));
});
it("rejects a self-consistent substituted context/inventory and candidate tuple copy against the loaded origin",()=>{
  const f=loadedFixture(),changed=structuredClone(f.c);changed.tuple.implementation.files={};
  const {digest:unused,...body}=changed.tuple;void unused;changed.tuple.digest=sha256Canonical(body);
  const changedContextDigest=sha256Canonical(changed),candidateTupleCopy=structuredClone(changed.tuple);
  assert.equal(sha256Canonical(candidateTupleCopy),sha256Canonical(changed.tuple));
  withLoaded({value:f.loaded},()=>assert.throws(()=>assertCurrent884OriginalFullLoadedContext(changed,changedContextDigest)));
});
it("never invokes loaded-context global accessors or proxy behavior",()=>{
  const f=loadedFixture();let calls=0;
  withLoaded({get(){calls++;return f.loaded;}},()=>assert.throws(()=>assertCurrent884OriginalFullLoadedContext(f.c,f.digest)));
  const proxy=new Proxy(f.loaded,{ownKeys(){calls++;return [];}});
  withLoaded({value:proxy},()=>assert.throws(()=>assertCurrent884OriginalFullLoadedContext(f.c,f.digest)));assert.equal(calls,0);
});
