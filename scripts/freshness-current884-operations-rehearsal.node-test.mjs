// Historical C199 report association into existing operations only. No capture, compiler, claim or live transport.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {handleCatalogControlScopedOccurrenceRoute,monitorScopedOccurrences} from "../worker/src/routes/catalogControlScopedOccurrence.js";
import {latestCalendarOccurrence} from "./freshness-calendar-owner.mjs";
import {initializeOutbox,publishTask,wakeOutbox,manualResend,outboxStatus,copyTask} from "./freshness-notification-outbox.mjs";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),evidence=process.env.CURRENT884_OPERATIONS_C199_EVIDENCE_ROOT;
const PIN={summary:"e45ea334db9281e053c0b5454a0280e76889f35dc3bda33a00f163280b933632",lineage:"6790d4ad86c25b49a3f51fac8de8febe9f3bee6317fdf137e17bf7e91ad58781",witness:"5bc0c3a41df09c3104411923f653d3f5e275bfe6066a8ae5abcc8d946c77768f",producer:"35234258fbd945f638e6c26dff7a8247dfecad08",ledger:"05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd"};
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
function readStable(file,expected=null){
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
    const before=fs.fstatSync(fd,{bigint:true});assert.equal(before.isFile(),true);assert.equal(before.uid,BigInt(process.getuid()));assert.equal(before.nlink,1n);assert.ok(before.size<=16n*1024n*1024n);
    const bytes=fs.readFileSync(fd),after=fs.fstatSync(fd,{bigint:true}),named=fs.lstatSync(file,{bigint:true});
    const fields=["dev","ino","mode","uid","nlink","size","mtimeNs","ctimeNs"];
    for(const stat of [after,named])for(const key of fields)assert.equal(stat[key],before[key]);
    if(expected!==null)assert.equal(hash(bytes),expected);
    return {bytes,identity:Object.fromEntries(fields.map(key=>[key,String(before[key])])),sha256:hash(bytes)};
  }finally{fs.closeSync(fd);}
}
function root(){const parent=path.join(ROOT,".local-test-logs");fs.mkdirSync(parent,{recursive:true,mode:0o700});assert.equal(fs.realpathSync(parent),parent);assert.equal(fs.lstatSync(parent).isDirectory(),true);assert.equal(fs.lstatSync(parent).uid,process.getuid());const result=fs.realpathSync(fs.mkdtempSync(path.join(parent,"C199-operations-rehearsal-")));fs.chmodSync(result,0o700);return result;}

