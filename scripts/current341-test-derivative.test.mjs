// Portable refusals and optional mounted authentic derivative/stage qualification; no live authority.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, it } from "vitest";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { createExactTuple } from "./freshness-exact-tuple.mjs";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { buildDisposableContract, buildDisposableSelector } from "./disposable-governed-tuple.mjs";
import { bootstrapScopedQualification, stageScopedQualification, verifiedScopedQualification, issueCurrent341ScopedExecution, resolveCurrent341ScopedExecution } from "./test-helpers/scoped-qualification-bootstrap.mjs";
import { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative, current341TestDerivativeBinding,
  CURRENT341_TEST_BASIS } from "./test-helpers/current341-test-derivative.mjs";
import { requireReconciledOperationalPreparation } from "./option-b-protected-selection.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";

import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { signingMaterial, makePolicy, makeAuthority } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { signTestStandingPolicy } from "./test-helpers/a6-standing-test-signer.mjs";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, runScopedOccurrence } from "./freshness-scoped-occurrence.mjs";
import { admitAuthenticatedScopedOccurrence } from "./freshness-scoped-admission.mjs";
const gateMode = process.env.CURRENT341_SCOPED_GATE_TEST === "1";
let gateOwner, gateMaterial, gateExecution, gatePair, gateToken, gateFacade;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Q = process.env.CURRENT341_TEST_EVIDENCE_ROOT, applicationRoot = process.env.CURRENT341_TEST_APPLICATION_ROOT;
const priorRuntime = process.env.CURRENT341_TEST_PRIOR_RUNTIME;
const mounted = Boolean(Q && applicationRoot && priorRuntime), mountedIt = it.runIf(mounted);
let root, options, result, selector, capability, stage, bootstrapPins;
const ownedGenerated = [], basisBefore = [];
beforeAll(async () => {
  if (!mounted) return;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-"))); fs.chmodSync(root, 0o700);
  const head = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const exactTuple = createExactTuple({ applicationRoot, implementationRoot: ROOT,
    applicationCommit: CURRENT341_TEST_BASIS.commit, implementationCommit: head });
  const ledgerSeed = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  fs.writeFileSync(path.join(root, "full884-seed.jsonl"), ledgerSeed, { flag: "wx", mode: 0o400 });
  fs.writeFileSync(path.join(root, "shared-acquisition-ledger.jsonl"), ledgerSeed, { flag: "wx", mode: 0o600 });
  fs.mkdirSync(path.join(root, "runtime-output"), { mode: 0o700 });
  const output = path.join(root, "runtime-output", "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple, applicationRoot,
    nodeModules: path.join(ROOT, "node_modules") });
  options = { applicationRoot, implementationRoot: ROOT, candidateRoot: path.join(output, "runtime"), exactTuple,
    basisManifestFile: path.join(Q, "current341-reconciled-c701", "manifest.json"),
    basisTupleFile: path.join(Q, "current341-reconciled-c701", "local-maintenance-inputs.json"), root,
    at: new Date(Date.now() - 1000).toISOString() };
  basisBefore.push(fs.readFileSync(options.basisManifestFile), fs.readFileSync(options.basisTupleFile));
  result = await buildCurrent341TestDerivative(options);
  if (gateMode) {
    gateMaterial = { admission: await signingMaterial(), execution: await signingMaterial() };
    gateOwner = { admissionKeys: { "catalog-p256-2026-07-30": gateMaterial.admission.appPublicKeySpki },
      executionKeyId: "test-scoped-gate", executionPublicKey: gateMaterial.execution.appPublicKeySpki,
      offlineTransport: { bodies: Object.fromEntries(result.manifest.sourceGroups.map(row => [row.sourceUrl, "TEST gate body; never transported"])),
        log: path.join(root, "scoped-dispatches.jsonl") }, owner: "scoped-test-owner", ownerEpoch: 1,
      cohort: result.manifest.selectedRecords.map(row => row.recordId).sort() };
  }
}, 120000);
afterAll(() => {
  for (const file of ownedGenerated) fs.rmSync(file);
  if (root) {
    // Stage sealing makes directories readonly; restore only this exclusively owned TEST tree before removal.
    const unseal = directory => {
      fs.chmodSync(directory, 0o700);
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) unseal(file);
        else if (!entry.isSymbolicLink()) fs.chmodSync(file, 0o600);
      }
    };
    unseal(root); fs.rmSync(root, { recursive: true, force: true });
  }
});
it.each(["grant", "clock", "authority", "qualification", "ledgerPath", "builder", "deliveryTarget", "runtimeRootHash"])(
  "caller %s option refuses before any basis or ledger I/O", async field => {
    await assert.rejects(buildCurrent341TestDerivative({ applicationRoot: "/untrusted", implementationRoot: ROOT,
      candidateRoot: "/untrusted", basisManifestFile: "/untrusted", basisTupleFile: "/untrusted", root: "/untrusted",
      at: "", exactTuple: {}, [field]: true }), /EXACT_OPTIONS_REQUIRED/);
  });
