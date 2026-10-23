// Read-only binding of the existing private current884 native-driver TEST context. No production or execution authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {copyOriginalFullSqlModelData as copy} from "../freshness-k1-full-sql-tail.mjs";
import {sha256Canonical} from "../catalog-maintenance-adapter-contracts.mjs";
import {verifyExactTuple} from "../freshness-exact-tuple.mjs";
import {verifyCurrent884AnchorArtifacts} from "./current884-anchor-fixture.mjs";
import {RUNTIME_TEST_ROOT,RUNTIME_TEST_APPLICATION,RUNTIME_ANCHOR_ENTRY,current884AnchorEnvironment,current884AnchorNodeArgs} from "./current884-runtime-context.mjs";
const fail=()=>{throw new Error("K1_ORIGINAL_FULL_CONFIGURATION_REFUSED");};
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
const authenticatedConfigurations=new WeakSet();
const freeze=v=>{if(v&&typeof v==="object"){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
function snapshot(file,root){
  if(typeof file!=="string"||!path.isAbsolute(file)||path.resolve(file)!==file||!file.startsWith(root+path.sep)||fs.realpathSync(file)!==file)fail();
  const before=fs.lstatSync(file,{bigint:true});
  const fields=s=>["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(k=>String(s[k]));
  if(!before.isFile()||before.isSymbolicLink()||before.uid!==BigInt(process.getuid())||before.nlink!==1n||(before.mode&0o077n)||before.size>4n*1024n*1024n)fail();
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{const bytes=fs.readFileSync(fd);if(JSON.stringify(fields(before))!==JSON.stringify(fields(fs.fstatSync(fd,{bigint:true})))
    ||JSON.stringify(fields(before))!==JSON.stringify(fields(fs.lstatSync(file,{bigint:true})))||bytes.length!==Number(before.size))fail();
    return {file,sha256:hash(bytes),identity:fields(before),bytes};
  }finally{fs.closeSync(fd);}
}
/** Called only from original FullBinding preparation/rechecks. Ambient paths/global symbols by themselves are never accepted. */
export async function authenticateCurrent884OriginalFullConfiguration(options){
  const input=copy(options);if(arguments.length!==1||Object.keys(input).sort().join()!=="config,descriptor")fail();
  const file=process.env.CC_CURRENT884_RUNTIME_CONTEXT;
  if(process.env.NODE_OPTIONS||process.env.NODE_PATH||process.permission||process.env.CC_CURRENT884_ANCHOR_ROLE!=="native-driver"
    ||typeof file!=="string"||!path.isAbsolute(file)||path.basename(file)!=="runtime-context.json")fail();
  const root=path.dirname(file),stat=fs.lstatSync(root);
  if(!root.startsWith(fs.realpathSync(os.tmpdir())+path.sep)||!path.basename(root).startsWith("bounded-offline-current884-")||fs.realpathSync(root)!==root
    ||!stat.isDirectory()||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o700)fail();
  const contextFile=snapshot(file,root),{contextDigest,...c}=JSON.parse(contextFile.bytes);
  if(contextDigest!==sha256Canonical(c)||c.schemaVersion!==1||c.type!=="current884-runtime-child-test-context"||c.mode!=="OFFLINE_QUALIFICATION"
    ||c.operationalAuthorization!==false||c.authorizedStarts!==0||c.counted!==false||c.root!==root||c.implementationRoot!==RUNTIME_TEST_ROOT
    ||c.tuple?.application?.commit!==RUNTIME_TEST_APPLICATION||c.anchor?.originalFullTest!==true||c.anchor.originalStartupTest===true)fail();
  const args=current884AnchorNodeArgs(c,"native-driver");
  if(process.argv.length!==3||process.argv[1]!==path.join(RUNTIME_TEST_ROOT,RUNTIME_ANCHOR_ENTRY)||process.argv[2]!=="native-driver"
    ||JSON.stringify(process.execArgv)!==JSON.stringify(args.slice(0,3))||sha256Canonical(process.env)!==sha256Canonical(current884AnchorEnvironment(c,"native-driver")))fail();
  verifyExactTuple({tuple:c.tuple,applicationRoot:c.applicationRoot,implementationRoot:RUNTIME_TEST_ROOT,runtimeRoot:c.candidateRoot});
  const facts=verifyCurrent884AnchorArtifacts(c),a=c.anchor,d=facts.descriptor;
  const {descriptorSha256,...callerDescriptor}=input.descriptor;
  const descriptorFile=snapshot(a.descriptorFile,root),configFile=snapshot(a.configFile,root),pageTableFile=snapshot(a.pageTable,root);
  if(sha256Canonical(callerDescriptor)!==sha256Canonical(d)||descriptorSha256!==descriptorFile.sha256||input.config.configSha256!==configFile.sha256
    ||input.config.stateRoot!==a.stateRoot||input.config.ledgerPath!==a.ledgerPath||input.config.signingPath!=="K1_SUPERVISED"||input.config.activation!=="INACTIVE")fail();
  const providerFile=path.join(RUNTIME_TEST_ROOT,"scripts/test-helpers/anchor-page-network.mjs"),providerHash=hash(fs.readFileSync(providerFile));
  if(providerHash!=="c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0"||c.tuple.implementation.files["scripts/test-helpers/anchor-page-network.mjs"]?.sha256!==providerHash)fail();
  const table=JSON.parse(pageTableFile.bytes),watcher=d.watcherEnvironment;
  const policies={watcherTransportTrustPolicy:{trustStorePath:watcher.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH,expectedTrustStoreHash:watcher.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256},
    officialHostTrustPolicy:{trustStorePath:watcher.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,expectedTrustStoreHash:watcher.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256}};
  const snapshots=[contextFile,descriptorFile,configFile,pageTableFile,snapshot(d.governedRelease.binding,root),
    ...Object.values(table).map(v=>snapshot(v.file,root)),...Object.values(policies).map(p=>snapshot(p.trustStorePath,root))];
  const files=snapshots.map(({bytes:unused,...rest})=>{void unused;return rest;});
  for(const s of files){const now=snapshot(s.file,root);if(now.sha256!==s.sha256||JSON.stringify(now.identity)!==JSON.stringify(s.identity))fail();}
  if(hash(fs.readFileSync(providerFile))!==providerHash)fail();
  const binding=freeze({type:"CURRENT884_ORIGINAL_FULL_CONFIGURATION_BINDING_TEST_ONLY",contextFile:file,contextSha256:contextFile.sha256,contextDigest,
    stateRoot:a.stateRoot,runtimeRoot:a.runtimeRoot,appSnapshotCommit:d.appSnapshotCommit,policies,governedBundleRoot:d.governedRelease.bundle,governedReceiptPath:d.governedRelease.binding,
    provider:{sourceFile:providerFile,pageTablePath:a.pageTable,pageTableSha256:pageTableFile.sha256},files,executionAuthority:false,captureAllowed:false,counted:false});
  authenticatedConfigurations.add(binding);return binding;
}
/** Synchronous recheck of this module's privately authenticated configuration, never a caller permit. */
export function assertCurrent884OriginalFullConfigurationFiles(binding){
  if(!authenticatedConfigurations.has(binding))fail();
  const root=path.dirname(binding.contextFile);
  for(const expected of binding.files){const now=snapshot(expected.file,root);
    if(now.sha256!==expected.sha256||JSON.stringify(now.identity)!==JSON.stringify(expected.identity))fail();}
  if(hash(fs.readFileSync(binding.provider.sourceFile))!=="c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0")fail();
}

