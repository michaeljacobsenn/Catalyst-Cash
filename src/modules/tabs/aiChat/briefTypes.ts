import type { AskAiDataUse, MoneyFeeling, UserIntentId } from "../../../types/index.js";
import type { CardRetentionReview } from "../../cardRetentionReview.js";
import type { CardEarnProfile } from "./cardBrief.js";

export interface CompactAuditHistoryEntry {
  date: string;
  ts: string;
  isTest: boolean;
  parsed: {
    netWorth: string | number | null;
    healthScore: { score: number | null; grade: string | null } | null;
  };
  outcomes: Array<{
    action: string;
    amount: number | null;
    status: string;
    reason: string | null;
    expectedImpact: string | null;
    observedResult: string | null;
    updatedAt: string | null;
  }>;
}

export interface CompactFinancialBrief {
  generatedAt: string;
  snapshotDate: string | null;
  currencyCode: string;
  compactState: Record<string, unknown> | null;
  profile: {
    preferredName: string;
    birthYear: number | null;
    age: number | null;
    payFrequency: string;
    incomeType: string;
    housingType: string;
    stateCode: string;
    intents: UserIntentId[];
    primaryIntent: UserIntentId | null;
    moneyFeeling: MoneyFeeling | null;
  };
  income: {
    cycleNet: number | null;
    estimatedMonthly: number | null;
    sources: Array<{
      name: string;
      amount: number | null;
      frequency: string;
      type: string;
      nextDate: string | null;
    }>;
  };
  snapshot: {
    status: string;
    mode: string;
    healthScore: number | null;
    netWorth: number | null;
  };
  cash: {
    checking: number | null;
    vault: number | null;
    pending: number | null;
    available: number | null;
    emergencyFloor: number | null;
    weeklySpendAllowance: number | null;
  };
  credit: {
    creditScore: number | null;
    creditUtilization: number | null;
    totalCardDebt: number | null;
    totalCardLimit: number | null;
    overallUtilization: number | null;
    linkedCardCount: number;
    largestCardLimit: number | null;
    hasEstablishedRevolvingCredit: boolean;
  };
  debt: {
    totalNonCardDebt: number | null;
    totalDebt: number | null;
    nonCardDebts: Array<{
      name: string;
      balance: number | null;
      apr: number | null;
      minPayment: number | null;
      dueDay: number | null;
      type: string;
      nextPaymentDueDate: string | null;
      repaymentPlan: string | null;
      loanStatus: string | null;
      expectedPayoffDate: string | null;
      outstandingInterest: number | null;
      observedAt: string | null;
      reconnectRequired: boolean;
    }>;
  };
  cards: Array<{
    id: string;
    name: string;
    canonicalProductName: string | null;
    institution: string;
    balance: number | null;
    limit: number | null;
    utilization: number | null;
    apr: number | null;
    hasPromoApr: boolean;
    promoApr: number | null;
    promoAprExp: string | null;
    promoAprDaysAway: number | null;
    promoMonthlyPayoffNeeded: number | null;
    minPayment: number | null;
    annualFee: number | null;
    annualFeeSource: "user_confirmed" | "record_bound" | null;
    annualFeeCurrencyCode: string | null;
    annualFeeDue: string | null;
    annualFeeWaived: boolean;
    annualFeeDaysAway: number | null;
    ownedSince: string | null;
    ownedSinceEstimated: boolean;
    accountAgeMonths: number | null;
    isOldestAccount: boolean;
    cardType: string;
    statementCloseDay: number | null;
    paymentDueDay: number | null;
    last4: string | null;
    plaidLinked: boolean;
    reconnectRequired: boolean;
    balanceObservedAt: string | null;
    spend90Days: number | null;
    transactionCount90Days: number | null;
    lastUsedDate: string | null;
    daysSinceLastUse: number | null;
    earn: CardEarnProfile | null;
    benefitCredits: {
      totalValue: number;
      usedValue: number;
      remainingValue: number;
      items: Array<{ name: string; amount: number; usedAmount: number; cadence: string }>;
    } | null;
  }>;
  rewardsComparison: {
    comparisonEligible: boolean;
    walletCardNames: string[];
    eligibleCardCount: number;
    walletCardCount: number;
    globalEligibleRecordCount: number;
    globalRecordCount: number;
  };
  portfolio: {
    totalTrackedInvestments: number | null;
    manualHoldingCount: number;
    plaidInvestmentCount: number;
    unpricedHoldingCount: number;
    unpricedInvestmentSourceCount: number;
    savingsGoals: Array<{
      name: string;
      currentAmount: number | null;
      targetAmount: number | null;
      targetDate: string;
      remainingAmount: number | null;
      earmarked: true;
    }>;
    otherAssets: Array<{ name: string; value: number | null; liquid: boolean }>;
    buckets: Array<{
      bucket: string;
      balance: number | null;
      sourceCount: number;
      unpricedSourceCount: number;
      sourceTypes: string[];
    }>;
    holdings: Array<{
      bucket: string;
      symbol: string;
      shares: number | null;
      value: number | null;
      valuationSource: string | null;
    }>;
  };
  budget: {
    monthlyTarget: number | null;
    categoryCount: number;
    categories: Array<{
      name: string;
      group: string;
      monthlyTarget: number | null;
      actual: number | null;
      remaining: number | null;
    }>;
  };
  renewals: {
    monthlyEstimate: number;
    items: Array<{
      name: string;
      amount: number;
      interval: number;
      intervalUnit: string;
      monthlyAmount: number;
      nextDue: string | null;
      chargedTo: string | null;
      category: string | null;
      status?: string;
      originalRenewalDate?: string | null;
      nextActiveRenewalDate?: string | null;
      isCardAF?: boolean;
      annualFeeSource?: "user_confirmed" | "record_bound" | null;
      currencyCode?: string | null;
    }>;
    stacks?: Array<{
      parentMerchant: string;
      parentName: string;
      total: number;
      childCount: number;
      flags: string[];
      children: Array<{
        name: string;
        amount: number;
        nextDue: string | null;
        status?: string;
        reviewRequired?: boolean;
      }>;
    }>;
  };
  detectedSubscriptions: {
    count: number;
    items: Array<{
      id?: string;
      name: string;
      merchantKey?: string;
      cadence: string;
      evidenceLevel?: string;
      confidence?: string;
      category?: string;
      broadCategory?: string;
      amountBucketLabel?: string;
      cycleAmountCents: number;
      monthlyAmountCents: number;
      annualAmountCents: number;
    }>;
  };
  ledger: {
    fetchedAt: string | null;
    retainedCount: number;
    dateRange: { from: string | null; to: string | null };
    totalSpent: number;
    totalReceived: number;
    totalRefunded: number;
    totalTransfers: number;
    excludedCount: number;
    invalidAmountCount: number;
    categoryTotals: Array<{
      category: string;
      spent: number;
      received: number;
      count: number;
    }>;
    recent: Array<{
      date: string;
      description: string;
      category: string;
      amount: number;
      isCredit: boolean;
      account: string;
      pending: boolean;
      semantic: "spend" | "income" | "refund" | "transfer" | "payment" | "pending";
      includedInTotals: boolean;
    }>;
  };
  bankAccounts: Array<{
    id: string;
    name: string;
    bank: string;
    accountType: string;
    balance: number | null;
    currentBalance: number | null;
    availableBalance: number | null;
    balanceKind: "available" | "current" | "manual" | "unknown";
    observedAt: string | null;
    apy: number | null;
    plaidLinked: boolean;
    reconnectRequired: boolean;
  }>;
  planning: {
    tax: {
      isContractor: boolean;
      withholdingRate: number | null;
      quarterlyEstimate: number | null;
      filingStatus: string | null;
      dependents: number | null;
      stateCode: string;
    };
    retirement: {
      k401AnnualLimit: number | null;
      k401ContributedYtd: number | null;
      employerMatchPct: number | null;
      employerMatchLimit: number | null;
      vestingPct: number | null;
      rothAnnualLimit: number | null;
      rothContributedYtd: number | null;
      hsaEligible: boolean | null;
      hsaCoverageType: string | null;
      hsaAnnualLimit: number | null;
      hsaContributedYtd: number | null;
      hsaPolicySource: string;
      hsaNeedsJurisdictionConfirmation: boolean;
      policyStatus: string;
    };
    protection: {
      insuranceDeductibles: Array<{ name: string; amount: number }>;
      bigTicketItems: Array<{ name: string; cost: number; targetDate: string | null }>;
      monthlyHousingCost: number | null;
    };
    policy: {
      status: string;
      jurisdiction: string;
      jurisdictionConfirmed: boolean;
      taxYear: number | null;
      verifiedAt: string | null;
      hsa: Record<string, unknown> | null;
      retirement: Record<string, unknown> | null;
    };
  };
  dataUse?: AskAiDataUse;
  decisionSnapshot?: Record<string, unknown>;
  scenarios?: Record<string, unknown>;
  nearTerm: {
    totalDue14Days: number;
    byFundingSource: Array<{
      label: string;
      total: number;
      itemCount: number;
      nextDue: string | null;
    }>;
    items: Array<{
      name: string;
      amount: number;
      nextDue: string | null;
      chargedTo: string | null;
      chargedToType: string | null;
      isCardAF?: boolean;
      annualFeeSource?: "user_confirmed" | "record_bound" | null;
      currencyCode?: string | null;
    }>;
  };
  trends: Array<{
    date: string;
    score: number | null;
    status: string;
    checking: number | null;
    vault: number | null;
    totalDebt: number | null;
  }>;
  auditHistory: CompactAuditHistoryEntry[];
  /** Deterministic retention screening; the model must preserve its evidence limits. */
  cardReview: CardRetentionReview | null;
}
