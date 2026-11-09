import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { current341TestDerivativeBinding } from "./test-helpers/current341-test-derivative.mjs";
import { verifyExactTuple } from "./freshness-exact-tuple.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECORD_NAME = "native-reviewed-candidate.json";
const TEST_DIRECTORY = path.join(fs.realpathSync(os.tmpdir()), `catalystcash-native-reviewed-candidate-test-${process.getuid()}`);
let current341Context = null;
const testDirectory = () => current341Context?.directory ?? TEST_DIRECTORY;
const VERIFIER_SHA256 = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
/** Only a complete reconstructed TEST derivative capability can configure context-owned fixture custody. */
export function configureCurrent341TestCandidateCustody(capability) {
  if (current341Context) fail("TEST custody context already configured");
  const binding = current341TestDerivativeBinding(capability), { options } = binding;
  if (options.implementationRoot !== ROOT || fs.realpathSync(options.root) !== options.root
    || !path.basename(options.root).startsWith("bounded-offline-current884-")
    || !options.root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || protectedDirectory(options.root) !== options.root) fail("TEST custody context refused");
  verifyExactTuple({ tuple: options.exactTuple, applicationRoot: options.applicationRoot,
    implementationRoot: ROOT, runtimeRoot: options.candidateRoot });
  current341Context = { capability, directory: path.join(options.root, "current341-native-reviewed-custody") };
  return Object.freeze({ type: "configured-current341-TEST-custody", directory: current341Context.directory,
    manifestDigest: binding.manifestDigest, operationalAuthorization: false, authorizedStarts: 0, counted: false });
}
function current341Binding() {
  const binding = current341TestDerivativeBinding(current341Context.capability), { options } = binding;
  if (Date.now() >= Date.parse(options.at) + 3_600_000) fail("TEST custody context expired");
  verifyExactTuple({ tuple: options.exactTuple, applicationRoot: options.applicationRoot,
    implementationRoot: ROOT, runtimeRoot: options.candidateRoot });
  return { ...binding, options };
}

