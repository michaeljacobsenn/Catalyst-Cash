import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import DatePickerField from "../DatePickerField.js";
import { haptic } from "../haptics.js";
import { Check, ChevronDown, ChevronUp, CreditCard, Edit3, Gift, Landmark, Plus, Trash2 } from "../icons";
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
import { formatPublicWelcomeBonusTitle, getBrowseablePublicWelcomeBonusesForCards } from "../publicWelcomeBonusCatalog.js";
import { PRIVATE_CURRENCY_MASK, PRIVATE_NUMBER_MASK, usePrivacyMode } from "../privacyDisplay.js";
import type { RewardOffer } from "../rewardOffers.js";
import { REWARDS_CATALOG, VALUATIONS } from "../rewardsCatalog.js";
import SearchableSelect from "../SearchableSelect.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";
import { RewardsSectionDisclosureToggle, useRewardsSectionDisclosure } from "./RewardsSectionDisclosure.js";
import RewardsMetricStrip from "./RewardsMetricStrip.js";
import type { SignupBonus } from "../signupBonuses.js";
import {
  SIGNUP_BONUS_ARCHIVE_KEY,
  SIGNUP_BONUS_PROGRESS_CACHE_KEY,
  buildSignupBonusProgressCacheEntry,
  buildSignupBonusProgressList,
  normalizeSignupBonusProgressCache,
  normalizeSignupBonuses,
} from "../signupBonuses.js";
import { shouldShowGating } from "../subscription.js";
import { useToast } from "../Toast.js";
import { db } from "../utils.js";
import {
  rewardsCatalogRowHeaderStyle,
  rewardsCatalogRowIdentityStyle,
  rewardsHorizontalRailStyle,
  rewardsResponsiveHeaderStyle,
  rewardsResponsivePanelStyle,
} from "./rewardsResponsiveStyles.js";
import {
  REWARDS_SECTION_SPACING,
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

interface SignupBonusPanelProps {
  activeCreditCards: PortfolioCard[];
  bonuses: SignupBonus[];
  transactions: unknown[];
  customValuations?: CustomValuations;
  activeOffers?: RewardOffer[];
  isNarrowPhone: boolean;
  proEnabled?: boolean;
  onChange: (bonuses: SignupBonus[]) => void;
  onUpgrade?: () => void;
}

const SIGNUP_BONUS_NOTIFIED_KEY = "cw-signup-bonus-notified";
const MAX_ARCHIVED_SIGNUP_BONUSES = 50;
const MAX_TRACKED_SIGNUP_BONUSES = 20;
const LazyCardIncentivesPanel = lazy(() => import("./CardIncentivesPanel.js"));
type BrowseablePublicWelcomeBonus = ReturnType<typeof getBrowseablePublicWelcomeBonusesForCards>[number];
const EMPTY_BONUS_FORM = {
  cardId: "",
  rewardAmount: "",
  spendRequired: "",
  startDate: "",
  endDate: "",
  manualSpent: "",
  notes: "",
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

function formatMoney(value: number) {
  return `$${Math.round(Number(value) || 0).toLocaleString("en-US")}`;
}

function formatRewardAmount(amount: number, currency: string) {
  if (currency === "CASH") return formatMoney(amount);
  return `${Math.round(amount).toLocaleString("en-US")} pts`;
}

function formatPrivateMoney(value: number, privacyMode: boolean) {
  return privacyMode ? PRIVATE_CURRENCY_MASK : formatMoney(value);
}

function formatPrivateRewardAmount(amount: number, currency: string, privacyMode: boolean) {
  if (!privacyMode) return formatRewardAmount(amount, currency);
  return currency === "CASH" ? PRIVATE_CURRENCY_MASK : `${PRIVATE_NUMBER_MASK} pts`;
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

function normalizeArchiveEntries(value: unknown) {
  return Array.isArray(value) ? value.filter((entry) => entry && typeof entry === "object") : [];
}

function formatCardDisplayName(cards: PortfolioCard[], card?: PortfolioCard | null, fallback = "Card bonus") {
  if (!card) return fallback;
  const nickname = String(card.nickname || "").trim();
  if (nickname) return nickname;
  return getShortCardLabel(cards, card) || card.name || fallback;
}

export default function SignupBonusPanel({ activeCreditCards, bonuses, transactions, customValuations, activeOffers = [], proEnabled = false, onChange, onUpgrade }: SignupBonusPanelProps) {
  const toast = useToast();
  const privacyMode = usePrivacyMode();
  const { expanded: sectionExpanded, setExpanded: setSectionExpanded, toggleExpanded: toggleSectionExpanded } = useRewardsSectionDisclosure("welcome-bonuses");
  const [showForm, setShowForm] = useState(false);
  const [showBrowseBonuses, setShowBrowseBonuses] = useState(false);
  const [showRetiredBonuses, setShowRetiredBonuses] = useState(false);
  const [selectedInstitution, setSelectedInstitution] = useState("all");
  const [editingBonusId, setEditingBonusId] = useState<string | null>(null);
  const [formStep, setFormStep] = useState<0 | 1>(0);
  const [form, setForm] = useState(EMPTY_BONUS_FORM);
  const [progressCache, setProgressCache] = useState(() => normalizeSignupBonusProgressCache(null));
  const linkedTrackingLocked = shouldShowGating() && !proEnabled;
  const progressTransactions = useMemo(() => linkedTrackingLocked ? [] : transactions, [linkedTrackingLocked, transactions]);
  const progressCacheForCalculation = useMemo(() => linkedTrackingLocked ? {} : progressCache, [linkedTrackingLocked, progressCache]);

  const progressList = useMemo(
    () => buildSignupBonusProgressList({
      bonuses,
      cards: activeCreditCards,
      transactions: progressTransactions as never[],
      ...(customValuations ? { customValuations } : {}),
      progressCache: progressCacheForCalculation,
    }),
    [activeCreditCards, bonuses, customValuations, progressCacheForCalculation, progressTransactions]
  );
  const activeCount = progressList.filter((item) => item.status !== "completed" && item.status !== "expired").length;
  const activeProgressList = progressList.filter((item) => item.status !== "completed" && item.status !== "expired");
  const retiredProgressList = progressList.filter((item) => item.status === "completed" || item.status === "expired");
  const missingProgressCount = linkedTrackingLocked ? 0 : activeProgressList.filter((item) => item.dataStatus === "missing").length;
  const cachedProgressCount = linkedTrackingLocked ? 0 : activeProgressList.filter((item) => item.dataStatus === "cached").length;
  const totalRewardValue = activeProgressList.reduce((sum, item) => sum + item.rewardValue, 0);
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
  const trackedBonusIds = useMemo(() => new Set(bonuses.map((bonus) => String(bonus.id))), [bonuses]);
  const browseableBonuses = useMemo(() => {
    const catalog = getBrowseablePublicWelcomeBonusesForCards(activeCreditCards);
    return catalog.filter((bonus) => !trackedBonusIds.has(String(bonus.id)));
  }, [activeCreditCards, trackedBonusIds]);
  const browseInstitutions = useMemo(
    () => Array.from(new Set(browseableBonuses.map((bonus) => String(bonus.issuer || "").trim()).filter(Boolean))).sort((left, right) => left.localeCompare(right)),
    [browseableBonuses]
  );
  const filteredBrowseBonuses = useMemo(
    () => selectedInstitution === "all"
      ? browseableBonuses
      : browseableBonuses.filter((bonus) => String(bonus.issuer || "") === selectedInstitution),
    [browseableBonuses, selectedInstitution]
  );
  const inferredCurrency = inferRewardCurrency(selectedCard);
  const inferredCurrencyLabel = formatCurrencyLabel(inferredCurrency);
  const detectedCentsPerPoint = Number((VALUATIONS as Record<string, number>)[inferredCurrency] || 1);

  useEffect(() => {
    if (selectedInstitution === "all") return;
    if (!browseInstitutions.includes(selectedInstitution)) setSelectedInstitution("all");
  }, [browseInstitutions, selectedInstitution]);

  useEffect(() => {
    let cancelled = false;
    db.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY)
      .then((value) => {
        if (!cancelled) setProgressCache(normalizeSignupBonusProgressCache(value));
      })
      .catch(() => {
        if (!cancelled) setProgressCache(normalizeSignupBonusProgressCache(null));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (linkedTrackingLocked) return;
    if (progressList.length === 0) return;
    const liveEntries = progressList
      .filter((item) => item.dataStatus === "live" && item.trackedSpend > 0)
      .map(buildSignupBonusProgressCacheEntry)
      .filter(Boolean);
    if (liveEntries.length === 0) return;
    setProgressCache((current) => {
      const next = { ...current };
      let changed = false;
      for (const entry of liveEntries) {
        if (!entry) continue;
        const previous = next[entry.bonusId];
        if (
          !previous ||
          previous.trackedSpend !== entry.trackedSpend ||
          previous.matchedTransactionCount !== entry.matchedTransactionCount ||
          previous.cardFingerprint !== entry.cardFingerprint ||
          previous.spendRequired !== entry.spendRequired ||
          previous.rewardAmount !== entry.rewardAmount ||
          previous.rewardCurrency !== entry.rewardCurrency
        ) {
          next[entry.bonusId] = entry;
          changed = true;
        }
      }
      if (changed) void db.set(SIGNUP_BONUS_PROGRESS_CACHE_KEY, next);
      return changed ? next : current;
    });
  }, [linkedTrackingLocked, progressList]);

  useEffect(() => {
    if (linkedTrackingLocked) return undefined;
    if (progressList.length === 0) return undefined;
    let cancelled = false;
    (async () => {
      const completed = progressList.filter((item) => item.status === "completed");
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

  const startEditBonus = (bonus: SignupBonus) => {
    setForm({
      cardId: String(bonus.cardId || ""),
      rewardAmount: String(bonus.rewardAmount || ""),
      spendRequired: String(bonus.spendRequired || ""),
      startDate: String(bonus.startDate || ""),
      endDate: String(bonus.endDate || ""),
      manualSpent: bonus.manualSpent == null ? "" : String(bonus.manualSpent),
      notes: String(bonus.notes || ""),
    });
    setEditingBonusId(bonus.id);
    setFormStep(0);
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
    if (form.startDate && form.endDate && form.startDate > form.endDate) {
      haptic.warning();
      toast.warning("Tracking start must be before the deadline.");
      return;
    }
    if (!editingBonusId && bonuses.length >= MAX_TRACKED_SIGNUP_BONUSES) {
      haptic.warning();
      toast.warning(`You're tracking the max of ${MAX_TRACKED_SIGNUP_BONUSES} welcome bonuses. Archive or remove one to add another.`);
      return;
    }
    const card = activeCreditCards.find((candidate) => String(candidate.id) === form.cardId);
    const rewardCurrency = inferRewardCurrency(card);
    const normalized = normalizeSignupBonuses([{
      id: editingBonusId || `signup-bonus-${Date.now()}`,
      cardId: form.cardId,
      cardName: card?.name || null,
      rewardAmount: form.rewardAmount,
      rewardCurrency,
      spendRequired: form.spendRequired,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      manualSpent: form.manualSpent,
      notes: form.notes.trim() || null,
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
    const catalogFreshness = catalogBonus as Record<string, unknown>;
    if (catalogFreshness.instantOffer === true) {
      haptic.warning();
      toast.warning("This one's granted on approval, so there's no spend to track.");
      return;
    }
    if (bonuses.length >= MAX_TRACKED_SIGNUP_BONUSES) {
      haptic.warning();
      toast.warning(`You're tracking the max of ${MAX_TRACKED_SIGNUP_BONUSES} welcome bonuses. Archive or remove one to add another.`);
      return;
    }
    const matchedCard = activeCreditCards.find((card) => String(card.id) === String(catalogBonus.matchedCardId || ""));
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const spendWindowDays = Math.max(1, Math.round(Number(catalogBonus.spendWindowDays) || 90));
    const startDate = formatDateInput(today);
    const endDate = formatDateInput(addDays(today, spendWindowDays - 1));
    const noteParts = [
      catalogBonus.isVariableOffer ? "Variable/as-high-as public offer; edit the amount if your approved offer differs." : null,
      catalogBonus.notes || null,
    ].filter(Boolean);
    const normalized = normalizeSignupBonuses([{
      id: catalogBonus.id,
      cardId: String(catalogBonus.matchedCardId || ""),
      cardName: matchedCard?.name || catalogBonus.matchedCardName || catalogBonus.cardName || null,
      rewardAmount: catalogBonus.rewardAmount,
      rewardCurrency: catalogBonus.rewardCurrency,
      spendRequired: catalogBonus.spendRequired,
      startDate,
      endDate,
      manualSpent: 0,
      verifiedAt: catalogBonus.verifiedAt ?? null,
      reviewedAt: catalogFreshness.reviewedAt ?? catalogFreshness.lastReviewed ?? null,
      notes: noteParts.join(" "),
    }])[0];
    if (!normalized) {
      haptic.warning();
      toast.warning("That known bonus needs a manual edit before it can be tracked.");
      return;
    }
    onChange([normalized, ...bonuses].slice(0, MAX_TRACKED_SIGNUP_BONUSES));
    setShowBrowseBonuses(false);
    haptic.success();
    const cardLabel = catalogBonus.matchedCardName || catalogBonus.cardName || "card";
    toast.success(`Tracking ${cardLabel} bonus`, {
      action: {
        label: "Undo",
        fn: () => {
          onChange(bonuses.filter((bonus) => bonus.id !== normalized.id));
          haptic.selection();
        },
      },
    });
  };

  const archiveBonus = async (item: ReturnType<typeof buildSignupBonusProgressList>[number]) => {
    const archivedAt = new Date().toISOString();
    const archiveStatus = item.status === "expired" ? "expired" : "completed";
    const cardName = formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus");
    const archiveEntry = {
      id: `${item.bonus.id}-${archiveStatus}-${archivedAt}`,
      bonusId: item.bonus.id,
      cardId: item.bonus.cardId,
      cardName,
      rewardAmount: item.bonus.rewardAmount,
      rewardCurrency: item.bonus.rewardCurrency,
      rewardValue: item.rewardValue,
      spendRequired: item.bonus.spendRequired,
      totalSpend: item.totalSpend,
      remainingSpend: item.remainingSpend,
      progressPct: item.progressPct,
      status: archiveStatus,
      deadline: item.bonus.endDate || null,
      archivedAt,
      completedAt: archiveStatus === "completed" ? archivedAt : null,
      expiredAt: archiveStatus === "expired" ? archivedAt : null,
      note: item.bonus.notes || null,
    };
    const existing = normalizeArchiveEntries(await db.get(SIGNUP_BONUS_ARCHIVE_KEY).catch(() => []));
    const nextArchive = [
      archiveEntry,
      ...existing.filter((entry) => String((entry as { bonusId?: unknown }).bonusId || "") !== item.bonus.id),
    ].slice(0, MAX_ARCHIVED_SIGNUP_BONUSES);
    await db.set(SIGNUP_BONUS_ARCHIVE_KEY, nextArchive);
    onChange(bonuses.filter((bonus) => bonus.id !== item.bonus.id));
    haptic.success();
    toast.success(`Archived ${cardName} bonus`, {
      action: {
        label: "Undo",
        fn: async () => {
          await db.set(SIGNUP_BONUS_ARCHIVE_KEY, existing);
          onChange(bonuses);
          haptic.selection();
        },
      },
    });
  };

  return (
    <>
    <section
      className="fade-in"
      data-rewards-open-section="welcome-bonuses"
      data-rewards-panel-card="welcome-bonuses"
      style={{ ...rewardsSectionBoundaryStyle(10), ...rewardsResponsivePanelStyle, marginTop: REWARDS_SECTION_SPACING }}
    >
      <div data-rewards-tracker-section-header="welcome-bonuses" style={rewardsSectionHeaderStyle}>
        <div style={rewardsResponsiveHeaderStyle}>
          <RewardsSectionDisclosureToggle
            sectionId="welcome-bonuses"
            label="Track bonuses"
            expanded={sectionExpanded}
            onToggle={() => {
              toggleSectionExpanded();
              haptic.selection();
            }}
          >
            <div style={rewardsSectionTitleClusterStyle}>
              <span style={rewardsSectionIconStyle(T.status.purple)}>
                <CreditCard size={16} />
              </span>
              <div style={rewardsSectionTitleContentStyle}>
                <div style={rewardsSectionTitleStyle}>
                  Track bonuses
                </div>
                <span style={rewardsSectionStatusPillStyle(T.status.purple)}>
                  {activeCount} active
                </span>
              </div>
            </div>
          </RewardsSectionDisclosureToggle>
          <div style={rewardsSectionActionClusterStyle}>
            {browseableBonuses.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSectionExpanded(true);
                  if (linkedTrackingLocked) {
                    haptic.selection();
                    toast.info("Pro unlocks known bonus browsing and linked-card progress.");
                    onUpgrade?.();
                    return;
                  }
                  const nextShowBrowse = !showBrowseBonuses;
                  setShowBrowseBonuses(nextShowBrowse);
                  if (nextShowBrowse) {
                    if (showForm) resetForm();
                    setShowForm(false);
                  }
                  haptic.selection();
                }}
                aria-expanded={!linkedTrackingLocked && showBrowseBonuses}
                style={rewardsSectionActionStyle(T.status.purple)}
              >
                {!linkedTrackingLocked && showBrowseBonuses ? <ChevronUp size={12} /> : <Gift size={12} />}
                {linkedTrackingLocked ? "Browse Pro" : showBrowseBonuses ? "Close" : "Browse"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSectionExpanded(true);
                if (showForm) resetForm();
                else {
                  setFormStep(0);
                  setShowBrowseBonuses(false);
                }
                setShowForm(!showForm);
                haptic.selection();
              }}
              style={rewardsSectionActionStyle(T.accent.primary)}
            >
              {!showForm && <Plus size={12} />}
              {showForm ? "Close" : "Add"}
            </button>
          </div>
        </div>
        {sectionExpanded && bonuses.length === 0 && (
          <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
          <div style={rewardsSectionHelperTextStyle}>
            Track spend and deadlines automatically.
          </div>
          {(linkedTrackingLocked || missingProgressCount > 0 || cachedProgressCount > 0) && (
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
            </div>
          )}
          </div>
        )}
      </div>

      <div id="welcome-bonuses-content" data-rewards-section-content="welcome-bonuses" hidden={!sectionExpanded} style={{ display: sectionExpanded ? "contents" : "none" }}>
      {!linkedTrackingLocked && showBrowseBonuses && browseableBonuses.length > 0 && (
        <div data-rewards-bonus-browse="catalog" style={rewardsCompactBrowseShellStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, display: "flex", alignItems: "center", gap: 6 }}>
              <Landmark size={14} /> Known welcome bonuses
            </div>
            <div style={{ fontSize: 10, color: T.text.secondary, lineHeight: 1.3, marginTop: 1 }}>
              Matched to cards already in your vault.
            </div>
          </div>
          {browseInstitutions.length > 1 ? (
            <div role="tablist" aria-label="Filter known welcome bonuses by institution" style={institutionFilterStyle}>
              {[{ value: "all", label: "All" }, ...browseInstitutions.map((institution) => ({ value: institution, label: institution }))].map((option) => {
                const active = selectedInstitution === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setSelectedInstitution(option.value);
                      haptic.selection();
                    }}
                    style={{
                      ...institutionFilterButtonStyle,
                      borderColor: active ? `${T.status.purple}42` : T.border.subtle,
                      color: active ? T.status.purple : T.text.secondary,
                      background: active ? `${T.status.purple}12` : "transparent",
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          ) : null}
          <div style={rewardsCompactListStyle}>
            {filteredBrowseBonuses.map((catalogBonus) => (
              <CatalogBonusRow
                key={catalogBonus.id}
                catalogBonus={catalogBonus}
                disabled={bonuses.length >= MAX_TRACKED_SIGNUP_BONUSES}
                onTrack={() => trackCatalogBonus(catalogBonus)}
              />
            ))}
          </div>
        </div>
      )}

      {activeCount > 0 && (
        <RewardsMetricStrip
          name="welcome-bonuses"
          compact
          metrics={[
            { label: "Active value", value: totalRewardValue > 0 ? formatPrivateMoney(totalRewardValue, privacyMode) : privacyMode ? PRIVATE_CURRENCY_MASK : "$0", detail: "eligible rewards", tone: T.text.primary },
            {
              label: "Remaining",
              value: totalRemainingSpend > 0 ? formatPrivateMoney(totalRemainingSpend, privacyMode) : privacyMode ? PRIVATE_CURRENCY_MASK : "$0",
              detail: linkedTrackingLocked ? "manual tracking" : missingProgressCount > 0 ? "pending sync" : cachedProgressCount > 0 ? "last known" : "to unlock",
              tone: missingProgressCount > 0 ? T.status.amber : totalRemainingSpend > 0 ? T.accent.primary : T.status.green,
            },
            { label: "Deadline", value: nextDeadline ? formatDate(nextDeadline.bonus.endDate) : "None", detail: nextDeadline?.daysLeft != null ? `${nextDeadline.daysLeft} days left` : "no deadline", tone: nextDeadline ? T.status.amber : T.text.dim },
          ]}
        />
      )}

      {showForm && (
        <RewardsEntrySheet
          open
          onClose={() => { resetForm(); setShowForm(false); }}
          eyebrow="Bonus workspace"
          title={editingBonusId ? "Edit welcome bonus" : "Add welcome bonus"}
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
              <ManualEntrySection label="Reward" description="Catalyst infers the reward currency and valuation from the selected card." accent={T.status.purple} variant="plain">
                <ManualFieldGrid minWidth={145} style={{ paddingTop: 2 }}>
                  <ManualField label="Card" hint="Required">
                    <SearchableSelect
                      options={cardOptions}
                      value={form.cardId || null}
                      onChange={(cardId) => setForm((prev) => ({ ...prev, cardId }))}
                      placeholder="Choose card"
                      searchPlaceholder="Search cards"
                      forceSheet
                      buttonStyle={bonusSelectButtonStyle}
                    />
                  </ManualField>
                  <ManualField label="Bonus amount" hint={inferredCurrency === "CASH" ? "Cash back" : "Points"}>
                    <ManualAffixField prefix={inferredCurrency === "CASH" ? "$" : undefined} suffix={inferredCurrency === "CASH" ? undefined : "pts"}>
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.rewardAmount} onChange={(event) => setForm((prev) => ({ ...prev, rewardAmount: event.target.value }))} placeholder={inferredCurrency === "CASH" ? "200" : "60000"} aria-label="Bonus amount" style={{ ...manualEntryMonoInputStyle, paddingLeft: inferredCurrency === "CASH" ? 30 : 14, paddingRight: inferredCurrency === "CASH" ? 14 : 42 }} />
                    </ManualAffixField>
                  </ManualField>
                </ManualFieldGrid>
              </ManualEntrySection>
              <ManagedValueNotice accent={T.status.purple}>
                {selectedCard ? `${inferredCurrencyLabel} · ${detectedCentsPerPoint.toFixed(1)}¢/pt estimate` : "Choose a card to detect the reward currency."}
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
              <ManualEntrySection label="Spend goal" description="Use manual spent only for eligible purchases that are not already synced." accent={T.status.purple} variant="plain">
                <ManualFieldGrid minWidth={140} style={{ paddingTop: 2 }}>
                  <ManualField label="Spend required">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.spendRequired} onChange={(event) => setForm((prev) => ({ ...prev, spendRequired: event.target.value }))} placeholder="3000" aria-label="Spend required" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                  <ManualField label="Manual spent" hint="Optional">
                    <ManualAffixField prefix="$">
                      <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.manualSpent} onChange={(event) => setForm((prev) => ({ ...prev, manualSpent: event.target.value }))} placeholder="0" aria-label="Manual spent" style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }} />
                    </ManualAffixField>
                  </ManualField>
                </ManualFieldGrid>
              </ManualEntrySection>

              <ManualEntrySection label="Timing" description="Start is optional. Without it, Catalyst uses the earliest eligible linked-card transaction." accent={T.status.purple} variant="plain" style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}>
                <ManualFieldGrid minWidth={140} style={{ paddingTop: 2 }}>
                  <ManualField label="Tracking start" hint="Optional">
                    <DatePickerField value={form.startDate} onChange={(startDate) => setForm((prev) => ({ ...prev, startDate }))} placeholder="Automatic" ariaLabel="Bonus tracking start date" title="Select bonus tracking start date" style={manualEntryInputStyle} />
                  </ManualField>
                  <ManualField label="Deadline" hint="Optional">
                    <DatePickerField value={form.endDate} onChange={(endDate) => setForm((prev) => ({ ...prev, endDate }))} placeholder="Select date" ariaLabel="Bonus deadline" title="Select bonus deadline" style={manualEntryInputStyle} />
                  </ManualField>
                </ManualFieldGrid>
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

      {activeProgressList.length > 0 && (
        <div data-rewards-list="welcome-bonuses" style={rewardsCompactListStyle}>
          {activeProgressList.map((item) => {
            const tone = item.dataStatus === "missing" ? T.status.amber : item.status === "expired" ? T.status.red : item.status === "behind" ? T.status.amber : item.status === "completed" ? T.status.green : T.status.purple;
            const statusLabel = item.dataStatus === "missing"
              ? "Sync needed"
              : item.dataStatus === "cached"
                ? "Last known"
                : item.status === "completed" ? "Goal hit" : item.status === "expired" ? "Expired" : item.status === "behind" ? "Needs more spend" : "On track";
            const spentValue = item.dataStatus === "missing" && item.trackedSpend <= 0 && item.manualSpent <= 0 ? "Pending" : formatPrivateMoney(item.totalSpend, privacyMode);
            const hasManualSpend = Number(item.bonus.manualSpent) > 0;
            const issuerLabel = item.card?.institution || item.card?.issuer || item.bonus.cardName || "Institution";
            return (
              <div key={item.bonus.id} data-rewards-list-row="welcome-bonus" style={rewardsCompactRecordStyle}>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "start", gap: 10 }}>
                  <div style={{ minWidth: 0, display: "grid", gridTemplateColumns: "30px minmax(0, 1fr)", alignItems: "center", gap: 9 }}>
                    <BrandMark identifier={issuerLabel} kind="institution" size="sm" fallback={issuerLabel} style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 9 }} />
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

                <div style={{ display: "grid", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, color: T.text.secondary, fontSize: 10.5, fontWeight: 800 }}>
                    <span><strong style={{ color: T.text.primary }}>{spentValue}</strong> of {formatPrivateMoney(item.bonus.spendRequired, privacyMode)} spent</span>
                    <strong style={{ color: tone, fontFamily: T.font.mono }}>{privacyMode ? "••%" : `${Math.round(item.progressPct)}%`}</strong>
                  </div>
                  <div style={rewardsCompactProgressTrackStyle}>
                    <div style={{ width: privacyMode ? "0%" : `${item.progressPct}%`, height: "100%", borderRadius: 999, background: tone }} />
                  </div>
                </div>

                <div data-rewards-record-footer="welcome-bonus" style={rewardsCompactRecordFooterStyle}>
                  <div style={rewardsCompactMetaStyle}>
                    {item.daysLeft === null ? "No deadline" : item.daysLeft < 0 ? "Past deadline" : `${item.daysLeft} days left`} · {formatPrivateMoney(item.requiredDailySpend, privacyMode)}/day · {privacyMode ? "••%" : `${item.bonusYield}%`} yield{item.dataStatus === "cached" ? " · Last known" : ""}
                  </div>
                  <div style={rewardsCompactActionClusterStyle}>
                    {hasManualSpend ? (
                      <button type="button" onClick={() => { onChange(bonuses.map((bonus) => bonus.id === item.bonus.id ? { ...bonus, manualSpent: 0 } : bonus)); haptic.selection(); }} style={markUnusedInlineButtonStyle}>
                        Reset spent
                      </button>
                    ) : null}
                    <button type="button" onClick={() => startEditBonus(item.bonus)} style={bonusEditInlineButtonStyle}>
                      <Edit3 size={12} /> Edit
                    </button>
                    <button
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
                    </button>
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
      {retiredProgressList.length > 0 && (
        <div data-rewards-list="retired-welcome-bonuses" style={rewardsCompactListStyle}>
          <button
            type="button"
            data-rewards-subgroup-toggle="retired-welcome-bonuses"
            aria-expanded={showRetiredBonuses}
            onClick={() => {
              setShowRetiredBonuses((current) => !current);
              haptic.selection();
            }}
            style={rewardsSubgroupToggleStyle}
          >
            <span>Expired & completed</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: T.text.secondary }}>
              {retiredProgressList.length}
              {showRetiredBonuses ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </span>
          </button>
          {showRetiredBonuses && retiredProgressList.map((item) => {
            const tone = item.status === "expired" ? T.status.red : T.status.green;
            const statusLabel = item.status === "completed" ? "Goal hit" : "Expired";
            const spentValue = item.dataStatus === "missing" && item.trackedSpend <= 0 && item.manualSpent <= 0 ? "Pending" : formatPrivateMoney(item.totalSpend, privacyMode);
            const showNotes = Boolean(item.bonus.notes && !isAutoCatalogBonusNote(item.bonus.notes));
            const issuerLabel = item.card?.institution || item.card?.issuer || item.bonus.cardName || "Institution";
            return (
              <div key={item.bonus.id} data-rewards-list-row="welcome-bonus-retired" style={rewardsCompactRecordStyle}>
                <div style={{ display: "grid", gridTemplateColumns: "30px minmax(0, 1fr)", alignItems: "center", gap: 8 }}>
                  <BrandMark identifier={issuerLabel} kind="institution" size="sm" fallback={issuerLabel} style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 6, minWidth: 0, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 13.5, fontWeight: 950, color: T.text.primary, lineHeight: 1.2 }}>
                        {formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus")}
                      </span>
                      <span style={{ padding: "2px 6px", borderRadius: 999, border: `1px solid ${tone}24`, color: tone, fontSize: 9, fontWeight: 900, whiteSpace: "nowrap" }}>
                        {statusLabel}
                      </span>
                    </div>
                    <div style={{ fontSize: 10.5, fontWeight: 850, color: tone, marginTop: 2, lineHeight: 1.25 }}>
                      {formatPrivateRewardAmount(item.bonus.rewardAmount, item.bonus.rewardCurrency, privacyMode)} {formatCurrencyLabel(item.bonus.rewardCurrency)}
                    </div>
                  </div>
                </div>
                <div data-rewards-record-footer="welcome-bonus-retired" style={rewardsCompactRecordFooterStyle}>
                  <div style={rewardsCompactMetaStyle}>
                    {spentValue} spent · {item.status === "completed" ? "Done" : `${formatPrivateMoney(item.remainingSpend, privacyMode)} left`} · {privacyMode ? "••%" : `${item.bonusYield}%`} yield{showNotes ? ` · ${item.bonus.notes}` : ""}
                  </div>
                  <div style={rewardsCompactActionClusterStyle}>
                    <button type="button" data-rewards-bonus-archive-action="true" onClick={() => { void archiveBonus(item); }} style={markUsedInlineButtonStyle}>
                      Archive
                    </button>
                    <IconButton label="Edit bonus" onClick={() => startEditBonus(item.bonus)}><Edit3 size={13} /></IconButton>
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
      </div>
    </section>
    <Suspense fallback={null}>
      <LazyCardIncentivesPanel
        activeCreditCards={activeCreditCards}
        transactions={transactions}
        customValuations={customValuations}
        activeOffers={activeOffers}
      />
    </Suspense>
    </>
  );
}

function isAutoCatalogBonusNote(note: unknown) {
  const normalized = String(note || "").trim().toLowerCase();
  if (!normalized) return false;
  return normalized.startsWith("public ") || normalized.includes("verify ");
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
          <BrandMark identifier={issuerLabel} kind="institution" size="sm" fallback={issuerLabel} style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>
              {formatPublicWelcomeBonusTitle(catalogBonus.title) || catalogBonus.cardName || "Welcome bonus"}
            </div>
            <div style={{ fontSize: 10.5, fontWeight: 850, color: T.status.purple, marginTop: 2 }}>
              {rewardLabel} · {spendLabel}
            </div>
            <div style={{ ...rewardsCompactMetaStyle, marginTop: 2 }}>
              {cardLabel} · {issuerLabel}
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

const institutionFilterStyle = {
  ...rewardsHorizontalRailStyle,
  display: "flex",
  alignItems: "center",
  gap: 6,
  paddingBottom: 2,
} as const;

const institutionFilterButtonStyle = {
  minHeight: 30,
  padding: "0 10px",
  borderRadius: 999,
  border: `1px solid ${T.border.subtle}`,
  background: "transparent",
  fontSize: 11,
  fontWeight: 900,
  cursor: "pointer",
  whiteSpace: "nowrap",
} as const;

const markUsedInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.green);

const markUnusedInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.red);

const markExpiredInlineButtonStyle = rewardsCompactInlineActionStyle(T.status.amber);

const bonusEditInlineButtonStyle = {
  ...rewardsCompactInlineActionStyle(T.status.purple),
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
} as const;
