import {
  ACTIONABLE_COUNT_KEYS,
  ADAPTER_RESOLUTION_KEYS,
  ADAPTER_STATUS_COUNT_KEYS,
  ADAPTER_STATUS_VALUES,
  CURRENTNESS_KEYS,
  CURRENTNESS_REASON_SET,
  CURRENTNESS_REASON_VALUES,
  HASH_PATTERN,
  REQUIRED_SOURCE_SURFACE_IDS,
  REQUIRED_SOURCE_SURFACE_SET,
  SOURCE_DEBT_REASON_RULES,
  SOURCE_ELIGIBILITY_DEBT_KEYS,
} from "./catalogControlContract.js";
import {
  hasExactKeys,
  isSortedUniqueStringArray,
  isValidCounter,
  isValidIsoTimestamp,
} from "./catalogControlValidation.js";

export function adapterStatusFromCounts(statusCounts) {
  if (Number(statusCounts?.MIGRATION_REQUIRED || 0) > 0) return "MIGRATION_REQUIRED";
  if (Number(statusCounts?.BLOCKED || 0) > 0) return "BLOCKED";
  if (Number(statusCounts?.REVIEW_READY || 0) > 0) return "REVIEW_READY";
  return "FULL_PASS";
}

export function isValidAdapterStatusCounts(statusCounts, surfaceCount) {
  return Boolean(
    Number.isSafeInteger(surfaceCount) &&
    surfaceCount > 0 &&
    hasExactKeys(statusCounts, ADAPTER_STATUS_COUNT_KEYS) &&
    ADAPTER_STATUS_COUNT_KEYS.every((key) => isValidCounter(statusCounts[key])) &&
    ADAPTER_STATUS_COUNT_KEYS.reduce((total, key) => total + statusCounts[key], 0) === surfaceCount
  );
}

export function isValidAdapterResolutionCore(value, expectedBinding = null) {
  if (
    !hasExactKeys(value, ADAPTER_RESOLUTION_KEYS) ||
    !isValidAdapterStatusCounts(value.statusCounts, value.surfaceCount) ||
    !Number.isSafeInteger(value.surfaceCount) ||
    value.surfaceCount < 1 ||
    !ADAPTER_STATUS_VALUES.has(value.status) ||
    typeof value.current !== "boolean" ||
    !isValidCounter(value.currentnessBlockerCount)
  ) {
    return false;
  }
  const derivedStatus = adapterStatusFromCounts(value.statusCounts);
  const fullPass = value.statusCounts.FULL_PASS === value.surfaceCount;
  if (
    value.status !== derivedStatus ||
    value.current !== fullPass ||
    value.currentnessBlockerCount !== value.surfaceCount - value.statusCounts.FULL_PASS
  ) {
    return false;
  }
  if (!expectedBinding) return true;
  return Boolean(
    value.surfaceCount === expectedBinding.surfaceCount &&
    value.status === expectedBinding.adapterStatus &&
    value.current === expectedBinding.adapterCurrent &&
    ADAPTER_STATUS_COUNT_KEYS.every(
      (key) => value.statusCounts[key] === expectedBinding.adapterStatusCounts[key]
    )
  );
}

