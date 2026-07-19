import type {
  BigTicketItem,
  CatalystCashConfig,
  HousingType,
  IncomeSource,
  IncomeType,
  NonCardDebt,
  OnboardingProfile,
  PaycheckDepositAccount,
  PayFrequency,
  SavingsGoal,
  UserIntentId,
} from "../../../types/index.js";
import { suggestCurrencyCodeForLocale } from "../../currency.js";
import { getIntentDefinitions, MONEY_FEELING_RULE_SEEDS } from "../../onboarding/intents.js";
import { buildWizardFlow, clampWizardStep, findWizardPageIndex, type WizardPageId, type WizardPageMeta } from "./flow.js";

export interface ToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
}

export interface SecurityContextValue {
  setRequireAuth?: ((value: boolean) => void) | undefined;
  setAppPasscode?: ((value: string) => void) | undefined;
  setUseFaceId?: ((value: boolean) => void) | undefined;
  setIsLocked?: ((value: boolean) => void) | undefined;
  setLockTimeout?: ((value: number) => void) | undefined;
  updateAppLockPolicy?: ((policy: { requireAuth: boolean; useFaceId: boolean; lockTimeout: number }) => Promise<void>) | undefined;
  secretStorageStatus?: {
    mode: "native-secure" | "native-checking" | "native-unavailable" | "web-limited";
  };
}

export interface NavigationContextValue {
  setOnboardingComplete: (value: boolean) => void;
  navTo?: ((tab: "dashboard" | "audit") => void) | undefined;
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
  filingStatus: "" | "single" | "married_filing_jointly";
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

export function createInitialIncomeState(): SetupWizardIncomeState {
  return {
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
    currencyCode: suggestCurrencyCodeForLocale(),
    stateCode: "",
    birthYear: "",
    dependents: "",
    filingStatus: "",
    housingType: "",
    monthlyRent: "",
    mortgagePayment: "",
  };
}

export function createInitialSpendingState(): SetupWizardSpendingState {
  return {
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
  };
}

export function createInitialAiState(defaultModel: string): SetupWizardAiState {
  return {
    aiProvider: "backend",
    aiModel: defaultModel,
    apiKey: "",
  };
}

export function createInitialSecurityState(): SetupWizardSecurityState {
  return {
    pinEnabled: false,
    pin: "",
    lockTimeout: 0,
    useFaceId: false,
    autoBackupInterval: "off",
  };
}

export function isDraftIncome(value: unknown): value is Partial<SetupWizardIncomeState> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function isDraftSpending(value: unknown): value is Partial<SetupWizardSpendingState> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function isDraftProfile(value: unknown): value is OnboardingProfile {
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (value as Partial<OnboardingProfile>).version === 1 &&
      Array.isArray((value as Partial<OnboardingProfile>).intents)
  );
}

export function normalizeDraftStep(value: unknown, flow: WizardPageMeta[]): number | null {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return clampWizardStep(flow, parsed);
}

interface SetupWizardDraftCandidate {
  step?: unknown;
  pageId?: unknown;
  fastTrack?: unknown;
  profile?: unknown;
  income?: unknown;
  spending?: unknown;
  bankAccounts?: unknown;
  cards?: unknown;
  renewals?: unknown;
  nonCardDebts?: unknown;
  savingsGoal?: unknown;
  incomeSources?: unknown;
  bigTicketItems?: unknown;
  creditScore?: unknown;
  selectedPlanActionId?: unknown;
  exposureId?: unknown;
  trialDeferred?: unknown;
  valueOrigins?: unknown;
}

interface ParsedSetupWizardDraft {
  candidate: SetupWizardDraftCandidate;
  draftProfile: OnboardingProfile | null;
  draftFastTrack: boolean;
  draftStep: number;
  draftPageId: WizardPageId;
  draftIncome: Partial<SetupWizardIncomeState>;
  draftSpending: Partial<SetupWizardSpendingState>;
  selectedPlanActionId: UserIntentId | null;
  exposureId: string | null;
  trialDeferred: boolean;
}

