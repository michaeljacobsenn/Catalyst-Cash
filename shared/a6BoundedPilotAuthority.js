import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "./catalogSigningKeys.js";
import { compiledC341IsolatedTarget } from "./c341IsolatedPilotTarget.js";
import { validateA6PilotAllocation } from "./a6PilotAllocation.js";
import { a6FinitePilotProgrammeWindows, a6FinitePilotWindowContainsInterval, a6ProspectiveWindowContainsInterval, isC341FinitePilotWindow } from "./a6FreshnessCapacity.js";
import { validateA6CaptureStandingPolicy } from "./a6CaptureStandingPolicy.js";
import { a6PilotScope, a6PilotScopeDecision } from "./a6PilotScopes.js";

export const A6_AUTHORITY_PATH = "/api/admin/catalog-control/a6-authority";
export const A6_ROLE_SIGNATURE_DOMAIN = "CATALYST_BOUNDED_PILOT_ROLE_AUTHORIZATION_V1";

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const AUTHORITY_KEYS = [
  "allocation", "appSnapshotCommit", "authorityEpoch", "authorityId", "closedAggregates", "ledgerPath", "lifecycleId", "manifestDigest", "mode",
  "offlineTransport", "qualificationPublicKey", "releaseBinding", "releaseBindingHash",
  "releaseBundle", "revocationAuthorization", "revoked", "roleAuthorizations", "roles", "policyHash",
  "runtimeRootHash", "schemaVersion", "scope", "selectionAllowed", "selectionHash", "sourceGroupsHash", "supersedes",
  "standingPolicy", "stateRoot", "type", "validFrom", "validUntil", "watcherEnvironment", "watcherPrincipalId",
  "watcherTrustHash",
];
const LEGACY_AUTHORITY_KEYS = AUTHORITY_KEYS.filter((key) => key !== "allocation" && key !== "standingPolicy");
const ROLE_KEYS = [
  "actor", "appSnapshotCommit", "authorityEpoch", "authorityId", "capability", "closedAggregates", "credentialId", "decision",
  "expiresAt", "issuedAt", "manifestDigest", "nonce", "principalId", "releaseBindingHash", "role",
  "lifecycleId", "runtimeRootHash", "schemaVersion", "scope", "selectionHash", "signatureAlgorithm",
  "signatureBase64", "sourceGroupsHash", "type",
];
const POLICY_KEYS = [
  "allocation", "appSnapshotCommit", "budget", "ledgerPath", "manifestDigest", "releaseBinding",
  "releaseBindingHash", "releaseBindingReceiptCanonicalHash", "releaseBundle", "roleKeys", "roles",
  "runtimeRootHash", "schemaVersion", "scope", "selectionHash", "sourceGroupsHash", "standingPolicy", "stateRoot", "type",
  "validity", "watcherEnvironment", "watcherPrincipalId", "watcherTrustHash",
];
const LEGACY_POLICY_KEYS = POLICY_KEYS.filter((key) => key !== "allocation" && key !== "standingPolicy");
const POLICY_ROLE_KEYS = [
  "credentialId", "principalId", "publicKeySpkiBase64", "trustStoreSha256", "validFrom", "validUntil",
];
const POLICY_BUDGET_KEYS = [
  "baselineStarts", "choiceARemainingStarts", "globalCeiling", "pilotMaxStarts", "reserveStarts",
  "sourceGroupMaxStarts",
];
const POLICY_VALIDITY_KEYS = ["authorityMaxSeconds", "clockSkewSeconds", "judgeMaxSeconds", "reviewerMaxSeconds"];
const ROLE_BINDING_KEYS = [
  "appSignerKeyId", "judgePrincipalId", "reviewerPrincipalId", "revocationAuthorityId", "watcherPrincipalId",
];
const WATCHER_ENVIRONMENT_KEYS = [
  "CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH", "CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256",
  "CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH",
  "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256",
];
const MAX_ROLE_KEY_VALIDITY_MS = 5 * 366 * 24 * 60 * 60 * 1000;

