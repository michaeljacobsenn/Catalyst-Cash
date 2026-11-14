// Disposable Git configuration probes only; actual source/config/ledger/authority are untouched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, it } from "vitest";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(value = "committed TEST input\n") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exact-parent-git-TEST-")));
  roots.push(root);
  const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git(["init", "--quiet"]); fs.writeFileSync(path.join(root, "product.js"), value);
  git(["add", "."]); git(["-c", "user.name=TEST fixture", "-c", "user.email=fixture@example.invalid",
    "commit", "--quiet", "-m", "TEST snapshot"]);
  const commit = git(["rev-parse", "HEAD"]), marker = path.join(root, ".git/parent-hook-ran");
  const hook = path.join(root, ".git/fsmonitor.sh");
  fs.writeFileSync(hook, "#!/bin/sh\ntouch '" + marker + "'\nprintf 'TEST-clock\\n'\n", { mode: 0o700 });
  return { root, commit, marker, hook, git, baseline: captureExactInputs(root, commit) };
}
function withEnvironment(values, action) {
  const before = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  try { return action(); } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}
it("retained old parent code executes the disposable fsmonitor; current capture never does", async () => {
  const f = fixture(), source = path.join(f.root, ".git/old-code"); fs.mkdirSync(source);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const old = execFileSync("git", ["show", "f023c754bcbc03f73306b54e832d816378ffba41:scripts/freshness-exact-tuple.mjs"],
    { cwd: path.resolve(here, "..") });
  fs.writeFileSync(path.join(source, "freshness-exact-tuple.mjs"), old);
  fs.copyFileSync(path.join(here, "catalog-maintenance-adapter-contracts.mjs"), path.join(source, "catalog-maintenance-adapter-contracts.mjs"));
  const { captureExactInputs: oldCapture } = await import(pathToFileURL(path.join(source, "freshness-exact-tuple.mjs")).href);
  f.git(["config", "core.fsmonitor", f.hook]);
  assert.deepEqual(oldCapture(f.root, f.commit), f.baseline);
  assert.equal(fs.existsSync(f.marker), true);
  fs.unlinkSync(f.marker);
  assert.deepEqual(captureExactInputs(f.root, f.commit), f.baseline);
  assert.equal(fs.existsSync(f.marker), false);
});
it("ignores inherited Git config injection before parent authentication", () => {
  const f = fixture();
  withEnvironment({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: f.hook }, () => {
    assert.deepEqual(captureExactInputs(f.root, f.commit), f.baseline);
  });
  assert.equal(fs.existsSync(f.marker), false);
});
it("ignores global/system Git config paths and preserves the exact binding", () => {
  const f = fixture(), config = path.join(f.root, ".git/unsealed-global-config");
  fs.writeFileSync(config, "[core]\n fsmonitor = " + f.hook + "\n");
  withEnvironment({ GIT_CONFIG_GLOBAL: config, GIT_CONFIG_SYSTEM: config, GIT_CONFIG_NOSYSTEM: "0" }, () => {
    assert.deepEqual(captureExactInputs(f.root, f.commit), f.baseline);
  });
  assert.equal(fs.existsSync(f.marker), false);
});
it("rejects a dirty tracked input while an unsealed hook remains unexecuted", () => {
  const f = fixture(); f.git(["config", "core.fsmonitor", f.hook]);
  fs.appendFileSync(path.join(f.root, "product.js"), "// TEST dirty\n");
  assert.throws(() => captureExactInputs(f.root, f.commit), /TRACKED_INPUT_DRIFT/);
  assert.equal(fs.existsSync(f.marker), false);
});
it("untrusted PATH cannot substitute the parent Git executable", () => {
  const f = fixture(), bin = path.join(f.root, ".git/unsealed-bin"); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "git"), "#!/bin/sh\ntouch '" + f.marker + "'\nexit 99\n", { mode: 0o700 });
  withEnvironment({ PATH: bin + ":" + process.env.PATH }, () => {
    assert.deepEqual(captureExactInputs(f.root, f.commit), f.baseline);
  });
  assert.equal(fs.existsSync(f.marker), false);
});
it("inherited repository and worktree paths cannot redirect authenticated reads", () => {
  const f = fixture(), foreign = fixture("foreign TEST input\n");
  withEnvironment({ GIT_DIR: path.join(foreign.root, ".git"), GIT_WORK_TREE: foreign.root }, () => {
    assert.deepEqual(captureExactInputs(f.root, f.commit), f.baseline);
  });
});

it.each(["clean", "process"])("unsealed %s filter runs in the old parent but never current authentication", async kind => {
  const f = fixture(), source = path.join(f.root, ".git/old-filter-code"); fs.mkdirSync(source);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const old = execFileSync("git", ["show", "0e44185081881c94425b0f2a30c2ba94d06533e3:scripts/freshness-exact-tuple.mjs"],
    { cwd: path.resolve(here, "..") });
  fs.writeFileSync(path.join(source, "freshness-exact-tuple.mjs"), old);
  fs.copyFileSync(path.join(here, "catalog-maintenance-adapter-contracts.mjs"), path.join(source, "catalog-maintenance-adapter-contracts.mjs"));
  const { captureExactInputs: oldCapture } = await import(pathToFileURL(path.join(source, "freshness-exact-tuple.mjs")).href);
  const hook = path.join(f.root, ".git/filter.sh");
  fs.writeFileSync(hook, "#!/bin/sh\ntouch '" + f.marker + "'\n" + (kind === "clean" ? "cat\n" : "exit 1\n"), { mode: 0o700 });
  fs.writeFileSync(path.join(f.root, ".git/info/attributes"), "product.js filter=unsealed\n");
  f.git(["config", "filter.unsealed." + kind, hook]);
  fs.appendFileSync(path.join(f.root, "product.js"), "// TEST dirty\n");
  assert.throws(() => oldCapture(f.root, f.commit));
  assert.equal(fs.existsSync(f.marker), true);
  fs.unlinkSync(f.marker);
  assert.throws(() => captureExactInputs(f.root, f.commit), /TRACKED_INPUT_DRIFT/);
  assert.equal(fs.existsSync(f.marker), false);
});
it("raw input authentication rejects executable mode drift without Git conversion", () => {
  const f = fixture(); fs.chmodSync(path.join(f.root, "product.js"), 0o755);
  assert.throws(() => captureExactInputs(f.root, f.commit), /TRACKED_INPUT_DRIFT/);
});
