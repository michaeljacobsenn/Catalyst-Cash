// Synthetic git fixtures exercise real input admission, never operational authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { afterEach, expect, it } from "vitest";
import { captureExactInputs, createExactTuple, verifyExactTuple, linkExistingTestDependencies, exactTupleReference, resolveExactTuple } from "./freshness-exact-tuple.mjs";
import { buildDisposableContract, buildDisposableSelector, canonicalHash, deriveDisposableManifest } from "./disposable-governed-tuple.mjs";

const roots = [];
const names = ["run-bounded-governed-tests.mjs", "disposable-governed-tuple.mjs", "option-b-protected-selection.mjs", "option-b-installation-contract.mjs", "native-reviewed-candidate-custody.mjs", "catalog-maintenance-adapter-contracts.mjs", "freshness-local-maintenance.mjs", "freshness-calendar-owner.mjs", "freshness-maintenance-transfer.mjs", "freshness-notification-outbox.mjs", "freshness-state-locks.mjs", "freshness-budget-ledger.mjs", "freshness-incident-completion.mjs", "freshness-repair-packet.mjs", "freshness-exact-tuple.mjs", "freshness-maintenance-bridge.mjs", "prepare-freshness-runtime.mjs", "runtime-patches/diagnostic-bounds.patch", "runtime-patches/diagnostic-bounds.pins.json", "runtime-patches/bounded-pilot.patch", "runtime-patches/bounded-executable.patch"];
function fixture({ launcher = false, omitted = null } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "synthetic-exact-input-")));
  roots.push(root);
  const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git(["init", "--quiet"]);
  for (const name of [...names.map(name => `scripts/${name}`), "package.json", "package-lock.json", "src/product.js"]) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), "synthetic committed input\n");
  }
  if (launcher) {
    for (const name of names) fs.copyFileSync(new URL(`./${name}`, import.meta.url), path.join(root, "scripts", name));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
    fs.mkdirSync(path.join(root, "scripts/test-fixtures"));
    for (const name of ["qualified-full.plist", "approved-ledger-prefix-429.jsonl", "approved-ledger-prefix-431.jsonl"]) fs.copyFileSync(new URL(`./test-fixtures/${name}`, import.meta.url), path.join(root, "scripts/test-fixtures", name));
    fs.mkdirSync(path.join(root, "catalog"));
    fs.copyFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url), path.join(root, "catalog/option-b-pilot-manifest.json"));
  }
  fs.writeFileSync(path.join(root, ".gitignore"), "node_modules/\n");
  git(["add", "."]);
  if (omitted) git(["rm", "--cached", omitted]);
  git(["-c", "user.name=Synthetic fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "synthetic exact snapshot"]);
  const commit = git(["rev-parse", "HEAD"]);
  const tuple = launcher ? null : createExactTuple({ applicationRoot: root, implementationRoot: root, applicationCommit: commit, implementationCommit: commit });
  return { root, commit, tuple, verify: () => verifyExactTuple({ tuple, applicationRoot: root, implementationRoot: root }) };
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
it("binds all tracked wrappers, product and patches at exact commit; replay has no authority", () => {
  const f = fixture();
  expect(f.verify()).toMatchObject({ enabled: false, authority: "NONE", applicationCommit: f.commit });
  expect(captureExactInputs(f.root, f.commit)).toEqual(f.tuple.implementation);
});

it("compact bounded manifest reference retains full sealed inventory and refuses substitutions", () => {
  const f = fixture();
  const runtime = path.join(f.root, ".git/sealed-runtime");
  fs.mkdirSync(path.join(runtime, "lib"), { recursive: true });
  const file = path.join(runtime, "lib/local-maintenance-inputs.json");
  fs.writeFileSync(file, JSON.stringify(f.tuple));
  const reference = exactTupleReference(f.tuple);
  expect(reference.implementation.files).toBeUndefined();
  expect(resolveExactTuple(reference, runtime)).toEqual(f.tuple);
  expect(verifyExactTuple({ tuple: reference, applicationRoot: f.root, implementationRoot: f.root, runtimeRoot: runtime })).toMatchObject({ digest: f.tuple.digest, authority: "NONE" });
  expect(() => resolveExactTuple(reference)).toThrow("SEALED_INPUT_ARTIFACT_REQUIRED");
  expect(() => resolveExactTuple({ ...reference, digest: "0".repeat(64) }, runtime)).toThrow("RUNTIME_INPUT_REFERENCE_MISMATCH");
  const altered = structuredClone(f.tuple);
  delete altered.implementation.files["scripts/freshness-calendar-owner.mjs"];
  fs.writeFileSync(file, JSON.stringify(altered));
  expect(() => verifyExactTuple({ tuple: reference, applicationRoot: f.root, implementationRoot: f.root, runtimeRoot: runtime })).toThrow("INVALID_PREP_CONTRACT");
});
it.each(["product", "wrapper", "untracked", "omission", "old-commit", "enabled", "runtime"])("refuses discriminating exact input change: %s", fault => {
  const f = fixture();
  if (fault === "product") fs.appendFileSync(path.join(f.root, "src/product.js"), "drift");
  if (fault === "wrapper") fs.appendFileSync(path.join(f.root, "scripts/freshness-notification-outbox.mjs"), "drift");
  if (fault === "untracked") fs.writeFileSync(path.join(f.root, "scripts/required-but-omitted.mjs"), "drift");
  if (fault === "omission") delete f.tuple.implementation.files["scripts/freshness-calendar-owner.mjs"];
  if (fault === "old-commit") f.tuple.application.commit = "0".repeat(40);
  if (fault === "enabled") f.tuple.enabled = true;
  const { digest: _digest, ...body } = f.tuple;
  f.tuple.digest = canonicalHash(body); // self-consistent metadata is insufficient.
  if (fault === "runtime") {
    const runtime = path.join(f.root, ".git/synthetic-runtime");
    fs.mkdirSync(path.join(runtime, "lib"), { recursive: true });
    fs.writeFileSync(path.join(runtime, "lib/local-maintenance-inputs.json"), "{}");
    expect(() => verifyExactTuple({ tuple: f.tuple, applicationRoot: f.root, implementationRoot: f.root, runtimeRoot: runtime })).toThrow("RUNTIME_INPUT_CLOSURE_MISMATCH");
  } else expect(f.verify).toThrow();
});
it("specializes only disposable contract and selector for the new application/source tuple", () => {
  const f = fixture(), candidate = "c".repeat(64);
  const original = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url)));
  // The miniature fixture supplies the real overlay identities explicitly.
  for (const name of Object.keys(original.applicationSnapshot.overlayFiles)) f.tuple.application.files[name] = { sha256: "a".repeat(64) };
  const manifest = deriveDisposableManifest(original, { exactTuple: f.tuple, executablePatchHash: "b".repeat(64), executableWatcherInputs: {} });
  expect(manifest.applicationSnapshotCommit).toBe(f.commit);
  expect(original.applicationSnapshotCommit).not.toBe(f.commit);
  const contract = buildDisposableContract({ source: new URL("./option-b-installation-contract.mjs", import.meta.url), rootHash: candidate, exactTuple: f.tuple, manifestDigest: manifest.manifestDigest });
  expect(contract.content).toContain(`pilotSnapshot: '${f.commit}'`);
  const selector = buildDisposableSelector({ source: new URL("./option-b-protected-selection.mjs", import.meta.url), rootHash: candidate, manifestDigest: manifest.manifestDigest, exactTuple: f.tuple });
  expect(selector.content.startsWith("#!/usr/bin/env node\n")).toBe(true);
  expect(selector.content.match(/verifyExactTuple\(\{/g)).toHaveLength(2);
  expect(selector.content).toContain("EXACT_TUPLE_PIN_MISMATCH");
  const file = path.join(f.root, ".git/generated-selector.mjs");
  fs.writeFileSync(file, selector.content);
  expect(() => execFileSync(process.execPath, ["--check", file])).not.toThrow();
});

it.each(["clean", "generator-drift", "canonical-selector-drift", "required-untracked-omission"])("real launcher preflight binds executing source before output creation: %s", fault => {
  const omitted = fault === "required-untracked-omission" ? "scripts/freshness-maintenance-bridge.mjs" : null;
  const f = fixture({ launcher: true, omitted });
  const output = path.join(f.root, ".git/never-created-output");
  if (fault === "generator-drift") fs.appendFileSync(path.join(f.root, "scripts/disposable-governed-tuple.mjs"), "\nthrow new Error(\"UNBOUND_GENERATOR_EXECUTED\");\n");
  if (fault === "canonical-selector-drift") fs.appendFileSync(path.join(f.root, "scripts/option-b-protected-selection.mjs"), "\n// synthetic canonical selector drift\n");
  const env = { ...process.env, OPTION_B_EXACT_APPLICATION_COMMIT: f.commit, OPTION_B_EXACT_SOURCE_COMMIT: f.commit, OPTION_B_PRIOR_RUNTIME: f.root, OPTION_B_MANIFEST: path.join(f.root, "catalog/option-b-pilot-manifest.json"), OPTION_B_QUALIFICATION_OUTPUT: output };
  const args = [path.join(f.root, "scripts/run-bounded-governed-tests.mjs"), ...(fault === "clean" ? ["--preflight-only"] : [])];
  const result = spawnSync(process.execPath, args, { cwd: f.root, env, encoding: "utf8", timeout: 15_000 });
  if (fault === "clean") {
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "EXACT_LAUNCHER_VERIFIED", sourceCommit: f.commit, dependentArtifactsCreated: false });
  } else {
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(omitted ? /UNTRACKED_INPUT/ : /TRACKED_INPUT_DRIFT/);
    expect(result.stderr).not.toContain("UNBOUND_GENERATOR_EXECUTED");
  }
  expect(fs.existsSync(output)).toBe(false);
  expect(execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: f.root, encoding: "utf8" }).match(/^worktree /gm)).toHaveLength(1);
});
it("real maintenance CLI accepts workspace-contained ignored state and refuses the external root", () => {
  const root = fs.realpathSync(new URL("../", import.meta.url).pathname);
  const state = fs.mkdtempSync(path.join(root, ".tmp-m3-maintenance-preflight-"));
  roots.push(state);
  const invoke = (command, directory, extra = []) => spawnSync(process.execPath, [path.join(root, "scripts/freshness-local-maintenance.mjs"), command, "--root", directory, ...extra], { cwd: root, encoding: "utf8", timeout: 15_000 });
  expect(invoke("init", state, ["--owner", "synthetic-m3-owner"]).status).toBe(0);
  const status = invoke("status", state);
  expect(status.status, status.stderr).toBe(0);
  expect(JSON.parse(status.stdout).transport).toBe("UNCONFIGURED");
  expect(execFileSync("git", ["status", "--porcelain", "--", state], { cwd: root, encoding: "utf8" })).toBe("");
  const external = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "synthetic-external-maintenance-")));
  roots.push(external);
  const refused = invoke("init", external, ["--owner", "synthetic-m3-owner"]);
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain("DURABLE_WORKSPACE_ROOT_REQUIRED");
  expect(fs.readdirSync(external)).toEqual([]);
});

it("existing dependency directory links preserve exact inputs; a root symlink remains refused", () => {
  const f = fixture();
  const source = path.join(f.root, ".git/dependency-source");
  fs.mkdirSync(path.join(source, "node_modules/example"), { recursive: true });
  fs.writeFileSync(path.join(source, "node_modules/example/index.js"), "synthetic dependency bytes");
  const destination = path.join(f.root, "node_modules");
  fs.symlinkSync(path.join(source, "node_modules"), destination, "dir");
  expect(f.verify).toThrow("UNTRACKED_INPUT");
  fs.unlinkSync(destination);
  linkExistingTestDependencies(source, f.root);
  expect(fs.lstatSync(destination).isDirectory()).toBe(true);
  expect(fs.readFileSync(path.join(destination, "example/index.js"), "utf8")).toBe("synthetic dependency bytes");
  expect(f.verify()).toMatchObject({ authority: "NONE", enabled: false });
  expect(captureExactInputs(f.root, f.commit)).toEqual(f.tuple.implementation);
});
