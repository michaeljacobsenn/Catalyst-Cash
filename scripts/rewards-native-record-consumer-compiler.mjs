// Candidate preparation compiler. Never opens a ledger, authenticates remotely,
// signs, adopts trust or writes runtime files.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL, fileURLToPath } from "node:url";
import {
  isCanonicalIso, isHash, sha256Bytes, sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  resolveRewardsReceiptRow, loadRewardsEvidenceReceiptInputs, restrictedProgramCurrencyMismatch,
} from "./generate-rewards-evidence-receipt.mjs";
import {
  buildRewardsEvidenceTargets, evaluateRewardsSemanticEvidence, getRewardsSurfaceContractHash,
} from "./catalog-rewards-evidence-audit.mjs";
import { encodeNormalizedEvidenceCapture, REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";
import { nativeDerivedProvenanceType } from "../shared/catalogValueHash.js";
import { canonicalRewardsRecordParts } from "./catalog-decision-record-values.mjs";
import { buildTypedRecordProofPolicy } from "./catalog-typed-record-adapters.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { reconcileNativeRewardsBindings } from "./rewards-native-binding-reconciliation.mjs";
import { sourceVisibleHtmlParserClosure } from "./runtime-patches/source-visible-html.mjs";
import { REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";
import { a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCHIVE_HASH = "760ec279a8f5ced002c702966ac9a220cdaef84d2705a11942d8bc0c799f8988";
// The one reviewed change to the accepted verifier: rendered record-proof locators (version 4)
// and the internal review-date locator. Its two files are pinned; a verifier is either the
// archive exactly, or the archive with exactly this patch, its successor layer and the reviewed
// registration package (the verifier production prepares) — never a mixture.
const RECORD_PROOF_PINS_HASH = "feaf651dda65f24ad50448f716da00b9687760d4ec912ed7e0a5a04e37fe0e6b";
// Its successor layer (S3b): the reader reads every page through the one shared HTML5
// interpretation, and record control hands it the capture so rival names are counted in the
// interpretation's competition views. A patched verifier must carry the whole layer (both patched
// files, the interpreter and the parser closure); the rendered files it supersedes are refused,
// so no path accepted here reads a capture with the regular-expression reader.
const SOURCE_VISIBLE_HTML_PINS_HASH = "b81d7b8094dc144dcda72fae9a05ebc055eb6c717fc828be4ff9e2638c9942a8";
const LAYER_FILES = Object.freeze({ "lib/catalog-record-html-proof.mjs": "reader", "lib/record-control.mjs": "recordControl" });
const REVIEWED_REGISTRATION_GATEWAY_SHA256 = "97122b0450d783307d67f5a72e9c84d4590b06cda86b39cfc531df2db5b40050";
const REVIEWED_REGISTRATION_MANIFEST_SHA256 = "a04ce951eade936acac9881fa33ac8d09ce618d4f1b497af67b1cb1a6f9b6424";
const TEST_REPLAY_MANIFEST_SHA256 = "82d77b8fffd5e6725e8097ff7580e2775c652cf26ab02bce27e694db4abf5217";
const REVIEWED_REGISTRATION_ROOT_SHA256 = "d8bde86b9f27dbfdbb15ebb1f057852f9225aeaf5be8ed1257bfad11fb30cf13";
const TEST_REPLAY_ROOT_SHA256 = "2a1d9e4d0f18626edc4b0cfd14809790ab0841bdc84931d04ebc00db44718627";
const REVIEWED_CANDIDATE_SHA256 = "7949f6b3524112ff0fbdebeae027fb4290b3310d7134cf028f327e1ac6abb9a8";
const TEST_CANDIDATE_SHA256 = "79a6423dcaf4df712d5e9c316064d957f7f56fbe935011c90e0aa7ca9aab9f81";
const AUTHENTICATED_RELEASES = new WeakMap();
const UNRESOLVED_POLICY_DEBT_RECORD_IDS = new Set([
  "rewards-card:costco-anywhere-visa-business-card-by-citi",
  "rewards-card:costco-anywhere-visa-card-by-citi",
]);
const COLLECTION_KINDS = {
  "host-approvals.json": "HOST_APPROVALS",
  "host-attestations.json": "HOST_ATTESTATIONS",
  "judge-acknowledgements.json": "JUDGE_ACKNOWLEDGEMENTS",
  "official-host-approval-sets.json": "OFFICIAL_HOST_APPROVAL_SETS",
  "receipt-bindings.json": "RECORD_BINDINGS",
  "transport-provenance-receipts.json": "TRANSPORT_PROVENANCE_RECEIPTS",
};

// Deterministic packaging only: preserve original signed objects byte-for-byte.
// This document is NOT a capability and is NOT authentication.
export function buildNativeRewardsBridgeCandidate({
  generatedAt, recordContractHash, manifestId, provenance, collections, contentArtifacts = [],
}) {
  if (!isCanonicalIso(generatedAt) || !isHash(recordContractHash)
    || !/^[A-Za-z0-9._:-]{3,128}$/.test(manifestId || "")
    || Object.keys(collections || {}).sort().join("|") !== Object.keys(COLLECTION_KINDS).sort().join("|")
    || Object.values(collections).some((rows) => !Array.isArray(rows))) {
    throw new TypeError("native bridge construction inputs invalid");
  }
  const bindings = collections["receipt-bindings.json"];
  const pins = ["sourceRegistryCanonicalHash", "watcherRuntimePackageRootHash",
    "officialHostRoleTrustStoreCanonicalHash", "watcherTransportTrustStoreCanonicalHash"];
  if (Object.keys(provenance || {}).sort().join("|") !== [...pins].sort().join("|")
    || pins.some((key) => bindings.length ? !isHash(provenance[key]) : provenance[key] !== null)) {
    throw new TypeError("native bridge provenance pins invalid");
  }
  const artifacts = Object.entries(COLLECTION_KINDS).map(([name, kind]) => ({
    name, kind, bytes: Buffer.from(JSON.stringify(collections[name], null, 2) + "\n"),
  }));
  for (const artifact of contentArtifacts) {
    if (!/^(?:captures\/[a-f0-9]{64}\.bin|(?:extracts|record-extracts)\/[a-f0-9]{64}\.txt)$/.test(artifact.name)
      || !Buffer.isBuffer(artifact.bytes) || artifact.bytes.length < 1
      || !artifact.name.includes(sha256Bytes(artifact.bytes))) {
      throw new TypeError("native bridge content artifact invalid");
    }
    artifacts.push({
      ...artifact, kind: artifact.name.startsWith("captures/") ? "SOURCE_CAPTURE"
        : artifact.name.startsWith("record-extracts/") ? "RECORD_DERIVED_EXTRACT" : "SOURCE_EXTRACT",
    });
  }
  artifacts.sort((left, right) => left.name < right.name ? -1 : 1);
  if (new Set(artifacts.map((artifact) => artifact.name)).size !== artifacts.length) {
    throw new TypeError("native bridge artifact duplicate");
  }
  const embedded = artifacts.map(({ name, kind, bytes }) => ({
    name, kind, bytesHash: sha256Bytes(bytes), byteLength: bytes.length,
    encoding: "base64", bytesBase64: bytes.toString("base64"),
  }));
  const metadata = embedded.map(({ name, kind, bytesHash, byteLength }) => ({ name, kind, bytesHash, byteLength }));
  const manifestBase = {
    schemaVersion: 1, type: "catalog-record-watch-manifest", manifestId, generatedAt,
    recordContractHash, artifacts: metadata, artifactSetHash: sha256Canonical(metadata),
  };
  const watchManifest = { ...manifestBase, manifestCanonicalHash: sha256Canonical(manifestBase) };
  const base = {
    schemaVersion: 4, type: "catalog-record-receipt-bridge", generatedAt, recordContractHash,
    watchManifestCanonicalHash: watchManifest.manifestCanonicalHash, watchManifest,
    ...provenance, artifacts: embedded, bindingCount: bindings.length,
    bindingSetHash: sha256Canonical(bindings),
  };
  return { ...base, bundleCanonicalHash: sha256Canonical(base) };
}

function verifyAcceptedRuntimeBytes(runtimeRoot) {
  const archive = fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/base-runtime.json.gz"));
  if (sha256Bytes(archive) !== ARCHIVE_HASH) throw new TypeError("accepted native runtime archive drift");
  const pinBytes = fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/record-proof-rendered.pins.json"));
  if (sha256Bytes(pinBytes) !== RECORD_PROOF_PINS_HASH) throw new TypeError("accepted record proof patch pins drift");
  const patched = JSON.parse(pinBytes);
  const layerBytes = fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/source-visible-html.pins.json"));
  if (sha256Bytes(layerBytes) !== SOURCE_VISIBLE_HTML_PINS_HASH) throw new TypeError("accepted source-visible HTML layer pins drift");
  const layer = JSON.parse(layerBytes);
  for (const [relative, name] of Object.entries(LAYER_FILES)) {
    if (layer[name].before !== patched[relative].after) throw new TypeError("source-visible HTML layer does not start from the rendered " + relative);
  }
  const root = fs.realpathSync(runtimeRoot);
  if (root !== path.resolve(runtimeRoot)) throw new TypeError("native verifier root symlink");
  const variants = new Set();
  let registration = false;
  let testReplay = false;
  let layerFiles = 0;
  for (const [relative, encoded] of JSON.parse(zlib.gunzipSync(archive))) {
    const file = path.join(root, relative);
    if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) {
      throw new TypeError("native verifier bytes drift: " + relative);
    }
    const actual = sha256Bytes(fs.readFileSync(file));
    const archived = sha256Bytes(Buffer.from(encoded, "base64"));
    if (Object.hasOwn(patched, relative) && patched[relative].before !== archived) {
      throw new TypeError("accepted record proof patch does not start from the archive: " + relative);
    }
    if (actual === archived) {
      if (Object.hasOwn(patched, relative)) variants.add("ARCHIVE");
    } else if (Object.hasOwn(LAYER_FILES, relative) && actual === layer[LAYER_FILES[relative]].after) {
      variants.add("RECORD_PROOF_RENDERED");
      layerFiles += 1;
    } else if (Object.hasOwn(LAYER_FILES, relative) && actual === patched[relative].after) {
      throw new TypeError("native verifier carries the superseded pre-interpretation " + relative);
    } else if (Object.hasOwn(patched, relative) && actual === patched[relative].after) {
      variants.add("RECORD_PROOF_RENDERED");
    } else if (relative === "lib/proposal-gateway.mjs" && actual === REVIEWED_REGISTRATION_GATEWAY_SHA256) {
      registration = true;
    } else if (relative === "lib/candidate-capture.mjs" && actual === REVIEWED_CANDIDATE_SHA256) {
      registration = true;
    } else if (relative === "lib/candidate-capture.mjs" && actual === TEST_CANDIDATE_SHA256) {
      registration = true;
      testReplay = true;
    } else if (relative === "runtime-package-manifest-v19.1.json"
      && [REVIEWED_REGISTRATION_MANIFEST_SHA256, TEST_REPLAY_MANIFEST_SHA256].includes(actual)) {
      registration = true;
      testReplay = actual === TEST_REPLAY_MANIFEST_SHA256;
    } else {
      throw new TypeError("native verifier bytes drift: " + relative);
    }
  }
  if (variants.size !== 1) throw new TypeError("native verifier mixes archive and patched record proof files");
  if (variants.has("RECORD_PROOF_RENDERED")) {
    if (layerFiles !== Object.keys(LAYER_FILES).length) throw new TypeError("native verifier carries part of the shared HTML interpretation layer");
    verifyInterpretationFiles(root, layer);
  }
  if (registration && !variants.has("RECORD_PROOF_RENDERED")) throw new TypeError("native registration verifier lacks the shared HTML interpretation");
  if (registration) {
    const manifestBytes = fs.readFileSync(path.join(root, "runtime-package-manifest-v19.1.json"));
    const manifestHash = sha256Bytes(manifestBytes);
    const expectedManifest = testReplay ? TEST_REPLAY_MANIFEST_SHA256 : REVIEWED_REGISTRATION_MANIFEST_SHA256;
    const expectedRoot = testReplay ? TEST_REPLAY_ROOT_SHA256 : REVIEWED_REGISTRATION_ROOT_SHA256;
    if (manifestHash !== expectedManifest) throw new TypeError("native registration package variant is mixed");
    const manifest = JSON.parse(manifestBytes);
    const actualFiles = [];
    const walk = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        const relative = path.relative(root, file).split(path.sep).join("/");
        if (relative === "runtime-package-manifest-v19.1.json") continue;
        if (entry.isSymbolicLink() || !(entry.isDirectory() || entry.isFile())) {
          throw new TypeError("native registration package contains unsafe entry");
        }
        if (entry.isDirectory()) walk(file);
        else actualFiles.push({ path: relative, byteLength: fs.statSync(file).size,
          sha256: sha256Bytes(fs.readFileSync(file)) });
      }
    };
    walk(root);
    actualFiles.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    if (manifest.rootHash !== expectedRoot || manifest.fileCount !== actualFiles.length
      || JSON.stringify(manifest.files) !== JSON.stringify(actualFiles)
      || sha256Bytes(Buffer.from(JSON.stringify(actualFiles))) !== expectedRoot) {
      throw new TypeError("native registration package complete inventory differs from reviewed root");
    }
  }
  return root;
}

