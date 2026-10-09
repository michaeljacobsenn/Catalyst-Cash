import {
  a6AuthorityId,
  a6AuthorityInternals,
  a6AuthorityLifecycleId,
  a6IssuancePolicyHash,
  validateA6IssuancePolicy,
  validateUnsignedA6Authority,
} from "./a6BoundedPilotAuthority.js";
import { verifyCatalogEnvelopeSignature } from "./catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS } from "./catalogSigningKeys.js";

export const A6_AUTHORITY_CONTROL_PATH = "/api/admin/catalog-control/a6-authority-control";

const HASH = /^[a-f0-9]{64}$/;
const CONTROL_KEYS = [
  "action", "appSnapshotCommit", "authorityEpoch", "authorityId", "controlId", "issuedAt",
  "lifecycleId", "manifestDigest", "previousControlHash", "reason", "releaseBindingHash",
  "policyHash", "revocationAuthorityId", "runtimeRootHash", "schemaVersion", "scope", "selectionHash", "sequence",
  "sourceGroupsHash", "successor", "type", "unsignedAuthorityHash",
];

function exact(value, keys) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function identityTuple(value, lifecycleId, epoch) {
  return exact(value, ["authorityEpoch", "authorityId", "unsignedAuthorityHash"])
    && value.authorityEpoch === epoch
    && value.authorityId === a6AuthorityId(lifecycleId, epoch)
    && HASH.test(value.unsignedAuthorityHash || "");
}

function iso(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}

function fail(code) {
  throw new TypeError("a6_authority_control_" + code);
}

async function sha256Hex(value) {
  const bytes = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(a6AuthorityInternals.canonical(value)),
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function a6AuthorityControlHash(control) {
  const { signature: _signature, ...unsigned } = control;
  return sha256Hex(unsigned);
}

export async function a6UnsignedAuthorityHash(authority) {
  const { signature: _signature, ...unsigned } = authority;
  return sha256Hex(unsigned);
}

export async function validateUnsignedA6AuthorityControl(control, policyInput, { now = new Date() } = {}) {
  const policy = validateA6IssuancePolicy(policyInput);
  const nowMs = now.getTime();
  const issuedAt = iso(control?.issuedAt);
  const lifecycleId = a6AuthorityLifecycleId(policy);
  if (!Number.isFinite(nowMs) || !exact(control, CONTROL_KEYS)
    || control.schemaVersion !== 2 || control.type !== "a6-authority-control"
    || !["REVOKE", "SUPERSEDE"].includes(control.action)
    || control.scope !== policy.scope || control.lifecycleId !== lifecycleId
    || control.revocationAuthorityId !== policy.roles.revocationAuthorityId
    || control.manifestDigest !== policy.manifestDigest
    || control.appSnapshotCommit !== policy.appSnapshotCommit
    || control.releaseBindingHash !== policy.releaseBindingHash
    || control.runtimeRootHash !== policy.runtimeRootHash
    || control.selectionHash !== policy.selectionHash
    || control.sourceGroupsHash !== policy.sourceGroupsHash
    || control.policyHash !== await a6IssuancePolicyHash(policy)
    || !HASH.test(control.unsignedAuthorityHash || "")
    || !Number.isSafeInteger(control.authorityEpoch) || control.authorityEpoch < 1
    || control.authorityId !== a6AuthorityId(lifecycleId, control.authorityEpoch)
    || !Number.isSafeInteger(control.sequence) || control.sequence < 1
    || control.controlId !== lifecycleId + "-control-" + control.sequence
    || (control.sequence === 1 ? control.previousControlHash !== null : !HASH.test(control.previousControlHash || ""))
    || issuedAt === null || issuedAt > nowMs + policy.validity.clockSkewSeconds * 1000) fail("invalid");
  if (control.action === "REVOKE") {
    if (control.reason !== "ROOT_REVOKE" || control.successor !== null) fail("invalid");
  } else if (control.reason !== "ROOT_SUPERSEDE"
    || !identityTuple(control.successor, lifecycleId, control.authorityEpoch + 1)) fail("invalid");
  return control;
}

export async function verifySignedA6AuthorityControl(
  control,
  policyInput,
  { now = new Date(), pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS } = {},
) {
  const { signature, ...unsigned } = control || {};
  await validateUnsignedA6AuthorityControl(unsigned, policyInput, { now });
  if (signature?.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID) fail("root_key_invalid");
  const verified = await verifyCatalogEnvelopeSignature(control, { pinnedKeys });
  if (!verified.valid) fail("signature_invalid");
  return control;
}

export async function verifySignedA6Authority(
  authority,
  policyInput,
  { now = new Date(), pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS, restoreOnly = false } = {},
) {
  const { signature, ...unsigned } = authority || {};
  const validationTime = restoreOnly
    ? new Date(Math.max(Date.parse(unsigned.validFrom), Date.parse(unsigned.validUntil) - 1))
    : now;
  await validateUnsignedA6Authority(unsigned, policyInput, { now: validationTime });
  if (signature?.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID) fail("authority_root_key_invalid");
  const verified = await verifyCatalogEnvelopeSignature(authority, { pinnedKeys });
  if (!verified.valid) fail("authority_signature_invalid");
  return authority;
}

export const a6AuthorityRevocationInternals = Object.freeze({ CONTROL_KEYS, identityTuple });
