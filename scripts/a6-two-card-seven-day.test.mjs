// The two-card pilot's production authority path through seven days, in virtual time.
//
// Real code throughout: the standing tooling with scoped credentials (policy preparation), the
// capture-liveness reporter's post function into the real Worker route (rehearsal and daily
// evidence), the A6 issue and supersede Worker handlers over a SQLite database built from every
// migration 0001–0039, the production issuance client functions and role-packet builders, the
// local revocation floor and the allocation admission arithmetic.
//
// Substitutions, each stated: virtual time (fake Date; this is lifecycle behaviour, never seven
// counted days); TEST keys (the Worker signs with a TEST P-256 key pinned for this test, and the
// role, standing and judge keys are disposable); configuration readiness and signing-key readiness
// mocked ready (they check deployed secrets and the pinned production public key); judge
// acknowledgements from the mirror fixture (the exact-lane connected test feeds the real signer's).
// Heartbeat liveness is NOT mocked: the runs table is empty, so `captureReady` is genuinely false
// and every issuance below succeeds or fails on scoped capture liveness alone.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../worker/src/lib/catalogSigningReadiness.js", () => ({ validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true) }));
vi.mock("../worker/src/routes/catalogControlReadiness.js", async (importOriginal) => ({
  ...(await importOriginal()),
  getCatalogControlReadiness: vi.fn(async () => ({ ready: true })),
}));

