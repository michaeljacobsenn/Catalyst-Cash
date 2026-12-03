// The pilot's production environment: the one module that binds the accepted components to the
// real ten-source pilot. `freshness-pilot-anchor-renewal.mjs` and `freshness-pilot-daily-cycle.mjs`
// import it — only through `freshness-pilot-environment-loader.mjs`, which first proves the
// checkout is exactly the configured snapshot — and it hands them:
//
//   - the **capture**: the staged, sealed candidate runtime's own FULL run, launched by the
//     accepted anchor launcher so acquisition accounting is installed in the child before it can
//     fetch (`freshness-anchor-launcher.mjs`);
//   - the **runtime ledger**: the pilot state root's catalog ledger, opened by the runtime's own
//     verified opener against pinned trust, and the reads the renewal needs of it;
//   - the **assembly inputs**: the plan the pilot has registered, the cohort's records, the
//     receipts the metered attempt captured for the cohort's sources, and the official-host
//     evidence the runtime has verified for those sources — read through the runtime's own
//     readers, never reconstructed;
//   - the **record-judge signing custody**: a credential *reference*, resolved and checked by the
//     runtime's own custody loader (`loadOfficialHostSigningContext`), which requires the exact
//     judge credential file beside its pinned trust store and a key that matches the pinned
//     fingerprint. No key material is configured here, printed, or held by the caller;
//   - for the composed day, **registration** (the runtime's `tools/sync-record-release.mjs`),
//     the **scoped run** (the scheduler's own target: the protected selector's `--supervised`)
//     and the **acceptance allocation**.
//
// Everything it needs is named by one protected descriptor, `<renewal root>/pilot-environment.json`
// (0600, owner, one link). Every input that could be missing or mismatched is checked when the
// environment is bound — before the renewal claims its day, before anything is captured and
// before anything is signed — and refuses with a named code.
//
// It owns no compiler, no accounting, no delegation logic and no signing policy: those stay in
// the accepted modules it calls. It installs, schedules and activates nothing.
import { readPilotRenewalCapturePlan } from "./runtime-patches/pilot-anchor/renewal-input-plan.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { inspectPilotReadonlySnapshot } from "./freshness-pilot-readonly-snapshot.mjs";
import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { anchorCaptureAttempt } from "./freshness-anchor-launcher.mjs";
import { runtimeLedgerQueries } from "./freshness-pilot-anchor-renewal.mjs";
import { verifyRuntime } from "./option-b-installation-contract.mjs";
import { PILOT_GUIDANCE_CONTRACT_VERSION } from "./freshness-pilot-bootstrap.mjs";
import { assertPilotPlanUsableAt } from "./freshness-pilot-plan-projection.mjs";
import { assertPilotProofSpecCovers, pilotProofSpecRecord, validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";


const originalAcknowledgements = new WeakMap(),originalRegistrationExecutions=new WeakMap(),originalPromotionWrites=new WeakMap();
export function readOriginalPilotRegistrationExecution(result,operation){
  const record=originalRegistrationExecutions.get(result);if(!record||record.operation!==operation)fail("ORIGINAL_REGISTRATION_EXECUTION_REQUIRED");
  return Object.freeze({...record});
}
export function readOriginalPilotPromotionWrite(receipt,operation){
  const record=originalPromotionWrites.get(receipt);if(!record||record.operation!==operation)fail("ORIGINAL_PROMOTION_WRITER_REQUIRED");
  return Object.freeze({...record,identity:Object.freeze([...record.identity])});
}
const originalTestFullEvidenceChecks = new WeakMap();
const originalCaptures = new WeakMap(), originalEnvironments = new WeakMap(), startupBindings = new WeakMap(), fullBindings = new WeakMap();
export function inspectOriginalPilotTestStartupBinding(binding) {
  const state = startupBindings.get(binding);
  if (!state || !["CLOSED", "STARTUP_ATTEMPTED"].includes(state.phase)) fail("ORIGINAL_STARTUP_BINDING_REQUIRED");
  return state.metadata;
}
export function isOriginalPilotTestStartupCapture(capture) {
  return originalCaptures.get(capture)?.phase === "CLOSED";
}
export function inspectOriginalPilotTestStartupEnvironment(environment) {
  const state = originalEnvironments.get(environment);
  if (!state) fail("ORIGINAL_STARTUP_ENVIRONMENT_REQUIRED");
  return Object.freeze({ phase: state.phase, result: state.result ?? null, executionAuthority: false, captureAllowed: false });
}
/** Explicit confined TEST preparation; no claim, launch, source START, signature or production authority. */
export async function prepareOriginalPilotTestStartupEnvironment(environment) {
  const state = originalEnvironments.get(environment);
  if (!state || state.phase !== "OPEN") fail("ORIGINAL_STARTUP_ENVIRONMENT_REQUIRED");
  const ownership = await import("./freshness-pilot-day-state.mjs");
  const stable = ownership.assertPilotTestDayConfinement(state.config, {});
  if (stable.signingPath !== "K1_SUPERVISED" || state.config.expectedSourceCount !== 2 || state.config.maximumStarts !== 4
    || state.launch?.preloadByArgument !== true || (state.launch?.commandPrefix?.length ?? 0) !== 0
    || !state.descriptor.runtime.root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || fs.realpathSync(state.descriptor.runtime.root) !== state.descriptor.runtime.root) fail("ORIGINAL_STARTUP_TEST_CONFINEMENT_REQUIRED");
  state.phase = "PREPARATION_ATTEMPTED";
  try {
    const latestBefore = runtimeLedgerQueries(state.ledger).latestPublishedFullAttemptId();
    const sourceIds = registeredSources(state.ledger).map(source => source.sourceId).sort();
    if (sourceIds.length !== 2 || new Set(sourceIds).size !== 2) fail("ORIGINAL_STARTUP_SOURCE_SCOPE_REFUSED");
    state.ledger.close();
    const database = path.join(stable.stateRoot, "catalog-control.sqlite");
    for (const suffix of ["-wal", "-shm", "-journal"]) if (fs.existsSync(database + suffix)) fail("ORIGINAL_STARTUP_DATABASE_NOT_CLOSED");
    if (fs.existsSync(path.join(stable.stateRoot, ".run-lock"))) fail("ORIGINAL_STARTUP_LOCK_PRESENT");
    const observed = await inspectPilotReadonlySnapshot(stable.stateRoot, ({ db }) => ({
      latest: runtimeLedgerQueries({ db }).latestPublishedFullAttemptId(),
      sourceIds: db.prepare("SELECT source_id FROM sources WHERE active=1 ORDER BY source_id").all().map(row => row.source_id),
    }));
    if (observed.value.latest !== latestBefore || JSON.stringify(observed.value.sourceIds) !== JSON.stringify(sourceIds))
      fail("ORIGINAL_STARTUP_CLOSED_METADATA_CHANGED");
    state.metadata = Object.freeze({ config: stable, runtimeRoot: state.descriptor.runtime.root,
      runtimeRootHash: state.descriptor.runtime.rootHash, sourceIds: Object.freeze(sourceIds), latestBefore,
      databaseSha256: observed.observation.databaseSha256, openingStarts: readAcquisitionLedger(stable.ledgerPath).starts });
    state.binding = Object.freeze({}); startupBindings.set(state.binding, state); state.phase = "CLOSED";
    return Object.freeze({ closed: true, executionAuthority: false, captureAllowed: false });
  } catch (error) {
    try { state.ledger.close(); } finally { state.phase = "PREPARATION_REFUSED"; }
    throw error;
  }
}

export function inspectOriginalPilotTestFullBinding(binding) {
  const state = fullBindings.get(binding);
  if (!state || !["FULL_CLOSED", "FULL_ATTEMPTED"].includes(state.phase)) fail("ORIGINAL_FULL_BINDING_REQUIRED");
  return state.metadata;
}
/** Rechecks only an existing private FULL binding; no returned launch or continuation authority. */
export async function recheckOriginalPilotTestFullBinding(binding) {
  const state = fullBindings.get(binding);
  if (!state || !["FULL_CLOSED", "FULL_ATTEMPTED"].includes(state.phase)) fail("ORIGINAL_FULL_BINDING_REQUIRED");
  const current = await state.authenticateFull({ descriptor: state.descriptor, config: state.metadata.config });
  if (JSON.stringify(current) !== JSON.stringify(state.metadata.fullEvidence)) fail("ORIGINAL_FULL_CONFIGURATION_CHANGED");
  return state.metadata.fullEvidence;
}
export function isOriginalPilotTestFullCapture(capture) {
  return originalCaptures.get(capture)?.phase === "FULL_CLOSED";
}
export function inspectOriginalPilotTestFullEnvironment(environment) {
  const state = originalEnvironments.get(environment);
  if (!state) fail("ORIGINAL_FULL_ENVIRONMENT_REQUIRED");
  return Object.freeze({ phase: state.phase, result: state.result ?? null, normalRenewalResult: state.normalRenewalResult ?? null, signedFacts: state.signedFacts?.map(fact => ({ recordId: fact.recordId, sha256: fact.sha256, evidencePersisted: fact.evidencePersisted })) ?? [], childObservation: state.childObservation ?? null,
    executionAuthority: false, captureAllowed: false });
}
export function assertOriginalPilotTestFullEvidence(evidence) {
  const assertFiles = originalTestFullEvidenceChecks.get(evidence);
  if (!assertFiles) fail("ORIGINAL_FULL_CONFIGURATION_REQUIRED");
  assertFiles(evidence);
}

export async function prepareOriginalPilotTestFullEnvironment(environment) {
  return prepareOriginalObservedTestFull(environment, false);
}
export async function prepareOriginalPilotK2TestFullRegistrationEnvironment(environment) {
  const setup = await prepareOriginalObservedTestFull(environment, true);
  const state = originalEnvironments.get(environment);
  state.normalRenewal = true;
  state.signingTest = true;
  state.registrationTest = true;
  state.signedFacts = [];
  return setup;
}
export function readOriginalPilotK2TestPreparedFull(root, environment) {
  const state = originalEnvironments.get(environment);
  if (!state?.k2Test || state.renewalRoot !== root || state.phase !== "FULL_CLOSED")
    fail("ORIGINAL_K2_TEST_FULL_ENVIRONMENT_REQUIRED");
  assertOriginalPilotTestFullEvidence(state.metadata.fullEvidence);
  return state.metadata.fullEvidence;
}
async function prepareOriginalObservedTestFull(environment, k2) {
  const state = originalEnvironments.get(environment);
  if (!state || state.phase !== "OPEN") fail("ORIGINAL_FULL_ENVIRONMENT_REQUIRED");
  const ownership = await import("./freshness-pilot-day-state.mjs");
  const stable = ownership.assertPilotTestDayConfinement(state.config, {});
  if (stable.signingPath !== (k2 ? "K2_DELEGATED" : "K1_SUPERVISED") || state.config.expectedSourceCount !== 2 || state.config.maximumStarts !== 4
    || state.launch?.preloadByArgument !== true || (state.launch?.commandPrefix?.length ?? 0) !== 0
    || !state.descriptor.runtime.root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || fs.realpathSync(state.descriptor.runtime.root) !== state.descriptor.runtime.root) fail("ORIGINAL_FULL_TEST_CONFINEMENT_REQUIRED");
  state.phase = "FULL_PREPARATION_ATTEMPTED";
  try {
    const latestBefore = runtimeLedgerQueries(state.ledger).latestPublishedFullAttemptId();
    const registered = registeredSources(state.ledger), sourceIds = registered.map(source => source.sourceId).sort();
    const sourceUrls = registeredPrimarySourceUrls(registered);
    if (sourceIds.length !== 2 || new Set(sourceIds).size !== 2) fail("ORIGINAL_FULL_SOURCE_SCOPE_REFUSED");
    state.ledger.close();
    const database = path.join(stable.stateRoot, "catalog-control.sqlite");
    for (const suffix of ["-wal", "-shm", "-journal"]) if (fs.existsSync(database + suffix)) fail("ORIGINAL_FULL_DATABASE_NOT_CLOSED");
    if (fs.existsSync(path.join(stable.stateRoot, ".run-lock"))) fail("ORIGINAL_FULL_LOCK_PRESENT");
    const observed = await inspectPilotReadonlySnapshot(stable.stateRoot, ({ db }) => ({
      latest: runtimeLedgerQueries({ db }).latestPublishedFullAttemptId(),
      sourceIds: db.prepare("SELECT source_id FROM sources WHERE active=1 ORDER BY source_id").all().map(row => row.source_id),
    }));
    if (observed.value.latest !== latestBefore || JSON.stringify(observed.value.sourceIds) !== JSON.stringify(sourceIds))
      fail("ORIGINAL_FULL_CLOSED_METADATA_CHANGED");
    state.metadata = Object.freeze({ config: stable, runtimeRoot: state.descriptor.runtime.root,
      runtimeRootHash: state.descriptor.runtime.rootHash, sourceIds: Object.freeze(sourceIds), sourceUrls, latestBefore,
      databaseSha256: observed.observation.databaseSha256, openingStarts: readAcquisitionLedger(stable.ledgerPath).starts });
    const { originalFullTestInputOverlayPackage } = await import("./freshness-k1-original-full-input-overlays.mjs");
    const bindings = await import("./test-helpers/current884-original-full-binding.mjs");
    const authenticate = k2 ? bindings.authenticateCurrent884K2TestFullConfiguration : bindings.authenticateCurrent884OriginalFullConfiguration;
    const fullEvidence = await authenticate({ descriptor: state.descriptor, config: stable });
    originalTestFullEvidenceChecks.set(fullEvidence, k2
      ? bindings.assertCurrent884K2TestFullConfigurationFiles : bindings.assertCurrent884OriginalFullConfigurationFiles);
    state.authenticateFull = authenticate;
    state.k2Test = k2;
    state.metadata = Object.freeze({ ...state.metadata, fullEvidence, runOverlay: originalFullTestInputOverlayPackage(state.metadata.runtimeRoot).descriptor });
    state.binding = Object.freeze({}); fullBindings.set(state.binding, state); state.phase = "FULL_CLOSED";
    return Object.freeze({ closed: true, executionAuthority: false, captureAllowed: false });
  } catch (error) {
    try { state.ledger.close(); } finally { state.phase = "FULL_PREPARATION_REFUSED"; }
    throw error;
  }
}


/** Fixed production binding only; this closes the original parent ledger and returns no launch authority. */
export async function prepareOriginalPilotProductionFullEnvironment(environment) {
  const state=originalEnvironments.get(environment);
  if(!state||state.phase!=="OPEN"||state.launch!==null||!state.renewalRoot||state.config.activation!=="ACTIVE"
    ||state.config.signingPath!=="K1_SUPERVISED"||state.config.expectedSourceCount!==2||state.config.maximumStarts!==4)
    fail("ORIGINAL_PRODUCTION_FULL_ENVIRONMENT_REQUIRED");
  state.phase="PRODUCTION_FULL_PREPARING";
  try{
    const sources=registeredSources(state.ledger),sourceIds=sources.map(source=>source.sourceId).sort(),sourceUrls=registeredPrimarySourceUrls(sources);
    if(sourceIds.length!==2||new Set(sourceIds).size!==2)fail("ORIGINAL_FULL_SOURCE_SCOPE_REFUSED");
    const latestBefore=runtimeLedgerQueries(state.ledger).latestPublishedFullAttemptId();state.ledger.close();
    const database=path.join(state.config.stateRoot,"catalog-control.sqlite");
    for(const suffix of ["-wal","-shm","-journal"])if(fs.existsSync(database+suffix))fail("ORIGINAL_FULL_DATABASE_NOT_CLOSED");
    if(fs.existsSync(path.join(state.config.stateRoot,".run-lock")))fail("ORIGINAL_FULL_LOCK_PRESENT");
    const observed=await inspectPilotReadonlySnapshot(state.config.stateRoot,({db})=>({latest:runtimeLedgerQueries({db}).latestPublishedFullAttemptId(),
      sourceIds:db.prepare("SELECT source_id FROM sources WHERE active=1 ORDER BY source_id").all().map(row=>row.source_id)}));
    if(observed.value.latest!==latestBefore||JSON.stringify(observed.value.sourceIds)!==JSON.stringify(sourceIds))fail("ORIGINAL_FULL_CLOSED_METADATA_CHANGED");
    const {readK1ProductionFullPackage}=await import("./freshness-k1-production-full-package.mjs");
    const packaged=await readK1ProductionFullPackage(state.descriptor.runtime.root);
    if(packaged.runtimeRootHash!==state.descriptor.runtime.rootHash)fail("ORIGINAL_PRODUCTION_FULL_PACKAGE_CHANGED");
    const verifier=await import(pathToFileURL(path.join(packaged.runtimeRoot,"lib/runtime-package-integrity.mjs")).href);
    const stable=Object.freeze(Object.fromEntries(["activation","stateRoot","ledgerPath","configSha256","appSnapshotCommit","ownerEpoch","ownerPrincipalId","signingPath"].map(key=>[key,state.config[key]])));
    const evidence=Object.freeze({type:"ORIGINAL_PRODUCTION_FULL_CONFIGURATION_BINDING",stateRoot:stable.stateRoot,
      runtimeRoot:packaged.runtimeRoot,runtimeRootHash:packaged.runtimeRootHash,observationProtocolHash:packaged.observationProtocolHash,
      policies:trustPolicies(state.descriptor.watcherEnvironment),governedBundleRoot:state.descriptor.governedRelease.bundle,
      governedReceiptPath:state.descriptor.governedRelease.binding,
      governedMaxBundleAgeSeconds:state.descriptor.governedRelease.maxBundleAgeSeconds,appSnapshotCommit:stable.appSnapshotCommit});
    state.productionVerifier=verifier;state.metadata=Object.freeze({config:stable,runtimeRoot:packaged.runtimeRoot,runtimeRootHash:packaged.runtimeRootHash,
      observationProtocolHash:packaged.observationProtocolHash,sourceIds:Object.freeze(sourceIds),sourceUrls,latestBefore,
      databaseSha256:observed.observation.databaseSha256,openingStarts:readAcquisitionLedger(stable.ledgerPath).starts,fullEvidence:evidence});
    state.binding=Object.freeze({});fullBindings.set(state.binding,state);state.phase="PRODUCTION_FULL_CLOSED";
    return Object.freeze({closed:true,executionAuthority:false,captureAllowed:false});
  }catch(error){state.phase="PRODUCTION_FULL_PREPARATION_REFUSED";try{state.ledger.close();}catch{/* Original close already completed. */}throw error;}
}
export function inspectOriginalPilotProductionFullBinding(binding){
  const state=fullBindings.get(binding);
  if(!state||!["PRODUCTION_FULL_CLOSED","PRODUCTION_FULL_ATTEMPTED","FULL_RENEWAL_HANDOFF","FULL_RENEWAL_ASSEMBLY","FULL_RENEWAL_SPENT"].includes(state.phase))fail("ORIGINAL_PRODUCTION_FULL_BINDING_REQUIRED");
  return state.metadata;
}
export function recheckOriginalPilotProductionFullBinding(binding){
  const metadata=inspectOriginalPilotProductionFullBinding(binding),state=fullBindings.get(binding);
  if(readPilotEnvironmentDescriptor(state.renewalRoot).descriptorSha256!==state.descriptor.descriptorSha256
    ||state.productionVerifier.verifyRuntimePackageIntegrity({root:metadata.runtimeRoot}).rootHash!==metadata.runtimeRootHash)
    fail("ORIGINAL_PRODUCTION_FULL_CONFIGURATION_CHANGED");
  return metadata.fullEvidence;
}
export function originalPilotProductionFullBinding(environment){
  const state=originalEnvironments.get(environment);if(!state||state.phase!=="PRODUCTION_FULL_CLOSED")fail("ORIGINAL_PRODUCTION_FULL_ENVIRONMENT_REQUIRED");
  return state.binding;
}

/** This additional TEST profile continues only to the normal renewal's pre-reservation HOLD. */
export async function prepareOriginalPilotTestFullRenewalEnvironment(environment) {
  await prepareOriginalPilotTestFullEnvironment(environment);
  originalEnvironments.get(environment).normalRenewal = true;
  return Object.freeze({ closed: true, executionAuthority: false, captureAllowed: false });
}
/** Confined disposable TEST profile only; final guard still stops before registration. */
export async function prepareOriginalPilotTestFullSigningEnvironment(environment) {
  const prepared = await prepareOriginalPilotTestFullRenewalEnvironment(environment);
  const state = originalEnvironments.get(environment);
  state.signingTest = true; state.signedFacts = []; return prepared;
}
/** Only the actual live configured ticket can expose this fixed TEST owner association. */
export async function readOriginalPilotTestSigningContext(ticket) {
  const { active, state } = await originalRenewalTicketState(ticket);
  if ((!state.signingTest && !active.production) || state.phase !== "FULL_RENEWAL_ASSEMBLY" || state.renewalTicket !== ticket)
    fail("ORIGINAL_FULL_SIGNING_TICKET_REQUIRED");
  if (active.production) {
    const ownership = await import("./freshness-pilot-day-state.mjs");
    const owned = ownership.originalProductionContinuationContext(active.dayOwnership);
    return { domain: "PRODUCTION", owner: active.dayOwnership, generatedAt: active.generatedAt, supervisor: active.supervisor,
      ...state.signingInputs, registrationTest: true, fixtureRoot: owned.evidenceRoot, contextDigest: owned.contextDigest,
      runtimeRoot: state.metadata.runtimeRoot, runtimeRootHash: state.metadata.runtimeRootHash, openingStarts: state.metadata.openingStarts,
      sourceCommit: owned.sourceCommit, selectionHash: owned.selectionHash, manifestDigest: owned.manifestDigest,
      scopedOwnerSha256: null, descriptorSha256: state.descriptor.descriptorSha256, currentDirectory: state.descriptor.anchors.currentDirectory };
  }
  return { domain: "TEST", owner: active.dayOwnership, generatedAt: active.generatedAt, supervisor: active.supervisor,
    ...state.signingInputs, registrationTest:state.registrationTest===true,
    fixtureRoot:state.metadata.fullEvidence.phaseRoot ?? path.dirname(state.metadata.fullEvidence.contextFile),contextDigest:state.metadata.fullEvidence.contextDigest,
    runtimeRoot:state.metadata.runtimeRoot,runtimeRootHash:state.metadata.runtimeRootHash,openingStarts:state.metadata.openingStarts,
    ...(()=>{const context=JSON.parse(fs.readFileSync(state.metadata.fullEvidence.contextFile));return {sourceCommit:context.tuple.implementation.commit,
      selectionHash:context.anchor.selectionHash,manifestDigest:context.anchor.manifestDigest,
      scopedOwnerSha256:crypto.createHash("sha256").update(JSON.stringify(context.anchor.scopedOwner)).digest("hex"),
      descriptorSha256:crypto.createHash("sha256").update(fs.readFileSync(context.anchor.descriptorFile)).digest("hex"),
      currentDirectory:state.descriptor.anchors.currentDirectory};})() };
}
export async function prepareOriginalPilotTestFullRegistrationEnvironment(environment) {
  const prepared=await prepareOriginalPilotTestFullSigningEnvironment(environment);
  originalEnvironments.get(environment).registrationTest=true;return prepared;
}
export async function retainOriginalPilotTestRegistrationAssembly(ticket,assembly) {
  const {active,state}=await originalRenewalTicketState(ticket);
  if((!state.registrationTest&&!active.production)||(!active.registrationTest&&!active.production)||state.registrationAssembly||!assembly?.verified)fail("ORIGINAL_REGISTRATION_ASSEMBLY_REQUIRED");
  state.registrationAssembly=assembly;
}
export async function takeOriginalPilotTestRegistrationAssembly(environment,owner,result) {
  const state=originalEnvironments.get(environment);
  if((!state?.registrationTest&&!state?.productionContinuation)||state.normalRenewalResult!==result||state.dayOwnership!==owner||!state.registrationAssembly||state.registrationAssemblyTaken)
    fail("ORIGINAL_REGISTRATION_ASSEMBLY_REQUIRED");
  const {assertOriginalFullNormalRenewalResult}=await import("./freshness-k1-full-native-views.mjs");
  assertOriginalFullNormalRenewalResult(result,state.comparison);
  const ownership=await import("./freshness-pilot-day-state.mjs");
  ownership.assertPilotTestComparedFullRenewal(owner,state.binding,state.comparison);
  state.registrationAssemblyTaken=true;return state.registrationAssembly;
}
export function readOriginalPilotTestAcknowledgement(ticket, receipt) {
  const fact = originalAcknowledgements.get(receipt);
  if (!fact || fact.ticket !== ticket) fail("ORIGINAL_FULL_ACK_RECEIPT_REQUIRED");
  return Object.freeze({ index: fact.index, recordId: fact.recordId, sha256: fact.sha256, ack: JSON.parse(fact.bytes.toString("utf8")) });
}
export function readOriginalPilotTestCompletedSignatures(environment) {
  const state = originalEnvironments.get(environment);
  return state?.signingTest || state?.productionContinuation ? state.signedFacts.map(fact => ({ surfaceId: "REWARDS_CATALOG", recordId: fact.recordId })) : [];
}
export function assertOriginalPilotTestFullEnvironmentPair(environment, capture) {
  if (!originalEnvironments.has(environment) || originalEnvironments.get(environment) !== originalCaptures.get(capture))
    fail("ORIGINAL_FULL_ENVIRONMENT_REQUIRED");
}
export function isOriginalPilotTestFullRenewalBinding(binding) {
  const state = fullBindings.get(binding);
  return state?.normalRenewal === true && ["FULL_ATTEMPTED", "PRODUCTION_FULL_ATTEMPTED"].includes(state.phase);
}
export function hasOriginalPilotTestFullRenewalHandoff(environment, owner) {
  const state = originalEnvironments.get(environment);
  return state?.normalRenewal === true && state.phase === "FULL_RENEWAL_HANDOFF" && state.dayOwnership === owner;
}
export async function readOriginalPilotTestFullRenewalHandoff(environment, owner) {
  const state = originalEnvironments.get(environment);
  if (!state?.normalRenewal) return null;
  if (!hasOriginalPilotTestFullRenewalHandoff(environment, owner)) fail("ORIGINAL_FULL_RENEWAL_HANDOFF_REQUIRED");
  const ownership = await import("./freshness-pilot-day-state.mjs");
  ownership.assertPilotTestComparedFullRenewal(owner, state.binding, state.comparison);
  return Object.freeze({ comparison: state.comparison, signingTest: state.signingTest === true,
    registrationTest: state.registrationTest === true, production: state.productionContinuation === true });
}
async function originalRenewalTicketState(ticket) {
  const { readActiveOriginalFullRenewalTicket } = await import("./freshness-pilot-anchor-renewal.mjs");
  const active = readActiveOriginalFullRenewalTicket(ticket), state = originalEnvironments.get(active.environment);
  if (!state?.normalRenewal || state.dayOwnership !== active.dayOwnership || state.comparison !== active.comparison)
    fail("ORIGINAL_FULL_RENEWAL_TICKET_REQUIRED");
  const ownership = await import("./freshness-pilot-day-state.mjs");
  ownership.assertPilotTestComparedFullRenewal(active.dayOwnership, state.binding, active.comparison);
  return { active, state };
}
/** Only a running private renewal ticket can temporarily bind the fixed operation's scratch reads. */
export async function bindOriginalPilotTestFullRenewalTicket(ticket) {
  const { active, state } = await originalRenewalTicketState(ticket);
  if (state.phase !== "FULL_RENEWAL_HANDOFF" || state.renewalScratch) fail("ORIGINAL_FULL_RENEWAL_TICKET_REUSED");
  state.renewalScratch = { ledger: active.ledger, queries: runtimeLedgerQueries(active.ledger), generatedAt: active.generatedAt };
  state.renewalTicket = ticket; state.phase = "FULL_RENEWAL_ASSEMBLY";
}
export async function clearOriginalPilotTestFullRenewalTicket(ticket) {
  const { readActiveOriginalFullRenewalTicket } = await import("./freshness-pilot-anchor-renewal.mjs");
  const active = readActiveOriginalFullRenewalTicket(ticket), state = originalEnvironments.get(active.environment);
  if (!state?.normalRenewal || state.dayOwnership !== active.dayOwnership || state.comparison !== active.comparison)
    fail("ORIGINAL_FULL_RENEWAL_TICKET_REQUIRED");
  try {
    await originalRenewalTicketState(ticket);
    if (state.phase !== "FULL_RENEWAL_ASSEMBLY" || state.renewalScratch?.ledger !== active.ledger)
      fail("ORIGINAL_FULL_RENEWAL_TICKET_REQUIRED");
  } finally { state.renewalScratch = null; state.renewalTicket = null; state.phase = "FULL_RENEWAL_SPENT"; }
}
export async function retainOriginalPilotTestFullRenewalResult(environment, owner, result) {
  const state = originalEnvironments.get(environment);
  if (!state?.normalRenewal || state.phase !== "FULL_RENEWAL_SPENT" || state.dayOwnership !== owner)
    fail("ORIGINAL_FULL_RENEWAL_RESULT_REQUIRED");
  const { assertOriginalFullNormalRenewalResult } = await import("./freshness-k1-full-native-views.mjs");
  assertOriginalFullNormalRenewalResult(result, state.comparison);
  if (((state.signingTest || state.productionContinuation) ? result?.type !== (state.productionContinuation ? "ORIGINAL_FULL_NORMAL_RENEWAL_SIGNED_PRODUCTION" : "ORIGINAL_FULL_NORMAL_RENEWAL_SIGNED_HELD_TEST_ONLY") || result.signatures !== 2 || result.nativeReaderAccepted !== true
      : result?.type !== "ORIGINAL_FULL_NORMAL_RENEWAL_UNSIGNED_HELD_TEST_ONLY" || result.unsignedBindings !== 2)
    || result.predictedSqlOnly !== true || result.executionAuthority !== false) fail("ORIGINAL_FULL_RENEWAL_RESULT_REQUIRED");
  const ownership = await import("./freshness-pilot-day-state.mjs");
  ownership.assertPilotTestComparedFullRenewal(owner, state.binding, state.comparison);
  state.normalRenewalResult = result;
}

export const PILOT_ENVIRONMENT_FILE = "pilot-environment.json";
export const PILOT_ENVIRONMENT_TYPE = "pilot-environment";
/** The pilot's two maintained surfaces; the plan projection the reader accepts has exactly these. */
export const PILOT_SURFACES = Object.freeze(["REWARDS_CATALOG", "ROTATING_CATEGORIES"]);
/** The FULL run's own heartbeat is the FULL lane's monitoring; a pilot capture never sends it. */
const HEARTBEAT_VARIABLES = Object.freeze(["CATALOG_CONTROL_HEARTBEAT_URL", "CATALOG_CONTROL_HEARTBEAT_TOKEN_FILE"]);
const WATCHER_VARIABLES = Object.freeze([
  "CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH", "CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256",
  "CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH",
  "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256",
]);
const DESCRIPTOR_KEYS = Object.freeze([
  "acceptance", "anchors", "appSnapshotCommit", "capture", "cohort", "governedRelease", "guidance",
  "proofSpec", "recordJudge", "runtime", "schemaVersion", "scopedRun", "stateRoot", "type", "watcherEnvironment",
]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const COMMIT = /^[a-f0-9]{40}$/u;
const HOST = /^[a-z0-9.-]{1,253}$/u;
const RECORD_JUDGE_ACTOR = "catalog-maintenance-judge";
const JUDGE_LIFETIME_MS = 30 * 60_000;
// Assembly, signing and registration after the capture finishes; the capture itself is bounded
// by the descriptor's own timeout.
const PLAN_AGE_BUILD_MARGIN_MS = 60 * 60_000;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot environment: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value, keys) => plain(value)
  && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
const absolute = (value) => typeof value === "string" && path.isAbsolute(value) && path.resolve(value) === value;
const within = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};
const bareHost = (value) => String(value).trim().toLowerCase().replace(/^www\./u, "");
const sortedUnique = (values) => [...new Set(values)].sort();

