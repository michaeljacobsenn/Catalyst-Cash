// The production scoped run, composed the way the scheduler reaches it: real signed
// admission (TEST pins), the real Worker route behind the real HTTPS transport (fetch
// injected, nothing dialled), the real durable claim/report/reconcile state, the real
// outbox. Only the runtime child and the FULL-anchored compiler are injected — they need
// the qualified runtime trees and are proven in the exact harness.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { latestCalendarOccurrence, quiesceCalendar } from "./freshness-calendar-owner.mjs";
import { runPilotWakeCommand } from "./freshness-pilot-wake.mjs";
import { runRecordedPilotDay, readPilotDayState } from "./freshness-pilot-day-state.mjs";
import { readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";
import { CYCLE_STEPS } from "./freshness-daily-cycle.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";
import { copyTask } from "./freshness-notification-outbox.mjs";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { productionScopedRunBridge, productionNotificationBridge } from "./freshness-maintenance-bridge.mjs";
import { initializeOutbox, outboxStatus } from "./freshness-notification-outbox.mjs";
import { initializeScopedOccurrenceState, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { retainScopedAttemptEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { makeAuthority, makePolicy, makeStandingPolicy, signTestStandingPolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { handleCatalogControlRoute } from "../worker/src/routes/catalogControlRoutes.js";
import { monitorScopedOccurrences } from "../worker/src/routes/catalogControlScopedOccurrence.js";
import { dispatchScopedOccurrenceNotices } from "../worker/src/routes/catalogControlScopedNotice.js";
import { CURRENT_REWARDS_RECORD_INVENTORY } from "../shared/rewardsRecordInventoryContracts.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { a6AuthorityInternals } from "../shared/a6BoundedPilotAuthority.js";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { A6_PILOT_SCOPES, a6PilotScopeDecision } from "../shared/a6PilotScopes.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = "2026-09-20T13:05:00.000Z";
const OWNER = "controller-owner";
const TOKEN = "r".repeat(48);
const KEY_ID = "catalog-p256-2026-07-30";
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const cohortHash = sha(JSON.stringify(cohort));
const wakeBoundary206 = vi.hoisted(() => ({ dispatch: null }));
vi.mock("./freshness-pilot-daily-cycle.mjs", async original => {
  const actual = await original();
  return { ...actual, runPilotDailyCycleCommand: input => wakeBoundary206.dispatch ? wakeBoundary206.dispatch(input) : actual.runPilotDailyCycleCommand(input) };
});
const cleanups = [];
let previousHome;

function d1(file = null) {
  const database = new DatabaseSync(file || ":memory:");
  let closed = false;
  for (const name of ["0029_catalog_control_heartbeats.sql", "0035_catalog_control_scoped_occurrences.sql", "0036_catalog_control_scoped_outbox_delivery.sql", "0037_catalog_control_scoped_occurrence_resolutions.sql", "0038_catalog_control_scoped_outbox_escalation.sql"]) {
    database.exec(fs.readFileSync(new URL(`../worker/migrations/${name}`, import.meta.url), "utf8"));
  }
  const prepare = (sql) => { let values = []; const statement = { bind(...next) { values = next; return statement; }, async run() { const result = database.prepare(sql).run(...values); return { success: true, meta: { changes: Number(result.changes) } }; }, async first() { return database.prepare(sql).get(...values) || null; }, async all() { return { results: database.prepare(sql).all(...values) }; } }; return statement; };
  return { database, prepare, close() { if (!closed) { database.close(); closed = true; } }, async batch(statements) { database.exec("BEGIN IMMEDIATE"); try { const results = []; for (const statement of statements) results.push(await statement.run()); database.exec("COMMIT"); return results; } catch (error) { database.exec("ROLLBACK"); throw error; } } };
}

async function fixture({ now = NOW, authorityAt = NOW, validForMs, mode = null, current = false, fileBacked = false } = {}) {
  const cohort = [...A6_PILOT_SCOPES[current ? "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" : "EXACT_TEN_RECORD_CAPTURE"].recordIds];
  const cohortHash = sha(JSON.stringify([...cohort].sort()));
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "production-scoped-run-")));
  cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const maintenanceRoot = fs.realpathSync(fs.mkdtempSync(path.join(REPO, ".tmp-production-scoped-run-")));
  cleanups.push(() => fs.rmSync(maintenanceRoot, { recursive: true, force: true }));
  const root = path.join(tmp, "bounded-selection"), stage = path.join(tmp, "stage"), stateRoot = path.join(tmp, "state"), priorRoot = path.join(tmp, "prior");
  for (const directory of [root, stage, stateRoot, priorRoot]) fs.mkdirSync(directory, { mode: 0o700 });
  const ledgerPath = path.join(tmp, "acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, Array.from({ length: 5 }, (_item, index) => JSON.stringify({ type: "START", n: index })).join("\n") + "\n");
  const manifestFile = path.join(stage, "manifest.json");
  fs.writeFileSync(manifestFile, JSON.stringify({ localMaintenanceTuple: {}, selectedRecords: cohort.map((recordId) => ({ recordId })), accounting: { ledgerPath } }));
  initializeCalendar(maintenanceRoot, { owner: OWNER, now: new Date(Date.parse(now) - 3600000).toISOString() });
  initializeScopedOccurrenceState(maintenanceRoot, { owner: OWNER, now: new Date(Date.parse(now) - 3600000).toISOString() });
  initializeOutbox(maintenanceRoot, OWNER);
  // Real signed admission material, with the standing policy owned by this Mac's owner/epoch.
  const material = await signingMaterial();
  const standingPolicy = await makeStandingPolicy(material, { now: new Date(authorityAt) });
  const policy = await makePolicy(material, { standingPolicy, now: new Date(authorityAt) });
  policy.stateRoot = stateRoot; policy.ledgerPath = ledgerPath; policy.allocation.ledgerPath = ledgerPath;
  let currentManifest;
  if (current) {
    currentManifest = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest-two-record.json", import.meta.url)));
    currentManifest.schemaVersion = 2;
    currentManifest.recordInventory = { ...CURRENT_REWARDS_RECORD_INVENTORY };
    currentManifest.policy.globalRecordDenominator = 341;
    currentManifest.policy.currentUnavailableRecordCount = 341;
    currentManifest.accounting.ledgerPath = ledgerPath;
    currentManifest.localMaintenanceTuple = {};
    const { manifestDigest: _oldDigest, ...finalBody } = currentManifest;
    currentManifest.manifestDigest = sha256Canonical(finalBody);
    fs.writeFileSync(manifestFile, JSON.stringify(currentManifest));
    policy.scope = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
    policy.budget.sourceGroupMaxStarts = 25;
    policy.manifestDigest = currentManifest.manifestDigest;
    policy.appSnapshotCommit = currentManifest.applicationSnapshotCommit;
    Object.assign(policy.allocation, { manifestDigest: policy.manifestDigest, appSnapshotCommit: policy.appSnapshotCommit,
      groupConsumedStarts: [0, 0], futureGroupStarts: [25, 25] });
  }
  // The standing policy binds the allocation (schema 2), so it is signed over the policy as finally edited.
  policy.standingPolicy = await signTestStandingPolicy(policy, { now: new Date(authorityAt) });
  const unsigned = { ...(await makeAuthority(material, policy, new Date(authorityAt), validForMs ? { validForMs } : {})), ...(mode ? { mode } : {}) };
  if (current) {
    for (const role of ["reviewer", "judge"]) {
      const { signatureBase64: _oldSignature, ...core } = unsigned.roleAuthorizations[role];
      core.decision = a6PilotScopeDecision(unsigned.scope);
      if (role === "judge") core.nonce = await a6AuthorityInternals.reviewerBindingNonce(unsigned.roleAuthorizations.reviewer);
      const signature = await crypto.webcrypto.subtle.sign("Ed25519", material[role].privateKey,
        await a6AuthorityInternals.roleSigningBytes(core));
      unsigned.roleAuthorizations[role] = { ...core, signatureBase64: Buffer.from(signature).toString("base64") };
    }
  }
  const authority = await signCatalogEnvelope(unsigned, { keyId: KEY_ID, privateKeyPkcs8: material.appPrivateKeyPkcs8 });
  const authorityBytes = Buffer.from(JSON.stringify(authority));
  await initializeA6AuthorityRevocationFloor({ root: path.join(stateRoot, "a6-authority-revocations"), authority });
  const policyFile = path.join(tmp, "issuance-policy.json");
  fs.writeFileSync(policyFile, JSON.stringify(policy), { mode: 0o600 });
  // Credential by reference: a 0400 file under the allowed directory of an isolated HOME.
  const credentialDirectory = path.join(process.env.HOME, ".config", "catalystcash", "freshness");
  fs.mkdirSync(credentialDirectory, { recursive: true, mode: 0o700 });
  const credentialFile = path.join(credentialDirectory, `scoped-report-token-${path.basename(tmp).slice(-6)}`);
  fs.writeFileSync(credentialFile, `${TOKEN}\n`, { mode: 0o400 });
  const config = { schemaVersion: 1, type: "production-scoped-run", maintenanceRoot, owner: OWNER, epoch: 1, policyFile, nativeReleaseDirectory: path.join(tmp, "record-release"), endpoint: "https://api.catalystcash.test", reportCredentialRef: `file:${credentialFile}`, timeoutMs: 5000 };
  fs.writeFileSync(path.join(root, "scoped-run.json"), JSON.stringify(config), { mode: 0o600 });
  // The Worker: real route + SQL, standing config bound to this authority, reached through fetch.
  const databaseFile = fileBacked ? path.join(tmp, "current341-operations-test.sqlite") : null;
  if (databaseFile) {
    const fd = fs.openSync(databaseFile, "wx", 0o600);
    fs.closeSync(fd);
  }
  const db = d1(databaseFile);
  cleanups.push(() => db.close());
  const databaseIdentity = databaseFile ? fs.statSync(databaseFile) : null;
  const civilDate = latestCalendarOccurrence(now).civilDate;
  const standing = { assignmentIdentity: sha(JSON.stringify([authority.authorityId, authority.authorityEpoch, policy.selectionHash, cohortHash])), authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch, cohort, cohortHash, denominator: 339, owner: OWNER, selectionHash: policy.selectionHash, timeZone: "America/New_York", windowStart: civilDate, windowEnd: civilDate };
  if (current) standing.inventoryBinding = {
    recordInventory: { ...CURRENT_REWARDS_RECORD_INVENTORY }, manifestDigest: policy.manifestDigest,
    appSnapshotCommit: policy.appSnapshotCommit, selectionHash: policy.selectionHash,
    authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch,
    authorityHash: await a6UnsignedAuthorityHash(authority), cohortHash,
  };
  if (current) standing.denominator = 341;
  const env = { DB: db, CATALOG_CONTROL_SCOPED_REPORT_TOKEN: TOKEN, CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(standing) };
  const worker = { fail: null, calls: [] };
  const fetch = vi.fn(async (url, init) => {
    worker.calls.push({ url: String(url), method: init.method });
    if (worker.fail && (worker.fail.method === undefined || worker.fail.method === init.method)) return new Response(JSON.stringify({ error: "down" }), { status: worker.fail.status });
    const request = new Request(url, { method: init.method, headers: init.headers, body: init.body });
    return handleCatalogControlRoute({ request, url: new URL(request.url), env, workerLog: vi.fn() });
  });
  const remote = async () => JSON.parse(new TextDecoder().decode(await (await fetch(`https://api.catalystcash.test/api/admin/catalog-control/scoped-occurrence-status?occurrence=daily:${civilDate}`, { method: "GET", headers: { Authorization: `Bearer ${TOKEN}` } })).arrayBuffer()));
  // Seed the Worker directly (as if an earlier process had posted), outside the transport under test.
  const seed = async (payload) => (await fetch("https://api.catalystcash.test/api/admin/catalog-control/scoped-occurrence-report", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) })).status;
  const verifySelection = vi.fn(async () => ({ selectionHash: policy.selectionHash, manifestDigest: policy.manifestDigest, directory: stage, manifestFile, app: { checkout: tmp, applicationSnapshotCommit: policy.appSnapshotCommit }, candidate: { rootHash: policy.runtimeRootHash }, prior: { root: priorRoot } }));
  const executeSelection = vi.fn(async (_root, { claim, authorityHash }) => {
    const expected = { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner, ownerEpoch: claim.ownerEpoch, authorityHash: sha(authorityBytes), authorityEpoch: claim.authority.epoch, cohortHash: claim.authority.cohortHash, selectionHash: claim.selectionHash };
    return { code: 0, signal: null, scheduled: false, attemptId: "attempt-" + authorityHash.slice(0, 8), expected, authorityEvidence: retainScopedAttemptEvidence(claim, { attemptId: "attempt-" + authorityHash.slice(0, 8), expected }) };
  });
  const compileScoped = vi.fn(async ({ execution }) => ({ code: 0, accounting: { eligibleRecordCount: 8 },
    nativeOutcomes: cohort.map((recordId, n) => ({ recordId, runtimeBindingPrepared: n < 8, reasonCodes: n < 8 ? [] : ["FULL_NATIVE_SEMANTIC_DEBT"] })),
    reportCapability: { authorityEvidence: execution.authorityEvidence, type: "private-scoped-report-projection", publicationAuthorization: false, occurrence: { ...execution.expected }, scopedObservation: { attemptId: execution.attemptId },
      fullAnchor: { nativeReleaseId: "fixture-record-release", nativeBridgeHash: "b".repeat(64), appSnapshotCommit: "0".repeat(40) } },
    provenance: { attemptId: execution.attemptId } }));
  const run = (overrides = {}) => productionScopedRunBridge({ root, stage, authority, authorityBytes, executeSelection, verifySelection, verifyTuple: () => ({ authority: "NONE" }), fetch, now, pinnedKeys: { [KEY_ID]: material.appPublicKeySpki }, compileScoped, ...overrides });
  return { tmp, root, stage, maintenanceRoot, stateRoot, ledgerPath, policy, authority, authorityBytes, material, config, worker, fetch, remote, seed, currentManifest, standing, env, verifySelection, executeSelection, compileScoped, run, databaseFile, databaseIdentity };
}

