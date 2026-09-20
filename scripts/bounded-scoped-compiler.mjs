// Private reporting projection: separate FULL release approval and actual SCOPED observation proofs.
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { verifyScopedAttemptEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { selectVerifiedScopedProvenance } from "./bounded-scoped-provenance.mjs";
import { verifyBoundedDispatchIntake } from "./bounded-dispatch-proof.mjs";
import { compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease,
  resolveCompiledNativeRecordBindings } from "./rewards-native-record-consumer-compiler.mjs";

function fail(code) { throw new TypeError("scoped compiler: " + code); }
function debt(recordId, reasons) { return { recordId, runtimeBindingPrepared: false, reasonCodes: [...new Set(reasons)].sort() }; }
function scopedReceiptHashes(bindings) {
  const hashes = bindings.map((entry) => (entry.binding || entry).receiptCanonicalHash);
  if (hashes.length !== 10 || new Set(hashes).size !== 10 || hashes.some((value) => !/^[a-f0-9]{64}$/.test(value || ""))) fail("SCOPED_RECEIPT_CLOSURE_INVALID");
  return hashes.sort();
}
function scopedReceiptByUrl(receipts) {
  const byUrl = new Map();
  for (const receipt of receipts) {
    if (!receipt || typeof receipt.requestedUrl !== "string" || byUrl.has(receipt.requestedUrl)) fail("SCOPED_RECEIPT_CLOSURE_INVALID");
    byUrl.set(receipt.requestedUrl, receipt);
  }
  return byUrl;
}
function unchangedFullEvidence(record, fullOutcome, fullBinding, receipt, scopedNativeContentHash) {
  const source = fullBinding?.sources?.[0];
  if (!fullOutcome?.runtimeBindingPrepared) return fullOutcome
    ? debt(record.recordId, fullOutcome.reasonCodes?.length ? fullOutcome.reasonCodes : ["FULL_NATIVE_SEMANTIC_DEBT"])
    : debt(record.recordId, ["FULL_NATIVE_OUTCOME_MISSING"]);
  if (!source || fullBinding.recordValueHash !== record.recordValueHash || fullBinding.proofTargetHash !== record.proofTargetHash
    || source.url !== record.sourceUrl || receipt?.requestedUrl !== record.sourceUrl || source.captureHash !== receipt.capture?.contentHash
    || source.contentHash !== scopedNativeContentHash || source.sourceRole !== receipt.sourceRole) {
    return debt(record.recordId, ["SCOPED_FULL_EVIDENCE_CHANGED"]);
  }
  return { recordId: record.recordId, runtimeBindingPrepared: true, reasonCodes: [] };
}

export const boundedScopedCompilerInternals = Object.freeze({ unchangedFullEvidence });

export async function compileVerifiedScopedOccurrence({ catalogLedger, attemptId, expected, nativeRuntimeRoot,
  scopedRuntimeRoot, releaseDirectory, appSnapshotCommit, asOf, pilot, ledgerPath, authorityEvidence = null }) {
  const provenance = selectVerifiedScopedProvenance({ catalogLedger, attemptId, expected });
  const pairedEvidence = authorityEvidence === null ? null : verifyScopedAttemptEvidence(authorityEvidence, { attemptId, expected });
  if (provenance.appSnapshotCommit !== appSnapshotCommit) fail("PUBLISHED_SNAPSHOT_MISMATCH");
  // The native intake remains the unchanged FULL-approved release verifier. It is
  // intentionally not given SCOPED dispatch material and cannot publish a delivery capability.
  const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot, releaseDirectory,
    ledger: catalogLedger, appSnapshotCommit, asOf });
  const full = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf });
  if (typeof scopedRuntimeRoot !== "string") fail("SCOPED_RUNTIME_REQUIRED");
  const { buildCandidateWatcherTransportBridgeArtifactSet } = await import(pathToFileURL(path.join(scopedRuntimeRoot,
    "lib/watcher-transport-export.mjs")).href);
  const receiptCanonicalHashes = scopedReceiptHashes(provenance.bindings);
  const exported = buildCandidateWatcherTransportBridgeArtifactSet({ ledger: catalogLedger,
    boundedAttemptId: attemptId, receiptCanonicalHashes });
  const receiptArtifact = exported.artifacts.find((artifact) => artifact.name === "transport-provenance-receipts.json");
  if (!receiptArtifact || !(typeof receiptArtifact.bytes === "string" || Buffer.isBuffer(receiptArtifact.bytes))) fail("SCOPED_RECEIPT_EXPORT_UNAVAILABLE");
  let receipts;
  try { receipts = JSON.parse(receiptArtifact.bytes.toString("utf8")); } catch { fail("SCOPED_RECEIPT_EXPORT_INVALID"); }
  const scoped = verifyBoundedDispatchIntake({ bindings: provenance.bindings, receipts, pilot, ledgerPath,
    catalogLedger, trustStore: catalogLedger.watcherTransportTrustStore });
  const { deriveCatalogRecordHtmlProofExtract } = await import(pathToFileURL(path.join(nativeRuntimeRoot,
    "lib/catalog-record-html-proof.mjs")).href);
  const scopedNativeContentByUrl = new Map();
  for (const receipt of receipts) {
    const capture = exported.artifacts.find((artifact) => artifact.name === "captures/" + receipt.capture.contentHash + ".bin");
    if (!capture || !(typeof capture.bytes === "string" || Buffer.isBuffer(capture.bytes))) fail("SCOPED_CAPTURE_EXPORT_UNAVAILABLE");
    const nativeExtract = deriveCatalogRecordHtmlProofExtract({ captureBytes: Buffer.from(capture.bytes) });
    scopedNativeContentByUrl.set(receipt.requestedUrl, crypto.createHash("sha256").update(nativeExtract).digest("hex"));
  }
  if (scoped.appSnapshotCommit !== appSnapshotCommit || scoped.manifestDigest !== provenance.manifestDigest
    || scoped.selectedRecords.length !== 10 || full.accounting.recordDenominator !== 339) fail("SPLIT_PROOF_ASSOCIATION_INVALID");
  const resolved = resolveCompiledNativeRecordBindings(capability, asOf);
  const fullOutcomes = new Map(full.outcomes.map((outcome) => [outcome.recordId, outcome]));
  const fullBindings = new Map(resolved.bindings.map((binding) => [binding.recordId, binding]));
  const receiptByUrl = scopedReceiptByUrl(receipts);
  const nativeOutcomes = scoped.selectedRecords.map((record) => unchangedFullEvidence(record,
    fullOutcomes.get(record.recordId), fullBindings.get(record.recordId), receiptByUrl.get(record.sourceUrl),
    scopedNativeContentByUrl.get(record.sourceUrl)));
  if (nativeOutcomes.length !== 10 || new Set(nativeOutcomes.map((outcome) => outcome.recordId)).size !== 10) fail("EXACT_SCOPED_OUTCOMES_REQUIRED");
  const eligibleRecordCount = nativeOutcomes.filter((outcome) => outcome.runtimeBindingPrepared).length;
  const accounting = Object.freeze({ recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount,
    selectedDebtRecordCount: 10 - eligibleRecordCount, unavailableRecordCount: 339 - eligibleRecordCount });
  const reportCapability = Object.freeze({ ...(pairedEvidence ? { authorityEvidence: pairedEvidence } : {}), type: "private-scoped-report-projection", publicationAuthorization: false,
    fullAnchor: Object.freeze({ nativeReleaseId: capability.nativeReleaseId, nativeBridgeHash: full.nativeBridgeHash,
      appSnapshotCommit }), scopedObservation: Object.freeze({ attemptId, manifestDigest: provenance.manifestDigest,
      receiptHashes: [...scoped.receiptHashes] }), occurrence: structuredClone(expected) });
  return Object.freeze({ code: 0, nativeOutcomes: structuredClone(nativeOutcomes), accounting,
    reportCapability, provenance: structuredClone(provenance) });
}
