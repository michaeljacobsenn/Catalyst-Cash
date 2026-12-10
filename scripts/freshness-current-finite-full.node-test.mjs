// One fresh current finite native CLI connection. TEST custody/provisioning is explicit; live authority stays held.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn,spawnSync,execFileSync} from "node:child_process";
import {fileURLToPath,pathToFileURL} from "node:url";
import {test} from "node:test";
import {createExactTuple,exactTupleReference} from "./freshness-exact-tuple.mjs";
import {prepareK1ProductionFullPackage,readK1ProductionFullPackage} from "./freshness-k1-production-full-package.mjs";
import {createDisposableNativeRewards,prepareDisposableNativeRegistry} from "./test-helpers/disposable-native-rewards.mjs";
import {provisionedHostTrust} from "./test-helpers/provisioned-host-trust.mjs";
import {layGovernedRegistrationBase,fixtureRuntimeEnvironment} from "./test-helpers/governed-pilot-release.mjs";
import {currentPilotTestCohort} from "./test-helpers/current-pilot-test-cohort.mjs";
import {buildCatalogRecordWatchPlan} from "./catalog-record-watch-plan.mjs";
import {buildPilotBootstrapRecordRelease} from "./freshness-pilot-bootstrap.mjs";
import {writePilotScopedRecordRelease} from "./freshness-pilot-record-release.mjs";
import {prepareScopedPilotStateRoot} from "./freshness-pilot-state-root.mjs";
import {CURRENT_REWARDS_RECORD_INVENTORY} from "../shared/rewardsRecordInventoryContracts.js";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
import {finitePilotWindowsForTest} from "./test-helpers/finite-pilot-window-fixture.mjs";
import {installOfflinePages} from "./test-helpers/c285-finite-full-preload.mjs";
import {installExplicitFixtureClock} from "./test-helpers/c291-explicit-fixture-clock.mjs";
import {A6_C265_FINITE_SOURCE as SOURCE,A6_C265_FINITE_CAPACITY as CAPACITY,A6_C265_FINITE_CAPACITY_SHA256,
  A6_C265_FINITE_PILOT_DECISION,a6FinitePilotProgrammeWindows,A6_C341_FINITE_PILOT_DECISION,
  A6_C341_SOURCE_HISTORY,a6C341FiniteCapacity} from "../shared/a6FreshnessCapacity.js";
