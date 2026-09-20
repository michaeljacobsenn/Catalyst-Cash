import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
const testFixture = process.env.OPTION_B_RUN_R4_TEST_FIXTURE === '1';
const contractModule = testFixture ? './disposable-option-b-installation-contract.mjs' : './option-b-installation-contract.mjs';
const packageModule = testFixture ? './disposable-option-b-installation-package.mjs' : './option-b-installation-package.mjs';
const extensionModule = testFixture ? './disposable-acquisition-approved-extension.mjs' : './acquisition-approved-extension.mjs';
const packageScript = testFixture ? 'scripts/disposable-option-b-installation-package.mjs' : 'scripts/option-b-installation-package.mjs';
const { BINDING, PRIOR_ROOT, parsePlist, verifyCumulativeAccountingCapability, verifyRuntime } = await import(contractModule);
import { describe, expect, it, vi } from 'vitest';

vi.mock('./acquisition-approved-extension.mjs', async importOriginal => {
  const actual = await importOriginal();
  const fixture = process.env.OPTION_B_DISPOSABLE_LEDGER;
  if (!fixture) return actual;
  return { ...actual, APPROVED_ACQUISITION_LEDGER: fixture,
    acquisitionCeilingsForLedger: ledgerPath => ledgerPath === fixture
      ? { requestStarts: 600, browserSeconds: 1800 } : actual.acquisitionCeilingsForLedger(ledgerPath) };
});
const { APPROVED_ACQUISITION_LEDGER } = await import(extensionModule);
import { validateBoundedPilotManifest } from './bounded-pilot-entry.mjs';
const { acquireInstallationLock, prepareBoundedInstallation, verifyInstallationPackage,
  verifyInstallationInputs, assessInstallationReadiness } = await import(packageModule);

const candidateRoot = process.env.OPTION_B_CANDIDATE_ROOT;
const priorRuntime = process.env.OPTION_B_PRIOR_RUNTIME;
const portableSuite = candidateRoot && priorRuntime ? describe : describe.skip;
const installationSuite = candidateRoot && priorRuntime && fs.existsSync(APPROVED_ACQUISITION_LEDGER)
  ? describe : describe.skip;
const repository = path.resolve('.');
const operationalLedger = JSON.parse(fs.readFileSync(path.join(repository, 'catalog/option-b-pilot-manifest.json'))).accounting.ledgerPath;
const hasOperationalLedger = fs.existsSync(operationalLedger);
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bounded-install-test-'));
function inputs(overrides = {}) {
  const dir = temp();
  // Relocate only the exact verified FULL executable to the disposable prior
  // runtime. Protected configuration references retain their template values.
  const full = parsePlist(fs.readFileSync(testFixture ? process.env.OPTION_B_FULL_PLIST
    : path.join(priorRuntime, 'deploy/com.catalystcash.catalog-control.plist')));
  full.ProgramArguments[1] = path.join(priorRuntime, 'tools/run-control-cycle.mjs');
  full.ProgramArguments[7] = 'c959c2ab9b29199f9a0847285bcd1c30d7d9e013';
  full.WorkingDirectory = priorRuntime;
  const fullPlist = path.join(dir, 'full.plist');
  fs.writeFileSync(fullPlist, JSON.stringify(full));
  return { repository, candidateRoot, priorRuntime, fullPlist, output: path.join(dir, 'package'), ...overrides };
}

async function dependencyFixture() {
  const verified = await verifyInstallationInputs(inputs());
  const repo = temp();
  for (const name of Object.keys(verified.dependencies)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.copyFileSync(path.join(repository, name), path.join(repo, name));
  }
  return repo;
}


