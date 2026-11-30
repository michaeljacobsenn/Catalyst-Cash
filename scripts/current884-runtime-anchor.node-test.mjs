// Fixed original capture/native/SCOPED TEST chain; no G3 or live execution.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { productionCaptureAttempt, productionCaptureCommand, bindAnchorRenewalEnvironment, bindDailyCycleEnvironment, trustPolicies } from "./freshness-pilot-environment.mjs";
import { assertAnchorCaptureMetered } from "./freshness-pilot-anchor-build.mjs";
import { verifyCurrent884TestLedgerContinuity,verifyCurrent884OriginalFullScopedRuntimeContinuity,readCurrent884OriginalFullScopedBoundary } from "./test-helpers/current884-test-ledger-continuity.mjs";
import { verifyCurrent884AnchorArtifacts } from "./test-helpers/current884-anchor-fixture.mjs";
import crypto, { createHash } from "node:crypto";

const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
if (!c || !["registration-driver", "anchor-driver", "native-driver", "scoped-driver", "scoped-status"].includes(c.role) || c.operationalAuthorization !== false || c.counted !== false) throw new Error("FIXED_ANCHOR_DRIVER_REQUIRED");
const a = c.anchor, { descriptor, config } = verifyCurrent884AnchorArtifacts(c);
const currentContinuity=()=>a.originalFullRegistrationTest===true&&fs.existsSync(path.join(c.root,"original-full-TEST-completion-prefix.json"))
  ?verifyCurrent884OriginalFullScopedRuntimeContinuity(c):verifyCurrent884TestLedgerContinuity({root:c.root,fixtureAt:c.data.descriptor.fixtureAt});
