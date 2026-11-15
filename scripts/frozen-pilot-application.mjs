import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sha256Canonical, sha256Bytes } from './catalog-maintenance-adapter-contracts.mjs';
import { isCurrent341AdmissionBuilder, verifyCurrent341ProductionCompatibility } from './option-b-current-inventory-operational.mjs';
import { captureExactInputs } from './freshness-exact-tuple.mjs';

// Tooling evolves separately; product bytes remain the exact approved snapshot.
export function verifyFrozenPilotApplication({ checkout, manifest, implementation, inactiveAdmission = null }) {
  const root = fs.realpathSync(checkout);
  if (root !== path.resolve(checkout)) throw new TypeError('frozen checkout must be canonical');
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  const git = args => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim();
  if (git(['rev-parse', 'HEAD']) !== manifest.applicationSnapshotCommit || git(['status', '--porcelain'])) {
    throw new TypeError('exact clean frozen application checkout required');
  }
  const productRoots = ['src', 'shared', 'worker', 'public/data/catalog.json', 'catalog/maintenance-surface-registry.json', 'catalog/surface-contract.json', 'catalog/typed-record-adapter-pins.json'];
  const productDrift = execFileSync('git', ['diff', '--name-only', manifest.applicationSnapshotCommit, '--', ...productRoots], { cwd: implementation, env, encoding: 'utf8' }).trim();
  if (productDrift) {
    verifyCurrent341ProductionCompatibility({ receipt: inactiveAdmission, manifest, checkout: root, implementation });
  }
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', ...productRoots], { cwd: implementation, env, encoding: 'utf8' }).trim();
  if (untracked) throw new TypeError('untracked application source is outside the frozen snapshot');
  if (manifest.schemaVersion === 2 && isCurrent341AdmissionBuilder(manifest.preparationQualification?.builder)) {
    const input = captureExactInputs(root, manifest.applicationSnapshotCommit);
    const expected = { baseCommit: input.commit, sourceTree: input.tree,
      qualification: 'CLEAN_COMMITTED_SOURCE', sourceDigest: input.digest };
    if (sha256Canonical(manifest.applicationSnapshot) !== sha256Canonical(expected))
      throw new TypeError('frozen current341 application snapshot mismatch');
    return { checkout: root, applicationSnapshotCommit: input.commit, productBytesCompatible: true, clean: true };
  }
  const files = manifest.applicationSnapshot.overlayFiles;
  for (const [name, expected] of Object.entries(files)) {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || sha256Bytes(fs.readFileSync(file)) !== expected) throw new TypeError('frozen overlay incompatible');
  }
  if (sha256Canonical({ baseCommit: manifest.applicationSnapshotCommit, overlayFiles: files }) !== manifest.applicationSnapshot.overlayDigest) throw new TypeError('frozen overlay digest mismatch');
  return { checkout: root, applicationSnapshotCommit: manifest.applicationSnapshotCommit, productBytesCompatible: true, clean: true };
}
