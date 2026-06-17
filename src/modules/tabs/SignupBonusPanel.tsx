import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import DatePickerField from "../DatePickerField.js";
import { haptic } from "../haptics.js";
import { Check, ChevronUp, CreditCard, Edit3, Gift, Landmark, Plus, Trash2 } from "../icons";
import { formatPublicWelcomeBonusTitle, getBrowseablePublicWelcomeBonusesForCards } from "../publicWelcomeBonusCatalog.js";
import CatalogFreshnessPill, { getCatalogEntryFreshnessLabel, getCatalogFreshnessDate } from "../rewards/CatalogFreshnessPill.js";
import { REWARDS_CATALOG, VALUATIONS } from "../rewardsCatalog.js";
import SearchableSelect from "../SearchableSelect.js";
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
  rewardsEyebrowStyle,
  rewardsFormWellStyle,
  rewardsListRowStyle,
  rewardsMetricCellStyle,
  rewardsOpenSectionStyle,
} from "./rewardsSectionFrame.js";

interface SignupBonusPanelProps {
  activeCreditCards: PortfolioCard[];
  bonuses: SignupBonus[];
  transactions: unknown[];
  customValuations?: CustomValuations;
  isNarrowPhone: boolean;
  proEnabled?: boolean;
  onChange: (bonuses: SignupBonus[]) => void;
  onUpgrade?: () => void;
}

const SIGNUP_BONUS_NOTIFIED_KEY = "cw-signup-bonus-notified";
const MAX_ARCHIVED_SIGNUP_BONUSES = 50;
const MAX_TRACKED_SIGNUP_BONUSES = 20;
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

