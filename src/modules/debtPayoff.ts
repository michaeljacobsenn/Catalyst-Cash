import { cmpString, fromCents, monthlyInterestCents, toBps, toCents } from "./moneyMath.js";

export type PayoffStrategy = "avalanche" | "snowball";

export interface DebtPayoffInput {
  name?: string | null;
  balance?: number | string | null;
  apr?: number | string | null;
  minPayment?: number | string | null;
  minimum?: number | string | null;
  hasPromoApr?: boolean;
  promoAprAmount?: number | string | null;
  promoAprExp?: string | null;
  type?: string | null;
  category?: string | null;
  knownZeroApr?: boolean;
}

export interface DebtPayoffPoint {
  month: number;
  totalDebt: number;
  interest: number;
  principalPaid: number;
}

export interface DebtPayoffDebtResult {
  name: string;
  months: number | null;
  interestPaid: number;
  paidOffDate: string | null;
}

export interface DebtPayoffOptions {
  strategy?: PayoffStrategy;
  extraMonthlyPayment?: number | string | null;
  startDate?: string | null;
  defaultApr?: number | string | null;
  maxMonths?: number;
}

export interface DebtPayoffResult {
  strategy: PayoffStrategy;
  months: number | null;
  totalInterest: number;
  debtFreeDate: string | null;
  startingBalance: number;
  minimumPaymentTotal: number;
  paymentBudget: number;
  estimatedMinimumCount: number;
  aprFallbackCount: number;
  promoDebtCount: number;
  incompletePromoCount: number;
  initialMonthlyInterest: number;
  planningMonthlyInterest: number;
  minimumExtraToProgress: number;
  isPayoffPossible: boolean;
  timeline: DebtPayoffPoint[];
  perDebt: DebtPayoffDebtResult[];
}

interface WorkingDebt {
  name: string;
  balanceCents: number;
  standardAprBps: number;
  currentAprBps: number;
  promoAprBps: number;
  promoEndsAt: Date | null;
  hasPromoApr: boolean;
  incompletePromo: boolean;
  minimumCents: number;
  estimatedMinimum: boolean;
  estimatedApr: boolean;
  interestPaidCents: number;
  paidOffMonth: number | null;
}

const MINIMUM_PAYMENT_FLOOR_CENTS = 4000;
const DEFAULT_MAX_MONTHS = 600;
const MAX_SIMULATED_BALANCE_CENTS = 100_000_000_000;

function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) ? date : null;
}

function normalizeStartDate(value: string | null | undefined): Date {
  return parseIsoDate(value) || new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
}

function addUtcMonths(date: Date, months: number): Date {
  const targetMonth = date.getUTCMonth() + months;
  const targetYear = date.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(targetYear, normalizedMonth, Math.min(date.getUTCDate(), lastDay)));
}

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function estimateMinimumCents(balanceCents: number, aprBps: number): number {
  const interestCents = monthlyInterestCents(balanceCents, aprBps);
  const onePercentPlusInterestCents = Math.ceil(balanceCents / 100) + interestCents;
  const twoPercentOfBalanceCents = Math.ceil(balanceCents * 0.02);
  const estimatedCents = Math.max(
    MINIMUM_PAYMENT_FLOOR_CENTS,
    onePercentPlusInterestCents,
    twoPercentOfBalanceCents
  );
  return Math.min(balanceCents + interestCents, estimatedCents);
}

function hasExplicitZeroApr(debt: DebtPayoffInput): boolean {
  if (debt.knownZeroApr) return true;
  const debtType = String(debt.type || debt.category || "").trim().toLowerCase();
  const isCollection = debtType === "collection" || debtType === "collections";
  const hasAprValue = debt.apr !== null && debt.apr !== undefined && String(debt.apr).trim() !== "";
  return isCollection && hasAprValue && Number(debt.apr) === 0;
}

function effectiveAprBps(debt: WorkingDebt, cycleDate: Date): number {
  if (debt.promoEndsAt && cycleDate.getTime() < debt.promoEndsAt.getTime()) {
    return debt.promoAprBps;
  }
  return debt.standardAprBps;
}

function sortForStrategy(strategy: PayoffStrategy, debts: WorkingDebt[]): WorkingDebt[] {
  return [...debts].sort((a, b) => {
    if (strategy === "snowball") {
      if (a.balanceCents !== b.balanceCents) return a.balanceCents - b.balanceCents;
      if (a.currentAprBps !== b.currentAprBps) return b.currentAprBps - a.currentAprBps;
    } else {
      if (a.currentAprBps !== b.currentAprBps) return b.currentAprBps - a.currentAprBps;
      if (a.balanceCents !== b.balanceCents) return a.balanceCents - b.balanceCents;
    }
    if (a.minimumCents !== b.minimumCents) return b.minimumCents - a.minimumCents;
    return cmpString(a.name, b.name);
  });
}

