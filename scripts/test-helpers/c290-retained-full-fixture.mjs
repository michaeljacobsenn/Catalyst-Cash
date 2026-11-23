// Kernel-denied retained-state renewal diagnostic, never a second counted calendar day.
// Genuine private SCOPED comparison supplies SQL; target SQL is comparison-only.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { inspectPilotReadonlyLogicalState, inspectPilotReadonlyRetentionBoundary } from "../freshness-pilot-readonly-snapshot.mjs";
import { assertK1OriginalFiniteFullStartSuffix } from "../freshness-k1-full-starts.mjs";
import { inspectOriginalFullHttpsInputTrace } from "../freshness-k1-original-full-input-contract.mjs";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { assertFiniteJournalContinuation } from "../freshness-pilot-protected-context.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function inventory(root) {
  const values=[];
  const visit=file=>{
    const s=fs.lstatSync(file,{bigint:true});assert.equal(fs.realpathSync(file),file);
    const identity=["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(k=>String(s[k]));
    if(s.isDirectory()){values.push([file,{kind:"directory",identity}]);for(const name of fs.readdirSync(file).sort())visit(path.join(file,name));}
    else {assert.ok(s.isFile()&&s.nlink===1n);values.push([file,{kind:"file",identity,sha256:hash(fs.readFileSync(file))}]);}
  };visit(root);return values;
}
function journal(file){const s=fs.lstatSync(file,{bigint:true}),bytes=fs.readFileSync(file);return {path:file,bytes,sha256:hash(bytes),
  identity:["dev","ino","size","mtimeNs","ctimeNs","mode","uid","nlink"].map(k=>String(s[k])).join("|")};}
