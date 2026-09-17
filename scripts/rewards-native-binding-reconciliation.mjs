import {
  isCanonicalIso,
  isHash,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

const GOVERNED_SURFACES = new Set(["REWARDS_CATALOG", "ROTATING_CATEGORIES"]);
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 86_400_000;

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function recordKey(surfaceId, recordId) {
  return String(surfaceId) + "\u0000" + String(recordId);
}

function appendReason(reasons, value) {
  if (!reasons.includes(value)) reasons.push(value);
}

function expectedRecords(plan) {
  if (!Array.isArray(plan?.records) || typeof plan.recordSetHash !== "string"
    || plan.recordSetHash !== sha256Canonical(plan.records)) {
    throw new TypeError("native binding reconciliation plan is invalid");
  }
  const byKey = new Map();
  for (const record of plan.records) {
    if (!GOVERNED_SURFACES.has(record?.surfaceId)) continue;
    if (typeof record.recordId !== "string" || record.recordId.length === 0) {
      throw new TypeError("native binding reconciliation plan record is invalid");
    }
    const key = recordKey(record.surfaceId, record.recordId);
    if (byKey.has(key)) throw new TypeError("native binding reconciliation plan has duplicate records");
    byKey.set(key, record);
  }
  return byKey;
}

function bindingGroups(bindings) {
  if (!Array.isArray(bindings)) throw new TypeError("native binding reconciliation bindings are invalid");
  const groups = new Map();
  for (const binding of bindings) {
    if (!GOVERNED_SURFACES.has(binding?.surfaceId)
      || typeof binding?.recordId !== "string" || binding.recordId.length === 0) {
      throw new TypeError("native binding reconciliation binding is invalid");
    }
    const key = recordKey(binding.surfaceId, binding.recordId);
    const group = groups.get(key) || [];
    group.push(binding);
    groups.set(key, group);
  }
  return groups;
}

function bindingContractReasons(binding, record) {
  const reasons = [];
  if (!isHash(binding.recordValueHash) || !isHash(binding.adapterContractHash)
    || !isHash(binding.proofTargetHash) || binding.recordValueHash !== record.recordValueHash
    || binding.adapterId !== record.adapterId
    || binding.adapterContractHash !== record.adapterContractHash
    || binding.proofTargetHash !== record.proofTargetHash
    || binding.sourceAuthority !== record.sourceAuthority) {
    appendReason(reasons, "NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH");
  }
  const expected = new Map();
  for (const assertion of record.requiredAssertions || []) {
    if (!assertion || typeof assertion.proofUnit !== "string"
      || typeof assertion.fieldPath !== "string" || typeof assertion.fieldPattern !== "string"
       || typeof assertion.role !== "string" || typeof assertion.type !== "string"
       || !isHash(assertion.valueHash)) {
      appendReason(reasons, "NATIVE_TO_APP_PLAN_ASSERTION_PROFILE_INVALID");
      continue;
    }
    if (expected.has(assertion.proofUnit)) {
      appendReason(reasons, "NATIVE_TO_APP_PLAN_ASSERTION_DUPLICATE");
    }
    expected.set(assertion.proofUnit, assertion);
  }
  const actual = new Map();
  for (const assertion of binding.assertions || []) {
    if (!assertion || typeof assertion.proofUnit !== "string" || !isHash(assertion.valueHash)
      || !isHash(assertion.sourceContentHash) || actual.has(assertion.proofUnit)) {
      appendReason(reasons, "NATIVE_TO_APP_DUPLICATE_ASSERTION");
      continue;
    }
    actual.set(assertion.proofUnit, assertion);
  }
  if (actual.size !== expected.size) appendReason(reasons, "NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH");
  for (const [proofUnit, expectedAssertion] of expected) {
    const assertion = actual.get(proofUnit);
    if (!assertion || assertion.fieldPath !== expectedAssertion.fieldPath
      || assertion.fieldPattern !== expectedAssertion.fieldPattern
      || assertion.role !== expectedAssertion.role
      || assertion.valueHash !== expectedAssertion.valueHash
      || (assertion.valueType ?? assertion.type) !== expectedAssertion.type) {
      appendReason(reasons, "NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH");
      continue;
    }
    const source = binding.sources?.[assertion.sourceIndex];
    if (!Number.isInteger(assertion.sourceIndex)
       || !source || !isHash(source.contentHash)
      || assertion.sourceContentHash !== source.contentHash) {
      appendReason(reasons, "NATIVE_TO_APP_ASSERTION_SOURCE_MISMATCH");
    }
  }
  const candidateUrls = new Set((record.sourceCandidates || [])
    .filter((candidate) => typeof candidate?.url === "string" && candidate.url.length > 0)
    .map((candidate) => candidate.url));
  if (candidateUrls.size === 0 || !Array.isArray(binding.sources)
    || binding.sources.length < record.minimumAuthoritativeSources
     || binding.sources.some((source) => !source || typeof source.url !== "string"
       || !isHash(source.contentHash) || !isHash(source.captureHash) || !candidateUrls.has(source.url))) {
    appendReason(reasons, "NATIVE_TO_APP_SOURCE_OR_LIFECYCLE_MISMATCH");
  }
  return reasons;
}

function currentnessReasons(binding, record, asOf) {
  const reasons = [];
  const observed = Date.parse(binding.observedAt);
  const expires = Date.parse(binding.expiresAt);
  const now = Date.parse(asOf);
  if (!isCanonicalIso(binding.observedAt) || !isCanonicalIso(binding.expiresAt)
    || !Number.isFinite(observed) || !Number.isFinite(expires) || expires <= observed) {
    appendReason(reasons, "NATIVE_TO_APP_SOURCE_OR_LIFECYCLE_MISMATCH");
    return { status: "INVALID", reasons };
  }
  if (observed > now + MAX_FUTURE_SKEW_MS) {
    appendReason(reasons, "NATIVE_TO_APP_FUTURE_INVALID");
  }
  if (expires <= now || now - observed > record.freshnessSlaDays * DAY_MS
    || expires - observed > record.freshnessSlaDays * DAY_MS) {
    appendReason(reasons, "NATIVE_TO_APP_STALE");
  }
  return { status: reasons.length === 0 ? "CURRENT" : reasons.includes("NATIVE_TO_APP_FUTURE_INVALID")
    ? "FUTURE_INVALID" : "STALE", reasons };
}

function policyOutcome(record) {
  const debt = [...new Set(record.evidenceDebtReasonCodes || [])].sort(compareCodePoints);
  return {
    status: debt.length === 0 ? "RESOLVED" : "BLOCKED",
    reasonCodes: debt.map((reason) => "NATIVE_TO_APP_POLICY_BLOCKED:" + reason),
  };
}

/**
 * Reconciles every selected governed record. It only prepares diagnostics and
 * accepted matching bindings; it never provides operational authorization.
 */
export function reconcileNativeRewardsBindings({ bindings, plan, asOf }) {
  if (!isCanonicalIso(asOf)) throw new TypeError("native binding reconciliation clock is invalid");
  const expected = expectedRecords(plan);
  const grouped = bindingGroups(bindings);
  const accepted = [];
  const outcomes = [];

  for (const [key, record] of expected) {
    const group = grouped.get(key) || [];
    const policy = policyOutcome(record);
    const reasons = [...policy.reasonCodes];
    let bindingStatus = "MISSING";
    let currentnessStatus = "NOT_EVALUATED";
    if (group.length === 0) {
      appendReason(reasons, "NATIVE_TO_APP_RECORD_BINDING_MISSING");
    } else if (group.length > 1) {
      bindingStatus = "AMBIGUOUS";
      appendReason(reasons, "NATIVE_TO_APP_DUPLICATE_RECORD_BINDING");
    } else {
      const binding = group[0];
      const contractReasons = bindingContractReasons(binding, record);
      const currentness = currentnessReasons(binding, record, asOf);
      reasons.push(...contractReasons, ...currentness.reasons);
      bindingStatus = contractReasons.length === 0 ? "MATCHED" : "INCOMPATIBLE";
      currentnessStatus = currentness.status;
      if (policy.status === "RESOLVED" && bindingStatus === "MATCHED" && currentnessStatus === "CURRENT") {
        accepted.push(structuredClone(binding));
      }
    }
    const reasonCodes = [...new Set(reasons)].sort(compareCodePoints);
    outcomes.push({
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      policyStatus: policy.status,
      bindingStatus,
      currentnessStatus,
      preparationStatus: reasonCodes.length === 0 ? "READY" : "BLOCKED",
      bindingPrepared: reasonCodes.length === 0,
      reasonCodes,
    });
  }

  for (const [key, group] of grouped) {
    if (expected.has(key)) continue;
    for (const binding of group) {
      outcomes.push({
        surfaceId: binding.surfaceId,
        recordId: binding.recordId,
        policyStatus: "BLOCKED",
        bindingStatus: "UNEXPECTED",
        currentnessStatus: "NOT_EVALUATED",
        preparationStatus: "BLOCKED",
        bindingPrepared: false,
        reasonCodes: ["NATIVE_TO_APP_UNEXPECTED_RECORD_BINDING"],
      });
    }
  }
  outcomes.sort((left, right) => compareCodePoints(recordKey(left.surfaceId, left.recordId),
    recordKey(right.surfaceId, right.recordId)));
  return { bindings: accepted, outcomes, operationalAuthorization: false };
}
