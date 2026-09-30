import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createOfflineRoleAuthority, offlineRoot } from './test-helpers/bounded-offline.mjs';
import { signCatalogEnvelope } from '../shared/catalogEnvelopeSignature.js';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { verifyFrozenPilotApplication } from './frozen-pilot-application.mjs';
import { a6PilotScopeNameForRecords } from '../shared/a6PilotScopes.js';

const selectionModule = process.env.OPTION_B_SELECTION_MODULE || './option-b-protected-selection.mjs';
const selectionCli = process.env.OPTION_B_SELECTION_MODULE
  ? fileURLToPath(selectionModule) : 'scripts/option-b-protected-selection.mjs';
const api = await import(selectionModule);
// The executable the staged plist should name: this run's selector, resolved the
// same way the module resolves its own URL.
const selectorProgramPath = fileURLToPath(new URL(selectionModule, import.meta.url));
const repository = path.resolve(path.dirname(selectorProgramPath), '..');
const canonicalSelectorPath = path.join(repository, 'scripts/option-b-protected-selection.mjs');
const frozenApp = process.env.OPTION_B_FROZEN_APP || '/private/tmp/bounded-frozen-app-61efa670';
const fullPlist = process.env.OPTION_B_FULL_PLIST || '/Users/michaeljacobsen/Library/LaunchAgents/com.catalystcash.catalog-control.plist';
const hasSelectionFixtures = Boolean(process.env.OPTION_B_CANDIDATE_ROOT
  && process.env.OPTION_B_MANIFEST && process.env.OPTION_B_PRIOR_RUNTIME
  && process.env.OPTION_B_FROZEN_APP && process.env.OPTION_B_FULL_PLIST);
