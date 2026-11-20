// Independent SCOPED reference state. Only a genuine original registrar result supplies SQL.
// Preparation copies known before-state witnesses; no target database or target post-state is adopted.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {types} from "node:util";
import {pathToFileURL} from "node:url";
import {selectVerifiedScopedProvenance} from "./bounded-scoped-provenance.mjs";
import {canonicalCatalogJson as canonical} from "../shared/catalogEnvelopeSignature.js";
import {verifyOriginalRetainedFullObservedWitnesses} from "./freshness-k1-full-witness-inputs.mjs";
import {deriveOriginalFullGovernedCheckpoints} from "./freshness-k1-full-pre-retention.mjs";
import {inspectOriginalFullHttpsInputTrace,inspectOriginalScopedHttpsInputTrace} from "./freshness-k1-original-full-input-contract.mjs";
import {predictOriginalFullArtifactBytes,predictOriginalScopedArtifactBytes,copyOriginalScopedCumulativeReceipt} from "./freshness-k1-full-artifact-bytes.mjs";
import {predictOriginalScopedFreshRetention,predictOriginalRetainedFreshRetention,compareOriginalFullFreshRetention} from "./freshness-k1-full-retention-prediction.mjs";
import {readOriginalScopedVerifiedWitnesses} from "./freshness-k1-scoped-witness-inputs.mjs";
import {readOriginalFullRegistrationBaseline} from "./freshness-k1-full-native-views.mjs";
import {copyOriginalFullSqlModelData as copy} from "./freshness-k1-full-sql-tail.mjs";
const references=new WeakMap(),comparedScopedModels=new WeakMap();
const fail=()=>{throw new Error("K1_SCOPED_NATIVE_REFERENCE_REFUSED");};
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const freeze=value=>{if(value&&typeof value==="object"){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const DATABASE_FILES=new Set(["catalog-control.sqlite","catalog-control.sqlite-wal","catalog-control.sqlite-shm","catalog-control.sqlite-journal"]);
function parameters(input,historical=false){
  if(!input||typeof input!=="object"||types.isProxy(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))fail();
  const d=Object.getOwnPropertyDescriptors(input),keys=Reflect.ownKeys(d);
  if(keys.some(k=>typeof k!=="string")||keys.sort().join()!==(historical?"beforeFiles,registration,witnessSnapshotRoot":"beforeFiles,registration")
    ||keys.some(k=>!d[k].enumerable||!Object.hasOwn(d[k],"value")))fail();
  return {registration:d.registration.value,beforeFiles:copy(d.beforeFiles.value),
    ...(historical?{witnessSnapshotRoot:copy(d.witnessSnapshotRoot.value)}:{})};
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
    if(!(path.dirname(name)===original&&DATABASE_FILES.has(path.basename(name)))&&!found.has(name))fail();
  }
}
/** One private reference namespace seeded from branded registration, not from target SQLite bytes. */
export function prepareOriginalScopedNativeReference(input){
  if(arguments.length!==1)fail();
  const {registration,beforeFiles}=parameters(input),baseline=readOriginalFullRegistrationBaseline(registration);
  return prepareReferenceNamespace({baseline,beforeFiles,registration,kind:"SCOPED"});
}
/** Restores only conditional model lineage from a historically recorded witness namespace. */
export function prepareOriginalHistoricalScopedNativeReference(input){
  if(arguments.length!==1)fail();
  const {registration,beforeFiles,witnessSnapshotRoot}=parameters(input,true),baseline=readOriginalFullRegistrationBaseline(registration);
  if(typeof witnessSnapshotRoot!=="string")fail();
  return prepareReferenceNamespace({baseline,beforeFiles,registration,kind:"SCOPED",witnessSnapshotRoot});
}
function prepareReferenceNamespace({baseline,beforeFiles,registration,kind,witnessSnapshotRoot=null}){
  const original=baseline.stateRoot,stat=fs.lstatSync(original);
  if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid()||(stat.mode&0o077)||fs.realpathSync(original)!==original)fail();
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"original-scoped-reference-"));
  fs.chmodSync(root,0o700);
  try{
    const source=witnessSnapshotRoot??original,sourceStat=fs.lstatSync(source);
    if(typeof source!=="string"||path.resolve(source)!==source||fs.realpathSync(source)!==source
      ||!sourceStat.isDirectory()||sourceStat.uid!==process.getuid()||(sourceStat.mode&0o777)!==0o700)fail();
    const expected=new Map(beforeFiles);
    fs.cpSync(source,root,{recursive:true,preserveTimestamps:true,dereference:false,filter:file=>{
      if(path.dirname(file)===source&&DATABASE_FILES.has(path.basename(file)))return false;
      const entry=expected.get(original+file.slice(source.length)),current=fs.lstatSync(file,{bigint:true});
      const identity=["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(key=>String(current[key]));
      if(!entry||current.isSymbolicLink()||!witnessSnapshotRoot&&canonical(entry.identity)!==canonical(identity)
        ||witnessSnapshotRoot&&((Number(current.mode)&0o777)!==(Number(entry.identity[3])&0o777)
          ||current.uid!==BigInt(process.getuid())||current.isFile()&&(current.nlink!==1n||hash(fs.readFileSync(file))!==entry.sha256)))fail();
      return true;
    }});
    validateCopiedNamespace(baseline,beforeFiles,root);
    const ticket=Object.freeze({});
    references.set(ticket,{phase:"PREPARED",root,original,baseline,registration,beforeFiles,kind});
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
  reference.phase="DISCARDED";
  try{reference.model?.ledger?.close();}finally{if(reference.model)reference.model.ledger=null;removeOwnedReference(reference.root);}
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
  const reference=references.get(d.ticket.value);if(!reference||reference.kind!=="SCOPED"||reference.phase!=="PREPARED")fail();
  const witness=readOriginalScopedVerifiedWitnesses(d.witnesses.value,reference.registration),frame=copy(d.frame.value);
  return replayOriginalPreRetention(reference,frame,witness,false);
}
async function replayOriginalPreRetention(reference,frame,witness,full){
  const trace=frame.trace;
  if(frame.type!==(full?"K1_ORIGINAL_FULL_RETENTION_PAUSE_PRODUCTION":"K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION")||frame.schemaVersion!==1||frame.executionAuthority!==false)fail();
  const {root,original,baseline}=reference,context=baseline.nativeContext,runtime=context.runtimeRoot;
  const names=full?["acquire","beginAttempt","begin","recordObservation","recordObservation",
    "writeArtifact","recordArtifact","recordSurfaceCheckpoint","writeArtifact","recordArtifact","recordSurfaceCheckpoint",
    "writeArtifact","recordArtifact","recordCensus","retentionPins"]:
    ["acquire","beginAttempt","begin","recordObservation","recordObservation",...Array(3).fill(["writeArtifact","recordArtifact"]).flat(),"retentionPins"];
  const end=trace.findIndex(row=>row.method==="retentionPins");
  if(end!==names.length-1||canonical(trace.slice(0,end+1).map(row=>row.method))!==canonical(names)
    ||trace.slice(0,end+1).some((row,index)=>row.index!==index||row.completed!==true)
    ||frame.atRestRuntimeRootHash!==context.runtimeRootHash||(full?frame.attemptId:frame.attempt?.attemptId)!==witness.verified.attempt.attemptId)fail();
  reference.phase="ATTEMPTED";
  const integrity=await import(pathToFileURL(path.join(runtime,"lib/runtime-package-integrity.mjs")).href);
  if(hash(fs.readFileSync(path.join(runtime,"lib/runtime-package-integrity.mjs")))!=="7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd"
    ||integrity.verifyRuntimePackageIntegrity({root:runtime}).rootHash!==context.runtimeRootHash)fail();
  const control=await import(pathToFileURL(path.join(runtime,"lib/control-plane.mjs")).href);
  const capture=await import(pathToFileURL(path.join(runtime,"lib/capture-integrity.mjs")).href);
  const transport=await import(pathToFileURL(path.join(runtime,"lib/watcher-transport-provenance.mjs")).href);
  const trust=transport.loadWatcherTransportTrustStore({stateRoot:root,trustPolicy:{...context.policies.watcherTransportTrustPolicy}});
  let active=null,ledger;
  const current=()=>{const value=active?.stack.at(-1);if(!value)fail();return value;};
  const clock=()=>{const value=current();if(value.clockAt>=value.row.clocks.length)fail();return new Date(value.row.clocks[value.clockAt++]);};
  const invoke=(rows,action)=>{
    if(active||!Array.isArray(rows)||!rows.length||rows.some(row=>!Array.isArray(row.clocks)||!Array.isArray(row.uuids)
      ||row.clocks.some(at=>!iso(at))))fail();
    const entries=rows.map(row=>({row,clockAt:0,uuidAt:0})),saved=[],originalUuid=crypto.randomUUID;
    const done=value=>{if(value.clockAt!==value.row.clocks.length||value.uuidAt!==value.row.uuids.length)fail();};
    active={entries,stack:[entries[0]],next:1};
    crypto.randomUUID=(...args)=>{const value=current();if(args.length||value.uuidAt>=value.row.uuids.length)fail();const id=value.row.uuids[value.uuidAt++];
      if(typeof id!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))fail();return id;};
    try{
      // These three fixed nested native calls have their own original clocks/UUIDs.
      // Flattening parent and child clock vectors gives commitAttempt the wrong order.
      for(const name of ["recordArtifact","previewAttemptCommitState","markPublished"]){
        if(name===rows[0].method)continue; // The root invocation uses its own row; only nested calls consume child rows.
        const descriptor=Object.getOwnPropertyDescriptor(ledger,name),originalMethod=ledger[name];
        saved.push([name,descriptor]);
        Object.defineProperty(ledger,name,{configurable:true,writable:true,value:function(...args){
          const entry=active.entries[active.next++];
          if(!entry||entry.row.method!==name||canonical(remap(args,root,reference.original))!==canonical(entry.row.arguments))fail();
          active.stack.push(entry);
          try{
            const value=Reflect.apply(originalMethod,this,args);if(value?.then)fail();done(entry);
            if(canonical(remap(value??null,root,reference.original))!==canonical(entry.row.returned))fail();
            return value;
          }finally{active.stack.pop();}
        }});
      }
      const value=action();if(value?.then||active.next!==entries.length)fail();done(entries[0]);return value;
    }finally{
      for(const[name,descriptor]of saved){if(descriptor)Object.defineProperty(ledger,name,descriptor);else delete ledger[name];}
      crypto.randomUUID=originalUuid;active=null;
    }
  };
  try{
    for(const object of witness.objects){const bytes=Buffer.from(object.bytesBase64,"base64");if(hash(bytes)!==object.contentHash)fail();capture.persistCaptureObject(root,bytes);}
    const policies=Object.fromEntries(Object.entries(context.policies).map(([name,value])=>[name,{...value}]));
    ledger=new control.CatalogLedger(path.join(root,"catalog-control.sqlite"),{...policies,watcherTransportRuntimePackageRootHash:context.runtimeRootHash,clock});
    seed(ledger.db,baseline.expectedSql);
    const packets=ledger.db.prepare("SELECT rowid AS id,packet_path FROM verified_packets ORDER BY rowid").all();
    for(const row of packets){if(!row.packet_path.startsWith(original+"/gateway/"))fail();ledger.db.prepare("UPDATE verified_packets SET packet_path=? WHERE rowid=?").run(root+row.packet_path.slice(original.length),row.id);}
    const attempt=witness.verified.attempt,start=trace[1],sourceIds=witness.verified.observations.map(v=>v.observation.sourceId);
    const args={runKind:full?"FULL":"SCOPED",epoch:attempt.startedAt.slice(0,10),sourceIds};
    if(canonical(start.arguments)!==canonical([args]))fail();
    if(canonical(invoke([start],()=>ledger.beginAttempt(args)))!==canonical(attempt))fail();
    const publisher=new control.AttemptPublisher(path.join(root,"artifacts"),ledger,{clock});
    if(canonical(trace[2].arguments)!==canonical([attempt.attemptId])
      ||remap(invoke([trace[2]],()=>publisher.begin(attempt.attemptId)),root,original)!==trace[2].returned)fail();
    // The original provider has already persisted metadata before recordObservation.
    // Recompute those bytes from authenticated witness documents; never copy target metadata.
    for(const input of witness.verified.observations){
      const metadata=capture.persistCaptureMetadata(root,{attemptId:attempt.attemptId,
        sourceId:input.observation.sourceId,captures:input.observation.evidence.documents});
      if(metadata.metadataHash!==input.metadataHash||metadata.relativePath!==input.metadataRelativePath)fail();
    }
    for(let index=0;index<2;index++){
      const input=witness.verified.observations[index],row=trace[3+index];
      if(canonical(row.arguments)!==canonical([attempt.attemptId,input.observation]))fail();
      if(canonical(remap(invoke([row],()=>ledger.recordObservation(attempt.attemptId,JSON.parse(JSON.stringify(input.observation)))),root,original))!==canonical(row.returned))fail();
    }
    const checkpoint=full?deriveOriginalFullGovernedCheckpoints(witness.release,trace[7].arguments[1].completedAt):null;
    const artifacts=full?checkpoint.artifacts.map(({name,body,bytes})=>({name,value:body,text:bytes.toString("utf8")})):
      scopedProvenanceArtifacts(trace.slice(0,end+1),witness,trust,frame.scopedOccurrence);
    // These receipts have already passed the original binding signature and source/attempt checks.
    // Neither the target journal nor target ledger supplies predicted journal bytes.
    const cumulativeReceipts=full?null:witness.verified.observations.map(({observation})=>{
      const binding=artifacts[1].value.find(entry=>entry.binding.sourceId===observation.sourceId)?.binding;
      const d=binding?.dispatches[0];
      if(!d)fail();
      return copyOriginalScopedCumulativeReceipt({ledgerPath:d.ledgerPath,offset:d.offset,recordHash:d.recordHash,request:d.request},
        {attemptId:attempt.attemptId,sourceId:observation.sourceId,url:witness.receipts.find(r=>r.sourceId===observation.sourceId).requestedUrl});
    });
    // Original SCOPED also persists each signed dispatch binding in CAS before publication.
    // These are additional verified objects, distinct from raw/extract/transport-receipt objects.
    for(const entry of full?[]:artifacts[1].value){
      if(canonical(Object.keys(entry).sort())!==canonical(["binding","reference"]))fail();
      const bytes=Buffer.from(canonical(entry.binding)+"\n"),digest=hash(bytes);
      const expected={contentHash:digest,objectHash:digest,byteLength:bytes.length};
      if(canonical(entry.reference)!==canonical(expected)
        ||canonical(capture.persistCaptureObject(root,bytes))!==canonical(expected))fail();
    }
    for(let index=0;index<3;index++){
      const offset=full?5+index*3:5+index*2;
      const row=trace[offset],child=trace[offset+1],artifact=artifacts[index];
      const expectedWrite=[attempt.attemptId,artifact.name,artifact.value],stagedPath=path.join(original,"artifacts/inflight",attempt.attemptId,artifact.name);
      if(canonical(row.arguments)!==canonical(expectedWrite)
        ||canonical(child.arguments)!==canonical([attempt.attemptId,{name:artifact.name,sha256:hash(artifact.text),byteLength:Buffer.byteLength(artifact.text),mediaType:"application/json",stagedPath}])
        ||child.returned!==null)fail();
      const actual=invoke([row,child],()=>publisher.writeArtifact(attempt.attemptId,artifact.name,JSON.parse(JSON.stringify(artifact.value))));
      if(canonical(remap(actual,root,original))!==canonical(row.returned))fail();
      if(full){
        const call=trace[offset+2];
        const args=index<2?[attempt.attemptId,checkpoint.checks[index]]:[attempt.attemptId,checkpoint.census];
        if(canonical(call.arguments)!==canonical(args))fail();
        const result=invoke([call],()=>index<2?ledger.recordSurfaceCheckpoint(...args):ledger.recordCensus(...args));
        if(canonical(remap(result??null,root,original))!==canonical(call.returned))fail();
      }
    }
    const input=frame.inputTrace,cacheMs=input.find(row=>row.kind==="cache-persist-clock")?.value;
    if(!Number.isSafeInteger(cacheMs)||cacheMs<Date.parse(witness.verified.attempt.startedAt))fail();
    const cachePath=path.join(root,"transport/conditional-cache-v19.1.json");
    if(fs.existsSync(cachePath)){
      const text=fs.readFileSync(cachePath,"utf8"),prior=JSON.parse(text),{payloadHash,...body}=prior;
      if(text.length>4096||text!==JSON.stringify(prior)+"\n"||Object.keys(prior).sort().join()!=="cacheFormat,entries,payloadHash,runtimeVersion,schemaVersion,storedAt"
        ||prior.schemaVersion!==2||prior.runtimeVersion!=="19.1.0"||prior.cacheFormat!=="sha256-url-keyed-body-v2"
        ||canonical(prior.entries)!=="[]"||!iso(prior.storedAt)||payloadHash!==hash(JSON.stringify(body))
        ||Date.parse(prior.storedAt)>input.find(row=>row.kind==="run-start-clock")?.value||cacheMs-Date.parse(prior.storedAt)>=604800000)fail();
    }
    const nativeCache=await import(pathToFileURL(path.join(runtime,"lib/transport-cache.mjs")).href);
    const cache=nativeCache.createPersistentConditionalRequestCache({stateRoot:root,clock:()=>cacheMs});
    for(const receipt of witness.receipts){
      if(cache.get(receipt.requestedUrl)!==null||cache.set(receipt.requestedUrl,{status:200,contentType:"text/html",
        responseContentType:receipt.mediaType,bytes:Buffer.from("REFERENCE_NO_VALIDATORS")})!==false)fail();
    }
    const priorCacheText=fs.existsSync(cachePath)?fs.readFileSync(cachePath,"utf8"):null;
    cache.persist();
    const limits={requests:full?4:40,concurrency:2,hostStartIntervalMs:2000,requestTimeoutMs:15000,sourceTimeoutMs:45000,maximumRetries:3,paidExecution:false};
    const journalRows=input.filter(row=>row.kind==="admission-journal-prewrite").map(({value})=>{
      if(value.eventType==="LIMITS")return {type:"LIMITS",kind:full?"FULL":"SCOPED",...limits,at:value.at};
      const record=witness.providerProfile.records.find(row=>row.sourceId===value.sourceId);
      if(!record||value.url!==record.requestedUrl||value.id!==record.admissionId)fail();
      const cumulative=full?null:cumulativeReceipts.find(row=>row.request.sourceId===value.sourceId);
      if(!full&&!cumulative)fail();
      const accounting=full?{}:{cumulative};
      if(value.eventType==="STARTED")return {type:"STARTED",id:value.id,sourceId:value.sourceId,url:value.url,active:1,...accounting,at:value.at};
      if(value.eventType!=="SETTLED")fail();
      return {type:"SETTLED",id:value.id,sourceId:value.sourceId,url:value.url,...accounting,outcome:"FINISHED",status:200,
        response:{status:200,redirect:null,contentType:"text/html",responseContentType:record.headers["content-type"],etag:null,lastModified:null,retryAfter:null},
        bodyHash:record.rawBodyHash,capturedByteLength:record.rawBodyByteLength,error:null,at:value.at};
    });
    if(journalRows.length!==5)fail();
    fs.writeFileSync(path.join(root,"artifacts/inflight",attempt.attemptId,"request-admission.txt"),journalRows.map(row=>JSON.stringify(row)+"\n").join(""),{flag:"wx",mode:0o600});
    const pins=invoke([trace[end]],()=>ledger.retentionPins());
    if(canonical(remap(pins,root,original))!==canonical(trace[end].returned))fail();
    for(const row of packets)ledger.db.prepare("UPDATE verified_packets SET packet_path=? WHERE rowid=?").run(row.packet_path,row.id);
    const expected=referenceSql(ledger,baseline.expectedSql,root,original);
    const result=freeze({type:"ORIGINAL_SCOPED_PRE_RETENTION_NATIVE_REFERENCE_CONDITIONAL_ONLY",expectedSql:expected,
      dispatchBindings:full?null:artifacts[1].value,artifacts:artifacts.map(({name,text})=>({name,text})),pins:remap(pins,root,original),originalNativePrefix:true,
      completeSqlAndFiles:false,executionAuthority:false,ownerContinuationAllowed:false,counted:false});
    reference.model={ledger,publisher,invoke,packets,witness,priorCacheText,cumulativeReceipts,frame:copy(frame),prefixFiles:referenceFiles(reference),full};
    prefixResults.set(result,{reference,expected});reference.phase="PREFIX_DERIVED";return result;
  }finally{if(reference.phase!=="PREFIX_DERIVED"){ledger?.close();reference.phase="FAILED";}}
}
/** Exact comparison still creates no owner capability or permission to continue. */
export function compareOriginalScopedPreRetentionReference(result,logical){
  const stored=prefixResults.get(result);
  if(arguments.length!==2||!stored||stored.reference.phase!=="PREFIX_DERIVED"||canonical(stored.expected)!==canonical(copy(logical)))fail();
  return Object.freeze({comparedTables:23,scope:"SCOPED_PREFIX_ONLY",completeSqlAndFiles:false,executionAuthority:false,ownerContinuationAllowed:false,counted:false});
}

