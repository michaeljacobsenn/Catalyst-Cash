// Exact-entry launch/refusal probes; fixed native child covers six durable accounting acceptance cases.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { afterEach, it } from "vitest";
import { prepareCurrent884AccountingContext, runCurrent884AccountingQualification,
  current884AccountingNodeArgs, current884AccountingSandboxProfile } from "./test-helpers/current884-accounting-context.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const roots = [], ROOT = process.cwd(), sandbox = process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec");
const head = () => execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root + "-forbidden.txt", { force: true }); fs.rmSync(root, { recursive: true, force: true });
  }
});
function root() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  fs.chmodSync(directory, 0o700); roots.push(directory); return directory;
}
function candidate() {
  const directory = root(), prepared = prepareCurrent884AccountingContext({ root: directory, implementationCommit: head() });
  const profile = current884AccountingSandboxProfile(directory);
  const boundary = { mechanism: "macOS sandbox-exec", profile, profileSha256: createHash("sha256").update(profile).digest("hex"),
    preflightSourceSha256: "0".repeat(64), status: 0, realFsync: true,
    externalWrite: "DENIED", protectedReadCanary: "DENIED", localNetwork: "DENIED" };
  return { directory, prepared, boundary, profile };
}
function save(f) {
  const { contextDigest: _old, ...body } = f.prepared.context;
  fs.writeFileSync(f.prepared.contextPath, JSON.stringify({ ...body, contextDigest: sha256Canonical(body) }) + "\n");
}
function launch(f, wrapped = true, extraEnv = {}, canaryKind = "regular600") {
  const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: f.directory, TMPDIR: path.dirname(f.directory),
    CC_CURRENT884_ACCOUNTING_CONTEXT: f.prepared.contextPath, ...extraEnv };
  const canary = f.directory + "-forbidden.txt";
  fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { mode: 0o600 });
  if (canaryKind === "mode000") fs.chmodSync(canary, 0o000);
  if (canaryKind === "symlink") {
    fs.rmSync(canary); const target = path.join(f.directory, "fake-canary.txt");
    fs.writeFileSync(target, "TEST_BOUNDARY_CANARY", { mode: 0o000 }); fs.symlinkSync(target, canary);
  }
  return wrapped ? spawnSync("/usr/bin/sandbox-exec", ["-p", f.profile, process.execPath, ...current884AccountingNodeArgs()],
    { cwd: ROOT, env, encoding: "utf8", timeout: 15000 })
    : spawnSync(process.execPath, current884AccountingNodeArgs(), { cwd: ROOT, env, encoding: "utf8", timeout: 15000 });
}
it.runIf(sandbox)("six real native acceptance cases pass with real fsync and OS denial, preserving the full884 prefix", async () => {
  const directory = root(), result = await runCurrent884AccountingQualification({ root: directory, implementationCommit: head() });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /pass 6/); assert.match(result.stdout, /fail 0/);
  assert.equal(result.boundary.realFsync, true); assert.equal(result.boundary.externalWrite, "DENIED");
  const line = result.stdout.split("\n").find(value => value.startsWith("CURRENT884_ACCOUNTING_BOUNDARY "));
  const receipt = JSON.parse(line.slice("CURRENT884_ACCOUNTING_BOUNDARY ".length));
  assert.equal(receipt.originalStarts, 884); assert.equal(receipt.finalTestStarts, 887);
  assert.equal(receipt.actualTransportCalls, 0); assert.equal(receipt.authorizedStarts, 0); assert.equal(receipt.counted, false);
  console.log(result.stdout);
}, 60000);
it.runIf(sandbox).each(["supervised", "data", "ledger", "source", "missing-source", "entry", "foreign-hook"])(
  "self-consistent %s context refuses before accounting START", fault => {
    const f = candidate();
    f.prepared.context.boundary = f.boundary;
    if (fault === "supervised") f.prepared.context.mode = "SUPERVISED";
    if (fault === "data") f.prepared.context.data.descriptor.authorizedStarts = 10;
    if (fault === "ledger") {
      const ledger = f.prepared.context.data.descriptor.ledgerPath, bytes = fs.readFileSync(ledger);
      bytes[100] ^= 1; fs.writeFileSync(ledger, bytes);
    }
    if (fault === "source" || fault === "missing-source") {
      const implementation = f.prepared.context.implementation;
      if (fault === "source") implementation.files["scripts/a6-bounded-watcher-admission.mjs"].sha256 = "0".repeat(64);
      else delete implementation.files["shared/a6PilotAllocation.js"];
      const { digest: _old, ...body } = implementation; implementation.digest = sha256Canonical(body);
    }
    if (fault === "entry") f.prepared.context.entry = "scripts/ordinary-production.mjs";
    save(f);
    const before = fs.readFileSync(f.prepared.context.data.descriptor.ledgerPath);
    const result = launch(f, true, fault === "foreign-hook" ? { NODE_PATH: "/untrusted" } : {});
    assert.notEqual(result.status, 0); assert.doesNotMatch(result.stdout, /CURRENT884_ACCOUNTING_BOUNDARY/);
    assert.deepEqual(fs.readFileSync(f.prepared.context.data.descriptor.ledgerPath), before);
    assert.equal(fs.existsSync(f.prepared.context.data.descriptor.ledgerPath + ".lock"), false);
  }, 60000);
it.runIf(sandbox)("a forged sandbox marker outside the OS boundary cannot load or admit the fixture", () => {
  const f = candidate();
  f.prepared.context.boundary = f.boundary; save(f);
  const result = launch(f, false);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /CURRENT884_TEST_BOUNDARY_REFUSED/);
  assert.deepEqual(fs.readFileSync(f.prepared.context.data.descriptor.ledgerPath),
    fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl")));
});

it.runIf(sandbox).each(["mode000", "symlink"])("ordinary %s denial cannot launder an OS boundary marker", canaryKind => {
  const f = candidate(); f.prepared.context.boundary = f.boundary; save(f);
  const before = fs.readFileSync(f.prepared.context.data.descriptor.ledgerPath);
  const result = launch(f, false, {}, canaryKind);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /CURRENT884_TEST_BOUNDARY_REFUSED/);
  assert.doesNotMatch(result.stdout, /CURRENT884_ACCOUNTING_BOUNDARY/);
  assert.deepEqual(fs.readFileSync(f.prepared.context.data.descriptor.ledgerPath), before);
  assert.equal(fs.existsSync(f.prepared.context.data.descriptor.ledgerPath + ".lock"), false);
});
