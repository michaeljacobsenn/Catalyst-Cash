// Local qualification bindings only. Hashes and static status never confer authority.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { sha256Canonical, sha256Bytes } from "./catalog-maintenance-adapter-contracts.mjs";

export const EXACT_GENERATED_INPUTS = Object.freeze([
  "scripts/disposable-option-b-installation-contract.mjs",
  "scripts/disposable-option-b-protected-selection.mjs",
  "scripts/disposable-mismatch-selector.mjs",
]);
const GENERATED = new Set(EXACT_GENERATED_INPUTS);
const REQUIRED = [
  "scripts/freshness-local-maintenance.mjs", "scripts/freshness-calendar-owner.mjs",
  "scripts/freshness-maintenance-transfer.mjs", "scripts/freshness-notification-outbox.mjs",
  "scripts/freshness-state-locks.mjs", "scripts/freshness-budget-ledger.mjs",
  "scripts/freshness-incident-completion.mjs", "scripts/freshness-repair-packet.mjs",
  "scripts/freshness-exact-tuple.mjs", "scripts/freshness-maintenance-bridge.mjs",
  "scripts/freshness-counted-inventory.mjs", "scripts/freshness-current341-preparation-consumption.mjs",
  "scripts/run-bounded-governed-tests.mjs", "scripts/disposable-governed-tuple.mjs", "scripts/executable-runtime-inputs.mjs",
  "scripts/option-b-protected-selection.mjs", "scripts/option-b-installation-contract.mjs",
  "scripts/native-reviewed-candidate-custody.mjs", "scripts/catalog-maintenance-adapter-contracts.mjs",
  "scripts/prepare-freshness-runtime.mjs", "scripts/runtime-patches/diagnostic-bounds.patch",
  "scripts/runtime-patches/diagnostic-bounds.pins.json", "scripts/runtime-patches/bounded-pilot.patch",
  "scripts/runtime-patches/bounded-executable.patch", "package.json", "package-lock.json",
  "shared/a6PilotScopes.js", "shared/a6PilotInventory.js", "shared/rewardsRecordInventoryContracts.js",
  "shared/a6ScopedInventoryBinding.js", "shared/catalogValueHash.js", "shared/catalogEnvelopeSignature.js",
];
function fail(code) { throw new Error(`exact tuple: ${code}`); }
// Git configuration is outside the sealed source tree; parent authentication must not execute its hooks.
function git(root, args) {
  const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME, LANG: "C", LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1",
    GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", GIT_NO_REPLACE_OBJECTS: "1" };
  return execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd: root, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).trim();
}
function filesAt(root, commit) {
  const entries = git(root, ["ls-tree", "-rz", "--full-tree", commit]).split("\0").filter(Boolean);
  return Object.fromEntries(entries.map((entry) => {
    const [header, name] = entry.split("\t");
    const [mode, type, object] = header.split(" ");
    if (type !== "blob" || !["100644", "100755"].includes(mode) || !name || path.isAbsolute(name) || name.split("/").includes("..")) fail("UNSUPPORTED_INPUT");
    return [name, { mode, object }];
  }));
}
export function captureExactInputs(root, commit, { generated = false } = {}) {
  if (!/^[a-f0-9]{40}$/.test(commit) || fs.realpathSync(root) !== path.resolve(root) || git(root, ["rev-parse", "HEAD"]) !== commit) fail("EXACT_COMMIT_REQUIRED");
  // Index comparison reads stored objects only; worktree diff can execute unsealed clean/process filters.
  if (git(root, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "HEAD", "--name-only"])) fail("TRACKED_INPUT_DRIFT");
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
  if (untracked.some((name) => !generated || !GENERATED.has(name))) fail("UNTRACKED_INPUT");
  const tree = filesAt(root, commit);
  const files = Object.fromEntries(Object.entries(tree).map(([name, { mode, object }]) => {
    const file = path.join(root, name), stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) fail("TRACKED_INPUT_DRIFT");
    if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) fail("UNSAFE_INPUT");
    if (Boolean(stat.mode & 0o100) !== (mode === "100755")) fail("TRACKED_INPUT_DRIFT");
    const bytes = fs.readFileSync(file);
    const blob = crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (blob !== object) fail("TRACKED_INPUT_DRIFT");
    return [name, { mode, sha256: sha256Bytes(bytes) }];
  }));
  const body = { commit, tree: git(root, ["rev-parse", `${commit}^{tree}`]), files };
  return { ...body, digest: sha256Canonical(body) };
}
export function verifyExactInputs(root, binding, options) {
  if (!binding || sha256Canonical(captureExactInputs(root, binding.commit, options)) !== sha256Canonical(binding)) fail("INPUT_CLOSURE_MISMATCH");
}
export function verifyExactLauncher(root, commit) {
  const binding = captureExactInputs(root, commit);
  for (const name of REQUIRED) if (!binding.files[name]) fail("REQUIRED_INPUT_OMITTED");
  return binding;
}
export function createExactTuple({ applicationRoot, implementationRoot, applicationCommit, implementationCommit }) {
  const application = captureExactInputs(applicationRoot, applicationCommit);
  const implementation = captureExactInputs(implementationRoot, implementationCommit);
  for (const name of REQUIRED) if (!implementation.files[name]) fail("REQUIRED_INPUT_OMITTED");
  const body = { schemaVersion: 1, mode: "LOCAL_SYNTHETIC_PREP", enabled: false, transport: "SYNTHETIC_ONLY", runtimeAI: 0, application, implementation };
  return { ...body, digest: sha256Canonical(body) };
}
// The bounded CLI has a 1,000-key JSON limit. Keep complete inventories in the
// sealed runtime artifact, not inline in the bounded manifest.
export function exactTupleReference(tuple) {
  return { schemaVersion: 1, type: "sealed-local-maintenance-input-reference", digest: tuple.digest,
    application: { commit: tuple.application.commit, digest: tuple.application.digest },
    implementation: { commit: tuple.implementation.commit, digest: tuple.implementation.digest },
    mode: tuple.mode, enabled: tuple.enabled, transport: tuple.transport, runtimeAI: tuple.runtimeAI };
}
export function resolveExactTuple(tuple, runtimeRoot) {
  if (tuple?.type !== "sealed-local-maintenance-input-reference") return tuple;
  if (!runtimeRoot) fail("SEALED_INPUT_ARTIFACT_REQUIRED");
  const file = path.join(runtimeRoot, "lib/local-maintenance-inputs.json");
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) fail("UNSAFE_INPUT_ARTIFACT");
  const retained = JSON.parse(fs.readFileSync(file, "utf8"));
  if (sha256Canonical(exactTupleReference(retained)) !== sha256Canonical(tuple)) fail("RUNTIME_INPUT_REFERENCE_MISMATCH");
  return retained;
}
export function verifyExactTuple({ tuple, applicationRoot, implementationRoot, runtimeRoot }) {
  tuple = resolveExactTuple(tuple, runtimeRoot);
  const { digest, ...body } = tuple ?? {};
  if (digest !== sha256Canonical(body) || body.schemaVersion !== 1 || body.mode !== "LOCAL_SYNTHETIC_PREP" || body.enabled !== false || body.transport !== "SYNTHETIC_ONLY" || body.runtimeAI !== 0) fail("INVALID_PREP_CONTRACT");
  for (const name of REQUIRED) if (!body.implementation?.files?.[name]) fail("REQUIRED_INPUT_OMITTED");
  verifyExactInputs(applicationRoot, body.application);
  verifyExactInputs(implementationRoot, body.implementation, { generated: true });
  if (runtimeRoot) {
    const retained = JSON.parse(fs.readFileSync(path.join(runtimeRoot, "lib/local-maintenance-inputs.json"), "utf8"));
    if (sha256Canonical(retained) !== sha256Canonical(tuple)) fail("RUNTIME_INPUT_CLOSURE_MISMATCH");
  }
  return { digest, applicationCommit: body.application.commit, implementationCommit: body.implementation.commit, enabled: false, authority: "NONE" };
}

