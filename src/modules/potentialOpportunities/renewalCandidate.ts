import type {
  PotentialOpportunityItem,
  RenewalSavingsPotentialInput,
} from "./model.js";
import {
  addDays,
  ageInDays,
  buildDecisionRank,
  cleanDisplayLabel,
  cleanLabel,
  dateKey,
  roundedDollar,
  stableFingerprint,
} from "./candidateBuilderUtils.js";
import {
  MAX_PRICE_HIKE_SIGNAL_AGE_DAYS,
  MIN_RELATIVE_RENEWAL_ANNUAL_DELTA_CENTS,
  MIN_RENEWAL_ANNUAL_DELTA_CENTS,
  MIN_RENEWAL_INCREASE_RATIO,
} from "./thresholds.js";

function cleanCents(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

export function buildRenewalItems(
  opportunities: RenewalSavingsPotentialInput[] | null | undefined,
  referenceDate: string
): PotentialOpportunityItem[] {
  return (Array.isArray(opportunities) ? opportunities : [])
    .map((opportunity): PotentialOpportunityItem | null => {
      const kind = String(opportunity?.kind || "").toLowerCase();
      if (kind !== "price_hike") return null;
      const annualDeltaCents = cleanCents(opportunity?.annualDeltaCents);
      const beforeCents = cleanCents(opportunity?.beforeCents);
      const afterCents = cleanCents(opportunity?.afterCents);
      const materialChangeRatio = beforeCents > 0 && afterCents > beforeCents
        ? (afterCents - beforeCents) / beforeCents
        : 0;
      const detectedAt = dateKey(opportunity?.detectedAt);
      const signalAge = detectedAt ? ageInDays(detectedAt, referenceDate) : null;
      const confidence = String(opportunity?.confidence || "").toLowerCase();
      const isMaterial =
        annualDeltaCents >= MIN_RENEWAL_ANNUAL_DELTA_CENTS ||
        (
          annualDeltaCents >= MIN_RELATIVE_RENEWAL_ANNUAL_DELTA_CENTS &&
          materialChangeRatio >= MIN_RENEWAL_INCREASE_RATIO
        );
      if (
        !isMaterial ||
        !detectedAt ||
        signalAge === null ||
        signalAge < 0 ||
        signalAge > MAX_PRICE_HIKE_SIGNAL_AGE_DAYS ||
        (confidence !== "medium" && confidence !== "high")
      ) {
        return null;
      }

      const targetId = cleanLabel(opportunity?.renewalId, "");
      if (!targetId) return null;
      const name = cleanDisplayLabel(opportunity?.name, "Tracked Bill");
      const expiry = addDays(detectedAt, MAX_PRICE_HIKE_SIGNAL_AGE_DAYS) || undefined;
      const fingerprint = stableFingerprint([
        kind,
        targetId,
        detectedAt,
        Math.floor(annualDeltaCents / 2500),
        Math.floor(beforeCents / 2500),
        Math.floor(afterCents / 2500),
      ]);
      const changePercent = Math.round(materialChangeRatio * 100);
      return {
        id: `renewal-savings:${fingerprint}`,
        sourceKey: `renewal-savings:${kind}:${targetId}`,
        sourceType: "renewal_savings",
        title: `Review the ${name} Price Increase`,
        detail: `Observed change: $${roundedDollar(beforeCents)}/yr to $${roundedDollar(afterCents)}/yr (${changePercent}% increase), detected ${detectedAt}. Review the evidence before negotiating or changing service.`,
        actionLabel: "Review in Bills",
        action: "review_renewal_savings",
        amountCents: annualDeltaCents,
        amountLabel: "Increase",
        amountSuffix: "/yr",
        observedAt: detectedAt,
        ...(expiry ? { expiresAt: expiry } : {}),
        targetId,
        ...buildDecisionRank({
          valueCents: annualDeltaCents,
          horizonDays: 365,
          basis: "annual_cost_avoidance",
          confidence: confidence === "high" ? 0.9 : 0.7,
          controllability: 0.72,
          urgency: 0.7,
          freshness: Math.max(0, 1 - signalAge / MAX_PRICE_HIKE_SIGNAL_AGE_DAYS),
          effort: 0.45,
          reversibility: 0.8,
        }),
      };
    })
    .filter((item): item is PotentialOpportunityItem => Boolean(item));
}
