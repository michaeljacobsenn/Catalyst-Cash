// Window zero owns one finite FULL capture. Its comparison supplies no day claim.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { launchAnchorCapture } from "./freshness-anchor-launcher.mjs";
import { assertK1OriginalFiniteFullStartSuffix } from "./freshness-k1-full-starts.mjs";
import { inspectOriginalFullHttpsInputTrace } from "./freshness-k1-original-full-input-contract.mjs";
import { assertOriginalFullPredictionConnection } from "./freshness-k1-full-prediction-connection.mjs";
import { captureLivenessCredential, k1ManagedInventory } from "./freshness-pilot-day-state.mjs";
import { readPilotEnvironmentDescriptor, productionCaptureCommand, readPinnedProofSpec, recordJudgeCustody, trustPolicies } from "./freshness-pilot-environment.mjs";
import { assertAnchorCaptureMetered, assertOriginalPilotAnchorReceipt } from "./freshness-pilot-anchor-build.mjs";
import { snapshotRecordJudgeSigningRequest } from "./freshness-record-signing-reservation.mjs";
import { assertFiniteJournalContinuation } from "./freshness-pilot-protected-context.mjs";
import { inspectPilotReadonlyLogicalState, inspectPilotReadonlyRetentionBoundary } from "./freshness-pilot-readonly-snapshot.mjs";
import { claimWindowZeroAnchorCapture, openWindowZeroLivenessReconciliation } from "./freshness-pilot-window-zero-permit.mjs";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";

const SHA = /^[a-f0-9]{64}$/u;
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const same = (left, right) => canonicalCatalogJson(left) === canonicalCatalogJson(right);
const fail = code => { throw Object.assign(new Error("window-zero FULL: " + code), { code }); };
const owners = new WeakMap();
const signingAssemblies = new WeakMap();
const fileLimit = 16 * 1024 * 1024;