portableSuite('portable inactive candidate bounds', () => {
  it('verifies the exact accepted candidate, prior runtime and manifest without live authority', async () => {
    expect((await verifyRuntime(candidateRoot, BINDING.candidateRootHash)).rootHash).toBe(BINDING.candidateRootHash);
    expect((await verifyRuntime(priorRuntime, PRIOR_ROOT)).rootHash).toBe(PRIOR_ROOT);
    const manifest = JSON.parse(fs.readFileSync(path.join(repository, 'catalog/option-b-pilot-manifest.json')));
    validateBoundedPilotManifest(manifest, BINDING.manifestDigest, BINDING.pilotSnapshot);
    expect(manifest.selectedRecords).toHaveLength(10);
    const metadata = JSON.parse(fs.readFileSync(path.join(path.dirname(candidateRoot), 'candidate.json')));
    expect(metadata).toMatchObject({ status: 'INACTIVE', installed: false, scheduled: false, outputRootHash: BINDING.candidateRootHash });
  });

  it('keeps installation and activation unavailable', () => {
    const child = spawnSync(process.execPath, [packageScript, '--install', '--activate'], { encoding: 'utf8' });
    expect(child.status).not.toBe(0);
    expect(child.stderr).toMatch(/inactive|Usage/);
  });
});