export async function runRetainedFullFixture(f,comparison){
  assert.ok(f.currentFinite&&f.context.operationalAuthorization===false&&f.context.counted===false);
  const c=f.context,a=c.anchor,root=c.root,offset=f.currentFinite.nextDayOffset??86340000;
  assert.ok([86340000,86400000].includes(offset));
  const model=await import(pathToFileURL(path.join(f.graph,"freshness-k1-scoped-native-reference.mjs")).href);
  const baselineFiles=inventory(a.stateRoot);
  const ticket=model.prepareOriginalRetainedFullBaseline({comparison,files:baselineFiles});
  const baseline=model.readOriginalRetainedFullBaseline(ticket);
  assert.equal(JSON.stringify((await inspectPilotReadonlyLogicalState(a.stateRoot)).logicalState),JSON.stringify(baseline.expectedSql));
  const table=baseline.expectedSql.tables.find(t=>t.name==="sources");
  const sources=table.rows.map(([,cells])=>Object.fromEntries(table.columns.map((col,i)=>[col.name,
    cells[i][0]==="text"?Buffer.from(cells[i][1],"hex").toString("utf8"):null])));
  const sourceUrls=sources.map(row=>({sourceId:row.source_id,url:JSON.parse(row.registry_json).urls[0].url}));
  const before=fs.readFileSync(a.ledgerPath),journalPath=path.join(root,"TEST-integration-attempts.jsonl"),beforeJournal=journal(journalPath);
  const transport=JSON.parse(fs.readFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR));
  const descriptor=JSON.parse(fs.readFileSync(a.descriptorFile));
  const proofPath=path.join(a.stateRoot,"pilot-anchor-renewal/capture-proofs","accounting-proof-"+new Date().toISOString().replaceAll(":","-")+"-"+crypto.randomBytes(4).toString("hex")+".json");
  const request={schemaVersion:1,domain:"ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1",runtimeRoot:f.packaged.runtimeRoot,
    runtimeRootHash:f.packaged.runtimeRootHash,stateRoot:a.stateRoot,ledgerPath:a.ledgerPath,proofPath,sourceIds:sourceUrls.map(r=>r.sourceId),
    sourceUrls,nonce:crypto.randomBytes(32).toString("hex"),openingStarts:before.toString().trim().split("\n").length,
    observationProtocolHash:f.packaged.observationProtocolHash};
  assert.equal(request.openingStarts,1371);
  const inputFile=path.join(root,"C290-retained-full-transport.json");
  fs.writeFileSync(inputFile,JSON.stringify({...transport,substitutionsFile:path.join(root,"C290-full-substitutions.json"),
    networkLog:path.join(root,"C290-full-TEST-network.jsonl")}),{mode:0o600,flag:"wx"});
  const environment={PATH:"/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",HOME:root,TMPDIR:path.dirname(root),
    ...descriptor.watcherEnvironment,CC_REPO:c.applicationRoot,WATCHER_STATE_DIR:a.stateRoot,CC_ACQUISITION_LEDGER:a.ledgerPath,
    CC_K1_ORIGINAL_FULL_PRODUCTION:JSON.stringify(request),CATALYST_ANCHOR_ACCOUNTING_PROOF:proofPath,
    CATALYST_ANCHOR_MAXIMUM_STARTS:"4",CATALYST_ANCHOR_CAMPAIGN:"pilot-record-anchor-capture",
    CATALYST_ANCHOR_ACCOUNTING_MODULE:path.join(f.packaged.runtimeRoot,"lib/acquisition-grant-ledger.mjs"),
    C285_FINITE_FULL_DESCRIPTOR:inputFile,C290_TEST_NEXT_DAY:String(offset)};
  const args=["--import",path.join(c.implementationRoot,"scripts/test-helpers/c290-next-day-clock-preload.mjs"),"--import",f.bootstrap,"--import",path.join(c.implementationRoot,"scripts/freshness-anchor-accounting-preload.mjs"),
    path.join(f.packaged.runtimeRoot,"run.mjs"),"--release-bundle",descriptor.governedRelease.bundle,"--release-binding",descriptor.governedRelease.binding,
    "--expected-app-commit",c.tuple.application.commit,"--max-bundle-age-seconds","604800","--pilot-anchor-manifest",a.manifestFile,
    "--pilot-anchor-digest",a.manifestDigest,"--maximum-starts","4"];
  const startedAt=new Date(Date.now()+offset).toISOString();let pause=null,terminal=null,prefix=null,pauseFiles=null,error=null,acks=0;
  const child=spawn(process.execPath,args,{cwd:f.packaged.runtimeRoot,env:environment,stdio:["ignore","pipe","pipe","ipc"]});
  const chunks=[];child.stdout.on("data",b=>chunks.push(b));child.stderr.on("data",b=>chunks.push(b));
  const timer=setTimeout(()=>{error??=Error("C290_RETAINED_FULL_TIMEOUT");child.kill("SIGTERM");},60000);
  child.on("message",frame=>{const run=async()=>{
    assert.equal(frame.nonce,request.nonce);assert.equal(frame.pid,child.pid);assert.equal(frame.ppid,process.pid);
    assert.equal(frame.atRestRuntimeRootHash,f.packaged.runtimeRootHash);assert.equal(frame.observationProtocolHash,f.packaged.observationProtocolHash);
    if(frame.type==="K1_ORIGINAL_FULL_RETENTION_PAUSE_PRODUCTION"){
      assert.equal(pause,null);pause=frame;
      const w=f.currentFinite.records.slice(11).find(row=>Date.parse(row.effectiveFrom)<=Date.parse(frame.pausedAt)&&Date.parse(frame.pausedAt)<Date.parse(row.expiresAt));
      const starts=assertK1OriginalFiniteFullStartSuffix({beforeBytes:before,afterBytes:fs.readFileSync(a.ledgerPath),attemptId:frame.attemptId,
        startedAt,completedAt:frame.pausedAt,expectedHosts:["paypal.com","onepay.com"],expectedSources:sourceUrls,
        recordedWindow:{status:"RECORDED_WINDOW_BOUND_METADATA",window:w,recordSha256:sha256Canonical(w)}});
      inspectOriginalFullHttpsInputTrace({inputTrace:frame.inputTrace,trace:frame.trace,attemptId:frame.attemptId,stateRoot:a.stateRoot,
        prefix:frame.inputPrefix,terminal:false,starts,bindings:sourceUrls});
      const nativeDocuments=frame.trace.filter(row=>row.method==="recordObservation").map(row=>({sourceId:row.arguments[1].sourceId,
        documents:row.arguments[1].evidence.documents.map(d=>({phase:d.phase,bodySha256:d.rawContentHash,byteLength:d.rawByteLength,receiptSha256:d.receiptCanonicalHash}))}));
      assertFiniteJournalContinuation(beforeJournal,journal(journalPath),{phase:"anchor",windowId:w.windowId,attemptId:frame.attemptId,
        pausedAt:frame.pausedAt,sources:sourceUrls,starts,nativeDocuments});
      prefix=await model.deriveOriginalRetainedFullPreRetentionReference({ticket,frame,proofPath,proofBytes:fs.readFileSync(proofPath,"utf8"),witnessInput:{attemptId:frame.attemptId,before:baseline.expectedSql,
        trace:frame.trace,completedAt:frame.pausedAt,stateRoot:a.stateRoot,witnessRoot:a.stateRoot,gatewayWitnessRoot:a.stateRoot,
        runtimeRoot:f.packaged.runtimeRoot,runtimeRootHash:f.packaged.runtimeRootHash,...baseline.nativeContext.policies,expectedAppCommit:c.tuple.application.commit,
        provider:{kind:"ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS",inputTrace:frame.inputTrace,prefix:frame.inputPrefix},
        governedBundleRoot:descriptor.governedRelease.bundle,governedReceiptPath:descriptor.governedRelease.binding,maxBundleAgeSeconds:604800}});
      model.compareOriginalScopedPreRetentionReference(prefix,(await inspectPilotReadonlyRetentionBoundary(a.stateRoot)).logicalState);
      pauseFiles=inventory(a.stateRoot);model.compareOriginalScopedPreRetentionFiles({prefix,files:pauseFiles});
      acks++;child.send({schemaVersion:1,type:"K1_ORIGINAL_FULL_RETENTION_OBSERVED_PRODUCTION",nonce:request.nonce,attemptId:frame.attemptId});
    }else{assert.equal(frame.type,"K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION");assert.equal(terminal,null);terminal=frame;}
  };run().catch(e=>{error??=e;child.kill("SIGTERM");});});
  const exit=await new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",(code,signal)=>resolve({code,signal}));});
  clearTimeout(timer);fs.writeFileSync(path.join(root,"C290-retained-full-child.log"),Buffer.concat(chunks),{mode:0o600,flag:"wx"});
  fs.writeFileSync(path.join(root,"C290-private-retained-frames.json"),JSON.stringify({pause,terminal,exit,error:error?.stack??null}),{mode:0o600,flag:"wx"});
  if(error)throw error;
  assert.equal(exit.signal,null);assert.equal(exit.code,4);assert.equal(acks,1);assert.equal(terminal.diagnosticError,null);
  const predicted=model.deriveOriginalRetainedFullPublishedReference({prefix,frame:terminal,retentionInventory:pauseFiles,
    proofPath,proofBytes:fs.readFileSync(proofPath,"utf8")});
  const matched=model.compareOriginalScopedPublishedReference({reference:predicted,
    sql:(await inspectPilotReadonlyLogicalState(a.stateRoot)).logicalState,files:inventory(a.stateRoot)});
  assert.equal(matched.comparedTables,23);assert.equal(fs.readFileSync(a.ledgerPath).toString().trim().split("\n").length,1373);
  const fullModel=model.readOriginalRetainedFullComparedModel(matched);
  assert.equal(fullModel.profile,"RETAINED_FULL");assert.equal(fullModel.stateRoot,a.stateRoot);
  assert.equal(fullModel.attemptId,terminal.attempt.attemptId);
  assert.equal(JSON.stringify(fullModel.sqlModel.expected),JSON.stringify(predicted.expectedSql));
  assert.throws(()=>model.readOriginalRetainedFullComparedModel(structuredClone(matched)));
  assert.deepEqual(fs.readFileSync(a.ledgerPath).subarray(0,before.length),before);
  console.log("C290_RETAINED_FULL_DIAGNOSTIC "+JSON.stringify({comparedTables:23,starts:2,acks,originalLedgerStarts:1367,
    copiedClosingStarts:1373,canonicalSecondCalendarDay:false,counted:false,actualNetworkCalls:0}));
  model.discardOriginalScopedNativeReference(ticket);
}
