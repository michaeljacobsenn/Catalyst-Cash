#!/usr/bin/env node

import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";
import { buildV6CandidatePartition, validateV6CandidatePartition } from "./rewards-semantic-evidence-v6-candidate.mjs";
import { loadPinnedParentInputs, validatePinnedParentSnapshot } from "./rewards-semantic-evidence-v6-provenance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QA_ROOT = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/rewards-semantic-evidence-v6-stage1-20260916";
const ALLOWED_OUTPUT_NAME = "corrected-v6-partition-r3";
const REJECTED_PROTOTYPE_NAME = "rewards-semantic-evidence-v6-candidate.json";
const REJECTED_PROTOTYPE_SHA256 = "cd5f049b84e6ef74f09609d6ff7023146728e30e42c0e9950c4199112b2bc221";
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const NO_NETWORK_SANDBOX_PROFILE = "(version 1) (allow default) (deny network*)";
const NODE_BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/, "")));
const RUNTIME_PACKAGE_FILE = /\.(?:cjs|css|js|json|mjs|node)$/;
const EXECUTION_CLOSURE_PATHS = Object.freeze([
  "scripts/acquisition-grant-ledger.mjs",
  "scripts/acquisition-approved-extension.mjs",
  "scripts/catalog-rewards-evidence-audit.mjs",
  "scripts/catalog-rewards-evidence-security.mjs",
  "scripts/rewards-semantic-evidence-v6-candidate.mjs",
  "scripts/rewards-semantic-evidence-v6-derivation.mjs",
  "scripts/rewards-semantic-evidence-v6-historical-worker.mjs",
  "scripts/rewards-semantic-evidence-v6-provenance.mjs",
  "package.json",
  "package-lock.json",
]);

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function readRegularBytes(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) fail("V6_PARENT_FILE_NOT_REGULAR: " + file);
  return fs.readFileSync(file);
}

function executionClosure(root) {
  return {
    files: Object.fromEntries(EXECUTION_CLOSURE_PATHS.map((relative) => [relative, sha256(readRegularBytes(path.join(root, relative)))])),
    runtime: runtimeIdentity(root),
  };
}

function resolveInstalledPackage(root, issuer, name) {
  for (let cursor = issuer; path.relative(root, cursor) === "" || !path.relative(root, cursor).startsWith(".." + path.sep); cursor = path.dirname(cursor)) {
    const candidate = path.join(cursor, "node_modules", name);
    if (fs.existsSync(candidate)) return candidate;
    if (cursor === root) break;
  }
  fail("V6_RUNTIME_DEPENDENCY_MISSING: " + name);
}

function resolvedPackageEntry(directory, name) {
  try {
    return createRequire(path.join(directory, "package.json")).resolve(name);
  } catch {
    fail("V6_RUNTIME_DEPENDENCY_ENTRY_MISSING: " + name);
  }
}

export function installedPackageFileInventory(directory) {
  const root = path.resolve(directory); const rootStat = fs.lstatSync(root); const files = [];
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail("V6_RUNTIME_PACKAGE_SYMLINK_REFUSED: " + root);
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = path.join(current, entry.name); const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) fail("V6_RUNTIME_PACKAGE_SYMLINK_REFUSED: " + absolute);
      if (stat.isDirectory()) { if (entry.name !== "node_modules") visit(absolute); continue; }
      if (stat.isFile() && RUNTIME_PACKAGE_FILE.test(entry.name)) files.push({ relative: path.relative(root, absolute), sha256: sha256(fs.readFileSync(absolute)) });
    }
  }
  visit(root);
  if (!files.some((file) => file.relative === "package.json")) fail("V6_RUNTIME_PACKAGE_MANIFEST_MISSING: " + root);
  return files;
}

