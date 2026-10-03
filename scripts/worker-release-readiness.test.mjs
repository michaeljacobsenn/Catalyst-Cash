// The early release-binding readiness: the same validator stage and consume enforce,
// evaluated first by the preflight, the attester and the deploy command, so that a
// binding which cannot pass refuses before any lane, bundle or reservation.
//
// The accepted successor baseline (LOCAL_RECEIPT_REPRODUCED_BUILD, preparation and review
// only) passes for this checkout's reviewed source; the rejected historical record, an
// unreviewed source or an invalid configuration refuses here, before anything runs.
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { workerPublishArgv as contractArgv } from "./release-artifact-contract.mjs";
import { workerPublishArgv as artifactArgv } from "./release-artifact.mjs";
import { PRODUCTION_WORKER_BASELINE, releaseBindingFingerprint, validateWorkerReleaseBinding } from "./worker-release-binding.mjs";
import { releaseReadinessFor, workerReleaseReadiness } from "./worker-release-readiness.mjs";
import { genuineDeployments, genuineVersion } from "./test-helpers/worker-205-live-observation-fixture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HISTORICAL_REFUSAL = ["BASELINE_HISTORICAL_REJECTED", "BASELINE_ACTIVE_SOURCE_PROVENANCE_UNRESOLVED", "BASELINE_EXACT_MODULE_INVENTORY_UNRESOLVED"];
const SOURCE_ROOTS = ["public/data/catalog.json", "shared", "worker/src"];
// What an isolated root's Worker source does to the accepted baseline's exact comparison.
const SOURCE_VARIANTS = {
  "no Worker source": { sources: false, codes: ["WORKER_CANDIDATE_SOURCE_UNREADABLE"] },
  "the reviewed source with one byte changed": { sources: "changed", codes: ["WORKER_SOURCE_DIFF_NOT_REVIEWED", "WORKER_SOURCE_INVENTORY_NOT_REVIEWED"] },
};
const REAL_CONFIG = fs.readFileSync(path.join(ROOT, "worker/wrangler.release.toml"), "utf8");
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function rootWithConfig(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "worker-release-readiness-"));
  roots.push(root);
  if (config !== null) {
    fs.mkdirSync(path.join(root, "worker"));
    fs.writeFileSync(path.join(root, "worker/wrangler.release.toml"), config);
  }
  return root;
}

// The entry points are exercised from an isolated root: a copy of exactly their import
// closure plus the release configuration, in a temporary directory that is not a git
// checkout. The code that runs is this checkout's own, byte for byte, but no real
// attestation ledger (here, in IMPL or anywhere else) is ever read, moved or written,
// and no attester there could reach a lane (it has no git tree to attest).
const ENTRY_POINTS = ["scripts/release-preflight.mjs", "scripts/release-attest.mjs"];
const RELATIVE_IMPORT = /(?:import|export)\s[^'"]*?from\s+["'](\.{1,2}\/[^"']+)["']/g;

function isolatedRoot({ sources = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worker-release-entry-")));
  roots.push(root);
  const queue = [...ENTRY_POINTS];
  const closure = new Set();
  while (queue.length > 0) {
    const relative = queue.pop();
    if (closure.has(relative)) continue;
    closure.add(relative);
    const text = fs.readFileSync(path.join(ROOT, relative), "utf8");
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), text);
    for (const match of text.matchAll(RELATIVE_IMPORT)) queue.push(path.normalize(path.join(path.dirname(relative), match[1])));
  }
  for (const relative of ["worker/wrangler.release.toml", "package.json", "scripts/release-baselines/worker-205-recovery-inventory.json"]) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, relative), path.join(root, relative));
  }
  if (sources) {
    for (const relative of SOURCE_ROOTS) fs.cpSync(path.join(ROOT, relative), path.join(root, relative), { recursive: true });
    if (sources === "changed") fs.appendFileSync(path.join(root, "worker/src/index.js"), "\n");
  }
  return { root, closure: [...closure].sort() };
}

// What a reservation or an attestation would leave behind: every file under the attestation
// directory and its bytes, or the directory's absence.
function attestationState(root) {
  const directory = path.join(root, ".release-attestations");
  if (!fs.existsSync(directory)) return "absent";
  const hash = crypto.createHash("sha256");
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(current, entry.name);
      hash.update(path.relative(directory, full) + "\0");
      if (entry.isDirectory()) walk(full);
      else hash.update(fs.readFileSync(full));
    }
  };
  walk(directory);
  return hash.digest("hex");
}

