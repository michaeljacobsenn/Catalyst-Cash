// Conditional file mechanics over a declared synthetic final SQL model; no new FULL/owner/native cycle.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {beforeAll,describe,it} from "vitest";
import {canonicalCatalogJson as canonical} from "../shared/catalogEnvelopeSignature.js";
import {assertOriginalFullFiles as compare} from "./freshness-k1-full-files.mjs";
import {predictOriginalFullSqlTail} from "./freshness-k1-full-sql-tail.mjs";
import {originalFullSqlTailSyntheticFixture} from "./test-helpers/original-full-sql-tail-fixture.mjs";
import {verifyRetainedC149Witnesses} from "./test-helpers/current884-retained-c149-witnesses.mjs";
const evidenceRoot=process.env.CURRENT884_C149_EVIDENCE_ROOT,runtimeRoot=process.env.CURRENT884_C149_RUNTIME_ROOT;
const hash=b=>crypto.createHash("sha256").update(b).digest("hex");
it("refuses a caller-created SQL model before allowing physical file changes",()=>assert.throws(()=>compare({tailModel:{},actualSql:{},before:[],after:[],stateRoot:"/TEST",attemptId:"full-test",artifactBytes:{},observations:[],objects:[],proofPath:"/TEST/proof",proofBytes:""}),/REFUSED/));
describe.runIf(Boolean(evidenceRoot&&runtimeRoot))("exact conditional SQL-gated first-FULL file transition",()=>{
  let input,model;
  beforeAll(async()=>{
    const document=JSON.parse(fs.readFileSync(path.join(evidenceRoot,"C149-original-full-public-diagnostic-v8.json"))).diagnostic;
    const fixture=originalFullSqlTailSyntheticFixture(document);model=predictOriginalFullSqlTail(fixture);
    const verified=await verifyRetainedC149Witnesses({evidenceRoot,runtimeRoot}),id=verified.attempt.attemptId;
    const root=document.request.stateRoot,artifactRoot=path.join(evidenceRoot,"C149-public-witnesses-v8/state/artifacts/attempts",id);
    const artifacts=[...fs.readdirSync(artifactRoot).filter(n=>n.startsWith("governed-")).map(name=>({name,text:fs.readFileSync(path.join(artifactRoot,name),"utf8")})),...fixture.artifactTexts];
    const artifactBytes={artifacts,cacheText:fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/state/transport/conditional-cache-v19.1.json"),"utf8"),
      latestText:fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/state/artifacts/latest-complete.json"),"utf8"),heartbeatText:fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/state/artifacts/heartbeat.json"),"utf8")};
    const objects=verified.observations.flatMap(v=>[v.raw,v.extract,v.receipt]).map(r=>({contentHash:r.contentHash,bytesBase64:zlib.gunzipSync(fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/state/untrusted/objects",r.objectHash+".gz"))).toString("base64")}));
    const after=structuredClone(document.filesAfter);
    // Only declared synthetic artifact bytes change in this fixture; inode/layout identities remain a native observed template.
    for(const a of fixture.artifactTexts){const entry=after.find(([p])=>p===path.join(root,"artifacts/attempts",id,a.name))[1];entry.sha256=hash(a.text);entry.identity[5]=String(Buffer.byteLength(a.text));}
    const proofPath=document.request.proofPath,proofBytes=fs.readFileSync(path.join(evidenceRoot,"C149-public-witnesses-v8/accounting/original-proof.json"),"utf8");
    input={tailModel:model,actualSql:model.expected,before:document.filesBefore,after,stateRoot:root,attemptId:id,artifactBytes,observations:verified.observations,objects,proofPath,proofBytes};
  });
  const changed=()=>({...structuredClone({...input,tailModel:null}),tailModel:model});
  it("matches the entire inventory with exact bytes/modes while retaining false provenance/authority",()=>{
    const result=compare(input);assert.equal(result.fileInventoryExact,true);assert.equal(result.comparedTables,23);
    for(const k of ["completeSqlAndFiles","inputProvenanceQualified","zeroPruningQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])assert.equal(result[k],false);
  });
  it.each(["artifact-byte","artifact-mode","artifact-size","namespace-mode","cache-byte","latest-byte","heartbeat-byte","metadata-byte","metadata-mode","gzip-byte","proof-byte","proof-mode","extra-temp","extra-inflight","wal","shm","journal","lock","missing-file","unrelated-inode","unrelated-directory-time","database-inode","database-mode","foreign-owner","hardlink","duplicate-entry"])("refuses %s file delta",fault=>{
    const f=changed(),root=f.stateRoot,id=f.attemptId,by=relative=>f.after.find(([p])=>p===path.join(root,relative))[1];
    const artifact="artifacts/attempts/"+id+"/run-summary.json",namespace="artifacts/attempts/"+id;
    const metadata=f.observations[0].metadataRelativePath,gzip="untrusted/objects/"+f.objects[0].contentHash+".gz";
    if(fault==="artifact-byte")by(artifact).sha256="0".repeat(64);if(fault==="artifact-mode")by(artifact).identity[3]=String(0o100600);
    if(fault==="artifact-size")by(artifact).identity[5]="1";if(fault==="namespace-mode")by(namespace).identity[3]=String(0o40700);
    if(fault==="cache-byte")by("transport/conditional-cache-v19.1.json").sha256="0".repeat(64);
    if(fault==="latest-byte")by("artifacts/latest-complete.json").sha256="0".repeat(64);if(fault==="heartbeat-byte")by("artifacts/heartbeat.json").sha256="0".repeat(64);
    if(fault==="metadata-byte")by(metadata).sha256="0".repeat(64);if(fault==="metadata-mode")by(metadata).identity[3]=String(0o100600);
    if(fault==="gzip-byte")by(gzip).sha256="0".repeat(64);if(fault==="proof-byte")f.after.find(([p])=>p===f.proofPath)[1].sha256="0".repeat(64);
    if(fault==="proof-mode")f.after.find(([p])=>p===f.proofPath)[1].identity[3]=String(0o100440);
    if(["extra-temp","extra-inflight","wal","shm","journal","lock"].includes(fault)){
      const names={"extra-temp":"transport/.leftover.tmp","extra-inflight":"artifacts/inflight/leftover","wal":"catalog-control.sqlite-wal","shm":"catalog-control.sqlite-shm","journal":"catalog-control.sqlite-journal","lock":".run-lock"};
      f.after.push([path.join(root,names[fault]),structuredClone(by("catalog-control.sqlite"))]);
    }
    if(fault==="missing-file")f.after.splice(f.after.findIndex(([p])=>p===path.join(root,artifact)),1);
    if(fault==="unrelated-inode")by("gateway/proposals/disposable-proposal-0.json").identity[1]="999999999";
    if(fault==="unrelated-directory-time")by("gateway").identity[6]="999999999";
    if(fault==="database-inode")by("catalog-control.sqlite").identity[1]="999999999";if(fault==="database-mode")by("catalog-control.sqlite").identity[3]=String(0o100440);
    if(fault==="foreign-owner")by(artifact).identity[2]="99999";if(fault==="hardlink")by(artifact).identity[4]="2";if(fault==="duplicate-entry")f.after.push(structuredClone(f.after[0]));
    assert.throws(()=>compare(f),/REFUSED/);
  });
  it.each(["typed-row","schema","pragma","missing-table"])("requires complete %s equality before database allowance",fault=>{
    const f=changed();f.after.find(([p])=>p===path.join(f.stateRoot,"catalog-control.sqlite"))[1].sha256="0".repeat(64);
    if(fault==="typed-row")f.actualSql.tables[0].rows[0][0]="999999";if(fault==="schema")f.actualSql.schema[0].sql+=" ";if(fault==="pragma")f.actualSql.pragmas.user_version++;
    if(fault==="missing-table")f.actualSql.tables.pop();assert.throws(()=>compare(f),/REFUSED/);
  });
  it("allows only same-inode closed SQLite physical bytes after the entire typed SQL model matches",()=>{
    const f=changed(),db=f.after.find(([p])=>p===path.join(f.stateRoot,"catalog-control.sqlite"))[1];db.sha256="0".repeat(64);db.identity[5]="655360";db.identity[6]="999999999";db.identity[7]="999999999";
    assert.equal(compare(f).fileInventoryExact,true);
  });
  it.each(["object-content","object-missing","object-extra","metadata-hash","proof-path","extra-option"])("refuses %s input",fault=>{
    const f=changed();if(fault==="object-content")f.objects[0].bytesBase64=Buffer.from("wrong").toString("base64");if(fault==="object-missing")f.objects.pop();if(fault==="object-extra")f.objects.push(structuredClone(f.objects[0]));
    if(fault==="metadata-hash")f.observations[0].metadataHash="0".repeat(64);if(fault==="proof-path")f.proofPath=path.join(f.stateRoot,"arbitrary.json");if(fault==="extra-option")f.allowAnything=true;
    assert.throws(()=>compare(f),/REFUSED/);
  });
  it("refuses consistently substituted metadata/files when matched SQL still references the original observation",()=>{
    const f=changed(),v=f.observations[0],oldPath=path.join(f.stateRoot,v.metadataRelativePath);
    v.observation.sourceId="pilot-registration:substituted-source";
    const body={schemaVersion:4,trustClass:"WATCHER_TRANSPORT_EVIDENCE",attemptId:f.attemptId,sourceId:v.observation.sourceId,captures:v.observation.evidence.documents};
    const text=canonical(body);v.metadataHash=hash(text);v.metadataRelativePath="untrusted/attempts/"+f.attemptId+"/"+v.observation.sourceId+"."+v.metadataHash+".json";
    const row=f.after.find(([p])=>p===oldPath);row[0]=path.join(f.stateRoot,v.metadataRelativePath);row[1].sha256=hash(text+"\n");row[1].identity[5]=String(Buffer.byteLength(text+"\n"));
    assert.throws(()=>compare(f),/REFUSED/);
  });
  it.each(["observed-hash","reference-length","reference-content"])("binds %s to matched SQL rather than a parallel input",fault=>{
    const f=changed();if(fault==="observed-hash")f.observations[0].observation.observedHash="0".repeat(64);
    if(fault==="reference-length")f.observations[0].raw.byteLength++;if(fault==="reference-content")f.observations[0].raw.contentHash="0".repeat(64);
    assert.throws(()=>compare(f),/REFUSED/);
  });
  it("rejects getters/proxies before invoking caller code",()=>{let calls=0;assert.throws(()=>compare({get tailModel(){calls++;return model;}}),/REFUSED/);
    assert.throws(()=>compare(new Proxy(input,{getPrototypeOf(){calls++;return Object.prototype;}})),/REFUSED/);assert.equal(calls,0);});
});
