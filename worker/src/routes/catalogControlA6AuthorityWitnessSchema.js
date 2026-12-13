// A distinct read-only witness. Verification never grants execution, enrollment or deployment.
import { canonicalCatalogJson, signCatalogEnvelope, verifyCatalogEnvelopeSignature } from "../../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS } from "../../../shared/catalogSigningKeys.js";
import { a6PilotScope } from "../../../shared/a6PilotScopes.js";
import { normalizeCatalogControlRuntimeVersion } from "./catalogControlRuntimeVersion.js";
import { normalizeCatalogRecordControlBinding } from "./catalogRecordControlBinding.js";
export const A6_WITNESS_PATH = "/api/admin/catalog-control/a6-authority-witness";
export const A6_WITNESS_TYPE = "catalog-control-a6-authority-witness";
const HASH = /^[a-f0-9]{64}$/, COMMIT = /^[a-f0-9]{40}$/;
const KEYS = ["schemaVersion", "type", "challenge", "attestedAt", "workerName", "runtimeVersion",
  "publicCatalogCanonicalHash", "recordControl", "selection", "authorityState", "authority", "floor",
  "policyBindings", "decision", "reasons", "executionAllowed"];
const SELECTION_KEYS = ["lifecycleId", "scope", "appSnapshotCommit", "manifestDigest", "runtimeRootHash",
  "selectionHash", "sourceGroupsHash", "releaseBindingHash"];
const EXPECTED_KEYS = ["runtimeVersion", "publicCatalogCanonicalHash", "recordControl", "selection", "authority", "floor", "policyBindings"];
const REASONS = Object.freeze({ UNCONFIGURED: "ISSUANCE_POLICY_NOT_CONFIGURED", ABSENT: "AUTHORITY_NOT_ISSUED",
  ACTIVE: "AUTHORITY_FLOOR_OBSERVED", EXPIRED: "AUTHORITY_EXPIRED", REVOKED: "AUTHORITY_REVOKED" });
const K2_REASON = "RECORD_JUDGE_DELEGATION_NOT_ATTESTED";
const hash = value => typeof value === "string" && HASH.test(value);
const commit = value => typeof value === "string" && COMMIT.test(value);
const same = (a, b) => canonicalCatalogJson(a) === canonicalCatalogJson(b);
const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable && Object.hasOwn(descriptor, "value");
  });
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value))
  && new Date(Date.parse(value)).toISOString() === value;
const identity = (value, lifecycle) => exact(value, ["authorityId", "authorityEpoch", "unsignedAuthorityHash"])
  && Number.isSafeInteger(value.authorityEpoch) && value.authorityEpoch > 0
  && value.authorityId === lifecycle + "-e" + value.authorityEpoch && hash(value.unsignedAuthorityHash);
