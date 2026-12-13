// A production permit is a separate signed decision. Local release attestation
// proves the artifact but cannot supply this authority.
import { createHash, createPublicKey, verify } from "node:crypto";
import fs from "node:fs";
import { compiledC341IsolatedTarget } from "../shared/c341IsolatedPilotTarget.js";
import { WORKER_207_PUBLICATION_HOLD } from "./worker-release-baseline-207.mjs";

export const K1_WORKER_RELEASE_ACCOUNT = "3dd82966616ac69a088bd19f7f96eb3d";
export const K1_WORKER_RELEASE_ID = "e7ffd53cb73d46e6800f0d4cb4f622a7";
export const K1_WORKER_RELEASE_NAME = "catalystcash-api";
export const K1_WORKER_RELEASE_DATABASE = "624abdaa-25bd-432a-a12b-39e2dbd7530e";
export const K1_WORKER_RELEASE_HOLD = WORKER_207_PUBLICATION_HOLD;
const K1_RELEASE_SIGNER = "catalystcash-worker-expected-adoption-v1";
const C341_ROLLBACK_SIGNER = "catalystcash-c341-worker-rollback-v1";
const K1_RELEASE_SIGNER_WINDOW = Object.freeze({
  start: Date.parse("2026-11-19T13:34:59.702Z"),
  end: Date.parse("2026-12-02T20:09:37.000Z"),
});
// An approved dated C341 candidate may bind one exact purpose and release interval.
const C341_RELEASE_SIGNER_SCOPE = null;
const C341_ISOLATED_RELEASE_SIGNER = "catalystcash-c341-isolated-release-v1";
const C341_ISOLATED_RELEASE_SIGNER_SCOPE = null;
const C341_ISOLATED_RELEASE_KEYS = Object.freeze({});
const C341_ISOLATED_STOP_SIGNER = "catalystcash-c341-isolated-stop-v1";
const C341_ISOLATED_STOP_SIGNER_SCOPE = null;
const C341_ISOLATED_STOP_KEYS = Object.freeze({});
export const K1_WORKER_RELEASE_KEYS = Object.freeze({
  [K1_RELEASE_SIGNER]: `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfVeytrA3Po39w7TTnCgISclA4Abu
iQnDd+i1KPaIgD8PREGgKESdmAabYKyXXRTz2gCYFCc/+KLJKxBSd25E2w==
-----END PUBLIC KEY-----`,
});
// Later dated adoption only. The existing release signer cannot authorize this operation.
const C341_ROLLBACK_KEYS = Object.freeze({});

const hex = /^[0-9a-f]{64}$/;
const commit = /^[0-9a-f]{40}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const actors = ["repository-owner", "release-writer"];
const phases = ["upload", "activate", "rollback"];

export function exactKeys(value, names) {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
}

export function releaseHash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function releaseCanonical(value) {
  return JSON.stringify(value, (_key, field) => field && typeof field === "object" && !Array.isArray(field)
    ? Object.fromEntries(Object.keys(field).sort().map(key => [key, field[key]])) : field);
}