// The interpreter and every file of its parser closure, exactly as pinned, beside the patched reader.
function verifyInterpretationFiles(root, layer) {
  const interpreter = path.join(root, "lib/source-visible-html.mjs");
  if (!fs.lstatSync(interpreter).isFile() || sha256Bytes(fs.readFileSync(interpreter)) !== layer.interpreter) {
    throw new TypeError("native verifier interpreter differs from the reviewed layer");
  }
  const closureBytes = fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/source-visible-html.closure.json"));
  if (sha256Bytes(closureBytes) !== layer.closure) throw new TypeError("accepted parser closure pin drift");
  const closure = JSON.parse(closureBytes);
  if (sourceVisibleHtmlParserClosure(path.join(root, "node_modules")).closureSha256 !== closure.closureSha256) {
    throw new TypeError("native verifier parser closure differs from the reviewed layer");
  }
}

export async function resolveReviewedNativeCandidate() {
  const { resolveReviewedCandidateCustody } = await import("./native-reviewed-candidate-custody.mjs");
  return resolveReviewedCandidateCustody();
}

export async function verifiedReviewedCandidateRoot(reviewedCandidate) {
  const { verifyReviewedCandidate } = await import("./disposable-governed-tuple.mjs");
  const reviewed = await verifyReviewedCandidate({ candidateRoot: reviewedCandidate.candidateRoot, implementationRoot: ROOT });
  if (reviewed.rootHash !== reviewedCandidate.candidateRootHash) throw new TypeError("reviewed complete candidate root mismatch");
  return reviewed.rootHash;
}

