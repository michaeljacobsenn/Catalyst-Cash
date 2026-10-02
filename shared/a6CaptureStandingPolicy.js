// The A6 capture standing policy: the standing terms a two-role approval grants once for a whole
// pilot lifecycle (owner, daily window, renewal cap), verified wherever an authority is assembled,
// issued, superseded or admitted.
//
// Schema 2 closes three gaps in schema 1:
//   - scoped credentials: the standing authorizations are signed by dedicated standing keys, pinned
//     in the policy (`roleKeys`), each declaring exactly AUTHORIZE_CAPTURE_STANDING_POLICY. They
//     must differ from each other and from the official-host keys, which never carry that
//     capability; the accountable principals are the policy's own reviewer and judge principals.
//     The keys are trusted because the policy that pins them is the operator-configured one the
//     Worker checks before it signs an authority, and the runtime trusts that signed authority;
//   - exact binding: the core binds the scope, snapshot, manifest, runtime, selection, source
//     groups, release binding and allocation of the policy (and therefore of every authority built
//     from it), so a standing approval cannot be carried to another policy or scope;
//   - role order: the judge authorization's nonce is the hash of the exact reviewer authorization,
//     so a judge cannot sign alone or over a different reviewer approval.
// Every schema-1 rule is kept: exact keys, Ed25519, domain-separated signing bytes, the window, the
// key validity, issued-not-in-the-future (5 min skew) and not-expired.
export const STANDING_CAPABILITY = "AUTHORIZE_CAPTURE_STANDING_POLICY";
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const HASH = /^[a-f0-9]{64}$/;
const STANDING_KEYS = [
  "binding", "capabilities", "judgeAuthorization", "localOccurrence", "maxCatchupsPerOccurrence", "maxRenewals", "ownerEpoch",
  "ownerPrincipalId", "policyId", "reviewerAuthorization", "roleKeys", "schemaVersion", "timezone", "type", "windowEnd", "windowStart",
];
const BINDING_KEYS = ["allocationCanonicalHash", "appSnapshotCommit", "manifestDigest", "releaseBindingHash", "runtimeRootHash",
  "scope", "selectionHash", "sourceGroupsHash"];
const ROLE_KEY_KEYS = ["capability", "credentialId", "principalId", "publicKeySpkiBase64", "trustStoreSha256", "validFrom", "validUntil"];
const AUTHORIZATION_KEYS = [
  "capability", "credentialId", "expiresAt", "issuedAt", "nonce", "policyId", "principalId", "role", "schemaVersion",
  "signatureAlgorithm", "signatureBase64", "standingCoreHash", "type",
];
const DOMAIN = "CATALYST_A6_CAPTURE_STANDING_AUTHORIZATION_V2";
const MAX_KEY_LIFETIME_MS = 5 * 366 * 24 * 60 * 60_000;

function plain(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function exact(value, keys) {
  return plain(value) && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (plain(value)) return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
}

function iso(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}

function base64(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(globalThis.atob(value), (character) => character.charCodeAt(0));
    let roundTrip = "";
    for (const byte of bytes) roundTrip += String.fromCharCode(byte);
    return globalThis.btoa(roundTrip) === value ? bytes : null;
  } catch { return null; }
}

