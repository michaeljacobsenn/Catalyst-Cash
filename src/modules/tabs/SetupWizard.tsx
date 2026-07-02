  import { Suspense,lazy,useCallback,useEffect,useRef,useState } from "react";
  import type {
    BankAccount,
    Card,
    CatalystCashConfig,
    HousingType,
    IncomeType,
    PaycheckDepositAccount,
    PayFrequency,
    Renewal,
  } from "../../types/index.js";
  import { T } from "../constants.js";
  import { useNavigation } from "../contexts/NavigationContext.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSecurity } from "../contexts/SecurityContext.js";
  import { useSettings,type ThemeMode } from "../contexts/SettingsContext.js";
  import { setActiveCurrencyCode } from "../currency.js";
  import { sanitizeManualInvestmentHoldings } from "../investmentHoldings.js";
  import { AI_PROVIDERS } from "../providers.js";
  import { getSecretStorageStatus,setSecureItem } from "../secureStore.js";
  import { getCurrentTier,getPreferredModelForTier,normalizeModelForTier,shouldShowGating } from "../subscription.js";
  import { useToast } from "../Toast.js";
  import { db } from "../utils.js";
  import { PageWelcome } from "./setupWizard/PageWelcome.js";
  import { WizardContent, WizardPageHeader, WizardShell, WizardTopBar } from "./setupWizard/primitives.js";

interface ToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
}

interface SecurityContextValue {
  setRequireAuth?: ((value: boolean) => void) | undefined;
  setAppPasscode?: ((value: string) => void) | undefined;
  setUseFaceId?: ((value: boolean) => void) | undefined;
  setIsLocked?: ((value: boolean) => void) | undefined;
  setLockTimeout?: ((value: number) => void) | undefined;
  secretStorageStatus?: {
    mode: "native-secure" | "native-unavailable" | "web-limited";
  };
}

interface NavigationContextValue {
  setOnboardingComplete: (value: boolean) => void;
  navTo?: ((tab: "dashboard") => void) | undefined;
}

interface ProviderModel {
  id: string;
  defaultModel: string;
  keyStorageKey?: string | null;
}

const typedProviders = AI_PROVIDERS as ProviderModel[];
const LazyPageImport = lazy(() => import("./setupWizard/PageImport.js"));
const LazyPageMethod = lazy(() =>
  import("./setupWizard/PageMethod.js").then((mod) => ({ default: mod.PageMethod }))
);
const LazyPageProfile = lazy(() =>
  import("./setupWizard/PageProfile.js").then((mod) => ({ default: mod.PageProfile }))
);
const LazyPagePass1 = lazy(() =>
  import("./setupWizard/PagePass1.js").then((mod) => ({ default: mod.PagePass1 }))
);
const LazyPagePass2 = lazy(() =>
  import("./setupWizard/PagePass2.js").then((mod) => ({ default: mod.PagePass2 }))
);
const LazyPagePass3 = lazy(() =>
  import("./setupWizard/PagePass3.js").then((mod) => ({ default: mod.PagePass3 }))
);
const LazyPageDone = lazy(() =>
  import("./setupWizard/PageDone.js").then((mod) => ({ default: mod.PageDone }))
);

type WizardPageId = "welcome" | "method" | "import" | "profile" | "pass1" | "pass2" | "pass3" | "done";

interface WizardPageMeta {
  id: WizardPageId;
  title: string;
  subtitle: string;
  effort?: string;
  optional?: boolean;
}

export interface SetupWizardIncomeState {
  preferredName: string;
  payFrequency: PayFrequency;
  payday: CatalystCashConfig["payday"];
  incomeType: IncomeType;
  hourlyRateNet: string;
  typicalHours: string;
  averagePaycheck: string;
  commissionBasePaycheck: string;
  paycheckStandard: string;
  paycheckFirstOfMonth: string;
  differentPaycheckOrdinal: string;
  isContractor: boolean;
  taxBracketPercent: string;
  paycheckDepositAccount: PaycheckDepositAccount;
  currencyCode: string;
  stateCode: string;
  birthYear: string;
  dependents: string;
  filingStatus: "single" | "married_filing_jointly";
  housingType: HousingType;
  monthlyRent: string;
  mortgagePayment: string;
}

