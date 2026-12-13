// Read-only protected preclaim observations. Missing production anchors never become authority.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { types } from "node:util";
import { readAnchorRenewalConfiguration, ANCHOR_RENEWAL_CONFIG, RENEWAL_JOURNAL_DIRECTORY, civilDateOf } from "./freshness-pilot-anchor-renewal.mjs";
import { readPilotEnvironmentDescriptor, PILOT_ENVIRONMENT_FILE, trustPolicies } from "./freshness-pilot-environment.mjs";
import { captureExactInputs, verifyExactTuple, EXACT_GENERATED_INPUTS } from "./freshness-exact-tuple.mjs";
import { readExecutableSelectionContext, verifyWindowZeroExecutableSelection } from "./option-b-protected-selection.mjs";
import { readAuthenticatedScopedContext } from "./freshness-scoped-admission.mjs";
import { readPilotDayState } from "./freshness-pilot-day-state.mjs";
import { scopedRunConfiguration } from "./freshness-maintenance-bridge.mjs";
import { inspectPilotReadonlyLogicalState } from "./freshness-pilot-readonly-snapshot.mjs";
import { inspectPilotReadonlySelectedContext, inspectPilotReadonlyRenewalContext } from "./freshness-pilot-readonly-selected-context.mjs";
import { inspectRecordedProspectiveWindow, PROSPECTIVE_WINDOW_LAPSE_SUFFIX,
  readRecordedNativeProgramme } from "./acquisition-prospective-window.mjs";
import { assertC265FiniteAllocationPrefix, inspectC265FinitePilotAccounting } from "./acquisition-prospective-integration.mjs";
import { A6_FINITE_PILOT_DESIGN, a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
import { readCurrent341PreclaimWindowForTest } from "./test-helpers/current341-preclaim-window.mjs";
import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { observeWorkerAuthorityWitness, inspectWorkerAuthorityWitnessForTest } from "./freshness-authority-witness-client.mjs";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import { compiledC341IsolatedTarget } from "../shared/c341IsolatedPilotTarget.js";
import { readC341IsolatedMacContext } from "./freshness-c341-isolated-context.mjs";
import { observeProductionK1Provider, inspectProductionK1ProviderObservationOrigin } from "./freshness-k1-presence.mjs";
import { canonicalCatalogJson, verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";
import { validateUnsignedAuthorityWitness, authorityWitnessReasons } from "../worker/src/routes/catalogControlA6AuthorityWitnessSchema.js";
import { a6AuthorityLifecycleId, a6IssuancePolicyHash, validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { validateA6CaptureStandingPolicy } from "../shared/a6CaptureStandingPolicy.js";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";
import { inspectC341TestProgrammeOrigin, readC341AdoptedProgramme } from "./freshness-k1-pilot-purpose.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const observations = new WeakMap();
const windowZeroStageBases = new WeakMap();
const windowZeroPreflights = new WeakMap();
// The signed packet is external to the exact source closure, avoiding a final-tuple hash cycle.
// Dedicated adoption keys require a separate human decision; Worker signing keys are not adoption keys.
export const PINNED_PRECLAIM_WORKER_ADOPTION_KEYS = Object.freeze({
  "catalystcash-worker-expected-adoption-v1": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfVeytrA3Po39w7TTnCgISclA4AbuiQnDd-i1KPaIgD8PREGgKESdmAabYKyXXRTz2gCYFCc_-KLJKxBSd25E2w",
});
export const PRECLAIM_WORKER_ADOPTION_FILE = "pilot-worker-expected-adoption.json";
export const WINDOW_ZERO_WORKER_ADOPTION_FILE = "pilot-worker-window-zero-expected-adoption.json";
export const PRECLAIM_WORKER_ADOPTION_KEY_ID = "catalystcash-worker-expected-adoption-v1";
const ADOPTION_BINDING_FIELDS = ["renewalRoot", "stateRoot", "selectionRoot", "ownerPrincipalId", "ownerEpoch", "scope",
  "configSha256", "descriptorSha256", "implementationCommit", "implementationInputDigest", "appSnapshotCommit", "applicationInputDigest"];
const WORKER_EXPECTED_FIELDS = ["runtimeVersion", "publicCatalogCanonicalHash", "recordControl", "selection", "authority", "floor", "policyBindings"];
function adoptionTime(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString() !== value) fail("WORKER_ADOPTION_TIME_INVALID");
  return Date.parse(value);
}
function adoptionBindings(value) {
  value = snapshot(value);
  if (!exact(value, ADOPTION_BINDING_FIELDS) || value.scope !== SCOPE
    || typeof value.ownerPrincipalId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.ownerPrincipalId)
    || !Number.isSafeInteger(value.ownerEpoch) || value.ownerEpoch < 1 || value.ownerEpoch > 2147483647)
    fail("WORKER_ADOPTION_BINDING_INVALID");
  for (const field of ["renewalRoot", "stateRoot", "selectionRoot"])
    if (typeof value[field] !== "string" || !path.isAbsolute(value[field]) || path.resolve(value[field]) !== value[field])
      fail("WORKER_ADOPTION_BINDING_INVALID");
  for (const field of ["configSha256", "descriptorSha256", "implementationInputDigest", "applicationInputDigest"])
    if (typeof value[field] !== "string" || !/^[a-f0-9]{64}$/.test(value[field])) fail("WORKER_ADOPTION_BINDING_INVALID");
  for (const field of ["implementationCommit", "appSnapshotCommit"])
    if (typeof value[field] !== "string" || !/^[a-f0-9]{40}$/.test(value[field])) fail("WORKER_ADOPTION_BINDING_INVALID");
  return value;
}
function validateWorkerAdoption(packet, bindings, now, windowZero = false, c341 = null) {
  const fields = ["schemaVersion", "type", "adoptedAt", "expiresAt", "bindings", "expected", "review", "signature"];
  const type = windowZero ? "pilot-worker-window-zero-expected-adoption" : "pilot-worker-expected-adoption";
  const successor = packet?.schemaVersion === 2;
  if (successor) fields.push("successorOf");
  if (c341) fields.push("c341Release");
  if (!exact(packet, fields) || ![1, 2].includes(packet.schemaVersion) || packet.type !== type || windowZero && successor
    || !same(adoptionBindings(packet.bindings), bindings) || !exact(packet.expected, WORKER_EXPECTED_FIELDS)
    || !exact(packet.review, ["independentReviewSha256", "humanDecisionSha256"])
    || Object.values(packet.review).some(value => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    || !exact(packet.signature, ["algorithm", "keyId", "value"])
    || packet.signature.algorithm !== "ECDSA-P256-SHA256" || packet.signature.keyId !== PRECLAIM_WORKER_ADOPTION_KEY_ID)
    fail("WORKER_ADOPTION_PACKET_INVALID");
  if (successor && (!exact(packet.successorOf, ["predecessorPacketSha256", "presenceAttemptSha256"])
    || Object.values(packet.successorOf).some(value => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))))
    fail("WORKER_ADOPTION_SUCCESSOR_INVALID");
  const isolated = c341?.descriptor?.schemaVersion === 2 ? compiledC341IsolatedTarget() : null;
  if (c341?.descriptor?.schemaVersion === 2 && (!isolated
    || c341.descriptor.core.isolatedTargetDigest !== isolated.targetDigest)) fail("WORKER_ADOPTION_C341_RELEASE_MISMATCH");
  if (c341) {
    const release = packet.c341Release;
    if (!exact(release, ["purposeCoreId", "descriptorSha256", "assignmentSha256", "moduleSha256", "bindingsSha256",
      "releaseReadbackSha256", "rollbackTargetSha256", "runtimeVersionId", ...(isolated ? ["targetDigest"] : [])])
      || (isolated && release.targetDigest !== isolated.targetDigest)
      || release.purposeCoreId !== c341.descriptor.purposeCoreId || release.descriptorSha256 !== c341.descriptorSha256
      || release.runtimeVersionId !== packet.expected.runtimeVersion?.id
      || ["assignmentSha256", "moduleSha256", "bindingsSha256", "releaseReadbackSha256", "rollbackTargetSha256"]
        .some(field => typeof release[field] !== "string" || !/^[a-f0-9]{64}$/u.test(release[field]))) {
      fail("WORKER_ADOPTION_C341_RELEASE_MISMATCH");
    }
  }
  const from = adoptionTime(packet.adoptedAt), until = adoptionTime(packet.expiresAt);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || from > now.getTime()
    || until <= now.getTime() || until <= from) fail("WORKER_ADOPTION_NOT_CURRENT");
  // Schema validation only: this constructed value is neither a witness nor an authenticated observation.
  const authorityState = windowZero ? "ABSENT" : "ACTIVE";
  validateUnsignedAuthorityWitness({ schemaVersion: isolated ? 2 : 1, type: "catalog-control-a6-authority-witness",
    challenge: "0".repeat(64), attestedAt: now.toISOString(), workerName: isolated?.workerName ?? "catalystcash-api",
    ...(isolated ? { targetDigest: isolated.targetDigest } : {}), ...packet.expected,
    authorityState, decision: "HOLD", reasons: authorityWitnessReasons(authorityState), executionAllowed: false },
  { now, target: isolated });
  if (packet.expected.selection.scope !== bindings.scope
    || packet.expected.selection.appSnapshotCommit !== bindings.appSnapshotCommit) fail("WORKER_ADOPTION_BINDING_INVALID");
}
async function readWorkerAdoption(guard, root, bindings, pins, windowZero = false, readProgramme = readC341AdoptedProgramme) {
  bindings = adoptionBindings(bindings); pins = snapshot(pins);
  // Empty independent pins mean no packet read, credential resolution or network attempt.
  if (!Object.hasOwn(pins, PRECLAIM_WORKER_ADOPTION_KEY_ID)) return null;
  const file = path.join(root, windowZero ? WINDOW_ZERO_WORKER_ADOPTION_FILE : PRECLAIM_WORKER_ADOPTION_FILE);
  const rootIdentity = identity(directory(root)), stored = guard.watch(file);
  if (stored.bytes.length > 64 * 1024) fail("WORKER_ADOPTION_PACKET_TOO_LARGE");
  const packet = snapshot(JSON.parse(stored.bytes));
  const c341 = readProgramme();
  if (c341 && c341.renewalRoot !== root) fail("WORKER_ADOPTION_C341_ROOT_MISMATCH");
  const before = new Date(), monotonic = process.hrtime.bigint();
  validateWorkerAdoption(packet, bindings, before, windowZero, c341);
  // Private closure retains the exact packet and initial monotonic interval across later composition awaits.
  const verifyCurrent = () => {
    guard.watch(file);
    if (identity(directory(root)) !== rootIdentity) fail("PROTECTED_INPUT_CHANGED");
    const after = new Date(), elapsed = Number(process.hrtime.bigint() - monotonic) / 1e6;
    if (after < before || Math.abs(after - before - elapsed) > 1000) fail("WORKER_ADOPTION_OBSERVATION_INTERRUPTED");
    const retained = c341 ? readProgramme() : null;
    if (c341 && (!retained || retained.descriptorSha256 !== c341.descriptorSha256
      || retained.sourceAuthoritySha256 !== c341.sourceAuthoritySha256 || retained.renewalRoot !== root)) {
      fail("WORKER_ADOPTION_C341_RELEASE_MISMATCH");
    }
    validateWorkerAdoption(packet, bindings, after, windowZero, retained);
  };
  const verified = await verifyCatalogEnvelopeSignature(packet, { pinnedKeys: pins });
  guard.verify(); verifyCurrent();
  if (!verified.valid) fail("WORKER_ADOPTION_SIGNATURE_INVALID");
  return Object.freeze({ value: snapshot({ expected: packet.expected, packetSha256: stored.sha256, adoptedAt: packet.adoptedAt,
    expiresAt: packet.expiresAt, keyId: packet.signature.keyId, review: packet.review,
    ...(packet.schemaVersion === 2 ? { successorOf: packet.successorOf } : {}) }), verifyCurrent });
}
async function observeWithCurrentWorkerAdoption(adoption, observe) {
  adoption?.verifyCurrent(); // Before the fixed production observer can resolve a credential or dispatch.
  const result = await observe();
  adoption?.verifyCurrent();
  return result;
}

