import type { ChatHistoryMessage, GeminiHistoryMessage } from "./aiTransport.js";
import type { DecisionEvidencePacket, MoveOutcome } from "./auditEvidence.js";
import type { PlaidLinkedBalanceEvidence } from "./plaidEvidence.js";
export type { ChatHistoryMessage, GeminiHistoryMessage, GeminiHistoryPart } from "./aiTransport.js";
export type { AskAiDataUse, DecisionEvidencePacket, MoveOutcome } from "./auditEvidence.js";
export type BackendProvider = "openai" | "gemini" | "backend";
export type ResponseFormat = "json" | "text";
export type SubscriptionTier = "free" | "pro";
export type AuditStatus = "GREEN" | "YELLOW" | "RED" | "UNKNOWN" | string;
export type HealthTrend = "up" | "down" | "flat" | string;
export type GatingMode = "soft" | "live" | string;
export type MerchantCategory =
  | "dining"
  | "groceries"
  | "gas"
  | "travel"
  | "transit"
  | "online_shopping"
  | "home_improvement"
  | "wholesale_clubs"
  | "streaming"
  | "drugstores"
  | "utilities"
  | "shipping"
  | "catch-all";
export interface RateLimitUpdate {
  remaining: number;
  limit: number | null;
  isChat: boolean;
}

export interface ChatQuotaState {
  allowed: boolean;
  remaining: number;
  limit: number;
  used: number;
  dailyCapReached?: boolean;
  softBlocked?: boolean;
}

export interface BackendHeaders {
  "Content-Type": "application/json";
  "X-Device-ID": string;
  "X-App-Version": string;
  "X-Subscription-Tier": SubscriptionTier;
  "X-RC-App-User-ID"?: string;
}

export interface AskAiNegotiationPayload {
  merchant: string;
  amount: number;
  tactic: string;
}

export interface AiMemoryFact {
  fact: string;
  category: "goal" | "preference" | "context" | "milestone" | string;
  ts: number;
}

export interface AiMemoryMilestone {
  text: string;
  ts: number;
}

export interface AiMemory {
  facts: AiMemoryFact[];
  milestones: AiMemoryMilestone[];
}

export interface AuditRequestBody {
  type?: "audit" | "chat";
  snapshot: string;
  context?: Record<string, unknown>;
  history: ChatHistoryMessage[] | GeminiHistoryMessage[];
  model: string;
  stream: boolean;
  provider: Exclude<BackendProvider, "backend">;
  responseFormat: ResponseFormat;
}

export interface AuditErrorResponse {
  error?: string;
}

export interface AuditSuccessResponse {
  result?: string | AuditStructuredResponse;
}

export interface HeaderCard {
  status: AuditStatus;
  title?: string;
  subtitle?: string;
  confidence?: "high" | "medium" | "low" | null | string;
  details?: string[];
  headline?: string;
}

export interface HealthScore {
  score: number;
  grade: string;
  trend: HealthTrend;
  summary: string;
  narrative?: string;
}

export interface DashboardCardRow {
  category: string;
  amount: string;
  status: string;
}

export interface RadarItem {
  item: string;
  amount: string;
  date: string;
}

export interface SpendingCategoryBreakdown {
  category: string;
  amount: string;
  pctOfTotal: string;
}

export interface SpendingAnalysis {
  totalSpent: string;
  dailyAverage: string;
  vsAllowance: string;
  topCategories: SpendingCategoryBreakdown[];
  alerts: string[];
  debtImpact: string;
}

export interface NegotiationTarget {
  target: string;
  strategy: string;
  estimatedAnnualSavings: number;
}

export interface AlertCardItem {
  level: "info" | "warn" | "critical" | string;
  title: string;
  detail: string;
}

export interface WeeklyMoveCardItem {
  title: string;
  detail: string;
  amount: string | null;
  priority: "required" | "deadline" | "promo" | "optional" | string;
  decisionEvidence?: DecisionEvidencePacket | null;
}

