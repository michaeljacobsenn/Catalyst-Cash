// Calendar preparation and transfer are entirely local/synthetic.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { ROOT } from "./freshness-incident-completion.test-fixture.mjs";

// The in-workspace fixture roots live under .local-test-logs, which is untracked and
// absent in a clean worktree; create it so these tests do not depend on prior local runs.
fs.mkdirSync(path.join(ROOT, ".local-test-logs"), { recursive: true });
import { reserveBudget, settleReservation } from "./freshness-budget-ledger.mjs";
import { calendarStatus, claimCalendar, completeCalendar, initializeCalendar, latestCalendarOccurrence, missedRunSimulation, quiesceCalendar, requireCompletedOccurrence } from "./freshness-calendar-owner.mjs";
import { digest, initializeOutbox, publishTask } from "./freshness-notification-outbox.mjs";
import { migrateMaintenance } from "./freshness-maintenance-transfer.mjs";

const NOW = "2026-09-18T13:00:00.000Z";
const OWNER = { owner: "synthetic-calendar-owner", epoch: 1, now: NOW };
const roots = [];
function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, ".local-test-logs/calendar-prep-")));
  roots.push(root);
  initializeOutbox(root, OWNER.owner);
  initializeCalendar(root, { ...OWNER, now: "2026-03-01T00:00:00.000Z" });
  for (const name of ["config", "ledger", "evidence"]) fs.mkdirSync(path.join(root, name));
  fs.writeFileSync(path.join(root, "config", "local.json"), JSON.stringify({ disabled: true, credentials: "separate" }));
  const budgetPath = path.join(root, "ledger/budget.json");
  fs.writeFileSync(budgetPath, JSON.stringify({ schemaVersion: 2, spent: 0, reservations: [] }));
  const prior = reserveBudget({ directory: path.dirname(budgetPath), runnerId: OWNER.owner, requestId: "synthetic-preserved-431", estimate: 431, limit: 600, now: Date.parse(NOW) });
  settleReservation({ directory: path.dirname(budgetPath), token: prior.token, actualCost: 431, now: Date.parse(NOW) });
  // Minimal SQLite schema for calendar-only cases; full retained lifecycle cases
  // remain in freshness-local-maintenance.test.mjs.
  const repairStateRoot = path.join(root, "evidence");
  const evidencePath = path.join(repairStateRoot, "artifacts/attempts/synthetic/proof.json");
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, "synthetic evidence bytes");
  const db = new DatabaseSync(path.join(repairStateRoot, "catalog-control.sqlite"));
  db.exec("CREATE TABLE attempts (attempt_id TEXT, run_kind TEXT); CREATE TABLE artifacts (attempt_id TEXT, name TEXT, sha256 TEXT)");
  db.prepare("INSERT INTO attempts VALUES (?, ?)").run("synthetic", "FULL");
  db.prepare("INSERT INTO artifacts VALUES (?, ?, ?)").run("synthetic", "proof.json", digest(fs.readFileSync(evidencePath)));
  db.close();
  return { root, budgetPath, repairStateRoot };
}
function claim(fixture, extra = {}) {
  const now = extra.now ?? NOW;
  return claimCalendar(fixture.root, { ...OWNER, online: true, awake: true, budgetPath: fixture.budgetPath, authority: { mode: "SIMULATED", id: "synthetic-25min", issuedAt: now, expiresAt: new Date(Date.parse(now) + 25 * 60_000).toISOString() }, ...extra });
}
function complete(fixture, claimed, extra = {}) {
  return completeCalendar(fixture.root, { ...OWNER, occurrence: claimed.occurrence, claimToken: claimed.claim.token, outcome: "SIMULATED_COMPLETED", repairStateRoot: fixture.repairStateRoot, ...extra });
}
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it.each([
  ["2026-03-07T14:00:00.000Z", "2026-03-07T14:00:00.000Z"],
  ["2026-03-08T12:59:59.000Z", "2026-03-07T14:00:00.000Z"],
  ["2026-03-08T13:00:00.000Z", "2026-03-08T13:00:00.000Z"],
  ["2026-11-01T13:59:59.000Z", "2026-10-31T13:00:00.000Z"],
  ["2026-11-01T14:00:00.000Z", "2026-11-01T14:00:00.000Z"],
  ["2026-09-19T00:00:00.000Z", "2026-09-18T13:00:00.000Z"],
  ["2026-09-19T04:00:00.000Z", "2026-09-18T13:00:00.000Z"],
])("civil DST/midnight %s selects %s", (now, dueAt) => {
  expect(latestCalendarOccurrence(now)).toMatchObject({ id: `daily:${dueAt.slice(0, 10)}`, dueAt, timeZone: "America/New_York" });
});
it("awake-online multi-day catchup selects exactly one occurrence; interrupted claim retains identity and counters", () => {
  const fixture = setup();
  const before = digest(fs.readFileSync(fixture.budgetPath));
  expect(claim(fixture, { online: false }).status).toBe("OFFLINE_OR_ASLEEP");
  expect(claim(fixture, { awake: false }).status).toBe("OFFLINE_OR_ASLEEP");
  const selected = claim(fixture);
  expect(selected).toMatchObject({ status: "SIMULATED_DISPATCH", occurrence: "daily:2026-09-18", dispatched: 0, acquisition: "PROHIBITED" });
  expect(claim(fixture, { now: "2026-09-25T13:00:00.000Z" })).toMatchObject({ status: "RECONCILIATION_REQUIRED", occurrence: selected.occurrence });
  expect(calendarStatus(fixture.root).occurrences).toHaveLength(1);
  expect(() => complete(fixture, selected, { claimToken: "stale" })).toThrow("STALE_CALENDAR_CLAIM");
  complete(fixture, selected);
  expect(claim(fixture).status).toBe("SIMULATED_COMPLETED");
  expect(calendarStatus(fixture.root).config.enabled).toBe(false);
  expect(digest(fs.readFileSync(fixture.budgetPath))).toBe(before);
});
it("expired authority, malformed/missing/exhausted budget and stale owners refuse without reset", () => {
  const fixture = setup();
  expect(() => claim(fixture, { owner: "other-owner" })).toThrow("STALE_CALENDAR_OWNER");
  expect(() => claim(fixture, { epoch: 2 })).toThrow("STALE_CALENDAR_OWNER");
  expect(() => claim(fixture, { authority: { mode: "SIMULATED", id: "expired", issuedAt: "2026-09-18T12:00:00.000Z", expiresAt: "2026-09-18T12:25:00.000Z" } })).toThrow("AUTHORITY_EXPIRED_OR_INVALID");
  const reservation = reserveBudget({ directory: path.dirname(fixture.budgetPath), runnerId: OWNER.owner, requestId: "synthetic-exhaustion", estimate: 169, limit: 600, now: Date.parse(NOW) });
  expect(reservation.outcome).toBe("GRANTED");
  const before = digest(fs.readFileSync(fixture.budgetPath));
  expect(() => claim(fixture)).toThrow("BUDGET_EXHAUSTED");
  expect(digest(fs.readFileSync(fixture.budgetPath))).toBe(before);
  expect(calendarStatus(fixture.root).occurrences).toEqual([]);
  fs.writeFileSync(fixture.budgetPath, "{}");
  expect(() => claim(fixture)).toThrow("BUDGET_UNAVAILABLE_OR_INVALID");
  fs.unlinkSync(fixture.budgetPath);
  expect(() => claim(fixture)).toThrow();
});
it("persisted completion, not caller boolean, permits the digest; external ticks qualify owner/epoch/occurrence", () => {
  const fixture = setup();
  expect(() => requireCompletedOccurrence(fixture.root, { ...OWNER, occurrence: "daily:2026-09-18", repairStateRoot: fixture.repairStateRoot })).toThrow("COMPLETED_OCCURRENCE_SNAPSHOT_REQUIRED");
  const selected = claim(fixture);
  const result = complete(fixture, selected);
  expect(requireCompletedOccurrence(fixture.root, { ...OWNER, occurrence: selected.occurrence, repairStateRoot: fixture.repairStateRoot }).synthetic).toBe(true);
  const tick = { now: NOW, expectedOwner: OWNER.owner, expectedEpoch: 1, heartbeat: result.heartbeat, independentTick: true };
  expect(missedRunSimulation(tick).status).toBe("SIMULATED_HEARTBEAT_PRESENT");
  expect(missedRunSimulation({ ...tick, expectedEpoch: 2 }).status).toBe("SIMULATED_MISSED_RUN");
  expect(missedRunSimulation({ ...tick, now: "2026-09-19T13:00:00.000Z" }).status).toBe("SIMULATED_MISSED_RUN");
  expect(() => missedRunSimulation({ ...tick, independentTick: false })).toThrow("INDEPENDENT_SIMULATED_TICK_REQUIRED");
});
it("quiesce/reconcile/full transfer/rebind advances epoch, preserves ledger and refuses copied incomplete state", () => {
  const fixture = setup();
  const selected = claim(fixture);
  expect(() => quiesceCalendar(fixture.root, OWNER)).toThrow("RECONCILE_CALENDAR_CLAIMS_FIRST");
  complete(fixture, selected);
  publishTask(fixture.root, { ...OWNER, group: "synthetic-portable-task", members: ["evt-synthetic-portable"], text: "Synthetic task." });
  const before = digest(fs.readFileSync(fixture.budgetPath));
  quiesceCalendar(fixture.root, OWNER);
  expect(() => publishTask(fixture.root, { ...OWNER, group: "blocked", members: [], text: "Blocked." })).toThrow("OUTBOX_OWNER_QUIESCED");
  const destination = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, ".local-test-logs/calendar-transfer-")));
  roots.push(destination);
  fs.cpSync(fixture.root, destination, { recursive: true });
  const request = { source: fixture.root, destination, owner: OWNER.owner, epoch: 1, newOwner: "new-synthetic-owner", verifiedLocalQuiescence: true };
  expect(() => migrateMaintenance({ ...request, verifiedLocalQuiescence: false })).toThrow("VERIFIED_QUIESCENCE_REQUIRED_NO_DISTRIBUTED_FENCE");
  fs.unlinkSync(path.join(destination, "config/local.json"));
  expect(() => migrateMaintenance(request)).toThrow("TRANSFER_INCOMPLETE_OR_CHANGED");
  fs.copyFileSync(path.join(fixture.root, "config/local.json"), path.join(destination, "config/local.json"));
  expect(migrateMaintenance(request)).toMatchObject({ status: "SIMULATED_TRANSFER_COMPLETE", epoch: 2, distributedFence: false, ledgerRewritten: false });
  expect(digest(fs.readFileSync(path.join(destination, "ledger/budget.json")))).toBe(before);
  expect(calendarStatus(destination).occurrences[0].result.snapshot.root).toBe(path.join(destination, "evidence"));
  expect(() => claim(fixture)).toThrow("CALENDAR_OWNER_NOT_ACTIVE");
  expect(() => completeCalendar(destination, { ...OWNER, occurrence: selected.occurrence, claimToken: selected.claim.token, outcome: "SIMULATED_FAILED" })).toThrow("STALE_CALENDAR_OWNER");
});
it("two concurrent CLI owners cannot create two claims; stale owner and caller-completed flag refuse", async () => {
  const fixture = setup();
  const entry = path.join(ROOT, "scripts/freshness-local-maintenance.mjs");
  const args = [entry, "calendar-claim", "--root", fixture.root, "--owner", OWNER.owner, "--epoch", "1", "--now", NOW, "--online", "true", "--awake", "true", "--authority-id", "synthetic-cli-authority", "--issued-at", NOW, "--expires-at", "2026-09-18T13:25:00.000Z", "--budget-path", fixture.budgetPath];
  const invoke = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args);
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(JSON.parse(output)) : reject(new Error("SYNTHETIC_CALENDAR_CLI_FAILED")));
  });
  const results = await Promise.all([invoke(), invoke()]);
  expect(results.map((result) => result.status).sort()).toEqual(["RECONCILIATION_REQUIRED", "SIMULATED_DISPATCH"]);
  expect(calendarStatus(fixture.root).occurrences).toHaveLength(1);
  const refusal = spawnSync(process.execPath, [entry, "enqueue", "--root", fixture.root, "--completed-run", "true"], { encoding: "utf8" });
  expect(refusal.status).toBe(1);
});