installationSuite('inactive installation/configuration package', () => {
  it('selects and verifies the exact accepted root, patch, manifest, snapshot and dependency bytes', async () => {
    const result = await verifyInstallationInputs(inputs());
    expect(result.candidate.rootHash).toBe(BINDING.candidateRootHash);
    expect(result.binding.pilotSnapshot).toBe(BINDING.pilotSnapshot);
    expect(result.manifest.selectedRecords).toHaveLength(10);
    expect(result.dependencies['shared/catalogSigningKeys.js']).toMatch(/^[a-f0-9]{64}$/);
    expect(result.capabilities.cumulativeAccounting).toMatchObject({
      status: 'QUALIFIED',
      runtimeRootHash: BINDING.candidateRootHash,
      globalStartCeiling: 600,
      pilotStartCeiling: 50,
      sourceGroupStartCeiling: 5,
    });
    expect(result.capabilities.cumulativeAccounting.runtimeLinkageHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it('rejects missing, tampered and mismatched cumulative-accounting capability bytes', async () => {
    await expect(verifyCumulativeAccountingCapability(priorRuntime)).rejects.toThrow(/root|capability/);
    for (const [relative, mutation] of [
      ['lib/bounded-campaign.mjs', 'missing'],
      ['lib/acquisition-grant-ledger.mjs', 'tampered'],
    ]) {
      const root = path.join(temp(), 'runtime');
      fs.cpSync(candidateRoot, root, { recursive: true });
      const target = path.join(root, relative);
      fs.chmodSync(target, 0o600);
      if (mutation === 'missing') fs.unlinkSync(target);
      else fs.appendFileSync(target, '\n// invalid capability bytes\n');
      await expect(verifyCumulativeAccountingCapability(root)).rejects.toThrow(/root|capability|inventory|immutable manifest/);
    }
  });
  it('rejects stale roots and verifier substitution before executing untrusted code', async () => {
    await expect(verifyInstallationInputs(inputs({ candidateRoot: priorRuntime }))).rejects.toThrow(/root/);
    const dir = temp();
    fs.mkdirSync(path.join(dir, 'lib'));
    fs.writeFileSync(path.join(dir, 'lib/runtime-package-integrity.mjs'), "throw new Error('UNTRUSTED_CODE_EXECUTED')");
    await expect(verifyInstallationInputs(inputs({ candidateRoot: dir }))).rejects.toThrow(/verifier/);
  });
  it('rejects tampered manifests, wrong snapshots and signer/revocation/source dependency bytes', async () => {
    const verified = await verifyInstallationInputs(inputs());
    for (const relative of ['catalog/option-b-pilot-manifest.json', 'shared/catalogSigningKeys.js',
      'shared/recordCurrentnessRuntime.js', 'scripts/runtime-patches/bounded-pilot.patch']) {
      const repo = temp();
      for (const name of Object.keys(verified.dependencies)) {
        fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
        fs.copyFileSync(path.join(repository, name), path.join(repo, name));
      }
      fs.writeFileSync(path.join(repo, relative), 'tampered');
      await expect(verifyInstallationInputs(inputs({ repository: repo }))).rejects.toThrow('dependency mismatch: ' + relative);
    }
  });
  it('refuses a stale pre-D1 catalog dependency instead of weakening the adopted pin', async () => {
    const repo = await dependencyFixture();
    fs.writeFileSync(path.join(repo, 'public/data/catalog.json'), execFileSync('git', [
      'show', 'c8c396257906a1dea45c226ddb16ac80eac349b8:public/data/catalog.json',
    ], { cwd: repository }));
    await expect(verifyInstallationInputs(inputs({ repository: repo })))
      .rejects.toThrow('dependency mismatch: public/data/catalog.json');
  });
  it('accepts the exact adopted D1 catalog and refuses mixed D1/pre-D1 inputs', async () => {
    const accepted = await verifyInstallationInputs(inputs());
    expect(accepted.dependencies['public/data/catalog.json'])
      .toBe('909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5');
    const repo = await dependencyFixture();
    fs.writeFileSync(path.join(repo, 'catalog/option-b-pilot-manifest.json'), execFileSync('git', [
      'show', 'c8c396257906a1dea45c226ddb16ac80eac349b8:catalog/option-b-pilot-manifest.json',
    ], { cwd: repository }));
    await expect(verifyInstallationInputs(inputs({ repository: repo })))
      .rejects.toThrow('dependency mismatch: catalog/option-b-pilot-manifest.json');
  });
  it('keeps manifest, snapshot, patch and dependency closure bound as one candidate', async () => {
    const verified = await verifyInstallationInputs(inputs());
    expect(verified.manifest.applicationSnapshotCommit).toBe(BINDING.pilotSnapshot);
    expect(verified.manifest.inputs.catalogSha256).toBe('909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5');
    expect(verified.candidate.rootHash).toBe(BINDING.candidateRootHash);
    expect(verified.candidate.fileCount).toBeGreaterThan(0);
    expect(Object.keys(verified.dependencies)).toContain('catalog/option-b-pilot-manifest.json');
  });
  it('keeps unauthorized snapshot, roles, signer and revocation blocked; booleans cannot authorize', async () => {
    const result = await verifyInstallationInputs(inputs());
    const readiness = assessInstallationReadiness(result);
    expect(readiness.ready).toBe(false);
    for (const role of ['watcher', 'reviewer', 'judge', 'appSigner', 'revocationAuthority']) expect(readiness.blockers.join(' ')).toContain(role);
    expect(() => assessInstallationReadiness({ ...result, authority: { watcher: true, appSigner: true } })).toThrow(/verified/);
  });
  it('stages a disabled bounded plist and byte-exact FULL rollback; no schedule, heartbeat or expansion', async () => {
    const opts = inputs();
    const result = await prepareBoundedInstallation(opts);
    const config = JSON.parse(fs.readFileSync(path.join(opts.output, 'bounded-launchd.json')));
    expect(config.Disabled).toBe(true);
    expect(config.ProgramArguments[0]).toBe(parsePlist(fs.readFileSync(opts.fullPlist)).ProgramArguments[0]);
    expect(config.ProgramArguments[1]).toBe(path.join(repository, packageScript));
    expect(config.ProgramArguments[2]).toBe('--launch-preflight');
    expect(result.boundedBlueprint.arguments[1]).toBe(path.join(candidateRoot, 'tools/run-bounded-pilot.mjs'));
    expect(result.boundedBlueprint.executable).toBe(false);
    for (const key of ['RunAtLoad', 'KeepAlive', 'StartCalendarInterval', 'StartInterval']) expect(config[key]).toBeUndefined();
    expect(config.EnvironmentVariables.CATALOG_CONTROL_HEARTBEAT_URL).toBeUndefined();
    expect(result.status).toBe('INACTIVE');
    expect(fs.readFileSync(path.join(opts.output, 'prior-full.plist'))).toEqual(fs.readFileSync(opts.fullPlist));
    expect(await verifyInstallationPackage(opts.output)).toMatchObject({ status: 'INACTIVE' });
  });
  it('refuses missing, malformed or forged package capability metadata', async () => {
    for (const mutate of [
      plan => { delete plan.capabilities; },
      plan => { plan.capabilities = []; },
      plan => { plan.capabilities.cumulativeAccounting.globalStartCeiling = 601; },
    ]) {
      const opts = inputs(); await prepareBoundedInstallation(opts);
      const planFile = path.join(opts.output, 'installation-plan.json');
      const plan = JSON.parse(fs.readFileSync(planFile));
      mutate(plan);
      fs.writeFileSync(planFile, JSON.stringify(plan));
      await expect(verifyInstallationPackage(opts.output)).rejects.toThrow(/capability selection mismatch/);
    }
  });
  it('refuses FULL expansion, tampered config, rollback and cross-package substitution', async () => {
    for (const name of ['bounded-launchd.json', 'prior-full.plist', 'release-requirements.json']) {
      const opts = inputs(); await prepareBoundedInstallation(opts);
      fs.appendFileSync(path.join(opts.output, name), 'tampered');
      await expect(verifyInstallationPackage(opts.output)).rejects.toThrow();
    }
  });
  it('rolls back partial staging atomically and never overwrites an existing package', async () => {
    const opts = inputs();
    const result = await prepareBoundedInstallation(opts);
    const before = fs.readFileSync(path.join(opts.output, 'installation-plan.json'));
    await expect(prepareBoundedInstallation(opts)).rejects.toThrow(/exists/);
    expect(fs.readFileSync(path.join(opts.output, 'installation-plan.json'))).toEqual(before);
    expect(result.rollback.runtimeRoot).toBe(priorRuntime);
    expect(fs.readdirSync(path.dirname(opts.output)).some(name => name.includes('.preparing'))).toBe(false);
  });
  it('serializes cross-process configuration selection by output parent, across different package names', async () => {
    const opts = inputs(); const held = acquireInstallationLock(path.dirname(opts.output));
    const child = spawnSync(process.execPath, [packageScript, '--stage',
      '--candidate', candidateRoot, '--prior-runtime', priorRuntime, '--full-plist', opts.fullPlist,
      '--output', path.join(path.dirname(opts.output), 'another-package')], { cwd: repository, encoding: 'utf8' });
    expect(child.status).not.toBe(0); expect(child.stderr).toMatch(/locked/); held.release();
  });
  it('refuses substituted executable and alternate durable state/trust configuration', async () => {
    for (const field of ['executable', 'WATCHER_STATE_DIR', 'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH', 'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256']) {
      const opts = inputs(); const config = JSON.parse(fs.readFileSync(opts.fullPlist));
      if (field === 'executable') config.ProgramArguments[0] = '/tmp/untrusted-node';
      else config.EnvironmentVariables[field] = '/tmp/alternate-state';
      fs.writeFileSync(opts.fullPlist, JSON.stringify(config));
      await expect(prepareBoundedInstallation(opts)).rejects.toThrow(/FULL|configuration/);
      expect(fs.existsSync(opts.output)).toBe(false);
    }
  });
  it('rolls back a real write failure before stage commit, preserving prior configuration', async () => {
    const opts = inputs(); const original = fs.readFileSync(opts.fullPlist);
    const actual = fs.writeFileSync.bind(fs);
    const fault = vi.spyOn(fs, 'writeFileSync').mockImplementation((file, bytes, ...args) => {
      if (typeof file === 'number' && String(bytes).includes('MISSING_NOT_AUTHORIZED')) throw new Error('INJECTED_STAGING_WRITE_FAILURE');
      return actual(file, bytes, ...args);
    });
    try { await expect(prepareBoundedInstallation(opts)).rejects.toThrow('INJECTED_STAGING_WRITE_FAILURE'); }
    finally { fault.mockRestore(); }
    expect(fs.existsSync(opts.output)).toBe(false);
    expect(fs.readdirSync(path.dirname(opts.output)).some(name => name.includes('.preparing'))).toBe(false);
    expect(fs.readFileSync(opts.fullPlist)).toEqual(original);
  });
  it('retains a crashed owner lock and refuses restart until explicit recovery', () => {
    const dir = temp();
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `import { acquireInstallationLock } from ${JSON.stringify('./' + packageScript)}; acquireInstallationLock(${JSON.stringify(dir)});`], { cwd: repository, encoding: 'utf8' });
    expect(child.status).toBe(0);
    expect(() => acquireInstallationLock(dir)).toThrow(/locked/);
  });
  it('rejects self-rehashed rollback instructions and FULL expansion semantically', async () => {
    for (const name of ['rollback.json', 'bounded-launchd.json']) {
      const opts = inputs(); await prepareBoundedInstallation(opts);
      const artifact = path.join(opts.output, name); const value = JSON.parse(fs.readFileSync(artifact));
      if (name === 'rollback.json') value.fullPlistSource = '/tmp/forged-rollback.plist';
      else value.ProgramArguments[1] = path.join(priorRuntime, 'tools/run-control-cycle.mjs');
      fs.writeFileSync(artifact, JSON.stringify(value));
      const planFile = path.join(opts.output, 'installation-plan.json'); const plan = JSON.parse(fs.readFileSync(planFile));
      plan.files[name] = crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex');
      fs.writeFileSync(planFile, JSON.stringify(plan));
      await expect(verifyInstallationPackage(opts.output)).rejects.toThrow(/rollback|launchd/);
    }
  });
  it('imports pinned verifier bytes, refusing a verifier swapped after the hash read', async () => {
    const root = path.join(temp(), 'runtime'); fs.cpSync(candidateRoot, root, { recursive: true });
    const verifier = path.join(root, 'lib/runtime-package-integrity.mjs'); fs.chmodSync(verifier, 0o600);
    const original = fs.readFileSync(verifier); const actual = fs.readFileSync.bind(fs);
    let swapped = false;
    const race = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const bytes = actual(file, ...args);
      if (!swapped && Buffer.isBuffer(bytes) && bytes.equals(original)) {
        swapped = true; fs.writeFileSync(verifier, "throw new Error('UNTRUSTED_CODE_EXECUTED')");
      }
      return bytes;
    });
    try { await expect(verifyRuntime(root, BINDING.candidateRootHash)).rejects.toThrow(/root|changed|hash|manifest/i); }
    finally { race.mockRestore(); }
    expect(swapped).toBe(true);
  });
  it.skipIf(!hasOperationalLedger)('actual staged preflight proves accounting capability but refuses operational authority without launch or ledger writes', async () => {
    const opts = inputs(); const plan = await prepareBoundedInstallation(opts);
    const config = JSON.parse(fs.readFileSync(path.join(opts.output, 'bounded-launchd.json')));
    const before = fs.readFileSync(APPROVED_ACQUISITION_LEDGER);
    const launched = spawnSync(process.execPath, config.ProgramArguments.slice(1), {
      cwd: config.WorkingDirectory, env: { ...process.env, ...config.EnvironmentVariables }, encoding: 'utf8', timeout: 10000 });
    expect(launched.status).toBe(78);
    const preflight = JSON.parse(launched.stdout);
    expect(preflight).toMatchObject({ decision: 'BLOCKED', reason: 'OPERATIONAL_AUTHORITY_UNAVAILABLE',
      childLaunched: false, acquisitionPerformed: false, cumulativeAccounting: { status: 'QUALIFIED' } });
    expect(preflight.blockers).not.toContain(expect.stringContaining('CUMULATIVE_WATCHER_ACCOUNTING_UNAVAILABLE'));
    expect(plan.boundedBlueprint).toMatchObject({ executable: false,
      cumulativeAccounting: { status: 'QUALIFIED', runtimeRootHash: BINDING.candidateRootHash } });
    expect(fs.readFileSync(APPROVED_ACQUISITION_LEDGER)).toEqual(before);
    expect(fs.readFileSync(opts.fullPlist)).toEqual(fs.readFileSync(path.join(opts.output, 'prior-full.plist')));
  });
  it('has no activation or installation command and preserves FULL runtime/config', async () => {
    const opts = inputs(); const before = fs.readFileSync(opts.fullPlist);
    const child = spawnSync(process.execPath, [packageScript, '--install', '--activate'], { encoding: 'utf8' });
    expect(child.status).not.toBe(0); expect(child.stderr).toMatch(/inactive|Usage/);
    await prepareBoundedInstallation(opts);
    expect(fs.readFileSync(opts.fullPlist)).toEqual(before);
    expect(fs.existsSync(path.join(priorRuntime, 'tools/run-bounded-pilot.mjs'))).toBe(false);
  });
});
