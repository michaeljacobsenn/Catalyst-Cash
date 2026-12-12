import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { canonicalCatalogJson, signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import {
  A6_C341_FINITE_PILOT_DECISION, A6_C341_SOURCE_HISTORY, a6C341FiniteCapacity, a6FinitePilotProgrammeWindows,
} from "../shared/a6FreshnessCapacity.js";
import {
  inspectC341IntegrationPurpose, inspectC341TestProgrammeOrigin,
  qualifyC341ProgrammeInTest, qualifyC341PurposeInTest, readC341AdoptedProgramme,
} from "./freshness-k1-pilot-purpose.mjs";
import { createRecordedRegistrationCapture } from "./acquisition-prospective-registration.mjs";
import { inspectC341RetainedAccountingForTest } from "./option-b-current-inventory-operational.mjs";
import { readRecordedNativeProgramme } from "./acquisition-prospective-window.mjs";
import { prospectiveWindowPolicySha256, prospectiveWindowTransportTarget } from "./acquisition-prospective-transport-policy.mjs";
import { createC341PurposeTestFixture as fixture } from "./test-helpers/current341-scoped-gate-fixture.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { c341WriteGuard } from "../worker/src/routes/catalogControlK1PilotPurpose.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const keyId = "c341-test-projection";
const now = Date.parse("2027-01-11T13:30:00.000Z");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hash = (value) => sha256(canonicalCatalogJson(value));
const git = (root, ...args) => execFileSync("git", args, {
  cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000,
}).trim();


test("C341 verifies immutable PR and ordinary main merge trees in disposable custody only", async (t) => {
  const { root, unsigned, signing, publicKey, candidate } = await fixture(t);
  const descriptor = await signCatalogEnvelope(unsigned, signing);
  const { pull, push } = candidate(descriptor);
  for (const context of [pull, push]) {
    const result = await qualifyC341PurposeInTest({ root, context, now, keyId, publicKey });
    assert.equal(result.type, "C341_DISPOSABLE_TEST_ONLY");
    assert.equal(result.executionAuthority, false);
    assert.equal(result.descriptor.core.publicationAllowed, false);
    assert.equal(result.descriptor.core.cancellationNavigationAllowed, false);
  }
  await assert.rejects(qualifyC341PurposeInTest({ root, context: { ...pull, ref: "refs/pull/65/merge" }, now, keyId, publicKey }),
    /PR_GIT_BINDING_INVALID/);
  await assert.rejects(qualifyC341PurposeInTest({ root, context: push, now: Date.parse("2027-01-11T16:00:00.000Z"), keyId, publicKey }),
    /PURPOSE_NOT_CURRENT/);
  git(root, "update-ref", "refs/remotes/origin/main", push.sha);
  await assert.rejects(qualifyC341PurposeInTest({ root, context: pull, now, keyId, publicKey }), /PR_GIT_BINDING_INVALID/);
  assert.equal(await inspectC341IntegrationPurpose(), null);
});

test("C341 refuses tampered Git projection and altered signed core", async (t) => {
  for (const alterTree of [false, true]) {
    const { root, unsigned, signing, publicKey, candidate } = await fixture(t);
    const descriptor = await signCatalogEnvelope(unsigned, signing);
    if (!alterTree) descriptor.core = { ...descriptor.core, publicationAllowed: true };
    const { pull } = candidate(descriptor, alterTree);
    await assert.rejects(qualifyC341PurposeInTest({ root, context: pull, now, keyId, publicKey }),
      alterTree ? /PURPOSE_OR_TREE_CHANGED/ : /DESCRIPTOR_INVALID/);
  }
});

test("C341 TEST preclaim programme authenticates signed bytes and refuses copied or changed origins", async t => {
  const state = await fixture(t, { consumerInputs: true });
  const { root, unsigned, signing, publicKey, candidate } = state;
  const renewalRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "preclaim-context-TEST-c341-")));
  t.after(() => fs.rmSync(renewalRoot, { recursive: true, force: true }));
  const file = path.join(renewalRoot, "c341-adopted-programme.json");
  const basis = { ...A6_C341_SOURCE_HISTORY, purposeCoreId: unsigned.purposeCoreId };
  const [first] = finitePilotWindowsForTest({ baselineLines: basis.starts, baselineStarts: basis.starts,
    baselineSha256: basis.ledgerSha256, starts: unsigned.core.windows.map(child => child.effectiveFrom) });
  Object.assign(first, { schemaVersion: 15, approvalDecision: A6_C341_FINITE_PILOT_DECISION, sourceBasis: basis,
    baselineLines: basis.starts, baselineStarts: basis.starts, baselineSha256: basis.ledgerSha256,
    operatingCeilingBefore: 1676, operatingCeiling: 1674, globalCeiling: 1759,
    sourceRecordSha256: basis.recordSha256, capacityPolicySha256: hash(a6C341FiniteCapacity(basis)) });
  first.transportPolicySha256 = prospectiveWindowPolicySha256(first);
  const programme = a6FinitePilotProgrammeWindows(first);
  const descriptor = await signCatalogEnvelope({ ...unsigned, programmeRootSha256: hash(programme[0]) }, signing);
  const { push } = candidate(descriptor);
  const adoptionKeyId = "c341-test-independent-programme";
  const signer = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signAdoption = body => signCatalogEnvelope(body, { keyId: adoptionKeyId,
    privateKeyPkcs8: signer.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url") });
  const adoptionPublicKey = signer.publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  const body = { type: "catalystcash-c341-k1-programme-adoption", schemaVersion: 1,
    adoptedAt: new Date(now).toISOString(), head: push.sha, renewalRoot,
    descriptorSha256: hash(descriptor), purposeCoreId: descriptor.purposeCoreId, sourceAuthoritySha256: first.approvalReceiptSha256,
    verification: { event: "PROTECTED_MAIN_PUSH", verify: "SUCCESS", freshnessKernelQualification: "SUCCESS",
      promptEvalSmoke: "SUCCESS", publication: "FAILURE" },
    records: [...Array.from({ length: 19 }, () => null), ...programme] };
  const signed = await signAdoption(body);
  const input = { root, context: push, now, keyId, publicKey, renewalRoot, adoptionKeyId, adoptionPublicKey };
  const write = value => fs.writeFileSync(file, JSON.stringify(value) + "\n", { mode: 0o600 });
  write(signed);
  await assert.rejects(qualifyC341ProgrammeInTest({ ...input, adoptionPublicKey: publicKey }), /TEST_CONFINEMENT_REQUIRED/);
  await assert.rejects(() => inspectC341RetainedAccountingForTest({ programme: {}, root: renewalRoot, pinnedKeys: {} }),
    /C341_TEST_ADOPTION_ORIGIN_REQUIRED/);
  const later = Date.parse(unsigned.core.windows[1].effectiveFrom);
  const handle = await qualifyC341ProgrammeInTest({ ...input, now: later });
  const programmeOrigin = inspectC341TestProgrammeOrigin(handle, renewalRoot);
  assert.equal(programmeOrigin.descriptorSha256, hash(descriptor));
  assert.equal(programmeOrigin.testInstant, later);
  assert.equal(programmeOrigin.executionAuthority, false);
  await assert.rejects(qualifyC341ProgrammeInTest({ ...input, now: Date.parse(unsigned.core.recoveryUntil) }), /TEST_ADOPTION_NOT_CURRENT/);
  for (const copy of [{ ...handle }, JSON.parse(JSON.stringify(handle)), structuredClone(handle)]) {
    assert.throws(() => inspectC341TestProgrammeOrigin(copy, renewalRoot), /TEST_ADOPTION_ORIGIN_REQUIRED/);
  }
  assert.throws(() => inspectC341TestProgrammeOrigin(handle, root), /TEST_ADOPTION_ORIGIN_REQUIRED/);
  write(await signAdoption({ ...body, records: [...body.records.slice(0, 26), first] }));
  await assert.rejects(qualifyC341ProgrammeInTest(input), /ADOPTION_PROGRAMME_CHANGED/);
  assert.throws(() => inspectC341TestProgrammeOrigin(handle, renewalRoot), /TEST_ADOPTION_CHANGED/);
  write(signed);
  assert.throws(() => inspectC341TestProgrammeOrigin(handle, renewalRoot), /TEST_ADOPTION_CHANGED/);
  assert.equal(readC341AdoptedProgramme(), null);
});

