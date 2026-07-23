import { useCallback, useEffect, useRef } from "react";

import { fingerprintValue } from "../../renewalFinancialState/normalize.js";
import type { RenewalSavingsOpportunity } from "./savingsModel.js";
import type { SavingsOpportunityFocusRequest } from "./useSavingsOpportunityFocus.js";

const POTENTIAL_OPPORTUNITY_ATTRIBUTION_WINDOW_MS = 30 * 60 * 1000;
const MAX_OPPORTUNITY_ID_LENGTH = 240;

interface PotentialOpportunityAttribution {
  opportunityId: string;
  observedAt: string;
  receivedAt: number;
}

export interface RenewalPotentialOpportunityRealization {
  sourceType: "renewal_savings";
  opportunityId: string;
  evidenceFingerprint: string;
  observedAt: string;
}

function cleanOpportunityId(value: unknown) {
  return String(value || "").trim().slice(0, MAX_OPPORTUNITY_ID_LENGTH);
}

function cleanObservedAt(value: unknown) {
  const key = String(value || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const parsed = new Date(key + "T12:00:00Z");
  return parsed.toISOString().slice(0, 10) === key ? key : null;
}

function opportunityTargetId(opportunity: RenewalSavingsOpportunity) {
  return cleanOpportunityId(opportunity.renewalId || opportunity.id);
}

export function usePotentialOpportunityRealizationAttribution(
  request?: SavingsOpportunityFocusRequest | null
) {
  const attributionRef = useRef<PotentialOpportunityAttribution | null>(null);

  useEffect(() => {
    if (!request) return;
    const opportunityId = cleanOpportunityId(request.opportunityId);
    const observedAt = cleanObservedAt(request.observedAt);
    if (
      request.origin !== "dashboard_potential_opportunities"
      || !opportunityId
      || !observedAt
    ) {
      attributionRef.current = null;
      return;
    }
    attributionRef.current = {
      opportunityId,
      observedAt,
      receivedAt: Date.now(),
    };
  }, [
    request?.nonce,
    request?.observedAt,
    request?.opportunityId,
    request?.origin,
  ]);

  const getRealizationForOpportunity = useCallback(
    (opportunity: RenewalSavingsOpportunity): RenewalPotentialOpportunityRealization | undefined => {
      const attribution = attributionRef.current;
      if (!attribution) return undefined;
      if (Date.now() - attribution.receivedAt > POTENTIAL_OPPORTUNITY_ATTRIBUTION_WINDOW_MS) {
        attributionRef.current = null;
        return undefined;
      }
      if (opportunityTargetId(opportunity) !== attribution.opportunityId) return undefined;
      if (cleanObservedAt(opportunity.detectedAt) !== attribution.observedAt) return undefined;
      return {
        sourceType: "renewal_savings",
        opportunityId: attribution.opportunityId,
        evidenceFingerprint: fingerprintValue({
          id: opportunity.id,
          kind: opportunity.kind,
          renewalId: opportunity.renewalId,
          beforeCents: opportunity.beforeCents,
          afterCents: opportunity.afterCents,
          annualDeltaCents: opportunity.annualDeltaCents,
          detectedAt: opportunity.detectedAt,
          confidence: opportunity.confidence,
        }),
        observedAt: attribution.observedAt,
      };
    },
    []
  );

  const consumeRealizationForOpportunity = useCallback(
    (opportunity: RenewalSavingsOpportunity) => {
      const attribution = attributionRef.current;
      if (attribution && opportunityTargetId(opportunity) === attribution.opportunityId) {
        attributionRef.current = null;
      }
    },
    []
  );

  return {
    getRealizationForOpportunity,
    consumeRealizationForOpportunity,
  };
}