function readProtectedJson(file, label) {
  if (!absolute(file)) fail("PROTECTED_FILE_PATH_REQUIRED", label);
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) { fail(error?.code === "ENOENT" ? "PILOT_ENVIRONMENT_MISSING" : "PROTECTED_FILE_UNREADABLE", `${label} (${error?.code || "open failed"})`); }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0
      || stat.size < 2 || stat.size > 1024 * 1024) fail("PROTECTED_FILE_REQUIRED", label);
    const bytes = fs.readFileSync(fd);
    try { return { value: JSON.parse(bytes.toString("utf8")), sha256: sha256(bytes) }; }
    catch { return fail("PROTECTED_FILE_INVALID_JSON", label); }
  } finally { fs.closeSync(fd); }
}

function existingFile(file, label) {
  if (!absolute(file)) fail("PILOT_ENVIRONMENT_INVALID", `${label} must be an absolute canonical path`);
  let stat;
  try { stat = fs.lstatSync(file); } catch { fail("PILOT_ENVIRONMENT_INPUT_MISSING", label); }
  if (!stat.isFile() || stat.isSymbolicLink()) fail("PILOT_ENVIRONMENT_INPUT_MISSING", `${label} is not a regular file`);
  return file;
}

/**
 * The descriptor, validated in full. Shape only; agreement with the renewal configuration and
 * with the runtime's own state is checked when the environment is bound.
 */
