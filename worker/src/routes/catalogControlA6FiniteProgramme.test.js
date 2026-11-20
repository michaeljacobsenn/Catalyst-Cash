// Original Worker issue/control/liveness routes; TEST signatures, memory D1 and simulated dates.
// Configuration readiness is isolated; the liveness route and cryptographic verifier are real.
import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../lib/catalogSigningReadiness.js", () => ({ validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true) }));
vi.mock("./catalogControlAlerts.js", () => ({ alertFailedHeartbeat: vi.fn(), flushCatalogControlAlerts: vi.fn(),
  loadMonitorStatus: vi.fn(async () => ({})), monitorCatalogControl: vi.fn(), purgeCatalogControlHistory: vi.fn() }));
vi.mock("./catalogControlReadiness.js", () => ({
  evaluateControlStatus: vi.fn(() => ({ catalogReady: false, captureReady: false, releaseBindingCurrent: false })),
  getCatalogControlReadiness: vi.fn(async () => ({ ready: true })), isLivenessAcceptedSummary: vi.fn(() => true), publicRunSummary: vi.fn(),
}));
import {
  assembleA6AuthorityRequest, buildA6AuthorityControlRequest, buildA6AuthorityCore, createA6RolePacket,
} from "../../../scripts/a6-authority-issuance.mjs";
import { a6AuthorityControlHash, a6UnsignedAuthorityHash, verifySignedA6Authority } from "../../../shared/a6AuthorityRevocation.js";
import { a6IssuancePolicyHash } from "../../../shared/a6BoundedPilotAuthority.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { finitePilotWindowsForTest } from "../../../scripts/test-helpers/finite-pilot-window-fixture.mjs";
import { fixedProgrammePolicyForTest, finiteProgrammeAllocationForTest } from "../../../scripts/test-helpers/finite-pilot-policy-fixture.mjs";
import { A6_C237_CAPACITY, A6_C237_CAPACITY_SHA256, A6_C237_PILOT_DECISION,
  a6FinitePilotProgrammeWindows } from "../../../shared/a6FreshnessCapacity.js";
import { C237_TRANSPORT_POLICY_SHA256 } from "../../../scripts/acquisition-prospective-transport-policy.mjs";
import { testCaptureLivenessReport } from "../../../scripts/test-helpers/scoped-capture-liveness-fixture.mjs";
import { A6LifecycleD1, CONTROL_TOKEN, callRoute, signingMaterial } from "./catalogControlA6AuthorityTestSupport.js";
import { scopedCaptureLivenessReady } from "./catalogControlCaptureLiveness.js";
import { a6ScopedCaptureReleasePin, A6_SCOPED_CAPTURE_RELEASE_BINDING } from "../../../shared/a6ScopedCaptureLiveness.js";
const groups = JSON.parse(readFileSync(new URL("../../../catalog/option-b-pilot-manifest-two-record.json", import.meta.url))).sourceGroups;
const livenessToken = "l".repeat(48);
const stores = [];
const capturedBootstrap = process.env.C315_RETAINED_BOOTSTRAP_ROOT;
afterEach(() => { vi.useRealTimers(); for (const db of stores.splice(0)) db.close(); });