function iso(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function assertK1PermitCurrent(permit, at = Date.now()) {
  if (!Number.isFinite(at) || at < Date.parse(permit.effectiveAt) || at >= Date.parse(permit.expiresAt)) {
    throw new Error("K1_WORKER_PERMIT_OUTSIDE_WINDOW");
  }
}

export function verifyK1WorkerPermit(packet, { keyring = K1_WORKER_RELEASE_KEYS } = {}) {
  const isolatedDigest = packet?.body?.c341?.targetDigest;
  const isolated = isolatedDigest === undefined ? null : compiledC341IsolatedTarget();
  if (isolatedDigest !== undefined && (!isolated || isolated.targetDigest !== isolatedDigest
    || packet?.keyId !== C341_ISOLATED_RELEASE_SIGNER || keyring !== C341_ISOLATED_RELEASE_KEYS)) {
    throw new Error("K1_WORKER_ISOLATED_RELEASE_HELD");
  }
  if (!isolated && packet?.keyId === C341_ISOLATED_RELEASE_SIGNER) throw new Error("K1_WORKER_ISOLATED_RELEASE_HELD");
  if (!exactKeys(packet, ["body", "keyId", "signature"]) || typeof packet.keyId !== "string"
    || !Object.hasOwn(keyring, packet.keyId)) throw new Error(K1_WORKER_RELEASE_HOLD);
  const { body } = packet;
  const purposeRelease = body?.schemaVersion === 2 && body.type === "catalyst-c341-k1-worker-release";
  if (!exactKeys(body, ["type", "schemaVersion", "accountId", "workerId", "workerName", "actor", "approvalId",
    "effectiveAt", "expiresAt", "commit", "sourceSha256", "bundleSha256", "moduleSha256", "stagedConfigSha256",
    "predecessor", "assignmentSha256", "bindingDeltaSha256", "operations", "nativeHandoff", ...(purposeRelease ? ["c341"] : [])])
    || (!purposeRelease && (body.type !== "catalyst-k1-worker-release" || body.schemaVersion !== 1))
    || body.accountId !== (isolated?.accountId ?? K1_WORKER_RELEASE_ACCOUNT)
    || body.workerId !== (isolated?.workerId ?? K1_WORKER_RELEASE_ID)
    || body.workerName !== (isolated?.workerName ?? K1_WORKER_RELEASE_NAME) || !actors.includes(body.actor)
    || typeof body.approvalId !== "string" || !uuid.test(body.approvalId)
    || typeof body.commit !== "string" || !commit.test(body.commit)
    || !iso(body.effectiveAt) || !iso(body.expiresAt)
    || Date.parse(body.expiresAt) <= Date.parse(body.effectiveAt)
    || Date.parse(body.expiresAt) - Date.parse(body.effectiveAt) > 86_400_000
    || ![body.sourceSha256, body.bundleSha256, body.moduleSha256, body.stagedConfigSha256,
      body.assignmentSha256, body.bindingDeltaSha256].every(v => typeof v === "string" && hex.test(v))
    || !exactKeys(body.predecessor, ["versionId", "deploymentId", "moduleSha256", "bindingsSha256"])
    || ![body.predecessor.versionId, body.predecessor.deploymentId].every(v => typeof v === "string" && uuid.test(v))
    || ![body.predecessor.moduleSha256, body.predecessor.bindingsSha256].every(v => typeof v === "string" && hex.test(v))
    || !Array.isArray(body.operations) || (!purposeRelease && ![2, 3].includes(body.operations.length))
    || !body.operations.every((op, i) => op === phases[i])) throw new Error("K1_WORKER_PERMIT_INVALID");
  const activeC341 = purposeRelease && body.c341?.mode === "ACTIVE";
  if (purposeRelease && (!exactKeys(body.c341, ["purposeCoreId", "descriptorSha256", "mode",
    ...(activeC341 ? ["recoveryTarget"] : []), ...(isolated ? ["targetDigest", "attestationSha256", "networkReadbackSha256"] : [])])
    || (isolated && (isolated.purposeCoreId !== body.c341.purposeCoreId
      || ![body.c341.attestationSha256, body.c341.networkReadbackSha256].every(value => hex.test(value))))
    || !hex.test(body.c341.purposeCoreId) || !hex.test(body.c341.descriptorSha256)
    || !["ACTIVE", "RECOVERY_READ_ONLY"].includes(body.c341.mode) || (!activeC341 && body.nativeHandoff !== null)
    || body.operations.join() !== (activeC341 ? "upload,activate" : "upload"))) {
    throw new Error("K1_WORKER_C341_RELEASE_PERMIT_INVALID");
  }
  if (activeC341) {
    const target = body.c341.recoveryTarget;
    if (!exactKeys(target, ["versionId", "approvalId", "receiptSha256", "permitSha256", "moduleSha256", "bindingsSha256"])
      || !uuid.test(target.versionId) || !uuid.test(target.approvalId) || target.approvalId === body.approvalId
      || target.versionId === body.predecessor.versionId || target.moduleSha256 !== body.moduleSha256
      || ![target.receiptSha256, target.permitSha256, target.bindingsSha256].every(value => hex.test(value))) {
      throw new Error("K1_WORKER_C341_RECOVERY_TARGET_REQUIRED");
    }
  }
  if (body.nativeHandoff !== null && (!exactKeys(body.nativeHandoff, ["predecessorPacketSha256", "presenceAttemptSha256"])
    || !hex.test(body.nativeHandoff.predecessorPacketSha256)
    || !hex.test(body.nativeHandoff.presenceAttemptSha256))) throw new Error("K1_WORKER_NATIVE_HANDOFF_INVALID");

  if (isolated) {
    const scope = C341_ISOLATED_RELEASE_SIGNER_SCOPE;
    if (!exactKeys(scope, ["targetDigest", "purposeCoreId", "effectiveAt", "expiresAt"])
      || scope.targetDigest !== isolated.targetDigest || scope.purposeCoreId !== isolated.purposeCoreId
      || !iso(scope.effectiveAt) || !iso(scope.expiresAt) || scope.effectiveAt >= scope.expiresAt
      || body.effectiveAt < scope.effectiveAt || body.expiresAt > scope.expiresAt) {
      throw new Error("K1_WORKER_ISOLATED_RELEASE_SIGNER_SCOPE_REFUSED");
    }
  }
  if (packet.keyId === K1_RELEASE_SIGNER) {
    if (purposeRelease) {
      const scope = C341_RELEASE_SIGNER_SCOPE;
      if (!exactKeys(scope, ["purposeCoreId", "effectiveAt", "expiresAt"])
        || scope.purposeCoreId !== body.c341.purposeCoreId
        || !iso(scope.effectiveAt) || !iso(scope.expiresAt) || scope.effectiveAt >= scope.expiresAt
        || body.effectiveAt < scope.effectiveAt || body.expiresAt > scope.expiresAt) {
        throw new Error("K1_WORKER_C341_RELEASE_SIGNER_SCOPE_REFUSED");
      }
    } else if (Date.parse(body.effectiveAt) < K1_RELEASE_SIGNER_WINDOW.start
      || Date.parse(body.expiresAt) > K1_RELEASE_SIGNER_WINDOW.end) {
      throw new Error("K1_WORKER_RELEASE_SIGNER_WINDOW_REFUSED");
    }
  }
  const key = createPublicKey(keyring[packet.keyId]);
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    || typeof packet.signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(packet.signature)) {
    throw new Error("K1_WORKER_PERMIT_SIGNATURE_INVALID");
  }
  const bytes = Buffer.from(releaseCanonical(body));
  const signature = Buffer.from(packet.signature, "base64url");
  if (signature.toString("base64url") !== packet.signature
    || !verify("sha256", bytes, { key, dsaEncoding: "ieee-p1363" }, signature)) {
    throw new Error("K1_WORKER_PERMIT_SIGNATURE_INVALID");
  }
  return Object.freeze({ ...body, predecessor: Object.freeze({ ...body.predecessor }),
    ...(purposeRelease ? { c341: Object.freeze({ ...body.c341, ...(activeC341
      ? { recoveryTarget: Object.freeze({ ...body.c341.recoveryTarget }) } : {}) }) } : {}),
    operations: Object.freeze([...body.operations]), nativeHandoff: body.nativeHandoff && Object.freeze({ ...body.nativeHandoff }),
    sha256: releaseHash(bytes) });
}

