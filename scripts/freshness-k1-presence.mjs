// K1 preparation/inspection only. A signature match is not human-presence or execution authority.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";
import { canonicalCatalogJson, catalogEnvelopeSignaturePayload, verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";

export const K1_TOUCHID_KEY_ID = "catalystcash-k1-touchid-v1";
const PRODUCTION_HUMAN_KEYS = Object.freeze({
  "catalystcash-k1-touchid-v1": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEbRsHPlGNCR_C-Tzbpcom8liP_C1aJiW8LtO8zeG_XvFCt1K_W1NRkiwLkqy1MXh3SWbqMIsnxbg6f8DVEmvr2Q"
});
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
/** Historical signature authentication only; this never supplies current presence or execution. */
export async function inspectHistoricalK1Presence(k1){
  if(k1?.publicKeySpki!==PRODUCTION_HUMAN_KEYS[K1_TOUCHID_KEY_ID])fail("HISTORICAL_PIN");
  const inspected=await inspectK1PresenceSignature({receipt:k1.receipt,expectedChallenge:k1.challenge,
    now:new Date(k1.challenge.issuedAt),pinnedKeys:PRODUCTION_HUMAN_KEYS});
  return Object.freeze({...inspected,historicalOnly:true,currentPresenceQualified:false,executionAuthority:false});
}
export function inspectProductionK1Route() {
  return Object.freeze({ type: "k1-production-route", status: "HOLD", code: 78,
    keyId: K1_TOUCHID_KEY_ID, pinnedHumanKeys: Object.keys(PRODUCTION_HUMAN_KEYS).length,
    executionAuthority: false, claimAllowed: false, nativeHelperInvoked: false,
    reason: "INDEPENDENT_ENROLLMENT_CUSTODY_AND_CLAIM_BINDING_REQUIRED" });
}

// Fixed C142_LIBRARY_VALIDATED build qualifies read-only TEST observation only, never enrolled identity or custody.
const READONLY_BUILD = Object.freeze({
  sourceSha256: "a7644aad0f9102502d08e0992c5dd380bd132da41c311634d1b3632f429c2f07",
  binarySha256: "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0",
  recordSha256: "dcd5a49cbf76a8c79be38b8cf0cb9cf28d85aa60acc031499e797bff02f00742",
});
const PROVIDER_ADOPTIONS = Object.freeze([Object.freeze({
  "schemaVersion": 2,
  "type": "k1-public-provider-adoption",
  "signingPath": "K1_SUPERVISED",
  "launchProtocol": 2,
  "ownerPrincipalId": "michaeljacobsen",
  "ownerEpoch": 1,
  "deviceBindingSha256": "14dffc13576abc412e333802fa3a1ec2adf96e0289507755de8c513a8d4f1ddd",
  "accountBindingSha256": "1d3dc8f0b2e240e4f42396178e6b849eea44ced7ed556eea00bb78358e628586",
  "adoptedAt": "2026-11-11T17:36:18.000Z",
  "expiresAt": "2026-12-02T17:36:18.000Z",
  "key": {
    "keyId": "catalystcash-k1-touchid-v1",
    "publicKeySpki": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEbRsHPlGNCR_C-Tzbpcom8liP_C1aJiW8LtO8zeG_XvFCt1K_W1NRkiwLkqy1MXh3SWbqMIsnxbg6f8DVEmvr2Q",
    "publicKeySpkiSha256": "30efcd7249112c4bbe502762c1894927333ea7f2e7203cb59c7fa1e409dd9f43",
    "applicationTag": "com.catalystcash.freshness.k1.touchid.v1",
    "tokenId": "SecureEnclave",
    "accessControl": "biometryCurrentSet|privateKeyUsage",
    "accessibility": "WhenUnlockedThisDeviceOnly",
    "touchIDReuseSeconds": 0,
    "algorithm": "ECDSA-P256-SHA256"
  },
  "ceremony": {
    "requestSha256": "990a8a1ce4d7f32335453f6a9dd9d682715f6d6a70cbf299b137badb6efb0bf8",
    "publicRecordSha256": "a86d9a3c886115d3fbab045b88547bcbdb49165bcafd635f149c50fe0b005b5e",
    "independentReviewSha256": "6354131a509db8994b3508e2310a299847e1d8bf6d8d118d69b659edd703c5ca",
    "humanAdoptionSha256": "3f71844c8f37428f2da3c02f6bea3004a260d5a1e481862fd99d6874f94b7498"
  },
  "helper": {
    "canonicalPath": "/Users/michaeljacobsen/.codex/worktrees/freshness-live-preflight-c245/CatalystCash/tmp/C253-provider-adoption-candidate/CatalystCashK1Approval.app/Contents/MacOS/freshness-k1-touchid",
    "binarySha256": "079a8a84e5c01cdde392b94907e0903e07ec3eef523a47defcd0c3b16998ecaf",
    "sourceSha256": "08e81061ccc03eba9e07cdca08957c98203c10e66ad547bbb99ec648e951c770",
    "sourceGitCommit": "4eaf89979214aa324bed39ccb5be959aac171a70",
    "sourceGitTree": "507c308137aeabd0a50fe93caaa087fa97897ba5",
    "architecture": "arm64",
    "buildRecordSha256": "b4237263d8e323df99990895a3354ed57a4dff4180e2ef4bfc555a9532df835a",
    "buildCommandSha256": "c1ff6ffdb6b795e0bb69723bbcca1515e57a8142d484dfcf3c430acd0052dedf",
    "compilerVersion": "Apple Swift version 6.4 (swiftlang-6.4.0.34.1 clang-2100.3.34.1) | Target: arm64-apple-macosx27.2.0",
    "sdkVersion": "27.0",
    "linkedFrameworksSha256": "94e781971efb2fe2e8e825445c9dd870207a32685290554dcdbd69007796864c",
    "codeSigningIdentitySha256": "33f99aaa3f36ce1d6b119b5c369ad1646295a081a90b5a10c6963ac0757f17a8"
  },
  "capability": {
    "canonicalPath": "/Users/michaeljacobsen/.codex/worktrees/freshness-live-preflight-c245/CatalystCash/tmp/C253-provider-adoption-candidate/k1-touchid-capability-c142",
    "binarySha256": "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0",
    "sourceSha256": "a7644aad0f9102502d08e0992c5dd380bd132da41c311634d1b3632f429c2f07",
    "sourceGitCommit": "c1b7551892e25f43cbb55792d4f087fa7cbfb12c",
    "sourceGitTree": "399858642489bce8342924919f237e7fb1bab6a5",
    "architecture": "arm64",
    "buildRecordSha256": "dcd5a49cbf76a8c79be38b8cf0cb9cf28d85aa60acc031499e797bff02f00742",
    "buildCommandSha256": "71dcd163bf2e0efc93e33115332d2f9a2af35c5fdc1afca09642942d919a741d",
    "compilerVersion": "swift-driver1.168.6 AppleSwift6.4 swiftlang-6.4.0.34.1 clang-2100.3.34.1",
    "sdkVersion": "27.0",
    "linkedFrameworksSha256": "75237102642c20aae95cf97d4547130f957a9b91941cd9a1fe48880f66afe78f",
    "codeSigningIdentitySha256": null
  },
  "approvalLaunch": {
    "profile": "K1_SOURCE_ADOPTED_APPROVAL_V1",
    "supervisorSourceSha256": "20c4369ab42b25e75c1d08ff73b88d37e82e5c481363dc0cfee5585ca0c99523",
    "codeDirectoryHash": "de7433b22121ca8f63affb5c278db261f4821308",
    "codeDirectoryHashKind": "APPLE_CDHASH_SHA256_TRUNCATED_20_BYTES",
    "launchRequirementBase64": "cFACAQGwSzAJDARjY2F0AgEAMAkMBGNvbXACAQEwKAwEcmVxc7AgMB4MBmNkaGFzaAQU3nQzsiEhyo9jr/tcJ42yYfSCEwgwCQwEdmVycwIBAQ==",
    "launchRequirementSha256": "9baba1624370e86b19bda7bc74b6459a675952aa229b153802c32dc08c02d4df"
  }
})]);

const ADOPTION_FIELDS = Object.freeze(["schemaVersion", "type", "signingPath", "launchProtocol", "ownerPrincipalId",
  "ownerEpoch", "deviceBindingSha256", "accountBindingSha256", "adoptedAt", "expiresAt", "key", "ceremony", "helper", "capability"]);
const ADOPTION_KEY_FIELDS = Object.freeze(["keyId", "algorithm", "publicKeySpki", "publicKeySpkiSha256",
  "applicationTag", "tokenId", "accessControl", "accessibility", "touchIDReuseSeconds"]);
const ADOPTION_CEREMONY_FIELDS = Object.freeze(["requestSha256", "publicRecordSha256", "independentReviewSha256", "humanAdoptionSha256"]);
const ADOPTION_BUILD_FIELDS = Object.freeze(["canonicalPath", "binarySha256", "sourceSha256", "sourceGitCommit", "sourceGitTree",
  "architecture", "buildRecordSha256", "buildCommandSha256", "compilerVersion", "sdkVersion", "linkedFrameworksSha256", "codeSigningIdentitySha256"]);
function adoptionData(value, fields) {
  try { return plainData(value, fields); } catch { fail("PROVIDER_ADOPTION_SHAPE"); }
}
function adoptionHash(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail("PROVIDER_ADOPTION_DIGEST");
}
function adoptionBuild(value) {
  value = adoptionData(value, ADOPTION_BUILD_FIELDS);
  if (typeof value.canonicalPath !== "string" || value.canonicalPath.length > 1024
    || !/^[\x20-\x7e]+$/.test(value.canonicalPath) || !path.isAbsolute(value.canonicalPath)
    || path.normalize(value.canonicalPath) !== value.canonicalPath || value.canonicalPath.endsWith(path.sep)
    || value.architecture !== "arm64") fail("PROVIDER_ADOPTION_BUILD");
  for (const field of ["sourceGitCommit", "sourceGitTree"])
    if (typeof value[field] !== "string" || !/^[a-f0-9]{40}$/.test(value[field])) fail("PROVIDER_ADOPTION_BUILD");
  for (const field of ["compilerVersion", "sdkVersion"])
    if (typeof value[field] !== "string" || value[field].length > 512 || !/^[\x20-\x7e]+$/.test(value[field])) fail("PROVIDER_ADOPTION_BUILD");
  for (const field of ["binarySha256", "sourceSha256", "buildRecordSha256", "buildCommandSha256", "linkedFrameworksSha256"]) adoptionHash(value[field]);
  if (value.codeSigningIdentitySha256 !== null) adoptionHash(value.codeSigningIdentitySha256);
  return value;
}
/** Untrusted public-record format inspection only. This never inserts into the source-only adoption list. */
export function inspectK1ProviderAdoptionCandidate(input) {
  const version = input && Object.getOwnPropertyDescriptor(input, "schemaVersion")?.value;
  const value = adoptionData(input, [...ADOPTION_FIELDS, ...(version === 2 ? ["approvalLaunch"] : [])]);
  if (![1, 2].includes(value.schemaVersion) || value.type !== "k1-public-provider-adoption" || value.signingPath !== "K1_SUPERVISED"
    || value.launchProtocol !== 2 || typeof value.ownerPrincipalId !== "string"
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.ownerPrincipalId)
    || !Number.isInteger(value.ownerEpoch) || value.ownerEpoch < 1 || value.ownerEpoch > 2147483647) fail("PROVIDER_ADOPTION_DOMAIN");
  adoptionHash(value.deviceBindingSha256); adoptionHash(value.accountBindingSha256);
  if (timestamp(value.expiresAt) <= timestamp(value.adoptedAt)) fail("PROVIDER_ADOPTION_WINDOW");
  const key = adoptionData(value.key, ADOPTION_KEY_FIELDS), ceremony = adoptionData(value.ceremony, ADOPTION_CEREMONY_FIELDS);
  if (key.keyId !== K1_TOUCHID_KEY_ID || key.algorithm !== "ECDSA-P256-SHA256"
    || key.applicationTag !== "com.catalystcash.freshness.k1.touchid.v1" || key.tokenId !== "SecureEnclave"
    || key.accessControl !== "biometryCurrentSet|privateKeyUsage" || key.accessibility !== "WhenUnlockedThisDeviceOnly"
    || key.touchIDReuseSeconds !== 0) fail("PROVIDER_ADOPTION_CUSTODY");
  adoptionHash(key.publicKeySpkiSha256);
  if (typeof key.publicKeySpki !== "string" || !/^[A-Za-z0-9_-]{120,128}$/.test(key.publicKeySpki)) fail("PROVIDER_ADOPTION_KEY");
  const der = Buffer.from(key.publicKeySpki, "base64url");
  try {
    const publicKey = crypto.createPublicKey({ key: der, type: "spki", format: "der" });
    if (publicKey.asymmetricKeyType !== "ec" || publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1"
      || publicKey.export({ type: "spki", format: "der" }).toString("base64url") !== key.publicKeySpki
      || providerHash(der) !== key.publicKeySpkiSha256) fail("PROVIDER_ADOPTION_KEY");
  } catch { fail("PROVIDER_ADOPTION_KEY"); }
  for (const field of ADOPTION_CEREMONY_FIELDS) adoptionHash(ceremony[field]);
  const record = Object.freeze({ ...value, key, ceremony, helper: adoptionBuild(value.helper), capability: adoptionBuild(value.capability),
    ...(version === 2 ? { approvalLaunch: approvalLaunchData(value.approvalLaunch) } : {}) });
  return Object.freeze({ type: "k1-provider-adoption-candidate-inspection", formatValid: true,
    recordSha256: providerHash(canonicalCatalogJson(record)), record,
    providerAdopted: false, custodyAuthenticated: false, humanPresenceQualified: false, executionAuthority: false,
    claimAllowed: false, nativeHelperInvoked: false, productionDispatchQualified: false, approvalProfileFormatValid: version === 2,
    reason: "PUBLIC_RECORD_CLAIMS_REQUIRE_INDEPENDENT_CEREMONY_REVIEW_HUMAN_ADOPTION_AND_SOURCE_PIN" });
}

