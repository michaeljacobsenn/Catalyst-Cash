  import { getDebtSourceId } from "./assetSourceIds.js";
  import { localIsoDate } from "./dateHelpers.js";
  import { fromBps,fromCents,toCents } from "./moneyMath.js";
  import { getVisibleCardBalance } from "./portfolio/cardBalances.js";

const BPS_SCALE = 10000;
const DEFAULT_SWR_BPS = 400; // 4.00%
const DEFAULT_EXPECTED_RETURN_BPS = 700; // 7.00%
const DEFAULT_INFLATION_BPS = 250; // 2.50%

/**
 * Normalize a percentage config value to basis points.
 * Config stores percentages as whole numbers (e.g. 4 = 4%, 7.5 = 7.5%).
 * toBps() treats its input as "the number before the %" (24.99 → 2499 bps),
 * which is correct for APR strings but wrong if the value is already a
 * decimal fraction (0.04 meaning 4%). This helper disambiguates.
 */
function pctToBps(value, fallbackBps, { allowZero = false } = {}) {
  if (value == null || value === "") return fallbackBps;
  const n = typeof value === "string" ? parseFloat(value) : value;
  if (!Number.isFinite(n)) return fallbackBps;
  if (n === 0) return allowZero ? 0 : fallbackBps;
  // Values < 1 are assumed to be decimal fractions (0.04 = 4%)
  // Values >= 1 are assumed to be whole percentages (4 = 4%)
  if (Math.abs(n) < 1) return Math.round(n * BPS_SCALE);
  return Math.round(n * 100);
}

function safeNumber(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function toIsoDate(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addMonths(date, months) {
  const out = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, date.getUTCDate()));
  return out;
}

export function annualizeIncomeSourceCents(source) {
  const amountCents = Math.max(0, toCents(source?.amount || 0));
  const frequency = String(source?.frequency || "monthly").toLowerCase();
  if (amountCents <= 0) return 0;

  if (frequency === "weekly") return amountCents * 52;
  if (frequency === "bi-weekly" || frequency === "biweekly") return amountCents * 26;
  if (frequency === "semi-monthly" || frequency === "semimonthly") return amountCents * 24;
  if (frequency === "quarterly") return amountCents * 4;
  if (frequency === "annual" || frequency === "yearly") return amountCents;
  return amountCents * 12;
}

function annualIncomeFromConfigCents(config = {}) {
  const explicitIncome = (config?.incomeSources || []).reduce((sum, src) => sum + annualizeIncomeSourceCents(src), 0);
  if (explicitIncome > 0) return explicitIncome;

  const frequency = String(config?.payFrequency || "bi-weekly").toLowerCase();
  const standardPaycheckCents = Math.max(0, toCents(config?.paycheckStandard || config?.averagePaycheck || 0));
  const firstOfMonthPaycheckCents = Math.max(0, toCents(config?.paycheckFirstOfMonth || 0));
  if (standardPaycheckCents <= 0) return 0;

  if (firstOfMonthPaycheckCents > 0) {
    if (frequency === "weekly") return (firstOfMonthPaycheckCents * 12) + (standardPaycheckCents * 40);
    if (frequency === "bi-weekly" || frequency === "biweekly") return (firstOfMonthPaycheckCents * 12) + (standardPaycheckCents * 14);
    if (frequency === "semi-monthly" || frequency === "semimonthly") return (firstOfMonthPaycheckCents * 12) + (standardPaycheckCents * 12);
    if (frequency === "monthly") return firstOfMonthPaycheckCents * 12;
  }

  if (frequency === "weekly") return standardPaycheckCents * 52;
  if (frequency === "bi-weekly" || frequency === "biweekly") return standardPaycheckCents * 26;
  if (frequency === "semi-monthly" || frequency === "semimonthly") return standardPaycheckCents * 24;
  if (frequency === "monthly") return standardPaycheckCents * 12;
  return standardPaycheckCents * 26;
}