beforeEach(() => {
  previousHome = process.env.HOME;
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "production-scoped-run-home-")));
  cleanups.push(() => fs.rmSync(home, { recursive: true, force: true }));
  process.env.HOME = home;
});


// Real disposable process exits, original current341 association and durable bridges; all
// authority pins/tuple/clock/execution/compiler/provider remain isolated TEST inputs.
describe("current341 owned interruption recovery (component TEST only)", () => {
  it("C206 binds evening standing and remote status to New York today across UTC midnight", async () => {
    const now = "2026-10-27T00:30:00.000Z";
    const f = await fixture({ now, authorityAt: now });
    expect(f.standing).toMatchObject({ windowStart: "2026-10-26", windowEnd: "2026-10-26" });
    await f.remote();
    expect(new URL(f.worker.calls.at(-1).url).searchParams.get("occurrence")).toBe("daily:2026-10-26");
  });
  it("settles an interrupted341claim through the Worker without a new execution or budget reset", async () => {
    const f = await fixture({ current: true }), ledger = fs.readFileSync(f.ledgerPath);
    const floorFile = path.join(f.stateRoot, "a6-authority-revocations", "genesis.json");
    const floor = fs.readFileSync(floorFile);
    const binding = f.standing.inventoryBinding;
    const context = { id: f.authority.authorityId, epoch: 1, validFrom: f.authority.validFrom,
      validUntil: f.authority.validUntil, selectionHash: f.policy.selectionHash, cohortHash: binding.cohortHash,
      allocation: f.policy.allocation, manifestDigest: f.policy.manifestDigest,
      appSnapshotCommit: f.policy.appSnapshotCommit, runtimeRootHash: f.policy.runtimeRootHash,
      releaseBindingHash: f.policy.releaseBindingHash, sourceGroupsHash: f.policy.sourceGroupsHash };
    const input = { root: f.maintenanceRoot, owner: OWNER, epoch: 1, now: NOW,
      assignment: { selectionHash: f.policy.selectionHash, stageRoot: f.root, cohort: f.standing.cohort,
        inventoryBinding: binding }, authority: context, admissionAuthorityHash: binding.authorityHash,
      authorityEvidence: { admissionCanonicalHash: binding.authorityHash, executionCanonicalHash: binding.authorityHash,
        executionBytesHash: sha(f.authorityBytes) } };
    const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e",
      `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(input)},
        execute: async () => process.exit(74), report: async () => { throw new Error("unreachable"); } });`],
      { encoding: "utf8", timeout: 10000 });
    expect(child.status, child.stderr).toBe(74);
    const claimed = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(claimed).toMatchObject({ status: "CLAIMED", claimPid: child.pid, inventoryBinding: binding });
    expect(claimed.report).toBeUndefined();
    expect((await f.run({ claimNew: false, isAlive: () => true })).reconciliation)
      .toEqual([expect.objectContaining({ status: "CLAIMED", live: true })]);
    expect(f.worker.calls).toEqual([]);
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows[0]).toEqual(claimed);
    const recovered = await f.run();
    expect(recovered).toMatchObject({ code: 78, operationalCredit: "NONE",
      occurrence: { status: "FAILED", dispatched: 0 }, ledger: { appended: 0 } });
    expect(recovered.reconciliation).toEqual([expect.objectContaining({ before: "CLAIMED",
      status: "FAILED", interrupted: true, live: false })]);
    const closed = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(closed).toMatchObject({ status: "FAILED", attempt: 1, inventoryBinding: binding });
    expect(closed.claimToken).toBeUndefined();
    expect(closed.report.payload).toMatchObject({ denominator: 341, inventoryBinding: binding,
      liveness: { status: "failed" }, capture: { status: "unavailable" }, compilation: { status: "unavailable" } });
    expect(closed.report.payload.outcomes).toHaveLength(2);
    expect(closed.report.payload.outcomes.every(item => item.reasons.includes("SCOPED_EXECUTION_INTERRUPTED"))).toBe(true);
    const remote = await f.remote();
    expect(remote.report.status).toBe("INCOMPLETE"); expect(remote.incident.status).toBe("INCOMPLETE");
    expect(JSON.parse(remote.report.payload_json)).toEqual(closed.report.payload);
    const notice = outboxStatus(f.maintenanceRoot).messages[0];
    expect(fs.readFileSync(path.join(f.maintenanceRoot, "tasks", `${notice.revision}.txt`), "utf8"))
      .toContain("interrupted before a report was persisted");
    expect((await f.run()).occurrence).toMatchObject({ status: "FAILED", dispatched: 0 });
    expect(f.worker.calls.filter(call => call.method === "POST")).toHaveLength(1);
    expect(outboxStatus(f.maintenanceRoot).messages).toHaveLength(1);
    expect(f.executeSelection).not.toHaveBeenCalled(); expect(f.compileScoped).not.toHaveBeenCalled();
    expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger); expect(fs.readFileSync(floorFile)).toEqual(floor);
    expect(fs.existsSync(path.join(path.dirname(floorFile), "floor.json"))).toBe(false);
  });

  it("fences a dead341notice dispatch until explicit immutable provider reconciliation", async () => {
    const { f, row, wake, notify } = await current341NotificationFixture();
    const ledger = fs.readFileSync(f.ledgerPath), selected = await f.verifySelection(f.stage);
    const module = new URL("./freshness-maintenance-bridge.mjs", import.meta.url).href;
    const input = { stage: f.stage, expectedRoot: f.maintenanceRoot, args: wake() };
    const child = spawnSync(process.execPath, ["--input-type=module", "-e",
      `import { productionNotificationBridge } from ${JSON.stringify(module)};
        await productionNotificationBridge({ ...${JSON.stringify(input)},
          verifySelection: async () => (${JSON.stringify(selected)}),
          verifyTuple: () => ({ digest: ${JSON.stringify(f.policy.selectionHash)}, authority: "NONE" }),
          fetch: async () => process.exit(76) });`], { encoding: "utf8", timeout: 10000 });
    expect(child.status, child.stderr).toBe(76);
    const claimed = outboxStatus(f.maintenanceRoot).messages[0];
    expect(claimed).toMatchObject({ status: "CLAIMED", attempts: 1, claim: { pid: child.pid },
      id: row.id, requestIdentity: row.id });
    const provider = vi.fn(async () => new Response(JSON.stringify({ id: "fixture-recovered341-provider" })));
    expect((await notify(wake(), provider)).outcome).toMatchObject({ status: "NOT_DUE", attempted: 0 });
    expect(provider).not.toHaveBeenCalled();
    expect((await notify(wake("2026-09-20T13:20:00.000Z", ["--reconcile-id", row.id]), provider)).outcome.status)
      .toBe("ACCEPTED");
    expect(provider).toHaveBeenCalledOnce();
    expect(provider.mock.calls[0][1].headers["Idempotency-Key"]).toBe(row.id);
    expect(JSON.parse(provider.mock.calls[0][1].body).text)
      .toBe(fs.readFileSync(path.join(f.maintenanceRoot, "tasks", `${row.revision}.txt`), "utf8"));
    expect((await notify(wake("2026-09-20T13:21:00.000Z"), provider)).outcome.status).toBe("NOT_DUE");
    expect(provider).toHaveBeenCalledOnce();
    expect(outboxStatus(f.maintenanceRoot).messages).toHaveLength(1);
    expect(outboxStatus(f.maintenanceRoot).messages[0]).toMatchObject({ status: "ACCEPTED", attempts: 1,
      provider: { accepted: true, delivered: false } });
    expect(f.executeSelection).toHaveBeenCalledOnce(); expect(f.compileScoped).toHaveBeenCalledOnce();
    expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger);
  });
});
afterEach(() => {
  if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

describe("one scheduled occurrence, end to end through the production composition", () => {
  it("admits, claims once, executes with that exact claim, compiles, reports over the authenticated route and completes quietly", async () => {
    const f = await fixture();
    const result = await f.run();
    expect(result).toMatchObject({ mode: "PRODUCTION_SCOPED_RUN", code: 0, selectionHash: f.policy.selectionHash, admission: { authorityId: f.authority.authorityId, authorityEpoch: 1 }, credential: expect.stringMatching(/^file:\.config\/catalystcash\/freshness\/scoped-report-token-/), reconciliation: [], execution: { ok: true, code: 0 }, compilation: { ok: true, eligibleRecordCount: 8 }, ledger: { appended: 0 }, notification: { status: "QUIET" }, operationalCredit: "NONE" });
    expect(result.occurrence).toMatchObject({ status: "COMPLETED", occurrence: "daily:2026-09-20", dispatched: 1, result: { code: 0, reported: true } });
    expect(f.executeSelection).toHaveBeenCalledOnce();
    // The receipt names the FULL anchor the day was compiled against, and carries the exact
    // accounting and per-record outcomes a counted-cycle verdict needs — and nothing else.
    expect(result.compilation).toEqual({ ok: true, eligibleRecordCount: 8, nativeReleaseDirectory: f.config.nativeReleaseDirectory,
      nativeReleaseId: "fixture-record-release", nativeBridgeHash: "b".repeat(64),
      accounting: { eligibleRecordCount: 8 },
      outcomes: cohort.map((recordId, n) => ({ recordId, runtimeBindingPrepared: n < 8, reasonCodes: n < 8 ? [] : ["FULL_NATIVE_SEMANTIC_DEBT"] })) });
    const [protectedRoot, { claim, authorityHash }] = f.executeSelection.mock.calls[0];
    expect(protectedRoot).toBe(f.root);
    expect(authorityHash).toBe(result.admission.authorityHash);
    expect(claim).toMatchObject({ occurrence: "daily:2026-09-20", owner: OWNER, ownerEpoch: 1, selectionHash: f.policy.selectionHash, authority: { id: f.authority.authorityId, epoch: 1, cohortHash }, admissionAuthorityHash: authorityHash, authorityEvidence: { admissionCanonicalHash: authorityHash, executionCanonicalHash: authorityHash, executionBytesHash: sha(f.authorityBytes) } });
    const row = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(row).toMatchObject({ status: "COMPLETED", claimPid: process.pid, executionEvidence: { attemptId: result.execution.attemptId } });
    expect(row.report.payload.authorityEvidence).toEqual(row.executionEvidence);
    // The Worker holds exactly that payload, as COMPLETED, reached only over the route.
    expect(result.transport).toEqual([expect.objectContaining({ operation: "report", httpStatus: 201, code: "ACCEPTED" })]);
    expect(f.worker.calls.map((call) => call.method)).toEqual(["POST"]);
    const stored = await f.remote();
    expect(stored.report.status).toBe("COMPLETED");
    expect(JSON.parse(stored.report.payload_json)).toEqual(row.report.payload);
    expect(stored.incident).toBeNull();
    expect(outboxStatus(f.maintenanceRoot).messages).toHaveLength(0);
    // Secrets stay references: nothing in the receipt or the durable state carries the token.
    for (const text of [JSON.stringify(result), fs.readFileSync(path.join(f.maintenanceRoot, "scoped-occurrences.json"), "utf8")]) expect(text).not.toContain(TOKEN);
  });

  it("runs the occurrence once when invoked twice, and a --reconcile invocation claims nothing", async () => {
    const f = await fixture();
    await f.run();
    const again = await f.run();
    expect(again.occurrence).toMatchObject({ status: "COMPLETED", dispatched: 0 });
    expect(again.transport).toEqual([]);
    expect(f.executeSelection).toHaveBeenCalledOnce();
    const reconcile = await f.run({ claimNew: false });
    expect(reconcile.occurrence).toBeNull();
    expect(reconcile.execution).toBeNull();
    expect(f.executeSelection).toHaveBeenCalledOnce();
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows).toHaveLength(1);
  });
});

describe("the boundaries where a real process fails", () => {
  it("keeps execution success distinct from report acceptance: an unreachable Worker leaves REPORT_PENDING, notifies, and the next invocation reconciles without re-executing", async () => {
    const f = await fixture();
    f.worker.fail = { status: 503, method: "POST" };
    const first = await f.run();
    expect(first.occurrence).toMatchObject({ status: "REPORT_PENDING", dispatched: 1, result: { code: 0, reported: false } });
    expect(first.execution).toMatchObject({ ok: true });
    expect(first.transport).toEqual([expect.objectContaining({ operation: "report", httpStatus: 503, code: "SCOPED_REPORT_UNAVAILABLE" })]);
    expect(first.notification).toMatchObject({ status: "PUBLISHED", messages: [{ occurrence: "daily:2026-09-20", outcome: "REPORT_PENDING" }] });
    const task = outboxStatus(f.maintenanceRoot).messages[0];
    expect(task).toMatchObject({ urgent: true, status: "QUEUED", group: "daily:2026-09-20" });
    const text = fs.readFileSync(path.join(f.maintenanceRoot, "tasks", `${task.revision}.txt`), "utf8");
    expect(text).toContain("Local execution: completed.");
    expect(text).toContain("Worker report: not accepted (SCOPED_REPORT_UNAVAILABLE http 503).");
    expect(text).not.toContain(TOKEN);
    expect((await f.remote()).report).toBeNull();
    f.worker.fail = null;
    const second = await f.run();
    expect(second.reconciliation).toEqual([expect.objectContaining({ occurrence: "daily:2026-09-20", before: "REPORT_PENDING", status: "COMPLETED", reconciled: true })]);
    expect(second.occurrence).toMatchObject({ status: "COMPLETED", dispatched: 0 });
    expect(second.transport.map((entry) => [entry.operation, entry.code])).toEqual([["status", "OK"], ["report", "ACCEPTED"]]);
    expect(f.executeSelection).toHaveBeenCalledOnce();
    expect(second.notification.status).toBe("QUIET");
    expect((await f.remote()).report.status).toBe("COMPLETED");
  });

  it("reports an execution failure as an INCOMPLETE day, with the refusal named, and notifies once", async () => {
    const f = await fixture();
    f.executeSelection.mockRejectedValueOnce(new Error("selection: SCOPED_SELECTOR_EXECUTION_FAILED"));
    const result = await f.run();
    expect(result.occurrence).toMatchObject({ status: "FAILED", result: { code: 78, signal: "SCOPED_SELECTOR_EXECUTION_FAILED", reported: true } });
    expect(result.execution).toEqual({ ok: false, code: "SCOPED_SELECTOR_EXECUTION_FAILED" });
    expect(result.compilation).toBeNull();
    const stored = await f.remote();
    expect(stored.report.status).toBe("INCOMPLETE");
    expect(JSON.parse(stored.report.payload_json).outcomes.every((item) => item.status === "debt" && item.reasons[0] === "SCOPED_SELECTOR_EXECUTION_FAILED")).toBe(true);
    expect(stored.incident.status).toBe("INCOMPLETE");
    expect(result.notification.messages).toEqual([expect.objectContaining({ outcome: "FAILED" })]);
    const again = await f.run();
    expect(again.occurrence).toMatchObject({ status: "FAILED", dispatched: 0 });
    expect(again.notification.status).toBe("QUIET");
    expect(outboxStatus(f.maintenanceRoot).messages).toHaveLength(1);
  });

  it("separates a compilation failure from a successful execution", async () => {
    const f = await fixture();
    f.compileScoped.mockRejectedValueOnce(new TypeError("scoped compiler: PUBLISHED_SNAPSHOT_MISMATCH"));
    const result = await f.run();
    expect(result.execution).toMatchObject({ ok: true, code: 0 });
    expect(result.compilation).toEqual({ ok: false, code: "PUBLISHED_SNAPSHOT_MISMATCH" });
    expect(result.occurrence).toMatchObject({ status: "FAILED", result: { signal: "SCOPED_COMPILATION_FAILED", reported: true } });
    expect(result.code).toBe(78);
    const stored = await f.remote();
    expect(stored.report.status).toBe("INCOMPLETE");
    // The report says what happened: the child ran and captured; only compilation failed.
    const payload = JSON.parse(stored.report.payload_json);
    expect([payload.liveness, payload.capture, payload.compilation, payload.delivery]).toEqual([{ status: "completed" }, { status: "completed" }, { status: "failed" }, { status: "completed" }]);
    expect(payload.authorityEvidence.attemptId).toBe(result.execution.attemptId);
    expect(fs.readFileSync(path.join(f.maintenanceRoot, "tasks", `${outboxStatus(f.maintenanceRoot).messages[0].revision}.txt`), "utf8")).toContain("Local execution: completed; compilation of the attempt failed.");
  });

  it("holds a conflicting Worker day as REPORT_CONFLICT and says so", async () => {
    const f = await fixture();
    // The Worker already holds a different COMPLETED report for today (an earlier, divergent process).
    const first = await f.run();
    const stored = JSON.parse((await f.remote()).report.payload_json);
    const other = await fixture();
    // Same identities, different outcomes, posted as COMPLETED under this Worker's standing config.
    expect(await f.seed({ ...stored, outcomes: stored.outcomes.map((item) => ({ ...item, evidenceHash: "f".repeat(64) })) })).toBe(409);
    expect(first.occurrence.status).toBe("COMPLETED");
    // Now a Mac whose local row differs from what its Worker holds.
    const divergent = await other.run();
    expect(divergent.occurrence.status).toBe("COMPLETED");
    const held = JSON.parse((await other.remote()).report.payload_json);
    // Rewrite the local row's report digest to a different payload so the next reconcile conflicts.
    const file = path.join(other.maintenanceRoot, "scoped-occurrences.json");
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    state.rows[0].status = "REPORT_PENDING"; state.rows[0].report.accepted = false; state.rows[0].result.reported = false;
    state.rows[0].report.payload = { ...held, outcomes: held.outcomes.map((item) => ({ ...item, evidenceHash: "e".repeat(64) })) };
    state.rows[0].report.digest = sha(JSON.stringify(state.rows[0].report.payload));
    fs.writeFileSync(file, JSON.stringify(state, null, 2) + "\n");
    const conflict = await other.run();
    expect(conflict.reconciliation).toEqual([expect.objectContaining({ before: "REPORT_PENDING", status: "REPORT_CONFLICT" })]);
    expect(conflict.code).toBe(78);
    expect(conflict.notification.messages).toEqual([expect.objectContaining({ occurrence: "daily:2026-09-20", outcome: "REPORT_CONFLICT" })]);
    expect(fs.readFileSync(path.join(other.maintenanceRoot, "tasks", `${outboxStatus(other.maintenanceRoot).messages[0].revision}.txt`), "utf8")).toContain("already holds a different COMPLETED report");
    expect(other.executeSelection).toHaveBeenCalledOnce();
  });

  it("settles a claim whose process died after persisting its report: reconciled by status, re-posted only if the Worker never got it, never re-executed", async () => {
    const f = await fixture();
    const context = { id: f.authority.authorityId, epoch: 1, validFrom: f.authority.validFrom, validUntil: f.authority.validUntil, selectionHash: f.policy.selectionHash, cohortHash, allocation: f.policy.allocation, manifestDigest: f.policy.manifestDigest, appSnapshotCommit: f.policy.appSnapshotCommit, runtimeRootHash: f.policy.runtimeRootHash, releaseBindingHash: f.policy.releaseBindingHash, sourceGroupsHash: f.policy.sourceGroupsHash };
    const input = { root: f.maintenanceRoot, owner: OWNER, epoch: 1, now: NOW, assignment: { selectionHash: f.policy.selectionHash, stageRoot: f.root, cohort }, authority: context };
    const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
    const outcomes = cohort.map((recordId, n) => ({ recordId, status: n < 8 ? "eligible" : "debt", reasons: n < 8 ? [] : ["FULL_NATIVE_SEMANTIC_DEBT"], evidenceHash: "a".repeat(64) }));
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(input)}, execute: async () => (${JSON.stringify({ code: 0, outcomes })}), report: async () => process.exit(75) });`], { encoding: "utf8" });
    expect(child.status, child.stderr).toBe(75);
    const row = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(row).toMatchObject({ status: "CLAIMED", report: { accepted: false }, result: { code: 0 } });
    // Variant 1: the Worker never received it → GET absent → one POST → COMPLETED.
    const settled = await f.run();
    expect(settled.reconciliation).toEqual([expect.objectContaining({ before: "CLAIMED", status: "COMPLETED", reconciled: true })]);
    expect(settled.transport.map((entry) => [entry.operation, entry.code])).toEqual([["status", "OK"], ["report", "ACCEPTED"]]);
    expect(settled.occurrence).toMatchObject({ status: "COMPLETED", dispatched: 0 });
    expect(settled).toMatchObject({ code: 0, notification: { status: "QUIET" } });
    expect(f.executeSelection).not.toHaveBeenCalled();
    // Variant 2: the Worker had received it before the crash → GET present, same digest → no POST.
    const g = await fixture();
    const inputG = { ...input, root: g.maintenanceRoot, authority: { ...context, id: g.authority.authorityId }, assignment: { ...input.assignment, selectionHash: g.policy.selectionHash, stageRoot: g.root } };
    const childG = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(inputG)}, execute: async () => (${JSON.stringify({ code: 0, outcomes })}), report: async () => process.exit(75) });`], { encoding: "utf8" });
    expect(childG.status).toBe(75);
    expect(await g.seed(scopedOccurrenceStatus(g.maintenanceRoot).rows[0].report.payload)).toBe(201);
    const settledG = await g.run();
    expect(settledG.reconciliation).toEqual([expect.objectContaining({ before: "CLAIMED", status: "COMPLETED", reconciled: true })]);
    expect(settledG.transport.map((entry) => entry.operation)).toEqual(["status"]);
    expect(g.executeSelection).not.toHaveBeenCalled();
  });

  it("closes a claim left by a dead process as interrupted, reports it, notifies, and never re-executes that day", async () => {
    const f = await fixture();
    // A previous process claimed today's occurrence and died before persisting a report.
    const context = { id: f.authority.authorityId, epoch: 1, validFrom: f.authority.validFrom, validUntil: f.authority.validUntil, selectionHash: f.policy.selectionHash, cohortHash, allocation: f.policy.allocation, manifestDigest: f.policy.manifestDigest, appSnapshotCommit: f.policy.appSnapshotCommit, runtimeRootHash: f.policy.runtimeRootHash, releaseBindingHash: f.policy.releaseBindingHash, sourceGroupsHash: f.policy.sourceGroupsHash };
    const input = { root: f.maintenanceRoot, owner: OWNER, epoch: 1, now: NOW, assignment: { selectionHash: f.policy.selectionHash, stageRoot: f.root, cohort }, authority: context };
    const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(input)}, execute: async () => process.exit(74), report: async () => {} });`], { encoding: "utf8" });
    expect(child.status, child.stderr).toBe(74);
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows[0]).toMatchObject({ status: "CLAIMED", claimPid: child.pid });
    const result = await f.run();
    expect(result.reconciliation).toEqual([expect.objectContaining({ occurrence: "daily:2026-09-20", before: "CLAIMED", status: "FAILED", interrupted: true, live: false })]);
    expect(result.occurrence).toMatchObject({ status: "FAILED", dispatched: 0 });
    expect(f.executeSelection).not.toHaveBeenCalled();
    const stored = await f.remote();
    expect(stored.report.status).toBe("INCOMPLETE");
    expect(JSON.parse(stored.report.payload_json).outcomes[0].reasons).toEqual(["SCOPED_EXECUTION_INTERRUPTED"]);
    expect(result.notification.messages).toEqual([expect.objectContaining({ occurrence: "daily:2026-09-20", outcome: "FAILED" })]);
    expect(fs.readFileSync(path.join(f.maintenanceRoot, "tasks", `${outboxStatus(f.maintenanceRoot).messages[0].revision}.txt`), "utf8")).toContain("interrupted before a report was persisted");
    // A claim whose process is alive is a running occurrence: left alone, and today's run stands down.
    const other = await fixture();
    const alive = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify({ ...input, root: other.maintenanceRoot, authority: { ...context, id: other.authority.authorityId }, assignment: { ...input.assignment, selectionHash: other.policy.selectionHash, stageRoot: other.root } })}, execute: async () => process.exit(74), report: async () => {} });`], { encoding: "utf8" });
    expect(alive.status).toBe(74);
    const held = await other.run({ isAlive: () => true });
    expect(held.reconciliation).toEqual([expect.objectContaining({ before: "CLAIMED", status: "CLAIMED", live: true })]);
    expect(held.occurrence).toMatchObject({ status: "RECONCILIATION_REQUIRED", dispatched: 0 });
    expect(other.executeSelection).not.toHaveBeenCalled();
    expect(other.worker.calls).toEqual([]);
    // A stand-down is not silence: the Mac says the schedule is blocked, once per text.
    expect(held.code).toBe(78);
    expect(held.notification.messages).toEqual([expect.objectContaining({ occurrence: "daily:2026-09-20", outcome: "RECONCILIATION_REQUIRED" })]);
    expect(fs.readFileSync(path.join(other.maintenanceRoot, "tasks", `${outboxStatus(other.maintenanceRoot).messages[0].revision}.txt`), "utf8")).toContain("stood down");
    const again = await other.run({ isAlive: () => true });
    expect(again.notification.messages).toEqual([expect.objectContaining({ messageId: held.notification.messages[0].messageId })]);
    expect(outboxStatus(other.maintenanceRoot).messages).toHaveLength(1);
  });
});