export function readPilotEnvironmentDescriptor(root) {
  const { value: d, sha256: descriptorSha256 } = readProtectedJson(path.join(root, PILOT_ENVIRONMENT_FILE), "pilot environment");
  const invalid = (detail) => fail("PILOT_ENVIRONMENT_INVALID", detail);
  if (!exactKeys(d, DESCRIPTOR_KEYS)) invalid("the key set is not the pinned one");
  if (d.schemaVersion !== 1 || d.type !== PILOT_ENVIRONMENT_TYPE) invalid("type");
  if (!absolute(d.stateRoot)) invalid("stateRoot");
  if (!COMMIT.test(d.appSnapshotCommit || "")) invalid("appSnapshotCommit");
  if (!exactKeys(d.runtime, ["applicationCheckout", "root", "rootHash"]) || !absolute(d.runtime.root)
    || !absolute(d.runtime.applicationCheckout) || !HASH.test(d.runtime.rootHash || "")) invalid("runtime");
  if (!exactKeys(d.governedRelease, ["binding", "bundle", "maxBundleAgeSeconds"]) || !absolute(d.governedRelease.bundle)
    || !absolute(d.governedRelease.binding) || !Number.isSafeInteger(d.governedRelease.maxBundleAgeSeconds)
    || d.governedRelease.maxBundleAgeSeconds < 60 || d.governedRelease.maxBundleAgeSeconds > 604_800) invalid("governedRelease");
  if (!exactKeys(d.watcherEnvironment, WATCHER_VARIABLES)) invalid("watcherEnvironment names exactly the five watcher trust variables");
  for (const name of WATCHER_VARIABLES) {
    const value = d.watcherEnvironment[name];
    if (name.endsWith("_SHA256") ? !HASH.test(value || "") : !absolute(value)) invalid(`watcherEnvironment.${name}`);
  }
  if (!exactKeys(d.cohort, ["hosts", "recordIds"]) || !Array.isArray(d.cohort.recordIds) || d.cohort.recordIds.length < 1
    || d.cohort.recordIds.some((id) => typeof id !== "string" || !ID.test(id)) || new Set(d.cohort.recordIds).size !== d.cohort.recordIds.length
    || !Array.isArray(d.cohort.hosts) || d.cohort.hosts.length < 1 || d.cohort.hosts.some((host) => typeof host !== "string" || !HOST.test(host))) invalid("cohort");
  if (!exactKeys(d.recordJudge, ["credentialId", "credentialRef", "principalId"]) || !ID.test(d.recordJudge.credentialId || "")
    || !ID.test(d.recordJudge.principalId || "") || typeof d.recordJudge.credentialRef !== "string") invalid("recordJudge");
  if (!exactKeys(d.anchors, ["currentDirectory", "maxRecordReleaseAgeSeconds", "stagingDirectory"])
    || !absolute(d.anchors.currentDirectory) || !absolute(d.anchors.stagingDirectory)
    || !within(d.anchors.currentDirectory, d.stateRoot) || !within(d.anchors.stagingDirectory, d.stateRoot)
    || within(d.anchors.currentDirectory, d.anchors.stagingDirectory) || within(d.anchors.stagingDirectory, d.anchors.currentDirectory)
    || !Number.isSafeInteger(d.anchors.maxRecordReleaseAgeSeconds) || d.anchors.maxRecordReleaseAgeSeconds < 60
    || d.anchors.maxRecordReleaseAgeSeconds > 604_800) invalid("anchors live inside the pilot state root, apart from each other");
  if (!exactKeys(d.guidance, ["contractVersion", "controlContractHash", "enforcementBundleHash"])
    || typeof d.guidance.contractVersion !== "string" || !d.guidance.contractVersion
    || !HASH.test(d.guidance.controlContractHash || "") || !HASH.test(d.guidance.enforcementBundleHash || "")) invalid("guidance");
  if (!exactKeys(d.proofSpec, ["file", "sha256"]) || !absolute(d.proofSpec.file) || !HASH.test(d.proofSpec.sha256 || "")) {
    invalid("proofSpec");
  }
  // G3: the capture is the runtime's bounded anchor FULL over exactly the bounded pilot manifest's cohort.
  if (!exactKeys(d.capture, ["boundedPilotDigest", "boundedPilotManifest", "timeoutMs"]) || !Number.isSafeInteger(d.capture.timeoutMs)
    || d.capture.timeoutMs < 1000 || d.capture.timeoutMs > 3_600_000 || !absolute(d.capture.boundedPilotManifest)
    || !HASH.test(d.capture.boundedPilotDigest || "")) invalid("capture");
  if (!exactKeys(d.scopedRun, ["selectionRoot", "selectorModule", "timeoutMs"]) || !absolute(d.scopedRun.selectionRoot)
    || !absolute(d.scopedRun.selectorModule) || !Number.isSafeInteger(d.scopedRun.timeoutMs) || d.scopedRun.timeoutMs < 1000
    || d.scopedRun.timeoutMs > 3_600_000) invalid("scopedRun");
  // The day's scope is named, and the anchor cohort is exactly its records: never a subset of a wider scope.
  if (!exactKeys(d.acceptance, ["anchorDayGrant", "eligibleRecordCoverageFloor", "scope", "scopedDayGrant"])
    || !isExactA6PilotScope(d.acceptance.scope, d.cohort.recordIds)
    || !Number.isSafeInteger(d.acceptance.anchorDayGrant) || d.acceptance.anchorDayGrant < 1
    || !Number.isSafeInteger(d.acceptance.scopedDayGrant) || d.acceptance.scopedDayGrant < 1
    || !Number.isSafeInteger(d.acceptance.eligibleRecordCoverageFloor) || d.acceptance.eligibleRecordCoverageFloor < 1
    || d.acceptance.eligibleRecordCoverageFloor > d.cohort.recordIds.length) invalid("acceptance");
  return Object.freeze({ ...structuredClone(d), descriptorSha256 });
}

