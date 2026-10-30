// Context-owned TEST custody binding; production custody and actual identity files remain untouched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, it } from "vitest";
import { createExactTuple } from "./freshness-exact-tuple.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative, CURRENT341_TEST_BASIS } from "./test-helpers/current341-test-derivative.mjs";
import { configureCurrent341TestCandidateCustody, provisionTestReviewedCandidateCustody, resolveReviewedCandidateCustody,
  removeTestReviewedCandidateCustody } from "./native-reviewed-candidate-custody.test-adapter.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Q = process.env.CURRENT341_TEST_EVIDENCE_ROOT, applicationRoot = process.env.CURRENT341_TEST_APPLICATION_ROOT;
const priorRuntime = process.env.CURRENT341_TEST_PRIOR_RUNTIME;
const mounted = Boolean(Q && applicationRoot && priorRuntime), mountedIt = it.runIf(mounted);
let root, options, capability, configured = false, context, record, recordPath, originalRecord;
beforeAll(async () => {
  if (!mounted) return;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-"))); fs.chmodSync(root, 0o700);
  const head = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const exactTuple = createExactTuple({ applicationRoot, implementationRoot: ROOT,
    applicationCommit: CURRENT341_TEST_BASIS.commit, implementationCommit: head });
  const ledgerSeed = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  fs.writeFileSync(path.join(root, "full884-seed.jsonl"), ledgerSeed, { flag: "wx", mode: 0o400 });
  fs.writeFileSync(path.join(root, "shared-acquisition-ledger.jsonl"), ledgerSeed, { flag: "wx", mode: 0o600 });
  const candidate = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output: candidate, exactTuple, applicationRoot, nodeModules: path.join(ROOT, "node_modules") });
  options = { applicationRoot, implementationRoot: ROOT, candidateRoot: path.join(candidate, "runtime"), exactTuple,
    basisManifestFile: path.join(Q, "current341-reconciled-8dfe771b-C230", "manifest.json"),
    basisTupleFile: path.join(Q, "current341-reconciled-8dfe771b-C230", "local-maintenance-inputs.json"), root,
    at: new Date(Date.now() - 1000).toISOString() };
  const built = await buildCurrent341TestDerivative(options);
  capability = await authenticateCurrent341TestDerivative(built.bytes, options);
}, 120000);
afterAll(() => {
  if (configured) removeTestReviewedCandidateCustody();
  if (root) {
    const writable = directory => {
      fs.chmodSync(directory, 0o700);
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) writable(file);
        else if (!entry.isSymbolicLink()) fs.chmodSync(file, 0o600);
      }
    };
    writable(root); fs.rmSync(root, { recursive: true, force: true });
  }
});
function digest(record) {
  const { candidateRootHash, manifestDigest, appSnapshotCommit, implementationCommit, compilerSourceHash } = record;
  return sha256Canonical({ candidateRootHash, manifestDigest, appSnapshotCommit, implementationCommit, compilerSourceHash });
}
it.each([null, {}, { type: "current341-inactive-test-capability" }, { manifestDigest: "a".repeat(64) }])(
  "caller marker never configures TEST custody or opens a directory", marker => {
    assert.throws(() => configureCurrent341TestCandidateCustody(marker), /AUTHENTICATED_TEST_CAPABILITY_REQUIRED/);
  });
