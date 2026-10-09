// G3 inside the candidate runtime, prepared by the production preparation (`freshness-runtime-input.mjs
// prepare`): the anchor flags, the journaled run-gate request limit, and the cohort-registry refusal.
// The connected behaviour (a G2-prepared root, the real launcher and accounting, denial) is the exact
// lane's `freshness-pilot-g3-connected.node-test.mjs`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { candidateRuntimeRoot } from "./test-helpers/governed-pilot-release.mjs";

let runtime, run, admission, cohort;
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
const tempDir = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "g3-runtime-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
beforeAll(async () => {
  runtime = candidateRuntimeRoot();
  const load = (name) => import(pathToFileURL(path.join(runtime, name)).href);
  [run, admission, cohort] = await Promise.all([load("run.mjs"), load("lib/request-admission.mjs"), load("lib/pilot-cohort-manifest.mjs")]);
}, 120_000);

const trust = ["--release-bundle", "/tmp/bundle", "--release-binding", "/tmp/binding", "--expected-app-commit", "a".repeat(40),
  "--max-bundle-age-seconds", "600"];
const anchor = ["--pilot-anchor-manifest", "/tmp/pilot.json", "--pilot-anchor-digest", "0".repeat(64)];

describe("the anchor flags make a bounded FULL, or refuse", () => {
  it("all three flags make a FULL pilot anchor; none leaves plain FULL unchanged", () => {
    expect(run.parseRunArguments([...trust, ...anchor, "--maximum-starts", "4"])).toMatchObject({ mode: "FULL", pilotAnchor: true, maximumStarts: 4 });
    expect(run.parseRunArguments(trust)).toMatchObject({ mode: "FULL", pilotAnchor: false });
  });

  it("refuses a partial set, an allowance outside 1–40, and any other mode", () => {
    for (const args of [[...trust, ...anchor], [...trust, "--maximum-starts", "4"], [...trust, ...anchor, "--maximum-starts", "0"],
      [...trust, ...anchor, "--maximum-starts", "41"], [...trust, ...anchor, "--maximum-starts", "two"],
      [...trust, ...anchor, "--maximum-starts", "4", "--bounded-pilot-manifest", "/tmp/p", "--bounded-pilot-digest", "0".repeat(64)],
      ["--coverage-sync", ...trust, ...anchor, "--maximum-starts", "4"]]) {
      expect(() => run.parseRunArguments(args), args.join(" ")).toThrow(expect.objectContaining({ code: expect.stringMatching(/^(RUN_ARGUMENT_INVALID|DIAGNOSTIC_SCOPE_REQUIRED)$/u) }));
    }
  });

  it("refuses an anchor without an explicitly named isolated root before any ledger exists", () => {
    const dir = tempDir();
    const env = { ...process.env };
    delete env.WATCHER_STATE_DIR;
    const result = spawnSync(process.execPath, [path.join(runtime, "run.mjs"), ...trust, ...anchor, "--maximum-starts", "4"],
      { cwd: runtime, env: { ...env, HOME: dir }, encoding: "utf8", timeout: 60_000 });
    expect(result.status).not.toBe(0);
    // Refused first, before the governed release or the manifest (neither exists here) is read.
    expect(result.stderr).toMatch(/explicitly named isolated pilot root/u);
    expect(result.stderr).not.toMatch(/release binding|BOUNDED_PILOT/u);
    // HOME is disposable here, so even the default custody path it would derive is inside it.
    expect(fs.existsSync(path.join(dir, ".codex", "automations", "catalyst-cash-catalog-refresh", "trust", "catalog", "control-v19", "catalog-control.sqlite"))).toBe(false);
  });
});

