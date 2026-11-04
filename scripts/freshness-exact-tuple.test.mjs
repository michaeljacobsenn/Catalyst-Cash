// Synthetic git fixtures exercise real input admission, never operational authority.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { afterEach, expect, it } from "vitest";
import { verifyExecutableSelection } from "./option-b-protected-selection.mjs";
import { plistBytes } from "./option-b-installation-contract.mjs";
import { captureExactInputs, createExactTuple, verifyExactTuple, linkExistingTestDependencies, exactTupleReference, resolveExactTuple } from "./freshness-exact-tuple.mjs";
import { buildDisposableContract, buildDisposableSelector, canonicalHash, deriveDisposableManifest } from "./disposable-governed-tuple.mjs";

const roots = [];
const names = ["run-bounded-governed-tests.mjs", "disposable-governed-tuple.mjs", "executable-runtime-inputs.mjs", "option-b-protected-selection.mjs", "option-b-installation-contract.mjs", "native-reviewed-candidate-custody.mjs", "catalog-maintenance-adapter-contracts.mjs", "freshness-local-maintenance.mjs", "freshness-calendar-owner.mjs", "freshness-maintenance-transfer.mjs", "freshness-notification-outbox.mjs", "freshness-state-locks.mjs", "freshness-budget-ledger.mjs", "freshness-incident-completion.mjs", "freshness-repair-packet.mjs", "freshness-exact-tuple.mjs", "freshness-maintenance-bridge.mjs", "freshness-counted-inventory.mjs", "freshness-current341-preparation-consumption.mjs", "prepare-freshness-runtime.mjs", "runtime-patches/diagnostic-bounds.patch", "runtime-patches/diagnostic-bounds.pins.json", "runtime-patches/bounded-pilot.patch", "runtime-patches/bounded-executable.patch", "test-helpers/historical-pilot-admission.mjs", "acquisition-approved-extension.mjs"];
function fixture({ launcher = false, omitted = null } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "synthetic-exact-input-")));
  roots.push(root);
  const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git(["init", "--quiet"]);
  for (const name of [...names.map(name => `scripts/${name}`), "package.json", "package-lock.json", "src/product.js", "shared/a6PilotScopes.js", "shared/a6PilotInventory.js", "shared/rewardsRecordInventoryContracts.js", "shared/a6ScopedInventoryBinding.js", "shared/catalogValueHash.js", "shared/catalogEnvelopeSignature.js"]) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), "synthetic committed input\n");
  }
  if (launcher) {
    for (const name of names) fs.copyFileSync(new URL(`./${name}`, import.meta.url), path.join(root, "scripts", name));
    for (const name of ["a6PilotScopes.js", "a6PilotInventory.js", "rewardsRecordInventoryContracts.js", "a6ScopedInventoryBinding.js", "catalogValueHash.js", "catalogEnvelopeSignature.js"]) {
      fs.copyFileSync(new URL("../shared/" + name, import.meta.url), path.join(root, "shared", name));
    }
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
    fs.mkdirSync(path.join(root, "scripts/test-fixtures"));
    for (const name of ["qualified-full.plist", "approved-ledger-prefix-429.jsonl", "approved-ledger-prefix-431.jsonl", "approved-ledger-prefix-453.jsonl"]) fs.copyFileSync(new URL(`./test-fixtures/${name}`, import.meta.url), path.join(root, "scripts/test-fixtures", name));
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
it.each(["product", "wrapper", "untracked", "omission", "old-commit", "enabled", "runtime", "witness-required", "preparation-consumer-required"])("refuses discriminating exact input change: %s", fault => {
  const f = fixture();
  if (fault === "product") fs.appendFileSync(path.join(f.root, "src/product.js"), "drift");
  if (fault === "wrapper") fs.appendFileSync(path.join(f.root, "scripts/freshness-notification-outbox.mjs"), "drift");
  if (fault === "untracked") fs.writeFileSync(path.join(f.root, "scripts/required-but-omitted.mjs"), "drift");
  if (fault === "omission") delete f.tuple.implementation.files["scripts/freshness-calendar-owner.mjs"];
  if (fault === "witness-required") delete f.tuple.implementation.files["scripts/freshness-counted-inventory.mjs"];
  if (fault === "preparation-consumer-required") delete f.tuple.implementation.files["scripts/freshness-current341-preparation-consumption.mjs"];
  if (fault === "old-commit") f.tuple.application.commit = "0".repeat(40);
  if (fault === "enabled") f.tuple.enabled = true;
  const { digest: _digest, ...body } = f.tuple;
  f.tuple.digest = canonicalHash(body); // self-consistent metadata is insufficient.
  if (fault === "runtime") {
    const runtime = path.join(f.root, ".git/synthetic-runtime");
    fs.mkdirSync(path.join(runtime, "lib"), { recursive: true });
    fs.writeFileSync(path.join(runtime, "lib/local-maintenance-inputs.json"), "{}");
    expect(() => verifyExactTuple({ tuple: f.tuple, applicationRoot: f.root, implementationRoot: f.root, runtimeRoot: runtime })).toThrow("RUNTIME_INPUT_CLOSURE_MISMATCH");
  } else if (["witness-required", "preparation-consumer-required"].includes(fault)) expect(f.verify).toThrow("REQUIRED_INPUT_OMITTED");
  else expect(f.verify).toThrow();
});
it("specializes only disposable contract and selector for the new application/source tuple", () => {
  const f = fixture(), candidate = "c".repeat(64);
  const original = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url)));
  // The miniature fixture supplies the real overlay identities explicitly.
  for (const name of Object.keys(original.applicationSnapshot.overlayFiles)) f.tuple.application.files[name] = { sha256: "a".repeat(64) };
  const manifest = deriveDisposableManifest(original, { exactTuple: f.tuple, executablePatchHash: "b".repeat(64), executableWatcherInputs: {} });
  expect(manifest.applicationSnapshotCommit).toBe(f.commit);
  expect(original.applicationSnapshotCommit).not.toBe(f.commit);
  const baseline = fs.realpathSync(new URL("./test-fixtures/approved-ledger-prefix-431.jsonl", import.meta.url));
  const portable = deriveDisposableManifest(original, { exactTuple: f.tuple, executablePatchHash: "b".repeat(64), executableWatcherInputs: {} }, { ledgerPath: baseline });
  expect(portable.accounting.ledgerPath).toBe(baseline);
  expect(portable.accounting.baselineLedgerHash).toBe(original.accounting.baselineLedgerHash);
  expect(original.accounting.ledgerPath).not.toBe(baseline);
  expect(() => deriveDisposableManifest(original, { exactTuple: f.tuple, executablePatchHash: "b".repeat(64), executableWatcherInputs: {} }, { ledgerPath: fs.realpathSync(new URL("./test-fixtures/approved-ledger-prefix-453.jsonl", import.meta.url)) })).toThrow("disposable ledger differs");
  const contract = buildDisposableContract({ source: new URL("./option-b-installation-contract.mjs", import.meta.url), rootHash: candidate, exactTuple: f.tuple, manifestDigest: manifest.manifestDigest });
  expect(contract.content).toContain(`pilotSnapshot: '${f.commit}'`);
  const selector = buildDisposableSelector({ source: new URL("./option-b-protected-selection.mjs", import.meta.url), rootHash: candidate, manifestDigest: manifest.manifestDigest, exactTuple: f.tuple });
  expect(selector.content.startsWith("#!/usr/bin/env node\n")).toBe(true);
  expect(selector.content.match(/if \(manifest\.localMaintenanceTuple\.digest !== /g)).toHaveLength(2);
  expect(selector.content).toContain("DISPOSABLE_PRODUCTION_STAGE_REFUSED");
  expect(selector.content).toContain("EXACT_TUPLE_PIN_MISMATCH");
  const file = path.join(f.root, ".git/generated-selector.mjs");
  fs.writeFileSync(file, selector.content);
  expect(() => execFileSync(process.execPath, ["--check", file])).not.toThrow();
});

