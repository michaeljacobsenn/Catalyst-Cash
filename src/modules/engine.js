/**
 * Catalyst Cash Native Strategy Engine
 * This engine handles strict mathematical constraints (floors, pace, debt arbitrage)
 * natively to ensure reliable calculations without relying on LLM hallucinations.
 */

  import { cmpString,fromCents,toBps,toCents } from "./moneyMath.js";
  import { simulateDebtPayoff } from "./debtPayoff.js";
  import { clamp, getGradeLetter } from "./mathHelpers.js";
  import { getDebtSourceId } from "./assetSourceIds.js";
  import { getVisibleCardBalance } from "./portfolio/cardBalances.js";
  import { computeCreditUtilizationSummary } from "./portfolio/creditUtilization.js";
  import { rolloverRenewalForToday } from "./renewalSchedule";

// Helper: Add days to a date string (YYYY-MM-DD)
export function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().split("T")[0];
}

// Helper: Calculate days between two dates
export function daysBetween(date1, date2) {
  const d1 = new Date(date1);
  const d2 = new Date(date2);
  // Use Math.round instead of floor to safely handle Daylight Savings Time (DST)
  // fractional day differences (e.g. 23 hours rounding to 1 day)
  return Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
}

// Helper: Get next occurrence of a specific day of the month
export function getNextDateForDayOfMonth(anchorDate, dayOfMonth) {
  const d = new Date(anchorDate);
  const currentDay = d.getUTCDate();
  const currentMonth = d.getUTCMonth();
  const currentYear = d.getUTCFullYear();

  // If the due day is today or later this month, it's this month. Otherwise, next month.
  let targetMonth = currentDay <= dayOfMonth ? currentMonth : currentMonth + 1;
  let targetYear = currentYear;

  if (targetMonth > 11) {
    targetMonth = 0;
    targetYear++;
  }

  // Handle short months (e.g. Feb 30th -> Feb 28th)
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const safeDay = Math.min(dayOfMonth, daysInTargetMonth);

  const targetDate = new Date(Date.UTC(targetYear, targetMonth, safeDay));
  return targetDate.toISOString().split("T")[0];
}

// Helper: Find next payday based on frequency
export function getNextPayday(anchorDate, paydayDayOfWeek) {
  const daysOfWeek = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const targetDayIdx = daysOfWeek.indexOf(paydayDayOfWeek.toLowerCase().trim());

  if (targetDayIdx === -1) return addDays(anchorDate, 7); // Fallback

  const d = new Date(anchorDate);
  const currentDayIdx = d.getUTCDay();

  let daysUntilTarget = targetDayIdx - currentDayIdx;
  if (daysUntilTarget <= 0) daysUntilTarget += 7;

  return addDays(anchorDate, daysUntilTarget);
}

function normalizeName(value, fallback = "Debt") {
  const text = String(value || "").trim();
  return text || fallback;
}

function parseDueDay(value) {
  const day = Number.parseInt(value, 10);
  if (!Number.isFinite(day) || day < 1) return null;
  return Math.min(day, 31);
}

function isCardChargedRenewal(renewal, cards) {
  if (String(renewal?.chargedToType || "").trim().toLowerCase() === "card") return true;

  const chargedToId = String(renewal?.chargedToId || "").trim();
  if (chargedToId && cards.some(c => String(c?.id || "") === chargedToId)) return true;

  const chargedTo = String(renewal?.chargedTo || "")
    .trim()
    .toLowerCase();
  if (!chargedTo) return false;
  return cards.some(c => {
    const names = [c?.name, c?.nickname, c?.institution]
      .map(v =>
        String(v || "")
          .trim()
          .toLowerCase()
      )
      .filter(Boolean);
    return names.some(n => chargedTo === n || chargedTo.includes(n));
  });
}

