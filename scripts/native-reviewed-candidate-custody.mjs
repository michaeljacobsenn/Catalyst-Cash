import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECORD_NAME = "native-reviewed-candidate.json";
function accountHome() {
  try {
    const home = os.userInfo().homedir;
    if (typeof home !== "string" || !path.isAbsolute(home)) fail("account home lookup required");
    return home;
  } catch { fail("account home lookup required"); }
}
const PRODUCTION_DIRECTORY = path.join(accountHome(), ".config", "catalystcash", "catalog-control-v19-identities");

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
// The committed pilot manifest the record names: the approved scope manifest (at HEAD) whose digest is the record's.
// A digest that no scope manifest carries binds against the canonical manifest, and so refuses.
export function custodyScopeManifest(manifestDigest) {
  const manifests = Object.values(A6_PILOT_SCOPES).map((scope) => path.join(ROOT, scope.manifestFile)).filter((file) => fs.existsSync(file))
    .map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  return manifests.find((manifest) => manifest.manifestDigest === manifestDigest)
    ?? JSON.parse(fs.readFileSync(path.join(ROOT, A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.manifestFile), "utf8"));
}
function currentBinding(manifestDigest) {
  const manifest = custodyScopeManifest(manifestDigest);
  const implementationCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  return { manifestDigest: manifest.manifestDigest, appSnapshotCommit: manifest.applicationSnapshotCommit, implementationCommit, compilerSourceHash: sourceHash() };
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
  const binding = currentBinding(record.manifestDigest);
  if (record.manifestDigest !== binding.manifestDigest || record.appSnapshotCommit !== binding.appSnapshotCommit
    || record.implementationCommit !== binding.implementationCommit || record.compilerSourceHash !== binding.compilerSourceHash
    || record.tupleDigest !== tuple(record)) fail("review record binding mismatch");
  return Object.freeze({ ...record, candidateRoot: root });
}
export function reviewedCandidateCustodyRecordPath() { return path.join(PRODUCTION_DIRECTORY, RECORD_NAME); }
export function resolveReviewedCandidateCustody() {
  protectedDirectory(PRODUCTION_DIRECTORY);
  return validRecord(JSON.parse(readProtectedRecord(reviewedCandidateCustodyRecordPath())));
}
