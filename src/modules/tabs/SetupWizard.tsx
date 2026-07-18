import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BankAccount, BigTicketItem, Card, CatalystCashConfig, IncomeSource, NonCardDebt, OnboardingProfile, Renewal, SavingsGoal, UserIntentId } from "../../types/index.js";
import { T } from "../constants.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSecurity } from "../contexts/SecurityContext.js";
import { DEFAULT_THEME_MODE, useSettings, type ThemeMode } from "../contexts/SettingsContext.js";
import { deriveEmptyDashboardSetupState } from "../dashboard/emptyDashboardModel.js";
import { assessPlanPreviewQuality, buildPreviewItems, createPlanBaseline, PLAN_BASELINE_KEY } from "../dashboard/yourPlanModel.js";
import { setActiveCurrencyCode } from "../currency.js";
import { createTelemetryExposureId, trackFunnel, trackInteraction } from "../funnelAnalytics.js";
import { sanitizeManualInvestmentHoldings } from "../investmentHoldings.js";
import type { WizardModuleId } from "../onboarding/intents.js";
import { SETUP_SAMPLE_PREVIEW_KEY } from "../onboarding/samplePreview.js";
import { AI_PROVIDERS } from "../providers.js";
import { getSecretStorageStatus, setSecureItem } from "../secureStore.js";
import { getCurrentTier, getPreferredModelForTier, normalizeModelForTier, shouldShowGating } from "../subscription.js";
import { useToast } from "../Toast.js";
import { db } from "../utils.js";
import { scheduleWinbackNotifications } from "../winbackNotifications.js";
import {
  LazyPageCards, LazyPageDebts, LazyPageDone, LazyPageImport, LazyPageIntent, LazyPagePass1, LazyPagePass2,
  LazyPagePass3, LazyPagePlanPreview, LazyPageProfile, LazyPageSafety, LazyPageSubscriptions, LazyPageTrialOffer, LazyPageWealth,
} from "./setupWizard/lazyPages.js";
import { buildWizardFlow, clampWizardStep, findWizardPageIndex, getWizardDisplayProgress, getWizardModules, getWizardStagePosition, type WizardPageId } from "./setupWizard/flow.js";
import { WizardContent, WizardPageHeader, WizardShell, WizardTopBar } from "./setupWizard/layout.js";
import { PageWelcome } from "./setupWizard/PageWelcome.js";
import { useOptimisticTrialOfferVisibility } from "./setupWizard/useOptimisticTrialOfferVisibility.js";
import {
  buildPersonalRuleSeed, buildPreviewFinancialConfig, createInitialAiState, createInitialIncomeState, createInitialSecurityState, createInitialSpendingState, parseSetupWizardDraft,
  type NavigationContextValue, type SecurityContextValue, type SetupWizardAiState, type SetupWizardCombinedData, type SetupWizardIncomeState, type SetupWizardSecurityState, type SetupWizardSpendingState, type SetupWizardUpdate, type ToastApi,
} from "./setupWizard/state.js";
import type { SetupValueOrigins } from "./setupWizard/setupDefaults.js";
export type { SetupWizardAiState, SetupWizardCombinedData, SetupWizardIncomeState, SetupWizardSecurityState, SetupWizardSpendingState, SetupWizardUpdate } from "./setupWizard/state.js";

interface ProviderModel {
  id: string;
  defaultModel: string;
  keyStorageKey?: string | null;
}
const typedProviders = AI_PROVIDERS as ProviderModel[];
const SETUP_WIZARD_DRAFT_KEY = "setup-wizard-draft";
const SETUP_VALUE_ORIGINS_KEY = "setup-value-origins";

interface SetupWizardProps {
  onPreviewSample?: () => Promise<void> | void;
}

type SetupValueOriginTools = typeof import("./setupWizard/setupDefaults.js");

