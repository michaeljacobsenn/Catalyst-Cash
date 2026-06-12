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

import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import { EmptyState as UIEmptyState, Mono as UIMono } from "../components.js";
import { Button } from "../components/Button.js";
import EmptyStateTopAnchor, { EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateDemoAction, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
import { SignalCard, type SignalCardProps, type SignalSeverity } from "../components/SignalCard.js";
import { StatusPanel, type StatusPanelAction } from "../components/StatusPanel.js";
import { SubscriptionRow } from "../components/SubscriptionRow.js";
import { cleanPaymentMethodLabel } from "../components/PaymentMethodMeta.js";
import SearchableSelect from "../SearchableSelect.js";
import { computeCycleIncome, paychecksPerMonth } from "../budgetEngine.js";
import { buildCardSelectionGroups } from "../cards.js";
import { formatInterval, T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { haptic } from "../haptics.js";
import { usePrivacyMode } from "../privacyDisplay.js";
import { trackSavingsOutcomeRecorded } from "../funnelAnalytics.js";
import {
  Bot,
  Check,
  CheckCircle2,
  Plus,
  ReceiptText,
  RefreshCw,
  X,
  Zap,
} from "../icons";
import { getNegotiableMerchant } from "../negotiation.js";
import {
  getBankAccountLabel,
  getRenewalPaymentOptionValue,
  resolveRenewalPaymentState,
} from "../renewalPaymentSources.js";
import { shouldShowGating } from "../subscription.js";
import { Badge as UIBadge, Card as UICard } from "../ui.js";
import { useSubscriptions } from "../useSubscriptions.js";
import { fmt } from "../utils.js";
import { clearDeletedRenewal,recordDeletedRenewal } from "../renewalTombstones.js";
import {
  loadSubscriptionSavingsOutcomes,
  recordSubscriptionSavingsOutcome,
  type SubscriptionSavingsOutcome,
} from "../subscriptionSavingsOutcomes.js";
import { buildBillRewardRecommendation } from "../rewardsBillsIntelligence.js";
import { loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../rewardsRuntime.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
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
  buildRenewalStackGroups,
  calculateMonthlyRenewalTotal,
  countActiveRenewalItems,
  countInactiveRenewalItems,
  createEmptyRenewalFormState,
  isInactiveRenewal,
  isSkippedRenewal,
  RENEWAL_CATEGORY_OPTIONS,
  assignRenewalToCustomStack,
  assignRenewalToStack,
  ungroupRenewalFromStack,
  type GroupedRenewalItem,
  type RenewalDraftState,
  type SortMode,
} from "./renewals/model";
import SavingsSection from "./renewals/SavingsSection";
import {
  amountToCents,
  annualizeRenewalCents,
  detectRenewalSavingsOpportunities,
  type RenewalSavingsOpportunity,
} from "./renewals/savingsModel";
import { buildSkippedRenewal, buildSkippedRenewalFromVisibleDue } from "../renewalSchedule";
import {
  RenewalDetailsFields,
  RenewalPaymentFields,
  RenewalScheduleFields,
} from "./renewals/editorSections";

const LazyProPaywall = React.lazy(() => import("./ProPaywall.js"));

const RENEWAL_SORT_OPTIONS: Array<{ mode: SortMode; label: string }> = [
  { mode: "date", label: "Next Due" },
  { mode: "type", label: "Type" },
  { mode: "amount", label: "Amount" },
  { mode: "name", label: "A-Z" },
];

function getRenewalSortLabel(sortBy: SortMode): string {
  return RENEWAL_SORT_OPTIONS.find((option) => option.mode === sortBy)?.label || "Next Due";
}

function getNextRenewalSortMode(sortBy: SortMode): SortMode {
  const currentIndex = RENEWAL_SORT_OPTIONS.findIndex((option) => option.mode === sortBy);
  return RENEWAL_SORT_OPTIONS[(currentIndex + 1) % RENEWAL_SORT_OPTIONS.length]?.mode || "date";
}

interface RenewalsTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  onDemoAudit?: () => void;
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

interface StackAssignmentState {
  renewalIndex: number;
  itemName: string;
  currentValue: string;
  stagedValue: string;
}

interface NewStackState {
  renewalIndex: number;
  name: string;
  color: string;
}

interface AddToStackTarget {
  id: string;
  parentName: string;
  parentType?: "billing" | "custom";
  parentMerchant: string;
  parentColor?: string | undefined;
  parentIcon?: string | undefined;
  createdAt?: string | undefined;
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
  dismissalKey?: string;
}

interface PaymentOption {
  value: string;
  label: string;
}

interface PaymentOptionGroup {
  label: string;
  options: PaymentOption[];
}

interface MissedRewardDetail {
  id?: string | null;
  date?: string | null;
  merchantName?: string | null;
  optimalCard?: string | null;
  delta?: number | null;
  reasoning?: string | null;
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
  icon?: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number; style?: CSSProperties }>;
  title?: ReactNode;
  message?: ReactNode;
  description?: string;
  variant?: "firstUse" | "noResults" | "completedTask" | "error";
  glowTone?: "green" | "purple";
  iconFrame?: boolean;
  iconSize?: number;
  topPadding?: number;
  action?: ReactNode;
  primaryAction?: { label: string; onClick: () => void };
  secondaryAction?: { label: string; onClick: () => void };
  teachingHint?: ReactNode;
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

function formatShortRenewalDate(dateValue?: string) {
  if (!dateValue) return "";
  const parsed = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateValue;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatLongRenewalDate(dateValue?: string) {
  if (!dateValue) return "";
  const parsed = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return formatRenewalDueDate(dateValue);
  return parsed.toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

function getCompactRenewalCadence(item: GroupedRenewalItem) {
  return item.cadence || formatInterval(item.interval, item.intervalUnit);
}

function cleanRenewalPaymentLabel(label?: string | null) {
  return cleanPaymentMethodLabel(label);
}

function getVisibleStackName(merchantName?: string | null, stackName?: string | null) {
  const display = String(stackName || "").trim();
  if (!display) return null;
  const merchantKey = normalizeMerchantName(String(merchantName || ""), { merchantName: String(merchantName || "") });
  const stackKey = normalizeMerchantName(display, { merchantName: display });
  return merchantKey && stackKey && merchantKey === stackKey ? null : display;
}

function getStackChildrenSummary(children: GroupedRenewalItem[] = []) {
  const names = children
    .map((child) => String(child.name || "").trim())
    .filter(Boolean)
    .slice(0, 3);
  if (names.length === 0) return "No active subscriptions";
  const suffix = children.length > names.length ? ` +${children.length - names.length} more` : "";
  return `${names.join(", ")}${suffix}`;
}

function getStackScheduleSummary(children: GroupedRenewalItem[] = []) {
  const upcoming = children
    .filter((child) => child.nextDue)
    .map((child) => ({ child, time: new Date(String(child.nextDue)).getTime() }))
    .filter((entry) => Number.isFinite(entry.time))
    .sort((left, right) => left.time - right.time)[0];
  if (!upcoming) return getStackChildrenSummary(children);
  return `Next: ${upcoming.child.name} · ${formatShortRenewalDate(String(upcoming.child.nextDue))}`;
}

function getRenewalRecommendationReasoning(
  recommendation: ReturnType<typeof buildBillRewardRecommendation> | null
) {
  if (!recommendation?.bestCard) return "";
  if (recommendation.action === "keep") return "";
  if (recommendation.action === "move" && Number(recommendation.valueEstimate || 0) <= 0) return "";
  return recommendation.detail || "";
}

function reasoningMentionsCard(reasoning: string, cardName?: string | null) {
  const normalizedReasoning = reasoning.toLowerCase();
  const normalizedCardName = String(cardName || "").trim().toLowerCase();
  if (!normalizedReasoning || !normalizedCardName) return false;
  if (normalizedReasoning.includes(normalizedCardName)) return true;
  return normalizedCardName
    .split(/\s+/)
    .filter((word) => word.length >= 4)
    .some((word) => normalizedReasoning.includes(word));
}

function getRecommendationTone(recommendation: ReturnType<typeof buildBillRewardRecommendation> | null): "success" | "neutral" {
  return recommendation?.action === "move" || recommendation?.action === "choose" ? "success" : "neutral";
}

function getVisibleRenewalRecommendation({
  recommendation,
  showBestCards,
}: {
  recommendation: ReturnType<typeof buildBillRewardRecommendation> | null;
  showBestCards: boolean;
}) {
  if (!showBestCards) return null;
  const reasoning = getRenewalRecommendationReasoning(recommendation);
  if (!reasoning) return null;
  const bestCardName = recommendation?.bestCard?.name || "";
  const bestCardCallout = bestCardName && !reasoningMentionsCard(reasoning, bestCardName)
    ? `Best card: ${bestCardName}`
    : "";
  return {
    reasoning,
    tone: getRecommendationTone(recommendation),
    bestCardCallout,
  };
}

function getRenewalExpansionKey(item: Pick<GroupedRenewalItem, "name" | "nextDue" | "amount">) {
  return `${item.name || "item"}-${item.nextDue || ""}-${item.amount || 0}`;
}

function daysUntil(dateValue?: string | null) {
  if (!dateValue) return null;
  const due = new Date(dateValue);
  if (Number.isNaN(due.getTime())) return null;
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  return Math.round((dueStart - start) / 86400000);
}

interface AuditSavingsSignal {
  id?: string;
  providerName?: string;
  canonicalMerchantKey?: string;
  confidence?: "high" | "medium" | "low" | string;
  detectedAt?: string;
  currentAmount?: number;
  previousMedianAmount?: number;
  pctIncrease?: number;
  conversionDate?: string;
  trialAmount?: number;
  paidAmount?: number;
  daysSinceConversion?: number;
  lookbackDays?: number;
  lastActivityDate?: string | null;
  lastChargeDate?: string | null;
  nextActiveRenewalDate?: string;
  originalRenewalDate?: string;
  bundleName?: string;
  serviceCount?: number;
  currentMonthlyAmount?: number;
  bundleMonthlyAmount?: number;
  savingsMonthlyAmount?: number;
}

interface AuditSavingsSectionLike {
  signals?: {
    priceHikes?: AuditSavingsSignal[];
    zombieCandidates?: AuditSavingsSignal[];
    trialConversions?: AuditSavingsSignal[];
    skippedRenewals?: AuditSavingsSignal[];
  };
}

interface RowSignal {
  kind: "priceHike" | "zombie" | "trialConversion" | "skipped";
  severity: SignalSeverity;
  title: string;
  description: string;
  detectedAt?: string;
}

function getAuditSavingsSection(currentAudit: unknown): AuditSavingsSectionLike | null {
  const audit = currentAudit as any;
  const candidates = [
    audit?.parsed?.structured?.auditSavingsSection,
    audit?.parsed?.structured?.audit_savings_section,
    audit?.parsed?.auditSavingsSection,
    audit?.parsed?.compactState?.auditSavingsSection,
    audit?.auditSavingsSection,
  ];
  return candidates.find((candidate) => candidate && typeof candidate === "object" && candidate.signals) || null;
}

function normalizeSignalMerchantKey(value?: string | null) {
  return normalizeMerchantName(String(value || "")).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function signalKey(signal: AuditSavingsSignal) {
  return normalizeSignalMerchantKey(signal.canonicalMerchantKey || signal.providerName || "");
}

function itemSignalKeys(item: Pick<GroupedRenewalItem, "name" | "chargedTo" | "source" | "stackParentMerchant" | "stackParentName">) {
  return [
    item.name,
    item.chargedTo,
    item.source,
    item.stackParentMerchant,
    item.stackParentName,
  ]
    .map((value) => normalizeSignalMerchantKey(value))
    .filter(Boolean);
}

function renewalRewardMerchantKeys(item: Pick<GroupedRenewalItem, "name" | "source" | "stackParentMerchant" | "stackParentName">) {
  return [
    item.name,
    item.source,
    item.stackParentMerchant,
    item.stackParentName,
  ]
    .map((value) => normalizeSignalMerchantKey(value))
    .filter(Boolean);
}

function getMissedRewardMerchantKey(detail: MissedRewardDetail) {
  return normalizeSignalMerchantKey(detail?.merchantName || "");
}

function signalRecencyValue(signal: AuditSavingsSignal) {
  return String(signal.detectedAt || signal.conversionDate || signal.lastChargeDate || signal.originalRenewalDate || "");
}

function formatPercentIncrease(value?: number) {
  const number = Number(value);
  return Number.isFinite(number) ? `${Math.round(number * 1000) / 10}%` : "";
}

function buildSkippedLabel(item: GroupedRenewalItem) {
  const resumeDate = item.nextActiveRenewalDate || item.nextDue;
  return resumeDate ? `Skipped — resumes ${formatRenewalDueDate(resumeDate)}` : "Skipped renewal";
}

export default memo(function RenewalsTab({
  proEnabled = false,
  embedded = false,
  privacyMode: _privacyModeTick = false,
  themeTick = 0,
  onDemoAudit,
}: RenewalsTabProps) {
  const privacyMode = usePrivacyMode();
  void _privacyModeTick;
  void privacyMode;
  const { current } = useAudit();
  const portfolioContext = usePortfolio();
  const { navTo } = useNavigation();
  const { financialConfig } = useSettings();
  const [negotiateSheet, setNegotiateSheet] = useState<NegotiationSheetState | null>(null);
  const [rewardContextTick, setRewardContextTick] = useState(0);
  const [rewardDecisionContext, setRewardDecisionContext] = useState<{
    activeOffers: RewardOffer[];
    signupBonusProgress: SignupBonusProgress[];
    missedRewards: {
      totalMissedValue: number;
      monthlyTotals: Array<{ month: string; missedValue: number }>;
      details: MissedRewardDetail[];
    } | null;
  }>({ activeOffers: [], signupBonusProgress: [], missedRewards: null });
  const [savingsOutcomes, setSavingsOutcomes] = useState<SubscriptionSavingsOutcome[]>([]);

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

  useEffect(() => {
    let cancelled = false;
    if (isDemo) {
      setSavingsOutcomes([]);
      return () => {
        cancelled = true;
      };
    }
    void loadSubscriptionSavingsOutcomes()
      .then((outcomes) => {
        if (!cancelled) setSavingsOutcomes(outcomes);
      })
      .catch(() => {
        if (!cancelled) setSavingsOutcomes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isDemo]);

  const recordSavingsOutcome = useCallback(
    (outcome: Partial<SubscriptionSavingsOutcome>) => {
      if (isDemo) return;
      void recordSubscriptionSavingsOutcome(outcome, { isDemo })
        .then((saved) => {
          if (!saved) return;
          setSavingsOutcomes((currentValue) => [
            ...currentValue.filter((entry) => !(entry.kind === saved.kind && entry.renewalId === saved.renewalId)),
            saved,
          ].sort((left, right) => left.ts - right.ts));
          void trackSavingsOutcomeRecorded({ source: "renewals", outcome: saved.kind });
        })
        .catch(() => {});
    },
    [isDemo]
  );
  const [editing, setEditing] = useState<number | null>(null); // index within user renewals
  const [editVal, setEditVal] = useState<EditRenewalState>(() => createEmptyRenewalFormState());
  const [showAdd, setShowAdd] = useState<boolean>(false);
  const [showPaywall, setShowPaywall] = useState<boolean>(false);
  const [showInactive, setShowInactive] = useState<boolean>(false);
  const [addForm, setAddForm] = useState<AddRenewalState>(() => createEmptyRenewalFormState());
  const [sortBy, setSortBy] = useState<SortMode>("date");
  const [addStep, setAddStep] = useState<number>(0);
  const [editStep, setEditStep] = useState<number>(0);
  const [expandedStacks, setExpandedStacks] = useState<Record<string, boolean>>({});
  const [expandedSignalRows, setExpandedSignalRows] = useState<Record<string, boolean>>({});
  const [dismissedSignalIds, setDismissedSignalIds] = useState<Record<string, boolean>>({});
  const [stackAssignment, setStackAssignment] = useState<StackAssignmentState | null>(null);
  const [newStack, setNewStack] = useState<NewStackState | null>(null);
  const [addToStackTarget, setAddToStackTarget] = useState<AddToStackTarget | null>(null);

  useEffect(() => {
    if (!stackAssignment && !newStack) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setStackAssignment(null);
      setNewStack(null);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [newStack, stackAssignment]);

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
          missedRewards: context.missedRewards,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setRewardDecisionContext({ activeOffers: [], signupBonusProgress: [], missedRewards: null });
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
  const stackGroups = useMemo(() => buildRenewalStackGroups(allItems, sortBy), [allItems, sortBy]);
  const stackedRenewalKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const stack of stackGroups) {
      for (const child of stack.children) {
        keys.add(String(child.originalIndex ?? `${child.name}-${child.nextDue || ""}-${child.amount || 0}`));
      }
    }
    return keys;
  }, [stackGroups]);
  const stackOptions = useMemo(() => {
    const existingCustom = stackGroups
      .filter((stack) => stack.parentType === "custom")
      .map((stack) => ({
        value: stack.id,
        label: `${stack.parentName} · ${getStackScheduleSummary(stack.children)}`,
        group: "Custom stacks",
      }));
    const known = [
      { value: "apple", label: "Apple stack", group: "Billing merchants" },
      { value: "amazon", label: "Amazon stack", group: "Billing merchants" },
      { value: "google", label: "Google stack", group: "Billing merchants" },
      { value: "microsoft", label: "Microsoft stack", group: "Billing merchants" },
    ];
    return [
      { value: "", label: "No stack (standalone)", group: "Assignment" },
      ...known,
      ...existingCustom,
      { value: "__create_stack__", label: "Create new stack...", group: "Custom stacks" },
    ];
  }, [stackGroups]);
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
  const monthlyIncome = useMemo(() => {
    const cycleIncome = computeCycleIncome(financialConfig);
    const frequency = paychecksPerMonth(financialConfig?.payFrequency);
    return cycleIncome > 0 && frequency > 0 ? cycleIncome * frequency : 0;
  }, [financialConfig]);
  const monthlySpendPct = monthlyIncome > 0 ? Math.round((monthlyTotal / monthlyIncome) * 100) : null;
  const auditSavingsSection = useMemo(() => getAuditSavingsSection(current), [current]);
  const subscriptionSignals = useMemo(() => {
    const signals = auditSavingsSection?.signals || {};
    return {
    priceHikes: Array.isArray(signals.priceHikes) ? signals.priceHikes : [],
    zombieCandidates: Array.isArray(signals.zombieCandidates) ? signals.zombieCandidates : [],
    trialConversions: Array.isArray(signals.trialConversions) ? signals.trialConversions : [],
    skippedRenewals: Array.isArray(signals.skippedRenewals) ? signals.skippedRenewals : [],
    bundleOpportunities: Array.isArray((signals as any).bundleOpportunities) ? (signals as any).bundleOpportunities : [],
  };
}, [auditSavingsSection]);
  const rowSignalsByKey = useMemo(() => {
    const map = new Map<string, RowSignal[]>();
    const push = (key: string, signal: RowSignal) => {
      if (!key) return;
      const currentSignals = map.get(key) || [];
      currentSignals.push(signal);
      map.set(key, currentSignals);
    };
    for (const signal of subscriptionSignals.priceHikes) {
      const pct = formatPercentIncrease(signal.pctIncrease);
      const title = pct ? `Price up ${pct}` : "Price increased";
      const description = signal.previousMedianAmount != null
        ? `Was ${fmt(signal.previousMedianAmount)}${signal.currentAmount != null ? `, now ${fmt(signal.currentAmount)}` : ""}`
        : "Review the latest charge.";
      push(signalKey(signal), { kind: "priceHike", severity: "warning", title, description, detectedAt: signalRecencyValue(signal) });
    }
    for (const signal of subscriptionSignals.trialConversions) {
      const days = Number(signal.daysSinceConversion);
      const happened = Number.isFinite(days) && days >= 0;
      push(signalKey(signal), {
        kind: "trialConversion",
        severity: happened ? "critical" : "warning",
        title: happened ? "Trial converted" : "Trial conversion pending",
        description: signal.paidAmount != null ? `${fmt(signal.trialAmount || 0)} trial, now ${fmt(signal.paidAmount)}` : "Review trial billing.",
        detectedAt: signalRecencyValue(signal),
      });
    }
    for (const signal of subscriptionSignals.zombieCandidates.filter((candidate) => candidate.confidence === "high")) {
      push(signalKey(signal), {
        kind: "zombie",
        severity: "info",
        title: "No recent activity",
        description: `No use signal in ${signal.lookbackDays || 90} days`,
        detectedAt: signalRecencyValue(signal),
      });
    }
    return map;
  }, [privacyMode, subscriptionSignals]);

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
  const renderRenewalEditForm = useCallback(
    (renewalIndex: number | null | undefined, fallbackName: string | undefined) => {
      const tabs = [
        { label: "Details", filled: !!(editVal.name || editVal.amount || editVal.category) },
        { label: "Schedule", filled: !!(editVal.intervalUnit || editVal.nextDue) },
        { label: "Payment", filled: !!(editVal.chargedTo || editVal.chargedToId) },
      ];
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div
            style={{
              display: "flex",
              borderRadius: 0,
              background: "transparent",
              border: "none",
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              padding: 0,
              position: "relative",
            }}
          >
            <div
              style={{
                position: "absolute",
                top: 2,
                left: `calc(${editStep * 33.33}% + 2px)`,
                width: "calc(33.33% - 4px)",
                height: "calc(100% - 4px)",
                borderRadius: 0,
                background: T.accent.primaryDim,
                transition: "left 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
                zIndex: 0,
              }}
            />
            {tabs.map((tab, idx) => (
              <button
                type="button"
                key={idx}
                onClick={() => {
                  haptic.selection();
                  setEditStep(idx);
                }}
                style={{
                  flex: 1,
                  padding: "8px 0",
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

          {editStep === 0 && (
            <RenewalDetailsFields
              value={editVal}
              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
              formInputStyle={formInputStyle}
              categorySelectOptions={categorySelectOptions}
            />
          )}
          {editStep === 1 && (
            <RenewalScheduleFields
              value={editVal}
              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
              formInputStyle={formInputStyle}
            />
          )}
          {editStep === 2 && (
            <RenewalPaymentFields
              value={editVal}
              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
              cards={cards || []}
              bankAccounts={bankAccounts || []}
              formInputStyle={formInputStyle}
            />
          )}

          <div style={{ display: "flex", gap: 8, marginTop: 2 }}>
            {editStep > 0 && (
              <button
                type="button"
                onClick={() => {
                  haptic.selection();
                  setEditStep((step) => step - 1);
                }}
                aria-label="Previous page"
                className="btn-secondary"
                style={{ flex: 0.6, padding: 10, fontSize: 11 }}
              >
                ← Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                saveEdit(renewalIndex, fallbackName);
                setEditStep(0);
              }}
              className="hover-lift"
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 0,
                border: "none",
                borderTop: `1px solid ${T.accent.primary}44`,
                borderBottom: `1px solid ${T.accent.primary}44`,
                background: "transparent",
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
              <button
                type="button"
                onClick={() => {
                  haptic.selection();
                  setEditStep((step) => step + 1);
                }}
                aria-label="Next page"
                className="btn-secondary"
                style={{ flex: 0.6, padding: 10, fontSize: 11 }}
              >
                Next →
              </button>
            )}
            {editStep === 0 && (
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setEditStep(0);
                }}
                className="btn-secondary"
                style={{ flex: 0.5, padding: 10, fontSize: 11 }}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      );
    },
    [bankAccounts, cards, categorySelectOptions, editStep, editVal, formInputStyle, saveEdit]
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

  const skipRenewal = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0 || !item.nextDue) return;
      const today = new Date().toISOString().slice(0, 10);
      const skipped = buildSkippedRenewal(item, today);
      const nextDate = skipped.nextActiveRenewalDate || skipped.nextDue || item.nextDue;
      if (!window.confirm(`Skip "${item.name}" on ${formatRenewalDueDate(item.nextDue)}? It resumes on ${formatRenewalDueDate(nextDate)}.`)) return;
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) =>
          idx === renewalIndex ? buildSkippedRenewalFromVisibleDue(renewal, item.nextDue, today) : renewal
        )
      );
      haptic.success();
    },
    [setRenewals]
  );

  const resumeRenewal = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      const nextDue = item.nextActiveRenewalDate || item.originalRenewalDate || item.nextDue || "";
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) => {
          if (idx !== renewalIndex) return renewal;
          const next = { ...renewal, status: "active" as const, isCancelled: false, nextDue };
          delete (next as Partial<Renewal>).skipDate;
          delete (next as Partial<Renewal>).skippedAt;
          delete (next as Partial<Renewal>).originalRenewalDate;
          delete (next as Partial<Renewal>).nextActiveRenewalDate;
          return next;
        })
      );
      haptic.success();
    },
    [setRenewals]
  );

  const cancelRenewal = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      if (!window.confirm(`Mark "${item.name}" cancelled?`)) return;
      const today = new Date().toISOString().slice(0, 10);
      const renewalToCancel = (renewals || [])[renewalIndex] || item;
      void recordDeletedRenewal(renewalToCancel).catch(() => {});
      const beforeCents = annualizeRenewalCents(amountToCents(renewalToCancel.amount), renewalToCancel.interval, renewalToCancel.intervalUnit);
      recordSavingsOutcome({
        kind: "cancelled",
        renewalId: String(renewalToCancel.id || renewalIndex),
        beforeCents,
        afterCents: 0,
        ts: Date.now(),
      });
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) =>
          idx === renewalIndex
            ? { ...renewal, status: "cancelled", isCancelled: true, cancelledAt: today }
            : renewal
        )
      );
      haptic.success();
    },
    [recordSavingsOutcome, renewals, setRenewals]
  );

  const updateStackParent = useCallback(
    (renewalIndex: number | null | undefined, parentMerchant: string) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      const existingCustomStack = stackGroups.find((stack) => stack.id === parentMerchant && stack.parentType === "custom");
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) => {
          if (idx !== renewalIndex) return renewal;
          if (existingCustomStack) {
            return assignRenewalToCustomStack(renewal, {
              id: existingCustomStack.id,
              name: existingCustomStack.parentName,
              createdAt: existingCustomStack.createdAt,
              icon: existingCustomStack.parentIcon,
              color: existingCustomStack.parentColor,
            });
          }
          return parentMerchant ? assignRenewalToStack(renewal, parentMerchant) : ungroupRenewalFromStack(renewal);
        })
      );
      haptic.selection();
    },
    [setRenewals, stackGroups]
  );

  const openStackAssignment = useCallback((item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
    if (renewalIndex == null || renewalIndex < 0) return;
    const currentValue = item.customStackId || item.stackParentMerchant || "";
    setStackAssignment({
      renewalIndex,
      itemName: item.name,
      currentValue,
      stagedValue: currentValue,
    });
  }, []);

  const removeFromStack = useCallback((renewalIndex: number | null | undefined) => {
    if (renewalIndex == null || renewalIndex < 0) return;
    setRenewals((prev) => (prev || []).map((renewal, idx) => (idx === renewalIndex ? ungroupRenewalFromStack(renewal) : renewal)));
    haptic.selection();
  }, [setRenewals]);

  const saveStackAssignment = useCallback(() => {
    if (!stackAssignment) return;
    updateStackParent(stackAssignment.renewalIndex, stackAssignment.stagedValue);
    setStackAssignment(null);
  }, [stackAssignment, updateStackParent]);

  const createCustomStack = useCallback(() => {
    if (!newStack || !newStack.name.trim()) return;
    const normalizedName = newStack.name.trim();
    const id = `custom-stack-${Date.now()}-${normalizeMerchantName(normalizedName).replace(/[^a-z0-9]+/g, "-")}`;
    setRenewals((prev) =>
      (prev || []).map((renewal, idx) =>
        idx === newStack.renewalIndex
          ? assignRenewalToCustomStack(renewal, {
              id,
              name: normalizedName,
              createdAt: new Date().toISOString(),
              icon: "stack",
              color: newStack.color,
            })
          : renewal
      )
    );
    setExpandedStacks((currentValue) => ({ ...currentValue, [id]: true }));
    setNewStack(null);
    setStackAssignment(null);
    haptic.success();
  }, [newStack, setRenewals]);

  const openAddSubscription = useCallback((targetStack?: AddToStackTarget | null) => {
    setEditing(null);
    setAddStep(0);
    setAddToStackTarget(targetStack || null);
    setShowAdd(true);
    haptic.selection();
  }, []);

  const addItem = (): void => {
    if (!addForm.name.trim() || !addForm.amount) return;
    const paymentState = resolveRenewalPaymentState(addForm, cards || [], bankAccounts || []);
    const label = paymentState.chargedTo;
    let newItem = buildNewRenewal({ ...addForm, ...paymentState }, label);
    if (addToStackTarget?.parentType === "custom") {
      newItem = assignRenewalToCustomStack(newItem, {
        id: addToStackTarget.id,
        name: addToStackTarget.parentName,
        createdAt: addToStackTarget.createdAt,
        icon: addToStackTarget.parentIcon,
        color: addToStackTarget.parentColor,
      });
    } else if (addToStackTarget?.parentMerchant) {
      newItem = assignRenewalToStack(newItem, addToStackTarget.parentMerchant);
    }
    void clearDeletedRenewal(newItem);
    setRenewals((prev) => [...(prev || []), newItem]);
    if (addToStackTarget) setExpandedStacks((currentValue) => ({ ...currentValue, [addToStackTarget.id]: true }));
    setAddForm(createEmptyRenewalFormState());
    setAddToStackTarget(null);
    setAddStep(0);
    setShowAdd(false);
  };

  const { detected, dismissSuggestion, refreshSuggestions, loading: subscriptionSuggestionsLoading } = useSubscriptions(renewals, cards, bankAccounts, proEnabled) as {
    detected: SubscriptionSuggestion[];
    dismissSuggestion: (suggestionId: string) => void;
    refreshSuggestions: () => void;
    loading?: boolean;
  };
  const missedRewards = rewardDecisionContext.missedRewards;
  const renewalRewardKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const item of allItems) {
      if (isInactiveRenewal(item)) continue;
      for (const key of renewalRewardMerchantKeys(item)) keys.add(key);
    }
    return keys;
  }, [allItems]);
  const missedRewardsMonth = useMemo(() => {
    const totals = Array.isArray(missedRewards?.monthlyTotals) ? missedRewards.monthlyTotals : [];
    return [...totals]
      .map((total) => String(total?.month || ""))
      .filter((month) => /^\d{4}-\d{2}$/.test(month))
      .sort()
      .at(-1) || null;
  }, [missedRewards]);
  const renewalMissedRewardDetails = useMemo(() => {
    const details = Array.isArray(missedRewards?.details) ? missedRewards.details : [];
    if (!renewalRewardKeys.size) return [];
    return details.filter((detail) => {
      const merchantKey = getMissedRewardMerchantKey(detail);
      if (!merchantKey || !renewalRewardKeys.has(merchantKey)) return false;
      const detailMonth = String(detail?.date || "").slice(0, 7);
      return !missedRewardsMonth || !/^\d{4}-\d{2}$/.test(detailMonth) || detailMonth === missedRewardsMonth;
    });
  }, [missedRewards, missedRewardsMonth, renewalRewardKeys]);
  const missedRewardsMonthlyTotal = useMemo(
    () => renewalMissedRewardDetails.reduce((sum, detail) => sum + Math.max(0, Number(detail?.delta || 0)), 0),
    [renewalMissedRewardDetails]
  );
  const topMissedRewardDetail = useMemo(() => {
    return [...renewalMissedRewardDetails].sort((left, right) => Number(right.delta || 0) - Number(left.delta || 0))[0] || null;
  }, [renewalMissedRewardDetails]);
  const topRenewalSignals = useMemo<SignalCardProps[]>(() => {
    const cards: Array<SignalCardProps & { sort: number; date: string; id: string }> = [];
    const addCard = (signal: AuditSavingsSignal, props: SignalCardProps, sort: number) => {
      const id = String(signal.id || `${props.title}-${signalKey(signal)}-${signalRecencyValue(signal)}`);
      if (dismissedSignalIds[id]) return;
      cards.push({ ...props, id, sort, date: signalRecencyValue(signal) });
    };

    for (const signal of subscriptionSignals.trialConversions) {
      const days = Number(signal.daysSinceConversion);
      const happened = Number.isFinite(days) && days >= 0;
      addCard(
        signal,
        {
          severity: happened ? "critical" : "warning",
          title: `${signal.providerName || "Trial"} ${happened ? "converted" : "conversion pending"}`,
          description: `${signal.paidAmount != null ? `${fmt(signal.trialAmount || 0)} trial, now ${fmt(signal.paidAmount)} monthly` : "Trial billing changed"}${happened && Number.isFinite(days) ? ` · ${days} days ago` : ""}`,
          actionLabel: "Review",
          onAction: () => setExpandedSignalRows((currentValue) => ({ ...currentValue, [signalKey(signal)]: true })),
          onDismiss: () => setDismissedSignalIds((currentValue) => ({ ...currentValue, [String(signal.id || `${signalKey(signal)}-trial`)]: true })),
        },
        happened ? 0 : 2
      );
    }
    for (const signal of subscriptionSignals.priceHikes) {
      const pct = formatPercentIncrease(signal.pctIncrease);
      addCard(
        signal,
        {
          severity: "warning",
          title: `${signal.providerName || "Subscription"} price increased`,
          description: `${pct ? `${pct} higher` : "Higher charge"}${signal.previousMedianAmount != null && signal.currentAmount != null ? ` · ${fmt(signal.previousMedianAmount)} -> ${fmt(signal.currentAmount)}` : ""}`,
          actionLabel: "Review",
          onAction: () => setExpandedSignalRows((currentValue) => ({ ...currentValue, [signalKey(signal)]: true })),
          onDismiss: () => setDismissedSignalIds((currentValue) => ({ ...currentValue, [String(signal.id || `${signalKey(signal)}-price`)]: true })),
        },
        1
      );
    }
    for (const signal of subscriptionSignals.zombieCandidates.filter((candidate) => candidate.confidence === "high")) {
      addCard(
        signal,
        {
          severity: "info",
          title: `${signal.providerName || "Subscription"} may be unused`,
          description: `Billing continues with no activity signal in ${signal.lookbackDays || 90} days.`,
          actionLabel: "Review",
          onAction: () => setExpandedSignalRows((currentValue) => ({ ...currentValue, [signalKey(signal)]: true })),
          onDismiss: () => setDismissedSignalIds((currentValue) => ({ ...currentValue, [String(signal.id || `${signalKey(signal)}-zombie`)]: true })),
        },
        3
      );
    }
    for (const signal of subscriptionSignals.bundleOpportunities || []) {
      cards.push({
        id: String(signal.id || `bundle-${signal.bundleName || signal.providerName || "opportunity"}`),
        sort: 4,
        date: signal.detectedAt || "",
        severity: "info",
        title: `Bundle opportunity: ${signal.bundleName || signal.providerName || "Service bundle"}`,
        description:
          signal.currentMonthlyAmount != null && signal.serviceCount != null && signal.bundleMonthlyAmount != null && signal.savingsMonthlyAmount != null
            ? `You're paying ${fmt(signal.currentMonthlyAmount)} across ${signal.serviceCount} services. Bundle is about ${fmt(signal.bundleMonthlyAmount)} — save ${fmt(signal.savingsMonthlyAmount)}/mo.`
            : "Review whether a bundle would lower monthly subscription spend.",
        actionLabel: "Review bundle",
        onAction: () => {
          if (signal.bundleName?.toLowerCase().includes("apple")) window.open("https://www.apple.com/apple-one/", "_blank", "noopener,noreferrer");
          else if (signal.bundleName?.toLowerCase().includes("disney")) window.open("https://www.disneyplus.com/welcome/disney-bundle", "_blank", "noopener,noreferrer");
        },
      });
    }
    if (missedRewardsMonthlyTotal > 1) {
      cards.push({
        id: "missed-rewards",
        sort: 4,
        date: "",
        severity: "info",
        title: `${fmt(missedRewardsMonthlyTotal)} missed rewards this month`,
        description: topMissedRewardDetail?.merchantName && topMissedRewardDetail?.optimalCard
          ? `Top opportunity: use ${topMissedRewardDetail.optimalCard} at ${topMissedRewardDetail.merchantName}.`
          : "Review card choices on recurring charges.",
        actionLabel: "Best Card",
        onAction: () => setShowBestCardChip(true),
      });
    }

    return cards
      .sort((left, right) => left.sort - right.sort || right.date.localeCompare(left.date))
      .map(({ sort: _sort, date: _date, id: _id, ...props }) => props);
  }, [dismissedSignalIds, missedRewardsMonthlyTotal, privacyMode, subscriptionSignals, topMissedRewardDetail]);
  const savingsOpportunities = useMemo(
    () =>
      detectRenewalSavingsOpportunities({
        renewals: allItems,
        priceHikes: subscriptionSignals.priceHikes,
        bundleOpportunities: subscriptionSignals.bundleOpportunities,
      }),
    [allItems, subscriptionSignals.bundleOpportunities, subscriptionSignals.priceHikes]
  );
  const getRenewalForSavingsOpportunity = useCallback(
    (opportunity: RenewalSavingsOpportunity) => {
      if (opportunity.renewalIndex == null || opportunity.renewalIndex < 0) return null;
      return (renewals || [])[opportunity.renewalIndex] || allItems.find((item) => item.originalIndex === opportunity.renewalIndex) || null;
    },
    [allItems, renewals]
  );
  const manageSavingsOpportunity = useCallback(
    (opportunity: RenewalSavingsOpportunity) => {
      const renewal = getRenewalForSavingsOpportunity(opportunity);
      const cancelUrl = getCancelUrl(renewal?.name);
      if (!cancelUrl) return;
      if (shouldShowGating() && !proEnabled) {
        setShowPaywall(true);
        return;
      }
      window.open(cancelUrl, "_blank", "noopener,noreferrer");
    },
    [getRenewalForSavingsOpportunity, proEnabled]
  );
  const openSavingsNegotiation = useCallback(
    (opportunity: RenewalSavingsOpportunity) => {
      const renewal = getRenewalForSavingsOpportunity(opportunity);
      if (!renewal) return;
      const negotiableMerchant = getNegotiableMerchant(renewal.name);
      if (!negotiableMerchant) {
        window.alert("No provider-specific playbook is available for this subscription yet.");
        return;
      }
      setNegotiateSheet({
        merchant: negotiableMerchant.merchant,
        type: negotiableMerchant.type,
        tactic: negotiableMerchant.tactic,
        amount: Number(renewal.amount) || 0,
        name: renewal.name,
      });
    },
    [getRenewalForSavingsOpportunity]
  );
  const recordNegotiatedSavings = useCallback(
    (opportunity: RenewalSavingsOpportunity) => {
      const renewal = getRenewalForSavingsOpportunity(opportunity);
      if (!renewal || opportunity.renewalIndex == null || opportunity.renewalIndex < 0) return;
      const rawAmount = window.prompt(`Negotiated "${renewal.name}" to what amount per ${opportunity.cadence}?`, String(renewal.amount || ""));
      if (rawAmount == null) return;
      const nextAmount = Number(String(rawAmount).replace(/[$,]/g, "").trim());
      if (!Number.isFinite(nextAmount) || nextAmount < 0) {
        window.alert("Enter a valid negotiated amount.");
        return;
      }
      const beforeCents = annualizeRenewalCents(amountToCents(renewal.amount), renewal.interval, renewal.intervalUnit);
      const afterCents = annualizeRenewalCents(amountToCents(nextAmount), renewal.interval, renewal.intervalUnit);
      if (afterCents >= beforeCents) {
        window.alert("Negotiated outcomes count only when the confirmed amount is lower.");
        return;
      }
      const now = new Date().toISOString();
      recordSavingsOutcome({
        kind: "negotiated",
        renewalId: String(renewal.id || opportunity.renewalIndex),
        beforeCents,
        afterCents,
        ts: Date.parse(now),
      });
      setRenewals((prev) =>
        (prev || []).map((item, index) =>
          index === opportunity.renewalIndex
            ? { ...item, amount: nextAmount, negotiatedAt: now, savingsOutcomeKind: "negotiated" }
            : item
        )
      );
      haptic.success();
    },
    [getRenewalForSavingsOpportunity, recordSavingsOutcome, setRenewals]
  );
  const statusLine = `${fmt(monthlyTotal)}/mo across ${activeItemCount} subscription${activeItemCount === 1 ? "" : "s"}${monthlySpendPct != null ? ` · ${monthlySpendPct}% of income` : ""}`;
  const hasStandaloneRenewalRows = grouped.some((cat) =>
    cat.items.some((item) => !stackedRenewalKeys.has(String(item.originalIndex ?? `${item.name}-${item.nextDue || ""}-${item.amount || 0}`)))
  );
  const hasRenewalContent = stackGroups.length > 0 || hasStandaloneRenewalRows;
  const showProUpsell = shouldShowGating() && !proEnabled;
  const proUpsell = showProUpsell ? (
    <EmptyStateProBannerFrame data-renewals-pro-banner={hasRenewalContent ? "populated" : "empty"}>
      <ProBanner
        compact
        onUpgrade={() => setShowPaywall(true)}
        label={hasRenewalContent ? "Find bills you forgot to track" : "Find bills automatically"}
        sublabel={hasRenewalContent ? "Auto-detect subscriptions, export clean records, and keep the cash-flow audit complete." : "Pro scans your accounts for recurring expenses so you just confirm them"}
      />
    </EmptyStateProBannerFrame>
  ) : null;
  const auditSnapshotNote = (
    <div data-renewals-audit-note="true" style={{ padding: "8px 16px", flexShrink: 0 }}>
      <div
        style={{
          minHeight: 42,
          boxSizing: "border-box",
          borderRadius: 18,
          border: `1px solid ${T.status.green}28`,
          background: "transparent",
          padding: "10px 14px",
          display: "flex",
          alignItems: "center",
          gap: 8,
          color: T.text.secondary,
        }}
      >
        <Check size={12} color={T.status.green} />
        <span style={{ fontSize: 11, fontWeight: 650, color: T.text.secondary }}>
          Changes here are included in your audit snapshot
        </span>
      </div>
    </div>
  );
  const statusSummary = useMemo(() => {
    const incomeThreshold = monthlyIncome > 0 ? monthlyIncome * 0.2 : 500;
    const progressPct = incomeThreshold > 0 ? (monthlyTotal / incomeThreshold) * 100 : 0;
    const nextDueWindow = daysUntil(nextDueItem?.nextDue);
    const nextDue = nextDueItem && nextDueWindow != null && nextDueWindow >= 0 && nextDueWindow <= 30
      ? {
          merchantName: nextDueItem.name,
          date: formatLongRenewalDate(nextDueItem.nextDue),
          amount: fmt(nextDueItem.amount || 0),
          onClick: () => {
            setSortBy("date");
            setExpandedSignalRows((currentValue) => ({ ...currentValue, [getRenewalExpansionKey(nextDueItem)]: true }));
          },
        }
      : null;
    return {
      label: "RECURRING SPEND",
      primaryMetric: `${fmt(monthlyTotal)}/mo`,
      supportingText: `across ${activeItemCount} subscription${activeItemCount === 1 ? "" : "s"}${monthlySpendPct != null ? ` · ${monthlySpendPct}% of income` : ""}`,
      pills: [
        { label: `${activeItemCount} active`, variant: "success" as const },
        ...(inactiveItemCount > 0 ? [{ label: `${inactiveItemCount} inactive`, variant: "outline" as const }] : []),
      ],
      progressPct,
      progressLabel: monthlySpendPct != null ? `${monthlySpendPct}% of income toward recurring load` : "Recurring load against a $500 monthly guardrail",
      compactStats: true,
      stats: [
        { label: "Weekly", value: fmt(weeklyRunRate), descriptor: "/wk", tone: "primary" as const },
        { label: "Annual", value: fmt(annualRunRate), descriptor: "/yr", tone: "neutral" as const },
      ],
      nextDue,
    };
  }, [activeItemCount, annualRunRate, inactiveItemCount, monthlyIncome, monthlySpendPct, monthlyTotal, nextDueItem, privacyMode, weeklyRunRate]);
  const statusActions = useMemo<StatusPanelAction[]>(() => {
    const hasPriceHikes = subscriptionSignals.priceHikes.length > 0;
    const refreshAction: StatusPanelAction | null = proEnabled
      ? {
          key: "refresh-detected",
          label: "Refresh",
          iconOnly: true,
          icon: <RefreshCw size={17} aria-hidden="true" />,
          ariaLabel: subscriptionSuggestionsLoading ? "Refresh detected bills, scan in progress" : "Refresh detected bills",
          title: subscriptionSuggestionsLoading ? "Scanning detected bills" : "Refresh detected bills",
          size: "medium",
          onClick: refreshSuggestions,
          style: {
            width: T.buttonHeight.md,
            borderRadius: 999,
            flex: "0 0 auto",
            color: subscriptionSuggestionsLoading ? T.accent.primary : T.text.secondary,
          },
        }
      : null;
    const primaryAction: StatusPanelAction = {
      label: showAdd ? "Close Add Form" : "Add Bills",
      variant: "primary",
      onClick: () => {
        if (showAdd) {
          setAddToStackTarget(null);
          setShowAdd(false);
          return;
        }
        openAddSubscription();
      },
    };
    if (!hasRenewalContent) return [];
    if (hasPriceHikes) {
      return [
        primaryAction,
        {
          label: "Review price hikes",
          variant: "secondary",
          onClick: () => {
            const first = subscriptionSignals.priceHikes[0];
            if (first) setExpandedSignalRows((currentValue) => ({ ...currentValue, [signalKey(first)]: true }));
          },
        },
        ...(refreshAction ? [refreshAction] : []),
      ];
    }
    if (!hasRenewalContent || (cards || []).length === 0) return [
      primaryAction,
      ...(refreshAction ? [refreshAction] : []),
    ];
    return [
      primaryAction,
      {
        label: showBestCardChip ? "Hide Best Cards" : "Show Best Cards",
        variant: "secondary",
        onClick: toggleBestCardChip,
      },
      ...(refreshAction ? [refreshAction] : []),
    ];
  }, [cards, hasRenewalContent, openAddSubscription, proEnabled, refreshSuggestions, showAdd, showBestCardChip, subscriptionSignals.priceHikes, subscriptionSuggestionsLoading, toggleBestCardChip]);
  const addSubscriptionForm = showAdd ? (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {addToStackTarget ? (
        <div
          style={{
            minHeight: 30,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: T.spacing.sm,
            borderRadius: T.radius.sm,
            border: `1px solid ${T.accent.primarySoft}`,
            background: T.accent.primaryDim,
            color: T.text.secondary,
            padding: `0 ${T.spacing.sm}px`,
            fontFamily: T.font.sans,
            fontSize: T.type.xs.fontSize,
            fontWeight: 800,
          }}
        >
          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            Adding to {addToStackTarget.parentName}
          </span>
          <button
            type="button"
            onClick={() => setAddToStackTarget(null)}
            style={{
              border: 0,
              background: "transparent",
              color: T.accent.primary,
              font: "inherit",
              fontWeight: 900,
              cursor: "pointer",
              padding: 0,
              whiteSpace: "nowrap",
            }}
          >
            Clear
          </button>
        </div>
      ) : null}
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
              borderRadius: 0,
              background: "transparent",
              border: "none",
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              padding: 0,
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
                borderRadius: 0,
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
                  padding: "8px 0",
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

      <div data-add-renewal-footer="true" style={{ display: "flex", gap: 8, marginTop: 4 }}>
        {addStep === 0 && (
          <button
            type="button"
            onClick={() => {
              setAddToStackTarget(null);
              setAddStep(0);
              setShowAdd(false);
              haptic.light();
            }}
            className="btn-secondary"
            style={{
              flex: 0.65,
              padding: 12,
              fontSize: 11,
            }}
          >
            Cancel
          </button>
        )}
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
            borderRadius: 0,
            border: "none",
            borderTop: `1px solid ${T.accent.primary}44`,
            borderBottom: `1px solid ${T.accent.primary}44`,
            background:
              addStep < 2 || (addForm.name.trim() && addForm.amount)
                ? "transparent"
                : "transparent",
            color:
              addStep < 2 || (addForm.name.trim() && addForm.amount)
                ? T.accent.primary
                : T.text.muted,
            fontSize: 11,
            fontWeight: 800,
            cursor:
              addStep < 2 || (addForm.name.trim() && addForm.amount)
                ? "pointer"
                : "not-allowed",
          }}
        >
          {addStep < 2 ? "Next →" : addToStackTarget ? "Add to Stack" : "Add Bill"}
        </button>
      </div>
    </div>
  ) : null;

  const stackAssignmentOverlay =
    stackAssignment && typeof document !== "undefined"
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Change stack for ${stackAssignment.itemName}`}
            data-stack-assignment-sheet="true"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setStackAssignment(null);
            }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 99998,
              background: "rgba(0,0,0,0.46)",
              backdropFilter: "blur(8px)",
              WebkitBackdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
              padding: T.spacing.md,
            }}
          >
            <div
              style={{
                width: "min(100%, 520px)",
                borderRadius: T.radius.xl,
                border: `1px solid ${T.border.default}`,
                background: T.bg.card,
                boxShadow: T.shadow.elevated,
                padding: T.spacing.lg,
                display: "grid",
                gap: T.spacing.md,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.md }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize, fontFamily: T.font.sans, fontWeight: 800, letterSpacing: 0, textTransform: "none" }}>
                    Stack assignment
                  </div>
                  <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900, marginTop: T.spacing.xs }}>
                    {stackAssignment.itemName}
                  </div>
                  {stackAssignment.currentValue ? (
                    <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, marginTop: T.spacing.xs }}>
                      Current: {stackOptions.find((option) => option.value === stackAssignment.currentValue)?.label || stackAssignment.currentValue}
                    </div>
                  ) : null}
                </div>
                <Button variant="icon" aria-label="Close stack assignment" icon={<X size={16} />} onClick={() => setStackAssignment(null)} />
              </div>
              <SearchableSelect
                value={stackAssignment.stagedValue}
                displayValue={stackOptions.find((option) => option.value === stackAssignment.stagedValue)?.label || "No stack (standalone)"}
                options={stackOptions}
                placeholder="Choose stack"
                searchPlaceholder="Search stacks"
                onChange={(value) => {
                  if (value === "__create_stack__") {
                    setNewStack({ renewalIndex: stackAssignment.renewalIndex, name: "", color: T.accent.primary });
                    setStackAssignment(null);
                    return;
                  }
                  setStackAssignment((currentValue) => currentValue ? { ...currentValue, stagedValue: value } : currentValue);
                }}
              />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: T.spacing.sm }}>
                <Button variant="secondary" onClick={() => setStackAssignment(null)}>Cancel</Button>
                <Button variant="primary" onClick={saveStackAssignment}>Save stack</Button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const newStackOverlay =
    newStack && typeof document !== "undefined"
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Create new stack"
            data-create-stack-modal="true"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setNewStack(null);
            }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 99999,
              background: "rgba(0,0,0,0.52)",
              backdropFilter: "blur(8px)",
              WebkitBackdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: T.spacing.lg,
            }}
          >
            <div style={{ width: "min(100%, 440px)", borderRadius: T.radius.xl, border: `1px solid ${T.border.default}`, background: T.bg.card, boxShadow: T.shadow.card, padding: T.spacing.lg, display: "grid", gap: T.spacing.md }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: T.spacing.md, alignItems: "center" }}>
                <div>
                  <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize, fontFamily: T.font.sans, fontWeight: 800, letterSpacing: 0, textTransform: "none" }}>
                    Custom stack
                  </div>
                  <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900, marginTop: T.spacing.xs }}>
                    Create new stack
                  </div>
                </div>
                <Button variant="icon" aria-label="Close create stack" icon={<X size={16} />} onClick={() => setNewStack(null)} />
              </div>
              <label style={{ display: "grid", gap: T.spacing.xs, color: T.text.secondary, fontSize: T.type.sm.fontSize, fontWeight: 800 }}>
                Stack name
                <input
                  value={newStack.name}
                  onChange={(event) => setNewStack((currentValue) => currentValue ? { ...currentValue, name: event.target.value } : currentValue)}
                  placeholder="Household streaming"
                  autoFocus
                  style={{
                    minHeight: T.buttonHeight.md,
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.border.default}`,
                    background: T.bg.surface,
                    color: T.text.primary,
                    padding: `0 ${T.spacing.md}px`,
                    fontSize: T.type.base.fontSize,
                  }}
                />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: T.spacing.sm }}>
                <Button variant="secondary" onClick={() => setNewStack(null)}>Cancel</Button>
                <Button variant="primary" disabled={!newStack.name.trim()} onClick={createCustomStack}>Create stack</Button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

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
                      fontSize: 10, fontWeight: 700, letterSpacing: 0, textTransform: "none",
                      color: T.accent.primary, background: T.accent.primaryDim,
                      border: `1px solid ${T.accent.primary}30`,
                      padding: "2px 7px", borderRadius: 99,
                      fontFamily: T.font.sans,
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
                    fontSize: 11, fontWeight: 800, letterSpacing: 0, textTransform: "none",
                    color: T.status.green, fontFamily: T.font.sans, marginBottom: 10,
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
                      background: T.accent.primary,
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
      <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", flex: 1, minHeight: 0 }}>
        <div style={{ width: "100%", maxWidth: hasRenewalContent || showAdd ? 1120 : EMPTY_STATE_STAGE_MAX_WIDTH, display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
          <div style={{ height: hasRenewalContent || showAdd ? (embedded ? 10 : 16) : 0 }} />

        <div
          style={{
            display: hasRenewalContent || showAdd ? "grid" : "flex",
            flexDirection: "column",
            gridTemplateColumns: "1fr",
            gap: T.spacing.lg,
            alignItems: "start",
            flex: 1,
            minHeight: 0,
          }}
        >
          {hasRenewalContent || showAdd ? (
            <aside
              style={{
                order: 1,
                position: "static",
                top: T.spacing.lg,
                display: "grid",
                gap: T.spacing.md,
                minWidth: 0,
              }}
            >
              {hasRenewalContent ? (
                <StatusPanel
                  status={statusLine}
                  summary={statusSummary}
                  fallbackStatus="No recurring subscription load yet"
                  signals={topRenewalSignals}
                  actions={statusActions}
                  actionAlignment="center"
                  presentation="flat"
                  style={{ borderTop: sectionOpenStyle(SECTION_TONES.bills).borderTop }}
                />
              ) : null}
              {addSubscriptionForm}
            </aside>
          ) : null}
          <div
            style={{
              order: 2,
              display: "flex",
              flexDirection: "column",
              width: "100%",
              minWidth: 0,
            }}
          >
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
              border: `1px solid ${T.border.default}`,
              boxShadow: T.shadow.card
            }}
          >
            <div
              style={{
                padding: "12px 14px",
                background: T.bg.elevated,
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
                        aria-label={`Add detected subscription ${sub.name}`}
                        onClick={() => {
                          const paymentState = resolveRenewalPaymentState(sub, cards || [], bankAccounts || []);
                          const newItem = buildNewRenewal({
                            name: sub.name,
                            amount: String(sub.amount),
                            interval: sub.interval || 1,
                            intervalUnit: sub.intervalUnit || "months",
                            category: sub.category || "subs",
                            source: sub.source || "",
                            chargedTo: paymentState.chargedTo || sub.chargedTo || "",
                            chargedToId: paymentState.chargedToId || sub.chargedToId || "",
                            chargedToType: paymentState.chargedToType || sub.chargedToType || "",
                            nextDue: sub.nextDue || "",
                          }, paymentState.chargedTo || sub.chargedTo || "");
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
                        aria-label={`Dismiss detected subscription ${sub.name}`}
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

        {!hasRenewalContent ? proUpsell : null}

        {!hasRenewalContent ? (
          <EmptyStateTopAnchor>
            <EmptyState
              icon={ReceiptText}
              variant="firstUse"
              glowTone="green"
              iconFrame={false}
              topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
              title="Track Every Dollar"
              description="Add your recurring bills and subscriptions to see a clear monthly forecast across all accounts."
              action={
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 9 }}>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setAddStep(0);
                      setShowAdd(true);
                    }}
                    style={{ minHeight: 44, height: 44, minWidth: 176, borderRadius: 20, fontSize: 13 }}
                  >
                    Add an Expense
                  </Button>
                  <EmptyStateDemoAction onDemoAudit={onDemoAudit} demoActive={isDemo} />
                </div>
              }
              teachingHint="Tip: Catalyst auto-detects most bills if you connect your bank."
            />
          </EmptyStateTopAnchor>
        ) : null}

        {hasRenewalContent ? proUpsell : null}
        {hasRenewalContent ? auditSnapshotNote : null}

        {hasRenewalContent ? (
          <SavingsSection
            opportunities={savingsOpportunities}
            outcomes={savingsOutcomes}
            privacyMode={privacyMode}
            onManageOpportunity={manageSavingsOpportunity}
            onNegotiateOpportunity={openSavingsNegotiation}
            onRecordNegotiatedOpportunity={recordNegotiatedSavings}
            onCancelOpportunity={(opportunity) => {
              const renewal = getRenewalForSavingsOpportunity(opportunity);
              if (renewal) cancelRenewal(renewal as GroupedRenewalItem, opportunity.renewalIndex);
            }}
          />
        ) : null}

        {hasRenewalContent && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: T.spacing.md,
            marginBottom: T.spacing.md,
            flexWrap: "wrap",
          }}
        >
          <div style={{ color: T.text.primary, fontSize: T.type.base.fontSize, fontWeight: 900 }}>
            Active Renewals
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: T.spacing.sm, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setSortBy(getNextRenewalSortMode(sortBy))}
              aria-label={`Sort order: ${getRenewalSortLabel(sortBy)}`}
              title="Change renewal sort order"
              style={{
                height: 30,
                minHeight: 30,
                minWidth: 96,
                padding: "0 12px",
                borderRadius: 12,
                border: `1px solid ${T.accent.primary}40`,
                background: T.bg.elevated,
                color: T.text.primary,
                fontSize: 11.5,
                fontWeight: 850,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                lineHeight: 1,
                boxShadow: "none",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {getRenewalSortLabel(sortBy)}
            </button>
          </div>
        </div>
        )}

        {hasRenewalContent && stackGroups.length > 0 && (
          <div style={{ display: "grid", gap: T.spacing.sm, marginBottom: T.spacing.md }}>
            {stackGroups.map((stack) => {
              const expanded = Boolean(expandedStacks[stack.id]);
              const stackSignalSummary = stack.flags.length
                ? `${stack.childCount} child${stack.childCount === 1 ? "" : "ren"}, ${stack.flags.join(", ")}`
                : `${stack.childCount} child${stack.childCount === 1 ? "" : "ren"}`;
              const toggleStack = () => setExpandedStacks((currentValue) => ({ ...currentValue, [stack.id]: !expanded }));
              const stackAddTarget: AddToStackTarget = {
                id: stack.id,
                parentName: stack.parentName,
                parentMerchant: stack.parentMerchant,
              };
              if (stack.parentType) stackAddTarget.parentType = stack.parentType;
              if (stack.parentColor) stackAddTarget.parentColor = stack.parentColor;
              if (stack.parentIcon) stackAddTarget.parentIcon = stack.parentIcon;
              if (stack.createdAt) stackAddTarget.createdAt = stack.createdAt;
              return (
                <SubscriptionRow
                  key={stack.id}
                  merchantName={stack.parentName}
                  amount={stack.total}
                  cadence={`${stack.childCount} ${stack.childCount === 1 ? "subscription" : "subscriptions"}`}
	                  nextRenewalDate={getStackScheduleSummary(stack.children)}
	                  variant="flat"
	                  collapsible
	                  expanded={expanded}
                  onToggleExpanded={toggleStack}
                  showEditAction={false}
                  onEdit={() => {}}
                  {...(!expanded ? { onAddToStack: () => openAddSubscription(stackAddTarget) } : {})}
	                  overflowLabels={{ addToStack: "Add Bill" }}
	                  stackName={stack.parentType === "custom" ? "Stack" : null}
	                >
                  <div style={{ paddingTop: expanded ? T.spacing.xs : 0, display: "grid", gap: T.spacing.xs }}>
                    {stack.flags.length ? (
                      <SignalCard compact severity="info" title={stackSignalSummary} description="Review child subscriptions in this billing stack." />
                    ) : null}
                  {expanded ? (
                    <div style={{ display: "grid", gap: T.spacing.xs }}>
                      {stack.children.length === 0 ? (
                        <div style={{ color: T.text.dim, fontSize: T.type.sm.fontSize }}>No active subscriptions</div>
                      ) : (
                        stack.children.map((child) => {
                          const childIndex = child.originalIndex;
                          const childIsUserRenewal = childIndex != null && childIndex >= 0;
                          const childSkipped = isSkippedRenewal(child);
                          const childPaymentState = resolveRenewalPaymentState(child, cards || [], bankAccounts || []);
                          const childPaymentValue = getRenewalPaymentOptionValue(childPaymentState);
                          const childPaymentOption = paymentOptions.find((option) => option.value === childPaymentValue) || null;
                          const childPaymentLabel = cleanRenewalPaymentLabel(childPaymentOption?.label || childPaymentState.chargedTo || "");
                          const childBillRewardRecommendation = !child.isCardAF && !child.isCancelled && !child.isExpired && (cards || []).length > 0
                            ? buildBillRewardRecommendation({
                                bill: {
                                  name: child.name,
                                  amount: child.amount,
                                  category: child.category || null,
                                  chargedTo: child.chargedTo || null,
                                  chargedToId: child.chargedToId || null,
                                  nextDue: child.nextDue || null,
                                },
                                cards: cards || [],
                                customValuations,
                                activeOffers: rewardDecisionContext.activeOffers,
                                signupBonusProgress: rewardDecisionContext.signupBonusProgress,
                              })
                            : null;
                          const childRecommendation = getVisibleRenewalRecommendation({
                            recommendation: childBillRewardRecommendation,
                            showBestCards: showBestCardChip,
                          });
                          return (
                          <div
                            key={`${stack.id}-${child.originalIndex ?? child.name}`}
                            style={{ minWidth: 0 }}
                          >
                          {editing === childIndex ? (
                            renderRenewalEditForm(childIndex, child.name)
                          ) : (
                          <SubscriptionRow
	                            variant="flat-child"
                            merchantName={child.name}
                            amount={child.amount || 0}
                            cadence={child.stackReviewRequired ? `${getCompactRenewalCadence(child)} · review` : getCompactRenewalCadence(child)}
                            paymentMethod={childPaymentLabel || "No payment method"}
                            nextRenewalDate={child.nextDue ? formatRenewalDueDate(child.nextDue) : "No date"}
                            {...(childSkipped ? { signal: { severity: "warning" as SignalSeverity, title: "Skipped renewal", description: buildSkippedLabel(child) } } : {})}
                            {...(childRecommendation?.reasoning ? { recommendationReasoning: childRecommendation.reasoning } : {})}
                            {...(childRecommendation ? { recommendationTone: childRecommendation.tone } : {})}
                            {...(childRecommendation?.bestCardCallout ? { bestCardCallout: childRecommendation.bestCardCallout } : {})}
                            onEdit={() => startEdit(child, childIndex)}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired ? { onSkip: () => {
                              if (childSkipped) resumeRenewal(child, childIndex);
                              else skipRenewal(child, childIndex);
                            } } : {})}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired ? { onChangeStack: () => removeFromStack(childIndex) } : {})}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired ? { onCancel: () => cancelRenewal(child, childIndex) } : {})}
                            {...(childIsUserRenewal && !child.isCardAF ? { onDelete: () => { void removeItem(child, childIndex); } } : {})}
                            overflowLabels={{
                              skip: childSkipped ? "Resume now" : "Skip this renewal",
                              changeStack: "Remove from stack",
                              cancel: "Cancel subscription",
                              delete: "Delete subscription",
                            }}
	                          />
                          )}
                          </div>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                  </div>
                </SubscriptionRow>
              );
            })}
          </div>
        )}

        {hasRenewalContent && stackGroups.length > 0 && hasStandaloneRenewalRows && (
          <div
            aria-hidden="true"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr auto 1fr",
              alignItems: "center",
              gap: T.spacing.sm,
              margin: `${T.spacing.lg} 0 ${T.spacing.sm}`,
              color: T.text.dim,
              fontSize: T.type.xs.fontSize,
              fontWeight: 800,
              letterSpacing: 1.4,
              textTransform: "uppercase",
            }}
          >
            <span style={{ height: 1, background: T.border.subtle }} />
            <span>Individual Bills</span>
            <span style={{ height: 1, background: T.border.subtle }} />
          </div>
        )}

        {/* Categories */}
        {hasRenewalContent ? (
          grouped.map((cat) => {
            const visibleItems = cat.items.filter((item) => !stackedRenewalKeys.has(String(item.originalIndex ?? `${item.name}-${item.nextDue || ""}-${item.amount || 0}`)));
            if (!visibleItems.length) return null;
            return (
            <div
              key={cat.id}
              style={{ marginBottom: 10, padding: 0, overflow: "visible", background: "transparent" }}
            >
              {cat.id !== "sorted" ? (
                <div
                  style={{
                    padding: "8px 10px 5px",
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
                      textTransform: "none",
                      letterSpacing: 0,
                    }}
                  >
                    {cat.label}
                  </span>
                </div>
              ) : null}
              <div style={{ background: "transparent", borderRadius: 0, overflow: "visible", borderLeft: "none" }}>
                {visibleItems.map((item, i) => {
                  const renewalIndex = item.originalIndex;
                  const isUserRenewal = renewalIndex != null && renewalIndex >= 0;
                  const itemKey = item.isCardAF && item.linkedCardId
                    ? `card-af-${item.linkedCardId}`
                    : `${item.name || "item"}-${item.nextDue || ""}-${item.amount || 0}-${i}`;
                  const itemExpansionKey = getRenewalExpansionKey(item);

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
                  const rowSignalKeys = itemSignalKeys(item);
                  const rowSignals = rowSignalKeys.flatMap((key) => rowSignalsByKey.get(key) || []);
                  const skipped = isSkippedRenewal(item);
                  const rowSignal = skipped
                    ? {
                        severity: "warning" as SignalSeverity,
                        title: "Skipped renewal",
                        description: buildSkippedLabel(item),
                        kind: "skipped",
                      }
                    : rowSignals[0]
                      ? {
                          severity: rowSignals[0].severity,
                          title: rowSignals[0].title,
                          description: rowSignals[0].description,
                          kind: rowSignals[0].kind,
                        }
                      : undefined;
                  const rowExpanded = rowSignalKeys.some((key) => expandedSignalRows[key]) || Boolean(expandedSignalRows[itemKey] || expandedSignalRows[itemExpansionKey]);
                  const visibleRecommendation = getVisibleRenewalRecommendation({
                    recommendation: billRewardRecommendation,
                    showBestCards: showBestCardChip,
                  });
                  const openManageAction = () => {
                    if (!primaryAction || primaryAction.kind !== "cancel-flow" || !cancelUrl) return;
                    if (subscriptionActionLocked) {
                      setShowPaywall(true);
                      return;
                    }
                    window.open(cancelUrl, "_blank", "noopener,noreferrer");
                  };
                  const showStackControls = rowExpanded && isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired;
                  const rowDetail = (
                    <div style={{ display: "grid", gap: T.spacing.sm }}>
                      {skipped ? (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.sm, flexWrap: "wrap" }}>
                          <span style={{ color: T.status.amber, fontSize: T.type.sm.fontSize, fontWeight: 850 }}>
                            {buildSkippedLabel(item)}
                          </span>
                          <Button variant="tertiary" size="small" onClick={() => resumeRenewal(item, renewalIndex)}>
                            Resume now
                          </Button>
                        </div>
                      ) : null}
                      {rowExpanded && rowSignals.length > 1 ? (
                        <div style={{ display: "grid", gap: T.spacing.xs }}>
                          {rowSignals.slice(1).map((signal) => (
                            <SignalCard
                              key={`${signal.kind}-${signal.title}`}
                              compact
                              severity={signal.severity}
                              title={signal.title}
                              description={signal.description}
                            />
                          ))}
                        </div>
                      ) : null}
                      {showStackControls ? (
                        <div style={{ display: "grid", gap: T.spacing.xs }}>
                          <label style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850 }}>
                            Stack grouping
                          </label>
                          <Button variant="secondary" size="small" onClick={() => openStackAssignment(item, renewalIndex)}>
                            {item.stackParentName ? `Current: ${item.stackParentName}` : "Choose stack"}
                          </Button>
                        </div>
                      ) : null}
                      {rowExpanded && item.source ? (
                        <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight }}>
                          {item.source}
                        </div>
                      ) : null}
                    </div>
                  );

                  return (
                    <div
                      key={itemKey}
                      style={{
                        padding: T.spacing.sm,
                        borderTop: i === 0 ? "none" : `1px solid ${T.border.subtle}`,
                        opacity: skipped ? 0.72 : 1,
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
                                  borderRadius: 0,
                                  background: "transparent",
                                  border: "none",
                                  borderTop: `1px solid ${T.border.subtle}`,
                                  borderBottom: `1px solid ${T.border.subtle}`,
                                  padding: 0,
                                  position: "relative",
                                }}
                              >
                                <div
                                  style={{
                                    position: "absolute",
                                    top: 2,
                                    left: `calc(${editStep * 33.33}% + 2px)`,
                                    width: "calc(33.33% - 4px)",
                                    height: "calc(100% - 4px)",
                                    borderRadius: 0,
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
                                      padding: "8px 0",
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

                          {editStep === 0 && (
                            <RenewalDetailsFields
                              value={editVal}
                              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
                              formInputStyle={formInputStyle}
                              categorySelectOptions={categorySelectOptions}
                            />
                          )}
                          {editStep === 1 && (
                            <RenewalScheduleFields
                              value={editVal}
                              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
                              formInputStyle={formInputStyle}
                            />
                          )}
                          {editStep === 2 && (
                            <RenewalPaymentFields
                              value={editVal}
                              onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
                              cards={cards || []}
                              bankAccounts={bankAccounts || []}
                              formInputStyle={formInputStyle}
                            />
                          )}

                          <div style={{ display: "flex", gap: 8, marginTop: 2 }}>
                            {editStep > 0 && (
                              <button type="button"
                                onClick={() => {
                                  if (typeof haptic !== "undefined") haptic.selection();
                                  setEditStep(s => s - 1);
                                }}
                                aria-label="Previous page"
                                className="btn-secondary"
                                style={{ flex: 0.6, padding: 10, fontSize: 11 }}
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
                                borderRadius: 0,
                                border: "none",
                                borderTop: `1px solid ${T.accent.primary}44`,
                                borderBottom: `1px solid ${T.accent.primary}44`,
                                background: "transparent",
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
                                style={{ flex: 0.6, padding: 10, fontSize: 11 }}
                              >
                                Next →
                              </button>
                            )}
                            {editStep === 0 && (
                              <button type="button"
                                onClick={() => {
                                  setEditing(null);
                                  setEditStep(0);
                                }}
                                className="btn-secondary"
                                style={{ flex: 0.5, padding: 10, fontSize: 11 }}
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <SubscriptionRow
                          merchantName={item.name}
                          amount={item.amount || 0}
                          cadence={getCompactRenewalCadence(item)}
                          paymentMethod={compactPaymentDisplayLabel || itemPaymentDisplayLabel || "No payment method"}
                          nextRenewalDate={item.nextDue ? formatRenewalDueDate(item.nextDue) : "No date"}
                          stackName={getVisibleStackName(item.name, item.stackParentName)}
                          {...(rowSignal ? { signal: rowSignal } : {})}
                          {...(visibleRecommendation?.reasoning ? { recommendationReasoning: visibleRecommendation.reasoning } : {})}
                          {...(visibleRecommendation ? { recommendationTone: visibleRecommendation.tone } : {})}
                          {...(visibleRecommendation?.bestCardCallout ? { bestCardCallout: visibleRecommendation.bestCardCallout } : {})}
	                          variant="flat"
	                          divider="none"
	                          inset="flush"
                          onEdit={() => startEdit(item, renewalIndex)}
                          overflowLabels={{
                            skip: skipped ? "Resume now" : "Skip this renewal",
                            manage: "Manage subscription",
                            changeStack: "Change stack",
                            cancel: "Cancel subscription",
                            delete: "Delete subscription",
                          }}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired ? { onSkip: () => {
                            if (skipped) {
                              resumeRenewal(item, renewalIndex);
                            } else {
                              skipRenewal(item, renewalIndex);
                            }
                          } } : {})}
                          {...(showSubscriptionAction ? { onManage: openManageAction } : {})}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired ? { onChangeStack: () => openStackAssignment(item, renewalIndex) } : {})}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired ? { onCancel: () => cancelRenewal(item, renewalIndex) } : {})}
                          {...(isUserRenewal && !item.isCardAF ? { onDelete: () => { void removeItem(item, renewalIndex); } } : {})}
	                          {...(skipped ? { style: { opacity: 0.8 } } : {})}
	                        >
                          {rowDetail}
                        </SubscriptionRow>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            );
          })
        ) : null}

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
        </div>
      </div>

      {stackAssignmentOverlay}
      {newStackOverlay}
      {negotiateSheetOverlay}
    </>
  );
});
