import { useCallback, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { acceptDetectedEvidenceForRenewal } from "../../renewalLedgerLinks/actions.js";
import { renewalAllowsFutureMatching } from "../../renewalLedgerLinks/futureMatching.js";
import type { DetectedRenewalSuggestion, RenewalLedgerTransaction } from "../../renewalLedgerLinks/types.js";
import type { RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";

export type DetectedSuggestionDecisionIntent = "review" | "not_recurring";

export function findDetectedSuggestionOverlap(
  targetSuggestion: DetectedRenewalSuggestion | null,
  renewals: Renewal[],
  matches: RenewalLedgerMatchResult
) {
  if (!targetSuggestion) return null;
  return renewals.find((renewal) => {
    if (!renewal.id || !renewalAllowsFutureMatching(renewal)) return false;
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
  const [intent, setIntent] = useState<DetectedSuggestionDecisionIntent>("review");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback((nextSuggestion: DetectedRenewalSuggestion, nextIntent: DetectedSuggestionDecisionIntent = "review") => {
    setError(null);
    setIntent(nextIntent);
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
    } catch {
      setError("Catalyst could not save this choice. Try again.");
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
    } catch {
      setError("Catalyst could not link these charges. Try again.");
    } finally {
      setSaving(false);
    }
  }, [dismissSuggestion, refreshSuggestions, suggestion?.id, transactions]);
  const linkSelectedRenewal = useCallback(async (renewalId: string) => {
    const targetRenewal = renewals.find((renewal) => renewal.id === renewalId);
    if (!suggestion) return;
    if (!targetRenewal || !renewalAllowsFutureMatching(targetRenewal)) {
      setError("That expense is no longer available. Choose another active recurring expense.");
      return;
    }
    await linkToRenewal(targetRenewal, suggestion);
  }, [linkToRenewal, renewals, suggestion]);

  return {
    suggestion,
    intent,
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
