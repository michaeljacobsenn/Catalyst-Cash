// Disposable child process only: reloads persisted cache and independently verifies public proof; never opens live transport.
import crypto from "node:crypto";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const [runtimeRoot, encoded] = process.argv.slice(2);
const input = JSON.parse(encoded);
const runtimeUrl = relative => pathToFileURL(runtimeRoot + "/" + relative).href;
const [
  { collectDocuments },
  { createPersistentConditionalRequestCache },
  { installOfflineTransport },
  { canonicalWatcherTransportJson, loadWatcherTransportProvenanceContext, loadWatcherTransportTrustStore, readVerifiedWatcherTransportReceipt, watcherTransportHashJson },
  { loadCampaignAuthority },
  { createRequestAdmissionControl },
  { readVerifiedCaptureObject },
] = await Promise.all([
  import(runtimeUrl("run.mjs")),
  import(runtimeUrl("lib/transport-cache.mjs")),
  import(runtimeUrl("test/fixtures/bounded-offline-network.mjs")),
  import(runtimeUrl("lib/watcher-transport-provenance.mjs")),
  import(runtimeUrl("lib/bounded-campaign.mjs")),
  import(runtimeUrl("lib/request-admission.mjs")),
  import(runtimeUrl("lib/capture-integrity.mjs")),
]);

const proof = JSON.parse(fs.readFileSync(input.persistedProofPath, "utf8"));
if (!proof || typeof proof !== "object" || Array.isArray(proof)
  || JSON.stringify(Object.keys(proof).sort()) !== JSON.stringify(["dispatchBindingReference", "receiptReference"])) {
  throw new TypeError("persisted recovery proof shape invalid");
}
if (!proof.receiptReference) throw new TypeError("persisted original receipt reference required");
if (!proof.dispatchBindingReference) throw new TypeError("persisted signed dispatch binding reference required");
const expected = input.expected;
if (!expected || typeof expected !== "object" || !expected.publicTrustPolicy || !expected.runtimePackageRootHash
  || !expected.expectedReceipt || !expected.campaign || !expected.verificationTime) {
  throw new TypeError("independent recovery expectation required");
}
const trustStore = loadWatcherTransportTrustStore({
  trustPolicy: expected.publicTrustPolicy,
  stateRoot: input.stateRoot,
});
const verified = readVerifiedWatcherTransportReceipt({
  stateRoot: input.stateRoot,
  receiptReference: proof.receiptReference,
  trustStore,
  runtimePackageRootHash: expected.runtimePackageRootHash,
  expected: expected.expectedReceipt,
  verificationTime: new Date(expected.verificationTime),
});
const bindingObject = readVerifiedCaptureObject(input.stateRoot, proof.dispatchBindingReference);
const binding = JSON.parse(bindingObject.bytes.toString("utf8"));
const { bindingCanonicalHash, signatureBase64, ...bindingCore } = binding;
if (typeof bindingCanonicalHash !== "string" || typeof signatureBase64 !== "string"
  || typeof bindingCore.receiptCanonicalHash !== "string"
  || watcherTransportHashJson({ ...bindingCore, signatureBase64 }) !== bindingCanonicalHash
  || bindingCore.receiptCanonicalHash !== verified.receipt.receiptCanonicalHash
  || !crypto.verify(null, Buffer.from("bounded-watcher-dispatch-binding-v1\n" + canonicalWatcherTransportJson(bindingCore)),
    trustStore.signer.publicKey, Buffer.from(signatureBase64, "base64"))) {
  throw new TypeError("persisted authenticated dispatch association invalid");
}

const campaignContext = loadWatcherTransportProvenanceContext({
  environment: expected.watcherEnvironment,
  stateRoot: input.stateRoot,
  runtimePackageRootHash: expected.runtimePackageRootHash,
});
if (!campaignContext.available) throw new TypeError("fresh child campaign trust unavailable");
const campaign = await loadCampaignAuthority({
  file: expected.campaign.authorityPath,
  pilot: expected.campaign.pilot,
  runtimeRootHash: expected.runtimePackageRootHash,
  context: campaignContext,
  releaseBindingHash: expected.campaign.releaseBindingHash,
  sources: [input.source],
  scopedContext: expected.campaign.scopedContext,
});
campaign.bindAttempt(expected.expectedReceipt.attemptId);
installOfflineTransport(input.offlineTransport);
const cache = createPersistentConditionalRequestCache({ stateRoot: input.stateRoot });
const gate = createRequestAdmissionControl(expected.campaign.admissionNamespace, {
  kind: "SCOPED", campaign, attemptId: expected.expectedReceipt.attemptId,
  sourceLimits: new Map([[input.source.sourceId, expected.campaign.maximumStarts]]),
});
const revalidated = await gate.source(input.source.sourceId, () => collectDocuments(input.source, null, cache));
const provenance = Object.freeze({
  available: true,
  automaticBindingEligible: verified.receipt.extraction.derivationStatus === "AUTOMATIC_BINDING_ELIGIBLE",
  provenanceDebtReason: verified.receipt.extraction.debtReason,
  unavailableReasonCode: null,
  rawReference: verified.receipt.capture,
  extractReference: verified.receipt.extraction,
  receiptReference: proof.receiptReference,
  receiptCanonicalHash: verified.receipt.receiptCanonicalHash,
  receiptSchemaHash: verified.receipt.schemaHash,
  signerFingerprint: verified.receipt.signer.keyFingerprint,
  trustStoreCanonicalHash: verified.receipt.signer.trustStoreCanonicalHash,
});
const documents = revalidated.map((document) => {
  if (!Buffer.from(document.captureBytes).equals(verified.raw.bytes)
    || !Buffer.from(document.extraction.bytes).equals(verified.extract.bytes)) {
    throw new TypeError("conditional recovery bytes differ from authenticated receipt");
  }
  return {
    ...document,
    phase: verified.receipt.phase,
    retrievedAt: verified.receipt.retrievedAt,
    sourceUrl: verified.receipt.sourceUrlEntry,
    requestedUrl: verified.receipt.requestedUrl,
    finalUrl: verified.receipt.finalUrl,
    redirectHosts: verified.receipt.redirectHosts,
    responseContentType: verified.receipt.mediaType,
    captureKind: verified.receipt.capture.kind,
    contentHash: verified.extract.contentHash,
    captureBytes: Buffer.from(verified.raw.bytes),
    extraction: { ...verified.receipt.extraction, bytes: Buffer.from(verified.extract.bytes) },
    dispatches: bindingCore.dispatches.map((dispatch) => structuredClone(dispatch)),
    transportProvenance: provenance,
  };
});
process.stdout.write(JSON.stringify({
  pid: process.pid,
  loadStatus: cache.metrics().storage.loadStatus,
  revalidationNotModified: cache.metrics().activity.revalidationNotModified,
  verifiedReceipt: {
    receiptCanonicalHash: verified.receipt.receiptCanonicalHash,
    retrievedAt: verified.receipt.retrievedAt,
    captureHash: verified.receipt.capture.contentHash,
    dispatchBindingHash: bindingCanonicalHash,
  },
  revalidationAdmission: {
    startedCount: gate.startedCount(),
    dispatch: revalidated[0]?.dispatches?.at(-1) ?? null,
  },
  documents: documents.map(({ captureBytes, extraction, ...document }) => ({
    ...document,
    captureBytesBase64: Buffer.from(captureBytes).toString("base64"),
    extraction: { ...extraction, bytesBase64: Buffer.from(extraction.bytes).toString("base64") },
  })),
}));
