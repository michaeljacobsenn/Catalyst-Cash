import { applyAuditHistoryRetention } from "./auditPersistence.js";
import { attachMissedRewardsToParsedAudit } from "./auditMissedRewards.js";
import { buildDemoPlanBaseline } from "./demoPlanBaseline.js";
import { buildDemoScenario, DEMO_SCENARIO_ORDER, getDefaultDemoScenarioId } from "./demoScenario.js";
import { generateStrategy } from "./engine.js";
import { getGradeLetter } from "./mathHelpers.js";
import { parseAudit, validateParsedAuditConsistency } from "./utils.js";

const WEEKS_PER_MONTH = 52 / 12;

function currency(amount) {
  return `$${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function pctOfTotal(amount, total) {
  const safeTotal = Number(total) || 0;
  if (safeTotal <= 0) return "0%";
  return `${Math.round(((Number(amount) || 0) / safeTotal) * 100)}%`;
}

function alertFinding(level, title, detail = title) {
  return { level, title, detail };
}

function getScenarioHouseholdLabel(scenario) {
  const preferredName = String(scenario?.financialConfig?.preferredName || "").trim();
  if (preferredName) return `${preferredName}'s household`;
  const name = String(scenario?.scenarioMeta?.name || "").trim();
  if (name) return `The ${name} household`;
  return "This household";
}

function buildValidationOptions({ form, renewals, cards, financialConfig, computedStrategy, investmentTotal, netWorth, pendingTotal, personalRules }) {
  return {
    operationalSurplus: computedStrategy?.operationalSurplus ?? null,
    nativeScore: computedStrategy?.auditSignals?.nativeScore?.score ?? null,
    nativeRiskFlags: computedStrategy?.auditSignals?.riskFlags ?? [],
    dashboardAnchors: {
      checking: Number(form?.checking) || 0,
      vault: Number(form?.savings || form?.ally) || 0,
      pending: pendingTotal,
      debts: computedStrategy?.auditSignals?.debt?.total ?? 0,
      available: computedStrategy?.operationalSurplus ?? null,
    },
    investmentAnchors: {
      balance: investmentTotal,
      asOf: form?.date || null,
      gateStatus: null,
      netWorth,
    },
    cards,
    renewals,
    formData: form,
    financialConfig,
    computedStrategy,
    personalRules,
  };
}

function shiftDateKey(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next.toISOString().slice(0, 10);
}

function buildDemoMissedRewards({ scenario, cards }) {
  const firstCard = cards.find((card) => !card.isCancelled) || cards[0] || {};
  const secondCard = cards.find((card) => card.id !== firstCard.id && !card.isCancelled) || firstCard;
  const diningSpend = Number(scenario?.budgetActuals?.Dining || 0) || 86;
  const groceriesSpend = Number(scenario?.budgetActuals?.Groceries || 0) || 142;
  const shoppingSpend = Number(scenario?.budgetActuals?.Shopping || 0) || 64;
  const details = [
    {
      id: "demo-missed-dining",
      date: shiftDateKey(scenario.today, -4),
      merchantName: "Riverside Cafe",
      amount: Math.round(diningSpend * 100) / 100,
      usedCard: secondCard?.nickname || secondCard?.name || "Everyday card",
      actualRewardValue: Math.round(diningSpend * 0.01 * 100) / 100,
      optimalCard: firstCard?.nickname || firstCard?.name || "Dining rewards card",
      optimalRewardValue: Math.round(diningSpend * 0.04 * 100) / 100,
      delta: Math.round(diningSpend * 0.03 * 100) / 100,
      reasoning: "Dining spend could have used the higher restaurant category rate.",
    },
    {
      id: "demo-missed-grocery",
      date: shiftDateKey(scenario.today, -11),
      merchantName: "Neighborhood Market",
      amount: Math.round(groceriesSpend * 100) / 100,
      usedCard: secondCard?.nickname || secondCard?.name || "Everyday card",
      actualRewardValue: Math.round(groceriesSpend * 0.01 * 100) / 100,
      optimalCard: firstCard?.nickname || firstCard?.name || "Grocery rewards card",
      optimalRewardValue: Math.round(groceriesSpend * 0.03 * 100) / 100,
      delta: Math.round(groceriesSpend * 0.02 * 100) / 100,
      reasoning: "Grocery spend was eligible for a stronger category rate.",
    },
    {
      id: "demo-missed-shopping",
      date: shiftDateKey(scenario.today, -19),
      merchantName: "Online Store",
      amount: Math.round(shoppingSpend * 100) / 100,
      usedCard: secondCard?.nickname || secondCard?.name || "Everyday card",
      actualRewardValue: Math.round(shoppingSpend * 0.01 * 100) / 100,
      optimalCard: firstCard?.nickname || firstCard?.name || "Online rewards card",
      optimalRewardValue: Math.round(shoppingSpend * 0.025 * 100) / 100,
      delta: Math.round(shoppingSpend * 0.015 * 100) / 100,
      reasoning: "Online shopping could have used the better online category rate.",
    },
  ].filter((item) => item.delta > 0);
  const totalMissedValue = Math.round(details.reduce((sum, item) => sum + item.delta, 0) * 100) / 100;

  return {
    lookbackDays: 90,
    totalMissedValue,
    totalTransactionsEvaluated: 18,
    missedTransactionCount: details.length,
    reviewMerchantCount: details.length,
    topReviewMerchants: details.map((item) => ({
      merchantName: item.merchantName,
      totalDelta: item.delta,
      txnCount: 1,
    })),
    monthlyTotals: [{ month: scenario.todayStr.slice(0, 7), missedValue: totalMissedValue }],
    details,
  };
}

