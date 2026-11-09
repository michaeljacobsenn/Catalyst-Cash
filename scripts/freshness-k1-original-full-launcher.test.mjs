// Protocol mechanics with a fake child/observer only. Actual configured-child qualification is separate.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { afterEach, beforeEach, it, vi } from "vitest";
const guards = vi.hoisted(() => ({ launch: vi.fn(), observe: vi.fn() }));
vi.mock("node:child_process", async original => ({ ...await original(), spawn: vi.fn() }));
vi.mock("./freshness-pilot-day-state.mjs", () => ({
  assertPilotK1OriginalFullLaunch: guards.launch, observePilotK1OriginalFullRetention: guards.observe,
}));
import { launchAnchorCapture } from "./freshness-anchor-launcher.mjs";
import { originalFullInputRefusalLocations, retainInputRefusalLocations } from "./freshness-k1-original-full-preload.mjs";
let dir, options, request, child, action;
beforeEach(() => {
  vi.useRealTimers(); vi.clearAllMocks(); guards.launch.mockReset(); guards.observe.mockReset().mockResolvedValue(undefined);
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "full-protocol-TEST-")));
  const runtimeRoot = path.join(dir, "runtime"), stateRoot = path.join(dir, "state"), proofPath = path.join(dir, "proof.json");
  fs.mkdirSync(path.join(runtimeRoot, "lib"), { recursive: true }); fs.mkdirSync(stateRoot);
  fs.writeFileSync(path.join(runtimeRoot, "lib/acquisition-grant-ledger.mjs"), "export {};\n");
  request = { schemaVersion: 1, domain: "ORIGINAL_FULL_DIAGNOSTIC_TEST_ONLY", runtimeRoot, stateRoot,
    ledgerPath: path.join(dir, "ledger.jsonl"), proofPath, nonce: "a".repeat(64) };
  options = { runtimeRoot, stateRoot, proofPath, ledgerPath: request.ledgerPath, entry: path.join(runtimeRoot, "run.mjs"),
    maximumStarts: 4, preloadByArgument: true, inherited: {}, timeoutMs: 1000, originalFullTest: request };
  action = c => c.emit("message", pause());
  vi.mocked(spawn).mockImplementation(() => {
    child = new EventEmitter(); child.pid = 12345; child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = vi.fn(() => { queueMicrotask(() => child.emit("close", null, "SIGKILL")); return true; });
    child.send = vi.fn((ack, callback) => { callback(null); queueMicrotask(() => {
      child.emit("message", terminal()); child.emit("close", 4, null);
    }); });
    fs.writeFileSync(proofPath, JSON.stringify({ type: "anchor-child-accounting-proof", pid: child.pid }));
    queueMicrotask(() => action(child)); return child;
  });
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(dir, { recursive: true, force: true }); });
const pause = () => ({ type: "K1_ORIGINAL_FULL_RETENTION_PAUSE_TEST", attemptId: "full-TEST" });
const terminal = () => ({ type: "K1_ORIGINAL_FULL_DIAGNOSTIC_TEST", nonce: request.nonce, pid: child.pid, ppid: process.pid });
it("one pause waits for the fixed observer before one ACK and terminal settlement", async () => {
  let resume; guards.observe.mockImplementation(() => new Promise(resolve => { resume = resolve; }));
  const resultPromise = launchAnchorCapture(options);
  await vi.waitFor(() => assert.equal(guards.observe.mock.calls.length, 1));
  assert.equal(child.send.mock.calls.length, 0); resume();
  const result = await resultPromise;
  assert.equal(result.fullProtocolError, null); assert.equal(result.fullPauseCount, 1); assert.equal(result.fullFrameCount, 1);
  assert.equal(result.status, 4); assert.equal(result.settlementUnknown, false);
  assert.deepEqual(child.send.mock.calls[0][0], { schemaVersion: 1, type: "K1_ORIGINAL_FULL_RETENTION_OBSERVED_TEST",
    nonce: request.nonce, attemptId: "full-TEST" });
  assert.equal(guards.launch.mock.calls[0][0], request);
});
it("private request guard rejects a counterfeit before spawn", async () => {
  guards.launch.mockImplementation(() => { throw Error("DAY_K1_FULL_REQUEST_REFUSED"); });
  await assert.rejects(() => launchAnchorCapture(options), /DAY_K1_FULL_REQUEST_REFUSED/);
  assert.equal(vi.mocked(spawn).mock.calls.length, 0);
});
it.each(["duplicate-pause", "early-terminal", "foreign-nonce", "foreign-pid", "duplicate-terminal", "handle", "oversize", "output", "missing"])(
  "%s refuses and kills at most once", async fault => {
    if (fault === "duplicate-pause") action = c => { c.emit("message", pause()); c.emit("message", pause()); };
    if (fault === "early-terminal") action = c => c.emit("message", terminal());
    if (["foreign-nonce", "foreign-pid", "duplicate-terminal"].includes(fault)) {
      action = c => { c.send = vi.fn((ack, cb) => { cb(null); queueMicrotask(() => {
        const frame = terminal(); if (fault === "foreign-nonce") frame.nonce = "f".repeat(64);
        if (fault === "foreign-pid") frame.pid++;
        c.emit("message", frame); if (fault === "duplicate-terminal") c.emit("message", frame);
        c.emit("close", 4, null);
      }); }); c.emit("message", pause()); };
    }
    if (fault === "handle") action = c => c.emit("message", pause(), { destroy() {} });
    if (fault === "oversize") action = c => c.emit("message", { ...pause(), padding: "x".repeat(4097) });
    if (fault === "output") action = c => c.stdout.emit("data", Buffer.alloc(1024 * 1024 + 1));
    if (fault === "missing") action = c => c.emit("close", 4, null);
    const result = await launchAnchorCapture(options);
    assert.ok(result.fullProtocolError); assert.ok(child.kill.mock.calls.length <= 1);
  });