// Read-only initial Worker identity. An ABSENT witness cannot enter daily
// preclaim and the expected-adoption signer cannot grant anchor execution.
async function observeWindowZeroWorker(input, { pins, witness, mode }) {
  const { root, bindings } = input;
  const guard = protectedInputs();
  if (bindings.renewalRoot !== root) fail("WORKER_ADOPTION_BINDING_INVALID");
  const adoption = await readWorkerAdoption(guard, root, bindings, pins, true);
  if (!adoption) fail("WORKER_ADOPTION_SIGNATURE_INVALID");
  const observation = await observeWithCurrentWorkerAdoption(adoption,
    () => witness({ root: bindings.selectionRoot, expected: adoption.value.expected }));
  guard.verify();
  if (observation.authenticated !== true || observation.authorityState !== "ABSENT" || observation.activeAuthorityCurrent !== false)
    fail("WINDOW_ZERO_WORKER_NOT_INITIAL");
  return snapshot({ type: "window-zero-worker-readonly-observation", mode, adoption: adoption.value, observation,
    executionAuthority: false, claimAllowed: false, launchAllowed: false });
}

export function collectWindowZeroWorkerPreflight(input) {
  input = snapshot(input);
  if (!exact(input, ["root", "bindings"])) fail("EXACT_INPUT_REQUIRED");
  return observeWindowZeroWorker(input, { pins: PINNED_PRECLAIM_WORKER_ADOPTION_KEYS,
    witness: observeWorkerAuthorityWitness, mode: "READ_ONLY_PRODUCTION_TRANSPORT" });
}

// Registration precedes the Window Zero accounting preflight. Authenticate its
// fixed local and Worker assignment without claiming a slot or contacting a provider.
export async function readC341GovernedRegistrationRelease(descriptor, expectedReleaseBindingHash) {
  const bound = capture(descriptor.governedRelease.binding, false);
  if (bound.sha256 !== expectedReleaseBindingHash) fail("C341_REGISTRATION_GOVERNED_BINDING_CHANGED");
  const { readK1ProductionFullPackage } = await import("./freshness-k1-production-full-package.mjs");
  const runtime = await readK1ProductionFullPackage(descriptor.runtime.root);
  if (runtime.runtimeRootHash !== descriptor.runtime.rootHash) fail("C341_REGISTRATION_RUNTIME_CHANGED");
  const { readGovernedReleaseBundle } = await import(pathToFileURL(
    path.join(descriptor.runtime.root, "lib/governed-release.mjs")).href);
  const release = readGovernedReleaseBundle({ bundleRoot: descriptor.governedRelease.bundle,
    bindingReceiptPath: descriptor.governedRelease.binding, expectedAppCommit: descriptor.appSnapshotCommit,
    maxBundleAgeMs: descriptor.governedRelease.maxBundleAgeSeconds * 1000, trustedNow: new Date() });
  const final = capture(descriptor.governedRelease.binding, false);
  if (final.identity !== bound.identity || final.sha256 !== bound.sha256) fail("C341_REGISTRATION_GOVERNED_BINDING_CHANGED");
  return release.releaseId;
}

export async function readC341RegistrationBasis(renewalRoot) {
  const programme = readC341AdoptedProgramme();
  if (!programme || programme.renewalRoot !== renewalRoot) fail("C341_REGISTRATION_ADOPTION_REQUIRED");
  const guard = protectedInputs();
  const configBytes = guard.watch(path.join(renewalRoot, ANCHOR_RENEWAL_CONFIG));
  const descriptorBytes = guard.watch(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE));
  const config = readAnchorRenewalConfiguration(renewalRoot);
  const descriptor = readPilotEnvironmentDescriptor(renewalRoot);
  const bootstrap = programme.records[19];
  if (config.schemaVersion !== 2 || config.activation !== "ACTIVE" || config.signingPath !== "K1_SUPERVISED"
    || config.stateRoot !== descriptor.stateRoot || config.configSha256 !== configBytes.sha256
    || descriptor.descriptorSha256 !== descriptorBytes.sha256 || config.ledgerPath !== bootstrap.ledgerPath
    || config.implementationCommit !== programme.head || config.appSnapshotCommit !== descriptor.appSnapshotCommit
    || descriptor.acceptance.scope !== SCOPE || !isExactA6PilotScope(SCOPE, descriptor.cohort.recordIds)) {
    fail("C341_REGISTRATION_CONFIGURATION_INVALID");
  }
  const implementation = captureExactInputs(ROOT, config.implementationCommit);
  const application = captureExactInputs(descriptor.runtime.applicationCheckout, config.appSnapshotCommit);
  if (implementation.digest !== config.implementationInputDigest) fail("IMPLEMENTATION_CLOSURE_MISMATCH");
  const bindings = { renewalRoot, stateRoot: config.stateRoot, selectionRoot: descriptor.scopedRun.selectionRoot,
    ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch, scope: SCOPE,
    configSha256: config.configSha256, descriptorSha256: descriptor.descriptorSha256,
    implementationCommit: config.implementationCommit, implementationInputDigest: implementation.digest,
    appSnapshotCommit: config.appSnapshotCommit, applicationInputDigest: application.digest };
  const adoption = await readWorkerAdoption(guard, renewalRoot, bindings, PINNED_PRECLAIM_WORKER_ADOPTION_KEYS, true);
  if (!adoption || adoption.value.expected.selection.manifestDigest !== descriptor.capture.boundedPilotDigest
    || adoption.value.expected.selection.runtimeRootHash !== descriptor.runtime.rootHash) {
    fail("C341_REGISTRATION_WORKER_ADOPTION_INVALID");
  }
  guard.watch(descriptor.governedRelease.binding, false);
  const releaseId = await readC341GovernedRegistrationRelease(descriptor, adoption.value.expected.selection.releaseBindingHash);
  const verify = () => {
    guard.verify();
    adoption.verifyCurrent();
    const now = Date.now();
    if (now < Date.parse(bootstrap.effectiveFrom) || now >= Date.parse(bootstrap.expiresAt)) {
      fail("C341_REGISTRATION_WINDOW_NOT_CURRENT");
    }
  };
  verify();
  return Object.freeze({ descriptor, ledgerPath: config.ledgerPath, releaseId, verify });
}

/** One private read-only binding for the inactive stage reconstruction. */
export function consumeWindowZeroStageBasis(receipt, data) {
  const basis = windowZeroStageBases.get(receipt);
  if (!basis || basis.applicationRoot !== data.applicationRoot || basis.runtimeRoot !== data.runtimeRoot
    || basis.manifestSha256 !== hash(data.bytes)) fail("WINDOW_ZERO_STAGE_BASIS_REQUIRED");
  windowZeroStageBases.delete(receipt);
  return basis;
}

/** Recheck the original read-only preflight without admitting caller data as authority. */
export function assertWindowZeroPreflightCurrent(preflight) {
  const original = windowZeroPreflights.get(preflight);
  if (!original) fail("WINDOW_ZERO_PREFLIGHT_ORIGIN_REQUIRED");
  original.recheck();
}

/** Original fixed basis for the metered child. The acquisition code owns ledger appends. */
export function readWindowZeroCaptureBasis(preflight) {
  const original = windowZeroPreflights.get(preflight);
  if (!original) fail("WINDOW_ZERO_PREFLIGHT_ORIGIN_REQUIRED");
  original.recheck();
  return original.capture;
}

