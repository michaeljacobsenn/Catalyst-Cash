#!/usr/bin/env node
// Root-signed A6 controls advance an append-only local floor. No acquisition or activation occurs here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  a6AuthorityControlHash,
  a6UnsignedAuthorityHash,
  verifySignedA6Authority,
  verifySignedA6AuthorityControl,
} from "../shared/a6AuthorityRevocation.js";
import { a6AuthorityInternals, validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";

const MAX_EVENTS = 10_000;
const GENESIS_KEYS = [
  "appSnapshotCommit", "authorityEpoch", "authorityId", "lifecycleId", "manifestDigest",
  "policyHash", "releaseBindingHash", "runtimeRootHash", "schemaVersion", "selectionHash", "sourceGroupsHash",
  "type", "unsignedAuthorityHash",
];
const HEAD_KEYS = [
  "appSnapshotCommit", "controlHash", "eventCount", "lifecycleId", "manifestDigest", "policyHash",
  "releaseBindingHash", "revocationAuthorityId", "schemaVersion", "sequence", "type",
];
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const fail = (code) => { throw new Error("a6 revocation floor: " + code); };

function exact(value, keys) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function protectedDirectory(root, expectedRoot = null) {
  const resolved = path.resolve(root);
  if (expectedRoot && resolved !== path.resolve(expectedRoot)) fail("WRONG_FLOOR_ROOT");
  if (!fs.existsSync(resolved)) fs.mkdirSync(resolved, { mode: 0o700 });
  if (fs.realpathSync(resolved) !== resolved) fail("UNSAFE_ROOT");
  const stat = fs.lstatSync(resolved);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()
    || (stat.mode & 0o077) !== 0) fail("PROTECTED_ROOT_REQUIRED");
  return resolved;
}

function protectedBytes(file, maximum = 1024 * 1024) {
  const resolved = path.resolve(file);
  if (fs.realpathSync(resolved) !== resolved) fail("UNSAFE_FILE");
  const fd = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== process.getuid()
      || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 || stat.size < 2 || stat.size > maximum) {
      fail("PROTECTED_FILE_REQUIRED");
    }
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function protectedJson(file) {
  try { return JSON.parse(protectedBytes(file)); }
  catch (error) {
    if (String(error?.message || "").startsWith("a6 revocation floor:")) throw error;
    fail("INVALID_JSON");
  }
}

