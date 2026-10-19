// Real confined TEST transport qualification. Empty production pins; no challenge, biometric or key operation.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import childProcess, { spawn, spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { inspectK1SupervisedReadonlyProviderForTest, inspectProductionK1Provider } from "./freshness-k1-presence.mjs";
const recordFile = process.env.CATALYST_K1_TEST_BUILD_RECORD;
const enabled = process.platform === "darwin" && Boolean(recordFile);
const sourceURL = new URL("./freshness-k1-presence.mjs", import.meta.url);
const jxa = fs.readFileSync(new URL("./native/freshness-k1-supervisor.jxa.js", import.meta.url), "utf8");
const source = fs.readFileSync(sourceURL, "utf8").replace('"../shared/catalogEnvelopeSignature.js"', JSON.stringify(new URL("../shared/catalogEnvelopeSignature.js", import.meta.url).href));
const privateURL = "data:text/javascript;base64," + Buffer.from(source + "\nexport { superviseFixedHelper };\n").toString("base64");
const { superviseFixedHelper } = await import(privateURL); // TEST copy exposes no production handle/authority.
const cleanEnv = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
function fixture() {
  const record = JSON.parse(fs.readFileSync(recordFile)), root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "k1-provider-TEST-"));
  assert.equal(record.exit, 0);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(record.binary)).digest("hex"), record.binarySha256);
  fs.chmodSync(root, 0o700); fs.copyFileSync(record.binary, path.join(root, "k1-touchid-helper"));
  fs.chmodSync(path.join(root, "k1-touchid-helper"), 0o500);
  fs.copyFileSync(recordFile, path.join(root, "build-record.json")); fs.chmodSync(path.join(root, "build-record.json"), 0o600);
  return { root, executable: path.join(root, "k1-touchid-helper"), close() { fs.rmSync(root, { recursive: true }); } };
}
function heldInputScript() {
  assert.ok(jxa.includes('task.arguments = ["--capabilities"];'));
  return jxa.replace('task.arguments = ["--capabilities"];', 'task.arguments = ["--approve"];')
    .replace('task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;', 'var held = $.NSPipe.pipe; task.standardInput = held;');
}
function observe(context, onFrame = () => {}) {
  const actual = childProcess.spawn, evidence = { frames: [], stdoutBytes: 0, stderrBytes: 0, interpreterPid: null };
  context.mock.method(childProcess, "spawn", (...args) => {
    assert.equal(args[0], "/usr/bin/osascript"); assert.deepEqual(args[2].env, cleanEnv); assert.equal(args[2].cwd, "/");
    const child = actual(...args); evidence.interpreterPid = child.pid; let control = "";
    child.stdout.on("data", data => { evidence.stdoutBytes += data.length; });
    child.stderr.on("data", data => { evidence.stderrBytes += data.length; });
    child.stdio[3].on("data", data => {
      control += data;
      while (control.includes("\n")) {
        const end = control.indexOf("\n"), frame = JSON.parse(control.slice(0, end)); control = control.slice(end + 1);
        evidence.frames.push(frame); onFrame(frame, child);
      }
    });
    return child;
  });
  syncBuiltinESMExports();
  return { evidence, close() { context.mock.restoreAll(); syncBuiltinESMExports(); } };
}
function processExists(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  const result = spawnSync("/bin/ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8", timeout: 1000 });
  return result.status === 0 && result.stdout.trim() !== "" && !result.stdout.trim().startsWith("Z");
}
async function assertGone(pid) {
  const before = performance.now();
  while (processExists(pid) && performance.now() - before < 1500) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(processExists(pid), false, "Fresh disposable fixture process survived");
}
test("exact kernel-constrained async capability path closes/reaps and remains held", { skip: !enabled, timeout: 8000 }, async () => {
  const f = fixture();
  try {
    const result = await inspectK1SupervisedReadonlyProviderForTest(f.root);
    assert.equal(result.availabilityObserved, true); assert.equal(result.childReaped, true);
    assert.equal(result.mode, "CONFINED_TEST_KERNEL_CONSTRAINED_C142_LIBRARY_VALIDATED_BUILD"); assert.equal(result.status, "HOLD");
    for (const key of ["providerAdopted", "humanPresenceQualified", "executionAuthority", "claimAllowed", "libraryEnforcementQualified", "productionDispatchQualified"]) assert.equal(result[key], false);
    assert.equal(result.capability.authenticationRequested, false); assert.equal(result.capability.keychainAccessed, false);
    assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.capability));
    assert.equal(inspectProductionK1Provider().nativeHelperInvoked, false);
  } finally { f.close(); }
});
test("kernel rejects foreign main image and malformed or absent requirement without fallback", { skip: !enabled, timeout: 8000 }, async () => {
  const f = fixture(), marker = path.join(f.root, "foreign-main-ran");
  try {
    const wrong = jxa.replace('task.arguments = ["--capabilities"];', "task.arguments = " + JSON.stringify([marker]) + ";");
    await assert.rejects(superviseFixedHelper("/usr/bin/touch", wrong, null), /K1_PROVIDER_/);
    assert.equal(fs.existsSync(marker), false);
    for (const replacement of ["", "eA=="]) {
      const malformed = jxa.replace(/cFACAQGw[A-Za-z0-9+/=]+/, replacement);
      await assert.rejects(superviseFixedHelper(f.executable, malformed, null), /K1_PROVIDER_/);
    }
    const unsupported = jxa.replace('task.respondsToSelector("setLaunchRequirementData:")', "false");
    await assert.rejects(superviseFixedHelper(f.executable, unsupported, null), /K1_PROVIDER_/);
  } finally { f.close(); }
});
test("pre-aborted signal refuses without launching an interpreter", { skip: !enabled }, async () => {
  const f = fixture(), controller = new AbortController(); controller.abort();
  try { await assert.rejects(inspectK1SupervisedReadonlyProviderForTest(f.root, controller.signal), /K1_PROVIDER_CANCELLED/); }
  finally { f.close(); }
});
test("actual cancellation reaches held-input native child and confirms reaping", { skip: !enabled, timeout: 5000 }, async context => {
  const f = fixture(), controller = new AbortController();
  const observation = observe(context, frame => { if (frame.event === "launched") setTimeout(() => controller.abort(), 100); });
  try {
    await assert.rejects(superviseFixedHelper(f.executable, heldInputScript(), controller.signal), /K1_PROVIDER_CANCELLED/);
    const reaped = observation.evidence.frames.find(frame => frame.event === "reaped");
    assert.deepEqual(reaped, { event: "reaped", status: 15, reason: 2, stop: "CANCELLED" });
    await assertGone(observation.evidence.frames.find(frame => frame.event === "launched").pid);
    console.log("C140_CANCEL " + JSON.stringify(observation.evidence));
  } finally { observation.close(); f.close(); }
});
test("interleaved real output pipes exceed combined budget while cancellation stays observable", { skip: !enabled, timeout: 5000 }, async context => {
  const f = fixture(), observation = observe(context);
  const flood = 'var bytes=$.NSString.alloc.initWithUTF8String("x".repeat(512)).dataUsingEncoding($.NSUTF8StringEncoding); for(var i=0;i<128;i++){ $.NSFileHandle.fileHandleWithStandardOutput.writeData(bytes); $.NSFileHandle.fileHandleWithStandardError.writeData(bytes); }';
  const script = heldInputScript().replace('frame({ event: "launched", pid: Number(task.processIdentifier) });', 'frame({ event: "launched", pid: Number(task.processIdentifier) });\n' + flood);
  try {
    await assert.rejects(superviseFixedHelper(f.executable, script, null), /K1_PROVIDER_OUTPUT_OVERFLOW/);
    assert.ok(observation.evidence.stdoutBytes > 0); assert.ok(observation.evidence.stderrBytes > 0);
    assert.ok(observation.evidence.stdoutBytes + observation.evidence.stderrBytes > 4096);
    assert.equal(observation.evidence.frames.at(-1).event, "reaped");
    await assertGone(observation.evidence.frames.find(frame => frame.event === "launched").pid);
    console.log("C140_OVERFLOW " + JSON.stringify(observation.evidence));
  } finally { observation.close(); f.close(); }
});
test("JXA deadline terminates and reaps held-input child without waiting on stdout", { skip: !enabled, timeout: 8000 }, async context => {
  const f = fixture(), observation = observe(context), start = performance.now();
  try {
    await assert.rejects(superviseFixedHelper(f.executable, heldInputScript(), null), /K1_PROVIDER_COMPLETION_REFUSED/);
    const elapsedMs = performance.now() - start;
    assert.ok(elapsedMs >= 4900 && elapsedMs < 6500);
    assert.deepEqual(observation.evidence.frames.at(-1), { event: "reaped", status: 15, reason: 2, stop: "DEADLINE" });
    await assertGone(observation.evidence.frames.find(frame => frame.event === "launched").pid);
    console.log("C140_DEADLINE " + JSON.stringify({ elapsedMs, ...observation.evidence }));
  } finally { observation.close(); f.close(); }
});
test("interpreter exception cleans its child but missing completion refuses", { skip: !enabled, timeout: 5000 }, async context => {
  const f = fixture(), observation = observe(context);
  const script = heldInputScript().replace('frame({ event: "launched", pid: Number(task.processIdentifier) });', 'frame({ event: "launched", pid: Number(task.processIdentifier) }); throw Error("TEST_INTERPRETER_FAILURE");');
  try {
    await assert.rejects(superviseFixedHelper(f.executable, script, null), /K1_PROVIDER_INTERPRETER_REFUSED/);
    assert.equal(observation.evidence.frames.some(frame => frame.event === "reaped"), false);
    await assertGone(observation.evidence.frames.find(frame => frame.event === "launched").pid);
  } finally { observation.close(); f.close(); }
});
test("abrupt interpreter death relies on native guardian and never claims interpreter reaping", { skip: !enabled, timeout: 5000 }, async context => {
  const f = fixture(), observation = observe(context, (frame, child) => { if (frame.event === "launched") setTimeout(() => child.kill("SIGKILL"), 100); });
  try {
    await assert.rejects(superviseFixedHelper(f.executable, heldInputScript(), null), /K1_PROVIDER_INTERPRETER_REFUSED/);
    assert.equal(observation.evidence.frames.some(frame => frame.event === "reaped"), false);
    await assertGone(observation.evidence.frames.find(frame => frame.event === "launched").pid);
    console.log("C140_INTERPRETER_DEATH " + JSON.stringify(observation.evidence));
  } finally { observation.close(); f.close(); }
});

