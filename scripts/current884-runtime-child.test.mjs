// New fixed-entry runtime boundary only; historical accounting/data suites are not rerun here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { beforeAll, afterAll, it } from "vitest";
import { createExactTuple } from "./freshness-exact-tuple.mjs";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { current884AccountingSandboxProfile } from "./test-helpers/current884-accounting-context.mjs";
import { prepareCurrent884RuntimeContext, runCurrent884RuntimeProbes, launchCurrent884RuntimeRole,
  current884RuntimeNodeArgs, current884RuntimeEnvironment, RUNTIME_TEST_ROOT as ROOT,
  RUNTIME_TEST_APPLICATION } from "./test-helpers/current884-runtime-context.mjs";

const applicationRoot = process.env.CURRENT884_RUNTIME_APPLICATION_ROOT;
const priorRuntime = process.env.CURRENT884_RUNTIME_PRIOR_RUNTIME;
const mounted = Boolean(applicationRoot && priorRuntime && process.platform === "darwin");
let root, prepared, originalContext;
const save = context => {
  const { contextDigest: _old, ...body } = context;
  fs.writeFileSync(prepared.contextPath, JSON.stringify({ ...body, contextDigest: sha256Canonical(body) }) + "\n");
};
beforeAll(async () => {
  if (!mounted) return;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  fs.chmodSync(root, 0o700);
  const implementationCommit = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const exactTuple = createExactTuple({ applicationRoot, implementationRoot: ROOT,
    applicationCommit: RUNTIME_TEST_APPLICATION, implementationCommit });
  const output = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple, applicationRoot,
    nodeModules: path.join(ROOT, "node_modules") });
  prepared = await prepareCurrent884RuntimeContext({ root, applicationRoot, implementationCommit,
    candidateRoot: path.join(output, "runtime") });
  originalContext = structuredClone(prepared.context);
}, 120000);
afterAll(() => {
  if (!root) return;
  fs.rmSync(root + "-forbidden.txt", { force: true });
  const unseal = directory => {
    fs.chmodSync(directory, 0o700);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) unseal(file); else if (!entry.isSymbolicLink()) fs.chmodSync(file, 0o600);
    }
  };
  unseal(root); fs.rmSync(root, { recursive: true, force: true });
});
it("foreign parent option refuses before fixture I/O", async () => {
  await assert.rejects(prepareCurrent884RuntimeContext({ root: "/not-opened", applicationRoot: "/not-opened",
    candidateRoot: "/not-opened", implementationCommit: "", grant: true }), /EXACT_OPTIONS_REQUIRED/);
});
it("unreviewed watcher/G3/signing/compiler roles cannot be selected", () => {
  for (const role of ["run.mjs", "bounded-pilot", "G3", "signer", "compiler", "-e"]) {
    assert.throws(() => current884RuntimeNodeArgs(role), /ROLE_REFUSED/);
  }
});
it.runIf(mounted)("source parent admits885 then real runtime descendant admits886 without reset; OS fsync/network boundary survives", () => {
  const result = runCurrent884RuntimeProbes(prepared);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const receipts = result.stdout.split("\n").filter(row => row.startsWith("CURRENT884_RUNTIME_PROBE "))
    .map(row => JSON.parse(row.slice("CURRENT884_RUNTIME_PROBE ".length)));
  assert.deepEqual(receipts.map(row => [row.role, row.beforeStarts, row.afterStarts]), [["source", 884, 885], ["runtime", 885, 886]]);
  assert.equal(result.continuity.starts, 886); assert.equal(result.continuity.appendedStarts, 2);
  assert.deepEqual(result.continuity.phaseStarts, { registration: 0, anchor: 0, scoped: 2 });
  assert.ok(result.preflight.stdout.includes('"realFsync":true'));
  assert.equal(fs.statSync(path.join(root, "full884-seed.jsonl")).mode & 0o777, 0o400);
  assert.equal(result.contextDigest, originalContext.contextDigest);
  console.log(result.preflight.stdout + result.stdout);
}, 90000);
it.runIf(mounted)("unmodified production runtime data stays expired and refuses without a START", () => {
  fs.writeFileSync(root + "-forbidden.txt", "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
  try {
    const result = launchCurrent884RuntimeRole(prepared, "expiry");
    assert.equal(result.status, 0, result.stdout + result.stderr); assert.match(result.stdout, /RUNTIME_EXPIRY_REFUSAL/);
    console.log(result.stdout);
  } finally { fs.rmSync(root + "-forbidden.txt"); }
});
it.runIf(mounted).each(["supervised", "counted", "data", "source", "missing-source", "runtime-root", "overlay", "tuple", "entry"])(
  "repaired-digest %s context refuses before START", fault => {
    const c = structuredClone(originalContext), ledger = c.data.descriptor.ledgerPath, before = fs.readFileSync(ledger);
    if (fault === "supervised") c.mode = "SUPERVISED";
    if (fault === "counted") c.counted = true;
    if (fault === "data") c.data.descriptor.authorizedStarts = 5;
    if (fault === "runtime-root") c.productionRuntimeRootHash = "a".repeat(64);
    if (fault === "overlay") c.runtimeOverlay["lib/a6-freshness-capacity.mjs"].executingTestSha256 = "a".repeat(64);
    if (fault === "entry") c.entry = "scripts/run-bounded-governed-tests.mjs";
    if (["source", "missing-source", "tuple"].includes(fault)) {
      if (fault === "source") c.tuple.implementation.files["scripts/a6-bounded-watcher-admission.mjs"].sha256 = "a".repeat(64);
      if (fault === "missing-source") delete c.tuple.implementation.files["scripts/a6-bounded-watcher-admission.mjs"];
      if (fault === "tuple") c.tuple.application.commit = "a".repeat(40);
      const { digest: _binding, ...binding } = c.tuple.implementation;
      c.tuple.implementation.digest = sha256Canonical(binding);
      const { digest: _tuple, ...body } = c.tuple; c.tuple.digest = sha256Canonical(body);
    }
    save(c); fs.writeFileSync(root + "-forbidden.txt", "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
    try {
      const result = launchCurrent884RuntimeRole(prepared, "runtime");
      assert.notEqual(result.status, 0); assert.doesNotMatch(result.stdout, /CURRENT884_RUNTIME_PROBE/);
      assert.deepEqual(fs.readFileSync(ledger), before); assert.equal(fs.existsSync(ledger + ".lock"), false);
    } finally { save(originalContext); fs.rmSync(root + "-forbidden.txt"); }
  }, 30000);
it.runIf(mounted).each(["ordinary", "no-loader", "NODE_OPTIONS", "NODE_PATH", "canary000", "canary-alias", "foreign-args"])(
  "%s launch refuses with no consumption", fault => {
    const ledger = originalContext.data.descriptor.ledgerPath, before = fs.readFileSync(ledger);
    const canary = root + "-forbidden.txt"; fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
    if (fault === "canary000") fs.chmodSync(canary, 0o000);
    if (fault === "canary-alias") { fs.rmSync(canary); fs.symlinkSync(path.join(root, "full884-seed.jsonl"), canary); }
    const env = current884RuntimeEnvironment(root);
    if (fault === "NODE_OPTIONS") env.NODE_OPTIONS = "--no-warnings";
    if (fault === "NODE_PATH") env.NODE_PATH = "/not-trusted";
    let args = current884RuntimeNodeArgs("runtime");
    if (fault === "foreign-args") args.push("--foreign");
    if (fault === "no-loader") args = args.slice(3);
    try {
      const ordinary = fault === "ordinary" || fault === "canary000" || fault === "canary-alias";
      const result = ordinary ? spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: "utf8", timeout: 15000 })
        : spawnSync("/usr/bin/sandbox-exec", ["-p", current884AccountingSandboxProfile(root), process.execPath, ...args],
          { cwd: ROOT, env, encoding: "utf8", timeout: 15000 });
      assert.notEqual(result.status, 0); assert.doesNotMatch(result.stdout, /CURRENT884_RUNTIME_PROBE/);
      assert.deepEqual(fs.readFileSync(ledger), before);
    } finally { fs.rmSync(canary); }
  }, 30000);