// The command's inputs are fixed, protected local files. Keep the reference
// bound through the read and disallow symlinks and multiple hard links.
export function readK1PrivateReleaseFile(path, maximum) {
  if (fs.realpathSync(path) !== path) throw new Error("K1_WORKER_PROTECTED_FILE_REQUIRED");
  const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.uid !== BigInt(process.getuid()) || before.nlink !== 1n
      || (before.mode & 0o077n) || before.size > BigInt(maximum)) throw new Error("K1_WORKER_PROTECTED_FILE_REQUIRED");
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd, { bigint: true });
    const named = fs.lstatSync(path, { bigint: true });
    const fields = ["dev", "ino", "mode", "uid", "nlink", "size", "mtimeNs", "ctimeNs"];
    if (BigInt(bytes.length) !== before.size || fields.some(k => before[k] !== after[k] || before[k] !== named[k])) {
      throw new Error("K1_WORKER_PROTECTED_FILE_CHANGED");
    }
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

export function readK1WorkerPermit(path) {
  // Default hold happens before touching a credential or production path.
  if (Object.keys(K1_WORKER_RELEASE_KEYS).length === 0) throw new Error(K1_WORKER_RELEASE_HOLD);
  return verifyK1WorkerPermit(JSON.parse(readK1PrivateReleaseFile(path, 32 * 1024)));
}

/** Sealed target and its own dated trust are required before reading a private permit. */
export function readC341IsolatedWorkerPermit(path) {
  const target = compiledC341IsolatedTarget();
  if (!target || !Object.hasOwn(C341_ISOLATED_RELEASE_KEYS, C341_ISOLATED_RELEASE_SIGNER))
    throw new Error("K1_WORKER_ISOLATED_RELEASE_HELD");
  return verifyK1WorkerPermit(JSON.parse(readK1PrivateReleaseFile(path, 32 * 1024)),
    { keyring: C341_ISOLATED_RELEASE_KEYS });
}