/** Actual read-only preflight for the native anchor owner, before any claim or secret custody. */
export async function collectWindowZeroAnchorPreflight(input) {
  input = snapshot(input);
  if (!exact(input, ["root", "stageDirectory"])) fail("EXACT_INPUT_REQUIRED");
  const { root, stageDirectory } = input;
  if (!readRecordedNativeProgramme().some(record => record.schemaVersion === 15 && record.windowIndex === 0))
    fail("WINDOW_ZERO_PROGRAMME_NOT_RECORDED");
  const guard = protectedInputs();
  directory(root);
  const configBytes = guard.watch(path.join(root, ANCHOR_RENEWAL_CONFIG));
  const descriptorBytes = guard.watch(path.join(root, PILOT_ENVIRONMENT_FILE));
  const config = readAnchorRenewalConfiguration(root), descriptor = readPilotEnvironmentDescriptor(root);
  if (config.schemaVersion !== 2 || config.activation !== "ACTIVE" || config.signingPath !== "K1_SUPERVISED"
    || config.expectedSourceCount !== 2 || config.maximumStarts !== 4 || config.configSha256 !== configBytes.sha256
    || descriptor.descriptorSha256 !== descriptorBytes.sha256 || config.stateRoot !== descriptor.stateRoot
    || config.appSnapshotCommit !== descriptor.appSnapshotCommit || descriptor.acceptance.scope !== SCOPE
    || !isExactA6PilotScope(SCOPE, descriptor.cohort.recordIds)) fail("WINDOW_ZERO_CONFIGURATION_INVALID");
  const accountingGuard = protectedInputs();
  const ledger = accountingGuard.watch(config.ledgerPath), window = inspectRecordedProspectiveWindow(ledger.bytes, { ledgerPath: config.ledgerPath });
  if (window.status !== "RECORDED_WINDOW_BOUND_METADATA" || window.lapseWitnessed || window.lapseRecordingRequired
    || window.window?.schemaVersion !== 15 || window.window.windowIndex !== 0
    || window.window.phaseMaxima.anchor !== 4 || window.window.phaseMaxima.scoped !== 0)
    fail("WINDOW_ZERO_NOT_CURRENT");
  const journalPath = config.ledgerPath + ".prospective-integration-attempts.jsonl";
  const journal = accountingGuard.watch(journalPath);
  assertFiniteLedgerUnlocked(config.ledgerPath);
  const accounting = inspectC265FinitePilotAccounting(window.windows, ledger.bytes, journalPath);
  assertFiniteAccountingObservation(config.ledgerPath, accounting, new Date());
  const starts = window.history.phaseStarts;
  if (accounting.pending || accounting.stopped || accounting.unsettledClaims !== 0 || accounting.scopedStarts !== 0
    || accounting.ledgerSha256 !== ledger.sha256 || accounting.journalSha256 !== journal.sha256
    || starts.anchor !== 0 || starts.scoped !== 0 || starts.registrationOnePay < 1 || starts.registrationPayPal < 1
    || window.reservation.totalStarts + 4 > Math.min(window.window.operatingCeiling, window.window.globalCeiling)
    || window.reservation.nonProgrammeStarts + 4 > window.reservation.generalCeiling)
    fail("WINDOW_ZERO_ACCOUNTING_HELD");
  const selectionRoot = descriptor.scopedRun.selectionRoot;
  const noDailySelection = () => {
    if (["current.json", ".selection.lock"].some(name =>
      fs.lstatSync(path.join(selectionRoot, name), { throwIfNoEntry: false })))
      fail("WINDOW_ZERO_LOCAL_SELECTION_PRESENT");
  };
  noDailySelection();
  guard.watch(path.join(selectionRoot, "scoped-run.json"));
  const scoped = scopedRunConfiguration(selectionRoot);
  const policy = validateA6IssuancePolicy(guard.json(scoped.policyFile));
  if (guard.watch(descriptor.proofSpec.file).sha256 !== descriptor.proofSpec.sha256) fail("WINDOW_ZERO_PROOF_SPEC_MISMATCH");
  const releaseBinding = guard.watch(descriptor.governedRelease.binding, false);
  if (scoped.owner !== config.ownerPrincipalId || scoped.epoch !== config.ownerEpoch
    || policy.scope !== SCOPE || policy.stateRoot !== config.stateRoot || policy.ledgerPath !== config.ledgerPath
    || policy.releaseBinding !== descriptor.governedRelease.binding || policy.releaseBundle !== descriptor.governedRelease.bundle
    || policy.releaseBindingHash !== releaseBinding.sha256 || policy.appSnapshotCommit !== config.appSnapshotCommit
    || !finiteProgrammeMatchesAllocation(window, policy.allocation))
    fail("WINDOW_ZERO_POLICY_MISMATCH");
  assertC265FiniteAllocationPrefix(policy.allocation, window, ledger.bytes);
  const standing = await validateA6CaptureStandingPolicy(policy.standingPolicy, { subject: policy, officialRoleKeys: policy.roleKeys });
  if (standing.ownerPrincipalId !== config.ownerPrincipalId || standing.ownerEpoch !== config.ownerEpoch)
    fail("WINDOW_ZERO_POLICY_MISMATCH");
  const implementation = captureExactInputs(ROOT, config.implementationCommit);
  const application = captureExactInputs(descriptor.runtime.applicationCheckout, config.appSnapshotCommit);
  if (implementation.digest !== config.implementationInputDigest) fail("IMPLEMENTATION_CLOSURE_MISMATCH");
  for (const [checkout, capture] of [[ROOT, implementation], [descriptor.runtime.applicationCheckout, application]]) {
    for (const [name, expected] of Object.entries(capture.files))
      if (guard.watch(path.join(checkout, name), false).sha256 !== expected.sha256) fail("WINDOW_ZERO_CLOSURE_CHANGED");
  }
  directory(stageDirectory);
  guard.tree(stageDirectory);
  const { selectionHash, ...plannedStage } = guard.json(path.join(stageDirectory, "selection.json"));
  if (!plannedStage.productionPackage || selectionHash !== policy.selectionHash
    || hash(JSON.stringify(plannedStage, null, 2) + "\n") !== selectionHash
    || plannedStage.manifestDigest !== policy.manifestDigest || plannedStage.candidate?.rootHash !== descriptor.runtime.rootHash
    || plannedStage.candidate.rootHash !== policy.runtimeRootHash || descriptor.capture.boundedPilotDigest !== plannedStage.manifestDigest
    || descriptor.runtime.root !== path.join(stageDirectory, "runtime") || plannedStage.app?.applicationSnapshotCommit !== config.appSnapshotCommit
    || plannedStage.app.checkout !== descriptor.runtime.applicationCheckout)
    fail("WINDOW_ZERO_STAGE_MISMATCH");
  const stagedManifest = guard.watch(plannedStage.manifestFile, false);
  if (stagedManifest.sha256 !== guard.watch(descriptor.capture.boundedPilotManifest, false).sha256) fail("WINDOW_ZERO_STAGE_MISMATCH");
  const bindings = { renewalRoot: root, stateRoot: config.stateRoot, selectionRoot, ownerPrincipalId: config.ownerPrincipalId,
    ownerEpoch: config.ownerEpoch, scope: SCOPE, configSha256: config.configSha256, descriptorSha256: descriptor.descriptorSha256,
    implementationCommit: config.implementationCommit, implementationInputDigest: implementation.digest,
    appSnapshotCommit: config.appSnapshotCommit, applicationInputDigest: application.digest };
  const adoption = await readWorkerAdoption(guard, root, bindings, PINNED_PRECLAIM_WORKER_ADOPTION_KEYS, true);
  const expected = adoption.value.expected;
  const selection = Object.fromEntries(Object.keys(expected.selection).map(key =>
    [key, key === "lifecycleId" ? a6AuthorityLifecycleId(policy) : policy[key]]));
  if (!same(selection, expected.selection) || await a6IssuancePolicyHash(policy) !== expected.policyBindings.issuancePolicyHash)
    fail("WINDOW_ZERO_WORKER_TUPLE_MISMATCH");
  guard.verify();
  const worker = await observeWithCurrentWorkerAdoption(adoption,
    () => observeWorkerAuthorityWitness({ root: selectionRoot, expected }));
  if (worker.authenticated !== true || worker.authorityState !== "ABSENT" || worker.activeAuthorityCurrent !== false)
    fail("WINDOW_ZERO_WORKER_NOT_INITIAL");
  const stageBasis = Object.freeze({});
  windowZeroStageBases.set(stageBasis, Object.freeze({ applicationRoot: descriptor.runtime.applicationCheckout,
    runtimeRoot: descriptor.runtime.root, manifestSha256: stagedManifest.sha256, policy,
    ledgerSha256: ledger.sha256, journalSha256: journal.sha256 }));
  let stage;
  try { stage = await verifyWindowZeroExecutableSelection(stageDirectory, stageBasis); }
  finally { windowZeroStageBases.delete(stageBasis); }
  await validateA6CaptureStandingPolicy(policy.standingPolicy, { subject: policy, officialRoleKeys: policy.roleKeys });
  const recheckFixed = () => {
    guard.verify();
    adoption.verifyCurrent();
    const now = new Date(), { signature: _signature, ...unsignedWitness } = worker.witness;
    validateUnsignedAuthorityWitness(unsignedWitness, { now, target: compiledC341IsolatedTarget() });
    if (now.getTime() >= Math.min(Date.parse(policy.standingPolicy.reviewerAuthorization.expiresAt),
      Date.parse(policy.standingPolicy.judgeAuthorization.expiresAt))) fail("WINDOW_ZERO_STANDING_EXPIRED");
    noDailySelection();
    if (now.getTime() < Date.parse(window.window.effectiveFrom) || now.getTime() >= Date.parse(window.window.expiresAt))
      fail("WINDOW_ZERO_NOT_CURRENT");
  };
  const recheck = () => {
    recheckFixed();
    accountingGuard.verify();
    assertFiniteAccountingObservation(config.ledgerPath, accounting, new Date());
    const current = inspectRecordedProspectiveWindow(ledger.bytes, { ledgerPath: config.ledgerPath });
    if (current.status !== "RECORDED_WINDOW_BOUND_METADATA" || current.lapseWitnessed || current.lapseRecordingRequired
      || current.recordSha256 !== window.recordSha256) fail("WINDOW_ZERO_WORKER_NOT_INITIAL");
  };
  recheck();
  const result = snapshot({ type: "window-zero-anchor-readonly-preflight", bindings, windowRecordSha256: window.recordSha256,
    windowFrom: window.window.effectiveFrom, windowUntil: window.window.expiresAt,
    approvalReceiptSha256: window.window.approvalReceiptSha256, ledgerSha256: ledger.sha256, journalSha256: journal.sha256,
    workerAdoptionSha256: adoption.value.packetSha256, workerWitnessSha256: worker.witnessHash,
    stage: { candidate: stage.candidate, app: stage.app, directory: stage.directory,
      manifestFile: stage.manifestFile, manifestDigest: stage.manifestDigest, selectionHash: stage.selectionHash },
    executionAuthority: false, claimAllowed: false, launchAllowed: false });
  windowZeroPreflights.set(result, { recheck, capture: Object.freeze({
    window: snapshot(window.window), allocation: snapshot(policy.allocation), policy: snapshot(policy), verifyFixedInputs: recheckFixed,
  }) });
  return result;
}

export function inspectWindowZeroWorkerPreflightForTest(input, dependencies) {
  input = snapshot(input);
  if (!exact(input, ["root", "bindings"])) fail("EXACT_INPUT_REQUIRED");
  privateTestRoot(input.root);
  const bindings = adoptionBindings(input.bindings);
  if (!dependencies || types.isProxy(dependencies) || Object.getPrototypeOf(dependencies) !== Object.prototype)
    fail("TEST_DEPENDENCIES_REQUIRED");
  const fields = Object.getOwnPropertyDescriptors(dependencies);
  if ([bindings.stateRoot, bindings.selectionRoot].some(root => !root.startsWith(input.root + path.sep))
    || !exact(fields, ["pinnedKeys", "witness"])
    || Object.values(fields).some(field => !field.enumerable || !Object.hasOwn(field, "value"))
    || typeof fields.witness.value !== "function")
    fail("PRIVATE_TEST_INPUTS_REQUIRED");
  return observeWindowZeroWorker({ ...input, bindings }, { pins: snapshot(fields.pinnedKeys.value),
    witness: fields.witness.value, mode: "TEST_PACKET_INSPECTION_ONLY" });
}

/** Confined packet-format/signature inspection; supplied TEST keys cannot enter production pins or a live handle. */
export async function inspectPreclaimWorkerAdoptionForTest(input, dependencies) {
  input = snapshot(input);
  if (!exact(input, ["root", "bindings"])) fail("EXACT_INPUT_REQUIRED");
  privateTestRoot(input.root);
  const bindings = adoptionBindings(input.bindings);
  if (bindings.renewalRoot !== input.root || [bindings.stateRoot, bindings.selectionRoot].some(root => !root.startsWith(input.root + path.sep)))
    fail("PRIVATE_TEST_INPUTS_REQUIRED");
  if (!dependencies || types.isProxy(dependencies) || Object.getPrototypeOf(dependencies) !== Object.prototype) fail("TEST_DEPENDENCIES_REQUIRED");
  const fields = Object.getOwnPropertyDescriptors(dependencies);
  if (!exact(fields, Object.hasOwn(fields, "witness") ? ["pinnedKeys", "witness"] : ["pinnedKeys"])
    || Object.values(fields).some(field => !field.enumerable || !Object.hasOwn(field, "value"))
    || fields.witness && typeof fields.witness.value !== "function") fail("TEST_DEPENDENCIES_REQUIRED");
  const guard = protectedInputs(), rootIdentity = identity(directory(input.root));
  const adoption = await readWorkerAdoption(guard, input.root, bindings, snapshot(fields.pinnedKeys.value));
  if (adoption && fields.witness) await observeWithCurrentWorkerAdoption(adoption, fields.witness.value);
  adoption?.verifyCurrent(); guard.verify();
  if (identity(directory(input.root)) !== rootIdentity) fail("PROTECTED_INPUT_CHANGED");
  return snapshot({ type: "preclaim-worker-adoption-inspection", mode: "TEST_PACKET_INSPECTION_ONLY", result: adoption?.value ?? null,
    productionAdoptionAuthenticated: false, executionAuthority: false, claimAllowed: false, launchAllowed: false });
}

