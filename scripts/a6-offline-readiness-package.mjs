#!/usr/bin/env node
// Offline preparation only. Candidate hashes and request files confer no authority.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { sha256Bytes, sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { validateStandingMandate, STANDING_POLICY_ID } from './catalog-standing-policy.mjs';
import { buildNonExternalMaintenanceContract } from './catalog-non-external-maintenance.mjs';
import { buildNonExternalMaintenanceTargetSet, describeNonExternalMaintenanceProofRequirements } from './catalog-non-external-maintenance-proof.mjs';
import { BINDING, REPOSITORY, readRegular, canonicalDirectory, verifyInstallationInputs } from './option-b-installation-contract.mjs';
import { verifyFrozenPilotApplication } from './frozen-pilot-application.mjs';
import { buildRewardsEvidenceTargets } from './catalog-rewards-evidence-audit.mjs';

const json = value => JSON.stringify(value, null, 2) + '\n';
const LEDGER_PREFIX_HASH = '7595f1ca65b4f5dbbc4b2576e4810d4e0146f2b634264f5e70f1471efcf87525';
const SOURCE_GROUPS_HASH = 'cb78c2200f0d6c3721f6688d36120eee2d4ed10c57d6e0a9950fe6b5a584e205';
const RECORD_ASSERTIONS_HASH = 'f46fe6a01b9e6e1e27aed6f33ba71855498d4d7797a9778e15cc62e11ace9938';
function fail(reason) { throw new TypeError('A6 offline readiness: ' + reason); }
function bindingFiles(root, names) {
  return Object.fromEntries([...names].sort().map(name => [name, sha256Bytes(readRegular(path.join(root, name)))]));
}
function uniqueMatch(text, expression, label) {
  const matches = [...text.matchAll(expression)];
  if (matches.length !== 1) fail('ambiguous or missing source metadata: ' + label);
  return matches[0][1];
}
function consistentMetadata(text, field) {
  const values = [...new Set([...text.matchAll(new RegExp('\\b' + field + ' = ([^;]+);', 'g'))].map(match => match[1]))];
  if (values.length !== 1) fail('inconsistent native metadata: ' + field);
  return values[0];
}

export function validateA6AuthorityStorageMigration(text) {
  const required = [
    'CREATE TABLE IF NOT EXISTS a6_authority_issuances',
    'lifecycle_id TEXT NOT NULL', 'authority_epoch INTEGER NOT NULL',
    'supersedes_unsigned_authority_hash TEXT', 'unsigned_authority_hash TEXT NOT NULL',
    'signed_authority_json TEXT NOT NULL', 'PRIMARY KEY (lifecycle_id, authority_epoch)',
    'CREATE TABLE IF NOT EXISTS a6_authority_controls', 'sequence INTEGER NOT NULL',
    'action TEXT NOT NULL', 'successor_unsigned_authority_hash TEXT',
    'previous_control_hash TEXT', 'unsigned_control_hash TEXT NOT NULL',
    'signed_control_json TEXT NOT NULL', 'signed_successor_authority_json TEXT',
    'PRIMARY KEY (lifecycle_id, sequence)',
  ];
  if (typeof text !== 'string' || required.some(fragment => !text.includes(fragment))) {
    fail('invalid A6 authority storage migration');
  }
  return true;
}

