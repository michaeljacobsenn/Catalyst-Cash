import { CURRENT_REWARDS_RECORD_INVENTORY } from "../../../shared/rewardsRecordInventoryContracts.js";
import { hashCatalogValueSync } from "../../../shared/catalogValueHash.js";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { KeyObject } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import { handleCatalogControlRoute } from "./catalogControlRoutes.js";
import { catalogControlScopedOccurrenceInternals, monitorScopedOccurrences } from "./catalogControlScopedOccurrence.js";
import { runCatalogControlScheduled } from "./catalogControlScheduled.js";
import { A6_PILOT_SCOPES } from "../../../shared/a6PilotScopes.js";
import { normalizeScopedOccurrenceReport } from "./catalogControlScopedOccurrence.js";
import { buildA6AuthorityControlRequest } from "../../../scripts/a6-authority-issuance.mjs";
import { testCaptureLivenessReport } from "../../../scripts/test-helpers/scoped-capture-liveness-fixture.mjs";
import { signTestStandingPolicy } from "../../../scripts/test-helpers/a6-standing-test-signer.mjs";
import { A6_AUTHORITY_PATH, a6AuthorityLifecycleId, a6IssuancePolicyHash } from "../../../shared/a6BoundedPilotAuthority.js";
import { A6_C341_FINITE_PILOT_DECISION, A6_C341_SOURCE_HISTORY, a6C341FiniteCapacity,
  a6FinitePilotProgrammeWindows } from "../../../shared/a6FreshnessCapacity.js";
import { prospectiveWindowPolicySha256 } from "../../../scripts/acquisition-prospective-transport-policy.mjs";
import { finitePilotWindowsForTest } from "../../../scripts/test-helpers/finite-pilot-window-fixture.mjs";
import { fixedProgrammePolicyForTest, finiteProgrammeAllocationForTest } from "../../../scripts/test-helpers/finite-pilot-policy-fixture.mjs";
import { A6_WITNESS_PATH } from "./catalogControlA6AuthorityWitnessSchema.js";
import { a6AuthorityControlHash, a6UnsignedAuthorityHash } from "../../../shared/a6AuthorityRevocation.js";
import { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin } from "../../../shared/a6ScopedCaptureLiveness.js";
import { AUTH_TOKEN, CONTROL_TOKEN, makeAuthority, makeEnv, makeTwoCardPolicy, signingMaterial }
  from "./catalogControlA6AuthorityTestSupport.js";
import { BINDING_ENV } from "./catalogControlTestSupport.js";
import { signCatalogEnvelope, verifyCatalogEnvelopeSignature } from "../../../shared/catalogEnvelopeSignature.js";
import { C341_PURPOSE_FILE, c341PurposeCoreId, inspectC341IntegrationPurpose }
  from "../../../scripts/freshness-k1-pilot-purpose.mjs";