// A synthetic ledger as a reservation leaves it: a confirmed site entry and a worker attempt
// still pending reconciliation, with its nonce, plus a lane transcript. TEST values only.
function seedSyntheticLedger(root) {
  const directory = path.join(root, ".release-attestations");
  fs.mkdirSync(path.join(directory, "transcripts"), { recursive: true });
  const ledger = { published: {
    site: { attemptId: "site-synthetic-confirmed", head: "a".repeat(40), contentHash: "b".repeat(64), confirmedAt: "2026-10-01T00:00:00.000Z" },
    worker: { pending: { attemptId: "worker-synthetic-00000000-0000-4000-8000-000000000001", nonce: "synthetic-nonce-" + "n".repeat(24),
      head: "c".repeat(40), contentHash: "d".repeat(64), reservedAt: "2026-10-02T00:00:00.000Z", state: "PENDING_RECONCILIATION" } },
  } };
  const bytes = JSON.stringify(ledger, null, 2) + "\n";
  fs.writeFileSync(path.join(directory, "published.json"), bytes);
  fs.writeFileSync(path.join(directory, "transcripts", "code-0.log"), "lane: code\nsynthetic transcript\n");
  return bytes;
}

const node = (root, script, args) => spawnSync(process.execPath, [path.join(root, script), ...args],
  { cwd: root, encoding: "utf8", timeout: 60_000, env: { ...process.env, CI: "1" } });

describe("worker release readiness: the same validator, evaluated first", () => {
  it("passes for the accepted baseline and this checkout's reviewed source, and the historical record stays refused", () => {
    expect(workerReleaseReadiness()).toEqual({ applicable: true, ok: true, problems: [], baselineFingerprint: releaseBindingFingerprint() });
    const historical = validateWorkerReleaseBinding({ configToml: REAL_CONFIG, argv: contractArgv({ mode: "publish" }), baseline: PRODUCTION_WORKER_BASELINE });
    expect(historical.problems).toEqual(HISTORICAL_REFUSAL);
  });

  it("applies only to the Worker: the site has no release binding and is unaffected", () => {
    expect(releaseReadinessFor("site")).toEqual({ applicable: false, ok: true, problems: [] });
    expect(releaseReadinessFor("worker").ok).toBe(true);
  });

  it("still refuses an invalid release configuration, and refuses rather than throws when it cannot read one", () => {
    const withVars = workerReleaseReadiness({ root: rootWithConfig(REAL_CONFIG + "\n[vars]\nGATING_MODE = \"live\"\n") });
    expect(withVars.ok).toBe(false);
    expect(withVars.problems).toEqual(expect.arrayContaining(["DEPLOYMENT_CONFIG_DECLARES_VARS"]));
    const ambiguous = workerReleaseReadiness({ root: rootWithConfig(REAL_CONFIG + "\nmain = \"other.js\"\n") });
    expect(ambiguous).toMatchObject({ ok: false });
    expect(ambiguous.problems).toEqual([expect.stringMatching(/^RELEASE_CONFIG_UNREADABLE: CONFIG_MAIN_AMBIGUOUS/)]);
    const missing = workerReleaseReadiness({ root: rootWithConfig(null) });
    expect(missing.problems).toEqual([expect.stringMatching(/^RELEASE_CONFIG_UNREADABLE: /)]);
  });

  it("leaves invalid publish argv refused by the unchanged validator", () => {
    const publish = contractArgv({ mode: "publish" });
    const withoutKeepVars = validateWorkerReleaseBinding({ configToml: REAL_CONFIG, argv: publish.filter((value) => value !== "--keep-vars") });
    expect(withoutKeepVars.problems).toContain("KEEP_VARS_REQUIRED_EXACTLY_ONCE");
    const otherConfig = validateWorkerReleaseBinding({ configToml: REAL_CONFIG,
      argv: publish.map((value) => (value === "wrangler.toml" ? "other.toml" : value)) });
    expect(otherConfig.problems).toContain("STAGED_DEPLOYMENT_CONFIG_NOT_CONSUMED");
  });

  it("moves the publish argv to the shared contract without changing it, and keeps the artifact export", () => {
    expect(artifactArgv).toBe(contractArgv);
    expect(contractArgv({ mode: "publish" })).toEqual(["deploy", "--no-bundle", "--config", "wrangler.toml", "--keep-vars"]);
    expect(contractArgv({ outDir: "/tmp/out" })).toEqual(
      ["deploy", "--no-bundle", "--config", "wrangler.toml", "--keep-vars", "--dry-run", "--outdir", "/tmp/out"]);
    expect(() => contractArgv({ mode: "upload" })).toThrow(/INVALID_PUBLISH_MODE/);
  });
});