export function verifyBoundedNativeCohort(bindings, dispatchProof) {
  const selected = dispatchProof?.selectedRecords;
  if (!Array.isArray(bindings) || !Array.isArray(selected)
    || a6PilotScopeNameForRecords(selected.map((record) => record?.recordId)) === null
    || dispatchProof.selectedRecordSetHash !== sha256Canonical(selected)
    || bindings.length !== selected.length) {
    throw new TypeError("bounded native cohort must contain exactly one approved scope's selected records");
  }
  const expected = new Map();
  for (const record of selected) {
    const key = record.surfaceId + "\0" + record.recordId;
    if (expected.has(key) || record.surfaceId !== "REWARDS_CATALOG") {
      throw new TypeError("bounded native cohort selection is duplicated or outside rewards");
    }
    expected.set(key, record);
  }
  const seen = new Set();
  for (const binding of bindings) {
    const key = binding?.surfaceId + "\0" + binding?.recordId;
    const record = expected.get(key);
    if (!record || seen.has(key) || binding.recordValueHash !== record.recordValueHash
      || binding.proofTargetHash !== record.proofTargetHash || !Array.isArray(binding.sources)
      || binding.sources.length !== 1 || binding.sources[0].url !== record.sourceUrl) {
      throw new TypeError("bounded native cohort differs from the exact manifest record contract");
    }
    seen.add(key);
  }
  if (seen.size !== expected.size) throw new TypeError("bounded native cohort is incomplete");
  return Object.freeze({ recordCount: seen.size, selectedRecordSetHash: dispatchProof.selectedRecordSetHash });
}

