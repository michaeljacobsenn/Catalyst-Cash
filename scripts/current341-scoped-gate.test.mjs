// Fixed SOURCE-only child qualification. Simulated results grant no source/runtime/live authority.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { beforeAll, afterAll, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { prepareCurrent341ScopedGateFixture } from "./test-helpers/current341-scoped-gate-fixture.mjs";
import { launchCurrent341ScopedGate, current341ScopedGateNodeArgs, current341ScopedGateEnvironment,
  current341ScopedGateSandboxProfile, current884RuntimeNodeArgs, current884RuntimeEnvironment,
  RUNTIME_TEST_ROOT as ROOT } from "./test-helpers/current884-runtime-context.mjs";

const applicationRoot = process.env.CURRENT884_RUNTIME_APPLICATION_ROOT;
const priorRuntime = process.env.CURRENT884_RUNTIME_PRIOR_RUNTIME;
const evidenceRoot = process.env.CURRENT884_RUNTIME_EVIDENCE_ROOT;
const mounted = Boolean(applicationRoot && priorRuntime && evidenceRoot && process.platform === "darwin");
const mountedIt = it.runIf(mounted);
const generated = ["scripts/disposable-option-b-protected-selection.mjs", "scripts/disposable-option-b-installation-contract.mjs"];
let root, prepared, cleanContext, ownsGenerated = false;
const save = value => {
  const { contextDigest: _old, ...body } = value;
  const context = { ...body, contextDigest: sha256Canonical(body) };
  fs.writeFileSync(prepared.contextPath, JSON.stringify(context) + "\n");
  return { context, contextPath: prepared.contextPath };
};
beforeAll(async () => {
  if (!mounted) return;
  for (const name of generated) assert.equal(fs.existsSync(path.join(ROOT, name)), false, "Existing generated work must remain untouched");
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  fs.chmodSync(root, 0o700); ownsGenerated = true;
  const implementationCommit = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  prepared = await prepareCurrent341ScopedGateFixture({ root, applicationRoot, priorRuntime, evidenceRoot, implementationCommit });
  cleanContext = structuredClone(prepared.context);
  fs.writeFileSync(root + "-forbidden.txt", "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
}, 240000);
afterAll(() => {
  if (ownsGenerated) for (const name of generated) fs.rmSync(path.join(ROOT, name), { force: true });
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
it("foreign parent options, proxy and accessor refuse without caller hooks or fixture I/O", async () => {
  let hooks = 0;
  const options = { root: "/not-opened", applicationRoot: "/not-opened", priorRuntime: "/not-opened",
    evidenceRoot: "/not-opened", implementationCommit: "", grant: true };
  await assert.rejects(prepareCurrent341ScopedGateFixture(options), /EXACT_OPTIONS_REQUIRED/);
  for (const input of [new Proxy({}, { ownKeys() { hooks++; return []; } }),
    Object.defineProperty({}, "context", { get() { hooks++; return {}; } })]) {
    await assert.rejects(prepareCurrent341ScopedGateFixture(input), /OWN_DATA_REQUIRED/);
    await assert.rejects(launchCurrent341ScopedGate(input, "scoped-gate"), /OWN_DATA_REQUIRED/);
  }
  assert.equal(hooks, 0);
});
it("new role has fixed vectors and cannot broaden historical runtime roles", () => {
  for (const role of ["run.mjs", "native-driver", "source", "supervised", "-e", "G3"])
    assert.throws(() => current341ScopedGateNodeArgs(role), /GATE_ROLE_REFUSED/);
  for (const role of ["scoped-gate", "scoped-gate-preflight"])
    assert.throws(() => current884RuntimeNodeArgs(role), /ROLE_REFUSED/);
  const original = current884RuntimeEnvironment("/private/test");
  assert.equal(Object.hasOwn(original, "OPTION_B_CANDIDATE_ROOT"), false);
  assert.throws(() => current341ScopedGateEnvironment("/not-owned"), /GATE_ROOT_REFUSED/);
});
mountedIt("kernel canary/network denial, real fsync and source-only signed pair/claim terminal refusal qualify without START", async () => {
  const before = fs.readFileSync(prepared.context.data.descriptor.ledgerPath);
  const preflight = await launchCurrent341ScopedGate(prepared, "scoped-gate-preflight");
  assert.equal(preflight.status, 0, preflight.stdout + preflight.stderr);
  assert.match(preflight.stdout, /CURRENT341_GATE_PREFLIGHT .*"realFsync":true/);
  const result = await launchCurrent341ScopedGate(prepared, "scoped-gate");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const line = result.stdout.split("\n").find(row => row.startsWith("CURRENT341_SCOPED_GATE "));
  assert.ok(line, "Sanitized terminal receipt required");
  const receipt = JSON.parse(line.slice("CURRENT341_SCOPED_GATE ".length));
  assert.equal(receipt.starts, 884); assert.equal(receipt.childInvocations, 0); assert.equal(receipt.reservedInvocations, 1);
  assert.equal(receipt.executionQualified, false); assert.equal(receipt.operationalAuthorization, false); assert.equal(receipt.counted, false);
  assert.deepEqual(fs.readFileSync(prepared.context.data.descriptor.ledgerPath), before);
  assert.equal(fs.existsSync(prepared.context.data.descriptor.ledgerPath + ".lock"), false);
  assert.equal(fs.statSync(path.join(root, "full884-seed.jsonl")).mode & 0o777, 0o400);
  console.log(preflight.stdout + result.stdout);
}, 360000);
mountedIt.each(["data", "counted", "authority", "source", "tuple", "stage", "runtime", "profile", "plist", "entry"])(
  "repaired-digest %s context refuses before source gate receipt or ledger consumption", async fault => {
    const c = structuredClone(cleanContext), ledger = c.data.descriptor.ledgerPath, before = fs.readFileSync(ledger);
    if (fault === "data") c.data.descriptor.authorizedStarts = 5;
    if (fault === "counted") c.counted = true;
    if (fault === "authority") c.operationalAuthorization = true;
    if (fault === "source") c.tuple.implementation.files["scripts/test-helpers/current341-scoped-gate-fixture.mjs"].sha256 = "a".repeat(64);
    if (fault === "tuple") c.tuple.application.commit = "a".repeat(40);
    if (fault === "stage") c.gate.selectionHash = "a".repeat(64);
    if (fault === "runtime") c.productionRuntimeRootHash = "a".repeat(64);
    if (fault === "profile") c.gate.profileSha256 = "a".repeat(64);
    if (fault === "plist") c.gate.boundedPlistSha256 = "a".repeat(64);
    if (fault === "entry") c.entry = "scripts/run-bounded-governed-tests.mjs";
    if (["source", "tuple"].includes(fault)) {
      const { digest: _pin, ...pin } = c.tuple.implementation; c.tuple.implementation.digest = sha256Canonical(pin);
      const { digest: _tuple, ...tuple } = c.tuple; c.tuple.digest = sha256Canonical(tuple);
    }
    const bad = save(c);
    try {
      let result;
      try { result = await launchCurrent341ScopedGate(bad, "scoped-gate"); } catch { result = { status: 1, stdout: "" }; }
      assert.notEqual(result.status, 0); assert.doesNotMatch(result.stdout, /CURRENT341_SCOPED_GATE /);
      assert.deepEqual(fs.readFileSync(ledger), before);
    } finally { save(cleanContext); }
  }, 120000);
mountedIt.each(["ordinary", "no-loader", "extra-env", "NODE_OPTIONS", "NODE_PATH", "foreign-argv"])(
  "%s startup refuses before entry success without START", fault => {
    const env = current341ScopedGateEnvironment(root), before = fs.readFileSync(cleanContext.data.descriptor.ledgerPath);
    if (fault === "extra-env") env.UNREVIEWED_GATE_SWITCH = "1";
    if (fault === "NODE_OPTIONS") env.NODE_OPTIONS = "--no-warnings";
    if (fault === "NODE_PATH") env.NODE_PATH = "/not-trusted";
    let args = current341ScopedGateNodeArgs("scoped-gate");
    if (fault === "foreign-argv") args = [...args, "--foreign"];
    if (fault === "no-loader") args = args.slice(3);
    const options = { cwd: ROOT, env, encoding: "utf8", timeout: 30000 };
    const result = fault === "ordinary" ? spawnSync(process.execPath, args, options)
      : spawnSync("/usr/bin/sandbox-exec", ["-p", current341ScopedGateSandboxProfile(cleanContext, "scoped-gate"),
        process.execPath, ...args], options);
    assert.notEqual(result.status, 0); assert.doesNotMatch(result.stdout, /CURRENT341_SCOPED_GATE /);
    assert.deepEqual(fs.readFileSync(cleanContext.data.descriptor.ledgerPath), before);
  }, 40000);