const fail = code => { throw Object.assign(new Error("protected preclaim context: " + code), { code }); };
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const digest = value => hash(canonicalCatalogJson(value));
const same = (a, b) => canonicalCatalogJson(a) === canonicalCatalogJson(b);
function snapshot(value, depth = 0) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || types.isProxy(value) || depth > 24) fail("DATA_INPUT_REQUIRED");
  const array = Array.isArray(value), keys = Reflect.ownKeys(value), descriptors = Object.getOwnPropertyDescriptors(value);
  if (keys.length > 10000 || keys.some(key => typeof key !== "string")
    || Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) fail("DATA_INPUT_REQUIRED");
  if (array) {
    const length = descriptors.length.value;
    if (!Number.isSafeInteger(length) || keys.length !== length + 1) fail("DATA_INPUT_REQUIRED");
    return Object.freeze(Array.from({ length }, (_, index) => {
      const field = descriptors[String(index)];
      if (!field?.enumerable || !Object.hasOwn(field, "value")) fail("DATA_INPUT_REQUIRED");
      return snapshot(field.value, depth + 1);
    }));
  }
  return Object.freeze(Object.fromEntries(keys.map(key => {
    const field = descriptors[key];
    if (!field.enumerable || !Object.hasOwn(field, "value")) fail("DATA_INPUT_REQUIRED");
    return [key, snapshot(field.value, depth + 1)];
  })));
}
const exact = (value, keys) => value && Object.keys(value).sort().join("|") === [...keys].sort().join("|");
const identity = stat => ["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "nlink"]
  .map(key => String(stat[key])).join("|");
// Admit only the separately verified packet's directory-entry change. Masking the
// root's timestamps alone would also hide an unrelated new or replaced file.
function associationRootEntries(root, managedRoot) {
  if (root === managedRoot) return null;
  return fs.readdirSync(root).sort().filter(name => name !== PRECLAIM_WORKER_ADOPTION_FILE
    && path.join(root, name) !== managedRoot).map(name => {
      const stat = fs.lstatSync(path.join(root, name), { bigint: true });
      if (stat.isSymbolicLink() || !stat.isFile() && !stat.isDirectory()) fail("PROTECTED_TREE_REQUIRED");
      return [name, identity(stat)];
    });
}
function directory(root) {
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root || fs.realpathSync(root) !== root)
    fail("PROTECTED_ROOT_REQUIRED");
  const stat = fs.lstatSync(root, { bigint: true });
  if (!stat.isDirectory() || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n)) fail("PROTECTED_ROOT_REQUIRED");
  return stat;
}
function capture(file, privateMode = true) {
  if (typeof file !== "string" || !path.isAbsolute(file) || fs.realpathSync(file) !== file) fail("PROTECTED_FILE_REQUIRED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.uid !== BigInt(process.getuid()) || before.nlink !== 1n
      || (before.mode & (privateMode ? 0o077n : 0o022n)) || before.size > 256n * 1024n * 1024n) fail("PROTECTED_FILE_REQUIRED");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(file, { bigint: true });
    if (identity(before) !== identity(after) || identity(after) !== identity(named) || BigInt(bytes.length) !== before.size)
      fail("INPUT_CHANGED_DURING_READ");
    return { sha256: hash(bytes), identity: identity(after), bytes };
  } finally { fs.closeSync(fd); }
}
// Wait for one replacement at the existing private adoption path. Only the
// regular-file digest is returned; the observer must still authenticate it.
export function waitForWorkerAdoptionReplacement(root, predecessorPacketSha256, expiresAt) {
  const started = Date.now(), monotonic = process.hrtime.bigint();
  const deadline = adoptionTime(expiresAt);
  if (deadline <= started || deadline - started > 20 * 60_000
    || typeof predecessorPacketSha256 !== "string" || !/^[a-f0-9]{64}$/.test(predecessorPacketSha256))
    fail("WORKER_ADOPTION_HANDOFF_DEADLINE");
  const before = directory(root), file = path.join(root, PRECLAIM_WORKER_ADOPTION_FILE);
  return new Promise((resolve, reject) => {
    const watcher = fs.watch(root, (_event, name) => {
      if (name === PRECLAIM_WORKER_ADOPTION_FILE || name === null) check();
    });
    const timer = setTimeout(() => finish(null, "WORKER_ADOPTION_HANDOFF_TIMEOUT"), deadline - started);
    function finish(sha256, code = null) {
      clearTimeout(timer);
      watcher.close();
      if (code) reject(Object.assign(new Error(code), { code }));
      else resolve(sha256);
    }
    function check() {
      try {
        const now = Date.now(), elapsed = Number(process.hrtime.bigint() - monotonic) / 1e6;
        if (now >= deadline || elapsed >= deadline - started) return finish(null, "WORKER_ADOPTION_HANDOFF_TIMEOUT");
        const current = directory(root);
        if (now < started || Math.abs(now - started - elapsed) > 1000
          || current.dev !== before.dev || current.ino !== before.ino || current.mode !== before.mode)
          return finish(null, "WORKER_ADOPTION_HANDOFF_INTERRUPTED");
        const candidate = capture(file).sha256;
        if (candidate !== predecessorPacketSha256) finish(candidate);
      } catch (error) {
        finish(null, error.code || "WORKER_ADOPTION_HANDOFF_INTERRUPTED");
      }
    }
    watcher.once("error", () => finish(null, "WORKER_ADOPTION_HANDOFF_INTERRUPTED"));
    check(); // The watch is installed first, so an atomic replacement cannot be missed.
  });
}

/** Pure comparison; the day owner separately fences signed observations and custody. */
export function workerSuccessorMatches(request, successorContinuitySha256, next, replacementSha256) {
  const adopted = next.workerAdoption;
  return !!adopted && next.associationSuccessorContinuitySha256 === successorContinuitySha256
    && adopted.expected.runtimeVersion.id !== request.predecessorVersion.id
    && Date.parse(adopted.expected.runtimeVersion.timestamp) > Date.parse(request.predecessorVersion.timestamp)
    && same(adopted.expected.recordControl, request.recordControl)
    && adopted.packetSha256 === replacementSha256
    && adopted.successorOf?.predecessorPacketSha256 === request.predecessorPacketSha256
    && adopted.successorOf.presenceAttemptSha256 === request.presenceAttemptSha256
    && Date.parse(adopted.adoptedAt) >= Date.parse(request.requestedAt)
    && Date.parse(adopted.adoptedAt) < Date.parse(request.expiresAt);
}

function protectedInputs() {
  const files = new Map(), trees = new Map();
  const watch = (file, privateMode = true) => {
    const value = capture(file, privateMode);
    const prior = files.get(file);
    if (prior && (value.identity !== prior.identity || value.sha256 !== prior.sha256)) fail("PROTECTED_INPUT_CHANGED");
    if (!prior) files.set(file, { ...value, privateMode });
    return value;
  };
  const tree = root => {
    const rows = [];
    const walk = file => {
      const stat = fs.lstatSync(file, { bigint: true });
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) || fs.realpathSync(file) !== file)
        fail("PROTECTED_TREE_REQUIRED");
      const captured = stat.isFile() ? capture(file, false) : null;
      if (captured && captured.identity !== identity(stat)) fail("PROTECTED_INPUT_CHANGED");
      rows.push([file, identity(stat), captured?.sha256 ?? null]);
      if (rows.length > 20000) fail("PROTECTED_TREE_TOO_LARGE");
      if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name));
    };
    walk(root); return digest(rows);
  };
  return { watch, json: file => snapshot(JSON.parse(watch(file).bytes)),
    externalIdentityDigest(managedRoot, ...excludedFiles) {
      const external = file => file !== managedRoot && !file.startsWith(managedRoot + path.sep) && !excludedFiles.includes(file);
      return digest({ files: [...files].filter(([file]) => external(file)).map(([file, row]) => [file, row.identity, row.sha256]),
        trees: [...trees].filter(([file]) => external(file)) });
    },
    tree(root) {
      const current = tree(root);
      if (trees.has(root) && trees.get(root) !== current) fail("PROTECTED_INPUT_CHANGED");
      if (!trees.has(root)) trees.set(root, current);
    },
    verify() {
      for (const [file, prior] of files) {
        const current = capture(file, prior.privateMode);
        if (current.identity !== prior.identity || current.sha256 !== prior.sha256) fail("PROTECTED_INPUT_CHANGED");
      }
      for (const [root, expected] of trees) if (tree(root) !== expected) fail("PROTECTED_INPUT_CHANGED");
    } };
}
function privateTestRoot(root) {
  directory(root);
  if (!root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) || !path.basename(root).startsWith("preclaim-context-TEST-"))
    fail("PRIVATE_TEST_ROOT_REQUIRED");
}
function localWorkerExpected(policy, local) {
  return {
    selection: Object.fromEntries(["lifecycleId", "scope", "appSnapshotCommit", "manifestDigest", "runtimeRootHash",
      "selectionHash", "sourceGroupsHash", "releaseBindingHash"].map(key => [key, key === "lifecycleId" ? "a6-" + policy.releaseBindingHash : policy[key]])),
    authority: { authorityId: local.authority.id, authorityEpoch: local.authority.epoch, unsignedAuthorityHash: local.authorityHash,
      validFrom: local.authority.validFrom, validUntil: local.authority.validUntil },
    floor: { lifecycleId: "a6-" + policy.releaseBindingHash, sequence: local.floorSequence, controlHash: local.floorControlHash,
      active: { authorityId: local.authority.id, authorityEpoch: local.authority.epoch, unsignedAuthorityHash: local.authorityHash } },
  };
}
// Compare a recorded window with the allocation from the already verified local authority.
export function finiteProgrammeMatchesAllocation(window, allocation) {
  if (window?.status !== "RECORDED_WINDOW_BOUND_METADATA" || window.window?.schemaVersion !== 15
    || allocation?.schemaVersion !== 6 || allocation.acquisitionWindow?.schemaVersion !== 15) return false;
  const recorded = window.windows?.filter(record => record.schemaVersion === 15);
  try {
    const signed = a6FinitePilotProgrammeWindows(allocation.acquisitionWindow);
    return !!recorded && same(recorded, signed) && signed.some(record => same(record, window.window));
  } catch {
    return false;
  }
}