function referenceSql(ledger,template,root,original){
  const expected=copy(template);
  for(const table of expected.tables){
    const query=ledger.db.prepare("SELECT rowid AS __modelRowid,* FROM "+quote(table.name));query.setReadBigInts(true);
    table.rows=query.all().map(row=>[String(row.__modelRowid),table.columns.map(column=>{
      const value=row[column.name];if(value===null)return["null"];if(typeof value==="bigint")return["integer",String(value)];
      if(typeof value==="string")return["text",Buffer.from(remap(value,root,original)).toString("hex").toUpperCase()];fail();
    })]).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);
  }
  return expected;
}
function referenceFiles(reference){
  const entries=[];
  const walk=file=>{
    const stat=fs.lstatSync(file),name=reference.original+file.slice(reference.root.length);
    if(stat.isSymbolicLink()||stat.uid!==process.getuid()||fs.realpathSync(file)!==file)fail();
    if(stat.isDirectory()){
      entries.push([name,{kind:"directory",mode:stat.mode&0o777}]);
      for(const child of fs.readdirSync(file).sort())walk(path.join(file,child));
    }else{
      if(!stat.isFile()||stat.nlink!==1)fail();
      if(path.dirname(file)===reference.root&&DATABASE_FILES.has(path.basename(file)))return;
      entries.push([name,{kind:"file",mode:stat.mode&0o777,bytes:stat.size,sha256:hash(fs.readFileSync(file))}]);
    }
  };walk(reference.root);return entries.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
}
function referenceMetadata(reference){
  const root=path.join(reference.root,"untrusted/attempts"),values=[];
  for(const attempt of fs.readdirSync(root).sort()){
    const directory=path.join(root,attempt);
    if(!fs.lstatSync(directory).isDirectory()||fs.realpathSync(directory)!==directory)fail();
    for(const name of fs.readdirSync(directory).sort()){
      const file=path.join(directory,name),stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>256*1024||!name.endsWith(".json"))fail();
      values.push({path:reference.original+file.slice(reference.root.length),text:fs.readFileSync(file,"utf8")});
    }
  }
  return values;
}
const publishedResults=new WeakMap();
function tailParameters(options,full=false){
  if(!options||typeof options!=="object"||types.isProxy(options)||![Object.prototype,null].includes(Object.getPrototypeOf(options)))fail();
  const d=Object.getOwnPropertyDescriptors(options),keys=Reflect.ownKeys(d);
  if(keys.some(k=>typeof k!=="string")||keys.sort().join()!==(full?"frame,prefix,proofBytes,proofPath,retentionInventory":"frame,prefix,retentionInventory")
    ||keys.some(k=>!d[k].enumerable||!Object.hasOwn(d[k],"value")))fail();
  return {prefix:d.prefix.value,frame:copy(d.frame.value),retentionInventory:copy(d.retentionInventory.value),
    ...(full?{proofPath:copy(d.proofPath.value),proofBytes:copy(d.proofBytes.value)}:{})};
}
/** Complete native SCOPED SQL/artifact prediction in its already-private before namespace.
 * This is conditional model data. Only a future fixed parent can authenticate all frames,
 * accounting and target observations; no result here grants permission or revives an owner.
 */
