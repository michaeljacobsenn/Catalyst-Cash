import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BankAccount,
  BigTicketItem,
  Card,
  CatalystCashConfig,
  IncomeSource,
  NonCardDebt,
  OnboardingProfile,
  Renewal,
  SavingsGoal,
} from "../../types/index.js";
import { T } from "../constants.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSecurity } from "../contexts/SecurityContext.js";
import { useSettings, type ThemeMode } from "../contexts/SettingsContext.js";
import { createPlanBaseline, PLAN_BASELINE_KEY } from "../dashboard/yourPlanModel.js";
import { setActiveCurrencyCode } from "../currency.js";
import { trackFunnel, trackInteraction } from "../funnelAnalytics.js";
import { sanitizeManualInvestmentHoldings } from "../investmentHoldings.js";
import type { WizardModuleId } from "../onboarding/intents.js";
import { AI_PROVIDERS } from "../providers.js";
import { getSecretStorageStatus, setSecureItem } from "../secureStore.js";
import { getCurrentTier, getPreferredModelForTier, normalizeModelForTier, shouldShowGating } from "../subscription.js";
import { useToast } from "../Toast.js";
import { db } from "../utils.js";
import { scheduleWinbackNotifications } from "../winbackNotifications.js";
import {
  LazyPageCards, LazyPageDebts, LazyPageDone, LazyPageImport, LazyPageIntent, LazyPagePass1, LazyPagePass2,
  LazyPagePass3, LazyPagePlanPreview, LazyPageProfile, LazyPageSafety, LazyPageSubscriptions, LazyPageWealth,
} from "./setupWizard/lazyPages.js";
import { PageWelcome } from "./setupWizard/PageWelcome.js";
import { buildWizardFlow, clampWizardStep, findWizardPageIndex, getWizardModules } from "./setupWizard/flow.js";
import { WizardContent, WizardPageHeader, WizardShell, WizardTopBar } from "./setupWizard/primitives.js";
import {
  buildPersonalRuleSeed,
  buildPreviewFinancialConfig,
  createInitialAiState,
  createInitialIncomeState,
  createInitialSecurityState,
  createInitialSpendingState,
  parseSetupWizardDraft,
  parseMoneyInput,
  type NavigationContextValue,
  type SecurityContextValue,
  type SetupWizardAiState,
  type SetupWizardCombinedData,
  type SetupWizardIncomeState,
  type SetupWizardSecurityState,
  type SetupWizardSpendingState,
  type SetupWizardUpdate,
  type ToastApi,
} from "./setupWizard/state.js";

export type {
  SetupWizardAiState, SetupWizardCombinedData, SetupWizardIncomeState, SetupWizardSecurityState, SetupWizardSpendingState, SetupWizardUpdate,
} from "./setupWizard/state.js";

interface ProviderModel {
  id: string;
  defaultModel: string;
  keyStorageKey?: string | null;
}

const typedProviders = AI_PROVIDERS as ProviderModel[];
const SETUP_WIZARD_DRAFT_KEY = "setup-wizard-draft";

interface SetupWizardProps {
  onPreviewSample?: () => Promise<void> | void;
}

