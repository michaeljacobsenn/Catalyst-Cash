import type { AuditFormData, BankAccount, Card, CatalystCashConfig, Renewal } from "../../types/index.js";

import { buildDecisionSnapshot } from "../../../shared/decisionSnapshot.js";
import { resolveFinancialPolicy, resolveHsaAnnualLimit } from "../../../shared/financialPolicy.js";
import { buildDeterministicScenarioPacket } from "../../../shared/financialScenarios.js";

interface AuditStrategyContext {
  operationalSurplus?: number;
  timeCriticalAmount?: number;
  totalCheckingFloor?: number;
}

interface AuditDecisionContextInput {
  formData: AuditFormData;
  financialConfig: CatalystCashConfig;
  cards: Card[];
  bankAccounts: BankAccount[];
  renewals: Renewal[];
  computedStrategy: AuditStrategyContext | null | undefined;
  reconnectConnectionIds?: ReadonlySet<string>;
  generatedAt?: string;
}

function finiteNumber(value: unknown): number | null {
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function roundMoney(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed == null ? null : Math.round(parsed * 100) / 100;
}

function estimatedMonthlyIncome(config: CatalystCashConfig): number | null {
  const frequency = String(config.payFrequency || "bi-weekly");
  const payPeriods = frequency === "weekly" ? 52 / 12 : frequency === "bi-weekly" ? 26 / 12 : frequency === "semi-monthly" ? 2 : 1;
  if (config.incomeType === "hourly") {
    const rate = finiteNumber(config.hourlyRateNet);
    const hours = finiteNumber(config.typicalHours);
    return rate != null && hours != null ? roundMoney(rate * hours * payPeriods) : null;
  }
  const paycheck = finiteNumber(config.incomeType === "variable" ? config.averagePaycheck : config.paycheckStandard);
  return paycheck == null ? null : roundMoney(paycheck * payPeriods);
}

function monthlyRenewalAmount(renewal: Renewal): number {
  const amount = Math.max(0, finiteNumber(renewal.amount) || 0);
  const interval = Math.max(1, finiteNumber(renewal.interval) || 1);
  const unit = String(renewal.intervalUnit || renewal.cadence || "month").toLowerCase();
  if (unit.startsWith("day")) return roundMoney((amount * 365.2425) / interval / 12) ?? 0;
  if (unit.startsWith("week")) return roundMoney((amount * 52) / interval / 12) ?? 0;
  if (unit.startsWith("year") || unit.startsWith("annual")) return roundMoney(amount / interval / 12) ?? 0;
  return roundMoney(amount / interval) ?? 0;
}

function daysUntil(dateText: string | undefined, asOf: string): number | null {
  if (!dateText) return null;
  const date = new Date(String(dateText).slice(0, 10) + "T12:00:00Z");
  const start = new Date(String(asOf).slice(0, 10) + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(start.getTime())) return null;
  return Math.ceil((date.getTime() - start.getTime()) / 86400000);
}

function cardBalance(card: Card, reconnectIds: ReadonlySet<string>): number | null {
  const reconnectRequired = Boolean(
    card._plaidManualFallback ||
    (card._plaidConnectionId && reconnectIds.has(String(card._plaidConnectionId)))
  );
  return roundMoney(!reconnectRequired && card._plaidBalance != null ? card._plaidBalance : card.balance);
}

export function buildAuditDecisionContext({
  formData,
  financialConfig,
  cards,
  bankAccounts,
  renewals,
  computedStrategy,
  reconnectConnectionIds = new Set<string>(),
  generatedAt = new Date().toISOString(),
}: AuditDecisionContextInput) {
  const snapshotDate = String(formData.date || generatedAt.slice(0, 10));
  const currencyCode = String(financialConfig.currencyCode || "USD").toUpperCase();
  const checking = finiteNumber(formData.checking);
  const savings = finiteNumber(formData.savings ?? formData.ally);
  const monthlyBudget = roundMoney(
    (Array.isArray(financialConfig.budgetCategories) ? financialConfig.budgetCategories : [])
      .reduce((sum, category) => sum + Math.max(0, finiteNumber(category?.monthlyTarget) || 0), 0)
  ) ?? 0;
  const recurringMonthly = roundMoney(
    (Array.isArray(renewals) ? renewals : [])
      .filter((renewal) => renewal && renewal.isCancelled !== true && renewal.archivedAt == null)
      .reduce((sum, renewal) => sum + monthlyRenewalAmount(renewal), 0)
  ) ?? 0;
  const policy = resolveFinancialPolicy({
    currencyCode,
    stateCode: financialConfig.stateCode || "",
    taxYear: new Date(snapshotDate + "T12:00:00Z").getUTCFullYear(),
  });
  const hsaCoverageType = financialConfig.hsaCoverageType || null;
  const hsaLimit = resolveHsaAnnualLimit({
    coverageType: hsaCoverageType,
    configuredLimit: financialConfig.hsaAnnualLimit ?? null,
    currencyCode,
    stateCode: financialConfig.stateCode || "",
    taxYear: policy.taxYear || new Date(snapshotDate + "T12:00:00Z").getUTCFullYear(),
  });

  const scenarioBrief = {
    generatedAt,
    snapshotDate,
    currencyCode,
    cash: {
      checking,
      savings,
      pending: finiteNumber(computedStrategy?.timeCriticalAmount),
      available: finiteNumber(computedStrategy?.operationalSurplus),
      emergencyFloor: finiteNumber(computedStrategy?.totalCheckingFloor ?? financialConfig.emergencyFloor),
    },
    income: { estimatedMonthly: estimatedMonthlyIncome(financialConfig) },
    budget: { monthlyTarget: monthlyBudget > 0 ? monthlyBudget : null },
    renewals: { monthlyEstimate: recurringMonthly > 0 ? recurringMonthly : null },
    nearTerm: { totalDue14Days: roundMoney(computedStrategy?.timeCriticalAmount) },
    cards: (Array.isArray(cards) ? cards : []).map((card) => {
      const balance = cardBalance(card, reconnectConnectionIds);
      const promoDays = daysUntil(card.promoAprExp, snapshotDate);
      const promoMonths = promoDays == null || promoDays < 0
        ? null
        : Math.max(1, Math.ceil(promoDays / (365.2425 / 12)));
      return {
        id: card.id,
        name: card.name,
        balance,
        apr: finiteNumber(card.apr),
        minPayment: finiteNumber(card.minPayment),
        hasPromoApr: Boolean(card.hasPromoApr && card.promoAprExp),
        promoApr: finiteNumber(card.promoAprAmount),
        promoAprExp: card.promoAprExp || null,
        promoMonthlyPayoffNeeded: promoMonths == null || balance == null ? null : roundMoney(balance / promoMonths),
      };
    }),
    debt: {
      nonCardDebts: (Array.isArray(financialConfig.nonCardDebts) ? financialConfig.nonCardDebts : []).map((debt) => ({
        id: debt.id || null,
        name: debt.name,
        type: debt.type || "non_card",
        balance: finiteNumber(debt.balance),
        apr: finiteNumber(debt.apr),
        minPayment: finiteNumber(debt.minimum ?? debt.minPayment),
      })),
    },
    planning: {
      retirement: {
        k401AnnualLimit: finiteNumber(financialConfig.k401AnnualLimit ?? policy.policy?.retirement?.employee401kLimit),
        k401ContributedYtd: finiteNumber(financialConfig.k401ContributedYTD),
        rothAnnualLimit: finiteNumber(financialConfig.rothAnnualLimit ?? policy.policy?.retirement?.iraLimit),
        rothContributedYtd: finiteNumber(financialConfig.rothContributedYTD),
        hsaEligible: typeof financialConfig.hsaEligible === "boolean" ? financialConfig.hsaEligible : null,
        hsaAnnualLimit: financialConfig.hsaEligible === true ? hsaLimit.amount : null,
        hsaContributedYtd: finiteNumber(financialConfig.hsaContributedYTD),
        hsaPolicySource: hsaLimit.source,
        hsaNeedsJurisdictionConfirmation: hsaLimit.needsJurisdictionConfirmation === true,
        policyStatus: policy.status,
      },
    },
  };

  const fields: Array<{
    key: string;
    value: unknown;
    unit?: string | null;
    source?: string;
    observedAt?: string | null;
    verifiedAt?: string | null;
    confidence?: string;
    maxAgeDays?: number;
  }> = [
    { key: "cash.checking", value: checking, unit: currencyCode, source: "audit_snapshot", observedAt: snapshotDate },
    { key: "cash.savings", value: savings, unit: currencyCode, source: "audit_snapshot", observedAt: snapshotDate },
    { key: "cash.operationalSurplus", value: computedStrategy?.operationalSurplus ?? null, unit: currencyCode, source: "strategy_engine", observedAt: snapshotDate },
    { key: "policy.taxYear", value: policy.taxYear, source: "policy_catalog", verifiedAt: policy.verifiedAt, confidence: policy.status === "verified" ? "high" : "low" },
    { key: "policy.jurisdiction", value: policy.jurisdiction, source: policy.jurisdictionConfirmed ? "user_profile" : "currency_inference", observedAt: snapshotDate, confidence: policy.jurisdictionConfirmed ? "high" : "low" },
  ];

  for (const card of Array.isArray(cards) ? cards : []) {
    const reconnectRequired = Boolean(
      card._plaidManualFallback ||
      (card._plaidConnectionId && reconnectConnectionIds.has(String(card._plaidConnectionId)))
    );
    fields.push({
      key: "card." + card.id + ".balance",
      value: cardBalance(card, reconnectConnectionIds),
      unit: currencyCode,
      source: reconnectRequired ? "user_reconnect_fallback" : card._plaidAccountId ? "plaid" : "user",
      observedAt: reconnectRequired
        ? card.balanceObservedAt || null
        : card._plaidBalanceObservedAt || card._plaidLastSync || card.balanceObservedAt || null,
      confidence: reconnectRequired ? "low" : "high",
    });
  }

  for (const account of Array.isArray(bankAccounts) ? bankAccounts : []) {
    const reconnectRequired = Boolean(
      account._plaidManualFallback ||
      (account._plaidConnectionId && reconnectConnectionIds.has(String(account._plaidConnectionId)))
    );
    fields.push({
      key: "bank." + account.id + ".balance",
      value: !reconnectRequired && account._plaidAvailable != null
        ? account._plaidAvailable
        : !reconnectRequired && account._plaidBalance != null
          ? account._plaidBalance
          : account.balance,
      unit: currencyCode,
      source: reconnectRequired ? "user_reconnect_fallback" : account._plaidAccountId ? "plaid" : "user",
      observedAt: reconnectRequired
        ? account.balanceObservedAt || null
        : account._plaidBalanceObservedAt || account._plaidLastSync || account.balanceObservedAt || null,
      confidence: reconnectRequired ? "low" : "high",
    });
  }

  return {
    decisionSnapshot: buildDecisionSnapshot({ asOf: generatedAt, currencyCode, fields }),
    deterministicScenarios: buildDeterministicScenarioPacket(scenarioBrief),
  };
}