/** The reviewed proof spec, read once as a regular file and held to the descriptor's pin. */
export function readPinnedProofSpec({ file, sha256: pinned }) {
  existingFile(file, "proofSpec.file");
  const bytes = fs.readFileSync(file);
  if (sha256(bytes) !== pinned) fail("PILOT_PROOF_SPEC_PIN_MISMATCH", file);
  let spec;
  try { spec = validatePilotProofSpec(JSON.parse(bytes.toString("utf8"))); }
  catch (error) { fail("PILOT_PROOF_SPEC_INVALID", String(error?.message || error).slice(0, 300)); }
  return spec;
}

/**
 * A credential reference, resolved to the one form the runtime's custody accepts.
 *
 * The runtime's judge custody reads the credential itself, from the exact role file beside the
 * pinned trust store; a Keychain item cannot satisfy it without first being written to disk,
 * which would be a second copy nobody reviewed. So only `file:<absolute path>` resolves, and
 * the path is handed to the runtime — never read here.
 */
export function resolveRecordJudgeCredentialReference(reference) {
  if (typeof reference !== "string" || !reference.startsWith("file:")) {
    fail("RECORD_JUDGE_CREDENTIAL_REFERENCE_UNSUPPORTED",
      "only file:<absolute path> is accepted; the runtime's custody requires the judge credential file beside its pinned trust store");
  }
  const file = reference.slice("file:".length);
  if (!absolute(file)) fail("RECORD_JUDGE_CREDENTIAL_REFERENCE_UNSUPPORTED", "the referenced path must be absolute and canonical");
  return file;
}

const runtimeImport = (root, name) => import(pathToFileURL(path.join(root, name)).href);

/** The watcher trust as the ledger options the runtime's own opener takes. */
export function trustPolicies(watcherEnvironment) {
  return {
    officialHostTrustPolicy: Object.freeze({ trustStorePath: watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,
      expectedTrustStoreHash: watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256 }),
    watcherTransportTrustPolicy: Object.freeze({ trustStorePath: watcherEnvironment.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH,
      expectedTrustStoreHash: watcherEnvironment.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256 }),
  };
}

/** Active registered sources whose registry facts name the record; exactly one is required. */
export function registeredSources(ledger) {
  return ledger.db.prepare("SELECT source_id, registry_json FROM sources WHERE active=1 ORDER BY source_id").all()
    .map((row) => {
      let definition = null;
      try { definition = JSON.parse(row.registry_json); } catch { definition = null; }
      return { sourceId: row.source_id, definition };
    });
}

/** Closed FULL preparation binding from the existing registeredSources reader's nested definitions. */
export function registeredPrimarySourceUrls(sources) {
  if (!Array.isArray(sources) || sources.length !== 2 || sources.some(source => typeof source?.sourceId !== "string"
    || source.definition?.sourceId !== source.sourceId || !Array.isArray(source.definition?.urls)
    || source.definition.urls.length !== 1 || source.definition.urls[0]?.role !== "PRIMARY"
    || typeof source.definition.urls[0]?.url !== "string")) fail("ORIGINAL_FULL_SOURCE_URL_SCOPE_REFUSED");
  return Object.freeze(sources.map(source => Object.freeze({ sourceId: source.sourceId, url: source.definition.urls[0].url })));
}

export function sourceForRecord(sources, record) {
  const matches = sources.filter(({ definition }) => Array.isArray(definition?.facts)
    && definition.facts.some((fact) => fact?.factId === record.recordId && fact?.surfaceId === record.surfaceId));
  if (matches.length !== 1) {
    fail("PILOT_COHORT_SOURCE_UNRESOLVED", `${record.surfaceId}/${record.recordId} is named by ${matches.length} active registered sources`);
  }
  return matches[0];
}

function sourceHosts(source) {
  const urls = Array.isArray(source.definition?.urls) ? source.definition.urls : [];
  return urls.map((entry) => { try { return bareHost(new URL(entry.url).hostname); } catch { return null; } }).filter(Boolean);
}

/**
 * The official-host evidence the runtime has verified for one source: its current approval set,
 * and the reviewer attestation and judge approval of each host event the set is built from.
 * Everything is read back through the runtime's verifying readers, which refuse a stale,
 * incomplete or tampered packet; nothing here is signed or reconstructed.
 */
export function verifiedHostEvidence({ ledger, approvals, host, sourceId }) {
  const gateway = path.join(ledger.stateRoot, "gateway");
  const prefix = path.join(gateway, "verified-host-approval-sets", sourceId + ".");
  const candidates = ledger.db.prepare("SELECT packet_path FROM verified_packets WHERE packet_type='HOST_APPROVAL_SET' ORDER BY created_at DESC")
    .all().map((row) => row.packet_path).filter((file) => typeof file === "string" && file.startsWith(prefix) && file.endsWith(".json"));
  let set = null;
  for (const file of candidates) {
    const hash = file.slice(prefix.length, -".json".length);
    if (!HASH.test(hash)) continue;
    try {
      const verified = approvals.readVerifiedOfficialHostApprovalSet(ledger, gateway, sourceId, hash);
      set = verified.packet;
      break;
    } catch { /* a superseded set no longer verifies against the current registry; try the next */ }
  }
  if (set === null) fail("PILOT_HOST_APPROVAL_SET_UNAVAILABLE", `no current verified official-host approval set for ${sourceId}`);
  const attestations = [], hostApprovals = [];
  for (const approved of set.approvedHosts) {
    attestations.push(readVerifiedPacket(() => host.readVerifiedHostAttestationPacket(ledger, gateway, approved.eventId), "packet"));
    hostApprovals.push(readVerifiedPacket(() => host.readVerifiedHostApprovalPacket(ledger, gateway, approved.eventId), "approval"));
  }
  return { set, attestations, hostApprovals };
}

/** Shared native receipt/host selection; callers supply already verified environment data; the conditional route supplies an explicit release date. */
export function buildPilotEnvironmentAssemblyInputs({ ledger, modules, plan, records, cohortSourceIds, sourceByRecord,
  descriptor, proofSpec, meteredAttemptId, releaseDate }) {
  const selected = ledger.db.prepare("SELECT provenance.receipt_canonical_hash AS hash, observation.source_id AS source_id "
    + "FROM observation_transport_provenance provenance JOIN observations observation ON observation.observation_id=provenance.observation_id "
    + "WHERE observation.attempt_id=? ORDER BY observation.source_id, provenance.ordinal").all(meteredAttemptId)
    .filter((row) => cohortSourceIds.includes(row.source_id));
  const covered = sortedUnique(selected.map((row) => row.source_id));
  if (JSON.stringify(covered) !== JSON.stringify(cohortSourceIds) || selected.some((row) => !HASH.test(row.hash || ""))) {
    fail("METERED_ATTEMPT_COHORT_INCOMPLETE", `the metered attempt holds receipts for ${covered.length} of ${cohortSourceIds.length} cohort sources`);
  }
  const evidence = cohortSourceIds.map((sourceId) => verifiedHostEvidence({ ledger, approvals: modules.approvals, host: modules.host, sourceId }));
  const date = releaseDate ?? new Date().toISOString().slice(0, 10);
  return {
    ledger, exporter: modules.exporter, html: modules.html, recordControl: modules.recordControl,
    hashJson: modules.control.hashJson, plan, records,
    selectedReceiptCanonicalHashes: selected.map((row) => row.hash),
    sourceIdForRecord: (record) => sourceByRecord.get(record.surfaceId + "\u0000" + record.recordId)?.sourceId
      ?? fail("PILOT_COHORT_SOURCE_UNRESOLVED", `${record.surfaceId}/${record.recordId}`),
    hostAttestations: evidence.flatMap((entry) => entry.attestations),
    hostApprovals: evidence.flatMap((entry) => entry.hostApprovals),
    approvalSets: evidence.map((entry) => entry.set),
    releaseId: `scoped-pilot-anchor-${date}-${sha256(meteredAttemptId).slice(0, 12)}`,
    guidance: { ...descriptor.guidance }, proofSpec,
    reconciliationVersion: modules.reconciliation.RECORD_DENOMINATOR_RECONCILIATION_VERSION,
    directory: path.join(descriptor.anchors.stagingDirectory, meteredAttemptId),
  };
}

function readVerifiedPacket(read, field) {
  let result;
  try { result = read(); } catch (error) { fail("PILOT_HOST_EVIDENCE_UNVERIFIED", String(error?.message || error).slice(0, 300)); }
  const packet = result?.[field];
  if (!plain(packet)) fail("PILOT_HOST_EVIDENCE_UNVERIFIED", "the runtime's reader returned no packet");
  return packet;
}

/**
 * The FULL run exits 4 when it could not deliver the FULL lane's remote heartbeat. A pilot
 * capture deliberately has no heartbeat configured, so exit 4 is expected — but only exactly
 * that: a newly published FULL attempt whose recorded delivery is CONFIG_MISSING for want of a
 * URL. Any other non-zero exit, or a 4 for any other reason, stays a failed capture.
 */
export function normalizePilotCaptureResult(result, { ledger, latestBefore }) {
  // The launcher's own refusals stand: a capture with no accounting proof, or one that timed out,
  // is never re-read as a success whatever the runtime recorded (review F1).
  if (result?.status !== 4 || result.proofError || !result.proof || result.timedOut) return result;
  const latest = runtimeLedgerQueries(ledger).latestPublishedFullAttemptId();
  if (!latest || latest === latestBefore) return result;
  const delivery = ledger.db.prepare("SELECT status, error_code FROM remote_deliveries WHERE attempt_id=?").get(latest);
  if (delivery?.status !== "CONFIG_MISSING" || delivery?.error_code !== "HEARTBEAT_URL_MISSING") return result;
  return { ...result, status: 0, runtimeExitCode: 4,
    note: "the FULL run's remote heartbeat is not configured for the pilot, by design; the attempt was committed and published" };
}