const CAPABILITY_FLAGS = Object.freeze(["providerAdopted", "authenticationRequested", "keychainAccessed",
  "keyCreated", "signed", "humanPresenceQualified", "executionAuthority", "claimAllowed"]);
const CAPABILITY_FIELDS = Object.freeze(["schemaVersion", "type", "observedAt", "biometricPolicyAvailable", "touchID",
  "secureEnclaveAvailable", "errorCode", "pinnedHumanKeys", "deviceBindingSha256", "accountBindingSha256", "identityError", ...CAPABILITY_FLAGS]);
const providerHash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const providerIdentity = stat => ["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "nlink"]
  .map(key => String(stat[key])).join("|");
function providerDirectory(root) {
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root
    || fs.realpathSync(root) !== root) fail("PROVIDER_PRIVATE_TEST_ROOT_REQUIRED");
  const stat = fs.lstatSync(root, { bigint: true });
  if (!stat.isDirectory() || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n)
    || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("k1-provider-TEST-")) fail("PROVIDER_PRIVATE_TEST_ROOT_REQUIRED");
  return providerIdentity(stat);
}
function openProviderInput(file, expected, privateMode = true) {
  if (fs.realpathSync(file) !== file) fail("PROVIDER_FIXED_FILE_REQUIRED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    if (!stat.isFile() || stat.uid !== BigInt(process.getuid()) || stat.nlink !== 1n
      || (stat.mode & (privateMode ? 0o077n : 0o022n)) || stat.size > 4n * 1024n * 1024n)
      fail("PROVIDER_FIXED_FILE_REQUIRED");
    const bytes = fs.readFileSync(fd), identity = providerIdentity(stat);
    if (BigInt(bytes.length) !== stat.size || providerHash(bytes) !== expected) fail("PROVIDER_BUILD_NOT_QUALIFIED");
    // Retain the inode and compare both descriptor and pathname around the synchronous TEST query.
    const verifyStable = () => {
      const current = Buffer.alloc(bytes.length);
      let offset = 0;
      while (offset < current.length) {
        const count = fs.readSync(fd, current, offset, current.length - offset, offset);
        if (!count) fail("PROVIDER_INPUT_CHANGED");
        offset += count;
      }
      if (identity !== providerIdentity(fs.fstatSync(fd, { bigint: true }))
        || identity !== providerIdentity(fs.lstatSync(file, { bigint: true }))
        || fs.realpathSync(file) !== file || providerHash(current) !== expected) fail("PROVIDER_INPUT_CHANGED");
    };
    verifyStable();
    return { fd, verify: verifyStable };
  } catch (error) { fs.closeSync(fd); throw error; }
}
function capabilityData(stdout, before, after) {
  let value;
  try { value = JSON.parse(stdout); } catch { fail("PROVIDER_OUTPUT_INVALID"); }
  value = plainData(value, CAPABILITY_FIELDS);
  if (typeof value.observedAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value.observedAt)) fail("PROVIDER_OUTPUT_INVALID");
  const normalizedTime = value.observedAt.length === 20 ? value.observedAt.slice(0, -1) + ".000Z" : value.observedAt;
  const observed = timestamp(normalizedTime).getTime();
  if (value.schemaVersion !== 2 || value.type !== "k1-readonly-device-capability"
    || !["biometricPolicyAvailable", "touchID", "secureEnclaveAvailable"].every(key => typeof value[key] === "boolean")
    || !(value.errorCode === null || Number.isSafeInteger(value.errorCode)) || value.pinnedHumanKeys !== 0
    || CAPABILITY_FLAGS.some(key => value[key] !== false) || observed < before - 1000 || observed > after)
    fail("PROVIDER_OUTPUT_INVALID");
  const bindings = [value.deviceBindingSha256, value.accountBindingSha256];
  if (value.identityError === null) {
    if (bindings.some(binding => typeof binding !== "string" || !/^[a-f0-9]{64}$/.test(binding))) fail("PROVIDER_OUTPUT_INVALID");
  } else if (!["DEVICE_BINDING_UNAVAILABLE", "ACCOUNT_BINDING_UNAVAILABLE"].includes(value.identityError)
    || bindings.some(binding => binding !== null)) fail("PROVIDER_OUTPUT_INVALID");
  return value;
}
/** Production has no caller-selected provider, executable, build, pin, environment or online override. */
export function inspectProductionK1Provider() {
  return Object.freeze({ type: "k1-readonly-provider-observation", status: "HOLD", code: 78,
    providerAdoptions: PROVIDER_ADOPTIONS.length, availabilityObserved: false, nativeHelperInvoked: false,
    providerAdopted: false, humanPresenceQualified: false, executionAuthority: false, claimAllowed: false,
    reason: "INDEPENDENT_FIXED_PROVIDER_ADOPTION_AND_CUSTODY_REQUIRED" });
}
/** Confined fixed-binary TEST observation. Its public result cannot create a production handle or lease. */
export function inspectK1ReadonlyProviderForTest(root) {
  if (process.platform !== "darwin") fail("PROVIDER_MACOS_REQUIRED");
  const rootIdentity = providerDirectory(root), inputs = [];
  try {
    for (const [file, expected, privateMode] of [
      [fileURLToPath(new URL("./native/freshness-k1-touchid.swift", import.meta.url)), READONLY_BUILD.sourceSha256, false],
      [path.join(root, "build-record.json"), READONLY_BUILD.recordSha256, true],
      [path.join(root, "k1-touchid-helper"), READONLY_BUILD.binarySha256, true],
    ]) inputs.push(openProviderInput(file, expected, privateMode));
    const before = Date.now(), monotonic = process.hrtime.bigint();
    // Darwin refuses executable /dev/fd paths. This confined TEST pathname is not production dispatch proof.
    const result = spawnSync(path.join(root, "k1-touchid-helper"), ["--capabilities"], { stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" }, encoding: "utf8", timeout: 5000, maxBuffer: 4096 });
    const after = Date.now(), elapsed = Number(process.hrtime.bigint() - monotonic) / 1000000;
    for (const input of inputs) input.verify();
    if (providerDirectory(root) !== rootIdentity || after < before || Math.abs(after - before - elapsed) > 1000)
      fail("PROVIDER_OBSERVATION_INTERRUPTED");
    if (result.error || result.signal || result.status !== 0 || result.stderr !== ""
      || typeof result.stdout !== "string" || Buffer.byteLength(result.stdout) > 4096) fail("PROVIDER_QUERY_REFUSED");
    const capability = capabilityData(result.stdout, before, after);
    return Object.freeze({ type: "k1-readonly-provider-observation", mode: "CONFINED_TEST_FIXED_C142_LIBRARY_VALIDATED_BUILD",
      status: "HOLD", code: 78, availabilityObserved: true, nativeHelperInvoked: true,
      sourceSha256: READONLY_BUILD.sourceSha256, binarySha256: READONLY_BUILD.binarySha256,
      buildRecordSha256: READONLY_BUILD.recordSha256, capability,
      providerAdopted: false, humanPresenceQualified: false, executionAuthority: false, claimAllowed: false,
      reason: "PUBLIC_TEST_OBSERVATION_IS_NOT_PROVIDER_ADOPTION_OR_PRODUCTION_AVAILABILITY_LEASE",
      productionDispatchQualified: false });
  } finally { for (const input of inputs) fs.closeSync(input.fd); }
}

const SUPERVISOR_SHA256 = "1cea23bc95c84f2fb4ea74dba06a6b2cf8fc4ba40ac7b1670595e666399dcd9f";
const SUPERVISOR_LIMIT = 4096;
/** Private async transport. Only the confined fixed-image TEST wrapper calls this path. */
const READONLY_SUPERVISION = Object.freeze({ stdin: null, deadline: 6000, terminal: 8000, nativeRefusal: false });
function superviseFixedHelper(executable, script, signal) {
  return superviseHelperProfile(executable, script, signal, READONLY_SUPERVISION);
}
function superviseFixedApprovalHelper(executable, script, signal, canonicalChallengeBytes) {
  if (typeof canonicalChallengeBytes !== "string" || Buffer.byteLength(canonicalChallengeBytes) > 4096) fail("PROVIDER_APPROVAL_INPUT_INVALID");
  const challenge = validateK1PresenceChallenge(JSON.parse(canonicalChallengeBytes));
  if (challenge.schemaVersion !== 2 || canonicalCatalogJson(challenge) !== canonicalChallengeBytes) fail("PROVIDER_APPROVAL_INPUT_INVALID");
  return superviseHelperProfile(executable, script, signal, Object.freeze({ stdin: canonicalChallengeBytes,
    deadline: 56000, terminal: 58000, nativeRefusal: true }));
}
// Two internal fixed profiles only. No public caller chooses command, environment or lifecycle limits.
function superviseHelperProfile(executable, script, signal, profile) {
  if (signal !== null) {
    try { if (Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted").get.call(signal)) fail("PROVIDER_CANCELLED"); }
    catch { fail("PROVIDER_CANCELLED"); }
  }
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, executable], {
      cwd: "/", env: { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" },
      stdio: [profile.stdin === null ? "ignore" : "pipe", "pipe", "pipe", "pipe", ...(profile.launchData ? ["pipe"] : [])],
    });
    const output = [], errors = [], controls = [];
    let bytes = 0, controlBytes = 0, failure = null, exited = false, closed = false, escalation = null, drain = null;
    let settled = false;
    const wall = Date.now(), monotonic = process.hrtime.bigint();
    const cancel = reason => {
      if (settled || closed || failure !== null) return;
      failure = reason;
      if (!exited && !child.stdio[3].destroyed) child.stdio[3].write("X", () => {});
      escalation = setTimeout(() => { if (!exited) child.kill("SIGKILL"); }, 1000);
    };
    const absorb = (list, data, control = false) => {
      if (control) {
        if (data.length > 1024 - controlBytes) { cancel("CONTROL_OVERFLOW"); return; }
        controlBytes += data.length;
      } else {
        if (data.length > SUPERVISOR_LIMIT - bytes) { cancel("OUTPUT_OVERFLOW"); return; }
        bytes += data.length;
      }
      list.push(data);
    };
    const stdoutData = data => absorb(output, data), stderrData = data => absorb(errors, data);
    const controlData = data => absorb(controls, data, true), streamError = () => cancel("STREAM_ERROR");
    const interpreterError = () => cancel("INTERPRETER_ERROR"), interpreterExit = () => {
      exited = true;
      drain = setTimeout(() => terminalRefusal("TERMINAL_DRAIN_UNCONFIRMED"), 1000);
    };
    child.stdout.on("data", stdoutData); child.stderr.on("data", stderrData);
    child.stdio[3].on("data", controlData);
    for (const stream of [child.stdin, child.stdout, child.stderr, child.stdio[3], child.stdio[4]].filter(Boolean)) stream.on("error", streamError);
    child.once("error", interpreterError); child.once("exit", interpreterExit);
    const abort = () => cancel("CANCELLED");
    if (signal !== null) EventTarget.prototype.addEventListener.call(signal, "abort", abort, { once: true });
    const timer = setInterval(() => {
      const elapsed = Number(process.hrtime.bigint() - monotonic) / 1000000;
      if (elapsed < 0 || Date.now() < wall || Math.abs(Date.now() - wall - elapsed) > 1000) cancel("CLOCK_INTERRUPTED");
      else if (elapsed >= profile.deadline) cancel("DEADLINE");
    }, 50);
    const cleanupTimers = () => {
      clearInterval(timer); clearTimeout(escalation); clearTimeout(drain); clearTimeout(terminal);
      if (signal !== null) EventTarget.prototype.removeEventListener.call(signal, "abort", abort);
    };
    const terminalRefusal = reason => {
      if (settled) return;
      settled = true; failure = reason; cleanupTimers();
      if (!exited) child.kill("SIGKILL");
      // A stopped or OS-uninterruptible descendant can retain inherited pipes after interpreter exit.
      // Close our endpoints and refuse without claiming EOF, reaping or descendant termination.
      for (const stream of [child.stdin, child.stdout, child.stderr, child.stdio[3], child.stdio[4]].filter(Boolean)) stream.destroy();
      reject(Object.assign(new TypeError("K1_PROVIDER_" + reason), { cleanupConfirmed: false }));
    };
    const terminal = setTimeout(() => terminalRefusal("TERMINAL_LIFECYCLE_UNCONFIRMED"), profile.terminal);
    child.once("close", (code, terminated) => {
      closed = true; cleanupTimers();
      child.stdout.off("data", stdoutData); child.stderr.off("data", stderrData); child.stdio[3].off("data", controlData);
      for (const stream of [child.stdin, child.stdout, child.stderr, child.stdio[3], child.stdio[4]].filter(Boolean)) stream.off("error", streamError);
      child.off("error", interpreterError); child.off("exit", interpreterExit);
      if (settled) return;
      settled = true;
      if (failure !== null || code !== 0 || terminated) { reject(new TypeError("K1_PROVIDER_" + (failure ?? "INTERPRETER_REFUSED"))); return; }
      try {
        const frames = Buffer.concat(controls).toString("utf8").trimEnd().split("\n").map(JSON.parse);
        if (frames.length !== 3 || canonicalCatalogJson(frames[0]) !== '{"event":"ready"}'
          || Object.keys(frames[1]).sort().join() !== "event,pid" || frames[1].event !== "launched"
          || !Number.isSafeInteger(frames[1].pid) || frames[1].pid <= 1
          || Object.keys(frames[2]).sort().join() !== "event,reason,status,stop" || frames[2].event !== "reaped"
          || frames[2].reason !== 1 || frames[2].stop !== null
          || ![0, ...(profile.nativeRefusal ? [78] : [])].includes(frames[2].status))
          fail("PROVIDER_COMPLETION_REFUSED");
        resolve(Object.freeze({ stdout: Buffer.concat(output).toString("utf8"), stderr: Buffer.concat(errors).toString("utf8"), reaped: true, nativeStatus: frames[2].status }));
      } catch { reject(new TypeError("K1_PROVIDER_COMPLETION_REFUSED")); }
    });
    if (profile.launchData) child.stdio[4].end(profile.launchData, "utf8"); // Private bounded profile data+EOF, never executable script interpolation.
    if (profile.stdin !== null) child.stdin.end(profile.stdin, "utf8"); // One bounded immutable write plus EOF; never an open prompt pipe.
  });
}
/** Async kernel-constrained TEST observation only; no production adoption or authority. */
export async function inspectK1SupervisedReadonlyProviderForTest(root, signal = null) {
  if (process.platform !== "darwin") fail("PROVIDER_MACOS_REQUIRED");
  const rootIdentity = providerDirectory(root), inputs = [];
  try {
    for (const [file, expected, privateMode] of [
      [fileURLToPath(new URL("./native/freshness-k1-touchid.swift", import.meta.url)), READONLY_BUILD.sourceSha256, false],
      [fileURLToPath(new URL("./native/freshness-k1-supervisor.jxa.js", import.meta.url)), SUPERVISOR_SHA256, false],
      [path.join(root, "build-record.json"), READONLY_BUILD.recordSha256, true],
      [path.join(root, "k1-touchid-helper"), READONLY_BUILD.binarySha256, true],
    ]) inputs.push(openProviderInput(file, expected, privateMode));
    const before = Date.now(), monotonic = process.hrtime.bigint();
    // Positional read from the retained descriptor; the initial validation advanced its offset.
    const scriptBytes = Buffer.alloc(Number(fs.fstatSync(inputs[1].fd).size));
    const read = fs.readSync(inputs[1].fd, scriptBytes, 0, scriptBytes.length, 0);
    if (read !== scriptBytes.length || providerHash(scriptBytes) !== SUPERVISOR_SHA256) fail("PROVIDER_INPUT_CHANGED");
    const result = await superviseFixedHelper(path.join(root, "k1-touchid-helper"), scriptBytes.toString("utf8"), signal);
    const after = Date.now(), elapsed = Number(process.hrtime.bigint() - monotonic) / 1000000;
    for (const input of inputs) input.verify();
    if (providerDirectory(root) !== rootIdentity || after < before || Math.abs(after - before - elapsed) > 1000
      || elapsed > 6500 || result.stderr !== "") fail("PROVIDER_OBSERVATION_INTERRUPTED");
    const capability = capabilityData(result.stdout, before, after);
    return Object.freeze({ type: "k1-readonly-provider-observation", mode: "CONFINED_TEST_KERNEL_CONSTRAINED_C142_LIBRARY_VALIDATED_BUILD",
      status: "HOLD", code: 78, availabilityObserved: true, nativeHelperInvoked: true, childReaped: result.reaped,
      sourceSha256: READONLY_BUILD.sourceSha256, binarySha256: READONLY_BUILD.binarySha256,
      buildRecordSha256: READONLY_BUILD.recordSha256, supervisorSha256: SUPERVISOR_SHA256, capability,
      providerAdopted: false, humanPresenceQualified: false, executionAuthority: false, claimAllowed: false,
      libraryEnforcementQualified: false, productionDispatchQualified: false,
      reason: "TEST_MAIN_IMAGE_CONSTRAINT_IS_NOT_LIBRARY_ENFORCEMENT_CUSTODY_ADOPTION_OR_PRODUCTION_HANDLE" });
  } finally { for (const input of inputs) fs.closeSync(input.fd); }
}

const APPROVAL_SUPERVISOR_SHA256 = "7ca83d5d6f34d3390e36a9e85637a780f9361fb7b3147fc30ef3acc46270760c";
/** Fixed KEYLESS TEST-image transport only. Native absence of enrollment is a refusal, never a presence receipt. */
export async function inspectK1KeylessApprovalTransportForTest(root, canonicalChallengeBytes, signal = null) {
  if (process.platform !== "darwin") fail("PROVIDER_MACOS_REQUIRED");
  const rootIdentity = providerDirectory(root), inputs = [];
  try {
    for (const [file, expected, privateMode] of [
      [fileURLToPath(new URL("./native/freshness-k1-touchid.swift", import.meta.url)), READONLY_BUILD.sourceSha256, false],
      [fileURLToPath(new URL("./native/freshness-k1-approval-supervisor.jxa.js", import.meta.url)), APPROVAL_SUPERVISOR_SHA256, false],
      [path.join(root, "build-record.json"), READONLY_BUILD.recordSha256, true],
      [path.join(root, "k1-touchid-helper"), READONLY_BUILD.binarySha256, true],
    ]) inputs.push(openProviderInput(file, expected, privateMode));
    const scriptBytes = Buffer.alloc(Number(fs.fstatSync(inputs[1].fd).size));
    if (fs.readSync(inputs[1].fd, scriptBytes, 0, scriptBytes.length, 0) !== scriptBytes.length
      || providerHash(scriptBytes) !== APPROVAL_SUPERVISOR_SHA256) fail("PROVIDER_INPUT_CHANGED");
    const before = Date.now(), monotonic = process.hrtime.bigint();
    const result = await superviseFixedApprovalHelper(path.join(root, "k1-touchid-helper"), scriptBytes.toString("utf8"), signal, canonicalChallengeBytes);
    for (const input of inputs) input.verify();
    const elapsed = Number(process.hrtime.bigint() - monotonic) / 1e6;
    if (providerDirectory(root) !== rootIdentity || Date.now() < before || Math.abs(Date.now() - before - elapsed) > 1000)
      fail("PROVIDER_OBSERVATION_INTERRUPTED");
    if (result.nativeStatus !== 78 || result.stdout !== "" || result.stderr !== "K1_HUMAN_KEY_NOT_ENROLLED\n")
      fail("PROVIDER_KEYLESS_APPROVAL_UNEXPECTED_RESULT");
    return Object.freeze({ type: "k1-keyless-approval-transport-inspection", mode: "CONFINED_TEST_KEYLESS_C142_IMAGE",
      status: "HOLD", nativeRefused: true, nativeStatus: 78, childReaped: result.reaped, nativeHelperInvoked: true,
      challengeSha256: providerHash(canonicalChallengeBytes), supervisorSha256: APPROVAL_SUPERVISOR_SHA256,
      authenticationRequested: false, keychainAccessed: false, signed: false, humanPresenceQualified: false,
      executionAuthority: false, claimAllowed: false, counted: false,
      limit: "Fixed keyless TEST image and prepared approval transport only. An actual adopted approval image/identity and production owner remain unqualified." });
  } finally { for (const input of inputs) fs.closeSync(input.fd); }
}

const productionProviderObservations = new WeakMap();
function productionProviderRoot(root) {
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root
    || fs.realpathSync(root) !== root) fail("PROVIDER_FIXED_ROOT_REQUIRED");
  const stat = fs.lstatSync(root, { bigint: true });
  if (!stat.isDirectory() || stat.uid !== BigInt(process.getuid()) || stat.mode & 0o077n)
    fail("PROVIDER_FIXED_ROOT_REQUIRED");
  return providerIdentity(stat);
}
function currentProductionProviderRecord(config, now) {
  if (PROVIDER_ADOPTIONS.length !== 1) fail("PROVIDER_ADOPTION_NOT_UNIQUE");
  const inspected = inspectK1ProviderAdoptionCandidate(PROVIDER_ADOPTIONS[0]), record = inspected.record;
  if (record.ownerPrincipalId !== config.ownerPrincipalId || record.ownerEpoch !== config.ownerEpoch
    || config.signingPath !== "K1_SUPERVISED"
    || timestamp(record.adoptedAt).getTime() > now || timestamp(record.expiresAt).getTime() <= now
    || PRODUCTION_HUMAN_KEYS[K1_TOUCHID_KEY_ID] !== record.key.publicKeySpki)
    fail("PROVIDER_ADOPTION_NOT_CURRENT");
  // Only the existing fixed read-only image is qualified for this capability protocol.
  // Approval uses its separately adopted helper image and is never dispatched by this reader.
  if (record.capability.binarySha256 !== READONLY_BUILD.binarySha256
    || record.capability.sourceSha256 !== READONLY_BUILD.sourceSha256)
    fail("PROVIDER_CAPABILITY_BUILD_NOT_QUALIFIED");
  return inspected;
}
/** Root-only conditional production observation. Empty source adoptions do no I/O; no approval or claim is dispatched. */
export async function observeProductionK1Provider(root) {
  if (PROVIDER_ADOPTIONS.length === 0) return inspectProductionK1Provider();
  if (process.platform !== "darwin") fail("PROVIDER_MACOS_REQUIRED");
  const rootIdentity = productionProviderRoot(root), config = readAnchorRenewalConfiguration(root);
  const before = Date.now(), monotonic = process.hrtime.bigint();
  const inspected = currentProductionProviderRecord(config, before), record = inspected.record, inputs = [];
  const files = [[record.helper.canonicalPath, record.helper.binarySha256, true],
    [record.capability.canonicalPath, READONLY_BUILD.binarySha256, true],
    [fileURLToPath(new URL("./native/freshness-k1-supervisor.jxa.js", import.meta.url)), SUPERVISOR_SHA256, false]];
  const identities = [];
  const verify = () => {
    const elapsed = Number(process.hrtime.bigint() - monotonic) / 1e6, now = Date.now();
    if (now < before || elapsed > 6500 || Math.abs(now - before - elapsed) > 1000
      || productionProviderRoot(root) !== rootIdentity
      || readAnchorRenewalConfiguration(root).configSha256 !== config.configSha256
      || currentProductionProviderRecord(config, now).recordSha256 !== inspected.recordSha256)
      fail("PROVIDER_OBSERVATION_INTERRUPTED");
    for (const [i, [file, expected, privateMode]] of files.entries()) {
      const current = openProviderInput(file, expected, privateMode);
      try { if (providerIdentity(fs.fstatSync(current.fd, { bigint: true })) !== identities[i]) fail("PROVIDER_INPUT_CHANGED"); }
      finally { fs.closeSync(current.fd); }
    }
  };
  try {
    for (const [file, expected, privateMode] of files) {
      const input = openProviderInput(file, expected, privateMode); inputs.push(input);
      identities.push(providerIdentity(fs.fstatSync(input.fd, { bigint: true })));
    }
    const scriptBytes = Buffer.alloc(Number(fs.fstatSync(inputs[2].fd).size));
    if (fs.readSync(inputs[2].fd, scriptBytes, 0, scriptBytes.length, 0) !== scriptBytes.length
      || providerHash(scriptBytes) !== SUPERVISOR_SHA256) fail("PROVIDER_INPUT_CHANGED");
    const result = await superviseFixedHelper(record.capability.canonicalPath, scriptBytes.toString("utf8"), null);
    for (const input of inputs) input.verify();
    verify(); // Recheck exact config, source-adopted identity, files and clock after the native await.
    if (result.stderr !== "" || result.nativeStatus !== 0 || !result.reaped) fail("PROVIDER_COMPLETION_REFUSED");
    const capability = capabilityData(result.stdout, before, Date.now());
    if (capability.identityError !== null || capability.deviceBindingSha256 !== record.deviceBindingSha256
      || capability.accountBindingSha256 !== record.accountBindingSha256) fail("PROVIDER_DEVICE_ACCOUNT_CHANGED");
    const available = capability.biometricPolicyAvailable && capability.touchID
      && capability.secureEnclaveAvailable && capability.errorCode === null;
    const observation = Object.freeze({ type: "k1-readonly-provider-observation", mode: "SOURCE_ADOPTED_READONLY_CAPABILITY",
      status: available ? "OBSERVED_READONLY_AVAILABILITY" : "HOLD", code: 78, root,
      configSha256: config.configSha256, ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch,
      providerRecordSha256: inspected.recordSha256, helperBinarySha256: record.helper.binarySha256,
      capabilityBinarySha256: record.capability.binarySha256, publicKeySpkiSha256: record.key.publicKeySpkiSha256,
      expiresAt: record.expiresAt, capability, availabilityObserved: true, available,
      inputIdentitySha256: providerHash(canonicalCatalogJson(files.map(([file], index) => [file, identities[index]]))),
      approvalLaunchProfileReady: record.schemaVersion === 2,
      approvalLaunchProfileSha256: record.schemaVersion === 2 ? providerHash(canonicalCatalogJson(record.approvalLaunch)) : null,
      providerAdopted: true, nativeCapabilityInvoked: true, nativeApprovalInvoked: false, childReaped: true,
      authenticationRequested: false, keychainAccessed: false, signed: false,
      humanPresenceQualified: false, executionAuthority: false, claimAllowed: false });
    productionProviderObservations.set(observation, { verify });
    return observation;
  } finally { for (const input of inputs) fs.closeSync(input.fd); }
}
/** Original read-only provenance and current captured inputs only; never a presence, execution lease or owner. */
export function inspectProductionK1ProviderObservationOrigin(observation) {
  const stored = productionProviderObservations.get(observation);
  if (!stored) fail("PROVIDER_ORIGINAL_OBSERVATION_REQUIRED");
  stored.verify();
  return Object.freeze({ type: "k1-readonly-provider-origin", originAuthenticated: true, root: observation.root,
    configSha256: observation.configSha256, ownerPrincipalId: observation.ownerPrincipalId, ownerEpoch: observation.ownerEpoch,
    providerRecordSha256: observation.providerRecordSha256, available: observation.available,
    approvalLaunchProfileReady: observation.approvalLaunchProfileReady,
    approvalLaunchProfileSha256: observation.approvalLaunchProfileSha256,
    nativeApprovalInvoked: false, humanPresenceQualified: false, executionAuthority: false, claimAllowed: false });
}

