// Scoped credentials for the A6 capture standing policy, on the pattern of the runtime's official-host
// role keys: a private 0700 directory holding a pinned trust file, one 0600 single-link credential
// file per role beside it, and a provisioning receipt that names both identities and key
// fingerprints. It is weaker than the runtime's loader in three stated ways: no excluded-root check
// on the directory, no canonical-bytes check of the files, and both roles' keys share one directory
// (as the official-host keys already do), so separation rests on the operator account's protection. A credential is usable only when its file sits beside the trust
// file the caller pinned by hash, the receipt agrees, the private key derives the pinned public key,
// and the key is live.
//
// These keys carry exactly one capability, AUTHORIZE_CAPTURE_STANDING_POLICY. The official-host
// keys never do (their capabilities are pinned in the runtime), and the standing validator refuses
// a standing key that equals either official key. Provisioning production keys is a separately
// authorized custody change; tests provision disposable TEST keys only.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { STANDING_CAPABILITY } from "../shared/a6CaptureStandingPolicy.js";

export const STANDING_TRUST_FILE = "a6-standing-role-keys.json";
export const STANDING_RECEIPT_FILE = "a6-standing-provisioning-receipt.json";
export const STANDING_CREDENTIAL_FILES = Object.freeze({
  reviewer: "a6-standing-reviewer-signing-credential.json",
  judge: "a6-standing-judge-signing-credential.json",
});
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const TRUST_ENTRY_KEYS = ["capability", "credentialId", "principalId", "publicKeySpkiBase64", "validFrom", "validUntil"];
const MAX_FILE_BYTES = 16 * 1024;
const MAX_KEY_LIFETIME_MS = 5 * 366 * 24 * 60 * 60_000;

const fail = (code, detail = "") => {
  const error = new Error("A6 standing credential: " + code + (detail ? " — " + detail : ""));
  error.code = code;
  throw error;
};
const sortedKeys = (value) => Object.keys(value || {}).sort().join("|");
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (plain(value)) return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
function iso(value) {
  const parsed = Date.parse(value);
  return typeof value === "string" && Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}
function canonicalPath(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value) || path.normalize(value) !== value) fail("PATH_UNSAFE", label + " must be absolute and canonical");
  return value;
}
function ownedByCaller(stat) {
  return typeof process.getuid !== "function" || stat.uid === process.getuid();
}
function readProtected(file, label) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { fail("FILE_MISSING", label); }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || ![0o400, 0o600].includes(stat.mode & 0o777)
    || !ownedByCaller(stat) || stat.size < 2 || stat.size > MAX_FILE_BYTES || fs.realpathSync(file) !== file) {
    fail("FILE_UNPROTECTED", label + " must be a 0600/0400 single-link regular file owned by the operator");
  }
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { fail("FILE_INVALID", label); }
}
function writeProtected(file, value) {
  const descriptor = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(descriptor, JSON.stringify(value, null, 2) + "\n"); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
}
const spkiOf = (publicKey) => publicKey.export({ format: "der", type: "spki" }).toString("base64");

/** The hash a policy pins for a standing trust file: of its canonical content. */
export function standingTrustSha256(trust) {
  return sha256(canonical(trust));
}

function validateTrust(trust) {
  if (!plain(trust) || sortedKeys(trust) !== "keys|schemaVersion|type" || trust.schemaVersion !== 1
    || trust.type !== "a6-standing-role-keys" || sortedKeys(trust.keys) !== "judge|reviewer") fail("TRUST_INVALID");
  for (const role of ["reviewer", "judge"]) {
    const key = trust.keys[role];
    const from = iso(key?.validFrom);
    const until = iso(key?.validUntil);
    if (sortedKeys(key) !== [...TRUST_ENTRY_KEYS].sort().join("|") || key.capability !== STANDING_CAPABILITY
      || !ID.test(key.credentialId || "") || !ID.test(key.principalId || "") || from === null || until === null
      || until <= from || until - from > MAX_KEY_LIFETIME_MS) fail("TRUST_INVALID", role);
  }
  if (trust.keys.reviewer.credentialId === trust.keys.judge.credentialId
    || trust.keys.reviewer.publicKeySpkiBase64 === trust.keys.judge.publicKeySpkiBase64) fail("TRUST_NOT_SEPARATED");
  return trust;
}

