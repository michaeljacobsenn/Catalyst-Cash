import { useEffect, useState } from "react";

import {
  getHydratedStoredTransactions,
  STORED_TRANSACTIONS_UPDATED_EVENT,
} from "../../storedTransactions.js";
import type { RenewalLedgerTransaction } from "./lifetimeSpend.js";

export function useRenewalLedgerTransactions() {
  const [transactions, setTransactions] = useState<RenewalLedgerTransaction[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getHydratedStoredTransactions()
        .then((stored) => {
          if (!cancelled) setTransactions(Array.isArray(stored?.data) ? stored.data : []);
        })
        .catch(() => {
          if (!cancelled) setTransactions([]);
        });
    };
    load();
    window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, load);
    };
  }, []);

  return transactions;
}
