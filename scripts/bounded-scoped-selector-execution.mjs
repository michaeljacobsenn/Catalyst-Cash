// Called only after protected selection and its authority have been verified.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { verifyScopedSelectorResult, exactScopedAttemptFromOutput } from "./bounded-scoped-selector-result.mjs";

import { retainScopedAttemptEvidence, verifyScopedAuthorityPairEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
export async function scopedSelectionContext({ claim, authorityHash, authority, authorityBytes, stage }) {
  if (!claim || !/^daily:\d{4}-\d\d-\d\d$/.test(claim.occurrence || "") || !TOKEN.test(claim.claimToken || "")
    || !TOKEN.test(claim.owner || "") || !Number.isSafeInteger(claim.ownerEpoch) || claim.ownerEpoch < 1
    || authorityHash !== await a6UnsignedAuthorityHash(authority)
    || claim.selectionHash !== stage.selectionHash || authority.selectionHash !== stage.selectionHash
    || claim.authority?.id !== authority.authorityId || claim.authority?.epoch !== authority.authorityEpoch
    || JSON.stringify(JSON.parse(authorityBytes)) !== JSON.stringify(authority)) throw new Error("SCOPED_SELECTION_CLAIM_MISMATCH");
  if (claim.authorityEvidence) {
    const pair = verifyScopedAuthorityPairEvidence(claim.authorityEvidence, claim.admissionAuthorityHash);
    if (pair.executionCanonicalHash !== authorityHash || pair.executionBytesHash !== hash(authorityBytes)) throw new Error("SCOPED_AUTHORITY_EVIDENCE_MISMATCH");
  }
  const manifest = JSON.parse(fs.readFileSync(stage.manifestFile, "utf8"));
  const cohort = manifest.selectedRecords?.map(record => record.recordId);
  // The manifest's cohort is exactly the authority's scope.
  if (!Array.isArray(cohort) || cohort.some(id => !TOKEN.test(id)) || !isExactA6PilotScope(authority.scope, cohort)) throw new Error("SCOPED_SELECTION_COHORT_INVALID");
  const cohortHash = hash(JSON.stringify(cohort.sort()));
  if (claim.authority.cohortHash !== cohortHash) throw new Error("SCOPED_SELECTION_COHORT_MISMATCH");
  if (authority.standingPolicy && (authority.standingPolicy.ownerPrincipalId !== claim.owner || authority.standingPolicy.ownerEpoch !== claim.ownerEpoch)) throw new Error("SCOPED_SELECTION_OWNER_MISMATCH");
  return Object.freeze({ occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
    ownerEpoch: claim.ownerEpoch, authorityHash: hash(authorityBytes), authorityEpoch: authority.authorityEpoch,
    cohortHash, selectionHash: stage.selectionHash });
}
function capture(args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", outputBytes = 0, overflow = false;
    const collect = (bytes, retain) => {
      outputBytes += bytes.length;
      if (outputBytes > 1024 * 1024) { overflow = true; child.kill("SIGTERM"); }
      else if (retain) stdout += bytes.toString("utf8");
    };
    child.stdout.on("data", bytes => collect(bytes, true));
    child.stderr.on("data", bytes => collect(bytes, false));
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code: overflow ? 78 : code ?? 78, signal, stdout, overflow }));
  });
}

