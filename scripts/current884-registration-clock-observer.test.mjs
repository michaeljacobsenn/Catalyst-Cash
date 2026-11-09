import {afterAll,afterEach,beforeAll,expect,it} from "vitest";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {createDisposableNativeRewards} from "./test-helpers/disposable-native-rewards.mjs";
import {installCurrent884OriginalRegistrationObserver} from "./test-helpers/current884-registration-clock-observer.mjs";
afterEach(()=>{delete globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];});
it.each([null,{},Object.freeze({})])("C188 observer refuses fabricated context before imports or filesystem access",async context=>{
  await expect(installCurrent884OriginalRegistrationObserver(context)).rejects.toThrow(/OBSERVER_REFUSED/);
});
it("C188 observer refuses a caller-shaped TEST context outside the native child role",async()=>{
  const context={role:"native-register",mode:"OFFLINE_QUALIFICATION",operationalAuthorization:false,counted:false,
    anchor:{originalFullRegistrationTest:true}};
  globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]=context;
  await expect(installCurrent884OriginalRegistrationObserver(context)).rejects.toThrow(/OBSERVER_REFUSED/);
});


let nativeFixture,runtime,runtimeHash;
const protect=(file,mode)=>{const stat=fs.lstatSync(file);if(stat.isDirectory()){fs.chmodSync(file,mode===0o500?0o700:mode);for(const name of fs.readdirSync(file))protect(path.join(file,name),mode);fs.chmodSync(file,mode);}else fs.chmodSync(file,mode===0o500?0o400:0o600);};
beforeAll(async()=>{
  nativeFixture=await createDisposableNativeRewards({now:new Date().toISOString(),snapshot:"e".repeat(40)});
  runtime=path.join(nativeFixture.root,"observer-sealed-runtime");fs.cpSync(nativeFixture.runtimeRoot,runtime,{recursive:true});protect(runtime,0o700);
  // Match the original class pinned by the observer with the existing reviewed diagnostic patch.
  execFileSync("git",["apply","-p1","--include=lib/control-plane.mjs","--include=lib/native-thin-proof.mjs","-"],
    {cwd:runtime,input:fs.readFileSync("scripts/runtime-patches/diagnostic-bounds.patch"),stdio:"pipe"});
  const integrity=await nativeFixture.native("lib/runtime-package-integrity.mjs");
  fs.writeFileSync(path.join(runtime,integrity.RUNTIME_PACKAGE_MANIFEST_NAME),JSON.stringify(integrity.buildRuntimePackageManifest(runtime)));
  protect(runtime,0o500);runtimeHash=integrity.verifyRuntimePackageIntegrity({root:runtime}).rootHash;
});
afterAll(()=>{nativeFixture?.cleanup();});

const nativeClockComponent = String.raw`async function nativeClockComponent({context,foreign,observerFile}){
  const assert=(await import("node:assert/strict")).default,fs=(await import("node:fs")).default,path=(await import("node:path")).default;
  const{pathToFileURL}=await import("node:url"),crypto=await import("node:crypto");
  globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]=context;
  const observer=await import(pathToFileURL(observerFile).href);await observer.installCurrent884OriginalRegistrationObserver(context);
  const{CatalogLedger}=await import(pathToFileURL(path.join(context.anchor.runtimeRoot,"lib/control-plane.mjs")).href);
  const date=new Date(),receivers=[];
  function originalClock(){receivers.push(this);return date;}
  const ledger=new CatalogLedger(path.join(context.anchor.stateRoot,"catalog-control.sqlite"),{clock:originalClock,officialHostTrustPolicy:null,watcherTransportTrustPolicy:null});
  try{
    for(let i=0;i<11;i++)assert.strictEqual(foreign&&i===0?ledger.clock.call({}):ledger.clock(),date);
    for(let i=0;i<3;i++)ledger.setMeta("TEST-detached-clock-"+i,"TEST-component-only");
  }finally{ledger.close();}
  const frame=JSON.parse(fs.readFileSync(path.join(context.root,"original-full-TEST-registration-frame.json")));
  assert.equal(receivers.length,14);assert.deepEqual(receivers.slice(11),[undefined,undefined,undefined]);
  assert.equal(frame.closed,true);assert.equal(frame.instances,1);assert.equal(frame.closes,1);assert.equal(frame.diagnosticValid,!foreign);
  assert.equal(frame.clocks.length,foreign?13:14);assert.deepEqual([...new Set(frame.clocks)],[date.toISOString()]);
  assert.equal(frame.executionAuthority,false);assert.equal(frame.counted,false);
  if(foreign)assert.equal(process.exitCode,78);
  assert.equal(crypto.createHash("sha256").update(Function.prototype.toString.call(CatalogLedger.prototype.close)).digest("hex"),"eae9ccef63ebeb802fc27613feff8ee17e76c57283243d94f6b159ec8362aa7e");
  // Expected invalid diagnostic is asserted above; report the component result, never qualify it as valid.
  process.exitCode=0;process.stdout.write(JSON.stringify({diagnosticValid:frame.diagnosticValid,recordedClocks:frame.clocks.length,originalCalls:receivers.length,detachedCalls:3}));
}`;
it.each([false,true])("C194 actual native detached clock calls retain14inputs; foreign receiver%s refuses",foreign=>{
  // Plain Node preserves exact pinned Function source; Vitest transforms native imports. No native registration.
  const root=fs.mkdtempSync(path.join(nativeFixture.root,"observer-component-")),stateRoot=path.join(root,"state"),release=path.join(stateRoot,"pilot-anchors/staging/TEST-component");
  fs.mkdirSync(release,{recursive:true,mode:0o700});
  const request={type:"ORIGINAL_REGISTRATION_REQUEST_TEST_ONLY",claimSha256:"a".repeat(64),contextDigest:"b".repeat(64),nonce:"c".repeat(64),parentPid:process.pid,
    releaseBundleHash:"d".repeat(64),releaseDirectory:release,runtimeRootHash:runtimeHash,sourceCommit:"e".repeat(40)};
  fs.writeFileSync(path.join(root,"original-full-TEST-registration-request.json"),JSON.stringify(request),{mode:0o600});
  const context={root,contextDigest:request.contextDigest,role:"native-register",mode:"OFFLINE_QUALIFICATION",operationalAuthorization:false,counted:false,
    tuple:{implementation:{commit:request.sourceCommit}},anchor:{originalFullRegistrationTest:true,runtimeRoot:runtime,runtimeRootHash:runtimeHash,stateRoot}};
  const input={context,foreign,observerFile:path.resolve("scripts/test-helpers/current884-registration-clock-observer.mjs")};
  const code="await ("+nativeClockComponent+")("+JSON.stringify(input)+");";
  const stdout=execFileSync(process.execPath,["--input-type=module","--eval",code,path.join(runtime,"tools/sync-record-release.mjs"),"--release",release],
    {encoding:"utf8",env:{...process.env,NODE_NO_WARNINGS:"1",CC_CURRENT884_ANCHOR_ROLE:context.role,WATCHER_STATE_DIR:stateRoot},stdio:["ignore","pipe","pipe"]});
  expect(JSON.parse(stdout)).toEqual({diagnosticValid:!foreign,recordedClocks:foreign?13:14,originalCalls:14,detachedCalls:3});
});