test("successful interpreter with missing or duplicate completion still refuses", { skip: !enabled, timeout: 5000 }, async () => {
  const f = fixture();
  const completion = 'frame({ event: "reaped", status: Number(task.terminationStatus), reason: Number(task.terminationReason), stop: stop });';
  assert.ok(jxa.includes(completion));
  try {
    for (const replacement of ['void 0;', completion + completion])
      await assert.rejects(superviseFixedHelper(f.executable, jxa.replace(completion, replacement), null), /K1_PROVIDER_COMPLETION_REFUSED/);
  } finally { f.close(); }
});
test("abrupt Node supervisor death closes interpreter and exact native descendant without revival", { skip: !enabled, timeout: 7000 }, async () => {
  const f = fixture();
  const runner = 'import cp from "node:child_process";import fs from "node:fs";import {syncBuiltinESMExports} from "node:module";'
    + 'const actual=cp.spawn;cp.spawn=(...args)=>{const c=actual(...args);fs.writeSync(3,JSON.stringify({event:"interpreter",pid:c.pid})+"\\n");c.stdio[3].on("data",b=>fs.writeSync(3,b));return c;};syncBuiltinESMExports();'
    + 'const m=await import(' + JSON.stringify(privateURL) + ');await m.superviseFixedHelper('
    + JSON.stringify(f.executable) + ',' + JSON.stringify(heldInputScript()) + ',null).catch(()=>{process.exitCode=78;});';
  const parent = spawn(process.execPath, ["--input-type=module", "-e", runner], { cwd: "/", env: cleanEnv, stdio: ["ignore", "pipe", "pipe", "pipe"] });
  let frames = [], buffered = "", stderr = "", done = false;
  const closed = new Promise((resolve, reject) => { parent.once("error", reject); parent.once("close", (code, signal) => { done = true; resolve({ code, signal }); }); });
  const timer = setTimeout(() => { if (!done) parent.kill("SIGKILL"); }, 5000);
  parent.stderr.on("data", data => { if (stderr.length < 2048) stderr += data.toString().slice(0, 2048 - stderr.length); });
  parent.stdout.resume();
  try {
    await new Promise((resolve, reject) => {
      parent.stdio[3].on("data", data => {
        buffered += data;
        while (buffered.includes("\n")) {
          const end = buffered.indexOf("\n");
          try { const frame = JSON.parse(buffered.slice(0, end)); frames.push(frame); if (frame.event === "launched") resolve(); }
          catch (error) { reject(error); }
          buffered = buffered.slice(end + 1);
        }
      });
      closed.then(() => reject(Error("Fixture exited before launch: " + stderr)), reject);
    });
    await new Promise(resolve => setTimeout(resolve, 100));
    parent.kill("SIGKILL");
    assert.deepEqual(await closed, { code: null, signal: "SIGKILL" });
    await assertGone(frames.find(frame => frame.event === "launched").pid);
    await assertGone(frames.find(frame => frame.event === "interpreter").pid);
    assert.equal(frames.some(frame => frame.event === "reaped"), false);
    console.log("C140_NODE_DEATH " + JSON.stringify({ frames, limit: "Guardian/EOF termination observed; no reaping receipt or cycle credit claimed" }));
  } finally { clearTimeout(timer); if (!done) { parent.kill("SIGKILL"); await closed; } f.close(); }
});