export function isValidCurrentnessCore(
  value,
  { sourcesTotal, pendingEvents, adapterResolution } = {},
) {
  if (
    !hasExactKeys(value, CURRENTNESS_KEYS) ||
    !hasExactKeys(value.sourceEligibilityDebtCounts, SOURCE_ELIGIBILITY_DEBT_KEYS)
  ) {
    return false;
  }
  const debt = value.sourceEligibilityDebtCounts;
  const categoryKeys = SOURCE_ELIGIBILITY_DEBT_KEYS.slice(2);
  if (
    typeof value.fullyCurrent !== "boolean" ||
    !isSortedUniqueStringArray(value.reasons, CURRENTNESS_REASON_SET) ||
    value.reasons.length > CURRENTNESS_REASON_VALUES.length ||
    !isValidCounter(value.unresolvedSourceCount) ||
    SOURCE_ELIGIBILITY_DEBT_KEYS.some((key) => !isValidCounter(debt[key])) ||
    !isValidCounter(sourcesTotal) ||
    !isValidCounter(pendingEvents) ||
    debt.activeSources !== sourcesTotal ||
    debt.ineligibleSources !== value.unresolvedSourceCount ||
    debt.ineligibleSources > debt.activeSources ||
    categoryKeys.some((key) => debt[key] > debt.ineligibleSources) ||
    debt.officialOwnershipSources > debt.sourcePolicySources ||
    (
      debt.ineligibleSources > 0 &&
      categoryKeys.every((key) => debt[key] === 0)
    ) ||
    debt.otherSources +
      Math.max(0, ...categoryKeys.filter((key) => key !== "otherSources").map((key) => debt[key])) >
      debt.ineligibleSources ||
    !isValidCounter(value.requiredSourceSurfaceCount) ||
    value.requiredSourceSurfaceCount !== REQUIRED_SOURCE_SURFACE_IDS.length ||
    !isValidCounter(value.zeroFactRequiredSourceSurfaceCount) ||
    value.zeroFactRequiredSourceSurfaceCount > value.requiredSourceSurfaceCount ||
    !isSortedUniqueStringArray(value.zeroFactRequiredSourceSurfaceIds, REQUIRED_SOURCE_SURFACE_SET) ||
    value.zeroFactRequiredSourceSurfaceIds.length !== value.zeroFactRequiredSourceSurfaceCount ||
    !isValidCounter(value.unresolvedSurfaceCount) ||
    !isValidCounter(value.migrationRequiredCount) ||
    !isValidCounter(value.overdueCount) ||
    value.overdueCount > value.unresolvedSurfaceCount ||
    (value.oldestPendingAt !== null && !isValidIsoTimestamp(value.oldestPendingAt)) ||
    !isValidCounter(value.expectedSurfaceCount) ||
    !isValidCounter(value.observedSurfaceCount) ||
    !isValidCounter(value.expectedComponentCount) ||
    !isValidCounter(value.observedComponentCount) ||
    !HASH_PATTERN.test(String(value.currentnessHash || ""))
  ) {
    return false;
  }

  const reasonSet = new Set(value.reasons);
  const sourceDebtReasonsMatch = SOURCE_DEBT_REASON_RULES.every(
    ([reason, key]) => reasonSet.has(reason) === (debt[key] > 0)
  );
  const adapterMatches = !adapterResolution || Boolean(
    isValidAdapterResolutionCore(adapterResolution) &&
    value.unresolvedSurfaceCount >= adapterResolution.currentnessBlockerCount &&
    value.migrationRequiredCount >= adapterResolution.statusCounts.MIGRATION_REQUIRED &&
    reasonSet.has("ADAPTER_RESOLUTION_UNRESOLVED") ===
      (adapterResolution.currentnessBlockerCount > 0) &&
    reasonSet.has("ADAPTER_MIGRATION_REQUIRED") ===
      (adapterResolution.statusCounts.MIGRATION_REQUIRED > 0)
  );
  return Boolean(
    sourceDebtReasonsMatch &&
    adapterMatches &&
    reasonSet.has("SURFACE_SOURCE_FACTS_UNRESOLVED") ===
      (value.zeroFactRequiredSourceSurfaceCount > 0) &&
    reasonSet.has("SURFACE_CHECKS_UNRESOLVED") ===
      (value.unresolvedSurfaceCount > 0) &&
    reasonSet.has("SURFACE_CLASSIFICATION_INCOMPLETE") ===
      (value.migrationRequiredCount > 0) &&
    reasonSet.has("OPEN_WORK_EVENTS") === (pendingEvents > 0)
  );
}

