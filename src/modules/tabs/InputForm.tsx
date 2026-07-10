  import {
  useEffect,
  useMemo,
  useRef,
  useState,
    type CSSProperties,
    type ReactNode,
  } from "react";
  import { getShortCardLabel,resolveCardLabel } from "../cards.js";
  import { T } from "../constants.js";
  import {
    ArrowLeft,
    AlertTriangle,
    Check,
    Minus,
    Plus,
    Target,
    Trash2,
    Wallet,
    X,
    Zap,
    type LucideIcon,
  } from "../icons";
  import UiGlyph from "../UiGlyph.js";
  import { appendOtherAssetToConfig, appendSavingsGoalToConfig, withStableAssetId, withStableGoalId } from "../portfolio/addTrackedEntity.js";
  import { vaultColorAlpha } from "../portfolio/vaultHeaderStyles.js";
  import {
    SECTION_TONES,
    sectionFormWellStyle,
    sectionIconTileStyle,
    sectionListRowStyle,
    sectionOpenStyle,
  } from "../sectionFrame.js";
  import { Label as UILabel } from "../ui.js";
  import { fmt } from "../utils.js";
  import { validateSnapshot } from "../validation.js";

  import type {
    AuditRecord,
    BankAccount,
    Card as PortfolioCard,
    CatalystCashConfig,
    OtherAsset,
    Renewal,
    SavingsGoal,
  } from "../../types/index.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import type { PersonaMode,SetFinancialConfig } from "../contexts/SettingsContext.js";
  import { haptic } from "../haptics.js";
  import { useResponsiveLayout } from "../hooks/useResponsiveLayout.js";
  import { useOnlineStatus } from "../onlineStatus.js";
  import { getPlaidAutoFill } from "../plaid/autoFill.js";
  import { isGatingEnforced } from "../subscription/gating.js";
  import { normalizeModelId } from "../providers.js";
  import {
    AuditQuotaNotice,
    InputFormErrorBanner,
    ModelChatQuotaWidget,
    PlaidTransactionsCard,
    SubmitBar,
    ValidationFeedback,
  } from "./inputForm/FeedbackSections.js";
  import { CashAccountSection } from "./inputForm/CashAccountSection";
  import { ConfigSection } from "./inputForm/ConfigSection";
  import { DebtBalancesSection } from "./inputForm/DebtBalancesSection";
  import { InvestmentBalancesSection } from "./inputForm/InvestmentBalancesSection";
  import { PendingChargesSection } from "./inputForm/PendingChargesSection";
  import AddAccountSheet from "./AddAccountSheet.js";
import {
    buildAuditSubmitFormState,
    buildOtherAssetAuditItems,
    buildSavingsGoalAuditItems,
    buildInvestmentAuditSources,
    buildCashAccountMeta,
    buildLiveDebtBalanceLookup,
    filterCashAccountMeta,
    getEffectiveDebtTotal,
    getEffectiveCashAccountTotal,
    getEffectiveInvestmentSourceValue,
    splitInvestmentAuditSources,
    type AuditSetupGoal,
    type AuditSetupOtherAsset,
    type InputDebt,
    type InputFormState,
    type InvestmentHoldingBreakdowns,
    type InvestmentAuditSource,
    type PendingCharge,
  } from "./inputForm/model.js";
  import { getOtherAssetSourceId } from "../assetSourceIds.js";
  import {
    buildAddableDebtCards,
    buildCardSelectGroups,
    buildInputSnapshotMessage,
    createInitialInputFormState,
    getTypedFinancialConfig,
    hasReusableAuditSeed,
    mergeLastAuditIntoForm,
    mergePlaidAutoFillIntoForm,
    suppressRedundantManualInvestmentSeeds,
  } from "./inputForm/state";
  import {
    loadAuditQuota,
    loadHoldingValues,
    loadRecentPlaidTransactions,
  } from "./inputForm/asyncData";
  import { toNumber, type MoneyInput } from "./inputForm/utils.js";

interface HoldingValues {
  roth: number;
  k401: number;
  brokerage: number;
  crypto: number;
  hsa: number;
}


interface OverridePlaidState {
  checking: boolean;
  vault: boolean;
  debts: Record<string, boolean | undefined>;
  cashAccounts: Record<string, MoneyInput | undefined>;
}

interface AuditQuota {
  allowed: boolean;
  remaining: number;
  limit: number;
  used?: number;
  monthlyCap?: number;
  monthlyUsed?: number;
  softBlocked?: boolean;
}

interface PlaidTransaction {
  id?: string;
  date: string;
  pending?: boolean;
  isCredit?: boolean;
  amount: number;
  description: string;
  category?: string;
  accountName?: string;
}

interface AuditContextItemsSectionProps {
  title: string;
  subtitle: string;
  accent: string;
  icon: LucideIcon;
  items: Array<{
    id: string;
    name: string;
    amountLabel: string;
    detailLabel: string;
    amountTone?: "accent" | "muted";
  }>;
  hiddenItems: Array<{
    id: string;
    name: string;
    amountLabel: string;
    detailLabel: string;
  }>;
  onRemove: (id: string) => void;
  onRestore: (id: string) => void;
  onAdd?: () => void;
}