test("actual stopped native target refuses after interpreter death without claiming guardian execution", { skip: !enabled, timeout: 7000 }, async context => {
  const f = fixture(); let target = null, stopped = false, stoppedState = null;
  const observation = observe(context, (frame, interpreter) => {
    if (frame.event === "launched") {
      target = frame.pid;
      setTimeout(() => {
        process.kill(target, "SIGSTOP"); stopped = true;
        setTimeout(() => {
          stoppedState = spawnSync("/bin/ps", ["-o", "stat=", "-p", String(target)], { encoding: "utf8", timeout: 1000 }).stdout.trim();
          interpreter.kill("SIGKILL");
        }, 50);
      }, 100);
    }
  });
  const start = performance.now();
  try {
    await assert.rejects(superviseFixedHelper(f.executable, heldInputScript(), null), error => {
      console.log("C141_STOPPED_DIAGNOSTIC " + JSON.stringify({ error: error.message, cleanupConfirmed: error.cleanupConfirmed, stoppedState, targetExists: target !== null && processExists(target), evidence: observation.evidence }));
      assert.match(error.message, /K1_PROVIDER_INTERPRETER_REFUSED/); return true;
    });
    const elapsedMs = performance.now() - start;
    assert.ok(stopped); assert.ok(stoppedState.startsWith("T"), stoppedState); assert.ok(elapsedMs < 4000);
    assert.equal(observation.evidence.frames.some(frame => frame.event === "reaped"), false);
    await assertGone(target);
    await assertGone(observation.evidence.interpreterPid);
    console.log("C141_STOPPED_NATIVE " + JSON.stringify({ elapsedMs, ...observation.evidence,
      stoppedState, targetAliveAfterRefusal: false, limit: "Actual prompt refusal and no live target observed. No native-timer execution while stopped or successful interpreter reaping inferred." }));
  } finally {
    // Newly created fixture identity only, never a checkpoint PID or production process.
    if (target !== null && stopped && processExists(target)) process.kill(target, "SIGCONT");
    if (target !== null) await assertGone(target);
    observation.close(); f.close();
  }
});