export function annualizeRenewalCents(item) {
  const amountCents = Math.max(0, toCents(item?.amount || 0));
  const interval = Math.max(1, Number.parseInt(item?.interval, 10) || 1);
  const unit = String(item?.intervalUnit || "months").toLowerCase();
  if (amountCents <= 0) return 0;

  // Use precise day-count annualization for all intervals.
  // 365.2425 = Gregorian average year length (accounts for leap years).
  // 52.1775 = exact weeks per year (365.2425 / 7)
  if (unit === "days") return Math.round((amountCents / interval) * 365.2425);
  if (unit === "weeks") return Math.round((amountCents / interval) * 52.1775);
  if (unit === "semi-monthly" || unit === "semimonthly") return Math.round((amountCents / interval) * 24);
  if (unit === "months") return Math.round((amountCents / interval) * 12);
  if (unit === "quarters" || unit === "quarterly") return Math.round((amountCents / interval) * 4);
  if (unit === "years" || unit === "annually") return Math.round(amountCents / interval);
  // Fallback: treat as monthly
  return Math.round((amountCents / interval) * 12);
}

function monthlyBudgetAmountCents(category) {
  const rawMonthlyTarget = category?.monthlyTarget;
  const normalizedValue = rawMonthlyTarget == null || rawMonthlyTarget === "" ? category?.allocated : rawMonthlyTarget;
  return Math.max(0, toCents(normalizedValue || 0));
}

function annualExpensesFromInputsCents(config = {}, renewals = [], cards = []) {
  const weeklyAllowanceCents = Math.max(0, toCents(config?.weeklySpendAllowance || 0));
  const weeklyAllowanceCategoryPattern = /\b(grocer|grocery|groceries|dining|restaurant|food|gas|fuel|transport|transit|shopping|entertainment|fun|day[- ]?to[- ]?day)\b/i;
  const budgetMonthlyCents = (config?.budgetCategories || []).reduce(
    (sum, category) => {
      const label = `${category?.name || ""} ${category?.group || ""}`;
      if (weeklyAllowanceCents > 0 && weeklyAllowanceCategoryPattern.test(label)) return sum;
      return sum + monthlyBudgetAmountCents(category);
    },
    0
  );
  const annualBudgetCents = budgetMonthlyCents * 12;
  const annualAllowanceCents = weeklyAllowanceCents * 52;
  const hasHousingCategory = (config?.budgetCategories || []).some(category =>
    /\b(rent|mortgage|housing)\b/i.test(`${category?.name || ""} ${category?.group || ""}`)
  );
  const monthlyHousingCents = hasHousingCategory
    ? 0
    : Math.max(
      0,
      toCents(config?.monthlyRent || 0),
      toCents(config?.mortgagePayment || 0),
      toCents(config?.monthlyHousingCost || 0)
    );
  const annualRenewalsCents = (renewals || [])
    .filter(r => !r?.isCancelled)
    .reduce((sum, r) => sum + annualizeRenewalCents(r), 0);

  const annualCardMinimumsCents = (cards || [])
    .filter(c => toCents(getVisibleCardBalance(c)) > 0)
    .reduce((sum, c) => sum + Math.max(0, toCents(c?.minPayment || 0)) * 12, 0);

  const excludedNonCardDebtIds = new Set(config?.excludedNonCardDebtIds || []);
  const annualNonCardMinimumsCents = (config?.nonCardDebts || [])
    .filter((d, index) => {
      const balance = !d?._plaidManualFallback && d?._plaidBalance != null ? d._plaidBalance : d?.balance;
      return toCents(balance || 0) > 0 && !excludedNonCardDebtIds.has(getDebtSourceId(d, index));
    })
    .reduce((sum, d) => {
      const minimumCents = Math.max(0, toCents(d?.minimum ?? d?.minPayment ?? 0));
      return sum + minimumCents * 12;
    }, 0);

  return (
    annualBudgetCents +
    annualAllowanceCents +
    (monthlyHousingCents * 12) +
    annualRenewalsCents +
    annualCardMinimumsCents +
    annualNonCardMinimumsCents
  );
}

function currentPortfolioFromInputsCents(config = {}, portfolioMarketValue = 0) {
  const marketValueCents = Math.max(0, toCents(portfolioMarketValue || 0));
  const manualInvestmentsCents =
    Math.max(0, toCents(config?.investmentBrokerage || 0)) +
    Math.max(0, toCents(config?.investmentRoth || 0)) +
    Math.max(0, toCents(config?.k401Balance || 0)) +
    Math.max(0, toCents(config?.hsaBalance || 0));

  // Avoid double-counting holdings + manual mirrors; use the larger of the two snapshots.
  return Math.max(marketValueCents, manualInvestmentsCents);
}

