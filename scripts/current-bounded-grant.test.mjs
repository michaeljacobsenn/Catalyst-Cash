// The production constructor default and public ledger entrypoint, without the historical preload.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { admitBoundedWatcherStart, readAcquisitionLedger } from './acquisition-grant-ledger.mjs';
let root, ledgerPath;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-04T14:50:00.000Z'));
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bounded-offline-current-grant-')));
  ledgerPath = path.join(root, 'ledger.jsonl');
  fs.copyFileSync(new URL('./test-fixtures/approved-ledger-prefix-453.jsonl', import.meta.url), ledgerPath);
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });
const request = () => ({ requestId: crypto.randomUUID(), sourceId: 'current-fixture', url: 'https://www.citi.com/pilot',
  attemptId: 'current-default', manifestDigest: 'a'.repeat(64), appSnapshotCommit: 'b'.repeat(40) });
const input = () => ({ ledgerPath, scope: 'EXACT_TEN_RECORD_CAPTURE', groupIndex: 0, qualification: true, request: request() });
function seed(count) {
  fs.appendFileSync(ledgerPath, Array.from({ length: count }, () => JSON.stringify({ type: 'START', at: new Date().toISOString(),
    campaign: 'current-default-fixture', host: 'www.citi.com', transport: 'offline-current' }) + '\n').join(''));
}
it('current default resolves1250 successor and admits start601 through actual scoped entrypoint', () => {
  seed(147); expect(readAcquisitionLedger(ledgerPath).starts).toBe(600);
  admitBoundedWatcherStart(input()); expect(readAcquisitionLedger(ledgerPath).starts).toBe(601);
});
it('current default retains1250 exhaustion despite serialized caller resolver fields', () => {
  seed(797); const before = fs.readFileSync(ledgerPath);
  expect(() => admitBoundedWatcherStart({ ...input(), resolveGrant: 'caller', successors: [] })).toThrow(expect.objectContaining({ code: 'ACQUISITION_CEILING_REACHED' }));
  expect(fs.readFileSync(ledgerPath)).toEqual(before);
});
it('current default refuses expired successor and clock rollback after durable lapse', () => {
  seed(747); const before = fs.readFileSync(ledgerPath);
  vi.setSystemTime(new Date('2026-10-07T14:45:00.000Z'));
  expect(() => admitBoundedWatcherStart(input())).toThrow(expect.objectContaining({ code: 'ACQUISITION_CEILING_REACHED' }));
  vi.setSystemTime(new Date('2026-10-04T14:50:00.000Z'));
  expect(() => admitBoundedWatcherStart(input())).toThrow(expect.objectContaining({ code: 'ACQUISITION_CEILING_REACHED' }));
  expect(fs.readFileSync(ledgerPath)).toEqual(before);
});
