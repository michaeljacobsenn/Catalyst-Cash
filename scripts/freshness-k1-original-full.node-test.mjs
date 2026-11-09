// FULL probe refusal components only. These do not qualify a configured child, SQL/files model or live authority.
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { originalFullTestRunOverlay } from "./freshness-k1-original-full-preload.mjs";
import { once } from "node:events";
import { test } from "node:test";
const moduleUrl = new URL("./freshness-k1-original-full-preload.mjs", import.meta.url).href;
async function childProbe(encoded, ipc) {
  const program = `import fs from "node:fs";
    import { installK1TestOriginalFullProbe as install } from ${JSON.stringify(moduleUrl)};
    let metadataCalls = 0;
    for (const name of ["realpathSync", "lstatSync", "readFileSync"])
      fs[name] = () => { metadataCalls++; throw Error("MUST_NOT_INSPECT_INPUT"); };
    let disposition = "RETURNED";
    try { await install(); } catch { disposition = "REFUSED"; }
    process.stdout.write(JSON.stringify({ disposition, metadataCalls, arguments: install.length }));
    if (process.connected) process.disconnect();`;
  const env = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
  if (encoded !== undefined) env.CC_K1_ORIGINAL_FULL_TEST = encoded;
  const child = spawn(process.execPath, ["--input-type=module", "-e", program], {
    env, stdio: ["ignore", "pipe", "pipe", ...(ipc ? ["ipc"] : [])], timeout: 5000,
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", bytes => { stdout += bytes; });
  child.stderr.on("data", bytes => { stderr += bytes; });
  const [status, signal] = await once(child, "close");
  assert.equal(status, 0, stderr); assert.equal(signal, null);
  return JSON.parse(stdout);
}
test("absent FULL request refuses without metadata or IPC", async () => {
  assert.deepEqual(await childProbe(undefined, false), { disposition: "REFUSED", metadataCalls: 0, arguments: 0 });
});
for (const [name, encoded, ipc] of [
  ["missing private IPC", "{}", false],
  ["oversized frame request", "x".repeat(4097), true],
  ["malformed JSON", "{", true],
  ["missing closed request fields", "{}", true],
  ["foreign request domain", JSON.stringify({ schemaVersion: 1, domain: "PRODUCTION", runtimeRoot: "/never-open" }), true],
]) test(name + " refuses before inspecting input paths", async () => {
  assert.deepEqual(await childProbe(encoded, ipc), { disposition: "REFUSED", metadataCalls: 0, arguments: 0 });
});

test("exact pinned run overlay keeps first-line hashbang and parses without executing runtime", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "full-overlay-syntax-TEST-")));
  fs.chmodSync(root, 0o700);
  try {
    const archive = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL("./runtime-patches/base-runtime.json.gz", import.meta.url))));
    const original = Buffer.from(archive.find(row => row[0] === "run.mjs")[1], "base64");
    fs.writeFileSync(path.join(root, "run.mjs"), original, { flag: "wx", mode: 0o600 });
    for (const name of ["diagnostic-bounds.patch", "bounded-pilot.patch", "bounded-executable.patch", "pilot-anchor-capture.patch"])
      execFileSync("git", ["apply", "--include=run.mjs", "-p1", "-"], { cwd: root,
        input: fs.readFileSync(new URL("./runtime-patches/" + name, import.meta.url)), stdio: ["pipe", "pipe", "pipe"] });
    const bytes = fs.readFileSync(path.join(root, "run.mjs"));
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), "3c1070e251b5868ec00b48d4758e4d26853bb2ebd9700703318f475bb12b4dca");
    const overlay = originalFullTestRunOverlay(bytes), text = overlay.bytes.toString("utf8");
    assert.equal(text.split("\n")[0], "#!/usr/bin/env node");
    assert.equal(text.split("await pauseK1OriginalFullRetention();").length, 2);
    const parsed = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: overlay.bytes, encoding: "utf8" });
    assert.equal(parsed.status, 0, parsed.stderr);
    assert.equal(overlay.descriptor.atRestSha256, crypto.createHash("sha256").update(bytes).digest("hex"));
    assert.notEqual(overlay.descriptor.atRestSha256, overlay.descriptor.executingTestSha256);
    assert.throws(() => originalFullTestRunOverlay(Buffer.concat([bytes, Buffer.from(" ")])), /K1_TEST_FULL_OBSERVATION_REFUSED/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