function sanitizeYears(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  if (value > 150) return null;
  return value;
}

// FEDERAL TAX BRACKET MODEL
// Uses 2026 projected brackets (inflation-adjusted from 2024).
// Supports single and married_filing_jointly filing statuses.
// Returns effective (average) tax rate, NOT marginal rate.
// All calculations in integer cents for consistency.

const FEDERAL_BRACKETS_2026 = {
  single: [
    { upTo: 1162500, rate: 1000 }, // 10% on first $11,625
    { upTo: 4727500, rate: 1200 }, // 12% on $11,626–$47,275
    { upTo: 10088500, rate: 2200 }, // 22% on $47,276–$100,885
    { upTo: 19182500, rate: 2400 }, // 24% on $100,886–$191,825
    { upTo: 24370000, rate: 3200 }, // 32% on $191,826–$243,700
    { upTo: 60962500, rate: 3500 }, // 35% on $243,701–$609,625
    { upTo: Infinity, rate: 3700 }, // 37% on $609,626+
  ],
  married_filing_jointly: [
    { upTo: 2325000, rate: 1000 }, // 10% on first $23,250
    { upTo: 9455000, rate: 1200 }, // 12% on $23,251–$94,550
    { upTo: 20177000, rate: 2200 }, // 22% on $94,551–$201,770
    { upTo: 38365000, rate: 2400 }, // 24% on $201,771–$383,650
    { upTo: 48740000, rate: 3200 }, // 32% on $383,651–$487,400
    { upTo: 73112500, rate: 3500 }, // 35% on $487,401–$731,125
    { upTo: Infinity, rate: 3700 }, // 37% on $731,126+
  ],
};

// Standard deduction amounts (2026 projected)
const STANDARD_DEDUCTION_2026 = {
  single: 1537500, // $15,375
  married_filing_jointly: 3075000, // $30,750
};

/**
 * Estimate effective (average) federal tax rate for a given annual income.
 * @param {number} annualIncomeCents - Gross annual income in cents
 * @param {string} [filingStatus="single"] - "single" or "married_filing_jointly"
 * @returns {{ effectiveRateBps: number, totalTaxCents: number, taxableIncomeCents: number }}
 */
export function estimateEffectiveTaxRate(annualIncomeCents, filingStatus = "single") {
  if (!Number.isFinite(annualIncomeCents) || annualIncomeCents <= 0) {
    return { effectiveRateBps: 0, totalTaxCents: 0, taxableIncomeCents: 0 };
  }

  const status = String(filingStatus || "single")
    .toLowerCase()
    .replace(/\s+/g, "_");
  const brackets = FEDERAL_BRACKETS_2026[status] || FEDERAL_BRACKETS_2026.single;
  const deduction = STANDARD_DEDUCTION_2026[status] || STANDARD_DEDUCTION_2026.single;

  const taxableIncomeCents = Math.max(0, annualIncomeCents - deduction);
  if (taxableIncomeCents <= 0) {
    return { effectiveRateBps: 0, totalTaxCents: 0, taxableIncomeCents: 0 };
  }

  let totalTaxCents = 0;
  let prevCeiling = 0;

  for (const bracket of brackets) {
    if (taxableIncomeCents <= prevCeiling) break;

    const taxableInBracket = Math.min(taxableIncomeCents, bracket.upTo) - prevCeiling;
    if (taxableInBracket > 0) {
      // bracket.rate is in bps (1000 = 10%)
      totalTaxCents += Math.round((taxableInBracket * bracket.rate) / BPS_SCALE);
    }
    prevCeiling = bracket.upTo;
  }

  // Effective rate as bps of GROSS income (not taxable)
  const effectiveRateBps = Math.round((totalTaxCents * BPS_SCALE) / annualIncomeCents);

  return { effectiveRateBps, totalTaxCents, taxableIncomeCents };
}

// STATE INCOME TAX MODEL
// Flat effective-rate approximations (bps) for all 50 states + DC.
// Derived from each state's top marginal bracket as a conservative
// estimate. Users with lower income will pay less; this errs toward
// slightly overestimating tax to produce safer FIRE timelines.