async function inspect(input, dependencies, test, externalOnly = false, renewalInputs = false) {
  input = snapshot(input);
  if (!exact(input, test ? ["root", "implementationRoot", "nativeRuntimeRoot", "workerAnchorFile"] : ["root"])) fail("EXACT_INPUT_REQUIRED");
  const { root } = input; directory(root);
  if (test) privateTestRoot(root);
  const guard = protectedInputs(), rootIdentity = directory(root), observedAt = new Date(), observationMonotonic = process.hrtime.bigint();
  const configBytes = guard.watch(path.join(root, ANCHOR_RENEWAL_CONFIG)), config = readAnchorRenewalConfiguration(root);
  if (configBytes.sha256 !== config.configSha256 || config.schemaVersion !== 2) fail("IMPLEMENTATION_SCHEMA2_REQUIRED");
  const implementationRoot = test ? input.implementationRoot : ROOT;
  if (test && !implementationRoot.startsWith(root + path.sep)) fail("PRIVATE_TEST_IMPLEMENTATION_REQUIRED");
  const implementationIdentity = identity(fs.lstatSync(implementationRoot, { bigint: true }));
  const implementation = captureExactInputs(implementationRoot, config.implementationCommit, { generated: test });
  if (test) for (const name of EXACT_GENERATED_INPUTS) {
    const file = path.join(implementationRoot, name); if (fs.existsSync(file)) guard.watch(file, false);
  }
  if (implementation.digest !== config.implementationInputDigest) fail("IMPLEMENTATION_CLOSURE_MISMATCH");
  for (const [name, expected] of Object.entries(implementation.files))
    if (guard.watch(path.join(implementationRoot, name), false).sha256 !== expected.sha256) fail("IMPLEMENTATION_CLOSURE_MISMATCH");
  const descriptorBytes = guard.watch(path.join(root, PILOT_ENVIRONMENT_FILE)), descriptor = readPilotEnvironmentDescriptor(root);
  if (descriptorBytes.sha256 !== descriptor.descriptorSha256 || descriptor.stateRoot !== config.stateRoot
    || descriptor.appSnapshotCommit !== config.appSnapshotCommit || descriptor.acceptance.scope !== SCOPE
    || !isExactA6PilotScope(SCOPE, descriptor.cohort.recordIds)) fail("DESCRIPTOR_CONFIGURATION_MISMATCH");
  const applicationRoot = descriptor.runtime.applicationCheckout;
  if (test && !applicationRoot.startsWith(root + path.sep)) fail("PRIVATE_TEST_APPLICATION_REQUIRED");
  const applicationIdentity = identity(fs.lstatSync(applicationRoot, { bigint: true }));
  const application = captureExactInputs(applicationRoot, config.appSnapshotCommit);
  for (const [name, expected] of Object.entries(application.files))
    if (guard.watch(path.join(applicationRoot, name), false).sha256 !== expected.sha256) fail("APPLICATION_CLOSURE_MISMATCH");
  const missing = new Set(["PRODUCTION_TUPLE_UNQUALIFIED", "HUMAN_CUSTODY_UNQUALIFIED", "METERED_TRANSITION_BINDING_UNQUALIFIED"]);
  let authorityBytesSha256 = null, workerAdoption = null, workerAdoptionState = null, provider = null;
  let selection = null, pairSelection = null, scoped = null, policy = null, local = null, selected = null, worker = null, anchors = null, tuple = null;
  const selectionRoot = descriptor.scopedRun.selectionRoot;
  if (test && [descriptor.stateRoot, config.ledgerPath, selectionRoot, descriptor.runtime.root,
    descriptor.governedRelease.binding, descriptor.governedRelease.bundle].some(file => !file.startsWith(root + path.sep)))
    fail("PRIVATE_TEST_INPUTS_REQUIRED");
  const rootState = new Map([root, selectionRoot, descriptor.stateRoot].filter(file => fs.existsSync(file)).map(file => [file, identity(directory(file))]));
  const absent = new Set();
  const present = file => { const exists = fs.existsSync(file); if (!exists) absent.add(file); return exists; };
  if (fs.existsSync(path.join(selectionRoot, ".selection.lock"))) fail("PARTIAL_CUTOVER");
  const journalRoot = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY);
  if (present(journalRoot)) guard.tree(journalRoot);
  const dayState = snapshot(readPilotDayState(config, observedAt));
  if (!dayState.newDayAllowed) missing.add("PILOT_DAY_ALREADY_OWNED");
  const database = path.join(config.stateRoot, "catalog-control.sqlite");
  const databasePresent = present(database);
  if (databasePresent) guard.watch(database);
  if (present(database + "-wal")) guard.watch(database + "-wal");
  if (externalOnly && present(database + "-shm")) guard.watch(database + "-shm");
  if (fs.existsSync(database + "-journal")) fail("JOURNAL_REQUIRES_RECONCILIATION");
  let nativeLogicalStateSha256 = null;
  if (databasePresent && !externalOnly) {
    const logical = await inspectPilotReadonlyLogicalState(config.stateRoot); guard.verify();
    nativeLogicalStateSha256 = logical.logicalStateSha256;
  }
  if (!present(path.join(selectionRoot, "current.json"))) missing.add("PROTECTED_SELECTION_MISSING");
  else {
    guard.watch(path.join(selectionRoot, "current.json"));
    if (dependencies.testAdoption?.readPair) {
      pairSelection = await dependencies.testAdoption.readPair();
      selection = pairSelection.selection;
      if (selection.root !== selectionRoot || selection.authority.mode !== "OFFLINE_QUALIFICATION"
        || !pairSelection.admissionFile.startsWith(root + path.sep)
        || !pairSelection.admissionFloor.startsWith(root + path.sep)
        || !pairSelection.executionFloor.startsWith(root + path.sep)
        || guard.watch(pairSelection.admissionFile).sha256 !== pairSelection.admissionBytesSha256) {
        fail("SIGNED_TEST_SELECTION_PAIR_REQUIRED");
      }
      guard.tree(pairSelection.admissionFloor);
      guard.tree(pairSelection.executionFloor);
      pairSelection.verifyCurrent();
    } else selection = await dependencies.readSelection(selectionRoot);
    guard.verify();
    selection = snapshot(selection);
    guard.watch(selection.pointer.authorityFile);
    if (guard.watch(selection.pointer.authorityFile).sha256 !== selection.authorityBytesSha256
      || guard.watch(path.join(selectionRoot, "current.json")).sha256 !== selection.pointerSha256) fail("SELECTION_CAPTURE_MISMATCH");
    const stage = selection.stage, manifest = guard.json(stage.manifestFile);
    if (!isExactA6PilotScope(SCOPE, manifest.selectedRecords?.map(record => record.recordId))
      || stage.app.applicationSnapshotCommit !== config.appSnapshotCommit || stage.candidate.rootHash !== descriptor.runtime.rootHash
      || stage.app.checkout !== descriptor.runtime.applicationCheckout) fail("SELECTED_STAGE_BINDING_MISMATCH");
    tuple = verifyExactTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: stage.app.checkout,
      implementationRoot, runtimeRoot: path.join(stage.directory, "runtime") });
    if (tuple.applicationCommit !== application.commit || tuple.implementationCommit !== config.implementationCommit) fail("IMPLEMENTATION_TUPLE_MISMATCH");
    guard.tree(stage.directory);
  }
  if (!present(path.join(selectionRoot, "scoped-run.json"))) missing.add("SCOPED_RUN_CONFIGURATION_MISSING");
  else {
    guard.watch(path.join(selectionRoot, "scoped-run.json")); scoped = scopedRunConfiguration(selectionRoot);
    if (scoped.owner !== config.ownerPrincipalId || scoped.epoch !== config.ownerEpoch) fail("OWNER_BINDING_MISMATCH");
    policy = guard.json(scoped.policyFile);
    const authorityFile = pairSelection?.admissionFile ?? selection?.pointer.authorityFile
      ?? (test ? path.join(root, "authority.json") : null);
    if (!authorityFile || !present(authorityFile)) missing.add("SIGNED_LOCAL_AUTHORITY_MISSING");
    else {
      const authority = guard.json(authorityFile);
      authorityBytesSha256 = guard.watch(authorityFile).sha256;
      if (!test && authority.mode !== "SUPERVISED") fail("PRODUCTION_AUTHORITY_REQUIRED");
      if (test && !authorityFile.startsWith(root + path.sep)) fail("PRIVATE_TEST_AUTHORITY_REQUIRED");
      if (authority.stateRoot !== descriptor.stateRoot || authority.ledgerPath !== config.ledgerPath
        || authority.appSnapshotCommit !== config.appSnapshotCommit || authority.runtimeRootHash !== descriptor.runtime.rootHash
        || authority.scope !== SCOPE || !same(authority.watcherEnvironment, descriptor.watcherEnvironment)
        || authority.releaseBinding !== descriptor.governedRelease.binding || authority.releaseBundle !== descriptor.governedRelease.bundle)
        fail("LOCAL_AUTHORITY_DESCRIPTOR_MISMATCH");
      guard.tree(path.join(authority.stateRoot, "a6-authority-revocations"));
      local = await readAuthenticatedScopedContext({ assignment: { selectionHash: authority.selectionHash, cohort: descriptor.cohort.recordIds },
        owner: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch, now: new Date().toISOString(),
        trusted: { authority, policy, floorRoot: path.join(authority.stateRoot, "a6-authority-revocations"),
          cohort: descriptor.cohort.recordIds, pinnedKeys: dependencies.pinnedKeys } });
      guard.verify();
    }
  }
  const nativeRoot = selection ? path.join(selection.stage.directory, "native-verifier") : test ? input.nativeRuntimeRoot : null;
  if (!nativeRoot) missing.add("SELECTED_NATIVE_VERIFIER_MISSING");
  else {
    if (test && !nativeRoot.startsWith(root + path.sep)) fail("PRIVATE_TEST_NATIVE_REQUIRED");
    for (const name of ["record-control", "gateway", "untrusted", "artifacts"]) {
      const target = path.join(descriptor.stateRoot, name); if (fs.existsSync(target)) guard.tree(target);
    }
    guard.tree(nativeRoot);
    const policies = trustPolicies(descriptor.watcherEnvironment);
    for (const policy of Object.values(policies)) guard.watch(policy.trustStorePath, false);
    selected = await (renewalInputs?inspectPilotReadonlyRenewalContext:inspectPilotReadonlySelectedContext)({ stateRoot: descriptor.stateRoot, nativeRuntimeRoot: nativeRoot,
      watcherRuntimePackageRootHash: descriptor.runtime.rootHash, ...policies });
    guard.verify();
    if (renewalInputs&&selected.renewalAppSnapshotCommit!==config.appSnapshotCommit)fail("RENEWAL_APPLICATION_BINDING_MISMATCH");
    if (selected.registration.controlContractHash !== descriptor.guidance.controlContractHash
      || selected.registration.enforcementBundleHash !== descriptor.guidance.enforcementBundleHash
      || !same(selected.selected.map(record => record.recordId).sort(), [...descriptor.cohort.recordIds].sort())
      || selected.selected.length !== config.expectedSourceCount
      || !same([...new Set(selected.selected.flatMap(record => record.approvedHosts))].sort(), [...descriptor.cohort.hosts].sort())
      || !same([...descriptor.cohort.hosts].sort(), [...config.expectedHosts].sort()))
      fail("NATIVE_DESCRIPTOR_BINDING_MISMATCH");
  }
  const ledgerBytes = guard.watch(config.ledgerPath), ledger = readAcquisitionLedger(config.ledgerPath);
  guard.verify();
  if (ledger.malformed) fail("ACQUISITION_LEDGER_INVALID");
  const testWindow = test && dependencies.testWindow;
  const lapseFile = config.ledgerPath + PROSPECTIVE_WINDOW_LAPSE_SUFFIX;
  if (!testWindow && present(lapseFile)) guard.watch(lapseFile);
  const window = testWindow
    ? readCurrent341PreclaimWindowForTest(dependencies.testWindow, { ledgerPath: config.ledgerPath })
    : inspectRecordedProspectiveWindow(ledgerBytes.bytes, { ledgerPath: config.ledgerPath });
  let finiteAccounting = null, finiteJournalPath = null, finiteJournal = null;
  if (!test && window.window?.schemaVersion === 15) {
    finiteJournalPath = config.ledgerPath + ".prospective-integration-attempts.jsonl";
    assertFiniteLedgerUnlocked(config.ledgerPath);
    finiteJournal = guard.watch(finiteJournalPath);
    finiteAccounting = inspectC265FinitePilotAccounting(window.windows, ledgerBytes.bytes, finiteJournalPath);
    if (finiteAccounting.journalSha256 !== finiteJournal.sha256 || finiteAccounting.ledgerSha256 !== ledgerBytes.sha256)
      fail("FINITE_ACCOUNTING_CAPTURE_MISMATCH");
    assertFiniteAccountingObservation(config.ledgerPath, finiteAccounting, observedAt);
    if (finiteAccounting.pending || finiteAccounting.stopped || finiteAccounting.unsettledClaims)
      missing.add("FINITE_ACCOUNTING_REQUIRES_RECONCILIATION");
    if (!finiteProgrammeMatchesAllocation(window, local?.authority.allocation))
      missing.add("FINITE_SIGNED_ALLOCATION_MISMATCH");
    else assertC265FiniteAllocationPrefix(local.authority.allocation, window, ledgerBytes.bytes);
  }
  if (window.status === "HELD_NOT_RECORDED") missing.add("SOURCE_WINDOW_NOT_RECORDED");
  else if (!["RECORDED_WINDOW_BOUND_METADATA", "CONFINED_TEST_CURRENT_WINDOW_METADATA_ONLY"].includes(window.status))
    missing.add("SOURCE_WINDOW_NOT_CURRENT");
  if (!test) {
    provider = await observeProductionK1Provider(root); guard.verify();
    if (provider.mode === "SOURCE_ADOPTED_READONLY_CAPABILITY") {
      const origin = inspectProductionK1ProviderObservationOrigin(provider);
      if (origin.configSha256 !== config.configSha256 || origin.root !== root
        || origin.ownerPrincipalId !== config.ownerPrincipalId || origin.ownerEpoch !== config.ownerEpoch)
        fail("PROVIDER_CONFIGURATION_MISMATCH");
      missing.delete("HUMAN_CUSTODY_UNQUALIFIED");
      if (!origin.available) missing.add("PROVIDER_AVAILABILITY_NOT_CURRENT");
      if (!origin.approvalLaunchProfileReady) missing.add("PROVIDER_APPROVAL_PROFILE_MISSING");
    }
  }
  if (test && input.workerAnchorFile !== null) {
    if (!input.workerAnchorFile.startsWith(root + path.sep) || dependencies.testAdoption) fail("PRIVATE_TEST_ANCHORS_REQUIRED");
    anchors = guard.json(input.workerAnchorFile);
  } else if (!test || dependencies.testAdoption) {
    const pinnedAdoptionKeys = test ? dependencies.testAdoption.pins : PINNED_PRECLAIM_WORKER_ADOPTION_KEYS;
    const programmeReader = test ? dependencies.testAdoption.readProgramme : readC341AdoptedProgramme;
    workerAdoptionState = await readWorkerAdoption(guard, root, { renewalRoot: root, stateRoot: descriptor.stateRoot, selectionRoot,
      ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch, scope: SCOPE, configSha256: config.configSha256,
      descriptorSha256: descriptor.descriptorSha256, implementationCommit: implementation.commit, implementationInputDigest: implementation.digest,
      appSnapshotCommit: application.commit, applicationInputDigest: application.digest }, pinnedAdoptionKeys, false, programmeReader);
    guard.verify(); workerAdoption = workerAdoptionState?.value ?? null; anchors = workerAdoption?.expected ?? null;
    if (!workerAdoption) missing.add("WORKER_EXPECTED_ADOPTION_UNAVAILABLE");
  }
  if (!anchors) for (const name of ["EXPECTED_WORKER_DEPLOYMENT_MISSING", "EXPECTED_SOURCE_CATALOG_MISSING", "EXPECTED_WORKER_RECORD_CONTROL_MISSING"])
    missing.add(name);
  if (anchors && local && policy && scoped) {
    const localExpected = localWorkerExpected(policy, local);
    const policyBindings = { issuancePolicyHash: await a6IssuancePolicyHash(policy),
      captureStandingPolicyHash: policy.standingPolicy ? digest(policy.standingPolicy) : null,
      recordJudgeDelegation: { status: "NOT_CONFIGURED", hash: null } };
    guard.verify(); workerAdoptionState?.verifyCurrent();
    if (!exact(anchors, ["runtimeVersion", "publicCatalogCanonicalHash", "recordControl", "selection", "authority", "floor", "policyBindings"])
      || !same(anchors.selection, localExpected.selection) || !same(anchors.authority, localExpected.authority)
      || !same(anchors.floor, localExpected.floor) || !same(anchors.policyBindings, policyBindings)
      || (selected && !same(anchors.recordControl, Object.fromEntries(["releaseId", "bundleCanonicalHash", "manifestBytesHash",
        "planCanonicalHash", "controlContractHash", "enforcementBundleHash"].map(key => [key, selected.registration[key]]))))) fail("WORKER_LOCAL_BINDING_MISMATCH");
    worker = await observeWithCurrentWorkerAdoption(workerAdoptionState, () => dependencies.witness({ root: selectionRoot, expected: anchors })); guard.verify();
    if (!worker.authenticated || !worker.activeAuthorityCurrent) missing.add("WORKER_AUTHORITY_NOT_CURRENT");
  } else missing.add("WORKER_WITNESS_UNAVAILABLE");
  const verifyObservation = () => {
    guard.verify();
    pairSelection?.verifyCurrent();
    if (finiteJournalPath) assertFiniteAccountingObservation(config.ledgerPath, finiteAccounting, observedAt);
    const current = new Date(), elapsed = Number(process.hrtime.bigint() - observationMonotonic) / 1e6;
    if (current < observedAt || elapsed > 300000 || Math.abs(current - observedAt - elapsed) > 1000)
      fail("OBSERVATION_EXPIRED_OR_INTERRUPTED");
    if (local && (Date.parse(local.authority.validFrom) > current.getTime() || Date.parse(local.authority.validUntil) <= current.getTime()))
      fail("OBSERVED_LOCAL_AUTHORITY_NOT_CURRENT");
    if (worker) {
      const { signature: _signature, ...unsigned } = worker.witness;
      validateUnsignedAuthorityWitness(unsigned, { now: current, target: test ? null : compiledC341IsolatedTarget() });
    }
    if (identity(directory(root)) !== identity(rootIdentity)
    || [...rootState].some(([file, expected]) => identity(directory(file)) !== expected)
    || [...absent].some(file => fs.existsSync(file)) || fs.existsSync(path.join(selectionRoot, ".selection.lock"))
    || fs.existsSync(database + "-journal") || civilDateOf(new Date()) !== dayState.civilDate
    || identity(fs.lstatSync(applicationRoot, { bigint: true })) !== applicationIdentity
    || identity(fs.lstatSync(implementationRoot, { bigint: true })) !== implementationIdentity
    || captureExactInputs(applicationRoot, config.appSnapshotCommit).digest !== application.digest
    || captureExactInputs(implementationRoot, config.implementationCommit, { generated: test }).digest !== implementation.digest) fail("IMPLEMENTATION_OR_ROOT_CHANGED");
    workerAdoptionState?.verifyCurrent();
    if (provider?.mode === "SOURCE_ADOPTED_READONLY_CAPABILITY") inspectProductionK1ProviderObservationOrigin(provider);
    const currentWindow = testWindow
      ? readCurrent341PreclaimWindowForTest(dependencies.testWindow, { ledgerPath: config.ledgerPath })
      : inspectRecordedProspectiveWindow(ledgerBytes.bytes, { ledgerPath: config.ledgerPath });
    if (!same(currentWindow, window)) fail(testWindow ? "OBSERVED_TEST_WINDOW_CHANGED" : "OBSERVED_SOURCE_WINDOW_CHANGED");
  };
  verifyObservation();
  const stableBindings = { paths: { renewalRoot: root, stateRoot: descriptor.stateRoot, selectionRoot,
    acquisitionLedger: config.ledgerPath, implementationRoot, applicationCheckout: descriptor.runtime.applicationCheckout,
    authorityFile: pairSelection?.admissionFile ?? selection?.pointer.authorityFile
      ?? (test && local ? path.join(root, "authority.json") : null),
    issuancePolicyFile: scoped?.policyFile ?? null, nativeRuntimeRoot: nativeRoot,
    renewalJournal: journalRoot, cycleDays: path.join(journalRoot, "cycle-days"), anchorDays: path.join(journalRoot, "anchor-days"),
    recordJudgeSigningJournal: path.join(journalRoot, "record-judge-signing.jsonl") }, configSha256: config.configSha256, descriptorSha256: descriptor.descriptorSha256,
    appSnapshotCommit: config.appSnapshotCommit, applicationInputDigest: application.digest, implementationCommit: implementation.commit, implementationInputDigest: implementation.digest,
    ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch, civilDate: dayState.civilDate, dayState, scope: SCOPE,
    pointerSha256: selection?.pointerSha256 ?? null, authorityBytesSha256,
    stage: selection ? { selectionHash: selection.stage.selectionHash, manifestDigest: selection.stage.manifestDigest,
      runtimeRootHash: selection.stage.candidate.rootHash, nativeVerifierRootHash: selection.stage.nativeVerifier.rootHash, tupleDigest: tuple.digest } : null,
    local: local ? { authority: local.authority, authorityHash: local.authorityHash,
      floorSequence: local.floorSequence, floorControlHash: local.floorControlHash, policyHash: digest(policy) } : null,
    selected: selected ? { registration: selected.registration, records: selected.selected,
      ...(selected.renewalInputPurpose?{renewalInputPurpose:selected.renewalInputPurpose,renewalInputBindingHash:selected.renewalInputBindingHash}:{}),
      officialHostTrustStoreCanonicalHash: selected.officialHostTrustStoreCanonicalHash,
      watcherTransportTrustStoreCanonicalHash: selected.watcherTransportTrustStoreCanonicalHash } : null,
    nativeLogicalStateSha256,
    ledger: { prefixSha256: ledgerBytes.sha256, starts: ledger.starts }, window,
    ...(finiteAccounting === null ? {} : { finiteAccounting }), workerExpected: anchors, workerAdoption,
    provider: provider?.mode === "SOURCE_ADOPTED_READONLY_CAPABILITY" ? { providerRecordSha256: provider.providerRecordSha256,
      helperBinarySha256: provider.helperBinarySha256, capabilityBinarySha256: provider.capabilityBinarySha256,
      publicKeySpkiSha256: provider.publicKeySpkiSha256, approvalLaunchProfileSha256: provider.approvalLaunchProfileSha256,
      inputIdentitySha256: provider.inputIdentitySha256,
      deviceBindingSha256: provider.capability.deviceBindingSha256,
      accountBindingSha256: provider.capability.accountBindingSha256, expiresAt: provider.expiresAt } : null };
  const observation = snapshot({ schemaVersion: 1, type: "protected-preclaim-context-observation", mode: test ? "TEST_COMPONENT_COMPOSITION_ONLY"
    : externalOnly ? "READ_ONLY_PRODUCTION_EXTERNAL_INPUTS" : "READ_ONLY_PRODUCTION_INPUTS",
    observedAt: new Date().toISOString(), status: "HOLD", missing: [...missing].sort(), stableBindings,
    stableBindingDigest: digest(stableBindings), humanContextDigest: null,
    evidence: { localVerifiedAt: local?.verifiedAt ?? null, nativeObservation: selected, workerObservation: worker, providerObservation: provider },
    executionAuthority: false, claimAllowed: false, launchAllowed: false, deploymentAllowed: false,
    authenticatedProductionProvider: provider?.providerAdopted === true, fullK1Qualified: false, meteredTransitionsQualified: false });
  verifyObservation();
  const associationIdentity = { inputs: guard.externalIdentityDigest(config.stateRoot, config.ledgerPath,
      path.join(root, PRECLAIM_WORKER_ADOPTION_FILE), finiteJournalPath), applicationIdentity, implementationIdentity,
      rootEntries: associationRootEntries(root, config.stateRoot),
      // Independent adoption may replace its one packet. All other root identity and input bytes stay fixed.
      roots: [...rootState].filter(([file]) => file !== config.stateRoot && !file.startsWith(config.stateRoot + path.sep))
        .map(([file, row]) => [file, file === root ? row.split("|").filter((_value,index)=>[0,1,5,6,7].includes(index)).join("|") : row]),
      absent: [...absent].filter(file => file !== config.stateRoot && !file.startsWith(config.stateRoot + path.sep)
        && file !== path.join(root, PRECLAIM_WORKER_ADOPTION_FILE)) };
  observations.set(observation, { verify: verifyObservation, mode: observation.mode, root, config: snapshot(config), stableBindingDigest: observation.stableBindingDigest,
    finiteJournal: finiteJournalPath ? { ...finiteJournal, path: finiteJournalPath } : null,
    associationIdentitySha256: digest(associationIdentity),
    associationIdentityParts: Object.fromEntries(Object.entries(associationIdentity).map(([key,value]) => [key,digest(value)])),
    transitionIdentitySha256: digest({ inputs: guard.externalIdentityDigest(config.stateRoot, config.ledgerPath, finiteJournalPath), applicationIdentity, implementationIdentity,
      roots: [...rootState].filter(([file]) => file !== config.stateRoot && !file.startsWith(config.stateRoot + path.sep)),
      absent: [...absent].filter(file => file !== config.stateRoot && !file.startsWith(config.stateRoot + path.sep)) }),
    externalIdentitySha256: digest({ inputs: guard.externalIdentityDigest(config.stateRoot), applicationIdentity, implementationIdentity,
      roots: [...rootState].filter(([file]) => file !== config.stateRoot && !file.startsWith(config.stateRoot + path.sep)),
      absent: [...absent].filter(file => file !== config.stateRoot && !file.startsWith(config.stateRoot + path.sep)) }) });
  return observation;
}
function assertFiniteLedgerUnlocked(ledgerPath) {
  // lstat also refuses a dangling symlink at the lock path.
  if (fs.lstatSync(ledgerPath + ".lock", { throwIfNoEntry: false })) fail("FINITE_ACCOUNTING_LOCK_HELD");
}