describe("refusals happen before any claim, report or spend", () => {
  it("refuses an authority whose window has closed, touching nothing", async () => {
    const f = await fixture({ now: "2026-09-20T13:45:00.000Z", validForMs: 25 * 60_000 });
    await expect(f.run()).rejects.toThrow(/a6_authority/);
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows).toHaveLength(0);
    expect(f.executeSelection).not.toHaveBeenCalled();
    expect(f.worker.calls).toEqual([]);
  });
  it("refuses an OFFLINE_QUALIFICATION authority by its mode, with a valid policy and a pinned TEST signer", async () => {
    const f = await fixture({ mode: "OFFLINE_QUALIFICATION" });
    await expect(f.run()).rejects.toThrow("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows).toHaveLength(0);
    expect(f.executeSelection).not.toHaveBeenCalled();
    expect(f.worker.calls).toEqual([]);
  });
  it("refuses authority bytes that do not match the verified authority, and a signer that is not pinned", async () => {
    const f = await fixture();
    await expect(f.run({ authorityBytes: Buffer.from(JSON.stringify({ ...f.authority, validUntil: "2030-01-01T00:00:00.000Z" })) })).rejects.toThrow("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    const stranger = await signingMaterial();
    await expect(f.run({ pinnedKeys: { [KEY_ID]: stranger.appPublicKeySpki } })).rejects.toThrow(/signature_invalid/);
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows).toHaveLength(0);
    expect(f.worker.calls).toEqual([]);
  });
  it("refuses an unprotected, malformed or out-of-workspace configuration and an unusable credential reference", async () => {
    const f = await fixture();
    const file = path.join(f.root, "scoped-run.json");
    fs.chmodSync(file, 0o644);
    await expect(f.run()).rejects.toThrow("SCOPED_RUN_FILE_PROTECTION_INVALID");
    fs.chmodSync(file, 0o600);
    fs.writeFileSync(file, JSON.stringify({ ...f.config, extra: true }));
    await expect(f.run()).rejects.toThrow("SCOPED_RUN_CONFIGURATION_INVALID");
    fs.writeFileSync(file, JSON.stringify({ ...f.config, endpoint: "http://api.catalystcash.test" }));
    await expect(f.run()).rejects.toThrow("INVALID_SCOPED_REPORT_ENDPOINT");
    fs.writeFileSync(file, JSON.stringify({ ...f.config, maintenanceRoot: f.tmp }));
    await expect(f.run()).rejects.toThrow("DURABLE_WORKSPACE_ROOT_REQUIRED");
    fs.writeFileSync(file, JSON.stringify({ ...f.config, reportCredentialRef: `file:${path.join(f.tmp, "elsewhere")}` }));
    await expect(f.run()).rejects.toThrow("CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
    fs.writeFileSync(file, JSON.stringify({ ...f.config, reportCredentialRef: `file:${path.join(path.dirname(f.config.reportCredentialRef.slice(5)), "absent-unit-test")}` }));
    await expect(f.run()).rejects.toThrow(/ENOENT/);
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows).toHaveLength(0);
    expect(f.executeSelection).not.toHaveBeenCalled();
    expect(f.worker.calls).toEqual([]);
    expect(fs.readFileSync(f.ledgerPath, "utf8").split("\n").filter(Boolean)).toHaveLength(5);
  });
});

