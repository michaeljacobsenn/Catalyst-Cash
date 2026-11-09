// Conditional artifact mechanics: declared synthetic clocks, retained TEST receipt inputs and isolated native cache oracle.
// No original missing clock is reconstructed, no FULL runs, and no operational cycle is counted.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, it } from "vitest";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
import { verifyRetainedC149Witnesses } from "./test-helpers/current884-retained-c149-witnesses.mjs";
import { copyOriginalScopedCumulativeReceipt as cumulativeCopy, predictOriginalFullArtifactBytes as predict, compareOriginalFullArtifactBytes as compare, predictOriginalScopedArtifactBytes as scoped, compareOriginalScopedArtifactBytes as compareScoped } from "./freshness-k1-full-artifact-bytes.mjs";
import { ORIGINAL_FULL_HTTPS_PROFILE } from "./freshness-k1-original-full-input-contract.mjs";
const evidenceRoot=process.env.CURRENT884_C149_EVIDENCE_ROOT, runtimeRoot=process.env.CURRENT884_C149_RUNTIME_ROOT;
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
it("refuses cloned and caller-created artifact models",()=>assert.throws(()=>compare({artifacts:[]},{}),/REFUSED/));
// Pure synthetic accounting data. No retained runtime, signed witness or ledger provenance is asserted.
const cumulativeFixture=()=>({attempt:{attemptId:"scoped-00000000-0000-4000-8000-000000000000"},receipts:[
  {sourceId:"synthetic-source-a",requestedUrl:"https://example.com/a"},{sourceId:"synthetic-source-b",requestedUrl:"https://example.com/b"}]});
  it("C217 cumulative data preserves the native wire order independently of receipt property order",()=>{
    const f=cumulativeFixture();
    f.cumulativeReceipts=f.receipts.map((r,i)=>({request:{appSnapshotCommit:"1".repeat(40),manifestDigest:"2".repeat(64),
      attemptId:f.attempt.attemptId,url:r.requestedUrl,sourceId:r.sourceId,requestId:`00000000-0000-4000-8000-00000000000${i}`},
      recordHash:"3".repeat(64),offset:141259+i*200,ledgerPath:"/private/test-ledger.jsonl"}));
    for(let i=0;i<2;i++){
      const c=cumulativeCopy(f.cumulativeReceipts[i],{attemptId:f.attempt.attemptId,sourceId:f.receipts[i].sourceId,url:f.receipts[i].requestedUrl});
      assert.equal(c.request.sourceId,f.receipts[i].sourceId);assert.equal(c.offset,141259+i*200);
      assert.deepEqual(Object.keys(c),["ledgerPath","offset","recordHash","request"]);
      assert.deepEqual(Object.keys(c.request),["requestId","sourceId","url","attemptId","manifestDigest","appSnapshotCommit"]);
    }
  });
  it.each(["extra","offset","hash-array","request-extra","request-id","attempt","source","url","manifest","snapshot","path"])(
    "C217 cumulative receipt refuses %s without implying accounting provenance",fault=>{
      const f=cumulativeFixture(),r=f.receipts[0],c={ledgerPath:"/private/test-ledger.jsonl",offset:141259,recordHash:"3".repeat(64),
        request:{requestId:"00000000-0000-4000-8000-000000000000",sourceId:r.sourceId,url:r.requestedUrl,attemptId:f.attempt.attemptId,
          manifestDigest:"2".repeat(64),appSnapshotCommit:"1".repeat(40)}};
      if(fault==="extra")c.extra=true;if(fault==="offset")c.offset=-1;if(fault==="hash-array")c.recordHash=[c.recordHash];
      if(fault==="request-extra")c.request.extra=true;if(fault==="request-id")c.request.requestId="bad";if(fault==="attempt")c.request.attemptId=c.request.attemptId.replace("scoped-","full-");
      if(fault==="source")c.request.sourceId+="x";if(fault==="url")c.request.url+="?changed";if(fault==="manifest")c.request.manifestDigest=[c.request.manifestDigest];
      if(fault==="snapshot")c.request.appSnapshotCommit="bad";if(fault==="path")c.ledgerPath="/private/../ledger.jsonl";
      assert.throws(()=>cumulativeCopy(c,{attemptId:f.attempt.attemptId,sourceId:r.sourceId,url:r.requestedUrl}),/REFUSED/);
    });
  it("C217 cumulative receipt rejects behavioral inputs without invoking them",()=>{
    let hooks=0;const value={get ledgerPath(){hooks++;return "/private/ledger";}};
    assert.throws(()=>cumulativeCopy(value,{}));assert.throws(()=>cumulativeCopy(new Proxy({},{ownKeys(){hooks++;return[];}}),{}));assert.equal(hooks,0);
  });