export function deriveOriginalScopedPublishedReference(options){
  if(arguments.length!==1)fail();return deriveOriginalPublishedReference(options,false);
}
export function deriveOriginalRetainedFullPublishedReference(options){
  if(arguments.length!==1)fail();return deriveOriginalPublishedReference(options,true);
}
function deriveOriginalPublishedReference(options,full){
  const {prefix,frame,retentionInventory,proofPath,proofBytes}=tailParameters(options,full),stored=prefixResults.get(prefix),reference=stored?.reference;
  if(!reference||reference.phase!=="PREFIX_DERIVED"||!reference.model?.ledger||reference.model.full!==full)fail();
  const model=reference.model,{ledger,publisher,invoke,packets,witness}=model,{root,original,baseline}=reference;
  const first=model.frame,trace=frame.trace,id=witness.verified.attempt.attemptId,offset=first.trace.length;
  const names=["buildWorkPlan","previewAttemptCommitState",...Array(5).fill(["writeArtifact","recordArtifact"]).flat(),
    "commitAttempt","previewAttemptCommitState","publish","markPublished",...(full?["upsertRemoteDelivery"]:[])];
  if(!Array.isArray(trace)||trace.length!==offset+names.length||canonical(trace.slice(0,offset))!==canonical(first.trace)
    ||canonical(trace.slice(offset).map(row=>row.method))!==canonical(names)
    ||trace.some((row,index)=>row.index!==index||row.completed!==true)
    ||frame.type!==(full?"K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION":"K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION")||frame.schemaVersion!==1
    ||frame.diagnosticError!==null||frame.ledgerClosed!==true||frame.released!==true||frame.retentionAcknowledgments!==1
    ||frame.executionAuthority!==false||frame.captureAllowed!==false||frame.counted!==false
    ||!iso(frame.completedAt)||frame.completedAt<first.pausedAt)fail();
  for(const key of ["nonce","pid","ppid","atRestRuntimeRootHash","observationProtocolHash",...(!full?["canonicalClaimSha256","scopedOccurrence","attempt","namespace"]:[]),"inputPrefix"])
    if(canonical(frame[key])!==canonical(first[key]))fail();
  if(canonical(frame.inputTrace.slice(0,first.inputTrace.length))!==canonical(first.inputTrace))fail();
  if(full&&(canonical(frame.attempt)!==canonical(witness.verified.attempt)
    ||frame.namespace!==path.join(original,"artifacts/inflight",id)))fail();
  const replay=(full?inspectOriginalFullHttpsInputTrace:inspectOriginalScopedHttpsInputTrace)({inputTrace:frame.inputTrace,trace,attemptId:id,stateRoot:original,
    prefix:frame.inputPrefix,terminal:true,starts:null,bindings:witness.providerProfile.records.map(row=>({sourceId:row.sourceId,url:row.requestedUrl}))});
  if(canonical(replay.transportProfile)!==canonical(witness.providerProfile))fail();
  const o=replay.originalInputs,tail=trace.slice(offset),surfaces=baseline.discoveredSurfaceIds;
  const surfaceTable=stored.expected.tables.find(table=>table.name==="surfaces");
  const activeSurfaces=surfaceTable.rows.map(([,cells])=>Object.fromEntries(surfaceTable.columns.map((column,index)=>[column.name,decode(cells[index])])))
    .filter(row=>row.active===1).map(row=>row.surface_id).sort();
  if(!Array.isArray(surfaces)||canonical([...surfaces].sort())!==canonical(activeSurfaces)
    ||canonical(tail[0].arguments)!==canonical([{discoveredSurfaceIds:surfaces,ignoreAttemptId:id}])
    ||canonical(tail[1].arguments)!==canonical([id,{discoveredSurfaceIds:surfaces}]))fail();
  reference.phase="TAIL_ATTEMPTED";
  try{
    const retention=(baseline.nativeContext.finiteHttps===true?predictOriginalRetainedFreshRetention:predictOriginalScopedFreshRetention)({stateRoot:original,inventory:retentionInventory,
      priorLatestText:fs.readFileSync(path.join(root,"artifacts/latest-complete.json"),"utf8"),
      metadata:referenceMetadata(reference),expectedPins:prefix.pins,captureInput:o.captureInput,operationalInput:o.operationalInput});
    compareOriginalFullFreshRetention(retention,{capture:o.captureResult,operational:o.operationalResult});
    for(const row of packets)ledger.db.prepare("UPDATE verified_packets SET packet_path=? WHERE rowid=?").run(root+row.packet_path.slice(original.length),row.id);
    const scheduled=remap(invoke([tail[0]],()=>ledger.buildWorkPlan({discoveredSurfaceIds:[...surfaces],ignoreAttemptId:id})),root,original);
    if(canonical(scheduled)!==canonical(tail[0].returned))fail();
    const preview=remap(invoke([tail[1]],()=>ledger.previewAttemptCommitState(id,{discoveredSurfaceIds:[...surfaces]})),root,original);
    if(canonical(preview)!==canonical(tail[1].returned))fail();
    const workPlan={...scheduled,aiTightFallback:preview.aiTightFallback,currentness:preview.currentness};
    const cacheFile=path.join(root,"transport/conditional-cache-v19.1.json");
    const artifacts=(full?predictOriginalFullArtifactBytes:predictOriginalScopedArtifactBytes)({attempt:witness.verified.attempt,observations:witness.verified.observations,
      receipts:witness.receipts,preArtifacts:prefix.artifacts,workPlan,retention:retention.expected,
      clocks:{runStartedMs:o.runStartedMs,summaryMs:o.summaryMs,cachePersistMs:o.cachePersistMs,healthCheckedAt:o.healthCheckedAt,journalTimes:o.journalTimes},
      schedulerStats:o.schedulerStats,stateRoot:original,completedAt:tail[12].clocks[0],publishedAt:tail[14].clocks[0],
      ...((full||witness.finiteHttps===true)?{finiteHttps:true}:{}),providerProfile:witness.providerProfile,priorCacheText:model.priorCacheText,
      ...(!full?{cumulativeReceipts:model.cumulativeReceipts}:{})});
    // The native run's empty no-validator cache persist is an exact, independently derived overwrite.
    fs.mkdirSync(path.dirname(cacheFile),{recursive:true,mode:0o700});
    const temporary=path.join(path.dirname(cacheFile),".scoped-reference-cache");
    fs.writeFileSync(temporary,artifacts.cacheText,{flag:"wx",mode:0o600});fs.renameSync(temporary,cacheFile);
    for(let index=0;index<5;index++){
      const artifact=artifacts.artifacts[index+3],write=tail[2+index*2],record=tail[3+index*2];
      const value=index===4?artifact.text:JSON.parse(artifact.text),args=[id,artifact.name,value,...(index===4?["text/plain"]:[])];
      if(canonical(write.arguments)!==canonical(args))fail();
      const returned=invoke([write,record],()=>publisher.writeArtifact(...args));
      if(canonical(remap(returned,root,original))!==canonical(write.returned))fail();
    }
    const summaryBody=JSON.parse(artifacts.artifacts.find(row=>row.name==="run-summary.json").text);
    const summary=Object.fromEntries(["durationMs","totals","fullCurrent","backlogCount"].map(key=>[key,summaryBody[key]]));
    if(canonical(tail[12].arguments)!==canonical([id,summary])
      ||canonical(tail[13].arguments)!==canonical([id,{discoveredSurfaceIds:activeSurfaces}]))fail();
    const committed=invoke([tail[12],tail[13]],()=>ledger.commitAttempt(id,summary));
    if(canonical(remap(committed,root,original))!==canonical(tail[12].returned))fail();
    if(canonical(tail[14].arguments)!==canonical([id]))fail();
    const published=invoke([tail[14],tail[15]],()=>publisher.publish(id));
    if(canonical(remap(published,root,original))!==canonical(tail[14].returned)
      ||published.artifactPath!==path.join(root,full?"artifacts/attempts":"artifacts/diagnostics",id)||published.currentUpdated!==full
      ||published.heartbeatUpdated!==full||Object.hasOwn(published,"heartbeat")!==full)fail();
    if(full){
      const heartbeat=JSON.parse(artifacts.heartbeatText),latest=JSON.parse(artifacts.latestText);
      if(canonical(published.heartbeat)!==canonical(heartbeat))fail();
      for(const[name,value]of [["latest-complete.json",latest],["heartbeat.json",heartbeat]]){
        const file=path.join(root,"artifacts",name),text=fs.readFileSync(file,"utf8"),pointer=JSON.parse(text);
        if(text!==canonical(pointer)+"\n"||canonical(remap(pointer,root,original))!==canonical(value))fail();
        // Native publisher uses this isolated namespace; compare its exact projection in the original namespace.
        fs.writeFileSync(file,canonical(value)+"\n",{mode:0o600});
      }
      const delivery=tail[16],expected={endpointHash:null,status:"CONFIG_MISSING",httpStatus:null,errorCode:"HEARTBEAT_URL_MISSING",responseHash:null,
        nextRetryAt:new Date(o.remoteRetryMs+15*60000).toISOString(),deliveredAt:null};
      if(canonical(delivery.arguments)!==canonical([id,expected]))fail();
      const queued=invoke([delivery],()=>ledger.upsertRemoteDelivery(id,expected));
      if(canonical(queued)!==canonical(delivery.returned))fail();
    }
    for(const row of packets)ledger.db.prepare("UPDATE verified_packets SET packet_path=? WHERE rowid=?").run(row.packet_path,row.id);
    const provenance=full?null:selectVerifiedScopedProvenance({catalogLedger:ledger,attemptId:id,expected:frame.scopedOccurrence});
    const expectedSql=referenceSql(ledger,baseline.expectedSql,root,original);
    // The fixed observer records close/release in its terminal flags, not method rows.
    ledger.close();model.ledger=null;
    if(full) retainFullAccountingProof(reference,frame,witness.verified.attempt,proofPath,proofBytes,false);
    const expectedFiles=referenceFiles(reference);
    if(full){model.terminalCompletedAt=frame.completedAt;model.terminalCommitPreview=copy(tail[13]);}
    const result=freeze({type:"ORIGINAL_SCOPED_PUBLISHED_NATIVE_REFERENCE_CONDITIONAL_ONLY",expectedSql,expectedFiles,
      artifacts:artifacts.artifacts,cacheText:artifacts.cacheText,artifactPath:artifacts.artifactPath,provenance:remap(provenance,root,original),
      originalNativeSqlReplay:true,zeroDeletionPredicted:true,completeSqlAndFiles:false,inputOwnerProvenanceQualified:false,
      ownerContinuationAllowed:false,executionAuthority:false,counted:false});
    publishedResults.set(result,{reference,expectedSql,expectedFiles,id});reference.phase="PUBLISHED_DERIVED";return result;
  }finally{
    if(reference.phase!=="PUBLISHED_DERIVED")reference.phase="FAILED";
    if(model.ledger){try{model.ledger.close();}finally{model.ledger=null;}}
  }
}
/** Target data is compared to the private prediction, never copied into expected rows or files. */
export function compareOriginalScopedPublishedReference(options){
  if(arguments.length!==1||!options||typeof options!=="object"||types.isProxy(options)
    ||![Object.prototype,null].includes(Object.getPrototypeOf(options)))fail();
  const d=Object.getOwnPropertyDescriptors(options),keys=Reflect.ownKeys(d);
  if(keys.some(k=>typeof k!=="string")||keys.sort().join()!=="files,reference,sql"
    ||keys.some(k=>!d[k].enumerable||!Object.hasOwn(d[k],"value")))fail();
  const stored=publishedResults.get(d.reference.value),sql=copy(d.sql.value),files=copy(d.files.value);
  if(!stored||stored.reference.phase!=="PUBLISHED_DERIVED"||canonical(stored.expectedSql)!==canonical(sql)||!Array.isArray(files))fail();
  const {reference,id}=stored,before=new Map(reference.beforeFiles),after=new Map(files),expected=new Map(stored.expectedFiles);
  if(after.size!==files.length)fail();
  const cache=path.join(reference.original,"transport/conditional-cache-v19.1.json");
  const rewrites=new Set([cache,...(reference.model.full?["latest-complete.json","heartbeat.json"].map(n=>path.join(reference.original,"artifacts",n)):[])]);
  const touched=new Set([reference.original,path.join(reference.original,"artifacts/inflight"),
    ...(reference.model.full?[path.join(reference.original,"artifacts"),path.join(reference.original,"artifacts/attempts"),
      path.join(reference.original,"pilot-anchor-renewal/capture-proofs")]:[]),path.dirname(cache),
    path.join(reference.original,"a6-authority-revocations")]);
  for(const[name,wanted]of expected){
    const prior=before.get(name),actual=after.get(name);
    if(!actual||actual.kind!==wanted.kind||!Array.isArray(actual.identity)||actual.identity.length!==8
      ||actual.identity.some(value=>typeof value!=="string"||!/^(?:0|[1-9][0-9]*)$/.test(value))
      ||actual.identity[2]!==String(process.getuid())||(Number(actual.identity[3])&0o777)!==wanted.mode
      ||actual.kind==="file"&&(actual.identity[4]!=="1"||actual.identity[5]!==String(wanted.bytes)||actual.sha256!==wanted.sha256))fail();
    if(!prior){touched.add(path.dirname(name));continue;}
    if(prior.kind!==actual.kind)fail();
    if(wanted.kind==="file"&&!rewrites.has(name)&&prior.sha256===wanted.sha256&&canonical(prior.identity)!==canonical(actual.identity))fail();
    if(wanted.kind==="file"&&prior.sha256!==wanted.sha256&&!rewrites.has(name))fail();
    if(wanted.kind==="directory"&&canonical(prior.identity.slice(0,4))!==canonical(actual.identity.slice(0,4)))fail();
  }
  for(const[name,actual]of after){
    if(expected.has(name))continue;
    if(path.dirname(name)!==reference.original||!DATABASE_FILES.has(path.basename(name))||actual.kind!=="file"
      ||actual.identity?.[2]!==String(process.getuid())||actual.identity?.[4]!=="1"
      ||(Number(actual.identity?.[3])&0o777)!==0o600)fail();
  }
  for(const[name,prior]of before){
    if(path.dirname(name)===reference.original&&DATABASE_FILES.has(path.basename(name)))continue;
    if(!expected.has(name))fail();
    if(prior.kind==="directory"&&!touched.has(name)&&canonical(prior.identity)!==canonical(after.get(name).identity))fail();
  }
  if(after.has(path.join(reference.original,".run-lock"))
    ||after.has(path.join(reference.original,"artifacts/inflight",id)))fail();
  const result=Object.freeze({type:"ORIGINAL_SCOPED_SQL_AND_FILES_MATCH_CONDITIONAL_ONLY",comparedTables:23,
    artifactPath:path.join(reference.original,reference.model.full?"artifacts/attempts":"artifacts/diagnostics",id),zeroDeletionPredicted:true,
    inputOwnerProvenanceQualified:false,ownerContinuationAllowed:false,executionAuthority:false,counted:false});
  comparedScopedModels.set(result,{baseline:reference.baseline,expectedSql:stored.expectedSql,registration:reference.registration,
    ...(reference.model.full?{fullModel:freeze({profile:"RETAINED_FULL",stateRoot:reference.original,attemptId:id,
      completedAt:reference.model.terminalCompletedAt,appSnapshotCommit:reference.baseline.appSnapshotCommit,
      nativeContext:reference.baseline.nativeContext,sqlModel:{expected:stored.expectedSql,
        recordedCommitPreview:reference.model.terminalCommitPreview}})}:{})});
  return result;
}

