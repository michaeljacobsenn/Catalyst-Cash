// C214 explicit copied authentication boundary. No original production owner accepts this TEST graph.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const symbol=Symbol.for("CatalystCash.C214.EXPLICIT_PRODUCTION_AUTH_TEST");
export async function installC214TestData(file){
  const f=JSON.parse(fs.readFileSync(file)),c=f.context;
  const {sha256Canonical}=await import("../catalog-maintenance-adapter-contracts.mjs");
  const {verifyExactTuple}=await import("../freshness-exact-tuple.mjs");
  verifyExactTuple({tuple:c.tuple,applicationRoot:c.applicationRoot,implementationRoot:ROOT,runtimeRoot:f.packaged.runtimeRoot});
  const {contextDigest,...body}=c;assert.equal(sha256Canonical(body),contextDigest);
  const {reconstructCurrent884TestDataAfterStarts,CURRENT884_TEST_DATA_PINS}=await import("./current884-test-data.mjs");
  const sources=Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(name=>[name,fs.readFileSync(path.join(ROOT,name))]));
  const data=reconstructCurrent884TestDataAfterStarts({sources,ledgerBytes:fs.readFileSync(path.join(c.root,"full884-seed.jsonl")),root:c.root,at:c.data.descriptor.fixtureAt});
  assert.equal(sha256Canonical(data),sha256Canonical(c.data));
  const modules=new Map(),runtimeDataPaths={"shared/a6FreshnessCapacity.js":"lib/a6-freshness-capacity.mjs",
    "scripts/acquisition-approved-extension.mjs":"lib/acquisition-approved-extension.mjs","scripts/catalog-refresh-grant-policy.mjs":"lib/catalog-refresh-grant-policy.mjs"};
  for(const [name,text]of Object.entries(data.modules))modules.set(pathToFileURL(path.join(ROOT,name)).href,{original:sources[name],test:Buffer.from(text)});
  for(const [name,relative]of Object.entries(runtimeDataPaths)){
    const target=path.join(f.packaged.runtimeRoot,relative);assert.equal(hash(fs.readFileSync(target)),hash(sources[name]));
    modules.set(pathToFileURL(target).href,{original:sources[name],test:Buffer.from(data.modules[name])});
  }
  const {registerHooks}=await import("node:module");
  registerHooks({load(url,context,next){
    const loaded=next(url,context),item=modules.get(url);
    if(!item)return loaded;
    assert.equal(hash(Buffer.from(loaded.source)),hash(item.original));
    return {...loaded,source:item.test,shortCircuit:true};
  }});
  if(process.env.CC_K1_ORIGINAL_FULL_PRODUCTION){
    process.env.ANCHOR_PAGE_NETWORK=c.anchor.pageTable;process.env.ANCHOR_PAGE_NETWORK_LOG=c.anchor.pageLog;
    await import("./anchor-page-network.mjs");delete process.env.ANCHOR_PAGE_NETWORK;delete process.env.ANCHOR_PAGE_NETWORK_LOG;
  }
  return f;
}
export async function runC214TestDriver(file){
  const f=await installC214TestData(file),c=f.context;
  const day=await import(pathToFileURL(path.join(f.graph,"freshness-pilot-day-state.mjs")).href);
  const {readAnchorRenewalConfiguration}=await import("../freshness-pilot-anchor-renewal.mjs");
  const {inspectPilotReadonlyLogicalState}=await import("../freshness-pilot-readonly-snapshot.mjs");
  const {canonicalCatalogJson,signCatalogEnvelope}=await import("../../shared/catalogEnvelopeSignature.js");
  const {K1_TOUCHID_KEY_ID}=await import("../freshness-k1-presence.mjs");
  const pair=await crypto.webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const privateKeyPkcs8=Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8",pair.privateKey)).toString("base64url");
  const publicKeySpki=Buffer.from(await crypto.webcrypto.subtle.exportKey("spki",pair.publicKey)).toString("base64url");
  const seen=new WeakSet(),flags={collects:0,dispatches:0,spawns:0,acks:0,missing:[],drift:false,expired:false,token:null};
  const external=hash(fs.readFileSync(c.anchor.descriptorFile)),config=readAnchorRenewalConfiguration(path.dirname(c.anchor.configFile));
  const collector=async(externalOnly=false)=>{
    flags.collects++;
    const current=readAnchorRenewalConfiguration(path.dirname(c.anchor.configFile)),dayState=day.readPilotDayState(current);
    const logical=externalOnly?null:await inspectPilotReadonlyLogicalState(current.stateRoot),observation=Object.freeze({testOnly:true});
    seen.add(observation);
    return {...(externalOnly?{type:"PRODUCTION_EXTERNAL_TRANSITION_DATA_ONLY"}:{}),config:current,dayState,missing:[...flags.missing,...(!dayState.newDayAllowed?["PILOT_DAY_ALREADY_OWNED"]:[])],observation,
      context:{stageDigest:c.anchor.selectionHash,manifestDigest:c.anchor.manifestDigest,tupleDigest:c.tuple.digest,
        authorityDigest:external,floorDigest:external,sourceWindowDigest:c.data.descriptor.descriptorDigest,
        implementationCommit:c.tuple.implementation.commit,protectedContextDigest:c.contextDigest},
      externalFactsSha256:flags.drift?"0".repeat(64):external,externalIdentitySha256:external,
      transitionFactsSha256:flags.drift?"0".repeat(64):external,transitionIdentitySha256:external,
      acquisitionLedgerSha256:hash(fs.readFileSync(current.ledgerPath)),nativeLogicalStateSha256:logical?.logicalStateSha256??null,
      providerRecordSha256:external,publicKeySpkiSha256:hash(Buffer.from(publicKeySpki,"base64url")),
      minimumExpiresAt:new Date(flags.expired?0:Date.now()+120000).toISOString()};
  };
  globalThis[symbol]={
    collect:()=>collector(),collectExternal:()=>collector(true),origin(value){assert.ok(seen.has(value));},
    afterPreparationSnapshot(){if(f.fault==="AFTER_PREPARATION_SNAPSHOT")flags.drift=true;},
    afterLauncherImport(){if(f.fault==="AFTER_LAUNCH_IMPORT")flags.expired=true;},
    afterRetentionSnapshot(){if(f.fault==="AFTER_RETENTION_SNAPSHOT")flags.drift=true;},
    spawn(...args){
      flags.spawns++;const child=spawn(...args),send=child.send;
      child.send=function(message,...rest){if(message?.type==="K1_ORIGINAL_FULL_RETENTION_OBSERVED_PRODUCTION")flags.acks++;return send.call(this,message,...rest);};
      return child;
    },
    async load(value){
      assert.equal(value.environmentModule,path.join(ROOT,"scripts/freshness-pilot-environment.mjs"));
      assert.equal(value.environmentModuleSha256,hash(fs.readFileSync(value.environmentModule)));
      return {module:await import(pathToFileURL(path.join(f.graph,"freshness-pilot-environment.mjs")).href)};
    },
    async dispatch(token){
      flags.token=token;flags.dispatches++;
      const request=day.readProductionK1PresenceDispatch(token);
      const receipt=await signCatalogEnvelope(JSON.parse(request.canonicalChallengeBytes),{keyId:K1_TOUCHID_KEY_ID,privateKeyPkcs8});
      if(f.fault==="AFTER_PRESENCE_CONTEXT")flags.drift=true;
      return {receiptBytes:canonicalCatalogJson(receipt),publicKeySpki,providerRecordSha256:external,nativeReaped:true};
    },
  };
  for(const fake of [{},Object.freeze({domain:"ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1"})]){
    assert.throws(()=>day.assertPilotK1OriginalFullProductionLaunch(fake));
    await assert.rejects(()=>day.revalidatePilotK1OriginalFullProductionLaunch(fake));
    assert.throws(()=>day.assertPilotK1OriginalFullProductionRetentionAck(fake));
    assert.throws(()=>day.assertPilotK1OriginalFullLaunch(fake));
  }
  const before=fs.readFileSync(config.ledgerPath);
  flags.missing=["PRODUCTION_PROVIDER_INCOMPLETE"];
  assert.equal((await day.runProductionK1ObservedFullBoundary(path.dirname(c.anchor.configFile))).canonicalClaimCreated,false);
  assert.equal(flags.dispatches,0);assert.deepEqual(fs.readFileSync(config.ledgerPath),before);
  flags.missing=[];
  const result=await day.runProductionK1ObservedFullBoundary(path.dirname(c.anchor.configFile));
  fs.writeFileSync(path.join(c.root,"c214-private-result.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
  if(f.fault==="NONE"){
    assert.equal(flags.spawns,1);assert.equal(flags.acks,1);
    assert.equal(result.stoppedAt,"K1_PRODUCTION_FULL_COMPARED_HOLD",JSON.stringify(result));
    assert.equal(result.dayOutcome.observation.sqlAndFilesExact,true);
    assert.equal(result.dayOutcome.observation.comparison.comparedTables,23);
    assert.equal(result.dayOutcome.observation.comparison.artifactCount,8);
    assert.equal(result.dayOutcome.observation.ownerClosed,true);
    assert.equal(result.dayOutcome.observation.appendedStarts,2);
    const after=fs.readFileSync(config.ledgerPath);
    assert.deepEqual(after.subarray(0,before.length),before);
    assert.equal(after.subarray(before.length).toString().trim().split("\n").length,2);
    const state=day.readPilotDayState(config);assert.equal(state.state,"REVIEW_REQUIRED");assert.deepEqual(state.completedSteps,["LEDGER_PREFIX"]);
    const evidence=result.evidenceRoot,raw=JSON.parse(fs.readFileSync(path.join(evidence,"raw-child-observation.json"))).value;
    assert.equal(raw.fullPauseCount,1);assert.equal(raw.fullFrameCount,1);
    assert.equal(raw.fullFrame.retentionAcknowledgments,1);assert.equal(raw.fullFrame.accounting.phase,"CLOSED");
    assert.equal(raw.fullFrame.diagnosticError,null);
    assert.equal(raw.fullFrame.trace.filter(row=>row.method==="recordObservation").length,2);
    assert.equal(raw.fullFrame.inputTrace.filter(row=>row.kind==="https-hop-input").length,2);
    assert.equal(fs.existsSync(path.join(config.stateRoot,".run-lock")),false);
  }else if(f.fault==="AFTER_PRESENCE_CONTEXT"){
    assert.equal(result.stoppedAt,"DAY_K1_PRODUCTION_CONTEXT_CHANGED",JSON.stringify(result));
    assert.equal(result.canonicalClaimCreated,false);assert.deepEqual(fs.readFileSync(config.ledgerPath),before);
    assert.equal(flags.spawns,0);assert.equal(flags.acks,0);
  }else{
    assert.equal(result.canonicalClaimCreated,true);assert.equal(result.code,78);assert.equal(result.privateOwnerClosed,true);
    assert.notEqual(result.stoppedAt,"K1_PRODUCTION_FULL_COMPARED_HOLD");assert.equal(flags.acks,0);
    if(f.fault==="AFTER_RETENTION_SNAPSHOT"){
      assert.equal(flags.spawns,1);const after=fs.readFileSync(config.ledgerPath);assert.deepEqual(after.subarray(0,before.length),before);
      assert.equal(after.subarray(before.length).toString().trim().split("\n").length,2);
      const raw=JSON.parse(fs.readFileSync(path.join(result.evidenceRoot,"raw-child-observation.json"))).value;
      assert.equal(raw.fullPauseCount,1);assert.equal(raw.fullFrameCount,0);assert.equal(raw.fullProtocolError,"ORIGINAL_FULL_OBSERVATION_REFUSED");
    }else{
      assert.equal(flags.spawns,0);assert.deepEqual(fs.readFileSync(config.ledgerPath),before);
      assert.equal(result.dayOutcome.detail,"DAY_K1_PRODUCTION_CONTEXT_CHANGED");
    }
  }
  assert.equal(flags.dispatches,1);
  assert.throws(()=>day.readProductionK1PresenceDispatch(flags.token));
  const ledger=fs.readFileSync(config.ledgerPath);
  const again=await day.runProductionK1ObservedFullBoundary(path.dirname(c.anchor.configFile));
  assert.equal(again.canonicalClaimCreated,false);assert.equal(flags.dispatches,1);assert.deepEqual(fs.readFileSync(config.ledgerPath),ledger);
  for(const name of ["record-signing-reservations","record-judge-signing.jsonl"])
    assert.equal(fs.existsSync(path.join(config.stateRoot,"pilot-anchor-renewal",name)),false);
  console.log("C214_CONNECTED_OFFLINE_RESULT "+JSON.stringify({fault:f.fault,stoppedAt:result.stoppedAt,
    compared:result.dayOutcome?.observation?.comparison??null,ownerClosed:true,repeatedDispatches:0,childSpawns:flags.spawns,retentionAcks:flags.acks,
    originalPackageRootHash:f.packaged.runtimeRootHash,observationProtocolHash:f.packaged.observationProtocolHash,
    sourceSubstitutions:f.substitutions,actualNetworkCalls:0,executionAuthority:false,counted:false}));
}
if(process.argv[1]===fileURLToPath(import.meta.url))await runC214TestDriver(process.argv[2]);