export interface StructuredNextAction {
  title: string;
  detail: string;
  amount: string | null;
  priority?: "required" | "deadline" | "promo" | "optional" | string;
  semanticKind?: string | null;
  sourceLabel?: string | null;
  targetLabel?: string | null;
  routeLabel?: string | null;
  fundingLabel?: string | null;
  targetKey?: string | null;
  contributionKey?: string | null;
  transactional?: boolean;
  dueDate?: string | null;
  decisionEvidence?: DecisionEvidencePacket | null;
}

export interface NextActionCard extends StructuredNextAction {}

export interface AuditRadarBuckets {
  next90Days: RadarItem[];
  longRange: RadarItem[];
}

export interface AuditFlag {
  code: string;
  severity: "low" | "medium" | "high";
  message: string;
  meta?: Record<string, unknown>;
}

export interface AuditConsistencyInfo {
  gradeCorrected?: boolean;
  originalGrade?: string | null;
  nonCanonicalDashboardCategories?: string[];
  weeklyMoveDollarTotal?: number;
  expectedOperationalSurplus?: number;
  operationalAllocationTotal?: number;
  nativeScoreAnchor?: number;
  nativeScoreDelta?: number;
  nativeRiskFlags?: string[];
  scoreAnchoredToNative?: boolean;
  statusCorrected?: boolean;
  dashboardRepaired?: boolean;
  investmentSummaryRepaired?: boolean;
  investmentGateRepaired?: boolean;
  investmentMoveGuarded?: boolean;
  deterministicPlanReanchored?: boolean;
  nextActionBackfilled?: boolean;
  nextActionRepairedForCashPressure?: boolean;
  nextActionRepairedFromNotes?: boolean;
  weeklyMovesBackfilled?: boolean;
  weeklyMoveRepairedForCashPressure?: boolean;
  genericDebtLabelRepaired?: boolean;
  genericWeeklyMoveLabelRepaired?: boolean;
  noteBasedDebtStagingAppended?: boolean;
  currentLiquidCash?: number;
  protectedAllocatedNow?: number;
  optionalAllocatedNow?: number;
  remainingCheckingPool?: number;
  remainingVaultPool?: number;
  protectedGapNow?: number;
  invalidDecisionEvidenceRefsDropped?: number;
}

export interface DegradedSafetyState {
  level: "stable" | "caution" | "urgent";
  headline: string;
  summary: string;
}

export interface DegradedAuditInfo {
  isDegraded: boolean;
  narrativeAvailable: boolean;
  reason: string;
  retryAttempted: boolean;
  riskFlags: string[];
  safetyState: DegradedSafetyState;
}

export interface InvestmentsSummary {
  balance: string;
  asOf: string;
  gateStatus: string;
  cryptoValue?: string | null;
  netWorth?: string;
}

export interface PaceDataPoint {
  category: string;
  amount: string;
  pctOfTotal: string;
}

export interface AuditStructuredResponse {
  ensembleThoughtProcess?: string;
  headerCard: HeaderCard;
  liquidNetWorth?: string;
  netWorth?: string | number | null;
  netWorthDelta?: string | number | null;
  healthScore: HealthScore | null;
  alertsCard: AlertCardItem[];
  dashboardCard: DashboardCardRow[];
  weeklyMoves: WeeklyMoveCardItem[];
  radar?: AuditRadarBuckets;
  longRangeRadar: RadarItem[];
  milestones: string[];
  investments?: InvestmentsSummary;
  nextAction: string | StructuredNextAction;
  assumptions?: string[];
  spendingAnalysis?: SpendingAnalysis | null;
  negotiationTargets: NegotiationTarget[];
  paceData?: PaceDataPoint[];
  rotatingCategories?: string[];
  riskFlags?: string[];
  [key: string]: unknown;
}

export interface ParsedAuditSections {
  header: string;
  alerts: string;
  dashboard: string;
  moves: string;
  radar: string;
  longRange: string;
  forwardRadar: string;
  investments: string;
  nextAction: string;
  missedRewards?: string;
  autoUpdates: string;
  qualityScore: string;
}

export interface ParsedMoveItem {
  tag: string | null;
  text: string;
  done: boolean;
  amount?: number;
  title?: string | null;
  detail?: string | null;
  semanticKind?: string | null;
  targetLabel?: string | null;
  sourceLabel?: string | null;
  routeLabel?: string | null;
  fundingLabel?: string | null;
  targetKey?: string | null;
  contributionKey?: string | null;
  transactional?: boolean;
  decisionEvidence?: DecisionEvidencePacket | null;
}

