// Real macOS FD4 profile transport against the preserved keyless image only.
// No enrollment, native authentication, approval signature or production owner is requested.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { inspectK1ProfiledKeylessApprovalTransportForTest } from "./freshness-k1-presence.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";
const buildFile = process.env.CATALYST_K1_TEST_BUILD_RECORD, enabled = process.platform === "darwin" && Boolean(buildFile);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const sourceURL = new URL("./freshness-k1-presence.mjs", import.meta.url);
const source = fs.readFileSync(sourceURL, "utf8").replace(/from "(\.\.?\/[^"]+)"/g,
  (_all, relative) => "from " + JSON.stringify(new URL(relative, sourceURL).href));
const exposed = source + "\nexport { superviseSourceAdoptedApprovalHelper };\n";
scanGeneratedContent("C210-private-transport-TEST-copy.mjs", exposed);
const { superviseSourceAdoptedApprovalHelper } = await import("data:text/javascript;base64," + Buffer.from(exposed).toString("base64"));
const script = fs.readFileSync(new URL("./native/freshness-k1-production-approval-supervisor.jxa.js", import.meta.url), "utf8");
const requirement = "cFACAQGwSzAJDARjY2F0AgEAMAkMBGNvbXACAQEwKAwEcmVxc7AgMB4MBmNkaGFzaAQUaZ0J7d1dNWVeSrGIfiaO42BZLhAwCQwEdmVycwIBAQ==";
const profile = { profile: "K1_SOURCE_ADOPTED_APPROVAL_V1", codeDirectoryHash: "699d09eddd5d35655e4ab1887e268ee360592e10",
  codeDirectoryHashKind: "APPLE_CDHASH_SHA256_TRUNCATED_20_BYTES", launchRequirementBase64: requirement,
  launchRequirementSha256: hash(Buffer.from(requirement, "base64")), supervisorSourceSha256: hash(script) };
function fixture(context) {
  const record = JSON.parse(fs.readFileSync(buildFile));
  assert.equal(record.exit, 0); assert.equal(hash(fs.readFileSync(record.binary)), record.binarySha256);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "k1-provider-TEST-"))); fs.chmodSync(root, 0o700);
  const executable = path.join(root, "k1-touchid-helper");
  fs.copyFileSync(record.binary, executable); fs.chmodSync(executable, 0o500);
  fs.copyFileSync(buildFile, path.join(root, "build-record.json")); fs.chmodSync(path.join(root, "build-record.json"), 0o600);
  context.after(() => { context.mock.restoreAll(); syncBuiltinESMExports(); fs.rmSync(root, { recursive: true }); });
  const now = new Date(), parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = key => parts.find(p => p.type === key).value;
  const challenge = { schemaVersion: 2, type: "pilot-k1-presence-challenge", purpose: "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS",
    signingPath: "K1_SUPERVISED", scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
    civilDate: get("year") + "-" + get("month") + "-" + get("day"), ownerPrincipalId: "C210-TEST-owner", ownerEpoch: 1,
    configSha256: "a".repeat(64), stageDigest: "b".repeat(64), manifestDigest: "c".repeat(64), tupleDigest: "d".repeat(64),
    authorityDigest: "e".repeat(64), floorDigest: "f".repeat(64), sourceWindowDigest: "0".repeat(64), nonce: "1".repeat(64),
    appSnapshotCommit: "2".repeat(40), implementationCommit: "3".repeat(40), contextDigest: "4".repeat(64),
    issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + 60000).toISOString() };
  return { root, executable, request: canonicalCatalogJson(challenge) };
}
function observe(context) {
  const actual = childProcess.spawn, evidence = { launches: 0, frames: [], requests: [], profiles: [] };
  context.mock.method(childProcess, "spawn", (...args) => {
    const child = actual(...args); evidence.launches++;
    assert.deepEqual(args[2].stdio, ["pipe", "pipe", "pipe", "pipe", "pipe"]);
    const end = child.stdin.end.bind(child.stdin), launch = child.stdio[4].end.bind(child.stdio[4]);
    child.stdin.end = (bytes, ...rest) => { evidence.requests.push(bytes); return end(bytes, ...rest); };
    child.stdio[4].end = (bytes, ...rest) => { evidence.profiles.push(JSON.parse(bytes)); return launch(bytes, ...rest); };
    let control = "";
    child.stdio[3].on("data", bytes => { control += bytes; while (control.includes("\n")) {
      const i = control.indexOf("\n"); evidence.frames.push(JSON.parse(control.slice(0, i))); control = control.slice(i + 1);
    } });
    return child;
  }); syncBuiltinESMExports(); return evidence;
}
test("C210 fixed keyless approval uses private profile FD4 plus exact challenge stdin EOF and confirmed reaping", { skip: !enabled, timeout: 10000 }, async context => {
  const f = fixture(context), evidence = observe(context);
  const result = await inspectK1ProfiledKeylessApprovalTransportForTest(f.root, f.request);
  assert.equal(result.nativeStatus, 78); assert.equal(result.childReaped, true); assert.equal(result.authenticationRequested, false);
  assert.equal(result.signed, false); assert.equal(result.claimAllowed, false); assert.equal(evidence.launches, 1);
  assert.deepEqual(evidence.requests, [f.request]);
  assert.deepEqual(evidence.profiles, [{ schemaVersion: 1, profile: profile.profile, launchRequirementBase64: requirement }]);
  assert.deepEqual(evidence.frames.at(-1), { event: "reaped", reason: 1, status: 78, stop: null });
});
test("C210 private profile rejects wrong script, altered profile and pre-abort without a launch", { skip: !enabled }, async context => {
  const f = fixture(context), evidence = observe(context);
  for (const changed of [{ ...profile, launchRequirementSha256: "0".repeat(64) },
    { ...profile, codeDirectoryHash: "A".repeat(40) }, { ...profile, profile: "CALLER_OVERRIDE" }])
    await assert.rejects(async () => superviseSourceAdoptedApprovalHelper(f.executable, script, null, f.request, changed));
  await assert.rejects(async () => superviseSourceAdoptedApprovalHelper(f.executable, script + "\n", null, f.request, profile));
  const abort = new AbortController(); abort.abort();
  await assert.rejects(async () => superviseSourceAdoptedApprovalHelper(f.executable, script, abort.signal, f.request, profile), /CANCELLED/);
  assert.equal(evidence.launches, 0);
});
test("C210 Apple image constraint rejects a different main image even with valid public profile bytes", { skip: !enabled, timeout: 10000 }, async context => {
  const f = fixture(context), evidence = observe(context);
  await assert.rejects(superviseSourceAdoptedApprovalHelper("/usr/bin/false", script, null, f.request, profile), /COMPLETION_REFUSED/);
  assert.equal(evidence.launches, 1);
  assert.deepEqual(evidence.frames.at(-1), { event: "reaped", reason: 2, status: 9, stop: null });
});
