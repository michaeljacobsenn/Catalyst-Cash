import React, {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import type { CatalystCashConfig, Renewal } from "../../types/index.js";

import { EmptyState as UIEmptyState, Mono as UIMono } from "../components.js";
import { buildCardSelectionGroups } from "../cards.js";
import { formatInterval, T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { haptic } from "../haptics.js";
import { useResponsiveLayout } from "../hooks/useResponsiveLayout.js";
import {
  AlertTriangle,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  ExternalLink,
  Plus,
  X,
  Zap,
} from "../icons";
import { getNegotiableMerchant } from "../negotiation.js";
import {
  getBankAccountLabel,
  getRenewalPaymentOptionValue,
  parseRenewalPaymentOptionValue,
  resolveRenewalPaymentState,
} from "../renewalPaymentSources.js";
import { shouldShowGating } from "../subscription.js";
import UiGlyph from "../UiGlyph.js";
import { Badge as UIBadge, Card as UICard } from "../ui.js";
import { useSubscriptions } from "../useSubscriptions.js";
import { fmt } from "../utils.js";
import { clearDeletedRenewal,recordDeletedRenewal } from "../renewalTombstones.js";
import { buildBillRewardRecommendation } from "../rewardsBillsIntelligence.js";
import CatalogFreshnessPill from "../rewards/CatalogFreshnessPill.js";
import { loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../rewardsRuntime.js";
import type { RewardOffer } from "../rewardOffers.js";
import type { SignupBonusProgress } from "../signupBonuses.js";
import ProBanner from "./ProBanner.js";
import {
  buildNewRenewal,
  buildRenewalDraft,
  buildRenewalPrimaryActionPlan,
  getCancelUrl,
  rolloverRenewalForToday,
} from "./renewals/helpers";
import {
  buildGroupedRenewalItems,
  buildRenewalGroups,
  calculateMonthlyRenewalTotal,
  countActiveRenewalItems,
  countInactiveRenewalItems,
  createEmptyRenewalFormState,
  isInactiveRenewal,
  RENEWAL_CATEGORY_OPTIONS,
  RENEWAL_SORT_LABELS,
  type GroupedRenewalItem,
  type RenewalDraftState,
  type SortMode,
} from "./renewals/model";
import {
  RenewalDetailsFields,
  RenewalPaymentFields,
  RenewalScheduleFields,
} from "./renewals/editorSections";

const LazyProPaywall = React.lazy(() => import("./ProPaywall.js"));

interface RenewalsTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
}

interface NegotiationSheetState {
  merchant: string;
  type: string;
  tactic: string;
  amount: number;
  name: string;
}

interface NegotiationFlowPayload {
  merchant: string;
  amount: number;
  tactic: string;
  financialContext?: Partial<CatalystCashConfig> | null;
}

type EditRenewalState = RenewalDraftState;
type AddRenewalState = RenewalDraftState;

interface SubscriptionSuggestion {
  id: string;
  name: string;
  amount: number;
  interval: number;
  intervalUnit: string;
  cadence: string;
  category?: string;
  source?: string;
  chargedTo?: string;
  chargedToId?: string;
  chargedToType?: string;
  nextDue?: string;
  txDate: string;
  confidence: number;
}

interface PaymentOption {
  value: string;
  label: string;
}

interface PaymentOptionGroup {
  label: string;
  options: PaymentOption[];
}

function ScrollLock() {
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);
  return null;
}

interface CardProps {
  children?: ReactNode;
  animate?: boolean;
  delay?: number;
  variant?: string;
  style?: CSSProperties;
  className?: string;
}


interface BadgeProps {
  children?: ReactNode;
  variant?: string;
  size?: string;
  style?: CSSProperties;
}

interface MonoProps {
  children?: ReactNode;
  size?: number;
  weight?: number;
  color?: string;
  style?: CSSProperties;
}

interface EmptyStateProps {
  icon?: React.ComponentType<{ size?: number; color?: string }>;
  title?: ReactNode;
  message?: ReactNode;
}

const Card = UICard as unknown as (props: CardProps) => ReactNode;
const Badge = UIBadge as unknown as (props: BadgeProps) => ReactNode;
const Mono = UIMono as unknown as (props: MonoProps) => ReactNode;
const EmptyState = UIEmptyState as unknown as (props: EmptyStateProps) => ReactNode;

function formatRenewalDueDate(dateValue?: string) {
  if (!dateValue) return "";
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return dateValue;
  return formatIsoDateMmDdYyyy(dateValue, dateValue);
}

function getCompactRenewalCadence(item: GroupedRenewalItem) {
  return item.cadence || formatInterval(item.interval, item.intervalUnit);
}

function getCompactRenewalActionLabel(label?: string | null) {
  const normalized = String(label || "").toLowerCase();
  if (normalized.includes("manage")) return "Manage";
  if (normalized.includes("review") || normalized.includes("plan")) return "Manage";
  return "Open";
}

function cleanRenewalPaymentLabel(label?: string | null) {
  return String(label || "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/^(American Express|Barclays|Capital One|Chase|Citi|Discover)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export default memo(function RenewalsTab({
  proEnabled = false,
  embedded = false,
  privacyMode: _privacyModeTick = false,
  themeTick = 0,
}: RenewalsTabProps) {
  void _privacyModeTick;
  const { current } = useAudit();
  const portfolioContext = usePortfolio();
  const { navTo } = useNavigation();
  const { financialConfig } = useSettings();
  const { isNarrowPhone } = useResponsiveLayout();

  const [negotiateSheet, setNegotiateSheet] = useState<NegotiationSheetState | null>(null);
  const [rewardContextTick, setRewardContextTick] = useState(0);
  const [rewardDecisionContext, setRewardDecisionContext] = useState<{
    activeOffers: RewardOffer[];
    signupBonusProgress: SignupBonusProgress[];
  }>({ activeOffers: [], signupBonusProgress: [] });

  const isDemo = !!current?.isTest;

  // Demo mode: use local state so cancel/restore/delete actually work
  const [demoRenewals, setDemoRenewals] = useState<Renewal[]>(() => current?.demoPortfolio?.renewals || []);
  // Reset demo renewals if the demo data changes
  useEffect(() => {
    if (isDemo) setDemoRenewals(current?.demoPortfolio?.renewals || []);
  }, [isDemo, current?.demoPortfolio?.renewals]);

  const renewals = isDemo ? demoRenewals : portfolioContext.renewals;
  const setRenewals = isDemo ? setDemoRenewals : portfolioContext.setRenewals;
  const cards = isDemo ? current.demoPortfolio?.cards || [] : portfolioContext.cards;
  const bankAccounts = isDemo ? current.demoPortfolio?.bankAccounts || [] : portfolioContext.bankAccounts;
  const customValuations = useMemo(
    () => financialConfig?.customValuations || {},
    [financialConfig?.customValuations]
  );
  const { cardAnnualFees } = portfolioContext;
  const [editing, setEditing] = useState<number | null>(null); // index within user renewals
  const [editVal, setEditVal] = useState<EditRenewalState>(() => createEmptyRenewalFormState());
  const [showAdd, setShowAdd] = useState<boolean>(false);
  const [showPaywall, setShowPaywall] = useState<boolean>(false);
  const [showInactive, setShowInactive] = useState<boolean>(false);
  const [addForm, setAddForm] = useState<AddRenewalState>(() => createEmptyRenewalFormState());
  const [sortBy, setSortBy] = useState<SortMode>("date");
  const [addStep, setAddStep] = useState<number>(0);
  const [editStep, setEditStep] = useState<number>(0);

  // Best-card chip visibility on each cash-flow row.
  // Default OFF — the chip is dense, and most users only want it when
  // optimizing rewards. The recommendation is still computed and surfaced
  // inside the row editor regardless of this setting. Persisted per device.
  const BEST_CARD_CHIP_STORAGE_KEY = "cashflow:showBestCardChip";
  const [showBestCardChip, setShowBestCardChip] = useState<boolean>(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(BEST_CARD_CHIP_STORAGE_KEY);
      if (raw === "1") setShowBestCardChip(true);
    } catch {
      // Storage may be disabled (private mode, etc.) — fall back to default.
    }
  }, []);
  const toggleBestCardChip = useCallback(() => {
    setShowBestCardChip((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(BEST_CARD_CHIP_STORAGE_KEY, next ? "1" : "0");
        } catch {
          // ignore
        }
      }
      haptic.selection();
      return next;
    });
  }, []);

  const formInputStyle: CSSProperties = {
    flex: 1,
    border: "none",
    background: "transparent",
    color: T.text.primary,
    fontSize: 14,
    fontWeight: 600,
    textAlign: "left",
    outline: "none",
    padding: 0,
    minWidth: 50,
  };

  // Recompute expense reward suggestions when the live catalog hot-applies.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleRewardsRuntimeUpdate = () => setRewardContextTick((value) => value + 1);
    window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, handleRewardsRuntimeUpdate);
    return () => window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, handleRewardsRuntimeUpdate);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadRewardDecisionContext({
      cards: cards || [],
      customValuations,
    })
      .then((context) => {
        if (cancelled) return;
        setRewardDecisionContext({
          activeOffers: context.activeOffers,
          signupBonusProgress: context.signupBonusProgress,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setRewardDecisionContext({ activeOffers: [], signupBonusProgress: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [cards, customValuations, rewardContextTick]);

  // Keep the upcoming list current even when the app stays open across due dates.
  useEffect(() => {
    if (!renewals?.length) return;
    const today = new Date().toISOString().slice(0, 10);
    setRenewals((prev) => {
      if (!prev?.length) return prev;
      let changed = false;
      const next = prev.map((renewal) => {
        const result = rolloverRenewalForToday(renewal, today);
        if (result.changed) {
          changed = true;
          return result.renewal;
        }
        return renewal;
      });
      return changed ? next : prev;
    });
  }, [renewals, setRenewals]);

  const renewalCategoryMeta = useMemo(
    () => ({
      housing: { label: "Housing & Utilities", color: T.status.red },
      subs: { label: "Subscriptions", color: T.accent.primary },
      insurance: { label: "Insurance", color: T.status.amber },
      transport: { label: "Transportation", color: T.status.blue },
      essentials: { label: "Groceries & Essentials", color: T.status.green },
      medical: { label: "Medical & Health", color: T.accent.emerald },
      sinking: { label: "Sinking Funds", color: T.status.purple },
      onetime: { label: "One-Time Expenses", color: T.status.amber },
      inactive: { label: "Inactive & History", color: T.text.muted },
      // Legacy aliases for backward compatibility
      fixed: { label: "Housing & Utilities", color: T.status.red },
      monthly: { label: "Housing & Utilities", color: T.status.red },
      cadence: { label: "Subscriptions", color: T.accent.primary },
      periodic: { label: "Subscriptions", color: T.accent.primary },
      af: { label: "Annual Fees", color: T.accent.copper || T.status.amber },
    }),
    [themeTick]
  );
  const categorySelectOptions = useMemo(
    () =>
      RENEWAL_CATEGORY_OPTIONS
        .map((category) => ({ value: category.id, label: category.label }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    []
  );
  const allItems = useMemo<GroupedRenewalItem[]>(
    () => buildGroupedRenewalItems(renewals || [], cardAnnualFees || []),
    [renewals, cardAnnualFees]
  );
  const activeItemCount = useMemo(() => countActiveRenewalItems(allItems), [allItems]);
  const inactiveItemCount = useMemo(() => countInactiveRenewalItems(allItems), [allItems]);
  const grouped = useMemo(
    () =>
      buildRenewalGroups(allItems, {
        sortBy,
        showInactive,
        categoryMeta: renewalCategoryMeta,
      }),
    [allItems, renewalCategoryMeta, showInactive, sortBy]
  );
  const monthlyTotal = useMemo(() => calculateMonthlyRenewalTotal(allItems), [allItems]);
  const nextDueItem = useMemo(
    () =>
      [...allItems]
        .filter((item) => !isInactiveRenewal(item) && item.nextDue)
        .sort((left, right) => (left.nextDue || "9999-99-99").localeCompare(right.nextDue || "9999-99-99"))[0] || null,
    [allItems]
  );
  const weeklyRunRate = monthlyTotal / 4.33;
  const annualRunRate = monthlyTotal * 12;
  const averageActiveItemMonthly = activeItemCount > 0 ? monthlyTotal / activeItemCount : 0;

  const paymentOptionGroups = useMemo<PaymentOptionGroup[]>(() => {
    const bankGroupsByName = (bankAccounts || []).reduce<Record<string, PaymentOption[]>>((groups, account) => {
      const accountId = String(account?.id || "").trim();
      if (!accountId) return groups;

      const groupName = account?.bank ? `Banks · ${account.bank}` : "Banks";
      (groups[groupName] = groups[groupName] || []).push({
        value: `bank:${accountId}`,
        label: getBankAccountLabel(bankAccounts || [], account),
      });
      return groups;
    }, {});

    const cardGroups = buildCardSelectionGroups(cards || []) as Array<{ label: string; cards: Array<{ id?: string }> }>;

    return [
      ...Object.entries(bankGroupsByName).map(([label, options]) => ({ label, options })),
      ...cardGroups.map((group) => ({
        label: `Cards · ${group.label}`,
        options: group.cards
          .map((card) => {
            const cardId = String(card?.id || "").trim();
            if (!cardId) return null;
            return {
              value: `card:${cardId}`,
              label: resolveRenewalPaymentState({ chargedToType: "card", chargedToId: cardId }, cards || [], []).chargedTo,
            };
          })
          .filter(Boolean) as PaymentOption[],
      })),
    ].filter((group) => group.options.some((option) => option.value && option.label));
  }, [bankAccounts, cards]);
  const paymentOptions = useMemo(
    () => paymentOptionGroups.flatMap((group) => group.options),
    [paymentOptionGroups]
  );

  const startEdit = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      setEditing(renewalIndex);
      setEditStep(0);
      const paymentState = resolveRenewalPaymentState(item, cards || [], bankAccounts || []);
      setEditVal({
        name: item.name,
        amount: String(item.amount),
        interval: item.interval || 1,
        intervalUnit: item.intervalUnit || "months",
        source: item.source || "",
        chargedTo: paymentState.chargedTo,
        chargedToId: paymentState.chargedToId,
        chargedToType: paymentState.chargedToType,
        nextDue: item.nextDue || "",
        category: item.category || "",
      });
    },
    [bankAccounts, cards]
  );
  const saveEdit = useCallback(
    (renewalIndex: number | null | undefined, fallbackName: string | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      const paymentState = resolveRenewalPaymentState(editVal, cards || [], bankAccounts || []);
      setRenewals((prev) =>
        (prev || []).map((r, idx) =>
          idx === renewalIndex ? buildRenewalDraft(r, { ...editVal, ...paymentState }, fallbackName) : r
        )
      );
      setEditing(null);
    },
    [bankAccounts, cards, editVal, setRenewals]
  );
  const updatePaymentMethod = useCallback(
    (renewalIndex: number | null | undefined, nextValue: string) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      const paymentState = parseRenewalPaymentOptionValue(nextValue, cards || [], bankAccounts || []);
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) =>
          idx === renewalIndex
            ? {
                ...renewal,
                chargedTo: paymentState.chargedTo,
                chargedToId: paymentState.chargedToId,
                chargedToType: paymentState.chargedToType,
              }
            : renewal
        )
      );
      haptic.selection();
    },
    [bankAccounts, cards, setRenewals]
  );
  const removeItem = useCallback(
    async (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (!item) return;
      if (!window.confirm(`Delete "${item.name}"? This cannot be undone.`)) return;
      const renewalToDelete =
        renewalIndex != null && renewalIndex >= 0 ? (renewals || [])[renewalIndex] : null;
      const deletionTarget = renewalToDelete || item;
      await recordDeletedRenewal(deletionTarget).catch(() => {});
      const deletedId = String(deletionTarget?.id || "").trim();
      setRenewals(prev =>
        (prev || []).filter((renewal, idx) =>
          deletedId ? String(renewal?.id || "").trim() !== deletedId : idx !== renewalIndex
        )
      );
    },
    [renewals, setRenewals]
  );


  const addItem = (): void => {
    if (!addForm.name.trim() || !addForm.amount) return;
    const paymentState = resolveRenewalPaymentState(addForm, cards || [], bankAccounts || []);
    const label = paymentState.chargedTo;
    const newItem = buildNewRenewal({ ...addForm, ...paymentState }, label);
    void clearDeletedRenewal(newItem);
    setRenewals((prev) => [...(prev || []), newItem]);
    setAddForm(createEmptyRenewalFormState());
    setAddStep(0);
    setShowAdd(false);
  };

  const { detected, dismissSuggestion } = useSubscriptions(renewals, cards, bankAccounts, proEnabled) as {
    detected: SubscriptionSuggestion[];
    dismissSuggestion: (suggestionId: string) => void;
  };

  const negotiateSheetOverlay =
    negotiateSheet && typeof document !== "undefined"
      ? createPortal(
          <>
            <ScrollLock />
            <div
              onClick={() => { setNegotiateSheet(null); haptic.light(); }}
              style={{
                position: "fixed", inset: 0, zIndex: 200,
                background: "rgba(0,0,0,0.55)",
                backdropFilter: "blur(4px)",
                WebkitBackdropFilter: "blur(4px)",
                animation: "fadeIn .2s ease",
                touchAction: "none",
              }}
            />
            <div
              style={{
                position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 201,
                background: T.bg.card,
                borderTop: `1px solid ${T.border.default}`,
                borderRadius: `${T.radius.xl}px ${T.radius.xl}px 0 0`,
                padding: "0 0 env(safe-area-inset-bottom, 20px)",
                maxHeight: "82vh",
                display: "flex",
                flexDirection: "column",
                boxShadow: "0 -8px 40px rgba(0,0,0,0.45)",
                animation: "slideUp .3s cubic-bezier(.16,1,.3,1)",
                overscrollBehavior: "contain",
              }}
            >
              <style>{`
                @keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
                @keyframes fadeIn  { from { opacity:0; } to { opacity:1; } }
              `}</style>

              <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
                <div style={{ width: 36, height: 4, borderRadius: 2, background: T.border.default }} />
              </div>

              <div style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                padding: "8px 20px 12px",
                borderBottom: `1px solid ${T.border.subtle}`,
              }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Bot size={16} color={T.accent.primary} />
                    <span style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.02em" }}>
                      {negotiateSheet.merchant}
                    </span>
                    <span style={{
                      fontSize: 9, fontWeight: 700, letterSpacing: "1px", textTransform: "uppercase",
                      color: T.accent.primary, background: T.accent.primaryDim,
                      border: `1px solid ${T.accent.primary}30`,
                      padding: "2px 7px", borderRadius: 99,
                      fontFamily: T.font.mono,
                    }}>{ negotiateSheet.type }</span>
                  </div>
                  <div style={{ fontSize: 12, color: T.text.dim, marginTop: 3 }}>
                    ${(negotiateSheet.amount || 0).toFixed(2)}/mo · Negotiation Playbook
                  </div>
                </div>
                <button type="button"
                  onClick={() => { setNegotiateSheet(null); haptic.light(); }}
                  style={{
                    width: 32, height: 32, borderRadius: "50%",
                    background: T.bg.elevated, border: `1px solid ${T.border.default}`,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "pointer", color: T.text.dim,
                  }}
                >
                  <X size={14} />
                </button>
              </div>

              <div style={{ overflowY: "auto", padding: "16px 20px", flex: 1 }}>
                <div style={{
                  background: T.bg.elevated,
                  border: `1px solid ${T.border.default}`,
                  borderRadius: T.radius.lg,
                  padding: "14px 16px",
                  marginBottom: 16,
                }}>
                  <div style={{
                    fontSize: 9, fontWeight: 700, letterSpacing: "1.5px", textTransform: "uppercase",
                    color: T.status.green, fontFamily: T.font.mono, marginBottom: 10,
                    display: "flex", alignItems: "center", gap: 6,
                  }}>
                    <span style={{ display: "inline-block", width: 14, height: 1, background: T.status.green }} />
                    Proven Tactic
                  </div>
                  <p style={{
                    fontSize: 14, lineHeight: 1.75, color: T.text.secondary,
                    margin: 0, whiteSpace: "pre-wrap",
                  }}>
                    {negotiateSheet.tactic}
                  </p>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <button type="button"
                    onClick={() => {
                      if (shouldShowGating() && !proEnabled) {
                        haptic.selection();
                        setShowPaywall(true);
                        return;
                      }
                      haptic.success();
                      setNegotiateSheet(null);
                      const payload: NegotiationFlowPayload = {
                        merchant: negotiateSheet.merchant,
                        amount: negotiateSheet.amount,
                        tactic: negotiateSheet.tactic,
                        financialContext: null,
                      };
                      navTo("chat", {
                        negotiateBill: {
                          merchant: payload.merchant,
                          amount: payload.amount,
                          tactic: payload.tactic,
                        }
                      });
                    }}
                    style={{
                      width: "100%", padding: "14px",
                      borderRadius: T.radius.md, border: "none",
                      background: `linear-gradient(135deg, ${T.accent.primary}, #6C60FF)`,
                      color: "#fff", fontSize: 14, fontWeight: 800,
                      cursor: "pointer", display: "flex",
                      alignItems: "center", justifyContent: "center", gap: 8,
                      boxShadow: `0 4px 16px ${T.accent.primary}40`,
                    }}
                  >
                    <Bot size={15} />
                    Generate Full AI Phone Script
                  </button>
                  <button type="button"
                    onClick={() => { setNegotiateSheet(null); haptic.light(); }}
                    style={{
                      width: "100%", padding: "12px",
                      borderRadius: T.radius.md,
                      border: `1px solid ${T.border.default}`,
                      background: "transparent",
                      color: T.text.secondary, fontSize: 13, fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    Got It
                  </button>
                </div>
              </div>
            </div>
          </>,
          document.body
        )
      : null;

  return (
    <>
      <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
        <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column" }}>
          <div style={{ height: embedded ? 10 : 16 }} />

        {/* Recurring commitments */}
        <Card
          animate
          style={{
            padding: isNarrowPhone ? "16px" : "18px",
            background: `radial-gradient(circle at 92% 12%, ${T.accent.primary}18, transparent 30%), radial-gradient(circle at 8% 92%, ${T.status.green}10, transparent 34%), linear-gradient(180deg, ${T.bg.card}, ${T.bg.elevated})`,
            borderColor: `${T.border.default}`,
            boxShadow: `${T.shadow.elevated}, inset 0 1px 0 rgba(255,255,255,0.045), 0 0 0 1px ${T.accent.primary}08`,
            marginBottom: 16,
            display: "grid",
            gap: 14,
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, minWidth: 0 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 7 }}>
                <div style={{ fontSize: 11, fontWeight: 850, color: T.text.secondary, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                  Recurring commitments
                </div>
                <CatalogFreshnessPill cards={cards} compact />
              </div>
              <Mono size={isNarrowPhone ? 36 : 42} weight={900} color={T.text.primary} style={{ lineHeight: 0.98, letterSpacing: 0 }}>
                {fmt(monthlyTotal)}
              </Mono>
              <div style={{ marginTop: 9, color: T.text.secondary, fontSize: 13, lineHeight: 1.45 }}>
                Monthly load across {activeItemCount || 0} active item{activeItemCount === 1 ? "" : "s"}.
              </div>
              <div style={{ marginTop: 12, width: "100%", maxWidth: 360, height: 4, borderRadius: 999, background: T.bg.surface, overflow: "hidden" }}>
                <div
                  style={{
                    width: `${Math.min(100, Math.max(8, activeItemCount * 4))}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${T.accent.primary}, ${T.status.green})`,
                  }}
                />
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 7, alignItems: "flex-end", flexShrink: 0 }}>
              <Badge
                variant="outline"
                style={{
                  color: T.accent.primary,
                  borderColor: `${T.accent.primary}35`,
                  background: `${T.accent.primary}12`,
                  fontSize: 10,
                }}
              >
                {activeItemCount} active
              </Badge>
              {inactiveItemCount > 0 && (
                <Badge
                  variant="outline"
                  style={{
                    color: T.text.secondary,
                    borderColor: T.border.subtle,
                    background: T.bg.surface,
                    fontSize: 10,
                  }}
                >
                  {inactiveItemCount} inactive
                </Badge>
              )}
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              gap: 8,
            }}
          >
            {[
              { label: "Weekly", value: fmt(weeklyRunRate), sub: "per week", color: T.accent.primary },
              { label: "Annual", value: fmt(annualRunRate), sub: "per year", color: T.text.primary },
              { label: "Avg item", value: fmt(averageActiveItemMonthly), sub: "per month", color: T.status.green },
            ].map((metric) => (
              <div
                key={metric.label}
                style={{
                  minWidth: 0,
                  minHeight: 72,
                  padding: "11px 10px",
                  borderRadius: 16,
                  border: `1px solid ${metric.color}18`,
                  background: `linear-gradient(180deg, ${metric.color}0D, rgba(255,255,255,0.012))`,
                  display: "grid",
                  alignContent: "space-between",
                  gap: 6,
                }}
              >
                <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0 }}>
                  {metric.label}
                </div>
                <div style={{ minWidth: 0 }}>
                  <Mono size={isNarrowPhone ? 13 : 15} weight={850} color={metric.color} style={{ lineHeight: 1.05, letterSpacing: 0 }}>
                    {metric.value}
                  </Mono>
                  <div style={{ color: T.text.dim, fontSize: 10.5, fontWeight: 750, lineHeight: 1.15, marginTop: 3 }}>
                    {metric.sub}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 12,
              minHeight: 68,
              padding: "13px 14px",
              borderRadius: 18,
              border: `1px solid ${nextDueItem ? `${T.accent.primary}24` : T.border.subtle}`,
              background: nextDueItem
                ? `linear-gradient(135deg, ${T.accent.primaryDim}, ${T.bg.surface} 58%, ${T.bg.card})`
                : `linear-gradient(180deg, ${T.bg.surface}, ${T.bg.card})`,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ color: T.text.dim, fontSize: 10, fontWeight: 850, textTransform: "uppercase", letterSpacing: 0, marginBottom: 5 }}>
                Next due
              </div>
              <div style={{ color: T.text.primary, fontSize: 15, fontWeight: 850, lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {nextDueItem ? nextDueItem.name : "No upcoming due date"}
              </div>
              <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.25 }}>
                {nextDueItem ? formatRenewalDueDate(nextDueItem.nextDue) : "Add a due date to improve cash-flow timing."}
              </div>
            </div>
            <div
              style={{
                minHeight: 34,
                padding: "0 12px",
                borderRadius: 999,
                border: `1px solid ${nextDueItem ? `${T.accent.primary}32` : T.border.subtle}`,
                background: nextDueItem ? `${T.accent.primary}14` : T.bg.elevated,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                minWidth: 82,
                flexShrink: 0,
              }}
            >
              <Mono size={12} weight={850} color={nextDueItem ? T.accent.primary : T.text.dim} style={{ letterSpacing: 0 }}>
                {nextDueItem ? fmt(nextDueItem.amount || 0) : "--"}
              </Mono>
            </div>
          </div>
        </Card>

        {/* Pro upsell for non-Pro users */}
        {shouldShowGating() && !proEnabled && (
          <ProBanner
            compact
            onUpgrade={() => setShowPaywall(true)}
            label="Find bills you forgot to track"
            sublabel="Auto-detect subscriptions, export clean records, and keep the cash-flow audit complete."
          />
        )}
        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source="renewals" />
          </Suspense>
        )}

        {/* Detected Subscriptions (Pro Only) */}
        {proEnabled && detected && detected.length > 0 && (
          <Card
            animate
            variant="glass"
            style={{
              marginBottom: 16,
              padding: 0,
              overflow: "hidden",
              border: `1px solid ${T.accent.primary}40`,
              boxShadow: `0 0 12px ${T.accent.primary}20`
            }}
          >
            <div
              style={{
                padding: "12px 14px",
                background: `linear-gradient(90deg, ${T.accent.primary}15, transparent)`,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderBottom: `1px solid ${T.accent.primary}20`
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Zap size={14} color={T.accent.primary} />
                <span style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>
                  Detected Subscriptions
                </span>
              </div>
              <Badge variant="accent" size="sm">{detected.length} found</Badge>
            </div>
            <div style={{ padding: "8px 14px" }}>
              {detected.map((sub, i) => (
                <div
                  key={sub.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "12px 0",
                    borderBottom: i === detected.length - 1 ? "none" : `1px solid ${T.border.subtle}`
                  }}
                >
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: T.text.primary }}>
                      {sub.name}
                    </div>
                    <div style={{ fontSize: 12, color: T.text.dim, marginTop: 2 }}>
                      Last seen {formatIsoDateMmDdYyyy(sub.txDate, sub.txDate)} · {sub.chargedTo}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <Mono size={14} weight={700} color={T.text.primary}>
                      {fmt(sub.amount)}
                    </Mono>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button type="button"
                        onClick={() => {
                          const newItem = buildNewRenewal({
                            name: sub.name,
                            amount: String(sub.amount),
                            interval: sub.interval || 1,
                            intervalUnit: sub.intervalUnit || "months",
                            category: sub.category || "subs",
                            source: sub.source || "",
                            chargedTo: sub.chargedTo || "",
                            chargedToId: sub.chargedToId || "",
                            chargedToType: sub.chargedToType || "",
                            nextDue: sub.nextDue || "",
                          }, sub.chargedTo || "");
                          void clearDeletedRenewal(newItem);
                          setRenewals(prev => [...(prev || []), newItem]);
                          dismissSuggestion(sub.id);
                          haptic.success();
                        }}
                        style={{
                          background: T.accent.primary,
                          color: T.bg.base,
                          border: "none",
                          width: 28,
                          height: 28,
                          borderRadius: "50%",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer"
                        }}
                      >
                        <Plus size={16} />
                      </button>
                      <button type="button"
                        onClick={() => {
                          dismissSuggestion(sub.id);
                          haptic.light();
                        }}
                        style={{
                          background: T.bg.elevated,
                          color: T.text.dim,
                          border: `1px solid ${T.border.subtle}`,
                          width: 28,
                          height: 28,
                          borderRadius: "50%",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer"
                        }}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Info */}
        <Card animate delay={50} style={{ padding: "12px 16px", borderLeft: `3px solid ${T.status.green}30`, marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Check size={12} color={T.status.green} />
            <span style={{ fontSize: 11, fontWeight: 600, color: T.text.secondary }}>
              Changes here are included in your audit snapshot
            </span>
          </div>
        </Card>

        <div
          style={{
            paddingBottom: showAdd ? 12 : 16,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Badge variant="outline" style={{ fontSize: 11, background: T.bg.elevated }}>
              {activeItemCount} Active
            </Badge>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", flex: "1 1 320px", minWidth: 0 }}>
            <button
              type="button"
              onClick={toggleBestCardChip}
              aria-label={showBestCardChip ? "Hide best-card suggestions on each row" : "Show best-card suggestions on each row"}
              aria-pressed={showBestCardChip}
              title={showBestCardChip ? "Hide best-card chips" : "Show best-card chips"}
              style={{
                margin: 0,
                padding: "0 12px",
                borderRadius: 100,
                background: showBestCardChip ? `${T.status.green}14` : T.bg.elevated,
                border: `1px solid ${showBestCardChip ? `${T.status.green}40` : T.border.default}`,
                color: showBestCardChip ? T.status.green : T.text.dim,
                cursor: "pointer",
                height: 32,
                width: isNarrowPhone ? 105 : 118,
                minWidth: isNarrowPhone ? 105 : 118,
                maxWidth: isNarrowPhone ? 105 : 118,
                minHeight: 32,
                maxHeight: 32,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                boxSizing: "border-box",
                outline: "none",
                WebkitAppearance: "none",
                fontSize: 12,
                fontWeight: 700,
                fontFamily: T.font.sans,
                lineHeight: 1,
                whiteSpace: "nowrap",
                transition: "background-color 0.2s, border-color 0.2s, color 0.2s",
              }}
            >
              <CreditCard size={14} style={{ flexShrink: 0 }} />
              <span style={{ transform: "translateY(1px)" }}>Best Card</span>
            </button>
            <div
              onClick={() => {
                setAddStep(0);
                setShowAdd((currentValue) => !currentValue);
              }}
              style={{
                margin: 0,
                padding: 0,
                borderRadius: 100,
                background: showAdd ? T.status.amberDim : T.bg.elevated,
                border: `1px solid ${showAdd ? T.status.amber + "40" : T.border.default}`,
                color: showAdd ? T.status.amber : T.text.primary,
                fontSize: 12,
                fontWeight: 700,
                fontFamily: T.font.sans,
                cursor: "pointer",
                height: 32,
                width: 105,
                minWidth: 105,
                maxWidth: 105,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                boxSizing: "border-box",
                outline: "none",
                WebkitAppearance: "none",
                transition: "transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.2s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.2s cubic-bezier(0.16, 1, 0.3, 1), color 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s cubic-bezier(0.16, 1, 0.3, 1)",
              }}
            >
              {showAdd ? <X size={14} style={{ flexShrink: 0 }} /> : <Plus size={14} style={{ flexShrink: 0 }} />}
              <span style={{ transform: "translateY(1px)" }}>{showAdd ? "Cancel" : "Add"}</span>
            </div>
            <div style={{ position: "relative", width: 105, minWidth: 105, maxWidth: 105, height: 32, flexShrink: 0, margin: 0, padding: 0, boxSizing: "border-box" }}>
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value as SortMode)}
                aria-label="Sort order"
                style={{
                  position: "absolute",
                  inset: 0,
                  opacity: 0,
                  width: "100%",
                  height: "100%",
                  margin: 0,
                  padding: 0,
                  border: "none",
                  outline: "none",
                  boxSizing: "border-box",
                  cursor: "pointer",
                  zIndex: 2,
                  WebkitAppearance: "none",
                }}
              >
                <option value="type">Sort: Type</option>
                <option value="date">Next Due</option>
                <option value="amount">Sort: Amt</option>
                <option value="name">Sort: A-Z</option>
              </select>
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: T.bg.elevated,
                  border: `1px solid ${T.border.default}`,
                  borderRadius: 100,
                  boxSizing: "border-box",
                  pointerEvents: "none",
                  zIndex: 1,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", position: "relative" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, fontFamily: T.font.sans, color: T.text.primary, transform: "translate(-2px, 1px)" }}>
                    {RENEWAL_SORT_LABELS[sortBy]}
                  </span>
                  <ChevronDown size={14} color={T.text.muted} style={{ position: "absolute", right: 12 }} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Add Subscription Form */}
        {showAdd && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 16 }}>
            {(() => {
              const tabs = [
                { label: "Details", filled: !!(addForm.name || addForm.amount || addForm.category) },
                { label: "Schedule", filled: !!(addForm.intervalUnit || addForm.nextDue) },
                { label: "Payment", filled: !!(addForm.chargedTo || addForm.chargedToId || addForm.source) },
              ];
              return (
                <div
                  style={{
                    display: "flex",
                    borderRadius: T.radius.md,
                    background: `${T.bg.elevated}`,
                    border: `1px solid ${T.border.default}`,
                    padding: 2,
                    position: "relative",
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      top: 2,
                      left: `calc(${addStep * 33.33}% + 2px)`,
                      width: "calc(33.33% - 4px)",
                      height: "calc(100% - 4px)",
                      borderRadius: T.radius.sm,
                      background: T.accent.primaryDim,
                      transition: "left 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
                      zIndex: 0,
                    }}
                  />
                  {tabs.map((tab, idx) => (
                    <button
                      type="button"
                      key={tab.label}
                      onClick={() => {
                        haptic.selection();
                        setAddStep(idx);
                      }}
                      style={{
                        flex: 1,
                        padding: "7px 0",
                        border: "none",
                        background: "transparent",
                        color: addStep === idx ? T.accent.primary : T.text.dim,
                        fontSize: 10,
                        fontWeight: addStep === idx ? 800 : 600,
                        cursor: "pointer",
                        fontFamily: T.font.mono,
                        position: "relative",
                        zIndex: 1,
                        transition: "color 0.2s",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 4,
                      }}
                    >
                      {tab.filled && addStep !== idx && <CheckCircle2 size={9} style={{ opacity: 0.6 }} />}
                      {tab.label}
                    </button>
                  ))}
                </div>
              );
            })()}

            {addStep === 0 && (
              <RenewalDetailsFields
                value={addForm}
                onChange={(patch) => setAddForm((currentValue) => ({ ...currentValue, ...patch }))}
                formInputStyle={formInputStyle}
                categorySelectOptions={categorySelectOptions}
              />
            )}
            {addStep === 1 && (
              <RenewalScheduleFields
                value={addForm}
                onChange={(patch) => setAddForm((currentValue) => ({ ...currentValue, ...patch }))}
                formInputStyle={formInputStyle}
              />
            )}
            {addStep === 2 && (
              <RenewalPaymentFields
                value={addForm}
                onChange={(patch) => setAddForm((currentValue) => ({ ...currentValue, ...patch }))}
                cards={cards || []}
                bankAccounts={bankAccounts || []}
                formInputStyle={formInputStyle}
              />
            )}

            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              {addStep > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    haptic.selection();
                    setAddStep((currentValue) => currentValue - 1);
                  }}
                  aria-label="Previous page"
                  className="btn-secondary"
                  style={{
                    flex: 0.6,
                    padding: 12,
                    fontSize: 11,
                  }}
                >
                  ← Back
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (addStep < 2) {
                    haptic.selection();
                    setAddStep((currentValue) => currentValue + 1);
                    return;
                  }
                  addItem();
                }}
                disabled={addStep === 2 && (!addForm.name.trim() || !addForm.amount)}
                className="hover-lift"
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: T.radius.sm,
                  border: "none",
                  background:
                    addStep < 2 || (addForm.name.trim() && addForm.amount)
                      ? `linear-gradient(135deg,${T.accent.primary},#6C60FF)`
                      : T.bg.card,
                  color:
                    addStep < 2 || (addForm.name.trim() && addForm.amount)
                      ? T.bg.base
                      : T.text.muted,
                  fontSize: 11,
                  fontWeight: 800,
                  cursor:
                    addStep < 2 || (addForm.name.trim() && addForm.amount)
                      ? "pointer"
                      : "not-allowed",
                }}
              >
                {addStep < 2 ? "Next →" : "Add Expense"}
              </button>
            </div>
          </div>
        )}

        {/* Categories */}
        {grouped.length === 0 ? (
          <EmptyState
            icon={AlertTriangle}
            title={inactiveItemCount > 0 && !showInactive ? "No Active Renewals" : "Track Every Dollar"}
            message={
              inactiveItemCount > 0 && !showInactive
                ? "All tracked renewals are inactive or archived right now. Show inactive items to review the history."
                : "Add your recurring bills and subscriptions to see a clear monthly forecast across all accounts."
            }
          />
        ) : (
          grouped.map((cat) => (
            <div
              key={cat.id}
              style={{ marginBottom: 16, padding: 0, overflow: "hidden", background: "transparent" }}
            >
              <div
                style={{
                  padding: "10px 14px 6px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    color: cat.color,
                    textTransform: "uppercase",
                    letterSpacing: "0.1em",
                  }}
                >
                  {cat.label}
                </span>
                <Mono size={9} color={T.text.dim}>
                  {cat.items.length}
                </Mono>
              </div>
              <div style={{ background: T.bg.card, borderRadius: T.radius.lg, overflow: "hidden", borderLeft: `3px solid ${cat.color}30` }}>
                {cat.items.map((item, i) => {
                  const renewalIndex = item.originalIndex;
                  const isUserRenewal = renewalIndex != null && renewalIndex >= 0;
                  const itemKey = item.linkedCardId
                    ? `card-af-${item.linkedCardId}`
                    : `${item.name || "item"}-${item.nextDue || ""}-${item.amount || 0}-${i}`;

                  const cancelUrl = item.isCancelled || item.isExpired ? null : getCancelUrl(item.name);
                  const negotiableMerchant = item.isCancelled || item.isExpired || item.isCardAF ? null : getNegotiableMerchant(item.name);
                  const primaryAction = buildRenewalPrimaryActionPlan({
                    itemName: item.name,
                    amount: item.amount,
                    cancelUrl,
                    negotiableMerchant,
                    isCancelled: Boolean(item.isCancelled),
                    isExpired: Boolean(item.isExpired),
                    isCardAnnualFee: Boolean(item.isCardAF),
                  });
                  const subscriptionActionLocked = Boolean(primaryAction && shouldShowGating() && !proEnabled);
                  const itemPaymentState = resolveRenewalPaymentState(item, cards || [], bankAccounts || []);
                  const itemPaymentValue = getRenewalPaymentOptionValue(itemPaymentState);
                  const itemPaymentOption = paymentOptions.find((option) => option.value === itemPaymentValue) || null;
                  const itemPaymentDisplayLabel = itemPaymentOption?.label || "";
                  const compactPaymentDisplayLabel = cleanRenewalPaymentLabel(itemPaymentDisplayLabel);
                  const selectedPaymentValue = itemPaymentOption ? itemPaymentValue : "";
                  const canQuickChangePayment =
                    isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired && paymentOptions.length > 0;
                  const billRewardRecommendation = !item.isCardAF && !item.isCancelled && !item.isExpired && (cards || []).length > 0
                    ? buildBillRewardRecommendation({
                        bill: {
                          name: item.name,
                          amount: item.amount,
                          category: item.category || null,
                          chargedTo: item.chargedTo || null,
                          chargedToId: item.chargedToId || null,
                          nextDue: item.nextDue || null,
                        },
                        cards: cards || [],
                        customValuations,
                        activeOffers: rewardDecisionContext.activeOffers,
                        signupBonusProgress: rewardDecisionContext.signupBonusProgress,
                      })
                    : null;
                  const showSubscriptionAction = Boolean(primaryAction?.kind === "cancel-flow" && cancelUrl);
                  const showBestCardAction = Boolean(
                    showBestCardChip &&
                    billRewardRecommendation?.bestCard &&
                    billRewardRecommendation.action !== "keep"
                  );
                  const compactSubscriptionActionLabel = getCompactRenewalActionLabel(primaryAction?.label);
                  const isBestCardActionable = billRewardRecommendation?.action === "move" || billRewardRecommendation?.action === "choose";
                  const hasLowerSmartAction = showBestCardAction;
                  const inlineManageActionStyle: CSSProperties = {
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    height: 18,
                    minHeight: 18,
                    maxHeight: 18,
                    padding: "0 7px",
                    borderRadius: 999,
                    border: `1px solid ${T.status.red}28`,
                    background: `${T.status.red}0B`,
                    color: T.status.red,
                    fontSize: 8.5,
                    fontWeight: 850,
                    lineHeight: 1,
                    letterSpacing: "0.02em",
                    textDecoration: "none",
                    whiteSpace: "nowrap",
                    cursor: "pointer",
                    boxSizing: "border-box",
                    appearance: "none",
                    WebkitAppearance: "none",
                    margin: 0,
                  };

                  return (
                    <div
                      key={itemKey}
                      style={{
                        borderTop: i === 0 ? "none" : `1px solid ${T.border.subtle}`,
                        borderBottom: i === cat.items.length - 1 ? "none" : `1px solid rgba(255,255,255,0.018)`,
                        padding: hasLowerSmartAction ? "15px 14px 17px" : "9px 14px",
                        background:
                          i % 2 === 0
                            ? "linear-gradient(90deg, rgba(255,255,255,0.018), transparent 70%)"
                            : `${T.bg.elevated}24`,
                        animation: `fadeInUp .25s ease-out ${Math.min(i * 0.03, 0.3)}s both`,
                      }}
                    >
                      {editing === renewalIndex ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {/* ── iOS Segmented Control ── */}
                          {(() => {
                            const tabs = [
                              { label: "Details", filled: !!(editVal.name || editVal.amount || editVal.category) },
                              { label: "Schedule", filled: !!(editVal.intervalUnit || editVal.nextDue) },
                              { label: "Payment", filled: !!(editVal.chargedTo || editVal.chargedToId) },
                            ];
                            return (
                              <div
                                style={{
                                  display: "flex",
                                  borderRadius: T.radius.md,
                                  background: `${T.bg.elevated}`,
                                  border: `1px solid ${T.border.default}`,
                                  padding: 2,
                                  position: "relative",
                                }}
                              >
                                {/* Sliding pill */}
                                <div
                                  style={{
                                    position: "absolute",
                                    top: 2,
                                    left: `calc(${editStep * 33.33}% + 2px)`,
                                    width: "calc(33.33% - 4px)",
                                    height: "calc(100% - 4px)",
                                    borderRadius: T.radius.sm,
                                    background: T.accent.primaryDim,
                                    transition: "left 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
                                    zIndex: 0,
                                  }}
                                />
                                {tabs.map((tab, idx) => (
                                  <button type="button"
                                    key={idx}
                                    onClick={() => {
                                      if (typeof haptic !== "undefined") haptic.selection();
                                      setEditStep(idx);
                                    }}
                                    style={{
                                      flex: 1,
                                      padding: "7px 0",
                                      border: "none",
                                      background: "transparent",
                                      color: editStep === idx ? T.accent.primary : T.text.dim,
                                      fontSize: 10,
                                      fontWeight: editStep === idx ? 800 : 600,
                                      cursor: "pointer",
                                      fontFamily: T.font.mono,
                                      position: "relative",
                                      zIndex: 1,
                                      transition: "color 0.2s",
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      gap: 4,
                                    }}
                                  >
                                    {tab.filled && editStep !== idx && <CheckCircle2 size={9} style={{ opacity: 0.6 }} />}
                                    {tab.label}
                                  </button>
                                ))}
                              </div>
                            );
                          })()}

                          {/* ── Page 0: Details ── */}
                          {editStep === 0 && (
                            <RenewalDetailsFields
                              value={editVal}
                              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
                              formInputStyle={formInputStyle}
                              categorySelectOptions={categorySelectOptions}
                            />
                          )}

                          {/* ── Page 1: Schedule ── */}
                          {editStep === 1 && (
                            <RenewalScheduleFields
                              value={editVal}
                              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
                              formInputStyle={formInputStyle}
                            />
                          )}

                          {/* ── Page 2: Payment ── */}
                          {editStep === 2 && (
                            <RenewalPaymentFields
                              value={editVal}
                              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
                              cards={cards || []}
                              bankAccounts={bankAccounts || []}
                              formInputStyle={formInputStyle}
                            />
                          )}

                          {/* ── Actions — always visible ── */}
                          <div style={{ display: "flex", gap: 8, marginTop: 2 }}>
                            {editStep > 0 && (
                              <button type="button"
                                onClick={() => {
                                  if (typeof haptic !== "undefined") haptic.selection();
                                  setEditStep(s => s - 1);
                                }}
                                aria-label="Previous page"
                                className="btn-secondary"
                                style={{
                                  flex: 0.6,
                                  padding: 10,
                                  fontSize: 11,
                                }}
                              >
                                ← Back
                              </button>
                            )}
                            <button type="button"
                              onClick={() => {
                                saveEdit(renewalIndex, item.name);
                                setEditStep(0);
                              }}
                              className="hover-lift"
                              style={{
                                flex: 1,
                                padding: 10,
                                borderRadius: T.radius.sm,
                                border: "none",
                                background: T.accent.primaryDim,
                                color: T.accent.primary,
                                fontSize: 11,
                                fontWeight: 800,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 6,
                              }}
                            >
                              <Check size={12} />
                              Save
                            </button>
                            {editStep < 2 && (
                              <button type="button"
                                onClick={() => {
                                  if (typeof haptic !== "undefined") haptic.selection();
                                  setEditStep(s => s + 1);
                                }}
                                aria-label="Next page"
                                className="btn-secondary"
                                style={{
                                  flex: 0.6,
                                  padding: 10,
                                  fontSize: 11,
                                }}
                              >
                                Next →
                              </button>
                            )}
                            <button type="button"
                              onClick={() => {
                                setEditing(null);
                                setEditStep(0);
                              }}
                              className="btn-secondary"
                              style={{
                                flex: 0.5,
                                padding: 10,
                                fontSize: 11,
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: hasLowerSmartAction ? "flex-start" : "center",
                          minHeight: 0,
                          padding: hasLowerSmartAction ? "4px 0" : "2px 0",
                        }}>
                          <div
                            style={{
                              flex: 1,
                              minWidth: 0,
                              paddingRight: 10,
                              display: "flex",
                              flexDirection: "column",
                              justifyContent: "center",
                              transform: hasLowerSmartAction ? "none" : "translateY(1px)",
                            }}
                          >
                            {/* Top Row: Title, Cadence & Badges */}
                            <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 5, flexWrap: "wrap", minWidth: 0 }}>
                              <span
                                style={{
                                  fontSize: 13.5,
                                  fontWeight: 700,
                                  color: item.isCancelled || item.isExpired ? T.text.muted : T.text.primary,
                                  textDecoration: item.isCancelled ? "line-through" : "none",
                                  minWidth: 0,
                                  maxWidth: "100%",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {item.name}
                              </span>
                              <Mono
                                size={9.5}
                                color={T.text.dim}
                                style={{
                                  flexShrink: 0,
                                  lineHeight: 1,
                                  whiteSpace: "nowrap",
                                  transform: "translateY(-1px)",
                                }}
                              >
                                {getCompactRenewalCadence(item)}
                              </Mono>
                              {showSubscriptionAction && primaryAction?.kind === "cancel-flow" && cancelUrl ? (
                                <>
                                  <div
                                    aria-hidden="true"
                                    style={{
                                      width: 1,
                                      height: 11,
                                      backgroundColor: T.text.dim,
                                      opacity: 0.32,
                                      flexShrink: 0,
                                    }}
                                  />
                                  {subscriptionActionLocked ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        haptic.selection();
                                        setShowPaywall(true);
                                      }}
                                      className="hover-btn"
                                      style={inlineManageActionStyle}
                                      aria-label={primaryAction.label}
                                      title={primaryAction.label}
                                    >
                                      <ExternalLink size={9.5} style={{ flexShrink: 0, display: "block" }} />
                                      {compactSubscriptionActionLabel}
                                    </button>
                                  ) : (
                                    <a
                                      href={cancelUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="hover-btn"
                                      style={inlineManageActionStyle}
                                      aria-label={primaryAction.label}
                                      title={primaryAction.label}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <ExternalLink size={9.5} style={{ flexShrink: 0, display: "block" }} />
                                      {compactSubscriptionActionLabel}
                                    </a>
                                  )}
                                </>
                              ) : null}
                              {item.isCardAF && <Badge variant="gold" style={{ fontSize: 8, padding: "1px 5px" }}>AUTO</Badge>}
                              {item.isWaived && <Badge variant="outline" style={{ fontSize: 8, padding: "1px 5px", color: T.status.green, borderColor: `${T.status.green}40` }}>WAIVED</Badge>}
                              {item.isCancelled && <Badge variant="outline" style={{ fontSize: 8, padding: "1px 5px", color: T.text.muted, borderColor: T.border.default }}>CANCELLED</Badge>}
                              {item.isExpired && <Badge variant="outline" style={{ fontSize: 8, padding: "1px 5px", color: T.text.muted, borderColor: T.border.default }}>EXPIRED</Badge>}
                            </div>

                            {/* Metadata Container */}
                            <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, width: "100%" }}>
                              <div
                                style={{
                                  display: "grid",
                                  gridTemplateColumns: "auto 1px minmax(0, 1fr)",
                                  alignItems: "center",
                                  columnGap: 8,
                                  width: "100%",
                                  maxWidth: 318,
                                  minHeight: 22,
                                }}
                              >
                                <div
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 4,
                                    minWidth: 0,
                                    maxWidth: 86,
                                  }}
                                >
                                  <Calendar size={10.5} color={T.text.dim} style={{ flexShrink: 0 }} />
                                  <span
                                    style={{
                                      fontSize: 9.5,
                                      fontWeight: 850,
                                      color: T.text.secondary,
                                      textTransform: "uppercase",
                                      letterSpacing: "0.04em",
                                      whiteSpace: "nowrap",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                    }}
                                  >
                                    {item.nextDue ? formatRenewalDueDate(item.nextDue) : "No date"}
                                  </span>
                                </div>
                                <div
                                  aria-hidden="true"
                                  style={{
                                    width: 1,
                                    height: 12,
                                    backgroundColor: T.text.dim,
                                    opacity: 0.35,
                                  }}
                                />
                                <div style={{ minWidth: 0, display: "flex", alignItems: "center" }}>
                                  {canQuickChangePayment ? (
                                    <div
                                      style={{
                                        position: "relative",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        width: "100%",
                                        maxWidth: 182,
                                        height: 22,
                                        minHeight: 22,
                                        verticalAlign: "middle",
                                      }}
                                    >
                                      <div
                                        aria-hidden="true"
                                        style={{
                                          display: "inline-flex",
                                          alignItems: "center",
                                          justifyContent: "flex-start",
                                          gap: 4,
                                          width: "100%",
                                          height: 22,
                                          minHeight: 22,
                                          borderRadius: 999,
                                          border: `1px solid ${T.border.subtle}`,
                                          background: "linear-gradient(180deg, rgba(255,255,255,0.035), rgba(255,255,255,0.012))",
                                          color: T.text.secondary,
                                          padding: "0 20px 0 7px",
                                          boxSizing: "border-box",
                                          overflow: "hidden",
                                          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
                                        }}
                                      >
                                        <CreditCard size={9.5} color={T.accent.primary} style={{ flexShrink: 0, display: "block" }} />
                                        <span
                                          style={{
                                            minWidth: 0,
                                            overflow: "hidden",
                                            textOverflow: "ellipsis",
                                            whiteSpace: "nowrap",
                                            fontSize: 8.75,
                                            fontWeight: 800,
                                            lineHeight: 1,
                                            letterSpacing: 0,
                                          }}
                                        >
                                          {compactPaymentDisplayLabel || "Set Account"}
                                        </span>
                                      </div>
                                      <select
                                        aria-label={`Payment method for ${item.name}`}
                                        value={selectedPaymentValue}
                                        onClick={(event) => event.stopPropagation()}
                                        onChange={(event) => {
                                          event.stopPropagation();
                                          updatePaymentMethod(renewalIndex, event.target.value);
                                        }}
                                        style={{
                                          position: "absolute",
                                          inset: 0,
                                          width: "100%",
                                          height: 22,
                                          minHeight: 22,
                                          border: "none",
                                          background: "transparent",
                                          color: "transparent",
                                          fontSize: 16,
                                          padding: 0,
                                          opacity: 0,
                                          outline: "none",
                                          appearance: "none",
                                          WebkitAppearance: "none",
                                          cursor: "pointer",
                                        }}
                                      >
                                        {!selectedPaymentValue && <option value="">Set Account</option>}
                                        {paymentOptionGroups.map((group) => (
                                          <optgroup key={group.label} label={group.label}>
                                            {group.options.map((option) => (
                                              <option key={option.value} value={option.value}>
                                                {option.label}
                                              </option>
                                            ))}
                                          </optgroup>
                                        ))}
                                      </select>
                                      <ChevronDown
                                        size={9}
                                        color={T.text.dim}
                                        style={{
                                          position: "absolute",
                                          right: 6,
                                          top: "50%",
                                          transform: "translateY(-50%)",
                                          pointerEvents: "none",
                                          display: "block",
                                        }}
                                      />
                                    </div>
                                  ) : itemPaymentDisplayLabel ? (
                                    <div style={{ display: "flex", alignItems: "center", gap: 4, maxWidth: "100%", minWidth: 0 }}>
                                      <CreditCard size={11} color={T.accent.primary} style={{ flexShrink: 0 }} />
                                      <span style={{ fontSize: 11, color: T.text.secondary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                        {compactPaymentDisplayLabel}
                                      </span>
                                    </div>
                                  ) : (
                                    <span style={{ fontSize: 10, color: T.text.muted, fontWeight: 700 }}>No payment method</span>
                                  )}
                                </div>
                              </div>

                              {/* Notes / Source — single-line truncated */}
                              {item.source && (
                                <div style={{ display: "flex", alignItems: "center", gap: 4, width: "100%", marginTop: 2 }}>
                                  <span style={{ fontSize: 11, color: T.text.muted, fontStyle: "italic", lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                    {item.source}
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* Smart actions — compact, stacked row recommendations */}
                            {!item.isCardAF && !item.archivedAt && hasLowerSmartAction && (
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: 6,
                                  marginTop: 7,
                                  width: "100%",
                                  maxWidth: 430,
                                  minWidth: 0,
                                  flexWrap: "nowrap",
                                }}
                              >
                                {showBestCardAction && billRewardRecommendation?.bestCard && (
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 7,
                                      flex: "1 1 auto",
                                      minHeight: 32,
                                      height: 32,
                                      minWidth: 0,
                                      width: "100%",
                                      maxWidth: 430,
                                      boxSizing: "border-box",
                                      padding: "0 10px",
                                      borderRadius: 10,
                                      color: isBestCardActionable ? T.status.green : T.text.secondary,
                                      background:
                                        isBestCardActionable
                                          ? `${T.status.green}0D`
                                          : `${T.bg.surface}88`,
                                      border: `1px solid ${
                                        isBestCardActionable
                                          ? `${T.status.green}24`
                                          : T.border.subtle
                                      }`,
                                      boxShadow: "inset 0 1px 0 rgba(255,255,255,0.035)",
                                      cursor: "default",
                                    }}
                                    title={billRewardRecommendation.detail}
                                    aria-label={`Best Card: ${billRewardRecommendation.bestCard.name}`}
                                  >
                                    <CreditCard size={12} style={{ flexShrink: 0, display: "block" }} />
                                    <span
                                      style={{
                                        flexShrink: 0,
                                        display: "inline-flex",
                                        alignItems: "center",
                                        fontSize: 11,
                                        fontWeight: 850,
                                        letterSpacing: 0,
                                        color: isBestCardActionable ? T.status.green : T.text.dim,
                                        lineHeight: "32px",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      Best Card:
                                    </span>
                                    <span
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        color: isBestCardActionable ? T.status.green : T.text.secondary,
                                        fontSize: 11,
                                        fontWeight: 800,
                                        lineHeight: "32px",
                                        minWidth: 0,
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {billRewardRecommendation.bestCard.name}
                                    </span>
                                    {billRewardRecommendation.valueEstimate > 0 ? (
                                      <span
                                        style={{
                                          marginLeft: "auto",
                                          flexShrink: 0,
                                          display: "inline-flex",
                                          alignItems: "center",
                                          color: T.status.green,
                                          fontSize: 10.5,
                                          fontWeight: 850,
                                          lineHeight: "32px",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        +${billRewardRecommendation.valueEstimate.toFixed(2)}
                                      </span>
                                    ) : null}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Right Column: Amount & Actions */}
                          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0, gap: hasLowerSmartAction ? 6 : 4 }}>
                            <span style={{
                              fontSize: 14,
                              fontWeight: 800,
                              color: item.isCancelled || item.isExpired ? T.text.muted : T.text.primary,
                              fontFamily: T.font.mono,
                              letterSpacing: "-0.02em",
                            }}>
                              ${(item.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>

                            {!item.isCardAF && isUserRenewal && editing !== renewalIndex && (
                              <div style={{ display: "flex", gap: 5 }}>
                                <button type="button"
                                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); startEdit(item, renewalIndex); }}
                                  className="hover-btn"
                                  style={{
                                    width: hasLowerSmartAction ? 26 : 24,
                                    height: hasLowerSmartAction ? 26 : 24,
                                    borderRadius: T.radius.sm,
                                    background: T.bg.base, color: T.text.secondary, border: `1px solid ${T.border.subtle}`,
                                    display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: 12,
                                  }}
                                >
                                  <UiGlyph glyph="✎" size={hasLowerSmartAction ? 12 : 11} color={T.text.secondary} />
                                </button>
                                <button type="button"
                                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); void removeItem(item, renewalIndex); }}
                                  className="hover-btn"
                                  style={{
                                    width: hasLowerSmartAction ? 26 : 24,
                                    height: hasLowerSmartAction ? 26 : 24,
                                    borderRadius: T.radius.sm,
                                    border: "none",
                                    background: T.status.redDim, color: T.status.red,
                                    display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer",
                                  }}
                                >
                                  <X size={hasLowerSmartAction ? 12 : 11} />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}

        {/* Show/Hide Inactive Button below the entire list if there are inactive items */}
        {inactiveItemCount > 0 && (
          <div style={{ display: "flex", justifyContent: "center", marginTop: 24, marginBottom: 40 }}>
            <button type="button"
              onClick={() => setShowInactive(prev => !prev)}
              className="hover-btn"
              style={{
                background: "transparent",
                border: "none",
                color: T.text.dim,
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                padding: "8px 16px",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              {showInactive
                ? "Hide Inactive Items"
                : `Show ${inactiveItemCount} Inactive Item${inactiveItemCount === 1 ? "" : "s"}`}
            </button>
          </div>
        )}

        </div>
      </div>

      {negotiateSheetOverlay}
    </>
  );
});
