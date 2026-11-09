// Observe original native registration clock returns in the existing authenticated TEST child.
// It neither supplies clocks nor registers/promotes/releases an owner.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = () => { throw new Error("CURRENT884_REGISTRATION_OBSERVER_REFUSED"); };
const CONSTRUCTOR = "840a9ab3bf2c111452d9231fc5b31f991cfe4b533187b7a8c7cf7ec31679b1b6";
const CLOSE = "eae9ccef63ebeb802fc27613feff8ee17e76c57283243d94f6b159ec8362aa7e";
let installed = false;
function privateBytes(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600
      || stat.size < 2 || stat.size > 4096) fail();
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd), named = fs.lstatSync(file);
    if ([after,named].some(row=>row.dev!==stat.dev||row.ino!==stat.ino||row.size!==stat.size||row.mtimeMs!==stat.mtimeMs||row.ctimeMs!==stat.ctimeMs)) fail();
    return bytes;
  } finally { fs.closeSync(fd); }
}
export async function installCurrent884OriginalRegistrationObserver(context) {
  const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  if (installed || !c || context !== c || c.role !== "native-register" || c.anchor.originalFullRegistrationTest !== true
    || c.mode !== "OFFLINE_QUALIFICATION" || c.operationalAuthorization !== false || c.counted !== false
    || process.env.CC_CURRENT884_ANCHOR_ROLE !== c.role || process.argv[1] !== path.join(c.anchor.runtimeRoot,"tools/sync-record-release.mjs")
    || process.env.WATCHER_STATE_DIR !== c.anchor.stateRoot) fail();
  const requestFile = path.join(c.root,"original-full-TEST-registration-request.json"), bytes = privateBytes(requestFile), request=JSON.parse(bytes);
  if (Object.keys(request).sort().join() !== "claimSha256,contextDigest,nonce,parentPid,releaseBundleHash,releaseDirectory,runtimeRootHash,sourceCommit,type"
    || request.type !== "ORIGINAL_REGISTRATION_REQUEST_TEST_ONLY" || request.contextDigest !== c.contextDigest
    || request.parentPid !== process.ppid || request.runtimeRootHash !== c.anchor.runtimeRootHash
    || request.sourceCommit !== c.tuple.implementation.commit
    || !["nonce","claimSha256","releaseBundleHash"].every(key=>typeof request[key]==="string"&&/^[a-f0-9]{64}$/.test(request[key]))
    || process.argv[process.argv.indexOf("--release")+1] !== request.releaseDirectory
    || path.dirname(request.releaseDirectory) !== path.join(c.anchor.stateRoot,"pilot-anchors/staging")) fail();
  const { verifyRuntimePackageIntegrity }=await import(pathToFileURL(path.join(c.anchor.runtimeRoot,"lib/runtime-package-integrity.mjs")));
  if(verifyRuntimePackageIntegrity({root:c.anchor.runtimeRoot}).rootHash!==c.anchor.runtimeRootHash) fail();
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
        const frame={type:"ORIGINAL_REGISTRATION_CLOCK_FRAME_TEST_ONLY",requestSha256:hash(bytes),contextDigest:c.contextDigest,
          nonce:request.nonce,parentPid:process.ppid,childPid:process.pid,runtimeRootHash:c.anchor.runtimeRootHash,
          sourceCommit:c.tuple.implementation.commit,releaseBundleHash:request.releaseBundleHash,closed,instances,closes,
          clocks,diagnosticValid:!failed&&closed&&instances===1&&closes===1&&clocks.length===14,executionAuthority:false,counted:false};
        const fd=fs.openSync(path.join(c.root,"original-full-TEST-registration-frame.json"),fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
        try {fs.writeFileSync(fd,JSON.stringify(frame)+"\n");fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
        const parent=fs.openSync(c.root,fs.constants.O_RDONLY);try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
      } catch { failed=true; }
      finally { delete prototype.clock; prototype.close=originalClose; }
      if(failed) process.exitCode=78; // Diagnostic refusal never skips original close/cleanup.
    }
  };
  return Object.freeze({installed:true,executionAuthority:false,counted:false});
}
