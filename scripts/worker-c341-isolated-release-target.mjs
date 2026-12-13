// Target-keyed release storage. The generic customer release ledger is never opened.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";
import { attestationDirectory, evaluateReleasePreflight, withLedgerLock } from "./release-preflight.mjs";
import { assertK1PermitCurrent, assertK1WorkerNativeRequest, exactKeys, readK1PrivateReleaseFile, releaseCanonical,
  releaseHash } from "./worker-k1-release-permit.mjs";
import { assertC341RollbackVersion, assertK1Predecessor, assertK1ServingDeployment, assertK1StagedVersion,
  prepareK1WorkerVersion } from "./worker-k1-release-provider.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { c341PostBootstrapReadSql, c341PostBootstrapRollbackFacts, c341PregenesisReadSql,
  c341PregenesisRollbackFacts } from "./worker-k1-release-rollback.mjs";
import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { compiledC341IsolatedTarget } from "../shared/c341IsolatedPilotTarget.js";

const HASH = /^[a-f0-9]{64}$/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const sha = value => releaseHash(releaseCanonical(value));
const fail = code => { throw new Error("K1_WORKER_ISOLATED_" + code); };
const same = (left, right) => releaseCanonical(left) === releaseCanonical(right);
const SIG_ROSTER = Object.freeze(["0029", "0032", "0033", "0034", "0035", "0036", "0037", "0038", "0039"]);
const SCHEMA_SQL = "SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'"
  + " AND name NOT IN ('_cf_KV', 'd1_migrations') ORDER BY type,name";
const TICK_SNAPSHOT_SQL = "SELECT * FROM c341_pilot_monitor_ticks ORDER BY target_sha256,purpose_core_id,assignment_identity,occurrence";
const scheduleMatch = (target, received) => Array.isArray(received) && same([...received].sort(), [...target.schedules].sort());

function secureDirectory(directory) {
  const info = fs.lstatSync(directory);
  if (fs.realpathSync(directory) !== directory || !info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077) {
    fail("CUSTODY_REFUSED");
  }
  return directory;
}

function read(directory, name, optional = false) {
  try {
    return JSON.parse(readK1PrivateReleaseFile(path.join(directory, name + ".json"), 128 * 1024));
  } catch (error) {
    if (optional && error.code === "ENOENT") return null;
    throw error;
  }
}

function write(directory, name, record) {
  const file = path.join(directory, name + ".json");
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeFileSync(fd, releaseCanonical(record) + "\n");
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  const dir = fs.openSync(directory, "r");
  try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
}

const releaseLocked = (directory, task) => withLedgerLock(directory, task, { attempts: 1, lockName: "isolated-release.lock" });

function assertNoUnsettled(directory) {
  const unsettled = fs.readdirSync(directory).filter(name => /^(?:[a-f0-9-]{36}-(?:upload|activate|stop))\.json$/u.test(name))
    .some(name => read(directory, name.slice(0, -5) + "-receipt", true) === null);
  if (unsettled) fail("UNRECONCILED_EFFECT");
}

function settle(directory, name, record) {
  const saved = read(directory, name, true);
  if (saved === null) write(directory, name, record);
  else if (!same(saved, record)) fail("RECEIPT_DRIFT");
}