function readCaptureManifest(descriptor, hashJson) {
  const file = descriptor.capture.boundedPilotManifest;
  let manifest;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("not a regular file");
    manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) { fail("PILOT_CAPTURE_MANIFEST_UNVERIFIED", String(error?.message || error).slice(0, 300)); }
  const { manifestDigest, ...body } = plain(manifest) ? manifest : {};
  if (manifestDigest !== descriptor.capture.boundedPilotDigest || hashJson(body) !== manifestDigest
    || manifest.applicationSnapshotCommit !== descriptor.appSnapshotCommit || manifest.type !== "option-b-supervised-pilot-package"
    || !Array.isArray(manifest.selectedRecords) || !Array.isArray(manifest.sourceGroups)) {
    fail("PILOT_CAPTURE_MANIFEST_UNVERIFIED", "digest, canonical body, snapshot or shape");
  }
  return manifest;
}

/**
 * The production capture's command line (G3): the staged runtime's anchor FULL over the bounded
 * pilot manifest's cohort, with the configuration's start allowance. Pure, so the qualification
 * runs exactly this argv against the real runtime.
 */
export function productionCaptureCommand({ descriptor, config }) {
  return Object.freeze(["--release-bundle", descriptor.governedRelease.bundle, "--release-binding", descriptor.governedRelease.binding,
    "--expected-app-commit", descriptor.appSnapshotCommit,
    "--max-bundle-age-seconds", String(descriptor.governedRelease.maxBundleAgeSeconds),
    "--pilot-anchor-manifest", descriptor.capture.boundedPilotManifest,
    "--pilot-anchor-digest", descriptor.capture.boundedPilotDigest,
    "--maximum-starts", String(config.maximumStarts)]);
}

/**
 * The production capture: the staged runtime's FULL run through the metered launcher. Exported so
 * its command line and environment can be qualified against a recording runtime (review F3); the
 * environment binds it, and nothing else calls it.
 */
export function productionCaptureAttempt({ descriptor, config, ledger, journalRoot, launch = null }) {
  const runtimeRoot = descriptor.runtime.root, state = { descriptor, config, ledger, journalRoot, launch, phase: "OPEN" };
  const capture = async (dayOwnership = null) => {
    const productionFull = state.phase === "PRODUCTION_FULL_CLOSED";
    const fullTest = state.phase === "FULL_CLOSED";
    const closedTest = state.phase !== "OPEN";
    if (closedTest && !["CLOSED", "FULL_CLOSED", "PRODUCTION_FULL_CLOSED"].includes(state.phase) || !closedTest && dayOwnership !== null)
      fail("ORIGINAL_STARTUP_CONNECTION_HELD");
    let ownership = null, request = null;
    if (closedTest) {
      state.phase = productionFull ? "PRODUCTION_FULL_ATTEMPTED" : fullTest ? "FULL_ATTEMPTED" : "STARTUP_ATTEMPTED";
      ownership = await import("./freshness-pilot-day-state.mjs");
    }
    try {
      const latestBefore = closedTest ? state.metadata.latestBefore : runtimeLedgerQueries(ledger).latestPublishedFullAttemptId();
      const proofPath = path.join(journalRoot, "accounting-proof-" + new Date().toISOString().replace(/[:.]/gu, "") + "-" + crypto.randomUUID().slice(0, 8) + ".json");
      if (closedTest) request = await (fullTest || productionFull ? ownership.preparePilotK1OriginalFull : ownership.preparePilotK1OriginalStartup)(dayOwnership, state.binding, proofPath);
      fs.mkdirSync(journalRoot, { recursive: true, mode: 0o700 });
      const inherited = { ...process.env, ...(launch?.environment ?? {}) };
      for (const name of HEARTBEAT_VARIABLES) delete inherited[name];
      const result = await anchorCaptureAttempt({
        runtimeRoot, stateRoot: descriptor.stateRoot, ledgerPath: config.ledgerPath, proofPath,
        entry: path.join(runtimeRoot, "run.mjs"), args: [...productionCaptureCommand({
          descriptor: fullTest && state.metadata.fullEvidence.retainedTestPhase === "SECOND"
            ? { ...descriptor, governedRelease: { ...descriptor.governedRelease,
              maxBundleAgeSeconds: state.metadata.fullEvidence.governedMaxBundleAgeSeconds } }
            : descriptor, config,
        })],
        watcherEnvironment: { ...descriptor.watcherEnvironment, CC_REPO: descriptor.runtime.applicationCheckout },
        cwd: runtimeRoot, timeoutMs: closedTest && !fullTest && !productionFull ? 30_000 : descriptor.capture.timeoutMs, inherited, maximumStarts: config.maximumStarts,
        preloadByArgument: productionFull || launch?.preloadByArgument === true, commandPrefix: launch?.commandPrefix ?? [],
        ...(request ? productionFull ? { originalFullProduction: request } : fullTest ? { originalFullTest: request } : { originalStartupTest: request } : {}),
      })();
      if (fullTest) {
        const codes = text => [...new Set(String(text ?? "").match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]{3,80}\b/g) ?? [])].slice(0, 32);
        const code = value => typeof value === "string" && /^[A-Z][A-Z0-9_]{0,100}$/.test(value) ? value : null;
        const integer = value => Number.isSafeInteger(value) ? value : null;
        state.childObservation = Object.freeze({ status: integer(result.status), signal: code(result.signal),
          timedOut: result.timedOut === true, spawnFailed: result.spawnFailed === true, proofError: code(result.proofError),
          fullProtocolError: code(result.fullProtocolError), fullPauseCount: integer(result.fullPauseCount),
          fullFrameCount: integer(result.fullFrameCount), diagnosticError: code(result.fullFrame?.diagnosticError),
          stdoutCodes: codes(result.stdout), stderrCodes: codes(result.stderr),
          probeLocations: [...String(result.stderr ?? "").matchAll(/freshness-k1-original-full-preload\.mjs:(\d+):(\d+)/g)]
            .slice(0, 8).map(match => [Number(match[1]), Number(match[2])]) });
        // Preserve accepted protocol inputs before comparison can refuse. Private TEST evidence is not qualification.
        if (result.fullFrame !== null && result.fullProtocolError === null) {
          assertOriginalPilotTestFullEvidence(state.metadata.fullEvidence);
          const root = state.metadata.fullEvidence.phaseRoot ?? path.dirname(state.metadata.fullEvidence.contextFile), stat = fs.lstatSync(root);
          const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, type: "ORIGINAL_FULL_PROTOCOL_INPUTS_TEST_ONLY",
            qualification: "UNQUALIFIED_PROTOCOL_INPUTS_NOT_EXECUTION_PROOF", result,
            executionAuthority: false, captureAllowed: false, counted: false }) + "\n");
          if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700
            || fs.realpathSync(root) !== root || bytes.length > 4 * 1024 * 1024) fail("ORIGINAL_FULL_PRIVATE_INPUTS_REFUSED");
          const fd = fs.openSync(path.join(root, "original-full-TEST-launch-result.json"),
            fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
          try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        }
      }
      if (closedTest) {
        state.result = await (fullTest || productionFull ? ownership.completePilotK1OriginalFull : ownership.completePilotK1OriginalStartup)(dayOwnership, state.binding, request, result);
        if (productionFull && state.result.status !== "COMPARED_PRIVATE_CONTINUATION") return state.result;
        if (productionFull) {
          ownership.assertOriginalProductionContinuation(dayOwnership, state.config, state.environment);
          state.productionContinuation = true; state.normalRenewal = true; state.signedFacts = [];
        }
        if ((fullTest || productionFull) && state.normalRenewal === true) {
          const comparison = ownership.readPilotTestComparedFullRenewal(dayOwnership, state.binding);
          const { normalizeOriginalFullComparedCapture } = await import("./freshness-k1-full-native-views.mjs");
          const normalized = await normalizeOriginalFullComparedCapture({ comparison, latestBefore,
            result: { status: result.status, proofError: result.proofError, proof: result.proof, timedOut: result.timedOut } });
          ownership.assertPilotTestComparedFullRenewal(dayOwnership, state.binding, comparison);
          state.comparison = comparison; state.dayOwnership = dayOwnership; state.phase = "FULL_RENEWAL_HANDOFF";
          return normalized.captureResult;
        }
        fail(fullTest ? "K1_TEST_FULL_DIAGNOSTIC_HELD" : "K1_TEST_STARTUP_HELD");
      }
      return normalizePilotCaptureResult(result, { ledger, latestBefore });
    } finally {
      if (closedTest && state.phase !== "FULL_RENEWAL_HANDOFF") {
        ownership?.closePilotTestDayOwnership(dayOwnership); state.phase = productionFull ? "PRODUCTION_FULL_SPENT" : fullTest ? "FULL_SPENT" : "STARTUP_SPENT";
      }
    }
  };
  originalCaptures.set(capture, state);
  return capture;
}

/**
 * The record-judge signer, over the runtime's own custody.
 *
 * The acknowledgement is the runtime's schema-4 `catalog-record-judge-ack`, bound to the binding,
 * the bridge-derived judge proof package and the metered attempt, and signed under the record
 * judge's signature domain. The pilot lane operates no FULL control packet, so the control
 * identifiers name the pilot's own renewal instead of borrowing a FULL one: the event is this
 * binding of this attempt, and the control packet is a hash of the pilot renewal's scope. The
 * signature is verified by the runtime's own authenticator before it is returned.
 */
