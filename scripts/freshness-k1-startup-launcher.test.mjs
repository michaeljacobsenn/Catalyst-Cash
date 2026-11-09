// Mocked public child-channel components only; no original entry, accounting install or owner acceptance.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, it, vi } from "vitest";
const dispatch = vi.hoisted(() => ({ run: null, calls: 0 }));
vi.mock("node:child_process", async original => ({ ...(await original()), spawn: (...args) => {
  dispatch.calls++; return dispatch.run(...args);
} }));
import { launchAnchorCapture, ACCOUNTING_PRELOAD } from "./freshness-anchor-launcher.mjs";
let root, options, request, child;
beforeEach(() => {
  dispatch.calls = 0;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "K1-startup-channel-TEST-"))); fs.chmodSync(root, 0o700);
  const runtimeRoot = path.join(root, "runtime"), stateRoot = path.join(root, "state");
  fs.mkdirSync(path.join(runtimeRoot, "lib"), { recursive: true, mode: 0o700 }); fs.mkdirSync(stateRoot, { mode: 0o700 });
  fs.writeFileSync(path.join(runtimeRoot, "lib/acquisition-grant-ledger.mjs"), "// TEST resolution only\n", { flag: "wx", mode: 0o600 });
  const ledgerPath = path.join(root, "TEST-ledger.jsonl"), proofPath = path.join(stateRoot, "pilot-anchor-renewal", "capture-proofs", "accounting-proof-20261022T000000000Z-abcdef01.json");
  fs.writeFileSync(ledgerPath, "", { flag: "wx", mode: 0o600 });
  request = { schemaVersion: 1, domain: "ORIGINAL_FAILED_STARTUP_TEST_ONLY", runtimeRoot, runtimeRootHash: "b".repeat(64),
    stateRoot, ledgerPath, proofPath, sourceIds: ["TEST-a", "TEST-b"], nonce: "a".repeat(64),
    instrumentationSha256: "fd463e10a5ac9362569f12f30e789d1f044da8568aa0a9312ab2b24ec3d9a9c2", openingStarts: 884 };
  options = { runtimeRoot, stateRoot, ledgerPath, proofPath, entry: path.join(runtimeRoot, "run.mjs"),
    maximumStarts: 4, preloadByArgument: true, inherited: {}, originalStartupTest: request };
  child = new EventEmitter(); child.pid = 12345; child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = vi.fn(() => true);
  dispatch.run = (command, args, settings) => {
    assert.equal(command, process.execPath); assert.deepEqual(args, ["--import", ACCOUNTING_PRELOAD, options.entry]);
    assert.deepEqual(settings.stdio, ["ignore", "pipe", "pipe", "ipc"]);
    assert.equal(settings.env.CC_K1_ORIGINAL_STARTUP_TEST, JSON.stringify(request));
    return child;
  };
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });
const proof = () => {
  fs.mkdirSync(path.dirname(options.proofPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(options.proofPath, JSON.stringify({ schemaVersion: 1, type: "anchor-child-accounting-proof", pid: child.pid }), { flag: "wx", mode: 0o600 });
};
it("delivers one bounded opaque frame after close for independent owner validation; never returns permission", async () => {
  const pending = launchAnchorCapture(options), frame = { domain: "TEST_CHANNEL_ONLY_NOT_A_VALID_OWNER_FRAME" };
  child.emit("message", frame); proof(); child.emit("close", 78, null);
  const result = await pending;
  assert.equal(result.startupFrame, frame); assert.equal(result.startupFrameCount, 1);
  assert.equal(result.startupProtocolError, null); assert.equal(result.settlementUnknown, false);
  assert.equal(result.status, 78); assert.equal(result.proofError, null);
  assert.equal(Object.hasOwn(result, "captureAllowed"), false); assert.equal(dispatch.calls, 1);
});
for (const kind of ["duplicate", "oversize", "handle", "output"]) it("refuses " + kind + " with bounded retained data and one owned-child kill", async () => {
  const pending = launchAnchorCapture(options), handle = { destroy: vi.fn() };
  if (kind === "duplicate") { child.emit("message", {}); child.emit("message", {}); }
  if (kind === "oversize") child.emit("message", { body: "x".repeat(4097) });
  if (kind === "handle") child.emit("message", {}, handle);
  if (kind === "output") child.stdout.emit("data", Buffer.alloc(4097, 120));
  proof(); child.emit("close", null, "SIGKILL");
  const result = await pending;
  assert.equal(result.startupProtocolError, kind === "output" ? "ORIGINAL_STARTUP_OUTPUT_LIMIT" : "ORIGINAL_STARTUP_FRAME_REFUSED");
  assert.equal(child.kill.mock.calls.length, 1); assert.deepEqual(child.kill.mock.calls[0], ["SIGKILL"]);
  assert.ok(Buffer.byteLength(result.stdout + result.stderr) <= 4096);
  if (kind === "handle") assert.equal(handle.destroy.mock.calls.length, 1);
});
it("retains missing frame/proof as refusal evidence rather than fabricating zero-START success", async () => {
  const pending = launchAnchorCapture(options); child.emit("close", 78, null);
  const result = await pending;
  assert.equal(result.startupFrame, null); assert.equal(result.startupFrameCount, 0);
  assert.equal(result.proofError, "ANCHOR_ACCOUNTING_PROOF_ABSENT");
});
it("bounds timeout plus uncertain terminal drain without changing the wall/release clock", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const pending = launchAnchorCapture(options);
  await vi.advanceTimersByTimeAsync(32_000);
  const result = await pending;
  assert.equal(result.timedOut, true); assert.equal(result.settlementUnknown, true);
  assert.equal(result.startupProtocolError, "ORIGINAL_STARTUP_TIMEOUT");
  assert.equal(result.proofError, "ORIGINAL_STARTUP_TERMINAL_UNKNOWN"); assert.equal(child.kill.mock.calls.length, 1);
});
for (const field of ["domain", "runtimeRoot", "proofPath"]) it("refuses foreign " + field + " before spawn", () => {
  options.originalStartupTest = { ...request, [field]: "FOREIGN" };
  assert.throws(() => launchAnchorCapture(options), /ORIGINAL_STARTUP_LAUNCH_REFUSED/); assert.equal(dispatch.calls, 0);
});
it("refuses an oversized request before spawn", () => {
  options.originalStartupTest = { ...request, extra: "x".repeat(4097) };
  assert.throws(() => launchAnchorCapture(options), /ORIGINAL_STARTUP_LAUNCH_REFUSED/); assert.equal(dispatch.calls, 0);
});