if (c.role === "scoped-status") {
  const { reconcileC339ScopedTestStatus } = await import("./test-helpers/c339-k2-scoped-test-profile.mjs");
  const result = await reconcileC339ScopedTestStatus(c);
  console.log("C339_K2_SCOPED_RECONCILIATION " + JSON.stringify(result));
} else if (c.role === "scoped-driver") {
  const before = currentContinuity();
  const { produceCurrent884ScopedRuntimePair } = await import("./test-helpers/current884-anchor-fixture.mjs");
  const { issueCurrent341ScopedReportAssociation, resolveCurrent341ScopedReportAssociation, current341ScopedTestExecutionHash, issueCurrent341ScopedExecution } = await import("./test-helpers/scoped-qualification-bootstrap.mjs");
  const { runPairedScopedMaintenanceHarness } = await import("./test-helpers/scoped-maintenance-harness.mjs");
  const { createScopedWorkerPipeline } = await import("./test-helpers/scoped-worker-pipeline.mjs");
  let ledger, worker, phase = "ISSUE_ORIGINAL_PAIR";
  const mark = next => { phase = next; console.log("CURRENT884_SCOPED_RUNTIME_PROGRESS " + JSON.stringify({ phase })); };
  try {
    const baselineStarts=a.originalFullRegistrationTest===true?readCurrent884OriginalFullScopedBoundary(c).fullClosingStarts:890;
    assert.equal(before.starts, baselineStarts); assert.equal(before.phaseStarts.scoped, 0);
    const proof = await produceCurrent884ScopedRuntimePair();
    mark("ISSUE_OPAQUE_CAPABILITY");
    const capability = await issueCurrent341ScopedExecution(proof.qualification);
    mark("ISSUE_REPORT_ASSOCIATION");
    const reportAssociation = await issueCurrent341ScopedReportAssociation(capability);
    mark("RESOLVE_REPORT_ASSOCIATION");
    const inventoryBinding = await resolveCurrent341ScopedReportAssociation(reportAssociation);
    mark("REPORT_ASSOCIATION_REFUSALS");
    for (const fake of [undefined, {}, JSON.parse(JSON.stringify(reportAssociation))])
      await assert.rejects(resolveCurrent341ScopedReportAssociation(fake), /SCOPED_TEST_REPORT_CAPABILITY_REQUIRED/);
    assert.throws(() => current341ScopedTestExecutionHash({ ...inventoryBinding, manifestDigest: "a".repeat(64) }), /SCOPED_TEST_REPORT_ASSOCIATION_REQUIRED/);
    const protectedRoot = path.join(c.root, "protected-selector"), maintenanceRoot = path.join(c.root, "maintenance");
    const rawSelector = await import(pathToFileURL(path.join(c.implementationRoot, "scripts/disposable-option-b-protected-selection.mjs")).href);
    const refusal = expected => error => String(error?.message || "").includes(expected);
    const { a6UnsignedAuthorityHash } = await import("../shared/a6AuthorityRevocation.js");
    const executionHash = await a6UnsignedAuthorityHash(proof.execution);
    const unclaimed = { claim: null, authorityHash: executionHash };
    for (const fake of [undefined, {}, JSON.parse(JSON.stringify(capability))])
      await assert.rejects(rawSelector.supervisedExecutableSelection(protectedRoot, unclaimed, fake),
        refusal("SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED"));
    mark("FOREIGN_HELPER_IMPORT");
    const foreignHelper = await import("./test-helpers/scoped-qualification-bootstrap.mjs?foreign-runtime-capability");
    mark("EXISTING_CAPABILITY_REFUSALS");
    await assert.rejects(foreignHelper.resolveCurrent341ScopedExecution(capability, "supervised", [protectedRoot, unclaimed]),
      refusal("SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED"));
    await assert.rejects(rawSelector.supervisedExecutableSelection(path.join(c.root, "foreign-selector"), unclaimed, capability),
      refusal("SCOPED_TEST_OPERATION_REFUSED"));
    await assert.rejects(rawSelector.supervisedExecutableSelection(protectedRoot, unclaimed, capability),
      refusal("SCOPED_TEST_DURABLE_CLAIM_REQUIRED"));
    assert.deepEqual(fs.readFileSync(a.ledgerPath), proof.prefix);
    mark("ORIGINAL_CUTOVER");
    await proof.selector.cutoverExecutableSelection({ root: protectedRoot, stageDirectory: a.stageDirectory,
      authorityFile: path.join(c.root, "scoped-execution.json"), expectedCurrentHash: null }, capability);
    const requestFile = path.join(c.root, "scoped-request.json");
    fs.writeFileSync(requestFile, JSON.stringify({ owner: proof.owner.owner, epoch: proof.owner.ownerEpoch,
      assignment: { selectionHash: a.selectionHash, cohort: proof.owner.cohort } }), { flag: "wx", mode: 0o600 });
    const native = name => import(pathToFileURL(path.join(a.nativeTestVerifier.root, name)).href);
    const { CatalogLedger } = await native("lib/control-plane.mjs");
    const { verifiedRuntimeLedgerOptions } = await import(pathToFileURL(path.join(a.runtimeRoot, "lib/runtime-ledger.mjs")).href);
    const options = verifiedRuntimeLedgerOptions({ runtimePackageRoot: a.runtimeRoot, ledgerOptions: trustPolicies(a.watcherEnvironment) });
    ledger = new CatalogLedger(path.join(a.stateRoot, "catalog-control.sqlite"), options.ledgerOptions);
    const reports = [];
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(proof.now));
    mark("CREATE_WORKER_PIPELINE");
    worker = createScopedWorkerPipeline({ context: { occurrence: "daily:" + date, owner: proof.owner.owner,
      selectionHash: inventoryBinding.selectionHash, cohortHash: inventoryBinding.cohortHash },
      authority: proof.admission, pilot: JSON.parse(fs.readFileSync(a.manifestFile)), inventoryBinding, databaseRoot: c.root });
    mark("WORKER_MONITOR");
    await worker.monitor();
    mark("ORIGINAL_PAIRED_HARNESS");
    const result = await runPairedScopedMaintenanceHarness({ qualification: proof.qualification,
      pair: { admission: proof.admission, execution: proof.execution, policy: proof.policy,
        ...proof.owner, harnessRoot: c.root, now: proof.now },
      requestFile, authorityFile: path.join(c.root, "scoped-execution.json"), maintenanceRoot, protectedRoot,
      stageDirectory: a.stageDirectory, reportAssociation,
      compiler: { catalogLedger: ledger, nativeRuntimeRoot: a.nativeTestVerifier.root,
        releaseDirectory: descriptor.anchors.currentDirectory },
      reportScoped: async report => { await worker.reportScoped(report); reports.push(structuredClone(report)); return { ok: true }; } });
    mark("HARNESS_RETURNED");
    assert.equal(result.outcome.result.code, 0);
    assert.equal(result.outcome.status, "COMPLETED");
    assert.equal(reports.length, 1); assert.equal(reports[0].denominator, 341);
    await worker.verify({ compiled: result.compiled, claim: result.claim });
    const stored = await worker.status();
    assert.equal(stored.report.status, "COMPLETED");
    assert.equal((await worker.dispatch(reports[0])).status, 201);
    assert.equal((await worker.dispatch({ ...reports[0], inventoryBinding: { ...inventoryBinding, manifestDigest: "a".repeat(64) } })).status, 400);
    const conflict = structuredClone(reports[0]); conflict.delivery.status = "failed";
    assert.equal((await worker.dispatch(conflict)).status, 409);
    assert.equal(worker.snapshot().reports.length, 1);
    const durableWorker = worker.durableReopen();
    const completedBytes = fs.readFileSync(a.ledgerPath);
    await assert.rejects(rawSelector.supervisedExecutableSelection(protectedRoot,
      { claim: result.claim, authorityHash: executionHash }, capability),
      refusal("SCOPED_TEST_DURABLE_CLAIM_REQUIRED"));
    assert.deepEqual(fs.readFileSync(a.ledgerPath), completedBytes);
    const after = currentContinuity();
    const processFile = path.join(c.root, "scoped-processes.jsonl");
    const children = fs.existsSync(processFile) ? fs.readFileSync(processFile, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
    assert.deepEqual(children.map(row => row.role), ["scoped-wrapper", "scoped-run"]);
    assert.equal(after.starts, before.starts+2); assert.deepEqual(after.groupStarts, [1, 1]);
    assert.deepEqual(fs.readFileSync(a.ledgerPath).subarray(0, proof.prefix.length), proof.prefix);
    let canonicalLineage=null;
    if(a.originalFullRegistrationTest===true){
      const handoffBytes=fs.readFileSync(path.join(c.root,"original-full-TEST-scoped-handoff.json"));
      const handoff=JSON.parse(handoffBytes),digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
      const lineage={type:"ORIGINAL_CANONICAL_TO_SCOPED_WORKER_LINEAGE_TEST_ONLY",handoffSha256:createHash("sha256").update(handoffBytes).digest("hex"),
        canonicalClaimSha256:handoff.canonicalClaimSha256,contextDigest:c.contextDigest,scopedOwnerSha256:handoff.scopedOwnerSha256,
        scopedClaimSha256:digest(result.claim),scopedExecutionHash:executionHash,attemptId:result.execution.attemptId,
        reportSha256:digest(reports[0]),workerStatusSha256:digest(stored),occurrenceStatus:result.outcome.status,
        beforeStarts:before.starts,afterStarts:after.starts,reportDenominator:reports[0].denominator,durableWorker,
        canonicalOwnerClosed:true,executionAuthority:false,counted:false};
      const file=path.join(c.root,"original-full-TEST-scoped-worker-lineage.json"),bytes=Buffer.from(JSON.stringify(lineage)+"\n");
      fs.writeFileSync(file,bytes,{flag:"wx",mode:0o600});canonicalLineage={file,sha256:createHash("sha256").update(bytes).digest("hex"),handoffSha256:lineage.handoffSha256};
    }
    console.log("CURRENT884_ORIGINAL_SCOPED_RUNTIME " + JSON.stringify({ canonicalLineage,contextDigest: c.contextDigest,
      implementationCommit: c.tuple.implementation.commit, applicationCommit: c.tuple.application.commit,
      selectionHash: a.selectionHash, stagedProductionRuntimeRootHash: a.runtimeRootHash,
      executingTestDataOverlay: c.runtimeOverlay, scopedReportPredicateOverlay: c.scopedReportPredicateOverlay, beforeStarts: before.starts, afterStarts: after.starts,
      phaseStarts: after.phaseStarts, groupStarts: after.groupStarts, children, code: result.outcome.result.code,
      occurrenceStatus: result.outcome.status, attemptId: result.execution.attemptId,
      authorityEvidence: result.execution.authorityEvidence,
      reportDenominator: reports[0].denominator, capabilityRefusals: { beforeClaim: 6, afterCompletion: 1 }, compiled: result.compiled ? { accounting: result.compiled.accounting,
        nativeOutcomes: result.compiled.nativeOutcomes, inventory: result.compiled.recordInventory } : null,
      reported: reports.length, actualNetworkCalls: 0, operationalAuthorization: false, authorizedStarts: 0,
      counted: false, Q1Qualified: false, G2SourceCLIQualified: false, G3Qualified: false,
      reportAssociationRefusals: 4, durableWorker,
      durable341WorkerAssociation: "LOCAL_TEST_PAIRED_ASSOCIATION_REAL_ROUTE_SQL_REOPEN",
      production341PredicateQualified: false }));
  } catch (error) {
    const after = currentContinuity();
    const codes = [...new Set(String(error?.message || "").match(/\b[A-Z][A-Z0-9_]{3,100}\b/g) || [])];
    const message = String(error?.message || "");
    // Plain short original refusal text only: never keys, arbitrary paths or large embedded data.
    const reason = message.length <= 240 && /^[A-Za-z0-9_ :;.,'()-]+$/.test(message)
      && !/[A-Za-z0-9_+-]{45,}/.test(message) ? message : "DETAIL_WITHHELD";
    const locations = [...new Set(String(error?.stack || "").match(/[A-Za-z0-9_.-]+\.mjs:[0-9]+:[0-9]+/g) || [])].slice(0, 6);
    console.log("CURRENT884_SCOPED_RUNTIME_REFUSED " + JSON.stringify({ codes, phase,
      issuancePhase: error?.scopedIssuancePhase || null, reason, locations, beforeStarts: before.starts,
      afterStarts: after.starts, phaseStarts: after.phaseStarts, actualNetworkCalls: 0,
      authorizedStarts: 0, counted: false, operationalAuthorization: false }));
    process.exitCode = 78;
  } finally { ledger?.close(); worker?.close(); }
} else if (c.role === "registration-driver") {
  const metadata = JSON.parse(fs.readFileSync(a.registrationMetadata));
  if (metadata.nativeRoot !== a.nativeTestVerifier.root || fs.realpathSync(metadata.nativeRoot) !== metadata.nativeRoot) throw new Error("REGISTRATION_NATIVE_ROOT_REFUSED");
  const native = name => import(pathToFileURL(path.join(a.nativeTestVerifier.root, name)).href);
  const tooling = await native("lib/authenticated-role-tooling.mjs");
  const provision = tooling.loadExternalTrustProvisionReceipt(a.trustDirectory);
  if (provision.provisioningReceiptCanonicalHash !== metadata.trust.provisioned.provisioningReceiptCanonicalHash) throw new Error("TEST_PROVISION_RECEIPT_REFUSED");
  const control = await native("lib/control-plane.mjs"), captures = await native("lib/capture-integrity.mjs");
  const { trustPolicies } = await import("./freshness-pilot-environment.mjs");
  const ledger = new control.CatalogLedger(path.join(a.stateRoot, "catalog-control.sqlite"), {
    clock: () => new Date(), ...trustPolicies(a.watcherEnvironment) });
  const governance = await import(pathToFileURL(path.join(a.runtimeRoot, "lib/governed-release.mjs")).href);
  const governedReleaseId = ledger.getMeta("governed_release_id");
  assert.equal(typeof governedReleaseId, "string");
  const privateKey = (file, publicPin) => {
    const value = JSON.parse(fs.readFileSync(file));
    const key = crypto.createPrivateKey({ key: Buffer.from(value.privateKeyPkcs8Base64, "base64"), type: "pkcs8", format: "der" });
    const publicBytes = crypto.createPublicKey(key).export({ type: "spki", format: "der" });
    if (createHash("sha256").update(publicBytes).digest("hex") !== publicPin) throw new Error("TEST_ROLE_KEY_REFUSED");
    return key;
  };
  const trust = { ...metadata.trust, reviewerPrivateKey: privateKey(metadata.trust.provisioned.reviewerSigningCredentialPath, provision.reviewerPublicKeySpkiSha256),
    judgePrivateKey: privateKey(metadata.trust.provisioned.judgeSigningCredentialPath, provision.judgePublicKeySpkiSha256) };
  const table = JSON.parse(fs.readFileSync(a.registrationPageTable));
  const recordsBySource = new Map(metadata.recordsBySource);
  const registrationPages = Object.fromEntries(metadata.sources.map(source => [recordsBySource.get(source.sourceId)[0].recordId,
    fs.readFileSync(table[source.urls[0].url].file)]));
  const fixture = { ...metadata, stateRoot: a.stateRoot, native, control, captures, ledger, trust,
    recordsBySource, rawById: new Map(metadata.rawById), registrationPages,
    hostHelper: await native("test/helpers/official-host-auth.mjs"), host: await native("lib/host-attestation.mjs"),
    approvals: await native("lib/official-host-approval-set.mjs") };
  const { prepareDisposableNativeRegistry } = await import("./test-helpers/disposable-native-rewards.mjs");
  const { captureReviewedRegistration } = await import("./freshness-pilot-registration-capture.mjs");
  const ingress = await native("lib/candidate-capture.mjs");
  try {
    await prepareDisposableNativeRegistry(fixture, new Date().toISOString(), {
      mutateRegistrationPacket(packet) {
        console.log("CURRENT884_REGISTRATION_CONTRACT_DIAGNOSTIC " + JSON.stringify({
          evidenceTypes: packet.contractEvidenceHashes.map(value => ({ type: typeof value, validHash: /^[a-f0-9]{64}$/.test(value || "") })),
          surfaces: packet.mutation.source.facts.map(fact => ({ id: fact.surfaceId,
            policyPresent: ledger.surfaceReviewPolicy(fact.surfaceId) !== null })),
        }));
      }, registrationIngress: async ({ source, sourceUrl, registrationPolicyHash }) => {
      const before = fs.readFileSync(a.ledgerPath);
      const release = governance.readGovernedReleaseBundle({ bundleRoot: descriptor.governedRelease.bundle,
        bindingReceiptPath: descriptor.governedRelease.binding, expectedAppCommit: a.applicationCommit,
        maxBundleAgeMs: 600000, trustedNow: new Date() });
      assert.equal(release.releaseId, governedReleaseId);
      governance.registerGovernedRelease(ledger, release);
      for (const fact of source.facts) assert.equal(ledger.surfaceReviewPolicy(fact.surfaceId)?.releaseId, governedReleaseId);
      assert.deepEqual(fs.readFileSync(a.ledgerPath), before);
      // Separate source grants open separate schedulers; the shared policy still requires 500 ms between starts.
      await wait(600);
      const captured = await captureReviewedRegistration({ ingress, runtimeLedger: ledger, source, url: sourceUrl.url, registrationPolicyHash,
        acquisitionLedgerPath: a.ledgerPath, journalDirectory: path.join(c.root, "registration-journal"),
        authorizations: [{ approvalReference: "TEST-fixed-current884-anchor-registration", sourceUrl: sourceUrl.url,
          registrationPolicyHash, maximumStarts: 6, expiresAt: c.data.descriptor.fixtureExpiresAt }] });
      if (captured.error || !captured.citation) throw new Error("REGISTRATION_CAPTURE_REFUSED:" + captured.error);
      return captured.citation;
    } });
    console.log("CURRENT884_ANCHOR_REGISTRATION " + JSON.stringify({ contextDigest: c.contextDigest,
      sourceCount: fixture.sources.length, domain: "PRODUCTION_NATIVE_INGRESS_WITH_TEST_TRUST_OFFLINE_PAGES",
      starts: currentContinuity().starts,
      authorizedStarts: 0, counted: false, Q1CLIQualified: false }));
  } finally { ledger.close(); }
} else if (c.role === "native-driver" && a.k2ObservedFullRegistration !== undefined) {
  if (a.k2ObservedFullRegistration !== true || config.signingPath !== "K2_DELEGATED" || config.activation !== "INACTIVE")
    throw new Error("C339_K2_NATIVE_DRIVER_PROFILE_REFUSED");
  const { runC339K2NativeDriver } = await import("./test-helpers/c339-k2-full-test-fixture.mjs");
  const result = await runC339K2NativeDriver(c);
  console.log("C339_K2_NATIVE_REGISTRATION " + JSON.stringify(result));
} else if (c.role === "native-driver") {
  const { readAnchorRenewalConfiguration, renewConfiguredPilotAnchor } = await import("./freshness-pilot-anchor-renewal.mjs");
  const root = path.dirname(a.configFile), config = readAnchorRenewalConfiguration(root);
  const before = currentContinuity();
  let environment;
  try {
    assert.equal(a.nativeAssembly?.type, "current884-original-native-assembly-test");
    assert.equal(c.nativeGuardLedgerIdentity?.domain, "ORIGINAL_CANONICAL_IDENTITY_ONLY_NO_GRANT_OR_LEDGER_READ");
    const { APPROVED_ACQUISITION_LEDGER } = await import("./acquisition-approved-extension.mjs");
    const refusalRoot = path.join(c.root, "native-actual-ledger-refusal");
    fs.mkdirSync(refusalRoot, { mode: 0o700 });
    const refusalConfig = { ...JSON.parse(fs.readFileSync(a.configFile)), ledgerPath: APPROVED_ACQUISITION_LEDGER };
    fs.writeFileSync(path.join(refusalRoot, path.basename(a.configFile)), JSON.stringify(refusalConfig) + "\n", { flag: "wx", mode: 0o600 });
    const originals = {}, intercepted = [];
    for (const method of ["realpathSync", "readFileSync", "openSync", "statSync", "lstatSync", "accessSync"]) {
      originals[method] = fs[method];
      fs[method] = function protectedLedgerRefusal(target, ...args) {
        if (target === APPROVED_ACQUISITION_LEDGER) {
          intercepted.push(method); throw Object.assign(new Error("TEST_ACTUAL_LEDGER_IO_DENIED"), { code: "EPERM" });
        }
        return originals[method].call(fs, target, ...args);
      };
    }
    let refused;
    try { refused = await renewConfiguredPilotAnchor({ root: refusalRoot, environment: {}, qualification: {},
      supervisor: a.nativeAssembly.supervisor }); }
    finally { for (const [method, original] of Object.entries(originals)) fs[method] = original; }
    assert.equal(refused.stoppedAt, "QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT");
    assert.deepEqual(intercepted, []);
    assert.equal(currentContinuity().starts, before.starts);
    console.log("CURRENT884_NATIVE_ORIGINAL_ACTUAL_LEDGER_REFUSED " + JSON.stringify({ stoppedAt: refused.stoppedAt,
      interceptedMetadataOperations: intercepted, actualLedgerIO: 0, appendedStarts: 0, operationalAuthorization: false }));
    environment = await bindAnchorRenewalEnvironment({ config, root, qualification: { captureLaunch: { preloadByArgument: true } } });
    if (a.originalStartupTest === true) {
      const { runCurrent884OriginalStartupTest } = await import("./test-helpers/current884-connected-day.mjs");
      const result = await runCurrent884OriginalStartupTest({ context: c, config, environment, root, allocation: descriptor.acceptance });
      console.log("CURRENT884_ORIGINAL_STARTUP_TEST " + JSON.stringify(result));
    } else if (a.originalFullTest === true && a.originalFullRegistrationTest!==true) {
      const { runCurrent884OriginalFullTest } = await import("./test-helpers/current884-connected-day.mjs");
      const result = await runCurrent884OriginalFullTest({ context: c, config, environment, root, allocation: descriptor.acceptance });
      console.log("CURRENT884_ORIGINAL_FULL_TEST " + JSON.stringify(result));
    } else {
    let renewal;
    const renew = async (dayOwnership = null) => {
      renewal = await renewConfiguredPilotAnchor({ root, environment, supervisor: a.nativeAssembly.supervisor,
        qualification: {}, expectedConfigSha256: config.configSha256, dayOwnership });
      if (renewal.code !== 0) throw new Error(renewal.stoppedAt || "ORIGINAL_NATIVE_RENEWAL_REFUSED");
      return renewal.renewal;
    };
    const register = async ({ anchor,dayOwnership=null }) => {
      const after = currentContinuity();
      assert.equal(anchor.receipt.readerAccepted, true); assert.equal(anchor.receipt.bindingCount, 2);
      assert.equal(anchor.receipt.acquisition.appendedStarts, after.starts - before.starts);
      assert.ok(after.starts >= before.starts + 2 && after.starts <= before.starts + 4);
      fs.writeFileSync(path.join(c.root, "native-release-ticket.json"), JSON.stringify({ type: "fixed-current884-native-release",
        contextDigest: c.contextDigest, directory: anchor.directory, releaseId: anchor.receipt.releaseId }) + "\n", { flag: "wx", mode: 0o600 });
      const promotionBefore = fs.readFileSync(a.ledgerPath);
      const daily = bindDailyCycleEnvironment({ config, root,dayOwnership });
      const promoted = await daily.registerAnchor({ anchor });
      if (promoted.status !== 0) {
        const readerSource = [a.nativeTestVerifier.root, a.runtimeRoot]
          .flatMap(root => ["lib/record-control.mjs", "lib/record-release-proof-auth.mjs"]
            .map(name => fs.readFileSync(path.join(root, name), "utf8"))).join("\n");
        const publicReasons = [...new Set([...readerSource.matchAll(/"([^"\n]{12,220})"/g)].map(match => match[1])
          .filter(text => /^[A-Za-z][A-Za-z0-9 ,':;./()-]+$/.test(text) && /record|release|receipt|capture|bridge|artifact|source|watcher|proof/.test(text)
            && String(promoted.stderr || "").includes(text)))].slice(0, 12);
        console.log("CURRENT884_NATIVE_REGISTRATION_REFUSED " + JSON.stringify({ status: promoted.status,
          phase: String(promoted.stderr || "").includes("CURRENT884_NATIVE_PREREGISTRATION_READER_REFUSED") ? "AUTHENTICATED_D8_READER" : "ORIGINAL_STAGED_SYNC_TOOL",
          publicReasons,
          codes: [...new Set(String(promoted.stderr || "").match(/\b(?:RUNTIME_TEST|NATIVE|RECORD|CATALOG|SOURCE|ERR|SCHEMA|TRUST|HOST)_[A-Z0-9_]{2,100}\b/g) || [])].slice(0, 32),
          ledgerStarts: after.starts, readerAccepted: true, bindingCount: 2, promoted: false }));
        throw new Error("ORIGINAL_NATIVE_REGISTRATION_REFUSED");
      }
      assert.deepEqual(fs.readFileSync(a.ledgerPath), promotionBefore);
      assert.equal(promoted.promotedTo, descriptor.anchors.currentDirectory);
      // The joined profile performs intake in SCOPED; this extra ledger open changes its retained directory metadata.
      if(a.originalFullRegistrationTest===true)return promoted;
      const native = name => import(pathToFileURL(path.join(a.nativeTestVerifier.root, name)).href);
      const { CatalogLedger } = await native("lib/control-plane.mjs");
      const { verifiedRuntimeLedgerOptions } = await import(pathToFileURL(path.join(a.runtimeRoot, "lib/runtime-ledger.mjs")).href);
      const verifiedOptions = verifiedRuntimeLedgerOptions({ runtimePackageRoot: a.runtimeRoot, ledgerOptions: trustPolicies(a.watcherEnvironment) });
      assert.equal(verifiedOptions.runtimePackageIntegrity.rootHash, a.runtimeRootHash);
      const ledger = new CatalogLedger(path.join(a.stateRoot, "catalog-control.sqlite"), verifiedOptions.ledgerOptions);
      try {
        const { intakeAuthenticatedNativeRewardsRelease, compileAuthenticatedNativeRewardsConsumerReceipt } =
          await import("./rewards-native-record-consumer-compiler.mjs");
        const asOf = new Date().toISOString();
        const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: a.nativeTestVerifier.root,
          releaseDirectory: descriptor.anchors.currentDirectory, ledger, appSnapshotCommit: c.tuple.application.commit, asOf });
        const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf });
        assert.equal(compiled.accounting.recordDenominator, 341);
        assert.equal(compiled.accounting.eligibleRecordCount, 2);
        assert.equal(compiled.accounting.unavailableRecordCount, 339);
        const { inspectPilotReadonlySelectedContext } = await import("./freshness-pilot-readonly-selected-context.mjs");
        // Keep the real inspector's disposable SQLite copy inside this TEST role's existing write boundary.
        const previousTemporary = process.env.TMPDIR;
        let observed;
        try {
          process.env.TMPDIR = c.root;
          observed = await inspectPilotReadonlySelectedContext({ stateRoot: a.stateRoot,
            nativeRuntimeRoot: a.nativeTestVerifier.root, watcherRuntimePackageRootHash: a.runtimeRootHash,
            ...trustPolicies(a.watcherEnvironment) });
        } finally {
          if (previousTemporary === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTemporary;
        }
        assert.equal(observed.registration.recordDenominator, 341);
        assert.deepEqual(observed.selected.map(row => row.recordId).sort(), [...descriptor.cohort.recordIds].sort());
        assert.equal(observed.selected.length, 2); assert.equal(Object.isFrozen(observed), true);
        assert.equal(observed.executionAuthority, false); assert.equal(observed.claimAllowed, false);
        assert.equal(observed.authenticatedProductionProvider, false); assert.equal(observed.liveCurrentnessQualified, false);
        const readonlySelected = { recordDenominator: observed.registration.recordDenominator,
          recordIds: observed.selected.map(row => row.recordId), observationCanonicalHash: observed.observationCanonicalHash,
          nativeRuntimeManifestSha256: observed.nativeRuntimeManifestSha256, databaseSnapshot: observed.databaseSnapshot,
          executionAuthority: observed.executionAuthority, claimAllowed: observed.claimAllowed,
          authenticatedProductionProvider: observed.authenticatedProductionProvider,
          liveCurrentnessQualified: observed.liveCurrentnessQualified };

        assert.deepEqual(fs.readFileSync(a.ledgerPath), promotionBefore);
        console.log("CURRENT884_ORIGINAL_NATIVE_ASSEMBLY " + JSON.stringify({ implementationCommit: c.tuple.implementation.commit,
          applicationCommit: c.tuple.application.commit, manifestDigest: a.manifestDigest,
          stagedProductionRuntimeRootHash: a.runtimeRootHash, nativeRuntimeRootHash: "d8bde86b9f27dbfdbb15ebb1f057852f9225aeaf5be8ed1257bfad11fb30cf13",
          executingTestDataOverlay: c.runtimeOverlay, nativeGuardLedgerIdentity: c.nativeGuardLedgerIdentity,
          beforeStarts: before.starts, afterStarts: after.starts,
          meteredAttemptId: a.originalFullRegistrationTest===true?readCurrent884OriginalFullScopedBoundary(c).captureAttemptId:renewal.meteredAttemptId, releaseId: anchor.receipt.releaseId,
          bindingCount: 2, readerAccepted: true, promotionStatus: promoted.status, nativeAccounting: compiled.accounting, readonlySelected,
          sourceMachineCurrentness: "UNQUALIFIED_STRUCTURAL_BASELINE_STATUS_PROBATION_POLICY_LIFECYCLE_DEBT",
          actualNetworkCalls: 0, operationalAuthorization: false, authorizedStarts: 0, counted: false,
          Q1Qualified: false, G2SourceCLIQualified: false, scopedQualified: false, G3Qualified: false }));
      } finally { ledger.close(); }
      return promoted;
    };
    if (a.connectedDay === true) {
      const { runCurrent884ConnectedTestDay,runCurrent884OriginalFullTest } = await import("./test-helpers/current884-connected-day.mjs");
      const { launchCurrent884ScopedRuntime, current884ScopedNodeArgs, current884ScopedEnvironment,
        current884ScopedSandboxProfile } = await import("./test-helpers/current884-runtime-context.mjs");
      const runNativeScoped=async()=>{
          const args = ["-p", current884ScopedSandboxProfile(c, "scoped-driver"), process.execPath,
            ...current884ScopedNodeArgs(c, "scoped-driver")];
          const options = { cwd: c.implementationRoot, env: current884ScopedEnvironment(c, "scoped-driver"),
            encoding: "utf8", timeout: 240000, maxBuffer: 4 * 1024 * 1024 };
          const before = fs.readFileSync(a.ledgerPath);
          let hooks = 0, refusals = 0;
          const callerHook = () => { hooks++; throw new Error("CALLER_HOOK_MUST_NOT_RUN"); };
          const cases = [
            () => { const value = [...args]; value[0] = "FOREIGN"; value.map = () => args; return [value, options]; },
            () => { const value = [...args]; Object.defineProperty(value, "0", { get: callerHook }); return [value, options]; },
            () => [new Proxy(args, { get: callerHook, ownKeys: callerHook, getPrototypeOf: callerHook }), options],
            () => { const value = { ...options }; Object.defineProperty(value, "env", { get: callerHook }); return [args, value]; },
            () => [args, new Proxy(options, { get: callerHook, ownKeys: callerHook, getPrototypeOf: callerHook })],
            () => { const env = { ...options.env }; Object.defineProperty(env, "PATH", { get: callerHook }); return [args, { ...options, env }]; },
            () => [args, { ...options, env: new Proxy(options.env, { get: callerHook, ownKeys: callerHook, getPrototypeOf: callerHook }) }],
            () => [args, { ...options, env: { ...options.env, PATH: { toString: callerHook } } }],
            () => [args, { ...options, toJSON: callerHook }],
            () => { const value = [...args]; delete value[0]; return [value, options]; },
            () => [args, { ...options, timeout: { valueOf: callerHook } }],
            () => [args, { ...options, [Symbol("extra")]: true }],
          ];
          for (const build of cases) {
            const [suppliedArgs, suppliedOptions] = build();
            assert.throws(() => spawnSync("/usr/bin/sandbox-exec", suppliedArgs, suppliedOptions),
              /CONNECTED_SCOPED_CHILD_REFUSED|RUNTIME_TEST_GENERAL_OPTIONS_REFUSED/);
            refusals++;
          }
          assert.equal(hooks, 0); assert.equal(refusals, 12);
          assert.deepEqual(fs.readFileSync(a.ledgerPath), before);
          const child = launchCurrent884ScopedRuntime({ context: c });
          const after = fs.readFileSync(a.ledgerPath);
          assert.throws(() => launchCurrent884ScopedRuntime({ context: c }), /CONNECTED_SCOPED_CHILD_REFUSED/);
          assert.deepEqual(fs.readFileSync(a.ledgerPath), after);
          console.log("CURRENT884_CONNECTED_CHILD_BOUNDARY " + JSON.stringify({
            refusals, hooks, repeatedDispatchRefused: true, actualNetworkCalls: 0, counted: false }));
          const lines = child.stdout.split("\n").filter(line => /^CURRENT884_(?:ORIGINAL_SCOPED_RUNTIME|SCOPED_RUNTIME_REFUSED|SCOPED_RUNTIME_PROGRESS) /.test(line));
          console.log(lines.join("\n"));
          assert.equal(child.status, 0, lines.join("\n") || child.stderr);
          const line = lines.find(row => row.startsWith("CURRENT884_ORIGINAL_SCOPED_RUNTIME "));
          assert.ok(line);
          return { mode: "TEST_RETAINED_CURRENT341_SCOPED_RUN", ...JSON.parse(line.slice("CURRENT884_ORIGINAL_SCOPED_RUNTIME ".length)) };
        };
      const result=a.originalFullRegistrationTest===true
        ?await runCurrent884OriginalFullTest({context:c,config,environment,root,allocation:descriptor.acceptance,registerAnchor:register,runScoped:runNativeScoped})
        :await runCurrent884ConnectedTestDay({context:c,config,renewAnchor:renew,registerAnchor:register,allocation:descriptor.acceptance,runScoped:runNativeScoped});
      console.log((a.originalFullRegistrationTest===true?"CURRENT884_ORIGINAL_FULL_TEST ":"CURRENT884_CONNECTED_TEST_DAY ")+JSON.stringify(result));
    } else {
      const anchor = await renew();
      await register({ anchor });
    }
    }
  } catch (error) {
    const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{1,100}$/.test(error.code) ? error.code : "ORIGINAL_NATIVE_ASSEMBLY_REFUSED";
    const messages = String(error?.message || "").match(/\b[A-Z][A-Z0-9_]{3,100}\b/g) || [];
    let afterStarts = null;
    try {
      if(a.originalFullRegistrationTest===true)afterStarts=currentContinuity().starts;
      else if (a.originalFullTest === true && fs.existsSync(path.join(c.root, "native-anchor-child-ticket.json"))) {
        const { verifyCurrent884OriginalFullTestLedgerContinuity } = await import("./test-helpers/current884-test-ledger-continuity.mjs");
        const ticket = JSON.parse(fs.readFileSync(path.join(c.root, "native-anchor-child-ticket.json")));
        afterStarts = verifyCurrent884OriginalFullTestLedgerContinuity({ root: c.root, fixtureAt: c.data.descriptor.fixtureAt,
          openingStarts: JSON.parse(ticket.fullRequest).openingStarts }).starts;
      } else afterStarts = currentContinuity().starts;
    } catch { messages.push("TEST_CONTINUITY_UNAVAILABLE"); }
    console.log("CURRENT884_NATIVE_ASSEMBLY_REFUSED " + JSON.stringify({ stoppedAt: code, codes: [...new Set(messages)],
      beforeStarts: before.starts, afterStarts, authorizedStarts: 0, counted: false, G3Qualified: false }));
    process.exitCode = 78;
  } finally { environment?.close(); }
} else {
const native = name => import(pathToFileURL(path.join(a.runtimeRoot, name)).href);
const { openVerifiedRuntimeLedger } = await native("lib/runtime-ledger.mjs");
const { trustPolicies } = await import("./freshness-pilot-environment.mjs");
const { ledger } = openVerifiedRuntimeLedger(path.join(a.stateRoot, "catalog-control.sqlite"),
  { runtimePackageRoot: a.runtimeRoot, ledgerOptions: trustPolicies(a.watcherEnvironment) });
try {
  const beforeBytes = fs.readFileSync(a.ledgerPath), beforeSha256 = createHash("sha256").update(beforeBytes).digest("hex");
  const run = productionCaptureAttempt({ descriptor, config, ledger, journalRoot: path.dirname(a.proofPath),
    launch: { preloadByArgument: true } });
  const result = await run();
  if (result.status !== 0) throw new Error("ACTUAL_ANCHOR_CHILD_REFUSED:" + result.status + ":" + result.stderr);
  assert.equal(result.proofError, null); assert.equal(result.proof.maximumStarts, 4);
  assert.equal(result.proof.ledgerPath, a.ledgerPath); assert.equal(result.proof.campaign, "pilot-record-anchor-capture");
  const after = currentContinuity();
  console.log("CURRENT884_ANCHOR_CAPTURE_DIAGNOSTIC " + JSON.stringify({
    openingStarts: result.proof.openingStarts, afterStarts: after.starts, maximumStarts: result.proof.maximumStarts,
    capRefusals: result.proof.capRefusals?.length, status: result.status, runtimeExitCode: result.runtimeExitCode,
    activeSources: ledger.db.prepare("SELECT count(*) AS count FROM sources WHERE active=1").get().count,
    observations: ledger.db.prepare("SELECT status,evidence_json FROM observations WHERE attempt_id=(SELECT attempt_id FROM attempts WHERE run_kind='FULL' ORDER BY started_at DESC LIMIT 1)").all()
      .map(row => ({ status: row.status, codes: [...new Set((JSON.parse(row.evidence_json).passes || [])
        .flatMap(pass => (pass.failures || []).map(failure => failure.code)).filter(code => typeof code === "string" && /^[A-Z][A-Z0-9_]{2,100}$/.test(code)))] })),
    runtimeCodes: [...new Set((result.stdout + result.stderr).match(/\b(?:FETCH|RECORD|ACQUISITION|HOST|SOURCE|CONTROL|BOUNDARY|CATALOG|FULL|RELEASE|RUNTIME_TEST)_[A-Z0-9_ ]{2,80}\b/g) || [])],
  }));
  const metered = assertAnchorCaptureMetered({ ledgerPath: a.ledgerPath, beforeBytesSha256: beforeSha256,
    expectedSourceCount: 2, expectedHosts: config.expectedHosts, maximumStarts: 4 });
  const continuity = currentContinuity();
  const attempt = ledger.db.prepare("SELECT attempt_id,run_kind,state FROM attempts WHERE run_kind='FULL' ORDER BY started_at DESC LIMIT 1").get();
  assert.ok(attempt && attempt.run_kind === "FULL");
  console.log("CURRENT884_ACTUAL_ANCHOR_FULL " + JSON.stringify({ implementationCommit: c.tuple.implementation.commit,
    applicationCommit: c.tuple.application.commit, contextDigest: c.contextDigest, manifestDigest: a.manifestDigest,
    stagedProductionRuntimeRootHash: a.runtimeRootHash, executingTestDataOverlay: c.runtimeOverlay,
    nativeRegistrationFixture: a.nativeTestVerifier.domain, nativeRegistrationClosureSha256: a.nativeTestVerifier.closureSha256,
    actualEntry: "stage/runtime/run.mjs", command: productionCaptureCommand({ descriptor, config }),
    beforeStarts: c.before.starts, afterStarts: continuity.starts, metered, proofInstalled: true, maximumStarts: 4,
    attemptId: attempt.attempt_id, runtimeExitCode: result.runtimeExitCode ?? result.status,
    actualNetworkCalls: 0, authorizedStarts: 0, counted: false, operationalAuthorization: false,
    G2SourceCLIQualified: false, Q1Qualified: false, scopedQualified: false, G3Qualified: false }));
} finally { ledger.close(); }
}
