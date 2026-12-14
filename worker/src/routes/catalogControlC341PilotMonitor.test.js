import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import pilot from "../c341Pilot.js";
import { C341_ISOLATED_WORKER_SIGNING_KEY_ID } from "../../../shared/c341IsolatedPilotTarget.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { hashCatalogValueSync } from "../../../shared/catalogValueHash.js";
import { a6IssuancePolicyHash, validateA6IssuancePolicy } from "../../../shared/a6BoundedPilotAuthority.js";
import { a6AuthorityControlHash, a6UnsignedAuthorityHash } from "../../../shared/a6AuthorityRevocation.js";
import { CURRENT_REWARDS_RECORD_INVENTORY } from "../../../shared/rewardsRecordInventoryContracts.js";
import { A6_C341_FINITE_PILOT_DECISION, A6_C341_SOURCE_HISTORY, a6C341FiniteCapacity,
  a6FinitePilotProgrammeWindows } from "../../../shared/a6FreshnessCapacity.js";
import { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin } from "../../../shared/a6ScopedCaptureLiveness.js";
import { prospectiveWindowPolicySha256 } from "../../../scripts/acquisition-prospective-transport-policy.mjs";
import { buildA6AuthorityControlRequest } from "../../../scripts/a6-authority-issuance.mjs";
import { finitePilotWindowsForTest } from "../../../scripts/test-helpers/finite-pilot-window-fixture.mjs";
import { finiteProgrammeAllocationForTest, fixedProgrammePolicyForTest } from "../../../scripts/test-helpers/finite-pilot-policy-fixture.mjs";
import { testCaptureLivenessReport } from "../../../scripts/test-helpers/scoped-capture-liveness-fixture.mjs";
import { c341BridgeReportAssignments } from "../../../scripts/freshness-maintenance-bridge.mjs";
import { c341TickFromStatus } from "../../../scripts/freshness-c341-finalize-day.mjs";
import { C341_PILOT_PUBLIC_BINDINGS, C341_PILOT_SECRET_BINDINGS } from "./catalogControlC341PilotContext.js";
import { AUTH_TOKEN, CONTROL_TOKEN, makeEnv, signingMaterial } from "./catalogControlA6AuthorityTestSupport.js";
import { BINDING_ENV } from "./catalogControlTestSupport.js";

const fixture = vi.hoisted(() => ({ target: null }));
vi.mock("../../../shared/c341IsolatedPilotTarget.js", async original => ({
  ...await original(), compiledC341IsolatedTarget: () => fixture.target,
}));

const rootAt = "2027-01-11T14:00:00.000Z";
const core = "b".repeat(64);
const occurrence = "daily:2027-01-13";
const monitorAt = "2027-01-13T14:30:00.000Z";
const versionId = "f0000000-0000-4000-8000-000000000001";
const sha = value => createHash("sha256").update(value).digest("hex");

function database(target) {
  const sqlite = new DatabaseSync(":memory:");
  const migrations = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(migrations).filter(name => /^00(?:29|3[2-9])_/u.test(name)).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  sqlite.exec(readFileSync(new URL("../../pilot-migrations/0040_c341_isolated_pilot_identity_and_tick.sql", import.meta.url), "utf8"));
  sqlite.prepare("INSERT INTO c341_pilot_database_identity VALUES (1, ?)").run(target.targetDigest);
  sqlite.function("strftime", { varargs: true }, () => new Date().toISOString());
  let race = null;
  const db = {
    prepare(sql) {
      const before = () => {
        if (race && sql.startsWith("INSERT INTO catalog_control_capture_liveness")) {
          race();
          race = null;
        }
      };
      const make = (...args) => ({
        async first() { return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...args) }; },
        async run() { before(); return { success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }; },
      });
      return { ...make(), bind: make };
    },
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { db, sqlite, beforeLiveness: callback => { race = callback; } };
}

