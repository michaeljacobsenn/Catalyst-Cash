// First occurrence only, with two separately authenticated disposable TEST floors.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { signCatalogEnvelope, canonicalCatalogJson } from "../../shared/catalogEnvelopeSignature.js";
import { a6IssuancePolicyHash } from "../../shared/a6BoundedPilotAuthority.js";
import { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } from "../a6-authority-issuance.mjs";
import { assertA6AuthorityNotRevoked, initializeA6AuthorityRevocationFloor } from "../a6-authority-revocation-floor.mjs";
import { signTestStandingPolicy } from "./a6-standing-test-signer.mjs";
import { authenticateScopedAuthorityPair } from "./scoped-authority-pair.mjs";
import { verifyCurrent884AnchorArtifacts } from "./current884-anchor-fixture.mjs";

export const C339_K2_SCOPED_TEST_SCENARIO = "SCOPED_REPORT";
const pairedAuthorities = new WeakMap();
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw Object.assign(new TypeError(code), { code }); };
const floorRoot = stateRoot => path.join(stateRoot, "a6-authority-revocations");
const contextSymbol = Symbol.for("CatalystCash.current884.runtimeTest");

function protectedDirectory(root, directory) {
  const info = fs.lstatSync(directory);
  if (!directory.startsWith(root + path.sep) || fs.realpathSync(directory) !== directory
    || !info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700)
    fail("C339_TEST_AUTHORITY_DIRECTORY_REFUSED");
}

function readProtected(root, file, mode) {
  if (!file.startsWith(root + path.sep) || fs.realpathSync(file) !== file) fail("C339_TEST_AUTHORITY_PATH_REFUSED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.uid !== BigInt(process.getuid())
      || (before.mode & 0o777n) !== BigInt(mode) || before.size < 1n || before.size > 4n * 1024n * 1024n)
      fail("C339_TEST_AUTHORITY_FILE_REFUSED");
    const bytes = fs.readFileSync(fd);
    const identity = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.mode].map(String);
    const original = identity(before);
    if (JSON.stringify(original) !== JSON.stringify(identity(fs.lstatSync(file, { bigint: true }))))
      fail("C339_TEST_AUTHORITY_FILE_CHANGED");
    return { bytes, sha256: hash(bytes), identity: original };
  } finally { fs.closeSync(fd); }
}

function writeNew(file, value) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}

function fixtureRoot(c) {
  const info = fs.lstatSync(c.root);
  if (c.mode !== "OFFLINE_QUALIFICATION" || c.counted !== false || c.authorizedStarts !== 0
    || c.operationalAuthorization !== false || c.anchor?.scopedOwner?.profile !== "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY"
    || !c.root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(c.root).startsWith("bounded-offline-current884-") || fs.realpathSync(c.root) !== c.root
    || !info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700)
    fail("C339_TEST_AUTHORITY_FIXTURE_REFUSED");
  return c.root;
}

function nativeDriver(c) {
  if (c !== globalThis[contextSymbol] || c.role !== "native-driver" || !Object.isFrozen(c)
    || c.anchor.k2TestScenario !== C339_K2_SCOPED_TEST_SCENARIO || c.anchor.k2ObservedFullRegistration !== true
    || c.nativeGuardLedgerIdentity?.domain !== "ORIGINAL_CANONICAL_IDENTITY_ONLY_NO_GRANT_OR_LEDGER_READ")
    fail("C339_TEST_AUTHORITY_DRIVER_REFUSED");
  return fixtureRoot(c);
}

