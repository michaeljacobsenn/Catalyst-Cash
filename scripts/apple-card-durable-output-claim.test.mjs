// Focused regressions for partial-output ownership at 987fb081.
//
// The previous correction proved *what* a candidate directory should contain
// and then treated any prefix of that content as this system's own interrupted
// write. Byte equality is an integrity observation about content; it says
// nothing about who created the path. So a stranger's directory holding
// `candidate.json` with the single byte `{` was reclaimed and overwritten, and
// an empty directory left behind after allocation could not be recovered at all
// because nothing recorded that we had allocated it.
//
// Ownership now comes from an exclusive, durable, attempt-bound claim written
// in the state root at the moment the writer allocates the directory. A path
// with no claim is somebody else's, whatever it happens to contain.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DURABLE_LIFECYCLE_OUTCOMES as OUT,
  inspectDurableState,
  loadDurableRuntime,
  openDurableState,
} from "./apple-card-durable-lifecycle.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "scripts/apple-card-durable-lifecycle.mjs");
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const temporaryDirectories = [];
let runtime;

function workspace(prefix) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(directory);
  return directory;
}

function removeSealedTree(target) {
  let entries;
  try {
    fs.chmodSync(target, 0o700);
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const child = path.join(target, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeSealedTree(child);
  }
}

function cycle(state, { fixture = { "catch-all": "2.25" }, candidate = null, args = [] } = {}) {
  const argv = ["--state-root", state, "--fixture", JSON.stringify(fixture),
    "--cycle-clock", BEFORE_EXPIRY, ...args];
  if (candidate) argv.push("--candidate", candidate);
  const run = spawnSync(process.execPath, [ENTRY, ...argv], {
    cwd: ROOT, encoding: "utf8", timeout: 180_000,
  });
  const head = run.stdout.split("\nDURABLE RECORD CYCLE")[0].trim();
  return {
    status: run.status,
    stderr: run.stderr,
    result: head.startsWith("{") ? JSON.parse(head) : null,
  };
}

function inspect(state) {
  const opened = openDurableState({ runtime, stateRoot: state, lock: false });
  try {
    return inspectDurableState(opened);
  } finally {
    opened.close();
  }
}

function listing(directory) {
  return fs.readdirSync(directory).sort();
}

/** A directory this system provably allocated, left empty by an interruption. */
function claimedEmptyOutput(prefix) {
  const base = workspace(prefix);
  const state = path.join(base, "state");
  const candidate = path.join(base, "candidate-1");
  const run = cycle(state, { candidate, args: ["--fault", "allocate"] });
  expect(run.status).not.toBe(0);
  expect(fs.existsSync(candidate)).toBe(true);
  expect(listing(candidate)).toEqual([]);
  return { base, state, candidate };
}

/** A completed candidate whose output is on disk and claimed. */
function completedOutput(prefix) {
  const base = workspace(prefix);
  const state = path.join(base, "state");
  const candidate = path.join(base, "candidate-1");
  const run = cycle(state, { candidate });
  expect(run.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
  const bytes = Object.fromEntries(
    listing(candidate).map((name) => [name, fs.readFileSync(path.join(candidate, name), "utf8")]));
  return { base, state, candidate, bytes };
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
}, 180_000);

afterAll(() => {
  for (const directory of temporaryDirectories) {
    removeSealedTree(directory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("a pre-existing path is never claimed by content alone", () => {
  it.each([
    ["a one-byte JSON prefix", { "candidate.json": "{" }],
    ["an empty file", { "candidate.json": "" }],
    ["nothing at all", {}],
  ])("refuses a foreign output directory holding %s", (_label, files) => {
    const base = workspace("claim-foreign-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    fs.mkdirSync(candidate, { recursive: true });
    for (const [name, body] of Object.entries(files)) {
      fs.writeFileSync(path.join(candidate, name), body);
    }

    const run = cycle(state, { candidate });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/CANDIDATE_OUTPUT_(CONFLICT|UNCLAIMED)/);
    // Nothing at that path was read as ours, so nothing at that path changed.
    expect(listing(candidate)).toEqual(Object.keys(files).sort());
    for (const [name, body] of Object.entries(files)) {
      expect(fs.readFileSync(path.join(candidate, name), "utf8")).toBe(body);
    }
    const after = inspect(state);
    expect(after.publishedAttempts).toBe(0);
    expect(after.registeredCandidates).toEqual([]);
  }, 180_000);

  it("refuses a foreign directory even when its bytes are exactly right", () => {
    const donor = completedOutput("claim-donor-");
    const base = workspace("claim-matching-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    fs.mkdirSync(candidate, { recursive: true });
    for (const [name, body] of Object.entries(donor.bytes)) {
      fs.writeFileSync(path.join(candidate, name), body);
    }

    const run = cycle(state, { candidate });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/CANDIDATE_OUTPUT_(CONFLICT|UNCLAIMED)/);
    for (const [name, body] of Object.entries(donor.bytes)) {
      expect(fs.readFileSync(path.join(candidate, name), "utf8")).toBe(body);
    }
    expect(inspect(state).publishedAttempts).toBe(0);
  }, 180_000);
});

describe("independently owned output recovers from every interruption point", () => {
  it("recovers a directory interrupted immediately after allocation", () => {
    const { state, candidate } = claimedEmptyOutput("claim-allocate-");
    const registered = inspect(state).registeredCandidates;

    const repaired = cycle(state, { candidate });
    expect(repaired.status).toBe(0);
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.fixtureCalls).toEqual([]);
    expect(repaired.result.attemptId).toBe(null);
    expect(listing(candidate)).toEqual(["candidate.json", "status.json"]);
    const after = inspect(state);
    expect(after.registeredCandidates).toHaveLength(registered.length);
    expect(after.candidateReceipts).toBe(inspect(state).candidateReceipts);
    expect(JSON.parse(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8"))
      .record.value["catch-all"]).toBe(2.25);
  }, 180_000);

  it("recovers a first document interrupted mid-write", () => {
    const { state, candidate, bytes } = completedOutput("claim-firstwrite-");
    const whole = bytes["candidate.json"];
    fs.writeFileSync(path.join(candidate, "candidate.json"), whole.slice(0, 40));
    fs.rmSync(path.join(candidate, "status.json"));

    const repaired = cycle(state, { candidate });
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.fixtureCalls).toEqual([]);
    expect(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8")).toBe(whole);
    expect(fs.readFileSync(path.join(candidate, "status.json"), "utf8")).toBe(bytes["status.json"]);
  }, 180_000);

  it("recovers a directory interrupted between the two documents", () => {
    const base = workspace("claim-between-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    const interrupted = cycle(state, { candidate, args: ["--fault", "materialize-partial"] });
    expect(interrupted.status).not.toBe(0);
    expect(listing(candidate)).toEqual(["candidate.json"]);

    const repaired = cycle(state, { candidate });
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.fixtureCalls).toEqual([]);
    expect(listing(candidate)).toEqual(["candidate.json", "status.json"]);
  }, 180_000);

  it("recovers a last document interrupted before completion", () => {
    const { state, candidate, bytes } = completedOutput("claim-lastwrite-");
    fs.writeFileSync(path.join(candidate, "status.json"), bytes["status.json"].slice(0, 20));

    const repaired = cycle(state, { candidate });
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(fs.readFileSync(path.join(candidate, "status.json"), "utf8")).toBe(bytes["status.json"]);
    // Recovery neither acquires nor registers again.
    expect(repaired.result.fixtureCalls).toEqual([]);
    expect(inspect(state).registeredCandidates).toHaveLength(1);
  }, 180_000);
});

describe("symlinks are refused before anything is reclaimed", () => {
  it("refuses a symlinked entry inside an owned directory without following it", () => {
    const { base, state, candidate } = claimedEmptyOutput("claim-symlink-entry-");
    const outside = path.join(base, "outside.json");
    fs.writeFileSync(outside, "outside stays unchanged\n");
    fs.symlinkSync(outside, path.join(candidate, "candidate.json"));

    const run = cycle(state, { candidate });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("CANDIDATE_OUTPUT_CONFLICT");
    expect(fs.readFileSync(outside, "utf8")).toBe("outside stays unchanged\n");
    expect(fs.lstatSync(path.join(candidate, "candidate.json")).isSymbolicLink()).toBe(true);
  }, 180_000);

  it("refuses a symlinked output root before allocating anything", () => {
    const base = workspace("claim-symlink-root-");
    const state = path.join(base, "state");
    const real = path.join(base, "real-parent");
    fs.mkdirSync(real);
    fs.symlinkSync(real, path.join(base, "linked-parent"));

    const run = cycle(state, { candidate: path.join(base, "linked-parent", "candidate-1") });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/CANDIDATE_OUTPUT_(PATH_UNSAFE|CONFLICT)/);
    expect(listing(real)).toEqual([]);
    expect(inspect(state).publishedAttempts).toBe(0);
  }, 180_000);
});