function sync(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function durableNew(file, bytes) {
  const fd = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function durableAtomicNew(file, bytes, temporaryRoot = path.dirname(file)) {
  const parent = path.dirname(file);
  if (fs.existsSync(file)) fail("IMMUTABLE_FILE_EXISTS");
  const temporary = path.join(temporaryRoot, ".pending-" + path.basename(file) + "-" + crypto.randomUUID());
  try {
    durableNew(temporary, bytes);
    sync(temporaryRoot);
    if (fs.existsSync(file)) fail("IMMUTABLE_FILE_EXISTS");
    fs.renameSync(temporary, file);
    sync(parent);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function eventName(sequence) {
  return "control-" + String(sequence).padStart(12, "0") + ".json";
}

function policyHash(policy) {
  return crypto.createHash("sha256").update(a6AuthorityInternals.canonical(policy)).digest("hex");
}

function expectedHead(policy, sequence, controlHash) {
  return {
    schemaVersion: 1,
    type: "a6-authority-revocation-floor",
    revocationAuthorityId: policy.roles.revocationAuthorityId,
    lifecycleId: "a6-" + policy.releaseBindingHash,
    manifestDigest: policy.manifestDigest,
    appSnapshotCommit: policy.appSnapshotCommit,
    releaseBindingHash: policy.releaseBindingHash,
    policyHash: policyHash(policy),
    sequence,
    eventCount: sequence,
    controlHash,
  };
}

async function genesisDocument(authority) {
  return {
    schemaVersion: 1,
    type: "a6-authority-revocation-genesis",
    lifecycleId: authority.lifecycleId,
    authorityId: authority.authorityId,
    authorityEpoch: authority.authorityEpoch,
    unsignedAuthorityHash: await a6UnsignedAuthorityHash(authority),
    manifestDigest: authority.manifestDigest,
    appSnapshotCommit: authority.appSnapshotCommit,
    runtimeRootHash: authority.runtimeRootHash,
    selectionHash: authority.selectionHash,
    sourceGroupsHash: authority.sourceGroupsHash,
    releaseBindingHash: authority.releaseBindingHash,
    policyHash: authority.policyHash,
  };
}

function acquireLock(root) {
  const directory = path.join(root, ".revocation-floor.lock");
  try { fs.mkdirSync(directory, { mode: 0o700 }); } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    protectedDirectory(directory);
    if (fs.readdirSync(directory).join("\n") !== "owner.json") fail("INTERRUPTED_WRITER_INVALID");
    const owner = protectedJson(path.join(directory, "owner.json"));
    if (!Number.isSafeInteger(owner?.pid) || owner.pid < 1
      || typeof owner.token !== "string" || !/^[a-f0-9-]{36}$/.test(owner.token)) {
      fail("INTERRUPTED_WRITER_INVALID");
    }
    try { process.kill(owner.pid, 0); fail("CONCURRENT_OR_INTERRUPTED_WRITER"); }
    catch (killError) { if (killError?.code !== "ESRCH") throw killError; }
    fs.rmSync(directory, { recursive: true });
    sync(root);
    try { fs.mkdirSync(directory, { mode: 0o700 }); }
    catch { fail("CONCURRENT_OR_INTERRUPTED_WRITER"); }
  }
  try {
    durableNew(path.join(directory, "owner.json"), json({ pid: process.pid, token: crypto.randomUUID() }));
    sync(directory);
    sync(root);
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    sync(root);
    throw error;
  }
  return () => { fs.rmSync(directory, { recursive: true }); sync(root); };
}

export async function loadA6AuthorityRevocationFloor({
  root,
  policy: policyInput,
  now = new Date(),
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS,
  repairHead = false,
}) {
  const policy = validateA6IssuancePolicy(policyInput);
  root = protectedDirectory(root, path.join(policy.stateRoot, "a6-authority-revocations"));
  const genesis = protectedJson(path.join(root, "genesis.json"));
  const expectedGenesis = {
    lifecycleId: "a6-" + policy.releaseBindingHash,
    manifestDigest: policy.manifestDigest,
    appSnapshotCommit: policy.appSnapshotCommit,
    runtimeRootHash: policy.runtimeRootHash,
    selectionHash: policy.selectionHash,
    sourceGroupsHash: policy.sourceGroupsHash,
    releaseBindingHash: policy.releaseBindingHash,
    policyHash: policyHash(policy),
  };
  if (!exact(genesis, GENESIS_KEYS) || genesis.schemaVersion !== 1
    || genesis.type !== "a6-authority-revocation-genesis" || genesis.authorityEpoch !== 1
    || genesis.authorityId !== genesis.lifecycleId + "-e1" || !/^[a-f0-9]{64}$/.test(genesis.unsignedAuthorityHash)
    || Object.entries(expectedGenesis).some(([key, value]) => genesis[key] !== value)) fail("GENESIS_INVALID");
  const eventsRoot = path.join(root, "events");
  if (!fs.existsSync(eventsRoot)) {
    if (fs.existsSync(path.join(root, "floor.json"))) fail("INCOMPLETE_FLOOR");
    return Object.freeze({ root, sequence: 0, controlHash: null, active: {
      authorityId: genesis.authorityId, authorityEpoch: 1, unsignedAuthorityHash: genesis.unsignedAuthorityHash,
    },
      revokedAuthorityIds: new Set(), successions: new Map() });
  }
  protectedDirectory(eventsRoot);
  const names = fs.readdirSync(eventsRoot).sort();
  if (!names.length) {
    if (fs.existsSync(path.join(root, "floor.json"))) fail("INCOMPLETE_FLOOR");
    return Object.freeze({ root, sequence: 0, controlHash: null, active: {
      authorityId: genesis.authorityId, authorityEpoch: 1, unsignedAuthorityHash: genesis.unsignedAuthorityHash,
    }, revokedAuthorityIds: new Set(), successions: new Map() });
  }
  if (names.length > MAX_EVENTS
    || names.some((name, index) => name !== eventName(index + 1))) fail("EVENT_SET_INVALID");
  const revokedAuthorityIds = new Set();
  const successions = new Map();
  let previousControlHash = null;
  let active = { authorityId: genesis.authorityId, authorityEpoch: 1,
    unsignedAuthorityHash: genesis.unsignedAuthorityHash };
  for (let index = 0; index < names.length; index += 1) {
    const control = protectedJson(path.join(eventsRoot, names[index]));
    await verifySignedA6AuthorityControl(control, policy, { now, pinnedKeys });
    if (control.sequence !== index + 1 || control.previousControlHash !== previousControlHash) {
      fail("CHAIN_INVALID");
    }
    const expected = active || {
      authorityId: control.lifecycleId + "-e1",
      authorityEpoch: 1,
      unsignedAuthorityHash: control.unsignedAuthorityHash,
    };
    if (control.authorityId !== expected.authorityId
      || control.authorityEpoch !== expected.authorityEpoch
      || control.unsignedAuthorityHash !== expected.unsignedAuthorityHash) fail("ACTIVE_TARGET_INVALID");
    if (revokedAuthorityIds.has(control.authorityId)) fail("DUPLICATE_TARGET");
    revokedAuthorityIds.add(control.authorityId);
    if (control.action === "SUPERSEDE") {
      successions.set(control.authorityId, control.successor.authorityId);
      active = control.successor;
    } else {
      active = null;
      if (index !== names.length - 1) fail("TERMINAL_REVOCATION_NOT_LAST");
    }
    previousControlHash = await a6AuthorityControlHash(control);
  }
  const expected = expectedHead(policy, names.length, previousControlHash);
  let head = null;
  try { head = protectedJson(path.join(root, "floor.json")); } catch {
    if (!repairHead) fail("HEAD_INVALID");
  }
  if (!exact(head, HEAD_KEYS)
    || a6AuthorityInternals.canonical(head) !== a6AuthorityInternals.canonical(expected)) {
    if (!repairHead) fail("HEAD_INVALID");
    const temporary = path.join(root, ".floor-" + crypto.randomUUID());
    durableNew(temporary, json(expected));
    fs.renameSync(temporary, path.join(root, "floor.json"));
    sync(root);
  }
  return Object.freeze({ root, sequence: names.length, controlHash: previousControlHash,
    active, revokedAuthorityIds, successions });
}

export async function initializeA6AuthorityRevocationFloor({ root, authority }) {
  if (authority.authorityEpoch !== 1) fail("GENESIS_AUTHORITY_REQUIRED");
  root = protectedDirectory(root, path.join(authority.stateRoot, "a6-authority-revocations"));
  const release = acquireLock(root);
  try {
    const expected = await genesisDocument(authority);
    const file = path.join(root, "genesis.json");
    if (fs.existsSync(file)) {
      if (a6AuthorityInternals.canonical(protectedJson(file)) !== a6AuthorityInternals.canonical(expected)) {
        fail("GENESIS_CONFLICT");
      }
      return expected;
    }
    if (fs.existsSync(path.join(root, "events")) || fs.existsSync(path.join(root, "floor.json"))) {
      fail("INCOMPLETE_FLOOR");
    }
    durableAtomicNew(file, json(expected));
    return expected;
  } finally { release(); }
}

export async function applyA6AuthorityControl({
  root,
  policy: policyInput,
  control,
  now = new Date(),
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS,
  fault = null,
}) {
  const policy = validateA6IssuancePolicy(policyInput);
  root = protectedDirectory(root, path.join(policy.stateRoot, "a6-authority-revocations"));
  const release = acquireLock(root);
  try {
    const floor = await loadA6AuthorityRevocationFloor({ root, policy, now, pinnedKeys, repairHead: true });
    await verifySignedA6AuthorityControl(control, policy, { now, pinnedKeys });
    if (control.sequence === floor.sequence && await a6AuthorityControlHash(control) === floor.controlHash) {
      return Object.freeze({ sequence: control.sequence, controlHash: floor.controlHash, action: control.action,
        authorityId: control.authorityId, successorAuthorityId: control.successor?.authorityId || null });
    }
    if (control.sequence !== floor.sequence + 1
      || control.previousControlHash !== floor.controlHash) fail("NON_MONOTONIC_CONTROL");
    if (floor.sequence > 0 && floor.active === null) fail("TERMINAL_REVOCATION");
    if (floor.active && (control.authorityId !== floor.active.authorityId
      || control.authorityEpoch !== floor.active.authorityEpoch
      || control.unsignedAuthorityHash !== floor.active.unsignedAuthorityHash)) fail("ACTIVE_TARGET_INVALID");
    if (floor.revokedAuthorityIds.has(control.authorityId)) fail("REPLAYED_TARGET");
    const eventsRoot = path.join(root, "events");
    if (!fs.existsSync(eventsRoot)) { fs.mkdirSync(eventsRoot, { mode: 0o700 }); sync(root); }
    if (fault === "before-event") throw new Error("a6 revocation floor: INJECTED_BEFORE_EVENT");
    const controlHash = await a6AuthorityControlHash(control);
    durableAtomicNew(path.join(eventsRoot, eventName(control.sequence)), json(control), root);
    if (fault === "after-event") throw new Error("a6 revocation floor: INJECTED_AFTER_EVENT");
    const head = expectedHead(policy, control.sequence, controlHash);
    const temporary = path.join(root, ".floor-" + crypto.randomUUID());
    durableNew(temporary, json(head));
    fs.renameSync(temporary, path.join(root, "floor.json"));
    sync(root);
    return Object.freeze({ sequence: control.sequence, controlHash, action: control.action,
      authorityId: control.authorityId, successorAuthorityId: control.successor?.authorityId || null });
  } finally {
    release();
  }
}

export async function assertA6AuthorityNotRevoked({
  root,
  policy,
  authority,
  now = new Date(),
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS,
}) {
  await verifySignedA6Authority(authority, policy, { now, pinnedKeys });
  const floor = await loadA6AuthorityRevocationFloor({ root, policy, now, pinnedKeys });
  const unsignedAuthorityHash = await a6UnsignedAuthorityHash(authority);
  if (floor.revokedAuthorityIds.has(authority.authorityId) || (floor.sequence > 0 && floor.active === null)) {
    fail("AUTHORITY_REVOKED");
  }
  const expected = floor.active || {
    authorityId: authority.lifecycleId + "-e1",
    authorityEpoch: 1,
    unsignedAuthorityHash,
  };
  if (authority.authorityId !== expected.authorityId
    || authority.authorityEpoch !== expected.authorityEpoch
    || unsignedAuthorityHash !== expected.unsignedAuthorityHash) fail("AUTHORITY_NOT_CURRENT");
  return Object.freeze({ authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch,
    unsignedAuthorityHash, floorSequence: floor.sequence, floorControlHash: floor.controlHash });
}

function parseArgs(args) {
  const values = {};
  if (args.length % 2) fail("FLAG_VALUE_PAIRS_REQUIRED");
  for (let index = 0; index < args.length; index += 2) {
    if (!args[index].startsWith("--") || values[args[index]]) fail("INVALID_FLAG");
    values[args[index]] = args[index + 1];
  }
  return values;
}

async function main(args) {
  const [command, ...rest] = args;
  const values = parseArgs(rest);
  for (const flag of ["--root", "--policy"]) if (!values[flag]) fail("MISSING_" + flag.slice(2).toUpperCase());
  const options = { root: values["--root"], policy: protectedJson(values["--policy"]) };
  if (command === "apply") {
    if (!values["--control"]) fail("MISSING_CONTROL");
    return applyA6AuthorityControl({ ...options, control: protectedJson(values["--control"]) });
  }
  if (command === "check") {
    if (!values["--authority"]) fail("MISSING_AUTHORITY");
    return assertA6AuthorityNotRevoked({ ...options, authority: protectedJson(values["--authority"]) });
  }
  fail("COMMAND_MUST_BE_APPLY_OR_CHECK");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(json(await main(process.argv.slice(2))));
}
