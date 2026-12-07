// K2 fixture authorities are limited to the separately authenticated disposable TEST floors.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { signCatalogEnvelope, canonicalCatalogJson } from "../../shared/catalogEnvelopeSignature.js";
import { a6IssuancePolicyHash } from "../../shared/a6BoundedPilotAuthority.js";
import { a6AuthorityControlHash, verifySignedA6AuthorityControl } from "../../shared/a6AuthorityRevocation.js";
import { buildA6AuthorityControlRequest, buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } from "../a6-authority-issuance.mjs";
import { applyA6AuthorityControl, assertA6AuthorityNotRevoked, initializeA6AuthorityRevocationFloor,
  loadA6AuthorityRevocationFloor } from "../a6-authority-revocation-floor.mjs";
import { signTestStandingPolicy } from "./a6-standing-test-signer.mjs";
import { authenticateScopedAuthorityPair } from "./scoped-authority-pair.mjs";
import { verifyCurrent884AnchorArtifacts } from "./current884-anchor-fixture.mjs";
import { c339RetainedPhaseRoot, c339ScopedExecutionPath, readC339RetainedHistoricalPrediction, readC339RetainedHistoricalReportBinding,
  requireC339RetainedStatusBeforeEpochChange } from "./c339-k2-retained-test-recovery.mjs";

export const C339_K2_SCOPED_TEST_SCENARIO = "SCOPED_REPORT";
const pairedAuthorities = new WeakMap();
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw Object.assign(new TypeError(code), { code }); };
const floorRoot = stateRoot => path.join(stateRoot, "a6-authority-revocations");
const contextSymbol = Symbol.for("CatalystCash.current884.runtimeTest");

function protectedDirectory(root, directory) {
  const info = fs.lstatSync(directory);
  if (!directory.startsWith(root + path.sep) || fs.realpathSync(directory) !== directory
    || !info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700)
    fail("C339_TEST_AUTHORITY_DIRECTORY_REFUSED");
}

function readProtected(root, file, mode) {
  if (!file.startsWith(root + path.sep) || fs.realpathSync(file) !== file) fail("C339_TEST_AUTHORITY_PATH_REFUSED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.uid !== BigInt(process.getuid())
      || (before.mode & 0o777n) !== BigInt(mode) || before.size < 1n || before.size > 4n * 1024n * 1024n)
      fail("C339_TEST_AUTHORITY_FILE_REFUSED");
    const bytes = fs.readFileSync(fd);
    const identity = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.mode].map(String);
    const original = identity(before);
    if (JSON.stringify(original) !== JSON.stringify(identity(fs.lstatSync(file, { bigint: true }))))
      fail("C339_TEST_AUTHORITY_FILE_CHANGED");
    return { bytes, sha256: hash(bytes), identity: original };
  } finally { fs.closeSync(fd); }
}

function writeNew(file, value) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}

function fixtureRoot(c) {
  const info = fs.lstatSync(c.root);
  if (c.mode !== "OFFLINE_QUALIFICATION" || c.counted !== false || c.authorizedStarts !== 0
    || c.operationalAuthorization !== false || c.anchor?.scopedOwner?.profile !== "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY"
    || !c.root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(c.root).startsWith("bounded-offline-current884-") || fs.realpathSync(c.root) !== c.root
    || !info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700)
    fail("C339_TEST_AUTHORITY_FIXTURE_REFUSED");
  return c.root;
}

function nativeDriver(c) {
  if (c !== globalThis[contextSymbol] || c.role !== "native-driver" || !Object.isFrozen(c)
    || c.anchor.k2TestScenario !== C339_K2_SCOPED_TEST_SCENARIO || c.anchor.k2ObservedFullRegistration !== true
    || c.nativeGuardLedgerIdentity?.domain !== "ORIGINAL_CANONICAL_IDENTITY_ONLY_NO_GRANT_OR_LEDGER_READ")
    fail("C339_TEST_AUTHORITY_DRIVER_REFUSED");
  return fixtureRoot(c);
}

/** The existing C217 fixture supplied the closed ledger, tuple, roles and policy data. */
export async function prepareC339ScopedTestPolicy({ context: c, config, policy }) {
  const root = fixtureRoot(c);
  if (config.signingPath !== "K2_DELEGATED" || config.activation !== "INACTIVE"
    || config.stateRoot !== c.anchor.stateRoot || config.ledgerPath !== c.anchor.ledgerPath || config.ownerEpoch !== 1
    || policy.stateRoot !== config.stateRoot || policy.ledgerPath !== config.ledgerPath
    || policy.allocation.globalConsumedStarts !== 886 || policy.allocation.futurePilotStarts !== 4
    || policy.allocation.futureGroupStarts.join(",") !== "2,2"
    || policy.allocation.ledgerPrefixSha256 !== hash(readProtected(root, config.ledgerPath, 0o600).bytes))
    fail("C339_TEST_AUTHORITY_POLICY_REFUSED");
  const stateRoot = path.join(root, "scoped-admission-state");
  fs.mkdirSync(stateRoot, { mode: 0o700 });
  const scopedPolicy = { ...policy, stateRoot, standingPolicy: { pending: true } };
  const { effectiveFrom, expiresAt } = c.data.descriptor.testCapacity;
  scopedPolicy.standingPolicy = await signTestStandingPolicy(scopedPolicy, {
    now: new Date(), owner: config.ownerPrincipalId, windowStart: effectiveFrom, windowEnd: expiresAt, maxRenewals: 1,
  });
  return scopedPolicy;
}

async function signDisposable(root, name, publicPin, keyId, value) {
  const key = readProtected(root, path.join(root, "scoped-" + name + "-test-key.der"), 0o400).bytes;
  try {
    const privateKey = crypto.createPrivateKey({ key, format: "der", type: "pkcs8" });
    const computed = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64url");
    if (computed !== publicPin) fail("C339_TEST_AUTHORITY_SIGNER_REFUSED");
    return await signCatalogEnvelope(value, { keyId, privateKeyPkcs8: key.toString("base64url") });
  } finally { key.fill(0); }
}

