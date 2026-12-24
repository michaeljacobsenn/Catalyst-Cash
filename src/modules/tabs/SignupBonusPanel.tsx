import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import DatePickerField from "../DatePickerField.js";
import { haptic } from "../haptics.js";
import { Check, CreditCard, Edit3, Landmark, Plus, Trash2 } from "../icons";
import {
  ManagedValueNotice,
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
import { getBrowseablePublicWelcomeBonusesForCards } from "../publicWelcomeBonusCatalog.js";
import { PRIVATE_CURRENCY_MASK, PRIVATE_NUMBER_MASK, usePrivacyMode } from "../privacyDisplay.js";
import { REWARDS_CATALOG, VALUATIONS } from "../rewardsCatalog.js";
import { SIGNUP_BONUS_NOTIFIED_KEY } from "../signupBonusCleanup.js";
import {
  buildSignupBonusCatalogTermsFingerprint,
  buildSignupBonusManualSpendEvidence,
  buildSignupBonusPlannedSpendEvidence,
  buildSignupBonusTermsFingerprint,
} from "../signupBonusEvidence.js";
import { resolveSignupBonusFormRewardCurrency } from "../signupBonusFormCurrency.js";
import { createSignupBonusInstanceId } from "../signupBonusInstanceId.js";
import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import { getSignupBonusRewardValueEvidence } from "../signupBonusRewardValue.js";
import SearchableSelect from "../SearchableSelect.js";
import type { RewardsEntryRequest } from "./RewardsActionPanel.js";
import RewardsBrowseSheet from "./RewardsBrowseSheet.js";
import RewardsCardFilter from "./RewardsCardFilter.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";
import { RewardsSectionDisclosureToggle, useRewardsSectionDisclosure } from "./RewardsSectionDisclosure.js";
import RewardsMetricStrip from "./RewardsMetricStrip.js";
import OfficialSourceNote from "./OfficialSourceNote.js";
import SignupBonusPayoutSheet, { type SignupBonusPayoutFormValue } from "./SignupBonusPayoutSheet.js";
import { useWelcomeBonusOpportunityTargetFocus } from "./cardWizard/useWelcomeBonusOpportunityTargetFocus.js";
import type { SignupBonus, SignupBonusProgressCache } from "../signupBonuses.js";
import {
  buildSignupBonusProgressList,
  calculateSignupBonusProgress,
  normalizeSignupBonusProgressCache,
  normalizeSignupBonuses,
} from "../signupBonuses.js";
import { shouldShowGating } from "../subscription.js";
import { useToast } from "../Toast.js";
import { db } from "../utils.js";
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
  rewardsCompactFooterMetaStyle,
  rewardsCompactMetaStyle,
  rewardsCompactProgressTrackStyle,
  rewardsCompactRecordFooterStyle,
  rewardsCompactRecordStyle,
  rewardsCompactTrackButtonStyle,
  rewardsSectionBoundaryStyle,
  rewardsSectionHeaderStyle,
  rewardsSectionIconStyle,
  rewardsSectionStatusPillStyle,
  rewardsSectionTitleClusterStyle,
  rewardsSectionTitleContentStyle,
  rewardsSectionTitleStyle,
} from "./rewardsCompactRecords.js";

interface SignupBonusPanelProps {
  activeCreditCards: PortfolioCard[];
  bonuses: SignupBonus[];
  bonusesReady?: boolean;
  transactions: unknown[];
  getTransactionScopeCompleteness?: (
    card: PortfolioCard | null,
    bonus: SignupBonus
  ) => boolean | null;
  progressCache?: SignupBonusProgressCache | null;
  customValuations?: CustomValuations;
  isNarrowPhone: boolean;
  proEnabled?: boolean;
  referenceDate?: Date;
  onChange: (bonuses: SignupBonus[]) => boolean | void | Promise<boolean | void>;
  onUpgrade?: () => void;
  entryRequest?: RewardsEntryRequest | null;
  focusRequest?: { bonusId: string; nonce: string | number; intent?: "confirm_payout" } | null;
  onFocusRequestConsumed?: () => void;
}

const MAX_TRACKED_SIGNUP_BONUSES = 20;
type BrowseablePublicWelcomeBonus = ReturnType<typeof getBrowseablePublicWelcomeBonusesForCards>[number];
interface SignupBonusForm {
  draftId: string;
  catalogDefinitionId: string;
  cardId: string;
  rewardAmount: string;
  rewardCurrency: string;
  spendRequired: string;
  plannedEligibleSpend: string;
  plannedSpendConfirmed: boolean;
  startDate: string;
  endDate: string;
  manualSpent: string;
  manualSpendDate: string;
  manualSpendMerchant: string;
  manualSpendSinglePurchaseConfirmed: boolean;
  notes: string;
  sourceKind: "catalog" | "manual";
  termsConfirmed: boolean;
  catalogSourceUrl: string;
  catalogVersion: string;
  catalogTermsFingerprint: string;
  reviewedAt: string;
}

const EMPTY_BONUS_FORM: SignupBonusForm = {
  draftId: "",
  catalogDefinitionId: "",
  cardId: "",
  rewardAmount: "",
  rewardCurrency: "",
  spendRequired: "",
  plannedEligibleSpend: "",
  plannedSpendConfirmed: false,
  startDate: "",
  endDate: "",
  manualSpent: "",
  manualSpendDate: "",
  manualSpendMerchant: "",
  manualSpendSinglePurchaseConfirmed: false,
  notes: "",
  sourceKind: "manual",
  termsConfirmed: false,
  catalogSourceUrl: "",
  catalogVersion: "",
  catalogTermsFingerprint: "",
  reviewedAt: "",
};

const CURRENCY_LABELS: Record<string, string> = {
  CASH: "cash back",
  CHASE_UR: "Chase Ultimate Rewards",
  AMEX_MR: "Amex Membership Rewards",
  CAPITAL_ONE: "Capital One miles",
  CITI_TYP: "Citi ThankYou points",
  BILT: "Bilt points",
  DELTA_SKYMILES: "Delta SkyMiles",
  UNITED_MILES: "United miles",
  AA_AADVANTAGE: "AAdvantage miles",
  SOUTHWEST_RR: "Southwest points",
  HILTON_HONORS: "Hilton points",
  MARRIOTT_BONVOY: "Marriott points",
  HYATT_POINTS: "Hyatt points",
  IHG_POINTS: "IHG points",
  JETBLUE_POINTS: "JetBlue points",
  ALASKA_MILES: "Alaska miles",
  AEROPLAN: "Aeroplan points",
  AVIOS: "Avios",
  WYNDHAM: "Wyndham points",
  WELLS_FARGO: "Wells Fargo rewards",
  DISCOVER: "Discover cash back",
  BOFA_POINTS: "Bank of America points",
};
const REWARD_CURRENCY_OPTIONS = Object.entries(CURRENCY_LABELS).map(([value, label]) => ({
  value,
  label,
}));

function formatMoney(value: number) {
  return `$${Math.round(Number(value) || 0).toLocaleString("en-US")}`;
}

function formatRewardAmount(amount: number, currency: string) {
  if (currency === "CASH" || currency === "USD") return formatMoney(amount);
  return `${Math.round(amount).toLocaleString("en-US")} pts`;
}

function formatPrivateMoney(value: number, privacyMode: boolean) {
  return privacyMode ? PRIVATE_CURRENCY_MASK : formatMoney(value);
}

function formatPrivateRewardAmount(amount: number, currency: string, privacyMode: boolean) {
  if (!privacyMode) return formatRewardAmount(amount, currency);
  return currency === "CASH" || currency === "USD" ? PRIVATE_CURRENCY_MASK : `${PRIVATE_NUMBER_MASK} pts`;
}