import { A6_AUTHORITY_PATH, a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { A6_AUTHORITY_CONTROL_PATH, a6UnsignedAuthorityHash, verifySignedA6Authority } from "../shared/a6AuthorityRevocation.js";
import { admitA6PilotStart } from "../shared/a6PilotAllocation.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../shared/catalogSigningKeys.js";
import { loadCatalogControlLiveReadiness } from "../worker/src/routes/catalogControlLiveReadiness.js";
import { scopedCaptureLivenessReady } from "../worker/src/routes/catalogControlCaptureLiveness.js";
import { handleCatalogControlRoute } from "../worker/src/routes/catalogControlRoutes.js";
import { AUTH_TOKEN, CONTROL_TOKEN, makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  assembleA6AuthorityRequest,
  buildA6AuthorityControlRequest,
  buildA6AuthorityCore,
  createA6RolePacket,
  issueA6Authority,
  issueA6AuthorityControl,
} from "./a6-authority-issuance.mjs";
import {
  applyA6AuthorityControl,
  assertA6AuthorityNotRevoked,
  initializeA6AuthorityRevocationFloor,
  loadA6AuthorityRevocationFloor,
} from "./a6-authority-revocation-floor.mjs";
import { loadA6StandingSigningContext, provisionA6StandingCredentials } from "./a6-standing-credential.mjs";
import { assembleA6StandingPolicy, buildA6StandingCore, createA6StandingRoleAuthorization } from "./a6-standing-policy-issuance.mjs";
import { CAPTURE_LIVENESS_ENDPOINT, deliverScopedCaptureLivenessReport,
  postScopedCaptureLivenessReport } from "./freshness-capture-liveness-report.mjs";
import { testCaptureLivenessReport, testFailedLivenessReport } from "./test-helpers/scoped-capture-liveness-fixture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/option-b-pilot-manifest-two-record.json"), "utf8"));
const LIVENESS_TOKEN = "l".repeat(48);
const ISSUE = "https://api.catalystcash.app" + A6_AUTHORITY_PATH;
const CONTROL = "https://api.catalystcash.app" + A6_AUTHORITY_CONTROL_PATH;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Rehearsal day R = Tue 2026-10-06, 11:00 America/New_York; cycle n at 08:40 EDT on R + n.
const R = Date.parse("2026-10-06T15:00:00.000Z");
const cycleAt = (n, minute = 40) => new Date(Date.parse(`2026-10-${String(6 + n).padStart(2, "0")}T12:${String(minute).padStart(2, "0")}:00.000Z`));
const roots = [];
afterEach(() => { vi.useRealTimers(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function d1() {
  const sql = new DatabaseSync(":memory:");
  for (const name of fs.readdirSync(path.join(ROOT, "worker/migrations")).filter((file) => file.endsWith(".sql")).sort()) {
    sql.exec(fs.readFileSync(path.join(ROOT, "worker/migrations", name), "utf8"));
  }
  const db = { prepare(query) {
    let args = [];
    const statement = {
      bind(...values) { args = values; return statement; },
      async first() { return sql.prepare(query).get(...args) ?? null; },
      async all() { return { results: sql.prepare(query).all(...args) }; },
      async run() { return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; },
    };
    return statement;
  } };
  return { sql, db };
}

function officialContext(policy, material, role) {
  const key = policy.roleKeys[role];
  return { privateKey: crypto.KeyObject.from(material[role].privateKey), trustStore: { canonicalHash: key.trustStoreSha256 },
    trustedKey: { credentialId: key.credentialId, principalId: key.principalId, publicKey: crypto.KeyObject.from(material[role].publicKey),
      validFromMs: Date.parse(key.validFrom), validUntilMs: Date.parse(key.validUntil) } };
}

/** Policy preparation: the two-card policy, with its standing policy made by the production tooling. */
async function prepare({ futureGroupStarts = [7, 7], maxRenewals = 6, windowEnd = "2026-10-13T22:00:00.000Z" } = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(R);
  const material = await signingMaterial();
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "a6-seven-day-")));
  roots.push(root);
  const stateRoot = path.join(root, "state");
  fs.mkdirSync(stateRoot, { mode: 0o700 });
  const base = await makePolicy(material, { now: new Date(R), standingPolicy: { pending: true } });
  const keyWindow = { validFrom: new Date(R - 2 * DAY).toISOString(), validUntil: new Date(R + 30 * DAY).toISOString() };
  const futurePilotStarts = futureGroupStarts[0] + futureGroupStarts[1];
  const globalConsumedStarts = 457; // 453 + Q1 (2) + rehearsal anchor (2), nominal
  const allocation = { ...base.allocation, allocationId: `two-card-${futureGroupStarts.join("-")}`, manifestDigest: MANIFEST.manifestDigest,
    sourceGroupsHash: sha256Canonical(MANIFEST.sourceGroups), ledgerPath: path.join(root, "ledger.jsonl"), ledgerPrefixRecords: globalConsumedStarts,
    ledgerPrefixStarts: globalConsumedStarts, globalConsumedStarts, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], futureGroupStarts,
    futurePilotStarts, reserveStarts: 31, choiceARemainingStarts: 600 - globalConsumedStarts - futurePilotStarts - 31 };
  const draft = { ...base, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", manifestDigest: MANIFEST.manifestDigest,
    sourceGroupsHash: allocation.sourceGroupsHash, stateRoot, ledgerPath: allocation.ledgerPath, allocation,
    roleKeys: { reviewer: { ...base.roleKeys.reviewer, ...keyWindow }, judge: { ...base.roleKeys.judge, ...keyWindow } },
    budget: { ...base.budget, baselineStarts: globalConsumedStarts, pilotMaxStarts: futurePilotStarts, sourceGroupMaxStarts: Math.max(...futureGroupStarts),
      choiceARemainingStarts: allocation.choiceARemainingStarts, reserveStarts: 31 } };
  const provisioned = provisionA6StandingCredentials({ directory: path.join(root, "standing"), reviewerPrincipalId: draft.roles.reviewerPrincipalId,
    judgePrincipalId: draft.roles.judgePrincipalId, ...keyWindow });
  const scopedRun = { schemaVersion: 1, type: "production-scoped-run", maintenanceRoot: "/tmp/m", owner: "catalystcash-mac-cycle", epoch: 1,
    policyFile: "/tmp/p.json", nativeReleaseDirectory: "/tmp/n", endpoint: "https://api.catalystcash.app/x", reportCredentialRef: "keychain:x", timeoutMs: 30_000 };
  const core = await buildA6StandingCore({ policyId: "two-card-standing-1", scopedRun, policy: draft, standingRoleKeys: provisioned.roleKeys,
    windowStart: new Date(R).toISOString(), windowEnd, maxRenewals });
  const context = (role) => loadA6StandingSigningContext({ role, credentialPath: provisioned.credentialPaths[role], trustFilePath: provisioned.trustFilePath,
    expectedTrustSha256: provisioned.trustStoreSha256, now: new Date(R) });
  const reviewerAuthorization = await createA6StandingRoleAuthorization({ policy: draft, core, role: "reviewer", context: context("reviewer"), now: new Date(R) });
  const judgeAuthorization = await createA6StandingRoleAuthorization({ policy: draft, core, role: "judge", context: context("judge"),
    reviewerAuthorization, now: new Date(R) });
  const policy = await assembleA6StandingPolicy({ policy: draft, core, reviewerAuthorization, judgeAuthorization, now: new Date(R) });
  const policyHash = await a6IssuancePolicyHash(policy);
  const { sql, db } = d1();
  const env = { DB: db, CATALOG_A6_AUTHORITY_TOKEN: AUTH_TOKEN, CATALOG_A6_AUTHORITY_CONTROL_TOKEN: CONTROL_TOKEN,
    CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: LIVENESS_TOKEN, CATALOG_A6_ISSUANCE_POLICY_JSON: JSON.stringify(policy),
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: policy.appSnapshotCommit,
    CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: policy.releaseBindingReceiptCanonicalHash,
    CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID, CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: material.appPrivateKeyPkcs8,
    RATE_LIMITER: { idFromName: () => "id", get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: true })) }) } };
  const pinnedKeys = { [ACTIVE_CATALOG_SIGNING_KEY_ID]: material.appPublicKeySpki };
  // The Worker, in process: the exact route dispatcher, addressed at the production origin.
  let lose = 0;
  const fetchImpl = async (url, init) => {
    const request = new Request(url, { method: init.method, headers: init.headers, body: init.body });
    const response = await handleCatalogControlRoute({ request, url: new URL(url), env });
    if (lose > 0) { lose -= 1; throw new Error("response lost after the Worker committed"); }
    return response;
  };
  const judge = { credentialId: policy.roleKeys.judge.credentialId, privateKey: crypto.KeyObject.from(material.judge.privateKey) };
  const floorRoot = path.join(stateRoot, "a6-authority-revocations");
  return { material, policy, policyHash, env, sql, pinnedKeys, fetchImpl, judge, floorRoot, loseNext: (n = 1) => { lose = n; } };
}

