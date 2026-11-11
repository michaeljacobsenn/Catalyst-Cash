// macOS offline qualification only. No enrolled key, biometric prompt or actual signature is exercised.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import childProcess, { spawn, spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { k1PresencePayload, inspectK1ReadonlyProviderForTest, inspectProductionK1Provider } from "./freshness-k1-presence.mjs";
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
    "secureEnclaveAvailable", "errorCode", "pinnedHumanKeys", "deviceBindingSha256", "accountBindingSha256", "identityError", "providerAdopted", "authenticationRequested",
    "keychainAccessed", "keyCreated", "signed", "humanPresenceQualified", "executionAuthority", "claimAllowed"].sort());
  assert.equal(value.schemaVersion, 2); assert.equal(value.type, "k1-readonly-device-capability");
  assert.match(value.deviceBindingSha256, /^[a-f0-9]{64}$/); assert.match(value.accountBindingSha256, /^[a-f0-9]{64}$/);
  assert.equal(value.identityError, null);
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

function providerFixture() {
  const binary = qualifiedBinary(), record = process.env.CATALYST_K1_TEST_BUILD_RECORD;
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "k1-provider-TEST-"));
  fs.chmodSync(root, 0o700);
  fs.copyFileSync(binary, path.join(root, "k1-touchid-helper")); fs.chmodSync(path.join(root, "k1-touchid-helper"), 0o500);
  fs.copyFileSync(record, path.join(root, "build-record.json")); fs.chmodSync(path.join(root, "build-record.json"), 0o600);
  return root;
}
test("provider observation invokes only exact qualified capability bytes and returns no authority", () => {
  const root = providerFixture();
  try {
    const result = inspectK1ReadonlyProviderForTest(root);
    assert.equal(result.availabilityObserved, true); assert.equal(result.nativeHelperInvoked, true);
    assert.equal(result.mode, "CONFINED_TEST_FIXED_C142_LIBRARY_VALIDATED_BUILD"); assert.equal(result.status, "HOLD");
    assert.equal(result.binarySha256, "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0");
    for (const field of ["providerAdopted", "humanPresenceQualified", "executionAuthority", "claimAllowed"])
      assert.equal(result[field], false);
    assert.equal(result.capability.authenticationRequested, false); assert.equal(result.capability.keychainAccessed, false);
    assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.capability));
  } finally { fs.rmSync(root, { recursive: true }); }
});
test("provider observation refuses foreign bytes, self-attested builds, aliases, links and unsafe modes", () => {
  const cases = ["binary", "record", "symlink", "hardlink", "mode", "root-mode", "alias"];
  for (const kind of cases) {
    const root = providerFixture(), executable = path.join(root, "k1-touchid-helper");
    try {
      if (kind === "binary") { fs.chmodSync(executable, 0o700); fs.appendFileSync(executable, "foreign"); fs.chmodSync(executable, 0o500); }
      if (kind === "record") fs.writeFileSync(path.join(root, "build-record.json"), JSON.stringify({ exit: 0, binary: executable, binarySha256: hash(fs.readFileSync(executable)) }));
      if (kind === "symlink") { fs.renameSync(executable, executable + ".saved"); fs.symlinkSync(executable + ".saved", executable); }
      if (kind === "hardlink") fs.linkSync(executable, executable + ".alias");
      if (kind === "mode") fs.chmodSync(executable, 0o755);
      if (kind === "root-mode") fs.chmodSync(root, 0o755);
      const input = kind === "alias" ? root + "/../" + path.basename(root) : root;
      assert.throws(() => inspectK1ReadonlyProviderForTest(input), /K1_PROVIDER_/);
    } finally { fs.chmodSync(root, 0o700); fs.rmSync(root, { recursive: true }); }
  }
});
test("provider observation discards caller environment and production ignores override objects", () => {
  const root = providerFixture(), prior = process.env.DYLD_INSERT_LIBRARIES;
  process.env.DYLD_INSERT_LIBRARIES = "/not-a-qualified-provider.dylib";
  try {
    assert.equal(inspectK1ReadonlyProviderForTest(root).availabilityObserved, true);
    let reads = 0; const hostile = new Proxy({}, { get() { reads++; throw Error("override read"); }, ownKeys() { reads++; throw Error("override keys"); } });
    const result = inspectProductionK1Provider(hostile);
    assert.equal(reads, 0); assert.equal(result.providerAdoptions, 1); assert.equal(result.availabilityObserved, false);
    assert.equal(result.nativeHelperInvoked, false); assert.equal(result.claimAllowed, false);
    assert.equal(result.providerAdopted, false); assert.equal(result.status, "HOLD");
  } finally {
    if (prior === undefined) delete process.env.DYLD_INSERT_LIBRARIES; else process.env.DYLD_INSERT_LIBRARIES = prior;
    fs.rmSync(root, { recursive: true });
  }
});