/** Derive the schema from only the approved tracked bytes and query the exact target. */
export function c341IsolatedDatabaseProof(root, target, inputs) {
  const migrations = Object.keys(inputs.files).filter(name =>
    SIG_ROSTER.some(prefix => name.startsWith("worker/migrations/" + prefix + "_") && name.endsWith(".sql")));
  const identity = "worker/pilot-migrations/0040_c341_isolated_pilot_identity_and_tick.sql";
  if (migrations.length !== SIG_ROSTER.length || SIG_ROSTER.some(prefix =>
    migrations.filter(name => name.startsWith("worker/migrations/" + prefix + "_")).length !== 1)
    || !inputs.files[identity]) fail("MIGRATION_ROSTER_REFUSED");
  const names = [...migrations.sort(), identity];
  if (sha(names.map(name => [name, inputs.files[name].sha256])) !== target.migrationSha256) fail("MIGRATION_ROSTER_DRIFT");
  const db = new DatabaseSync(":memory:");
  try {
    for (const name of names) {
      const bytes = fs.readFileSync(path.join(root, name));
      if (releaseHash(bytes) !== inputs.files[name].sha256) fail("MIGRATION_BYTES_DRIFT");
      db.exec(bytes.toString("utf8"));
    }
    const schema = db.prepare(SCHEMA_SQL).all().map(row => ({ ...row }));
    const tables = schema.filter(row => row.type === "table" && row.name !== "c341_pilot_database_identity").map(row => row.name);
    if (!tables.length || tables.some(name => !/^[a-z0-9_]+$/u.test(name))) fail("MIGRATION_SCHEMA_REFUSED");
    const countSql = "SELECT " + tables.map(table => "(SELECT COUNT(*) FROM " + table + ") AS " + table).join(",");
    return async (provider, requireClean) => {
      const read = async sql => {
        const result = await provider.readC341Database(sql);
        const [entry] = Array.isArray(result) ? result : [];
        if (result?.length !== 1 || entry?.success !== true || !Array.isArray(entry.results)
          || entry.meta?.rows_written !== 0 || entry.meta?.changed_db !== false) fail("DATABASE_READBACK_REFUSED");
        return entry.results;
      };
      if (!same(await read(SCHEMA_SQL), schema)
        || !same(await read("SELECT singleton,target_sha256 FROM c341_pilot_database_identity"), [{ singleton: 1, target_sha256: target.targetDigest }])
        || (requireClean && !same(await read(countSql), [Object.fromEntries(tables.map(name => [name, 0]))]))) {
        fail("DATABASE_BASIS_DRIFT");
      }
    };
  } finally { db.close(); }
}

function verifyNetworkReadback(directory, target, permit, now, reconcile) {
  const proof = read(directory, permit.approvalId + "-network-readback");
  if (!exactKeys(proof, ["type", "targetDigest", "origin", "routes", "customDomains", "soleDeploymentWriter",
    "providerReadbackSha256", "verifiedAt"])
    || proof.type !== "C341_ISOLATED_NETWORK_READBACK" || proof.targetDigest !== target.targetDigest || proof.origin !== target.origin
    || !same(proof.routes, []) || !same(proof.customDomains, []) || proof.soleDeploymentWriter !== true
    || !HASH.test(proof.providerReadbackSha256) || !Number.isFinite(Date.parse(proof.verifiedAt))
    || proof.verifiedAt !== new Date(proof.verifiedAt).toISOString()
    || proof.verifiedAt > permit.effectiveAt || (!reconcile && (now - Date.parse(proof.verifiedAt) > 60 * 60_000))
    || sha(proof) !== (permit.c341 ?? permit).networkReadbackSha256) fail("NETWORK_ISOLATION_PROOF_REQUIRED");
}

function targetFor(permit) {
  const target = compiledC341IsolatedTarget();
  if (!target || permit.c341?.targetDigest !== target.targetDigest || permit.c341?.purposeCoreId !== target.purposeCoreId
    || ["accountId", "workerId", "workerName"].some(key => permit[key] !== target[key])
    || !HASH.test(permit.sha256) || !HASH.test(permit.c341.attestationSha256) || !UUID.test(permit.approvalId)) fail("RELEASE_HELD");
  return target;
}