it.each(["clean", "generator-drift", "canonical-selector-drift", "historical-admission-drift", "inventory-admission-drift", "inventory-contract-drift", "required-untracked-omission", "inventory-required-omission", "witness-helper-drift", "witness-helper-required-omission", "report-binding-drift", "report-binding-required-omission", "preparation-consumer-drift", "preparation-consumer-required-omission", "preparation-adapter-drift"])("real launcher preflight binds executing source before output creation: %s", fault => {
  const omitted = fault === "required-untracked-omission" ? "scripts/freshness-maintenance-bridge.mjs"
    : fault === "inventory-required-omission" ? "shared/a6PilotInventory.js"
      : fault === "witness-helper-required-omission" ? "scripts/freshness-counted-inventory.mjs"
        : fault === "report-binding-required-omission" ? "shared/a6ScopedInventoryBinding.js"
          : fault === "preparation-consumer-required-omission" ? "scripts/freshness-current341-preparation-consumption.mjs" : null;
  const f = fixture({ launcher: true, omitted });
  const output = path.join(f.root, ".git/never-created-output");
  if (fault === "generator-drift") fs.appendFileSync(path.join(f.root, "scripts/disposable-governed-tuple.mjs"), "\nthrow new Error(\"UNBOUND_GENERATOR_EXECUTED\");\n");
  if (fault === "canonical-selector-drift") fs.appendFileSync(path.join(f.root, "scripts/option-b-protected-selection.mjs"), "\n// synthetic canonical selector drift\n");
  if (fault === "historical-admission-drift") fs.appendFileSync(path.join(f.root, "scripts/test-helpers/historical-pilot-admission.mjs"), "\n// synthetic admission drift\n");
  if (fault === "inventory-admission-drift") fs.appendFileSync(path.join(f.root, "shared/a6PilotInventory.js"), "\n// synthetic inventory admission drift\n");
  if (fault === "inventory-contract-drift") fs.appendFileSync(path.join(f.root, "shared/rewardsRecordInventoryContracts.js"), "\n// synthetic inventory contract drift\n");
  if (fault === "witness-helper-drift") fs.appendFileSync(path.join(f.root, "scripts/freshness-counted-inventory.mjs"), "\nthrow new Error(\"UNBOUND_WITNESS_HELPER_EXECUTED\");\n");
  if (fault === "report-binding-drift") fs.appendFileSync(path.join(f.root, "shared/a6ScopedInventoryBinding.js"), "\nthrow new Error(\"UNBOUND_REPORT_BINDING_EXECUTED\");\n");
  if (fault === "preparation-consumer-drift") fs.appendFileSync(path.join(f.root, "scripts/freshness-current341-preparation-consumption.mjs"), "\nthrow new Error(\"UNBOUND_PREPARATION_CONSUMER_EXECUTED\");\n");
  if (fault === "preparation-adapter-drift") fs.appendFileSync(path.join(f.root, "scripts/catalog-maintenance-adapter-contracts.mjs"), "\n// synthetic adapter byte drift: existing launcher bootstrap imports this hash adapter\n");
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
    expect(result.stderr).not.toContain("UNBOUND_WITNESS_HELPER_EXECUTED");
    expect(result.stderr).not.toContain("UNBOUND_REPORT_BINDING_EXECUTED");
    expect(result.stderr).not.toContain("UNBOUND_PREPARATION_CONSUMER_EXECUTED");
    expect(result.stderr).not.toContain("UNBOUND_PREPARATION_ADAPTER_EXECUTED");
  }
  expect(fs.existsSync(output)).toBe(false);
  expect(execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: f.root, encoding: "utf8" }).match(/^worktree /gm)).toHaveLength(1);
});
it("real maintenance CLI accepts workspace-contained ignored state and refuses the external root", () => {
  const root = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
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

// Found by the exact lane on 945e7b78 (review r7): with every package linked into the launcher's
// install, the interpreter refused to load parse5 from the implementation checkout.
it("the pinned parser closure is written as checked real files, and the interpreter loads from a linked checkout", () => {
  const implementation = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "linked-implementation-")));
  roots.push(implementation);
  const patches = path.join(implementation, "scripts/runtime-patches");
  fs.mkdirSync(patches, { recursive: true });
  for (const name of ["source-visible-html.mjs", "source-visible-html.closure.json"]) {
    fs.copyFileSync(path.join("scripts/runtime-patches", name), path.join(patches, name));
  }
  const closure = JSON.parse(fs.readFileSync(path.join(patches, "source-visible-html.closure.json"), "utf8"));
  linkExistingTestDependencies(process.cwd(), implementation);
  const installed = path.join(implementation, "node_modules");
  for (const file of closure.files) {
    expect(fs.lstatSync(path.join(installed, file.path)).isFile(), file.path).toBe(true);
    expect(fs.lstatSync(path.join(installed, file.path.split("/")[0])).isSymbolicLink()).toBe(false);
  }
  expect(fs.lstatSync(path.join(installed, "vitest")).isSymbolicLink()).toBe(true);
  // The interpreter, loaded from the linked checkout in its own process, reads a page.
  const load = spawnSync(process.execPath, ["--input-type=module", "-e", `
    const { interpretSourceVisibleHtml } = await import(${JSON.stringify(path.join(patches, "source-visible-html.mjs"))});
    process.stdout.write(interpretSourceVisibleHtml(Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><p>Linked read</p></body></html>')).extract.toString("utf8"));
  `], { encoding: "utf8" });
  expect(load.stderr).not.toContain("SOURCE_HTML_PARSER_CLOSURE_INVALID");
  expect(load.status).toBe(0);
  expect(load.stdout).toContain("Linked read");
});