/** Read-only observation fence; a retained lock or future journal event requires reconciliation. */
export function assertFiniteAccountingObservation(ledgerPath, accounting, observedAt) {
  assertFiniteLedgerUnlocked(ledgerPath);
  if (Date.parse(accounting.lastEventAt) > observedAt.getTime()) fail("FINITE_ACCOUNTING_CLOCK_ROLLBACK");
}

/** Comparison of independently captured journals. Only native-proven owned acquisitions can append. */
export function assertFiniteJournalContinuation(before, after, expected = null) {
  if (!before || !after || before.path !== after.path) fail("FINITE_JOURNAL_CONTINUITY_REFUSED");
  if (!expected) {
    if (before.identity !== after.identity || before.sha256 !== after.sha256) fail("FINITE_JOURNAL_CONTINUITY_REFUSED");
    return;
  }
  // Appends can change size and times only. Replacing the inode, permission
  // changes, or rewriting any existing bytes invalidates the original launch.
  const inode = row => row.identity.split("|").filter((_value, index) => [0, 1, 5, 6, 7].includes(index)).join("|");
  if (inode(before) !== inode(after) || !after.bytes.subarray(0, before.bytes.length).equals(before.bytes)
    || after.bytes.length <= before.bytes.length) fail("FINITE_JOURNAL_CONTINUITY_REFUSED");
  const events = after.bytes.subarray(before.bytes.length).toString("utf8").trimEnd().split("\n").map(JSON.parse);
  const claimType = expected.phase === "anchor" ? "ANCHOR_CLAIM" : "SCOPED_CLAIM";
  const outcomeType = expected.phase === "anchor" ? "ANCHOR_OUTCOME" : "SCOPED_OUTCOME";
  const claims = events.filter(row => row.type === claimType);
  const outcomes = events.filter(row => row.type === outcomeType);
  const requests = events.filter(row => row.type === "REQUEST").map(row => row.record);
  if (events.some(row => row.windowId !== expected.windowId || row.at > expected.pausedAt) || claims.length !== expected.sources.length
    || outcomes.length !== claims.length || !same(requests, expected.starts)
    || claims.some(claim => claim.runAttemptId !== expected.attemptId || !expected.sources.some(source =>
      source.sourceId === claim.sourceId && source.url === claim.initialUrl)
      || !outcomes.some(outcome => outcome.attemptId === claim.attemptId))
    || events.some(row => !claims.some(claim => claim.attemptId === (row.type === "REQUEST" ? row.record.acquisition?.attemptId : row.attemptId))))
    fail("FINITE_JOURNAL_CONTINUITY_REFUSED");
  if (expected.nativeDocuments !== undefined) {
    const native = expected.nativeDocuments;
    if (!Array.isArray(native) || native.length !== claims.length
      || new Set(native.map(row => row.sourceId)).size !== claims.length) fail("FINITE_JOURNAL_BODY_ASSOCIATION_REFUSED");
    for (const claim of claims) {
      const source = native.find(row => row.sourceId === claim.sourceId);
      const outcome = outcomes.find(row => row.attemptId === claim.attemptId);
      const bodies = events.filter(row => row.type === "RESPONSE_BODY" && row.attemptId === claim.attemptId);
      if (!Array.isArray(source?.documents) || source.documents.length !== bodies.length
        || !same(source.documents, outcome.documents) || bodies.some((body, index) => {
          const document = source.documents[index];
          return body.status !== 200 || body.complete !== true || body.nextUrl !== null
            || document.phase !== (index === 0 ? "FIRST_PASS" : "CONFIRMATION_PASS")
            || typeof document.receiptSha256 !== "string" || !/^[a-f0-9]{64}$/.test(document.receiptSha256)
            || body.bytesSha256 !== document.bodySha256 || body.byteLength !== document.byteLength;
        })) fail("FINITE_JOURNAL_BODY_ASSOCIATION_REFUSED");
    }
  }
}

