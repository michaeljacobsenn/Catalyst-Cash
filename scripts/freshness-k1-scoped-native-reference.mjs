// Independent SCOPED reference state. Only a genuine original registrar result supplies SQL.
// Preparation copies known before-state witnesses; no target database or target post-state is adopted.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {types} from "node:util";
import {readOriginalFullRegistrationBaseline} from "./freshness-k1-full-native-views.mjs";
import {copyOriginalFullSqlModelData as copy} from "./freshness-k1-full-sql-tail.mjs";
const references=new WeakMap();
const fail=()=>{throw new Error("K1_SCOPED_NATIVE_REFERENCE_REFUSED");};
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const DATABASE_FILES=new Set(["catalog-control.sqlite","catalog-control.sqlite-wal","catalog-control.sqlite-shm","catalog-control.sqlite-journal"]);
function parameters(input){
  if(!input||typeof input!=="object"||types.isProxy(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))fail();
  const d=Object.getOwnPropertyDescriptors(input),keys=Reflect.ownKeys(d);
  if(keys.some(k=>typeof k!=="string")||keys.sort().join()!=="beforeFiles,registration"
    ||keys.some(k=>!d[k].enumerable||!Object.hasOwn(d[k],"value")))fail();
  return {registration:d.registration.value,beforeFiles:copy(d.beforeFiles.value)};
}
function removeOwnedReference(root){
  if(!root.startsWith(fs.realpathSync(os.tmpdir())+path.sep)||!path.basename(root).startsWith("original-scoped-reference-"))fail();
  const walk=file=>{
    const stat=fs.lstatSync(file);
    if(stat.isSymbolicLink()||stat.uid!==process.getuid()||fs.realpathSync(file)!==file)fail();
    if(stat.isDirectory()){
      const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
      try{const current=fs.fstatSync(fd);if(current.dev!==stat.dev||current.ino!==stat.ino)fail();fs.fchmodSync(fd,(current.mode&0o777)|0o200);}
      finally{fs.closeSync(fd);}
      for(const name of fs.readdirSync(file))walk(path.join(file,name));
    }else if(!stat.isFile()||stat.nlink!==1)fail();
  };
  walk(root);fs.rmSync(root,{recursive:true});
}
function validateCopiedNamespace(baseline,beforeFiles,root){
  if(!Array.isArray(beforeFiles)||!beforeFiles.length||beforeFiles.length>20000)fail();
  const expected=new Map(beforeFiles);if(expected.size!==beforeFiles.length)fail();
  const original=baseline.stateRoot;
  if(!expected.has(original))fail();
  const found=new Set();
  const walk=file=>{
    const name=original+file.slice(root.length),entry=expected.get(name),stat=fs.lstatSync(file);
    if(!entry||stat.isSymbolicLink()||stat.uid!==process.getuid()||fs.realpathSync(file)!==file
      ||!Array.isArray(entry.identity)||entry.identity.length!==8
      ||(stat.mode&0o777)!==(Number(entry.identity[3])&0o777))fail();
    found.add(name);
    if(entry.kind==="directory"){
      if(!stat.isDirectory())fail();
      for(const child of fs.readdirSync(file))walk(path.join(file,child));
    }else if(entry.kind==="file"){
      if(!stat.isFile()||stat.nlink!==1||stat.size>8*1024*1024||String(stat.size)!==entry.identity[5]
        ||typeof entry.sha256!=="string"||hash(fs.readFileSync(file))!==entry.sha256)fail();
    }else fail();
  };
  walk(root);
  for(const[name,entry]of expected){
    if(typeof name!=="string"||name!==original&&!name.startsWith(original+path.sep)
      ||path.resolve(name)!==name||!entry||!Array.isArray(entry.identity))fail();
    if(!DATABASE_FILES.has(path.basename(name))&&!found.has(name))fail();
  }
}
/** One private reference namespace seeded from branded registration, not from target SQLite bytes. */
export function prepareOriginalScopedNativeReference(input){
  if(arguments.length!==1)fail();
  const {registration,beforeFiles}=parameters(input),baseline=readOriginalFullRegistrationBaseline(registration);
  const original=baseline.stateRoot,stat=fs.lstatSync(original);
  if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid()||(stat.mode&0o077)||fs.realpathSync(original)!==original)fail();
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"original-scoped-reference-"));
  fs.chmodSync(root,0o700);
  try{
    fs.cpSync(original,root,{recursive:true,preserveTimestamps:true,dereference:false,
      filter:file=>!DATABASE_FILES.has(path.basename(file))});
    validateCopiedNamespace(baseline,beforeFiles,root);
    const ticket=Object.freeze({});
    references.set(ticket,{phase:"PREPARED",root,original,baseline,beforeFiles});
    return ticket;
  }catch(error){removeOwnedReference(root);throw error;}
}
/** Fixed diagnostic only; it cannot provide a canonical owner, dispatch permit or expected post-state. */
export function inspectOriginalScopedNativeReference(ticket){
  const reference=references.get(ticket);if(arguments.length!==1||!reference||reference.phase!=="PREPARED")fail();
  return Object.freeze({type:"ORIGINAL_SCOPED_REFERENCE_PREPARED_ONLY",expectedSqlSha256:hash(JSON.stringify(reference.baseline.expectedSql)),
    files:reference.beforeFiles.length,executionAuthority:false,ownerContinuationAllowed:false,counted:false});
}
/** Cleanup burns the private reference; no caller-supplied path is accepted. */
export function discardOriginalScopedNativeReference(ticket){
  const reference=references.get(ticket);if(arguments.length!==1||!reference||reference.phase==="DISCARDED")fail();
  reference.phase="DISCARDED";removeOwnedReference(reference.root);
}
