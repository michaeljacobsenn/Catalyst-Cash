import type { CatalystCashConfig, SavingsGoal } from "../../../types/index.js";
import { parseCreditScoreInput, parseMoneyInput, type PreviewFinancialConfigInput } from "./state.js";

export function buildWizardSavePayload(
  input: PreviewFinancialConfigInput,
  existing: Partial<CatalystCashConfig> & Record<string, unknown>
): Partial<CatalystCashConfig> {
  const { income, spending, profile } = input;
  const creditScore = parseCreditScoreInput(input.creditScore);
  const existingCreditScore = parseCreditScoreInput(String(existing.creditScore ?? ""));
  const creditScoreChanged = creditScore !== null && creditScore !== existingCreditScore;
  return {
    preferredName: String(income.preferredName || existing.preferredName || "").trim(),
    payFrequency: income.payFrequency,
    payday: income.payday,
    incomeType: income.incomeType || "salary",
    hourlyRateNet: parseMoneyInput(income.hourlyRateNet, existing.hourlyRateNet),
    typicalHours: parseMoneyInput(income.typicalHours, existing.typicalHours),
    averagePaycheck: parseMoneyInput(income.averagePaycheck, existing.averagePaycheck),
    commissionBasePaycheck: parseMoneyInput(income.commissionBasePaycheck, existing.commissionBasePaycheck),
    paycheckStandard: parseMoneyInput(income.paycheckStandard, existing.paycheckStandard),
    paycheckFirstOfMonth: parseMoneyInput(income.paycheckFirstOfMonth, existing.paycheckFirstOfMonth),
    differentPaycheckOrdinal: parseInt(income.differentPaycheckOrdinal, 10) || Number(existing.differentPaycheckOrdinal) || 1,
    paycheckDepositAccount: income.paycheckDepositAccount || existing.paycheckDepositAccount || "checking",
    isContractor: income.isContractor,
    taxBracketPercent: parseMoneyInput(income.taxBracketPercent, existing.taxBracketPercent),
    currencyCode: income.currencyCode || existing.currencyCode || "USD",
    stateCode: income.stateCode || existing.stateCode || "",
    birthYear: income.birthYear ? Number(income.birthYear) : (existing.birthYear ?? null),
    ...((income.dependents || existing.dependents != null)
      ? { dependents: income.dependents ? parseInt(income.dependents, 10) || 0 : existing.dependents }
      : {}),
    ...((income.filingStatus || existing.filingStatus)
      ? { filingStatus: income.filingStatus || existing.filingStatus }
      : {}),
    housingType: income.housingType || existing.housingType || "",
    monthlyRent: parseMoneyInput(income.monthlyRent, existing.monthlyRent),
    mortgagePayment: parseMoneyInput(income.mortgagePayment, existing.mortgagePayment),
    ...((profile ?? existing.onboardingProfile) ? { onboardingProfile: profile ?? existing.onboardingProfile } : {}),
    nonCardDebts: input.nonCardDebts,
    savingsGoals: input.savingsGoal
      ? [input.savingsGoal, ...((existing.savingsGoals as SavingsGoal[] | undefined) || []).slice(1)]
      : ((existing.savingsGoals as SavingsGoal[] | undefined) || []),
    incomeSources: input.incomeSources,
    bigTicketItems: input.bigTicketItems,
    creditScore: creditScore ?? (existing.creditScore as number | null | undefined) ?? null,
    creditScoreDate: creditScoreChanged ? new Date().toISOString().slice(0, 10) : String(existing.creditScoreDate || ""),
    weeklySpendAllowance: parseMoneyInput(spending.weeklySpendAllowance, existing.weeklySpendAllowance),
    emergencyFloor: parseMoneyInput(spending.emergencyFloor, existing.emergencyFloor),
    defaultAPR: parseMoneyInput(spending.defaultAPR, existing.defaultAPR || 24.99),
    trackRothContributions: spending.trackRothContributions,
    rothAnnualLimit: parseMoneyInput(spending.rothAnnualLimit, existing.rothAnnualLimit),
    track401k: spending.track401k,
    k401AnnualLimit: parseMoneyInput(spending.k401AnnualLimit, existing.k401AnnualLimit),
    k401EmployerMatchPct: parseMoneyInput(spending.k401EmployerMatchPct, existing.k401EmployerMatchPct),
    k401EmployerMatchLimit: parseMoneyInput(spending.k401EmployerMatchLimit, existing.k401EmployerMatchLimit),
    trackHSA: spending.trackHSA,
    trackCrypto: spending.trackCrypto !== false,
  };
}