async function captureOriginalObserved(args,cwd,env,dispatch,owner){
  const request=dispatch.request;
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,args,{cwd,env:{...env,CC_K1_ORIGINAL_SCOPED_PRODUCTION:JSON.stringify(request),
      CC_ACQUISITION_LEDGER:request.ledgerPath,
      CATALYST_K1_SCOPED_ACCOUNTING_PRELOAD:fileURLToPath(new URL("./freshness-scoped-accounting-preload.mjs",import.meta.url))},
      stdio:["ignore","pipe","pipe","ipc"]});
    let stdout="",stderr="",outputBytes=0,nativePid=null,lineage=false,pause=false,terminal=null,error=null,chain=Promise.resolve(),closed=false;
    const refuse=reason=>{error??=reason;child.kill("SIGTERM");};
    const timer=setTimeout(()=>refuse("SCOPED_ORIGINAL_CHILD_TIMEOUT"),90_000);
    const collect=(bytes,key)=>{
      outputBytes+=bytes.length;
      if(outputBytes>4*1024*1024)refuse("SCOPED_ORIGINAL_OUTPUT_LIMIT");
      else if(key==="stdout")stdout+=bytes.toString("utf8");else stderr+=bytes.toString("utf8");
    };
    child.stdout.on("data",bytes=>collect(bytes,"stdout"));child.stderr.on("data",bytes=>collect(bytes,"stderr"));
    child.on("message",(message,handle)=>{
      if(handle){handle.destroy?.();refuse("SCOPED_ORIGINAL_HANDLE_REFUSED");return;}
      chain=chain.then(async()=>{
        if(error||closed||!message||typeof message!=="object")throw Error("SCOPED_ORIGINAL_PROTOCOL_REFUSED");
        if(message.type==="K1_ORIGINAL_SCOPED_NATIVE_CHILD_PRODUCTION"){
          const keys="atRestRuntimeRootHash,childPid,nonce,observationProtocolHash,pid,ppid,schemaVersion,type";
          if(lineage||Object.keys(message).sort().join()!==keys||message.schemaVersion!==1||message.nonce!==request.nonce
            ||message.pid!==child.pid||message.ppid!==process.pid||!Number.isSafeInteger(message.childPid)||message.childPid<1
            ||message.atRestRuntimeRootHash!==request.runtimeRootHash||message.observationProtocolHash!==request.observationProtocolHash)
            throw Error("SCOPED_ORIGINAL_LINEAGE_REFUSED");
          lineage=true;nativePid=message.childPid;return;
        }
        if(!lineage||terminal)throw Error("SCOPED_ORIGINAL_PROTOCOL_REFUSED");
        if(message.type==="K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION"){
          if(pause)throw Error("SCOPED_ORIGINAL_DUPLICATE_PAUSE");
          pause=true;
          const ack=await owner.observePilotK1OriginalScopedProductionPause(dispatch.token,message,child.pid,nativePid);
          if(error||!child.connected)throw Error("SCOPED_ORIGINAL_ACK_CHANNEL_CLOSED");
          await new Promise((done,failed)=>child.send(ack,err=>err?failed(err):done()));
        }else if(message.type==="K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION"){
          if(!pause)throw Error("SCOPED_ORIGINAL_MISSING_PAUSE");
          terminal=message;
        }else throw Error("SCOPED_ORIGINAL_MESSAGE_REFUSED");
      }).catch(cause=>{refuse(cause.message);});
    });
    child.once("error",cause=>{clearTimeout(timer);refuse(cause.message);reject(cause);});
    child.once("close",async(code,signal)=>{
      clearTimeout(timer);
      try{
        await chain;closed=true;
        if(error||code!==0||signal||!lineage||!pause||!terminal)
          throw Error(error??"SCOPED_ORIGINAL_SETTLEMENT_REFUSED");
        const compared=await owner.completePilotK1OriginalScopedProductionDispatch(dispatch.token,
          {frame:terminal,status:code,signal,wrapperPid:child.pid,nativePid});
        resolve({code:0,signal,stdout,stderr,overflow:false,originalCompared:compared});
      }catch(cause){reject(cause);}
    });
  });
}

export async function executeVerifiedScopedSelection({ stage, authority, authorityBytes, args, environment, claim, authorityHash, observedOwner=null }) {
  let preparedOwner=null;
  if(stage.productionPackage){
    preparedOwner=await import("./freshness-pilot-day-state.mjs");
    preparedOwner.assertPilotK1OriginalScopedPreparedTicket(observedOwner);
  }
  const expected = await scopedSelectionContext({ stage, authority, authorityBytes, claim, authorityHash });
  const runtimeRoot = path.join(stage.directory, "runtime");
  const directory = fs.mkdtempSync(path.join(authority.stateRoot, ".scoped-context-"));
  const contextFile = path.join(directory, "context.json");
  let dispatch=null,owner=null,cleaned=false,comparisonCompleted=false;
  try {
    fs.writeFileSync(contextFile, JSON.stringify(expected), { mode: 0o600, flag: "wx" });
    if(stage.productionPackage){
      owner=preparedOwner;
      dispatch=await owner.takePilotK1OriginalScopedProductionDispatch(observedOwner,{stage,authority,expected,contextFile});
    }
    const env={...environment,CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH:contextFile};
    const result=dispatch?await captureOriginalObserved(args,runtimeRoot,env,dispatch,owner):await capture(args,runtimeRoot,env);
    if(dispatch&&result.originalCompared)comparisonCompleted=true;
    if (result.code !== 0) throw new Error("SCOPED_SELECTOR_EXECUTION_FAILED");
    const provenance=dispatch?result.originalCompared.provenance:await verifyScopedSelectorResult({stdout:result.stdout,runtimeRoot,stateRoot:authority.stateRoot,
      runtimeRootHash:stage.candidate.rootHash,watcherEnvironment:authority.watcherEnvironment,expected});
    if(dispatch&&(provenance.attemptId!==result.originalCompared.attemptId
      ||exactScopedAttemptFromOutput(result.stdout)!==provenance.attemptId))throw Error("SCOPED_ORIGINAL_RESULT_ASSOCIATION_REFUSED");
    return { code: 0, signal: result.signal, scheduled: false, attemptId: provenance.attemptId, expected,
      ...(claim.authorityEvidence ? { authorityEvidence: retainScopedAttemptEvidence(claim, { attemptId: provenance.attemptId, expected }) } : {}),
      ...(dispatch?{originalCompared:result.originalCompared}:{}),
      runtimeRoot, stateRoot: authority.stateRoot, runtimeRootHash: stage.candidate.rootHash,
      watcherEnvironment: structuredClone(authority.watcherEnvironment), provenance };
  } finally {
    fs.rmSync(directory,{recursive:true,force:true});
    if(dispatch&&!comparisonCompleted)await owner.abortPilotK1OriginalScopedProductionDispatch(dispatch.token);
    else if(dispatch){
      try{owner.finishPilotK1OriginalScopedContextCleanup(dispatch.token);cleaned=true;}
      finally{if(!cleaned)await owner.abortPilotK1OriginalScopedProductionDispatch(dispatch.token);}
    }
  }
}