test('governed selector exposes an executable cutover and rollback', () => {
  assert.equal(typeof api.cutoverExecutableSelection, 'function');
  assert.equal(typeof api.rollbackExecutableSelection, 'function');
});
test('current semantic binding passes while unresolved or missing state refuses', () => {
  const manifest = JSON.parse(fs.readFileSync('catalog/option-b-pilot-manifest.json'));
  assert.doesNotThrow(() => api.requireReconciledOperationalPreparation(manifest));
  assert.throws(() => api.requireReconciledOperationalPreparation({}), /UNRESOLVED_SEMANTIC/);
  const unresolved = structuredClone(manifest);
  unresolved.preparationQualification.currentSemanticClaimBindingDrift =
    unresolved.preparationQualification.reconciledSemanticClaimBindings;
  assert.throws(() => api.requireReconciledOperationalPreparation(unresolved), /UNRESOLVED_SEMANTIC/);
});
test('dead pre-transaction selection lock recovers only when the pointer is unchanged', async t => {
  const f = offlineRoot(t), root = path.join(f.root, 'install'); fs.mkdirSync(root, { mode: 0o700 });
  const before = Buffer.from('{"legacy":true}\n');
  fs.writeFileSync(path.join(root, 'current.json'), before, { mode: 0o600 });
  const directory = path.join(root, '.selection.lock'); fs.mkdirSync(directory, { mode: 0o700 });
  const owner = { pid: 2147483647, token: crypto.randomUUID(), phase: 'PREPARED', beforeBase64: before.toString('base64') };
  fs.writeFileSync(path.join(directory, 'owner.json'), JSON.stringify(owner) + '\n', { mode: 0o600 });
  assert.equal((await api.recoverExecutableSelection({
    root, authorityFile: path.join(f.root, 'unused-authority.json'), ownerToken: owner.token,
  })).state, 'RECOVERED_PREPARATION');
  assert.deepEqual(fs.readFileSync(path.join(root, 'current.json')), before);

  fs.mkdirSync(directory, { mode: 0o700 });
  const changedOwner = { pid: 2147483647, token: crypto.randomUUID(), phase: 'PREPARED', beforeBase64: before.toString('base64') };
  fs.writeFileSync(path.join(directory, 'owner.json'), JSON.stringify(changedOwner) + '\n', { mode: 0o600 });
  fs.writeFileSync(path.join(root, 'current.json'), '{"changed":true}\n', { mode: 0o600 });
  await assert.rejects(api.recoverExecutableSelection({
    root, authorityFile: path.join(f.root, 'unused-authority.json'), ownerToken: changedOwner.token,
  }), /UNKNOWN_PREPARATION_STATE/);
});
async function fixture(t) {
  const f = offlineRoot(t), root = path.join(f.root, 'install'); fs.mkdirSync(root, { mode: 0o700 });
  const options = { output: path.join(f.root, 'stage'), candidateRoot: process.env.OPTION_B_CANDIDATE_ROOT,
    manifestFile: process.env.OPTION_B_MANIFEST, frozenApp,
    priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, fullPlist };
  const stage = await api.stageExecutableSelection(options);
  const authorityFile = path.join(f.root, 'authority.json');
  const pair = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64url');
  const qualificationPublicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey('spki', pair.publicKey)).toString('base64url');
  const signAuthority = async value => {
    const { signature: _signature, ...unsigned } = value;
    return signCatalogEnvelope(unsigned, { keyId: 'test-selection-authority', privateKeyPkcs8, subtle: crypto.webcrypto.subtle });
  };
  const validFrom = new Date(Date.now() - 1000).toISOString(), validUntil = new Date(Date.now() + 600000).toISOString();
  const stateRoot = path.join(f.root, 'state'); fs.mkdirSync(stateRoot);
  const releaseBundle = path.join(f.root, 'release-bundle'), releaseBinding = path.join(f.root, 'release-binding.json');
  const lifecycleId = 'a6-' + 'c'.repeat(64), authorityId = lifecycleId + '-e1';
  const roleAuthority = await createOfflineRoleAuthority(f.root, { manifestDigest: stage.manifestDigest,
    scope: a6PilotScopeNameForRecords(JSON.parse(fs.readFileSync(stage.manifestFile)).selectedRecords.map((record) => record.recordId)),
    appSnapshotCommit: stage.app.applicationSnapshotCommit, runtimeRootHash: stage.candidate.rootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: 'd'.repeat(64), releaseBindingHash: 'c'.repeat(64),
    releaseBundle, releaseBinding, validFrom, validUntil, lifecycleId, authorityId, authorityEpoch: 1 });
  const authority = await signAuthority({ schemaVersion: 2, type: 'governed-bounded-pilot-authorization', mode: 'OFFLINE_QUALIFICATION',
    lifecycleId, authorityId, authorityEpoch: 1, supersedes: null,
    selectionAllowed: true, selectionHash: stage.selectionHash, scope: a6PilotScopeNameForRecords(JSON.parse(fs.readFileSync(stage.manifestFile)).selectedRecords.map((record) => record.recordId)), closedAggregates: true, revoked: false,
    manifestDigest: stage.manifestDigest, appSnapshotCommit: stage.app.applicationSnapshotCommit, runtimeRootHash: stage.candidate.rootHash,
    releaseBindingHash: 'c'.repeat(64), sourceGroupsHash: 'd'.repeat(64), policyHash: 'f'.repeat(64), watcherTrustHash: 'e'.repeat(64),
    watcherPrincipalId: 'watcher-service-test-principal', ledgerPath: f.ledgerPath, stateRoot,
    releaseBundle, releaseBinding,
    qualificationPublicKey, offlineTransport: { body: 'offline' },
    watcherEnvironment: { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roleAuthority.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roleAuthority.trustStoreCanonicalHash, CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: path.join(f.root, 'watcher-key.json'),
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: path.join(f.root, 'watcher-trust.json'),
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: 'e'.repeat(64) },
    roles: { watcherPrincipalId: 'watcher-service-test-principal', ...roleAuthority.roles,
      revocationAuthorityId: 'test-revocation-authority', appSignerKeyId: 'test-selection-authority' },
    roleAuthorizations: roleAuthority.roleAuthorizations, revocationAuthorization: roleAuthority.revocationAuthorization,
    validFrom, validUntil });
  fs.writeFileSync(authorityFile, JSON.stringify(authority), { mode: 0o600 });
  return { ...f, root, stage, authorityFile, authority, signAuthority, options,
    cutover: { root, stageDirectory: stage.directory, authorityFile, expectedCurrentHash: null } };
}
if (hasSelectionFixtures) {
// O1: the staged selection sits AT the protected selection root, which is also the directory
// `authorization()` pins as the SUPERVISED cutover root. Every existing case above stages into
// one directory and points from another, so the co-located shape had never been exercised at
// all — the "decision" was really an unknown. These two run the real cutover and the real
// rollback with root === stageDirectory and establish what actually happens.
test('co-located pointer and stage: cutover and rollback complete without disturbing the stage', async t => {
  const f = await fixture(t);
  const stageDirectory = f.stage.directory;
  // The pointer root IS the stage directory.
  const cutover = { root: stageDirectory, stageDirectory, authorityFile: f.authorityFile, expectedCurrentHash: null };
  assert.equal((await api.cutoverExecutableSelection(cutover)).state, 'COMMITTED');
  assert.ok(fs.existsSync(path.join(stageDirectory, 'current.json')));
  // The stage still verifies to the same identity: selection.json's body is what is hashed,
  // so the pointer, the lock and the history files landing beside it change nothing.
  assert.equal((await api.verifyExecutableSelection(stageDirectory)).selectionHash, f.stage.selectionHash);
  await api.rollbackExecutableSelection({ root: stageDirectory, authorityFile: f.authorityFile });
  assert.ok(!fs.existsSync(path.join(stageDirectory, 'current.json')));
  assert.equal((await api.verifyExecutableSelection(stageDirectory)).selectionHash, f.stage.selectionHash);
  // Two history files remain, exactly as in the separate-directory case.
  assert.equal(fs.readdirSync(stageDirectory).filter(n => n.startsWith('history-')).length, 2);
});
// The scheduler's target is exactly the ProgramArguments above: this selector, `--supervised`,
// the protected root, no claim. Under a SCOPED authority the runtime refuses a claimless spawn,
// so that target must become the production occurrence. This proves the routing at the pinned
// program: a root carrying `scoped-run.json` is handed to the production composition, which
// admits the SAME authority the selector verified — and refuses this OFFLINE one at admission,
// before anything is claimed, spawned or reported — while a root without it keeps the bare
// spawn the offline harness relies on (the child's own refusal, resolved, not thrown).
test('co-located pointer and stage: the scheduler target routes a configured root into the production scoped run', async t => {
  const f = await fixture(t);
  const stageDirectory = f.stage.directory;
  assert.equal((await api.cutoverExecutableSelection({ root: stageDirectory, stageDirectory, authorityFile: f.authorityFile, expectedCurrentHash: null })).state, 'COMMITTED');
  const bare = await api.supervisedExecutableSelection(stageDirectory);
  assert.notEqual(bare.code, 0); assert.equal(bare.scheduled, false);
  const maintenanceRoot = fs.realpathSync(fs.mkdtempSync(path.join(repository, '.tmp-scoped-run-')));
  t.after(() => fs.rmSync(maintenanceRoot, { recursive: true, force: true }));
  const policyFile = path.join(f.root, 'issuance-policy.json');
  fs.writeFileSync(policyFile, JSON.stringify({ type: 'not-an-issuance-policy' }), { mode: 0o600 });
  const config = { schemaVersion: 1, type: 'production-scoped-run', maintenanceRoot, owner: 'harness-owner', epoch: 1, policyFile,
    nativeReleaseDirectory: path.join(f.root, 'record-release'), endpoint: 'https://api.catalystcash.test',
    reportCredentialRef: 'keychain:catalystcash-harness-absent-credential', timeoutMs: 5000 };
  fs.writeFileSync(path.join(stageDirectory, 'scoped-run.json'), JSON.stringify(config), { mode: 0o600 });
  // Refused by MODE (this authority is OFFLINE_QUALIFICATION), before the policy, credential or
  // floor is read — not merely because its TEST signer is unpinned.
  await assert.rejects(api.supervisedExecutableSelection(stageDirectory), /SCOPED_AUTHENTICATED_ADMISSION_REQUIRED/);
  await assert.rejects(api.reconcileExecutableSelection(stageDirectory), /SCOPED_AUTHENTICATED_ADMISSION_REQUIRED/);
  assert.ok(!fs.existsSync(path.join(maintenanceRoot, 'scoped-occurrences.json')));
  assert.ok(!fs.existsSync(path.join(maintenanceRoot, 'outbox.json')));
  const cli = spawnSync(process.execPath, [selectionCli, '--reconcile', stageDirectory], { encoding: 'utf8' });
  assert.equal(cli.status, 78, cli.stdout);
  assert.match(cli.stderr, /SCOPED_AUTHENTICATED_ADMISSION_REQUIRED/);
  // The configuration file is read only under the same protection the authority gets.
  fs.chmodSync(path.join(stageDirectory, 'scoped-run.json'), 0o644);
  await assert.rejects(api.supervisedExecutableSelection(stageDirectory), /SCOPED_RUN_FILE_PROTECTION_INVALID/);
  fs.unlinkSync(path.join(stageDirectory, 'scoped-run.json'));
  await assert.rejects(api.reconcileExecutableSelection(stageDirectory), /SCOPED_RUN_CONFIGURATION_REQUIRED/);
  await api.rollbackExecutableSelection({ root: stageDirectory, authorityFile: f.authorityFile });
});
test('co-located pointer and stage: a partial cutover still refuses and recovers', async t => {
  const f = await fixture(t);
  const stageDirectory = f.stage.directory;
  const cutover = { root: stageDirectory, stageDirectory, authorityFile: f.authorityFile, expectedCurrentHash: null };
  await assert.rejects(api.cutoverExecutableSelection({ ...cutover, fault: 'after-switch' }), /injected/);
  // The pointer was rolled back by the cutover's own catch, and the stage is untouched.
  assert.ok(!fs.existsSync(path.join(stageDirectory, 'current.json')));
  assert.equal((await api.verifyExecutableSelection(stageDirectory)).selectionHash, f.stage.selectionHash);
  // And the lock does not leak, so a later supervised run is not blocked by PARTIAL_CUTOVER.
  assert.ok(!fs.existsSync(path.join(stageDirectory, '.selection.lock')));
  assert.equal((await api.cutoverExecutableSelection(cutover)).state, 'COMMITTED');
});
test('exact-root selection switches one complete pointer and rollback preserves consumption/history', async t => {
  const f = await fixture(t), ledgerBefore = fs.readFileSync(f.ledgerPath);
  assert.equal((await api.cutoverExecutableSelection(f.cutover)).state, 'COMMITTED');
  assert.ok(fs.existsSync(path.join(f.root, 'current.json')));
  fs.appendFileSync(f.ledgerPath, JSON.stringify({ type: 'START', at: new Date().toISOString(), campaign: 'offline-consumed' }) + '\n');
  const consumed = fs.readFileSync(f.ledgerPath);
  await api.rollbackExecutableSelection({ root: f.root, authorityFile: f.authorityFile });
  assert.ok(!fs.existsSync(path.join(f.root, 'current.json')));
  assert.deepEqual(fs.readFileSync(f.ledgerPath), consumed); assert.notDeepEqual(consumed, ledgerBefore);
  assert.equal(fs.readdirSync(f.root).filter(n => n.startsWith('history-')).length, 2);
});
test('first upgraded cutover initializes an exactly absent floor despite legacy selector history', async t => {
  const f = await fixture(t);
  const legacy = Buffer.from('{"legacy":true}\n');
  fs.writeFileSync(path.join(f.root, 'current.json'), legacy, { mode: 0o600 });
  fs.writeFileSync(path.join(f.root, 'history-legacy.json'), '{}\n', { mode: 0o600 });
  const expectedCurrentHash = crypto.createHash('sha256').update(legacy).digest('hex');
  await api.cutoverExecutableSelection({ ...f.cutover, expectedCurrentHash });
  assert.ok(fs.existsSync(path.join(f.authority.stateRoot, 'a6-authority-revocations/genesis.json')));
});
for (const fault of ['before-switch', 'after-switch']) test('fault ' + fault + ' restores atomic prior selection', async t => {
  const f = await fixture(t);
  await assert.rejects(api.cutoverExecutableSelection({ ...f.cutover, fault }), /injected/);
  assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
  assert.equal(fs.existsSync(path.join(f.root, '.selection.lock')), false);
});
for (const field of ['manifestDigest', 'appSnapshotCommit', 'runtimeRootHash', 'selectionAllowed', 'revoked', 'validUntil']) test('unauthorized ' + field + ' refuses before cutover', async t => {
  const f = await fixture(t);
  const value = field === 'selectionAllowed' ? false : field === 'revoked' ? true : field === 'validUntil' ? new Date(0).toISOString() : '0'.repeat(64);
  fs.writeFileSync(f.authorityFile, JSON.stringify(await f.signAuthority({ ...f.authority, [field]: value })));
  await assert.rejects(api.cutoverExecutableSelection(f.cutover), /UNAUTHORIZED|bounded authorization/);
  assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
});
test('missing, tampered, or cross-release role authority refuses before cutover', async t => {
  const f = await fixture(t);
  const cases = [
    ({ roleAuthorizations: _removed, ...authority }) => authority,
    authority => ({ ...authority, roleAuthorizations: { ...authority.roleAuthorizations,
      reviewer: { ...authority.roleAuthorizations.reviewer, signatureBase64: 'A'.repeat(88) } } }),
    authority => ({ ...authority, revocationAuthorization: { ...authority.revocationAuthorization,
      releaseBindingHash: '0'.repeat(64) } }),
  ];
  for (const mutate of cases) {
    fs.writeFileSync(f.authorityFile, JSON.stringify(await f.signAuthority(mutate(f.authority))));
    await assert.rejects(api.cutoverExecutableSelection(f.cutover), /bounded authorization/);
    assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
  }
});
test('concurrent selection lock, stale CAS and tampered candidate refuse', async t => {
  const f = await fixture(t);
  fs.mkdirSync(path.join(f.root, '.selection.lock'));
  await assert.rejects(api.cutoverExecutableSelection(f.cutover), /CONCURRENT/);
  fs.rmdirSync(path.join(f.root, '.selection.lock'));
  await api.cutoverExecutableSelection(f.cutover);
  await assert.rejects(api.cutoverExecutableSelection(f.cutover), /STALE/);
  const doc = JSON.parse(fs.readFileSync(path.join(f.stage.directory, 'selection.json')));
  doc.candidate.rootHash = '0'.repeat(64); fs.writeFileSync(path.join(f.stage.directory, 'selection.json'), JSON.stringify(doc));
  await assert.rejects(api.verifyExecutableSelection(f.stage.directory), /TAMPERED/);
});
test('duplicate authority reissuance requires current-pointer CAS and preserves the durable ledger', async t => {
  const f = await fixture(t);
  const ledgerBefore = fs.readFileSync(f.ledgerPath);
  await api.cutoverExecutableSelection(f.cutover);
  const firstPointer = fs.readFileSync(path.join(f.root, 'current.json'));
  const { signature: _firstSignature, ...firstUnsigned } = f.authority;
  const reissued = await f.signAuthority(f.authority);
  const { signature: _reissuedSignature, ...reissuedUnsigned } = reissued;
  assert.deepEqual(reissuedUnsigned, firstUnsigned);
  fs.writeFileSync(f.authorityFile, JSON.stringify(reissued), { mode: 0o600 });

  await assert.rejects(api.cutoverExecutableSelection(f.cutover), /STALE_CUTOVER/);
  assert.deepEqual(fs.readFileSync(path.join(f.root, 'current.json')), firstPointer);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), ledgerBefore);

  const expectedCurrentHash = crypto.createHash('sha256').update(firstPointer).digest('hex');
  await api.cutoverExecutableSelection({ ...f.cutover, expectedCurrentHash });
  assert.deepEqual(fs.readFileSync(f.ledgerPath), ledgerBefore);
});
test('staging pins the independently qualified root, manifest and complete FULL plist bytes', async t => {
  const f = offlineRoot(t);
  const candidate = path.join(f.root, 'other-candidate'); fs.mkdirSync(path.join(candidate, 'runtime'), { recursive: true });
  fs.writeFileSync(path.join(candidate, 'candidate.json'), JSON.stringify({ status: 'INACTIVE', installed: false, scheduled: false,
    executablePatchHash: 'a'.repeat(64), outputRootHash: '0'.repeat(64) }));
  await assert.rejects(api.stageExecutableSelection({ output: path.join(f.root, 'candidate-stage'), candidateRoot: path.join(candidate, 'runtime'),
    manifestFile: process.env.OPTION_B_MANIFEST, frozenApp,
    priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, fullPlist }), /UNQUALIFIED_CANDIDATE_ROOT/);
  const manifest = JSON.parse(fs.readFileSync(process.env.OPTION_B_MANIFEST));
  const { manifestDigest: _digest, ...body } = manifest; body.preparedAt = new Date(Date.parse(body.preparedAt) + 1).toISOString();
  const changedManifest = path.join(f.root, 'changed-manifest.json');
  fs.writeFileSync(changedManifest, JSON.stringify({ ...body, manifestDigest: sha256Canonical(body) }));
  await assert.rejects(api.stageExecutableSelection({ output: path.join(f.root, 'manifest-stage'), candidateRoot: process.env.OPTION_B_CANDIDATE_ROOT,
    manifestFile: changedManifest, frozenApp, priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME,
    fullPlist }), /manifest digest/);
  const changedPlist = path.join(f.root, 'changed.plist');
  fs.writeFileSync(changedPlist, Buffer.concat([fs.readFileSync(fullPlist), Buffer.from('\n')]));
  await assert.rejects(api.stageExecutableSelection({ output: path.join(f.root, 'plist-stage'), candidateRoot: process.env.OPTION_B_CANDIDATE_ROOT,
    manifestFile: process.env.OPTION_B_MANIFEST, frozenApp,
    priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, fullPlist: changedPlist }), /FULL_CONFIG_HASH_MISMATCH/);
});
test('staged immutable runtime is reverified before use', async t => {
  const f = await fixture(t), target = path.join(f.stage.directory, 'runtime/run.mjs');
  fs.chmodSync(target, 0o600); fs.appendFileSync(target, '\n');
  await assert.rejects(api.verifyExecutableSelection(f.stage.directory), /runtime|hash|manifest/i);
});
test('watcher environment rejects inherited executable injection', async t => {
  const f = await fixture(t);
  fs.writeFileSync(f.authorityFile, JSON.stringify(await f.signAuthority({ ...f.authority,
    watcherEnvironment: { ...f.authority.watcherEnvironment, NODE_OPTIONS: '--import=/tmp/untrusted.mjs' } })));
  await assert.rejects(api.cutoverExecutableSelection(f.cutover), /bounded authorization/);
  assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
});
test('frozen application verifier rejects untracked product bytes', async t => {
  const target = path.join(frozenApp, 'src/qualification-untracked.mjs');
  fs.writeFileSync(target, 'export const forbidden = true;\n'); t.after(() => fs.rmSync(target, { force: true }));
  const manifest = JSON.parse(fs.readFileSync(process.env.OPTION_B_MANIFEST));
  assert.throws(() => verifyFrozenPilotApplication({ checkout: frozenApp, manifest, implementation: frozenApp }), /clean frozen/);
});
test('crash after switch denies launch and explicitly restores prior without touching ledger', async t => {
  const f = await fixture(t), before = fs.readFileSync(f.ledgerPath);
  const input = path.join(f.root, 'crash.json'); fs.writeFileSync(input, JSON.stringify({ ...f.cutover, fault: 'crash-after-switch' }));
  const child = spawnSync(process.execPath, [selectionCli, '--cutover', input], { encoding: 'utf8' });
  assert.equal(child.status, 92, child.stderr);
  await assert.rejects(api.supervisedExecutableSelection(f.root), /PARTIAL/);
  const owner = JSON.parse(fs.readFileSync(path.join(f.root, '.selection.lock/owner.json')));
  await api.recoverExecutableSelection({ root: f.root, authorityFile: f.authorityFile, ownerToken: owner.token });
  assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});