function inspectAttestation(directory, target, permit, now, checkAge) {
  const raw = readK1PrivateReleaseFile(path.join(directory, permit.approvalId + "-attestation.json"), 128 * 1024);
  if (releaseHash(raw) !== permit.c341.attestationSha256) fail("ATTESTATION_DRIFT");
  const proof = JSON.parse(raw);
  if (!exactKeys(proof, ["type", "targetDigest", "attestation", "preparedLaneProofSha256"])
    || proof.type !== "C341_ISOLATED_RELEASE_ATTESTATION" || proof.targetDigest !== target.targetDigest
    || proof.attestation?.destination !== "c341-isolated:" + target.targetDigest || proof.attestation.actor !== permit.actor
    || !/^[a-f0-9]{32}$/u.test(proof.attestation.nonce)
    || (permit.nativeHandoff ? !HASH.test(proof.preparedLaneProofSha256) : proof.preparedLaneProofSha256 !== null)
    || Date.parse(proof.attestation.verifiedAt) > Date.parse(permit.effectiveAt)) fail("ATTESTATION_REFUSED");
  // Apply the same pure Worker lane rules to the isolated inputs. There is no customer I/O.
  const attestation = { ...proof.attestation, destination: "worker" };
  if (!evaluateReleasePreflight({ destination: "worker", attestation, head: permit.commit, releaseRootCommit: permit.commit,
    headContainsReleaseRoot: true, actualContentHash: permit.bundleSha256,
    now: checkAge ? new Date(now).toISOString() : attestation.verifiedAt,
    transcriptResolver: entry => {
      if (!/^[a-z0-9-]+\.log$/u.test(entry.transcriptPath)) return null;
      return releaseHash(readK1PrivateReleaseFile(path.join(directory, entry.transcriptPath), 32 * 1024 * 1024));
    } }).ok) fail("ATTESTATION_REFUSED");
  return proof;
}

export function inspectC341IsolatedRelease({ root, permit, operation, reconcile = false, clock = Date.now }) {
  const target = targetFor(permit);
  if (!["upload", "activate"].includes(operation) || !permit.operations?.includes(operation)) fail("OPERATION_REFUSED");
  if (!reconcile) assertK1PermitCurrent(permit, clock());
  const directory = secureDirectory(path.join(attestationDirectory(root), "c341-isolated", target.targetDigest));
  const inert = read(directory, "inert-predecessor");
  if (!exactKeys(inert, ["type", "accountId", "workerId", "workerName", "origin", "databaseId", "rateLimiterNamespaceId",
    "predecessor", "publicRoutes", "providerReadbackSha256"]) || inert.type !== "C341_VERIFIED_INERT_PREDECESSOR"
    || ["accountId", "workerId", "workerName", "origin", "databaseId", "rateLimiterNamespaceId"].some(key => inert[key] !== target[key])
    || !Array.isArray(inert.publicRoutes) || inert.publicRoutes.length !== 0 || !HASH.test(inert.providerReadbackSha256)
    || sha(inert) !== target.inertBasisSha256 || (!permit.nativeHandoff && !same(inert.predecessor, permit.predecessor))) {
    fail("INERT_PREDECESSOR_REFUSED");
  }
  verifyNetworkReadback(directory, target, permit, clock(), reconcile);
  const inputs = captureExactInputs(root, permit.commit);
  const module = readK1PrivateReleaseFile(path.join(directory, "pilot-" + permit.commit + ".js"), 12 * 1024 * 1024);
  const config = { targetDigest: target.targetDigest, entry: "worker/src/c341Pilot.js", databaseId: target.databaseId,
    rateLimiterNamespaceId: target.rateLimiterNamespaceId, origin: target.origin, schedules: target.schedules,
    routesSha256: target.routesSha256, migrationSha256: target.migrationSha256 };
  if (inputs.digest !== permit.sourceSha256 || sha(config) !== permit.stagedConfigSha256
    || releaseHash(module) !== permit.moduleSha256
    || sha({ sourceSha256: inputs.digest, configSha256: sha(config), moduleSha256: releaseHash(module) }) !== permit.bundleSha256) {
    fail("ARTIFACT_DRIFT");
  }
  const attestation = inspectAttestation(directory, target, permit, clock(), !reconcile);
  return { directory, target, module, nonce: attestation.attestation.nonce,
    verifyDatabase: c341IsolatedDatabaseProof(root, target, inputs) };
}

