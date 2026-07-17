import { useCallback } from "react";

import type { Renewal } from "../../../types/index.js";
import { fmt } from "../../utils.js";

export function useRenewalPriceChange(
  renewals: Renewal[],
  persistRenewals: (renewals: Renewal[]) => Promise<void>
) {
  return useCallback(async (renewalId: string, amount: number, effectiveAt: string) => {
    const renewal = renewals.find((item) => item.id === renewalId);
    if (!renewal || !window.confirm(`Update ${renewal.name}'s tracked price to ${fmt(amount)}?`)) return;
    const nextRenewals = renewals.map((item) => {
      if (item.id !== renewalId) return item;
      const history = Array.isArray(item.priceHistory) ? item.priceHistory : [];
      const seeded = history.length ? history : [{ amount: Number(item.amount) || 0, effectiveAt: item.startedAt || item.nextDue || effectiveAt, source: "manual" as const }];
      return { ...item, amount, priceHistory: [...seeded, { amount, effectiveAt, source: "detected" as const }] };
    });
    await persistRenewals(nextRenewals);
  }, [persistRenewals, renewals]);
}
