// Genuine existing exact TEST staging; captured authority is deliberately unauthenticated.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createExactTuple } from "./freshness-exact-tuple.mjs";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { buildDisposableContract, buildDisposableSelector } from "./disposable-governed-tuple.mjs";
import { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative, CURRENT341_TEST_BASIS } from "./test-helpers/current341-test-derivative.mjs";
import { bootstrapScopedQualification, stageScopedQualification, verifiedScopedQualification } from "./test-helpers/scoped-qualification-bootstrap.mjs";
import { writeCurrent884GeneratedSources } from "./test-helpers/current884-anchor-fixture.mjs";
import { readExecutableSelectionContext } from "./option-b-protected-selection.mjs";

const ROOT = fs.realpathSync(new URL("../", import.meta.url));
const Q = process.env.CURRENT341_TEST_EVIDENCE_ROOT;
const applicationRoot = process.env.CURRENT341_TEST_APPLICATION_ROOT, priorRuntime = process.env.CURRENT341_TEST_PRIOR_RUNTIME;
const mounted = Boolean(Q && applicationRoot && priorRuntime);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
let root, protectedRoot, authorityFile, pointerFile, authority, pointer, selector, stage, cleanupGenerated, tuple;
const restorations = [];
function replace(file, bytes) {
  const previous = fs.readFileSync(file), mode = fs.statSync(file).mode & 0o777;
  restorations.push(() => { fs.chmodSync(file, 0o600); fs.writeFileSync(file, previous); fs.chmodSync(file, mode); });
  fs.chmodSync(file, 0o600); fs.writeFileSync(file, bytes); fs.chmodSync(file, mode);
}
function tree(directory) {
  return fs.readdirSync(directory).sort().flatMap(name => {
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    return [[file, stat.mode, stat.ino, stat.nlink, stat.size, stat.mtimeMs, stat.ctimeMs,
      stat.isFile() ? hash(fs.readFileSync(file)) : null], ...(stat.isDirectory() ? tree(file) : [])];
  });
}
function writePointer(changedAuthority = authority, changes = {}) {
  const bytes = Buffer.from(JSON.stringify(changedAuthority));
  replace(authorityFile, bytes);
  replace(pointerFile, JSON.stringify({ ...pointer, authorityHash: hash(bytes), authorityBase64: bytes.toString("base64"), ...changes }));
}
afterEach(() => { vi.restoreAllMocks(); for (const restore of restorations.splice(0).reverse()) restore(); });
beforeAll(async () => {
  if (!mounted) return;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  fs.chmodSync(root, 0o700);
  const commit = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  tuple = createExactTuple({ applicationRoot, implementationRoot: ROOT,
    applicationCommit: CURRENT341_TEST_BASIS.commit, implementationCommit: commit });
  const seed = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  fs.writeFileSync(path.join(root, "full884-seed.jsonl"), seed, { flag: "wx", mode: 0o400 });
  fs.writeFileSync(path.join(root, "shared-acquisition-ledger.jsonl"), seed, { flag: "wx", mode: 0o600 });
  const output = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple: tuple, applicationRoot, nodeModules: path.join(ROOT, "node_modules") });
  const options = { applicationRoot, implementationRoot: ROOT, candidateRoot: path.join(output, "runtime"), exactTuple: tuple,
    basisManifestFile: path.join(Q, "current341-reconciled-c701/manifest.json"),
    basisTupleFile: path.join(Q, "current341-reconciled-c701/local-maintenance-inputs.json"),
    root, at: new Date(Date.now() - 1000).toISOString() };
  const derivative = await buildCurrent341TestDerivative(options);
  const derivativeCapability = await authenticateCurrent341TestDerivative(derivative.bytes, options);
  const generated = buildDisposableSelector({ source: path.join(ROOT, "scripts/option-b-protected-selection.mjs"),
    rootHash: derivative.manifest.testDerivation.runtimeRootHash, manifestDigest: derivative.manifest.manifestDigest,
    exactTuple: tuple, current341TestCapability: derivativeCapability });
  const contract = buildDisposableContract({ source: path.join(ROOT, "scripts/option-b-installation-contract.mjs"),
    rootHash: derivative.manifest.testDerivation.runtimeRootHash, exactTuple: tuple, manifestDigest: derivative.manifest.manifestDigest });
  cleanupGenerated = writeCurrent884GeneratedSources(generated.content, contract.content);
  for (const name of ["disposable-option-b-protected-selection.mjs", "disposable-option-b-installation-contract.mjs"]) {
    const report = JSON.parse(execFileSync("trestle", ["scan", path.join(ROOT, "scripts", name),
      "--skip-vcs-ignored=false", "--auto-excludes=false", "--output-format=json"], { encoding: "utf8" }));
    expect(report.summary.scannedFileCount).toBe(1); expect(report.summary.totalCount).toBe(0);
    expect(report.diagnostics).toEqual([]);
  }
  const manifestFile = path.join(root, "manifest.json"); fs.writeFileSync(manifestFile, derivative.bytes, { mode: 0o600 });
  const capability = await bootstrapScopedQualification({ implementationRoot: ROOT, applicationRoot, candidateRoot: options.candidateRoot,
    runtimeRootHash: derivative.manifest.testDerivation.runtimeRootHash, manifestDigest: derivative.manifest.manifestDigest,
    manifestFile, exactTuple: tuple, current341Test: { basisManifestFile: options.basisManifestFile,
      basisTupleFile: options.basisTupleFile, root, at: options.at } });
  stage = await stageScopedQualification(capability, { output: path.join(root, "inactive-stage"), priorRuntime,
    fullPlist: path.join(ROOT, "scripts/test-fixtures/qualified-full.plist") });
  ({ selector } = await verifiedScopedQualification(capability));
  protectedRoot = path.join(root, "protected-selector"); fs.mkdirSync(protectedRoot, { mode: 0o700 });
  authorityFile = path.join(root, "authority.json"); pointerFile = path.join(protectedRoot, "current.json");
  authority = { schemaVersion: 2, type: "governed-bounded-pilot-authorization", mode: "OFFLINE_QUALIFICATION",
    selectionHash: stage.selectionHash, manifestDigest: stage.manifestDigest, runtimeRootHash: stage.candidate.rootHash,
    appSnapshotCommit: stage.app.applicationSnapshotCommit };
  const bytes = Buffer.from(JSON.stringify(authority));
  pointer = { stageDirectory: stage.directory, selectionHash: stage.selectionHash, authorityFile,
    authorityHash: hash(bytes), authorityBase64: bytes.toString("base64"), previousBase64: null };
  fs.writeFileSync(authorityFile, bytes, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(pointerFile, JSON.stringify(pointer), { flag: "wx", mode: 0o600 });
}, 120000);
afterAll(() => {
  cleanupGenerated?.();
  if (!root) return;
  const unseal = directory => {
    fs.chmodSync(directory, 0o700);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) unseal(file); else if (!entry.isSymbolicLink()) fs.chmodSync(file, 0o600);
    }
  };
  unseal(root); fs.rmSync(root, { recursive: true, force: true });
});
it("exports a read-only inspector without exposing an executor parameter", () => {
  expect(typeof readExecutableSelectionContext).toBe("function");
  expect(readExecutableSelectionContext.length).toBe(1);
});
describe.runIf(mounted)("existing generated exact TEST stage and unauthenticated captured authority", () => {
  it("verifies the real stage while returning immutable captured strings and no authority or human digest", async () => {
    const before = tree(root), result = await selector.readExecutableSelectionContext(protectedRoot);
    expect(tree(root)).toEqual(before);
    expect(result).toMatchObject({ mode: "OFFLINE_QUALIFICATION", stage: { selectionHash: stage.selectionHash },
      executionAuthority: false, claimAllowed: false, launchAllowed: false, authenticatedAuthority: false, humanContextDigest: null });
    expect(result.authorityBytesBase64).toBe(Buffer.from(JSON.stringify(authority)).toString("base64"));
    expect(result.authorityBytesSha256).toBe(pointer.authorityHash);
    expect(result.pointerSha256).toBe(hash(fs.readFileSync(pointerFile)));
    expect(Object.isFrozen(result.stage.dependencies)).toBe(true);
    expect(() => { result.authority.mode = "SUPERVISED"; }).toThrow();
    console.log("READONLY_SELECTION_TEST_STAGE " + JSON.stringify({ implementationCommit: tuple.implementation.commit,
      tupleDigest: tuple.digest, stageHash: stage.selectionHash, runtimeRootHash: stage.candidate.rootHash,
      nativeVerifierRoot: stage.nativeVerifier.rootHash, mode: tuple.mode, transport: tuple.transport,
      authorityAuthenticated: false, operationalAuthorization: false, authorizedStarts: 0 }));
  }, 30000);
  it("refuses a cutover lock without creating or repairing state", async () => {
    const lock = path.join(protectedRoot, ".selection.lock"); fs.mkdirSync(lock, { mode: 0o700 });
    try { const before = tree(root); await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow("PARTIAL_CUTOVER"); expect(tree(root)).toEqual(before); }
    finally { fs.rmdirSync(lock); }
  });
  it("refuses a SUPERVISED authority outside the fixed production paths", async () => {
    writePointer({ ...authority, mode: "SUPERVISED" });
    await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow("PROTECTED_SELECTOR_SCOPE_REQUIRED");
  });
  it("refuses an arbitrary captured JSON file and an escaping OFFLINE stage", async () => {
    writePointer({ ...authority, type: "unrelated-file" });
    await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow("PROTECTED_CONTEXT_AUTHORITY_INVALID");
    for (const restore of restorations.splice(0).reverse()) restore();
    writePointer(authority, { stageDirectory: ROOT });
    await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow("QUALIFICATION_CONTEXT_ISOLATION_REQUIRED");
  });
  it("refuses wrong authority bytes and self-consistent wrong stage association", async () => {
    replace(authorityFile, JSON.stringify({ ...authority, selectionHash: "0".repeat(64) }));
    await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow("AUTHORITY_CHANGED");
    for (const restore of restorations.splice(0).reverse()) restore();
    writePointer({ ...authority, selectionHash: "0".repeat(64) });
    await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow("SELECTION_CHANGED");
  }, 30000);
  it.each(["pointer", "authority"])("refuses %s replacement during the genuine asynchronous stage verification", async kind => {
    const open = fs.openSync.bind(fs); let replaced = false;
    vi.spyOn(fs, "openSync").mockImplementation((file, ...args) => {
      const fd = open(file, ...args);
      if (!replaced && file === path.join(stage.directory, "selection.json")) {
        replaced = true;
        replace(kind === "pointer" ? pointerFile : authorityFile, kind === "pointer"
          ? JSON.stringify({ ...pointer, previousBase64: "changed" }) : JSON.stringify(authority) + "\n");
      }
      return fd;
    });
    await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow("CONTEXT_CHANGED_DURING_READ");
    expect(replaced).toBe(true);
  }, 30000);
  it("retains the actual native verifier integrity check", async () => {
    const file = path.join(stage.directory, "native-verifier/lib/host-attestation.mjs");
    replace(file, Buffer.concat([fs.readFileSync(file), Buffer.from("\n")]));
    await expect(selector.readExecutableSelectionContext(protectedRoot)).rejects.toThrow();
  }, 30000);
});
