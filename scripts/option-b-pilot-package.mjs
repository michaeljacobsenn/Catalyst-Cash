#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { acquisitionState } from "./acquisition-grant-ledger.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildTypedRecordAdapterAudit, buildTypedRecordProofPolicy } from "./catalog-typed-record-adapters.mjs";
import { loadAcceptedNativeRewardsExtractor } from "./rewards-native-extract-preparation.mjs";
import { decodeEvidenceBody } from "./catalog-rewards-evidence-security.mjs";
import { canonicalRewardsRecordParts } from "../shared/rewardsRecordIdentity.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_MANIFEST = path.join(ROOT, "catalog/option-b-pilot-manifest.json");
const CENSUS_PATH = path.join(path.dirname(APPROVED_ACQUISITION_LEDGER),
  "release-evidence-gap-package/operational-feasibility-census.json");
const BASELINE_STARTS = 431;
const CUMULATIVE_CEILING = 600;
const MAXIMUM_STARTS_PER_GROUP = 5;
const RETAINED_BASIS_COMMIT = "9b24bee9e73fb9453f4b881c936f80f7776b6fa0";
const RETAINED_BASIS_HASH = "85cadcca92ec0c076ba2010b7dcfed49a7a05802a5515f851e9e6323546fee65";
const APPLICATION_OVERLAY_FILES = Object.freeze([
  "src/modules/cardIncentiveRecommendation.ts",
]);

export const PILOT_CARD_NAMES = Object.freeze([
  "American Airlines AAdvantage MileUp Card",
  "BECU Cash Back Credit Card",
  "Costco Anywhere Visa Business Card by Citi",
  "Costco Anywhere Visa Card by Citi",
  "FNBO Evergreen Rewards Visa Card",
  "L.L.Bean Mastercard",
  "OnePay CashRewards World Mastercard",
  "PayPal Cashback Mastercard",
  "Synchrony Premier World Mastercard",
  "T-Mobile Visa",
]);

export const OMITTED_TARGETS = Object.freeze([
  {
    surfaceId: "REWARDS_CATALOG",
    recordId: "rewards-card:chase-freedom",
    reasonCodes: ["RETAINED_PARENT_PROOF_INCOMPLETE", "FRESH_ACQUISITION_REQUIRED"],
  },
  {
    surfaceId: "ROTATING_CATEGORIES",
    recordId: "rotating:chase-freedom:2026-Q3",
    parentRecordId: "rewards-card:chase-freedom",
    reasonCodes: ["PARENT_RECORD_UNAVAILABLE", "ROTATING_DEMONSTRATION_WITHHELD"],
  },
]);

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const digest = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const serialize = (value) => JSON.stringify(value, null, 2) + "\n";

