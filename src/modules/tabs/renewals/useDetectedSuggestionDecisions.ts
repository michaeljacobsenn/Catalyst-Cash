import { useCallback, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { acceptDetectedEvidenceForRenewal } from "../../renewalLedgerLinks/actions.js";
import type { DetectedRenewalSuggestion, RenewalLedgerTransaction } from "../../renewalLedgerLinks/types.js";
import type { RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";

export function findDetectedSuggestionOverlap(
  targetSuggestion: DetectedRenewalSuggestion | null,
  renewals: Renewal[],
  matches: RenewalLedgerMatchResult
) {
  if (!targetSuggestion) return null;
  return renewals.find((renewal) => {
    if (!renewal.id || renewal.isCancelled || renewal.archivedAt) return false;
    return targetSuggestion.transactionIds?.some((transactionId) => {
      const match = matches.byTransactionId.get(transactionId);
      return match?.renewalId === renewal.id || match?.competingRenewalIds.includes(String(renewal.id));
    }) || normalizeMerchantName(renewal.name) === normalizeMerchantName(targetSuggestion.name);
  }) || null;
}

interface Options {
  renewals: Renewal[];
  transactions: RenewalLedgerTransaction[];
  dismissSuggestion: (suggestionId: string, scope?: "evidence" | "lane") => Promise<void>;
  refreshSuggestions: () => void;
}

export function useDetectedSuggestionDecisions({ renewals, transactions, dismissSuggestion, refreshSuggestions }: Options) {
  const [suggestion, setSuggestion] = useState<DetectedRenewalSuggestion | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback((nextSuggestion: DetectedRenewalSuggestion) => {
    setError(null);
    setSuggestion(nextSuggestion);
  }, []);
  const close = useCallback(() => {
    if (!saving) setSuggestion(null);
  }, [saving]);
  const saveDismissal = useCallback(async (scope: "evidence" | "lane") => {
    if (!suggestion) return;
    setSaving(true);
    setError(null);
    try {
      await dismissSuggestion(suggestion.id, scope);
      setSuggestion(null);
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : "Could not save this decision.");
    } finally {
      setSaving(false);
    }
  }, [dismissSuggestion, suggestion]);
  const linkToRenewal = useCallback(async (
    targetRenewal: Renewal,
    targetSuggestion: DetectedRenewalSuggestion,
    onLinked?: () => void
  ) => {
    setSaving(true);
    setError(null);
    try {
      await acceptDetectedEvidenceForRenewal({
        renewal: targetRenewal,
        suggestion: targetSuggestion,
        transactions,
        approveFuture: targetSuggestion.matchTier !== "possible",
      });
      await Promise.resolve(dismissSuggestion(targetSuggestion.id)).catch(() => refreshSuggestions());
      if (suggestion?.id === targetSuggestion.id) setSuggestion(null);
      onLinked?.();
    } catch (linkError) {
      setError(linkError instanceof Error ? linkError.message : "Could not link these charges.");
    } finally {
      setSaving(false);
    }
  }, [dismissSuggestion, refreshSuggestions, suggestion?.id, transactions]);
  const linkSelectedRenewal = useCallback(async (renewalId: string) => {
    const targetRenewal = renewals.find((renewal) => renewal.id === renewalId);
    if (targetRenewal && suggestion) await linkToRenewal(targetRenewal, suggestion);
  }, [linkToRenewal, renewals, suggestion]);

  return {
    suggestion,
    saving,
    error,
    open,
    close,
    dismissLane: () => saveDismissal("lane"),
    dismissEvidence: () => saveDismissal("evidence"),
    linkSelectedRenewal,
    linkToRenewal,
  };
}
