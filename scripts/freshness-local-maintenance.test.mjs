// Real CLI and retained SQLite generator integration with SYNTHETIC lifecycle evidence.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSyntheticFixtureBody } from "./apple-card-connected-capture.mjs";
import { loadDurableRuntime, openDurableState, syncSyntheticDurableManifest } from "./apple-card-durable-lifecycle.mjs";
import { ROOT, cleanupWorkspaces, stateWithUpkeepIncident, workspace } from "./freshness-incident-completion.test-fixture.mjs";

// The in-workspace fixture roots live under .local-test-logs, which is untracked and
// absent in a clean worktree; create it so these tests do not depend on prior local runs.
fs.mkdirSync(path.join(ROOT, ".local-test-logs"), { recursive: true });
import { reserveBudget, settleReservation } from "./freshness-budget-ledger.mjs";
import { digest, publishTask } from "./freshness-notification-outbox.mjs";
import { maintenanceCLI } from "./freshness-local-maintenance.mjs";
import { CREDENTIAL_DIRECTORY } from "./freshness-notification-credential.mjs";
import { completeIncident, loadIncidentGateways, openIncidents } from "./freshness-incident-completion.mjs";
import { JUDGE_REQUEST } from "./freshness-incident-completion.test-fixture.mjs";

const ENTRY = path.join(ROOT, "scripts/freshness-local-maintenance.mjs");
const NOW = "2026-09-18T13:00:00.000Z";
let runtime;
let fixtureBody;
let base;
let assignment;
function cli(root, command, flags = {}) {
  const args = [ENTRY, command, "--root", root, ...Object.entries(flags).flatMap(([key, value]) => [`--${key}`, String(value)])];
  const result = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: 30_000, maxBuffer: 20 * 1024 * 1024 });
  return { ...result, value: result.status === 0 ? JSON.parse(result.stdout) : null };
}
function options(extra = {}) { return { owner: "synthetic-cli-owner", epoch: 1, now: NOW, ...extra }; }
function outbox(name) {
  const root = path.join(base, name);
  fs.mkdirSync(root);
  expect(cli(root, "init", { owner: "synthetic-cli-owner" }).status).toBe(0);
  return root;
}
function enqueue(root, stateRoot, extra = {}) {
  const occurrence = extra.occurrence ?? "daily:2026-09-18";
  if (extra["repair-state-root"]) return cli(root, "enqueue", options({ "repair-state-root": stateRoot, "repair-checkout-root": ROOT, "repair-assignment": assignment, urgent: true, ...extra }));
  if (!fs.existsSync(path.join(root, "calendar.json"))) expect(cli(root, "calendar-init", options({ now: "2026-09-01T00:00:00.000Z" })).status).toBe(0);
  if (!cli(root, "calendar-status").value.occurrences.some((row) => row.id === occurrence)) {
    const now = `${occurrence.slice(6)}T13:00:00.000Z`;
    const budgetPath = path.join(root, "synthetic-budget.json");
    fs.writeFileSync(budgetPath, JSON.stringify({ schemaVersion: 2, spent: 0, reservations: [] }));
    const claim = cli(root, "calendar-claim", options({ now, online: true, awake: true, "authority-id": "synthetic-calendar", "issued-at": now, "expires-at": `${occurrence.slice(6)}T13:25:00.000Z`, "budget-path": budgetPath }));
    expect(claim.status, claim.stderr).toBe(0);
    const completion = cli(root, "calendar-complete", options({ now, occurrence, "claim-token": claim.value.claim.token, outcome: "SIMULATED_COMPLETED", "repair-state-root": stateRoot }));
    expect(completion.status, completion.stderr).toBe(0);
  }
  return cli(root, "enqueue", options({ "repair-state-root": stateRoot, "repair-checkout-root": ROOT, "repair-assignment": assignment, occurrence, ...extra }));
}
async function emptyState(count) {
  const space = workspace("notification-retained-boundary-");
  const state = openDurableState({ runtime, stateRoot: space.stateRoot });
  try {
    await syncSyntheticDurableManifest({ runtime, state, root: ROOT });
    for (let index = 0; index < count; index += 1) state.ledger.enqueueControlEvent({ category: "UNOWNED_SURFACE", severity: "HIGH", sourceId: null, factId: null, surfaceId: null, payload: { reasonCode: `SYNTHETIC_NOTIFICATION_${index}` } });
  } finally { state.close(); }
  return space.stateRoot;
}
beforeAll(async () => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, ".local-test-logs/notification-cli-")));
  assignment = path.join(base, "assignment.json");
  fs.writeFileSync(assignment, JSON.stringify({ schemaVersion: 1, type: "catalyst-local-repair-assignment", id: "synthetic-notification-assignment", owner: "synthetic-cli-owner", grantProvenance: { type: "USER_AUTHORIZATION", reference: "synthetic-test-only", authorizedAt: NOW }, workspaceRoot: ROOT, requiredHead: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(), authorizedRepairScopes: ["scripts"], repairCases: { positive: ["synthetic positive"], negative: ["synthetic negative"] }, verificationCommands: ["node ./node_modules/vitest/vitest.mjs run scripts/freshness-local-maintenance.test.mjs"], exclusions: ["NETWORK", "CREDENTIALS", "SIGNING", "DEPLOYMENT", "PUBLICATION", "DURABLE_LIFECYCLE_MUTATION"] }) + "\n");
  runtime = await loadDurableRuntime();
  fixtureBody = await buildSyntheticFixtureBody({ root: ROOT, overrides: { "catch-all": "2.25" } });
}, 300_000);
function writableFixtureDirectories(root) {
  fs.chmodSync(root, 0o700);
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) if (entry.isDirectory() && !entry.isSymbolicLink()) writableFixtureDirectories(path.join(root, entry.name));
}
afterAll(() => { cleanupWorkspaces(); if (base) { writableFixtureDirectories(base); fs.rmSync(base, { recursive: true, force: true }); } });

