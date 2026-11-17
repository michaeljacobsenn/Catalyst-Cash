// Current-source inactive admission/staging only. No production key, grant, capture or claim.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {before,after,test} from "node:test";
import {createExactTuple} from "./freshness-exact-tuple.mjs";
import {prepareK1ProductionFullPackage} from "./freshness-k1-production-full-package.mjs";
import {buildCurrent341AdmissionPreparation,validateCurrent341AdmissionPreparation,verifyCurrent341ProductionCompatibility} from "./option-b-current-inventory-operational.mjs";
import {stageK1ProductionExecutableSelection,verifyExecutableSelection,requireReconciledOperationalPreparation} from "./option-b-protected-selection.mjs";
import {APPROVED_ACQUISITION_LEDGER} from "./acquisition-approved-extension.mjs";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const applicationRoot=process.env.CURRENT341_TEST_APPLICATION_ROOT,priorRuntime=process.env.CURRENT341_TEST_PRIOR_RUNTIME;
const evidenceRoot=process.env.CURRENT341_TEST_EVIDENCE_ROOT,source=process.env.C214_READONLY_NATIVE_SOURCE;
const mounted=!!(applicationRoot&&priorRuntime&&evidenceRoot&&source);
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
let root,packaged,bytes,manifest,baseline,basisBefore,basisManifestFile,stage;
before(async()=>{
  if(!mounted)return;
  baseline=fs.readFileSync(APPROVED_ACQUISITION_LEDGER);
  basisManifestFile=path.join(evidenceRoot,"current341-reconciled-0b15faef-C231/manifest.json");
  basisBefore=fs.readFileSync(basisManifestFile);
  root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"current341-inactive-admission-")));fs.chmodSync(root,0o700);
  const implementationCommit=execFileSync("git",["rev-parse","HEAD"],{cwd:ROOT,encoding:"utf8"}).trim();
  const tuple=createExactTuple({applicationRoot,implementationRoot:ROOT,
    applicationCommit:"0b15faef8fe9005d46d1fe034dc7ddc481ba1d17",implementationCommit});
  packaged=await prepareK1ProductionFullPackage({source,output:path.join(root,"package"),exactTuple:tuple,applicationRoot});
  bytes=await buildCurrent341AdmissionPreparation({basisManifestFile,applicationRoot,runtimeRoot:packaged.runtimeRoot,preparedAt:new Date().toISOString()});
  manifest=JSON.parse(bytes);
  console.log("C217_INACTIVE_ADMISSION_FIXTURE "+JSON.stringify({root,head:implementationCommit,runtimeRootHash:packaged.runtimeRootHash,
    manifestDigest:manifest.manifestDigest,actualStarts:baseline.toString("utf8").trimEnd().split("\n").length,counted:false}));
}, {timeout:180000});
after(()=>{
  if(!mounted)return;
  assert.deepEqual(fs.readFileSync(APPROVED_ACQUISITION_LEDGER),baseline);
  assert.deepEqual(fs.readFileSync(basisManifestFile),basisBefore);
  console.log("C217_INACTIVE_ADMISSION_NO_LIVE_MUTATION "+JSON.stringify({actualLedgerSha256:sha(baseline),actualStarts:baseline.toString("utf8").trimEnd().split("\n").length,
    grantsRenewed:false,signed:false,selected:false,captured:false,scheduled:false,counted:false}));
});
const check=value=>validateCurrent341AdmissionPreparation({bytes:value,applicationRoot,runtimeRoot:packaged.runtimeRoot});
const mutate=edit=>{const value=JSON.parse(bytes);edit(value);delete value.manifestDigest;return Buffer.from(JSON.stringify({...value,manifestDigest:sha256Canonical(value)},null,2)+"\n");};
test("current341 admission preparation reconstructs current source without renewing expired authority",{skip:!mounted,timeout:180000},async()=>{
  const checked=await check(bytes);
  assert.equal(checked.operationalAuthorization,false);assert.equal(checked.executionAuthority,false);assert.equal(checked.authorizedStarts,0);
  assert.equal(manifest.accounting.baselineStarts,baseline.toString("utf8").trimEnd().split("\n").length);
  assert.equal(manifest.accounting.operatingCeiling,1431);assert.equal(manifest.accounting.maximumPilotStarts,10);
  assert.deepEqual(manifest.accounting.inactiveFiniteProgrammeEnvelope,{
    schemaVersion:1,state:"INACTIVE_NO_APPROVAL_OR_WINDOW_DATES",windows:8,maximumStarts:56,maximumGeneralStarts:36,
    maximumScopedStarts:20,maximumScopedGroupStarts:[10,10],maximumPostProgrammeStarts:manifest.accounting.baselineStarts+56,
    globalCeiling:1514,generalCeiling:1411,reservationStarts:103,programmeReservation:72,safetyReservation:31,authorizedStarts:0});
  assert.equal(manifest.testDerivation,undefined);assert.equal(manifest.sourceCloseout.ledgerSha256,sha(baseline));
  assert.equal(manifest.sourceCloseout.settledTargets,137);
  assert.equal(manifest.sourceCloseout.sourceHttpHealthIsPilotPublicationProof,false);
  assert.equal(manifest.preparationQualification.builder,"option-b-current-inventory-admission-preparation/v3");
  assert.equal(manifest.accounting.capacityStatus,"EXPIRED");assert.equal(manifest.accounting.grantedStarts,0);
  assert.equal(manifest.recordInventory.recordDenominator,341);assert.equal(manifest.selectedRecords.length,2);
  requireReconciledOperationalPreparation(manifest);
});
test("genuine current-source package stages disabled341 selection with the canonical selector",{skip:!mounted,timeout:180000},async()=>{
  const manifestFile=path.join(root,"admission-manifest.json");fs.writeFileSync(manifestFile,bytes,{flag:"wx",mode:0o600});
  stage=await stageK1ProductionExecutableSelection({output:path.join(root,"inactive-selection"),candidateRoot:packaged.runtimeRoot,
    manifestFile,frozenApp:applicationRoot,priorRuntime,fullPlist:path.join(ROOT,"scripts/test-fixtures/qualified-full.plist")});
  assert.equal(stage.config.Disabled,true);assert.equal(stage.scheduled,false);assert.equal(stage.productionPackage.runtimeRootHash,packaged.runtimeRootHash);
  assert.equal(stage.manifestDigest,manifest.manifestDigest);
  const readback=await verifyExecutableSelection(stage.directory);assert.equal(readback.selectionHash,stage.selectionHash);
  assert.equal(readback.config.Disabled,true);assert.equal(readback.scheduled,false);
  assert.equal(fs.existsSync(path.join(root,"current.json")),false);
});
for(const fault of ["ACTIVE_LABEL","TEST_DERIVATIVE","SOURCE_CHANGED","OPERATING_1133","INPUT_HASH_CHANGED","BASELINE_RESET","ENVELOPE_AS_GRANT","OCCURRENCE_56","SOURCE_PREFIX","ARTIFACT_HASH","FUTURE_APPROVAL"]){
  test("self-consistent "+fault+" cannot replace reconstructed inactive admission",{skip:!mounted,timeout:180000},async()=>{
    const corrupted=mutate(value=>{
      if(fault==="ACTIVE_LABEL")value.authorityStatus="ACTIVE";
      if(fault==="TEST_DERIVATIVE")value.testDerivation={operationalAuthorization:false};
      if(fault==="SOURCE_CHANGED")value.selectedRecords[0].sourceUrl="https://attacker.invalid/";
      if(fault==="OPERATING_1133")value.accounting.operatingCeiling=1133;
      if(fault==="INPUT_HASH_CHANGED")value.inputs.executableWatcherInputs["scripts/acquisition-grant-ledger.mjs"]="0".repeat(64);
      if(fault==="BASELINE_RESET")value.accounting.baselineStarts=600;
      if(fault==="ENVELOPE_AS_GRANT")value.accounting.inactiveFiniteProgrammeEnvelope.authorizedStarts=56;
      if(fault==="OCCURRENCE_56")value.accounting.maximumPilotStarts=56;
      if(fault==="SOURCE_PREFIX")value.sourceCloseout.journalSha256="0".repeat(64);
      if(fault==="ARTIFACT_HASH")value.sourceCloseout.publicObservationSha256="0".repeat(64);
      if(fault==="FUTURE_APPROVAL")value.accounting.inactiveFiniteProgrammeEnvelope.approvedAt=new Date().toISOString();
    });
    await assert.rejects(check(corrupted),fault==="BASELINE_RESET"
      ? /ADMISSION_SOURCE_CLOSEOUT_PREFIX_CHANGED/
      : /ADMISSION_INACTIVE_NONTEST_REQUIRED|ADMISSION_RECONSTRUCTION_MISMATCH|ADMISSION_BASELINE_REFUSED/);
  });
}
test("repaired selection digest cannot substitute caller package identity",{skip:!mounted,timeout:180000},async()=>{
  const file=path.join(stage.directory,"selection.json"),original=fs.readFileSync(file),value=JSON.parse(original);
  value.productionPackage.runtimeRootHash="0".repeat(64);
  const{selectionHash:_hash,...body}=value;
  fs.writeFileSync(file,JSON.stringify({...body,selectionHash:sha(Buffer.from(JSON.stringify(body,null,2)+"\n"))},null,2)+"\n");
  try{await assert.rejects(verifyExecutableSelection(stage.directory),/PRODUCTION_PACKAGE_SELECTION_CHANGED/);}
  finally{fs.writeFileSync(file,original);}
});
test("preparation refuses caller accessors or proxies before any path access",async()=>{
  let hooks=0;const input={basisManifestFile:"/never-open",applicationRoot:"/never-open",runtimeRoot:"/never-open",preparedAt:new Date().toISOString()};
  Object.defineProperty(input,"runtimeRoot",{enumerable:true,get(){hooks++;throw Error("forbidden hook");}});
  const proxy=new Proxy({},{ownKeys(){hooks++;return[];},getPrototypeOf(){hooks++;return Object.prototype;}});
  for(const value of [input,proxy,{...Object.fromEntries(Object.keys(input).filter(k=>k!=="runtimeRoot").map(k=>[k,"/never-open"])),callback(){hooks++;}}])
    await assert.rejects(buildCurrent341AdmissionPreparation(value),/ADMISSION_OWN_DATA_REQUIRED/);
  assert.equal(hooks,0);
});

