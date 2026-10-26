// Real KEYLESS TEST-image approval transport + original TEST intent burn. No enrollment, authentication or programme credit.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { inspectK1KeylessApprovalTransportForTest, inspectProductionK1Provider, k1PresencePayload } from "./freshness-k1-presence.mjs";
import { preparePilotK1TestChallenge, reservePilotK1TestPresenceAttempt, dispatchPilotK1ReservedKeylessTestApproval,
  claimPilotK1TestDay, readPilotDayState } from "./freshness-pilot-day-state.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";
const recordFile = process.env.CATALYST_K1_TEST_BUILD_RECORD, enabled = process.platform === "darwin" && Boolean(recordFile);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const source = fs.readFileSync(new URL("./freshness-k1-presence.mjs", import.meta.url), "utf8")
  .replace(/from "(\.\.?\/[^"]+)"/g, (_all, relative) => "from " + JSON.stringify(new URL(relative, new URL("./freshness-k1-presence.mjs", import.meta.url)).href));
const exposed = source + "\nexport { superviseFixedApprovalHelper };\n";
scanGeneratedContent("keyless-approval-private-test-copy.mjs", exposed);
const { superviseFixedApprovalHelper } = await import("data:text/javascript;base64," + Buffer.from(exposed).toString("base64"));
const approvalScript = fs.readFileSync(new URL("./native/freshness-k1-approval-supervisor.jxa.js", import.meta.url), "utf8");
function fixture(context) {
  const record = JSON.parse(fs.readFileSync(recordFile));
  assert.equal(record.exit, 0); assert.equal(hash(fs.readFileSync(record.binary)), record.binarySha256);
  assert.equal(record.binarySha256, "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0");
  const providerRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "k1-provider-TEST-")));
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "k1-presence-join-TEST-")));
  fs.chmodSync(providerRoot, 0o700); fs.chmodSync(root, 0o700);
  fs.copyFileSync(record.binary, path.join(providerRoot, "k1-touchid-helper")); fs.chmodSync(path.join(providerRoot, "k1-touchid-helper"), 0o500);
  fs.copyFileSync(recordFile, path.join(providerRoot, "build-record.json")); fs.chmodSync(path.join(providerRoot, "build-record.json"), 0o600);
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-26T15:00:00.000Z") }); // Explicit software TEST clock only.
  context.after(() => { context.mock.restoreAll(); syncBuiltinESMExports(); fs.rmSync(root, { recursive: true }); fs.rmSync(providerRoot, { recursive: true }); });
  const ledgerPath = path.join(root, "TEST-ledger.jsonl"); fs.writeFileSync(ledgerPath, "", { mode: 0o600 });
  const config = { activation: "INACTIVE", stateRoot: root, ledgerPath, configSha256: "a".repeat(64),
    appSnapshotCommit: "b".repeat(40), ownerPrincipalId: "TEST-keyless-owner", ownerEpoch: 1, signingPath: "K1_SUPERVISED",
    expectedSourceCount: 2, expectedHosts: ["paypal.com", "onepay.com"], maximumStarts: 4 };
  const projection = Object.fromEntries(["stageDigest", "manifestDigest", "tupleDigest", "authorityDigest", "floorDigest",
    "sourceWindowDigest", "protectedContextDigest"].map(key => [key, "c".repeat(64)])); projection.implementationCommit = "d".repeat(40);
  const prepared = preparePilotK1TestChallenge({ config, qualification: {}, context: projection, route: "DAILY" });
  return { root, providerRoot, config, prepared, executable: path.join(providerRoot, "k1-touchid-helper"),
    request: canonicalCatalogJson(prepared.challenge), invoke: signal => dispatchPilotK1ReservedKeylessTestApproval({
      challengeHandle: prepared.challengeHandle, providerRoot, signal: signal ?? null }) };
}
function observe(context, onFrame = () => {}) {
  const actual = childProcess.spawn, evidence = { launches: 0, frames: [], inputHashes: [] };
  context.mock.method(childProcess, "spawn", (...args) => {
    const child = actual(...args); evidence.launches++; let control = "";
    assert.equal(args[0], "/usr/bin/osascript"); assert.deepEqual(args[2].stdio, ["pipe", "pipe", "pipe", "pipe"]);
    const end = child.stdin.end.bind(child.stdin); child.stdin.end = (data, ...rest) => { evidence.inputHashes.push(hash(data)); return end(data, ...rest); };
    child.stdio[3].on("data", bytes => { control += bytes; while (control.includes("\n")) {
      const i = control.indexOf("\n"), frame = JSON.parse(control.slice(0, i)); control = control.slice(i + 1);
      evidence.frames.push(frame); onFrame(frame);
    } }); return child;
  }); syncBuiltinESMExports(); return evidence;
}
test("original reserved TEST intent sends exact canonical stdin+EOF, native keyless refusal reaps and burns the day", { skip: !enabled, timeout: 10000 }, async context => {
  const f = fixture(context), evidence = observe(context);
  await assert.rejects(f.invoke(), /DAY_K1_PRESENCE_CHALLENGE_REQUIRED/); assert.equal(evidence.launches, 0);
  const reserved = reservePilotK1TestPresenceAttempt({ challengeHandle: f.prepared.challengeHandle });
  const result = await f.invoke(); assert.equal(result.presenceAttemptSha256, reserved.intentSha256);
  assert.equal(result.challengeSha256, hash(f.request)); assert.deepEqual(evidence.inputHashes, [hash(f.request)]);
  assert.deepEqual(evidence.frames.at(-1), { event: "reaped", status: 78, reason: 1, stop: null });
  assert.equal(result.childReaped, true); assert.equal(result.nativeRefused, true); assert.equal(result.canonicalClaimCreated, false);
  assert.equal(result.nonceConsumed, true); assert.equal(result.dayConsumed, true);
  for (const key of ["authenticationRequested", "keychainAccessed", "signed", "humanPresenceQualified", "executionAuthority", "claimAllowed", "counted"]) assert.equal(result[key], false);
  await assert.rejects(f.invoke(), /DAY_K1_PRESENCE_CHALLENGE_REQUIRED/); assert.equal(evidence.launches, 1);
  await assert.rejects(claimPilotK1TestDay({ challengeHandle: f.prepared.challengeHandle, receiptBytes: "{}", pinnedKeys: {} }), /DAY_K1_CHALLENGE_REQUIRED/);
  assert.equal(readPilotDayState(f.config).state, "K1_PRESENCE_RESERVED"); assert.equal(inspectProductionK1Provider().nativeHelperInvoked, false);
  console.log("C204_KEYLESS_INTENT_JOIN " + JSON.stringify({ nativeStatus: 78, childReaped: true, intentBound: true, sameDayRetryRefused: true, actualCycles: 0 }));
});
test("reserved attempt is already consumed during native await; caller cannot race an alternate receipt", { skip: !enabled, timeout: 10000 }, async context => {
  const f = fixture(context); reservePilotK1TestPresenceAttempt({ challengeHandle: f.prepared.challengeHandle });
  let raced; observe(context, frame => { if (frame.event === "ready") raced = assert.rejects(claimPilotK1TestDay({
    challengeHandle: f.prepared.challengeHandle, receiptBytes: "{}", pinnedKeys: {} }), /DAY_K1_CHALLENGE_REQUIRED/); });
  await f.invoke(); assert.ok(raced); await raced;
  assert.equal(readPilotDayState(f.config).state, "K1_PRESENCE_RESERVED");
});
test("pre-aborted reserved TEST attempt never launches and never reopens its original nonce", { skip: !enabled }, async context => {
  const f = fixture(context), evidence = observe(context), controller = new AbortController(); controller.abort();
  reservePilotK1TestPresenceAttempt({ challengeHandle: f.prepared.challengeHandle });
  await assert.rejects(f.invoke(controller.signal), /K1_PROVIDER_CANCELLED/); assert.equal(evidence.launches, 0);
  await assert.rejects(f.invoke(), /DAY_K1_PRESENCE_CHALLENGE_REQUIRED/); assert.equal(readPilotDayState(f.config).state, "K1_PRESENCE_RESERVED");
});
test("prepared stdin transport agrees with actual native canonical payload via labelled --validate TEST script", { skip: !enabled, timeout: 10000 }, async context => {
  const f = fixture(context), script = approvalScript.replace('task.arguments = ["--approve"];', 'task.arguments = ["--validate"];');
  scanGeneratedContent("keyless-approval-validate-test-copy.jxa.js", script);
  const result = await superviseFixedApprovalHelper(f.executable, script, null, f.request);
  assert.equal(result.nativeStatus, 0); assert.equal(result.reaped, true); assert.equal(result.stderr, "");
  assert.ok(result.stdout.endsWith("\n")); const body = JSON.parse(result.stdout);
  assert.equal(body.type, "k1-challenge-bytes-only"); assert.equal(body.executionAuthority, false);
  assert.equal(body.payloadSha256, hash(k1PresencePayload(f.prepared.challenge)));
});
test("noncanonical input and replaced keyless image refuse before native dispatch", { skip: !enabled }, async context => {
  const f = fixture(context), evidence = observe(context);
  await assert.rejects(inspectK1KeylessApprovalTransportForTest(f.providerRoot, f.request + "\n"), /K1_PROVIDER_APPROVAL_INPUT_INVALID/);
  assert.equal(evidence.launches, 0);
  fs.chmodSync(f.executable, 0o700); fs.appendFileSync(f.executable, "changed");
  await assert.rejects(inspectK1KeylessApprovalTransportForTest(f.providerRoot, f.request), /K1_PROVIDER_BUILD_NOT_QUALIFIED/);
  assert.equal(evidence.launches, 0);
});