describe("explicit local maintenance CLI", () => {
  it("retained lifecycle incident -> existing repair generator -> artifact -> retry/manual resend/status, without changing source evidence", async () => {
    const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "notification-retained-positive-" });
    fixture.state.ledger.enqueueControlEvent({ category: "UNOWNED_SURFACE", severity: "HIGH", sourceId: null, factId: null, surfaceId: null, payload: { reasonCode: "SYNTHETIC_MIXED_INVESTIGATION" } });
    fixture.state.close();
    const db = path.join(fixture.space.stateRoot, "catalog-control.sqlite");
    const before = digest(fs.readFileSync(db));
    const root = outbox("positive");
    const published = enqueue(root, fixture.space.stateRoot);
    expect(published.status, published.stderr).toBe(0);
    expect(published.value.messages).toHaveLength(1);
    const row = published.value.messages[0];
    const copy = cli(root, "copy", { id: row.id });
    expect(copy.value.text).toContain("## Repair evt-");
    expect(copy.value.text).toContain("## Investigation evt-");
    expect(copy.value.text).toContain("sha256=");
    expect(copy.value.text).not.toContain("/private/var/");
    expect(enqueue(root, fixture.space.stateRoot).value.messages[0].id).toBe(row.id);
    expect(cli(root, "wake", options({ online: true })).value.status).toBe("TRANSPORT_UNCONFIGURED");
    expect(cli(root, "wake", options({ online: true, "fake-result": "TRANSIENT" })).value.status).toBe("RETRY");
    const next = cli(root, "status").value.messages[0].nextAt;
    expect(cli(root, "resend", options({ id: row.id, "action-key": "cli-retry" })).value.id).toBe(row.id);
    expect(cli(root, "resend", options({ id: row.id, "action-key": "cli-retry" })).value.deduplicated).toBe(true);
    expect(cli(root, "wake", options({ now: next, online: true, "fake-result": "ACCEPTED", "fake-provider-id": "synthetic-cli-1" })).value.status).toBe("ACCEPTED");
    const final = cli(root, "status").value;
    expect(final.messages[0].attempts).toBe(2);
    expect(final.messages[0].provider.delivered).toBe(false);
    expect(final.deliveryProof).toBe("NONE");
    expect(digest(fs.readFileSync(db))).toBe(before);
    const recoveryState = openDurableState({ runtime, stateRoot: fixture.space.stateRoot });
    const event = openIncidents(recoveryState).find((item) => item.category === "SURFACE_UPKEEP_FAILED");
    const gateways = await loadIncidentGateways(runtime);
    expect(completeIncident(recoveryState, gateways, event, JUDGE_REQUEST).acknowledged).toBe(true);
    recoveryState.close();
    const recovery = enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-19" });
    expect(recovery.status, recovery.stderr).toBe(0);
    const recoveryText = cli(root, "copy", { id: recovery.value.messages[0].id }).value.text;
    expect(recoveryText).toContain(`## Recovery investigation ${event.eventId}`);
    expect(recoveryText).toContain("NOT verified recovery");
    const recoveredId = recovery.value.messages[0].id;
    expect(enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-19" }).value.messages[0].id).toBe(recoveredId);
    expect(cli(root, "copy", { id: recoveredId }).value.text).toBe(recoveryText);
    expect(cli(root, "wake", options({ online: true, "fake-result": "ACCEPTED", "fake-provider-id": "synthetic-recovery" })).value.id).toBe(recoveredId);
    expect(enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-19" }).value.messages[0]).toMatchObject({ id: recoveredId, status: "ACCEPTED" });
    expect(cli(root, "wake", options({ online: true, "fake-result": "ACCEPTED", "fake-provider-id": "synthetic-recovery" })).value.status).toBe("NOT_DUE");
    const expanded = openDurableState({ runtime, stateRoot: fixture.space.stateRoot });
    const remaining = openIncidents(expanded).length;
    for (let index = remaining; index < 2000; index += 1) expanded.ledger.enqueueControlEvent({ category: "UNOWNED_SURFACE", severity: "HIGH", sourceId: null, factId: null, surfaceId: null, payload: { reasonCode: `SYNTHETIC_COMBINED_${index}` } });
    expanded.close();
    const combined = enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-19" });
    expect(combined.status, combined.stderr).toBe(0);
    expect(combined.value).toMatchObject({ status: "INCOMPLETE", combinedCoverage: { activeEvents: 2000, recoveryEvents: 1, totalOutcomes: 2001, detailedOutcomes: 0, deferredOutcomes: 2001, complete: false } });
    const incompleteText = cli(root, "copy", { id: combined.value.messages[0].id }).value.text;
    expect(incompleteText).toContain("NOTIFICATION_COMBINED_COVERAGE_INCOMPLETE");
    const identities = JSON.parse(incompleteText.split("Ordered identity manifest: ")[1].split("\n")[0]);
    expect(identities).toHaveLength(2001);
    expect(new Set(identities).size).toBe(2001);
    expect(identities).toContain(event.eventId);
    expect(enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-19" }).value.messages[0].id).toBe(combined.value.messages[0].id);
  }, 120_000);
  it.each([0, 1, 2000, 2001])("every retained incident has an outcome or explicit hard-cap refusal: %s", async (count) => {
    const stateRoot = await emptyState(count);
    const root = outbox(`boundary-${count}`);
    const result = enqueue(root, stateRoot);
    expect(result.status, result.stderr).toBe(0);
    if (count === 0) expect(result.value).toMatchObject({ status: "QUIET", messages: [] });
    else {
      expect(result.value.messages).toHaveLength(1);
      const message = result.value.messages[0];
      const task = cli(root, "copy", { id: message.id }).value.text;
      if (count <= 2000) {
        expect(message.members).toHaveLength(count);
        expect(task.match(/## Investigation evt-/g)).toHaveLength(count);
        expect(result.value.coverage.remainingEvents).toBe(0);
      } else {
        expect(task).toContain("REPAIR_STATE_HARD_CAP");
        expect(result.value.coverage.totalActionableEvents).toBe(2001);
        expect(result.value.coverage.returnedEvents).toBe(0);
        expect(result.value.coverage.remainingEvents).toBe(2001);
      }
    }
  }, 120_000);
  it("stores standalone global refusal without inventing repair on missing/invalid assignment or state", async () => {
    const stateRoot = await emptyState(1);
    for (const [name, extra] of [
      ["missing-assignment", { "repair-assignment": path.join(base, "absent.json") }],
      ["invalid-assignment", { "repair-assignment": path.join(base, "invalid.json") }],
      ["missing-state", { "repair-state-root": path.join(base, "absent-state") }],
    ]) {
      fs.writeFileSync(path.join(base, "invalid.json"), "{}");
      const root = outbox(name);
      const result = enqueue(root, stateRoot, extra);
      expect(result.status, result.stderr).toBe(0);
      const task = cli(root, "copy", { id: result.value.messages[0].id }).value.text;
      expect(task).toContain("## Investigation global");
      expect(task).not.toContain("## Repair evt-");
    }
  }, 30_000);
  it("refuses unsafe root, missing state input, unknown flags and routine digest before completed occurrence", () => {
    const root = outbox("refusals");
    expect(cli(root, "enqueue", options({ urgent: true })).status).toBe(1);
    expect(cli(root, "enqueue", options({ "repair-state-root": root })).status).toBe(1);
    expect(cli(root, "status", { "unknown-option": "true" }).status).toBe(1);
    expect(cli(ROOT, "status").status).toBe(1);
    expect(cli(root, "status").value.messages).toEqual([]);
  });

  it.each(["completion", "projection", "missing-projection-artifact"])("real CLI transfer selects current retained SQLite, not historical accepted copies: %s", async (mode) => {
    const root = outbox(`transfer-${mode}`);
    for (const name of ["config", "ledger"]) fs.mkdirSync(path.join(root, name));
    const budgetDirectory = path.join(root, "ledger");
    const reservation = reserveBudget({ directory: budgetDirectory, runnerId: "synthetic-cli-owner", requestId: "synthetic-transfer-431", estimate: 431, limit: 600, now: Date.parse(NOW) });
    settleReservation({ directory: budgetDirectory, token: reservation.token, actualCost: 431, now: Date.parse(NOW) });
    const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "notification-transfer-" });
    fixture.state.close();
    const stateRoot = path.join(root, "evidence");
    fs.cpSync(fixture.space.stateRoot, stateRoot, { recursive: true });
    const first = enqueue(root, stateRoot);
    expect(first.status, first.stderr).toBe(0);
    const h1 = first.value.messages[0].provenance.currentSnapshotHash;
    expect(cli(root, "wake", options({ online: true, "fake-result": "ACCEPTED", "fake-provider-id": "synthetic-transfer-h1" })).value.status).toBe("ACCEPTED");
    const state = openDurableState({ runtime, stateRoot });
    const { attemptId } = state.ledger.beginAttempt({ runKind: "DIAGNOSTIC", epoch: "2026-09-19", sourceIds: [] });
    state.publisher.begin(attemptId);
    state.publisher.writeArtifact(attemptId, "run-summary.json", { syntheticFixture: true });
    state.publisher.writeArtifact(attemptId, "work-plan.json", { syntheticFixture: true });
    const preview = state.ledger.previewAttemptCommitState(attemptId, { discoveredSurfaceIds: [] });
    state.ledger.commitAttempt(attemptId, { durationMs: 1, totals: {}, fullCurrent: preview.currentness.fullyCurrent, backlogCount: preview.currentness.openEventCount });
    state.publisher.publish(attemptId);
    state.close();
    const h2 = digest(fs.readFileSync(path.join(stateRoot, "catalog-control.sqlite")));
    expect(h2).not.toBe(h1);
    const artifact = `artifacts/diagnostics/${attemptId}/run-summary.json`;
    if (mode === "completion") {
      const now = "2026-09-19T13:00:00.000Z";
      const claim = cli(root, "calendar-claim", options({ now, online: true, awake: true, "authority-id": "synthetic-day-two", "issued-at": now, "expires-at": "2026-09-19T13:25:00.000Z", "budget-path": path.join(root, "ledger/budget.json") }));
      expect(claim.status, claim.stderr).toBe(0);
      const completed = cli(root, "calendar-complete", options({ now, occurrence: "daily:2026-09-19", "claim-token": claim.value.claim.token, outcome: "SIMULATED_COMPLETED", "repair-state-root": stateRoot }));
      expect(completed.status, completed.stderr).toBe(0); // No day-two publication.
    } else {
      const projected = enqueue(root, stateRoot);
      expect(projected.status, projected.stderr).toBe(0);
      expect(projected.value.messages[0].provenance).toMatchObject({ completedSnapshotHash: h1, currentSnapshotHash: h2 });
      expect(cli(root, "wake", options({ online: true, "fake-result": "ACCEPTED", "fake-provider-id": "synthetic-transfer-h2" })).value.status).toBe("ACCEPTED");
    }
    const oldCopy = cli(root, "resend", options({ id: first.value.messages[0].id, "action-key": "synthetic-old-copy", "extra-copy": true, confirmed: true }));
    expect(oldCopy.status, oldCopy.stderr).toBe(0);
    const accepted = cli(root, "wake", options({ online: true, "fake-result": "ACCEPTED", "fake-provider-id": "synthetic-old-copy" }));
    expect(accepted.value).toMatchObject({ id: oldCopy.value.id, status: "ACCEPTED" });
    const selection = cli(root, "calendar-status").value.transferSnapshots.at(-1);
    expect(selection.snapshot.databaseHash).toBe(h2);
    expect(selection.snapshot.evidence.some((row) => row.path === artifact)).toBe(true);
    expect(cli(root, "calendar-quiesce", options()).status).toBe(0);
    if (mode === "missing-projection-artifact") {
      fs.chmodSync(path.dirname(path.join(stateRoot, artifact)), 0o700);
      fs.unlinkSync(path.join(stateRoot, artifact));
    }
    const destination = path.join(base, `transferred-${mode}`);
    fs.cpSync(root, destination, { recursive: true });
    const before = fs.readFileSync(path.join(root, "calendar.json"), "utf8");
    const budget = digest(fs.readFileSync(path.join(root, "ledger/budget.json")));
    const transferred = cli(root, "calendar-migrate", options({ destination, "new-owner": "synthetic-next-owner", "verified-local-quiescence": true }));
    if (mode === "missing-projection-artifact") {
      expect(transferred.status).toBe(1);
      expect(transferred.stderr).toContain("TRANSFER_EVIDENCE_CLOSURE_INVALID");
      expect(fs.readFileSync(path.join(root, "calendar.json"), "utf8")).toBe(before);
      expect(cli(destination, "calendar-status").value.ownership).toBe("QUIESCED");
    } else {
      expect(transferred.status, transferred.stderr).toBe(0);
      expect(transferred.value.status).toBe("SIMULATED_TRANSFER_COMPLETE");
      expect(cli(destination, "calendar-status").value.transferSnapshots.at(-1).snapshot.root).toBe(path.join(destination, "evidence"));
    }
    expect(digest(fs.readFileSync(path.join(root, "ledger/budget.json")))).toBe(budget);
    expect(digest(fs.readFileSync(path.join(destination, "ledger/budget.json")))).toBe(budget);
  }, 90_000);

});

it.each(["global", "overflow"])("complete observation survives intervening %s publication", async (intermediate) => {
  const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "notification-baseline-recurrence-" });
  const event = openIncidents(fixture.state).find((item) => item.category === "SURFACE_UPKEEP_FAILED");
  const gateways = await loadIncidentGateways(runtime);
  fixture.state.close();
  const root = outbox(`baseline-${intermediate}`);
  const first = enqueue(root, fixture.space.stateRoot);
  expect(first.status, first.stderr).toBe(0);
  const h1 = first.value.messages[0].provenance.completedSnapshotHash;
  expect(first.value.messages[0].provenance.currentSnapshotHash).toBe(h1);
  const state = openDurableState({ runtime, stateRoot: fixture.space.stateRoot });
  expect(completeIncident(state, gateways, event, JUDGE_REQUEST).acknowledged).toBe(true);
  state.close();
  const closedBytes = fs.readFileSync(path.join(fixture.space.stateRoot, "catalog-control.sqlite"));
  if (intermediate === "overflow") {
    const expanded = openDurableState({ runtime, stateRoot: fixture.space.stateRoot });
    const remaining = openIncidents(expanded).length;
    for (let index = remaining; index < 2000; index += 1) expanded.ledger.enqueueControlEvent({ category: "UNOWNED_SURFACE", severity: "HIGH", sourceId: null, factId: null, surfaceId: null, payload: { reasonCode: `SYNTHETIC_INTERMEDIATE_${index}` } });
    expanded.close();
  }
  const middle = enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-19", ...(intermediate === "global" ? { "repair-assignment": path.join(base, "absent-intermediate.json") } : {}) });
  expect(middle.status, middle.stderr).toBe(0);
  expect(middle.value.status).toBe(intermediate === "overflow" ? "INCOMPLETE" : "PUBLISHED");
  if (intermediate === "overflow") fs.writeFileSync(path.join(fixture.space.stateRoot, "catalog-control.sqlite"), closedBytes); // Restore only this synthetic fixture, never operational ledger.
  const final = enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-20" });
  expect(final.status, final.stderr).toBe(0);
  const id = final.value.messages[0].id;
  const task = cli(root, "copy", { id }).value.text;
  expect(task).toContain(`## Recovery investigation ${event.eventId}`);
  expect(enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-20" }).value.messages[0].id).toBe(id);
  expect(cli(root, "status").value.messages.some((row) => row.id === middle.value.messages[0].id)).toBe(true);
  // Same occurrence H1 remains fixed while same-root H2 projection changes.
  const revised = enqueue(root, fixture.space.stateRoot, { occurrence: "daily:2026-09-18" });
  expect(revised.value.messages[0].provenance).toMatchObject({ completedSnapshotHash: h1, currentSnapshotHash: digest(closedBytes) });
  expect(digest(closedBytes)).not.toBe(h1);
  const copy = cli(root, "copy", { id: revised.value.messages[0].id }).value.text;
  expect(copy).toContain(`Completed snapshot H1: ${h1}`);
  expect(copy).toContain(`Post-completion projection H2: ${digest(closedBytes)}`);
  expect(copy).toContain("not an executed snapshot");
  expect(cli(root, "calendar-status").value.occurrences.find((row) => row.id === "daily:2026-09-18").result.snapshot.databaseHash).toBe(h1);
}, 120_000);