function jsonPointerValue(value, pointer) {
  let current = value;
  for (const encoded of pointer.slice(1).split("/")) {
    current = current[encoded.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return current;
}

function prefixBytes(bytes, lineCount) {
  let offset = 0;
  for (let line = 0; line < lineCount; line += 1) {
    const next = bytes.indexOf(10, offset);
    if (next < 0) throw new TypeError("approved ledger is shorter than the pilot baseline");
    offset = next + 1;
  }
  return bytes.subarray(0, offset);
}

function selectedTargetMaps(catalog) {
  const targets = buildRewardsEvidenceTargets(catalog);
  const byName = new Map(targets.map((target) => [target.cardName, target]));
  return PILOT_CARD_NAMES.map((cardName) => {
    const target = byName.get(cardName);
    if (!target || target.urlPolicyStatus !== "ALLOWED" || !target.sourceUrl) {
      throw new TypeError("pilot source target is no longer closed: " + cardName);
    }
    return target;
  });
}

function authorityContract() {
  const identityRoot = path.join(os.homedir(), ".config/catalystcash/catalog-control-v19-identities");
  const watcherRoot = path.join(os.homedir(), ".codex/automations/catalyst-cash-catalog-refresh/source-watcher-v19");
  return {
    watcher: {
      roleId: "catalog-source-watcher",
      mechanism: path.join(watcherRoot, "tools/run-bounded-pilot.mjs"),
      trustRoot: path.join(identityRoot, "watcher-transport-trust-store.json"),
      credential: path.join(identityRoot, "watcher-transport-signing-credential.json"),
      configuredForPilotSnapshot: false,
      operatorAction: "Authorized watcher operator must bind a governed record release to the manifest application snapshot, invoke the bounded governed entry with the exact pilot digest, and export authenticated receipt hashes.",
    },
    reviewer: {
      roleId: "catalog-independent-safety-net",
      mechanism: path.join(watcherRoot, "tools/sign-official-host.mjs"),
      trustRoot: path.join(identityRoot, "official-host-role-trust-store.json"),
      credential: path.join(identityRoot, "official-host-reviewer-signing-credential.json"),
      configuredForPilotSnapshot: false,
      operatorAction: "Distinct authorized reviewer must inspect each exact record/source/assertion packet and issue its own signed reviewer decision within the role window.",
    },
    judge: {
      roleId: "catalog-maintenance-judge",
      mechanism: path.join(watcherRoot, "tools/sign-catalog-record-judge.mjs"),
      trustRoot: path.join(identityRoot, "official-host-role-trust-store.json"),
      credential: path.join(identityRoot, "official-host-judge-signing-credential.json"),
      configuredForPilotSnapshot: false,
      operatorAction: "Distinct authorized judge must claim the exact proof assignment and sign only the reviewer-approved record binding within the assignment window.",
    },
    appSigner: {
      roleId: "catalog-envelope-signer",
      mechanism: path.join(ROOT, "worker/src/lib/catalogSigningReadiness.js"),
      trustRoot: path.join(ROOT, "shared/catalogSigningKeys.js"),
      keyId: "catalog-p256-2026-07",
      credential: null,
      configuredForPilotSnapshot: false,
      operatorAction: "Authorized production operator must use the authenticated catalog-control readiness interface to confirm the protected P-256 signer is available and scoped to the exact compiled envelope; no local private key is accepted.",
    },
    revocationAuthority: {
      mechanism: path.join(ROOT, "shared/recordCurrentnessRuntime.js"),
      behavior: "signed supersession or revocation removes record eligibility; rollback may only select an unexpired, unrevoked, snapshot-compatible signed envelope",
    },
    validityWindowsSeconds: {
      sourceFreshness: 86400,
      reviewerLease: 3600,
      judgeLease: 1800,
      compilerUse: 300,
    },
  };
}

/** Requalification preserves historical preparation; it never renews semantic evidence. */
async function retainedNativePreparation() {
  const bytes = execFileSync("git", ["show", RETAINED_BASIS_COMMIT + ":catalog/option-b-pilot-manifest.json"], { cwd: ROOT });
  if (sha256Bytes(bytes) !== RETAINED_BASIS_HASH) throw new TypeError("retained pilot basis drifted");
  const basis = JSON.parse(bytes);
  const extractor = await loadAcceptedNativeRewardsExtractor();
  const evidenceRoot = path.dirname(APPROVED_ACQUISITION_LEDGER);
  const native = basis.selectedRecords.map((record) => {
    const retained = record.retainedPreparation;
    const name = retained.retainedPackageFile;
    if (!/^(?:capture-\d+\.json|captures\/source-coverage-group-[a-f0-9]+\.json)$/.test(name)) {
      throw new TypeError("unsafe retained package reference");
    }
    const file = path.join(evidenceRoot, name.startsWith("captures/") ? name : "release-evidence-package/" + name);
    const packageBytes = fs.readFileSync(file);
    if (sha256Bytes(packageBytes) !== retained.retainedPackageBytesHash) throw new TypeError("retained pilot package drifted");
    const capture = JSON.parse(packageBytes).captures.at(-1);
    const wire = Buffer.from(capture.bodyBase64, "base64");
    const html = decodeEvidenceBody(wire, String(capture.headers["content-encoding"] || "identity").toLowerCase(), 8 * 1024 * 1024);
    const extract = extractor.derive({ captureBytes: html, recipe: extractor.recipe });
    if (sha256Bytes(wire) !== retained.wireResponseHash || sha256Bytes(html) !== retained.decodedHtmlCaptureHash
      || sha256Bytes(extract) !== retained.nativeExtractHash || extract.length !== retained.nativeExtractBytes
      || extractor.parserArchiveHash !== retained.parserArchiveHash || extractor.parserBytesHash !== retained.parserBytesHash
      || extractor.dependencyBytesHash !== retained.dependencyBytesHash) throw new TypeError("retained native parser bytes drifted");
    const { semanticStatus, contentHash, normalizedCaptureHash, currentOperationalProof, ...prepared } = retained;
    return prepared;
  });
  return { basis, native };
}

export async function buildPilotManifestBody({ applicationSnapshotCommit, preparedAt, baselineLedgerHash }) {
  if (!/^[a-f0-9]{40}$/.test(applicationSnapshotCommit || "")) throw new TypeError("application snapshot commit is required");
  if (new Date(preparedAt).toISOString() !== preparedAt) throw new TypeError("canonical preparedAt is required");
  if (!/^[a-f0-9]{64}$/.test(baselineLedgerHash || "")) throw new TypeError("baseline ledger hash is required");
  const catalogPath = path.join(ROOT, "public/data/catalog.json");
  const observationsPath = path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json");
  const registryPath = path.join(ROOT, "catalog/maintenance-surface-registry.json");
  const contractPath = path.join(ROOT, "catalog/surface-contract.json");
  const adapterPinsPath = path.join(ROOT, "catalog/typed-record-adapter-pins.json");
  const overlayFiles = Object.fromEntries(APPLICATION_OVERLAY_FILES.map((name) => [
    name, sha256Bytes(fs.readFileSync(path.join(ROOT, name))),
  ]));
  const applicationSnapshot = {
    baseCommit: applicationSnapshotCommit,
    overlayFiles,
    overlayDigest: sha256Canonical({ baseCommit: applicationSnapshotCommit, overlayFiles }),
  };
  const catalog = readJson(catalogPath);
  const observations = readJson(observationsPath).observations;
  const census = readJson(CENSUS_PATH);
  const registry = readJson(registryPath);
  const contract = readJson(contractPath);
  const adapterPins = readJson(adapterPinsPath);
  const currentAdapterContractHash = buildTypedRecordAdapterAudit({ records: [], pins: adapterPins }).contractHash;
  const rewardsRegistry = registry.surfaces.find((surface) => surface.surfaceId === "REWARDS_CATALOG");
  const rewardsContract = contract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG");
  if (!rewardsRegistry || !rewardsContract
    || census.summary.typedAdapterContractHash !== currentAdapterContractHash) {
    throw new TypeError("current rewards proof authority differs from the retained census");
  }
  const targets = selectedTargetMaps(catalog);
  if (census.summary.records !== 339 || census.records.length !== 339) {
    throw new TypeError("global record denominator drifted");
  }
  const { basis: retainedBasis, native } = await retainedNativePreparation();
  const nativeByName = new Map(native.map((row) => [row.cardName, row]));
  const selectedRecords = targets.map((target) => {
    const retainedRecord = retainedBasis.selectedRecords.find((row) => row.cardName === target.cardName);
    const record = census.records.find((row) => row.surfaceId === "REWARDS_CATALOG"
      && row.recordId === "rewards-card:" + target.cardName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
    const observation = observations.find((row) => row.cardName === target.cardName);
    const prepared = nativeByName.get(target.cardName);
    const recordValue = canonicalRewardsRecordParts(catalog.REWARDS_CATALOG, target.cardName).recordValue;
    const policy = buildTypedRecordProofPolicy({
      surfaceId: "REWARDS_CATALOG", recordId: record?.recordId, value: recordValue, tombstone: false,
    }, { adapterContractHash: currentAdapterContractHash });
    const currentAssertions = policy.requiredAssertions.map((assertion) => ({
      ...assertion, value: jsonPointerValue(recordValue, assertion.fieldPath),
    })).sort((left, right) => left.proofUnit.localeCompare(right.proofUnit));
    if (!record || record.recordValueHash !== sha256Canonical(recordValue)) {
      throw new TypeError("pilot record identity/value drifted: " + target.cardName);
    }
    if (policy.errors.length || record.adapterId !== policy.adapterId
      || record.adapterContractHash !== currentAdapterContractHash
      || record.proofTargetHash !== policy.proofTargetHash
      || sha256Canonical(record.requiredAssertions) !== sha256Canonical(currentAssertions)
      || record.sourceAuthority !== rewardsRegistry.sourcePolicy.authority
      || record.minimumAuthoritativeSources !== rewardsRegistry.sourcePolicy.minimumAuthoritativeSources
      || record.additionalSourceRule !== rewardsRegistry.sourcePolicy.additionalSourceRule
      || record.freshnessSlaDays !== rewardsContract.freshness.tightDays
      || record.tombstone !== false || !record.transportEligible
      || sha256Canonical(record.sourceCandidates) !== sha256Canonical([{
        url: target.sourceUrl, hostname: new URL(target.sourceUrl).hostname,
      }])) {
      throw new TypeError("pilot source mapping drifted: " + target.cardName);
    }
    if (!observation || observation.semanticStatus !== "VERIFIED"
      || observation.claimSetHash !== retainedRecord.claimSetHash
      || observation.rowFactHash !== target.rowFactHash
      || observation.sourcePolicyHash !== target.sourcePolicyHash) {
      throw new TypeError("retained semantic preparation drifted: " + target.cardName);
    }
    if (!prepared?.prepared || prepared.operationalAuthorization !== false
      || prepared.sourceUrl !== target.sourceUrl) {
      throw new TypeError("retained native parser preparation drifted: " + target.cardName);
    }
    const { nativeExtractBase64, missingAuthority, ...retainedParser } = prepared;
    return {
      cardName: target.cardName,
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      recordValueHash: record.recordValueHash,
      proofTargetHash: record.proofTargetHash,
      adapterId: record.adapterId,
      adapterContractHash: record.adapterContractHash,
      sourceAuthority: record.sourceAuthority,
      freshnessSlaDays: record.freshnessSlaDays,
      sourceUrl: target.sourceUrl,
      sourceHost: new URL(target.sourceUrl).hostname,
      allowedHosts: target.allowedHosts,
      claimSetHash: target.claimSetHash,
      rowFactHash: target.rowFactHash,
      sourcePolicyHash: target.sourcePolicyHash,
      requiredAssertions: record.requiredAssertions,
      retainedPreparation: {
        semanticStatus: observation.semanticStatus,
        observedAt: observation.observedAt,
        contentHash: observation.contentHash,
        normalizedCaptureHash: observation.evidenceCapture.captureHash,
        ...retainedParser,
        missingAuthority,
        currentOperationalProof: false,
      },
    };
  });
  const groups = selectedRecords.map((record, index) => ({
    index,
    sourceUrl: record.sourceUrl,
    sourceHost: record.sourceHost,
    recordIds: [record.recordId],
    nominalStarts: 1,
    maximumStarts: MAXIMUM_STARTS_PER_GROUP,
  }));
  if (new Set(groups.map((group) => group.sourceUrl)).size !== groups.length) {
    throw new TypeError("pilot URL groups unexpectedly overlap");
  }
  const retainedBindingProjection = selectedRecords.map((record) => ({
    ...record,
    claimSetHash: retainedBasis.selectedRecords.find((row) => row.cardName === record.cardName).claimSetHash,
  }));
  if (sha256Canonical(retainedBindingProjection) !== sha256Canonical(retainedBasis.selectedRecords)
    || sha256Canonical(groups) !== sha256Canonical(retainedBasis.sourceGroups)) {
    throw new TypeError("offline rebind changed the retained source/fact/assertion set");
  }
  const reconciledSemanticClaimBindings = targets.filter((target) => target.claimSetHash
    !== retainedBasis.selectedRecords.find((row) => row.cardName === target.cardName).claimSetHash)
    .map((target) => ({ cardName: target.cardName,
      retainedClaimSetHash: retainedBasis.selectedRecords.find((row) => row.cardName === target.cardName).claimSetHash,
      currentClaimSetHash: target.claimSetHash,
      classification: "DERIVATIVE_PARSER_BINDING_ONLY",
      changedComponent: "cap:gas.anchorGroups",
      sourceOrFactAdoption: "NONE",
      freshRecordBoundProofRequired: true,
    }));
  return {
    schemaVersion: 1,
    type: "option-b-supervised-pilot-package",
    preparedAt,
    applicationSnapshotCommit,
    applicationSnapshot,
    deliveryTarget: "LOCAL_SUPERVISED_PILOT_ADMISSION",
    excludedDeliveryTargets: ["REMOTE_OTA_PUBLICATION", "PRODUCTION_DEPLOYMENT", "UNATTENDED_OPERATION"],
    policy: {
      globalRecordDenominator: 339,
      selectedTargetCount: selectedRecords.length,
      currentEligibleRecordCount: 0,
      currentUnavailableRecordCount: 339,
      expectedEligibleAfterCompleteAuthority: selectedRecords.length,
      aggregateComparisons: "CLOSED_UNLESS_THE_DECLARED_COMPARISON_UNIVERSE_IS_COMPLETE",
      rotatingDemonstration: "WITHHELD",
    },
    operationallyReady: false,
    preparationQualification: {
      retainedBasisCommit: RETAINED_BASIS_COMMIT,
      retainedManifestSha256: RETAINED_BASIS_HASH,
      sourceGroupsHash: sha256Canonical(retainedBasis.sourceGroups),
      recordAssertionsHash: sha256Canonical(retainedBasis.selectedRecords),
      currentSelectedRecordsHash: sha256Canonical(selectedRecords),
      nativeByteReplay: "EXACT_RETAINED_BYTES_ONLY",
      currentSemanticEvidence: "EVIDENCE_DEBT",
      currentSemanticClaimBindingDrift: [],
      reconciledSemanticClaimBindings,
      freshRecordBoundProofRequired: true,
    },
    admissionGate: [
      "CURRENT_NATIVE_PROOF_FOR_EACH_SELECTED_RECORD",
      "DISTINCT_REVIEWER_AND_JUDGE_AUTHORITY_FOR_EXACT_SNAPSHOT",
      "CURRENT_REVOCATION_AND_SUPERSESSION_CHECK",
      "PINNED_P256_SIGNED_ENVELOPE_FOR_EXACT_APPLICATION_SNAPSHOT",
    ],
    selectedRecords,
    omittedStartingTargets: OMITTED_TARGETS,
    sourceGroups: groups,
    accounting: {
      ledgerPath: APPROVED_ACQUISITION_LEDGER,
      baselineStarts: BASELINE_STARTS,
      baselineLedgerHash,
      cumulativeCeiling: CUMULATIVE_CEILING,
      remainingAtBaseline: CUMULATIVE_CEILING - BASELINE_STARTS,
      nominalPilotStarts: groups.reduce((sum, group) => sum + group.nominalStarts, 0),
      maximumPilotStarts: groups.reduce((sum, group) => sum + group.maximumStarts, 0),
      remainingAfterMaximum: CUMULATIVE_CEILING - BASELINE_STARTS - groups.length * MAXIMUM_STARTS_PER_GROUP,
      discoveryStarts: 0,
    },
    inputs: {
      catalogSha256: sha256Bytes(fs.readFileSync(catalogPath)),
      observationsSha256: sha256Bytes(fs.readFileSync(observationsPath)),
      operationalCensusPath: CENSUS_PATH,
      operationalCensusSha256: sha256Bytes(fs.readFileSync(CENSUS_PATH)),
      maintenanceRegistrySha256: sha256Bytes(fs.readFileSync(registryPath)),
      surfaceContractSha256: sha256Bytes(fs.readFileSync(contractPath)),
      typedAdapterPinsSha256: sha256Bytes(fs.readFileSync(adapterPinsPath)),
      pilotToolSha256: sha256Bytes(fs.readFileSync(fileURLToPath(import.meta.url))),
      sourceGroupEvidenceSha256: sha256Bytes(fs.readFileSync(path.join(ROOT, "scripts/source-group-evidence.mjs"))),
      boundedWatcherPatchSha256: sha256Bytes(fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/bounded-pilot.patch"))),
      boundedWatcherBuilderSha256: sha256Bytes(fs.readFileSync(path.join(ROOT, "scripts/prepare-freshness-runtime.mjs"))),
      executableWatcherPatchSha256: sha256Bytes(fs.readFileSync(path.join(ROOT, 'scripts/runtime-patches/bounded-executable.patch'))),
      executableWatcherInputs: Object.fromEntries(['scripts/acquisition-grant-ledger.mjs', 'scripts/acquisition-approved-extension.mjs',
        'scripts/runtime-patches/bounded-executable/campaign.mjs', 'scripts/runtime-patches/bounded-executable/authorization.mjs',
        'scripts/runtime-patches/bounded-executable/revocation-floor.mjs',
        'scripts/runtime-patches/bounded-executable/offline-network.mjs', 'shared/catalogEnvelopeSignature.js', 'shared/catalogSigningKeys.js']
        .map(name => [name, sha256Bytes(fs.readFileSync(path.join(ROOT, name)))])),
      watchPlanRecordContractHash: census.summary.recordContractHash,
      watchPlanTypedAdapterContractHash: currentAdapterContractHash,
    },
    authority: authorityContract(),
    regenerationRules: [
      "Any application code, catalog value, record identity, assertion, source mapping, parser archive, or manifest change requires a new application snapshot and manifest.",
      "Fresh evidence regenerates watcher receipts, native proofs, reviewer and judge packets, compiled receipt/currentness, and the signed envelope.",
      "Any timestamp expiry or revocation requires fresh authority; retained preparation never extends operational freshness.",
    ],
  };
}

export function withManifestDigest(body) {
  return { ...body, manifestDigest: sha256Canonical(body) };
}

function validateLedger(manifest) {
  const bytes = fs.readFileSync(APPROVED_ACQUISITION_LEDGER);
  const prefix = prefixBytes(bytes, manifest.accounting.baselineStarts);
  if (digest(prefix) !== manifest.accounting.baselineLedgerHash) throw new TypeError("pilot ledger baseline drifted");
  const state = acquisitionState(APPROVED_ACQUISITION_LEDGER);
  const consumed = state.starts - manifest.accounting.baselineStarts;
  if (!state.accountingKnown || state.malformedLines || state.ceilings.requestStarts !== CUMULATIVE_CEILING
    || consumed < 0 || consumed > manifest.accounting.maximumPilotStarts) {
    throw new TypeError("pilot ledger accounting is outside the approved envelope");
  }
  return { ...state, pilotStartsConsumed: consumed };
}

function verifySnapshotBoundary(manifest) {
  execFileSync("git", ["cat-file", "-e", manifest.applicationSnapshotCommit + "^{commit}"], { cwd: ROOT });
  const allowedChanges = new Set([
    ...APPLICATION_OVERLAY_FILES,
    "catalog/option-b-pilot-manifest.json",
    "scripts/option-b-pilot-package.mjs",
    "scripts/option-b-pilot-package.test.mjs",
    "scripts/source-group-evidence.mjs",
    "scripts/source-group-evidence.test.mjs",
    "scripts/prepare-freshness-runtime.mjs",
    "scripts/bounded-pilot-entry.mjs",
    "scripts/bounded-pilot-entry.test.mjs",
    "scripts/OPTION-B-INACTIVE-INSTALLATION.md",
    "scripts/option-b-installation-contract.mjs",
    "scripts/option-b-installation-package.mjs",
    "scripts/option-b-installation-package.test.mjs",
    "scripts/acquisition-grant-ledger.mjs",
    "scripts/bounded-dispatch-proof.mjs",
    "scripts/bounded-entry.test.mjs",
    "scripts/bounded-executable.test.mjs",
    "scripts/bounded-native-intake.test.mjs",
    "scripts/bounded-native-loader.mjs",
    "scripts/bounded-selection.test.mjs",
    "scripts/frozen-pilot-application.mjs",
    "scripts/option-b-protected-selection.mjs",
    "scripts/rewards-native-record-consumer-compiler.mjs",
    "scripts/test-helpers/disposable-native-rewards.mjs",
    "scripts/test-helpers/bounded-offline.mjs",
    "scripts/runtime-patches/bounded-pilot.patch",
    "scripts/runtime-patches/bounded-executable.patch",
    "scripts/runtime-patches/bounded-executable/authorization.mjs",
    "scripts/runtime-patches/bounded-executable/campaign.mjs",
    "scripts/runtime-patches/bounded-executable/offline-network.mjs",
  ]);
  const trackedChanges = execFileSync("git", ["diff", "--name-only", manifest.applicationSnapshotCommit], {
    cwd: ROOT, encoding: "utf8",
  }).trim().split("\n").filter(Boolean);
  const untrackedChanges = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], {
    cwd: ROOT, encoding: "utf8",
  }).trim().split("\n").filter(Boolean)
    .filter((name) => name !== ".roomodes" && !name.startsWith(".roo/"));
  if ([...trackedChanges, ...untrackedChanges].some((name) => !allowedChanges.has(name))) {
    throw new TypeError("working tree contains changes outside the frozen pilot package");
  }
  const overlayFiles = Object.fromEntries(APPLICATION_OVERLAY_FILES.map((name) => [
    name, sha256Bytes(fs.readFileSync(path.join(ROOT, name))),
  ]));
  const expected = {
    baseCommit: manifest.applicationSnapshotCommit,
    overlayFiles,
    overlayDigest: sha256Canonical({ baseCommit: manifest.applicationSnapshotCommit, overlayFiles }),
  };
  if (sha256Canonical(expected) !== sha256Canonical(manifest.applicationSnapshot)) {
    throw new TypeError("application overlay differs from the frozen pilot snapshot");
  }
}

function authorityFileStatus(authority) {
  const rows = [];
  for (const [role, contract] of Object.entries(authority)) {
    if (!contract.mechanism) continue;
    let mechanismExists = false;
    try {
      const mechanism = fs.statSync(contract.mechanism);
      mechanismExists = mechanism.isFile();
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const row = { role, roleId: contract.roleId || null, mechanismExists };
    for (const field of ["trustRoot", "credential"]) {
      if (!contract[field]) continue;
      const stat = fs.lstatSync(contract[field]);
      row[field] = { exists: stat.isFile() && !stat.isSymbolicLink(), mode: (stat.mode & 0o777).toString(8) };
    }
    row.authorizedForSnapshot = contract.configuredForPilotSnapshot === true;
    rows.push(row);
  }
  return rows;
}

export async function validatePilotManifest(manifest, { frozenApplicationCheckout } = {}) {
  const { manifestDigest, ...body } = manifest;
  if (manifestDigest !== sha256Canonical(body)) throw new TypeError("pilot manifest digest mismatch");
  if (frozenApplicationCheckout) {
    const { verifyFrozenPilotApplication } = await import('./frozen-pilot-application.mjs');
    verifyFrozenPilotApplication({ checkout: frozenApplicationCheckout, manifest, implementation: ROOT });
  } else verifySnapshotBoundary(manifest);
  const rebuilt = await buildPilotManifestBody({
    applicationSnapshotCommit: manifest.applicationSnapshotCommit,
    preparedAt: manifest.preparedAt,
    baselineLedgerHash: manifest.accounting.baselineLedgerHash,
  });
  if (sha256Canonical(rebuilt) !== manifestDigest) throw new TypeError("pilot manifest inputs drifted");
  return { manifestDigest, ledger: validateLedger(manifest), authority: authorityFileStatus(manifest.authority) };
}

function writeExclusive(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const descriptor = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(descriptor, serialize(value)); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
}

export function assertCompleteGroupObservation(acquired) {
  if (acquired?.observations?.length !== 1
    || acquired.observations[0].semanticStatus !== "VERIFIED") {
    throw new TypeError("pilot source group did not produce one complete verified record; capture retained and sequence stopped");
  }
}

export function pilotGroupCampaign(index) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= PILOT_CARD_NAMES.length) {
    throw new TypeError("pilot group index is invalid");
  }
  return `approved-option-b-supervised-pilot-20260912-group-${index}`;
}

export function pilotGroupStarts(ledgerBytes, index) {
  const campaign = pilotGroupCampaign(index);
  const lines = ledgerBytes.toString("utf8").split("\n");
  if (lines.pop() !== "") throw new TypeError("pilot ledger is incomplete");
  return lines.map((line) => JSON.parse(line))
    .filter((row) => row.type === "START" && row.campaign === campaign).length;
}

export function acquirePilotGroupLock(outputDirectory, index) {
  pilotGroupCampaign(index);
  fs.mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });
  const lockPath = path.join(outputDirectory, `.group-${index}.lock`);
  try {
    fs.mkdirSync(lockPath, { mode: 0o700 });
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new TypeError("pilot source group is locked; inspect the active or interrupted attempt", {
        cause: error,
      });
    }
    throw error;
  }
  let held = true;
  return {
    lockPath,
    release() {
      if (!held) return;
      fs.rmdirSync(lockPath);
      held = false;
    },
  };
}

