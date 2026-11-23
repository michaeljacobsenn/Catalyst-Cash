// Connected C215 software qualification: explicit TEST authentication copies, real original packaged/native comparison.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import {fileURLToPath,pathToFileURL} from "node:url";
import {test} from "node:test";
import {createExactTuple,verifyExactTuple} from "./freshness-exact-tuple.mjs";
import {prepareFreshnessRuntime} from "./prepare-freshness-runtime.mjs";
import {prepareK1ProductionFullPackage} from "./freshness-k1-production-full-package.mjs";
import {prepareCurrent884RuntimeContext,RUNTIME_TEST_ROOT as ROOT,RUNTIME_TEST_APPLICATION} from "./test-helpers/current884-runtime-context.mjs";
import {prepareCurrent884AnchorFixture,verifyCurrent884AnchorArtifacts} from "./test-helpers/current884-anchor-fixture.mjs";
import {scanGeneratedContent} from "./scan-generated-content.mjs";
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const applicationRoot=process.env.CURRENT884_RUNTIME_APPLICATION_ROOT,priorRuntime=process.env.CURRENT884_RUNTIME_PRIOR_RUNTIME;
const evidenceRoot=process.env.CURRENT884_ANCHOR_EVIDENCE_ROOT,source=process.env.C215_READONLY_NATIVE_SOURCE;
const mounted=!!(applicationRoot&&priorRuntime&&evidenceRoot&&source&&process.platform==="darwin");
const prefix='globalThis[Symbol.for("CatalystCash.C215.EXPLICIT_PRODUCTION_AUTH_TEST")]';
async function configured(fault){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"bounded-offline-current884-")));
  fs.chmodSync(root,0o700);console.log("C215_FRESH_FIXTURE "+JSON.stringify({root,fault,at:new Date().toISOString()}));
  const implementationCommit=execFileSync("git",["rev-parse","HEAD"],{cwd:ROOT,encoding:"utf8"}).trim();
  const exactTuple=createExactTuple({applicationRoot,implementationRoot:ROOT,applicationCommit:RUNTIME_TEST_APPLICATION,implementationCommit});
  const output=path.join(root,"candidate");
  await prepareFreshnessRuntime({source:priorRuntime,output,exactTuple,applicationRoot,nodeModules:path.join(ROOT,"node_modules")});
  const scoped=fault==="SCOPED_OBSERVATION",entry=process.env.C219_TEST_ENTRY??null;
  const workerSuccessor = process.env.C247_TEST_SUCCESSOR === "1";
  assert.ok(!workerSuccessor || scoped);
  assert.ok(entry===null||scoped&&["DAILY","WAKE","WAKE_LOST_ACK"].includes(entry));
  let packaged=null;
  if(scoped){
    packaged=await prepareK1ProductionFullPackage({source,output:path.join(root,"production-package"),exactTuple,applicationRoot});
    // TEST metadata carries the original reviewed17 inputs/patches plus the mechanically verified new package root.
    const metadata=JSON.parse(fs.readFileSync(path.join(output,"candidate.json")));
    metadata.outputRootHash=packaged.runtimeRootHash;
    const value=JSON.stringify(metadata,null,2)+"\n";scanGeneratedContent("candidate.json",value);
    fs.writeFileSync(path.join(root,"production-package/candidate.json"),value,{flag:"wx",mode:0o600});
  }
  const prepared=await prepareCurrent884RuntimeContext({root,applicationRoot,
    candidateRoot:scoped?packaged.runtimeRoot:path.join(output,"runtime"),implementationCommit});
  const setup=await prepareCurrent884AnchorFixture({prepared,evidenceRoot,priorRuntime,
    ...(scoped?{profile:"OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY"}:{})});
  verifyCurrent884AnchorArtifacts(prepared.context);
  if(!packaged)packaged=await prepareK1ProductionFullPackage({source,output:path.join(root,"production-package"),exactTuple,applicationRoot});
  verifyExactTuple({tuple:packaged.untrustedLocalMaintenanceTuple,applicationRoot,implementationRoot:ROOT,runtimeRoot:packaged.runtimeRoot});
  const c=prepared.context,a=c.anchor;
  const descriptor=JSON.parse(fs.readFileSync(a.descriptorFile));descriptor.runtime.root=packaged.runtimeRoot;descriptor.runtime.rootHash=packaged.runtimeRootHash;
  fs.writeFileSync(a.descriptorFile,JSON.stringify(descriptor,null,2)+"\n");
  const config=JSON.parse(fs.readFileSync(a.configFile));config.activation="ACTIVE";
  fs.writeFileSync(a.configFile,JSON.stringify(config,null,2)+"\n");
  const graph=path.join(root,"explicit-C215-TEST-auth-graph");fs.mkdirSync(graph,{mode:0o700});
  const fixtureFile=path.join(root,"c215-test-fixture.json"),bootstrap=path.join(graph,"bootstrap.mjs");
  const names=["freshness-pilot-day-state.mjs","freshness-pilot-environment.mjs","freshness-anchor-launcher.mjs","freshness-anchor-accounting-preload.mjs",
    "freshness-pilot-anchor-renewal.mjs","freshness-k1-full-native-views.mjs","freshness-pilot-anchor-build.mjs","freshness-record-signing-reservation.mjs"];
  if(scoped)names.push("freshness-k1-scoped-native-reference.mjs","freshness-k1-scoped-witness-inputs.mjs","bounded-scoped-selector-execution.mjs");
  if(entry)names.push("freshness-pilot-daily-cycle.mjs","freshness-pilot-wake.mjs","freshness-pilot-preclaim-readiness.mjs");
  const graphURLs=Object.fromEntries(names.map(name=>[name,pathToFileURL(path.join(graph,name)).href]));
  const substitutions=[];
  for(const name of names){
    const originalURL=new URL("./"+name,import.meta.url),original=fs.readFileSync(originalURL,"utf8");
    let copied=original.replace(/(from\s+|import\()(["'])(\.\.?\/[^"']+)\2/g,(_all,start,_quote,relative)=>{
      const resolved=new URL(relative,originalURL);return start+JSON.stringify(graphURLs[path.basename(resolved.pathname)]??resolved.href);
    });
    if(name==="freshness-pilot-day-state.mjs")copied=copied
      .replace('try { receipt = await execute({ recordProgress, civilDate: files.civilDate, dayOwnership }); }\n  catch (error) {',
        'try { receipt = await execute({ recordProgress, civilDate: files.civilDate, dayOwnership }); }\n  catch (error) { console.error("C217_TEST_EXECUTOR_EXCEPTION "+JSON.stringify({code:error.code,message:error.message,stack:error.stack}));')
      .replace("const fail = code => {", 'const fail = code => { console.error("C215_TEST_REFUSAL "+JSON.stringify({code,stack:new Error().stack}));')
      .replaceAll("await collectProductionK1DayPreparation(","await "+prefix+".collect(")
      .replaceAll("await collectProductionK1ExternalPreparation(","await "+prefix+".collectExternal(")
      .replaceAll("await collectProductionK1RegisteredAssociation(","await "+prefix+".collectAssociation(")
      .replaceAll("inspectProtectedPreclaimObservationOrigin(",prefix+".origin(")
      .replaceAll("await dispatchProductionK1Presence(","await "+prefix+".dispatch(")
      .replace("deliverScopedCaptureLivenessReport({ report, policy, token });",
        "deliverScopedCaptureLivenessReport({ report, policy, token, fetchImpl: " + prefix + ".fetchLiveness });")
      .replaceAll("await loadVerifiedEnvironmentModule(","await "+prefix+".load(")
      .replaceAll("const logical = await inspectPilotReadonlyLogicalState(owner.config.stateRoot);",
        "const logical = await inspectPilotReadonlyLogicalState(owner.config.stateRoot); "+prefix+".afterPreparationSnapshot();")
      .replace("const logical = await inspectPilotReadonlyRetentionBoundary(owner.config.stateRoot);",
        "const logical = await inspectPilotReadonlyRetentionBoundary(owner.config.stateRoot); "+prefix+".afterRetentionSnapshot();");
    if(name==="freshness-pilot-day-state.mjs"&&!copied.includes(prefix+".fetchLiveness"))
      throw new Error("C215_TEST_LIVENESS_TRANSPORT_NOT_INSTALLED");
    if(workerSuccessor && name==="freshness-pilot-day-state.mjs")copied=copied.replace(
      "const request = state.workerHandoffRequest;", "const request = state.workerHandoffRequest; "+prefix+".publishTestSuccessor(request);");
    if(name==="freshness-anchor-launcher.mjs")copied=copied
      .replace('["--import", ACCOUNTING_PRELOAD, entry, ...args]',
        '["--import", '+JSON.stringify(bootstrap)+', "--import", ACCOUNTING_PRELOAD, entry, ...args]')
      .replace("await owner.revalidatePilotK1OriginalFullProductionLaunch(request);",
        prefix+".afterLauncherImport(); await owner.revalidatePilotK1OriginalFullProductionLaunch(request);")
      .replaceAll("const child = spawn(execPath, nodeArgs,", "const child = "+prefix+".spawn(execPath, nodeArgs,");
    if(workerSuccessor&&name==="freshness-k1-full-native-views.mjs")copied=copied.replace(
      'if((stat.mode&0o777)!==(Number(prior.identity[3])&0o777)||prior.kind==="file"&&(!stat.isFile()||hash(fs.readFileSync(file))!==prior.sha256))fail();',
      'if((stat.mode&0o777)!==(Number(prior.identity[3])&0o777)||prior.kind==="file"&&(!stat.isFile()||hash(fs.readFileSync(file))!==prior.sha256)){console.error("C247_TEST_REFERENCE_FILE_MISMATCH "+JSON.stringify({path:file,expected:prior,actualMode:stat.mode&0o777,actualSha256:stat.isFile()?hash(fs.readFileSync(file)):null}));fail();}');
    if(scoped&&name==="freshness-k1-scoped-native-reference.mjs")copied=copied.replace(
      'const fail=()=>{throw new Error("K1_SCOPED_NATIVE_REFERENCE_REFUSED");};',
      'const fail=()=>{console.error("C217_TEST_REFERENCE_REFUSAL "+JSON.stringify({stack:new Error().stack}));throw new Error("K1_SCOPED_NATIVE_REFERENCE_REFUSED");};')
      .replace('||value.kind==="file"&&(value.identity[4]!=="1"||value.identity[5]!==String(wanted.bytes)||value.sha256!==wanted.sha256))fail();',
        '||value.kind==="file"&&(value.identity[4]!=="1"||value.identity[5]!==String(wanted.bytes)||value.sha256!==wanted.sha256)){console.error("C217_TEST_PREFIX_FILE_MISMATCH "+JSON.stringify({path:name,expected:wanted,actual:value}));fail();}');
    if(scoped&&name==="bounded-scoped-selector-execution.mjs")copied=copied.replace(
      "const child=spawn(process.execPath,args,", "const child="+prefix+".spawnScoped(process.execPath,args,");
    if(scoped&&name==="freshness-pilot-environment.mjs")copied=copied.replace(
      "return selector.supervisedExecutableSelection(descriptor.scopedRun.selectionRoot,",
      "return "+prefix+".runScoped(descriptor.scopedRun.selectionRoot,");
    if(name==="freshness-pilot-environment.mjs")copied=copied
      .replace("const signedAtMs = Date.now();", "const signedAtMs = "+prefix+".custodyNow(index, context.trustedKey.validUntilMs, expiresAtMs);")
      .replace("const signature = crypto.sign(null, signingBytes, context.privateKey);", "const signature = "+prefix+".sign(null, signingBytes, context.privateKey);")
      .replace('["--import",path.join(descriptor.runtime.root,"lib/k1-production-registration-observer.mjs"),',
        '["--import",'+JSON.stringify(bootstrap)+',"--import",path.join(descriptor.runtime.root,"lib/k1-production-registration-observer.mjs"),');
    if(name==="freshness-pilot-anchor-renewal.mjs")copied=copied.replaceAll("failObservedSigningRequest(); throw error;", 'console.error("C215_FIRST_SIGNING_REFUSAL "+JSON.stringify({code:error.code,message:error.message,stack:error.stack})); failObservedSigningRequest(); throw error;').replace("await settleInflight();\n    const original = await import", 'console.error("C215_TEST_RENEWAL_REFUSAL "+JSON.stringify({code:error.code,stack:error.stack})); await settleInflight();\n    const original = await import');
    scanGeneratedContent("C215-TEST-"+name,copied);
    fs.writeFileSync(path.join(graph,name),copied,{flag:"wx",mode:0o600});
    substitutions.push({file:name,atRestSourceSha256:hash(original),executingTestSourceSha256:hash(copied),
      role:name.includes("day-state")?"FIXED_COLLECTOR_PRESENCE_LOADER_AUTH_TEST_COPY":name.includes("launcher")?"CONSISTENT_GRAPH_AND_FIXED_OFFLINE_PRELOAD":"CONSISTENT_GRAPH_IMPORTS_ONLY"});
  }
  // Production native registrar stays the packaged original; its fixed IPC observer receives only the parent's private request.
  const bootstrapText='import {installC215TestData,installC215RegistrationTestFault} from '+JSON.stringify(new URL("./test-helpers/c215-production-continuation-driver.mjs",import.meta.url).href)+';if(process.env.CC_K1_ORIGINAL_REGISTRATION_PRODUCTION)await installC215RegistrationTestFault('+JSON.stringify(fixtureFile)+');else await installC215TestData('+JSON.stringify(fixtureFile)+');\n';
  scanGeneratedContent("C215-bootstrap.mjs",bootstrapText);fs.writeFileSync(bootstrap,bootstrapText,{flag:"wx",mode:0o600});
  const data={context:c,packaged,graph,fault,entry,substitutions,bootstrap,workerSuccessor};
  scanGeneratedContent("c215-test-fixture.json",JSON.stringify(data));fs.writeFileSync(fixtureFile,JSON.stringify(data)+"\n",{flag:"wx",mode:0o600});
  const log=path.join(root,"connected-driver.log");
  const fd=fs.openSync(log,"wx",0o600);
  let result;
  try{
    result=spawnSync("/usr/bin/sandbox-exec",["-p","(version 1)(allow default)(deny network*)",process.execPath,
      fileURLToPath(new URL("./test-helpers/c215-production-continuation-driver.mjs",import.meta.url)),fixtureFile],
      {cwd:ROOT,env:{PATH:"/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",HOME:root,TMPDIR:path.dirname(root),LANG:"C",LC_ALL:"C"},stdio:["ignore",fd,fd],timeout:120000});
  }finally{fs.closeSync(fd);setup.cleanupGeneratedSources?.();}
  const text=fs.readFileSync(log,"utf8");
  console.log("C215_DRIVER_LOG "+JSON.stringify({root,log,status:result.status,signal:result.signal}));
  assert.equal(result.status,0,text);assert.equal(result.signal,null);
  assert.ok(text.includes("C215_CONNECTED_OFFLINE_RESULT"));
  const record=JSON.parse(text.split("\n").find(row=>row.startsWith("C215_CONNECTED_OFFLINE_RESULT ")).slice("C215_CONNECTED_OFFLINE_RESULT ".length));
  assert.equal(record.actualNetworkCalls,0);assert.equal(record.counted,false);return record;
}
// Generated selectors deliberately bind one fixture root. A fresh process prevents
// their ESM module cache from carrying the first root into another disposable case.
async function isolated(fault, workerSuccessor = false){
  const environment={...process.env};delete environment.NODE_TEST_CONTEXT;
  if (workerSuccessor) environment.C247_TEST_SUCCESSOR = "1";
  else delete environment.C247_TEST_SUCCESSOR;
  const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),"--c215-single-fixture",fault],
    {cwd:ROOT,env:environment,encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024});
  process.stdout.write(result.stdout??"");process.stderr.write(result.stderr??"");
  assert.equal(result.error,undefined);assert.equal(result.signal,null);assert.equal(result.status,0);
}
if(process.argv[2]==="--c215-single-fixture"){
  assert.ok(mounted);assert.ok(["NONE","AFTER_PRESENCE_CONTEXT","AFTER_PREPARATION_SNAPSHOT","AFTER_LAUNCH_IMPORT","AFTER_RETENTION_SNAPSHOT","BEFORE_FIRST_SIGNATURE","BEFORE_SECOND_SIGNATURE","FIRST_KEY_EXPIRY","SECOND_KEY_EXPIRY","REGISTRATION_IPC_MISSING","RECEIPT_WINDOW_EXPIRY","ASSOCIATION_MATCH","ASSOCIATION_WRONG_WORKER","ASSOCIATION_CONTEXT_DRIFT","ASSOCIATION_EXPIRED","SCOPED_OBSERVATION"].includes(process.argv[3]));
  await configured(process.argv[3]);
}else{
  test("C247 signed successor joins the original owner through SCOPED and durable report",{skip:!mounted,timeout:190000},
    async()=>{await isolated("SCOPED_OBSERVATION", true);});
  test("C217 same original owner observes nativeSCOPED and complete model through durable341TESTreport HOLD",{skip:!mounted,timeout:190000},async()=>{await isolated("SCOPED_OBSERVATION");});
  test("same production-domain private owner reaches original two signatures and native intake then Worker-association HOLD",{skip:!mounted,timeout:190000},async()=>{await isolated("NONE");});
  test("fresh context drift after presence burns day and blocks capture",{skip:!mounted,timeout:190000},async()=>{await isolated("AFTER_PRESENCE_CONTEXT");});
  for(const fault of ["FIRST_KEY_EXPIRY","SECOND_KEY_EXPIRY","RECEIPT_WINDOW_EXPIRY","REGISTRATION_IPC_MISSING"]){
    test("C215 review repair "+fault,{skip:!mounted,timeout:190000},async()=>{await isolated(fault);});
  }
  for(const fault of ["ASSOCIATION_MATCH","ASSOCIATION_WRONG_WORKER","ASSOCIATION_CONTEXT_DRIFT","ASSOCIATION_EXPIRED"]){
    test("C216 observed association "+fault,{skip:!mounted,timeout:190000},async()=>{await isolated(fault);});
  }
  for(const fault of ["BEFORE_FIRST_SIGNATURE","BEFORE_SECOND_SIGNATURE"]){
    test("C215 custody repair "+fault,{skip:!mounted,timeout:190000},async()=>{await isolated(fault);});
  }
}