export async function runC341IsolatedRelease({ root, permit, operation, reconcile = false, provider,
  delta, nativeRequest = null, verifyProtectedHead, clock = Date.now }) {
  const inspect = () => inspectC341IsolatedRelease({ root, permit, operation, reconcile, clock });
  const { directory, target, module, nonce, verifyDatabase } = inspect();
  if (typeof verifyProtectedHead !== "function") fail("PROVIDER_PROOF_REQUIRED");
  verifyProtectedHead();
  assertK1WorkerNativeRequest(permit, nativeRequest, delta.recordControl);
  const claimFile = permit.approvalId + "-" + operation;
  const nonceFile = "nonce-" + nonce;
  const resultFile = claimFile + "-receipt";
  const tag = "k1-" + permit.approvalId;
  const claim = { targetDigest: target.targetDigest, permitSha256: permit.sha256, commit: permit.commit,
    actor: permit.actor, nonce, operation, tag };
  const predecessor = await provider.readVersion(permit.predecessor.versionId);
  assertK1Predecessor(permit, predecessor);
  const plan = await prepareK1WorkerVersion({ permit, predecessor, module, delta, tag });
  const checkServing = async expected => {
    const deployment = await provider.readDeployment();
    assertK1ServingDeployment(deployment, expected.versionId, expected.deploymentId);
    if (!scheduleMatch(target, await provider.readSchedules())) fail("SCHEDULE_DRIFT");
    return deployment;
  };
  const checkVersion = async versionId => assertK1StagedVersion(permit, await provider.readVersion(versionId), plan, versionId);
  const snapshot = () => verifyDatabase(provider, !permit.nativeHandoff && !reconcile);
  const previous = read(directory, permit.approvalId + "-upload-receipt", true);
  if (operation === "activate" && (!previous || previous.permitSha256 !== permit.sha256
    || previous.targetDigest !== target.targetDigest || previous.mode !== "ACTIVE"
    || previous.moduleSha256 !== permit.moduleSha256 || previous.bindingsSha256 !== plan.bindingsSha256)) fail("STAGE_REQUIRED");
  const recovery = permit.c341.recoveryTarget;
  if (operation === "activate") {
    if (!recovery || !UUID.test(recovery.approvalId)) fail("RECOVERY_REQUIRED");
    const staged = read(directory, recovery.approvalId + "-upload-receipt");
    if (!staged || sha(staged) !== recovery.receiptSha256 || staged.targetDigest !== target.targetDigest
      || staged.mode !== "RECOVERY_READ_ONLY" || staged.commit !== permit.commit
      || ["versionId", "permitSha256", "moduleSha256", "bindingsSha256"].some(key => staged[key] !== recovery[key])) {
      fail("RECOVERY_DRIFT");
    }
    assertC341RollbackVersion({ ...delta.c341, purpose: delta.c341 }, recovery,
      await provider.readVersion(recovery.versionId), "RECOVERY_READ_ONLY");
    await checkVersion(previous.versionId);
  }
  if (!reconcile) {
    await snapshot();
    await checkServing(permit.predecessor);
    verifyProtectedHead();
    inspect();
  }
  releaseLocked(directory, () => {
    const saved = read(directory, claimFile, true);
    const reservation = { permitSha256: permit.sha256, targetDigest: target.targetDigest, nonce };
    const used = read(directory, nonceFile, true);
    if (reconcile) {
      if (!same(saved, claim) || !same(used, reservation)) fail("RECONCILIATION_UNBOUND");
      return;
    }
    assertNoUnsettled(directory);
    if (saved || (operation === "upload" ? used !== null : !same(used, reservation))) fail("CLAIM_REFUSED");
    assertK1PermitCurrent(permit, clock());
    if (used === null) write(directory, nonceFile, reservation);
    write(directory, claimFile, claim);
  });
  if (!reconcile) assertK1PermitCurrent(permit, clock());
  if (operation === "upload") {
    const versionId = reconcile ? await provider.findStagedVersion(tag) : (await provider.upload(plan.payload)).id;
    await checkVersion(versionId);
    await checkServing(permit.predecessor);
    await snapshot();
    const receipt = { ...claim, mode: permit.c341.mode, versionId, moduleSha256: permit.moduleSha256,
      bindingsSha256: plan.bindingsSha256, servingDeploymentId: permit.predecessor.deploymentId };
    releaseLocked(directory, () => settle(directory, resultFile, receipt));
    return { state: "ISOLATED_STAGED_HELD", ...receipt };
  }
  if (!reconcile) await provider.deploy(previous.versionId, tag);
  const deployment = await checkServing({ versionId: previous.versionId });
  if (deployment.id === permit.predecessor.deploymentId || deployment.annotations?.["workers/message"] !== tag) fail("ACTIVATION_DRIFT");
  await checkVersion(previous.versionId);
  await snapshot();
  const receipt = { ...previous, ...claim, deploymentId: deployment.id, recoveryTarget: recovery };
  releaseLocked(directory, () => settle(directory, resultFile, receipt));
  return { state: "ISOLATED_DEPLOYED_ADOPTION_AND_PILOT_HELD", ...receipt };
}

