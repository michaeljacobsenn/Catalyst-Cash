// Actual macOS public requirement preparation and capability-only launch probes. No approval, key or production route.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const buildFile = process.env.K1_LAUNCH_PREPARATION_BUILD_RECORD;
const enabled = process.platform === "darwin" && Boolean(buildFile);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const expectedCDHash = "699d09eddd5d35655e4ab1887e268ee360592e10";
const expectedBinaryHash = "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0";
const expectedRequirementHash = "4dc818bdafdcc1ffe31fd0d8fe9dabd51ef4be9020470fa707580f3e5070d981";
const requirementBase64 = "cFACAQGwSzAJDARjY2F0AgEAMAkMBGNvbXACAQEwKAwEcmVxc7AgMB4MBmNkaGFzaAQUaZ0J7d1dNWVeSrGIfiaO42BZLhAwCQwEdmVycwIBAQ==";
const cleanEnvironment = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
function qualifiedPreparation() {
  const record = JSON.parse(fs.readFileSync(buildFile));
  assert.equal(record.type, "k1-offline-helper-build"); assert.equal(record.exitCode, 0);
  assert.equal(record.sourceSha256, hash(fs.readFileSync(new URL("./native/freshness-k1-launch-preparation.swift", import.meta.url))));
  assert.equal(fs.realpathSync(record.binaryPath), record.binaryPath);
  assert.equal(hash(fs.readFileSync(record.binaryPath)), record.binarySha256);
  return record.binaryPath;
}
function prepare(args = ["--prepare-readonly-test"], env = cleanEnvironment) {
  return spawnSync(qualifiedPreparation(), args, { encoding: "utf8", input: "", env, cwd: "/", timeout: 5000, maxBuffer: 8192 });
}
function constrainedTestScript(executable, args, requirement) {
  // Closed TEST generation only. Production dispatch/adoption is not implemented by this probe.
  return String.raw`ObjC.import("Foundation");
var task = $.NSTask.alloc.init;
if (!task.respondsToSelector("setLaunchRequirementData:")) throw new Error("LAUNCH_REQUIREMENT_UNAVAILABLE");
task.executableURL = $.NSURL.fileURLWithPath(` + JSON.stringify(executable) + String.raw`);
task.arguments = ` + JSON.stringify(args) + String.raw`;
task.environment = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
task.currentDirectoryURL = $.NSURL.fileURLWithPath("/");
task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
var output = $.NSPipe.pipe, errors = $.NSPipe.pipe;
task.standardOutput = output; task.standardError = errors;
var requirement = $.NSData.alloc.initWithBase64EncodedStringOptions(` + JSON.stringify(requirement) + String.raw`, 0);
if (!requirement || requirement.length === 0) throw new Error("REQUIREMENT_DATA_REQUIRED");
task.launchRequirementData = requirement;
var failure = Ref();
var launched = task.launchAndReturnError(failure);
if (!launched) {
  JSON.stringify({ launched: false, status: null, output: "", error: "OS_LAUNCH_REQUIREMENT_REFUSED" });
} else {
  // This probe launches only the fixed <=4KiB capability command, or a mismatch that must not start.
  // This wait/drain pattern is NOT a general timeout/overflow-safe production supervisor.
  task.waitUntilExit;
  var stdout = $.NSString.alloc.initWithDataEncoding(output.fileHandleForReading.readDataToEndOfFile, $.NSUTF8StringEncoding);
  var stderr = $.NSString.alloc.initWithDataEncoding(errors.fileHandleForReading.readDataToEndOfFile, $.NSUTF8StringEncoding);
  JSON.stringify({ launched: true, status: task.terminationStatus, terminationReason: Number(task.terminationReason), output: ObjC.unwrap(stdout), error: ObjC.unwrap(stderr) });
}`;
}
function runConstrained(script) {
  const result = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-"], { input: script, encoding: "utf8",
    env: cleanEnvironment, cwd: "/", timeout: 5000, maxBuffer: 8192 });
  assert.equal(result.error, undefined); assert.equal(result.signal, null); assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("framework public typed/raw requirement roundtrip is exact, opaque and non-authorizing", { skip: !enabled }, () => {
  const result = prepare(); assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, "");
  const value = JSON.parse(result.stdout), data = Buffer.from(value.launchRequirementBase64, "base64");
  assert.equal(value.type, "k1-launch-requirement-public-preparation"); assert.equal(value.roundTripVerified, true);
  assert.equal(value.architecture, "arm64"); assert.equal(value.minimumMacOS, "14.4");
  assert.equal(value.codeDirectoryHash, expectedCDHash); assert.equal(value.binarySha256, expectedBinaryHash);
  assert.equal(data.length, 82); assert.equal(value.launchRequirementBytes, data.length);
  assert.equal(hash(data), expectedRequirementHash); assert.equal(value.launchRequirementSha256, expectedRequirementHash);
  assert.equal(value.launchRequirementBase64, requirementBase64);
  for (const field of ["targetImageExecuted", "nativeHelperInvoked", "keychainAccessed", "providerAdopted",
    "humanPresenceQualified", "executionAuthority", "claimAllowed", "productionDispatchQualified"]) assert.equal(value[field], false);
});
test("fixed public preparation ignores caller CDHash, helper and adoption environment", { skip: !enabled }, () => {
  const result = prepare(undefined, { ...cleanEnvironment, CATALYST_K1_CDHASH: "0".repeat(40),
    CATALYST_K1_PROVIDER: "/usr/bin/touch", CATALYST_K1_ADOPTED: "true" });
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).codeDirectoryHash, expectedCDHash);
});
test("unknown or extra preparation modes refuse before any target launch", { skip: !enabled }, () => {
  for (const args of [[], ["--approve"], ["--capabilities"], ["--prepare-readonly-test", "extra"]]) {
    const result = prepare(args); assert.equal(result.status, 78); assert.equal(result.stdout, "");
    assert.deepEqual(JSON.parse(result.stderr), { refused: "PREPARATION_MODE_REQUIRED", targetImageExecuted: false,
      executionAuthority: false, claimAllowed: false });
  }
});
test("Apple kernel constraint admits only the pinned C142_LIBRARY_VALIDATED capability image and rejects wrong image before main", { skip: !enabled }, () => {
  const executable = process.env.K1_C142_LIBRARY_VALIDATED_READONLY_TEST_BINARY;
  assert.equal(typeof executable, "string"); assert.equal(fs.realpathSync(executable), executable);
  assert.equal(hash(fs.readFileSync(executable)), expectedBinaryHash);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "k1-launch-constraint-TEST-")));
  fs.chmodSync(root, 0o700); const marker = path.join(root, "wrong-image-main-ran");
  try {
    const correct = runConstrained(constrainedTestScript(executable, ["--capabilities"], requirementBase64));
    assert.equal(correct.launched, true); assert.equal(correct.status, 0); assert.equal(correct.error, "");
    const capability = JSON.parse(correct.output);
    assert.equal(capability.type, "k1-readonly-device-capability"); assert.equal(capability.schemaVersion, 2);
    assert.equal(capability.authenticationRequested, false); assert.equal(capability.keychainAccessed, false);
    assert.equal(capability.executionAuthority, false); assert.equal(capability.claimAllowed, false);
    const wrong = runConstrained(constrainedTestScript("/usr/bin/touch", [marker], requirementBase64));
    console.log("C138_WRONG_IMAGE " + JSON.stringify({ ...wrong, markerExists: fs.existsSync(marker) }));
    if (wrong.launched) {
      assert.equal(wrong.terminationReason, 2); assert.equal(wrong.status, 9); // Kernel may kill the child after spawn returns.
      assert.equal(wrong.output, "");
    } else assert.equal(wrong.error, "OS_LAUNCH_REQUIREMENT_REFUSED");
    assert.equal(fs.existsSync(marker), false); // Ignoring the requirement would execute touch's main.
  } finally { fs.rmSync(root, { recursive: true }); }
});