function runtimeIdentity(root) {
  const lock = JSON.parse(readRegularBytes(path.join(root, "package-lock.json")).toString("utf8")); const records = []; const nodeCoreDependencies = new Set(); const seen = new Set();
  function visit(directory) {
    const packageBytes = readRegularBytes(path.join(directory, "package.json")); const packageJson = JSON.parse(packageBytes.toString("utf8")); const relative = path.relative(root, directory);
    if (seen.has(relative)) return; if (seen.size >= 64) fail("V6_RUNTIME_DEPENDENCY_INVENTORY_EXCEEDED"); seen.add(relative);
    const entry = resolvedPackageEntry(directory, packageJson.name); const entryRelative = path.relative(directory, entry); const lockRecord = lock.packages?.[relative];
    if (!lockRecord?.integrity) fail("V6_RUNTIME_DEPENDENCY_INTEGRITY_MISSING: " + relative);
    const executableFiles = installedPackageFileInventory(directory);
    if (!executableFiles.some((file) => file.relative === entryRelative)) fail("V6_RUNTIME_DEPENDENCY_ENTRY_UNINVENTORIED: " + relative);
    records.push({ name: packageJson.name, version: packageJson.version, relative, packageJsonSha256: sha256(packageBytes), entryRelative, entrySha256: sha256(readRegularBytes(entry)), integrity: lockRecord.integrity, executableFiles, executableFilesHash: sha256(JSON.stringify(executableFiles)) });
    for (const name of Object.keys(packageJson.dependencies || {}).sort()) {
      if (NODE_BUILTINS.has(name.replace(/^node:/, ""))) { nodeCoreDependencies.add(name.replace(/^node:/, "")); continue; }
      visit(resolveInstalledPackage(root, directory, name));
    }
  }
  visit(path.join(root, "node_modules", "jsdom")); records.sort((left, right) => left.relative.localeCompare(right.relative));
  return { node: { executable: fs.realpathSync(process.execPath), executableSha256: sha256(readRegularBytes(fs.realpathSync(process.execPath))), version: process.version, platform: process.platform, arch: process.arch, coreDependencies: [...nodeCoreDependencies].sort() }, packageLockSha256: sha256(readRegularBytes(path.join(root, "package-lock.json"))), jsdomDependencyInventory: records, jsdomDependencyInventoryHash: sha256(JSON.stringify(records)), networkSandbox: { launcherSha256: sha256(readRegularBytes(SANDBOX_EXEC)), profileSha256: sha256(NO_NETWORK_SANDBOX_PROFILE), required: true } };
}

function requireBehavioralNetworkSandbox() {
  const probe = "const net=require('node:net'),server=net.createServer();server.once('error',error=>process.exit(['EACCES','EAFNOSUPPORT','EHOSTUNREACH','ENETUNREACH','EPERM'].includes(error.code)?0:3));server.listen({host:'127.0.0.1',port:0},()=>process.exit(2));setTimeout(()=>process.exit(4),1000);";
  try { execFileSync(process.execPath, ["-e", probe], { encoding: "utf8", stdio: ["ignore", "ignore", "ignore"] }); } catch { fail("V6_NETWORK_SANDBOX_QUALIFICATION_REQUIRED"); }
}

function historicalWorkerCommand() {
  const workerArgs = ["--experimental-vm-modules", "scripts/rewards-semantic-evidence-v6-historical-worker.mjs", "--stdin-snapshot"];
  if (process.platform !== "darwin" || !fs.existsSync(SANDBOX_EXEC)) fail("V6_NO_NETWORK_SANDBOX_UNAVAILABLE");
  // The CLI has already entered the native sandbox. macOS refuses a second
  // sandbox_apply; authenticate inherited denial before using its child process.
  // A caller-supplied marker cannot substitute for the behavioral proof.
  if (process.env.V6_CLI_NETWORK_SANDBOX === "macos-sandbox-exec-deny-network") {
    requireBehavioralNetworkSandbox();
    return { file: process.execPath, args: workerArgs, sandboxed: true };
  }
  return { file: SANDBOX_EXEC, args: ["-p", NO_NETWORK_SANDBOX_PROFILE, process.execPath, ...workerArgs], sandboxed: true };
}