export default function SignupBonusPanel({ activeCreditCards, bonuses, transactions, customValuations, isNarrowPhone, proEnabled = false, onChange, onUpgrade }: SignupBonusPanelProps) {
  const toast = useToast();
  const [showForm, setShowForm] = useState(false);
  const [showBrowseBonuses, setShowBrowseBonuses] = useState(false);
  const [selectedInstitution, setSelectedInstitution] = useState("all");
  const [editingBonusId, setEditingBonusId] = useState<string | null>(null);
  const [formStep, setFormStep] = useState<0 | 1>(0);
  const [form, setForm] = useState(EMPTY_BONUS_FORM);
  const [showStartDate, setShowStartDate] = useState(false);
  const [progressCache, setProgressCache] = useState(() => normalizeSignupBonusProgressCache(null));
  const formRef = useRef<HTMLDivElement | null>(null);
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
  const catalogFreshnessDate = getCatalogFreshnessDate(new Date(), activeCreditCards);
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

  useEffect(() => {
    if (!showForm) return undefined;
    const handle = window.setTimeout(() => {
      formRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 60);
    return () => window.clearTimeout(handle);
  }, [showForm]);

  const resetForm = () => {
    setForm(EMPTY_BONUS_FORM);
    setEditingBonusId(null);
    setFormStep(0);
    setShowStartDate(false);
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
    setShowStartDate(Boolean(bonus.startDate));
    haptic.selection();
  };

  const saveBonus = () => {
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
    <section
      className="fade-in"
      data-rewards-open-section="welcome-bonuses"
      data-rewards-panel-card="welcome-bonuses"
      style={rewardsOpenSectionStyle(T.status.purple, { gap: 12 })}
    >
      <div data-rewards-tracker-section-header="welcome-bonuses" style={{ display: "grid", gap: 8, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, minWidth: 0 }}>
          <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={flatSectionIconStyle(T.status.purple)}>
              <CreditCard size={16} />
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
              <div style={rewardsEyebrowStyle()}>
                Welcome bonuses
              </div>
              <span style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.purple}24`, background: `${T.status.purple}10`, color: T.status.purple, fontSize: 9.5, fontWeight: 900 }}>
                {activeCount} active
              </span>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, flexShrink: 0 }}>
            {browseableBonuses.length > 0 && (
              <button
                type="button"
                onClick={() => {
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
                style={{
                  ...flatHeaderButtonStyle,
                  color: T.status.purple,
                  borderBottomColor: `${T.status.purple}50`,
                }}
              >
                {!linkedTrackingLocked && showBrowseBonuses ? <ChevronUp size={13} /> : <Gift size={13} />}
                {linkedTrackingLocked ? "Browse Pro" : showBrowseBonuses ? "Close" : "Browse"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (showForm) resetForm();
                else {
                  setFormStep(0);
                  setShowBrowseBonuses(false);
                }
                setShowForm(!showForm);
                haptic.selection();
              }}
              style={{
                ...flatHeaderButtonStyle,
                color: T.accent.primary,
                borderBottomColor: `${T.accent.primary}50`,
              }}
            >
              {showForm ? "Close" : "Add"}
            </button>
          </div>
        </div>
        <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 950, color: T.text.primary, lineHeight: 1.08, letterSpacing: 0 }}>
            Track welcome bonuses
          </div>
          <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.45 }}>
            Track issuer welcome offers and let synced card transactions monitor spend windows, deadlines, and completion.
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 1 }}>
            <CatalogFreshnessPill cards={activeCreditCards} compact />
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
      </div>

      {!linkedTrackingLocked && showBrowseBonuses && browseableBonuses.length > 0 && (
        <div data-rewards-bonus-browse="catalog" style={browseShellStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, display: "flex", alignItems: "center", gap: 6 }}>
              <Landmark size={14} /> Known welcome bonuses
            </div>
            <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35, marginTop: 2 }}>
              Only offers matching cards already in your vault are shown. One tap starts a tracker; edit if your approved terms differ.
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
          <div style={{ display: "grid", gap: 8 }}>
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
        <div data-rewards-metric-grid="welcome-bonuses" style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: isNarrowPhone ? 0 : 10 }}>
          {[
            { label: "Active value", value: totalRewardValue > 0 ? formatMoney(totalRewardValue) : "$0", detail: "eligible rewards", tone: T.text.primary },
            {
              label: "Remaining spend",
              value: totalRemainingSpend > 0 ? formatMoney(totalRemainingSpend) : "$0",
              detail: linkedTrackingLocked ? "manual tracking" : missingProgressCount > 0 ? "pending sync" : cachedProgressCount > 0 ? "last known" : "to unlock",
              tone: missingProgressCount > 0 ? T.status.amber : totalRemainingSpend > 0 ? T.accent.primary : T.status.green,
            },
            { label: "Next deadline", value: nextDeadline ? formatDate(nextDeadline.bonus.endDate) : "None", detail: nextDeadline?.daysLeft != null ? `${nextDeadline.daysLeft} days left` : "no deadline", tone: nextDeadline ? T.status.amber : T.text.dim },
          ].map((metric) => (
            <div
              key={metric.label}
              data-rewards-metric-cell="welcome-bonuses"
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

      {showForm && (
        <div ref={formRef} style={formShellStyle}>
          <div style={formHeaderStyle}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>
                {editingBonusId ? "Edit sign-up bonus" : "Add sign-up bonus"}
              </div>
              <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35, marginTop: 2 }}>
                Enter issuer terms in two quick steps. Reward type is inferred from the card.
              </div>
            </div>
            <StepTabs step={formStep} labels={["Reward", "Tracking"]} onChange={setFormStep} />
          </div>
          {formStep === 0 ? (
            <>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1.2fr) minmax(0, 0.8fr)", gap: 10 }}>
                <Field label="Card" hint="Pick the card tied to this welcome offer.">
                  <SearchableSelect
                    options={cardOptions}
                    value={form.cardId || null}
                    onChange={(cardId) => setForm((prev) => ({ ...prev, cardId }))}
                    placeholder="Choose card"
                    searchPlaceholder="Search cards"
                    forceSheet
                    buttonStyle={selectButtonStyle}
                  />
                </Field>
                <Field label="Bonus amount" hint={inferredCurrency === "CASH" ? "Cash amount, like 200." : "Point amount, like 60000."}>
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.rewardAmount} onChange={(event) => setForm((prev) => ({ ...prev, rewardAmount: event.target.value }))} placeholder={inferredCurrency === "CASH" ? "200" : "60000"} aria-label="Bonus amount" style={inputStyle} />
                </Field>
              </div>
              <div style={detectedCurrencyStyle}>
                <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em" }}>Detected reward</div>
                <div style={{ fontSize: 12, fontWeight: 900, color: selectedCard ? T.text.primary : T.text.dim, lineHeight: 1.25 }}>{selectedCard ? inferredCurrencyLabel : "Choose a card"}</div>
                <div style={{ fontSize: 10, color: T.text.dim, lineHeight: 1.3 }}>
                  {selectedCard ? `${detectedCentsPerPoint.toFixed(1)} c/pt value used` : "No manual point picker needed"}
                </div>
              </div>
              <div style={splitActionRowStyle}>
                <button type="button" onClick={() => { setFormStep(1); haptic.selection(); }} style={primaryActionStyle}>
                  Continue
                </button>
                <button type="button" onClick={() => { resetForm(); setShowForm(false); haptic.selection(); }} style={dangerActionStyle}>
                  Close
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(3, minmax(0, 1fr))", gap: 10 }}>
                <Field label="Spend required">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.spendRequired} onChange={(event) => setForm((prev) => ({ ...prev, spendRequired: event.target.value }))} placeholder="3000" aria-label="Spend required" style={inputStyle} />
                </Field>
                <Field label="Deadline">
                  <DatePickerField value={form.endDate} onChange={(endDate) => setForm((prev) => ({ ...prev, endDate }))} placeholder="Select date" ariaLabel="Bonus deadline" title="Select bonus deadline" style={inputStyle} />
                </Field>
                <Field label="Manual spent">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={form.manualSpent} onChange={(event) => setForm((prev) => ({ ...prev, manualSpent: event.target.value }))} placeholder="0" aria-label="Manual spent" style={inputStyle} />
                </Field>
              </div>
              <div style={trackingStartStyle}>
                <span>
                  {form.startDate
                    ? `Start: ${formatDate(form.startDate)}`
                    : linkedTrackingLocked
                      ? "Start: add one manually, or use Pro for linked-card tracking"
                      : "Start: earliest linked card transaction"}
                </span>
                {showStartDate ? (
                  <div style={{ width: 138 }}>
                    <DatePickerField compact value={form.startDate} onChange={(startDate) => setForm((prev) => ({ ...prev, startDate }))} placeholder="Select date" ariaLabel="Bonus tracking start date" title="Select bonus tracking start date" style={compactDateStyle} />
                  </div>
                ) : (
                  <button type="button" onClick={() => setShowStartDate(true)} style={linkButtonStyle}>
                    Set date
                  </button>
                )}
              </div>
              <Field label="Note">
                <input value={form.notes} onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))} placeholder="Offer source, annual fee timing, exclusions" aria-label="Bonus note" style={inputStyle} />
              </Field>
              <div style={formActionRowStyle}>
                <button type="button" onClick={() => { setFormStep(0); haptic.selection(); }} style={secondaryActionStyle}>
                  Back
                </button>
                <button type="button" onClick={saveBonus} style={primaryActionStyle}>
                  {editingBonusId ? "Save changes" : "Save bonus"}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {activeProgressList.length > 0 && (
        <div data-rewards-list="welcome-bonuses" style={{ display: "grid", gap: 10 }}>
          {activeProgressList.map((item) => {
            const tone = item.dataStatus === "missing" ? T.status.amber : item.status === "expired" ? T.status.red : item.status === "behind" ? T.status.amber : item.status === "completed" ? T.status.green : T.status.purple;
            const statusLabel = item.dataStatus === "missing"
              ? "Sync needed"
              : item.dataStatus === "cached"
                ? "Last known"
                : item.status === "completed" ? "Goal hit" : item.status === "expired" ? "Expired" : item.status === "behind" ? "Needs more spend" : "On track";
            const spentValue = item.dataStatus === "missing" && item.trackedSpend <= 0 && item.manualSpent <= 0 ? "Pending" : formatMoney(item.totalSpend);
            const hasManualSpend = Number(item.bonus.manualSpent) > 0;
            const showNotes = Boolean(item.bonus.notes && !isAutoCatalogBonusNote(item.bonus.notes));
            const freshnessLabel = getCatalogEntryFreshnessLabel(item.bonus as unknown as Record<string, unknown>, catalogFreshnessDate);
            const issuerLabel = item.card?.institution || item.card?.issuer || item.bonus.cardName || "Institution";
            return (
              <div key={item.bonus.id} data-rewards-list-row="welcome-bonus" style={trackedBonusRowStyle(tone)}>
                <div style={{ display: "grid", gridTemplateColumns: "28px minmax(0, 1fr) auto", alignItems: "start", gap: 8 }}>
                  <BrandMark identifier={issuerLabel} kind="institution" size="sm" fallback={issuerLabel} style={{ width: 26, height: 26, minWidth: 26, minHeight: 26, borderRadius: 8 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 950, color: T.text.primary, lineHeight: 1.2 }}>
                      {formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus")}
                    </div>
                    <div style={{ fontSize: 11.5, fontWeight: 850, color: tone, marginTop: 4, lineHeight: 1.25 }}>
                      {formatRewardAmount(item.bonus.rewardAmount, item.bonus.rewardCurrency)} {formatCurrencyLabel(item.bonus.rewardCurrency)}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3, flexWrap: "wrap" }}>
                    <span style={{ padding: "4px 8px", borderRadius: 999, border: `1px solid ${tone}24`, background: `${tone}12`, color: tone, fontSize: 9.5, fontWeight: 900, whiteSpace: "nowrap" }}>
                      {statusLabel}
                    </span>
                    {hasManualSpend ? (
                      <button
                        type="button"
                        onClick={() => {
                          onChange(bonuses.map((bonus) => bonus.id === item.bonus.id ? { ...bonus, manualSpent: 0 } : bonus));
                          haptic.selection();
                        }}
                        style={markUnusedInlineButtonStyle}
                      >
                        Mark Unused
                      </button>
                    ) : null}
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
                    <IconButton label="Edit bonus" onClick={() => startEditBonus(item.bonus)}><Edit3 size={13} /></IconButton>
                    <IconButton label="Remove bonus" onClick={() => {
                      const cardName = formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus");
                      if (!confirmTrackerDelete(cardName)) return;
                      onChange(bonuses.filter((bonus) => bonus.id !== item.bonus.id));
                      haptic.warning();
                    }}><Trash2 size={13} /></IconButton>
                  </div>
                </div>
                <div style={{ display: "grid", gap: 6 }}>
                  <div style={{ color: T.text.secondary, fontSize: 10.5, fontWeight: 850 }}>
                    <span>{Math.round(item.progressPct)}% complete</span>
                  </div>
                  <div style={{ height: 3, borderRadius: 999, background: T.border.subtle, overflow: "hidden" }}>
                    <div style={{ width: `${item.progressPct}%`, height: "100%", borderRadius: 999, background: tone }} />
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: 8, paddingTop: 2 }}>
                  <MiniStat label="Spent" value={spentValue} />
                  <MiniStat label="Left" value={item.status === "completed" ? "Done" : formatMoney(item.remainingSpend)} />
                  <MiniStat label="Pace" value={item.daysLeft === null ? "No deadline" : `${formatMoney(item.requiredDailySpend)}/day`} />
                  <MiniStat label="Bonus yield" value={`${item.bonusYield}%`} />
                </div>
                {item.dataStatus === "cached" ? (
                  <BonusMeta icon={<Check size={11} />} label="last known progress" />
                ) : null}
                {freshnessLabel ? <BonusMeta icon={<Check size={11} />} label={freshnessLabel} /> : null}
                {showNotes ? <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>{item.bonus.notes}</div> : null}
              </div>
            );
          })}
        </div>
      )}
      {retiredProgressList.length > 0 && (
        <div data-rewards-list="retired-welcome-bonuses" style={{ display: "grid", gap: 10 }}>
          <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: T.font.mono }}>
            Expired & completed
          </div>
          {retiredProgressList.map((item) => {
            const tone = item.status === "expired" ? T.status.red : T.status.green;
            const statusLabel = item.status === "completed" ? "Goal hit" : "Expired";
            const spentValue = item.dataStatus === "missing" && item.trackedSpend <= 0 && item.manualSpent <= 0 ? "Pending" : formatMoney(item.totalSpend);
            const showNotes = Boolean(item.bonus.notes && !isAutoCatalogBonusNote(item.bonus.notes));
            const freshnessLabel = getCatalogEntryFreshnessLabel(item.bonus as unknown as Record<string, unknown>, catalogFreshnessDate);
            const issuerLabel = item.card?.institution || item.card?.issuer || item.bonus.cardName || "Institution";
            return (
              <div key={item.bonus.id} data-rewards-list-row="welcome-bonus-retired" style={trackedBonusRowStyle(tone)}>
                <div style={{ display: "grid", gridTemplateColumns: "28px minmax(0, 1fr) auto", alignItems: "start", gap: 8 }}>
                  <BrandMark identifier={issuerLabel} kind="institution" size="sm" fallback={issuerLabel} style={{ width: 26, height: 26, minWidth: 26, minHeight: 26, borderRadius: 8 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 950, color: T.text.primary, lineHeight: 1.2 }}>
                      {formatCardDisplayName(activeCreditCards, item.card, item.bonus.cardName || "Card bonus")}
                    </div>
                    <div style={{ fontSize: 11.5, fontWeight: 850, color: tone, marginTop: 4, lineHeight: 1.25 }}>
                      {formatRewardAmount(item.bonus.rewardAmount, item.bonus.rewardCurrency)} {formatCurrencyLabel(item.bonus.rewardCurrency)}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 3, flexWrap: "wrap" }}>
                    <span style={{ padding: "4px 8px", borderRadius: 999, border: `1px solid ${tone}24`, background: `${tone}12`, color: tone, fontSize: 9.5, fontWeight: 900, whiteSpace: "nowrap" }}>
                      {statusLabel}
                    </span>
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
                <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: 8, paddingTop: 2 }}>
                  <MiniStat label="Spent" value={spentValue} />
                  <MiniStat label="Left" value={item.status === "completed" ? "Done" : formatMoney(item.remainingSpend)} />
                  <MiniStat label="Pace" value={statusLabel} />
                  <MiniStat label="Bonus yield" value={`${item.bonusYield}%`} />
                </div>
                {freshnessLabel ? <BonusMeta icon={<Check size={11} />} label={freshnessLabel} /> : null}
                {showNotes ? <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>{item.bonus.notes}</div> : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function StepTabs({ step, labels, onChange }: { step: 0 | 1; labels: string[]; onChange: (step: 0 | 1) => void }) {
  return (
    <div style={stepTabsStyle} role="tablist" aria-label="Bonus form steps">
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
              background: active ? `${T.status.purple}20` : "transparent",
              color: active ? T.status.purple : T.text.dim,
              borderColor: active ? `${T.status.purple}38` : "transparent",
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

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ minWidth: 0, padding: "8px 0", borderTop: `1px solid ${T.border.subtle}`, background: "transparent", boxShadow: "none" }}>
      <div style={{ fontSize: 8.5, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
      <div style={{ fontSize: 12.5, fontWeight: 950, color: T.text.primary, marginTop: 3, lineHeight: 1.12, overflowWrap: "anywhere" }}>{value}</div>
    </div>
  );
}

function BonusMeta({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div style={bonusMetaStyle}>
      <span style={{ display: "flex", color: T.text.dim, flexShrink: 0 }}>{icon}</span>
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{label}</span>
    </div>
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
  const freshnessLabel = getCatalogEntryFreshnessLabel(catalogBonus as Record<string, unknown>, getCatalogFreshnessDate());
  return (
    <div data-rewards-list-row="catalog-bonus" style={catalogBrowseRowStyle(T.status.purple)}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <BrandMark identifier={issuerLabel} kind="institution" size="sm" fallback={issuerLabel} style={{ width: 28, height: 28, minWidth: 28, minHeight: 28, borderRadius: 8 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>
              {formatPublicWelcomeBonusTitle(catalogBonus.title) || catalogBonus.cardName || "Welcome bonus"}
            </div>
            <div style={{ fontSize: 10.5, fontWeight: 850, color: T.status.purple, marginTop: 2 }}>
              {rewardLabel} · {spendLabel}
            </div>
            <div style={{ fontSize: 10, color: T.text.dim, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Applies to {cardLabel} · {issuerLabel}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onTrack}
          disabled={disabled}
          aria-label={`Track ${cardLabel} welcome bonus`}
          style={{
            minHeight: 30,
            padding: "0 10px",
            borderRadius: 8,
            border: `1px solid ${disabled ? T.border.default : `${T.status.purple}40`}`,
            background: disabled ? `${T.bg.surface}80` : `${T.status.purple}10`,
            color: disabled ? T.text.dim : T.status.purple,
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
      {catalogBonus.notes || freshnessLabel ? (
        <div style={catalogBrowseNoteStyle}>
          <Check size={11} style={{ flexShrink: 0, color: T.text.dim }} />
          <span>{freshnessLabel}{freshnessLabel && catalogBonus.notes ? ". " : ""}{catalogBonus.notes || ""}</span>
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
  borderLeft: `3px solid ${T.status.purple}66`,
  borderRadius: 8,
  background: `${T.status.purple}06`,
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

const trackedBonusRowStyle = (tone: string) => ({
  ...rewardsListRowStyle(),
  gap: 8,
  padding: "10px 0 11px 10px",
  borderLeft: `3px solid ${tone}5A`,
  borderTop: `1px solid ${T.border.subtle}`,
  background: "transparent",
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

const institutionFilterStyle = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  overflowX: "auto",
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

const trackingStartStyle = {
  minHeight: 42,
  padding: "0 12px",
  borderRadius: 0,
  border: "none",
  borderTop: `1px solid ${T.border.subtle}`,
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  color: T.text.dim,
  fontSize: 11.5,
  fontWeight: 850,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
} as const;

const linkButtonStyle = {
  border: "none",
  background: "transparent",
  color: T.accent.primary,
  fontSize: 10.5,
  fontWeight: 900,
  cursor: "pointer",
  padding: 0,
} as const;

const compactDateStyle = {
  minHeight: 30,
  fontSize: 10.5,
  borderRadius: 0,
  border: "none",
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  color: T.text.primary,
  padding: "0 2px",
} as const;

const detectedCurrencyStyle = {
  minHeight: 44,
  borderRadius: 0,
  border: "none",
  borderTop: `1px solid ${T.border.subtle}`,
  borderBottom: `1px solid ${T.border.subtle}`,
  background: "transparent",
  color: T.text.primary,
  padding: "8px 12px",
  display: "grid",
  gap: 3,
  alignContent: "center",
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
  scrollMarginBottom: "calc(var(--cc-keyboard-overlap, 0px) + 110px)",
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

const bonusMetaStyle = {
  minHeight: 24,
  padding: "0 0 3px",
  borderBottom: `1px solid ${T.border.subtle}`,
  color: T.text.secondary,
  fontSize: 10.5,
  fontWeight: 800,
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  maxWidth: "100%",
} as const;
