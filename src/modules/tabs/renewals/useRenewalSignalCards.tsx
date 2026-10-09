import { useMemo } from "react";

import type { SignalCardProps } from "../../components/SignalCard.js";
import { fmt } from "../../utils.js";
import { getNegotiableMerchant } from "../../negotiation.js";
import { findRenewalForSignal } from "./signalReview";
import { getRenewalSignalDismissalId } from "./signalDismissals";
import {
  formatPercentIncrease,
  formatRenewalDueDate,
  signalRecencyValue,
  type AuditSavingsSignal,
  type MissedRewardDetail,
} from "./display";
import NegotiationPlaybookAction from "./NegotiationPlaybookAction";
import type { GroupedRenewalItem } from "./model.js";
import type { Renewal } from "../../../types/index.js";

type SubscriptionSignals = {
  trialConversions: AuditSavingsSignal[];
  priceHikes: AuditSavingsSignal[];
  zombieCandidates: AuditSavingsSignal[];
  bundleOpportunities: AuditSavingsSignal[];
};

interface RenewalSignalCardsInput {
  allItems: GroupedRenewalItem[];
  dismissAuditSignal: (signalId: string) => void;
  dismissedSignalIds: Record<string, boolean>;
  expectedChargeSignalCards: Array<SignalCardProps & { sort: number; date: string; id: string }>;
  missedRewardsMonthlyTotal: number;
  openRenewalNegotiation: (renewal: Renewal) => void;
  privacyMode: boolean;
  reviewAuditSignal: (signal: AuditSavingsSignal) => void;
  reviewBundleOpportunities: () => void;
  setShowBestCardChip: (next: boolean) => void;
  showBestCardChip: boolean;
  subscriptionSignals: SubscriptionSignals;
  topMissedRewardDetail: MissedRewardDetail | null;
}

/**
 * Builds the renewals audit feed.
 *
 * Every card is a dismissible signal: the id derives from the signal and its title
 * so a dismissal stays stable across re-renders, and cards order by explicit
 * priority first and recency second, so a newer low-priority signal never displaces
 * an older urgent one. Expected-charge candidates arrive already built from their
 * own controller rather than being derived a second time here.
 */