describe("current341 private reporter association (signed TEST fixture, no operational authority)", () => {
  it("passes the admitted exact manifest/cohort to a durable341claim and receives actual201", async () => {
    const f = await fixture({ current: true });
    expect(await f.run()).toMatchObject({ code: 0, occurrence: { status: "COMPLETED" } });
    const row = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(row.inventoryBinding).toEqual(f.standing.inventoryBinding);
    expect(row.report.payload).toMatchObject({ denominator: 341, inventoryBinding: f.standing.inventoryBinding });
    expect(row.report.payload.authorityEvidence.admissionCanonicalHash).toBe(row.inventoryBinding.authorityHash);
    expect((await f.remote()).report.status).toBe("COMPLETED");
  });
  it("retains341association and reports compile debt without a completed compiler witness", async () => {
    const f = await fixture({ current: true });
    f.compileScoped.mockRejectedValueOnce(new TypeError("selected compile failed"));
    expect(await f.run()).toMatchObject({ code: 78, occurrence: { status: "FAILED" }, notification: { status: "PUBLISHED" } });
    const row = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(row.report.payload).toMatchObject({ denominator: 341, inventoryBinding: f.standing.inventoryBinding,
      capture: { status: "completed" }, compilation: { status: "failed" } });
    expect(row.report.payload.authorityEvidence.attemptId).toMatch(/^attempt-/);
    expect((await f.remote()).report.status).toBe("INCOMPLETE");
  });
  it("refuses a manifest inventory association changed after verified selection before execution", async () => {
    const f = await fixture({ current: true });
    const file = path.join(f.stage, "manifest.json");
    const changed = JSON.parse(fs.readFileSync(file)); changed.applicationSnapshotCommit = "0".repeat(40);
    fs.writeFileSync(file, JSON.stringify(changed));
    await expect(f.run()).rejects.toThrow("SCOPED_INVENTORY_BINDING_REQUIRED");
    expect(f.executeSelection).not.toHaveBeenCalled();
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows).toEqual([]);
  });
});

