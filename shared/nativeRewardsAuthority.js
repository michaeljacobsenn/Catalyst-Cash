import { compilerAttestationHash, signCompilerAttestation } from "./a6CompilerAttestation.js";
import { a6PilotScope, a6PilotScopeNameForRecords } from "./a6PilotScopes.js";
import { normalizeTrustedRewardsBaseline, validateRewardsAvailabilityProjection } from "./recordAvailability.js";
import { deriveRewardsAvailabilityRecords } from "./rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "./rewardsRecordInventory.js";

const authorities = new WeakMap();

export async function authenticateNativeRewardsAuthority(options = {}) {
  if (!globalThis.process?.versions?.node) throw new TypeError("native verifier host unavailable");
  const compilerUrl = new globalThis.URL("../scripts/rewards-native-record-consumer-compiler.mjs", import.meta.url);
  const compiler = await import(/* @vite-ignore */ compilerUrl.href);
  const capability = await compiler.intakeAuthenticatedNativeRewardsRelease(options);
  if (options.ledger.getMeta("governed_release_id") !== capability.nativeReleaseId) throw new TypeError("exact governed native release required");
  const compiled = await compiler.compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: options.asOf });
  const authority = Object.freeze({ type: "compiled-native-rewards-authority" });
  authorities.set(authority, { capability, compiler, ledger: options.ledger, releaseId: capability.nativeReleaseId, snapshot: options.appSnapshotCommit, bridgeHash: compiled.nativeBridgeHash });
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
  const authenticatedIdentity = internal.compiler.authenticatedBoundedReleaseIdentity(internal.capability);
  const reviewedCandidate = await internal.compiler.resolveReviewedNativeCandidate();
  if (reviewedCandidate.appSnapshotCommit !== authenticatedIdentity.appSnapshotCommit
    || reviewedCandidate.manifestDigest !== authenticatedIdentity.manifestDigest
    || authenticatedIdentity.boundedDispatchProof.appSnapshotCommit !== authenticatedIdentity.appSnapshotCommit
    || authenticatedIdentity.boundedDispatchProof.manifestDigest !== authenticatedIdentity.manifestDigest) {
    throw new TypeError("reviewed custody authenticated release binding mismatch");
  }
  if (internal.ledger.getMeta("governed_release_id") !== internal.releaseId) throw new TypeError("a6_compiler_delivery_authority_revoked");
  const reviewedRuntimeRootHash = await internal.compiler.verifiedReviewedCandidateRoot(reviewedCandidate);
  const compiled = await internal.compiler.compileAuthenticatedNativeRewardsConsumerReceipt({ capability: internal.capability, asOf });
  const accounting = compiled.accounting;
  const trustedBaseline = normalizeTrustedRewardsBaseline(baseline);
  const expectedRecords = deriveRewardsAvailabilityRecords(envelope?.REWARDS_CATALOG);
  const inventory = resolveRewardsRecordInventory(expectedRecords);
  if (resolveRewardsRecordInventory(trustedBaseline.records) !== inventory
    || compiled.inventory !== inventory) throw new TypeError("a6_compiler_delivery_inventory_mismatch");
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
  const scopeName = a6PilotScopeNameForRecords(compiled.outcomes.map((outcome) => outcome.recordId));
  if (scopeName === null || accounting.recordDenominator !== inventory.recordDenominator || accounting.selectedRecordCount !== a6PilotScope(scopeName).recordIds.length || accounting.selectedDebtRecordCount !== accounting.selectedRecordCount - accounting.eligibleRecordCount) throw new TypeError("a6_compiler_delivery_accounting_invalid");
  const projectionErrors = validateRewardsAvailabilityProjection(availability, {
    trustedBaseline, expectedRecords, rewardsEvidenceReceipt: envelope.REWARDS_EVIDENCE,
    evidenceRows: envelope.REWARDS_EVIDENCE?.recordEvidenceState?.rows,
    acceptedNativeBridgeCapability: authority, envelope, releaseId: envelope.RECORD_CURRENTNESS?.releaseId,
    appSnapshotCommit: internal.snapshot, generatedAt: envelope.RECORD_CURRENTNESS?.generatedAt, now: new Date(asOf),
  });
  if (projectionErrors.length) throw new TypeError("a6_compiler_delivery_projection_invalid:" + projectionErrors.join(";"));
  const v2 = inventory.recordDenominator === 341;
  const inventoryContext = { trustedRewardsBaseline: trustedBaseline, envelope };
  const unsigned = {
    ...(v2 ? { inventoryContract: inventory.contractId, inventoryIdentitySetHash: inventory.identitySetHash } : {}),
    type: v2 ? "a6-compiler-delivery-attestation-v2" : "a6-compiler-delivery-attestation-v1", compilerKeyId, authorityId, authorityEpoch, appSnapshotCommit: internal.snapshot, nativeReleaseId: internal.releaseId,
    runtimeRootHash: reviewedRuntimeRootHash, baselineHash: await compilerAttestationHash(baseline, { subtle }), evidenceHash: await compilerAttestationHash(envelope.REWARDS_EVIDENCE, { subtle }), envelopeHash: await compilerAttestationHash(envelope, { subtle }), outcomesHash: await compilerAttestationHash(compiled.outcomes, { subtle }),
    recordDenominator: accounting.recordDenominator, selectedRecordCount: accounting.selectedRecordCount, eligibleRecordCount: accounting.eligibleRecordCount, selectedDebtRecordCount: accounting.selectedDebtRecordCount, unavailableRecordCount: accounting.unavailableRecordCount,
    occurrence, destination, sequence, predecessorHash, compiledAt: asOf, expiresAt,
  };
  return Object.freeze({ envelope: structuredClone(envelope), outcomes: structuredClone(compiled.outcomes), attestation: await signCompilerAttestation(unsigned, { privateKeyPkcs8Base64Url, subtle, inventoryContext }) });
}