/** Private matched retained FULL data only; this does not restore an owner or confer authority. */
export function readOriginalRetainedFullComparedModel(result){
  const value=comparedScopedModels.get(result)?.fullModel;
  if(arguments.length!==1||!value)fail();return value;
}

/** Before ACK: exact independently predicted non-SQL files plus the authenticated original transient lock. */
export function compareOriginalScopedPreRetentionFiles(options){
  if(arguments.length!==1||!options||typeof options!=="object"||types.isProxy(options)
    ||![Object.prototype,null].includes(Object.getPrototypeOf(options)))fail();
  const d=Object.getOwnPropertyDescriptors(options),keys=Reflect.ownKeys(d);
  if(keys.some(key=>typeof key!=="string")||keys.sort().join()!=="files,prefix"
    ||keys.some(key=>!d[key].enumerable||!Object.hasOwn(d[key],"value")))fail();
  const stored=prefixResults.get(d.prefix.value),files=copy(d.files.value),reference=stored?.reference;
  if(!reference||reference.phase!=="PREFIX_DERIVED"||!Array.isArray(files))fail();
  const {frame,prefixFiles}=reference.model,expected=new Map(prefixFiles),actual=new Map(files);
  if(actual.size!==files.length)fail();
  const acquire=frame.trace[0],owner=acquire.returned;
  if(acquire.method!=="acquire"||acquire.clocks?.length!==2||acquire.uuids?.length!==2
    ||acquire.uuids.some(value=>typeof value!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value))
    ||owner.token!==acquire.uuids[0]||owner.acquiredAt!==acquire.clocks[1])fail();
  const lockRoot=path.join(reference.original,".run-lock"),lockFile=path.join(lockRoot,"owner.json");
  const lockText=JSON.stringify({pid:frame.pid,token:owner.token,acquiredAt:acquire.clocks[0]})+"\n";
  expected.set(lockRoot,{kind:"directory",mode:0o700});
  expected.set(lockFile,{kind:"file",mode:0o600,bytes:Buffer.byteLength(lockText),sha256:hash(lockText)});
  for(const[name,wanted]of expected){
    const value=actual.get(name);
    if(!value||value.kind!==wanted.kind||!Array.isArray(value.identity)||value.identity.length!==8
      ||value.identity[2]!==String(process.getuid())||(Number(value.identity[3])&0o777)!==wanted.mode
      ||value.kind==="file"&&(value.identity[4]!=="1"||value.identity[5]!==String(wanted.bytes)||value.sha256!==wanted.sha256))fail();
  }
  for(const[name,value]of actual){
    if(expected.has(name))continue;
    if(path.dirname(name)!==reference.original||!DATABASE_FILES.has(path.basename(name))||value.kind!=="file"
      ||value.identity?.[2]!==String(process.getuid())||value.identity?.[4]!=="1"||(Number(value.identity?.[3])&0o777)!==0o600)fail();
  }
  return Object.freeze({type:"ORIGINAL_SCOPED_PRE_RETENTION_FILES_MATCH_CONDITIONAL_ONLY",
    zeroDeletionPermission:false,executionAuthority:false,ownerContinuationAllowed:false,counted:false});
}