function buildCurrentDemoAuditJson({
  scenario,
  todayStr,
  checkingBalance,
  vaultBalance,
  investmentTotal,
  otherAssetsTotal,
  pendingTotal,
  netWorth,
  netWorthDeltaLabel,
  renewals,
  savingsGoals,
  cards,
  budgetActuals,
  computedStrategy,
}) {
  const nativeScore = computedStrategy?.auditSignals?.nativeScore?.score ?? 100;
  const emergencyCurrent = computedStrategy?.auditSignals?.emergencyFund?.current ?? 0;
  const emergencyTarget = computedStrategy?.auditSignals?.emergencyFund?.target ?? 0;
  const emergencyPct = emergencyTarget > 0 ? Math.round((emergencyCurrent / emergencyTarget) * 100) : 0;
  const operatingFloor = computedStrategy?.totalCheckingFloor ?? 0;
  const operationalSurplus = computedStrategy?.operationalSurplus ?? 0;
  const nextPayday = computedStrategy?.nextPayday || todayStr;
  const debtTotal = computedStrategy?.auditSignals?.debt?.total ?? 0;
  const hasDebt = debtTotal > 0;
  const revolvingDebtTotal = cards.reduce((sum, card) => sum + (Number(card?.balance) || 0), 0);
  const weeklyAllowance = Number(scenario?.financialConfig?.weeklySpendAllowance) || 0;
  const rothTarget = Math.max(0, Math.min(Number(scenario?.nextRothContribution) || 0, operationalSurplus));
  const brokerageSweep = Math.max(0, operationalSurplus - rothTarget);
  const highestAprCard = hasDebt
    ? cards
      .filter((card) => Number(card?.balance) > 0)
      .sort((a, b) => (Number(b?.apr) || 0) - (Number(a?.apr) || 0))[0] || null
    : null;
  const totalLimit = cards.reduce((sum, card) => sum + (Number(card?.limit) || 0), 0);
  const utilizationPct = totalLimit > 0 ? Math.round((revolvingDebtTotal / totalLimit) * 100) : 0;
  const hasRothStep = !hasDebt && rothTarget > 0;
  const auditStatus = hasDebt ? (nativeScore >= 75 ? "YELLOW" : "RED") : "GREEN";
  const primaryActionAmount = hasDebt ? operationalSurplus : hasRothStep ? rothTarget : brokerageSweep;
  const primaryDestination = hasDebt
    ? (highestAprCard?.nickname || highestAprCard?.name || "the highest APR card")
    : hasRothStep ? "Roth IRA" : "Vanguard Brokerage";
  const primaryActionTitle = `Move ${currency(primaryActionAmount)} from Checking to ${primaryDestination} today.`;
  const primaryActionDetail = `Leave the protected ${currency(operatingFloor)} floor untouched until the next payday.`;
  const nextActionDetail = primaryActionDetail;

  const spendingTotal = Object.values(budgetActuals).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const categories = Object.fromEntries(
    Object.entries(budgetActuals || {})
      .map(([category, weeklyAmount]) => {
        const total = Number(weeklyAmount) * WEEKS_PER_MONTH;
        if (!category || !Number.isFinite(total)) return null;
        return [category, { total: Math.round(total * 100) / 100 }];
      })
      .filter(Boolean)
  );
  const spendingDelta = weeklyAllowance - spendingTotal;
  const spendingDeltaLabel = `${spendingDelta >= 0 ? "UNDER" : "OVER"} by ${currency(Math.abs(spendingDelta))}`;
  const topCategories = Object.entries(budgetActuals || {})
    .sort(([, leftAmount], [, rightAmount]) => (Number(rightAmount) || 0) - (Number(leftAmount) || 0))
    .map(([category, amount]) => ({
      category,
      amount: currency(amount),
      pctOfTotal: pctOfTotal(amount, spendingTotal),
    }));
  const radar = renewals.map((renewal) => ({
    item: renewal.name,
    amount: currency(renewal.amount),
    date: renewal.nextDue,
  }));
  const annualFeeCard = cards.find((card) => Number(card?.annualFee) > 0) || null;
  const longRangeRadar = [
    {
      item: `${savingsGoals?.[0]?.name || "Savings Goal"} Goal`,
      amount: currency(savingsGoals?.[0]?.targetAmount || 0),
      date: savingsGoals?.[0]?.targetDate || todayStr,
    },
    {
      item: `${savingsGoals?.[1]?.name || "Savings Goal"} Goal`,
      amount: currency(savingsGoals?.[1]?.targetAmount || 0),
      date: savingsGoals?.[1]?.targetDate || todayStr,
    },
  ];
  if (annualFeeCard) {
    longRangeRadar.push({
      item: `${annualFeeCard.nickname || annualFeeCard.name} Annual Fee`,
      amount: currency(annualFeeCard.annualFee),
      date: annualFeeCard.annualFeeDue || todayStr,
    });
  }
  const paceData = [
    ...(savingsGoals || []).slice(0, 2).map((goal) => ({
      name: goal.name,
      saved: goal.currentAmount,
      target: goal.targetAmount,
    })),
    {
      name: "Roth IRA",
      saved: Number(scenario?.financialConfig?.rothContributedYTD) || 0,
      target: Number(scenario?.financialConfig?.rothAnnualLimit) || 7000,
    },
    {
      name: "401(k)",
      saved: Number(scenario?.financialConfig?.k401ContributedYTD) || 0,
      target: Number(scenario?.financialConfig?.k401AnnualLimit) || 23000,
    },
  ].filter((item) => Number(item.target) > 0);

  return {
    headerCard: {
      status: auditStatus,
      details: hasDebt
        ? [
          `Checking clears the protected floor by ${currency(operationalSurplus)}. Use that surplus for payoff first.`,
          `Emergency reserves are ${emergencyPct}% of target. Card utilization is ${utilizationPct}%, so payoff comes before new investing.`,
        ]
        : [
          `Checking clears the protected floor by ${currency(operationalSurplus)} and there are no revolving balances dragging the week.`,
          `Emergency reserves are ${emergencyPct}% of target. Utilization is 0%, so the investing gate is open.`,
        ],
    },
    healthScore: {
      score: nativeScore,
      grade: getGradeLetter(nativeScore),
      trend: "up",
      summary:
        hasDebt
          ? `${getScenarioHouseholdLabel(scenario)} has one job this week: protect cash, then send surplus to debt.`
          : `${getScenarioHouseholdLabel(scenario)} has the floor covered. Keep reserves above target and send true surplus to investing.`,
      narrative:
        hasDebt
          ? `${getScenarioHouseholdLabel(scenario)} has ${currency(debtTotal)} of total debt, including ${currency(revolvingDebtTotal)} on cards, a protected floor of ${currency(operatingFloor)}, and ${currency(emergencyCurrent)} in reserve cash. Send the ${currency(operationalSurplus)} sitting above the floor to the highest APR balance without creating new cash stress.`
          : `${getScenarioHouseholdLabel(scenario)} has a protected floor of ${currency(operatingFloor)}, an emergency reserve of ${currency(emergencyCurrent)}, and no revolving debt. Send the ${currency(operationalSurplus)} sitting above the floor to long-term investing.`,
    },
    alertsCard: hasDebt
      ? [
        alertFinding("info", `Protected floor still leaves ${currency(operationalSurplus)} available for payoff this week`),
        alertFinding("warn", `Emergency reserve is ${emergencyPct}% of target`),
        alertFinding("warn", `${utilizationPct}% credit utilization across the wallet`),
        alertFinding("warn", `${highestAprCard?.nickname || highestAprCard?.name || "Highest APR card"} is the first payoff target`),
        alertFinding("warn", "Pause optional investing until the revolving balances are back under control"),
      ]
      : [
        alertFinding("info", `Protected floor fully covered with ${currency(operationalSurplus)} still open above it`),
        alertFinding("info", `Emergency reserve is ${emergencyPct}% of target`),
        alertFinding("info", "0% credit utilization across the wallet"),
        alertFinding("info", "Investing gate is open because there are no near-term cash protection gaps"),
        alertFinding("info", "Spending is running below the weekly allowance"),
      ],
    dashboardCard: [
      { category: "Checking", amount: currency(checkingBalance), status: "Above floor" },
      { category: "Vault", amount: currency(vaultBalance), status: hasDebt ? (emergencyCurrent >= emergencyTarget ? "On guard" : "Rebuild") : "Over target" },
      { category: "Investments", amount: currency(investmentTotal), status: hasDebt ? "Guarded" : "Gate open" },
      { category: "Other Assets", amount: currency(otherAssetsTotal), status: "Home + auto equity" },
      { category: "Pending", amount: currency(pendingTotal), status: "2 authorizations" },
      { category: "Debts", amount: currency(debtTotal), status: hasDebt ? "Pay down" : "No revolving balances" },
      { category: "Available", amount: currency(operationalSurplus), status: "Deployable surplus" },
    ],
    netWorth,
    netWorthDelta: netWorthDeltaLabel,
    weeklyMoves: [
      {
        title: primaryActionTitle,
        detail: primaryActionDetail,
        amount: currency(primaryActionAmount),
        priority: "required",
        semanticKind: hasDebt ? "debt-paydown" : "investment-contribution",
        sourceLabel: "Checking",
        targetLabel: hasDebt ? (highestAprCard?.nickname || highestAprCard?.name || "Highest APR Card") : hasRothStep ? "Roth IRA" : "Vanguard Brokerage",
        transactional: true,
      },
      {
        title: hasDebt ? "Keep minimums on autopay." : hasRothStep ? "Sweep remaining surplus to brokerage." : "Raise the next Roth contribution.",
        detail: hasDebt
          ? `Keep minimum payments active on every card. Send extra cash to ${highestAprCard?.nickname || highestAprCard?.name || "the highest APR card"} until utilization moves lower.`
          : hasRothStep
            ? `After the Roth contribution, send ${currency(brokerageSweep)} to Vanguard Brokerage if the operating floor remains untouched.`
            : `Schedule a ${currency(rothTarget)} Roth IRA contribution for ${nextPayday} so the annual limit stays on pace without touching the reserve.`,
        amount: hasDebt ? currency(0) : currency(hasRothStep ? brokerageSweep : rothTarget),
        priority: "recommended",
        semanticKind: hasDebt ? "payment-discipline" : "investment-contribution",
        sourceLabel: hasDebt ? "Autopay" : "Checking",
        targetLabel: hasDebt ? "All cards" : hasRothStep ? "Vanguard Brokerage" : "Roth IRA",
        transactional: !hasDebt,
      },
      {
        title: "Keep the operating floor intact.",
        detail: `Leave ${currency(operatingFloor)} in Checking before making extra transfers or optional spending moves.`,
        amount: currency(operatingFloor),
        priority: "required",
        semanticKind: "spending-hold",
        sourceLabel: "Checking",
        targetLabel: "Operating Floor",
        transactional: false,
      },
    ],
    moveItems: [
      {
        title: primaryActionTitle,
        detail: primaryActionDetail,
        amount: primaryActionAmount,
        semanticKind: hasDebt ? "debt-paydown" : "investment-contribution",
        sourceLabel: "Checking",
        targetLabel: hasDebt ? (highestAprCard?.nickname || highestAprCard?.name || "Highest APR Card") : hasRothStep ? "Roth IRA" : "Vanguard Brokerage",
        transactional: true,
      },
      {
        title: hasDebt ? "Keep minimums on autopay." : hasRothStep ? "Sweep remaining surplus to brokerage." : "Raise the next Roth contribution.",
        detail: hasDebt
          ? `Keep minimum payments active on every card. Send extra cash to ${highestAprCard?.nickname || highestAprCard?.name || "the highest APR card"} until utilization moves lower.`
          : hasRothStep
            ? `After the Roth contribution, send ${currency(brokerageSweep)} to Vanguard Brokerage if the operating floor remains untouched.`
            : `Schedule a ${currency(rothTarget)} Roth IRA contribution for ${nextPayday} so the annual limit stays on pace without touching the reserve.`,
        amount: hasDebt ? 0 : hasRothStep ? brokerageSweep : rothTarget,
        semanticKind: hasDebt ? "payment-discipline" : "investment-contribution",
        sourceLabel: hasDebt ? "Autopay" : "Checking",
        targetLabel: hasDebt ? "All cards" : hasRothStep ? "Vanguard Brokerage" : "Roth IRA",
        transactional: !hasDebt,
      },
      {
        title: "Keep the operating floor intact.",
        detail: `Leave ${currency(operatingFloor)} in Checking before making extra transfers or optional spending moves.`,
        amount: operatingFloor,
        semanticKind: "spending-hold",
        sourceLabel: "Checking",
        targetLabel: "Operating Floor",
        transactional: false,
      },
    ].filter((item) => item.amount > 0 || item.semanticKind === "spending-hold"),
    radar,
    longRangeRadar,
    milestones: [
      hasDebt ? "Starter emergency cushion is already in place" : "Emergency reserve cleared the target and stays over 6 months of cushion",
      hasDebt ? "Revolving balances are trending down week over week" : "No revolving card debt across the wallet",
      "401(k) contributions are ahead of annual pace",
      "Net worth has climbed for 6 straight audits",
    ],
    investments: {
      balance: currency(investmentTotal),
      asOf: todayStr,
      gateStatus: hasDebt ? "Guarded. Finish payoff before extra investing." : "Open. Surplus can keep compounding.",
    },
    auditSavingsSection: scenario.auditSavingsSection,
    nextAction: {
      title: primaryActionTitle,
      detail: nextActionDetail,
      amount: currency(primaryActionAmount),
    },
    spendingAnalysis: {
      totalSpent: currency(spendingTotal),
      dailyAverage: currency(spendingTotal / 7),
      vsAllowance: spendingDeltaLabel,
      topCategories,
      alerts: [hasDebt ? "Spending is below the weekly allowance, which creates real payoff room without undercutting the floor." : "Spending is below the weekly allowance, so surplus can keep flowing to wealth building."],
      debtImpact: hasDebt
        ? `${currency(debtTotal)} of total debt is the main drag right now. Treat high-interest payoff as the highest-return move.`
        : "Debt-free and 0% utilization keep the credit profile clean while surplus compounds.",
    },
    categories,
    paceData,
  };
}

