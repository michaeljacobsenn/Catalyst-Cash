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
import {buildCurrent341AdmissionPreparation,validateCurrent341AdmissionPreparation} from "./option-b-current-inventory-operational.mjs";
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
  basisManifestFile=path.join(evidenceRoot,"current341-reconciled-9c344b-C120/manifest.json");
  basisBefore=fs.readFileSync(basisManifestFile);
  root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"current341-inactive-admission-")));fs.chmodSync(root,0o700);
  const implementationCommit=execFileSync("git",["rev-parse","HEAD"],{cwd:ROOT,encoding:"utf8"}).trim();
  const tuple=createExactTuple({applicationRoot,implementationRoot:ROOT,
    applicationCommit:"9c344bf93cc6e9bd0c1e6bf2f7045dce48d576c8",implementationCommit});
  packaged=await prepareK1ProductionFullPackage({source,output:path.join(root,"package"),exactTuple:tuple,applicationRoot});
  bytes=await buildCurrent341AdmissionPreparation({basisManifestFile,applicationRoot,runtimeRoot:packaged.runtimeRoot,preparedAt:new Date().toISOString()});
  manifest=JSON.parse(bytes);
  console.log("C217_INACTIVE_ADMISSION_FIXTURE "+JSON.stringify({root,head:implementationCommit,runtimeRootHash:packaged.runtimeRootHash,
    manifestDigest:manifest.manifestDigest,actualStarts:884,counted:false}));
}, {timeout:180000});
after(()=>{
  if(!mounted)return;
  assert.deepEqual(fs.readFileSync(APPROVED_ACQUISITION_LEDGER),baseline);
  assert.deepEqual(fs.readFileSync(basisManifestFile),basisBefore);
  console.log("C217_INACTIVE_ADMISSION_NO_LIVE_MUTATION "+JSON.stringify({actualLedgerSha256:sha(baseline),actualStarts:884,
    grantsRenewed:false,signed:false,selected:false,captured:false,scheduled:false,counted:false}));
});
const check=value=>validateCurrent341AdmissionPreparation({bytes:value,applicationRoot,runtimeRoot:packaged.runtimeRoot});
const mutate=edit=>{const value=JSON.parse(bytes);edit(value);delete value.manifestDigest;return Buffer.from(JSON.stringify({...value,manifestDigest:sha256Canonical(value)},null,2)+"\n");};
test("current341 admission preparation reconstructs current source without renewing expired authority",{skip:!mounted,timeout:180000},async()=>{
  const checked=await check(bytes);
  assert.equal(checked.operationalAuthorization,false);assert.equal(checked.executionAuthority,false);assert.equal(checked.authorizedStarts,0);
  assert.equal(manifest.accounting.baselineStarts,884);assert.equal(manifest.accounting.operatingCeiling,913);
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
  assert.equal(fs.existsSync(path.join(root,"current.json")),false);
});
for(const fault of ["ACTIVE_LABEL","TEST_DERIVATIVE","SOURCE_CHANGED","OPERATING_1133","INPUT_HASH_CHANGED","BASELINE_RESET"]){
  test("self-consistent "+fault+" cannot replace reconstructed inactive admission",{skip:!mounted,timeout:180000},async()=>{
    const corrupted=mutate(value=>{
      if(fault==="ACTIVE_LABEL")value.authorityStatus="ACTIVE";
      if(fault==="TEST_DERIVATIVE")value.testDerivation={operationalAuthorization:false};
      if(fault==="SOURCE_CHANGED")value.selectedRecords[0].sourceUrl="https://attacker.invalid/";
      if(fault==="OPERATING_1133")value.accounting.operatingCeiling=1133;
      if(fault==="INPUT_HASH_CHANGED")value.inputs.executableWatcherInputs["scripts/acquisition-grant-ledger.mjs"]="0".repeat(64);
      if(fault==="BASELINE_RESET")value.accounting.baselineStarts=600;
    });
    await assert.rejects(check(corrupted),/ADMISSION_INACTIVE_NONTEST_REQUIRED|ADMISSION_RECONSTRUCTION_MISMATCH|ADMISSION_BASELINE_REFUSED/);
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