function productionRecordJudgeSigner({ context, auth, tooling, proofAuth, scope }) {
  const hash = auth.officialHostHashJson;
  return async ({ binding, index, recordContractHash, bridge, approvedAt, proofAttemptId }) => {
    if (!plain(binding) || !Array.isArray(binding.sources) || binding.sources.length < 1) fail("RECORD_JUDGE_BINDING_INVALID");
    if (typeof proofAttemptId !== "string" || !proofAttemptId) fail("RECORD_JUDGE_ATTEMPT_REQUIRED");
    const approvedAtMs = Date.parse(approvedAt);
    if (!Number.isFinite(approvedAtMs) || new Date(approvedAtMs).toISOString() !== approvedAt) fail("RECORD_JUDGE_TIME_INVALID");
    if (approvedAtMs < context.trustedKey.validFromMs || approvedAtMs >= context.trustedKey.validUntilMs) {
      fail("RECORD_JUDGE_KEY_NOT_LIVE", "the pinned record-judge key is outside its validity window");
    }
    const judgeProofPackageCanonicalHash = proofAuth.hashCatalogRecordJudgeProofPackage({ binding, recordContractHash, bridge });
    const semanticProofHash = hash({
      schemaVersion: 1, type: "catalog-record-semantic-proof", adapterId: binding.adapterId,
      adapterContractHash: binding.adapterContractHash, surfaceId: binding.surfaceId, recordId: binding.recordId,
      recordValueHash: binding.recordValueHash, proofTargetHash: binding.proofTargetHash, sourceAuthority: binding.sourceAuthority,
      sources: binding.sources.map((source) => ({ sourceId: source.sourceId, sourceRole: source.sourceRole,
        registryEntryHash: source.registryEntryHash, url: source.url, contentHash: source.contentHash,
        extractionAlgorithm: source.extractionAlgorithm, extractionContractHash: source.extractionContractHash,
        officialHostApprovalHash: source.officialHostApprovalHash })),
      assertions: structuredClone(binding.assertions),
    });
    const proofSourceId = binding.sources[0].sourceId;
    const proofType = "SAME_SOURCE_OBSERVATION";
    // The control packet binds the attempt to the renewal's snapshot, state root and the governed
    // release it captured under, so the judge's signature covers the release too (scoped capture
    // liveness verifies it against the configured policy's releaseBindingHash).
    const controlPacketCanonicalHash = hash({ schemaVersion: 2, type: "scoped-pilot-anchor-renewal-control",
      appSnapshotCommit: scope.appSnapshotCommit, stateRoot: scope.stateRoot, releaseBindingHash: scope.releaseBindingHash, proofAttemptId });
    const controlCandidateCanonicalHash = hash({ schemaVersion: 1, type: "catalog-control-proof-candidate",
      controlPacketCanonicalHash, proofAttemptId, proofSourceId });
    const eventId = ("pilot-anchor-" + sha256(proofAttemptId).slice(0, 24) + "-" + String(index)).slice(0, 128);
    const assignment = { schemaVersion: 1, type: "catalog-record-judge-proof-assignment", surfaceId: binding.surfaceId,
      recordId: binding.recordId, recordValueHash: binding.recordValueHash, proofTargetHash: binding.proofTargetHash,
      semanticProofHash, judgeProofPackageCanonicalHash, controlCandidateCanonicalHash, controlPacketCanonicalHash,
      proofType, proofAttemptId, proofSourceId };
    const ack = { schemaVersion: 4, type: "catalog-record-judge-ack", eventId, surfaceId: binding.surfaceId,
      recordId: binding.recordId, recordContractHash, recordValueHash: binding.recordValueHash,
      proofTargetHash: binding.proofTargetHash, semanticProofHash, judgeProofPackageCanonicalHash,
      recordJudgeAssignmentCanonicalHash: hash(assignment), controlCandidateCanonicalHash, controlPacketCanonicalHash,
      proofType, proofAttemptId, proofSourceId,
      contentHashes: sortedUnique(binding.sources.map((source) => source.contentHash)),
      officialHostApprovalHashes: sortedUnique(binding.sources.map((source) => source.officialHostApprovalHash)),
      eventScopeHash: null, judge: RECORD_JUDGE_ACTOR, decision: "APPROVED", approvedAt };
    const { eventScopeHash: _pending, ...scopeFields } = ack;
    ack.eventScopeHash = hash({ schemaVersion: 1, type: "catalog-record-judge-event-scope", ...pickScope(scopeFields) });
    const expiresAtMs = Math.min(approvedAtMs + JUDGE_LIFETIME_MS, Date.parse(binding.expiresAt) - 1, context.trustedKey.validUntilMs - 1);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= approvedAtMs) fail("RECORD_JUDGE_TIME_INVALID", "no live bounded signing window");
    const receiptCore = { schemaVersion: 1, type: "catalog-authenticated-role-receipt", credentialId: context.trustedKey.credentialId,
      actor: RECORD_JUDGE_ACTOR, capability: "APPROVE_CATALOG_RECORD", eventIds: [eventId], eventScopeHash: ack.eventScopeHash,
      subjectHash: hash(ack), decision: ack.decision, issuedAt: approvedAt, expiresAt: new Date(expiresAtMs).toISOString(),
      nonce: tooling.generateOfficialHostSigningNonce("judge"), signatureAlgorithm: "Ed25519" };
    // Payload approvedAt is historical context, never permission to use an expired key now.
    const signingBytes = auth.officialHostRoleReceiptSigningBytes(receiptCore, auth.CATALOG_RECORD_JUDGE_SIGNATURE_DOMAIN);
    const signedAtMs = Date.now();
    if (!Number.isFinite(signedAtMs) || signedAtMs < context.trustedKey.validFromMs || signedAtMs >= context.trustedKey.validUntilMs)
      fail("RECORD_JUDGE_KEY_NOT_LIVE", "the record-judge key is not live at actual crypto dispatch");
    if (signedAtMs < approvedAtMs || signedAtMs >= expiresAtMs || signedAtMs >= Date.parse(binding.expiresAt))
      fail("RECORD_JUDGE_TIME_INVALID", "the binding or receipt window is not live at actual crypto dispatch");
    const signature = crypto.sign(null, signingBytes, context.privateKey);
    const signedBase = { ...ack, authenticatedApproverReceipt: { ...receiptCore, signatureBase64: signature.toString("base64") } };
    auth.verifyCatalogRecordJudgeAuthentication({ authenticatedApproverReceipt: signedBase.authenticatedApproverReceipt,
      eventId, eventScopeHash: ack.eventScopeHash, subjectHash: hash(ack), decision: ack.decision, issuedAt: approvedAt,
      trustStore: context.trustStore, verificationTime: new Date(signedAtMs) });
    return Object.freeze({ ...signedBase, ackCanonicalHash: hash(signedBase) });
  };
}

// The event scope is the acknowledgement's fields in the runtime's order, minus the scope hash.
const EVENT_SCOPE_FIELDS = Object.freeze(["eventId", "surfaceId", "recordId", "recordContractHash", "recordValueHash",
  "proofTargetHash", "semanticProofHash", "judgeProofPackageCanonicalHash", "recordJudgeAssignmentCanonicalHash",
  "controlCandidateCanonicalHash", "controlPacketCanonicalHash", "proofType", "proofAttemptId", "proofSourceId",
  "contentHashes", "officialHostApprovalHashes", "judge", "decision", "approvedAt"]);
const pickScope = (fields) => Object.fromEntries(EVENT_SCOPE_FIELDS.map((name) => [name, fields[name]]));

/**
 * The record-judge signing custody, resolved from a credential reference by the runtime's own
 * loader and checked against the configured identity and the key's validity. Returns the signer
 * the renewal hands each binding to; the key never leaves the runtime's key object.
 */
export async function recordJudgeCustody({ runtimeRoot, credentialRef, credentialId, principalId, trustPolicy, stateRoot,
  appSnapshotCommit, releaseBindingHash, expectedPublicKey = null, now = new Date() }) {
  if (!/^[a-f0-9]{64}$/.test(releaseBindingHash || "")) fail("RECORD_JUDGE_CUSTODY_REFUSED", "the governed release binding hash is required");
  const [auth, tooling, proofAuth] = await Promise.all(["lib/official-host-role-auth.mjs", "lib/authenticated-role-tooling.mjs",
    "lib/record-release-proof-auth.mjs"].map((name) => runtimeImport(runtimeRoot, name)));
  const credentialPath = resolveRecordJudgeCredentialReference(credentialRef);
  let context;
  try {
    context = tooling.loadOfficialHostSigningContext({ role: "judge", credentialPath, trustPolicy, stateRoot, forbiddenRoots: [stateRoot] });
  } catch (error) { fail("RECORD_JUDGE_CUSTODY_REFUSED", `${error?.code || "custody"}: ${String(error?.message || error).slice(0, 200)}`); }
  if (context.trustedKey.credentialId !== credentialId || context.trustedKey.principalId !== principalId
    || expectedPublicKey !== null && context.trustedKey.publicKeySpkiBase64 !== expectedPublicKey) {
    fail("RECORD_JUDGE_CUSTODY_REFUSED", "the referenced credential is not the configured record-judge identity");
  }
  const at = now.getTime();
  if (!(at >= context.trustedKey.validFromMs && at < context.trustedKey.validUntilMs)) {
    fail("RECORD_JUDGE_KEY_NOT_LIVE", "the pinned record-judge key is outside its validity window");
  }
  return Object.freeze({ credentialId, principalId,
    sign: productionRecordJudgeSigner({ context, auth, tooling, proofAuth, scope: { appSnapshotCommit, stateRoot, releaseBindingHash } }) });
}

/**
 * Bind the renewal environment for one configuration.
 *
 * Every check that can refuse without spending anything runs here, in this order, and the first
 * failure throws with a named code: the descriptor and its agreement with the configuration; the
 * sealed runtime's package root; the watcher trust, governed release and pilot ledger files; the
 * registered plan and the cohort's registered sources and hosts; and the record-judge custody.
 * The renewal entry binds the environment before it claims a day, so none of these can cost a
 * start or a signature.
 *
 * `qualification.captureAttempt` replaces only the capturing child — never the launcher's
 * accounting, which a qualification capture must still run through — and exists because a
 * disposable run cannot reach the pilot's real hosts. `qualification.captureLaunch` is narrower:
 * the production capture itself (the staged `run.mjs`, `productionCaptureCommand`, the launcher and
 * its accounting and cap), with only the child's environment extended (a TEST network module) or
 * its node command wrapped (the network-denial launcher). The production command passes neither.
 */