function compareAvalanchePriority(a, b) {
  if (a.aprBps !== b.aprBps) return b.aprBps - a.aprBps;
  if (a.balanceCents !== b.balanceCents) return a.balanceCents - b.balanceCents;
  if (a.minimumCents !== b.minimumCents) return b.minimumCents - a.minimumCents;
  return cmpString(a.name, b.name);
}

function compareCfiPriority(a, b) {
  // Compare balance/minimum without floating-point division:
  // a.balance/a.min < b.balance/b.min  <=>  a.balance*b.min < b.balance*a.min
  const left = a.balanceCents * b.minimumCents;
  const right = b.balanceCents * a.minimumCents;
  if (left !== right) return left - right;
  if (a.aprBps !== b.aprBps) return b.aprBps - a.aprBps;
  if (a.balanceCents !== b.balanceCents) return a.balanceCents - b.balanceCents;
  return cmpString(a.name, b.name);
}

function comparePromoPriority(a, b) {
  // Urgency score = balance * postAPR / daysToExpiration (compare ratios exactly).
  const left = a.balanceCents * a.postAprBps * b.daysToExp;
  const right = b.balanceCents * b.postAprBps * a.daysToExp;
  if (left !== right) return right - left;
  if (a.daysToExp !== b.daysToExp) return a.daysToExp - b.daysToExp;
  return compareAvalanchePriority(a, b);
}