mountedIt("authentic derivative configures only its own private custody directory and exact runtime/manifest/app/compiler tuple", async () => {
  context = configureCurrent341TestCandidateCustody(capability); configured = true;
  assert.equal(context.directory, path.join(root, "current341-native-reviewed-custody"));
  assert.equal(context.operationalAuthorization, false); assert.equal(context.authorizedStarts, 0);
  record = await provisionTestReviewedCandidateCustody(options.candidateRoot);
  recordPath = path.join(context.directory, "native-reviewed-candidate.json");
  originalRecord = fs.readFileSync(recordPath);
  assert.deepEqual(resolveReviewedCandidateCustody(), record);
  assert.equal(record.manifestDigest, context.manifestDigest);
  assert.equal(record.appSnapshotCommit, CURRENT341_TEST_BASIS.commit);
  assert.equal(record.implementationCommit, options.exactTuple.implementation.commit);
  assert.equal(record.tupleDigest, digest(record));
  assert.equal(fs.statSync(context.directory).mode & 0o777, 0o700);
  assert.equal(fs.statSync(recordPath).mode & 0o777, 0o600);
  assert.match(record.compilerSourceHash, /^[a-f0-9]{64}$/);
  console.log("CURRENT341_TEST_CUSTODY " + JSON.stringify({ implementationCommit: record.implementationCommit,
    applicationCommit: record.appSnapshotCommit, candidateRootHash: record.candidateRootHash,
    manifestDigest: record.manifestDigest, tupleDigest: record.tupleDigest, compilerSourceHash: record.compilerSourceHash,
    custodyDomain: "CONTEXT_PRIVATE_TEST_ONLY", operationalAuthorization: false, authorizedStarts: 0, counted: false }));
}, 60000);
mountedIt.each(["manifest", "app", "implementation", "compiler", "candidate-hash", "candidate-path", "tuple", "extra-field"])(
  "copied self-consistent %s record refuses against its actual context", fault => {
    const changed = { ...record };
    if (fault === "manifest") changed.manifestDigest = "0".repeat(64);
    if (fault === "app") changed.appSnapshotCommit = "0".repeat(40);
    if (fault === "implementation") changed.implementationCommit = "0".repeat(40);
    if (fault === "compiler") changed.compilerSourceHash = "0".repeat(64);
    if (fault === "candidate-hash") changed.candidateRootHash = "0".repeat(64);
    if (fault === "candidate-path") changed.candidateRoot = root;
    if (fault === "extra-field") changed.authorizedStarts = 1;
    changed.tupleDigest = fault === "tuple" ? "0".repeat(64) : digest(changed);
    fs.writeFileSync(recordPath, JSON.stringify(changed) + "\n");
    try { assert.throws(() => resolveReviewedCandidateCustody(), /binding mismatch|candidate mismatch|record invalid/); }
    finally { fs.writeFileSync(recordPath, originalRecord); }
  }, 60000);
mountedIt.each(["public-mode", "hardlink", "symlink"])("custody %s alias/mode refuses before accepting a record", fault => {
  if (fault === "public-mode") fs.chmodSync(recordPath, 0o644);
  if (fault === "hardlink") fs.linkSync(recordPath, path.join(root, "alias-record"));
  if (fault === "symlink") { fs.rmSync(recordPath); fs.writeFileSync(path.join(root, "linked-record"), originalRecord, { mode: 0o600 }); fs.symlinkSync(path.join(root, "linked-record"), recordPath); }
  try { assert.throws(() => resolveReviewedCandidateCustody(), /protected review record required|review record symlink/); }
  finally {
    if (fault === "public-mode") fs.chmodSync(recordPath, 0o600);
    if (fault === "hardlink") fs.rmSync(path.join(root, "alias-record"));
    if (fault === "symlink") { fs.rmSync(recordPath); fs.writeFileSync(recordPath, originalRecord, { mode: 0o600 }); fs.rmSync(path.join(root, "linked-record")); }
  }
});
mountedIt("configured context rejects caller patch/candidate substitution or rebinding before overwriting records", async () => {
  for (const patch of [{ manifestDigest: "0".repeat(64) }, { candidateRootHash: "0".repeat(64) }, { unknown: true }]) {
    await assert.rejects(provisionTestReviewedCandidateCustody(options.candidateRoot, patch), /overrides refused/);
  }
  await assert.rejects(provisionTestReviewedCandidateCustody(root), /candidate mismatch/);
  assert.throws(() => configureCurrent341TestCandidateCustody(capability), /already configured/);
  assert.deepEqual(fs.readFileSync(recordPath), originalRecord);
  assert.equal(fs.existsSync(path.join(root, "shared-acquisition-ledger.jsonl.grant-lapses.jsonl")), false);
}, 60000);
