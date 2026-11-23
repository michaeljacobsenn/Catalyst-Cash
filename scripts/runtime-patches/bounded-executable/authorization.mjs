import crypto from 'node:crypto';
import path from 'node:path';
import { verifyCatalogEnvelopeSignature } from './catalog-envelope-signature.mjs';
import { ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS } from './catalog-signing-keys.mjs';
import { loadOfficialHostTrustStore, officialHostHashJson } from './official-host-role-auth.mjs';
import { validateA6CaptureStandingPolicy } from './a6-capture-standing-policy.mjs';
import { a6PilotScope, a6PilotScopeDecision } from './a6-pilot-scopes.mjs';

const HASH = /^[a-f0-9]{64}$/u;
const COMMIT = /^[a-f0-9]{40}$/u;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u;
const ALLOWED_WATCHER_ENVIRONMENT = Object.freeze([
  'CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH',
  'CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256',
  'CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH',
  'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH',
  'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256',
]);
const AUTHORITY_KEYS = Object.freeze([
  'allocation', 'appSnapshotCommit', 'authorityEpoch', 'authorityId', 'closedAggregates', 'ledgerPath', 'lifecycleId', 'manifestDigest', 'mode', 'offlineTransport',
  'qualificationPublicKey', 'releaseBinding', 'releaseBindingHash', 'releaseBundle',
  'revocationAuthorization', 'revoked', 'roleAuthorizations', 'roles', 'policyHash', 'runtimeRootHash', 'schemaVersion', 'scope', 'selectionAllowed',
  'selectionHash', 'signature', 'sourceGroupsHash', 'standingPolicy', 'stateRoot', 'supersedes', 'type', 'validFrom',
  'validUntil', 'watcherEnvironment', 'watcherPrincipalId', 'watcherTrustHash',
]);
const LEGACY_AUTHORITY_KEYS = Object.freeze(AUTHORITY_KEYS.filter(key => key !== 'allocation' && key !== 'standingPolicy'));
const ALLOCATION_AUTHORITY_KEYS = Object.freeze(AUTHORITY_KEYS.filter(key => key !== 'standingPolicy'));
const ROLE_KEYS = Object.freeze([
  'appSignerKeyId', 'judgePrincipalId', 'reviewerPrincipalId',
  'revocationAuthorityId', 'watcherPrincipalId',
]);
const ROLE_AUTHORIZATION_KEYS = Object.freeze([
  'actor', 'appSnapshotCommit', 'authorityEpoch', 'authorityId', 'capability', 'closedAggregates', 'credentialId', 'decision',
  'expiresAt', 'issuedAt', 'manifestDigest', 'nonce', 'principalId', 'releaseBindingHash', 'role',
  'lifecycleId', 'runtimeRootHash', 'schemaVersion', 'scope', 'selectionHash', 'signatureAlgorithm',
  'signatureBase64', 'sourceGroupsHash', 'type',
]);
const REVOCATION_AUTHORIZATION_KEYS = Object.freeze([
  'appSnapshotCommit', 'authorityId', 'contract', 'manifestDigest', 'releaseBinding',
  'releaseBindingHash', 'releaseBundle', 'schemaVersion', 'status', 'type',
]);
const ROLE_SIGNATURE_DOMAIN = 'CATALYST_BOUNDED_PILOT_ROLE_AUTHORIZATION_V1';