export function buildInactiveStandingCandidate({ requirements, inputBindings, destinations }) {
  const baselines = new Map();
  for (const row of requirements.filter(row => row.authorityMode === 'STANDING_MANDATE')) {
    const baseline = { surfaceId: row.surfaceId, maintenanceClass: row.maintenanceClass,
      maintainedValueHash: row.maintainedValueHash, gateContractHash: row.gateContractHash,
      artifactHash: row.standingArtifactHash };
    if (baselines.has(row.surfaceId) && sha256Canonical(baselines.get(row.surfaceId)) !== sha256Canonical(baseline)) {
      fail('standing baseline disagreement: ' + row.surfaceId);
    }
    baselines.set(row.surfaceId, baseline);
  }
  const candidate = { schemaVersion: 1, type: 'catalog-standing-maintenance-mandate', version: 1,
    status: 'INACTIVE', policyId: STANDING_POLICY_ID,
    baselines: [...baselines.values()].sort((left, right) => left.surfaceId.localeCompare(right.surfaceId)),
    sourceAuthorityHash: sha256Canonical(inputBindings.sourceAuthority),
    parserSetHash: sha256Canonical(inputBindings.parsers),
    destinations: [...new Set(destinations)].sort(),
    limits: { requestsPerRun: 40, requestsPerDay: 200, requestsPerMonth: 6000,
      concurrency: 2, hostIntervalMs: 2000, requestTimeoutMs: 15000, sourceDeadlineMs: 45000,
      retries: 3, paidExecutionCents: 0 },
    rollbackPolicyHash: sha256Canonical(inputBindings.rollback),
    permittedTransformations: ['UNCHANGED_BASELINE_EVALUATION'] };
  validateStandingMandate(candidate);
  return candidate;
}

