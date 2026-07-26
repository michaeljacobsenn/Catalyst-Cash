// Deterministic scenario math shared by Audit and AskAI. The model may explain
// these results, but it must not replace them with invented arithmetic.

const DAYS_PER_MONTH = 365.2425 / 12;

function finiteNumber(value) {
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundMoney(value) {
  const number = finiteNumber(value);
  return number == null ? null : Math.round(number * 100) / 100;
}

function daysUntil(dateText, asOfText) {
  if (!dateText) return null;
  const due = new Date(`${String(dateText).slice(0, 10)}T12:00:00Z`);
  const asOf = new Date(`${String(asOfText || new Date().toISOString().slice(0, 10)).slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(due.getTime()) || !Number.isFinite(asOf.getTime())) return null;
  return Math.ceil((due.getTime() - asOf.getTime()) / 86400000);
}

function estimatedFloorBreachDays(startingAboveFloor, monthlyIncome, monthlyOutflow, incomeMultiplier) {
  if (startingAboveFloor == null || monthlyIncome == null || monthlyOutflow == null) return null;
  if (startingAboveFloor <= 0) return 0;
  const monthlyNet = monthlyIncome * incomeMultiplier - monthlyOutflow;
  if (monthlyNet >= 0) return null;
  return Math.max(0, Math.ceil((startingAboveFloor / Math.abs(monthlyNet)) * DAYS_PER_MONTH));
}

function simulatePayoff(balanceValue, aprValue, paymentValue) {
  const balance = finiteNumber(balanceValue);
  const apr = finiteNumber(aprValue);
  const payment = finiteNumber(paymentValue);
  if (!(balance > 0) || !(payment > 0) || apr == null || apr < 0) return null;
  const monthlyRate = apr / 1200;
  if (monthlyRate > 0 && payment <= balance * monthlyRate) {
    return { months: null, totalInterest: null, status: "payment_below_monthly_interest" };
  }

  let remaining = balance;
  let totalInterest = 0;
  let months = 0;
  while (remaining > 0.005 && months < 600) {
    const interest = remaining * monthlyRate;
    totalInterest += interest;
    remaining = Math.max(0, remaining + interest - payment);
    months += 1;
  }
  if (months >= 600 && remaining > 0.005) {
    return { months: null, totalInterest: null, status: "over_50_years" };
  }
  return { months, totalInterest: roundMoney(totalInterest), status: "modeled" };
}

function contributionRoom(limitValue, contributedValue) {
  const limit = finiteNumber(limitValue);
  const contributed = finiteNumber(contributedValue);
  if (!(limit > 0) || contributed == null || contributed < 0) return null;
  return roundMoney(Math.max(0, limit - contributed));
}

export function buildDeterministicScenarioPacket(financialBrief = {}) {
  const generatedAt = String(financialBrief.generatedAt || new Date().toISOString());
  const asOf = String(financialBrief.snapshotDate || generatedAt.slice(0, 10));
  const cash = financialBrief.cash || {};
  const income = financialBrief.income || {};
  const budget = financialBrief.budget || {};
  const renewals = financialBrief.renewals || {};
  const nearTerm = financialBrief.nearTerm || {};
  const cards = Array.isArray(financialBrief.cards) ? financialBrief.cards : [];
  const nonCardDebts = Array.isArray(financialBrief.debt?.nonCardDebts) ? financialBrief.debt.nonCardDebts : [];
  const retirement = financialBrief.planning?.retirement || {};

  const checking = finiteNumber(cash.checking);
  const emergencyFloor = finiteNumber(cash.emergencyFloor);
  const available = finiteNumber(cash.available);
  const pendingValue = finiteNumber(cash.pending);
  const pending = pendingValue == null ? null : Math.max(0, pendingValue);
  const estimatedMonthlyIncome = finiteNumber(income.estimatedMonthly);
  const monthlyBudget = finiteNumber(budget.monthlyTarget);
  const recurringMonthly = finiteNumber(renewals.monthlyEstimate);
  const monthlyOutflow = monthlyBudget != null && monthlyBudget > 0
    ? monthlyBudget
    : recurringMonthly != null && recurringMonthly > 0
      ? recurringMonthly
      : null;
  const startingAboveFloor = available != null
    ? available
    : checking != null && emergencyFloor != null && pending != null
      ? checking - emergencyFloor - pending
      : null;

  const missing = [];
  if (startingAboveFloor == null) missing.push("cash above floor");
  if (estimatedMonthlyIncome == null) missing.push("monthly income");
  if (monthlyOutflow == null) missing.push("monthly spending or recurring outflow");

  const cashCheckpoints = [7, 14, 30, 60, 90].map((days) => {
    const base = startingAboveFloor != null && estimatedMonthlyIncome != null && monthlyOutflow != null
      ? startingAboveFloor + ((estimatedMonthlyIncome - monthlyOutflow) * days) / DAYS_PER_MONTH
      : null;
    const incomeDown25 = startingAboveFloor != null && estimatedMonthlyIncome != null && monthlyOutflow != null
      ? startingAboveFloor + ((estimatedMonthlyIncome * 0.75 - monthlyOutflow) * days) / DAYS_PER_MONTH
      : null;
    const incomeDown50 = startingAboveFloor != null && estimatedMonthlyIncome != null && monthlyOutflow != null
      ? startingAboveFloor + ((estimatedMonthlyIncome * 0.5 - monthlyOutflow) * days) / DAYS_PER_MONTH
      : null;
    return {
      days,
      projectedAboveFloor: roundMoney(base),
      incomeDown25AboveFloor: roundMoney(incomeDown25),
      incomeDown50AboveFloor: roundMoney(incomeDown50),
    };
  });

  const promoCliffs = cards
    .filter((card) => card?.hasPromoApr && card?.promoAprExp)
    .map((card) => {
      const rawBalance = finiteNumber(card.balance);
      const balance = rawBalance == null ? null : Math.max(0, rawBalance);
      const daysRemaining = daysUntil(card.promoAprExp, asOf);
      const monthsRemaining = daysRemaining == null || daysRemaining < 0
        ? null
        : Math.max(1, Math.ceil(daysRemaining / DAYS_PER_MONTH));
      return {
        cardId: card.id || null,
        cardName: String(card.name || "Card"),
        promoApr: finiteNumber(card.promoApr),
        expiresAt: String(card.promoAprExp),
        daysRemaining,
        balance,
        monthlyPayoffNeeded: monthsRemaining == null || balance == null ? null : roundMoney(balance / monthsRemaining),
        status: daysRemaining == null ? "unknown" : daysRemaining < 0 ? "expired" : daysRemaining <= 45 ? "critical" : daysRemaining <= 90 ? "near" : "monitor",
      };
    })
    .sort((left, right) => (left.daysRemaining ?? Infinity) - (right.daysRemaining ?? Infinity));

  const debtItems = [
    ...cards.filter((card) => (finiteNumber(card?.balance) || 0) > 0).map((card) => ({
      id: card.id || null,
      name: String(card.name || "Card"),
      kind: "card",
      balance: finiteNumber(card.balance),
      apr: finiteNumber(card.apr),
      minimumPayment: finiteNumber(card.minPayment),
    })),
    ...nonCardDebts.filter((debt) => (finiteNumber(debt?.balance) || 0) > 0).map((debt) => ({
      id: debt.id || null,
      name: String(debt.name || "Debt"),
      kind: String(debt.type || "non_card"),
      balance: finiteNumber(debt.balance),
      apr: finiteNumber(debt.apr),
      minimumPayment: finiteNumber(debt.minPayment),
    })),
  ];
  const debtPayoff = debtItems.map((debt) => ({
    ...debt,
    minimumPaymentProjection: simulatePayoff(debt.balance, debt.apr, debt.minimumPayment),
  }));

  const k401Room = contributionRoom(retirement.k401AnnualLimit, retirement.k401ContributedYtd);
  const iraRoom = contributionRoom(retirement.rothAnnualLimit, retirement.rothContributedYtd);
  const hsaRoom = retirement.hsaEligible === true
    ? contributionRoom(retirement.hsaAnnualLimit, retirement.hsaContributedYtd)
    : null;
  const contributionRooms = [
    {
      account: "401k",
      label: "401(k) employee-deferral headroom",
      annualLimit: finiteNumber(retirement.k401AnnualLimit),
      contributedYtd: finiteNumber(retirement.k401ContributedYtd),
      remainingRoom: k401Room,
      status: k401Room == null
        ? "missing_contribution_data"
        : retirement.policyStatus && retirement.policyStatus !== "verified"
          ? "jurisdiction_unconfirmed"
          : "provisional",
      confirmationRequired: k401Room == null || Boolean(retirement.policyStatus && retirement.policyStatus !== "verified"),
      caveat: "Base employee-deferral limit only; catch-up eligibility, plan-specific rules, and prior-employer deferrals may change the result.",
    },
    {
      account: "ira_shared_limit",
      label: "IRA shared-limit headroom before eligibility adjustments",
      annualLimit: finiteNumber(retirement.rothAnnualLimit),
      contributedYtd: finiteNumber(retirement.rothContributedYtd),
      remainingRoom: iraRoom,
      status: iraRoom == null ? "missing_contribution_data" : "eligibility_unverified",
      confirmationRequired: true,
      caveat: "Roth eligibility, MAGI phase-outs, filing status, and Traditional IRA contributions are not fully modeled.",
    },
    {
      account: "hsa",
      label: "HSA contribution headroom",
      annualLimit: finiteNumber(retirement.hsaAnnualLimit),
      contributedYtd: finiteNumber(retirement.hsaContributedYtd),
      remainingRoom: hsaRoom,
      status: retirement.hsaEligible === true
        ? hsaRoom == null
          ? "missing_contribution_data"
          : retirement.hsaNeedsJurisdictionConfirmation === true ? "jurisdiction_unconfirmed" : "provisional"
        : retirement.hsaEligible === false ? "not_eligible" : "eligibility_unconfirmed",
      confirmationRequired: retirement.hsaEligible !== true || hsaRoom == null || retirement.hsaNeedsJurisdictionConfirmation === true,
      caveat: "Requires confirmed HSA eligibility and coverage type; employer contributions and catch-up eligibility may reduce or increase headroom.",
    },
  ];

  return {
    version: 2,
    generatedAt,
    asOf,
    confidence: missing.length === 0 ? "high" : missing.length <= 1 ? "medium" : "low",
    missing,
    modelType: "monthly_average_checkpoint",
    cashCheckpoints,
    estimatedFloorBreachDays: {
      base: estimatedFloorBreachDays(startingAboveFloor, estimatedMonthlyIncome, monthlyOutflow, 1),
      incomeDown25: estimatedFloorBreachDays(startingAboveFloor, estimatedMonthlyIncome, monthlyOutflow, 0.75),
      incomeDown50: estimatedFloorBreachDays(startingAboveFloor, estimatedMonthlyIncome, monthlyOutflow, 0.5),
    },
    liquidityGuardrail: {
      currentAboveFloorPosition: startingAboveFloor == null ? null : roundMoney(startingAboveFloor),
      dueWithin14Days: roundMoney(nearTerm.totalDue14Days),
      spendCapacity: false,
      note: "Current above-floor headroom is a liquidity guardrail, not purchase capacity; taxes, pending items, timing, and untracked costs can reduce it.",
    },
    promoCliffs,
    debtPayoff,
    avalancheOrder: [...debtItems]
      .filter((debt) => debt.apr != null)
      .sort((left, right) => right.apr - left.apr || (left.balance ?? Infinity) - (right.balance ?? Infinity))
      .map((debt) => debt.name),
    snowballOrder: [...debtItems]
      .filter((debt) => debt.balance != null)
      .sort((left, right) => left.balance - right.balance || (right.apr ?? -1) - (left.apr ?? -1))
      .map((debt) => debt.name),
    contributionRooms,
    assumptions: [
      monthlyBudget != null && monthlyBudget > 0 ? "Cash checkpoints use the configured monthly budget; completeness depends on the user's category setup." : "Cash checkpoints use tracked recurring outflows because no complete monthly budget was available.",
      "Checkpoint projections smooth monthly income and outflows; they do not model exact paycheck or bill timing.",
      "Income-down scenarios reduce modeled income by 25% and 50% without changing outflows.",
      "Debt projections use a fixed monthly payment and do not model fees, variable minimums, or rate changes.",
    ],
  };
}