function memoryD1() {
  const sqlite = new DatabaseSync(":memory:"); stores.push(sqlite);
  // Existing migration in a new TEST-only memory database, never remote D1 or a retained database.
  sqlite.exec(readFileSync(new URL("../../migrations/0039_catalog_control_capture_liveness.sql", import.meta.url), "utf8"));
  const db = new A6LifecycleD1(), original = db.prepare.bind(db);
  db.prepare = sql => {
    if (!sql.includes("catalog_control_capture_liveness")) return original(sql);
    let params = [];
    const query = { bind(...values) { params = values; return query; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }; } };
    return query;
  };
  return db;
}
async function fixture({ records = finitePilotWindowsForTest(), allocation } = {}) {
  const f = await fixedProgrammePolicyForTest({ records, allocation, sourceGroups: groups });
  const material = await signingMaterial(), db = memoryD1();
  const env = { DB: db, CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: livenessToken };
  const pinnedKeys = { [ACTIVE_CATALOG_SIGNING_KEY_ID]: material.appPublicKeySpki };
  const post = (authority, options = {}) => callRoute({ material, policy: f.policy, authority, env, ...options });
  const report = async (at, attemptId) => {
    const payload = await testCaptureLivenessReport({ policy: f.policy, policyHash: await a6IssuancePolicyHash(f.policy),
      sourceGroups: groups, attemptId, completedAt: at.toISOString(),
      judge: { credentialId: f.policy.roleKeys.judge.credentialId, privateKey: f.judge.privateKey } });
    return post(payload, { token: livenessToken, routePath: "/api/admin/catalog-control/capture-liveness" });
  };
  return { ...f, records, material, db, env, pinnedKeys, post, report };
}
describe("fixed finite programme through Worker continuation", () => {
  it.skipIf(!capturedBootstrap)("issues the first daily TEST authority using the exact sealed native bootstrap report", async () => {
    const root = realpathSync(capturedBootstrap);
    expect(root).toBe(capturedBootstrap);
    expect(root.startsWith(realpathSync(os.tmpdir()) + path.sep)).toBe(true);
    expect(path.basename(root)).toMatch(/^prospective-integration-TEST-C285-/);
    expect(root.split(path.sep).some(name => name.startsWith("bounded-offline-C287-"))).toBe(true);
    expect(lstatSync(root).mode & 0o777).toBe(0o700);
    const read = file => JSON.parse(readFileSync(path.join(root, file), "utf8"));
    const policy = read("C314-TEST-standing-policy.json");
    const descriptor = read("canonical-renewal/pilot-environment.json");
    const evidenceName = ".k1-window-zero-" + createHash("sha256").update(path.join(root, "canonical-renewal")).digest("hex").slice(0, 24);
    const outcome = read(evidenceName + "/anchor.liveness.outcome.json");
    expect(policy.stateRoot).toBe(descriptor.stateRoot);
    for (const folder of [descriptor.stateRoot, descriptor.runtime.root]) expect(folder.startsWith(root + path.sep)).toBe(true);
    const sqliteFile = path.join(root, "TEST-capture-liveness.sqlite");
    const sqlite = new DatabaseSync(sqliteFile, { readOnly: true });
    stores.push(sqlite);
    const material = await signingMaterial(), capture = new A6LifecycleD1(), prepare = capture.prepare.bind(capture);
    capture.prepare = sql => {
      if (!sql.includes("catalog_control_capture_liveness")) return prepare(sql);
      return { bind(...params) { return { async first() { return sqlite.prepare(sql).get(...params) || null; } }; } };
    };
    const toolkit = await import(pathToFileURL(path.join(descriptor.runtime.root, "lib/authenticated-role-tooling.mjs")).href);
    const watcher = descriptor.watcherEnvironment;
    const trustStorePath = watcher.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH;
    expect(trustStorePath.startsWith(root + path.sep)).toBe(true);
    const trustPolicy = { trustStorePath, expectedTrustStoreHash: watcher.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256 };
    const [reviewer, judge] = ["reviewer", "judge"].map(role => toolkit.loadOfficialHostSigningContext({
      role, credentialPath: path.join(path.dirname(trustStorePath), "official-host-" + role + "-signing-credential.json"),
      trustPolicy, stateRoot: descriptor.stateRoot,
    }));
    const [first] = a6FinitePilotProgrammeWindows(policy.allocation.acquisitionWindow).slice(1);
    const now = new Date(Date.parse(first.effectiveFrom) + 120000);
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    const authorityCore = buildA6AuthorityCore(policy, { now });
    const reviewerPacket = await createA6RolePacket({ policy, authorityCore, role: "reviewer", context: reviewer, now });
    const judgePacket = await createA6RolePacket({ policy, authorityCore, role: "judge", context: judge, reviewerPacket, now });
    const unsigned = await assembleA6AuthorityRequest({ policy, authorityCore, reviewerPacket, judgePacket, now });
    const env = { DB: capture, [A6_SCOPED_CAPTURE_RELEASE_BINDING]: a6ScopedCaptureReleasePin(policy) };
    const ready = await scopedCaptureLivenessReady(env, policy, now);
    expect(ready.ready, JSON.stringify(ready)).toBe(true);
    expect(outcome.receipt.attemptId).toBe(outcome.attemptId);
    expect(await sqlite.prepare("SELECT COUNT(*) AS count FROM catalog_control_capture_liveness").get()).toEqual({ count: 1 });
    const empty = new A6LifecycleD1();
    const held = await callRoute({ material, policy, authority: unsigned, env: { ...env, DB: empty } });
    expect(held.status).toBe(503);
    expect(empty.issuances.size).toBe(0);
    const response = await callRoute({ material, policy, authority: unsigned, env });
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(201);
    await expect(verifySignedA6Authority(body.authority, policy, {
      now, pinnedKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: material.appPublicKeySpki },
    })).resolves.toBeTruthy();
    expect(capture.issuances.size).toBe(1);
    const renewal = path.join(root, "canonical-renewal");
    const policyFile = path.join(root, "C314-TEST-standing-policy.json");
    // Only the frozen public acquisition adoption and local selector reference
    // are substituted. Recovery checks the genuine sealed capture and TEST receipt.
    vi.doMock("../../../scripts/acquisition-prospective-window.mjs", async original => ({
      ...await original(), RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS: [policy.allocation.acquisitionWindow],
    }));
    vi.doMock("../../../scripts/freshness-maintenance-bridge.mjs", async original => ({
      ...await original(), scopedRunConfiguration: selectionRoot => {
        expect(selectionRoot).toBe(descriptor.scopedRun.selectionRoot);
        return { policyFile };
      },
    }));
    const { inspectFirstK1DayBootstrap, reconstructK1RetainedHistory, readRecoveredK1RetainedHistory } = await import("../../../scripts/freshness-k1-retained-recovery.mjs");
    const historical = await reconstructK1RetainedHistory(renewal);
    const lineage = readRecoveredK1RetainedHistory(historical);
    expect(historical).toMatchObject({ days: 0, comparedTables: 23, counted: false });
    expect(lineage.windowZero).toBe(true);
    const preclaim = await inspectFirstK1DayBootstrap(renewal, descriptor.stateRoot);
    expect(preclaim.logicalStateSha256).toBe(lineage.logicalStateSha256);
    expect(lineage.ledger.equals(readFileSync(path.join(root, "TEST-acquisition-ledger.jsonl")))).toBe(true);
    const { k1ManagedInventory } = await import("../../../scripts/freshness-pilot-day-state.mjs");
    const { prepareOriginalWindowZeroRetainedFullBaseline, inspectOriginalScopedNativeReference,
      discardOriginalScopedNativeReference } = await import("../../../scripts/freshness-k1-scoped-native-reference.mjs");
    const files = [...k1ManagedInventory(descriptor.stateRoot)];
    const ticket = await prepareOriginalWindowZeroRetainedFullBaseline({ comparison: lineage.comparison, files });
    try {
      expect(inspectOriginalScopedNativeReference(ticket).expectedSqlSha256).toBe(lineage.logicalStateSha256);
      await expect(prepareOriginalWindowZeroRetainedFullBaseline({ comparison: { ...lineage.comparison }, files })).rejects.toThrow();
    } finally { discardOriginalScopedNativeReference(ticket); }
    console.log("C315_EXACT_BOOTSTRAP_FIRST_WORKER_AUTHORITY " + JSON.stringify({
      bootstrapAttemptId: outcome.attemptId, authorityEpoch: body.authority.authorityEpoch, missingProofHeld: true,
      reportDatabaseRows: 1, coldReconstructedTables: 23, syntheticScopedDays: 0, actualNetworkCalls: 0, counted: false,
    }));
  });
  it("binds the new1278 finite capacity through real Worker issuance and successor refusal without live authority", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const baselineSha256 = "e".repeat(64);
    const first = finitePilotWindowsForTest({ baselineLines: 1139, baselineStarts: 1139, baselineSha256 })[0];
    const records = a6FinitePilotProgrammeWindows({ ...first, schemaVersion: 6,
      approvalDecision: A6_C237_PILOT_DECISION, transportPolicySha256: C237_TRANSPORT_POLICY_SHA256,
      capacityPolicySha256: A6_C237_CAPACITY_SHA256, sourceRecordSha256: "d".repeat(64), globalCeiling: 1278 });
    const allocation = { ...finiteProgrammeAllocationForTest(records), capacity: A6_C237_CAPACITY,
      ledgerPrefixSha256: baselineSha256, ledgerPrefixRecords: 1139, ledgerPrefixStarts: 1139,
      globalConsumedStarts: 1139, globalCeiling: 1278, choiceARemainingStarts: 36 };
    const f = await fixture({ records, allocation });
    vi.setSystemTime(new Date(Date.parse(records[1].effectiveFrom) + 60000));
    expect((await f.report(new Date(), "C237-TEST-bootstrap")).status).toBe(201);
    const unsigned = await f.request(new Date()), response = await f.post(unsigned);
    const body = await response.json(); expect(response.status, JSON.stringify(body)).toBe(201);
    expect(body.authority.allocation).toMatchObject({ globalCeiling: 1278, futurePilotStarts: 20,
      futureGroupStarts: [10, 10], reserveStarts: 31, acquisitionWindow: { schemaVersion: 6, operatingCeiling: 1195 } });
    await expect(verifySignedA6Authority(body.authority, f.policy, { now: new Date(), pinnedKeys: f.pinnedKeys })).resolves.toBeTruthy();
    const foreign = structuredClone(unsigned); foreign.allocation.globalCeiling = 1279;
    expect((await f.post(foreign)).status).toBeGreaterThanOrEqual(400);
    expect(f.db.issuances.size).toBe(1);
    const serializedPolicy = JSON.stringify(f.policy);
    vi.setSystemTime(new Date(Date.parse(records[2].effectiveFrom) + 60000));
    const successor = await f.request(new Date(), 2, await a6UnsignedAuthorityHash(body.authority));
    const control = await buildA6AuthorityControlRequest({ policy: f.policy, authority: body.authority,
      now: new Date(), pinnedKeys: f.pinnedKeys, floor: { sequence: 0, controlHash: null,
        active: { authorityId: body.authority.authorityId, authorityEpoch: 1,
          unsignedAuthorityHash: await a6UnsignedAuthorityHash(body.authority) } }, action: "SUPERSEDE", successorAuthority: successor });
    expect((await f.post(control, { token: CONTROL_TOKEN, routePath: "/api/admin/catalog-control/a6-authority-control",
      rawBody: JSON.stringify({ control, successorAuthority: successor }) })).status).toBe(201);
    expect(JSON.stringify(f.policy)).toBe(serializedPolicy);
  });
  it("accepts bootstrap liveness and six atomic successors across seven dates under one policy, with byte-identical recovery and final revoke", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const f = await fixture(), policyBytes = JSON.stringify(f.policy), policyHash = await a6IssuancePolicyHash(f.policy);
    vi.setSystemTime(new Date(Date.parse(f.records[0].effectiveFrom) + 60000));
    expect((await f.report(new Date(), "C231-TEST-bootstrap")).status).toBe(201);
    let active = null, controlHash = null;
    for (let epoch = 1; epoch <= 7; epoch++) {
      const now = new Date(Date.parse(f.records[epoch].effectiveFrom) + 60000); vi.setSystemTime(now);
      expect(await scopedCaptureLivenessReady(f.env, f.policy, now)).toMatchObject({ ready: true });
      const unsigned = await f.request(now, epoch, active && await a6UnsignedAuthorityHash(active));
      let response;
      if (epoch === 1) response = await f.post(unsigned);
      else {
        const control = await buildA6AuthorityControlRequest({ policy: f.policy, authority: active, now, pinnedKeys: f.pinnedKeys,
          floor: { sequence: epoch - 2, controlHash, active: { authorityId: active.authorityId, authorityEpoch: epoch - 1,
            unsignedAuthorityHash: await a6UnsignedAuthorityHash(active) } }, action: "SUPERSEDE", successorAuthority: unsigned });
        const options = { token: CONTROL_TOKEN, routePath: "/api/admin/catalog-control/a6-authority-control",
          rawBody: JSON.stringify({ control, successorAuthority: unsigned }) };
        response = await f.post(control, options);
        const body = await response.clone().json();
        expect(response.status, JSON.stringify(body)).toBe(201);
        expect(await (await f.post(control, options)).json()).toEqual(body);
        controlHash = await a6AuthorityControlHash(body.control);
      }
      const body = await response.json(); expect(response.status, JSON.stringify(body)).toBe(201);
      active = epoch === 1 ? body.authority : body.successorAuthority;
      await expect(verifySignedA6Authority(active, f.policy, { now, pinnedKeys: f.pinnedKeys })).resolves.toBeTruthy();
      expect(active).toMatchObject({ authorityEpoch: epoch, policyHash, allocation: f.policy.allocation });
      expect(JSON.stringify(f.policy)).toBe(policyBytes);
      // Each completed TEST day refreshes the same policy's report; DST carry is 25h, below27h.
      vi.setSystemTime(new Date(now.getTime() + 60000));
      expect((await f.report(new Date(), "C231-TEST-day-" + epoch)).status).toBe(201);
    }
    expect(f.db.controls.size).toBe(6);
    const revoke = await buildA6AuthorityControlRequest({ policy: f.policy, authority: active, pinnedKeys: f.pinnedKeys,
      floor: { sequence: 6, controlHash, active: { authorityId: active.authorityId, authorityEpoch: 7,
        unsignedAuthorityHash: await a6UnsignedAuthorityHash(active) } }, action: "REVOKE" });
    expect((await f.post(revoke, { token: CONTROL_TOKEN, routePath: "/api/admin/catalog-control/a6-authority-control",
      rawBody: JSON.stringify({ control: revoke, successorAuthority: null }) })).status).toBe(201);
    expect(f.db.controls.size).toBe(7);
  });
  it("refuses missing, stale, changed-policy or failed liveness before signing an authority", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const f = await fixture(), now = new Date(Date.parse(f.records[1].effectiveFrom) + 60000); vi.setSystemTime(now);
    const unsigned = await f.request(now);
    expect((await f.post(unsigned)).status).toBe(503);
    expect(f.db.issuances.size).toBe(0);
    expect((await f.report(new Date(now.getTime() - 2 * 3600000), "C231-TEST-stale")).status).toBe(201);
    expect((await f.post(unsigned, { env: { ...f.env, CATALOG_CONTROL_STALE_HOURS: "1" } })).status).toBe(503);
    const changed = structuredClone(f.policy); changed.allocation.allocationId += "-changed";
    expect((await scopedCaptureLivenessReady(f.env, changed, now)).ready).toBe(false);
    const failed = { schemaVersion: 1, type: "a6-scoped-capture-liveness-report", scope: f.policy.scope,
      appSnapshotCommit: f.policy.appSnapshotCommit, policyHash: await a6IssuancePolicyHash(f.policy), releaseBindingHash: f.policy.releaseBindingHash,
      stateRoot: f.policy.stateRoot, attemptId: "C231-TEST-failure", completedAt: now.toISOString(), outcome: "FAILED",
      records: [], sourceGroups: null, failure: { stoppedAt: "TEST_HELD" } };
    expect((await f.post(failed, { token: livenessToken, routePath: "/api/admin/catalog-control/capture-liveness" })).status).toBe(201);
    expect((await f.post(unsigned)).status).toBe(503);
    expect(f.db.issuances.size).toBe(0);
  });
});