describe("the custody refusal is by real path (review S2)", () => {
  it("refuses an alias of, a case variant of, or a root inside the FULL custody, before any ledger is opened", () => {
    const home = tempDir();
    const custody = path.join(home, ".codex", "automations", "catalyst-cash-catalog-refresh", "trust", "catalog", "control-v19");
    fs.mkdirSync(path.join(custody, "inner"), { recursive: true });
    const alias = path.join(home, "alias"); fs.symlinkSync(custody, alias);
    const variant = custody.replace("control-v19", "CONTROL-V19");
    for (const root of [alias, variant, path.join(custody, "inner"), path.join(home, "absent")]) {
      const result = spawnSync(process.execPath, [path.join(runtime, "run.mjs"), ...trust, ...anchor, "--maximum-starts", "4"],
        { cwd: runtime, env: { ...process.env, HOME: home, WATCHER_STATE_DIR: root }, encoding: "utf8", timeout: 60_000 });
      expect(result.status, root).not.toBe(0);
      expect(result.stderr, root).toMatch(/explicitly named isolated pilot root/u);
      expect(fs.existsSync(path.join(custody, "catalog-control.sqlite"))).toBe(false);
    }
  });
});

describe("the run gate's request limit is lowered, journaled, and enforced before a start", () => {
  it("journals the limit in force and refuses start N+1 at the gate", async () => {
    const dir = tempDir();
    const gate = admission.createRequestAdmissionControl(dir, { kind: "FULL", requestLimit: 1 });
    const slot = await gate.enter("https://first.example/a", "source-a", Date.now() + 10_000);
    slot.finish({ status: 200, bytes: Buffer.from("x") }, null);
    await expect(gate.enter("https://second.example/b", "source-b", Date.now() + 10_000)).rejects.toThrow("ADMISSION_REQUEST_LIMIT");
    const journal = fs.readFileSync(path.join(dir, admission.REQUEST_JOURNAL_NAME), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    expect(journal.map((entry) => entry.type)).toEqual(["LIMITS", "STARTED", "SETTLED"]);
    expect(journal[0]).toMatchObject({ kind: "FULL", requests: 1 });
  });

  it("a lowered ceiling also bounds address lookups: the pre-check refuses before resolution (review B1)", async () => {
    const gate = admission.createRequestAdmissionControl(tempDir(), { kind: "FULL", requestLimit: 2 });
    const outcomes = await gate.source("source-a", async () => {
      const context = admission.admissionContext();
      const tries = [];
      for (let index = 0; index < 3; index += 1) {
        try { context.preflight(); tries.push("resolve"); } catch (error) { tries.push(error.message); }
      }
      return tries;
    });
    // Two lookups admitted (even though neither became a start), the third refused before it happens.
    expect(outcomes).toEqual(["resolve", "resolve", "ADMISSION_REQUEST_LIMIT"]);
    expect(gate.resolutionCount()).toBe(2);
    expect(gate.startedCount()).toBe(0);
    // Plain FULL (no lowered ceiling) has no pre-check: its behaviour is unchanged.
    const plain = admission.createRequestAdmissionControl(tempDir(), { kind: "FULL" });
    expect(await plain.source("source-a", async () => admission.admissionContext().preflight)).toBeUndefined();
  });

  it("can only lower the ceiling", () => {
    for (const requestLimit of [0, 41, 1.5, "2"]) {
      expect(() => admission.createRequestAdmissionControl(tempDir(), { kind: "FULL", requestLimit })).toThrow(/ADMISSION_REQUEST_LIMIT_INVALID/u);
    }
    const dir = tempDir();
    admission.createRequestAdmissionControl(dir, { kind: "FULL" });
    expect(JSON.parse(fs.readFileSync(path.join(dir, admission.REQUEST_JOURNAL_NAME), "utf8").split("\n")[0]).requests).toBe(40);
  });
});

describe("the anchor's registry must be exactly the cohort", () => {
  const ledger = (ids) => ({ db: { prepare: () => ({ all: () => ids.map((source_id) => ({ source_id })) }) } });
  const manifest = { sources: [{ sourceId: "pilot-registration:b" }, { sourceId: "pilot-registration:a" }] };
  it("accepts exactly the cohort and refuses an extra, a missing or another source", () => {
    expect(() => cohort.assertPilotRegistryIsCohort(ledger(["pilot-registration:a", "pilot-registration:b"]), manifest)).not.toThrow();
    for (const ids of [["pilot-registration:a", "pilot-registration:b", "governed:x"], ["pilot-registration:a"],
      ["pilot-registration:a", "record-discovery:b"]]) {
      expect(() => cohort.assertPilotRegistryIsCohort(ledger(ids), manifest)).toThrow(expect.objectContaining({ code: "PILOT_ANCHOR_REGISTRY_NOT_COHORT" }));
    }
  });
});