export interface SetupWizardSpendingState {
  weeklySpendAllowance: string;
  emergencyFloor: string;
  checkingBuffer: string;
  greenStatusTarget: string;
  emergencyReserveTarget: string;
  defaultAPR: string;
  trackRothContributions: boolean;
  rothAnnualLimit: string;
  track401k: boolean;
  k401AnnualLimit: string;
  k401EmployerMatchPct: string;
  k401EmployerMatchLimit: string;
  trackHSA: boolean;
  trackCrypto: boolean;
}

export interface SetupWizardAiState {
  aiProvider: string;
  aiModel: string;
  apiKey: string;
}

export interface SetupWizardSecurityState {
  pinEnabled: boolean;
  pin: string;
  lockTimeout: number;
  useFaceId: boolean;
  autoBackupInterval?: "off" | "daily" | "weekly" | "monthly";
}

export type SetupWizardCombinedData = SetupWizardIncomeState & SetupWizardSpendingState;
export type SetupWizardUpdate<T extends object> = <K extends keyof T>(key: K, value: T[K]) => void;

const PAGES: WizardPageMeta[] = [
  { id: "welcome", title: "Welcome", subtitle: "A quick setup for cleaner audits and calmer money decisions.", effort: "30 sec" },
  { id: "method", title: "How Catalyst Works", subtitle: "The weekly loop behind every briefing.", effort: "30 sec", optional: true },
  { id: "import", title: "Import Data", subtitle: "Restore a backup first if you already have one.", effort: "Optional", optional: true },
  { id: "profile", title: "Your Profile", subtitle: "Region and household context that shape your plan.", effort: "1 min" },
  { id: "pass1", title: "Cash Flow", subtitle: "Pay rhythm and weekly spending guardrails.", effort: "Required" },
  { id: "pass2", title: "Safety Targets", subtitle: "Reserve targets and tax context for safer recommendations.", effort: "Optional", optional: true },
  { id: "pass3", title: "Connections & Security", subtitle: "Link accounts, choose your setup, and lock the app down.", effort: "Optional", optional: true },
  { id: "done", title: "All Set!", subtitle: "" },
];
const TOTAL = PAGES.length;
const SETUP_WIZARD_DRAFT_KEY = "setup-wizard-draft";

import { trackFunnel } from "../funnelAnalytics.js";
import { scheduleWinbackNotifications } from "../winbackNotifications.js";

interface SetupWizardProps {
  onPreviewSample?: () => Promise<void> | void;
}