function fail(reason) { throw new TypeError('bounded authorization: ' + reason); }
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\n') === [...keys].sort().join('\n');
}
function absolute(value) {
  return typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value;
}
function roleCore(authorization) {
  const { signatureBase64: _signatureBase64, ...core } = authorization;
  return core;
}
function roleSigningBytes(core) {
  return Buffer.concat([Buffer.from(ROLE_SIGNATURE_DOMAIN), Buffer.from([0]),
    Buffer.from(officialHostHashJson(core), 'hex')]);
}
function verifyRoleAuthorization(authorization, { authority, trustedKey, role, actor, capability, now, restoreOnly }) {
  if (!exact(authorization, ROLE_AUTHORIZATION_KEYS) || authorization.schemaVersion !== 1
    || authorization.type !== 'bounded-pilot-role-authorization' || authorization.role !== role
    || authorization.actor !== actor || authorization.capability !== capability
    || authorization.credentialId !== trustedKey.credentialId || authorization.principalId !== trustedKey.principalId
    || authorization.manifestDigest !== authority.manifestDigest
    || authorization.lifecycleId !== authority.lifecycleId
    || authorization.authorityId !== authority.authorityId
    || authorization.authorityEpoch !== authority.authorityEpoch
    || authorization.appSnapshotCommit !== authority.appSnapshotCommit
    || authorization.runtimeRootHash !== authority.runtimeRootHash
    || authorization.selectionHash !== authority.selectionHash
    || authorization.sourceGroupsHash !== authority.sourceGroupsHash
    || authorization.releaseBindingHash !== authority.releaseBindingHash
    || authorization.scope !== authority.scope || authorization.closedAggregates !== true
    || authorization.decision !== a6PilotScopeDecision(authority.scope)
    || authorization.signatureAlgorithm !== 'Ed25519'
    || !/^[A-Za-z0-9_-]{16,128}$/u.test(authorization.nonce || '')) fail(role + ' authorization binding invalid');
  const issued = Date.parse(authorization.issuedAt), expires = Date.parse(authorization.expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expires)
    || new Date(issued).toISOString() !== authorization.issuedAt || new Date(expires).toISOString() !== authorization.expiresAt
    || expires <= issued || expires - issued > 3_600_000
    || issued < Date.parse(authority.validFrom) || expires > Date.parse(authority.validUntil)
    || issued < trustedKey.validFromMs || expires > trustedKey.validUntilMs
    || (!restoreOnly && (now.getTime() < issued - 300_000 || now.getTime() >= expires))) fail(role + ' authorization time invalid');
  let signature;
  try {
    signature = Buffer.from(authorization.signatureBase64, 'base64');
  } catch { fail(role + ' authorization signature invalid'); }
  if (signature.length !== 64 || signature.toString('base64') !== authorization.signatureBase64
    || !crypto.verify(null, roleSigningBytes(roleCore(authorization)), trustedKey.publicKey, signature)) {
    fail(role + ' authorization signature invalid');
  }
}

