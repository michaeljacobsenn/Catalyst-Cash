// Focused regressions for the two gaps the independent review found at
// 2dc4a149.
//
// P1 — output identity was read from the file it was supposed to verify.
// `candidateOutputState` accepted a directory whenever candidate.json declared
// the registered record value hash, so a payload rewritten to `catch-all: 99`
// that kept the original hash field, with status.json deleted, was reported as
// complete and the cycle returned ALREADY_COMPLETE_NOT_DUE. Expected content
// must come from the registration and the stored capture, never from the bytes
// under test.
//
// P2 — an inspection-only state authorized mutation. `openDurableState({lock:
// false})` exists so reading a state root cannot evict its owner; it must not
// be accepted as authority to run a cycle.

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
  runDurableRecordCycle,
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
    if (entry.isDirectory()) removeSealedTree(child);
    else fs.chmodSync(child, 0o600);
  }
}

function cycle(state, { fixture = { "catch-all": "2.25" }, candidate = null, args = [], env = {} } = {}) {
  const argv = ["--state-root", state, "--fixture", JSON.stringify(fixture), ...args];
  if (candidate) argv.push("--candidate", candidate);
  const run = spawnSync(process.execPath, [ENTRY, ...argv], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 180_000,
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

/** One registered candidate with its output on disk, ready to be damaged. */
function registeredWorkspace(prefix) {
  const base = workspace(prefix);
  const state = path.join(base, "state");
  const candidate = path.join(base, "candidate-1");
  const first = cycle(state, { candidate, args: ["--cycle-clock", BEFORE_EXPIRY] });
  expect(first.result.outcome).toBe(OUT.REGISTERED_CANDIDATE);
  const original = Object.fromEntries(
    fs.readdirSync(candidate).map((name) => [name, fs.readFileSync(path.join(candidate, name), "utf8")]));
  return { base, state, candidate, first, original };
}

function replay(state, candidate) {
  return cycle(state, { candidate, args: ["--cycle-clock", BEFORE_EXPIRY] });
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

describe("registered output is verified, not taken at its word", () => {
  it("accepts output only when both documents are exactly what the writer would produce", () => {
    const { state, candidate, original } = registeredWorkspace("output-intact-");
    const held = replay(state, candidate);
    expect(held.status).toBe(0);
    expect(held.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
    expect(held.result.fixtureCalls).toEqual([]);
    expect(Object.keys(original).sort()).toEqual(["candidate.json", "status.json"]);
    for (const [name, bytes] of Object.entries(original)) {
      expect(fs.readFileSync(path.join(candidate, name), "utf8")).toBe(bytes);
    }
  }, 180_000);

  it("refuses the reproduced tamper: altered record, unchanged hash field, missing status", () => {
    const { state, candidate } = registeredWorkspace("output-tamper-");
    const forged = JSON.stringify({
      recordValueHash: JSON.parse(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8")).recordValueHash,
      record: { value: { "catch-all": 99 } },
    });
    fs.writeFileSync(path.join(candidate, "candidate.json"), forged);
    fs.rmSync(path.join(candidate, "status.json"));

    const replayed = replay(state, candidate);
    expect(replayed.status).not.toBe(0);
    expect(replayed.result).toBe(null);
    expect(replayed.stderr).toContain("CANDIDATE_OUTPUT_CONFLICT");
    // The bytes under test are never overwritten by a refusal.
    expect(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8")).toBe(forged);
    expect(fs.existsSync(path.join(candidate, "status.json"))).toBe(false);
    expect(inspect(state).registeredCandidates).toHaveLength(1);
  }, 180_000);

  it("refuses an altered status document", () => {
    const { state, candidate, original } = registeredWorkspace("output-status-");
    const altered = JSON.stringify({ ...JSON.parse(original["status.json"]), active: true }, null, 2) + "\n";
    fs.writeFileSync(path.join(candidate, "status.json"), altered);
    const replayed = replay(state, candidate);
    expect(replayed.status).not.toBe(0);
    expect(replayed.stderr).toContain("CANDIDATE_OUTPUT_CONFLICT");
    expect(fs.readFileSync(path.join(candidate, "status.json"), "utf8")).toBe(altered);
  }, 180_000);

  it("refuses an unexpected extra file rather than reclaiming the directory", () => {
    const { state, candidate, original } = registeredWorkspace("output-extra-");
    fs.writeFileSync(path.join(candidate, "notes.txt"), "someone else's bytes\n");
    const replayed = replay(state, candidate);
    expect(replayed.status).not.toBe(0);
    expect(replayed.stderr).toContain("CANDIDATE_OUTPUT_CONFLICT");
    expect(fs.readFileSync(path.join(candidate, "notes.txt"), "utf8")).toBe("someone else's bytes\n");
    expect(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8")).toBe(original["candidate.json"]);
  }, 180_000);
});

describe("owned partial output is recovered, foreign output is not", () => {
  it("recovers a truncated document, because a prefix is what an interrupted write leaves", () => {
    const { state, candidate, original } = registeredWorkspace("output-truncated-");
    const whole = original["candidate.json"];
    fs.writeFileSync(path.join(candidate, "candidate.json"), whole.slice(0, Math.floor(whole.length / 2)));
    const repaired = replay(state, candidate);
    expect(repaired.status).toBe(0);
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.reason).toBe("REGISTERED_OUTPUT_WAS_INCOMPLETE");
    expect(repaired.result.fixtureCalls).toEqual([]);
    expect(repaired.result.attemptId).toBe(null);
    for (const [name, bytes] of Object.entries(original)) {
      expect(fs.readFileSync(path.join(candidate, name), "utf8")).toBe(bytes);
    }
    expect(inspect(state).registeredCandidates).toHaveLength(1);
  }, 180_000);

  it("recovers a missing second document", () => {
    const { state, candidate, original } = registeredWorkspace("output-partial-");
    fs.rmSync(path.join(candidate, "status.json"));
    const repaired = replay(state, candidate);
    expect(repaired.status).toBe(0);
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(fs.readFileSync(path.join(candidate, "status.json"), "utf8")).toBe(original["status.json"]);
  }, 180_000);

  it("recovers output interrupted between the writer's real file writes", () => {
    const base = workspace("output-writer-fault-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    const interrupted = cycle(state, {
      candidate,
      args: ["--cycle-clock", BEFORE_EXPIRY, "--fault", "materialize-partial"],
    });
    expect(interrupted.status).not.toBe(0);
    // The writer really did run and really did stop between its two writes.
    expect(fs.readdirSync(candidate)).toEqual(["candidate.json"]);
    const registered = inspect(state).registeredCandidates;
    expect(registered).toHaveLength(1);

    const repaired = replay(state, candidate);
    expect(repaired.status).toBe(0);
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.fixtureCalls).toEqual([]);
    expect(fs.readdirSync(candidate).sort()).toEqual(["candidate.json", "status.json"]);
    const written = JSON.parse(fs.readFileSync(path.join(candidate, "candidate.json"), "utf8"));
    expect(written.recordValueHash).toBe(registered[0].recordValueHash);
    expect(written.record.value["catch-all"]).toBe(2.25);
    expect(JSON.parse(fs.readFileSync(path.join(candidate, "status.json"), "utf8")).status).toBe("INACTIVE");

    // Repaired output is then accepted as complete, with no further work.
    const held = replay(state, candidate);
    expect(held.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
  }, 180_000);
});

describe("mutating entry points require ownership", () => {
  it("refuses to run a cycle on an inspection-only state", async () => {
    const base = workspace("output-unlocked-");
    const state = path.join(base, "state");
    const opened = openDurableState({ runtime, stateRoot: state, lock: false });
    try {
      await expect(runDurableRecordCycle({
        runtime,
        state: opened,
        fixtureBody: null,
        candidateDirectory: path.join(base, "candidate-1"),
      })).rejects.toMatchObject({ code: "RUN_LOCK_REQUIRED" });
    } finally {
      opened.close();
    }
    const after = inspect(state);
    expect(after.attempts).toEqual({ RUNNING: 0, COMMITTED: 0, FAILED: 0 });
    expect(after.candidateReceipts).toBe(0);
    expect(fs.existsSync(path.join(base, "candidate-1"))).toBe(false);
  }, 180_000);

  it("still allows inspection of a state root without taking its lock", () => {
    const { state } = registeredWorkspace("output-inspect-");
    const opened = openDurableState({ runtime, stateRoot: state, lock: false });
    try {
      expect(opened.ownership).toEqual({ held: false });
      expect(inspectDurableState(opened).publishedAttempts).toBe(1);
    } finally {
      opened.close();
    }
    // Inspection left the lock free, so an ordinary cycle still runs.
    const next = cycle(state, { args: ["--cycle-clock", BEFORE_EXPIRY] });
    expect(next.status).toBe(0);
    expect(next.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
  }, 180_000);
});