/** The existing C217 fixture supplied the closed ledger, tuple, roles and policy data. */
export async function prepareC339ScopedTestPolicy({ context: c, config, policy }) {
  const root = fixtureRoot(c);
  if (config.signingPath !== "K2_DELEGATED" || config.activation !== "INACTIVE"
    || config.stateRoot !== c.anchor.stateRoot || config.ledgerPath !== c.anchor.ledgerPath || config.ownerEpoch !== 1
    || policy.stateRoot !== config.stateRoot || policy.ledgerPath !== config.ledgerPath
    || policy.allocation.globalConsumedStarts !== 886 || policy.allocation.futurePilotStarts !== 4
    || policy.allocation.futureGroupStarts.join(",") !== "2,2"
    || policy.allocation.ledgerPrefixSha256 !== hash(readProtected(root, config.ledgerPath, 0o600).bytes))
    fail("C339_TEST_AUTHORITY_POLICY_REFUSED");
  const stateRoot = path.join(root, "scoped-admission-state");
  fs.mkdirSync(stateRoot, { mode: 0o700 });
  const scopedPolicy = { ...policy, stateRoot, standingPolicy: { pending: true } };
  const { effectiveFrom, expiresAt } = c.data.descriptor.testCapacity;
  scopedPolicy.standingPolicy = await signTestStandingPolicy(scopedPolicy, {
    now: new Date(), owner: config.ownerPrincipalId, windowStart: effectiveFrom, windowEnd: expiresAt, maxRenewals: 1,
  });
  return scopedPolicy;
}

async function signDisposable(root, name, publicPin, keyId, value) {
  const key = readProtected(root, path.join(root, "scoped-" + name + "-test-key.der"), 0o400).bytes;
  try {
    const privateKey = crypto.createPrivateKey({ key, format: "der", type: "pkcs8" });
    const computed = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64url");
    if (computed !== publicPin) fail("C339_TEST_AUTHORITY_SIGNER_REFUSED");
    return await signCatalogEnvelope(value, { keyId, privateKeyPkcs8: key.toString("base64url") });
  } finally { key.fill(0); }
}