// Production transport wiring: the only non-synthetic path. Fetch is stubbed in-process, the
// credential is a mode-0400 file reference under a temporary HOME; nothing leaves the process.
describe("wake --transport resend", () => {
  const KEY = "re_TestOnlyFixtureKey_0123456789";
  const PROVIDER_ID = "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794";
  const originalHome = process.env.HOME;
  const originalFetch = globalThis.fetch;
  let credential;
  let responses;
  let calls;
  const response = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => body });
  const flags = (root, extra) => ["wake", "--root", root, "--owner", "synthetic-cli-owner", "--epoch", "1", "--now", NOW, "--online", "true", ...Object.entries(extra).flatMap(([key, value]) => [`--${key}`, String(value)])];
  beforeAll(() => {
    const home = fs.mkdtempSync(path.join(base, "home-"));
    process.env.HOME = home;
    const directory = path.join(home, CREDENTIAL_DIRECTORY);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    credential = `file:${path.join(directory, "resend.key")}`;
    fs.writeFileSync(credential.slice(5), `${KEY}\n`, { mode: 0o600 });
    fs.chmodSync(credential.slice(5), 0o400);
    globalThis.fetch = async (url, init) => { calls.push({ url, init }); return responses.shift(); };
  });
  afterAll(() => { process.env.HOME = originalHome; globalThis.fetch = originalFetch; });
  function queued(name) {
    const root = outbox(name);
    calls = []; responses = [];
    return { root, row: publishTask(root, { owner: "synthetic-cli-owner", epoch: 1, now: NOW, group: "urgent-fixture", members: ["evt-fixture-00000001"], text: "Fixture urgent notification.", urgent: true }) };
  }

  it("sends through Resend with the referenced credential and reconciles acceptance to delivery, never exposing the key", async () => {
    const { root, row } = queued("resend-live-shape");
    responses.push(response(200, { id: PROVIDER_ID }));
    const sent = await maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential }));
    expect(sent).toMatchObject({ status: "ACCEPTED", id: row.id, attempted: 1, synthetic: false, transport: "RESEND", credential: `file:${path.join(CREDENTIAL_DIRECTORY, "resend.key")}` });
    expect(JSON.stringify(sent)).not.toContain(KEY);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers).toMatchObject({ Authorization: `Bearer ${KEY}`, "Idempotency-Key": row.id });
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ from: "catalog@catalystcash.app", to: ["michaeljacobsenn@gmail.com"] });
    const status = cli(root, "status").value;
    expect(status.messages[0]).toMatchObject({ status: "ACCEPTED", provider: { id: PROVIDER_ID, accepted: true, delivered: false, bounced: false, synthetic: false } });
    expect(status.messages[0].history.map((item) => item.event)).toEqual(["PUBLISHED", "SEND_CLAIMED", "INJECTED_ACCEPTED"]);
    expect(JSON.stringify(status)).not.toContain(KEY);
    responses.push(response(200, { object: "email", id: PROVIDER_ID, last_event: "delivered" }));
    const later = new Date(Date.parse(NOW) + 600_000).toISOString();
    const reconciled = await maintenanceCLI([...flags(root, { transport: "resend", "credential-ref": credential, "reconcile-id": row.id }).map((item) => item === NOW ? later : item)]);
    expect(reconciled).toMatchObject({ status: "DELIVERED", id: row.id, attempted: 0 });
    expect(calls[1].url).toBe(`https://api.resend.com/emails/${PROVIDER_ID}`);
    expect(cli(root, "status").value.messages[0].provider).toMatchObject({ id: PROVIDER_ID, delivered: true, bounced: false });
  });

  it("records a bounce and a timeout distinctly from acceptance", async () => {
    const { root, row } = queued("resend-bounce");
    responses.push(response(200, { id: PROVIDER_ID }));
    expect((await maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential }))).status).toBe("ACCEPTED");
    responses.push(response(200, { id: PROVIDER_ID, last_event: "bounced" }));
    expect((await maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential, "reconcile-id": row.id }))).status).toBe("BOUNCED");
    const timeout = queued("resend-timeout");
    responses.push(Promise.reject(Object.assign(new Error("aborted"), { name: "TimeoutError" })));
    const unknown = await maintenanceCLI(flags(timeout.root, { transport: "resend", "credential-ref": credential, "timeout-ms": 1000 }));
    expect(unknown).toMatchObject({ status: "UNKNOWN", id: timeout.row.id, attempted: 1 });
    expect(cli(timeout.root, "status").value.messages[0]).toMatchObject({ status: "UNKNOWN", ambiguity: true, unknownSince: NOW, provider: null });
  });

  it("refuses fixture/production mixing, unknown providers, missing credentials and out-of-window re-posts", async () => {
    const { root, row } = queued("resend-refusals");
    await expect(maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential, "fake-result": "ACCEPTED" }))).rejects.toThrow("PRODUCTION_TRANSPORT_CONFIGURATION_INVALID");
    await expect(maintenanceCLI(flags(root, { transport: "smtp", "credential-ref": credential }))).rejects.toThrow("PRODUCTION_TRANSPORT_CONFIGURATION_INVALID");
    await expect(maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential, "fake-provider-id": "fixture" }))).rejects.toThrow("PRODUCTION_TRANSPORT_CONFIGURATION_INVALID");
    await expect(maintenanceCLI(flags(root, { transport: "resend", "credential-ref": "keychain:catalystcash-freshness-resend-absent-fixture", "timeout-ms": 5 }))).rejects.toThrow("PRODUCTION_TRANSPORT_CONFIGURATION_INVALID");
    await expect(maintenanceCLI(flags(root, { transport: "resend" }))).rejects.toThrow("PRODUCTION_TRANSPORT_CONFIGURATION_INVALID");
    await expect(maintenanceCLI(flags(root, { transport: "resend", "credential-ref": "keychain:catalystcash-freshness-resend-absent-fixture" }))).rejects.toThrow("KEYCHAIN_ITEM_UNAVAILABLE");
    expect(calls).toHaveLength(0);
    expect(cli(root, "status").value.messages[0].status).toBe("QUEUED");
    responses.push(response(500, { name: "application_error" }));
    expect((await maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential }))).status).toBe("UNKNOWN");
    const dayLater = new Date(Date.parse(NOW) + 24 * 3_600_000).toISOString();
    await expect(maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential, "reconcile-id": row.id }).map((item) => item === NOW ? dayLater : item))).rejects.toThrow("RECONCILE_OUTSIDE_PROVIDER_IDEMPOTENCY_WINDOW");
    responses.push(response(200, { id: PROVIDER_ID }));
    expect((await maintenanceCLI(flags(root, { transport: "resend", "credential-ref": credential, "reconcile-id": row.id }))).status).toBe("ACCEPTED");
    expect(calls[1].init.headers["Idempotency-Key"]).toBe(row.id);
  });
});
