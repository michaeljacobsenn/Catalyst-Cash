import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { CURRENT_REWARDS_RECORD_INVENTORY } from "../shared/rewardsRecordInventoryContracts.js";
import { a6PilotScope } from "../shared/a6PilotScopes.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { bindPreparedWorkerAttestation, buildAttestation } from "./release-attest.mjs";
import { activeReleaseAttempt, confirmPublish, settleC341WorkerRecoveryStage } from "./release-preflight.mjs";
import { consumeStagedArtifact } from "./release-artifact.mjs";
import { stagedConfigFrom } from "./release-artifact-contract.mjs";
import { K1_WORKER_RELEASE_ACCOUNT, K1_WORKER_RELEASE_DATABASE, K1_WORKER_RELEASE_ID, K1_WORKER_RELEASE_KEYS, K1_WORKER_RELEASE_NAME, assertK1PermitCurrent, releaseCanonical, releaseHash,
  verifyC341WorkerRollbackPermit, verifyK1WorkerPermit } from "./worker-k1-release-permit.mjs";
import { createK1WorkerProvider, k1VersionBindingDigest, k1WorkerDeltaDigest, K1_WORKER_RELEASE_ROLE_FILES,
  K1_WORKER_RELEASE_ROLES, loadK1WorkerRoleSecrets, prepareK1WorkerVersion }
  from "./worker-k1-release-provider.mjs";
