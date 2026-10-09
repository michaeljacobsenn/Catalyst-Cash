import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { admitAuthenticatedScopedOccurrence } from "./freshness-scoped-admission.mjs";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { simulatedMaintenanceBridge } from "./freshness-maintenance-bridge.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence } from "./freshness-scoped-occurrence.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { makeAuthority, makePolicy, makeStandingPolicy, signTestStandingPolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { handleCatalogControlRoute } from "../worker/src/routes/catalogControlRoutes.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const roots = [];
const now = "2026-09-20T13:05:00.000Z";
const token = "p".repeat(48);
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const selectionHash = "2".repeat(64);
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const cohortHash = digest(JSON.stringify(cohort));
const assignmentIdentity = digest(JSON.stringify(["a6-" + "4".repeat(64) + "-e1", 1, selectionHash, cohortHash]));
function d1() { const database = new DatabaseSync(":memory:"); database.exec(fs.readFileSync(new URL("../worker/migrations/0035_catalog_control_scoped_occurrences.sql", import.meta.url), "utf8")); const prepare = (sql) => { let values = []; const statement = { bind(...next) { values = next; return statement; }, async run() { const result = database.prepare(sql).run(...values); return { success: true, meta: { changes: Number(result.changes) } }; }, async first() { return database.prepare(sql).get(...values) || null; } }; return statement; }; return { database, prepare, async batch(statements) { database.exec("BEGIN IMMEDIATE"); try { const results = []; for (const statement of statements) results.push(await statement.run()); database.exec("COMMIT"); return results; } catch (error) { database.exec("ROLLBACK"); throw error; } } }; }
async function fixture() { const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-pipeline-"))); roots.push(root); const stage = fs.mkdtempSync(path.join(root, "stage-")), manifestFile = path.join(stage, "manifest.json"), protectedRoot = path.join(root, "protected"), stateRoot = path.join(root, "a6-state"); fs.mkdirSync(protectedRoot); fs.mkdirSync(stateRoot, { mode: 0o700 }); fs.writeFileSync(manifestFile, JSON.stringify({ localMaintenanceTuple: {} })); initializeCalendar(root, { owner: "controller-owner", now: "2026-09-20T12:00:00.000Z" }); initializeScopedOccurrenceState(root, { owner: "controller-owner", now }); const material = await signingMaterial(), standingPolicy = await makeStandingPolicy(material, { now: new Date(now) }), policy = await makePolicy(material, { standingPolicy, now: new Date(now) }); policy.stateRoot = stateRoot; policy.ledgerPath = path.join(root, "ledger.jsonl"); policy.allocation.ledgerPath = policy.ledgerPath; policy.allocation.pilotConsumedStarts = 1; policy.allocation.groupConsumedStarts[0] = 1; policy.standingPolicy = await signTestStandingPolicy(policy, { now: new Date(now) }); const authority = await signCatalogEnvelope(await makeAuthority(material, policy, new Date(now)), { keyId: "catalog-p256-2026-07-30", privateKeyPkcs8: material.appPrivateKeyPkcs8 }); const floorRoot = path.join(stateRoot, "a6-authority-revocations"); await initializeA6AuthorityRevocationFloor({ root: floorRoot, authority }); const trusted = { authority, policy, pinnedKeys: { "catalog-p256-2026-07-30": material.appPublicKeySpki }, floorRoot, cohort }; const input = { root, owner: "controller-owner", epoch: 1, now, authority: { id: "caller-json-is-not-trusted" }, assignment: { selectionHash, stageDirectory: stage, protectedRoot, cohort } }; const inputFile = path.join(root, "scoped-input.json"); fs.writeFileSync(inputFile, JSON.stringify(input)); const admitScoped = (value) => admitAuthenticatedScopedOccurrence({ ...value, trusted }); return { root, stage, manifestFile, protectedRoot, inputFile, admitScoped }; }
function execution() { return { code: 0, outcomes: cohort.map((recordId, index) => ({ recordId, status: index < 8 ? "eligible" : "debt", reasons: [index < 8 ? "qualified" : "unresolved"], evidenceHash: `${index}`.padStart(64, "a") })) }; }
function environment(db) { return { DB: db, CATALOG_CONTROL_SCOPED_REPORT_TOKEN: token, CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify({ assignmentIdentity, authorityId: "a6-" + "4".repeat(64) + "-e1", authorityEpoch: 1, cohort, cohortHash, denominator: 339, owner: "controller-owner", selectionHash, timeZone: "America/New_York", windowStart: "2026-09-20", windowEnd: "2026-09-20" }) }; }
function reporter(db, authorization = token) { return async (payload) => { const request = new Request("https://test/api/admin/catalog-control/scoped-occurrence-report", { method: "POST", headers: { Authorization: `Bearer ${authorization}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) }); const response = await handleCatalogControlRoute({ request, url: new URL(request.url), env: environment(db), workerLog: vi.fn() }); if (response.status !== 201) throw new Error(`REPORT_REFUSED_${response.status}_${await response.text()}`); }; }
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("scoped bridge pipeline", () => {
  it("runs the bridge through signed admission, protected selection, and authenticated Worker persistence", async () => {
    const f = await fixture(), db = d1(), executeSelection = vi.fn(async () => execution()), verifySelection = vi.fn(async () => ({ selectionHash, directory: f.stage, manifestFile: f.manifestFile, app: { checkout: f.root } }));
    const result = await simulatedMaintenanceBridge({ stage: f.stage, args: ["scoped-run", "--scoped-input", f.inputFile], reportScoped: reporter(db), admitScoped: f.admitScoped, executeSelection, verifySelection, verifyTuple: () => ({ authority: "NONE" }) });
    expect(result.outcome).toMatchObject({ status: "COMPLETED", result: { reported: true } });
    expect(executeSelection).toHaveBeenCalledWith(f.protectedRoot, expect.objectContaining({ claim: expect.objectContaining({ occurrence: "daily:2026-09-20", owner: "controller-owner", ownerEpoch: 1, claimToken: expect.any(String), selectionHash }), authorityHash: expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(db.database.prepare("SELECT status, payload_json FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ?").get(assignmentIdentity, "daily:2026-09-20")).toMatchObject({ status: "COMPLETED" });
    expect(JSON.parse(db.database.prepare("SELECT payload_json FROM catalog_control_scoped_occurrence_reports").get().payload_json).outcomes).toEqual(execution().outcomes);
  });

  it("persists only native compiler outcomes after protected selection", async () => {
    const f = await fixture(), db = d1(), executeSelection = vi.fn(async () => execution()), verifySelection = vi.fn(async () => ({ selectionHash, directory: f.stage, manifestFile: f.manifestFile, app: { checkout: f.root } }));
    const compileScoped = vi.fn(async ({ execution: selection, binding, input, authority, claim }) => {
      expect(selection).toEqual(execution());
      expect(binding).toEqual({ authority: "NONE" });
      expect(input.assignment.protectedRoot).toBe(f.protectedRoot);
      expect(authority.id).toBe("a6-" + "4".repeat(64) + "-e1");
      return { code: 0, reportCapability: { type: "private-scoped-report-projection", publicationAuthorization: false,
        occurrence: { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
          ownerEpoch: claim.ownerEpoch, selectionHash: claim.selectionHash, authorityEpoch: authority.epoch,
          cohortHash: authority.cohortHash, authorityHash: "9".repeat(64) } },
      nativeOutcomes: cohort.map((recordId, index) => ({ recordId, runtimeBindingPrepared: index < 8, reasonCodes: index < 8 ? [] : ["POLICY_DEBT"] })) };
    });
    const result = await simulatedMaintenanceBridge({ stage: f.stage, args: ["scoped-run", "--scoped-input", f.inputFile], reportScoped: reporter(db), admitScoped: f.admitScoped, executeSelection, compileScoped, verifySelection, verifyTuple: () => ({ authority: "NONE" }) });
    expect(result.outcome).toMatchObject({ status: "COMPLETED", result: { reported: true } });
    expect(compileScoped).toHaveBeenCalledOnce();
    expect(JSON.parse(db.database.prepare("SELECT payload_json FROM catalog_control_scoped_occurrence_reports").get().payload_json).outcomes).toEqual(expect.arrayContaining([expect.objectContaining({ recordId: cohort[0], status: "eligible", reasons: [] }), expect.objectContaining({ recordId: cohort[9], status: "debt", reasons: ["POLICY_DEBT"] })]));
  });

  it("refuses scoped JSON authority and invalid admission before protected execution", async () => {
    const f = await fixture(), db = d1(), executeSelection = vi.fn(async () => execution()), verifySelection = vi.fn();
    await expect(simulatedMaintenanceBridge({ stage: f.stage, args: ["scoped-run", "--scoped-input", f.inputFile], reportScoped: reporter(db), executeSelection, verifySelection, verifyTuple: vi.fn() })).rejects.toThrow("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    await expect(simulatedMaintenanceBridge({ stage: f.stage, args: ["scoped-run", "--scoped-input", f.inputFile], reportScoped: reporter(db), admitScoped: async () => ({ authority: { id: "caller-json-is-not-trusted" } }), executeSelection, verifySelection, verifyTuple: vi.fn() })).rejects.toThrow("SCOPED_AUTHORITY_REQUIRED");
    expect(executeSelection).not.toHaveBeenCalled();
  });

  it("reconciles a lost Worker acknowledgement from the actual SQL status endpoint without recapture", async () => {
    const f = await fixture(), db = d1(), executeSelection = vi.fn(async () => execution()), verifySelection = vi.fn(async () => ({ selectionHash, directory: f.stage, manifestFile: f.manifestFile, app: { checkout: f.root } }));
    const lost = await simulatedMaintenanceBridge({ stage: f.stage, args: ["scoped-run", "--scoped-input", f.inputFile], reportScoped: async () => { throw new Error("lost_ack"); }, admitScoped: f.admitScoped, executeSelection, verifySelection, verifyTuple: () => ({ authority: "NONE" }) });
    expect(lost.outcome).toMatchObject({ status: "REPORT_PENDING" });
    const status = async ({ occurrence }) => { const request = new Request(`https://test/api/admin/catalog-control/scoped-occurrence-status?occurrence=${occurrence}`, { headers: { Authorization: `Bearer ${token}` } }); const response = await handleCatalogControlRoute({ request, url: new URL(request.url), env: environment(db), workerLog: vi.fn() }); return response.json(); };
    const replay = await reconcileScopedOccurrence({ root: f.root, owner: "controller-owner", epoch: 1, now, occurrence: "daily:2026-09-20", report: reporter(db), status });
    expect(replay).toMatchObject({ status: "COMPLETED", reconciled: true });
    expect(executeSelection).toHaveBeenCalledOnce();
  });
});