it("observer refusal sends no ACK and retains refusal", async () => {
  guards.observe.mockRejectedValue(Error("STATE_CHANGED"));
  const result = await launchAnchorCapture(options);
  assert.equal(result.fullProtocolError, "ORIGINAL_FULL_OBSERVATION_REFUSED"); assert.equal(child.send.mock.calls.length, 0);
});
it("close during a pending observation cannot produce a successful settled diagnostic", async () => {
  let resume; guards.observe.mockImplementation(() => new Promise(resolve => { resume = resolve; }));
  action = c => { c.emit("message", pause()); c.emit("close", 4, null); };
  const pending = launchAnchorCapture(options); await vi.waitFor(() => assert.ok(resume)); resume();
  const result = await pending; assert.ok(result.fullProtocolError); assert.equal(result.fullFrame, null);
  assert.equal(child.send.mock.calls.length, 0);
});
it("timeout kills the owned child once and remains held", async () => {
  vi.useFakeTimers(); action = () => {};
  const pending = launchAnchorCapture(options);
  await vi.advanceTimersByTimeAsync(1001);
  const result = await pending; assert.equal(result.timedOut, true); assert.equal(child.kill.mock.calls.length, 1);
});

it("retains rejected first terminal privately without accepting it or acknowledging a pause",async()=>{
  let rejected; action=c=>{ rejected={...terminal(),inputTrace:[{kind:"TEST_ORIGINAL_INPUT"}],trace:[{method:"TEST_ORIGINAL_METHOD"}]}; c.emit("message",rejected); };
  const result=await launchAnchorCapture(options),file=options.proofPath+".full-unqualified-terminal.json";
  assert.equal(result.fullProtocolError,"ORIGINAL_FULL_TERMINAL_REFUSED");assert.equal(result.fullFrame,null);assert.equal(result.fullPauseCount,0);
  assert.equal(child.send.mock.calls.length,0);assert.equal(child.kill.mock.calls.length,1);
  const stat=fs.lstatSync(file);assert.equal(stat.mode&0o777,0o600);assert.equal(stat.nlink,1);
  const evidence=JSON.parse(fs.readFileSync(file,"utf8"));assert.equal(evidence.qualification,"UNQUALIFIED_REJECTED_NOT_EXECUTION_PROOF");
  assert.deepEqual(evidence.message,rejected);for(const flag of ["executionAuthority","captureAllowed","counted"])assert.equal(evidence[flag],false);
  assert.equal(result.unqualifiedTerminal.path,file);assert.equal(result.unqualifiedTerminal.bytes,stat.size);
});
it("never creates refusal evidence for an accepted terminal",async()=>{
  const result=await launchAnchorCapture(options);assert.equal(result.fullProtocolError,null);assert.equal(result.unqualifiedTerminal,null);
  assert.equal(fs.existsSync(options.proofPath+".full-unqualified-terminal.json"),false);
});
it("preserves existing private refusal evidence and protocol refusal when diagnostic write cannot proceed",async()=>{
  const file=options.proofPath+".full-unqualified-terminal.json";fs.writeFileSync(file,"PREEXISTING_TEST_EVIDENCE",{mode:0o600});
  action=c=>c.emit("message",terminal());const result=await launchAnchorCapture(options);
  assert.equal(result.fullProtocolError,"ORIGINAL_FULL_TERMINAL_REFUSED");assert.equal(result.fullFrame,null);
  assert.equal(fs.readFileSync(file,"utf8"),"PREEXISTING_TEST_EVIDENCE");assert.equal(result.unqualifiedTerminal.retained,false);
});
it("returns only bounded contract stack coordinates, never error text or diagnostic values",()=>{
  const error={stack:"Error: PRIVATE_TEST_SENTINEL\n at must (/TEST/scripts/freshness-k1-original-full-input-contract.mjs:133:7)\n at inspectOriginalFullInputTrace (/TEST/scripts/freshness-k1-original-full-input-contract.mjs:251:8)\n at unrelated (/PRIVATE:1:2)"};
  assert.deepEqual(originalFullInputRefusalLocations(error),[[133,7],[251,8]]);
  assert.equal(JSON.stringify(originalFullInputRefusalLocations(error)).includes("PRIVATE_TEST_SENTINEL"),false);
  assert.deepEqual(originalFullInputRefusalLocations({stack:"x".repeat(65537)}),[]);
  assert.equal(originalFullInputRefusalLocations({stack:Array(20).fill("freshness-k1-original-full-input-contract.mjs:1:2").join("\n")}).length,8);
  assert.deepEqual(originalFullInputRefusalLocations(null),[]);
});

it("coordinate reporting cannot throw when stderr is unavailable",()=>{
  const write=vi.spyOn(process.stderr,"write").mockImplementation(()=>{throw new Error("TEST_STDERR_UNAVAILABLE");});
  try{assert.doesNotThrow(()=>retainInputRefusalLocations({stack:"freshness-k1-original-full-input-contract.mjs:133:7"}));assert.equal(write.mock.calls.length,1);}
  finally{write.mockRestore();}
});