export async function verifyBoundedPilotAuthorization(authority, { offline = false, restoreOnly = false, now = new Date() } = {}) {
  const authorityKeys = authority?.schemaVersion === 3 ? AUTHORITY_KEYS
    : authority?.allocation ? ALLOCATION_AUTHORITY_KEYS : LEGACY_AUTHORITY_KEYS;
  if (!exact(authority, authorityKeys) || !exact(authority.roles, ROLE_KEYS)
    || (authority.schemaVersion !== 2 && authority.schemaVersion !== 3) || authority.type !== 'governed-bounded-pilot-authorization'
    || authority.mode !== (offline ? 'OFFLINE_QUALIFICATION' : 'SUPERVISED')
    || (offline ? !authority.offlineTransport || typeof authority.offlineTransport !== 'object' : authority.offlineTransport !== null)
    || a6PilotScope(authority.scope) === null || authority.closedAggregates !== true
    || !HASH.test(authority.manifestDigest || '') || !COMMIT.test(authority.appSnapshotCommit || '')
    || !HASH.test(authority.runtimeRootHash || '') || !HASH.test(authority.releaseBindingHash || '')
    || !HASH.test(authority.policyHash || '')
    || !HASH.test(authority.sourceGroupsHash || '') || !HASH.test(authority.watcherTrustHash || '')
    || !HASH.test(authority.selectionHash || '') || !ID.test(authority.watcherPrincipalId || '')
    || authority.lifecycleId !== 'a6-' + authority.releaseBindingHash
    || !Number.isSafeInteger(authority.authorityEpoch) || authority.authorityEpoch < 1
    || authority.authorityId !== authority.lifecycleId + '-e' + authority.authorityEpoch
    || authority.roles.watcherPrincipalId !== authority.watcherPrincipalId
    || Object.values(authority.roles).some(value => !ID.test(value || ''))
    || new Set([authority.roles.watcherPrincipalId, authority.roles.reviewerPrincipalId,
      authority.roles.judgePrincipalId, authority.roles.revocationAuthorityId]).size !== 4
    || !absolute(authority.ledgerPath) || !absolute(authority.stateRoot)
    || !absolute(authority.releaseBundle) || !absolute(authority.releaseBinding)
    || !exact(authority.watcherEnvironment, ALLOWED_WATCHER_ENVIRONMENT)
    || authority.roles.appSignerKeyId !== authority.signature?.keyId) fail('schema or role binding invalid');
  if (authority.authorityEpoch === 1 ? authority.supersedes !== null
    : !exact(authority.supersedes, ['authorityEpoch', 'authorityId', 'unsignedAuthorityHash'])
      || authority.supersedes.authorityEpoch !== authority.authorityEpoch - 1
      || authority.supersedes.authorityId !== authority.lifecycleId + '-e' + (authority.authorityEpoch - 1)
      || !HASH.test(authority.supersedes.unsignedAuthorityHash || '')) fail('supersession binding invalid');
  for (const [key, value] of Object.entries(authority.watcherEnvironment)) {
    if (key.endsWith('_SHA256') ? !HASH.test(value || '') : !absolute(value)) fail('watcher environment invalid');
  }
  const validFrom = Date.parse(authority.validFrom), validUntil = Date.parse(authority.validUntil), current = now.getTime();
  if (!Number.isFinite(validFrom) || !Number.isFinite(validUntil)
    || new Date(validFrom).toISOString() !== authority.validFrom
    || new Date(validUntil).toISOString() !== authority.validUntil
    || validFrom > current || (!restoreOnly && current >= validUntil)) fail('authority time invalid');
  if (authority.schemaVersion === 3 && (validFrom < Date.parse(authority.standingPolicy?.windowStart)
    || validUntil > Date.parse(authority.standingPolicy?.windowEnd))) fail('standing policy does not contain authority window');
  if (restoreOnly ? authority.revoked !== true && authority.revoked !== false
    : authority.revoked !== false || authority.selectionAllowed !== true) fail('authority revoked or selection unavailable');
  let pinnedKeys;
  if (offline) {
    if (typeof authority.qualificationPublicKey !== 'string'
      || !authority.signature.keyId.startsWith('test-')) fail('test-only signer required');
    pinnedKeys = { [authority.signature.keyId]: authority.qualificationPublicKey };
  } else {
    if (authority.qualificationPublicKey !== null
      || authority.signature.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID) fail('operational signer is not pinned');
    pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS;
  }
  const verified = await verifyCatalogEnvelopeSignature(authority, { pinnedKeys });
  if (!verified.valid) fail('signature invalid: ' + verified.reason);
  const trustStore = loadOfficialHostTrustStore({ trustPolicy: {
    trustStorePath: authority.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,
    expectedTrustStoreHash: authority.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256,
  }, stateRoot: authority.stateRoot });
  if (authority.roles.reviewerPrincipalId !== trustStore.reviewer.principalId
    || authority.roles.judgePrincipalId !== trustStore.approver.principalId
    || !exact(authority.roleAuthorizations, ['judge', 'reviewer'])) fail('role trust principals invalid');
  // The standing keys are the ones the Worker-signed authority carries in its standing policy;
  // the official-host keys are passed only so a standing key can never be one of them.
  if (authority.schemaVersion === 3) {
    let standingNow = now;
    if (restoreOnly) {
      // Recovery checks the common signed validity interval. Actual execution
      // always uses the current clock, and every signature and subject binding
      // is verified below in either mode. No stored timestamp is rewritten.
      const standing = authority.standingPolicy;
      const authorizations = [standing?.reviewerAuthorization, standing?.judgeAuthorization,
        authority.roleAuthorizations.reviewer, authority.roleAuthorizations.judge];
      const from = Math.max(validFrom, Date.parse(standing?.windowStart),
        ...authorizations.map(value => Date.parse(value?.issuedAt)));
      const until = Math.min(validUntil, Date.parse(standing?.windowEnd),
        ...authorizations.map(value => Date.parse(value?.expiresAt)));
      if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until || from > current)
        fail('restore standing policy has no prior common signed validity interval');
      standingNow = new Date(from);
    }
    await validateA6CaptureStandingPolicy(authority.standingPolicy, {
      subject: authority, officialRoleKeys: { reviewer: trustStore.reviewer, judge: trustStore.approver }, now: standingNow,
    });
  }
  verifyRoleAuthorization(authority.roleAuthorizations.reviewer, { authority, trustedKey: trustStore.reviewer,
    role: 'REVIEWER', actor: 'catalog-independent-safety-net', capability: 'REVIEW_OFFICIAL_HOST', now, restoreOnly });
  verifyRoleAuthorization(authority.roleAuthorizations.judge, { authority, trustedKey: trustStore.approver,
    role: 'JUDGE', actor: 'catalog-maintenance-judge', capability: 'APPROVE_CATALOG_RECORD', now, restoreOnly });
  const revocation = authority.revocationAuthorization;
  if (!exact(revocation, REVOCATION_AUTHORIZATION_KEYS) || revocation.schemaVersion !== 1
    || revocation.type !== 'bounded-pilot-revocation-authorization'
    || revocation.authorityId !== authority.roles.revocationAuthorityId
    || revocation.contract !== 'EXISTING_GOVERNED_RELEASE_VERIFICATION'
    || revocation.status !== 'REQUIRE_CURRENT_AT_CHILD_START'
    || revocation.manifestDigest !== authority.manifestDigest
    || revocation.appSnapshotCommit !== authority.appSnapshotCommit
    || revocation.releaseBindingHash !== authority.releaseBindingHash
    || revocation.releaseBundle !== authority.releaseBundle
    || revocation.releaseBinding !== authority.releaseBinding) fail('revocation authorization binding invalid');
  return Object.freeze({ authority, signature: verified, restoreOnly });
}

export { ALLOWED_WATCHER_ENVIRONMENT, ROLE_SIGNATURE_DOMAIN, roleSigningBytes };