const PRODUCTION_APPROVAL_SUPERVISOR_SHA256 = "20c4369ab42b25e75c1d08ff73b88d37e82e5c481363dc0cfee5585ca0c99523";

const APPROVAL_LAUNCH_FIELDS = ["profile", "codeDirectoryHash", "codeDirectoryHashKind",
  "launchRequirementBase64", "launchRequirementSha256", "supervisorSourceSha256"];
function approvalLaunchData(value) {
  const profile = adoptionData(value, APPROVAL_LAUNCH_FIELDS);
  if (profile.profile !== "K1_SOURCE_ADOPTED_APPROVAL_V1"
    || typeof profile.codeDirectoryHash !== "string" || !/^[a-f0-9]{40}$/.test(profile.codeDirectoryHash)
    || profile.codeDirectoryHashKind !== "APPLE_CDHASH_SHA256_TRUNCATED_20_BYTES"
    || profile.supervisorSourceSha256 !== PRODUCTION_APPROVAL_SUPERVISOR_SHA256
    || typeof profile.launchRequirementBase64 !== "string" || profile.launchRequirementBase64.length > 5464
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(profile.launchRequirementBase64))
    fail("PROVIDER_APPROVAL_PROFILE_INVALID");
  const bytes = Buffer.from(profile.launchRequirementBase64, "base64");
  if (bytes.length < 1 || bytes.length > 4096 || bytes.toString("base64") !== profile.launchRequirementBase64
    || typeof profile.launchRequirementSha256 !== "string" || providerHash(bytes) !== profile.launchRequirementSha256)
    fail("PROVIDER_APPROVAL_PROFILE_INVALID");
  return profile; // Format/hash only: source adoption and native image/CDHash association are separate proof.
}
function superviseSourceAdoptedApprovalHelper(executable, script, signal, canonicalChallengeBytes, launchProfile) {
  const profile = approvalLaunchData(launchProfile);
  if (providerHash(script) !== PRODUCTION_APPROVAL_SUPERVISOR_SHA256
    || typeof canonicalChallengeBytes !== "string" || Buffer.byteLength(canonicalChallengeBytes) > 4096)
    fail("PROVIDER_APPROVAL_INPUT_INVALID");
  const challenge = validateK1PresenceChallenge(JSON.parse(canonicalChallengeBytes));
  if (challenge.schemaVersion !== 2 || canonicalCatalogJson(challenge) !== canonicalChallengeBytes) fail("PROVIDER_APPROVAL_INPUT_INVALID");
  return superviseHelperProfile(executable, script, signal, Object.freeze({ stdin: canonicalChallengeBytes,
    deadline: 56000, terminal: 58000, nativeRefusal: true,
    launchData: canonicalCatalogJson({ schemaVersion: 1, profile: profile.profile,
      launchRequirementBase64: profile.launchRequirementBase64 }) }));
}

