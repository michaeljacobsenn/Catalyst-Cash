function formatMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "$0.00";
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(num).toFixed(2)}`;
}

function summarizeRiskLevel(riskFlags = []) {
  const flags = Array.isArray(riskFlags) ? riskFlags : [];
  if (flags.includes("floor-breach-risk") || flags.includes("transfer-needed")) return "RED";
  if (flags.length > 0) return "YELLOW";
  return "GREEN";
}

function inferFallbackMove({ operationalSurplus = 0, riskFlags = [], debtTotal = 0 }) {
  const available = Math.max(0, Number(operationalSurplus) || 0);
  const flags = Array.isArray(riskFlags) ? riskFlags : [];

  if (flags.includes("floor-breach-risk") || flags.includes("transfer-needed")) {
    return {
      title: "Protect near-term cash",
      detail: "Preserve liquidity for near-term obligations before routing cash to debt or investing.",
      amount: available > 0 ? formatMoney(available) : null,
      priority: "required",
    };
  }

  if (available > 0 && debtTotal > 0) {
    return {
      title: "Route operational surplus",
      detail: "Apply this week's operational surplus to the highest-priority debt target.",
      amount: formatMoney(available),
      priority: "required",
    };
  }

  if (available > 0) {
    return {
      title: "Assign operational surplus",
      detail: "With no tracked debt, assign this week's operational surplus to the next reserve or investing target instead of leaving it idle.",
      amount: formatMoney(available),
      priority: "required",
    };
  }

  return {
    title: "Hold the line",
    detail: "Keep spending controlled and protect cash until the next audit refresh.",
    amount: null,
    priority: "required",
  };
}

function toFallbackNumber(value) {
  const num = Number(String(value ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(num) ? num : 0;
}

function fallbackDebtEntries({ cards = [], financialConfig = {}, formData = {} }) {
  const cardDebts = (Array.isArray(cards) ? cards : [])
    .map((card) => ({
      label: card?.name || card?.nickname || card?.institution || "Credit card",
      balance: toFallbackNumber(card?.balance),
      apr: toFallbackNumber(card?.apr),
      type: "card",
      revolving: true,
    }))
    .filter((debt) => debt.balance > 0);
  const snapshotDebts = (Array.isArray(formData?.debts) ? formData.debts : [])
    .map((debt) => ({
      label: debt?.name || "Debt",
      balance: toFallbackNumber(debt?.balance),
      apr: toFallbackNumber(debt?.apr),
      type: String(debt?.type || debt?.category || debt?.name || "").toLowerCase(),
      revolving: false,
    }))
    .filter((debt) => debt.balance > 0);
  const nonCardDebts = (Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts : [])
    .map((debt) => ({
      label: debt?.name || "Debt",
      balance: toFallbackNumber(debt?.balance),
      apr: toFallbackNumber(debt?.apr),
      type: String(debt?.type || debt?.category || debt?.name || "").toLowerCase(),
      revolving: false,
    }))
    .filter((debt) => debt.balance > 0);

  return [...cardDebts, ...snapshotDebts, ...nonCardDebts].filter((debt, index, debts) => (
    index === debts.findIndex((candidate) => candidate.label === debt.label && candidate.balance === debt.balance)
  ));
}

function classifyFallbackAuditState({ computedStrategy = {}, financialConfig = {}, formData = {}, cards = [], riskFlags = [], personalRules = "" }) {
  const incomeSources = Array.isArray(financialConfig?.incomeSources) ? financialConfig.incomeSources : [];
  const monthlyIncome = incomeSources.reduce((sum, source) => sum + toFallbackNumber(source?.amount), 0)
    || toFallbackNumber(financialConfig?.monthlyIncome)
    || toFallbackNumber(financialConfig?.income)
    || toFallbackNumber(formData?.monthlyIncome);
  const essentials = toFallbackNumber(computedStrategy?.timeCriticalAmount)
    || toFallbackNumber(financialConfig?.monthlyEssentials)
    || toFallbackNumber(financialConfig?.essentialExpenses);
  const operationalSurplus = Math.max(0, toFallbackNumber(computedStrategy?.operationalSurplus));
  const checking = toFallbackNumber(formData?.checking) || toFallbackNumber(financialConfig?.checkingBalance);
  const savings = toFallbackNumber(formData?.savings ?? formData?.ally) || toFallbackNumber(financialConfig?.allyBalance || financialConfig?.savingsBalance);
  const liquidCash = checking + savings;
  const starterTarget = Math.max(1000, toFallbackNumber(financialConfig?.emergencyFloor));
  const fullTarget = toFallbackNumber(computedStrategy?.auditSignals?.emergencyFund?.target)
    || toFallbackNumber(financialConfig?.emergencyReserveTarget)
    || starterTarget;
  const floorStatus =
    fullTarget > 0 && liquidCash >= fullTarget
      ? "full_met"
      : liquidCash >= starterTarget
        ? "starter_met"
        : liquidCash > 0
          ? "partial"
          : "absent";
  const starterFloorMet = floorStatus === "starter_met" || floorStatus === "full_met";
  const fullFundMet = floorStatus === "full_met";
  const debts = fallbackDebtEntries({ cards, financialConfig, formData });
  const classificationDebts = debts.filter((debt) => !(debt.type.includes("mortgage") && debt.apr <= 5));
  const aprs = classificationDebts.map((debt) => debt.apr).filter((apr) => Number.isFinite(apr) && apr > 0);
  const highestApr = aprs.length > 0 ? Math.max(...aprs) : null;
  const hasHighAprDebt = aprs.some((apr) => apr >= 8);
  const hasApr20Debt = aprs.some((apr) => apr >= 20);
  const hasRevolving = debts.some((debt) => debt.revolving || debt.type.includes("card") || debt.type.includes("revolving"));
  const textSignals = `${personalRules || ""} ${formData?.notes || ""} ${(riskFlags || []).join(" ")}`.toLowerCase();
  const hasCollectionDebt = debts.some((debt) => /collections?/.test(`${debt.type || ""} ${debt.label || ""}`.toLowerCase()));
  const essentialsUncovered = essentials > 0 && monthlyIncome > 0 && essentials > monthlyIncome;
  const hasCrisisSignal = essentialsUncovered || hasCollectionDebt || /late|collection|collections|overdraft|past[- ]due|eviction/.test(textSignals);
  const barelyPositiveCashFlow = operationalSurplus > 0 && monthlyIncome > 0 && operationalSurplus <= Math.max(250, monthlyIncome * 0.05);
  const stableSurplus = operationalSurplus >= Math.max(250, monthlyIncome > 0 ? monthlyIncome * 0.05 : 0);
  const retirementActive = toFallbackNumber(financialConfig?.k401ContributionPct) > 0
    || toFallbackNumber(financialConfig?.k401Balance) > 0
    || toFallbackNumber(financialConfig?.investmentRoth) > 0
    || toFallbackNumber(financialConfig?.hsaBalance) > 0;
  const advancedTopic = /backdoor|mega[- ]backdoor|tax[- ]loss|roth conversion|asset location|hsa-as-retirement/.test(textSignals);
  const matchAvailable = Boolean(
    financialConfig?.track401k ||
    toFallbackNumber(financialConfig?.k401EmployerMatchPct) > 0 ||
    toFallbackNumber(financialConfig?.k401EmployerMatchLimit) > 0
  );

  let financialStage = "foundation";
  if (hasCrisisSignal) financialStage = "crisis";
  else if (barelyPositiveCashFlow || !starterFloorMet) financialStage = "stabilize";
  else if (hasHighAprDebt) financialStage = "debt_attack";
  else if (!fullFundMet) financialStage = "foundation";
  else if (fullFundMet && stableSurplus) financialStage = retirementActive || advancedTopic ? "optimize" : "wealth_building";

  const variance = toFallbackNumber(
    financialConfig?.monthlyVariancePct ??
    financialConfig?.incomeVariancePct ??
    financialConfig?.incomeVariance ??
    formData?.monthlyVariancePct
  );
  const incomeType = String(financialConfig?.incomeType || incomeSources[0]?.type || "").toLowerCase();
  const incomeStability =
    variance > 30 || /irregular|freelance|gig|seasonal/.test(incomeType)
      ? "irregular"
      : variance >= 10 || /variable|commission|tips|hourly/.test(incomeType)
        ? "variable"
        : "stable";

  const qualifyingDebts = classificationDebts.filter((debt) => debt.apr > 0);
  const sortedAprs = qualifyingDebts.map((debt) => debt.apr).sort((a, b) => b - a);
  const aprSpread = sortedAprs.length > 1 ? sortedAprs[0] - sortedAprs[sortedAprs.length - 1] : 0;
  const clearableDebt = operationalSurplus > 0
    ? qualifyingDebts.filter((debt) => debt.balance > 0 && debt.balance <= operationalSurplus * 2).sort((a, b) => a.balance - b.balance)[0]
    : null;
  const lowSurplus = operationalSurplus > 0 && monthlyIncome > 0 && operationalSurplus <= monthlyIncome * 0.1;
  const motivationSignals = /miss|failed payoff|overwhelmed|motivation|snowball/.test(textSignals);
  let debtMethod = "none";
  if (qualifyingDebts.length === 1) debtMethod = "avalanche";
  else if (qualifyingDebts.length > 1 && clearableDebt && aprSpread >= 3) debtMethod = "hybrid";
  else if (qualifyingDebts.length > 1 && aprSpread >= 5) debtMethod = "avalanche";
  else if (qualifyingDebts.length > 1) debtMethod = motivationSignals || lowSurplus || aprSpread < 5 ? "snowball" : "avalanche";

  let investingGate = "open";
  let blockReason = null;
  if (essentialsUncovered || (hasApr20Debt && !starterFloorMet && essentialsUncovered)) {
    investingGate = "blocked";
    blockReason = essentialsUncovered ? "essentials uncovered from current income" : "APR >=20%, no starter floor, and essentials uncovered";
  } else if (!starterFloorMet && matchAvailable) {
    investingGate = "match_only";
    blockReason = "starter floor absent";
  }

  return {
    financialStage,
    incomeStability,
    debtMethod,
    investingGate,
    blockReason,
    matchAvailable,
    liquidCash,
    starterTarget,
    fullTarget,
    floorStatus,
    highestApr,
    hasRevolving,
    totalDebt: debts.reduce((sum, debt) => sum + debt.balance, 0) || toFallbackNumber(computedStrategy?.auditSignals?.debt?.total),
    targetDebt: clearableDebt?.label || computedStrategy?.debtStrategy?.target || null,
  };
}

export function buildStructuredAuditFallback(context = {}, snapshot = "") {
  const computedStrategy = context?.computedStrategy || {};
  const financialConfig = context?.financialConfig || {};
  const formData = context?.formData || {};
  const cards = Array.isArray(context?.cards) ? context.cards : [];
  const riskFlags = Array.isArray(computedStrategy?.auditSignals?.riskFlags)
    ? computedStrategy.auditSignals.riskFlags.filter(Boolean)
    : [];
  const nativeScore = Number(computedStrategy?.auditSignals?.nativeScore?.score);
  const score = Number.isFinite(nativeScore) ? Math.max(0, Math.min(100, Math.round(nativeScore))) : 68;
  const dashboard = {
    checking: toFallbackNumber(formData?.checking) || toFallbackNumber(financialConfig?.checkingBalance),
    vault: toFallbackNumber(formData?.savings ?? formData?.ally) || toFallbackNumber(financialConfig?.allyBalance || financialConfig?.savingsBalance),
    pending: Number(computedStrategy?.timeCriticalAmount || 0),
    debts: Number(computedStrategy?.auditSignals?.debt?.total || 0),
    available: Math.max(0, Number(computedStrategy?.operationalSurplus || 0)),
  };
  const move = inferFallbackMove({
    operationalSurplus: dashboard.available,
    riskFlags,
    debtTotal: dashboard.debts,
  });
  const fallbackClass = classifyFallbackAuditState({
    computedStrategy,
    financialConfig,
    formData,
    cards,
    riskFlags,
    personalRules: context?.personalRules || "",
  });
  const incomeStability = fallbackClass.incomeStability;
  const financialStage = fallbackClass.financialStage;
  const debtMethod = fallbackClass.debtMethod;
  const fullEmergencyTarget = fallbackClass.fullTarget;
  const liquidCash = fallbackClass.liquidCash;
  const starterTarget = fallbackClass.starterTarget;
  const compactState = financialStage
    ? {
        asOf: new Date().toISOString(),
        stage: financialStage,
        income: {
          stability: incomeStability,
          monthlySurplus: dashboard.available,
          trailing3moAvg: null,
        },
        floor: {
          current: liquidCash,
          starterTarget,
          fullTarget: fullEmergencyTarget || starterTarget,
          status: fallbackClass.floorStatus,
        },
        debt: {
          totalBalance: fallbackClass.totalDebt,
          highestApr: fallbackClass.highestApr,
          hasRevolving: fallbackClass.hasRevolving,
          methodRecommended: debtMethod,
          targetDebt: fallbackClass.targetDebt,
        },
        investing: {
          matchCaptured: null,
          matchAvailable: fallbackClass.matchAvailable,
          gate: fallbackClass.investingGate,
          blockReason: fallbackClass.blockReason,
        },
        surplusTarget: move.title,
        topRisks: riskFlags.slice(0, 3),
        staleStageAfterDays: 7,
        staleBalancesAfterDays: 14,
      }
    : null;
  const fallback = {
    degradedFallback: true,
    headerCard: {
      title: "Weekly Financial Audit",
      subtitle: "Model narrative did not return. This briefing uses native cash math.",
      status: summarizeRiskLevel(riskFlags),
      confidence: "low",
    },
    financialStage,
    incomeStability,
    debtMethod,
    compactState,
    alertsCard: riskFlags.slice(0, 3).map((flag) => ({
      level: flag.includes("risk") || flag.includes("transfer") ? "critical" : "warn",
      title: String(flag).replace(/-/g, " "),
      detail: "Check this before moving extra cash.",
    })),
    dashboardCard: [
      { category: "Checking", amount: formatMoney(dashboard.checking), status: dashboard.checking > 0 ? "ok" : "low" },
      { category: "Vault", amount: formatMoney(dashboard.vault), status: dashboard.vault > 0 ? "ok" : "low" },
      { category: "Pending", amount: formatMoney(dashboard.pending), status: dashboard.pending > 0 ? "watch" : "clear" },
      { category: "Debts", amount: formatMoney(dashboard.debts), status: dashboard.debts > 0 ? "high" : "clear" },
      { category: "Available", amount: formatMoney(dashboard.available), status: dashboard.available > 0 ? "ok" : "tight" },
    ],
    healthScore: {
      score,
      grade: score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F",
      trend: "flat",
      summary: "Model narrative did not return. Native cash math rebuilt the weekly move.",
    },
    weeklyMoves: [move],
    moveItems: [],
    radar: { next90Days: [], longRange: [] },
    nextAction: {
      title: move.title,
      detail: move.detail,
      amount: move.amount,
      priority: move.priority || "required",
      semanticKind: move.semanticKind || "spending-hold",
      sourceLabel: move.sourceLabel || null,
      targetLabel: move.targetLabel || null,
      routeLabel: move.routeLabel || null,
      fundingLabel: move.fundingLabel || null,
      targetKey: move.targetKey || null,
      contributionKey: move.contributionKey || null,
      transactional: typeof move.transactional === "boolean" ? move.transactional : false,
      dueDate: move.dueDate || null,
    },
    investments: {
      balance: formatMoney(
        Number(financialConfig?.investmentBrokerage || 0) +
        Number(financialConfig?.investmentRoth || 0) +
        Number(financialConfig?.k401Balance || 0) +
        Number(financialConfig?.hsaBalance || 0)
      ),
      asOf: context?.formData?.date || new Date().toISOString().split("T")[0],
      gateStatus: dashboard.debts > 0 || riskFlags.length > 0 ? "Guarded. Safety first." : "Open",
      netWorth: null,
      cryptoValue: null,
    },
    assumptions: [
      "Model narrative did not return.",
      "Run the audit again for a full narrative.",
    ],
    spendingAnalysis: null,
    riskFlags,
    negotiationTargets: [],
    longRangeRadar: [],
    milestones: [],
    paceData: [],
    rotatingCategories: [],
    netWorth: null,
    netWorthDelta: null,
    liquidNetWorth: liquidCash,
  };

  if (!fallback.alertsCard.length && snapshot) {
    fallback.alertsCard.push({
      level: "warn",
      title: "Model narrative did not return",
      detail: "This briefing uses native cash math.",
    });
  }

  return JSON.stringify(fallback);
}

