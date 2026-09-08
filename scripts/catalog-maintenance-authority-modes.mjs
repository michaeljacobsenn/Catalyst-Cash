export const STANDING_EDITORIAL_POLICY = "editorial-business-standing-v2";
export const STANDING_ASSET_POLICY = "asset-integrity-standing-v2";
export const STANDING_CONFIG_POLICY = "deterministic-policy-standing-v2";
const STANDING_ASSERTIONS = new Set([
  "ADOPTED_BASELINE_INTEGRITY", "SCHEDULED_MACHINE_EVALUATION",
  "ASSET_IDENTITY", "ASSET_SOURCE_APPROVAL", "APPROVED_CONFIG_HASH",
]);
export function assertionAuthority({ policyId, assertion, reviewerApproverRequired }) {
  const standing = [STANDING_EDITORIAL_POLICY, STANDING_ASSET_POLICY,
    STANDING_CONFIG_POLICY].includes(policyId);
  if (standing) return STANDING_ASSERTIONS.has(assertion) ? "STANDING_MANDATE" : "MACHINE";
  return reviewerApproverRequired ? "INDEPENDENT_HUMAN_REVIEW" : "MACHINE";
}
export function versionedClassPolicies(historical) {
  const policies = structuredClone(historical);
  Object.assign(policies.EDITORIAL_OR_BUSINESS, {
    policyId: STANDING_EDITORIAL_POLICY,
    requiredAssertions: ["ADOPTED_BASELINE_INTEGRITY", "DELIVERY_PARITY", "SCHEDULED_MACHINE_EVALUATION"],
    reviewerApproverRequired: false,
  });
  Object.assign(policies.ASSET, { policyId: STANDING_ASSET_POLICY, reviewerApproverRequired: false });
  Object.assign(policies.DETERMINISTIC_POLICY, { policyId: STANDING_CONFIG_POLICY });
  for (const policy of Object.values(policies)) {
    policy.assertionAuthority = Object.fromEntries(policy.requiredAssertions.map((assertion) =>
      [assertion, assertionAuthority({ ...policy, assertion })]));
  }
  return policies;
}
