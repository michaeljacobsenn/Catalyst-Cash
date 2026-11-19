import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { CURRENT_REWARDS_RECORD_INVENTORY } from "../shared/rewardsRecordInventoryContracts.js";
import { a6PilotScope } from "../shared/a6PilotScopes.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { bindPreparedWorkerAttestation, buildAttestation } from "./release-attest.mjs";
import { activeReleaseAttempt, confirmPublish } from "./release-preflight.mjs";
import { consumeStagedArtifact } from "./release-artifact.mjs";
import { stagedConfigFrom } from "./release-artifact-contract.mjs";
import { K1_WORKER_RELEASE_ACCOUNT, K1_WORKER_RELEASE_ID, K1_WORKER_RELEASE_KEYS, K1_WORKER_RELEASE_NAME, releaseCanonical, releaseHash,
  verifyK1WorkerPermit } from "./worker-k1-release-permit.mjs";
import { createK1WorkerProvider, k1VersionBindingDigest, k1WorkerDeltaDigest, K1_WORKER_RELEASE_ROLES }
  from "./worker-k1-release-provider.mjs";
import { runK1WorkerRelease } from "./worker-k1-release.mjs";
import { workerSuccessorMatches } from "./freshness-pilot-protected-context.mjs";
import { K1_PRE_BOOTSTRAP_READ_SQL, k1PreBootstrapRollbackFacts } from "./worker-k1-release-rollback.mjs";

const NOW = Date.parse("2026-01-01T13:00:00.000Z");
const CREDS = "disposable-test-provider-value-" + "s".repeat(15);
const IDS = {
  predecessor: "00000000-0000-4000-8000-000000000207", successor: "00000000-0000-4000-8000-000000000208",
  previousDeployment: "00000000-0000-4000-8000-000000001207", successorDeployment: "00000000-0000-4000-8000-000000001208",
  restoredDeployment: "00000000-0000-4000-8000-000000001209", approval: "00000000-0000-4000-8000-000000002207",
};
const COMMIT = "a".repeat(40);
const SOURCE_CONFIG = 'main = "src/index.js"\n';
const module = Buffer.from("new exact worker test fixture");
const digest = data => releaseHash(releaseCanonical(data));
const schedules = ["0 4 * * *", "17 * * * *", "30 13 * * *", "30 14 * * *"];
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const keyring = { test: publicKey.export({ format: "pem", type: "spki" }) };
const pack = body => ({ body, keyId: "test", signature: sign("sha256", Buffer.from(releaseCanonical(body)),
  { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url") });

function fixture(t, { loseUpload = false, loseActivate = false, loseRollback = false, badVersion = false, denyStrict = false, native = false } = {}) {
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
    ],
  };
  if (native) predecessor.bindings.push(...K1_WORKER_RELEASE_ROLES.map(name => ({ name, type: "secret_text" })));
  const cohort = [...a6PilotScope("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY").recordIds];
  const cohortHash = hashCatalogValueSync([...cohort].sort());
  const selectionHash = "b".repeat(64), authorityId = "test-authority", authorityEpoch = 1;
  const assignment = { authorityId, authorityEpoch, cohort, cohortHash, denominator: 341, owner: "test-owner", selectionHash,
    timeZone: "America/New_York", windowEnd: "2026-01-08", windowStart: "2026-01-01",
    assignmentIdentity: hashCatalogValueSync([authorityId, authorityEpoch, selectionHash, cohortHash]),
    inventoryBinding: { recordInventory: CURRENT_REWARDS_RECORD_INVENTORY, authorityId, authorityEpoch, selectionHash, cohortHash,
      authorityHash: "c".repeat(64), manifestDigest: "d".repeat(64), appSnapshotCommit: COMMIT } };
  const delta = { assignment,
    recordControl: { releaseId: "test-release", bundleCanonicalHash: "1".repeat(64), manifestBytesHash: "2".repeat(64),
      planCanonicalHash: "3".repeat(64), controlContractHash: "4".repeat(64), enforcementBundleHash: "5".repeat(64) },
    roleSecrets: native ? {} : Object.fromEntries(K1_WORKER_RELEASE_ROLES.map((name, i) => [name, ("disposable-different-" + i).repeat(3)])),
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
  const permit = verifyK1WorkerPermit(pack(body), { keyring });
  let serving = { id: IDS.previousDeployment, created_on: "2025-12-31T13:00:00.000Z",
    versions: [{ version_id: IDS.predecessor, percentage: 100 }] };
  let successor;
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
      if (request.pathname.endsWith("/deployments")) return ok({ deployments: [serving] });
      if (request.pathname.endsWith("/versions")) return ok(successor ? [successor] : []);
      if (request.pathname.endsWith(IDS.predecessor)) return ok(predecessor);
      if (request.pathname.endsWith(IDS.successor)) return ok(successor);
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
          assert.equal(v.version_id, IDS.predecessor);
          return predecessor.bindings.find(row => row.name === v.name);
        }
        return v.type === "secret_text" ? { name: v.name, type: v.type } : v;
      });
      successor = { ...payload, id: IDS.successor, urls: [], bindings };
      if (badVersion) successor.bindings = successor.bindings.filter(b => b.name !== "EXISTING_ROLE");
      mutations.push("upload");
      return loseUpload ? new Response(null, { status: 503 }) : ok({ id: IDS.successor });
    }
    assert.ok(request.pathname.endsWith("/deployments"));
    assert.equal(payload.strategy, "percentage");
    assert.equal(payload.versions.length, 1);
    assert.equal(payload.versions[0].percentage, 100);
    const target = payload.versions[0].version_id;
    assert.ok([IDS.predecessor, IDS.successor].includes(target));
    const activating = target === IDS.successor;
    mutations.push(activating ? "activate" : "rollback");
    serving = { ...payload, id: activating ? IDS.successorDeployment : IDS.restoredDeployment,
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
  return { root, permit, body, delta, facts, mutations, run, nativeRequest, clock: time => { ms = time; }, migrationChecks: () => migrationChecks,
    alterDurable: value => { durable = value; } };
}

test("signed artifact and role delta traverse single writes and exact authenticated readbacks", async t => {
  const v = fixture(t);
  assert.equal((await v.run("upload")).state, "STAGED_HELD");
  assert.deepEqual(v.mutations, ["upload"]);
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
