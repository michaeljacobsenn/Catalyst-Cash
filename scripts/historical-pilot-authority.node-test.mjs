// Historical600 regression seam; current production authority runs separately without this preload.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { admitBoundedWatcherStart } from './acquisition-grant-ledger.mjs';
import { APPROVED_ACQUISITION_LEDGER } from './acquisition-approved-extension.mjs';
import { offlineRoot, request } from './test-helpers/bounded-offline.mjs';
const input = ledgerPath => ({ ledgerPath, scope: 'EXACT_TEN_RECORD_CAPTURE', groupIndex: 0,
  qualification: true, request: request() });

test('current default refuses historical prefix despite caller qualification flag and serialized resolver fields', t => {
  const f = offlineRoot(t), before = fs.readFileSync(f.ledgerPath);
  const module = pathToFileURL(path.resolve('scripts/acquisition-grant-ledger.mjs')).href;
  const supplied = { ...input(f.ledgerPath), resolveGrant: 'predecessor-600', successors: [] };
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `import { mock } from 'node:test';
    import { RECORDED_SUCCESSOR_GRANTS } from ${JSON.stringify(pathToFileURL(path.resolve('scripts/acquisition-approved-extension.mjs')).href)};
    // Exercise the current recorded successor while it is in force, independent of the host clock.
    mock.timers.enable({ apis: ['Date'], now: Date.parse(RECORDED_SUCCESSOR_GRANTS[0].effectiveFrom) + 60_000 });
    const { admitBoundedWatcherStart } = await import(${JSON.stringify(module)});
    try { admitBoundedWatcherStart(${JSON.stringify(supplied)}); process.exitCode=1; }
    catch(e) { console.log(e.code); process.exitCode=e.code === 'ACQUISITION_GRANT_CONTINUITY_FAILED' ? 0 : 2; }`], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr + child.stdout);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

test('historical mock refuses canonical path even when absent and owned symlink outside fixture scope', t => {
  // No developer ledger is needed, created or written on a fresh CI checkout.
  assert.throws(() => admitBoundedWatcherStart(input(APPROVED_ACQUISITION_LEDGER)), /HISTORICAL_FIXTURE_AUTHORITY_REFUSED/);
  const f = offlineRoot(t), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'authority-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const ownedLedger = path.join(outside, 'owned.jsonl'); fs.copyFileSync(f.ledgerPath, ownedLedger);
  const before = fs.readFileSync(ownedLedger), alias = path.join(f.root, 'outside-alias'); fs.symlinkSync(ownedLedger, alias);
  assert.throws(() => admitBoundedWatcherStart(input(alias)), /HISTORICAL_FIXTURE_AUTHORITY_REFUSED/);
  assert.deepEqual(fs.readFileSync(ownedLedger), before);
});