const STATE_TAX_RATES = {
  // No income tax (9 states)
  AK: 0,
  FL: 0,
  NV: 0,
  NH: 0,
  SD: 0,
  TN: 0,
  TX: 0,
  WA: 0,
  WY: 0,
  // Flat-tax states
  AZ: 250,
  CO: 440,
  GA: 550,
  ID: 580,
  IL: 495,
  IN: 305,
  KY: 400,
  MA: 500,
  MI: 425,
  MS: 500,
  NC: 460,
  ND: 195,
  PA: 307,
  UT: 465,
  // Progressive states (top-bracket effective approximation)
  AL: 500,
  AR: 440,
  CA: 1130,
  CT: 699,
  DE: 660,
  DC: 1075,
  HI: 1100,
  IA: 600,
  KS: 570,
  LA: 425,
  ME: 715,
  MD: 575,
  MN: 985,
  MO: 480,
  MT: 675,
  NE: 664,
  NJ: 1075,
  NM: 590,
  NY: 1082,
  OH: 399,
  OK: 475,
  OR: 990,
  RI: 599,
  SC: 640,
  VT: 875,
  VA: 575,
  WV: 650,
  WI: 765,
};

/**
 * Estimate state income tax for a given annual income.
 * @param {number} annualIncomeCents - Gross annual income in cents
 * @param {string} stateCode - Two-letter state abbreviation (e.g. "CA", "TX")
 * @returns {{ stateTaxCents: number, stateRateBps: number }}
 */
export function estimateStateTax(annualIncomeCents, stateCode) {
  if (!Number.isFinite(annualIncomeCents) || annualIncomeCents <= 0 || !stateCode) {
    return { stateTaxCents: 0, stateRateBps: 0 };
  }
  const code = String(stateCode).toUpperCase().trim();
  const rateBps = STATE_TAX_RATES[code];
  if (rateBps == null || rateBps <= 0) {
    return { stateTaxCents: 0, stateRateBps: 0 };
  }
  const stateTaxCents = Math.round((annualIncomeCents * rateBps) / BPS_SCALE);
  return { stateTaxCents, stateRateBps: rateBps };
}

function buildUnreachableProjection(base, reason) {
  return {
    ...base,
    status: "unreachable",
    reason,
    projectedYearsToFire: null,
    projectedFireDate: null,
  };
}

/**
 * @param {{
 *   financialConfig?: Partial<import("../types/index.js").CatalystCashConfig>,
 *   renewals?: import("../types/index.js").Renewal[],
 *   cards?: import("../types/index.js").Card[],
 *   portfolioMarketValue?: number,
 *   monthlyIncomeChange?: number,
 *   monthlyExpenseChange?: number,
 *   asOfDate?: string,
 * }} [options]
 */