test("actual foreign TEST pipe retainer forces bounded terminal drain refusal", { skip: !enabled, timeout: 6000 }, async context => {
  // This transport-fault fixture replaces only the TEST interpreter. It cannot pass the fixed provider or image constraint.
  const actual = childProcess.spawn; let descendant = null, interpreter = null, exited = false, parentExit = null;
  let seenParentExit;
  const parentExited = new Promise(resolve => { seenParentExit = resolve; });
  const foreign = 'const cp=require("node:child_process"),fs=require("node:fs");const p=cp.spawn(process.execPath,["-e","setTimeout(()=>{},5000)"],{stdio:["ignore",1,2]});p.unref();fs.writeSync(3,JSON.stringify({event:"pipe-retainer",pid:p.pid})+"\\n");';
  context.mock.method(childProcess, "spawn", (command, args, options) => {
    assert.equal(command, "/usr/bin/osascript");
    interpreter = actual(process.execPath, ["-e", foreign], options);
    let control = "";
    interpreter.stdio[3].on("data", data => {
      control += data;
      if (control.includes("\n")) descendant = JSON.parse(control.trim()).pid;
    });
    interpreter.once("exit", (code, signal) => { exited = true; parentExit = { code, signal }; seenParentExit(); });
    return interpreter;
  });
  syncBuiltinESMExports(); const start = performance.now();
  try {
    const result = superviseFixedHelper("/unusable-TEST-only", jxa, null);
    await parentExited;
    assert.ok(processExists(descendant));
    await assert.rejects(result, error => {
      assert.equal(error.message, "K1_PROVIDER_TERMINAL_DRAIN_UNCONFIRMED");
      assert.equal(error.cleanupConfirmed, false); return true;
    });
    const elapsedMs = performance.now() - start;
    assert.deepEqual(parentExit, { code: 0, signal: null }); assert.ok(elapsedMs >= 1000 && elapsedMs < 2500);
    assert.ok(processExists(descendant)); // Runtime makes no false termination or EOF claim.
    console.log("C141_TERMINAL_DRAIN " + JSON.stringify({ elapsedMs, parentExit, actualPipeRetainerAlive: true,
      cleanupConfirmed: false, scope: "Foreign TEST transport fault; never an admitted provider or real-cycle proof" }));
  } finally {
    if (descendant !== null && processExists(descendant)) { process.kill(descendant, "SIGTERM"); await assertGone(descendant); }
    if (interpreter && !exited) interpreter.kill("SIGKILL");
    context.mock.restoreAll(); syncBuiltinESMExports();
  }
});