it("a parser closure file that is missing from, or differs in, the source install is refused", () => {
  const make = (mutate) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "closure-source-")));
    roots.push(root);
    const bytes = Buffer.from("parser bytes");
    fs.mkdirSync(path.join(root, "source/node_modules/parserx"), { recursive: true });
    fs.mkdirSync(path.join(root, "implementation/scripts/runtime-patches"), { recursive: true });
    fs.writeFileSync(path.join(root, "source/node_modules/parserx/index.js"), bytes);
    fs.writeFileSync(path.join(root, "implementation/scripts/runtime-patches/source-visible-html.closure.json"), JSON.stringify({
      packages: [{ name: "parserx" }],
      files: [{ path: "parserx/index.js", sha256: crypto.createHash("sha256").update(bytes).digest("hex") }] }));
    mutate(path.join(root, "source/node_modules/parserx/index.js"));
    return () => linkExistingTestDependencies(path.join(root, "source"), path.join(root, "implementation"));
  };
  expect(make(() => {})).not.toThrow();
  expect(make((file) => fs.writeFileSync(file, "tampered bytes"))).toThrow("TEST_DEPENDENCY_CLOSURE_MISMATCH");
  expect(make((file) => fs.rmSync(file))).toThrow("TEST_DEPENDENCY_CLOSURE_MISSING");
});