// Current341 component composition only: signed TEST pins, injected execution/compiler,
// actual original Worker/SQL/transport helpers. No actual owner, network, grants or cycle credit.
describe("current341 connected operations delta (component TEST only)", () => {
  it("reopens the original single-authority341 report from owned readonly fileSQL", async () => {
    const f = await fixture({ current: true, fileBacked: true });
    expect(await f.run()).toMatchObject({ code: 0, occurrence: { status: "COMPLETED" } });
    const row = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(row.report.payload.authorityEvidence.executionCanonicalHash).toBe(row.inventoryBinding.authorityHash);
    const expected = f.env.DB.database.prepare("SELECT * FROM catalog_control_scoped_occurrence_reports").all();
    expect(expected).toHaveLength(1);
    f.env.DB.close();
    const identity = fs.statSync(f.databaseFile);
    for (const key of ["dev", "ino", "uid"]) expect(identity[key]).toBe(f.databaseIdentity[key]);
    expect(identity.nlink).toBe(1); expect(identity.mode & 0o077).toBe(0);
    const reopened = new DatabaseSync(f.databaseFile, { readOnly: true });
    try {
      const reports = reopened.prepare("SELECT * FROM catalog_control_scoped_occurrence_reports").all();
      expect(reports).toEqual(expected);
      expect(JSON.parse(reports[0].payload_json)).toEqual(row.report.payload);
      expect(JSON.parse(reports[0].payload_json).inventoryBinding).toEqual(f.standing.inventoryBinding);
      expect(() => reopened.prepare("DELETE FROM catalog_control_scoped_occurrence_reports").run()).toThrow(/readonly/);
    } finally { reopened.close(); }
  });

  it("monitors missing341 without local execution and sends one notice through the independent alert lane", async () => {
    const f = await fixture({ current: true });
    const ledger = fs.readFileSync(f.ledgerPath);
    expect(await monitorScopedOccurrences(f.env, { now: new Date("2026-09-20T13:29:00.000Z") }))
      .toMatchObject({ ok: true, checked: false, reason: "not_due" });
    for (const at of ["2026-09-20T13:30:00.000Z", "2026-09-20T13:31:00.000Z"])
      expect(await monitorScopedOccurrences(f.env, { now: new Date(at) })).toMatchObject({ ok: true, checked: true });
    const status = await f.remote();
    expect(status.report).toBeNull(); expect(status.incident.status).toBe("MISSING");
    expect(f.env.DB.database.prepare("SELECT * FROM catalog_control_scoped_occurrence_outbox").all()).toHaveLength(1);
    f.env.DISCORD_CATALOG_CONTROL_WEBHOOK_URL = "https://discord.com/api/webhooks/1/fixture-token";
    const notices = vi.fn(async () => new Response("", { status: 200 }));
    for (const at of ["2026-09-20T13:31:00.000Z", "2026-09-20T13:32:00.000Z"])
      expect(await dispatchScopedOccurrenceNotices(f.env, { now: new Date(at), fetchImpl: notices }))
        .toMatchObject({ ok: true, channel: "alert" });
    expect(notices).toHaveBeenCalledOnce();
    const text = JSON.parse(notices.mock.calls[0][1].body).content;
    expect(text).toContain("SCOPED OCCURRENCE MISSING: daily:2026-09-20");
    expect(text).not.toContain("INCOMPLETE");
    expect(f.executeSelection).not.toHaveBeenCalled(); expect(f.compileScoped).not.toHaveBeenCalled();
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows).toEqual([]);
    expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger);
  });

  it("reconciles a lost341 report acknowledgment by status without executing or posting twice", async () => {
    const f = await fixture({ current: true }), ledger = fs.readFileSync(f.ledgerPath);
    let acknowledgmentLost = false;
    const transport = async (url, init) => {
      const response = await f.fetch(url, init);
      if (!acknowledgmentLost && init.method === "POST" && response.status === 201) {
        acknowledgmentLost = true; throw new Error("FIXTURE_LOST_REPORT_ACK");
      }
      return response;
    };
    const first = await f.run({ fetch: transport });
    expect(first.occurrence).toMatchObject({ status: "REPORT_PENDING", dispatched: 1 });
    const pending = scopedOccurrenceStatus(f.maintenanceRoot).rows[0];
    expect(pending.report.payload.inventoryBinding).toEqual(f.standing.inventoryBinding);
    expect((await f.remote()).report.status).toBe("COMPLETED");
    const recovered = await f.run({ claimNew: false });
    expect(recovered.reconciliation).toEqual([expect.objectContaining({ before: "REPORT_PENDING",
      status: "COMPLETED", reconciled: true })]);
    expect(recovered.occurrence).toBeNull(); expect(recovered.execution).toBeNull();
    expect(f.worker.calls.filter(call => call.method === "POST")).toHaveLength(1);
    expect(f.executeSelection).toHaveBeenCalledOnce(); expect(f.compileScoped).toHaveBeenCalledOnce();
    const rows = scopedOccurrenceStatus(f.maintenanceRoot).rows;
    expect(rows).toHaveLength(1); expect(rows[0].report.payload).toEqual(pending.report.payload);
    expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger);
  });
});

