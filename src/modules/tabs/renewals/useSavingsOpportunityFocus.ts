import { useEffect, useState } from "react";

import { prefersReducedMotion } from "../../components/motion.js";
import type { RenewalSavingsOpportunity } from "./savingsModel";
import { scrollToSubscriptionSavings } from "./signalReview";

export type SavingsOpportunityFocusOrigin = "dashboard_potential_opportunities";

export interface SavingsOpportunityFocusRequest {
  opportunityId?: string | null;
  nonce?: string | number | null;
  origin?: SavingsOpportunityFocusOrigin | null;
  observedAt?: string | null;
}

function evidenceDateKey(value: unknown) {
  const key = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : "";
}

export function useSavingsOpportunityFocus({
  request,
  opportunities,
  onExpand,
  onConsumed,
}: {
  request?: SavingsOpportunityFocusRequest | null;
  opportunities: RenewalSavingsOpportunity[];
  onExpand: (expanded: boolean) => void;
  onConsumed?: (() => void) | undefined;
}) {
  const [highlightedOpportunityId, setHighlightedOpportunityId] = useState<string | null>(null);

  useEffect(() => {
    if (request?.nonce === null || request?.nonce === undefined) return undefined;
    onExpand(true);
    const targetId = String(request.opportunityId || "");
    const requestedObservedAt = evidenceDateKey(request.observedAt);
    const targetExists = Boolean(targetId && opportunities.some((opportunity) => (
      (opportunity.renewalId || opportunity.id) === targetId &&
      (!requestedObservedAt || evidenceDateKey(opportunity.detectedAt) === requestedObservedAt)
    )));
    setHighlightedOpportunityId(targetExists ? targetId : null);
    const focusTimer = window.setTimeout(() => {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>("[data-savings-opportunity-target]")
      );
      const target = targetExists && targetId
        ? rows.find((row) => row.dataset.savingsOpportunityTarget === targetId)
        : null;
      if (target) {
        target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
        target.focus({ preventScroll: true });
      } else {
        scrollToSubscriptionSavings(20);
        window.toast?.info?.("This bill opportunity changed or expired. Showing current Bills savings signals instead.");
      }
      onConsumed?.();
    }, 60);
    return () => {
      window.clearTimeout(focusTimer);
    };
  }, [onConsumed, onExpand, opportunities, request?.nonce, request?.observedAt, request?.opportunityId]);

  useEffect(() => {
    if (!highlightedOpportunityId) return undefined;
    const highlightedId = highlightedOpportunityId;
    const clearTimer = window.setTimeout(() => {
      setHighlightedOpportunityId((currentId) => currentId === highlightedId ? null : currentId);
    }, 2200);
    return () => window.clearTimeout(clearTimer);
  }, [highlightedOpportunityId]);

  return highlightedOpportunityId;
}
