/** What the rewards screens say about how current the catalog is. */
export function describeRewardsCatalog({ metadata, daily, rotatingGaps, currentQuarter, getCoverage, describeUnchecked }) {
  if (daily) {
    return {
      ...metadata,
      version: metadata.builtInVersion,
      source: "daily",
      syncedAt: null,
      ageDays: null,
      ...daily,
      rotatingGaps,
      currentQuarter,
    };
  }
  const coverage = getCoverage();
  return {
    builtInVersion: metadata.builtInVersion,
    version: metadata.builtInVersion,
    source: "built-in",
    syncedAt: null,
    reviewedAt: null,
    ageDays: null,
    status: "unverified",
    isStale: true,
    evidenceAuthoritative: false,
    label: `${coverage.eligible} of ${coverage.denominator} verified`,
    coverage,
    rotatingGaps,
    currentQuarter,
    detail: describeUnchecked(coverage),
  };
}
