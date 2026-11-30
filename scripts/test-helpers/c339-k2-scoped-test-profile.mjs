// First occurrence only, with two separately authenticated disposable TEST floors.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { signCatalogEnvelope, canonicalCatalogJson } from "../../shared/catalogEnvelopeSignature.js";
import { a6IssuancePolicyHash } from "../../shared/a6BoundedPilotAuthority.js";
import { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } from "../a6-authority-issuance.mjs";
import { assertA6AuthorityNotRevoked, initializeA6AuthorityRevocationFloor } from "../a6-authority-revocation-floor.mjs";
import { signTestStandingPolicy } from "./a6-standing-test-signer.mjs";
import { authenticateScopedAuthorityPair } from "./scoped-authority-pair.mjs";
import { verifyCurrent884AnchorArtifacts } from "./current884-anchor-fixture.mjs";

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
