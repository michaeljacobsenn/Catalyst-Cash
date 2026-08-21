import React, {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import type { Renewal } from "../../types/index.js";

import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import { localIsoDate } from "../dateHelpers.js";
import { EmptyState as UIEmptyState, EmptyStateActionButton, EmptyStateActionRail } from "../components.js";
import { Button } from "../components/Button.js";
import EmptyStateTopAnchor, { EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateDemoAction, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
import { SignalCard, type SignalCardProps, type SignalSeverity } from "../components/SignalCard.js";
import { StatusPanel, type StatusPanelAction } from "../components/StatusPanel.js";
import { SubscriptionRow } from "../components/SubscriptionRow.js";
import { computeCycleIncome, paychecksPerMonth } from "../budgetEngine.js";
import { buildCardSelectionGroups } from "../cards.js";
import { CARD_INCENTIVES_UPDATED_EVENT, type TrackedCardIncentive } from "../cardIncentives.js";
import { T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { haptic } from "../haptics.js";
import {
  applyExpectedChargeReview,
  findExpectedChargeReviewCandidates,
  type ExpectedChargeReviewCandidate,
  type ExpectedChargeReviewOutcome,
} from "../renewalLedgerLinks/expectedChargeReview.js";
import { filterUnresolvedSavingsOpportunities } from "../potentialOpportunities/outcomeSuppression.js";
import { renewalLinkingRevision } from "../renewalLedgerLinks/automaticAcceptanceGuard.js";
import { renewalAllowsFutureMatching } from "../renewalLedgerLinks/futureMatching.js";
import { usePrivacyMode } from "../privacyDisplay.js";
import ManualEntryDialog from "../portfolio/ManualEntryDialog.js";
import {
  trackRenewalPaused,
  trackRenewalRestoredWithDate,
  trackRenewalTrialFlagUsed,
} from "../funnelAnalytics.js";
import {
  Check,
  Plus,
  ReceiptText,
  RefreshCw,
} from "../icons";
import { getNegotiableMerchant } from "../negotiation.js";
import { removeRenewalLedgerRelationship } from "../renewalLedgerLinks/actions.js";
import type { DetectedRenewalSuggestion } from "../renewalLedgerLinks/types.js";
import { useRenewalLedgerLinks } from "../renewalLedgerLinks/useRenewalLedgerLinks.js";
import {
  getBankAccountLabel,
  getRenewalPaymentOptionValue,
  parseRenewalPaymentOptionValue,
  resolveRenewalPaymentState,
} from "../renewalPaymentSources.js";
import { shouldShowGating } from "../subscription.js";
import { useSubscriptions } from "../useSubscriptions.js";
import { fmt } from "../utils.js";
import { clearDeletedRenewal, recordRemovedRenewal } from "../renewalTombstones.js";
import { buildBillRewardRecommendation } from "../rewardsBillsIntelligence.js";
import { loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../rewardsRuntime.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import type { RewardOffer } from "../rewardOffers.js";
import type { SignupBonusProgress } from "../signupBonuses.js";
import ProBanner from "./ProBanner.js";
import { buildVaultCardAnnualFees } from "./renewals/cardAnnualFees.js";
import {
  buildNewRenewal,
  buildPausedRenewal,
  buildRenewalDraft,
  createRenewalId,
  getCancelUrl,
  getProjectedRenewalNextDue,
  getRenewalEffectiveAmount,
  isRenewalPaused,
  normalizeRenewalIntervalUnit,
  reanchorRenewal,
  rolloverRenewalForToday,
  setRenewalOptional,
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
import RenewalSpendDetail from "./renewals/RenewalSpendDetail";
import SavingsSection from "./renewals/SavingsSection";
import {
  findDetectedRenewalForSignal,
  findRenewalForSignal,
  getSignalReviewKey,
  scrollToRenewalReviewKey,
  scrollToSubscriptionSavings,
} from "./renewals/signalReview";
import {
  getRenewalSignalDismissalId,
  readRenewalSignalDismissals,
  writeRenewalSignalDismissals,
} from "./renewals/signalDismissals";
import { buildCancelledSavingsOutcome, buildNegotiatedSavingsOutcome } from "./renewals/savingsOutcomeBuilders";
import {
  SAVINGS_OUTCOME_READ_ERROR,
  SAVINGS_OUTCOME_SHADOW_ERROR,
  useRenewalSavingsOutcomes,
} from "./renewals/useRenewalSavingsOutcomes";
import { usePotentialOpportunityRealizationAttribution } from "./renewals/usePotentialOpportunityRealizationAttribution";
import {
  useSavingsOpportunityFocus,
  type SavingsOpportunityFocusRequest,
} from "./renewals/useSavingsOpportunityFocus";
import {
  detectRenewalSavingsOpportunities,
  type RenewalSavingsOpportunity,
} from "./renewals/savingsModel";
import { addRenewalInterval, buildSkippedRenewal, buildSkippedRenewalFromVisibleDue } from "../renewalSchedule";
import BillsCardOptions from "./renewals/BillsCardOptions";
import DetectedSubscriptionsCard from "./renewals/DetectedSubscriptionsCard";
import DetectedSubscriptionEvidence from "./renewals/DetectedSubscriptionEvidence";
import DetectedRenewalSaveError from "./renewals/DetectedRenewalSaveError";
import ExpectedChargeReviewDialog from "./renewals/ExpectedChargeReviewDialog";
import DetectedSuggestionDecisionDialog from "./renewals/DetectedSuggestionDecisionDialog";
import { buildDetectedSubscriptionDraft } from "./renewals/detectedSubscriptionDraft";
import NegotiationPlaybookAction from "./renewals/NegotiationPlaybookAction";
import NegotiationSheet, { type NegotiationSheetState } from "./renewals/NegotiationSheet";
import RenewalDateActionSheet from "./renewals/RenewalDateActionSheet";
import RenewalFormWizard from "./renewals/RenewalFormWizard";
import RenewalLedgerLinkDrawer from "./renewals/RenewalLedgerLinkDrawer";
import { useDetectedRenewalCreation } from "./renewals/useDetectedRenewalCreation";
import { findDetectedSuggestionOverlap, useDetectedSuggestionDecisions } from "./renewals/useDetectedSuggestionDecisions";
import { useCanonicalRenewalMutations } from "./renewals/useCanonicalRenewalMutations";
import { useRenewalPriceChange } from "./renewals/useRenewalPriceChange";
import StackOverlays, { type BulkCardEditState, type NewStackState, type StackAssignmentState, type StackCardEditState } from "./renewals/StackOverlays";
import {
  buildSkippedLabel,
  cleanRenewalPaymentLabel,
  daysUntil,
  formatLongRenewalDate,
  formatPercentIncrease,
  formatRenewalDueDate,
  getAuditSavingsSection,
  getCompactRenewalCadence,
  getMissedRewardMerchantKey,
  getNextRenewalSortMode,
  getRenewalExpansionKey,
  getRenewalSortLabel,
  getStackScheduleSummary,
  getVisibleRenewalRecommendation,
  getVisibleStackName,
  itemSignalKeys,
  renewalRewardMerchantKeys,
  signalKey,
  signalRecencyValue,
  type AuditSavingsSignal,
  type MissedRewardDetail,
  type RowSignal,
} from "./renewals/display";

const LazyProPaywall = React.lazy(() => import("./ProPaywall.js"));

interface RenewalsTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  onDemoAudit?: () => void;
  /** When provided, contextual actions render here (the Cash Flow tab row) instead of inside the summary card. */
  toolbarSlot?: HTMLElement | null;
  prefillRenewalDraft?: RenewalPrefillRequest | null;
  onPrefillRenewalDraftConsumed?: () => void;
  focusSavingsOpportunity?: SavingsOpportunityFocusRequest | null;
  onFocusSavingsOpportunityConsumed?: () => void;
}

interface RenewalPrefillRequest {
  draft: RenewalDraftState;
  evidence?: DetectedRenewalSuggestion | null;
  suggestionId?: string | null;
  nonce?: string | number | null;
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

interface RenewalDateActionState {
  mode: "restore" | "pause";
  item: GroupedRenewalItem;
  renewalIndex: number;
  dateValue: string;
}

type EditRenewalState = RenewalDraftState;
type AddRenewalState = RenewalDraftState;

interface PaymentOption {
  value: string;
  label: string;
}

interface PaymentOptionGroup {
  label: string;
  options: PaymentOption[];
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

const EmptyState = UIEmptyState as unknown as (props: EmptyStateProps) => ReactNode;

export default memo(function RenewalsTab({
  proEnabled = false,
  embedded = false,
  privacyMode: _privacyModeTick = false,
  themeTick = 0,
  onDemoAudit,
  toolbarSlot = null,
  prefillRenewalDraft = null,
  onPrefillRenewalDraftConsumed,
  focusSavingsOpportunity = null,
  onFocusSavingsOpportunityConsumed,
}: RenewalsTabProps) {
  const privacyMode = usePrivacyMode();
  void _privacyModeTick;
  const { current } = useAudit();
  const portfolioContext = usePortfolio();
  const { navTo } = useNavigation();
  const { financialConfig } = useSettings();
  const [negotiateSheet, setNegotiateSheet] = useState<NegotiationSheetState | null>(null);
  const [rewardContextTick, setRewardContextTick] = useState(0);
  const [rewardDecisionContext, setRewardDecisionContext] = useState<{
    activeOffers: RewardOffer[];
    signupBonusProgress: SignupBonusProgress[];
    cardIncentives: TrackedCardIncentive[];
    missedRewards: {
      totalMissedValue: number;
      monthlyTotals: Array<{ month: string; missedValue: number }>;
      details: MissedRewardDetail[];
    } | null;
  }>({ activeOffers: [], signupBonusProgress: [], cardIncentives: [], missedRewards: null });
  const isDemo = !!current?.isTest;

  // Demo mode: use local state so cancel/restore/delete actually work.
  const [demoRenewals, setDemoRenewals] = useState<Renewal[]>(() => current?.demoPortfolio?.renewals || []);
  useEffect(() => {
    if (isDemo) setDemoRenewals(current?.demoPortfolio?.renewals || []);
  }, [isDemo, current?.demoPortfolio?.renewals]);

  const renewals = isDemo ? demoRenewals : portfolioContext.renewals;
  const {
    savingsOutcomes,
    savingsOutcomesTrusted,
    savingsOutcomeError,
    clearSavingsOutcomeError,
    retrySavingsOutcomes,
    recordSavingsOutcome,
    finishSavingsOutcomeForRenewal,
    commitRenewalMutation,
  } = useRenewalSavingsOutcomes({
    isDemo,
    currentRenewals: renewals,
    renewalsReady: isDemo || portfolioContext.isPortfolioReady,
  });
  const {
    getRealizationForOpportunity,
    consumeRealizationForOpportunity,
  } = usePotentialOpportunityRealizationAttribution(focusSavingsOpportunity);

  const adoptFinancialRenewals = useCallback((nextRenewals: Renewal[]) => {
    if (isDemo) setDemoRenewals(nextRenewals);
    else portfolioContext.adoptPersistedRenewals(nextRenewals);
  }, [isDemo, portfolioContext.adoptPersistedRenewals]);
  const {
    setRenewals,
    persistRenewalsAcknowledged,
    persistRenewalMutationAcknowledged,
  } = useCanonicalRenewalMutations({
    isDemo,
    renewals,
    setDemoRenewals,
    adoptPersistedRenewals: adoptFinancialRenewals,
    commitRenewalMutation,
  });
  const cards = isDemo ? current.demoPortfolio?.cards || [] : portfolioContext.cards;
  const bankAccounts = isDemo ? current.demoPortfolio?.bankAccounts || [] : portfolioContext.bankAccounts;
  const renewalLedgerLinks = useRenewalLedgerLinks(renewals);
  const ledgerTransactions = renewalLedgerLinks.transactions;
  const detectedCreation = useDetectedRenewalCreation(persistRenewalsAcknowledged);
  const clearDetectedCreationError = detectedCreation.clearError;
  const customValuations = useMemo(
    () => financialConfig?.customValuations || {},
    [financialConfig?.customValuations]
  );
  const { cardAnnualFees: portfolioCardAnnualFees } = portfolioContext;
  const cardAnnualFees = useMemo(
    () => (isDemo
      ? buildVaultCardAnnualFees(cards, { currencyCode: financialConfig?.currencyCode })
      : portfolioCardAnnualFees),
    [cards, financialConfig?.currencyCode, isDemo, portfolioCardAnnualFees]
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
  const [dismissedSignalIds, setDismissedSignalIds] = useState<Record<string, boolean>>(() => isDemo ? {} : readRenewalSignalDismissals());
  const [savingsExpanded, setSavingsExpanded] = useState(false);
  const [stackAssignment, setStackAssignment] = useState<StackAssignmentState | null>(null);
  const [newStack, setNewStack] = useState<NewStackState | null>(null);
  const [stackCardEdit, setStackCardEdit] = useState<StackCardEditState | null>(null);
  const [bulkCardEdit, setBulkCardEdit] = useState<BulkCardEditState | null>(null);
  const [addToStackTarget, setAddToStackTarget] = useState<AddToStackTarget | null>(null);
  const [pendingDetectedSuggestion, setPendingDetectedSuggestion] = useState<DetectedRenewalSuggestion | null>(null);
  const pendingDetectedRenewalIdRef = useRef<string | null>(null);
  const [createSeparateDetectedExpense, setCreateSeparateDetectedExpense] = useState(false);
  const [reviewingRenewalLedgerId, setReviewingRenewalLedgerId] = useState<string | null>(null);
  const [reviewingExpectedCharge, setReviewingExpectedCharge] = useState<ExpectedChargeReviewCandidate | null>(null);
  const [expectedChargeReviewSaving, setExpectedChargeReviewSaving] = useState(false);
  const [expectedChargeReviewError, setExpectedChargeReviewError] = useState<string | null>(null);
  const [renewalDateAction, setRenewalDateAction] = useState<RenewalDateActionState | null>(null);

  const dismissAuditSignal = useCallback((signalId: string) => {
    setDismissedSignalIds((currentValue) => {
      const nextValue = { ...currentValue, [signalId]: true };
      if (!isDemo) writeRenewalSignalDismissals(nextValue);
      return nextValue;
    });
  }, [isDemo]);

  const updateTrackedPrice = useRenewalPriceChange(renewals || [], persistRenewalsAcknowledged);

  useEffect(() => {
    if (!stackAssignment && !newStack && !stackCardEdit && !bulkCardEdit) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setStackAssignment(null);
      setNewStack(null);
      setStackCardEdit(null);
      setBulkCardEdit(null);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [newStack, stackAssignment, stackCardEdit, bulkCardEdit]);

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
    textAlign: "right",
    outline: "none",
    padding: 0,
    minWidth: 50,
  };

  // Recompute expense reward suggestions when the live catalog hot-applies.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleRewardsRuntimeUpdate = () => setRewardContextTick((value) => value + 1);
    window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, handleRewardsRuntimeUpdate);
    window.addEventListener(CARD_INCENTIVES_UPDATED_EVENT, handleRewardsRuntimeUpdate);
    return () => {
      window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, handleRewardsRuntimeUpdate);
      window.removeEventListener(CARD_INCENTIVES_UPDATED_EVENT, handleRewardsRuntimeUpdate);
    };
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
          cardIncentives: context.cardIncentives,
          missedRewards: context.missedRewards,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setRewardDecisionContext({ activeOffers: [], signupBonusProgress: [], cardIncentives: [], missedRewards: null });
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
  const cardsById = useMemo(
    () => new Map((cards || []).map((card) => [String(card.id || ""), card])),
    [cards]
  );
  const openVault = useCallback(() => {
    navTo("portfolio", { portfolioView: "vault", setupHighlight: "portfolio-vault" });
  }, [navTo]);
  const allItems = useMemo<GroupedRenewalItem[]>(
    () => buildGroupedRenewalItems(renewals || [], cardAnnualFees || []),
    [renewals, cardAnnualFees]
  );
  const expectedChargeReviewCandidates = useMemo(
    () => findExpectedChargeReviewCandidates({
      renewals: renewals || [],
      store: renewalLedgerLinks.links.store,
      matches: renewalLedgerLinks.matches,
      ledgerState: renewalLedgerLinks.ledgerState,
      storeHealthy: renewalLedgerLinks.storeHealthy,
      today: localIsoDate(),
    }),
    [
      renewalLedgerLinks.ledgerState,
      renewalLedgerLinks.links.store,
      renewalLedgerLinks.matches,
      renewalLedgerLinks.storeHealthy,
      renewals,
    ]
  );
  const activeExpectedChargeReview = reviewingExpectedCharge
    ? expectedChargeReviewCandidates.find((candidate) =>
        candidate.renewalId === reviewingExpectedCharge.renewalId &&
        candidate.expectedDate === reviewingExpectedCharge.expectedDate
      ) || null
    : null;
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
      { value: "__create_stack__", label: "Create New Stack…", group: "Custom stacks" },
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
  const weeklyRunRate = (monthlyTotal * 12) / 52.1775; // calendar-exact weeks/year, matches fire.js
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
    bundleOpportunities: Array.isArray(signals.bundleOpportunities) ? signals.bundleOpportunities : [],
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
      const id = getRenewalSignalDismissalId(signal, "price-hike");
      if (dismissedSignalIds[id]) continue;
      const pct = formatPercentIncrease(signal.pctIncrease);
      const title = pct ? `Price Up ${pct}` : "Price Increased";
      const description = signal.previousMedianAmount != null
        ? `Was ${fmt(signal.previousMedianAmount)}${signal.currentAmount != null ? `, now ${fmt(signal.currentAmount)}` : ""}`
        : "Review the latest charge.";
      push(signalKey(signal), { id, kind: "priceHike", severity: "warning", title, description, detectedAt: signalRecencyValue(signal) });
    }
    for (const signal of subscriptionSignals.trialConversions) {
      const id = getRenewalSignalDismissalId(signal, "trial-conversion");
      if (dismissedSignalIds[id]) continue;
      const days = Number(signal.daysSinceConversion);
      const happened = Number.isFinite(days) && days >= 0;
      push(signalKey(signal), {
        id,
        kind: "trialConversion",
        severity: happened ? "critical" : "warning",
        title: happened ? "Trial Converted" : "Trial Conversion Pending",
        description: signal.paidAmount != null ? `${fmt(signal.trialAmount || 0)} trial, now ${fmt(signal.paidAmount)}` : "Review trial billing.",
        detectedAt: signalRecencyValue(signal),
      });
    }
    for (const signal of subscriptionSignals.zombieCandidates.filter((candidate) => candidate.confidence === "high")) {
      const id = getRenewalSignalDismissalId(signal, "inactivity");
      if (dismissedSignalIds[id]) continue;
      push(signalKey(signal), {
        id,
        kind: "zombie",
        severity: "info",
        title: "No Recent Activity",
        description: signal.lastActivityDate
          ? `Last verified activity ${formatRenewalDueDate(signal.lastActivityDate)}`
          : `No verified activity in ${signal.lookbackDays || 90} days`,
        detectedAt: signalRecencyValue(signal),
      });
    }
    return map;
  }, [dismissedSignalIds, privacyMode, subscriptionSignals]);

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
  const paymentSelectOptions = useMemo(
    () =>
      paymentOptionGroups.flatMap((group) =>
        group.options.map((option) => ({ value: option.value, label: option.label, group: group.label }))
      ),
    [paymentOptionGroups]
  );

  const startEdit = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined, initialStep = 0) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      setEditing(renewalIndex);
      setEditStep(initialStep);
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
        startedAt: item.startedAt || "",
        introPrice: item.introPrice != null ? String(item.introPrice) : "",
        introEndsAt: item.introEndsAt || "",
        introCycles: item.introCycles != null ? String(item.introCycles) : "",
        freeTrial: Boolean(item.freeTrial),
      });
    },
    [bankAccounts, cards]
  );
  const saveEdit = useCallback(
    (renewalIndex: number | null | undefined, fallbackName: string | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      const paymentState = resolveRenewalPaymentState(editVal, cards || [], bankAccounts || []);
      const previousRenewal = (renewals || [])[renewalIndex];
      if (editVal.freeTrial && !previousRenewal?.freeTrial) {
        void trackRenewalTrialFlagUsed({ surface: "expenses", source: "edit", demo: isDemo });
      }
      setRenewals((prev) =>
        (prev || []).map((r, idx) =>
          idx === renewalIndex ? buildRenewalDraft(r, { ...editVal, ...paymentState }, fallbackName) : r
        )
      );
      setEditing(null);
    },
    [bankAccounts, cards, editVal, isDemo, renewals, setRenewals]
  );
  const renderRenewalEditForm = useCallback(
    (renewalIndex: number | null | undefined, fallbackName: string | undefined) => {
      return (
        <ManualEntryDialog
          open
          onClose={() => {
            setEditing(null);
            setEditStep(0);
          }}
          {...(editStep > 0 ? { onBack: () => { haptic.selection(); setEditStep((step) => Math.max(0, step - 1)); }, backLabel: "Back to previous expense step" } : {})}
          eyebrow="Expense workspace"
          title={`Edit ${fallbackName || "expense"}`}
          description="Keep the amount, cadence, payment source, and timing current in one focused workspace."
          accent={T.accent.primary}
        >
        <RenewalFormWizard
          value={editVal}
          onChange={(patch) => setEditVal((currentValue) => ({ ...currentValue, ...patch }))}
          step={editStep}
          onStepChange={setEditStep}
          cards={cards || []}
          bankAccounts={bankAccounts || []}
          formInputStyle={formInputStyle}
          categorySelectOptions={categorySelectOptions}
          variant="edit"
          submitLabel="Save"
          onSubmit={() => {
            saveEdit(renewalIndex, fallbackName);
            setEditStep(0);
          }}
          onCancel={() => {
            setEditing(null);
            setEditStep(0);
          }}
        />
        </ManualEntryDialog>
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
      await recordRemovedRenewal(deletionTarget).catch(() => {});
      const deletedId = String(deletionTarget?.id || "").trim();
      if (deletedId) {
        try {
          await removeRenewalLedgerRelationship(deletedId);
        } catch {
          window.alert("Catalyst could not remove this expense's Ledger links. Try again before deleting it.");
          return;
        }
      }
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

  const resumeSkippedRenewal = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      const nextDue = item.nextActiveRenewalDate || item.originalRenewalDate || item.nextDue || "";
      const restoreDraft = { ...((renewals || [])[renewalIndex] || item), status: "active" as const, isCancelled: false, nextDue };
      delete (restoreDraft as Partial<Renewal>).skipDate;
      delete (restoreDraft as Partial<Renewal>).skippedAt;
      delete (restoreDraft as Partial<Renewal>).originalRenewalDate;
      delete (restoreDraft as Partial<Renewal>).nextActiveRenewalDate;
      void clearDeletedRenewal(restoreDraft);
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) => {
          if (idx !== renewalIndex) return renewal;
          return { ...renewal, ...restoreDraft };
        })
      );
      haptic.success();
    },
    [renewals, setRenewals]
  );

  const isOneTimeExpense = useCallback(
    (item: Pick<Renewal, "intervalUnit">) => normalizeRenewalIntervalUnit(item.intervalUnit) === "one-time",
    []
  );

  const logOneTimeAgain = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      const today = new Date().toISOString().slice(0, 10);
      const base = (renewals || [])[renewalIndex] || item;
      const restored = reanchorRenewal(base, today);
      void clearDeletedRenewal(restored);
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) => (idx === renewalIndex ? { ...renewal, ...restored } : renewal))
      );
      haptic.success();
    },
    [renewals, setRenewals]
  );

  const openRestoreRenewal = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      if (isOneTimeExpense(item)) {
        logOneTimeAgain(item, renewalIndex);
        return;
      }
      setRenewalDateAction({
        mode: "restore",
        item,
        renewalIndex,
        dateValue: new Date().toISOString().slice(0, 10),
      });
    },
    [isOneTimeExpense, logOneTimeAgain]
  );

  const openPauseRenewal = useCallback(
    (item: GroupedRenewalItem, renewalIndex: number | null | undefined) => {
      if (renewalIndex == null || renewalIndex < 0 || isOneTimeExpense(item)) return;
      const today = new Date().toISOString().slice(0, 10);
      const defaultResumeDate = addRenewalInterval(item.nextDue || today, item.interval, item.intervalUnit) || item.nextDue || today;
      setRenewalDateAction({
        mode: "pause",
        item,
        renewalIndex,
        dateValue: defaultResumeDate,
      });
    },
    [isOneTimeExpense]
  );

  const confirmRenewalDateAction = useCallback(() => {
    if (!renewalDateAction) return;
    const { item, renewalIndex, mode, dateValue } = renewalDateAction;
    const today = new Date().toISOString().slice(0, 10);
    const base = (renewals || [])[renewalIndex] || item;
    const nextRenewal = mode === "restore"
      ? reanchorRenewal(base, dateValue || today)
      : buildPausedRenewal(base, dateValue || today, today);
    const completeRenewalDateAction = () => {
      setRenewalDateAction(null);
      haptic.success();
    };
    const applyRenewalDateAction = () => {
      setRenewals((prev) =>
        (prev || []).map((renewal, idx) => (idx === renewalIndex ? { ...renewal, ...nextRenewal } : renewal))
      );
      completeRenewalDateAction();
    };
    if (mode === "restore") {
      void finishSavingsOutcomeForRenewal({
        currentRenewals: renewals || [],
        ...(base.id ? { renewalId: String(base.id) } : { renewalIndex }),
        restartDate: dateValue || today,
      }, (nextRenewals) => {
        adoptFinancialRenewals(nextRenewals);
        void trackRenewalRestoredWithDate({ surface: "expenses", demo: isDemo });
        completeRenewalDateAction();
      });
      return;
    }
    void trackRenewalPaused({ surface: "expenses", demo: isDemo });
    applyRenewalDateAction();
  }, [adoptFinancialRenewals, finishSavingsOutcomeForRenewal, isDemo, renewalDateAction, renewals, setRenewals]);

  const cancelRenewal = useCallback(
    (
      item: GroupedRenewalItem,
      renewalIndex: number | null | undefined,
      potentialOpportunity?: RenewalSavingsOpportunity
    ) => {
      if (renewalIndex == null || renewalIndex < 0) return;
      if (!window.confirm(`Mark "${item.name}" cancelled?`)) return;
      const today = new Date().toISOString().slice(0, 10);
      const renewalToCancel = (renewals || [])[renewalIndex] || item;
      const potentialOpportunityRealization = potentialOpportunity
        ? getRealizationForOpportunity(potentialOpportunity)
        : undefined;
      void recordSavingsOutcome(buildCancelledSavingsOutcome(renewalToCancel), {
        currentRenewals: renewals || [],
        renewalIndex,
        effectiveDate: today,
        onCommitted: (nextRenewals) => {
          adoptFinancialRenewals(nextRenewals);
          if (potentialOpportunityRealization && potentialOpportunity) {
            consumeRealizationForOpportunity(potentialOpportunity);
          }
          haptic.success();
        },
      }, potentialOpportunityRealization);
    },
    [
      adoptFinancialRenewals,
      consumeRealizationForOpportunity,
      getRealizationForOpportunity,
      recordSavingsOutcome,
      renewals,
    ]
  );

  const recordExpectedChargeReview = useCallback(async (
    candidate: ExpectedChargeReviewCandidate,
    outcome: ExpectedChargeReviewOutcome
  ) => {
    setExpectedChargeReviewSaving(true);
    setExpectedChargeReviewError(null);
    try {
      const reviewedAt = new Date().toISOString();
      await persistRenewalMutationAcknowledged((currentRenewals) => {
        const matchingIndexes = currentRenewals
          .map((renewal, index) => String(renewal.id || "") === candidate.renewalId ? index : -1)
          .filter((index) => index >= 0);
        const currentRenewal = currentRenewals[candidate.renewalIndex];
        if (
          matchingIndexes.length !== 1 ||
          matchingIndexes[0] !== candidate.renewalIndex ||
          !currentRenewal ||
          !renewalAllowsFutureMatching(currentRenewal) ||
          renewalLinkingRevision(currentRenewal) !== renewalLinkingRevision(candidate.renewal)
        ) {
          throw new Error("expected_charge_review_expense_changed");
        }
        return currentRenewals.map((renewal, index) =>
          index === candidate.renewalIndex
            ? applyExpectedChargeReview(renewal, candidate, outcome, reviewedAt)
            : renewal
        );
      });
      setReviewingExpectedCharge(null);
      haptic.success();
    } catch {
      setExpectedChargeReviewError("Catalyst could not save this update.");
    } finally {
      setExpectedChargeReviewSaving(false);
    }
  }, [persistRenewalMutationAcknowledged]);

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

  // Indexes of the renewals in a stack whose payment method can be bulk-edited.
  // Excludes card annual-fee entries (they represent a card, not a charge to one)
  // and cancelled/expired items.
  const getStackCardEditableIndexes = useCallback((stackId: string): number[] => {
    const stack = stackGroups.find((group) => group.id === stackId);
    if (!stack) return [];
    return stack.children
      .filter((child) =>
        child.originalIndex != null &&
        child.originalIndex >= 0 &&
        !child.isCardAF &&
        !child.isCancelled &&
        !child.isExpired
      )
      .map((child) => child.originalIndex as number);
  }, [stackGroups]);

  const openStackCardEdit = useCallback((stackId: string, stackName: string) => {
    const indexes = getStackCardEditableIndexes(stackId);
    if (!indexes.length) return;
    const values = indexes.map((idx) =>
      getRenewalPaymentOptionValue(resolveRenewalPaymentState((renewals || [])[idx], cards || [], bankAccounts || []))
    );
    const firstValue = values[0] || "";
    const allShareValue = Boolean(firstValue) && values.every((value) => value === firstValue);
    const currentValue = allShareValue ? firstValue : "";
    setStackCardEdit({
      stackId,
      stackName,
      affectedCount: indexes.length,
      currentValue,
      stagedValue: currentValue,
    });
    haptic.selection();
  }, [bankAccounts, cards, getStackCardEditableIndexes, renewals]);

  const saveStackCardEdit = useCallback(() => {
    if (!stackCardEdit || !stackCardEdit.stagedValue) return;
    const indexes = new Set(getStackCardEditableIndexes(stackCardEdit.stackId));
    if (!indexes.size) {
      setStackCardEdit(null);
      return;
    }
    const payment = parseRenewalPaymentOptionValue(stackCardEdit.stagedValue, cards || [], bankAccounts || []);
    setRenewals((prev) =>
      (prev || []).map((renewal, idx) => {
        if (!indexes.has(idx)) return renewal;
        let next = setRenewalOptional(renewal, "chargedTo", payment.chargedTo, { allowClear: true });
        next = setRenewalOptional(next, "chargedToId", payment.chargedToId, { allowClear: true });
        next = setRenewalOptional(next, "chargedToType", payment.chargedToType, { allowClear: true });
        return next;
      })
    );
    setStackCardEdit(null);
    haptic.success();
  }, [bankAccounts, cards, getStackCardEditableIndexes, setRenewals, stackCardEdit]);

  // Every active bill whose payment method can be reassigned (excludes card
  // annual-fee, cancelled, and expired entries) — backs the Card Options bulk
  // "Edit All / Edit Selected" flows.
  const buildCardEditableBills = useCallback(() => {
    return allItems
      .filter((item) =>
        item.originalIndex != null &&
        item.originalIndex >= 0 &&
        !item.isCardAF &&
        !item.isCancelled &&
        !item.isExpired
      )
      .map((item) => {
        const paymentState = resolveRenewalPaymentState(item, cards || [], bankAccounts || []);
        const currentValue = getRenewalPaymentOptionValue(paymentState);
        const currentLabel = cleanRenewalPaymentLabel(
          paymentOptions.find((option) => option.value === currentValue)?.label || paymentState.chargedTo || ""
        );
        return { index: item.originalIndex as number, name: item.name, currentValue, currentLabel };
      });
  }, [allItems, bankAccounts, cards, paymentOptions]);

  const openBulkCardEdit = useCallback((mode: "all" | "select") => {
    const bills = buildCardEditableBills();
    if (!bills.length) return;
    const selected: Record<number, boolean> = {};
    for (const bill of bills) selected[bill.index] = mode === "all";
    const values = bills.map((bill) => bill.currentValue);
    const firstValue = values[0] || "";
    const allShareValue = Boolean(firstValue) && values.every((value) => value === firstValue);
    setBulkCardEdit({
      mode,
      bills,
      selected,
      stagedValue: mode === "all" && allShareValue ? firstValue : "",
    });
    haptic.selection();
  }, [buildCardEditableBills]);

  const toggleBulkCardBill = useCallback((index: number) => {
    setBulkCardEdit((current) =>
      current ? { ...current, selected: { ...current.selected, [index]: !current.selected[index] } } : current
    );
  }, []);

  const saveBulkCardEdit = useCallback(() => {
    if (!bulkCardEdit || !bulkCardEdit.stagedValue) return;
    const indexes = new Set(
      bulkCardEdit.mode === "all"
        ? bulkCardEdit.bills.map((bill) => bill.index)
        : bulkCardEdit.bills.filter((bill) => bulkCardEdit.selected[bill.index]).map((bill) => bill.index)
    );
    if (!indexes.size) {
      setBulkCardEdit(null);
      return;
    }
    const payment = parseRenewalPaymentOptionValue(bulkCardEdit.stagedValue, cards || [], bankAccounts || []);
    setRenewals((prev) =>
      (prev || []).map((renewal, idx) => {
        if (!indexes.has(idx)) return renewal;
        let next = setRenewalOptional(renewal, "chargedTo", payment.chargedTo, { allowClear: true });
        next = setRenewalOptional(next, "chargedToId", payment.chargedToId, { allowClear: true });
        next = setRenewalOptional(next, "chargedToType", payment.chargedToType, { allowClear: true });
        return next;
      })
    );
    setBulkCardEdit(null);
    haptic.success();
  }, [bankAccounts, bulkCardEdit, cards, setRenewals]);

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
    setAddForm(createEmptyRenewalFormState());
    setAddStep(0);
    setAddToStackTarget(targetStack || null);
    setPendingDetectedSuggestion(null);
    pendingDetectedRenewalIdRef.current = null;
    setShowAdd(true);
    haptic.selection();
  }, []);

  const openAddReviewDraft = useCallback((draft: RenewalDraftState, suggestion?: DetectedRenewalSuggestion | null) => {
    setEditing(null);
    setAddForm({ ...createEmptyRenewalFormState(), ...draft });
    setAddStep(0);
    setAddToStackTarget(null);
    setPendingDetectedSuggestion(suggestion || null);
    pendingDetectedRenewalIdRef.current = null;
    setCreateSeparateDetectedExpense(false);
    clearDetectedCreationError();
    setShowAdd(true);
    haptic.selection();
  }, [clearDetectedCreationError]);

  useEffect(() => {
    if (!prefillRenewalDraft?.draft) return;
    openAddReviewDraft(prefillRenewalDraft.draft, prefillRenewalDraft.evidence || null);
    onPrefillRenewalDraftConsumed?.();
  }, [
    onPrefillRenewalDraftConsumed,
    openAddReviewDraft,
    prefillRenewalDraft?.draft,
    prefillRenewalDraft?.evidence,
    prefillRenewalDraft?.nonce,
    prefillRenewalDraft?.suggestionId,
  ]);

  const addItem = async (): Promise<void> => {
    if (!addForm.name.trim() || !addForm.amount) return;
    const paymentState = resolveRenewalPaymentState(addForm, cards || [], bankAccounts || []);
    const label = paymentState.chargedTo;
    const detectedRenewalId = pendingDetectedSuggestion
      ? (pendingDetectedRenewalIdRef.current ||= createRenewalId())
      : undefined;
    let newItem = buildNewRenewal({ ...addForm, ...paymentState }, label, detectedRenewalId);
    if (addForm.freeTrial) {
      void trackRenewalTrialFlagUsed({ surface: "expenses", source: "add", demo: isDemo });
    }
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
    if (pendingDetectedSuggestion && !isDemo) {
      try {
        await detectedCreation.createDetectedRenewal({
          renewal: newItem,
          suggestion: pendingDetectedSuggestion,
          transactions: ledgerTransactions,
          nextRenewals: [...(renewals || []), newItem],
          approveFuture: pendingDetectedSuggestion.matchTier !== "possible",
        });
      } catch {
        return;
      }
      await clearDeletedRenewal(newItem).catch(() => undefined);
    } else {
      await clearDeletedRenewal(newItem);
      setRenewals((prev) => [...(prev || []), newItem]);
    }
    if (addToStackTarget) setExpandedStacks((currentValue) => ({ ...currentValue, [addToStackTarget.id]: true }));
    if (pendingDetectedSuggestion) {
      await Promise.resolve(dismissSuggestion(pendingDetectedSuggestion.id)).catch(() => refreshSuggestions());
    }
    if (pendingDetectedSuggestion) window.toast?.success?.(`${newItem.name} added with ${pendingDetectedSuggestion.transactionIds?.length || 0} linked charges.`);
    setAddForm(createEmptyRenewalFormState());
    setAddToStackTarget(null);
    setPendingDetectedSuggestion(null);
    pendingDetectedRenewalIdRef.current = null;
    setAddStep(0);
    setShowAdd(false);
  };

  const { detected, dismissSuggestion, refreshSuggestions, loading: subscriptionSuggestionsLoading } = useSubscriptions(renewals, cards, bankAccounts, proEnabled) as {
    detected: DetectedRenewalSuggestion[];
    dismissSuggestion: (suggestionId: string, scope?: "evidence" | "lane") => Promise<void>;
    refreshSuggestions: () => void;
    loading?: boolean;
  };
  const detectedDecisions = useDetectedSuggestionDecisions({
    renewals: renewals || [],
    transactions: ledgerTransactions,
    dismissSuggestion,
    refreshSuggestions,
  });
  const openRenewalNegotiation = useCallback((renewal: Renewal) => {
    const negotiableMerchant = getNegotiableMerchant(renewal.name);
    if (!negotiableMerchant) return false;
    setNegotiateSheet({
      merchant: negotiableMerchant.merchant,
      type: negotiableMerchant.type,
      tactic: negotiableMerchant.tactic,
      amount: Number(renewal.amount) || 0,
      name: renewal.name,
    });
    return true;
  }, []);
  const reviewAuditSignal = useCallback((signal: AuditSavingsSignal) => {
    const matchedRenewal = findRenewalForSignal(signal, allItems);
    if (matchedRenewal) {
      const reviewKey = getSignalReviewKey(matchedRenewal);
      const containingStack = stackGroups.find((stack) =>
        stack.children.some((child) => child.originalIndex === matchedRenewal.originalIndex)
      );
      if (containingStack) {
        setExpandedStacks((currentValue) => ({ ...currentValue, [containingStack.id]: true }));
      }
      setExpandedSignalRows((currentValue) => ({ ...currentValue, [reviewKey]: true }));
      scrollToRenewalReviewKey(reviewKey, 20);
      return;
    }

    const detectedSuggestion = findDetectedRenewalForSignal(signal, detected || []);
    if (!detectedSuggestion) return;
    const draft = buildDetectedSubscriptionDraft(detectedSuggestion, cards || [], bankAccounts || []);
    if (draft) openAddReviewDraft(draft, detectedSuggestion);
  }, [allItems, bankAccounts, cards, detected, openAddReviewDraft, stackGroups]);

  const reviewBundleOpportunities = useCallback(() => {
    setSavingsExpanded(true);
    scrollToSubscriptionSavings(20);
  }, []);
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
      const id = getRenewalSignalDismissalId(signal, String(props.title));
      if (dismissedSignalIds[id]) return;
      cards.push({ ...props, id, sort, date: signalRecencyValue(signal) });
    };

    for (const candidate of expectedChargeReviewCandidates) {
      cards.push({
        id: `expected-charge:${candidate.renewalId}:${candidate.expectedDate}`,
        sort: 1,
        date: candidate.expectedDate,
        severity: "warning",
        title: `${candidate.renewal.name} payment needs a check`,
        description: `Expected ${formatLongRenewalDate(candidate.expectedDate)}; no posted or pending match was found in the latest complete Ledger sync.`,
        actionLabel: "Review",
        onAction: () => {
          setExpectedChargeReviewError(null);
          setReviewingExpectedCharge(candidate);
        },
      });
    }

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
  }, [allItems, dismissAuditSignal, dismissedSignalIds, expectedChargeReviewCandidates, missedRewardsMonthlyTotal, openRenewalNegotiation, privacyMode, reviewAuditSignal, reviewBundleOpportunities, showBestCardChip, subscriptionSignals, topMissedRewardDetail]);
  const savingsOpportunities = useMemo(
    () =>
      detectRenewalSavingsOpportunities({
        renewals: allItems,
        priceHikes: subscriptionSignals.priceHikes,
        bundleOpportunities: subscriptionSignals.bundleOpportunities,
      }),
    [allItems, subscriptionSignals.bundleOpportunities, subscriptionSignals.priceHikes]
  );
  const unresolvedSavingsOpportunities = useMemo(
    () => savingsOutcomesTrusted
      ? filterUnresolvedSavingsOpportunities(savingsOpportunities, savingsOutcomes)
      : [],
    [savingsOpportunities, savingsOutcomes, savingsOutcomesTrusted]
  );
  const focusedSavingsOpportunityId = useSavingsOpportunityFocus({
    request: focusSavingsOpportunity,
    opportunities: unresolvedSavingsOpportunities,
    onExpand: setSavingsExpanded,
    onConsumed: onFocusSavingsOpportunityConsumed,
  });
  const getRenewalForSavingsOpportunity = useCallback(
    (opportunity: RenewalSavingsOpportunity) => {
      if (opportunity.renewalIndex == null || opportunity.renewalIndex < 0) return null;
      return (renewals || [])[opportunity.renewalIndex] || allItems.find((item) => item.originalIndex === opportunity.renewalIndex) || null;
    },
    [allItems, renewals]
  );
  const canManageSavingsOpportunity = useCallback(
    (opportunity: RenewalSavingsOpportunity) =>
      Boolean(getCancelUrl(getRenewalForSavingsOpportunity(opportunity)?.name)),
    [getRenewalForSavingsOpportunity]
  );
  const canNegotiateSavingsOpportunity = useCallback(
    (opportunity: RenewalSavingsOpportunity) => {
      const renewalName = getRenewalForSavingsOpportunity(opportunity)?.name;
      return Boolean(renewalName && getNegotiableMerchant(renewalName));
    },
    [getRenewalForSavingsOpportunity]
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
      if (!openRenewalNegotiation(renewal)) {
        window.alert("No provider-specific playbook is available for this subscription yet.");
      }
    },
    [getRenewalForSavingsOpportunity, openRenewalNegotiation]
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
      const outcome = buildNegotiatedSavingsOutcome(renewal, nextAmount);
      if (!outcome) {
        window.alert("Negotiated outcomes count only when the confirmed amount is lower.");
        return;
      }
      const potentialOpportunityRealization = getRealizationForOpportunity(opportunity);
      const now = new Date().toISOString();
      void recordSavingsOutcome({ ...outcome, ts: Date.parse(now) }, {
        currentRenewals: renewals || [],
        renewalIndex: opportunity.renewalIndex,
        nextCycleAmountCents: Math.round(nextAmount * 100),
        onCommitted: (nextRenewals) => {
          adoptFinancialRenewals(nextRenewals);
          if (potentialOpportunityRealization) {
            consumeRealizationForOpportunity(opportunity);
          }
          haptic.success();
        },
      }, potentialOpportunityRealization);
    },
    [
      adoptFinancialRenewals,
      consumeRealizationForOpportunity,
      getRealizationForOpportunity,
      getRenewalForSavingsOpportunity,
      recordSavingsOutcome,
      renewals,
    ]
  );
  const statusLine = `${fmt(monthlyTotal)}/mo across ${activeItemCount} recurring expense${activeItemCount === 1 ? "" : "s"}${monthlySpendPct != null ? ` · ${monthlySpendPct}% of income` : ""}`;
  const hasStandaloneRenewalRows = grouped.some((cat) =>
    cat.items.some((item) => !stackedRenewalKeys.has(String(item.originalIndex ?? `${item.name}-${item.nextDue || ""}-${item.amount || 0}`)))
  );
  const hasRenewalContent = stackGroups.length > 0 || hasStandaloneRenewalRows;
  const showProUpsell = shouldShowGating() && !proEnabled;
  const proUpsell = showProUpsell ? (
    <EmptyStateProBannerFrame data-renewals-pro-banner={hasRenewalContent ? "populated" : "empty"}>
      <ProBanner
        compact
        paywallSource="renewals"
        onUpgrade={() => setShowPaywall(true)}
        label={hasRenewalContent ? "Find bills you forgot to track" : "Find bills automatically"}
        sublabel={hasRenewalContent ? "Auto-detect subscriptions, export clean records, and keep the cash-flow audit complete." : "Pro scans your accounts for recurring expenses so you just confirm them"}
      />
    </EmptyStateProBannerFrame>
  ) : null;
  const auditSnapshotNote = (
    <div data-renewals-audit-note="true" style={{ padding: "4px 0", flexShrink: 0 }}>
      <div
        style={{
          minHeight: 34,
          boxSizing: "border-box",
          borderRadius: 0,
          border: `1px solid ${T.status.green}28`,
          background: "transparent",
          padding: "7px 8px",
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
      supportingText: `across ${activeItemCount} recurring expense${activeItemCount === 1 ? "" : "s"}${monthlySpendPct != null ? ` · ${monthlySpendPct}% of income` : ""}`,
      pills: [
        { label: `${activeItemCount} active`, variant: "success" as const },
        ...(inactiveItemCount > 0 ? [{ label: `${inactiveItemCount} inactive`, variant: "outline" as const }] : []),
      ],
      progressPct,
      progressLabel: monthlySpendPct != null ? `${monthlySpendPct}% of income toward recurring load` : "Recurring load against a $500 monthly guardrail",
      compactStats: true,
      stats: [
        { label: "Weekly", value: fmt(weeklyRunRate), descriptor: "/wk", tone: "primary" as const },
        { label: "Annual", value: fmt(annualRunRate), descriptor: "/yr", tone: "success" as const },
      ],
      nextDue,
    };
  }, [activeItemCount, annualRunRate, inactiveItemCount, monthlyIncome, monthlySpendPct, monthlyTotal, nextDueItem, privacyMode, weeklyRunRate]);
  const statusActions = useMemo<StatusPanelAction[]>(() => {
    const hasPriceHikes = subscriptionSignals.priceHikes.length > 0;
    const hasCardOptions = hasRenewalContent && (cards || []).length > 0;
    const refreshLabel = subscriptionSuggestionsLoading ? "Refresh detected bills, scan in progress" : "Refresh detected bills";
    const cardOptionsAction: StatusPanelAction | null = hasCardOptions
      ? {
          key: "bill-card-options",
          label: "Card options",
          node: (
            <BillsCardOptions
              showBestCardChip={showBestCardChip}
              onToggleBestCards={toggleBestCardChip}
              onEditAllCards={() => openBulkCardEdit("all")}
              onEditSelectedCards={() => openBulkCardEdit("select")}
              {...(proEnabled
                ? {
                    onRefresh: refreshSuggestions,
                    refreshDisabled: subscriptionSuggestionsLoading,
                    refreshLabel,
                  }
                : {})}
            />
          ),
        }
      : null;
    const refreshAction: StatusPanelAction | null = proEnabled && !hasCardOptions
      ? {
          key: "refresh-detected",
          label: "Refresh",
          iconOnly: true,
          icon: <RefreshCw size={17} aria-hidden="true" />,
          ariaLabel: refreshLabel,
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
    const handlePrimaryAction = () => {
      if (showAdd) {
        setAddToStackTarget(null);
        setAddForm(createEmptyRenewalFormState());
        setPendingDetectedSuggestion(null);
        setAddStep(0);
        setShowAdd(false);
        return;
      }
      openAddSubscription();
    };
    const primaryAction: StatusPanelAction = {
      key: "add-bills",
      label: showAdd ? "Close Add Form" : "Add Bills",
      // Minimal ghost control matching Card Options: uppercase, icon + label,
      // letter-spaced, transparent. Accent color (vs Card Options' neutral grey)
      // keeps it the primary affordance without a heavy filled/gradient pill.
      node: (
        <button
          type="button"
          aria-label={showAdd ? "Close add form" : "Add bills"}
          onClick={handlePrimaryAction}
          style={{
            minHeight: 28,
            borderRadius: 0,
            border: "none",
            background: "transparent",
            color: T.accent.primary,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            padding: "0 9px 0 0",
            fontSize: 10,
            fontWeight: 850,
            fontFamily: T.font.sans,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
          }}
        >
          <Plus size={13} aria-hidden="true" />
          {showAdd ? "Close Add Form" : "Add Bills"}
        </button>
      ),
    };
    if (!hasRenewalContent) return [];
    if (hasPriceHikes) {
      const firstPriceHike = subscriptionSignals.priceHikes[0];
      return [
        primaryAction,
        {
          key: "review-price-hikes",
          label: "Review price hikes",
          node: (
            <button
              type="button"
              data-review-price-hikes="true"
              onClick={() => firstPriceHike && reviewAuditSignal(firstPriceHike)}
              style={{
                minHeight: 28,
                padding: "0 6px",
                border: "none",
                borderRadius: 0,
                background: "transparent",
                color: T.status.amber,
                fontFamily: T.font.sans,
                fontSize: 10,
                fontWeight: 900,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                cursor: "pointer",
              }}
            >
              Review price hikes
            </button>
          ),
        },
        ...(cardOptionsAction ? [cardOptionsAction] : refreshAction ? [refreshAction] : []),
      ];
    }
    if (!hasRenewalContent || (cards || []).length === 0) return [
      primaryAction,
      ...(refreshAction ? [refreshAction] : []),
    ];
    return [
      primaryAction,
      ...(cardOptionsAction ? [cardOptionsAction] : []),
    ];
  }, [cards, hasRenewalContent, openAddSubscription, openBulkCardEdit, proEnabled, refreshSuggestions, reviewAuditSignal, showAdd, showBestCardChip, subscriptionSignals.priceHikes, subscriptionSuggestionsLoading, toggleBestCardChip]);
  // When hosted in the Cash Flow tab row, contextual actions render in that
  // toolbar (right of the Bills/Budget toggle) instead of inside the summary
  // card, keeping the card a clean insight block.
  const useToolbarActions = Boolean(toolbarSlot);
  const toolbarActionsNode = (
    <div
      data-cashflow-toolbar-actions="true"
      style={{ display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: 0, minWidth: 0 }}
    >
      {statusActions.map((action) => {
        if (action.node) {
          return (
            <span key={action.key || action.ariaLabel || "custom-action"} style={{ display: "inline-flex", alignItems: "center", flex: "0 0 auto" }}>
              {action.node}
            </span>
          );
        }
        return (
          <Button
            key={action.key || (typeof action.label === "string" ? action.label : action.ariaLabel || "action")}
            variant={action.iconOnly ? "icon" : action.variant || "secondary"}
            size={action.size || "small"}
            onClick={action.onClick}
            disabled={Boolean(action.disabled)}
            {...(action.icon ? { icon: action.icon } : {})}
            {...(action.ariaLabel ? { "aria-label": action.ariaLabel } : {})}
            {...(action.title ? { title: action.title } : {})}
            {...(action.style ? { style: action.style } : {})}
          >
            {action.label}
          </Button>
        );
      })}
    </div>
  );
  const pendingDetectedOverlap = createSeparateDetectedExpense
    ? null
    : findDetectedSuggestionOverlap(pendingDetectedSuggestion, renewals || [], renewalLedgerLinks.matches);
  const addSubscriptionForm = showAdd ? (
    <ManualEntryDialog
      open
      onClose={() => {
        setAddToStackTarget(null);
        setAddForm(createEmptyRenewalFormState());
        setPendingDetectedSuggestion(null);
        setAddStep(0);
        setShowAdd(false);
      }}
      {...(addStep > 0 ? { onBack: () => { haptic.selection(); setAddStep((step) => Math.max(0, step - 1)); }, backLabel: "Back to previous expense step" } : {})}
      eyebrow="Expense workspace"
      title={pendingDetectedSuggestion ? "Review suggested expense" : addToStackTarget ? `Add to ${addToStackTarget.parentName}` : "Add expense"}
      description="Add the payment details first, then set the schedule and any trial or price-change context."
      accent={T.accent.primary}
    >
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
      {pendingDetectedSuggestion ? (
        <DetectedSubscriptionEvidence
          suggestion={pendingDetectedSuggestion}
          transactions={ledgerTransactions}
          privacyMode={privacyMode}
          overlappingRenewal={pendingDetectedOverlap}
          linkingExisting={detectedDecisions.saving}
          linkError={detectedDecisions.error}
          onCreateSeparate={() => setCreateSeparateDetectedExpense(true)}
          onLinkToExisting={() => {
            if (!pendingDetectedOverlap) return;
            void detectedDecisions.linkToRenewal(pendingDetectedOverlap, pendingDetectedSuggestion, () => {
              setPendingDetectedSuggestion(null);
              setShowAdd(false);
            });
          }}
        />
      ) : null}
      {detectedCreation.error ? (
        <DetectedRenewalSaveError message={detectedCreation.error} />
      ) : null}
      <RenewalFormWizard
        value={addForm}
        onChange={(patch) => setAddForm((currentValue) => ({ ...currentValue, ...patch }))}
        step={addStep}
        onStepChange={setAddStep}
        cards={cards || []}
        bankAccounts={bankAccounts || []}
        formInputStyle={formInputStyle}
        categorySelectOptions={categorySelectOptions}
        variant="add"
        submitLabel={pendingDetectedSuggestion ? `Add expense & link ${pendingDetectedSuggestion.transactionIds?.length || pendingDetectedSuggestion.occurrenceCount || 0} charges` : addToStackTarget ? "Add To Stack" : "Add Bill"}
        submitDisabled={detectedCreation.saving || (addStep === 2 && (!addForm.name.trim() || !addForm.amount))}
        onSubmit={() => { void addItem(); }}
        onCancel={() => {
          setAddToStackTarget(null);
          setAddForm(createEmptyRenewalFormState());
          setPendingDetectedSuggestion(null);
          setAddStep(0);
          setShowAdd(false);
          haptic.light();
        }}
      />
    </div>
    </ManualEntryDialog>
  ) : null;

  const stackOverlays = (
    <StackOverlays
      stackAssignment={stackAssignment}
      newStack={newStack}
      stackCardEdit={stackCardEdit}
      bulkCardEdit={bulkCardEdit}
      stackOptions={stackOptions}
      paymentOptions={paymentSelectOptions}
      onCloseStackAssignment={() => setStackAssignment(null)}
      onStageStackAssignment={(value) =>
        setStackAssignment((currentValue) => currentValue ? { ...currentValue, stagedValue: value } : currentValue)
      }
      onCreateStackFromAssignment={() => {
        if (!stackAssignment) return;
        setNewStack({ renewalIndex: stackAssignment.renewalIndex, name: "", color: T.accent.primary });
        setStackAssignment(null);
      }}
      onSaveStackAssignment={saveStackAssignment}
      onCloseNewStack={() => setNewStack(null)}
      onRenameNewStack={(name) => setNewStack((currentValue) => currentValue ? { ...currentValue, name } : currentValue)}
      onCreateCustomStack={createCustomStack}
      onCloseStackCardEdit={() => setStackCardEdit(null)}
      onStageStackCardEdit={(value) =>
        setStackCardEdit((currentValue) => currentValue ? { ...currentValue, stagedValue: value } : currentValue)
      }
      onSaveStackCardEdit={saveStackCardEdit}
      onCloseBulkCardEdit={() => setBulkCardEdit(null)}
      onStageBulkCardEdit={(value) =>
        setBulkCardEdit((currentValue) => currentValue ? { ...currentValue, stagedValue: value } : currentValue)
      }
      onToggleBulkCardBill={toggleBulkCardBill}
      onSaveBulkCardEdit={saveBulkCardEdit}
    />
  );
  const reviewingRenewalLedger = reviewingRenewalLedgerId
    ? (renewals || []).find((renewal) => renewal.id === reviewingRenewalLedgerId) || null
    : null;

  const negotiateSheetOverlay = (
    <NegotiationSheet
      sheet={negotiateSheet}
      proEnabled={proEnabled}
      navTo={navTo}
      onClose={() => setNegotiateSheet(null)}
      onShowPaywall={() => setShowPaywall(true)}
    />
  );

  const renewalDateActionOverlay = renewalDateAction
    ? createPortal(
        <RenewalDateActionSheet
          mode={renewalDateAction.mode}
          renewal={renewalDateAction.item}
          dateValue={renewalDateAction.dateValue}
          previewDate={
            renewalDateAction.mode === "restore"
              ? getProjectedRenewalNextDue(
                  reanchorRenewal((renewals || [])[renewalDateAction.renewalIndex] || renewalDateAction.item, renewalDateAction.dateValue),
                  renewalDateAction.dateValue
                ) || renewalDateAction.dateValue
              : renewalDateAction.dateValue
          }
          onDateChange={(dateValue) => setRenewalDateAction((currentValue) => currentValue ? { ...currentValue, dateValue } : currentValue)}
          onCancel={() => setRenewalDateAction(null)}
          onConfirm={confirmRenewalDateAction}
        />,
        document.body
      )
    : null;

  return (
    <>
      {useToolbarActions && toolbarSlot && hasRenewalContent ? createPortal(toolbarActionsNode, toolbarSlot) : null}
      <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", flex: 1, minHeight: 0, paddingTop: embedded ? 0 : undefined }}>
        <div style={{ width: "100%", maxWidth: hasRenewalContent || showAdd ? 1120 : EMPTY_STATE_STAGE_MAX_WIDTH, display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
          <div style={{ height: hasRenewalContent || showAdd ? (embedded ? 0 : 16) : 0 }} />

        <div
          style={{
            display: hasRenewalContent || showAdd ? "grid" : "flex",
            flexDirection: "column",
            gridTemplateColumns: "1fr",
            gap: T.spacing.md,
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
                gap: T.spacing.sm,
                minWidth: 0,
              }}
            >
              {hasRenewalContent ? (
                <StatusPanel
                  status={statusLine}
                  summary={statusSummary}
                  fallbackStatus="No recurring subscription load yet"
                  signals={topRenewalSignals}
                  signalLayout="compact-grid"
                  actions={useToolbarActions ? [] : statusActions}
                  actionAlignment="center"
                  presentation="flat"
                  summaryAfterStats={proUpsell}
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

        {proEnabled && detected && detected.length > 0 && (
          <DetectedSubscriptionsCard
            detected={detected}
            onReviewSuggestion={(suggestion) => {
              detectedDecisions.open(suggestion, "review");
            }}
            onNotRecurring={(suggestion) => {
              detectedDecisions.open(suggestion, "not_recurring");
            }}
          />
        )}

        {detectedDecisions.suggestion ? (
          <DetectedSuggestionDecisionDialog
            suggestion={detectedDecisions.suggestion}
            renewals={renewals || []}
            intent={detectedDecisions.intent}
            saving={detectedDecisions.saving}
            error={detectedDecisions.error}
            onClose={detectedDecisions.close}
            onCreateNew={() => {
              const suggestion = detectedDecisions.suggestion;
              if (!suggestion) return;
              const draft = buildDetectedSubscriptionDraft(suggestion, cards || [], bankAccounts || []);
              if (!draft) return;
              detectedDecisions.close();
              openAddReviewDraft(draft, suggestion);
            }}
            onOneTime={detectedDecisions.dismissLane}
            onDismiss={detectedDecisions.dismissEvidence}
            onAlreadyTracked={detectedDecisions.linkSelectedRenewal}
          />
        ) : null}
        {activeExpectedChargeReview ? (
          <ExpectedChargeReviewDialog
            candidate={activeExpectedChargeReview}
            saving={expectedChargeReviewSaving}
            error={expectedChargeReviewError}
            onClose={() => {
              setExpectedChargeReviewError(null);
              setReviewingExpectedCharge(null);
            }}
            onCancelled={() => {
              cancelRenewal(
                activeExpectedChargeReview.renewal as GroupedRenewalItem,
                activeExpectedChargeReview.renewalIndex
              );
            }}
            onPaused={() => {
              const candidate = activeExpectedChargeReview;
              setExpectedChargeReviewError(null);
              setReviewingExpectedCharge(null);
              openPauseRenewal(
                {
                  ...candidate.renewal,
                  nextDue: candidate.expectedDate,
                  originalIndex: candidate.renewalIndex,
                },
                candidate.renewalIndex
              );
            }}
            onReviewLedger={() => {
              setExpectedChargeReviewError(null);
              setReviewingExpectedCharge(null);
              navTo("portfolio", {
                portfolioView: "ledger",
                ledgerFilter: { type: "browse" },
              });
            }}
            onWaived={() => {
              void recordExpectedChargeReview(activeExpectedChargeReview, "waived");
            }}
            onStillExpected={() => {
              void recordExpectedChargeReview(activeExpectedChargeReview, "still_expected");
            }}
          />
        ) : null}
        {reviewingRenewalLedger ? (
          <RenewalLedgerLinkDrawer
            renewal={reviewingRenewalLedger}
            result={renewalLedgerLinks.matches}
            links={renewalLedgerLinks.links}
            storeHealthy={renewalLedgerLinks.storeHealthy}
            privacyMode={privacyMode}
            onClose={() => setReviewingRenewalLedgerId(null)}
            onViewLedger={() => {
              const renewalId = reviewingRenewalLedger.id;
              setReviewingRenewalLedgerId(null);
              navTo("portfolio", { portfolioView: "ledger", ledgerFilter: { type: "expense", renewalId } });
            }}
          />
        ) : null}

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
                  <EmptyStateActionRail>
                    <EmptyStateActionButton
                      icon={<Plus size={14} strokeWidth={2.4} />}
                      onClick={() => {
                        setAddForm(createEmptyRenewalFormState());
                        setAddStep(0);
                        setPendingDetectedSuggestion(null);
                        setShowAdd(true);
                      }}
                    >
                      Add an Expense
                    </EmptyStateActionButton>
                  </EmptyStateActionRail>
                  <EmptyStateDemoAction onDemoAudit={onDemoAudit} demoActive={isDemo} />
                </div>
              }
              teachingHint="Tip: Catalyst auto-detects most bills if you connect your bank."
            />
          </EmptyStateTopAnchor>
        ) : null}

        {hasRenewalContent ? auditSnapshotNote : null}

        {hasRenewalContent && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: T.spacing.md,
            marginBottom: T.spacing.xs,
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

        {savingsOutcomeError ? (
          <div role="alert" aria-live="polite">
            <SignalCard
              compact
              severity={savingsOutcomeError === SAVINGS_OUTCOME_SHADOW_ERROR ? "warning" : "critical"}
              title={savingsOutcomeError === SAVINGS_OUTCOME_READ_ERROR
                ? "Savings History Couldn’t Be Verified"
                : savingsOutcomeError === SAVINGS_OUTCOME_SHADOW_ERROR
                  ? "Savings Sync Needs Attention"
                  : "Savings Save Status Couldn’t Be Verified"}
              description={savingsOutcomeError}
              {...(savingsOutcomeError === SAVINGS_OUTCOME_READ_ERROR || savingsOutcomeError === SAVINGS_OUTCOME_SHADOW_ERROR
                ? { actionLabel: "Retry", onAction: retrySavingsOutcomes }
                : { onDismiss: clearSavingsOutcomeError })}
            />
          </div>
        ) : null}

        {hasRenewalContent ? (
          <SavingsSection
            opportunities={unresolvedSavingsOpportunities}
            outcomes={savingsOutcomes}
            renewals={renewals}
            privacyMode={privacyMode}
            expanded={savingsExpanded}
            onExpandedChange={setSavingsExpanded}
            focusedOpportunityId={focusedSavingsOpportunityId}
            onManageOpportunity={manageSavingsOpportunity}
            canManageOpportunity={canManageSavingsOpportunity}
            onNegotiateOpportunity={openSavingsNegotiation}
            canNegotiateOpportunity={canNegotiateSavingsOpportunity}
            onRecordNegotiatedOpportunity={recordNegotiatedSavings}
            onCancelOpportunity={(opportunity) => {
              const renewal = getRenewalForSavingsOpportunity(opportunity);
              if (renewal) cancelRenewal(renewal as GroupedRenewalItem, opportunity.renewalIndex, opportunity);
            }}
          />
        ) : null}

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
              const stackCardEditable = getStackCardEditableIndexes(stack.id).length > 0;
              return (
                <SubscriptionRow
                  key={stack.id}
                  merchantName={stack.parentName}
                  amount={stack.total}
                  cadence={`Monthly run rate · ${stack.childCount} ${stack.childCount === 1 ? "subscription" : "subscriptions"}`}
	                  nextRenewalDate={getStackScheduleSummary(stack.children)}
	                  variant="flat"
	                  collapsible
	                  expanded={expanded}
                  onToggleExpanded={toggleStack}
                  showEditAction={false}
                  onEdit={() => {}}
                  onAddToStack={() => openAddSubscription(stackAddTarget)}
                  {...(stackCardEditable ? { onEditCard: () => openStackCardEdit(stack.id, stack.parentName) } : {})}
	                  overflowLabels={{ addToStack: "Add Bill", editCard: "Edit Associated Card" }}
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
                          const childToday = new Date().toISOString().slice(0, 10);
                          const childSkipped = isSkippedRenewal(child);
                          const childPaused = isRenewalPaused(child, childToday);
                          const childEffectiveAmount = getRenewalEffectiveAmount(child, child.nextDue || childToday);
                          const childPaymentState = resolveRenewalPaymentState(child, cards || [], bankAccounts || []);
                          const childPaymentValue = getRenewalPaymentOptionValue(childPaymentState);
                          const childPaymentOption = paymentOptions.find((option) => option.value === childPaymentValue) || null;
                          const childPaymentLabel = cleanRenewalPaymentLabel(childPaymentOption?.label || childPaymentState.chargedTo || "");
                          const childNegotiableMerchant = child.isCancelled || child.isExpired || child.isCardAF ? null : getNegotiableMerchant(child.name);
                          const childBillRewardRecommendation = !child.isCardAF && !child.isCancelled && !child.isExpired && (cards || []).length > 0
                            ? buildBillRewardRecommendation({
                                bill: {
                                  name: child.name,
                                  amount: childEffectiveAmount,
                                  category: child.category || null,
                                  chargedTo: child.chargedTo || null,
                                  chargedToId: child.chargedToId || null,
                                  nextDue: child.nextDue || null,
                                },
                                cards: cards || [],
                                customValuations,
                                activeOffers: rewardDecisionContext.activeOffers,
                                signupBonusProgress: rewardDecisionContext.signupBonusProgress,
                                cardIncentives: rewardDecisionContext.cardIncentives,
                              })
                            : null;
                          const childRecommendation = getVisibleRenewalRecommendation({
                            recommendation: childBillRewardRecommendation,
                            showBestCards: showBestCardChip,
                          });
                          return (
                          <div
                            key={`${stack.id}-${child.originalIndex ?? child.name}`}
                            data-renewal-review-key={getSignalReviewKey(child)}
                            style={{ minWidth: 0 }}
                          >
                          {editing === childIndex ? (
                            renderRenewalEditForm(childIndex, child.name)
                          ) : (
                          <SubscriptionRow
                            variant="flat-child"
                            merchantName={child.name}
                            amount={childEffectiveAmount}
                            cadence={child.stackReviewRequired ? `${getCompactRenewalCadence(child)} · review` : getCompactRenewalCadence(child)}
                            paymentMethod={childPaymentLabel || "No payment method"}
                            nextRenewalDate={child.nextDue ? formatRenewalDueDate(child.nextDue) : "No date"}
                            {...(childPaused ? {
                              signal: {
                                severity: "warning" as SignalSeverity,
                                title: "Paused",
                                description: child.pausedUntil || child.nextActiveRenewalDate
                                  ? `Paused - resumes ${formatRenewalDueDate(child.pausedUntil || child.nextActiveRenewalDate || "")}`
                                  : "Paused renewal",
                              },
                            } : childSkipped ? { signal: { severity: "warning" as SignalSeverity, title: "Skipped Renewal", description: buildSkippedLabel(child) } } : {})}
                            {...(childRecommendation?.reasoning ? { recommendationReasoning: childRecommendation.reasoning } : {})}
                            {...(childRecommendation ? { recommendationTone: childRecommendation.tone } : {})}
                            {...(childRecommendation?.bestCardCallout ? { bestCardCallout: childRecommendation.bestCardCallout } : {})}
                            collapsible
                            expanded={Boolean(expandedSignalRows[getRenewalExpansionKey(child)])}
                            onToggleExpanded={() => setExpandedSignalRows((currentValue) => ({
                              ...currentValue,
                              [getRenewalExpansionKey(child)]: !currentValue[getRenewalExpansionKey(child)],
                            }))}
                            toggleLabel={`${expandedSignalRows[getRenewalExpansionKey(child)] ? "Collapse" : "Expand"} ${child.name} details`}
                            onEdit={() => startEdit(child, childIndex)}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired && !childPaused && !isOneTimeExpense(child) ? { onSkip: () => {
                              if (childSkipped) resumeSkippedRenewal(child, childIndex);
                              else skipRenewal(child, childIndex);
                            } } : {})}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired && !childSkipped && !childPaused && !isOneTimeExpense(child) ? { onPause: () => openPauseRenewal(child, childIndex) } : {})}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired ? { onChangeStack: () => openStackAssignment(child, childIndex) } : {})}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired && child.id ? { onLinkLedger: () => setReviewingRenewalLedgerId(String(child.id)) } : {})}
                            {...(childIsUserRenewal && !child.isCardAF && !child.isCancelled && !child.isExpired ? { onCancel: () => cancelRenewal(child, childIndex) } : {})}
                            {...(childIsUserRenewal && !child.isCardAF ? { onDelete: () => { void removeItem(child, childIndex); } } : {})}
                            overflowLabels={{
                              skip: childSkipped ? "Resume Now" : "Skip Next Renewal",
                              pause: "Pause Until...",
                              changeStack: "Choose Stack",
                              linkLedger: "Link to Ledger",
                              restore: "Restore Expense",
                              cancel: "Cancel Subscription",
                              delete: "Delete Subscription",
                            }}
                          >
                            {expandedSignalRows[getRenewalExpansionKey(child)] ? (
                              <RenewalSpendDetail
                                renewal={child}
                                transactions={ledgerTransactions}
                                privacyMode={privacyMode}
                                onSetStartDate={() => startEdit(child, childIndex, 1)}
                                matchResult={renewalLedgerLinks.matches}
                                ledgerReady={renewalLedgerLinks.ledgerState.ready}
                                ledgerStale={renewalLedgerLinks.ledgerState.stale}
                                ledgerLoading={renewalLedgerLinks.ledgerState.loading}
                                lastSyncedAt={renewalLedgerLinks.ledgerState.lastSyncedAt}
                                ledgerCoverageComplete={renewalLedgerLinks.ledgerState.coverageComplete}
                                linkRecord={renewalLedgerLinks.links.store.byRenewalId[String(child.id || "")] || null}
                                storeHealthy={renewalLedgerLinks.storeHealthy}
                                onReviewMatches={() => setReviewingRenewalLedgerId(String(child.id || ""))}
                                onViewLedger={() => navTo("portfolio", { portfolioView: "ledger", ledgerFilter: { type: "expense", renewalId: child.id } })}
                                onUpdateTrackedPrice={(amount, effectiveAt) => updateTrackedPrice(String(child.id || ""), amount, effectiveAt)}
                                {...(childNegotiableMerchant ? { onOpenNegotiation: () => { openRenewalNegotiation(child); } } : {})}
                              />
                            ) : null}
                          </SubscriptionRow>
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
                  const annualFeeCard = item.isCardAF && item.linkedCardId
                    ? cardsById.get(String(item.linkedCardId)) || null
                    : null;

                  const today = new Date().toISOString().slice(0, 10);
                  const skipped = isSkippedRenewal(item);
                  const paused = isRenewalPaused(item, today);
                  const oneTimeExpense = isOneTimeExpense(item);
                  const effectiveAmount = getRenewalEffectiveAmount(item, item.nextDue || today);
                  const negotiableMerchant = item.isCancelled || item.isExpired || item.isCardAF ? null : getNegotiableMerchant(item.name);
                  const itemPaymentState = resolveRenewalPaymentState(item, cards || [], bankAccounts || []);
                  const itemPaymentValue = getRenewalPaymentOptionValue(itemPaymentState);
                  const itemPaymentOption = paymentOptions.find((option) => option.value === itemPaymentValue) || null;
                  const itemPaymentDisplayLabel = itemPaymentOption?.label || "";
                  const compactPaymentDisplayLabel = cleanRenewalPaymentLabel(itemPaymentDisplayLabel);
                  const billRewardRecommendation = !item.isCardAF && !item.isCancelled && !item.isExpired && (cards || []).length > 0
                    ? buildBillRewardRecommendation({
                        bill: {
                          name: item.name,
                          amount: effectiveAmount,
                          category: item.category || null,
                          chargedTo: item.chargedTo || null,
                          chargedToId: item.chargedToId || null,
                          nextDue: item.nextDue || null,
                        },
                        cards: cards || [],
                        customValuations,
                        activeOffers: rewardDecisionContext.activeOffers,
                        signupBonusProgress: rewardDecisionContext.signupBonusProgress,
                        cardIncentives: rewardDecisionContext.cardIncentives,
                      })
                    : null;
                  const rowSignalKeys = itemSignalKeys(item);
                  const rowSignals = rowSignalKeys.flatMap((key) => rowSignalsByKey.get(key) || []);
                  const firstRowSignal = rowSignals[0];
                  const rowSignal = paused
                    ? {
                        severity: "warning" as SignalSeverity,
                        title: "Paused",
                        description: item.pausedUntil || item.nextActiveRenewalDate
                          ? `Paused - resumes ${formatRenewalDueDate(item.pausedUntil || item.nextActiveRenewalDate || "")}`
                          : "Paused renewal",
                        kind: "paused",
                      }
                    : skipped
                    ? {
                        severity: "warning" as SignalSeverity,
                        title: "Skipped Renewal",
                        description: buildSkippedLabel(item),
                        kind: "skipped",
                      }
                    : firstRowSignal
                      ? {
                          severity: firstRowSignal.severity,
                          title: firstRowSignal.title,
                          description: firstRowSignal.description,
                          kind: firstRowSignal.kind,
                          dense: true,
                          flatActions: true,
                          onDismiss: () => dismissAuditSignal(firstRowSignal.id),
                        }
                      : undefined;
                  const rowExpanded = rowSignalKeys.some((key) => expandedSignalRows[key]) || Boolean(expandedSignalRows[itemKey] || expandedSignalRows[itemExpansionKey]);
                  const visibleRecommendation = getVisibleRenewalRecommendation({
                    recommendation: billRewardRecommendation,
                    showBestCards: showBestCardChip,
                  });
                  const showStackControls = rowExpanded && isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired && !paused;
                  const rowDetail = (
                    <div style={{ display: "grid", gap: T.spacing.xs }}>
                      {skipped ? (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.sm, flexWrap: "wrap" }}>
                          <span style={{ color: T.status.amber, fontSize: T.type.sm.fontSize, fontWeight: 850 }}>
                            {buildSkippedLabel(item)}
                          </span>
                          <Button variant="tertiary" size="small" onClick={() => resumeSkippedRenewal(item, renewalIndex)}>
                            Resume now
                          </Button>
                        </div>
                      ) : null}
                      {paused ? (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.sm, flexWrap: "wrap" }}>
                          <span style={{ color: T.status.amber, fontSize: T.type.sm.fontSize, fontWeight: 850 }}>
                            {item.pausedUntil || item.nextActiveRenewalDate ? `Paused - resumes ${formatRenewalDueDate(item.pausedUntil || item.nextActiveRenewalDate || "")}` : "Paused renewal"}
                          </span>
                          <Button variant="tertiary" size="small" onClick={() => openRestoreRenewal(item, renewalIndex)}>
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
                              dense
                              flatActions
                              severity={signal.severity}
                              title={signal.title}
                              description={signal.description}
                              onDismiss={() => dismissAuditSignal(signal.id)}
                            />
                          ))}
                        </div>
                      ) : null}
                      {showStackControls ? (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.xs, flexWrap: "wrap" }}>
                          <span style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850 }}>
                            Stack grouping
                          </span>
                          <button
                            type="button"
                            onClick={() => openStackAssignment(item, renewalIndex)}
                            style={{ minHeight: 26, padding: "0 4px", border: "none", borderRadius: 0, background: "transparent", color: T.accent.primary, fontFamily: T.font.sans, fontSize: 11, fontWeight: 900, cursor: "pointer" }}
                          >
                            {item.stackParentName ? `Current: ${item.stackParentName}` : "Choose Stack"}
                          </button>
                        </div>
                      ) : null}
                      {rowExpanded && item.source ? (
                        <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight }}>
                          {item.source}
                        </div>
                      ) : null}
                      {rowExpanded ? (
                        <RenewalSpendDetail
                          renewal={item}
                          transactions={ledgerTransactions}
                          privacyMode={privacyMode}
                          onSetStartDate={item.isCardAF ? openVault : () => startEdit(item, renewalIndex, 1)}
                          matchResult={renewalLedgerLinks.matches}
                          ledgerReady={renewalLedgerLinks.ledgerState.ready}
                          ledgerStale={renewalLedgerLinks.ledgerState.stale}
                          ledgerLoading={renewalLedgerLinks.ledgerState.loading}
                          lastSyncedAt={renewalLedgerLinks.ledgerState.lastSyncedAt}
                          ledgerCoverageComplete={renewalLedgerLinks.ledgerState.coverageComplete}
                          linkRecord={renewalLedgerLinks.links.store.byRenewalId[String(item.id || "")] || null}
                          storeHealthy={renewalLedgerLinks.storeHealthy}
                          onReviewMatches={() => setReviewingRenewalLedgerId(String(item.id || ""))}
                          onViewLedger={() => navTo("portfolio", { portfolioView: "ledger", ledgerFilter: { type: "expense", renewalId: item.id } })}
                          onUpdateTrackedPrice={(amount, effectiveAt) => updateTrackedPrice(String(item.id || ""), amount, effectiveAt)}
                          {...(negotiableMerchant ? { onOpenNegotiation: () => { openRenewalNegotiation(item); } } : {})}
                        />
                      ) : null}
                    </div>
                  );

                  return (
                    <div
                      key={itemKey}
                      data-renewal-row-shell="true"
                      data-renewal-review-key={itemExpansionKey}
                      style={{
                        padding: `${T.spacing.xs}px 0`,
                        borderTop: i === 0 ? "none" : `1px solid ${T.border.subtle}`,
                        opacity: skipped || paused ? 0.72 : 1,
                        // 'backwards' (not 'both') fill: a forwards-filling
                        // transform animation leaves this wrapper a permanent
                        // stacking context in Chrome, which traps the row's
                        // "..." menu underneath later rows (device QA, build 71).
                        animation: `fadeInUp .25s ease-out ${Math.min(i * 0.03, 0.3)}s backwards`,
                      }}
                    >
                      {editing === renewalIndex ? (
                        renderRenewalEditForm(renewalIndex, item.name)
                      ) : (
                        <SubscriptionRow
                          merchantName={item.name}
                          amount={effectiveAmount}
                          {...(annualFeeCard
                            ? {
                                visualIdentifier: annualFeeCard.institution || annualFeeCard.issuer || annualFeeCard.name,
                                visualKind: "institution" as const,
                                visualFallback: annualFeeCard.institution || annualFeeCard.issuer || annualFeeCard.name,
                              }
                            : {})}
                          cadence={getCompactRenewalCadence(item)}
                          paymentMethod={compactPaymentDisplayLabel || itemPaymentDisplayLabel || "No payment method"}
                          nextRenewalDate={item.nextDue ? formatRenewalDueDate(item.nextDue) : item.isCardAF ? "Due date needed" : "No date"}
                          stackName={getVisibleStackName(item.name, item.stackParentName)}
                          {...(rowSignal ? { signal: rowSignal } : {})}
                          {...(visibleRecommendation?.reasoning ? { recommendationReasoning: visibleRecommendation.reasoning } : {})}
                          {...(visibleRecommendation ? { recommendationTone: visibleRecommendation.tone } : {})}
                          {...(visibleRecommendation?.bestCardCallout ? { bestCardCallout: visibleRecommendation.bestCardCallout } : {})}
	                          collapsible
	                          expanded={rowExpanded}
	                          onToggleExpanded={() => setExpandedSignalRows((currentValue) => {
	                            const nextValue = { ...currentValue };
	                            for (const key of rowSignalKeys) delete nextValue[key];
	                            nextValue[itemExpansionKey] = !rowExpanded;
	                            return nextValue;
	                          })}
	                          toggleLabel={`${rowExpanded ? "Collapse" : "Expand"} ${item.name} details`}
	                          variant="flat"
	                          divider="none"
	                          inset="flush"
                          onEdit={item.isCardAF ? openVault : () => startEdit(item, renewalIndex)}
                          overflowLabels={{
                            edit: item.isCardAF ? "Edit Card in Vault" : "Edit",
                            skip: skipped ? "Resume Now" : "Skip Next Renewal",
                            pause: "Pause Until...",
                            changeStack: "Choose Stack",
                            linkLedger: "Link to Ledger",
                            restore: paused ? "Resume Now" : oneTimeExpense && item.isExpired ? "Log Again" : "Restore Expense",
                            cancel: "Cancel Subscription",
                            delete: oneTimeExpense ? "Delete Expense" : "Delete Subscription",
                          }}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired && !paused && !oneTimeExpense ? { onSkip: () => {
                            if (skipped) {
                              resumeSkippedRenewal(item, renewalIndex);
                            } else {
                              skipRenewal(item, renewalIndex);
                            }
                          } } : {})}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired && !skipped && !paused && !oneTimeExpense ? { onPause: () => openPauseRenewal(item, renewalIndex) } : {})}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired && !paused ? { onChangeStack: () => openStackAssignment(item, renewalIndex) } : {})}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired && item.id ? { onLinkLedger: () => setReviewingRenewalLedgerId(String(item.id)) } : {})}
                          {...(isUserRenewal && !item.isCardAF && (paused || item.isCancelled || item.archivedAt || item.isExpired) ? { onRestore: () => openRestoreRenewal(item, renewalIndex) } : {})}
                          {...(isUserRenewal && !item.isCardAF && !item.isCancelled && !item.isExpired && !oneTimeExpense ? { onCancel: () => cancelRenewal(item, renewalIndex) } : {})}
                          {...(isUserRenewal && !item.isCardAF ? { onDelete: () => { void removeItem(item, renewalIndex); } } : {})}
	                          {...(skipped || paused ? { style: { opacity: 0.8 } } : {})}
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

      {stackOverlays}
      {renewalDateActionOverlay}
      {negotiateSheetOverlay}
    </>
  );
});
