import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import DatePickerField from "../DatePickerField.js";
import { trackFirstRewardOfferCreated, trackRewardOfferGateHit } from "../funnelAnalytics.js";
import { haptic } from "../haptics.js";
import { Check, ChevronDown, ChevronUp, Edit3, Gift, Plus, Target, Trash2 } from "../icons";
import { formatPublicOfferTitle, getBrowseablePublicOffersForCards } from "../publicOffersCatalog.js";
import { PRIVATE_CURRENCY_MASK, usePrivacyMode } from "../privacyDisplay.js";
import {
  getEffectiveRewardOfferUsedValue,
  getManualRewardOfferUsedValue,
  getRewardOfferPeriodLabel,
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
import {
  ManualAffixField,
  ManualEntrySection,
  ManualEntrySteps,
  ManualField,
  ManualFieldGrid,
  manualEntryInputStyle,
  manualEntryMonoInputStyle,
  manualEntryPrimaryActionStyle,
  manualEntrySecondaryActionStyle,
} from "../portfolio/manualEntry.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";
import { RewardsSectionDisclosureToggle, useRewardsSectionDisclosure } from "./RewardsSectionDisclosure.js";
import RewardsMetricStrip from "./RewardsMetricStrip.js";
import { useToast } from "../Toast.js";
import {
  rewardsCatalogRowHeaderStyle,
  rewardsCatalogRowIdentityStyle,
  rewardsResponsiveHeaderStyle,
  rewardsResponsivePanelStyle,
} from "./rewardsResponsiveStyles.js";
import {
  rewardsCompactActionClusterStyle,
  rewardsCompactBrowseRowStyle,
  rewardsCompactBrowseShellStyle,
  rewardsCompactIconButtonStyle,
  rewardsCompactInlineActionStyle,
  rewardsCompactListStyle,
  rewardsCompactMetaStyle,
  rewardsCompactProgressTrackStyle,
  rewardsCompactRecordFooterStyle,
  rewardsCompactRecordStyle,
  rewardsCompactTrackButtonStyle,
  rewardsSectionActionClusterStyle,
  rewardsSectionActionStyle,
  rewardsSectionBoundaryStyle,
  rewardsSectionHeaderStyle,
  rewardsSectionHelperTextStyle,
  rewardsSectionIconStyle,
  rewardsSectionStatusPillStyle,
  rewardsSectionTitleClusterStyle,
  rewardsSectionTitleContentStyle,
  rewardsSectionTitleStyle,
  rewardsSubgroupToggleStyle,
} from "./rewardsCompactRecords.js";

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
  referenceDate?: Date;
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

function formatPrivateMoney(value: unknown, privacyMode: boolean) {
  return privacyMode ? PRIVATE_CURRENCY_MASK : formatMoney(value);
}

function formatOfferBenefit(offer: RewardOffer, privacyMode = false) {
  const percentBack = Number(offer.percentBack) || 0;
  const fixedValue = Number(offer.fixedValue) || 0;
  if (percentBack > 0 && fixedValue > 0) return privacyMode ? `••% back + ${PRIVATE_CURRENCY_MASK}` : `${percentBack}% back + ${formatMoney(fixedValue)}`;
  if (percentBack > 0) return privacyMode ? "••% back" : `${percentBack}% back`;
  if (fixedValue > 0) return `${formatPrivateMoney(fixedValue, privacyMode)} back`;
  return "Offer value";
}

function confirmTrackerDelete(label: string) {
  return window.confirm(`Delete ${label}? This permanently removes the tracker from Rewards.`);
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
  referenceDate = new Date(),
}: RewardOffersPanelProps) {
  const toast = useToast();
  const privacyMode = usePrivacyMode();
  const { expanded: sectionExpanded, setExpanded: setSectionExpanded, toggleExpanded: toggleSectionExpanded } = useRewardsSectionDisclosure("activated-offers");
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [showBrowse, setShowBrowse] = useState(false);
  const [showAllOffers, setShowAllOffers] = useState(false);
  const [showRetiredOffers, setShowRetiredOffers] = useState(false);
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [offerStep, setOfferStep] = useState<0 | 1>(0);
  const [offerForm, setOfferForm] = useState(EMPTY_OFFER_FORM);
  const activeOffersRef = useRef(activeOffers);
  activeOffersRef.current = activeOffers;
  const hydratedOffers = useMemo(
    () => hydrateRewardOffersWithTransactions(activeOffers, transactions as never[], referenceDate),
    [activeOffers, referenceDate, transactions]
  );
  // Surface time-sensitive offers first: soonest expiry on top, undated offers last.
  const actionableOffers = hydratedOffers
    .filter((offer) => isRewardOfferActionable(offer, referenceDate))
    .sort((left, right) => {
      const leftExpiry = left.expiresAt || "";
      const rightExpiry = right.expiresAt || "";
      if (leftExpiry && rightExpiry) return leftExpiry.localeCompare(rightExpiry);
      if (leftExpiry) return -1;
      if (rightExpiry) return 1;
      return 0;
    });
  const retiredOffers = hydratedOffers.filter((offer) => !isRewardOfferActionable(offer, referenceDate));
  const activeOfferCount = actionableOffers.length;
  const retiredOfferCount = retiredOffers.length;
  const offerValueTotal = actionableOffers.reduce((sum, offer) => sum + (Number(offer.fixedValue) || Number(offer.maxReward) || 0), 0);
  const merchantOfferCount = actionableOffers.filter((offer) => String(offer.merchantName || "").trim()).length;
  const nextExpiringOffer = [...actionableOffers]
    .filter((offer) => offer.expiresAt)
    .sort((left, right) => String(left.expiresAt).localeCompare(String(right.expiresAt)))[0] || null;
  const visibleOffers = showAllOffers ? actionableOffers : actionableOffers.slice(0, 3);
  const visibleRetiredOffers = showAllOffers ? retiredOffers : retiredOffers.slice(0, 2);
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

  const hasOfferTarget = Boolean(offerForm.merchantName.trim() || offerForm.category);

  const moveToOfferTerms = () => {
    if (!hasOfferTarget) {
      haptic.warning();
      toast.warning("Add a merchant or category so Catalyst knows where the offer applies.");
      return;
    }
    setOfferStep(1);
    haptic.selection();
  };

  const validateOfferTerms = () => {
    if (!hasOfferTarget) {
      haptic.warning();
      toast.warning("Add a merchant or category so Catalyst knows where the offer applies.");
      setOfferStep(0);
      return false;
    }
    const numericFields = [
      ["Percent back", offerForm.percentBack],
      ["Dollar back", offerForm.fixedValue],
      ["Minimum spend", offerForm.minSpend],
      ["Maximum reward", offerForm.maxReward],
      ["Limit each reset", offerForm.periodLimit],
      ["Used this window", offerForm.usedValue],
    ] as const;
    const invalidField = numericFields.find(([, value]) => value.trim() && (!Number.isFinite(Number(value)) || Number(value) < 0));
    if (invalidField) {
      haptic.warning();
      toast.warning(`${invalidField[0]} must be zero or a positive number.`);
      return false;
    }
    if (Number(offerForm.percentBack) > 100) {
      haptic.warning();
      toast.warning("Percent back cannot be more than 100%.");
      return false;
    }
    if (!(Number(offerForm.percentBack) > 0 || Number(offerForm.fixedValue) > 0)) {
      haptic.warning();
      toast.warning("Add either a percent-back or dollar-back value.");
      return false;
    }
    return true;
  };

  const saveOffer = () => {
    if (!validateOfferTerms()) return;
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
      startsAt: offerForm.startsAt || existingOffer?.startsAt || getTodayDateKey(),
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
      startsAt: catalogOffer.startsAt && catalogOffer.startsAt > getTodayDateKey() ? catalogOffer.startsAt : getTodayDateKey(),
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
      style={{ ...rewardsSectionBoundaryStyle(10), ...rewardsResponsivePanelStyle }}
    >
      <div data-rewards-tracker-section-header="activated-offers" style={rewardsSectionHeaderStyle}>
        <div style={rewardsResponsiveHeaderStyle}>
          <RewardsSectionDisclosureToggle
            sectionId="activated-offers"
            label="Track Offers"
            expanded={sectionExpanded}
            onToggle={() => {
              toggleSectionExpanded();
              haptic.selection();
            }}
          >
            <div style={rewardsSectionTitleClusterStyle}>
              <span style={rewardsSectionIconStyle(T.status.purple)}>
                <Target size={16} />
              </span>
              <div style={rewardsSectionTitleContentStyle}>
                <div style={rewardsSectionTitleStyle}>
                  Track Offers
                </div>
                <span style={rewardsSectionStatusPillStyle(T.status.purple)}>
                  {activeOfferCount} active
                </span>
              </div>
            </div>
          </RewardsSectionDisclosureToggle>
          <div style={rewardsSectionActionClusterStyle}>
            {browseableOffers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSectionExpanded(true);
                  const nextShowBrowse = !showBrowse;
                  setShowBrowse(nextShowBrowse);
                  if (nextShowBrowse) {
                    if (showOfferForm) resetForm();
                    setShowOfferForm(false);
                  }
                  haptic.selection();
                }}
                aria-expanded={showBrowse}
                style={rewardsSectionActionStyle(T.status.purple)}
              >
                {showBrowse ? <ChevronUp size={12} /> : <Gift size={12} />}
                {showBrowse ? "Close" : "Browse"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSectionExpanded(true);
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
              style={rewardsSectionActionStyle(T.accent.primary)}
            >
              {!showOfferForm && <Plus size={12} />}
              {showOfferForm ? "Close" : "Add"}
            </button>
          </div>
        </div>
        {sectionExpanded && (
          <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
          <div style={rewardsSectionHelperTextStyle}>
            Track activated card offers, eligible purchases, savings, and expiration dates.
          </div>
          </div>
        )}
      </div>

      <div id="activated-offers-content" data-rewards-section-content="activated-offers" hidden={!sectionExpanded} style={{ display: sectionExpanded ? "contents" : "none" }}>
      {showBrowse && browseableOffers.length > 0 && (
        <div data-rewards-offer-browse="catalog" style={rewardsCompactBrowseShellStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, display: "flex", alignItems: "center", gap: 6 }}>
              <Gift size={14} /> Popular offers to track
            </div>
            <div style={{ fontSize: 10, color: T.text.secondary, lineHeight: 1.3, marginTop: 1 }}>
              Activate with the issuer, then track it here.
            </div>
          </div>
          <div style={rewardsCompactListStyle}>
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
        <RewardsMetricStrip
          name="activated-offers"
          compact
          metrics={[
            { label: "Tracked value", value: offerValueTotal > 0 ? formatPrivateMoney(offerValueTotal, privacyMode) : "Variable", detail: offerValueTotal > 0 ? "fixed or capped" : "percent offers", tone: T.status.green },
            { label: "Direct matches", value: `${merchantOfferCount}`, detail: merchantOfferCount > 0 ? "merchant-specific" : "category-based", tone: merchantOfferCount > 0 ? T.accent.primary : T.text.dim },
            { label: "Next expiry", value: nextExpiringOffer ? formatDate(nextExpiringOffer.expiresAt) : "None", detail: nextExpiringOffer ? nextExpiringOffer.merchantName || formatCategoryLabel(nextExpiringOffer.category) : "no active expiry", tone: nextExpiringOffer ? T.status.amber : T.text.dim },
          ]}
        />
      )}

      {showOfferForm && (
        <RewardsEntrySheet
          open
          onClose={() => { resetForm(); setShowOfferForm(false); }}
          eyebrow="Offer workspace"
          title={editingOfferId ? "Edit activated offer" : "Add activated offer"}
          description="Choose where it works, then add the value, timing, and limits."
          accent={T.status.green}
        >
            <ManualEntrySteps
              steps={[
                { label: "Where", description: "Card & merchant", filled: hasOfferTarget },
                { label: "Terms", description: "Value & timing", filled: Boolean(offerForm.percentBack || offerForm.fixedValue || offerForm.expiresAt) },
              ]}
              currentStep={offerStep}
              onStepChange={(nextStep) => {
                if (nextStep === 1) moveToOfferTerms();
                else {
                  setOfferStep(0);
                  haptic.selection();
                }
              }}
              accent={T.status.green}
              ariaLabel="Offer form steps"
              variant="line"
            />
          {offerStep === 0 ? (
            <>
              <ManualEntrySection
                label="Where it applies"
                description="Name a merchant for a precise match, or choose a category for broader coverage."
                accent={T.status.green}
                variant="plain"
              >
                <div style={{ display: "grid", gap: 14, paddingTop: 2 }}>
                  <ManualFieldGrid minWidth={145}>
                    <ManualField label="Card" hint="Optional">
                      <SearchableSelect
                        options={cardOptions}
                        value={offerForm.cardId}
                        onChange={(cardId) => setOfferForm((prev) => ({ ...prev, cardId }))}
                        placeholder="Any card"
                        searchPlaceholder="Search cards"
                        forceSheet
                        buttonStyle={offerSelectButtonStyle}
                      />
                    </ManualField>
                    <ManualField label="Merchant" hint="Exact match">
                      <input value={offerForm.merchantName} onChange={(event) => setOfferForm((prev) => ({ ...prev, merchantName: event.target.value }))} placeholder="Target or Uber" aria-label="Offer merchant" style={manualEntryInputStyle} />
                    </ManualField>
                  </ManualFieldGrid>
                  <ManualField label="Category" hint="Use when no merchant is named">
                    <SearchableSelect
                      options={categoryOptions}
                      value={offerForm.category}
                      onChange={(category) => setOfferForm((prev) => ({ ...prev, category }))}
                      placeholder="Any category"
                      searchPlaceholder="Search categories"
                      forceSheet
                      buttonStyle={offerSelectButtonStyle}
                    />
                  </ManualField>
                </div>
              </ManualEntrySection>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "center" }}>
                <button type="button" onClick={moveToOfferTerms} style={manualEntryPrimaryActionStyle(T.status.green)}>
                  Continue
                </button>
                <button type="button" onClick={() => { resetForm(); setShowOfferForm(false); haptic.selection(); }} style={{ ...manualEntrySecondaryActionStyle, minWidth: 76 }}>
                  Close
                </button>
              </div>
            </>
          ) : (
            <>
              <ManualEntrySection
                label="Offer value"
                description="Enter the reward type shown by the issuer. Add both only when the offer truly combines them."
                accent={T.status.green}
                variant="plain"
              >
                <ManualFieldGrid minWidth={125} style={{ paddingTop: 2 }}>
                  <ManualField label="Percent back">
                    <ManualAffixField suffix="%">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.percentBack} onChange={(event) => setOfferForm((prev) => ({ ...prev, percentBack: event.target.value }))} placeholder="10" aria-label="Offer percent back" style={{ ...manualEntryMonoInputStyle, paddingRight: 36 }} />
                    </ManualAffixField>
                  </ManualField>
                  <ManualField label="Dollar back">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.fixedValue} onChange={(event) => setOfferForm((prev) => ({ ...prev, fixedValue: event.target.value }))} placeholder="15" aria-label="Offer fixed reward" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                  <ManualField label="Minimum spend" hint="Optional">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.minSpend} onChange={(event) => setOfferForm((prev) => ({ ...prev, minSpend: event.target.value }))} placeholder="75" aria-label="Offer minimum spend" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                  <ManualField label="Max reward" hint="Optional">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.maxReward} onChange={(event) => setOfferForm((prev) => ({ ...prev, maxReward: event.target.value }))} placeholder="20" aria-label="Offer maximum reward" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                </ManualFieldGrid>
              </ManualEntrySection>

              <ManualEntrySection
                label="Usage tracking"
                description="Reset rules and used value keep recurring offers honest. Leave limits blank for a one-time offer."
                accent={T.status.green}
                variant="plain"
                style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}
              >
                <div style={{ display: "grid", gap: 11, paddingTop: 2 }}>
                  <ManualField label="Resets">
                    <SearchableSelect
                      options={OFFER_PERIOD_OPTIONS}
                      value={offerForm.period}
                      onChange={(period) => setOfferForm((prev) => ({ ...prev, period }))}
                      placeholder="One-time"
                      searchPlaceholder="Search periods"
                      forceSheet
                      buttonStyle={offerSelectButtonStyle}
                    />
                  </ManualField>
                  <ManualFieldGrid minWidth={130}>
                    <ManualField label="Limit each reset" hint="Optional">
                      <ManualAffixField prefix="$">
                        <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.periodLimit} onChange={(event) => setOfferForm((prev) => ({ ...prev, periodLimit: event.target.value }))} placeholder="10" aria-label="Offer limit each reset period" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                      </ManualAffixField>
                    </ManualField>
                    <ManualField label="Used this window">
                      <ManualAffixField prefix="$">
                        <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.usedValue} onChange={(event) => setOfferForm((prev) => ({ ...prev, usedValue: event.target.value }))} placeholder="0" aria-label="Offer reward already used" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                      </ManualAffixField>
                    </ManualField>
                  </ManualFieldGrid>
                </div>
              </ManualEntrySection>

              <ManualEntrySection
                label="Timing & note"
                description="Purchases count from the activation date forward. End date and note are optional."
                accent={T.status.green}
                variant="plain"
                style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}
              >
                <div style={{ display: "grid", gap: 11, paddingTop: 2 }}>
                  <ManualFieldGrid minWidth={140}>
                    <ManualField label="Activated on">
                      <DatePickerField value={offerForm.startsAt} onChange={(startsAt) => setOfferForm((prev) => ({ ...prev, startsAt }))} placeholder="Today" ariaLabel="Offer activation date" title="Select offer activation date" style={manualEntryInputStyle} />
                    </ManualField>
                    <ManualField label="End date" hint="Optional">
                      <DatePickerField value={offerForm.expiresAt} onChange={(expiresAt) => setOfferForm((prev) => ({ ...prev, expiresAt }))} placeholder="Optional" ariaLabel="Offer end date" title="Select offer end date" style={manualEntryInputStyle} />
                    </ManualField>
                  </ManualFieldGrid>
                  <ManualField label="Note" hint="Optional">
                    <input value={offerForm.notes} onChange={(event) => setOfferForm((prev) => ({ ...prev, notes: event.target.value }))} placeholder="Online only, in-app offer, one-time use" aria-label="Offer note" style={manualEntryInputStyle} />
                  </ManualField>
                </div>
              </ManualEntrySection>

              <div style={offerActionFooterStyle}>
                <button type="button" onClick={() => { setOfferStep(0); haptic.selection(); }} style={manualEntrySecondaryActionStyle}>
                  Back
                </button>
                <button type="button" onClick={saveOffer} style={manualEntryPrimaryActionStyle(T.status.green)}>
                  <Check size={13} />
                  {editingOfferId ? "Save changes" : "Save offer"}
                </button>
              </div>
            </>
          )}
        </RewardsEntrySheet>
      )}

      {activeOfferCount > 0 && (
        <div data-rewards-list="activated-offers" style={rewardsCompactListStyle}>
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
              isNarrowPhone={isNarrowPhone}
              privacyMode={privacyMode}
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
        <div data-rewards-list="retired-offers" style={rewardsCompactListStyle}>
          <button
            type="button"
            data-rewards-subgroup-toggle="retired-offers"
            aria-expanded={showRetiredOffers}
            onClick={() => {
              setShowRetiredOffers((current) => !current);
              haptic.selection();
            }}
            style={rewardsSubgroupToggleStyle}
          >
            <span>Expired & completed</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: T.text.secondary }}>
              {retiredOfferCount}
              {showRetiredOffers ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </span>
          </button>
          {showRetiredOffers && visibleRetiredOffers.map((offer) => (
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
              isNarrowPhone={isNarrowPhone}
              privacyMode={privacyMode}
            />
          ))}
          {showRetiredOffers && !showAllOffers && retiredOfferCount > visibleRetiredOffers.length ? (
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
      </div>
    </section>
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
  isNarrowPhone,
  privacyMode,
}: {
  offer: RewardOffer;
  activeCreditCards: PortfolioCard[];
  onEdit: () => void;
  onMarkUsed: (() => void) | null;
  onMarkUnused: (() => void) | null;
  onMarkExpired: (() => void) | null;
  onArchive: (() => void) | null;
  onRemove: () => void;
  isNarrowPhone: boolean;
  privacyMode: boolean;
}) {
  const card = activeCreditCards.find((candidate) => String(candidate.id) === String(offer.cardId || ""));
  const cardName = card ? getShortCardLabel(activeCreditCards, card) || card.name : offer.cardName || "Any card";
  const target = offer.merchantName || formatCategoryLabel(offer.category);
  const minSpend = Number(offer.minSpend) > 0 ? `Min ${formatPrivateMoney(offer.minSpend, privacyMode)}` : "No minimum";
  const maxReward = Number(offer.maxReward) > 0 ? `Cap ${formatPrivateMoney(offer.maxReward, privacyMode)}` : "No cap";
  const expired = isRewardOfferExpired(offer);
  const started = isRewardOfferStarted(offer);
  const utilized = isRewardOfferUtilized(offer);
  const activationKnown = Boolean(offer.startsAt);
  const statusTone = expired ? T.status.red : !activationKnown || !started ? T.status.amber : utilized ? T.status.green : T.status.purple;
  const statusLabel = expired ? "Expired" : !activationKnown ? "Set start date" : !started ? "Scheduled" : utilized ? "Used" : "Active";
  const manualUsedValue = getManualRewardOfferUsedValue(offer);
  const autoTrackedValue = Math.max(0, Number(offer.autoTrackedValue) || 0);
  const autoTrackedCount = Math.max(0, Number(offer.autoTrackedTransactionCount) || 0);
  const usedValue = getEffectiveRewardOfferUsedValue(offer);
  const utilizationTarget = getRewardOfferUtilizationTarget(offer);
  const categoryLabel = formatCategoryLabel(offer.category);
  const ruleParts = [
    offer.startsAt ? `Since ${formatDate(offer.startsAt)}` : "",
    offer.expiresAt ? `Ends ${formatDate(offer.expiresAt)}` : getRewardOfferPeriodLabel(offer),
    minSpend !== "No minimum" ? minSpend : "",
    maxReward !== "No cap" ? maxReward : "",
  ].filter(Boolean);
  const usageProgress = utilizationTarget > 0 ? Math.min(100, Math.max(0, (usedValue / utilizationTarget) * 100)) : 0;
  const metaParts = [cardName, categoryLabel, ...ruleParts].filter((part) => String(part || "").trim());
  const showNotes = Boolean(offer.notes && !isAutoCatalogOfferNote(offer.notes));
  const stateDetail = expired
    ? "Expired; edit the date if renewed"
    : utilized
      ? "Fully used"
      : !activationKnown
        ? "Add a start date for auto-matching"
        : !started
          ? "Scheduled for a future window"
          : "";
  const usageDetail = utilizationTarget > 0 || usedValue > 0
    ? `Used ${formatPrivateMoney(usedValue, privacyMode)}${utilizationTarget > 0 ? ` of ${formatPrivateMoney(utilizationTarget, privacyMode)}` : ""}${autoTrackedValue > 0 ? ` · ${autoTrackedCount} synced` : ""}${manualUsedValue > 0 && autoTrackedValue > 0 ? ` · ${formatPrivateMoney(manualUsedValue, privacyMode)} manual` : ""}`
    : "";
  const footerDetail = [usageDetail, stateDetail, showNotes ? offer.notes : ""].filter(Boolean).join(" · ");

  return (
    <div data-rewards-list-row="activated-offer" style={rewardsCompactRecordStyle}>
      <div style={{ display: "grid", gridTemplateColumns: "30px minmax(0, 1fr)", alignItems: "center", gap: 8 }}>
        <BrandMark identifier={target} kind="merchant" size="sm" fallback={target} style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }} />
        <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 7, minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: isNarrowPhone ? 13 : 13.5, fontWeight: 950, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>
              {target}
            </span>
            <span style={{ fontSize: 11.5, fontWeight: 900, color: T.status.green, lineHeight: 1.15 }}>
              {formatOfferBenefit(offer, privacyMode)}
            </span>
            <span style={{ padding: "2px 7px", borderRadius: 999, border: `1px solid ${statusTone}28`, background: "transparent", color: statusTone, fontSize: 9.5, fontWeight: 900, whiteSpace: "nowrap", lineHeight: 1.35 }}>
              {statusLabel}
            </span>
          </div>
          <div style={rewardsCompactMetaStyle}>
            {metaParts.join(" · ")}
          </div>
        </div>
      </div>
      {utilizationTarget > 0 ? (
        <div aria-hidden="true" style={rewardsCompactProgressTrackStyle}>
          <div style={{ width: privacyMode ? "0%" : `${usageProgress}%`, height: "100%", borderRadius: 999, background: usedValue >= utilizationTarget ? T.status.green : T.accent.primary }} />
        </div>
      ) : null}
      <div data-rewards-record-footer="activated-offer" style={rewardsCompactRecordFooterStyle}>
        <div style={rewardsCompactMetaStyle} title={footerDetail || undefined}>{footerDetail || "Ready to track"}</div>
        <div style={rewardsCompactActionClusterStyle}>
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
          <IconButton label="Edit offer" onClick={onEdit}><Edit3 size={13} /></IconButton>
          <IconButton label="Remove offer" onClick={onRemove}><Trash2 size={13} /></IconButton>
        </div>
      </div>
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
  return (
    <div data-rewards-list-row="catalog-offer" style={rewardsCompactBrowseRowStyle}>
      <div style={rewardsCatalogRowHeaderStyle}>
        <div style={rewardsCatalogRowIdentityStyle}>
          <BrandMark identifier={target} kind="merchant" size="sm" fallback={target} style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>{formatPublicOfferTitle(catalogOffer.title) || target}</div>
            <div style={{ fontSize: 10.5, fontWeight: 850, color: T.status.green, marginTop: 2 }}>
              {benefit} · {formatCategoryLabel(catalogOffer.category)}
            </div>
            <div style={{ ...rewardsCompactMetaStyle, marginTop: 2 }}>
              {cardLabel}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onTrack}
          disabled={disabled}
          aria-label={`Track ${target}`}
          style={rewardsCompactTrackButtonStyle(T.status.green, disabled)}
        >
          <Plus size={13} /> Track
        </button>
      </div>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} style={rewardsCompactIconButtonStyle}>
      {children}
    </button>
  );
}

const offerSelectButtonStyle = {
  ...manualEntryInputStyle,
  padding: "0 14px",
  textAlign: "left",
  boxShadow: "none",
} as const;

const offerActionFooterStyle = {
  position: "sticky",
  bottom: 0,
  zIndex: 2,
  display: "grid",
  gridTemplateColumns: "86px minmax(0, 1fr)",
  gap: 8,
  alignItems: "center",
  margin: "0 -3px -3px",
  padding: "18px 3px 3px",
  background: `linear-gradient(180deg, transparent, ${T.bg.card} 38%)`,
} as const;

const markUsedInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.green);

const markUnusedInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.red);

const markExpiredInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.amber);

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