function retainFullAccountingProof(reference,frame,attempt,proofPath,proofBytes,install){
  const original=reference.original,runtime=reference.baseline.nativeContext.runtimeRoot;
  if(typeof proofPath!=="string"||path.dirname(proofPath)!==path.join(original,"pilot-anchor-renewal/capture-proofs")
    ||!/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(proofPath))
    ||typeof proofBytes!=="string"||Buffer.byteLength(proofBytes)>2048||new Map(reference.beforeFiles).has(proofPath))fail();
  const proof=JSON.parse(proofBytes);
  if(Object.keys(proof).sort().join()!=="accountingModule,campaign,installedAt,ledgerPath,maximumStarts,openingStarts,pid,schemaVersion,type"
    ||proof.schemaVersion!==1||proof.type!=="anchor-child-accounting-proof"||proof.pid!==frame.pid
    ||proof.accountingModule!==path.join(runtime,"lib/acquisition-grant-ledger.mjs")||proof.campaign!=="pilot-record-anchor-capture"
    ||proof.maximumStarts!==4||!Number.isSafeInteger(proof.openingStarts)||proof.openingStarts<1367
    ||!iso(proof.installedAt)||proof.installedAt>attempt.startedAt
    ||typeof proof.ledgerPath!=="string"||!path.isAbsolute(proof.ledgerPath))fail();
  const target=reference.root+proofPath.slice(original.length);
  if(install){
    if(reference.fullProof)fail();
    fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
    fs.writeFileSync(target,proofBytes,{flag:"wx",mode:0o600});reference.fullProof={proofPath,proofBytes};
  }else if(reference.fullProof?.proofPath!==proofPath||reference.fullProof?.proofBytes!==proofBytes
    ||fs.readFileSync(target,"utf8")!==proofBytes)fail();
}

