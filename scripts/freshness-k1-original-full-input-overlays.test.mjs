// Unwired builder qualification only. Syntax checks do not evaluate native modules or qualify observer wiring.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, it } from "vitest";
import { originalFullTestInputOverlay as overlay } from "./freshness-k1-original-full-input-overlays.mjs";
const root = process.env.CURRENT884_C149_RUNTIME_ROOT;
const files = ["run.mjs", "lib/secure-transport.mjs", "lib/transport-cache.mjs", "lib/retention.mjs", "lib/request-admission.mjs", "lib/control-plane.mjs"];
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
it.each(["../run.mjs", "/run.mjs", "lib/runtime-package-integrity.mjs", "RUN.MJS", "run.mjs/", ""])(
  "refuses a path outside the fixed six-file set: %s", file => {
    assert.throws(() => overlay(file, Buffer.alloc(0)), /K1_FIXED_INPUT_OVERLAY_REFUSED/);
  });
it.each([null, "", new Uint8Array(), {}])("refuses non-Buffer source %j", bytes => {
  assert.throws(() => overlay("run.mjs", bytes), /K1_FIXED_INPUT_OVERLAY_REFUSED/);
});
describe.runIf(Boolean(root))("exact original retained native files", () => {
  it.each(files)("emits deterministic declared hashes and parses %s without executing it", file => {
    const bytes = fs.readFileSync(path.join(root, file)), retained = Buffer.from(bytes), first = overlay(file, bytes), second = overlay(file, bytes);
    assert.deepEqual(bytes, retained);
    assert.deepEqual(first.bytes, second.bytes); assert.deepEqual(first.descriptor, second.descriptor);
    assert.equal(first.descriptor.relativePath, file); assert.equal(first.descriptor.atRestSha256, sha(bytes));
    assert.equal(first.descriptor.executingTestSha256, sha(first.bytes));
    assert.notEqual(first.descriptor.executingTestSha256, first.descriptor.atRestSha256);
    assert.equal(first.descriptor.executionAuthority, false); assert.equal(first.descriptor.counted, false);
    assert.equal(Object.isFrozen(first.descriptor), true);
    const parsed = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: first.bytes, encoding: "utf8" });
    assert.equal(parsed.status, 0, parsed.stderr);
    const text = first.bytes.toString("utf8");
    assert.ok(text.includes("observeK1OriginalFullInput as _k1FullInput"));
    if (file === "run.mjs") { assert.equal(text.split("\n")[0], "#!/usr/bin/env node"); assert.equal(text.split("await pauseK1OriginalFullRetention();").length, 2); }
  });
  it.each(files)("refuses changed original bytes and already transformed %s", file => {
    const original = fs.readFileSync(path.join(root, file));
    assert.throws(() => overlay(file, Buffer.concat([original, Buffer.from(" ")])), /K1_FIXED_INPUT_OVERLAY_REFUSED/);
    assert.throws(() => overlay(file, overlay(file, original).bytes), /K1_FIXED_INPUT_OVERLAY_REFUSED/);
  });
  it.each(files)("refuses native bytes paired with the wrong declared path: %s", (file) => {
    const other = files[(files.indexOf(file) + 1) % files.length];
    assert.throws(() => overlay(file, fs.readFileSync(path.join(root, other))), /K1_FIXED_INPUT_OVERLAY_REFUSED/);
  });
  it("refuses caller transformations or additional arguments without invoking them", () => {
    let invoked = false; const callback = () => { invoked = true; };
    assert.throws(() => overlay("run.mjs", fs.readFileSync(path.join(root, "run.mjs")), callback), /K1_FIXED_INPUT_OVERLAY_REFUSED/);
    assert.equal(invoked, false);
  });
});
