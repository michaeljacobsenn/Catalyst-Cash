// Offline TEST library controls only. Public ad-hoc artifacts never adopt custody or production authority.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
const buildFile = process.env.CATALYST_K1_TEST_BUILD_RECORD;
const originalFile = process.env.K1_UNCHANGED_C139_BUILD_RECORD;
const fixturesFile = process.env.K1_LIBRARY_FIXTURE_RECORD;
const enabled = process.platform === "darwin" && Boolean(buildFile && originalFile && fixturesFile);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const environment = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
const expectedBinary = "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0";
const expectedParent = "7f4c0acf747129c3919142efec83d2d302230ad43d6dbdad8768991d272d68c0";
function artifacts() {
  const record = JSON.parse(fs.readFileSync(buildFile)), original = JSON.parse(fs.readFileSync(originalFile));
  assert.equal(record.exit, 0); assert.equal(original.exit, 0);
  assert.equal(record.binarySha256, expectedBinary); assert.equal(original.binarySha256, expectedParent);
  assert.equal(hash(fs.readFileSync(record.binary)), expectedBinary); assert.equal(hash(fs.readFileSync(original.binary)), expectedParent);
  assert.equal(record.parentBuildRecordSha256, hash(fs.readFileSync(originalFile)));
  const source = fs.readFileSync(new URL("./native/freshness-k1-touchid.swift", import.meta.url));
  assert.equal(hash(source), record.sourceSha256); assert.equal(record.sourceSha256, original.sourceSha256);
  const fixtures = JSON.parse(fs.readFileSync(fixturesFile));
  assert.equal(fixtures.type, "k1-public-library-test-fixtures");
  for (const item of Object.values(fixtures.files)) assert.equal(hash(fs.readFileSync(item.path)), item.sha256);
  assert.equal(hash(fs.readFileSync(new URL("./native/test-fixtures/k1-library-marker.c", import.meta.url))), fixtures.files.markerSource.sha256);
  assert.equal(hash(fs.readFileSync(new URL("./native/test-fixtures/k1-library-loader.c", import.meta.url))), fixtures.files.loaderSource.sha256);
  return { record, original, fixtures };
}
function command(binary, args, extra = {}) {
  return spawnSync(binary, args, { cwd: "/", env: { ...environment, ...extra }, encoding: "utf8", timeout: 5000, maxBuffer: 512 * 1024 });
}
function good(result) {
  assert.equal(result.error, undefined); assert.equal(result.signal, null); assert.equal(result.status, 0, result.stderr);
  return result;
}
function noAuthority(result) {
  const capability = JSON.parse(good(result).stdout);
  assert.equal(capability.type, "k1-readonly-device-capability"); assert.equal(capability.pinnedHumanKeys, 0);
  for (const flag of ["providerAdopted", "authenticationRequested", "keychainAccessed", "keyCreated", "signed",
    "humanPresenceQualified", "executionAuthority", "claimAllowed"]) assert.equal(capability[flag], false);
}
test("exact public helper has verified library-validation flags, no team and unchanged executable instructions", { skip: !enabled }, () => {
  const { record, original } = artifacts();
  good(command("/usr/bin/codesign", ["--verify", "--strict", "--verbose=4", record.binary]));
  const metadata = good(command("/usr/bin/codesign", ["--display", "--verbose=4", record.binary])).stderr;
  assert.match(metadata, /flags=0x2002\(adhoc,library-validation\)/);
  assert.match(metadata, /TeamIdentifier=not set/); assert.match(metadata, /CDHash=699d09eddd5d35655e4ab1887e268ee360592e10/);
  const instructions = binary => good(command("/usr/bin/otool", ["-s", "__TEXT", "__text", binary])).stdout.split("\n").slice(1).join("\n");
  assert.equal(instructions(record.binary), instructions(original.binary));
  const loads = good(command("/usr/bin/otool", ["-l", record.binary])).stdout;
  const sections = loads.split(/Load command \d+\n/).slice(1);
  const dependencies = sections.filter(section => /cmd LC_LOAD_(?:WEAK_)?DYLIB\n/.test(section));
  assert.equal(dependencies.length, 17);
  for (const section of dependencies) assert.match(section, /name (?:\/usr\/lib\/|\/System\/Library\/)[^\n]+ \(offset \d+\)/);
  const rpaths = sections.filter(section => /cmd LC_RPATH\n/.test(section));
  assert.equal(rpaths.length, 1); assert.match(rpaths[0], /path \/usr\/lib\/swift \(offset \d+\)/);
  assert.doesNotMatch(sections.filter(section => /cmd LC_LOAD_(?:WEAK_)?DYLIB\n|cmd LC_RPATH\n/.test(section)).join("\n"), /@rpath|@loader_path|@executable_path/);
  console.log("C142_LIBRARY_POLICY " + JSON.stringify({ mainSha256: expectedBinary, team: null,
    directSystemDependencies: dependencies.length, rpaths: ["/usr/lib/swift"], instructionSectionUnchanged: true,
    limit: "Installed TEST image policy and direct load commands; no human adoption or enumerated transitive-UUID claim" }));
});
test("helper injection control executes constructor only without library validation and grants no authority", { skip: !enabled }, () => {
  const { record, original, fixtures } = artifacts();
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "k1-library-TEST-")); fs.chmodSync(root, 0o700);
  try {
    const positive = path.join(root, "positive"), negative = path.join(root, "negative");
    noAuthority(command(original.binary, ["--capabilities"], { DYLD_INSERT_LIBRARIES: fixtures.files.markerBinary.path, K1_TEST_LIBRARY_MARKER: positive }));
    assert.equal(fs.readFileSync(positive, "utf8"), "TEST_CONSTRUCTOR_EXECUTED\n");
    const protectedResult = command(record.binary, ["--capabilities"], { DYLD_INSERT_LIBRARIES: fixtures.files.markerBinary.path, K1_TEST_LIBRARY_MARKER: negative });
    noAuthority(protectedResult); assert.equal(protectedResult.stderr, ""); assert.equal(fs.existsSync(negative), false);
    noAuthority(command(record.binary, ["--capabilities"]));
  } finally { fs.rmSync(root, { recursive: true }); }
});
test("direct dlopen positive succeeds and library-validation rejects the same non-platform constructor", { skip: !enabled }, () => {
  const { fixtures } = artifacts(), root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "k1-library-loader-TEST-"));
  fs.chmodSync(root, 0o700);
  try {
    const positive = path.join(root, "positive"), negative = path.join(root, "negative");
    const accepted = good(command(fixtures.files.unconstrainedLoader.path, [fixtures.files.markerBinary.path], { K1_TEST_LIBRARY_MARKER: positive }));
    assert.equal(accepted.stdout, "TEST_LIBRARY_LOADED\n"); assert.equal(fs.readFileSync(positive, "utf8"), "TEST_CONSTRUCTOR_EXECUTED\n");
    const refused = command(fixtures.files.validatedLoader.path, [fixtures.files.markerBinary.path], { K1_TEST_LIBRARY_MARKER: negative });
    assert.equal(refused.error, undefined); assert.equal(refused.signal, null); assert.equal(refused.status, 78);
    assert.equal(refused.stdout, ""); assert.match(refused.stderr, /non-platform.*different Team IDs/);
    assert.equal(fs.existsSync(negative), false);
    console.log("C142_DIRECT_LOAD_REFUSAL " + JSON.stringify({ status: refused.status, constructorExecuted: false,
      scope: "Separate public TEST loader control; actual helper injection and exact policy verified separately" }));
  } finally { fs.rmSync(root, { recursive: true }); }
});
