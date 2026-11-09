// Private reporting projection: separate FULL release approval and actual SCOPED observation proofs.
import crypto from "node:crypto";
import { countedInventoryAgreement } from "./freshness-counted-inventory.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { verifyScopedAttemptEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { a6PilotScope, a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
import { selectVerifiedScopedProvenance } from "./bounded-scoped-provenance.mjs";
import { verifyBoundedDispatchIntake } from "./bounded-dispatch-proof.mjs";
import { compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease,
  replayRewardsSemanticCapture, resolveCompiledNativeRecordBindings } from "./rewards-native-record-consumer-compiler.mjs";

function fail(code) { throw new TypeError("scoped compiler: " + code); }
function debt(recordId, reasons) { return { recordId, runtimeBindingPrepared: false, reasonCodes: [...new Set(reasons)].sort() }; }
function scopedReceiptHashes(bindings, size) {
  const hashes = bindings.map((entry) => (entry.binding || entry).receiptCanonicalHash);
  if (hashes.length !== size || new Set(hashes).size !== size || hashes.some((value) => !/^[a-f0-9]{64}$/.test(value || ""))) fail("SCOPED_RECEIPT_CLOSURE_INVALID");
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
const HASH = /^[a-f0-9]{64}$/u;
// A SCOPED day reuses the FULL anchor's outcome, which rests on two views of the same raw capture:
// the native record extract (every proven field is resolved from it, under the extraction contract
// the native intake verified) and the V5 semantic replay (which also reads the page title and
// visibility the extract drops). So the day is unchanged exactly when both views are: the SCOPED
// bytes derive the same record extract, and their V5 replay is VERIFIED with the FULL row's content
// and capture hashes, at the same media type. The SCOPED response must also have ended at the FULL
// anchor's final URL (review C-2): the dispatch intake already holds every hop to the source host,
// and this holds the redirect target itself, e.g. Citi's in-host 301s for both Costco pages.
// Raw capture hashes are compared only for being well-formed and receipt-bound. Each retained
// 2026-09-12 Citi and PayPal page carries 38-53 CSP nonce attributes that neither view reads; CSP
// issues nonces per response, so raw equality would be expected to refuse unchanged days, but
// whether these pages' bytes differ between two live responses has not yet been measured (the
// tests regenerate nonces as labelled mutations). The SCOPED raw bytes stay retained under their
// own verified receipt.
function unchangedFullEvidence(record, fullOutcome, fullBinding, receipt, scopedNativeContentHash, fullRow = null, scopedSemantic = null) {
  const source = fullBinding?.sources?.[0];
  if (!fullOutcome?.runtimeBindingPrepared) return fullOutcome
    ? debt(record.recordId, fullOutcome.reasonCodes?.length ? fullOutcome.reasonCodes : ["FULL_NATIVE_SEMANTIC_DEBT"])
    : debt(record.recordId, ["FULL_NATIVE_OUTCOME_MISSING"]);
  if (!source || fullBinding.recordValueHash !== record.recordValueHash || fullBinding.proofTargetHash !== record.proofTargetHash
    || source.url !== record.sourceUrl || receipt?.requestedUrl !== record.sourceUrl
    || typeof source.finalUrl !== "string" || receipt.finalUrl !== source.finalUrl
    || !HASH.test(source.captureHash || "") || !HASH.test(receipt.capture?.contentHash || "")
    || !HASH.test(source.contentHash || "") || source.contentHash !== scopedNativeContentHash
    || source.sourceRole !== receipt.sourceRole
    || typeof source.captureMediaType !== "string" || receipt.mediaTypeEssence !== source.captureMediaType
    || fullRow?.recordEvidenceBinding?.recordId !== record.recordId
    || scopedSemantic?.semanticStatus !== "VERIFIED" || !HASH.test(fullRow.contentHash || "")
    || scopedSemantic.contentHash !== fullRow.contentHash || !HASH.test(fullRow.evidenceCaptureHash || "")
    || scopedSemantic.evidenceCaptureHash !== fullRow.evidenceCaptureHash) {
    return debt(record.recordId, ["SCOPED_FULL_EVIDENCE_CHANGED"]);
  }
  return { recordId: record.recordId, runtimeBindingPrepared: true, reasonCodes: [] };
}

export const boundedScopedCompilerInternals = Object.freeze({ unchangedFullEvidence });

export async function compileVerifiedScopedOccurrence({ catalogLedger, attemptId, expected, nativeRuntimeRoot,
  scopedRuntimeRoot, releaseDirectory, appSnapshotCommit, asOf, pilot, ledgerPath, authorityEvidence = null }) {
  // The day's scope is the manifest's: its selected records must be exactly one approved scope.
  const scopeName = a6PilotScopeNameForRecords(pilot?.selectedRecords?.map((record) => record.recordId));
  if (scopeName === null) fail("SCOPED_PILOT_SCOPE_INVALID");
  const scopeSize = a6PilotScope(scopeName).recordIds.length;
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
  const receiptCanonicalHashes = scopedReceiptHashes(provenance.bindings, scopeSize);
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
  const scopedCaptureByUrl = new Map();
  for (const receipt of receipts) {
    const capture = exported.artifacts.find((artifact) => artifact.name === "captures/" + receipt.capture.contentHash + ".bin");
    if (!capture || !(typeof capture.bytes === "string" || Buffer.isBuffer(capture.bytes))) fail("SCOPED_CAPTURE_EXPORT_UNAVAILABLE");
    scopedCaptureByUrl.set(receipt.requestedUrl, Buffer.from(capture.bytes));
    const nativeExtract = deriveCatalogRecordHtmlProofExtract({ captureBytes: Buffer.from(capture.bytes) });
    scopedNativeContentByUrl.set(receipt.requestedUrl, crypto.createHash("sha256").update(nativeExtract).digest("hex"));
  }
  if (scoped.appSnapshotCommit !== appSnapshotCommit || scoped.manifestDigest !== provenance.manifestDigest
    || a6PilotScopeNameForRecords(scoped.selectedRecords.map((record) => record.recordId)) !== scopeName
    || !full.inventory || full.accounting.recordDenominator !== full.inventory.recordDenominator) fail("SPLIT_PROOF_ASSOCIATION_INVALID");
  const resolved = resolveCompiledNativeRecordBindings(capability, asOf);
  const fullOutcomes = new Map(full.outcomes.map((outcome) => [outcome.recordId, outcome]));
  const fullBindings = new Map(resolved.bindings.map((binding) => [binding.recordId, binding]));
  const receiptByUrl = scopedReceiptByUrl(receipts);
  const fullRows = new Map(Object.entries(resolved.receipt?.rows ?? {})
    .map(([cardName, row]) => [row.recordEvidenceBinding?.recordId, { cardName, row }]));
  const nativeOutcomes = scoped.selectedRecords.map((record) => {
    const fullRow = fullRows.get(record.recordId);
    const receipt = receiptByUrl.get(record.sourceUrl);
    const scopedSemantic = fullRow && receipt ? replayRewardsSemanticCapture({ cardName: fullRow.cardName,
      captureBytes: scopedCaptureByUrl.get(record.sourceUrl), mediaType: receipt.mediaTypeEssence }) : null;
    return unchangedFullEvidence(record, fullOutcomes.get(record.recordId), fullBindings.get(record.recordId), receipt,
      scopedNativeContentByUrl.get(record.sourceUrl), fullRow?.row ?? null, scopedSemantic);
  });
  if (a6PilotScopeNameForRecords(nativeOutcomes.map((outcome) => outcome.recordId)) !== scopeName) fail("EXACT_SCOPED_OUTCOMES_REQUIRED");
  const eligibleRecordCount = nativeOutcomes.filter((outcome) => outcome.runtimeBindingPrepared).length;
  const accounting = Object.freeze({ recordDenominator: full.inventory.recordDenominator, selectedRecordCount: scopeSize, eligibleRecordCount,
    selectedDebtRecordCount: scopeSize - eligibleRecordCount, unavailableRecordCount: full.inventory.recordDenominator - eligibleRecordCount });
  let inventoryAgreement = {};
  if (pilot?.schemaVersion === 2) {
    const { readRegisteredCatalogRecordWatchPlan, readCatalogRecordRelease } = await import(pathToFileURL(path.join(nativeRuntimeRoot,
      "lib/record-control.mjs")).href);
    const registered = readRegisteredCatalogRecordWatchPlan(catalogLedger, { now: new Date(asOf) });
    const release = readCatalogRecordRelease({ ledger: catalogLedger, directory: releaseDirectory,
      expectedAppCommit: appSnapshotCommit, now: new Date(asOf) });
    if (release.manifest.releaseId !== capability.nativeReleaseId
      || release.receiptBridge?.document?.bundleCanonicalHash !== capability.bridgeHash) fail("FULL_INVENTORY_ANCHOR_CHANGED");
    inventoryAgreement = countedInventoryAgreement({ pilot, registeredPlan: registered.plan,
      releasePlan: release.artifacts.get("record-watch-plan.json")?.document,
      full, capability, provenance, receiptHashes: scoped.receiptHashes });
  }
  const reportCapability = Object.freeze({ ...(pairedEvidence ? { authorityEvidence: pairedEvidence } : {}), type: "private-scoped-report-projection", publicationAuthorization: false,
    fullAnchor: Object.freeze({ nativeReleaseId: capability.nativeReleaseId, nativeBridgeHash: full.nativeBridgeHash,
      appSnapshotCommit }), scopedObservation: Object.freeze({ attemptId, manifestDigest: provenance.manifestDigest,
      receiptHashes: [...scoped.receiptHashes] }), occurrence: structuredClone(expected) });
  return Object.freeze({ code: 0, nativeOutcomes: structuredClone(nativeOutcomes), accounting, ...inventoryAgreement,
    reportCapability, provenance: structuredClone(provenance) });
}