describe.runIf(Boolean(evidenceRoot&&runtimeRoot))("bounded first-FULL conditional artifacts",()=>{
  let input,model,actual;
  beforeAll(async()=>{
    const verified=await verifyRetainedC149Witnesses({evidenceRoot,runtimeRoot});
    const diagnostic=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C149-original-full-public-diagnostic-v8.json"))).diagnostic;
    const artifactRoot=path.join(evidenceRoot,"C149-public-witnesses-v8/state/artifacts/attempts",verified.attempt.attemptId);
    const load=name=>JSON.parse(fs.readFileSync(path.join(artifactRoot,name)));
    const retention=load("retention-health.json"),plan=load("work-plan.json"),names=fs.readdirSync(artifactRoot).filter(n=>n.startsWith("governed-"));
    const receipts=verified.observations.map(v=>JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/state/untrusted/objects",v.receipt.objectHash+".gz")))));
    // These literals are chosen unit fixtures, not recovered original lexical inputs.
    const clocks={runStartedMs:Date.parse("2026-10-22T16:26:22.430Z"),summaryMs:Date.parse("2026-10-22T16:26:23.325Z"),cachePersistMs:Date.parse("2026-10-22T16:26:23.144Z"),
      healthCheckedAt:"2026-10-22T16:26:23.218Z",journalTimes:["2026-10-22T16:26:22.544Z","2026-10-22T16:26:22.550Z","2026-10-22T16:26:22.565Z","2026-10-22T16:26:23.069Z","2026-10-22T16:26:23.094Z"]};
    input={attempt:verified.attempt,observations:verified.observations,receipts,preArtifacts:names.map(name=>({name,text:fs.readFileSync(path.join(artifactRoot,name),"utf8")})),
      workPlan:plan,retention:{capture:retention.capture,operational:retention.operational},clocks,schedulerStats:load("source-observations.json").transport.hostScheduler,
      providerProfile:{sourceSha256:"c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0",headers:{"content-type":"text/html; charset=utf-8"},fileOnlyUrls:receipts.map(r=>r.requestedUrl)},
      stateRoot:diagnostic.request.stateRoot,completedAt:"2026-10-22T16:26:23.343Z",publishedAt:"2026-10-22T16:26:23.348Z"};
    model=predict(input);
    // Native functions are pure except an isolated new cache, removed after its bytes and metrics are read.
    const verifierFile=path.join(runtimeRoot,"lib/runtime-package-integrity.mjs");
    assert.equal(hash(fs.readFileSync(verifierFile)),"7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd");
    const integrity=await import(pathToFileURL(verifierFile).href);
    assert.equal(integrity.verifyRuntimePackageIntegrity({root:runtimeRoot}).rootHash,"0064defb59ff94a3c1768bac59cde1f53f08114e1a4660f8c77093b718075d86");
    const nativeRun=await import(pathToFileURL(path.join(runtimeRoot,"run.mjs")).href),nativeRetention=await import(pathToFileURL(path.join(runtimeRoot,"lib/retention-health.mjs")).href);
    const nativeCache=await import(pathToFileURL(path.join(runtimeRoot,"lib/transport-cache.mjs")).href);
    const scratch=fs.mkdtempSync(path.join(os.tmpdir(),"C162-native-cache-"));let cacheText,transport;
    try{
      const cache=nativeCache.createPersistentConditionalRequestCache({stateRoot:scratch,clock:()=>clocks.cachePersistMs});
      receipts.forEach(r=>{assert.equal(cache.get(r.requestedUrl),null);assert.equal(cache.set(r.requestedUrl,{status:200,contentType:"text/html",responseContentType:r.mediaType,bytes:Buffer.from("SYNTHETIC_BODY_NO_VALIDATORS")}),false);});
      cache.persist();cacheText=fs.readFileSync(path.join(scratch,"transport/conditional-cache-v19.1.json"),"utf8");
      transport=nativeRun.buildRunTransportMetadata(cache,{stats:()=>input.schedulerStats});
    }finally{fs.rmSync(scratch,{recursive:true,force:true});}
    const results=verified.observations.map((v,i)=>({sourceId:v.observation.sourceId,status:v.observation.status,observedHash:v.observation.observedHash,bindingMisses:1,
      evidenceHash:hash(canonical(v.observation.evidence)),captureMetadataHash:v.metadataHash,captureMetadataPath:path.join(input.stateRoot,v.metadataRelativePath),provenanceDocuments:v.observation.evidence.documents,
      transport:nativeRun.summarizeDocumentTransport([{transport:receipts[i].transportMetadata}])}));
    const summary={...load("run-summary.json"),durationMs:clocks.summaryMs-clocks.runStartedMs,transport};
    const expectedBodies={"retention-health.json":nativeRetention.buildRetentionHealthReport({attemptId:verified.attempt.attemptId,checkedAt:clocks.healthCheckedAt,...input.retention}),
      "source-observations.json":{schemaVersion:3,runtimeVersion:"19.1.0",transport,results},"work-plan.json":plan,"run-summary.json":summary};
    const artifacts=[...input.preArtifacts,...Object.entries(expectedBodies).map(([name,body])=>({name,text:canonical(body)+"\n"}))];
    const journal=fs.readFileSync(path.join(artifactRoot,"request-admission.txt"),"utf8").trim().split("\n").map((s,i)=>({...JSON.parse(s),at:clocks.journalTimes[i]}));
    artifacts.push({name:"request-admission.txt",text:journal.map(r=>JSON.stringify(r)+"\n").join("")});
    const manifestHash=hash(canonical(artifacts.map(a=>({name:a.name,sha256:hash(a.text)})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)));
    const latest=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/state/artifacts/latest-complete.json"))),heartbeat=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/state/artifacts/heartbeat.json")));
    latest.completedAt=input.completedAt;latest.artifactManifestHash=manifestHash;heartbeat.completedAt=input.completedAt;heartbeat.publishedAt=input.publishedAt;heartbeat.artifactManifestHash=manifestHash;
    actual={artifacts,cacheText,latestText:canonical(latest)+"\n",heartbeatText:canonical(heartbeat)+"\n"};
  });
  it("matches8artifactbytes/cache/nativeformats and distinct commit/publish pointers",()=>{
    const result=compare(model,actual);assert.equal(result.artifactCount,8);assert.equal(Object.isFrozen(model.artifacts),true);
    for(const k of ["completeSqlAndFiles","inputProvenanceQualified","zeroPruningQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])assert.equal(result[k],false);
    const heartbeat=JSON.parse(model.heartbeatText);assert.equal(Object.hasOwn(heartbeat,"artifactPath"),false);assert.notEqual(heartbeat.completedAt,heartbeat.publishedAt);
  });
  it.each(["artifact-byte","cache-byte","latest-byte","heartbeat-byte","extra-artifact","missing-artifact"])("refuses %s target",fault=>{
    const changed=structuredClone(actual);
    if(fault==="artifact-byte")changed.artifacts[0].text+=" ";if(fault==="cache-byte")changed.cacheText+=" ";if(fault==="latest-byte")changed.latestText+=" ";if(fault==="heartbeat-byte")changed.heartbeatText+=" ";
    if(fault==="extra-artifact")changed.artifacts.push({name:"other.json",text:"{}\n"});if(fault==="missing-artifact")changed.artifacts.pop();assert.throws(()=>compare(model,changed),/REFUSED/);
  });
  it.each(["missing-clock","clock-backwards","fractional-clock","extra-clock","extra-observation","wrong-receipt","receipt-cache","receipt-retry","receipt-media","metadata-path","extra-pre-artifact","missing-pre-artifact","uncanonical-artifact","green-workplan","registry-drift","nonzero-prune","bad-retention-shape","quota-mismatch","wrong-stats","wrong-root","early-publish"])("refuses %s input",fault=>{
    const changed=structuredClone(input);
    if(fault==="missing-clock")changed.clocks.journalTimes.pop();if(fault==="clock-backwards")changed.clocks.journalTimes[1]="2026-10-22T16:26:21.000Z";
    if(fault==="fractional-clock")changed.clocks.cachePersistMs+=0.25;if(fault==="extra-clock")changed.clocks.extra=1;
    if(fault==="extra-observation")changed.observations.push(structuredClone(changed.observations[0]));if(fault==="wrong-receipt")changed.receipts[0].sourceId="other";
    if(fault==="receipt-cache")changed.receipts[0].transportMetadata.cacheOutcome="HIT";if(fault==="receipt-retry")changed.receipts[0].transportMetadata.attempts=2;
    if(fault==="receipt-media")changed.receipts[0].mediaType="application/json";if(fault==="metadata-path")changed.observations[0].metadataRelativePath="../../escape";
    if(fault==="extra-pre-artifact")changed.preArtifacts.push(structuredClone(changed.preArtifacts[0]));if(fault==="missing-pre-artifact")changed.preArtifacts.pop();
    if(fault==="uncanonical-artifact")changed.preArtifacts[0].text+=" ";if(fault==="green-workplan")changed.workPlan.currentness.fullyCurrent=true;if(fault==="registry-drift")changed.workPlan.registryHash="0".repeat(64);
    if(fault==="nonzero-prune")changed.retention.capture.removedObjects=1;if(fault==="bad-retention-shape")delete changed.retention.operational.quota;
    if(fault==="quota-mismatch")changed.retention.capture.quota.overageBytes=1;if(fault==="wrong-stats")changed.schedulerStats.requests=3;
    if(fault==="wrong-root")changed.stateRoot="relative";if(fault==="early-publish")changed.publishedAt="2026-10-22T16:26:21.000Z";
    assert.throws(()=>predict(changed),/REFUSED/);
  });
  it.each(["etag", "last-modified", "retry-after", "location", "provider-pin", "file-only-url", "missing-profile"])("refuses changed original header/provider fact %s with unchanged receipt metadata",fault=>{
    const changed=structuredClone(input);
    if(["etag","last-modified","retry-after","location"].includes(fault))changed.providerProfile.headers[fault]="non-null-original-header";
    if(fault==="provider-pin")changed.providerProfile.sourceSha256="0".repeat(64);
    if(fault==="file-only-url")changed.providerProfile.fileOnlyUrls[0]+="?other";
    if(fault==="missing-profile")delete changed.providerProfile;
    assert.deepEqual(changed.receipts[0].transportMetadata,input.receipts[0].transportMetadata);
    assert.throws(()=>predict(changed),/REFUSED/);
  });
  // Deliberate lexical fixtures plus retained signed TEST receipts; no original HTTPS producer is asserted.
  function httpsInput() {
    const value=structuredClone(input);
    value.providerProfile={profile:"ORIGINAL_HTTPS_TWO_200_HTML_NO_VALIDATORS_V1",attemptId:input.attempt.attemptId,
      records:input.receipts.map((receipt,index)=>({attemptId:receipt.attemptId,sourceId:receipt.sourceId,phase:"FIRST_PASS",
        admissionId:index+1,attempt:1,hop:0,requestedUrl:receipt.requestedUrl,hopUrl:receipt.requestedUrl,status:200,
        headers:{"content-type":receipt.mediaType,"content-length":String(receipt.capture.byteLength),location:null,etag:null,"last-modified":null,"retry-after":null},
        rawBodyHash:receipt.capture.contentHash,rawBodyByteLength:receipt.capture.byteLength,rawFinalUrl:receipt.finalUrl,
        rawRedirectHosts:[new URL(receipt.finalUrl).hostname]}))};
    return value;
  }
  it("C213 conditional HTTPS profile matches the same native8artifact/cache oracle and grants no provenance",()=>{
    const result=compare(predict(httpsInput()),actual);assert.equal(result.artifactCount,8);
    for(const key of ["completeSqlAndFiles","inputProvenanceQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])assert.equal(result[key],false);
    const absent=httpsInput();absent.providerProfile.records.forEach(row=>{row.headers["content-length"]=null;});
    assert.deepEqual(predict(absent).artifacts,model.artifacts);
  });
  it.each(["unknown-profile","hybrid-provider","attempt","source","admission-order","body-hash","body-length","raw-www","raw-url","validator","receipt-retry","receipt-cache","receipt-conditional"])("C213 refuses HTTPS %s with fixed historical inputs",fault=>{
    const changed=httpsInput(),record=changed.providerProfile.records[0];
    if(fault==="unknown-profile")changed.providerProfile.profile+="_UNKNOWN";
    if(fault==="hybrid-provider")changed.providerProfile.sourceSha256=input.providerProfile.sourceSha256;
    if(fault==="attempt")record.attemptId="full-00000000-0000-4000-8000-000000000001";
    if(fault==="source")record.sourceId="foreign-source";
    if(fault==="admission-order")changed.providerProfile.records.reverse();
    if(fault==="body-hash")record.rawBodyHash="0".repeat(64);
    if(fault==="body-length"){record.rawBodyByteLength++;record.headers["content-length"]=String(record.rawBodyByteLength);}
    if(fault==="raw-www")record.rawRedirectHosts=[new URL(record.rawFinalUrl).hostname.replace(/^www\./,"")];
    if(fault==="raw-url")record.rawFinalUrl+="?different";
    if(fault==="validator")record.headers.etag="unsupported";
    if(fault==="receipt-retry")changed.receipts[0].transportMetadata.retryCount=1;
    if(fault==="receipt-cache")changed.receipts[0].transportMetadata.cacheOutcome="HIT";
    if(fault==="receipt-conditional")changed.receipts[0].transportMetadata.conditionalRequest=true;
    assert.throws(()=>predict(changed),/REFUSED/);
  });
  it("refuses getters/proxies without invoking traps and cloned full models",()=>{
    let calls=0;assert.throws(()=>predict({get attempt(){calls++;return input.attempt;}}),/REFUSED/);
    assert.throws(()=>predict(new Proxy(input,{getPrototypeOf(){calls++;return Object.prototype;}})),/REFUSED/);assert.equal(calls,0);
    assert.throws(()=>compare(structuredClone(model),actual),/REFUSED/);
  });
  // Explicit synthetic renaming of retained receipt shapes, not authentic SCOPED provenance.
  // Native crypto/parent provenance are deliberately outside this conditional bytes unit.
  function scopedFixture(){
    const f=structuredClone(input),previous=f.attempt.attemptId,id=previous.replace(/^full-/,"scoped-");
    f.attempt={...f.attempt,attemptId:id,runKind:"SCOPED"};
    f.receipts.forEach(receipt=>{receipt.attemptId=id;});
    f.observations.forEach((observation,index)=>{
      observation.metadataRelativePath=observation.metadataRelativePath.replace(previous,id);
      observation.observation.evidence.redirectHosts=[new URL(f.receipts[index].requestedUrl).hostname];
    });
    f.preArtifacts=["bounded-scoped-attempt-binding.json","bounded-dispatch-bindings.json","bounded-scoped-provenance-references.json"]
      .map(name=>({name,text:canonical({fixture:"SYNTHETIC_UNVERIFIED_SCOPED_PROVENANCE",name})+"\n"}));
    f.providerProfile={profile:ORIGINAL_FULL_HTTPS_PROFILE,attemptId:id,records:f.receipts.map((receipt,index)=>({
      attemptId:id,sourceId:receipt.sourceId,phase:"FIRST_PASS",admissionId:index+1,attempt:1,hop:0,
      requestedUrl:receipt.requestedUrl,hopUrl:receipt.requestedUrl,status:200,
      headers:{"content-type":receipt.mediaType,"content-length":null,location:null,etag:null,"last-modified":null,"retry-after":null},
      rawBodyHash:receipt.capture.contentHash,rawBodyByteLength:receipt.capture.byteLength,
      rawFinalUrl:receipt.finalUrl,rawRedirectHosts:[new URL(receipt.finalUrl).hostname],
    }))};
    const prior={schemaVersion:2,runtimeVersion:"19.1.0",cacheFormat:"sha256-url-keyed-body-v2",
      storedAt:new Date(Date.parse(f.attempt.startedAt)-1000).toISOString(),entries:[]};
    f.priorCacheText=JSON.stringify({...prior,payloadHash:hash(JSON.stringify(prior))})+"\n";
    return f;
  }
  it("C217 SCOPED synthetic bytes use native loaded-cache metrics,40 journal slots,diagnostics and no FULL pointers",async()=>{
    const f=scopedFixture(),result=scoped(f),nativeCache=await import(pathToFileURL(path.join(runtimeRoot,"lib/transport-cache.mjs")).href);
    const nativeRun=await import(pathToFileURL(path.join(runtimeRoot,"run.mjs")).href);
    const admission=await import(pathToFileURL(path.join(runtimeRoot,"lib/request-admission.mjs")).href);
    const scratch=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"C217-scoped-native-cache-")));
    try{
      fs.mkdirSync(path.join(scratch,"transport"),{mode:0o700});
      fs.writeFileSync(path.join(scratch,"transport/conditional-cache-v19.1.json"),f.priorCacheText,{mode:0o600,flag:"wx"});
      const cache=nativeCache.createPersistentConditionalRequestCache({stateRoot:scratch,clock:()=>f.clocks.cachePersistMs});
      f.receipts.forEach(receipt=>{
        assert.equal(cache.get(receipt.requestedUrl),null);
        assert.equal(cache.set(receipt.requestedUrl,{status:200,contentType:"text/html",responseContentType:receipt.mediaType,bytes:Buffer.from("SYNTHETIC_BODY_NO_VALIDATORS")}),false);
      });
      cache.persist();
      assert.equal(result.cacheText,fs.readFileSync(path.join(scratch,"transport/conditional-cache-v19.1.json"),"utf8"));
      const transport=nativeRun.buildRunTransportMetadata(cache,{stats:()=>f.schedulerStats});
      assert.deepEqual(JSON.parse(result.artifacts.find(row=>row.name==="source-observations.json").text).transport,JSON.parse(JSON.stringify(transport)));
      const limits=JSON.parse(result.artifacts.find(row=>row.name==="request-admission.txt").text.split("\n")[0]);
      assert.deepEqual(limits,{type:"LIMITS",kind:"SCOPED",...admission.ADMISSION_LIMITS,at:f.clocks.journalTimes[0]});
    }finally{fs.rmSync(scratch,{recursive:true,force:true});}
    assert.equal(result.artifacts.length,8);assert.equal(result.latestText,null);assert.equal(result.heartbeatText,null);
    assert.equal(result.artifactPath,path.join(f.stateRoot,"artifacts/diagnostics",f.attempt.attemptId));
    for(const key of ["currentUpdated","heartbeatUpdated","completeSqlAndFiles","inputProvenanceQualified","zeroPruningQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])
      assert.equal(result[key],false);
    assert.throws(()=>compare(result,actual),/REFUSED/);
    assert.throws(()=>compareScoped(model,actual),/REFUSED/);
    assert.throws(()=>predict(f),/REFUSED/);
  });
  it.each(["cache-hash","nonempty-cache","expired-cache","future-cache","cache-created-after-run-start","FULL-identity","FULL-pre-artifacts","fake-pointer"])(
    "C217 SCOPED %s cannot become a qualified original transition",fault=>{
      const f=scopedFixture();
      if(fault==="cache-hash"){const value=JSON.parse(f.priorCacheText);value.payloadHash="0".repeat(64);f.priorCacheText=JSON.stringify(value)+"\n";}
      if(["nonempty-cache","expired-cache","future-cache","cache-created-after-run-start"].includes(fault)){
        const{payloadHash:_hash,...value}=JSON.parse(f.priorCacheText);
        if(fault==="nonempty-cache")value.entries=[{}];
        if(fault==="expired-cache")value.storedAt=new Date(f.clocks.cachePersistMs-604800000).toISOString();
        if(fault==="future-cache")value.storedAt=new Date(Date.parse(f.attempt.startedAt)+1).toISOString();
        if(fault==="cache-created-after-run-start")value.storedAt=new Date(f.clocks.runStartedMs+1).toISOString();
        f.priorCacheText=JSON.stringify({...value,payloadHash:hash(JSON.stringify(value))})+"\n";
      }
      if(fault==="FULL-identity")f.attempt.runKind="FULL";
      if(fault==="FULL-pre-artifacts")f.preArtifacts=structuredClone(input.preArtifacts);
      if(fault==="fake-pointer")f.latestText="forged";
      assert.throws(()=>scoped(f));
    });

});
