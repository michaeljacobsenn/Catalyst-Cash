import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  BankAccount,
  Card,
  CatalystCashConfig,
  MoveCheckState,
  ParsedMoveItem,
} from "../../../types/index.js";
import {
  buildMoveCompletionSuggestions,
  type MoveCompletionSuggestion,
} from "../../auditMoveDetection.js";
import {
  dismissMoveCompletionSuggestion,
  loadAuditMoveAutodetectStore,
  recordMoveCompletionEvidence,
  recordMoveCompletionSuggestions,
  type AuditMoveAutodetectStore,
} from "../../auditMoveDetectionPersistence.js";
import { log } from "../../logger.js";
import {
  getHydratedStoredTransactions,
  STORED_TRANSACTIONS_UPDATED_EVENT,
} from "../../storedTransactions.js";
import type { RenewalLedgerTransaction } from "../../renewalLedgerLinks/types.js";

interface UseMoveCompletionSuggestionsInput {
  enabled: boolean;
  auditId: string;
  auditCreatedAt: string | number | null;
  moveItems: ParsedMoveItem[];
  moveChecks: MoveCheckState;
  appliedMoveEffects: Record<string, unknown>;
  cards: Card[];
  bankAccounts: BankAccount[];
  financialConfig: Partial<CatalystCashConfig>;
}

export function useMoveCompletionSuggestions({
  enabled,
  auditId,
  auditCreatedAt,
  moveItems,
  moveChecks,
  appliedMoveEffects,
  cards,
  bankAccounts,
  financialConfig,
}: UseMoveCompletionSuggestionsInput) {
  const [store, setStore] = useState<AuditMoveAutodetectStore>({});
  const [transactions, setTransactions] = useState<RenewalLedgerTransaction[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!enabled || !auditId) {
        if (!cancelled) {
          setStore({});
          setTransactions([]);
          setReady(false);
        }
        return;
      }

      const [decisionState, transactionState] = await Promise.all([
        loadAuditMoveAutodetectStore(),
        getHydratedStoredTransactions()
          .then((value) => ({ value, error: null as unknown }))
          .catch((error: unknown) => ({ value: null, error })),
      ]);
      if (cancelled) return;
      if (!decisionState.ready || decisionState.stale || transactionState.error) {
        setReady(false);
        if (decisionState.error || transactionState.error) {
          void log.warn("audit-move-detection", "Move completion evidence could not be loaded safely", {
            error: decisionState.error || transactionState.error,
          });
        }
        return;
      }

      setStore(decisionState.store);
      setTransactions(Array.isArray(transactionState.value?.data) ? transactionState.value.data : []);
      setReady(true);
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
  }, [auditId, enabled]);

  const decisions = store[auditId] || {};
  const suggestions = useMemo(
    () => ready && enabled
      ? buildMoveCompletionSuggestions({
          moveItems,
          cards,
          bankAccounts,
          financialConfig,
          transactions,
          auditCreatedAt,
          decisions,
          moveChecks,
          appliedMoveEffects,
        })
      : [],
    [
      appliedMoveEffects,
      auditCreatedAt,
      bankAccounts,
      cards,
      decisions,
      enabled,
      financialConfig,
      moveChecks,
      moveItems,
      ready,
      transactions,
    ],
  );

  useEffect(() => {
    if (!ready || !auditId) return;
    const unrecorded = suggestions.filter((suggestion) => {
      const existing = decisions[String(suggestion.moveIndex)];
      return !existing || existing.transactionId !== suggestion.transactionId;
    });
    if (unrecorded.length === 0) return;
    let cancelled = false;
    void recordMoveCompletionSuggestions(auditId, unrecorded)
      .then((nextStore) => {
        if (!cancelled) setStore(nextStore);
      })
      .catch((error: unknown) => {
        void log.warn("audit-move-detection", "Move completion suggestion could not be recorded", { error });
      });
    return () => {
      cancelled = true;
    };
  }, [auditId, decisions, ready, suggestions]);

  const recordEvidence = useCallback(async (suggestion: MoveCompletionSuggestion) => {
    const nextStore = await recordMoveCompletionEvidence(auditId, suggestion);
    setStore(nextStore);
  }, [auditId]);

  const dismissSuggestion = useCallback(async (suggestion: MoveCompletionSuggestion) => {
    const nextStore = await dismissMoveCompletionSuggestion(auditId, suggestion);
    setStore(nextStore);
  }, [auditId]);

  const byMoveIndex = useMemo(
    () => Object.fromEntries(suggestions.map((suggestion) => [String(suggestion.moveIndex), suggestion])),
    [suggestions],
  );

  return {
    byMoveIndex,
    recordEvidence,
    dismissSuggestion,
  };
}