it.runIf(mounted)("original general scheduler and runtime installation preserve cumulative STARTS and reject false qualification/foreign paths before API I/O", () => {
  const ledger = originalContext.data.descriptor.ledgerPath, before = fs.readFileSync(ledger);
  const opening = before.toString("utf8").trim().split("\n").length;
  const canary = root + "-forbidden.txt";
  fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
  try {
    const result = launchCurrent884RuntimeRole(prepared, "general-source");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const receipts = result.stdout.split("\n").filter(row => row.startsWith("CURRENT884_GENERAL_PROBE "))
      .map(row => JSON.parse(row.slice("CURRENT884_GENERAL_PROBE ".length)));
    assert.deepEqual(receipts.map(row => [row.role, row.beforeStarts, row.afterStarts]),
      [["general-source", opening, opening + 2], ["general-runtime", opening + 2, opening + 4]]);
    assert.ok(receipts.every(row => row.actualTransportCalls === 0 && row.authorizedStarts === 0 && row.counted === false));
    assert.deepEqual(fs.readFileSync(ledger).subarray(0, before.length), before);
    assert.equal(fs.existsSync("/never-open-this/general-ledger"), false);
    assert.equal(fs.existsSync(ledger + ".lock"), false);
    console.log(result.stdout);
  } finally { fs.rmSync(canary); }
}, 90000);

it.runIf(mounted)("913 operating ceiling refuses before another TEST START while preserving the full884 seed", () => {
  const ledger = originalContext.data.descriptor.ledgerPath, before = fs.readFileSync(ledger);
  // Closed TEST anchor fixtures exercise the boundary; these are not source observations or actual transport starts.
  const starts = before.toString("utf8").trim().split("\n").length;
  const suffix = Array.from({ length: 913 - starts }, () => ({ type: "START", at: new Date().toISOString(),
    campaign: "pilot-record-anchor-capture", host: "www.onepay.com", transport: "https.request" }));
  fs.appendFileSync(ledger, suffix.map(row => JSON.stringify(row) + "\n").join(""));
  const exhausted = fs.readFileSync(ledger), canary = root + "-forbidden.txt";
  fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
  try {
    const result = launchCurrent884RuntimeRole(prepared, "runtime");
    assert.notEqual(result.status, 0); assert.match(result.stderr, /RUNTIME_TEST_OPERATING_CEILING_REFUSED/);
    assert.deepEqual(fs.readFileSync(ledger), exhausted);
    assert.deepEqual(exhausted.subarray(0, before.length), before);
    assert.equal(fs.existsSync(ledger + ".lock"), false);
    for (const role of ["general-source", "general-runtime"]) {
      const general = launchCurrent884RuntimeRole(prepared, role);
      assert.notEqual(general.status, 0); assert.match(general.stderr, /RUNTIME_TEST_OPERATING_CEILING_REFUSED/);
      assert.doesNotMatch(general.stdout, /CURRENT884_GENERAL_PROBE/);
      assert.deepEqual(fs.readFileSync(ledger), exhausted);
    }
  } finally { fs.rmSync(canary); }
});
