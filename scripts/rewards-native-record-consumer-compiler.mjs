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
  resolveRewardsReceiptRow, loadRewardsEvidenceReceiptInputs,
} from "./generate-rewards-evidence-receipt.mjs";
import {
  buildRewardsEvidenceTargets, evaluateRewardsSemanticEvidence,
} from "./catalog-rewards-evidence-audit.mjs";
import { encodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";
import { canonicalRewardsRecordParts } from "./catalog-decision-record-values.mjs";
import { buildTypedRecordProofPolicy } from "./catalog-typed-record-adapters.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCHIVE_HASH = "760ec279a8f5ced002c702966ac9a220cdaef84d2705a11942d8bc0c799f8988";
const AUTHENTICATED_RELEASES = new WeakMap();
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
  const root = fs.realpathSync(runtimeRoot);
  if (root !== path.resolve(runtimeRoot)) throw new TypeError("native verifier root symlink");
  for (const [relative, encoded] of JSON.parse(zlib.gunzipSync(archive))) {
    const file = path.join(root, relative);
    if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file
      || sha256Bytes(fs.readFileSync(file)) !== sha256Bytes(Buffer.from(encoded, "base64"))) {
      throw new TypeError("native verifier bytes drift: " + relative);
    }
  }
  return root;
}

export function verifyBoundedNativeCohort(bindings, dispatchProof) {
  const selected = dispatchProof?.selectedRecords;
  if (!Array.isArray(bindings) || !Array.isArray(selected) || selected.length !== 10
    || dispatchProof.selectedRecordSetHash !== sha256Canonical(selected)
    || bindings.length !== selected.length) {
    throw new TypeError("bounded native cohort must contain the exact ten selected records");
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
export async function intakeAuthenticatedNativeRewardsRelease({
  nativeRuntimeRoot, releaseDirectory, ledger, appSnapshotCommit, asOf, boundedDispatchIntake,
}) {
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
  const capability = Object.freeze({
    type: "authenticated-native-rewards-preparation", operationalAuthorization: false,
    appSnapshotCommit, asOf, bridgeHash: release.receiptBridge.document.bundleCanonicalHash,
    nativeReleaseId: release.manifest.releaseId,
  });
  const internal = structuredClone({
    bridge: release.receiptBridge.document,
    bindings: release.receiptBridge.bindings,
    embedded: [...release.receiptBridge.embedded].map(([name, entry]) => [name, Buffer.from(entry.bytes)]),
  });
  internal.ledger = ledger;
  if (boundedDispatchIntake) {
    const { verifyBoundedDispatchIntake } = await import('./bounded-dispatch-proof.mjs');
    const receipts = JSON.parse(Buffer.from(
      internal.embedded.find(([name]) => name === 'transport-provenance-receipts.json')[1],
    ).toString('utf8'));
    internal.boundedDispatchProof = verifyBoundedDispatchIntake({ ...boundedDispatchIntake, receipts,
      catalogLedger: ledger, trustStore: ledger.watcherTransportTrustStore });
    internal.boundedNativeCohort = verifyBoundedNativeCohort(internal.bindings, internal.boundedDispatchProof);
  }
  internal.readRelease = readCatalogRecordRelease;
  internal.runtimeRoot = root;
  internal.releaseDirectory = releaseDirectory;
  AUTHENTICATED_RELEASES.set(capability, internal);
  return capability;
}

export function reconcileNativeRewardsBindings({ bindings, plan, asOf }) {
  if (!Array.isArray(bindings) || !Array.isArray(plan?.records) || !isCanonicalIso(asOf)) {
    throw new TypeError("native binding reconciliation inputs invalid");
  }
  const governedSurfaces = new Set(["REWARDS_CATALOG", "ROTATING_CATEGORIES"]);
  const counts = new Map();
  for (const binding of bindings) {
    if (!governedSurfaces.has(binding?.surfaceId)) continue;
    const key = binding.surfaceId + "\0" + binding.recordId;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const accepted = [], outcomes = [];
  for (const binding of bindings) {
    if (!governedSurfaces.has(binding?.surfaceId)) continue;
    const key = binding.surfaceId + "\0" + binding.recordId;
    const record = plan.records.find((candidate) => candidate.surfaceId === binding.surfaceId
      && candidate.recordId === binding.recordId);
    const errors = [];
    if (counts.get(key) !== 1) errors.push("NATIVE_TO_APP_DUPLICATE_RECORD_BINDING");
    if (!record || binding.recordValueHash !== record?.recordValueHash
      || binding.adapterId !== record?.adapterId
      || binding.adapterContractHash !== record?.adapterContractHash
      || binding.proofTargetHash !== record?.proofTargetHash
      || binding.sourceAuthority !== record?.sourceAuthority) {
      errors.push("NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH");
    }
    const assertions = new Map((binding.assertions || []).map((assertion) => [assertion.proofUnit, assertion]));
    if (!record || assertions.size !== record.requiredAssertions.length
      || record.requiredAssertions.some((expected) => {
        const actual = assertions.get(expected.proofUnit);
        return !actual || actual.fieldPath !== expected.fieldPath || actual.fieldPattern !== expected.fieldPattern
          || actual.valueHash !== expected.valueHash || actual.role !== expected.role || actual.type !== expected.type;
      })) errors.push("NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH");
    const observed = Date.parse(binding.observedAt), expires = Date.parse(binding.expiresAt);
    if (!record || !Array.isArray(binding.sources)
      || binding.sources.length < record.minimumAuthoritativeSources
      || !Number.isFinite(observed) || !Number.isFinite(expires)
      || expires <= Date.parse(asOf) || expires <= observed
      || expires - observed > record.freshnessSlaDays * 86_400_000) {
      errors.push("NATIVE_TO_APP_SOURCE_OR_LIFECYCLE_MISMATCH");
    }
    if (errors.length === 0) accepted.push(structuredClone(binding));
    outcomes.push({ surfaceId: binding.surfaceId, recordId: binding.recordId,
      bindingPrepared: errors.length === 0, reasonCodes: [...new Set(errors)] });
  }
  return { bindings: accepted, outcomes };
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
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map((target) => [target.cardName, target]));
  const receipt = { schemaVersion: 2, algorithmVersion: "rewards-semantic-evidence-v5",
    generatedAt: asOf, freshnessSlaDays: 1,
    surfaceContractHash: loadRewardsEvidenceReceiptInputs(ROOT).artifact.surfaceContractHash, rows: {} };
  const plan = await buildCatalogRecordWatchPlan({ generatedAt: asOf });
  const embedded = new Map(native.embedded.map(([name, bytes]) => [name, Buffer.from(bytes)]));
  const reconciliation = reconcileNativeRewardsBindings({ bindings: native.bindings, plan, asOf });
  const compiledBindings = reconciliation.bindings;
  const nativeByKey = new Map(compiledBindings.map((binding) => [
    binding.surfaceId + "\0" + binding.recordId, binding,
  ]));
  const outcomes = [];
  for (const [cardName, target] of targets) {
    const recordValue = canonicalRewardsRecordParts(catalog.REWARDS_CATALOG, cardName).recordValue;
    const record = plan.records.find((candidate) => candidate.surfaceId === "REWARDS_CATALOG"
      && candidate.recordValueHash === sha256Canonical(recordValue));
    const binding = nativeByKey.get(record.surfaceId + "\0" + record.recordId);
    const source = binding?.sources?.[0];
    const raw = source && embedded.get("captures/" + source.captureHash + ".bin");
    if (!raw || source.url !== target.sourceUrl || Date.parse(binding.expiresAt) <= Date.parse(asOf)) continue;
    const semantic = evaluateRewardsSemanticEvidence(cardName, target.claims, raw, source.captureMediaType,
      { includeNormalizedCapture: true });
    if (semantic.semanticStatus !== "VERIFIED" || !semantic.normalizedCapture) continue;
    const resolved = resolveRewardsReceiptRow(catalog.REWARDS_CATALOG, cardName);
    receipt.rows[cardName] = { claimSetHash: target.claimSetHash, contentHash: semantic.contentHash,
      evidenceCaptureHash: encodeNormalizedEvidenceCapture(semantic.normalizedCapture).captureHash,
      ...(resolved.inheritanceChain.length > 1 ? { inheritanceChain: resolved.inheritanceChain } : {}),
      observedAt: binding.observedAt, provedClaimIds: semantic.claimResults.map((claim) => claim.claimId).sort(),
      resolvedRow: resolved.row, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash };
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
          errors.push("NATIVE_TO_V5_CAPTURE_REPLAY_MISMATCH");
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
          schemaVersion: 1, type: "native-to-v5-derived-provenance",
          nativeBridgeHash: capability.bridgeHash, nativeBindingHash: sha256Canonical(binding),
          runtimeBindingHash: sha256Canonical(row.recordEvidenceBinding),
          nativeSource: source, semanticContentHash: row.contentHash,
          semanticCaptureHash: row.evidenceCaptureHash, nativeProofTargetHash: binding.proofTargetHash,
        };
      }
    }
    outcomes.push({ cardName, recordId: record.recordId, runtimeBindingPrepared: errors.length === 0, reasonCodes: errors });
  }
  // Preserve the exact authenticated native signed objects in one associated
  // receipt child. Final P-256 envelope signs both receipt and native closure.
  receipt.nativeRecordProofBridge = native.bridge;
  if (native.boundedDispatchProof) receipt.boundedDispatchProvenance = structuredClone(native.boundedDispatchProof);
  native.compiledBindings = compiledBindings;
  native.compiledReceipt = receipt;
  native.compiledAt = asOf;
  return { operationalAuthorization: false, receipt, outcomes, nativeReconciliation: reconciliation.outcomes,
    nativeBridgeHash: capability.bridgeHash };
}

export function resolveCompiledNativeRecordBindings(capability, asOf) {
  if (capability == null) return { bindings: [], bridgeHash: null };
  const native = AUTHENTICATED_RELEASES.get(capability);
  if (!native || !native.compiledBindings || !isCanonicalIso(asOf)
    || Date.parse(asOf) < Date.parse(native.compiledAt)
    || Date.parse(asOf) - Date.parse(native.compiledAt) > 300_000) {
    throw new TypeError("compiled authenticated native capability required within five minutes");
  }
  verifyAcceptedRuntimeBytes(native.runtimeRoot);
  const current = native.readRelease({ ledger: native.ledger, directory: native.releaseDirectory,
    expectedAppCommit: capability.appSnapshotCommit, now: new Date(asOf) });
  if (current.receiptBridge.document.bundleCanonicalHash !== capability.bridgeHash) {
    throw new TypeError("authenticated native release changed before evidence integration");
  }
  verifyAcceptedRuntimeBytes(native.runtimeRoot);
  return { bindings: structuredClone(native.compiledBindings), bridgeHash: capability.bridgeHash,
    receipt: structuredClone(native.compiledReceipt) };
}
