// Read-only verification of preserved public TEST witnesses. No capture, source acquisition, signing or owner continuation.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {beforeAll,describe,it} from "vitest";
import {verifyOriginalFullObservedWitnesses as verify} from "./freshness-k1-full-witness-inputs.mjs";
import {originalFullInputPrefix} from "./freshness-k1-original-full-input-contract.mjs";
const evidenceRoot=process.env.CURRENT884_C149_EVIDENCE_ROOT,runtimeRoot=process.env.CURRENT884_C149_RUNTIME_ROOT;
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
it("rejects getters/proxies before caller code",async()=>{
  let calls=0;await assert.rejects(verify({get before(){calls++;return {};}}));
  await assert.rejects(verify(new Proxy({},{getPrototypeOf(){calls++;return Object.prototype;}})));assert.equal(calls,0);
});
describe.runIf(Boolean(evidenceRoot&&runtimeRoot))("native receipt/provider/host/governed witness connection",()=>{
  let input,result,diagnostic,provider;
  beforeAll(async()=>{
    diagnostic=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C149-original-full-public-diagnostic-v8.json"))).diagnostic;
    provider=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C151-public-fixed-provider-proof.json")));
    input={attemptId:diagnostic.frame.attempt.attemptId,before:diagnostic.logicalBefore,trace:diagnostic.frame.trace,completedAt:diagnostic.frame.completedAt,stateRoot:diagnostic.request.stateRoot,
      witnessRoot:path.join(evidenceRoot,"C149-public-witnesses-v8/state"),gatewayWitnessRoot:path.join(evidenceRoot,"C157-recovered-public-gateway"),runtimeRoot,
      watcherTransportTrustPolicy:{trustStorePath:path.join(evidenceRoot,"C149-public-witnesses-v8/public-trust/watcher-transport.json"),expectedTrustStoreHash:"eb452582092f86e5bde7ee005bcc039a437a1b61aea7a00acff65ea608319a5b"},
      officialHostTrustPolicy:{trustStorePath:path.join(evidenceRoot,"C149-public-witnesses-v8/public-trust/official-host.json"),expectedTrustStoreHash:"85532b0c2d6e32f245f9115c6d759d653849654f05201dce4ee72b06f6df14c6"},
      provider:{sourceFile:new URL("./test-helpers/anchor-page-network.mjs",import.meta.url).pathname,pageTablePath:provider.pageTable.source,pageTableSha256:provider.pageTable.sha256},
      governedBundleRoot:path.join(evidenceRoot,"C149-public-witnesses-v8/governed/bundle"),governedReceiptPath:path.join(evidenceRoot,"C149-public-witnesses-v8/governed/binding.json")};
    result=await verify(input);
  });
  it("derives2observations/6objects/2signedhostpairs/release without a diagnostic or target-state oracle",()=>{
    assert.equal(result.verified.observations.length,2);assert.equal(result.receipts.length,2);assert.equal(result.objects.length,6);
    assert.equal(result.hostPackets.packetsVerified,4);assert.equal(result.hostPackets.uniqueCaptureObjectsVerified,6);assert.equal(result.release.surfaceCount,2);
    assert.equal(result.providerProfile.sourceSha256,"c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0");assert.equal(Object.isFrozen(result.verified.observations[0]),true);
    for(const k of ["completeSqlAndFiles","inputOwnerProvenanceQualified","currentSourceEligibilityQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])assert.equal(result[k],false);
    const events=input.trace.filter(r=>r.method==="recordObservation");assert.deepEqual(JSON.parse(JSON.stringify(result.verified.observations.map(v=>v.observation))),events.map(e=>e.arguments[1]));
    for(const o of result.objects)assert.equal(hash(Buffer.from(o.bytesBase64,"base64")),o.contentHash);
  });
  it("accepts an explicitly supplied expected historical identity without granting provenance",async()=>{
    const actual=await verify({...input,runtimeRootHash:"0064defb59ff94a3c1768bac59cde1f53f08114e1a4660f8c77093b718075d86"});
    assert.equal(actual.verified.runtimeRootHash,result.verified.runtimeRootHash);assert.equal(actual.inputOwnerProvenanceQualified,false);
    const explicit = await verify({ ...input, expectedAppCommit: "9c344bf93cc6e9bd0c1e6bf2f7045dce48d576c8" });
    assert.equal(explicit.release.appSnapshotCommit, result.release.appSnapshotCommit);
    assert.equal(explicit.inputOwnerProvenanceQualified, false);
    await assert.rejects(verify({ ...input, expectedAppCommit: "0".repeat(40) }), { code: "APP_SNAPSHOT_COMMIT_MISMATCH" });
    await assert.rejects(verify({ ...input, expectedAppCommit: null }), /K1_FULL_OBSERVED_WITNESS_REFUSED/);
  });
  it.each(["attempt","runtime-root-mismatch","runtime-root-malformed","runtime-root-null","source-order","observation-bytes","metadata-hash","clock-before-attempt","source-registry","provider-table-hash","provider-code","watcher-trust","host-trust","packet-hash","packet-reference","release-metadata","state-namespace","extra-field"])("refuses changed %s binding",async fault=>{
    const f=structuredClone(input);
    if(fault==="runtime-root-mismatch")f.runtimeRootHash="0".repeat(64);
    if(fault==="runtime-root-malformed")f.runtimeRootHash="invalid";if(fault==="runtime-root-null")f.runtimeRootHash=null;
    if(fault==="attempt")f.attemptId="full-00000000-0000-4000-8000-000000000001";
    if(fault==="source-order")f.trace.find(r=>r.method==="beginAttempt").arguments[0].sourceIds.reverse();
    if(fault==="observation-bytes")f.trace.find(r=>r.method==="recordObservation").arguments[1].evidence.redirectHosts=["attacker.example"];
    if(fault==="metadata-hash")f.trace.find(r=>r.method==="recordObservation").returned.captureMetadataHash="0".repeat(64);
    if(fault==="clock-before-attempt")f.trace.find(r=>r.method==="recordObservation").clocks=["2026-10-22T00:00:00.000Z"];
    const mutate=(table,column)=>{const t=f.before.tables.find(t=>t.name===table),i=t.columns.findIndex(c=>c.name===column);t.rows[0][1][i]=["text",Buffer.from("0".repeat(64)).toString("hex").toUpperCase()];};
    if(fault==="source-registry")mutate("sources","registry_hash");if(fault==="provider-table-hash")f.provider.pageTableSha256="0".repeat(64);
    if(fault==="provider-code")f.provider.sourceFile=new URL("./freshness-k1-full-witness-inputs.mjs",import.meta.url).pathname;
    if(fault==="watcher-trust")f.watcherTransportTrustPolicy.expectedTrustStoreHash="0".repeat(64);if(fault==="host-trust")f.officialHostTrustPolicy.expectedTrustStoreHash="0".repeat(64);
    if(fault==="packet-hash"){const t=f.before.tables.find(t=>t.name==="verified_packets"),type=t.columns.findIndex(c=>c.name==="packet_type"),i=t.columns.findIndex(c=>c.name==="packet_hash");
      t.rows.find(([,c])=>Buffer.from(c[type][1],"hex").toString()==="HOST_ATTESTATION")[1][i]=["text",Buffer.from("0".repeat(64)).toString("hex").toUpperCase()];}
    if(fault==="packet-reference"){
      const packets=f.before.tables.find(t=>t.name==="verified_packets"),type=packets.columns.findIndex(c=>c.name==="packet_type"),hi=packets.columns.findIndex(c=>c.name==="packet_hash");
      const packetHash=packets.rows.find(([,c])=>Buffer.from(c[type][1],"hex").toString()==="HOST_ATTESTATION")[1][hi];
      const refs=f.before.tables.find(t=>t.name==="verified_packet_evidence"),pi=refs.columns.findIndex(c=>c.name==="packet_hash"),ei=refs.columns.findIndex(c=>c.name==="evidence_hash");
      refs.rows.find(([,c])=>JSON.stringify(c[pi])===JSON.stringify(packetHash))[1][ei]=["text",Buffer.from("0".repeat(64)).toString("hex").toUpperCase()];
    }
    if(fault==="release-metadata"){const t=f.before.tables.find(t=>t.name==="schema_meta"),ki=t.columns.findIndex(c=>c.name==="key"),vi=t.columns.findIndex(c=>c.name==="value");
      t.rows.find(([,c])=>Buffer.from(c[ki][1],"hex").toString()==="governed_release_contract_canonical_hash")[1][vi]=["text",Buffer.from("0".repeat(64)).toString("hex").toUpperCase()];}
    if(fault==="state-namespace")f.stateRoot+="-different";if(fault==="extra-field")f.targetSql=diagnostic.logicalAfter;
    await assert.rejects(verify(f));
  });
  // Explicit synthetic lexical clocks/headers around retained native signed bytes. No original producer or acquisition is claimed.
  function syntheticHttpsInput() {
    const value=structuredClone(input),trace=value.trace,id=value.attemptId,stateRoot=value.stateRoot;
    const begin=trace.findIndex(row=>row.method==="begin"),pins=trace.findIndex(row=>row.method==="retentionPins");
    const t=Date.parse(trace.find(row=>row.method==="beginAttempt").clocks[0]),rows=[];
    const add=(kind,fact,methodCount=begin+1,afterAck=false)=>rows.push({index:rows.length,methodCount,attemptId:rows.length?id:null,afterAck,kind,value:fact});
    add("run-start-clock",t-100,0);
    const journal=(eventType,n,clock)=>({namespace:stateRoot+"/artifacts/inflight/"+id,kind:"FULL",attemptId:id,eventType,
      id:n,sourceId:n?result.receipts[n-1].sourceId:null,url:n?result.receipts[n-1].requestedUrl:null,at:new Date(t+clock).toISOString()});
    add("admission-journal-prewrite",journal("LIMITS",null,-90));
    add("scheduler-created",{minimumDelayMs:2000,maximumDelayMs:2000,maximumCooldownMs:60000});
    for(const [index,receipt] of result.receipts.entries()){
      const requestId=index+1,key=new URL(receipt.requestedUrl).hostname;
      add("scheduler-request",{requestId,hostname:key,key,deadlineAt:t+50000});add("scheduler-queue-installed",{requestId,key});
    }
    for(const [index,receipt] of result.receipts.entries()){
      const requestId=index+1,key=new URL(receipt.requestedUrl).hostname;
      const event=(kind,fact={})=>add("scheduler-"+kind,{requestId,...fact});
      event("admitted",{key});event("random",{value:0});
      event("times",{phase:"LOOP",loop:1,wall:t+(index?11:0),elapsed:index?20.285:10});
      if(index){event("wait-enter",{remaining:500-(20.285-20)});event("wait-settled",{status:"FULFILLED"});
        event("times",{phase:"LOOP",loop:2,wall:t+511,elapsed:520.4});}
      event("times",{phase:"BEFORE_OPERATION",loop:index?2:1,wall:t+(index?512:1),elapsed:index?521:11});
      event("operation-enter",{key});
      add("admission-journal-prewrite",journal("STARTED",requestId,index?513:2));
      const common={attemptId:id,sourceId:receipt.sourceId,phase:"FIRST_PASS",admissionId:requestId,attempt:1,hop:0,
        requestedUrl:receipt.requestedUrl,rawBodyHash:receipt.capture.contentHash,rawBodyByteLength:receipt.capture.byteLength};
      add("https-hop-input",{...common,hopUrl:receipt.requestedUrl,status:200,headers:{"content-type":receipt.mediaType,
        "content-length":String(receipt.capture.byteLength),location:null,etag:null,"last-modified":null,"retry-after":null}});
      add("admission-journal-prewrite",journal("SETTLED",requestId,index?515:5));
      event("operation-settled",{status:"FULFILLED"});
      event("times",{phase:"COMPLETION",loop:index?2:1,wall:t+(index?520:10),elapsed:index?530:20});
      event("completion-updated",{key});event("released",{key});event("cleanup",{key,activeHostQueues:index?0:1});
      add("https-final-input",{...common,rawFinalUrl:receipt.finalUrl,rawRedirectHosts:[new URL(receipt.finalUrl).hostname]});
    }
    add("cache-persist-clock",t+600,pins);add("scheduler-stats-begin",null,pins);
    add("scheduler-stats-result",{requests:2,waitCount:1,totalWaitMs:500-(20.285-20),cooldownDeferrals:0,cooldownWaits:0,
      totalCooldownWaitMs:0,maximumObservedCooldownMs:0,activeHostQueues:0,activeHostCooldowns:0},pins);
    const prefix=originalFullInputPrefix(rows),capture={removedAttempts:0,removedMetadataFiles:0,removedObjects:0,
      retainedPins:{metadataFiles:2,objectHashes:6},missingPins:0,unsafeEntries:0,objectPruneDeferred:false,
      retainedBytes:{attemptMetadata:0,captureObjects:0,total:0},quota:{status:"WITHIN_LIMIT",softQuotaBytes:2*1024**3,hardQuotaBytes:4*1024**3,overageBytes:0}};
    const operational={removedAttempts:0,removedDiagnostics:0,removedInflight:0,removedGatewayPackets:0,removedRollbackBundles:0,
      retainedPins:{attemptIds:1,gatewayPackets:4,rollbackBundles:0},missingPins:0,
      unresolvedInflight:{namespaces:0,associationInvalid:0,journalUnreadable:0,lifecycleInvalid:0,openRequests:0,schemaUnsupported:0},
      unsafeEntries:0,pruneDeferred:false,retainedBytes:{attemptArtifacts:0,diagnostics:0,inflight:0,gatewayPackets:0,rollbackBundles:0,sqlite:0,total:0},
      quota:{status:"WITHIN_LIMIT",softQuotaBytes:1024**3,hardQuotaBytes:2*1024**3,overageBytes:0}};
    add("retention-capture-input",{stateRoot,nowMs:t+610,captureRetentionDays:45,softQuotaBytes:2*1024**3,hardQuotaBytes:4*1024**3,pins:trace[pins].returned},pins+1,true);
    add("retention-capture-result",capture,pins+1,true);
    add("retention-operational-input",{stateRoot,nowMs:t+611,attemptRetentionDays:400,diagnosticRetentionDays:90,inflightRetentionDays:7,
      gatewayRetentionDays:400,rollbackRetentionDays:90,softQuotaBytes:1024**3,hardQuotaBytes:2*1024**3,pins:trace[pins].returned,activeAttemptIds:[id]},pins+1,true);
    add("retention-operational-result",operational,pins+1,true);
    add("retention-health-input",{attemptId:id,checkedAt:new Date(t+612).toISOString(),capture,operational},pins+1,true);
    add("run-summary-clock",t+700,trace.findIndex(row=>row.method==="previewAttemptCommitState")+1,true);
    const heartbeat=Date.parse(trace.at(-1).arguments[1].nextRetryAt)-15*60*1000;
    add("remote-heartbeat-clock",heartbeat,trace.length-1,true);add("run-output-clock",heartbeat+1,trace.length,true);
    value.provider={kind:"ORIGINAL_HTTPS_PREWRITE_INPUTS",inputTrace:rows,prefix};return value;
  }
  it("C213 verifies retained native receipts/hosts/governed bytes with declared synthetic HTTPS lexical facts",async()=>{
    const actual=await verify(syntheticHttpsInput());
    assert.deepEqual(actual.verified,result.verified);assert.deepEqual(actual.receipts,result.receipts);
    assert.equal(actual.providerProfile.profile,"ORIGINAL_HTTPS_TWO_200_HTML_NO_VALIDATORS_V1");
    for(const key of ["inputOwnerProvenanceQualified","currentSourceEligibilityQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])assert.equal(actual[key],false);
  });
  it.each(["body-hash","body-length","source-url","raw-www","prefix","hybrid-provider"])("C213 refuses changed HTTPS %s at native witness association",async fault=>{
    const changed=syntheticHttpsInput(),rows=changed.provider.inputTrace;
    const pair=rows.filter(row=>row.kind.startsWith("https-")&&row.value.admissionId===1);
    if(fault==="body-hash")pair.forEach(row=>{row.value.rawBodyHash="0".repeat(64);});
    if(fault==="body-length")pair.forEach(row=>{row.value.rawBodyByteLength++;if(row.value.headers)row.value.headers["content-length"]=String(row.value.rawBodyByteLength);});
    if(fault==="source-url")pair.forEach(row=>{row.value.requestedUrl+="?different";});
    if(fault==="raw-www")pair.find(row=>row.kind==="https-final-input").value.rawRedirectHosts=["onepay.com"];
    changed.provider.prefix=originalFullInputPrefix(rows.slice(0,rows.findIndex(row=>row.afterAck)));
    if(fault==="prefix")changed.provider.prefix={...changed.provider.prefix,sha256:"0".repeat(64)};
    if(fault==="hybrid-provider")changed.provider.pageTablePath=input.provider.pageTablePath;
    await assert.rejects(verify(changed));
  });
  it("C213 repair rejects incompatible metadata at the witness boundary after retained native verification (explicit TEST copy)",async()=>{
    const sourceUrl=new URL("./freshness-k1-full-witness-inputs.mjs",import.meta.url),key=Symbol.for("CatalystCash.C213.TEST_VERIFIED_RECEIPT_METADATA_BOUNDARY");
    // Native signatures/objects are verified unchanged first. This labelled source copy then substitutes
    // only the verified-receipt metadata boundary; it is not a claim of a newly signed historical receipt.
    const source=fs.readFileSync(sourceUrl,"utf8").replace(/from "(\.\.?\/[^"]+)"/g,(_all,relative)=>"from "+JSON.stringify(new URL(relative,sourceUrl).href));
    const anchor="const receipt = verified.receipt, derived = derivedDocument(receipt, source);";
    assert.equal(source.split(anchor).length,2);
    const copied=source.replace(anchor,'const receipt = structuredClone(verified.receipt); globalThis[Symbol.for("CatalystCash.C213.TEST_VERIFIED_RECEIPT_METADATA_BOUNDARY")](receipt); const derived = derivedDocument(receipt, source);');
    const module=await import("data:text/javascript;base64,"+Buffer.from(copied).toString("base64"));
    let boundaryCalls=0;
    try{
      globalThis[key]=()=>{boundaryCalls++;};
      assert.equal((await module.verifyOriginalFullObservedWitnesses(syntheticHttpsInput())).receipts.length,2);
      assert.equal(boundaryCalls,2);
      const faults={attempts:2,cacheOutcome:"HIT",conditionalRequest:true,retryCount:1,retryDelayMs:1,
        retryEvents:[{reason:"TEST_UNSUPPORTED"}],revalidationStatus:304,extra:"unsupported"};
      for(const [field,value] of Object.entries(faults)){
        boundaryCalls=0;globalThis[key]=receipt=>{boundaryCalls++;receipt.transportMetadata[field]=value;};
        await assert.rejects(module.verifyOriginalFullObservedWitnesses(syntheticHttpsInput()),/K1_FULL_OBSERVED_WITNESS_REFUSED/);
        assert.equal(boundaryCalls,1,field);
      }
    }finally{delete globalThis[key];}
  });
  it("refuses non-file-only provider entries with unchanged signed receipt metadata",async()=>{
    const scratch=fs.mkdtempSync(path.join(os.tmpdir(),"C164-provider-refusal-"));try{
      const table=JSON.parse(fs.readFileSync(input.provider.pageTablePath));table[Object.keys(table)[0]].location="https://attacker.example/";
      const bytes=Buffer.from(JSON.stringify(table)),file=path.join(scratch,"pages.json");fs.writeFileSync(file,bytes,{flag:"wx",mode:0o600});
      await assert.rejects(verify({...input,provider:{...input.provider,pageTablePath:file,pageTableSha256:hash(bytes)}}));
    }finally{fs.rmSync(scratch,{recursive:true,force:true});}
  });
});