function historicalResult(root, artifactBytes, catalogBytes) {
  const input = JSON.stringify({
    artifactBase64: artifactBytes.toString("base64"), artifactSha256: sha256(artifactBytes),
    catalogBase64: catalogBytes.toString("base64"), catalogSha256: sha256(catalogBytes),
  });
  const command = historicalWorkerCommand();
  const output = execFileSync(command.file, command.args, {
    cwd: root, encoding: "utf8", input, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HISTORICAL_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" }, stdio: ["pipe", "pipe", "pipe"],
  });
  const value = JSON.parse(output);
  if (!Array.isArray(value.targets) || !value.evaluations || !value.parentProfile?.closure
    || value.parentProfile.inputDigests?.artifactSha256 !== sha256(artifactBytes)
    || value.parentProfile.inputDigests?.catalogSha256 !== sha256(catalogBytes)
    || value.parentProfile.hostImportPolicy?.osLevelNetworkSandbox !== true) fail("V6_HISTORICAL_WORKER_OUTPUT_INVALID");
  return { profile: value.parentProfile, targets: new Map(value.targets.map((target) => [target.cardName, target])), evaluations: new Map(Object.entries(value.evaluations)) };
}

export function stage1Preservation() {
  const prototypePath = process.env.CC_V6_REJECTED_PROTOTYPE || path.join(QA_ROOT, REJECTED_PROTOTYPE_NAME); const bytes = readRegularBytes(prototypePath);
  if (sha256(bytes) !== REJECTED_PROTOTYPE_SHA256) fail("V6_REJECTED_PROTOTYPE_PRESERVATION_INVALID");
  return { rejectedPrototype: { path: prototypePath, sha256: REJECTED_PROTOTYPE_SHA256, byteLength: bytes.length } };
}

function loadValidatedV6CandidateInputs({ root = ROOT } = {}) {
  const inputs = loadPinnedParentInputs(root);
  const artifactBytes = readRegularBytes(path.join(root, "catalog/evidence/rewards-evidence-observations.json"));
  const artifact = JSON.parse(artifactBytes.toString("utf8"));
  const catalogBytes = readRegularBytes(path.join(root, "public/data/catalog.json"));
  if (JSON.stringify(inputs.catalog) !== JSON.stringify(JSON.parse(catalogBytes.toString("utf8")))) fail("V6_PARENT_INPUT_OBJECT_BYTES_MISMATCH");
  const historical = historicalResult(root, artifactBytes, catalogBytes);
  const parent = validatePinnedParentSnapshot({ artifact, artifactBytes, ...inputs, historicalTargets: [...historical.targets.values()] });
  const captures = new Map(artifact.observations.filter((observation) => observation.evidenceCapture)
    .map((observation) => [observation.cardName, decodeNormalizedEvidenceCapture(observation.evidenceCapture)]));
  return { artifact, targets: parent.targets, observations: parent.observations, captures, historical, executionClosure: executionClosure(root), stage1Preservation: stage1Preservation() };
}

export function buildV6CandidateFromRetainedState({ root = ROOT } = {}) { return buildV6CandidatePartition(loadValidatedV6CandidateInputs({ root })); }

export function validateV6CandidatePartitionFromTrustedState({ manifest, documents, root = ROOT }) {
  return validateV6CandidatePartition({ manifest, documents, inputs: loadValidatedV6CandidateInputs({ root }) });
}

function canonicalExistingDirectory(directory) {
  const resolved = path.resolve(directory); const stat = fs.lstatSync(resolved);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(resolved) !== resolved) fail("V6_OUTPUT_CANONICAL_BASE_INVALID");
  return resolved;
}

function checkedOutputRoot(output, trustedBase = null) {
  const resolved = path.resolve(output);
  // Repository output is forbidden independently of any external QA directory.
  if (resolved === ROOT || resolved.startsWith(ROOT + path.sep)) fail("V6_OUTPUT_ROOT_UNSAFE_OR_EXISTS");
  const base = canonicalExistingDirectory(trustedBase || QA_ROOT); const expected = path.join(base, ALLOWED_OUTPUT_NAME);
  if (resolved !== expected || fs.existsSync(resolved)) fail("V6_OUTPUT_ROOT_UNSAFE_OR_EXISTS");
  return resolved;
}