function fileSnapshot(file) {
  const stamp = () => {
    const stat = fs.lstatSync(file, { bigint: true });
    return ["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "nlink"].map(key => String(stat[key])).join("|");
  };
  const identity = stamp(), bytes = readK1PrivateReleaseFile(file, fileLimit);
  if (stamp() !== identity) fail("WINDOW_ZERO_FULL_INPUT_CHANGED");
  return { path: file, bytes, sha256: digest(bytes), identity };
}

function inventory(root) { return [...k1ManagedInventory(root)]; }
function sameFile(before, after) { return before.identity === after.identity && before.sha256 === after.sha256; }
function preserve(directory, filename, value) {
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  if (bytes.length > fileLimit) fail("WINDOW_ZERO_FULL_EVIDENCE_TOO_LARGE");
  const file = path.join(directory, filename);
  const fd = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const parent = fs.openSync(directory, fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  return digest(bytes);
}

function activeOwner(request) {
  const owner = owners.get(request);
  if (!owner) fail("WINDOW_ZERO_FULL_OWNER_REQUIRED");
  if (Math.abs(Date.now() - owner.wall - Number(process.hrtime.bigint() - owner.monotonic) / 1e6) > 1000)
    fail("WINDOW_ZERO_FULL_CLOCK_CHANGED");
  return owner;
}

export function revalidatePilotK1OriginalFullProductionLaunch(request) {
  const owner = activeOwner(request);
  if (owner.phase !== "READY") fail("WINDOW_ZERO_FULL_LAUNCH_REUSED");
  owner.phase = "DISPATCH_PENDING";
  return owner.claim.childClaim;
}

export function assertPilotK1OriginalFullProductionLaunch(request) {
  const owner = activeOwner(request);
  if (owner.phase !== "DISPATCH_PENDING") fail("WINDOW_ZERO_FULL_LAUNCH_REUSED");
  owner.claim.verifyBeforeDispatch();
  if (!same(inventory(request.stateRoot), owner.filesBefore)) fail("WINDOW_ZERO_FULL_START_STATE_CHANGED");
  owner.phase = "DISPATCHED";
}

export async function observePilotK1OriginalFullRetention(request, frame, pid) {
  const owner = activeOwner(request);
  if (owner.phase !== "DISPATCHED" || !Number.isSafeInteger(pid) || pid < 1 || frame.schemaVersion !== 1
    || frame.pid !== pid || frame.ppid !== process.pid || frame.nonce !== request.nonce
    || frame.atRestRuntimeRootHash !== request.runtimeRootHash || frame.observationProtocolHash !== request.observationProtocolHash
    || frame.executionAuthority !== false || !SHA.test(frame.inputPrefix?.sha256 || "")
    || !Number.isFinite(Date.parse(frame.pausedAt)) || Date.parse(frame.pausedAt) > Date.now()
    || Date.now() - Date.parse(frame.pausedAt) > 10000) fail("WINDOW_ZERO_FULL_PAUSE_REFUSED");
  owner.phase = "OBSERVING";
  owner.claim.assertChildPid(pid);
  const ledger = fileSnapshot(request.ledgerPath), journal = fileSnapshot(owner.journal.path);
  const starts = assertK1OriginalFiniteFullStartSuffix({ beforeBytes: owner.ledger.bytes, afterBytes: ledger.bytes,
    attemptId: frame.attemptId, startedAt: owner.claim.startedAt, completedAt: frame.pausedAt,
    expectedHosts: owner.claim.config.expectedHosts, expectedSources: request.sourceUrls, recordedWindow: owner.claim.recordedWindow });
  const input = inspectOriginalFullHttpsInputTrace({ inputTrace: frame.inputTrace, trace: frame.trace, attemptId: frame.attemptId,
    stateRoot: request.stateRoot, prefix: frame.inputPrefix, terminal: false, starts, bindings: request.sourceUrls });
  const nativeDocuments = frame.trace.filter(row => row.method === "recordObservation").map(row => ({
    sourceId: row.arguments[1].sourceId, documents: row.arguments[1].evidence.documents.map(document => ({
      phase: document.phase, bodySha256: document.rawContentHash, byteLength: document.rawByteLength, receiptSha256: document.receiptCanonicalHash,
    })),
  }));
  if (nativeDocuments.length !== 2 || nativeDocuments.some(row => row.documents.length !== 1 || !input.transportProfile.records.some(record =>
    record.sourceId === row.sourceId && record.rawBodyHash === row.documents[0].bodySha256
    && record.rawBodyByteLength === row.documents[0].byteLength))) fail("WINDOW_ZERO_FULL_BODY_JOURNAL_REFUSED");
  assertFiniteJournalContinuation(owner.journal, journal, { phase: "anchor", windowId: owner.claim.recordedWindow.window.windowId,
    attemptId: frame.attemptId, pausedAt: frame.pausedAt, sources: request.sourceUrls, starts, nativeDocuments });
  const files = inventory(request.stateRoot);
  const logical = await inspectPilotReadonlyRetentionBoundary(request.stateRoot);
  owner.pause = { frame, logical, files, ledger, journal, starts, pid };
  owner.phase = "PAUSE_OBSERVED";
}

export function assertPilotK1OriginalFullProductionRetentionAck(request) {
  const owner = activeOwner(request), pause = owner.pause;
  if (owner.phase !== "PAUSE_OBSERVED" || !pause) fail("WINDOW_ZERO_FULL_ACK_REFUSED");
  owner.claim.assertChildPid(pause.pid);
  if (fs.lstatSync(request.ledgerPath + ".lock", { throwIfNoEntry: false })
    || !sameFile(pause.ledger, fileSnapshot(request.ledgerPath)) || !sameFile(pause.journal, fileSnapshot(owner.journal.path))
    || !same(inventory(request.stateRoot), pause.files)) fail("WINDOW_ZERO_FULL_PAUSE_CHANGED");
  owner.phase = "ACK_SENT";
}

async function compareSettledCapture(owner, result, descriptor) {
  const { claim, pause, request } = owner, terminal = result.fullFrame, proof = result.proof;
  if (owner.phase !== "ACK_SENT" || !terminal || !proof || result.status !== 4 || result.signal !== null
    || result.timedOut || result.spawnFailed || result.proofError || result.fullProtocolError || result.settlementUnknown
    || result.fullPauseCount !== 1 || result.fullFrameCount !== 1 || result.pid !== pause.pid
    || terminal.schemaVersion !== 1 || terminal.pid !== pause.pid || terminal.ppid !== process.pid || terminal.nonce !== request.nonce
    || terminal.atRestRuntimeRootHash !== request.runtimeRootHash || terminal.observationProtocolHash !== request.observationProtocolHash
    || terminal.attempt?.attemptId !== pause.frame.attemptId || terminal.attempt.runKind !== "FULL"
    || terminal.diagnosticError !== null || terminal.ledgerClosed !== true || terminal.released !== true || terminal.retentionAcknowledgments !== 1
    || terminal.executionAuthority !== false || terminal.captureAllowed !== false || terminal.counted !== false
    || terminal.accounting?.phase !== "CLOSED" || terminal.accounting.fullAttemptId !== pause.frame.attemptId
    || terminal.accounting.appendedStarts !== pause.starts.length
    || !same(terminal.inputPrefix, pause.frame.inputPrefix)
    || !same(terminal.trace.slice(0, pause.frame.trace.length), pause.frame.trace)
    || !same(terminal.inputTrace.slice(0, pause.frame.inputTrace.length), pause.frame.inputTrace)
    || proof.pid !== result.pid || proof.ledgerPath !== request.ledgerPath || proof.maximumStarts !== 4
    || proof.campaign !== "pilot-record-anchor-capture" || proof.accountingModule !== path.join(request.runtimeRoot, "lib/acquisition-grant-ledger.mjs")
    || proof.openingStarts !== request.openingStarts || proof.capRefusals.length !== 0)
    fail("WINDOW_ZERO_FULL_SETTLEMENT_REFUSED");
  const assertClosed = () => {
    claim.assertChildPid(pause.pid);
    if (["-wal", "-shm", "-journal"].some(suffix => fs.lstatSync(path.join(request.stateRoot, "catalog-control.sqlite") + suffix, { throwIfNoEntry: false }))
      || fs.lstatSync(path.join(request.stateRoot, ".run-lock"), { throwIfNoEntry: false })
      || fs.lstatSync(request.ledgerPath + ".lock", { throwIfNoEntry: false })
      || !sameFile(pause.ledger, fileSnapshot(request.ledgerPath)) || !sameFile(pause.journal, fileSnapshot(owner.journal.path)))
      fail("WINDOW_ZERO_FULL_SETTLEMENT_CHANGED");
  };
  assertClosed();
  const input = inspectOriginalFullHttpsInputTrace({ inputTrace: terminal.inputTrace, trace: terminal.trace,
    attemptId: pause.frame.attemptId, stateRoot: request.stateRoot, prefix: terminal.inputPrefix, terminal: true,
    starts: pause.starts, bindings: request.sourceUrls });
  const filesAfter = inventory(request.stateRoot), logicalAfter = await inspectPilotReadonlyLogicalState(request.stateRoot);
  const policies = trustPolicies(descriptor.watcherEnvironment);
  const proofBytes = readK1PrivateReleaseFile(request.proofPath, 64 * 1024);
  const { capRefusals, ...rawProof } = proof;
  if (capRefusals.length || !same(JSON.parse(proofBytes), rawProof)) fail("WINDOW_ZERO_FULL_PROOF_CHANGED");
  const comparisonInputs = {
    witnessInput: { attemptId: pause.frame.attemptId, before: owner.logicalBefore.logicalState, trace: terminal.trace,
      completedAt: terminal.completedAt, stateRoot: request.stateRoot, witnessRoot: request.stateRoot, gatewayWitnessRoot: request.stateRoot,
      runtimeRoot: request.runtimeRoot, runtimeRootHash: request.runtimeRootHash, ...policies, expectedAppCommit: descriptor.appSnapshotCommit,
      provider: { kind: "ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS", inputTrace: terminal.inputTrace, prefix: terminal.inputPrefix },
      governedBundleRoot: descriptor.governedRelease.bundle, governedReceiptPath: descriptor.governedRelease.binding },
    originalInputs: input.originalInputs, policies, logicalAtRetention: pause.logical.logicalState, logicalAfter: logicalAfter.logicalState,
    filesBefore: owner.filesBefore, filesAtRetention: pause.files, filesAfter, proofPath: request.proofPath, proofBytes: proofBytes.toString("utf8"),
  };
  const inputsSha256 = preserve(claim.outcomeDirectory, "anchor.comparison-inputs.json", {
    type: "window-zero-original-full-inputs", comparisonInputs, executionAuthority: false, counted: false,
  });
  const comparison = await assertOriginalFullPredictionConnection(comparisonInputs);
  assertClosed();
  if (!same(inventory(request.stateRoot), filesAfter)) fail("WINDOW_ZERO_FULL_FINAL_INVENTORY_CHANGED");
  const outcome = { state: "CAPTURE_COMPARED", attemptId: pause.frame.attemptId, completedAt: terminal.completedAt,
    starts: pause.starts.length, openingStarts: request.openingStarts, openingLedgerSha256: owner.ledger.sha256,
    ledgerSha256: pause.ledger.sha256, journalSha256: pause.journal.sha256,
    logicalStateSha256: logicalAfter.logicalStateSha256, inputsSha256, comparedTables: comparison.comparedTables,
    comparedArtifacts: comparison.artifactCount, executionAuthority: false, dayClaimAllowed: false, counted: false };
  claim.finish(outcome);
  return { outcome: Object.freeze(outcome), comparison, assertClosed, filesAfter };
}

/** A single genuine in-process binding. A saved receipt or cloned token cannot start signing. */
export function takeWindowZeroSigningAssembly(token, comparison) {
  const owner = signingAssemblies.get(token);
  if (!owner || owner.comparison !== comparison) fail("WINDOW_ZERO_SIGNING_ASSEMBLY_REQUIRED");
  signingAssemblies.delete(token);
  owner.verify();
  return owner;
}

async function signAndReportWindowZeroAnchor(owner, descriptor, settled) {
  const { claim, request } = owner, { outcome, comparison } = settled;
  const policy = claim.basis.policy;
  const role = policy.roleKeys.judge, assigned = descriptor.recordJudge;
  if (role.credentialId !== assigned.credentialId || policy.roles.judgePrincipalId !== assigned.principalId
    || policy.releaseBinding !== descriptor.governedRelease.binding || policy.stateRoot !== request.stateRoot)
    fail("WINDOW_ZERO_SIGNING_POLICY_MISMATCH");
  const verify = () => { settled.assertClosed(); claim.verifyAfterCapture(outcome); };
  const verifyBeforeSign = () => {
    verify();
    if (!same(inventory(request.stateRoot), settled.filesAfter)) fail("WINDOW_ZERO_SIGNING_ROOT_CHANGED");
  };
  verifyBeforeSign();
  const credential = await captureLivenessCredential();
  if (credential.identity !== claim.credential?.identity) fail("WINDOW_ZERO_LIVENESS_CREDENTIAL_CHANGED");
  const manifest = JSON.parse(fs.readFileSync(descriptor.capture.boundedPilotManifest, "utf8"));
  const proofSpec = readPinnedProofSpec(descriptor.proofSpec);
  const generatedAt = new Date().toISOString(), stagingDirectory = descriptor.anchors.stagingDirectory;
  const { deriveOriginalFullComparedUnsignedAssembly, assembleOriginalWindowZeroAnchor } = await import("./freshness-k1-full-native-views.mjs");
  const preview = await deriveOriginalFullComparedUnsignedAssembly({ comparison, generatedAt, evaluationClocks: Array(12).fill(generatedAt),
    proofSpec, guidance: descriptor.guidance, stagingDirectory });
  const metering = assertAnchorCaptureMetered({ ledgerPath: request.ledgerPath, beforeBytesSha256: owner.ledger.sha256,
    expectedHosts: claim.config.expectedHosts, expectedSourceCount: 2, maximumStarts: 4 });
  const token = Object.freeze({});
  const deferred = [];
  const signed = new Set();
  let tail = Promise.resolve(), custody = null;
  const signRecordJudge = input => {
    const item = snapshotRecordJudgeSigningRequest(input);
    const operation = tail.then(async () => {
      verifyBeforeSign();
      if (signed.size !== item.index || item.index < 0 || item.index > 1 || signed.has(item.binding.recordId)
        || !preview.recordIds.includes(item.binding.recordId) || item.binding.sources.length !== 1
        || !request.sourceIds.includes(item.binding.sources[0].sourceId) || item.approvedAt !== generatedAt
        || item.binding.surfaceId !== "REWARDS_CATALOG" || item.resolution.errors.length || item.resolution.warnings.length
        || digest(JSON.stringify(item.bridge.document)) !== preview.unsignedBridgeHash)
        fail("WINDOW_ZERO_SIGNING_REQUEST_MISMATCH");
      const reservationSha256 = preserve(claim.outcomeDirectory, "anchor.sign-" + item.index + ".intent.json", {
        type: "window-zero-record-judge-signing-reservation", recordId: item.binding.recordId,
        bindingSha256: digest(canonicalCatalogJson(item.binding)), generatedAt, attemptId: outcome.attemptId,
        captureInputsSha256: outcome.inputsSha256, executionAuthority: false,
      });
      custody ??= await recordJudgeCustody({ runtimeRoot: request.runtimeRoot, ...assigned, stateRoot: request.stateRoot,
        trustPolicy: trustPolicies(descriptor.watcherEnvironment).officialHostTrustPolicy, appSnapshotCommit: descriptor.appSnapshotCommit,
        releaseBindingHash: policy.releaseBindingHash, expectedPublicKey: role.publicKeySpkiBase64 });
      verifyBeforeSign();
      const acknowledgement = await custody.sign({ ...item, proofAttemptId: outcome.attemptId });
      signed.add(item.binding.recordId);
      preserve(claim.outcomeDirectory, "anchor.sign-" + item.index + ".outcome.json", {
        type: "window-zero-record-judge-signing-outcome", recordId: item.binding.recordId, reservationSha256,
        acknowledgementSha256: digest(canonicalCatalogJson(acknowledgement)), executionAuthority: false,
      });
      return acknowledgement;
    });
    deferred.push(operation);
    tail = operation;
    return operation;
  };
  verifyBeforeSign();
  preserve(claim.outcomeDirectory, "anchor.signing.intent.json", {
    type: "window-zero-anchor-signing-intent", attemptId: outcome.attemptId, inputsSha256: outcome.inputsSha256,
    generatedAt, recordIds: preview.recordIds, unsignedBridgeHash: preview.unsignedBridgeHash, maximumSignatures: 2,
    executionAuthority: false,
  });
  signingAssemblies.set(token, { comparison, verify, signRecordJudge, metering, inputs: {
    generatedAt, evaluationClocks: Array(22).fill(generatedAt), proofSpec, guidance: descriptor.guidance, stagingDirectory,
  } });
  let receipt;
  try { receipt = await assembleOriginalWindowZeroAnchor(comparison, token); }
  finally { signingAssemblies.delete(token); await Promise.allSettled(deferred); }
  assertOriginalPilotAnchorReceipt(receipt);
  verify();
  if (signed.size !== 2 || receipt.bindingCount !== 2 || receipt.readerAccepted !== true) fail("WINDOW_ZERO_SIGNED_ANCHOR_REFUSED");
  preserve(claim.outcomeDirectory, "anchor.signing.outcome.json", {
    type: "window-zero-signed-anchor-outcome", attemptId: outcome.attemptId, captureInputsSha256: outcome.inputsSha256,
    receipt, executionAuthority: false,
  });
  const { buildWindowZeroScopedCaptureLiveness, deliverScopedCaptureLivenessReport } = await import("./freshness-capture-liveness-report.mjs");
  const report = await buildWindowZeroScopedCaptureLiveness({ attemptId: outcome.attemptId, receipt, policy, sourceGroups: manifest.sourceGroups });
  const { readC341IsolatedMacContext } = await import("./freshness-c341-isolated-context.mjs");
  readC341IsolatedMacContext({ stateRoot: policy.stateRoot });
  verify();
  preserve(claim.outcomeDirectory, "anchor.liveness.report.json", report);
  const currentCredential = await captureLivenessCredential();
  if (currentCredential.identity !== credential.identity) fail("WINDOW_ZERO_LIVENESS_CREDENTIAL_CHANGED");
  verify();
  const result = await deliverScopedCaptureLivenessReport({ report, policy,
    token: readK1PrivateReleaseFile(credential.file, 1024).toString("utf8").trim(), beforeDispatch: verify });
  verify();
  if (result.status !== "MATCHED") fail("WINDOW_ZERO_LIVENESS_DELIVERY_HELD");
  const readbackSha256 = preserve(claim.outcomeDirectory, "anchor.liveness.outcome.json", {
    type: "window-zero-initial-worker-liveness-outcome", attemptId: outcome.attemptId,
    captureInputsSha256: outcome.inputsSha256, receipt: result.receipt, executionAuthority: false,
  });
  return Object.freeze({ ...outcome, state: "INITIAL_LIVENESS_MATCHED", signedRecords: signed.size, readbackSha256 });
}

async function executeWindowZeroAnchor(input, completeLiveness) {
  const claim = await claimWindowZeroAnchorCapture(input, { requireLiveness: completeLiveness }), { request } = claim;
  const descriptor = readPilotEnvironmentDescriptor(input.root);
  const ledger = fileSnapshot(request.ledgerPath), journal = fileSnapshot(request.ledgerPath + ".prospective-integration-attempts.jsonl");
  const filesBefore = inventory(request.stateRoot), logicalBefore = await inspectPilotReadonlyLogicalState(request.stateRoot);
  if (ledger.sha256 !== claim.ledgerSha256 || journal.sha256 !== claim.journalSha256 || logicalBefore.logicalStateSha256 !== claim.expectedRoot)
    fail("WINDOW_ZERO_FULL_INITIAL_BINDING_CHANGED");
  claim.verifyBeforeDispatch();
  const owner = { claim, request, phase: "READY", ledger, journal, filesBefore, logicalBefore, pause: null,
    wall: Date.now(), monotonic: process.hrtime.bigint() };
  owners.set(request, owner);
  try {
    const result = await launchAnchorCapture({ runtimeRoot: request.runtimeRoot, stateRoot: request.stateRoot, ledgerPath: request.ledgerPath,
      proofPath: request.proofPath, entry: path.join(request.runtimeRoot, "run.mjs"), args: productionCaptureCommand({ descriptor, config: claim.config }),
      watcherEnvironment: { ...descriptor.watcherEnvironment, CC_REPO: descriptor.runtime.applicationCheckout },
      inherited: { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME ?? "" },
      timeoutMs: descriptor.capture.timeoutMs, maximumStarts: 4, preloadByArgument: true, originalWindowZero: request });
    preserve(claim.outcomeDirectory, "anchor.raw-child.json", { result, executionAuthority: false, counted: false });
    const settled = await compareSettledCapture(owner, result, descriptor);
    return completeLiveness ? await signAndReportWindowZeroAnchor(owner, descriptor, settled) : settled.outcome;
  } finally { owners.delete(request); }
}

/** Fixed command. It stops at the compared FULL and can never run SCOPED. */
export function runWindowZeroAnchorCapture(input) { return executeWindowZeroAnchor(input, false); }

/** The actual initial anchor route under the separately dated permit. */
export function runWindowZeroAnchorWorkflow(input) { return executeWindowZeroAnchor(input, true); }

/** Reconcile a consumed delivery after process loss. This path has no producer or signer. */
export async function reconcileWindowZeroAnchorLiveness(root) {
  if (arguments.length !== 1) fail("WINDOW_ZERO_LIVENESS_ROOT_REQUIRED");
  const recovered = await openWindowZeroLivenessReconciliation(root);
  const { evidence, report, policy, capture } = recovered;
  if (recovered.confirmation) return Object.freeze({ status: "MATCHED", recovered: true, counted: false });
  const { readC341IsolatedMacContext } = await import("./freshness-c341-isolated-context.mjs");
  readC341IsolatedMacContext({ stateRoot: policy.stateRoot });
  const credential = await captureLivenessCredential();
  const token = readK1PrivateReleaseFile(credential.file, 1024).toString("utf8").trim();
  const { reconcileScopedCaptureLivenessReport } = await import("./freshness-capture-liveness-report.mjs");
  const outcomeName = "anchor.liveness.outcome.json";
  const beforeDispatch = () => {
    recovered.verify();
    if (fs.lstatSync(path.join(evidence, outcomeName), { throwIfNoEntry: false })
      || token !== readK1PrivateReleaseFile(credential.file, 1024).toString("utf8").trim())
      fail("WINDOW_ZERO_LIVENESS_RECOVERY_CHANGED");
    preserve(evidence, "anchor.liveness.recovery.intent.json", {
      type: "window-zero-liveness-recovery-intent", attemptId: report.attemptId,
      method: "GET", captureInputsSha256: capture.inputsSha256, executionAuthority: false,
    });
  };
  const result = await reconcileScopedCaptureLivenessReport({ report, policy, token, beforeDispatch });
  recovered.verify();
  if (result.status !== "MATCHED") return Object.freeze({ status: "HOLD", reason: result.reason, counted: false });
  preserve(evidence, outcomeName, { type: "window-zero-initial-worker-liveness-outcome", attemptId: report.attemptId,
    captureInputsSha256: capture.inputsSha256, receipt: result.receipt, executionAuthority: false });
  return Object.freeze({ status: "MATCHED", recovered: true, counted: false });
}