import {C267_FINITE_TRANSPORT_POLICY_SHA256,prospectiveWindowPolicySha256} from "./acquisition-prospective-transport-policy.mjs";
import {inspectC265FinitePilotAccounting} from "./acquisition-prospective-integration.mjs";
import {createProspectiveRegistrationCaptureUnder} from "./acquisition-grant-ledger.mjs";
import {registerCapturedSources,verifyC341RegistrationIntake,writeRegistrationTemplates} from "./freshness-pilot-source-registration.mjs";
import {assertFiniteJournalContinuation,readC341GovernedRegistrationRelease} from "./freshness-pilot-protected-context.mjs";
import {assertK1OriginalFiniteFullStartSuffix} from "./freshness-k1-full-starts.mjs";
import {inspectOriginalFullHttpsInputTrace} from "./freshness-k1-original-full-input-contract.mjs";
import {inspectPilotReadonlyRetentionBoundary,inspectPilotReadonlyLogicalState} from "./freshness-pilot-readonly-snapshot.mjs";
import {assertOriginalFullPredictionConnection} from "./freshness-k1-full-prediction-connection.mjs";
const ROOT=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
installExplicitFixtureClock(process.env.C291_TEST_CLOCK_OFFSET_MS===undefined?undefined:Number(process.env.C291_TEST_CLOCK_OFFSET_MS));
const Q="/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011";
const source=process.env.C214_READONLY_NATIVE_SOURCE,app=process.env.CURRENT341_TEST_APPLICATION_ROOT;
const c341=process.env.C341_CONNECTED_TEST === "1";
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const page=name=>Buffer.from(JSON.parse(fs.readFileSync(new URL("./test-fixtures/retained-evidence/"+name,import.meta.url))).captures[0].bodyBase64,"base64");
function journalSnapshot(file){
  const st=fs.lstatSync(file,{bigint:true}),bytes=fs.readFileSync(file);
  return {path:file,bytes,sha256:sha(bytes),identity:["dev","ino","size","mtimeNs","ctimeNs","mode","uid","nlink"].map(key=>String(st[key])).join("|")};
}
function comparisonFiles(root) {
  const entries = [];
  const visit = file => {
    const stat = fs.lstatSync(file, { bigint: true });
    assert.equal(fs.realpathSync(file), file);
    assert.ok(stat.isDirectory() || stat.isFile() && stat.nlink === 1n);
    const identity = ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]));
    if (stat.isDirectory()) {
      entries.push([file, { kind: "directory", identity }]);
      for (const name of fs.readdirSync(file).sort()) visit(path.join(file, name));
    } else {
      entries.push([file, { kind: "file", identity, sha256: sha(fs.readFileSync(file)) }]);
    }
  };
  visit(root);
  return entries;
}
function programme(){
  const daily = process.env.C287_SCOPED_NATIVE === "1" || process.env.C289_CANONICAL_FINITE === "1";
  const firstDayOffset = daily && process.env.C313_WINDOW_ZERO_OWNER !== "1" ? 86400000 : 0;
  const starts=Array.from({length:8},(_v,index)=>new Date(Date.now()-firstDayOffset-60000+index*86400000).toISOString());
  if(c341){
    const sourceBasis={...A6_C341_SOURCE_HISTORY,purposeCoreId:sha("C341 disposable two-date programme only")};
    const capacity=a6C341FiniteCapacity(sourceBasis);
    const [window]=finitePilotWindowsForTest({starts,baselineLines:sourceBasis.starts,baselineStarts:sourceBasis.starts,
      baselineSha256:sourceBasis.ledgerSha256});
    Object.assign(window,{schemaVersion:15,approvalDecision:A6_C341_FINITE_PILOT_DECISION,sourceBasis,
      baselineLines:sourceBasis.starts,baselineStarts:sourceBasis.starts,baselineSha256:sourceBasis.ledgerSha256,
      operatingCeilingBefore:capacity.operatingCeiling,operatingCeiling:sourceBasis.starts+56,globalCeiling:capacity.globalCeiling,
      sourceRecordSha256:sourceBasis.recordSha256,capacityPolicySha256:sha256Canonical(capacity)});
    window.transportPolicySha256=prospectiveWindowPolicySha256(window);
    return a6FinitePilotProgrammeWindows(window);
  }
  const value=finitePilotWindowsForTest({starts,baselineLines:1367,baselineStarts:1367,baselineSha256:SOURCE.ledgerSha256})[0];
  return a6FinitePilotProgrammeWindows({...value,schemaVersion:15,approvalDecision:A6_C265_FINITE_PILOT_DECISION,
    transportPolicySha256:C267_FINITE_TRANSPORT_POLICY_SHA256,baselineLines:1367,baselineStarts:1367,baselineSha256:SOURCE.ledgerSha256,
    operatingCeilingBefore:1431,operatingCeiling:1423,globalCeiling:1514,sourceRecordSha256:SOURCE.recordSha256,capacityPolicySha256:A6_C265_FINITE_CAPACITY_SHA256});
}
async function exerciseC341Registration({root,native,base,pilot,records,ledgerPath,journal,now,governedRelease,packaged,bootstrap}){
  const renewalRoot=path.join(root,"canonical-renewal");
  fs.mkdirSync(renewalRoot,{mode:0o700});
  const descriptor={stateRoot:native.stateRoot,cohort:{recordIds:pilot.selectedRecords.map(record=>record.recordId)}};
  const registration=await native.native("lib/pilot-real-page-registration.mjs"),ingress=await native.native("lib/candidate-capture.mjs");
  const templates=writeRegistrationTemplates({descriptor,boundedPilot:pilot,ledger:native.ledger,registration,
    directory:path.join(renewalRoot,"registration-templates"),verifiedAt:now});
  fs.chmodSync(path.join(native.stateRoot,"catalog-control.sqlite"),0o600);
  const governedBinding=sha(fs.readFileSync(base.release.binding));
  const releaseDescriptor={governedRelease:{bundle:base.release.bundle,binding:base.release.binding,maxBundleAgeSeconds:600},
    runtime:{root:packaged.runtimeRoot,rootHash:packaged.runtimeRootHash},appSnapshotCommit:pilot.applicationSnapshotCommit};
  const releaseId=await readC341GovernedRegistrationRelease(releaseDescriptor,governedBinding);
  assert.equal(releaseId,governedRelease.releaseId);
  assert.notEqual(releaseId,bootstrap.receipt.releaseId);
  await assert.rejects(readC341GovernedRegistrationRelease(releaseDescriptor,"0".repeat(64)),/C341_REGISTRATION_GOVERNED_BINDING_CHANGED/);
  const templateFiles=templates.map(item=>item.file);
  const intake=overrides=>verifyC341RegistrationIntake({ledger:native.ledger,ingress,
    templates:templateFiles.map(file=>JSON.parse(fs.readFileSync(file))),records,
    ledgerBytes:fs.readFileSync(ledgerPath),journalPath:journal,...overrides});
  assert.throws(()=>intake(),/bootstrap registration not settled/);
  for(const [index, item] of templates.entries()){
    const capture=await createProspectiveRegistrationCaptureUnder({root,records,initialUrl:item.url,clock:()=>Date.now(),
      wait:ms=>new Promise(resolve=>setTimeout(resolve,ms)),pilotState:{renewalRoot,stateRoot:native.stateRoot,releaseId}});
    const result=await capture.run();
    assert.equal(result.startsAdmitted,1);
    assert.equal(result.citation.sourceId,item.sourceId);
    if(index===0)assert.throws(()=>intake(),/bootstrap registration not settled/);
  }
  const settledCaptures=intake();
  const wrong=JSON.parse(fs.readFileSync(templateFiles[0]));
  wrong.recordId=templates[1].recordId;
  assert.throws(()=>intake({templates:[wrong,JSON.parse(fs.readFileSync(templateFiles[1]))]}),/C341_REGISTRATION_TEMPLATE_MISMATCH/);
  const missingDb={db:{prepare:()=>({get:()=>null})}};
  assert.throws(()=>intake({ledger:missingDb}),/C341_REGISTRATION_NATIVE_RECEIPT_MISMATCH/);
  // Match staged G1 custody before invoking any native subprocess.
  for(const entry of fs.readdirSync(native.runtimeRoot,{recursive:true,withFileTypes:true})){
    assert.ok(entry.isFile()||entry.isDirectory());
    if(entry.isFile()){
      const file=path.join(entry.parentPath,entry.name);
      fs.chmodSync(file,fs.statSync(file).mode&0o555);
    }
  }
  const apply=()=>registerCapturedSources({descriptor,boundedPilot:pilot,ledger:native.ledger,registration,
    hashJson:native.control.hashJson,invoke:args=>spawnSync(process.execPath,args,{cwd:native.runtimeRoot,env:base.env,
      encoding:"utf8",timeout:30000}),runtimeRoot:native.runtimeRoot,templateFiles,settledCaptures,
    workDirectory:path.join(renewalRoot,"registration-work"),
    reregisterGovernedRelease:expected=>{assert.equal(expected,releaseId);base.governance.registerGovernedRelease(native.ledger,governedRelease);}});
  const installed=apply();
  assert.deepEqual(installed.registered.map(row=>row.status),["REGISTERED","REGISTERED"]);
  for(const event of native.ledger.listEvents({statuses:["CLAIMED"]}).filter(row=>row.category==="OFFICIAL_HOST_ATTESTATION")){
    const gateway=path.join(native.stateRoot,"gateway");
    const packet=native.hostHelper.signedHostReviewerPacket({event,decision:"OFFICIAL_HOST_CONFIRMED",generatedAt:new Date().toISOString(),
      trust:native.trust,nonce:"c341-test-review-"+event.eventId});
    native.host.submitHostAttestationPacket(native.ledger,gateway,event.eventId,packet);
    const approval=native.hostHelper.signedHostJudgeApproval({event,reviewerPacket:packet,generatedAt:new Date().toISOString(),
      trust:native.trust,nonce:"c341-test-judge-"+event.eventId});
    native.host.acknowledgeVerifiedHostAttestationPacket(native.ledger,gateway,event.eventId,approval);
    native.approvals.publishOfficialHostApprovalSet(native.ledger,gateway,event.sourceId,event.eventId);
  }
  const before=fs.readFileSync(ledgerPath);
  assert.deepEqual(apply().registered.map(row=>row.status),["ALREADY_REGISTERED","ALREADY_REGISTERED"]);
  assert.deepEqual(fs.readFileSync(ledgerPath),before);
  const accounting=inspectC265FinitePilotAccounting(records,before,journal);
  assert.equal(accounting.programmeStarts,2);
  assert.equal(accounting.unsettledClaims,0);
  console.log("C341_BOOTSTRAP_REGISTRATION_SETTLED "+JSON.stringify({sourceStarts:accounting.sourceStarts,testStarts:2,
    registered:installed.registered.length,duplicateRegistrations:0,realSourceCalls:0}));
  return renewalRoot;
}
async function fixture(){
  if(c341) Object.assign(process.env,{C289_CANONICAL_FINITE:"1",C292_CANONICAL_SECOND_DAY:"1",C313_WINDOW_ZERO_OWNER:"1",
    C314_SIGNED_WINDOW_ZERO:"1",C317_FIRST_DAY_ON_BOOTSTRAP:"1",C318_BOOTSTRAP_STATUS_LOSS:"1"});
  const parent = process.env.C287_SCOPED_NATIVE === "1" || process.env.C289_CANONICAL_FINITE === "1"
    ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-C287-"))) : os.tmpdir();
  const root=fs.realpathSync(fs.mkdtempSync(path.join(parent,"prospective-integration-TEST-C285-")));fs.chmodSync(root,0o700);
  console.log("C285_FRESH_FIXTURE "+JSON.stringify({root,head:execFileSync("git",["rev-parse","HEAD"],{cwd:ROOT,encoding:"utf8"}).trim(),at:new Date().toISOString()}));
  const baseline=fs.readFileSync(CAPACITY.ledgerPath),actualJournal=CAPACITY.ledgerPath+".prospective-integration-attempts.jsonl";
  const history=c341 ? A6_C341_SOURCE_HISTORY : SOURCE;
  const priorJournal=fs.readFileSync(actualJournal),adoption=fs.readFileSync(path.join(Q,c341
    ? "C328-EXACT-POPULATED-SOURCE-ADOPTION.json" : "C265-EXACT-POPULATED-SOURCE-ADOPTION.json"));
  assert.equal(baseline.length,history.ledgerBytes);assert.equal(sha(baseline),history.ledgerSha256);
  const adoptionSha256=c341 ? "b4191f4a580f178e96140043e6f58f99c78767c142ce09c8cec60c5cfb5a2501" : SOURCE.adoptionSha256;
  assert.equal(priorJournal.length,history.journalBytes);assert.equal(sha(priorJournal),history.journalSha256);assert.equal(sha(adoption),adoptionSha256);
  const records=[...JSON.parse(adoption).records,...programme()];
  const currentWindow = records.filter(window=>window.schemaVersion===15).find(window =>
    Date.parse(window.effectiveFrom) <= Date.now() && Date.now() < Date.parse(window.expiresAt));
  assert.ok(currentWindow);
  const recordedWindow = { status: "RECORDED_WINDOW_BOUND_METADATA", window: currentWindow,
    recordSha256: sha256Canonical(currentWindow) };
  const ledgerPath=path.join(root,"TEST-acquisition-ledger.jsonl"),journal=path.join(root,"TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledgerPath,baseline,{mode:0o600});fs.writeFileSync(journal,priorJournal,{mode:0o600});
  const sidecars=[".max-location-private.json",".alltrails-get-location-private.json",".barkbox-location-private.json",".wix-terminal-location-private.json"];
  if(c341) sidecars.push(".microsoft-get-location-private.json",".microsoft-fifth-redirect-private.json",".fabfitfun-head-location-private.json");
  for(const suffix of sidecars)
    if(fs.existsSync(actualJournal+suffix))fs.writeFileSync(journal+suffix,fs.readFileSync(actualJournal+suffix),{mode:0o600});
  assert.deepEqual(inspectC265FinitePilotAccounting(records,baseline,journal).programmeStarts,0);
  const tuple=createExactTuple({applicationRoot:app,implementationRoot:ROOT,applicationCommit:"0b15faef8fe9005d46d1fe034dc7ddc481ba1d17",
    implementationCommit:execFileSync("git",["rev-parse","HEAD"],{cwd:ROOT,encoding:"utf8"}).trim()});
  const packaged=await prepareK1ProductionFullPackage({source,output:path.join(root,"production-package"),exactTuple:tuple,applicationRoot:app});
  const ids=["rewards-card:paypal-cashback-mastercard","rewards-card:onepay-cashrewards-world-mastercard"];
  const urls=["https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard","https://www.onepay.com/credit-card"];
  const registered=[page("paypal-cashback-capture-11.json"),page("onepay-cashrewards-diagnostic-v2-round-1-3.json")];
  const observed=[page("paypal-cashback-diagnostic-v2-round-2-5.json"),page("onepay-cashrewards-diagnostic-v2-round-2-3.json")];
  const map=values=>Object.fromEntries(ids.map((id,index)=>[id,values[index]]));
  const now=new Date(Date.now()-15000).toISOString(),snapshot=process.env.C289_CANONICAL_FINITE === "1" ? tuple.application.commit : "a".repeat(40);
  const appPlan=await buildCatalogRecordWatchPlan({generatedAt:now});
  const selectedRecords=currentPilotTestCohort(appPlan).filter(row=>ids.includes(row.recordId)).map(row=>({...row,...row.pinned,sourceHost:new URL(row.sourceUrl).hostname}));
  const pilotBody={schemaVersion:2,type:"option-b-supervised-pilot-package",applicationSnapshotCommit:snapshot,operationallyReady:false,
    recordInventory:CURRENT_REWARDS_RECORD_INVENTORY,policy:{globalRecordDenominator:341,currentEligibleRecordCount:0,currentUnavailableRecordCount:341,
      rotatingDemonstration:"WITHHELD",selectedTargetCount:2,expectedEligibleAfterCompleteAuthority:2,aggregateComparisons:"CLOSED_UNLESS_THE_DECLARED_COMPARISON_UNIVERSE_IS_COMPLETE"},
    selectedRecords,sourceGroups:selectedRecords.map((row,index)=>({index,recordIds:[row.recordId],sourceUrl:row.sourceUrl,sourceHost:row.sourceHost,nominalStarts:1,maximumStarts:2}))};
  if (process.env.C289_CANONICAL_FINITE === "1") Object.assign(pilotBody, {
    preparationQualification: { pilotScope: CAPACITY.scope },
    localMaintenanceTuple: exactTupleReference(tuple), accounting: { ledgerPath },
  });
  const pilot={...pilotBody,manifestDigest:sha256Canonical(pilotBody)},pilotFile=path.join(root,"bounded-pilot-TEST.json");
  fs.writeFileSync(pilotFile,JSON.stringify(pilot)+"\n",{mode:0o600});
  let bootstrap;
  const native=await createDisposableNativeRewards({now,selected:ids,sourceOverrides:map(urls),registrationPages:map(registered),realPages:map(observed),
    ...(process.env.C289_CANONICAL_FINITE === "1" ? { hostTrustFactory: provisionedHostTrust } : {}),
    parent:root,watcherRuntimePackageRootHash:packaged.runtimeRootHash,testReplayVerifier:false,
    planFactory:async({hashJson})=>{
      const {RECORD_DENOMINATOR_RECONCILIATION_VERSION:reconciliationVersion}=await import(pathToFileURL(path.join(packaged.runtimeRoot,"lib/record-denominator-reconciliation.mjs")).href);
      bootstrap=buildPilotBootstrapRecordRelease({appPlan,manifest:pilot,appSnapshotCommit:snapshot,generatedAt:now,hashJson,reconciliationVersion});
      return bootstrap.plan;
    },
    proofSpecRecords:JSON.parse(fs.readFileSync(path.join(ROOT,"catalog/pilot-record-proof-spec.json"))).records});
  const base=await layGovernedRegistrationBase(native,{snapshot,now,lifecycle:"production",
    ...(process.env.C291_TEST_CLOCK_OFFSET_MS?{environment:{FIXTURE_CLOCK_AT:now}}:{})});
  const governedRelease=base.governance.readGovernedReleaseBundle({bundleRoot:base.release.bundle,bindingReceiptPath:base.release.binding,
    expectedAppCommit:snapshot,maxBundleAgeMs:600000,trustedNow:new Date()});
  const registrationLog=path.join(root,"registration-TEST-network.jsonl");
  const restore=installOfflinePages({ledgerPath,pages:Object.fromEntries(urls.map((url,index)=>[new URL(url).hostname,registered[index].toString("base64")])),log:registrationLog});
  let registrationAuthority,renewalDirectory;
  try{
    const candidate=await native.native("lib/candidate-capture.mjs");
    if(c341) renewalDirectory=await exerciseC341Registration({root,native,base,pilot,records,ledgerPath,journal,now,governedRelease,packaged,bootstrap});
    else registrationAuthority=await prepareDisposableNativeRegistry(native,now,{registrationIngress:({source,sourceUrl,registrationPolicyHash})=>{
      base.governance.registerGovernedRelease(native.ledger,governedRelease);
      return candidate.captureCandidateSource(native.ledger,source,{role:sourceUrl.role,url:sourceUrl.url,registrationPolicyHash,
        requestScheduler:async(_host,operation)=>operation()});
    }});
  }finally{restore();}
  let nativePreparation;
  try{
    const bootstrapDirectory=writePilotScopedRecordRelease(path.join(root,"bootstrap-record-release"),bootstrap.release);
    const runtimeRoot=packaged.runtimeRoot;
    const packagedModule=name=>import(pathToFileURL(path.join(runtimeRoot,"lib",name)).href);
    const invoke=args=>{
      const extra=process.env.C291_TEST_CLOCK_OFFSET_MS?{FIXTURE_CLOCK_AT:new Date().toISOString(),
        NODE_OPTIONS:'--import '+JSON.stringify(path.join(native.root,"fixture-clock.mjs"))}:{};
      const result=spawnSync(process.execPath,args,{cwd:runtimeRoot,env:fixtureRuntimeEnvironment(native,extra),encoding:"utf8",timeout:30000});
      fs.appendFileSync(path.join(root,"bootstrap-intake.log"),result.stdout+"\n"+result.stderr,{mode:0o600});
      return result;
    };
    const sources=native.ledger.db.prepare("SELECT registry_json FROM sources WHERE active=1 ORDER BY source_id").all()
      .map(row=>JSON.parse(row.registry_json));
    nativePreparation=await prepareScopedPilotStateRoot({stateRoot:native.stateRoot,runtimeRoot,ledger:native.ledger,invoke,
      governance:await packagedModule("governed-release.mjs"),recordControl:await packagedModule("record-control.mjs"),
      boundedCampaign:await packagedModule("bounded-campaign.mjs"),pilotCohort:await packagedModule("pilot-cohort-manifest.mjs"),
      boundedPilot:pilot,releaseBundle:base.release.bundle,releaseBinding:base.release.binding,recordReleaseDirectory:bootstrapDirectory,
      appSnapshotCommit:snapshot,fullCustody:path.join(root,"unused-full-custody"),sources,now:new Date(),
      maxBundleAgeSeconds:600,maxRecordReleaseAgeSeconds:600});
  }finally{native.ledger.close();}
  if(c341){
    assert.deepEqual(fs.readFileSync(ledgerPath).subarray(0,baseline.length),baseline);
    assert.deepEqual(fs.readFileSync(journal).subarray(0,priorJournal.length),priorJournal);
  }else{
    assert.deepEqual(fs.readFileSync(ledgerPath),baseline);assert.deepEqual(fs.readFileSync(journal),priorJournal);
  }
  if (process.env.C289_CANONICAL_FINITE === "1") {
    const { runCanonicalFiniteFixture } = await import("./test-helpers/c289-canonical-finite.mjs");
    const result = await runCanonicalFiniteFixture({ root, native, packaged, pilot, pilotFile, records, tuple,
      ledgerPath, release: base.release, applicationRoot: app, nativePreparation, bootstrapReceipt: bootstrap.receipt, recordedWindow,c341,renewalDirectory,
      observedPages: Object.fromEntries(urls.map((url,index)=>[new URL(url).hostname,observed[index].toString("base64")])) });
    assert.equal(result.counted, false);
    return;
  }
  const proofs=path.join(native.stateRoot,"pilot-anchor-renewal","capture-proofs");fs.mkdirSync(proofs,{recursive:true,mode:0o700});
  const proofTime=new Date().toISOString().replaceAll(":","-");
  const proofPath=path.join(proofs,"accounting-proof-"+proofTime+"-"+crypto.randomBytes(4).toString("hex")+".json");
  const sourceUrls=native.sources.map(item=>({sourceId:item.sourceId,url:item.urls[0].url})).sort((a,b)=>a.sourceId.localeCompare(b.sourceId));
  const request={schemaVersion:1,domain:"ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1",runtimeRoot:packaged.runtimeRoot,runtimeRootHash:packaged.runtimeRootHash,
    stateRoot:native.stateRoot,ledgerPath,proofPath,sourceIds:sourceUrls.map(row=>row.sourceId),sourceUrls,nonce:crypto.randomBytes(32).toString("hex"),
    openingStarts:1367,observationProtocolHash:packaged.observationProtocolHash};
  const descriptor=path.join(root,"finite-child.json"),networkLog=path.join(root,"child-TEST-network.jsonl");
  fs.writeFileSync(descriptor,JSON.stringify({root,records,packaged,ledgerPath,networkLog,substitutionsFile:path.join(root,"executing-TEST-substitutions.json"),
    pages:Object.fromEntries(urls.map((url,index)=>[new URL(url).hostname,observed[index].toString("base64")]))})+"\n",{mode:0o600});
  const env=fixtureRuntimeEnvironment(native,{HOME:root,CC_ACQUISITION_LEDGER:ledgerPath,CC_K1_ORIGINAL_FULL_PRODUCTION:JSON.stringify(request),
    C285_FINITE_FULL_DESCRIPTOR:descriptor,CATALYST_ANCHOR_ACCOUNTING_PROOF:proofPath,CATALYST_ANCHOR_MAXIMUM_STARTS:"4",
    CATALYST_ANCHOR_ACCOUNTING_MODULE:path.join(packaged.runtimeRoot,"lib/acquisition-grant-ledger.mjs")});
  for(const key of Object.keys(env))if(key==="NODE_OPTIONS"||key==="NODE_TEST_CONTEXT"||key.startsWith("CC_")&&/TEST|PROFILE|OVERLAY/.test(key))delete env[key];
  const args=["--import",fileURLToPath(new URL("./test-helpers/c285-finite-full-preload.mjs",import.meta.url)),"--import",
    fileURLToPath(new URL("./freshness-anchor-accounting-preload.mjs",import.meta.url)),path.join(packaged.runtimeRoot,"run.mjs"),
    "--release-bundle",base.release.bundle,"--release-binding",base.release.binding,"--expected-app-commit",snapshot,"--max-bundle-age-seconds","600",
    "--pilot-anchor-manifest",pilotFile,"--pilot-anchor-digest",pilot.manifestDigest,"--maximum-starts","4"];
  const logicalBefore=await inspectPilotReadonlyLogicalState(native.stateRoot);
  const filesBefore=comparisonFiles(native.stateRoot);
  const launchAt=new Date().toISOString(),beforeJournal=journalSnapshot(journal);
  let pause=null,terminal=null,protocolError=null,ackCount=0,pauseLogical=null,filesAtRetention=null;
  const child=spawn(process.execPath,args,{cwd:packaged.runtimeRoot,env,stdio:["ignore","pipe","pipe","ipc"]});
  const output=fs.createWriteStream(path.join(root,"native-child.log"),{flags:"wx",mode:0o600});child.stdout.pipe(output,{end:false});child.stderr.pipe(output,{end:false});
  const timer=setTimeout(()=>{protocolError??=new Error("C285_CHILD_TIMEOUT");child.kill("SIGTERM");},45000);
  child.on("message",(frame,handle)=>{
    const inspect=async()=>{
      assert.equal(handle,undefined);assert.equal(frame.nonce,request.nonce);assert.equal(frame.pid,child.pid);assert.equal(frame.ppid,process.pid);
      assert.equal(frame.atRestRuntimeRootHash,packaged.runtimeRootHash);assert.equal(frame.observationProtocolHash,packaged.observationProtocolHash);
      if(frame.type==="K1_ORIGINAL_FULL_RETENTION_PAUSE_PRODUCTION"){
        assert.equal(pause,null);pause=frame;
        const bytes=fs.readFileSync(ledgerPath);
        const starts=assertK1OriginalFiniteFullStartSuffix({beforeBytes:baseline,afterBytes:bytes,attemptId:frame.attemptId,
          startedAt:launchAt,completedAt:frame.pausedAt,expectedHosts:["paypal.com","onepay.com"],expectedSources:sourceUrls,
          recordedWindow});
        const inputs=inspectOriginalFullHttpsInputTrace({inputTrace:frame.inputTrace,trace:frame.trace,attemptId:frame.attemptId,
          stateRoot:native.stateRoot,prefix:frame.inputPrefix,terminal:false,starts,bindings:sourceUrls});
        const nativeDocuments=frame.trace.filter(row=>row.method==="recordObservation").map(row=>({sourceId:row.arguments[1].sourceId,
          documents:row.arguments[1].evidence.documents.map(document=>({phase:document.phase,bodySha256:document.rawContentHash,
            byteLength:document.rawByteLength,receiptSha256:document.receiptCanonicalHash}))}));
        assert.equal(nativeDocuments.length,2);assert.equal(inputs.transportProfile.records.length,2);
        for(const row of nativeDocuments){assert.equal(row.documents.length,1);assert.ok(inputs.transportProfile.records.some(item=>
          item.sourceId===row.sourceId&&item.rawBodyHash===row.documents[0].bodySha256&&item.rawBodyByteLength===row.documents[0].byteLength));}
        const expected={phase:"anchor",windowId:currentWindow.windowId,attemptId:frame.attemptId,pausedAt:frame.pausedAt,sources:sourceUrls,starts,nativeDocuments};
        assertFiniteJournalContinuation(beforeJournal,journalSnapshot(journal),expected);
        const wrong=structuredClone(expected);wrong.nativeDocuments[0].documents[0].bodySha256="0".repeat(64);
        assert.throws(()=>assertFiniteJournalContinuation(beforeJournal,journalSnapshot(journal),wrong));
        pauseLogical=await inspectPilotReadonlyRetentionBoundary(native.stateRoot);
        filesAtRetention=comparisonFiles(native.stateRoot);
        assert.deepEqual(fs.readFileSync(ledgerPath),bytes);
        assert.equal(fs.existsSync(ledgerPath+".lock"),false);
        assert.equal((await readK1ProductionFullPackage(packaged.runtimeRoot)).runtimeRootHash,packaged.runtimeRootHash);
        ackCount++;child.send({schemaVersion:1,type:"K1_ORIGINAL_FULL_RETENTION_OBSERVED_PRODUCTION",nonce:request.nonce,attemptId:frame.attemptId});
      }else{
        assert.equal(frame.type,"K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION");assert.equal(terminal,null);terminal=frame;
      }
    };inspect().catch(error=>{protocolError??=error;child.kill("SIGTERM");});
  });
  const exit=await new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",(code,signal)=>resolve({code,signal}));});
  clearTimeout(timer);output.end();
  fs.writeFileSync(path.join(root,"raw-private-child-frames.json"),JSON.stringify({pause,terminal,exit,error:protocolError?.stack??null},null,2)+"\n",{mode:0o600});
  assert.equal(protocolError,null,protocolError?.stack);assert.equal(exit.signal,null);assert.equal(exit.code,4);
  assert.ok(pauseLogical);assert.equal(ackCount,1);assert.equal(terminal.diagnosticError,null);assert.equal(terminal.ledgerClosed,true);
  assert.equal(terminal.released,true);assert.equal(terminal.retentionAcknowledgments,1);assert.equal(terminal.accounting.phase,"CLOSED");
  assert.equal(terminal.accounting.appendedStarts,2);assert.equal(terminal.accounting.fullAttemptId,pause.attemptId);
  assert.deepEqual(terminal.trace.slice(0,pause.trace.length),pause.trace);assert.deepEqual(terminal.inputTrace.slice(0,pause.inputPrefix.count),pause.inputTrace);
  assert.equal(terminal.trace.filter(row=>row.method==="recordObservation").length,2);
  const terminalInput=inspectOriginalFullHttpsInputTrace({inputTrace:terminal.inputTrace,trace:terminal.trace,attemptId:pause.attemptId,stateRoot:native.stateRoot,
    prefix:terminal.inputPrefix,terminal:true,starts:null,bindings:sourceUrls});
  const accounting=inspectC265FinitePilotAccounting(records,fs.readFileSync(ledgerPath),journal);
  assert.equal(accounting.programmeStarts,2);assert.equal(accounting.pending,false);assert.equal(accounting.unsettledClaims,0);
  const network=fs.readFileSync(networkLog,"utf8").trimEnd().split("\n").map(JSON.parse);
  assert.deepEqual(network.map(row=>[row.type,row.starts]),[["DNS",1368],["HTTPS",1368],["DNS",1369],["HTTPS",1369]]);
  assert.equal(fs.existsSync(path.join(native.stateRoot,".run-lock")),false);
  const logicalAfter=await inspectPilotReadonlyLogicalState(native.stateRoot);
  const filesAfter=comparisonFiles(native.stateRoot);
  assert.deepEqual(fs.readFileSync(CAPACITY.ledgerPath),baseline);assert.deepEqual(fs.readFileSync(actualJournal),priorJournal);
  const policies={
    officialHostTrustPolicy:{trustStorePath:env.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,expectedTrustStoreHash:env.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256},
    watcherTransportTrustPolicy:{trustStorePath:env.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH,expectedTrustStoreHash:env.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256},
  };
  const comparisonInput={
    witnessInput:{attemptId:pause.attemptId,before:logicalBefore.logicalState,trace:terminal.trace,completedAt:terminal.completedAt,
      stateRoot:native.stateRoot,witnessRoot:native.stateRoot,gatewayWitnessRoot:native.stateRoot,
      runtimeRoot:packaged.runtimeRoot,runtimeRootHash:packaged.runtimeRootHash,...policies,expectedAppCommit:snapshot,
      provider:{kind:"ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS",inputTrace:terminal.inputTrace,prefix:terminal.inputPrefix},
      governedBundleRoot:base.release.bundle,governedReceiptPath:base.release.binding},
    originalInputs:terminalInput.originalInputs,policies,logicalAtRetention:pauseLogical.logicalState,logicalAfter:logicalAfter.logicalState,
    filesBefore,filesAtRetention,filesAfter,proofPath,proofBytes:fs.readFileSync(proofPath,"utf8"),
  };
  fs.writeFileSync(path.join(root,"original-full-TEST-comparison-inputs.json"),JSON.stringify({
    qualification:"UNQUALIFIED_OWNER_OBSERVATIONS_NOT_EXECUTION_PROOF",comparisonInput,
  })+"\n",{mode:0o600,flag:"wx"});
  const comparison=await assertOriginalFullPredictionConnection(comparisonInput);
  assert.equal(comparison.comparedTables,23);assert.equal(comparison.artifactCount,8);
  assert.equal(comparison.ownerContinuationAllowed,false);assert.equal(comparison.executionAuthority,false);
  assert.deepEqual(comparisonFiles(native.stateRoot),filesAfter);
  let scopedResult = null;
  if (process.env.C287_SCOPED_NATIVE === "1") {
    const { completeFiniteNativeScoped } = await import("./test-helpers/c287-finite-scoped-fixture.mjs");
    scopedResult = await completeFiniteNativeScoped({ root, native, packaged, pilot, pilotFile, records, baseline,
      ledgerPath, journal, release: base.release, snapshot, registrationAuthority, fullFrame: terminal,
      observedPages: Object.fromEntries(urls.map((url,index)=>[new URL(url).hostname,observed[index].toString("base64")])) });
  }
  const result={root,kind:"CURRENT_FINITE_NATIVE_FULL_PARENT_CHILD_TEST",runtimeRootHash:packaged.runtimeRootHash,nonceFresh:true,
    nativeAttemptId:pause.attemptId,nativePid:child.pid,sourceResults:2,starts:2,retentionAcknowledgments:ackCount,bodyJournalComparedBeforeAck:true,
    terminalPrefixPreserved:true,comparedTables:comparison.comparedTables,comparedArtifacts:comparison.artifactCount,
    scopedResult,
    actualStarts:1367,actualSourceRequests:483,actualNetworkCalls:0,humanPresenceQualified:false,counted:false,
    limit:"TEST parent and conditional SQL/files comparison. Original canonical day owner remains separate qualification."};
  fs.writeFileSync(path.join(root,"result.json"),JSON.stringify(result,null,2)+"\n",{mode:0o600});console.log("C285_CONNECTED_FINITE_RESULT "+JSON.stringify(result));
}
if(process.argv[2]==="--fixture")await fixture();
else test(c341 ? "C341 native registration, Window Zero and two confined supervised dates"
  : "current finite original native CLI FULL reaches two results, body-journal proof, one ACK and closed terminal prefix",
  {skip:!source||!app||process.platform!=="darwin",timeout:c341?230000:180000},()=>{
    const env={...process.env};delete env.NODE_TEST_CONTEXT;
    const result=spawnSync("/usr/bin/sandbox-exec",["-p","(version 1)(allow default)(deny network*)",process.execPath,fileURLToPath(import.meta.url),"--fixture"],
      {cwd:ROOT,env,encoding:"utf8",timeout:c341?220000:170000,maxBuffer:4*1024*1024});
    process.stdout.write(result.stdout??"");process.stderr.write(result.stderr??"");
    assert.equal(result.error,undefined);assert.equal(result.signal,null);assert.equal(result.status,0);
  });
