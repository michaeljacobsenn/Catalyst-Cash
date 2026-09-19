import { compilerAttestationHash, signCompilerAttestation } from "./a6CompilerAttestation.js";

const authorities = new WeakMap();

export async function authenticateNativeRewardsAuthority(options = {}) {
  if (!globalThis.process?.versions?.node) throw new TypeError("native verifier host unavailable");
  const compilerUrl = new globalThis.URL("../scripts/rewards-native-record-consumer-compiler.mjs", import.meta.url);
  const compiler = await import(/* @vite-ignore */ compilerUrl.href);
  const capability = await compiler.intakeAuthenticatedNativeRewardsRelease(options);
  if (options.ledger.getMeta("governed_release_id") !== capability.nativeReleaseId) throw new TypeError("exact governed native release required");
  const [compiled, reviewedCandidate] = await Promise.all([
    compiler.compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: options.asOf }),
    compiler.resolveReviewedNativeCandidate(),
  ]);
  const authenticatedIdentity = compiler.authenticatedBoundedReleaseIdentity(capability);
  if (reviewedCandidate.appSnapshotCommit !== authenticatedIdentity.appSnapshotCommit
    || reviewedCandidate.manifestDigest !== authenticatedIdentity.manifestDigest
    || authenticatedIdentity.boundedDispatchProof.appSnapshotCommit !== authenticatedIdentity.appSnapshotCommit
    || authenticatedIdentity.boundedDispatchProof.manifestDigest !== authenticatedIdentity.manifestDigest) {
    throw new TypeError("reviewed custody authenticated release binding mismatch");
  }
  const authority = Object.freeze({ type: "compiled-native-rewards-authority" });
  authorities.set(authority, { capability, compiler, ledger: options.ledger, releaseId: capability.nativeReleaseId, snapshot: options.appSnapshotCommit, bridgeHash: compiled.nativeBridgeHash, reviewedCandidate, authenticatedIdentity });
  return { authority, capability, ...compiled };
}

export function acceptsNativeRewardsBridge(authority, bridgeHash, snapshot, now = new Date()) {
  const internal = authorities.get(authority);
  if (!internal || internal.snapshot !== snapshot || internal.bridgeHash !== bridgeHash) return false;
  try {
    if (internal.ledger.getMeta("governed_release_id") !== internal.releaseId) return false;
    const at = now instanceof Date ? now : new Date(now);
    return internal.compiler.resolveCompiledNativeRecordBindings(internal.capability, at.toISOString()).bridgeHash === bridgeHash;
  } catch { return false; }
}

export function isCompilerNativeRewardsAuthority(authority) { return Boolean(authorities.get(authority)?.compiler); }

export async function createNativeCompilerDelivery({ authority, envelope, authorityId, authorityEpoch, compilerKeyId, destination, occurrence, sequence, predecessorHash = null, baseline, asOf, expiresAt, privateKeyPkcs8Base64Url, subtle }) {
  const internal = authorities.get(authority);
  if (!internal || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(authorityId || "") || !Number.isSafeInteger(authorityEpoch) || authorityEpoch < 1
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(compilerKeyId || "") || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(destination || "")
    || !/^daily:\d{4}-\d\d-\d\d$/.test(occurrence || "") || !Number.isSafeInteger(sequence) || sequence < 1) throw new TypeError("a6_compiler_delivery_inputs_invalid");
  if (internal.ledger.getMeta("governed_release_id") !== internal.releaseId) throw new TypeError("a6_compiler_delivery_authority_revoked");
  if (!internal.authenticatedIdentity?.boundedDispatchProof
    || internal.authenticatedIdentity.appSnapshotCommit !== internal.snapshot) throw new TypeError("a6_compiler_delivery_bounded_dispatch_required");
  const reviewedRuntimeRootHash = await internal.compiler.verifiedReviewedCandidateRoot(internal.reviewedCandidate);
  const compiled = await internal.compiler.compileAuthenticatedNativeRewardsConsumerReceipt({ capability: internal.capability, asOf });
  const accounting = compiled.accounting;
  if (envelope?.RECORD_CURRENTNESS?.appSnapshotCommit !== internal.snapshot) throw new TypeError("a6_compiler_delivery_currentness_snapshot_mismatch");
  const availability = envelope?.RECORD_CURRENTNESS?.sections?.find((section) => section?.payloadKey === "REWARDS_CATALOG")?.recordAvailability;
  const states = new Map((availability?.recordStates || []).map((state) => [state?.recordId, state]));
  const eligible = [...states.values()].filter((state) => state?.status === "ELIGIBLE").length;
  const unavailable = [...states.values()].filter((state) => state?.status === "UNAVAILABLE").length;
  if (states.size !== accounting.recordDenominator || availability?.recordStates?.length !== accounting.recordDenominator
    || eligible !== accounting.eligibleRecordCount || unavailable !== accounting.unavailableRecordCount
    || availability?.eligibleRecordCount !== accounting.eligibleRecordCount
    || availability?.unavailableRecordCount !== accounting.unavailableRecordCount
    || compiled.outcomes.length !== accounting.selectedRecordCount
    || compiled.outcomes.some((outcome) => Boolean(outcome.runtimeBindingPrepared) !== (states.get(outcome.recordId)?.status === "ELIGIBLE"))) {
    throw new TypeError("a6_compiler_delivery_outcome_projection_mismatch");
  }
  const { recordEvidenceState: _projection, ...compilerReceipt } = envelope?.REWARDS_EVIDENCE || {};
  if (await compilerAttestationHash(compilerReceipt, { subtle }) !== await compilerAttestationHash(compiled.receipt, { subtle })) throw new TypeError("a6_compiler_delivery_evidence_mismatch");
  if (accounting.recordDenominator !== 339 || accounting.selectedRecordCount !== 10 || accounting.selectedDebtRecordCount !== accounting.selectedRecordCount - accounting.eligibleRecordCount) throw new TypeError("a6_compiler_delivery_accounting_invalid");
  const unsigned = {
    type: "a6-compiler-delivery-attestation-v1", compilerKeyId, authorityId, authorityEpoch, appSnapshotCommit: internal.snapshot, nativeReleaseId: internal.releaseId,
    runtimeRootHash: reviewedRuntimeRootHash, baselineHash: await compilerAttestationHash(baseline, { subtle }), evidenceHash: await compilerAttestationHash(envelope.REWARDS_EVIDENCE, { subtle }), envelopeHash: await compilerAttestationHash(envelope, { subtle }), outcomesHash: await compilerAttestationHash(compiled.outcomes, { subtle }),
    recordDenominator: accounting.recordDenominator, selectedRecordCount: accounting.selectedRecordCount, eligibleRecordCount: accounting.eligibleRecordCount, selectedDebtRecordCount: accounting.selectedDebtRecordCount, unavailableRecordCount: accounting.unavailableRecordCount,
    occurrence, destination, sequence, predecessorHash, compiledAt: asOf, expiresAt,
  };
  return Object.freeze({ envelope: structuredClone(envelope), outcomes: structuredClone(compiled.outcomes), attestation: await signCompilerAttestation(unsigned, { privateKeyPkcs8Base64Url, subtle }) });
}
