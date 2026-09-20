// Local association evidence only; authentication remains at admission and selector boundaries.
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const fail = () => { throw new Error("SCOPED_AUTHORITY_EVIDENCE_MISMATCH"); };
const PAIR = ["admissionCanonicalHash", "executionCanonicalHash", "executionBytesHash"];
const CLAIM = ["occurrence", "claimToken", "owner", "ownerEpoch", "selectionHash", "authorityEpoch", "cohortHash"];
const sameKeys = (value, keys) => value && Object.keys(value).sort().join() === [...keys].sort().join();
export function verifyScopedAuthorityPairEvidence(pair, admissionHash) {
  if (!sameKeys(pair, PAIR) || PAIR.some(key => typeof pair[key] !== "string" || !HASH.test(pair[key]))
    || pair.admissionCanonicalHash !== admissionHash) fail();
  return Object.freeze({ ...pair });
}
export function scopedClaimAuthorityEvidence(claim) {
  const pair = verifyScopedAuthorityPairEvidence(claim.authorityEvidence, claim.admissionAuthorityHash);
  return { ...pair, occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
    ownerEpoch: claim.ownerEpoch, selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch,
    cohortHash: claim.authority.cohortHash };
}
export function verifyScopedAttemptEvidence(evidence, { attemptId, expected, claim = null }) {
  if (!sameKeys(evidence, [...PAIR, ...CLAIM, "attemptId"]) || typeof attemptId !== "string"
    || !TOKEN.test(attemptId) || evidence.attemptId !== attemptId
    || PAIR.some(key => typeof evidence[key] !== "string" || !HASH.test(evidence[key]))
    || evidence.executionBytesHash !== expected?.authorityHash
    || CLAIM.some(key => evidence[key] !== expected?.[key])) fail();
  if (claim) {
    const original = scopedClaimAuthorityEvidence(claim);
    if ([...PAIR, ...CLAIM].some(key => evidence[key] !== original[key])) fail();
  }
  return structuredClone(evidence);
}
export function retainScopedAttemptEvidence(claim, execution) {
  return verifyScopedAttemptEvidence({ ...scopedClaimAuthorityEvidence(claim), attemptId: execution.attemptId },
    { attemptId: execution.attemptId, expected: execution.expected, claim });
}
// Recheck durable associations before status/recovery can use a stored report.
// This is consistency checking, not authentication of an attacker-writable state file.
export function verifyPersistedScopedAuthorityEvidence(row) {
  if (!row.claimEvidence && !row.executionEvidence && !row.report?.payload?.authorityEvidence) return;
  const original = row.claimEvidence;
  if (!sameKeys(original, [...PAIR, ...CLAIM]) || original.admissionCanonicalHash !== row.admissionAuthorityHash
    || original.occurrence !== row.id || original.owner !== row.owner || original.ownerEpoch !== row.epoch
    || original.authorityEpoch !== row.authority.epoch || original.cohortHash !== row.authority.cohortHash
    || original.selectionHash !== row.selectionHash || !TOKEN.test(original.claimToken || "")
    || (row.claimToken !== undefined && row.claimToken !== original.claimToken)) fail();
  verifyScopedAuthorityPairEvidence(Object.fromEntries(PAIR.map(key => [key, original[key]])), row.admissionAuthorityHash);
  const expected = { ...original, authorityHash: original.executionBytesHash };
  if (row.executionEvidence) {
    verifyScopedAttemptEvidence(row.executionEvidence, { attemptId: row.executionEvidence.attemptId, expected });
    if (PAIR.some(key => row.executionEvidence[key] !== original[key])) fail();
  }
  if (row.report) {
    const retained = row.executionEvidence ?? { ...original, attemptId: null };
    const projected = row.report.payload.authorityEvidence;
    if (!sameKeys(projected, [...PAIR, ...CLAIM, "attemptId"])
      || [...PAIR, ...CLAIM, "attemptId"].some(key => projected[key] !== retained[key])
      || row.report.payload.authority.epoch !== original.authorityEpoch
      || row.report.payload.authority.cohortHash !== original.cohortHash
      || (row.result?.code === 0 && !row.executionEvidence)) fail();
  }
}
