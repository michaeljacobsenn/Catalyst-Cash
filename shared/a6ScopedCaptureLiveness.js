// Scoped capture liveness: the narrower evidence the A6 issue and supersede checks may accept, for
// the approved two-card pilot only, in place of full-controller liveness (a `fullRun` heartbeat).
// It never feeds full-controller liveness, the dead-man monitor, /health or public publication.
//
// What the authenticated reporter attests (its own bearer token, CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN),
// and nothing else rests on its word: the outcome; for a FAILED report its attempt id, completion time
// and stop code (a failure can only withdraw readiness); and the completion time of a success, which
// must fall between 5 minutes before (clock skew) and 60 minutes after (one judge-receipt lifetime)
// every approval it reports.
// What the official record judge signs (policy judge key, existing APPROVE_CATALOG_RECORD capability,
// Ed25519 over the runtime's domain-separated receipt digest) and the Worker recomputes and pins to
// its own configured policy: the control packet (snapshot, state root, governed release binding hash,
// attempt), hence the attempt and the release; the record id and the APPROVED decision for every
// cohort record; the event scope, subject, assignment and control candidate; and the semantic proof
// whose sources must be the policy's registered source URL for the record (source groups hashed to the
// policy's sourceGroupsHash). Freshness is checked at every use (`maxAgeMs`, default 27 h).
// Signed by the judge but deliberately not pinned here (they are the record's content, not liveness):
// the registry entry, record value, record contract, content and host-approval hashes.
// The policy hash is the Worker's own hash of its configured policy, never the reporter's.
// Limit: a failure withdraws readiness only once it is reported. A failed anchor whose report is never
// posted leaves the last success usable until it ages out (`maxAgeMs`), so the operator procedure
// requires the day's report to be ACCEPTED before the next issue or supersede.
import { a6IssuancePolicyHash } from "./a6BoundedPilotAuthority.js";
import { a6PilotScope } from "./a6PilotScopes.js";

export const SCOPED_CAPTURE_LIVENESS_SCOPES = Object.freeze(["EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY"]);
export const SCOPED_CAPTURE_LIVENESS_MAX_AGE_MS = 27 * 60 * 60_000;
const RECORD_JUDGE_SIGNATURE_DOMAIN = "CATALYST_CATALOG_RECORD_JUDGE_ACK_V1";
const RECORD_JUDGE_ACTOR = "catalog-maintenance-judge";
const MAX_JUDGE_RECEIPT_MS = 60 * 60_000;
const CLOCK_SKEW_MS = 5 * 60_000;
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const REPORT_KEYS = ["appSnapshotCommit", "attemptId", "completedAt", "failure", "outcome", "policyHash", "records", "releaseBindingHash",
  "schemaVersion", "scope", "sourceGroups", "stateRoot", "type"];
const ACK_KEYS = ["approvedAt", "contentHashes", "controlCandidateCanonicalHash", "controlPacketCanonicalHash", "decision", "eventId",
  "eventScopeHash", "judge", "judgeProofPackageCanonicalHash", "officialHostApprovalHashes", "proofAttemptId", "proofSourceId", "proofTargetHash",
  "proofType", "recordContractHash", "recordId", "recordJudgeAssignmentCanonicalHash", "recordValueHash", "schemaVersion", "semanticProofHash",
  "surfaceId", "type"];
const RECEIPT_KEYS = ["actor", "capability", "credentialId", "decision", "eventIds", "eventScopeHash", "expiresAt", "issuedAt", "nonce",
  "schemaVersion", "signatureAlgorithm", "signatureBase64", "subjectHash", "type"];
const EVENT_SCOPE_FIELDS = ["eventId", "surfaceId", "recordId", "recordContractHash", "recordValueHash", "proofTargetHash", "semanticProofHash",
  "judgeProofPackageCanonicalHash", "recordJudgeAssignmentCanonicalHash", "controlCandidateCanonicalHash", "controlPacketCanonicalHash",
  "proofType", "proofAttemptId", "proofSourceId", "contentHashes", "officialHostApprovalHashes", "judge", "decision", "approvedAt"];
const SEMANTIC_KEYS = ["adapterContractHash", "adapterId", "assertions", "proofTargetHash", "recordId", "recordValueHash", "schemaVersion",
  "sourceAuthority", "sources", "surfaceId", "type"];
