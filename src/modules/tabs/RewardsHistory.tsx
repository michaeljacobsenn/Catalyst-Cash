import { useEffect, useMemo, useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import { cancelCardIncentiveReminders } from "../cardIncentiveNotifications.js";
import { saveCardIncentives, type TrackedCardIncentive } from "../cardIncentives.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import { Clock, Trash2 } from "../icons";
import { usePrivacyMode } from "../privacyDisplay.js";
import {
  getEffectiveRewardOfferUsedValue,
  getManualRewardOfferUsedValue,
  isRewardOfferUtilized,
  type RewardOffer,
} from "../rewardOffers.js";
import {
  loadSignupBonusHistory,
  restoreExpiredSignupBonus,
  saveSignupBonusHistory,
  type SignupBonusHistoryEntry,
} from "../rewardsHistory.js";
import type { SignupBonus, SignupBonusProgress } from "../signupBonuses.js";
import { useToast } from "../Toast.js";
import { RewardsSectionDisclosureToggle, useRewardsSectionDisclosure } from "./RewardsSectionDisclosure.js";
import SignupBonusPayoutSheet from "./SignupBonusPayoutSheet.js";
import {
  buildHistoryItems,
  cardLabel,
  formatDate,
  formatMoney,
  formatRewardAmount,
  historyItemDate,
  historyStatusLabel,
  historyStatusTone,
  offerLabel,
  type HistoryCategory,
  type HistoryItem,
  type HistoryStatus,
} from "./rewardsHistoryModel.js";
import {
  rewardsCompactActionClusterStyle,
  rewardsCompactInlineActionStyle,
  rewardsCompactListStyle,
  rewardsCompactMetaStyle,
  rewardsCompactRecordFooterStyle,
  rewardsCompactRecordStyle,
  rewardsSectionBoundaryStyle,
  rewardsSectionHeaderStyle,
  rewardsSectionIconStyle,
  rewardsSectionStatusPillStyle,
  rewardsSectionTitleClusterStyle,
  rewardsSectionTitleContentStyle,
  rewardsSectionTitleStyle,
} from "./rewardsCompactRecords.js";
import { rewardsResponsiveHeaderStyle, rewardsResponsivePanelStyle } from "./rewardsResponsiveStyles.js";
import { useRewardsHistoryBonusActions } from "./useRewardsHistoryBonusActions.js";

interface RewardsHistoryProps {
  activeCreditCards: PortfolioCard[];
  signupBonuses: SignupBonus[];
  signupBonusProgress: SignupBonusProgress[];
  activeOffers: RewardOffer[];
  cardIncentives: TrackedCardIncentive[];
  customValuations?: CustomValuations;
  referenceDate?: Date;
  onSignupBonusesChange: (bonuses: SignupBonus[]) => boolean | Promise<boolean>;
  onActiveOffersChange: (offers: RewardOffer[]) => boolean | void;
}

interface HistoryCardFilterOption {
  id: string;
  label: string;
}

function historyCardFilterOption(item: HistoryItem, activeCreditCards: PortfolioCard[]): HistoryCardFilterOption {
  let cardId = "";
  let fallback = "Card";
  if (item.source === "tracked-bonus") {
    cardId = String(item.progress.bonus.cardId || "").trim();
    fallback = item.progress.bonus.cardName || "Card bonus";
  } else if (item.source === "archived-bonus") {
    cardId = String(item.entry.cardId || "").trim();
    fallback = item.entry.cardName || "Card bonus";
  } else if (item.source === "offer") {
    cardId = String(item.offer.cardId || "").trim();
    fallback = item.offer.cardName || "Any card";
  } else {
    cardId = String(item.incentive.cardId || "").trim();
    fallback = item.incentive.cardName || "Card incentive";
  }
  const normalizedFallback = String(fallback || "Card").trim().replace(/\s+/g, " ") || "Card";
  return {
    id: cardId ? `id:${cardId}` : `name:${normalizedFallback.toLowerCase()}`,
    label: cardId ? cardLabel(activeCreditCards, cardId, normalizedFallback) : normalizedFallback,
  };
}

export default function RewardsHistory({
  activeCreditCards,
  signupBonuses,
  signupBonusProgress,
  activeOffers,
  cardIncentives,
  customValuations,
  referenceDate = new Date(),
  onSignupBonusesChange,
  onActiveOffersChange,
}: RewardsHistoryProps) {
  const toast = useToast();
  const privacyMode = usePrivacyMode();
  const { expanded, toggleExpanded } = useRewardsSectionDisclosure("rewards-history", false);
  const [signupBonusHistory, setSignupBonusHistory] = useState<SignupBonusHistoryEntry[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<"all" | HistoryCategory>("all");
  const [cardFilter, setCardFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | HistoryStatus>("all");

  useEffect(() => {
    let cancelled = false;
    void loadSignupBonusHistory()
      .then((entries) => {
        if (!cancelled) setSignupBonusHistory(entries);
      })
      .catch(() => {
        if (!cancelled) setSignupBonusHistory([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const items = useMemo(
    () => buildHistoryItems({ signupBonusProgress, signupBonusHistory, activeOffers, cardIncentives, referenceDate }),
    [activeOffers, cardIncentives, referenceDate, signupBonusHistory, signupBonusProgress]
  );
  const cardOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const item of items) {
      const option = historyCardFilterOption(item, activeCreditCards);
      if (!options.has(option.id)) options.set(option.id, option.label);
    }
    return Array.from(options, ([id, label]) => ({ id, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [activeCreditCards, items]);
  const statusOptions = useMemo(
    () => Array.from(new Set(items.map((item) => item.status))),
    [items]
  );
  const visibleItems = items.filter((item) =>
    (categoryFilter === "all" || item.category === categoryFilter) &&
    (cardFilter === "all" || historyCardFilterOption(item, activeCreditCards).id === cardFilter) &&
    (statusFilter === "all" || item.status === statusFilter)
  );

  useEffect(() => {
    if (cardFilter !== "all" && !cardOptions.some((option) => option.id === cardFilter)) setCardFilter("all");
  }, [cardFilter, cardOptions]);

  useEffect(() => {
    if (statusFilter !== "all" && !statusOptions.includes(statusFilter)) setStatusFilter("all");
  }, [statusFilter, statusOptions]);

  const persistHistory = async (next: SignupBonusHistoryEntry[]) => {
    const saved = await saveSignupBonusHistory(next);
    setSignupBonusHistory(saved);
    return saved;
  };

  const {
    archivedPayoutBonus,
    archivedPayoutEntry,
    archiveTrackedBonus,
    closeArchivedPayout,
    deleteBonus,
    openArchivedPayout,
    removeArchivedPayoutConfirmation,
    restoreArchivedBonus,
    restoreTrackedBonus,
    saveArchivedPayoutConfirmation,
  } = useRewardsHistoryBonusActions({
    activeCreditCards,
    signupBonuses,
    signupBonusHistory,
    customValuations,
    onSignupBonusesChange,
    persistHistory,
  });

  const restoreOffer = (offer: RewardOffer) => {
    const nextOffer = {
      ...offer,
      expiresAt: null,
      usedValue: getManualRewardOfferUsedValue(offer, referenceDate) > 0 ? null : offer.usedValue ?? null,
      usedAt: getManualRewardOfferUsedValue(offer, referenceDate) > 0 ? null : offer.usedAt ?? null,
    };
    if (onActiveOffersChange(activeOffers.map((candidate) => candidate.id === offer.id ? nextOffer : candidate)) === false) {
      haptic.warning();
      toast.warning("Your current plan does not have room to reactivate this offer.");
      return;
    }
    haptic.selection();
    toast.success("Offer restored to active tracking");
  };

  const deleteOffer = (offer: RewardOffer) => {
    const label = offerLabel(offer);
    if (!window.confirm(`Permanently delete ${label}? This cannot be undone.`)) return;
    if (onActiveOffersChange(activeOffers.filter((candidate) => candidate.id !== offer.id)) === false) return;
    haptic.warning();
  };

  const restoreIncentive = async (incentive: TrackedCardIncentive) => {
    const now = new Date().toISOString();
    const reopen = incentive.status === "cancelled" || incentive.status === "missed";
    await saveCardIncentives(cardIncentives.map((candidate) => candidate.id === incentive.id
      ? {
          ...candidate,
          ...(reopen ? { status: "tracking" as const } : {}),
          archivedAt: undefined,
          updatedAt: now,
        }
      : candidate));
    haptic.selection();
    toast.success(reopen ? "Incentive tracking reopened" : "Incentive restored to tracking");
  };

  const deleteIncentive = async (incentive: TrackedCardIncentive) => {
    const payoutWarning = incentive.status === "received" ? " This also removes its confirmed payout from Value Proof." : "";
    if (!window.confirm(`Permanently delete ${incentive.cardName}?${payoutWarning} This cannot be undone.`)) return;
    await cancelCardIncentiveReminders(incentive.id).catch(() => undefined);
    await saveCardIncentives(cardIncentives.filter((candidate) => candidate.id !== incentive.id));
    haptic.warning();
  };

  const renderItem = (item: HistoryItem) => {
    let title = "Reward history";
    let subtitle = "";
    let detail = "";
    let identifier = "Rewards";
    let canRestore = false;
    if (item.source === "tracked-bonus") {
      const progress = item.progress;
      title = cardLabel(activeCreditCards, progress.bonus.cardId, progress.bonus.cardName || "Card bonus");
      subtitle = `${formatRewardAmount(progress.bonus.rewardAmount, progress.bonus.rewardCurrency, privacyMode)} welcome bonus`;
      detail = progress.bonus.payoutEvidence
        ? `${formatRewardAmount(progress.bonus.payoutEvidence.postedRewardAmount, progress.bonus.payoutEvidence.rewardCurrency, privacyMode)} posted ${formatDate(progress.bonus.payoutEvidence.postedAt)} · User Confirmed`
        : `${formatMoney(progress.totalSpend, privacyMode)} spent · ${formatMoney(progress.remainingSpend, privacyMode)} left · ${formatDate(progress.bonus.endDate)}`;
      identifier = progress.card?.institution || title;
      canRestore = progress.status === "expired";
    } else if (item.source === "archived-bonus") {
      title = item.entry.cardName;
      subtitle = `${formatRewardAmount(item.entry.rewardAmount, item.entry.rewardCurrency, privacyMode)} welcome bonus`;
      detail = item.entry.payoutEvidence
        ? `${formatRewardAmount(item.entry.payoutEvidence.postedRewardAmount, item.entry.payoutEvidence.rewardCurrency, privacyMode)} posted ${formatDate(item.entry.payoutEvidence.postedAt)} · User Confirmed`
        : `${formatMoney(item.entry.totalSpend, privacyMode)} spent · archived ${formatDate(item.entry.archivedAt)}`;
      identifier = title;
      canRestore = item.entry.status === "expired" && Boolean(restoreExpiredSignupBonus(item.entry));
    } else if (item.source === "offer") {
      title = offerLabel(item.offer);
      const used = getEffectiveRewardOfferUsedValue(item.offer, referenceDate);
      subtitle = used > 0 ? `${formatMoney(used, privacyMode)} used` : "Activated offer";
      detail = `${cardLabel(activeCreditCards, String(item.offer.cardId || ""), item.offer.cardName || "Any card")} · ${formatDate(item.offer.usedAt || item.offer.expiresAt)}`;
      identifier = title;
      canRestore = item.status === "expired" && !isRewardOfferUtilized(item.offer, referenceDate);
    } else {
      title = item.incentive.title || item.incentive.cardName;
      subtitle = item.incentive.confirmedPayout
        ? `${formatMoney(item.incentive.confirmedPayout.valueUsd, privacyMode)} confirmed payout`
        : `${item.incentive.cardName} · ${item.incentive.issuer}`;
      detail = `${item.incentive.archivedAt ? "Archived" : historyStatusLabel(item.status)} ${formatDate(historyItemDate(item))}`;
      identifier = item.incentive.issuer;
      canRestore = item.incentive.status !== "received" && (Boolean(item.incentive.archivedAt) || item.incentive.status === "cancelled" || item.incentive.status === "missed");
    }
    const tone = historyStatusTone(item.status);
    return (
      <div key={item.id} data-rewards-history-row={item.category} style={rewardsCompactRecordStyle}>
        <div style={{ display: "grid", gridTemplateColumns: "30px minmax(0, 1fr)", alignItems: "center", gap: 8 }}>
          <BrandMark
            identifier={identifier}
            kind={item.category === "offers" ? "merchant" : "institution"}
            size="sm"
            fallback={identifier}
            style={{
              width: 30,
              height: 30,
              minWidth: 30,
              minHeight: 30,
              borderRadius: 8,
            }}
          />
          <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
              <span style={{ color: T.text.primary, fontSize: 13, fontWeight: 900, lineHeight: 1.2 }}>{title}</span>
              <span style={{ color: tone, fontSize: 9, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.04em" }}>{historyStatusLabel(item.status)}</span>
            </div>
            <div style={{ ...rewardsCompactMetaStyle, color: T.text.secondary }}>{subtitle}</div>
          </div>
        </div>
        <div style={rewardsCompactRecordFooterStyle}>
          <div style={rewardsCompactMetaStyle}>{detail}</div>
          <div style={rewardsCompactActionClusterStyle}>
            {item.source === "tracked-bonus" ? (
              <button type="button" data-rewards-history-archive-bonus="true" onClick={() => void archiveTrackedBonus(item.progress)} style={rewardsCompactInlineActionStyle(item.status === "target_reached" ? T.status.green : T.text.secondary)}>
                {item.status === "received" ? "Archive Received Payout" : item.status === "target_reached" ? "Archive and Stop Reminder" : "Archive"}
              </button>
            ) : null}
            {item.source === "archived-bonus" && item.entry.status === "target_reached" ? (
              <button
                type="button"
                onClick={() => openArchivedPayout(item.entry.id)}
                style={rewardsCompactInlineActionStyle(T.status.green)}
              >
                {item.entry.payoutEvidence ? "Edit Payout" : "Confirm Payout"}
              </button>
            ) : null}
            {canRestore ? (
              <button
                type="button"
                onClick={() => {
                  if (item.source === "tracked-bonus") void restoreTrackedBonus(item.progress);
                  else if (item.source === "archived-bonus") void restoreArchivedBonus(item.entry);
                  else if (item.source === "offer") restoreOffer(item.offer);
                  else void restoreIncentive(item.incentive);
                }}
                style={rewardsCompactInlineActionStyle(T.accent.primary)}
              >
                Restore
              </button>
            ) : null}
            <button
              type="button"
              aria-label={`Permanently delete ${title}`}
              onClick={() => {
                if (item.category === "bonuses") void deleteBonus(item);
                else if (item.source === "offer") deleteOffer(item.offer);
                else if (item.source === "incentive") void deleteIncentive(item.incentive);
              }}
              style={{ ...rewardsCompactInlineActionStyle(T.status.red), display: "inline-flex", alignItems: "center", gap: 3 }}
            >
              <Trash2 size={11} /> Delete
            </button>
          </div>
        </div>
      </div>
    );
  };

  if (items.length === 0) return null;

  return (
    <section
      data-rewards-open-section="rewards-history"
      data-rewards-panel-card="rewards-history"
      style={{ ...rewardsSectionBoundaryStyle(10), ...rewardsResponsivePanelStyle }}
    >
      <div
        data-rewards-tracker-section-header="rewards-history"
        style={{
          ...rewardsSectionHeaderStyle,
          padding: "10px 0",
          borderLeft: "none",
          borderRight: "none",
          borderRadius: 0,
          background: "transparent",
          boxShadow: "none",
        }}
      >
        <div style={rewardsResponsiveHeaderStyle}>
          <RewardsSectionDisclosureToggle
            sectionId="rewards-history"
            label="Rewards History"
            expanded={expanded}
            onToggle={() => {
              toggleExpanded();
              haptic.selection();
            }}
          >
            <div style={rewardsSectionTitleClusterStyle}>
              <span style={{ ...rewardsSectionIconStyle(T.text.secondary), background: "transparent" }}>
                <Clock size={15} />
              </span>
              <div style={rewardsSectionTitleContentStyle}>
                <div style={rewardsSectionTitleStyle}>Rewards History</div>
                <span style={rewardsSectionStatusPillStyle(T.text.secondary)}>{items.length} records</span>
              </div>
            </div>
          </RewardsSectionDisclosureToggle>
        </div>
        {expanded ? (
          <div style={{ paddingLeft: 38, color: T.text.secondary, fontSize: 11, lineHeight: 1.4 }}>
            Completed, expired, used, and archived rewards stay here. User-confirmed payouts remain in the unverified Value Proof lane unless permanently deleted.
          </div>
        ) : null}
      </div>

      <div id="rewards-history-content" hidden={!expanded}>
        {expanded ? (
          <>
            {items.length > 0 ? (
              <div data-rewards-history-filters="true" style={{ display: "grid", gap: 7, paddingBottom: 6 }}>
                <div style={filterRailStyle} aria-label="Filter rewards history by category">
                  {(["all", "bonuses", "offers", "incentives"] as const).map((category) => (
                    <button key={category} type="button" aria-pressed={categoryFilter === category} onClick={() => setCategoryFilter(category)} style={filterButtonStyle(categoryFilter === category)}>
                      {{ all: "All", bonuses: "Bonuses", offers: "Offers", incentives: "Incentives" }[category]}
                    </button>
                  ))}
                </div>
                <div style={filterRailStyle} aria-label="Filter rewards history by card">
                  <button type="button" aria-pressed={cardFilter === "all"} onClick={() => setCardFilter("all")} style={filterButtonStyle(cardFilter === "all")}>All cards</button>
                  {cardOptions.map((option) => (
                    <button key={option.id} type="button" aria-pressed={cardFilter === option.id} onClick={() => setCardFilter(option.id)} style={filterButtonStyle(cardFilter === option.id)}>
                      {option.label}
                    </button>
                  ))}
                </div>
                <div style={filterRailStyle} aria-label="Filter rewards history by status">
                  <button type="button" aria-pressed={statusFilter === "all"} onClick={() => setStatusFilter("all")} style={filterButtonStyle(statusFilter === "all")}>All statuses</button>
                  {statusOptions.map((status) => (
                    <button key={status} type="button" aria-pressed={statusFilter === status} onClick={() => setStatusFilter(status)} style={filterButtonStyle(statusFilter === status)}>
                      {historyStatusLabel(status)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div data-rewards-history-list="true" style={rewardsCompactListStyle}>
              {visibleItems.map(renderItem)}
            </div>
            {items.length === 0 ? (
              <div style={{ padding: "10px 0", color: T.text.dim, fontSize: 11.5, lineHeight: 1.45 }}>
                Completed and expired rewards will appear here automatically.
              </div>
            ) : visibleItems.length === 0 ? (
              <div style={{ padding: "10px 0", color: T.text.dim, fontSize: 11.5 }}>No records match these filters.</div>
            ) : null}
          </>
        ) : null}
      </div>
      {archivedPayoutBonus && archivedPayoutEntry ? (
        <SignupBonusPayoutSheet
          key={`${archivedPayoutEntry.id}:${archivedPayoutEntry.payoutEvidence?.fingerprint || "pending"}`}
          bonus={archivedPayoutBonus}
          cardName={archivedPayoutEntry.cardName}
          onClose={closeArchivedPayout}
          onConfirm={saveArchivedPayoutConfirmation}
          {...(archivedPayoutEntry.payoutEvidence ? { onRemove: removeArchivedPayoutConfirmation } : {})}
        />
      ) : null}
    </section>
  );
}

const filterRailStyle = {
  display: "flex",
  gap: 6,
  overflowX: "auto",
  overscrollBehaviorX: "contain",
  scrollbarWidth: "none",
  paddingBottom: 1,
} as const;

function filterButtonStyle(selected: boolean) {
  return {
    minHeight: 27,
    padding: "0 8px",
    border: "none",
    borderBottom: `1px solid ${selected ? T.accent.primary : T.border.subtle}`,
    borderRadius: 0,
    background: "transparent",
    color: selected ? T.accent.primary : T.text.secondary,
    fontSize: 10,
    fontWeight: 850,
    whiteSpace: "nowrap",
    cursor: "pointer",
  } as const;
}