test("a caller cannot mint or copy the genuine production compatibility receipt",()=>{
  for(const receipt of [null,{},Object.freeze({type:"verified-current341-inactive-admission-preparation",authorizedStarts:0})])
    assert.throws(()=>verifyCurrent341ProductionCompatibility({receipt,manifest:{manifestDigest:"a".repeat(64)},checkout:"/never-open",implementation:ROOT}),/ADMISSION_RECONSTRUCTION_RECEIPT_REQUIRED/);
});
test("a genuine receipt does not admit mutated product or manifest bytes",{skip:!mounted,timeout:180000},async()=>{
  const receipt=await check(bytes);
  assert.equal(verifyCurrent341ProductionCompatibility({receipt,manifest,checkout:applicationRoot,implementation:ROOT}).exactAdmissionPairs,3);
  const changed=JSON.parse(bytes);changed.accounting.grantedStarts=1;
  assert.throws(()=>verifyCurrent341ProductionCompatibility({receipt,manifest:changed,checkout:applicationRoot,implementation:ROOT}),/ADMISSION_RECONSTRUCTION_RECEIPT_REQUIRED/);
  const file=path.join(ROOT,"shared/a6PilotAllocation.js"),original=fs.readFileSync(file);
  fs.appendFileSync(file,"\n// TEST product tamper must refuse, never an accepted source input\n");
  try{assert.throws(()=>verifyCurrent341ProductionCompatibility({receipt,manifest,checkout:applicationRoot,implementation:ROOT}),/TRACKED_INPUT_DRIFT|INPUT_CLOSURE_MISMATCH/);}
  finally{fs.writeFileSync(file,original);}
});
