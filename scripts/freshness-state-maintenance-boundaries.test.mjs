// The boundaries of the maintenance sweeps, and four reproduced defects.
//
// Round one validated what it found *inside* each cleanup root and forgot to
// validate the root itself. `readdirSync` on a symlinked root has already
// followed the link by the time any child is examined with `lstat`, so every
// per-entry safety check ran against paths outside the state root and reported
// them as ordinary. Deletion followed.
//
// The third defect is the same shape in the time dimension. The age guard is a
// comparison, every comparison against NaN is false, and `mtimeMs >= NaN` false
// means "expired". An unvalidated window did not weaken the guard, it inverted
// it. Validation therefore has to be a precondition of the whole pass rather
// than a guard inside it: nothing may be recovered, swept or removed until the
// clock and the window are known to be usable.
//
// The fourth is about what the pass says afterwards. A refusal or an unsafe
// path in the new sweeps was invisible in the reported issues, so a state that
// had stopped reclaiming anything looked identical to one that was healthy.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DIAGNOSTIC_CAPTURE_DIRECTORY,
  MAINTENANCE_RETENTION,
  runStateMaintenance,
} from "./freshness-state-maintenance.mjs";
import {
  OUTPUT_CLAIM_DIRECTORY,
  loadDurableRuntime,
  openDurableState,
} from "./apple-card-durable-lifecycle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const LIFECYCLE = path.join(ROOT, "scripts/apple-card-durable-lifecycle.mjs");
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const DAY_MS = 86_400_000;
const EXPIRED = MAINTENANCE_RETENTION.diagnosticRetentionDays + 30;
const temporaryDirectories = [];
let runtime;

function workspace(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return { base: created, stateRoot: path.join(created, "a3"), candidate: path.join(created, "candidate") };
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

function cycle(space, { candidate = null, args = [] } = {}) {
  const argv = ["--state-root", space.stateRoot,
    "--fixture", JSON.stringify({ "catch-all": "2.25" }),
    "--cycle-clock", BEFORE_EXPIRY, ...args];
  if (candidate) argv.push("--candidate", candidate);
  const run = spawnSync(process.execPath, [LIFECYCLE, ...argv], {
    cwd: ROOT, encoding: "utf8", timeout: 240_000,
  });
  const head = run.stdout.split("\nDURABLE RECORD CYCLE")[0].trim();
  return { status: run.status, stderr: run.stderr, result: head.startsWith("{") ? JSON.parse(head) : null };
}

function maintain(space, options = {}) {
  const opened = openDurableState({ runtime, stateRoot: space.stateRoot });
  try {
    return runStateMaintenance(opened, options);
  } finally {
    opened.close();
  }
}

function listing(directory) {
  try {
    return fs.readdirSync(directory).sort();
  } catch {
    return [];
  }
}

function captureRoot(space) {
  return path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
}

function age(target, days) {
  const when = new Date(Date.now() - days * DAY_MS);
  fs.utimesSync(target, when, when);
}

/** Every regular file under a tree, relative and sorted. A byte-level census. */
function census(root) {
  const found = [];
  const walk = (directory, prefix) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) => (left.name < right.name ? -1 : 1))) {
      const target = path.join(directory, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) found.push(`${relative} -> link`);
      else if (stat.isDirectory()) walk(target, relative);
      else found.push(`${relative} (${stat.size})`);
    }
  };
  walk(root, "");
  return found;
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
}, 180_000);

afterAll(() => {
  for (const created of temporaryDirectories) {
    removeSealedTree(created);
    fs.rmSync(created, { recursive: true, force: true });
  }
});