/** Confined known-keyless image checks the private profile transport only; no supplied profile or adoption. */
export async function inspectK1ProfiledKeylessApprovalTransportForTest(root, canonicalChallengeBytes, signal = null) {
  if (process.platform !== "darwin") fail("PROVIDER_MACOS_REQUIRED");
  const rootIdentity = providerDirectory(root), inputs = [];
  try {
    for (const [file, expected, privateMode] of [
      [fileURLToPath(new URL("./native/freshness-k1-touchid.swift", import.meta.url)), READONLY_BUILD.sourceSha256, false],
      [fileURLToPath(new URL("./native/freshness-k1-production-approval-supervisor.jxa.js", import.meta.url)), PRODUCTION_APPROVAL_SUPERVISOR_SHA256, false],
      [path.join(root, "build-record.json"), READONLY_BUILD.recordSha256, true],
      [path.join(root, "k1-touchid-helper"), READONLY_BUILD.binarySha256, true],
    ]) inputs.push(openProviderInput(file, expected, privateMode));
    const scriptBytes = Buffer.alloc(Number(fs.fstatSync(inputs[1].fd).size));
    if (fs.readSync(inputs[1].fd, scriptBytes, 0, scriptBytes.length, 0) !== scriptBytes.length
      || providerHash(scriptBytes) !== PRODUCTION_APPROVAL_SUPERVISOR_SHA256) fail("PROVIDER_INPUT_CHANGED");
    const before = Date.now(), monotonic = process.hrtime.bigint();
    const launchProfile = { profile: "K1_SOURCE_ADOPTED_APPROVAL_V1",
      codeDirectoryHash: "699d09eddd5d35655e4ab1887e268ee360592e10",
      codeDirectoryHashKind: "APPLE_CDHASH_SHA256_TRUNCATED_20_BYTES",
      launchRequirementBase64: "cFACAQGwSzAJDARjY2F0AgEAMAkMBGNvbXACAQEwKAwEcmVxc7AgMB4MBmNkaGFzaAQUaZ0J7d1dNWVeSrGIfiaO42BZLhAwCQwEdmVycwIBAQ==",
      launchRequirementSha256: "4dc818bdafdcc1ffe31fd0d8fe9dabd51ef4be9020470fa707580f3e5070d981",
      supervisorSourceSha256: PRODUCTION_APPROVAL_SUPERVISOR_SHA256 };
    const result = await superviseSourceAdoptedApprovalHelper(path.join(root, "k1-touchid-helper"), scriptBytes.toString("utf8"), signal, canonicalChallengeBytes, launchProfile);
    for (const input of inputs) input.verify();
    const elapsed = Number(process.hrtime.bigint() - monotonic) / 1e6;
    if (providerDirectory(root) !== rootIdentity || Date.now() < before || Math.abs(Date.now() - before - elapsed) > 1000)
      fail("PROVIDER_OBSERVATION_INTERRUPTED");
    if (result.nativeStatus !== 78 || result.stdout !== "" || result.stderr !== "K1_HUMAN_KEY_NOT_ENROLLED\n")
      fail("PROVIDER_KEYLESS_APPROVAL_UNEXPECTED_RESULT");
    return Object.freeze({ type: "k1-keyless-approval-transport-inspection", mode: "CONFINED_TEST_FD4_PROFILE_KEYLESS_C142_IMAGE",
      status: "HOLD", nativeRefused: true, nativeStatus: 78, childReaped: result.reaped, nativeHelperInvoked: true,
      challengeSha256: providerHash(canonicalChallengeBytes), supervisorSha256: PRODUCTION_APPROVAL_SUPERVISOR_SHA256,
      authenticationRequested: false, keychainAccessed: false, signed: false, humanPresenceQualified: false,
      executionAuthority: false, claimAllowed: false, counted: false,
      limit: "Fixed keyless TEST image and prepared approval transport only. An actual adopted approval image/identity and production owner remain unqualified." });
  } finally { for (const input of inputs) fs.closeSync(input.fd); }
}