const at = (when) => vi.setSystemTime(when);

async function successfulReport(f, attemptId, completedAt) {
  return testCaptureLivenessReport({ policy: f.policy, policyHash: f.policyHash, sourceGroups: MANIFEST.sourceGroups,
    attemptId, completedAt: completedAt.toISOString(), judge: f.judge, tag: attemptId });
}

async function report(f, { attemptId, completedAt, failed = false, mutate = null }) {
  at(completedAt);
  const value = failed
    ? testFailedLivenessReport({ policy: f.policy, policyHash: f.policyHash, attemptId, completedAt: completedAt.toISOString() })
    : await successfulReport(f, attemptId, completedAt);
  const body = mutate ? mutate(structuredClone(value)) : value;
  return postScopedCaptureLivenessReport({ report: body, policy: f.policy, token: LIVENESS_TOKEN, fetchImpl: f.fetchImpl,
    endpoint: CAPTURE_LIVENESS_ENDPOINT, now: completedAt });
}

async function packets(f, core, now) {
  const reviewer = await createA6RolePacket({ policy: f.policy, authorityCore: core, role: "reviewer", context: officialContext(f.policy, f.material, "reviewer"), now });
  const judge = await createA6RolePacket({ policy: f.policy, authorityCore: core, role: "judge", context: officialContext(f.policy, f.material, "judge"), reviewerPacket: reviewer, now });
  return assembleA6AuthorityRequest({ policy: f.policy, authorityCore: core, reviewerPacket: reviewer, judgePacket: judge, now });
}

/** Cycle 1: core → review → judge → assemble → issue; then the cutover's floor genesis. */
async function issueCycleOne(f) {
  const now = cycleAt(1);
  at(now);
  const request = await packets(f, buildA6AuthorityCore(f.policy, { now }), now);
  const authority = await issueA6Authority({ endpoint: ISSUE, token: AUTH_TOKEN, request, fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys });
  await initializeA6AuthorityRevocationFloor({ root: f.floorRoot, authority });
  return { authority, request };
}

/** Day n ≥ 2: successor-core → review → judge → assemble → control SUPERSEDE → issue-control → floor apply. */
async function supersede(f, predecessor, n, { minute = 40 } = {}) {
  const now = cycleAt(n, minute);
  at(now);
  const core = buildA6AuthorityCore(f.policy, { now, authorityEpoch: predecessor.authorityEpoch + 1,
    predecessorUnsignedAuthorityHash: await a6UnsignedAuthorityHash(predecessor) });
  const successor = await packets(f, core, now);
  const floor = await loadA6AuthorityRevocationFloor({ root: f.floorRoot, policy: f.policy, now, pinnedKeys: f.pinnedKeys });
  const request = await buildA6AuthorityControlRequest({ policy: f.policy, authority: predecessor, floor, action: "SUPERSEDE",
    successorAuthority: successor, now, pinnedKeys: f.pinnedKeys });
  const result = await issueA6AuthorityControl({ endpoint: CONTROL, token: CONTROL_TOKEN, policy: f.policy, request, successorAuthority: successor,
    fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys });
  await applyA6AuthorityControl({ root: f.floorRoot, policy: f.policy, control: result.control, now, pinnedKeys: f.pinnedKeys });
  return { authority: result.successorAuthority, request, successor };
}

/** The day's scoped starts through the allocation admission: `starts[g]` attempts for group g. */
function spend(allocation, ledger, starts) {
  for (const [groupIndex, count] of starts.entries()) {
    for (let i = 0; i < count; i += 1) {
      admitA6PilotStart(allocation, { globalStarts: ledger.global, pilotStarts: ledger.pilot, groupIndex, groupStarts: ledger.groups[groupIndex],
        ledgerPrefixSha256: allocation.ledgerPrefixSha256 });
      ledger.global += 1; ledger.pilot += 1; ledger.groups[groupIndex] += 1;
    }
  }
}

