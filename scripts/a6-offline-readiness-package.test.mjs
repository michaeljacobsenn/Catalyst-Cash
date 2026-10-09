import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
const testFixture = process.env.OPTION_B_RUN_R4_TEST_FIXTURE === '1';
const a6Module = testFixture ? './disposable-a6-offline-readiness-package.mjs' : './a6-offline-readiness-package.mjs';
const extensionModule = testFixture ? './disposable-acquisition-approved-extension.mjs' : './acquisition-approved-extension.mjs';
const { buildInactiveStandingCandidate, buildWorkerDeploymentInputs, buildClientDeviceInputs,
  buildA6OfflineDocuments, validateA6AuthorityStorageMigration,
  writeA6OfflinePackage } = await import(a6Module);
import { validateStandingMandate } from './catalog-standing-policy.mjs';
import { sha256Canonical, sha256Bytes } from './catalog-maintenance-adapter-contracts.mjs';
const { APPROVED_ACQUISITION_LEDGER } = await import(extensionModule);

const hash = 'a'.repeat(64);
const requirement = { authorityMode: 'STANDING_MANDATE', surfaceId: 'SYNTHETIC_BASELINE',
  maintenanceClass: 'ASSET', maintainedValueHash: hash, gateContractHash: hash, standingArtifactHash: hash };
const bindings = { sourceAuthority: { registry: hash }, parsers: { pins: hash }, rollback: { selector: hash } };
const candidate = extra => buildInactiveStandingCandidate({ requirements: [requirement], inputBindings: bindings,
  destinations: ['LOCAL_SUPERVISED_PILOT_ADMISSION'], ...extra });