// Caller supplies the EXISTING read-only governed ledger handle with protected
// pins. The fixed full verifier must authenticate the entire release; an agent
// verdict, hash-only bridge or selected signing-stage proof cannot substitute.
export async function intakeAuthenticatedNativeRewardsRelease(options = {}) {
  const { nativeRuntimeRoot, releaseDirectory, ledger, appSnapshotCommit, asOf, boundedDispatchIntake } = options;
  const boundedDispatchIntakeSupplied = Object.hasOwn(options, "boundedDispatchIntake");
  if (!ledger?.db || !isCanonicalIso(asOf) || !/^[a-f0-9]{40}$/.test(appSnapshotCommit || "")) {
    throw new TypeError("real governed ledger, snapshot and current clock required");
  }
  const root = verifyAcceptedRuntimeBytes(nativeRuntimeRoot);
  const { CatalogLedger } = await import(pathToFileURL(path.join(root, "lib/control-plane.mjs")));
  if (!(ledger instanceof CatalogLedger)) throw new TypeError("native CatalogLedger identity required");
  const { readCatalogRecordRelease } = await import(pathToFileURL(path.join(root, "lib/record-control.mjs")));
  const release = readCatalogRecordRelease({
    ledger, directory: releaseDirectory, expectedAppCommit: appSnapshotCommit, now: new Date(asOf),
  });
  verifyAcceptedRuntimeBytes(root);
  if (!release.receiptBridge || !release.receiptProof
    || release.receiptProof.rawEvidenceNumerator !== release.receiptBridge.bindings.length) {
    throw new TypeError("full native authenticated release proof unavailable");
  }
  const internal = structuredClone({
    bridge: release.receiptBridge.document,
    bindings: release.receiptBridge.bindings,
    embedded: [...release.receiptBridge.embedded].map(([name, entry]) => [name, Buffer.from(entry.bytes)]),
  });
  internal.ledger = ledger;
  if (boundedDispatchIntakeSupplied) {
    const { verifyBoundedDispatchIntake } = await import('./bounded-dispatch-proof.mjs');
    const receipts = JSON.parse(Buffer.from(
      internal.embedded.find(([name]) => name === 'transport-provenance-receipts.json')[1],
    ).toString('utf8'));
    internal.boundedDispatchProof = verifyBoundedDispatchIntake({ ...boundedDispatchIntake, receipts,
      catalogLedger: ledger, trustStore: ledger.watcherTransportTrustStore });
    internal.boundedNativeCohort = verifyBoundedNativeCohort(internal.bindings, internal.boundedDispatchProof);
  }
  const capability = Object.freeze({
    type: "authenticated-native-rewards-preparation", operationalAuthorization: false,
    appSnapshotCommit, manifestDigest: internal.boundedDispatchProof?.manifestDigest ?? null, asOf,
    bridgeHash: release.receiptBridge.document.bundleCanonicalHash, nativeReleaseId: release.manifest.releaseId,
  });
  internal.readRelease = readCatalogRecordRelease;
  internal.runtimeRoot = root;
  internal.releaseDirectory = releaseDirectory;
  AUTHENTICATED_RELEASES.set(capability, internal);
  return capability;
}

