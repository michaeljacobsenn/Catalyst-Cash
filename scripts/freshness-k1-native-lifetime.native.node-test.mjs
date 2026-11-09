// Actual native liveness/backpressure qualification only; empty pins and no approval challenge or biometric request.
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { test } from "node:test";
const recordPath = process.env.CATALYST_K1_TEST_BUILD_RECORD;
const enabled = process.platform === "darwin" && process.env.K1_NATIVE_LIFETIME_TEST === "1" && Boolean(recordPath);
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function qualified() {
  const record = JSON.parse(fs.readFileSync(recordPath));
  assert.equal(record.type, "k1-offline-helper-build"); assert.equal(record.exit, 0);
  assert.equal(record.sourceSha256, hash(fs.readFileSync(new URL("./native/freshness-k1-touchid.swift", import.meta.url))));
  assert.equal(hash(fs.readFileSync(record.binary)), record.binarySha256); return record.binary;
}
const leaf = String.raw`const {spawn}=require("node:child_process");
const target=spawn(process.argv[1],["--approve"],{stdio:[3,"ignore",2]});
target.once("spawn",()=>setTimeout(()=>process.stdout.write(JSON.stringify({event:"ready",leafPid:process.pid,
 supervisorPid:process.ppid,targetPid:target.pid})+"\n"),200));
target.once("exit",(code,signal)=>{process.stdout.write(JSON.stringify({event:"target-exit",code,signal})+"\n");process.exitCode=0;});`;
const bridge = 'const {spawn}=require("node:child_process");const child=spawn(process.execPath,["-e",'
  + JSON.stringify(leaf) + ',process.argv[1]],{stdio:["ignore",1,2,3]});child.once("exit",()=>{process.exitCode=0;});';
const alive = pid => spawnSync("/bin/ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8", timeout: 1000 }).stdout.trim();
for (const variant of ["parent", "supervisor"]) test("native exits on original " + variant + " death while controller keeps stdin open", {
  skip: !enabled, timeout: 6000,
}, async () => {
  const owner = spawn(process.execPath, ["-e", variant === "parent" ? leaf : bridge, qualified()], {
    stdio: ["ignore", "pipe", "pipe", "pipe"], env: { ...process.env, CATALYST_K1_LIFETIME_OVERRIDE: "allowed" },
  });
  let output = "", errors = "", ready = null, failure = null, closed = false, killed = false;
  owner.stdio[3].on("error", error => { if (error.code !== "EPIPE") failure = error; });
  const timer = setTimeout(() => {
    failure = Error("NATIVE_ORPHAN_DID_NOT_EXIT"); if (!closed) owner.kill("SIGKILL");
    if (ready && alive(ready.targetPid)) process.kill(ready.targetPid, "SIGKILL");
  }, 3000);
  try {
    owner.stdout.on("data", bytes => {
      output += bytes;
      if (ready || !output.includes("\n")) return;
      try {
        ready = JSON.parse(output.split("\n")[0]); assert.equal(ready.event, "ready");
        assert.equal(variant === "parent" ? ready.leafPid : ready.supervisorPid, owner.pid);
        assert.notEqual(alive(ready.targetPid), ""); assert.equal(owner.stdio[3].destroyed, false);
        owner.stdio[3].write(" "); // Retained controller endpoint, inherited directly by native FD0.
        killed = owner.kill("SIGKILL"); assert.equal(killed, true);
      } catch (error) { failure = error; }
    });
    owner.stderr.on("data", bytes => { errors += bytes; });
    const result = await new Promise((resolve, reject) => {
      owner.once("error", reject); owner.once("close", (code, signal) => { closed = true; resolve({ code, signal }); });
    });
    assert.equal(failure, null, failure?.message); assert.ok(ready); assert.equal(killed, true);
    assert.deepEqual(result, { code: null, signal: "SIGKILL" });
    assert.equal(errors, ""); // Guardian exit deliberately does not wait for diagnostic delivery.
    for (let attempt = 0; attempt < 20 && alive(ready.targetPid); attempt++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(alive(ready.targetPid), "");
    console.log("C139_NATIVE_LINEAGE " + JSON.stringify({ variant, controllerInputHeldAtKill: true,
      targetExited: true, ownerResult: result, productionAuthority: false }));
  } finally {
    clearTimeout(timer); owner.stdio[3].destroy();
    if (!closed) owner.kill("SIGKILL");
    // Error cleanup is confined to the fresh fixture identity; never a saved PID from another run.
    if (failure && ready && alive(ready.targetPid)) process.kill(ready.targetPid, "SIGKILL");
  }
});
const fillStderr = String.raw`import os,sys
os.set_blocking(2,False)
count=0
try:
 while True: count+=os.write(2,b"x"*4096)
except BlockingIOError: pass
try:
 while True: count+=os.write(2,b"x")
except BlockingIOError: pass
os.set_blocking(2,True)
print("PIPE_FILLED "+str(count),flush=True)
os.execv(sys.argv[1],[sys.argv[1],sys.argv[2]])`;
async function backpressured(mode, deadline) {
  const child = spawn("/usr/bin/python3", ["-c", fillStderr, qualified(), mode], { stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", exited = false;
  child.stderr.pause();
  const closed = new Promise(resolve => child.once("close", resolve));
  child.stdout.on("data", bytes => { stdout += bytes; });
  // Keep stderr unread until EXIT; close is awaited only after explicitly draining retained bytes.
  const started = performance.now(), timer = setTimeout(() => { if (!exited) child.kill("SIGKILL"); }, deadline);
  try {
    child.stdin.write(" ");
    const result = await new Promise((resolve, reject) => {
      child.once("error", reject); child.once("exit", (code, signal) => { exited = true; resolve({ code, signal }); });
    });
    const elapsedMs = performance.now() - started;
    child.stderr.resume(); await closed;
    assert.deepEqual(result, { code: 78, signal: null }); assert.match(stdout, /^PIPE_FILLED [1-9][0-9]*\n$/);
    return { elapsedMs, stderrFullUntilExit: true, inputHeldOpenUntilExit: true, result };
  } finally { clearTimeout(timer); child.stdin.destroy(); child.stderr.resume(); if (!exited) child.kill("SIGKILL"); }
}
test("ordinary refusal exits despite an actual full unread stderr pipe", { skip: !enabled, timeout: 6000 }, async () => {
  const result = await backpressured("--invalid-mode", 4000); assert.ok(result.elapsedMs < 4000);
  console.log("C139_REFUSAL_BACKPRESSURE " + JSON.stringify(result));
});
test("native 60-second approval-input deadline exits even with full unread stderr and live ancestors", {
  skip: !enabled, timeout: 65000,
}, async () => {
  const result = await backpressured("--approve", 63000); assert.ok(result.elapsedMs >= 60000 && result.elapsedMs < 63000);
  console.log("C139_DEADLINE_BACKPRESSURE " + JSON.stringify(result));
});
