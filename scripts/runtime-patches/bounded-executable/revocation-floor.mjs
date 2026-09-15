import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalCatalogJson, catalogEnvelopeSignaturePayload } from './catalog-envelope-signature.mjs';
import { ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS } from './catalog-signing-keys.mjs';

const HASH = /^[a-f0-9]{64}$/u;
const CONTROL_KEYS = [
  'action', 'appSnapshotCommit', 'authorityEpoch', 'authorityId', 'controlId', 'issuedAt',
  'lifecycleId', 'manifestDigest', 'previousControlHash', 'reason', 'releaseBindingHash',
  'policyHash', 'revocationAuthorityId', 'runtimeRootHash', 'schemaVersion', 'scope', 'selectionHash', 'sequence',
  'sourceGroupsHash', 'successor', 'type', 'unsignedAuthorityHash',
];
const GENESIS_KEYS = [
  'appSnapshotCommit', 'authorityEpoch', 'authorityId', 'lifecycleId', 'manifestDigest',
  'policyHash', 'releaseBindingHash', 'runtimeRootHash', 'schemaVersion', 'selectionHash', 'sourceGroupsHash',
  'type', 'unsignedAuthorityHash',
];
const HEAD_KEYS = [
  'appSnapshotCommit', 'controlHash', 'eventCount', 'lifecycleId', 'manifestDigest', 'policyHash',
  'releaseBindingHash', 'revocationAuthorityId', 'schemaVersion', 'sequence', 'type',
];
function fail(code) { throw new Error('bounded revocation floor: ' + code); }
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    && Object.keys(value).sort().join('\n') === [...keys].sort().join('\n');
}
function protectedDirectory(root) {
  root = path.resolve(root);
  if (fs.realpathSync(root) !== root) fail('UNSAFE_ROOT');
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    fail('PROTECTED_ROOT_REQUIRED');
  }
  return root;
}
function protectedJson(file) {
  if (fs.realpathSync(file) !== path.resolve(file)) fail('UNSAFE_FILE');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1
      || (stat.mode & 0o077) || stat.size < 2 || stat.size > 1024 * 1024) fail('PROTECTED_FILE_REQUIRED');
    return JSON.parse(fs.readFileSync(fd));
  } finally { fs.closeSync(fd); }
}
function sync(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function durableGenesis(file, bytes) {
  const parent = path.dirname(file), temporary = path.join(parent, '.pending-genesis-' + crypto.randomUUID());
  try {
    const descriptor = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    sync(parent); fs.linkSync(temporary, file); fs.unlinkSync(temporary); sync(parent);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function acquireLock(root) {
  const lock = path.join(root, '.revocation-floor.lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    protectedDirectory(lock);
    if (fs.readdirSync(lock).join('\n') !== 'owner.json') fail('INTERRUPTED_CONTROL_INVALID');
    const owner = protectedJson(path.join(lock, 'owner.json'));
    if (!Number.isSafeInteger(owner?.pid) || owner.pid < 1
      || typeof owner.token !== 'string' || !/^[a-f0-9-]{36}$/u.test(owner.token)) {
      fail('INTERRUPTED_CONTROL_INVALID');
    }
    try { process.kill(owner.pid, 0); fail('CONCURRENT_CONTROL'); }
    catch (killError) { if (killError?.code !== 'ESRCH') throw killError; }
    fs.rmSync(lock, { recursive: true }); sync(root);
    try { fs.mkdirSync(lock, { mode: 0o700 }); } catch { fail('CONCURRENT_CONTROL'); }
  }
  const ownerFile = path.join(lock, 'owner.json');
  try {
    const descriptor = fs.openSync(ownerFile, 'wx', 0o600);
    try {
      fs.writeFileSync(descriptor, JSON.stringify({ pid: process.pid, token: crypto.randomUUID() }) + '\n');
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    sync(lock); sync(root);
  } catch (error) {
    fs.rmSync(lock, { recursive: true, force: true }); sync(root); throw error;
  }
  return () => { fs.rmSync(lock, { recursive: true }); sync(root); };
}
function hashControl(control) {
  const { signature: _signature, ...unsigned } = control;
  return crypto.createHash('sha256').update(canonicalCatalogJson(unsigned)).digest('hex');
}
function unsignedAuthorityHash(authority) {
  const { signature: _signature, ...unsigned } = authority;
  return crypto.createHash('sha256').update(canonicalCatalogJson(unsigned)).digest('hex');
}
export function initializeA6RuntimeRevocationFloor({ root, authority }) {
  const expected = path.join(authority.stateRoot, 'a6-authority-revocations');
  root = path.resolve(root);
  if (root !== path.resolve(expected)) fail('WRONG_FLOOR_ROOT');
  if (!fs.existsSync(root)) fs.mkdirSync(root, { mode: 0o700 });
  root = protectedDirectory(root);
  const genesis = { schemaVersion: 1, type: 'a6-authority-revocation-genesis',
    lifecycleId: authority.lifecycleId, authorityId: authority.authorityId,
    authorityEpoch: authority.authorityEpoch, unsignedAuthorityHash: unsignedAuthorityHash(authority),
    manifestDigest: authority.manifestDigest, appSnapshotCommit: authority.appSnapshotCommit,
    runtimeRootHash: authority.runtimeRootHash, selectionHash: authority.selectionHash,
    sourceGroupsHash: authority.sourceGroupsHash, releaseBindingHash: authority.releaseBindingHash,
    policyHash: authority.policyHash };
  if (authority.authorityEpoch !== 1 || fs.existsSync(path.join(root, 'events'))
    || fs.existsSync(path.join(root, 'floor.json'))) fail('GENESIS_AUTHORITY_REQUIRED');
  const file = path.join(root, 'genesis.json');
  if (fs.existsSync(file)) {
    if (canonicalCatalogJson(protectedJson(file)) !== canonicalCatalogJson(genesis)) fail('GENESIS_CONFLICT');
  } else durableGenesis(file, Buffer.from(JSON.stringify(genesis, null, 2) + '\n'));
  return genesis;
}
function verifyControlSignature(control) {
  const signature = control.signature;
  if (!exact(signature, ['algorithm', 'keyId', 'value'])
    || signature.algorithm !== 'ECDSA-P256-SHA256'
    || signature.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID
    || typeof signature.value !== 'string' || !/^[A-Za-z0-9_-]+$/u.test(signature.value)) {
    fail('CONTROL_SIGNATURE_INVALID');
  }
  const signatureBytes = Buffer.from(signature.value, 'base64url');
  if (signatureBytes.length !== 64 || signatureBytes.toString('base64url') !== signature.value) {
    fail('CONTROL_SIGNATURE_INVALID');
  }
  const pinned = PINNED_CATALOG_PUBLIC_KEYS[signature.keyId];
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(pinned, 'base64url'), format: 'der', type: 'spki' });
    const valid = crypto.verify('sha256', Buffer.from(catalogEnvelopeSignaturePayload(control)),
      { key, dsaEncoding: 'ieee-p1363' }, signatureBytes);
    if (!valid) fail('CONTROL_SIGNATURE_INVALID');
  } catch (error) {
    if (String(error?.message || '').startsWith('bounded revocation floor:')) throw error;
    fail('CONTROL_SIGNATURE_INVALID');
  }
}
function bound(control, authority) {
  return control.lifecycleId === authority.lifecycleId && control.scope === authority.scope
    && control.revocationAuthorityId === authority.roles.revocationAuthorityId
    && control.manifestDigest === authority.manifestDigest
    && control.appSnapshotCommit === authority.appSnapshotCommit
    && control.runtimeRootHash === authority.runtimeRootHash
    && control.selectionHash === authority.selectionHash
    && control.sourceGroupsHash === authority.sourceGroupsHash
    && control.releaseBindingHash === authority.releaseBindingHash
    && control.policyHash === authority.policyHash;
}
function validSuccessor(value, authority, epoch) {
  return exact(value, ['authorityEpoch', 'authorityId', 'unsignedAuthorityHash'])
    && value.authorityEpoch === epoch && value.authorityId === authority.lifecycleId + '-e' + epoch
    && HASH.test(value.unsignedAuthorityHash || '');
}
export function verifyA6RuntimeRevocationFloor({ root, authority }) {
  if (path.resolve(root) !== path.resolve(path.join(authority.stateRoot, 'a6-authority-revocations'))) {
    fail('WRONG_FLOOR_ROOT');
  }
  if (!fs.existsSync(path.resolve(root))) fail('GENESIS_MISSING');
  root = protectedDirectory(root);
  const genesis = protectedJson(path.join(root, 'genesis.json'));
  const genesisHash = unsignedAuthorityHash(authority);
  if (!exact(genesis, GENESIS_KEYS) || genesis.schemaVersion !== 1 || genesis.type !== 'a6-authority-revocation-genesis'
    || genesis.lifecycleId !== authority.lifecycleId || genesis.authorityEpoch !== 1
    || genesis.authorityId !== authority.lifecycleId + '-e1'
    || genesis.manifestDigest !== authority.manifestDigest
    || genesis.appSnapshotCommit !== authority.appSnapshotCommit
    || genesis.runtimeRootHash !== authority.runtimeRootHash
    || genesis.selectionHash !== authority.selectionHash
    || genesis.sourceGroupsHash !== authority.sourceGroupsHash
    || genesis.releaseBindingHash !== authority.releaseBindingHash
    || genesis.policyHash !== authority.policyHash || !HASH.test(authority.policyHash || '')
    || (authority.authorityEpoch === 1 && genesis.unsignedAuthorityHash !== genesisHash)) fail('GENESIS_INVALID');
  const eventsRoot = path.join(root, 'events');
  if (!fs.existsSync(eventsRoot)) {
    if (fs.existsSync(path.join(root, 'floor.json')) || authority.authorityEpoch !== 1) fail('GENESIS_INVALID');
    return { sequence: 0, activeAuthorityId: authority.authorityId };
  }
  protectedDirectory(eventsRoot);
  const names = fs.readdirSync(eventsRoot).sort();
  if (!names.length || names.length > 10_000) fail('EVENT_SET_INVALID');
  let previous = null, active = { authorityId: genesis.authorityId, authorityEpoch: 1,
    unsignedAuthorityHash: genesis.unsignedAuthorityHash };
  for (let index = 0; index < names.length; index += 1) {
    if (names[index] !== 'control-' + String(index + 1).padStart(12, '0') + '.json') fail('EVENT_SET_INVALID');
    const control = protectedJson(path.join(eventsRoot, names[index]));
    const issuedAt = Date.parse(control.issuedAt);
    if (!exact(control, [...CONTROL_KEYS, 'signature']) || control.schemaVersion !== 2
      || control.type !== 'a6-authority-control' || control.sequence !== index + 1
      || control.previousControlHash !== previous || !bound(control, authority)
      || control.controlId !== authority.lifecycleId + '-control-' + control.sequence
      || !Number.isFinite(issuedAt) || new Date(issuedAt).toISOString() !== control.issuedAt
      || issuedAt > Date.now() + 300_000 || !HASH.test(control.unsignedAuthorityHash || '')
      || (control.sequence === 1 ? control.previousControlHash !== null : !HASH.test(control.previousControlHash || ''))) {
      fail('CONTROL_INVALID');
    }
    if (control.action === 'REVOKE') {
      if (control.reason !== 'ROOT_REVOKE' || control.successor !== null) fail('CONTROL_INVALID');
    } else if (control.action !== 'SUPERSEDE' || control.reason !== 'ROOT_SUPERSEDE'
      || !validSuccessor(control.successor, authority, control.authorityEpoch + 1)) fail('CONTROL_INVALID');
    verifyControlSignature(control);
    const expected = active;
    if (control.authorityId !== expected.authorityId || control.authorityEpoch !== expected.authorityEpoch
      || control.unsignedAuthorityHash !== expected.unsignedAuthorityHash) fail('ACTIVE_TARGET_INVALID');
    active = control.action === 'SUPERSEDE' ? control.successor : null;
    if (control.action === 'REVOKE' && index !== names.length - 1) fail('TERMINAL_REVOKE_INVALID');
    previous = hashControl(control);
  }
  const head = protectedJson(path.join(root, 'floor.json'));
  if (!exact(head, HEAD_KEYS) || head.schemaVersion !== 1 || head.type !== 'a6-authority-revocation-floor'
    || head.sequence !== names.length || head.eventCount !== names.length || head.controlHash !== previous
    || head.lifecycleId !== authority.lifecycleId || head.manifestDigest !== authority.manifestDigest
    || head.appSnapshotCommit !== authority.appSnapshotCommit
    || head.releaseBindingHash !== authority.releaseBindingHash
    || head.revocationAuthorityId !== authority.roles.revocationAuthorityId
    || head.policyHash !== authority.policyHash) fail('HEAD_INVALID');
  if (!active) fail('AUTHORITY_REVOKED');
  const hash = unsignedAuthorityHash(authority);
  if (active.authorityId !== authority.authorityId || active.authorityEpoch !== authority.authorityEpoch
    || active.unsignedAuthorityHash !== hash) fail('AUTHORITY_NOT_CURRENT');
  return { sequence: names.length, activeAuthorityId: active.authorityId };
}

export function withA6ActiveAuthority({ root, authority }, action) {
  root = protectedDirectory(root);
  const release = acquireLock(root);
  try {
    verifyA6RuntimeRevocationFloor({ root, authority });
    return action();
  } finally {
    release();
  }
}