export function verifyC341WorkerRollbackPermit(packet, { keyring = C341_ROLLBACK_KEYS } = {}) {
  const isolatedDigest = packet?.body?.targetDigest;
  const isolated = isolatedDigest === undefined ? null : compiledC341IsolatedTarget();
  if (isolatedDigest !== undefined && (!isolated || isolated.targetDigest !== isolatedDigest
    || keyring !== C341_ISOLATED_STOP_KEYS)) throw new Error("K1_WORKER_ISOLATED_STOP_HELD");
  const signer = isolated ? C341_ISOLATED_STOP_SIGNER : C341_ROLLBACK_SIGNER;
  if (!exactKeys(packet, ["body", "keyId", "signature"]) || packet.keyId !== signer
    || !Object.hasOwn(keyring, packet.keyId)) throw new Error("K1_WORKER_C341_ROLLBACK_HELD");
  const { body } = packet;
  const pregenesis = body?.type === "catalyst-c341-worker-pregenesis-rollback" && body.schemaVersion === 2;
  const version = value => exactKeys(value, ["versionId", "moduleSha256", "bindingsSha256"])
    && uuid.test(value.versionId) && hex.test(value.moduleSha256) && hex.test(value.bindingsSha256);
  if (!exactKeys(body, ["type", "schemaVersion", "accountId", "workerId", "workerName", "actor", "approvalId",
    "effectiveAt", "expiresAt", "commit", "purposeCoreId", "descriptorSha256", "assignmentIdentity", "lifecycleId",
    "rolloutApprovalId", "rolloutPermitSha256", "uploadReceiptSha256", "activationReceiptSha256", "activatedDeploymentId",
    "activated", "recoveryTarget", "snapshotSha256", "pauseReceiptSha256",
    ...(pregenesis ? ["databaseId", "firstDayUntil", "noticeReadbackSha256", "soleDeploymentWriter"] : []),
    ...(isolated ? ["targetDigest", "networkReadbackSha256", "tickStateSha256", ...(!pregenesis ? ["databaseId"] : [])] : [])])
    || (isolated && (body.databaseId !== isolated.databaseId || body.purposeCoreId !== isolated.purposeCoreId
      || ![body.networkReadbackSha256, body.tickStateSha256].every(value => hex.test(value))))
    || (!pregenesis && (body.type !== "catalyst-c341-worker-post-bootstrap-rollback" || body.schemaVersion !== 1))
    || (pregenesis && (body.databaseId !== (isolated?.databaseId ?? K1_WORKER_RELEASE_DATABASE) || !iso(body.firstDayUntil)
      || body.effectiveAt < body.firstDayUntil || body.soleDeploymentWriter !== true
      || !(body.noticeReadbackSha256 === null || hex.test(body.noticeReadbackSha256))))
    || body.accountId !== (isolated?.accountId ?? K1_WORKER_RELEASE_ACCOUNT)
    || body.workerId !== (isolated?.workerId ?? K1_WORKER_RELEASE_ID)
    || body.workerName !== (isolated?.workerName ?? K1_WORKER_RELEASE_NAME) || !actors.includes(body.actor)
    || !uuid.test(body.approvalId) || !uuid.test(body.rolloutApprovalId) || body.approvalId === body.rolloutApprovalId
    || !uuid.test(body.activatedDeploymentId) || !commit.test(body.commit) || !/^a6-[a-f0-9]{64}$/u.test(body.lifecycleId)
    || !iso(body.effectiveAt) || !iso(body.expiresAt) || Date.parse(body.effectiveAt) >= Date.parse(body.expiresAt)
    || Date.parse(body.expiresAt) - Date.parse(body.effectiveAt) > 86_400_000
    || !version(body.activated) || !version(body.recoveryTarget) || body.activated.versionId === body.recoveryTarget.versionId
    || body.activated.moduleSha256 !== body.recoveryTarget.moduleSha256
    || body.activated.bindingsSha256 === body.recoveryTarget.bindingsSha256
    || ![body.purposeCoreId, body.descriptorSha256, body.assignmentIdentity, body.rolloutPermitSha256,
      body.uploadReceiptSha256, body.activationReceiptSha256, body.snapshotSha256, body.pauseReceiptSha256].every(value => hex.test(value))
    || typeof packet.signature !== "string" || !/^[A-Za-z0-9_-]{86}$/u.test(packet.signature)) {
    throw new Error("K1_WORKER_C341_ROLLBACK_PERMIT_INVALID");
  }
  if (isolated) {
    const scope = C341_ISOLATED_STOP_SIGNER_SCOPE;
    if (!exactKeys(scope, ["targetDigest", "purposeCoreId", "effectiveAt", "expiresAt"])
      || scope.targetDigest !== isolated.targetDigest || scope.purposeCoreId !== isolated.purposeCoreId
      || !iso(scope.effectiveAt) || !iso(scope.expiresAt) || scope.effectiveAt >= scope.expiresAt
      || body.effectiveAt < scope.effectiveAt || body.expiresAt > scope.expiresAt) {
      throw new Error("K1_WORKER_ISOLATED_STOP_SIGNER_SCOPE_REFUSED");
    }
  }
  const key = createPublicKey(keyring[packet.keyId]);
  const signature = Buffer.from(packet.signature, "base64url");
  const bytes = Buffer.from(releaseCanonical(body));
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    || signature.toString("base64url") !== packet.signature
    || !verify("sha256", bytes, { key, dsaEncoding: "ieee-p1363" }, signature)) {
    throw new Error("K1_WORKER_C341_ROLLBACK_SIGNATURE_INVALID");
  }
  return Object.freeze({ ...body, activated: Object.freeze({ ...body.activated }),
    recoveryTarget: Object.freeze({ ...body.recoveryTarget }), sha256: releaseHash(bytes) });
}

