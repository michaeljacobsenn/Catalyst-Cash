// Independent SCOPED reference state. Only a genuine original registrar result supplies SQL.
// Preparation copies known before-state witnesses; no target database or target post-state is adopted.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {types} from "node:util";
import {pathToFileURL} from "node:url";
import {canonicalCatalogJson as canonical} from "../shared/catalogEnvelopeSignature.js";
import {readOriginalScopedVerifiedWitnesses} from "./freshness-k1-scoped-witness-inputs.mjs";
import {readOriginalFullRegistrationBaseline} from "./freshness-k1-full-native-views.mjs";
import {copyOriginalFullSqlModelData as copy} from "./freshness-k1-full-sql-tail.mjs";
const references=new WeakMap();
const fail=()=>{throw new Error("K1_SCOPED_NATIVE_REFERENCE_REFUSED");};
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const freeze=value=>{if(value&&typeof value==="object"){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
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
    const expected=new Map(beforeFiles);
    fs.cpSync(original,root,{recursive:true,preserveTimestamps:true,dereference:false,filter:file=>{
      if(DATABASE_FILES.has(path.basename(file)))return false;
      const entry=expected.get(file),current=fs.lstatSync(file,{bigint:true});
      const identity=["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(key=>String(current[key]));
      if(!entry||current.isSymbolicLink()||canonical(entry.identity)!==canonical(identity))fail();
      return true;
    }});
    validateCopiedNamespace(baseline,beforeFiles,root);
    const ticket=Object.freeze({});
    references.set(ticket,{phase:"PREPARED",root,original,baseline,registration,beforeFiles});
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

const prefixResults=new WeakMap();
const iso=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const quote=v=>'"'+v.replaceAll('"','""')+'"';
function decode(cell){
  if(canonical(cell)==='["null"]')return null;
  if(cell[0]==="integer"&&typeof cell[1]==="string"&&Number.isSafeInteger(Number(cell[1]))&&String(Number(cell[1]))===cell[1])return Number(cell[1]);
  if(cell[0]==="text"&&typeof cell[1]==="string"&&/^(?:[A-F0-9]{2})*$/.test(cell[1]))return Buffer.from(cell[1],"hex").toString("utf8");
  fail();
}
function seed(db,before){
  db.exec("PRAGMA foreign_keys=OFF;BEGIN IMMEDIATE");
  try{
    const names=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
    if(canonical(names)!==canonical(before.tables.map(t=>t.name)))fail();
    for(const table of before.tables){
      if(canonical(db.prepare("SELECT name,type FROM pragma_table_xinfo(?) ORDER BY cid").all(table.name).map(c=>[c.name,c.type]))
        !==canonical(table.columns.map(c=>[c.name,c.type])))fail();
      db.exec("DELETE FROM "+quote(table.name));
      const insert=db.prepare("INSERT INTO "+quote(table.name)+"(rowid,"+table.columns.map(c=>quote(c.name)).join(",")+") VALUES ("+Array(table.columns.length+1).fill("?").join(",")+")");
      for(const[row,cells]of table.rows)insert.run(BigInt(row),...cells.map(decode));
    }
    db.exec("COMMIT;PRAGMA foreign_keys=ON");if(db.prepare("PRAGMA foreign_key_check").all().length)fail();
  }catch(error){try{db.exec("ROLLBACK");}catch{/* Preserve original seed refusal. */}throw error;}
}
const remap=(value,from,to)=>{
  if(typeof value==="string")return value===from||value.startsWith(from+path.sep)?to+value.slice(from.length):value;
  if(Array.isArray(value))return value.map(v=>remap(v,from,to));
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,remap(v,from,to)]));
  return value;
};
function scopedProvenanceArtifacts(trace,witness,trust,expected){
  const writes=trace.filter(row=>row.method==="writeArtifact"),names=["bounded-scoped-attempt-binding.json","bounded-dispatch-bindings.json","bounded-scoped-provenance-references.json"];
  if(writes.length!==3||canonical(writes.map(row=>row.arguments?.[1]))!==canonical(names))fail();
  const values=writes.map(row=>row.arguments[2]),attempt=witness.verified.attempt,hashJson=v=>hash(canonical(v));
  const verify=(value,domain)=>{
    if(!value||typeof value.signatureBase64!=="string"||typeof value.bindingCanonicalHash!=="string")fail();
    const{bindingCanonicalHash,signatureBase64,...body}=value;
    if(bindingCanonicalHash!==hashJson({...body,signatureBase64})
      ||!crypto.verify(null,Buffer.from(domain+"\n"+canonical(body)),trust.signer.publicKey,Buffer.from(signatureBase64,"base64"))
      ||body.attemptId!==attempt.attemptId||canonical(body.scopedOccurrence)!==canonical(expected))fail();
    return body;
  };
  const first=verify(values[0],"bounded-scoped-attempt-binding-v1");
  if(first.type!=="bounded-scoped-attempt-binding"||first.schemaVersion!==1||!Array.isArray(values[1])||values[1].length!==2)fail();
  const seen=new Set();
  for(const entry of values[1]){
    const binding=entry.binding??entry,body=verify(binding,"bounded-watcher-dispatch-binding-v1");
    const receipt=witness.receipts.find(r=>r.sourceId===body.sourceId);
    if(seen.has(body.sourceId)||!receipt||body.type!=="bounded-watcher-dispatch-binding"||body.schemaVersion!==1
      ||body.manifestDigest!==first.manifestDigest||body.appSnapshotCommit!==first.appSnapshotCommit
      ||body.receiptCanonicalHash!==receipt.receiptCanonicalHash||canonical(body.capture)!==canonical(receipt.capture)
      ||!Array.isArray(body.dispatches)||body.dispatches.length!==1)fail();
    const dispatch=body.dispatches[0];
    if(dispatch.url!==receipt.requestedUrl||dispatch.bodyHash!==receipt.capture.contentHash||dispatch.status!==200||dispatch.outcome!=="FINISHED"
      ||dispatch.request?.attemptId!==attempt.attemptId||dispatch.request.sourceId!==body.sourceId
      ||dispatch.request.manifestDigest!==first.manifestDigest||dispatch.request.appSnapshotCommit!==first.appSnapshotCommit)fail();
    seen.add(body.sourceId);
  }
  const refs={schemaVersion:1,type:"bounded-scoped-provenance-references",attemptId:attempt.attemptId,manifestDigest:first.manifestDigest,
    appSnapshotCommit:first.appSnapshotCommit,scopedOccurrence:expected,artifacts:names.slice(0,2).map((name,index)=>({name,sha256:hash(canonical(values[index])+"\n")}))};
  if(canonical(values[2])!==canonical(refs))fail();
  return names.map((name,index)=>({name,value:values[index],text:canonical(values[index])+"\n"}));
}
/** Replay only the original bounded SCOPED prefix on independently seeded SQL and a private witness copy. */
export async function deriveOriginalScopedPreRetentionReference(options){
  if(arguments.length!==1||!options||typeof options!=="object"||types.isProxy(options))fail();
  const d=Object.getOwnPropertyDescriptors(options);
  if(Reflect.ownKeys(d).sort().join()!=="frame,ticket,witnesses"||Object.values(d).some(x=>!x.enumerable||!Object.hasOwn(x,"value")))fail();
  const reference=references.get(d.ticket.value);if(!reference||reference.phase!=="PREPARED")fail();
  const witness=readOriginalScopedVerifiedWitnesses(d.witnesses.value,reference.registration),frame=copy(d.frame.value),trace=frame.trace;
  const {root,original,baseline}=reference,context=baseline.nativeContext,runtime=context.runtimeRoot;
  const names=["acquire","beginAttempt","begin","recordObservation","recordObservation",...Array(3).fill(["writeArtifact","recordArtifact"]).flat(),"retentionPins"];
  const end=trace.findIndex(row=>row.method==="retentionPins");
  if(end!==names.length-1||canonical(trace.slice(0,end+1).map(row=>row.method))!==canonical(names)
    ||trace.slice(0,end+1).some((row,index)=>row.index!==index||row.completed!==true)
    ||frame.atRestRuntimeRootHash!==context.runtimeRootHash||frame.attempt?.attemptId!==witness.verified.attempt.attemptId)fail();
  reference.phase="ATTEMPTED";
  const integrity=await import(pathToFileURL(path.join(runtime,"lib/runtime-package-integrity.mjs")).href);
  if(hash(fs.readFileSync(path.join(runtime,"lib/runtime-package-integrity.mjs")))!=="7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd"
    ||integrity.verifyRuntimePackageIntegrity({root:runtime}).rootHash!==context.runtimeRootHash)fail();
  const control=await import(pathToFileURL(path.join(runtime,"lib/control-plane.mjs")).href);
  const capture=await import(pathToFileURL(path.join(runtime,"lib/capture-integrity.mjs")).href);
  const transport=await import(pathToFileURL(path.join(runtime,"lib/watcher-transport-provenance.mjs")).href);
  const trust=transport.loadWatcherTransportTrustStore({stateRoot:root,trustPolicy:{...context.policies.watcherTransportTrustPolicy}});
  let active=null,clockAt=0,uuidAt=0,ledger;
  const clock=()=>{if(!active||clockAt>=active.clocks.length)fail();return new Date(active.clocks[clockAt++]);};
  const invoke=(rows,action)=>{
    if(active)fail();active={clocks:rows.flatMap(r=>r.clocks),uuids:rows.flatMap(r=>r.uuids)};clockAt=uuidAt=0;
    if(active.clocks.some(at=>!iso(at)))fail();
    const originalUuid=crypto.randomUUID;
    crypto.randomUUID=(...args)=>{if(args.length||uuidAt>=active.uuids.length)fail();const id=active.uuids[uuidAt++];
      if(typeof id!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))fail();return id;};
    try{const value=action();if(value?.then||clockAt!==active.clocks.length||uuidAt!==active.uuids.length)fail();return value;}
    finally{crypto.randomUUID=originalUuid;active=null;}
  };
  try{
    for(const object of witness.objects){const bytes=Buffer.from(object.bytesBase64,"base64");if(hash(bytes)!==object.contentHash)fail();capture.persistCaptureObject(root,bytes);}
    const policies=Object.fromEntries(Object.entries(context.policies).map(([name,value])=>[name,{...value}]));
    ledger=new control.CatalogLedger(path.join(root,"catalog-control.sqlite"),{...policies,watcherTransportRuntimePackageRootHash:context.runtimeRootHash,clock});
    seed(ledger.db,baseline.expectedSql);
    const packets=ledger.db.prepare("SELECT rowid AS id,packet_path FROM verified_packets ORDER BY rowid").all();
    for(const row of packets){if(!row.packet_path.startsWith(original+"/gateway/"))fail();ledger.db.prepare("UPDATE verified_packets SET packet_path=? WHERE rowid=?").run(root+row.packet_path.slice(original.length),row.id);}
    const attempt=witness.verified.attempt,start=trace[1],sourceIds=witness.verified.observations.map(v=>v.observation.sourceId);
    const args={runKind:"SCOPED",epoch:attempt.startedAt.slice(0,10),sourceIds};
    if(canonical(start.arguments)!==canonical([args]))fail();
    if(canonical(invoke([start],()=>ledger.beginAttempt(args)))!==canonical(attempt))fail();
    const publisher=new control.AttemptPublisher(path.join(root,"artifacts"),ledger,{clock});
    if(canonical(trace[2].arguments)!==canonical([attempt.attemptId])
      ||remap(invoke([trace[2]],()=>publisher.begin(attempt.attemptId)),root,original)!==trace[2].returned)fail();
    for(let index=0;index<2;index++){
      const input=witness.verified.observations[index],row=trace[3+index];
      if(canonical(row.arguments)!==canonical([attempt.attemptId,input.observation]))fail();
      if(canonical(remap(invoke([row],()=>ledger.recordObservation(attempt.attemptId,JSON.parse(JSON.stringify(input.observation)))),root,original))!==canonical(row.returned))fail();
    }
    const artifacts=scopedProvenanceArtifacts(trace.slice(0,end+1),witness,trust,frame.scopedOccurrence);
    for(let index=0;index<3;index++){
      const row=trace[5+index*2],child=trace[6+index*2],artifact=artifacts[index];
      const expectedWrite=[attempt.attemptId,artifact.name,artifact.value],stagedPath=path.join(original,"artifacts/inflight",attempt.attemptId,artifact.name);
      if(canonical(row.arguments)!==canonical(expectedWrite)
        ||canonical(child.arguments)!==canonical([attempt.attemptId,{name:artifact.name,sha256:hash(artifact.text),byteLength:Buffer.byteLength(artifact.text),mediaType:"application/json",stagedPath}])
        ||child.returned!==null)fail();
      const actual=invoke([row,child],()=>publisher.writeArtifact(attempt.attemptId,artifact.name,JSON.parse(JSON.stringify(artifact.value))));
      if(canonical(remap(actual,root,original))!==canonical(row.returned))fail();
    }
    const pins=invoke([trace[end]],()=>ledger.retentionPins());
    if(canonical(remap(pins,root,original))!==canonical(trace[end].returned))fail();
    for(const row of packets)ledger.db.prepare("UPDATE verified_packets SET packet_path=? WHERE rowid=?").run(row.packet_path,row.id);
    const expected=copy(baseline.expectedSql);
    for(const table of expected.tables){const query=ledger.db.prepare("SELECT rowid AS __modelRowid,* FROM "+quote(table.name));query.setReadBigInts(true);
      table.rows=query.all().map(row=>[String(row.__modelRowid),table.columns.map(column=>{const value=row[column.name];
        if(value===null)return["null"];if(typeof value==="bigint")return["integer",String(value)];
        if(typeof value==="string")return["text",Buffer.from(remap(value,root,original)).toString("hex").toUpperCase()];fail();})])
        .sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);}
    const result=freeze({type:"ORIGINAL_SCOPED_PRE_RETENTION_NATIVE_REFERENCE_CONDITIONAL_ONLY",expectedSql:expected,
      artifacts:artifacts.map(({name,text})=>({name,text})),pins:remap(pins,root,original),originalNativePrefix:true,
      completeSqlAndFiles:false,executionAuthority:false,ownerContinuationAllowed:false,counted:false});
    prefixResults.set(result,{reference,expected});reference.phase="PREFIX_DERIVED";return result;
  }finally{ledger?.close();}
}
/** Exact comparison still creates no owner capability or permission to continue. */
export function compareOriginalScopedPreRetentionReference(result,logical){
  const stored=prefixResults.get(result);
  if(arguments.length!==2||!stored||stored.reference.phase!=="PREFIX_DERIVED"||canonical(stored.expected)!==canonical(copy(logical)))fail();
  return Object.freeze({comparedTables:23,scope:"SCOPED_PREFIX_ONLY",completeSqlAndFiles:false,executionAuthority:false,ownerContinuationAllowed:false,counted:false});
}
