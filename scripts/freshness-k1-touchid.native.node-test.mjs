// macOS offline qualification only. No enrolled key, biometric prompt or actual signature is exercised.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { k1PresencePayload } from "./freshness-k1-presence.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const source = fs.readFileSync(new URL("./native/freshness-k1-touchid.swift", import.meta.url));
const input = { schemaVersion: 1, type: "pilot-k1-presence-challenge",
  purpose: "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS", signingPath: "K1_SUPERVISED",
  scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", civilDate: "2026-10-14",
  ownerPrincipalId: "TEST-presence-owner", ownerEpoch: 1, configSha256: "a".repeat(64),
  stageDigest: "b".repeat(64), manifestDigest: "c".repeat(64), tupleDigest: "d".repeat(64),
  authorityDigest: "e".repeat(64), floorDigest: "f".repeat(64), sourceWindowDigest: "0".repeat(64),
  nonce: "1".repeat(64), appSnapshotCommit: "2".repeat(40), implementationCommit: "3".repeat(40),
  issuedAt: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-14T13:20:00.000Z" };
function qualifiedBinary() {
  assert.equal(process.platform, "darwin", "MACOS_OFFLINE_QUALIFICATION_REQUIRED");
  const recordPath = process.env.CATALYST_K1_TEST_BUILD_RECORD;
  assert.equal(typeof recordPath, "string", "QUALIFIED_BUILD_RECORD_REQUIRED");
  assert.equal(path.isAbsolute(recordPath), true);
  const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
  assert.equal(record.type, "k1-offline-helper-build");
  assert.equal(record.exit, 0); assert.equal(record.sourceSha256, hash(source));
  assert.equal(path.isAbsolute(record.binary), true);
  assert.equal(record.binarySha256, hash(fs.readFileSync(record.binary)));
  assert.match(source.toString(), /private let pinnedSPKIs: \[String: Data\] = \[:\]/);
  return record.binary;
}
function helper(mode, bytes) {
  return spawnSync(qualifiedBinary(), [mode], { input: bytes, encoding: "utf8", timeout: 10000, maxBuffer: 64 * 1024 });
}
test("native offline canonical payload is byte-identical to existing JS signature protocol", () => {
  const result = helper("--validate", canonicalCatalogJson(input));
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout), payload = k1PresencePayload(input);
  assert.equal(output.type, "k1-challenge-bytes-only"); assert.equal(output.executionAuthority, false);
  assert.equal(output.payload, payload); assert.equal(output.payloadSha256, hash(payload));
});
test("native validation rejects noncanonical, duplicate, wrong-domain, boolean and oversize input", () => {
  const canonical = canonicalCatalogJson(input);
  const values = [JSON.stringify(input), canonical + "\n",
    canonical.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
    canonical.replace('"ownerEpoch":1', '"ownerEpoch":true'),
    canonical.replace("pilot-k1-presence-challenge", "other-purpose"),
    canonicalCatalogJson({ ...input, nonce: "a".repeat(63) }),
    canonicalCatalogJson({ ...input, ownerPrincipalId: "owner\\escape" }),
    canonicalCatalogJson({ ...input, expiresAt: "2026-10-14T13:30:00.001Z" }), "x".repeat(16385)];
  for (const value of values) {
    const result = helper("--validate", value);
    assert.equal(result.status, 78); assert.equal(result.stdout, ""); assert.match(result.stderr, /^K1_/);
  }
});
test("native approve empty pins refuses before LocalAuthentication or keychain", () => {
  const result = helper("--approve", canonicalCatalogJson(input));
  assert.equal(result.status, 78); assert.equal(result.stdout, "");
  assert.equal(result.stderr, "K1_HUMAN_KEY_NOT_ENROLLED\n");
});
test("native enrollment and arbitrary signing interfaces do not exist", () => {
  for (const mode of ["--enroll", "--generate", "--sign-bytes", "--set-key"]) {
    const result = helper(mode, canonicalCatalogJson(input));
    assert.equal(result.status, 78); assert.equal(result.stderr, "K1_USAGE\n");
  }
  assert.doesNotMatch(source.toString(), /SecItemAdd\(|SecKeyCreateRandomKey\(|SecKeyCreateWithData\(/);
});

test("native schema2 binds complete-context bytes identically to JS while preserving schema1", () => {
  const context = { ...input, schemaVersion: 2, contextDigest: "4".repeat(64) };
  const result = helper("--validate", canonicalCatalogJson(context));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).payload, k1PresencePayload(context));
  const legacy = helper("--validate", canonicalCatalogJson(input));
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.notEqual(JSON.parse(result.stdout).payload, JSON.parse(legacy.stdout).payload);
});
test("native schema2 refuses missing, malformed and legacy-extra context with no authentication", () => {
  const context = { ...input, schemaVersion: 2, contextDigest: "4".repeat(64) };
  const missing = { ...context }; delete missing.contextDigest;
  for (const value of [missing, { ...context, contextDigest: "4".repeat(63) },
    { ...context, contextDigest: "A".repeat(64) }, { ...context, schemaVersion: 1 }, { ...context, schemaVersion: 3 }]) {
    const result = helper("--validate", canonicalCatalogJson(value));
    assert.equal(result.status, 78); assert.equal(result.stdout, ""); assert.match(result.stderr, /^K1_/);
  }
  const approve = helper("--approve", canonicalCatalogJson(context));
  assert.equal(approve.status, 78); assert.equal(approve.stderr, "K1_HUMAN_KEY_NOT_ENROLLED\n");
});

test("native capability query returns current device facts with every authority flag false", () => {
  const before = Date.now(), result = helper("--capabilities", "ignored invalid challenge bytes");
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, "");
  const value = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(value).sort(), ["schemaVersion", "type", "observedAt", "biometricPolicyAvailable", "touchID",
    "secureEnclaveAvailable", "errorCode", "pinnedHumanKeys", "providerAdopted", "authenticationRequested",
    "keychainAccessed", "keyCreated", "signed", "humanPresenceQualified", "executionAuthority", "claimAllowed"].sort());
  assert.equal(value.schemaVersion, 1); assert.equal(value.type, "k1-readonly-device-capability");
  assert.equal(typeof value.biometricPolicyAvailable, "boolean"); assert.equal(typeof value.touchID, "boolean");
  assert.equal(typeof value.secureEnclaveAvailable, "boolean");
  assert.ok(value.errorCode === null || Number.isInteger(value.errorCode));
  assert.ok(Date.parse(value.observedAt) >= before - 1000 && Date.parse(value.observedAt) <= Date.now());
  assert.equal(value.pinnedHumanKeys, 0);
  for (const name of ["providerAdopted", "authenticationRequested", "keychainAccessed", "keyCreated", "signed",
    "humanPresenceQualified", "executionAuthority", "claimAllowed"]) assert.equal(value[name], false);
});
test("native capability query exits with stdin still open and cannot be promoted by extra arguments", async () => {
  const executable = qualifiedBinary();
  const child = spawn(executable, ["--capabilities"], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "", error = ""; child.stdout.on("data", bytes => { out += bytes; }); child.stderr.on("data", bytes => { error += bytes; });
  try {
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("capability waited for stdin")), 3000);
      child.once("error", failure => { clearTimeout(timer); reject(failure); });
      child.once("close", status => { clearTimeout(timer); resolve(status); });
    });
    assert.equal(code, 0, error); assert.equal(child.stdin.writableEnded, false);
    assert.equal(JSON.parse(out).authenticationRequested, false);
  } finally { child.stdin.destroy(); if (child.exitCode === null) child.kill(); }
  for (const extra of ["--approve", "--enroll", "--set-key"]) {
    const result = spawnSync(executable, ["--capabilities", extra], { input: "", encoding: "utf8", timeout: 1000 });
    assert.equal(result.status, 78); assert.equal(result.stderr, "K1_USAGE\n"); assert.equal(result.stdout, "");
  }
});
