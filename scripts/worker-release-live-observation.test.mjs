// The fresh live observation a Worker reservation must pass first: every drift has its own
// exact, fail-closed code, and the read goes only through Wrangler's own read-only commands with
// pinned name, config and account, bounded time and output, and no raw output surfaced.
// Deterministic: synthetic observations and an injected runner. No network, no credentials.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { WORKER_205_RECOVERY_BASELINE, workerBaselinePublishProblems } from "./worker-release-baseline-205.mjs";
import {
  LIVE_OBSERVATION_MAX_AGE_MS,
  LIVE_READ_MAX_OUTPUT_BYTES,
  LIVE_READ_TIMEOUT_MS,
  evaluateLiveObservation,
  liveReleaseCheck,
  readLiveWorkerObservation,
} from "./worker-release-live-observation.mjs";
import { PINNED, genuineDeployments, genuineObservation, genuineVersion, pinnedInventory } from "./test-helpers/worker-205-live-observation-fixture.mjs";
import { reserveAttestation } from "./release-preflight.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = new Date("2026-10-03T12:00:00.000Z");
const inventory = pinnedInventory();
const evaluate = (observation, now = NOW) => evaluateLiveObservation(observation, { now });
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const fresh = () => genuineObservation(NOW.toISOString(), inventory);
const binding = (observation, name) => observation.version.resources.bindings.find((entry) => entry.name === name);

describe("live observation: each drift is its own exact refusal", () => {
  it("accepts an observation that matches every pin", () => {
    expect(evaluate(fresh())).toEqual([]);
  });

  it.each([
    ["value-only plain drift", (o) => { binding(o, "GATING_MODE").text = "soft"; }, ["LIVE_PLAIN_VALUE_DRIFT"]],
    ["added plain binding", (o) => { o.version.resources.bindings.push({ name: "EXTRA_FLAG", type: "plain_text", text: "1" }); }, ["LIVE_BINDING_NAME_DRIFT"]],
    ["removed secret binding", (o) => { o.version.resources.bindings = o.version.resources.bindings.filter((b) => b.name !== "OPENAI_API_KEY"); }, ["LIVE_BINDING_NAME_DRIFT"]],
    ["binding type swap", (o) => { binding(o, "RATE_LIMITER").type = "d1"; }, ["LIVE_BINDING_NAME_DRIFT"]],
    ["added A6 secret", (o) => { o.version.resources.bindings.push({ name: "CATALOG_A6_AUTHORITY_TOKEN", type: "secret_text" }); }, ["LIVE_BINDING_NAME_DRIFT"]],
    ["resource drift", (o) => { binding(o, "DB").database_id = "00000000-0000-4000-8000-000000000000"; }, ["LIVE_RESOURCE_DRIFT"]],
    ["durable object namespace drift", (o) => { binding(o, "RATE_LIMITER").namespace_id = "0".repeat(32); }, ["LIVE_RESOURCE_DRIFT"]],
    ["active deployment replaced", (o) => {
      for (const list of [o.deploymentsBefore, o.deploymentsAfter]) list.push({ id: "11111111-1111-4111-8111-111111111111", created_on: "2026-10-01T00:00:00.000Z",
        versions: [{ version_id: PINNED.versionId, percentage: 100 }] });
    }, ["LIVE_DEPLOYMENT_DRIFT"]],
    ["active deployment on another version", (o) => {
      for (const list of [o.deploymentsBefore, o.deploymentsAfter]) list.at(-1).versions = [{ version_id: "794ac77f-8a44-4b3a-a12b-042b68585706", percentage: 100 }];
    }, ["LIVE_VERSION_DRIFT"]],
    ["partial coverage", (o) => { for (const list of [o.deploymentsBefore, o.deploymentsAfter]) list.at(-1).versions = [{ version_id: PINNED.versionId, percentage: 99 }]; }, ["LIVE_COVERAGE_DRIFT"]],
    ["version view of another version", (o) => { o.version.number = 206; }, ["LIVE_VERSION_DRIFT"]],
    ["etag drift", (o) => { o.version.resources.script.etag = "0".repeat(64); }, ["LIVE_ETAG_DRIFT"]],
    ["handler drift", (o) => { o.version.resources.script.handlers = ["fetch"]; }, ["LIVE_SCRIPT_RUNTIME_DRIFT"]],
    ["compatibility date drift", (o) => { o.version.resources.script_runtime.compatibility_date = "2026-10-01"; }, ["LIVE_SCRIPT_RUNTIME_DRIFT"]],
    ["original deployment gone", (o) => {
      o.deploymentsBefore = o.deploymentsBefore.filter((d) => d.id !== PINNED.originalDeploymentId);
      o.deploymentsAfter = o.deploymentsAfter.filter((d) => d.id !== PINNED.originalDeploymentId);
    }, ["LIVE_ORIGINAL_DEPLOYMENT_MISSING"]],
    ["deployment landed during the read", (o) => {
      o.deploymentsAfter.push({ id: "22222222-2222-4222-8222-222222222222", created_on: "2026-10-03T11:59:59.000Z",
        versions: [{ version_id: "33333333-3333-4333-8333-333333333333", percentage: 100 }] });
    }, ["LIVE_CONCURRENT_DEPLOYMENT_DRIFT"]],
    ["stale observation", (o) => { o.observedAt = new Date(NOW.getTime() - LIVE_OBSERVATION_MAX_AGE_MS - 1).toISOString(); }, ["LIVE_OBSERVATION_STALE"]],
    ["observation from the future", (o) => { o.observedAt = new Date(NOW.getTime() + 5 * 60_000).toISOString(); }, ["LIVE_OBSERVATION_STALE"]],
    ["malformed observation", (o) => { delete o.version.resources.bindings; }, ["LIVE_OBSERVATION_INVALID"]],
    ["a null binding entry", (o) => { o.version.resources.bindings.push(null); }, ["LIVE_OBSERVATION_INVALID"]],
    ["a binding without a name", (o) => { o.version.resources.bindings.push({ type: "plain_text", text: "x" }); }, ["LIVE_OBSERVATION_INVALID"]],
    ["a binding with a non-string type", (o) => { binding(o, "DB").type = 7; }, ["LIVE_OBSERVATION_INVALID"]],
    ["an array where a binding belongs", (o) => { o.version.resources.bindings[0] = ["GATING_MODE", "plain_text"]; }, ["LIVE_OBSERVATION_INVALID"]],
    ["a null deployment entry", (o) => { o.deploymentsAfter.push(null); }, ["LIVE_OBSERVATION_INVALID"]],
    ["a missing version", (o) => { o.version = null; }, ["LIVE_OBSERVATION_INVALID"]],
  ])("%s", (_label, mutate, expected) => {
    const observation = fresh();
    mutate(observation);
    expect(evaluate(observation)).toEqual(expected);
  });
});