function AuditContextItemsSection({
  title,
  subtitle,
  accent,
  icon: Icon,
  items,
  hiddenItems,
  onRemove,
  onRestore,
  onAdd,
}: AuditContextItemsSectionProps) {
  const { isNarrowPhone, isTablet } = useResponsiveLayout();
  if (items.length === 0 && hiddenItems.length === 0 && !onAdd) return null;
  const isEmpty = items.length === 0 && hiddenItems.length === 0;
  const childRowPadding = isNarrowPhone ? "12px 0 12px 36px" : "12px 0 12px 46px";
  const stackHeaderActions = isNarrowPhone || isTablet;
  const rowStyle: CSSProperties = {
    ...sectionListRowStyle(),
    display: "grid",
    gridTemplateColumns: isNarrowPhone ? "minmax(0, 1fr) 34px" : "minmax(0, 1fr) auto 34px",
    alignItems: "center",
    gap: T.spacing.sm,
    padding: childRowPadding,
    borderRadius: 0,
    background: "transparent",
  };
  const itemAmountStyle = (item: AuditContextItemsSectionProps["items"][number]): CSSProperties => ({
    fontSize: 12.5,
    fontWeight: 850,
    color: item.amountTone === "muted" ? T.text.secondary : accent,
    fontFamily: T.font.mono,
    whiteSpace: "nowrap",
  });
  const actionClusterStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
    flexShrink: 0,
    gridColumn: stackHeaderActions ? "2 / -1" : undefined,
    justifyContent: stackHeaderActions ? "flex-start" : "flex-end",
    whiteSpace: "nowrap",
  };
  const auditBadgeStyle: CSSProperties = {
    height: AUDIT_SETUP_ACTION_HEIGHT,
    padding: 0,
    border: "none",
    borderRadius: 0,
    background: "transparent",
    color: T._mode === "light" ? T.text.dim : accent,
    fontSize: 9,
    fontWeight: 850,
    fontFamily: T.font.mono,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    display: "inline-flex",
    alignItems: "center",
    whiteSpace: "nowrap",
    flexShrink: 0,
  };
  const flatActionButton: CSSProperties = {
    height: AUDIT_SETUP_ACTION_HEIGHT,
    minHeight: AUDIT_SETUP_ACTION_HEIGHT,
    padding: 0,
    paddingLeft: 10,
    border: "none",
    borderLeft: `1px solid ${vaultColorAlpha(accent, "34")}`,
    borderRadius: 0,
    background: "transparent",
    color: T._mode === "light" ? T.text.primary : accent,
    display: "inline-flex",
    alignItems: "center",
    gap: T.spacing.xs,
    fontSize: 11,
    fontWeight: 850,
    cursor: "pointer",
    boxShadow: "none",
    whiteSpace: "nowrap",
    flexShrink: 0,
  };
  return (
    <div
      style={{
        marginBottom: 0,
        ...sectionOpenStyle(accent, { gap: 0, padding: "0" }),
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div
        style={{
          minHeight: isEmpty ? AUDIT_SETUP_COMPACT_HEADER_MIN_HEIGHT : 70,
          padding: AUDIT_SETUP_HEADER_PADDING,
          display: "grid",
          gridTemplateColumns: stackHeaderActions ? "34px minmax(0, 1fr)" : "34px minmax(0, 1fr) auto",
          alignItems: stackHeaderActions ? "start" : "center",
          gap: T.spacing.sm,
          background: `linear-gradient(90deg, ${vaultColorAlpha(accent, "10")} 0%, ${vaultColorAlpha(accent, "05")} 42%, transparent 86%)`,
          borderBottom: isEmpty ? "none" : `1px solid ${T.border.subtle}`,
          boxShadow: `inset 2px 0 0 ${vaultColorAlpha(accent, "34")}`,
        }}
      >
        <div style={sectionIconTileStyle(accent)}>
          <Icon size={14} color={accent} />
        </div>
        <div style={{ minWidth: 0, display: "grid", gap: T.spacing.xs }}>
          <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 850, color: T.text.prominent || T.text.primary, letterSpacing: 0, lineHeight: 1.12 }}>
            {title}
          </h2>
          <div style={{ fontSize: 11, color: T.text.muted, lineHeight: 1.45 }}>{subtitle}</div>
        </div>
        <div
          style={actionClusterStyle}
        >
          <span style={auditBadgeStyle}>
            {items.length} in audit
          </span>
          {onAdd && (
            <button
              type="button"
              aria-label={`Add ${title}`}
              onClick={() => {
                haptic.medium();
                onAdd();
              }}
              style={flatActionButton}
            >
              <Plus size={13} /> Add
            </button>
          )}
        </div>
      </div>
      {!isEmpty && (
        <div style={{ display: "flex", flexDirection: "column" }}>
          {items.map((item, index) => (
            <div key={item.id} style={{ ...rowStyle, borderBottom: index < items.length - 1 || hiddenItems.length > 0 ? `1px solid ${T.border.subtle}` : "none" }}>
              <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 800,
                    color: T.text.primary,
                    overflow: "visible",
                    textOverflow: "clip",
                    whiteSpace: "normal",
                  }}
                >
                  {item.name}
                </div>
                <div style={{ marginTop: 3, fontSize: 10.5, color: T.text.dim, lineHeight: 1.35 }}>
                  {item.detailLabel}
                </div>
                {isNarrowPhone && (
                  <div style={{ ...itemAmountStyle(item), justifySelf: "start" }}>
                    {item.amountLabel}
                  </div>
                )}
              </div>
              {!isNarrowPhone && (
                <div style={itemAmountStyle(item)}>
                  {item.amountLabel}
                </div>
              )}
              <button
                type="button"
                aria-label={`Remove ${item.name} from this audit`}
                onClick={() => {
                  haptic.light();
                  onRemove(item.id);
                }}
                style={{
                  width: 34,
                  minWidth: 34,
                  height: 34,
                  minHeight: 34,
                  borderRadius: 0,
                  border: "none",
                  background: "transparent",
                  color: T.status.red,
                  display: "grid",
                  placeItems: "center",
                  justifySelf: "end",
                  alignSelf: "center",
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          {hiddenItems.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: T.spacing.sm, padding: childRowPadding }}>
              {hiddenItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    haptic.light();
                    onRestore(item.id);
                  }}
                  style={{
                    minHeight: 28,
                    padding: 0,
                    borderRadius: 0,
                    border: "none",
                    background: "transparent",
                    color: accent,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: T.spacing.xs,
                    fontSize: 10,
                    fontWeight: 800,
                    fontFamily: T.font.mono,
                    letterSpacing: "0.03em",
                  }}
                >
                  <Check size={11} /> Restore {item.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface PlaidAutoFillData {
  checking: number | null;
  vault: number | null;
  debts: InputDebt[];
}

interface InputFormConfig extends CatalystCashConfig {
  trackPaycheck?: boolean;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info?: (message: string) => void;
}

interface DbApi {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void> | void;
}

interface InputFormProps {
  onSubmit: (msg: string, formData: InputFormState & { budgetActuals: Record<string, string | number> }, isTestMode: boolean) => void | Promise<void>;
  isLoading: boolean;
  lastAudit: AuditRecord | null;
  renewals: Renewal[];
  cardAnnualFees: Renewal[];
  cards: PortfolioCard[];
  bankAccounts: BankAccount[];
  toast: ToastApi;
  financialConfig: InputFormConfig;
  setFinancialConfig: SetFinancialConfig;
  aiProvider: string;
  personalRules: string;
  setPersonalRules: (value: string) => void;
  persona?: PersonaMode;
  instructionHash: number | string | null;
  setInstructionHash: (value: string | number | null) => void;
  db: DbApi;
  onBack: () => void;
  proEnabled?: boolean;
  aiModel?: string;
  setAiModel?: (m: string) => void;
  onConnectPlaid?: () => void | Promise<void>;
}

interface SelectOption {
  value: string;
  label: string;
}

interface SelectGroup {
  label: string;
  options: SelectOption[];
}

type AuditAddSheetStep = "card" | "bank" | "goal" | "asset" | null;

interface LabelProps {
  children?: ReactNode;
  style?: CSSProperties;
}

const Label = UILabel as unknown as (props: LabelProps) => ReactNode;
const AUDIT_SETUP_SECTION_GAP = 12;
const AUDIT_SETUP_HEADER_BODY_GAP = T.spacing.xs;
const AUDIT_SETUP_HEADER_PADDING = `${T.spacing.md}px ${T.spacing.md}px ${T.spacing.sm}px`;
const AUDIT_SETUP_BODY_PADDING = `${AUDIT_SETUP_HEADER_BODY_GAP}px ${T.spacing.md}px ${T.spacing.md}px`;
const AUDIT_SETUP_COMPACT_HEADER_MIN_HEIGHT = 64;
const AUDIT_SETUP_ACTION_HEIGHT = 24;

function getLocalDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function InputForm({
  onSubmit,
  isLoading,
  lastAudit,
  renewals,
  cardAnnualFees,
  cards,
  bankAccounts,
  financialConfig,
  setFinancialConfig,
  aiProvider,
  personalRules,
  setPersonalRules,
  onBack,
  proEnabled,
  aiModel,
  setAiModel,
  onConnectPlaid,
}: InputFormProps) {
  const { error } = useAudit();
  const { setCards, setBankAccounts } = usePortfolio();
  const online = useOnlineStatus();
  const { isNarrowPhone, isTablet } = useResponsiveLayout();
  const initialToday = useMemo(() => new Date(), []);
  const typedFinancialConfig = getTypedFinancialConfig(financialConfig) as InputFormConfig;
  const setTypedFinancialConfig = setFinancialConfig as unknown as (
    value: InputFormConfig | ((prev: InputFormConfig) => InputFormConfig)
  ) => void;

  const plaidData = useMemo(
    () => getPlaidAutoFill(cards || [], bankAccounts || []) as PlaidAutoFillData,
    [cards, bankAccounts]
  );

  const [plaidTransactions, setPlaidTransactions] = useState<PlaidTransaction[]>([]);
  const [txnFetchedAt, setTxnFetchedAt] = useState<string | number | null>(null);
  const [showTxns, setShowTxns] = useState<boolean>(false);
  const [includeRecentSpending, setIncludeRecentSpending] = useState<boolean>(!!proEnabled);
  useEffect(() => {
    void loadRecentPlaidTransactions(setPlaidTransactions, setTxnFetchedAt);
  }, []);

  useEffect(() => {
    if (!proEnabled) {
      setIncludeRecentSpending(false);
    }
  }, [proEnabled]);

  const [form, setForm] = useState<InputFormState>(
    () =>
      createInitialInputFormState({
        today: initialToday,
        plaidData,
        config: typedFinancialConfig,
      })
  );
  const [isTestMode, setIsTestMode] = useState<boolean>(false);

  const [budgetActuals, setBudgetActuals] = useState<Record<string, string | number>>({});
  const [holdingValues, setHoldingValues] = useState<HoldingValues>({ roth: 0, k401: 0, brokerage: 0, crypto: 0, hsa: 0 });
  const [holdingBreakdowns, setHoldingBreakdowns] = useState<InvestmentHoldingBreakdowns>({});
  const [overridePlaid, setOverridePlaid] = useState<OverridePlaidState>({ checking: false, vault: false, debts: {}, cashAccounts: {} });
  const [deletedDebtCardIds, setDeletedDebtCardIds] = useState<Record<string, boolean>>({});
  const [deletedCashAccountIds, setDeletedCashAccountIds] = useState<Record<string, boolean>>({});
  const [deletedInvestmentSourceIds, setDeletedInvestmentSourceIds] = useState<Record<string, boolean>>({});
  const [deletedSavingsGoalIds, setDeletedSavingsGoalIds] = useState<Record<string, boolean>>({});
  const [deletedOtherAssetIds, setDeletedOtherAssetIds] = useState<Record<string, boolean>>({});
  const [auditAddSheetOpen, setAuditAddSheetOpen] = useState(false);
  const [auditAddSheetStep, setAuditAddSheetStep] = useState<AuditAddSheetStep>(null);
  const [auditAddSheetAllowedSteps, setAuditAddSheetAllowedSteps] = useState<Array<Exclude<AuditAddSheetStep, null>> | null>(null);
  const hydratedAuditSeedKeyRef = useRef<string | null>(null);

  const [auditQuota, setAuditQuota] = useState<AuditQuota | null>(null);
  useEffect(() => {
    void loadAuditQuota(setAuditQuota);
  }, []);

  const effectiveAuditModel = useMemo(
    () => normalizeModelId(aiModel || "gpt-5.4-mini"),
    [aiModel]
  );
  type ChatQuotaState = { allowed: boolean; remaining: number; limit: number; used: number; softBlocked?: boolean };
  const [chatQuota, setChatQuota] = useState<ChatQuotaState | null>(null);
  useEffect(() => {
    if (proEnabled) {
      let cancelled = false;
      void import("../subscription.js")
        .then((mod) => mod.checkChatQuota(effectiveAuditModel))
        .then((quota) => {
          if (!cancelled) setChatQuota(quota);
        })
        .catch(() => {
          if (!cancelled) setChatQuota(null);
        });
      return () => {
        cancelled = true;
      };
    }
    setChatQuota(null);
  }, [effectiveAuditModel, proEnabled]);

  useEffect(() => {
    const freshPlaid = getPlaidAutoFill(cards || [], bankAccounts || []) as PlaidAutoFillData;
    setForm((p) => mergePlaidAutoFillIntoForm(p, freshPlaid, overridePlaid, deletedDebtCardIds));
  }, [cards, bankAccounts, overridePlaid, deletedDebtCardIds]);
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [showWeekNotesInput, setShowWeekNotesInput] = useState<boolean>(false);

  useEffect(() => {
    setForm((prev) => suppressRedundantManualInvestmentSeeds(prev, typedFinancialConfig));
  }, [
    typedFinancialConfig.plaidInvestments,
    typedFinancialConfig.enableHoldings,
    typedFinancialConfig.holdings,
    typedFinancialConfig.override401kValue,
    typedFinancialConfig.overrideBrokerageValue,
    typedFinancialConfig.overrideRothValue,
  ]);

  useEffect(() => {
    void loadHoldingValues(financialConfig, setHoldingValues, setHoldingBreakdowns);
  }, [financialConfig?.enableHoldings, financialConfig?.holdings]);

  const validation = useMemo(() => validateSnapshot(form, typedFinancialConfig), [form, typedFinancialConfig]);
  const validationErrors = validation.errors.filter(e => e.severity === "error");
  const validationWarnings = validation.errors.filter(e => e.severity === "warning");

  const activeConfig: InputFormConfig = typedFinancialConfig;
  const weekNotesVisible = showWeekNotesInput || Boolean(form.notes?.trim());
  const checkingAccountMeta = useMemo(
    () => buildCashAccountMeta(bankAccounts || [], "checking", "Checking"),
    [bankAccounts]
  );
  const visibleCheckingAccountMeta = useMemo(
    () => filterCashAccountMeta(checkingAccountMeta, "Checking", deletedCashAccountIds),
    [checkingAccountMeta, deletedCashAccountIds]
  );
  const savingsAccountMeta = useMemo(
    () => buildCashAccountMeta(bankAccounts || [], "savings", "Savings"),
    [bankAccounts]
  );
  const visibleSavingsAccountMeta = useMemo(
    () => filterCashAccountMeta(savingsAccountMeta, "Savings", deletedCashAccountIds),
    [savingsAccountMeta, deletedCashAccountIds]
  );
  const hiddenCheckingAccounts = useMemo(
    () => checkingAccountMeta.accounts.filter((account) => deletedCashAccountIds[account.id]),
    [checkingAccountMeta, deletedCashAccountIds]
  );
  const hiddenSavingsAccounts = useMemo(
    () => savingsAccountMeta.accounts.filter((account) => deletedCashAccountIds[account.id]),
    [savingsAccountMeta, deletedCashAccountIds]
  );
  const showCheckingAccount = activeConfig.trackChecking !== false;
  const showSavingsAccount = activeConfig.trackSavings !== false;
  const investmentSources = useMemo(
    () =>
      buildInvestmentAuditSources({
        trackingConfig: activeConfig,
        holdingBreakdowns,
        form,
        holdings: activeConfig.holdings ?? {},
        plaidInvestments: activeConfig.plaidInvestments ?? [],
      }),
    [activeConfig, form.brokerage, form.k401Balance, form.roth, holdingBreakdowns, holdingValues.brokerage, holdingValues.crypto, holdingValues.hsa, holdingValues.k401, holdingValues.roth]
  );
  const { visibleSources: visibleInvestmentSources, hiddenSources: hiddenInvestmentSources } = useMemo(
    () => splitInvestmentAuditSources(investmentSources, deletedInvestmentSourceIds),
    [deletedInvestmentSourceIds, investmentSources]
  );
  const showInvestmentSection = visibleInvestmentSources.length > 0 || hiddenInvestmentSources.length > 0;
  const savingsGoalAuditItems = useMemo(
    () => buildSavingsGoalAuditItems(activeConfig.savingsGoals || []),
    [activeConfig.savingsGoals]
  );
  const visibleSavingsGoals = useMemo(
    () => savingsGoalAuditItems.filter((goal) => !deletedSavingsGoalIds[goal.id]),
    [deletedSavingsGoalIds, savingsGoalAuditItems]
  );
  const hiddenSavingsGoals = useMemo(
    () => savingsGoalAuditItems.filter((goal) => deletedSavingsGoalIds[goal.id]),
    [deletedSavingsGoalIds, savingsGoalAuditItems]
  );
  const otherAssetAuditItems = useMemo(
    () => buildOtherAssetAuditItems(activeConfig.otherAssets || [], getOtherAssetSourceId),
    [activeConfig.otherAssets]
  );
  const visibleOtherAssets = useMemo(
    () => otherAssetAuditItems.filter((asset) => !deletedOtherAssetIds[asset.id]),
    [deletedOtherAssetIds, otherAssetAuditItems]
  );
  const hiddenOtherAssets = useMemo(
    () => otherAssetAuditItems.filter((asset) => deletedOtherAssetIds[asset.id]),
    [deletedOtherAssetIds, otherAssetAuditItems]
  );
  const showGoalSection = true;
  const showOtherAssetSection = true;
  const hasConnectedCashInputs =
    visibleCheckingAccountMeta.count > 0 ||
    hiddenCheckingAccounts.length > 0 ||
    visibleSavingsAccountMeta.count > 0 ||
    hiddenSavingsAccounts.length > 0;
  const hasPortfolioAuditInputs =
    hasConnectedCashInputs || showInvestmentSection || showGoalSection || showOtherAssetSection || (cards || []).length > 0;

  const effectiveCheckingTotal = useMemo(
    () =>
      visibleCheckingAccountMeta.accounts.length > 0
        ? getEffectiveCashAccountTotal(visibleCheckingAccountMeta, overridePlaid.cashAccounts)
        : checkingAccountMeta.count === 0
          ? String(form.checking ?? "").trim() === ""
            ? null
            : toNumber(form.checking)
          : null,
    [checkingAccountMeta.count, form.checking, overridePlaid.cashAccounts, visibleCheckingAccountMeta]
  );
  const effectiveSavingsTotal = useMemo(
    () =>
      visibleSavingsAccountMeta.accounts.length > 0
        ? getEffectiveCashAccountTotal(visibleSavingsAccountMeta, overridePlaid.cashAccounts)
        : savingsAccountMeta.count === 0
          ? String(form.savings ?? "").trim() === ""
            ? null
            : toNumber(form.savings)
          : null,
    [form.savings, overridePlaid.cashAccounts, savingsAccountMeta.count, visibleSavingsAccountMeta]
  );
  const visibleInvestmentTotal = useMemo(
    () =>
      visibleInvestmentSources.reduce((sum, source) => sum + getEffectiveInvestmentSourceValue(source, form), 0),
    [form.brokerage, form.k401Balance, form.roth, visibleInvestmentSources]
  );
  const liveDebtBalanceByCardId = useMemo(
    () => buildLiveDebtBalanceLookup(plaidData.debts),
    [plaidData.debts]
  );
  const addableDebtCards = useMemo(() => {
    return buildAddableDebtCards(cards || [], form.debts).map((card) => {
        const cardId = String(card.cardId || "");
        const hasLiveBalance = liveDebtBalanceByCardId.has(cardId);
        const institution = card.institution ? `${card.institution}` : "";
        const detail = hasLiveBalance
          ? institution
            ? `${institution} · linked balance available`
            : "Linked balance available"
          : institution
            ? `${institution} · manual balance`
            : "Manual balance";

        return {
          cardId,
          name: card.name,
          detail,
        };
      });
  }, [cards, deletedDebtCardIds, form.debts, liveDebtBalanceByCardId]);
  const effectiveDebtTotal = useMemo(
    () => getEffectiveDebtTotal(form.debts, liveDebtBalanceByCardId, overridePlaid.debts),
    [form.debts, liveDebtBalanceByCardId, overridePlaid.debts]
  );


  const cardOptions = useMemo<SelectGroup[]>(() => buildCardSelectGroups(cards || [], getShortCardLabel), [cards]);
  const cardDisplayNamesById = useMemo(() => {
    const sourceCards = cards || [];
    return sourceCards.reduce<Record<string, string>>((labels, card) => {
      if (!card?.id) return labels;
      labels[String(card.id)] = getShortCardLabel(sourceCards, card) || resolveCardLabel(sourceCards, String(card.id), card.name || "");
      return labels;
    }, {});
  }, [cards]);
  const lastAuditSeedKey = useMemo(() => {
    if (!hasReusableAuditSeed(lastAudit)) return null;
    return `${String(lastAudit?.ts || lastAudit?.date || "seed")}:${lastAudit?.isTest ? "test" : "live"}`;
  }, [lastAudit]);

  useEffect(() => {
    if (!lastAuditSeedKey || hydratedAuditSeedKeyRef.current === lastAuditSeedKey) return;
    hydratedAuditSeedKeyRef.current = lastAuditSeedKey;
    setForm((p) =>
      mergeLastAuditIntoForm({
        previousForm: p,
        lastAudit,
        cards,
        bankAccounts,
        financialConfig: typedFinancialConfig,
        today: new Date(),
      })
    );
    const lastCashAccounts = lastAudit?.form?.cashAccounts;
    if (Array.isArray(lastCashAccounts)) {
      const restoredOverrides: Record<string, MoneyInput | undefined> = {};
      let hasCheckingOverride = false;
      let hasSavingsOverride = false;
      for (const acct of lastCashAccounts) {
        if (acct?.overridden && acct?.id) {
          restoredOverrides[acct.id] = String(acct.amount ?? "") as MoneyInput;
          const type = String(acct.accountType || "").toLowerCase();
          if (type === "checking") hasCheckingOverride = true;
          if (type === "savings") hasSavingsOverride = true;
        }
      }
      if (Object.keys(restoredOverrides).length > 0) {
        setOverridePlaid(p => ({
          ...p,
          checking: p.checking || hasCheckingOverride,
          vault: p.vault || hasSavingsOverride,
          cashAccounts: { ...p.cashAccounts, ...restoredOverrides },
        }));
      }
    }
  }, [bankAccounts, cards, lastAudit, lastAuditSeedKey]);
  function s<K extends keyof InputFormState>(key: K, value: InputFormState[K]): void {
    setForm((p) => ({ ...p, [key]: value }));
  }
  const removeDebtRow = (index: number) => {
    haptic.light();
    const removedDebt = form.debts[index];
    if (removedDebt?.cardId) {
      setDeletedDebtCardIds(p => ({ ...p, [removedDebt.cardId]: true }));
    }
    s(
      "debts",
      form.debts.filter((_, currentIndex) => currentIndex !== index)
    );
  };
  function sD<K extends keyof InputDebt>(i: number, key: K, value: InputDebt[K]): void {
    setForm((p) => ({
      ...p,
      debts: p.debts.map((d, j) => (j === i ? { ...d, [key]: value } : d)),
    }));
  }
  const selectDebtCard = (index: number, value: string) => {
    const card = (cards || []).find((entry) => entry.id === value || entry.name === value);
    const newCardId = card?.id || "";
    const newName = card ? resolveCardLabel(cards || [], card.id, card.name) : "";
    const nextBalance = newCardId && liveDebtBalanceByCardId.has(newCardId)
      ? Number(liveDebtBalanceByCardId.get(newCardId) || 0)
      : form.debts[index]?.balance || "";
    const previousCardId = form.debts[index]?.cardId || "";
    const previousCardStillVisible = form.debts.some(
      (debt, currentIndex) => currentIndex !== index && debt.cardId === previousCardId
    );

    setForm((prev) => ({
      ...prev,
      debts: prev.debts.map((debt, currentIndex) =>
        currentIndex === index ? { ...debt, cardId: newCardId, name: newName, balance: nextBalance } : debt
      ),
    }));

    if (newCardId) {
      setOverridePlaid((prev) => ({ ...prev, debts: { ...prev.debts, [newCardId]: false } }));
      setDeletedDebtCardIds((prev) => {
        if (!prev[newCardId] && (!previousCardId || previousCardStillVisible || !prev[previousCardId])) return prev;
        const next = { ...prev };
        delete next[newCardId];
        if (previousCardId && previousCardId !== newCardId && !previousCardStillVisible) {
          delete next[previousCardId];
        }
        return next;
      });
    }
  };
  const enableDebtOverride = (cardId: string) => {
    setOverridePlaid((prev) => ({ ...prev, debts: { ...prev.debts, [cardId]: true } }));
  };
  const resetDebtOverride = (index: number, cardId: string, liveBalance: number) => {
    setOverridePlaid((prev) => ({ ...prev, debts: { ...prev.debts, [cardId]: false } }));
    sD(index, "balance", liveBalance);
  };
  const setPendingCharge = (index: number, updates: Partial<PendingCharge>) => {
    setForm((prev) => ({
      ...prev,
      pendingCharges: (prev.pendingCharges || []).map((charge, currentIndex) =>
        currentIndex === index ? { ...charge, ...updates } : charge
      ),
    }));
  };
  const addPendingCharge = () => {
    haptic.medium();
    setForm((prev) => ({
      ...prev,
      pendingCharges: [
        ...(prev.pendingCharges || []),
        { amount: "", cardId: "", description: "", confirmed: false },
      ],
    }));
  };
  const selectPendingChargeCard = (index: number, cardId: string) => {
    const card = (cards || []).find((entry) => entry.id === cardId);
    setPendingCharge(index, { cardId: card?.id || "" });
  };
  const changePendingChargeAmount = (index: number, amount: MoneyInput) => {
    setPendingCharge(index, { amount, confirmed: false });
  };
  const changePendingChargeDescription = (index: number, description: string) => {
    setPendingCharge(index, { description });
  };
  const removePendingCharge = (index: number) => {
    haptic.light();
    setForm((prev) => ({
      ...prev,
      pendingCharges: (prev.pendingCharges || []).filter((_, currentIndex) => currentIndex !== index),
    }));
  };
  const togglePendingChargeConfirmed = (index: number) => {
    haptic.medium();
    setForm((prev) => ({
      ...prev,
      pendingCharges: (prev.pendingCharges || []).map((charge, currentIndex) =>
        currentIndex === index ? { ...charge, confirmed: !charge.confirmed } : charge
      ),
    }));
  };
  const filledFields = [
    activeConfig.trackChecking !== false && effectiveCheckingTotal,
    activeConfig.trackSavings !== false && effectiveSavingsTotal,
    visibleInvestmentSources.length > 0 && visibleInvestmentTotal,
    form.debts.some(d => (d.name || d.cardId) && d.balance),
  ].filter(Boolean).length;
  const quotaExhausted = auditQuota && isGatingEnforced() && !auditQuota.allowed;
  const canSubmit = filledFields >= 1 && !isLoading && !quotaExhausted && online;
  const pendingChargeCount = (form.pendingCharges || []).filter(charge => toNumber(charge.amount) > 0).length;
  const activeBudgetCategoryCount = Object.values(budgetActuals || {}).filter(value => toNumber(value) > 0).length;
  const readySummary = `${filledFields} section${filledFields === 1 ? "" : "s"} ready`;
  const statusSummary =
    validationErrors.length > 0
      ? `${validationErrors.length} issue${validationErrors.length === 1 ? "" : "s"} to fix`
      : validationWarnings.length > 0
        ? `${validationWarnings.length} warning${validationWarnings.length === 1 ? "" : "s"}`
        : pendingChargeCount > 0
          ? `${pendingChargeCount} pending item${pendingChargeCount === 1 ? "" : "s"} logged`
          : "Clear to run";
  const statusTone =
    validationErrors.length > 0
      ? T.status.red
      : validationWarnings.length > 0
        ? T.status.amber
        : pendingChargeCount > 0
          ? T.text.primary
          : T.accent.emerald;
  const advancedSummary = [
    pendingChargeCount > 0 ? `${pendingChargeCount} pending` : "No pending items",
    activeBudgetCategoryCount > 0 ? `${activeBudgetCategoryCount} category overrides` : "No spending overrides",
  ].join(" • ");
  const configSummary = [
    activeConfig.incomeType ? `${activeConfig.incomeType[0]?.toUpperCase() || ""}${activeConfig.incomeType.slice(1)} income` : "Income defaults",
    form.notes?.trim() ? "Audit notes" : "No audit notes",
    personalRules?.trim() ? "Custom AI rules" : "Default AI rules",
    advancedSummary,
  ].join(" • ");
  const configuredPaycheckDisplay =
    activeConfig.incomeType === "hourly"
      ? `${Number(activeConfig.typicalHours || 0)} hrs from Income & Cash Flow`
      : activeConfig.incomeType === "variable"
        ? `${fmt(Number(activeConfig.averagePaycheck || 0))} from Income & Cash Flow`
        : activeConfig.incomeType === "commission"
          ? `${fmt(Number(activeConfig.commissionBasePaycheck || 0) + Number(activeConfig.averagePaycheck || 0))} floor from Income & Cash Flow`
        : `${fmt(Number(activeConfig.paycheckStandard || 0))} from Income & Cash Flow`;

  const buildMsg = (formOverride: InputFormState = form) =>
    buildInputSnapshotMessage({
      form: formOverride,
      activeConfig,
      cards,
      bankAccounts,
      renewals,
      cardAnnualFees,
      parsedTransactions: includeRecentSpending ? plaidTransactions : [],
      budgetActuals,
      holdingValues,
      financialConfig,
      aiProvider,
    });

  const removeCashAccount = (id: string, accountType: "checking" | "savings") => {
    haptic.light();
    setDeletedCashAccountIds((prev) => ({ ...prev, [id]: true }));
    setOverridePlaid((prev) => {
      const nextCashAccounts = { ...prev.cashAccounts };
      delete nextCashAccounts[id];
      const matchingAccounts = (accountType === "checking" ? checkingAccountMeta.accounts : savingsAccountMeta.accounts).filter(
        (account) => account.id !== id
      );
      const anyRemainingOverrides = matchingAccounts.some((account) => nextCashAccounts[account.id] !== undefined);
      return {
        ...prev,
        checking: accountType === "checking" ? anyRemainingOverrides : prev.checking,
        vault: accountType === "savings" ? anyRemainingOverrides : prev.vault,
        cashAccounts: nextCashAccounts,
      };
    });
  };

  const restoreCashAccount = (id: string) => {
    haptic.light();
    setDeletedCashAccountIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const addDebtCard = (cardId: string) => {
    if (!cardId || form.debts.some((debt) => debt.cardId === cardId)) return;
    haptic.light();
    const card = (cards || []).find(c => c.id === cardId);
    if (!card) return;
    const liveBalance = liveDebtBalanceByCardId.get(cardId);
    const name = resolveCardLabel(cards || [], card.id, card.name);
    setDeletedDebtCardIds(prev => {
      if (!prev[cardId]) return prev;
      const next = { ...prev };
      delete next[cardId];
      return next;
    });
    setOverridePlaid((prev) => ({ ...prev, debts: { ...prev.debts, [cardId]: false } }));
    setForm(p => ({
      ...p,
      debts: [...p.debts, { cardId, name, balance: liveBalance !== undefined ? liveBalance : "" as MoneyInput }],
    }));
  };
  const changeInvestmentField = (key: "roth" | "brokerage" | "k401Balance", value: MoneyInput) => {
    s(key, value as InputFormState[typeof key]);
  };
  const removeInvestmentSource = (id: string) => {
    haptic.light();
    setDeletedInvestmentSourceIds((prev) => ({ ...prev, [id]: true }));
  };
  const restoreInvestmentSource = (source: InvestmentAuditSource) => {
    haptic.light();
    setDeletedInvestmentSourceIds((prev) => {
      const next = { ...prev };
      delete next[source.id];
      return next;
    });
  };
  const createLocalId = (prefix: string) =>
    typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${prefix}_${Date.now()}`;

  const openAuditAddSheet = (
    step: AuditAddSheetStep,
    allowedSteps: Array<Exclude<AuditAddSheetStep, null>> | null = null
  ) => {
    setAuditAddSheetAllowedSteps(allowedSteps);
    setAuditAddSheetStep(step);
    setAuditAddSheetOpen(true);
  };
  const openAuditAccountSheet = () => openAuditAddSheet(null, ["bank", "card"]);
  const closeAuditAddSheet = () => {
    setAuditAddSheetOpen(false);
    setAuditAddSheetStep(null);
    setAuditAddSheetAllowedSteps(null);
  };
  const addAuditBankAccount = (account: Omit<BankAccount, "id">) => {
    haptic.success();
    const nextAccount: BankAccount = {
      id: createLocalId("bank"),
      ...account,
    };
    setBankAccounts((previous) => [...previous, nextAccount]);
    if (nextAccount.accountType === "checking" || nextAccount.accountType === "savings") {
      setDeletedCashAccountIds((previous) => {
        if (!previous[nextAccount.id]) return previous;
        const next = { ...previous };
        delete next[nextAccount.id];
        return next;
      });
    }
    closeAuditAddSheet();
  };
  const addAuditCardAccount = (card: Omit<PortfolioCard, "id">) => {
    haptic.success();
    const nextCard: PortfolioCard = {
      id: createLocalId("card"),
      annualFeeDue: "",
      annualFeeWaived: false,
      notes: "",
      apr: null,
      hasPromoApr: false,
      promoAprAmount: null,
      promoAprExp: "",
      statementCloseDay: null,
      paymentDueDay: null,
      minPayment: null,
      ...card,
    };
    setCards((previous) => [...previous, nextCard]);
    const liveBalance = toNumber(nextCard.balance);
    setForm((prev) => ({
      ...prev,
      debts: prev.debts.some((debt) => debt.cardId === nextCard.id)
        ? prev.debts
        : [
            ...prev.debts,
            {
              cardId: nextCard.id,
              name: resolveCardLabel([...(cards || []), nextCard], nextCard.id, nextCard.name),
              balance: liveBalance > 0 ? liveBalance : ("" as MoneyInput),
            },
          ],
    }));
    setOverridePlaid((prev) => ({ ...prev, debts: { ...prev.debts, [nextCard.id]: false } }));
    closeAuditAddSheet();
  };
  const addAuditSavingsGoal = (goal: SavingsGoal) => {
    const nextGoal = withStableGoalId(goal);
    setFinancialConfig((prev: CatalystCashConfig) => appendSavingsGoalToConfig(prev, nextGoal));
    if (nextGoal.id) {
      setDeletedSavingsGoalIds((prev) => {
        if (!prev[nextGoal.id as string]) return prev;
        const next = { ...prev };
        delete next[nextGoal.id as string];
        return next;
      });
    }
  };
  const addAuditOtherAsset = (asset: OtherAsset) => {
    const nextAsset = withStableAssetId(asset);
    setFinancialConfig((prev: CatalystCashConfig) => appendOtherAssetToConfig(prev, nextAsset));
    if (nextAsset.id) {
      const sourceId = getOtherAssetSourceId(nextAsset, 0);
      setDeletedOtherAssetIds((prev) => {
        if (!prev[nextAsset.id as string] && !prev[sourceId]) return prev;
        const next = { ...prev };
        delete next[nextAsset.id as string];
        delete next[sourceId];
        return next;
      });
    }
  };
  const resetAuditSetup = () => {
    haptic.medium();
    const freshPlaid = getPlaidAutoFill(cards || [], bankAccounts || []) as PlaidAutoFillData;
    setForm(
      createInitialInputFormState({
        today: new Date(),
        plaidData: freshPlaid,
        config: typedFinancialConfig,
      })
    );
    setOverridePlaid({ checking: false, vault: false, debts: {}, cashAccounts: {} });
    setDeletedDebtCardIds({});
    setDeletedCashAccountIds({});
    setDeletedInvestmentSourceIds({});
    setDeletedSavingsGoalIds({});
    setDeletedOtherAssetIds({});
    setBudgetActuals({});
  };
  const clearAuditSetup = () => {
    haptic.medium();
    const allCashAccountIds = [
      ...checkingAccountMeta.accounts.map((account) => account.id),
      ...savingsAccountMeta.accounts.map((account) => account.id),
    ];
    const liveDebtCardIds = (plaidData.debts || []).map((debt) => debt.cardId).filter(Boolean);

    setForm((prev) => ({
      ...prev,
      checking: "",
      savings: "",
      roth: "",
      brokerage: "",
      k401Balance: "",
      pendingCharges: [],
      debts: [],
      notes: "",
      autoPaycheckAdd: false,
      paycheckAddOverride: "",
    }));
    setOverridePlaid({ checking: true, vault: true, debts: {}, cashAccounts: {} });
    setDeletedDebtCardIds(Object.fromEntries(liveDebtCardIds.map((cardId) => [cardId, true])));
    setDeletedCashAccountIds(Object.fromEntries(allCashAccountIds.map((id) => [id, true])));
    setDeletedInvestmentSourceIds(Object.fromEntries(investmentSources.map((source) => [source.id, true])));
    setDeletedSavingsGoalIds(Object.fromEntries(savingsGoalAuditItems.map((goal) => [goal.id, true])));
    setDeletedOtherAssetIds(Object.fromEntries(otherAssetAuditItems.map((asset) => [asset.id, true])));
    setBudgetActuals({});
  };

  return (
    <div
      className="safe-scroll-body safe-bottom page-body"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        paddingTop: 0,
        ["--page-bottom-clearance" as string]: "calc(env(safe-area-inset-bottom, 0px) + 72px)",
      }}
    >
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 18,
          width: "100%",
          maxWidth: 768,
          paddingTop: "calc(env(safe-area-inset-top, 0px) + 6px)",
          paddingLeft: 16,
          paddingRight: 16,
          paddingBottom: 10,
          // Opaque, no backdrop-filter: this header sits inside the
          // InteractiveStackPane swipe-back surface, which applies a transform +
          // `contain: paint` during the dismiss gesture. WebKit can't composite a
          // backdrop-filter under a transformed/contained ancestor, which caused a
          // visible smear/flicker while swiping the audit page out. navGlass is
          // already ~94% opaque, so dropping the blur is indistinguishable at rest.
          background: T.bg.navGlass,
          borderBottom: `1px solid ${T.border.subtle}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <div style={{ width: 44, minWidth: 44, display: "flex", justifyContent: "flex-start" }}>
          <button type="button"
            onClick={() => {
              haptic.light();
              onBack();
            }}
            aria-label="Back"
            className="hover-btn"
            style={{
              width: 44,
              height: 44,
              borderRadius: 999,
              border: "none",
              background: "transparent",
              color: T.accent.primary,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
            }}
          >
            <ArrowLeft size={16} strokeWidth={2.2} />
          </button>
        </div>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 2,
            padding: "0 12px",
          }}
        >
          <div
            style={{
              fontSize: 9,
              fontWeight: 800,
              color: T.text.dim,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              fontFamily: T.font.mono,
              lineHeight: 1.1,
            }}
          >
            Financial Check-In
          </div>
          <div
            style={{
              fontSize: 17,
              fontWeight: 850,
              color: T.text.primary,
              letterSpacing: "-0.02em",
              lineHeight: 1.1,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: "100%",
            }}
          >
            Weekly Audit
          </div>
        </div>
        <div style={{ width: 44, minWidth: 44 }} />
      </header>

      <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column", gap: 12, paddingTop: 12 }}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 12,
          ...sectionOpenStyle(SECTION_TONES.primary, { gap: 12, padding: "16px 0 0" }),
          borderBottom: `1px solid ${T.border.subtle}`,
          paddingBottom: 16,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            paddingBottom: 2,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: 10,
                fontWeight: 800,
                color: T.text.dim,
                fontFamily: T.font.mono,
                letterSpacing: "0.08em",
                marginBottom: 4,
              }}
            >
              WEEKLY AUDIT
            </div>
            <h1
              style={{
                margin: 0,
                fontSize: 28,
                lineHeight: 1.05,
                letterSpacing: "-0.03em",
                color: T.text.primary,
                fontWeight: 900,
              }}
            >
              Prepare Weekly Audit
            </h1>
            <p
              style={{
                margin: "8px 0 0 0",
                fontSize: 13,
                lineHeight: 1.55,
                color: T.text.secondary,
                maxWidth: 500,
              }}
            >
              Refresh the accounts that matter this week so the audit starts from current, credible balances.
            </p>
          </div>
        </div>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: T.spacing.sm,
            alignItems: "center",
            paddingTop: 2,
            fontSize: 12,
            lineHeight: 1.5,
            color: T.text.secondary,
          }}
        >
          <span>{readySummary}</span>
          <span style={{ color: T.text.dim }}>•</span>
          <span style={{ color: statusTone }}>{statusSummary}</span>
          <button type="button"
            onClick={resetAuditSetup}
            aria-label="Reset audit setup from current portfolio"
            style={{
              marginLeft: "auto",
              minHeight: 28,
              padding: "0 10px",
              borderRadius: 999,
              border: `1px solid ${T.border.subtle}`,
              background: T.bg.elevated,
              color: T.text.secondary,
              fontSize: 10,
              fontFamily: T.font.mono,
              fontWeight: 800,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
            }}
          >
            Reset
          </button>
          <button type="button"
            onClick={clearAuditSetup}
            aria-label="Clear audit setup inputs"
            style={{
              minHeight: 28,
              padding: "0 10px",
              borderRadius: 999,
              border: `1px solid ${T.border.subtle}`,
              background: "transparent",
              color: T.text.dim,
              fontSize: 10,
              fontFamily: T.font.mono,
              fontWeight: 800,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
            }}
          >
            Clear
          </button>
        </div>
      </div>
      <InputFormErrorBanner error={error} />
      {!hasPortfolioAuditInputs && (
        <div style={{ marginBottom: 16, ...sectionOpenStyle(SECTION_TONES.primary, { gap: 12 }), borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
            <div style={sectionIconTileStyle(SECTION_TONES.primary, 32)}>
              <Zap size={16} color={SECTION_TONES.primary} />
            </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.05em", marginBottom: 5 }}>
                  FOUNDATIONAL SETUP
                </div>
                <div style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, marginBottom: 6 }}>
                  Add accounts in Portfolio first
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.58, color: T.text.secondary }}>
                  Build the weekly audit from the accounts you already track. Add cards and bank accounts in Portfolio, then return here to review live balances and generate the briefing.
                </div>
              </div>
            </div>
        </div>
      )}
      <style>{`
        .audit-setup-section-stack > * {
          margin-bottom: 0 !important;
        }
      `}</style>
      <div
        className="audit-setup-section-stack"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: AUDIT_SETUP_SECTION_GAP,
          marginBottom: T.spacing.lg,
        }}
      >
        {(showCheckingAccount || showSavingsAccount) && (
          <div style={{ display: "flex", flexDirection: "column", gap: AUDIT_SETUP_SECTION_GAP }}>
            {showCheckingAccount && (
              <CashAccountSection
                meta={visibleCheckingAccountMeta}
                toneColor={T.accent.portfolioAsset || T.status.green}
                title="Checking & Cash"
                accountOverrides={overridePlaid.cashAccounts}
                onOverrideAccount={(id, value) =>
                  setOverridePlaid((p) => ({
                    ...p,
                    checking: true,
                    cashAccounts: { ...p.cashAccounts, [id]: value },
                  }))
                }
                onResetAccount={(id) =>
                  setOverridePlaid((p) => {
                    const next = { ...p.cashAccounts };
                    delete next[id];
                    const anyCheckingStillOverridden = checkingAccountMeta.accounts.some(
                      (a) => a.id !== id && next[a.id] !== undefined
                    );
                    return { ...p, checking: anyCheckingStillOverridden, cashAccounts: next };
                  })
                }
                inputLabel="Checking balance"
                hiddenAccounts={hiddenCheckingAccounts}
                onRemoveAccount={(id) => removeCashAccount(id, "checking")}
                onRestoreAccount={restoreCashAccount}
                onAddAccount={openAuditAccountSheet}
              />
            )}
            {showSavingsAccount && (
              <CashAccountSection
                meta={visibleSavingsAccountMeta}
                toneColor={T.accent.portfolioAsset || T.status.green}
                title="Savings & Vault"
                accountOverrides={overridePlaid.cashAccounts}
                onOverrideAccount={(id, value) =>
                  setOverridePlaid((p) => ({
                    ...p,
                    vault: true,
                    cashAccounts: { ...p.cashAccounts, [id]: value },
                  }))
                }
                onResetAccount={(id) =>
                  setOverridePlaid((p) => {
                    const next = { ...p.cashAccounts };
                    delete next[id];
                    const anySavingsStillOverridden = savingsAccountMeta.accounts.some(
                      (a) => a.id !== id && next[a.id] !== undefined
                    );
                    return { ...p, vault: anySavingsStillOverridden, cashAccounts: next };
                  })
                }
                inputLabel="Savings balance"
                hiddenAccounts={hiddenSavingsAccounts}
                onRemoveAccount={(id) => removeCashAccount(id, "savings")}
                onRestoreAccount={restoreCashAccount}
                onAddAccount={openAuditAccountSheet}
              />
            )}
          </div>
        )}

        <DebtBalancesSection
          debts={form.debts}
          hasAvailableCards={(cards || []).length > 0}
          addableDebtCards={addableDebtCards}
          cardOptions={cardOptions}
          liveDebtBalanceByCardId={liveDebtBalanceByCardId}
          debtOverrides={overridePlaid.debts}
          totalBalance={effectiveDebtTotal}
          onAddDebtCard={addDebtCard}
          onRemoveDebtRow={removeDebtRow}
          onSelectDebtCard={selectDebtCard}
          onEnableDebtOverride={enableDebtOverride}
          onResetDebtOverride={resetDebtOverride}
          onChangeDebtBalance={(index, value) => sD(index, "balance", value)}
          onAddCardAccount={openAuditAccountSheet}
          cardDisplayNames={cardDisplayNamesById}
        />

        {showInvestmentSection && (
          <InvestmentBalancesSection
            visibleSources={visibleInvestmentSources}
            hiddenSources={hiddenInvestmentSources}
            totalBalance={visibleInvestmentTotal}
            formValues={{
              roth: form.roth,
              brokerage: form.brokerage,
              k401Balance: form.k401Balance,
            }}
            onChangeField={changeInvestmentField}
            onRemoveSource={removeInvestmentSource}
            onRestoreSource={restoreInvestmentSource}
          />
        )}
        {showGoalSection && (
          <AuditContextItemsSection
            title="Savings Goals"
            subtitle="Goals stay visible so the audit can protect near-term targets before deploying surplus."
            accent={T.accent.portfolioAsset || T.status.green}
            icon={Target}
            items={visibleSavingsGoals.map((goal: AuditSetupGoal) => {
              const pct =
                goal.targetAmount > 0
                  ? Math.max(0, Math.min(999, Math.round((goal.currentAmount / goal.targetAmount) * 100)))
                  : 0;
              return {
                id: goal.id,
                name: goal.name,
                amountLabel: `${fmt(goal.currentAmount)} / ${fmt(goal.targetAmount)}`,
                detailLabel: `${pct}% funded${goal.targetDate ? ` · target ${goal.targetDate}` : ""}`,
                amountTone: "muted" as const,
              };
            })}
            hiddenItems={hiddenSavingsGoals.map((goal: AuditSetupGoal) => ({
              id: goal.id,
              name: goal.name,
              amountLabel: fmt(goal.currentAmount),
              detailLabel: goal.targetDate ? `Target ${goal.targetDate}` : "Hidden from this audit",
            }))}
            onRemove={(id) => setDeletedSavingsGoalIds((prev) => ({ ...prev, [id]: true }))}
            onRestore={(id) =>
              setDeletedSavingsGoalIds((prev) => {
                const next = { ...prev };
                delete next[id];
                return next;
              })
            }
            onAdd={() => openAuditAddSheet("goal")}
          />
        )}
        {showOtherAssetSection && (
          <AuditContextItemsSection
            title="Other Assets"
            subtitle="Assets are included in the briefing context; delete any one-off item only for this run."
            accent={T.accent.portfolioAsset || T.status.green}
            icon={Wallet}
            items={visibleOtherAssets.map((asset: AuditSetupOtherAsset) => ({
              id: asset.id,
              name: asset.name,
              amountLabel: fmt(asset.value),
              detailLabel: asset.liquid ? "Liquid / accessible asset" : "Illiquid or manually tracked asset",
              amountTone: "muted" as const,
            }))}
            hiddenItems={hiddenOtherAssets.map((asset: AuditSetupOtherAsset) => ({
              id: asset.id,
              name: asset.name,
              amountLabel: fmt(asset.value),
              detailLabel: "Hidden from this audit",
            }))}
            onRemove={(id) => setDeletedOtherAssetIds((prev) => ({ ...prev, [id]: true }))}
            onRestore={(id) =>
              setDeletedOtherAssetIds((prev) => {
                const next = { ...prev };
                delete next[id];
                return next;
              })
            }
            onAdd={() => openAuditAddSheet("asset")}
          />
        )}
        <PendingChargesSection
          pendingCharges={form.pendingCharges || []}
          cardOptions={cardOptions}
          onAddCharge={addPendingCharge}
          onSelectCard={selectPendingChargeCard}
          onChangeAmount={changePendingChargeAmount}
          onRemoveCharge={removePendingCharge}
          onChangeDescription={changePendingChargeDescription}
          onToggleConfirmed={togglePendingChargeConfirmed}
        />

      <div
        style={{
          marginTop: 0,
          marginBottom: 0,
          position: "relative",
          ...sectionOpenStyle(SECTION_TONES.action, { gap: 0, padding: "0" }),
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <div
          style={{
            minHeight: 70,
            padding: AUDIT_SETUP_HEADER_PADDING,
            display: "grid",
            gridTemplateColumns: isNarrowPhone || isTablet ? "34px minmax(0, 1fr)" : "34px minmax(0, 1fr) auto",
            alignItems: isNarrowPhone || isTablet ? "start" : "center",
            gap: 8,
            background: `linear-gradient(90deg, ${vaultColorAlpha(SECTION_TONES.action, "10")} 0%, ${vaultColorAlpha(SECTION_TONES.action, "05")} 42%, transparent 86%)`,
            borderBottom: `1px solid ${T.border.subtle}`,
            boxShadow: `inset 2px 0 0 ${vaultColorAlpha(SECTION_TONES.action, "34")}`,
          }}
        >
          <div style={sectionIconTileStyle(SECTION_TONES.action)}>
            <Check size={14} color={SECTION_TONES.action} />
          </div>
          <div style={{ minWidth: 0, display: "grid", gap: T.spacing.xs }}>
            <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 850, color: T.text.prominent || T.text.primary, letterSpacing: 0, lineHeight: 1.12 }}>
              Week Notes
            </h2>
            <p style={{ fontSize: 11.5, color: T.text.muted, margin: 0, lineHeight: 1.45 }}>
              Add only what changed this week: paid bills, reimbursements, skipped purchases.
            </p>
          </div>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: T.spacing.sm,
              flexWrap: "wrap",
              flexShrink: 0,
              gridColumn: isNarrowPhone || isTablet ? "2 / -1" : undefined,
              justifyContent: isNarrowPhone || isTablet ? "flex-start" : "flex-end",
            }}
          >
            <span
              style={{
                height: AUDIT_SETUP_ACTION_HEIGHT,
                padding: 0,
                borderRadius: 0,
                border: "none",
                background: "transparent",
                color: T._mode === "light" ? T.text.dim : T.accent.primary,
                fontSize: 9,
                fontFamily: T.font.mono,
                fontWeight: 850,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
                display: "inline-flex",
                alignItems: "center",
                whiteSpace: "nowrap",
              }}
            >
              Optional
            </span>
            {!weekNotesVisible ? (
              <button
                type="button"
                aria-label="Add week notes"
                onClick={() => {
                  haptic.medium();
                  setShowWeekNotesInput(true);
                }}
                style={{
                  height: AUDIT_SETUP_ACTION_HEIGHT,
                  minHeight: AUDIT_SETUP_ACTION_HEIGHT,
                  maxHeight: AUDIT_SETUP_ACTION_HEIGHT,
                  padding: 0,
                  paddingLeft: 10,
                  borderRadius: 0,
                  border: "none",
                  borderLeft: `1px solid ${vaultColorAlpha(T.accent.primary, "34")}`,
                  background: "transparent",
                  color: T._mode === "light" ? T.text.primary : T.accent.primary,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: T.spacing.xs,
                  fontSize: 11,
                  fontWeight: 850,
                  cursor: "pointer",
                  boxShadow: "none",
                  whiteSpace: "nowrap",
                }}
              >
                <Plus size={13} /> Add
              </button>
            ) : (
              <button
                type="button"
                aria-label={form.notes ? "Clear week notes" : "Close week notes"}
                onClick={() => {
                  haptic.medium();
                  if (form.notes) s("notes", "");
                  setShowWeekNotesInput(false);
                }}
                style={{
                  height: AUDIT_SETUP_ACTION_HEIGHT,
                  minHeight: AUDIT_SETUP_ACTION_HEIGHT,
                  padding: 0,
                  paddingLeft: 10,
                  borderRadius: 0,
                  border: "none",
                  borderLeft: `1px solid ${vaultColorAlpha(T.accent.primary, "34")}`,
                  background: "transparent",
                  color: T.accent.primary,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: T.spacing.xs,
                  fontSize: 11,
                  fontWeight: 850,
                  cursor: "pointer",
                  boxShadow: "none",
                  whiteSpace: "nowrap",
                }}
              >
                <X size={13} /> {form.notes ? "Clear" : "Close"}
              </button>
            )}
          </div>
        </div>
        {weekNotesVisible && (
          <div style={{ padding: AUDIT_SETUP_BODY_PADDING }}>
            <textarea
              aria-label="Notes for this week"
              value={form.notes || ""}
              onChange={(event) => s("notes", event.target.value)}
              placeholder="e.g. Rent is already paid. $200 reimbursement arrives Friday."
              style={{
                width: "100%",
                minHeight: 72,
                padding: "10px 0",
                borderRadius: 0,
                border: "none",
                borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "35")}`,
                background: "transparent",
                color: T.text.primary,
                fontSize: 13,
                fontFamily: T.font.sans,
                resize: "vertical",
                boxSizing: "border-box",
                outline: "none",
                lineHeight: 1.5,
              }}
              className="app-input"
            />
          </div>
        )}
      </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
        <ConfigSection
          showConfig={showConfig}
          setShowConfig={setShowConfig}
          configSummary={configSummary}
          typedFinancialConfig={typedFinancialConfig}
          setTypedFinancialConfig={setTypedFinancialConfig}
          notes={form.notes}
          setNotes={(value) => s("notes", value)}
          personalRules={personalRules}
          setPersonalRules={setPersonalRules}
          showAuditNotes={false}
          paycheckPlan={
            activeConfig.trackPaycheck !== false
              ? {
                  enabled: form.autoPaycheckAdd,
                  sourceLabel: configuredPaycheckDisplay,
                  onToggle: () => s("autoPaycheckAdd", !form.autoPaycheckAdd),
                }
              : undefined
          }
        >
          {financialConfig?.enableHoldings &&
              financialConfig?.trackCrypto !== false &&
              (financialConfig?.holdings?.crypto || []).length > 0 &&
              holdingValues.crypto > 0 && (
                <div style={{ marginBottom: 10, ...sectionOpenStyle(SECTION_TONES.watch, { gap: 6, padding: "10px 0 0" }), borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <Label style={{ marginBottom: 0 }}>Crypto Portfolio</Label>
                    <span style={{ fontSize: 14, fontWeight: 800, fontFamily: T.font.mono, color: T.status.amber }}>
                      {fmt(holdingValues.crypto)}
                    </span>
                  </div>
                  <div style={{ fontSize: 10, color: T.text.muted, marginTop: 4, fontFamily: T.font.mono }}>
                    {((typedFinancialConfig.holdings?.crypto || []) as Array<{ symbol?: string }>)
                      .map((h) => (h.symbol || "").replace("-USD", ""))
                      .join(" · ")}{" "}
                    · Live
                  </div>
                </div>
          )}
          {financialConfig?.trackHabits !== false && (
              <div style={{ ...sectionOpenStyle(SECTION_TONES.watch, { gap: 10, padding: "12px 0 0" }), borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 12, marginBottom: activeConfig.budgetCategories?.length > 0 ? 10 : 0 }}>
                <Label>{financialConfig?.habitName || "Habit"} Restock Count</Label>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  {[-1, 1].map((dir) => (
                    <button type="button"
                      key={dir}
                      onClick={() => {
                        haptic.light();
                        s("habitCount", Math.max(0, Math.min(30, (form.habitCount || 0) + dir)));
                      }}
                      style={{
                        width: 40,
                        minWidth: 40,
                        height: 40,
                        minHeight: 40,
                        borderRadius: T.radius.md,
                        border: `1.5px solid ${T.border.default}`,
                        background: T.bg.elevated,
                        color: T.text.primary,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        order: dir === -1 ? 0 : 2,
                      }}
                    >
                      {dir === -1 ? <Minus size={16} /> : <Plus size={16} />}
                    </button>
                  ))}
                  <div style={{ flex: 1, textAlign: "center", order: 1 }}>
                    <span
                      style={{
                        display: "inline-block",
                        fontSize: 26,
                        fontWeight: 800,
                        fontFamily: T.font.mono,
                        color:
                          (form.habitCount || 0) <= (financialConfig?.habitCriticalThreshold || 3)
                            ? T.status.red
                            : (form.habitCount || 0) <= (financialConfig?.habitCheckThreshold || 6)
                              ? T.status.amber
                              : T.text.primary,
                      }}
                    >
                      {form.habitCount || 0}
                    </span>
                    {(form.habitCount || 0) <= (financialConfig?.habitCheckThreshold || 6) && (
                      <div
                        style={{
                          fontSize: 11,
                          color:
                            (form.habitCount || 0) <= (financialConfig?.habitCriticalThreshold || 3)
                              ? T.status.red
                              : T.status.amber,
                          marginTop: 3,
                          fontWeight: 700,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 3,
                        }}
                      >
                        <AlertTriangle size={10} />
                        {(form.habitCount || 0) <= (financialConfig?.habitCriticalThreshold || 3) ? "CRITICAL" : "BELOW THRESHOLD"}
                      </div>
                    )}
                  </div>
                </div>
              </div>
          )}
          {activeConfig.budgetCategories?.length > 0 && (
              <div style={{ ...sectionOpenStyle(SECTION_TONES.bills, { gap: 10, padding: "12px 0 0" }), borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 12 }}>
                <Label>Budget Actuals</Label>
                <p style={{ fontSize: 10, color: T.text.muted, marginBottom: 10, lineHeight: 1.4 }}>
                  Enter actual spending per category this paycheck. The AI will compare vs. your targets.
                </p>
                <div style={{ ...sectionFormWellStyle(), gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {activeConfig.budgetCategories
                    .filter((c) => c.name)
                    .map((cat, i) => (
                      <div key={i}>
                        <div
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: T.text.dim,
                            fontFamily: T.font.mono,
                            marginBottom: 4,
                          }}
                        >
                          {cat.name.toUpperCase()}
                        </div>
                        <div style={{ position: "relative" }}>
                          <span
                            style={{
                              position: "absolute",
                              left: 8,
                              top: "50%",
                              transform: "translateY(-50%)",
                              color: T.text.dim,
                              fontSize: 12,
                              fontWeight: 600,
                            }}
                          >
                            $
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            pattern="[0-9]*[.,]?[0-9]*"
                            enterKeyHint="done"
                            aria-label={`${cat.name} weekly spending`}
                            value={budgetActuals[cat.name] || ""}
                            onChange={e => setBudgetActuals((p) => ({ ...p, [cat.name]: e.target.value }))}
                            placeholder="0.00"
                            style={{
                              width: "100%",
                              boxSizing: "border-box",
                              padding: "9px 8px 9px 20px",
                              borderRadius: T.radius.md,
                              border: `1px solid ${T.border.default}`,
                              background: T.bg.elevated,
                              color: T.text.primary,
                              fontSize: 12,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                </div>
              </div>
          )}
        </ConfigSection>

        <PlaidTransactionsCard
          plaidTransactions={plaidTransactions}
          txnFetchedAt={txnFetchedAt}
          showTxns={showTxns}
          setShowTxns={setShowTxns}
          includeRecentSpending={includeRecentSpending}
          setIncludeRecentSpending={setIncludeRecentSpending}
          proEnabled={!!proEnabled}
        />
      </div>

      <ValidationFeedback validationErrors={validationErrors} validationWarnings={validationWarnings} />

      {(plaidData.checking !== null || (lastAudit?.form?.checking && form.checking === lastAudit.form.checking)) && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            marginBottom: 8,
            padding: "8px 10px",
            borderRadius: 999,
            background: T.bg.surface,
            border: `1px solid ${T.border.subtle}`,
          }}
        >
          <UiGlyph glyph={plaidData.checking !== null ? "🏦" : "💡"} size={12} color={T.accent.primary} />
          <span style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35 }}>
            {plaidData.checking !== null
              ? "Live linked balances are already included."
              : "Prefilled from your last audit. Review what changed."}
          </span>
        </div>
      )}

      <ModelChatQuotaWidget
        chatQuota={chatQuota}
        setAiModel={setAiModel ?? (() => {})}
        proEnabled={!!proEnabled}
      />
      <AuditQuotaNotice auditQuota={auditQuota} />
      {!online && (
        <div
          style={{
            marginBottom: 12,
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            padding: "12px 14px",
            borderRadius: T.radius.lg,
            background: `${T.status.amber}12`,
            border: `1px solid ${T.status.amber}35`,
            boxShadow: "none",
          }}
        >
          <AlertTriangle size={16} color={T.status.amber} style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, marginBottom: 4, letterSpacing: "0.01em" }}>
              Offline mode
            </div>
            <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
              You can review balances and stage your next audit now. Running the audit, Ask AI, and live sync resume when you reconnect.
            </div>
          </div>
        </div>
      )}
      <SubmitBar
        canSubmit={canSubmit}
        offline={!online}
        isLoading={isLoading}
        isTestMode={isTestMode}
        setIsTestMode={setIsTestMode}
        onSubmit={() => {
          if (!canSubmit) return;
          const formForAudit = { ...form, date: getLocalDateString() };
          const formWithAutoTime = buildAuditSubmitFormState({
            form: formForAudit,
            visibleInvestmentSources,
            effectiveCheckingTotal,
            effectiveSavingsTotal,
            checkingAccountMeta,
            savingsAccountMeta,
            visibleCheckingAccountMeta,
            visibleSavingsAccountMeta,
            cashAccountOverrides: overridePlaid.cashAccounts,
            checkingOverrideActive: overridePlaid.checking,
            savingsOverrideActive: overridePlaid.vault,
            hiddenCheckingCount: hiddenCheckingAccounts.length,
            hiddenSavingsCount: hiddenSavingsAccounts.length,
            visibleSavingsGoals,
            visibleOtherAssets,
          });
          onSubmit(buildMsg(formWithAutoTime), { ...formWithAutoTime, budgetActuals }, isTestMode);
        }}
      />
      {auditAddSheetOpen && (
        <AddAccountSheet
          show={auditAddSheetOpen}
          step={auditAddSheetStep}
          onClose={closeAuditAddSheet}
          onSetStep={(step: AuditAddSheetStep) => {
            if (!step || (auditAddSheetAllowedSteps?.length && !auditAddSheetAllowedSteps.includes(step))) {
              closeAuditAddSheet();
              return;
            }
            setAuditAddSheetStep(step);
          }}
          onAddCard={addAuditCardAccount}
          onAddBank={addAuditBankAccount}
          onAddInvestment={() => undefined}
          onAddGoal={addAuditSavingsGoal}
          onAddDebt={() => undefined}
          onAddAsset={addAuditOtherAsset}
          onPlaidConnect={onConnectPlaid || (() => undefined)}
          plaidLoading={false}
          plaidResult={null}
          plaidError={null}
          plaidImportNotice={null}
          cardCatalog={null}
          allowedSteps={auditAddSheetAllowedSteps || undefined}
        />
      )}
      </div>
    </div>
  );
}