export { reconcileNativeRewardsBindings };
export function authenticatedNativeRuntimeRootHash(capability) {
  const native = AUTHENTICATED_RELEASES.get(capability);
  if (!native) throw new TypeError("full authenticated native release capability required");
  return null;
}

export function authenticatedBoundedReleaseIdentity(capability) {
  const native = AUTHENTICATED_RELEASES.get(capability);
  const proof = native?.boundedDispatchProof;
  if (!native || !proof || proof.manifestDigest !== capability.manifestDigest
    || proof.appSnapshotCommit !== capability.appSnapshotCommit) {
    throw new TypeError("authenticated bounded dispatch proof required");
  }
  return Object.freeze({ appSnapshotCommit: capability.appSnapshotCommit, manifestDigest: capability.manifestDigest,
    boundedDispatchProof: structuredClone(proof) });
}

/**
 * The REWARDS_CATALOG contract hash a compiled receipt names. It is the current contract's, and the canonical
 * artifact must name the same one: the rule the audit (`catalog-rewards-evidence-audit.mjs:2336`) and the receipt
 * generator (`generate-rewards-evidence-receipt.mjs:85`) apply. The app accepts a receipt only under its bundled
 * receipt's hash (`src/modules/rewardsEvidenceRuntime.js:182`), so that must agree too. Never copied from the
 * artifact unchecked (PR1 residual): a mismatch refuses the whole compile, before any row is built, instead of
 * reaching the app.
 */
export function compiledSurfaceContractHash(artifact, currentHash = getRewardsSurfaceContractHash(),
  bundledHash = REWARDS_EVIDENCE_RECEIPT.surfaceContractHash) {
  if (!isHash(currentHash) || bundledHash !== currentHash
    || !artifact || typeof artifact !== "object" || artifact.surfaceContractHash !== currentHash) {
    throw new TypeError("rewards evidence artifact surfaceContractHash does not match the current REWARDS_CATALOG contract");
  }
  return currentHash;
}

