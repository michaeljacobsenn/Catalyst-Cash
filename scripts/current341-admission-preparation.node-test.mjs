// Current-source inactive admission/staging only. No production key, grant, capture or claim.
import assert from "node:assert/strict";
import dns from "node:dns";
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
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
  root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"bounded-offline-current341-inactive-admission-")));fs.chmodSync(root,0o700);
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
  assert.equal(verifyCurrent341ProductionCompatibility({receipt,manifest,checkout:applicationRoot,implementation:ROOT}).exactAdmissionPairs,14);
  const changed=JSON.parse(bytes);changed.accounting.grantedStarts=1;
  assert.throws(()=>verifyCurrent341ProductionCompatibility({receipt,manifest:changed,checkout:applicationRoot,implementation:ROOT}),/ADMISSION_RECONSTRUCTION_RECEIPT_REQUIRED/);
  for(const relative of ["shared/a6PilotAllocation.js","src/modules/publicWelcomeBonusCatalog.test.js"]){
    const file=path.join(ROOT,relative),original=fs.readFileSync(file);
    fs.appendFileSync(file,"\n// TEST product tamper must refuse, never an accepted source input\n");
    try{assert.throws(()=>verifyCurrent341ProductionCompatibility({receipt,manifest,checkout:applicationRoot,implementation:ROOT}),/TRACKED_INPUT_DRIFT|INPUT_CLOSURE_MISMATCH/);}
    finally{fs.writeFileSync(file,original);}
  }
});