test('signed revocation cannot prevent rollback to the prior runtime', async t => {
  const f = await fixture(t), before = fs.readFileSync(f.ledgerPath);
  await api.cutoverExecutableSelection(f.cutover);
  fs.writeFileSync(f.authorityFile, JSON.stringify(await f.signAuthority({ ...f.authority, revoked: true, selectionAllowed: false })));
  assert.equal((await api.rollbackExecutableSelection({ root: f.root, authorityFile: f.authorityFile })).state, 'ROLLED_BACK');
  assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});
test('the staged plist names the selector that staged it, pinned and able to verify the stage', async t => {
  // F2. The plist's program used to be a literal canonical path, so a generated
  // exact selector staged a plist that could only ever launch a selector pinning
  // a different candidate root. The program is the staging selector, it is one of
  // the hash-pinned dependencies, and it can actually verify what it staged.
  const f = await fixture(t);
  assert.deepEqual(f.stage.config.ProgramArguments,
    [process.execPath, selectorProgramPath, '--supervised', '<protected-selection-root>']);
  assert.equal(f.stage.config.Disabled, true);
  assert.equal(f.stage.scheduled, false);
  assert.equal(f.stage.config.WorkingDirectory, repository);

  const name = path.relative(repository, selectorProgramPath);
  assert.equal(f.stage.dependencies[name],
    crypto.createHash('sha256').update(fs.readFileSync(selectorProgramPath)).digest('hex'));

  // The launchd plist bytes carry the same program, not just the recorded config.
  const plist = fs.readFileSync(path.join(f.stage.directory, 'bounded-disabled.plist'), 'utf8');
  assert.ok(plist.includes(`<string>${selectorProgramPath}</string>`), plist);
  assert.ok(!/RunAtLoad|StartCalendarInterval|StartInterval|KeepAlive/.test(plist), plist);

  const verified = spawnSync(process.execPath, [f.stage.config.ProgramArguments[1], '--verify', f.stage.directory], { encoding: 'utf8' });
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(JSON.parse(verified.stdout).selectionHash, f.stage.selectionHash);

  if (selectorProgramPath !== canonicalSelectorPath) {
    // And the canonical selector, which pins a different root, cannot take it over.
    const foreign = spawnSync(process.execPath, [canonicalSelectorPath, '--verify', f.stage.directory], { encoding: 'utf8' });
    assert.notEqual(foreign.status, 0);
    assert.match(foreign.stderr, /CONFIG_CHANGED/);
  }
});
test('a stage whose recorded dependencies do not pin its program is refused', async t => {
  const f = await fixture(t), file = path.join(f.stage.directory, 'selection.json');
  const doc = JSON.parse(fs.readFileSync(file));
  const { [path.relative(repository, selectorProgramPath)]: _dropped, ...dependencies } = doc.dependencies;
  const { selectionHash: _hash, ...body } = { ...doc, dependencies };
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(file, JSON.stringify({ ...body, selectionHash: crypto.createHash('sha256')
    .update(Buffer.from(JSON.stringify(body, null, 2) + '\n')).digest('hex') }, null, 2) + '\n');
  await assert.rejects(api.verifyExecutableSelection(f.stage.directory), /SELECTOR_PROGRAM_NOT_PINNED/);
});
test('signed revocation cannot prevent interrupted-cutover recovery', async t => {
  const f = await fixture(t), before = fs.readFileSync(f.ledgerPath), input = path.join(f.root, 'revoked-crash.json');
  fs.writeFileSync(input, JSON.stringify({ ...f.cutover, fault: 'crash-after-switch' }));
  assert.equal(spawnSync(process.execPath, [selectionCli, '--cutover', input], { encoding: 'utf8' }).status, 92);
  fs.writeFileSync(f.authorityFile, JSON.stringify(await f.signAuthority({ ...f.authority, revoked: true, selectionAllowed: false })));
  const owner = JSON.parse(fs.readFileSync(path.join(f.root, '.selection.lock/owner.json')));
  assert.equal((await api.recoverExecutableSelection({ root: f.root, authorityFile: f.authorityFile, ownerToken: owner.token })).state, 'RECOVERED_TO_PRIOR');
  assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});