function normalizeName(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(american express|visa signature|world elite mastercard|visa|mastercard|credit|card|rewards)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findCatalogRules(card?: PortfolioCard | null) {
  if (!card) return null;
  const names = [card.name, card.nickname].map(normalizeName).filter(Boolean);
  if (names.length === 0) return null;

  for (const [catalogName, rules] of Object.entries(REWARDS_CATALOG)) {
    if (names.some((name) => normalizeName(catalogName) === name)) return rules as { currency?: string };
  }

  const scored = Object.entries(REWARDS_CATALOG)
    .map(([catalogName, rules]) => {
      const catalogKey = normalizeName(catalogName);
      const match = names.some((name) => name.includes(catalogKey) || catalogKey.includes(name));
      return { rules: rules as { currency?: string }, score: match ? catalogKey.length : 0 };
    })
    .sort((left, right) => right.score - left.score)[0];
  return scored && scored.score > 6 ? scored.rules : null;
}

function inferRewardCurrency(card?: PortfolioCard | null) {
  const catalogCurrency = String(findCatalogRules(card)?.currency || "").trim().toUpperCase();
  if (catalogCurrency) return catalogCurrency;

  const text = normalizeName(`${card?.institution || ""} ${card?.name || ""} ${card?.nickname || ""}`);
  if (!text) return "CASH";
  if (text.includes("delta")) return "DELTA_SKYMILES";
  if (text.includes("united")) return "UNITED_MILES";
  if (text.includes("southwest")) return "SOUTHWEST_RR";
  if (text.includes("hyatt")) return "HYATT_POINTS";
  if (text.includes("marriott") || text.includes("bonvoy")) return "MARRIOTT_BONVOY";
  if (text.includes("hilton")) return "HILTON_HONORS";
  if (text.includes("ihg")) return "IHG_POINTS";
  if (text.includes("jetblue")) return "JETBLUE_POINTS";
  if (text.includes("alaska")) return "ALASKA_MILES";
  if (text.includes("aeroplan")) return "AEROPLAN";
  if (text.includes("avios") || text.includes("british airways") || text.includes("iberia") || text.includes("aer lingus")) return "AVIOS";
  if (text.includes("wyndham")) return "WYNDHAM";
  if (text.includes("american airlines") || text.includes("aadvantage")) return "AA_AADVANTAGE";
  if (text.includes("sapphire") || text.includes("freedom") || text.includes("ink") || text.includes("chase")) return "CHASE_UR";
  if (text.includes("amex") || text.includes("american express") || text.includes("membership rewards")) return "AMEX_MR";
  if (text.includes("venture") || text.includes("capital one miles")) return "CAPITAL_ONE";
  if (text.includes("citi") || text.includes("thankyou")) return "CITI_TYP";
  if (text.includes("bilt")) return "BILT";
  if (text.includes("discover")) return "DISCOVER";
  if (text.includes("bank of america") || text.includes("bofa")) return "BOFA_POINTS";
  if (text.includes("wells fargo")) return "WELLS_FARGO";
  return "CASH";
}

function formatCurrencyLabel(currency: string) {
  return CURRENCY_LABELS[String(currency || "CASH").toUpperCase()] || String(currency || "points").replace(/_/g, " ").toLowerCase();
}

function formatDate(value?: string | null) {
  if (!value) return "No deadline";
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return value;
  return formatIsoDateMmDdYyyy(value, value);
}

function formatDateInput(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function getYesterdayDateKey() {
  return formatDateInput(addDays(new Date(), -1));
}

function confirmTrackerDelete(label: string) {
  return window.confirm(`Delete ${label}? This permanently removes the tracker from Rewards.`);
}

function formatCardDisplayName(cards: PortfolioCard[], card?: PortfolioCard | null, fallback = "Card bonus") {
  if (!card) return fallback;
  const nickname = String(card.nickname || "").trim();
  if (nickname) return nickname;
  return getShortCardLabel(cards, card) || card.name || fallback;
}

export default function SignupBonusPanel({
  activeCreditCards,
  bonuses,
  bonusesReady = true,
  transactions,
  getTransactionScopeCompleteness,
  progressCache: providedProgressCache = null,
  customValuations,
  isNarrowPhone,
  proEnabled = false,
  referenceDate = new Date(),
  onChange,
  onUpgrade,
  entryRequest = null,
  focusRequest = null,
  onFocusRequestConsumed,
}: SignupBonusPanelProps) {
  const toast = useToast();
  const privacyMode = usePrivacyMode();
  const {
    expanded: sectionExpanded,
    setExpanded: setSectionExpanded,
    toggleExpanded: toggleSectionExpanded,
  } = useRewardsSectionDisclosure("welcome-bonuses");
  const [showForm, setShowForm] = useState(false);
  const [showBrowseBonuses, setShowBrowseBonuses] = useState(false);
  const [selectedBrowseCardId, setSelectedBrowseCardId] = useState("all");
  const consumedEntryRequestId = useRef(0);
  const sectionRef = useRef<HTMLElement | null>(null);
  const [editingBonusId, setEditingBonusId] = useState<string | null>(null);
  const [payoutBonusId, setPayoutBonusId] = useState<string | null>(null);
  const [formStep, setFormStep] = useState<0 | 1>(0);
  const [form, setForm] = useState(EMPTY_BONUS_FORM);
  const linkedTrackingLocked = shouldShowGating() && !proEnabled;
  const progressTransactions = useMemo(() => linkedTrackingLocked ? [] : transactions, [linkedTrackingLocked, transactions]);
  const progressCache = useMemo(
    () => normalizeSignupBonusProgressCache(providedProgressCache),
    [providedProgressCache]
  );
  const progressCacheForCalculation = useMemo(() => linkedTrackingLocked ? {} : progressCache, [linkedTrackingLocked, progressCache]);

  const progressList = useMemo(
    () => buildSignupBonusProgressList({
      bonuses,
      cards: activeCreditCards,
      transactions: progressTransactions as never[],
      ...(customValuations ? { customValuations } : {}),
      progressCache: progressCacheForCalculation,
      referenceDate,
      ...(!linkedTrackingLocked && getTransactionScopeCompleteness
        ? { getTransactionScopeCompleteness }
        : {}),
    }),
    [
      activeCreditCards,
      bonuses,
      customValuations,
      getTransactionScopeCompleteness,
      linkedTrackingLocked,
      progressCacheForCalculation,
      progressTransactions,
      referenceDate,
    ]
  );
  const payoutProgress = useMemo(
    () => progressList.find((item) => String(item.bonus.id) === payoutBonusId) || null,
    [payoutBonusId, progressList]
  );
  const activeCount = progressList.filter((item) => item.status !== "target_reached" && item.status !== "expired").length;
  const activeProgressList = progressList.filter((item) => item.status !== "target_reached" && item.status !== "expired");
  const displayProgressList = progressList.filter((item) => item.status !== "expired");
  const missingProgressCount = linkedTrackingLocked ? 0 : activeProgressList.filter((item) => item.dataStatus === "missing").length;
  const cachedProgressCount = linkedTrackingLocked ? 0 : activeProgressList.filter((item) => item.dataStatus === "cached").length;
  const partialProgressCount = linkedTrackingLocked ? 0 : activeProgressList.filter((item) => item.dataStatus === "partial").length;
  const totalRewardValue = activeProgressList.reduce((sum, item) => {
    const termsConfirmed = item.bonus.offerTermsSource === "user_approved" &&
      item.bonus.deadlineSource === "user_confirmed" &&
      Boolean(item.bonus.userConfirmedAt) &&
      Boolean(item.bonus.startDate && item.bonus.endDate) &&
      item.bonus.approvedTermsFingerprint === buildSignupBonusTermsFingerprint(item.bonus);
    const rewardCurrency = String(item.bonus.rewardCurrency || "").trim().toUpperCase();
    if (!termsConfirmed || (rewardCurrency !== "CASH" && !item.rewardValueEvidenceVerified)) return sum;
    return sum + item.rewardValue;
  }, 0);
  const totalRemainingSpend = activeProgressList.reduce((sum, item) => sum + item.remainingSpend, 0);
  const nextDeadline = activeProgressList
    .filter((item) => item.bonus.endDate)
    .sort((left, right) => String(left.bonus.endDate).localeCompare(String(right.bonus.endDate)))[0] || null;
  const selectedCard = activeCreditCards.find((candidate) => String(candidate.id) === form.cardId) || null;
  const cardGroups = useMemo(
    () => buildCardSelectionGroups(activeCreditCards, (cards, card) => formatCardDisplayName(cards as PortfolioCard[], card as PortfolioCard, String(card?.name || "Card"))) as Array<{ label: string; cards: PortfolioCard[] }>,
    [activeCreditCards]
  );
  const cardOptions = useMemo(
    () => cardGroups.flatMap((group) =>
      group.cards.map((card) => ({
        value: String(card.id),
        label: formatCardDisplayName(activeCreditCards, card, card.name || "Card"),
        group: group.label,
      }))
    ),
    [activeCreditCards, cardGroups]
  );
  const trackedBonusIds = useMemo(
    () => new Set(bonuses.map((bonus) => String(bonus.catalogDefinitionId || bonus.id))),
    [bonuses]
  );
  const browseCards = useMemo(() => {
    if (selectedBrowseCardId === "all") return activeCreditCards;
    const selected = activeCreditCards.find((card) => String(card.id) === selectedBrowseCardId);
    return selected ? [selected] : activeCreditCards;
  }, [activeCreditCards, selectedBrowseCardId]);
  const browseableBonuses = useMemo(() => {
    const catalog = getBrowseablePublicWelcomeBonusesForCards(browseCards, referenceDate);
    return catalog.filter((bonus) => !trackedBonusIds.has(String(bonus.id)));
  }, [browseCards, referenceDate, trackedBonusIds]);
  const inferredCardCurrency = inferRewardCurrency(selectedCard);
  const inferredCurrency = String(form.rewardCurrency || inferredCardCurrency).trim().toUpperCase();
  const inferredCurrencyLabel = formatCurrencyLabel(inferredCurrency);
  const detectedCentsPerPoint = Number((VALUATIONS as Record<string, number>)[inferredCurrency] || 1);
  const hasSectionContent = displayProgressList.length > 0;
  const visibleSectionExpanded = sectionExpanded && hasSectionContent;

  const hasFocusedBonus = Boolean(
    focusRequest?.bonusId
    && displayProgressList.some((item) => String(item.bonus.id) === focusRequest.bonusId)
  );
  const handleFocusedBonus = useCallback((request: { bonusId: string; intent?: "confirm_payout" }) => {
    if (request.intent === "confirm_payout") setPayoutBonusId(request.bonusId);
  }, []);

  const focusedBonusId = useWelcomeBonusOpportunityTargetFocus({
    request: focusRequest,
    bonusesReady,
    targetExists: hasFocusedBonus,
    hasSectionContent,
    sectionRef,
    onExpand: setSectionExpanded,
    onTargetFocused: handleFocusedBonus,
    ...(onFocusRequestConsumed ? { onConsumed: onFocusRequestConsumed } : {}),
  });

  useEffect(() => {
    if (selectedBrowseCardId === "all") return;
    if (!activeCreditCards.some((card) => String(card.id) === selectedBrowseCardId)) {
      setSelectedBrowseCardId("all");
    }
  }, [activeCreditCards, selectedBrowseCardId]);

  useEffect(() => {
    if (!entryRequest || entryRequest.id === consumedEntryRequestId.current) return;
    consumedEntryRequestId.current = entryRequest.id;
    if (entryRequest.target !== "bonus") {
      setShowBrowseBonuses(false);
      setShowForm(false);
      return;
    }
    setForm(EMPTY_BONUS_FORM);
    setEditingBonusId(null);
    setFormStep(0);
    setShowForm(false);
    setShowBrowseBonuses(true);
    haptic.selection();
  }, [entryRequest]);

  useEffect(() => {
    if (linkedTrackingLocked) return undefined;
    if (progressList.length === 0) return undefined;
    let cancelled = false;
    (async () => {
      const completed = progressList.filter((item) => item.status === "target_reached");
      if (completed.length === 0) return;
      const saved = await db.get(SIGNUP_BONUS_NOTIFIED_KEY);
      const notified = saved && typeof saved === "object" ? { ...(saved as Record<string, number>) } : {};
      const freshCompletions = completed.filter((item) => !notified[item.bonus.id]);
      if (freshCompletions.length === 0) return;
      const { scheduleSignupBonusCompletionNotification } = await import("../signupBonusNotifications.js");
      for (const item of freshCompletions) {
        if (cancelled) return;
        const cardName = formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "your card");
        const rewardLabel = formatRewardAmount(item.bonus.rewardAmount, item.bonus.rewardCurrency);
        window.toast?.success?.(`${cardName} welcome bonus target hit. Confirm the bonus posts with your issuer.`);
        await scheduleSignupBonusCompletionNotification({ id: item.bonus.id, cardName, rewardLabel });
        notified[item.bonus.id] = Date.now();
      }
      if (!cancelled) await db.set(SIGNUP_BONUS_NOTIFIED_KEY, notified);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCreditCards, linkedTrackingLocked, progressList]);

  const resetForm = () => {
    setForm(EMPTY_BONUS_FORM);
    setEditingBonusId(null);
    setFormStep(0);
  };

  const backFromBonusForm = () => {
    if (formStep > 0) {
      setFormStep(0);
    } else {
      resetForm();
      setShowForm(false);
      setShowBrowseBonuses(true);
    }
    haptic.selection();
  };

  const startEditBonus = (bonus: SignupBonus) => {
    const currentTermsFingerprint = buildSignupBonusTermsFingerprint(bonus);
    const currentTermsConfirmed = bonus.offerTermsSource === "user_approved" &&
      bonus.deadlineSource === "user_confirmed" &&
      Boolean(bonus.userConfirmedAt) &&
      bonus.approvedTermsFingerprint === currentTermsFingerprint;
    const currentProgress = progressList.find((item) => item.bonus.id === bonus.id);
    const remainingConfirmedPlan = currentProgress?.plannedSpendEvidenceStatus === "fresh"
      ? currentProgress.remainingPlannedEligibleSpend
      : null;
    setForm({
      draftId: bonus.id,
      catalogDefinitionId: String(bonus.catalogDefinitionId || ""),
      cardId: String(bonus.cardId || ""),
      rewardAmount: String(bonus.rewardAmount || ""),
      rewardCurrency: String(bonus.rewardCurrency || ""),
      spendRequired: String(bonus.spendRequired || ""),
      plannedEligibleSpend: remainingConfirmedPlan == null ? "" : String(remainingConfirmedPlan),
      plannedSpendConfirmed: false,
      startDate: String(bonus.startDate || ""),
      endDate: String(bonus.endDate || ""),
      manualSpent: bonus.manualSpent == null ? "" : String(bonus.manualSpent),
      manualSpendDate: String(bonus.manualSpendEvidence?.transactionDate || ""),
      manualSpendMerchant: String(bonus.manualSpendEvidence?.merchant || ""),
      manualSpendSinglePurchaseConfirmed: Boolean(bonus.manualSpendEvidence),
      notes: String(bonus.notes || ""),
      sourceKind: bonus.sourceKind === "catalog" ? "catalog" : "manual",
      termsConfirmed: currentTermsConfirmed,
      catalogSourceUrl: String(bonus.catalogSourceUrl || ""),
      catalogVersion: String(bonus.catalogVersion || ""),
      catalogTermsFingerprint: String(bonus.catalogTermsFingerprint || ""),
      reviewedAt: String(bonus.reviewedAt || ""),
    });
    setEditingBonusId(bonus.id);
    setFormStep(0);
    setShowBrowseBonuses(false);
    setShowForm(true);
    haptic.selection();
  };

  const validateBonusReward = (returnToStep = false) => {
    if (!form.cardId) {
      haptic.warning();
      toast.warning("Choose the card tied to this welcome bonus.");
      if (returnToStep) setFormStep(0);
      return false;
    }
    if (!Number.isFinite(Number(form.rewardAmount)) || Number(form.rewardAmount) <= 0) {
      haptic.warning();
      toast.warning("Bonus amount must be a positive number.");
      if (returnToStep) setFormStep(0);
      return false;
    }
    return true;
  };

  const moveToBonusTracking = () => {
    if (!validateBonusReward()) return;
    setFormStep(1);
    haptic.selection();
  };

  const saveBonus = () => {
    if (!validateBonusReward(true)) return;
    if (!Number.isFinite(Number(form.spendRequired)) || Number(form.spendRequired) <= 0) {
      haptic.warning();
      toast.warning("Spend required must be a positive number.");
      return;
    }
    if (form.manualSpent.trim() && (!Number.isFinite(Number(form.manualSpent)) || Number(form.manualSpent) < 0)) {
      haptic.warning();
      toast.warning("Manual spent must be zero or a positive number.");
      return;
    }
    if (
      form.plannedEligibleSpend.trim() &&
      (!Number.isFinite(Number(form.plannedEligibleSpend)) || Number(form.plannedEligibleSpend) < 0)
    ) {
      haptic.warning();
      toast.warning("Planned eligible purchases must be zero or a positive number.");
      return;
    }
    if (Number(form.plannedEligibleSpend) > 0 && !form.plannedSpendConfirmed) {
      haptic.warning();
      toast.warning("Confirm that the planned amount is only remaining purchases you already expect to make without the bonus.");
      return;
    }
    if (!form.startDate || !form.endDate) {
      haptic.warning();
      toast.warning("Enter the actual approval, account-open, or offer-start date and the issuer deadline before saving this tracker.");
      return;
    }
    if (form.startDate && form.endDate && form.startDate > form.endDate) {
      haptic.warning();
      toast.warning("Tracking start must be before the deadline.");
      return;
    }
    if (Number(form.manualSpent) > 0 && (
      !form.manualSpendDate ||
      form.manualSpendDate > formatDateInput(referenceDate) ||
      (form.startDate && form.manualSpendDate < form.startDate) ||
      (form.endDate && form.manualSpendDate > form.endDate)
    )) {
      haptic.warning();
      toast.warning("Manual spend must use a purchase date inside the tracked offer window and no later than today.");
      return;
    }
    if (Number(form.manualSpent) > 0 && !form.manualSpendSinglePurchaseConfirmed) {
      haptic.warning();
      toast.warning("Confirm that the manual amount is one unsynced eligible purchase, not a total across purchases.");
      return;
    }
    if (!editingBonusId && bonuses.length >= MAX_TRACKED_SIGNUP_BONUSES) {
      haptic.warning();
      toast.warning(`You're tracking the max of ${MAX_TRACKED_SIGNUP_BONUSES} welcome bonuses. Archive or remove one to add another.`);
      return;
    }
    const card = activeCreditCards.find((candidate) => String(candidate.id) === form.cardId);
    const existingBonus = editingBonusId ? bonuses.find((bonus) => bonus.id === editingBonusId) || null : null;
    const rewardCurrency = resolveSignupBonusFormRewardCurrency({
      sourceKind: form.sourceKind,
      ...(form.sourceKind === "catalog" && form.catalogDefinitionId
        ? { catalogDefinitionId: form.catalogDefinitionId }
        : {}),
      formRewardCurrency: form.rewardCurrency,
      cardId: form.cardId,
      existingCardId: existingBonus?.cardId,
      existingRewardCurrency: existingBonus?.rewardCurrency,
      inferredCardCurrency: inferRewardCurrency(card),
    });
    if (!rewardCurrency) {
      haptic.warning();
      toast.warning("Reward currency could not be verified. Reopen the issuer offer and try again.");
      return;
    }
    const payoutIdentityChanged = Boolean(
      existingBonus?.payoutEvidence &&
      (String(existingBonus.cardId) !== form.cardId || String(existingBonus.rewardCurrency).toUpperCase() !== rewardCurrency)
    );
    if (
      payoutIdentityChanged &&
      !window.confirm("Changing the card or reward currency removes the saved payout confirmation. Continue?")
    ) {
      return;
    }
    const termsFingerprint = buildSignupBonusTermsFingerprint({
      cardId: form.cardId,
      rewardAmount: Number(form.rewardAmount),
      rewardCurrency,
      spendRequired: Number(form.spendRequired),
      startDate: form.startDate || null,
      endDate: form.endDate || null,
    });
    const existingAttestationValid = Boolean(
      existingBonus?.offerTermsSource === "user_approved" &&
      existingBonus.deadlineSource === "user_confirmed" &&
      existingBonus.userConfirmedAt &&
      existingBonus.approvedTermsFingerprint === termsFingerprint
    );
    if (!form.termsConfirmed) {
      haptic.warning();
      toast.warning("Confirm that the reward, spend target, and dates match your approved issuer offer.");
      return;
    }
    const recordedAt = formatDateInput(referenceDate);
    const requestedManualSpent = Math.max(0, Number(form.manualSpent) || 0);
    const nextManualEvidence = requestedManualSpent > 0
      ? buildSignupBonusManualSpendEvidence({
          cardId: form.cardId,
          amount: requestedManualSpent,
          transactionDate: form.manualSpendDate,
          merchant: form.manualSpendMerchant,
          recordedAt,
        })
      : null;
    if (requestedManualSpent > 0 && !nextManualEvidence) {
      haptic.warning();
      toast.warning("Add the purchase date and merchant for manual spend so Catalyst can prevent duplicate counting after sync.");
      return;
    }
    const manualSpendEvidence = nextManualEvidence &&
      existingBonus?.manualSpendEvidence?.fingerprint === nextManualEvidence.fingerprint
      ? existingBonus.manualSpendEvidence
      : nextManualEvidence;
    const draftBonus = normalizeSignupBonuses([{
      id: editingBonusId || form.draftId || `signup-bonus-${Date.now()}`,
      cardId: form.cardId,
      cardName: card?.name || null,
      rewardAmount: form.rewardAmount,
      rewardCurrency,
      spendRequired: form.spendRequired,
      plannedEligibleSpend: form.plannedEligibleSpend.trim() ? form.plannedEligibleSpend : null,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      manualSpent: form.manualSpent,
      ...(manualSpendEvidence ? { manualSpendEvidence } : {}),
      sourceKind: form.sourceKind,
      offerTermsSource: "user_approved",
      deadlineSource: "user_confirmed",
      userConfirmedAt: existingAttestationValid ? existingBonus?.userConfirmedAt : recordedAt,
      approvedTermsFingerprint: termsFingerprint,
      ...(form.catalogSourceUrl ? { catalogSourceUrl: form.catalogSourceUrl } : {}),
      ...(form.catalogVersion ? { catalogVersion: form.catalogVersion } : {}),
      ...(form.catalogTermsFingerprint ? { catalogTermsFingerprint: form.catalogTermsFingerprint } : {}),
      reviewedAt: form.reviewedAt || null,
      notes: form.notes.trim() || null,
      ...(!payoutIdentityChanged && existingBonus?.payoutEvidence
        ? { payoutEvidence: existingBonus.payoutEvidence }
        : { payoutEvidence: null }),
    }])[0];
    if (!draftBonus) return;
    const transactionScopeCompleteness = linkedTrackingLocked
      ? null
      : getTransactionScopeCompleteness?.(card || null, draftBonus) ?? null;
    const draftProgress = calculateSignupBonusProgress({
      bonus: draftBonus,
      card: card || null,
      transactions: progressTransactions as never[],
      ...(customValuations ? { customValuations } : {}),
      referenceDate,
      progressCache: progressCacheForCalculation,
      transactionScopeComplete: transactionScopeCompleteness === true,
      transactionScopeIncomplete: transactionScopeCompleteness === false,
    });
    const requestedPlannedSpend = Math.max(0, Number(form.plannedEligibleSpend) || 0);
    const plannedSpendEvidence = requestedPlannedSpend > 0
      ? buildSignupBonusPlannedSpendEvidence({
          cardId: form.cardId,
          amount: requestedPlannedSpend,
          recordedAt,
          countedSpendAtRecord: draftProgress.totalSpend,
          termsFingerprint,
          manualSpendFingerprintAtRecord: manualSpendEvidence?.fingerprint || null,
        })
      : null;
    if (requestedPlannedSpend > 0 && !plannedSpendEvidence) {
      haptic.warning();
      toast.warning("The remaining purchase plan could not be verified. Review the amount and confirmed offer terms.");
      return;
    }
    const normalized = normalizeSignupBonuses([{
      ...draftBonus,
      ...(plannedSpendEvidence ? { plannedSpendEvidence } : { plannedSpendEvidence: null }),
    }])[0];
    if (!normalized) return;
    const nextBonuses = editingBonusId
      ? bonuses.map((bonus) => (bonus.id === editingBonusId ? normalized : bonus))
      : [normalized, ...bonuses].slice(0, MAX_TRACKED_SIGNUP_BONUSES);
    onChange(nextBonuses);
    resetForm();
    setShowForm(false);
    haptic.success();
  };

  const trackCatalogBonus = (catalogBonus: BrowseablePublicWelcomeBonus) => {
    const catalogReferenceMetadata = catalogBonus as Record<string, unknown>;
    if (catalogReferenceMetadata.instantOffer === true) {
      haptic.warning();
      toast.warning("This one's granted on approval, so there's no spend to track.");
      return;
    }
    if (bonuses.length >= MAX_TRACKED_SIGNUP_BONUSES) {
      haptic.warning();
      toast.warning(`You're tracking the max of ${MAX_TRACKED_SIGNUP_BONUSES} welcome bonuses. Archive or remove one to add another.`);
      return;
    }
    const spendWindowDays = Math.max(1, Math.round(Number(catalogBonus.spendWindowDays) || 90));
    const noteParts = [
      "Catalog terms are an unverified reference until you confirm every amount, threshold, and deadline with the issuer.",
      catalogBonus.isVariableOffer ? "Variable/as-high-as public offer; edit the amount if your approved offer differs." : null,
      catalogBonus.notes || null,
      `Public offer window: ${spendWindowDays} days. Use the dates in your approval or issuer offer terms; Catalyst does not infer them.`,
    ].filter(Boolean);
    setForm({
      draftId: createSignupBonusInstanceId(bonuses),
      catalogDefinitionId: String(catalogBonus.id || ""),
      cardId: String(catalogBonus.matchedCardId || ""),
      rewardAmount: String(catalogBonus.rewardAmount || ""),
      rewardCurrency: String(catalogBonus.rewardCurrency || "").trim().toUpperCase(),
      spendRequired: String(catalogBonus.spendRequired || ""),
      plannedEligibleSpend: "",
      plannedSpendConfirmed: false,
      startDate: "",
      endDate: "",
      manualSpent: "",
      manualSpendDate: "",
      manualSpendMerchant: "",
      manualSpendSinglePurchaseConfirmed: false,
      notes: noteParts.join(" "),
      sourceKind: "catalog",
      termsConfirmed: false,
      catalogSourceUrl: String(catalogBonus.source || ""),
      catalogVersion: String(catalogBonus.catalogVersion || "runtime-unversioned"),
      catalogTermsFingerprint: buildSignupBonusCatalogTermsFingerprint({
        id: catalogBonus.id,
        rewardAmount: catalogBonus.rewardAmount,
        rewardCurrency: catalogBonus.rewardCurrency,
        spendRequired: catalogBonus.spendRequired,
        spendWindowDays: catalogBonus.spendWindowDays,
        reviewedAt: catalogBonus.catalogReviewedAt,
        source: catalogBonus.source,
        catalogVersion: catalogBonus.catalogVersion || "runtime-unversioned",
      }),
      reviewedAt: String(catalogBonus.catalogReviewedAt || ""),
    });
    setEditingBonusId(null);
    setFormStep(1);
    setShowBrowseBonuses(false);
    setShowForm(true);
    haptic.selection();
    const cardLabel = catalogBonus.matchedCardName || catalogBonus.cardName || "card";
    toast.info(`Confirm the actual amount, spend terms, and dates for the ${cardLabel} offer.`);
  };

  const savePayoutConfirmation = async (value: SignupBonusPayoutFormValue) => {
    if (!payoutProgress) return false;
    const now = new Date();
    const confirmedAt = now.toISOString();
    const postedRewardAmount = Number(value.postedRewardAmount);
    const valuationEvidence = getSignupBonusRewardValueEvidence(
      { ...payoutProgress.bonus, rewardAmount: postedRewardAmount },
      customValuations || {},
      now
    );
    const valuation = valuationEvidence.verified && valuationEvidence.source !== "unverified"
      ? {
          valueUsd: valuationEvidence.value,
          centsPerPoint: valuationEvidence.centsPerPoint,
          source: valuationEvidence.source,
          sourceUrl: valuationEvidence.sourceUrl,
          reviewedAt: valuationEvidence.reviewedAt,
          valuedAt: confirmedAt,
        }
      : null;
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: payoutProgress.bonus.id,
      cardId: payoutProgress.bonus.cardId,
      rewardCurrency: payoutProgress.bonus.rewardCurrency,
      startDate: payoutProgress.bonus.startDate,
      postedRewardAmount,
      postedAt: value.postedAt,
      confirmedAt,
      referenceTime: confirmedAt,
      valuation,
    });
    if (!payoutEvidence) {
      haptic.warning();
      toast.warning("Review the posted amount and date. The posting date must be within the tracked account timeline and no later than today.");
      return false;
    }
    const result = await onChange(bonuses.map((bonus) =>
      bonus.id === payoutProgress.bonus.id ? { ...bonus, payoutEvidence } : bonus
    ));
    if (result === false) return false;
    setPayoutBonusId(null);
    haptic.success();
    toast.success(
      payoutEvidence.valuation
        ? "Payout saved as user-confirmed value; it remains outside verified totals"
        : "Payout receipt saved without a dollar valuation"
    );
    return true;
  };

  const removePayoutConfirmation = async () => {
    if (!payoutProgress) return false;
    if (!window.confirm("Remove this payout confirmation? The bonus will return to Awaiting Payout.")) return false;
    const result = await onChange(bonuses.map((bonus) =>
      bonus.id === payoutProgress.bonus.id ? { ...bonus, payoutEvidence: null } : bonus
    ));
    if (result === false) return false;
    setPayoutBonusId(null);
    haptic.warning();
    toast.success("Payout confirmation removed");
    return true;
  };

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="fade-in"
      data-rewards-open-section="welcome-bonuses"
      data-rewards-panel-card="welcome-bonuses"
      style={hasSectionContent
        ? { ...rewardsSectionBoundaryStyle(10), ...rewardsResponsivePanelStyle, outline: "none" }
        : { outline: "none" }}
    >
      {hasSectionContent ? (
      <div data-rewards-tracker-section-header="welcome-bonuses" style={rewardsSectionHeaderStyle}>
        <div style={rewardsResponsiveHeaderStyle}>
          <RewardsSectionDisclosureToggle
            sectionId="welcome-bonuses"
            label="Track Bonuses"
            expanded={visibleSectionExpanded}
            disabled={!hasSectionContent}
            onToggle={() => {
              toggleSectionExpanded();
              haptic.selection();
            }}
          >
            <div style={rewardsSectionTitleClusterStyle}>
              <span style={rewardsSectionIconStyle(T.status.green)}>
                <CreditCard size={16} />
              </span>
              <div style={rewardsSectionTitleContentStyle}>
                <div style={rewardsSectionTitleStyle}>
                  Track Bonuses
                </div>
                <span style={rewardsSectionStatusPillStyle(T.status.green)}>
                  {activeCount} active
                </span>
              </div>
            </div>
          </RewardsSectionDisclosureToggle>
        </div>
        {visibleSectionExpanded && (
          <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
          {(linkedTrackingLocked || missingProgressCount > 0 || cachedProgressCount > 0 || partialProgressCount > 0) && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {linkedTrackingLocked ? (
                <span style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.purple}24`, background: `${T.status.purple}10`, color: T.status.purple, fontSize: 9.5, fontWeight: 900 }}>
                  Manual tracking
                </span>
              ) : null}
              {missingProgressCount > 0 ? (
                <span style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.amber}24`, background: `${T.status.amber}10`, color: T.status.amber, fontSize: 9.5, fontWeight: 900 }}>
                  Awaiting transactions
                </span>
              ) : null}
              {cachedProgressCount > 0 ? (
                <span style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.accent.primary}24`, background: `${T.accent.primary}10`, color: T.accent.primary, fontSize: 9.5, fontWeight: 900 }}>
                  Last known progress
                </span>
              ) : null}
              {partialProgressCount > 0 ? (
                <span style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.amber}24`, background: `${T.status.amber}10`, color: T.status.amber, fontSize: 9.5, fontWeight: 900 }}>
                  Review transaction data
                </span>
              ) : null}
            </div>
          )}
          </div>
        )}
      </div>
      ) : null}

      <div id="welcome-bonuses-content" data-rewards-section-content="welcome-bonuses" hidden={!visibleSectionExpanded} style={{ display: visibleSectionExpanded ? "contents" : "none" }}>
      {activeCount > 0 && (
        <RewardsMetricStrip
          name="welcome-bonuses"
          compact
          metrics={[
            { label: "Estimated tracked value", value: totalRewardValue > 0 ? formatPrivateMoney(totalRewardValue, privacyMode) : privacyMode ? PRIVATE_CURRENCY_MASK : "$0", detail: "confirmed offer terms", tone: T.text.primary },
            {
              label: "Remaining",
              value: totalRemainingSpend > 0 ? formatPrivateMoney(totalRemainingSpend, privacyMode) : privacyMode ? PRIVATE_CURRENCY_MASK : "$0",
              detail: linkedTrackingLocked ? "manual tracking" : missingProgressCount > 0 || partialProgressCount > 0 ? "review needed" : cachedProgressCount > 0 ? "last known" : "offer requirement",
              tone: missingProgressCount > 0 || partialProgressCount > 0 ? T.status.amber : totalRemainingSpend > 0 ? T.accent.primary : T.status.green,
            },
            { label: "Deadline", value: nextDeadline ? formatDate(nextDeadline.bonus.endDate) : "None", detail: nextDeadline?.daysLeft != null ? `${nextDeadline.daysLeft} days left` : "no deadline", tone: nextDeadline ? T.status.amber : T.text.dim },
          ]}
        />
      )}

      {showForm && (
        <RewardsEntrySheet
          open
          onClose={() => { resetForm(); setShowForm(false); }}
          {...(formStep > 0 || !editingBonusId ? { onBack: backFromBonusForm, backLabel: formStep > 0 ? "Back to bonus details" : "Back to browse bonuses" } : {})}
          eyebrow="Bonus Workspace"
          title={editingBonusId ? "Edit Welcome Bonus" : "Add Welcome Bonus"}
          description="Choose the card and reward, then set the spend target and timing."
          accent={T.status.purple}
        >
          <ManualEntrySteps
            steps={[
              { label: "Reward", description: "Card & amount", filled: Boolean(form.cardId && Number(form.rewardAmount) > 0) },
              { label: "Tracking", description: "Spend & timing", filled: Boolean(Number(form.spendRequired) > 0 || form.endDate) },
            ]}
            currentStep={formStep}
            onStepChange={(nextStep) => {
              if (nextStep === 1) moveToBonusTracking();
              else {
                setFormStep(0);
                haptic.selection();
              }
            }}
            accent={T.status.purple}
            ariaLabel="Bonus form steps"
            variant="line"
          />
          {formStep === 0 ? (
            <>
              <ManualEntrySection
                label="Reward"
                description={form.sourceKind === "catalog"
                  ? "Catalyst loads the public offer's reward type; confirm or edit it against your approved terms."
                  : "Confirm whether the approved offer is cash or points; the selected card is only a starting suggestion."}
                accent={T.status.purple}
                variant="plain"
              >
                <ManualFieldGrid minWidth={145} style={{ paddingTop: 2 }}>
                  <ManualField label="Card" hint="Required">
                    <SearchableSelect
                      options={cardOptions}
                      value={form.cardId || null}
                      onChange={(cardId) => setForm((prev) => ({
                        ...prev,
                        cardId,
                        termsConfirmed: false,
                        plannedSpendConfirmed: false,
                      }))}
                      placeholder="Choose card"
                      searchPlaceholder="Search cards"
                      forceSheet
                      buttonStyle={bonusSelectButtonStyle}
                    />
                  </ManualField>
                  <ManualField label="Reward type" hint="Confirm">
                    <SearchableSelect
                      options={REWARD_CURRENCY_OPTIONS}
                      value={inferredCurrency || null}
                      onChange={(rewardCurrency) => setForm((prev) => ({
                        ...prev,
                        rewardCurrency,
                        termsConfirmed: false,
                        plannedSpendConfirmed: false,
                      }))}
                      placeholder="Cash or points"
                      searchPlaceholder="Search reward types"
                      forceSheet
                      buttonStyle={bonusSelectButtonStyle}
                    />
                  </ManualField>
                  <ManualField label="Bonus amount" hint={inferredCurrency === "CASH" ? "Cash back" : "Points"}>
                    <ManualAffixField prefix={inferredCurrency === "CASH" ? "$" : undefined} suffix={inferredCurrency === "CASH" ? undefined : "pts"}>
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.rewardAmount} onChange={(event) => setForm((prev) => ({ ...prev, rewardAmount: event.target.value, termsConfirmed: false, plannedSpendConfirmed: false }))} placeholder={inferredCurrency === "CASH" ? "200" : "60000"} aria-label="Bonus amount" style={{ ...manualEntryMonoInputStyle, paddingLeft: inferredCurrency === "CASH" ? 30 : 14, paddingRight: inferredCurrency === "CASH" ? 14 : 42 }} />
                    </ManualAffixField>
                  </ManualField>
                </ManualFieldGrid>
              </ManualEntrySection>
              <ManagedValueNotice accent={T.status.purple}>
                {selectedCard
                  ? form.sourceKind === "catalog"
                    ? `${inferredCurrencyLabel} · Loaded from the public offer; confirm above`
                    : inferredCurrency === "CASH"
                      ? `${inferredCurrencyLabel} · Face-value cash reward`
                      : `${inferredCurrencyLabel} · ${detectedCentsPerPoint.toFixed(1)}¢/pt estimate`
                  : "Choose a card and confirm the approved offer's reward type."}
              </ManagedValueNotice>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8 }}>
                <button type="button" onClick={moveToBonusTracking} style={manualEntryPrimaryActionStyle(T.status.purple)}>
                  Continue
                </button>
                <button type="button" onClick={() => { resetForm(); setShowForm(false); haptic.selection(); }} style={{ ...manualEntrySecondaryActionStyle, minWidth: 76 }}>
                  Close
                </button>
              </div>
            </>
          ) : (
            <>
              <ManualEntrySection label="Spend Goal" description="Use the manual field for one eligible unsynced purchase, never an aggregate across purchases." accent={T.status.purple} variant="plain">
                <ManualFieldGrid minWidth={140} style={{ paddingTop: 2 }}>
                  <ManualField label="Spend required">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.spendRequired} onChange={(event) => setForm((prev) => ({ ...prev, spendRequired: event.target.value, termsConfirmed: false, plannedSpendConfirmed: false }))} placeholder="3000" aria-label="Spend required" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                  <ManualField label="One unsynced purchase" hint="Optional">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.manualSpent} onChange={(event) => setForm((prev) => ({ ...prev, manualSpent: event.target.value, manualSpendSinglePurchaseConfirmed: false, plannedSpendConfirmed: false }))} placeholder="0" aria-label="One unsynced purchase amount" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                  <ManualField label="Remaining Planned Purchases" hint="Optional">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.plannedEligibleSpend} onChange={(event) => setForm((prev) => ({ ...prev, plannedEligibleSpend: event.target.value, plannedSpendConfirmed: false }))} placeholder="0" aria-label="Remaining planned purchases" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                </ManualFieldGrid>
                <ManagedValueNotice accent={T.status.purple}>
                  Enter only eligible purchases not yet charged that you expect to make without the bonus. Catalyst will not recommend extra spending to close a gap.
                </ManagedValueNotice>
                {Number(form.plannedEligibleSpend) > 0 ? (
                  <label style={{ display: "flex", alignItems: "flex-start", gap: 9, color: T.text.secondary, fontSize: 11, fontWeight: 750, lineHeight: 1.45, marginTop: 10 }}>
                    <input
                      type="checkbox"
                      checked={form.plannedSpendConfirmed}
                      onChange={(event) => setForm((prev) => ({ ...prev, plannedSpendConfirmed: event.target.checked }))}
                      aria-label="Confirm remaining planned purchases"
                      style={{ marginTop: 2, accentColor: T.status.purple }}
                    />
                    <span>I confirm this is the remaining amount I already expect to spend without the bonus. Confirmation expires after 14 days and decreases as eligible activity syncs.</span>
                  </label>
                ) : null}
              </ManualEntrySection>

              {Number(form.manualSpent) > 0 ? (
                <ManualEntrySection label="Manual Purchase Evidence" description="Record exactly one purchase so Catalyst can remove this amount if that purchase later syncs." accent={T.status.purple} variant="plain" style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}>
                  <ManualFieldGrid minWidth={140} style={{ paddingTop: 2 }}>
                    <ManualField label="Purchase date" hint="Required">
                      <DatePickerField value={form.manualSpendDate} onChange={(manualSpendDate) => setForm((prev) => ({ ...prev, manualSpendDate, manualSpendSinglePurchaseConfirmed: false, plannedSpendConfirmed: false }))} placeholder="Select date" ariaLabel="Manual spend purchase date" title="Select manual spend purchase date" style={manualEntryInputStyle} />
                    </ManualField>
                    <ManualField label="Merchant" hint="Required">
                      <input value={form.manualSpendMerchant} onChange={(event) => setForm((prev) => ({ ...prev, manualSpendMerchant: event.target.value, manualSpendSinglePurchaseConfirmed: false, plannedSpendConfirmed: false }))} placeholder="Merchant name" aria-label="Manual spend merchant" style={manualEntryInputStyle} />
                    </ManualField>
                  </ManualFieldGrid>
                  <label style={{ display: "flex", alignItems: "flex-start", gap: 9, color: T.text.secondary, fontSize: 11, fontWeight: 750, lineHeight: 1.45, marginTop: 10 }}>
                    <input
                      type="checkbox"
                      checked={form.manualSpendSinglePurchaseConfirmed}
                      onChange={(event) => setForm((prev) => ({ ...prev, manualSpendSinglePurchaseConfirmed: event.target.checked, plannedSpendConfirmed: false }))}
                      aria-label="Confirm one unsynced purchase"
                      style={{ marginTop: 2, accentColor: T.status.purple }}
                    />
                    <span>This amount is one eligible unsynced purchase, not a total across multiple purchases.</span>
                  </label>
                </ManualEntrySection>
              ) : null}

              <ManualEntrySection label="Offer Timing" description="Enter the actual approval, account-open, or offer-start date and issuer deadline from your approved offer. Public offer windows are never auto-applied." accent={T.status.purple} variant="plain" style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}>
                <ManualFieldGrid minWidth={140} style={{ paddingTop: 2 }}>
                  <ManualField label="Tracking Start" hint="Required">
                    <DatePickerField value={form.startDate} onChange={(startDate) => setForm((prev) => ({ ...prev, startDate, termsConfirmed: false, plannedSpendConfirmed: false }))} placeholder="Select date" ariaLabel="Bonus tracking start date" title="Select bonus tracking start date" style={manualEntryInputStyle} />
                  </ManualField>
                  <ManualField label="Deadline" hint="Required">
                    <DatePickerField value={form.endDate} onChange={(endDate) => setForm((prev) => ({ ...prev, endDate, termsConfirmed: false, plannedSpendConfirmed: false }))} placeholder="Select date" ariaLabel="Bonus deadline" title="Select bonus deadline" style={manualEntryInputStyle} />
                  </ManualField>
                </ManualFieldGrid>
              </ManualEntrySection>

              <ManualEntrySection label="Offer Terms Confirmation" description="Confirm against the offer attached to your approved account, not the public catalog reference." accent={T.status.purple} variant="plain" style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 9, color: T.text.secondary, fontSize: 11, fontWeight: 750, lineHeight: 1.45 }}>
                  <input
                    type="checkbox"
                    checked={form.termsConfirmed}
                    onChange={(event) => setForm((prev) => ({ ...prev, termsConfirmed: event.target.checked }))}
                    aria-label="Confirm approved welcome bonus terms"
                    style={{ marginTop: 2, accentColor: T.status.purple }}
                  />
                  <span>I confirmed the reward, eligible spend target, and dates against my approved issuer offer.</span>
                </label>
              </ManualEntrySection>

              <ManualField label="Note" hint="Optional">
                <input value={form.notes} onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))} placeholder="Offer source, annual fee timing, exclusions" aria-label="Bonus note" style={manualEntryInputStyle} />
              </ManualField>
              <div style={bonusActionFooterStyle}>
                <button type="button" onClick={() => { setFormStep(0); haptic.selection(); }} style={manualEntrySecondaryActionStyle}>
                  Back
                </button>
                <button type="button" onClick={saveBonus} style={manualEntryPrimaryActionStyle(T.status.purple)}>
                  <Check size={13} />
                  {editingBonusId ? "Save changes" : "Save bonus"}
                </button>
              </div>
            </>
          )}
        </RewardsEntrySheet>
      )}

      {displayProgressList.length > 0 && (
        <div data-rewards-list="welcome-bonuses" style={rewardsCompactListStyle}>
          {displayProgressList.map((item) => {
            const payoutConfirmed = Boolean(item.bonus.payoutEvidence);
            const tone = item.status === "target_reached" ? T.status.green : item.dataStatus === "missing" || item.dataStatus === "partial" ? T.status.amber : item.status === "expired" ? T.status.red : item.status === "behind" ? T.status.amber : T.status.purple;
            const statusLabel = item.status === "target_reached"
              ? payoutConfirmed ? "Received · User Confirmed" : "Target Reached · Awaiting Payout"
              : item.dataStatus === "missing"
              ? "Sync needed"
              : item.dataStatus === "cached"
                ? "Last known"
                : item.dataStatus === "partial"
                  ? "Review data"
                  : item.status === "expired" ? "Expired" : item.status === "behind" ? "Review progress" : "In progress";
            const spentValue = item.dataStatus === "missing" && item.trackedSpend <= 0 && item.manualSpent <= 0 ? "Pending" : formatPrivateMoney(item.totalSpend, privacyMode);
            const hasManualSpend = Number(item.bonus.manualSpent) > 0;
            const issuerLabel = item.card?.institution || item.card?.issuer || item.bonus.cardName || "Institution";
            const plannedEvidenceLabel = item.plannedSpendEvidenceStatus === "fresh" && item.plannedSpendValidThrough
              ? `Plan confirmed through ${formatDate(item.plannedSpendValidThrough)}`
              : item.plannedSpendEvidenceStatus === "expired"
                ? "Plan confirmation expired"
                : item.plannedSpendEvidenceStatus === "data_incomplete"
                  ? "Plan awaiting live data"
                  : item.plannedSpendEvidenceStatus === "needs_reconfirmation" || item.plannedSpendEvidenceStatus === "unverified"
                    ? "Plan needs confirmation"
                    : "";
            const footerDetail = (payoutConfirmed && item.bonus.payoutEvidence ? [
              `Payout posted ${formatDate(item.bonus.payoutEvidence.postedAt)}`,
              "User Confirmed",
              "Outside verified totals",
            ] : [
              item.daysLeft === null ? "No deadline" : item.daysLeft < 0 ? "Past deadline" : `${item.daysLeft} days left`,
              item.bonus.deadlineSource === "user_confirmed" ? "Confirmed deadline" : "Deadline needs confirmation",
              plannedEvidenceLabel,
              item.manualSpendReconciliation === "unverified" ? "Manual spend excluded" : "",
              item.manualSpendReconciliation === "matched_live" ? "Manual entry matched sync" : "",
              item.manualSpendReconciliation === "refunded" ? "Refund reconciled" : "",
              item.manualSpendReconciliation === "cached_overlap_unknown" ? "Manual entry needs review" : "",
              isNarrowPhone ? "" : `${privacyMode ? "••%" : `${item.bonusYield}%`} yield`,
              item.dataStatus === "cached" ? "Last known" : "",
            ]).filter(Boolean).join(" · ");
            const isFocused = focusedBonusId === String(item.bonus.id);
            return (
              <div
                key={item.bonus.id}
                data-rewards-list-row="welcome-bonus"
                data-welcome-bonus-id={String(item.bonus.id)}
                tabIndex={-1}
                style={{
                  ...rewardsCompactRecordStyle,
                  ...(isFocused ? {
                    background: `${T.status.purple}0A`,
                    boxShadow: `inset 3px 0 0 ${T.status.purple}`,
                    scrollMarginTop: 72,
                    outline: "none",
                  } : {}),
                }}
              >
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "start", gap: 10 }}>
                  <div style={{ minWidth: 0, display: "grid", gridTemplateColumns: "30px minmax(0, 1fr)", alignItems: "center", gap: 9 }}>
                    <BrandMark identifier={issuerLabel} kind="issuer" size="sm" fallback={issuerLabel} style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 9 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 950, color: T.text.primary, lineHeight: 1.2 }}>
                        {formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus")}
                      </div>
                      <div style={{ fontSize: 11.5, fontWeight: 850, color: tone, marginTop: 3, lineHeight: 1.2 }}>
                        {formatPrivateRewardAmount(item.bonus.rewardAmount, item.bonus.rewardCurrency, privacyMode)} {formatCurrencyLabel(item.bonus.rewardCurrency)}
                      </div>
                    </div>
                  </div>
                  <span style={{ padding: "2px 6px", borderRadius: 999, border: `1px solid ${tone}24`, background: "transparent", color: tone, fontSize: 9, fontWeight: 900, whiteSpace: "nowrap" }}>
                    {statusLabel}
                  </span>
                </div>

                {payoutConfirmed && item.bonus.payoutEvidence ? (
                  <div style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.45 }}>
                    {formatPrivateRewardAmount(item.bonus.payoutEvidence.postedRewardAmount, item.bonus.payoutEvidence.rewardCurrency, privacyMode)} recorded from issuer activity on {formatDate(item.bonus.payoutEvidence.postedAt)}. Spend progress is historical after receipt.
                  </div>
                ) : <div style={{ display: "grid", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, color: T.text.secondary, fontSize: 10.5, fontWeight: 800 }}>
                    <span><strong style={{ color: T.text.primary }}>{spentValue}</strong> of {formatPrivateMoney(item.bonus.spendRequired, privacyMode)} spent</span>
                    <strong style={{ color: tone, fontFamily: T.font.mono }}>{privacyMode ? "••%" : `${Math.round(item.progressPct)}%`}</strong>
                  </div>
                  <div style={rewardsCompactProgressTrackStyle}>
                    <div style={{ width: privacyMode ? "0%" : `${item.progressPct}%`, height: "100%", borderRadius: 999, background: tone }} />
                  </div>
                </div>}

                <div data-rewards-record-footer="welcome-bonus" style={rewardsCompactRecordFooterStyle}>
                  <div style={rewardsCompactFooterMetaStyle(isNarrowPhone)}>{footerDetail}</div>
                  <div style={{ ...rewardsCompactActionClusterStyle, flexWrap: "wrap" }}>
                    {hasManualSpend && !payoutConfirmed ? (
                      <button type="button" onClick={() => { onChange(bonuses.map((bonus) => bonus.id === item.bonus.id ? { ...bonus, manualSpent: 0, manualSpendEvidence: null, plannedSpendEvidence: null } : bonus)); haptic.selection(); }} style={markUnusedInlineButtonStyle}>
                        Reset spent
                      </button>
                    ) : null}
                    {item.status === "target_reached" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setPayoutBonusId(String(item.bonus.id));
                          haptic.selection();
                        }}
                        style={payoutInlineButtonStyle}
                      >
                        {payoutConfirmed ? "Edit Payout" : "Confirm Payout"}
                      </button>
                    ) : null}
                    <button type="button" onClick={() => startEditBonus(item.bonus)} style={bonusEditInlineButtonStyle}>
                      <Edit3 size={12} /> Edit
                    </button>
                    {item.status !== "target_reached" ? <button
                      type="button"
                      onClick={() => {
                        const previousEndDate = item.bonus.endDate ?? null;
                        onChange(bonuses.map((bonus) => bonus.id === item.bonus.id ? { ...bonus, endDate: getYesterdayDateKey() } : bonus));
                        haptic.warning();
                        const cardName = formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus");
                        toast.success(`Moved ${cardName} bonus to expired`, {
                          action: {
                            label: "Undo",
                            fn: () => {
                              onChange(bonuses.map((bonus) => bonus.id === item.bonus.id ? { ...bonus, endDate: previousEndDate } : bonus));
                              haptic.selection();
                            },
                          },
                        });
                      }}
                      style={markExpiredInlineButtonStyle}
                    >
                      Expire
                    </button> : null}
                    <IconButton label="Remove bonus" onClick={() => {
                      const cardName = formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus");
                      if (!confirmTrackerDelete(cardName)) return;
                      onChange(bonuses.filter((bonus) => bonus.id !== item.bonus.id));
                      haptic.warning();
                    }}><Trash2 size={13} /></IconButton>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {payoutProgress ? (
        <SignupBonusPayoutSheet
          key={`${payoutProgress.bonus.id}:${payoutProgress.bonus.payoutEvidence?.fingerprint || "pending"}`}
          bonus={payoutProgress.bonus}
          cardName={formatCardDisplayName(activeCreditCards, payoutProgress.card, payoutProgress.bonus.cardName || "Card bonus")}
          onClose={() => setPayoutBonusId(null)}
          onConfirm={savePayoutConfirmation}
          onRemove={removePayoutConfirmation}
        />
      ) : null}
      </div>

      <RewardsBrowseSheet
        open={showBrowseBonuses}
        onClose={() => setShowBrowseBonuses(false)}
        {...(entryRequest?.target === "bonus" && entryRequest.onBack ? { onBack: entryRequest.onBack } : {})}
        title="Browse Bonuses"
        description="Use a recently reviewed issuer reference as a starting point, then confirm every term in your approved offer."
        accent={T.status.purple}
        browseAllowed={!linkedTrackingLocked}
        {...(onUpgrade ? { onUpgrade } : {})}
        onAddManually={() => {
          resetForm();
          setShowForm(true);
        }}
        addManuallyDisabled={activeCreditCards.length === 0}
      >
        <div data-rewards-bonus-browse="catalog" style={rewardsCompactBrowseShellStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, display: "flex", alignItems: "center", gap: 6 }}>
              <Landmark size={14} /> Issuer Welcome-Bonus References
            </div>
            <div style={{ fontSize: 10, color: T.text.secondary, lineHeight: 1.3, marginTop: 1 }}>
              Tracking aids only. Amounts, spend thresholds, and deadlines are unverified until you confirm them.
            </div>
          </div>
          <RewardsCardFilter
            cards={activeCreditCards}
            selectedCardId={selectedBrowseCardId}
            onChange={setSelectedBrowseCardId}
            accent={T.status.purple}
            ariaLabel="Filter issuer welcome-bonus references by card"
          />
          {browseableBonuses.length > 0 ? (
            <div style={rewardsCompactListStyle}>
              {browseableBonuses.map((catalogBonus) => (
                <CatalogBonusRow
                  key={catalogBonus.id}
                  catalogBonus={catalogBonus}
                  disabled={bonuses.length >= MAX_TRACKED_SIGNUP_BONUSES}
                  onTrack={() => trackCatalogBonus(catalogBonus)}
                />
              ))}
            </div>
          ) : (
            <div data-rewards-bonus-browse-empty="true" style={{ padding: "10px 0 4px", display: "grid", gap: 3 }}>
              <strong style={{ color: T.text.primary, fontSize: 11.5 }}>
                {selectedBrowseCardId === "all" ? "No Recent Issuer References Yet" : "No Recent Issuer Reference for This Card"}
              </strong>
              <span style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.4 }}>
                {selectedBrowseCardId === "all"
                  ? "You can still add the welcome bonus shown in your issuer account."
                  : "Try All cards, or add the issuer bonus manually."}
              </span>
            </div>
          )}
        </div>
      </RewardsBrowseSheet>
    </section>
  );
}