export function readC341WorkerRollbackPermit(path) {
  if (!Object.hasOwn(C341_ROLLBACK_KEYS, C341_ROLLBACK_SIGNER)) throw new Error("K1_WORKER_C341_ROLLBACK_HELD");
  return verifyC341WorkerRollbackPermit(JSON.parse(readK1PrivateReleaseFile(path, 64 * 1024)));
}

export function readC341IsolatedRollbackPermit(path) {
  if (!compiledC341IsolatedTarget() || !Object.hasOwn(C341_ISOLATED_STOP_KEYS, C341_ISOLATED_STOP_SIGNER))
    throw new Error("K1_WORKER_ISOLATED_STOP_HELD");
  return verifyC341WorkerRollbackPermit(JSON.parse(readK1PrivateReleaseFile(path, 64 * 1024)),
    { keyring: C341_ISOLATED_STOP_KEYS });
}

export function assertK1WorkerArtifact(permit, { head, releaseRootCommit, deployableContent }, actor = permit.actor) {
  if (permit.commit !== head || permit.commit !== releaseRootCommit || permit.actor !== actor
    || deployableContent?.reason !== null || deployableContent.commit !== head
    || deployableContent.sourceHash !== permit.sourceSha256 || deployableContent.hash !== permit.bundleSha256) {
    throw new Error("K1_WORKER_PERMIT_ARTIFACT_MISMATCH");
  }
}

// The registration owner already uses this exact request to adopt the signed
// Worker replacement. A release permit can never extend its challenge window.
export function assertK1WorkerNativeRequest(permit, request, recordControl) {
  if (permit.nativeHandoff === null) {
    if (request !== null) throw new Error("K1_WORKER_NATIVE_HANDOFF_UNEXPECTED");
    return;
  }
  if (!exactKeys(request, ["predecessorPacketSha256", "predecessorVersion", "presenceAttemptSha256", "recordControl",
    "requestedAt", "expiresAt"]) || !iso(request.requestedAt) || !iso(request.expiresAt)
    || request.predecessorPacketSha256 !== permit.nativeHandoff.predecessorPacketSha256
    || request.presenceAttemptSha256 !== permit.nativeHandoff.presenceAttemptSha256
    || request.predecessorVersion?.id !== permit.predecessor.versionId
    || releaseCanonical(request.recordControl) !== releaseCanonical(recordControl)
    || Date.parse(permit.effectiveAt) < Date.parse(request.requestedAt)
    || Date.parse(permit.expiresAt) > Date.parse(request.expiresAt)
    || Date.parse(permit.expiresAt) - Date.parse(permit.effectiveAt) > 20 * 60_000) {
    throw new Error("K1_WORKER_NATIVE_HANDOFF_REFUSED");
  }
}