// A successor manifest (the two-record pilot) binds the authority's ledger by content: it must open with exactly the
// manifest's baseline bytes, and a signed allocation must cover the baseline. Historical manifests have no such baseline.
test('a successor manifest refuses an authority ledger or allocation that does not contain its baseline', async t => {
  const manifest = JSON.parse(fs.readFileSync(process.env.OPTION_B_MANIFEST));
  if (manifest.preparationQualification?.builder === undefined) { t.skip('historical manifest'); return; }
  const f = await fixture(t);
  const bytes = fs.readFileSync(f.ledgerPath);
  const altered = path.join(f.root, 'altered-ledger.jsonl'), shorter = path.join(f.root, 'shorter-ledger.jsonl');
  const flipped = Buffer.from(bytes); flipped[bytes.indexOf(0x0a) - 2] ^= 1; fs.writeFileSync(altered, flipped);
  fs.writeFileSync(shorter, bytes.subarray(0, bytes.lastIndexOf(0x0a, bytes.length - 2) + 1));
  const below = { ...(f.authority.allocation ?? {}), ledgerPrefixRecords: manifest.accounting.baselineStarts - 1 };
  for (const mutate of [(a) => ({ ...a, ledgerPath: altered }), (a) => ({ ...a, ledgerPath: shorter }), (a) => ({ ...a, allocation: below })]) {
    fs.writeFileSync(f.authorityFile, JSON.stringify(await f.signAuthority(mutate(f.authority))), { mode: 0o600 });
    await assert.rejects(api.cutoverExecutableSelection(f.cutover), /UNAUTHORIZED_SELECTION/);
    assert.equal(fs.existsSync(path.join(f.root, 'current.json')), false);
  }
  assert.deepEqual(fs.readFileSync(f.ledgerPath), bytes);
});
}