export function buildWorkerDeploymentInputs({ root = REPOSITORY } = {}) {
  const text = readRegular(path.join(root, 'worker/wrangler.toml')).toString('utf8');
  const d1 = uniqueMatch(text, /\[\[d1_databases\]\]([\s\S]*?)(?=\n\[|$)/g, 'D1 block');
  const variable = (source, name) => uniqueMatch(source, new RegExp('^' + name + ' = "([^"\\n]+)"$', 'gm'), name);
  const migrations = fs.readdirSync(path.join(root, 'worker/migrations')).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
  for (const required of ['0029_catalog_control_heartbeats.sql', '0030_catalog_control_heartbeat_v5.sql',
    '0031_catalog_control_currentness.sql', '0032_a6_authority_controls.sql']) {
    if (!migrations.includes(required)) fail('missing monitor migration: ' + required);
  }
  validateA6AuthorityStorageMigration(readRegular(path.join(root,
    'worker/migrations/0032_a6_authority_controls.sql')).toString('utf8'));
  const sentinels = Object.fromEntries([...text.matchAll(/^(CATALOG_(?:CONTROL_[A-Z_]+|PUBLIC_SOURCE_CANONICAL_HASH)) = "([^"\n]+)"$/gm)]
    .map(match => [match[1], match[2]]));
  return { schemaVersion: 1, type: 'inactive-worker-d1-deployment-inputs', status: 'INACTIVE', authorized: false,
    evidenceClass: 'SOURCE_CONTRACT_INPUTS_ONLY',
    target: { worker: variable(text, 'name'), customDomain: uniqueMatch(text, /^pattern = "([^"\n]+)"$/gm, 'custom domain'),
      workersDev: uniqueMatch(text, /^workers_dev = (true|false)$/gm, 'workers_dev') === 'true',
      database: { binding: variable(d1, 'binding'), name: variable(d1, 'database_name'), id: variable(d1, 'database_id'), migrationsDirectory: variable(d1, 'migrations_dir') },
      declaredCrons: JSON.parse(uniqueMatch(text, /^crons = (\[[^\n]+\])$/gm, 'crons')) },
    inputBindings: bindingFiles(root, ['worker/wrangler.toml', 'worker/src/index.js',
      'worker/src/routes/catalogControlRoutes.js', 'worker/src/routes/catalogControlScheduled.js',
      'worker/src/routes/catalogControlAlerts.js', 'worker/src/routes/catalogControlSecurity.js',
      'worker/src/routes/catalogControlA6Authority.js', 'worker/src/routes/catalogControlA6AuthorityControl.js',
      'worker/src/routes/catalogControlA6AuthorityReadiness.js',
      'worker/src/routes/catalogControlReadiness.js',
      'worker/src/routes/catalogControlSchema.js', 'worker/src/lib/catalogSigningReadiness.js',
      'worker/src/lib/runtimeConfig.js', 'worker/src/lib/aiQuota.js',
      'shared/a6BoundedPilotAuthority.js', 'shared/a6AuthorityRevocation.js',
      'shared/catalogEnvelopeSignature.js', 'shared/catalogSigningKeys.js',
      'scripts/a6-authority-issuance.mjs', 'scripts/a6-authority-cli.mjs',
      'scripts/a6-authority-revocation-floor.mjs',
      'scripts/runtime-patches/bounded-executable/revocation-floor.mjs',
      ...migrations.map(name => 'worker/migrations/' + name)]),
    configuredReleaseSentinels: sentinels,
    deployment: 'NOT_PERFORMED', remoteMigrations: 'NOT_OBSERVED', remoteTriggers: 'NOT_OBSERVED',
    signingReadiness: 'NOT_OBSERVED', alertDelivery: 'NOT_OBSERVED', incidentDestination: null,
    credentialOwnership: { releaseOperator: null, deploymentOperator: null, signerOperator: null,
      secretValuesIncluded: false, credentialFilesRead: false },
    prerequisites: ['exact current governed release and verified release-bundle writer',
      'separate Worker/D1 deployment approval and operator', 'named incident destination without webhook secret',
      'separate protected A6 bearer binding and exact issuance policy',
      'role-separated reviewer then judge ceremony against the verified candidate runtime',
      'authenticated signer readiness and exact remote migration/trigger/status observations'],
    authorityIssuance: { status: 'CODE_PREPARED_NOT_DEPLOYED', endpoint: '/api/admin/catalog-control/a6-authority',
      credentialBinding: 'CATALOG_A6_AUTHORITY_TOKEN', policyBinding: 'CATALOG_A6_ISSUANCE_POLICY_JSON',
      roleCeremony: ['core', 'review', 'judge', 'assemble', 'issue'],
      productionOrigin: 'https://api.catalystcash.app', retries: 0, redirects: 0, timeoutMs: 8000 },
    authorityControl: { status: 'CODE_PREPARED_NOT_DEPLOYED', endpoint: '/api/admin/catalog-control/a6-authority-control',
      distinctCredentialBinding: 'CATALOG_A6_AUTHORITY_CONTROL_TOKEN', actions: ['REVOKE', 'SUPERSEDE'],
      ceremony: ['successor-core', 'review', 'judge', 'assemble', 'control', 'issue-control', 'apply'],
      protectedFloor: '<policy.stateRoot>/a6-authority-revocations',
      semantics: 'ROOT_SIGNED_APPEND_ONLY_MONOTONIC; SUPERSEDE_ATOMIC_WITH_SUCCESSOR; REVOKE_TERMINAL',
      localAnchorLimit: 'SAME_UID_WHOLE_ROOT_DELETION_OR_ROLLBACK_REQUIRES_EXTERNAL_ROOT_OR_HARDWARE_OR_ONLINE_ANCHOR',
      credentialsIncluded: false, retries: 0, redirects: 0, timeoutMs: 8000 },
    authorityStorageReadiness: { status: 'NOT_OBSERVED', migration: '0032_a6_authority_controls.sql',
      optionalUntilA6Deployment: true,
      tables: { a6_authority_issuances: ['lifecycle_id', 'authority_epoch', 'authority_id',
        'supersedes_authority_id', 'supersedes_unsigned_authority_hash', 'unsigned_authority_hash',
        'signed_authority_json', 'created_at'],
      a6_authority_controls: ['lifecycle_id', 'sequence', 'control_id', 'action', 'authority_id',
        'authority_epoch', 'unsigned_authority_hash', 'successor_authority_id', 'successor_authority_epoch',
        'successor_unsigned_authority_hash', 'previous_control_hash', 'unsigned_control_hash',
        'signed_control_json', 'signed_successor_authority_json', 'created_at'] } },
    executionCommandsPrepared: true };
}