function fail(code) { throw new TypeError("native reviewed candidate custody: " + code); }
function hash(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }
function protectedDirectory(directory) {
  const absolute = path.resolve(directory);
  if (fs.realpathSync(absolute) !== absolute || !fs.lstatSync(absolute).isDirectory()) fail("unsafe custody directory");
  const stat = fs.statSync(absolute);
  if (stat.uid !== process.getuid() || (stat.mode & 0o077)) fail("protected custody directory required");
  return absolute;
}
function readProtectedRecord(file) {
  const absolute = path.resolve(file);
  if (fs.realpathSync(absolute) !== absolute) fail("review record symlink");
  const fd = fs.openSync(absolute, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) || stat.size > 16 * 1024) fail("protected review record required");
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
function sourceHash() {
  return sha256Canonical({
    "scripts/rewards-native-record-consumer-compiler.mjs": hash(fs.readFileSync(path.join(ROOT, "scripts/rewards-native-record-consumer-compiler.mjs"))),
    "scripts/native-reviewed-candidate-custody.mjs": hash(fs.readFileSync(path.join(ROOT, "scripts/native-reviewed-candidate-custody.mjs"))),
  });
}
function currentBinding() {
  if (current341Context) {
    const binding = current341Binding();
    return { manifestDigest: binding.manifestDigest, appSnapshotCommit: binding.options.exactTuple.application.commit,
      implementationCommit: binding.options.exactTuple.implementation.commit, compilerSourceHash: sourceHash() };
  }
  const manifestPath = process.env.OPTION_B_MANIFEST || path.join(ROOT, "catalog/option-b-pilot-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  return { manifestDigest: manifest.manifestDigest, appSnapshotCommit: manifest.applicationSnapshotCommit,
    implementationCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(), compilerSourceHash: sourceHash() };
}
function tuple(record) {
  const { candidateRootHash, manifestDigest, appSnapshotCommit, implementationCommit, compilerSourceHash } = record;
  return sha256Canonical({ candidateRootHash, manifestDigest, appSnapshotCommit, implementationCommit, compilerSourceHash });
}
function validRecord(record) {
  const fields = ["appSnapshotCommit", "candidateRoot", "candidateRootHash", "compilerSourceHash", "implementationCommit", "manifestDigest", "status", "tupleDigest", "type"];
  if (!record || typeof record !== "object" || Array.isArray(record) || Object.keys(record).sort().join("|") !== fields.join("|")
    || record.type !== "native-reviewed-candidate-custody-v1" || record.status !== "INACTIVE"
    || !/^[a-f0-9]{64}$/.test(record.candidateRootHash) || !/^[a-f0-9]{64}$/.test(record.compilerSourceHash)
    || !/^[a-f0-9]{64}$/.test(record.manifestDigest) || !/^[a-f0-9]{64}$/.test(record.tupleDigest)
    || !/^[a-f0-9]{40}$/.test(record.appSnapshotCommit) || !/^[a-f0-9]{40}$/.test(record.implementationCommit)) fail("review record invalid");
  const root = path.resolve(record.candidateRoot);
  if (root !== record.candidateRoot || !fs.existsSync(root) || fs.realpathSync(root) !== root || !fs.lstatSync(root).isDirectory()) fail("review candidate root invalid");
  const binding = currentBinding();
  if (record.manifestDigest !== binding.manifestDigest || record.appSnapshotCommit !== binding.appSnapshotCommit
    || record.implementationCommit !== binding.implementationCommit || record.compilerSourceHash !== binding.compilerSourceHash
    || record.tupleDigest !== tuple(record)) fail("review record binding mismatch");
  if (current341Context) {
    const current = current341Binding();
    if (root !== current.options.candidateRoot || record.candidateRootHash !== current.runtimeRootHash) fail("TEST custody candidate mismatch");
  }
  return Object.freeze({ ...record, candidateRoot: root });
}
export function resolveReviewedCandidateCustody() {
  return validRecord(JSON.parse(readProtectedRecord(path.join(protectedDirectory(testDirectory()), RECORD_NAME))));
}
export async function provisionTestReviewedCandidateCustody(candidateRoot, recordPatch = {}) {
  if (!recordPatch || typeof recordPatch !== "object" || Array.isArray(recordPatch)) fail("test custody record invalid");
  if (current341Context && Object.keys(recordPatch).length) fail("TEST custody record overrides refused");
  const expected = current341Context ? current341Binding() : null;
  if (expected && candidateRoot !== expected.options.candidateRoot) fail("TEST custody candidate mismatch");
  const directory = testDirectory();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); protectedDirectory(directory);
  const root = path.resolve(candidateRoot);
  if (fs.realpathSync(root) !== root || !fs.lstatSync(root).isDirectory()) fail("test candidate root invalid");
  const verifier = fs.readFileSync(path.join(root, "lib/runtime-package-integrity.mjs"));
  if (current341Context && hash(verifier) !== VERIFIER_SHA256) fail("TEST custody verifier mismatch");
  const api = await import(`data:text/javascript;base64,${verifier.toString("base64")}`);
  const record = { type: "native-reviewed-candidate-custody-v1", status: "INACTIVE", candidateRoot: root,
    candidateRootHash: api.verifyRuntimePackageIntegrity({ root }).rootHash, ...currentBinding(), ...recordPatch };
  record.tupleDigest = recordPatch.tupleDigest ?? tuple(record);
  if (expected && record.candidateRootHash !== expected.runtimeRootHash) fail("TEST custody runtime mismatch");
  const file = path.join(directory, RECORD_NAME);
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, JSON.stringify(record) + "\n", { mode: 0o600 });
  return Object.freeze({ ...record });
}
export function removeTestReviewedCandidateCustody() {
  const directory = testDirectory();
  if (current341Context) protectedDirectory(path.dirname(directory));
  fs.rmSync(directory, { recursive: true, force: true }); current341Context = null;
}