it.runIf(process.platform === "darwin").each(["missing", "wrong", "correct", "missing-report-binding", "wrong-report-binding", "missing-preparation-consumer", "wrong-preparation-consumer", "missing-preparation-tuple", "wrong-preparation-tuple", "missing-preparation-adapter", "wrong-preparation-adapter"])("protected selector authenticates witness helper before evaluation: %s", async fault => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "synthetic-witness-selection-")));
  roots.push(root);
  const repository = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
  const selectorName = "scripts/option-b-protected-selection.mjs";
  const helperName = "scripts/freshness-counted-inventory.mjs";
  const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
  const dependencies = Object.fromEntries([selectorName, "scripts/executable-runtime-inputs.mjs", "scripts/freshness-current341-preparation-consumption.mjs",
    "scripts/freshness-exact-tuple.mjs", "scripts/catalog-maintenance-adapter-contracts.mjs", "shared/a6ScopedInventoryBinding.js",
    "shared/a6PilotInventory.js", "shared/rewardsRecordInventoryContracts.js", "shared/catalogValueHash.js", "shared/catalogEnvelopeSignature.js"]
    .map(name => [name, digest(fs.readFileSync(path.join(repository, name)))]));
  if (fault === "missing-report-binding") delete dependencies["shared/a6ScopedInventoryBinding.js"];
  if (fault === "wrong-report-binding") dependencies["shared/a6ScopedInventoryBinding.js"] = "0".repeat(64);
  const preparationDependency = fault.endsWith("consumer") ? "scripts/freshness-current341-preparation-consumption.mjs"
    : fault.endsWith("tuple") ? "scripts/freshness-exact-tuple.mjs"
      : fault.endsWith("adapter") ? "scripts/catalog-maintenance-adapter-contracts.mjs" : null;
  if (preparationDependency && fault.startsWith("missing-")) delete dependencies[preparationDependency];
  if (preparationDependency && fault.startsWith("wrong-")) dependencies[preparationDependency] = "0".repeat(64);
  if (fault !== "missing") dependencies[helperName] = fault === "wrong" ? "0".repeat(64)
    : digest(fs.readFileSync(path.join(repository, helperName)));
  const config = { Label: "synthetic-witness-selection", Disabled: true,
    ProgramArguments: [process.execPath, path.join(repository, selectorName), "--supervised", "<protected-selection-root>"],
    WorkingDirectory: repository, EnvironmentVariables: {}, ProcessType: "Background", Umask: 63 };
  const body = { type: "inactive-executable-bounded-selection", mode: "SCOPED", scheduled: false,
    config, dependencies, candidate: { rootHash: "0".repeat(64) }, manifestDigest: "0".repeat(64) };
  const selectionHash = digest(Buffer.from(JSON.stringify(body, null, 2) + "\n"));
  fs.writeFileSync(path.join(root, "selection.json"), JSON.stringify({ ...body, selectionHash }));
  fs.writeFileSync(path.join(root, "bounded-disabled.plist"), plistBytes(config));
  const code = fault.startsWith("missing") ? "IMPLEMENTATION_DEPENDENCY_NOT_PINNED"
    : fault.startsWith("wrong") ? "IMPLEMENTATION_DEPENDENCY_CHANGED" : "UNQUALIFIED_SELECTION";
  // Correct helper bytes reach the next independent guard; no fixture grants authority.
  await expect(verifyExecutableSelection(root)).rejects.toThrow(code);
});