test("C209 public image identity uses the framework encoder without authenticating or launching it", { skip: !enabled }, () => {
  const value = prepare(["--prepare-public-image", expectedCDHash, expectedBinaryHash]);
  assert.equal(value.status, 0, value.stderr);
  const parsed = JSON.parse(value.stdout);
  assert.equal(parsed.mode, "PUBLIC_IMAGE_IDENTITY_ONLY_NOT_ADOPTION");
  assert.equal(parsed.launchRequirementBase64, requirementBase64);
  assert.equal(parsed.launchRequirementSha256, expectedRequirementHash);
  assert.equal(parsed.roundTripVerified, true);
  assert.equal(parsed.inputIdentityAuthenticated, false);
  for (const key of ["targetImageExecuted", "nativeHelperInvoked", "keychainAccessed", "providerAdopted",
    "humanPresenceQualified", "executionAuthority", "claimAllowed", "productionDispatchQualified"]) assert.equal(parsed[key], false);
  const other = prepare(["--prepare-public-image", "1".repeat(40), "2".repeat(64)]);
  assert.equal(other.status, 0, other.stderr);
  const changed = JSON.parse(other.stdout);
  assert.equal(changed.codeDirectoryHash, "1".repeat(40)); assert.equal(changed.binarySha256, "2".repeat(64));
  assert.notEqual(changed.launchRequirementBase64, requirementBase64);
  assert.equal(changed.inputIdentityAuthenticated, false); assert.equal(changed.targetImageExecuted, false);
});
test("C209 public identity refuses malformed data and command/path substitution", { skip: !enabled }, () => {
  for (const [cdHash, binaryHash] of [["A".repeat(40), expectedBinaryHash], ["a".repeat(39), expectedBinaryHash],
    [expectedCDHash, "B".repeat(64)], [expectedCDHash, "b".repeat(63)], ["/usr/bin/touch", expectedBinaryHash],
    ["a".repeat(39) + "\n", expectedBinaryHash]]) {
    const value = prepare(["--prepare-public-image", cdHash, binaryHash]);
    assert.equal(value.status, 78); assert.equal(value.stdout, "");
    assert.equal(JSON.parse(value.stderr).refused, "PUBLIC_IMAGE_IDENTITY_REQUIRED");
  }
  for (const args of [["--prepare-public-image"], ["--prepare-public-image", expectedCDHash],
    ["--prepare-public-image", expectedCDHash, expectedBinaryHash, "/usr/bin/touch"]]) {
    const value = prepare(args); assert.equal(value.status, 78); assert.equal(value.stdout, "");
    assert.equal(JSON.parse(value.stderr).refused, "PREPARATION_MODE_REQUIRED");
  }
});
test("C209 public identity ignores environment claims and does not change the fixed profile", { skip: !enabled }, () => {
  const args = ["--prepare-public-image", "1".repeat(40), "2".repeat(64)];
  const value = prepare(args, { ...cleanEnvironment, CATALYST_K1_CDHASH: expectedCDHash,
    CATALYST_K1_PROVIDER: "/usr/bin/touch", CATALYST_K1_ADOPTED: "true" });
  assert.equal(value.status, 0, value.stderr); const result = JSON.parse(value.stdout);
  assert.equal(result.codeDirectoryHash, args[1]); assert.equal(result.providerAdopted, false);
  const fixed = prepare(); assert.equal(fixed.status, 0, fixed.stderr);
  assert.equal(JSON.parse(fixed.stdout).launchRequirementBase64, requirementBase64);
  assert.equal(JSON.parse(fixed.stdout).mode, "FIXED_C142_LIBRARY_VALIDATED_READONLY_TEST_IMAGE_ONLY");
});
