import { useEffect } from "react";

import { recordCategorizationSnapshot } from "../../categorizationMetrics.js";
import { log } from "../../logger.js";
import type { TransactionRecord } from "./types";

export function useCategorizationMetrics(
  baseTransactions: TransactionRecord[] = [],
  categorizedTransactions: TransactionRecord[] = []
) {
  useEffect(() => {
    void recordCategorizationSnapshot(baseTransactions, categorizedTransactions).catch(error => {
      void log.warn("categorization", "Failed to persist categorization aggregate", {
        error: error instanceof Error ? error.message : "unknown",
      });
    });
  }, [baseTransactions, categorizedTransactions]);
}
