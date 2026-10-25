// Connected original TEST day only: no production human presence, source authority or cycle credit.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
import { canonicalCatalogJson, signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { K1_TOUCHID_KEY_ID } from "../freshness-k1-presence.mjs";
import { RENEWAL_JOURNAL_DIRECTORY, civilDateOf } from "../freshness-pilot-anchor-renewal.mjs";
import { preparePilotK1TestChallenge, reservePilotK1TestPresenceAttempt, claimPilotK1TestDay, readPilotDayState, runRecordedPilotDay } from "../freshness-pilot-day-state.mjs";
import { runDailyPilotCycle } from "../freshness-daily-cycle.mjs";

export async function runCurrent884ConnectedTestDay({ context: c, config, renewAnchor, registerAnchor, runScoped, allocation }) {
  assert.equal(c, globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]);
  assert.equal(c.role, "native-driver"); assert.equal(c.anchor.connectedDay, true);
  assert.equal(c.anchor.scopedOwner.profile, "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY");
  assert.equal(c.operationalAuthorization, false); assert.equal(c.counted, false);
  // These are declared projections of this authenticated TEST fixture, not a production context provider.
  const context = { stageDigest: c.anchor.selectionHash, manifestDigest: c.anchor.manifestDigest,
    tupleDigest: sha256Canonical(c.tuple), authorityDigest: sha256Canonical({ scope: "TEST_ONLY", owner: config.ownerPrincipalId }),
    floorDigest: sha256Canonical({ scope: "TEST_ONLY", epoch: config.ownerEpoch }),
    sourceWindowDigest: sha256Canonical(c.data.descriptor), implementationCommit: c.tuple.implementation.commit,
    protectedContextDigest: c.contextDigest };
  const prepared = preparePilotK1TestChallenge({ config, qualification: {}, context, route: "DAILY" });
  const ledgerBeforePresence = fs.readFileSync(config.ledgerPath);
  const presence = reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle });
  assert.equal(presence.dayConsumed, true); assert.equal(presence.nonceConsumed, true);
  assert.equal(presence.helperInvoked, false); assert.equal(presence.executionAuthority, false);
  assert.equal(readPilotDayState(config).state, "K1_PRESENCE_RESERVED");
  assert.deepEqual(fs.readFileSync(config.ledgerPath), ledgerBeforePresence);
  const presenceRoot = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY);
  const intentFile = path.join(presenceRoot, "cycle-days", civilDateOf(new Date()) + ".k1-attempt.json");
  const nonceFile = path.join(presenceRoot, "k1-nonces", prepared.challenge.nonce + ".json");
  const intentBytes = fs.readFileSync(intentFile), nonceBytes = fs.readFileSync(nonceFile);
  assert.equal(crypto.createHash("sha256").update(intentBytes).digest("hex"), presence.intentSha256);
  // This local software TEST signature follows the durable burn; no native approval is invoked.
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pinnedKeys = { [K1_TOUCHID_KEY_ID]: Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
  const signed = await signCatalogEnvelope(prepared.challenge, { keyId: K1_TOUCHID_KEY_ID, privateKeyPkcs8 });
  const receiptBytes = canonicalCatalogJson(signed);
  const dayOwnership = await claimPilotK1TestDay({ challengeHandle: prepared.challengeHandle, receiptBytes, pinnedKeys });
  const claimFile = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "cycle-days", civilDateOf(new Date()) + ".claim.json");
  const claimed = JSON.parse(fs.readFileSync(claimFile));
  assert.equal(claimed.schemaVersion, 3); assert.deepEqual(claimed.k1.receipt, signed);
  assert.equal(claimed.k1.presenceAttemptSha256, presence.intentSha256);
  const receipt = await runRecordedPilotDay({ config, qualification: {}, dayOwnership,
    execute: ({ recordProgress, civilDate, dayOwnership }) => runDailyPilotCycle({
      ledgerPath: config.ledgerPath, allocation,
      renewAnchor: async () => renewAnchor(dayOwnership), registerAnchor, runScoped, recordProgress, civilDate,
    }) });
  assert.equal(receipt.code, 78); assert.equal(receipt.counted, false);
  assert.equal(receipt.stoppedAt, "PRODUCTION_RUN_RECEIPT_REQUIRED");
  assert.deepEqual(receipt.completedSteps, ["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN", "ACCEPTANCE"]);
  assert.equal(readPilotDayState(config).state, "REVIEW_REQUIRED");
  const beforeRecovery = fs.readFileSync(config.ledgerPath);
  let repeated = 0;
  const recovered = await runRecordedPilotDay({ config, qualification: {}, execute: () => { repeated++; throw Error("MUST_NOT_REPEAT_DAY"); } });
  assert.equal(recovered.code, 78); assert.equal(repeated, 0);
  assert.deepEqual(fs.readFileSync(config.ledgerPath), beforeRecovery);
  assert.deepEqual(fs.readFileSync(intentFile), intentBytes); assert.deepEqual(fs.readFileSync(nonceFile), nonceBytes);
  assert.throws(() => reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle }),
    /DAY_K1_PRESENCE_CHALLENGE_REQUIRED/);
  const burns = fs.readdirSync(path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "record-signing-reservations"));
  assert.equal(burns.length, 2);
  return { stoppedAt: receipt.stoppedAt, completedSteps: receipt.completedSteps, terminalState: readPilotDayState(config).state,
    canonicalClaimSchema: claimed.schemaVersion, fullSignedReceiptRetained: true, signingReservations: burns.length,
    presenceIntentRetained: true, nonceBurnRetained: true, repeatedPresenceRefused: true, nativeApprovalInvoked: false,
    repeatedExecutions: repeated, recoveryLedgerUnchanged: true, humanPresenceQualified: false,
    productionReceiptQualified: false, counted: false, operationalAuthorization: false, authorizedStarts: 0 };
}