export default function SetupWizard({ onPreviewSample }: SetupWizardProps) {
  const { setRequireAuth, setAppPasscode, setUseFaceId, setIsLocked, setLockTimeout } =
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
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [renewals, setRenewals] = useState<Renewal[]>([]);
  const [nonCardDebts, setNonCardDebts] = useState<NonCardDebt[]>([]);
  const [savingsGoal, setSavingsGoal] = useState<SavingsGoal | null>(null);
  const [incomeSources, setIncomeSources] = useState<IncomeSource[]>([]);
  const [bigTicketItems, setBigTicketItems] = useState<BigTicketItem[]>([]);
  const [creditScore, setCreditScore] = useState<string>("");
  const [creditUtilization, setCreditUtilization] = useState<string>("");
  const [profile, setProfile] = useState<OnboardingProfile | null>(null);
  const entryMode = fastTrack ? "quick" : "full";
  const flow = useMemo(() => buildWizardFlow(profile, entryMode), [entryMode, profile]);
  const totalSteps = flow.length;
  const prefersReducedMotion =
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const [income, setIncome] = useState<SetupWizardIncomeState>(createInitialIncomeState);
  const [spending, setSpending] = useState<SetupWizardSpendingState>(createInitialSpendingState);
  const [ai, setAi] = useState<SetupWizardAiState>(() =>
    createInitialAiState(getPreferredModelForTier(shouldShowGating() ? "free" : "pro"))
  );
  const [security, setSecurity] = useState<SetupWizardSecurityState>(createInitialSecurityState);
  const hasPremiumAiAccess = userHasUnlockedProAccess || !shouldShowGating();
  const applySetupDraft = useCallback((draft: unknown): boolean => {
    const parsedDraft = parseSetupWizardDraft(draft);
    if (!parsedDraft) return false;
    const { candidate, draftProfile, draftFastTrack, draftStep, draftIncome, draftSpending } = parsedDraft;
    setIncome((prev) => ({ ...prev, ...draftIncome }));
    setSpending((prev) => ({ ...prev, ...draftSpending }));
    setFastTrack(draftFastTrack);
    setProfile(draftProfile);
    if (Array.isArray(candidate.bankAccounts)) setBankAccounts(candidate.bankAccounts as BankAccount[]);
    if (Array.isArray(candidate.cards)) setCards(candidate.cards as Card[]);
    if (Array.isArray(candidate.renewals)) setRenewals(candidate.renewals as Renewal[]);
    if (Array.isArray(candidate.nonCardDebts)) setNonCardDebts(candidate.nonCardDebts as NonCardDebt[]);
    if (candidate.savingsGoal && typeof candidate.savingsGoal === "object" && !Array.isArray(candidate.savingsGoal)) setSavingsGoal(candidate.savingsGoal as SavingsGoal);
    if (Array.isArray(candidate.incomeSources)) setIncomeSources(candidate.incomeSources as IncomeSource[]);
    if (Array.isArray(candidate.bigTicketItems)) setBigTicketItems(candidate.bigTicketItems as BigTicketItem[]);
    if (typeof candidate.creditScore === "string") setCreditScore(candidate.creditScore);
    if (typeof candidate.creditUtilization === "string") setCreditUtilization(candidate.creditUtilization);
    setStep(draftStep);
    return true;
  }, []);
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
      creditUtilization: string;
    }> = {}) => {
      const draft = {
        step: overrides.step ?? step,
        fastTrack: overrides.fastTrack ?? fastTrack,
        profile: overrides.profile ?? profile,
        flowModuleIds: getWizardModules(overrides.profile ?? profile),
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
        creditUtilization: overrides.creditUtilization ?? creditUtilization,
        updatedAt: new Date().toISOString(),
      };
      void db.set(SETUP_WIZARD_DRAFT_KEY, draft);
    },
    [bankAccounts, bigTicketItems, cards, creditScore, creditUtilization, fastTrack, income, incomeSources, nonCardDebts, profile, renewals, savingsGoal, spending, step]
  );
  const clearSetupDraft = useCallback(() => {
    void db.del(SETUP_WIZARD_DRAFT_KEY);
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
      ]);

      const typedConfig = (config || null) as CatalystCashConfig | null;
      const nextBankAccounts = Array.isArray(storedBankAccounts) ? (storedBankAccounts as BankAccount[]) : [];
      const nextCards = Array.isArray(storedCards) ? (storedCards as Card[]) : [];
      const nextRenewals = Array.isArray(storedRenewals) ? (storedRenewals as Renewal[]) : [];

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
          dependents: String(typedConfig.dependents ?? prev.dependents ?? "0"),
          filingStatus: typedConfig.filingStatus ?? prev.filingStatus ?? "single",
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
        setCreditUtilization(typedConfig.creditUtilization != null ? String(typedConfig.creditUtilization) : "");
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

      // Make "System Auto" the explicit first-run default instead of
      // relying on the implicit SettingsContext fallback alone.
      if (storedThemeMode == null) {
        setThemeMode("system");
      }

      const tierId = userHasUnlockedProAccess ? "pro" : "free";
      setAi((prev) => ({
        ...prev,
        aiProvider: (prov as string | null) ?? prev.aiProvider,
        aiModel: normalizeModelForTier(tierId, (mod as string | null) ?? prev.aiModel, (prov as string | null) ?? prev.aiProvider),
      }));
      if (options.syncContexts || onboardingComplete) {
        clearSetupDraft();
      } else if (setupDraft && !applySetupDraft(setupDraft)) {
        clearSetupDraft();
      }
    },
    [applySetupDraft, clearSetupDraft, setContextBankAccounts, setContextCards, setContextRenewals, setFinancialConfig, userHasUnlockedProAccess]
  );

  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [step]);

  useEffect(() => {
    void getCurrentTier()
      .then(tier => setUserHasUnlockedProAccess(tier.id === "pro"))
      .catch(() => setUserHasUnlockedProAccess(false));
  }, []);

  useEffect(() => {
    if (!isPortfolioReady) return;
    void hydrateWizardFromStorage();
  }, [hydrateWizardFromStorage, isPortfolioReady]);

  const updateIncome: SetupWizardUpdate<SetupWizardIncomeState> = (key, value) =>
    setIncome((prev) => ({ ...prev, [key]: value }));
  const updateSpending: SetupWizardUpdate<SetupWizardSpendingState> = (key, value) =>
    setSpending((prev) => ({ ...prev, [key]: value }));
  const updateAi: SetupWizardUpdate<SetupWizardAiState> = (key, value) =>
    setAi((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "aiProvider") {
        next.aiModel = normalizeModelForTier(userHasUnlockedProAccess ? "pro" : "free", null, String(value || "backend"));
      }
      return next;
    });
  const updateSecurity: SetupWizardUpdate<SetupWizardSecurityState> = (key, value) =>
    setSecurity((prev) => ({ ...prev, [key]: value }));

  const goToStep = (
    nextStep: number,
    overrides: Partial<{
      fastTrack: boolean;
      profile: OnboardingProfile | null;
      income: SetupWizardIncomeState;
      spending: SetupWizardSpendingState;
    }> = {}
  ): void => {
    const nextProfile = overrides.profile ?? profile;
    const nextFastTrack = overrides.fastTrack ?? fastTrack;
    const nextFlow = buildWizardFlow(nextProfile, nextFastTrack ? "quick" : "full");
    const boundedStep = clampWizardStep(nextFlow, nextStep);
    persistSetupDraft({ step: boundedStep, ...overrides });
    setStep(boundedStep);
  };
  const next = (): void => goToStep(step + 1);
  const back = (): void => goToStep(step - 1);
  const skip = (): void => next();
  const updateProfile = (nextProfile: OnboardingProfile): void => {
    setProfile(nextProfile);
    persistSetupDraft({ profile: nextProfile, step: clampWizardStep(buildWizardFlow(nextProfile, entryMode), step) });
  };
  const startFast = (): void => {
    const nextIncome = {
      ...income,
      incomeType: income.incomeType || "salary",
      paycheckDepositAccount: income.paycheckDepositAccount || "checking",
    };
    const quickFlow = buildWizardFlow(profile, "quick");
    const intentStep = findWizardPageIndex(quickFlow, "intent");
    setIncome(nextIncome);
    setFastTrack(true);
    goToStep(intentStep >= 0 ? intentStep : 1, { fastTrack: true, income: nextIncome });
  };

  const previewSample = async (): Promise<void> => {
    if (!onPreviewSample) return;
    setSaving(true);
    try {
      await db.set("onboarding-complete", true);
      clearSetupDraft();
      setOnboardingComplete(true);
      setIsLocked?.(false);
      void trackFunnel("setup_completed");
      void scheduleWinbackNotifications();
      navTo?.("dashboard");
      await onPreviewSample();
    } catch (error: unknown) {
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
      clearSetupDraft();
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

  const saveAndFinish = async ({ goToDashboard = false }: { goToDashboard?: boolean } = {}): Promise<void> => {
    setSaving(true);
    try {
      const existing = ((await db.get("financial-config")) || {}) as Partial<CatalystCashConfig> & Record<string, unknown>;
      const payload: Partial<CatalystCashConfig> = {
        preferredName: String(income.preferredName || existing.preferredName || "").trim(),
        payFrequency: income.payFrequency,
        payday: income.payday,
        incomeType: income.incomeType || "salary",
        hourlyRateNet: parseMoneyInput(income.hourlyRateNet, existing.hourlyRateNet),
        typicalHours: parseMoneyInput(income.typicalHours, existing.typicalHours),
        averagePaycheck: parseMoneyInput(income.averagePaycheck, existing.averagePaycheck),
        commissionBasePaycheck: parseMoneyInput(income.commissionBasePaycheck, existing.commissionBasePaycheck),
        paycheckStandard: parseMoneyInput(income.paycheckStandard, existing.paycheckStandard),
        paycheckFirstOfMonth: parseMoneyInput(income.paycheckFirstOfMonth, existing.paycheckFirstOfMonth),
        differentPaycheckOrdinal: parseInt(income.differentPaycheckOrdinal, 10) || Number(existing.differentPaycheckOrdinal) || 1,
        paycheckDepositAccount: income.paycheckDepositAccount || existing.paycheckDepositAccount || "checking",
        isContractor: income.isContractor,
        taxBracketPercent: parseMoneyInput(income.taxBracketPercent, existing.taxBracketPercent),
        currencyCode: income.currencyCode || existing.currencyCode || "USD",
        stateCode: income.stateCode || existing.stateCode || "",
        birthYear: income.birthYear ? Number(income.birthYear) : (existing.birthYear ?? null),
        dependents: parseInt(income.dependents || "", 10) || 0,
        filingStatus: income.filingStatus || existing.filingStatus || "single",
        housingType: income.housingType || existing.housingType || "",
        monthlyRent: parseMoneyInput(income.monthlyRent, existing.monthlyRent),
        mortgagePayment: parseMoneyInput(income.mortgagePayment, existing.mortgagePayment),
        ...((profile ?? existing.onboardingProfile) ? { onboardingProfile: profile ?? existing.onboardingProfile } : {}),
        nonCardDebts,
        savingsGoals: savingsGoal ? [savingsGoal, ...((existing.savingsGoals as SavingsGoal[] | undefined) || []).slice(1)] : ((existing.savingsGoals as SavingsGoal[] | undefined) || []),
        incomeSources,
        bigTicketItems,
        creditScore: creditScore ? parseInt(creditScore, 10) || null : (existing.creditScore as number | null | undefined) ?? null,
        creditScoreDate: creditScore ? new Date().toISOString().slice(0, 10) : String(existing.creditScoreDate || ""),
        creditUtilization: creditUtilization ? parseMoneyInput(creditUtilization, existing.creditUtilization) : (existing.creditUtilization as number | null | undefined) ?? null,
        weeklySpendAllowance: parseMoneyInput(spending.weeklySpendAllowance, existing.weeklySpendAllowance),
        emergencyFloor: parseMoneyInput(spending.emergencyFloor, existing.emergencyFloor),
        checkingBuffer: parseMoneyInput(spending.checkingBuffer, existing.checkingBuffer),
        greenStatusTarget: parseMoneyInput(spending.greenStatusTarget, existing.greenStatusTarget),
        emergencyReserveTarget: parseMoneyInput(spending.emergencyReserveTarget, existing.emergencyReserveTarget),
        defaultAPR: parseMoneyInput(spending.defaultAPR, existing.defaultAPR || 24.99),
        trackRothContributions: spending.trackRothContributions,
        rothAnnualLimit: parseMoneyInput(spending.rothAnnualLimit, existing.rothAnnualLimit),
        track401k: spending.track401k,
        k401AnnualLimit: parseMoneyInput(spending.k401AnnualLimit, existing.k401AnnualLimit),
        k401EmployerMatchPct: parseMoneyInput(spending.k401EmployerMatchPct, existing.k401EmployerMatchPct),
        k401EmployerMatchLimit: parseMoneyInput(spending.k401EmployerMatchLimit, existing.k401EmployerMatchLimit),
        trackHSA: spending.trackHSA,
        trackCrypto: spending.trackCrypto !== false,
      };
      const merged = sanitizeManualInvestmentHoldings({ ...existing, ...payload, _fromSetupWizard: true }) as CatalystCashConfig;
      await db.set("financial-config", merged);
      await db.set(PLAN_BASELINE_KEY, createPlanBaseline({ profile: merged.onboardingProfile, financialConfig: merged, cards, renewals }));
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
      if (cards.length > 0) {
        setContextCards(cards);
        await db.set("card-portfolio", cards);
      }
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
          await db.set("require-auth", true);
          if (security.useFaceId) await db.set("use-face-id", true);
          setAppPasscode?.(security.pin);
          setRequireAuth?.(true);
          setUseFaceId?.(Boolean(security.useFaceId));
        } else if (storageStatus.mode === "native-unavailable") {
          await Promise.all([db.set("require-auth", false), db.set("use-face-id", false)]);
          toast.error?.("Secure storage is unavailable. App Lock was not enabled on this device.");
        } else if (storageStatus.mode === "web-limited") {
          await Promise.all([db.set("require-auth", false), db.set("use-face-id", false)]);
          toast.error?.("App Lock is available in the native iPhone app only. Setup continued without a PIN.");
        }
      }
      await db.set("lock-timeout", security.lockTimeout);
      setLockTimeout?.(security.lockTimeout);
      await db.set("auto-backup-interval", security.autoBackupInterval || "off");
      await db.set("onboarding-complete", true);
      clearSetupDraft();
      setIsLocked?.(false);
      void trackFunnel("setup_completed");
      void scheduleWinbackNotifications();
      if (goToDashboard) {
        setOnboardingComplete(true);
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

  const handleFinish = (): void => {
    void db.set("onboarding-complete", true);
    clearSetupDraft();
    setOnboardingComplete(true);
    setIsLocked?.(false);
    void trackFunnel("setup_completed");
    void scheduleWinbackNotifications();
    navTo?.("dashboard");
  };

  const pageId = flow[step]?.id;
  if (!pageId) return null;
  const headerStep = step;
  const headerTotal = totalSteps;
  const activeHeaderPage = flow[headerStep];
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
      void saveAndFinish({ goToDashboard: !quickPreviewAvailable });
      return;
    }
    next();
  };
  const handlePass1Back = (): void => {
    if (fastTrack) {
      back();
      return;
    }
    back();
  };

  const combinedData: SetupWizardCombinedData = { ...income, ...spending };
  const previewFinancialConfig = buildPreviewFinancialConfig({
    income,
    spending,
    nonCardDebts,
    savingsGoal,
    incomeSources,
    bigTicketItems,
    creditScore,
    creditUtilization,
    profile,
  });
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

  return (
    <WizardShell>
      <WizardTopBar>
        <WizardPageHeader
          title={activeHeaderPage?.title || "Setup Wizard"}
          subtitle={activeHeaderPage?.subtitle}
          stepLabel={`Step ${Math.min(headerStep + 1, headerTotal)} of ${headerTotal}`}
          badge={headerBadge}
          badgeTone={headerBadgeTone}
          currentStep={headerStep}
          totalSteps={headerTotal}
        />
      </WizardTopBar>
      <WizardContent scrollRef={scrollRef}>
        <style>{`
          @keyframes slideFadeIn { from { opacity: 0; transform: translateY(20px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
          .wiz-input { transition: border-color 0.18s ease, box-shadow 0.18s ease; }
          .wiz-input:focus { border-color: ${T.accent.primary} !important; box-shadow: 0 0 0 2px ${T.accent.primary}22 !important; }
          @media (min-width: 560px) { .wiz-field-row-2 { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } .wiz-field-row-3 { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; } }
          .wiz-btn:focus-visible,
          .wiz-switch:focus-visible,
          .wiz-tap:focus-visible {
            outline: none;
            box-shadow: 0 0 0 3px ${T.accent.primary}30 !important;
          }
          @media (prefers-reduced-motion: reduce) { .wiz-page-enter { animation: none !important; } }
        `}</style>
          <div
            key={pageId}
            className="wiz-page-enter"
            style={{ animation: prefersReducedMotion ? "none" : "slideFadeIn 0.26s cubic-bezier(0.2, 0.8, 0.2, 1) forwards" }}
          >
            {pageId === "welcome" && (
              <PageWelcome
                onNext={next}
                onStartFast={startFast}
                onPreviewSample={() => void previewSample()}
                previewingSample={saving}
              />
            )}
            {pageId !== "welcome" && (
              <Suspense fallback={<div style={{ padding: "32px 0", textAlign: "center", color: T.text.muted }}>Loading…</div>}>
                {pageId === "intent" && <LazyPageIntent profile={profile} onChange={updateProfile} onNext={next} onBack={back} onSkip={skip} />}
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
                    onChange={handleCombinedChange}
                    onNext={handlePass1Next}
                    onBack={handlePass1Back}
                    onSkip={skip}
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
                    creditUtilization={creditUtilization}
                    onCreditScoreChange={(value) => {
                      setCreditScore(value);
                      persistSetupDraft({ creditScore: value });
                    }}
                    onCreditUtilizationChange={(value) => {
                      setCreditUtilization(value);
                      persistSetupDraft({ creditUtilization: value });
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
                    onNext={() => completeModuleAndNext("cards")}
                    onBack={back}
                    onSkip={skip}
                    onLinkPlaid={() => {
                      const connectionsStep = findWizardPageIndex(flow, "pass3");
                      goToStep(connectionsStep >= 0 ? connectionsStep : step + 1);
                    }}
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
                    preferredName={income.preferredName}
                    reducedMotion={prefersReducedMotion}
                    onNext={next}
                    onBack={back}
                  />
                )}
                {pageId === "pass2" && <LazyPagePass2 data={combinedData} onChange={handleCombinedChange} onNext={next} onBack={back} onSkip={skip} />}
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
                {pageId === "done" && <LazyPageDone onFinish={handleFinish} profile={profile} />}
              </Suspense>
            )}
          </div>
      </WizardContent>
    </WizardShell>
  );
}
