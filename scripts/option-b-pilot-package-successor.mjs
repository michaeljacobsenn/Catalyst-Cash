#!/usr/bin/env node
// The pilot manifest's successor builder (PR3). The historical builder (`option-b-pilot-package.mjs`) is kept
// unchanged: it proves a manifest only as an offline rebind of the 09-12 basis at the 431 ledger baseline, so it
// refuses the corrected cohort (its records differ from the basis) and, once D-C7-3 replaces the canonical
// observations, every record (each record's `retainedPreparation` carries the observation's time and hashes).
//
// This builder takes its authorities as explicit inputs and verifies each against bytes it can check:
// - the basis: a historical manifest named by commit and sha256, read from git, its digest recomputed;
// - the delta: the prepared-correction files in the repository, each APPLIED (they are not pinned by hash: they are
//   checked against the catalog). Reverting exactly their declared changes must reproduce, byte for byte, the
//   catalog the basis manifest itself pinned (`inputs.catalogSha256`), so the delta is never self-attested;
// - the retained census (named by sha256): it must still describe the reverted records exactly;
// - the ledger baseline: a line count and the sha256 of that prefix, both checked against the ledger itself;
// - the current semantic evidence: each production acquisition block is re-verified against the approved ledger by
//   the reviewed verifier, and its STARTs must lie inside the verified baseline. An injected TEST artifact (offline
//   qualification only) marks the whole manifest TEST, and the command line never writes one.
// A record changes from the basis only in the fields its correction's kind can change. A record whose source
// changed keeps no retained native preparation (the retained bytes are another page's); its native proof comes
// from the governed capture at admission, like every record's current proof. A corrected record keeps its retained
// native bytes, but not the retained observation's semantic fields, which described the uncorrected row.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { acquisitionState } from "./acquisition-grant-ledger.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { rewardsAcquisitionBlockErrors, verifyRewardsAcquisitionAgainstLedger } from "./rewards-evidence-accounted-acquisition.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildTypedRecordAdapterAudit, buildTypedRecordProofPolicy } from "./catalog-typed-record-adapters.mjs";
import { loadAcceptedNativeRewardsExtractor } from "./rewards-native-extract-preparation.mjs";
import { decodeEvidenceBody } from "./catalog-rewards-evidence-security.mjs";
import { canonicalRewardsRecordParts } from "../shared/rewardsRecordIdentity.js";
import { OMITTED_TARGETS, PILOT_CARD_NAMES } from "./option-b-pilot-package.mjs";
import { a6PilotScope, isExactA6PilotScope } from "../shared/a6PilotScopes.js";
import { EXECUTABLE_INPUTS, executableInputSourceBytes } from "./disposable-governed-tuple.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SUCCESSOR_BUILDER_ID = "option-b-pilot-manifest-successor/v1";
export const DEFAULT_CENSUS_PATH = path.join(path.dirname(APPROVED_ACQUISITION_LEDGER),
  "release-evidence-gap-package/operational-feasibility-census.json");
const CORRECTIONS_DIRECTORY = "catalog/prepared-corrections";
const MAXIMUM_STARTS_PER_GROUP = 5;
// Only an applied correction is part of the delta; a prepared or blocked one must not have changed the catalog.
const APPLIED_STATUSES = new Set(["APPLIED_PENDING_V6_RECEIPT", "APPLIED"]);
const UNAPPLIED_STATUSES = new Set(["PREPARED_NOT_APPLIED", "BLOCKED_NO_PROVABLE_SOURCE"]);
// What each reviewed kind of correction may change in a selected record. Anything else differing refuses.
const CHANGE_KINDS = Object.freeze({
  "/currency": Object.freeze(["recordValueHash", "proofTargetHash", "requiredAssertions", "rowFactHash", "claimSetHash"]),
  "/source": Object.freeze(["recordValueHash", "proofTargetHash", "requiredAssertions", "rowFactHash", "sourcePolicyHash",
    "sourceUrl", "sourceHost", "allowedHosts", "claimSetHash"]),
});
const IDENTITY_FIELDS = Object.freeze(["cardName", "surfaceId", "recordId", "recordValueHash", "proofTargetHash", "adapterId",
  "adapterContractHash", "sourceAuthority", "freshnessSlaDays", "sourceUrl", "sourceHost", "allowedHosts", "claimSetHash",
  "rowFactHash", "sourcePolicyHash", "requiredAssertions"]);
const HASH = /^[a-f0-9]{64}$/u;
const COMMIT = /^[a-f0-9]{40}$/u;