function formatKnownBonusReward(bonus: BrowseablePublicWelcomeBonus) {
  const amount = Number(bonus.rewardAmount) || 0;
  const prefix = bonus.isVariableOffer ? "Up to " : "";
  if (String(bonus.rewardCurrency || "").toUpperCase() === "CASH") return `${prefix}${formatMoney(amount)}`;
  return `${prefix}${Math.round(amount).toLocaleString("en-US")} pts`;
}

function formatKnownBonusSpend(bonus: BrowseablePublicWelcomeBonus) {
  const spendRequired = Number(bonus.spendRequired) || 0;
  const spendWindowDays = Number(bonus.spendWindowDays) || 0;
  if (spendRequired <= 0) return "No spend target";
  if (spendWindowDays <= 0) return `${formatMoney(spendRequired)} spend`;
  return `${formatMoney(spendRequired)} in ${Math.round(spendWindowDays)} days`;
}

function CatalogBonusRow({
  catalogBonus,
  disabled,
  onTrack,
}: {
  catalogBonus: BrowseablePublicWelcomeBonus;
  disabled: boolean;
  onTrack: () => void;
}) {
  const cardLabel = catalogBonus.matchedCardName || catalogBonus.cardName || "Vault card";
  const issuerLabel = catalogBonus.issuer || "Institution";
  const rewardLabel = formatKnownBonusReward(catalogBonus);
  const spendLabel = formatKnownBonusSpend(catalogBonus);
  return (
    <div data-rewards-list-row="catalog-bonus" style={rewardsCompactBrowseRowStyle}>
      <div style={rewardsCatalogRowHeaderStyle}>
        <div style={rewardsCatalogRowIdentityStyle}>
          <BrandMark identifier={issuerLabel} kind="issuer" size="sm" fallback={issuerLabel} imageLoading="lazy" style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>
              {catalogBonus.displayTitle || catalogBonus.title || catalogBonus.cardName || "Welcome bonus"}
            </div>
            <div style={{ fontSize: 10.5, fontWeight: 850, color: T.status.purple, marginTop: 2 }}>
              Reference only: {rewardLabel} · {spendLabel}
            </div>
            <div style={{ ...rewardsCompactMetaStyle, marginTop: 2 }}>
              {cardLabel} · {issuerLabel} · terms unverified
            </div>
            <div style={rewardsCompactMetaStyle}>
              <OfficialSourceNote checkedAt={catalogBonus.catalogReviewedAt} source={catalogBonus.source} subject={cardLabel} />
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onTrack}
          disabled={disabled}
          aria-label={`Track ${cardLabel} welcome bonus`}
          style={rewardsCompactTrackButtonStyle(T.status.purple, disabled)}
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

const bonusSelectButtonStyle = {
  ...manualEntryInputStyle,
  padding: "0 14px",
  textAlign: "left",
  boxShadow: "none",
} as const;

const bonusActionFooterStyle = {
  position: "sticky",
  bottom: -1,
  zIndex: 2,
  display: "grid",
  gridTemplateColumns: "86px minmax(0, 1fr)",
  gap: 8,
  margin: "0 -3px -3px",
  padding: "18px 3px 3px",
  background: `linear-gradient(180deg, transparent, ${T.bg.card} 38%)`,
} as const;

const markUnusedInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.red);

const markExpiredInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.amber);

const payoutInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.green);

const bonusEditInlineButtonStyle = {
  ...rewardsCompactInlineActionStyle(T.status.purple),
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
} as const;
