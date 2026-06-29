import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import DatePickerField from "../DatePickerField.js";
import { trackFirstRewardOfferCreated, trackRewardOfferGateHit } from "../funnelAnalytics.js";
import { haptic } from "../haptics.js";
import { Check, ChevronUp, Edit3, Gift, Plus, Target, Trash2 } from "../icons";
import { formatPublicOfferTitle, getBrowseablePublicOffersForCards } from "../publicOffersCatalog.js";
import CatalogFreshnessPill, { getCatalogEntryFreshnessLabel, getCatalogFreshnessDate } from "../rewards/CatalogFreshnessPill.js";
import {
  getEffectiveRewardOfferUsedValue,
  getManualRewardOfferUsedValue,
  getRewardOfferPeriodLabel,
  getRewardOfferUsageWindow,
  getRewardOfferUtilizationTarget,
  hydrateRewardOffersWithTransactions,
  isRewardOfferActionable,
  isRewardOfferExpired,
  isRewardOfferStarted,
  isRewardOfferUtilized,
  normalizeRewardOffers,
} from "../rewardOffers.js";
import type { RewardOffer } from "../rewardOffers.js";
import {
  FREE_REWARD_OFFER_LIMIT,
  countsTowardFreeOfferSlot,
  getFreeRewardOfferGateDecision,
} from "../rewardOfferGate.js";
import type { FreeRewardOfferStage2Resolution } from "../rewardOfferGate.js";
import SearchableSelect from "../SearchableSelect.js";
import { useToast } from "../Toast.js";
import {
  rewardsEyebrowStyle,
  rewardsFormWellStyle,
  rewardsListRowStyle,
  rewardsMetricCellStyle,
  rewardsOpenSectionStyle,
} from "./rewardsSectionFrame.js";

const MAX_TRACKED_OFFERS = 20;
type BrowseablePublicOffer = ReturnType<typeof getBrowseablePublicOffersForCards>[number];

const OFFER_CATEGORIES = [
  { id: "dining", label: "Dining" },
  { id: "groceries", label: "Groceries" },
  { id: "gas", label: "Gas" },
  { id: "travel", label: "Travel" },
  { id: "online_shopping", label: "Online" },
  { id: "streaming", label: "Streaming" },
  { id: "drugstores", label: "Pharmacy" },
  { id: "shipping", label: "Shipping" },
  { id: "utilities", label: "Utilities" },
  { id: "catch-all", label: "Everywhere" },
];

interface RewardOffersPanelProps {
  activeCreditCards: PortfolioCard[];
  activeOffers: RewardOffer[];
  isNarrowPhone: boolean;
  transactions?: unknown[];
  proEnabled?: boolean;
  stage2Gate?: FreeRewardOfferStage2Resolution;
  gateTelemetryContext?: Record<string, unknown>;
  onChange: (offers: RewardOffer[]) => boolean | void;
  onUpgrade?: () => void;
}

const STAGE2_GATE_OFF: FreeRewardOfferStage2Resolution = {
  arm: "off",
  cohort: "stage2_off",
  stageEnabled: false,
  enrollment: null,
};
const FREE_OFFER_BLOCK_COPY = "Free tracks one active offer. Pro unlocks the full offer wallet.";
const GRANDFATHERED_OFFER_BLOCK_COPY = "Your existing offers stay available; add or reactivate more with Pro.";

const EMPTY_OFFER_FORM = {
  cardId: "",
  merchantName: "",
  category: "",
  percentBack: "",
  fixedValue: "",
  minSpend: "",
  maxReward: "",
  usedValue: "",
  startsAt: "",
  expiresAt: "",
  period: "once",
  periodLimit: "",
  notes: "",
};

const OFFER_PERIOD_OPTIONS = [
  { value: "once", label: "One-time" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "semiannual", label: "Semiannual" },
  { value: "annual", label: "Annual" },
];

