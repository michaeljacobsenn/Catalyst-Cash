import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import crypto from 'node:crypto';
import * as ledger from './acquisition-grant-ledger.mjs';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { offlineRoot, request, seed, campaignFixture, native } from './test-helpers/bounded-offline.mjs';

test('scoped admission exists at the singular durable ledger boundary', () => {
  assert.equal(typeof ledger.admitBoundedWatcherStart, 'function');
});

for (const limit of ['global', 'pilot', 'source']) test('two processes race for last ' + limit + ' start', async t => {
  const f = offlineRoot(t);
  if (limit === 'global') seed(f.ledgerPath, 168);
  if (limit === 'pilot') for (let i = 0; i < 10; i++) seed(f.ledgerPath, i ? 5 : 4, i);
  if (limit === 'source') seed(f.ledgerPath, 4, 0);
  const module = pathToFileURL(path.resolve('scripts/acquisition-grant-ledger.mjs')).href;
  const code = `import { admitBoundedWatcherStart } from ${JSON.stringify(module)};
    try { const admission = admitBoundedWatcherStart(${JSON.stringify({ ledgerPath: f.ledgerPath, groupIndex: 0, qualification: true, request: request() })}); console.log(JSON.stringify(admission)); }
    catch (e) { console.error(e.code); process.exitCode=78; }`;
  const run = () => new Promise(resolve => { const p = spawn(process.execPath, ['--input-type=module', '--eval', code]); let output=''; p.stdout.on('data', b => output+=b); p.stderr.on('data', b => output+=b); p.on('exit', status => resolve({status, output})); });
  const results = await Promise.all([run(), run()]);
  assert.equal(results.filter(r => r.status === 0).length, 1, JSON.stringify(results));
  const after = ledger.readAcquisitionLedger(f.ledgerPath);
  assert.equal(after.starts, limit === 'global' ? 600 : limit === 'pilot' ? 481 : 436);
});
test('symlink alias shares accounting; manifest and restart never reset consumption', t => {
  const f = offlineRoot(t); seed(f.ledgerPath, 4, 0);
  const alias = path.join(f.root, 'alias'); fs.symlinkSync(f.ledgerPath, alias);
  ledger.admitBoundedWatcherStart({ ledgerPath: alias, groupIndex: 0, qualification: true, request: request() });
  assert.throws(() => ledger.admitBoundedWatcherStart({ ledgerPath: f.ledgerPath, groupIndex: 0, qualification: true,
    request: request({ manifestDigest: 'd'.repeat(64), attemptId: 'restarted' }) }), /five starts/);
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 436);
});
test('a different manifest and attempt cannot reset cumulative consumption', t => {
  const f = offlineRoot(t);
  ledger.admitBoundedWatcherStart({ ledgerPath: f.ledgerPath, groupIndex: 0, qualification: true,
    request: request({ manifestDigest: 'a'.repeat(64), attemptId: 'first-attempt' }) });
  ledger.admitBoundedWatcherStart({ ledgerPath: f.ledgerPath, groupIndex: 0, qualification: true,
    request: request({ manifestDigest: 'd'.repeat(64), attemptId: 'replacement-attempt' }) });
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 433);
});
test('duplicate authority reissuance across repeated reloads cannot reset durable starts', async t => {
  const f = await campaignFixture(t);
  const { loadCampaignAuthority } = await native('lib/bounded-campaign.mjs');
  const group = f.pilot.sourceGroups[0];
  const before = ledger.readAcquisitionLedger(f.ledgerPath).starts;
  const admit = (campaign, attemptId) => campaign.admit({
    sourceId: 'source-0', url: group.sourceUrl, attemptId,
  });

  admit(f.campaign, 'first-authority-use');
  const { signature: _firstSignature, ...firstUnsigned } = f.config;
  for (const attemptId of ['reissued-after-cutover', 'reissued-after-restart']) {
    const reissued = await f.sign(f.config);
    const { signature: _reissuedSignature, ...reissuedUnsigned } = reissued;
    assert.deepEqual(reissuedUnsigned, firstUnsigned);
    fs.writeFileSync(f.file, JSON.stringify(reissued), { mode: 0o600 });
    const reloaded = await loadCampaignAuthority({
      file: f.file,
      pilot: f.pilot,
      runtimeRootHash: f.runtimeRootHash,
      context: f.transport.context,
      releaseBindingHash: reissued.releaseBindingHash,
      sources: f.sources,
    });
    admit(reloaded, attemptId);
  }
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, before + 3);
});
for (const suffix of ['{', JSON.stringify({ type: 'START', campaign: 'bad', at: new Date().toISOString() })]) test('malformed/torn accounting blocks dispatch: ' + suffix.slice(0, 12), t => {
  const f = offlineRoot(t); fs.appendFileSync(f.ledgerPath, suffix);
  assert.throws(() => ledger.admitBoundedWatcherStart({ ledgerPath: f.ledgerPath, groupIndex: 0, qualification: true, request: request() }), /unreadable|torn/);
});
test('recovery refuses a still-live admission writer', t => {
  const f = offlineRoot(t), bytes = fs.readFileSync(f.ledgerPath);
  fs.mkdirSync(f.ledgerPath + '.lock');
  const record = Buffer.from(JSON.stringify({ type: 'START', at: new Date().toISOString(), campaign: 'offline-recovery' }) + '\n');
  fs.writeFileSync(path.join(f.ledgerPath + '.lock', 'owner.json'), JSON.stringify({ pid: process.pid, token: 'live-owner', pending: {
    offset: bytes.length, prefixHash: (awaitDigest(bytes)), recordBase64: record.toString('base64') } }));
  assert.throws(() => ledger.recoverBoundedWatcherAppend({ ledgerPath: f.ledgerPath, ownerToken: 'live-owner', qualification: true }), /LIVE_WRITER/);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), bytes);
});
function awaitDigest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
test('append failure retains uncertain consumption until explicit exact recovery', t => {
  const f = offlineRoot(t), before = fs.readFileSync(f.ledgerPath), originalWrite = fs.writeSync;
  let injected = false;
  fs.writeSync = (...args) => {
    const payload = Buffer.isBuffer(args[1]) ? args[1].toString('utf8') : String(args[1]);
    if (!injected && payload.startsWith('{"type":"START"')) {
      injected = true; throw Object.assign(new Error('injected append failure'), { code: 'EIO' });
    }
    return originalWrite(...args);
  };
  try {
    assert.throws(() => ledger.admitBoundedWatcherStart({ ledgerPath: f.ledgerPath, groupIndex: 0, qualification: true,
      request: request() }), /append failure/);
  } finally { fs.writeSync = originalWrite; }
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
  const ownerPath = path.join(f.ledgerPath + '.lock', 'owner.json');
  const owner = JSON.parse(fs.readFileSync(ownerPath));
  owner.pid = 2147483647; fs.writeFileSync(ownerPath, JSON.stringify(owner));
  const recovered = ledger.recoverBoundedWatcherAppend({ ledgerPath: f.ledgerPath, ownerToken: owner.token, qualification: true });
  assert.equal(recovered.transportResumed, false);
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 432);
});
test('two recovery processes cannot complete one uncertain append twice', async t => {
  const f = offlineRoot(t), before = fs.readFileSync(f.ledgerPath);
  const record = Buffer.from(JSON.stringify({ type: 'START', at: new Date().toISOString(),
    campaign: 'approved-option-b-supervised-pilot-20260912-group-0', host: 'www.citi.com', transport: 'offline-recovery' }) + '\n');
  const token = crypto.randomUUID(); fs.mkdirSync(f.ledgerPath + '.lock');
  fs.writeFileSync(path.join(f.ledgerPath + '.lock', 'owner.json'), JSON.stringify({ pid: 2147483647, token, pending: {
    offset: before.length, prefixHash: awaitDigest(before), recordBase64: record.toString('base64') } }));
  const module = pathToFileURL(path.resolve('scripts/acquisition-grant-ledger.mjs')).href;
  const code = `import { recoverBoundedWatcherAppend } from ${JSON.stringify(module)};
    recoverBoundedWatcherAppend(${JSON.stringify({ ledgerPath: f.ledgerPath, ownerToken: token, qualification: true })});`;
  const run = () => new Promise(resolve => { const p = spawn(process.execPath, ['--input-type=module', '--eval', code]);
    p.on('exit', status => resolve(status)); });
  const statuses = await Promise.all([run(), run()]);
  assert.equal(statuses.filter(status => status === 0).length, 1, JSON.stringify(statuses));
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 432);
});
for (const behavior of ['redirect', 'retry', 'normal']) test('real request gate counts each ' + behavior + ' dispatch and retains identities', async t => {
  const f = await campaignFixture(t, { [behavior]: true });
  const { createRequestAdmissionControl } = await native('lib/request-admission.mjs');
  const { fetchPinnedHttps, createHostRequestScheduler } = await native('lib/secure-transport.mjs');
  const { createPersistentConditionalRequestCache } = await native('lib/transport-cache.mjs');
  const namespace = path.join(f.root, 'attempt'); fs.mkdirSync(namespace);
  const gate = createRequestAdmissionControl(namespace, { kind: 'SCOPED', campaign: f.campaign, attemptId: 'disposable-attempt' });
  const g = f.pilot.sourceGroups[0];
  const response = await gate.source('source-0', () => fetchPinnedHttps(g.sourceUrl, { url: g.sourceUrl, allowedHosts: [g.sourceHost], contentType: 'HTML' },
    { conditionalCache: createPersistentConditionalRequestCache({ stateRoot: f.stateRoot }), requestScheduler: createHostRequestScheduler({ minimumDelayMs: 2000, maximumDelayMs: 2000 }) }));
  const expected = behavior === 'normal' ? 1 : 2;
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 431 + expected);
  assert.equal(response.dispatches.length, expected);
  assert.equal(new Set(response.dispatches.map(d => d.request.requestId)).size, expected);
  assert.ok(response.dispatches.every(d => d.outcome === 'FINISHED'));
  assert.equal(fs.readFileSync(f.config.offlineTransport.log, 'utf8').trim().split('\n').length, expected);
});
test('SCOPED cannot reach transport without cumulative authority', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bounded-red-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { createRequestAdmissionControl } = await import(process.env.OPTION_B_CANDIDATE_ROOT + '/lib/request-admission.mjs');
  assert.throws(() => createRequestAdmissionControl(root, { kind: 'SCOPED' }), /CUMULATIVE_AUTHORITY_REQUIRED/);
});
test('crash after durable admission leaves an open request and restart consumes a new start', async t => {
  const f = await campaignFixture(t), { createRequestAdmissionControl, validateAdmissionJournalText } = await native('lib/request-admission.mjs');
  const first = path.join(f.root, 'first-attempt'); fs.mkdirSync(first);
  const gate = createRequestAdmissionControl(first, { kind: 'SCOPED', campaign: f.campaign, attemptId: 'crashed-attempt' });
  await assert.rejects(gate.source('source-0', async () => {
    await gate.enter(f.pilot.sourceGroups[0].sourceUrl, 'source-0', Date.now() + 5000);
    throw new Error('simulated process death before transport');
  }), /simulated process death/);
  assert.equal(validateAdmissionJournalText(fs.readFileSync(gate.journalPath, 'utf8')), 'openRequests');
  const second = path.join(f.root, 'second-attempt'); fs.mkdirSync(second);
  const restarted = createRequestAdmissionControl(second, { kind: 'SCOPED', campaign: f.campaign, attemptId: 'restarted-attempt' });
  await restarted.source('source-0', async () => {
    const slot = await restarted.enter(f.pilot.sourceGroups[0].sourceUrl, 'source-0', Date.now() + 5000);
    slot.finish(null, new Error('deliberate refusal before transport'));
  });
  assert.equal(validateAdmissionJournalText(fs.readFileSync(restarted.journalPath, 'utf8')), null);
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 433);
});
test('transport completion alone cannot manufacture an authenticated receipt', async t => {
  const f = await campaignFixture(t), { createRequestAdmissionControl, validateAdmissionJournalText } = await native('lib/request-admission.mjs');
  const { fetchPinnedHttps, createHostRequestScheduler } = await native('lib/secure-transport.mjs');
  const namespace = path.join(f.root, 'transport-only'); fs.mkdirSync(namespace);
  const gate = createRequestAdmissionControl(namespace, { kind: 'SCOPED', campaign: f.campaign, attemptId: 'transport-only-attempt' });
  const group = f.pilot.sourceGroups[0];
  const response = await gate.source('source-0', () => fetchPinnedHttps(group.sourceUrl,
    { url: group.sourceUrl, allowedHosts: [group.sourceHost], contentType: 'HTML' },
    { requestScheduler: createHostRequestScheduler({ minimumDelayMs: 2000, maximumDelayMs: 2000 }) }));
  assert.equal(response.dispatches.length, 1);
  assert.equal(validateAdmissionJournalText(fs.readFileSync(gate.journalPath, 'utf8')), null);
  assert.equal(f.campaign.bindings.length, 0);
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 432);
});
test('authority revocation between dispatches refuses before another cumulative start', async t => {
  const f = await campaignFixture(t), group = f.pilot.sourceGroups[0];
  const before = ledger.readAcquisitionLedger(f.ledgerPath).starts;
  f.campaign.admit({ sourceId: 'source-0', url: group.sourceUrl, attemptId: 'before-revocation' });
  fs.writeFileSync(f.file, JSON.stringify(await f.sign({ ...f.config, revoked: true })));
  assert.throws(() => f.campaign.admit({ sourceId: 'source-0', url: group.sourceUrl, attemptId: 'after-revocation' }),
    /AUTHORITY_CHANGED_OR_REVOKED/);
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, before + 1);
});
test('campaign rereads the protected revocation floor between dispatches before ledger admission', async t => {
  const f = await campaignFixture(t), group = f.pilot.sourceGroups[0];
  f.campaign.admit({ sourceId: 'source-0', url: group.sourceUrl, attemptId: 'before-floor-change' });
  const afterFirst = ledger.readAcquisitionLedger(f.ledgerPath).starts;
  const genesis = path.join(f.stateRoot, 'a6-authority-revocations/genesis.json');
  const changed = JSON.parse(fs.readFileSync(genesis));
  changed.unsignedAuthorityHash = '0'.repeat(64);
  fs.writeFileSync(genesis, JSON.stringify(changed) + '\n', { mode: 0o600 });
  assert.throws(() => f.campaign.admit({
    sourceId: 'source-0', url: group.sourceUrl, attemptId: 'after-floor-change',
  }), /GENESIS_INVALID/);
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, afterFirst);
});
test('same-host path substitution refuses before its first dispatch is admitted', async t => {
  const f = await campaignFixture(t), group = f.pilot.sourceGroups[0];
  const wrong = new URL(group.sourceUrl); wrong.pathname += '/different-product';
  assert.throws(() => f.campaign.admit({ sourceId: 'source-0', url: wrong.href, attemptId: 'wrong-initial-url' }),
    /INITIAL_URL_OUTSIDE_COHORT/);
  assert.equal(ledger.readAcquisitionLedger(f.ledgerPath).starts, 431);
});
