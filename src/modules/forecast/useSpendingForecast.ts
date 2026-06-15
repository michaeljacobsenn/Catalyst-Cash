import { useEffect, useMemo, useState } from "react";

import type { PayFrequency, Renewal } from "../../types/index.js";
import type { BudgetLine } from "../contexts/BudgetContext.js";
import { getHydratedStoredTransactions, STORED_TRANSACTIONS_UPDATED_EVENT } from "../storedTransactions.js";
import { applyMerchantCategoryRules, loadMerchantCategoryRules } from "../tabs/transactionFeed/merchantCategoryRules.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types.js";
import { computeSpendingForecast } from "./spendingForecast.js";

interface UseSpendingForecastInput {
  lines: BudgetLine[];
  renewals: Renewal[];
  payFrequency?: PayFrequency;
  enabled?: boolean;
}

export function useSpendingForecast({
  lines,
  renewals,
  payFrequency,
  enabled = true,
}: UseSpendingForecastInput) {
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);

  useEffect(() => {
    if (!enabled) {
      setTransactions([]);
      return undefined;
    }

    let cancelled = false;
    const load = async () => {
      try {
        const [stored, rules] = await Promise.all([
          getHydratedStoredTransactions().catch(() => ({ data: [] })),
          loadMerchantCategoryRules().catch(() => []),
        ]);
        if (cancelled) return;
        const records = Array.isArray(stored?.data) ? stored.data as TransactionRecord[] : [];
        setTransactions(applyMerchantCategoryRules(records, rules));
      } catch {
        if (!cancelled) setTransactions([]);
      }
    };

    void load();
    if (typeof window !== "undefined") {
      window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, load);
      return () => {
        cancelled = true;
        window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, load);
      };
    }

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return useMemo(
    () => computeSpendingForecast({
      lines,
      transactions,
      renewals,
      payFrequency,
    }),
    [lines, payFrequency, renewals, transactions]
  );
}