async function current341NotificationFixture() {
  const f = await fixture({ current: true });
  f.worker.fail = { status: 503, method: "POST" };
  expect((await f.run()).occurrence.status).toBe("REPORT_PENDING");
  const row = outboxStatus(f.maintenanceRoot).messages[0];
  expect(row).toMatchObject({ status: "QUEUED", group: "daily:2026-09-20" });
  const credentialFile = path.join(path.dirname(f.config.reportCredentialRef.slice(5)), "current341-resend-fixture");
  fs.writeFileSync(credentialFile, "re_TESTFIXTUREKEY_not_a_real_credential\n", { flag: "wx", mode: 0o600 });
  const commands = (verb, at = NOW) => [verb, "--root", f.maintenanceRoot, "--owner", OWNER, "--epoch", "1", "--now", at];
  const wake = (at = NOW, extra = []) => [...commands("wake", at), "--online", "true",
    "--transport", "resend", "--credential-ref", `file:${credentialFile}`, ...extra];
  const notify = (args, fetch) => productionNotificationBridge({ stage: f.stage, expectedRoot: f.maintenanceRoot,
    args, fetch, verifySelection: f.verifySelection, verifyTuple: () => ({ digest: f.policy.selectionHash, authority: "NONE" }) });
  return { f, row, commands, wake, notify };
}

// The message comes from the current341 run. Delivery/tuple/credential/provider are TEST seams;
// an online flag or injected ACCEPTED/DELIVERED result never proves live readiness or email.
describe("current341 generated notice reconciliation (component TEST only)", () => {
  it("reconciles UNKNOWN with the same immutable request and distinguishes acceptance from delivery", async () => {
    const { f, row, commands, wake, notify } = await current341NotificationFixture();
    const calls = [];
    const fetch = async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) throw new Error("FIXTURE_SEND_TIMEOUT");
      return new Response(JSON.stringify({ id: "fixture-current341-provider", ...(init.method === "GET" ? { last_event: "delivered" } : {}) }));
    };
    expect((await notify(wake(), fetch)).outcome).toMatchObject({ status: "UNKNOWN", id: row.id });
    await expect(notify([...commands("resend"), "--id", row.id, "--action-key", "blind-retry"], fetch))
      .rejects.toThrow("RETRY_FAILED_ONLY_RECONCILE_UNKNOWN");
    expect(calls).toHaveLength(1);
    const accepted = await notify(wake("2026-09-20T13:20:00.000Z", ["--reconcile-id", row.id]), fetch);
    expect(accepted).toMatchObject({ authority: "NONE", enabled: false, operationalCredit: "NONE",
      outbox: { root: f.maintenanceRoot, owner: OWNER }, outcome: { status: "ACCEPTED" } });
    expect(calls[1].init.body).toBe(calls[0].init.body);
    expect(calls[1].init.headers["Idempotency-Key"]).toBe(row.id);
    expect(calls[0].init.headers["Idempotency-Key"]).toBe(row.id);
    expect(outboxStatus(f.maintenanceRoot).messages[0].provider.delivered).toBe(false);
    expect((await notify(wake("2026-09-20T13:21:00.000Z", ["--reconcile-id", row.id]), fetch)).outcome.status)
      .toBe("DELIVERED");
    expect(calls[2].init.method).toBe("GET");
    expect(calls[2].url).toBe("https://api.resend.com/emails/fixture-current341-provider");
    expect(outboxStatus(f.maintenanceRoot).messages[0]).toMatchObject({ attempts: 1, provider: { accepted: true, delivered: true } });
    expect(f.executeSelection).toHaveBeenCalledOnce(); expect(f.compileScoped).toHaveBeenCalledOnce();
  });

  it("holds an idless UNKNOWN beyond the deduplication cutoff without another provider request", async () => {
    const { f, row, wake, notify } = await current341NotificationFixture();
    const fetch = vi.fn(async () => { throw new Error("FIXTURE_SEND_TIMEOUT"); });
    expect((await notify(wake(), fetch)).outcome.status).toBe("UNKNOWN");
    await expect(notify(wake("2026-09-21T13:05:00.000Z", ["--reconcile-id", row.id]), fetch))
      .rejects.toThrow("RECONCILE_OUTSIDE_PROVIDER_IDEMPOTENCY_WINDOW");
    expect(fetch).toHaveBeenCalledOnce();
    expect(outboxStatus(f.maintenanceRoot).messages[0]).toMatchObject({ status: "UNKNOWN", attempts: 1 });
    expect(f.executeSelection).toHaveBeenCalledOnce(); expect(f.compileScoped).toHaveBeenCalledOnce();
  });

  it("deduplicates manual retry intent and accepts one provider copy after transient failure", async () => {
    const { f, row, commands, wake, notify } = await current341NotificationFixture();
    const fetch = vi.fn(async () => fetch.mock.calls.length === 1
      ? new Response(JSON.stringify({ error: "rate" }), { status: 429, headers: { "Retry-After": "17" } })
      : new Response(JSON.stringify({ id: "fixture-current341-provider" })));
    expect((await notify(wake(), fetch)).outcome.status).toBe("RETRY");
    const at = outboxStatus(f.maintenanceRoot).messages[0].nextAt;
    const intent = [...commands("resend"), "--id", row.id, "--action-key", "current341-manual-retry"];
    expect((await notify(intent, fetch)).outcome).toEqual({ id: row.id, deduplicated: false });
    expect((await notify(intent, fetch)).outcome).toEqual({ id: row.id, deduplicated: true });
    expect(fetch).toHaveBeenCalledOnce();
    expect((await notify(wake(at), fetch)).outcome.status).toBe("ACCEPTED");
    expect((await notify(wake(at), fetch)).outcome).toMatchObject({ status: "NOT_DUE", attempted: 0 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].body).toBe(fetch.mock.calls[1][1].body);
    expect(fetch.mock.calls[0][1].headers["Idempotency-Key"]).toBe(row.id);
    expect(fetch.mock.calls[1][1].headers["Idempotency-Key"]).toBe(row.id);
    expect(outboxStatus(f.maintenanceRoot).messages).toHaveLength(1);
    expect(f.executeSelection).toHaveBeenCalledOnce(); expect(f.compileScoped).toHaveBeenCalledOnce();
  });
});

// Connected local operations with explicit substituted FULL/native/child/compiler/provider boundaries.
// This never reopens C199 or claims a production counted day; signed production A=E predicates remain original.
function c206FixtureDate(RealDate, offset) {
  return class C206FixtureDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
    static now() { return RealDate.now() + offset; }
  };
}

