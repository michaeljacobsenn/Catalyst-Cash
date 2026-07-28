import { CONFIRMED_RECEIVED_LABEL, ISSUER_REPORTED_LABEL } from "../cardIncentiveRecommendationTypes.js";
import { normalizeCardIncentives } from "../cardIncentives.js";
import { toCents } from "../moneyMath.js";
import {
  isSignupBonusPayoutValuationEvidenceVerified,
  normalizeSignupBonusPayoutEvidence,
} from "../signupBonusPayoutEvidence.js";
import { isSignupBonusRewardValueEvidenceVerified } from "../signupBonusRewardValue.js";
import { normalizeSignupBonuses } from "../signupBonuses.js";
import type { SignupBonusPayoutEvidence } from "../signupBonusTypes.js";
import { compactCurrency } from "./format";
import type {
  BuildValueProofInput,
  SignupBonusArchiveEntry,
  ValueProofComponent,
  ValueProofComponentSummary,
  ValueProofLineItem,
  ValueProofPeriod,
} from "./types.js";

function cleanCents(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

function parseDateMs(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatDateKey(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isInPeriod(ts: number | null, period: ValueProofPeriod, referenceDate: Date) {
  if (period === "all_time") return true;
  if (!Number.isFinite(ts || NaN)) return false;
  const evidenceDate = new Date(Number(ts)).toISOString().slice(0, 10);
  const referenceDateKey = formatDateKey(referenceDate);
  return evidenceDate >= `${referenceDate.getFullYear()}-01-01` && evidenceDate <= referenceDateKey;
}

function sourceLabel(value: unknown, fallback: string) {
  const label = String(value || "").trim();
  return label || fallback;
}

function normalizeArchiveEntries(value: BuildValueProofInput["signupBonusArchive"]) {
  return Array.isArray(value)
    ? value.filter((entry): entry is SignupBonusArchiveEntry => Boolean(entry && typeof entry === "object"))
    : [];
}

function formatPostedRewardAmount(evidence: SignupBonusPayoutEvidence) {
  const amount = evidence.postedRewardAmount.toLocaleString("en-US", { maximumFractionDigits: 6 });
  return `${amount} ${evidence.rewardCurrency}`;
}

function signupPayoutIdentityKey(cardId: unknown, evidence: SignupBonusPayoutEvidence) {
  const normalizedCardId = String(cardId || "").trim();
  return normalizedCardId
    ? [
        normalizedCardId,
        evidence.postedAt,
        evidence.rewardCurrency,
        evidence.postedRewardAmount.toFixed(6),
      ].join("\u001f")
    : null;
}

function signupPayoutValueKey(cardId: unknown, evidence: SignupBonusPayoutEvidence) {
  const cents = isSignupBonusPayoutValuationEvidenceVerified(evidence)
    ? cleanCents(toCents(evidence.valuation?.valueUsd))
    : 0;
  const normalizedCardId = String(cardId || "").trim();
  return normalizedCardId && cents > 0
    ? `${normalizedCardId}\u001f${evidence.postedAt}\u001f${cents}`
    : null;
}

function addUncountedLine(
  componentMap: Map<ValueProofComponent, ValueProofComponentSummary>,
  line: ValueProofLineItem,
) {
  const summary = componentMap.get(line.component);
  if (!summary) return;
  summary.uncountedLines = [...(summary.uncountedLines || []), line];
  if (line.valueStatus === "user_attested") {
    summary.attestedCents = (summary.attestedCents || 0) + line.cents;
  } else if (line.valueStatus !== "reversed") {
    summary.projectedCents = (summary.projectedCents || 0) + line.cents;
  }
}

export function appendSignupBonusValueProofLines({
  componentMap,
  input,
  period,
  referenceDate,
}: {
  componentMap: Map<ValueProofComponent, ValueProofComponentSummary>;
  input: BuildValueProofInput;
  period: ValueProofPeriod;
  referenceDate: Date;
}) {
  const normalizedCardIncentives = normalizeCardIncentives(input.cardIncentives);
  const incentivePayoutKeys = new Set(
    normalizedCardIncentives.flatMap((incentive) => {
      if (incentive.status !== "received" || !incentive.confirmedPayout) return [];
      const cents = cleanCents(toCents(incentive.confirmedPayout.valueUsd));
      return cents > 0
        ? [`${String(incentive.cardId || "").trim()}\u001f${incentive.confirmedPayout.postedAt}\u001f${cents}`]
        : [];
    }),
  );
  const seenSignupPayoutKeys = new Set<string>();
  const activePayoutBonusIds = new Set<string>();

  const addSignupPayout = ({
    bonusId,
    cardId,
    cardName,
    evidence,
    source,
  }: {
    bonusId: string;
    cardId: string;
    cardName: string;
    evidence: SignupBonusPayoutEvidence;
    source: string;
  }) => {
    const ts = parseDateMs(evidence.postedAt);
    if (!isInPeriod(ts, period, referenceDate)) return;
    const valuationEvidenceVerified = isSignupBonusPayoutValuationEvidenceVerified(evidence);
    const manualEstimateCents = cleanCents(toCents(evidence.valuation?.valueUsd));
    const cents = valuationEvidenceVerified ? manualEstimateCents : 0;
    const identityKey = signupPayoutIdentityKey(cardId, evidence);
    const identityDuplicate = Boolean(identityKey && seenSignupPayoutKeys.has(identityKey));
    if (identityKey) seenSignupPayoutKeys.add(identityKey);
    const valueKey = signupPayoutValueKey(cardId, evidence);
    const possibleDuplicate = identityDuplicate || Boolean(valueKey && incentivePayoutKeys.has(valueKey));
    const nonCash = evidence.rewardCurrency !== "CASH" && evidence.rewardCurrency !== "USD";
    const valuationDetail = evidence.valuation
      ? valuationEvidenceVerified
        ? `${compactCurrency(cents)} ${nonCash ? "frozen sourced value" : "cash value"}`
        : `${compactCurrency(manualEstimateCents)} manual estimate excluded from automatic guidance`
      : "no current USD valuation";
    addUncountedLine(componentMap, {
      id: `signup:${bonusId}:${evidence.fingerprint}`,
      component: "signup_bonus",
      kind: "found",
      cents,
      label: `${possibleDuplicate ? "Possible Duplicate" : "Received"} · ${sourceLabel(cardName, "Welcome bonus")}`,
      detail: possibleDuplicate
        ? `${formatPostedRewardAmount(evidence)} matches another payout on the same card and posting date. It is excluded pending review.`
        : `${formatPostedRewardAmount(evidence)} posted on ${evidence.postedAt}; ${valuationDetail}. User confirmed from issuer activity; not independently verified or counted as verified value.`,
      source,
      valueStatus: possibleDuplicate ? "reversed" : "user_attested",
      estimated: nonCash || !valuationEvidenceVerified,
      ...(ts ? { ts } : {}),
    });
  };

  for (const bonus of normalizeSignupBonuses(input.signupBonuses)) {
    if (!bonus.payoutEvidence) continue;
    activePayoutBonusIds.add(bonus.id);
    addSignupPayout({
      bonusId: bonus.id,
      cardId: bonus.cardId,
      cardName: bonus.cardName || "Welcome bonus",
      evidence: bonus.payoutEvidence,
      source: "Active welcome-bonus tracker · user confirmed",
    });
  }

  for (const entry of normalizeArchiveEntries(input.signupBonusArchive)) {
    const status = String(entry.status || "").toLowerCase();
    if (status !== "target_reached" && status !== "completed") continue;
    const bonusId = String(entry.bonusId || `archive:${entry.cardName || "card"}`).trim();
    if (activePayoutBonusIds.has(bonusId)) continue;
    const archivedPayout = normalizeSignupBonusPayoutEvidence(entry.payoutEvidence, {
      bonusId,
      cardId: entry.cardId,
      rewardCurrency: entry.rewardCurrency,
      startDate: entry.startDate,
    });
    if (archivedPayout) {
      addSignupPayout({
        bonusId,
        cardId: String(entry.cardId || ""),
        cardName: sourceLabel(entry.cardName, "Welcome bonus"),
        evidence: archivedPayout,
        source: "Welcome bonus archive · user confirmed",
      });
      continue;
    }

    if (!isSignupBonusRewardValueEvidenceVerified({
      rewardAmount: entry.rewardAmount,
      rewardCurrency: entry.rewardCurrency,
      rewardValue: entry.rewardValue,
      rewardValueEvidenceVerified: entry.rewardValueEvidenceVerified,
      rewardValueSource: entry.rewardValueSource,
      rewardValueSourceUrl: entry.rewardValueSourceUrl,
      rewardValueReviewedAt: entry.rewardValueReviewedAt,
    }, referenceDate)) continue;
    const cents = cleanCents(toCents(entry.rewardValue));
    if (cents <= 0) continue;
    const ts = parseDateMs(entry.completedAt);
    if (!isInPeriod(ts, period, referenceDate)) continue;
    addUncountedLine(componentMap, {
      id: `signup:${bonusId}:${ts || cents}`,
      component: "signup_bonus",
      kind: "found",
      cents,
      label: sourceLabel(entry.cardName, "Welcome bonus"),
      detail: `${compactCurrency(cents)} modeled welcome bonus after the spend target was reached; issuer payout is not verified`,
      source: `Welcome bonus archive · ${sourceLabel(entry.rewardValueSource, "verified value evidence")}`,
      estimated: true,
      valueStatus: "projected",
      ...(ts ? { ts } : {}),
    });
  }

  for (const incentive of normalizedCardIncentives) {
    if (incentive.status !== "received" || !incentive.confirmedPayout) continue;
    const cents = cleanCents(toCents(incentive.confirmedPayout.valueUsd));
    const ts = parseDateMs(incentive.confirmedPayout.postedAt);
    if (cents <= 0 || !isInPeriod(ts, period, referenceDate)) continue;
    addUncountedLine(componentMap, {
      id: `card-incentive:${incentive.id}:${incentive.confirmedPayout.postedAt}`,
      component: "signup_bonus",
      kind: "found",
      cents,
      label: `${CONFIRMED_RECEIVED_LABEL} · ${incentive.cardName}`,
      detail: `${ISSUER_REPORTED_LABEL} payout confirmed by the user on ${incentive.confirmedPayout.postedAt}. Projected value is excluded.`,
      source: "Issuer-reported · user confirmed",
      valueStatus: "user_attested",
      ...(ts ? { ts } : {}),
    });
  }
}