export interface ParsedAuditDashboardData {
  checkingBalance: number | null;
  savingsVaultTotal: number | null;
}

export interface ParsedAudit {
  raw: string;
  status: AuditStatus;
  mode: "FULL" | "DEGRADED";
  liquidNetWorth: number | null;
  netWorth: number | null;
  netWorthDelta: string | number | null;
  healthScore: HealthScore | null;
  compactState?: Record<string, unknown> | null;
  alertsCard: string[];
  dashboardCard: DashboardCardRow[];
  weeklyMoves: string[];
  investments?: InvestmentsSummary;
  spendingAnalysis?: SpendingAnalysis | null;
  structured: AuditStructuredResponse;
  sections: ParsedAuditSections;
  missedRewards?: unknown;
  moveItems: ParsedMoveItem[];
  topMoves?: ParsedMoveItem[];
  categories?: Record<string, { total: number }> | null;
  paceData: PaceDataPoint[];
  negotiationTargets: NegotiationTarget[];
  dashboardData: ParsedAuditDashboardData;
  auditFlags?: AuditFlag[];
  consistency?: AuditConsistencyInfo;
  degraded?: DegradedAuditInfo | null;
}

export interface AuditFormDebt {
  id?: string;
  cardId?: string;
  name?: string;
  balance: number | string;
  amount?: number | string;
  apr?: number | string;
  minPayment?: number | string;
  limit?: number | string;
}

export interface AuditFormInvestment {
  id?: string;
  name?: string;
  symbol?: string;
  amount: number | string;
  type?: string;
  bucket?: "roth" | "brokerage" | "k401" | "hsa" | "crypto";
  sourceType?: string;
}

export interface AuditFormCashAccount {
  id?: string;
  bank?: string;
  name?: string;
  accountType?: "checking" | "savings" | string;
  amount: number | string;
  source?: "live" | "manual" | string;
  overridden?: boolean;
}

export interface AuditFormInvestmentSnapshot {
  roth?: number | string;
  brokerage?: number | string;
  k401Balance?: number | string;
  hsaBalance?: number | string;
  cryptoValue?: number | string;
}

export interface AuditFormCashSummary {
  checkingTotalUsed?: number | string;
  savingsTotalUsed?: number | string;
  linkedCheckingTotal?: number | string;
  linkedSavingsTotal?: number | string;
  checkingOverride?: boolean;
  savingsOverride?: boolean;
}

