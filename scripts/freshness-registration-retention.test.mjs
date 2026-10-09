import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadDurableRuntime, openDurableState, readRegisteredCandidates,
  OUTPUT_CLAIM_DIRECTORY } from "./apple-card-durable-lifecycle.mjs";
import { runStateMaintenance } from "./freshness-state-maintenance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = [];
let runtime;
beforeAll(async () => { runtime = await loadDurableRuntime(); }, 180_000);

function unseal(directory) {
  fs.chmodSync(directory, 0o700);
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) unseal(path.join(directory, entry.name));
  }
}
afterAll(() => {
  for (const directory of temporary) {
    unseal(directory);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function cycle(stateRoot, candidate) {
  const run = spawnSync(process.execPath, ["scripts/apple-card-durable-lifecycle.mjs",
    "--state-root", stateRoot, "--candidate", candidate,
    "--fixture", JSON.stringify({ "catch-all": "2.25" }),
    "--cycle-clock", "2026-07-10T18:00:00.000Z"],
  { cwd: ROOT, encoding: "utf8", timeout: 240_000 });
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout.split("\nDURABLE RECORD CYCLE")[0].trim());
}

it.each(["missing", "unreadable", "malformed", "null", "tampered-directory"])(
  "retains ownership through %s registration, restoration and replay", (damage) => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "registration-retention-")));
    temporary.push(base);
    const stateRoot = path.join(base, "state");
    const candidate = path.join(base, "candidate");
    cycle(stateRoot, candidate);
    let state = openDurableState({ runtime, stateRoot });
    let row;
    try {
      expect(readRegisteredCandidates(state)).toHaveLength(1);
      expect(readRegisteredCandidates(state)[0].sha256Verified).toBe(true);
      row = state.ledger.db.prepare(`SELECT a.attempt_id AS attemptId,
        a.artifact_path AS artifactPath, f.sha256 AS sha256
        FROM attempts a JOIN artifacts f ON f.attempt_id = a.attempt_id
        WHERE f.name = 'catalog-record-candidate.json'`).get();
    } finally { state.close(); }
    const registration = path.join(row.artifactPath, "catalog-record-candidate.json");
    const original = fs.readFileSync(registration);
    const mode = fs.statSync(registration).mode & 0o777;
    const claim = path.join(stateRoot, OUTPUT_CLAIM_DIRECTORY, `${row.attemptId}.json`);
    const claimBytes = fs.readFileSync(claim);
    const old = new Date(Date.now() - 120 * 86_400_000);
    fs.utimesSync(claim, old, old);
    const aside = `${candidate}-aside`;
    fs.renameSync(candidate, aside);
    // Damage disposable evidence only; never change the ledger's registered hash.
    fs.chmodSync(row.artifactPath, 0o700);
    if (damage === "missing") fs.unlinkSync(registration);
    else if (damage === "unreadable") fs.chmodSync(registration, 0);
    else {
      fs.chmodSync(registration, 0o600);
      const damaged = damage === "malformed" ? "{ invalid json"
        : damage === "null" ? "null"
          : JSON.stringify({ ...JSON.parse(original), candidateDirectory: `${candidate}-forged` });
      fs.writeFileSync(registration, damaged);
    }
    if (damage === "unreadable") expect(() => fs.readFileSync(registration)).toThrow();
    const damagedBytes = ["missing", "unreadable"].includes(damage)
      ? null : fs.readFileSync(registration);
    try {
      // Reopen on each pass: unknown references must survive restart, not just memory.
      for (let pass = 0; pass < 2; pass += 1) {
        state = openDurableState({ runtime, stateRoot });
        try {
          const report = runStateMaintenance(state);
          expect(report.outputClaims.removed).toEqual([]);
          expect(fs.readFileSync(claim)).toEqual(claimBytes);
          expect(report.issues).toContain("RETENTION_PRUNE_DEFERRED");
          expect(report.health.sweeps.outputClaims.reason).toBe("REFERENCES_UNKNOWN");
          expect(report.health.unsafePaths.refusedRoots).toEqual([]);
          expect(report.health.clean).toBe(false);
          expect(report.requests).toBe(0);
          expect(state.ledger.db.prepare("SELECT sha256 FROM artifacts WHERE name = ?")
            .get("catalog-record-candidate.json").sha256).toBe(row.sha256);
        } finally { state.close(); }
        if (damage === "missing") expect(fs.existsSync(registration)).toBe(false);
        else if (damage === "unreadable") expect(fs.statSync(registration).mode & 0o777).toBe(0);
        else expect(fs.readFileSync(registration)).toEqual(damagedBytes);
      }
    } finally {
      if (fs.existsSync(registration)) fs.chmodSync(registration, 0o600);
      fs.writeFileSync(registration, original, { mode });
      fs.chmodSync(registration, mode);
      fs.renameSync(aside, candidate);
    }
    state = openDurableState({ runtime, stateRoot });
    try {
      const report = runStateMaintenance(state);
      expect(report.outputClaims.retained).toContainEqual({
        name: `${row.attemptId}.json`, reason: "REPAIR_DEPENDENCY",
      });
      expect(report.issues).toEqual([]);
      expect(readRegisteredCandidates(state)[0].sha256Verified).toBe(true);
    } finally { state.close(); }
    const replay = cycle(stateRoot, candidate);
    expect(replay.outcome).toBe("ALREADY_COMPLETE_NOT_DUE");
    expect(replay.fixtureCalls).toEqual([]);
    expect(fs.readFileSync(claim)).toEqual(claimBytes);
    expect(fs.readFileSync(registration)).toEqual(original);
  }, 300_000);
