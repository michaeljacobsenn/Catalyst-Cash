// Closed first-FULL TEST file-transition comparison. Conditional input mechanics, never a provenance or owner-authority gate.
import crypto from "node:crypto";
import path from "node:path";
import zlib from "node:zlib";
import { types } from "node:util";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
import { copyOriginalFullSqlModelData as copy, compareOriginalFullSqlTail } from "./freshness-k1-full-sql-tail.mjs";
const fail=()=>{throw new Error("K1_FULL_FILES_REFUSED");};
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
const equal=(a,b)=>canonical(a)===canonical(b);
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&equal(Object.keys(v).sort(),[...keys].sort());
const sameIdentity=(a,b,n)=>equal(a.identity.slice(0,n),b.identity.slice(0,n));
function inputs(options){
  if(!options||typeof options!=="object"||types.isProxy(options)||![Object.prototype,null].includes(Object.getPrototypeOf(options)))fail();
  const d=Object.getOwnPropertyDescriptors(options),keys=Reflect.ownKeys(d);
  if(!equal(keys.sort(),["tailModel","actualSql","before","after","stateRoot","attemptId","artifactBytes","observations","objects","proofPath","proofBytes"].sort())
    ||keys.some(k=>!d[k].enumerable||!Object.hasOwn(d[k],"value")))fail();
  const model=d.tailModel.value,data=copy(Object.fromEntries(keys.filter(k=>k!=="tailModel").map(k=>[k,d[k].value])));
  // This exact real-model comparison MUST precede every physical database-file allowance below.
  compareOriginalFullSqlTail(model,data.actualSql);
  return data;
}
function entry(v,kind,uid,mode){
  if(!exact(v,kind==="file"?["kind","identity","sha256"]:["kind","identity"])||v.kind!==kind
    ||!Array.isArray(v.identity)||v.identity.length!==8||v.identity.some(s=>typeof s!=="string"||!/^(?:0|[1-9][0-9]*)$/.test(s))
    ||v.identity[2]!==uid||BigInt(v.identity[3])!==BigInt((kind==="file"?0o100000:0o40000)+mode)
    ||kind==="file"&&(v.identity[4]!=="1"||typeof v.sha256!=="string"||!/^[a-f0-9]{64}$/.test(v.sha256)))fail();
}
function inventory(value,root){
  if(!Array.isArray(value)||value.length<2||value.length>20000||value.some(r=>!Array.isArray(r)||r.length!==2||typeof r[0]!=="string"
    ||path.resolve(r[0])!==r[0]||r[0]!==root&&!r[0].startsWith(root+path.sep))||new Set(value.map(r=>r[0])).size!==value.length)fail();
  return new Map(value);
}
/** All rows/schema/pragmas must match the real SQL-tail model; only then may the same closed DB inode have different physical bytes. */
export function assertOriginalFullFiles(options){
  const input=inputs(options),{stateRoot:root,attemptId:id,artifactBytes,observations,objects,proofPath,proofBytes}=input;
  if(typeof root!=="string"||!path.isAbsolute(root)||path.resolve(root)!==root||root===path.parse(root).root
    ||typeof id!=="string"||!/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
    ||typeof proofPath!=="string"||path.dirname(proofPath)!==path.join(root,"pilot-anchor-renewal/capture-proofs")
    ||!/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(proofPath))||typeof proofBytes!=="string"||Buffer.byteLength(proofBytes)>2048
    ||!exact(artifactBytes,["artifacts","cacheText","latestText","heartbeatText"])||!Array.isArray(artifactBytes.artifacts)||artifactBytes.artifacts.length!==8
    ||new Set(artifactBytes.artifacts.map(a=>a.name)).size!==8||!Array.isArray(observations)||observations.length!==2||!Array.isArray(objects)||objects.length!==6)fail();
  const before=inventory(input.before,root),after=inventory(input.after,root),priorRoot=before.get(root),uid=priorRoot?.identity?.[2];
  entry(priorRoot,"directory",uid,0o700);
  const database=path.join(root,"catalog-control.sqlite"),originalDb=before.get(database),finalDb=after.get(database);
  entry(originalDb,"file",uid,0o600);entry(finalDb,"file",uid,0o600);
  if(!sameIdentity(originalDb,finalDb,5)||before.has(proofPath))fail();
  for(const suffix of ["-wal","-shm","-journal"])if(before.has(database+suffix)||after.has(database+suffix))fail();
  for(const file of new Set([...before.keys(),...after.keys()]))if(file===path.join(root,".run-lock")||file.startsWith(path.join(root,".run-lock")+path.sep))fail();
  const expected=new Map(before),added=new Map(),newDirs=new Map(),touched=new Set([root,path.join(root,"artifacts/inflight")]);
  const addDir=(folder,mode)=>{if(newDirs.has(folder)&&newDirs.get(folder)!==mode)fail();newDirs.set(folder,mode);};
  const addFile=(file,bytes,mode)=>{
    const descriptor={sha256:hash(bytes),size:String(bytes.length),mode};
    if(added.has(file)&&!equal(added.get(file),descriptor))fail();added.set(file,descriptor);
  };
  const namespace=path.join(root,"artifacts/attempts",id);
  if(before.has(namespace))fail();addDir(namespace,0o550);
  const decode=c=>c[0]==="text"?Buffer.from(c[1],"hex").toString("utf8"):c[0]==="integer"?Number(c[1]):null;
  const sqlRows=name=>{const t=input.actualSql.tables.find(t=>t.name===name);return t.rows.map(([,cells])=>Object.fromEntries(t.columns.map((c,i)=>[c.name,decode(cells[i])])));};
  const artifactRows=sqlRows("artifacts");
  if(artifactRows.length!==8||artifactRows.some(r=>r.attempt_id!==id||r.published_path!==path.join(namespace,r.name)))fail();
  for(const a of artifactBytes.artifacts){
    if(!exact(a,["name","text"])||typeof a.name!=="string"||!/^[a-z0-9][a-z0-9.-]{0,124}$/.test(a.name)||typeof a.text!=="string")fail();
    const rows=artifactRows.filter(r=>r.name===a.name),bytes=Buffer.from(a.text);
    if(rows.length!==1||rows[0].sha256!==hash(bytes)||rows[0].byte_length!==bytes.length)fail();
    addFile(path.join(namespace,a.name),bytes,0o440);
  }
  for(const [relative,text]of [["transport/conditional-cache-v19.1.json",artifactBytes.cacheText],["artifacts/latest-complete.json",artifactBytes.latestText],["artifacts/heartbeat.json",artifactBytes.heartbeatText]]){
    if(typeof text!=="string"||!text.endsWith("\n"))fail();const file=path.join(root,relative);if(before.has(file))fail();addFile(file,Buffer.from(text),0o600);
  }
  addDir(path.join(root,"transport"),0o700);addDir(path.join(root,"untrusted/attempts"),0o700);addDir(path.join(root,"untrusted/attempts",id),0o700);
  const wantedObjects=new Set(),objectLengths=new Map();
  if(sqlRows("observations").filter(r=>r.attempt_id===id).length!==2||new Set(observations.map(v=>v.observation?.sourceId)).size!==2)fail();
  for(const v of observations){
    const o=v.observation,documents=o?.evidence?.documents;
    if(!o||typeof o.sourceId!=="string"||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(o.sourceId)||!Array.isArray(documents)||documents.length!==1)fail();
    const observationId=id+":"+o.sourceId,stored=sqlRows("observations").filter(r=>r.observation_id===observationId&&r.attempt_id===id);
    if(stored.length!==1||stored[0].source_id!==o.sourceId||stored[0].status!==o.status||stored[0].observed_hash!==o.observedHash
      ||stored[0].observed_at!==o.observedAt||stored[0].evidence_json!==canonical(o.evidence)
      ||stored[0].capture_metadata_hash!==v.metadataHash||stored[0].capture_metadata_path!==v.metadataRelativePath)fail();
    const document=documents[0],storedDocuments=sqlRows("observation_documents").filter(r=>r.observation_id===observationId);
    const durableDocument={observation_id:observationId,ordinal:0,role:document.role,capture_phase:document.phase,content_hash:document.contentHash,
      object_hash:document.objectHash,byte_length:document.byteLength,retrieved_at:document.retrievedAt,selector_ref:document.selectorRef};
    if(storedDocuments.length!==1||!equal(storedDocuments[0],durableDocument))fail();
    const provenance=sqlRows("observation_transport_provenance").filter(r=>r.observation_id===observationId);
    if(provenance.length!==1||provenance[0].ordinal!==0||provenance[0].capture_kind!==document.captureKind
      ||provenance[0].raw_content_hash!==document.rawContentHash||provenance[0].raw_object_hash!==document.rawObjectHash||provenance[0].raw_byte_length!==document.rawByteLength
      ||provenance[0].receipt_content_hash!==document.receiptContentHash||provenance[0].receipt_object_hash!==document.receiptObjectHash||provenance[0].receipt_byte_length!==document.receiptByteLength
      ||provenance[0].extract_algorithm!==document.extractAlgorithm||provenance[0].extract_contract_hash!==document.extractContractHash
      ||provenance[0].receipt_canonical_hash!==document.receiptCanonicalHash||provenance[0].receipt_schema_hash!==document.receiptSchemaHash
      ||provenance[0].signer_fingerprint!==document.signerFingerprint||provenance[0].trust_store_canonical_hash!==document.trustStoreCanonicalHash
      ||provenance[0].automatic_binding_eligible!==0||document.automaticBindingEligible!==false||provenance[0].provenance_debt_reason!==document.provenanceDebtReason)fail();
    for(const [reference,prefix]of [[v.extract,""],[v.raw,"raw"],[v.receipt,"receipt"]]){
      const key=name=>prefix?prefix+name[0].toUpperCase()+name.slice(1):name;
      const captured=sqlRows("capture_objects").filter(r=>r.object_hash===reference.objectHash);
      if(reference.contentHash!==document[key("contentHash")]||reference.objectHash!==document[key("objectHash")]||reference.byteLength!==document[key("byteLength")]
        ||captured.length!==1||captured[0].content_hash!==reference.contentHash||captured[0].byte_length!==reference.byteLength
        ||captured[0].relative_path!=="untrusted/objects/"+reference.objectHash+".gz")fail();
      objectLengths.set(reference.objectHash,reference.byteLength);
    }
    const metadata={schemaVersion:4,trustClass:"WATCHER_TRANSPORT_EVIDENCE",attemptId:id,sourceId:o.sourceId,captures:documents};
    const text=canonical(metadata),metadataHash=hash(text),relative="untrusted/attempts/"+id+"/"+o.sourceId+"."+metadataHash+".json";
    if(metadataHash!==v.metadataHash||relative!==v.metadataRelativePath)fail();addFile(path.join(root,relative),Buffer.from(text+"\n"),0o400);
    for(const object of [v.raw,v.extract,v.receipt]){if(!object||typeof object.contentHash!=="string"||object.contentHash!==object.objectHash||!/^[a-f0-9]{64}$/.test(object.objectHash))fail();wantedObjects.add(object.objectHash);}
  }
  if(wantedObjects.size!==6||new Set(objects.map(o=>o.contentHash)).size!==6)fail();
  for(const object of objects){
    if(!exact(object,["contentHash","bytesBase64"])||!wantedObjects.has(object.contentHash)||typeof object.bytesBase64!=="string")fail();
    const bytes=Buffer.from(object.bytesBase64,"base64");if(bytes.toString("base64")!==object.bytesBase64||hash(bytes)!==object.contentHash||bytes.length!==objectLengths.get(object.contentHash))fail();
    addFile(path.join(root,"untrusted/objects",object.contentHash+".gz"),zlib.gzipSync(bytes),0o400);
  }
  addDir(path.dirname(proofPath),0o700);addFile(proofPath,Buffer.from(proofBytes),0o600);
  for(const [folder,mode]of newDirs){
    const current=after.get(folder),prior=before.get(folder);entry(current,"directory",uid,mode);
    if(prior){entry(prior,"directory",uid,mode);if(!sameIdentity(prior,current,4))fail();}else{expected.set(folder,current);touched.add(path.dirname(folder));}
  }
  for(const [file,descriptor]of added){
    const current=after.get(file),prior=before.get(file);entry(current,"file",uid,descriptor.mode);
    if(current.sha256!==descriptor.sha256||current.identity[5]!==descriptor.size)fail();
    if(prior){if(!equal(prior,current))fail();}else{expected.set(file,current);touched.add(path.dirname(file));}
  }
  for(const folder of touched){
    const current=after.get(folder),prior=expected.get(folder);entry(current,"directory",uid,newDirs.get(folder)??0o700);
    if(!prior||!sameIdentity(prior,current,4))fail();expected.set(folder,current);
  }
  expected.set(database,finalDb);
  const ordered=m=>[...m].sort(([a],[b])=>a<b?-1:a>b?1:0);
  if(!equal(ordered(expected),ordered(after)))fail();
  return Object.freeze({type:"ORIGINAL_FULL_CONDITIONAL_SQL_AND_FILE_TRANSITION_MATCH_TEST_ONLY",comparedTables:23,fileInventoryExact:true,
    completeSqlAndFiles:false,inputProvenanceQualified:false,zeroPruningQualified:false,ownerContinuationAllowed:false,executionAuthority:false,captureAllowed:false,counted:false});
}
