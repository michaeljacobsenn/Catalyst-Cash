// Explicit C217 TEST-only single-authority setup. No actual ledger, production key or network authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {sha256Canonical} from "../catalog-maintenance-adapter-contracts.mjs";
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
export async function prepareC217SingleAuthorityTestData(c, { policyOnly = false } = {}){
  // The existing TEST data hook must precede policy/capacity imports; never cache live expired capacity as fixture data.
  const {buildA6AuthorityCore,createA6RolePacket,assembleA6AuthorityRequest}=await import("../a6-authority-issuance.mjs");
  const {initializeA6AuthorityRevocationFloor}=await import("../a6-authority-revocation-floor.mjs");
  const {signTestStandingPolicy}=await import("./a6-standing-test-signer.mjs");
  const {signCatalogEnvelope}=await import("../../shared/catalogEnvelopeSignature.js");
  const root=c.root,a=c.anchor,pilot=JSON.parse(fs.readFileSync(a.manifestFile));
  if(!(c.currentFinite ? root.split(path.sep).some(x=>x.startsWith("bounded-offline-")) : path.basename(root).startsWith("bounded-offline-current884-"))||fs.realpathSync(process.env.HOME)!==root||c.operationalAuthorization!==false
    ||c.authorizedStarts!==0||c.counted!==false||!a.scopedOwner)throw Error("C217_TEST_SCOPE_REQUIRED");
  const native=await import(pathToFileURL(path.join(a.runtimeRoot,"lib/authenticated-role-tooling.mjs")).href);
  const trustPolicy={trustStorePath:a.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,
    expectedTrustStoreHash:a.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256};
  const contexts=Object.fromEntries(["reviewer","judge"].map(role=>[role,native.loadOfficialHostSigningContext({
    role,credentialPath:path.join(a.trustDirectory,"official-host-"+role+"-signing-credential.json"),trustPolicy,stateRoot:a.stateRoot})]));
  const transport=JSON.parse(fs.readFileSync(a.watcherEnvironment.CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH));
  const roles={appSignerKeyId:"catalog-p256-2026-07-30",reviewerPrincipalId:contexts.reviewer.trustedKey.principalId,
    judgePrincipalId:contexts.judge.trustedKey.principalId,revocationAuthorityId:"test-c217-revocation",watcherPrincipalId:transport.principalId};
  const prefix=fs.readFileSync(a.ledgerPath),starts=prefix.toString("utf8").trim().split("\n").length;
  const finiteWindow = c.currentFinite?.records.find(row => row.schemaVersion === 15 && row.windowIndex === 0);
  const capacities = c.currentFinite ? await import("../../shared/a6FreshnessCapacity.js") : null;
  const c341Window = capacities?.isC341FinitePilotWindow(finiteWindow) === true;
  const baseline = c.currentFinite?.firstDayOnBootstrap || c341Window ? finiteWindow : null;
  const capacity = c341Window ? capacities.a6C341FiniteCapacity(finiteWindow.sourceBasis)
    : capacities?.A6_C265_FINITE_CAPACITY ?? c.data.descriptor.testCapacity;
  const releaseBindingHash=sha(fs.readFileSync(JSON.parse(fs.readFileSync(a.descriptorFile)).governedRelease.binding));
  const descriptor=JSON.parse(fs.readFileSync(a.descriptorFile)),config=JSON.parse(fs.readFileSync(a.configFile));
  const allocation={schemaVersion:c.currentFinite?6:3,type:"a6-pilot-start-allocation",allocationId:"test-c217-single-authority",
    appSnapshotCommit:c.tuple.application.commit,manifestDigest:a.manifestDigest,runtimeRootHash:c.productionRuntimeRootHash,
    selectionHash:a.selectionHash,sourceGroupsHash:sha256Canonical(pilot.sourceGroups),releaseBindingHash,
    ledgerPath:c.currentFinite?capacity.ledgerPath:a.ledgerPath,ledgerPrefixSha256:sha(prefix),ledgerPrefixRecords:starts,ledgerPrefixStarts:starts,
    globalConsumedStarts:starts,pilotConsumedStarts:0,groupConsumedStarts:[0,0],futurePilotStarts:4,futureGroupStarts:[2,2],
    choiceARemainingStarts:1250-starts-103,reserveStarts:31,globalCeiling:1250,capacity};
  if(c.currentFinite) Object.assign(allocation, {futurePilotStarts:20,futureGroupStarts:[10,10],
    choiceARemainingStarts:capacity.globalCeiling-capacity.baselineStarts-capacity.programmeStarts-capacity.reserveStarts,
    globalCeiling:capacity.globalCeiling,acquisitionWindow:finiteWindow});
  if (baseline) Object.assign(allocation, { ledgerPrefixSha256: baseline.baselineSha256, ledgerPrefixRecords: baseline.baselineLines,
    ledgerPrefixStarts: baseline.baselineStarts, globalConsumedStarts: baseline.baselineStarts });
  const policy={schemaVersion:2,type:"a6-bounded-pilot-issuance-policy",scope:pilot.preparationQualification.pilotScope,
    appSnapshotCommit:c.tuple.application.commit,manifestDigest:a.manifestDigest,runtimeRootHash:c.productionRuntimeRootHash,
    selectionHash:a.selectionHash,sourceGroupsHash:allocation.sourceGroupsHash,releaseBindingHash,
    releaseBindingReceiptCanonicalHash:sha256Canonical(JSON.parse(fs.readFileSync(descriptor.governedRelease.binding))),
    watcherTrustHash:a.watcherEnvironment.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256,watcherPrincipalId:transport.principalId,
    ledgerPath:a.ledgerPath,stateRoot:a.stateRoot,releaseBundle:descriptor.governedRelease.bundle,
    releaseBinding:descriptor.governedRelease.binding,roles,watcherEnvironment:a.watcherEnvironment,allocation,
    roleKeys:Object.fromEntries(Object.entries(contexts).map(([role,ctx])=>[role,{
      credentialId:ctx.trustedKey.credentialId,principalId:ctx.trustedKey.principalId,
      publicKeySpkiBase64:ctx.trustedKey.publicKey.export({format:"der",type:"spki"}).toString("base64"),
      trustStoreSha256:ctx.trustStore.canonicalHash,validFrom:new Date(ctx.trustedKey.validFromMs).toISOString(),
      validUntil:new Date(ctx.trustedKey.validUntilMs).toISOString()}])),
    standingPolicy:{pending:true},budget:{baselineStarts:starts,choiceARemainingStarts:1250-starts-103,
      globalCeiling:1250,pilotMaxStarts:4,sourceGroupMaxStarts:2,reserveStarts:31},
    validity:{authorityMaxSeconds:3600,clockSkewSeconds:300,judgeMaxSeconds:1800,reviewerMaxSeconds:3600}};
  if(c.currentFinite) Object.assign(policy.budget, {choiceARemainingStarts:allocation.choiceARemainingStarts,
    globalCeiling:capacity.globalCeiling,pilotMaxStarts:20,sourceGroupMaxStarts:10});
  if (baseline) policy.budget.baselineStarts = baseline.baselineStarts;
  // The Worker-only fixture validates the real policy shape. Its ledger locator is metadata
  // for that route. The kernel-denied capture still reads and writes only the disposable ledger.
  if (policyOnly && c.currentFinite) policy.ledgerPath = allocation.ledgerPath;
  const now=new Date();
  policy.standingPolicy=await signTestStandingPolicy(policy,{now,owner:config.ownerPrincipalId,
    windowStart:c.currentFinite?new Date(Date.now()-60000).toISOString():capacity.effectiveFrom,
    windowEnd:c.currentFinite?new Date(Date.now()+(c.currentFinite.canonicalSecondDay?7*86400000:3600000)).toISOString():capacity.expiresAt,
    maxRenewals:c.currentFinite?.canonicalSecondDay?8:1});
  if (policyOnly) return { policy };
  const core=buildA6AuthorityCore(policy,{now});
  const reviewerPacket=await createA6RolePacket({policy,authorityCore:core,role:"reviewer",context:contexts.reviewer,now});
  const judgePacket=await createA6RolePacket({policy,authorityCore:core,role:"judge",context:contexts.judge,reviewerPacket,now});
  const unsigned=await assembleA6AuthorityRequest({policy,authorityCore:core,reviewerPacket,judgePacket,now});
  const secret=fs.readFileSync(path.join(root,"scoped-admission-test-key.der"));
  const publicPin=crypto.createPublicKey(crypto.createPrivateKey({key:secret,format:"der",type:"pkcs8"})).export({format:"der",type:"spki"}).toString("base64url");
  if(publicPin!==a.scopedOwner.admissionKeys[roles.appSignerKeyId])throw Error("C217_TEST_SIGNER_REFUSED");
  const authority=await signCatalogEnvelope(unsigned,{keyId:roles.appSignerKeyId,privateKeyPkcs8:secret.toString("base64url")});
  if(authority.mode!=="SUPERVISED"||authority.stateRoot!==a.stateRoot)throw Error("C217_A_EQUALS_E_REQUIRED");
  await initializeA6AuthorityRevocationFloor({root:path.join(a.stateRoot,"a6-authority-revocations"),authority});
  const authorityDirectory=path.join(root,".config/catalystcash/catalog-control-v19-identities");
  fs.mkdirSync(authorityDirectory,{recursive:true,mode:0o700});
  const files={authorityFile:path.join(authorityDirectory,"bounded-pilot-authorization.json"),policyFile:path.join(root,"c217-single-policy.json")};
  for(const[file,value]of[[files.authorityFile,authority],[files.policyFile,policy]])fs.writeFileSync(file,JSON.stringify(value),{flag:"wx",mode:0o600});
  if(c.currentFinite) fs.writeFileSync(path.join(root,"authority.json"),JSON.stringify(authority),{mode:0o600,flag:"wx"});
  // Admit the generated TEST stage before FULL appends its separately authenticated ledger suffix.
  // The default TEST reconstructor remains strict; dispatch rechecks these sealed inputs and both runtimes.
  const selector=c.currentFinite?null:await import(pathToFileURL(path.join(c.implementationRoot,"scripts/disposable-option-b-protected-selection.mjs")).href);
  const selectedStage=c.currentFinite?c.currentFinite.selectedStage:await selector.verifyExecutableSelection(a.stageDirectory);
  const stagePins=Object.fromEntries([selectedStage.manifestFile,...(c.currentFinite?[]:["selection.json","candidate-metadata.json","prior-full.plist","bounded-disabled.plist"]
    .map(name=>path.join(a.stageDirectory,name)))].map(file=>{
      const stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.uid!==process.getuid()||fs.realpathSync(file)!==file)
        throw Error("C217_TEST_STAGE_FILE_REQUIRED");
      return [file,{sha256:sha(fs.readFileSync(file)),mode:stat.mode,dev:stat.dev,ino:stat.ino}];
    }));
  const controlRoot=descriptor.scopedRun.selectionRoot;
  fs.mkdirSync(controlRoot,{mode:0o700});
  const workspace=fs.realpathSync(path.join(c.implementationRoot));
  const maintenanceRoot=fs.mkdtempSync(path.join(workspace,".tmp-c217-scoped-"));fs.chmodSync(maintenanceRoot,0o700);
  const {initializeCalendar}=await import("../freshness-calendar-owner.mjs");
  const {initializeScopedOccurrenceState}=await import("../freshness-scoped-occurrence.mjs");
  const {initializeOutbox}=await import("../freshness-notification-outbox.mjs");
  if(config.ownerEpoch!==1)throw Error("C217_TEST_INITIAL_OWNER_REQUIRED");
  initializeCalendar(maintenanceRoot,{owner:config.ownerPrincipalId,now:now.toISOString()});
  initializeScopedOccurrenceState(maintenanceRoot,{owner:config.ownerPrincipalId,now:now.toISOString()});
  initializeOutbox(maintenanceRoot,config.ownerPrincipalId);
  const credentials=path.join(process.env.HOME,".config/catalystcash/freshness");fs.mkdirSync(credentials,{recursive:true,mode:0o700});
  const reportFile=path.join(credentials,"c217-report"),statusFile=path.join(credentials,"c217-status");
  fs.writeFileSync(reportFile,"fixture-".repeat(8)+"\n",{flag:"wx",mode:0o400});
  fs.writeFileSync(statusFile,"c217-status-".repeat(5)+"\n",{flag:"wx",mode:0o400});
  const scopedConfig={schemaVersion:2,type:"production-scoped-run",maintenanceRoot,owner:config.ownerPrincipalId,epoch:config.ownerEpoch,
    policyFile:files.policyFile,nativeReleaseDirectory:descriptor.anchors.currentDirectory,endpoint:"https://api.catalystcash.test",
    reportCredentialRef:"file:"+reportFile,statusCredentialRef:"file:"+statusFile,timeoutMs:5000};
  fs.writeFileSync(path.join(controlRoot,"scoped-run.json"),JSON.stringify(scopedConfig),{flag:"wx",mode:0o600});
  return {...files,publicPin,selectedStage,stagePins,openingStarts:starts,dataSha256:sha256Canonical(c.data),owner:config.ownerPrincipalId,ownerEpoch:config.ownerEpoch,maintenanceRoot,
    authoritySha256:sha(Buffer.from(JSON.stringify(authority))),executionEqualsAdmission:true,
    qualification:"EXPLICIT_TEST_PROVISION_AND_KEYS_ONLY_NO_PRODUCTION_ADOPTION"};
}

