const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const STANDING_KEYS = [
  "capabilities", "judgeAuthorization", "localOccurrence", "maxCatchupsPerOccurrence", "maxRenewals", "ownerEpoch",
  "ownerPrincipalId", "policyId", "reviewerAuthorization", "schemaVersion", "timezone", "type", "windowEnd", "windowStart",
];
const AUTHORIZATION_KEYS = [
  "capability", "credentialId", "expiresAt", "issuedAt", "nonce", "policyId", "principalId", "role", "schemaVersion",
  "signatureAlgorithm", "signatureBase64", "standingCoreHash", "type",
];
const DOMAIN = "CATALYST_A6_CAPTURE_STANDING_AUTHORIZATION_V1";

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

async function sha256Hex(value) {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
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

export async function validateA6CaptureStandingPolicy(standing, { roleKeys, now = new Date() } = {}) {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs) || !exact(standing, STANDING_KEYS) || standing.schemaVersion !== 1
    || standing.type !== "a6-capture-standing-policy" || !ID.test(standing.policyId || "")
    || !ID.test(standing.ownerPrincipalId || "") || !Number.isSafeInteger(standing.ownerEpoch) || standing.ownerEpoch < 1
    || standing.timezone !== "America/New_York" || standing.localOccurrence !== "09:00"
    || standing.maxCatchupsPerOccurrence !== 1 || !Number.isSafeInteger(standing.maxRenewals) || standing.maxRenewals < 1
    || JSON.stringify(standing.capabilities) !== JSON.stringify(["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"])) fail("invalid");
  const start = iso(standing.windowStart);
  const end = iso(standing.windowEnd);
  if (start === null || end === null || end <= start || end - start > 366 * 24 * 60 * 60_000
    || nowMs < start || nowMs >= end) fail("window_invalid");
  if (!roleKeys || !plain(roleKeys) || !plain(roleKeys.reviewer) || !plain(roleKeys.judge)) fail("role_keys_invalid");
  const hash = await standingCoreHash(standing);
  for (const [name, role, capability] of [["reviewer", "REVIEWER", "AUTHORIZE_CAPTURE_STANDING_POLICY"], ["judge", "JUDGE", "AUTHORIZE_CAPTURE_STANDING_POLICY"]]) {
    const authorization = standing[name + "Authorization"];
    const key = roleKeys[name];
    const issued = iso(authorization?.issuedAt);
    const expires = iso(authorization?.expiresAt);
    const keyStart = iso(key.validFrom);
    const keyEnd = iso(key.validUntil);
    const signature = base64(authorization?.signatureBase64);
    const publicKey = base64(key.publicKeySpkiBase64);
    if (!exact(authorization, AUTHORIZATION_KEYS) || authorization.schemaVersion !== 1
      || authorization.type !== "a6-capture-standing-role-authorization" || authorization.role !== role
      || authorization.capability !== capability || authorization.policyId !== standing.policyId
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
  return Object.freeze({ ...standing, capabilities: Object.freeze([...standing.capabilities]) });
}