const productionApprovalDispatches = new WeakSet();
/** Consumes only an original private durable day-writer dispatch token. No public record, receipt or path selector. */
export async function dispatchProductionK1Presence(token) {
  if (!token || typeof token !== "object" || productionApprovalDispatches.has(token)) fail("PROVIDER_ORIGINAL_DISPATCH_REQUIRED");
  productionApprovalDispatches.add(token); // Import, validation or launch failure never permits another dispatch.
  const { readProductionK1PresenceDispatch } = await import("./freshness-pilot-day-state.mjs");
  const context = readProductionK1PresenceDispatch(token), config = readAnchorRenewalConfiguration(context.root);
  const selected = currentProductionProviderRecord(config, Date.now()), record = selected.record;
  if (record.schemaVersion !== 2 || selected.recordSha256 !== context.providerRecordSha256)
    fail("PROVIDER_APPROVAL_ADOPTION_REQUIRED");
  const inputs = [];
  try {
    inputs.push(openProviderInput(record.helper.canonicalPath, record.helper.binarySha256, true));
    inputs.push(openProviderInput(fileURLToPath(new URL("./native/freshness-k1-production-approval-supervisor.jxa.js", import.meta.url)),
      PRODUCTION_APPROVAL_SUPERVISOR_SHA256, false));
    const script = Buffer.alloc(Number(fs.fstatSync(inputs[1].fd).size));
    if (fs.readSync(inputs[1].fd, script, 0, script.length, 0) !== script.length
      || providerHash(script) !== PRODUCTION_APPROVAL_SUPERVISOR_SHA256) fail("PROVIDER_INPUT_CHANGED");
    readProductionK1PresenceDispatch(token); // Recheck current original facts after the import, immediately before launch.
    const result = await superviseSourceAdoptedApprovalHelper(record.helper.canonicalPath, script.toString("utf8"), null,
      context.canonicalChallengeBytes, record.approvalLaunch);
    for (const input of inputs) input.verify();
    if (readAnchorRenewalConfiguration(context.root).configSha256 !== config.configSha256
      || currentProductionProviderRecord(config, Date.now()).recordSha256 !== selected.recordSha256)
      fail("PROVIDER_INPUT_CHANGED");
    if (result.nativeStatus !== 0 || !result.reaped || result.stderr !== ""
      || Buffer.byteLength(result.stdout) > 4096) fail("PROVIDER_APPROVAL_REFUSED");
    const receiptBytes = result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
    return Object.freeze({ receiptBytes, publicKeySpki: record.key.publicKeySpki,
      providerRecordSha256: selected.recordSha256, nativeReaped: true });
  } finally { for (const input of inputs) fs.closeSync(input.fd); }
}
