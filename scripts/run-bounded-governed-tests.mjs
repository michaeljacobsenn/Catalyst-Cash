#!/usr/bin/env node
// Hosted, offline qualification for the exact inactive Option B candidate.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FULL_PLIST_HASH = '3feced17b11e9a011ea9ed8400463b9fd938d27ebd527059ea7c1e9669a3d5fd';
const LEDGER_PREFIX_HASH = '7595f1ca65b4f5dbbc4b2576e4810d4e0146f2b634264f5e70f1471efcf87525';
const LEDGER_BASELINE_HASH = '8e92a932c4e795b78884d17fd7dd6f99404d07cf1f020bc2d9f1ca5ff8794519';
const NODE_TESTS = [
  'scripts/bounded-entry.test.mjs',
  'scripts/bounded-executable.test.mjs',
  'scripts/bounded-native-intake.test.mjs',
  'scripts/bounded-selection.test.mjs',
];
const VITEST_TESTS = [
  'scripts/a6-authority-issuance.test.mjs',
  'scripts/option-b-installation-package.test.mjs',
  'scripts/option-b-pilot-package.test.mjs',
  'worker/src/routes/catalogControlA6Authority.test.js',
];
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function requiredDirectory(name) {
  const value = process.env[name];
  if (!value || !fs.existsSync(value) || !fs.statSync(value).isDirectory()) throw new Error('missing governed test input: ' + name);
  return fs.realpathSync(value);
}
function requiredFile(name) {
  const value = process.env[name];
  if (!value || !fs.existsSync(value) || !fs.statSync(value).isFile()) throw new Error('missing governed test input: ' + name);
  return fs.realpathSync(value);
}
function run(label, executable, args, env) {
  const child = spawnSync(executable, args, { cwd: ROOT, env, stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(label + ' failed with exit ' + child.status);
}

const candidateRoot = requiredDirectory('OPTION_B_CANDIDATE_ROOT');
const priorRuntime = requiredDirectory('OPTION_B_PRIOR_RUNTIME');
const manifest = requiredFile('OPTION_B_MANIFEST');
const manifestDocument = JSON.parse(fs.readFileSync(manifest, 'utf8'));
const snapshot = manifestDocument.applicationSnapshotCommit;
if (!/^[a-f0-9]{40}$/.test(snapshot)) throw new Error('invalid governed application snapshot commit');
execFileSync('git', ['cat-file', '-e', snapshot + '^{commit}'], { cwd: ROOT, stdio: 'ignore' });
const fullPlist = path.join(ROOT, 'scripts/test-fixtures/qualified-full.plist');
const disposableLedgerPrefix = path.join(ROOT, 'scripts/test-fixtures/approved-ledger-prefix-429.jsonl');
const disposableLedgerBaseline = path.join(ROOT, 'scripts/test-fixtures/approved-ledger-prefix-431.jsonl');
if (hash(fs.readFileSync(fullPlist)) !== FULL_PLIST_HASH) throw new Error('qualified FULL fixture hash mismatch');
if (hash(fs.readFileSync(disposableLedgerPrefix)) !== LEDGER_PREFIX_HASH) throw new Error('disposable ledger prefix hash mismatch');
if (hash(fs.readFileSync(disposableLedgerBaseline)) !== LEDGER_BASELINE_HASH) throw new Error('disposable ledger baseline hash mismatch');
const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bounded-governed-')));
const frozenApp = path.join(temporary, 'frozen-app');
const implementation = path.join(temporary, 'implementation');
const worktrees = [];
try {
  for (const checkout of [frozenApp, implementation]) {
    execFileSync('git', ['worktree', 'add', '--detach', checkout, snapshot], { cwd: ROOT, stdio: 'inherit' });
    worktrees.push(checkout);
  }
  // The governed contract allows tooling to evolve while product bytes stay at the
  // exact pilot snapshot. Keep the verifier's frozen checkout clean and place the
  // current reviewed tooling only in the separate implementation checkout.
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(implementation, 'scripts'), { recursive: true, force: true });
  const env = { ...process.env, CC_WATCHER_RUNTIME: candidateRoot,
    OPTION_B_CANDIDATE_ROOT: candidateRoot, OPTION_B_PRIOR_RUNTIME: priorRuntime,
    OPTION_B_MANIFEST: manifest, OPTION_B_FROZEN_APP: frozenApp, OPTION_B_FULL_PLIST: fullPlist,
    OPTION_B_SELECTION_MODULE: pathToFileURL(path.join(implementation, 'scripts/option-b-protected-selection.mjs')).href };
  run('governed node:test suite', process.execPath, ['--test', ...NODE_TESTS], {
    ...env, OPTION_B_DISPOSABLE_LEDGER: disposableLedgerPrefix,
  });
  run('portable installation and pilot suite', process.execPath,
    ['./node_modules/vitest/vitest.mjs', 'run', '--reporter=dot', ...VITEST_TESTS], {
      ...env, OPTION_B_DISPOSABLE_LEDGER: disposableLedgerBaseline,
    });
} finally {
  for (const checkout of worktrees.reverse()) {
    execFileSync('git', ['worktree', 'remove', '--force', checkout], { cwd: ROOT, stdio: 'inherit' });
  }
  fs.rmSync(temporary, { recursive: true, force: true });
}