/** Actual original configured FAILED-startup only. Genuine software TEST receipt; zero cycle or human-presence credit. */
export async function runCurrent884OriginalStartupTest({ context: c, config, environment, root, allocation }) {
  assert.equal(c, globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]);
  assert.equal(c.role, "native-driver"); assert.equal(c.anchor.originalStartupTest, true);
  const { prepareOriginalPilotTestStartupEnvironment, inspectOriginalPilotTestStartupEnvironment,
    productionCaptureAttempt, bindAnchorRenewalEnvironment, readPilotEnvironmentDescriptor } = await import("../freshness-pilot-environment.mjs");
  const { preparePilotK1ObservedTestChallenge, inspectPilotTestDayOwnership } = await import("../freshness-pilot-day-state.mjs");
  const { renewConfiguredPilotAnchor } = await import("../freshness-pilot-anchor-renewal.mjs");
  const beforeLedger = fs.readFileSync(config.ledgerPath);
  const networkBefore = fs.existsSync(c.anchor.pageLog) ? fs.readFileSync(c.anchor.pageLog) : null;
  const descriptor = readPilotEnvironmentDescriptor(root); let foreignOperations = 0;
  const foreignCapture = productionCaptureAttempt({ descriptor: { ...descriptor, runtime: { ...descriptor.runtime,
    root: path.join(c.root, "unconfigured-runtime-TEST") } }, config, journalRoot: path.join(c.root, "unconfigured-proof-TEST"),
    ledger: { db: { prepare() { foreignOperations++; throw Error("FOREIGN_CAPTURE_MUST_NOT_BE_READ"); } }, close() { foreignOperations++; } },
    launch: { preloadByArgument: true } });
  const counterfeit = await bindAnchorRenewalEnvironment({ config, root, qualification: { captureAttempt: foreignCapture,
    captureLaunch: { preloadByArgument: true } } });
  try { await assert.rejects(() => prepareOriginalPilotTestStartupEnvironment(counterfeit), /ORIGINAL_STARTUP_ENVIRONMENT_REQUIRED/); }
  finally { counterfeit.close(); }
  assert.equal(foreignOperations, 0);
  assert.deepEqual(await prepareOriginalPilotTestStartupEnvironment(environment), { closed: true, executionAuthority: false, captureAllowed: false });
  assert.equal(inspectOriginalPilotTestStartupEnvironment(environment).phase, "CLOSED");
  const context = { stageDigest: c.anchor.selectionHash, manifestDigest: c.anchor.manifestDigest,
    tupleDigest: sha256Canonical(c.tuple), authorityDigest: sha256Canonical({ scope: "TEST_ONLY", owner: config.ownerPrincipalId }),
    floorDigest: sha256Canonical({ scope: "TEST_ONLY", epoch: config.ownerEpoch }), sourceWindowDigest: sha256Canonical(c.data.descriptor),
    implementationCommit: c.tuple.implementation.commit, protectedContextDigest: c.contextDigest };
  const prepared = await preparePilotK1ObservedTestChallenge({ config, qualification: {}, context, route: "DAILY" });
  const presence = reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle });
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pinnedKeys = { [K1_TOUCHID_KEY_ID]: Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
  const signed = await signCatalogEnvelope(prepared.challenge, { keyId: K1_TOUCHID_KEY_ID, privateKeyPkcs8 });
  const dayOwnership = await claimPilotK1TestDay({ challengeHandle: prepared.challengeHandle, receiptBytes: canonicalCatalogJson(signed), pinnedKeys });
  const journal = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY);
  const witnesses = [path.join(journal, "cycle-days", civilDateOf(new Date()) + ".k1-attempt.json"),
    path.join(journal, "k1-nonces", prepared.challenge.nonce + ".json"),
    path.join(journal, "cycle-days", civilDateOf(new Date()) + ".claim.json")];
  const witnessBytes = witnesses.map(file => fs.readFileSync(file));
  const fault = c.anchor.originalStartupFault, expectedStop = fault === "NONE" ? "K1_TEST_STARTUP_HELD"
    : fault === "LEDGER_IDENTITY_AFTER_SQL" ? "DAY_K1_CONTEXT_CHANGED"
      : fault === "MISSING_FRAME" ? "DAY_K1_DATA_REQUIRED" : "DAY_K1_STARTUP_CHILD_REFUSED";
  let snapshots = 0, replacedIdentity = false;
  const originalRemove = fs.rmSync;
  if (fault === "LEDGER_IDENTITY_AFTER_SQL") fs.rmSync = function (target, ...args) {
    const result = originalRemove.call(fs, target, ...args);
    if (typeof target === "string" && path.dirname(target) === c.root && path.basename(target).startsWith("pilot-readonly-snapshot-") && ++snapshots === 2) {
      const retained = path.join(c.root, "TEST-retained-ledger-before-identity-replacement.jsonl");
      const originalInode = fs.lstatSync(config.ledgerPath).ino;
      fs.renameSync(config.ledgerPath, retained);
      fs.writeFileSync(config.ledgerPath, beforeLedger, { flag: "wx", mode: 0o600 });
      assert.equal(fs.lstatSync(retained).ino, originalInode);
      assert.notEqual(fs.lstatSync(config.ledgerPath).ino, originalInode); replacedIdentity = true;
    }
    return result;
  };
  const forbidden = () => { throw Error("STARTUP_MUST_NOT_REACH_REGISTER_OR_SCOPED"); };
  let receipt;
  try { receipt = await runRecordedPilotDay({ config, qualification: {}, dayOwnership,
    execute: ({ recordProgress, civilDate, dayOwnership }) => runDailyPilotCycle({ ledgerPath: config.ledgerPath,
      allocation, recordProgress, civilDate,
      renewAnchor: async () => {
        const outcome = await renewConfiguredPilotAnchor({ root, environment, dayOwnership,
          supervisor: c.anchor.nativeAssembly.supervisor, qualification: {}, expectedConfigSha256: config.configSha256 });
        assert.equal(outcome.stoppedAt, expectedStop, JSON.stringify(outcome));
        throw Object.assign(new Error(expectedStop), { code: expectedStop });
      }, registerAnchor: forbidden, runScoped: forbidden }) }); }
  finally { fs.rmSync = originalRemove; }
  assert.equal(receipt.code, 78); assert.equal(receipt.stoppedAt, expectedStop);
  // The original schema calls these completedSteps but pushes RENEW_ANCHOR before awaiting its held result.
  assert.deepEqual(receipt.completedSteps, ["LEDGER_PREFIX", "RENEW_ANCHOR"]); assert.equal(receipt.counted, false);
  const outcome = inspectOriginalPilotTestStartupEnvironment(environment);
  assert.equal(outcome.phase, "STARTUP_SPENT");
  if (fault === "NONE") {
    assert.equal(outcome.result?.status, "VALIDATED_HELD"); assert.equal(outcome.result.sqlAndFilesExact, true);
    assert.equal(outcome.result.appendedStarts, 0);
  } else assert.equal(outcome.result, null);
  if (fault === "LEDGER_IDENTITY_AFTER_SQL") assert.equal(replacedIdentity, true);
  if (["FOREIGN_NONCE", "DUPLICATE_FRAME", "MISSING_FRAME"].includes(fault))
    assert.equal(JSON.parse(fs.readFileSync(path.join(c.root, "startup-IPC-fault.json"))).fault, fault);
  assert.throws(() => inspectPilotTestDayOwnership({ handle: dayOwnership, config, qualification: {}, route: "DAILY" }));
  await assert.rejects(() => environment.captureAttempt(dayOwnership), /ORIGINAL_STARTUP_CONNECTION_HELD/);
  assert.throws(() => reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle }));
  assert.deepEqual(fs.readFileSync(config.ledgerPath), beforeLedger);
  witnesses.forEach((file, index) => assert.deepEqual(fs.readFileSync(file), witnessBytes[index]));
  assert.deepEqual(fs.existsSync(c.anchor.pageLog) ? fs.readFileSync(c.anchor.pageLog) : null, networkBefore);
  return { stoppedAt: receipt.stoppedAt, originalReceiptSteps: receipt.completedSteps, comparison: outcome.result,
    fault, replacedIdentity, replacementCaptureRefused: true, durableIntentAndNonceRetained: presence.durablyConsumed,
    repeatedOwnerRefused: true, repeatedCaptureRefused: true, additionalNetworkCalls: 0, appendedStarts: 0,
    nativeApprovalInvoked: false, humanPresenceQualified: false, executionAuthority: false, captureAllowed: false,
    counted: false, operationalAuthorization: false };
}

