// Read-only binding of the existing private current884 native-driver TEST context. No production or execution authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {copyOriginalFullSqlModelData as copy} from "../freshness-k1-full-sql-tail.mjs";
import {sha256Canonical} from "../catalog-maintenance-adapter-contracts.mjs";
import {verifyCurrent884AnchorArtifacts} from "./current884-anchor-fixture.mjs";
import {C339_RETAINED_TEST_SCENARIO,c339RetainedPhaseRoot,c339RetainedWitnessRoot,verifyC339RetainedTestCalendar} from "./c339-k2-retained-test-recovery.mjs";
import {RUNTIME_TEST_ROOT,RUNTIME_TEST_APPLICATION,RUNTIME_ANCHOR_ENTRY,current884AnchorEnvironment,current884AnchorNodeArgs} from "./current884-runtime-context.mjs";
const fail=()=>{throw new Error("K1_ORIGINAL_FULL_CONFIGURATION_REFUSED");};
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
const authenticatedConfigurations=new WeakSet(), authenticatedK2Configurations=new WeakSet();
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
/** Read-only recheck of an already bound source inventory, not Git state, context authentication or a permit. */
export function inspectCurrent884OriginalFullSourceClosure(options){
  const input=copy(options);if(arguments.length!==1||Object.keys(input).sort().join()!=="binding,directory")fail();
  const {directory,binding}=input,{digest,...body}=binding??{};
  if(typeof directory!=="string"||!path.isAbsolute(directory)||path.resolve(directory)!==directory||fs.realpathSync(directory)!==directory
    ||digest!==sha256Canonical(body)||!/^([a-f0-9]{40})$/.test(body.commit)||!/^([a-f0-9]{40})$/.test(body.tree)
    ||Object.keys(body).sort().join()!=="commit,files,tree"||!body.files||typeof body.files!=="object"||Array.isArray(body.files)||!Object.keys(body.files).length)fail();
  let files=0;
  for(const [name,pin]of Object.entries(body.files)){
    if(path.isAbsolute(name)||name.split("/").some(part=>["",".",".."].includes(part))||!pin
      ||Object.keys(pin).sort().join()!=="mode,sha256"||!["100644","100755"].includes(pin.mode)||!/^([a-f0-9]{64})$/.test(pin.sha256))fail();
    const target=path.join(directory,name),before=fs.lstatSync(target,{bigint:true});
    if(!before.isFile()||before.isSymbolicLink()||fs.realpathSync(target)!==target||Boolean(before.mode&0o100n)!==(pin.mode==="100755"))fail();
    const identity=s=>["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(k=>String(s[k]));
    const fd=fs.openSync(target,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
    try{const bytes=fs.readFileSync(fd);
      if(hash(bytes)!==pin.sha256||bytes.length!==Number(before.size)||JSON.stringify(identity(before))!==JSON.stringify(identity(fs.fstatSync(fd,{bigint:true})))
        ||JSON.stringify(identity(before))!==JSON.stringify(identity(fs.lstatSync(target,{bigint:true}))))fail();
    }finally{fs.closeSync(fd);} files++;
  }
  return Object.freeze({sourceFiles:files,sourceBytesExact:true,contextAuthenticated:false,executionAuthority:false,captureAllowed:false,counted:false});
}
/** Association check only. A loaded global alone never authenticates files, sources, FullBinding or an owner. */
export function assertCurrent884OriginalFullLoadedContext(context,contextDigest){
  if(arguments.length!==2)fail();
  const input=copy({context,contextDigest}),c=input.context;
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,Symbol.for("CatalystCash.current884.runtimeTest"));
  if(!descriptor||!Object.hasOwn(descriptor,"value"))fail();
  const loaded=copy(descriptor.value);
  if(!Object.isFrozen(descriptor.value)||!c||!loaded||loaded.role!=="native-driver"||typeof input.contextDigest!=="string"
    ||!/^([a-f0-9]{64})$/.test(input.contextDigest)||loaded.contextDigest!==input.contextDigest
    ||!c.tuple||!loaded.tuple||loaded.tuple.digest!==c.tuple.digest||sha256Canonical(loaded.tuple)!==sha256Canonical(c.tuple))fail();
  for(const key of ["root","applicationRoot","implementationRoot","candidateRoot"])
    if(typeof c[key]!=="string"||!path.isAbsolute(c[key])||loaded[key]!==c[key])fail();
}
/** Called only from original FullBinding preparation/rechecks. Ambient paths/global symbols by themselves are never accepted. */
export async function authenticateCurrent884OriginalFullConfiguration(options){
  if (arguments.length !== 1) fail();
  return authenticateFullConfiguration(options, false);
}

export async function authenticateCurrent884K2TestFullConfiguration(options) {
  if (arguments.length !== 1) fail();
  return authenticateFullConfiguration(options, true);
}

function authenticateFullConfiguration(options, k2) {
  const input = copy(options);
  if (Object.keys(input).sort().join() !== "config,descriptor") fail();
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
  assertCurrent884OriginalFullLoadedContext(c,contextDigest);
  const loaded = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  if (loaded.retainedPhase !== undefined) {
    if (!k2 || loaded.retainedPhase !== "SECOND") fail();
    c.retainedPhase = loaded.retainedPhase;
  }
  const phaseRoot = c339RetainedPhaseRoot(c);
  const args=current884AnchorNodeArgs(c,"native-driver");
  if(process.argv.length!==3||process.argv[1]!==path.join(RUNTIME_TEST_ROOT,RUNTIME_ANCHOR_ENTRY)||process.argv[2]!=="native-driver"
    ||JSON.stringify(process.execArgv)!==JSON.stringify(args.slice(0,3))||sha256Canonical(process.env)!==sha256Canonical(current884AnchorEnvironment(c,"native-driver")))fail();
  // The configured preload already authenticated this exact tuple before closing subprocesses.
  // Recheck its sealed source bytes directly; do not reopen Git execution in native-driver.
  const {digest:tupleDigest,...tuple}=c.tuple??{};
  if(tupleDigest!==sha256Canonical(tuple)||tuple.schemaVersion!==1||tuple.mode!=="LOCAL_SYNTHETIC_PREP"||tuple.enabled!==false
    ||tuple.transport!=="SYNTHETIC_ONLY"||tuple.runtimeAI!==0||tuple.application?.commit!==RUNTIME_TEST_APPLICATION
    ||tuple.application?.digest !== (k2
      ? "b277fa520674bb73b9af8e479b7abfa45bf2c314dec95a620dfceb91b2a14199"
      : "47c5c082d6a1c79cdd17e8b537c9b1f6b47fdf324d9b492a2f008148deb61b1f")) fail();
  inspectCurrent884OriginalFullSourceClosure({directory:c.applicationRoot,binding:tuple.application});
  inspectCurrent884OriginalFullSourceClosure({directory:RUNTIME_TEST_ROOT,binding:tuple.implementation});
  if(sha256Canonical(JSON.parse(fs.readFileSync(path.join(c.candidateRoot,"lib/local-maintenance-inputs.json"))))!==sha256Canonical(c.tuple))fail();
  const facts=verifyCurrent884AnchorArtifacts(c),a=c.anchor,d=facts.descriptor;
  const {descriptorSha256,...callerDescriptor}=input.descriptor;
  const descriptorFile=snapshot(a.descriptorFile,root),configFile=snapshot(a.configFile,root),pageTableFile=snapshot(a.pageTable,root);
  if(sha256Canonical(callerDescriptor)!==sha256Canonical(d)||descriptorSha256!==descriptorFile.sha256||input.config.configSha256!==configFile.sha256
    ||input.config.stateRoot!==a.stateRoot||input.config.ledgerPath!==a.ledgerPath
    || input.config.signingPath !== (k2 ? "K2_DELEGATED" : "K1_SUPERVISED") || input.config.activation !== "INACTIVE") fail();
  const delegationFiles = [];
  let k2HistoricalTestWitness = null;
  if (k2) {
    if (a.k2RetainedTestProfile === C339_RETAINED_TEST_SCENARIO && a.k2TestScenario === "SCOPED_REPORT") {
      const calendar = verifyC339RetainedTestCalendar(c.data.descriptor.retainedK2Calendar,c.data.descriptor.fixtureAt);
      if (c.retainedPhase !== "SECOND") k2HistoricalTestWitness = {calendar,root:c339RetainedWitnessRoot(root,a.stateRoot)};
    } else if (a.k2RetainedTestProfile !== undefined || c.data.descriptor.retainedK2Calendar !== undefined) fail();
    const sealed = JSON.parse(configFile.bytes);
    if (a.k2ObservedFullRegistration !== true || a.originalFullRegistrationTest !== true || a.connectedDay !== true
      || sealed.signingPath !== "K2_DELEGATED" || sealed.activation !== "INACTIVE"
      || sealed.delegation?.documentFile !== path.join(root, "c339-k2-owner", "delegation.json")
      || sealed.delegation?.roleKeysFile !== path.join(root, "c339-k2-owner", "role-keys.json")
      || sealed.revocation?.policyFile !== path.join(root, "c339-k2-owner", "issuance-policy.json")) fail();
    for (const file of [sealed.delegation.documentFile, sealed.delegation.roleKeysFile, sealed.revocation.policyFile]) {
      const artifact = snapshot(file, root);
      if (!a.artifacts.some(entry => entry.file === file && entry.sha256 === artifact.sha256)) fail();
      delegationFiles.push(artifact);
    }
  } else if (a.k2ObservedFullRegistration !== undefined) fail();
  const providerFile=path.join(RUNTIME_TEST_ROOT,"scripts/test-helpers/anchor-page-network.mjs"),providerHash=hash(fs.readFileSync(providerFile));
  if(providerHash!=="c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0"||c.tuple.implementation.files["scripts/test-helpers/anchor-page-network.mjs"]?.sha256!==providerHash)fail();
  const table=JSON.parse(pageTableFile.bytes),watcher=d.watcherEnvironment;
  const policies={watcherTransportTrustPolicy:{trustStorePath:watcher.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH,expectedTrustStoreHash:watcher.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256},
    officialHostTrustPolicy:{trustStorePath:watcher.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,expectedTrustStoreHash:watcher.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256}};
  const proofSpecFile=snapshot(d.proofSpec.file,root);
  if(proofSpecFile.sha256!==d.proofSpec.sha256)fail();
  const assembly={proofSpec:JSON.parse(proofSpecFile.bytes),guidance:d.guidance,stagingDirectory:d.anchors.stagingDirectory};
  const snapshots=[contextFile,descriptorFile,configFile,pageTableFile,proofSpecFile,...delegationFiles,snapshot(d.governedRelease.binding,root),
    ...Object.values(table).map(v=>snapshot(v.file,root)),...Object.values(policies).map(p=>snapshot(p.trustStorePath,root))];
  const files=snapshots.map(({bytes:unused,...rest})=>{void unused;return rest;});
  for(const s of files){const now=snapshot(s.file,root);if(now.sha256!==s.sha256||JSON.stringify(now.identity)!==JSON.stringify(s.identity))fail();}
  if(hash(fs.readFileSync(providerFile))!==providerHash)fail();
  const binding=freeze({type:k2 ? "C339_K2_ORIGINAL_FULL_CONFIGURATION_TEST_ONLY" : "CURRENT884_ORIGINAL_FULL_CONFIGURATION_BINDING_TEST_ONLY",contextFile:file,contextSha256:contextFile.sha256,contextDigest,
    ...(k2 ? { configSha256:configFile.sha256, scope:d.acceptance.scope, manifestDigest:a.manifestDigest,
      ...(a.k2TestScenario === "SCOPED_REPORT" ? { phaseBScopedTest: true } : {}),
      ...(c.retainedPhase === "SECOND" ? { retainedTestPhase: "SECOND", phaseRoot, governedMaxBundleAgeSeconds: 604800 } : {}),
      ...(k2HistoricalTestWitness ? { k2HistoricalTestWitness } : {}),
      selectionHash:a.selectionHash, sourceGroupsHash:a.sourceGroupsHash,
      releaseBindingHash:hash(fs.readFileSync(d.governedRelease.binding)) } : {}), stateRoot:a.stateRoot,runtimeRoot:a.runtimeRoot,runtimeRootHash:a.runtimeRootHash,appSnapshotCommit:d.appSnapshotCommit,policies,governedBundleRoot:d.governedRelease.bundle,governedReceiptPath:d.governedRelease.binding,
    provider:{sourceFile:providerFile,pageTablePath:a.pageTable,pageTableSha256:pageTableFile.sha256},assembly,files,executionAuthority:false,captureAllowed:false,counted:false});
  (k2 ? authenticatedK2Configurations : authenticatedConfigurations).add(binding);return binding;
}
/** Synchronous recheck of this module's privately authenticated configuration, never a caller permit. */
export function assertCurrent884OriginalFullConfigurationFiles(binding){
  assertAuthenticatedConfiguration(binding, authenticatedConfigurations);
}
export function assertCurrent884K2TestFullConfigurationFiles(binding) {
  assertAuthenticatedConfiguration(binding, authenticatedK2Configurations);
}
function assertAuthenticatedConfiguration(binding, authenticated) {
  if (!authenticated.has(binding)) fail();
  const root=path.dirname(binding.contextFile);
  for(const expected of binding.files){const now=snapshot(expected.file,root);
    if(now.sha256!==expected.sha256||JSON.stringify(now.identity)!==JSON.stringify(expected.identity))fail();}
  if(hash(fs.readFileSync(binding.provider.sourceFile))!=="c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0")fail();
}