test("C200 copied evidence byte corruption and hardlinks refuse before association",()=>{
  const directory=root(),file=path.join(directory,"manual-custody-fixture.json"),bytes=Buffer.from('{"TEST":"custody-only"}');
  try{
    fs.writeFileSync(file,bytes,{mode:0o600});assert.equal(readStable(file,hash(bytes)).sha256,hash(bytes));
    fs.writeFileSync(file,Buffer.from('{"TEST":"changed"}'));assert.throws(()=>readStable(file,hash(bytes)));
    fs.writeFileSync(file,bytes);fs.linkSync(file,path.join(directory,"manual-alias.json"));assert.throws(()=>readStable(file,hash(bytes)));
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

test("C200 genuine C199 completed report connects read-only status/monitor and isolated synthetic operations",{skip:!evidence},async()=>{
  const q=fs.realpathSync(evidence);assert.equal(q,path.resolve(evidence));
  const summaryFile=path.join(q,"C199-registration-scoped-worker-public-diagnostic.json"),lineageFile=path.join(q,"C199-original-scoped-worker-lineage-public.json"),witnessFile=path.join(q,"C199-SAFE-WITNESS-RECOVERY-RECEIPT.json");
  const summaryRead=readStable(summaryFile,PIN.summary),lineageRead=readStable(lineageFile,PIN.lineage),witnessRead=readStable(witnessFile,PIN.witness);
  const summary=JSON.parse(summaryRead.bytes),lineage=JSON.parse(lineageRead.bytes),witness=JSON.parse(witnessRead.bytes);
  assert.equal(witness.sourceHead,PIN.producer);assert.equal(summary.stoppedAt,"K1_TEST_SCOPED_WORKER_LINEAGE_HELD");
  assert.equal(summary.canonicalOwnerClosedBeforeScoped,true);assert.equal(summary.counted,false);assert.equal(summary.completePostScopedSqlAndFiles,false);
  assert.equal(summary.scoped.occurrenceStatus,"COMPLETED");assert.equal(summary.scoped.recordDenominator,341);
  const originalRoot=path.dirname(summary.scoped.canonicalLineage.file);
  assert.equal(fs.realpathSync(originalRoot),originalRoot);assert.equal(path.basename(originalRoot).startsWith("bounded-offline-current884-"),true);
  const originalInfo=fs.lstatSync(originalRoot);assert.equal(originalInfo.isDirectory(),true);assert.equal(originalInfo.uid,process.getuid());assert.equal(originalInfo.mode&0o777,0o700);
  assert.equal(readStable(summary.scoped.canonicalLineage.file,PIN.lineage).sha256,lineageRead.sha256);
  const originalDB=witness.retainedWorkerDatabase.path;assert.equal(originalDB,path.join(originalRoot,"scoped-worker-test.sqlite"));
  for(const suffix of ["-wal","-shm"])assert.equal(fs.existsSync(originalDB+suffix),false);
  const dbRead=readStable(originalDB,witness.retainedWorkerDatabase.sha256),originalLedger=path.join(originalRoot,"shared-acquisition-ledger.jsonl");
  const ledgerRead=readStable(originalLedger);assert.equal(ledgerRead.bytes.toString("utf8").trim().split("\n").length,890);
  const actualLedger=path.join(q,"../real-source-evidence-20260910/acquisition-ledger.jsonl"),actualRead=readStable(actualLedger,PIN.ledger);
  const watched=new Map([[summaryFile,summaryRead],[lineageFile,lineageRead],[witnessFile,witnessRead],[originalDB,dbRead],[originalLedger,ledgerRead],[actualLedger,actualRead]]);
  for(const name of ["original-full-TEST-scoped-handoff.json","original-full-TEST-registration-frame.json"])watched.set(path.join(originalRoot,name),readStable(path.join(originalRoot,name)));
  const directory=root(),copiedDB=path.join(directory,"copied-C199-worker.sqlite"),outboxRoot=path.join(directory,"synthetic-audit-outbox");
  fs.writeFileSync(copiedDB,dbRead.bytes,{flag:"wx",mode:0o600});fs.mkdirSync(outboxRoot,{mode:0o700});
  let db,networkCalls=0;const priorFetch=globalThis.fetch;
  globalThis.fetch=async()=>{networkCalls++;throw new Error("LIVE_NETWORK_PROHIBITED_IN_OPERATIONS_REHEARSAL");};
  try{
    db=new DatabaseSync(copiedDB,{readOnly:true});db.exec("PRAGMA query_only=ON");
    const rows=db.prepare("SELECT * FROM catalog_control_scoped_occurrence_reports").all();assert.equal(rows.length,1);
    const row=rows[0],report=JSON.parse(row.payload_json);assert.equal(row.status,"COMPLETED");assert.equal(hash(row.payload_json),lineage.reportSha256);
    assert.equal(report.assignmentIdentity,row.assignment_identity);assert.equal(report.denominator,341);assert.equal(report.authorityEvidence.attemptId,lineage.attemptId);
    const count=table=>Number(db.prepare("SELECT COUNT(*) AS count FROM "+table).get().count);
    const beforeCounts={reports:count("catalog_control_scoped_occurrence_reports"),incidents:count("catalog_control_scoped_occurrence_incidents"),outbox:count("catalog_control_scoped_occurrence_outbox")};
    let reads=0;
    // Only the existing completed-report SELECT path is admitted. Any monitor write fails on this read-only copy.
    const adapter={prepare(sql){let values=[];const statement={bind(...input){values=input;return statement;},async first(){reads++;return db.prepare(sql).get(...values)??null;}};return statement;}};
    const date=report.occurrence.slice(6),standing={assignmentIdentity:report.assignmentIdentity,authorityId:report.authority.id,authorityEpoch:report.authority.epoch,
      cohort:report.cohort,cohortHash:report.authority.cohortHash,denominator:341,inventoryBinding:report.inventoryBinding,owner:report.owner,
      selectionHash:report.selectionHash,timeZone:"America/New_York",windowStart:date,windowEnd:date};
    const token="fixture-".repeat(8),env={DB:adapter,CATALOG_CONTROL_SCOPED_REPORT_TOKEN:token,CATALOG_CONTROL_SCOPED_STANDING_CONFIG:JSON.stringify(standing)};
    const url=new URL("https://fixture.invalid/api/admin/catalog-control/scoped-occurrence-status?occurrence="+report.occurrence);
    const response=await handleCatalogControlScopedOccurrenceRoute({request:new Request(url,{headers:{Authorization:"Bearer "+token}}),url,env});
    assert.equal(response.status,200);const status=await response.json();assert.equal(status.report.status,"COMPLETED");assert.equal(hash(status.report.payload_json),lineage.reportSha256);
    // Historical as-of time is the stored receipt timestamp, not a changed system clock or a new grant.
    const monitored=await monitorScopedOccurrences(env,{now:new Date(row.received_at)});
    assert.equal(monitored.ok,true);assert.equal(monitored.checked,true);assert.deepEqual(monitored.observations,[{occurrence:report.occurrence,missing:false,inserted:false}]);
    assert.deepEqual({reports:count("catalog_control_scoped_occurrence_reports"),incidents:count("catalog_control_scoped_occurrence_incidents"),outbox:count("catalog_control_scoped_occurrence_outbox")},beforeCounts);
    assert.equal(latestCalendarOccurrence(row.received_at).id,report.occurrence);
    const currentDue=latestCalendarOccurrence(new Date().toISOString());
    // Read status is safe; a settled historical report is never turned into a new execution/calendar claim.
    db.close();db=null;assert.equal(readStable(copiedDB).sha256,dbRead.sha256);
    const owner="TEST-C199-operations-audit",epoch=1,now=new Date().toISOString(),group="TEST-C199-audit-"+lineage.reportSha256;
    initializeOutbox(outboxRoot,owner);
    const task=publishTask(outboxRoot,{owner,epoch,now,group,members:[lineage.reportSha256],text:"SYNTHETIC operations audit of historical C199 COMPLETED report "+lineage.reportSha256+". No failure, new capture, calendar completion or real delivery is asserted."});
    assert.ok(copyTask(outboxRoot,task.id).includes(lineage.reportSha256));
    const sends=[],reconciliations=[];const transport={mode:"SYNTHETIC",async send(input){sends.push(structuredClone(input));return sends.length===1?{kind:"TRANSIENT"}:{kind:"ACCEPTED",providerId:"TEST-C199-ops-provider"};},async reconcile(input){reconciliations.push(structuredClone(input));return{kind:"DELIVERED",providerId:"TEST-C199-ops-provider"};}};
    assert.equal((await wakeOutbox(outboxRoot,{owner,epoch,now,online:true,transport})).status,"RETRY");
    const actionKey="TEST-C199-manual-"+lineage.reportSha256;
    assert.equal(manualResend(outboxRoot,{owner,epoch,id:task.id,actionKey,now}).deduplicated,false);
    assert.equal(manualResend(outboxRoot,{owner,epoch,id:task.id,actionKey,now}).deduplicated,true);
    const next=outboxStatus(outboxRoot).messages[0].nextAt;
    // Explicit SYNTHETIC retry timestamps exercise the existing queue; they are not observations of future time.
    assert.equal((await wakeOutbox(outboxRoot,{owner,epoch,now:next,online:true,transport})).status,"ACCEPTED");
    assert.deepEqual(sends[0],sends[1]);assert.equal(sends[0].idempotencyKey,task.id);
    assert.equal((await wakeOutbox(outboxRoot,{owner,epoch,now:next,online:true,transport,reconcileId:task.id})).status,"DELIVERED");
    const settled=outboxStatus(outboxRoot);assert.equal(settled.messages.length,1);assert.equal(settled.messages[0].attempts,2);assert.equal(settled.messages[0].provider.synthetic,true);assert.equal(reconciliations.length,1);assert.equal(networkCalls,0);
    for(const[file,before]of watched){const after=readStable(file,before.sha256);assert.deepEqual(after.identity,before.identity);}
    const receipt={type:"C199_HISTORICAL_REPORT_OPERATIONS_REHEARSAL_TEST_ONLY",recordedAt:new Date().toISOString(),producerCommit:PIN.producer,
      rehearsalSourceSha256:hash(fs.readFileSync(fileURLToPath(import.meta.url))),reportSha256:lineage.reportSha256,publicSummarySha256:PIN.summary,lineageSha256:PIN.lineage,
      originalFixtureUnchanged:true,privateRehearsalRoot:directory,worker:{denominator:341,status:"COMPLETED",reportPayloadExact:true,readonlyCopy:true,monitorFalseMissingSuppressed:true,reads,counts:beforeCounts},
      calendar:{historicalOccurrence:report.occurrence,currentDue:currentDue.id,executionOrClaimInvoked:false,provisionedWake:false},
      syntheticAuditOutbox:{messages:1,sendCalls:2,manualActionDeduplicated:true,sameRequestIdentity:true,reconciliations:1,status:"DELIVERED",realEmailCalls:0},
      captureCalls:0,compilerCalls:0,executorCalls:0,newActualStarts:0,actualStarts:884,actualCycles:0,observationDays:0,
      limits:["Historical completed scoped report, not completed canonical day","Synthetic audit task, not a failure alert for completed report","C85–C87 unchanged mechanics reused; no interruption/report-pending manufactured","Live wake/independent monitor/credential/provider/delegation/production paired predicate remain held"]};
    const output=process.env.CURRENT884_OPERATIONS_DIAGNOSTIC_OUTPUT;assert.equal(path.dirname(output),q);fs.writeFileSync(output,JSON.stringify(receipt,null,2)+"\n",{flag:"wx",mode:0o600});
    console.log("C199_OPERATIONS_REHEARSAL_PUBLIC "+JSON.stringify({output,reportSha256:receipt.reportSha256,networkCalls:0,newActualStarts:0,counted:false}));
  }finally{globalThis.fetch=priorFetch;db?.close();}
});
