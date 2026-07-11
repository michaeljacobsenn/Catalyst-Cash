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
} from "../../../types/index.js";
import { getIntentDefinitions, MONEY_FEELING_RULE_SEEDS } from "../../onboarding/intents.js";
import { buildWizardFlow, clampWizardStep, type WizardPageMeta } from "./flow.js";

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
  secretStorageStatus?: {
    mode: "native-secure" | "native-unavailable" | "web-limited";
  };
}

export interface NavigationContextValue {
  setOnboardingComplete: (value: boolean) => void;
  navTo?: ((tab: "dashboard") => void) | undefined;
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
    currencyCode: "USD",
    stateCode: "",
    birthYear: "",
    dependents: "0",
    filingStatus: "single",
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
  creditUtilization?: unknown;
}

interface ParsedSetupWizardDraft {
  candidate: SetupWizardDraftCandidate;
  draftProfile: OnboardingProfile | null;
  draftFastTrack: boolean;
  draftStep: number;
  draftIncome: Partial<SetupWizardIncomeState>;
  draftSpending: Partial<SetupWizardSpendingState>;
}

export function parseSetupWizardDraft(draft: unknown): ParsedSetupWizardDraft | null {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
  const candidate = draft as SetupWizardDraftCandidate;
  const draftProfile = isDraftProfile(candidate.profile) ? candidate.profile : null;
  const draftFastTrack = Boolean(candidate.fastTrack);
  const draftFlow = buildWizardFlow(draftProfile, draftFastTrack ? "quick" : "full");
  const draftStep = normalizeDraftStep(candidate.step, draftFlow);
  if (draftStep == null || !isDraftIncome(candidate.income) || !isDraftSpending(candidate.spending)) return null;
  return {
    candidate,
    draftProfile,
    draftFastTrack,
    draftStep,
    draftIncome: candidate.income,
    draftSpending: candidate.spending,
  };
}

export function parseMoneyInput(value: string, fallback: unknown = 0): number {
  const parsed = parseFloat(String(value || "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : Number(fallback) || 0;
}

interface PreviewFinancialConfigInput {
  income: SetupWizardIncomeState;
  spending: SetupWizardSpendingState;
  nonCardDebts: NonCardDebt[];
  savingsGoal: SavingsGoal | null;
  incomeSources: IncomeSource[];
  bigTicketItems: BigTicketItem[];
  creditScore: string;
  creditUtilization: string;
  profile: OnboardingProfile | null;
}

export function buildPreviewFinancialConfig(input: PreviewFinancialConfigInput): Partial<CatalystCashConfig> {
  const { income, spending } = input;
  return {
    preferredName: income.preferredName,
    payFrequency: income.payFrequency,
    payday: income.payday,
    incomeType: income.incomeType,
    paycheckStandard: parseMoneyInput(income.paycheckStandard),
    averagePaycheck: parseMoneyInput(income.averagePaycheck),
    commissionBasePaycheck: parseMoneyInput(income.commissionBasePaycheck),
    weeklySpendAllowance: parseMoneyInput(spending.weeklySpendAllowance),
    emergencyFloor: parseMoneyInput(spending.emergencyFloor),
    checkingBuffer: parseMoneyInput(spending.checkingBuffer),
    emergencyReserveTarget: parseMoneyInput(spending.emergencyReserveTarget),
    greenStatusTarget: parseMoneyInput(spending.greenStatusTarget),
    defaultAPR: parseMoneyInput(spending.defaultAPR, 24.99),
    nonCardDebts: input.nonCardDebts,
    savingsGoals: input.savingsGoal ? [input.savingsGoal] : [],
    incomeSources: input.incomeSources,
    bigTicketItems: input.bigTicketItems,
    creditScore: input.creditScore ? parseInt(input.creditScore, 10) || null : null,
    creditUtilization: input.creditUtilization ? parseMoneyInput(input.creditUtilization) : null,
    ...(input.profile ? { onboardingProfile: input.profile } : {}),
  };
}

export function buildWizardSavePayload(
  input: PreviewFinancialConfigInput,
  existing: Partial<CatalystCashConfig> & Record<string, unknown>
): Partial<CatalystCashConfig> {
  const { income, spending, profile } = input;
  return {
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
    nonCardDebts: input.nonCardDebts,
    savingsGoals: input.savingsGoal
      ? [input.savingsGoal, ...((existing.savingsGoals as SavingsGoal[] | undefined) || []).slice(1)]
      : ((existing.savingsGoals as SavingsGoal[] | undefined) || []),
    incomeSources: input.incomeSources,
    bigTicketItems: input.bigTicketItems,
    creditScore: input.creditScore ? parseInt(input.creditScore, 10) || null : (existing.creditScore as number | null | undefined) ?? null,
    creditScoreDate: input.creditScore ? new Date().toISOString().slice(0, 10) : String(existing.creditScoreDate || ""),
    creditUtilization: input.creditUtilization
      ? parseMoneyInput(input.creditUtilization, existing.creditUtilization)
      : (existing.creditUtilization as number | null | undefined) ?? null,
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
}

export function buildPersonalRuleSeed(profile: OnboardingProfile | null | undefined): string {
  if (!profile) return "";
  const lines = [
    ...getIntentDefinitions(profile).map((definition) => definition.personalRuleSeed),
    profile.moneyFeeling ? MONEY_FEELING_RULE_SEEDS[profile.moneyFeeling] : "",
  ].filter(Boolean);
  return Array.from(new Set(lines)).join("\n");
}