function buildSyntheticHistoryAudit({ dateStr, score, checking, ally, investments, otherAssets, netWorth, spent, debt = 0, sequence }) {
  const raw = JSON.stringify({
    headerCard: {
      status: debt > 0 ? (score >= 75 ? "YELLOW" : "RED") : score >= 89 ? "GREEN" : "YELLOW",
      details: ["Reserves stayed protected and cash pressure remained low."],
    },
    healthScore: {
      score,
      grade: getGradeLetter(score),
      trend: "up",
      summary: "Cash, reserve, and investing posture improved steadily.",
    },
    dashboardCard: [
      { category: "Checking", amount: currency(checking), status: "Tracked" },
      { category: "Vault", amount: currency(ally), status: "Tracked" },
      { category: "Investments", amount: currency(investments), status: "Growing" },
      { category: "Other Assets", amount: currency(otherAssets), status: "Stable" },
      { category: "Debts", amount: currency(debt), status: debt > 0 ? "Improving" : "Clear" },
    ],
    netWorth,
    weeklyMoves: [
      {
        title: debt > 0 ? "Keep payoff moving." : "Keep surplus invested.",
        detail: debt > 0 ? "Protect the floor. Send extra cash to the highest APR card." : "Protect the floor. Send extra cash to long-term accounts.",
        amount: currency(1800),
      },
    ],
    nextAction: {
      title: debt > 0 ? "Stay on the payoff plan." : "Stay on plan.",
      detail: debt > 0 ? "Protect the floor. Send extra cash to the highest APR card." : "Protect the floor. Send extra cash to long-term investing.",
      amount: currency(1800),
    },
    alertsCard: debt > 0
      ? [
        alertFinding("info", "No acute cash pressure."),
        alertFinding("warn", "Debt balances are trending down."),
      ]
      : [
        alertFinding("info", "No acute cash pressure."),
        alertFinding("info", "No revolving debt."),
      ],
    radar: [],
    longRangeRadar: [],
    milestones: [],
    investments: { balance: currency(investments), asOf: dateStr, gateStatus: "Open" },
  });

  return {
    ts: `${dateStr}T12:00:00.000Z`,
    date: dateStr,
    raw,
    parsed: parseAudit(raw),
    isDemoHistory: true,
    demoScenarioId: `timeline_week_${sequence}`,
    demoScenarioName: `John Smith - Timeline Week ${sequence}`,
    moveChecks: {},
    form: {
      date: dateStr,
      checking: String(checking),
      ally: String(ally),
      budgetActuals: {
        Groceries: String(Math.round(spent * 0.38)),
        Dining: String(Math.round(spent * 0.17)),
        Transport: String(Math.round(spent * 0.13)),
        Shopping: String(Math.round(spent * 0.19)),
        Entertainment: String(Math.round(spent * 0.13)),
      },
      debts: debt > 0 ? [{ name: "Credit Cards", balance: String(debt) }] : [],
    },
  };
}