// Reuse installed test dependencies without installation or an untracked root symlink. The pinned
// HTML parser closure (S3b), when the implementation carries one, is written as real files, each
// checked against its pin, instead of linked: the interpreter loads its parser only from the
// nearest node_modules by real path, which a link into another install would leave.
const PARSER_CLOSURE = "scripts/runtime-patches/source-visible-html.closure.json";
export function linkExistingTestDependencies(sourceRoot, implementationRoot) {
  const source = path.join(sourceRoot, "node_modules");
  const destination = path.join(implementationRoot, "node_modules");
  if (!fs.statSync(source).isDirectory() || fs.existsSync(destination)) fail("TEST_DEPENDENCY_DIRECTORY_REQUIRED");
  const closureFile = path.join(implementationRoot, PARSER_CLOSURE);
  const closure = fs.existsSync(closureFile) ? JSON.parse(fs.readFileSync(closureFile, "utf8")) : { packages: [], files: [] };
  const copied = new Set(closure.packages.map(({ name }) => name));
  fs.mkdirSync(destination, { mode: 0o700 });
  for (const name of fs.readdirSync(source)) {
    if (!copied.has(name)) fs.symlinkSync(path.join(source, name), path.join(destination, name));
  }
  for (const file of closure.files) {
    const from = path.join(source, file.path);
    if (!fs.existsSync(from)) fail("TEST_DEPENDENCY_CLOSURE_MISSING");
    const bytes = fs.readFileSync(from);
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== file.sha256) fail("TEST_DEPENDENCY_CLOSURE_MISMATCH");
    fs.mkdirSync(path.dirname(path.join(destination, file.path)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(destination, file.path), bytes, { flag: "wx", mode: 0o600 });
  }
}
