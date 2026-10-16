// K1 preparation/inspection only. A signature match is not human-presence or execution authority.
import { canonicalCatalogJson, catalogEnvelopeSignaturePayload, verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";

export const K1_TOUCHID_KEY_ID = "catalystcash-k1-touchid-v1";
const PRODUCTION_HUMAN_KEYS = Object.freeze({});
const PURPOSE = "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS";
const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const HASH_FIELDS = Object.freeze(["configSha256", "stageDigest", "manifestDigest", "tupleDigest",
  "authorityDigest", "floorDigest", "sourceWindowDigest", "nonce"]);
const COMMIT_FIELDS = Object.freeze(["appSnapshotCommit", "implementationCommit"]);
const FIELDS = Object.freeze(["schemaVersion", "type", "purpose", "signingPath", "scope", "civilDate",
  "ownerPrincipalId", "ownerEpoch", ...HASH_FIELDS, ...COMMIT_FIELDS, "issuedAt", "expiresAt"]);
const fail = code => { throw new TypeError("K1_" + code); };
function challengeFields(value) {
  const version = value && Object.getOwnPropertyDescriptor(value, "schemaVersion")?.value;
  return version === 2 ? [...FIELDS, "contextDigest"] : FIELDS;
}
function plainData(value, fields) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype
    || Reflect.ownKeys(value).length !== fields.length) fail("CHALLENGE_SHAPE");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (!fields.every(key => Object.hasOwn(descriptors, key) && descriptors[key].enumerable
    && Object.hasOwn(descriptors[key], "value"))) fail("CHALLENGE_SHAPE");
  return Object.freeze(Object.fromEntries(fields.map(key => [key, descriptors[key].value])));
}
function civil(date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = type => parts.find(part => part.type === type).value;
  return { day: get("year") + "-" + get("month") + "-" + get("day"), eligible: Number(get("hour")) >= 9 };
}
function timestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("TIME_INVALID");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) fail("TIME_INVALID");
  return date;
}
/** Validates bytes and temporal binding only; does not authenticate any supplied digest. */
export function validateK1PresenceChallenge(value, now = null) {
  const fields = challengeFields(value);
  value = plainData(value, fields);
  if (![1, 2].includes(value.schemaVersion) || value.type !== "pilot-k1-presence-challenge" || value.purpose !== PURPOSE
    || value.signingPath !== "K1_SUPERVISED" || value.scope !== SCOPE) fail("DOMAIN");
  if (typeof value.civilDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.civilDate)
    || typeof value.ownerPrincipalId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.ownerPrincipalId)
    || !Number.isInteger(value.ownerEpoch) || value.ownerEpoch < 1 || value.ownerEpoch > 2147483647) fail("OWNER_OR_DAY");
  for (const field of [...HASH_FIELDS, ...(value.schemaVersion === 2 ? ["contextDigest"] : [])]) if (typeof value[field] !== "string" || !/^[a-f0-9]{64}$/.test(value[field])) fail("DIGEST");
  for (const field of COMMIT_FIELDS) if (typeof value[field] !== "string" || !/^[a-f0-9]{40}$/.test(value[field])) fail("COMMIT");
  const issued = timestamp(value.issuedAt), expires = timestamp(value.expiresAt);
  const duration = expires - issued, issuedCivil = civil(issued);
  if (duration <= 0 || duration > 30 * 60 * 1000 || !issuedCivil.eligible
    || issuedCivil.day !== value.civilDate || civil(expires).day !== value.civilDate) fail("WINDOW");
  if (now !== null) {
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail("CLOCK");
    if (now < issued || now >= expires || civil(now).day !== value.civilDate || !civil(now).eligible) fail("NOT_CURRENT_TODAY");
  }
  return Object.freeze(Object.fromEntries(fields.map(key => [key, value[key]])));
}
export function k1PresencePayload(challenge) {
  return catalogEnvelopeSignaturePayload(validateK1PresenceChallenge(challenge), K1_TOUCHID_KEY_ID);
}
/** Public-key inspection seam. TEST pins and copied files never yield a production claim permit. */
export async function inspectK1PresenceSignature({ receipt, expectedChallenge, now, pinnedKeys }) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail("CLOCK");
  const expected = validateK1PresenceChallenge(expectedChallenge, now);
  const fields = challengeFields(receipt);
  receipt = plainData(receipt, [...fields, "signature"]);
  const signature = plainData(receipt.signature, ["algorithm", "keyId", "value"]);
  const challenge = validateK1PresenceChallenge(Object.fromEntries(fields.map(key => [key, receipt[key]])), now);
  if (canonicalCatalogJson(challenge) !== canonicalCatalogJson(expected)
    || signature.keyId !== K1_TOUCHID_KEY_ID) fail("RECEIPT_BINDING");
  // Validate, compare and verify one immutable complete envelope across the key-import await.
  const stableReceipt = Object.freeze({ ...challenge, signature });
  const checked = await verifyCatalogEnvelopeSignature(stableReceipt, { pinnedKeys });
  return Object.freeze({ type: "k1-signature-inspection", valid: checked.valid, reason: checked.reason ?? null,
    executionAuthority: false, humanPresenceQualified: false, claimAllowed: false,
    limit: "Cryptographic match only; enrolled custody, fresh authority/floor/window and nonce claim are not qualified." });
}
export function inspectProductionK1Route() {
  return Object.freeze({ type: "k1-production-route", status: "HOLD", code: 78,
    keyId: K1_TOUCHID_KEY_ID, pinnedHumanKeys: Object.keys(PRODUCTION_HUMAN_KEYS).length,
    executionAuthority: false, claimAllowed: false, nativeHelperInvoked: false,
    reason: "INDEPENDENT_ENROLLMENT_CUSTODY_AND_CLAIM_BINDING_REQUIRED" });
}
