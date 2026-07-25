function roundYield(value) {
  return parseFloat(Number(value || 0).toFixed(2));
}

/**
 * Calculates the effective yield for a purchase that may cross a tracked reward cap.
 * Rates are multipliers and cpp is cents per point, so multiplier * cpp is a percent yield.
 */
export function calculateCappedRewardYield({
  cap,
  used = 0,
  spend = 0,
  multiplier,
  baseMultiplier,
  cpp = 1,
}) {
  const highMultiplier = Number(multiplier) || 0;
  const fallbackMultiplier = Number(baseMultiplier) || 0;
  const pointValue = Number(cpp) || 0;
  const highYield = roundYield(highMultiplier * pointValue);
  const baseYield = roundYield(fallbackMultiplier * pointValue);
  const capAmount = Number(cap);
  const usedAmount = Math.max(0, Number(used) || 0);
  const spendAmount = Math.max(0, Number(spend) || 0);

  if (!Number.isFinite(capAmount) || cap == null || capAmount < 0) {
    return {
      effectiveYield: highYield,
      currentMultiplier: highMultiplier,
      isCappedOut: false,
      availableCap: null,
      spendAtHighRate: spendAmount,
      spendAtBaseRate: 0,
    };
  }

  const availableCap = Math.max(0, capAmount - usedAmount);
  if (spendAmount > 0 && spendAmount > availableCap) {
    const spendAtHighRate = availableCap;
    const spendAtBaseRate = spendAmount - availableCap;
    if (spendAtHighRate === 0) {
      return {
        effectiveYield: baseYield,
        currentMultiplier: fallbackMultiplier,
        isCappedOut: true,
        availableCap,
        spendAtHighRate,
        spendAtBaseRate,
      };
    }

    const blendedReturn =
      (spendAtHighRate * highYield / 100)
      + (spendAtBaseRate * baseYield / 100);
    const effectiveYield = roundYield((blendedReturn / spendAmount) * 100);
    return {
      effectiveYield,
      currentMultiplier: pointValue > 0 ? roundYield(effectiveYield / pointValue) : 0,
      isCappedOut: false,
      availableCap,
      spendAtHighRate,
      spendAtBaseRate,
    };
  }

  if (usedAmount >= capAmount) {
    return {
      effectiveYield: baseYield,
      currentMultiplier: fallbackMultiplier,
      isCappedOut: true,
      availableCap,
      spendAtHighRate: 0,
      spendAtBaseRate: spendAmount,
    };
  }

  return {
    effectiveYield: highYield,
    currentMultiplier: highMultiplier,
    isCappedOut: false,
    availableCap,
    spendAtHighRate: spendAmount,
    spendAtBaseRate: 0,
  };
}