export function authorityWitnessReasons(state) {
  if (!Object.hasOwn(REASONS, state)) throw new TypeError("a6_witness_state_invalid");
  return [REASONS[state], K2_REASON].sort();
}
export function validateUnsignedAuthorityWitness(value, { now = new Date(), target = null } = {}) {
  const fail = () => { throw new TypeError("a6_witness_schema_invalid"); };
  if (!exact(value, target ? [...KEYS, "targetDigest"] : KEYS) || value.schemaVersion !== (target ? 2 : 1)
    || (target && (!hash(target.targetDigest) || value.targetDigest !== target.targetDigest)) || value.type !== A6_WITNESS_TYPE
    || !hash(value.challenge) || !iso(value.attestedAt) || !(now instanceof Date) || !Number.isFinite(now.getTime())
    || now.getTime() - Date.parse(value.attestedAt) > 300000 || Date.parse(value.attestedAt) - now.getTime() > 30000
    || value.workerName !== (target?.workerName ?? "catalystcash-api") || !hash(value.publicCatalogCanonicalHash)
    || !normalizeCatalogControlRuntimeVersion(value.runtimeVersion)
    || !same(normalizeCatalogControlRuntimeVersion(value.runtimeVersion), value.runtimeVersion)
    || !normalizeCatalogRecordControlBinding(value.recordControl)
    || !same(normalizeCatalogRecordControlBinding(value.recordControl), value.recordControl)
    || value.executionAllowed !== false || value.decision !== "HOLD"
    || !Object.hasOwn(REASONS, value.authorityState)
    || !Array.isArray(value.reasons) || !same(value.reasons, authorityWitnessReasons(value.authorityState))
    || !exact(value.policyBindings, ["issuancePolicyHash", "captureStandingPolicyHash", "recordJudgeDelegation"])
    || !exact(value.policyBindings.recordJudgeDelegation, ["status", "hash"])
    || value.policyBindings.recordJudgeDelegation.status !== "NOT_CONFIGURED" || value.policyBindings.recordJudgeDelegation.hash !== null)
    fail();
  const configured = value.authorityState !== "UNCONFIGURED";
  if (!configured) {
    if (value.selection !== null || value.authority !== null || value.floor !== null
      || value.policyBindings.issuancePolicyHash !== null || value.policyBindings.captureStandingPolicyHash !== null) fail();
  } else {
    const selection = value.selection;
    if (!exact(selection, SELECTION_KEYS) || selection.lifecycleId !== "a6-" + selection.releaseBindingHash
      || !a6PilotScope(selection.scope) || !commit(selection.appSnapshotCommit)
      || !SELECTION_KEYS.slice(3).every(key => hash(selection[key]))
      || !hash(value.policyBindings.issuancePolicyHash)
      || (value.policyBindings.captureStandingPolicyHash !== null && !hash(value.policyBindings.captureStandingPolicyHash))) fail();
    if (value.authorityState === "ABSENT") {
      if (value.authority !== null || value.floor !== null) fail();
    } else {
      const floor = value.floor;
      if (!exact(floor, ["lifecycleId", "sequence", "controlHash", "active"])
        || floor.lifecycleId !== selection.lifecycleId || !Number.isSafeInteger(floor.sequence) || floor.sequence < 0
        || (floor.sequence === 0 ? floor.controlHash !== null : !hash(floor.controlHash))) fail();
      if (value.authorityState === "REVOKED") {
        if (value.authority !== null || floor.active !== null || floor.sequence === 0) fail();
      } else {
        const authority = value.authority;
        if (!exact(authority, ["authorityId", "authorityEpoch", "unsignedAuthorityHash", "validFrom", "validUntil"])
          || !identity(floor.active, selection.lifecycleId)
          || !same(floor.active, { authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch,
            unsignedAuthorityHash: authority.unsignedAuthorityHash })
          || !iso(authority.validFrom) || !iso(authority.validUntil) || Date.parse(authority.validUntil) <= Date.parse(authority.validFrom)
          || (value.authorityState === "ACTIVE" && (Date.parse(authority.validFrom) > Date.parse(value.attestedAt)
            || Date.parse(authority.validUntil) <= Date.parse(value.attestedAt)))
          || (value.authorityState === "EXPIRED" && Date.parse(authority.validUntil) > Date.parse(value.attestedAt))) fail();
      }
    }
  }
  return value;
}
// Capture data descriptors before any await; verify and compare the same immutable bytes.
function witnessDataSnapshot(value, depth = 0) {
  const invalid = () => { throw new TypeError("a6_witness_data_invalid"); };
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || depth > 16) invalid();
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== "string") || keys.length > 257) invalid();
  const descriptors = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(value, key)]));
  if (Array.isArray(value)) {
    const length = descriptors.get("length")?.value;
    if (Object.getPrototypeOf(value) !== Array.prototype || !Number.isSafeInteger(length)
      || length < 0 || length > 256 || keys.length !== length + 1) invalid();
    return Object.freeze(Array.from({ length }, (_, index) => {
      const descriptor = descriptors.get(String(index));
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) invalid();
      return witnessDataSnapshot(descriptor.value, depth + 1);
    }));
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) invalid();
  return Object.freeze(Object.fromEntries(keys.map(key => {
    const descriptor = descriptors.get(key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) invalid();
    return [key, witnessDataSnapshot(descriptor.value, depth + 1)];
  })));
}
export async function verifyAuthorityWitness(value, { challenge, expected, now = new Date(),
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS, subtle, target = null } = {}) {
  try {
    value = witnessDataSnapshot(value);
    expected = witnessDataSnapshot(expected);
    if (!exact(value, [...KEYS, ...(target ? ["targetDigest"] : []), "signature"])
      || value.signature?.keyId !== (target?.signingKeyId ?? ACTIVE_CATALOG_SIGNING_KEY_ID)
      || !hash(challenge) || value.challenge !== challenge || !exact(expected, EXPECTED_KEYS))
      throw new TypeError("a6_witness_binding_invalid");
    const { signature: _signature, ...unsigned } = value;
    validateUnsignedAuthorityWitness(unsigned, { now, target });
    if (!EXPECTED_KEYS.every(key => same(unsigned[key], expected[key]))) throw new TypeError("a6_witness_binding_invalid");
    const result = await verifyCatalogEnvelopeSignature(value, { pinnedKeys, subtle });
    if (!result.valid) throw new TypeError("a6_witness_signature_invalid");
    return Object.freeze({ valid: true, executionAllowed: false, authorityState: unsigned.authorityState });
  } catch (error) {
    return Object.freeze({ valid: false, executionAllowed: false, reason: String(error?.message || "a6_witness_invalid") });
  }
}
export async function signAuthorityWitness(unsigned, env, { now = new Date(),
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS, subtle, target = null, signer = null } = {}) {
  validateUnsignedAuthorityWitness(unsigned, { now, target });
  const keyId = target?.signingKeyId ?? ACTIVE_CATALOG_SIGNING_KEY_ID;
  const key = signer ?? { keyId: env?.CATALOG_SIGNING_KEY_ID, privateKeyPkcs8: env?.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL };
  if (key.keyId !== keyId || !String(key.privateKeyPkcs8 || "").trim() || (target && !signer))
    throw new TypeError("a6_witness_signer_unavailable");
  const signed = await signCatalogEnvelope(unsigned, { keyId, privateKeyPkcs8: key.privateKeyPkcs8, subtle });
  const expected = Object.fromEntries(EXPECTED_KEYS.map(key => [key, unsigned[key]]));
  const verified = await verifyAuthorityWitness(signed, { challenge: unsigned.challenge, expected, now, pinnedKeys, subtle, target });
  if (!verified.valid) throw new TypeError("a6_witness_self_verification_failed");
  return signed;
}