export function useRenewalSignalCards({
  allItems,
  dismissAuditSignal,
  dismissedSignalIds,
  expectedChargeSignalCards,
  missedRewardsMonthlyTotal,
  openRenewalNegotiation,
  privacyMode,
  reviewAuditSignal,
  reviewBundleOpportunities,
  setShowBestCardChip,
  showBestCardChip,
  subscriptionSignals,
  topMissedRewardDetail,
}: RenewalSignalCardsInput): SignalCardProps[] {
  return useMemo<SignalCardProps[]>(() => {

  const cards: Array<SignalCardProps & { sort: number; date: string; id: string }> = [];
  const addCard = (signal: AuditSavingsSignal, props: SignalCardProps, sort: number) => {
    const id = getRenewalSignalDismissalId(signal, String(props.title));
    if (dismissedSignalIds[id]) return;
    cards.push({ ...props, id, sort, date: signalRecencyValue(signal) });
  };

  cards.push(...expectedChargeSignalCards);

  for (const signal of subscriptionSignals.trialConversions) {
    const days = Number(signal.daysSinceConversion);
    const happened = Number.isFinite(days) && days >= 0;
    addCard(
      signal,
      {
        severity: happened ? "critical" : "warning",
        title: `${signal.providerName || "Trial"} ${happened ? "Converted" : "Conversion Pending"}`,
        description: `${signal.paidAmount != null ? `${fmt(signal.trialAmount || 0)} trial, now ${fmt(signal.paidAmount)} monthly` : "Trial billing changed"}${happened && Number.isFinite(days) ? ` · ${days} days ago` : ""}`,
        actionLabel: "Review",
        onAction: () => reviewAuditSignal(signal),
        onDismiss: () => dismissAuditSignal(getRenewalSignalDismissalId(signal, "trial-conversion")),
      },
      happened ? 0 : 2
    );
  }
  for (const signal of subscriptionSignals.priceHikes) {
    const pct = formatPercentIncrease(signal.pctIncrease);
    const renewal = findRenewalForSignal(signal, allItems);
    const negotiableMerchant = renewal ? getNegotiableMerchant(renewal.name) : null;
    const description = `${pct ? `${pct} higher` : "Higher charge"}${signal.previousMedianAmount != null && signal.currentAmount != null ? ` · ${fmt(signal.previousMedianAmount)} → ${fmt(signal.currentAmount)}` : ""}`;
    addCard(
      signal,
      {
        severity: "warning",
        title: `${signal.providerName || "Subscription"} Price Increased`,
        description,
        footer: renewal && negotiableMerchant
          ? <NegotiationPlaybookAction onClick={() => { openRenewalNegotiation(renewal); }} />
          : undefined,
        actionsBelow: Boolean(renewal && negotiableMerchant),
        actionLabel: "Review",
        onAction: () => reviewAuditSignal(signal),
        onDismiss: () => dismissAuditSignal(getRenewalSignalDismissalId(signal, "price-hike")),
      },
      1
    );
  }
  for (const signal of subscriptionSignals.zombieCandidates.filter((candidate) => candidate.confidence === "high")) {
    addCard(
      signal,
      {
        severity: "info",
        title: `${signal.providerName || "Subscription"} May Be Unused`,
        description: signal.lastActivityDate
          ? `Billing continues; last verified activity was ${formatRenewalDueDate(signal.lastActivityDate)}.`
          : `Billing continues with no verified activity in ${signal.lookbackDays || 90} days.`,
        actionLabel: "Review",
        onAction: () => reviewAuditSignal(signal),
        onDismiss: () => dismissAuditSignal(getRenewalSignalDismissalId(signal, "inactivity")),
      },
      3
    );
  }
  for (const signal of subscriptionSignals.bundleOpportunities || []) {
    addCard(
      signal,
      {
        severity: "info",
        title: `Bundle Opportunity: ${signal.bundleName || signal.providerName || "Service Bundle"}`,
        description:
          signal.currentMonthlyAmount != null && signal.serviceCount != null && signal.bundleMonthlyAmount != null && signal.savingsMonthlyAmount != null
            ? `You're paying ${fmt(signal.currentMonthlyAmount)} across ${signal.serviceCount} services. Bundle is about ${fmt(signal.bundleMonthlyAmount)}. Save ${fmt(signal.savingsMonthlyAmount)}/mo.`
            : "Review whether a bundle would lower monthly subscription spend.",
        actionLabel: "Review",
        onAction: reviewBundleOpportunities,
        onDismiss: () => dismissAuditSignal(getRenewalSignalDismissalId(signal, "bundle")),
      },
      4
    );
  }
  if (showBestCardChip && missedRewardsMonthlyTotal > 1) {
    cards.push({
      id: "missed-rewards",
      sort: 4,
      date: "",
      severity: "info",
      title: `${fmt(missedRewardsMonthlyTotal)} Missed Rewards This Month`,
      description: topMissedRewardDetail?.merchantName && topMissedRewardDetail?.optimalCard
        ? `Top opportunity: use ${topMissedRewardDetail.optimalCard} at ${topMissedRewardDetail.merchantName}.`
        : "Review card choices on recurring charges.",
      actionLabel: "Best Card",
      onAction: () => {
        setShowBestCardChip(true);
        if (topMissedRewardDetail?.merchantName) reviewAuditSignal({ providerName: topMissedRewardDetail.merchantName });
      },
    });
  }

  return cards
    .sort((left, right) => left.sort - right.sort || right.date.localeCompare(left.date))
    .map(({ sort: _sort, date: _date, id: _id, ...props }) => props);
  }, [
    allItems,
    dismissAuditSignal,
    dismissedSignalIds,
    expectedChargeSignalCards,
    missedRewardsMonthlyTotal,
    openRenewalNegotiation,
    privacyMode,
    reviewAuditSignal,
    reviewBundleOpportunities,
    setShowBestCardChip,
    showBestCardChip,
    subscriptionSignals,
    topMissedRewardDetail,
  ]);
}
