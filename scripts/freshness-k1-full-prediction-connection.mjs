// Composition of accepted first-FULL TEST predictions. The private owner must authenticate original inputs before calling.
import crypto from "node:crypto";
import path from "node:path";
import {canonicalCatalogJson as canonical} from "../shared/catalogEnvelopeSignature.js";
import {copyOriginalFullSqlModelData as copy,predictOriginalFullCoverageSql,predictOriginalFullSqlTail,compareOriginalFullSqlTail} from "./freshness-k1-full-sql-tail.mjs";
import {verifyOriginalFullObservedWitnesses} from "./freshness-k1-full-witness-inputs.mjs";
import {predictOriginalFullPreRetentionSql,compareOriginalFullPreRetentionSql} from "./freshness-k1-full-pre-retention.mjs";
import {deriveOriginalFullPredictedRetentionPins,deriveOriginalFullPredictedWorkPlan,deriveOriginalFullPredictedCommitPreview} from "./freshness-k1-full-native-views.mjs";
import {predictOriginalFullFreshRetention,compareOriginalFullFreshRetention} from "./freshness-k1-full-retention-prediction.mjs";
import {predictOriginalFullArtifactBytes} from "./freshness-k1-full-artifact-bytes.mjs";
import {assertOriginalFullFiles} from "./freshness-k1-full-files.mjs";
import {readOriginalRetainedFullComparedModel} from "./freshness-k1-scoped-native-reference.mjs";
const comparedModels=new WeakMap();
const frozen=value=>{if(value&&typeof value==="object"&&!Object.isFrozen(value)){Object.values(value).forEach(frozen);Object.freeze(value);}return value;};
const fail=()=>{throw new Error("K1_FULL_PREDICTION_CONNECTION_REFUSED");};
const equal=(a,b)=>canonical(a)===canonical(b);
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
const decode=c=>c[0]==="text"?Buffer.from(c[1],"hex").toString("utf8"):c[0]==="integer"?Number(c[1]):null;
function rows(state,name){const t=state.tables.find(t=>t.name===name);return t.rows.map(([,cells])=>Object.fromEntries(t.columns.map((c,i)=>[c.name,decode(cells[i])])));}
/** Strict composition only; no target is used as the prediction oracle, and caller/owner provenance remains false. */
export async function assertOriginalFullPredictionConnection(options){
  const input=copy(options);
  if(arguments.length!==1||Object.keys(input).sort().join()!=="filesAfter,filesAtRetention,filesBefore,logicalAfter,logicalAtRetention,originalInputs,policies,proofBytes,proofPath,witnessInput")fail();
  const w=input.witnessInput,root=w.stateRoot,trace=w.trace,id=w.attemptId,o=input.originalInputs;
  if(!equal(w.watcherTransportTrustPolicy,input.policies.watcherTransportTrustPolicy)||!equal(w.officialHostTrustPolicy,input.policies.officialHostTrustPolicy)
    ||Object.keys(o).sort().join()!=="cachePersistMs,captureInput,captureResult,healthCheckedAt,journalTimes,operationalInput,operationalResult,remoteRetryMs,runStartedMs,schedulerStats,summaryMs")fail();
  const witnesses=await verifyOriginalFullObservedWitnesses(w);
  const pre=predictOriginalFullPreRetentionSql({before:w.before,trace,stateRoot:root,verified:witnesses.verified,release:witnesses.release});
  compareOriginalFullPreRetentionSql(pre,input.logicalAtRetention);
  const pinCall=trace.findIndex(r=>r.method==="retentionPins");if(pinCall<0||trace.length!==pinCall+18)fail();
  const context={runtimeRoot:w.runtimeRoot,policies:input.policies,
...(Object.hasOwn(w,"runtimeRootHash")?{runtimeRootHash:w.runtimeRootHash}:{})};
  const pinView=await deriveOriginalFullPredictedRetentionPins({preRetentionModel:pre,stateRoot:root,...context});
  if(!equal(pinView.pins,trace[pinCall].returned))fail();
  const metadata=witnesses.verified.observations.map(v=>({path:path.join(root,v.metadataRelativePath),text:canonical({schemaVersion:4,trustClass:"WATCHER_TRANSPORT_EVIDENCE",attemptId:id,sourceId:v.observation.sourceId,captures:v.observation.evidence.documents})+"\n"}));
  const retention=predictOriginalFullFreshRetention({stateRoot:root,inventory:input.filesAtRetention,metadata,expectedPins:pinView.pins,captureInput:o.captureInput,operationalInput:o.operationalInput});
  compareOriginalFullFreshRetention(retention,{capture:o.captureResult,operational:o.operationalResult});
  const tail=trace.slice(pinCall+1),coverage=predictOriginalFullCoverageSql({preRetention:pre.expected,stateRoot:root,attemptId:id,buildCall:tail[0]});
  const views=await deriveOriginalFullPredictedWorkPlan({coverageModel:coverage,...context,previewCall:tail[1]});
  if(!equal(views.scheduled,tail[0].returned)||!equal(views.preview,tail[1].returned))fail();
  const artifactModel=predictOriginalFullArtifactBytes({attempt:witnesses.verified.attempt,observations:witnesses.verified.observations,receipts:witnesses.receipts,preArtifacts:pre.artifacts,
    workPlan:views.workPlan,retention:retention.expected,clocks:{runStartedMs:o.runStartedMs,summaryMs:o.summaryMs,cachePersistMs:o.cachePersistMs,healthCheckedAt:o.healthCheckedAt,journalTimes:o.journalTimes},
    schedulerStats:o.schedulerStats,stateRoot:root,completedAt:tail[12].clocks[0],publishedAt:tail[14].clocks[0],providerProfile:witnesses.providerProfile,
    ...(w.provider.kind==="ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS"?{finiteHttps:true}:{})});
  const artifactTexts=artifactModel.artifacts.slice(3);
  const sqlModel=predictOriginalFullSqlTail({preRetention:pre.expected,stateRoot:root,attemptId:id,trace:tail,artifactTexts,startedMs:o.runStartedMs,summaryMs:o.summaryMs,retryClockMs:o.remoteRetryMs});
  const commitView=await deriveOriginalFullPredictedCommitPreview({tailModel:sqlModel,...context});
  if(!equal(commitView.preview,tail[13].returned))fail();
  const finalAttempt=rows(sqlModel.expected,"attempts")[0],delivery=rows(sqlModel.expected,"remote_deliveries")[0];
  if(!equal(tail[12].returned,{...finalAttempt,published_at:null,artifact_path:null})||!equal(tail[15].returned,finalAttempt)
    ||!equal(tail[14].returned,{attemptId:id,kind:"FULL",artifactPath:finalAttempt.artifact_path,currentUpdated:true,heartbeatUpdated:true,heartbeat:JSON.parse(artifactModel.heartbeatText)})
    ||!equal(tail[16].returned,{deliveryId:delivery.delivery_id,attemptId:id,endpointHash:delivery.endpoint_hash,status:delivery.status,attemptCount:delivery.attempt_count,httpStatus:delivery.http_status,
      errorCode:delivery.error_code,responseHash:delivery.response_hash,nextRetryAt:delivery.next_retry_at,createdAt:delivery.created_at,updatedAt:delivery.updated_at,deliveredAt:delivery.delivered_at}))fail();
  for(const [i,a]of artifactTexts.entries()){
    const write=tail[2+i*2],record=tail[3+i*2];
    if(!equal(write.returned,{name:a.name,sha256:hash(a.text),byteLength:Buffer.byteLength(a.text),path:path.join(root,"artifacts/inflight",id,a.name)})||record.returned!==null)fail();
  }
  compareOriginalFullSqlTail(sqlModel,input.logicalAfter);
  const artifactBytes={artifacts:artifactModel.artifacts,cacheText:artifactModel.cacheText,latestText:artifactModel.latestText,heartbeatText:artifactModel.heartbeatText};
  assertOriginalFullFiles({tailModel:sqlModel,actualSql:input.logicalAfter,before:input.filesBefore,after:input.filesAfter,stateRoot:root,attemptId:id,artifactBytes,
    observations:witnesses.verified.observations,objects:witnesses.objects,proofPath:input.proofPath,proofBytes:input.proofBytes});
  const result=Object.freeze({type:"ORIGINAL_FULL_CONDITIONAL_PREDICTION_CONNECTION_MATCH_TEST_ONLY",comparedTables:23,artifactCount:8,zeroDeletionPredicted:true,
    completeSqlAndFiles:false,inputOwnerProvenanceQualified:false,ownerContinuationAllowed:false,executionAuthority:false,captureAllowed:false,counted:false});
  comparedModels.set(result,frozen({sqlModel,nativeContext:{...context,
    ...(w.provider.kind==="ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS"?{finiteHttps:true}:{})},stateRoot:root,attemptId:id,completedAt:w.completedAt,appSnapshotCommit:witnesses.release.appSnapshotCommit}));
  return result;
}
/** A model association only; even a genuine conditional result supplies no owner or execution authority. */
export function readOriginalFullComparedModel(result){
  if(comparedModels.has(result))return comparedModels.get(result);
  try{return readOriginalRetainedFullComparedModel(result);}catch{fail();}
}
