#!/usr/bin/env node
// Canonical offline selector and configuration staging command. No install/activate API.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { BINDING, REPOSITORY, assessInstallationReadiness, boundedConfig, boundedBlueprint, canonicalDirectory,
  fail, hash, parsePlist, plistBytes, readRegular, releaseRequirements, rollbackRequirements, verifyInstallationInputs,
  verifyRuntime, PRIOR_ROOT } from './option-b-installation-contract.mjs';
export { assessInstallationReadiness, verifyInstallationInputs } from './option-b-installation-contract.mjs';

function permittedOutput(output, roots = []) {
  const absolute = path.resolve(output);
  const parent = canonicalDirectory(path.dirname(absolute));
  if (['Library', '.config', '.codex', '.roo', 'Prompts'].some(part => absolute.split(path.sep).includes(part))) fail('output may not target protected configuration or Prompts');
  for (const root of [REPOSITORY, ...roots]) {
    if (absolute === root || absolute.startsWith(root + path.sep) || root.startsWith(absolute + path.sep)) fail('output overlaps preserved input');
  }
  return { absolute, parent };
}
export function acquireInstallationLock(parent) {
  parent = canonicalDirectory(parent);
  const lock = path.join(parent, '.option-b-installation.lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); } catch (error) { if (error.code === 'EEXIST') fail('installation staging is locked; inspect retained owner before recovery'); throw error; }
  const owner = crypto.randomUUID();
  const bytes = JSON.stringify({ owner, pid: process.pid }) + '\n';
  durableWrite(path.join(lock, 'owner.json'), bytes);
  let released = false;
  return { release() {
    if (released) return;
    if (readRegular(path.join(lock, 'owner.json')).toString() !== bytes) fail('installation lock owner changed');
    fs.unlinkSync(path.join(lock, 'owner.json')); fs.rmdirSync(lock); syncDirectory(parent); released = true;
  } };
}
function durableWrite(file, bytes) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function syncDirectory(directory) {
  const fd = fs.openSync(directory, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function json(value) { return JSON.stringify(value, null, 2) + '\n'; }

export async function prepareBoundedInstallation(options) {
  const { absolute: output, parent } = permittedOutput(options.output, [path.resolve(options.candidateRoot), path.resolve(options.priorRuntime), path.resolve(options.repository || REPOSITORY)]);
  const lock = acquireInstallationLock(parent);
  let temporary;
  try {
    if (fs.existsSync(output)) fail('output already exists');
    const result = await verifyInstallationInputs(options);
    const readiness = assessInstallationReadiness(result);
    const config = boundedConfig(result, output);
    const release = releaseRequirements(result, output);
    const rollback = rollbackRequirements(result);
    const payloads = {
      'bounded-launchd.json': json(config), 'bounded-launchd.plist': plistBytes(config),
      'prior-full.plist': result.fullBytes, 'release-requirements.json': json(release),
      'rollback.json': json(rollback), 'readiness.json': json(readiness),
    };
    const plan = { schemaVersion: 1, type: 'inactive-option-b-installation-selection',
      status: 'INACTIVE', installed: false, scheduled: false, active: false,
      binding: BINDING, repository: result.repository, candidate: result.candidate,
      prior: result.prior, ledger: result.ledger, capabilities: result.capabilities,
      fullPlist: result.fullPlist, dependencies: result.dependencies,
      release, rollback, boundedBlueprint: boundedBlueprint(result, output), files: Object.fromEntries(Object.entries(payloads).map(([name, bytes]) => [name, hash(bytes)])),
      integrityClass: 'LOCAL_OFFLINE_BYTE_VERIFICATION_NOT_AUTHORITY',
      activation: 'REFUSED; this command stages and verifies only' };
    temporary = fs.mkdtempSync(path.join(parent, '.option-b.preparing-'));
    for (const [name, bytes] of Object.entries(payloads)) durableWrite(path.join(temporary, name), bytes);
    durableWrite(path.join(temporary, 'installation-plan.json'), json(plan));
    await verifyInstallationPackage(temporary, { selectedOutput: output });
    // Recheck input bytes before committing the stage. No launchd or installed file is written.
    const rechecked = await verifyInstallationInputs(options);
    if (rechecked.fullHash !== result.fullHash) fail('prior FULL config changed during staging');
    syncDirectory(temporary);
    if (fs.existsSync(output)) fail('output appeared during staging');
    fs.renameSync(temporary, output);
    temporary = undefined;
    syncDirectory(parent);
    return plan;
  } catch (error) {
    if (temporary) fs.rmSync(temporary, { recursive: true });
    throw error;
  } finally { lock.release(); }
}
export async function verifyInstallationPackage(directory, { selectedOutput = directory } = {}) {
  const root = canonicalDirectory(directory);
  const plan = JSON.parse(readRegular(path.join(root, 'installation-plan.json')));
  if (plan.schemaVersion !== 1 || plan.type !== 'inactive-option-b-installation-selection'
    || plan.status !== 'INACTIVE' || plan.active !== false || plan.installed !== false || plan.scheduled !== false
    || JSON.stringify(plan.binding) !== JSON.stringify(BINDING)
    || plan.integrityClass !== 'LOCAL_OFFLINE_BYTE_VERIFICATION_NOT_AUTHORITY'
    || plan.activation !== 'REFUSED; this command stages and verifies only') fail('invalid or cross-manifest selection plan');
  const expectedFiles = ['bounded-launchd.json', 'bounded-launchd.plist', 'prior-full.plist', 'release-requirements.json', 'rollback.json', 'readiness.json'].sort();
  if (JSON.stringify(Object.keys(plan.files || {}).sort()) !== JSON.stringify(expectedFiles)
    || JSON.stringify(fs.readdirSync(root).sort()) !== JSON.stringify([...expectedFiles, 'installation-plan.json'].sort())) fail('package inventory mismatch');
  for (const name of expectedFiles) if (hash(readRegular(path.join(root, name))) !== plan.files[name]) fail('tampered artifact: ' + name);
  const result = await verifyInstallationInputs({ repository: plan.repository, candidateRoot: plan.candidate.root,
    priorRuntime: plan.prior.root, fullPlist: plan.fullPlist });
  const capabilitySelectionMatches = plan.capabilities && typeof plan.capabilities === 'object'
    && !Array.isArray(plan.capabilities)
    && sha256Canonical(plan.capabilities) === sha256Canonical(result.capabilities);
  if (JSON.stringify(plan.dependencies) !== JSON.stringify(result.dependencies)
    || JSON.stringify(plan.candidate) !== JSON.stringify(result.candidate)
    || JSON.stringify(plan.prior) !== JSON.stringify(result.prior)
    || !capabilitySelectionMatches) fail('dependency, runtime or capability selection mismatch');
  if (hash(readRegular(path.join(root, 'prior-full.plist'))) !== result.fullHash
    || plan.rollback.runtimeRoot !== result.prior.root || plan.rollback.runtimeRootHash !== PRIOR_ROOT
    || plan.rollback.fullPlistHash !== result.fullHash) fail('rollback mismatch');
  const rollback = rollbackRequirements(result);
  if (sha256Canonical(plan.rollback) !== sha256Canonical(rollback)
    || sha256Canonical(JSON.parse(readRegular(path.join(root, 'rollback.json')))) !== sha256Canonical(rollback)) fail('rollback semantic mismatch');
  if (sha256Canonical(plan.ledger) !== sha256Canonical(result.ledger)) fail('ledger scope mismatch');
  const config = JSON.parse(readRegular(path.join(root, 'bounded-launchd.json')));
  const plist = parsePlist(readRegular(path.join(root, 'bounded-launchd.plist')));
  const expected = boundedConfig(result, path.resolve(selectedOutput));
  if (sha256Canonical(config) !== sha256Canonical(expected) || sha256Canonical(plist) !== sha256Canonical(expected)) fail('bounded launchd expansion or configuration mismatch');
  if (sha256Canonical(plan.boundedBlueprint) !== sha256Canonical(boundedBlueprint(result, path.resolve(selectedOutput)))) fail('bounded blueprint expansion');
  const release = releaseRequirements(result, path.resolve(selectedOutput));
  if (JSON.stringify(JSON.parse(readRegular(path.join(root, 'release-requirements.json')))) !== JSON.stringify(release)
    || JSON.stringify(plan.release) !== JSON.stringify(release)) fail('release binding mismatch');
  const readiness = assessInstallationReadiness(result);
  if (JSON.stringify(JSON.parse(readRegular(path.join(root, 'readiness.json')))) !== JSON.stringify(readiness)) fail('caller authority or signer bypass');
  await verifyRuntime(plan.candidate.root, BINDING.candidateRootHash);
  return { status: 'INACTIVE', binding: BINDING, decision: 'BLOCKED', capabilities: result.capabilities,
    blockers: readiness.blockers };
}
async function main(args) {
  if (args[0] === '--launch-preflight' && args.length === 2) {
    const verified = await verifyInstallationPackage(path.resolve(args[1]));
    process.exitCode = 78;
    return { decision: 'BLOCKED', reason: 'OPERATIONAL_AUTHORITY_UNAVAILABLE',
      cumulativeAccounting: verified.capabilities.cumulativeAccounting, blockers: verified.blockers,
      childLaunched: false, acquisitionPerformed: false };
  }
  if (args[0] === '--verify' && args.length === 2) return verifyInstallationPackage(path.resolve(args[1]));
  const flags = ['--candidate', '--prior-runtime', '--full-plist', '--output'];
  if (args[0] !== '--stage' || args.length !== 9 || flags.some((flag, index) => args[1 + index * 2] !== flag || !args[2 + index * 2] || args[2 + index * 2].startsWith('--'))) {
    fail('Usage: --stage --candidate EXACT_RUNTIME --prior-runtime PINNED_PRIOR --full-plist CURRENT_FULL --output NEW_REVIEW_DIRECTORY | --verify PACKAGE; installation and activation are unavailable');
  }
  return prepareBoundedInstallation({ candidateRoot: args[2], priorRuntime: args[4], fullPlist: args[6], output: args[8] });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
}