export function normalizeCurrentness(value, heartbeat, expectedBinding, adapterResolution) {
  if (
    !hasExactKeys(value, CURRENTNESS_KEYS) ||
    !hasExactKeys(value?.sourceEligibilityDebtCounts, SOURCE_ELIGIBILITY_DEBT_KEYS)
  ) {
    return { ok: false, error: "invalid_heartbeat_currentness_shape" };
  }
  if (
    !isValidCurrentnessCore(value, {
      sourcesTotal: heartbeat.counts.sourcesTotal,
      pendingEvents: heartbeat.counts.pendingEvents,
      adapterResolution,
    })
  ) {
    return { ok: false, error: "invalid_heartbeat_currentness" };
  }

  const debt = Object.fromEntries(
    SOURCE_ELIGIBILITY_DEBT_KEYS.map((key) => [key, value.sourceEligibilityDebtCounts[key]])
  );
  const observedCountsMatch =
    value.observedSurfaceCount === heartbeat.counts.surfacesDiscovered &&
    value.observedComponentCount === heartbeat.counts.componentsDiscovered;
  const expectedCountsMatch =
    value.expectedSurfaceCount === expectedBinding.surfaceCount &&
    value.expectedComponentCount === expectedBinding.componentCount;
  const pendingTimeMatches =
    (heartbeat.counts.pendingEvents === 0 && value.oldestPendingAt === null) ||
    (
      heartbeat.counts.pendingEvents > 0 &&
      value.oldestPendingAt !== null &&
      Date.parse(value.oldestPendingAt) <= Date.parse(heartbeat.completedAt)
    );
  const hasActionableCounts = ACTIONABLE_COUNT_KEYS.some(
    (key) => Number(heartbeat.counts[key] || 0) > 0
  );
  const hasSourceDebt = SOURCE_ELIGIBILITY_DEBT_KEYS.slice(1).some(
    (key) => debt[key] > 0
  );
  const hasCurrentnessDebt =
    value.reasons.length > 0 ||
    value.unresolvedSourceCount > 0 ||
    hasSourceDebt ||
    value.zeroFactRequiredSourceSurfaceCount > 0 ||
    value.zeroFactRequiredSourceSurfaceIds.length > 0 ||
    value.unresolvedSurfaceCount > 0 ||
    value.migrationRequiredCount > 0 ||
    value.overdueCount > 0 ||
    value.oldestPendingAt !== null ||
    value.expectedSurfaceCount !== value.observedSurfaceCount ||
    value.expectedComponentCount !== value.observedComponentCount ||
    hasActionableCounts;

  if (
    !observedCountsMatch ||
    !expectedCountsMatch ||
    !pendingTimeMatches ||
    value.fullyCurrent === hasCurrentnessDebt ||
    (heartbeat.status === "completed") !== value.fullyCurrent ||
    (heartbeat.status === "completed" && !adapterResolution.current)
  ) {
    return { ok: false, error: "contradictory_heartbeat_currentness" };
  }

  return {
    ok: true,
    value: {
      fullyCurrent: value.fullyCurrent,
      reasons: [...value.reasons],
      unresolvedSourceCount: value.unresolvedSourceCount,
      sourceEligibilityDebtCounts: debt,
      requiredSourceSurfaceCount: value.requiredSourceSurfaceCount,
      zeroFactRequiredSourceSurfaceCount: value.zeroFactRequiredSourceSurfaceCount,
      zeroFactRequiredSourceSurfaceIds: [...value.zeroFactRequiredSourceSurfaceIds],
      unresolvedSurfaceCount: value.unresolvedSurfaceCount,
      migrationRequiredCount: value.migrationRequiredCount,
      overdueCount: value.overdueCount,
      oldestPendingAt: value.oldestPendingAt,
      expectedSurfaceCount: value.expectedSurfaceCount,
      observedSurfaceCount: value.observedSurfaceCount,
      expectedComponentCount: value.expectedComponentCount,
      observedComponentCount: value.observedComponentCount,
      currentnessHash: value.currentnessHash,
    },
  };
}