function buildSyntheticWeeks(scenario, currentScore) {
  const currentChecking = Number(scenario.form?.checking || 0);
  const currentVault = Number(scenario.form?.savings || scenario.form?.ally || 0);
  const currentDebt = Number.isFinite(Number(scenario.debtTotal))
    ? Number(scenario.debtTotal)
    : (scenario.form?.debts || []).reduce((sum, debt) => sum + (Number(debt?.balance) || 0), 0);
  const spendingTotal = Object.values(scenario.budgetActuals || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const multipliers = [0.84, 0.88, 0.875, 0.93, 0.92, 0.995];
  const scoreOffsets = [-6, -5, -5, -4, -4, -1];
  const debtMultipliers = [1.22, 1.16, 1.17, 1.1, 1.08, 1.005];
  const scoreStart = Math.max(45, currentScore - multipliers.length);
  return multipliers.map((multiplier, index) => {
    const otherAssetMultiplier = 0.98 + (index * 0.004);
    const score = Math.max(scoreStart, Math.min(currentScore - 1, currentScore + scoreOffsets[index]));
    const checking = Math.round(currentChecking * multiplier);
    const ally = Math.round(currentVault * multiplier);
    const investments = Math.round(scenario.investmentTotal * multiplier);
    const otherAssets = Math.round(scenario.otherAssetsTotal * otherAssetMultiplier);
    const debtMultiplier = debtMultipliers[index] || 1;
    const debt = Math.max(0, Math.round(currentDebt * debtMultiplier));
    return {
      weeksAgo: 6 - index,
      checking,
      ally,
      investments,
      otherAssets,
      debt,
      netWorth: checking + ally + investments + otherAssets - debt,
      score,
      spent: Math.max(0, Math.round(spendingTotal * (1.12 - (index * 0.03)))),
    };
  });
}

function buildDemoSnapshotContext(referenceDate, scenarioId, previousConfig) {
  const scenario = buildDemoScenario(referenceDate, scenarioId);
  const demoCards = scenario.cards;
  const demoBankAccounts = scenario.bankAccounts;
  const demoRenewals = scenario.renewals;
  const demoConfig = {
    ...previousConfig,
    ...scenario.financialConfig,
    plaidInvestments: scenario.financialConfig?.plaidInvestments || [],
    excludedInvestmentSourceIds: scenario.financialConfig?.excludedInvestmentSourceIds || [],
    isDemoConfig: true,
  };
  const computedStrategy = generateStrategy(demoConfig, {
    checkingBalance: Number(scenario.form?.checking || 0),
    savingsTotal: Number(scenario.form?.savings || scenario.form?.ally || 0),
    cards: demoCards,
    nonCardDebts: demoConfig.nonCardDebts || [],
    renewals: demoRenewals,
    snapshotDate: scenario.form?.date,
  });
  return { scenario, demoCards, demoBankAccounts, demoRenewals, demoConfig, computedStrategy };
}

function buildDemoMilestoneAudit(context, previousNetWorth) {
  const { scenario, demoCards, demoBankAccounts, demoRenewals, demoConfig, computedStrategy } = context;
  const delta = scenario.netWorth - (Number.isFinite(previousNetWorth) ? previousNetWorth : scenario.netWorth);
  const netWorthDeltaLabel = `${delta >= 0 ? "+" : ""}${currency(delta)} vs last audit`;

  const raw = JSON.stringify(
    buildCurrentDemoAuditJson({
      scenario,
      todayStr: scenario.todayStr,
      checkingBalance: Number(scenario.form?.checking || 0),
      vaultBalance: Number(scenario.form?.savings || scenario.form?.ally || 0),
      investmentTotal: scenario.investmentTotal,
      otherAssetsTotal: scenario.otherAssetsTotal,
      pendingTotal: scenario.pendingTotal,
      netWorth: scenario.netWorth,
      netWorthDeltaLabel,
      renewals: demoRenewals,
      savingsGoals: scenario.financialConfig?.savingsGoals,
      cards: demoCards,
      budgetActuals: scenario.budgetActuals,
      computedStrategy,
    })
  );

  const demoMissedRewards = buildDemoMissedRewards({ scenario, cards: demoCards });
  let parsed = validateParsedAuditConsistency(
    parseAudit(raw),
    buildValidationOptions({
      form: scenario.form,
      renewals: demoRenewals,
      cards: demoCards,
      financialConfig: demoConfig,
      computedStrategy,
      investmentTotal: scenario.investmentTotal,
      netWorth: scenario.netWorth,
      pendingTotal: scenario.pendingTotal,
      personalRules: scenario.personalRules,
    })
  );
  parsed = attachMissedRewardsToParsedAudit(parsed, demoMissedRewards, { proEnabled: true });

  const demoPortfolio = { bankAccounts: demoBankAccounts, cards: demoCards, renewals: demoRenewals };

  const audit = {
    ts: scenario.today.toISOString(),
    date: scenario.todayStr,
    raw,
    parsed,
    isTest: true,
    isDemoHistory: true,
    demoScenarioId: scenario.scenarioId,
    demoScenarioName: scenario.scenarioMeta?.name,
    demoAchievements: scenario.achievements,
    demoWeeklyChallenge: scenario.weeklyChallenge,
    moveChecks: {},
    demoPortfolio,
    form: {
      ...scenario.form,
      budgetActuals: scenario.budgetActuals,
      debts: scenario.form?.debts || [],
    },
  };

  return audit;
}

function interpolateNumber(start, end, progress) {
  return Math.round((Number(start || 0) + ((Number(end || 0) - Number(start || 0)) * progress)) * 100) / 100;
}

function buildTimelineFiller({ fromContext, toContext, step, sequence }) {
  const progress = step / 7;
  const from = fromContext.scenario;
  const to = toContext.scenario;
  const date = new Date(from.today);
  date.setDate(date.getDate() + step * 7);
  const checking = interpolateNumber(from.form?.checking, to.form?.checking, progress);
  const ally = interpolateNumber(from.form?.ally, to.form?.ally, progress);
  const investments = interpolateNumber(from.investmentTotal, to.investmentTotal, progress);
  const otherAssets = interpolateNumber(from.otherAssetsTotal, to.otherAssetsTotal, progress);
  const debt = interpolateNumber(from.debtTotal, to.debtTotal, progress);
  const score = Math.round(interpolateNumber(
    fromContext.computedStrategy?.auditSignals?.nativeScore?.score ?? 70,
    toContext.computedStrategy?.auditSignals?.nativeScore?.score ?? 70,
    progress
  ));
  const spent = interpolateNumber(
    Object.values(from.budgetActuals || {}).reduce((sum, value) => sum + (Number(value) || 0), 0),
    Object.values(to.budgetActuals || {}).reduce((sum, value) => sum + (Number(value) || 0), 0),
    progress
  );
  return buildSyntheticHistoryAudit({
    dateStr: date.toISOString().slice(0, 10),
    score,
    checking,
    ally,
    investments,
    otherAssets,
    debt,
    netWorth: checking + ally + investments + otherAssets - debt,
    spent,
    sequence,
  });
}

function buildCumulativeDemoTimeline(referenceDate, contexts, targetIndex) {
  const firstContext = contexts[0];
  const firstScore = firstContext.computedStrategy?.auditSignals?.nativeScore?.score ?? 70;
  let sequence = 1;
  const timeline = buildSyntheticWeeks(firstContext.scenario, firstScore).map((entry) => {
    const date = new Date(firstContext.scenario.today);
    date.setDate(date.getDate() - entry.weeksAgo * 7);
    const audit = buildSyntheticHistoryAudit({
      dateStr: date.toISOString().slice(0, 10),
      ...entry,
      sequence,
    });
    sequence += 1;
    return audit;
  });

  let previousNetWorth = timeline.at(-1)?.parsed?.netWorth;
  for (let index = 0; index <= targetIndex; index += 1) {
    const context = contexts[index];
    if (index > 0) {
      for (let step = 1; step <= 6; step += 1) {
        const filler = buildTimelineFiller({
          fromContext: contexts[index - 1],
          toContext: context,
          step,
          sequence,
        });
        timeline.push(filler);
        previousNetWorth = filler.parsed?.netWorth;
        sequence += 1;
      }
    }
    const milestone = buildDemoMilestoneAudit(context, previousNetWorth);
    if (index !== targetIndex) milestone.isTest = false;
    timeline.push(milestone);
    previousNetWorth = context.scenario.netWorth;
    sequence += 1;
  }
  return timeline;
}

export function getDemoAuditPayload(prevConfig = {}, existingHistory = [], scenarioId = getDefaultDemoScenarioId()) {
  const referenceDate = new Date();
  const previousConfig = prevConfig && typeof prevConfig === "object" ? { ...prevConfig } : {};
  delete previousConfig._demoPlanBaseline;
  const requestedIndex = DEMO_SCENARIO_ORDER.indexOf(scenarioId);
  const targetIndex = requestedIndex >= 0 ? requestedIndex : 0;
  const contexts = DEMO_SCENARIO_ORDER.map((id) => buildDemoSnapshotContext(referenceDate, id, previousConfig));
  const context = contexts[targetIndex];
  const { scenario, demoCards, demoBankAccounts, demoRenewals } = context;
  const demoPlanBaseline = buildDemoPlanBaseline(referenceDate, scenario.scenarioId);
  const demoConfig = {
    ...context.demoConfig,
    _preDemoSnapshot: previousConfig._preDemoSnapshot || { ...previousConfig },
    ...(demoPlanBaseline ? { _demoPlanBaseline: demoPlanBaseline } : {}),
  };
  context.demoConfig = demoConfig;
  const timeline = buildCumulativeDemoTimeline(referenceDate, contexts, targetIndex);
  const audit = timeline[timeline.length - 1];
  if (!audit) throw new Error("Demo timeline could not be built.");

  const existingRealAudits = (Array.isArray(existingHistory) ? existingHistory : [])
    .filter((auditEntry) => !auditEntry?.isTest && !auditEntry?.isDemoHistory && !auditEntry?.demoScenarioId);
  const nh = applyAuditHistoryRetention([...timeline].reverse().concat(existingRealAudits));

  return {
    audit,
    nh,
    demoConfig,
    demoCards,
    demoBankAccounts,
    demoRenewals,
    demoScenarioMeta: scenario.scenarioMeta,
  };
}