test("provider observation refuses malformed, stale, asserted-authority and failed native replies", context => {
  const root = providerFixture();
  const actual = spawnSync(qualifiedBinary(), ["--capabilities"], { encoding: "utf8", timeout: 5000 });
  assert.equal(actual.status, 0); const baseline = JSON.parse(actual.stdout);
  let reply, calls = 0;
  context.mock.method(childProcess, "spawnSync", (command, args, options) => {
    calls++; assert.equal(command, path.join(root, "k1-touchid-helper"));
    assert.deepEqual(args, ["--capabilities"]); assert.deepEqual(options.env, { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" });
    return reply;
  });
  syncBuiltinESMExports();
  try {
    const missing = { ...baseline }; delete missing.touchID;
    for (const value of ["not JSON", [], missing, { ...baseline, extra: true },
      ...["providerAdopted", "authenticationRequested", "keychainAccessed", "keyCreated", "signed",
        "humanPresenceQualified", "executionAuthority", "claimAllowed"].map(key => ({ ...baseline, [key]: true })),
      { ...baseline, pinnedHumanKeys: 1 }, { ...baseline, touchID: "true" }, { ...baseline, errorCode: "0" },
      { ...baseline, observedAt: "2000-01-01T00:00:00Z" }, { ...baseline, observedAt: "2099-01-01T00:00:00Z" },
      { ...baseline, observedAt: "2026-13-40T25:00:00Z" }, { ...baseline, observedAt: "not a clock" }, { ...baseline, schemaVersion: 1 },
      { ...baseline, deviceBindingSha256: "unknown" }, { ...baseline, accountBindingSha256: "unknown" },
      { ...baseline, identityError: "UNKNOWN" }, { ...baseline, identityError: "DEVICE_BINDING_UNAVAILABLE" },
      { ...baseline, deviceBindingSha256: null }]) {
      reply = { status: 0, stderr: "", stdout: typeof value === "string" ? value : JSON.stringify(value) };
      assert.throws(() => inspectK1ReadonlyProviderForTest(root), /K1_/);
    }
    for (const result of [{ status: 78, stderr: "", stdout: "" }, { error: Error("timeout"), status: null },
      { status: 0, stderr: "unexpected native error", stdout: actual.stdout },
      { status: 0, stderr: "", stdout: "x".repeat(4097) }]) {
      reply = result; assert.throws(() => inspectK1ReadonlyProviderForTest(root), /K1_PROVIDER_QUERY_REFUSED/);
    }
    assert.equal(calls, 29);
    reply = { status: 0, stderr: "", stdout: JSON.stringify({ ...baseline, deviceBindingSha256: null,
      accountBindingSha256: null, identityError: "DEVICE_BINDING_UNAVAILABLE" }) };
    const unavailable = inspectK1ReadonlyProviderForTest(root);
    assert.equal(unavailable.capability.identityError, "DEVICE_BINDING_UNAVAILABLE");
    assert.equal(unavailable.providerAdopted, false); assert.equal(unavailable.claimAllowed, false);
  } finally { context.mock.restoreAll(); syncBuiltinESMExports(); fs.rmSync(root, { recursive: true }); }
});

test("native OS device/account bindings stay stable and ignore caller identity environment", () => {
  const baseline = helper("--capabilities", ""); assert.equal(baseline.status, 0);
  const first = JSON.parse(baseline.stdout);
  const result = spawnSync(qualifiedBinary(), ["--capabilities"], { input: "", encoding: "utf8", timeout: 5000,
    env: { ...process.env, HOME: "/not-an-adopted-home", USER: "foreign-user", LOGNAME: "foreign-user",
      CATALYST_K1_DEVICE_BINDING: "f".repeat(64), CATALYST_K1_ACCOUNT_BINDING: "f".repeat(64) } });
  assert.equal(result.status, 0, result.stderr); const second = JSON.parse(result.stdout);
  assert.equal(first.identityError, null); assert.equal(second.identityError, null);
  assert.match(first.deviceBindingSha256, /^[a-f0-9]{64}$/); assert.match(first.accountBindingSha256, /^[a-f0-9]{64}$/);
  assert.equal(second.deviceBindingSha256, first.deviceBindingSha256);
  assert.equal(second.accountBindingSha256, first.accountBindingSha256);
  assert.equal(second.providerAdopted, false); assert.equal(second.authenticationRequested, false);
  assert.equal(second.claimAllowed, false); assert.equal(second.keychainAccessed, false);
  assert.doesNotMatch(result.stdout, /foreign-user|not-an-adopted-home/);
});
