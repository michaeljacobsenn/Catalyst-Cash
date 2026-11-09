// One bounded macOS NSTask ownership measurement. No provider, approval, key, claim or production route.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { test } from "node:test";
const enabled = process.platform === "darwin" && process.env.K1_PROCESS_OWNERSHIP_TEST === "1";
const environment = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
const script = String.raw`ObjC.import("Foundation");
var task = $.NSTask.alloc.init;
task.executableURL = $.NSURL.fileURLWithPath("/bin/sleep");
task.arguments = ["3"];
task.environment = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
task.currentDirectoryURL = $.NSURL.fileURLWithPath("/");
task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
task.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
task.standardError = $.NSFileHandle.fileHandleWithNullDevice;
var error = Ref();
if (!task.launchAndReturnError(error)) throw new Error("TEST_CHILD_LAUNCH_REFUSED");
var ready = JSON.stringify({ event: "ready", interpreterPid: $.NSProcessInfo.processInfo.processIdentifier,
  childPid: task.processIdentifier }) + "\n";
$.NSFileHandle.fileHandleWithStandardOutput.writeData($.NSString.alloc.initWithUTF8String(ready).dataUsingEncoding($.NSUTF8StringEncoding));
$.NSThread.sleepForTimeInterval(0.8);
task.terminate;
task.waitUntilExit;
var done = JSON.stringify({ event: "reaped", childPid: task.processIdentifier,
  status: task.terminationStatus, reason: Number(task.terminationReason) }) + "\n";
$.NSFileHandle.fileHandleWithStandardOutput.writeData($.NSString.alloc.initWithUTF8String(done).dataUsingEncoding($.NSUTF8StringEncoding));`;
function identity(pid) {
  const text = execFileSync("/bin/ps", ["-o", "pid=,ppid=,pgid=", "-p", String(pid)], { encoding: "utf8", timeout: 1000 }).trim();
  const [observedPid, ppid, pgid] = text.split(/\s+/).map(Number);
  assert.equal(observedPid, pid); assert.ok([observedPid, ppid, pgid].every(value => Number.isSafeInteger(value) && value > 0));
  return { pid: observedPid, ppid, pgid };
}
test("measure actual Darwin NSTask child group before choosing interpreter cleanup", { skip: !enabled, timeout: 6000 }, async () => {
  const interpreter = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-"], { detached: true,
    cwd: "/", env: environment, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", stderr = "", measured = null, failure = null, completed = false;
  const timer = setTimeout(() => {
    if (!completed) { failure = Error("TEST_INTERPRETER_DEADLINE"); interpreter.kill("SIGKILL"); }
  }, 5000);
  try {
    interpreter.stdout.on("data", bytes => {
      stdout += bytes;
      if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > 8192) {
        failure = Error("TEST_OUTPUT_BOUND"); interpreter.kill("SIGKILL"); return;
      }
      if (measured || !stdout.includes("\n")) return;
      try {
        const ready = JSON.parse(stdout.split("\n")[0]);
        assert.equal(ready.event, "ready"); assert.equal(ready.interpreterPid, interpreter.pid);
        const parent = identity(process.pid), launcher = identity(interpreter.pid), target = identity(ready.childPid);
        assert.equal(launcher.ppid, parent.pid); assert.equal(launcher.pgid, launcher.pid);
        assert.equal(target.ppid, launcher.pid);
        measured = { node: parent, interpreter: launcher, target, targetSharesInterpreterGroup: target.pgid === launcher.pgid,
          limit: "Current finite sleep fixture only; no abrupt-death or production cleanup proof" };
      } catch (error) { failure = error; }
    });
    interpreter.stderr.on("data", bytes => {
      stderr += bytes;
      if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > 8192) {
        failure = Error("TEST_OUTPUT_BOUND"); interpreter.kill("SIGKILL");
      }
    });
    interpreter.stdin.end(script);
    const result = await new Promise((resolve, reject) => {
      interpreter.once("error", reject);
      interpreter.once("close", (code, signal) => { completed = true; resolve({ code, signal }); });
    });
    assert.equal(failure, null, failure?.message); assert.deepEqual(result, { code: 0, signal: null });
    assert.equal(stderr, ""); assert.ok(measured);
    const lines = stdout.trim().split("\n").map(JSON.parse);
    assert.equal(lines.length, 2); assert.equal(lines[1].event, "reaped"); assert.equal(lines[1].childPid, measured.target.pid);
    assert.equal(lines[1].reason, 2); assert.equal(lines[1].status, 15);
    console.log("C139_PROCESS_OWNERSHIP " + JSON.stringify({ ...measured, childTermination: lines[1], interpreterClose: result }));
  } finally {
    clearTimeout(timer);
    if (!completed) interpreter.kill("SIGKILL");
    // The disposable sleep target self-expires at three seconds even if this diagnostic interpreter fails.
    // This test does not claim that an outer interpreter kill is production-safe child cleanup.
  }
});
