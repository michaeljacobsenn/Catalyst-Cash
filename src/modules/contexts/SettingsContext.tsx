import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
    useMemo,
    useRef,
    useReducer,
    useState,
    type Dispatch,
    type ReactNode,
    type SetStateAction,
  } from "react";
  import type { CatalystCashConfig } from "../../types/index.js";
  import { setActiveCurrencyCode } from "../currency.js";
  import { isDemoFinancialConfig } from "../demoReset.js";
  import { sanitizeIssuerBoosts,setActiveIssuerBoosts } from "../issuerBoosts.js";
  import { sanitizeManualInvestmentHoldings } from "../investmentHoldings.js";
  import { log } from "../logger.js";
  import { cancelPaydayReminder,getNotificationPermission,requestNotificationPermission,schedulePaydayReminder } from "../notifications.js";
  import { normalizeAcknowledgedDuplicateKeys } from "../plaidDuplicateResolution.js";
  import { DEFAULT_MODEL_ID,DEFAULT_PROVIDER_ID,getProvider } from "../providers.js";
  import { getSecretStorageStatus,migrateToSecureItem } from "../secureStore.js";
  import { getCurrentTier,getPreferredModelForTier,normalizeModelForTier } from "../subscription.js";
  import { db } from "../utils.js";

interface ProviderConfig {
  id: string;
  keyStorageKey?: string | null;
}

export type PersonaMode = "coach" | "nerd" | null;
export type BackupInterval = "off" | "daily" | "weekly" | "monthly";
export type NotificationPermissionState = "granted" | "denied" | "prompt";
export type ThemeMode = "system" | "light" | "dark";
export const DEFAULT_THEME_MODE: ThemeMode = "dark";

interface SettingsProviderProps {
  children: ReactNode;
}

type SetFieldAction = {
  [K in keyof CatalystCashConfig]: {
    type: "SET_FIELD";
    field: K;
    value: CatalystCashConfig[K];
  };
}[keyof CatalystCashConfig];

interface MergeFinancialConfigAction {
  type: "MERGE";
  payload: Partial<CatalystCashConfig>;
}

interface ReplaceFinancialConfigAction {
  type: "REPLACE";
  payload: CatalystCashConfig;
}

interface FunctionalUpdateFinancialConfigAction {
  type: "FUNCTIONAL_UPDATE";
  updater: (state: CatalystCashConfig) => CatalystCashConfig;
}

interface ResetYtdFinancialConfigAction {
  type: "RESET_YTD";
}

export type FinancialConfigAction =
  | SetFieldAction
  | MergeFinancialConfigAction
  | ReplaceFinancialConfigAction
  | FunctionalUpdateFinancialConfigAction
  | ResetYtdFinancialConfigAction;

export type SetFinancialConfigArg =
  | FinancialConfigAction
  | Partial<CatalystCashConfig>
  | ((prev: CatalystCashConfig) => CatalystCashConfig);

export type SetFinancialConfig = (valueOrFn: SetFinancialConfigArg) => void;

export interface SettingsContextValue {
  apiKey: string;
  setApiKey: Dispatch<SetStateAction<string>>;
  aiProvider: string;
  setAiProvider: Dispatch<SetStateAction<string>>;
  aiModel: string;
  setAiModel: Dispatch<SetStateAction<string>>;
  persona: PersonaMode;
  setPersona: Dispatch<SetStateAction<PersonaMode>>;
  personalRules: string;
  setPersonalRules: Dispatch<SetStateAction<string>>;
  autoBackupInterval: BackupInterval;
  setAutoBackupInterval: Dispatch<SetStateAction<BackupInterval>>;
  notifPermission: NotificationPermissionState;
  setNotifPermission: Dispatch<SetStateAction<NotificationPermissionState>>;
  aiConsent: boolean;
  setAiConsent: Dispatch<SetStateAction<boolean>>;
  showAiConsent: boolean;
  setShowAiConsent: Dispatch<SetStateAction<boolean>>;
  showNotifPrePrompt: boolean;
  dismissNotifPrePrompt: (allowed: boolean) => Promise<void>;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  themeTick: number;
  financialConfig: CatalystCashConfig;
  setFinancialConfig: SetFinancialConfig;
  isSettingsReady: boolean;
  rehydrateSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);