export function inspectC341IsolatedStop({ root, permit, reconcile, clock = Date.now }) {
  const target = compiledC341IsolatedTarget();
  if (!target || permit.targetDigest !== target.targetDigest || permit.purposeCoreId !== target.purposeCoreId
    || ["accountId", "workerId", "workerName", "databaseId"].some(key => permit[key] !== target[key])
    || !UUID.test(permit.rolloutApprovalId) || !UUID.test(permit.approvalId) || !HASH.test(permit.sha256)
    || !HASH.test(permit.tickStateSha256)) fail("STOP_HELD");
  if (!reconcile) assertK1PermitCurrent(permit, clock());
  const directory = secureDirectory(path.join(attestationDirectory(root), "c341-isolated", target.targetDigest));
  verifyNetworkReadback(directory, target, permit, clock(), reconcile);
  const verifyDatabase = c341IsolatedDatabaseProof(root, target, captureExactInputs(root, permit.commit));
  const originalClaim = read(directory, permit.rolloutApprovalId + "-upload");
  const activated = read(directory, permit.rolloutApprovalId + "-activate-receipt");
  const recovery = activated?.recoveryTarget;
  if (!recovery || !UUID.test(recovery.approvalId) || sha(originalClaim) !== permit.uploadReceiptSha256
    || sha(activated) !== permit.activationReceiptSha256 || activated.commit !== permit.commit
    || activated.permitSha256 !== permit.rolloutPermitSha256 || activated.targetDigest !== permit.targetDigest
    || activated.deploymentId !== permit.activatedDeploymentId
    || ["versionId", "moduleSha256", "bindingsSha256"].some(key => activated[key] !== permit.activated[key]
      || recovery[key] !== permit.recoveryTarget[key])) fail("ORIGINAL_ROLLOUT_DRIFT");
  const staged = read(directory, recovery.approvalId + "-upload-receipt");
  if (sha(staged) !== recovery.receiptSha256 || staged.targetDigest !== permit.targetDigest
    || staged.mode !== "RECOVERY_READ_ONLY" || staged.permitSha256 !== recovery.permitSha256) fail("RECOVERY_DRIFT");
  return { directory, target, verifyDatabase };
}