export function parseSetupWizardDraft(
  draft: unknown,
  options: { trialEligible?: boolean } = {}
): ParsedSetupWizardDraft | null {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
  const candidate = draft as SetupWizardDraftCandidate;
  const draftProfile = isDraftProfile(candidate.profile) ? candidate.profile : null;
  const draftFastTrack = Boolean(candidate.fastTrack);
  const draftFlow = buildWizardFlow(draftProfile, draftFastTrack ? "quick" : "full", options);
  const storedPageId = typeof candidate.pageId === "string" ? candidate.pageId as WizardPageId : null;
  const restoredPageId = storedPageId === "wealth"
    ? (["safety", "planPreview", "done"] as const).find((pageId) => findWizardPageIndex(draftFlow, pageId) >= 0) || null
    : storedPageId;
  const storedPageIndex = restoredPageId ? findWizardPageIndex(draftFlow, restoredPageId) : -1;
  const draftStep = storedPageIndex >= 0 ? storedPageIndex : normalizeDraftStep(candidate.step, draftFlow);
  const selectedPlanActionId = typeof candidate.selectedPlanActionId === "string" &&
    candidate.selectedPlanActionId !== "explore" &&
    Boolean(draftProfile?.intents.includes(candidate.selectedPlanActionId as UserIntentId))
    ? candidate.selectedPlanActionId as UserIntentId
    : null;
  if (draftStep == null || !isDraftIncome(candidate.income) || !isDraftSpending(candidate.spending)) return null;
  const draftPageId = draftFlow[draftStep]?.id;
  if (!draftPageId) return null;
  const exposureId = typeof candidate.exposureId === "string" && /^exp_[a-z0-9]{8,48}$/i.test(candidate.exposureId)
    ? candidate.exposureId
    : null;
  return {
    candidate,
    draftProfile,
    draftFastTrack,
    draftStep,
    draftPageId,
    draftIncome: candidate.income,
    draftSpending: candidate.spending,
    selectedPlanActionId,
    exposureId,
    trialDeferred: candidate.trialDeferred === true,
  };
}

export function parseMoneyInput(value: string, fallback: unknown = 0): number {
  const parsed = parseFloat(String(value || "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : Number(fallback) || 0;
}

export function parseCreditScoreInput(value: string): number | null {
  const normalized = String(value || "").trim();
  if (!/^\d{3}$/.test(normalized)) return null;
  const score = Number(normalized);
  return Number.isInteger(score) && score >= 300 && score <= 850 ? score : null;
}

export interface PreviewFinancialConfigInput {
  income: SetupWizardIncomeState;
  spending: SetupWizardSpendingState;
  nonCardDebts: NonCardDebt[];
  savingsGoal: SavingsGoal | null;
  incomeSources: IncomeSource[];
  bigTicketItems: BigTicketItem[];
  creditScore: string;
  profile: OnboardingProfile | null;
}

export function buildPreviewFinancialConfig(input: PreviewFinancialConfigInput): Partial<CatalystCashConfig> {
  const { income, spending } = input;
  return {
    preferredName: income.preferredName,
    payFrequency: income.payFrequency,
    payday: income.payday,
    incomeType: income.incomeType,
    hourlyRateNet: parseMoneyInput(income.hourlyRateNet),
    typicalHours: parseMoneyInput(income.typicalHours),
    paycheckStandard: parseMoneyInput(income.paycheckStandard),
    averagePaycheck: parseMoneyInput(income.averagePaycheck),
    commissionBasePaycheck: parseMoneyInput(income.commissionBasePaycheck),
    paycheckFirstOfMonth: parseMoneyInput(income.paycheckFirstOfMonth),
    differentPaycheckOrdinal: parseInt(income.differentPaycheckOrdinal, 10) || 1,
    paycheckDepositAccount: income.paycheckDepositAccount,
    currencyCode: income.currencyCode || "USD",
    weeklySpendAllowance: parseMoneyInput(spending.weeklySpendAllowance),
    emergencyFloor: parseMoneyInput(spending.emergencyFloor),
    defaultAPR: parseMoneyInput(spending.defaultAPR, 24.99),
    trackRothContributions: spending.trackRothContributions,
    rothAnnualLimit: parseMoneyInput(spending.rothAnnualLimit),
    track401k: spending.track401k,
    k401AnnualLimit: parseMoneyInput(spending.k401AnnualLimit),
    k401EmployerMatchPct: parseMoneyInput(spending.k401EmployerMatchPct),
    k401EmployerMatchLimit: parseMoneyInput(spending.k401EmployerMatchLimit),
    trackHSA: spending.trackHSA,
    trackCrypto: spending.trackCrypto,
    nonCardDebts: input.nonCardDebts,
    savingsGoals: input.savingsGoal ? [input.savingsGoal] : [],
    incomeSources: input.incomeSources,
    bigTicketItems: input.bigTicketItems,
    creditScore: parseCreditScoreInput(input.creditScore),
    ...(input.profile ? { onboardingProfile: input.profile } : {}),
  };
}

export function buildPersonalRuleSeed(profile: OnboardingProfile | null | undefined): string {
  if (!profile) return "";
  const lines = [
    ...getIntentDefinitions(profile).map((definition) => definition.personalRuleSeed),
    profile.moneyFeeling ? MONEY_FEELING_RULE_SEEDS[profile.moneyFeeling] : "",
  ].filter(Boolean);
  return Array.from(new Set(lines)).join("\n");
}