/** Retained second-day input: only the original SCOPED comparison's private predicted SQL can seed it.
 * The private day owner must authenticate the current non-SQL namespace before passing its inventory.
 * The returned opaque handle grants no launch, signing, source or day ownership authority.
 */
export function prepareOriginalRetainedFullBaseline(input){
  if(arguments.length!==1)fail();return prepareRetainedFullBaseline(input,false);
}
export function prepareOriginalHistoricalRetainedFullBaseline(input){
  if(arguments.length!==1)fail();return prepareRetainedFullBaseline(input,true);
}
/** The initial compared FULL never registered a signed release or ran SCOPED. */
export async function prepareOriginalWindowZeroRetainedFullBaseline({comparison,files,witnessSnapshotRoot=null}){
  if(arguments.length!==1)fail();
  const {readOriginalFullComparedModel}=await import("./freshness-k1-full-prediction-connection.mjs");
  const original=readOriginalFullComparedModel(comparison);
  if(original.profile||!original.nativeContext.finiteHttps
    ||original.sqlModel.expected.tables.find(table=>table.name==="attempts")?.rows.length!==1)fail();
  const baseline=freeze({stateRoot:original.stateRoot,expectedSql:original.sqlModel.expected,
    nativeContext:original.nativeContext,appSnapshotCommit:original.appSnapshotCommit,
    discoveredSurfaceIds:original.sqlModel.recordedCommitPreview.arguments[1].discoveredSurfaceIds});
  return prepareReferenceNamespace({baseline,beforeFiles:copy(files),registration:null,kind:"RETAINED_FULL",witnessSnapshotRoot});
}
function prepareRetainedFullBaseline(input,historical){
  if(!input||typeof input!=="object"||types.isProxy(input)
    ||![Object.prototype,null].includes(Object.getPrototypeOf(input)))fail();
  const descriptors=Object.getOwnPropertyDescriptors(input),keys=Reflect.ownKeys(descriptors);
  if(keys.some(key=>typeof key!=="string")||keys.sort().join()!==(historical?"comparison,files,witnessSnapshotRoot":"comparison,files")
    ||Object.values(descriptors).some(d=>!d.enumerable||!Object.hasOwn(d,"value")))fail();
  const prior=comparedScopedModels.get(descriptors.comparison.value);if(!prior)fail();
  if(historical&&typeof descriptors.witnessSnapshotRoot.value!=="string")fail();
  const baseline=freeze({...prior.baseline,expectedSql:prior.expectedSql});
  return prepareReferenceNamespace({baseline,beforeFiles:copy(descriptors.files.value),
    registration:prior.registration,kind:"RETAINED_FULL",
    ...(historical?{witnessSnapshotRoot:copy(descriptors.witnessSnapshotRoot.value)}:{})});
}