test("a copied C341 production stage cannot enter cutover on disposable paths", async t => {
  const { cutoverExecutableSelection } = await import("./option-b-protected-selection.mjs");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c341-cutover-refusal-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stageDirectory = path.join(root, "stage"), manifestFile = path.join(root, "manifest.json");
  fs.mkdirSync(stageDirectory, { mode: 0o700 });
  fs.writeFileSync(manifestFile, JSON.stringify({
    preparationQualification: { builder: "option-b-current-inventory-admission-preparation/c341-v1" },
  }), { flag: "wx", mode: 0o600 });
  fs.writeFileSync(path.join(stageDirectory, "selection.json"), JSON.stringify({ manifestFile, productionPackage: {} }),
    { flag: "wx", mode: 0o600 });
  const input = { root, stageDirectory, authorityFile: path.join(root, "never-read-authority.json"), expectedCurrentHash: null };
  await assert.rejects(cutoverExecutableSelection(input), /PROTECTED_SELECTOR_SCOPE_REQUIRED/);
  await assert.rejects(cutoverExecutableSelection({ ...input, expectedCurrentHash: "0".repeat(64) }), /STALE_CUTOVER/);
  assert.equal(fs.existsSync(path.join(root, "current.json")), false);
  assert.equal(fs.existsSync(path.join(root, ".selection.lock")), false);
});