const SEMANTIC_SOURCE_KEYS = ["contentHash", "extractionAlgorithm", "extractionContractHash", "officialHostApprovalHash", "registryEntryHash",
  "sourceId", "sourceRole", "url"];
const SOURCE_GROUP_KEYS = ["index", "maximumStarts", "nominalStarts", "recordIds", "sourceHost", "sourceUrl"];

export class ScopedCaptureLivenessError extends Error {
  constructor(code) { super("a6_capture_liveness_" + code); this.code = "a6_capture_liveness_" + code; }
}
const fail = (code) => { throw new ScopedCaptureLivenessError(code); };
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const exact = (value, keys) => plain(value) && Object.keys(value).sort().join("|") === [...keys].sort().join("|");

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (plain(value)) return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
async function sha256(text) {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const hashJson = async (value) => hex(await sha256(canonical(value)));
function iso(value) {
  const parsed = Date.parse(value);
  return typeof value === "string" && Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}
function base64(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(globalThis.atob(value), (character) => character.charCodeAt(0));
    let roundTrip = "";
    for (const byte of bytes) roundTrip += String.fromCharCode(byte);
    return globalThis.btoa(roundTrip) === value ? bytes : null;
  } catch { return null; }
}
const sortedUnique = (values) => [...new Set(values)].sort();

export function scopedCaptureLivenessAllowed(policy) {
  return plain(policy) && policy.schemaVersion === 2 && SCOPED_CAPTURE_LIVENESS_SCOPES.includes(policy.scope);
}

export const A6_SCOPED_CAPTURE_RELEASE_BINDING = "CATALOG_A6_SCOPED_CAPTURE_RELEASE_BINDING";

export function a6ScopedCaptureReleasePin(policy) {
  return scopedCaptureLivenessAllowed(policy)
    && /^[a-f0-9]{40}$/.test(policy.appSnapshotCommit || "")
    && HASH.test(policy.releaseBindingReceiptCanonicalHash || "")
    ? `${policy.appSnapshotCommit}:${policy.releaseBindingReceiptCanonicalHash}` : null;
}

/** Structural validation only; what the POST route checks before anything is stored. */
export function validateScopedCaptureLivenessReport(report) {
  if (!exact(report, REPORT_KEYS) || report.schemaVersion !== 1 || report.type !== "a6-scoped-capture-liveness-report"
    || !SCOPED_CAPTURE_LIVENESS_SCOPES.includes(report.scope) || !HASH.test(report.policyHash || "") || !HASH.test(report.releaseBindingHash || "")
    || !/^[a-f0-9]{40}$/.test(report.appSnapshotCommit || "") || typeof report.stateRoot !== "string" || !report.stateRoot.startsWith("/")
    || !TOKEN.test(report.attemptId || "") || iso(report.completedAt) === null || !["SUCCEEDED", "FAILED"].includes(report.outcome)) fail("report_invalid");
  if (report.outcome === "FAILED") {
    if (report.records.length !== 0 || report.sourceGroups !== null || !exact(report.failure, ["stoppedAt"])
      || !TOKEN.test(report.failure.stoppedAt || "")) fail("report_invalid");
  } else if (report.failure !== null || !Array.isArray(report.records) || !Array.isArray(report.sourceGroups)
    || report.records.length < 1 || report.records.length > 16) fail("report_invalid");
  return report;
}