async function finiteIssuer(sourceGroups) {
  const sourceBasis = { ...A6_C341_SOURCE_HISTORY, purposeCoreId: core };
  const capacity = a6C341FiniteCapacity(sourceBasis);
  const starts = Array.from({ length: 8 }, (_, index) => new Date(Date.parse(rootAt) + index * 86400000).toISOString());
  const [draft] = finitePilotWindowsForTest({ starts, baselineLines: sourceBasis.starts,
    baselineStarts: sourceBasis.starts, baselineSha256: sourceBasis.ledgerSha256 });
  Object.assign(draft, { schemaVersion: 15, approvalDecision: A6_C341_FINITE_PILOT_DECISION, sourceBasis,
    baselineLines: sourceBasis.starts, baselineStarts: sourceBasis.starts, baselineSha256: sourceBasis.ledgerSha256,
    operatingCeilingBefore: capacity.operatingCeiling, operatingCeiling: sourceBasis.starts + 56,
    globalCeiling: capacity.globalCeiling, sourceRecordSha256: sourceBasis.recordSha256, capacityPolicySha256: hashCatalogValueSync(capacity) });
  draft.transportPolicySha256 = prospectiveWindowPolicySha256(draft);
  const windows = a6FinitePilotProgrammeWindows(draft);
  const allocation = { ...finiteProgrammeAllocationForTest(windows), capacity, globalCeiling: capacity.globalCeiling,
    ledgerPrefixRecords: sourceBasis.starts, ledgerPrefixStarts: sourceBasis.starts, globalConsumedStarts: sourceBasis.starts,
    ledgerPrefixSha256: sourceBasis.ledgerSha256, choiceARemainingStarts: capacity.globalCeiling - sourceBasis.starts
      - capacity.programmeStarts - capacity.reserveStarts };
  const issuer = await fixedProgrammePolicyForTest({ records: windows, allocation, sourceGroups });
  return { issuer, windows };
}

