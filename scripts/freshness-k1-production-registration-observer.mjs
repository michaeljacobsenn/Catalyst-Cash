// Fixed packaged production intake clock observation. It supplies neither clocks nor parent authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { readK1ProductionFullPackage } from "./freshness-k1-production-full-package.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = () => { throw new Error("K1_PRODUCTION_REGISTRATION_OBSERVER_REFUSED"); };
const CONSTRUCTOR = "840a9ab3bf2c111452d9231fc5b31f991cfe4b533187b7a8c7cf7ec31679b1b6";
const CLOSE = "eae9ccef63ebeb802fc27613feff8ee17e76c57283243d94f6b159ec8362aa7e";
let installed = false;
export async function installK1ProductionRegistrationObserver() {
  const encoded = process.env.CC_K1_ORIGINAL_REGISTRATION_PRODUCTION;
  if (arguments.length || installed || !isMainThread || !process.connected || typeof process.send !== "function"
    || process.env.NODE_OPTIONS || typeof encoded !== "string" || Buffer.byteLength(encoded)>4096
    || Object.keys(process.env).some(key=>key.startsWith("CC_") && /TEST|PROFILE|OVERLAY/.test(key))) fail();
  const request=JSON.parse(encoded);
  if (Object.keys(request).sort().join() !== "claimSha256,contextDigest,nonce,parentPid,releaseBundleHash,releaseDirectory,runtimeRoot,runtimeRootHash,sourceCommit,stateRoot,type"
    || request.type!=="ORIGINAL_REGISTRATION_REQUEST_PRODUCTION" || request.parentPid!==process.ppid
    || !["nonce","claimSha256","releaseBundleHash","runtimeRootHash","contextDigest"].every(key=>typeof request[key]==="string"&&/^[a-f0-9]{64}$/.test(request[key]))
    || typeof request.sourceCommit!=="string" || !/^[a-f0-9]{40}$/.test(request.sourceCommit)
    || process.env.WATCHER_STATE_DIR!==request.stateRoot || process.argv[1]!==path.join(request.runtimeRoot,"tools/sync-record-release.mjs")
    || fileURLToPath(import.meta.url)!==path.join(request.runtimeRoot,"lib/k1-production-registration-observer.mjs")
    || process.argv[process.argv.indexOf("--release")+1]!==request.releaseDirectory
    || path.dirname(request.releaseDirectory)!==path.join(request.stateRoot,"pilot-anchors/staging")) fail();
  const bytes=Buffer.from(JSON.stringify(request)+"\n");
  const packaged=await readK1ProductionFullPackage(request.runtimeRoot);
  if(packaged.runtimeRootHash!==request.runtimeRootHash)fail();
  const c={anchor:{runtimeRoot:request.runtimeRoot,runtimeRootHash:request.runtimeRootHash},
    contextDigest:request.contextDigest,tuple:{implementation:{commit:request.sourceCommit}}};
  const { CatalogLedger }=await import(pathToFileURL(path.join(c.anchor.runtimeRoot,"lib/control-plane.mjs")));
  const prototype=CatalogLedger.prototype, originalClose=prototype.close, priorClock=Object.getOwnPropertyDescriptor(prototype,"clock");
  if(priorClock || hash(Function.prototype.toString.call(CatalogLedger))!==CONSTRUCTOR
    || hash(Function.prototype.toString.call(originalClose))!==CLOSE) fail();
  installed=true;
  let instance=null, wrapped=null, instances=0, closes=0, failed=false;
  const clocks=[];
  Object.defineProperty(prototype,"clock",{configurable:true,set(original){
    instances++; if(instances!==1||typeof original!=="function") failed=true;
    instance=this;
    wrapped=function(...args){
      const date=Reflect.apply(original,this,args);
      try {
        if((this!==instance&&this!==undefined)||args.length||clocks.length>=14) failed=true;
        else { const at=Date.prototype.toISOString.call(date); if(clocks.length&&at<clocks.at(-1)) failed=true; clocks.push(at); }
      } catch { failed=true; }
      return date;
    };
    Object.defineProperty(this,"clock",{value:wrapped,writable:true,enumerable:true,configurable:true});
  }});
  prototype.close=function(...args){
    let closed=false;
    try { const result=Reflect.apply(originalClose,this,args); closed=true; return result; }
    finally {
      closes++;
      if(this!==instance||this.clock!==wrapped||args.length||closes!==1) failed=true;
      try {
        const frame={type:"ORIGINAL_REGISTRATION_CLOCK_FRAME_PRODUCTION",requestSha256:hash(bytes),contextDigest:c.contextDigest,
          nonce:request.nonce,parentPid:process.ppid,childPid:process.pid,runtimeRootHash:c.anchor.runtimeRootHash,
          sourceCommit:c.tuple.implementation.commit,releaseBundleHash:request.releaseBundleHash,closed,instances,closes,
          clocks,diagnosticValid:!failed&&closed&&instances===1&&closes===1&&clocks.length===14,executionAuthority:false,counted:false};
        process.send(frame,error=>{if(error)process.exitCode=78;process.disconnect();});
      } catch { failed=true; }
      finally { delete prototype.clock; prototype.close=originalClose; }
      if(failed) process.exitCode=78; // Diagnostic refusal never skips original close/cleanup.
    }
  };
  return Object.freeze({installed:true,executionAuthority:false,counted:false});
}

if (process.env.CC_K1_ORIGINAL_REGISTRATION_PRODUCTION !== undefined) await installK1ProductionRegistrationObserver();