describe("a cleanup root outside the state is never followed", () => {
  it("deletes nothing when the capture root is a symlink", () => {
    const space = workspace("boundary-capture-link-");
    expect(cycle(space).status).toBe(0);
    // The captures move outside the state root and the root becomes a link to
    // them. Every entry is a real, terminal, unpinned, expired attempt of this
    // state, so nothing but the root itself stands between the sweep and bytes
    // it has no business deleting.
    const captures = path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
    const outside = path.join(space.base, "outside-the-state-root");
    fs.renameSync(captures, outside);
    for (const name of listing(outside)) age(path.join(outside, name), EXPIRED);
    fs.symlinkSync(outside, captures);
    expect(listing(outside).length).toBeGreaterThan(0);

    const before = census(outside);
    const report = maintain(space);

    expect(report.diagnosticCaptures.removed).toEqual([]);
    expect(report.diagnosticCaptures.deferred).toBe(true);
    expect(report.diagnosticCaptures.reason).toBe("ROOT_UNSAFE");
    expect(census(outside)).toEqual(before);
    expect(fs.lstatSync(captures).isSymbolicLink()).toBe(true);
  }, 300_000);

  it("deletes nothing when the claim root is a symlink", () => {
    const space = workspace("boundary-claim-link-");
    expect(cycle(space, { candidate: space.candidate }).status).toBe(0);
    // Real claims, genuinely eligible — the output they name is gone and they
    // are past the window — relocated outside the state root behind a link.
    fs.rmSync(space.candidate, { recursive: true, force: true });
    const claims = path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY);
    const outside = path.join(space.base, "outside-the-state-root");
    fs.renameSync(claims, outside);
    for (const name of listing(outside)) age(path.join(outside, name), EXPIRED);
    fs.symlinkSync(outside, claims);
    expect(listing(outside).length).toBeGreaterThan(0);

    const before = census(outside);
    const report = maintain(space);

    expect(report.outputClaims.removed).toEqual([]);
    expect(report.outputClaims.deferred).toBe(true);
    expect(report.outputClaims.reason).toBe("ROOT_UNSAFE");
    expect(census(outside)).toEqual(before);
  }, 300_000);

  it("deletes nothing when an ancestor inside the state root is a symlink", () => {
    const space = workspace("boundary-ancestor-link-");
    expect(cycle(space).status).toBe(0);
    const captures = path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
    const moved = path.join(space.base, "relocated-captures");
    fs.renameSync(captures, moved);
    for (const name of listing(moved)) age(path.join(moved, name), EXPIRED);
    fs.symlinkSync(moved, captures);

    const before = census(moved);
    expect(maintain(space).diagnosticCaptures.deferred).toBe(true);
    expect(census(moved)).toEqual(before);
  }, 300_000);
});

describe("time and retention inputs are validated before anything mutates", () => {
  let space;
  let attemptId;

  beforeAll(() => {
    space = workspace("boundary-inputs-");
    expect(cycle(space, { candidate: space.candidate }).status).toBe(0);
    attemptId = listing(path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY))[0];
    expect(attemptId).toBeTruthy();
  }, 300_000);

  it("refuses an invalid retention window before touching anything", () => {
    // The captures here are fresh. With an unvalidated window the age guard
    // inverts and deletes exactly the bytes it exists to protect.
    const before = census(space.stateRoot);
    expect(() => maintain(space, { diagnosticRetentionDays: Number.NaN }))
      .toThrow(/retention days/);
    expect(census(space.stateRoot)).toEqual(before);
    expect(listing(path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY))).toContain(attemptId);
  });

  it("refuses a window outside the runtime's own bounds", () => {
    for (const days of [0, -1, 3661, 1.5, "90"]) {
      const before = census(space.stateRoot);
      expect(() => maintain(space, { diagnosticRetentionDays: days })).toThrow(/retention days/);
      expect(census(space.stateRoot)).toEqual(before);
    }
  });

  it("refuses an invalid clock before recovery or any sweep", () => {
    for (const now of [Number.NaN, Infinity, "2026-09-09", null]) {
      const before = census(space.stateRoot);
      expect(() => maintain(space, { now })).toThrow(/clock/);
      expect(census(space.stateRoot)).toEqual(before);
    }
  });

  it("still performs eligible maintenance once the inputs are valid", () => {
    age(path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY, attemptId), EXPIRED);
    const report = maintain(space);
    expect(report.diagnosticCaptures.removed).toEqual([attemptId]);
  });
});