export function buildClientDeviceInputs({ root = REPOSITORY, applicationSnapshotCommit, webBuild } = {}) {
  const project = 'ios/App/App.xcodeproj/project.pbxproj';
  const text = readRegular(path.join(root, project)).toString('utf8');
  const native = { bundleId: consistentMetadata(text, 'PRODUCT_BUNDLE_IDENTIFIER'),
    version: consistentMetadata(text, 'MARKETING_VERSION'), build: Number(consistentMetadata(text, 'CURRENT_PROJECT_VERSION')),
    minimumIos: consistentMetadata(text, 'IPHONEOS_DEPLOYMENT_TARGET'), device: null, installedOs: null,
    signedBuildHash: null, installAuthorized: false, physicalDeviceAcceptance: 'NOT_OBSERVED' };
  const buildFiles = {};
  function walk(directory, prefix = '') {
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name), relative = prefix + name, stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) fail('symlinked web build');
      if (stat.isDirectory()) walk(file, relative + '/');
      else if (stat.isFile()) buildFiles[relative] = sha256Bytes(readRegular(file));
      else fail('unsafe web build entry');
    }
  }
  if (webBuild) { walk(canonicalDirectory(webBuild)); if (!buildFiles['index.html']) fail('web build has no index'); }
  return { schemaVersion: 1, type: 'inactive-client-device-qualification', status: 'INACTIVE', authorized: false,
    applicationSnapshotCommit, native, sourceBindings: bindingFiles(root, [project, 'package.json', 'package-lock.json']),
    web: { buildDirectory: webBuild || null, buildFiles, artifactSetHash: webBuild ? sha256Canonical(buildFiles) : null,
      evidenceClass: webBuild ? 'LOCAL_BUILD_ONLY_NOT_DELIVERY' : 'BUILD_NOT_PREPARED',
      deployedDelivery: 'NOT_OBSERVED', browserAcceptance: 'NOT_OBSERVED' },
    compatibility: ['known-good descriptive data and art retained only where policy permits',
      'expired monetary eligibility withheld before decision use after offline/sleep/resume',
      'signed exact-snapshot currentness, monotonic floor and atomic rollback required',
      'mounted replacement preserves leased object URLs and avoids fallback flicker'],
    deviceCases: ['exact signed build and named iPhone/OS', 'cold launch and warm remount',
      'offline and foreground after expiry', 'signed OTA apply and rollback', 'image replacement and retained art',
      'unavailable reward/comparison UI without personal-data deletion'],
    execution: 'NOT_PERFORMED', prerequisites: ['independently accepted local package',
      'exact signed build, named device/OS and separate device-install/test authority', 'actual delivered-client compatibility observations'] };
}

