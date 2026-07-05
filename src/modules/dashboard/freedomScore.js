/**
 * Financial Freedom Score — deterministic, local-first composite metric.
 *
 * Produces a 0–100 score from five weighted pillars:
 *   Debt Momentum (25%), Liquidity Shield (20%), Income Stability (15%),
 *   Spending Discipline (20%), Wealth Building (20%).
 *
 * Every input is optional — missing data scores conservatively (0–30 range)
 * so the score always improves as the user fills in more profile data.
 */

// ── Pillar weight constants ────────────────────────────────────────
const W_DEBT       = 0.25;
const W_LIQUIDITY  = 0.20;
const W_INCOME     = 0.15;
const W_SPENDING   = 0.20;
const W_WEALTH     = 0.20;

// ── Helpers ────────────────────────────────────────────────────────
function clamp(v, lo = 0, hi = 100) { return Math.max(lo, Math.min(hi, v)); }

function lerp(value, inLo, inHi, outLo, outHi) {
  if (inHi === inLo) return value >= inHi ? outHi : outLo;
  return outLo + ((clamp(value, inLo, inHi) - inLo) / (inHi - inLo)) * (outHi - outLo);
}

function parseCurrency(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const n = parseFloat(String(v || "0").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

// ── Pillar: Debt Momentum (25%) ────────────────────────────────────
function scoreDebtMomentum({ debts, auditHistory }) {
  const totalDebt = (debts || []).reduce((s, d) => s + Math.max(0, parseCurrency(d.balance)), 0);

  // No debt → perfect score
  if (totalDebt <= 0) {
    return { score: 100, label: "Debt-free", tip: "No revolving debt. Keep it that way." };
  }

  // Check total credit utilization
  const totalLimit = (debts || []).reduce((s, d) => s + Math.max(0, parseCurrency(d.limit || d.creditLimit)), 0);
  const utilization = totalLimit > 0 ? totalDebt / totalLimit : 0.5;

  // Check trend from audit history
  let trendBonus = 0;
  const recentAudits = (auditHistory || []).filter(a => !a.isTest && a.form).slice(0, 6);
  if (recentAudits.length >= 2) {
    const debtValues = recentAudits
      .map(a => (a.form?.debts || []).reduce((s, d) => s + (parseFloat(d.balance) || 0), 0))
      .reverse();
    if (debtValues.length >= 2) {
      const oldest = debtValues[0];
      const latest = debtValues[debtValues.length - 1];
      if (oldest > 0 && latest < oldest) {
        const reductionPct = (oldest - latest) / oldest;
        trendBonus = lerp(reductionPct, 0, 0.3, 0, 20);
      } else if (latest > oldest) {
        trendBonus = -10; // Growing debt penalty
      }
    }
  }

  // Base score from utilization
  let base;
  if (utilization <= 0.1) base = 80;
  else if (utilization <= 0.3) base = lerp(utilization, 0.1, 0.3, 80, 60);
  else if (utilization <= 0.5) base = lerp(utilization, 0.3, 0.5, 60, 40);
  else if (utilization <= 0.75) base = lerp(utilization, 0.5, 0.75, 40, 20);
  else base = lerp(utilization, 0.75, 1.0, 20, 5);

  const score = clamp(Math.round(base + trendBonus));
  const label =
    score >= 80 ? "Controlled" :
    score >= 60 ? "Declining" :
    score >= 40 ? "Manageable" :
    score >= 20 ? "Elevated" : "Critical";
  const tip =
    score >= 80 ? "Low utilization with balances trending down." :
    score >= 60 ? "Good momentum. Keep targeting the highest-APR card first." :
    score >= 40 ? "Consider increasing your weekly payoff amount to accelerate progress." :
    "Focus extra cash on the highest-APR balance before adding new charges.";

  return { score, label, tip };
}

// ── Pillar: Liquidity Shield (20%) ─────────────────────────────────
function scoreLiquidityShield({ savings, weeklySpendAllowance, emergencyFloor }) {
  const savingsBalance = parseCurrency(savings);
  const weeklySpend = parseCurrency(weeklySpendAllowance);
  const floor = parseCurrency(emergencyFloor);

  // Approximate monthly expenses
  const monthlyExpense = weeklySpend > 0 ? weeklySpend * (52 / 12) : floor > 0 ? floor : 0;

  if (monthlyExpense <= 0) {
    // Can't compute months of coverage without expense data
    const score = savingsBalance > 10000 ? 60 : savingsBalance > 5000 ? 45 : savingsBalance > 1000 ? 30 : 15;
    return {
      score,
      label: "Incomplete data",
      tip: "Set your weekly spending limit in Settings so Catalyst can calculate months of coverage.",
    };
  }

  const monthsCovered = savingsBalance / monthlyExpense;

  let score;
  if (monthsCovered >= 6) score = 100;
  else if (monthsCovered >= 3) score = lerp(monthsCovered, 3, 6, 80, 100);
  else if (monthsCovered >= 1) score = lerp(monthsCovered, 1, 3, 60, 80);
  else if (monthsCovered >= 0.5) score = lerp(monthsCovered, 0.5, 1, 40, 60);
  else score = lerp(monthsCovered, 0, 0.5, 10, 40);

  score = clamp(Math.round(score));
  const label =
    score >= 80 ? "Strong" :
    score >= 60 ? "Adequate" :
    score >= 40 ? "Thin" : "Exposed";
  const tip =
    score >= 80 ? `${monthsCovered.toFixed(1)} months of expenses covered. Excellent position.` :
    score >= 60 ? "Build toward 3 to 6 months of expenses for a full emergency cushion." :
    score >= 40 ? "Your buffer is thin. Prioritize saving before discretionary spending." :
    "Critical gap. Route any surplus to savings before next week.";

  return { score, label, tip };
}

// ── Pillar: Income Stability (15%) ─────────────────────────────────
function scoreIncomeStability({ financialConfig, auditHistory }) {
  const fc = financialConfig || {};
  const hasIncome = !!(fc.paycheckStandard || fc.hourlyRateNet || fc.averagePaycheck);

  if (!hasIncome) {
    return { score: 15, label: "Not configured", tip: "Connect your income in Settings to unlock this pillar." };
  }

  let base = 50; // Having income data is a baseline

  // Salary is the most stable type
  if (fc.incomeType === "salary") base = 70;
  else if (fc.incomeType === "hourly") base = 55;
  else if (fc.incomeType === "variable") base = 45;
  else if (fc.incomeType === "commission") base = 42;

  // Check surplus trend from audit history
  const recentAudits = (auditHistory || []).filter(a => !a.isTest && a.form).slice(0, 8);
  if (recentAudits.length >= 2) {
    const checkingValues = recentAudits
      .map(a => parseFloat(a.form?.checking) || 0)
      .reverse();
    let surplusWeeks = 0;
    for (let i = 1; i < checkingValues.length; i++) {
      if (checkingValues[i] >= checkingValues[i - 1]) surplusWeeks++;
    }
    const surplusRatio = surplusWeeks / (checkingValues.length - 1);
    base += lerp(surplusRatio, 0, 1, -10, 30);
  }

  const score = clamp(Math.round(base));
  const label =
    score >= 80 ? "Consistent" :
    score >= 60 ? "Stable" :
    score >= 40 ? "Variable" : "Unstable";
  const tip =
    score >= 80 ? "Income is consistent with regular surplus. Strong foundation." :
    score >= 60 ? "Stable income stream. Keep a slightly larger buffer for variable months." :
    score >= 40 ? "Variable income detected. Build a larger emergency cushion to smooth cash flow." :
    "Irregular income needs a larger savings buffer. Target 4+ months of expenses.";

  return { score, label, tip };
}

// ── Pillar: Spending Discipline (20%) ──────────────────────────────
function scoreSpendingDiscipline({ weeklySpendAllowance, auditHistory }) {
  const allowance = parseCurrency(weeklySpendAllowance);

  // Check budget adherence across audit history
  const recentAudits = (auditHistory || []).filter(a => !a.isTest && a.form).slice(0, 8);
  let budgetedWeeks = 0;
  let overBudgetWeeks = 0;
  let totalOverPct = 0;

  for (const audit of recentAudits) {
    const actuals = audit.form?.budgetActuals;
    if (actuals && typeof actuals === "object" && Object.keys(actuals).length > 0) {
      budgetedWeeks++;
      const totalSpent = Object.values(actuals).reduce((s, v) => s + (parseFloat(v) || 0), 0);
      if (allowance > 0 && totalSpent > allowance) {
        overBudgetWeeks++;
        totalOverPct += (totalSpent - allowance) / allowance;
      }
    }
  }

  // No budget data at all
  if (budgetedWeeks === 0 && allowance <= 0) {
    return {
      score: 20,
      label: "No budget set",
      tip: "Set a weekly spending limit in Settings to start tracking spending discipline.",
    };
  }

  // Has allowance but limited tracking data
  if (budgetedWeeks < 2) {
    const score = allowance > 0 ? 40 : 20;
    return {
      score,
      label: "Insufficient data",
      tip: "Run a few more audits with budget tracking to build a spending pattern.",
    };
  }

  const adherenceRatio = 1 - (overBudgetWeeks / budgetedWeeks);
  const avgOverPct = overBudgetWeeks > 0 ? totalOverPct / overBudgetWeeks : 0;

  let score;
  if (adherenceRatio >= 0.9 && avgOverPct < 0.05) score = 95;
  else if (adherenceRatio >= 0.8) score = lerp(adherenceRatio, 0.8, 1.0, 75, 95);
  else if (adherenceRatio >= 0.6) score = lerp(adherenceRatio, 0.6, 0.8, 55, 75);
  else if (adherenceRatio >= 0.4) score = lerp(adherenceRatio, 0.4, 0.6, 35, 55);
  else score = lerp(adherenceRatio, 0, 0.4, 10, 35);

  score = clamp(Math.round(score));
  const label =
    score >= 80 ? "Disciplined" :
    score >= 60 ? "Steady" :
    score >= 40 ? "Inconsistent" : "Overspending";
  const tip =
    score >= 80 ? "Spending stays within budget most weeks. Strong discipline." :
    score >= 60 ? "Mostly on track. Review your top spending categories for quick wins." :
    score >= 40 ? "Spending exceeds budget too often. Try a no-spend day challenge." :
    "Spending consistently exceeds your budget. Consider tightening your weekly allowance or cutting recurring costs.";

  return { score, label, tip };
}

// ── Pillar: Wealth Building (20%) ──────────────────────────────────
function scoreWealthBuilding({ financialConfig, investmentTotal }) {
  const fc = financialConfig || {};
  const total = parseCurrency(investmentTotal);

  // Check which account types are being tracked
  const trackedAccounts = [
    fc.track401k,
    fc.trackRothContributions,
    fc.trackBrokerage,
    fc.trackHSA,
    fc.trackCrypto,
  ].filter(Boolean).length;

  if (trackedAccounts === 0 && total <= 0) {
    return {
      score: 10,
      label: "Not started",
      tip: "Enable investment tracking in Portfolio to start building this pillar.",
    };
  }

  // Score based on account breadth + balance
  let breadthScore = lerp(trackedAccounts, 0, 4, 0, 40);
  let balanceScore = 0;

  if (total > 0) {
    // Progressive scale for investment balance
    if (total >= 100000) balanceScore = 60;
    else if (total >= 50000) balanceScore = lerp(total, 50000, 100000, 48, 60);
    else if (total >= 25000) balanceScore = lerp(total, 25000, 50000, 36, 48);
    else if (total >= 10000) balanceScore = lerp(total, 10000, 25000, 24, 36);
    else if (total >= 5000) balanceScore = lerp(total, 5000, 10000, 16, 24);
    else if (total >= 1000) balanceScore = lerp(total, 1000, 5000, 8, 16);
    else balanceScore = lerp(total, 0, 1000, 0, 8);
  }

  const score = clamp(Math.round(breadthScore + balanceScore));
  const label =
    score >= 80 ? "Accelerating" :
    score >= 60 ? "Building" :
    score >= 40 ? "Emerging" :
    score >= 20 ? "Starting" : "Not started";
  const tip =
    score >= 80 ? "Diversified portfolio with meaningful balances. Keep compounding." :
    score >= 60 ? "Good foundation. Consider adding another account type for diversification." :
    score >= 40 ? "Investments are emerging. Automate contributions to build momentum." :
    score >= 20 ? "Early stage. Even small, consistent contributions compound significantly over time." :
    "Start with a Roth IRA or employer 401(k) match to begin building wealth.";

  return { score, label, tip };
}

// ── Composite Score ────────────────────────────────────────────────
/**
 * Compute the Financial Freedom Score from available user data.
 *
 * @param {object} inputs
 * @param {Array}  inputs.debts               — card/debt objects with balance, limit
 * @param {number} inputs.savings             — emergency fund / savings balance
 * @param {number} inputs.weeklySpendAllowance
 * @param {number} inputs.emergencyFloor
 * @param {object} inputs.financialConfig     — income, investment flags
 * @param {Array}  inputs.auditHistory        — last N audit snapshots
 * @param {object} inputs.budgetActuals       — current budget tracking data
 * @param {number} inputs.investmentTotal     — total investment portfolio value
 * @param {Array}  inputs.cards               — credit card objects
 * @returns {{ score: number, label: string, pillars: object }}
 */
export function computeFreedomScore(inputs = {}) {
  const {
    debts,
    savings,
    weeklySpendAllowance,
    emergencyFloor,
    financialConfig,
    auditHistory,
    budgetActuals,
    investmentTotal,
    cards,
  } = inputs;

  // Build combined debt list from debts + cards
  const allDebts = [
    ...(debts || []),
    ...(cards || [])
      .filter(c => (c.type === "credit" || !c.type) && (parseCurrency(c.balance) > 0 || parseCurrency(c._plaidBalance) > 0))
      .map(c => ({
        balance: parseCurrency(c._plaidBalance ?? c.balance),
        limit: parseCurrency(c.limit),
      })),
  ];

  const debtMomentum = scoreDebtMomentum({ debts: allDebts, auditHistory });
  const liquidityShield = scoreLiquidityShield({ savings, weeklySpendAllowance, emergencyFloor });
  const incomeStability = scoreIncomeStability({ financialConfig, auditHistory });
  const spendingDiscipline = scoreSpendingDiscipline({ budgetActuals, weeklySpendAllowance, auditHistory });
  const wealthBuilding = scoreWealthBuilding({ financialConfig, investmentTotal });

  const composite = Math.round(
    debtMomentum.score * W_DEBT +
    liquidityShield.score * W_LIQUIDITY +
    incomeStability.score * W_INCOME +
    spendingDiscipline.score * W_SPENDING +
    wealthBuilding.score * W_WEALTH
  );

  const score = clamp(composite);

  const label =
    score >= 85 ? "Freedom Ready" :
    score >= 70 ? "Strong" :
    score >= 50 ? "Growing" :
    score >= 30 ? "Building" : "Starting Out";

  return {
    score,
    label,
    pillars: {
      debtMomentum,
      liquidityShield,
      incomeStability,
      spendingDiscipline,
      wealthBuilding,
    },
  };
}
