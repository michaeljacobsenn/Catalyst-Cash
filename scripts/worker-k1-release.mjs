// Permit-bound successor for the existing Worker release ledger. A provider's
// response is never enough to confirm a write. Each write is claimed before I/O.
import fs from "node:fs";
import path from "node:path";
import { attestationDirectory, activeReleaseAttempt, confirmPublish, evaluateReleasePreflight,
  gatherPreflightFacts, reserveAttestation, settleC341WorkerRecoveryStage } from "./release-preflight.mjs";
import { assertK1PermitCurrent, assertK1WorkerArtifact, assertK1WorkerNativeRequest, readK1PrivateReleaseFile,
  releaseCanonical, releaseHash } from "./worker-k1-release-permit.mjs";
import { assertC341RollbackVersion, assertK1Predecessor, assertK1ServingDeployment, assertK1StagedVersion, prepareK1WorkerVersion }
  from "./worker-k1-release-provider.mjs";
import { stagedConfigFrom } from "./release-artifact-contract.mjs";
import { c341GenesisAssignmentMatchesPolicy } from "../worker/src/routes/catalogControlK1PilotPurpose.js";

function record(dir, name, value) {
  const fd = fs.openSync(path.join(dir, name + ".json"), "wx", 0o600);
  try {
    fs.writeFileSync(fd, releaseCanonical(value) + "\n");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const parent = fs.openSync(dir, "r");
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}

function read(dir, name) {
  try { return JSON.parse(readK1PrivateReleaseFile(path.join(dir, name + ".json"), 4096)); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function matchAttempt(attempt, attestation, permit) {
  if (!attempt || attempt.workerPermitSha256 !== permit.sha256 || attempt.commit !== permit.commit
    || attempt.contentHash !== permit.bundleSha256 || attempt.actor !== permit.actor
    || (attestation && attempt.nonce !== attestation.nonce)) throw new Error("K1_WORKER_RELEASE_ATTEMPT_DRIFT");
}

function releaseClaimRoot(attestationDir, permit) {
  const dir = path.join(attestationDir, "k1-worker-releases", permit.approvalId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (fs.realpathSync(dir) !== dir || !stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077) {
    throw new Error("K1_WORKER_PRIVATE_RELEASE_DIRECTORY_REQUIRED");
  }
  return dir;
}

function readArtifact(root, permit, facts) {
  assertK1WorkerArtifact(permit, facts);
  if (facts.worktreeDirtyPaths.length !== 0
    || releaseHash(stagedConfigFrom(facts.deployableContent.sourceConfig.bytes)) !== permit.stagedConfigSha256) {
    throw new Error("K1_WORKER_STAGED_CONFIG_DRIFT");
  }
  const module = fs.readFileSync(path.join(root, ".release-bundle", "worker", "index.js"));
  if (releaseHash(module) !== permit.moduleSha256) throw new Error("K1_WORKER_MODULE_DRIFT");
  return module;
}

function requireAllowed(permit, operation, clock) {
  assertK1PermitCurrent(permit, clock());
  if (!permit.operations.includes(operation)) throw new Error("K1_WORKER_OPERATION_NOT_PERMITTED");
}

const ISO = ms => new Date(ms).toISOString();
const expectedSchedules = ["0 4 * * *", "17 * * * *", "30 13 * * *", "30 14 * * *"];
const sha = data => releaseHash(releaseCanonical(data));

function readVerifiedC341RecoveryStage(root, target) {
  const receipt = settleC341WorkerRecoveryStage({ root,
    permit: { approvalId: target.approvalId, sha256: target.permitSha256 }, readOnly: true });
  if (!receipt || sha(receipt) !== target.receiptSha256 || receipt.versionId !== target.versionId
    || receipt.moduleSha256 !== target.moduleSha256 || receipt.bindingsSha256 !== target.bindingsSha256) {
    throw new Error("K1_WORKER_C341_RECOVERY_STAGE_NOT_VERIFIED");
  }
}

/** Recovery uses the previously guarded module and an independently dated decision. */
export async function runC341PostBootstrapRollback({
  root, permit, provider, verifyMigrationStatus, readRollbackState, reconcile = false, clock = Date.now,
}) {
  if (Object.hasOwn(permit, "targetDigest")) throw new Error("K1_WORKER_ISOLATED_ROLLBACK_REQUIRES_SEPARATE_CUSTODY");
  if (!reconcile) assertK1PermitCurrent(permit, clock());
  const evidence = attestationDirectory(root);
  const original = path.join(evidence, "k1-worker-releases", permit.rolloutApprovalId);
  const upload = read(original, "upload");
  const staged = read(original, "staged");
  const activated = read(original, "activated");
  if (!upload || !staged || !activated || sha(upload) !== permit.uploadReceiptSha256
    || sha(activated) !== permit.activationReceiptSha256
    || [upload, staged, activated].some(entry => entry.permitSha256 !== permit.rolloutPermitSha256
      || entry.attemptId !== staged.attemptId)
    || staged.versionId !== permit.activated.versionId || activated.versionId !== staged.versionId
    || activated.deploymentId !== permit.activatedDeploymentId) throw new Error("K1_WORKER_C341_ORIGINAL_ROLLOUT_CHANGED");
  const target = activated.recoveryTarget;
  if (!target || ["versionId", "moduleSha256", "bindingsSha256"].some(key => target[key] !== permit.recoveryTarget[key])) {
    throw new Error("K1_WORKER_C341_ROLLBACK_TARGET_NOT_BOUND");
  }
  readVerifiedC341RecoveryStage(root, target);
  const dir = releaseClaimRoot(evidence, permit);
  const pregenesis = permit.type === "catalyst-c341-worker-pregenesis-rollback";
  const label = pregenesis ? "pregenesis-rollback" : "post-bootstrap-rollback";
  const claim = read(dir, label);
  const expected = { permitSha256: permit.sha256, snapshotSha256: permit.snapshotSha256,
    from: permit.activatedDeploymentId, target: permit.recoveryTarget.versionId };
  if (reconcile ? !claim || sha(claim) !== sha(expected) : claim !== null) {
    throw new Error("K1_WORKER_C341_ROLLBACK_CLAIM_REFUSED");
  }
  let originalFacts = null;
  const verifyRetainedState = async () => {
    if (typeof readRollbackState !== "function" || await readRollbackState(originalFacts) !== permit.snapshotSha256) {
      throw new Error("K1_WORKER_C341_ROLLBACK_SNAPSHOT_CHANGED");
    }
  };
  const tag = "k1-" + permit.approvalId + "-rollback";
  const verifyTarget = async () => assertC341RollbackVersion(permit, permit.recoveryTarget,
    await provider.readVersion(permit.recoveryTarget.versionId), "RECOVERY_READ_ONLY");
  const targetFacts = await verifyTarget();
  const verifyOriginal = async () => assertC341RollbackVersion(permit, permit.activated,
    await provider.readVersion(permit.activated.versionId), "ACTIVE");
  if (pregenesis) {
    originalFacts = await verifyOriginal();
    if (permit.soleDeploymentWriter !== true || originalFacts.databaseId !== targetFacts.databaseId
      || releaseCanonical(originalFacts.purpose) !== releaseCanonical({ ...targetFacts.purpose, mode: "ACTIVE" })
      || !await c341GenesisAssignmentMatchesPolicy(originalFacts.assignment, originalFacts.purpose, originalFacts.policy)) {
      throw new Error("K1_WORKER_C341_ROLLBACK_DATABASE_OR_ASSIGNMENT_DRIFT");
    }
  }
  if (!reconcile) {
    if (typeof verifyMigrationStatus !== "function") throw new Error("K1_WORKER_STRICT_MIGRATION_CHECK_REQUIRED");
    await verifyMigrationStatus();
    if (!pregenesis) await verifyOriginal();
    await verifyRetainedState();
    assertK1ServingDeployment(await provider.readDeployment(), permit.activated.versionId, permit.activatedDeploymentId);
    assertK1PermitCurrent(permit, clock());
    record(dir, label, expected);
    await provider.deploy(permit.recoveryTarget.versionId, tag);
  }
  const deployment = await provider.readDeployment();
  assertK1ServingDeployment(deployment, permit.recoveryTarget.versionId);
  if (deployment.annotations?.["workers/message"] !== tag || deployment.id === permit.activatedDeploymentId) {
    throw new Error("K1_WORKER_C341_ROLLBACK_READBACK_CHANGED");
  }
  await verifyTarget();
  await verifyRetainedState();
  const result = { ...expected, deploymentId: deployment.id, state: "C341_ROLLED_BACK_PUBLICATION_HELD" };
  const receiptLabel = pregenesis ? "pregenesis-rolled-back" : "post-bootstrap-rolled-back";
  const retained = read(dir, receiptLabel);
  if (!retained) record(dir, receiptLabel, result);
  else if (sha(retained) !== sha(result)) throw new Error("K1_WORKER_C341_ROLLBACK_READBACK_CHANGED");
  return result;
}

export async function runK1WorkerRelease({
  root, permit, delta, provider, operation, reconcile = false, clock = Date.now,
  facts = () => gatherPreflightFacts({ root, destination: "worker", workerPermitSha256: permit.sha256 }),
  verifyMigrationStatus, readRollbackState, nativeRequest = null,
}) {
  if (permit.c341 && Object.hasOwn(permit.c341, "targetDigest")) throw new Error("K1_WORKER_ISOLATED_RELEASE_REQUIRES_SEPARATE_CUSTODY");
  if (!["upload", "activate", "rollback"].includes(operation) || !permit.operations.includes(operation)) {
    throw new Error("K1_WORKER_OPERATION_NOT_PERMITTED");
  }
  // Read-only reconciliation can retrieve truth after expiry. No expired
  // decision can send a new request or advance to the next write.
  assertK1WorkerNativeRequest(permit, nativeRequest, delta.recordControl);
  if (!reconcile) requireAllowed(permit, operation, clock);
  const attestationDir = attestationDirectory(root);
  const dir = releaseClaimRoot(attestationDir, permit);
  const basis = facts();
  const module = readArtifact(root, permit, basis);
  const ledger = { root, destination: "worker", workerPermitSha256: permit.sha256, currentFacts: facts };
  const pending = () => activeReleaseAttempt(ledger);
  const predecessor = await provider.readVersion(permit.predecessor.versionId);
  assertK1Predecessor(permit, predecessor);
  const prepared = attemptId => prepareK1WorkerVersion({ permit, predecessor, module, delta,
    tag: "k1-" + attemptId.slice("worker-".length) });
  const recheckArtifact = () => assertK1WorkerArtifact(permit, facts());
  const exactReadback = async (versionId, plan) => {
    const version = await provider.readVersion(versionId);
    assertK1StagedVersion(permit, version, plan, versionId);
    return version;
  };
  const verifyStrictMigrations = async () => {
    if (typeof verifyMigrationStatus !== "function") throw new Error("K1_WORKER_STRICT_MIGRATION_CHECK_REQUIRED");
    await verifyMigrationStatus();
  };
  const beforeMutation = async plan => {
    await verifyStrictMigrations();
    assertK1ServingDeployment(await provider.readDeployment(), permit.predecessor.versionId, permit.predecessor.deploymentId);
    if (plan.monitorEnabled
      && releaseCanonical((await provider.readSchedules()).sort()) !== releaseCanonical([...expectedSchedules].sort())) {
      throw new Error("K1_WORKER_MONITOR_TRIGGERS_DRIFT");
    }
  };
  const stageOnly = permit.c341?.mode === "RECOVERY_READ_ONLY";
  const verifyStagedRecovery = async () => {
    const target = permit.c341?.recoveryTarget;
    if (!target) return;
    readVerifiedC341RecoveryStage(root, target);
    const purpose = delta.c341;
    assertC341RollbackVersion({ ...purpose, purpose }, target, await provider.readVersion(target.versionId), "RECOVERY_READ_ONLY");
  };

  if (operation === "upload") {
    const oldClaim = read(dir, "upload");
    let attemptId;
    if (reconcile) {
      const alreadyStaged = stageOnly ? settleC341WorkerRecoveryStage({ root, permit, readOnly: true }) : null;
      if (alreadyStaged) {
        if (oldClaim?.attemptId !== alreadyStaged.attemptId || oldClaim.permitSha256 !== permit.sha256)
          throw new Error("K1_WORKER_UPLOAD_RECONCILIATION_UNBOUND");
        await exactReadback(alreadyStaged.versionId, await prepared(alreadyStaged.attemptId));
        return { state: "STAGED_HELD", ...alreadyStaged };
      }
      const attempt = pending();
      matchAttempt(attempt, basis.attestation, permit);
      attemptId = attempt.attemptId;
      if (oldClaim?.attemptId !== attemptId || oldClaim.permitSha256 !== permit.sha256) {
        throw new Error("K1_WORKER_UPLOAD_RECONCILIATION_UNBOUND");
      }
    } else {
      if (oldClaim) throw new Error("K1_WORKER_UPLOAD_ALREADY_CLAIMED");
      // Reject the whole version/role shape before spending a reservation.
      await beforeMutation(await prepared("worker-" + permit.approvalId));
      requireAllowed(permit, operation, clock);
      const live = facts();
      assertK1WorkerArtifact(permit, live, live.attestation?.actor);
      if (live.attestation?.workerPermitSha256 !== permit.sha256
        || (permit.nativeHandoff && !/^[0-9a-f]{64}$/.test(live.attestation.preparedLaneProofSha256 || ""))
        || !evaluateReleasePreflight({ ...live, now: ISO(clock()) }).ok) throw new Error("K1_WORKER_REQUIRED_RELEASE_PREFLIGHT_FAILED");
      // The same gate is rechecked under the existing release ledger lock.
      const currentFacts = () => {
        const fresh = facts();
        assertK1WorkerArtifact(permit, fresh, fresh.attestation?.actor);
        requireAllowed(permit, operation, clock);
        if (!evaluateReleasePreflight({ ...fresh, now: ISO(clock()) }).ok
          || fresh.attestation.nonce !== live.attestation.nonce || fresh.attestation.workerPermitSha256 !== permit.sha256
          || fresh.attestation.preparedLaneProofSha256 !== live.attestation.preparedLaneProofSha256) throw new Error("K1_WORKER_RELEASE_PREFLIGHT_CHANGED");
        return fresh;
      };
      attemptId = reserveAttestation({ ...ledger, facts: live, currentFacts, now: ISO(clock()) }).attemptId;
      record(dir, "upload", { attemptId, permitSha256: permit.sha256 });
    }

    const plan = await prepared(attemptId);
    recheckArtifact();
    if (!reconcile) requireAllowed(permit, operation, clock);
    const versionId = reconcile
      ? await provider.findStagedVersion(plan.tag)
      : (await provider.upload(plan.payload)).id;
    const version = await exactReadback(versionId, plan);
    assertK1ServingDeployment(await provider.readDeployment(), permit.predecessor.versionId, permit.predecessor.deploymentId);
    const receipt = { attemptId, versionId: version.id, permitSha256: permit.sha256 };
    const saved = read(dir, "staged");
    if (!saved) record(dir, "staged", receipt);
    else if (sha(receipt) !== sha(saved)) throw new Error("K1_WORKER_STAGED_RECEIPT_DRIFT");
    if (stageOnly) {
      const verifiedStage = settleC341WorkerRecoveryStage({ root, permit, receipt: { ...receipt, moduleSha256: permit.moduleSha256,
        bindingsSha256: plan.bindingsSha256, servingDeploymentId: permit.predecessor.deploymentId,
        servingVersionId: permit.predecessor.versionId } });
      return { state: "STAGED_HELD", ...verifiedStage };
    }
    return { state: "STAGED_HELD", ...receipt };
  }

  const staged = read(dir, "staged");
  const upload = read(dir, "upload");
  if (!staged || staged.permitSha256 !== permit.sha256 || upload?.attemptId !== staged.attemptId
    || upload.permitSha256 !== permit.sha256) throw new Error("K1_WORKER_VERIFIED_STAGE_REQUIRED");
  const plan = await prepared(staged.attemptId);
  await exactReadback(staged.versionId, plan);

  if (operation === "activate") {
    const attempt = pending();
    const priorReceipt = read(dir, "activated");
    if (!reconcile || !priorReceipt) matchAttempt(attempt, basis.attestation, permit);
    const claimed = read(dir, "activate");
    if (reconcile) {
      if (claimed?.attemptId !== staged.attemptId || claimed.permitSha256 !== permit.sha256) {
        throw new Error("K1_WORKER_ACTIVATION_RECONCILIATION_UNBOUND");
      }
    } else {
      if (claimed) throw new Error("K1_WORKER_ACTIVATION_ALREADY_CLAIMED");
      await verifyStagedRecovery();
      await beforeMutation(plan);
      recheckArtifact();
      requireAllowed(permit, operation, clock);
      record(dir, "activate", { attemptId: staged.attemptId, permitSha256: permit.sha256 });
      await provider.deploy(staged.versionId, plan.tag);
    }
    const deployment = await provider.readDeployment();
    assertK1ServingDeployment(deployment, staged.versionId);
    if (deployment.id === permit.predecessor.deploymentId || deployment.annotations?.["workers/message"] !== plan.tag) {
      throw new Error("K1_WORKER_ACTIVATION_READBACK_DRIFT");
    }
    const receipt = { ...staged, deploymentId: deployment.id,
      ...(permit.c341?.recoveryTarget ? { recoveryTarget: permit.c341.recoveryTarget } : {}) };
    if (!priorReceipt) record(dir, "activated", receipt);
    else if (sha(priorReceipt) !== sha(receipt)) throw new Error("K1_WORKER_ACTIVATION_RECEIPT_DRIFT");
    const confirmed = facts().publishedLedger.worker;
    if (!(reconcile && confirmed?.attemptId === staged.attemptId)) {
      confirmPublish({ ...ledger, attemptId: staged.attemptId, now: ISO(clock()) });
    } else matchAttempt(confirmed, null, permit);
    return { state: "DEPLOYED_ADOPTION_AND_PILOT_HELD", ...receipt };
  }

  const activated = read(dir, "activated");
  if (!activated || activated.attemptId !== staged.attemptId || activated.permitSha256 !== permit.sha256
    || activated.versionId !== staged.versionId || typeof readRollbackState !== "function") {
    throw new Error("K1_WORKER_ROLLBACK_STATE_REQUIRED");
  }
  matchAttempt(facts().publishedLedger.worker, null, permit);
  const tag = plan.tag + "-rollback";
  const claimed = read(dir, "rollback");
  let snapshotSha256 = claimed?.snapshotSha256;
  const verifyDurable = async () => {
    const durable = await readRollbackState();
    if (durable?.paused !== true || sha(durable.schedules) !== sha(expectedSchedules)
      || !/^[0-9a-f]{64}$/.test(durable.recordsSha256 || "")) {
      throw new Error("K1_WORKER_ROLLBACK_REQUIRES_HELD_DURABLE_STATE");
    }
    return sha(durable);
  };
  if (reconcile) {
    if (claimed?.attemptId !== staged.attemptId || claimed.permitSha256 !== permit.sha256) {
      throw new Error("K1_WORKER_ROLLBACK_RECONCILIATION_UNBOUND");
    }
  } else {
    if (claimed) throw new Error("K1_WORKER_ROLLBACK_ALREADY_CLAIMED");
    await verifyStrictMigrations();
    snapshotSha256 = await verifyDurable();
    assertK1ServingDeployment(await provider.readDeployment(), staged.versionId, activated.deploymentId);
    recheckArtifact();
    requireAllowed(permit, operation, clock);
    record(dir, "rollback", { attemptId: staged.attemptId, permitSha256: permit.sha256, snapshotSha256 });
    await provider.deploy(permit.predecessor.versionId, tag);
  }
  const restored = await provider.readDeployment();
  assertK1ServingDeployment(restored, permit.predecessor.versionId);
  if (restored.id === permit.predecessor.deploymentId || restored.annotations?.["workers/message"] !== tag
    || await verifyDurable() !== snapshotSha256) throw new Error("K1_WORKER_ROLLBACK_RECONCILIATION_REQUIRED");
  assertK1Predecessor(permit, await provider.readVersion(permit.predecessor.versionId));
  const receipt = { ...staged, restoredVersionId: permit.predecessor.versionId, deploymentId: restored.id };
  const saved = read(dir, "rolled-back");
  if (!saved) record(dir, "rolled-back", receipt);
  else if (sha(saved) !== sha(receipt)) throw new Error("K1_WORKER_ROLLBACK_RECEIPT_DRIFT");
  return { state: "ROLLED_BACK_PILOT_HELD", ...receipt };
}
