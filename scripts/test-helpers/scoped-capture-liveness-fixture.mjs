// TEST scoped capture-liveness reports, for Worker-level tests that cannot load the sealed runtime.
//
// The acknowledgements are built exactly as the production record-judge signer builds them
// (`productionRecordJudgeSigner` in freshness-pilot-environment.mjs: ack fields, event scope,
// assignment, control packet and candidate, the authenticated role receipt and its domain-separated
// signing bytes). Because a mirror can share a mistake with the verifier, the exact-lane connected
// test feeds acknowledgements from the real production signer (runtime custody, TEST trust)
// through the same verifier. Disposable keys only.
import crypto from "node:crypto";

const canonical = (value) => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
};
const hashJson = (value) => crypto.createHash("sha256").update(canonical(value)).digest("hex");
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const sortedUnique = (values) => [...new Set(values)].sort();
const EVENT_SCOPE_FIELDS = ["eventId", "surfaceId", "recordId", "recordContractHash", "recordValueHash", "proofTargetHash", "semanticProofHash",
  "judgeProofPackageCanonicalHash", "recordJudgeAssignmentCanonicalHash", "controlCandidateCanonicalHash", "controlPacketCanonicalHash",
  "proofType", "proofAttemptId", "proofSourceId", "contentHashes", "officialHostApprovalHashes", "judge", "decision", "approvedAt"];

/** One binding per cohort record, with its source at the policy's registered URL. */
export function testBindings(sourceGroups, { tag = "a" } = {}) {
  return sourceGroups.flatMap((group) => group.recordIds.map((recordId) => ({
    adapterId: "rewards-card-terms", adapterContractHash: sha256("adapter:" + recordId), surfaceId: "REWARDS_CATALOG", recordId,
    recordValueHash: sha256("value:" + recordId + tag), proofTargetHash: sha256("target:" + recordId), sourceAuthority: "OFFICIAL_ISSUER",
    sources: [{ sourceId: "source:" + recordId, sourceRole: "PRIMARY", registryEntryHash: sha256("registry:" + recordId), url: group.sourceUrl,
      contentHash: sha256("content:" + recordId + tag), extractionAlgorithm: "native-v1", extractionContractHash: sha256("extract:" + recordId),
      officialHostApprovalHash: sha256("host:" + group.sourceHost) }],
    assertions: [{ field: "earnRate", value: "1.5" }],
  })));
}

export function semanticProofOf(binding) {
  return { schemaVersion: 1, type: "catalog-record-semantic-proof", adapterId: binding.adapterId, adapterContractHash: binding.adapterContractHash,
    surfaceId: binding.surfaceId, recordId: binding.recordId, recordValueHash: binding.recordValueHash, proofTargetHash: binding.proofTargetHash,
    sourceAuthority: binding.sourceAuthority, sources: binding.sources.map((source) => ({ ...source })), assertions: structuredClone(binding.assertions) };
}

/**
 * The acknowledgement the production signer would return for `binding`. `ackTransform` and
 * `receiptTransform` alter the ack or the receipt before they are hashed and signed, so a guard
 * test can present one wrong property under a valid signature.
 */