/** Exclusive provisioning inside the verified native-driver. No authority can leave its root. */
export async function provisionC339ScopedTestAuthority({ context: c, config, contexts }) {
  const root = nativeDriver(c), a = c.anchor;
  if (pairedAuthorities.has(c) || config.signingPath !== "K2_DELEGATED" || config.activation !== "INACTIVE"
    || config.stateRoot !== a.stateRoot || config.ledgerPath !== a.ledgerPath
    || config.revocation?.policyFile !== path.join(root, "c339-k2-owner", "issuance-policy.json"))
    fail("C339_TEST_AUTHORITY_REUSE_REFUSED");
  verifyCurrent884AnchorArtifacts(c);
  const policy = JSON.parse(readProtected(root, config.revocation.policyFile, 0o600).bytes);
  const owner = a.scopedOwner, now = new Date();
  if (policy.stateRoot !== path.join(root, "scoped-admission-state") || policy.ledgerPath !== config.ledgerPath
    || policy.standingPolicy.ownerPrincipalId !== config.ownerPrincipalId || policy.standingPolicy.ownerEpoch !== 1
    || owner.owner !== config.ownerPrincipalId || owner.ownerEpoch !== 1
    || policy.allocation.ledgerPrefixSha256 !== hash(readProtected(root, config.ledgerPath, 0o600).bytes))
    fail("C339_TEST_AUTHORITY_CONTEXT_REFUSED");
  protectedDirectory(root, policy.stateRoot);
  protectedDirectory(root, a.stateRoot);
  for (const directory of [floorRoot(policy.stateRoot), floorRoot(a.stateRoot)]) {
    if (fs.existsSync(directory)) fail("C339_TEST_AUTHORITY_FLOOR_ALREADY_EXISTS");
  }
  // Once issuance is attempted, the disposable context cannot mint another pair.
  pairedAuthorities.set(c, null);
  const core = buildA6AuthorityCore(policy, { now });
  const reviewerPacket = await createA6RolePacket({ policy, authorityCore: core, role: "reviewer", context: contexts.reviewer, now });
  const judgePacket = await createA6RolePacket({ policy, authorityCore: core, role: "judge", context: contexts.judge, reviewerPacket, now });
  const unsigned = await assembleA6AuthorityRequest({ policy, authorityCore: core, reviewerPacket, judgePacket, now });
  const keyId = policy.roles.appSignerKeyId;
  const admission = await signDisposable(root, "admission", owner.admissionKeys[keyId], keyId, unsigned);
  const execution = await signDisposable(root, "execution", owner.executionPublicKey, owner.executionKeyId, {
    ...unsigned, mode: "OFFLINE_QUALIFICATION", stateRoot: a.stateRoot,
    roles: { ...unsigned.roles, appSignerKeyId: owner.executionKeyId },
    offlineTransport: owner.offlineTransport, qualificationPublicKey: owner.executionPublicKey,
  });
  const pair = { admission, execution, policy, ...owner, harnessRoot: root };
  const expected = await authenticateScopedAuthorityPair({ ...pair, now });
  for (const [name, value] of [["admission", admission], ["execution", execution], ["policy", policy]])
    writeNew(path.join(root, "scoped-" + name + ".json"), value);
  await initializeA6AuthorityRevocationFloor({ root: floorRoot(policy.stateRoot), authority: admission });
  await initializeA6AuthorityRevocationFloor({ root: floorRoot(a.stateRoot), authority: execution });
  const capturedFiles = [config.revocation.policyFile, ...["admission", "execution", "policy"].map(name => path.join(root, "scoped-" + name + ".json")),
    path.join(floorRoot(policy.stateRoot), "genesis.json"), path.join(floorRoot(a.stateRoot), "genesis.json")];
  const snapshots = capturedFiles.map(file => ({ file, ...readProtected(root, file, 0o600) }));
  const floorSha256 = hash(canonicalCatalogJson(snapshots.slice(-2).map(row => row.sha256)));
  const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(path.join(a.runtimeRoot, "lib/a6-authority-revocation-floor.mjs")).href);
  function check() {
    nativeDriver(c);
    if (Date.now() >= Date.parse(admission.validUntil)) fail("C339_TEST_AUTHORITY_EXPIRED");
    for (const entry of snapshots) {
      const current = readProtected(root, entry.file, 0o600);
      if (current.sha256 !== entry.sha256 || JSON.stringify(current.identity) !== JSON.stringify(entry.identity))
        fail("C339_TEST_AUTHORITY_BYTES_CHANGED");
    }
    for (const directory of [floorRoot(policy.stateRoot), floorRoot(a.stateRoot)]) {
      protectedDirectory(root, directory);
      if (fs.existsSync(path.join(directory, "floor.json")) || fs.existsSync(path.join(directory, "events")))
        fail("C339_TEST_AUTHORITY_UNEXPECTED_FLOOR_ADVANCE");
    }
  }
  async function refresh() {
    check();
    const current = await authenticateScopedAuthorityPair({ ...pair, now: new Date() });
    if (canonicalCatalogJson(current) !== canonicalCatalogJson(expected)
      || admission.policyHash !== await a6IssuancePolicyHash(policy))
      fail("C339_TEST_AUTHORITY_ASSOCIATION_CHANGED");
    await assertA6AuthorityNotRevoked({ root: floorRoot(policy.stateRoot), policy, authority: admission, pinnedKeys: owner.admissionKeys });
    const native = verifyA6RuntimeRevocationFloor({ root: floorRoot(a.stateRoot), authority: execution });
    if (native.sequence !== 0 || native.activeAuthorityId !== execution.authorityId) fail("C339_TEST_AUTHORITY_NATIVE_FLOOR_REFUSED");
    check();
    return Object.freeze({ revoked: false, detail: "verified paired TEST floors" });
  }
  await refresh();
  pairedAuthorities.set(c, Object.freeze({ configSha256: config.configSha256, pair, expected, floorSha256, check, refresh }));
}

export function readC339ScopedTestAuthority(configSha256, fullEvidence) {
  const c = globalThis[contextSymbol];
  nativeDriver(c);
  const binding = pairedAuthorities.get(c);
  if (!binding || binding.configSha256 !== configSha256 || fullEvidence?.contextDigest !== c.contextDigest
    || fullEvidence.phaseBScopedTest !== true || fullEvidence.stateRoot !== c.anchor.stateRoot)
    fail("C339_TEST_AUTHORITY_NOT_BOUND");
  binding.check();
  return Object.freeze({ floorSha256: binding.floorSha256, check: binding.check, refresh: binding.refresh });
}