const fail = (code, detail = "") => {
  const error = new TypeError(code + (detail ? ": " + detail : ""));
  error.code = code;
  throw error;
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const serializeCatalog = (value) => JSON.stringify(value, null, 2) + "\n";
const serialize = (value) => JSON.stringify(value, null, 2) + "\n";
const recordIdFor = (cardName) => "rewards-card:" + cardName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function jsonPointerValue(value, pointer) {
  let current = value;
  for (const encoded of pointer.slice(1).split("/")) current = current[encoded.replace(/~1/g, "/").replace(/~0/g, "~")];
  return current;
}

/** The reviewed basis manifest, read from git at a named commit; its bytes and its own digest must both verify. */
export function readBasisManifest({ commit, sha256, root = ROOT }) {
  if (!COMMIT.test(commit || "") || !HASH.test(sha256 || "")) fail("SUCCESSOR_BASIS_REQUIRED", "commit and sha256");
  const bytes = execFileSync("git", ["show", commit + ":catalog/option-b-pilot-manifest.json"], { cwd: root });
  if (sha256Bytes(bytes) !== sha256) fail("SUCCESSOR_BASIS_DRIFT", "manifest bytes differ from the named sha256");
  const manifest = JSON.parse(bytes);
  const { manifestDigest, ...body } = manifest;
  if (manifest.type !== "option-b-supervised-pilot-package" || manifestDigest !== sha256Canonical(body)) {
    fail("SUCCESSOR_BASIS_INVALID", "not a digest-bound pilot manifest");
  }
  if (sha256Canonical(manifest.selectedRecords.map((row) => row.cardName)) !== sha256Canonical(PILOT_CARD_NAMES)) {
    fail("SUCCESSOR_BASIS_INVALID", "basis cohort is not the pilot cohort");
  }
  return manifest;
}

/**
 * The delta. Every correction file in the directory is read; the applied ones must be exactly the named ones, and the
 * unapplied ones must not have changed the catalog. Reverting the applied changes must reproduce each correction's
 * recorded pre-correction catalog bytes.
 */
export function verifyAppliedCorrections({ catalogBytes, correctionFiles, basisCatalogSha256, root = ROOT }) {
  if (!HASH.test(basisCatalogSha256 || "")) fail("SUCCESSOR_BASIS_CATALOG_REQUIRED");
  const catalog = JSON.parse(catalogBytes);
  if (serializeCatalog(catalog) !== catalogBytes.toString("utf8")) fail("SUCCESSOR_CATALOG_NOT_CANONICAL");
  const directory = path.join(root, CORRECTIONS_DIRECTORY);
  const all = fs.readdirSync(directory).filter((name) => name.endsWith(".json")).sort()
    .map((name) => ({ file: CORRECTIONS_DIRECTORY + "/" + name, bytes: fs.readFileSync(path.join(directory, name)) }));
  const named = [...new Set(correctionFiles || [])].sort();
  const applied = all.filter(({ bytes }) => APPLIED_STATUSES.has(JSON.parse(bytes).status));
  if (sha256Canonical(applied.map(({ file }) => file)) !== sha256Canonical(named)) {
    fail("SUCCESSOR_CORRECTIONS_MISMATCH", "the named corrections must be exactly the applied ones");
  }
  for (const { file, bytes } of all) {
    const { status, cardName, change } = JSON.parse(bytes);
    if (!APPLIED_STATUSES.has(status) && !UNAPPLIED_STATUSES.has(status)) fail("SUCCESSOR_CORRECTION_STATUS_UNKNOWN", file);
    // An unapplied correction with a declared change must still find the catalog at its `from` value.
    if (UNAPPLIED_STATUSES.has(status) && change?.field && catalog.REWARDS_CATALOG?.[cardName]?.[change.field.slice(1)] !== change.from) {
      fail("SUCCESSOR_UNAPPLIED_CORRECTION_IN_CATALOG", file);
    }
  }
  const reverted = structuredClone(catalog);
  const corrections = applied.map(({ file, bytes }) => {
    const correction = JSON.parse(bytes);
    const { cardName, change, surfaceId, canonicalCatalogSha256Before } = correction;
    if (surfaceId !== "REWARDS_CATALOG" || !PILOT_CARD_NAMES.includes(cardName) || !CHANGE_KINDS[change?.field]
      || typeof change.from !== "string" || typeof change.to !== "string" || change.from === change.to
      || !HASH.test(canonicalCatalogSha256Before || "")) fail("SUCCESSOR_CORRECTION_INVALID", file);
    const row = reverted.REWARDS_CATALOG?.[cardName];
    const key = change.field.slice(1);
    if (!row || row[key] !== change.to) fail("SUCCESSOR_CORRECTION_NOT_APPLIED", file);
    row[key] = change.from;
    return { file, sha256: sha256Bytes(bytes), cardName, field: change.field, from: change.from, to: change.to,
      status: correction.status, canonicalCatalogSha256Before };
  });
  if (new Set(corrections.map((row) => row.cardName)).size !== corrections.length) fail("SUCCESSOR_CORRECTION_DUPLICATE_RECORD");
  const revertedBytes = Buffer.from(serializeCatalog(reverted));
  // Each correction's recorded pre-correction catalog must be the basis manifest's own pinned catalog, and reverting
  // the corrections must reproduce it exactly. With no applied correction the catalog may differ only outside the
  // pilot records (the historical rule: the rebind below checks every pilot record).
  if (corrections.some((row) => row.canonicalCatalogSha256Before !== basisCatalogSha256)) {
    fail("SUCCESSOR_DELTA_NOT_BASIS", "a correction names a pre-correction catalog other than the basis catalog");
  }
  if (corrections.length && sha256Bytes(revertedBytes) !== basisCatalogSha256) {
    fail("SUCCESSOR_DELTA_NOT_EXACT", "reverting the applied corrections does not reproduce the basis catalog");
  }
  return { catalog, reverted, revertedSha256: sha256Bytes(revertedBytes), corrections };
}

/** One selected record's identity, derived from a catalog exactly as the historical builder derives it. */
function deriveRecord({ catalog, cardName, census, rewardsRegistry, rewardsContract, adapterContractHash }) {
  const target = buildRewardsEvidenceTargets(catalog).find((row) => row.cardName === cardName);
  if (!target || target.urlPolicyStatus !== "ALLOWED" || !target.sourceUrl) fail("SUCCESSOR_TARGET_NOT_CLOSED", cardName);
  const recordId = recordIdFor(cardName);
  const recordValue = canonicalRewardsRecordParts(catalog.REWARDS_CATALOG, cardName).recordValue;
  const policy = buildTypedRecordProofPolicy({ surfaceId: "REWARDS_CATALOG", recordId, value: recordValue, tombstone: false },
    { adapterContractHash });
  if (policy.errors.length) fail("SUCCESSOR_POLICY_INVALID", cardName);
  // The app watch plan's exact assertion shape and key order (`catalog-record-watch-plan.mjs` ASSERTION_KEYS), which the
  // pilot plan projection compares byte for byte: a policy assertion with any other key is refused, never dropped.
  const requiredAssertions = policy.requiredAssertions.map((assertion) => {
    if (Object.keys(assertion).sort().join() !== POLICY_ASSERTION_KEYS) fail("SUCCESSOR_POLICY_INVALID", cardName);
    return { proofUnit: assertion.proofUnit, fieldPath: assertion.fieldPath, fieldPattern: assertion.fieldPattern,
      role: assertion.role, type: assertion.type, value: jsonPointerValue(recordValue, assertion.fieldPath), valueHash: assertion.valueHash };
  }).sort((left, right) => left.proofUnit.localeCompare(right.proofUnit));
  const record = {
    cardName, surfaceId: "REWARDS_CATALOG", recordId, recordValueHash: sha256Canonical(recordValue),
    proofTargetHash: policy.proofTargetHash, adapterId: policy.adapterId, adapterContractHash,
    sourceAuthority: rewardsRegistry.sourcePolicy.authority, freshnessSlaDays: rewardsContract.freshness.tightDays,
    sourceUrl: target.sourceUrl, sourceHost: new URL(target.sourceUrl).hostname, allowedHosts: target.allowedHosts,
    claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash,
    requiredAssertions,
  };
  // The retained census describes the pre-correction records; each must still match it exactly.
  if (census) {
    const row = census.records.find((candidate) => candidate.surfaceId === "REWARDS_CATALOG" && candidate.recordId === recordId);
    if (!row || row.recordValueHash !== record.recordValueHash || row.adapterId !== record.adapterId
      || row.adapterContractHash !== adapterContractHash || row.proofTargetHash !== record.proofTargetHash
      || sha256Canonical(row.requiredAssertions) !== sha256Canonical(requiredAssertions)
      || row.sourceAuthority !== rewardsRegistry.sourcePolicy.authority
      || row.minimumAuthoritativeSources !== rewardsRegistry.sourcePolicy.minimumAuthoritativeSources
      || row.additionalSourceRule !== rewardsRegistry.sourcePolicy.additionalSourceRule
      || row.freshnessSlaDays !== rewardsContract.freshness.tightDays || row.tombstone !== false || !row.transportEligible
      || sha256Canonical(row.sourceCandidates) !== sha256Canonical([{ url: target.sourceUrl, hostname: record.sourceHost }])) {
      fail("SUCCESSOR_CENSUS_DRIFT", cardName);
    }
  }
  return record;
}

/** Replays a retained preparation's exact bytes through the accepted parser (the historical builder's rule). */
async function replayRetainedPreparation(retained, extractor, evidenceRoot) {
  const name = retained.retainedPackageFile;
  if (!/^(?:capture-\d+\.json|captures\/source-coverage-group-[a-f0-9]+\.json)$/.test(name || "")) fail("SUCCESSOR_RETAINED_PACKAGE_UNSAFE");
  const packageBytes = fs.readFileSync(path.join(evidenceRoot, name.startsWith("captures/") ? name : "release-evidence-package/" + name));
  if (sha256Bytes(packageBytes) !== retained.retainedPackageBytesHash) fail("SUCCESSOR_RETAINED_PACKAGE_DRIFT", name);
  const capture = JSON.parse(packageBytes).captures.at(-1);
  const wire = Buffer.from(capture.bodyBase64, "base64");
  const html = decodeEvidenceBody(wire, String(capture.headers["content-encoding"] || "identity").toLowerCase(), 8 * 1024 * 1024);
  const extract = extractor.derive({ captureBytes: html, recipe: extractor.recipe });
  if (sha256Bytes(wire) !== retained.wireResponseHash || sha256Bytes(html) !== retained.decodedHtmlCaptureHash
    || sha256Bytes(extract) !== retained.nativeExtractHash || extract.length !== retained.nativeExtractBytes
    || extractor.parserArchiveHash !== retained.parserArchiveHash || extractor.parserBytesHash !== retained.parserBytesHash
    || extractor.dependencyBytesHash !== retained.dependencyBytesHash) fail("SUCCESSOR_RETAINED_PARSER_DRIFT", name);
}

/**
 * The current semantic evidence for one record. An accounted v6 observation must bind the current target exactly.
 * A record with no correction may instead keep the retained v5 observation the historical builder accepted (the
 * basis's own claim set). A TEST acquisition is admitted only under `testAuthority`, and marks the manifest TEST.
 */
function currentEvidence({ observation, record, basisRecord, retainedClaimSetHash, corrected, testAuthority, ledger, testLedgerPath }) {
  if (!observation || observation.semanticStatus !== "VERIFIED") fail("SUCCESSOR_OBSERVATION_NOT_VERIFIED", record.cardName);
  const acquisition = observation.acquisition;
  if (acquisition !== undefined) {
    const test = acquisition?.test === true || String(acquisition?.grantId || "").startsWith("TEST:");
    if (test && !testAuthority) fail("SUCCESSOR_TEST_EVIDENCE_REFUSED", record.cardName);
    // The reviewed verifiers: the block's structure and derived attempt id, then its STARTs in the ledger. A production
    // block verifies only against the approved ledger, and its STARTs must lie inside this manifest's verified baseline.
    const errors = rewardsAcquisitionBlockErrors(observation, { acceptTestAcquisition: testAuthority });
    if (errors.length) fail("SUCCESSOR_OBSERVATION_PROVENANCE_INVALID", record.cardName + " " + [...new Set(errors)].join(","));
    if (!test) {
      errors.push(...verifyRewardsAcquisitionAgainstLedger(acquisition, { ledgerPath: ledger.path }));
      const attribution = "accounted:" + acquisition.attemptId + ":";
      const inPrefix = ledger.baselineRows.filter((row) => row?.type === "START" && String(row.transport).startsWith(attribution)).length;
      if (inPrefix !== acquisition.starts.length) errors.push("SUCCESSOR_ACQUISITION_OUTSIDE_BASELINE");
    } else if (testLedgerPath) {
      errors.push(...verifyRewardsAcquisitionAgainstLedger(acquisition, { ledgerPath: testLedgerPath, acceptTestAcquisition: true }));
    }
    if (errors.length) fail("SUCCESSOR_OBSERVATION_PROVENANCE_INVALID", record.cardName + " " + [...new Set(errors)].join(","));
    if (observation.rowFactHash !== record.rowFactHash || observation.sourcePolicyHash !== record.sourcePolicyHash
      || observation.claimSetHash !== record.claimSetHash) fail("SUCCESSOR_OBSERVATION_TARGET_MISMATCH", record.cardName);
    return { provenance: test ? "TEST_ACCOUNTED_V6" : "ACCOUNTED_V6", test, semanticStatus: observation.semanticStatus,
      observedAt: observation.observedAt, contentHash: observation.contentHash,
      normalizedCaptureHash: observation.evidenceCapture?.captureHash ?? null,
      acquisition: { grantId: acquisition.grantId, campaign: acquisition.campaign, attemptId: acquisition.attemptId } };
  }
  // The historical rule, for an uncorrected record only: the retained observation with the basis's claim set.
  if (corrected) fail("SUCCESSOR_CORRECTED_RECORD_NEEDS_ACCOUNTED_EVIDENCE", record.cardName);
  if (observation.claimSetHash !== retainedClaimSetHash || observation.rowFactHash !== record.rowFactHash
    || observation.sourcePolicyHash !== record.sourcePolicyHash
    || observation.observedAt !== basisRecord.retainedPreparation.observedAt
    || observation.contentHash !== basisRecord.retainedPreparation.contentHash) {
    fail("SUCCESSOR_RETAINED_OBSERVATION_MISMATCH", record.cardName);
  }
  return { provenance: "RETAINED_V5_BASIS", test: false, semanticStatus: observation.semanticStatus,
    observedAt: observation.observedAt, contentHash: observation.contentHash,
    normalizedCaptureHash: observation.evidenceCapture?.captureHash ?? null, acquisition: null };
}

/** Verifies the ledger prefix a manifest names, and returns the ledger's current state. */
export function verifyLedgerBaseline({ starts, prefixSha256, ledgerPath = APPROVED_ACQUISITION_LEDGER }) {
  if (!Number.isSafeInteger(starts) || starts < 0 || !HASH.test(prefixSha256 || "")) fail("SUCCESSOR_BASELINE_REQUIRED");
  const bytes = fs.readFileSync(ledgerPath);
  let offset = 0;
  for (let line = 0; line < starts; line += 1) {
    const next = bytes.indexOf(10, offset);
    if (next < 0) fail("SUCCESSOR_BASELINE_DRIFT", "ledger is shorter than its baseline");
    offset = next + 1;
  }
  if (sha256Bytes(bytes.subarray(0, offset)) !== prefixSha256) fail("SUCCESSOR_BASELINE_DRIFT", "baseline prefix changed");
  const state = acquisitionState(ledgerPath);
  if (!state.accountingKnown || state.malformedLines || !Number.isSafeInteger(state.ceilings?.requestStarts)) {
    fail("SUCCESSOR_LEDGER_ACCOUNTING_UNKNOWN");
  }
  const baselineRows = bytes.subarray(0, offset).toString("utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { ...state, path: ledgerPath, baselineRows };
}

export async function buildSuccessorPilotManifestBody({
  applicationSnapshotCommit, preparedAt, basis, corrections, censusSha256, ledgerBaseline, scope,
  root = ROOT, observationsPath = path.join(root, "catalog/evidence/rewards-evidence-observations.json"),
  censusPath = DEFAULT_CENSUS_PATH, ledgerPath = APPROVED_ACQUISITION_LEDGER, testAuthority = false,
  evidenceRoot = path.dirname(APPROVED_ACQUISITION_LEDGER), testLedgerPath = null,
}) {
  if (!COMMIT.test(applicationSnapshotCommit || "")) fail("SUCCESSOR_SNAPSHOT_REQUIRED");
  if (typeof preparedAt !== "string" || new Date(preparedAt).toISOString() !== preparedAt) fail("SUCCESSOR_PREPARED_AT_REQUIRED");
  if (!HASH.test(censusSha256 || "")) fail("SUCCESSOR_CENSUS_REQUIRED");
  // The manifest's approved scope: its records are exactly that scope's members, each taken from the ten-record basis.
  const pilotScope = a6PilotScope(scope);
  if (!pilotScope) fail("SUCCESSOR_SCOPE_REQUIRED", String(scope));
  const state = verifyLedgerBaseline({ ...ledgerBaseline, ledgerPath });
  const basisManifest = readBasisManifest({ ...basis, root });
  const catalogPath = path.join(root, "public/data/catalog.json");
  const catalogBytes = fs.readFileSync(catalogPath);
  const delta = verifyAppliedCorrections({ catalogBytes, correctionFiles: corrections, root,
    basisCatalogSha256: basisManifest.inputs?.catalogSha256 });
  const censusBytes = fs.readFileSync(censusPath);
  if (sha256Bytes(censusBytes) !== censusSha256) fail("SUCCESSOR_CENSUS_DRIFT", "census bytes differ from the named sha256");
  const census = JSON.parse(censusBytes);
  if (!Number.isSafeInteger(census.summary?.records) || census.records?.length !== census.summary.records) {
    fail("SUCCESSOR_CENSUS_INVALID", "record denominator");
  }
  const observationsBytes = fs.readFileSync(observationsPath);
  const observations = JSON.parse(observationsBytes).observations;
  const registry = readJson(path.join(root, "catalog/maintenance-surface-registry.json"));
  const contract = readJson(path.join(root, "catalog/surface-contract.json"));
  const adapterPins = readJson(path.join(root, "catalog/typed-record-adapter-pins.json"));
  const adapterContractHash = buildTypedRecordAdapterAudit({ records: [], pins: adapterPins }).contractHash;
  const rewardsRegistry = registry.surfaces.find((surface) => surface.surfaceId === "REWARDS_CATALOG");
  const rewardsContract = contract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG");
  if (!rewardsRegistry || !rewardsContract || census.summary.typedAdapterContractHash !== adapterContractHash) {
    fail("SUCCESSOR_PROOF_AUTHORITY_DRIFT", "current rewards proof authority differs from the retained census");
  }
  const extractor = await loadAcceptedNativeRewardsExtractor();
  const reconciled = new Map((basisManifest.preparationQualification?.reconciledSemanticClaimBindings || [])
    .map((row) => [row.cardName, row]));
  const correctionByCard = new Map(delta.corrections.map((row) => [row.cardName, row]));
  const shared = { census, rewardsRegistry, rewardsContract, adapterContractHash };
  const recordDeltas = [];
  const selectedRecords = [];
  const scopedBasis = basisManifest.selectedRecords.filter((row) => pilotScope.recordIds.includes(row.recordId));
  if (!isExactA6PilotScope(scope, scopedBasis.map((row) => row.recordId))) fail("SUCCESSOR_SCOPE_OUTSIDE_BASIS", scope);
  for (const basisRecord of scopedBasis) {
    const cardName = basisRecord.cardName;
    const before = deriveRecord({ catalog: delta.reverted, cardName, ...shared });
    const current = deriveRecord({ catalog: delta.catalog, cardName, ...shared, census: null });
    // The reverted record is exactly the basis record: nothing but the declared delta separates basis and current.
    for (const field of IDENTITY_FIELDS) {
      if (sha256Canonical(before[field]) !== sha256Canonical(basisRecord[field])) fail("SUCCESSOR_BASIS_REBIND_FAILED", cardName + " " + field);
    }
    const correction = correctionByCard.get(cardName) || null;
    const changed = IDENTITY_FIELDS.filter((field) => sha256Canonical(before[field]) !== sha256Canonical(current[field]));
    const allowed = correction ? CHANGE_KINDS[correction.field] : [];
    const outside = changed.filter((field) => !allowed.includes(field));
    if (outside.length) fail("SUCCESSOR_UNDECLARED_CHANGE", cardName + " " + outside.join(","));
    if (correction && !changed.includes("recordValueHash")) fail("SUCCESSOR_CORRECTION_WITHOUT_EFFECT", cardName);
    const retainedClaimSetHash = reconciled.get(cardName)?.retainedClaimSetHash ?? basisRecord.claimSetHash;
    const observation = observations.find((row) => row.cardName === cardName);
    const evidence = currentEvidence({ observation, record: current, basisRecord, retainedClaimSetHash,
      corrected: Boolean(correction), testAuthority, ledger: state, testLedgerPath });
    const sourceChanged = changed.includes("sourceUrl");
    let retainedPreparation;
    if (sourceChanged) {
      retainedPreparation = { prepared: false, operationalAuthorization: false, currentOperationalProof: false,
        reason: "SOURCE_CHANGED_BY_CORRECTION", correctionFile: correction.file, retainedSourceUrl: before.sourceUrl,
        nativeProofSource: "GOVERNED_PILOT_CAPTURE_AT_ADMISSION" };
    } else {
      await replayRetainedPreparation(basisRecord.retainedPreparation, extractor, evidenceRoot);
      if (basisRecord.retainedPreparation.sourceUrl !== current.sourceUrl || basisRecord.retainedPreparation.prepared !== true
        || basisRecord.retainedPreparation.operationalAuthorization !== false) fail("SUCCESSOR_RETAINED_PREPARATION_MISMATCH", cardName);
      if (correction) {
        // The retained observation's semantic fields described the uncorrected row; only its native bytes carry over.
        const { semanticStatus: _status, observedAt: _at, contentHash: _content, normalizedCaptureHash: _capture, ...native } = basisRecord.retainedPreparation;
        retainedPreparation = { ...native, retainedSemanticObservation: "SUPERSEDED_BY_CORRECTION", correctionFile: correction.file };
      } else {
        retainedPreparation = basisRecord.retainedPreparation;
      }
    }
    if (correction) recordDeltas.push({ cardName, correctionFile: correction.file, correctionSha256: correction.sha256,
      field: correction.field, from: correction.from, to: correction.to, changedFields: changed,
      basis: Object.fromEntries(changed.map((field) => [field, field === "requiredAssertions" ? sha256Canonical(before[field]) : before[field]])),
      current: Object.fromEntries(changed.map((field) => [field, field === "requiredAssertions" ? sha256Canonical(current[field]) : current[field]])) });
    selectedRecords.push({ ...current, retainedPreparation, currentSemanticEvidence: evidence });
  }
  const groups = selectedRecords.map((record, index) => ({ index, sourceUrl: record.sourceUrl, sourceHost: record.sourceHost,
    recordIds: [record.recordId], nominalStarts: 1, maximumStarts: MAXIMUM_STARTS_PER_GROUP }));
  if (new Set(groups.map((group) => group.sourceUrl)).size !== groups.length) fail("SUCCESSOR_GROUPS_OVERLAP");
  const ceiling = state.ceilings.requestStarts;
  const maximumPilotStarts = groups.length * MAXIMUM_STARTS_PER_GROUP;
  if (ceiling - ledgerBaseline.starts < maximumPilotStarts) fail("SUCCESSOR_ALLOWANCE_INSUFFICIENT");
  const test = selectedRecords.some((record) => record.currentSemanticEvidence.test);
  const provenances = [...new Set(selectedRecords.map((record) => record.currentSemanticEvidence.provenance))].sort();
  const evidenceAuthority = test ? "TEST_ONLY_NOT_FOR_PREPARATION"
    : provenances.length === 1 ? provenances[0] : "MIXED_" + provenances.join("_AND_");
  // The application overlay: the basis's overlay file list, each hashed from this checkout (as the historical builder).
  const overlayFiles = Object.fromEntries(Object.keys(basisManifest.applicationSnapshot.overlayFiles).sort()
    .map((name) => [name, sha256Bytes(fs.readFileSync(path.join(root, name)))]));
  const applicationSnapshot = { baseCommit: applicationSnapshotCommit, overlayFiles,
    overlayDigest: sha256Canonical({ baseCommit: applicationSnapshotCommit, overlayFiles }) };
  const denominator = census.summary.records;
  return {
    schemaVersion: 1,
    type: "option-b-supervised-pilot-package",
    preparedAt,
    applicationSnapshotCommit,
    applicationSnapshot,
    deliveryTarget: test ? "OFFLINE_TEST_QUALIFICATION_ONLY" : "LOCAL_SUPERVISED_PILOT_ADMISSION",
    excludedDeliveryTargets: ["REMOTE_OTA_PUBLICATION", "PRODUCTION_DEPLOYMENT", "UNATTENDED_OPERATION"],
    evidenceAuthority,
    policy: {
      globalRecordDenominator: denominator, selectedTargetCount: selectedRecords.length,
      currentEligibleRecordCount: 0, currentUnavailableRecordCount: denominator,
      expectedEligibleAfterCompleteAuthority: selectedRecords.length,
      aggregateComparisons: "CLOSED_UNLESS_THE_DECLARED_COMPARISON_UNIVERSE_IS_COMPLETE",
      rotatingDemonstration: "WITHHELD",
    },
    operationallyReady: false,
    preparationQualification: {
      builder: SUCCESSOR_BUILDER_ID,
      pilotScope: scope,
      basisCommit: basis.commit,
      basisManifestSha256: basis.sha256,
      basisManifestDigest: basisManifest.manifestDigest,
      retainedBasisCommit: basisManifest.preparationQualification.retainedBasisCommit,
      retainedManifestSha256: basisManifest.preparationQualification.retainedManifestSha256,
      revertedCatalogSha256: delta.revertedSha256,
      appliedCorrections: delta.corrections.map(({ file, sha256, cardName, field, status }) => ({ file, sha256, cardName, field, status })),
      recordDeltas,
      reconciledSemanticClaimBindings: basisManifest.preparationQualification.reconciledSemanticClaimBindings,
      sourceGroupsHash: sha256Canonical(groups),
      currentSelectedRecordsHash: sha256Canonical(selectedRecords),
      nativeByteReplay: "EXACT_RETAINED_BYTES_FOR_UNCHANGED_SOURCES_ONLY",
      // As in the historical manifest: the pilot's own current record-bound proof is still owed at admission. The
      // rewards evidence each record carries is reported per record (`currentSemanticEvidence`) and summarized here.
      currentSemanticEvidence: "EVIDENCE_DEBT",
      currentSemanticClaimBindingDrift: [],
      currentRewardsEvidence: Object.fromEntries(provenances.map((provenance) => [provenance,
        selectedRecords.filter((record) => record.currentSemanticEvidence.provenance === provenance).length])),
      freshRecordBoundProofRequired: true,
    },
    admissionGate: basisManifest.admissionGate,
    selectedRecords,
    omittedStartingTargets: OMITTED_TARGETS,
    sourceGroups: groups,
    accounting: {
      ledgerPath,
      baselineStarts: ledgerBaseline.starts,
      baselineLedgerHash: ledgerBaseline.prefixSha256,
      cumulativeCeiling: ceiling,
      remainingAtBaseline: ceiling - ledgerBaseline.starts,
      nominalPilotStarts: groups.reduce((sum, group) => sum + group.nominalStarts, 0),
      maximumPilotStarts,
      remainingAfterMaximum: ceiling - ledgerBaseline.starts - maximumPilotStarts,
      discoveryStarts: 0,
    },
    inputs: {
      catalogSha256: sha256Bytes(catalogBytes),
      observationsSha256: sha256Bytes(observationsBytes),
      operationalCensusPath: censusPath,
      operationalCensusSha256: censusSha256,
      maintenanceRegistrySha256: sha256Bytes(fs.readFileSync(path.join(root, "catalog/maintenance-surface-registry.json"))),
      surfaceContractSha256: sha256Bytes(fs.readFileSync(path.join(root, "catalog/surface-contract.json"))),
      typedAdapterPinsSha256: sha256Bytes(fs.readFileSync(path.join(root, "catalog/typed-record-adapter-pins.json"))),
      pilotToolSha256: sha256Bytes(fs.readFileSync(fileURLToPath(import.meta.url))),
      historicalToolSha256: sha256Bytes(fs.readFileSync(path.join(root, "scripts/option-b-pilot-package.mjs"))),
      // The watcher runtime's identity, computed exactly as the historical builder does; protected selection and the
      // installation contract compare these with their own bindings.
      sourceGroupEvidenceSha256: sha256Bytes(fs.readFileSync(path.join(root, "scripts/source-group-evidence.mjs"))),
      boundedWatcherPatchSha256: sha256Bytes(fs.readFileSync(path.join(root, "scripts/runtime-patches/bounded-pilot.patch"))),
      boundedWatcherBuilderSha256: sha256Bytes(fs.readFileSync(path.join(root, "scripts/prepare-freshness-runtime.mjs"))),
      executableWatcherPatchSha256: sha256Bytes(fs.readFileSync(path.join(root, "scripts/runtime-patches/bounded-executable.patch"))),
      executableWatcherInputs: Object.fromEntries(Object.entries(EXECUTABLE_INPUTS).map(([runtimeFile, sourceFile]) => [sourceFile,
        sha256Bytes(executableInputSourceBytes(runtimeFile, fs.readFileSync(path.join(root, sourceFile))))])),
      watchPlanRecordContractHash: census.summary.recordContractHash,
      watchPlanTypedAdapterContractHash: adapterContractHash,
    },
    authority: basisManifest.authority,
    regenerationRules: [
      ...basisManifest.regenerationRules,
      "A record whose source changed carries no retained native preparation; its native proof is the governed capture at admission.",
      "The successor's inputs are explicit and verified: basis manifest (commit, sha256), applied corrections, census sha256, ledger baseline (starts, prefix sha256).",
    ],
  };
}

export function withManifestDigest(body) {
  return { ...body, manifestDigest: sha256Canonical(body) };
}

// The files a checkout may change against its application snapshot: the historical builder's frozen pilot package
// (its `verifySnapshotBoundary` list, restated) plus this successor's own files.
const SNAPSHOT_ALLOWED_CHANGES = new Set([
  "src/modules/cardIncentiveRecommendation.ts", "catalog/option-b-pilot-manifest.json",
  "scripts/option-b-pilot-package.mjs", "scripts/option-b-pilot-package.test.mjs", "scripts/source-group-evidence.mjs",
  "scripts/source-group-evidence.test.mjs", "scripts/prepare-freshness-runtime.mjs", "scripts/bounded-pilot-entry.mjs",
  "scripts/bounded-pilot-entry.test.mjs", "scripts/OPTION-B-INACTIVE-INSTALLATION.md", "scripts/option-b-installation-contract.mjs",
  "scripts/option-b-installation-package.mjs", "scripts/option-b-installation-package.test.mjs", "scripts/acquisition-grant-ledger.mjs",
  "scripts/bounded-dispatch-proof.mjs", "scripts/bounded-entry.test.mjs", "scripts/bounded-executable.test.mjs",
  "scripts/bounded-native-intake.test.mjs", "scripts/bounded-native-loader.mjs", "scripts/bounded-selection.test.mjs",
  "scripts/frozen-pilot-application.mjs", "scripts/option-b-protected-selection.mjs",
  "scripts/rewards-native-record-consumer-compiler.mjs", "scripts/native-reviewed-candidate-custody.mjs",
  "scripts/test-helpers/disposable-native-rewards.mjs", "scripts/test-helpers/bounded-offline.mjs",
  "scripts/runtime-patches/bounded-pilot.patch", "scripts/runtime-patches/bounded-executable.patch",
  "scripts/runtime-patches/bounded-executable/authorization.mjs", "scripts/runtime-patches/bounded-executable/campaign.mjs",
  "scripts/runtime-patches/bounded-executable/offline-network.mjs",
  "scripts/option-b-pilot-package-successor.mjs", "scripts/option-b-pilot-package-successor.test.mjs",
  "scripts/option-b-pilot-package-successor.ledger.test.mjs", "scripts/test-fixtures/pr3-successor/test-rehearsal-observations.json",
  "scripts/test-fixtures/pr3-successor/test-rehearsal-ledger.jsonl",
  "scripts/stage-b-allowance.mjs", "scripts/stage-b-allowance.test.mjs",
  "catalog/option-b-pilot-manifest-two-record.json",
]);
const POLICY_ASSERTION_KEYS = ["fieldPath", "fieldPattern", "proofUnit", "role", "type", "valueHash"].join();
const UNTRACKED_IGNORED = (name) => name === ".roomodes" || name.startsWith(".roo/") || name.startsWith(".local-test-logs/");
// The three modules the exact qualification harness writes into its own implementation checkout (the same set
// `freshness-exact-tuple.mjs` admits as GENERATED). They are tolerated only when the caller is one of those generated
// selectors (`exactHarnessGenerated`), and only while untracked; the operational selector never passes the flag.
export const EXACT_HARNESS_GENERATED_FILES = Object.freeze([
  "scripts/disposable-option-b-installation-contract.mjs",
  "scripts/disposable-option-b-protected-selection.mjs",
  "scripts/disposable-mismatch-selector.mjs",
]);

/** The historical snapshot rule: the snapshot commit exists, is this checkout's ancestor, and only package files differ. */
export function verifySuccessorSnapshotBoundary(applicationSnapshotCommit, { root = ROOT, exactHarnessGenerated = false } = {}) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try { git("cat-file", "-e", applicationSnapshotCommit + "^{commit}"); } catch { fail("SUCCESSOR_SNAPSHOT_UNKNOWN", applicationSnapshotCommit); }
  try { git("merge-base", "--is-ancestor", applicationSnapshotCommit, "HEAD"); } catch { fail("SUCCESSOR_SNAPSHOT_NOT_ANCESTOR", applicationSnapshotCommit); }
  const generated = (name) => exactHarnessGenerated === true && EXACT_HARNESS_GENERATED_FILES.includes(name);
  const changed = [...git("diff", "--name-only", applicationSnapshotCommit).trim().split("\n"),
    ...git("ls-files", "--others", "--exclude-standard").trim().split("\n").filter((name) => !generated(name))]
    .filter(Boolean).filter((name) => !UNTRACKED_IGNORED(name));
  const outside = changed.filter((name) => !SNAPSHOT_ALLOWED_CHANGES.has(name));
  if (outside.length) fail("SUCCESSOR_SNAPSHOT_BOUNDARY", outside.slice(0, 5).join(","));
}

/** Rebuilds a successor manifest from the inputs it records and requires the same digest and an in-envelope ledger. */
export async function validateSuccessorPilotManifest(manifest, { basis, corrections, root = ROOT, exactHarnessGenerated = false, ...options } = {}) {
  const { manifestDigest, ...body } = manifest;
  if (manifestDigest !== sha256Canonical(body) || body.preparationQualification?.builder !== SUCCESSOR_BUILDER_ID) {
    fail("SUCCESSOR_MANIFEST_DIGEST_MISMATCH");
  }
  verifySuccessorSnapshotBoundary(body.applicationSnapshotCommit, { root, exactHarnessGenerated });
  const rebuilt = await buildSuccessorPilotManifestBody({
    applicationSnapshotCommit: body.applicationSnapshotCommit, preparedAt: body.preparedAt,
    basis: basis ?? { commit: body.preparationQualification.basisCommit, sha256: body.preparationQualification.basisManifestSha256 },
    scope: body.preparationQualification.pilotScope,
    corrections: corrections ?? body.preparationQualification.appliedCorrections.map((row) => row.file),
    censusSha256: body.inputs.operationalCensusSha256,
    ledgerBaseline: { starts: body.accounting.baselineStarts, prefixSha256: body.accounting.baselineLedgerHash },
    root, ...options,
  });
  // The one field an exact-lane derivation adds (its tuple reference, verified by the exact harness) is carried through;
  // every other field must rebuild exactly.
  const carried = Object.hasOwn(body, "localMaintenanceTuple") ? { ...rebuilt, localMaintenanceTuple: body.localMaintenanceTuple } : rebuilt;
  if (sha256Canonical(carried) !== manifestDigest) fail("SUCCESSOR_MANIFEST_INPUTS_DRIFTED");
  const state = acquisitionState(body.accounting.ledgerPath);
  const consumed = state.starts - body.accounting.baselineStarts;
  if (consumed < 0 || consumed > body.accounting.maximumPilotStarts) fail("SUCCESSOR_LEDGER_OUTSIDE_ENVELOPE");
  return { manifestDigest, pilotStartsConsumed: consumed };
}

function writeExclusive(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const descriptor = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(descriptor, serialize(value)); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

export async function runSuccessorPilotPackage(args = process.argv.slice(2)) {
  const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const manifestPath = path.resolve(option("manifest") || fail("SUCCESSOR_USAGE", "--manifest=<path>"));
  if (args.includes("--prepare")) {
    const starts = Number(option("baseline-starts"));
    const state = acquisitionState(APPROVED_ACQUISITION_LEDGER);
    // Prepared only at the ledger's current, intact state: the baseline is the ledger as it is now, verified.
    const lines = fs.readFileSync(APPROVED_ACQUISITION_LEDGER, "utf8").split("\n").length - 1;
    if (!state.accountingKnown || state.starts !== starts || lines !== starts) {
      fail("SUCCESSOR_BASELINE_NOT_CURRENT", `ledger at ${state.starts} starts, ${lines} lines`);
    }
    const manifest = withManifestDigest(await buildSuccessorPilotManifestBody({
      applicationSnapshotCommit: option("application-snapshot"), preparedAt: new Date().toISOString(),
      basis: { commit: option("basis-commit"), sha256: option("basis-sha256") },
      corrections: (option("corrections") || "").split(",").filter(Boolean),
      censusSha256: option("census-sha256"),
      ledgerBaseline: { starts, prefixSha256: option("baseline-sha256") },
      scope: option("scope"),
    }));
    // Unreachable while the command line never grants TEST authority; kept so a TEST manifest can never be written.
    if (manifest.evidenceAuthority === "TEST_ONLY_NOT_FOR_PREPARATION") fail("SUCCESSOR_TEST_MANIFEST_NOT_WRITTEN");
    writeExclusive(manifestPath, manifest);
    process.stdout.write(serialize({ manifestPath, manifestDigest: manifest.manifestDigest, accounting: manifest.accounting }));
    return;
  }
  if (!args.includes("--check")) fail("SUCCESSOR_USAGE", "--prepare or --check");
  process.stdout.write(serialize(await validateSuccessorPilotManifest(readJson(manifestPath))));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runSuccessorPilotPackage();
}