export function testJudgeAcknowledgement({ binding, index, attemptId, approvedAt, appSnapshotCommit, stateRoot, releaseBindingHash, judge,
  ackTransform = (ack) => ack, receiptTransform = (receipt) => receipt }) {
  const semanticProofHash = hashJson(semanticProofOf(binding));
  const proofSourceId = binding.sources[0].sourceId;
  const controlPacketCanonicalHash = hashJson({ schemaVersion: 2, type: "scoped-pilot-anchor-renewal-control", appSnapshotCommit, stateRoot,
    releaseBindingHash, proofAttemptId: attemptId });
  const controlCandidateCanonicalHash = hashJson({ schemaVersion: 1, type: "catalog-control-proof-candidate", controlPacketCanonicalHash,
    proofAttemptId: attemptId, proofSourceId });
  const judgeProofPackageCanonicalHash = sha256("proof-package:" + binding.recordId + attemptId);
  const eventId = ("pilot-anchor-" + sha256(attemptId).slice(0, 24) + "-" + String(index)).slice(0, 128);
  const assignment = { schemaVersion: 1, type: "catalog-record-judge-proof-assignment", surfaceId: binding.surfaceId, recordId: binding.recordId,
    recordValueHash: binding.recordValueHash, proofTargetHash: binding.proofTargetHash, semanticProofHash, judgeProofPackageCanonicalHash,
    controlCandidateCanonicalHash, controlPacketCanonicalHash, proofType: "SAME_SOURCE_OBSERVATION", proofAttemptId: attemptId, proofSourceId };
  const ack = ackTransform({ schemaVersion: 4, type: "catalog-record-judge-ack", eventId, surfaceId: binding.surfaceId, recordId: binding.recordId,
    recordContractHash: sha256("contract"), recordValueHash: binding.recordValueHash, proofTargetHash: binding.proofTargetHash, semanticProofHash,
    judgeProofPackageCanonicalHash, recordJudgeAssignmentCanonicalHash: hashJson(assignment), controlCandidateCanonicalHash, controlPacketCanonicalHash,
    proofType: "SAME_SOURCE_OBSERVATION", proofAttemptId: attemptId, proofSourceId,
    contentHashes: sortedUnique(binding.sources.map((source) => source.contentHash)),
    officialHostApprovalHashes: sortedUnique(binding.sources.map((source) => source.officialHostApprovalHash)),
    eventScopeHash: null, judge: "catalog-maintenance-judge", decision: "APPROVED", approvedAt });
  const { eventScopeHash: _pending, ...scopeFields } = ack;
  ack.eventScopeHash = hashJson({ schemaVersion: 1, type: "catalog-record-judge-event-scope",
    ...Object.fromEntries(EVENT_SCOPE_FIELDS.map((name) => [name, scopeFields[name]])) });
  const receiptCore = receiptTransform({ schemaVersion: 1, type: "catalog-authenticated-role-receipt", credentialId: judge.credentialId, actor: "catalog-maintenance-judge",
    capability: "APPROVE_CATALOG_RECORD", eventIds: [eventId], eventScopeHash: ack.eventScopeHash, subjectHash: hashJson(ack), decision: ack.decision,
    issuedAt: approvedAt, expiresAt: new Date(Date.parse(approvedAt) + 30 * 60_000).toISOString(),
    nonce: crypto.randomBytes(18).toString("base64url"), signatureAlgorithm: "Ed25519" });
  const signingBytes = Buffer.concat([Buffer.from("CATALYST_CATALOG_RECORD_JUDGE_ACK_V1", "utf8"), Buffer.from([0]),
    Buffer.from(hashJson(receiptCore), "hex")]);
  const signedBase = { ...ack, authenticatedApproverReceipt: { ...receiptCore,
    signatureBase64: crypto.sign(null, signingBytes, judge.privateKey).toString("base64") } };
  return { ...signedBase, ackCanonicalHash: hashJson(signedBase) };
}

/** A SUCCEEDED report for `policy` (the Worker's configured policy) and the manifest's source groups. */
export async function testCaptureLivenessReport({ policy, policyHash, sourceGroups, attemptId, completedAt, judge, tag = "a",
  approvedAt = completedAt, bindingTransform = (binding) => binding, releaseBindingHash = policy.releaseBindingHash, ackTransform, receiptTransform }) {
  const bindings = testBindings(sourceGroups, { tag }).map(bindingTransform);
  const records = bindings.map((binding, index) => ({ recordId: binding.recordId, semanticProof: semanticProofOf(binding),
    acknowledgement: testJudgeAcknowledgement({ binding, index, attemptId, approvedAt, appSnapshotCommit: policy.appSnapshotCommit,
      stateRoot: policy.stateRoot, releaseBindingHash, judge, ackTransform, receiptTransform }) }));
  return { schemaVersion: 1, type: "a6-scoped-capture-liveness-report", scope: policy.scope, policyHash, releaseBindingHash: policy.releaseBindingHash,
    appSnapshotCommit: policy.appSnapshotCommit, stateRoot: policy.stateRoot, attemptId, outcome: "SUCCEEDED", completedAt,
    sourceGroups: structuredClone(sourceGroups), records, failure: null };
}

export function testFailedLivenessReport({ policy, policyHash, attemptId, completedAt, stoppedAt = "ANCHOR_CAPTURE_FAILED" }) {
  return { schemaVersion: 1, type: "a6-scoped-capture-liveness-report", scope: policy.scope, policyHash, releaseBindingHash: policy.releaseBindingHash,
    appSnapshotCommit: policy.appSnapshotCommit, stateRoot: policy.stateRoot, attemptId, outcome: "FAILED", completedAt,
    sourceGroups: null, records: [], failure: { stoppedAt } };
}