function emptyResult(strategy: PayoffStrategy): DebtPayoffResult {
  return {
    strategy,
    months: 0,
    totalInterest: 0,
    debtFreeDate: null,
    startingBalance: 0,
    minimumPaymentTotal: 0,
    paymentBudget: 0,
    estimatedMinimumCount: 0,
    aprFallbackCount: 0,
    promoDebtCount: 0,
    incompletePromoCount: 0,
    initialMonthlyInterest: 0,
    planningMonthlyInterest: 0,
    minimumExtraToProgress: 0,
    isPayoffPossible: true,
    timeline: [],
    perDebt: [],
  };
}

export function simulateDebtPayoff(
  debts: DebtPayoffInput[] = [],
  options: DebtPayoffOptions = {}
): DebtPayoffResult {
  const strategy: PayoffStrategy = options.strategy === "snowball" ? "snowball" : "avalanche";
  if (!Array.isArray(debts) || debts.length === 0) return emptyResult(strategy);

  const startDate = normalizeStartDate(options.startDate);
  const defaultAprBps = Math.max(0, toBps(options.defaultApr || 0));
  const working: WorkingDebt[] = debts
    .map<WorkingDebt | null>((debt, index): WorkingDebt | null => {
      const balanceCents = Math.max(0, toCents(debt?.balance || 0));
      if (balanceCents <= 0) return null;

      const rawAprBps = Math.max(0, toBps(debt?.apr || 0));
      const hasKnownApr = rawAprBps > 0 || hasExplicitZeroApr(debt);
      const standardAprBps = hasKnownApr ? rawAprBps : defaultAprBps;
      const hasPromoApr = Boolean(debt?.hasPromoApr);
      const promoEndsAt = hasPromoApr ? parseIsoDate(debt.promoAprExp) : null;
      const hasPromoRate = debt?.promoAprAmount !== null && debt?.promoAprAmount !== undefined &&
        String(debt.promoAprAmount).trim() !== "" && Number.isFinite(Number(debt.promoAprAmount));
      const promoAprBps = hasPromoApr && hasPromoRate
        ? Math.max(0, toBps(debt.promoAprAmount))
        : standardAprBps;
      const incompletePromo = hasPromoApr && (!promoEndsAt || !hasPromoRate);
      const suppliedMinimumCents = Math.max(0, toCents(debt?.minPayment ?? debt?.minimum ?? 0));
      const estimatedMinimum = suppliedMinimumCents <= 0;
      const currentInterestCents = monthlyInterestCents(
        balanceCents,
        promoEndsAt && startDate.getTime() < promoEndsAt.getTime() ? promoAprBps : standardAprBps
      );
      const minimumCents = estimatedMinimum
        ? estimateMinimumCents(balanceCents, standardAprBps)
        : Math.min(suppliedMinimumCents, balanceCents + currentInterestCents);

      return {
        name: String(debt?.name || "Debt " + (index + 1)),
        balanceCents,
        standardAprBps,
        currentAprBps: standardAprBps,
        promoAprBps,
        promoEndsAt,
        hasPromoApr,
        incompletePromo,
        minimumCents,
        estimatedMinimum,
        estimatedApr: !hasKnownApr,
        interestPaidCents: 0,
        paidOffMonth: null,
      };
    })
    .filter((debt): debt is WorkingDebt => debt !== null);

  if (working.length === 0) return emptyResult(strategy);

  const startingBalanceCents = working.reduce((sum, debt) => sum + debt.balanceCents, 0);
  const minimumPaymentTotalCents = working.reduce((sum, debt) => sum + debt.minimumCents, 0);
  const extraPaymentCents = Math.max(0, toCents(options.extraMonthlyPayment || 0));
  const paymentBudgetCents = minimumPaymentTotalCents + extraPaymentCents;
  const initialMonthlyInterestCents = working.reduce((sum, debt) => {
    debt.currentAprBps = effectiveAprBps(debt, startDate);
    return sum + monthlyInterestCents(debt.balanceCents, debt.currentAprBps);
  }, 0);
  const planningMonthlyInterestCents = working.reduce((sum, debt) => {
    const planningAprBps = Math.max(debt.standardAprBps, debt.promoAprBps);
    return sum + monthlyInterestCents(debt.balanceCents, planningAprBps);
  }, 0);
  const minimumExtraToProgressCents = Math.max(0, planningMonthlyInterestCents - paymentBudgetCents + 100);
  const timeline: DebtPayoffPoint[] = [{
    month: 0,
    totalDebt: fromCents(startingBalanceCents),
    interest: 0,
    principalPaid: 0,
  }];
  const configuredMaxMonths = Number.isFinite(options.maxMonths)
    ? Math.floor(Number(options.maxMonths))
    : DEFAULT_MAX_MONTHS;
  const maxMonths = Math.min(DEFAULT_MAX_MONTHS, Math.max(1, configuredMaxMonths));

  let month = 0;
  let totalInterestCents = 0;
  let exceededBalanceGuard = false;

  while (month < maxMonths && working.some(debt => debt.balanceCents > 0)) {
    month += 1;
    const cycleDate = addUtcMonths(startDate, month - 1);
    const activeDebts = working.filter(debt => debt.balanceCents > 0);
    const startingMonthBalanceCents = activeDebts.reduce((sum, debt) => sum + debt.balanceCents, 0);
    let monthInterestCents = 0;

    for (const debt of activeDebts) {
      debt.currentAprBps = effectiveAprBps(debt, cycleDate);
      const interestCents = monthlyInterestCents(debt.balanceCents, debt.currentAprBps);
      debt.balanceCents += interestCents;
      debt.interestPaidCents += interestCents;
      totalInterestCents += interestCents;
      monthInterestCents += interestCents;
    }

    let paymentLeftCents = paymentBudgetCents;
    for (const debt of activeDebts) {
      if (paymentLeftCents <= 0) break;
      const paymentCents = Math.min(debt.minimumCents, debt.balanceCents, paymentLeftCents);
      debt.balanceCents -= paymentCents;
      paymentLeftCents -= paymentCents;
    }

    const targets = sortForStrategy(
      strategy,
      activeDebts.filter(debt => debt.balanceCents > 0)
    );
    for (const debt of targets) {
      if (paymentLeftCents <= 0) break;
      const paymentCents = Math.min(paymentLeftCents, debt.balanceCents);
      debt.balanceCents -= paymentCents;
      paymentLeftCents -= paymentCents;
    }

    for (const debt of activeDebts) {
      if (debt.balanceCents <= 0 && debt.paidOffMonth === null) {
        debt.balanceCents = 0;
        debt.paidOffMonth = month;
      }
    }

    const endingBalanceCents = working.reduce((sum, debt) => sum + Math.max(0, debt.balanceCents), 0);
    timeline.push({
      month,
      totalDebt: fromCents(endingBalanceCents),
      interest: fromCents(monthInterestCents),
      principalPaid: fromCents(Math.max(0, startingMonthBalanceCents - endingBalanceCents)),
    });

    if (endingBalanceCents > MAX_SIMULATED_BALANCE_CENTS) {
      exceededBalanceGuard = true;
      break;
    }
  }

  const allPaid = !exceededBalanceGuard && working.every(debt => debt.balanceCents <= 0);
  const payoffMonths = allPaid ? month : null;
  const debtFreeDate = payoffMonths === null ? null : formatIsoDate(addUtcMonths(startDate, payoffMonths));

  return {
    strategy,
    months: payoffMonths,
    totalInterest: fromCents(totalInterestCents),
    debtFreeDate,
    startingBalance: fromCents(startingBalanceCents),
    minimumPaymentTotal: fromCents(minimumPaymentTotalCents),
    paymentBudget: fromCents(paymentBudgetCents),
    estimatedMinimumCount: working.filter(debt => debt.estimatedMinimum).length,
    aprFallbackCount: working.filter(debt => debt.estimatedApr).length,
    promoDebtCount: working.filter(debt => debt.hasPromoApr).length,
    incompletePromoCount: working.filter(debt => debt.incompletePromo).length,
    initialMonthlyInterest: fromCents(initialMonthlyInterestCents),
    planningMonthlyInterest: fromCents(planningMonthlyInterestCents),
    minimumExtraToProgress: fromCents(minimumExtraToProgressCents),
    isPayoffPossible: allPaid,
    timeline,
    perDebt: working.map(debt => ({
      name: debt.name,
      months: debt.paidOffMonth,
      interestPaid: fromCents(debt.interestPaidCents),
      paidOffDate: debt.paidOffMonth === null
        ? null
        : formatIsoDate(addUtcMonths(startDate, debt.paidOffMonth)),
    })),
  };
}
