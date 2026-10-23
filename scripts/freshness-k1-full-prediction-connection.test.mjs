// Declared synthetic connected inputs over retained native TEST snapshots. No new FULL or operational-cycle credit.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {beforeAll,describe,it} from "vitest";
import {canonicalCatalogJson as canonical} from "../shared/catalogEnvelopeSignature.js";
import {verifyOriginalFullObservedWitnesses} from "./freshness-k1-full-witness-inputs.mjs";
import {predictOriginalFullPreRetentionSql} from "./freshness-k1-full-pre-retention.mjs";
import {deriveOriginalFullPredictedRetentionPins,deriveOriginalFullPredictedWorkPlan,deriveOriginalFullPredictedCommitPreview} from "./freshness-k1-full-native-views.mjs";
import {predictOriginalFullFreshRetention} from "./freshness-k1-full-retention-prediction.mjs";
import {predictOriginalFullCoverageSql,predictOriginalFullSqlTail} from "./freshness-k1-full-sql-tail.mjs";
import {predictOriginalFullArtifactBytes} from "./freshness-k1-full-artifact-bytes.mjs";
import {originalFullSqlTailSyntheticFixture} from "./test-helpers/original-full-sql-tail-fixture.mjs";
import {assertOriginalFullPredictionConnection as compare} from "./freshness-k1-full-prediction-connection.mjs";
const evidenceRoot=process.env.CURRENT884_C149_EVIDENCE_ROOT,runtimeRoot=process.env.CURRENT884_C149_RUNTIME_ROOT;
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
const decode=c=>c[0]==="text"?Buffer.from(c[1],"hex").toString("utf8"):c[0]==="integer"?Number(c[1]):null;
const rows=(s,name)=>{const t=s.tables.find(t=>t.name===name);return t.rows.map(([,cells])=>Object.fromEntries(t.columns.map((c,i)=>[c.name,decode(cells[i])])));};
it("refuses caller getters/proxies without evaluating them",async()=>{let calls=0;await assert.rejects(compare({get witnessInput(){calls++;return {};}}));await assert.rejects(compare(new Proxy({},{getPrototypeOf(){calls++;return Object.prototype;}})));assert.equal(calls,0);});
describe.runIf(Boolean(evidenceRoot&&runtimeRoot))("accepted-component conditional connection",()=>{
  let input;
  beforeAll(async()=>{
    const d=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C149-original-full-public-diagnostic-v8.json"))).diagnostic;
    const provider=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C151-public-fixed-provider-proof.json")));
    const policies={watcherTransportTrustPolicy:{trustStorePath:path.join(evidenceRoot,"C149-public-witnesses-v8/public-trust/watcher-transport.json"),expectedTrustStoreHash:"eb452582092f86e5bde7ee005bcc039a437a1b61aea7a00acff65ea608319a5b"},
      officialHostTrustPolicy:{trustStorePath:path.join(evidenceRoot,"C149-public-witnesses-v8/public-trust/official-host.json"),expectedTrustStoreHash:"85532b0c2d6e32f245f9115c6d759d653849654f05201dce4ee72b06f6df14c6"}};
    const root=d.request.stateRoot,id=d.frame.attempt.attemptId,tailFixture=originalFullSqlTailSyntheticFixture(d),tail=tailFixture.trace;
    // The additional3recordArtifact clocks and all tail clocks are explicit SYNTHETIC fixture inputs.
    const prefix=d.frame.trace.slice(0,d.frame.trace.findIndex(r=>r.method==="retentionPins")),artifactClocks=["2026-10-22T16:26:23.151Z","2026-10-22T16:26:23.152Z","2026-10-22T16:26:23.153Z"];
    const trace=[];let n=0;
    for(const r of structuredClone(prefix)){trace.push(r);if(r.method==="writeArtifact"){const a=r.returned;trace.push({method:"recordArtifact",arguments:[id,{name:a.name,sha256:a.sha256,byteLength:a.byteLength,mediaType:"application/json",stagedPath:a.path}],clocks:[artifactClocks[n++]],uuids:[],returned:null,completed:true});}}
    trace.push(structuredClone(d.frame.trace.find(r=>r.method==="retentionPins")),...tail);trace.forEach((r,i)=>{r.index=i;});
    const w={attemptId:id,before:d.logicalBefore,trace,completedAt:"2026-10-22T17:00:01.000Z",stateRoot:root,witnessRoot:path.join(evidenceRoot,"C149-public-witnesses-v8/state"),gatewayWitnessRoot:path.join(evidenceRoot,"C157-recovered-public-gateway"),runtimeRoot,...policies,
      provider:{sourceFile:new URL("./test-helpers/anchor-page-network.mjs",import.meta.url).pathname,pageTablePath:provider.pageTable.source,pageTableSha256:provider.pageTable.sha256},
      governedBundleRoot:path.join(evidenceRoot,"C149-public-witnesses-v8/governed/bundle"),governedReceiptPath:path.join(evidenceRoot,"C149-public-witnesses-v8/governed/binding.json")};
    const witnesses=await verifyOriginalFullObservedWitnesses(w),pre=predictOriginalFullPreRetentionSql({before:w.before,trace,stateRoot:root,verified:witnesses.verified,release:witnesses.release});
    const context={runtimeRoot,policies},pinView=await deriveOriginalFullPredictedRetentionPins({preRetentionModel:pre,stateRoot:root,...context});
    const originalInputs={runStartedMs:Date.parse("2026-10-22T16:26:22.430Z"),summaryMs:tailFixture.summaryMs,remoteRetryMs:tailFixture.retryClockMs,cachePersistMs:Date.parse("2026-10-22T16:26:23.144Z"),healthCheckedAt:"2026-10-22T16:26:23.218Z",
      journalTimes:["2026-10-22T16:26:22.544Z","2026-10-22T16:26:22.550Z","2026-10-22T16:26:22.565Z","2026-10-22T16:26:23.069Z","2026-10-22T16:26:23.094Z"],
      schedulerStats:{requests:2,waitCount:1,totalWaitMs:499.71500000000015,cooldownDeferrals:0,cooldownWaits:0,totalCooldownWaitMs:0,maximumObservedCooldownMs:0,activeHostQueues:0,activeHostCooldowns:0},
      captureInput:{stateRoot:root,nowMs:Date.parse("2026-10-22T16:26:23.210Z"),captureRetentionDays:45,softQuotaBytes:2*1024**3,hardQuotaBytes:4*1024**3,pins:pinView.pins},
      operationalInput:{stateRoot:root,nowMs:Date.parse("2026-10-22T16:26:23.211Z"),attemptRetentionDays:400,diagnosticRetentionDays:90,inflightRetentionDays:7,gatewayRetentionDays:400,rollbackRetentionDays:90,softQuotaBytes:1024**3,hardQuotaBytes:2*1024**3,pins:pinView.pins,activeAttemptIds:[id]}};
    const metadata=witnesses.verified.observations.map(v=>({path:path.join(root,v.metadataRelativePath),text:canonical({schemaVersion:4,trustClass:"WATCHER_TRANSPORT_EVIDENCE",attemptId:id,sourceId:v.observation.sourceId,captures:v.observation.evidence.documents})+"\n"}));
    const retention=predictOriginalFullFreshRetention({stateRoot:root,inventory:d.filesAtRetention,metadata,expectedPins:pinView.pins,captureInput:originalInputs.captureInput,operationalInput:originalInputs.operationalInput});
    originalInputs.captureResult=retention.expected.capture;originalInputs.operationalResult=retention.expected.operational;
    const coverage=predictOriginalFullCoverageSql({preRetention:pre.expected,stateRoot:root,attemptId:id,buildCall:tail[0]}),views=await deriveOriginalFullPredictedWorkPlan({coverageModel:coverage,...context,previewCall:tail[1]});
    tail[0].returned=views.scheduled;tail[1].returned=views.preview;
    const artifacts=predictOriginalFullArtifactBytes({attempt:witnesses.verified.attempt,observations:witnesses.verified.observations,receipts:witnesses.receipts,preArtifacts:pre.artifacts,workPlan:views.workPlan,retention:retention.expected,
      clocks:{runStartedMs:originalInputs.runStartedMs,summaryMs:originalInputs.summaryMs,cachePersistMs:originalInputs.cachePersistMs,healthCheckedAt:originalInputs.healthCheckedAt,journalTimes:originalInputs.journalTimes},
      schedulerStats:originalInputs.schedulerStats,stateRoot:root,completedAt:tail[12].clocks[0],publishedAt:tail[14].clocks[0],providerProfile:witnesses.providerProfile});
    const texts=artifacts.artifacts.slice(3);
    for(const [i,a]of texts.entries()){const write=tail[2+i*2],record=tail[3+i*2],mediaType=i===4?"text/plain":"application/json",stagedPath=path.join(root,"artifacts/inflight",id,a.name);
      write.arguments=i===4?[id,a.name,a.text,mediaType]:[id,a.name,JSON.parse(a.text)];write.returned={name:a.name,sha256:hash(a.text),byteLength:Buffer.byteLength(a.text),path:stagedPath};
      record.arguments=[id,{name:a.name,sha256:hash(a.text),byteLength:Buffer.byteLength(a.text),mediaType,stagedPath}];}
    const artifactSummary=JSON.parse(texts.find(t=>t.name==="run-summary.json").text);
    const totals=Object.fromEntries("UNCHANGED CHANGED FLAKY BINDING_MISS BROKEN_SOURCE REQUIRES_AGENT_FETCH FETCH_ERROR RECIPE_THIN NEW_BASELINE".split(" ").map(k=>[k,artifactSummary.totals[k]]));
    tail[12].arguments=[id,{durationMs:artifactSummary.durationMs,totals,fullCurrent:artifactSummary.fullCurrent,backlogCount:artifactSummary.backlogCount}];
    const sql=predictOriginalFullSqlTail({...tailFixture,preRetention:pre.expected,trace:tail,artifactTexts:texts,startedMs:originalInputs.runStartedMs});
    const commit=await deriveOriginalFullPredictedCommitPreview({tailModel:sql,...context});tail[13].returned=commit.preview;
    const final=rows(sql.expected,"attempts")[0],remote=rows(sql.expected,"remote_deliveries")[0];tail[12].returned={...final,published_at:null,artifact_path:null};tail[15].returned=final;
    tail[14].returned={attemptId:id,kind:"FULL",artifactPath:final.artifact_path,currentUpdated:true,heartbeatUpdated:true,heartbeat:JSON.parse(artifacts.heartbeatText)};
    tail[16].returned={deliveryId:remote.delivery_id,attemptId:id,endpointHash:remote.endpoint_hash,status:remote.status,attemptCount:remote.attempt_count,httpStatus:remote.http_status,errorCode:remote.error_code,responseHash:remote.response_hash,nextRetryAt:remote.next_retry_at,createdAt:remote.created_at,updatedAt:remote.updated_at,deliveredAt:remote.delivered_at};
    const after=structuredClone(d.filesAfter);for(const a of artifacts.artifacts){const entry=after.find(([p])=>p===path.join(root,"artifacts/attempts",id,a.name))[1];entry.sha256=hash(a.text);entry.identity[5]=String(Buffer.byteLength(a.text));}
    for(const [name,text]of [["transport/conditional-cache-v19.1.json",artifacts.cacheText],["artifacts/latest-complete.json",artifacts.latestText],["artifacts/heartbeat.json",artifacts.heartbeatText]]){const entry=after.find(([p])=>p===path.join(root,name))[1];entry.sha256=hash(text);entry.identity[5]=String(Buffer.byteLength(text));}
    const atRetention=structuredClone(d.logicalAtRetention.logicalState),art=atRetention.tables.find(t=>t.name==="artifacts"),ci=art.columns.findIndex(c=>c.name==="created_at");
    art.rows.forEach((r,i)=>{r[1][ci]=["text",Buffer.from(artifactClocks[i]).toString("hex").toUpperCase()];});
    input={witnessInput:w,originalInputs,policies,logicalAtRetention:atRetention,logicalAfter:sql.expected,filesBefore:d.filesBefore,filesAtRetention:d.filesAtRetention,filesAfter:after,proofPath:d.request.proofPath,proofBytes:fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/accounting/original-proof.json"),"utf8")};
  });
  it("connects the accepted predictions without granting original-owner provenance, continuation or live authority",async()=>{
    const result=await compare(input);assert.equal(result.comparedTables,23);assert.equal(result.artifactCount,8);assert.equal(result.zeroDeletionPredicted,true);
    for(const k of ["completeSqlAndFiles","inputOwnerProvenanceQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])assert.equal(result[k],false);
  });
  it.each(["missing-original-artifact-clock","pins","retention-result","scheduled-return","preview-return","journal-clock","artifact-return","final-sql","final-file","trust-policy"])("refuses changed %s connection",async fault=>{
    const f=structuredClone(input),trace=f.witnessInput.trace,pin=trace.findIndex(r=>r.method==="retentionPins");
    if(fault==="missing-original-artifact-clock")trace.find(r=>r.method==="recordArtifact").clocks=[];
    if(fault==="pins")trace[pin].returned.attemptIds=[];if(fault==="retention-result")f.originalInputs.captureResult.removedObjects=1;
    if(fault==="scheduled-return")trace[pin+1].returned.generatedAt="2026-10-22T00:00:00.000Z";if(fault==="preview-return")trace[pin+2].returned.currentness.fullyCurrent=true;
    if(fault==="journal-clock")f.originalInputs.journalTimes[0]="2026-10-22T16:26:22.545Z";if(fault==="artifact-return")trace[pin+3].returned.sha256="0".repeat(64);
    if(fault==="final-sql")f.logicalAfter.tables[0].rows[0][0]="999999";if(fault==="final-file")f.filesAfter.find(([p])=>p.endsWith("run-summary.json"))[1].sha256="0".repeat(64);
    if(fault==="trust-policy")f.policies.watcherTransportTrustPolicy.expectedTrustStoreHash="0".repeat(64);
    await assert.rejects(compare(f));
  });
});