/** Exclusive provisioning inside the verified native-driver. No authority can leave its root. */
export async function provisionC339ScopedTestAuthority({ context: c, config, contexts }) {
  const root = nativeDriver(c), a = c.anchor;
  if (pairedAuthorities.has(c) || config.signingPath !== "K2_DELEGATED" || config.activation !== "INACTIVE"
    || config.stateRoot !== a.stateRoot || config.ledgerPath !== a.ledgerPath
    || config.revocation?.policyFile !== path.join(root, "c339-k2-owner", "issuance-policy.json"))
    fail("C339_TEST_AUTHORITY_REUSE_REFUSED");
  verifyCurrent884AnchorArtifacts(c);
  const policy = JSON.parse(readProtected(root, config.revocation.policyFile, 0o600).bytes);
  const owner = a.scopedOwner, now = new Date();
  if (policy.stateRoot !== path.join(root, "scoped-admission-state") || policy.ledgerPath !== config.ledgerPath
    || policy.standingPolicy.ownerPrincipalId !== config.ownerPrincipalId || policy.standingPolicy.ownerEpoch !== 1
    || owner.owner !== config.ownerPrincipalId || owner.ownerEpoch !== 1
    || policy.allocation.ledgerPrefixSha256 !== hash(readProtected(root, config.ledgerPath, 0o600).bytes))
    fail("C339_TEST_AUTHORITY_CONTEXT_REFUSED");
  protectedDirectory(root, policy.stateRoot);
  protectedDirectory(root, a.stateRoot);
  for (const directory of [floorRoot(policy.stateRoot), floorRoot(a.stateRoot)]) {
    if (fs.existsSync(directory)) fail("C339_TEST_AUTHORITY_FLOOR_ALREADY_EXISTS");
  }
  // Once issuance is attempted, the disposable context cannot mint another pair.
  pairedAuthorities.set(c, null);
  const core = buildA6AuthorityCore(policy, { now });
  const reviewerPacket = await createA6RolePacket({ policy, authorityCore: core, role: "reviewer", context: contexts.reviewer, now });
  const judgePacket = await createA6RolePacket({ policy, authorityCore: core, role: "judge", context: contexts.judge, reviewerPacket, now });
  const unsigned = await assembleA6AuthorityRequest({ policy, authorityCore: core, reviewerPacket, judgePacket, now });
  const keyId = policy.roles.appSignerKeyId;
  const admission = await signDisposable(root, "admission", owner.admissionKeys[keyId], keyId, unsigned);
  const execution = await signDisposable(root, "execution", owner.executionPublicKey, owner.executionKeyId, {
    ...unsigned, mode: "OFFLINE_QUALIFICATION", stateRoot: a.stateRoot,
    roles: { ...unsigned.roles, appSignerKeyId: owner.executionKeyId },
    offlineTransport: owner.offlineTransport, qualificationPublicKey: owner.executionPublicKey,
  });
  const pair = { admission, execution, policy, ...owner, harnessRoot: root };
  const expected = await authenticateScopedAuthorityPair({ ...pair, now });
  for (const [name, value] of [["admission", admission], ["execution", execution], ["policy", policy]])
    writeNew(path.join(root, "scoped-" + name + ".json"), value);
  await initializeA6AuthorityRevocationFloor({ root: floorRoot(policy.stateRoot), authority: admission });
  await initializeA6AuthorityRevocationFloor({ root: floorRoot(a.stateRoot), authority: execution });
  const capturedFiles = [config.revocation.policyFile, ...["admission", "execution", "policy"].map(name => path.join(root, "scoped-" + name + ".json")),
    path.join(floorRoot(policy.stateRoot), "genesis.json"), path.join(floorRoot(a.stateRoot), "genesis.json")];
  const snapshots = capturedFiles.map(file => ({ file, ...readProtected(root, file, 0o600) }));
  const floorSha256 = hash(canonicalCatalogJson(snapshots.slice(-2).map(row => row.sha256)));
  const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(path.join(a.runtimeRoot, "lib/a6-authority-revocation-floor.mjs")).href);
  function check() {
    nativeDriver(c);
    if (Date.now() >= Date.parse(admission.validUntil)) fail("C339_TEST_AUTHORITY_EXPIRED");
    for (const entry of snapshots) {
      const current = readProtected(root, entry.file, 0o600);
      if (current.sha256 !== entry.sha256 || JSON.stringify(current.identity) !== JSON.stringify(entry.identity))
        fail("C339_TEST_AUTHORITY_BYTES_CHANGED");
    }
    for (const directory of [floorRoot(policy.stateRoot), floorRoot(a.stateRoot)]) {
      protectedDirectory(root, directory);
      if (fs.existsSync(path.join(directory, "floor.json")) || fs.existsSync(path.join(directory, "events")))
        fail("C339_TEST_AUTHORITY_UNEXPECTED_FLOOR_ADVANCE");
    }
  }
  async function refresh() {
    check();
    const current = await authenticateScopedAuthorityPair({ ...pair, now: new Date() });
    if (canonicalCatalogJson(current) !== canonicalCatalogJson(expected)
      || admission.policyHash !== await a6IssuancePolicyHash(policy))
      fail("C339_TEST_AUTHORITY_ASSOCIATION_CHANGED");
    await assertA6AuthorityNotRevoked({ root: floorRoot(policy.stateRoot), policy, authority: admission, pinnedKeys: owner.admissionKeys });
    const native = verifyA6RuntimeRevocationFloor({ root: floorRoot(a.stateRoot), authority: execution });
    if (native.sequence !== 0 || native.activeAuthorityId !== execution.authorityId) fail("C339_TEST_AUTHORITY_NATIVE_FLOOR_REFUSED");
    check();
    return Object.freeze({ revoked: false, detail: "verified paired TEST floors" });
  }
  await refresh();
  pairedAuthorities.set(c, Object.freeze({ configSha256: config.configSha256, pair, expected, floorSha256, check, refresh }));
}

export function readC339ScopedTestAuthority(configSha256, fullEvidence) {
  const c = globalThis[contextSymbol];
  nativeDriver(c);
  const binding = pairedAuthorities.get(c);
  if (!binding || binding.configSha256 !== configSha256 || fullEvidence?.contextDigest !== c.contextDigest
    || fullEvidence.phaseBScopedTest !== true || fullEvidence.stateRoot !== c.anchor.stateRoot)
    fail("C339_TEST_AUTHORITY_NOT_BOUND");
  binding.check();
  return Object.freeze({ floorSha256: binding.floorSha256, check: binding.check, refresh: binding.refresh });
}