export async function bindAnchorRenewalEnvironment({ config, root, qualification = null }) {
  if (!plain(config) || !absolute(root)) fail("PILOT_ENVIRONMENT_BINDING_INVALID");
  const descriptor = readPilotEnvironmentDescriptor(root);
  const mismatch = [];
  if (descriptor.stateRoot !== config.stateRoot) mismatch.push("stateRoot");
  if (descriptor.appSnapshotCommit !== config.appSnapshotCommit) mismatch.push("appSnapshotCommit");
  const cohortHosts = sortedUnique(descriptor.cohort.hosts.map(bareHost));
  if (JSON.stringify(cohortHosts) !== JSON.stringify(sortedUnique(config.expectedHosts.map(bareHost)))) mismatch.push("expectedHosts");
  if (config.maximumStarts > descriptor.acceptance.anchorDayGrant) mismatch.push("maximumStarts exceeds the anchor day grant");
  if (mismatch.length > 0) fail("PILOT_ENVIRONMENT_CONFIGURATION_MISMATCH", mismatch.join(", "));

  // The sealed runtime, verified by the pinned verifier over the exact bytes it checks.
  try { await verifyRuntime(descriptor.runtime.root, descriptor.runtime.rootHash); }
  catch (error) { fail("PILOT_RUNTIME_UNVERIFIED", String(error?.message || error).slice(0, 300)); }
  for (const name of ["CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH",
    "CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH"]) existingFile(descriptor.watcherEnvironment[name], name);
  existingFile(descriptor.governedRelease.binding, "governedRelease.binding");
  if (!fs.existsSync(descriptor.governedRelease.bundle) || !fs.lstatSync(descriptor.governedRelease.bundle).isDirectory()) {
    fail("PILOT_ENVIRONMENT_INPUT_MISSING", "governedRelease.bundle");
  }
  if (!fs.existsSync(descriptor.runtime.applicationCheckout)) fail("PILOT_ENVIRONMENT_INPUT_MISSING", "runtime.applicationCheckout");
  // The ledger is opened only if it already exists: the runtime's opener would create an empty
  // one, and an empty pilot ledger is a state root nobody prepared.
  const ledgerFile = path.join(descriptor.stateRoot, "catalog-control.sqlite");
  existingFile(ledgerFile, "the pilot state root's catalog ledger");

  const modules = {
    ledger: await runtimeImport(descriptor.runtime.root, "lib/runtime-ledger.mjs"),
    recordControl: await runtimeImport(descriptor.runtime.root, "lib/record-control.mjs"),
    exporter: await runtimeImport(descriptor.runtime.root, "lib/watcher-transport-export.mjs"),
    html: await runtimeImport(descriptor.runtime.root, "lib/catalog-record-html-proof.mjs"),
    control: await runtimeImport(descriptor.runtime.root, "lib/control-plane.mjs"),
    approvals: await runtimeImport(descriptor.runtime.root, "lib/official-host-approval-set.mjs"),
    host: await runtimeImport(descriptor.runtime.root, "lib/host-attestation.mjs"),
    reconciliation: await runtimeImport(descriptor.runtime.root, "lib/record-denominator-reconciliation.mjs"),
  };
  // The bounded pilot manifest the anchor capture runs over, held to the descriptor's cohort before
  // anything is claimed or spent. `run.mjs` reads it again with the runtime's own reader (the
  // authoritative check); this is the early refusal: the pinned digest over its canonical body, the
  // snapshot, and the cohort's records, hosts and source count.
  const boundedPilot = readCaptureManifest(descriptor, modules.control.hashJson);
  const policies = trustPolicies(descriptor.watcherEnvironment);
  let ledger;
  try {
    ({ ledger } = modules.ledger.openVerifiedRuntimeLedger(ledgerFile, { runtimePackageRoot: descriptor.runtime.root,
      ledgerOptions: policies }));
  } catch (error) { fail("PILOT_LEDGER_UNOPENED", String(error?.message || error).slice(0, 300)); }

  try {
    // The plan the pilot has registered is the plan its anchor proves against.
    let registered;
    try { registered = readPilotRenewalCapturePlan({ledger,recordControl:modules.recordControl,
      hashJson:modules.control.hashJson,expectedAppCommit:descriptor.appSnapshotCommit}).registered; }
    catch (error) { fail("PILOT_PLAN_NOT_REGISTERED", String(error?.message || error).slice(0, 300)); }
    const plan = registered?.plan;
    if (!plain(plan) || !Array.isArray(plan.records)) fail("PILOT_PLAN_NOT_REGISTERED");
    // The guidance the descriptor pins must be the guidance the registered release was assembled
    // with (the L3b bootstrap, then each day's anchor built from this same descriptor). A drift
    // here would assemble an anchor the day's registration then compares against other values.
    // The registered manifest carries the two hashes but not the version, so the version is held to
    // the one contract this lane has (review L4).
    if (descriptor.guidance.contractVersion !== PILOT_GUIDANCE_CONTRACT_VERSION
      || registered.manifest?.automaticGuidanceControlContractHash !== descriptor.guidance.controlContractHash
      || registered.manifest?.automaticGuidanceEnforcementBundleHash !== descriptor.guidance.enforcementBundleHash) {
      fail("PILOT_GUIDANCE_MISMATCH", "descriptor guidance differs from the registered release's");
    }
    // The day's release is assembled after the capture, so the plan must still be within the
    // reader's age limit then: refused here, before the day is claimed or anything captured (H1).
    assertPilotPlanUsableAt(plan, new Date(Date.now() + descriptor.capture.timeoutMs + PLAN_AGE_BUILD_MARGIN_MS));
    const surfaces = sortedUnique((plan.surfaceSummaries || []).map((surface) => surface.surfaceId));
    if (JSON.stringify(surfaces) !== JSON.stringify([...PILOT_SURFACES].sort())) fail("PILOT_PLAN_SCOPE_MISMATCH", surfaces.join(","));
    const cohort = new Set(descriptor.cohort.recordIds);
    const records = plan.records.filter((record) => cohort.has(record.recordId));
    if (records.length !== cohort.size) {
      fail("PILOT_COHORT_NOT_IN_PLAN", [...cohort].filter((id) => !records.some((record) => record.recordId === id)).join(","));
    }
    // Membership is not enough: the registered plan spans the catalog, and only the manifest's selected records are
    // transport-eligible in it. The day's named scope must be exactly those, so a descriptor for one approved scope can
    // never run against a release built for another.
    const planCohort = plan.records.filter((record) => record.transportEligible === true).map((record) => record.recordId);
    if (!isExactA6PilotScope(descriptor.acceptance.scope, planCohort)) {
      fail("PILOT_COHORT_NOT_PLAN_SCOPE", `${descriptor.acceptance.scope} against ${planCohort.length} transport-eligible plan records`);
    }
    const sources = registeredSources(ledger);
    const sourceByRecord = new Map(records.map((record) => [record.surfaceId + "\u0000" + record.recordId, sourceForRecord(sources, record)]));
    const cohortSourceIds = sortedUnique([...sourceByRecord.values()].map((source) => source.sourceId));
    const registeredHosts = sortedUnique([...new Map([...sourceByRecord.values()].map((source) => [source.sourceId, source])).values()]
      .flatMap(sourceHosts));
    if (JSON.stringify(registeredHosts) !== JSON.stringify(cohortHosts)) {
      fail("PILOT_COHORT_HOSTS_MISMATCH", `registered ${registeredHosts.join(",")} against configured ${cohortHosts.join(",")}`);
    }
    if (config.expectedSourceCount !== cohortSourceIds.length) {
      fail("PILOT_ENVIRONMENT_CONFIGURATION_MISMATCH", `expectedSourceCount ${config.expectedSourceCount}, registered cohort sources ${cohortSourceIds.length}`);
    }
    // G3: the pilot root's registry is exactly the cohort, so the anchor FULL fetches nothing else.
    // The capture itself refuses an extra active source before any request; refusing here as well
    // keeps the day from being claimed for a capture that would refuse.
    if (JSON.stringify(sources.map((source) => source.sourceId)) !== JSON.stringify(cohortSourceIds)) {
      fail("PILOT_REGISTRY_NOT_COHORT", `${sources.length} active registered sources, ${cohortSourceIds.length} in the cohort`);
    }
    // …and the bounded manifest the capture runs over names exactly that cohort (its records, hosts
    // and one group per registered source). Checked after the registry, so a disagreement between
    // configuration and registration is named as such first.
    if (JSON.stringify(boundedPilot.selectedRecords.map((record) => record.recordId).sort()) !== JSON.stringify([...descriptor.cohort.recordIds].sort())
      || JSON.stringify(sortedUnique(boundedPilot.sourceGroups.map((group) => bareHost(group.sourceHost)))) !== JSON.stringify(cohortHosts)
      || boundedPilot.sourceGroups.length !== cohortSourceIds.length) {
      fail("PILOT_CAPTURE_MANIFEST_NOT_COHORT", "the bounded pilot manifest's records, hosts or source count differ from the registered cohort");
    }
    // Where each cohort fact is printed is the reviewed spec the descriptor pins. A record it does
    // not cover would be captured and then refused at assembly, so it refuses here, before the
    // day is claimed or anything is spent.
    const proofSpec = readPinnedProofSpec(descriptor.proofSpec);
    const uncovered = [];
    for (const record of records) {
      const source = record.sourceCandidates.find((candidate) => candidate.descriptorAvailable);
      try { assertPilotProofSpecCovers(pilotProofSpecRecord(proofSpec, record), record, source?.url); }
      catch (error) { uncovered.push(`${record.recordId} (${error.code})`); }
    }
    if (uncovered.length > 0) {
      fail("PILOT_PROOF_SPEC_INCOMPLETE", `${uncovered.length} of ${records.length} cohort records lack a reviewed proof spec: ${uncovered.join(", ")}`);
    }
    // Official-host evidence for every cohort source must already verify: a source without it
    // would be captured and then refused at assembly, spending starts for nothing.
    for (const sourceId of cohortSourceIds) verifiedHostEvidence({ ledger, approvals: modules.approvals, host: modules.host, sourceId });

    // Record-judge custody: the runtime's own loader, over the referenced file.
    const custody = await recordJudgeCustody({ runtimeRoot: descriptor.runtime.root, credentialRef: descriptor.recordJudge.credentialRef,
      credentialId: descriptor.recordJudge.credentialId, principalId: descriptor.recordJudge.principalId,
      trustPolicy: policies.officialHostTrustPolicy, stateRoot: descriptor.stateRoot, appSnapshotCommit: descriptor.appSnapshotCommit,
      releaseBindingHash: crypto.createHash("sha256").update(fs.readFileSync(descriptor.governedRelease.binding)).digest("hex") });

    const queries = runtimeLedgerQueries(ledger);
    const journalRoot = path.join(descriptor.stateRoot, "pilot-anchor-renewal", "capture-proofs");
    const captureAttempt = typeof qualification?.captureAttempt === "function" ? qualification.captureAttempt
      : productionCaptureAttempt({ descriptor, config, ledger, journalRoot, launch: qualification?.captureLaunch ?? null });
    const recordJudgeSign = custody.sign;
    const currentQueries = () => {
      const state = originalCaptures.get(captureAttempt);
      if (state?.phase === "FULL_RENEWAL_ASSEMBLY" && state.renewalScratch) return state.renewalScratch.queries;
      if (state && state.phase !== "OPEN") fail("ORIGINAL_STARTUP_CONNECTION_HELD");
      return queries;
    };
    const environment = Object.freeze({
      captureAttempt,
      latestPublishedFullAttemptId: () => {
        const state = originalCaptures.get(captureAttempt);
        if (["CLOSED", "FULL_CLOSED", "PRODUCTION_FULL_CLOSED"].includes(state?.phase)) return state.metadata.latestBefore;
        return currentQueries().latestPublishedFullAttemptId();
      },
      publishedFullAttemptsSince: (instant) => currentQueries().publishedFullAttemptsSince(instant),
      receiptAttemptId: (hash) => currentQueries().receiptAttemptId(hash),
      async assemblyInputs({ meteredAttemptId }) {
        const state = originalCaptures.get(captureAttempt);
        const scratch = state?.phase === "FULL_RENEWAL_ASSEMBLY" ? state.renewalScratch : null;
        if (state && state.phase !== "OPEN" && !scratch) fail("ORIGINAL_STARTUP_CONNECTION_HELD");
        if (typeof meteredAttemptId !== "string" || !ID.test(meteredAttemptId)) fail("METERED_ATTEMPT_REQUIRED");
        return buildPilotEnvironmentAssemblyInputs({ ledger: scratch?.ledger ?? ledger, modules, plan, records, cohortSourceIds, sourceByRecord,
          descriptor, proofSpec, meteredAttemptId, ...(scratch ? { releaseDate: scratch.generatedAt.slice(0, 10) } : {}) });
      },
      recordJudgeSign: (request) => {
        const state = originalCaptures.get(captureAttempt);
        if (!state || state.phase === "OPEN") return recordJudgeSign(request);
        if ((!state.signingTest && !state.productionContinuation) || state.phase !== "FULL_RENEWAL_ASSEMBLY" || !state.renewalTicket)
          fail("ORIGINAL_STARTUP_CONNECTION_HELD");
        return (async () => {
        const ticket = state.renewalTicket, ownership = await import("./freshness-pilot-day-state.mjs");
        if (state.productionContinuation) await ownership.refreshOriginalProductionContinuation(state.dayOwnership);
        if (state.k2Test) await ownership.refreshPilotK2TestObservedOwner(state.dayOwnership);
        ownership.admitPilotTestObservedCustody(state.dayOwnership, ticket, request);
        try {
          const ack = await recordJudgeSign(request), bytes = Buffer.from(JSON.stringify(ack, null, 2) + "\n");
          const receipt = Object.freeze({}), fact = { ticket, index: request.index, recordId: request.binding.recordId,
            bytes, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), evidencePersisted: false };
          // Record actual completed crypto before any later observation/persistence failure.
          state.signedFacts.push(fact); originalAcknowledgements.set(receipt, fact);
          if (!state.k2Test) await ownership.observePilotTestOriginalAcknowledgement(state.dayOwnership, ticket, receipt);
          const root = state.productionContinuation ? ownership.originalProductionContinuationContext(state.dayOwnership).evidenceRoot
            : state.metadata.fullEvidence.phaseRoot ?? path.dirname(state.metadata.fullEvidence.contextFile), file = path.join(root,
              (state.productionContinuation ? "original-full-production-judge-ack-" : "original-full-TEST-judge-ack-") + request.index + ".json");
          const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
          try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
          const parent = fs.openSync(root, fs.constants.O_RDONLY);
          try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
          fact.evidencePersisted = true;
          if (state.k2Test) {
            await ownership.refreshPilotK2TestObservedOwner(state.dayOwnership);
            await ownership.observePilotTestOriginalAcknowledgement(state.dayOwnership, ticket, receipt);
          }
          return ack;
        } catch (error) { ownership.failPilotTestObservedSigning(state.dayOwnership); throw error; }
        })();
      },
      close: () => ledger.close(),
    });
    const original = typeof qualification?.captureAttempt === "function" ? null : originalCaptures.get(captureAttempt);
    if (original && original.descriptor === descriptor && original.config === config && original.ledger === ledger)
      { originalEnvironments.set(environment, original); original.renewalRoot=root; original.environment=environment;
        const digest = value => crypto.createHash("sha256").update(JSON.stringify(value, null, 2) + "\n").digest("hex");
        original.signingInputs = { planSha256: digest(plan), guidanceSha256: digest(descriptor.guidance), stagingDirectory: descriptor.anchors.stagingDirectory }; }
    return environment;
  } catch (error) {
    ledger.close();
    throw error;
  }
}

function spawnCollect(command, args, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => { clearTimeout(timer); resolve({ status: null, stdout, stderr: String(error?.message || error), timedOut }); });
    child.on("close", (status, signal) => { clearTimeout(timer); resolve({ status, signal, stdout, stderr, timedOut,pid:child.pid }); });
  });
}