it("expired interrupted claim reconciles failure under the same identity; no new occurrence or ledger reset", () => {
  const fixture = setup();
  const selected = claim(fixture);
  const late = "2026-09-18T13:26:00.000Z";
  expect(() => complete(fixture, selected, { now: late })).toThrow("AUTHORITY_EXPIRED_OR_INVALID");
  expect(claim(fixture, { now: late }).status).toBe("RECONCILIATION_REQUIRED");
  expect(complete(fixture, selected, { now: late, outcome: "SIMULATED_FAILED" }).status).toBe("SIMULATED_FAILED");
  expect(claim(fixture, { now: late }).status).toBe("SIMULATED_FAILED");
  expect(calendarStatus(fixture.root).occurrences).toHaveLength(1);
});
it("heartbeat identity tamper is absence, and disabled config tamper refuses", () => {
  const fixture = setup();
  const result = complete(fixture, claim(fixture));
  const tick = { now: NOW, expectedOwner: OWNER.owner, expectedEpoch: 1, independentTick: true, heartbeat: { ...result.heartbeat, identity: "0".repeat(64) } };
  expect(missedRunSimulation(tick).status).toBe("SIMULATED_MISSED_RUN");
  const file = path.join(fixture.root, "calendar.json");
  const state = JSON.parse(fs.readFileSync(file));
  state.config.enabled = true;
  fs.writeFileSync(file, JSON.stringify(state));
  expect(() => claim(fixture)).toThrow("INVALID_CALENDAR_STATE");
});
it("transfer crash after destination outbox write leaves dispatch fenced by quiesced calendar", async () => {
  const fixture = setup();
  complete(fixture, claim(fixture));
  publishTask(fixture.root, { ...OWNER, group: "crash-transfer", members: [], text: "Synthetic queued transfer." });
  quiesceCalendar(fixture.root, OWNER);
  const destination = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, ".local-test-logs/calendar-transfer-crash-")));
  roots.push(destination);
  fs.cpSync(fixture.root, destination, { recursive: true });
  const rename = fs.renameSync;
  const fault = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (to === path.join(destination, "calendar.json")) throw new Error("SYNTHETIC_TRANSFER_CRASH");
    return rename(from, to);
  });
  expect(() => migrateMaintenance({ source: fixture.root, destination, owner: OWNER.owner, epoch: 1, newOwner: "new-synthetic-owner", verifiedLocalQuiescence: true })).toThrow("SYNTHETIC_TRANSFER_CRASH");
  fault.mockRestore();
  expect(calendarStatus(fixture.root).ownership).toBe("TRANSFERRED");
  expect(calendarStatus(destination).ownership).toBe("QUIESCED");
  expect(() => publishTask(destination, { ...OWNER, owner: "new-synthetic-owner", epoch: 2, group: "no-send", members: [], text: "Blocked." })).toThrow("IMPORTED_OWNER_ROOT_REFUSED");
});

