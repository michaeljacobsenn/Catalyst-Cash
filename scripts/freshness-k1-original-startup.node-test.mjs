// Initial refusal components only. No configured-child, SQL projection, accounting or startup acceptance is claimed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
const moduleUrl = new URL("./freshness-k1-original-startup-preload.mjs", import.meta.url).href;
async function childProbe(encoded, ipc) {
  const program = `import fs from "node:fs";
    import { installK1TestOriginalStartupProbe as install } from ${JSON.stringify(moduleUrl)};
    let metadataCalls = 0;
    for (const name of ["realpathSync", "lstatSync", "readFileSync"])
      fs[name] = () => { metadataCalls++; throw Error("MUST_NOT_INSPECT_INPUT"); };
    let disposition = "RETURNED";
    try { await install(); } catch { disposition = "REFUSED"; }
    process.stdout.write(JSON.stringify({ disposition, metadataCalls, arguments: install.length }));
    if (process.connected) process.disconnect();`;
  const env = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
  if (encoded !== undefined) env.CC_K1_ORIGINAL_STARTUP_TEST = encoded;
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
test("absent startup request is an unchanged fallback without metadata or IPC", async () => {
  assert.deepEqual(await childProbe(undefined, false), { disposition: "RETURNED", metadataCalls: 0, arguments: 0 });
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