it.each([{}, { type: "current341-inactive-test-capability" }, { evidence: { operationalAuthorization: false } }])(
  "self-declared capability never selects TEST generation", forged => {
    assert.throws(() => current341TestDerivativeBinding(forged), /AUTHENTICATED_TEST_CAPABILITY_REQUIRED/);
    assert.throws(() => buildDisposableSelector({ source: "/not-opened", rootHash: "a".repeat(64),
      manifestDigest: "b".repeat(64), current341TestCapability: forged }), /AUTHENTICATED_TEST_CAPABILITY_REQUIRED/);
  });
it("default selector generator retains strict operational successor checks", () => {
  const value = buildDisposableSelector({ source: path.join(ROOT, "scripts/option-b-protected-selection.mjs"),
    rootHash: "a".repeat(64), manifestDigest: "b".repeat(64) });
  assert.match(value.content, /requireReconciledOperationalPreparation\(manifest\)/);
  assert.match(value.content, /await validateSuccessorPilotManifest\(manifest\)/);
  assert.doesNotMatch(value.content, /validateGeneratedCurrent341TestDerivative/);
});
mountedIt("authenticates current341 c701 and new runtime while preserving builder/evidence/expired provenance and full884", () => {
  const m = result.manifest, original = JSON.parse(basisBefore[0]);
  assert.equal(m.preparationQualification.builder, original.preparationQualification.builder);
  assert.equal(m.preparedAt, original.preparedAt); assert.deepEqual(m.selectedRecords, original.selectedRecords);
  assert.deepEqual(m.sourceGroups, original.sourceGroups); assert.equal(m.policy.globalRecordDenominator, 341);
  assert.equal(m.selectedRecords.length, 2); assert.equal(m.operationallyReady, false);
  assert.equal(m.deliveryTarget, "OFFLINE_QUALIFICATION_ONLY"); assert.equal(m.accounting.grantedStarts, 0);
  assert.equal(m.testDerivation.authorizedStarts, 0); assert.equal(m.testDerivation.executionAdmission, "NOT_QUALIFIED");
  assert.deepEqual(m.testDerivation.basis.originalAccounting, original.accounting);
  assert.deepEqual(m.testDerivation.basis.originalInputs, original.inputs);
  assert.deepEqual(m.accounting.capacityBinding, original.accounting.capacityBinding);
  assert.equal(m.accounting.capacityStatus, "EXPIRED"); assert.match(m.accounting.capacity.grantId, /^TEST-/);
  assert.equal(m.accounting.baselineStarts, 884); assert.equal(m.accounting.capacity.reservationStarts, 103);
  assert.equal(m.inputs.executableWatcherPatchSha256.length, 64); assert.equal(m.inputs.boundedWatcherPatchSha256.length, 64);
  assert.deepEqual(m.applicationSnapshot.overlayFiles, {});
  assert.equal(m.localMaintenanceTuple.digest, options.exactTuple.digest);
  assert.equal(options.exactTuple.application.commit, CURRENT341_TEST_BASIS.commit);
  assert.notEqual(options.exactTuple.implementation.commit, CURRENT341_TEST_BASIS.commit);
  assert.throws(() => requireReconciledOperationalPreparation(m), /SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
});
mountedIt.each(["authority", "capacity", "evidence-date", "builder", "roster", "adapter", "patch", "baseline", "overlay", "tuple"])(
  "complete reconstruction refuses self-consistent %s derivative tamper", async fault => {
    const changed = structuredClone(result.manifest);
    if (fault === "authority") changed.testDerivation.authorizedStarts = 1;
    if (fault === "capacity") changed.accounting.capacity.globalCeiling = 1300;
    if (fault === "evidence-date") changed.selectedRecords[0].currentSemanticEvidence.observedAt = new Date().toISOString();
    if (fault === "builder") changed.preparationQualification.builder = "option-b-pilot-package-successor/v1";
    if (fault === "roster") changed.selectedRecords[0].recordId = "rewards-card:invented";
    if (fault === "adapter") changed.selectedRecords[0].adapterContractHash = "0".repeat(64);
    if (fault === "patch") changed.inputs.executableWatcherPatchSha256 = "0".repeat(64);
    if (fault === "baseline") changed.accounting.baselineStarts = 870;
    if (fault === "overlay") changed.applicationSnapshot.overlayFiles["src/fake.js"] = "0".repeat(64);
    if (fault === "tuple") changed.localMaintenanceTuple.digest = "0".repeat(64);
    const { manifestDigest: _old, ...body } = changed;
    const bytes = Buffer.from(JSON.stringify({ ...body, manifestDigest: sha256Canonical(body) }, null, 2) + "\n");
    await assert.rejects(authenticateCurrent341TestDerivative(bytes, options), /COMPLETE_RECONSTRUCTION_REQUIRED/);
  }, 60000);
mountedIt("repaired basis digest cannot replace accepted bytes or ledger continuity", async () => {
  const badBasis = path.join(root, "fake-basis.json"), body = JSON.parse(basisBefore[0]); body.accounting.grantedStarts = 1;
  fs.writeFileSync(badBasis, JSON.stringify(body), { mode: 0o600 });
  await assert.rejects(buildCurrent341TestDerivative({ ...options, basisManifestFile: badBasis }), /ACCEPTED_BASIS_BYTES_REQUIRED/);
  const ledger = path.join(root, "shared-acquisition-ledger.jsonl"), before = fs.readFileSync(ledger);
  fs.writeFileSync(ledger, before.subarray(0, -1));
  try { await assert.rejects(buildCurrent341TestDerivative(options), /FULL884_PREFIX_REQUIRED/); }
  finally { fs.writeFileSync(ledger, before); }
});
mountedIt("generated selector/bootstrap reconstructs and stages an inert disabled exact-two candidate", async () => {
  const derivativeCapability = await authenticateCurrent341TestDerivative(result.bytes, options);
  selector = buildDisposableSelector({ source: path.join(ROOT, "scripts/option-b-protected-selection.mjs"),
    rootHash: result.manifest.testDerivation.runtimeRootHash, manifestDigest: result.manifest.manifestDigest,
    exactTuple: options.exactTuple, current341TestCapability: derivativeCapability,
    current341ScopedTestProfile: gateMode ? "OPAQUE_POSTSTAGE_GATE_ONLY" : null });
  const contract = buildDisposableContract({ source: path.join(ROOT, "scripts/option-b-installation-contract.mjs"),
    rootHash: result.manifest.testDerivation.runtimeRootHash, exactTuple: options.exactTuple,
    manifestDigest: result.manifest.manifestDigest });
  for (const [name, text] of [["scripts/disposable-option-b-protected-selection.mjs", selector.content],
    ["scripts/disposable-option-b-installation-contract.mjs", contract.content]]) {
    const file = path.join(ROOT, name); assert.equal(fs.existsSync(file), false);
    scanGeneratedContent(name, text); fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 }); ownedGenerated.push(file);
  }
  const manifestFile = path.join(root, "manifest.json"); fs.writeFileSync(manifestFile, result.bytes, { mode: 0o600 });
  bootstrapPins = { implementationRoot: ROOT, applicationRoot, candidateRoot: options.candidateRoot,
    runtimeRootHash: result.manifest.testDerivation.runtimeRootHash, manifestDigest: result.manifest.manifestDigest,
    manifestFile, exactTuple: options.exactTuple, current341Test: { basisManifestFile: options.basisManifestFile,
      basisTupleFile: options.basisTupleFile, root, at: options.at }, ...(gateMode ? { scopedTestOwner: gateOwner } : {}) };
  capability = await bootstrapScopedQualification(bootstrapPins);
  stage = await stageScopedQualification(capability, { output: path.join(root, "inactive-stage"), priorRuntime,
    fullPlist: path.join(ROOT, "scripts/test-fixtures/qualified-full.plist") });
  assert.equal(stage.scheduled, false); assert.equal(stage.config.Disabled, true); assert.equal(stage.manifestDigest, result.manifest.manifestDigest);
  assert.equal(fs.existsSync(path.join(root, "current.json")), false);
  assert.deepEqual(fs.readFileSync(path.join(root, "shared-acquisition-ledger.jsonl")),
    fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl")));
  console.log("CURRENT341_TEST_STAGE " + JSON.stringify({ implementationCommit: options.exactTuple.implementation.commit,
    applicationCommit: CURRENT341_TEST_BASIS.commit, tupleDigest: options.exactTuple.digest, manifestDigest: stage.manifestDigest,
    runtimeRootHash: stage.candidate.rootHash, selected: 2, denominator: 341, originalStarts: 884,
    scheduled: false, authorizedStarts: 0, operationalAuthorization: false, executionAdmission: "NOT_QUALIFIED" }));
}, 120000);
mountedIt("all generated pointer/execution/recovery entrypoints refuse before opening root or authority", async () => {
  const { selector: module } = await verifiedScopedQualification(capability);
  for (const name of ["cutoverExecutableSelection", "rollbackExecutableSelection", "recoverExecutableSelection",
    "reconcileExecutableSelection", "supervisedExecutableSelection"]) {
    await assert.rejects(module[name]("/never-open-this"), /CURRENT341_TEST_EXECUTION_NOT_QUALIFIED|SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED/);
  }
  await assert.rejects(stageScopedQualification(capability, { output: "/never-write-this/stage" }), /TEST_STAGE_PATH_REFUSED/);
  await assert.rejects(stageScopedQualification(capability, { output: path.join(root, "other"), manifestFile: "/never-open-this" }),
    /SCOPED_QUALIFICATION_STAGE_SUBSTITUTED/);
}, 120000);
mountedIt("generated selector drift refuses before import, and basis/ledger still equal original bytes", async () => {
  const file = path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs"), before = fs.readFileSync(file);
  fs.appendFileSync(file, "\n// TEST drift\n");
  try { await assert.rejects(bootstrapScopedQualification(bootstrapPins), /SCOPED_QUALIFICATION_SELECTOR_CHANGED/); }
  finally { fs.writeFileSync(file, before); }
  assert.deepEqual(fs.readFileSync(options.basisManifestFile), basisBefore[0]);
  assert.deepEqual(fs.readFileSync(options.basisTupleFile), basisBefore[1]);
  assert.equal(sha256Bytes(fs.readFileSync(path.join(root, "shared-acquisition-ledger.jsonl"))),
    result.manifest.accounting.baselineLedgerHash);
}, 120000);

