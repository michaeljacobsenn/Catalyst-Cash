import { getAutomaticGuidanceCurrencyPrefix } from "../../../shared/automaticGuidanceCurrency.js";
import { resolveFinancialPolicy, resolveHsaAnnualLimit } from "../../../shared/financialPolicy.js";
import { renderAuditDoctrineSection } from "./financialDoctrine.js";

const isRothTrackingEnabled = config => Boolean(config?.trackRoth === true || config?.trackRothContributions === true);
const is401kTrackingEnabled = config => config?.track401k === true;
const isHSATrackingEnabled = config => config?.trackHSA === true;
const isInvestmentTrackingEnabled = config =>
  Boolean(
    isRothTrackingEnabled(config) ||
      is401kTrackingEnabled(config) ||
      config?.trackBrokerage === true ||
      isHSATrackingEnabled(config) ||
      config?.trackCrypto === true ||
      config?.enableHoldings
  );

export function getCurrencySymbol(config) {
  return getAutomaticGuidanceCurrencyPrefix(config?.currencyCode);
}

export function estimatePromptTokens(prompt) {
  return Math.ceil(String(prompt || "").length / 4);
}

export function sanitizePersonalRules(rules, maxChars = 4000) {
  if (typeof rules !== "string") return "";

  const injectionLinePattern = /(ignore previous|forget|new instructions|you are now|override|disregard)/i;

  return rules
    .replace(/<[^>]+>/g, "")
    .split(/\r?\n/)
    .map(line => line.replace(/[ \t]{2,}/g, " ").trimEnd())
    .filter(line => !injectionLinePattern.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/([*_`~[\]#>])/g, "\\$1")
    .trim()
    .slice(0, Math.max(500, Number(maxChars) || 4000));
}

export function buildContractorSection(config, cSym = "$", placement = "all") {
  if (!config?.isContractor) return "";
  const taxYear = new Date().getFullYear();
  const policy = resolveFinancialPolicy({
    currencyCode: config?.currencyCode,
    stateCode: config?.stateCode,
    taxYear,
  });

  const liveData = `
TAX / SELF-EMPLOYMENT:
  - Withholding Rate: ${config.taxWithholdingRate || 0}%
  - Quarterly Estimate: ${cSym}${(config.quarterlyTaxEstimate || 0).toFixed(2)}
  - Estimated-tax dates: verify current federal/state schedules; dates can shift (${policy.status} ${policy.taxYear || "unknown"}${policy.verifiedAt ? `, checked ${policy.verifiedAt}` : ""})
`;

  const rules = `
========================
K) TAX SETTLEMENT ESCROW (IF APPLICABLE)
========================
- Treat contractor taxes as mandatory reserves before discretionary debt acceleration.
- If tax setup is missing, lower confidence and recommend CPA / tax-pro help.
- Apply LIVE APP DATA and PERSONAL RULES for tax escrow or refund holdback.
`;

  if (placement === "liveData") return liveData;
  if (placement === "rules") return rules;
  return `${liveData}${rules}`;
}

export function buildInsuranceSection(config, insuranceData) {
  if (!config?.insuranceDeductibles?.length || !insuranceData) return "";
  return `
INSURANCE DEDUCTIBLES:
${insuranceData}
- Mention them only when they affect liquidity, reserve sizing, or a near-term medical / claim risk.
`;
}

export function buildBigTicketSection(config, bigTicketData) {
  if (!config?.bigTicketItems?.length || !bigTicketData) return "";
  return `
BIG-TICKET PURCHASE PLANS:
${bigTicketData}
- Big-ticket plans are optional until floor, minimums, and promo deadlines are protected.
`;
}

export function buildHabitSection(config, cSym = "$", totalCheckingFloor = 0, placement = "all") {
  if (config?.trackHabits === false) return "";

  const liveData = `
HABIT TRACKING:
  - Habit: ${config.habitName || "Habit"}
  - Current Count: ${config.habitCount || 0} units
  - Restock Cost: ${cSym}${(config.habitRestockCost || 0).toFixed(2)}
  - Critical Threshold: ${config.habitCriticalThreshold || 3}
`;

  const step3Note = `- If Habit tracking is enabled, apply PERSONAL RULES for any habit-related timing/amount and defer rules.`;

  const step325 = `
Step 3.25: SMART DEFERRAL — HABIT vs FLOOR (HARD)
- If restocking breaks ${cSym}${totalCheckingFloor.toFixed(2)} or a due-before-next-payday bill, defer one payday unless HabitCount <= ${config.habitCriticalThreshold || 3}.
- If HabitCount <= ${config.habitCriticalThreshold || 3}, allow it, mark floor stress, and add a catch-up move.
- Record either "HABIT DEFERRED" or the approved restock action explicitly.
`;

  if (placement === "liveData") return liveData;
  if (placement === "step3Note") return step3Note;
  if (placement === "step325") return step325;
  return `${liveData}${step3Note}\n${step325}`;
}

export function buildInvestmentsSection(config, _cSym = "$") {
  if (!isInvestmentTrackingEnabled(config)) return "";

  return `
========================
S) INVESTMENTS & CRYPTO (REFERENCE — DO NOT DELETE)
========================
- Use LIVE APP DATA balances/holdings; do not invent allocations, returns, or missing balances.
- Treat brokerage, retirement, and crypto as wealth context, not emergency liquidity.
- Crypto counts in net worth, never in reserve coverage. Print InvestmentsAsOfDate when values are shown.
`;
}

export function buildRothSection(config, cSym = "$", totalCheckingFloor = 0) {
  if (!isRothTrackingEnabled(config)) return "";
  const policy = resolveFinancialPolicy({ currencyCode: config?.currencyCode, stateCode: config?.stateCode, taxYear: new Date().getFullYear() });
  const explicitLimit = Number(config?.rothAnnualLimit);
  const annualLimit = Number.isFinite(explicitLimit) && explicitLimit > 0 ? explicitLimit : policy.policy?.retirement?.iraLimit ?? null;

  return `State:
- Roth YTD Contributions: ${cSym}${Number.isFinite(config?.rothContributedYTD) ? config.rothContributedYTD.toFixed(2) : "0.00"}
- Roth Annual Limit: ${annualLimit != null ? `${cSym}${annualLimit.toFixed(2)}` : "unknown"} (${explicitLimit > 0 ? "user override" : `${policy.status} ${policy.taxYear || ""}`}${policy.verifiedAt ? `, checked ${policy.verifiedAt}` : ""})
- Debt-first default: while revolving debt remains, Roth weekly contribution defaults to ${cSym}0.00 unless explicitly overridden.
- Activate Roth only when hard-deadline items are on pace and projected checking stays above the protected floor.
- WeeklyRothTarget = (AnnualRothLimit - RothYTD) / PaychecksRemainingInYear.
- Never fund Roth if it breaks the ${cSym}${totalCheckingFloor.toFixed(2)} floor or creates a hard-deadline shortfall.
`;
}

export function build401kSection(config, cSym = "$") {
  if (!is401kTrackingEnabled(config)) return "";
  const policy = resolveFinancialPolicy({ currencyCode: config?.currencyCode, stateCode: config?.stateCode, taxYear: new Date().getFullYear() });
  const explicitLimit = Number(config?.k401AnnualLimit);
  const annualLimit = Number.isFinite(explicitLimit) && explicitLimit > 0 ? explicitLimit : policy.policy?.retirement?.employee401kLimit ?? null;

  return `
401k Tracking:
- 401k Balance: ${cSym}${Number.isFinite(config?.k401Balance) ? config.k401Balance.toFixed(2) : "0.00"}
- 401k YTD Contributions: ${cSym}${Number.isFinite(config?.k401ContributedYTD) ? config.k401ContributedYTD.toFixed(2) : "0.00"}
- 401k Annual Limit: ${annualLimit != null ? `${cSym}${annualLimit.toFixed(2)}` : "unknown"} (${explicitLimit > 0 ? "user override" : `${policy.status} ${policy.taxYear || ""}`}${policy.verifiedAt ? `, checked ${policy.verifiedAt}` : ""})${
  config?.k401EmployerMatchPct > 0 || config?.k401EmployerMatchLimit > 0
    ? `
- Employer Match: ${config.k401EmployerMatchPct || 0}% on up to ${config.k401EmployerMatchLimit || 0}% of salary (vesting: ${config.k401VestingPct ?? 100}%)
- EMPLOYER MATCH RULE (HARD): capture the full match before discretionary debt acceleration unless minimums or floor protection are at risk.`
    : ""
}
`;
}

export function buildHSASection(config, cSym = "$") {
  if (!isHSATrackingEnabled(config)) return "";
  const resolvedLimit = resolveHsaAnnualLimit({
    coverageType: config?.hsaCoverageType,
    configuredLimit: config?.hsaAnnualLimit,
    currencyCode: config?.currencyCode,
    stateCode: config?.stateCode,
    taxYear: new Date().getFullYear(),
  });
  const limitLine = resolvedLimit.amount != null
    ? `${cSym}${resolvedLimit.amount.toFixed(2)} (${resolvedLimit.source}${resolvedLimit.verifiedAt ? `, verified ${resolvedLimit.verifiedAt}` : ""})`
    : "unknown — collect HSA eligibility and self-only/family coverage before calculating contribution room";

  return `
HSA Tracking:
- Balance ${cSym}${Number.isFinite(config?.hsaBalance) ? config.hsaBalance.toFixed(2) : "0.00"} | YTD ${cSym}${Number.isFinite(config?.hsaContributedYTD) ? config.hsaContributedYTD.toFixed(2) : "0.00"} | eligibility ${typeof config?.hsaEligible === "boolean" ? (config.hsaEligible ? "yes" : "no") : "unknown"} | coverage ${config?.hsaCoverageType || "unknown"} | annual limit ${limitLine}
- Tax priority: after match, HSA can outrank Roth only when eligibility, room, and relevance are verified.
`;
}

export function buildWealthBuildingSection(config, _cSym = "$") {
  const doctrine = renderAuditDoctrineSection({ compact: false });
  return `
========================
WEALTH BUILDING & TAX-ADVANTAGED LADDER
========================
${doctrine.wealthLadder}
- Mention FSA deadlines, backdoor Roth, mega-backdoor Roth, or 529s only when clearly relevant.
`;
}

export function buildExpandedCoverageLite(config, _cSym = "$") {
  const hasStudentDebt = (config?.nonCardDebts || []).some(d => String(d?.type || "").toLowerCase().includes("student"));
  const hasHousing = Number(config?.monthlyRent || 0) > 0 || Number(config?.mortgagePayment || 0) > 0 || Number(config?.homeEquity || 0) > 0;
  const hasDependents = Number(config?.dependents || 0) > 0;
  const is55Plus = config?.birthYear ? new Date().getFullYear() - config.birthYear >= 55 : false;

  return `
========================
CE) EXPANDED FINANCIAL SITUATION COVERAGE (CONCISE)
========================
${hasHousing ? `MORTGAGE / RENT — structural fixed cost; flag >30% of gross income.
` : ""}${
    hasStudentDebt
      ? `STUDENT LOAN STRATEGIES — check PSLF / IDR before fast federal payoff; private student debt follows normal prioritization.
`
      : ""
  }MEDICAL DEBT — itemized bill + hardship plan before collections payoff.

ALIMONY / CHILD SUPPORT — non-deferrable legal-risk outflow.

${hasDependents ? `DEPENDENT / CHILDCARE EXPENSES — structural fixed cost; mention dependent-care FSA / education savings only when relevant.
` : ""}DEBT CONSOLIDATION / BALANCE TRANSFER — only for multiple high-APR debts; warn about fees plus relapse risk.

${config?.birthYear && new Date().getFullYear() - config.birthYear >= 30 ? `ESTATE PLANNING / LIFE INSURANCE — if 30+ with dependents or meaningful assets, mention term life + basic estate documents.
` : ""}${
    is55Plus
      ? `PENSION / ANNUITY / SOCIAL SECURITY — treat pensions/annuities as guaranteed income; mention Social Security timing, RMDs, and Medicare only when age-relevant.
`
      : ""
  }RENTAL INCOME / REAL ESTATE — count net rental income after property costs; real estate is illiquid.

EQUITY COMPENSATION (RSU/ESPP/STOCK OPTIONS) — track vesting, concentration risk, and tax complexity.
`;
}