/** Same TEST policy, a newly signed epoch and append-only native floor; no new grant or reset. */
export async function renewC217RetainedTestAuthority(f){
  const c=f.context,a=c.anchor,data=f.c217;
  if(!c.currentFinite?.canonicalSecondDay||c.operationalAuthorization!==false||c.counted!==false)
    throw Error("C292_EXPLICIT_RETAINED_TEST_REQUIRED");
  const policy=JSON.parse(fs.readFileSync(data.policyFile)),prior=JSON.parse(fs.readFileSync(data.authorityFile));
  const issuance=await import("../a6-authority-issuance.mjs"),floorApi=await import("../a6-authority-revocation-floor.mjs");
  const {a6UnsignedAuthorityHash}=await import("../../shared/a6AuthorityRevocation.js");
  const {signCatalogEnvelope}=await import("../../shared/catalogEnvelopeSignature.js");
  const native=await import(pathToFileURL(path.join(a.runtimeRoot,"lib/authenticated-role-tooling.mjs")).href);
  const now=new Date(),core=issuance.buildA6AuthorityCore(policy,{now,authorityEpoch:prior.authorityEpoch+1,
    predecessorUnsignedAuthorityHash:await a6UnsignedAuthorityHash(prior)});
  const contexts=Object.fromEntries(["reviewer","judge"].map(role=>[role,native.loadOfficialHostSigningContext({role,
    credentialPath:path.join(a.trustDirectory,"official-host-"+role+"-signing-credential.json"),
    trustPolicy:{trustStorePath:a.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,
      expectedTrustStoreHash:a.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256},stateRoot:a.stateRoot})]));
  const reviewerPacket=await issuance.createA6RolePacket({policy,authorityCore:core,role:"reviewer",context:contexts.reviewer,now});
  const judgePacket=await issuance.createA6RolePacket({policy,authorityCore:core,role:"judge",context:contexts.judge,reviewerPacket,now});
  const unsigned=await issuance.assembleA6AuthorityRequest({policy,authorityCore:core,reviewerPacket,judgePacket,now});
  const privateKeyPkcs8=fs.readFileSync(path.join(c.root,"scoped-admission-test-key.der")).toString("base64url");
  const successor=await signCatalogEnvelope(unsigned,{keyId:policy.roles.appSignerKeyId,privateKeyPkcs8});
  const pinnedKeys={[policy.roles.appSignerKeyId]:data.publicPin},root=path.join(a.stateRoot,"a6-authority-revocations");
  const floor=await floorApi.loadA6AuthorityRevocationFloor({root,policy,now,pinnedKeys});
  const request=await issuance.buildA6AuthorityControlRequest({policy,authority:prior,floor,action:"SUPERSEDE",successorAuthority:successor,now,pinnedKeys});
  const control=await signCatalogEnvelope(request,{keyId:policy.roles.appSignerKeyId,privateKeyPkcs8});
  await floorApi.applyA6AuthorityControl({root,policy,control,now,pinnedKeys});
  for(const file of[data.authorityFile,path.join(c.root,"authority.json")]){
    fs.renameSync(file,file+".preserved-epoch-"+prior.authorityEpoch);
    fs.writeFileSync(file,JSON.stringify(successor),{flag:"wx",mode:0o600});
  }
  return {...data,openingStarts:fs.readFileSync(a.ledgerPath,"utf8").trim().split("\n").length,
    authoritySha256:sha(Buffer.from(JSON.stringify(successor))),priorAuthorityId:prior.authorityId,authorityEpoch:successor.authorityEpoch};
}