function plain(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function exact(value, keys) {
  return plain(value) && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (plain(value)) {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function canonicalBase64Bytes(value) {
  if (typeof value !== "string" || !BASE64.test(value) || value.length % 4 !== 0) return null;
  try {
    const binary = globalThis.atob(value);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    let roundTrip = "";
    for (const byte of bytes) roundTrip += String.fromCharCode(byte);
    return globalThis.btoa(roundTrip) === value ? bytes : null;
  } catch {
    return null;
  }
}

async function sha256Bytes(value) {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", value));
}

export async function a6IssuancePolicyHash(policyInput) {
  const policy = validateA6IssuancePolicy(policyInput);
  const bytes = await sha256Bytes(new TextEncoder().encode(canonical(policy)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function roleSigningBytes(core) {
  const hash = await sha256Bytes(new TextEncoder().encode(canonical(core)));
  const domain = new TextEncoder().encode(A6_ROLE_SIGNATURE_DOMAIN);
  const bytes = new Uint8Array(domain.length + 1 + hash.length);
  bytes.set(domain, 0);
  bytes[domain.length] = 0;
  bytes.set(hash, domain.length + 1);
  return bytes;
}

async function reviewerBindingNonce(authorization) {
  const hash = await sha256Bytes(new TextEncoder().encode(canonical(authorization)));
  let binary = "";
  for (const byte of hash) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function roleCore(authorization) {
  const { signatureBase64: _signatureBase64, ...core } = authorization;
  return core;
}

function iso(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}

function absolute(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.includes("\\") || value.includes("\0")) {
    return false;
  }
  const segments = value.split("/").slice(1);
  return value === "/" || (
    !value.endsWith("/")
    && segments.every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}

function fail(code) {
  throw new TypeError("a6_authority_" + code);
}

export function a6AuthorityLifecycleId(policyInput) {
  const policy = validateA6IssuancePolicy(policyInput);
  return "a6-" + policy.releaseBindingHash;
}

export function a6AuthorityId(lifecycleId, authorityEpoch) {
  if (!/^a6-[a-f0-9]{64}$/.test(lifecycleId || "")
    || !Number.isSafeInteger(authorityEpoch) || authorityEpoch < 1) fail("identity_invalid");
  return lifecycleId + "-e" + authorityEpoch;
}

export function validateA6IssuancePolicy(policy) {
  const policyKeys = policy?.schemaVersion === 2 ? POLICY_KEYS : LEGACY_POLICY_KEYS;
  if (!exact(policy, policyKeys) || (policy.schemaVersion !== 1 && policy.schemaVersion !== 2)
    || policy.type !== "a6-bounded-pilot-issuance-policy" || a6PilotScope(policy.scope) === null
    || !COMMIT.test(policy.appSnapshotCommit || "") || !HASH.test(policy.manifestDigest || "")
    || !HASH.test(policy.runtimeRootHash || "") || !HASH.test(policy.selectionHash || "")
    || !HASH.test(policy.sourceGroupsHash || "") || !HASH.test(policy.releaseBindingHash || "")
    || !HASH.test(policy.releaseBindingReceiptCanonicalHash || "") || !HASH.test(policy.watcherTrustHash || "")
    || !ID.test(policy.watcherPrincipalId || "") || !absolute(policy.ledgerPath)
    || !absolute(policy.stateRoot) || !absolute(policy.releaseBundle) || !absolute(policy.releaseBinding)
    || !exact(policy.roles, ROLE_BINDING_KEYS) || !exact(policy.roleKeys, ["judge", "reviewer"])
    || !exact(policy.budget, POLICY_BUDGET_KEYS) || !exact(policy.validity, POLICY_VALIDITY_KEYS)
    || !exact(policy.watcherEnvironment, WATCHER_ENVIRONMENT_KEYS)) fail("policy_invalid");
  const target = compiledC341IsolatedTarget();
  const window = policy.allocation?.acquisitionWindow;
  const matchesIsolatedCore = target !== null && window?.sourceBasis?.purposeCoreId === target.purposeCoreId;
  if (matchesIsolatedCore && (policy.schemaVersion !== 2 || policy.allocation.schemaVersion !== 6
    || policy.scope !== "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" || !isC341FinitePilotWindow(window))) {
    fail("policy_isolated_purpose_invalid");
  }
  const appSignerKeyId = matchesIsolatedCore ? target.signingKeyId : ACTIVE_CATALOG_SIGNING_KEY_ID;
  if (policy.roles.appSignerKeyId !== appSignerKeyId
    || policy.roles.watcherPrincipalId !== policy.watcherPrincipalId
    || Object.values(policy.roles).some((value) => !ID.test(value || ""))
    || new Set([
      policy.roles.watcherPrincipalId, policy.roles.reviewerPrincipalId,
      policy.roles.judgePrincipalId, policy.roles.revocationAuthorityId,
    ]).size !== 4) fail("policy_roles_invalid");
  for (const [role, expectedPrincipal] of [
    ["reviewer", policy.roles.reviewerPrincipalId], ["judge", policy.roles.judgePrincipalId],
  ]) {
    const key = policy.roleKeys[role];
    const validFrom = iso(key?.validFrom);
    const validUntil = iso(key?.validUntil);
    if (!exact(key, POLICY_ROLE_KEYS) || !ID.test(key.credentialId || "")
      || !ID.test(key.principalId || "") || key.principalId !== expectedPrincipal
      || key.trustStoreSha256 !== policy.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256
      || validFrom === null || validUntil === null || validUntil <= validFrom
      || validUntil - validFrom > MAX_ROLE_KEY_VALIDITY_MS
      || !canonicalBase64Bytes(key.publicKeySpkiBase64)) {
      fail("policy_role_key_invalid");
    }
  }
  if (policy.roleKeys.reviewer.credentialId === policy.roleKeys.judge.credentialId
    || policy.roleKeys.reviewer.publicKeySpkiBase64 === policy.roleKeys.judge.publicKeySpkiBase64) {
    fail("policy_role_key_invalid");
  }
  const budget = policy.budget;
  if (policy.schemaVersion === 1) {
    if (budget.globalCeiling !== 600 || budget.baselineStarts !== 431 || budget.pilotMaxStarts !== 50
      || budget.sourceGroupMaxStarts !== 5 || budget.choiceARemainingStarts !== 88
      || budget.reserveStarts !== 31 || budget.baselineStarts + budget.pilotMaxStarts
        + budget.choiceARemainingStarts + budget.reserveStarts !== budget.globalCeiling) fail("policy_budget_invalid");
  } else if (budget.globalCeiling !== policy.allocation?.globalCeiling || budget.baselineStarts !== policy.allocation.globalConsumedStarts
    || budget.pilotMaxStarts !== policy.allocation.futurePilotStarts
    || budget.sourceGroupMaxStarts !== Math.max(...policy.allocation.futureGroupStarts)
    || budget.choiceARemainingStarts !== policy.allocation.choiceARemainingStarts
    || budget.reserveStarts !== policy.allocation.reserveStarts) fail("policy_budget_invalid");
  if (policy.schemaVersion === 2) try { validateA6PilotAllocation(policy.allocation, policy); } catch { fail("policy_allocation_invalid"); }
  // The legacy (v1) budget is the ten-record pilot's own; a v2 allocation has one counter per source group of its scope.
  if (policy.schemaVersion === 1 ? policy.scope !== "EXACT_TEN_RECORD_CAPTURE"
    : policy.allocation.groupConsumedStarts.length !== a6PilotScope(policy.scope).recordIds.length) fail("policy_scope_allocation_invalid");
  if (policy.schemaVersion === 2 && !plain(policy.standingPolicy)) fail("policy_standing_invalid");
  const validity = policy.validity;
  if (validity.authorityMaxSeconds !== 3600 || validity.reviewerMaxSeconds !== 3600
    || validity.judgeMaxSeconds !== 1800 || validity.clockSkewSeconds !== 300) fail("policy_validity_invalid");
  for (const [key, value] of Object.entries(policy.watcherEnvironment)) {
    if (key.endsWith("_SHA256") ? !HASH.test(value || "") : !absolute(value)) fail("policy_watcher_environment_invalid");
  }
  return policy;
}

async function validateRoleAuthorization(authorization, { authority, policy, role, nowMs }) {
  const key = policy.roleKeys[role];
  const expected = role === "reviewer"
    ? { role: "REVIEWER", actor: "catalog-independent-safety-net", capability: "REVIEW_OFFICIAL_HOST" }
    : { role: "JUDGE", actor: "catalog-maintenance-judge", capability: "APPROVE_CATALOG_RECORD" };
  if (!exact(authorization, ROLE_KEYS) || authorization.schemaVersion !== 1
    || authorization.type !== "bounded-pilot-role-authorization" || authorization.role !== expected.role
    || authorization.actor !== expected.actor || authorization.capability !== expected.capability
    || authorization.credentialId !== key.credentialId || authorization.principalId !== key.principalId
    || authorization.manifestDigest !== authority.manifestDigest
    || authorization.lifecycleId !== authority.lifecycleId
    || authorization.authorityId !== authority.authorityId
    || authorization.authorityEpoch !== authority.authorityEpoch
    || authorization.appSnapshotCommit !== authority.appSnapshotCommit
    || authorization.runtimeRootHash !== authority.runtimeRootHash
    || authorization.selectionHash !== authority.selectionHash
    || authorization.sourceGroupsHash !== authority.sourceGroupsHash
    || authorization.releaseBindingHash !== authority.releaseBindingHash
    || authorization.scope !== authority.scope || authorization.closedAggregates !== true
    || authorization.decision !== a6PilotScopeDecision(authority.scope)
    || authorization.signatureAlgorithm !== "Ed25519"
    || !/^[A-Za-z0-9_-]{16,128}$/.test(authorization.nonce || "")) fail("role_binding_invalid");
  const issued = iso(authorization.issuedAt);
  const expires = iso(authorization.expiresAt);
  const keyValidFrom = iso(key.validFrom);
  const keyValidUntil = iso(key.validUntil);
  const maximum = role === "reviewer" ? policy.validity.reviewerMaxSeconds : policy.validity.judgeMaxSeconds;
  if (issued === null || expires === null || expires <= issued || expires - issued > maximum * 1000
    || issued < iso(authority.validFrom) || expires > iso(authority.validUntil)
    || issued < keyValidFrom || expires > keyValidUntil
    || nowMs < issued - policy.validity.clockSkewSeconds * 1000 || nowMs >= expires) fail("role_time_invalid");
  const signature = canonicalBase64Bytes(authorization.signatureBase64);
  const publicKeyBytes = canonicalBase64Bytes(key.publicKeySpkiBase64);
  if (!signature || signature.length !== 64 || !publicKeyBytes) fail("role_signature_invalid");
  try {
    const publicKey = await globalThis.crypto.subtle.importKey("spki", publicKeyBytes, { name: "Ed25519" }, false, ["verify"]);
    if (!await globalThis.crypto.subtle.verify("Ed25519", publicKey, signature, await roleSigningBytes(roleCore(authorization)))) {
      fail("role_signature_invalid");
    }
  } catch (error) {
    if (String(error?.message || "").startsWith("a6_authority_")) throw error;
    fail("role_signature_invalid");
  }
}

export async function validateA6RoleAuthorization(
  authorization,
  { authority, policy: policyInput, role, now = new Date() } = {},
) {
  if (role !== "reviewer" && role !== "judge") fail("role_invalid");
  const policy = validateA6IssuancePolicy(policyInput);
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) fail("role_time_invalid");
  await validateRoleAuthorization(authorization, { authority, policy, role, nowMs });
  return authorization;
}

export async function validateUnsignedA6Authority(authority, policyInput, { now = new Date() } = {}) {
  const policy = validateA6IssuancePolicy(policyInput);
  const nowMs = now.getTime();
  const authorityKeys = authority?.schemaVersion === 3 ? AUTHORITY_KEYS : LEGACY_AUTHORITY_KEYS;
  if (!Number.isFinite(nowMs) || !exact(authority, authorityKeys)
    || (authority.schemaVersion !== 2 && authority.schemaVersion !== 3) || authority.type !== "governed-bounded-pilot-authorization"
    || authority.mode !== "SUPERVISED" || authority.offlineTransport !== null
    || authority.qualificationPublicKey !== null || authority.scope !== policy.scope
    || authority.closedAggregates !== true || authority.revoked !== false || authority.selectionAllowed !== true
     || (policy.schemaVersion === 2 && canonical(authority.allocation) !== canonical(policy.allocation))
    || authority.manifestDigest !== policy.manifestDigest || authority.appSnapshotCommit !== policy.appSnapshotCommit
    || authority.runtimeRootHash !== policy.runtimeRootHash || authority.selectionHash !== policy.selectionHash
    || authority.sourceGroupsHash !== policy.sourceGroupsHash || authority.releaseBindingHash !== policy.releaseBindingHash
    || authority.policyHash !== await a6IssuancePolicyHash(policy)
    || authority.releaseBundle !== policy.releaseBundle || authority.releaseBinding !== policy.releaseBinding
    || authority.ledgerPath !== policy.ledgerPath || authority.stateRoot !== policy.stateRoot
    || authority.watcherPrincipalId !== policy.watcherPrincipalId || authority.watcherTrustHash !== policy.watcherTrustHash
    || authority.lifecycleId !== a6AuthorityLifecycleId(policy)
    || authority.authorityId !== a6AuthorityId(authority.lifecycleId, authority.authorityEpoch)
    || !Number.isSafeInteger(authority.authorityEpoch) || authority.authorityEpoch < 1
    || canonical(authority.roles) !== canonical(policy.roles)
    || canonical(authority.watcherEnvironment) !== canonical(policy.watcherEnvironment)
    || !exact(authority.roleAuthorizations, ["judge", "reviewer"])) fail("request_invalid");
  if (policy.schemaVersion === 2) {
    if (authority.schemaVersion !== 3 || canonical(authority.standingPolicy) !== canonical(policy.standingPolicy)) fail("standing_policy_invalid");
    await validateA6CaptureStandingPolicy(policy.standingPolicy, { subject: policy, officialRoleKeys: policy.roleKeys, now });
  } else if (authority.schemaVersion !== 2) fail("request_invalid");
  if (authority.authorityEpoch === 1) {
    if (authority.supersedes !== null) fail("supersession_invalid");
  } else if (!exact(authority.supersedes, ["authorityEpoch", "authorityId", "unsignedAuthorityHash"])
    || authority.supersedes.authorityEpoch !== authority.authorityEpoch - 1
    || authority.supersedes.authorityId !== a6AuthorityId(authority.lifecycleId, authority.authorityEpoch - 1)
    || !HASH.test(authority.supersedes.unsignedAuthorityHash || "")) {
    fail("supersession_invalid");
  }
  const validFrom = iso(authority.validFrom);
  const validUntil = iso(authority.validUntil);
  if (validFrom === null || validUntil === null || validUntil <= validFrom
    || validUntil - validFrom > policy.validity.authorityMaxSeconds * 1000
    || validFrom > nowMs || nowMs >= validUntil) fail("authority_time_invalid");
  if (policy.schemaVersion === 2 && (validFrom < Date.parse(policy.standingPolicy.windowStart)
    || validUntil > Date.parse(policy.standingPolicy.windowEnd))) fail("standing_policy_window_invalid");
  if (policy.allocation?.schemaVersion === 3 && (validFrom < Date.parse(policy.allocation.capacity.effectiveFrom)
    || validUntil > Date.parse(policy.allocation.capacity.expiresAt))) fail("capacity_window_invalid");
  if (policy.allocation?.schemaVersion === 4 && !a6ProspectiveWindowContainsInterval(policy.allocation.acquisitionWindow,
    authority.validFrom, authority.validUntil)) fail("prospective_window_invalid");
  if (policy.allocation?.schemaVersion === 5 && !a6FinitePilotWindowContainsInterval(policy.allocation.acquisitionWindow,
    authority.validFrom, authority.validUntil)) fail("finite_pilot_window_invalid");
  if (policy.allocation?.schemaVersion === 6 && !a6FinitePilotProgrammeWindows(policy.allocation.acquisitionWindow)
    .slice(1).some(window => a6FinitePilotWindowContainsInterval(window, authority.validFrom, authority.validUntil)))
    fail("finite_pilot_programme_window_invalid");
  const revocation = authority.revocationAuthorization;
  const revocationKeys = [
    "appSnapshotCommit", "authorityId", "contract", "manifestDigest", "releaseBinding",
    "releaseBindingHash", "releaseBundle", "schemaVersion", "status", "type",
  ];
  if (!exact(revocation, revocationKeys) || revocation.schemaVersion !== 1
    || revocation.type !== "bounded-pilot-revocation-authorization"
    || revocation.authorityId !== policy.roles.revocationAuthorityId
    || revocation.contract !== "EXISTING_GOVERNED_RELEASE_VERIFICATION"
    || revocation.status !== "REQUIRE_CURRENT_AT_CHILD_START"
    || revocation.manifestDigest !== policy.manifestDigest || revocation.appSnapshotCommit !== policy.appSnapshotCommit
    || revocation.releaseBindingHash !== policy.releaseBindingHash
    || revocation.releaseBundle !== policy.releaseBundle || revocation.releaseBinding !== policy.releaseBinding) {
    fail("revocation_invalid");
  }
  await validateA6RoleAuthorization(authority.roleAuthorizations.reviewer, {
    authority,
    policy,
    role: "reviewer",
    now,
  });
  if (authority.roleAuthorizations.judge?.nonce
    !== await reviewerBindingNonce(authority.roleAuthorizations.reviewer)) {
    fail("judge_reviewer_binding_invalid");
  }
  await validateA6RoleAuthorization(authority.roleAuthorizations.judge, {
    authority,
    policy,
    role: "judge",
    now,
  });
  return authority;
}

export const a6AuthorityInternals = Object.freeze({
  canonical,
  reviewerBindingNonce,
  roleCore,
  roleSigningBytes,
});