import { runC341PostBootstrapRollback, runK1WorkerRelease } from "./worker-k1-release.mjs";
import { workerSuccessorMatches } from "./freshness-pilot-protected-context.mjs";
import { K1_PRE_BOOTSTRAP_READ_SQL, c341PostBootstrapRollbackFacts, c341PregenesisReadSql, c341PregenesisRollbackFacts, k1PreBootstrapRollbackFacts } from "./worker-k1-release-rollback.mjs";
import { C341_WORKER_PURPOSE_BINDING } from "../worker/src/routes/catalogControlK1PilotPurpose.js";
import { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin } from "../shared/a6ScopedCaptureLiveness.js";
import { a6AuthorityId, a6AuthorityLifecycleId, a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { A6_C265_FINITE_SOURCE, A6_C265_RENEWED_FINITE_PILOT_DECISION,
  A6_C341_FINITE_PILOT_DECISION, A6_C341_SOURCE_HISTORY, a6C265RenewedFiniteCapacity, a6C341FiniteCapacity,
  a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
import { catalogControlA6AuthorityInternals } from "../worker/src/routes/catalogControlA6Authority.js";
import { runCatalogControlScopedOccurrenceScheduled } from "../worker/src/routes/catalogControlScheduled.js";
import { makeTwoCardPolicy, signingMaterial, signTestStandingPolicy } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { fixedProgrammePolicyForTest, finiteProgrammeAllocationForTest } from "./test-helpers/finite-pilot-policy-fixture.mjs";
import { testCaptureLivenessReport } from "./test-helpers/scoped-capture-liveness-fixture.mjs";
import { RECIPIENT, SENDER } from "../shared/catalogEmailNotice.js";
import { prospectiveWindowPolicySha256 } from "./acquisition-prospective-transport-policy.mjs";

const NOW = Date.parse("2026-01-01T13:00:00.000Z");
const CREDS = "disposable-test-provider-value-" + "s".repeat(15);
const IDS = {
  predecessor: "00000000-0000-4000-8000-000000000207", successor: "00000000-0000-4000-8000-000000000208",
  previousDeployment: "00000000-0000-4000-8000-000000001207", successorDeployment: "00000000-0000-4000-8000-000000001208",
  restoredDeployment: "00000000-0000-4000-8000-000000001209", approval: "00000000-0000-4000-8000-000000002207",
};
const c341VersionIds = ["00000000-0000-4000-8000-000000000209", "00000000-0000-4000-8000-000000000210"];
const COMMIT = "a".repeat(40);
const SOURCE_CONFIG = 'main = "src/index.js"\n';
const module = Buffer.from("new exact worker test fixture");
const digest = data => releaseHash(releaseCanonical(data));
const schedules = ["0 4 * * *", "17 * * * *", "30 13 * * *", "30 14 * * *"];
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const keyring = { test: publicKey.export({ format: "pem", type: "spki" }) };
const pack = body => ({ body, keyId: "test", signature: sign("sha256", Buffer.from(releaseCanonical(body)),
  { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url") });
const policy = await makeTwoCardPolicy(await signingMaterial(), { now: new Date(NOW), owner: "test-owner" });
const source = { recordSha256: "e".repeat(64), artifactSha256: "e".repeat(64),
  ledgerSha256: "e".repeat(64), journalSha256: "e".repeat(64),
  ledgerBytes: A6_C265_FINITE_SOURCE.ledgerBytes + 256, journalBytes: A6_C265_FINITE_SOURCE.journalBytes + 1024,
  starts: 1368, journalRequests: 484, maximumSourceStarts: 1,
  lastSettledAt: "2026-01-01T12:00:00.000Z", requiredThrough: "2026-01-02T00:00:00.000Z" };
const capacity = a6C265RenewedFiniteCapacity(source);
const baseline = { baselineStarts: source.starts, baselineLines: source.starts, baselineSha256: source.ledgerSha256 };
const starts = Array.from({ length: 8 }, (_, i) => new Date(NOW - 60_000 + i * 86_400_000).toISOString());
const acquisitionWindow = { ...finitePilotWindowsForTest({ ...baseline, starts })[0], ...baseline,
  schemaVersion: 15, approvalDecision: A6_C265_RENEWED_FINITE_PILOT_DECISION, sourceBasis: source,
  sourceRecordSha256: source.recordSha256, capacityPolicySha256: hashCatalogValueSync(capacity),
  operatingCeilingBefore: capacity.operatingCeiling, operatingCeiling: source.starts + 56, globalCeiling: capacity.globalCeiling };
const choiceARemainingStarts = capacity.globalCeiling - source.starts - capacity.reservationStarts;
policy.ledgerPath = capacity.ledgerPath;
Object.assign(policy.allocation, { schemaVersion: 6, capacity, acquisitionWindow, ledgerPath: policy.ledgerPath,
  ledgerPrefixSha256: source.ledgerSha256, ledgerPrefixRecords: source.starts, ledgerPrefixStarts: source.starts,
  globalConsumedStarts: source.starts, futurePilotStarts: 20, futureGroupStarts: [10, 10], choiceARemainingStarts,
  globalCeiling: capacity.globalCeiling });
Object.assign(policy.budget, { baselineStarts: source.starts, pilotMaxStarts: 20, sourceGroupMaxStarts: 10,
  choiceARemainingStarts, globalCeiling: capacity.globalCeiling });
policy.standingPolicy = await signTestStandingPolicy(policy, { now: new Date(NOW), owner: "test-owner" });
const ISSUANCE_POLICY = "CATALOG_A6_ISSUANCE_POLICY_JSON";
const MONITOR_BINDING = "CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING";
const NOTICE_CHANNEL = "CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL";
const NOTICE_KEY = "CATALOG_CONTROL_SCOPED_RESEND_API_KEY";
const SEND_ROLE = "k1-scoped-resend-send";
const TEST_SEND_KEY = "re_" + "disposable-K1-sender-fixture";
const emailNotice = {
  channel: "email", credentialReference: SEND_ROLE, credentialSha256: releaseHash(TEST_SEND_KEY),
  providerKeyId: "00000000-0000-4000-8000-000000009101",
  providerDomainId: "2735c9ae-ff1e-456e-a579-b765e5eb6e54", permission: "sending_access",
};
const emailOperating = { issuancePolicy: policy, monitorEnabled: true, notice: emailNotice };
const emailBindings = [
  { name: NOTICE_CHANNEL, type: "plain_text", text: "email" },
  { name: NOTICE_KEY, type: "secret_text" },
];
const LEGACY_APP = "CATALOG_CONTROL_APP_SNAPSHOT_COMMIT";
const LEGACY_RECEIPT = "CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH";

test("C341 post-bootstrap rollback retains nonempty evidence, refuses a wrong target and reconciles an unknown response once", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-k1-rollback-")));
  t.onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const original = path.join(root, ".release-attestations", "k1-worker-releases", IDS.approval);
  fs.mkdirSync(original, { recursive: true, mode: 0o700 });
  const id = "worker-" + IDS.approval;
  const rolloutPermitSha256 = "0".repeat(64);
  const upload = { attemptId: id, permitSha256: rolloutPermitSha256 };
  const staged = { ...upload, versionId: IDS.successor };
  const purpose = {
    purposeCoreId: "1".repeat(64), descriptorSha256: "2".repeat(64), assignmentIdentity: "3".repeat(64),
    lifecycleId: "a6-" + "4".repeat(64), bootstrapFrom: "2026-01-01T14:00:00.000Z",
    bootstrapUntil: "2026-01-01T16:00:00.000Z", recoveryUntil: "2026-01-08T18:00:00.000Z",
    revokeFrom: "2026-01-01T14:00:00.000Z", revokeUntil: "2026-01-08T18:00:00.000Z",
    days: Array.from({ length: 7 }, (_, i) => {
      const date = "2026-01-0" + (i + 2);
      return { date, from: date + "T14:00:00.000Z", monitorFrom: date + "T14:30:00.000Z", until: date + "T16:00:00.000Z" };
    }),
  };
  const recoveryId = "00000000-0000-4000-8000-000000000209";
  const version = (versionId, mode) => ({ id: versionId, main_module: "index.js",
    modules: [{ name: "index.js", content_type: "application/javascript+module", content_base64: module.toString("base64") }],
    bindings: [{ name: C341_WORKER_PURPOSE_BINDING, type: "plain_text", text: releaseCanonical({ ...purpose, mode }) }],
  });
  const servingVersion = version(IDS.successor, "ACTIVE");
  const heldVersion = version(recoveryId, "RECOVERY_READ_ONLY");
  const facts = value => ({ versionId: value.id, moduleSha256: releaseHash(module), bindingsSha256: k1VersionBindingDigest(value.bindings) });
  const stagePermitId = "00000000-0000-4000-8000-000000002210";
  const stageReceipt = { ...facts(heldVersion), attemptId: "worker-" + stagePermitId, permitSha256: "6".repeat(64),
    servingDeploymentId: IDS.previousDeployment, servingVersionId: IDS.predecessor };
  const activated = { ...staged, deploymentId: IDS.successorDeployment,
    recoveryTarget: { ...facts(heldVersion), approvalId: stagePermitId, permitSha256: stageReceipt.permitSha256, receiptSha256: digest(stageReceipt) } };
  for (const [name, record] of Object.entries({ upload, staged, activated })) {
    fs.writeFileSync(path.join(original, name + ".json"), releaseCanonical(record) + "\n", { mode: 0o600 });
  }
  fs.writeFileSync(path.join(root, ".release-attestations", "published.json"), JSON.stringify({
    published: {}, c341RecoveryStages: { [stagePermitId]: { receipt: stageReceipt } },
  }), { mode: 0o600 });
  const ledger = path.join(root, "TEST-ledger.jsonl");
  const journal = ledger + ".prospective-integration-attempts.jsonl";
  const ledgerBytes = Buffer.from('{"type":"START"}\n'), journalBytes = Buffer.from('{"type":"RESPONSE"}\n');
  fs.writeFileSync(ledger, ledgerBytes, { mode: 0o600 });
  fs.writeFileSync(journal, journalBytes, { mode: 0o600 });
  const pauseReceipt = { type: "c341-observed-pilot-paused", purposeCoreId: purpose.purposeCoreId, assignmentIdentity: purpose.assignmentIdentity,
    lifecycleId: purpose.lifecycleId, stoppedLocalTrigger: true, schedules: [...schedules].sort(), outboxReconciled: true,
    ledgerSha256: releaseHash(ledgerBytes), journalSha256: releaseHash(journalBytes) };
  const row = { latest_control: "REVOKE", active: 0, pending: 0, issuances: '["TEST-ISSUANCE"]', controls: '["TEST-REVOKE"]',
    reports: '["TEST-SAVED-341-REPORT"]', incidents: "[]", outbox: "[]", resolutions: "[]" };
  const receipt = { success: true, meta: { rows_written: 0, changed_db: false }, results: [row] };
  const body = { type: "catalyst-c341-worker-post-bootstrap-rollback", schemaVersion: 1,
    accountId: K1_WORKER_RELEASE_ACCOUNT, workerId: K1_WORKER_RELEASE_ID, workerName: K1_WORKER_RELEASE_NAME,
    actor: "release-writer", approvalId: "00000000-0000-4000-8000-000000002208", commit: COMMIT,
    effectiveAt: "2026-01-08T16:00:00.000Z", expiresAt: "2026-01-08T17:00:00.000Z",
    purposeCoreId: purpose.purposeCoreId, descriptorSha256: purpose.descriptorSha256, assignmentIdentity: purpose.assignmentIdentity,
    lifecycleId: purpose.lifecycleId, rolloutApprovalId: IDS.approval, rolloutPermitSha256,
    uploadReceiptSha256: digest(upload), activationReceiptSha256: digest(activated), activatedDeploymentId: IDS.successorDeployment,
    activated: facts(servingVersion), recoveryTarget: facts(heldVersion), snapshotSha256: digest({ row, pauseReceipt }),
    pauseReceiptSha256: digest(pauseReceipt),
  };
  const signer = "catalystcash-c341-worker-rollback-v1";
  const packet = { ...pack(body), keyId: signer };
  const permit = verifyC341WorkerRollbackPermit(packet, { keyring: { [signer]: keyring.test } });
  assert.throws(() => verifyC341WorkerRollbackPermit({ ...packet, keyId: "unapproved-rollback-test" }), /ROLLBACK_HELD/);
  const readRollbackState = () => c341PostBootstrapRollbackFacts([receipt], schedules, ledger, pauseReceipt, permit);
  assert.equal(readRollbackState(), permit.snapshotSha256);
  assert.throws(() => c341PostBootstrapRollbackFacts([{ ...receipt, results: [{ ...row, pending: 1 }] }],
    schedules, ledger, pauseReceipt, permit), /NOT_QUIESCENT/);
  let serving = { id: IDS.successorDeployment, versions: [{ version_id: IDS.successor, percentage: 100 }] };
  let sendCount = 0;
  let target = version(recoveryId, "ACTIVE");
  const provider = {
    readVersion: async versionId => versionId === recoveryId ? target : servingVersion,
    readDeployment: async () => serving,
    deploy: async (versionId, tag) => {
      sendCount++;
      serving = { id: IDS.restoredDeployment, versions: [{ version_id: versionId, percentage: 100 }], annotations: { "workers/message": tag } };
      throw new Error("TEST_LOST_PROVIDER_RESPONSE");
    },
  };
  const operate = (reconcile = false, time = "2026-01-08T16:20:00.000Z") => runC341PostBootstrapRollback({
    root, permit, provider, verifyMigrationStatus: async () => {}, readRollbackState, reconcile, clock: () => Date.parse(time),
  });
  await assert.rejects(operate(), /ROLLBACK_VERSION_DRIFT/);
  assert.equal(sendCount, 0);
  target = heldVersion;
  await assert.rejects(operate(), /TEST_LOST_PROVIDER_RESPONSE/);
  await assert.rejects(operate(), /ROLLBACK_CLAIM_REFUSED/);
  const result = await operate(true, "2026-01-08T18:00:00.000Z");
  assert.equal(result.state, "C341_ROLLED_BACK_PUBLICATION_HELD");
  assert.equal(sendCount, 1);
  assert.equal(readRollbackState(), permit.snapshotSha256);
});

function fixture(t, { loseUpload = false, loseActivate = false, loseRollback = false, badVersion = false,
  denyStrict = false, native = false, c341Stage = false, actualSchedules = schedules,
  operating = { issuancePolicy: policy, monitorEnabled: true }, priorEmailBindings = [] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-k1-release-")));
  t.onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const bundleDir = path.join(root, ".release-bundle", "worker");
  const attestDir = path.join(root, ".release-attestations");
  fs.mkdirSync(bundleDir, { recursive: true });
  fs.mkdirSync(attestDir);
  fs.writeFileSync(path.join(bundleDir, "index.js"), module);
  const predecessorModule = Buffer.from("original worker fixture");
  const predecessor = {
    id: IDS.predecessor, number: 207, main_module: "index.js", compatibility_date: "2024-12-01", compatibility_flags: [],
    migration_tag: "v1", urls: [],
    modules: [{ name: "index.js", content_type: "application/javascript+module", content_base64: predecessorModule.toString("base64") }],
    bindings: [
      { name: "DB", type: "d1", id: "624abdaa-25bd-432a-a12b-39e2dbd7530e" },
      { name: "RATE_LIMITER", type: "durable_object_namespace", class_name: "RateLimiter" },
      { name: "CF_VERSION_METADATA", type: "version_metadata" },
      { name: "EXISTING_ROLE", type: "secret_text" },
      { name: "CATALOG_RECORD_CONTROL_RELEASE_ID", type: "plain_text", text: "old-fixture" },
      { name: LEGACY_APP, type: "plain_text", text: "b".repeat(40) },
      { name: LEGACY_RECEIPT, type: "plain_text", text: "b".repeat(64) },
      { name: "CATALOG_SIGNING_KEY_ID", type: "plain_text", text: policy.roles.appSignerKeyId },
    ],
  };
  if (native) predecessor.bindings.push(...K1_WORKER_RELEASE_ROLES.map(name => ({ name, type: "secret_text" })),
    { name: ISSUANCE_POLICY, type: "plain_text", text: releaseCanonical(policy) },
    { name: A6_SCOPED_CAPTURE_RELEASE_BINDING, type: "plain_text", text: a6ScopedCaptureReleasePin(policy) },
    { name: MONITOR_BINDING, type: "plain_text", text: "30 13 * * *,30 14 * * *" });
  predecessor.bindings.push(...priorEmailBindings);
  const cohort = [...a6PilotScope("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY").recordIds];
  const cohortHash = hashCatalogValueSync([...cohort].sort());
  const { selectionHash } = policy;
  const authorityEpoch = native ? 2 : 1;
  const authorityId = a6AuthorityId(a6AuthorityLifecycleId(policy), authorityEpoch);
  const assignment = { authorityId, authorityEpoch, cohort, cohortHash, denominator: 341, owner: "test-owner", selectionHash,
    timeZone: "America/New_York", windowEnd: "2026-01-08", windowStart: "2026-01-01",
    assignmentIdentity: hashCatalogValueSync([authorityId, authorityEpoch, selectionHash, cohortHash]),
    inventoryBinding: { recordInventory: CURRENT_REWARDS_RECORD_INVENTORY, authorityId, authorityEpoch, selectionHash, cohortHash,
      authorityHash: "c".repeat(64), manifestDigest: policy.manifestDigest, appSnapshotCommit: policy.appSnapshotCommit } };
  const delta = { assignment,
    recordControl: { releaseId: "test-release", bundleCanonicalHash: "1".repeat(64), manifestBytesHash: "2".repeat(64),
      planCanonicalHash: "3".repeat(64), controlContractHash: "4".repeat(64), enforcementBundleHash: "5".repeat(64) },
    roleSecrets: native ? {} : Object.fromEntries(K1_WORKER_RELEASE_ROLES.map((name, i) => [name, ("disposable-different-" + i).repeat(3)])),
    operating: native ? null : operating,
  };
  if (!native && operating?.notice) delta.roleSecrets[NOTICE_KEY] = TEST_SEND_KEY;
  if (c341Stage) delta.c341 = {
    purposeCoreId: "1".repeat(64), descriptorSha256: "2".repeat(64), assignmentIdentity: assignment.assignmentIdentity,
    lifecycleId: a6AuthorityLifecycleId(policy), mode: "RECOVERY_READ_ONLY", bootstrapFrom: "2026-01-01T14:00:00.000Z",
    bootstrapUntil: "2026-01-01T16:00:00.000Z", recoveryUntil: "2026-01-08T18:00:00.000Z",
    revokeFrom: "2026-01-01T14:00:00.000Z", revokeUntil: "2026-01-08T18:00:00.000Z",
    days: Array.from({ length: 7 }, (_, index) => {
      const date = "2026-01-0" + (index + 2);
      return { date, from: date + "T14:00:00.000Z", monitorFrom: date + "T14:30:00.000Z", until: date + "T16:00:00.000Z" };
    }),
  };
  const nativeRequest = native ? {
    predecessorPacketSha256: "7".repeat(64),
    presenceAttemptSha256: "8".repeat(64),
    predecessorVersion: { id: IDS.predecessor, timestamp: new Date(NOW - 86400000).toISOString() },
    recordControl: delta.recordControl, requestedAt: new Date(NOW - 6000).toISOString(),
    expiresAt: new Date(NOW + 61_000).toISOString(),
  } : null;
  const body = {
    type: "catalyst-k1-worker-release", schemaVersion: 1, accountId: K1_WORKER_RELEASE_ACCOUNT, workerId: K1_WORKER_RELEASE_ID,
    workerName: K1_WORKER_RELEASE_NAME, actor: "release-writer", approvalId: IDS.approval,
    effectiveAt: new Date(NOW - 5000).toISOString(), expiresAt: new Date(NOW + 60_000).toISOString(), commit: COMMIT,
    sourceSha256: "e".repeat(64), bundleSha256: "f".repeat(64), moduleSha256: releaseHash(module),
    stagedConfigSha256: releaseHash(stagedConfigFrom(SOURCE_CONFIG)),
    predecessor: { versionId: predecessor.id, deploymentId: IDS.previousDeployment, moduleSha256: releaseHash(predecessorModule),
      bindingsSha256: k1VersionBindingDigest(predecessor.bindings) },
    assignmentSha256: digest(assignment), bindingDeltaSha256: k1WorkerDeltaDigest(delta),
    operations: ["upload", "activate", "rollback"], nativeHandoff: native ? {
      predecessorPacketSha256: nativeRequest.predecessorPacketSha256, presenceAttemptSha256: nativeRequest.presenceAttemptSha256,
    } : null,
  };
  if (c341Stage) Object.assign(body, { type: "catalyst-c341-k1-worker-release", schemaVersion: 2, operations: ["upload"],
    c341: { purposeCoreId: delta.c341.purposeCoreId, descriptorSha256: delta.c341.descriptorSha256, mode: delta.c341.mode } });
  const permit = verifyK1WorkerPermit(pack(body), { keyring });
  let serving = { id: IDS.previousDeployment, created_on: "2025-12-31T13:00:00.000Z",
    versions: [{ version_id: IDS.predecessor, percentage: 100 }] };
  let successor;
  const versions = new Map([[predecessor.id, predecessor]]);
  let ms = NOW;
  let durable = { paused: true, schedules, recordsSha256: "5".repeat(64) };
  let migrationChecks = 0;
  const mutations = [];
  const ok = result => Response.json({ success: true, result });
  const provider = createK1WorkerProvider({ permit, token: CREDS, fetchImpl: async (url, options) => {
    const request = new URL(url);
    assert.equal(request.origin, "https://api.cloudflare.com");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer " + CREDS);
    if (options.method === "GET") {
      if (request.pathname.endsWith("/schedules")) return ok({ schedules: actualSchedules.map(cron => ({ cron })) });
      if (request.pathname.endsWith("/deployments")) return ok({ deployments: [serving] });
      if (request.pathname.endsWith("/versions")) return ok([...versions.values()].filter(version => version.id !== predecessor.id));
      const version = versions.get(request.pathname.split("/").at(-1));
      if (version) return ok(version);
      if (c341Stage) return new Response(null, { status: 404 });
      assert.fail("unexpected GET");
    }
    assert.equal(options.method, "POST");
    const payload = JSON.parse(options.body);
    if (request.pathname.endsWith("/versions")) {
      assert.equal(request.search, "?deploy=false");
      assert.ok(request.pathname.includes(K1_WORKER_RELEASE_ID));
      assert.ok(!payload.migrations);
      const bindings = payload.bindings.map(v => {
        if (v.type === "inherit") {
          assert.equal(v.version_id, serving.versions[0].version_id);
          return versions.get(v.version_id).bindings.find(row => row.name === v.name);
        }
        return v.type === "secret_text" ? { name: v.name, type: v.type } : v;
      });
      const id = c341Stage ? [IDS.successor, ...c341VersionIds][versions.size - 1] : IDS.successor;
      assert.ok(id);
      successor = { ...payload, id, urls: [], bindings, migration_tag: "v1" };
      versions.set(id, successor);
      if (badVersion) successor.bindings = successor.bindings.filter(b => b.name !== "EXISTING_ROLE");
      mutations.push("upload");
      return loseUpload && (!c341Stage || id === IDS.successor) ? new Response(null, { status: 503 }) : ok({ id });
    }
    assert.ok(request.pathname.endsWith("/deployments"));
    assert.equal(payload.strategy, "percentage");
    assert.equal(payload.versions.length, 1);
    assert.equal(payload.versions[0].percentage, 100);
    const target = payload.versions[0].version_id;
    assert.ok(versions.has(target));
    const activating = target !== IDS.predecessor && !payload.annotations?.["workers/message"]?.endsWith("-rollback");
    mutations.push(activating ? "activate" : "rollback");
    const deploymentId = c341Stage && target === IDS.successor ? "00000000-0000-4000-8000-000000001210"
      : activating && (!c341Stage || target !== c341VersionIds[1]) ? IDS.successorDeployment : IDS.restoredDeployment;
    serving = { ...payload, id: deploymentId,
      created_on: new Date(NOW + mutations.length).toISOString() };
    return (activating ? loseActivate : loseRollback) ? new Response(null, { status: 503 }) : ok(serving);
  } });
  const attestation = buildAttestation({ destination: "worker", commit: COMMIT, releaseRootCommit: COMMIT,
    contentHash: body.bundleSha256, actor: body.actor, verifiedAt: new Date(NOW - 1000).toISOString(),
    laneResults: ["code", "worker-release"].map(lane => ({ lane,
      command: "npm run verify:" + lane, exitCode: 0, transcriptHash: "7".repeat(64), transcriptPath: "transcripts/test.log" })) });
  attestation.workerPermitSha256 = permit.sha256;
  const deployableContent = { commit: COMMIT, kind: "BUNDLE", hash: body.bundleSha256, sourceHash: body.sourceSha256, reason: null,
    sourceConfig: { path: "worker/wrangler.release.toml", bytes: SOURCE_CONFIG } };
  const facts = () => {
    const file = path.join(attestDir, "published.json");
    const ledger = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { published: {}, consumedNonces: [] };
    const entry = ledger.published.worker;
    return { destination: "worker", head: COMMIT, releaseRootCommit: COMMIT, headContainsReleaseRoot: true, worktreeDirtyPaths: [],
      actualContentHash: body.bundleSha256, attestation, deployableContent, consumedNonces: ledger.consumedNonces.map(v => v.nonce),
      pendingAttempts: entry?.pending ? { worker: entry.pending } : {},
      publishedLedger: entry?.commit ? { worker: { ...entry, containsCandidate: true } } : {},
      transcriptResolver: () => "7".repeat(64) };
  };
  const run = (operation, extra = {}) => runK1WorkerRelease({ root, permit, delta, provider, operation, facts, nativeRequest, clock: () => ms,
    verifyMigrationStatus: () => { migrationChecks++; if (denyStrict) throw new Error("strict migration fixture refusal"); },
    readRollbackState: () => durable, ...extra });
  return { root, permit, body, delta, facts, mutations, run, nativeRequest, stagedVersion: () => successor,
    clock: time => { ms = time; }, migrationChecks: () => migrationChecks,
    alterDurable: value => { durable = value; },
    provider, serving: () => serving, version: id => versions.get(id), replaceVersion: (id, version) => versions.set(id, version) };
}

test("C341 binds the exact finite genesis programme to staged and handoff serving configuration", async t => {
  const v = fixture(t, { c341Stage: true });
  const basePurpose = v.delta.c341, c341Source = { ...A6_C341_SOURCE_HISTORY, purposeCoreId: basePurpose.purposeCoreId };
  const c341Capacity = a6C341FiniteCapacity(c341Source);
  const bootstrapAt = "2027-01-11T14:00:00.000Z";
  const times = Array.from({ length: 8 }, (_, index) => new Date(Date.parse(bootstrapAt) + index * 86400000).toISOString());
  const basis = { baselineStarts: c341Source.starts, baselineLines: c341Source.starts, baselineSha256: c341Source.ledgerSha256 };
  const window = { ...finitePilotWindowsForTest({ ...basis, starts: times })[0], ...basis, schemaVersion: 15,
    approvalDecision: A6_C341_FINITE_PILOT_DECISION, sourceBasis: c341Source,
    sourceRecordSha256: c341Source.recordSha256, capacityPolicySha256: hashCatalogValueSync(c341Capacity),
    operatingCeilingBefore: c341Capacity.operatingCeiling, operatingCeiling: c341Source.starts + 56, globalCeiling: c341Capacity.globalCeiling };
  window.transportPolicySha256 = prospectiveWindowPolicySha256(window);
  const windows = a6FinitePilotProgrammeWindows(window);
  const finite = structuredClone(policy);
  const choiceARemainingStarts = c341Capacity.globalCeiling - c341Source.starts - c341Capacity.programmeStarts - c341Capacity.reserveStarts;
  Object.assign(finite.allocation, { capacity: c341Capacity, acquisitionWindow: window, ledgerPrefixSha256: c341Source.ledgerSha256,
    ledgerPrefixRecords: c341Source.starts, ledgerPrefixStarts: c341Source.starts, globalConsumedStarts: c341Source.starts,
    globalCeiling: c341Capacity.globalCeiling, choiceARemainingStarts });
  Object.assign(finite.budget, { baselineStarts: c341Source.starts, globalCeiling: c341Capacity.globalCeiling, choiceARemainingStarts });
  const from = new Date(Date.parse(bootstrapAt) - 60000);
  finite.standingPolicy = await signTestStandingPolicy(finite, { now: from, owner: "test-owner",
    windowStart: from.toISOString(), windowEnd: windows.at(-1).expiresAt, maxRenewals: 7 });
  const delta = structuredClone(v.delta);
  delta.operating.issuancePolicy = finite;
  const dayDate = item => item.programme.windows[item.windowIndex].civilDate;
  Object.assign(delta.c341, { bootstrapFrom: window.effectiveFrom, bootstrapUntil: window.expiresAt,
    recoveryUntil: "2027-01-18T18:00:00.000Z", revokeFrom: window.effectiveFrom, revokeUntil: "2027-01-18T18:00:00.000Z",
    days: windows.slice(1).map(item => ({ date: dayDate(item), from: item.effectiveFrom,
      monitorFrom: dayDate(item) + "T14:30:00.000Z", until: item.expiresAt })) });
  const assignment = delta.assignment;
  assignment.windowStart = dayDate(windows[1]);
  assignment.windowEnd = dayDate(windows.at(-1));
  delete assignment.inventoryBinding.authorityHash;
  Object.assign(assignment.inventoryBinding, { genesisPolicyHash: await a6IssuancePolicyHash(finite),
    programmeRootSha256: hashCatalogValueSync(windows[0]) });
  const now = from.toISOString(), expiresAt = new Date(from.getTime() + 60_000).toISOString();
  const version = (inputs, nativeHandoff = null, predecessor = v.version(IDS.predecessor)) => {
    const permit = { ...v.permit, nativeHandoff, effectiveAt: now, expiresAt, assignmentSha256: digest(inputs.assignment),
      bindingDeltaSha256: k1WorkerDeltaDigest(inputs),
      predecessor: { ...v.permit.predecessor, versionId: predecessor.id,
        moduleSha256: releaseHash(Buffer.from(predecessor.modules[0].content_base64, "base64")),
        bindingsSha256: k1VersionBindingDigest(predecessor.bindings) } };
    return prepareK1WorkerVersion({ permit, predecessor, module, delta: inputs, tag: "k1-" + v.permit.approvalId });
  };
  const staged = await version(delta);
  const assignmentName = "CATALOG_CONTROL_SCOPED_STANDING_CONFIG";
  assert.equal(staged.payload.bindings.find(row => row.name === assignmentName).text, releaseCanonical(assignment));
  const prior = v.version(IDS.predecessor);
  const inherited = { ...prior, ...staged.payload, id: IDS.successor, urls: [],
    bindings: staged.payload.bindings.map(row => row.type === "inherit" ? prior.bindings.find(old => old.name === row.name) : row) };
  const handoff = { ...delta, roleSecrets: {}, operating: null,
    recordControl: { ...delta.recordControl, releaseId: "native-341-registration" } };
  const prepared = await version(handoff, {}, inherited);
  assert.equal(prepared.payload.bindings.find(row => row.name === assignmentName).text, releaseCanonical(assignment));
  const drifted = { ...inherited, bindings: inherited.bindings.map(row => row.name === ISSUANCE_POLICY ? { ...row, text: releaseCanonical(policy) } : row) };
  await assert.rejects(version(handoff, {}, drifted), /K1_WORKER_OPERATING_BINDINGS_REFUSED|C341_GENESIS_BINDING_REFUSED/);
  for (const field of ["genesisPolicyHash", "programmeRootSha256"]) {
    const changed = structuredClone(delta);
    changed.assignment.inventoryBinding[field] = "d".repeat(64);
    await assert.rejects(version(changed), /C341_GENESIS_BINDING_REFUSED/);
  }
});

test("C341 stages recovery once, clears only its reservation and verifies it before each active cutover", async t => {
  const v = fixture(t, { c341Stage: true, loseUpload: true });
  const ledgerFile = path.join(v.root, ".release-attestations", "published.json");
  const ledger = () => JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
  const prior = { commit: COMMIT, state: "CONFIRMED", contentHash: "9".repeat(64) };
  const previousNonce = { nonce: "previous-fixture-nonce", expiresAt: new Date(NOW + 60000).toISOString() };
  fs.writeFileSync(ledgerFile, JSON.stringify({ published: { worker: prior }, consumedNonces: [previousNonce] }), { mode: 0o600 });
  await assert.rejects(v.run("upload"), /PROVIDER_UNCONFIRMED/);
  const reserved = ledger();
  const attemptId = reserved.published.worker.pending.attemptId;
  const stage = v.stagedVersion();
  assert.throws(() => settleC341WorkerRecoveryStage({ root: v.root, permit: v.permit,
    receipt: { attemptId: "wrong-attempt", permitSha256: v.permit.sha256, versionId: stage.id,
      moduleSha256: v.permit.moduleSha256, bindingsSha256: k1VersionBindingDigest(stage.bindings),
      servingDeploymentId: IDS.previousDeployment, servingVersionId: IDS.predecessor } }), /RESERVATION_CHANGED/);
  v.replaceVersion(stage.id, { ...stage, bindings: stage.bindings.slice(1) });
  await assert.rejects(v.run("upload", { reconcile: true }), /STAGED_READBACK_DRIFT/);
  assert.deepEqual(ledger(), reserved);
  v.replaceVersion(stage.id, stage);
  const { state, ...receipt } = await v.run("upload", { reconcile: true });
  assert.equal(state, "STAGED_HELD");
  const settled = ledger();
  assert.deepEqual(settled.published.worker, prior);
  assert.deepEqual(settled.consumedNonces, reserved.consumedNonces);
  assert.deepEqual(settled.c341RecoveryStages[v.permit.approvalId], { pending: reserved.published.worker.pending, receipt });
  assert.equal(receipt.attemptId, attemptId);
  assert.deepEqual(await v.run("upload", { reconcile: true }), { state, ...receipt });
  assert.deepEqual(v.mutations, ["upload"]);
  const recoveryTarget = { versionId: receipt.versionId, approvalId: v.permit.approvalId,
    permitSha256: receipt.permitSha256, receiptSha256: digest(receipt), moduleSha256: receipt.moduleSha256,
    bindingsSha256: receipt.bindingsSha256 };
  assert.deepEqual(stage.bindings.filter(binding => [NOTICE_CHANNEL, NOTICE_KEY].includes(binding.name)), []);
  const activeDelta = { ...v.delta, operating: emailOperating, roleSecrets: { ...v.delta.roleSecrets, [NOTICE_KEY]: TEST_SEND_KEY },
    c341: { ...v.delta.c341, mode: "ACTIVE" } };
  const activeBody = { ...v.body, approvalId: "00000000-0000-4000-8000-000000002208",
    operations: ["upload", "activate"], bindingDeltaSha256: k1WorkerDeltaDigest(activeDelta),
    c341: { ...v.body.c341, mode: "ACTIVE", recoveryTarget } };
  assert.throws(() => verifyK1WorkerPermit(pack({ ...activeBody, c341: { ...v.body.c341, mode: "ACTIVE" } }), { keyring }),
    /C341_RELEASE_PERMIT_INVALID/);
  const active = verifyK1WorkerPermit(pack(activeBody), { keyring });
  const baseRoles = Object.fromEntries(Object.entries(K1_WORKER_RELEASE_ROLE_FILES)
    .map(([name, file]) => [file, v.delta.roleSecrets[name]]));
  const reads = [];
  const load = file => { reads.push(file); return file === SEND_ROLE ? TEST_SEND_KEY : baseRoles[file]; };
  assert.throws(() => loadK1WorkerRoleSecrets(v.permit, { ...v.delta, operating: emailOperating }, load),
    /SCOPED_EMAIL_NOTICE_REFUSED/);
  assert.deepEqual(reads, []);
  assert.throws(() => loadK1WorkerRoleSecrets(active, { ...activeDelta, c341: { ...activeDelta.c341, purposeCoreId: "0".repeat(64) } }, load),
    /EXACT_BINDING_DELTA_REFUSED/);
  assert.throws(() => loadK1WorkerRoleSecrets(active, { ...activeDelta, operating: { ...emailOperating, monitorEnabled: false } }, load),
    /SCOPED_EMAIL_NOTICE_REFUSED/);
  assert.ok(!reads.includes(SEND_ROLE));
  assert.deepEqual(loadK1WorkerRoleSecrets(active, activeDelta, load), activeDelta.roleSecrets);
  assert.equal(reads.filter(file => file === SEND_ROLE).length, 1);
  const activeAttestation = { ...v.facts().attestation, nonce: randomUUID(), workerPermitSha256: active.sha256 };
  const runActive = (operation, extra = {}) => v.run(operation, { permit: active, delta: activeDelta,
    facts: () => ({ ...v.facts(), attestation: activeAttestation }), ...extra });
  await runActive("upload");
  assert.deepEqual(v.stagedVersion().bindings.filter(row => [NOTICE_CHANNEL, NOTICE_KEY].includes(row.name)), emailBindings);
  const newer = ledger();
  assert.notEqual(newer.published.worker.pending.attemptId, attemptId);
  assert.deepEqual(await v.run("upload", { reconcile: true }), { state, ...receipt });
  assert.deepEqual(ledger(), newer);
  const { c341RecoveryStages: _stages, ...withoutArchive } = newer;
  fs.writeFileSync(ledgerFile, JSON.stringify(withoutArchive));
  await assert.rejects(runActive("activate"), /C341_RECOVERY_STAGE_NOT_VERIFIED/);
  assert.deepEqual(ledger(), withoutArchive);
  fs.writeFileSync(ledgerFile, JSON.stringify(newer));
  v.replaceVersion(stage.id, { ...stage, bindings: stage.bindings.slice(1) });
  await assert.rejects(runActive("activate"), /C341_ROLLBACK_VERSION_DRIFT/);
  assert.deepEqual(v.mutations, ["upload", "upload"]);
  v.replaceVersion(stage.id, stage);
  const activeResult = await runActive("activate");
  assert.equal(activeResult.versionId, c341VersionIds[0]);

  const nativeDelta = { ...activeDelta, roleSecrets: {}, operating: null,
    recordControl: { ...activeDelta.recordControl, releaseId: "test-native-promotion" } };
  const nativeRequest = { predecessorPacketSha256: "7".repeat(64), presenceAttemptSha256: "8".repeat(64),
    predecessorVersion: { id: activeResult.versionId, timestamp: new Date(NOW).toISOString() },
    recordControl: nativeDelta.recordControl, requestedAt: new Date(NOW - 6000).toISOString(),
    expiresAt: new Date(NOW + 61000).toISOString() };
  const nativePermit = verifyK1WorkerPermit(pack({ ...activeBody, approvalId: "00000000-0000-4000-8000-000000002209",
    predecessor: { versionId: activeResult.versionId, deploymentId: v.serving().id, moduleSha256: releaseHash(module),
      bindingsSha256: k1VersionBindingDigest(v.version(activeResult.versionId).bindings) },
    bindingDeltaSha256: k1WorkerDeltaDigest(nativeDelta), nativeHandoff: {
      predecessorPacketSha256: nativeRequest.predecessorPacketSha256, presenceAttemptSha256: nativeRequest.presenceAttemptSha256 } }), { keyring });
  assert.deepEqual(loadK1WorkerRoleSecrets(nativePermit, nativeDelta, () => assert.fail("native read a role file")), {});
  const proof = bindPreparedWorkerAttestation({ preparedBytes: preverifiedLaneProof(v, { nonce: randomUUID() }).bytes, permit: nativePermit, facts: v.facts(), now: NOW });
  const runNative = (operation, extra = {}) => v.run(operation, { permit: nativePermit, delta: nativeDelta, nativeRequest,
    facts: () => ({ ...v.facts(), attestation: proof }), ...extra });
  await assert.rejects(runNative("upload", { nativeRequest: { ...nativeRequest, presenceAttemptSha256: "0".repeat(64) } }), /NATIVE_HANDOFF_REFUSED/);
  await runNative("upload");
  const nativeResult = await runNative("activate");
  assert.equal(nativeResult.versionId, c341VersionIds[1]);
  assert.deepEqual(v.version(nativeResult.versionId).bindings.filter(row => [NOTICE_CHANNEL, NOTICE_KEY].includes(row.name)), emailBindings);
  const textOf = (versionId, name) => v.version(versionId).bindings.find(binding => binding.name === name).text;
  for (const name of [C341_WORKER_PURPOSE_BINDING, "CATALOG_CONTROL_SCOPED_STANDING_CONFIG", ISSUANCE_POLICY]) {
    assert.equal(textOf(nativeResult.versionId, name), textOf(activeResult.versionId, name));
  }
  assert.equal(textOf(nativeResult.versionId, "CATALOG_RECORD_CONTROL_RELEASE_ID"), nativeDelta.recordControl.releaseId);
  assert.deepEqual(v.mutations, ["upload", "upload", "activate", "upload", "activate"]);
  assert.deepEqual(ledger().c341RecoveryStages, settled.c341RecoveryStages);

  const readRollout = (permit, name) => JSON.parse(fs.readFileSync(path.join(v.root, ".release-attestations",
    "k1-worker-releases", permit.approvalId, name + ".json"), "utf8"));
  assert.deepEqual(readRollout(nativePermit, "activated").recoveryTarget, recoveryTarget);
  const signedRollback = (rollout, version, target) => {
    const upload = readRollout(rollout, "upload"), activated = readRollout(rollout, "activated");
    const signer = "catalystcash-c341-worker-rollback-v1";
    const body = { type: "catalyst-c341-worker-post-bootstrap-rollback", schemaVersion: 1,
      accountId: K1_WORKER_RELEASE_ACCOUNT, workerId: K1_WORKER_RELEASE_ID, workerName: K1_WORKER_RELEASE_NAME,
      actor: "release-writer", approvalId: "00000000-0000-4000-8000-000000002211", commit: COMMIT,
      effectiveAt: "2026-01-08T16:00:00.000Z", expiresAt: "2026-01-08T17:00:00.000Z",
      purposeCoreId: activeDelta.c341.purposeCoreId, descriptorSha256: activeDelta.c341.descriptorSha256,
      assignmentIdentity: activeDelta.c341.assignmentIdentity, lifecycleId: activeDelta.c341.lifecycleId,
      rolloutApprovalId: rollout.approvalId, rolloutPermitSha256: rollout.sha256, uploadReceiptSha256: digest(upload),
      activationReceiptSha256: digest(activated), activatedDeploymentId: activated.deploymentId,
      activated: { versionId: version.id, moduleSha256: releaseHash(module), bindingsSha256: k1VersionBindingDigest(version.bindings) },
      recoveryTarget: { versionId: target, moduleSha256: recoveryTarget.moduleSha256, bindingsSha256: recoveryTarget.bindingsSha256 },
      snapshotSha256: "d".repeat(64), pauseReceiptSha256: "e".repeat(64) };
    return verifyC341WorkerRollbackPermit({ ...pack(body), keyId: signer }, { keyring: { [signer]: keyring.test } });
  };
  const undo = permit => runC341PostBootstrapRollback({ root: v.root, permit, provider: v.provider,
    verifyMigrationStatus: async () => {}, readRollbackState: () => "d".repeat(64), clock: () => Date.parse("2026-01-08T16:20:00.000Z") });
  const alternate = "00000000-0000-4000-8000-000000000211";
  v.replaceVersion(alternate, { ...stage, id: alternate });
  await assert.rejects(undo(signedRollback(nativePermit, v.version(nativeResult.versionId), alternate)),
    /ROLLBACK_TARGET_NOT_BOUND/);
  await assert.rejects(undo(signedRollback(active, v.version(activeResult.versionId), stage.id)), /TRAFFIC_DRIFT/);
  assert.deepEqual(v.mutations, ["upload", "upload", "activate", "upload", "activate"]);
  const rolledBack = await undo(signedRollback(nativePermit, v.version(nativeResult.versionId), stage.id));
  assert.equal(rolledBack.target, stage.id);
  assert.deepEqual(v.mutations, ["upload", "upload", "activate", "upload", "activate", "rollback"]);
  assert.deepEqual(ledger().c341RecoveryStages, settled.c341RecoveryStages);
});

test("signed artifact and role delta traverse single writes and exact authenticated readbacks", async t => {
  const v = fixture(t);
  assert.equal((await v.run("upload")).state, "STAGED_HELD");
  assert.deepEqual(v.mutations, ["upload"]);
  const env = Object.fromEntries(v.stagedVersion().bindings.filter(row => row.type === "plain_text").map(row => [row.name, row.text]));
  assert.deepEqual(JSON.parse(env[ISSUANCE_POLICY]), policy);
  assert.equal(env[LEGACY_APP], "b".repeat(40));
  assert.equal(env[LEGACY_RECEIPT], "b".repeat(64));
  assert.equal(catalogControlA6AuthorityInternals.hasCaptureReleaseBinding(env, policy), true);
  assert.equal(catalogControlA6AuthorityInternals.hasCaptureReleaseBinding({ ...env, [A6_SCOPED_CAPTURE_RELEASE_BINDING]: "" }, policy), false);
  const monitor = ({ now }) => ({ ok: true, tickAt: now.toISOString() });
  assert.deepEqual(await runCatalogControlScopedOccurrenceScheduled({
    cron: "30 14 * * *", scheduledTime: Date.parse("2026-01-01T14:30:00.000Z"),
  }, env, { monitorScopedOccurrences: (_, options) => monitor(options) }), { ok: true, tickAt: "2026-01-01T14:30:00.000Z" });
  const attempt = activeReleaseAttempt({ root: v.root, destination: "worker" });
  assert.equal(attempt.workerPermitSha256, v.permit.sha256);
  assert.throws(() => confirmPublish({ root: v.root, destination: "worker", attemptId: attempt.attemptId,
    currentFacts: v.facts }), /EXACT_PERMIT/);
  assert.deepEqual(consumeStagedArtifact({ root: v.root, attemptId: attempt.attemptId, mode: "publish" }).problems,
    ["K1_WORKER_GUARDED_TRANSPORT_REQUIRED"]);
  assert.equal((await v.run("activate")).state, "DEPLOYED_ADOPTION_AND_PILOT_HELD");
  assert.equal((await v.run("rollback")).state, "ROLLED_BACK_PILOT_HELD");
  assert.deepEqual(v.mutations, ["upload", "activate", "rollback"]);
  assert.equal(v.migrationChecks(), 3);
  assert.equal(v.facts().publishedLedger.worker.state, "CONFIRMED");
  assert.ok(v.facts().consumedNonces.length);
});

test("a permit cannot install unknown operating settings or inauthentic standing approval", async t => {
  const tampered = structuredClone(policy);
  tampered.standingPolicy.reviewerAuthorization.signatureBase64 = Buffer.alloc(64).toString("base64");
  for (const operating of [
    { issuancePolicy: policy, monitorEnabled: true, cron: "0 0 * * *" },
    { issuancePolicy: { ...policy, appSnapshotCommit: "b".repeat(40) }, monitorEnabled: true },
    { issuancePolicy: tampered, monitorEnabled: true },
    null,
  ]) {
    const v = fixture(t, { operating });
    await assert.rejects(v.run("upload"), /OPERATING_BINDINGS_REFUSED/);
    assert.equal(activeReleaseAttempt({ root: v.root, destination: "worker" }), null);
    assert.deepEqual(v.mutations, []);
  }
});

test("a held monitor adds no opt-in and an unsigned monitor change refuses before staging", async t => {
  const v = fixture(t, { operating: { issuancePolicy: policy, monitorEnabled: false } });
  await assert.rejects(v.run("upload", { delta: { ...v.delta, operating: { issuancePolicy: policy, monitorEnabled: true } } }),
    /EXACT_BINDING_DELTA_REFUSED/);
  await v.run("upload");
  assert.ok(!v.stagedVersion().bindings.some(row => row.name === MONITOR_BINDING));
  const drift = fixture(t, { actualSchedules: schedules.slice(0, 3) });
  await assert.rejects(drift.run("upload"), /MONITOR_TRIGGERS_DRIFT/);
  assert.deepEqual(drift.mutations, []);
});

test("an email-held or altered permit cannot touch the scoped send credential", t => {
  const legacy = fixture(t), email = fixture(t, { operating: emailOperating });
  const read = [];
  const byFile = Object.fromEntries(Object.entries(K1_WORKER_RELEASE_ROLE_FILES)
    .map(([role, file]) => [file, email.delta.roleSecrets[role]]));
  const load = file => { read.push(file); return file === SEND_ROLE ? TEST_SEND_KEY : byFile[file]; };
  assert.deepEqual(loadK1WorkerRoleSecrets(legacy.permit, legacy.delta, load), legacy.delta.roleSecrets);
  assert.throws(() => loadK1WorkerRoleSecrets(legacy.permit, email.delta, load), /EXACT_BINDING_DELTA_REFUSED/);
  assert.throws(() => loadK1WorkerRoleSecrets(email.permit, { ...email.delta,
    operating: { ...emailOperating, notice: { ...emailNotice, providerKeyId: IDS.approval } } }, load), /EXACT_BINDING_DELTA_REFUSED/);
  assert.ok(!read.includes(SEND_ROLE));
  for (const notice of [
    { ...emailNotice, credentialReference: "/private/other-role" },
    { ...emailNotice, providerDomainId: IDS.approval },
    { ...emailNotice, permission: "full_access" },
    { ...emailNotice, extra: true },
  ]) {
    assert.throws(() => loadK1WorkerRoleSecrets(email.permit, { ...email.delta, operating: { ...emailOperating, notice } },
      () => assert.fail("invalid notice attempted a credential read")), /SCOPED_EMAIL_NOTICE_REFUSED/);
  }
  assert.deepEqual(loadK1WorkerRoleSecrets(email.permit, email.delta, load), email.delta.roleSecrets);
  assert.equal(read.at(-1), SEND_ROLE);
  assert.throws(() => loadK1WorkerRoleSecrets(email.permit, email.delta, file => file === SEND_ROLE
    ? TEST_SEND_KEY + "-wrong" : byFile[file]), /SCOPED_EMAIL_CREDENTIAL_REFUSED/);
});

test("guarded email stage binds only the exact pair and preserves one-use rollout and rollback", async t => {
  const v = fixture(t, { operating: emailOperating, loseUpload: true });
  await assert.rejects(v.run("upload"), /PROVIDER_UNCONFIRMED/);
  await assert.rejects(v.run("upload"), /UPLOAD_ALREADY_CLAIMED/);
  assert.equal((await v.run("upload", { reconcile: true })).state, "STAGED_HELD");
  const bindings = v.stagedVersion().bindings.filter(row => [NOTICE_CHANNEL, NOTICE_KEY].includes(row.name));
  assert.deepEqual(bindings, emailBindings);
  const channel = bindings[0];
  channel.text = "alert";
  await assert.rejects(v.run("activate"), /STAGED_READBACK_DRIFT/);
  channel.text = "email";
  await v.run("activate");
  await v.run("rollback");
  assert.deepEqual(v.mutations, ["upload", "activate", "rollback"]);
});

test("the guarded channel refuses a missing, wrong or preexisting email binding before any mutation", async t => {
  for (const opts of [
    { operating: { ...emailOperating, monitorEnabled: false } },
    { operating: { ...emailOperating, notice: { ...emailNotice, channel: "alert" } } },
    { operating: emailOperating, priorEmailBindings: [emailBindings[0]] },
    { operating: emailOperating, priorEmailBindings: [emailBindings[1]] },
    { priorEmailBindings: emailBindings },
  ]) {
    const v = fixture(t, opts);
    await assert.rejects(v.run("upload"), /SCOPED_EMAIL_NOTICE_REFUSED|EXACT_BINDING_DELTA_REFUSED/);
    assert.deepEqual(v.mutations, []);
  }
  const v = fixture(t, { operating: emailOperating });
  delete v.delta.roleSecrets[NOTICE_KEY];
  await assert.rejects(v.run("upload"), /EXACT_BINDING_DELTA_REFUSED/);
  assert.deepEqual(v.mutations, []);
});

test("native handoff inherits the complete approved email pair without reading a send key", async t => {
  const v = fixture(t, { native: true, priorEmailBindings: emailBindings });
  assert.deepEqual(loadK1WorkerRoleSecrets(v.permit, v.delta, () => assert.fail("native read a role file")), {});
  const proof = preverifiedLaneProof(v);
  const attestation = bindPreparedWorkerAttestation({ preparedBytes: proof.bytes, permit: v.permit, facts: v.facts(), now: NOW });
  await v.run("upload", { facts: () => ({ ...v.facts(), attestation }) });
  assert.deepEqual(v.stagedVersion().bindings.filter(row => [NOTICE_CHANNEL, NOTICE_KEY].includes(row.name)), emailBindings);
  const partial = fixture(t, { native: true, priorEmailBindings: [emailBindings[0]] });
  await assert.rejects(partial.run("upload"), /OPERATING_BINDINGS_REFUSED/);
  assert.deepEqual(partial.mutations, []);
});

test("an unknown version write is recoverable only by exact tag and may never be repeated", async t => {
  const v = fixture(t, { loseUpload: true });
  await assert.rejects(v.run("upload"), /PROVIDER_UNCONFIRMED/);
  await assert.rejects(v.run("upload"), /UPLOAD_ALREADY_CLAIMED/);
  v.clock(NOW + 60_000);
  assert.equal((await v.run("upload", { reconcile: true })).versionId, IDS.successor);
  await assert.rejects(v.run("activate"), /OUTSIDE_WINDOW/);
  assert.deepEqual(v.mutations, ["upload"]);
});

test("an unknown activation waits for readback and the existing ledger confirms only once", async t => {
  const v = fixture(t, { loseActivate: true });
  await v.run("upload");
  await assert.rejects(v.run("activate"), /PROVIDER_UNCONFIRMED/);
  assert.ok(activeReleaseAttempt({ root: v.root, destination: "worker" }));
  await assert.rejects(v.run("activate"), /ACTIVATION_ALREADY_CLAIMED/);
  await v.run("activate", { reconcile: true });
  await v.run("activate", { reconcile: true });
  assert.deepEqual(v.mutations, ["upload", "activate"]);
  assert.equal(activeReleaseAttempt({ root: v.root, destination: "worker" }), null);
});

test("retained binding drift after upload prevents staging and moving traffic", async t => {
  const v = fixture(t, { badVersion: true });
  await assert.rejects(v.run("upload"), /STAGED_READBACK_DRIFT/);
  await assert.rejects(v.run("activate"), /VERIFIED_STAGE_REQUIRED/);
  assert.deepEqual(v.mutations, ["upload"]);
});

test("the current strict migration and lane proofs are required before any reservation", async t => {
  const v = fixture(t, { denyStrict: true });
  await assert.rejects(v.run("upload"), /strict migration fixture refusal/);
  assert.equal(activeReleaseAttempt({ root: v.root, destination: "worker" }), null);
  assert.deepEqual(v.mutations, []);
});

test("claims reject altered signatures, missing adoption, modified delta, and missing lane transcripts", async t => {
  const v = fixture(t);
  const signed = pack(v.body);
  assert.throws(() => verifyK1WorkerPermit(signed), /PREPARATION_ONLY/);
  assert.throws(() => verifyK1WorkerPermit({ ...signed, body: { ...v.body, moduleSha256: "a".repeat(64) } }, { keyring }), /SIGNATURE_INVALID/);
  await assert.rejects(v.run("upload", { delta: { ...v.delta, roleSecrets: {} } }), /BINDING_DELTA_REFUSED/);
  await assert.rejects(v.run("upload", { facts: () => ({ ...v.facts(), transcriptResolver: () => null }) }), /RELEASE_PREFLIGHT_FAILED/);
  assert.deepEqual(v.mutations, []);
});

test("the approved public release pin has exact bytes, purpose and dates", t => {
  const keyId = "catalystcash-worker-expected-adoption-v1";
  assert.deepEqual(Object.keys(K1_WORKER_RELEASE_KEYS), [keyId]);
  const key = createPublicKey(K1_WORKER_RELEASE_KEYS[keyId]);
  assert.equal(key.asymmetricKeyDetails.namedCurve, "prime256v1");
  assert.equal(releaseHash(key.export({ format: "der", type: "spki" })),
    "dd31df9dd3ae36f994af88a8bd5e1b936cee4f815ba51d657cd4c601494967f0");

  const { body } = fixture(t);
  const reattribute = changes => ({ ...pack({ ...body, ...changes }), keyId });
  const dates = { effectiveAt: "2026-11-19T13:34:59.702Z", expiresAt: "2026-11-19T14:34:59.702Z" };
  assert.throws(() => verifyK1WorkerPermit(reattribute(dates)), /SIGNATURE_INVALID/);
  assert.throws(() => verifyK1WorkerPermit(reattribute({ ...dates, type: "pilot-worker-expected-adoption" })), /PERMIT_INVALID/);
  assert.throws(() => verifyK1WorkerPermit(reattribute({ ...dates, effectiveAt: "2026-11-19T13:34:59.701Z" })),
    /SIGNER_WINDOW_REFUSED/);
  assert.throws(() => verifyK1WorkerPermit(reattribute({
    effectiveAt: "2026-12-02T20:00:00.000Z", expiresAt: "2026-12-02T20:09:37.001Z",
  })), /SIGNER_WINDOW_REFUSED/);
});

test("the C341 release signer requires its own exact purpose and whole permit interval", async t => {
  const { body, root } = fixture(t, { c341Stage: true });
  const signer = "catalystcash-worker-expected-adoption-v1";
  const ring = { [signer]: keyring.test };
  const signBody = value => ({ ...pack(value), keyId: signer });
  const scope = { purposeCoreId: body.c341.purposeCoreId,
    effectiveAt: "2027-01-11T12:00:00.000Z", expiresAt: "2027-01-11T18:00:00.000Z" };
  const scoped = { ...body, effectiveAt: scope.effectiveAt, expiresAt: scope.expiresAt };
  const source = new URL("./worker-k1-release-permit.mjs", import.meta.url);
  const raw = fs.readFileSync(source, "utf8");
  const declaration = /^const C341_RELEASE_SIGNER_SCOPE = (null|Object\.freeze\(\{[^}]*\}\));$/gmu;
  const [entry, ...extra] = [...raw.matchAll(declaration)];
  assert.ok(entry && !extra.length);
  const compile = async (value, name) => {
    const contents = raw.replace(declaration, () => "const C341_RELEASE_SIGNER_SCOPE = "
      + (value ? "Object.freeze(" + JSON.stringify(value) + ")" : "null") + ";");
    const built = await build({ bundle: true, write: false, platform: "node", format: "esm",
      stdin: { contents, resolveDir: path.dirname(fileURLToPath(source)) } });
    const file = path.join(root, name + ".mjs");
    fs.writeFileSync(file, built.outputFiles[0].contents, { flag: "wx", mode: 0o600 });
    return (await import(/* @vite-ignore */ pathToFileURL(file).href)).verifyK1WorkerPermit;
  };
  const inactive = entry[1] === "null" ? verifyK1WorkerPermit : await compile(null, "inactive-signer");
  assert.throws(() => inactive(signBody(scoped), { keyring: ring }), /C341_RELEASE_SIGNER_SCOPE_REFUSED/);
  const verify = await compile(scope, "disposable-signer");
  const permitted = verify(signBody(scoped), { keyring: ring });
  assert.equal(permitted.c341.purposeCoreId, scope.purposeCoreId);
  assert.doesNotThrow(() => assertK1PermitCurrent(permitted, Date.parse(scope.effectiveAt)));
  assert.throws(() => assertK1PermitCurrent(permitted, Date.parse(scope.expiresAt)), /PERMIT_OUTSIDE_WINDOW/);
  for (const change of [
    { c341: { ...scoped.c341, purposeCoreId: "f".repeat(64) } },
    { effectiveAt: "2027-01-11T11:59:59.999Z" },
    { expiresAt: "2027-01-11T18:00:00.001Z" },
  ]) assert.throws(() => verify(signBody({ ...scoped, ...change }), { keyring: ring }), /C341_RELEASE_SIGNER_SCOPE_REFUSED/);
  assert.throws(() => verify(signBody({ ...scoped, expiresAt: "2027-01-12T12:00:00.001Z" }), { keyring: ring }),
    /PERMIT_INVALID/);
  assert.throws(() => verify({ ...signBody(scoped), keyId: "unapproved-release-test" }, { keyring: ring }), /PREPARATION_ONLY/);
  const ordinary = fixture(t).body;
  assert.throws(() => verify(signBody({ ...ordinary, effectiveAt: scope.effectiveAt, expiresAt: scope.expiresAt }),
    { keyring: ring }), /SIGNER_WINDOW_REFUSED/);
  const changedWhileSigned = { ...signBody(scoped), body: { ...scoped, moduleSha256: "0".repeat(64) } };
  assert.throws(() => verify(changedWhileSigned, { keyring: ring }), /SIGNATURE_INVALID/);
});

test("rollback is unavailable without a paused, retained baseline and expected schedules", async t => {
  const v = fixture(t);
  await v.run("upload");
  await v.run("activate");
  v.alterDurable({ paused: false, recordsSha256: "5".repeat(64), schedules });
  await assert.rejects(v.run("rollback"), /HELD_DURABLE_STATE/);
  assert.deepEqual(v.mutations, ["upload", "activate"]);
});

test("rollback refuses migration drift after activation before claiming or sending", async t => {
  const v = fixture(t);
  await v.run("upload");
  await v.run("activate");
  await assert.rejects(v.run("rollback", { verifyMigrationStatus: () => { throw new Error("migration drift after activation"); } }),
    /migration drift after activation/);
  assert.deepEqual(v.mutations, ["upload", "activate"]);
  const claim = path.join(v.root, ".release-attestations", "k1-worker-releases", v.permit.approvalId, "rollback.json");
  assert.equal(fs.existsSync(claim), false);
});

test("native handoff preserves roles and accepts only the current registered tuple and presence request", async t => {
  const drift = fixture(t, { native: true, actualSchedules: schedules.slice(0, 3) });
  await assert.rejects(drift.run("upload"), /MONITOR_TRIGGERS_DRIFT/);
  assert.equal(activeReleaseAttempt({ root: drift.root, destination: "worker" }), null);
  assert.deepEqual(drift.mutations, []);
  const v = fixture(t, { native: true });
  const request = v.nativeRequest;
  await assert.rejects(v.run("upload", { nativeRequest: { ...request, presenceAttemptSha256: "9".repeat(64) } }),
    /NATIVE_HANDOFF_REFUSED/);
  await assert.rejects(v.run("upload", { nativeRequest: { ...request, expiresAt: new Date(NOW).toISOString() } }),
    /NATIVE_HANDOFF_REFUSED/);
  assert.deepEqual(v.mutations, []);
  await assert.rejects(v.run("upload"), /RELEASE_PREFLIGHT_FAILED/);
  const unbound = preverifiedLaneProof(v);
  const attestation = bindPreparedWorkerAttestation({ preparedBytes: unbound.bytes, permit: v.permit, facts: v.facts(), now: NOW });
  const facts = () => ({ ...v.facts(), attestation });
  assert.equal(attestation.verifiedAt, unbound.original.verifiedAt);
  assert.notEqual(attestation.nonce, unbound.original.nonce);
  await v.run("upload", { facts });
  assert.equal(v.stagedVersion().bindings.find(row => row.name === ISSUANCE_POLICY)?.text, releaseCanonical(policy));
  assert.equal(v.stagedVersion().bindings.find(row => row.name === MONITOR_BINDING)?.text, "30 13 * * *,30 14 * * *");
  const activation = await v.run("activate", { facts });
  const adoptionHash = "1".repeat(64);
  const continuityHash = "2".repeat(64);
  const next = { associationSuccessorContinuitySha256: continuityHash, workerAdoption: {
    adoptedAt: new Date(NOW + 1000).toISOString(), packetSha256: adoptionHash,
    expected: { runtimeVersion: { id: activation.versionId, timestamp: new Date(NOW).toISOString() }, recordControl: request.recordControl },
    successorOf: { predecessorPacketSha256: request.predecessorPacketSha256, presenceAttemptSha256: request.presenceAttemptSha256 },
  } };
  assert.ok(workerSuccessorMatches(request, continuityHash, next, adoptionHash));
  next.workerAdoption.successorOf.presenceAttemptSha256 = "0".repeat(64);
  assert.ok(!workerSuccessorMatches(request, continuityHash, next, adoptionHash));
  assert.deepEqual(v.mutations, ["upload", "activate"]);
});

test("concurrent callers cannot reserve and upload under the same permit twice", async t => {
  const v = fixture(t);
  const results = await Promise.allSettled([v.run("upload"), v.run("upload")]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.deepEqual(v.mutations, ["upload"]);
});

test("the CLI rollback observer rejects any nonempty registry, unknown write, or active source lock", t => {
  const v = fixture(t);
  const ledger = path.join(v.root, "ledger.jsonl");
  fs.writeFileSync(ledger, "historical start\n");
  fs.writeFileSync(ledger + ".prospective-integration-attempts.jsonl", "historical journal\n");
  const counts = Object.fromEntries([...K1_PRE_BOOTSTRAP_READ_SQL.matchAll(/AS (\w+)/g)].map(match => [match[1], 0]));
  const d1 = [{ success: true, meta: { rows_written: 0, changed_db: false }, results: [counts] }];
  assert.equal(k1PreBootstrapRollbackFacts(d1, schedules, ledger).paused, true);
  counts.a6_active_authorities++;
  assert.throws(() => k1PreBootstrapRollbackFacts(d1, schedules, ledger), /POST_BOOTSTRAP/);
  counts.a6_active_authorities--;
  d1[0].meta.rows_written++;
  assert.throws(() => k1PreBootstrapRollbackFacts(d1, schedules, ledger), /POST_BOOTSTRAP/);
  d1[0].meta.rows_written--;
  fs.writeFileSync(ledger + ".lock", "fixture");
  assert.throws(() => k1PreBootstrapRollbackFacts(d1, schedules, ledger), /SOURCE_BUSY/);
});

test("unknown rollback cannot repeat and only exact durable readback reconciles it", async t => {
  const v = fixture(t, { loseRollback: true });
  await v.run("upload");
  await v.run("activate");
  await assert.rejects(v.run("rollback"), /PROVIDER_UNCONFIRMED/);
  await assert.rejects(v.run("rollback"), /ROLLBACK_ALREADY_CLAIMED/);
  v.alterDurable({ paused: true, schedules, recordsSha256: "1".repeat(64) });
  await assert.rejects(v.run("rollback", { reconcile: true }), /ROLLBACK_RECONCILIATION_REQUIRED/);
  v.alterDurable({ paused: true, schedules, recordsSha256: "5".repeat(64) });
  assert.equal((await v.run("rollback", { reconcile: true,
    verifyMigrationStatus: () => assert.fail("read-only reconciliation must not require new mutation checks") })).restoredVersionId, IDS.predecessor);
  assert.deepEqual(v.mutations, ["upload", "activate", "rollback"]);
});

function preverifiedLaneProof(v, override = {}) {
  const original = { ...v.facts().attestation, verifiedAt: new Date(NOW - 60_000).toISOString(), ...override };
  delete original.workerPermitSha256;
  return { original, bytes: Buffer.from(JSON.stringify({ type: "k1-worker-release-lane-proof-only", attestation: original })) };
}

test("prepared lane proof refuses invalid freshness or altered transcripts without rerunning lanes", t => {
  const v = fixture(t, { native: true });
  const bind = (proof, facts = v.facts()) => bindPreparedWorkerAttestation({
    preparedBytes: proof.bytes, permit: v.permit, facts, now: NOW,
  });
  assert.throws(() => bind(preverifiedLaneProof(v, { verifiedAt: new Date(NOW - 2 * 86_400_000).toISOString() })),
    /PREPARED_LANE_PROOF_REFUSED/);
  assert.throws(() => bind(preverifiedLaneProof(v, { verifiedAt: new Date(NOW - 1000).toISOString() })),
    /PREPARED_LANE_PROOF_REFUSED/);
  assert.throws(() => bind(preverifiedLaneProof(v), { ...v.facts(), transcriptResolver: () => "3".repeat(64) }),
    /PREPARED_LANE_PROOF_REFUSED/);
  const unbound = preverifiedLaneProof(v);
  const bound = bind(unbound);
  assert.equal(bound.verifiedAt, unbound.original.verifiedAt);
  assert.equal(bound.preparedLaneProofSha256, releaseHash(unbound.bytes));
  assert.equal(bound.workerPermitSha256, v.permit.sha256);
  assert.deepEqual(v.mutations, []);
});

test("C341 rolls back a quiescent liveness-only rollout after the first-day database cutoff", async t => {
  const v = fixture(t, { c341Stage: true });
  const db = new DatabaseSync(":memory:");
  t.onTestFinished(() => db.close());
  const migrations = new URL("../worker/migrations/", import.meta.url);
  for (const file of fs.readdirSync(migrations).filter(name => /^00(?:29|3[0-9])_/u.test(name)).sort()) {
    db.exec(fs.readFileSync(new URL(file, migrations), "utf8"));
  }
  const core = v.delta.c341.purposeCoreId, sourceBasis = { ...A6_C341_SOURCE_HISTORY, purposeCoreId: core };
  const capacity = a6C341FiniteCapacity(sourceBasis);
  const starts = Array.from({ length: 8 }, (_, index) => "2027-01-" + (11 + index) + "T14:00:00.000Z");
  const basis = { baselineStarts: sourceBasis.starts, baselineLines: sourceBasis.starts, baselineSha256: sourceBasis.ledgerSha256 };
  const initial = { ...finitePilotWindowsForTest({ ...basis, starts })[0], ...basis, schemaVersion: 15,
    approvalDecision: A6_C341_FINITE_PILOT_DECISION, sourceBasis, sourceRecordSha256: sourceBasis.recordSha256,
    capacityPolicySha256: hashCatalogValueSync(capacity), operatingCeilingBefore: capacity.operatingCeiling,
    operatingCeiling: sourceBasis.starts + 56, globalCeiling: capacity.globalCeiling };
  initial.transportPolicySha256 = prospectiveWindowPolicySha256(initial);
  const windows = a6FinitePilotProgrammeWindows(initial);
  const seed = finiteProgrammeAllocationForTest(windows);
  const manifest = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest-two-record.json", import.meta.url)));
  const issuer = await fixedProgrammePolicyForTest({ records: windows, sourceGroups: manifest.sourceGroups,
    allocation: { ...seed, capacity, globalCeiling: capacity.globalCeiling, ledgerPrefixRecords: sourceBasis.starts,
      ledgerPrefixStarts: sourceBasis.starts, ledgerPrefixSha256: sourceBasis.ledgerSha256, globalConsumedStarts: sourceBasis.starts,
      choiceARemainingStarts: capacity.globalCeiling - sourceBasis.starts - capacity.programmeStarts - capacity.reserveStarts } });
  const finite = issuer.policy, policyHash = await a6IssuancePolicyHash(finite);
  const lifecycleId = a6AuthorityLifecycleId(finite), authorityId = a6AuthorityId(lifecycleId, 1);
  const cohort = manifest.sourceGroups.flatMap(group => group.recordIds).sort(), cohortHash = hashCatalogValueSync(cohort);
  const assignmentIdentity = hashCatalogValueSync([authorityId, 1, finite.selectionHash, cohortHash]);
  const purpose = { ...v.delta.c341, purposeCoreId: core, lifecycleId, assignmentIdentity, mode: "ACTIVE",
    bootstrapFrom: windows[0].effectiveFrom, bootstrapUntil: windows[0].expiresAt, recoveryUntil: "2027-01-18T18:00:00.000Z",
    revokeFrom: windows[0].effectiveFrom, revokeUntil: "2027-01-18T18:00:00.000Z",
    days: windows.slice(1).map(entry => ({ date: entry.effectiveFrom.slice(0, 10), from: entry.effectiveFrom,
      monitorFrom: entry.effectiveFrom.slice(0, 10) + "T14:30:00.000Z", until: entry.expiresAt })) };
  const day = purpose.days[0], occurrence = "daily:" + day.date;
  const assignment = { assignmentIdentity, authorityId, authorityEpoch: 1, cohort, cohortHash, denominator: 341,
    owner: finite.standingPolicy.ownerPrincipalId, selectionHash: finite.selectionHash, timeZone: "America/New_York",
    windowStart: day.date, windowEnd: purpose.days.at(-1).date, inventoryBinding: { authorityId, authorityEpoch: 1, cohortHash,
      recordInventory: CURRENT_REWARDS_RECORD_INVENTORY, manifestDigest: finite.manifestDigest,
      appSnapshotCommit: finite.appSnapshotCommit, selectionHash: finite.selectionHash, genesisPolicyHash: policyHash,
      programmeRootSha256: hashCatalogValueSync(windows[0]) } };
  const liveness = await testCaptureLivenessReport({ policy: finite, policyHash, sourceGroups: manifest.sourceGroups,
    attemptId: "test-pregenesis-liveness", completedAt: "2027-01-11T14:29:00.000Z",
    judge: { credentialId: finite.roleKeys.judge.credentialId, privateKey: issuer.judge.privateKey } });
  db.prepare("INSERT INTO catalog_control_capture_liveness VALUES (?,?,?,?,?,?,?,?,?)").run(liveness.attemptId,
    finite.scope, policyHash, finite.releaseBindingHash, liveness.outcome, liveness.completedAt, "2027-01-11T14:30:00.000Z",
    releaseHash(JSON.stringify(liveness)), JSON.stringify(liveness));
  db.prepare("INSERT INTO catalog_control_scoped_occurrence_incidents VALUES (?,?,?,?,?)").run(
    assignmentIdentity, occurrence, "MISSING", day.monitorFrom, day.monitorFrom);
  db.prepare("INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity,occurrence,message,created_at,recipient,sender)"
    + " VALUES (?,?,?,?,?,?)").run(assignmentIdentity, occurrence, "SCOPED OCCURRENCE MISSING: " + occurrence + ". Fixture repair.",
    day.monitorFrom, RECIPIENT, SENDER);

  const releaseRoot = path.join(v.root, ".release-attestations");
  const rollout = path.join(releaseRoot, "k1-worker-releases", IDS.approval);
  fs.mkdirSync(rollout, { recursive: true, mode: 0o700 });
  const recoveryId = "00000000-0000-4000-8000-000000002521", recoveryApproval = "00000000-0000-4000-8000-000000002522";
  const version = (id, mode, dbId = K1_WORKER_RELEASE_DATABASE) => ({ id, main_module: "index.js",
    modules: [{ name: "index.js", content_type: "application/javascript+module", content_base64: module.toString("base64") }],
    bindings: [{ name: "DB", type: "d1", id: dbId },
      { name: C341_WORKER_PURPOSE_BINDING, type: "plain_text", text: releaseCanonical({ ...purpose, mode }) },
      { name: "CATALOG_CONTROL_SCOPED_STANDING_CONFIG", type: "plain_text", text: releaseCanonical(assignment) },
      { name: ISSUANCE_POLICY, type: "plain_text", text: releaseCanonical(finite) },
      ...(mode === "ACTIVE" ? emailBindings : [])] });
  const active = version(IDS.successor, "ACTIVE"), recovery = version(recoveryId, "RECOVERY_READ_ONLY");
  const identity = version => ({ versionId: version.id, moduleSha256: releaseHash(module),
    bindingsSha256: k1VersionBindingDigest(version.bindings) });
  const stageReceipt = { ...identity(recovery), attemptId: "worker-" + recoveryApproval, permitSha256: "6".repeat(64),
    servingDeploymentId: IDS.previousDeployment, servingVersionId: IDS.predecessor };
  const upload = { attemptId: "worker-" + IDS.approval, permitSha256: "0".repeat(64) };
  const staged = { ...upload, versionId: active.id };
  const activated = { ...staged, deploymentId: IDS.successorDeployment, recoveryTarget: { ...identity(recovery),
    approvalId: recoveryApproval, permitSha256: stageReceipt.permitSha256, receiptSha256: digest(stageReceipt) } };
  for (const [name, content] of Object.entries({ upload, staged, activated })) {
    fs.writeFileSync(path.join(rollout, name + ".json"), releaseCanonical(content), { mode: 0o600 });
  }
  fs.writeFileSync(path.join(releaseRoot, "published.json"), JSON.stringify({
    published: {}, c341RecoveryStages: { [recoveryApproval]: { receipt: stageReceipt } },
  }), { mode: 0o600 });
  const ledger = path.join(v.root, "TEST-ledger.jsonl"), bytes = Buffer.from("{}\n");
  fs.writeFileSync(ledger, bytes, { mode: 0o600 });
  fs.writeFileSync(ledger + ".prospective-integration-attempts.jsonl", bytes, { mode: 0o600 });
  const pauseReceipt = { type: "c341-observed-pilot-paused", purposeCoreId: core, assignmentIdentity, lifecycleId,
    stoppedLocalTrigger: true, schedules: [...schedules].sort(), outboxReconciled: true,
    ledgerSha256: releaseHash(bytes), journalSha256: releaseHash(bytes) };
  const body = { type: "catalyst-c341-worker-pregenesis-rollback", schemaVersion: 2,
    accountId: K1_WORKER_RELEASE_ACCOUNT, workerId: K1_WORKER_RELEASE_ID, workerName: K1_WORKER_RELEASE_NAME,
    actor: "release-writer", approvalId: "00000000-0000-4000-8000-000000002523", commit: COMMIT,
    purposeCoreId: core, descriptorSha256: purpose.descriptorSha256, assignmentIdentity, lifecycleId,
    rolloutApprovalId: IDS.approval, rolloutPermitSha256: upload.permitSha256, uploadReceiptSha256: digest(upload),
    activationReceiptSha256: digest(activated), activatedDeploymentId: activated.deploymentId,
    activated: identity(active), recoveryTarget: identity(recovery), pauseReceiptSha256: digest(pauseReceipt),
    databaseId: K1_WORKER_RELEASE_DATABASE, firstDayUntil: day.until, noticeReadbackSha256: null, soleDeploymentWriter: true,
    effectiveAt: day.until, expiresAt: "2027-01-12T17:00:00.000Z" };
  let sqlNow = body.effectiveAt;
  db.function("strftime", { varargs: true }, () => sqlNow);
  const query = db.prepare(c341PregenesisReadSql(body, policyHash));
  const { database_now: _clock, ...snapshot } = query.get();
  const signer = "catalystcash-c341-worker-rollback-v1";
  const verify = (extra = {}) => verifyC341WorkerRollbackPermit({ ...pack({ ...body,
    snapshotSha256: digest({ snapshot, pauseReceipt, noticeReadback: null, databaseId: body.databaseId, purpose }), ...extra }), keyId: signer },
  { keyring: { [signer]: keyring.test } });
  const permit = verify();
  assert.throws(() => verify({ soleDeploymentWriter: false }), /PERMIT_INVALID/);
  let served = { id: IDS.successorDeployment, versions: [{ version_id: active.id, percentage: 100 }] };
  let target = recovery, sends = 0;
  const provider = {
    readVersion: async id => id === recovery.id ? target : active, readDeployment: async () => served,
    deploy: async (id, tag) => {
      sends++;
      served = { id: IDS.restoredDeployment, versions: [{ version_id: id, percentage: 100 }], annotations: { "workers/message": tag } };
      throw new Error("TEST_LOST_PREGENESIS_ROLLBACK_ACK");
    },
  };
  const run = (reconcile = false) => runC341PostBootstrapRollback({ root: v.root, permit, provider,
    clock: () => Date.parse("2027-01-12T16:15:00.000Z"), verifyMigrationStatus: async () => {}, reconcile,
    readRollbackState: facts => c341PregenesisRollbackFacts([{ success: true, meta: { rows_written: 0, changed_db: false },
      results: [{ ...query.get() }] }], schedules, ledger, pauseReceipt, null, permit, facts) });
  sqlNow = "2027-01-12T15:59:59.999Z";
  await assert.rejects(run(), /PREGENESIS_ROLLBACK_NOT_QUIESCENT/);
  sqlNow = day.until;
  db.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status='claimed', claim_token='TEST-in-flight'").run();
  await assert.rejects(run(), /NOTICE_UNRESOLVED/);
  db.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET status='pending', claim_token=NULL").run();
  db.prepare("INSERT INTO a6_active_authorities VALUES (?,?,?,?)").run(authorityId, 1, day.until, 1);
  await assert.rejects(run(), /PREGENESIS_ROLLBACK_NOT_QUIESCENT/);
  db.prepare("DELETE FROM a6_active_authorities").run();
  target = version(recoveryId, "RECOVERY_READ_ONLY", "00000000-0000-4000-8000-000000002524");
  await assert.rejects(run(), /VERSION_DRIFT|DATABASE_OR_ASSIGNMENT_DRIFT/);
  target = recovery;
  served.versions = [{ version_id: IDS.predecessor, percentage: 100 }];
  await assert.rejects(run(), /TRAFFIC_DRIFT/);
  served.versions = [{ version_id: active.id, percentage: 100 }];
  assert.equal(sends, 0);
  await assert.rejects(run(), /TEST_LOST_PREGENESIS_ROLLBACK_ACK/);
  await assert.rejects(run(), /ROLLBACK_CLAIM_REFUSED/);
  assert.equal((await run(true)).state, "C341_ROLLED_BACK_PUBLICATION_HELD");
  assert.equal(sends, 1);
  assert.equal(db.prepare("SELECT status FROM catalog_control_scoped_occurrence_outbox").get().status, "pending");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM catalog_control_capture_liveness").get().n, 1);
});