it("binds epoch 2 through real isolated liveness, report, provider tick and cold authenticated status", async () => {
  const sourceGroups = JSON.parse(readFileSync(new URL("../../../catalog/option-b-pilot-manifest-two-record.json", import.meta.url), "utf8")).sourceGroups;
  const { issuer, windows } = await finiteIssuer(sourceGroups);
  const { policy } = issuer;
  const material = await signingMaterial();
  const target = { targetDigest: "c".repeat(64), origin: "https://isolated-fixture.example.invalid", workerName: "test-isolated-worker",
    purposeCoreId: core, signingKeyId: C341_ISOLATED_WORKER_SIGNING_KEY_ID, publicKeySpki: material.appPublicKeySpki,
    signingPublicSpkiSha256: sha(Buffer.from(material.appPublicKeySpki, "base64url")) };
  const { sqlite, db, beforeLiveness } = database(target);
  const deniedFetch = vi.fn(() => { throw new Error("no provider request is expected"); });
  vi.stubGlobal("fetch", deniedFetch);
  vi.useFakeTimers({ toFake: ["Date"] });
  fixture.target = target;
  try {
    expect(() => validateA6IssuancePolicy(policy)).toThrow(/policy_roles_invalid/u);
    policy.roles.appSignerKeyId = target.signingKeyId;
    expect(validateA6IssuancePolicy(policy).roles.appSignerKeyId).toBe(target.signingKeyId);
    const bad = structuredClone(policy);
    bad.scope = "EXACT_TEN_RECORD_CAPTURE";
    bad.roles.appSignerKeyId = ACTIVE_CATALOG_SIGNING_KEY_ID;
    expect(() => validateA6IssuancePolicy(bad)).toThrow(/policy_isolated_purpose_invalid/u);
    bad.scope = policy.scope;
    bad.allocation.acquisitionWindow.sourceBasis.purposeCoreId = "f".repeat(64);
    bad.roles.appSignerKeyId = target.signingKeyId;
    expect(() => validateA6IssuancePolicy(bad)).toThrow(/policy_roles_invalid/u);
    const genesis = await issuer.request(new Date("2027-01-12T14:10:00.000Z"));
    const cohort = sourceGroups.flatMap(group => group.recordIds).sort();
    const cohortHash = hashCatalogValueSync(cohort), selectionHash = policy.selectionHash;
    const standingId = hashCatalogValueSync([genesis.authorityId, 1, selectionHash, cohortHash]);
    const genesisPolicyHash = await a6IssuancePolicyHash(policy);
    const inventory = { recordInventory: CURRENT_REWARDS_RECORD_INVENTORY, selectionHash, cohortHash,
      appSnapshotCommit: policy.appSnapshotCommit, manifestDigest: policy.manifestDigest };
    const standing = { assignmentIdentity: standingId, authorityId: genesis.authorityId, authorityEpoch: 1,
      cohort, cohortHash, denominator: 341, owner: policy.standingPolicy.ownerPrincipalId, selectionHash, timeZone: "America/New_York",
      windowStart: windows[1].effectiveFrom.slice(0, 10), windowEnd: windows.at(-1).effectiveFrom.slice(0, 10),
      inventoryBinding: { ...inventory, authorityId: genesis.authorityId, authorityEpoch: 1,
        genesisPolicyHash, programmeRootSha256: hashCatalogValueSync(windows[0]) } };
    const purpose = { purposeCoreId: core, descriptorSha256: "9".repeat(64), assignmentIdentity: standingId, lifecycleId: genesis.lifecycleId,
      mode: "ACTIVE", bootstrapFrom: rootAt, bootstrapUntil: windows[0].expiresAt, recoveryUntil: windows.at(-1).expiresAt,
      revokeFrom: rootAt, revokeUntil: windows.at(-1).expiresAt,
      days: windows.slice(1).map(row => ({ date: row.effectiveFrom.slice(0, 10), from: row.effectiveFrom,
        monitorFrom: row.effectiveFrom.slice(0, 10) + "T14:30:00.000Z", until: row.expiresAt })) };
    const reportRole = "p".repeat(48), livenessRole = "l".repeat(48), statusRole = "s".repeat(48);
    const allowed = new Set([...C341_PILOT_PUBLIC_BINDINGS, ...C341_PILOT_SECRET_BINDINGS, "DB", "RATE_LIMITER"]);
    const env = Object.fromEntries(Object.entries(makeEnv(material, policy, { ...BINDING_ENV, DB: db,
      CF_VERSION_METADATA: { id: versionId, timestamp: rootAt },
      CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256: JSON.stringify(purpose),
      CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(standing),
      CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: policy.appSnapshotCommit,
      [A6_SCOPED_CAPTURE_RELEASE_BINDING]: a6ScopedCaptureReleasePin(policy),
      CATALOG_CONTROL_SCOPED_REPORT_TOKEN: reportRole, CATALOG_CONTROL_STATUS_TOKEN: statusRole,
      CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: livenessRole, CATALOG_A6_COMPILER_DELIVERY_TOKEN: "d".repeat(48),
      CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *,30 14 * * *",
      CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "email", CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "disposable-notice-value",
      C341_PILOT_SIGNING_PKCS8: material.appPrivateKeyPkcs8,
      C341_PILOT_NOTICE_WEBHOOK: "https://discord.com/api/webhooks/123456789012345678/disposable",
    })).filter(([key]) => allowed.has(key)));
    const request = async (relative, token, body) => {
      const response = await pilot.fetch(new Request(target.origin + "/api/admin/catalog-control/" + relative,
        { method: body === undefined ? "GET" : "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
      return { status: response.status, value: await response.json() };
    };
    const reportFor = (signed, authorityHash) => {
      const { authorityId, authorityEpoch: epoch } = signed;
      const id = hashCatalogValueSync([authorityId, epoch, selectionHash, cohortHash]);
      return { assignmentIdentity: id, authority: { id: authorityId, epoch, cohortHash }, cohort,
        denominator: 341, occurrence, owner: standing.owner, selectionHash, status: "SCOPED",
        ...Object.fromEntries(["liveness", "capture", "compilation", "delivery"].map(key => [key, { status: "completed" }])),
        inventoryBinding: { ...inventory, authorityId, authorityEpoch: epoch, authorityHash },
        authorityEvidence: { admissionCanonicalHash: authorityHash, executionCanonicalHash: authorityHash, executionBytesHash: "7".repeat(64),
          occurrence, claimToken: "test-isolated-claim", owner: standing.owner, ownerEpoch: 1, selectionHash, authorityEpoch: epoch,
          cohortHash, attemptId: "isolated-day-two" },
        outcomes: cohort.map(recordId => ({ recordId, status: "eligible", reasons: ["qualified"], evidenceHash: "e".repeat(64) })) };
    };
    const liveness = async (attemptId, completedAt) => testCaptureLivenessReport({ policy, policyHash: genesisPolicyHash,
      sourceGroups, attemptId, completedAt, judge: { credentialId: policy.roleKeys.judge.credentialId, privateKey: issuer.judge.privateKey } });
    vi.setSystemTime(new Date("2027-01-11T14:11:00.000Z"));
    const boot = await request("capture-liveness", livenessRole, await liveness("isolated-window-zero", "2027-01-11T14:10:00.000Z"));
    expect(boot.status, JSON.stringify(boot.value)).toBe(201);
    vi.setSystemTime(new Date("2027-01-12T14:10:00.000Z"));
    const issued = await request("a6-authority", AUTH_TOKEN, genesis);
    expect(issued.status, JSON.stringify(issued.value)).toBe(201);
    expect(issued.value.authority.signature.keyId).toBe(target.signingKeyId);
    vi.setSystemTime(new Date("2027-01-13T14:12:00.000Z"));
    expect(issued.value.authority.validUntil < new Date().toISOString()).toBe(true);
    const genesisHash = await a6UnsignedAuthorityHash(issued.value.authority);
    const expiredReport = await request("scoped-occurrence-report", reportRole, reportFor(issued.value.authority, genesisHash));
    expect(expiredReport).toMatchObject({ status: 409 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM catalog_control_scoped_occurrence_reports").get().n).toBe(0);
    expect((await request("capture-liveness", livenessRole,
      await liveness("wrong-day-isolated", "2027-01-12T14:10:00.000Z"))).status).toBe(409);
    const daily = await liveness("isolated-next-day", "2027-01-13T14:11:00.000Z");
    for (const replacement of [false, true]) {
      sqlite.exec("SAVEPOINT changed_predecessor");
      beforeLiveness(() => {
        sqlite.prepare("UPDATE a6_active_authorities SET active=0 WHERE authority_id=?").run(genesis.authorityId);
        if (replacement) sqlite.prepare("INSERT INTO a6_active_authorities VALUES (?,?,?,1)")
          .run(genesis.lifecycleId + "-e2", 2, "2027-01-13T14:40:00.000Z");
      });
      expect((await request("capture-liveness", livenessRole, daily)).status).toBe(409);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM catalog_control_capture_liveness WHERE attempt_id=?").get(daily.attemptId).n).toBe(0);
      sqlite.exec("ROLLBACK TO changed_predecessor; RELEASE changed_predecessor");
    }
    const fresh = await request("capture-liveness", livenessRole, daily);
    expect(fresh.status, JSON.stringify(fresh.value)).toBe(201);
    expect(await request("capture-liveness", livenessRole, daily)).toMatchObject({ status: 200, value: { duplicate: true } });
    const successor = await issuer.request(new Date(), 2, genesisHash);
    const control = await buildA6AuthorityControlRequest({ policy, authority: issued.value.authority, action: "SUPERSEDE",
      successorAuthority: successor, floor: { sequence: 0, controlHash: null, active: { authorityId: genesis.authorityId,
        authorityEpoch: 1, unsignedAuthorityHash: genesisHash } }, pinnedKeys: { [target.signingKeyId]: target.publicKeySpki } });
    const changed = await request("a6-authority-control", CONTROL_TOKEN, { control, successorAuthority: successor });
    expect(changed.status, JSON.stringify(changed.value)).toBe(201);
    const authorityHash = await a6UnsignedAuthorityHash(changed.value.successorAuthority);
    const assignmentId = hashCatalogValueSync([successor.authorityId, 2, selectionHash, cohortHash]);
    expect(assignmentId).not.toBe(standingId);
    const payload = reportFor(changed.value.successorAuthority, authorityHash);
    vi.setSystemTime(new Date("2027-01-13T14:24:00.000Z"));
    expect((await request("scoped-occurrence-report", reportRole, { ...payload, assignmentIdentity: standingId })).status).toBe(400);
    const delivery = await request("scoped-occurrence-report", reportRole, payload);
    expect(delivery.status, JSON.stringify(delivery.value)).toBe(201);
    const path = "scoped-occurrence-status?occurrence=" + occurrence;
    const ordinary = await request(path, reportRole);
    expect(ordinary.status, JSON.stringify(ordinary.value)).toBe(200);
    const assignments = c341BridgeReportAssignments({ payload, workerReport: ordinary.value.report, retained: { assignmentIdentity: assignmentId },
      authority: { id: successor.authorityId, epoch: 2, cohortHash, selectionHash } });
    expect(assignments).toMatchObject({ standingAssignmentIdentity: standingId, reportAssignmentIdentity: assignmentId });
    vi.setSystemTime(new Date(monitorAt));
    await pilot.scheduled({ cron: "30 14 * * *", scheduledTime: Date.parse(monitorAt) }, env);
    const coldPath = path + "&evidence=c341-tick-v1";
    expect((await request(coldPath, reportRole)).status).toBe(401);
    const cold = await request(coldPath, statusRole);
    expect(cold.status, JSON.stringify(cold.value)).toBe(200);
    const report = { ...assignments, reportSha256: sha(JSON.stringify(payload)), receivedAt: "2027-01-13T14:24:00.000Z" };
    expect(c341TickFromStatus(cold.value, report, occurrence)).toMatchObject({
      standingAssignmentIdentity: standingId, reportAssignmentIdentity: assignmentId, authorityId: successor.authorityId, epoch: 2,
      targetDigest: target.targetDigest, versionId, scheduledAt: monitorAt, reportStatus: "COMPLETED" });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM c341_pilot_monitor_ticks").get().n).toBe(1);
    const revoked = await buildA6AuthorityControlRequest({ policy, authority: changed.value.successorAuthority, action: "REVOKE",
      floor: { sequence: changed.value.control.sequence, controlHash: await a6AuthorityControlHash(changed.value.control),
        active: { authorityId: successor.authorityId, authorityEpoch: 2, unsignedAuthorityHash: authorityHash } },
      pinnedKeys: { [target.signingKeyId]: target.publicKeySpki } });
    expect((await request("a6-authority-control", CONTROL_TOKEN, { control: revoked, successorAuthority: null })).status).toBe(201);
    expect((await request("capture-liveness", livenessRole,
      await liveness("after-isolated-revocation", "2027-01-13T14:29:00.000Z"))).status).toBe(409);
    expect(await request(coldPath, statusRole)).toEqual(cold);
    expect(deniedFetch).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fixture.target = null;
    sqlite.close();
  }
});
