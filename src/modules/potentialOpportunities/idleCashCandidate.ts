import type { IdleCashPotentialInput, PotentialOpportunityItem } from "./model.js";
import { annualAmountBucketLabel, stableFingerprint } from "./candidateBuilderUtils.js";
import { buildDecisionRank } from "./candidateBuilderUtils.js";
import { buildIdleCashYieldOpportunityForModel } from "./idleCashCandidateAdapter.js";

type IdleCashFingerprintEvidence = NonNullable<ReturnType<typeof buildIdleCashYieldOpportunityForModel>>;

export function buildIdleCashEvidenceFingerprint(opportunity: IdleCashFingerprintEvidence) {
  return stableFingerprint([
    opportunity.benchmarkBank,
    opportunity.benchmarkName,
    Math.round(opportunity.benchmarkApy * 100),
    Math.round(Number(opportunity.currentWeightedApy || 0) * 100),
    opportunity.benchmarkMaxEligibleBalanceCents,
    opportunity.standardCoverageLimitCents,
    Math.floor(opportunity.existingBenchmarkDepositCents / 500_000),
    Math.floor(opportunity.balanceCents / 500_000),
    Math.floor(opportunity.annualDeltaCents / 2500),
    ...opportunity.eligibleAccountIds.slice().sort(),
  ]);
}

export function buildIdleCashItem(
  input: IdleCashPotentialInput | null | undefined,
  isPro: boolean,
  referenceDate: string
): PotentialOpportunityItem | null {
  const opportunity = buildIdleCashYieldOpportunityForModel({
    accounts: input?.accounts || [],
    referenceDate,
  });
  if (!opportunity) return null;

  const accountCohortKey = stableFingerprint(opportunity.eligibleAccountIds.slice().sort());
  const sourceKey = `idle-cash-yield:${accountCohortKey}`;
  const fingerprint = buildIdleCashEvidenceFingerprint(opportunity);
  const decision = buildDecisionRank({
    valueCents: opportunity.annualDeltaCents,
    horizonDays: 365,
    basis: "gross_pre_tax_annual",
    confidence: isPro ? 0.86 : 0.82,
    controllability: 0.6,
    urgency: 0.3,
    freshness: 1,
    effort: 0.65,
    reversibility: 0.8,
  });
  if (!isPro) {
    return {
      id: `idle-cash-yield:${fingerprint}`,
      sourceKey,
      sourceType: "idle_cash",
      title: "Savings Rate Gap Worth Reviewing",
      detail: `${annualAmountBucketLabel(opportunity.annualDeltaCents)} gross pre-tax annual estimate after a conservative standard FDIC coverage cap; exact account and benchmark details require Pro.`,
      actionLabel: "See Pro details",
      action: "unlock_detection",
      observedAt: opportunity.asOf,
      expiresAt: opportunity.expiresAt,
      restricted: true,
      ...decision,
    };
  }

  return {
    id: `idle-cash-yield:${fingerprint}`,
    sourceKey,
    sourceType: "idle_cash",
    title: "Savings Rate Gap Worth Reviewing",
    detail: `Eligible savings balances trail a listed ${opportunity.benchmarkApy.toFixed(2)}% APY from ${opportunity.benchmarkBank}, sourced from its official page on ${opportunity.asOf}. Gross pre-tax annual estimate if rates and balances stay unchanged. The model caps principal at $${Math.round(opportunity.standardCoverageLimitCents / 100).toLocaleString("en-US")}, the standard FDIC limit per depositor, per insured bank, per ownership category; known ${opportunity.insuredBank} deposits reduce that capacity, and other same-bank, same-category deposits also aggregate. The product terms permit up to $${Math.round(opportunity.benchmarkMaxEligibleBalanceCents / 100).toLocaleString("en-US")}, but uninsured excess is excluded. Confirm ownership category, access, fees, and terms before moving money.`,
    actionLabel: "Review savings accounts",
    action: "review_idle_cash",
    amountCents: opportunity.annualDeltaCents,
    amountLabel: "Rate gap",
    amountSuffix: "/yr",
    observedAt: opportunity.asOf,
    expiresAt: opportunity.expiresAt,
    targetId: opportunity.eligibleAccountIds.join(","),
    targetIds: opportunity.eligibleAccountIds,
    sourceUrl: opportunity.sourceUrl,
    evidenceLinks: [
      { label: "Official Rate Source", url: opportunity.sourceUrl },
      { label: "Official Account Terms", url: opportunity.termsUrl },
      { label: "FDIC Coverage Source", url: opportunity.insuranceSourceUrl },
    ],
    ...decision,
  };
}