// A runner that answers like Wrangler's read-only JSON commands, recording each invocation.
function fakeRunner(answers) {
  const calls = [];
  const run = (command, args, options) => {
    calls.push({ command, args, options });
    const answer = answers[calls.length - 1];
    return typeof answer === "function" ? answer() : answer;
  };
  return { run, calls };
}
const ok = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: "" });
const genuineAnswers = () => [ok(genuineDeployments()), ok(genuineVersion(inventory)), ok(genuineDeployments())];

describe("live observation: the read itself", () => {
  it("reads deployments, the pinned version, then deployments again, with pinned name, config, account and bounds", () => {
    const { run, calls } = fakeRunner(genuineAnswers());
    expect(liveReleaseCheck({ run, now: () => NOW })).toEqual({ ok: true, problems: [] });
    const config = path.join(ROOT, "worker", "wrangler.release.toml");
    const pinned = ["--name", "catalystcash-api", "--config", config, "--json"];
    expect(calls.map((call) => call.args)).toEqual([
      ["deployments", "list", ...pinned],
      ["versions", "view", PINNED.versionId, ...pinned],
      ["deployments", "list", ...pinned],
    ]);
    for (const call of calls) {
      expect(call.command).toBe(path.join(ROOT, "node_modules", ".bin", "wrangler"));
      expect(call.options).toMatchObject({ timeout: LIVE_READ_TIMEOUT_MS, maxBuffer: LIVE_READ_MAX_OUTPUT_BYTES, killSignal: "SIGKILL" });
      expect(call.options.env).toMatchObject({ CLOUDFLARE_ACCOUNT_ID: "3dd82966616ac69a088bd19f7f96eb3d", CI: "1", WRANGLER_SEND_METRICS: "false" });
    }
  });

  it.each([
    ["authentication refused", { status: 1, stdout: "", stderr: "✘ You are not authenticated. Please run `wrangler login`. token=TEST-SECRET-VALUE-XYZ" }, "LIVE_READ_AUTH_FAILED"],
    ["permission refused", { status: 1, stdout: "", stderr: "A request to the Cloudflare API failed. Authentication error [code: 10000] 403 TEST-SECRET-VALUE-XYZ" }, "LIVE_READ_AUTH_FAILED"],
    ["timeout", { status: null, error: Object.assign(new Error("spawnSync wrangler ETIMEDOUT TEST-SECRET-VALUE-XYZ"), { code: "ETIMEDOUT" }) }, "LIVE_READ_TIMEOUT"],
    ["oversized output", { status: null, error: Object.assign(new Error("ENOBUFS"), { code: "ENOBUFS" }) }, "LIVE_READ_OUTPUT_TOO_LARGE"],
    ["missing tool", { status: null, error: Object.assign(new Error("ENOENT"), { code: "ENOENT" }) }, "LIVE_READ_FAILED"],
    ["other failure", { status: 2, stdout: "", stderr: "network unreachable TEST-SECRET-VALUE-XYZ" }, "LIVE_READ_FAILED"],
    ["unparseable output", { status: 0, stdout: "not json TEST-SECRET-VALUE-XYZ", stderr: "" }, "LIVE_READ_INVALID"],
  ])("refuses a failed read (%s) with an exact code and surfaces none of the tool's output", (_label, answer, code) => {
    for (const failing of [0, 1, 2]) {
      const answers = genuineAnswers();
      answers[failing] = answer;
      const { run, calls } = fakeRunner(answers);
      const result = liveReleaseCheck({ run, now: () => NOW });
      expect(result).toEqual({ ok: false, problems: [code] });
      expect(JSON.stringify(result)).not.toContain("TEST-SECRET-VALUE-XYZ");
      expect(calls).toHaveLength(failing + 1);
    }
  });

  it("carries a fresh read's drift through to the refusal", () => {
    const answers = genuineAnswers();
    const version = genuineVersion(inventory);
    version.resources.script.etag = "f".repeat(64);
    answers[1] = ok(version);
    const { run } = fakeRunner(answers);
    expect(liveReleaseCheck({ run, now: () => NOW })).toEqual({ ok: false, problems: ["LIVE_ETAG_DRIFT"] });
  });

  it("stamps the observation with the time it was read, never a caller's", () => {
    const { run } = fakeRunner(genuineAnswers());
    const { observation } = readLiveWorkerObservation({ run, now: () => NOW });
    expect(observation.observedAt).toBe(NOW.toISOString());
  });

  it("refuses any baseline but the accepted successor without reading anything", () => {
    for (const baseline of [structuredClone(WORKER_205_RECOVERY_BASELINE), null, {}]) {
      const { run, calls } = fakeRunner(genuineAnswers());
      expect(liveReleaseCheck({ run, baseline })).toEqual({ ok: false, problems: ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"] });
      expect(readLiveWorkerObservation({ run, baseline })).toEqual({ problems: ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"], observation: null });
      expect(evaluateLiveObservation(fresh(), { now: NOW, baseline })).toEqual(["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"]);
      expect(calls).toHaveLength(0);
    }
  });

  it("evaluates against the pinned inventory only: a caller's inventory is ignored", () => {
    const forged = structuredClone(inventory);
    forged.plainValues.GATING_MODE = "soft";
    const observation = fresh();
    binding(observation, "GATING_MODE").text = "soft";
    expect(evaluateLiveObservation(observation, { now: NOW, inventory: forged })).toEqual(["LIVE_PLAIN_VALUE_DRIFT"]);
  });

  it("owns enforcement at reserveAttestation (scope, then the one live read, before the lock); the CLI only refuses early on scope", () => {
    const source = fs.readFileSync(path.join(ROOT, "scripts/release-preflight.mjs"), "utf8");
    const cli = source.slice(source.indexOf("if (process.argv[1]"));
    const cliIndex = (text) => cli.indexOf(text);
    expect(cliIndex("releaseReadinessFor(destination)")).toBeGreaterThan(0);
    expect(cliIndex("releaseReadinessFor(destination)")).toBeLessThan(cliIndex("workerBaselinePublishProblems()"));
    expect(cliIndex("workerBaselinePublishProblems()")).toBeLessThan(cliIndex("gatherPreflightFacts({ destination })"));
    expect(cliIndex("gatherPreflightFacts({ destination })")).toBeLessThan(cliIndex("reserveAttestation({ destination, facts })"));
    expect(cli).not.toContain("liveReleaseCheck(");
    const reserve = source.slice(source.indexOf("export function reserveAttestation"), source.indexOf("export function activeReleaseAttempt"));
    const scope = reserve.indexOf("workerBaselinePublishProblems()");
    const live = reserve.indexOf("liveReleaseCheck({ root })");
    const lock = reserve.indexOf("withLedgerLock(");
    expect([scope, live, lock].every((index) => index > 0)).toBe(true);
    expect(scope).toBeLessThan(live);
    expect(live).toBeLessThan(lock);
    // One authenticated read per reservation, owned by reserveAttestation.
    expect(source.match(/liveReleaseCheck\(/g)).toHaveLength(1);
  });

  it("keeps the accepted baseline preparation-only: reservation and publish refuse on scope", () => {
    expect(WORKER_205_RECOVERY_BASELINE.acceptance).toMatchObject({ class: "LOCAL_RECEIPT_REPRODUCED_BUILD",
      scope: "SUCCESSOR_PREPARATION_AND_REVIEW", deploymentApproved: false });
    expect(workerBaselinePublishProblems()).toEqual(["WORKER_BASELINE_SCOPE_PREPARATION_ONLY"]);
  });
});

// The real wrapper, through a real subprocess: a stand-in Wrangler executable in a temporary
// root answers from a scenario file and records its invocations. No network, no credentials.
describe("live observation: the Wrangler command wrapper, end to end", () => {
  function fakeWranglerRoot(scenario) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "live-wrangler-")));
    roots.push(root);
    fs.mkdirSync(path.join(root, "worker"), { recursive: true });
    fs.copyFileSync(path.join(ROOT, "worker/wrangler.release.toml"), path.join(root, "worker/wrangler.release.toml"));
    if (scenario) {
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
    }
    return root;
  }
  const recorded = (root) => fs.readFileSync(path.join(root, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));

  it("passes a genuine live Worker read through the real subprocess, with pinned arguments and account", () => {
    const root = fakeWranglerRoot({ deployments: genuineDeployments(), version: genuineVersion(inventory) });
    expect(liveReleaseCheck({ root, now: () => new Date() })).toEqual({ ok: true, problems: [] });
    expect(recorded(root).map((call) => call.args)).toEqual([
      ["deployments", "list", "--name", "catalystcash-api", "--config", path.join(root, "worker", "wrangler.release.toml"), "--json"],
      ["versions", "view", PINNED.versionId, "--name", "catalystcash-api", "--config", path.join(root, "worker", "wrangler.release.toml"), "--json"],
      ["deployments", "list", "--name", "catalystcash-api", "--config", path.join(root, "worker", "wrangler.release.toml"), "--json"],
    ]);
    expect(recorded(root).every((call) => call.account === "3dd82966616ac69a088bd19f7f96eb3d")).toBe(true);
  });

  it("refuses drift, an authentication failure and a missing tool through the real subprocess", () => {
    const drifted = genuineVersion(inventory);
    drifted.resources.script.etag = "f".repeat(64);
    expect(liveReleaseCheck({ root: fakeWranglerRoot({ deployments: genuineDeployments(), version: drifted }), now: () => new Date() }))
      .toEqual({ ok: false, problems: ["LIVE_ETAG_DRIFT"] });
    const denied = liveReleaseCheck({ root: fakeWranglerRoot({ exit: 1, stderr: "You are not authenticated. Please run `wrangler login`. TEST-SECRET-VALUE-XYZ" }) });
    expect(denied).toEqual({ ok: false, problems: ["LIVE_READ_AUTH_FAILED"] });
    expect(JSON.stringify(denied)).not.toContain("TEST-SECRET-VALUE-XYZ");
    expect(liveReleaseCheck({ root: fakeWranglerRoot(null) })).toEqual({ ok: false, problems: ["LIVE_READ_FAILED"] });
  });
});

describe("the production reservation refuses a Worker reservation itself, unmocked", () => {
  it("refuses on preparation-only scope before any Wrangler read, leaving even the ledger directory uncreated", () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worker-reserve-scope-")));
    roots.push(root);
    const bin = path.join(root, "node_modules", ".bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "wrangler"), '#!/bin/sh\necho invoked >> "' + path.join(root, "invoked.log") + '"\nexit 1\n', { mode: 0o755 });
    const attestationDir = path.join(root, ".release-attestations");
    const facts = { head: "a".repeat(40), actualContentHash: "b".repeat(64), worktreeDirtyPaths: [],
      deployableContent: { hash: "b".repeat(64), kind: "BUNDLE", sourceHash: "c".repeat(64), reason: null,
        sourceConfig: { path: "worker/wrangler.release.toml", bytes: fs.readFileSync(path.join(ROOT, "worker/wrangler.release.toml"), "utf8") } },
      attestation: { verifiedAt: NOW.toISOString(), actor: "isolated-test", nonce: "isolated-nonce" } };
    expect(() => reserveAttestation({ root, destination: "worker", facts, attestationDir, now: NOW.toISOString(), currentFacts: () => facts }))
      .toThrow("WORKER_RESERVATION_REFUSED: WORKER_BASELINE_SCOPE_PREPARATION_ONLY");
    expect(fs.existsSync(attestationDir)).toBe(false);
    expect(fs.existsSync(path.join(root, "invoked.log"))).toBe(false);
  });
});
