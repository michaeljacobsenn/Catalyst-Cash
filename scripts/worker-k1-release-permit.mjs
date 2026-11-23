// A production permit is a separate signed decision. Local release attestation
// proves the artifact but cannot supply this authority.
import { createHash, createPublicKey, verify } from "node:crypto";
import fs from "node:fs";
import { WORKER_207_PUBLICATION_HOLD } from "./worker-release-baseline-207.mjs";

export const K1_WORKER_RELEASE_ACCOUNT = "3dd82966616ac69a088bd19f7f96eb3d";
export const K1_WORKER_RELEASE_ID = "e7ffd53cb73d46e6800f0d4cb4f622a7";
export const K1_WORKER_RELEASE_NAME = "catalystcash-api";
export const K1_WORKER_RELEASE_HOLD = WORKER_207_PUBLICATION_HOLD;
const K1_RELEASE_SIGNER = "catalystcash-worker-expected-adoption-v1";
const K1_RELEASE_SIGNER_WINDOW = Object.freeze({
  start: Date.parse("2026-11-19T13:34:59.702Z"),
  end: Date.parse("2026-12-02T20:09:37.000Z"),
});
export const K1_WORKER_RELEASE_KEYS = Object.freeze({
  [K1_RELEASE_SIGNER]: `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfVeytrA3Po39w7TTnCgISclA4Abu
iQnDd+i1KPaIgD8PREGgKESdmAabYKyXXRTz2gCYFCc/+KLJKxBSd25E2w==
-----END PUBLIC KEY-----`,
});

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
  if (!exactKeys(packet, ["body", "keyId", "signature"]) || typeof packet.keyId !== "string"
    || !Object.hasOwn(keyring, packet.keyId)) throw new Error(K1_WORKER_RELEASE_HOLD);
  const { body } = packet;
  if (!exactKeys(body, ["type", "schemaVersion", "accountId", "workerId", "workerName", "actor", "approvalId",
    "effectiveAt", "expiresAt", "commit", "sourceSha256", "bundleSha256", "moduleSha256", "stagedConfigSha256",
    "predecessor", "assignmentSha256", "bindingDeltaSha256", "operations", "nativeHandoff"])
    || body.type !== "catalyst-k1-worker-release" || body.schemaVersion !== 1
    || body.accountId !== K1_WORKER_RELEASE_ACCOUNT || body.workerId !== K1_WORKER_RELEASE_ID
    || body.workerName !== K1_WORKER_RELEASE_NAME || !actors.includes(body.actor)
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
    || !Array.isArray(body.operations) || ![2, 3].includes(body.operations.length)
    || !body.operations.every((op, i) => op === phases[i])) throw new Error("K1_WORKER_PERMIT_INVALID");
  if (body.nativeHandoff !== null && (!exactKeys(body.nativeHandoff, ["predecessorPacketSha256", "presenceAttemptSha256"])
    || !hex.test(body.nativeHandoff.predecessorPacketSha256)
    || !hex.test(body.nativeHandoff.presenceAttemptSha256))) throw new Error("K1_WORKER_NATIVE_HANDOFF_INVALID");

  if (packet.keyId === K1_RELEASE_SIGNER && (Date.parse(body.effectiveAt) < K1_RELEASE_SIGNER_WINDOW.start
    || Date.parse(body.expiresAt) > K1_RELEASE_SIGNER_WINDOW.end)) {
    throw new Error("K1_WORKER_RELEASE_SIGNER_WINDOW_REFUSED");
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
