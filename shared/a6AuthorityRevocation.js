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
import { compiledC341IsolatedTarget } from "./c341IsolatedPilotTarget.js";

function authorityKeyId(pinnedKeys) {
  const target = compiledC341IsolatedTarget();
  return target && Object.keys(pinnedKeys ?? {}).length === 1 && pinnedKeys[target.signingKeyId] === target.publicKeySpki
    ? target.signingKeyId : ACTIVE_CATALOG_SIGNING_KEY_ID;
}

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
  { now = new Date(), pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS, keyId = authorityKeyId(pinnedKeys) } = {},
) {
  const { signature, ...unsigned } = control || {};
  await validateUnsignedA6AuthorityControl(unsigned, policyInput, { now });
  if (signature?.keyId !== keyId) fail("root_key_invalid");
  const verified = await verifyCatalogEnvelopeSignature(control, { pinnedKeys });
  if (!verified.valid) fail("signature_invalid");
  return control;
}

export async function verifySignedA6Authority(
  authority,
  policyInput,
  { now = new Date(), pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS, keyId = authorityKeyId(pinnedKeys), restoreOnly = false } = {},
) {
  const { signature, ...unsigned } = authority || {};
  const validationTime = restoreOnly
    ? new Date(Math.max(Date.parse(unsigned.validFrom), Date.parse(unsigned.validUntil) - 1))
    : now;
  await validateUnsignedA6Authority(unsigned, policyInput, { now: validationTime });
  if (signature?.keyId !== keyId) fail("authority_root_key_invalid");
  const verified = await verifyCatalogEnvelopeSignature(authority, { pinnedKeys });
  if (!verified.valid) fail("authority_signature_invalid");
  return authority;
}

/** Pure replay of the existing signed-control floor; callers separately authenticate genesis storage/authority. */
export async function replayA6AuthorityControlChain({ genesis, controls, policy: policyInput,
  now = new Date(), pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS, keyId = authorityKeyId(pinnedKeys) }) {
  const policy = validateA6IssuancePolicy(policyInput);
  const invalid = code => { throw new TypeError("a6_authority_chain_" + code); };
  if (!Array.isArray(controls) || controls.length > 10000
    || !identityTuple(genesis, a6AuthorityLifecycleId(policy), 1)) invalid("GENESIS_INVALID");
  const revokedAuthorityIds = new Set(), successions = new Map();
  let previousControlHash = null, active = genesis;
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    await verifySignedA6AuthorityControl(control, policy, { now, pinnedKeys, keyId });
    if (control.sequence !== index + 1 || control.previousControlHash !== previousControlHash) invalid("CHAIN_INVALID");
    const expected = active || { authorityId: control.lifecycleId + "-e1", authorityEpoch: 1,
      unsignedAuthorityHash: control.unsignedAuthorityHash };
    if (control.authorityId !== expected.authorityId || control.authorityEpoch !== expected.authorityEpoch
      || control.unsignedAuthorityHash !== expected.unsignedAuthorityHash) invalid("ACTIVE_TARGET_INVALID");
    if (revokedAuthorityIds.has(control.authorityId)) invalid("DUPLICATE_TARGET");
    revokedAuthorityIds.add(control.authorityId);
    if (control.action === "SUPERSEDE") {
      successions.set(control.authorityId, control.successor.authorityId); active = control.successor;
    } else {
      active = null; if (index !== controls.length - 1) invalid("TERMINAL_REVOCATION_NOT_LAST");
    }
    previousControlHash = await a6AuthorityControlHash(control);
  }
  return Object.freeze({ sequence: controls.length, controlHash: previousControlHash,
    active, revokedAuthorityIds, successions });
}

export const a6AuthorityRevocationInternals = Object.freeze({ CONTROL_KEYS, identityTuple });