const TOKEN = "p".repeat(48);
const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds];
const assignmentIdentity = "9".repeat(64);
const cohortHash = "8".repeat(64);
const standing = { assignmentIdentity, authorityId: "scoped-authority", authorityEpoch: 1, cohort, cohortHash, denominator: 339, owner: "scoped-owner", selectionHash: "a".repeat(64), timeZone: "America/New_York", windowStart: "2026-03-07", windowEnd: "2026-03-09" };
function d1({ failAt = null, marked = false, sqlNow = () => new Date(), beforeRun = null, afterRun = null } = {}) {
  const database = new DatabaseSync(":memory:");
  const migrations = new URL("../../migrations/", import.meta.url);
  const files = marked ? readdirSync(migrations).filter(name => /^00(?:29|3[0-9])_/u.test(name)).sort()
    : ["0035_catalog_control_scoped_occurrences.sql"];
  for (const name of files) database.exec(readFileSync(new URL(name, migrations), "utf8"));
  if (marked) database.function("strftime", { varargs: true }, (format, value) => {
    if (format !== "%Y-%m-%dT%H:%M:%fZ" || value !== "now") throw new Error("unexpected disposable SQL clock");
    return sqlNow().toISOString();
  });
  let batches = 0;
  const prepare = (sql) => { let values = []; const statement = { bind(...next) { values = next; return statement; }, async run() { beforeRun?.(sql); const result = database.prepare(sql).run(...values); await afterRun?.(sql); return { success: true, meta: { changes: Number(result.changes) } }; }, async first() { return database.prepare(sql).get(...values) || null; }, async all() { return { results: database.prepare(sql).all(...values) }; } }; return statement; };
  return { database, prepare, async batch(statements) { batches += 1; database.exec("BEGIN IMMEDIATE"); try { const results = []; for (let index = 0; index < statements.length; index += 1) { if (failAt === index) throw new Error("fixture_batch_fault"); results.push(await statements[index].run()); } database.exec("COMMIT"); return results; } catch (error) { database.exec("ROLLBACK"); throw error; } }, batches: () => batches };
}
function env(db, overrides = {}) { return { DB: db, CATALOG_CONTROL_SCOPED_REPORT_TOKEN: TOKEN, CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(standing), CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *", ...overrides }; }
function report(overrides = {}) { return { assignmentIdentity, authority: { id: standing.authorityId, epoch: standing.authorityEpoch, cohortHash }, cohort, denominator: 339, liveness: { status: "completed" }, capture: { status: "completed" }, compilation: { status: "completed" }, delivery: { status: "completed" }, occurrence: "daily:2026-03-08", outcomes: cohort.map((recordId, index) => ({ recordId, status: index < 8 ? "eligible" : "debt", reasons: [index < 8 ? "qualified" : "unresolved"], evidenceHash: `${index}`.padStart(64, "a") })), owner: standing.owner, selectionHash: standing.selectionHash, status: "SCOPED", ...overrides }; }
async function dispatch(db, body, options = {}) { const request = new Request("https://test/api/admin/catalog-control/scoped-occurrence-report", { method: "POST", headers: { Authorization: `Bearer ${options.token ?? TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }); return handleCatalogControlRoute({ request, url: new URL(request.url), env: env(db, options.env), workerLog: vi.fn() }); }

const workerDir = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const purposeModule = "worker/src/routes/catalogControlK1PilotPurpose.js";
const purposeFile = fileURLToPath(new URL("./catalogControlK1PilotPurpose.js", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", timeout: 10_000 });

function withFixtureMarker(path, core) {
  if (path !== purposeFile) throw new Error("unexpected C341 Worker module");
  const source = readFileSync(path, "utf8");
  const declaration = /^export const C341_WORKER_PURPOSE_CORE_ID = (?:null|"[a-f0-9]{64}");$/gmu;
  if ([...source.matchAll(declaration)].length !== 1) throw new Error("unexpected C341 Worker marker");
  return { contents: source.replace(declaration, "export const C341_WORKER_PURPOSE_CORE_ID = " + JSON.stringify(core) + ";") };
}

async function compileMarkedFixture(core, appPublicKey) {
  const compiled = await build({ bundle: true, write: false, platform: "node", format: "esm",
    stdin: { contents: `export { handleCatalogControlRoute } from "./catalogControlRoutes.js";
      export { monitorScopedOccurrences } from "./catalogControlScopedOccurrence.js";
      export { runCatalogControlScheduled } from "./catalogControlScheduled.js";
      export { dispatchScopedOccurrenceNotices } from "./catalogControlScopedNotice.js";`, resolveDir: workerDir },
    plugins: [{ name: "disposable-c341-profile", setup(builder) {
      builder.onLoad({ filter: /catalogControlK1PilotPurpose\.js$/ }, ({ path }) => withFixtureMarker(path, core));
      builder.onLoad({ filter: /catalogSigningKeys\.js$/ }, () => ({
        contents: `export const ACTIVE_CATALOG_SIGNING_KEY_ID = "catalog-p256-2026-07-30";
          export const PINNED_CATALOG_PUBLIC_KEYS = Object.freeze({ [ACTIVE_CATALOG_SIGNING_KEY_ID]: ${JSON.stringify(appPublicKey)} });`,
      }));
    } }],
  });
  return import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].contents).toString("base64"));
}

async function compileRawCatalog(fixtureCore) {
  const buildOptions = { absWorkingDir: repoRoot, bundle: true, write: false, platform: "node", format: "esm",
    metafile: true, stdin: { resolveDir: workerDir, contents: [
      'export { handleCatalogRoute } from "./catalogRoutes.js";',
      'export { C341_WORKER_PURPOSE_CORE_ID } from "./catalogControlK1PilotPurpose.js";',
    ].join("\n") } };
  if (fixtureCore !== undefined) buildOptions.plugins = [{ name: "disposable-c341-public-hold", setup(builder) {
    builder.onLoad({ filter: /catalogControlK1PilotPurpose\.js$/ }, ({ path }) => withFixtureMarker(path, fixtureCore));
  } }];
  const built = await build(buildOptions);
  const inputs = Object.keys(built.metafile.inputs).filter(file => file !== "<stdin>");
  expect(inputs).toContain(purposeModule);
  expect(git("diff", "--name-only", "HEAD", "--", ...inputs)).toBe("");
  expect(git("ls-files", "--error-unmatch", "--", ...inputs).trim().split("\n").sort()).toEqual(inputs.sort());
  return import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
}

async function compileRawIsolatedPilot() {
  const built = await build({ absWorkingDir: repoRoot, bundle: true, write: false, platform: "node", format: "esm",
    metafile: true, stdin: { resolveDir: repoRoot, contents: [
      'export { default as pilot } from "./worker/src/c341Pilot.js";',
      'export { default as inert } from "./worker/src/c341PilotInert.js";',
      'export { compiledC341IsolatedTarget } from "./shared/c341IsolatedPilotTarget.js";',
    ].join("\n") } });
  const inputs = Object.keys(built.metafile.inputs).filter(file => file !== "<stdin>");
  expect(inputs).toContain("worker/src/c341Pilot.js");
  expect(inputs).toContain("worker/src/c341PilotInert.js");
  expect(inputs).toContain("shared/c341IsolatedPilotTarget.js");
  expect(git("diff", "--name-only", "HEAD", "--", ...inputs)).toBe("");
  expect(git("ls-files", "--error-unmatch", "--", ...inputs).trim().split("\n").sort()).toEqual(inputs.sort());
  return import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
}

async function assertRawPublicCatalog(raw, core) {
  expect(raw.C341_WORKER_PURPOSE_CORE_ID).toBe(core);
  const denied = vi.fn(() => { throw new Error("public catalog probe must not fetch or read storage"); });
  for (const route of ["/data/catalog.json", "/catalog.json", "/api/catalog"]) {
    const request = new Request("https://fixture.invalid" + route, { method: core === null ? "HEAD" : "GET" });
    const response = await raw.handleCatalogRoute({ request, url: new URL(request.url),
      env: { DB: { prepare: denied } }, buildHeaders: (_cors, headers) => headers,
      getCatalogControlLiveReadiness: denied, fetchWithTimeout: denied });
    expect(response.status).toBe(core === null ? 405 : 503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Catalog-Control")).toBe(core === null ? null : "blocked");
  }
  expect(denied).not.toHaveBeenCalled();
}

it("probes the raw Git-bound Worker catalog outside the ordinary Vitest transform", async () => {
  const raw = await compileRawCatalog();
  const { pilot, inert, compiledC341IsolatedTarget } = await compileRawIsolatedPilot();
  const target = compiledC341IsolatedTarget();
  const origin = target?.origin ?? "https://fixture.invalid";
  const deny = vi.fn(() => { throw new Error("pilot probe must not read storage"); });
  const testEnv = { DB: { prepare: deny } };
  for (const route of ["/data/catalog.json", "/api/catalog", "/api/admin/catalog-control/refresh"]) {
    const request = new Request(origin + route);
    for (const [entry, status] of [[pilot, target ? 404 : 503], [inert, 503]]) {
      const response = await entry.fetch(request, testEnv);
      expect(response.status).toBe(status);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
  }
  const alias = new Request("https://fixture.invalid/api/admin/catalog-control/a6-authority-witness");
  expect((await pilot.fetch(alias, testEnv)).status).toBe(target ? 404 : 503);
  expect(deny).not.toHaveBeenCalled();
  const purposeInGit = git("ls-tree", "HEAD", "--", C341_PURPOSE_FILE);
  if (!purposeInGit) {
    expect(target).toBeNull();
    await assertRawPublicCatalog(raw, null);
    return;
  }
  const descriptor = JSON.parse(git("show", "HEAD:" + C341_PURPOSE_FILE));
  expect(descriptor.purposeCoreId).toBe(c341PurposeCoreId(descriptor.core));
  if (process.env.GITHUB_ACTIONS === "true") {
    expect(await inspectC341IntegrationPurpose()).toMatchObject({ descriptorSha256: hashCatalogValueSync(descriptor) });
  }
  if (descriptor.schemaVersion === 2) {
    expect(target).toMatchObject({ purposeCoreId: descriptor.purposeCoreId, targetDigest: descriptor.core.isolatedTargetDigest });
    await assertRawPublicCatalog(raw, null);
  } else {
    expect(target).toBeNull();
    await assertRawPublicCatalog(raw, descriptor.purposeCoreId);
  }
});

it("holds raw catalog reads for a disposable marker matching a fixture-signed core", async () => {
  const material = await signingMaterial();
  const keyId = "c341-test-worker-catalog";
  const core = { scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", publicationAllowed: false,
    cancellationNavigationAllowed: false };
  const purposeCoreId = c341PurposeCoreId(core);
  const descriptor = await signCatalogEnvelope({ core, purposeCoreId }, {
    keyId, privateKeyPkcs8: material.appPrivateKeyPkcs8,
  });
  expect(await verifyCatalogEnvelopeSignature(descriptor, { pinnedKeys: { [keyId]: material.appPublicKeySpki } }))
    .toMatchObject({ valid: true });
  const raw = await compileRawCatalog(purposeCoreId);
  await assertRawPublicCatalog(raw, descriptor.purposeCoreId);
});

it.each(["after notice", "after claim", "during original send"])(
  "opens one finite C341 Worker authority after authenticated Window Zero, %s", async issuanceTiming => {
  const material = await signingMaterial(), core = "b".repeat(64);
  const marked = await compileMarkedFixture(core, material.appPublicKeySpki);
  const rootAt = "2027-01-11T14:00:00.000Z", firstDaily = "2027-01-12T14:30:30.000Z";
  const sourceBasis = { ...A6_C341_SOURCE_HISTORY, purposeCoreId: core }, capacity = a6C341FiniteCapacity(sourceBasis);
  const starts = Array.from({ length: 8 }, (_, index) => new Date(Date.parse(rootAt) + index * 86400000).toISOString());
  const [draft] = finitePilotWindowsForTest({ starts, baselineLines: sourceBasis.starts,
    baselineStarts: sourceBasis.starts, baselineSha256: sourceBasis.ledgerSha256 });
  Object.assign(draft, { schemaVersion: 15, approvalDecision: A6_C341_FINITE_PILOT_DECISION, sourceBasis,
    baselineLines: sourceBasis.starts, baselineStarts: sourceBasis.starts, baselineSha256: sourceBasis.ledgerSha256,
    operatingCeilingBefore: capacity.operatingCeiling, operatingCeiling: sourceBasis.starts + 56,
    globalCeiling: capacity.globalCeiling, sourceRecordSha256: sourceBasis.recordSha256,
    capacityPolicySha256: hashCatalogValueSync(capacity) });
  draft.transportPolicySha256 = prospectiveWindowPolicySha256(draft);
  const windows = a6FinitePilotProgrammeWindows(draft);
  const allocation = { ...finiteProgrammeAllocationForTest(windows), capacity, globalCeiling: capacity.globalCeiling,
    ledgerPrefixRecords: sourceBasis.starts, ledgerPrefixStarts: sourceBasis.starts, globalConsumedStarts: sourceBasis.starts,
    ledgerPrefixSha256: sourceBasis.ledgerSha256, choiceARemainingStarts: capacity.globalCeiling - sourceBasis.starts
      - capacity.programmeStarts - capacity.reserveStarts };
  const manifest = JSON.parse(readFileSync(new URL("../../../catalog/option-b-pilot-manifest-two-record.json", import.meta.url), "utf8"));
  const issuer = await fixedProgrammePolicyForTest({ records: windows, allocation, sourceGroups: manifest.sourceGroups });
  const { policy } = issuer;
  const unsigned = await issuer.request(new Date(firstDaily));
  const scopedCohort = manifest.sourceGroups.flatMap(group => group.recordIds).sort(), scopeHash = hashCatalogValueSync(scopedCohort);
  const assignment = { assignmentIdentity: hashCatalogValueSync([unsigned.authorityId, 1, policy.selectionHash, scopeHash]),
    authorityId: unsigned.authorityId, authorityEpoch: 1, cohort: scopedCohort, cohortHash: scopeHash, denominator: 341,
    owner: policy.standingPolicy.ownerPrincipalId, selectionHash: policy.selectionHash, timeZone: "America/New_York",
    windowStart: windows[1].programme.windows[1].civilDate, windowEnd: windows.at(-1).programme.windows.at(-1).civilDate,
    inventoryBinding: { recordInventory: CURRENT_REWARDS_RECORD_INVENTORY, authorityId: unsigned.authorityId,
      authorityEpoch: 1, selectionHash: policy.selectionHash, cohortHash: scopeHash,
      manifestDigest: policy.manifestDigest, appSnapshotCommit: policy.appSnapshotCommit,
      genesisPolicyHash: await a6IssuancePolicyHash(policy), programmeRootSha256: hashCatalogValueSync(windows[0]) } };
  const purpose = { purposeCoreId: core, descriptorSha256: "9".repeat(64), assignmentIdentity: assignment.assignmentIdentity,
    lifecycleId: a6AuthorityLifecycleId(policy), mode: "ACTIVE", bootstrapFrom: windows[0].effectiveFrom,
    bootstrapUntil: windows[0].expiresAt, recoveryUntil: "2027-01-18T18:00:00.000Z",
    revokeFrom: windows[0].effectiveFrom, revokeUntil: "2027-01-18T18:00:00.000Z",
    days: windows.slice(1).map(window => ({ date: window.effectiveFrom.slice(0, 10), from: window.effectiveFrom,
      monitorFrom: window.effectiveFrom.slice(0, 10) + "T14:30:00.000Z", until: window.expiresAt })) };
  const livenessToken = "l".repeat(48), statusToken = "s".repeat(48);
  let mutationClock = null, onGenesisInsert = null;
  let afterClaim = null;
  const db = d1({ marked: true, sqlNow: () => mutationClock ?? new Date(), beforeRun(sql) {
    if (sql.startsWith("INSERT OR IGNORE INTO a6_authority_issuances")) onGenesisInsert?.();
  }, async afterRun(sql) {
    if (sql.startsWith("UPDATE catalog_control_scoped_occurrence_outbox SET status = 'claimed'")) await afterClaim?.();
  } });
  const bindings = makeEnv(material, policy, { ...BINDING_ENV, DB: db,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: material.appPrivateKeyPkcs8,
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: policy.appSnapshotCommit,
    CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: policy.releaseBindingReceiptCanonicalHash,
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://discord.com/api/webhooks/123456789012345678/example",
    CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256: JSON.stringify(purpose),
    CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(assignment), CATALOG_CONTROL_SCOPED_REPORT_TOKEN: TOKEN,
    CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: livenessToken, [A6_SCOPED_CAPTURE_RELEASE_BINDING]: a6ScopedCaptureReleasePin(policy),
    CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *,30 14 * * *",
    CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "email", CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "disposable-absent-notice" });
  const route = async (routePath, token, body, extras = {}, dispatch = marked.handleCatalogControlRoute) => {
    const req = new Request("https://fixture.invalid" + routePath, { method: body === undefined ? "GET" : "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    const response = await dispatch({ request: req, url: new URL(req.url), env: { ...bindings, ...extras } });
    return { status: response.status, value: await response.json() };
  };
  const witness = () => route(A6_WITNESS_PATH + "?challenge=" + "3".repeat(64), statusToken);
  const rows = () => db.database.prepare("SELECT COUNT(*) AS n FROM a6_authority_issuances").get().n;
  const issue = extras => route(A6_AUTHORITY_PATH, AUTH_TOKEN, unsigned, extras);
  const outbox = () => db.database.prepare(
    "SELECT * FROM catalog_control_scoped_occurrence_outbox WHERE assignment_identity = ?",
  ).all(assignment.assignmentIdentity);
  const requests = [];
  let issuedDuringNotice = null;
  const tick = async (cron, at, overrides = {}, onSend = null) => {
    const scheduledTime = Date.parse(at);
    return marked.runCatalogControlScheduled({ cron, scheduledTime }, { ...bindings, ...overrides }, {
      monitorCatalogControl: () => { throw Error("generic monitor ran"); },
      publishLatestPublicCatalog: () => { throw Error("publication ran"); },
      workerLog: vi.fn(),
      dispatchScopedOccurrenceNotices: (env, options) => marked.dispatchScopedOccurrenceNotices(env, { ...options,
        fetchImpl: async (url, init) => {
          requests.push({ url, method: init.method, key: init.headers["Idempotency-Key"] });
          await onSend?.();
          return Response.json({ id: "disposable-first-day-notice" });
        } }),
    });
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2027-01-11T14:31:00.000Z"));
    const absent = await witness();
    expect(absent).toMatchObject({ status: 503, value: { authorityState: "ABSENT", decision: "HOLD" } });
    expect((await issue()).status).not.toBe(201);
    const bootstrap = await testCaptureLivenessReport({ policy, policyHash: assignment.inventoryBinding.genesisPolicyHash,
      sourceGroups: manifest.sourceGroups, attemptId: "c341-window-zero-genuine", completedAt: "2027-01-11T14:30:00.000Z",
      judge: { credentialId: policy.roleKeys.judge.credentialId, privateKey: issuer.judge.privateKey } });
    const ready = await route("/api/admin/catalog-control/capture-liveness", livenessToken, bootstrap);
    expect(ready.status, JSON.stringify(ready.value)).toBe(201);
    expect((await issue()).status).toBe(409);
    expect((await witness()).value.authorityState).toBe("ABSENT");
    await tick("30 14 * * *", "2027-01-11T14:30:00.000Z");
    expect(outbox()).toEqual([]);
    vi.setSystemTime(new Date("2027-01-13T14:31:00.000Z"));
    expect((await issue()).status).not.toBe(201);
    vi.setSystemTime(new Date(firstDaily));
    const changed = { ...assignment, inventoryBinding: { ...assignment.inventoryBinding, programmeRootSha256: "c".repeat(64) } };
    expect((await issue({ CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(changed) })).status).toBe(409);
    expect((await route(A6_AUTHORITY_PATH, AUTH_TOKEN, unsigned, {}, handleCatalogControlRoute)).status).toBe(409);
    db.database.prepare("INSERT INTO a6_active_authorities VALUES (?, ?, ?, ?)").run(unsigned.authorityId, 1, unsigned.validUntil, 1);
    expect((await issue()).status).toBe(409);
    db.database.prepare("DELETE FROM a6_active_authorities WHERE authority_id = ?").run(unsigned.authorityId);
    onGenesisInsert = () => { mutationClock = new Date(unsigned.validUntil); };
    expect((await issue()).status).toBe(409);
    expect(rows()).toBe(0);
    mutationClock = null;
    db.database.exec("SAVEPOINT liveness_race_test");
    onGenesisInsert = () => db.database.prepare(
      "INSERT INTO catalog_control_capture_liveness SELECT 'later-failure',scope,policy_hash,release_binding_hash,'FAILED',?,?,payload_sha256,payload_json"
      + " FROM catalog_control_capture_liveness WHERE attempt_id=?"
    ).run("2027-01-11T14:30:30.000Z", "2027-01-11T14:31:00.000Z", bootstrap.attemptId);
    expect((await issue()).status).toBe(409);
    expect(rows()).toBe(0);
    db.database.exec("ROLLBACK TO liveness_race_test; RELEASE liveness_race_test");
    db.database.exec("SAVEPOINT liveness_row_change");
    onGenesisInsert = () => {
      db.database.exec("DROP TRIGGER catalog_control_capture_liveness_no_update");
      db.database.prepare("UPDATE catalog_control_capture_liveness SET payload_json = payload_json || ' ' WHERE attempt_id = ?")
        .run(bootstrap.attemptId);
    };
    expect((await issue()).status).toBe(409);
    expect(rows()).toBe(0);
    db.database.exec("ROLLBACK TO liveness_row_change; RELEASE liveness_row_change");
    onGenesisInsert = null;
    const morning = "2027-01-12T14:30:00.000Z";
    await tick("30 13 * * *", "2027-01-12T13:30:00.000Z");
    await tick("17 * * * *", "2027-01-12T14:17:00.000Z");
    expect(outbox()).toEqual([]);
    await tick("30 14 * * *", morning, { CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(changed) });
    expect(outbox()).toEqual([]);
    if (issuanceTiming === "after claim") afterClaim = async () => {
      afterClaim = null;
      issuedDuringNotice = await issue();
    };
    const scheduled = await tick("30 14 * * *", morning, {}, async () => {
      expect(outbox()).toMatchObject([{ occurrence: "daily:2027-01-12", status: "claimed" }]);
      if (issuanceTiming === "during original send") issuedDuringNotice = await issue();
    });
    expect(scheduled.scopedOccurrence).toMatchObject({ checked: true,
      notices: { dispatched: [{ status: "sent", attempted: 1 }], owed: 0 } });
    expect(outbox()).toMatchObject([{ occurrence: "daily:2027-01-12", status: "sent", provider_id: "disposable-first-day-notice",
      message: expect.stringContaining("Check the signed Worker authority and Window Zero capture status") }]);
    expect(requests).toEqual([{ url: "https://api.resend.com/emails", method: "POST", key: outbox()[0].idempotency_key }]);
    await tick("30 14 * * *", morning);
    expect(requests).toHaveLength(1);
    const issued = issuedDuringNotice ?? await issue();
    expect(issued.status, JSON.stringify(issued.value)).toBe(201);
    expect(rows()).toBe(1);
    const active = await witness();
    expect(active).toMatchObject({ status: 503, value: { runtimeVersion: absent.value.runtimeVersion,
      authorityState: "ACTIVE", authority: { authorityId: unsigned.authorityId, authorityEpoch: 1,
        unsignedAuthorityHash: await a6UnsignedAuthorityHash(issued.value.authority) }, floor: { sequence: 0 }, decision: "HOLD" } });
    const authorityHash = await a6UnsignedAuthorityHash(issued.value.authority), occurrence = "daily:2027-01-12";
    const { genesisPolicyHash: _policyHash, programmeRootSha256: _programmeHash, ...inventory } = assignment.inventoryBinding;
    const body = report({ assignmentIdentity: assignment.assignmentIdentity,
      authority: { id: unsigned.authorityId, epoch: 1, cohortHash: scopeHash },
      cohort: scopedCohort, denominator: 341, occurrence, owner: assignment.owner, selectionHash: policy.selectionHash,
      inventoryBinding: { ...inventory, authorityHash },
      authorityEvidence: { admissionCanonicalHash: authorityHash, executionCanonicalHash: authorityHash,
        executionBytesHash: "7".repeat(64), occurrence, claimToken: "disposable-genesis-claim", owner: assignment.owner,
        ownerEpoch: 1, selectionHash: policy.selectionHash, authorityEpoch: 1, cohortHash: scopeHash, attemptId: "test-genesis-report" },
      outcomes: scopedCohort.map(recordId => ({ recordId, status: "eligible", reasons: ["qualified"], evidenceHash: "e".repeat(64) })) });
    const reportPath = "/api/admin/catalog-control/scoped-occurrence-report";
    expect((await route(reportPath, TOKEN, { ...body, inventoryBinding: assignment.inventoryBinding })).status).not.toBe(201);
    const reported = await route(reportPath, TOKEN, body);
    expect(reported.status, JSON.stringify(reported.value)).toBe(201);
    const status = await route("/api/admin/catalog-control/scoped-occurrence-status?occurrence=" + occurrence, TOKEN);
    expect(status).toMatchObject({ status: 200, value: { report: { status: "COMPLETED", payload_json: JSON.stringify(body) } } });
    vi.setSystemTime(new Date("2027-01-12T15:15:00.000Z"));
    expect(await issue({ CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "" })).toEqual(issued);
    db.database.exec("SAVEPOINT bad_genesis_signature");
    const corrupted = structuredClone(issued.value.authority);
    const originalSignature = corrupted.signature.value;
    corrupted.signature.value = (originalSignature.startsWith("A") ? "B" : "A") + originalSignature.slice(1);
    db.database.prepare("UPDATE a6_authority_issuances SET signed_authority_json = ?").run(JSON.stringify(corrupted));
    expect((await issue({ CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "" })).status).not.toBe(201);
    db.database.exec("ROLLBACK TO bad_genesis_signature; RELEASE bad_genesis_signature");
    const prior = { authorityId: unsigned.authorityId, authorityEpoch: 1, unsignedAuthorityHash: authorityHash };
    const successorAuthority = await issuer.request(new Date(), 2, authorityHash);
    const control = await buildA6AuthorityControlRequest({ policy, authority: issued.value.authority, action: "SUPERSEDE",
      successorAuthority, floor: { sequence: 0, controlHash: null, active: prior }, now: new Date(),
      pinnedKeys: { [policy.roles.appSignerKeyId]: material.appPublicKeySpki } });
    const replaced = await route("/api/admin/catalog-control/a6-authority-control", CONTROL_TOKEN, { control, successorAuthority });
    expect(replaced.status, JSON.stringify(replaced.value)).toBe(201);
    expect(await issue({ CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "" })).toEqual(issued);
    expect(rows()).toBe(1);
  } finally {
    vi.useRealTimers();
    db.database.close();
  }
});

it("uses one marked Worker, real issuance and SUPERSEDE for durable current and prior-day reports", async () => {
  const material = await signingMaterial();
  const core = "b".repeat(64), marked = await compileMarkedFixture(core, material.appPublicKeySpki);
  const db = d1({ marked: true });
  const bootstrapAt = "2026-01-11T14:31:00.000Z";
  const observeAt = "2026-01-12T14:31:00.000Z";
  const retainedAt = "2026-01-13T15:45:00.000Z";
  const manifest = JSON.parse(readFileSync(new URL("../../../catalog/option-b-pilot-manifest-two-record.json", import.meta.url), "utf8"));
  const policy = await makeTwoCardPolicy(material, { now: new Date(observeAt), owner: "c341-owner" });
  const sourceGroupsHash = hashCatalogValueSync(manifest.sourceGroups);
  policy.sourceGroupsHash = policy.allocation.sourceGroupsHash = sourceGroupsHash;
  for (const key of Object.values(policy.roleKeys)) {
    key.validFrom = "2026-01-10T14:00:00.000Z";
    key.validUntil = "2026-01-19T18:00:00.000Z";
  }
  policy.standingPolicy = await signTestStandingPolicy(policy, { now: new Date(bootstrapAt), owner: "c341-owner",
    windowStart: "2026-01-11T14:00:00.000Z", windowEnd: "2026-01-18T18:00:00.000Z" });
  const genesis = await makeAuthority(material, policy, new Date(bootstrapAt));
  const twoRecords = manifest.sourceGroups.flatMap(group => group.recordIds).sort();
  const groupHash = hashCatalogValueSync(twoRecords);
  const assignment = hashCatalogValueSync([genesis.authorityId, genesis.authorityEpoch, policy.selectionHash, groupHash]);
  const bootstrapHash = await a6UnsignedAuthorityHash(genesis);
  const inventory = { recordInventory: CURRENT_REWARDS_RECORD_INVENTORY, selectionHash: policy.selectionHash,
    cohortHash: groupHash, manifestDigest: policy.manifestDigest, appSnapshotCommit: policy.appSnapshotCommit };
  const config = { assignmentIdentity: assignment, authorityId: genesis.authorityId, authorityEpoch: 1,
    cohort: twoRecords, cohortHash: groupHash, denominator: 341, owner: "c341-owner", selectionHash: policy.selectionHash,
    inventoryBinding: { ...inventory, authorityId: genesis.authorityId, authorityEpoch: 1, authorityHash: bootstrapHash },
    timeZone: "America/New_York", windowStart: "2026-01-12", windowEnd: "2026-01-18" };
  const purpose = { purposeCoreId: core, descriptorSha256: "9".repeat(64), assignmentIdentity: assignment,
    lifecycleId: genesis.lifecycleId, mode: "ACTIVE", bootstrapFrom: "2026-01-11T14:00:00.000Z",
    bootstrapUntil: "2026-01-11T16:00:00.000Z", recoveryUntil: "2026-01-18T18:00:00.000Z",
    revokeFrom: "2026-01-11T14:00:00.000Z", revokeUntil: "2026-01-18T18:00:00.000Z",
    days: Array.from({ length: 7 }, (_, index) => {
      const date = "2026-01-" + (12 + index);
      return { date, from: date + "T14:00:00.000Z", monitorFrom: date + "T14:30:00.000Z", until: date + "T16:00:00.000Z" };
    }) };
  const livenessToken = "l".repeat(48);
  const bindings = makeEnv(material, policy, { ...BINDING_ENV, DB: db,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: material.appPrivateKeyPkcs8,
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: policy.appSnapshotCommit,
    CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: policy.releaseBindingReceiptCanonicalHash,
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://discord.com/api/webhooks/123456789012345678/example",
    CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256: JSON.stringify(purpose),
    CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(config), CATALOG_CONTROL_SCOPED_REPORT_TOKEN: TOKEN,
    CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: livenessToken,
    CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "30 13 * * *,30 14 * * *",
    CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL: "email", CATALOG_CONTROL_SCOPED_RESEND_API_KEY: "disposable-marked-worker",
    [A6_SCOPED_CAPTURE_RELEASE_BINDING]: a6ScopedCaptureReleasePin(policy) });
  const route = async (routePath, token, body) => {
    const request = new Request("https://fixture.invalid/api/admin/catalog-control/" + routePath,
      { method: body === undefined ? "GET" : "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const response = await marked.handleCatalogControlRoute({ request, url: new URL(request.url), env: bindings });
    return { status: response.status, value: await response.json() };
  };
  const postLiveness = async (attemptId) => {
    const body = await testCaptureLivenessReport({ policy, policyHash: await a6IssuancePolicyHash(policy), sourceGroups: manifest.sourceGroups,
      attemptId, completedAt: new Date(Date.now() - 60_000).toISOString(),
      judge: { credentialId: policy.roleKeys.judge.credentialId, privateKey: KeyObject.from(material.judge.privateKey) } });
    const posted = await route("capture-liveness", livenessToken, body);
    expect(posted.status, JSON.stringify(posted.value)).toBe(201);
  };
  const noticeFetches = [];
  const tickAt = async (cron, at, scheduledAt = at, extra = {}) => {
    vi.setSystemTime(new Date(at));
    return marked.runCatalogControlScheduled({ cron, scheduledTime: Date.parse(scheduledAt) }, { ...bindings, ...extra }, {
      monitorCatalogControl: () => { throw Error("generic monitor ran in the marked Worker"); },
      publishLatestPublicCatalog: () => { throw Error("public publication ran in the marked Worker"); },
      workerLog: vi.fn(),
      dispatchScopedOccurrenceNotices: (env, options) => marked.dispatchScopedOccurrenceNotices(env, { ...options, limit: 1,
        fetchImpl: async (url, init) => {
          noticeFetches.push({ url, method: init.method, key: init.headers["Idempotency-Key"] });
          return Response.json({ id: "disposable-notice-" + noticeFetches.length });
        } }),
    });
  };
  const pins = { [policy.roles.appSignerKeyId]: material.appPublicKeySpki };
  const supersede = async (authority, previous = null) => {
    const predecessor = { authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch,
      unsignedAuthorityHash: await a6UnsignedAuthorityHash(authority) };
    const successorAuthority = await makeAuthority(material, policy, new Date(),
      { authorityEpoch: predecessor.authorityEpoch + 1, supersedes: predecessor });
    const control = await buildA6AuthorityControlRequest({ policy, authority, action: "SUPERSEDE", successorAuthority,
      floor: { sequence: previous?.sequence ?? 0, controlHash: previous ? await a6AuthorityControlHash(previous) : null,
        active: predecessor }, now: new Date(), pinnedKeys: pins });
    const result = await route("a6-authority-control", CONTROL_TOKEN, { control, successorAuthority });
    expect(result.status, JSON.stringify(result.value)).toBe(201);
    return result.value;
  };
  const bodyFor = async (authority, date) => {
    const { authorityId, authorityEpoch } = authority;
    const dayAssignment = hashCatalogValueSync([authorityId, authorityEpoch, config.selectionHash, groupHash]);
    const hash = await a6UnsignedAuthorityHash(authority), occurrence = "daily:" + date;
    return report({ assignmentIdentity: dayAssignment, authority: { id: authorityId, epoch: authorityEpoch, cohortHash: groupHash },
      cohort: twoRecords, denominator: 341, occurrence, owner: config.owner, selectionHash: config.selectionHash,
      inventoryBinding: { ...inventory, authorityId, authorityEpoch, authorityHash: hash },
      authorityEvidence: { admissionCanonicalHash: hash, executionCanonicalHash: hash, executionBytesHash: "7".repeat(64),
        occurrence, claimToken: "disposable-claim-" + authorityEpoch, owner: config.owner, ownerEpoch: 1,
        selectionHash: config.selectionHash, authorityEpoch, cohortHash: groupHash, attemptId: "test-scoped-" + authorityEpoch },
      outcomes: twoRecords.map(recordId => ({ recordId, status: "eligible", reasons: ["qualified"], evidenceHash: "e".repeat(64) })) });
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date(bootstrapAt));
    await postLiveness("test-c341-bootstrap");
    const issued = await route("a6-authority", AUTH_TOKEN, genesis);
    expect(issued.status, JSON.stringify(issued.value)).toBe(201);
    vi.setSystemTime(new Date(observeAt));
    const first = await supersede(issued.value.authority);
    await postLiveness("test-c341-first");
    const previousBody = await bodyFor(first.successorAuthority, "2026-01-12");
    const written = await route("scoped-occurrence-report", TOKEN, previousBody);
    expect(written.status, JSON.stringify(written.value)).toBe(201);
    const early = await tickAt("30 13 * * *", "2026-01-13T13:30:00.000Z");
    expect(early.scopedOccurrence.checked).toBe(false);
    expect(noticeFetches).toHaveLength(0);
    const tick = await tickAt("30 14 * * *", "2026-01-13T14:30:00.000Z");
    expect(tick.scopedOccurrence).toMatchObject({ checked: true,
      observations: [{ occurrence: "daily:2026-01-13", inserted: true }],
      notices: { dispatched: [{ occurrence: "daily:2026-01-13", status: "sent" }] } });
    expect(noticeFetches).toHaveLength(1);
    await tickAt("17 * * * *", "2026-01-13T15:17:00.000Z");
    expect(noticeFetches).toHaveLength(1);
    vi.setSystemTime(new Date(retainedAt));
    const next = await supersede(first.successorAuthority, first.control);
    const stale = await route("scoped-occurrence-report", TOKEN, await bodyFor(first.successorAuthority, "2026-01-13"));
    expect(stale.status).toBe(400);
    const nextBody = await bodyFor(next.successorAuthority, "2026-01-13");
    vi.setSystemTime(new Date("2026-01-13T15:55:00.000Z"));
    const nextPosted = await route("scoped-occurrence-report", TOKEN, nextBody);
    expect(nextPosted.status, JSON.stringify(nextPosted.value)).toBe(201);
    await postLiveness("test-c341-retained");
    const current = "daily:2026-01-13", older = "daily:2026-01-12";
    db.database.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents (assignment_identity, occurrence, status, first_observed_at, last_observed_at) VALUES (?, ?, 'LATE_COMPLETED', ?, ?)")
      .run(assignment, older, observeAt, observeAt);
    db.database.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) VALUES (?, ?, ?, ?)")
      .run(assignment, older, "SCOPED OCCURRENCE MISSING: " + older, observeAt);
    const unknown = db.database.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status = ?, provider_id = ? WHERE occurrence = ?");
    unknown.run("unknown", null, current);
    const withheld = await tickAt("17 * * * *", "2026-01-13T16:17:00.000Z");
    expect(withheld.scopedOccurrence.notices.resolutions).toEqual([{ occurrence: current,
      state: "C341_RECOVERY_STATUS_REQUIRED", notified: false, needsAttention: true }]);
    expect(noticeFetches).toHaveLength(1);
    unknown.run("sent", "disposable-notice-1", current);
    const delayed = await tickAt("17 * * * *", "2026-01-13T16:22:00.000Z", "2026-01-13T16:17:00.000Z");
    expect(delayed.scopedOccurrence.notices.resolutions).toMatchObject([{ occurrence: current, state: "C341_RECOVERY_HELD" }]);
    expect(noticeFetches).toHaveLength(1);
    const recovered = await tickAt("17 * * * *", "2026-01-13T16:17:00.000Z");
    expect(recovered.scopedOccurrence.notices).toMatchObject({ dispatched: [], reconciled: [],
      resolutions: [{ occurrence: current, state: "FOLLOW_UP", notified: true, closed: true }] });
    expect(noticeFetches.map(row => row.method)).toEqual(["POST", "POST"]);
    expect(new Set(noticeFetches.map(row => row.key)).size).toBe(2);
    const duplicate = await tickAt("17 * * * *", "2026-01-13T16:17:01.000Z", "2026-01-13T16:17:00.000Z");
    expect(duplicate.scopedOccurrence.notices.resolutions).toEqual([]);
    expect(noticeFetches).toHaveLength(2);
    const resolvedRows = db.database.prepare("SELECT occurrence, notice_state, notified_at FROM catalog_control_scoped_occurrence_resolutions").all();
    expect(resolvedRows).toEqual([{ occurrence: current, notice_state: "FOLLOW_UP", notified_at: "2026-01-13T16:17:00.000Z" }]);
    const previousPath = "scoped-occurrence-status?occurrence=daily:2026-01-12";
    const previous = await route(previousPath, TOKEN);
    expect(previous).toMatchObject({ status: 200, value: { report: { status: "COMPLETED", payload_json: JSON.stringify(previousBody) } } });
    expect(Object.keys(previous.value.report).sort()).toEqual(["occurrence", "payload_json", "received_at", "status"]);
    db.database.exec("UPDATE catalog_control_scoped_occurrence_reports SET authority_epoch = 3 WHERE occurrence = 'daily:2026-01-12'");
    expect(await route(previousPath, TOKEN)).toEqual({ status: 503, value: { error: "c341_scoped_report_storage_mismatch" } });
    db.database.exec("UPDATE catalog_control_scoped_occurrence_reports SET authority_epoch = 2 WHERE occurrence = 'daily:2026-01-12'");
    expect(await route(previousPath, TOKEN)).toEqual(previous);
    const after = await route("scoped-occurrence-status?occurrence=daily:2026-01-13", TOKEN);
    expect(after).toMatchObject({ status: 200, value: { incident: { status: "LATE_COMPLETED" },
      report: { status: "COMPLETED", payload_json: JSON.stringify(nextBody) } } });
    const thirdAt = "2026-01-14T14:30:00.000Z", combinedDate = "daily:2026-01-14";
    vi.setSystemTime(new Date(thirdAt));
    expect(await marked.monitorScopedOccurrences(bindings, { now: new Date(thirdAt) })).toMatchObject({
      checked: true, observations: [{ occurrence: combinedDate, inserted: true }],
    });
    expect(noticeFetches).toHaveLength(2);
    vi.setSystemTime(new Date("2026-01-14T14:31:00.000Z"));
    const third = await supersede(next.successorAuthority, next.control);
    expect((await route("scoped-occurrence-report", TOKEN, await bodyFor(third.successorAuthority, "2026-01-14"))).status).toBe(201);
    const combined = await tickAt("17 * * * *", "2026-01-14T15:17:00.000Z");
    expect(combined.scopedOccurrence.notices).toMatchObject({ dispatched: [], reconciled: [],
      resolutions: [{ occurrence: combinedDate, state: "SUPERSEDED", notified: true, closed: true }] });
    expect(noticeFetches.map(row => row.method)).toEqual(["POST", "POST", "POST"]);
    const authority = third.successorAuthority;
    const revoked = await buildA6AuthorityControlRequest({ policy, authority, action: "REVOKE",
      floor: { sequence: third.control.sequence, controlHash: await a6AuthorityControlHash(third.control),
        active: { authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch,
          unsignedAuthorityHash: await a6UnsignedAuthorityHash(authority) } }, now: new Date(), pinnedKeys: pins });
    const revocation = await route("a6-authority-control", CONTROL_TOKEN, { control: revoked, successorAuthority: null });
    expect(revocation.status, JSON.stringify(revocation.value)).toBe(201);
    const revokedTick = await tickAt("17 * * * *", "2026-01-14T16:17:00.000Z");
    expect(revokedTick.scopedOccurrence.notices).toMatchObject({ ok: false, error: "c341_notice_held" });
    expect(noticeFetches).toHaveLength(3);
    const reportRows = db.database.prepare("SELECT assignment_identity, authority_epoch FROM catalog_control_scoped_occurrence_reports ORDER BY occurrence").all();
    expect(reportRows).toEqual([2, 3, 4].map(epoch => ({ assignment_identity: assignment, authority_epoch: epoch })));
  } finally {
    vi.useRealTimers();
    db.database.close();
  }
}, 15_000);

// The D1 facade executes the migration SQL against node:sqlite and wraps every
// route batch in BEGIN IMMEDIATE/COMMIT, including an injected statement fault.
describe("scoped occurrence Worker/D1 boundary", () => {
  it("authenticates an assignment-keyed exact-ten report and retains outcomes, reasons, and evidence", async () => {
    const db = d1();
    expect((await dispatch(db, report())).status).toBe(201);
    expect((await dispatch(db, report({ status: "FULL" }))).status).toBe(400);
    expect((await dispatch(db, report({ assignmentIdentity: "0".repeat(64) }))).status).toBe(400);
    expect((await dispatch(db, report({ outcomes: report().outcomes.slice(0, 9) }))).status).toBe(400);
    expect((await dispatch(db, report({ outcomes: report().outcomes.map((row) => ({ ...row, evidenceHash: "bad" })) }))).status).toBe(400);
    expect((await dispatch(db, report(), { token: "wrong".repeat(12) })).status).toBe(401);
    const stored = db.database.prepare("SELECT assignment_identity, status, payload_json FROM catalog_control_scoped_occurrence_reports").get();
    expect(stored.assignment_identity).toBe(assignmentIdentity);
    expect(stored.status).toBe("COMPLETED");
    expect(JSON.parse(stored.payload_json).outcomes).toEqual(report().outcomes);
  });

  it("atomically retains every incident with one durable outbox message and resolves report-monitor races", async () => {
    const db = d1(), local0930 = new Date("2026-03-08T13:30:00.000Z");
    const responses = await Promise.all([monitorScopedOccurrences(env(db), { now: local0930 }), monitorScopedOccurrences(env(db), { now: local0930 }), dispatch(db, report())]);
    expect(responses[2].status).toBe(201);
    const rows = db.database.prepare("SELECT i.occurrence, i.status, o.assignment_identity AS outbox_identity FROM catalog_control_scoped_occurrence_incidents i LEFT JOIN catalog_control_scoped_occurrence_outbox o ON o.assignment_identity = i.assignment_identity AND o.occurrence = i.occurrence WHERE i.assignment_identity = ? ORDER BY i.occurrence").all(assignmentIdentity);
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ occurrence: "daily:2026-03-07", status: "MISSING", outbox_identity: assignmentIdentity })]));
    expect(rows.every((row) => row.outbox_identity === assignmentIdentity)).toBe(true);
    const completedIncident = rows.find((row) => row.occurrence === "daily:2026-03-08");
    expect(completedIncident === undefined || completedIncident.status === "LATE_COMPLETED").toBe(true);
    expect(db.batches()).toBeGreaterThanOrEqual(3);
  });

  it("does not downgrade a completed report and rejects a conflicting replay", async () => {
    const db = d1();
    await dispatch(db, report());
    const incomplete = report({ delivery: { status: "failed" } });
    expect((await dispatch(db, incomplete)).status).toBe(409);
    expect(db.database.prepare("SELECT status FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ?").get(assignmentIdentity).status).toBe("COMPLETED");
  });

  it("rolls back the actual SQL batch when outbox persistence faults, with no silent incident", async () => {
    const db = d1({ failAt: 1 });
    await expect(monitorScopedOccurrences(env(db), { now: new Date("2026-03-08T13:30:00.000Z") })).resolves.toMatchObject({ ok: false, error: "scoped_occurrence_atomic_persistence_failed" });
    expect(db.database.prepare("SELECT COUNT(*) AS count FROM catalog_control_scoped_occurrence_incidents").get().count).toBe(0);
    expect(db.database.prepare("SELECT COUNT(*) AS count FROM catalog_control_scoped_occurrence_outbox").get().count).toBe(0);
  });

  it("observes the same local 09:30 boundary during winter standard time", async () => {
    const db = d1(), winter = { ...standing, windowStart: "2026-11-08", windowEnd: "2026-11-08" };
    await expect(monitorScopedOccurrences(env(db, { CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(winter) }), { now: new Date("2026-11-08T14:30:00.000Z") })).resolves.toMatchObject({ ok: true, checked: true });
    expect(db.database.prepare("SELECT occurrence FROM catalog_control_scoped_occurrence_incidents").get()).toMatchObject({ occurrence: "daily:2026-11-08" });
  });

  it("calls the monitor only through the configured existing scheduler tick and fails closed without a binding", async () => {
    const monitorScopedOccurrences = vi.fn(async () => ({ ok: true, checked: true }));
    const dependencies = { monitorCatalogControl: vi.fn(async () => ({ ok: true, pendingAlertCount: 0 })), monitorScopedOccurrences, purgeCatalogControlHistory: vi.fn(), purgeExpiredAuditLogs: vi.fn(), resolveAuditLogRetentionDays: vi.fn(), publishLatestPublicCatalog: vi.fn(), fetchWithTimeout: vi.fn(), workerLog: vi.fn() };
    await runCatalogControlScheduled({ cron: "30 13 * * *", scheduledTime: Date.parse("2026-03-08T13:30:00.000Z") }, env(d1()), dependencies);
    expect(monitorScopedOccurrences).toHaveBeenCalledWith(expect.any(Object), { now: new Date("2026-03-08T13:30:00.000Z") });
    await runCatalogControlScheduled({ cron: "17 * * * *" }, env(d1()), dependencies);
    expect(monitorScopedOccurrences).toHaveBeenCalledOnce();
    await expect(runCatalogControlScheduled({ cron: "30 13 * * *" }, env(d1(), { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: "" }), dependencies)).resolves.toMatchObject({ scopedOccurrence: null });
  });
});

// Both deadline crons fire every day of the year, so in each season exactly one of them is
// 09:30 America/New_York and the other is an hour off. These run the REAL monitor through the
// REAL scheduled handler at all four instants and pin what the off-season tick does: before
// the deadline it must not call the day missed, and after it it must not raise a second row.
describe("the two deadline ticks across both daylight-saving seasons", () => {
  const BOTH = "30 13 * * *,30 14 * * *";
  const tick = async (db, config, cron, at, dispatched) => runCatalogControlScheduled(
    { cron, scheduledTime: Date.parse(at) },
    env(db, { CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(config), CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: BOTH }),
    { monitorCatalogControl: vi.fn(async () => ({ ok: true, pendingAlertCount: 0 })), purgeCatalogControlHistory: vi.fn(), purgeExpiredAuditLogs: vi.fn(),
      resolveAuditLogRetentionDays: vi.fn(), publishLatestPublicCatalog: vi.fn(), fetchWithTimeout: vi.fn(), workerLog: vi.fn(),
      dispatchScopedOccurrenceNotices: vi.fn(async () => { dispatched.push(cron); return { ok: true, dispatched: [], reconciled: [], resolutions: [], owed: 0 }; }) });
  const incidents = (db) => db.database.prepare("SELECT occurrence, status FROM catalog_control_scoped_occurrence_incidents ORDER BY occurrence").all();
  const outboxRows = (db) => db.database.prepare("SELECT COUNT(*) AS n FROM catalog_control_scoped_occurrence_outbox").get().n;

  it("EST: 13:30Z is 08:30 local and defers; 14:30Z is 09:30 local and detects", async () => {
    const db = d1(), config = { ...standing, windowStart: "2026-01-15", windowEnd: "2026-01-16" }, dispatched = [];
    const early = await tick(db, config, "30 13 * * *", "2026-01-15T13:30:00.000Z", dispatched);
    // The scoped job ran (it is a bound tick) but the day is not yet due, so nothing was written.
    expect(early.scopedOccurrence).toMatchObject({ ok: true, checked: false, reason: "not_due" });
    expect(incidents(db)).toEqual([]);
    const deadline = await tick(db, config, "30 14 * * *", "2026-01-15T14:30:00.000Z", dispatched);
    expect(deadline.scopedOccurrence.observations).toEqual([{ occurrence: "daily:2026-01-15", missing: true, inserted: true }]);
    expect(incidents(db)).toEqual([{ occurrence: "daily:2026-01-15", status: "MISSING" }]);
    expect(outboxRows(db)).toBe(1);
    // Both ticks handed off to the dispatcher; the dispatcher, not the schedule, decides what is owed.
    expect(dispatched).toEqual(["30 13 * * *", "30 14 * * *"]);
  });

  it("EDT: 13:30Z is 09:30 local and detects; 14:30Z is 10:30 local and finds the work already done", async () => {
    const db = d1(), config = { ...standing, windowStart: "2026-07-15", windowEnd: "2026-07-16" }, dispatched = [];
    const deadline = await tick(db, config, "30 13 * * *", "2026-07-15T13:30:00.000Z", dispatched);
    expect(deadline.scopedOccurrence.observations).toEqual([{ occurrence: "daily:2026-07-15", missing: true, inserted: true }]);
    const late = await tick(db, config, "30 14 * * *", "2026-07-15T14:30:00.000Z", dispatched);
    // Same day, already observed: the row is idempotent and no second notice is owed.
    expect(late.scopedOccurrence.observations).toEqual([{ occurrence: "daily:2026-07-15", missing: true, inserted: false }]);
    expect(incidents(db)).toEqual([{ occurrence: "daily:2026-07-15", status: "MISSING" }]);
    expect(outboxRows(db)).toBe(1);
  });

  it("a catch-up that lands between the two ticks is not re-flagged by the later one", async () => {
    const db = d1(), config = { ...standing, windowStart: "2026-07-15", windowEnd: "2026-07-16" }, dispatched = [];
    await tick(db, config, "30 13 * * *", "2026-07-15T13:30:00.000Z", dispatched);
    expect(incidents(db)).toEqual([{ occurrence: "daily:2026-07-15", status: "MISSING" }]);
    // The Mac comes back at 10:00 local and reports the day complete.
    const body = report({ occurrence: "daily:2026-07-15" });
    expect((await dispatch(db, body, { env: { CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(config) } })).status).toBe(201);
    expect(incidents(db)).toEqual([{ occurrence: "daily:2026-07-15", status: "LATE_COMPLETED" }]);
    const late = await tick(db, config, "30 14 * * *", "2026-07-15T14:30:00.000Z", dispatched);
    expect(late.scopedOccurrence.observations).toEqual([{ occurrence: "daily:2026-07-15", missing: false, inserted: false }]);
    expect(incidents(db)).toEqual([{ occurrence: "daily:2026-07-15", status: "LATE_COMPLETED" }]);
    expect(outboxRows(db)).toBe(1);
  });

  it("a day that completed on time is never touched by either tick", async () => {
    const db = d1(), config = { ...standing, windowStart: "2026-01-15", windowEnd: "2026-01-16" }, dispatched = [];
    expect((await dispatch(db, report({ occurrence: "daily:2026-01-15" }), { env: { CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(config) } })).status).toBe(201);
    for (const [cron, at] of [["30 13 * * *", "2026-01-15T13:30:00.000Z"], ["30 14 * * *", "2026-01-15T14:30:00.000Z"]]) {
      await tick(db, config, cron, at, dispatched);
    }
    expect(incidents(db)).toEqual([]);
    expect(outboxRows(db)).toBe(0);
  });
});

describe("scoped occurrence reports are bound to one approved pilot scope's exact records", () => {
  const two = [...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds];
  const standingTwo = { ...standing, cohort: two };
  const reportFor = (records, overrides = {}) => report({ cohort: records,
    outcomes: records.map((recordId, index) => ({ recordId, status: "eligible", reasons: ["qualified"], evidenceHash: `${index}`.padStart(64, "a") })), ...overrides });
  it("accepts exactly the two-record scope under a two-record standing assignment", () => {
    expect(normalizeScopedOccurrenceReport(reportFor(two), standingTwo).ok).toBe(true);
  });
  it("refuses a missing, extra, duplicated, substituted or cross-scope cohort and outcomes", () => {
    expect(normalizeScopedOccurrenceReport(reportFor(two.slice(0, 1)), standingTwo).ok).toBe(false);
    expect(normalizeScopedOccurrenceReport(reportFor([...two, cohort[0]]), standingTwo).ok).toBe(false);
    expect(normalizeScopedOccurrenceReport(reportFor([two[0], two[0]]), standingTwo).ok).toBe(false);
    expect(normalizeScopedOccurrenceReport(reportFor([two[0], "rewards-card:t-mobile-visa"]), standingTwo).ok).toBe(false);
    expect(normalizeScopedOccurrenceReport(reportFor(cohort), standingTwo).ok).toBe(false);
    expect(normalizeScopedOccurrenceReport(reportFor(two), standing).ok).toBe(false);
    const swapped = reportFor(two); swapped.outcomes[1] = { ...swapped.outcomes[1], recordId: "rewards-card:t-mobile-visa" };
    expect(normalizeScopedOccurrenceReport(swapped, standingTwo).ok).toBe(false);
  });
  it("refuses a standing assignment whose cohort is not exactly an approved scope", async () => {
    const synthetic = { ...standing, cohort: Array.from({ length: 10 }, (_item, index) => `record-${index}`) };
    const db = d1();
    const response = await monitorScopedOccurrences({ ...env(db), CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(synthetic) }, { now: new Date("2026-03-08T15:00:00.000Z") });
    expect(response).toMatchObject({ ok: false, error: "scoped_occurrence_monitor_not_configured" });
  });
});

function currentFixture() {
  const cohort = [...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds];
  const cohortHash = hashCatalogValueSync([...cohort].sort()), authorityHash = "b".repeat(64);
  const current = { ...standing, cohort, cohortHash, denominator: 341, windowStart: "2026-03-08", windowEnd: "2026-03-08",
    assignmentIdentity: hashCatalogValueSync([standing.authorityId, standing.authorityEpoch, standing.selectionHash, cohortHash]) };
  current.inventoryBinding = { recordInventory: { ...CURRENT_REWARDS_RECORD_INVENTORY },
    manifestDigest: "c".repeat(64), appSnapshotCommit: "d".repeat(40), selectionHash: current.selectionHash,
    authorityId: current.authorityId, authorityEpoch: current.authorityEpoch, authorityHash, cohortHash };
  const payload = { ...report(), assignmentIdentity: current.assignmentIdentity, cohort, denominator: 341,
    inventoryBinding: structuredClone(current.inventoryBinding),
    authority: { id: current.authorityId, epoch: current.authorityEpoch, cohortHash },
    outcomes: cohort.map(recordId => ({ recordId, status: "eligible", reasons: [], evidenceHash: "e".repeat(64) })),
    authorityEvidence: { admissionCanonicalHash: authorityHash, executionCanonicalHash: authorityHash,
      executionBytesHash: "f".repeat(64), occurrence: "daily:2026-03-08", claimToken: "claim", owner: current.owner,
      ownerEpoch: 1, selectionHash: current.selectionHash, authorityEpoch: current.authorityEpoch, cohortHash, attemptId: "attempt" } };
  return { current, payload, options: { env: { CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(current) } } };
}
describe("current341 authenticated operator report association, no execution grant", () => {
  it("accepts exact341201 with strict bearer, and preserves status/monitor/conflict semantics", async () => {
    const { current, payload, options } = currentFixture(), db = d1();
    expect((await dispatch(db, payload, { ...options, token: "wrong".repeat(12) })).status).toBe(401);
    expect((await dispatch(db, payload, options)).status).toBe(201);
    const stored = db.database.prepare("SELECT status, payload_json FROM catalog_control_scoped_occurrence_reports").get();
    expect(stored.status).toBe("COMPLETED");
    expect(JSON.parse(stored.payload_json)).toEqual(payload);
    expect((await dispatch(db, { ...payload, delivery: { status: "failed" } }, options)).status).toBe(409);
    const currentEnv = env(db, options.env);
    expect(await monitorScopedOccurrences(currentEnv, { now: new Date("2026-03-08T13:30:00.000Z") })).toMatchObject({ ok: true });
    expect(db.database.prepare("SELECT COUNT(*) AS n FROM catalog_control_scoped_occurrence_incidents WHERE assignment_identity=? AND occurrence=?")
      .get(current.assignmentIdentity, payload.occurrence).n).toBe(0);
  });
  it.each(["recordInventory", "manifestDigest", "appSnapshotCommit", "selectionHash", "authorityId", "authorityEpoch", "authorityHash", "cohortHash"])(
    "rejects copied/mixed inventory association %s", async field => {
      const { payload, options } = currentFixture(), db = d1();
      if (field === "recordInventory") payload.inventoryBinding.recordInventory.recordDenominator = 339;
      else payload.inventoryBinding[field] = field === "authorityEpoch" ? 2 : field === "authorityId" ? "other-authority"
        : field === "appSnapshotCommit" ? "0".repeat(40) : "0".repeat(64);
      expect((await dispatch(db, payload, options)).status).toBe(400);
      expect(db.batches()).toBe(0);
    });
  it.each(["bare341", "descriptor-only", "unknown-field", "ten-cohort", "missing-evidence", "null-completed-attempt", "wrong-pair", "wrong-window", "outcome-duplicate", "unknown-config-field"])(
    "refuses incomplete or widened current report %s", async fault => {
      const { payload, options, current } = currentFixture(), db = d1();
      if (fault === "bare341") delete payload.inventoryBinding;
      if (fault === "descriptor-only") payload.inventoryBinding = { recordInventory: payload.inventoryBinding.recordInventory };
      if (fault === "unknown-field") payload.inventoryBinding.extra = true;
      if (fault === "ten-cohort") payload.cohort = cohort;
      if (fault === "missing-evidence") delete payload.authorityEvidence;
      if (fault === "null-completed-attempt") payload.authorityEvidence.attemptId = null;
      if (fault === "wrong-pair") payload.authorityEvidence.executionCanonicalHash = "0".repeat(64);
      if (fault === "wrong-window") { payload.occurrence = "daily:2026-03-10"; payload.authorityEvidence.occurrence = payload.occurrence; }
      if (fault === "outcome-duplicate") payload.outcomes[1] = payload.outcomes[0];
      if (fault === "unknown-config-field") { current.extra = true; options.env.CATALOG_CONTROL_SCOPED_STANDING_CONFIG = JSON.stringify(current); }
      expect((await dispatch(db, payload, options)).status).toBe(fault === "unknown-config-field" ? 503 : 400);
      expect(db.batches()).toBe(0);
    });
  it("accepts failed null-attempt341 as INCOMPLETE and classifies one durable outbox at0930", async () => {
    const { payload, options, current } = currentFixture(), db = d1();
    payload.authorityEvidence.attemptId = null;
    payload.liveness.status = "failed"; payload.capture.status = "unavailable"; payload.compilation.status = "unavailable";
    payload.outcomes = payload.outcomes.map(row => ({ ...row, status: "debt", reasons: ["INTERRUPTED"] }));
    expect((await dispatch(db, payload, options)).status).toBe(201);
    expect(db.database.prepare("SELECT status FROM catalog_control_scoped_occurrence_reports").get().status).toBe("INCOMPLETE");
    const monitor = await monitorScopedOccurrences(env(db, options.env), { now: new Date("2026-03-08T13:30:00.000Z") });
    expect(monitor.ok).toBe(true);
    const row = db.database.prepare("SELECT status FROM catalog_control_scoped_occurrence_incidents WHERE assignment_identity=? AND occurrence=?").get(current.assignmentIdentity, payload.occurrence);
    expect(row.status).toBe("INCOMPLETE");
    expect(db.database.prepare("SELECT COUNT(*) AS n FROM catalog_control_scoped_occurrence_outbox WHERE assignment_identity=? AND occurrence=?").get(current.assignmentIdentity, payload.occurrence).n).toBe(1);
  });
});

it("preserves descriptor-absent339 standing and report bytes and refuses mixed shapes", async () => {
  const payload = report(), configured = catalogControlScopedOccurrenceInternals.configured(env(d1()));
  expect(JSON.stringify(configured.config)).toBe(JSON.stringify(standing));
  expect(JSON.stringify(normalizeScopedOccurrenceReport(payload, standing).value)).toBe(JSON.stringify(payload));
  const current = currentFixture();
  expect((await dispatch(d1(), { ...payload, inventoryBinding: current.payload.inventoryBinding })).status).toBe(400);
  const mixed = { ...standing, inventoryBinding: current.payload.inventoryBinding };
  expect(catalogControlScopedOccurrenceInternals.configured(env(d1(), {
    CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(mixed),
  }))).toBeNull();
});