async function sha256Bytes(value) {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function sha256Hex(value) {
  return Array.from(await sha256Bytes(value), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function fail(code) {
  throw new TypeError("a6_standing_" + code);
}

export function standingCore(standing) {
  const { reviewerAuthorization: _reviewerAuthorization, judgeAuthorization: _judgeAuthorization, ...core } = standing || {};
  return core;
}

export async function standingCoreHash(standing) {
  return sha256Hex(canonical(standingCore(standing)));
}

export async function standingSigningBytes(authorization) {
  const { signatureBase64: _signatureBase64, ...core } = authorization;
  const digest = await sha256Hex(canonical(core));
  return new TextEncoder().encode(DOMAIN + "\0" + digest);
}

/** The judge's nonce: the exact reviewer authorization it countersigns, by canonical hash. */
export async function standingReviewerBindingNonce(reviewerAuthorization) {
  return base64Url(await sha256Bytes(canonical(reviewerAuthorization)));
}

/** What a standing approval is bound to, read from an issuance policy or from an authority built from one. */
export async function a6StandingPolicyBinding(subject) {
  if (!plain(subject) || !plain(subject.allocation)) fail("binding_subject_invalid");
  return {
    scope: subject.scope,
    appSnapshotCommit: subject.appSnapshotCommit,
    manifestDigest: subject.manifestDigest,
    runtimeRootHash: subject.runtimeRootHash,
    selectionHash: subject.selectionHash,
    sourceGroupsHash: subject.sourceGroupsHash,
    releaseBindingHash: subject.releaseBindingHash,
    allocationCanonicalHash: await sha256Hex(canonical(subject.allocation)),
  };
}

function validateRoleKeys(roleKeys, { rolePrincipals, officialRoleKeys }) {
  if (!exact(roleKeys, ["judge", "reviewer"])) fail("role_keys_invalid");
  const official = [officialRoleKeys?.reviewer, officialRoleKeys?.judge];
  if (official.some((key) => !plain(key) || typeof key.credentialId !== "string" || typeof key.publicKeySpkiBase64 !== "string")) {
    fail("official_role_keys_required");
  }
  for (const role of ["reviewer", "judge"]) {
    const key = roleKeys[role];
    const from = iso(key?.validFrom);
    const until = iso(key?.validUntil);
    if (!exact(key, ROLE_KEY_KEYS) || key.capability !== STANDING_CAPABILITY || !ID.test(key.credentialId || "")
      || key.principalId !== rolePrincipals?.[role] || !ID.test(key.principalId || "") || !HASH.test(key.trustStoreSha256 || "")
      || from === null || until === null || until <= from || until - from > MAX_KEY_LIFETIME_MS
      || base64(key.publicKeySpkiBase64) === null) fail("role_keys_invalid");
    // Scoped credentials: never an official-host key, whose pinned capabilities exclude this one.
    if (official.some((officialKey) => officialKey.credentialId === key.credentialId
      || officialKey.publicKeySpkiBase64 === key.publicKeySpkiBase64)) fail("role_key_not_scoped");
  }
  if (roleKeys.reviewer.credentialId === roleKeys.judge.credentialId
    || roleKeys.reviewer.publicKeySpkiBase64 === roleKeys.judge.publicKeySpkiBase64) fail("role_keys_not_separated");
}

/**
 * `subject` is the issuance policy or the authority the standing policy is embedded in; its role
 * principals and binding fields are what the approval must name. `officialRoleKeys` are the
 * official-host reviewer and judge keys the standing keys must not be.
 */
export async function validateA6CaptureStandingPolicy(standing, { subject, officialRoleKeys, now = new Date() } = {}) {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs) || !exact(standing, STANDING_KEYS) || standing.schemaVersion !== 2
    || standing.type !== "a6-capture-standing-policy" || !ID.test(standing.policyId || "")
    || !ID.test(standing.ownerPrincipalId || "") || !Number.isSafeInteger(standing.ownerEpoch) || standing.ownerEpoch < 1
    || standing.timezone !== "America/New_York" || standing.localOccurrence !== "09:00"
    || standing.maxCatchupsPerOccurrence !== 1 || !Number.isSafeInteger(standing.maxRenewals) || standing.maxRenewals < 1
    || JSON.stringify(standing.capabilities) !== JSON.stringify(["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"])) fail("invalid");
  if (!plain(subject?.roles)) fail("binding_subject_invalid");
  if (!exact(standing.binding, BINDING_KEYS) || canonical(standing.binding) !== canonical(await a6StandingPolicyBinding(subject))) {
    fail("binding_mismatch");
  }
  validateRoleKeys(standing.roleKeys, { officialRoleKeys,
    rolePrincipals: { reviewer: subject.roles.reviewerPrincipalId, judge: subject.roles.judgePrincipalId } });
  const start = iso(standing.windowStart);
  const end = iso(standing.windowEnd);
  if (start === null || end === null || end <= start || end - start > 366 * 24 * 60 * 60_000
    || nowMs < start || nowMs >= end) fail("window_invalid");
  const hash = await standingCoreHash(standing);
  for (const [name, role] of [["reviewer", "REVIEWER"], ["judge", "JUDGE"]]) {
    const authorization = standing[name + "Authorization"];
    const key = standing.roleKeys[name];
    const issued = iso(authorization?.issuedAt);
    const expires = iso(authorization?.expiresAt);
    const keyStart = iso(key.validFrom);
    const keyEnd = iso(key.validUntil);
    const signature = base64(authorization?.signatureBase64);
    const publicKey = base64(key.publicKeySpkiBase64);
    if (!exact(authorization, AUTHORIZATION_KEYS) || authorization.schemaVersion !== 2
      || authorization.type !== "a6-capture-standing-role-authorization" || authorization.role !== role
      || authorization.capability !== STANDING_CAPABILITY || authorization.policyId !== standing.policyId
      || authorization.standingCoreHash !== hash || authorization.credentialId !== key.credentialId
      || authorization.principalId !== key.principalId || authorization.signatureAlgorithm !== "Ed25519"
      || !/^[A-Za-z0-9_-]{16,128}$/.test(authorization.nonce || "") || issued === null || expires === null
      || keyStart === null || keyEnd === null || issued < keyStart || expires > keyEnd || expires <= issued
      || issued < start || expires > end || issued > nowMs + 300_000 || nowMs >= expires
      || !signature || signature.length !== 64 || !publicKey) fail("role_binding_invalid");
    try {
      const imported = await globalThis.crypto.subtle.importKey("spki", publicKey, { name: "Ed25519" }, false, ["verify"]);
      if (!await globalThis.crypto.subtle.verify("Ed25519", imported, signature, await standingSigningBytes(authorization))) fail("role_signature_invalid");
    } catch (error) {
      if (String(error?.message || "").startsWith("a6_standing_")) throw error;
      fail("role_signature_invalid");
    }
  }
  // The judge countersigns exactly this reviewer authorization, and not before it.
  if (standing.judgeAuthorization.nonce !== await standingReviewerBindingNonce(standing.reviewerAuthorization)
    || Date.parse(standing.judgeAuthorization.issuedAt) < Date.parse(standing.reviewerAuthorization.issuedAt)) {
    fail("judge_not_bound_to_reviewer");
  }
  return Object.freeze({ ...standing, capabilities: Object.freeze([...standing.capabilities]) });
}