export interface AuditFormData {
  date: string;
  time?: string;
  checking?: number | string;
  savings?: number | string;
  ally?: number | string;
  debts?: AuditFormDebt[];
  investments?: AuditFormInvestment[];
  cashAccounts?: AuditFormCashAccount[];
  investmentSnapshot?: AuditFormInvestmentSnapshot;
  cashSummary?: AuditFormCashSummary;
  budgetActuals?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DemoPortfolio {
  cards: Card[];
  bankAccounts: BankAccount[];
  renewals: Renewal[];
}

export interface MoveCheckState {
  [moveText: string]: boolean | undefined;
}

export interface TrendContextEntry {
  week: number | string;
  date: string;
  checking: number | string;
  vault: number | string;
  totalDebt: number | string;
  score: number | null;
  status: string;
}

export interface AuditRecord {
  date: string;
  ts: string;
  form: AuditFormData;
  parsed: ParsedAudit;
  model?: string;
  isTest: boolean;
  isDemoHistory?: boolean;
  demoScenarioId?: string;
  demoScenarioName?: string;
  moveChecks: MoveCheckState;
  moveAssignments?: Record<string, { sourceAccountId?: string; targetAccountId?: string }>;
  moveOutcomes?: Record<string, MoveOutcome>;
  appliedMoveEffects?: Record<string, boolean | {
    applied: true;
    appliedAt?: string;
    inverse: {
      cards?: Array<{ id: string; balance: unknown }>;
      bankAccounts?: Array<{ id: string; balance: unknown }>;
      financialConfig?: {
        fields?: Array<{ key: string; value: unknown; existed?: boolean }>;
        nonCardDebts?: Array<{ index: number; id?: string | null; balance: unknown }>;
      };
    };
  }>;
  demoPortfolio?: DemoPortfolio;
}

export interface CurrentDebtSnapshotItem {
  name: string;
  balance: number;
  apr: number;
  minPayment: number;
  limit: number;
}

export interface CurrentDebtSnapshot {
  ts: number;
  debts: CurrentDebtSnapshotItem[];
}

export interface DashboardMetrics {
  checking: number | null;
  vault: number | null;
  investments?: number | null;
  otherAssets?: number | null;
  pending: number | null;
  debts: number | null;
  available: number | null;
}

export interface MerchantCategoryResponse {
  category: MerchantCategory;
}

export type BatchMerchantCategoryResponse = Record<string, MerchantCategory | string>;

export interface RemoteConfigResponse {
  gatingMode?: GatingMode;
  minVersion?: string;
  rotatingCategories?: string[];
}

export interface RemoteGatingConfig {
  gatingMode: GatingMode;
  minVersion: string;
}

export interface EncryptedBackupEnvelope {
  v: 1;
  salt: string;
  iv: string;
  ct: string;
}

export interface AtRestEncryptedPayload {
  v: 2;
  iv: string;
  ct: string;
}

export interface IncomeSource {
  id: string;
  name: string;
  amount: number;
  frequency: string;
  type: string;
  nextDate: string;
}

export interface BudgetCategory {
  id?: string;
  name: string;
  allocated?: number;
  group?: string;
  monthlyTarget?: number;
  icon?: string;
}

export interface SavingsGoal {
  id?: string;
  name?: string;
  mode?: "manual" | "linked" | "allocated";
  linkedAccountId?: string | null;
  target?: number;
  saved?: number;
  targetAmount?: number;
  currentAmount?: number;
  targetDate?: string;
}

export interface NonCardDebt {
  id?: string;
  name: string;
  balance: number;
  minPayment: number;
  apr: number;
  minimum?: number;
  dueDay?: number;
  type?: string;
  linkedAssetId?: string | null;
  notes?: string;
  originalCreditor?: string;
  collectionAgency?: string;
  collectionStatus?: "active" | "disputed" | "settled" | "paid" | string;
  /** Plaid link metadata (present when the debt was auto-imported from a linked loan account). */
  _plaidAccountId?: string;
  _plaidConnectionId?: string;
  _plaidBalance?: number | null;
  _plaidManualFallback?: boolean;
  _plaidDetachedReason?: string;
  _plaidDetachedAt?: string;
  _plaidLastSync?: string | null;
  /** Raw normalized Plaid liability terms for student/mortgage loans (Phase 2). */
  _plaidLiability?: {
    kind?: string;
    apr?: number | null;
    interestRateType?: string | null;
    minimumPayment?: number | null;
    nextPaymentDueDate?: string | null;
    repaymentPlan?: string | null;
    loanStatus?: string | null;
    expectedPayoffDate?: string | null;
    outstandingInterest?: number | null;
    escrowBalance?: number | null;
    maturityDate?: string | null;
    ytdPrincipalPaid?: number | null;
  } | null;
}

export interface OtherAsset {
  id?: string;
  name?: string;
  value?: number;
  liquid?: boolean;
  linkedDebtId?: string | null;
}

export type PayFrequency = "weekly" | "bi-weekly" | "semi-monthly" | "monthly";
export type Payday =
  | "Sunday"
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday";
export type IncomeType = "salary" | "hourly" | "variable" | "commission";
export type HousingType = "" | "rent" | "own";
export type PaycheckDepositAccount = "checking" | "savings";
export type InvestmentBucket = "roth" | "k401" | "brokerage" | "crypto" | "hsa";
export type UserIntentId =
  | "escape_debt"
  | "stop_paycheck_cycle"
  | "cut_subscriptions"
  | "maximize_rewards"
  | "build_savings"
  | "grow_wealth"
  | "explore";
export type MoneyFeeling = "stressed" | "treading_water" | "stable" | "optimizing";

export interface OnboardingProfile {
  version: 1;
  intents: UserIntentId[];
  moneyFeeling: MoneyFeeling | null;
  capturedAt: string;
  completedModules: string[];
  /**
   * "Complete Setup" coverage: show every data module during setup without
   * treating the extra modules as stated goals. Personalization surfaces
   * (AI prompts, dashboard ordering, notifications) must read `intents` only.
   */
  allModules?: boolean;
}

export interface InvestmentHolding {
  id?: string;
  symbol: string;
  shares: number | string;
  lastKnownPrice?: number;
  manualValue?: number | string | null;
  /** When true, ignore live market quotes and keep the seeded/manual value (deterministic demo fixtures). */
  priceLocked?: boolean;
}

export interface InvestmentHoldings {
  roth?: InvestmentHolding[];
  k401?: InvestmentHolding[];
  brokerage?: InvestmentHolding[];
  crypto?: InvestmentHolding[];
  hsa?: InvestmentHolding[];
}

export interface InsuranceDeductible {
  name: string;
  amount: number;
}

export interface BigTicketItem {
  name: string;
  cost: number;
  targetDate?: string;
}

export type AnnualFeeSource = "user_confirmed" | "record_bound" | "legacy_unknown";

export interface AnnualFeeRecordBinding {
  surfaceId: "REWARDS_CATALOG";
  cardKey: string;
  observedAt: string;
  rowFactHash: string;
  claimSetHash: string;
}

export interface Card extends PlaidLinkedBalanceEvidence {
  id: string;
  institution: string;
  name: string;
  nickname?: string;
  issuer?: string;
  limit?: number | null;
  creditLimit?: number | null;
  balance?: number | string | null;
  /** When the visible manual balance was entered or confirmed by the user. */
  balanceObservedAt?: string | null;
  mask?: string | null;
  last4?: string | null;
  annualFee?: number | string | null;
  annualFeeSource?: AnnualFeeSource;
  annualFeeCurrencyCode?: string | null;
  annualFeeRecordBinding?: AnnualFeeRecordBinding | null;
  annualFeeDue?: string;
  annualFeeWaived?: boolean;
  ownedSince?: string | null;
  ownedSinceEstimated?: boolean;
  isCancelled?: boolean;
  cancelledAt?: string;
  notes?: string;
  apr?: number | null;
  hasPromoApr?: boolean;
  promoAprAmount?: number | null;
  promoAprExp?: string;
  statementCloseDay?: number | null;
  paymentDueDay?: number | null;
  minPayment?: number | null;
  selectedBonusCategories?: string[];
  choiceBonusCategories?: string[];
  activeRotatingCategories?: string[];
  rotatingCategories?: string[];
  activeHighestSpendCategories?: string[];
  highestSpendCategories?: string[];
  rewardRateOverrides?: Record<string, number>;
  type?: string;
  cardType?: string;
  dueDay?: number;
  _plaidLimit?: number | null;
  _plaidDetachedReason?: string;
  _plaidDetachedAt?: string;
  _plaidReviewRequired?: boolean;
  _plaidReviewReason?: string;
  // Set when the user explicitly edits this card's name so Plaid import/sync never
  // reverts it to a generic auto-generated name.
  _nameUserSet?: boolean;
}

export interface BankAccount extends PlaidLinkedBalanceEvidence {
  id: string;
  bank: string;
  accountType: "checking" | "savings" | string;
  name: string;
  balance?: number | string | null;
  apy?: number | null;
  balanceObservedAt?: string | null;
  apyObservedAt?: string | null;
  notes?: string;
  _plaidAccountTypeOverride?: "checking" | "savings" | string;
  // Set when the user explicitly edits this account's name so Plaid import/sync never
  // reverts it to a generic auto-generated name.
  _nameUserSet?: boolean;
}

export interface Renewal {
  id?: string;
  linkedCardId?: string;
  linkedCardAF?: string;
  cardName?: string;
  name: string;
  amount: number;
  interval: number;
  intervalUnit: string;
  cadence?: string;
  source?: string;
  currencyCode?: string;
  annualFeeSource?: AnnualFeeSource;
  chargedTo?: string;
  chargedToId?: string;
  chargedToType?: string;
  nextDue?: string;
  category?: string;
  isCardAF?: boolean;
  isAnnualFee?: boolean;
  isWaived?: boolean;
  isCancelled?: boolean;
  cancelledAt?: string;
  negotiatedAt?: string;
  savingsOutcomeKind?: "negotiated";
  status?: "active" | "skipped" | "cancelled" | "paused";
  expectedChargeReview?: {
    expectedDate: string;
    outcome: "waived" | "still_expected";
    reviewedAt: string;
    reviewedOn?: string;
  };
  skipDate?: string;
  skippedAt?: string;
  pausedAt?: string;
  pausedUntil?: string;
  originalRenewalDate?: string;
  nextActiveRenewalDate?: string;
  startedAt?: string;
  introPrice?: number;
  introEndsAt?: string;
  introCycles?: number;
  freeTrial?: boolean;
  priceHistory?: Array<{
    amount: number;
    effectiveAt: string;
    source?: "manual" | "intro_step_up" | "detected";
  }>;
  stackParentId?: string;
  stackParentMerchant?: string;
  stackParentName?: string;
  customStackId?: string;
  customStackName?: string;
  customStackCreatedAt?: string;
  customStackIcon?: string;
  customStackColor?: string | undefined;
  stackChildStatus?: "identified" | "unidentified";
  stackReviewRequired?: boolean;
  archivedAt?: string;
  originalIndex?: number;
  isExpired?: boolean;
}

export interface PlaidInvestmentAccount {
  id: string;
  institution: string;
  name: string;
  bucket: InvestmentBucket;
  accountType?: InvestmentBucket | string;
  subtype?: string;
  type?: string;
  notes?: string;
  holdings?: PlaidInvestmentHolding[];
  _plaidBalance: number;
  _plaidAccountId: string;
  _plaidConnectionId: string;
  _plaidLastSync?: string | null;
  _plaidHoldingsStatus?: "synced" | "empty" | "unavailable" | null;
  _plaidHoldingsLastSync?: string | null;
  _plaidHoldingsUnavailableReason?: string | null;
}

export interface PlaidInvestmentHolding {
  id: string;
  accountId: string;
  securityId: string;
  symbol?: string | null;
  name?: string | null;
  type?: string | null;
  quantity?: number | null;
  price?: number | null;
  value?: number | null;
  costBasis?: number | null;
  isoCurrencyCode?: string | null;
  unofficialCurrencyCode?: string | null;
}

export interface CustomValuations {
  [rewardCurrency: string]: number | undefined;
}

export interface IssuerCatalogEntry {
  personal: string[];
  business: string[];
  discontinued?: string[];
}

export interface IssuerCardCatalog {
  lastUpdated?: string;
  issuers: Record<string, IssuerCatalogEntry>;
}

export interface MarketPriceQuote {
  price: number;
  [key: string]: unknown;
}

export interface MarketPriceMap {
  [symbol: string]: MarketPriceQuote | undefined;
}

export interface CatalystCashConfigCore {
  preferredName: string;
  payday: Payday;
  paycheckTime: string;
  paycheckStandard: number;
  paycheckFirstOfMonth: number;
  differentPaycheckOrdinal?: number;
  payFrequency: PayFrequency;
  weeklySpendAllowance: number;
  emergencyFloor: number;
  checkingBuffer: number;
  heavyHorizonStart: number;
  heavyHorizonEnd: number;
  heavyHorizonThreshold: number;
  greenStatusTarget: number;
  emergencyReserveTarget: number;
  habitName: string;
  habitRestockCost: number;
  habitCheckThreshold: number;
  habitCriticalThreshold: number;
  trackHabits: boolean;
  defaultAPR: number;
  arbitrageTargetAPR: number;
  fireExpectedReturnPct: number;
  fireInflationPct: number;
  fireSafeWithdrawalPct: number;
  investmentBrokerage: number;
  investmentRoth: number;
  investmentsAsOfDate: string;
  trackRothContributions: boolean;
  rothContributedYTD: number;
  rothAnnualLimit: number;
  autoTrackRothYTD: boolean;
  track401k: boolean;
  k401Balance: number;
  k401ContributedYTD: number;
  k401AnnualLimit: number;
  autoTrack401kYTD: boolean;
  k401EmployerMatchPct: number;
  k401EmployerMatchLimit: number;
  k401VestingPct: number;
  k401StockPct: number;
  overrideBrokerageValue: boolean;
  overrideRothValue: boolean;
  override401kValue: boolean;
  trackHSA: boolean;
  hsaEligible?: boolean; hsaCoverageType?: "self_only" | "family" | "";
  hsaBalance: number;
  hsaContributedYTD: number;
  hsaAnnualLimit: number;
  overrideHSAValue: boolean;
  paydayReminderEnabled: boolean;
  trackBrokerage: boolean;
  trackRoth: boolean;
  brokerageStockPct: number;
  rothStockPct: number;
  budgetCategories: BudgetCategory[];
  savingsGoals: SavingsGoal[];
  nonCardDebts: NonCardDebt[];
  incomeSources: IncomeSource[];
  creditScore: number | null;
  creditScoreDate: string;
  creditUtilization: number | null;
  taxWithholdingRate: number;
  quarterlyTaxEstimate: number;
  isContractor: boolean;
  homeEquity: number;
  vehicleValue: number;
  otherAssets: OtherAsset[];
  otherAssetsLabel: string;
  insuranceDeductibles: InsuranceDeductible[];
  bigTicketItems: BigTicketItem[];
  plaidInvestments: PlaidInvestmentAccount[];
  customValuations: CustomValuations;
  issuerBoosts?: import("../modules/issuerBoosts.js").IssuerBoostSettings;
  includeLoyaltyPointsInNetWorth?: boolean;
  currencyCode: string;
  stateCode: string;
  birthYear: number | null;
  dependents?: number;
  filingStatus?: "single" | "married_filing_jointly";
  housingType: HousingType;
  monthlyRent: number;
  mortgagePayment: number;
  onboardingProfile?: OnboardingProfile;
}

export interface CatalystCashConfig extends CatalystCashConfigCore {
  incomeType?: IncomeType;
  hourlyRateNet?: number;
  typicalHours?: number;
  averagePaycheck?: number;
  commissionBasePaycheck?: number;
  paycheckDepositAccount?: PaycheckDepositAccount;
  taxBracketPercent?: number;
  trackCrypto?: boolean;
  trackChecking?: boolean;
  trackSavings?: boolean;
  checkingBalance?: number;
  vaultBalance?: number;
  holdings?: InvestmentHoldings;
  deletedHoldingSymbols?: Partial<Record<InvestmentBucket, string[]>>;
  deletedHoldingIds?: string[];
  excludedInvestmentSourceIds?: string[];
  excludedOtherAssetIds?: string[];
  excludedNonCardDebtIds?: string[];
  acknowledgedDuplicateKeys?: string[];
  enableHoldings?: boolean;
  _fromSetupWizard?: boolean;
}

export type FinancialConfig = CatalystCashConfig;

export interface SanitizedPlaidAccount {
  plaidAccountId: string;
  name: string;
  officialName: string;
  type: string;
  subtype: string;
  mask: string;
  linkedCardId: string | null;
  linkedBankAccountId: string | null;
  linkedInvestmentId: string | null;
  balance: null;
}

export interface SanitizedPlaidConnection {
  id: string;
  institutionName: string;
  institutionId: string;
  accounts: SanitizedPlaidAccount[];
  lastSync: null;
  _needsReconnect: true;
}

export type BackupDataValue =
  | string
  | number
  | boolean
  | null
  | Record<string, unknown>
  | unknown[];

export interface BackupData {
  "personal-rules"?: string;
  "plaid-connections-sanitized"?: SanitizedPlaidConnection[];
  [key: string]: BackupDataValue | undefined;
}

export interface BackupPayload {
  app: "Catalyst Cash" | "FinAudit Pro";
  version: string;
  exportedAt: string;
  data: BackupData;
}

export interface SpreadsheetBackupPayload {
  type: "spreadsheet-backup";
  base64: string;
}

export interface BackupImportResult {
  count: number;
  exportedAt: string;
}