it("C206 eligible TEST wake connects durable TEST day, single-authority341 Worker, notification reconciliation and independent recovery", async () => {
  // Keep wall and monotonic time advancing together at the same eligible civil
  // day in the test process and its fresh CLI restart.
  const clockOffset = Date.parse(NOW) - Date.now();
  const clockPreload = "data:text/javascript," + encodeURIComponent(
    `globalThis.Date = (${c206FixtureDate.toString()})(Date, ${clockOffset});`,
  );
  vi.stubGlobal("Date", c206FixtureDate(Date, clockOffset));
  const now = new Date().toISOString();
  const priorFetch = globalThis.fetch; globalThis.fetch = () => { throw Error("C206_NO_NETWORK"); };
  try {
    const f = await fixture({ current: true, fileBacked: true, now, authorityAt: now }), ledger = fs.readFileSync(f.ledgerPath);
    const floorFile = path.join(f.stateRoot, "a6-authority-revocations/genesis.json"), floor = fs.readFileSync(floorFile);
    fs.chmodSync(f.ledgerPath, 0o600);
    const renewalRoot = path.join(f.tmp, "TEST-renewal"); fs.mkdirSync(renewalRoot, { mode: 0o700 });
    const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED", stateRoot: f.stateRoot,
      ledgerPath: f.ledgerPath, appSnapshotCommit: f.policy.appSnapshotCommit, ownerPrincipalId: OWNER, ownerEpoch: 1,
      expectedHosts: ["onepay.com", "paypal.com"], expectedSourceCount: 2, maximumStarts: 4, environmentModule: null,
      environmentModuleSha256: null, delegation: null, revocation: null };
    fs.writeFileSync(path.join(renewalRoot, "pilot-anchor-renewal.json"), JSON.stringify(config), { mode: 0o600 });
    let wakeCalls = 0, firstPost = true, produced;
    wakeBoundary206.dispatch = ({ root }) => { wakeCalls++; return runRecordedPilotDay({ config: readAnchorRenewalConfiguration(root), qualification: {}, execute: async context => {
      const scoped = await f.run({ fetch: async (url, init) => {
        const response = await f.fetch(url, init);
        if (init.method === "POST" && firstPost) { firstPost = false; throw Error("TEST_LOST_ACK_AFTER_REAL_SQL"); }
        return response;
      } });
      expect(scoped.occurrence.status).toBe("REPORT_PENDING"); produced = scoped;
      const receipt = { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", code: 78, counted: false,
        completedSteps: [...CYCLE_STEPS], stoppedAt: "C206_SUBSTITUTED_ANCHOR_NATIVE_BOUNDARIES_NO_PRODUCTION_CREDIT",
        ledgerPrefixSha256: sha(ledger), anchorReceipt: { TEST: "explicit-substituted-anchor-native-boundary" }, runReceipt: scoped,
        verdict: { counted: false, civilDate: context.civilDate, reason: "TEST_BOUNDARIES_NOT_PRODUCTION_EVIDENCE" } };
      const evidence = [{ ledgerPrefixSha256: receipt.ledgerPrefixSha256 }, { anchorReceipt: receipt.anchorReceipt },
        { status: 0, anchorReceipt: receipt.anchorReceipt }, { runReceipt: receipt.runReceipt }, { verdict: receipt.verdict }];
      for (const [i, step] of CYCLE_STEPS.entries()) await context.recordProgress({ step, evidence: evidence[i] });
      return receipt;
    } }); };
    const wake = await runPilotWakeCommand(renewalRoot); expect(wake.counted).toBe(false); expect(wake.cycleReceipt.completedSteps).toEqual(CYCLE_STEPS);
    const remote = await f.remote(); expect(remote.report.status).toBe("COMPLETED");
    const payload = JSON.parse(remote.report.payload_json); expect(payload.denominator).toBe(341);
    expect(payload.authorityEvidence.admissionCanonicalHash).toBe(payload.authorityEvidence.executionCanonicalHash);
    const reportHash = sha(remote.report.payload_json); expect(produced.notification.status).toBe("PUBLISHED");
    const localReport = scopedOccurrenceStatus(f.maintenanceRoot).rows[0].report;
    expect((await f.run({ claimNew: false })).reconciliation).toEqual([expect.objectContaining({ status: "COMPLETED", dispatched: 0 })]);
    expect(scopedOccurrenceStatus(f.maintenanceRoot).rows[0].report.payload).toEqual(localReport.payload);
    expect(f.executeSelection).toHaveBeenCalledOnce(); expect(f.compileScoped).toHaveBeenCalledOnce();
    const task = outboxStatus(f.maintenanceRoot).messages[0], text = copyTask(f.maintenanceRoot, task.id);
    expect(text).toMatch(/reconcil|report|SCOPED/i); expect(text).toContain(payload.occurrence);
    const keyFile = path.join(path.dirname(f.config.reportCredentialRef.slice(5)), "C206-resend-TEST-only");
    fs.writeFileSync(keyFile, "re_TESTFIXTUREKEY_not_a_real_credential\n", { mode: 0o600 });
    const commands = (verb, at = now) => [verb, "--root", f.maintenanceRoot, "--owner", OWNER, "--epoch", "1", "--now", at];
    const notify = (args, fetch) => productionNotificationBridge({ stage: f.stage, expectedRoot: f.maintenanceRoot, args, fetch,
      verifySelection: f.verifySelection, verifyTuple: () => ({ digest: f.policy.selectionHash, authority: "NONE" }) });
    const send = (extra = [], at = now) => [...commands("wake", at), "--online", "true", "--transport", "resend", "--credential-ref", "file:" + keyFile, ...extra];
    const requests = []; let providerCall = 0;
    const provider = async (url, init) => {
      requests.push({ url: String(url), ...init }); providerCall++;
      if (providerCall === 1) return new Response(JSON.stringify({ error: "TEST rate" }), { status: 429, headers: { "Retry-After": "17" } });
      if (providerCall === 2) throw Error("TEST ambiguous provider acknowledgement");
      return new Response(JSON.stringify({ id: "C206-TEST-provider", ...(init.method === "GET" ? { last_event: "delivered" } : {}) }));
    };
    expect((await notify(send(), provider)).outcome.status).toBe("RETRY");
    const action = [...commands("resend"), "--id", task.id, "--action-key", "C206-same-manual-intent"];
    await notify(action, provider); await notify(action, provider);
    expect(outboxStatus(f.maintenanceRoot).actions).toHaveLength(1);
    const retryAt = outboxStatus(f.maintenanceRoot).messages[0].nextAt;
    expect((await notify(send([], retryAt), provider)).outcome.status).toBe("UNKNOWN");
    expect((await notify(action, provider)).outcome.deduplicated).toBe(true);
    await expect(notify([...commands("resend"), "--id", task.id, "--action-key", "C206-new-unknown-intent"], provider))
      .rejects.toThrow("RETRY_FAILED_ONLY_RECONCILE_UNKNOWN");
    expect((await notify(send(["--reconcile-id", task.id], retryAt), provider)).outcome.status).toBe("ACCEPTED");
    expect((await notify(send(["--reconcile-id", task.id], retryAt), provider)).outcome.status).toBe("DELIVERED");
    for (const request of requests.filter(request => request.method === "POST")) {
      expect(request.headers["Idempotency-Key"]).toBe(task.id); expect(request.body).toBe(requests[0].body);
    }
    expect(outboxStatus(f.maintenanceRoot).messages).toHaveLength(1);
    const again = await runPilotWakeCommand(renewalRoot); expect(again.stoppedAt).toBe("PILOT_DAY_REVIEW_REQUIRED"); expect(wakeCalls).toBe(1);
    const restarted = spawnSync(process.execPath, ["--import", clockPreload, "scripts/freshness-pilot-wake.mjs", "--root", renewalRoot],
      { encoding: "utf8", env: { ...process.env, NODE_NO_WARNINGS: "1" } });
    expect(restarted.status).toBe(78); expect(JSON.parse(restarted.stdout).stoppedAt).toBe("PILOT_DAY_REVIEW_REQUIRED");
    const copied = path.join(f.tmp, "copied-day"); fs.cpSync(f.stateRoot, copied, { recursive: true });
    const privateCopy = directory => { fs.chmodSync(directory, 0o700); for (const name of fs.readdirSync(directory)) {
      const file = path.join(directory, name); if (fs.lstatSync(file).isDirectory()) privateCopy(file);
    } }; privateCopy(copied); // Only the newly created TEST copy; preserve original ownership bytes.
    expect(() => readPilotDayState({ ...readAnchorRenewalConfiguration(renewalRoot), stateRoot: copied })).toThrow("DAY_CLAIM_BINDING_CHANGED");
    const expectedReports = f.env.DB.database.prepare("SELECT * FROM catalog_control_scoped_occurrence_reports").all(); f.env.DB.close();
    const reopened = new DatabaseSync(f.databaseFile, { readOnly: true });
    try { expect(reopened.prepare("SELECT * FROM catalog_control_scoped_occurrence_reports").all()).toEqual(expectedReports); } finally { reopened.close(); }
    quiesceCalendar(f.maintenanceRoot, { owner: OWNER, epoch: 1, now });
    await expect(notify(send(), provider)).rejects.toThrow(/QUIESCED|OWNER/);
    expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger); expect(fs.readFileSync(floorFile)).toEqual(floor);
    const missed = await fixture({ current: true, now, authorityAt: now }), tick = new Date(Date.parse(latestCalendarOccurrence(now).dueAt) + 30 * 60000);
    for (let i = 0; i < 2; i++) expect(await monitorScopedOccurrences(missed.env, { now: tick })).toMatchObject({ ok: true, checked: true });
    expect((await missed.remote()).incident.status).toBe("MISSING"); expect(missed.executeSelection).not.toHaveBeenCalled(); expect(missed.compileScoped).not.toHaveBeenCalled();
    missed.env.DISCORD_CATALOG_CONTROL_WEBHOOK_URL = "https://discord.com/api/webhooks/1/fixture-token";
    const independentNotice = vi.fn(async () => new Response("", { status: 200 }));
    await dispatchScopedOccurrenceNotices(missed.env, { now: tick, fetchImpl: independentNotice });
    await dispatchScopedOccurrenceNotices(missed.env, { now: tick, fetchImpl: independentNotice }); expect(independentNotice).toHaveBeenCalledOnce();
    console.log("C206_CONNECTED_OPERATIONS_TEST " + JSON.stringify({ wakeDispatches: 1, denominator: 341, singleAuthority: true,
      reportHash, lostAckReconciledWithoutExecution: true, originalTestDayDuplicateRefused: true, providerSubstituted: true,
      providerRequests: requests.length, immutableSendRequest: true, manualIntentDeduplicated: true, readonlyReopen: true,
      independentMissingNotice: 1, copiedOwnerRefused: true, quiescedRefused: true, actualCycles: 0, realEmailCalls: 0,
      limit: "Anchor/native/child/compiler/provider substituted; no selector rollback execution, live wake/monitor provisioning or production day credit" }));
  } finally { wakeBoundary206.dispatch = null; globalThis.fetch = priorFetch; vi.unstubAllGlobals(); }
}, 30000);