export async function buildA6OfflineDocuments(options) {
  const root = options.repository || REPOSITORY;
  const verified = await verifyInstallationInputs(options);
  const manifest = verified.manifest;
  const frozenApplication = verifyFrozenPilotApplication({ checkout: options.frozenApp, manifest, implementation: root });
  if (sha256Canonical(manifest.sourceGroups) !== SOURCE_GROUPS_HASH || sha256Canonical(manifest.selectedRecords) !== RECORD_ASSERTIONS_HASH) fail('source/fact membership changed');
  const ledgerBytes = readRegular(manifest.accounting.ledgerPath);
  const lines = ledgerBytes.toString('utf8').split('\n');
  if (lines.pop() !== '' || lines.length !== 431 || sha256Bytes(Buffer.from(lines.slice(0, 429).join('\n') + '\n')) !== LEDGER_PREFIX_HASH) fail('431-row ledger/prefix drift');
  const policy = JSON.parse(readRegular(path.join(root, 'catalog/non-external-maintenance-policies.json')));
  const contract = buildNonExternalMaintenanceContract({ root, policy });
  if (contract.errors.length) fail('maintenance contract invalid');
  const targets = buildNonExternalMaintenanceTargetSet({ root, policyContract: contract, policy });
  const requirements = describeNonExternalMaintenanceProofRequirements(targets);
  const inputBindings = {
    sourceAuthority: bindingFiles(root, ['catalog/maintenance-surface-registry.json', 'catalog/surface-contract.json', 'catalog/non-external-maintenance-policies.json']),
    parsers: bindingFiles(root, ['catalog/typed-record-adapter-pins.json', 'scripts/catalog-rewards-evidence-audit.mjs',
      'scripts/catalog-rewards-evidence-security.mjs', 'scripts/catalog-typed-record-adapters.mjs',
      'scripts/rewards-native-extract-preparation.mjs', 'scripts/runtime-patches/base-runtime.json.gz']),
    rollback: bindingFiles(root, ['scripts/option-b-protected-selection.mjs', 'scripts/option-b-installation-contract.mjs',
      'shared/recordCurrentnessRuntime.js', 'src/modules/ota/releaseAdmission.js']) };
  const candidate = buildInactiveStandingCandidate({ requirements, inputBindings, destinations: [manifest.deliveryTarget] });
  const currentTargets = new Map(buildRewardsEvidenceTargets(JSON.parse(readRegular(path.join(root, 'public/data/catalog.json')))).map(row => [row.cardName, row]));
  const sourceDecisions = manifest.selectedRecords.map(row => ({ recordId: row.recordId, sourceUrl: row.sourceUrl,
    recordValueHash: row.recordValueHash, rowFactHash: row.rowFactHash, sourcePolicyHash: row.sourcePolicyHash,
    retainedClaimSetHash: row.claimSetHash, currentClaimSetHash: currentTargets.get(row.cardName).claimSetHash,
    evidenceStatus: 'EVIDENCE_DEBT', sourceAdoption: 'NONE', factAdoption: 'NONE', observationsPerformed: false,
    readiness: row.claimSetHash === currentTargets.get(row.cardName).claimSetHash ? 'FRESH_PROOF_REQUIRED' : 'EXACT_BINDING_RECONCILIATION_REQUIRED' }));
  const selectionRoot = path.join(os.homedir(), '.config/catalystcash/catalog-control-v19-identities/bounded-selection');
  const authorityFile = path.join(path.dirname(selectionRoot), 'bounded-pilot-authorization.json');
  const stageRequest = { output: options.selectionStage, candidateRoot: options.candidateRoot,
    manifestFile: path.join(root, 'catalog/option-b-pilot-manifest.json'), frozenApp: options.frozenApp,
    priorRuntime: options.priorRuntime, fullPlist: options.fullPlist };
  const documents = {
    'inactive-standing-mandate.json': candidate,
    'standing-mandate-bindings.json': { schemaVersion: 1, status: 'INACTIVE', ownerAdoption: 'NONE',
      mandateHash: validateStandingMandate(candidate), inputBindings,
      policyContractHash: contract.contractHash, targetSetHash: targets.targetSetHash,
      scope: 'UNCHANGED_BASELINE_EVALUATION_ONLY; not a source/fact acquisition or publication grant',
      destinationStatus: 'LOCAL_SUPERVISED_PILOT_ADMISSION_ONLY; production destinations unresolved',
      numericalLimits: 'INACTIVE_CANDIDATE_METADATA_NOT_EXECUTION_AUTHORITY' },
    'source-fact-decisions.json': { schemaVersion: 1, status: 'BLOCKED', adopted: false, sourceDecisions,
      excludedDebtRecords: ['BBC', 'BBP', 'GRAPHITE', 'PRIME', 'UPGRADE'], excludedDebtStatus: 'EVIDENCE_DEBT', d3: false },
    'worker-d1-inputs.json': buildWorkerDeploymentInputs({ root }),
    'client-device-inputs.json': buildClientDeviceInputs({ root, applicationSnapshotCommit: manifest.applicationSnapshotCommit, webBuild: options.webBuild }),
    'stage-request.json': stageRequest,
    'cutover-request.json': { root: selectionRoot, stageDirectory: options.selectionStage, authorityFile, expectedCurrentHash: null },
    'rollback-request.json': { root: selectionRoot, authorityFile },
    'request-constraints.json': { status: 'BLOCKED', authorized: false, operationalRequestsExecuted: false,
      stageScope: 'INACTIVE_QA_ARTIFACT_ONLY', cutoverAndRollbackScope: 'PREPARED_INPUTS_ONLY_NOT_AUTHORITY',
      cutoverCas: 'null requires absent current pointer; any changed pointer requires new exact request/approval',
      rollback: 'restore only recorded prior selection pointer; never restore ledger/evidence/credentials',
      sourceBindingBlockers: sourceDecisions.filter(row => row.readiness === 'EXACT_BINDING_RECONCILIATION_REQUIRED').map(row => row.recordId) },
  };
  documents['readiness-manifest.json'] = { schemaVersion: 1, type: 'inactive-a6-offline-readiness-package',
    status: 'INACTIVE', operationallyReady: false, independentlyAccepted: false, binding: BINDING,
    frozenApplication, candidate: verified.candidate, prior: verified.prior,
    ledger: { ...verified.ledger, hash: sha256Bytes(ledgerBytes), prefix429Hash: LEDGER_PREFIX_HASH,
      preservedSuccessors: 2, startsSpent: 0, remainingAfterCandidateMaximum: 119,
      choiceA: { discoveryCeiling: 40, executionCeiling: 100, aggregateCeiling: 140, minimumReserve: 31,
        finalObservationNominal: 4, finalObservationMaximum: 20, deferred: true }, pilotAllocation: 'UNALLOCATED_CANDIDATE_METADATA_ONLY' },
    sourceGroupsHash: SOURCE_GROUPS_HASH, recordAssertionsHash: RECORD_ASSERTIONS_HASH,
    sourceFactDecisionHash: sha256Canonical(documents['source-fact-decisions.json']),
    mandateHash: validateStandingMandate(candidate), sourceBindings: verified.dependencies,
    preparationProducer: bindingFiles(root, ['scripts/a6-offline-readiness-package.mjs',
      'scripts/a6-authority-issuance.mjs', 'scripts/a6-authority-cli.mjs',
      'scripts/a6-authority-revocation-floor.mjs', 'scripts/option-b-protected-selection.mjs',
      'scripts/runtime-patches/bounded-executable/campaign.mjs',
      'scripts/runtime-patches/bounded-executable/revocation-floor.mjs',
      'shared/a6BoundedPilotAuthority.js', 'shared/a6AuthorityRevocation.js',
      'worker/src/routes/catalogControlA6Authority.js',
      'worker/src/routes/catalogControlA6AuthorityControl.js',
      'worker/src/routes/catalogControlA6AuthorityReadiness.js']),
    generatedDocumentHashes: Object.fromEntries(Object.entries(documents).map(([name, value]) => [name, sha256Bytes(Buffer.from(json(value)))])),
    localPreparation: 'NOT_INDEPENDENTLY_ACCEPTED_UNTIL_SEPARATE_STABLE_BYTE_REVIEW',
    hostedCi: 'DEFERRED_BILLING_BLOCKER_NOT_PASSED', finalCaptures: 'DEFERRED_NEAR_ACTUAL_USE',
    startsAuthorized: 0, authorityIssued: false, signed: false, installed: false, deployed: false, scheduled: false,
    activated: false, observations: false, receipts: false, notifications: false,
    timing: ['complete offline inputs and independent qualification first',
      'resolve exact semantic/source/fact decisions before final acquisition',
      'confirm Actions capacity and exact protected role/release/signer prerequisites near use',
      'fresh captures then short-lived reviewer/judge/compiler windows, only under new operational grant',
      'supervised pilot, exact consumer/device proof, then separately authorized unattended activation',
      'seven real scheduled cycles after activation, then thirty elapsed-day follow-up; no clock started'] };
  if (!readRegular(manifest.accounting.ledgerPath).equals(ledgerBytes)) fail('ledger changed during preparation');
  return documents;
}