async function spawnOriginalProductionRegistration(operation, descriptor, staged, environmentVariables) {
  const ownership=await import("./freshness-pilot-day-state.mjs");
  const request=ownership.originalProductionRegistrationRequest(operation);
  const { readK1ProductionFullPackage }=await import("./freshness-k1-production-full-package.mjs");
  if((await readK1ProductionFullPackage(descriptor.runtime.root)).runtimeRootHash!==request.runtimeRootHash)
    fail("ORIGINAL_PRODUCTION_REGISTRATION_PACKAGE_CHANGED");
  // Import/setup awaits have ended before the private freshness check and synchronous spawn fence.
  const handle=originalRegistrationOwners.get(operation);
  if(!handle)fail("ORIGINAL_PRODUCTION_REGISTRATION_REQUIRED");
  await ownership.refreshOriginalProductionContinuation(handle);
  const env={...environmentVariables,CC_K1_ORIGINAL_REGISTRATION_PRODUCTION:JSON.stringify(request)};
  if(Object.keys(env).some(key=>key.startsWith("CC_") && /TEST|PROFILE|OVERLAY/.test(key)))fail("ORIGINAL_PRODUCTION_REGISTRATION_REQUIRED");
  return new Promise(resolve=>{
    ownership.assertOriginalProductionRegistrationDispatch(operation);
    const child=spawn(process.execPath,["--import",path.join(descriptor.runtime.root,"lib/k1-production-registration-observer.mjs"),
      path.join(descriptor.runtime.root,"tools/sync-record-release.mjs"),"--release",staged,
      "--expected-app-commit",descriptor.appSnapshotCommit,"--max-age-seconds",String(descriptor.anchors.maxRecordReleaseAgeSeconds)],
      {cwd:descriptor.runtime.root,env,stdio:["ignore","pipe","pipe","ipc"]});
    let stdout="",stderr="",frame=null,count=0,timedOut=false,protocolError=null;
    const stop=()=>{protocolError="ORIGINAL_PRODUCTION_REGISTRATION_PROTOCOL_REFUSED";child.kill("SIGKILL");};
    const timer=setTimeout(()=>{timedOut=true;child.kill("SIGKILL");},120000);
    child.stdout.on("data",bytes=>{stdout+=bytes;if(Buffer.byteLength(stdout)+Buffer.byteLength(stderr)>4*1024*1024)stop();});
    child.stderr.on("data",bytes=>{stderr+=bytes;if(Buffer.byteLength(stdout)+Buffer.byteLength(stderr)>4*1024*1024)stop();});
    child.on("message",(message,handle)=>{count++;if(handle||count!==1||Buffer.byteLength(JSON.stringify(message))>16384){handle?.destroy?.();stop();}else frame=message;});
    child.on("error",()=>{protocolError="ORIGINAL_PRODUCTION_REGISTRATION_SPAWN_REFUSED";});
    child.on("close",(status,signal)=>{clearTimeout(timer);resolve({status,signal,stdout,stderr,pid:child.pid,timedOut,
      registrationFrame:frame,registrationProtocolError:protocolError,registrationFrameCount:count});});
  });
}
const originalRegistrationOwners=new WeakMap();
/**
 * Register a renewed anchor, then promote it to the one directory the scoped run reads.
 *
 * The runtime's registration tool authenticates the staged anchor against the pilot ledger and
 * copies it into the ledger's own immutable release store, so registration does not depend on
 * where the anchor sits afterwards. Only a registered anchor is promoted: a refused registration
 * moves nothing, and the scoped run keeps reading yesterday's anchor, which the day then does not
 * reach. The scoped run's protected configuration names a single `nativeReleaseDirectory`, and the
 * assembler refuses to reuse a directory, so each day's anchor is staged under its attempt and
 * moved into place; the previous one is kept, renamed, never deleted.
 */
async function registerAndPromote({ anchor, descriptor, environmentVariables,dayOwnership=null }) {
  const ownership=dayOwnership===null?null:await import("./freshness-pilot-day-state.mjs");
  const k2Test = ownership?.isPilotK2TestObservedOwner(dayOwnership);
  let registrationOperation=null,promotionOperation=null;
  try {
  const staged = anchor?.receipt?.directory;
  if (typeof staged !== "string" || !within(staged, descriptor.anchors.stagingDirectory) || anchor.directory !== staged) {
    fail("ANCHOR_NOT_FROM_THIS_ENVIRONMENT", "the anchor was not assembled into this environment's staging directory");
  }
  if(ownership)registrationOperation=await ownership.preparePilotTestObservedNativeRegistration(dayOwnership,anchor,descriptor);
  const production = dayOwnership !== null && (()=>{try{ownership.originalProductionContinuationContext(dayOwnership);return true;}catch{return false;}})();
  if(production)originalRegistrationOwners.set(registrationOperation,dayOwnership);
  if (k2Test) await ownership.refreshPilotK2TestObservedOwner(dayOwnership);
  const result = production ? await spawnOriginalProductionRegistration(registrationOperation,descriptor,staged,environmentVariables)
    : await spawnCollect(process.execPath, [path.join(descriptor.runtime.root, "tools/sync-record-release.mjs"),
    "--release", staged, "--expected-app-commit", descriptor.appSnapshotCommit,
    "--max-age-seconds", String(descriptor.anchors.maxRecordReleaseAgeSeconds)],
  { cwd: descriptor.runtime.root, env: environmentVariables, timeoutMs: 120_000 });
  let evidenceFailure=null;
  if(registrationOperation){
    originalRegistrationExecutions.set(result,{operation:registrationOperation,pid:result.pid,status:result.status,
      ...(production ? {frame: result.registrationFrame} : {})});
    try{await ownership.preservePilotTestOriginalRegistrationExecution(registrationOperation,result);}
    catch(error){
      if(result.status===0)throw error;
      evidenceFailure=typeof error.code==="string"?error.code:"EVIDENCE_WRITE_FAILED";
    }
    if(production && (result.registrationProtocolError || result.registrationFrameCount !== 1)) fail("ORIGINAL_PRODUCTION_REGISTRATION_PROTOCOL_REFUSED");
  }
  if (result.status !== 0) {
    let cleanupFailure=null;
    try{if(registrationOperation)ownership.abortPilotTestObservedSigningOperation(registrationOperation);}
    catch(error){cleanupFailure=typeof error.code==="string"?error.code:"CLEANUP_FAILED";}
    finally{if(ownership)ownership.failPilotTestObservedSigning(dayOwnership);}
    return {status:result.status,stdout:result.stdout,stderr:result.stderr,stagedAt:staged,promotedTo:null,
      ...(evidenceFailure?{evidenceFailure}:{}),...(cleanupFailure?{cleanupFailure}:{})};
  }
  if(registrationOperation)await ownership.completePilotTestObservedNativeRegistration(registrationOperation,result);
  if (k2Test) await ownership.refreshPilotK2TestObservedOwner(dayOwnership);
  const current = descriptor.anchors.currentDirectory;
  let supersededTo = null;
  if(ownership)promotionOperation=ownership.preparePilotTestObservedPromotion(dayOwnership,staged,current);
  try {
    if (fs.existsSync(current)) {
      supersededTo = `${current}.superseded-${new Date().toISOString().replace(/[:.]/gu, "")}-${crypto.randomUUID().slice(0, 8)}`;
      fs.renameSync(current, supersededTo);
    }
    fs.mkdirSync(path.dirname(current), { recursive: true, mode: 0o700 });
    fs.renameSync(staged, current);
    if(promotionOperation){
      const receipt=Object.freeze({}),stat=fs.lstatSync(current,{bigint:true});
      originalPromotionWrites.set(receipt,{operation:promotionOperation,staged,current,supersededTo,identity:["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(key=>String(stat[key]))});
      await ownership.completePilotTestObservedPromotion(promotionOperation,receipt);
    }
  } catch (error) {
    fail("ANCHOR_PROMOTION_FAILED", `registered, but not moved into ${current} (${error?.code || "rename failed"}); `
      + (supersededTo ? `the previous anchor is at ${supersededTo}` : "no previous anchor existed"));
  }
  return { status: 0, stdout: result.stdout, stderr: result.stderr, stagedAt: staged, promotedTo: current, supersededTo };
  }catch(error){
    let cleanupFailure=null;
    try{if(registrationOperation)ownership.abortPilotTestObservedSigningOperation(registrationOperation);}
    catch(cleanup){cleanupFailure=cleanup;}
    try{if(promotionOperation)ownership.abortPilotTestObservedSigningOperation(promotionOperation);}
    catch(cleanup){cleanupFailure??=cleanup;}
    finally{if(ownership)ownership.failPilotTestObservedSigning(dayOwnership);}
    if(cleanupFailure)throw Object.assign(new Error("registration failed; isolated reference cleanup requires repair",{cause:error}),
      {code:error.code??"REGISTRATION_FAILED",cleanupFailure});
    throw error;
  }
}

/**
 * The scoped run the scheduler itself reaches: the protected selector with `--supervised`, whose
 * no-claim path hands the occurrence to the production bridge. The receipt is the bridge's own
 * JSON on the selector's stdout. Before spawning, the selection root's protected scoped-run
 * configuration must name the directory this environment promotes anchors into, so the run can
 * only compile against the anchor this day renewed.
 */
async function supervisedScopedRun({ descriptor, environmentVariables, dayOwnership=null }) {
  const { value: scoped } = readProtectedJson(path.join(descriptor.scopedRun.selectionRoot, "scoped-run.json"), "scoped-run configuration");
  if (scoped?.nativeReleaseDirectory !== descriptor.anchors.currentDirectory) {
    fail("SCOPED_RUN_ANCHOR_MISMATCH", "the scoped run's nativeReleaseDirectory is not this environment's current anchor");
  }
  existingFile(descriptor.scopedRun.selectorModule, "scopedRun.selectorModule");
  if(dayOwnership!==null){
    const owner=await import("./freshness-pilot-day-state.mjs");
    if(owner.isPilotK1OriginalScopedConnectionArmed(dayOwnership)){
      const selector=await import(pathToFileURL(descriptor.scopedRun.selectorModule).href);
      return selector.supervisedExecutableSelection(descriptor.scopedRun.selectionRoot,
        {observedOwner:owner.readPilotK1OriginalScopedPreparedTicket(dayOwnership)});
    }
  }
  const result = await spawnCollect(process.execPath, [descriptor.scopedRun.selectorModule, "--supervised", descriptor.scopedRun.selectionRoot],
    { cwd: path.dirname(descriptor.scopedRun.selectorModule), env: environmentVariables, timeoutMs: descriptor.scopedRun.timeoutMs });
  const receipt = lastJsonDocument(result.stdout);
  if (!plain(receipt)) {
    fail("SCOPED_RUN_RECEIPT_UNREADABLE", `selector exited ${result.status}${result.timedOut ? " (timed out)" : ""}: `
      + String(result.stderr || "").trim().slice(0, 300));
  }
  return receipt;
}

/** The selector prints its receipt as the final JSON document on stdout. */
export function lastJsonDocument(text) {
  const source = String(text || "");
  for (let start = source.lastIndexOf("{"); start >= 0; start = source.lastIndexOf("{", start - 1)) {
    try {
      const value = JSON.parse(source.slice(start));
      if (plain(value)) return value;
    } catch { /* not a complete document from here; keep looking earlier */ }
  }
  return null;
}

/**
 * Bind the rest of the composed day: registration, the scoped run and the acceptance allocation.
 * `qualification.runScoped` replaces only the supervised scoped run, whose SUPERVISED authority
 * would reach the pilot's real hosts; the production command never passes it.
 */
export function bindDailyCycleEnvironment({ config, root, qualification = null,dayOwnership=null }) {
  const descriptor = readPilotEnvironmentDescriptor(root);
  if (descriptor.stateRoot !== config.stateRoot || descriptor.appSnapshotCommit !== config.appSnapshotCommit) {
    fail("PILOT_ENVIRONMENT_CONFIGURATION_MISMATCH", "stateRoot, appSnapshotCommit");
  }
  const environmentVariables = { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME ?? "",
    ...descriptor.watcherEnvironment, CC_REPO: descriptor.runtime.applicationCheckout, WATCHER_STATE_DIR: descriptor.stateRoot };
  return Object.freeze({
    registerAnchor: ({ anchor }) => registerAndPromote({ anchor, descriptor, environmentVariables,dayOwnership }),
    runScoped: typeof qualification?.runScoped === "function" ? qualification.runScoped
      : () => supervisedScopedRun({ descriptor, environmentVariables,dayOwnership }),
    allocation: Object.freeze({ ...descriptor.acceptance }),
    descriptorSha256: descriptor.descriptorSha256,
  });
}