describe("two-card pilot: the production authority path through seven days (virtual time)", () => {
  it("uses the signed rehearsal report after a lost POST response and never resends on recovery", async () => {
    const f = await prepare();
    const directory = path.join(f.policy.stateRoot, "delivery");
    fs.mkdirSync(directory, { mode: 0o700 });
    const completedAt = new Date(R + HOUR);
    at(completedAt);
    const body = await successfulReport(f, "window-zero-attempt", completedAt);
    const methods = [];
    const input = { report: body, policy: f.policy, token: LIVENESS_TOKEN, directory,
      now: completedAt, fetchImpl: async (url, init) => { methods.push(init.method); return f.fetchImpl(url, init); } };
    f.loseNext();
    await expect(deliverScopedCaptureLivenessReport(input)).resolves.toMatchObject({
      status: "MATCHED", postStatus: "UNKNOWN", recovered: false, receipt: { attemptId: body.attemptId, usable: true },
    });
    await expect(deliverScopedCaptureLivenessReport(input)).resolves.toMatchObject({ status: "MATCHED", recovered: true });
    expect(methods).toEqual(["POST", "GET", "GET"]);
    expect(f.sql.prepare("SELECT count(*) AS n FROM catalog_control_capture_liveness").get().n).toBe(1);
    const { authority } = await issueCycleOne(f);
    expect(authority.authorityEpoch).toBe(1);
    const file = path.join(directory, "capture-liveness-window-zero-attempt.intent.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ attemptId: body.attemptId });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, "utf8")).not.toContain(LIVENESS_TOKEN);
  });

  it("withholds a stale or superseded receipt and scopes the lookup to one authenticated attempt", async () => {
    const f = await prepare();
    const directory = path.join(f.policy.stateRoot, "delivery");
    fs.mkdirSync(directory, { mode: 0o700 });
    const completedAt = new Date(R + HOUR);
    at(completedAt);
    const body = await successfulReport(f, "retained-attempt", completedAt);
    const input = { report: body, policy: f.policy, token: LIVENESS_TOKEN, directory, fetchImpl: f.fetchImpl, now: completedAt };
    await expect(deliverScopedCaptureLivenessReport(input)).resolves.toMatchObject({ status: "MATCHED" });
    const lookup = CAPTURE_LIVENESS_ENDPOINT + "?attemptId=retained-attempt";
    const headers = { Authorization: `Bearer ${LIVENESS_TOKEN}` };
    expect((await f.fetchImpl(lookup, { method: "GET", headers: { Authorization: `Bearer ${AUTH_TOKEN}` } })).status).toBe(401);
    expect((await f.fetchImpl(lookup + "&attemptId=other", { method: "GET", headers })).status).toBe(400);
    expect((await f.fetchImpl(CAPTURE_LIVENESS_ENDPOINT + "?attemptId=unknown", { method: "GET", headers })).status).toBe(404);
    const saved = f.env.CATALOG_A6_ISSUANCE_POLICY_JSON;
    f.env.CATALOG_A6_ISSUANCE_POLICY_JSON = JSON.stringify({ ...f.policy, stateRoot: f.policy.stateRoot + "-other" });
    expect((await f.fetchImpl(lookup, { method: "GET", headers })).status).toBe(404);
    f.env.CATALOG_A6_ISSUANCE_POLICY_JSON = saved;
    await expect(report(f, { attemptId: "following-attempt", completedAt: new Date(R + 2 * HOUR), failed: true }))
      .resolves.toMatchObject({ status: "ACCEPTED" });
    await expect(deliverScopedCaptureLivenessReport(input)).resolves.toMatchObject({
      status: "HOLD", reason: "READBACK_RETAINED_NOT_USABLE", recovered: true,
    });
    at(new Date(R + 30 * HOUR));
    await expect(deliverScopedCaptureLivenessReport(input)).resolves.toMatchObject({
      status: "HOLD", reason: "READBACK_RETAINED_NOT_USABLE",
    });
  });

  it("holds an identity-mismatched readback and never posts the reserved attempt again", async () => {
    const f = await prepare();
    const directory = path.join(f.policy.stateRoot, "delivery");
    fs.mkdirSync(directory, { mode: 0o700 });
    const completedAt = new Date(R + HOUR);
    at(completedAt);
    const body = await successfulReport(f, "mismatch-attempt", completedAt);
    const methods = [];
    const input = { report: body, policy: f.policy, token: LIVENESS_TOKEN, directory, now: completedAt,
      fetchImpl: async (url, init) => {
        methods.push(init.method);
        const response = await f.fetchImpl(url, init);
        if (init.method === "POST") return response;
        return Response.json({ ...(await response.json()), payloadSha256: "0".repeat(64) });
      },
    };
    await expect(deliverScopedCaptureLivenessReport(input)).resolves.toMatchObject({ status: "HOLD", reason: "READBACK_MISMATCH" });
    await expect(deliverScopedCaptureLivenessReport(input)).resolves.toMatchObject({ status: "HOLD", reason: "READBACK_MISMATCH", recovered: true });
    expect(methods).toEqual(["POST", "GET", "GET"]);
    expect(fs.readdirSync(directory)).toEqual(["capture-liveness-mismatch-attempt.intent.json"]);
  });

  it("policy preparation → rehearsal evidence → cycle 1 → six daily successors, with no circular dependency", async () => {
    const f = await prepare();
    // Before any evidence, issuance is refused: heartbeat liveness is absent and so is scoped evidence.
    at(cycleAt(1));
    const early = await packets(f, buildA6AuthorityCore(f.policy, { now: cycleAt(1) }), cycleAt(1));
    await expect(issueA6Authority({ endpoint: ISSUE, token: AUTH_TOKEN, request: early, fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys }))
      .rejects.toThrow(/503|release_not_current/);
    // Rehearsal evidence (R, 14:00 EDT), posted by the reporter; then cycle 1 the next morning.
    expect(await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) })).toMatchObject({ status: "ACCEPTED" });
    let { authority } = await issueCycleOne(f);
    expect(authority.authorityEpoch).toBe(1);
    const ledger = { global: 457, pilot: 0, groups: [0, 0] };
    for (let n = 1; n <= 7; n += 1) {
      if (n > 1) ({ authority } = await supersede(f, authority, n));
      expect(authority.authorityEpoch).toBe(n);
      const live = cycleAt(n, 50);
      at(live);
      await expect(verifySignedA6Authority(authority, f.policy, { now: live, pinnedKeys: f.pinnedKeys })).resolves.toBeTruthy();
      await expect(assertA6AuthorityNotRevoked({ root: f.floorRoot, policy: f.policy, authority, now: live, pinnedKeys: f.pinnedKeys })).resolves.toBeTruthy();
      spend(authority.allocation, ledger, [1, 1]);
      // The day's own anchor is the evidence the next morning's supersede uses (< 27 h).
      expect(await report(f, { attemptId: `attempt-${n}`, completedAt: cycleAt(n, 52) })).toMatchObject({ status: "ACCEPTED" });
    }
    expect(ledger).toEqual({ global: 471, pilot: 14, groups: [7, 7] });
    // Full-controller liveness, publication and the dead-man state never moved.
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM catalog_control_runs").get().n).toBe(0);
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM catalog_control_monitor").get().n).toBe(0);
    const readiness = await loadCatalogControlLiveReadiness(f.env, { now: cycleAt(7, 55), bypassCache: true });
    expect(readiness).toMatchObject({ catalogReady: false, livenessHealthy: false });
  });

  it("an authority is usable only inside its 25 minutes, and each successor is the floor's only live authority", async () => {
    const f = await prepare();
    await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) });
    const { authority: e1 } = await issueCycleOne(f);
    await expect(verifySignedA6Authority(e1, f.policy, { now: new Date(cycleAt(1).getTime() + 26 * 60_000), pinnedKeys: f.pinnedKeys }))
      .rejects.toThrow();
    await report(f, { attemptId: "attempt-1", completedAt: cycleAt(1, 52) });
    const { authority: e2 } = await supersede(f, e1, 2);
    at(cycleAt(2, 50));
    await expect(assertA6AuthorityNotRevoked({ root: f.floorRoot, policy: f.policy, authority: e1, now: cycleAt(2, 50), pinnedKeys: f.pinnedKeys }))
      .rejects.toThrow();
    await expect(assertA6AuthorityNotRevoked({ root: f.floorRoot, policy: f.policy, authority: e2, now: cycleAt(2, 50), pinnedKeys: f.pinnedKeys }))
      .resolves.toBeTruthy();
  });

  it("recovers an uncertain issuance and an uncertain supersede from the same request, and refuses a rebuilt one", async () => {
    const f = await prepare();
    await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) });
    at(cycleAt(1));
    const request = await packets(f, buildA6AuthorityCore(f.policy, { now: cycleAt(1) }), cycleAt(1));
    f.loseNext();
    await expect(issueA6Authority({ endpoint: ISSUE, token: AUTH_TOKEN, request, fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys })).rejects.toThrow();
    const e1 = await issueA6Authority({ endpoint: ISSUE, token: AUTH_TOKEN, request, fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys });
    expect(e1.authorityEpoch).toBe(1);
    // A different e1 for the same lifecycle is a conflict, never a second authority.
    const later = new Date(cycleAt(1).getTime() + 60_000);
    at(later);
    const other = await packets(f, buildA6AuthorityCore(f.policy, { now: later }), later);
    await expect(issueA6Authority({ endpoint: ISSUE, token: AUTH_TOKEN, request: other, fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys })).rejects.toThrow(/409|conflict/);
    await initializeA6AuthorityRevocationFloor({ root: f.floorRoot, authority: e1 });
    await report(f, { attemptId: "attempt-1", completedAt: cycleAt(1, 52) });
    at(cycleAt(2));
    const core = buildA6AuthorityCore(f.policy, { now: cycleAt(2), authorityEpoch: 2, predecessorUnsignedAuthorityHash: await a6UnsignedAuthorityHash(e1) });
    const successor = await packets(f, core, cycleAt(2));
    const floor = await loadA6AuthorityRevocationFloor({ root: f.floorRoot, policy: f.policy, now: cycleAt(2), pinnedKeys: f.pinnedKeys });
    const control = await buildA6AuthorityControlRequest({ policy: f.policy, authority: e1, floor, action: "SUPERSEDE", successorAuthority: successor,
      now: cycleAt(2), pinnedKeys: f.pinnedKeys });
    f.loseNext();
    await expect(issueA6AuthorityControl({ endpoint: CONTROL, token: CONTROL_TOKEN, policy: f.policy, request: control, successorAuthority: successor,
      fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys })).rejects.toThrow();
    const recovered = await issueA6AuthorityControl({ endpoint: CONTROL, token: CONTROL_TOKEN, policy: f.policy, request: control,
      successorAuthority: successor, fetchImpl: f.fetchImpl, pinnedKeys: f.pinnedKeys });
    expect(recovered.successorAuthority.authorityEpoch).toBe(2);
    // A restart: the floor is reloaded from disk, the control applied once (idempotent on repeat).
    await applyA6AuthorityControl({ root: f.floorRoot, policy: f.policy, control: recovered.control, now: cycleAt(2), pinnedKeys: f.pinnedKeys });
    await applyA6AuthorityControl({ root: f.floorRoot, policy: f.policy, control: recovered.control, now: cycleAt(2), pinnedKeys: f.pinnedKeys });
    const reloaded = await loadA6AuthorityRevocationFloor({ root: f.floorRoot, policy: f.policy, now: cycleAt(2), pinnedKeys: f.pinnedKeys });
    expect(reloaded.active.authorityEpoch).toBe(2);
  });

  it("refuses issuance on stale evidence, on a later failed attempt, and accepts it again after a newer success", async () => {
    const f = await prepare();
    await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) });
    const { authority: e1 } = await issueCycleOne(f);
    // No day-1 anchor evidence: by day 3 the rehearsal evidence is > 27 h old.
    await expect(supersede(f, e1, 3)).rejects.toThrow(/503|release_not_current/);
    await report(f, { attemptId: "attempt-3a", completedAt: cycleAt(3, 30) });
    await report(f, { attemptId: "attempt-3b", completedAt: cycleAt(3, 35), failed: true });
    await expect(supersede(f, e1, 3, { minute: 41 })).rejects.toThrow(/503|release_not_current/);
    await report(f, { attemptId: "attempt-3c", completedAt: cycleAt(3, 42) });
    const { authority: e2 } = await supersede(f, e1, 3, { minute: 44 });
    expect(e2.authorityEpoch).toBe(2);
  });

  it("refuses wrong-scope, wrong-policy, tampered, unregistered-source, replayed and out-of-order evidence — locally and, independently, in the Worker", async () => {
    const f = await prepare();
    const completedAt = new Date(R + 3 * HOUR);
    at(completedAt);
    const good = await testCaptureLivenessReport({ policy: f.policy, policyHash: f.policyHash, sourceGroups: MANIFEST.sourceGroups,
      attemptId: "attempt-R", completedAt: completedAt.toISOString(), judge: f.judge });
    // Straight to the Worker, with no local verification in front of it.
    const raw = async (body) => (await f.fetchImpl(CAPTURE_LIVENESS_ENDPOINT, { method: "POST",
      headers: { Authorization: `Bearer ${LIVENESS_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
    // Each tamper and the exact Worker refusal it must produce.
    const tampered = {
      wrongPolicy: [(r) => ({ ...r, policyHash: "f".repeat(64) }), "a6_capture_liveness_policy_mismatch"],
      wrongRelease: [(r) => ({ ...r, releaseBindingHash: "e".repeat(64) }), "a6_capture_liveness_policy_mismatch"],
      forgedSignature: [(r) => { r.records[0].acknowledgement.authenticatedApproverReceipt.signatureBase64 =
        r.records[1].acknowledgement.authenticatedApproverReceipt.signatureBase64; return r; }, "a6_capture_liveness_acknowledgement_subject_invalid"],
      unsignedSourceEdit: [(r) => { r.records[0].semanticProof.sources[0].url = "https://www.paypal.com/elsewhere"; return r; }, "a6_capture_liveness_semantic_proof_invalid"],
      otherAttempt: [(r) => ({ ...r, attemptId: "attempt-not-signed" }), "a6_capture_liveness_acknowledgement_invalid"],
      missingRecord: [(r) => ({ ...r, records: r.records.slice(0, 1) }), "a6_capture_liveness_cohort_mismatch"],
      wrongScope: [(r) => ({ ...r, scope: "EXACT_TEN_RECORD_CAPTURE" }), "a6_capture_liveness_report_invalid"],
    };
    for (const [name, [mutate, code]] of Object.entries(tampered)) {
      const body = mutate(structuredClone(good));
      await expect(postScopedCaptureLivenessReport({ report: body, policy: f.policy, token: LIVENESS_TOKEN, fetchImpl: f.fetchImpl,
        endpoint: CAPTURE_LIVENESS_ENDPOINT, now: completedAt }), name).rejects.toThrow(/LOCAL_VERIFICATION_FAILED/);
      expect((await raw(body)).error, name).toBe(code);
    }
    // A structurally perfect report, every hash consistent, signed by a key that is not the policy's judge key:
    // only the signature check can refuse it.
    const impostor = { credentialId: f.judge.credentialId, privateKey: crypto.generateKeyPairSync("ed25519").privateKey };
    const forged = await testCaptureLivenessReport({ policy: f.policy, policyHash: f.policyHash, sourceGroups: MANIFEST.sourceGroups,
      attemptId: "attempt-forged", completedAt: completedAt.toISOString(), judge: impostor });
    await expect(postScopedCaptureLivenessReport({ report: forged, policy: f.policy, token: LIVENESS_TOKEN, fetchImpl: f.fetchImpl,
      endpoint: CAPTURE_LIVENESS_ENDPOINT, now: completedAt })).rejects.toThrow(/judge_signature_invalid/);
    expect(await raw(forged)).toMatchObject({ error: "a6_capture_liveness_judge_signature_invalid" });
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM catalog_control_capture_liveness").get().n).toBe(0);
    expect(await raw(good)).toMatchObject({ ok: true, duplicate: false });
    expect(await raw(good)).toMatchObject({ ok: true, duplicate: true });
    const sameIdDifferent = await testCaptureLivenessReport({ policy: f.policy, policyHash: f.policyHash, sourceGroups: MANIFEST.sourceGroups,
      attemptId: "attempt-R", completedAt: completedAt.toISOString(), judge: f.judge, tag: "b" });
    expect(await raw(sameIdDifferent)).toMatchObject({ error: "a6_capture_liveness_attempt_conflict" });
    const older = await testCaptureLivenessReport({ policy: f.policy, policyHash: f.policyHash, sourceGroups: MANIFEST.sourceGroups,
      attemptId: "attempt-older", completedAt: new Date(R + 2 * HOUR).toISOString(), judge: f.judge });
    expect(await raw(older)).toMatchObject({ error: "a6_capture_liveness_stale_order" });
    const stale = await testCaptureLivenessReport({ policy: f.policy, policyHash: f.policyHash, sourceGroups: MANIFEST.sourceGroups,
      attemptId: "attempt-stale", completedAt: new Date(R - 28 * HOUR).toISOString(), judge: f.judge });
    expect(await raw(stale)).toMatchObject({ error: "a6_capture_liveness_stale" });
    // The configured policy decides: under a ten-record policy the route does not accept evidence at all.
    const ten = await prepare();
    ten.env.CATALOG_A6_ISSUANCE_POLICY_JSON = JSON.stringify({ ...ten.policy, scope: "EXACT_TEN_RECORD_CAPTURE" });
    expect(await report(ten, { attemptId: "attempt-ten", completedAt: new Date(R + 3 * HOUR) }).catch((error) => ({ status: "REFUSED", error: String(error) })))
      .toMatchObject({ status: "REFUSED" });
  });

  it("the route bounds failed reports, readiness honours the configured staleness, and the token is separate", async () => {
    const f = await prepare();
    const now = new Date(R + 3 * HOUR);
    at(now);
    const post = async (body, env = f.env) => {
      const request = new Request(CAPTURE_LIVENESS_ENDPOINT, { method: "POST", body: JSON.stringify(body),
        headers: { Authorization: `Bearer ${LIVENESS_TOKEN}`, "Content-Type": "application/json" } });
      const response = await handleCatalogControlRoute({ request, url: new URL(CAPTURE_LIVENESS_ENDPOINT), env });
      return { status: response.status, ...(await response.json()) };
    };
    // A failure needs no judge, but it is still bound to this policy, to the present and to freshness:
    // a far-future FAILED report would otherwise block every later success.
    const failed = (overrides) => ({ ...testFailedLivenessReport({ policy: f.policy, policyHash: f.policyHash, attemptId: "attempt-failed",
      completedAt: now.toISOString() }), ...overrides });
    expect(await post(failed({ completedAt: new Date(R + 30 * 24 * HOUR).toISOString() })))
      .toMatchObject({ status: 422, error: "a6_capture_liveness_from_the_future" });
    expect(await post(failed({ policyHash: "f".repeat(64) }))).toMatchObject({ status: 422, error: "a6_capture_liveness_policy_mismatch" });
    expect(await post(failed({ completedAt: new Date(R - 28 * HOUR).toISOString() }))).toMatchObject({ status: 422, error: "a6_capture_liveness_stale" });
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM catalog_control_capture_liveness").get().n).toBe(0);

    // Readiness uses CATALOG_CONTROL_STALE_HOURS, as full-controller liveness does.
    await report(f, { attemptId: "attempt-R", completedAt: now });
    const later = new Date(now.getTime() + 2 * HOUR);
    expect(await scopedCaptureLivenessReady(f.env, f.policy, later)).toMatchObject({ ready: true });
    expect(await scopedCaptureLivenessReady({ ...f.env, CATALOG_CONTROL_STALE_HOURS: "1" }, f.policy, later))
      .toMatchObject({ ready: false, reason: "a6_capture_liveness_stale" });

    // The liveness token must differ from the scoped-report and compiler-delivery tokens.
    for (const name of ["CATALOG_CONTROL_SCOPED_REPORT_TOKEN", "CATALOG_A6_COMPILER_DELIVERY_TOKEN"]) {
      expect(await post(failed({}), { ...f.env, [name]: LIVENESS_TOKEN }), name)
        .toMatchObject({ status: 503, error: "a6_capture_liveness_not_configured" });
    }
  });

  it("caps renewals at the standing policy's maxRenewals", async () => {
    const f = await prepare({ maxRenewals: 2 });
    await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) });
    let { authority } = await issueCycleOne(f);
    for (let n = 2; n <= 3; n += 1) {
      await report(f, { attemptId: `attempt-${n - 1}`, completedAt: cycleAt(n - 1, 52) });
      ({ authority } = await supersede(f, authority, n));
    }
    await report(f, { attemptId: "attempt-3", completedAt: cycleAt(3, 52) });
    await expect(supersede(f, authority, 4)).rejects.toThrow();
  });

  it("the standing window ends issuance: no authority past windowEnd, whatever the evidence", async () => {
    const f = await prepare({ windowEnd: "2026-10-09T14:00:00.000Z" });
    await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) });
    let { authority } = await issueCycleOne(f);
    for (let n = 2; n <= 3; n += 1) {
      await report(f, { attemptId: `attempt-${n - 1}`, completedAt: cycleAt(n - 1, 52) });
      ({ authority } = await supersede(f, authority, n));
    }
    await report(f, { attemptId: "attempt-3", completedAt: cycleAt(3, 52) });
    await expect(supersede(f, authority, 4)).rejects.toThrow(); // day 4 (10 Oct) is past windowEnd
  });

  // The allocation is cumulative over the lifecycle (one policy, one allocation): the same seven
  // days under each candidate, with the measured nominal path (1 start per card per day) and with
  // retries, show where each one is exhausted.
  it.each([
    { groups: [7, 7], retries: {}, exhaustedOn: null },
    { groups: [7, 7], retries: { 3: [1, 0] }, exhaustedOn: 7 },
    { groups: [8, 8], retries: { 3: [1, 0] }, exhaustedOn: null },
    { groups: [8, 8], retries: { 2: [1, 0], 5: [1, 0] }, exhaustedOn: 7 },
    { groups: [14, 14], retries: { 1: [1, 1], 2: [1, 1], 3: [1, 1], 4: [1, 1], 5: [1, 1], 6: [1, 1], 7: [1, 1] }, exhaustedOn: null },
    // One transient failure costs a burst of up to 4 attempts (3 extra starts; secure-transport under admission).
    { groups: [8, 8], retries: { 3: [3, 0] }, exhaustedOn: 6 },
    { groups: [10, 10], retries: { 3: [3, 0] }, exhaustedOn: null },
    { groups: [10, 10], retries: { 3: [3, 0], 5: [1, 0] }, exhaustedOn: 7 },
  ])("allocation $groups with retries $retries is exhausted on day $exhaustedOn", async ({ groups, retries, exhaustedOn }) => {
    const f = await prepare({ futureGroupStarts: groups });
    await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) });
    let { authority } = await issueCycleOne(f);
    const ledger = { global: 457, pilot: 0, groups: [0, 0] };
    let exhausted = null;
    for (let n = 1; n <= 7 && exhausted === null; n += 1) {
      if (n > 1) ({ authority } = await supersede(f, authority, n));
      const extra = retries[n] || [0, 0];
      try { spend(authority.allocation, ledger, [1 + extra[0], 1 + extra[1]]); }
      catch (error) { expect(String(error.message)).toMatch(/group_exhausted|pilot_exhausted/); exhausted = n; }
      await report(f, { attemptId: `attempt-${n}`, completedAt: cycleAt(n, 52) });
    }
    expect(exhausted).toBe(exhaustedOn);
  });

  it("a missed day breaks the chain until a newer success; seven counted days then cannot fit the release window", async () => {
    const f = await prepare();
    await report(f, { attemptId: "attempt-R", completedAt: new Date(R + 3 * HOUR) });
    let { authority } = await issueCycleOne(f);
    for (let n = 2; n <= 4; n += 1) {
      await report(f, { attemptId: `attempt-${n - 1}`, completedAt: cycleAt(n - 1, 52) });
      ({ authority } = await supersede(f, authority, n));
    }
    // Day 4's anchor fails and says so; day 5's successor is refused.
    await report(f, { attemptId: "attempt-4", completedAt: cycleAt(4, 52), failed: true });
    await expect(supersede(f, authority, 5)).rejects.toThrow(/503|release_not_current/);
    // Counted days possible inside the L2 window (built R 11:00, 604,800 s): cycles 1–7 at most;
    // with day 4 lost, the seventh counted day would fall on R + 8, after the window closes.
    const l2Expires = R + 604_800_000;
    expect(cycleAt(7, 30).getTime()).toBeLessThan(l2Expires);
    expect(cycleAt(8, 30).getTime()).toBeGreaterThan(l2Expires);
  });
});