function getTodayDateKey() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getYesterdayDateKey() {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatMoney(value: unknown) {
  const number = Number(value) || 0;
  return `$${Math.round(number).toLocaleString("en-US")}`;
}

function formatDate(value?: string | null) {
  if (!value) return "No expiry";
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return value;
  return formatIsoDateMmDdYyyy(value, value);
}

function formatCategoryLabel(value?: string | null) {
  const category = OFFER_CATEGORIES.find((item) => item.id === value);
  return category?.label || value || "Any category";
}

function formatOfferBenefit(offer: RewardOffer) {
  const percentBack = Number(offer.percentBack) || 0;
  const fixedValue = Number(offer.fixedValue) || 0;
  if (percentBack > 0 && fixedValue > 0) return `${percentBack}% back + ${formatMoney(fixedValue)}`;
  if (percentBack > 0) return `${percentBack}% back`;
  if (fixedValue > 0) return `${formatMoney(fixedValue)} back`;
  return "Offer value";
}

function confirmTrackerDelete(label: string) {
  return window.confirm(`Delete ${label}? This permanently removes the tracker from Rewards.`);
}

function formatWindowLabel(offer: RewardOffer) {
  const computedWindow = getRewardOfferUsageWindow(offer);
  const window = {
    startsAt: offer.usageWindowStartsAt || computedWindow.startsAt,
    endsAt: offer.usageWindowEndsAt || computedWindow.endsAt,
  };
  if (window.startsAt && window.endsAt && window.startsAt > window.endsAt) {
    if (offer.startsAt && offer.startsAt > window.endsAt) return `Starts ${formatDate(offer.startsAt)}`;
    if (offer.expiresAt && offer.expiresAt < window.startsAt) return `Ended ${formatDate(offer.expiresAt)}`;
  }
  if (window.startsAt && window.endsAt) return `${formatDate(window.startsAt)} to ${formatDate(window.endsAt)}`;
  if (window.startsAt) return `Starts ${formatDate(window.startsAt)}`;
  if (window.endsAt) return `Ends ${formatDate(window.endsAt)}`;
  return getRewardOfferPeriodLabel(offer);
}

export default function RewardOffersPanel({
  activeCreditCards,
  activeOffers,
  isNarrowPhone,
  transactions = [],
  proEnabled = false,
  stage2Gate = STAGE2_GATE_OFF,
  gateTelemetryContext = {},
  onChange,
  onUpgrade,
}: RewardOffersPanelProps) {
  const toast = useToast();
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [showBrowse, setShowBrowse] = useState(false);
  const [showAllOffers, setShowAllOffers] = useState(false);
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [offerStep, setOfferStep] = useState<0 | 1>(0);
  const [offerForm, setOfferForm] = useState(EMPTY_OFFER_FORM);
  const formRef = useRef<HTMLDivElement | null>(null);
  const activeOffersRef = useRef(activeOffers);
  activeOffersRef.current = activeOffers;
  const hydratedOffers = useMemo(
    () => hydrateRewardOffersWithTransactions(activeOffers, transactions as never[]),
    [activeOffers, transactions]
  );
  // Surface time-sensitive offers first: soonest expiry on top, undated offers last.
  const actionableOffers = hydratedOffers
    .filter((offer) => isRewardOfferActionable(offer))
    .sort((left, right) => {
      const leftExpiry = left.expiresAt || "";
      const rightExpiry = right.expiresAt || "";
      if (leftExpiry && rightExpiry) return leftExpiry.localeCompare(rightExpiry);
      if (leftExpiry) return -1;
      if (rightExpiry) return 1;
      return 0;
    });
  const retiredOffers = hydratedOffers.filter((offer) => !isRewardOfferActionable(offer));
  const activeOfferCount = actionableOffers.length;
  const retiredOfferCount = retiredOffers.length;
  const offerValueTotal = actionableOffers.reduce((sum, offer) => sum + (Number(offer.fixedValue) || Number(offer.maxReward) || 0), 0);
  const merchantOfferCount = actionableOffers.filter((offer) => String(offer.merchantName || "").trim()).length;
  const nextExpiringOffer = [...actionableOffers]
    .filter((offer) => offer.expiresAt)
    .sort((left, right) => String(left.expiresAt).localeCompare(String(right.expiresAt)))[0] || null;
  const visibleOffers = showAllOffers ? actionableOffers : actionableOffers.slice(0, 3);
  const visibleRetiredOffers = showAllOffers ? retiredOffers : retiredOffers.slice(0, 2);
  const catalogFreshnessDate = getCatalogFreshnessDate(new Date(), activeCreditCards);
  const cardGroups = useMemo(
    () => buildCardSelectionGroups(activeCreditCards, getShortCardLabel) as Array<{ label: string; cards: PortfolioCard[] }>,
    [activeCreditCards]
  );
  const cardOptions = useMemo(
    () => [
      { value: "", label: "Any card" },
      ...cardGroups.flatMap((group) =>
        group.cards.map((card) => ({
          value: String(card.id),
          label: getShortCardLabel(activeCreditCards, card) || card.name || "Card",
          group: group.label,
        }))
      ),
    ],
    [activeCreditCards, cardGroups]
  );
  const categoryOptions = useMemo(
    () => [
      { value: "", label: "Any category" },
      ...OFFER_CATEGORIES
        .map((category) => ({ value: category.id, label: category.label }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    ],
    []
  );
  const slotOccupyingOfferCount = hydratedOffers.filter((offer) => countsTowardFreeOfferSlot(offer)).length;

  const showFreeOfferGate = (grandfathered = slotOccupyingOfferCount > FREE_REWARD_OFFER_LIMIT) => {
    const message = grandfathered
      ? `${FREE_OFFER_BLOCK_COPY} ${GRANDFATHERED_OFFER_BLOCK_COPY}`
      : FREE_OFFER_BLOCK_COPY;
    haptic.warning();
    toast.warning(message, onUpgrade ? {
      action: {
        label: "See Pro",
        fn: () => onUpgrade(),
      },
    } : undefined);
    void trackRewardOfferGateHit({
      ...gateTelemetryContext,
      tier: "free",
      cohort: stage2Gate.cohort,
      experimentArm: stage2Gate.arm,
      surface: "rewards",
    });
  };

  const commitOfferMutation = ({
    beforeOffer = null,
    afterOffer = null,
    nextOffers,
    source = "manual",
    created = false,
  }: {
    beforeOffer?: RewardOffer | null;
    afterOffer?: RewardOffer | null;
    nextOffers: RewardOffer[];
    source?: "manual" | "catalog";
    created?: boolean;
  }) => {
    const referenceDate = new Date();
    const currentOffers = activeOffersRef.current;
    const hydratedCurrentOffers = hydrateRewardOffersWithTransactions(currentOffers, transactions as never[], referenceDate);
    const hydratedBeforeOffer = beforeOffer
      ? hydratedCurrentOffers.find((offer) => offer.id === beforeOffer.id) || beforeOffer
      : null;
    const hydratedAfterOffer = afterOffer
      ? hydrateRewardOffersWithTransactions([afterOffer], transactions as never[], referenceDate)[0] || afterOffer
      : null;
    const decision = getFreeRewardOfferGateDecision({
      beforeOffer: hydratedBeforeOffer,
      afterOffer: hydratedAfterOffer,
      allOffers: hydratedCurrentOffers,
      proEnabled,
      stageEnabled: stage2Gate.stageEnabled,
      referenceDate,
    });
    if (decision.blocked) {
      showFreeOfferGate(decision.grandfathered);
      return false;
    }
    if (onChange(nextOffers) === false) {
      showFreeOfferGate(decision.grandfathered);
      return false;
    }
    if (created) {
      void trackFirstRewardOfferCreated({
        ...gateTelemetryContext,
        source,
        cohort: stage2Gate.cohort,
      });
    }
    return true;
  };

  useEffect(() => {
    if (!showOfferForm) return undefined;
    const handle = window.setTimeout(() => {
      formRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 60);
    return () => window.clearTimeout(handle);
  }, [showOfferForm]);

  const resetForm = () => {
    setOfferForm(EMPTY_OFFER_FORM);
    setEditingOfferId(null);
    setOfferStep(0);
  };

  const startEditOffer = (offer: RewardOffer) => {
    setOfferForm({
      cardId: String(offer.cardId || ""),
      merchantName: String(offer.merchantName || ""),
      category: String(offer.category || ""),
      percentBack: offer.percentBack == null ? "" : String(offer.percentBack),
      fixedValue: offer.fixedValue == null ? "" : String(offer.fixedValue),
      minSpend: offer.minSpend == null ? "" : String(offer.minSpend),
      maxReward: offer.maxReward == null ? "" : String(offer.maxReward),
      usedValue: offer.usedValue == null ? "" : String(offer.usedValue),
      startsAt: String(offer.startsAt || ""),
      expiresAt: String(offer.expiresAt || ""),
      period: String(offer.period || "once"),
      periodLimit: offer.periodLimit == null ? "" : String(offer.periodLimit),
      notes: String(offer.notes || ""),
    });
    setEditingOfferId(offer.id);
    setOfferStep(0);
    setShowOfferForm(true);
    haptic.selection();
  };

  const saveOffer = () => {
    const currentOffers = activeOffersRef.current;
    // Adding a new offer at the cap previously dropped the oldest silently. Guard it instead.
    if (!editingOfferId && currentOffers.length >= MAX_TRACKED_OFFERS) {
      haptic.warning();
      toast.warning(`You're tracking the max of ${MAX_TRACKED_OFFERS} offers. Remove one to add another.`);
      return;
    }
    const card = activeCreditCards.find((candidate) => String(candidate.id) === offerForm.cardId);
    const existingOffer = editingOfferId ? currentOffers.find((offer) => offer.id === editingOfferId) : null;
    if (offerForm.startsAt && offerForm.expiresAt && offerForm.startsAt > offerForm.expiresAt) {
      haptic.warning();
      toast.warning("Start date must be before the end date.");
      return;
    }
    const manualUsedValue = offerForm.usedValue ? parseFloat(offerForm.usedValue) : null;
    const normalized = normalizeRewardOffers([{
      id: editingOfferId || `offer-${Date.now()}`,
      cardId: offerForm.cardId || null,
      cardName: card?.name || null,
      merchantName: offerForm.merchantName.trim() || null,
      category: offerForm.category || null,
      percentBack: offerForm.percentBack ? parseFloat(offerForm.percentBack) : null,
      fixedValue: offerForm.fixedValue ? parseFloat(offerForm.fixedValue) : null,
      minSpend: offerForm.minSpend ? parseFloat(offerForm.minSpend) : null,
      maxReward: offerForm.maxReward ? parseFloat(offerForm.maxReward) : null,
      usedValue: manualUsedValue,
      usedAt: manualUsedValue && manualUsedValue > 0 ? existingOffer?.usedAt || getTodayDateKey() : null,
      startsAt: offerForm.startsAt || null,
      expiresAt: offerForm.expiresAt || null,
      period: offerForm.period || null,
      periodLimit: offerForm.periodLimit ? parseFloat(offerForm.periodLimit) : null,
      notes: offerForm.notes.trim() || null,
    }])[0];
    if (!normalized) return;
    const nextOffers = editingOfferId
      ? currentOffers.map((offer) => (offer.id === editingOfferId ? normalized : offer))
      : [normalized, ...currentOffers].slice(0, MAX_TRACKED_OFFERS);
    if (!commitOfferMutation({
      beforeOffer: existingOffer || null,
      afterOffer: normalized,
      nextOffers,
      source: "manual",
      created: !editingOfferId,
    })) return;
    resetForm();
    setShowOfferForm(false);
    haptic.success();
  };

  // Public offers catalog (shipped via OTA, zero per-user cost). The user browses
  // these and one-taps "Track" instead of typing the form by hand. We keep the
  // catalog `pub:` id on the tracked offer so we can dedupe what's already added.
  const trackedOfferIds = useMemo(() => new Set(activeOffers.map((offer) => String(offer.id))), [activeOffers]);
  const browseableOffers = useMemo(() => {
    const catalog = getBrowseablePublicOffersForCards(activeCreditCards);
    return catalog.filter((offer) => !trackedOfferIds.has(String(offer.id)));
  }, [activeCreditCards, trackedOfferIds]);

  const trackCatalogOffer = (catalogOffer: BrowseablePublicOffer) => {
    const currentOffers = activeOffersRef.current;
    const catalogFreshness = catalogOffer as Record<string, unknown>;
    if (currentOffers.length >= MAX_TRACKED_OFFERS) {
      haptic.warning();
      toast.warning(`You're tracking the max of ${MAX_TRACKED_OFFERS} offers. Remove one to add another.`);
      return;
    }
    const normalized = normalizeRewardOffers([{
      id: catalogOffer.id,
      cardId: catalogOffer.matchedCardId ?? null,
      cardName: catalogOffer.matchedCardName ?? catalogOffer.cardName ?? null,
      merchantName: catalogOffer.merchantName ?? null,
      category: catalogOffer.category ?? null,
      percentBack: catalogOffer.percentBack ?? null,
      fixedValue: catalogOffer.fixedValue ?? null,
      minSpend: catalogOffer.minSpend ?? null,
      maxReward: catalogOffer.maxReward ?? null,
      usedValue: null,
      startsAt: catalogOffer.startsAt ?? null,
      expiresAt: catalogOffer.expiresAt ?? null,
      period: catalogOffer.period ?? null,
      periodLimit: catalogOffer.periodLimit ?? null,
      verifiedAt: catalogFreshness.verifiedAt ?? null,
      reviewedAt: catalogFreshness.reviewedAt ?? catalogFreshness.lastReviewed ?? null,
      notes: catalogOffer.notes ?? null,
    }])[0];
    if (!normalized) return;
    if (!commitOfferMutation({
      afterOffer: normalized,
      nextOffers: [normalized, ...currentOffers].slice(0, MAX_TRACKED_OFFERS),
      source: "catalog",
      created: true,
    })) return;
    setShowBrowse(false);
    haptic.success();
    const offerLabel = catalogOffer.merchantName || formatCategoryLabel(catalogOffer.category);
    toast.success(`Tracking ${offerLabel}`, {
      action: {
        label: "Undo",
        fn: () => {
          onChange(activeOffersRef.current.filter((item) => item.id !== normalized.id));
          haptic.selection();
        },
      },
    });
  };

  return (
    <section
      className="fade-in"
      data-rewards-open-section="activated-offers"
      data-rewards-panel-card="activated-offers"
      style={rewardsOpenSectionStyle(T.status.green, { gap: 12 })}
    >
      <div data-rewards-tracker-section-header="activated-offers" style={{ display: "grid", gap: 8, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, minWidth: 0 }}>
          <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={flatSectionIconStyle(T.status.green)}>
              <Target size={16} />
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
              <div style={rewardsEyebrowStyle()}>
                Activated offers
              </div>
              <span style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.green}24`, background: `${T.status.green}10`, color: T.status.green, fontSize: 9.5, fontWeight: 900 }}>
                Included
              </span>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, flexShrink: 0 }}>
            {browseableOffers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const nextShowBrowse = !showBrowse;
                  setShowBrowse(nextShowBrowse);
                  if (nextShowBrowse) {
                    if (showOfferForm) resetForm();
                    setShowOfferForm(false);
                  }
                  haptic.selection();
                }}
                aria-expanded={showBrowse}
                style={{
                  ...flatHeaderButtonStyle,
                  color: T.status.green,
                  borderBottomColor: `${T.status.green}50`,
                }}
              >
                {showBrowse ? <ChevronUp size={13} /> : <Gift size={13} />}
                {showBrowse ? "Close" : "Browse"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (!showOfferForm && stage2Gate.stageEnabled && !proEnabled && slotOccupyingOfferCount >= FREE_REWARD_OFFER_LIMIT) {
                  showFreeOfferGate();
                  return;
                }
                if (showOfferForm) resetForm();
                else {
                  setOfferStep(0);
                  setShowBrowse(false);
                }
                setShowOfferForm(!showOfferForm);
                haptic.selection();
              }}
              style={{
                ...flatHeaderButtonStyle,
                color: T.accent.primary,
                borderBottomColor: `${T.accent.primary}50`,
              }}
            >
              {showOfferForm ? "Close" : "Add"}
            </button>
          </div>
        </div>
        <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 950, color: T.text.primary, lineHeight: 1.08, letterSpacing: 0 }}>
            {activeOfferCount > 0 ? `${activeOfferCount} active ${activeOfferCount === 1 ? "offer" : "offers"}` : "Track activated offers"}
          </div>
          <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.45 }}>
            {proEnabled
              ? "Pro unlocks the full offer wallet. Add only activated offers you plan to use; Catalyst applies them when merchant, category, spend, and cap rules fit."
              : stage2Gate.stageEnabled
                ? "Free tracks one current or scheduled offer. Existing offers stay available; Pro unlocks the full offer wallet."
                : "Track activated offers you plan to use; Catalyst applies them when merchant, category, spend, and cap rules fit."}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 1 }}>
            <CatalogFreshnessPill cards={activeCreditCards} compact />
          </div>
          {activeOfferCount === 0 && (
            <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.35, fontStyle: "italic" }}>
              Activate in your card app first, then add the terms here.
            </div>
          )}
        </div>
      </div>

      {showBrowse && browseableOffers.length > 0 && (
        <div data-rewards-offer-browse="catalog" style={browseShellStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, display: "flex", alignItems: "center", gap: 6 }}>
              <Gift size={14} /> Popular offers to track
            </div>
            <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35, marginTop: 2 }}>
              One tap adds the terms. Activate it in your card app first, then confirm the details fit your account.
            </div>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            {browseableOffers.map((catalogOffer) => (
              <CatalogOfferRow
                key={catalogOffer.id}
                catalogOffer={catalogOffer}
                disabled={activeOffers.length >= MAX_TRACKED_OFFERS}
                onTrack={() => trackCatalogOffer(catalogOffer)}
              />
            ))}
          </div>
        </div>
      )}

      {activeOfferCount > 0 && (
        <div data-rewards-metric-grid="activated-offers" style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: isNarrowPhone ? 0 : 10 }}>
          {[
            { label: "Tracked value", value: offerValueTotal > 0 ? formatMoney(offerValueTotal) : "Variable", detail: offerValueTotal > 0 ? "fixed or capped" : "percent offers", tone: T.status.green },
            { label: "Direct matches", value: `${merchantOfferCount}`, detail: merchantOfferCount > 0 ? "merchant-specific" : "category-based", tone: merchantOfferCount > 0 ? T.accent.primary : T.text.dim },
            { label: "Next expiry", value: nextExpiringOffer ? formatDate(nextExpiringOffer.expiresAt) : "None", detail: nextExpiringOffer ? nextExpiringOffer.merchantName || formatCategoryLabel(nextExpiringOffer.category) : "no active expiry", tone: nextExpiringOffer ? T.status.amber : T.text.dim },
          ].map((metric) => (
            <div
              key={metric.label}
              data-rewards-metric-cell="activated-offers"
              style={rewardsMetricCellStyle(metric.tone)}
            >
              <div style={{ fontSize: 9, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: T.font.mono }}>
                {metric.label}
              </div>
              <div style={{ marginTop: 5, fontSize: 16, fontWeight: 950, color: metric.tone, lineHeight: 1.08, overflowWrap: "anywhere", fontFamily: T.font.mono }}>
                {metric.value}
              </div>
              <div style={{ marginTop: 4, fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35 }}>
                {metric.detail}
              </div>
            </div>
          ))}
        </div>
      )}

      {showOfferForm && (
        <div ref={formRef} style={formShellStyle}>
          <div style={formHeaderStyle}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>
                {editingOfferId ? "Edit activated offer" : "Add activated offer"}
              </div>
              <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35, marginTop: 2 }}>
                Add the merchant first, then the value terms. Dates and reset limits let synced transactions track usage automatically.
              </div>
            </div>
            <StepTabs step={offerStep} labels={["Where", "Terms"]} onChange={setOfferStep} />
          </div>
          {offerStep === 0 ? (
            <>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1.2fr) minmax(0, 1fr)", gap: 10 }}>
                <Field label="Card" hint="Choose the card where you activated the offer, or leave as any card.">
                  <SearchableSelect
                    options={cardOptions}
                    value={offerForm.cardId}
                    onChange={(cardId) => setOfferForm((prev) => ({ ...prev, cardId }))}
                    placeholder="Any card"
                    searchPlaceholder="Search cards"
                    forceSheet
                    buttonStyle={selectButtonStyle}
                  />
                </Field>
                <Field label="Merchant" hint="Use the store name when the offer is merchant-specific.">
                  <input value={offerForm.merchantName} onChange={(event) => setOfferForm((prev) => ({ ...prev, merchantName: event.target.value }))} placeholder="Target, Uber, Starbucks" aria-label="Offer merchant" style={inputStyle} />
                </Field>
              </div>
              <Field label="Category">
                <SearchableSelect
                  options={categoryOptions}
                  value={offerForm.category}
                  onChange={(category) => setOfferForm((prev) => ({ ...prev, category }))}
                  placeholder="Any category"
                  searchPlaceholder="Search categories"
                  forceSheet
                  buttonStyle={selectButtonStyle}
                />
              </Field>
              <div style={splitActionRowStyle}>
                <button type="button" onClick={() => { setOfferStep(1); haptic.selection(); }} style={primaryActionStyle}>
                  Continue
                </button>
                <button type="button" onClick={() => { resetForm(); setShowOfferForm(false); haptic.selection(); }} style={dangerActionStyle}>
                  Close
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: 10 }}>
                <Field label="Percent back">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.percentBack} onChange={(event) => setOfferForm((prev) => ({ ...prev, percentBack: event.target.value }))} placeholder="10" aria-label="Offer percent back" style={compactInputStyle} />
                </Field>
                <Field label="Dollar back">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.fixedValue} onChange={(event) => setOfferForm((prev) => ({ ...prev, fixedValue: event.target.value }))} placeholder="15" aria-label="Offer fixed reward" style={compactInputStyle} />
                </Field>
                <Field label="Minimum spend">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.minSpend} onChange={(event) => setOfferForm((prev) => ({ ...prev, minSpend: event.target.value }))} placeholder="75" aria-label="Offer minimum spend" style={compactInputStyle} />
                </Field>
                <Field label="Max reward">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.maxReward} onChange={(event) => setOfferForm((prev) => ({ ...prev, maxReward: event.target.value }))} placeholder="20" aria-label="Offer maximum reward" style={compactInputStyle} />
                </Field>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 0.9fr) minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
                <Field label="Resets">
                  <SearchableSelect
                    options={OFFER_PERIOD_OPTIONS}
                    value={offerForm.period}
                    onChange={(period) => setOfferForm((prev) => ({ ...prev, period }))}
                    placeholder="One-time"
                    searchPlaceholder="Search periods"
                    forceSheet
                    buttonStyle={selectButtonStyle}
                  />
                </Field>
                <Field label="Limit each reset" hint="Use this for monthly, quarterly, or semiannual caps.">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.periodLimit} onChange={(event) => setOfferForm((prev) => ({ ...prev, periodLimit: event.target.value }))} placeholder="10" aria-label="Offer limit each reset period" style={compactInputStyle} />
                </Field>
                <Field label="Manual used this window">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.usedValue} onChange={(event) => setOfferForm((prev) => ({ ...prev, usedValue: event.target.value }))} placeholder="0" aria-label="Offer reward already used" style={compactInputStyle} />
                </Field>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 0.8fr) minmax(0, 0.8fr) minmax(0, 1.2fr)", gap: 10 }}>
                <Field label="Start date">
                  <DatePickerField value={offerForm.startsAt} onChange={(startsAt) => setOfferForm((prev) => ({ ...prev, startsAt }))} placeholder="Optional" ariaLabel="Offer start date" title="Select offer start date" style={inputStyle} />
                </Field>
                <Field label="End date">
                  <DatePickerField value={offerForm.expiresAt} onChange={(expiresAt) => setOfferForm((prev) => ({ ...prev, expiresAt }))} placeholder="Optional" ariaLabel="Offer end date" title="Select offer end date" style={inputStyle} />
                </Field>
                <Field label="Note">
                  <input value={offerForm.notes} onChange={(event) => setOfferForm((prev) => ({ ...prev, notes: event.target.value }))} placeholder="Online only, in-app offer, one-time use" aria-label="Offer note" style={inputStyle} />
                </Field>
              </div>
              <div style={formActionRowStyle}>
                <button type="button" onClick={() => { setOfferStep(0); haptic.selection(); }} style={secondaryActionStyle}>
                  Back
                </button>
                <button type="button" onClick={saveOffer} style={primaryActionStyle}>
                  {editingOfferId ? "Save changes" : "Save offer"}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {activeOfferCount > 0 && (
        <div data-rewards-list="activated-offers" style={{ display: "grid", gap: 10 }}>
          {visibleOffers.map((offer) => (
            <SavedOfferCard
              key={offer.id}
              offer={offer}
              activeCreditCards={activeCreditCards}
              onEdit={() => startEditOffer(offer)}
              onMarkUsed={() => {
                const target = getRewardOfferUtilizationTarget(offer) || Number(offer.fixedValue) || Number(offer.maxReward) || 0;
                const previousUsedValue = offer.usedValue ?? null;
                const previousUsedAt = offer.usedAt ?? null;
                const currentOffers = activeOffersRef.current;
                const beforeOffer = currentOffers.find((item) => item.id === offer.id) || offer;
                const afterOffer = { ...beforeOffer, usedValue: target || 1, usedAt: getTodayDateKey() };
                if (!commitOfferMutation({
                  beforeOffer,
                  afterOffer,
                  nextOffers: currentOffers.map((item) => item.id === offer.id ? afterOffer : item),
                })) return;
                haptic.success();
                const offerLabel = offer.merchantName || formatCategoryLabel(offer.category);
                toast.success(`Marked ${offerLabel} used`, {
                  action: {
                    label: "Undo",
                    fn: () => {
                      const latestOffers = activeOffersRef.current;
                      const latestOffer = latestOffers.find((item) => item.id === offer.id);
                      if (!latestOffer) return;
                      const restoredOffer = { ...latestOffer, usedValue: previousUsedValue, usedAt: previousUsedAt };
                      if (!commitOfferMutation({
                        beforeOffer: latestOffer,
                        afterOffer: restoredOffer,
                        nextOffers: latestOffers.map((item) => item.id === offer.id ? restoredOffer : item),
                      })) return;
                      haptic.selection();
                    },
                  },
                });
              }}
              onMarkUnused={getManualRewardOfferUsedValue(offer) > 0 ? () => {
                const previousUsedValue = offer.usedValue ?? null;
                const previousUsedAt = offer.usedAt ?? null;
                const currentOffers = activeOffersRef.current;
                const beforeOffer = currentOffers.find((item) => item.id === offer.id) || offer;
                const afterOffer = { ...beforeOffer, usedValue: null, usedAt: null };
                if (!commitOfferMutation({
                  beforeOffer,
                  afterOffer,
                  nextOffers: currentOffers.map((item) => item.id === offer.id ? afterOffer : item),
                })) return;
                haptic.selection();
                const offerLabel = offer.merchantName || formatCategoryLabel(offer.category);
                toast.success(`Marked ${offerLabel} unused`, {
                  action: {
                    label: "Undo",
                    fn: () => {
                      const latestOffers = activeOffersRef.current;
                      const latestOffer = latestOffers.find((item) => item.id === offer.id);
                      if (!latestOffer) return;
                      const restoredOffer = { ...latestOffer, usedValue: previousUsedValue, usedAt: previousUsedAt };
                      if (!commitOfferMutation({
                        beforeOffer: latestOffer,
                        afterOffer: restoredOffer,
                        nextOffers: latestOffers.map((item) => item.id === offer.id ? restoredOffer : item),
                      })) return;
                      haptic.selection();
                    },
                  },
                });
              } : null}
              onMarkExpired={() => {
                const previousExpiresAt = offer.expiresAt ?? null;
                const previousStartsAt = offer.startsAt ?? null;
                const currentOffers = activeOffersRef.current;
                const beforeOffer = currentOffers.find((item) => item.id === offer.id) || offer;
                const afterOffer = { ...beforeOffer, startsAt: previousStartsAt || beforeOffer.startsAt || null, expiresAt: getYesterdayDateKey() };
                if (!commitOfferMutation({
                  beforeOffer,
                  afterOffer,
                  nextOffers: currentOffers.map((item) => item.id === offer.id ? afterOffer : item),
                })) return;
                haptic.warning();
                const offerLabel = offer.merchantName || formatCategoryLabel(offer.category);
                toast.success(`Moved ${offerLabel} to expired`, {
                  action: {
                    label: "Undo",
                    fn: () => {
                      const latestOffers = activeOffersRef.current;
                      const latestOffer = latestOffers.find((item) => item.id === offer.id);
                      if (!latestOffer) return;
                      const restoredOffer = { ...latestOffer, expiresAt: previousExpiresAt };
                      if (!commitOfferMutation({
                        beforeOffer: latestOffer,
                        afterOffer: restoredOffer,
                        nextOffers: latestOffers.map((item) => item.id === offer.id ? restoredOffer : item),
                      })) return;
                      haptic.selection();
                    },
                  },
                });
              }}
              onArchive={null}
              onRemove={() => {
                const offerLabel = offer.merchantName || formatCategoryLabel(offer.category);
                if (!confirmTrackerDelete(offerLabel)) return;
                const currentOffers = activeOffersRef.current;
                if (!commitOfferMutation({
                  beforeOffer: currentOffers.find((item) => item.id === offer.id) || offer,
                  nextOffers: currentOffers.filter((item) => item.id !== offer.id),
                })) return;
                haptic.warning();
              }}
              catalogFreshnessDate={catalogFreshnessDate}
            />
          ))}
          {activeOfferCount > visibleOffers.length && (
            <button type="button" onClick={() => setShowAllOffers(true)} style={smallSecondaryButtonStyle}>
              Show {activeOfferCount - visibleOffers.length} more offers
            </button>
          )}
        </div>
      )}
      {retiredOfferCount > 0 && (
        <div data-rewards-list="retired-offers" style={{ display: "grid", gap: 10 }}>
          <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: T.font.mono }}>
            Expired & completed
          </div>
          {visibleRetiredOffers.map((offer) => (
            <SavedOfferCard
              key={offer.id}
              offer={offer}
              activeCreditCards={activeCreditCards}
              onEdit={() => startEditOffer(offer)}
              onMarkUsed={null}
              onMarkUnused={getManualRewardOfferUsedValue(offer) > 0 ? () => {
                const previousUsedValue = offer.usedValue ?? null;
                const previousUsedAt = offer.usedAt ?? null;
                const currentOffers = activeOffersRef.current;
                const beforeOffer = currentOffers.find((item) => item.id === offer.id) || offer;
                const afterOffer = { ...beforeOffer, usedValue: null, usedAt: null };
                if (!commitOfferMutation({
                  beforeOffer,
                  afterOffer,
                  nextOffers: currentOffers.map((item) => item.id === offer.id ? afterOffer : item),
                })) return;
                haptic.selection();
                const offerLabel = offer.merchantName || formatCategoryLabel(offer.category);
                toast.success(`Marked ${offerLabel} unused`, {
                  action: {
                    label: "Undo",
                    fn: () => {
                      const latestOffers = activeOffersRef.current;
                      const latestOffer = latestOffers.find((item) => item.id === offer.id);
                      if (!latestOffer) return;
                      const restoredOffer = { ...latestOffer, usedValue: previousUsedValue, usedAt: previousUsedAt };
                      if (!commitOfferMutation({
                        beforeOffer: latestOffer,
                        afterOffer: restoredOffer,
                        nextOffers: latestOffers.map((item) => item.id === offer.id ? restoredOffer : item),
                      })) return;
                      haptic.selection();
                    },
                  },
                });
              } : null}
              onMarkExpired={null}
              onArchive={() => {
                const currentOffers = activeOffersRef.current;
                const archivedIndex = currentOffers.findIndex((item) => item.id === offer.id);
                const archivedOffer = currentOffers[archivedIndex] || offer;
                if (!commitOfferMutation({
                  beforeOffer: archivedOffer,
                  nextOffers: currentOffers.filter((item) => item.id !== offer.id),
                })) return;
                haptic.success();
                const offerLabel = offer.merchantName || formatCategoryLabel(offer.category);
                toast.success(`Archived ${offerLabel}`, {
                  action: {
                    label: "Undo",
                    fn: () => {
                      const latestOffers = activeOffersRef.current;
                      if (latestOffers.some((item) => item.id === archivedOffer.id)) return;
                      const restoredOffers = [...latestOffers];
                      restoredOffers.splice(Math.max(0, archivedIndex), 0, archivedOffer);
                      if (!commitOfferMutation({
                        afterOffer: archivedOffer,
                        nextOffers: restoredOffers,
                      })) return;
                      haptic.selection();
                    },
                  },
                });
              }}
              onRemove={() => {
                const offerLabel = offer.merchantName || formatCategoryLabel(offer.category);
                if (!confirmTrackerDelete(offerLabel)) return;
                const currentOffers = activeOffersRef.current;
                if (!commitOfferMutation({
                  beforeOffer: currentOffers.find((item) => item.id === offer.id) || offer,
                  nextOffers: currentOffers.filter((item) => item.id !== offer.id),
                })) return;
                haptic.warning();
              }}
              catalogFreshnessDate={catalogFreshnessDate}
            />
          ))}
          {!showAllOffers && retiredOfferCount > visibleRetiredOffers.length ? (
            <button type="button" onClick={() => setShowAllOffers(true)} style={smallSecondaryButtonStyle}>
              Show {retiredOfferCount - visibleRetiredOffers.length} more expired items
            </button>
          ) : null}
        </div>
      )}
      {showAllOffers && (activeOfferCount > 3 || retiredOfferCount > 2) && (
        <button type="button" onClick={() => setShowAllOffers(false)} style={smallSecondaryButtonStyle}>
          Show fewer offers
        </button>
      )}
    </section>
  );
}

function StepTabs({ step, labels, onChange }: { step: 0 | 1; labels: string[]; onChange: (step: 0 | 1) => void }) {
  return (
    <div style={stepTabsStyle} role="tablist" aria-label="Offer form steps">
      {labels.map((label, index) => {
        const tabStep = index as 0 | 1;
        const active = step === tabStep;
        return (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              onChange(tabStep);
              haptic.selection();
            }}
            style={{
              ...stepTabStyle,
              background: active ? `${T.status.green}18` : "transparent",
              color: active ? T.status.green : T.text.dim,
              borderColor: active ? `${T.status.green}34` : "transparent",
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label style={{ display: "grid", gap: 5, minWidth: 0 }}>
      <span style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em" }}>
        {label}
      </span>
      {children}
      {hint ? <span style={{ fontSize: 10, color: T.text.dim, lineHeight: 1.35 }}>{hint}</span> : null}
    </label>
  );
}

function SavedOfferCard({
  offer,
  activeCreditCards,
  onEdit,
  onMarkUsed,
  onMarkUnused,
  onMarkExpired,
  onArchive,
  onRemove,
  catalogFreshnessDate,
}: {
  offer: RewardOffer;
  activeCreditCards: PortfolioCard[];
  onEdit: () => void;
  onMarkUsed: (() => void) | null;
  onMarkUnused: (() => void) | null;
  onMarkExpired: (() => void) | null;
  onArchive: (() => void) | null;
  onRemove: () => void;
  catalogFreshnessDate?: string | null;
}) {
  const card = activeCreditCards.find((candidate) => String(candidate.id) === String(offer.cardId || ""));
  const cardName = card ? getShortCardLabel(activeCreditCards, card) || card.name : offer.cardName || "Any card";
  const target = offer.merchantName || formatCategoryLabel(offer.category);
  const minSpend = Number(offer.minSpend) > 0 ? `Min ${formatMoney(offer.minSpend)}` : "No minimum";
  const maxReward = Number(offer.maxReward) > 0 ? `Cap ${formatMoney(offer.maxReward)}` : "No cap";
  const expired = isRewardOfferExpired(offer);
  const started = isRewardOfferStarted(offer);
  const utilized = isRewardOfferUtilized(offer);
  const statusTone = expired ? T.status.red : !started ? T.status.amber : utilized ? T.status.green : T.status.purple;
  const statusLabel = expired ? "Expired" : !started ? "Scheduled" : utilized ? "Used" : "Active";
  const manualUsedValue = getManualRewardOfferUsedValue(offer);
  const autoTrackedValue = Math.max(0, Number(offer.autoTrackedValue) || 0);
  const autoTrackedCount = Math.max(0, Number(offer.autoTrackedTransactionCount) || 0);
  const usedValue = getEffectiveRewardOfferUsedValue(offer);
  const utilizationTarget = getRewardOfferUtilizationTarget(offer);
  const categoryLabel = formatCategoryLabel(offer.category);
  const ruleParts = [formatWindowLabel(offer), minSpend !== "No minimum" ? minSpend : "", maxReward !== "No cap" ? maxReward : ""].filter(Boolean);
  const usageProgress = utilizationTarget > 0 ? Math.min(100, Math.max(0, (usedValue / utilizationTarget) * 100)) : 0;
  const metaParts = [cardName, categoryLabel, ...ruleParts].filter((part) => String(part || "").trim());
  const freshnessLabel = getCatalogEntryFreshnessLabel(offer as unknown as Record<string, unknown>, catalogFreshnessDate);
  const showNotes = Boolean(offer.notes && !isAutoCatalogOfferNote(offer.notes));

  return (
    <div data-rewards-list-row="activated-offer" style={compactOfferRowStyle}>
      <div style={{ display: "grid", gridTemplateColumns: "28px minmax(0, 1fr) auto", alignItems: "start", gap: 8 }}>
        <BrandMark identifier={target} kind="merchant" size="sm" fallback={target} style={{ width: 26, height: 26, minWidth: 26, minHeight: 26, borderRadius: 8 }} />
        <div style={{ minWidth: 0, display: "grid", gap: 4 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 7, minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13.5, fontWeight: 950, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>
              {target}
            </span>
            <span style={{ fontSize: 11.5, fontWeight: 900, color: T.status.green, lineHeight: 1.15 }}>
              {formatOfferBenefit(offer)}
            </span>
            <span style={{ padding: "2px 7px", borderRadius: 999, border: `1px solid ${statusTone}28`, background: "transparent", color: statusTone, fontSize: 9.5, fontWeight: 900, whiteSpace: "nowrap", lineHeight: 1.35 }}>
              {statusLabel}
            </span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 7px", fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35, minWidth: 0 }}>
            {metaParts.map((part, index) => (
              <span key={`${part}-${index}`} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                {part}
                {index < metaParts.length - 1 ? <span aria-hidden="true" style={{ color: T.text.dim, marginLeft: 7 }}>·</span> : null}
              </span>
            ))}
            {freshnessLabel ? (
              <span style={{ minWidth: 0, overflowWrap: "anywhere", color: T.text.dim }}>
                {metaParts.length > 0 ? <span aria-hidden="true" style={{ color: T.text.dim, marginRight: 7 }}>·</span> : null}
                {freshnessLabel}
              </span>
            ) : null}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3, flexShrink: 0, flexWrap: "wrap" }}>
          {onMarkUsed ? (
            <button type="button" onClick={onMarkUsed} style={markUsedInlineButtonStyle}>
              Mark Used
            </button>
          ) : null}
          {onMarkUnused ? (
            <button type="button" onClick={onMarkUnused} style={markUnusedInlineButtonStyle}>
              Mark Unused
            </button>
          ) : null}
          {onMarkExpired ? (
            <button type="button" onClick={onMarkExpired} style={markExpiredInlineButtonStyle}>
              Expire
            </button>
          ) : null}
          {onArchive ? (
            <button type="button" onClick={onArchive} style={markUsedInlineButtonStyle}>
              Archive
            </button>
          ) : null}
          <IconButton label="Edit offer" onClick={onEdit}><Edit3 size={14} /></IconButton>
          <IconButton label="Remove offer" onClick={onRemove}><Trash2 size={14} /></IconButton>
        </div>
      </div>
      {expired || utilized ? (
        <div style={{ fontSize: 10.5, color: statusTone, lineHeight: 1.35 }}>
          {expired ? "Expired. Edit the date if the issuer renewed it." : "Fully used. Archive after the issuer credit posts."}
        </div>
      ) : null}
      {!expired && !started ? (
        <div style={{ fontSize: 10.5, color: statusTone, lineHeight: 1.35 }}>
          Starts in a future benefit window. Synced transactions will count after the start date.
        </div>
      ) : null}
      {utilizationTarget > 0 || usedValue > 0 ? (
        <div style={{ display: "grid", gap: 4 }}>
          {utilizationTarget > 0 ? (
            <div aria-hidden="true" style={{ height: 3, borderRadius: 999, background: T.border.subtle, overflow: "hidden" }}>
              <div style={{ width: `${usageProgress}%`, height: "100%", borderRadius: 999, background: usedValue >= utilizationTarget ? T.status.green : T.accent.primary }} />
            </div>
          ) : null}
          <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35 }}>
            Used {formatMoney(usedValue)}{utilizationTarget > 0 ? ` of ${formatMoney(utilizationTarget)}` : ""}
            {autoTrackedValue > 0 ? ` · Auto-tracked ${formatMoney(autoTrackedValue)} from ${autoTrackedCount} synced ${autoTrackedCount === 1 ? "transaction" : "transactions"}` : ""}
            {manualUsedValue > 0 && autoTrackedValue > 0 ? ` · Manual ${formatMoney(manualUsedValue)}` : ""}
          </div>
        </div>
      ) : null}
      {showNotes ? <div style={compactOfferNoteStyle}>{offer.notes}</div> : null}
    </div>
  );
}

function isAutoCatalogOfferNote(note: unknown) {
  const normalized = String(note || "").trim().toLowerCase();
  if (!normalized) return false;
  return normalized.startsWith("public ") || normalized.includes("verify current terms");
}

function CatalogOfferRow({
  catalogOffer,
  disabled,
  onTrack,
}: {
  catalogOffer: BrowseablePublicOffer;
  disabled: boolean;
  onTrack: () => void;
}) {
  const target = catalogOffer.merchantName || formatCategoryLabel(catalogOffer.category);
  const benefit = formatOfferBenefit(catalogOffer as unknown as RewardOffer);
  const cardLabel = catalogOffer.matchedCardName || catalogOffer.cardName || "Vault card";
  const freshnessLabel = getCatalogEntryFreshnessLabel(catalogOffer as Record<string, unknown>, getCatalogFreshnessDate());
  return (
    <div data-rewards-list-row="catalog-offer" style={catalogBrowseRowStyle(T.status.green)}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <BrandMark identifier={target} kind="merchant" size="sm" fallback={target} style={{ width: 28, height: 28, minWidth: 28, minHeight: 28, borderRadius: 8 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>{formatPublicOfferTitle(catalogOffer.title) || target}</div>
            <div style={{ fontSize: 10.5, fontWeight: 850, color: T.status.green, marginTop: 2 }}>
              {benefit} · {formatCategoryLabel(catalogOffer.category)}
            </div>
            <div style={{ fontSize: 10, color: T.text.dim, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Applies to {cardLabel}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onTrack}
          disabled={disabled}
          aria-label={`Track ${target}`}
          style={{
            minHeight: 30,
            padding: "0 10px",
            borderRadius: 8,
            border: `1px solid ${disabled ? T.border.default : `${T.status.green}40`}`,
            background: disabled ? `${T.bg.surface}80` : `${T.status.green}10`,
            color: disabled ? T.text.dim : T.status.green,
            fontSize: 11,
            fontWeight: 900,
            cursor: disabled ? "not-allowed" : "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            flexShrink: 0,
            opacity: disabled ? 0.6 : 1,
          }}
        >
          <Plus size={13} /> Track
        </button>
      </div>
      {catalogOffer.notes || freshnessLabel ? (
        <div style={catalogBrowseNoteStyle}>
          <Check size={11} style={{ flexShrink: 0, color: T.text.dim }} />
          <span>{freshnessLabel}{freshnessLabel && catalogOffer.notes ? ". " : ""}{catalogOffer.notes || ""}</span>
        </div>
      ) : null}
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, padding: 0, borderRadius: 0, border: "none", borderBottom: `1px solid ${T.border.subtle}`, background: "transparent", color: T.text.secondary, display: "grid", placeItems: "center", cursor: "pointer" }}>
      {children}
    </button>
  );
}

const formShellStyle = {
  ...rewardsFormWellStyle(),
  borderRadius: 0,
  border: "none",
  borderTop: `1px solid ${T.accent.primary}34`,
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  boxShadow: "none",
  padding: "14px 0",
} as const;

const browseShellStyle = {
  display: "grid",
  gap: 10,
  padding: "11px 0 11px 11px",
  border: "none",
  borderLeft: `3px solid ${T.status.green}66`,
  borderRadius: 8,
  background: `${T.status.green}06`,
} as const;

const catalogBrowseRowStyle = (tone: string) => ({
  ...rewardsListRowStyle(),
  gap: 7,
  padding: "9px 0",
  borderTop: `1px solid ${tone}18`,
  borderRadius: 0,
  background: "transparent",
  boxShadow: "none",
} as const);

const catalogBrowseNoteStyle = {
  fontSize: 10,
  color: T.text.secondary,
  lineHeight: 1.4,
  display: "flex",
  alignItems: "flex-start",
  gap: 5,
  paddingTop: 7,
  borderTop: `1px solid ${T.border.subtle}`,
} as const;

const flatSectionIconStyle = (color: string) => ({
  width: 22,
  height: 22,
  color,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  marginTop: 1,
} as const);

const flatHeaderButtonStyle = {
  minHeight: 30,
  padding: "0 2px",
  borderRadius: 0,
  border: "none",
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  fontSize: 12,
  fontWeight: 900,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
} as const;

const compactOfferRowStyle = {
  ...rewardsListRowStyle(),
  gap: 7,
  padding: "10px 0 11px 10px",
  borderLeft: `3px solid ${T.status.green}5A`,
  borderTop: `1px solid ${T.border.subtle}`,
  background: "transparent",
} as const;

const compactOfferNoteStyle = {
  fontSize: 10.5,
  color: T.text.secondary,
  lineHeight: 1.4,
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
} as const;

const markUsedInlineButtonStyle = {
  minHeight: 30,
  padding: "0 8px",
  borderRadius: 0,
  border: "none",
  borderBottom: `1px solid ${T.status.green}50`,
  background: "transparent",
  color: T.status.green,
  fontSize: 10.5,
  fontWeight: 900,
  cursor: "pointer",
  whiteSpace: "nowrap",
} as const;

const markUnusedInlineButtonStyle = {
  ...markUsedInlineButtonStyle,
  borderBottomColor: `${T.status.red}50`,
  color: T.status.red,
} as const;

const markExpiredInlineButtonStyle = {
  ...markUsedInlineButtonStyle,
  borderBottomColor: `${T.status.amber}50`,
  color: T.status.amber,
} as const;

const formHeaderStyle = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "start",
  gap: 10,
} as const;

const stepTabsStyle = {
  minHeight: 30,
  padding: 0,
  borderRadius: 0,
  border: "none",
  borderTop: `1px solid ${T.border.subtle}`,
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  display: "flex",
  alignItems: "center",
  gap: 3,
} as const;

const stepTabStyle = {
  minHeight: 24,
  padding: "0 9px",
  borderRadius: 0,
  border: "1px solid transparent",
  fontSize: 10,
  fontWeight: 900,
  cursor: "pointer",
  whiteSpace: "nowrap",
} as const;

const smallSecondaryButtonStyle = {
  minHeight: 40,
  padding: "0 12px",
  borderRadius: 12,
  border: `1px solid ${T.border.default}`,
  background: T.bg.surface,
  color: T.text.primary,
  fontSize: 12,
  fontWeight: 900,
  cursor: "pointer",
} as const;

const inputStyle = {
  minHeight: 42,
  borderRadius: 0,
  border: "none",
  borderBottom: `1px solid ${T.border.default}`,
  background: "transparent",
  color: T.text.primary,
  padding: "0 12px",
  fontSize: 13,
  fontWeight: 800,
} as const;

const selectButtonStyle = {
  ...inputStyle,
  borderColor: "transparent",
  boxShadow: "none",
  padding: "0 12px",
  borderRadius: 0,
  background: "transparent",
} as const;

const splitActionRowStyle = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: 8,
  alignItems: "center",
} as const;

const compactInputStyle = {
  ...inputStyle,
  padding: "0 10px",
  fontSize: 12,
} as const;

const formActionRowStyle = {
  display: "grid",
  gridTemplateColumns: "86px minmax(0, 1fr)",
  gap: 8,
  alignItems: "center",
} as const;

const primaryActionStyle = {
  minHeight: 42,
  padding: "0 14px",
  borderRadius: 0,
  border: "none",
  borderTop: `1px solid ${T.accent.primary}55`,
  borderBottom: `1px solid ${T.accent.primary}55`,
  background: "transparent",
  color: T.accent.primary,
  fontSize: 13,
  fontWeight: 900,
  cursor: "pointer",
} as const;

const secondaryActionStyle = {
  minHeight: 42,
  padding: "0 12px",
  borderRadius: 0,
  border: "none",
  borderTop: `1px solid ${T.border.subtle}`,
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  color: T.text.secondary,
  fontSize: 12,
  fontWeight: 900,
  cursor: "pointer",
} as const;

const dangerActionStyle = {
  ...secondaryActionStyle,
  borderTopColor: `${T.status.red}45`,
  borderBottomColor: `${T.status.red}45`,
  color: T.status.red,
} as const;