/** The bridge opens its compiler ledger only after the wrapper settles against exact comparison. */
export async function runC339FirstScopedTestOccurrence(c, handoff) {
  const root = nativeDriver(c), a = c.anchor;
  const paired = pairedAuthorities.get(c);
  if (!paired) fail("C339_TEST_AUTHORITY_NOT_BOUND");
  const { armC339ScopedTestMonitor } = await import("./c339-k2-scoped-test-observer.mjs");
  const { produceCurrent884ScopedRuntimePair } = await import("./current884-anchor-fixture.mjs");
  const proof = await produceCurrent884ScopedRuntimePair();
  const pair = { admission: proof.admission, execution: proof.execution, policy: proof.policy,
    ...proof.owner, harnessRoot: root, now: proof.now };
  const {
    issueCurrent341ScopedExecution, issueCurrent341ScopedReportAssociation, resolveCurrent341ScopedReportAssociation,
  } = await import("./scoped-qualification-bootstrap.mjs");
  const capability = await issueCurrent341ScopedExecution(proof.qualification);
  const reportAssociation = await issueCurrent341ScopedReportAssociation(capability);
  const inventoryBinding = await resolveCurrent341ScopedReportAssociation(reportAssociation);
  const protectedRoot = path.join(root, "protected-selector"), maintenanceRoot = path.join(root, "maintenance");
  const authorityFile = path.join(root, "scoped-execution.json"), requestFile = path.join(root, "scoped-request.json");
  await proof.selector.cutoverExecutableSelection({ root: protectedRoot, stageDirectory: a.stageDirectory,
    authorityFile, expectedCurrentHash: null }, capability);
  writeNew(requestFile, { owner: proof.owner.owner, epoch: proof.owner.ownerEpoch,
    assignment: { selectionHash: a.selectionHash, cohort: proof.owner.cohort } });
  const { descriptor } = verifyCurrent884AnchorArtifacts(c);
  const { CatalogLedger } = await import(pathToFileURL(path.join(a.nativeTestVerifier.root, "lib/control-plane.mjs")).href);
  const { verifiedRuntimeLedgerOptions } = await import(pathToFileURL(path.join(a.runtimeRoot, "lib/runtime-ledger.mjs")).href);
  const { trustPolicies } = await import("../freshness-pilot-environment.mjs");
  const options = verifiedRuntimeLedgerOptions({ runtimePackageRoot: a.runtimeRoot, ledgerOptions: trustPolicies(a.watcherEnvironment) });
  const { createScopedWorkerPipeline } = await import("./scoped-worker-pipeline.mjs");
  const { runPairedScopedMaintenanceHarness } = await import("./scoped-maintenance-harness.mjs");
  const { scopedOccurrenceStatus } = await import("../freshness-scoped-occurrence.mjs");
  const occurrence = "daily:" + handoff.record.civilDate;
  const context = { occurrence, owner: proof.owner.owner, selectionHash: inventoryBinding.selectionHash,
    cohortHash: inventoryBinding.cohortHash };
  const monitor = await armC339ScopedTestMonitor(c, handoff);
  let ledger, worker, submittedHash, submissions = 0;
  try {
    const pilot = JSON.parse(readProtected(root, a.manifestFile, 0o600).bytes);
    worker = createScopedWorkerPipeline({ context, authority: proof.admission, inventoryBinding, databaseRoot: root, pilot });
    const result = await runPairedScopedMaintenanceHarness({ qualification: proof.qualification, pair, requestFile,
      authorityFile, maintenanceRoot, protectedRoot, stageDirectory: a.stageDirectory, reportAssociation,
      compiler: {
        get catalogLedger() {
          monitor.result();
          paired.check();
          if (ledger) fail("C339_TEST_MULTIPLE_COMPILATIONS_REFUSED");
          ledger = new CatalogLedger(path.join(a.stateRoot, "catalog-control.sqlite"), options.ledgerOptions);
          return ledger;
        },
        nativeRuntimeRoot: a.nativeTestVerifier.root, releaseDirectory: descriptor.anchors.currentDirectory,
      },
      reportScoped: async report => {
        const compared = monitor.result();
        await paired.refresh();
        if (submissions !== 0 || !ledger || report.occurrence !== occurrence || report.denominator !== 341
          || report.authorityEvidence?.attemptId !== compared.attemptId)
          fail("C339_TEST_UNSETTLED_REPORT_REFUSED");
        submissions++;
        const response = await worker.dispatch(report);
        if (response.status !== 201) fail("C339_TEST_WORKER_REPORT_REFUSED_" + response.status);
        submittedHash = hash(JSON.stringify(report));
        throw new Error("C339_TEST_ACK_LOST_AFTER_SQL_COMMIT");
      } });
    assert.equal(result.outcome.result?.code, 0, JSON.stringify(result.outcome));
    assert.equal(result.outcome.status, "REPORT_PENDING");
    assert.equal(submissions, 1);
    assert.ok(submittedHash);
    const settled = monitor.result(), sql = worker.snapshot();
    assert.equal(result.execution.attemptId, settled.attemptId);
    assert.equal(result.compiled.accounting.recordDenominator, 341);
    assert.equal(result.compiled.accounting.selectedRecordCount, 2);
    assert.equal(result.compiled.reportCapability.occurrence.claimToken, result.claim.claimToken);
    assert.equal(sql.reports.length, 1);
    assert.equal(sql.reports[0].status, "COMPLETED");
    const row = scopedOccurrenceStatus(maintenanceRoot).rows.find(item => item.id === occurrence);
    assert.equal(row.report.digest, submittedHash);
    assert.equal(row.report.accepted, false);
    assert.equal(row.executionEvidence.attemptId, settled.attemptId);
    assert.equal(row.assignmentIdentity, worker.standing.assignmentIdentity);
    assert.deepEqual(row.report.payload, JSON.parse(sql.reports[0].payload_json));
    assert.equal(fs.readdirSync(a.stateRoot).some(name => name.startsWith(".scoped-context-")), false);
    assert.equal(settled.activeLedgerSha256, hash(fs.readFileSync(a.ledgerPath)));
    assert.equal(worker.requests.length + worker.webhookPosts.length, 0);
    const databaseReference = worker.databaseReference();
    worker.close();
    worker = null;
    ledger.close();
    ledger = null;
    const receipt = { type: "C339_K2_SCOPED_PENDING_STATUS_TEST_ONLY", contextDigest: c.contextDigest,
      sourceCommit: c.tuple.implementation.commit, occurrence, assignmentIdentity: row.assignmentIdentity,
      owner: row.owner, epoch: row.epoch, attemptId: settled.attemptId, claimPid: process.pid,
      handoffSha256: handoff.handoffSha256, holdSha256: handoff.record.registrationHoldSha256,
      admissionHash: row.claimEvidence.admissionCanonicalHash, executionHash: row.claimEvidence.executionCanonicalHash,
      reportSha256: submittedHash, ledgerSha256: settled.activeLedgerSha256,
      nativeDatabaseSha256: hash(fs.readFileSync(path.join(a.stateRoot, "catalog-control.sqlite"))),
      workerDatabaseSha256: hash(fs.readFileSync(databaseReference.file)), databaseReference,
      comparedTables: settled.compared.comparedTables, workerReports: sql.reports.length,
      initiatedProviderRequests: 0, counted: false, executionAuthority: false };
    writeNew(path.join(root, "c339-k2-TEST-scoped-worker-pending.json"), receipt);

    // Use a separate empty Worker database and synthetic civil times for the monitor.
    // This exercises the actual scheduled check without touching the retained report or contacting a provider.
    const { latestCalendarOccurrence } = await import("../freshness-calendar-owner.mjs");
    const scheduled = latestCalendarOccurrence(proof.now.toISOString());
    assert.equal(scheduled.id, occurrence);
    const checkAt = new Date(Date.parse(scheduled.dueAt) + 30 * 60000).toISOString();
    const beforeCheck = new Date(Date.parse(checkAt) - 1).toISOString();
    const observer = createScopedWorkerPipeline({ context, authority: proof.admission, inventoryBinding, pilot });
    try {
      assert.equal((await observer.monitor(beforeCheck)).ok, true);
      assert.equal(observer.snapshot().incidents.length, 0);
      assert.equal((await observer.monitor(checkAt)).ok, true);
      assert.equal((await observer.monitor(checkAt)).ok, true);
      const { reports, incidents, outbox } = observer.snapshot();
      assert.equal(reports.length, 0);
      assert.equal(incidents.length, 1);
      assert.equal(outbox.length, 1);
      assert.equal(incidents[0].status, "MISSING");
      assert.equal(incidents[0].assignment_identity, receipt.assignmentIdentity);
      assert.equal(outbox[0].occurrence, receipt.occurrence);
      assert.equal(outbox[0].assignment_identity, receipt.assignmentIdentity);
      assert.match(outbox[0].message, /No local capture was reported at all by 09:30/u);
      assert.equal(observer.requests.length + observer.webhookPosts.length, 0);
      writeNew(path.join(root, "c339-k2-TEST-scoped-worker-monitor.json"), {
        type: "C339_K2_SCOPED_SEPARATE_MONITOR_TEST_ONLY", occurrence, assignmentIdentity: receipt.assignmentIdentity,
        syntheticCheckAt: checkAt, incidents: incidents.length, outboxRows: outbox.length, providerRequests: 0, counted: false,
      });
    } finally { observer.close(); }
    return { occurrence, reportSha256: submittedHash, attemptId: settled.attemptId,
      workerReports: sql.reports.length, status: row.status, reportDenominator: 341,
      exactNativeComparison: true, comparedTables: settled.compared.comparedTables, counted: false };
  } finally { worker?.close(); ledger?.close(); monitor.dispose(); }
}