async function acquireGroup() {
  throw new TypeError('SUPERSEDED_UNQUALIFIED_ACQUISITION: use the exact-root governed supervised entry after separate authorization');
}

export async function runPilotPackage(args = process.argv.slice(2)) {
  const manifestArg = args.find((arg) => arg.startsWith("--manifest="));
  const manifestPath = path.resolve(manifestArg ? manifestArg.slice(11) : DEFAULT_MANIFEST);
  if (args.includes("--prepare")) {
    const snapshotArg = args.find((arg) => arg.startsWith("--application-snapshot="));
    const applicationSnapshotCommit = snapshotArg?.slice(23);
    const preparedAt = new Date().toISOString();
    const ledger = acquisitionState(APPROVED_ACQUISITION_LEDGER);
    if (!ledger.accountingKnown || ledger.starts !== BASELINE_STARTS
      || ledger.ceilings.requestStarts !== CUMULATIVE_CEILING
      || ledger.remainingStarts !== CUMULATIVE_CEILING - BASELINE_STARTS) {
      throw new TypeError("pilot must be prepared at the intact 431/600 baseline");
    }
    const baselineLedgerHash = digest(prefixBytes(fs.readFileSync(APPROVED_ACQUISITION_LEDGER), BASELINE_STARTS));
    const manifest = withManifestDigest(await buildPilotManifestBody({ applicationSnapshotCommit, preparedAt, baselineLedgerHash }));
    writeExclusive(manifestPath, manifest);
    process.stdout.write(serialize({ manifestPath, manifestDigest: manifest.manifestDigest, cohort: manifest.selectedRecords.map((row) => row.recordId), accounting: manifest.accounting }));
    return;
  }
  const manifest = readJson(manifestPath);
  const acquisitionArg = args.find((arg) => arg.startsWith("--acquire-index="));
  if (acquisitionArg) {
    process.stdout.write(serialize(await acquireGroup(manifest, Number(acquisitionArg.slice(16)))));
    return;
  }
  if (!args.includes("--check")) throw new TypeError("choose --prepare, --check, or --acquire-index=N");
  process.stdout.write(serialize(await validatePilotManifest(manifest)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runPilotPackage();
}