test("C341 finite metadata keeps the exact archival prefix and two-card phase ceilings", async () => {
  const sourceBasis = { ...A6_C341_SOURCE_HISTORY, purposeCoreId: "5".repeat(64) };
  const { starts, ledgerSha256 } = sourceBasis;
  const capacity = a6C341FiniteCapacity(sourceBasis);
  const [initial] = finitePilotWindowsForTest({
    baselineLines: starts, baselineStarts: starts, baselineSha256: ledgerSha256,
    starts: Array.from({ length: 8 }, (_, index) => "2027-01-" + (11 + index) + "T14:00:00.000Z"),
  });
  const root = { ...initial, schemaVersion: 15, approvalDecision: A6_C341_FINITE_PILOT_DECISION, sourceBasis,
    baselineLines: starts, baselineStarts: starts, baselineSha256: ledgerSha256,
    operatingCeilingBefore: 1676, operatingCeiling: 1674, globalCeiling: 1759,
    sourceRecordSha256: sourceBasis.recordSha256, capacityPolicySha256: hash(capacity) };
  root.transportPolicySha256 = prospectiveWindowPolicySha256(root);
  const windows = a6FinitePilotProgrammeWindows(root);
  assert.equal(windows.length, 8);
  assert.equal(windows[0].phaseMaxima.registrationPayPal, 2);
  assert.equal(windows[0].phaseMaxima.scoped, 0);
  assert.equal(windows[1].phaseMaxima.registrationPayPal, 0);
  assert.equal(windows[1].phaseMaxima.scoped, 4);
  assert.throws(() => a6FinitePilotProgrammeWindows({ ...root, operatingCeiling: 1676 }), /finite_pilot_binding_invalid/);
  assert.throws(() => a6C341FiniteCapacity({ ...sourceBasis, starts: 1617 }), /archival_source_binding_invalid/);
  assert.throws(() => a6C341FiniteCapacity({ ...sourceBasis, requiredThrough: root.expiresAt }), /shape_invalid/);
  assert.throws(() => prospectiveWindowTransportTarget(windows[0], { phase: "integration", initialUrl: "https://example.invalid" }));
  assert.equal(readRecordedNativeProgramme().length, 0);
  await assert.rejects(createRecordedRegistrationCapture({}, { recordId: "rewards-card:paypal-cashback-mastercard" }),
    { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
});

test("C341 checks the D1 clock and authority at mutation time after a JavaScript guard was issued", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE a6_active_authorities (authority_id TEXT, authority_epoch INTEGER, active INTEGER, valid_until TEXT);"
      + "CREATE TABLE recorded (value TEXT);");
    const clock = Date.now();
    const iso = (time) => new Date(time).toISOString();
    const assignmentIdentity = "3".repeat(64);
    const subject = { authorityId: "test-authority", epoch: 1, assignmentIdentity };
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric",
      month: "2-digit", day: "2-digit" }).format(clock);
    subject.occurrence = "daily:" + date;
    const purpose = { mode: "ACTIVE", assignmentIdentity,
      days: [{ date, from: iso(clock - 10_000), monitorFrom: iso(clock - 1_000), until: iso(clock + 10_000) }] };
    const insert = db.prepare("INSERT INTO a6_active_authorities VALUES (?, ?, ?, ?)");
    insert.run(subject.authorityId, subject.epoch, 1, iso(clock + 10_000));
    const guard = c341WriteGuard(purpose, "report", subject);
    assert.ok(guard);
    const mutate = db.prepare("INSERT INTO recorded SELECT 'TEST' WHERE " + guard.predicate);
    assert.equal(mutate.run(...guard.args).changes, 1);
    db.exec("UPDATE a6_active_authorities SET active = 0");
    assert.equal(mutate.run(...guard.args).changes, 0);
    db.exec("UPDATE a6_active_authorities SET active = 1, valid_until = '2000-01-01T00:00:00.000Z'");
    assert.equal(mutate.run(...guard.args).changes, 0);
    assert.ok(c341WriteGuard(purpose, "observe", subject));
    assert.equal(c341WriteGuard({ ...purpose, mode: "RECOVERY_READ_ONLY" }, "report", subject), false);
    assert.equal(c341WriteGuard(purpose, "observe", { ...subject, occurrence: "daily:2026-01-01" }), false);
    assert.equal(c341WriteGuard(purpose, "report", { ...subject, assignmentIdentity: "4".repeat(64) }), false);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recorded").get().n, 1);
  } finally {
    db.close();
  }
});

