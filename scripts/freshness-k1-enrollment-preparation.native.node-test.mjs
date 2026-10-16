// Actual compiled macOS binary, offline protocol/refusal only. Never enable or exercise enrollment.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";

const sourceFile = new URL("./native/freshness-k1-enrollment-preparation.swift", import.meta.url);
const source = fs.readFileSync(sourceFile), sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const outputRoot = fs.realpathSync(new URL("../tmp/C119-k1-enrollment-preparation/", import.meta.url));
const publicRequest = { schemaVersion: 1, type: "k1-enrollment-candidate-request", keyId: "catalystcash-k1-touchid-v1",
  applicationTag: "com.catalystcash.freshness.k1.touchid.v1", ownerPrincipalId: "TEST-ceremony-owner", ownerEpoch: 1,
  ceremonyId: "TEST-candidate-only", nonce: "1".repeat(64) };
function binary() {
  assert.equal(process.platform, "darwin", "MACOS_NATIVE_QUALIFICATION_REQUIRED");
  const recordPath = process.env.CATALYST_K1_ENROLLMENT_TEST_BUILD_RECORD;
  assert.equal(typeof recordPath, "string", "EXTERNAL_OFFLINE_BUILD_RECORD_REQUIRED");
  assert.equal(path.isAbsolute(recordPath), true);
  assert.equal(fs.realpathSync(recordPath), path.join(outputRoot, "build-record.json"));
  const record = JSON.parse(fs.readFileSync(recordPath));
  assert.equal(record.type, "k1-enrollment-preparation-offline-build");
  assert.equal(record.exit, 0); assert.equal(record.sourceSha256, sha(source));
  assert.equal(record.binary, path.join(outputRoot, "freshness-k1-enrollment-preparation"));
  assert.equal(fs.realpathSync(record.binary), record.binary);
  assert.equal(record.binarySha256, sha(fs.readFileSync(record.binary)));
  assert.match(source.toString(), /private let productionEnrollmentEnabled = false/);
  assert.match(source.toString(), /private let reviewedEnrollmentAdoptions: \[EnrollmentAdoption\] = \[\]/);
  return record.binary;
}
function helper(mode, input = "", options = {}) {
  return spawnSync(binary(), Array.isArray(mode) ? mode : [mode], { input, encoding: "utf8",
    timeout: 3000, maxBuffer: 64 * 1024, ...options });
}
function unqualified(value) {
  for (const key of ["executionAuthority", "claimAllowed", "recordSigningAllowed", "custodyQualified",
    "humanPresenceQualified", "enrollmentAdopted", "externalBuildIdentityQualified"]) assert.equal(value[key], false, key);
}
test("actual native plan/status expose fixed public constants without querying device or Keychain", () => {
  const results = ["--plan", "--status"].map(mode => {
    const result = helper(mode, "ignored even when input is malformed");
    assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, "");
    const value = JSON.parse(result.stdout); unqualified(value);
    assert.equal(value.type, "k1-enrollment-preparation"); assert.equal(value.status, "HOLD");
    assert.equal(value.productionEnrollmentEnabled, false); assert.equal(value.reviewedAdoptionCount, 0);
    assert.equal(value.keyId, publicRequest.keyId); assert.equal(value.applicationTag, publicRequest.applicationTag);
    assert.equal(value.algorithm, "SecureEnclaveP256");
    assert.equal(value.requestedAccessibility, "WhenUnlockedThisDeviceOnly");
    assert.deepEqual(value.requestedAccessControl, ["biometryCurrentSet", "privateKeyUsage"]);
    assert.equal(value.existingKeyState, "NOT_INSPECTED"); assert.equal(value.deviceCapabilityState, "NOT_QUERIED");
    assert.equal(value.ceremonyCandidate, null); assert.equal(value.externalReviewedBuildRecordRequired, true);
    for (const flag of ["authenticationRequested", "keychainAccessed", "keyCreated", "signed"]) assert.equal(value[flag], false);
    return value;
  });
  assert.deepEqual(results[0], results[1]);
});
test("actual native public-request validation is canonical shape only, with no permission or signature", () => {
  const bytes = canonicalCatalogJson(publicRequest), result = helper("--validate", bytes);
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout); unqualified(value);
  assert.equal(value.type, "k1-enrollment-request-shape-only");
  assert.equal(value.requestSha256, sha(bytes));
  for (const key of ["authenticationRequested", "keychainAccessed", "keyCreated", "signed"]) assert.equal(value[key], false);
  assert.equal("publicSPKI" in value, false); assert.equal("signature" in value, false);
});
test("actual native parser rejects duplicate/extra keys, malformed numbers, escapes and noncanonical bytes", () => {
  const canonical = canonicalCatalogJson(publicRequest);
  const invalid = ["", "{", "null", "[]", canonical + "\n", JSON.stringify(publicRequest),
    canonical.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
    canonical.replace('"ownerEpoch":1', '"ownerEpoch":true'),
    canonical.replace('"ownerEpoch":1', '"ownerEpoch":1.0'),
    canonicalCatalogJson({ ...publicRequest, ownerEpoch: 0 }),
    canonicalCatalogJson({ ...publicRequest, ownerEpoch: 2147483648 }),
    canonicalCatalogJson({ ...publicRequest, schemaVersion: 2 }),
    canonicalCatalogJson({ ...publicRequest, nonce: "A".repeat(64) }),
    canonicalCatalogJson({ ...publicRequest, nonce: "1".repeat(63) }),
    canonicalCatalogJson({ ...publicRequest, ownerPrincipalId: "TEST\\owner" }),
    canonicalCatalogJson({ ...publicRequest, ceremonyId: "TEST\nceremony" }),
    canonicalCatalogJson({ ...publicRequest, adoption: true })];
  for (const input of invalid) {
    const result = helper("--validate", input);
    assert.equal(result.status, 78, JSON.stringify(input)); assert.equal(result.stdout, "");
    assert.match(result.stderr, /^K1_ENROLLMENT_/);
  }
});
test("actual native parser refuses arbitrary key tag/id/domain and oversized input without authentication", () => {
  for (const input of [canonicalCatalogJson({ ...publicRequest, keyId: "foreign-key" }),
    canonicalCatalogJson({ ...publicRequest, applicationTag: publicRequest.applicationTag + ".other" }),
    canonicalCatalogJson({ ...publicRequest, type: "pilot-k1-presence-challenge" }), "x".repeat(4097)]) {
    const result = helper("--validate", input);
    assert.equal(result.status, 78); assert.equal(result.stdout, ""); assert.match(result.stderr, /^K1_ENROLLMENT_/);
  }
  assert.equal(helper("--validate", "x".repeat(4097)).stderr, "K1_ENROLLMENT_INPUT_SIZE\n");
});
test("actual enrollment refuses fixed empty adoption before parsing any input or using environment overrides", () => {
  for (const input of ["", "{", "x".repeat(4097), canonicalCatalogJson(publicRequest)]) {
    const result = helper("--enroll", input, { env: { ...process.env,
      CATALYST_K1_ENROLLMENT_ENABLED: "1", CATALYST_K1_ENROLLMENT_ADOPTED: "true", CATALYST_K1_KEY_TAG: "foreign" } });
    assert.equal(result.status, 78); assert.equal(result.stdout, "");
    assert.equal(result.stderr, "K1_ENROLLMENT_NOT_ADOPTED\n");
  }
});
test("actual plan/status/enrollment exits while stdin remains open, before any stdin wait or ceremony", async () => {
  for (const mode of ["--plan", "--status", "--enroll"]) {
    await new Promise((resolve, reject) => {
      const child = spawn(binary(), [mode], { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", value => { stdout += value; }); child.stderr.on("data", value => { stderr += value; });
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(Error("native entrypoint waited for stdin")); }, 3000);
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", code => {
        clearTimeout(timer);
        try {
          assert.equal(code, mode === "--enroll" ? 78 : 0);
          if (mode === "--enroll") { assert.equal(stdout, ""); assert.equal(stderr, "K1_ENROLLMENT_NOT_ADOPTED\n"); }
          else { unqualified(JSON.parse(stdout)); assert.equal(stderr, ""); }
          resolve();
        } catch (error) { reject(error); }
      });
      // Deliberately do not close or write stdin: refusal/public constants must precede a read.
    });
  }
});
test("actual native interface has no activation, pin override, signing, replacement, deletion or import command", () => {
  for (const args of [[], ["--enable"], ["--adopt"], ["--sign"], ["--replace"], ["--delete"], ["--import"],
    ["--enroll", "--enabled"], ["--plan", "--key-tag=foreign"]]) {
    const result = helper(args, canonicalCatalogJson(publicRequest));
    assert.equal(result.status, 78); assert.equal(result.stdout, ""); assert.equal(result.stderr, "K1_ENROLLMENT_USAGE\n");
  }
  assert.doesNotMatch(source.toString(), /SecItem(?:Add|Delete|Update)\(|SecKey(?:CreateWithData|CreateSignature|CreateDecryptedData)\(/);
  assert.doesNotMatch(source.toString(), /ProcessInfo|environment\[/);
});
