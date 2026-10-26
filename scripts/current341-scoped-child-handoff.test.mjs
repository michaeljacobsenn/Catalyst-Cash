// Structural ticket association tests only; manually authored TEST bytes grant no execution or ownership.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {afterEach,it,expect} from "vitest";
import {assertCurrent341ScopedChildHandoff,readCurrent341ScopedChildReconstructionContext} from "./test-helpers/scoped-qualification-bootstrap.mjs";
const roots=[],hash=b=>crypto.createHash("sha256").update(b).digest("hex");
afterEach(()=>{for(const root of roots.splice(0))fs.rmSync(root,{recursive:true,force:true});delete globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];});
function fixture(){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"bounded-offline-current884-")));roots.push(root);fs.chmodSync(root,0o700);
  const stateRoot=path.join(root,"state"),civilDate="2026-10-25",claims=path.join(stateRoot,"pilot-anchor-renewal/cycle-days");fs.mkdirSync(claims,{recursive:true,mode:0o700});
  const claim=Buffer.from('{"TEST":"manual-component-claim"}\n'),claimFile=path.join(claims,civilDate+".claim.json");fs.writeFileSync(claimFile,claim,{mode:0o600});
  const context={root,contextDigest:"a".repeat(64),mode:"OFFLINE_QUALIFICATION",operationalAuthorization:false,counted:false,
    tuple:{implementation:{commit:"b".repeat(40)}},anchor:{originalFullRegistrationTest:true,stateRoot,runtimeRootHash:"c".repeat(64),selectionHash:"d".repeat(64),manifestDigest:"e".repeat(64),
      scopedOwner:{TEST:"manual-component-owner"},descriptorFile:path.join(root,"descriptor.json")}};
  const directory=path.join(stateRoot,"pilot-anchors/current");fs.writeFileSync(context.anchor.descriptorFile,JSON.stringify({anchors:{currentDirectory:directory}}),{mode:0o600});
  const boundary={type:"ORIGINAL_FULL_SCOPED_PREFIX_TEST_ONLY",contextDigest:context.contextDigest,sourceCommit:context.tuple.implementation.commit,
    openingStarts:886,fullClosingStarts:888,fullAttemptMarker:"f".repeat(32),fullPrefixSha256:"a".repeat(64),canonicalClaimSha256:hash(claim),civilDate,
    captureAttemptId:"full-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"};
  fs.writeFileSync(path.join(root,"original-full-TEST-completion-prefix.json"),JSON.stringify(boundary),{mode:0o600});
  fs.writeFileSync(path.join(root,"native-anchor-child-ticket.json"),JSON.stringify({type:"fixed-current884-native-anchor-child",contextDigest:context.contextDigest,fullRequest:JSON.stringify({openingStarts:886})}),{mode:0o600});
  const handoff={type:"ORIGINAL_SCOPED_HANDOFF_CONSUMED_TEST_ONLY",contextDigest:context.contextDigest,sourceCommit:context.tuple.implementation.commit,
    runtimeRootHash:context.anchor.runtimeRootHash,selectionHash:context.anchor.selectionHash,manifestDigest:context.anchor.manifestDigest,
    canonicalClaimSha256:boundary.canonicalClaimSha256,fullBoundary:structuredClone(boundary),scopedOwnerSha256:hash(Buffer.from(JSON.stringify(context.anchor.scopedOwner))),
    releaseDirectory:directory,canonicalOwnerClosed:true,executionAuthority:false,counted:false};
  const ticket={admissionSha256:"a".repeat(64),authoritySha256:"b".repeat(64),contextDigest:context.contextDigest,contextPath:path.join(root,"context.json"),contextSha256:"c".repeat(64),driverPid:1,canonicalHandoffSha256:""};
  const handoffFile=path.join(root,"original-full-TEST-scoped-handoff.json");
  const save=()=>{const bytes=Buffer.from(JSON.stringify(handoff));fs.writeFileSync(handoffFile,bytes,{mode:0o600});ticket.canonicalHandoffSha256=hash(bytes);};save();
  return{root,context,handoff,ticket,save,claimFile};
}
it("C198 admits exact legacy6 and joined7 ticket shapes without granting execution",async()=>{
  const f=fixture(),legacy={...f.ticket};delete legacy.canonicalHandoffSha256;
  expect(await assertCurrent341ScopedChildHandoff(legacy,{anchor:{originalFullRegistrationTest:false}})).toBeUndefined();
  await expect(assertCurrent341ScopedChildHandoff(f.ticket,{anchor:{originalFullRegistrationTest:false}})).rejects.toThrow(/CHILD_REQUIRED/);
  expect(await assertCurrent341ScopedChildHandoff(f.ticket,f.context)).toBeUndefined();
});
it.each(["extra","missing","hash","handoff-source","context","runtime","claim","full-prefix","owner","directory","open-owner","authority","counted","getter"])(
  "C198 refuses%s even when changed handoff bytes are rehashed",async fault=>{
    const f=fixture();let getterCalls=0;
    if(fault==="extra")f.ticket.extra=true;
    if(fault==="missing")delete f.ticket.canonicalHandoffSha256;
    if(fault==="hash")f.ticket.canonicalHandoffSha256="0".repeat(64);
    if(fault==="handoff-source")f.handoff.sourceCommit="0".repeat(40);
    if(fault==="context")f.handoff.contextDigest="0".repeat(64);
    if(fault==="runtime")f.handoff.runtimeRootHash="0".repeat(64);
    if(fault==="claim")fs.writeFileSync(f.claimFile,'{"TEST":"changed"}\n');
    if(fault==="full-prefix")f.handoff.fullBoundary.fullPrefixSha256="0".repeat(64);
    if(fault==="owner")f.handoff.scopedOwnerSha256="0".repeat(64);
    if(fault==="directory")f.handoff.releaseDirectory=f.root+"-foreign";
    if(fault==="open-owner")f.handoff.canonicalOwnerClosed=false;
    if(fault==="authority")f.handoff.executionAuthority=true;
    if(fault==="counted")f.handoff.counted=true;
    if(!["extra","missing","hash","getter"].includes(fault))f.save();
    if(fault==="getter")Object.defineProperty(f.ticket,"canonicalHandoffSha256",{enumerable:true,get(){getterCalls++;return "0".repeat(64);}});
    await expect(assertCurrent341ScopedChildHandoff(f.ticket,f.context)).rejects.toThrow();expect(getterCalls).toBe(0);
  });
it("C198 caller/global-shaped context cannot install the private reconstruction scope",()=>{
  const f=fixture(),candidateRoot=path.join(f.root,"candidate"),tupleDigest="0".repeat(64);
  globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]=f.context;
  expect(readCurrent341ScopedChildReconstructionContext({root:f.root,candidateRoot,tupleDigest})).toBe(null);
});