export async function runC341IsolatedStop({ root, permit, provider, reconcile, verifyProtectedHead, pauseReceipt,
  noticeReadback = null, clock = Date.now }) {
  const inspect = () => inspectC341IsolatedStop({ root, permit, reconcile, clock });
  const { directory, target, verifyDatabase } = inspect();
  const claimFile = permit.approvalId + "-stop";
  const resultFile = claimFile + "-receipt";
  const tag = "k1-" + permit.approvalId + "-rollback";
  const claim = { permitSha256: permit.sha256, snapshotSha256: permit.snapshotSha256, tickStateSha256: permit.tickStateSha256,
    from: permit.activatedDeploymentId, to: permit.recoveryTarget.versionId, targetDigest: permit.targetDigest, tag };
  verifyProtectedHead();
  const active = assertC341RollbackVersion(permit, permit.activated, await provider.readVersion(permit.activated.versionId), "ACTIVE");
  const checkRecovery = async () => assertC341RollbackVersion(permit, permit.recoveryTarget,
    await provider.readVersion(permit.recoveryTarget.versionId), "RECOVERY_READ_ONLY");
  const verifyState = async () => {
    await verifyDatabase(provider, false);
    const schedules = await provider.readSchedules();
    if (!scheduleMatch(target, schedules)) fail("SCHEDULE_DRIFT");
    const results = await provider.readC341Database(TICK_SNAPSHOT_SQL);
    const [entry] = Array.isArray(results) ? results : [];
    if (results?.length !== 1 || entry?.success !== true || entry.meta?.rows_written !== 0
      || entry.meta?.changed_db !== false || !Array.isArray(entry.results)
      || entry.results.some(row => row.target_sha256 !== permit.targetDigest || row.purpose_core_id !== permit.purposeCoreId
        || row.assignment_identity !== permit.assignmentIdentity)
      || sha(entry.results) !== permit.tickStateSha256) fail("STOP_TICK_STATE_DRIFT");
    const snapshot = active ? await c341PregenesisRollbackFacts(await provider.readC341Database(
      c341PregenesisReadSql(permit, await a6IssuancePolicyHash(active.policy))), schedules, APPROVED_ACQUISITION_LEDGER,
    pauseReceipt, noticeReadback, permit, active)
      : c341PostBootstrapRollbackFacts(await provider.readC341Database(c341PostBootstrapReadSql(permit)),
        schedules, APPROVED_ACQUISITION_LEDGER, pauseReceipt, permit);
    if (snapshot !== permit.snapshotSha256) fail("STOP_SNAPSHOT_DRIFT");
  };
  const recovery = await checkRecovery();
  if (active && (!recovery || active.databaseId !== recovery.databaseId
    || !same(active.purpose, { ...recovery.purpose, mode: "ACTIVE" }))) fail("STOP_RECOVERY_DRIFT");
  if (!reconcile) {
    await verifyState();
    assertK1ServingDeployment(await provider.readDeployment(), permit.activated.versionId, permit.activatedDeploymentId);
    verifyProtectedHead();
    inspect();
  }
  releaseLocked(directory, () => {
    const saved = read(directory, claimFile, true);
    if (reconcile) {
      if (!same(saved, claim)) fail("RECONCILIATION_UNBOUND");
    } else {
      assertNoUnsettled(directory);
      if (saved) fail("CLAIM_REFUSED");
      assertK1PermitCurrent(permit, clock());
      write(directory, claimFile, claim);
    }
  });
  if (!reconcile) {
    assertK1PermitCurrent(permit, clock());
    await provider.deploy(permit.recoveryTarget.versionId, tag);
  }
  const deployment = await provider.readDeployment();
  assertK1ServingDeployment(deployment, permit.recoveryTarget.versionId);
  if (deployment.id === permit.activatedDeploymentId || deployment.annotations?.["workers/message"] !== tag) fail("STOP_TRAFFIC_DRIFT");
  await checkRecovery();
  await verifyState();
  const receipt = { ...claim, deploymentId: deployment.id, state: "ISOLATED_RECOVERY_READ_ONLY" };
  releaseLocked(directory, () => settle(directory, resultFile, receipt));
  return receipt;
}