export default function SetupWizard({ onPreviewSample }: SetupWizardProps) {
  const { setRequireAuth, setAppPasscode, setUseFaceId, setIsLocked, setLockTimeout } =
    useSecurity() as SecurityContextValue;
  const { setOnboardingComplete, navTo } = useNavigation() as NavigationContextValue;
  const { themeMode, setThemeMode, setFinancialConfig } = useSettings();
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
  const prefersReducedMotion =
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const [income, setIncome] = useState<SetupWizardIncomeState>({
    preferredName: "",
    payFrequency: "bi-weekly",
    payday: "Friday",
    incomeType: "salary",
    hourlyRateNet: "",
    typicalHours: "",
    averagePaycheck: "",
    commissionBasePaycheck: "",
    paycheckStandard: "",
    paycheckFirstOfMonth: "",
    differentPaycheckOrdinal: "1",
    isContractor: false,
    taxBracketPercent: "",
    paycheckDepositAccount: "checking",
    currencyCode: "USD",
    stateCode: "",
    birthYear: "",
    dependents: "0",
    filingStatus: "single",
    housingType: "",
    monthlyRent: "",
    mortgagePayment: "",
  });
  const [spending, setSpending] = useState<SetupWizardSpendingState>({
    weeklySpendAllowance: "",
    emergencyFloor: "",
    checkingBuffer: "",
    greenStatusTarget: "",
    emergencyReserveTarget: "",
    defaultAPR: "24.99",
    trackRothContributions: false,
    rothAnnualLimit: "",
    track401k: false,
    k401AnnualLimit: "",
    k401EmployerMatchPct: "",
    k401EmployerMatchLimit: "",
    trackHSA: false,
    trackCrypto: false,
  });
  const [ai, setAi] = useState<SetupWizardAiState>({
    aiProvider: "backend",
    aiModel: getPreferredModelForTier(shouldShowGating() ? "free" : "pro"),
    apiKey: "",
  });
  const [security, setSecurity] = useState<SetupWizardSecurityState>({
    pinEnabled: false,
    pin: "",
    lockTimeout: 0,
    useFaceId: false,
    autoBackupInterval: "off",
  });
  const hasPremiumAiAccess = userHasUnlockedProAccess || !shouldShowGating();
  const isDraftIncome = (value: unknown): value is Partial<SetupWizardIncomeState> =>
    Boolean(value && typeof value === "object" && !Array.isArray(value));
  const isDraftSpending = (value: unknown): value is Partial<SetupWizardSpendingState> =>
    Boolean(value && typeof value === "object" && !Array.isArray(value));
  const normalizeDraftStep = (value: unknown): number | null => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed >= TOTAL) return null;
    return parsed;
  };
  const applySetupDraft = useCallback((draft: unknown): boolean => {
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) return false;
    const candidate = draft as Partial<{
      step: unknown;
      fastTrack: unknown;
      income: unknown;
      spending: unknown;
      bankAccounts: unknown;
      cards: unknown;
      renewals: unknown;
    }>;
    const draftStep = normalizeDraftStep(candidate.step);
    if (draftStep == null || !isDraftIncome(candidate.income) || !isDraftSpending(candidate.spending)) return false;
    const draftIncome = candidate.income;
    const draftSpending = candidate.spending;
    setIncome((prev) => ({ ...prev, ...draftIncome }));
    setSpending((prev) => ({ ...prev, ...draftSpending }));
    setFastTrack(Boolean(candidate.fastTrack));
    if (Array.isArray(candidate.bankAccounts)) setBankAccounts(candidate.bankAccounts as BankAccount[]);
    if (Array.isArray(candidate.cards)) setCards(candidate.cards as Card[]);
    if (Array.isArray(candidate.renewals)) setRenewals(candidate.renewals as Renewal[]);
    setStep(draftStep);
    return true;
  }, []);
  const persistSetupDraft = useCallback(
    (overrides: Partial<{
      step: number;
      fastTrack: boolean;
      income: SetupWizardIncomeState;
      spending: SetupWizardSpendingState;
      bankAccounts: BankAccount[];
      cards: Card[];
      renewals: Renewal[];
    }> = {}) => {
      const draft = {
        step: overrides.step ?? step,
        fastTrack: overrides.fastTrack ?? fastTrack,
        income: overrides.income ?? income,
        spending: overrides.spending ?? spending,
        bankAccounts: overrides.bankAccounts ?? bankAccounts,
        cards: overrides.cards ?? cards,
        renewals: overrides.renewals ?? renewals,
        updatedAt: new Date().toISOString(),
      };
      void db.set(SETUP_WIZARD_DRAFT_KEY, draft);
    },
    [bankAccounts, cards, fastTrack, income, renewals, spending, step]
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
      if (onboardingComplete) {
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

  const goToStep = (nextStep: number, overrides: Partial<{ fastTrack: boolean; income: SetupWizardIncomeState; spending: SetupWizardSpendingState }> = {}): void => {
    const boundedStep = Math.max(0, Math.min(nextStep, TOTAL - 1));
    persistSetupDraft({ step: boundedStep, ...overrides });
    setStep(boundedStep);
  };
  const next = (): void => goToStep(step + 1);
  const back = (): void => goToStep(step - 1);
  const skip = (): void => next();
  const startFast = (): void => {
    const nextIncome = {
      ...income,
      incomeType: income.incomeType || "salary",
      paycheckDepositAccount: income.paycheckDepositAccount || "checking",
    };
    setIncome(nextIncome);
    setFastTrack(true);
    goToStep(PAGES.findIndex((page) => page.id === "pass1"), { fastTrack: true, income: nextIncome });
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

  const parseMoneyInput = (value: string, fallback: unknown = 0): number => {
    const parsed = parseFloat(String(value || "").replace(",", "."));
    return Number.isFinite(parsed) ? parsed : Number(fallback) || 0;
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
      setFinancialConfig(merged);
      setActiveCurrencyCode(merged.currencyCode || "USD");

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
      setOnboardingComplete(true);
      setIsLocked?.(false);
      void trackFunnel("setup_completed");
      void scheduleWinbackNotifications();
      if (goToDashboard) {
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

  const handleSecuritySkip = async (): Promise<void> => {
    setSaving(true);
    try {
      await db.set("lock-timeout", security.lockTimeout);
      await db.set("auto-backup-interval", security.autoBackupInterval || "off");
      setLockTimeout?.(security.lockTimeout);
      await db.set("onboarding-complete", true);
      clearSetupDraft();
      setOnboardingComplete(true);
      setIsLocked?.(false);
      void trackFunnel("setup_completed");
      void scheduleWinbackNotifications();
      next();
    } catch {
      // ignore
    }
    setSaving(false);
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

  const pageId = PAGES[step]?.id;
  if (!pageId) return null;
  const fastTrackMeta: WizardPageMeta = {
    id: "pass1",
    title: "Quick Start",
    subtitle: "Capture the minimum inputs for a trustworthy first audit. Everything else can wait.",
    effort: "1 step",
  };
  const headerStep = fastTrack ? 0 : step;
  const headerTotal = fastTrack ? 1 : TOTAL;
  const headerPage = fastTrack ? fastTrackMeta : null;
  const activeHeaderPage = headerPage || PAGES[headerStep];
  const headerBadgeTone = fastTrack
    ? "quick"
    : pageId === "done"
      ? "complete"
      : activeHeaderPage?.optional
        ? "optional"
        : "required";
  const headerBadge = fastTrack ? "Quick" : pageId === "done" ? "Complete" : activeHeaderPage?.optional ? "Optional" : "Required";
  const handlePass1Next = (): void => {
    if (fastTrack) {
      void saveAndFinish({ goToDashboard: true });
      return;
    }
    next();
  };
  const handlePass1Back = (): void => {
    if (fastTrack) {
      setFastTrack(false);
      setStep(0);
      return;
    }
    back();
  };

  const combinedData: SetupWizardCombinedData = { ...income, ...spending };
  const handleCombinedChange = <K extends keyof SetupWizardCombinedData>(key: K, value: SetupWizardCombinedData[K]): void => {
    if (key in income) {
      updateIncome(key as keyof SetupWizardIncomeState, value as SetupWizardIncomeState[keyof SetupWizardIncomeState]);
    } else {
      updateSpending(key as keyof SetupWizardSpendingState, value as SetupWizardSpendingState[keyof SetupWizardSpendingState]);
    }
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
          @keyframes slideFadeIn {
            from { opacity: 0; transform: translateY(20px) scale(0.98); }
            to { opacity: 1; transform: translateY(0) scale(1); }
          }
          .wiz-input { transition: border-color 0.18s ease, box-shadow 0.18s ease; }
          .wiz-input:focus { border-color: ${T.accent.primary} !important; box-shadow: 0 0 0 2px ${T.accent.primary}22 !important; }
          .wiz-btn:focus-visible,
          .wiz-switch:focus-visible,
          .wiz-tap:focus-visible {
            outline: none;
            box-shadow: 0 0 0 3px ${T.accent.primary}30 !important;
          }
          @media (prefers-reduced-motion: reduce) {
            .wiz-page-enter {
              animation: none !important;
            }
          }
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
                {pageId === "method" && <LazyPageMethod onNext={next} onBack={back} onSkip={skip} />}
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
                    nextLabel={fastTrack ? "Save & Go to Dashboard" : "Next →"}
                  />
                )}
                {pageId === "pass2" && <LazyPagePass2 data={combinedData} onChange={handleCombinedChange} onNext={next} onBack={back} onSkip={skip} />}
                {pageId === "pass3" && (
                  <LazyPagePass3
                    ai={ai}
                    security={security}
                    spending={spending}
                    updateAi={updateAi}
                    updateSecurity={updateSecurity}
                    updateSpending={updateSpending}
                    themeMode={themeMode as ThemeMode}
                    setThemeMode={setThemeMode}
                    onNext={handleSecurityNext}
                    onBack={back}
                    onSkip={handleSecuritySkip}
                    saving={saving}
                    isPro={hasPremiumAiAccess}
                  />
                )}
                {pageId === "done" && <LazyPageDone onFinish={handleFinish} />}
              </Suspense>
            )}
          </div>
      </WizardContent>
    </WizardShell>
  );
}