describe('A6 offline input producer', () => {
  it('uses the accepted A1 inactive candidate schema without an owner event', () => {
    const value = candidate();
    expect(validateStandingMandate(value)).toBe(sha256Canonical(value));
    expect(value).toMatchObject({ status: 'INACTIVE', sourceAuthorityHash: sha256Canonical(bindings.sourceAuthority),
      parserSetHash: sha256Canonical(bindings.parsers), rollbackPolicyHash: sha256Canonical(bindings.rollback),
      permittedTransformations: ['UNCHANGED_BASELINE_EVALUATION'], limits: { paidExecutionCents: 0 } });
    expect(value).not.toHaveProperty('signature');
    expect(value).not.toHaveProperty('ownerId');
  });
  it('deduplicates matching assertions but refuses inconsistent baseline bindings', () => {
    expect(candidate({ requirements: [requirement, requirement] }).baselines).toHaveLength(1);
    expect(() => candidate({ requirements: [requirement, { ...requirement, maintainedValueHash: 'b'.repeat(64) }] }))
      .toThrow('baseline disagreement');
  });
  it('cannot replace exact baselines with unbound machine requirements', () => {
    expect(() => candidate({ requirements: [{ ...requirement, authorityMode: 'MACHINE' }] })).toThrow('BASELINES');
  });
  it('derives exact Worker/D1 inputs while retaining every remote observation as unknown', () => {
    const value = buildWorkerDeploymentInputs();
    expect(value.target).toMatchObject({ worker: 'catalystcash-api', customDomain: 'api.catalystcash.app', workersDev: true,
      database: { name: 'catalyst-cash-db', id: '624abdaa-25bd-432a-a12b-39e2dbd7530e' }, declaredCrons: ['0 4 * * *', '17 * * * *', '30 13 * * *', '30 14 * * *'] });
    expect(value).toMatchObject({ authorized: false, deployment: 'NOT_PERFORMED', remoteMigrations: 'NOT_OBSERVED',
      remoteTriggers: 'NOT_OBSERVED', signingReadiness: 'NOT_OBSERVED', alertDelivery: 'NOT_OBSERVED', incidentDestination: null });
    const migrations = fs.readdirSync('worker/migrations').filter(name => /^\d{4}_.+\.sql$/.test(name)).sort()
      .map(name => 'worker/migrations/' + name);
    expect(Object.keys(value.inputBindings).sort()).toEqual([
      'scripts/a6-authority-issuance.mjs',
      'scripts/a6-authority-cli.mjs',
      'scripts/a6-authority-revocation-floor.mjs',
      'scripts/runtime-patches/bounded-executable/revocation-floor.mjs',
      'shared/a6AuthorityRevocation.js',
      'shared/a6BoundedPilotAuthority.js',
      'shared/catalogEnvelopeSignature.js',
      'shared/catalogSigningKeys.js',
      'worker/src/index.js',
      'worker/src/lib/aiQuota.js',
      'worker/src/lib/catalogSigningReadiness.js',
      'worker/src/lib/runtimeConfig.js',
      'worker/src/routes/catalogControlA6Authority.js',
      'worker/src/routes/catalogControlA6AuthorityControl.js',
      'worker/src/routes/catalogControlA6AuthorityReadiness.js',
      'worker/src/routes/catalogControlAlerts.js',
      'worker/src/routes/catalogControlReadiness.js',
      'worker/src/routes/catalogControlRoutes.js',
      'worker/src/routes/catalogControlScheduled.js',
      'worker/src/routes/catalogControlSchema.js',
      'worker/src/routes/catalogControlSecurity.js',
      'worker/wrangler.toml',
      ...migrations,
    ].sort());
    expect(value.credentialOwnership).toMatchObject({ secretValuesIncluded: false, credentialFilesRead: false });
    expect(value).toMatchObject({ executionCommandsPrepared: true, authorityIssuance: {
      status: 'CODE_PREPARED_NOT_DEPLOYED', productionOrigin: 'https://api.catalystcash.app',
      roleCeremony: ['core', 'review', 'judge', 'assemble', 'issue'], retries: 0, redirects: 0, timeoutMs: 8000 },
    authorityControl: { status: 'CODE_PREPARED_NOT_DEPLOYED',
      distinctCredentialBinding: 'CATALOG_A6_AUTHORITY_CONTROL_TOKEN',
      actions: ['REVOKE', 'SUPERSEDE'], credentialsIncluded: false } });
  });
  it('requires the exact A6 authority lifecycle/control migration columns', () => {
    const migration = fs.readFileSync('worker/migrations/0032_a6_authority_controls.sql', 'utf8');
    expect(validateA6AuthorityStorageMigration(migration)).toBe(true);
    expect(() => validateA6AuthorityStorageMigration(
      migration.replace('signed_successor_authority_json TEXT', 'successor_payload TEXT'),
    )).toThrow('invalid A6 authority storage migration');
    expect(() => validateA6AuthorityStorageMigration('')).toThrow('invalid A6 authority storage migration');
  });
  it('does not invent native device, OS, signing, installation or web delivery evidence', () => {
    const value = buildClientDeviceInputs({ applicationSnapshotCommit: '1'.repeat(40) });
    expect(value.native).toMatchObject({ bundleId: 'com.jacobsen.portfoliopro', version: '2.1.7', build: 83,
      minimumIos: '15.0', device: null, installedOs: null, signedBuildHash: null, installAuthorized: false,
      physicalDeviceAcceptance: 'NOT_OBSERVED' });
    expect(value.web).toMatchObject({ artifactSetHash: null, deployedDelivery: 'NOT_OBSERVED' });
  });
  it('refuses protected, existing or source-overlapping output before input verification', async () => {
    for (const output of [process.cwd(), '/Users/michaeljacobsen/Library/LaunchAgents/new-a6-package',
      '/Users/michaeljacobsen/.config/catalystcash/new-a6-package']) {
      await expect(writeA6OfflinePackage({ output })).rejects.toThrow('unprotected QA output');
    }
  });
  it('refuses ambiguous Worker metadata rather than inferring a deployment target', () => {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'a6-worker-input-test-'));
    try {
      fs.mkdirSync(path.join(root, 'worker'));
      fs.writeFileSync(path.join(root, 'worker/wrangler.toml'), '[[d1_databases]]\nbinding="DB"\n[[d1_databases]]\nbinding="OTHER"\n');
      expect(() => buildWorkerDeploymentInputs({ root })).toThrow('ambiguous');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});

const hasFixtures = Boolean(process.env.OPTION_B_CANDIDATE_ROOT && process.env.OPTION_B_PRIOR_RUNTIME
  && process.env.OPTION_B_FROZEN_APP && process.env.OPTION_B_FULL_PLIST);
describe.skipIf(!hasFixtures)('exact inactive A6 document package', () => {
  let documents, before;
  beforeAll(async () => {
    before = fs.readFileSync(APPROVED_ACQUISITION_LEDGER);
    documents = await buildA6OfflineDocuments({ repository: process.cwd(), candidateRoot: process.env.OPTION_B_CANDIDATE_ROOT,
      priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, frozenApp: process.env.OPTION_B_FROZEN_APP,
      fullPlist: process.env.OPTION_B_FULL_PLIST,
      selectionStage: '/private/tmp/a6-test-selection-stage', webBuild: process.env.A6_WEB_BUILD });
  }, 120000);
  it('binds all 17 standing surfaces from the real accepted producer without adopting any', () => {
    const value = documents['inactive-standing-mandate.json'];
    expect(value.baselines).toHaveLength(17);
    expect(value.baselines.some(row => row.surfaceId === 'ISSUER_CARD_PICKER')).toBe(true);
    expect(documents['standing-mandate-bindings.json'].mandateHash).toBe(validateStandingMandate(value));
    expect(documents['standing-mandate-bindings.json'].ownerAdoption).toBe('NONE');
  });
  it('preserves ten exact debt rows with current claim bindings and all five excluded debts', () => {
    const value = documents['source-fact-decisions.json'];
    expect(value.sourceDecisions).toHaveLength(10);
    expect(value.sourceDecisions.every(row => row.evidenceStatus === 'EVIDENCE_DEBT' && row.factAdoption === 'NONE' && row.sourceAdoption === 'NONE')).toBe(true);
    expect(value.sourceDecisions.filter(row => row.readiness === 'EXACT_BINDING_RECONCILIATION_REQUIRED')).toHaveLength(0);
    expect(value.sourceDecisions.filter(row => row.readiness === 'FRESH_PROOF_REQUIRED')).toHaveLength(10);
    expect(value).toMatchObject({ adopted: false, excludedDebtRecords: ['BBC', 'BBP', 'GRAPHITE', 'PRIME', 'UPGRADE'], d3: false });
  });
  it('spends zero starts, preserves 429 prefix plus successors and keeps the pilot separate from Choice A', () => {
    const value = documents['readiness-manifest.json'];
    expect(value.ledger).toMatchObject({ starts: 431, preservedSuccessors: 2, startsSpent: 0, remainingStarts: 169,
      remainingAfterCandidateMaximum: 119, choiceA: { aggregateCeiling: 140, minimumReserve: 31, deferred: true } });
    expect(value.ledger.hash).toBe(sha256Bytes(before));
    expect(fs.readFileSync(APPROVED_ACQUISITION_LEDGER)).toEqual(before);
    expect(value).toMatchObject({ operationallyReady: false, independentlyAccepted: false, startsAuthorized: 0,
      authorityIssued: false, signed: false, installed: false, deployed: false, activated: false, observations: false, receipts: false });
  });
  it('hash-closes exact request files but never treats them as operational permission', () => {
    const ready = documents['readiness-manifest.json'];
    for (const [name, expected] of Object.entries(ready.generatedDocumentHashes)) {
      expect(sha256Bytes(Buffer.from(JSON.stringify(documents[name], null, 2) + '\n'))).toBe(expected);
    }
    expect(documents['cutover-request.json'].expectedCurrentHash).toBe(null);
    expect(documents['request-constraints.json']).toMatchObject({ authorized: false, operationalRequestsExecuted: false });
    expect(ready.hostedCi).toBe('DEFERRED_BILLING_BLOCKER_NOT_PASSED');
  });
});