/** Verify original finite FULL witnesses against prior private predicted SQL, then replay its prefix. */
export async function deriveOriginalRetainedFullPreRetentionReference(options){
  if(arguments.length!==1||!options||typeof options!=="object"||types.isProxy(options)
    ||![Object.prototype,null].includes(Object.getPrototypeOf(options)))fail();
  const d=Object.getOwnPropertyDescriptors(options),keys=Reflect.ownKeys(d);
  if(keys.some(k=>typeof k!=="string")||keys.sort().join()!=="frame,proofBytes,proofPath,ticket,witnessInput"
    ||Object.values(d).some(v=>!v.enumerable||!Object.hasOwn(v,"value")))fail();
  const reference=references.get(d.ticket.value);
  if(!reference||reference.kind!=="RETAINED_FULL"||reference.phase!=="PREPARED")fail();
  const frame=copy(d.frame.value),input=copy(d.witnessInput.value),baseline=reference.baseline;
  if(input.stateRoot!==reference.original||input.runtimeRoot!==baseline.nativeContext.runtimeRoot
    ||input.runtimeRootHash!==baseline.nativeContext.runtimeRootHash
    ||canonical(input.before)!==canonical(baseline.expectedSql)||canonical(input.trace)!==canonical(frame.trace)
    ||input.attemptId!==(frame.attemptId??frame.attempt?.attemptId)||input.provider.kind!=="ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS"
    ||canonical(input.provider.inputTrace)!==canonical(frame.inputTrace)||canonical(input.provider.prefix)!==canonical(frame.inputPrefix)
    ||canonical(input.officialHostTrustPolicy)!==canonical(baseline.nativeContext.policies.officialHostTrustPolicy)
    ||canonical(input.watcherTransportTrustPolicy)!==canonical(baseline.nativeContext.policies.watcherTransportTrustPolicy))fail();
  const witness=await verifyOriginalRetainedFullObservedWitnesses(input);
  retainFullAccountingProof(reference,frame,witness.verified.attempt,copy(d.proofPath.value),copy(d.proofBytes.value),true);
  return replayOriginalPreRetention(reference,frame,witness,true);
}

/** Read-only private model view for the original owner; cloned handles cannot read or launch it. */
export function readOriginalRetainedFullBaseline(ticket){
  const reference=references.get(ticket);
  if(arguments.length!==1||!reference||reference.kind!=="RETAINED_FULL"||reference.phase!=="PREPARED")fail();
  return freeze({stateRoot:reference.original,expectedSql:reference.baseline.expectedSql,
    nativeContext:reference.baseline.nativeContext,appSnapshotCommit:reference.baseline.appSnapshotCommit});
}