test('historical mock refuses qualification toggle and schema3 capacity authority', t => {
  const f = offlineRoot(t), before = fs.readFileSync(f.ledgerPath);
  assert.throws(() => admitBoundedWatcherStart({ ...input(f.ledgerPath), qualification: false }), /HISTORICAL_FIXTURE_AUTHORITY_REFUSED/);
  assert.throws(() => admitBoundedWatcherStart({ ...input(f.ledgerPath), allocation: { schemaVersion: 3, globalCeiling: 1250 } }), /HISTORICAL_FIXTURE_AUTHORITY_REFUSED/);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

test('historical mock refuses altered immutable predecessor prefix', t => {
  const f = offlineRoot(t), bytes = fs.readFileSync(f.ledgerPath);
  const text = bytes.toString().replace('www.', 'wwx.');
  assert.notEqual(text, bytes.toString()); fs.writeFileSync(f.ledgerPath, text);
  assert.throws(() => admitBoundedWatcherStart(input(f.ledgerPath)), { code: 'ACQUISITION_GRANT_CONTINUITY_FAILED' });
  assert.equal(fs.readFileSync(f.ledgerPath, 'utf8'), text);
});

test('an unrelated experimental module-mock process does not opt into historical children', () => {
  const helper = pathToFileURL(path.resolve('scripts/test-helpers/historical-pilot-admission.mjs')).href;
  const child = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e',
    `import assert from 'node:assert/strict'; import { historicalPilotNodeArgs } from ${JSON.stringify(helper)};
     const args = ['-e', 'process.exit(0)']; assert.equal(historicalPilotNodeArgs(args), args);`], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
});

test('nested propagation matches only reviewed offline runtime and preserves nonmatching args identity', async t => {
  const { historicalRuntimeChildArgs } = await import('./test-helpers/historical-pilot-admission.mjs');
  const root = process.env.OPTION_B_CANDIDATE_ROOT;
  const { verifyRuntimePackageIntegrity: verifyRuntime } = await import(pathToFileURL(path.join(root, 'lib/runtime-package-integrity.mjs')).href);
  const rootHash = verifyRuntime({ root }).rootHash, f = offlineRoot(t);
  const file = path.join(f.root, 'offline.json');
  const authority = { schemaVersion: 2, mode: 'OFFLINE_QUALIFICATION', ledgerPath: f.ledgerPath };
  fs.writeFileSync(file, JSON.stringify(authority));
  const args = [path.join(root, 'run.mjs'), '--bounded-pilot-manifest', 'fixture'];
  const options = { cwd: root, env: { CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: file }, stdio: 'inherit' };
  const binding = { rootHash, verifyRuntime };
  assert.deepEqual(historicalRuntimeChildArgs(process.execPath, args, options, binding).slice(3), args);
  assert.equal(options.stdio, 'inherit');
  for (const [exe, argv, opts, registered] of [
    ['/bin/echo', args, options, binding],
    [process.execPath, [path.join(root, 'tools/work-summary.mjs')], options, binding],
    [process.execPath, args, { ...options, env: {} }, binding],
    [process.execPath, args, options, { ...binding, rootHash: '0'.repeat(64) }],
  ]) assert.equal(historicalRuntimeChildArgs(exe, argv, opts, registered), argv);
  const alias = path.join(f.root, 'run.mjs'); fs.symlinkSync(args[0], alias);
  const aliasArgs = [alias]; assert.equal(historicalRuntimeChildArgs(process.execPath, aliasArgs, options, binding), aliasArgs);
  for (const changed of [ { ...authority, mode: 'SUPERVISED' }, { ...authority, schemaVersion: 3 },
    { ...authority, ledgerPath: APPROVED_ACQUISITION_LEDGER } ]) {
    fs.writeFileSync(file, JSON.stringify(changed));
    assert.equal(historicalRuntimeChildArgs(process.execPath, args, options, binding), args);
  }
  fs.writeFileSync(file, JSON.stringify({ ...authority, schemaVersion: 3, allocation: { schemaVersion: 2, globalCeiling: 600 } }));
  assert.deepEqual(historicalRuntimeChildArgs(process.execPath, args, options, binding).slice(3), args);
  fs.writeFileSync(file, JSON.stringify({ ...authority, schemaVersion: 3, allocation: { schemaVersion: 3, globalCeiling: 1250 } }));
  assert.equal(historicalRuntimeChildArgs(process.execPath, args, options, binding), args);
  fs.writeFileSync(file, JSON.stringify(authority));
  const changed = fs.readFileSync(f.ledgerPath, 'utf8').replace('www.', 'wwx.'); fs.writeFileSync(f.ledgerPath, changed);
  assert.equal(historicalRuntimeChildArgs(process.execPath, args, options, binding), args);
});

test('historical injection accepts only intact pinned predecessor manifest identity and exact approved scope', async () => {
  const { isQualifiedHistoricalManifest } = await import('./test-helpers/historical-pilot-admission.mjs');
  for (const name of ['option-b-pilot-manifest.json', 'option-b-pilot-manifest-two-record.json']) {
    const original = JSON.parse(fs.readFileSync(path.resolve('catalog', name)));
    assert.equal(isQualifiedHistoricalManifest(original), true);
    for (const mutate of [row => { row.accounting.baselineStarts = 884; }, row => { row.accounting.cumulativeCeiling = 1250; },
      row => { row.selectedRecords.pop(); }, row => { row.manifestDigest = 'a'.repeat(64); }, row => { row.schemaVersion = 3; }]) {
      const changed = structuredClone(original); mutate(changed); assert.equal(isQualifiedHistoricalManifest(changed), false);
    }
  }
});