/** Read-only check over original collector observations; a proposed append has no transport authority. */
export function assertObservedFiniteJournalContinuation(before, after, expected = null) {
  const previous = observations.get(before), current = observations.get(after);
  if (!previous || !current || previous.root !== current.root) fail("ORIGINAL_OBSERVATION_REQUIRED");
  assertFiniteLedgerUnlocked(current.config.ledgerPath);
  assertFiniteJournalContinuation(previous.finiteJournal, current.finiteJournal, expected);
}

/** Read-only origin/unchanged-input proof, never a freshness lease, provider approval or day-owner constructor. */
export function inspectProtectedPreclaimObservationOrigin(observation) {
  const stored = observations.get(observation);
  if (!stored) fail("ORIGINAL_OBSERVATION_REQUIRED");
  stored.verify();
  return snapshot({ type: "protected-preclaim-observation-origin", originAuthenticated: true,
    mode: stored.mode, root: stored.root, stableBindingDigest: stored.stableBindingDigest,
    externalIdentitySha256: stored.externalIdentitySha256, associationIdentitySha256: stored.associationIdentitySha256,
    associationIdentityParts: stored.associationIdentityParts,
    protectedContextQualified: false, executionAuthority: false, claimAllowed: false, launchAllowed: false,
    limit: "Origin and unchanged captured inputs only. Recollect Worker/source/provider evidence before any irreversible action." });
}
/** Root-only production inspection. Empty independent adoption-key pins prevent credential or network access. */
export function inspectProtectedPreclaimContext(root) {
  return inspect({ root }, { readSelection: readExecutableSelectionContext, pinnedKeys: readC341IsolatedMacContext({ renewalRoot: root })?.pinnedKeys ?? PINNED_CATALOG_PUBLIC_KEYS,
    witness: observeWorkerAuthorityWitness }, false);
}
/** Confined TEST component composition; no supplied callback, pin or anchor can qualify production. */
export function inspectProtectedPreclaimContextForTest(input, dependencies) {
  input = snapshot(input); privateTestRoot(input.root);
  if (!dependencies || typeof dependencies.readSelection !== "function" || !dependencies.witnessDependencies) fail("TEST_DEPENDENCIES_REQUIRED");
  const pins = snapshot(dependencies.pinnedKeys), witness = dependencies.witnessDependencies;
  const witnessDependencies = { pinnedKeys: snapshot(witness.pinnedKeys), fetch: witness.fetch,
    readCredential: witness.readCredential, randomBytes: witness.randomBytes, clock: witness.clock };
  let testAdoption = null;
  if (Object.hasOwn(dependencies, "signedWorkerAdoption")) {
    const value = Object.getOwnPropertyDescriptor(dependencies, "signedWorkerAdoption").value;
    if (input.workerAnchorFile !== null || !value || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) {
      fail("SIGNED_TEST_ADOPTION_REQUIRED");
    }
    const fields = Object.getOwnPropertyDescriptors(value);
    if (!exact(fields, Object.hasOwn(fields, "execution") ? ["programme", "pinnedKeys", "execution"] : ["programme", "pinnedKeys"])
      || Object.values(fields).some(field => !field.enumerable || !Object.hasOwn(field, "value"))) fail("SIGNED_TEST_ADOPTION_REQUIRED");
    const programme = fields.programme.value, adoptionPins = snapshot(fields.pinnedKeys.value);
    if (!exact(adoptionPins, [PRECLAIM_WORKER_ADOPTION_KEY_ID])
      || typeof adoptionPins[PRECLAIM_WORKER_ADOPTION_KEY_ID] !== "string"
      || adoptionPins[PRECLAIM_WORKER_ADOPTION_KEY_ID] === PINNED_PRECLAIM_WORKER_ADOPTION_KEYS[PRECLAIM_WORKER_ADOPTION_KEY_ID]
      || Object.values(witnessDependencies.pinnedKeys).includes(adoptionPins[PRECLAIM_WORKER_ADOPTION_KEY_ID])) {
      fail("SIGNED_TEST_ADOPTION_REQUIRED");
    }
    const readProgramme = () => inspectC341TestProgrammeOrigin(programme, input.root);
    readProgramme();
    const execution = fields.execution?.value;
    const readPair = fields.execution ? async () => {
      const { readCurrent341PreclaimPairForTest } = await import("./test-helpers/scoped-qualification-bootstrap.mjs");
      readProgramme();
      const pair = await readCurrent341PreclaimPairForTest(execution);
      readProgramme();
      return pair;
    } : null;
    testAdoption = { pins: adoptionPins, readProgramme, readPair };
  }
  return inspect(input, { readSelection: dependencies.readSelection, pinnedKeys: pins, testWindow: dependencies.testWindow ?? null,
    testAdoption, witness: request => inspectWorkerAuthorityWitnessForTest(request, witnessDependencies) }, true);
}