const eventName = "control-000000000001.json";
function syncDirectory(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

/** The normal writer stays bound to the admission policy root. Publish the one private native event here. */
async function publishC339OfflineSuccessor(c, { control, verifier, prior, successor, previous }) {
  const root = nativeDriver(c), floor = floorRoot(c.anchor.stateRoot);
  protectedDirectory(root, floor);
  if (c339RetainedPhaseRoot(c) === root || control.sequence !== 1 || control.previousControlHash !== null
    || control.authorityEpoch !== 1 || control.successor?.authorityEpoch !== 2 || control.action !== "SUPERSEDE")
    fail("C339_RETAINED_OFFLINE_CONTROL_REFUSED");
  const lock = path.join(floor, ".revocation-floor.lock");
  const controlHash = await a6AuthorityControlHash(control);
  fs.mkdirSync(lock, { mode: 0o700 });
  const owner = path.join(lock, "owner.json");
  try {
    writeNew(owner, { pid: process.pid, token: crypto.randomUUID() });
    syncDirectory(floor);
    if (verifier({ root: floor, authority: prior }).sequence !== 0)
      fail("C339_RETAINED_OFFLINE_PREDECESSOR_REFUSED");
    const events = path.join(floor, "events");
    fs.mkdirSync(events, { mode: 0o700 });
    syncDirectory(floor);
    const eventFile = path.join(events, eventName), headFile = path.join(floor, "floor.json");
    writeNew(eventFile, control);
    // Exercise the actual half-published boundary while the sole fixture writer holds its lease.
    // Both epochs must refuse. The same event is then completed once under that lease.
    const refused = error => error?.code === "ENOENT" && error.path === headFile;
    assert.throws(() => verifier({ root: floor, authority: prior }), refused);
    assert.throws(() => verifier({ root: floor, authority: successor }), refused);
    const phase = c339RetainedPhaseRoot(c), nextClaim = path.join(c.anchor.stateRoot,
      "pilot-anchor-renewal", "cycle-days", previous.nextCivilDate + ".claim.json");
    if (fs.existsSync(headFile) || fs.existsSync(nextClaim)
      || fs.existsSync(path.join(phase, "native-anchor-child-ticket.json"))
      || fs.existsSync(path.join(phase, "c339-k2-TEST-scoped-worker-pending.json"))
      || hash(readProtected(root, c.anchor.ledgerPath, 0o600).bytes) !== previous.ledgerSha256)
      fail("C339_RETAINED_PARTIAL_FLOOR_EVIDENCE_REFUSED");
    writeNew(path.join(phase, "scoped-paired-epoch-2-partial-refusal.json"), {
      type: "C339_TEST_DURABLE_EVENT_BEFORE_HEAD_REFUSAL", contextDigest: c.contextDigest, pid: process.pid,
      sequence: 1, signedEventSha256: readProtected(root, eventFile, 0o600).sha256,
      priorAndSuccessorRefused: true, headAbsent: true, secondClaimAbsent: true,
      secondStartCount: 0, secondReportAbsent: true, retainedLedgerSha256: previous.ledgerSha256,
      executionAuthority: false, counted: false,
    });
    const head = { schemaVersion: 1, type: "a6-authority-revocation-floor", sequence: 1, eventCount: 1,
      controlHash, revocationAuthorityId: control.revocationAuthorityId, lifecycleId: control.lifecycleId,
      manifestDigest: control.manifestDigest, appSnapshotCommit: control.appSnapshotCommit,
      releaseBindingHash: control.releaseBindingHash, policyHash: control.policyHash };
    // The event and its directory are durable before the head can become visible.
    const pending = path.join(lock, "head.json");
    writeNew(pending, head);
    fs.linkSync(pending, headFile);
    fs.unlinkSync(pending);
    syncDirectory(floor);
  } finally {
    if (fs.readdirSync(lock).join() === "owner.json") {
      fs.unlinkSync(owner);
      fs.rmdirSync(lock);
      syncDirectory(floor);
    }
  }
}

/** One paired change. Any partial state is retained and bars a second claim. */
export async function provisionC339RetainedScopedSuccessor({ context: c, config, contexts, historical }) {
  const root = nativeDriver(c), target = c339RetainedPhaseRoot(c), a = c.anchor;
  if (root === target || pairedAuthorities.has(c) || config.activation !== "INACTIVE"
    || config.signingPath !== "K2_DELEGATED" || config.stateRoot !== a.stateRoot || config.ledgerPath !== a.ledgerPath
    || config.revocation?.policyFile !== path.join(root, "c339-k2-owner", "issuance-policy.json"))
    fail("C339_RETAINED_SUCCESSOR_CONTEXT_REFUSED");
  const previous = requireC339RetainedStatusBeforeEpochChange(c, historical), now = new Date();
  if (hash(readProtected(root, config.ledgerPath, 0o600).bytes) !== previous.ledgerSha256)
    fail("C339_RETAINED_SUCCESSOR_LEDGER_REFUSED");
  verifyCurrent884AnchorArtifacts(c);
  protectedDirectory(root, target);
  const pairPaths = [path.join(target, "scoped-admission.json"), c339ScopedExecutionPath(c), path.join(target, "scoped-policy.json")];
  if (pairPaths.some(file => fs.existsSync(file))) fail("C339_RETAINED_SUCCESSOR_REPLAY_REFUSED");
  pairedAuthorities.set(c, null);
  const read = file => JSON.parse(readProtected(root, file, 0o600).bytes);
  const [priorAdmission, priorExecution, policy] = ["admission", "execution", "policy"].map(lane =>
    read(path.join(root, "scoped-" + lane + ".json")));
  const owner = a.scopedOwner, pinnedKeys = owner.admissionKeys;
  if (canonicalCatalogJson(read(config.revocation.policyFile)) !== canonicalCatalogJson(policy)
    || policy.allocation.globalConsumedStarts !== 886
    || policy.stateRoot !== path.join(root, "scoped-admission-state") || priorExecution.stateRoot !== a.stateRoot)
    fail("C339_RETAINED_SUCCESSOR_POLICY_REFUSED");
  const priorPair = await authenticateScopedAuthorityPair({ admission: priorAdmission, execution: priorExecution,
    policy, ...owner, harnessRoot: root, now: new Date(previous.cold.recoveredAt) });
  if (priorPair.admissionHash !== previous.pending.admissionHash || priorPair.executionHash !== previous.pending.executionHash)
    fail("C339_RETAINED_SUCCESSOR_PREDECESSOR_REFUSED");
  const native = name => import(pathToFileURL(path.join(a.runtimeRoot, "lib", name)).href);
  const { verifyBoundedPilotAuthorization } = await native("bounded-pilot-authorization.mjs");
  const { verifyA6RuntimeRevocationFloor } = await native("a6-authority-revocation-floor.mjs");
  await verifyBoundedPilotAuthorization(priorExecution, { offline: true, restoreOnly: true, now });
  const admissionRoot = floorRoot(policy.stateRoot), executionRoot = floorRoot(a.stateRoot);
  const floor = await loadA6AuthorityRevocationFloor({ root: admissionRoot, policy, pinnedKeys, now });
  if (floor.sequence !== 0 || floor.active?.unsignedAuthorityHash !== priorPair.admissionHash
    || verifyA6RuntimeRevocationFloor({ root: executionRoot, authority: priorExecution }).sequence !== 0)
    fail("C339_RETAINED_SUCCESSOR_PREDECESSOR_REFUSED");
  const core = buildA6AuthorityCore(policy, { now, authorityEpoch: 2, predecessorUnsignedAuthorityHash: priorPair.admissionHash });
  const reviewerPacket = await createA6RolePacket({ policy, authorityCore: core, role: "reviewer", context: contexts.reviewer, now });
  const judgePacket = await createA6RolePacket({ policy, authorityCore: core, role: "judge", context: contexts.judge, reviewerPacket, now });
  const unsigned = await assembleA6AuthorityRequest({ policy, authorityCore: core, reviewerPacket, judgePacket, now });
  const keyId = policy.roles.appSignerKeyId;
  const admission = await signDisposable(root, "admission", pinnedKeys[keyId], keyId, unsigned);
  const execution = await signDisposable(root, "execution", owner.executionPublicKey, owner.executionKeyId, {
    ...unsigned, supersedes: { ...unsigned.supersedes, unsignedAuthorityHash: priorPair.executionHash },
    mode: "OFFLINE_QUALIFICATION", stateRoot: a.stateRoot, roles: { ...unsigned.roles, appSignerKeyId: owner.executionKeyId },
    offlineTransport: owner.offlineTransport, qualificationPublicKey: owner.executionPublicKey,
  });
  const pair = { admission, execution, policy, ...owner, harnessRoot: root };
  const expected = await authenticateScopedAuthorityPair({ ...pair, now });
  await verifyBoundedPilotAuthorization(execution, { offline: true, now });
  const admissionRequest = await buildA6AuthorityControlRequest({ policy, authority: priorAdmission,
    successorAuthority: admission, floor, action: "SUPERSEDE", pinnedKeys, now });
  const executionRequest = { ...admissionRequest, unsignedAuthorityHash: priorPair.executionHash,
    successor: { ...admissionRequest.successor, unsignedAuthorityHash: expected.executionHash } };
  const admissionControl = await signDisposable(root, "admission", pinnedKeys[keyId], keyId, admissionRequest);
  const executionControl = await signDisposable(root, "admission", pinnedKeys[keyId], keyId, executionRequest);
  await verifySignedA6AuthorityControl(executionControl, policy, { now, pinnedKeys });
  for (const [file, value] of [[pairPaths[0], admission], [pairPaths[1], execution], [pairPaths[2], policy]])
    writeNew(file, value);
  await applyA6AuthorityControl({ root: admissionRoot, policy, control: admissionControl, now, pinnedKeys });
  await publishC339OfflineSuccessor(c, { control: executionControl, verifier: verifyA6RuntimeRevocationFloor,
    prior: priorExecution, successor: execution, previous });
  const after = await assertA6AuthorityNotRevoked({ root: admissionRoot, policy, authority: admission, pinnedKeys, now });
  const nativeHead = verifyA6RuntimeRevocationFloor({ root: executionRoot, authority: execution });
  if (after.floorSequence !== 1 || after.unsignedAuthorityHash !== expected.admissionHash || nativeHead.sequence !== 1
    || nativeHead.activeAuthorityId !== execution.authorityId) fail("C339_RETAINED_SUCCESSOR_READBACK_REFUSED");
  writeNew(path.join(target, "scoped-paired-epoch-2-issued.json"), { contextDigest: c.contextDigest, pid: process.pid,
    previousLedgerSha256: previous.ledgerSha256, firstEvidenceSha256: previous.firstEvidenceSha256, ...expected,
    admissionControlHash: after.floorControlHash, executionControlHash: await a6AuthorityControlHash(executionControl),
    executionAuthority: false, counted: false });
}

/** Bind the successor only after a fresh fixed process independently reads both complete floors. */
export async function readbackC339RetainedScopedSuccessor({ context: c, config, historical }) {
  const root = nativeDriver(c), target = c339RetainedPhaseRoot(c), a = c.anchor;
  const previous = readC339RetainedHistoricalPrediction(c, historical);
  verifyCurrent884AnchorArtifacts(c);
  if (target === root || pairedAuthorities.has(c) || config.activation !== "INACTIVE" || config.signingPath !== "K2_DELEGATED"
    || config.configSha256 !== hash(readProtected(root, a.configFile, 0o600).bytes)
    || config.stateRoot !== a.stateRoot || config.ledgerPath !== a.ledgerPath
    || config.revocation?.policyFile !== path.join(root, "c339-k2-owner", "issuance-policy.json"))
    fail("C339_RETAINED_SUCCESSOR_CONTEXT_REFUSED");
  const issuedFile = path.join(target, "scoped-paired-epoch-2-issued.json");
  const partialFile = path.join(target, "scoped-paired-epoch-2-partial-refusal.json");
  const read = file => JSON.parse(readProtected(root, file, 0o600).bytes);
  const issued = read(issuedFile);
  if (issued.contextDigest !== c.contextDigest || issued.pid === process.pid || !Number.isSafeInteger(issued.pid)
    || issued.previousLedgerSha256 !== previous.ledgerSha256 || issued.firstEvidenceSha256 !== previous.firstEvidenceSha256
    || issued.executionAuthority !== false || issued.counted !== false
    || hash(readProtected(root, a.ledgerPath, 0o600).bytes) !== issued.previousLedgerSha256)
    fail("C339_RETAINED_SUCCESSOR_READBACK_REFUSED");
  const pairPaths = [path.join(target, "scoped-admission.json"), c339ScopedExecutionPath(c), path.join(target, "scoped-policy.json")];
  const [admission, execution, policy] = pairPaths.map(read);
  const owner = a.scopedOwner;
  if (canonicalCatalogJson(read(config.revocation.policyFile)) !== canonicalCatalogJson(policy)
    || admission.authorityEpoch !== 2 || execution.authorityEpoch !== 2
    || policy.stateRoot !== path.join(root, "scoped-admission-state") || execution.stateRoot !== a.stateRoot)
    fail("C339_RETAINED_SUCCESSOR_READBACK_REFUSED");
  const pair = { admission, execution, policy, ...owner, harnessRoot: root };
  const admissionRoot = floorRoot(policy.stateRoot), offlineRoot = floorRoot(a.stateRoot);
  const partial = read(partialFile), eventFile = path.join(offlineRoot, "events", eventName);
  if (partial.type !== "C339_TEST_DURABLE_EVENT_BEFORE_HEAD_REFUSAL" || partial.contextDigest !== c.contextDigest
    || partial.pid !== issued.pid || partial.sequence !== 1
    || partial.signedEventSha256 !== readProtected(root, eventFile, 0o600).sha256
    || partial.priorAndSuccessorRefused !== true || partial.headAbsent !== true || partial.secondClaimAbsent !== true
    || partial.secondStartCount !== 0 || partial.secondReportAbsent !== true || partial.executionAuthority !== false
    || partial.counted !== false || partial.retainedLedgerSha256 !== previous.ledgerSha256)
    fail("C339_RETAINED_PARTIAL_FLOOR_EVIDENCE_REFUSED");
  const floorPaths = [admissionRoot, offlineRoot].flatMap(dir =>
    [path.join(dir, "genesis.json"), path.join(dir, "events", eventName), path.join(dir, "floor.json")]);
  const snapshots = [issuedFile, partialFile, a.configFile, config.revocation.policyFile, ...pairPaths, ...floorPaths]
    .map(file => ({ file, ...readProtected(root, file, 0o600) }));
  const floorSha256 = hash(canonicalCatalogJson(snapshots.slice(-6).map(value => value.sha256)));
  const native = name => import(pathToFileURL(path.join(a.runtimeRoot, "lib", name)).href);
  const { verifyBoundedPilotAuthorization } = await native("bounded-pilot-authorization.mjs");
  const { verifyA6RuntimeRevocationFloor } = await native("a6-authority-revocation-floor.mjs");
  const expected = { admissionHash: issued.admissionHash, executionHash: issued.executionHash };
  function check() {
    nativeDriver(c);
    if (Date.now() >= Date.parse(admission.validUntil)) fail("C339_TEST_AUTHORITY_EXPIRED");
    for (const entry of snapshots) {
      const current = readProtected(root, entry.file, 0o600);
      if (current.sha256 !== entry.sha256 || JSON.stringify(current.identity) !== JSON.stringify(entry.identity))
        fail("C339_TEST_AUTHORITY_BYTES_CHANGED");
    }
  }
  async function refresh() {
    check();
    const now = new Date(), current = await authenticateScopedAuthorityPair({ ...pair, now });
    await verifyBoundedPilotAuthorization(execution, { offline: true, now });
    const admissionHead = await assertA6AuthorityNotRevoked({ root: admissionRoot, policy, authority: admission,
      pinnedKeys: owner.admissionKeys, now });
    const offlineHead = verifyA6RuntimeRevocationFloor({ root: offlineRoot, authority: execution });
    const nativeEvent = read(path.join(offlineRoot, "events", eventName));
    if (canonicalCatalogJson(current) !== canonicalCatalogJson(expected)
      || admissionHead.floorSequence !== 1 || admissionHead.floorControlHash !== issued.admissionControlHash
      || offlineHead.sequence !== 1 || offlineHead.activeAuthorityId !== execution.authorityId
      || await a6AuthorityControlHash(nativeEvent) !== issued.executionControlHash)
      fail("C339_RETAINED_SUCCESSOR_READBACK_REFUSED");
    check();
    return Object.freeze({ revoked: false, detail: "verified paired successor TEST floors" });
  }
  await refresh();
  const prior = read(path.join(root, "scoped-execution.json"));
  assert.throws(() => verifyA6RuntimeRevocationFloor({ root: offlineRoot, authority: prior }), /AUTHORITY_NOT_CURRENT/u);
  const priorAdmission = read(path.join(root, "scoped-admission.json"));
  const currentFloor = await loadA6AuthorityRevocationFloor({ root: admissionRoot, policy, pinnedKeys: owner.admissionKeys });
  if (!currentFloor.revokedAuthorityIds.has(priorAdmission.authorityId)
    || currentFloor.active?.unsignedAuthorityHash !== expected.admissionHash) fail("C339_RETAINED_SUCCESSOR_READBACK_REFUSED");
  writeNew(path.join(target, "scoped-paired-epoch-2-readback.json"), { contextDigest: c.contextDigest,
    issuingPid: issued.pid, verifyingPid: process.pid, priorFloorRefused: true, bothSequences: [1, 1],
    floorSha256, ...expected, executionAuthority: false, counted: false });
  pairedAuthorities.set(c, Object.freeze({ configSha256: config.configSha256, pair, expected, floorSha256, check, refresh }));
}

/** The bridge opens its compiler ledger only after the wrapper settles against exact comparison. */
export async function runC339FirstScopedTestOccurrence(c, handoff, historical = null) {
  const root = nativeDriver(c), a = c.anchor;
  const target = c339RetainedPhaseRoot(c), second = c.retainedPhase === "SECOND";
  const prior = second ? readC339RetainedHistoricalPrediction(c, historical) : null;
  if (second !== (historical !== null)) fail("C339_TEST_RETENTION_CONTEXT_REFUSED");
  const paired = pairedAuthorities.get(c);
  if (!paired) fail("C339_TEST_AUTHORITY_NOT_BOUND");
  const { armC339ScopedTestMonitor } = await import("./c339-k2-scoped-test-observer.mjs");
  const { produceCurrent884ScopedRuntimePair } = await import("./current884-anchor-fixture.mjs");
  const proof = await produceCurrent884ScopedRuntimePair();
  const pair = { admission: proof.admission, execution: proof.execution, policy: proof.policy,
    ...proof.owner, harnessRoot: root, now: proof.now };
  const {
    issueCurrent341ScopedExecution, issueCurrent341ScopedReportAssociation, resolveCurrent341ScopedReportAssociation,
  } = await import("./scoped-qualification-bootstrap.mjs");
  const capability = await issueCurrent341ScopedExecution(proof.qualification);
  const reportAssociation = await issueCurrent341ScopedReportAssociation(capability);
  const inventoryBinding = await resolveCurrent341ScopedReportAssociation(reportAssociation);
  const protectedRoot = path.join(root, "protected-selector"), maintenanceRoot = path.join(root, "maintenance");
  const authorityFile = c339ScopedExecutionPath(c), requestFile = path.join(target, "scoped-request.json");
  const expectedCurrentHash = prior?.selectorPointerSha256 ?? null;
  await proof.selector.cutoverExecutableSelection({ root: protectedRoot, stageDirectory: a.stageDirectory,
    authorityFile, expectedCurrentHash }, capability);
  writeNew(requestFile, { owner: proof.owner.owner, epoch: proof.owner.ownerEpoch,
    assignment: { selectionHash: a.selectionHash, cohort: proof.owner.cohort } });
  const { descriptor } = verifyCurrent884AnchorArtifacts(c);
  const { CatalogLedger } = await import(pathToFileURL(path.join(a.nativeTestVerifier.root, "lib/control-plane.mjs")).href);
  const { verifiedRuntimeLedgerOptions } = await import(pathToFileURL(path.join(a.runtimeRoot, "lib/runtime-ledger.mjs")).href);
  const { trustPolicies } = await import("../freshness-pilot-environment.mjs");
  const options = verifiedRuntimeLedgerOptions({ runtimePackageRoot: a.runtimeRoot, ledgerOptions: trustPolicies(a.watcherEnvironment) });
  const { createScopedWorkerPipeline } = await import("./scoped-worker-pipeline.mjs");
  const { runPairedScopedMaintenanceHarness } = await import("./scoped-maintenance-harness.mjs");
  const { scopedOccurrenceStatus } = await import("../freshness-scoped-occurrence.mjs");
  const occurrence = "daily:" + handoff.record.civilDate;
  const context = { occurrence, owner: proof.owner.owner, selectionHash: inventoryBinding.selectionHash,
    cohortHash: inventoryBinding.cohortHash };
  const monitor = await armC339ScopedTestMonitor(c, handoff);
  let ledger, worker, submittedHash, submissions = 0;
  try {
    const pilot = JSON.parse(readProtected(root, a.manifestFile, 0o600).bytes);
    worker = createScopedWorkerPipeline({ context, authority: proof.admission, inventoryBinding, databaseRoot: root, pilot,
      ...(prior ? { resumeDatabase: prior.pending.databaseReference } : {}) });
    if (prior) {
      const before = worker.snapshot().reports;
      if (before.length !== 1 || before[0].assignment_identity !== prior.pending.assignmentIdentity
        || before[0].occurrence !== prior.pending.occurrence || hash(before[0].payload_json) !== prior.pending.reportSha256)
        fail("C339_TEST_PREVIOUS_REPORT_CHANGED");
    }
    const result = await runPairedScopedMaintenanceHarness({ qualification: proof.qualification, pair, requestFile,
      authorityFile, maintenanceRoot, protectedRoot, stageDirectory: a.stageDirectory, reportAssociation,
      compiler: {
        get catalogLedger() {
          monitor.result();
          paired.check();
          if (ledger) fail("C339_TEST_MULTIPLE_COMPILATIONS_REFUSED");
          ledger = new CatalogLedger(path.join(a.stateRoot, "catalog-control.sqlite"), options.ledgerOptions);
          return ledger;
        },
        nativeRuntimeRoot: a.nativeTestVerifier.root, releaseDirectory: descriptor.anchors.currentDirectory,
      },
      reportScoped: async report => {
        const compared = monitor.result();
        await paired.refresh();
        if (submissions !== 0 || !ledger || report.occurrence !== occurrence || report.denominator !== 341
          || report.authorityEvidence?.attemptId !== compared.attemptId)
          fail("C339_TEST_UNSETTLED_REPORT_REFUSED");
        submissions++;
        const response = await worker.dispatch(report);
        if (response.status !== 201) fail("C339_TEST_WORKER_REPORT_REFUSED_" + response.status);
        submittedHash = hash(JSON.stringify(report));
        throw new Error("C339_TEST_ACK_LOST_AFTER_SQL_COMMIT");
      } });
    assert.equal(result.outcome.result?.code, 0, JSON.stringify(result.outcome));
    assert.equal(result.outcome.status, "REPORT_PENDING");
    assert.equal(submissions, 1);
    assert.ok(submittedHash);
    const settled = monitor.result(), sql = worker.snapshot();
    assert.equal(result.execution.attemptId, settled.attemptId);
    assert.equal(result.compiled.accounting.recordDenominator, 341);
    assert.equal(result.compiled.accounting.selectedRecordCount, 2);
    assert.equal(result.compiled.reportCapability.occurrence.claimToken, result.claim.claimToken);
    assert.equal(sql.reports.length, second ? 2 : 1);
    const submitted = sql.reports.find(item => item.occurrence === occurrence && item.assignment_identity === worker.standing.assignmentIdentity);
    assert.equal(submitted?.status, "COMPLETED");
    if (prior) {
      const retained = sql.reports.find(item => item.occurrence === prior.pending.occurrence
        && item.assignment_identity === prior.pending.assignmentIdentity);
      assert.equal(retained?.status, "COMPLETED");
      assert.equal(hash(retained.payload_json), prior.pending.reportSha256);
    }
    const row = scopedOccurrenceStatus(maintenanceRoot).rows.find(item => item.id === occurrence);
    assert.equal(row.report.digest, submittedHash);
    assert.equal(row.report.accepted, false);
    assert.equal(row.executionEvidence.attemptId, settled.attemptId);
    assert.equal(row.assignmentIdentity, worker.standing.assignmentIdentity);
    assert.deepEqual(row.report.payload, JSON.parse(submitted.payload_json));
    assert.equal(fs.readdirSync(a.stateRoot).some(name => name.startsWith(".scoped-context-")), false);
    assert.equal(settled.activeLedgerSha256, hash(fs.readFileSync(a.ledgerPath)));
    assert.equal(worker.requests.length + worker.webhookPosts.length, 0);
    const databaseReference = worker.databaseReference();
    worker.close();
    worker = null;
    ledger.close();
    ledger = null;
    const receipt = { type: "C339_K2_SCOPED_PENDING_STATUS_TEST_ONLY", contextDigest: c.contextDigest,
      sourceCommit: c.tuple.implementation.commit, occurrence, assignmentIdentity: row.assignmentIdentity,
      owner: row.owner, epoch: row.epoch, attemptId: settled.attemptId, claimPid: process.pid,
      handoffSha256: handoff.handoffSha256, holdSha256: handoff.record.registrationHoldSha256,
      admissionHash: row.claimEvidence.admissionCanonicalHash, executionHash: row.claimEvidence.executionCanonicalHash,
      reportSha256: submittedHash, ledgerSha256: settled.activeLedgerSha256,
      nativeDatabaseSha256: hash(fs.readFileSync(path.join(a.stateRoot, "catalog-control.sqlite"))),
      workerDatabaseSha256: hash(fs.readFileSync(databaseReference.file)), databaseReference,
      comparedTables: settled.compared.comparedTables, workerReports: sql.reports.length,
      initiatedProviderRequests: 0, counted: false, executionAuthority: false };
    writeNew(path.join(target, "c339-k2-TEST-scoped-worker-pending.json"), receipt);

    if (second) return { occurrence, reportSha256: submittedHash, attemptId: settled.attemptId,
      workerReports: sql.reports.length, status: row.status, reportDenominator: 341,
      exactNativeComparison: true, comparedTables: settled.compared.comparedTables, counted: false };

    // Use a separate empty Worker database and synthetic civil times for the monitor.
    // This exercises the actual scheduled check without touching the retained report or contacting a provider.
    const { latestCalendarOccurrence } = await import("../freshness-calendar-owner.mjs");
    const scheduled = latestCalendarOccurrence(proof.now.toISOString());
    assert.equal(scheduled.id, occurrence);
    const checkAt = new Date(Date.parse(scheduled.dueAt) + 30 * 60000).toISOString();
    const beforeCheck = new Date(Date.parse(checkAt) - 1).toISOString();
    const observer = createScopedWorkerPipeline({ context, authority: proof.admission, inventoryBinding, pilot });
    try {
      assert.equal((await observer.monitor(beforeCheck)).ok, true);
      assert.equal(observer.snapshot().incidents.length, 0);
      assert.equal((await observer.monitor(checkAt)).ok, true);
      assert.equal((await observer.monitor(checkAt)).ok, true);
      const { reports, incidents, outbox } = observer.snapshot();
      assert.equal(reports.length, 0);
      assert.equal(incidents.length, 1);
      assert.equal(outbox.length, 1);
      assert.equal(incidents[0].status, "MISSING");
      assert.equal(incidents[0].assignment_identity, receipt.assignmentIdentity);
      assert.equal(outbox[0].occurrence, receipt.occurrence);
      assert.equal(outbox[0].assignment_identity, receipt.assignmentIdentity);
      assert.match(outbox[0].message, /No local capture was reported at all by 09:30/u);
      assert.equal(observer.requests.length + observer.webhookPosts.length, 0);
      writeNew(path.join(root, "c339-k2-TEST-scoped-worker-monitor.json"), {
        type: "C339_K2_SCOPED_SEPARATE_MONITOR_TEST_ONLY", occurrence, assignmentIdentity: receipt.assignmentIdentity,
        syntheticCheckAt: checkAt, incidents: incidents.length, outboxRows: outbox.length, providerRequests: 0, counted: false,
      });
    } finally { observer.close(); }
    return { occurrence, reportSha256: submittedHash, attemptId: settled.attemptId,
      workerReports: sql.reports.length, status: row.status, reportDenominator: 341,
      exactNativeComparison: true, comparedTables: settled.compared.comparedTables, counted: false };
  } finally { worker?.close(); ledger?.close(); monitor.dispose(); }
}

/** A fresh fixed process verifies the retained report and reconciles using one authenticated GET. */
export async function reconcileC339ScopedTestStatus(c) {
  if (c !== globalThis[contextSymbol] || c?.role !== "scoped-status" || !Object.isFrozen(c)
    || c.anchor.k2TestScenario !== C339_K2_SCOPED_TEST_SCENARIO || c.anchor.k2ObservedFullRegistration !== true)
    fail("C339_TEST_STATUS_ROLE_REFUSED");
  const root = fixtureRoot(c), target = c339RetainedPhaseRoot(c), second = c.retainedPhase === "SECOND";
  const previous = second ? readC339RetainedHistoricalReportBinding(c).pending : null;
  const read = file => readProtected(root, file, 0o600);
  const pending = read(path.join(target, "c339-k2-TEST-scoped-worker-pending.json")), receipt = JSON.parse(pending.bytes);
  const handoffFile = read(path.join(target, "c339-k2-TEST-scoped-handoff.json")), handoff = JSON.parse(handoffFile.bytes);
  const terminal = JSON.parse(read(path.join(target, "c339-k2-TEST-scoped-terminal.json")).bytes);
  const databaseFile = path.join(root, "scoped-worker-test.sqlite");
  const nativeDatabaseFile = path.join(c.anchor.stateRoot, "catalog-control.sqlite");
  if (receipt.type !== "C339_K2_SCOPED_PENDING_STATUS_TEST_ONLY" || receipt.counted !== false
    || receipt.executionAuthority !== false || receipt.workerReports !== (second ? 2 : 1) || receipt.initiatedProviderRequests !== 0
    || receipt.handoffSha256 !== handoffFile.sha256 || receipt.holdSha256 !== handoff.registrationHoldSha256
    || receipt.contextDigest !== handoff.contextDigest || receipt.sourceCommit !== handoff.sourceCommit
    || receipt.occurrence !== "daily:" + handoff.civilDate || receipt.owner !== c.anchor.scopedOwner.owner
    || receipt.epoch !== 1 || receipt.claimPid !== handoff.parentPid || receipt.claimPid === process.pid
    || receipt.attemptId !== terminal.attempt?.attemptId || handoff.nonce !== terminal.nonce
    || receipt.databaseReference?.file !== databaseFile || handoff.executionAuthority !== false)
    fail("C339_TEST_STATUS_RECEIPT_REFUSED");
  const retainedHashes = () => [c.anchor.ledgerPath, nativeDatabaseFile, databaseFile].map(file => hash(fs.readFileSync(file)));
  const expectedHashes = [receipt.ledgerSha256, receipt.nativeDatabaseSha256, receipt.workerDatabaseSha256];
  assert.deepEqual(retainedHashes(), expectedHashes);
  const { reconstructC339ScopedStatusReadAssociation } = await import("./scoped-qualification-bootstrap.mjs");
  const { inventoryBinding, manifest: pilot, admission } = await reconstructC339ScopedStatusReadAssociation(c, receipt);
  const { createScopedWorkerPipeline } = await import("./scoped-worker-pipeline.mjs");
  const { scopedOccurrenceStatus, reconcileScopedOccurrence } = await import("../freshness-scoped-occurrence.mjs");
  const maintenanceRoot = path.join(root, "maintenance");
  const before = scopedOccurrenceStatus(maintenanceRoot).rows;
  assert.equal(before.length, second ? 2 : 1);
  const row = before.find(item => item.id === receipt.occurrence);
  if (row?.status !== "REPORT_PENDING" || row.report.digest !== receipt.reportSha256
    || row.report.accepted !== false || row.assignmentIdentity !== receipt.assignmentIdentity || row.claimPid !== receipt.claimPid
    || row.executionEvidence.attemptId !== receipt.attemptId)
    fail("C339_TEST_STATUS_PENDING_CLAIM_REFUSED");
  const worker = createScopedWorkerPipeline({ context: { occurrence: receipt.occurrence, owner: receipt.owner,
    selectionHash: inventoryBinding.selectionHash, cohortHash: inventoryBinding.cohortHash }, authority: admission, pilot, inventoryBinding,
    databaseRoot: root, resumeDatabase: receipt.databaseReference, readOnlyStatus: true });
  let reads = 0, postAttempts = 0;
  try {
    await assert.rejects(worker.status({ occurrence: receipt.occurrence, assignmentIdentity: "a".repeat(64) }),
      /SCOPED_WORKER_STATUS_ONLY_ASSOCIATION_REFUSED/);
    const result = await reconcileScopedOccurrence({ root: maintenanceRoot, owner: receipt.owner, epoch: receipt.epoch,
      now: new Date().toISOString(), occurrence: receipt.occurrence,
      report: () => { postAttempts++; fail("C339_TEST_COLD_POST_REFUSED"); },
      status: async input => {
        reads++;
        const readback = await worker.status(input);
        assert.equal(readback.report.status, "COMPLETED");
        const stored = JSON.parse(readback.report.payload_json);
        assert.equal(stored.assignmentIdentity, receipt.assignmentIdentity);
        assert.equal(stored.occurrence, receipt.occurrence);
        assert.equal(hash(JSON.stringify(stored)), receipt.reportSha256);
        return readback;
      } });
    assert.equal(result.status, "COMPLETED");
    assert.equal(result.reconciled, true);
    assert.equal(result.dispatched, 0);
    assert.equal(reads, 1);
    assert.equal(postAttempts, 0);
    const after = scopedOccurrenceStatus(maintenanceRoot).rows, complete = after.find(item => item.id === receipt.occurrence);
    assert.equal(complete.report.accepted, true);
    assert.equal(complete.result.reported, true);
    assert.equal(complete.report.digest, receipt.reportSha256);
    const reports = worker.snapshot().reports;
    assert.equal(reports.length, second ? 2 : 1);
    if (previous) {
      const prior = reports.find(item => item.assignment_identity === previous.assignmentIdentity && item.occurrence === previous.occurrence);
      assert.equal(prior?.status, "COMPLETED");
      assert.equal(hash(prior.payload_json), previous.reportSha256);
      const previousOccurrence = item => item.id === previous.occurrence;
      assert.deepEqual(after.find(previousOccurrence), before.find(previousOccurrence));
    }
    assert.deepEqual(worker.databaseReference(), receipt.databaseReference);
    assert.deepEqual(retainedHashes(), expectedHashes);
    const recovered = { type: "C339_K2_SCOPED_COLD_GET_RECOVERY_TEST_ONLY", pendingSha256: pending.sha256,
      contextDigest: c.contextDigest, sourceCommit: c.tuple.implementation.commit, occurrence: receipt.occurrence,
      claimPid: receipt.claimPid, recoveryPid: process.pid, attemptId: receipt.attemptId,
      reportSha256: receipt.reportSha256, status: result.status, reads, postAttempts, dispatched: result.dispatched,
      unchangedLedgerAndDatabases: true, counted: false, executionAuthority: false,
      ...(c.anchor.k2RetainedTestProfile === undefined ? {} : {
        recoveredAt: new Date().toISOString(), assignmentIdentity: receipt.assignmentIdentity,
      }) };
    writeNew(path.join(target, "c339-k2-TEST-scoped-worker-recovered.json"), recovered);
    if (c.anchor.k2RetainedTestProfile !== undefined && !second) {
      const { makeC339RetainedFirstOccurrenceEvidence } = await import("./c339-k2-retained-test-recovery.mjs");
      const historical = makeC339RetainedFirstOccurrenceEvidence(c, recovered);
      writeNew(path.join(root, "c339-retained-first-occurrence.json"), historical);
    }
    return recovered;
  } finally { worker.close(); }
}