describe("the reported issues cover both the old and the new sweeps", () => {
  it("reports issues from the new sweeps, not only the old ones", () => {
    const space = workspace("boundary-issues-");
    expect(cycle(space).status).toBe(0);
    // An unsafe entry the existing sweeps never look at.
    fs.symlinkSync(space.base, path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY, "linked"));
    const report = maintain(space);
    expect(report.diagnosticCaptures.unsafeEntries).toBeGreaterThan(0);
    // The old sweeps saw nothing wrong, so an issue here can only come from
    // the new ones.
    expect(runtime.retentionIssueCodes(report.capture, report.operational)).toEqual([]);
    expect(report.issues).toContain("RETENTION_UNSAFE_ENTRY");
    expect(report.health.issueCodes).toContain("RETENTION_UNSAFE_ENTRY");
    expect(report.health.clean).toBe(false);
  }, 300_000);

  it("reports a refused sweep as a deferred prune", () => {
    const space = workspace("boundary-issues-deferred-");
    expect(cycle(space).status).toBe(0);
    const captures = path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
    fs.rmSync(captures, { recursive: true, force: true });
    fs.symlinkSync(space.base, captures);
    const report = maintain(space);
    expect(report.issues).toContain("RETENTION_PRUNE_DEFERRED");
    expect(report.health.clean).toBe(false);
  }, 300_000);
});

describe("residue this package cannot attribute is reported, never deleted", () => {
  it("leaves the runtime's own flat diagnostic captures alone", () => {
    const space = workspace("boundary-unattributed-");
    expect(cycle(space).status).toBe(0);
    // The shape `run.mjs` writes for a DIAGNOSTIC run: a flat per-request file
    // at the capture root, carrying a request counter rather than an attempt.
    const captures = path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
    const flat = path.join(captures, "1.bin");
    fs.writeFileSync(flat, "raw body from a runtime diagnostic run", { mode: 0o600 });
    age(flat, EXPIRED);
    const report = maintain(space);
    expect(report.diagnosticCaptures.unattributed).toEqual(["1.bin"]);
    expect(report.diagnosticCaptures.unsafeEntries).toBe(0);
    expect(fs.existsSync(flat)).toBe(true);
  }, 300_000);
});

describe("what the existing sweeps cannot reclaim, measured rather than asserted", () => {
  it("keeps every attempt artifact pinned by its own open incident row", () => {
    const space = workspace("boundary-incident-pin-");
    expect(cycle(space, { candidate: space.candidate }).status).toBe(0);
    const opened = openDurableState({ runtime, stateRoot: space.stateRoot, lock: false });
    let pinned;
    let openRows;
    try {
      pinned = opened.ledger.retentionPins().attemptIds;
      openRows = opened.ledger.db.prepare(
        "SELECT category, status, attempt_id FROM events WHERE attempt_id IS NOT NULL").all();
    } finally {
      opened.close();
    }
    // Every executed cycle enqueues a row naming itself, and that row is what
    // pins the attempt. Nothing here acknowledges it -- acknowledgement needs a
    // registered evidence packet and is authority this path does not hold.
    expect(openRows.map((row) => row.status)).toContain("PENDING");
    expect(pinned).toContain(openRows[0].attempt_id);

    // Age everything the existing sweeps look at, then run a pass.
    const attempts = path.join(space.stateRoot, "artifacts", "attempts");
    for (const name of listing(attempts)) age(path.join(attempts, name), EXPIRED + 400);
    for (const name of listing(captureRoot(space))) age(path.join(captureRoot(space), name), EXPIRED);
    const report = maintain(space);

    // The measured limitation: the existing sweep reclaims none of it, however
    // old, because the pin outlives the window and only acknowledgement clears
    // the pin.
    expect(report.operational.removedAttempts).toBe(0);
    expect(report.operational.retainedPins.attemptIds).toBeGreaterThan(0);
    // The new sweeps are not held by that row, and do reclaim -- which is the
    // whole difference the narrowing makes, and why it was narrowed.
    expect(report.diagnosticCaptures.removed.length).toBeGreaterThan(0);
    // Ownership of the surviving output is untouched by any of it.
    expect(listing(path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY)).length).toBe(1);
  }, 300_000);
});