const nativeInputsOnly = process.env.C341_NATIVE_PRECLAIM_INPUTS_ONLY === "1";
const finiteMode = process.env.C341_FINITE_PRECLAIM_TEST === "1";
const finiteInputsOnly = process.env.C341_FINITE_PRECLAIM_INPUTS_ONLY === "1";
test(finiteInputsOnly ? "C341 qualifies the private archival and signed finite projection inputs"
  : finiteMode ? "C341 binds real marked Worker issuance and successor to the selected native release and signed preclaim"
  : nativeInputsOnly ? "C341 validates real native registration and private preclaim inputs"
  : "C341 genuine TEST replaces the same-stage execution pointer once across independently signed floors", {
  skip: !process.env.C341_CUTOVER_TEST_ROOT, timeout: 480_000,
}, async t => {
  const root = process.env.C341_CUTOVER_TEST_ROOT, applicationRoot = path.join(path.dirname(root), "application");
  assert.equal(path.dirname(repoRoot), path.dirname(root));
  assert.equal(fs.realpathSync(root), root);
  const net = await import("node:net");
  await new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port: 9 });
    socket.setTimeout(2000, () => { socket.destroy(); reject(new Error("TEST_NETWORK_DENIAL_NOT_PROVEN")); });
    socket.once("connect", () => { socket.destroy(); reject(new Error("TEST_NETWORK_ALLOWED")); });
    socket.once("error", error => ["EPERM", "EACCES", "EAFNOSUPPORT"].includes(error.code) ? resolve() : reject(error));
  });
  const gate = await import("./test-helpers/current341-scoped-gate-fixture.mjs");
  const context = JSON.parse(fs.readFileSync(path.join(root, "runtime-context.json")));
  assert.equal(context.applicationRoot, applicationRoot);
  assert.equal(context.tuple.implementation.commit, git(repoRoot, "rev-parse", "HEAD"));
  if (finiteInputsOnly) {
    assert.equal(finiteMode, true);
    const prepared = await gate.prepareFiniteProgramme(context);
    const { readCurrent341PreclaimWindowForTest } = await import("./test-helpers/current341-preclaim-window.mjs");
    const read = () => readCurrent341PreclaimWindowForTest(prepared.window, { ledgerPath: prepared.allocation.ledgerPath });
    const verified = read();
    assert.equal(verified.history.sourceStarts, 1618);
    assert.equal(verified.history.programmeStarts, 0);
    assert.equal(verified.executionAuthority, false);
    assert.equal(verified.grantAvailable, false);
    assert.equal(verified.record.windowIndex, 1);
    assert.notEqual(verified.stockRootSha256, verified.signedRootSha256);
    assert.deepEqual(read(), verified);
    assert.throws(() => readCurrent341PreclaimWindowForTest(structuredClone(prepared.window),
      { ledgerPath: prepared.allocation.ledgerPath }), /ORIGINAL_WINDOW_REQUIRED/);
    assert.throws(() => readCurrent341PreclaimWindowForTest(prepared.window,
      { ledgerPath: path.join(root, "shared-acquisition-ledger.jsonl") }), /FINITE_TEST_PRIVATE_LEDGER_CHANGED/);
    fs.appendFileSync(path.join(path.dirname(prepared.allocation.ledgerPath), "TEST-integration-attempts.jsonl"), "torn TEST only");
    assert.throws(read, /FINITE_TEST_ARCHIVE_CHANGED/);
    t.diagnostic("C341_FINITE_TEST_PROJECTION_INPUTS " + JSON.stringify({ sourceStarts: verified.history.sourceStarts,
      stockRootSha256: verified.stockRootSha256, signedRootSha256: verified.signedRootSha256,
      journalSha256: verified.history.journalSha256, wrongPathRefused: true, tornCopyRefused: true, counted: false }));
    return;
  }
  // The existing role fixture imports only the staged TEST verifiers here.
  const previousRuntime = process.env.OPTION_B_CANDIDATE_ROOT;
  process.env.OPTION_B_CANDIDATE_ROOT = context.gate.runtimeRoot;
  const nativePreclaim = nativeInputsOnly || finiteMode || process.env.C341_NATIVE_PRECLAIM_TEST === "1";
  let pair;
  try { pair = await gate.produceCurrent341CutoverPairForTest(context, { nativePreclaim }); }
  finally {
    if (previousRuntime === undefined) delete process.env.OPTION_B_CANDIDATE_ROOT;
    else process.env.OPTION_B_CANDIDATE_ROOT = previousRuntime;
  }
  if (nativePreclaim) {
    t.after(pair.nativePreclaim.close);
    assert.equal(pair.nativePreclaim.observation.registration.recordDenominator, 341);
    assert.equal(pair.nativePreclaim.observation.suppliedWatcherRuntimePackageRootHash, pair.policy.runtimeRootHash);
    assert.equal(pair.admission.stateRoot, pair.owner.nativePreclaimStateRoot);
    t.diagnostic("C341_NATIVE_PRECLAIM_TEST_REGISTRATION " + JSON.stringify({
      denominator: pair.nativePreclaim.observation.registration.recordDenominator,
      nativeRelease: pair.nativePreclaim.observation.registration.releaseId, counted: false,
    }));
    if (nativeInputsOnly) {
      const { input, renewal, environment, scoped, testWindow } = pair.nativePreclaim;
      const { readCurrent341PreclaimWindowForTest } = await import("./test-helpers/current341-preclaim-window.mjs");
      assert.equal(renewal.activation, "INACTIVE");
      assert.equal(renewal.stateRoot, pair.admission.stateRoot);
      assert.equal(environment.stateRoot, pair.admission.stateRoot);
      assert.equal(environment.runtime.rootHash, pair.admission.runtimeRootHash);
      assert.equal(scoped.policyFile, path.join(root, "scoped-policy.json"));
      assert.equal(input.workerAnchorFile, null);
      assert.equal(readCurrent341PreclaimWindowForTest(testWindow, { ledgerPath: pair.admission.ledgerPath }).executionAuthority, false);
      assert.equal(fs.existsSync(path.join(environment.scopedRun.selectionRoot, "current.json")), false);
      assert.deepEqual(fs.readFileSync(pair.admission.ledgerPath), pair.prefix);
      return;
    }
  }
  const { issueCurrent341ScopedExecution, readCurrent341PreclaimPairForTest, renewCurrent341ScopedExecutionForTest,
    verifiedScopedQualification } = await import("./test-helpers/scoped-qualification-bootstrap.mjs");
  const first = await issueCurrent341ScopedExecution(pair.bootstrap);
  const { selector } = await verifiedScopedQualification(pair.bootstrap);
  const fixed = { root: path.join(root, "protected-selector"), stageDirectory: context.gate.stageDirectory,
    authorityFile: path.join(root, "scoped-execution.json"), expectedCurrentHash: null };
  assert.equal((await selector.cutoverExecutableSelection(fixed)).state, "COMMITTED");
  const before = await readCurrent341PreclaimPairForTest(first);
  let joinedPreclaim = null, firstAdoptionSha256 = null;
  if (finiteMode) {
    const worker = pair.workerPreclaim;
    assert.ok(worker);
    t.after(worker.close);
    const { inspectProtectedPreclaimContextForTest } = await import("./freshness-pilot-protected-context.mjs");
    joinedPreclaim = async (execution, wrongVersion = false) => inspectProtectedPreclaimContextForTest(pair.nativePreclaim.input, {
      pinnedKeys: worker.key, witnessDependencies: worker.witnessDependencies(wrongVersion), testWindow: pair.nativePreclaim.testWindow,
      readSelection: () => assert.fail("genuine selector pair is required"),
      signedWorkerAdoption: { programme: worker.programme, pinnedKeys: worker.pins, execution },
    });
    firstAdoptionSha256 = worker.publishPacket(await worker.makePacket(pair.nativePreclaim, pair.admission));
    const initial = await joinedPreclaim(first);
    assert.equal(initial.status, "HOLD");
    assert.equal(initial.claimAllowed, false);
    assert.equal(initial.evidence.workerObservation.authenticated, true);
    assert.equal(initial.evidence.workerObservation.witness.authority.authorityEpoch, 1);
    assert.equal(initial.evidence.nativeObservation.registration.recordDenominator, 341);
    await assert.rejects(joinedPreclaim(first, true), /WITNESS_AUTHENTICATION_FAILED/);
  }
  assert.equal(before.selection.authority.authorityEpoch, 1);
  assert.notEqual(before.admissionBytesSha256, before.selection.authorityBytesSha256);
  console.log("C341_CONFINED_SIGNED_FIRST", JSON.stringify({ pointer: before.selection.pointerSha256, epoch: 1, counted: false }));
  const successor = await pair.makeSuccessor();
  await assert.rejects(() => pair.makeSuccessor(), /SUCCESSOR_REFUSED/);
  const publish = (file, record) => {
    const temporary = file + ".TEST-next";
    const fd = fs.openSync(temporary, "wx", 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(record)); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  };
  await successor.applyAdmission();
  await assert.rejects(() => readCurrent341PreclaimPairForTest(first), /NOT_CURRENT|REVOKED/u);
  if (joinedPreclaim) {
    const before = pair.workerPreclaim.counters();
    await assert.rejects(joinedPreclaim(first), /NOT_CURRENT|REVOKED|PAIR_CUSTODY_CHANGED/u);
    assert.equal(pair.workerPreclaim.counters().credentialReads, before.credentialReads);
  }
  publish(before.admissionFile, successor.nextAdmission);
  publish(fixed.authorityFile, successor.nextExecution);
  await assert.rejects(() => selector.cutoverExecutableSelection({ ...fixed, expectedCurrentHash: before.selection.pointerSha256 }),
    /SCOPED_TEST_OPERATION_REFUSED/u);
  successor.publishExecution();
  const second = await renewCurrent341ScopedExecutionForTest(first);
  await assert.rejects(() => selector.cutoverExecutableSelection(fixed), /SCOPED_TEST_OPERATION_REFUSED/u);
  await assert.rejects(() => readCurrent341PreclaimPairForTest(second), /POINTER_CHANGED|AUTHORITY_CHANGED/u);
  const change = await selector.cutoverExecutableSelection({ ...fixed, expectedCurrentHash: before.selection.pointerSha256 });
  assert.equal(change.state, "COMMITTED");
  assert.equal(change.scheduled, false);
  const after = await readCurrent341PreclaimPairForTest(second);
  assert.equal(after.selection.authority.authorityEpoch, 2);
  assert.notEqual(after.admissionBytesSha256, after.selection.authorityBytesSha256);
  assert.equal(after.selection.stage.selectionHash, before.selection.stage.selectionHash);
  assert.equal(sha256(Buffer.from(after.selection.pointer.previousBase64, "base64")), before.selection.pointerSha256);
  await assert.rejects(() => readCurrent341PreclaimPairForTest(first), /EXECUTION_CAPABILITY_REQUIRED/u);
  await assert.rejects(() => selector.cutoverExecutableSelection({ ...fixed, expectedCurrentHash: before.selection.pointerSha256 }),
    /SCOPED_TEST_OPERATION_REFUSED/u);
  assert.deepEqual(fs.readFileSync(pair.policy.ledgerPath), pair.prefix);
  assert.equal(after.selection.executionAuthority, false);
  assert.equal(after.selection.claimAllowed, false);
  if (joinedPreclaim) {
    const worker = pair.workerPreclaim;
    const before = worker.counters();
    await assert.rejects(joinedPreclaim(second), /WORKER_LOCAL_BINDING_MISMATCH/);
    assert.equal(worker.counters().credentialReads, before.credentialReads);
    const adopted = worker.publishPacket(await worker.makePacket(pair.nativePreclaim, successor.nextAdmission));
    assert.notEqual(firstAdoptionSha256, adopted);
    const observed = await joinedPreclaim(second);
    assert.equal(observed.status, "HOLD");
    assert.equal(observed.executionAuthority, false);
    assert.equal(observed.claimAllowed, false);
    assert.equal(observed.launchAllowed, false);
    assert.equal(observed.evidence.workerObservation.witness.authority.authorityEpoch, 2);
    assert.equal(observed.evidence.workerObservation.witness.floor.controlHash, successor.admissionControlHash);
    assert.equal(observed.evidence.nativeObservation.registration.recordDenominator, 341);
    assert.deepEqual(worker.counters(), { issuances: 1, controls: 1, credentialReads: 3, witnessReads: 3 });
    t.diagnostic("C341_CONNECTED_FINITE_TEST_PRECLAIM " + JSON.stringify({
      runtime: observed.evidence.workerObservation.witness.runtimeVersion,
      nativeRelease: observed.evidence.nativeObservation.registration.releaseId,
      authorityHash: observed.evidence.workerObservation.witness.authority.unsignedAuthorityHash,
      firstAdoptionSha256, successorAdoptionSha256: adopted, stockLedgerStarts: 1618, startsAdded: 0, counted: false,
    }));
  }
  console.log("C341_CONFINED_SIGNED_CUTOVER", JSON.stringify({ first: before.selection.pointerSha256,
    successor: after.selection.pointerSha256, executionControl: successor.executionControlHash,
    admissionControl: successor.admissionControlHash, counted: false }));
});
