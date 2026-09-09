// Three-cycle regression for repair ownership at 83db226e.
//
// Repair allocated output and then forgot to say so. `repairRegisteredOutput`
// passed `registration.repairClaimAttemptId`, a property nothing ever sets, so
// the missing-directory branch allocated with `attemptId` null and wrote no
// claim. The repair looked fine — output present, zero requests — and the very
// next cycle refused that output as OUTPUT_DIRECTORY_NOT_CLAIMED.
//
// Every scenario here runs failure -> repair -> replay, because a repair that
// is not accepted by the following cycle has not finished. The trusted identity
// is the attempt the ledger says published the registration, never anything the
// registration document claims about itself.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DURABLE_LIFECYCLE_OUTCOMES as OUT,
  OUTPUT_CLAIM_DIRECTORY,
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
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeSealedTree(path.join(target, entry.name));
  }
}

function cycle(state, { candidate = null, args = [] } = {}) {
  const argv = ["--state-root", state, "--fixture", JSON.stringify({ "catch-all": "2.25" }),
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

function claims(state) {
  const root = path.join(state, OUTPUT_CLAIM_DIRECTORY);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).sort()
    .map((name) => ({ name, ...JSON.parse(fs.readFileSync(path.join(root, name), "utf8")) }));
}

/**
 * The check the previous package was missing: a repair is only finished when
 * the next cycle accepts its output, costs nothing and registers nothing.
 */
function expectSettled(state, candidate, registeredBefore) {
  const replay = cycle(state, { candidate });
  expect(replay.status).toBe(0);
  expect(replay.result.outcome).toBe(OUT.ALREADY_COMPLETE_NOT_DUE);
  expect(replay.result.fixtureCalls).toEqual([]);
  expect(replay.result.attemptId).toBe(null);
  const after = inspect(state);
  expect(after.registeredCandidates).toHaveLength(registeredBefore.length);
  expect(after.candidateReceipts).toBe(registeredBefore.receipts);
  expect(fs.readdirSync(candidate).sort()).toEqual(["candidate.json", "status.json"]);
  return after;
}

function snapshotRegistrations(state) {
  const after = inspect(state);
  const list = after.registeredCandidates;
  list.receipts = after.candidateReceipts;
  return list;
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

describe("failure, repair and replay complete without a second request", () => {
  it("repairs output that was never allocated, and the next cycle accepts it", () => {
    const base = workspace("repair-claim-missing-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");

    // Cycle 1: the registration publishes, then materialization fails before
    // the writer ever allocates, so there is no directory and no claim.
    const failed = cycle(state, { candidate, args: ["--fault", "materialize"] });
    expect(failed.status).not.toBe(0);
    expect(fs.existsSync(candidate)).toBe(false);
    expect(claims(state)).toEqual([]);
    const registered = snapshotRegistrations(state);
    expect(registered).toHaveLength(1);

    // Cycle 2: repair allocates the output and must record the claim under the
    // attempt the ledger says registered it.
    const repaired = cycle(state, { candidate });
    expect(repaired.status).toBe(0);
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.reason).toBe("REGISTERED_OUTPUT_WAS_MISSING");
    expect(repaired.result.fixtureCalls).toEqual([]);
    const recorded = claims(state);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].attemptId).toBe(registered[0].attemptId);
    expect(recorded[0].directory).toBe(candidate);
    expect(recorded[0].recordValueHash).toBe(registered[0].recordValueHash);

    // Cycle 3: the repaired output is this state's own and is accepted.
    expectSettled(state, candidate, registered);
  }, 240_000);

  it("repairs an interrupted allocation and preserves the claim it already had", () => {
    const base = workspace("repair-claim-allocate-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");

    const failed = cycle(state, { candidate, args: ["--fault", "allocate"] });
    expect(failed.status).not.toBe(0);
    expect(fs.readdirSync(candidate)).toEqual([]);
    const before = claims(state);
    expect(before).toHaveLength(1);
    const registered = snapshotRegistrations(state);

    const repaired = cycle(state, { candidate });
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.fixtureCalls).toEqual([]);
    // The original claim is the ownership record; recovery keeps it rather than
    // minting a second one for the same directory.
    const after = claims(state);
    expect(after).toHaveLength(1);
    expect(after[0].claimedAt).toBe(before[0].claimedAt);
    expect(after[0].attemptId).toBe(before[0].attemptId);

    expectSettled(state, candidate, registered);
  }, 240_000);

  it("repairs a partial document write and preserves the claim it already had", () => {
    const base = workspace("repair-claim-partial-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");

    const failed = cycle(state, { candidate, args: ["--fault", "materialize-partial"] });
    expect(failed.status).not.toBe(0);
    expect(fs.readdirSync(candidate)).toEqual(["candidate.json"]);
    const before = claims(state);
    expect(before).toHaveLength(1);
    const registered = snapshotRegistrations(state);

    const repaired = cycle(state, { candidate });
    expect(repaired.result.outcome).toBe(OUT.REPAIRED_CANDIDATE_OUTPUT);
    expect(repaired.result.reason).toBe("REGISTERED_OUTPUT_WAS_INCOMPLETE");
    expect(repaired.result.repaired.reclaimedFiles).toEqual(["candidate.json"]);
    const after = claims(state);
    expect(after).toHaveLength(1);
    expect(after[0].claimedAt).toBe(before[0].claimedAt);

    expectSettled(state, candidate, registered);
  }, 240_000);
});

describe("a repair claim proves the registration it belongs to", () => {
  it("binds the claim to the registered attempt, record value and documents", () => {
    const base = workspace("repair-claim-binding-");
    const state = path.join(base, "state");
    const candidate = path.join(base, "candidate-1");
    cycle(state, { candidate, args: ["--fault", "materialize"] });
    cycle(state, { candidate });

    const [claim] = claims(state);
    const [registration] = inspect(state).registeredCandidates;
    expect(claim.attemptId).toBe(registration.attemptId);
    expect(claim.stateRoot).toBe(fs.realpathSync(state));
    expect(claim.realParent).toBe(path.dirname(candidate));
    expect(claim.evidenceRowsHash).toBe(registration.document.evidenceRowsHash);
    // The digests describe the bytes that are actually on disk.
    for (const [name, digest] of Object.entries(claim.documentHashes)) {
      expect(runtime.sha256Hex(fs.readFileSync(path.join(candidate, name), "utf8"))).toBe(digest);
    }
  }, 240_000);
});
