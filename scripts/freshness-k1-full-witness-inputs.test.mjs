// Read-only verification of preserved public TEST witnesses. No capture, source acquisition, signing or owner continuation.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {beforeAll,describe,it} from "vitest";
import {verifyOriginalFullObservedWitnesses as verify} from "./freshness-k1-full-witness-inputs.mjs";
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
  it("refuses non-file-only provider entries with unchanged signed receipt metadata",async()=>{
    const scratch=fs.mkdtempSync(path.join(os.tmpdir(),"C164-provider-refusal-"));try{
      const table=JSON.parse(fs.readFileSync(input.provider.pageTablePath));table[Object.keys(table)[0]].location="https://attacker.example/";
      const bytes=Buffer.from(JSON.stringify(table)),file=path.join(scratch,"pages.json");fs.writeFileSync(file,bytes,{flag:"wx",mode:0o600});
      await assert.rejects(verify({...input,provider:{...input.provider,pageTablePath:file,pageTableSha256:hash(bytes)}}));
    }finally{fs.rmSync(scratch,{recursive:true,force:true});}
  });
});
