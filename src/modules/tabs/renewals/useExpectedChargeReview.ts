import { useCallback, useMemo, useState } from "react";

import { haptic } from "../../haptics.js";
import {
  applyExpectedChargeReview,
  findExpectedChargeReviewCandidates,
  type ExpectedChargeReviewCandidate,
  type ExpectedChargeReviewOutcome,
} from "../../renewalLedgerLinks/expectedChargeReview.js";
import { renewalLinkingRevision } from "../../renewalLedgerLinks/automaticAcceptanceGuard.js";
import { renewalAllowsFutureMatching } from "../../renewalLedgerLinks/futureMatching.js";
import { localIsoDate } from "../../dateHelpers.js";
import { formatLongRenewalDate } from "./display.js";
import type { useRenewalLedgerLinks } from "../../renewalLedgerLinks/useRenewalLedgerLinks.js";
import type { Renewal } from "../../../types/index.js";

interface ExpectedChargeReviewInput {
  renewals: Renewal[] | null | undefined;
  renewalLedgerLinks: ReturnType<typeof useRenewalLedgerLinks>;
  persistRenewalMutationAcknowledged: (
    update: (currentRenewals: Renewal[]) => Renewal[],
  ) => Promise<unknown>;
}

/**
 * Owns the expected-charge review lifecycle for the renewals tab.
 *
 * A renewal whose expected charge never appeared in a complete ledger sync becomes
 * a review candidate. This hook derives those candidates, tracks which one is open,
 * and writes the reviewed outcome back under an optimistic-concurrency check: the
 * renewal must still be uniquely identified, still eligible for future matching,
 * and still at the linking revision the candidate was built from, or the write is
 * refused rather than applied to a changed expense.
 */
export function useExpectedChargeReview({
  renewals,
  renewalLedgerLinks,
  persistRenewalMutationAcknowledged,
}: ExpectedChargeReviewInput) {
  const [reviewingExpectedCharge, setReviewingExpectedCharge] = useState<ExpectedChargeReviewCandidate | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidates = useMemo(
    () => findExpectedChargeReviewCandidates({
      renewals: renewals || [],
      store: renewalLedgerLinks.links.store,
      matches: renewalLedgerLinks.matches,
      ledgerState: renewalLedgerLinks.ledgerState,
      storeHealthy: renewalLedgerLinks.storeHealthy,
      today: localIsoDate(),
    }),
    [
      renewalLedgerLinks.ledgerState,
      renewalLedgerLinks.links.store,
      renewalLedgerLinks.matches,
      renewalLedgerLinks.storeHealthy,
      renewals,
    ]
  );

  const active = reviewingExpectedCharge
    ? candidates.find((candidate) =>
        candidate.renewalId === reviewingExpectedCharge.renewalId &&
        candidate.expectedDate === reviewingExpectedCharge.expectedDate
      ) || null
    : null;

  const record = useCallback(async (
    candidate: ExpectedChargeReviewCandidate,
    outcome: ExpectedChargeReviewOutcome
  ) => {
    setSaving(true);
    setError(null);
    try {
      const reviewedAt = new Date().toISOString();
      await persistRenewalMutationAcknowledged((currentRenewals) => {
        const matchingIndexes = currentRenewals
          .map((renewal, index) => String(renewal.id || "") === candidate.renewalId ? index : -1)
          .filter((index) => index >= 0);
        const currentRenewal = currentRenewals[candidate.renewalIndex];
        if (
          matchingIndexes.length !== 1 ||
          matchingIndexes[0] !== candidate.renewalIndex ||
          !currentRenewal ||
          !renewalAllowsFutureMatching(currentRenewal) ||
          renewalLinkingRevision(currentRenewal) !== renewalLinkingRevision(candidate.renewal)
        ) {
          throw new Error("expected_charge_review_expense_changed");
        }
        return currentRenewals.map((renewal, index) =>
          index === candidate.renewalIndex
            ? applyExpectedChargeReview(renewal, candidate, outcome, reviewedAt)
            : renewal
        );
      });
      setReviewingExpectedCharge(null);
      haptic.success();
    } catch {
      setError("Catalyst could not save this update.");
    } finally {
      setSaving(false);
    }
  }, [persistRenewalMutationAcknowledged]);

  const open = useCallback((candidate: ExpectedChargeReviewCandidate) => {
    setError(null);
    setReviewingExpectedCharge(candidate);
  }, []);

  const close = useCallback(() => {
    setError(null);
    setReviewingExpectedCharge(null);
  }, []);

  // Signal cards for the renewals audit feed, built here so the tab does not need
  // to know how a candidate becomes a row.
  const signalCards = useMemo(
    () => candidates.map((candidate) => ({
      id: `expected-charge:${candidate.renewalId}:${candidate.expectedDate}`,
      sort: 1,
      date: candidate.expectedDate,
      severity: "warning" as const,
      title: `${candidate.renewal.name} payment needs a check`,
      description: `Expected ${formatLongRenewalDate(candidate.expectedDate)}; no posted or pending match was found in the latest complete Ledger sync.`,
      actionLabel: "Review",
      onAction: () => open(candidate),
    })),
    [candidates, open]
  );

  return { candidates, active, saving, error, record, open, close, signalCards };
}

export type ExpectedChargeReviewController = ReturnType<typeof useExpectedChargeReview>;