/** One original FULL and direct unsigned assembly diagnostic. Stops before signing reservation, registration or scoped work. */
export async function runCurrent884OriginalFullTest({ context: c, config, environment, root, allocation,registerAnchor=null,runScoped=null }) {
  assert.equal(c, globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]);
  assert.equal(c.role, "native-driver"); assert.equal(c.anchor.originalFullTest, true);
  const { prepareOriginalPilotTestFullEnvironment, prepareOriginalPilotTestFullRenewalEnvironment, prepareOriginalPilotTestFullSigningEnvironment,prepareOriginalPilotTestFullRegistrationEnvironment,
    inspectOriginalPilotTestFullEnvironment } = await import("../freshness-pilot-environment.mjs");
  const normalRenewal = c.anchor.originalFullRenewalTest === true, signingTest = c.anchor.originalFullSigningTest === true,registrationTest=c.anchor.originalFullRegistrationTest===true;
  const holdCode = registrationTest?"K1_TEST_SCOPED_WORKER_LINEAGE_HELD":signingTest ? "DAY_K1_REGISTRATION_NOT_QUALIFIED" : normalRenewal ? "DAY_K1_SIGNING_NOT_QUALIFIED" : "K1_TEST_FULL_DIAGNOSTIC_HELD";
  const { preparePilotK1ObservedTestChallenge, inspectPilotTestDayOwnership } = await import("../freshness-pilot-day-state.mjs");
  const { renewConfiguredPilotAnchor } = await import("../freshness-pilot-anchor-renewal.mjs");
  const beforeLedger = fs.readFileSync(config.ledgerPath), previousFull = await environment.latestPublishedFullAttemptId();
  assert.deepEqual(await (registrationTest?prepareOriginalPilotTestFullRegistrationEnvironment:signingTest ? prepareOriginalPilotTestFullSigningEnvironment : normalRenewal ? prepareOriginalPilotTestFullRenewalEnvironment : prepareOriginalPilotTestFullEnvironment)(environment), { closed: true, executionAuthority: false, captureAllowed: false });
  assert.equal(inspectOriginalPilotTestFullEnvironment(environment).phase, "FULL_CLOSED");
  assert.equal(await environment.latestPublishedFullAttemptId(), previousFull);
  const context = { stageDigest: c.anchor.selectionHash, manifestDigest: c.anchor.manifestDigest,
    tupleDigest: sha256Canonical(c.tuple), authorityDigest: sha256Canonical({ scope: "TEST_ONLY", owner: config.ownerPrincipalId }),
    floorDigest: sha256Canonical({ scope: "TEST_ONLY", epoch: config.ownerEpoch }), sourceWindowDigest: sha256Canonical(c.data.descriptor),
    implementationCommit: c.tuple.implementation.commit, protectedContextDigest: c.contextDigest };
  const prepared = await preparePilotK1ObservedTestChallenge({ config, qualification: {}, context, route: "DAILY" });
  const presence = reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle });
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pinnedKeys = { [K1_TOUCHID_KEY_ID]: Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
  const signed = await signCatalogEnvelope(prepared.challenge, { keyId: K1_TOUCHID_KEY_ID, privateKeyPkcs8 });
  const dayOwnership = await claimPilotK1TestDay({ challengeHandle: prepared.challengeHandle, receiptBytes: canonicalCatalogJson(signed), pinnedKeys });
  const journal = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY);
  const witnesses = [path.join(journal, "cycle-days", civilDateOf(new Date()) + ".k1-attempt.json"),
    path.join(journal, "k1-nonces", prepared.challenge.nonce + ".json"),
    path.join(journal, "cycle-days", civilDateOf(new Date()) + ".claim.json")];
  const witnessBytes = witnesses.map(file => fs.readFileSync(file));
  const forbidden = () => { throw Error("FULL_DIAGNOSTIC_MUST_NOT_REACH_ASSEMBLY_REGISTER_OR_SCOPED"); };
  let scopedEvidence=null;
  const receipt = await runRecordedPilotDay({ config, qualification: {}, dayOwnership,
    execute: ({ recordProgress, civilDate, dayOwnership }) => runDailyPilotCycle({ ledgerPath: config.ledgerPath,
      allocation, recordProgress, civilDate, renewAnchor: async () => {
        const outcome = await renewConfiguredPilotAnchor({ root, environment, dayOwnership,
          supervisor: c.anchor.nativeAssembly.supervisor, qualification: {}, expectedConfigSha256: config.configSha256 });
        const code = value => typeof value === "string" && /^[A-Z][A-Z0-9_]{0,100}$/.test(value) ? value : null;
        console.log("CURRENT884_FULL_DIAGNOSTIC_STOP " + JSON.stringify({ code: outcome.code, status: code(outcome.status),
          stoppedAt: code(outcome.stoppedAt), reason: code(outcome.reason),
          childObservation: inspectOriginalPilotTestFullEnvironment(environment).childObservation }));
        if(registrationTest){assert.equal(outcome.code,0,JSON.stringify(outcome));return outcome.renewal;}
        assert.equal(outcome.stoppedAt, holdCode, JSON.stringify(outcome));
        throw Object.assign(new Error(holdCode), { code: holdCode });
      }, registerAnchor:registrationTest?args=>registerAnchor({...args,dayOwnership}):forbidden,
      runScoped:registrationTest?async()=>{
        assert.equal(typeof runScoped,"function");
        const ownership=await import("../freshness-pilot-day-state.mjs");
        const handoff=ownership.issuePilotTestObservedScopedHandoff(dayOwnership);
        for(const fake of [{},{...handoff}])assert.throws(()=>ownership.armPilotTestObservedScopedDispatch(fake,c));
        ownership.armPilotTestObservedScopedDispatch(handoff,c);
        scopedEvidence=await runScoped();
        assert.throws(()=>ownership.armPilotTestObservedScopedDispatch(handoff,c));
        assert.throws(()=>inspectPilotTestDayOwnership({handle:dayOwnership,config,qualification:{},route:"DAILY"}));
        throw Object.assign(new Error(holdCode),{code:holdCode});
      }:forbidden }) });
  assert.equal(receipt.code, 78); assert.equal(receipt.stoppedAt, holdCode);
  assert.equal(receipt.counted, false); assert.deepEqual(receipt.completedSteps, registrationTest?["LEDGER_PREFIX","RENEW_ANCHOR","REGISTER_ANCHOR","SCOPED_RUN"]:["LEDGER_PREFIX", "RENEW_ANCHOR"]);
  const outcome = inspectOriginalPilotTestFullEnvironment(environment), result = outcome.result;

  if(registrationTest){
    const ownership=await import("../freshness-pilot-day-state.mjs"),stages=ownership.inspectPilotTestObservedStage2Result(dayOwnership);
    assert.equal(stages.registrationCompared,true);assert.equal(stages.promoted,true);assert.equal(stages.registrationProgress,true);
    assert.equal(stages.canonicalOwnerClosed,true);assert.equal(stages.nativeRegistrationClockInputs,14);
    assert.equal(scopedEvidence.code,0);assert.equal(scopedEvidence.occurrenceStatus,"COMPLETED");
    assert.equal(scopedEvidence.reportDenominator,341);assert.equal(scopedEvidence.reported,1);
    assert.equal(scopedEvidence.compiled.accounting.eligibleRecordCount,2);assert.equal(scopedEvidence.compiled.accounting.unavailableRecordCount,339);
    assert.equal(scopedEvidence.beforeStarts,stages.fullClosingStarts);assert.equal(scopedEvidence.afterStarts,stages.fullClosingStarts+2);
    assert.deepEqual(scopedEvidence.groupStarts,[1,1]);assert.ok(scopedEvidence.canonicalLineage?.sha256);
    const lineageBytes=fs.readFileSync(scopedEvidence.canonicalLineage.file),lineage=JSON.parse(lineageBytes);
    assert.equal(hash(lineageBytes),scopedEvidence.canonicalLineage.sha256);assert.equal(lineage.canonicalClaimSha256,hash(witnessBytes[2]));
    assert.equal(lineage.attemptId,scopedEvidence.attemptId);assert.equal(lineage.contextDigest,c.contextDigest);
    witnesses.forEach((file,index)=>assert.deepEqual(fs.readFileSync(file),witnessBytes[index]));
    assert.deepEqual(fs.readFileSync(config.ledgerPath).subarray(0,beforeLedger.length),beforeLedger);
    await assert.rejects(()=>environment.captureAttempt(dayOwnership));
    assert.throws(()=>reservePilotK1TestPresenceAttempt({challengeHandle:prepared.challengeHandle}));
    const summary={type:"ORIGINAL_FULL_REGISTRATION_SCOPED_WORKER_CONFIGURED_TEST_HELD",stoppedAt:holdCode,
      captureAttemptId:result.attemptId,comparison:result.comparison,normalAssembly:outcome.normalRenewalResult,
      sameOwnerLineageThroughConsumedHandoff:true,canonicalOwnerClosedBeforeScoped:true,completePostScopedSqlAndFiles:false,
      registration:stages,scoped:{attemptId:scopedEvidence.attemptId,occurrenceStatus:scopedEvidence.occurrenceStatus,
        beforeStarts:scopedEvidence.beforeStarts,afterStarts:scopedEvidence.afterStarts,recordDenominator:341,eligibleRecords:2,unavailableRecords:339,
        reported:1,canonicalLineage:scopedEvidence.canonicalLineage,durableWorker:scopedEvidence.durableWorker},
      durableIntentAndNonceRetained:true,repeatedOwnerRefused:true,repeatedCaptureRefused:true,
      humanPresenceQualified:false,executionAuthority:false,captureAllowed:false,counted:false};
    const normalDiagnosticFile=path.join(c.root,"original-full-TEST-registration-scoped-worker.json");
    fs.writeFileSync(normalDiagnosticFile,JSON.stringify(summary)+"\n",{flag:"wx",mode:0o600});return{normalDiagnosticFile,...summary};
  }

  if (normalRenewal) {
    assert.equal(outcome.phase, "FULL_RENEWAL_SPENT");
    assert.equal(result.status, "COMPARED_FOR_NORMAL_RENEWAL_TEST_ONLY");
    assert.equal(result.sqlAndFilesExact, true); assert.equal(result.retentionObserved, true);
    assert.deepEqual(result.comparison, { comparedTables: 23, artifactCount: 8, zeroDeletionPredicted: true });
    const assembly = outcome.normalRenewalResult;
    assert.equal(assembly.type, signingTest ? "ORIGINAL_FULL_NORMAL_RENEWAL_SIGNED_HELD_TEST_ONLY" : "ORIGINAL_FULL_NORMAL_RENEWAL_UNSIGNED_HELD_TEST_ONLY");
    for (const flag of ["normalRenewalRouteConnected", "predictedSqlOnly", "nativePolicyEvaluation", signingTest ? "heldBeforeRegistration" : "heldBeforeSigningReservation"])
      assert.equal(assembly[flag], true);
    if (!signingTest) assert.equal(assembly.unsignedBindings, 2);
    assert.equal(assembly.evaluationClockInputs, signingTest ? 22 : 12);
    assert.equal(assembly.signingReservations, signingTest ? 2 : 0); assert.equal(assembly.signatures, signingTest ? 2 : 0);
    assert.equal(assembly.releaseWritten, signingTest);
    if (signingTest) {
      assert.equal(assembly.releaseWriterCompared, true); assert.equal(assembly.nativeReaderAccepted, true);
      assert.equal(fs.readdirSync(assembly.releaseDirectory).length, 16);
      assert.equal(fs.readdirSync(path.join(journal, "record-signing-reservations")).length, 2);
      const rows = fs.readFileSync(path.join(journal, "record-judge-signing.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
      assert.equal(rows.length, 4); assert.equal(rows.filter(row => row.type === "SIGNING_REQUESTED").length, 2);
      assert.equal(rows.filter(row => row.type === "SIGNED").length, 2);
      assert.equal(outcome.signedFacts.length, 2);
      const nonces = new Set();
      for (const index of [0, 1]) {
        const file = path.join(c.root, "original-full-TEST-judge-ack-" + index + ".json"), bytes = fs.readFileSync(file), ack = JSON.parse(bytes);
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);
        assert.equal(ack.proofAttemptId, result.attemptId); nonces.add(ack.authenticatedApproverReceipt.nonce);
        assert.ok(outcome.signedFacts.some(fact => fact.recordId === ack.recordId && fact.sha256 === hash(bytes) && fact.evidencePersisted));
      }
      assert.equal(nonces.size, 2);
    }
    for (const flag of ["ownerContinuationAllowed", "executionAuthority", "captureAllowed", "counted"])
      assert.equal(assembly[flag], false);
    assert.equal(fs.existsSync(path.join(journal, "record-signing-reservations")), signingTest);
    assert.equal(fs.existsSync(path.join(journal, "record-judge-signing.jsonl")), signingTest);
    assert.equal(fs.existsSync(path.join(c.root, "original-full-TEST-unsigned-assembly.json")), false);
    assert.throws(() => environment.latestPublishedFullAttemptId(), /ORIGINAL_STARTUP_CONNECTION_HELD/);
    assert.throws(() => inspectPilotTestDayOwnership({ handle: dayOwnership, config, qualification: {}, route: "DAILY" }));
    await assert.rejects(() => environment.captureAttempt(dayOwnership));
    assert.throws(() => reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle }));
    assert.deepEqual(fs.readFileSync(config.ledgerPath).subarray(0, beforeLedger.length), beforeLedger);
    witnesses.forEach((file, index) => assert.deepEqual(fs.readFileSync(file), witnessBytes[index]));
    const normalDiagnosticFile = path.join(c.root, signingTest ? "original-full-TEST-signed-renewal.json" : "original-full-TEST-normal-renewal.json");
    const summary = { type: signingTest ? "ORIGINAL_FULL_NORMAL_RENEWAL_SIGNED_CONFIGURED_TEST_HELD" : "ORIGINAL_FULL_NORMAL_RENEWAL_CONFIGURED_TEST_HELD", stoppedAt: holdCode,
      attemptId: result.attemptId, comparison: result.comparison, appendedStarts: result.appendedStarts,
      sameAuthenticatedOwnerObserved: true, normalRenewalRouteConnected: true, ownerClosed: true,
      normalAssembly: assembly, repeatedOwnerRefused: true, repeatedCaptureRefused: true,
      durableIntentAndNonceRetained: presence.nonceConsumed === true && presence.dayConsumed === true,
      humanPresenceQualified: false, executionAuthority: false, captureAllowed: false, counted: false };
    fs.writeFileSync(normalDiagnosticFile, JSON.stringify(summary) + "\n", { flag: "wx", mode: 0o600 });
    return { normalDiagnosticFile, ...summary };
  }
  assert.equal(outcome.phase, "FULL_SPENT"); assert.equal(result.status, "DIAGNOSTIC_RETAINED_HELD");
  assert.throws(() => environment.latestPublishedFullAttemptId(), /ORIGINAL_STARTUP_CONNECTION_HELD/);
  assert.equal(result.sqlAndFilesExact, true); assert.equal(result.retentionObserved, true);
  assert.deepEqual(result.comparison, { comparedTables: 23, artifactCount: 8, zeroDeletionPredicted: true });
  assert.equal(result.ownerClosed, true); assert.ok(result.appendedStarts >= 2 && result.appendedStarts <= 4);
   const unsignedDiagnosticFile = path.join(c.root, "original-full-TEST-unsigned-assembly.json");
   const unsigned = JSON.parse(fs.readFileSync(unsignedDiagnosticFile));
   assert.equal(unsigned.type, "DIRECT_PRIVATE_FULL_UNSIGNED_ASSEMBLY_TEST_ONLY");
   assert.equal(unsigned.sameAuthenticatedOwnerObserved, true); assert.equal(unsigned.normalRenewalRouteConnected, false);
   assert.equal(unsigned.ownerContinuationAllowed, false); assert.equal(unsigned.attemptId, result.attemptId);
   assert.equal(unsigned.contextDigest, c.contextDigest); assert.equal(unsigned.component.unsignedBindings, 2);
   assert.equal(unsigned.component.atRestRuntimeRootHash, result.atRestRuntimeRootHash);
   for (const key of ["signingReservations", "signatures"]) assert.equal(unsigned.component[key], 0);
   for (const key of ["releaseWritten", "ownerContinuationAllowed", "executionAuthority", "captureAllowed", "counted"])
     assert.equal(unsigned.component[key], false);
  const begin = result.diagnostic.frame.trace.filter(row => row.method === "beginAttempt");
  assert.equal(begin.length, 1); assert.equal(begin[0].uuids.length, 1);
  assert.equal(result.attemptId, "full-" + begin[0].uuids[0]);
  assert.equal(result.diagnostic.frame.accounting.phase, "CLOSED");
  assert.equal(result.diagnostic.frame.accounting.fullAttemptId, result.attemptId);
  assert.throws(() => inspectPilotTestDayOwnership({ handle: dayOwnership, config, qualification: {}, route: "DAILY" }));
  await assert.rejects(() => environment.captureAttempt(dayOwnership));
  assert.throws(() => reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle }));
  assert.deepEqual(fs.readFileSync(config.ledgerPath).subarray(0, beforeLedger.length), beforeLedger);
  witnesses.forEach((file, index) => assert.deepEqual(fs.readFileSync(file), witnessBytes[index]));
  const diagnosticFile = path.join(c.root, "original-full-TEST-diagnostic.json");
  fs.writeFileSync(diagnosticFile, JSON.stringify(result) + "\n", { flag: "wx", mode: 0o600 });
  return { stoppedAt: receipt.stoppedAt, diagnosticFile, unsignedDiagnosticFile, attemptId: result.attemptId, runOverlay: result.runOverlay,
    sqlAndFilesExact: result.sqlAndFilesExact, retentionObserved: true, ownerClosed: true, appendedStarts: result.appendedStarts,
    durableIntentAndNonceRetained: presence.nonceConsumed === true && presence.dayConsumed === true,
    repeatedOwnerRefused: true, repeatedCaptureRefused: true,
    nativeApprovalInvoked: false, humanPresenceQualified: false, executionAuthority: false, captureAllowed: false,
    counted: false, operationalAuthorization: false };
}