it("C214 rollback and crashed pointer recovery preserve pending341 report, notification, ledger and floor", async () => {
  const now = new Date().toISOString(), f = await fixture({ current: true, fileBacked: true, now, authorityAt: now });
  f.worker.fail = { status: 503, method: "POST" };
  expect((await f.run()).occurrence.status).toBe("REPORT_PENDING");
  const task = outboxStatus(f.maintenanceRoot).messages[0];
  const floorFile = path.join(f.stateRoot, "a6-authority-revocations", "genesis.json");
  const ledger = fs.readFileSync(f.ledgerPath), floor = fs.readFileSync(floorFile);
  const authorityFile = path.join(f.tmp, "selector-TEST-authority.json");
  fs.writeFileSync(authorityFile, f.authorityBytes, { mode: 0o600 });
  const pointerFile = path.join(f.root, "current.json"), prior = Buffer.from(JSON.stringify({ testOnly: "prior-selection" }) + "\n");
  fs.writeFileSync(pointerFile, JSON.stringify({ stageDirectory: f.stage, selectionHash: f.policy.selectionHash,
    authorityFile, authorityHash: sha(f.authorityBytes), authorityBase64: f.authorityBytes.toString("base64"),
    previousBase64: prior.toString("base64") }) + "\n", { mode: 0o600 });
  // Only an explicit TEST copy substitutes stage/authority/floor admission. The atomic
  // pointer, lock, transaction, durable history, crash and dead-writer recovery run unchanged.
  // Original production admission must continue refusing this incomplete disposable stage.
  const originalURL = new URL("./option-b-protected-selection.mjs", import.meta.url);
  const original = await import(originalURL.href);
  await expect(original.rollbackExecutableSelection({ root: f.root, authorityFile })).rejects.toThrow();
  expect(fs.existsSync(path.join(f.root, ".selection.lock"))).toBe(false);
  const boundaryFile = path.join(f.tmp, "selector-TEST-boundary.json");
  fs.writeFileSync(boundaryFile, JSON.stringify({ root: f.root, stage: f.stage, authorityFile,
    authority: { ...f.authority, mode: "OFFLINE_QUALIFICATION" }, floorFile, floorHash: sha(floor),
    selectionHash: f.policy.selectionHash }), { mode: 0o600 });
  const source = fs.readFileSync(originalURL, "utf8");
  let copied = source.replace(/(from\s+|import\()(["'])(\.\.?\/[^"']+)\2/g,
    (_all, start, _quote, relative) => start + JSON.stringify(new URL(relative, originalURL).href))
    .replaceAll("fileURLToPath(import.meta.url)", JSON.stringify(fileURLToPath(originalURL)))
    .replaceAll("await verifyExecutableSelection(", "await testStageBoundary(")
    .replaceAll("await verifySelectedStage(", "await testStageBoundary(")
    .replaceAll("await authorization(", "await testAuthorityBoundary(");
  const floorImport = "const floor = await import(pathToFileURL(path.join(stage.directory, 'runtime/lib/a6-authority-revocation-floor.mjs')).href);";
  expect(copied.split(floorImport)).toHaveLength(3);
  copied = copied.replaceAll(floorImport, "const floor = testFloorBoundary;");
  copied += '\nconst testBoundary = JSON.parse(fs.readFileSync(' + JSON.stringify(boundaryFile) + '));\n'
    + 'async function testStageBoundary(directory) { if (directory !== testBoundary.stage) throw new Error("TEST_STAGE_REFUSED"); return { directory, selectionHash: testBoundary.selectionHash }; }\n'
    + 'async function testAuthorityBoundary(root, stage, file) { if (root !== testBoundary.root || stage.directory !== testBoundary.stage || file !== testBoundary.authorityFile) throw new Error("TEST_AUTHORITY_REFUSED"); return { a: testBoundary.authority, bytes: fs.readFileSync(file), needsGenesis: false }; }\n'
    + 'const testFloorBoundary = { initializeA6RuntimeRevocationFloor() { throw new Error("TEST_FLOOR_INITIALIZATION_REFUSED"); }, verifyA6RuntimeRevocationFloor() { if (hash(fs.readFileSync(testBoundary.floorFile)) !== testBoundary.floorHash) throw new Error("TEST_FLOOR_CHANGED"); } };\n';
  scanGeneratedContent("C214-selector-explicit-TEST.mjs", copied);
  const copyFile = path.join(f.tmp, "selector-explicit-TEST.mjs");
  fs.writeFileSync(copyFile, copied, { flag: "wx", mode: 0o600 });
  const selector = await import(pathToFileURL(copyFile).href);
  expect(await selector.rollbackExecutableSelection({ root: f.root, authorityFile }))
    .toEqual({ state: "ROLLED_BACK", ledgerRestored: false, evidenceRemoved: false });
  expect(fs.readFileSync(pointerFile)).toEqual(prior);
  expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger); expect(fs.readFileSync(floorFile)).toEqual(floor);
  expect(outboxStatus(f.maintenanceRoot).messages).toEqual([task]);
  // A fresh child genuinely exits after the durable pointer switch, leaving its own lock.
  const child = spawnSync(process.execPath, ["--input-type=module", "-e",
    'const s=await import(' + JSON.stringify(pathToFileURL(copyFile).href) + '); await s.cutoverExecutableSelection('
      + JSON.stringify({ root: f.root, stageDirectory: f.stage, authorityFile, expectedCurrentHash: sha(prior), fault: "crash-after-switch" }) + ');'],
  { encoding: "utf8", timeout: 10000 });
  expect(child.error).toBeUndefined(); expect(child.signal).toBeNull(); expect(child.status, child.stderr).toBe(92);
  expect(fs.readFileSync(pointerFile).equals(prior)).toBe(false);
  const owner = JSON.parse(fs.readFileSync(path.join(f.root, ".selection.lock", "owner.json")));
  expect(owner.pid).toBe(child.pid);
  expect(await selector.recoverExecutableSelection({ root: f.root, authorityFile, ownerToken: owner.token }))
    .toEqual({ state: "RECOVERED_TO_PRIOR", ledgerRestored: false });
  expect(fs.readFileSync(pointerFile)).toEqual(prior);
  expect(fs.existsSync(path.join(f.root, ".selection.lock"))).toBe(false);
  await expect(selector.recoverExecutableSelection({ root: f.root, authorityFile, ownerToken: owner.token })).rejects.toThrow();
  expect(fs.readFileSync(f.ledgerPath)).toEqual(ledger); expect(fs.readFileSync(floorFile)).toEqual(floor);
  expect(outboxStatus(f.maintenanceRoot).messages).toEqual([task]);
  f.worker.fail = null;
  const settled = await f.run({ claimNew: false });
  expect(settled.reconciliation).toEqual([expect.objectContaining({ before: "REPORT_PENDING", status: "COMPLETED", dispatched: 0 })]);
  const remote = await f.remote(); expect(remote.report.status).toBe("COMPLETED");
  expect(JSON.parse(remote.report.payload_json).denominator).toBe(341);
  expect(f.executeSelection).toHaveBeenCalledOnce(); expect(f.compileScoped).toHaveBeenCalledOnce();
  expect(outboxStatus(f.maintenanceRoot).messages).toEqual([task]);
  const reports = f.env.DB.database.prepare("SELECT * FROM catalog_control_scoped_occurrence_reports").all(); f.env.DB.close();
  const reopened = new DatabaseSync(f.databaseFile, { readOnly: true });
  try { expect(reopened.prepare("SELECT * FROM catalog_control_scoped_occurrence_reports").all()).toEqual(reports); } finally { reopened.close(); }
  console.log("C214_SELECTOR_RECOVERY_TEST " + JSON.stringify({ selectorSourceSha256: sha(source), executingTestSha256: sha(copied),
    testStageAuthorityFloorSubstitutions: true, originalRefusal: true, actualChildCrash: child.status,
    priorPointerRestored: true, ledgerAndFloorUnchanged: true, pending341Reconciled: true, noticeIdentityPreserved: true,
    realEmailCalls: 0, actualSourceStarts: 0, counted: false, limitation: "TEST selection mechanics only; no production stage, authority or activation credit" }));
}, 30000);

describe("C218 packaged report readback (component TEST; no native owner or activation credit)",()=>{
  async function packaged(){
    const f=await fixture({current:true,fileBacked:true}),verify=f.verifySelection.getMockImplementation();
    f.verifySelection.mockImplementation(async()=>({...await verify(),productionPackage:{testMarker:true}}));return f;
  }
  it("C218 binds exact current341 POST projection to Worker SQL status readback",async()=>{
    const f=await packaged(),result=await f.run();
    expect(result.code).toBe(0);expect(result.reportAssociation).toMatchObject({
      type:"SCOPED_DURABLE_REPORT_READBACK",status:"MATCHED",denominator:341,acceptedReports:1,
      workerReportStatus:"COMPLETED",executionAuthority:false,publicationAuthorization:false,counted:false});
    expect(f.worker.calls.map(row=>row.method)).toEqual(["POST","GET"]);
    const remote=await f.remote();
    expect(result.reportAssociation.reportSha256).toBe(sha(remote.report.payload_json));
    expect(f.executeSelection).toHaveBeenCalledOnce();
  });
  it("C218 unavailable status holds without undoing accepted report or re-executing",async()=>{
    const f=await packaged();f.worker.fail={method:"GET",status:503};const result=await f.run();
    expect(result.code).toBe(78);expect(result.occurrence).toMatchObject({status:"COMPLETED",result:{reported:true}});
    expect(result.reportAssociation).toMatchObject({status:"HOLD",reason:"SCOPED_REPORT_UNAVAILABLE",counted:false});
    expect(result.reportAssociation.action).toContain("do not repeat");
    expect(f.executeSelection).toHaveBeenCalledOnce();expect(f.worker.calls.map(row=>row.method)).toEqual(["POST","GET"]);
  });
  it("C218 rejects a different remotely returned payload despite its COMPLETED label",async()=>{
    const f=await packaged(),fetch=f.fetch.getMockImplementation();
    f.fetch.mockImplementation(async(url,init)=>{
      const response=await fetch(url,init);if(init.method!=="GET")return response;
      const body=await response.json(),payload=JSON.parse(body.report.payload_json);payload.owner="different-owner";
      body.report.payload_json=JSON.stringify(payload);return new Response(JSON.stringify(body),{status:200});
    });
    const result=await f.run();expect(result.code).toBe(78);
    expect(result.reportAssociation).toMatchObject({status:"HOLD",reason:"WORKER_REPORT_DIGEST_MISMATCH",counted:false});
    expect(f.executeSelection).toHaveBeenCalledOnce();
  });
});