function transferCLI(root, destination, extra = {}) {
  const flags = { root, owner: OWNER.owner, epoch: 1, destination, "new-owner": "cli-new-owner", "verified-local-quiescence": true, ...extra };
  return spawnSync(process.execPath, [path.join(ROOT, "scripts/freshness-local-maintenance.mjs"), "calendar-migrate", ...Object.entries(flags).flatMap(([key, value]) => [`--${key}`, String(value)])], { encoding: "utf8", timeout: 15_000 });
}
function cloneRoot(source) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, ".local-test-logs/calendar-copy-")));
  roots.push(root);
  fs.cpSync(source, root, { recursive: true });
  return root;
}
it("real CLI accepts verified original same-host transfer but rejects copied-source quiescence and activation", () => {
  const fixture = setup();
  complete(fixture, claim(fixture));
  const copied = cloneRoot(fixture.root);
  const quiesce = spawnSync(process.execPath, [path.join(ROOT, "scripts/freshness-local-maintenance.mjs"), "calendar-quiesce", "--root", copied, "--owner", OWNER.owner, "--epoch", "1", "--now", NOW], { encoding: "utf8" });
  expect(quiesce.status).toBe(1);
  expect(quiesce.stderr).toContain("IMPORTED_OWNER_ROOT_REFUSED");
  const third = cloneRoot(copied);
  expect(transferCLI(copied, third).stderr).toContain("IMPORTED_OWNER_ROOT_REFUSED");
  expect(calendarStatus(fixture.root).ownership).toBe("ACTIVE");
  const before = digest(fs.readFileSync(fixture.budgetPath));
  quiesceCalendar(fixture.root, OWNER);
  const destination = cloneRoot(fixture.root);
  const result = transferCLI(fixture.root, destination);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).status).toBe("SIMULATED_TRANSFER_COMPLETE");
  expect(calendarStatus(destination).localClaim.root).toBe(destination);
  expect(digest(fs.readFileSync(path.join(destination, "ledger/budget.json")))).toBe(before);
});
it.each(["task-missing", "task-altered", "archive-missing", "archive-altered", "evidence-missing", "evidence-altered", "current-altered", "wrong-type"])("real CLI refuses equal incomplete/tampered closure: %s", (fault) => {
  const fixture = setup();
  complete(fixture, claim(fixture));
  const task = publishTask(fixture.root, { ...OWNER, group: "closure-task", members: [], text: "Synthetic closure task." });
  quiesceCalendar(fixture.root, OWNER);
  const snapshot = calendarStatus(fixture.root).occurrences[0].result.snapshot;
  const files = {
    task: path.join(fixture.root, "tasks", `${task.revision}.txt`),
    archive: path.join(fixture.root, snapshot.archive),
    evidence: path.join(fixture.repairStateRoot, "artifacts/attempts/synthetic/proof.json"),
    current: path.join(fixture.repairStateRoot, "catalog-control.sqlite"),
  };
  if (fault === "wrong-type") { fs.rmSync(path.join(fixture.root, "config"), { recursive: true }); fs.writeFileSync(path.join(fixture.root, "config"), "not a directory"); }
  else {
    const [kind, change] = fault.split("-");
    if (change === "missing") fs.unlinkSync(files[kind]);
    else fs.writeFileSync(files[kind], "altered synthetic bytes");
  }
  const destination = cloneRoot(fixture.root); // BOTH inventories share the defect.
  const before = digest(fs.readFileSync(fixture.budgetPath));
  const ownershipBefore = fs.readFileSync(path.join(fixture.root, "calendar.json"), "utf8");
  const result = transferCLI(fixture.root, destination);
  expect(result.status).toBe(1);
  expect(fs.readFileSync(path.join(fixture.root, "calendar.json"), "utf8")).toBe(ownershipBefore);
  expect(digest(fs.readFileSync(fixture.budgetPath))).toBe(before);
  expect(calendarStatus(destination).ownership).toBe("QUIESCED");
});
it("real CLI refuses alias, out-of-workspace, file and overlapping destination before ownership mutation", () => {
  const fixture = setup();
  complete(fixture, claim(fixture));
  quiesceCalendar(fixture.root, OWNER);
  const destination = cloneRoot(fixture.root);
  const alias = path.join(destination, "alias");
  fs.symlinkSync(fixture.root, alias);
  const external = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "synthetic-transfer-outside-")));
  roots.push(external);
  const file = path.join(destination, "file");
  fs.writeFileSync(file, "synthetic file");
  const before = fs.readFileSync(path.join(fixture.root, "calendar.json"), "utf8");
  const ledgerBefore = digest(fs.readFileSync(fixture.budgetPath));
  for (const target of [alias, external, file, fixture.root]) expect(transferCLI(fixture.root, target).status).toBe(1);
  expect(fs.readFileSync(path.join(fixture.root, "calendar.json"), "utf8")).toBe(before);
  expect(digest(fs.readFileSync(fixture.budgetPath))).toBe(ledgerBefore);
});
