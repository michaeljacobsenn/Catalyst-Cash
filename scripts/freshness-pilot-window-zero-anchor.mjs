// Window zero owns one finite FULL capture. Its comparison supplies no day claim.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { launchAnchorCapture } from "./freshness-anchor-launcher.mjs";
import { assertK1OriginalFiniteFullStartSuffix } from "./freshness-k1-full-starts.mjs";
import { inspectOriginalFullHttpsInputTrace } from "./freshness-k1-original-full-input-contract.mjs";
import { assertOriginalFullPredictionConnection } from "./freshness-k1-full-prediction-connection.mjs";
import { k1ManagedInventory } from "./freshness-pilot-day-state.mjs";
import { readPilotEnvironmentDescriptor, productionCaptureCommand, trustPolicies } from "./freshness-pilot-environment.mjs";
import { assertFiniteJournalContinuation } from "./freshness-pilot-protected-context.mjs";
import { inspectPilotReadonlyLogicalState, inspectPilotReadonlyRetentionBoundary } from "./freshness-pilot-readonly-snapshot.mjs";
import { claimWindowZeroAnchorCapture } from "./freshness-pilot-window-zero-permit.mjs";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";

const SHA = /^[a-f0-9]{64}$/u;
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const same = (left, right) => canonicalCatalogJson(left) === canonicalCatalogJson(right);
const fail = code => { throw Object.assign(new Error("window-zero FULL: " + code), { code }); };
const owners = new WeakMap();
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
    starts: pause.starts.length, ledgerSha256: pause.ledger.sha256, journalSha256: pause.journal.sha256,
    logicalStateSha256: logicalAfter.logicalStateSha256, inputsSha256, comparedTables: comparison.comparedTables,
    comparedArtifacts: comparison.artifactCount, executionAuthority: false, dayClaimAllowed: false, counted: false };
  claim.finish(outcome);
  return Object.freeze(outcome);
}

/** Fixed command. It stops at the compared FULL and can never run SCOPED. */
export async function runWindowZeroAnchorCapture(input) {
  const claim = await claimWindowZeroAnchorCapture(input), { request } = claim;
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
    return await compareSettledCapture(owner, result, descriptor);
  } finally { owners.delete(request); }
}