/** The two policy entries (`standingPolicy.roleKeys`) a trust file pins: its keys plus its own hash. */
export function standingPolicyRoleKeys(trust) {
  validateTrust(trust);
  const trustStoreSha256 = standingTrustSha256(trust);
  return Object.freeze(Object.fromEntries(["reviewer", "judge"].map((role) => [role, { ...trust.keys[role], trustStoreSha256 }])));
}

/** Read a standing trust file pinned by hash; returns the trust and the policy entries it yields. */
export function readStandingTrust(trustFilePath, expectedTrustSha256) {
  canonicalPath(trustFilePath, "trust file");
  const trust = validateTrust(readProtected(trustFilePath, "trust file"));
  if (standingTrustSha256(trust) !== expectedTrustSha256) fail("TRUST_HASH_MISMATCH", "the trust file is not the one the policy pins");
  return { trust, roleKeys: standingPolicyRoleKeys(trust) };
}

/**
 * Provision one disposable or production pair. The directory must not exist; it is created 0700.
 * Production use is a separately authorized custody action.
 */
export function provisionA6StandingCredentials({ directory, reviewerPrincipalId, judgePrincipalId, validFrom, validUntil }) {
  canonicalPath(directory, "directory");
  if (!ID.test(reviewerPrincipalId || "") || !ID.test(judgePrincipalId || "") || reviewerPrincipalId === judgePrincipalId) {
    fail("PRINCIPALS_INVALID", "two distinct role principals are required");
  }
  if (iso(validFrom) === null || iso(validUntil) === null) fail("VALIDITY_INVALID");
  if (fs.existsSync(directory)) fail("DIRECTORY_EXISTS", "provisioning never overwrites a credential directory");
  if (!fs.statSync(path.dirname(directory)).isDirectory()) fail("PARENT_MISSING");
  fs.mkdirSync(directory, { mode: 0o700 });
  fs.chmodSync(directory, 0o700);
  const keys = {};
  const pairs = {};
  for (const [role, principalId] of [["reviewer", reviewerPrincipalId], ["judge", judgePrincipalId]]) {
    pairs[role] = crypto.generateKeyPairSync("ed25519");
    const spki = spkiOf(pairs[role].publicKey);
    keys[role] = { capability: STANDING_CAPABILITY, credentialId: `a6-standing-${role}-${sha256(Buffer.from(spki, "base64")).slice(0, 16)}`,
      principalId, publicKeySpkiBase64: spki, validFrom, validUntil };
  }
  const trust = validateTrust({ schemaVersion: 1, type: "a6-standing-role-keys", keys });
  writeProtected(path.join(directory, STANDING_TRUST_FILE), trust);
  for (const role of ["reviewer", "judge"]) {
    writeProtected(path.join(directory, STANDING_CREDENTIAL_FILES[role]), { schemaVersion: 1, type: "a6-standing-signing-credential", role,
      credentialId: keys[role].credentialId, principalId: keys[role].principalId,
      privateKeyPkcs8Base64: pairs[role].privateKey.export({ format: "der", type: "pkcs8" }).toString("base64") });
  }
  const trustStoreSha256 = standingTrustSha256(trust);
  writeProtected(path.join(directory, STANDING_RECEIPT_FILE), { schemaVersion: 1, type: "a6-standing-provisioning-receipt",
    trustStoreSha256, ...Object.fromEntries(["reviewer", "judge"].map((role) => [role, { credentialId: keys[role].credentialId,
      principalId: keys[role].principalId, publicKeySpkiSha256: sha256(Buffer.from(keys[role].publicKeySpkiBase64, "base64")) }])) });
  return Object.freeze({ directory, trustFilePath: path.join(directory, STANDING_TRUST_FILE), trustStoreSha256,
    credentialPaths: Object.freeze(Object.fromEntries(["reviewer", "judge"].map((role) => [role, path.join(directory, STANDING_CREDENTIAL_FILES[role])]))),
    roleKeys: standingPolicyRoleKeys(trust) });
}

