import { useEffect } from "react";

import { log } from "../../logger.js";
import {
  getHydratedStoredTransactions,
  STORED_TRANSACTIONS_UPDATED_EVENT,
} from "../../storedTransactions.js";

export interface HydratedStoredTransactionSnapshot {
  data?: unknown[];
  fetchedAt?: string | null;
  overrides?: Record<string, unknown>;
}

interface UseStoredTransactionCacheRefreshOptions {
  active: boolean;
  onSnapshot: (snapshot: HydratedStoredTransactionSnapshot) => void;
}

export function useStoredTransactionCacheRefresh({
  active,
  onSnapshot,
}: UseStoredTransactionCacheRefreshOptions) {
  useEffect(() => {
    if (!active || typeof window === "undefined") return undefined;
    let cancelled = false;

    const refresh = () => {
      void getHydratedStoredTransactions()
        .then((snapshot) => {
          if (!cancelled) onSnapshot(snapshot as HydratedStoredTransactionSnapshot);
        })
        .catch((error) => {
          log.warn("transactions", "Failed to refresh transaction feed cache", {
            error: error instanceof Error ? error.message : "unknown",
          });
        });
    };

    refresh();
    window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, refresh);
    };
  }, [active, onSnapshot]);
}