mountedIt("later registration/anchor/scoped TEST appends preserve complete derivative identity, stage validation and authority holds", async () => {
  const ledger = result.data.descriptor.ledgerPath, seed = fs.readFileSync(path.join(root, "full884-seed.jsonl"));
  const attempt = "a".repeat(32);
  const phases = [
    { campaign: "pilot-real-page-registration-" + attempt, transport: "accounted:" + attempt + ":1" },
    { campaign: "pilot-record-anchor-capture", transport: "https.request" },
    { campaign: "approved-option-b-two-record-pilot-20260929-group-0", transport: "watcher-pinned-https:" + "a".repeat(64) },
  ];
  for (const [index, phase] of phases.entries()) {
    // Closed TEST rows only: these are fixture mutations, not network/source evidence or genuine admission starts.
    const row = { type: "START", at: new Date().toISOString(), host: "www.onepay.com", ...phase };
    fs.appendFileSync(ledger, JSON.stringify(row) + "\n");
    const before = fs.readFileSync(ledger), rebuilt = await buildCurrent341TestDerivative(options);
    assert.deepEqual(rebuilt.bytes, result.bytes); assert.deepEqual(rebuilt.data, result.data);
    assert.deepEqual(fs.readFileSync(ledger), before);
    assert.deepEqual(before.subarray(0, seed.length), seed);
    assert.equal(before.toString("utf8").trim().split("\n").length, 885 + index);
    const authenticated = await authenticateCurrent341TestDerivative(result.bytes, options);
    assert.equal(current341TestDerivativeBinding(authenticated).manifestDigest, stage.manifestDigest);
    const { selector: verified } = await verifiedScopedQualification(capability);
    assert.equal((await verified.verifyExecutableSelection(path.join(root, "inactive-stage"))).manifestDigest, stage.manifestDigest);
    assert.equal(authenticated.operationalAuthorization, false); assert.equal(authenticated.authorizedStarts, 0);
    assert.equal(authenticated.executionAdmission, "NOT_QUALIFIED");
  }
  assert.equal(fs.statSync(path.join(root, "full884-seed.jsonl")).mode & 0o777, 0o400);
  console.log("CURRENT341_TEST_CONTINUITY " + JSON.stringify({ implementationCommit: options.exactTuple.implementation.commit,
    baselineStarts: 884, fixtureStarts: 887, manifestDigest: result.manifest.manifestDigest, ledgerReset: false,
    operationalAuthorization: false, authorizedStarts: 0, counted: false }));
}, 120000);
mountedIt.each(["missing-seed", "writable-seed", "unknown-phase", "unknown-host", "future-time", "over913"])(
  "later %s corruption refuses complete authentication and leaves the tested bytes untouched", async fault => {
    const seedPath = path.join(root, "full884-seed.jsonl"), ledger = result.data.descriptor.ledgerPath;
    const seed = fs.readFileSync(seedPath), before = fs.readFileSync(ledger);
    const row = { type: "START", at: new Date().toISOString(), host: "www.onepay.com",
      campaign: "pilot-record-anchor-capture", transport: "https.request" };
    if (fault === "missing-seed") fs.rmSync(seedPath);
    if (fault === "writable-seed") fs.chmodSync(seedPath, 0o600);
    if (fault === "unknown-phase") row.campaign = "unrepresented";
    if (fault === "unknown-host") row.host = "evil.example";
    if (fault === "future-time") row.at = new Date(Date.now() + 60000).toISOString();
    if (["unknown-phase", "unknown-host", "future-time"].includes(fault)) fs.appendFileSync(ledger, JSON.stringify(row) + "\n");
    if (fault === "over913") fs.appendFileSync(ledger, Array.from({ length: 27 }, () => JSON.stringify(row) + "\n").join(""));
    const invalid = fs.readFileSync(ledger);
    try {
      await assert.rejects(authenticateCurrent341TestDerivative(result.bytes, options), /ENOENT|PRIVATE_FILE_REQUIRED|UNREPRESENTED_TEST_PHASE|APPEND_SHAPE_OR_HOST_INVALID|APPEND_TIME_INVALID|OPERATING_CEILING_EXCEEDED/);
      assert.deepEqual(fs.readFileSync(ledger), invalid);
    } finally {
      // Restore only this deliberately corrupted fixture; the three accepted TEST suffix rows remain intact.
      if (fault === "missing-seed") fs.writeFileSync(seedPath, seed, { flag: "wx", mode: 0o400 });
      if (fault === "writable-seed") fs.chmodSync(seedPath, 0o400);
      fs.writeFileSync(ledger, before);
    }
  }, 60000);