export async function compileAuthenticatedNativeRewardsConsumerReceipt({
  capability, asOf = new Date().toISOString(),
}) {
  const native = AUTHENTICATED_RELEASES.get(capability);
  if (!native) throw new TypeError("full authenticated native release capability required");
  if (!isCanonicalIso(asOf) || Date.parse(asOf) < Date.parse(capability.asOf)
    || Date.parse(asOf) - Date.parse(capability.asOf) > 300_000) {
    throw new TypeError("native preparation capability older than five minutes");
  }
  verifyAcceptedRuntimeBytes(native.runtimeRoot);
  const currentRelease = native.readRelease({
    ledger: native.ledger, directory: native.releaseDirectory,
    expectedAppCommit: capability.appSnapshotCommit, now: new Date(asOf),
  });
  if (currentRelease.receiptBridge.document.bundleCanonicalHash !== capability.bridgeHash) {
    throw new TypeError("authenticated native release changed before compilation");
  }
  verifyAcceptedRuntimeBytes(native.runtimeRoot);
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
  const inventory = resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG));
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map((target) => [target.cardName, target]));
  // The compiled receipt names the identity of the evaluator that replays each capture here.
  const receipt = { schemaVersion: 2, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    generatedAt: asOf, freshnessSlaDays: 1,
    surfaceContractHash: compiledSurfaceContractHash(loadRewardsEvidenceReceiptInputs(ROOT).artifact), rows: {} };
  const plan = await buildCatalogRecordWatchPlan({ generatedAt: asOf });
  const embedded = new Map(native.embedded.map(([name, bytes]) => [name, Buffer.from(bytes)]));
  const reconciliation = reconcileNativeRewardsBindings({ bindings: native.bindings, plan, asOf });
  const compiledBindings = reconciliation.bindings;
  const nativeByKey = new Map(compiledBindings.map((binding) => [
    binding.surfaceId + "\0" + binding.recordId, binding,
  ]));
  const outcomes = [];
  const restrictedCurrencyMismatch = new Set();
  const selectedRecords = native.boundedDispatchProof?.selectedRecords;
  const boundedCohort = native.boundedDispatchProof !== undefined;
  if (boundedCohort && (!Array.isArray(selectedRecords)
    || a6PilotScopeNameForRecords(selectedRecords.map((record) => record?.recordId)) === null)) {
    throw new TypeError("exact selected native cohort required for compilation");
  }
  const selectedByKey = boundedCohort
    ? new Map(selectedRecords.map((record) => [record.surfaceId + "\0" + record.recordId, record]))
    : new Map(plan.records.filter((record) => record.surfaceId === "REWARDS_CATALOG"
      && nativeByKey.has(record.surfaceId + "\0" + record.recordId))
      .map((record) => [record.surfaceId + "\0" + record.recordId, record]));
  if (boundedCohort && (selectedByKey.size !== selectedRecords.length || [...selectedByKey.values()].some((record) =>
    record.surfaceId !== "REWARDS_CATALOG"))) {
    throw new TypeError("selected native cohort must contain distinct rewards records of one approved scope");
  }
  for (const record of selectedByKey.values()) {
    const cardName = Object.keys(catalog.REWARDS_CATALOG).find((candidate) =>
      "rewards-card:" + candidate.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
        .replace(/&/g, " and ").replace(/\+/g, " plus ").toLowerCase()
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") === record.recordId);
    const target = targets.get(cardName);
    const binding = nativeByKey.get(record.surfaceId + "\0" + record.recordId);
    const source = binding?.sources?.[0];
    const raw = source && embedded.get("captures/" + source.captureHash + ".bin");
    if (!target || !binding || !raw || source.url !== target.sourceUrl
      || Date.parse(binding.expiresAt) <= Date.parse(asOf)
      || UNRESOLVED_POLICY_DEBT_RECORD_IDS.has(record.recordId)) continue;
    const semantic = evaluateRewardsSemanticEvidence(cardName, target.claims, raw, source.captureMediaType,
      { includeNormalizedCapture: true });
    if (semantic.semanticStatus !== "VERIFIED" || !semantic.normalizedCapture) continue;
    const resolved = resolveRewardsReceiptRow(catalog.REWARDS_CATALOG, cardName);
    // Never certify a merchant-restricted program's card as cash (or any other currency).
    if (restrictedProgramCurrencyMismatch(resolved.row, resolved.inheritanceChain)) {
      restrictedCurrencyMismatch.add(record.recordId);
      continue;
    }
    receipt.rows[cardName] = { claimSetHash: target.claimSetHash, contentHash: semantic.contentHash,
      evidenceCaptureHash: encodeNormalizedEvidenceCapture(semantic.normalizedCapture).captureHash,
      ...(resolved.inheritanceChain.length > 1 ? { inheritanceChain: resolved.inheritanceChain } : {}),
      observedAt: binding.observedAt, provedClaimIds: semantic.claimResults.map((claim) => claim.claimId).sort(),
      resolvedRow: resolved.row, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash };
  }
  if (Object.keys(receipt.rows).length > selectedByKey.size) {
    throw new TypeError("compiled receipt contains a non-selected record");
  }
  for (const [cardName, row] of Object.entries(receipt.rows)) {
    const recordValue = canonicalRewardsRecordParts(catalog.REWARDS_CATALOG, cardName).recordValue;
    const record = plan.records.find((candidate) => candidate.surfaceId === "REWARDS_CATALOG"
      && candidate.recordValueHash === sha256Canonical(recordValue));
    const policy = buildTypedRecordProofPolicy({
      surfaceId: "REWARDS_CATALOG", recordId: record.recordId, value: recordValue, tombstone: false,
    }, { adapterContractHash: plan.typedAdapterContractHash });
    const binding = nativeByKey.get(record.surfaceId + "\0" + record.recordId);
    const errors = [];
    if (!binding || binding.recordValueHash !== record.recordValueHash
      || binding.adapterId !== record.adapterId || binding.adapterContractHash !== record.adapterContractHash
      || binding.proofTargetHash !== policy.proofTargetHash || binding.sources.length !== 1) {
      errors.push("NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH");
    } else {
      const assertions = new Map(binding.assertions.map((assertion) => [assertion.proofUnit, assertion]));
      if (assertions.size !== policy.requiredAssertions.length
        || policy.requiredAssertions.some((expected) => {
          const actual = assertions.get(expected.proofUnit);
          return !actual || actual.fieldPath !== expected.fieldPath || actual.valueHash !== expected.valueHash
            || actual.role !== expected.role || actual.type !== expected.type;
        })) errors.push("NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH");
      const source = binding.sources[0], raw = embedded.get("captures/" + source.captureHash + ".bin");
      const target = targets.get(cardName);
      if (!raw || sha256Bytes(raw) !== source.captureHash || source.url !== target.sourceUrl
        || source.observedAt !== row.observedAt || binding.observedAt !== row.observedAt
        || Date.parse(binding.expiresAt) <= Date.parse(asOf)
        || Date.parse(binding.expiresAt) - Date.parse(binding.observedAt) > 86_400_000
        || binding.sourceAuthority !== record.sourceAuthority) {
        errors.push("NATIVE_TO_SEMANTIC_SOURCE_OR_LIFECYCLE_MISMATCH");
      } else {
        const { normalizedCapture, ...semantic } = evaluateRewardsSemanticEvidence(
          cardName, target.claims, raw, source.captureMediaType, { includeNormalizedCapture: true });
        if (semantic.semanticStatus !== "VERIFIED" || semantic.contentHash !== row.contentHash
          || encodeNormalizedEvidenceCapture(normalizedCapture).captureHash !== row.evidenceCaptureHash) {
          errors.push("NATIVE_TO_SEMANTIC_CAPTURE_REPLAY_MISMATCH");
        }
      }
      if (errors.length === 0) {
        const redirectHosts = [
          ...source.redirectHosts.slice(0, -1),
          new URL(source.finalUrl).hostname,
        ];
        const hosts = [...new Set([new URL(source.url).hostname,
          new URL(source.finalUrl).hostname, ...redirectHosts])].sort();
        // Preserve original native object/hash domains separately. These are
        // DERIVED attestations from fully verified same-wire approvals, never
        // renamed native signed packets or retroactive signed transports.
        row.recordEvidenceBinding = {
          schemaVersion: 1, adapterId: receipt.algorithmVersion, surfaceId: record.surfaceId,
          recordId: record.recordId, recordValueHash: record.recordValueHash, proofTargetHash: row.rowFactHash,
          observedAt: row.observedAt, expiresAt: binding.expiresAt, sourceAuthority: binding.sourceAuthority,
          sources: [{
            url: source.url, finalUrl: source.finalUrl, contentHash: row.contentHash,
            captureHash: row.evidenceCaptureHash, observedAt: row.observedAt,
            redirectHosts,
          }],
          coveredProofUnits: ["identity:product", ...row.provedClaimIds.map((id) => "claim:" + id),
            "receipt:observedAt", "receipt:sourceAuthority", "receipt:sourcePolicy"].sort(),
          officialHostAttestations: hosts.map((hostname) => ({
            hostname, reviewedBy: "catalog-independent-safety-net", approvedBy: "catalog-maintenance-judge",
            evidenceHash: row.contentHash,
          })),
        };
        row.recordEvidenceProvenance = {
          schemaVersion: 1, type: nativeDerivedProvenanceType(receipt.algorithmVersion),
          nativeBridgeHash: capability.bridgeHash, nativeBindingHash: sha256Canonical(binding),
          runtimeBindingHash: sha256Canonical(row.recordEvidenceBinding),
          nativeSource: source, semanticContentHash: row.contentHash,
          semanticCaptureHash: row.evidenceCaptureHash, nativeProofTargetHash: binding.proofTargetHash,
        };
      }
    }
    if (UNRESOLVED_POLICY_DEBT_RECORD_IDS.has(record.recordId)) errors.push("POLICY_DEBT_COSTCO_PARSER_BINDING_UNRESOLVED");
    outcomes.push({ cardName, recordId: record.recordId, runtimeBindingPrepared: errors.length === 0, reasonCodes: errors });
  }
  const terminalByRecordId = new Set(outcomes.map((outcome) => outcome.recordId));
  for (const record of selectedByKey.values()) {
    if (terminalByRecordId.has(record.recordId)) continue;
    const cardName = Object.keys(catalog.REWARDS_CATALOG).find((candidate) =>
      "rewards-card:" + candidate.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
        .replace(/&/g, " and ").replace(/\+/g, " plus ").toLowerCase()
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") === record.recordId);
    const reconciliationOutcome = reconciliation.outcomes.find((outcome) =>
      outcome.surfaceId === record.surfaceId && outcome.recordId === record.recordId);
    outcomes.push({ cardName: cardName || null, recordId: record.recordId, runtimeBindingPrepared: false,
      reasonCodes: UNRESOLVED_POLICY_DEBT_RECORD_IDS.has(record.recordId)
        ? ["POLICY_DEBT_COSTCO_PARSER_BINDING_UNRESOLVED"]
        : restrictedCurrencyMismatch.has(record.recordId)
          ? ["RESTRICTED_PROGRAM_CURRENCY_MISMATCH"]
          : reconciliationOutcome?.reasonCodes?.length
          ? reconciliationOutcome.reasonCodes : ["NATIVE_TO_SEMANTIC_CAPTURE_OR_ASSERTION_FAILURE"] });
  }
  outcomes.sort((left, right) => left.recordId < right.recordId ? -1 : left.recordId > right.recordId ? 1 : 0);
  if (outcomes.length !== selectedByKey.size) throw new TypeError("selected compiler outcomes incomplete");
  // Preserve the exact authenticated native signed objects in one associated
  // receipt child. Final P-256 envelope signs both receipt and native closure.
  receipt.nativeRecordProofBridge = structuredClone(native.bridge);
  if (native.boundedDispatchProof) receipt.boundedDispatchProvenance = structuredClone(native.boundedDispatchProof);
  const eligibleRecordIds = new Set(outcomes.filter((outcome) => outcome.runtimeBindingPrepared)
    .map((outcome) => outcome.recordId));
  native.compiledBindings = boundedCohort
    ? compiledBindings.filter((binding) => eligibleRecordIds.has(binding.recordId))
    : [
      ...compiledBindings,
      // Rotating entries remain associated with their verified parent receipt at
      // currentness projection time. Preserve this established consumer input
      // without carrying an uncompiled base-card binding across the boundary.
      ...native.bindings.filter((binding) => binding.surfaceId === "ROTATING_CATEGORIES"),
    ];
  native.compiledReceipt = structuredClone(receipt);
  native.compiledAt = asOf;
  const eligibleRecordCount = eligibleRecordIds.size;
  return { operationalAuthorization: false, receipt: structuredClone(receipt), outcomes: structuredClone(outcomes),
    nativeReconciliation: structuredClone(reconciliation.outcomes),
    inventory,
    accounting: Object.freeze({ recordDenominator: inventory.recordDenominator, selectedRecordCount: selectedByKey.size, eligibleRecordCount,
      selectedDebtRecordCount: selectedByKey.size - eligibleRecordCount, unavailableRecordCount: inventory.recordDenominator - eligibleRecordCount }),
    nativeBridgeHash: capability.bridgeHash };
}

/**
 * The current-identity semantic view of one raw capture, evaluated exactly as FULL compilation evaluates a row:
 * the same catalog targets, evaluator and normalized-capture hash. A SCOPED day may reuse a FULL row
 * only when this view of its own bytes is VERIFIED and hashes equal to that row. Returns null when
 * the card has no reviewed target or the inputs are not bytes and a media type.
 */
export function replayRewardsSemanticCapture({ cardName, captureBytes, mediaType }) {
  if (typeof cardName !== "string" || !Buffer.isBuffer(captureBytes) || typeof mediaType !== "string") return null;
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
  const target = new Map(buildRewardsEvidenceTargets(catalog).map((candidate) => [candidate.cardName, candidate])).get(cardName);
  if (!target) return null;
  const { normalizedCapture, ...semantic } = evaluateRewardsSemanticEvidence(
    cardName, target.claims, captureBytes, mediaType, { includeNormalizedCapture: true });
  return Object.freeze({ semanticStatus: semantic.semanticStatus, contentHash: semantic.contentHash ?? null,
    evidenceCaptureHash: normalizedCapture ? encodeNormalizedEvidenceCapture(normalizedCapture).captureHash : null });
}

export function resolveCompiledNativeRecordBindings(capability, asOf) {
  if (capability == null) return { bindings: [], bridgeHash: null };
  const native = AUTHENTICATED_RELEASES.get(capability);
  if (!native || !native.compiledBindings || !isCanonicalIso(asOf)
    || Date.parse(asOf) < Date.parse(native.compiledAt)
    || Date.parse(asOf) - Date.parse(native.compiledAt) > 300_000) {
    throw new TypeError("compiled authenticated native capability required within five minutes");
  }
  const current = native.readRelease({ ledger: native.ledger, directory: native.releaseDirectory,
    expectedAppCommit: capability.appSnapshotCommit, now: new Date(asOf) });
  if (current.receiptBridge.document.bundleCanonicalHash !== capability.bridgeHash) {
    throw new TypeError("authenticated native release changed before evidence integration");
  }
  if (native.compiledReceipt?.nativeRecordProofBridge?.bundleCanonicalHash !== capability.bridgeHash) {
    throw new TypeError("authenticated native compiled receipt binding changed");
  }
  return { bindings: structuredClone(native.compiledBindings), bridgeHash: capability.bridgeHash,
    receipt: structuredClone(native.compiledReceipt) };
}
// Read-only: the accepted-runtime byte check alone, for tooling that must read a candidate
// FULL record release with the same fixed verifier and nothing else from this module.
export const verifyAcceptedNativeRuntimeRoot = verifyAcceptedRuntimeBytes;