function plannedOutputFiles(root, partition) {
  const candidates = [...partition.files, { relative: "manifest.json", content: JSON.stringify(partition.manifest, null, 2) + "\n" }];
  const seen = new Set();
  for (const file of candidates) {
    if (!/^shards\/\d{4}\.json$/.test(file.relative) && file.relative !== "manifest.json") fail("V6_OUTPUT_RELATIVE_PATH_INVALID");
    const target = path.resolve(root, file.relative);
    const relative = path.relative(root, target);
    if (!relative || relative.startsWith(".." + path.sep) || path.isAbsolute(relative) || seen.has(relative)) fail("V6_OUTPUT_RELATIVE_PATH_INVALID");
    seen.add(relative);
  }
  return candidates;
}

export function writeV6CandidatePartition({ output, partition, trustedBase = null }) {
  const root = checkedOutputRoot(output, trustedBase);
  const planned = plannedOutputFiles(root, partition);
  if (!trustedBase) requireBehavioralNetworkSandbox();
  const documents = new Map(partition.files.map((file) => [file.relative, JSON.parse(file.content)]));
  validateV6CandidatePartitionFromTrustedState({ manifest: partition.manifest, documents });
  fs.mkdirSync(root, { mode: 0o700 });
  try {
    fs.mkdirSync(path.join(root, "shards"), { mode: 0o700 });
    if (fs.lstatSync(path.join(root, "shards")).isSymbolicLink()) fail("V6_OUTPUT_PARENT_UNSAFE");
    for (const file of planned) fs.writeFileSync(path.join(root, file.relative), file.content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    return { root, manifestSha256: sha256(planned.at(-1).content), shardCount: partition.files.length, rowCount: Object.keys(partition.manifest.rowHashIndex).length };
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function parseArgs(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === "--print-manifest")) return { write: false, output: null };
  if (args.length === 2 && args[0] === "--write" && !args[1].startsWith("--")) return { write: true, output: args[1] };
  fail("V6_USAGE_INVALID");
}

function forwardReadable(stream, destination) {
  return new Promise((resolve, reject) => {
    stream.on("data", (chunk) => {
      if (!destination.write(chunk)) {
        stream.pause();
        destination.once("drain", () => stream.resume());
      }
    });
    stream.once("end", resolve);
    stream.once("error", reject);
  });
}

async function runCli() {
  if (process.env.V6_CLI_NETWORK_SANDBOX !== "macos-sandbox-exec-deny-network") {
    if (process.platform !== "darwin" || !fs.existsSync(SANDBOX_EXEC)) fail("V6_NO_NETWORK_SANDBOX_UNAVAILABLE");
    const child = spawn(SANDBOX_EXEC, ["-p", NO_NETWORK_SANDBOX_PROFILE, process.execPath, process.argv[1], ...process.argv.slice(2)], {
      cwd: ROOT, env: { PATH: process.env.PATH, V6_CLI_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network",
        ...(process.env.CC_V6_REJECTED_PROTOTYPE ? { CC_V6_REJECTED_PROTOTYPE: process.env.CC_V6_REJECTED_PROTOTYPE } : {}) }, stdio: ["ignore", "pipe", "pipe"],
    });
    const [status] = await Promise.all([
      once(child, "close").then(([code]) => code),
      forwardReadable(child.stdout, process.stdout),
      forwardReadable(child.stderr, process.stderr),
    ]);
    process.exitCode = status ?? 1;
    return;
  }
  const { write, output } = parseArgs(process.argv.slice(2));
  requireBehavioralNetworkSandbox();
  const partition = buildV6CandidateFromRetainedState();
  if (write) process.stdout.write(JSON.stringify(writeV6CandidatePartition({ output, partition })) + "\n");
  else process.stdout.write(JSON.stringify(partition.manifest, null, 2) + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runCli();