describe("the entry points refuse before any lane, bundle or reservation", () => {
  it("runs this checkout's own entry points, with the readiness check in their closure", () => {
    const { closure } = isolatedRoot();
    expect(closure).toEqual(expect.arrayContaining([...ENTRY_POINTS, "scripts/worker-release-readiness.mjs",
      "scripts/worker-release-binding.mjs", "scripts/release-artifact-contract.mjs"]));
  });

  for (const [variant, { sources, codes }] of Object.entries(SOURCE_VARIANTS)) {
    for (const seeded of [false, true]) {
      it(`with ${variant}, readiness, check, reserve and the attester refuse with ${seeded ? "a pre-existing ledger (pending attempt and nonce) left byte-identical" : "no ledger, and create none"}`, () => {
        const { root } = isolatedRoot({ sources });
        const ledgerBytes = seeded ? seedSyntheticLedger(root) : null;
        const before = attestationState(root);
        expect(before === "absent").toBe(!seeded);
        for (const [script, args] of [
          ["scripts/release-preflight.mjs", ["readiness", "worker"]],
          ["scripts/release-preflight.mjs", ["check", "worker"]],
          ["scripts/release-preflight.mjs", ["reserve", "worker"]],
          ["scripts/release-attest.mjs", ["worker"]],
        ]) {
          const label = [script, ...args].join(" ");
          const result = node(root, script, args);
          expect(result.status, label).toBe(1);
          expect(result.stderr, label).toContain("Refusing worker before any lane, bundle or reservation");
          for (const code of codes) expect(result.stderr, label).toContain(code);
          // Nothing after the guard ran: no fact report (bundle resolution), no live read, no
          // reservation id, no lane header, no dirty-tree check.
          expect(result.stderr, label).not.toMatch(/Release preflight for|Refusing to attest a dirty worktree|live Worker/);
          expect(result.stdout, label).not.toMatch(/=== code ===|\S/);
          expect(attestationState(root), label).toBe(before);
          if (seeded) expect(fs.readFileSync(path.join(root, ".release-attestations/published.json"), "utf8"), label).toBe(ledgerBytes);
        }
        expect(node(root, "scripts/release-preflight.mjs", ["readiness", "site"]).status).toBe(0);
        expect(attestationState(root)).toBe(before);
      }, 60_000);
    }
  }

  // A stand-in for Wrangler's read-only JSON commands inside an isolated root: it answers from
  // a scenario file and records each invocation (arguments and pinned account). No network.
  function installFakeWrangler(root, scenario) {
    const bin = path.join(root, "node_modules", ".bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(root, "fake-wrangler.json"), JSON.stringify(scenario));
    fs.writeFileSync(path.join(bin, "fake-wrangler.cjs"), [
      'const fs = require("node:fs"); const path = require("node:path");',
      'const home = path.resolve(__dirname, "..", "..");',
      'const scenario = JSON.parse(fs.readFileSync(path.join(home, "fake-wrangler.json"), "utf8"));',
      "const args = process.argv.slice(2);",
      'fs.appendFileSync(path.join(home, "fake-wrangler-calls.jsonl"), JSON.stringify({ args, account: process.env.CLOUDFLARE_ACCOUNT_ID }) + "\\n");',
      'process.stdout.write(JSON.stringify(args[0] === "versions" ? scenario.version : scenario.deployments));',
    ].join("\n"));
    fs.writeFileSync(path.join(bin, "wrangler"), '#!/bin/sh\nexec "' + process.execPath + '" "$(dirname "$0")/fake-wrangler.cjs" "$@"\n', { mode: 0o755 });
  }

  it("with the reviewed source, readiness passes offline and reserve refuses on preparation-only scope before any Wrangler read or ledger write", () => {
    for (const [label, scenario] of [
      ["no Wrangler available", null],
      ["a Wrangler that would answer", { deployments: genuineDeployments(), version: genuineVersion() }],
    ]) {
      const { root } = isolatedRoot({ sources: true });
      if (scenario) installFakeWrangler(root, scenario);
      const ledgerBytes = seedSyntheticLedger(root);
      const before = attestationState(root);
      expect(node(root, "scripts/release-preflight.mjs", ["readiness", "worker"]).status, label).toBe(0);
      const result = node(root, "scripts/release-preflight.mjs", ["reserve", "worker"]);
      expect(result.status, label).toBe(1);
      expect(result.stderr, label).toContain("accepted for preparation and review only");
      expect(result.stderr, label).toContain("WORKER_BASELINE_SCOPE_PREPARATION_ONLY");
      expect(result.stderr, label).not.toMatch(/live Worker|LIVE_|Release preflight for/);
      expect(result.stdout, label).toBe("");
      // The scope refusal needs no authentication or network: Wrangler was never invoked.
      expect(fs.existsSync(path.join(root, "fake-wrangler-calls.jsonl")), label).toBe(false);
      expect(attestationState(root), label).toBe(before);
      expect(fs.readFileSync(path.join(root, ".release-attestations/published.json"), "utf8"), label).toBe(ledgerBytes);
    }
  }, 120_000);

  it("places the attester's readiness check before its dirty-tree check and before any lane", () => {
    const source = fs.readFileSync(path.join(ROOT, "scripts/release-attest.mjs"), "utf8");
    const main = source.slice(source.indexOf("function main()"));
    const guard = main.indexOf("releaseReadinessFor(destination)");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(main.indexOf('git(["status"'));
    expect(guard).toBeLessThan(main.indexOf("runLane("));
  });

  it("the Worker deploy command checks readiness before it bundles; the site deploy is unchanged", () => {
    const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
    const steps = scripts["deploy:worker"].split(/\s+&&\s+/);
    expect(steps[0]).toBe("node scripts/release-preflight.mjs readiness worker");
    expect(steps.findIndex((step) => step.includes("release-bundle.mjs"))).toBeGreaterThan(0);
    expect(steps.findIndex((step) => step.includes("release-preflight.mjs reserve worker"))).toBeGreaterThan(0);
    expect(scripts["deploy:site"]).not.toContain("readiness");
  });
});