/** Internally derives complete observed challenge facts only. This data projection creates no nonce, owner or authority. */
export function projectProtectedPreclaimChallengeContext(observation) {
  const origin = inspectProtectedPreclaimObservationOrigin(observation), b = observation.stableBindings;
  if (!b.stage || !b.local || b.selected?.registration.recordDenominator !== 341 || !b.workerExpected
    || !observation.evidence.workerObservation?.authenticated || !observation.evidence.workerObservation.activeAuthorityCurrent
    || !b.window?.record || b.window.status !== "CONFINED_TEST_CURRENT_WINDOW_METADATA_ONLY"
    || origin.mode !== "TEST_COMPONENT_COMPOSITION_ONLY") fail("COMPLETE_OBSERVED_CHALLENGE_FACTS_REQUIRED");
  return snapshot({ mode: "CONFINED_TEST_OBSERVED_PROJECTION", context: {
    stageDigest: b.stage.selectionHash, manifestDigest: b.stage.manifestDigest, tupleDigest: b.stage.tupleDigest,
    authorityDigest: b.local.authorityHash, floorDigest: digest(b.workerExpected.floor),
    sourceWindowDigest: b.window.recordSha256, implementationCommit: b.implementationCommit,
    protectedContextDigest: origin.stableBindingDigest }, config: observations.get(observation).config,
    executionAuthority: false, claimAllowed: false, launchAllowed: false });
}

/** Root-only original production facts for the original day writer. Data inspection creates no nonce or permit. */
export async function collectProductionK1DayPreparation(root) {
  const observation = await inspect({root},{readSelection:readExecutableSelectionContext,pinnedKeys:PINNED_CATALOG_PUBLIC_KEYS,
    witness:observeWorkerAuthorityWitness},false,false,true);
  return productionK1PreparationFacts(observation, false);
}
/** Fixed one-shot post-registration read. The original adoption and Worker verifiers remain authoritative. */
export async function collectProductionK1RegisteredAssociation(root) {
  if (arguments.length !== 1) fail("EXACT_INPUT_REQUIRED");
  const observation=await inspect({root},{readSelection:readExecutableSelectionContext,pinnedKeys:PINNED_CATALOG_PUBLIC_KEYS,
    witness:observeWorkerAuthorityWitness},false,true,false);
  return productionK1PreparationFacts(observation,true);
}
/** Root-only external facts during a private owner's already-observed native transition; no preclaim or execution authority. */
export async function collectProductionK1ExternalPreparation(root) {
  const observation = await inspect({ root }, { readSelection: readExecutableSelectionContext, pinnedKeys: readC341IsolatedMacContext({ renewalRoot: root })?.pinnedKeys ?? PINNED_CATALOG_PUBLIC_KEYS,
    witness: observeWorkerAuthorityWitness }, false, true, true);
  return productionK1PreparationFacts(observation, true);
}
function productionK1PreparationFacts(observation, externalOnly) {
  inspectProtectedPreclaimObservationOrigin(observation);
  const stored = observations.get(observation), b = observation.stableBindings, config = stored.config;
  if (stored.mode !== (externalOnly ? "READ_ONLY_PRODUCTION_EXTERNAL_INPUTS" : "READ_ONLY_PRODUCTION_INPUTS")) fail("PRODUCTION_OBSERVATION_REQUIRED");
  const missing = new Set(observation.missing.filter(code =>
    !["PRODUCTION_TUPLE_UNQUALIFIED", "METERED_TRANSITION_BINDING_UNQUALIFIED"].includes(code)));
  if (config.activation !== "ACTIVE" || config.signingPath !== "K1_SUPERVISED"
    || config.expectedSourceCount !== 2 || config.maximumStarts !== 4) missing.add("PRODUCTION_CONFIGURATION_INACTIVE");
  const provider = observation.evidence.providerObservation, worker = observation.evidence.workerObservation;
  if (!b.stage || !b.local || b.selected?.registration.recordDenominator !== 341 || !b.workerExpected
    || !worker?.authenticated || !worker.activeAuthorityCurrent) missing.add("PRODUCTION_CONTEXT_INCOMPLETE");
  if (!provider?.providerAdopted || !provider.available || !provider.approvalLaunchProfileReady)
    missing.add("PRODUCTION_PROVIDER_INCOMPLETE");
  if (b.window.status !== "RECORDED_WINDOW_BOUND_METADATA" || !b.window.window
    || b.window.lapseRecordingRequired || b.window.lapseWitnessed) missing.add("PRODUCTION_WINDOW_NOT_CURRENT");
  if (b.window.window?.schemaVersion !== 15 || !b.finiteAccounting) missing.add("FINITE_PRODUCTION_ACCOUNTING_REQUIRED");
  const allowance = b.window.reservation, window = b.window.window, history = b.window.history;
  if (!allowance || !window || !history
    || allowance.totalStarts + config.maximumStarts > Math.min(window.operatingCeiling, window.globalCeiling)
    || allowance.nonProgrammeStarts + config.maximumStarts > allowance.generalCeiling
    || !b.finiteAccounting
    || b.finiteAccounting.programmeStarts - b.finiteAccounting.scopedStarts + config.maximumStarts > A6_FINITE_PILOT_DESIGN.generalMaximum
    || history.phaseStarts.anchor + config.maximumStarts > window.phaseMaxima.anchor)
    missing.add("PRODUCTION_FULL_ALLOWANCE_UNAVAILABLE");
  const expiry = [b.local?.authority.validUntil, b.window.window?.expiresAt, provider?.expiresAt]
    .map(value => typeof value === "string" ? Date.parse(value) : NaN);
  const validExpiry = expiry.every(Number.isFinite) ? Math.min(...expiry) : null;
  if (validExpiry === null || validExpiry <= Date.now()) missing.add("PRODUCTION_CONTEXT_EXPIRED");
  const { dayState, ...externalBindings } = b;
  const { finiteAccounting: _finiteAccounting, ...stableTransitionBindings } = externalBindings;
  const associationContinuity = { ...stableTransitionBindings, nativeLogicalStateSha256: null, ledger: null,
    selected: b.selected ? { ...b.selected, registration: null,renewalInputPurpose:null,renewalInputBindingHash:null } : null,
    workerExpected: b.workerExpected ? { ...b.workerExpected, recordControl: null } : null, workerAdoption: null,
    window: { status: b.window.status, window: b.window.window ?? null, recordSha256: b.window.recordSha256 ?? null,
      lapseWitnessed: b.window.lapseWitnessed ?? null, lapseRecordingRequired: b.window.lapseRecordingRequired ?? null } };
  const facts = snapshot({ missing: [...missing].sort(), config, dayState,
    context: b.stage && b.local && b.workerExpected && b.window.recordSha256 ? {
      stageDigest: b.stage.selectionHash, manifestDigest: b.stage.manifestDigest, tupleDigest: b.stage.tupleDigest,
      authorityDigest: b.local.authorityHash, floorDigest: digest(b.workerExpected.floor),
      sourceWindowDigest: b.window.recordSha256, implementationCommit: b.implementationCommit,
      protectedContextDigest: observation.stableBindingDigest } : null,
    externalFactsSha256: digest(externalBindings), externalIdentitySha256: stored.externalIdentitySha256,
    transitionFactsSha256: digest({ ...stableTransitionBindings, nativeLogicalStateSha256: null, ledger: null,
      window: { status: b.window.status, window: b.window.window ?? null, recordSha256: b.window.recordSha256 ?? null,
        lapseWitnessed: b.window.lapseWitnessed ?? null, lapseRecordingRequired: b.window.lapseRecordingRequired ?? null } }),
    transitionIdentitySha256: stored.transitionIdentitySha256,
    associationContinuitySha256: digest(associationContinuity),
    associationSuccessorContinuitySha256: digest({ ...associationContinuity,
      workerExpected: associationContinuity.workerExpected ? { ...associationContinuity.workerExpected, runtimeVersion: null } : null }),
    associationIdentitySha256:stored.associationIdentitySha256,
    workerAdoption: b.workerAdoption,
    registeredNativeContext:b.selected?.registration??null,
    adoptedWorkerRecordControl:b.workerExpected?.recordControl??null,
    adoptionPacketSha256:b.workerAdoption?.packetSha256??null,
    acquisitionLedgerSha256: b.ledger.prefixSha256,
    nativeLogicalStateSha256: b.nativeLogicalStateSha256,
    providerRecordSha256: provider?.providerRecordSha256 ?? null, publicKeySpkiSha256: provider?.publicKeySpkiSha256 ?? null,
    minimumExpiresAt: validExpiry === null ? null : new Date(validExpiry).toISOString(),
    executionAuthority: false, claimAllowed: false, launchAllowed: false, fullK1Qualified: false });
  return Object.freeze({ ...facts, ...(externalOnly ? { type: "PRODUCTION_EXTERNAL_TRANSITION_DATA_ONLY" } : {}), observation });
}
