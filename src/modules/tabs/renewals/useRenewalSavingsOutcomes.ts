import { useCallback, useEffect, useRef, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import {
  trackPotentialOpportunityActionRecorded,
  trackSavingsOutcomeRecorded,
} from "../../funnelAnalytics.js";
import { haptic } from "../../haptics.js";
import {
  loadSubscriptionSavingsOutcomes,
  type SubscriptionSavingsOutcome,
} from "../../subscriptionSavingsOutcomes.js";
import {
  commitRenewalFinancialAction,
  commitRenewalFinancialRenewalMutation,
} from "../../renewalFinancialState/runtime.js";
import {
  commitRenewalFinancialRestore,
  verifyRenewalFinancialOutcomesFromLedger,
} from "../../renewalFinancialState/lifecycleRuntime.js";
import { reanchorRenewal } from "../../renewalSchedule.js";
import { STORED_TRANSACTIONS_UPDATED_EVENT } from "../../storedTransactions.js";
import { RENEWAL_LEDGER_LINKS_UPDATED_EVENT } from "../../renewalLedgerLinks/types.js";

export const SAVINGS_OUTCOME_READ_ERROR =
  "Savings outcomes could not be verified. Opportunity actions are hidden until the saved history is available.";
export const SAVINGS_OUTCOME_WRITE_ERROR =
  "The action may already be saved, but Catalyst Cash couldn’t verify the final state. Review this renewal before repeating the action.";
export const SAVINGS_OUTCOME_SHADOW_ERROR =
  "Your action is saved, but an older local view still needs repair. Keep the app open and retry the sync.";

type CommittedRestoreAction = (nextRenewals: Renewal[]) => void;

interface RenewalFinancialAction {
  currentRenewals: Renewal[];
  renewalId?: string;
  renewalIndex?: number;
  nextCycleAmountCents?: number;
  effectiveDate?: string;
  onCommitted?: (nextRenewals: Renewal[]) => void;
}

interface RenewalRestoreAction {
  currentRenewals: Renewal[];
  renewalId?: string;
  renewalIndex?: number;
  restartDate: string;
}

type PotentialOpportunityAttribution = {
  sourceType: "renewal_savings";
  opportunityId: string;
  evidenceFingerprint: string;
  observedAt?: string | null | undefined;
};

function daysToRealizeBucket(observedAt: unknown, realizedAt: unknown) {
  const observedDateKey = String(observedAt || "").slice(0, 10);
  const observedAtMs = /^\d{4}-\d{2}-\d{2}$/.test(observedDateKey)
    ? Date.parse(`${observedDateKey}T00:00:00Z`)
    : Number.NaN;
  const realizedAtMs = Number(realizedAt);
  if (!Number.isFinite(observedAtMs) || !Number.isFinite(realizedAtMs)) return "unknown";
  const elapsedDays = Math.floor((realizedAtMs - observedAtMs) / 86_400_000);
  if (elapsedDays < 0) return "unknown";
  if (elapsedDays <= 1) return "0-1";
  if (elapsedDays <= 7) return "2-7";
  if (elapsedDays <= 30) return "8-30";
  return "31+";
}

interface UseRenewalSavingsOutcomesOptions {
  isDemo?: boolean;
  currentRenewals?: Renewal[];
  renewalsReady?: boolean;
}

export function useRenewalSavingsOutcomes({
  isDemo = false,
  currentRenewals = [],
  renewalsReady = true,
}: UseRenewalSavingsOutcomesOptions = {}) {
  const [savingsOutcomes, setSavingsOutcomes] = useState<SubscriptionSavingsOutcome[]>([]);
  const [savingsOutcomesTrusted, setSavingsOutcomesTrusted] = useState(isDemo);
  const [savingsOutcomeError, setSavingsOutcomeError] = useState<string | null>(null);
  const [loadRevision, setLoadRevision] = useState(0);
  const currentRenewalsRef = useRef(currentRenewals);
  const savingsOutcomesRef = useRef(savingsOutcomes);

  useEffect(() => {
    currentRenewalsRef.current = currentRenewals;
  }, [currentRenewals]);

  useEffect(() => {
    savingsOutcomesRef.current = savingsOutcomes;
  }, [savingsOutcomes]);

  useEffect(() => {
    let cancelled = false;
    if (isDemo) {
      setSavingsOutcomes([]);
      setSavingsOutcomesTrusted(true);
      setSavingsOutcomeError(null);
      return () => {
        cancelled = true;
      };
    }
    if (!renewalsReady) return () => {
      cancelled = true;
    };

    void loadSubscriptionSavingsOutcomes()
      .then(async (legacyOutcomes) => {
        let verified: Awaited<ReturnType<typeof verifyRenewalFinancialOutcomesFromLedger>> = null;
        try {
          verified = await verifyRenewalFinancialOutcomesFromLedger({
            currentRenewals: currentRenewalsRef.current,
            legacyOutcomes,
          });
        } catch {
          // Automatic verification is best-effort; the persisted outcome read below
          // remains authoritative and must still propagate corruption/read failures.
        }
        return verified?.outcomes || legacyOutcomes;
      })
      .then((outcomes) => {
        if (cancelled) return;
        setSavingsOutcomes(outcomes);
        setSavingsOutcomesTrusted(true);
        setSavingsOutcomeError((currentError) =>
          currentError === SAVINGS_OUTCOME_READ_ERROR ? null : currentError
        );
      })
      .catch(() => {
        if (cancelled) return;
        setSavingsOutcomesTrusted(false);
        setSavingsOutcomeError(SAVINGS_OUTCOME_READ_ERROR);
      });
    return () => {
      cancelled = true;
    };
  }, [isDemo, loadRevision, renewalsReady]);

  useEffect(() => {
    if (isDemo || !renewalsReady || typeof window === "undefined") return undefined;
    let cancelled = false;
    const verify = () => {
      void loadSubscriptionSavingsOutcomes()
        .then((legacyOutcomes) => verifyRenewalFinancialOutcomesFromLedger({
          currentRenewals: currentRenewalsRef.current,
          legacyOutcomes,
        }))
        .then((result) => {
          if (cancelled || !result) return;
          setSavingsOutcomes(result.outcomes);
          setSavingsOutcomesTrusted(true);
          if (!result.shadowSynced) setSavingsOutcomeError(SAVINGS_OUTCOME_SHADOW_ERROR);
        })
        .catch(() => {
          // Ledger evidence is optional. An unavailable or incomplete snapshot must not
          // convert a projected outcome into value or invalidate already-saved history.
        });
    };
    window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, verify);
    window.addEventListener(RENEWAL_LEDGER_LINKS_UPDATED_EVENT, verify);
    return () => {
      cancelled = true;
      window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, verify);
      window.removeEventListener(RENEWAL_LEDGER_LINKS_UPDATED_EVENT, verify);
    };
  }, [isDemo, renewalsReady]);

  const retrySavingsOutcomes = useCallback(() => {
    if (!isDemo) setLoadRevision((currentValue) => currentValue + 1);
  }, [isDemo]);

  const reportWriteFailure = useCallback(() => {
    setSavingsOutcomeError(SAVINGS_OUTCOME_WRITE_ERROR);
    void haptic.error();
  }, []);

  const clearSavingsOutcomeError = useCallback(() => {
    setSavingsOutcomeError(null);
  }, []);

  const commitRenewalMutation = useCallback(async (
    previousRenewals: Renewal[],
    nextRenewals: Renewal[]
  ): Promise<Renewal[]> => {
    if (isDemo) return nextRenewals;
    try {
      const committed = await commitRenewalFinancialRenewalMutation({
        currentRenewals: previousRenewals,
        nextRenewals,
        legacyOutcomes: savingsOutcomesRef.current,
      });
      savingsOutcomesRef.current = committed.outcomes;
      setSavingsOutcomes(committed.outcomes);
      setSavingsOutcomeError(committed.shadowSynced ? null : SAVINGS_OUTCOME_SHADOW_ERROR);
      setSavingsOutcomesTrusted(true);
      return committed.renewals;
    } catch (error) {
      reportWriteFailure();
      throw error;
    }
  }, [isDemo, reportWriteFailure]);

  const recordSavingsOutcome = useCallback(
    async (
      outcome: Partial<SubscriptionSavingsOutcome>,
      action: RenewalFinancialAction,
      potentialOpportunity?: PotentialOpportunityAttribution
    ): Promise<boolean> => {
      const kind = outcome.kind === "cancelled" || outcome.kind === "negotiated"
        ? outcome.kind
        : null;
      if (!kind) {
        reportWriteFailure();
        return false;
      }
      if (isDemo) {
        setSavingsOutcomeError(null);
        const occurredAt = new Date(Number(outcome.ts) || Date.now()).toISOString();
        const nextRenewals = action.currentRenewals.map((renewal, index) => {
          const matches = action.renewalId
            ? String(renewal.id || "") === action.renewalId
            : index === action.renewalIndex;
          if (!matches) return renewal;
          return kind === "cancelled"
            ? {
                ...renewal,
                status: "cancelled" as const,
                isCancelled: true,
                cancelledAt: action.effectiveDate || occurredAt.slice(0, 10),
              }
            : {
                ...renewal,
                amount: Math.round(Number(action.nextCycleAmountCents)) / 100,
                negotiatedAt: occurredAt,
                savingsOutcomeKind: "negotiated" as const,
              };
        });
        action.onCommitted?.(nextRenewals);
        return true;
      }

      let committed;
      try {
        committed = await commitRenewalFinancialAction({
          kind,
          currentRenewals: action.currentRenewals,
          legacyOutcomes: savingsOutcomes,
          ...(action.renewalId ? { renewalId: action.renewalId } : {}),
          ...(action.renewalIndex !== undefined ? { renewalIndex: action.renewalIndex } : {}),
          ...(action.nextCycleAmountCents !== undefined
            ? { nextCycleAmountCents: action.nextCycleAmountCents }
            : {}),
          ...(action.effectiveDate ? { effectiveDate: action.effectiveDate } : {}),
          ...(outcome.ts !== undefined ? { occurredAt: outcome.ts } : {}),
          ...(potentialOpportunity
            ? {
                attribution: {
                  opportunityId: potentialOpportunity.opportunityId,
                  evidenceFingerprint: potentialOpportunity.evidenceFingerprint,
                  ...(potentialOpportunity.observedAt
                    ? { observedAt: potentialOpportunity.observedAt }
                    : {}),
                },
              }
            : {}),
        });
      } catch {
        reportWriteFailure();
        return false;
      }

      setSavingsOutcomes(committed.outcomes);
      setSavingsOutcomeError(committed.shadowSynced ? null : SAVINGS_OUTCOME_SHADOW_ERROR);
      setSavingsOutcomesTrusted(true);
      action.onCommitted?.(committed.renewals);
      if (!committed.alreadyApplied) {
        void trackSavingsOutcomeRecorded({ source: "renewals", outcome: kind });
      }
      if (potentialOpportunity && !committed.alreadyApplied) {
        void trackPotentialOpportunityActionRecorded({
          surface: "renewals",
          sourceType: potentialOpportunity.sourceType,
          outcome: kind,
          daysToRealizeBucket: daysToRealizeBucket(potentialOpportunity.observedAt, outcome.ts),
        });
      }
      return true;
    },
    [isDemo, reportWriteFailure, savingsOutcomes]
  );

  const finishSavingsOutcomeForRenewal = useCallback(
    async (
      action: RenewalRestoreAction,
      onCommitted?: CommittedRestoreAction
    ): Promise<boolean> => {
      if (isDemo) {
        setSavingsOutcomeError(null);
        const nextRenewals = action.currentRenewals.map((renewal, index) => {
          const matches = action.renewalId
            ? String(renewal.id || "") === action.renewalId
            : index === action.renewalIndex;
          return matches ? reanchorRenewal(renewal, action.restartDate) : renewal;
        });
        onCommitted?.(nextRenewals);
        return true;
      }

      let committed;
      try {
        committed = await commitRenewalFinancialRestore({
          currentRenewals: action.currentRenewals,
          legacyOutcomes: savingsOutcomes,
          ...(action.renewalId ? { renewalId: action.renewalId } : {}),
          ...(action.renewalIndex !== undefined ? { renewalIndex: action.renewalIndex } : {}),
          restartDate: action.restartDate,
        });
      } catch {
        reportWriteFailure();
        return false;
      }

      setSavingsOutcomes(committed.outcomes);
      setSavingsOutcomeError(committed.shadowSynced ? null : SAVINGS_OUTCOME_SHADOW_ERROR);
      setSavingsOutcomesTrusted(true);
      onCommitted?.(committed.renewals);
      return true;
    },
    [isDemo, reportWriteFailure, savingsOutcomes]
  );

  return {
    savingsOutcomes,
    savingsOutcomesTrusted,
    savingsOutcomeError,
    clearSavingsOutcomeError,
    retrySavingsOutcomes,
    recordSavingsOutcome,
    finishSavingsOutcomeForRenewal,
    commitRenewalMutation,
  };
}