// Only the explicit copied TEST bootstrap uses this retained overlay. The original owner
// separately verifies the FULL ledger and native/SQL association before it can dispatch.
export async function readC217RetainedScopedTestData(f){
  const c=f.context,file=path.join(c.root,"c217-test-full-ledger-boundary.json"),stat=fs.lstatSync(file);
  if(f.fault!=="SCOPED_OBSERVATION"||c.operationalAuthorization!==false||c.counted!==false
    ||!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.uid!==process.getuid()
    ||(stat.mode&0o777)!==0o600||fs.realpathSync(file)!==file)throw Error("C217_TEST_FULL_BOUNDARY_REQUIRED");
  const b=JSON.parse(fs.readFileSync(file));
  if(Object.keys(b).sort().join()!=="contextDigest,dataSha256,fixtureAt,fullAttemptMarker,fullClosingStarts,fullPrefixSha256,openingStarts,root,sourceCommit"
    ||b.root!==c.root||b.contextDigest!==c.contextDigest||b.sourceCommit!==c.tuple.implementation.commit
    ||b.fixtureAt!==c.data.descriptor.fixtureAt||b.dataSha256!==sha256Canonical(c.data)
    ||b.fullClosingStarts!==b.openingStarts+2)throw Error("C217_TEST_FULL_BOUNDARY_REQUIRED");
  const {verifyCurrent884OriginalFullScopedTestLedgerContinuity}=await import("./current884-test-ledger-continuity.mjs");
  verifyCurrent884OriginalFullScopedTestLedgerContinuity({root:b.root,fixtureAt:b.fixtureAt,openingStarts:b.openingStarts,
    fullClosingStarts:b.fullClosingStarts,fullPrefixSha256:b.fullPrefixSha256,fullAttemptMarker:b.fullAttemptMarker});
  return c.data;
}

