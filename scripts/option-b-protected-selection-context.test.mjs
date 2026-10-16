// Genuine existing exact TEST staging; captured authority is deliberately unauthenticated.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createExactTuple, linkExistingTestDependencies } from "./freshness-exact-tuple.mjs";
import { pathToFileURL } from "node:url";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { buildDisposableContract, buildDisposableSelector, deriveDisposableManifest, verifyReviewedCandidate } from "./disposable-governed-tuple.mjs";
import { writeCurrent884GeneratedSources } from "./test-helpers/current884-anchor-fixture.mjs";
import { readExecutableSelectionContext } from "./option-b-protected-selection.mjs";

const ROOT = fs.realpathSync(new URL("../", import.meta.url));
const priorRuntime = process.env.CURRENT341_TEST_PRIOR_RUNTIME;
const mounted = Boolean(priorRuntime);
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
    // Existing frozen-app verification runs git status; its transient index.lock changes only .git directory times.
    const gitDirectory = stat.isDirectory() && name === ".git";
    return [[file, stat.mode, stat.ino, stat.nlink, stat.size, gitDirectory ? null : stat.mtimeMs, gitDirectory ? null : stat.ctimeMs,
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
  const applicationRoot = path.join(root, "frozen-app");
  execFileSync("/usr/bin/git", ["clone", "--quiet", "--shared", "--no-checkout", ROOT, applicationRoot]);
  execFileSync("/usr/bin/git", ["checkout", "--quiet", "--detach", commit], { cwd: applicationRoot });
  linkExistingTestDependencies(ROOT, applicationRoot);
  tuple = createExactTuple({ applicationRoot, implementationRoot: ROOT, applicationCommit: commit, implementationCommit: commit });
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/option-b-pilot-manifest.json")));
  const seed = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  const baseline = Buffer.concat(seed.toString("utf8").split("\n").slice(0, original.accounting.baselineStarts).map(line => Buffer.from(line + "\n")));
  const ledger = path.join(root, "historical431-TEST-ledger.jsonl");
  expect(hash(baseline)).toBe(original.accounting.baselineLedgerHash);
  fs.writeFileSync(ledger, baseline, { flag: "wx", mode: 0o600 });
  const output = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple: tuple, applicationRoot, nodeModules: path.join(ROOT, "node_modules") });
  const reviewed = await verifyReviewedCandidate({ candidateRoot: path.join(output, "runtime"),
    implementationRoot: ROOT, applicationRoot, exactTuple: tuple });
  const manifest = deriveDisposableManifest(original, reviewed, { ledgerPath: ledger });
  const generated = buildDisposableSelector({ source: path.join(ROOT, "scripts/option-b-protected-selection.mjs"),
    rootHash: reviewed.rootHash, manifestDigest: manifest.manifestDigest, exactTuple: tuple });
  const contract = buildDisposableContract({ source: path.join(ROOT, "scripts/option-b-installation-contract.mjs"),
    rootHash: reviewed.rootHash, exactTuple: tuple, manifestDigest: manifest.manifestDigest });
  cleanupGenerated = writeCurrent884GeneratedSources(generated.content, contract.content);
  for (const name of ["disposable-option-b-protected-selection.mjs", "disposable-option-b-installation-contract.mjs"]) {
    const report = JSON.parse(execFileSync("trestle", ["scan", path.join(ROOT, "scripts", name),
      "--skip-vcs-ignored=false", "--auto-excludes=false", "--output-format=json"], { encoding: "utf8" }));
    expect(report.summary.scannedFileCount).toBe(1); expect(report.summary.totalCount).toBe(0);
    expect(report.diagnostics).toEqual([]);
  }
  const manifestFile = path.join(root, "manifest.json");
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
  selector = await import(pathToFileURL(path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs")).href);
  stage = await selector.stageExecutableSelection({ output: path.join(root, "inactive-stage"),
    candidateRoot: path.join(output, "runtime"), manifestFile, frozenApp: applicationRoot, priorRuntime,
    fullPlist: path.join(ROOT, "scripts/test-fixtures/qualified-full.plist") });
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
      baselineStarts: 431, selectedRecords: 10, authorityAuthenticated: false, operationalAuthorization: false, authorizedStarts: 0 }));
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