export async function writeA6OfflinePackage(options) {
  const output = path.resolve(options.output);
  if (fs.existsSync(output) || ['Library', '.config', '.codex', 'Prompts', '.roo'].some(part => output.split(path.sep).includes(part))
    || output.startsWith(REPOSITORY + path.sep) || output === REPOSITORY) fail('new unprotected QA output required');
  const parent = canonicalDirectory(path.dirname(output));
  for (const input of [options.candidateRoot, options.priorRuntime, options.frozenApp, options.webBuild].filter(Boolean)) {
    const root = canonicalDirectory(input);
    if (output === root || output.startsWith(root + path.sep) || root.startsWith(output + path.sep)) fail('output overlaps input');
  }
  if (path.dirname(path.resolve(options.selectionStage)) !== parent || path.resolve(options.selectionStage) === output) fail('separate sibling inactive selection stage required');
  const documents = await buildA6OfflineDocuments(options);
  fs.mkdirSync(output, { mode: 0o700 });
  for (const [name, value] of Object.entries(documents)) fs.writeFileSync(path.join(output, name), json(value), { flag: 'wx', mode: 0o600 });
  return { output, files: Object.keys(documents), mandateHash: documents['readiness-manifest.json'].mandateHash,
    readinessManifestHash: sha256Bytes(Buffer.from(json(documents['readiness-manifest.json']))), operationallyReady: false };
}

