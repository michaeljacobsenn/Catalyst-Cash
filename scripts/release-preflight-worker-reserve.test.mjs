// reserveAttestation's own Worker enforcement once a reviewed promotion lets the baseline's scope
// allow a reservation: one fresh authenticated read through the real supported command wrapper
// (a real subprocess of a stand-in Wrangler binary answering from a scenario file), before the
// ledger lock. Only the scope is mocked open, and only here: the pinned baseline is
// preparation-only, and that refusal is proven unmocked in worker-release-live-observation.test.mjs.
// No network, no credentials, temporary roots only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./worker-release-baseline-205.mjs", async (importOriginal) => ({ ...(await importOriginal()), workerBaselinePublishProblems: () => [] }));

import { reserveAttestation } from "./release-preflight.mjs";
import { genuineDeployments, genuineVersion } from "./test-helpers/worker-205-live-observation-fixture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL_CONFIG = fs.readFileSync(path.join(ROOT, "worker/wrangler.release.toml"), "utf8");
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function rootWithWrangler(scenario) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worker-reserve-live-")));
  roots.push(root);
  fs.mkdirSync(path.join(root, "worker"), { recursive: true });
  fs.writeFileSync(path.join(root, "worker/wrangler.release.toml"), REAL_CONFIG);
  const bin = path.join(root, "node_modules", ".bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(root, "scenario.json"), JSON.stringify(scenario));
  fs.writeFileSync(path.join(bin, "fake-wrangler.cjs"), [
    'const fs = require("node:fs"); const path = require("node:path");',
    'const home = path.resolve(__dirname, "..", "..");',
    'const scenario = JSON.parse(fs.readFileSync(path.join(home, "scenario.json"), "utf8"));',
    "const args = process.argv.slice(2);",
    'fs.appendFileSync(path.join(home, "calls.jsonl"), JSON.stringify({ args, account: process.env.CLOUDFLARE_ACCOUNT_ID }) + "\\n");',
    'if (scenario.exit) { process.stderr.write(scenario.stderr || ""); process.exit(scenario.exit); }',
    'process.stdout.write(JSON.stringify(args[0] === "versions" ? scenario.version : scenario.deployments));',
  ].join("\n"));
  fs.writeFileSync(path.join(bin, "wrangler"), '#!/bin/sh\nexec "' + process.execPath + '" "$(dirname "$0")/fake-wrangler.cjs" "$@"\n', { mode: 0o755 });
  return root;
}
const calls = (root) => (fs.existsSync(path.join(root, "calls.jsonl"))
  ? fs.readFileSync(path.join(root, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);

function reserve(root) {
  const facts = { head: "a".repeat(40), actualContentHash: "b".repeat(64), worktreeDirtyPaths: [],
    deployableContent: { hash: "b".repeat(64), kind: "BUNDLE", sourceHash: "c".repeat(64), reason: null,
      sourceConfig: { path: "worker/wrangler.release.toml", bytes: REAL_CONFIG } },
    attestation: { verifiedAt: new Date().toISOString(), actor: "isolated-test", nonce: "isolated-nonce-" + path.basename(root) } };
  const attestationDir = path.join(root, ".release-attestations");
  return { attestationDir, run: () => reserveAttestation({ root, destination: "worker", facts, attestationDir, currentFacts: () => facts }) };
}

describe("reserveAttestation's Worker enforcement, through the real command wrapper", () => {
  it("refuses live drift before the lock: no ledger directory, one read", () => {
    const drifted = genuineVersion();
    drifted.resources.script.etag = "f".repeat(64);
    const root = rootWithWrangler({ deployments: genuineDeployments(), version: drifted });
    const { attestationDir, run } = reserve(root);
    expect(run).toThrow("WORKER_RESERVATION_REFUSED: LIVE_ETAG_DRIFT");
    expect(fs.existsSync(attestationDir)).toBe(false);
    expect(calls(root).map((call) => call.args.slice(0, 2))).toEqual([["deployments", "list"], ["versions", "view"], ["deployments", "list"]]);
  });

  it("refuses an authentication failure without surfacing the tool's output", () => {
    const root = rootWithWrangler({ exit: 1, stderr: "You are not authenticated. Please run `wrangler login`. TEST-SECRET-VALUE-XYZ" });
    const { attestationDir, run } = reserve(root);
    let message = "";
    try { run(); } catch (error) { message = String(error.message); }
    expect(message).toBe("WORKER_RESERVATION_REFUSED: LIVE_READ_AUTH_FAILED");
    expect(fs.existsSync(attestationDir)).toBe(false);
  });

  it("reserves only after a genuine fresh read, with exactly one live read per reservation", () => {
    const root = rootWithWrangler({ deployments: genuineDeployments(), version: genuineVersion() });
    const { attestationDir, run } = reserve(root);
    const reservation = run();
    expect(reservation.attemptId).toMatch(/^worker-/);
    const ledger = JSON.parse(fs.readFileSync(path.join(attestationDir, "published.json"), "utf8"));
    expect(ledger.published.worker.pending).toMatchObject({ attemptId: reservation.attemptId, state: "PENDING_RECONCILIATION" });
    expect(calls(root)).toHaveLength(3);
    expect(calls(root).every((call) => call.account === "3dd82966616ac69a088bd19f7f96eb3d")).toBe(true);
  });
});
