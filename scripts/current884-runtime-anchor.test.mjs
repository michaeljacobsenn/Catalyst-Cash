// Actual staged anchorFULL qualification and fixed-entry refusals only.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { beforeAll, afterAll, it } from "vitest";
import { createExactTuple } from "./freshness-exact-tuple.mjs";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { prepareCurrent884RuntimeContext, runCurrent884RuntimeProbes, launchCurrent884Anchor,
  current884AnchorNodeArgs, current884AnchorEnvironment, RUNTIME_TEST_ROOT as ROOT, RUNTIME_TEST_APPLICATION } from "./test-helpers/current884-runtime-context.mjs";
import { prepareCurrent884AnchorFixture } from "./test-helpers/current884-anchor-fixture.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { current884AccountingSandboxProfile } from "./test-helpers/current884-accounting-context.mjs";

const applicationRoot = process.env.CURRENT884_RUNTIME_APPLICATION_ROOT, priorRuntime = process.env.CURRENT884_RUNTIME_PRIOR_RUNTIME;
const evidenceRoot = process.env.CURRENT884_ANCHOR_EVIDENCE_ROOT;
const mounted = Boolean(applicationRoot && priorRuntime && evidenceRoot && process.platform === "darwin");
let root, prepared, original, setup;
beforeAll(async () => {
  if (!mounted) return;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-"))); fs.chmodSync(root, 0o700);
  const implementationCommit = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const exactTuple = createExactTuple({ applicationRoot, implementationRoot: ROOT,
    applicationCommit: RUNTIME_TEST_APPLICATION, implementationCommit });
  const output = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple, applicationRoot, nodeModules: path.join(ROOT, "node_modules") });
  prepared = await prepareCurrent884RuntimeContext({ root, applicationRoot, candidateRoot: path.join(output, "runtime"), implementationCommit });
  // Reuse the accepted fixed preflight (genuine fsync + OS-denial), and show growth persists into fixture preparation.
  const probes = runCurrent884RuntimeProbes(prepared); assert.equal(probes.status, 0, probes.stdout + probes.stderr);
  setup = await prepareCurrent884AnchorFixture({ prepared, evidenceRoot, priorRuntime });
  original = structuredClone(prepared.context);
}, 180000);
afterAll(() => {
  if (!root) return;
  fs.rmSync(root + "-forbidden.txt", { force: true });
  const unseal = directory => {
    fs.chmodSync(directory, 0o700);
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) unseal(file); else if (!item.isSymbolicLink()) fs.chmodSync(file, 0o600);
    }
  };
  unseal(root); fs.rmSync(root, { recursive: true, force: true });
});
it("foreign anchor role cannot produce generic argv", () => {
  assert.throws(() => current884AnchorNodeArgs({}, "scoped"), /ANCHOR_ROLE_REFUSED/);
});
const canary = () => fs.writeFileSync(root + "-forbidden.txt", "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
const save = context => { const { contextDigest: _digest, ...body } = context;
  fs.writeFileSync(prepared.contextPath, JSON.stringify({ ...body, contextDigest: sha256Canonical(body) }) + "\n"); };
it.runIf(mounted).each(["stage", "manifest", "trust", "pages", "ledger", "maximum", "descriptor"])(
  "changed %s authenticated anchor refuses beforeSTART", fault => {
    const c = structuredClone(original), before = fs.readFileSync(c.data.descriptor.ledgerPath);
    if (fault === "stage") c.anchor.runtimeRoot = c.candidateRoot;
    if (fault === "manifest") c.anchor.manifestDigest = "a".repeat(64);
    if (fault === "ledger") c.anchor.ledgerPath = "/never-open-this/ledger";
    if (fault === "maximum") c.anchor.maximumStarts = 5;
    if (fault === "descriptor") c.anchor.sourceGroupsHash = "a".repeat(64);
    if (fault === "trust") c.anchor.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256 = "a".repeat(64);
    if (fault === "pages") c.anchor.pageTable = "/never-open-this/pages";
    save(c); canary();
    try { const result = launchCurrent884Anchor({ context: c });
      assert.notEqual(result.status, 0); assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
    } finally { save(original); fs.rmSync(root + "-forbidden.txt"); }
  }, 30000);
it.runIf(mounted).each(["ordinary", "NODE_OPTIONS", "NODE_PATH", "foreign-args"])(
  "%s anchor entry refuses without consumption", fault => {
    const before = fs.readFileSync(original.data.descriptor.ledgerPath), env = current884AnchorEnvironment(original, "anchor-driver");
    if (fault === "NODE_OPTIONS") env.NODE_OPTIONS = "--no-warnings";
    if (fault === "NODE_PATH") env.NODE_PATH = "/untrusted";
    const args = current884AnchorNodeArgs(original, "anchor-driver"); if (fault === "foreign-args") args.push("--foreign");
    canary();
    try {
      const result = fault === "ordinary" ? spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: "utf8", timeout: 30000 })
        : spawnSync("/usr/bin/sandbox-exec", ["-p", current884AccountingSandboxProfile(root), process.execPath, ...args],
          { cwd: ROOT, env, encoding: "utf8", timeout: 30000 });
      assert.notEqual(result.status, 0); assert.deepEqual(fs.readFileSync(original.data.descriptor.ledgerPath), before);
    } finally { fs.rmSync(root + "-forbidden.txt"); }
  });
it.runIf(mounted)("original production capture/launcher/accounting evaluates actual stagedrun and publishes bounded FULL", () => {
  canary();
  try {
    const result = launchCurrent884Anchor(prepared);
    assert.equal(result.status, 0, result.stdout + result.stderr); assert.match(result.stdout, /CURRENT884_ACTUAL_ANCHOR_FULL/);
    const line = result.stdout.split("\n").find(row => row.startsWith("CURRENT884_ACTUAL_ANCHOR_FULL "));
    const receipt = JSON.parse(line.slice("CURRENT884_ACTUAL_ANCHOR_FULL ".length));
    assert.ok(receipt.beforeStarts >= 888); assert.ok(receipt.afterStarts >= receipt.beforeStarts + 2 && receipt.afterStarts <= receipt.beforeStarts + 4);
    assert.equal(receipt.proofInstalled, true); assert.equal(receipt.authorizedStarts, 0); assert.equal(receipt.G3Qualified, false);
    assert.equal(setup.registrationDomain, "PRODUCTION_NATIVE_INGRESS_WITH_TEST_TRUST_OFFLINE_PAGES");
    console.log(result.stdout);
  } finally { fs.rmSync(root + "-forbidden.txt"); }
}, 120000);