/** A fresh fixed process verifies the retained report and reconciles using one authenticated GET. */
export async function reconcileC339ScopedTestStatus(c) {
  if (c !== globalThis[contextSymbol] || c?.role !== "scoped-status" || !Object.isFrozen(c)
    || c.anchor.k2TestScenario !== C339_K2_SCOPED_TEST_SCENARIO || c.anchor.k2ObservedFullRegistration !== true)
    fail("C339_TEST_STATUS_ROLE_REFUSED");
  const root = fixtureRoot(c);
  const read = file => readProtected(root, file, 0o600);
  const pending = read(path.join(root, "c339-k2-TEST-scoped-worker-pending.json")), receipt = JSON.parse(pending.bytes);
  const handoffFile = read(path.join(root, "c339-k2-TEST-scoped-handoff.json")), handoff = JSON.parse(handoffFile.bytes);
  const terminal = JSON.parse(read(path.join(root, "c339-k2-TEST-scoped-terminal.json")).bytes);
  const databaseFile = path.join(root, "scoped-worker-test.sqlite");
  const nativeDatabaseFile = path.join(c.anchor.stateRoot, "catalog-control.sqlite");
  if (receipt.type !== "C339_K2_SCOPED_PENDING_STATUS_TEST_ONLY" || receipt.counted !== false
    || receipt.executionAuthority !== false || receipt.workerReports !== 1 || receipt.initiatedProviderRequests !== 0
    || receipt.handoffSha256 !== handoffFile.sha256 || receipt.holdSha256 !== handoff.registrationHoldSha256
    || receipt.contextDigest !== handoff.contextDigest || receipt.sourceCommit !== handoff.sourceCommit
    || receipt.occurrence !== "daily:" + handoff.civilDate || receipt.owner !== c.anchor.scopedOwner.owner
    || receipt.epoch !== 1 || receipt.claimPid !== handoff.parentPid || receipt.claimPid === process.pid
    || receipt.attemptId !== terminal.attempt?.attemptId || handoff.nonce !== terminal.nonce
    || receipt.databaseReference?.file !== databaseFile || handoff.executionAuthority !== false)
    fail("C339_TEST_STATUS_RECEIPT_REFUSED");
  const retainedHashes = () => [c.anchor.ledgerPath, nativeDatabaseFile, databaseFile].map(file => hash(fs.readFileSync(file)));
  const expectedHashes = [receipt.ledgerSha256, receipt.nativeDatabaseSha256, receipt.workerDatabaseSha256];
  assert.deepEqual(retainedHashes(), expectedHashes);
  const { reconstructC339ScopedStatusReadAssociation } = await import("./scoped-qualification-bootstrap.mjs");
  const { inventoryBinding, manifest: pilot, admission } = await reconstructC339ScopedStatusReadAssociation(c, receipt);
  const { createScopedWorkerPipeline } = await import("./scoped-worker-pipeline.mjs");
  const { scopedOccurrenceStatus, reconcileScopedOccurrence } = await import("../freshness-scoped-occurrence.mjs");
  const maintenanceRoot = path.join(root, "maintenance");
  const before = scopedOccurrenceStatus(maintenanceRoot).rows;
  assert.equal(before.length, 1);
  const [row] = before;
  if (row.id !== receipt.occurrence || row.status !== "REPORT_PENDING" || row.report.digest !== receipt.reportSha256
    || row.report.accepted !== false || row.assignmentIdentity !== receipt.assignmentIdentity || row.claimPid !== receipt.claimPid
    || row.executionEvidence.attemptId !== receipt.attemptId)
    fail("C339_TEST_STATUS_PENDING_CLAIM_REFUSED");
  const worker = createScopedWorkerPipeline({ context: { occurrence: receipt.occurrence, owner: receipt.owner,
    selectionHash: inventoryBinding.selectionHash, cohortHash: inventoryBinding.cohortHash }, authority: admission, pilot, inventoryBinding,
    databaseRoot: root, resumeDatabase: receipt.databaseReference, readOnlyStatus: true });
  let reads = 0, postAttempts = 0;
  try {
    await assert.rejects(worker.status({ occurrence: receipt.occurrence, assignmentIdentity: "a".repeat(64) }),
      /SCOPED_WORKER_STATUS_ONLY_ASSOCIATION_REFUSED/);
    const result = await reconcileScopedOccurrence({ root: maintenanceRoot, owner: receipt.owner, epoch: receipt.epoch,
      now: new Date().toISOString(), occurrence: receipt.occurrence,
      report: () => { postAttempts++; fail("C339_TEST_COLD_POST_REFUSED"); },
      status: async input => {
        reads++;
        const readback = await worker.status(input);
        assert.equal(readback.report.status, "COMPLETED");
        const stored = JSON.parse(readback.report.payload_json);
        assert.equal(stored.assignmentIdentity, receipt.assignmentIdentity);
        assert.equal(stored.occurrence, receipt.occurrence);
        assert.equal(hash(JSON.stringify(stored)), receipt.reportSha256);
        return readback;
      } });
    assert.equal(result.status, "COMPLETED");
    assert.equal(result.reconciled, true);
    assert.equal(result.dispatched, 0);
    assert.equal(reads, 1);
    assert.equal(postAttempts, 0);
    const [complete] = scopedOccurrenceStatus(maintenanceRoot).rows;
    assert.equal(complete.report.accepted, true);
    assert.equal(complete.result.reported, true);
    assert.equal(complete.report.digest, receipt.reportSha256);
    assert.equal(worker.snapshot().reports.length, 1);
    assert.deepEqual(worker.databaseReference(), receipt.databaseReference);
    assert.deepEqual(retainedHashes(), expectedHashes);
    const recovered = { type: "C339_K2_SCOPED_COLD_GET_RECOVERY_TEST_ONLY", pendingSha256: pending.sha256,
      contextDigest: c.contextDigest, sourceCommit: c.tuple.implementation.commit, occurrence: receipt.occurrence,
      claimPid: receipt.claimPid, recoveryPid: process.pid, attemptId: receipt.attemptId,
      reportSha256: receipt.reportSha256, status: result.status, reads, postAttempts, dispatched: result.dispatched,
      unchangedLedgerAndDatabases: true, counted: false, executionAuthority: false };
    writeNew(path.join(root, "c339-k2-TEST-scoped-worker-recovered.json"), recovered);
    if (c.anchor.k2RetainedTestProfile !== undefined) {
      const { makeC339RetainedFirstOccurrenceEvidence } = await import("./c339-k2-retained-test-recovery.mjs");
      const historical = makeC339RetainedFirstOccurrenceEvidence(c, recovered);
      writeNew(path.join(root, "c339-retained-first-occurrence.json"), historical);
    }
    return recovered;
  } finally { worker.close(); }
}