/** TEST-only fixed transport/key additions, registered before any packaged SCOPED module is imported. */
export function addC217ScopedRuntimeTestOverlays(f,modules){
  const pin=f.context.anchor.scopedOwner.admissionKeys["catalog-p256-2026-07-30"];
  for(const root of new Set([f.packaged.runtimeRoot,f.context.anchor.runtimeRoot])){
    const key=path.join(root,"lib/catalog-signing-keys.mjs"),bytes=fs.readFileSync(key);
    const text='export const ACTIVE_CATALOG_SIGNING_KEY_ID="catalog-p256-2026-07-30";\n'
      +'export const PINNED_CATALOG_PUBLIC_KEYS=Object.freeze({[ACTIVE_CATALOG_SIGNING_KEY_ID]:'+JSON.stringify(pin)+'});\n';
    modules.set(pathToFileURL(key).href,{original:bytes,test:Buffer.from(text)});
    const wrapper=path.join(root,"tools/run-bounded-pilot.mjs"),original=fs.readFileSync(wrapper),source=original.toString("utf8");
    const before='const child = spawn(process.execPath, [...(observed ? [';
    if(source.split(before).length!==2)throw Error("C217_FIXED_WRAPPER_TEST_PRELOAD_REFUSED");
    const transformed=source.replace(before,'const child = spawn(process.execPath, ["--import",'+JSON.stringify(f.bootstrap)+',...(observed ? [');
    modules.set(pathToFileURL(wrapper).href,{original,test:Buffer.from(transformed)});
  }
}
export async function runC217SingleAuthorityScopedTest(f,options){
  const c=f.context,a=c.anchor,data=f.c217,authority=JSON.parse(fs.readFileSync(data.authorityFile));
  const {readK1ProductionFullPackage}=await import("../freshness-k1-production-full-package.mjs");
  const {verifyExactTuple}=await import("../freshness-exact-tuple.mjs");
  verifyExactTuple({tuple:c.tuple,applicationRoot:c.applicationRoot,implementationRoot:c.implementationRoot,runtimeRoot:a.runtimeRoot});
  const packageProof=await readK1ProductionFullPackage(a.runtimeRoot,{exactTuple:c.tuple,applicationRoot:c.applicationRoot});
  const stage=data.selectedStage;
  for(const[file,pin]of Object.entries(data.stagePins)){
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.uid!==process.getuid()
      ||fs.realpathSync(file)!==file||stat.mode!==pin.mode||stat.dev!==pin.dev||stat.ino!==pin.ino
      ||sha(fs.readFileSync(file))!==pin.sha256)throw Error("C217_TEST_STAGE_CHANGED");
  }
  for(const[name,digest]of Object.entries(stage.dependencies))if(sha(fs.readFileSync(path.join(c.implementationRoot,name)))!==digest)throw Error("C217_TEST_STAGE_DEPENDENCY_CHANGED");
  const {verifyRecordProofNativeVerifier}=await import("../record-proof-native-verifier.mjs");
  const nativeProof=await verifyRecordProofNativeVerifier(path.join(stage.directory,"native-verifier"));
  if(nativeProof.rootHash!==stage.nativeVerifier.rootHash||nativeProof.fileCount!==stage.nativeVerifier.fileCount
    ||packageProof.runtimeRootHash!==stage.candidate.rootHash)throw Error("C217_TEST_STAGE_RUNTIME_CHANGED");
  const selected={...stage,productionPackage:{runtimeRootHash:packageProof.runtimeRootHash,
    observationProtocolHash:packageProof.observationProtocolHash,sourceRootHash:packageProof.sourceRootHash,tupleDigest:c.tuple.digest}};
  const pilot=JSON.parse(fs.readFileSync(a.manifestFile)),cohort=pilot.selectedRecords.map(row=>row.recordId).sort();
  const date=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const {createScopedWorkerPipeline}=await import("./scoped-worker-pipeline.mjs");
  const inventoryBinding={recordInventory:pilot.recordInventory,manifestDigest:pilot.manifestDigest,
    appSnapshotCommit:pilot.applicationSnapshotCommit,selectionHash:stage.selectionHash,cohortHash:sha(JSON.stringify(cohort)),
    authorityId:authority.authorityId,authorityEpoch:authority.authorityEpoch,authorityHash:await(await import("../../shared/a6AuthorityRevocation.js")).a6UnsignedAuthorityHash(authority)};
  const resumeDatabase=f.retainedWorkerDatabase??null;
  const pipeline=createScopedWorkerPipeline({context:{occurrence:"daily:"+date,selectionHash:stage.selectionHash,
    cohortHash:sha(JSON.stringify(cohort)),owner:data.owner},authority,pilot,inventoryBinding,resumeDatabase,
    databaseRoot:resumeDatabase?path.dirname(resumeDatabase.file):c.currentFinite?fs.mkdtempSync(path.join(process.env.TMPDIR,"bounded-offline-current884-C289-")):c.root});
  f.c217Pipeline=pipeline;
  pipeline.env.CATALOG_CONTROL_STATUS_TOKEN="c217-status-".repeat(5);
  const {inspectPilotReadonlySelectedContext}=await import("../freshness-pilot-readonly-selected-context.mjs");
  const native=await inspectPilotReadonlySelectedContext({stateRoot:a.stateRoot,nativeRuntimeRoot:a.nativeTestVerifier.root,
    watcherRuntimePackageRootHash:packageProof.runtimeRootHash,
    officialHostTrustPolicy:{trustStorePath:a.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,expectedTrustStoreHash:a.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256},
    watcherTransportTrustPolicy:{trustStorePath:a.watcherEnvironment.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH,expectedTrustStoreHash:a.watcherEnvironment.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256}});
  const fields={releaseId:"CATALOG_RECORD_CONTROL_RELEASE_ID",bundleCanonicalHash:"CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH",
    manifestBytesHash:"CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH",planCanonicalHash:"CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH",
    controlContractHash:"CATALOG_RECORD_CONTROL_CONTRACT_HASH",enforcementBundleHash:"CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH"};
  for(const[key,environment]of Object.entries(fields))pipeline.env[environment]=native.registration[key];
  const ledgerBytes=fs.readFileSync(a.ledgerPath),ledgerRows=ledgerBytes.toString("utf8").trim().split("\n").map(JSON.parse);
  if(c.currentFinite){
    const {inspectC265FinitePilotAccounting}=await import("../acquisition-prospective-integration.mjs");
    const accounting=inspectC265FinitePilotAccounting(c.currentFinite.records,ledgerBytes,path.join(c.root,"TEST-integration-attempts.jsonl"));
    if(accounting.programmeStarts!==data.openingStarts-accounting.sourceStarts+2||accounting.pending||ledgerRows.length!==data.openingStarts+2)throw Error("C289_EXACT_FULL_PREFIX_REQUIRED");
    const base=JSON.parse(fs.readFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR));
    const scopedFile=path.join(c.root,"C289-scoped-transport.json");
    fs.writeFileSync(scopedFile,JSON.stringify({...base,substitutionsFile:path.join(c.root,"C289-scoped-TEST-substitutions.json"),
      scoped:{nativeCampaign:true,supervisedTest:true,authorityFile:path.join(c.root,"authority.json"),publicPin:data.publicPin,sources:pilot.sourceGroups}}),{mode:0o600,flag:"wx"});
    f.scopedTransportDescriptor=scopedFile;
  }
  const marker=/^accounted:([a-f0-9]{32}):1$/.exec(ledgerRows[data.openingStarts]?.transport??"");
  if(!c.currentFinite&&(!marker||ledgerRows.length!==data.openingStarts+2))throw Error("C217_TEST_FULL_PREFIX_REQUIRED");
  if(!c.currentFinite){
  const boundary={root:c.root,fixtureAt:c.data.descriptor.fixtureAt,contextDigest:c.contextDigest,
    sourceCommit:c.tuple.implementation.commit,dataSha256:data.dataSha256,openingStarts:data.openingStarts,
    fullClosingStarts:ledgerRows.length,fullPrefixSha256:sha(ledgerBytes),fullAttemptMarker:marker[1]};
  fs.writeFileSync(path.join(c.root,"c217-test-full-ledger-boundary.json"),JSON.stringify(boundary),{flag:"wx",mode:0o600});
  await readC217RetainedScopedTestData(f);
  }
  const {productionScopedRunBridge}=await import("../freshness-maintenance-bridge.mjs");
  const {handleCatalogControlRoute}=await import("../../worker/src/routes/catalogControlRoutes.js");
  const execute=await import(pathToFileURL(path.join(f.graph,"bounded-scoped-selector-execution.mjs")).href);
  const authorityBytes=fs.readFileSync(data.authorityFile),root=JSON.parse(fs.readFileSync(a.descriptorFile)).scopedRun.selectionRoot;
  const env={PATH:"/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",HOME:process.env.HOME,TMPDIR:path.dirname(c.root),
    ...authority.watcherEnvironment,CC_REPO:c.applicationRoot,WATCHER_STATE_DIR:a.stateRoot,
    CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH:data.authorityFile};
  const args=[path.join(a.runtimeRoot,"tools/run-bounded-pilot.mjs"),"--pilot-manifest",a.manifestFile,
    "--pilot-manifest-digest",a.manifestDigest,"--release-bundle",authority.releaseBundle,"--release-binding",authority.releaseBinding,
    "--expected-app-commit",c.tuple.application.commit,"--max-bundle-age-seconds","604800"];
  const counts={reports:0,statusReads:0,lostAcknowledgments:0};f.c219TransportCounts=counts;
  const runInput={root,stage:a.stageDirectory,authority,authorityBytes,
    pinnedKeys:{[authority.signature.keyId]:data.publicPin},verifySelection:async()=>selected,
    executeSelection:async(_root,{claim,authorityHash})=>{
      try{return await execute.executeVerifiedScopedSelection({
        stage:selected,authority,authorityBytes,args,environment:env,claim,authorityHash,observedOwner:options.observedOwner});}
      catch(error){console.error("C217_TEST_SCOPED_EXECUTION_EXCEPTION "+JSON.stringify({code:error.code,message:error.message,stack:error.stack}));throw error;}
    },
    fetch:async(url,init)=>{
      const request=new Request(url,init),response=await handleCatalogControlRoute({request,url:new URL(url),env:pipeline.env,workerLog(){}});
      if(request.method==="POST"&&new URL(url).pathname.endsWith("/scoped-occurrence-report")){
        counts.reports++;
        if(f.entry==="WAKE_LOST_ACK"&&response.status===201&&counts.lostAcknowledgments===0){counts.lostAcknowledgments++;throw Error("C219_TEST_ACK_LOST_AFTER_DURABLE_WORKER_COMMIT");}
      }
      if(new URL(url).pathname.endsWith("/scoped-occurrence-status"))counts.statusReads++;
      return response;
    }
  };
  // TEST recovery uses the same already-verified inputs after the original owner closes.
  // The original bridge's reconcile-only route must never call this execution refusal.
  f.c219Reconcile=()=>productionScopedRunBridge({...runInput,claimNew:false,executeSelection:()=>{throw Error("C219_RECONCILIATION_MUST_NOT_EXECUTE");}});
  return productionScopedRunBridge(runInput);
}