export default function SetupWizard({ onPreviewSample }: SetupWizardProps) {
  const { setAppPasscode, setIsLocked, updateAppLockPolicy } =
    useSecurity() as SecurityContextValue;
  const { setOnboardingComplete, navTo } = useNavigation() as NavigationContextValue;
  const { themeMode, setThemeMode, setFinancialConfig, setPersonalRules } = useSettings();
  const [userHasUnlockedProAccess, setUserHasUnlockedProAccess] = useState<boolean>(false);
  const toast = useToast() as ToastApi;

  // Track setup start once when component mounts
  useEffect(() => {
    void trackFunnel("setup_started");
  }, []);

  const {
    isPortfolioReady,
    setCards: setContextCards,
    setBankAccounts: setContextBankAccounts,
    setRenewals: setContextRenewals,
  } = usePortfolio();

  const [step, setStep] = useState<number>(0);
  const [fastTrack, setFastTrack] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [draftSaveState, setDraftSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const trialEligible = useOptimisticTrialOfferVisibility(shouldShowGating());
  const [trialDeferred, setTrialDeferred] = useState<boolean>(false);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [renewals, setRenewals] = useState<Renewal[]>([]);
  const [nonCardDebts, setNonCardDebts] = useState<NonCardDebt[]>([]);
  const [savingsGoal, setSavingsGoal] = useState<SavingsGoal | null>(null);
  const [incomeSources, setIncomeSources] = useState<IncomeSource[]>([]);
  const [bigTicketItems, setBigTicketItems] = useState<BigTicketItem[]>([]);
  const [creditScore, setCreditScore] = useState<string>("");
  const [profile, setProfile] = useState<OnboardingProfile | null>(null);
  const [selectedPlanActionId, setSelectedPlanActionId] = useState<UserIntentId | null>(null);
  const entryMode = fastTrack ? "quick" : "full";
  const prefersReducedMotion =
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const draftSaveWarningShownRef = useRef(false);
  const draftSaveSequenceRef = useRef(0);
  const draftWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const onboardingExposureIdRef = useRef(createTelemetryExposureId());

  const [income, setIncome] = useState<SetupWizardIncomeState>(createInitialIncomeState);
  const [spending, setSpending] = useState<SetupWizardSpendingState>(createInitialSpendingState);
  const [ai, setAi] = useState<SetupWizardAiState>(() =>
    createInitialAiState(getPreferredModelForTier(shouldShowGating() ? "free" : "pro"))
  );
  const [security, setSecurity] = useState<SetupWizardSecurityState>(createInitialSecurityState);
  const [valueOrigins, setValueOrigins] = useState<SetupValueOrigins>({});
  const valueOriginsRef = useRef(valueOrigins);
  const replaceValueOrigins = useCallback((nextOrigins: SetupValueOrigins): void => {
    valueOriginsRef.current = nextOrigins;
    setValueOrigins(nextOrigins);
  }, []);
  const hasPremiumAiAccess = userHasUnlockedProAccess || !shouldShowGating();
  const previewFinancialConfig = useMemo(
    () => buildPreviewFinancialConfig({
      income,
      spending,
      nonCardDebts,
      savingsGoal,
      incomeSources,
      bigTicketItems,
      creditScore,
      profile,
    }),
    [bigTicketItems, creditScore, income, incomeSources, nonCardDebts, profile, savingsGoal, spending]
  );
  const previewItems = useMemo(
    () => buildPreviewItems({ profile, financialConfig: previewFinancialConfig, cards, renewals }),
    [cards, previewFinancialConfig, profile, renewals]
  );
  const previewQuality = useMemo(() => assessPlanPreviewQuality(previewItems), [previewItems]);
  const selectedStepComplete = useMemo(
    () => deriveEmptyDashboardSetupState({
      bankAccounts,
      cards,
      renewals,
      financialConfig: previewFinancialConfig,
      checklistIntentId: selectedPlanActionId,
    }).intentChecklistSteps[0]?.done ?? false,
    [bankAccounts, cards, previewFinancialConfig, renewals, selectedPlanActionId]
  );
  const trialOfferEligible = trialEligible && previewQuality.personalValueReady;
  const flow = useMemo(
    () => buildWizardFlow(profile, entryMode, { trialEligible: trialOfferEligible }),
    [entryMode, profile, trialOfferEligible]
  );
  const applySetupDraft = useCallback((draft: unknown, originTools: SetupValueOriginTools): boolean => {
    const parsedDraft = parseSetupWizardDraft(draft, { trialEligible: trialOfferEligible });
    if (!parsedDraft) return false;
    const {
      candidate,
      draftProfile,
      draftFastTrack,
      draftStep,
      draftIncome,
      draftSpending,
      selectedPlanActionId: draftSelectedPlanActionId,
    } = parsedDraft;
    setIncome((prev) => ({ ...prev, ...draftIncome }));
    setSpending((prev) => ({ ...prev, ...draftSpending }));
    setFastTrack(draftFastTrack);
    setProfile(draftProfile);
    setSelectedPlanActionId(draftSelectedPlanActionId);
    setTrialDeferred(parsedDraft.trialDeferred);
    // The draft's persisted origins are the truthful provenance source. A
    // blanket "restored" over every populated draft field would relabel this
    // session's untouched recommended/device defaults as restored user data.
    replaceValueOrigins({
      ...originTools.createInitialValueOrigins(),
      ...valueOriginsRef.current,
      ...originTools.sanitizeSetupValueOrigins(candidate.valueOrigins),
    });
    if (parsedDraft.exposureId) onboardingExposureIdRef.current = parsedDraft.exposureId;
    if (Array.isArray(candidate.bankAccounts)) setBankAccounts(candidate.bankAccounts as BankAccount[]);
    if (Array.isArray(candidate.cards)) setCards(candidate.cards as Card[]);
    if (Array.isArray(candidate.renewals)) setRenewals(candidate.renewals as Renewal[]);
    if (Array.isArray(candidate.nonCardDebts)) setNonCardDebts(candidate.nonCardDebts as NonCardDebt[]);
    if (candidate.savingsGoal && typeof candidate.savingsGoal === "object" && !Array.isArray(candidate.savingsGoal)) setSavingsGoal(candidate.savingsGoal as SavingsGoal);
    if (Array.isArray(candidate.incomeSources)) setIncomeSources(candidate.incomeSources as IncomeSource[]);
    if (Array.isArray(candidate.bigTicketItems)) setBigTicketItems(candidate.bigTicketItems as BigTicketItem[]);
    if (typeof candidate.creditScore === "string") setCreditScore(candidate.creditScore);
    setStep(draftStep);
    return true;
  }, [replaceValueOrigins, trialOfferEligible]);
  const persistSetupDraft = useCallback(
    (overrides: Partial<{
      step: number;
      fastTrack: boolean;
      profile: OnboardingProfile | null;
      income: SetupWizardIncomeState;
      spending: SetupWizardSpendingState;
      bankAccounts: BankAccount[];
      cards: Card[];
      renewals: Renewal[];
      nonCardDebts: NonCardDebt[];
      savingsGoal: SavingsGoal | null;
      incomeSources: IncomeSource[];
      bigTicketItems: BigTicketItem[];
      creditScore: string;
      selectedPlanActionId: UserIntentId | null;
      pageId: WizardPageId;
      trialDeferred: boolean;
      valueOrigins: SetupValueOrigins;
    }> = {}) => {
      const draftProfile = overrides.profile ?? profile;
      const draftFastTrack = overrides.fastTrack ?? fastTrack;
      const draftFlow = buildWizardFlow(draftProfile, draftFastTrack ? "quick" : "full", { trialEligible: trialOfferEligible });
      const draftStep = clampWizardStep(draftFlow, overrides.step ?? step);
      const draft = {
        step: draftStep,
        pageId: overrides.pageId ?? draftFlow[draftStep]?.id,
        fastTrack: draftFastTrack,
        profile: draftProfile,
        flowModuleIds: getWizardModules(draftProfile),
        income: overrides.income ?? income,
        spending: overrides.spending ?? spending,
        bankAccounts: overrides.bankAccounts ?? bankAccounts,
        cards: overrides.cards ?? cards,
        renewals: overrides.renewals ?? renewals,
        nonCardDebts: overrides.nonCardDebts ?? nonCardDebts,
        savingsGoal: overrides.savingsGoal ?? savingsGoal,
        incomeSources: overrides.incomeSources ?? incomeSources,
        bigTicketItems: overrides.bigTicketItems ?? bigTicketItems,
        creditScore: overrides.creditScore ?? creditScore,
        selectedPlanActionId: overrides.selectedPlanActionId ?? selectedPlanActionId,
        exposureId: onboardingExposureIdRef.current,
        trialDeferred: overrides.trialDeferred ?? trialDeferred,
        valueOrigins: overrides.valueOrigins ?? valueOriginsRef.current,
        updatedAt: new Date().toISOString(),
      };
      const sequence = ++draftSaveSequenceRef.current;
      setDraftSaveState("saving");
      const operation = draftWriteQueueRef.current
        .catch(() => undefined)
        .then(() => db.set(SETUP_WIZARD_DRAFT_KEY, draft))
        .then(() => undefined);
      draftWriteQueueRef.current = operation.catch(() => undefined);
      void operation
        .then(() => {
          if (sequence === draftSaveSequenceRef.current) setDraftSaveState("saved");
        })
        .catch(() => {
          if (sequence !== draftSaveSequenceRef.current) return;
          setDraftSaveState("error");
          if (draftSaveWarningShownRef.current) return;
          draftSaveWarningShownRef.current = true;
          toast.error?.("Setup changes could not be saved locally. Keep this screen open and try again.");
        });
    },
    [bankAccounts, bigTicketItems, cards, creditScore, fastTrack, income, incomeSources, nonCardDebts, profile, renewals, savingsGoal, selectedPlanActionId, spending, step, toast, trialDeferred, trialOfferEligible]
  );
  const clearSetupDraft = useCallback(async (): Promise<void> => {
    const sequence = ++draftSaveSequenceRef.current;
    const operation = draftWriteQueueRef.current
      .catch(() => undefined)
      .then(() => db.del(SETUP_WIZARD_DRAFT_KEY))
      .then(() => undefined);
    draftWriteQueueRef.current = operation.catch(() => undefined);
    await operation;
    if (sequence === draftSaveSequenceRef.current) setDraftSaveState("idle");
  }, []);

  const hydrateWizardFromStorage = useCallback(
    async (options: { syncContexts?: boolean } = {}): Promise<void> => {
      const [
        config,
        prov,
        mod,
        storedThemeMode,
        storedBankAccounts,
        storedCards,
        storedRenewals,
        storedBackupInterval,
        onboardingComplete,
        setupDraft,
        storedValueOrigins,
        originTools,
      ] = await Promise.all([
        db.get("financial-config"),
        db.get("ai-provider"),
        db.get("ai-model"),
        db.get("theme-mode"),
        db.get("bank-accounts"),
        db.get("card-portfolio"),
        db.get("renewals"),
        db.get("auto-backup-interval"),
        db.get("onboarding-complete"),
        db.get(SETUP_WIZARD_DRAFT_KEY),
        db.get(SETUP_VALUE_ORIGINS_KEY),
        import("./setupWizard/setupDefaults.js"),
      ]);

      const typedConfig = (config || null) as CatalystCashConfig | null;
      const nextBankAccounts = Array.isArray(storedBankAccounts) ? (storedBankAccounts as BankAccount[]) : [];
      const nextCards = Array.isArray(storedCards) ? (storedCards as Card[]) : [];
      const nextRenewals = Array.isArray(storedRenewals) ? (storedRenewals as Renewal[]) : [];
      // "Restored" provenance requires a genuinely saved profile (wizard save,
      // import, or backup restore, all of which stamp _fromSetupWizard).
      // SettingsContext persists DEFAULT_FINANCIAL_CONFIG on first boot, and
      // those seeded defaults must not be relabeled as the user's saved data.
      const configIsRealSave = Boolean(
        typedConfig && (typedConfig as unknown as Record<string, unknown>)._fromSetupWizard === true
      );
      replaceValueOrigins({
        ...originTools.createInitialValueOrigins(),
        ...originTools.sanitizeSetupValueOrigins(storedValueOrigins),
        ...(configIsRealSave ? originTools.createRestoredValueOrigins(typedConfig as unknown as Record<string, unknown>) : {}),
      });

      if (typedConfig) {
        setProfile(typedConfig.onboardingProfile ?? null);
        setIncome((prev) => ({
          ...prev,
          preferredName: typedConfig.preferredName ?? prev.preferredName,
          payFrequency: typedConfig.payFrequency ?? prev.payFrequency,
          payday: typedConfig.payday ?? prev.payday,
          incomeType: typedConfig.incomeType ?? prev.incomeType,
          hourlyRateNet: String(typedConfig.hourlyRateNet ?? prev.hourlyRateNet),
          typicalHours: String(typedConfig.typicalHours ?? prev.typicalHours),
          averagePaycheck: String(typedConfig.averagePaycheck ?? prev.averagePaycheck),
          commissionBasePaycheck: String(typedConfig.commissionBasePaycheck ?? prev.commissionBasePaycheck),
          paycheckStandard: String(typedConfig.paycheckStandard ?? prev.paycheckStandard),
          paycheckFirstOfMonth: String(typedConfig.paycheckFirstOfMonth ?? prev.paycheckFirstOfMonth),
          differentPaycheckOrdinal: String(typedConfig.differentPaycheckOrdinal ?? prev.differentPaycheckOrdinal),
          isContractor: typedConfig.isContractor ?? prev.isContractor,
          taxBracketPercent: String(typedConfig.taxBracketPercent ?? prev.taxBracketPercent),
          paycheckDepositAccount: typedConfig.paycheckDepositAccount ?? prev.paycheckDepositAccount,
          currencyCode: typedConfig.currencyCode ?? prev.currencyCode,
          stateCode: typedConfig.stateCode ?? prev.stateCode,
          birthYear: typedConfig.birthYear != null ? String(typedConfig.birthYear) : prev.birthYear,
          dependents: typedConfig.dependents != null ? String(typedConfig.dependents) : prev.dependents,
          filingStatus: typedConfig.filingStatus ?? prev.filingStatus,
          housingType: typedConfig.housingType ?? prev.housingType,
          monthlyRent: String(typedConfig.monthlyRent ?? prev.monthlyRent),
          mortgagePayment: String(typedConfig.mortgagePayment ?? prev.mortgagePayment),
        }));
        setSpending((prev) => ({
          ...prev,
          weeklySpendAllowance: String(typedConfig.weeklySpendAllowance ?? prev.weeklySpendAllowance),
          emergencyFloor: String(typedConfig.emergencyFloor ?? prev.emergencyFloor),
          checkingBuffer: String(typedConfig.checkingBuffer ?? prev.checkingBuffer),
          greenStatusTarget: String(typedConfig.greenStatusTarget ?? prev.greenStatusTarget),
          emergencyReserveTarget: String(typedConfig.emergencyReserveTarget ?? prev.emergencyReserveTarget),
          defaultAPR: String(typedConfig.defaultAPR ?? prev.defaultAPR),
          trackRothContributions: typedConfig.trackRothContributions ?? prev.trackRothContributions,
          rothAnnualLimit: String(typedConfig.rothAnnualLimit ?? prev.rothAnnualLimit),
          track401k: typedConfig.track401k ?? prev.track401k,
          k401AnnualLimit: String(typedConfig.k401AnnualLimit ?? prev.k401AnnualLimit),
          k401EmployerMatchPct: String(typedConfig.k401EmployerMatchPct ?? prev.k401EmployerMatchPct),
          k401EmployerMatchLimit: String(typedConfig.k401EmployerMatchLimit ?? prev.k401EmployerMatchLimit),
          trackHSA: typedConfig.trackHSA ?? prev.trackHSA,
          trackCrypto: typedConfig.trackCrypto ?? prev.trackCrypto,
        }));
        setNonCardDebts(Array.isArray(typedConfig.nonCardDebts) ? typedConfig.nonCardDebts : []);
        setSavingsGoal(Array.isArray(typedConfig.savingsGoals) ? typedConfig.savingsGoals[0] ?? null : null);
        setIncomeSources(Array.isArray(typedConfig.incomeSources) ? typedConfig.incomeSources : []);
        setBigTicketItems(Array.isArray(typedConfig.bigTicketItems) ? typedConfig.bigTicketItems : []);
        setCreditScore(typedConfig.creditScore != null ? String(typedConfig.creditScore) : "");
        if (options.syncContexts) {
          setFinancialConfig(typedConfig);
        }
      }

      setBankAccounts(nextBankAccounts);
      setCards(nextCards);
      setRenewals(nextRenewals);
      setSecurity((prev) => ({
        ...prev,
        autoBackupInterval:
          typeof storedBackupInterval === "string"
            ? (storedBackupInterval as NonNullable<SetupWizardSecurityState["autoBackupInterval"]>)
            : "off",
      }));

      if (options.syncContexts) {
        setContextBankAccounts(nextBankAccounts);
        setContextCards(nextCards);
        setContextRenewals(nextRenewals);
      }

      // Keep first-run setup and Settings on the same default owner.
      if (storedThemeMode == null) {
        setThemeMode(DEFAULT_THEME_MODE);
      }

      const tierId = userHasUnlockedProAccess ? "pro" : "free";
      setAi((prev) => ({
        ...prev,
        aiProvider: (prov as string | null) ?? prev.aiProvider,
        aiModel: normalizeModelForTier(tierId, (mod as string | null) ?? prev.aiModel, (prov as string | null) ?? prev.aiProvider),
      }));
      if (options.syncContexts || onboardingComplete) {
        await clearSetupDraft();
      } else if (draftSaveSequenceRef.current > 0) {
        // The user already made edits this session, so live wizard state is
        // newer than the stored draft; re-applying it could revert keystrokes.
      } else if (setupDraft && !applySetupDraft(setupDraft, originTools)) {
        await clearSetupDraft();
      }
    },
    [applySetupDraft, clearSetupDraft, replaceValueOrigins, setContextBankAccounts, setContextCards, setContextRenewals, setFinancialConfig, userHasUnlockedProAccess]
  );

  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [step]);

  useEffect(() => {
    void getCurrentTier()
      .then(tier => setUserHasUnlockedProAccess(tier.id === "pro"))
      .catch(() => setUserHasUnlockedProAccess(false));
  }, []);

  // One-shot: trialOfferEligible and tier flips change this callback's identity
  // mid-flow, and re-hydrating then would re-apply a draft that races the
  // queued draft write. Import completion re-hydrates via onImported directly.
  const initialHydrationDoneRef = useRef(false);
  useEffect(() => {
    if (!isPortfolioReady || initialHydrationDoneRef.current) return;
    initialHydrationDoneRef.current = true;
    void hydrateWizardFromStorage();
  }, [hydrateWizardFromStorage, isPortfolioReady]);

  const updateIncome: SetupWizardUpdate<SetupWizardIncomeState> = (key, value) => {
    const nextIncome = { ...income, [key]: value };
    const nextOrigins = { ...valueOriginsRef.current, [key]: "user" } as SetupValueOrigins;
    setIncome(nextIncome);
    replaceValueOrigins(nextOrigins);
    persistSetupDraft({ income: nextIncome, valueOrigins: nextOrigins });
  };
  const updateSpending: SetupWizardUpdate<SetupWizardSpendingState> = (key, value) => {
    const nextSpending = { ...spending, [key]: value };
    const nextOrigins = { ...valueOriginsRef.current, [key]: "user" } as SetupValueOrigins;
    setSpending(nextSpending);
    replaceValueOrigins(nextOrigins);
    persistSetupDraft({ spending: nextSpending, valueOrigins: nextOrigins });
  };
  const updateAi: SetupWizardUpdate<SetupWizardAiState> = (key, value) => {
    const nextOrigins = { ...valueOriginsRef.current, [key]: "user" } as SetupValueOrigins;
    replaceValueOrigins(nextOrigins);
    setAi((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "aiProvider") {
        next.aiModel = normalizeModelForTier(userHasUnlockedProAccess ? "pro" : "free", null, String(value || "backend"));
      }
      return next;
    });
    persistSetupDraft({ valueOrigins: nextOrigins });
  };
  const updateSecurity: SetupWizardUpdate<SetupWizardSecurityState> = (key, value) => {
    const nextOrigins = { ...valueOriginsRef.current, [key]: "user" } as SetupValueOrigins;
    replaceValueOrigins(nextOrigins);
    setSecurity((prev) => ({ ...prev, [key]: value }));
    persistSetupDraft({ valueOrigins: nextOrigins });
  };

  const goToStep = (
    nextStep: number,
    overrides: Partial<{
      fastTrack: boolean;
      profile: OnboardingProfile | null;
      income: SetupWizardIncomeState;
      spending: SetupWizardSpendingState;
      trialDeferred: boolean;
    }> = {}
  ): void => {
    const nextProfile = overrides.profile ?? profile;
    const nextFastTrack = overrides.fastTrack ?? fastTrack;
    const nextFlow = buildWizardFlow(nextProfile, nextFastTrack ? "quick" : "full", { trialEligible: trialOfferEligible });
    const boundedStep = clampWizardStep(nextFlow, nextStep);
    persistSetupDraft({ step: boundedStep, ...overrides });
    setStep(boundedStep);
  };
  const next = (): void => goToStep(step + 1);
  const back = (): void => goToStep(step - 1);
  const skip = (): void => next();
  const updateProfile = (nextProfile: OnboardingProfile): void => {
    const nextSelectedPlanActionId = selectedPlanActionId && nextProfile.intents.includes(selectedPlanActionId)
      ? selectedPlanActionId
      : nextProfile.intents.find((intentId) => intentId !== "explore") ?? null;
    setProfile(nextProfile);
    setSelectedPlanActionId(nextSelectedPlanActionId);
    persistSetupDraft({
      profile: nextProfile,
      selectedPlanActionId: nextSelectedPlanActionId,
      step: clampWizardStep(buildWizardFlow(nextProfile, entryMode, { trialEligible: trialOfferEligible }), step),
    });
  };
  const startFast = (): void => {
    const nextIncome = {
      ...income,
      incomeType: income.incomeType || "salary",
      paycheckDepositAccount: income.paycheckDepositAccount || "checking",
    };
    const quickFlow = buildWizardFlow(profile, "quick", { trialEligible: trialOfferEligible });
    const intentStep = findWizardPageIndex(quickFlow, "intent");
    setIncome(nextIncome);
    setFastTrack(true);
    goToStep(intentStep >= 0 ? intentStep : 1, { fastTrack: true, income: nextIncome });
  };
  const openRestore = (): void => {
    const importStep = findWizardPageIndex(flow, "import");
    goToStep(importStep >= 0 ? importStep : step + 1);
  };

  const previewSample = async (): Promise<void> => {
    if (!onPreviewSample) return;
    setSaving(true);
    try {
      await db.set(SETUP_SAMPLE_PREVIEW_KEY, true);
      await db.set("onboarding-complete", true);
      setOnboardingComplete(true);
      setIsLocked?.(false);
      navTo?.("dashboard");
      await onPreviewSample();
    } catch (error: unknown) {
      await Promise.allSettled([db.del(SETUP_SAMPLE_PREVIEW_KEY), db.del("onboarding-complete")]);
      setOnboardingComplete(false);
      const message = error instanceof Error ? error.message : "unknown error";
      toast.error?.("Sample preview failed: " + message);
    }
    setSaving(false);
  };

  const skipToDashboard = async (): Promise<void> => {
    setSaving(true);
    try {
      await db.set("ai-provider", ai.aiProvider);
      await db.set("ai-model", ai.aiModel);
      await db.set("onboarding-complete", true);
      await clearSetupDraft();
      setOnboardingComplete(true);
      setIsLocked?.(false);
      void trackFunnel("setup_completed");
      void scheduleWinbackNotifications();
      navTo?.("dashboard");
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "unknown error";
      toast.error?.("Save failed: " + message);
    }
    setSaving(false);
  };

  const trackPlanCommitted = (): void => {
    void trackInteraction("setup_plan_committed", {
      source: "onboarding",
      exposureId: onboardingExposureIdRef.current,
      ...(selectedPlanActionId ? { selectedAction: selectedPlanActionId } : {}),
      personalValueReady: previewQuality.personalValueReady,
    });
  };

  const saveAndFinish = async ({
    goToDashboard = false,
    commitPlan = false,
  }: { goToDashboard?: boolean; commitPlan?: boolean } = {}): Promise<void> => {
    setSaving(true);
    try {
      const [{ buildWizardSavePayload }, storedConfig] = await Promise.all([
        import("./setupWizard/saveRuntime.js"),
        db.get("financial-config"),
      ]);
      const existing = (storedConfig || {}) as Partial<CatalystCashConfig> & Record<string, unknown>;
      const payload = buildWizardSavePayload(
        { income, spending, nonCardDebts, savingsGoal, incomeSources, bigTicketItems, creditScore, profile },
        existing
      );
      const merged = sanitizeManualInvestmentHoldings({ ...existing, ...payload, _fromSetupWizard: true }) as CatalystCashConfig;
      await db.set("financial-config", merged);
      await db.set(SETUP_VALUE_ORIGINS_KEY, valueOriginsRef.current);
      await db.set(PLAN_BASELINE_KEY, createPlanBaseline({ profile: merged.onboardingProfile, financialConfig: merged, cards, renewals, selectedActionId: selectedPlanActionId }));
      if (commitPlan) trackPlanCommitted();
      setFinancialConfig(merged);
      setActiveCurrencyCode(merged.currencyCode || "USD");
      const personalRuleSeed = buildPersonalRuleSeed(merged.onboardingProfile);
      const existingPersonalRules = String((await db.get("personal-rules")) || "").trim();
      if (!existingPersonalRules && personalRuleSeed) {
        await db.set("personal-rules", personalRuleSeed);
        setPersonalRules(personalRuleSeed);
      }

      if (bankAccounts.length > 0) {
        setContextBankAccounts(bankAccounts);
        await db.set("bank-accounts", bankAccounts);
      }
      setContextCards(cards);
      await db.set("card-portfolio", cards);
      if (renewals.length > 0) {
        setContextRenewals(renewals);
        await db.set("renewals", renewals);
      }

      await db.set("ai-provider", ai.aiProvider);
      await db.set("ai-model", ai.aiModel);
      if (ai.apiKey.trim()) {
        const provider = typedProviders.find((item) => item.id === ai.aiProvider);
        if (provider?.keyStorageKey) {
          const saved = await setSecureItem(provider.keyStorageKey, ai.apiKey.trim());
          if (!saved) {
            toast.error?.("Secure storage is unavailable. API key was not saved.");
          }
        }
      }

      if (security.pinEnabled && security.pin.length >= 4) {
        const storageStatus = await getSecretStorageStatus();
        const savedPasscode = await setSecureItem("app-passcode", security.pin);
        if (savedPasscode) {
          await updateAppLockPolicy?.({
            requireAuth: true,
            useFaceId: Boolean(security.useFaceId),
            lockTimeout: security.lockTimeout,
          });
          setAppPasscode?.(security.pin);
        } else if (storageStatus.mode === "native-unavailable") {
          await Promise.all([db.set("require-auth", false), db.set("use-face-id", false)]);
          toast.error?.("Secure storage is unavailable. App Lock was not enabled on this device.");
        } else if (storageStatus.mode === "web-limited") {
          await Promise.all([db.set("require-auth", false), db.set("use-face-id", false)]);
          toast.error?.("App Lock is available in the native iPhone app only. Setup continued without a PIN.");
        }
      }
      await db.set("auto-backup-interval", security.autoBackupInterval || "off");
      if (goToDashboard) {
        await db.set("onboarding-complete", true);
        await clearSetupDraft();
        setIsLocked?.(false);
        setOnboardingComplete(true);
        void trackFunnel("setup_completed");
        void scheduleWinbackNotifications();
        navTo?.("dashboard");
      } else {
        next();
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "unknown error";
      toast.error?.("Save failed: " + message);
    }
    setSaving(false);
  };

  const handleSecurityNext = (): void => {
    void saveAndFinish();
  };

  const handleSecuritySkip = (): void => {
    void saveAndFinish();
  };

  const handleFinish = async (destination: "dashboard" | "audit" = "dashboard"): Promise<void> => {
    setSaving(true);
    try {
      await db.set("onboarding-complete", true);
      await clearSetupDraft();
      setOnboardingComplete(true);
      setIsLocked?.(false);
      void trackFunnel("setup_completed");
      void scheduleWinbackNotifications();
      navTo?.(destination);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "unknown error";
      toast.error?.("Setup could not be completed: " + message);
    } finally {
      setSaving(false);
    }
  };

  const handlePlanPreviewNext = async (): Promise<void> => {
    if (!fastTrack) {
      await saveAndFinish({ commitPlan: true });
      return;
    }
    setSaving(true);
    try {
      await db.set(
        PLAN_BASELINE_KEY,
        createPlanBaseline({
          profile,
          financialConfig: previewFinancialConfig,
          cards,
          renewals,
          selectedActionId: selectedPlanActionId,
        })
      );
      trackPlanCommitted();
      next();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "unknown error";
      toast.error?.("Your selected first move could not be saved: " + message);
    } finally {
      setSaving(false);
    }
  };

  const pageId = flow[step]?.id;
  if (!pageId) return null;
  const activeHeaderPage = flow[step];
  const headerProgress = getWizardDisplayProgress(pageId);
  const stagePosition = getWizardStagePosition(flow, pageId);
  const headerBadgeTone = fastTrack
    ? "quick"
    : pageId === "done"
      ? "complete"
      : activeHeaderPage?.optional
        ? "optional"
        : "required";
  const headerBadge = fastTrack ? "Quick" : pageId === "done" ? "Complete" : activeHeaderPage?.optional ? "Optional" : "Required";
  const quickPreviewAvailable = fastTrack && findWizardPageIndex(flow, "planPreview") >= 0;
  const handlePass1Next = (): void => {
    if (fastTrack) {
      void saveAndFinish({
        goToDashboard: !quickPreviewAvailable,
        commitPlan: !quickPreviewAvailable,
      });
      return;
    }
    next();
  };
  const handlePass1Back = (): void => {
    if (fastTrack) {
      back();
      return;
    }
    const intentStep = findWizardPageIndex(flow, "intent");
    goToStep(intentStep >= 0 ? intentStep : step - 1);
  };
  const handleIntentNext = (): void => {
    const essentialsStep = findWizardPageIndex(flow, "pass1");
    goToStep(essentialsStep >= 0 ? essentialsStep : step + 1);
  };

  const combinedData: SetupWizardCombinedData = { ...income, ...spending };
  const handleCombinedChange = <K extends keyof SetupWizardCombinedData>(key: K, value: SetupWizardCombinedData[K]): void => {
    if (key in income) {
      updateIncome(key as keyof SetupWizardIncomeState, value as SetupWizardIncomeState[keyof SetupWizardIncomeState]);
    } else {
      updateSpending(key as keyof SetupWizardSpendingState, value as SetupWizardSpendingState[keyof SetupWizardSpendingState]);
    }
  };
  const completeModuleAndNext = (moduleId: WizardModuleId): void => {
    void trackInteraction("setup_module_completed", { module: moduleId });
    if (!profile) {
      next();
      return;
    }
    const completedModules = Array.from(new Set([...(profile.completedModules || []), moduleId]));
    const nextProfile = { ...profile, completedModules };
    setProfile(nextProfile);
    goToStep(step + 1, { profile: nextProfile });
  };
  const handleCardsPlaidLink = async (): Promise<void> => {
    // Lazy import keeps the Plaid pipeline out of the first-render bundle.
    const { linkBankViaPlaid } = await import("./setupWizard/plaidLinkFlow.js");
    // Seed storage with the manual rows first so auto-match dedupes against them,
    // and so saveAndFinish and the linked set converge on one card list.
    await db.set("card-portfolio", cards);
    const linked = await linkBankViaPlaid();
    if (!linked) return;
    const [storedCards, storedBanks] = await Promise.all([db.get("card-portfolio"), db.get("bank-accounts")]);
    const nextCards = Array.isArray(storedCards) ? (storedCards as Card[]) : [];
    const nextBanks = Array.isArray(storedBanks) ? (storedBanks as BankAccount[]) : [];
    if (nextBanks.length > 0) setBankAccounts(nextBanks);
    setCards(nextCards);
    persistSetupDraft({ cards: nextCards, bankAccounts: nextBanks.length > 0 ? nextBanks : bankAccounts });
  };
  const handleRemoveSetupCard = async (card: Card): Promise<void> => {
    if (card._plaidAccountId) {
      const { detachStoredPlaidAccount } = await import("../plaid/accountLifecycle.js");
      const detached = await detachStoredPlaidAccount({
        connectionId: card._plaidConnectionId,
        plaidAccountId: card._plaidAccountId,
        institutionName: card.institution,
        type: "credit",
        subtype: "credit card",
        mask: card.mask || card.last4 || undefined,
        name: card.name,
        officialName: card.name,
      }).catch(() => false);
      if (!detached) throw new Error("Plaid card could not be detached");
    }
    const nextCards = cards.filter((candidate) => candidate.id !== card.id);
    setCards(nextCards);
    setContextCards(nextCards);
    await db.set("card-portfolio", nextCards);
    persistSetupDraft({ cards: nextCards });
  };

  return (
    <WizardShell>
      {pageId !== "done" ? (
        <WizardTopBar>
          <WizardPageHeader
            title={activeHeaderPage?.title || "Setup Wizard"}
            subtitle={activeHeaderPage?.subtitle}
            stepLabel={`Stage ${headerProgress.currentStep + 1} of ${headerProgress.totalSteps}`}
            badge={headerBadge}
            badgeTone={headerBadgeTone}
            {...(stagePosition ? { pathLabel: `Section ${stagePosition.current} of ${stagePosition.total}` } : {})}
            {...(pageId === "welcome" ? {} : { saveState: draftSaveState })}
            currentStep={headerProgress.currentStep}
            totalSteps={headerProgress.totalSteps}
          />
        </WizardTopBar>
      ) : null}
      <WizardContent scrollRef={scrollRef}>
        <style>{`
          @keyframes slideFadeIn { from { opacity: 0; transform: translateY(20px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
          .wiz-input { transition: border-color 0.18s ease, box-shadow 0.18s ease; }
          @media (min-width: 560px) { .wiz-field-row-2 { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } .wiz-field-row-3 { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; } }
          .wiz-duo-fields { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr) 108px; }
          .wiz-trio-fields { display: grid; gap: 14px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .wiz-trio-fields > .wiz-field-span { grid-column: 1 / -1; }
          @media (min-width: 560px) {
            .wiz-trio-fields { grid-template-columns: minmax(0, 1fr) 108px var(--wiz-trio-last, 108px); }
            .wiz-trio-fields > .wiz-field-span { grid-column: auto; }
          }
          @media (prefers-reduced-motion: reduce) { .wiz-page-enter { animation: none !important; } }
        `}</style>
          <div
            key={pageId}
            className="wiz-page-enter"
            style={{ animation: prefersReducedMotion ? "none" : "slideFadeIn 0.26s cubic-bezier(0.2, 0.8, 0.2, 1) forwards" }}
          >
            <Suspense fallback={<div style={{ padding: "32px 0", textAlign: "center", color: T.text.muted }}>Loading…</div>}>
                {pageId === "welcome" && (
                  <PageWelcome
                    onNext={next}
                    onStartFast={startFast}
                    onRestore={openRestore}
                    onPreviewSample={() => void previewSample()}
                    previewingSample={saving}
                  />
                )}
                {pageId === "intent" && <LazyPageIntent profile={profile} onChange={updateProfile} onNext={handleIntentNext} onBack={back} />}
                {pageId === "import" && (
                  <LazyPageImport
                    onNext={next}
                    toast={toast}
                    onComplete={skipToDashboard}
                    onImported={() => hydrateWizardFromStorage({ syncContexts: true })}
                  />
                )}
                {pageId === "profile" && <LazyPageProfile data={combinedData} onChange={handleCombinedChange} onNext={next} onBack={back} />}
                {pageId === "pass1" && (
                  <LazyPagePass1
                    data={combinedData}
                    valueOrigins={valueOrigins}
                    onChange={handleCombinedChange}
                    onNext={handlePass1Next}
                    onBack={handlePass1Back}
                    quickStart={fastTrack}
                    nextLabel={fastTrack ? (quickPreviewAvailable ? "Save & See My Plan" : "Save & Go to Dashboard") : "Next →"}
                  />
                )}
                {pageId === "debts" && (
                  <LazyPageDebts
                    debts={nonCardDebts}
                    currencyCode={combinedData.currencyCode || "USD"}
                    onDebtsChange={(nextDebts) => {
                      setNonCardDebts(nextDebts);
                      persistSetupDraft({ nonCardDebts: nextDebts });
                    }}
                    creditScore={creditScore}
                    onCreditScoreChange={(value) => {
                      setCreditScore(value);
                      persistSetupDraft({ creditScore: value });
                    }}
                    onNext={() => completeModuleAndNext("debts")}
                    onBack={back}
                    onSkip={skip}
                  />
                )}
                {pageId === "subscriptions" && (
                  <LazyPageSubscriptions
                    renewals={renewals}
                    currencyCode={combinedData.currencyCode || "USD"}
                    onRenewalsChange={(nextRenewals) => {
                      setRenewals(nextRenewals);
                      persistSetupDraft({ renewals: nextRenewals });
                    }}
                    onNext={() => completeModuleAndNext("subscriptions")}
                    onBack={back}
                    onSkip={skip}
                  />
                )}
                {pageId === "cards" && (
                  <LazyPageCards
                    cards={cards}
                    currencyCode={combinedData.currencyCode || "USD"}
                    onCardsChange={(nextCards) => {
                      setCards(nextCards);
                      persistSetupDraft({ cards: nextCards });
                    }}
                    onPlaidLink={handleCardsPlaidLink}
                    onRemoveCard={handleRemoveSetupCard}
                    onNext={() => completeModuleAndNext("cards")}
                    onBack={back}
                    onSkip={skip}
                  />
                )}
                {pageId === "safety" && (
                  <LazyPageSafety
                    data={combinedData}
                    onChange={handleCombinedChange}
                    savingsGoal={savingsGoal}
                    onSavingsGoalChange={(goal) => {
                      setSavingsGoal(goal);
                      persistSetupDraft({ savingsGoal: goal });
                    }}
                    onNext={() => completeModuleAndNext("safety")}
                    onBack={back}
                    onSkip={skip}
                  />
                )}
                {pageId === "wealth" && (
                  <LazyPageWealth
                    spending={spending}
                    currencyCode={combinedData.currencyCode || "USD"}
                    updateSpending={updateSpending}
                    incomeSources={incomeSources}
                    onIncomeSourcesChange={(nextSources) => {
                      setIncomeSources(nextSources);
                      persistSetupDraft({ incomeSources: nextSources });
                    }}
                    bigTicketItems={bigTicketItems}
                    onBigTicketItemsChange={(nextItems) => {
                      setBigTicketItems(nextItems);
                      persistSetupDraft({ bigTicketItems: nextItems });
                    }}
                    onNext={() => completeModuleAndNext("wealth")}
                    onBack={back}
                    onSkip={skip}
                  />
                )}
                {pageId === "planPreview" && (
                  <LazyPagePlanPreview
                    profile={profile}
                    financialConfig={previewFinancialConfig}
                    cards={cards}
                    renewals={renewals}
                    exposureId={onboardingExposureIdRef.current}
                    preferredName={income.preferredName}
                    reducedMotion={prefersReducedMotion}
                    selectedActionId={selectedPlanActionId}
                    onSelectAction={(intentId) => {
                      setSelectedPlanActionId(intentId);
                      persistSetupDraft({ selectedPlanActionId: intentId });
                    }}
                    onNext={() => void handlePlanPreviewNext()}
                    onBack={back}
                  />
                )}
                {pageId === "pass2" && <LazyPagePass2 data={combinedData} valueOrigins={valueOrigins} onChange={handleCombinedChange} onNext={next} onBack={back} onSkip={skip} />}
                {pageId === "pass3" && (
                  <LazyPagePass3
                    ai={ai}
                    security={security}
                    updateAi={updateAi}
                    updateSecurity={updateSecurity}
                    themeMode={themeMode as ThemeMode}
                    setThemeMode={setThemeMode}
                    onNext={handleSecurityNext}
                    onBack={back}
                    onSkip={handleSecuritySkip}
                    saving={saving}
                    isPro={hasPremiumAiAccess}
                  />
                )}
                {pageId === "trialOffer" && (
                  <LazyPageTrialOffer
                    profile={profile}
                    preferredName={income.preferredName}
                    exposureId={onboardingExposureIdRef.current}
                    onClaimed={async () => {
                      // A successful claim is the finale: land on the dashboard,
                      // where TrialClaimedPopup picks up the pending celebration.
                      setUserHasUnlockedProAccess(true);
                      await handleFinish();
                    }}
                    onSkip={() => {
                      setTrialDeferred(true);
                      goToStep(step + 1, { trialDeferred: true });
                    }}
                    onBack={back}
                  />
                )}
                {pageId === "done" && (
                  <LazyPageDone
                    onFinish={() => handleFinish("audit")}
                    onDashboard={() => handleFinish("dashboard")}
                    profile={profile}
                    preferredName={income.preferredName}
                    selectedStepComplete={selectedStepComplete}
                    selectedActionId={selectedPlanActionId}
                    saving={saving}
                    trialDeferred={trialDeferred}
                  />
                )}
            </Suspense>
          </div>
      </WizardContent>
    </WizardShell>
  );
}