const SETTINGS_BOOT_TIMEOUT_MS = 1500;
const SETTINGS_STORAGE_BOOT_TIMEOUT_MS = 4200;

export function resolveStoredThemeMode(savedTheme: ThemeMode | null | undefined, pendingOverride: ThemeMode | null | undefined): ThemeMode {
  return pendingOverride || savedTheme || DEFAULT_THEME_MODE;
}

function sanitizeStoredPersona(value: unknown): PersonaMode {
  return value === "coach" || value === "nerd" ? value : null;
}

function getFallbackStorageStatus() {
  if (Capacitor.isNativePlatform()) {
    return {
      platform: "native",
      available: false,
      mode: "native-unavailable",
      canPersistSecrets: false,
      isHardwareBacked: false,
      message:
        "Secure iOS storage is unavailable. App passcodes, linked identity, API keys, and device secrets will not be persisted until native secure storage is restored.",
    };
  }

  return {
    platform: "web",
    available: false,
    mode: "web-limited",
    canPersistSecrets: false,
    isHardwareBacked: false,
    message:
      "Browser storage is not treated as secure storage. App Lock, linked identity, cloud sync credentials, and other secrets are available only in the native iPhone app.",
  };
}

async function withSettingsBootFallback<T>(step: string, task: () => Promise<T>, fallback: T, timeoutMs = SETTINGS_BOOT_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${step} timed out`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    void log.warn("settings", "Settings boot step failed", {
      step,
      error: error instanceof Error ? error.message : String(error),
    });
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const DEFAULT_FINANCIAL_CONFIG: CatalystCashConfig = {
  preferredName: "",
  payday: "Friday",
  paycheckTime: "06:00",
  paycheckStandard: 0.0,
  paycheckFirstOfMonth: 0.0,
  payFrequency: "bi-weekly",
  weeklySpendAllowance: 0.0,
  emergencyFloor: 0.0,
  checkingBuffer: 0.0,
  heavyHorizonStart: 15,
  heavyHorizonEnd: 45,
  heavyHorizonThreshold: 0.0,
  greenStatusTarget: 0.0,
  emergencyReserveTarget: 0.0,
  habitName: "Coffee Pods",
  habitRestockCost: 25,
  habitCheckThreshold: 6,
  habitCriticalThreshold: 3,
  trackHabits: false,
  defaultAPR: 24.99,
  arbitrageTargetAPR: 6.0,
  fireExpectedReturnPct: 7.0,
  fireInflationPct: 2.5,
  fireSafeWithdrawalPct: 4.0,
  investmentBrokerage: 0.0,
  investmentRoth: 0.0,
  investmentsAsOfDate: "",
  trackRothContributions: false,
  rothContributedYTD: 0.0,
  rothAnnualLimit: 0.0,
  autoTrackRothYTD: true,
  track401k: false,
  k401Balance: 0.0,
  k401ContributedYTD: 0.0,
  k401AnnualLimit: 0.0,
  autoTrack401kYTD: true,
  k401EmployerMatchPct: 0,
  k401EmployerMatchLimit: 0,
  k401VestingPct: 100,
  k401StockPct: 90,
  overrideBrokerageValue: false,
  overrideRothValue: false,
  override401kValue: false,
  trackHSA: false,
  hsaBalance: 0,
  hsaContributedYTD: 0,
  hsaAnnualLimit: 4300,
  overrideHSAValue: false,
  paydayReminderEnabled: true,
  trackBrokerage: false,
  trackRoth: false,
  brokerageStockPct: 90,
  rothStockPct: 90,
  budgetCategories: [],
  savingsGoals: [],
  nonCardDebts: [],
  excludedNonCardDebtIds: [],
  incomeSources: [],
  creditScore: null,
  creditScoreDate: "",
  creditUtilization: null,
  taxWithholdingRate: 0,
  quarterlyTaxEstimate: 0,
  isContractor: false,
  homeEquity: 0,
  vehicleValue: 0,
  otherAssets: [],
  otherAssetsLabel: "",
  insuranceDeductibles: [],
  bigTicketItems: [],
  plaidInvestments: [],
  deletedHoldingSymbols: {},
  deletedHoldingIds: [],
  excludedInvestmentSourceIds: [],
  acknowledgedDuplicateKeys: [],
  currencyCode: "USD",
  stateCode: "",
  birthYear: null,
  housingType: "",
  monthlyRent: 0,
  mortgagePayment: 0,
  customValuations: {},
  issuerBoosts: {},
};

function financialConfigReducer(
  state: CatalystCashConfig,
  action: FinancialConfigAction | undefined
): CatalystCashConfig {
  const normalizeConfig = (next: CatalystCashConfig) => ({
    ...sanitizeManualInvestmentHoldings(next),
    issuerBoosts: sanitizeIssuerBoosts(next?.issuerBoosts),
    acknowledgedDuplicateKeys: normalizeAcknowledgedDuplicateKeys(next?.acknowledgedDuplicateKeys),
  }) as CatalystCashConfig;
  if (!action) return state;
  if (action.type === "SET_FIELD") {
    return normalizeConfig({ ...state, [action.field]: action.value } as CatalystCashConfig);
  }
  if (action.type === "MERGE") {
    return normalizeConfig({ ...state, ...action.payload } as CatalystCashConfig);
  }
  if (action.type === "REPLACE") {
    const next = normalizeConfig({ ...action.payload });
    // Foreground rehydrates replay the stored config; keep the previous
    // identity when the content is unchanged so consumers and persistence
    // effects keyed on financialConfig don't re-fire app-wide.
    try {
      if (JSON.stringify(state) === JSON.stringify(next)) return state;
    } catch {
      // fall through to the new object
    }
    return next;
  }
  if (action.type === "FUNCTIONAL_UPDATE") {
    return normalizeConfig(action.updater(state));
  }
  if (action.type === "RESET_YTD") {
    return normalizeConfig({ ...state, rothContributedYTD: 0, k401ContributedYTD: 0 });
  }
  return state;
}

export function SettingsProvider({ children }: SettingsProviderProps) {
  const [apiKey, setApiKey] = useState<string>("");
  const [aiProvider, setAiProvider] = useState<string>(DEFAULT_PROVIDER_ID);
  const [aiModel, setAiModel] = useState<string>(DEFAULT_MODEL_ID);
  const [persona, setPersona] = useState<PersonaMode>(null);
  const [personalRules, setPersonalRules] = useState<string>("");
  const [autoBackupInterval, setAutoBackupInterval] = useState<BackupInterval>("off");
  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>("prompt");
  const [aiConsent, setAiConsent] = useState<boolean>(false);
  const [showAiConsent, setShowAiConsent] = useState<boolean>(false);
  const [showNotifPrePrompt, setShowNotifPrePrompt] = useState<boolean>(false);
  const [themeMode, setThemeModeRaw] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [themeTick, forceRender] = useState<number>(0);
  const pendingThemeOverrideRef = useRef<ThemeMode | null>(null);
  const isSettingsReadyRef = useRef(false);
  const financialConfigRef = useRef<CatalystCashConfig>(DEFAULT_FINANCIAL_CONFIG);
  const [financialConfig, dispatchFinConfig] = useReducer(financialConfigReducer, DEFAULT_FINANCIAL_CONFIG);
  const [isSettingsReady, setIsSettingsReady] = useState<boolean>(false);

  useEffect(() => {
    isSettingsReadyRef.current = isSettingsReady;
  }, [isSettingsReady]);

  useEffect(() => {
    financialConfigRef.current = financialConfig;
    setActiveIssuerBoosts(financialConfig.issuerBoosts);
  }, [financialConfig]);

  const persistFinancialConfig = useCallback((nextConfig: CatalystCashConfig) => {
    if (!isSettingsReadyRef.current) return;
    if (isDemoFinancialConfig(nextConfig)) return;
    void db.set("financial-config", nextConfig).catch((error: unknown) => {
      void log.warn("settings", "Failed to persist financial config immediately", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, []);

  const flushFinancialConfig = useCallback(async () => {
    if (!isSettingsReadyRef.current) return;
    if (isDemoFinancialConfig(financialConfigRef.current)) return;
    await db.set("financial-config", financialConfigRef.current).catch((error: unknown) => {
      void log.warn("settings", "Financial config persistence flush failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, []);

  useEffect(() => {
    const flush = () => {
      void flushFinancialConfig();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    let pauseHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener("pause", flush).then((handle) => {
        pauseHandle = handle;
      }).catch(() => {});
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      pauseHandle?.remove().catch(() => {});
    };
  }, [flushFinancialConfig]);

  const setFinancialConfig = useCallback<SetFinancialConfig>((valueOrFn) => {
    let action: FinancialConfigAction;
    if (typeof valueOrFn === "function") {
      action = { type: "FUNCTIONAL_UPDATE", updater: valueOrFn };
    } else if (valueOrFn && typeof valueOrFn === "object" && "type" in valueOrFn) {
      action = valueOrFn as FinancialConfigAction;
    } else {
      action = { type: "MERGE", payload: valueOrFn ?? {} };
    }
    const nextConfig = financialConfigReducer(financialConfigRef.current, action);
    financialConfigRef.current = nextConfig;
    dispatchFinConfig(action);
    setActiveCurrencyCode(nextConfig.currencyCode || "USD");
    persistFinancialConfig(nextConfig);
  }, [persistFinancialConfig]);

  const rehydrateSettings = useCallback(async (): Promise<void> => {
    try {
      setApiKey("");
      setAiProvider(DEFAULT_PROVIDER_ID);
      setAiModel(DEFAULT_MODEL_ID);
      setPersona(null);
      setPersonalRules("");
      setAutoBackupInterval("off");
      setNotifPermission("prompt");
      setAiConsent(false);
      setShowAiConsent(false);
      // financialConfig is intentionally NOT reset to defaults here: doing so
      // published a default-config identity on every foreground rehydrate,
      // re-rendering all consumers twice. Defaults are applied below only
      // when no stored config survives the reload.
      const applyDefaultFinancialConfig = () => {
        financialConfigRef.current = DEFAULT_FINANCIAL_CONFIG;
        dispatchFinConfig({ type: "REPLACE", payload: DEFAULT_FINANCIAL_CONFIG });
        setActiveCurrencyCode(DEFAULT_FINANCIAL_CONFIG.currencyCode || "USD");
      };

      const secretStorageStatus = await withSettingsBootFallback(
        "secret-storage-status",
        () => getSecretStorageStatus(),
        getFallbackStorageStatus(),
        SETTINGS_STORAGE_BOOT_TIMEOUT_MS
      );

      const [
        legacyKey,
        provId,
        modId,
        finConf,
        personalRulesValue,
        consent,
        savedPersona,
        backupInterval,
        savedTheme,
      ] = (await Promise.all([
        db.get("api-key"),
        db.get("ai-provider"),
        db.get("ai-model"),
        db.get("financial-config"),
        db.get("personal-rules"),
        db.get("ai-consent-accepted"),
        db.get("ai-persona"),
        db.get("auto-backup-interval"),
        db.get("theme-mode"),
      ])) as [
        string | null,
        string | null,
        string | null,
        Partial<CatalystCashConfig> | null,
        string | null,
        boolean | null,
        PersonaMode,
        BackupInterval | null,
        ThemeMode | null,
      ];

      const notifStatus = await withSettingsBootFallback(
        "notification-permission",
        () => getNotificationPermission(),
        "denied" as const
      );
      const notifGranted = notifStatus === "granted";

      setNotifPermission(notifGranted ? "granted" : notifStatus === "prompt" ? "prompt" : "denied");

      // Show pre-prompt if OS hasn't been asked yet and the user is new (no saved config)
      if (notifStatus === "prompt" && !finConf) {
        setShowNotifPrePrompt(true);
      }

      const effectiveTier = await withSettingsBootFallback(
        "subscription-tier",
        () => getCurrentTier(),
        { id: "free" }
      );
      const validProvider = getProvider(provId || DEFAULT_PROVIDER_ID) as ProviderConfig;
      const validModelId = normalizeModelForTier(
        effectiveTier.id,
        modId || getPreferredModelForTier(effectiveTier.id) || DEFAULT_MODEL_ID,
        validProvider.id
      );
      setAiProvider(validProvider.id);
      setAiModel(validModelId);
      if (modId !== validModelId) {
        await db.set("ai-model", validModelId);
      }

      const provKey = validProvider.keyStorageKey && secretStorageStatus.canPersistSecrets
        ? ((await withSettingsBootFallback(
            "provider-key-migration",
            () => migrateToSecureItem(validProvider.keyStorageKey, legacyKey, () => db.del("api-key")),
            null,
            SETTINGS_STORAGE_BOOT_TIMEOUT_MS
          )) as string | null)
        : null;

      if (provKey) {
        setApiKey(provKey);
      } else if (legacyKey && !secretStorageStatus.canPersistSecrets) {
        await db.del("api-key");
      }

      if (personalRulesValue) setPersonalRules(personalRulesValue);
      if (consent) setAiConsent(true);
      const sanitizedPersona = sanitizeStoredPersona(savedPersona);
      setPersona(sanitizedPersona);
      if (savedPersona !== sanitizedPersona) {
        await db.set("ai-persona", sanitizedPersona);
      }
      setAutoBackupInterval(backupInterval || "off");

      const resolvedTheme = resolveStoredThemeMode(savedTheme, pendingThemeOverrideRef.current);
      setThemeModeRaw(resolvedTheme);

      if (finConf) {
        if (isDemoFinancialConfig(finConf) && !(finConf as { _preDemoSnapshot?: unknown })._preDemoSnapshot) {
          await db.del("financial-config");
          applyDefaultFinancialConfig();
          return;
        }
        const merged: CatalystCashConfig = { ...DEFAULT_FINANCIAL_CONFIG, ...finConf };
        const currentYear = new Date().getFullYear();
        const lastResetYear = (await db.get("ytd-reset-year")) as number | null;

        if (lastResetYear && lastResetYear < currentYear) {
          merged.rothContributedYTD = 0;
          merged.k401ContributedYTD = 0;
          db.set("ytd-reset-year", currentYear);
          db.set("financial-config", merged);
        } else if (!lastResetYear) {
          db.set("ytd-reset-year", currentYear);
        }

        if (merged.paydayReminderEnabled === undefined || merged.paydayReminderEnabled === null) {
          merged.paydayReminderEnabled = notifGranted;
        } else if (!notifGranted) {
          merged.paydayReminderEnabled = false;
        }

        financialConfigRef.current = merged;
        dispatchFinConfig({ type: "REPLACE", payload: merged });
        setActiveCurrencyCode(merged.currencyCode || "USD");
      } else {
        applyDefaultFinancialConfig();
      }
    } catch (error: unknown) {
      void log.error("settings", "Settings context initialization failed", error);
    }
  }, []);

  useEffect(() => {
    const initSettings = async (): Promise<void> => {
      try {
        await rehydrateSettings();
      } finally {
        setIsSettingsReady(true);
      }
    };

    void initSettings();
  }, [rehydrateSettings]);

  useEffect(() => {
    if (isSettingsReady) db.set("ai-provider", aiProvider);
  }, [aiProvider, isSettingsReady]);

  useEffect(() => {
    if (isSettingsReady) db.set("ai-model", aiModel);
  }, [aiModel, isSettingsReady]);

  useEffect(() => {
    if (isSettingsReady) {
      if (!isDemoFinancialConfig(financialConfig)) db.set("financial-config", financialConfig);
      setActiveCurrencyCode(financialConfig.currencyCode || "USD");
    }
  }, [financialConfig, isSettingsReady]);

  useEffect(() => {
    if (isSettingsReady) db.set("personal-rules", personalRules);
  }, [personalRules, isSettingsReady]);

  useEffect(() => {
    if (isSettingsReady) db.set("ai-consent-accepted", aiConsent);
  }, [aiConsent, isSettingsReady]);

  useEffect(() => {
    if (isSettingsReady) db.set("ai-persona", persona);
  }, [persona, isSettingsReady]);

  useEffect(() => {
    if (isSettingsReady) db.set("theme-mode", themeMode);
  }, [themeMode, isSettingsReady]);

  const setThemeMode = useCallback((mode: ThemeMode): void => {
    pendingThemeOverrideRef.current = mode;
    setThemeModeRaw((prevMode) => (prevMode === mode ? prevMode : mode));
    forceRender((count: number) => count + 1);
    void db.set("theme-mode", mode);
  }, []);

  useEffect(() => {
    if (!isSettingsReady) return;
    pendingThemeOverrideRef.current = null;
  }, [isSettingsReady, themeMode]);

  useEffect(() => {
    if (themeMode !== "system") return;
    const mediaQuery = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!mediaQuery) return;
    const handler = (event: MediaQueryListEvent): void => {
      void event;
      forceRender((count: number) => count + 1);
    };
    mediaQuery.addEventListener("change", handler);
    return () => mediaQuery.removeEventListener("change", handler);
  }, [themeMode]);

  useEffect(() => {
    if (!isSettingsReady || !financialConfig.payday) return;
    if (financialConfig.paydayReminderEnabled !== false) {
      // If OS hasn't been asked yet, show the pre-prompt modal
      // (covers settings-toggle case, not just first boot)
      getNotificationPermission().then(status => {
        if (status === "prompt") {
          setShowNotifPrePrompt(true);
        } else {
          schedulePaydayReminder(financialConfig.payday, financialConfig.paycheckTime).catch(() => {});
        }
      }).catch(() => {
        schedulePaydayReminder(financialConfig.payday, financialConfig.paycheckTime).catch(() => {});
      });
    } else {
      cancelPaydayReminder().catch(() => {});
    }
  }, [isSettingsReady, financialConfig.paydayReminderEnabled, financialConfig.payday, financialConfig.paycheckTime]);

  const dismissNotifPrePrompt = useCallback(async (allowed: boolean) => {
    setShowNotifPrePrompt(false);
    if (allowed) {
      const granted = await requestNotificationPermission();
      setNotifPermission(granted ? "granted" : "denied");
      if (granted) {
        setFinancialConfig({ type: "SET_FIELD", field: "paydayReminderEnabled", value: true });
      }
    } else {
      setFinancialConfig({ type: "SET_FIELD", field: "paydayReminderEnabled", value: false });
    }
  }, [setFinancialConfig]);

  const value = useMemo<SettingsContextValue>(() => ({
    apiKey,
    setApiKey,
    aiProvider,
    setAiProvider,
    aiModel,
    setAiModel,
    persona,
    setPersona,
    personalRules,
    setPersonalRules,
    autoBackupInterval,
    setAutoBackupInterval,
    notifPermission,
    setNotifPermission,
    aiConsent,
    setAiConsent,
    showAiConsent,
    setShowAiConsent,
    showNotifPrePrompt,
    dismissNotifPrePrompt,
    themeMode,
    setThemeMode,
    themeTick,
    financialConfig,
    setFinancialConfig,
    isSettingsReady,
    rehydrateSettings,
  }), [
    apiKey,
    aiProvider,
    aiModel,
    persona,
    personalRules,
    autoBackupInterval,
    notifPermission,
    aiConsent,
    showAiConsent,
    showNotifPrePrompt,
    dismissNotifPrePrompt,
    themeMode,
    setThemeMode,
    themeTick,
    financialConfig,
    setFinancialConfig,
    isSettingsReady,
    rehydrateSettings,
  ]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettings = (): SettingsContextValue => {
  const context = useContext(SettingsContext);
  if (!context) throw new Error("useSettings must be used within a SettingsProvider");
  return context;
};

export const useOptionalSettings = (): SettingsContextValue | null => useContext(SettingsContext);