it("scoped gate rejects forged/serialized tokens before caller hooks or path I/O", async () => {
  let hooks = 0;
  const input = new Proxy({}, { get: () => { hooks++; throw new Error("hook"); } });
  for (const token of [{}, Object.freeze({}), { evidence: { selectionHash: "a".repeat(64) } }, null]) {
    await assert.rejects(issueCurrent341ScopedExecution(token), /SCOPED_TEST_BOOTSTRAP_REQUIRED/);
    await assert.rejects(resolveCurrent341ScopedExecution(token, "supervised", input), /SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED/);
  }
  assert.equal(hooks, 0);
});
it("bootstrap rejects accessor and proxy owner pins without invoking hooks", async () => {
  let hooks = 0;
  const accessor = Object.defineProperty({}, "implementationRoot", { get: () => { hooks++; return "/never-read"; } });
  const proxy = new Proxy({}, { ownKeys: () => { hooks++; return []; } });
  await assert.rejects(bootstrapScopedQualification(accessor), /OWN_DATA_REQUIRED/);
  await assert.rejects(bootstrapScopedQualification(proxy), /OWN_DATA_REQUIRED/);
  assert.equal(hooks, 0);
});
const gateIt = it.runIf(mounted && gateMode);
gateIt("scoped gate signs original post-stage pair and qualifies private pointer only", async () => {
  for (const name of ["protected-selector", "maintenance", "scoped-admission-state", "scoped-execution-state"])
    fs.mkdirSync(path.join(root, name), { mode: 0o700 });
  const now = new Date(), capacity = result.data.descriptor.testCapacity, scope = a6PilotScopeNameForRecords(gateOwner.cohort);
  const prefix = fs.readFileSync(capacity.ledgerPath), consumed = prefix.toString("utf8").trim().split("\n").length;
  const bindingHash = "4".repeat(64), releaseBinding = path.join(root, "gate-binding.json"), releaseBundle = path.join(root, "gate-bundle");
  fs.mkdirSync(releaseBundle, { mode: 0o700 }); fs.writeFileSync(releaseBinding, "{}\n", { mode: 0o600 });
  const allocation = { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "test-gate-allocation",
    appSnapshotCommit: CURRENT341_TEST_BASIS.commit, manifestDigest: stage.manifestDigest, runtimeRootHash: stage.candidate.rootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(result.manifest.sourceGroups), releaseBindingHash: bindingHash,
    ledgerPath: capacity.ledgerPath, ledgerPrefixSha256: sha256Bytes(prefix), ledgerPrefixRecords: consumed, ledgerPrefixStarts: consumed,
    globalConsumedStarts: consumed, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], futurePilotStarts: 4, futureGroupStarts: [2, 2],
    choiceARemainingStarts: 1250 - consumed - capacity.programmeStarts - 31, reserveStarts: 31, globalCeiling: 1250, capacity };
  const policy = await makePolicy(gateMaterial.admission, { standingPolicy: { pending: true }, now });
  Object.assign(policy, { scope, appSnapshotCommit: allocation.appSnapshotCommit, manifestDigest: allocation.manifestDigest,
    runtimeRootHash: allocation.runtimeRootHash, selectionHash: allocation.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash,
    releaseBindingHash: bindingHash, ledgerPath: capacity.ledgerPath, stateRoot: path.join(root, "scoped-admission-state"),
    releaseBundle, releaseBinding, allocation, budget: { baselineStarts: consumed, choiceARemainingStarts: allocation.choiceARemainingStarts,
      globalCeiling: 1250, pilotMaxStarts: 4, sourceGroupMaxStarts: 2, reserveStarts: 31 } });
  const validFrom = new Date(Math.max(now.getTime() - 100, Date.parse(capacity.effectiveFrom))).toISOString();
  const validUntil = new Date(Math.min(now.getTime() + 600000, Date.parse(capacity.expiresAt))).toISOString();
  const previousRuntime = process.env.OPTION_B_CANDIDATE_ROOT;
  process.env.OPTION_B_CANDIDATE_ROOT = path.join(stage.directory, "runtime");
  let role;
  try {
    const { createOfflineRoleAuthority } = await import("./test-helpers/bounded-offline.mjs");
    role = await createOfflineRoleAuthority(root, { ...allocation, scope, lifecycleId: "a6-" + bindingHash,
      authorityId: "a6-" + bindingHash + "-e1", authorityEpoch: 1, releaseBundle, releaseBinding, validFrom, validUntil });
  } finally {
    if (previousRuntime === undefined) delete process.env.OPTION_B_CANDIDATE_ROOT;
    else process.env.OPTION_B_CANDIDATE_ROOT = previousRuntime;
  }
  policy.roles = { ...policy.roles, ...role.roles };
  policy.roleKeys = Object.fromEntries(Object.entries(role.standingRoleKeys).map(([name, key]) =>
    [name, { credentialId: key.credentialId, principalId: key.principalId, publicKeySpkiBase64: key.publicKeySpkiBase64,
      trustStoreSha256: role.trustStoreCanonicalHash, validFrom: key.validFrom, validUntil: key.validUntil }]));
  policy.watcherEnvironment = { ...policy.watcherEnvironment, CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: role.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: role.trustStoreCanonicalHash };
  policy.standingPolicy = await signTestStandingPolicy(policy, { owner: gateOwner.owner, now, windowStart: validFrom, windowEnd: validUntil });
  const unsigned = await makeAuthority(gateMaterial.admission, policy, now);
  Object.assign(unsigned, { validFrom, validUntil, policyHash: await a6IssuancePolicyHash(policy),
    roleAuthorizations: role.roleAuthorizations, revocationAuthorization: role.revocationAuthorization });
  const admission = await signCatalogEnvelope(unsigned, { keyId: "catalog-p256-2026-07-30", privateKeyPkcs8: gateMaterial.admission.appPrivateKeyPkcs8 });
  gateExecution = await signCatalogEnvelope({ ...unsigned, mode: "OFFLINE_QUALIFICATION", stateRoot: path.join(root, "scoped-execution-state"),
    roles: { ...unsigned.roles, appSignerKeyId: gateOwner.executionKeyId }, offlineTransport: gateOwner.offlineTransport,
    qualificationPublicKey: gateOwner.executionPublicKey }, { keyId: gateOwner.executionKeyId, privateKeyPkcs8: gateMaterial.execution.appPrivateKeyPkcs8 });
  for (const [file, value] of [["scoped-admission.json", admission], ["scoped-execution.json", gateExecution], ["scoped-policy.json", policy]])
    fs.writeFileSync(path.join(root, file), JSON.stringify(value), { mode: 0o600, flag: "wx" });
  for (const authority of [admission, gateExecution]) await initializeA6AuthorityRevocationFloor({
    root: path.join(authority.stateRoot, "a6-authority-revocations"), authority });
  initializeCalendar(path.join(root, "maintenance"), { owner: gateOwner.owner, now: now.toISOString() });
  initializeScopedOccurrenceState(path.join(root, "maintenance"), { owner: gateOwner.owner, now: now.toISOString() });
  const file = path.join(root, "scoped-execution.json"), before = fs.readFileSync(file);
  const wrong = await signCatalogEnvelope({ ...gateExecution, selectionHash: "e".repeat(64) },
    { keyId: gateOwner.executionKeyId, privateKeyPkcs8: gateMaterial.execution.appPrivateKeyPkcs8 });
  fs.writeFileSync(file, JSON.stringify(wrong));
  const bad = await bootstrapScopedQualification(bootstrapPins);
  try { await assert.rejects(issueCurrent341ScopedExecution(bad), /STAGE_PAIR_MISMATCH/); }
  finally { fs.writeFileSync(file, before); }
  gateToken = await issueCurrent341ScopedExecution(capability);
  await assert.rejects(issueCurrent341ScopedExecution(capability), /BOOTSTRAP_REQUIRED/);
  gateFacade = (await verifiedScopedQualification(capability)).selector;
  const pointer = await gateFacade.cutoverExecutableSelection({ root: path.join(root, "protected-selector"), stageDirectory: stage.directory,
    authorityFile: file, expectedCurrentHash: null });
  assert.equal(pointer.state, "COMMITTED"); assert.equal(pointer.scheduled, false);
  gatePair = { admissionCanonicalHash: await a6UnsignedAuthorityHash(admission), executionCanonicalHash: await a6UnsignedAuthorityHash(gateExecution),
    executionBytesHash: sha256Bytes(before) };
  assert.equal(fs.existsSync(gateOwner.offlineTransport.log), false);
  assert.deepEqual(fs.readFileSync(capacity.ledgerPath), prefix);
}, 120000);
gateIt("scoped gate rechecks pair floor prefix and input integrity before any child", async () => {
  const fixed = { root: path.join(root, "protected-selector"), stageDirectory: stage.directory,
    authorityFile: path.join(root, "scoped-execution.json"), expectedCurrentHash: null };
  let hooks = 0;
  const accessor = Object.defineProperty({}, "root", { get: () => { hooks++; return fixed.root; } });
  await assert.rejects(resolveCurrent341ScopedExecution(gateToken, "cutover", [accessor]), /OWN_DATA_REQUIRED/);
  await assert.rejects(resolveCurrent341ScopedExecution(gateToken, "cutover", [new Proxy(fixed, {})]), /OWN_DATA_REQUIRED/);
  assert.equal(hooks, 0);
  for (const key of ["root", "stageDirectory", "authorityFile"]) await assert.rejects(
    resolveCurrent341ScopedExecution(gateToken, "cutover", [{ ...fixed, [key]: "/never-open" }]), /OPERATION_REFUSED/);
  for (const filename of ["scoped-execution.json", "shared-acquisition-ledger.jsonl"]) {
    const file = path.join(root, filename), before = fs.readFileSync(file);
    fs.writeFileSync(file, filename.endsWith(".jsonl") ? before.subarray(0, -1) : "{}");
    try { await assert.rejects(resolveCurrent341ScopedExecution(gateToken, "cutover", [fixed])); }
    finally { fs.writeFileSync(file, before); }
  }
  const floor = path.join(root, "scoped-execution-state/a6-authority-revocations/genesis.json"), beforeFloor = fs.readFileSync(floor);
  fs.writeFileSync(floor, "{}");
  try { await assert.rejects(resolveCurrent341ScopedExecution(gateToken, "cutover", [fixed]), /GENESIS_INVALID/); }
  finally { fs.writeFileSync(floor, beforeFloor); }
  const duplicate = await import(pathToFileURL(path.join(ROOT, "scripts/test-helpers/scoped-qualification-bootstrap.mjs")).href + "?duplicate-gate");
  await assert.rejects(duplicate.issueCurrent341ScopedExecution(capability), /BOOTSTRAP_REQUIRED/);
  await assert.rejects(duplicate.bootstrapScopedQualification(bootstrapPins), /CANONICAL_HELPER_REQUIRED/);
  assert.equal(fs.existsSync(gateOwner.offlineTransport.log), false);
}, 120000);
gateIt("scoped gate authenticates durable original claim and reserves once before awaits; never executes", async () => {
  const now = new Date().toISOString(), file = path.join(root, "scoped-admission.json"), admission = JSON.parse(fs.readFileSync(file)),
    policy = JSON.parse(fs.readFileSync(path.join(root, "scoped-policy.json")));
  const assignment = { selectionHash: stage.selectionHash, cohort: gateOwner.cohort, stageRoot: path.join(root, "protected-selector") };
  const admitted = await admitAuthenticatedScopedOccurrence({ assignment, owner: gateOwner.owner, ownerEpoch: 1, now,
    trusted: { authority: admission, policy, pinnedKeys: gateOwner.admissionKeys,
      floorRoot: path.join(admission.stateRoot, "a6-authority-revocations"), cohort: gateOwner.cohort } });
  let originalClaim, release, pending;
  const reached = new Promise(resolve => {
    pending = runScopedOccurrence({ root: path.join(root, "maintenance"), owner: gateOwner.owner, epoch: 1, now,
      assignment, authority: admitted.authority, admissionAuthorityHash: admitted.authorityHash, authorityEvidence: gatePair,
      execute: async (_root, claim) => { originalClaim = claim; resolve(); await new Promise(done => { release = done; });
        throw new Error("SCOPED_TEST_CHILD_BOUNDARY_NOT_QUALIFIED"); }, report: async () => {} });
  });
  await reached;
  try {
    const call = claim => gateFacade.supervisedExecutableSelection(assignment.stageRoot, { claim, authorityHash: gatePair.executionCanonicalHash });
    for (const changed of [{ ...originalClaim, claimToken: "foreign-token" }, { ...originalClaim, owner: "foreign-owner" },
      { ...originalClaim, ownerEpoch: 2 }, { ...originalClaim, selectionHash: "f".repeat(64) },
      { ...originalClaim, authorityEvidence: { ...gatePair, executionBytesHash: "f".repeat(64) } }]) {
      await assert.rejects(call(changed), /DURABLE_CLAIM_REQUIRED|AUTHORITY_EVIDENCE_MISMATCH/);
    }
    const stateFile = path.join(root, "maintenance/scoped-occurrences.json"), stateBefore = fs.readFileSync(stateFile);
    const mutated = JSON.parse(stateBefore); mutated.rows[0].authority.id = "foreign-id";
    fs.writeFileSync(stateFile, JSON.stringify(mutated));
    try { await assert.rejects(call(originalClaim), /DURABLE_CLAIM_REQUIRED/); }
    finally { fs.writeFileSync(stateFile, stateBefore); }
    const first = call(originalClaim), concurrent = call(originalClaim);
    await assert.rejects(concurrent, /CLAIM_ALREADY_RESERVED/);
    await assert.rejects(first, /SCOPED_TEST_CHILD_BOUNDARY_NOT_QUALIFIED/);
    await assert.rejects(call(originalClaim), /CLAIM_ALREADY_RESERVED/);
  } finally { release(); }
  const ended = await pending;
  assert.equal(ended.status, "FAILED");
  assert.equal(fs.existsSync(gateOwner.offlineTransport.log), false);
  assert.deepEqual(fs.readFileSync(path.join(root, "shared-acquisition-ledger.jsonl")),
    fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl")));
  console.log("CURRENT341_SCOPED_GATE " + JSON.stringify({ selected: 2, denominator: 341, starts: 884,
    childInvocations: 0, durableClaim: true, reservedInvocations: 1, executionQualified: false, operationalAuthorization: false }));
}, 120000);