async function verifyJudgeReceipt(ack, receipt, judgeKey) {
  if (!exact(receipt, RECEIPT_KEYS) || receipt.schemaVersion !== 1 || receipt.type !== "catalog-authenticated-role-receipt"
    || receipt.signatureAlgorithm !== "Ed25519" || receipt.actor !== RECORD_JUDGE_ACTOR || receipt.capability !== "APPROVE_CATALOG_RECORD"
    || receipt.credentialId !== judgeKey.credentialId || !Array.isArray(receipt.eventIds) || receipt.eventIds.length !== 1
    || receipt.eventIds[0] !== ack.eventId || receipt.eventScopeHash !== ack.eventScopeHash || receipt.decision !== ack.decision
    || receipt.issuedAt !== ack.approvedAt || !/^[A-Za-z0-9_-]{16,128}$/.test(receipt.nonce || "")) fail("judge_receipt_invalid");
  const issued = iso(receipt.issuedAt);
  const expires = iso(receipt.expiresAt);
  if (issued === null || expires === null || expires <= issued || expires - issued > MAX_JUDGE_RECEIPT_MS
    || issued < Date.parse(judgeKey.validFrom) || expires > Date.parse(judgeKey.validUntil)) fail("judge_receipt_time_invalid");
  const signature = base64(receipt.signatureBase64);
  const spki = base64(judgeKey.publicKeySpkiBase64);
  if (!signature || signature.length !== 64 || !spki) fail("judge_signature_invalid");
  const { signatureBase64: _signature, ...core } = receipt;
  const digest = await sha256(canonical(core));
  const domain = new TextEncoder().encode(RECORD_JUDGE_SIGNATURE_DOMAIN);
  const bytes = new Uint8Array(domain.length + 1 + digest.length);
  bytes.set(domain, 0);
  bytes.set(digest, domain.length + 1);
  let verified = false;
  try {
    const key = await globalThis.crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"]);
    verified = await globalThis.crypto.subtle.verify("Ed25519", key, signature, bytes);
  } catch { verified = false; }
  if (!verified) fail("judge_signature_invalid");
}

async function verifyRecord(entry, { policy, attemptId, group, completedMs }) {
  if (!exact(entry, ["acknowledgement", "recordId", "semanticProof"])) fail("record_invalid");
  const { authenticatedApproverReceipt: receipt, ackCanonicalHash, ...ack } = entry.acknowledgement || {};
  if (!exact(ack, ACK_KEYS) || ack.schemaVersion !== 4 || ack.type !== "catalog-record-judge-ack" || ack.recordId !== entry.recordId
    || ack.judge !== RECORD_JUDGE_ACTOR || ack.decision !== "APPROVED" || ack.proofAttemptId !== attemptId || ack.proofType !== "SAME_SOURCE_OBSERVATION"
    || !Array.isArray(ack.contentHashes) || !Array.isArray(ack.officialHostApprovalHashes)) fail("acknowledgement_invalid");
  // Every derived hash is recomputed; the control packet from the Worker's own policy.
  const controlPacketCanonicalHash = await hashJson({ schemaVersion: 2, type: "scoped-pilot-anchor-renewal-control",
    appSnapshotCommit: policy.appSnapshotCommit, stateRoot: policy.stateRoot, releaseBindingHash: policy.releaseBindingHash, proofAttemptId: attemptId });
  const controlCandidateCanonicalHash = await hashJson({ schemaVersion: 1, type: "catalog-control-proof-candidate",
    controlPacketCanonicalHash, proofAttemptId: attemptId, proofSourceId: ack.proofSourceId });
  const assignment = { schemaVersion: 1, type: "catalog-record-judge-proof-assignment", surfaceId: ack.surfaceId, recordId: ack.recordId,
    recordValueHash: ack.recordValueHash, proofTargetHash: ack.proofTargetHash, semanticProofHash: ack.semanticProofHash,
    judgeProofPackageCanonicalHash: ack.judgeProofPackageCanonicalHash, controlCandidateCanonicalHash, controlPacketCanonicalHash,
    proofType: ack.proofType, proofAttemptId: attemptId, proofSourceId: ack.proofSourceId };
  const { eventScopeHash: _scope, ...scopeFields } = ack;
  const eventScopeHash = await hashJson({ schemaVersion: 1, type: "catalog-record-judge-event-scope",
    ...Object.fromEntries(EVENT_SCOPE_FIELDS.map((name) => [name, scopeFields[name]])) });
  const expectedEvent = "pilot-anchor-" + hex(await sha256(attemptId)).slice(0, 24) + "-";
  if (ack.controlPacketCanonicalHash !== controlPacketCanonicalHash || ack.controlCandidateCanonicalHash !== controlCandidateCanonicalHash
    || ack.recordJudgeAssignmentCanonicalHash !== await hashJson(assignment) || ack.eventScopeHash !== eventScopeHash
    || typeof ack.eventId !== "string" || !ack.eventId.startsWith(expectedEvent) || !/^\d{1,2}$/.test(ack.eventId.slice(expectedEvent.length))) {
    fail("acknowledgement_binding_invalid");
  }
  if (receipt?.subjectHash !== await hashJson(ack)) fail("acknowledgement_subject_invalid");
  if (ackCanonicalHash !== await hashJson({ ...ack, authenticatedApproverReceipt: receipt })) fail("acknowledgement_subject_invalid");
  await verifyJudgeReceipt(ack, receipt, policy.roleKeys.judge);
  // The semantic proof the judge signed, recomputed; its sources are this record's registered source.
  const proof = entry.semanticProof;
  if (!exact(proof, SEMANTIC_KEYS) || proof.schemaVersion !== 1 || proof.type !== "catalog-record-semantic-proof"
    || await hashJson(proof) !== ack.semanticProofHash || proof.recordId !== ack.recordId || proof.surfaceId !== ack.surfaceId
    || proof.recordValueHash !== ack.recordValueHash || proof.proofTargetHash !== ack.proofTargetHash
    || !Array.isArray(proof.sources) || proof.sources.length < 1 || proof.sources[0].sourceId !== ack.proofSourceId) fail("semantic_proof_invalid");
  for (const source of proof.sources) {
    if (!exact(source, SEMANTIC_SOURCE_KEYS) || source.url !== group.sourceUrl || !HASH.test(source.registryEntryHash || "")
      || !HASH.test(source.contentHash || "")) fail("source_not_registered");
  }
  if (canonical(sortedUnique(proof.sources.map((source) => source.contentHash))) !== canonical(ack.contentHashes)
    || canonical(sortedUnique(proof.sources.map((source) => source.officialHostApprovalHash))) !== canonical(ack.officialHostApprovalHashes)) {
    fail("semantic_proof_invalid");
  }
  const approved = iso(ack.approvedAt);
  if (approved === null || approved > completedMs + CLOCK_SKEW_MS || completedMs - approved > MAX_JUDGE_RECEIPT_MS) fail("acknowledgement_time_invalid");
}