/**
 * Load one role's signing context. The credential must be the exact role file beside the trust
 * file the policy pins; the receipt, the key derivation and the key's live window must all agree.
 */
export function loadA6StandingSigningContext({ role, credentialPath, trustFilePath, expectedTrustSha256, now = new Date() }) {
  if (!Object.hasOwn(STANDING_CREDENTIAL_FILES, role)) fail("ROLE_INVALID");
  canonicalPath(credentialPath, "credential");
  canonicalPath(trustFilePath, "trust file");
  const directory = path.dirname(trustFilePath);
  if (path.basename(trustFilePath) !== STANDING_TRUST_FILE || path.dirname(credentialPath) !== directory
    || path.basename(credentialPath) !== STANDING_CREDENTIAL_FILES[role]) {
    fail("PATH_UNSAFE", "the credential must be the exact role file beside its pinned trust file");
  }
  const directoryStat = fs.lstatSync(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink() || (directoryStat.mode & 0o077) !== 0 || !ownedByCaller(directoryStat)) {
    fail("DIRECTORY_UNPROTECTED", "the credential directory must be private to the operator");
  }
  const { trust, roleKeys } = readStandingTrust(trustFilePath, expectedTrustSha256);
  const receipt = readProtected(path.join(directory, STANDING_RECEIPT_FILE), "provisioning receipt");
  const entry = trust.keys[role];
  if (receipt?.type !== "a6-standing-provisioning-receipt" || receipt.trustStoreSha256 !== expectedTrustSha256
    || receipt[role]?.credentialId !== entry.credentialId || receipt[role]?.principalId !== entry.principalId
    || receipt[role]?.publicKeySpkiSha256 !== sha256(Buffer.from(entry.publicKeySpkiBase64, "base64"))) {
    fail("RECEIPT_MISMATCH", "the provisioning receipt differs from the pinned role identity");
  }
  const credential = readProtected(credentialPath, "credential");
  if (sortedKeys(credential) !== "credentialId|principalId|privateKeyPkcs8Base64|role|schemaVersion|type" || credential.schemaVersion !== 1
    || credential.type !== "a6-standing-signing-credential" || credential.role !== role
    || credential.credentialId !== entry.credentialId || credential.principalId !== entry.principalId) fail("CREDENTIAL_MISMATCH");
  let privateKey;
  try { privateKey = crypto.createPrivateKey({ key: Buffer.from(credential.privateKeyPkcs8Base64, "base64"), format: "der", type: "pkcs8" }); }
  catch { fail("CREDENTIAL_INVALID"); }
  const publicKey = crypto.createPublicKey(privateKey);
  if (privateKey.asymmetricKeyType !== "ed25519" || spkiOf(publicKey) !== entry.publicKeySpkiBase64) fail("CREDENTIAL_KEY_MISMATCH");
  const at = now.getTime();
  const validFromMs = Date.parse(entry.validFrom);
  const validUntilMs = Date.parse(entry.validUntil);
  if (!(at >= validFromMs && at < validUntilMs)) fail("KEY_NOT_LIVE");
  return Object.freeze({ role, privateKey, roleKey: roleKeys[role], trustStore: Object.freeze({ canonicalHash: expectedTrustSha256 }),
    trustedKey: Object.freeze({ credentialId: entry.credentialId, principalId: entry.principalId, publicKey, validFromMs, validUntilMs,
      capability: entry.capability }) });
}