function getCfiThreshold(payFrequency, daysToNextPaycheck) {
  const freq = String(payFrequency || "").toLowerCase();
  if (freq.includes("weekly") && freq.includes("bi")) return 35;
  if (freq.includes("weekly")) return 50;
  if (freq.includes("semi")) return 30;
  if (freq.includes("monthly")) return 25;
  if (daysToNextPaycheck <= 8) return 50;
  if (daysToNextPaycheck <= 16) return 35;
  return 25;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function estimateWeeklyIncomeCents(config) {
  const freq = String(config?.payFrequency || "bi-weekly").toLowerCase();
  if (config?.incomeType === "hourly") {
    const hourly = Math.max(0, toCents(config?.hourlyRateNet || 0));
    const hours = Math.max(0, Number(config?.typicalHours) || 0);
    const paycheck = hourly * hours;
    // Weekly equivalents via exact annual cycles / 52, matching the standard
    // branch below (semi-monthly = 24 checks/yr, monthly = 12).
    if (freq.includes("weekly") && !freq.includes("bi")) return paycheck;
    if (freq.includes("bi") || freq === "every-2-weeks") return Math.round(paycheck / 2);
    if (freq.includes("semi") || freq.includes("twice")) return Math.round((paycheck * 24) / 52);
    if (freq === "monthly") return Math.round((paycheck * 12) / 52);
    return Math.round(paycheck / 2);
  }
  if (config?.incomeType === "variable") {
    const avg = Math.max(0, toCents(config?.averagePaycheck || 0));
    if (freq.includes("weekly") && !freq.includes("bi")) return avg;
    if (freq.includes("bi") || freq === "every-2-weeks") return Math.round(avg / 2);
    if (freq.includes("semi") || freq.includes("twice")) return Math.round((avg * 24) / 52);
    if (freq === "monthly") return Math.round((avg * 12) / 52);
    return Math.round(avg / 2);
  }
  const standard = Math.max(0, toCents(config?.paycheckStandard || 0));
  const firstOfMonth = Math.max(0, toCents(config?.paycheckFirstOfMonth || 0));
  if (standard <= 0 && firstOfMonth <= 0) return 0;
  // Estimate annual → weekly
  let annualCents = 0;
  if (firstOfMonth > 0) {
    if (freq.includes("weekly") && !freq.includes("bi")) annualCents = firstOfMonth * 12 + standard * 40;
    else if (freq.includes("bi") || freq === "every-2-weeks") annualCents = firstOfMonth * 12 + standard * 14;
    else if (freq.includes("semi") || freq.includes("twice")) annualCents = (firstOfMonth + standard) * 12;
    else if (freq === "monthly") annualCents = firstOfMonth * 12;
    else annualCents = firstOfMonth * 12 + standard * 14;
  } else {
    if (freq.includes("weekly") && !freq.includes("bi")) annualCents = standard * 52;
    else if (freq.includes("bi") || freq === "every-2-weeks") annualCents = standard * 26;
    else if (freq.includes("semi") || freq.includes("twice")) annualCents = standard * 24;
    else if (freq === "monthly") annualCents = standard * 12;
    else annualCents = standard * 26;
  }
  return Math.round(annualCents / 52);
}

function buildAuditSignals(
  config,
  {
    snapshotDate,
    cards = [],
    debtEntries = [],
    checkingBalanceCents = 0,
    savingsTotalCents = 0,
    totalCheckingFloorCents = 0,
    timeCriticalAmountCents = 0,
    requiredTransferCents = 0,
    operationalSurplusCents = 0,
    reconnectConnectionIds,
  }
) {
  const emergencyReserveTargetCents = Math.max(0, toCents(config?.emergencyReserveTarget || 0));
  const weeklySpendAllowanceCents = Math.max(0, toCents(config?.weeklySpendAllowance || 0));
  const totalDebtCents = debtEntries.reduce((sum, debt) => sum + Math.max(0, debt.balanceCents || 0), 0);
  const utilizationSummary = computeCreditUtilizationSummary(cards || [], reconnectConnectionIds);
  const revolvingDebtCents = toCents(utilizationSummary.totalCreditBalance);
  const totalCardLimitCents = toCents(utilizationSummary.totalCreditLimit);
  const utilizationPct = utilizationSummary.creditUtilization == null
    ? null
    : round1(utilizationSummary.creditUtilization);
  const emergencyCoverageWeeks =
    weeklySpendAllowanceCents > 0 ? round1(savingsTotalCents / weeklySpendAllowanceCents) : null;
  const liquidityBufferCents = checkingBalanceCents - totalCheckingFloorCents - timeCriticalAmountCents;
  const toxicDebtCount = debtEntries.filter(debt => (debt.aprBps || 0) > 3600).length;
  const highAprCount = debtEntries.filter(debt => (debt.aprBps || 0) >= 2500).length;
  const criticalPromoExpiryCount = debtEntries.filter(debt => {
    if (!debt.hasPromoApr || !debt.promoAprExp) return false;
    const daysToExp = daysBetween(snapshotDate, debt.promoAprExp);
    return daysToExp > 0 && daysToExp <= 30;
  }).length;
  const promoExpiryCount = debtEntries.filter(debt => {
    if (!debt.hasPromoApr || !debt.promoAprExp) return false;
    const daysToExp = daysBetween(snapshotDate, debt.promoAprExp);
    return daysToExp > 0 && daysToExp <= 90;
  }).length;

  const liquidityScore =
    liquidityBufferCents >= weeklySpendAllowanceCents
      ? 20
      : liquidityBufferCents >= 0
        ? 15
        : requiredTransferCents > 0
          ? 5
          : 8;
  const emergencyScore =
    emergencyReserveTargetCents > 0
      ? clamp(Math.round((savingsTotalCents / emergencyReserveTargetCents) * 20), 0, 20)
      : savingsTotalCents >= totalCheckingFloorCents
        ? 16
        : savingsTotalCents > 0
          ? 8
          : 0;
  const cashFlowScore =
    operationalSurplusCents > 0
      ? 20
      : liquidityBufferCents >= 0
        ? 12
        : 4;
  const debtScore = clamp(
    20 -
      toxicDebtCount * 10 -
      highAprCount * 3 -
      (totalDebtCents > Math.max(checkingBalanceCents + savingsTotalCents, totalCheckingFloorCents * 2) ? 4 : 0),
    0,
    20
  );
  const utilizationScore =
    utilizationPct == null
      ? 12
      : utilizationPct <= 10
        ? 20
        : utilizationPct <= 30
          ? 15
          : utilizationPct <= 50
            ? 10
            : utilizationPct <= 85
              ? 5
              : 0;

  const nativeScore = clamp(
    liquidityScore + emergencyScore + cashFlowScore + debtScore + utilizationScore,
    0,
    100
  );

  const riskFlags = [];
  if (requiredTransferCents > 0) riskFlags.push("transfer-needed");
  if (liquidityBufferCents < 0) riskFlags.push("floor-breach-risk");
  if (toxicDebtCount > 0) riskFlags.push("toxic-apr");
  if (criticalPromoExpiryCount > 0) riskFlags.push("critical-promo-expiry");
  else if (promoExpiryCount > 0) riskFlags.push("promo-expiry");
  if (utilizationPct != null && utilizationPct >= 85) riskFlags.push("high-utilization");
  else if (utilizationPct != null && utilizationPct >= 30) riskFlags.push("elevated-utilization");
  if (emergencyCoverageWeeks != null && emergencyCoverageWeeks < 4) riskFlags.push("thin-emergency-fund");

  // Savings rate: operationalSurplus / estimated weekly income
  const weeklyIncomeCents = estimateWeeklyIncomeCents(config);
  const savingsRatePct = weeklyIncomeCents > 0
    ? round1((operationalSurplusCents / weeklyIncomeCents) * 100)
    : null;
  if (savingsRatePct != null && savingsRatePct < 0) riskFlags.push("negative-savings-rate");

  return {
    nativeScore: {
      score: nativeScore,
      grade: getGradeLetter(nativeScore),
    },
    liquidity: {
      checkingAfterFloorAndBills: fromCents(liquidityBufferCents),
      transferNeeded: fromCents(requiredTransferCents),
      timeCriticalBills: fromCents(timeCriticalAmountCents),
    },
    emergencyFund: {
      current: fromCents(savingsTotalCents),
      target: fromCents(emergencyReserveTargetCents),
      coverageWeeks: emergencyCoverageWeeks,
    },
    debt: {
      total: fromCents(totalDebtCents),
      toxicDebtCount,
      highAprCount,
      recommendedSurplusTarget:
        operationalSurplusCents > 0 ? fromCents(operationalSurplusCents) : 0,
    },
    utilization: {
      pct: utilizationPct,
      revolvingDebt: fromCents(revolvingDebtCents),
      totalLimits: fromCents(totalCardLimitCents),
    },
    savingsRate: {
      pct: savingsRatePct,
      weeklyIncome: fromCents(weeklyIncomeCents),
      weeklySurplus: fromCents(operationalSurplusCents),
    },
    riskFlags,
  };
}

function normalizeSnapshotDebt(card, snapshotDebt, defaultAprBps) {
  const debt = snapshotDebt || {};
  const cardAprBps = toBps(card?.apr ?? 0);
  const debtAprBps = toBps(debt?.apr ?? card?.apr ?? 0);
  const aprBps = debtAprBps > 0 ? debtAprBps : cardAprBps > 0 ? cardAprBps : defaultAprBps;

  return {
    ...card,
    balance: fromCents(toCents(debt?.balance ?? card?.balance ?? 0)),
    minPayment: fromCents(toCents(debt?.minPayment ?? debt?.minimum ?? card?.minPayment ?? 0)),
    apr: aprBps / 100,
  };
}

function findSnapshotDebtForCard(card, snapshotDebts) {
  const cardId = String(card?.id || "").trim();
  const cardName = String(card?.name || "")
    .trim()
    .toLowerCase();
  const cardNickname = String(card?.nickname || "")
    .trim()
    .toLowerCase();
  const cardInstitution = String(card?.institution || "")
    .trim()
    .toLowerCase();

  return snapshotDebts.find(d => {
    const debtCardId = String(d?.cardId || "").trim();
    if (cardId && debtCardId && cardId === debtCardId) return true;

    const debtName = String(d?.name || "")
      .trim()
      .toLowerCase();
    if (!debtName) return false;
    return debtName === cardName || debtName === cardNickname || debtName === cardInstitution;
  });
}

// Merge debt balances entered in the audit form onto portfolio cards.
// This prevents stale strategy decisions when the user overrides balances in snapshot input.
export function mergeSnapshotDebts(cards = [], snapshotDebts = [], defaultApr = 0, options = {}) {
  const defaultAprBps = toBps(defaultApr);
  const authoritativeSnapshot = options?.authoritativeSnapshot === true;
  const normalizedSnapshotDebts = Array.isArray(snapshotDebts) ? snapshotDebts : [];

  if (authoritativeSnapshot && normalizedSnapshotDebts.length > 0) {
    return normalizedSnapshotDebts
      .map((debt, index) => {
        const matchedCard = (cards || []).find((card) => findSnapshotDebtForCard(card, [debt]));
        if (matchedCard) {
          return normalizeSnapshotDebt(matchedCard, debt, defaultAprBps);
        }

        const debtAprBps = toBps(debt?.apr ?? 0);
        return {
          id: String(debt?.cardId || debt?.id || `snapshot-debt-${index}`),
          name: debt?.name || "Manual debt",
          institution: debt?.institution || debt?.name || "Manual debt",
          nickname: debt?.nickname || debt?.name || "",
          balance: fromCents(toCents(debt?.balance ?? debt?.amount ?? 0)),
          minPayment: fromCents(toCents(debt?.minPayment ?? debt?.minimum ?? 0)),
          apr: (debtAprBps > 0 ? debtAprBps : defaultAprBps) / 100,
          limit: debt?.limit ?? null,
        };
      })
      .filter((debt) => Number(debt?.balance || 0) > 0 || Number(debt?.minPayment || 0) > 0);
  }

  return (cards || []).map(card =>
    normalizeSnapshotDebt(card, findSnapshotDebtForCard(card, normalizedSnapshotDebts), defaultAprBps)
  );
}

// COMPOUND INTEREST DEBT PAYOFF PROJECTION
// Month-by-month amortization using integer-cent arithmetic.
// Uses avalanche ordering (highest APR first) for extra payments.
// Handles promo APR expiration mid-timeline.

/**
 * Project debt payoff timeline with compound interest.
 * @param {Array} debts - Array of { name, balance, apr, minPayment, hasPromoApr?, promoAprExp?, promoApr? }
 * @param {number} extraMonthlyPayment - Additional monthly amount beyond minimums (in dollars)
 * @param {string} [startDate] - ISO date string (YYYY-MM-DD), defaults to today
 * @param {number} [defaultAPR=0] - Default APR if a debt has none specified
 * @param {{ strategy?: 'avalanche' | 'snowball' | 'hybrid' }} [options={}] - Strategy preference for extra payment distribution
 * @returns {{ totalMonths, totalInterestPaid, debtFreeDate, strategy, perDebt: [{ name, months, interestPaid, paidOffDate }] }}
 */
export function projectDebtPayoff(debts = [], extraMonthlyPayment = 0, startDate, defaultAPR = 0, options = {}) {
  if (!debts || debts.length === 0) {
    return { totalMonths: 0, totalInterestPaid: 0, debtFreeDate: null, strategy: null, perDebt: [] };
  }

  const requestedStrategy = String(options.strategy || "avalanche").toLowerCase();
  const projection = simulateDebtPayoff(
    debts.map(debt => ({ ...debt, name: normalizeName(debt?.name, "Debt") })),
    {
      strategy: requestedStrategy === "snowball" ? "snowball" : "avalanche",
      extraMonthlyPayment,
      startDate,
      defaultApr: defaultAPR,
    }
  );

  return {
    totalMonths: projection.months,
    totalInterestPaid: projection.totalInterest,
    debtFreeDate: projection.debtFreeDate,
    strategy: requestedStrategy,
    perDebt: projection.perDebt,
  };
}
export function generateStrategy(config, snapshot) {
  const {
    checkingBalance = 0,
    savingsTotal = 0,
    cards = [],
    nonCardDebts = config?.nonCardDebts || [],
    renewals = [],
    snapshotDate = new Date().toISOString().split("T")[0],
    reconnectConnectionIds,
  } = snapshot;

  // 1. Calculate Core Floors
  const weeklySpendAllowanceCents = toCents(config?.weeklySpendAllowance || 0);
  const emergencyFloorCents = toCents(config?.emergencyFloor || 0);
  const totalCheckingFloorCents = weeklySpendAllowanceCents + emergencyFloorCents;

  // 2. Determine Timeline
  const nextPayday = config.payday ? getNextPayday(snapshotDate, config.payday) : addDays(snapshotDate, 7);
  const daysToNextPaycheck = daysBetween(snapshotDate, nextPayday);

  // 3. Time Critical Bills Gate (Due <= Next Payday)
  let timeCriticalAmountCents = 0;
  let timeCriticalMinimumsCents = 0;
  const timeCriticalItems = [];

  // 3a. Renewals
  if (renewals && renewals.length > 0) {
    renewals.forEach(r => {
      const effectiveRenewal = rolloverRenewalForToday(r, snapshotDate).renewal;
      if (effectiveRenewal.isCancelled || effectiveRenewal.archivedAt || effectiveRenewal.isExpired || !effectiveRenewal.nextDue) return;
      const daysToRenewal = daysBetween(snapshotDate, effectiveRenewal.nextDue);
      if (daysToRenewal >= 0 && daysToRenewal <= daysToNextPaycheck) {
        // Only count if it's explicitly charged to checking (card charges are paid later via card minimums/full-pay).
        const isCardCharge = isCardChargedRenewal(effectiveRenewal, cards || []);
        if (!isCardCharge) {
          const amountCents = toCents(effectiveRenewal.amount);
          if (amountCents > 0) {
            timeCriticalAmountCents += amountCents;
            timeCriticalItems.push({
              name: normalizeName(effectiveRenewal.name, "Renewal"),
              amount: fromCents(amountCents),
              due: effectiveRenewal.nextDue,
            });
          }
        }
      }
    });
  }

  // 3b. Debt minimums (cards + non-card debts)
  const defaultAprBps = toBps(config?.defaultAPR || 0);
  const debtEntries = [];
  const excludedNonCardDebtIds = new Set(config?.excludedNonCardDebtIds || []);

  (cards || []).forEach(c => {
    const balanceCents = toCents(getVisibleCardBalance(c));
    if (balanceCents <= 0) return;
    const rawAprBps = Math.max(0, toBps(c?.apr || 0));
    const knownZeroApr = c?.apr !== null && c?.apr !== undefined && Number(c.apr) === 0;
    debtEntries.push({
      type: "card",
      name: normalizeName(c?.name, "Card"),
      balanceCents,
      minimumCents: Math.max(0, toCents(c?.minPayment || 0)),
      aprBps: rawAprBps > 0 || knownZeroApr ? rawAprBps : defaultAprBps,
      knownZeroApr,
      dueDay: parseDueDay(c?.paymentDueDay),
      hasPromoApr: !!c?.hasPromoApr,
      promoAprAmount: c?.promoAprAmount ?? null,
      promoAprExp: c?.promoAprExp || null,
    });
  });

  (nonCardDebts || []).forEach((d, index) => {
    if (excludedNonCardDebtIds.has(getDebtSourceId(d, index))) return;
    const visibleBalance = !d?._plaidManualFallback && d?._plaidBalance != null ? d._plaidBalance : d?.balance;
    const balanceCents = toCents(visibleBalance || 0);
    if (balanceCents <= 0) return;
    const apr = d?._plaidLiability?.apr ?? d?.apr;
    const minimum = d?._plaidLiability?.minimumPayment ?? d?.minimum ?? d?.minPayment;
    const rawAprBps = Math.max(0, toBps(apr || 0));
    const knownZeroApr =
      d?._plaidLiability?.apr === 0 ||
      (["collection", "collections"].includes(String(d?.type || d?.category || "").toLowerCase()) &&
        apr != null && Number(apr) === 0);
    debtEntries.push({
      type: "nonCard",
      name: normalizeName(d?.name, "Loan"),
      balanceCents,
      minimumCents: Math.max(0, toCents(minimum || 0)),
      aprBps: rawAprBps > 0 || knownZeroApr ? rawAprBps : defaultAprBps,
      knownZeroApr,
      dueDay: parseDueDay(d?.dueDay),
      hasPromoApr: false,
      promoAprExp: null,
    });
  });

  let totalMinimumsToPayCents = 0;
  debtEntries.forEach(debt => {
    if (debt.minimumCents <= 0) return;
    totalMinimumsToPayCents += debt.minimumCents;

    if (!debt.dueDay) return;
    const nextDueDate = getNextDateForDayOfMonth(snapshotDate, debt.dueDay);
    const daysUntilDue = daysBetween(snapshotDate, nextDueDate);
    if (daysUntilDue >= 0 && daysUntilDue <= daysToNextPaycheck) {
      timeCriticalAmountCents += debt.minimumCents;
      timeCriticalMinimumsCents += debt.minimumCents;
      timeCriticalItems.push({ name: `${debt.name} Minimum`, amount: fromCents(debt.minimumCents), due: nextDueDate });
    }
  });

  // 4. Required Transfer Engine
  const checkingBalanceCents = toCents(checkingBalance || 0);
  const savingsTotalCents = Math.max(0, toCents(savingsTotal || 0));
  const cashAvailableAboveFloorCents = checkingBalanceCents - totalCheckingFloorCents;
  const isNegativeCashFlow = cashAvailableAboveFloorCents < 0;
  let requiredTransferCents = 0;
  if (cashAvailableAboveFloorCents < timeCriticalAmountCents) {
    requiredTransferCents = Math.min(timeCriticalAmountCents - cashAvailableAboveFloorCents, savingsTotalCents);
  }

  // 5. Debt Kill vs Arbitrage (CFI logic)
  let recommendedDebtTarget = null;
  let recommendedDebtPaymentCents = 0;
  let strategyMethod = null;

  // Calculate surplus after floors and time-critical items
  // IMPORTANT: Deduct total minimums NOT captured in time-critical bills but still owed this cycle
  // to find the true *excess* operational surplus for debt payoff.
  const nonTimeCriticalMinimumsCents = Math.max(0, totalMinimumsToPayCents - timeCriticalMinimumsCents);
  const operationalSurplusCents = cashAvailableAboveFloorCents - timeCriticalAmountCents - nonTimeCriticalMinimumsCents;

  if (operationalSurplusCents > 0 && debtEntries.length > 0) {
    const activeDebts = debtEntries.filter(c => c.balanceCents > 0);

    if (activeDebts.length > 0) {
      const cfiCandidates = activeDebts.filter(d => d.minimumCents > 0).sort(compareCfiPriority);
      const targetByCFI = cfiCandidates[0] || null;

      const targetByAPR = [...activeDebts].sort(compareAvalanchePriority)[0] || null;

      const promoCandidates = activeDebts
        .filter(d => d.hasPromoApr && d.promoAprExp)
        .map(d => {
          const daysToExp = daysBetween(snapshotDate, d.promoAprExp);
          if (daysToExp <= 0 || daysToExp > 90) return null;
          return {
            ...d,
            daysToExp,
            postAprBps: Math.max(d.aprBps, defaultAprBps || 2500),
          };
        })
        .filter(Boolean)
        .sort(comparePromoPriority);
      const targetByPromoExp = promoCandidates[0] || null;

      const cfiThreshold = getCfiThreshold(config?.payFrequency, daysToNextPaycheck);
      const cfiBeatsThreshold = targetByCFI
        ? targetByCFI.balanceCents < cfiThreshold * targetByCFI.minimumCents
        : false;

      // Override hierarchy:
      // 1) promo expiry risk, 2) sub-threshold CFI drag, 3) APR avalanche.
      if (targetByPromoExp) {
        recommendedDebtTarget = `${targetByPromoExp.name} (Promo expires in ${targetByPromoExp.daysToExp}d)`;
        recommendedDebtPaymentCents = Math.min(operationalSurplusCents, targetByPromoExp.balanceCents);
        strategyMethod = "promo-sprint";
      } else if (cfiBeatsThreshold && targetByCFI) {
        recommendedDebtTarget = targetByCFI.name;
        recommendedDebtPaymentCents = Math.min(operationalSurplusCents, targetByCFI.balanceCents);
        strategyMethod = "cfi-override";
      } else if (targetByAPR) {
        recommendedDebtTarget = targetByAPR.name;
        recommendedDebtPaymentCents = Math.min(operationalSurplusCents, targetByAPR.balanceCents);
        strategyMethod = "avalanche";
      }
    }
  }

  // 6. Compute compound-interest debt payoff projection
  let debtPayoff = null;
  if (debtEntries.length > 0 && debtEntries.some(d => d.balanceCents > 0)) {
    const payoffDebts = debtEntries
      .filter(d => d.balanceCents > 0)
      .map(d => ({
        name: d.name,
        balance: fromCents(d.balanceCents),
        apr: d.aprBps / 100,
        minPayment: fromCents(d.minimumCents),
        hasPromoApr: d.hasPromoApr,
        promoAprAmount: d.promoAprAmount,
        promoAprExp: d.promoAprExp,
        knownZeroApr: d.knownZeroApr,
      }));

    const minimumsOnly = projectDebtPayoff(payoffDebts, 0, snapshotDate, config?.defaultAPR || 0);
    const withExtra =
      operationalSurplusCents > 0
        ? projectDebtPayoff(payoffDebts, fromCents(operationalSurplusCents), snapshotDate, config?.defaultAPR || 0)
        : minimumsOnly;

    debtPayoff = {
      minimumsOnly: {
        totalMonths: minimumsOnly.totalMonths,
        totalInterestPaid: minimumsOnly.totalInterestPaid,
        debtFreeDate: minimumsOnly.debtFreeDate,
      },
      withExtraPayment: {
        extraMonthly: fromCents(Math.max(0, operationalSurplusCents)),
        totalMonths: withExtra.totalMonths,
        totalInterestPaid: withExtra.totalInterestPaid,
        debtFreeDate: withExtra.debtFreeDate,
        interestSaved: Math.round((minimumsOnly.totalInterestPaid - withExtra.totalInterestPaid) * 100) / 100,
        monthsSaved:
          minimumsOnly.totalMonths != null && withExtra.totalMonths != null
            ? minimumsOnly.totalMonths - withExtra.totalMonths
            : null,
      },
      perDebt: withExtra.perDebt,
    };
  }

  const auditSignals = buildAuditSignals(config, {
    snapshotDate,
    cards,
    debtEntries,
    checkingBalanceCents,
    savingsTotalCents,
    totalCheckingFloorCents,
    timeCriticalAmountCents,
    requiredTransferCents,
    operationalSurplusCents,
    reconnectConnectionIds,
  });

  return {
    snapshotDate,
    nextPayday,
    totalCheckingFloor: fromCents(totalCheckingFloorCents),
    timeCriticalAmount: fromCents(timeCriticalAmountCents),
    timeCriticalItems,
    requiredTransfer: fromCents(requiredTransferCents),
    isNegativeCashFlow,
    operationalSurplus: fromCents(Math.max(0, operationalSurplusCents)),
    debtStrategy: {
      target: recommendedDebtTarget,
      amount: fromCents(recommendedDebtPaymentCents),
      method: strategyMethod,
    },
    debtPayoff,
    auditSignals,
  };
}