test("signed selected341 readback survives a settled finite START and rollback preserves it",
  { skip: !mounted, timeout: 180000 }, async t => {
    const { a6FinitePilotProgrammeWindows, A6_C265_FINITE_SOURCE, A6_C265_FINITE_CAPACITY,
      A6_C265_FINITE_CAPACITY_SHA256, A6_C265_FINITE_PILOT_DECISION } = await import("../shared/a6FreshnessCapacity.js");
    const { C267_FINITE_TRANSPORT_POLICY_SHA256 } = await import("./acquisition-prospective-transport-policy.mjs");
    const { finitePilotWindowsForTest } = await import("./test-helpers/finite-pilot-window-fixture.mjs");
    const { createProspectiveRegistrationCaptureUnder } = await import("./acquisition-grant-ledger.mjs");
    const { signCatalogEnvelope } = await import("../shared/catalogEnvelopeSignature.js");
    const { readExecutableSelectionContext, rollbackExecutableSelection, verifyRetainedExecutableSelection } = await import("./option-b-protected-selection.mjs");
    const actualJournalPath = APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl";
    const actualJournal = fs.readFileSync(actualJournalPath);
    const noticeHome = path.join(root, "notice-home");
    const identities = path.join(noticeHome, ".config/catalystcash/catalog-control-v19-identities");
    const captureRoot = path.join(identities, "prospective-integration-TEST-C271");
    fs.mkdirSync(captureRoot, { mode: 0o700, recursive: true });
    const ledger = path.join(captureRoot, "TEST-acquisition-ledger.jsonl");
    const journal = path.join(captureRoot, "TEST-integration-attempts.jsonl");
    const selectedJournal = ledger + ".prospective-integration-attempts.jsonl";
    fs.writeFileSync(ledger, baseline, { flag: "wx", mode: 0o600 });
    fs.writeFileSync(journal, actualJournal, { flag: "wx", mode: 0o600 });
    const sidecars = [".max-location-private.json", ".alltrails-get-location-private.json",
      ".barkbox-location-private.json", ".wix-terminal-location-private.json"];
    for (const suffix of sidecars) if (fs.existsSync(actualJournalPath + suffix))
      fs.copyFileSync(actualJournalPath + suffix, journal + suffix);
    const now = new Date(), start = new Date(now.getTime() - 60000).toISOString();
    const civil = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
      year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const firstDaily = Date.parse(civil + "T14:00:00.000Z");
    const starts = [start, ...Array.from({ length: 7 }, (_v, i) => new Date(firstDaily + (i + 1) * 86400000).toISOString())];
    const first = finitePilotWindowsForTest({ starts, baselineLines: 1367, baselineStarts: 1367,
      baselineSha256: A6_C265_FINITE_SOURCE.ledgerSha256 })[0];
    const programme = a6FinitePilotProgrammeWindows({ ...first, schemaVersion: 15,
      approvalDecision: A6_C265_FINITE_PILOT_DECISION, transportPolicySha256: C267_FINITE_TRANSPORT_POLICY_SHA256,
      baselineLines: 1367, baselineStarts: 1367, baselineSha256: A6_C265_FINITE_SOURCE.ledgerSha256,
      operatingCeilingBefore: 1431, operatingCeiling: 1423, globalCeiling: 1514,
      sourceRecordSha256: A6_C265_FINITE_SOURCE.recordSha256, capacityPolicySha256: A6_C265_FINITE_CAPACITY_SHA256 });
    const q = path.dirname(basisManifestFile).replace(/current341-reconciled-0b15faef-C231$/, "");
    const records = [...JSON.parse(fs.readFileSync(path.join(q, "C265-EXACT-POPULATED-SOURCE-ADOPTION.json"))).records, ...programme];
    const body = Buffer.from(JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/retained-evidence/paypal-cashback-diagnostic-v2-round-1-5.json"))).captures[0].bodyBase64, "base64");
    let dnsCalls = 0;
    t.mock.method(dns.promises, "lookup", async () => { dnsCalls++; return [{ address: "8.8.8.8", family: 4 }]; });
    t.mock.method(https, "request", (_options, callback) => {
      const request = new EventEmitter();
      request.destroy = error => queueMicrotask(() => request.emit("error", error));
      request.end = () => queueMicrotask(() => {
        const response = new PassThrough(); response.statusCode = 200;
        response.headers = { "content-type": "text/html" }; response.setTimeout = () => {};
        callback(response); queueMicrotask(() => response.end(body));
      });
      return request;
    });
    const capture = await createProspectiveRegistrationCaptureUnder({ root: captureRoot, records,
      initialUrl: "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard",
      clock: () => Date.now(), wait: async () => {} });
    await capture.run();
    assert.equal(dnsCalls, 1);
    const grownLedger = fs.readFileSync(ledger), grownJournal = fs.readFileSync(journal);
    assert.equal(grownLedger.toString("utf8").trimEnd().split("\n").length, 1368);
    fs.writeFileSync(selectedJournal, grownJournal, { flag: "wx", mode: 0o600 });
    for (const suffix of sidecars) if (fs.existsSync(journal + suffix))
      fs.copyFileSync(journal + suffix, selectedJournal + suffix);
    // Reuse the original official-host role factory with a disposable runtime and keys.
    process.env.OPTION_B_CANDIDATE_ROOT = packaged.runtimeRoot;
    const { createOfflineRoleAuthority } = await import("./test-helpers/bounded-offline.mjs");
    const selectionRoot = path.join(root, "selected-readback"), stateRoot = path.join(root, "selected-state");
    fs.mkdirSync(selectionRoot, { mode: 0o700 }); fs.mkdirSync(stateRoot, { mode: 0o700 });
    const validFrom = new Date().toISOString(), validUntil = new Date(Date.now() + 30 * 60000).toISOString();
    const binding = { scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", manifestDigest: manifest.manifestDigest,
      appSnapshotCommit: manifest.applicationSnapshotCommit, runtimeRootHash: packaged.runtimeRootHash,
      selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(manifest.sourceGroups),
      releaseBindingHash: "c".repeat(64), lifecycleId: "a6-" + "c".repeat(64),
      authorityId: "a6-" + "c".repeat(64) + "-e1", authorityEpoch: 1,
      releaseBundle: path.join(root, "fixture-release"), releaseBinding: path.join(root, "fixture-release-binding.json"),
      validFrom, validUntil };
    const role = await createOfflineRoleAuthority(root, binding);
    const pair = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const publicKey = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64url");
    const privateKey = pair.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url");
    const allocation = { schemaVersion: 6, type: "a6-pilot-start-allocation", allocationId: "C271-TEST",
      ...Object.fromEntries(["appSnapshotCommit", "manifestDigest", "runtimeRootHash", "selectionHash", "sourceGroupsHash", "releaseBindingHash"].map(k => [k, binding[k]])),
      ledgerPath: APPROVED_ACQUISITION_LEDGER, ledgerPrefixSha256: sha(baseline), ledgerPrefixRecords: 1367, ledgerPrefixStarts: 1367,
      globalConsumedStarts: 1367, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
      futurePilotStarts: 20, futureGroupStarts: [10, 10], choiceARemainingStarts: 44, reserveStarts: 31,
      globalCeiling: 1514, capacity: A6_C265_FINITE_CAPACITY, acquisitionWindow: programme[0] };
    const unsigned = { schemaVersion: 3, type: "governed-bounded-pilot-authorization", mode: "OFFLINE_QUALIFICATION",
      ...binding, supersedes: null, policyHash: "e".repeat(64), watcherTrustHash: "f".repeat(64),
      watcherPrincipalId: "test-C271-watcher", selectionAllowed: true, closedAggregates: true, revoked: false,
      ledgerPath: ledger, stateRoot, qualificationPublicKey: publicKey, allocation,
      roles: { ...role.roles, watcherPrincipalId: "test-C271-watcher", revocationAuthorityId: "test-revocation-authority",
        appSignerKeyId: "test-C271-signer" },
      roleAuthorizations: role.roleAuthorizations, revocationAuthorization: role.revocationAuthorization,
      watcherEnvironment: { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: role.trustStorePath,
        CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: role.trustStoreCanonicalHash,
        CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: path.join(root, "unused-transport-key"),
        CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: path.join(root, "unused-transport-trust"),
        CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: "f".repeat(64) },
      offlineTransport: { body: "TEST only", log: path.join(root, "unused-transport-log") } };
    const { signTestStandingPolicy } = await import("./test-helpers/a6-standing-test-signer.mjs");
    unsigned.standingPolicy = await signTestStandingPolicy(unsigned, { now: new Date(validFrom),
      windowStart: validFrom, windowEnd: validUntil });
    const signed = await signCatalogEnvelope(unsigned, { keyId: "test-C271-signer", privateKeyPkcs8: privateKey });
    const authorityFile = path.join(root, "authority.json"), authorityBytes = Buffer.from(JSON.stringify(signed));
    fs.writeFileSync(authorityFile, authorityBytes, { flag: "wx", mode: 0o600 });
    fs.writeFileSync(path.join(selectionRoot, "current.json"), JSON.stringify({ stageDirectory: stage.directory,
      selectionHash: stage.selectionHash, authorityFile, authorityHash: sha(authorityBytes),
      authorityBase64: authorityBytes.toString("base64"), previousBase64: null }), { flag: "wx", mode: 0o600 });
    const selected = await readExecutableSelectionContext(selectionRoot);
    assert.equal(selected.stage.selectionHash, stage.selectionHash);
    assert.equal(selected.executionAuthority, false);
    const pointerFile = path.join(selectionRoot, "current.json"), pointerBytes = fs.readFileSync(pointerFile);
    const replaceAuthority = async value => {
      const replacement = await signCatalogEnvelope(value, { keyId: "test-C271-signer", privateKeyPkcs8: privateKey });
      const content = Buffer.from(JSON.stringify(replacement));
      fs.writeFileSync(authorityFile, content);
      fs.writeFileSync(pointerFile, JSON.stringify({ ...JSON.parse(pointerBytes), authorityHash: sha(content),
        authorityBase64: content.toString("base64") }));
    };
    const badAllocation = { ...unsigned, allocation: { ...allocation, ledgerPrefixSha256: "e".repeat(64) } };
    badAllocation.standingPolicy = await signTestStandingPolicy(badAllocation, { now: new Date(validFrom),
      windowStart: validFrom, windowEnd: validUntil });
    await replaceAuthority(badAllocation);
    await assert.rejects(readExecutableSelectionContext(selectionRoot), /prefix|allocation/i);
    fs.writeFileSync(authorityFile, authorityBytes); fs.writeFileSync(pointerFile, pointerBytes);
    const corrupted = Buffer.from(grownJournal); corrupted[100] ^= 1;
    fs.writeFileSync(selectedJournal, corrupted);
    await assert.rejects(readExecutableSelectionContext(selectionRoot), /ADMISSION_SOURCE_CLOSEOUT_PREFIX_CHANGED/);
    fs.writeFileSync(selectedJournal, grownJournal);
    const forged = JSON.parse(authorityBytes); forged.signature.value = (forged.signature.value[0] === "A" ? "B" : "A") + forged.signature.value.slice(1);
    const forgedBytes = Buffer.from(JSON.stringify(forged));
    fs.writeFileSync(authorityFile, forgedBytes);
    fs.writeFileSync(pointerFile, JSON.stringify({ ...JSON.parse(pointerBytes), authorityHash: sha(forgedBytes),
      authorityBase64: forgedBytes.toString("base64") }));
    await assert.rejects(readExecutableSelectionContext(selectionRoot), /signature invalid/);
    fs.writeFileSync(authorityFile, authorityBytes); fs.writeFileSync(pointerFile, pointerBytes);
    fs.mkdirSync(ledger + ".lock", { mode: 0o700 });
    await assert.rejects(readExecutableSelectionContext(selectionRoot), /ADMISSION_SOURCE_CLOSEOUT_PREFIX_CHANGED/);
    fs.writeFileSync(path.join(identities, "bounded-pilot-authorization.json"), authorityBytes, { flag: "wx", mode: 0o600 });
    t.mock.method(os, "homedir", () => noticeHome);
    assert.equal((await verifyRetainedExecutableSelection(stage.directory, "wake")).selectionHash, stage.selectionHash);
    // The original restore-only verifier retains its scope after this TEST clock
    // passes source freshness and the short authority and role validity windows.
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 6 * 86400000 });
    await assert.rejects(readExecutableSelectionContext(selectionRoot), /authority time invalid/);
    const badStanding = structuredClone(unsigned);
    const signature = badStanding.standingPolicy.reviewerAuthorization.signatureBase64;
    badStanding.standingPolicy.reviewerAuthorization.signatureBase64 = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    await replaceAuthority(badStanding);
    await assert.rejects(rollbackExecutableSelection({ root: selectionRoot, authorityFile }), /a6_standing_role_signature_invalid/);
    fs.writeFileSync(authorityFile, authorityBytes); fs.writeFileSync(pointerFile, pointerBytes);
    const rolledBack = await rollbackExecutableSelection({ root: selectionRoot, authorityFile });
    assert.equal(rolledBack.state, "ROLLED_BACK");
    for (const command of ["status", "copy"]) {
      const retained = await verifyRetainedExecutableSelection(stage.directory, command);
      assert.equal(retained.selectionHash, stage.selectionHash);
    }
    for (const command of ["wake", "resend"])
      await assert.rejects(verifyRetainedExecutableSelection(stage.directory, command), /authority time invalid/);
    assert.deepEqual(fs.readFileSync(ledger), grownLedger);
    assert.deepEqual(fs.readFileSync(selectedJournal), grownJournal);
    assert.equal(fs.existsSync(ledger + ".lock"), true);
    assert.deepEqual(fs.readFileSync(APPROVED_ACQUISITION_LEDGER), baseline);
    assert.deepEqual(fs.readFileSync(actualJournalPath), actualJournal);
    console.log("C271_SELECTED_CONTINUATION_TEST " + JSON.stringify({ actualStarts: 1367, disposableStarts: 1368,
      programmeSourceOutcomeDurable: true, signatureVerified: true, selectedReadback: true, retainedLockRefused: true,
      restoreOnlySucceeded: true, sourceAndAuthorityExpiredForTest: true, schema3StandingPolicyExpired: true,
      expiredStandingTamperRefused: true, expiredNoticeDispatchRefused: true, expiredNoticeReadbackSucceeded: true,
      forgedSignatureAndCounterAndPrefixRefused: true, noAccountingRollback: true, counted: false, productionAuthority: false }));
  });
