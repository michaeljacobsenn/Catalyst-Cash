import { sumVisibleCardBalances, type BalanceCarrier } from "../portfolio/cardBalances.js";
import { getVisibleBankAccountBalance } from "./useDashboardData.js";

export type GlanceRenewal = {
  amount?: number;
  interval?: number;
  intervalUnit?: string;
  isCancelled?: boolean;
  nextDue?: string;
  name?: string;
};

export type GlanceMetrics = {
  totalCash: number;
  totalCardBalances: number;
  monthlyCost: number;
  nextBill: { name: string; amount: number; nextDue: string } | undefined;
};

/**
 * The "Finances at a Glance" figures. Card and bank totals share the
 * Plaid-aware visible-balance semantics with the Portfolio tab so both
 * surfaces always quote the same numbers for the same profile.
 */
export function computeGlanceMetrics({
  cards = [],
  bankAccounts = [],
  renewals = [],
  now = new Date(),
}: {
  cards?: BalanceCarrier[];
  bankAccounts?: BalanceCarrier[];
  renewals?: GlanceRenewal[];
  now?: Date;
}): GlanceMetrics {
  const totalCash = bankAccounts.reduce(
    (sum, account) => sum + getVisibleBankAccountBalance(account),
    0,
  );
  const totalCardBalances = sumVisibleCardBalances(cards);

  const activeRenewals = (renewals || []).filter(r => !r.isCancelled);
  const monthlyCost = activeRenewals.reduce((sum, r) => {
    const amt = r.amount || 0;
    const unit = (r.intervalUnit || "month").toLowerCase();
    const interval = r.interval || 1;
    if (unit.startsWith("year")) return sum + amt / (12 * interval);
    if (unit.startsWith("week")) return sum + (amt * (52.1775 / 12)) / interval;
    return sum + amt / interval;
  }, 0);

  const nextBill = activeRenewals
    .filter(r => (r.nextDue ? new Date(r.nextDue) >= now : false))
    .sort((a, b) => {
      const aTime = a.nextDue ? new Date(a.nextDue).getTime() : Number.POSITIVE_INFINITY;
      const bTime = b.nextDue ? new Date(b.nextDue).getTime() : Number.POSITIVE_INFINITY;
      return aTime - bTime;
    })[0] as GlanceMetrics["nextBill"];

  return { totalCash, totalCardBalances, monthlyCost, nextBill };
}
