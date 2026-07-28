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
  const hasCap = cap != null && Number.isFinite(capAmount) && capAmount >= 0;
  const availableCap = hasCap ? Math.max(0, capAmount - usedAmount) : null;
  let effectiveYield = highYield;
  let currentMultiplier = highMultiplier;
  let isCappedOut = false;
  let spendAtHighRate = spendAmount;
  let spendAtBaseRate = 0;

  if (availableCap != null && usedAmount >= capAmount) {
    effectiveYield = baseYield;
    currentMultiplier = fallbackMultiplier;
    isCappedOut = true;
    spendAtHighRate = 0;
    spendAtBaseRate = spendAmount;
  } else if (availableCap != null && spendAmount > availableCap) {
    spendAtHighRate = availableCap;
    spendAtBaseRate = spendAmount - availableCap;
    const blendedReturn =
      (spendAtHighRate * highYield / 100)
      + (spendAtBaseRate * baseYield / 100);
    effectiveYield = roundYield((blendedReturn / spendAmount) * 100);
    currentMultiplier = pointValue > 0 ? roundYield(effectiveYield / pointValue) : 0;
  }

  return {
    effectiveYield,
    currentMultiplier,
    isCappedOut,
    availableCap,
    spendAtHighRate,
    spendAtBaseRate,
  };
}