/** Rebuild exact inactive documents from current inputs. Hashes are integrity, not owner adoption. */
export async function verifyA6OfflinePackage(output) {
  output = canonicalDirectory(output);
  const stage = JSON.parse(readRegular(path.join(output, 'stage-request.json')));
  const client = JSON.parse(readRegular(path.join(output, 'client-device-inputs.json')));
  const options = { repository: REPOSITORY, candidateRoot: stage.candidateRoot, priorRuntime: stage.priorRuntime,
    fullPlist: stage.fullPlist, frozenApp: stage.frozenApp, selectionStage: stage.output, webBuild: client.web.buildDirectory };
  const documents = await buildA6OfflineDocuments(options);
  if (JSON.stringify(fs.readdirSync(output).sort()) !== JSON.stringify(Object.keys(documents).sort())) fail('package artifact set drifted');
  for (const [name, value] of Object.entries(documents)) {
    if (!readRegular(path.join(output, name)).equals(Buffer.from(json(value)))) fail('package input or artifact drifted: ' + name);
  }
  return { status: 'INACTIVE', operationallyReady: false, artifactCount: Object.keys(documents).length,
    mandateHash: documents['readiness-manifest.json'].mandateHash,
    readinessManifestHash: sha256Bytes(Buffer.from(json(documents['readiness-manifest.json']))) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), options = {};
  if (args[0] === '--verify' && args.length === 2) {
    console.log(json(await verifyA6OfflinePackage(args[1])));
    process.exit(0);
  }
  const names = { '--candidate': 'candidateRoot', '--prior-runtime': 'priorRuntime', '--full-plist': 'fullPlist',
    '--frozen-app': 'frozenApp', '--selection-stage': 'selectionStage', '--web-build': 'webBuild', '--output': 'output' };
  if (args.length % 2) fail('flag/value pairs required');
  for (let index = 0; index < args.length; index += 2) {
    if (!names[args[index]] || options[names[args[index]]]) fail('unsupported or duplicate flag');
    options[names[args[index]]] = path.resolve(args[index + 1]);
  }
  for (const name of ['candidateRoot', 'priorRuntime', 'fullPlist', 'frozenApp', 'selectionStage', 'output']) if (!options[name]) fail('missing ' + name);
  console.log(json(await writeA6OfflinePackage(options)));
}
