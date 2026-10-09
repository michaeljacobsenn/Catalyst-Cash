import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APPROVED_ACQUISITION_LEDGER } from '../acquisition-approved-extension.mjs';
import { sha256Canonical } from '../catalog-maintenance-adapter-contracts.mjs';
import { signCatalogEnvelope } from '../../shared/catalogEnvelopeSignature.js';
import { a6AuthorityInternals } from '../../shared/a6BoundedPilotAuthority.js';
import { initializeA6AuthorityRevocationFloor } from '../a6-authority-revocation-floor.mjs';
import { a6PilotScopeCampaign, a6PilotScopeDecision, a6PilotScopeNameForRecords } from '../../shared/a6PilotScopes.js';

export const runtime = path.resolve(process.env.OPTION_B_CANDIDATE_ROOT || process.env.CC_WATCHER_RUNTIME || '');
export const native = name => import(pathToFileURL(path.join(runtime, name)).href);
function removeSealedTree(root) {
  if (!fs.existsSync(root)) return;
  const writable = directory => {
    fs.chmodSync(directory, 0o700);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) writable(target);
      else if (!entry.isSymbolicLink()) fs.chmodSync(target, 0o600);
    }
  };
  writable(root);
  fs.rmSync(root, { recursive: true, force: true });
}
// The ledger every offline root starts from: the lane's disposable fixture (bound by the harness to the supplied
// manifest's baseline), or the approved ledger itself for a local run. Tests take their baseline from it.
export const OFFLINE_SOURCE_LEDGER = process.env.OPTION_B_DISPOSABLE_LEDGER || APPROVED_ACQUISITION_LEDGER;
export function offlineRoot(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bounded-offline-')));
  t.after(() => removeSealedTree(root));
  const ledgerPath = path.join(root, 'acquisition-ledger.jsonl');
  fs.copyFileSync(OFFLINE_SOURCE_LEDGER, ledgerPath);
  return { root, ledgerPath };
}
export function request(overrides = {}) {
  return { requestId: crypto.randomUUID(), sourceId: 'source-0', url: 'https://www.citi.com/pilot',
    attemptId: 'disposable-attempt', manifestDigest: 'a'.repeat(64), appSnapshotCommit: 'b'.repeat(40), ...overrides };
}
export function seed(ledgerPath, count, groupIndex = null, scope = 'EXACT_TEN_RECORD_CAPTURE') {
  const rows = Array.from({ length: count }, () => ({ type: 'START', at: new Date().toISOString(),
    campaign: groupIndex === null ? 'offline-global' : a6PilotScopeCampaign(scope, groupIndex),
    host: 'www.citi.com', transport: 'offline-test-consumption' }));
  fs.appendFileSync(ledgerPath, rows.map(r => JSON.stringify(r) + '\n').join(''));
}
// `hostTrust` (a native fixture's official-host trust, e.g. `f.trust`) makes the A6 role
// keys the same reviewer/judge keys that signed the fixture's FULL evidence, in one store —
// the production topology, where one provisioned store serves the FULL anchor's provenance
// pins, the child's environment and the issuance policy's role keys. Without it the helper
// generates its own store, as the other offline fixtures expect.
export async function createOfflineRoleAuthority(root, binding, { hostTrust = null } = {}) {
  const official = await native('lib/official-host-role-auth.mjs');
  const bounded = await native('lib/bounded-pilot-authorization.mjs');
  const keyStart = new Date(Date.parse(binding.validFrom) - 60_000).toISOString();
  const keyEnd = new Date(Date.parse(binding.validUntil) + 60_000).toISOString();
  const generated = hostTrust ? null : { reviewer: crypto.generateKeyPairSync('ed25519'), judge: crypto.generateKeyPairSync('ed25519') };
  const reviewer = hostTrust ? { privateKey: hostTrust.reviewerPrivateKey } : generated.reviewer;
  const judge = hostTrust ? { privateKey: hostTrust.judgePrivateKey } : generated.judge;
  const keys = hostTrust ? [hostTrust.keys[0], hostTrust.keys[1]] : [{ credentialId: 'test-bounded-reviewer-credential', principalId: 'test-independent-reviewer',
    actor: 'catalog-independent-safety-net', capabilities: ['REVIEW_OFFICIAL_HOST'], algorithm: 'Ed25519',
    publicKeySpkiBase64: generated.reviewer.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    validFrom: keyStart, validUntil: keyEnd },
  { credentialId: 'test-bounded-judge-credential', principalId: 'test-maintenance-judge',
    actor: 'catalog-maintenance-judge', capabilities: ['APPROVE_CATALOG_RECORD', 'APPROVE_OFFICIAL_HOST'], algorithm: 'Ed25519',
    publicKeySpkiBase64: generated.judge.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    validFrom: keyStart, validUntil: keyEnd }];
  if (hostTrust && (keys[0].actor !== 'catalog-independent-safety-net' || keys[1].actor !== 'catalog-maintenance-judge')) throw new Error('host trust roles are not the reviewer/judge pair');
  const trustCore = { schemaVersion: 1, type: 'catalog-official-host-role-trust-store', keys };
  const trustStoreCanonicalHash = official.officialHostTrustStoreCanonicalHash(trustCore);
  if (hostTrust && trustStoreCanonicalHash !== hostTrust.trustStoreCanonicalHash) throw new Error('host trust store hash differs from its keys');
  const trustStorePath = hostTrust ? hostTrust.trustPolicy.trustStorePath : path.join(root, 'official-role-trust.json');
  if (!hostTrust) fs.writeFileSync(trustStorePath, official.canonicalOfficialHostJson({ ...trustCore, trustStoreCanonicalHash }) + '\n', { mode: 0o600 });
  const signRole = (role, actor, capability, credentialId, principalId, privateKey, nonce) => {
    const core = { schemaVersion: 1, type: 'bounded-pilot-role-authorization', role, actor, capability,
      credentialId, principalId, manifestDigest: binding.manifestDigest,
      lifecycleId: binding.lifecycleId, authorityId: binding.authorityId, authorityEpoch: binding.authorityEpoch,
      appSnapshotCommit: binding.appSnapshotCommit, runtimeRootHash: binding.runtimeRootHash,
      selectionHash: binding.selectionHash, sourceGroupsHash: binding.sourceGroupsHash,
      releaseBindingHash: binding.releaseBindingHash, scope: binding.scope ?? 'EXACT_TEN_RECORD_CAPTURE', closedAggregates: true,
      decision: a6PilotScopeDecision(binding.scope ?? 'EXACT_TEN_RECORD_CAPTURE'), issuedAt: binding.validFrom,
      expiresAt: new Date(Math.min(Date.parse(binding.validUntil), Date.parse(binding.validFrom) + (role === 'JUDGE' ? 1800 : 3600) * 1000)).toISOString(),
      nonce, signatureAlgorithm: 'Ed25519' };
    return { ...core, signatureBase64: crypto.sign(null, bounded.roleSigningBytes(core), privateKey).toString('base64') };
  };
  const reviewerAuthorization = signRole('REVIEWER', keys[0].actor, 'REVIEW_OFFICIAL_HOST', keys[0].credentialId,
    keys[0].principalId, reviewer.privateKey, 'bounded-pilot-reviewer-nonce');
  const judgeAuthorization = signRole('JUDGE', keys[1].actor, 'APPROVE_CATALOG_RECORD', keys[1].credentialId,
    keys[1].principalId, judge.privateKey, await a6AuthorityInternals.reviewerBindingNonce(reviewerAuthorization));
  return { trustStorePath, trustStoreCanonicalHash,
    roles: { reviewerPrincipalId: keys[0].principalId, judgePrincipalId: keys[1].principalId },
    roleAuthorizations: { reviewer: reviewerAuthorization, judge: judgeAuthorization },
    standingSigners: { reviewer: reviewer.privateKey, judge: judge.privateKey },
    standingRoleKeys: { reviewer: keys[0], judge: keys[1] },
    revocationAuthorization: { schemaVersion: 1, type: 'bounded-pilot-revocation-authorization',
      authorityId: 'test-revocation-authority', contract: 'EXISTING_GOVERNED_RELEASE_VERIFICATION',
      status: 'REQUIRE_CURRENT_AT_CHILD_START', manifestDigest: binding.manifestDigest,
      appSnapshotCommit: binding.appSnapshotCommit, releaseBindingHash: binding.releaseBindingHash,
      releaseBundle: binding.releaseBundle, releaseBinding: binding.releaseBinding } };
}
export async function campaignFixture(t, { body, retry, redirect, scope: scopeOverride } = {}) {
  const f = offlineRoot(t);
  const { createWatcherTransportFixture } = await native('test/helpers/watcher-transport-fixture.mjs');
  const { verifyRuntimePackageIntegrity } = await native('lib/runtime-package-integrity.mjs');
  const runtimeRootHash = verifyRuntimePackageIntegrity({ root: runtime }).rootHash;
  const stateRoot = path.join(f.root, 'state'); fs.mkdirSync(stateRoot);
  const transport = createWatcherTransportFixture(t, stateRoot, { runtimePackageRootHash: runtimeRootHash });
  const pilot = JSON.parse(fs.readFileSync(process.env.OPTION_B_MANIFEST || 'catalog/option-b-pilot-manifest.json'));
  const sources = pilot.sourceGroups.map(g => ({ sourceId: 'source-' + g.index, urls: [{ url: g.sourceUrl }] }));
  // The authority names the manifest's own approved scope (exactly its records).
  // The authority names the manifest's own approved scope, unless a test substitutes another to prove it refuses.
  const scope = scopeOverride ?? a6PilotScopeNameForRecords(pilot.selectedRecords.map(record => record.recordId));
  if (!scope) throw new Error('offline fixture: the pilot manifest is not an approved scope');
  const file = path.join(f.root, 'authority.json');
  const keyPair = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey('pkcs8', keyPair.privateKey)).toString('base64url');
  const qualificationPublicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey('spki', keyPair.publicKey)).toString('base64url');
  const sign = async value => {
    const { signature: _signature, ...unsigned } = value;
    return signCatalogEnvelope(unsigned, { keyId: 'test-bounded-pilot', privateKeyPkcs8, subtle: crypto.webcrypto.subtle });
  };
  const validFrom = new Date(Date.now() - 60000).toISOString(), validUntil = new Date(Date.now() + 600000).toISOString();
  const releaseBundle = path.join(f.root, 'release-bundle'), releaseBinding = path.join(f.root, 'release-binding.json');
  const authorityBinding = { manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit,
    runtimeRootHash, selectionHash: 'e'.repeat(64), sourceGroupsHash: sha256Canonical(pilot.sourceGroups),
    releaseBindingHash: 'c'.repeat(64), policyHash: 'f'.repeat(64), releaseBundle, releaseBinding, validFrom, validUntil };
  authorityBinding.lifecycleId = 'a6-' + authorityBinding.releaseBindingHash;
  authorityBinding.authorityEpoch = 1;
  authorityBinding.authorityId = authorityBinding.lifecycleId + '-e1';
  authorityBinding.scope = scope;
  const roleAuthority = await createOfflineRoleAuthority(f.root, authorityBinding);
  const watcherEnvironment = {
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roleAuthority.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roleAuthority.trustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: transport.context.signingCredential.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: transport.context.trustStore.canonicalHash,
  };
  const offlineTransport = { body: body || '<html><body>terms '.repeat(100) + '</body></html>',
    log: path.join(f.root, 'dispatches.jsonl'), ...(retry === undefined ? {} : { retry }),
    ...(redirect === undefined ? {} : { redirect }) };
  const config = await sign({ schemaVersion: 2, type: 'governed-bounded-pilot-authorization', mode: 'OFFLINE_QUALIFICATION',
    lifecycleId: authorityBinding.lifecycleId, authorityId: authorityBinding.authorityId, authorityEpoch: 1, supersedes: null,
    scope, manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit,
    runtimeRootHash, releaseBindingHash: authorityBinding.releaseBindingHash, sourceGroupsHash: authorityBinding.sourceGroupsHash,
    policyHash: authorityBinding.policyHash,
    watcherTrustHash: transport.context.trustStore.canonicalHash, watcherPrincipalId: transport.context.signingCredential.principalId,
    selectionAllowed: true, selectionHash: 'e'.repeat(64), closedAggregates: true, revoked: false, ledgerPath: f.ledgerPath,
    stateRoot, releaseBundle, releaseBinding,
    watcherEnvironment, qualificationPublicKey,
    roles: { watcherPrincipalId: transport.context.signingCredential.principalId,
      ...roleAuthority.roles,
      revocationAuthorityId: 'test-revocation-authority', appSignerKeyId: 'test-bounded-pilot' },
    roleAuthorizations: roleAuthority.roleAuthorizations, revocationAuthorization: roleAuthority.revocationAuthorization,
    validFrom, validUntil,
    offlineTransport });
  fs.writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  await initializeA6AuthorityRevocationFloor({
    root: path.join(stateRoot, 'a6-authority-revocations'),
    authority: config,
  });
  const scopedContextFor = authority => ({ occurrence: 'daily:2026-03-08', claimToken: 'test-scoped-claim-token', owner: 'test-scoped-owner', ownerEpoch: 1, authorityHash: crypto.createHash('sha256').update(JSON.stringify(authority)).digest('hex'), authorityEpoch: authority.authorityEpoch, cohortHash: crypto.createHash('sha256').update(JSON.stringify(pilot.selectedRecords.map(record => record.recordId).sort())).digest('hex'), selectionHash: authority.selectionHash });
  const scopedContext = scopedContextFor(config);
  const { loadCampaignAuthority } = await native('lib/bounded-campaign.mjs');
  const campaign = await loadCampaignAuthority({ file, pilot, runtimeRootHash, context: transport.context, releaseBindingHash: config.releaseBindingHash, sources, scopedContext });
  return { ...f, file, config, sign, pilot, sources, transport, stateRoot, campaign, runtimeRootHash, roleAuthority, scopedContext, scopedContextFor };
}