export function computeFireProjection({
  financialConfig = {},
  renewals = [],
  cards = [],
  portfolioMarketValue = 0,
  monthlyIncomeChange = 0,
  monthlyExpenseChange = 0,
  asOfDate = localIsoDate(),
} = {}) {
  const baselineAnnualIncomeCents = annualIncomeFromConfigCents(financialConfig);
  const baselineAnnualExpensesCents = annualExpensesFromInputsCents(financialConfig, renewals, cards);
  const annualIncomeCents = Math.max(
    0,
    baselineAnnualIncomeCents + (Math.trunc(toCents(monthlyIncomeChange || 0)) * 12)
  );
  const annualExpensesCents = Math.max(
    0,
    baselineAnnualExpensesCents + (Math.trunc(toCents(monthlyExpenseChange || 0)) * 12)
  );
  const currentPortfolioCents = currentPortfolioFromInputsCents(financialConfig, portfolioMarketValue);

  // Catalyst income inputs are explicitly net take-home amounts. Taxing them
  // again here materially understates savings and lengthens the projection.
  const annualSavingsCents = annualIncomeCents - annualExpensesCents;

  const swrBps = Math.min(1000, Math.max(100,
    pctToBps(financialConfig?.fireSafeWithdrawalPct, DEFAULT_SWR_BPS)
  ));
  const expectedReturnBps = Math.min(10000, Math.max(-9900, pctToBps(
    financialConfig?.fireExpectedReturnPct ?? financialConfig?.arbitrageTargetAPR,
    DEFAULT_EXPECTED_RETURN_BPS,
    { allowZero: true }
  )));
  const inflationBps = Math.min(10000, Math.max(-9900,
    pctToBps(financialConfig?.fireInflationPct, DEFAULT_INFLATION_BPS, { allowZero: true })
  ));

  const targetPortfolioCents = Math.ceil((annualExpensesCents * BPS_SCALE) / swrBps);
  const base = {
    status: "ok",
    reason: null,
    incomeBasis: "take-home",
    annualIncomeGross: fromCents(annualIncomeCents),
    annualIncome: fromCents(annualIncomeCents),
    annualTax: 0,
    effectiveTaxRatePct: 0,
    baselineAnnualIncome: fromCents(baselineAnnualIncomeCents),
    baselineAnnualExpenses: fromCents(baselineAnnualExpensesCents),
    annualExpenses: fromCents(annualExpensesCents),
    annualSavings: fromCents(annualSavingsCents),
    savingsRatePct:
      annualIncomeCents > 0 ? safeNumber((annualSavingsCents / annualIncomeCents) * 100, null) : null,
    currentPortfolio: fromCents(currentPortfolioCents),
    targetPortfolio: fromCents(targetPortfolioCents),
    safeWithdrawalPct: fromBps(swrBps),
    expectedReturnPct: fromBps(expectedReturnBps),
    inflationPct: fromBps(inflationBps),
    realReturnPct: null,
    projectedYearsToFire: null,
    projectedFireDate: null,
  };

  if (targetPortfolioCents <= 0) {
    return {
      ...base,
      projectedYearsToFire: 0,
      projectedFireDate: asOfDate,
    };
  }

  if (currentPortfolioCents >= targetPortfolioCents) {
    return {
      ...base,
      projectedYearsToFire: 0,
      projectedFireDate: asOfDate,
    };
  }

  // Real return r = ((1+nominal)/(1+inflation)) - 1, represented in bps.
  const realFactorScaled = ((BPS_SCALE + expectedReturnBps) * BPS_SCALE) / (BPS_SCALE + inflationBps);
  const realReturnBps = Math.round(realFactorScaled - BPS_SCALE);
  const nominalAnnualReturn = expectedReturnBps / BPS_SCALE;
  const annualInflation = inflationBps / BPS_SCALE;
  const monthlyRealReturn = Math.pow((1 + nominalAnnualReturn) / (1 + annualInflation), 1 / 12) - 1;
  const monthlySavings = annualSavingsCents / 1200;
  let projectedPortfolio = currentPortfolioCents / 100;
  const targetPortfolio = targetPortfolioCents / 100;

  base.realReturnPct = fromBps(realReturnBps);
  base.stateTaxPct = 0;
  base.stateTaxAnnual = 0;
  base.stateCode = null;

  if (annualIncomeCents <= 0 && annualSavingsCents <= 0) {
    return buildUnreachableProjection(base, "zero-income-negative-savings");
  }
  if (annualSavingsCents <= 0 && realReturnBps <= 0) {
    return buildUnreachableProjection(base, "negative-savings-and-nonpositive-real-return");
  }
  if (projectedPortfolio <= 0 && monthlySavings <= 0) {
    return buildUnreachableProjection(base, "no-capital-base");
  }
  if (!Number.isFinite(monthlyRealReturn) || monthlyRealReturn <= -1) {
    return buildUnreachableProjection(base, "unstable-projection");
  }

  let months = 0;
  const maxMonths = 150 * 12;
  while (months < maxMonths && projectedPortfolio < targetPortfolio) {
    projectedPortfolio = Math.max(0, projectedPortfolio * (1 + monthlyRealReturn) + monthlySavings);
    months += 1;
    if (projectedPortfolio <= 0 && monthlySavings <= 0) {
      return buildUnreachableProjection(base, "portfolio-depleted");
    }
  }
  if (projectedPortfolio < targetPortfolio) {
    return buildUnreachableProjection(base, "projection-exceeds-150-years");
  }

  const years = sanitizeYears(months / 12);
  if (years == null) return buildUnreachableProjection(base, "unstable-projection");
  const asOf = new Date(`${asOfDate}T00:00:00Z`);
  const fireDate = addMonths(asOf, months);

  return {
    ...base,
    projectedYearsToFire: years,
    projectedFireDate: toIsoDate(fireDate),
  };
}