/**
 * Verify a stored report against the Worker's configured issuance policy at `now`. Throws a coded
 * error on any failure; returns the attempt and completion on success.
 */
export async function verifyScopedCaptureLiveness(reportInput, { policy, now = new Date(), maxAgeMs = SCOPED_CAPTURE_LIVENESS_MAX_AGE_MS } = {}) {
  const report = validateScopedCaptureLivenessReport(reportInput);
  if (!scopedCaptureLivenessAllowed(policy) || report.scope !== policy.scope) fail("scope_not_approved");
  if (report.policyHash !== await a6IssuancePolicyHash(policy) || report.releaseBindingHash !== policy.releaseBindingHash
    || report.appSnapshotCommit !== policy.appSnapshotCommit || report.stateRoot !== policy.stateRoot) fail("policy_mismatch");
  const completedMs = Date.parse(report.completedAt);
  const nowMs = now.getTime();
  if (completedMs > nowMs + CLOCK_SKEW_MS) fail("from_the_future");
  if (nowMs - completedMs >= maxAgeMs) fail("stale");
  if (report.outcome !== "SUCCEEDED") fail("latest_attempt_failed");
  const scope = a6PilotScope(report.scope);
  if (await hashJson(report.sourceGroups) !== policy.sourceGroupsHash) fail("source_groups_mismatch");
  const groupFor = new Map();
  for (const group of report.sourceGroups) {
    if (!exact(group, SOURCE_GROUP_KEYS) || !Array.isArray(group.recordIds)) fail("source_groups_mismatch");
    for (const recordId of group.recordIds) groupFor.set(recordId, group);
  }
  const recordIds = report.records.map((entry) => entry?.recordId);
  if (canonical([...recordIds].sort()) !== canonical([...scope.recordIds].sort()) || new Set(recordIds).size !== recordIds.length
    || canonical([...groupFor.keys()].sort()) !== canonical([...scope.recordIds].sort())) fail("cohort_mismatch");
  for (const entry of report.records) {
    await verifyRecord(entry, { policy, attemptId: report.attemptId, group: groupFor.get(entry.recordId), completedMs });
  }
  return Object.freeze({ attemptId: report.attemptId, completedAt: report.completedAt, scope: report.scope });
}
