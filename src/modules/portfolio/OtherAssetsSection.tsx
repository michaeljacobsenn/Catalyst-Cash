import type { Dispatch,SetStateAction } from "react";
import { useMemo,useState } from "react";
import type { BankAccount,NonCardDebt,OtherAsset,SavingsGoal } from "../../types/index.js";
import AnimatedCollapse from "../components/AnimatedCollapse.js";
import { Mono } from "../components.js";
import { T } from "../constants.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import DatePickerField from "../DatePickerField.js";
import { COLLECTION_STATUS_OPTIONS, DEBT_TYPE_OPTIONS, getCollectionStatusLabel, getDebtTypeLabel, isCollectionsDebtType } from "../debtTypes.js";
import { Check,ChevronDown,Edit3,Link2,ReceiptText,Target,Trash2,TrendingDown,TrendingUp,Wallet } from "../icons";
import {
    findSavingsGoalAccount,
    getSavingsGoalMode,
    getVisibleGoalAccountBalance,
    resolveGoalCurrentAmount,
    validateAllocations,
} from "../savingsGoalModel.js";
import { SECTION_TONES } from "../sectionFrame.js";
import UiGlyph from "../UiGlyph.js";
import { usePrivacyMode } from "../privacyDisplay.js";
import { Badge } from "../ui.js";
import { getDebtSourceId, getOtherAssetSourceId } from "../assetSourceIds.js";
import { CategoryRow } from "./CategoryRow.js";
import { formatPortfolioMoney } from "./display.js";
import ManualEntryDialog from "./ManualEntryDialog.js";
import {
    ManagedValueNotice,
    ManualAffixField,
    ManualEntrySection,
    ManualEntrySurface,
    ManualField,
    ManualFieldGrid,
    manualEntryInputStyle,
    manualEntryDialogSurfaceStyle,
    manualEntryMonoInputStyle,
    manualEntryPrimaryActionStyle,
    manualEntrySecondaryActionStyle,
} from "./manualEntry.js";
import {
    buildDebtEditPatch,
    getCountedDebtBalanceTotal,
    getCountedOtherAssetTotal,
    getExcludedDebtCount,
    getExcludedOtherAssetCount,
    getLinkedAssetDebtEquity,
    setAssetLiquidityExclusion,
} from "./otherAssets/model.js";
import type { PortfolioCollapsedSections } from "./types.js";
import {
    vaultAssetHeaderAccent,
    vaultDebtHeaderAccent,
    vaultLeafEditorStyle,
    vaultLeafRowStyle,
    vaultHeaderActionsStyle,
    vaultHeaderChevronStyle,
    vaultHeaderRowStyle,
    vaultIconTileStyle,
    vaultMetricPillStyle,
    vaultMetricRailStyle,
    vaultSectionFrameStyle,
    vaultTitleStackStyle,
    vaultTitleStyle,
} from "./vaultHeaderStyles.js";

type VisibleVaultSection = "goals" | "assets" | "debts";

interface OtherAssetsSectionProps {
    collapsedSections: PortfolioCollapsedSections;
    setCollapsedSections: Dispatch<SetStateAction<PortfolioCollapsedSections>>;
    openSheet: (step: "goal" | "asset" | "debt") => void;
    visibleSections?: readonly VisibleVaultSection[];
}

interface EditDebtForm {
    name: string;
    type: string;
    balance: string;
    apr: string;
    minPayment: string;
    linkedAssetId: string;
    originalCreditor: string;
    collectionAgency: string;
    collectionStatus: string;
}

export default function OtherAssetsSection({
    collapsedSections,
    setCollapsedSections,
    visibleSections = ["goals", "assets", "debts"],
}: OtherAssetsSectionProps) {
    const { financialConfig, setFinancialConfig } = useSettings();
    const { bankAccounts } = usePortfolio();
    const privacyMode = usePrivacyMode();
    const assetHeaderAccent = vaultAssetHeaderAccent();
    const debtHeaderAccent = vaultDebtHeaderAccent();
    // Explicit min/max sizing so the global 44px button floor can't inflate
    // the title line into a phantom blank row (matches the 28px edit-button
    // idiom in CreditCardsSection/BankAccountsSection).
    const rowEditIconButtonStyle = {
        width: 28,
        minWidth: 28,
        maxWidth: 28,
        height: 28,
        minHeight: 28,
        maxHeight: 28,
        aspectRatio: "1 / 1",
        padding: 0,
        boxSizing: "border-box",
        borderRadius: 8,
        border: `1px solid ${T.border.subtle}`,
        background: "transparent",
        color: T.text.muted,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        lineHeight: 0,
        flexShrink: 0,
    } as const;

    // ── DEBTS ──
    const nonCardDebts: NonCardDebt[] = financialConfig?.nonCardDebts || [];
    const excludedNonCardDebtIds = financialConfig?.excludedNonCardDebtIds || [];
    const excludedNonCardDebtIdSet = useMemo(() => new Set(excludedNonCardDebtIds), [excludedNonCardDebtIds]);
    const totalDebtBalance = useMemo(
        () => getCountedDebtBalanceTotal(nonCardDebts, excludedNonCardDebtIds),
        [excludedNonCardDebtIds, nonCardDebts]
    );
    const excludedNonCardDebtCount = getExcludedDebtCount(nonCardDebts, excludedNonCardDebtIds);
    const [editingDebt, setEditingDebt] = useState<number | null>(null);
    const [editDebtForm, setEditDebtForm] = useState<EditDebtForm>({
        name: "",
        type: "personal",
        balance: "",
        apr: "",
        minPayment: "",
        linkedAssetId: "",
        originalCreditor: "",
        collectionAgency: "",
        collectionStatus: "active",
    });

    const startEditDebt = (debt: NonCardDebt, i: number) => {
        setEditingDebt(i);
        setEditDebtForm({
            name: debt.name || "",
            type: debt.type || "personal",
            balance: String(debt.balance || ""),
            apr: String(debt.apr || ""),
            minPayment: String(debt.minPayment || ""),
            linkedAssetId: debt.linkedAssetId || "",
            originalCreditor: debt.originalCreditor || "",
            collectionAgency: debt.collectionAgency || "",
            collectionStatus: debt.collectionStatus || "active",
        });
    };
    const saveEditDebt = (i: number) => {
        setFinancialConfig((prev) => {
            const arr = [...(prev?.nonCardDebts || [])];
            arr[i] = {
                ...arr[i],
                ...buildDebtEditPatch(editDebtForm, isCollectionsDebtType(editDebtForm.type)),
            };
            return { ...prev, nonCardDebts: arr };
        });
        setEditingDebt(null);
    };
    const removeDebt = (i: number) => {
        const debt = nonCardDebts[i];
        const sourceId = getDebtSourceId(debt, i);
        setFinancialConfig((prev) => ({
            ...prev,
            nonCardDebts: (prev?.nonCardDebts || []).filter((_, j) => j !== i),
            excludedNonCardDebtIds: (prev?.excludedNonCardDebtIds || []).filter(id => id !== sourceId),
        }));
    };
    const setDebtExcluded = (debt: NonCardDebt, index: number, excluded: boolean) => {
        const sourceId = getDebtSourceId(debt, index);
        setFinancialConfig((prev) => {
            const current = new Set(prev?.excludedNonCardDebtIds || []);
            if (excluded) current.add(sourceId);
            else current.delete(sourceId);
            return { ...prev, excludedNonCardDebtIds: [...current] };
        });
    };

    // ── SAVINGS GOALS ──
    const savingsGoals: SavingsGoal[] = financialConfig?.savingsGoals || [];
    const [editingGoalIndex, setEditingGoalIndex] = useState<number | null>(null);
    const goalSourceAccounts = useMemo(
        () => (bankAccounts || []).filter((account: BankAccount) => {
            const type = String(account?.accountType || "").toLowerCase();
            return type === "checking" || type === "savings";
        }),
        [bankAccounts]
    );
    const allocationValidation = useMemo(
        () => validateAllocations(savingsGoals, goalSourceAccounts),
        [savingsGoals, goalSourceAccounts]
    );
    const overAllocatedAccountIdSet = useMemo(
        () => new Set(allocationValidation.overAllocatedAccountIds),
        [allocationValidation]
    );
    const getGoalAccountOptionId = (account: BankAccount) => String(account?.id || account?._plaidAccountId || "");
    const getGoalAccountValidationId = (account: BankAccount | null) => String(account?._plaidAccountId || account?.id || "");
    const getGoalAccountLabel = (account: BankAccount) => {
        const type = String(account?.accountType || "account").toLowerCase();
        const bank = account?.bank ? `${account.bank} ` : "";
        const name = account?.name || type;
        return `${bank}${name} (${type})`;
    };
    const updateGoal = <K extends keyof SavingsGoal>(i: number, k: K, v: SavingsGoal[K]) => {
        setFinancialConfig((prev) => {
            const arr = [...(prev?.savingsGoals || [])];
            arr[i] = { ...arr[i], [k]: v };
            return { ...prev, savingsGoals: arr };
        });
    };
    const updateGoalMode = (i: number, mode: NonNullable<SavingsGoal["mode"]>) => {
        setFinancialConfig((prev) => {
            const arr = [...(prev?.savingsGoals || [])];
            const currentGoal = arr[i] || {};
            const firstAccountId = goalSourceAccounts[0] ? getGoalAccountOptionId(goalSourceAccounts[0]) : null;
            arr[i] = {
                ...currentGoal,
                mode,
                linkedAccountId: mode === "manual" ? null : (currentGoal.linkedAccountId || firstAccountId),
            };
            return { ...prev, savingsGoals: arr };
        });
    };
    const removeGoal = (i: number) => {
        setFinancialConfig((prev) => ({
            ...prev,
            savingsGoals: (prev?.savingsGoals || []).filter((_, j) => j !== i),
        }));
    };

    // ── OTHER ASSETS ──
    const otherAssets: OtherAsset[] = financialConfig?.otherAssets || [];
    const excludedOtherAssetIds = financialConfig?.excludedOtherAssetIds || [];
    const excludedOtherAssetIdSet = useMemo(() => new Set(excludedOtherAssetIds), [excludedOtherAssetIds]);
    const totalCountedOtherAssets = getCountedOtherAssetTotal(otherAssets, excludedOtherAssetIds);
    const excludedOtherAssetCount = getExcludedOtherAssetCount(otherAssets, excludedOtherAssetIds);
    const [editingAssetIndex, setEditingAssetIndex] = useState<number | null>(null);
    const updateAsset = <K extends keyof OtherAsset>(i: number, k: K, v: OtherAsset[K]) => {
        setFinancialConfig((prev) => {
            const arr = [...(prev?.otherAssets || [])];
            const nextAsset = { ...arr[i], [k]: v };
            arr[i] = nextAsset;
            if (k !== "liquid") return { ...prev, otherAssets: arr };

            const sourceId = getOtherAssetSourceId(nextAsset, i);
            return {
                ...prev,
                otherAssets: arr,
                excludedOtherAssetIds: setAssetLiquidityExclusion(prev?.excludedOtherAssetIds || [], sourceId, Boolean(v)),
            };
        });
    };
    const removeAsset = (i: number) => {
        const asset = otherAssets[i];
        const sourceId = getOtherAssetSourceId(asset, i);
        setFinancialConfig((prev) => ({
            ...prev,
            otherAssets: (prev?.otherAssets || []).filter((_, j) => j !== i),
            excludedOtherAssetIds: (prev?.excludedOtherAssetIds || []).filter(id => id !== sourceId),
        }));
    };
    const setOtherAssetExcluded = (asset: OtherAsset, index: number, excluded: boolean) => {
        const sourceId = getOtherAssetSourceId(asset, index);
        setFinancialConfig((prev) => {
            const current = new Set(prev?.excludedOtherAssetIds || []);
            if (excluded) current.add(sourceId);
            else current.delete(sourceId);
            return { ...prev, excludedOtherAssetIds: [...current] };
        });
    };
    const inclusionChipStyle = (color: string, excluded = false) => ({
        height: 20,
        minHeight: 20,
        borderRadius: 999,
        border: `1px solid ${excluded ? `${T.status.amber}42` : `${color}32`}`,
        background: excluded ? `${T.status.amber}10` : `${color}10`,
        color: excluded ? T.status.amber : T.text.dim,
        fontSize: 8,
        fontWeight: 850,
        letterSpacing: "0.04em",
        textTransform: "uppercase" as const,
        padding: "0 7px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        whiteSpace: "nowrap" as const,
    });
    const inclusionButtonStyle = (color: string, excluded = false) => ({
        height: 20,
        minHeight: 20,
        maxHeight: 20,
        minWidth: 56,
        borderRadius: 999,
        border: `1px solid ${excluded ? `${color}38` : `${T.border.subtle}`}`,
        background: excluded ? `${color}12` : `${T.bg.elevated}72`,
        color: excluded ? color : T.text.dim,
        fontSize: 8,
        fontWeight: 850,
        letterSpacing: "0.04em",
        textTransform: "uppercase" as const,
        padding: "0 7px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        whiteSpace: "nowrap" as const,
        cursor: "pointer",
    });
    const rowTitleTextStyle = (size = 13) => ({
        display: "-webkit-box",
        minWidth: 0,
        overflow: "hidden",
        color: T.text.primary,
        fontSize: size,
        fontWeight: 700,
        lineHeight: 1.25,
        WebkitBoxOrient: "vertical" as const,
        WebkitLineClamp: 2,
        wordBreak: "break-word" as const,
    });
    const rowChipLineStyle = {
        display: "flex",
        alignItems: "center",
        gap: 6,
        flexWrap: "wrap" as const,
        minWidth: 0,
        width: "100%",
        marginTop: 0,
    };
    const rowSummaryStackStyle = { display: "grid", gap: 3, minWidth: 0 };
    const compactRowSummaryStackStyle = { ...rowSummaryStackStyle, gap: 0 };
    const rowTitleLineStyle = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: 8, minWidth: 0 };
    const rowValueActionStyle = { display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: 8, minWidth: 0, flexShrink: 0 };
    const rowMetaLineStyle = {
        minWidth: 0,
        marginTop: 1,
        color: T.text.dim,
        fontSize: 10,
        lineHeight: 1.35,
    };
    const linkedBadgeStyle = {
        maxWidth: "100%",
        minWidth: 0,
        overflow: "hidden",
        textOverflow: "ellipsis",
        fontSize: 8,
        padding: "1px 5px",
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
    };

    const showGoals = visibleSections.includes("goals");
    const showAssets = visibleSections.includes("assets");
    const showDebts = visibleSections.includes("debts");

    return (
        <>
            {/* ─── GOALS SECTION ─── */}
            {showGoals && savingsGoals.length > 0 && (
                <div style={{ marginBottom: 16, ...vaultSectionFrameStyle(SECTION_TONES.cash) }}>
                    <div
                        onClick={() => setCollapsedSections(s => ({ ...s, savingsGoals: !s.savingsGoals }))}
                        className="hover-card"
                        style={vaultHeaderRowStyle(assetHeaderAccent, Boolean(collapsedSections.savingsGoals))}
                    >
                        <div style={vaultIconTileStyle(assetHeaderAccent)}>
                            <Target size={14} color={assetHeaderAccent} />
                        </div>
                        <div style={vaultTitleStackStyle()}>
                            <h2 style={vaultTitleStyle()}>
                                Goals
                            </h2>
                            <div style={vaultMetricRailStyle()}>
                                <span style={vaultMetricPillStyle(assetHeaderAccent, { maxWidth: 104 })}>
                                    {savingsGoals.length} {savingsGoals.length === 1 ? "goal" : "goals"}
                                </span>
                            </div>
                        </div>
                        <div style={vaultHeaderActionsStyle()}>
                            <ChevronDown
                                size={16}
                                color={T.text.muted}
                                className="chevron-animated"
                                data-open={String(!collapsedSections.savingsGoals)}
                                style={vaultHeaderChevronStyle}
                            />
                        </div>
                    </div>

                    {!collapsedSections.savingsGoals && (
                        <>
                            {savingsGoals.length > 0 && (
                                <div style={{ display: "flex", flexDirection: "column" }}>
                                    {savingsGoals.map((goal, i) => {
                                        const goalMode = getSavingsGoalMode(goal);
                                        const linkedGoalAccount = findSavingsGoalAccount(goal, goalSourceAccounts);
                                        const goalAccountBalance = linkedGoalAccount ? getVisibleGoalAccountBalance(linkedGoalAccount) : 0;
                                        const overAllocated = goalMode === "allocated" && overAllocatedAccountIdSet.has(getGoalAccountValidationId(linkedGoalAccount));
                                        const targetAmount = goal.targetAmount ?? 0;
                                        const currentAmount = resolveGoalCurrentAmount(goal, goalSourceAccounts);
                                        const pct =
                                            targetAmount > 0
                                                ? Math.min(100, Math.round((currentAmount / targetAmount) * 100))
                                                : 0;
                                        const color = overAllocated ? T.status.red : pct >= 100 ? T.status.green : pct >= 50 ? T.accent.primary : T.status.amber;
                                        return (
                                            <div key={i}>
                                                <div style={editingGoalIndex === i ? vaultLeafRowStyle(i >= savingsGoals.length - 1) : { ...vaultLeafRowStyle(i >= savingsGoals.length - 1), paddingTop: 4, paddingBottom: 4 }}>
                                                    {editingGoalIndex === i ? (
                                                        <ManualEntryDialog
                                                            open
                                                            onClose={() => setEditingGoalIndex(null)}
                                                            eyebrow="Goal"
                                                            title={`Edit ${goal.name || "goal"}`}
                                                            description="Choose how progress is tracked, then set the amount and timing that feel realistic."
                                                            accent={T.accent.primary}
                                                        >
                                                        <ManualEntrySurface compact style={manualEntryDialogSurfaceStyle}>
                                                            <ManualEntrySection label="Goal identity" description="A familiar name and tracking source keep progress understandable.">
                                                                <div style={{ display: "grid", gap: 12, padding: 14 }}>
                                                                    <ManualField label="Goal name">
                                                                        <input value={goal.name || ""} onChange={e => updateGoal(i, "name", e.target.value)} placeholder="Emergency fund" style={manualEntryInputStyle} />
                                                                    </ManualField>
                                                                    <ManualFieldGrid>
                                                                        <ManualField label="Progress tracking">
                                                                            <select value={goalMode} onChange={e => updateGoalMode(i, e.target.value as NonNullable<SavingsGoal["mode"]>)} aria-label="Goal tracking mode" style={manualEntryInputStyle}>
                                                                                <option value="manual">Manual</option>
                                                                                <option value="linked">Linked account</option>
                                                                                <option value="allocated">Allocated slice</option>
                                                                            </select>
                                                                        </ManualField>
                                                                        {goalMode !== "manual" && (
                                                                            <ManualField label="Source account">
                                                                                <select value={goal.linkedAccountId || ""} onChange={e => updateGoal(i, "linkedAccountId", e.target.value || null)} aria-label="Goal source account" style={{ ...manualEntryInputStyle, borderColor: overAllocated ? `${T.status.red}80` : T.border.default }}>
                                                                                    <option value="">Select source account</option>
                                                                                    {goalSourceAccounts.map((account) => {
                                                                                        const accountId = getGoalAccountOptionId(account);
                                                                                        return <option key={accountId} value={accountId}>{getGoalAccountLabel(account)}</option>;
                                                                                    })}
                                                                                </select>
                                                                            </ManualField>
                                                                        )}
                                                                    </ManualFieldGrid>
                                                                </div>
                                                            </ManualEntrySection>
                                                            <ManualEntrySection label="Progress & timing" description="Targets are planning aids, not promises.">
                                                                <div style={{ display: "grid", gap: 12, padding: 14 }}>
                                                                    <ManualFieldGrid minWidth={130}>
                                                                        <ManualField label="Target amount">
                                                                            <ManualAffixField prefix="$">
                                                                                <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={goal.targetAmount || ""} onChange={e => updateGoal(i, "targetAmount", parseFloat(e.target.value) || 0)} placeholder="10,000" style={{ ...manualEntryMonoInputStyle, paddingLeft: 32 }} />
                                                                            </ManualAffixField>
                                                                        </ManualField>
                                                                        <ManualField label="Saved so far" hint={goalMode === "linked" ? "Synced" : undefined}>
                                                                            <ManualAffixField prefix="$">
                                                                                <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={goalMode === "linked" ? (linkedGoalAccount ? goalAccountBalance.toFixed(2) : "") : goal.currentAmount || ""} onChange={e => { if (goalMode !== "linked") updateGoal(i, "currentAmount", parseFloat(e.target.value) || 0); }} placeholder={goalMode === "linked" ? "Linked" : "0.00"} disabled={goalMode === "linked"} style={{ ...manualEntryMonoInputStyle, paddingLeft: 32, borderColor: overAllocated ? `${T.status.red}80` : T.border.default, opacity: goalMode === "linked" ? 0.72 : 1 }} />
                                                                            </ManualAffixField>
                                                                        </ManualField>
                                                                        <ManualField label="Target date" hint="Optional">
                                                                            <DatePickerField compact value={goal.targetDate || ""} onChange={(targetDate) => updateGoal(i, "targetDate", targetDate)} placeholder="Choose date" ariaLabel="Goal target date" title="Select goal target date" style={{ ...manualEntryInputStyle, minHeight: 48 }} />
                                                                        </ManualField>
                                                                    </ManualFieldGrid>
                                                                    {goalMode === "linked" && <ManagedValueNotice>Progress comes from the linked account balance and is not counted twice in portfolio value.</ManagedValueNotice>}
                                                                    {goalMode === "allocated" && (
                                                                        <ManagedValueNotice accent={overAllocated ? T.status.red : T.accent.primary}>
                                                                            {overAllocated ? "Allocated goals exceed this source account balance. Lower one allocation or choose another account." : "This amount is a visual slice of the linked account and is not counted twice."}
                                                                        </ManagedValueNotice>
                                                                    )}
                                                                </div>
                                                            </ManualEntrySection>
                                                            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8 }}>
                                                                <button type="button" onClick={() => setEditingGoalIndex(null)} className="hover-lift" style={{ ...manualEntryPrimaryActionStyle(T.accent.primary), minWidth: 0 }}><Check size={14} /> Done</button>
                                                                <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (window.confirm(`Delete "${goal.name || "this goal"}"?`)) { removeGoal(i); setEditingGoalIndex(null); } }} aria-label={`Delete ${goal.name || "goal"}`} style={{ ...manualEntrySecondaryActionStyle, color: T.status.red, borderColor: `${T.status.red}32` }}><Trash2 size={13} /></button>
                                                            </div>
                                                        </ManualEntrySurface>
                                                        </ManualEntryDialog>
                                                    ) : (
                                                        <div data-vault-row="savings-goal" style={compactRowSummaryStackStyle}>
                                                            <div
                                                                data-vault-row-title-line="true"
                                                                style={rowTitleLineStyle}
                                                            >
                                                                <span data-vault-row-title="true" style={rowTitleTextStyle(13)}>
                                                                    {goal.name || "Unnamed"}
                                                                </span>
                                                                <button type="button"
                                                                    onClick={(e) => {
                                                                        e.preventDefault();
                                                                        e.stopPropagation();
                                                                        setEditingGoalIndex(i);
                                                                    }}
                                                                    aria-label={`Edit ${goal.name || "goal"}`}
                                                                    style={rowEditIconButtonStyle}
                                                                    className="hover-btn"
                                                                >
                                                                    <Edit3 size={11} />
                                                                </button>
                                                            </div>
                                                            {(targetAmount > 0 || goal.targetDate || goalMode !== "manual") && (
                                                                <div data-vault-row-meta="true" style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flexWrap: "wrap", lineHeight: 1.2 }}>
                                                                    {goal.targetDate && (
                                                                        <span
                                                                            style={{
                                                                                fontSize: 10,
                                                                                color: T.text.muted,
                                                                                fontFamily: T.font.mono,
                                                                                whiteSpace: "nowrap",
                                                                            }}
                                                                        >
                                                                            Target: {goal.targetDate}
                                                                        </span>
                                                                    )}
                                                                    {goalMode !== "manual" && (
                                                                        <span
                                                                            title={linkedGoalAccount ? getGoalAccountLabel(linkedGoalAccount) : "No source account selected"}
                                                                            style={{
                                                                                maxWidth: "100%",
                                                                                overflow: "hidden",
                                                                                textOverflow: "ellipsis",
                                                                                color: overAllocated ? T.status.red : T.text.dim,
                                                                                fontSize: 8,
                                                                                fontWeight: 850,
                                                                                letterSpacing: "0.04em",
                                                                                textTransform: "uppercase",
                                                                            }}
                                                                        >
                                                                            {goalMode === "linked" ? "Linked" : "Allocated"}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            )}
                                                            {targetAmount > 0 && (
                                                                <div data-vault-row-progress="true" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: 8, minWidth: 0 }}>
                                                                    <div
                                                                        style={{
                                                                            minWidth: 0,
                                                                            height: 6,
                                                                            borderRadius: 999,
                                                                            background: T.bg.surface,
                                                                            overflow: "hidden",
                                                                        }}
                                                                    >
                                                                        <div
                                                                            style={{
                                                                                height: "100%",
                                                                                borderRadius: 999,
                                                                                background:
                                                                                    pct === 100
                                                                                        ? T.status.green
                                                                                        : `linear-gradient(90deg, ${color}, ${T.accent.primary})`,
                                                                                width: "100%",
                                                                                transform: `scaleX(${pct / 100})`,
                                                                                transformOrigin: "left center",
                                                                                transition: `transform ${T.motion.presentationMs}ms ${T.motion.easeOut}`,
                                                                                willChange: "transform",
                                                                            }}
                                                                        />
                                                                    </div>
                                                                    <div style={{ display: "inline-flex", alignItems: "baseline", justifyContent: "flex-end", gap: 6, whiteSpace: "nowrap" }}>
                                                                        <Mono size={10} weight={700} color={color}>
                                                                            ${currentAmount.toLocaleString()} / ${targetAmount.toLocaleString()}
                                                                        </Mono>
                                                                        <Mono size={10} weight={800} color={color}>
                                                                            {pct}%
                                                                        </Mono>
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* ─── OTHER ASSETS SECTION ─── */}
            {showAssets && otherAssets.length > 0 && (
                <div style={{ marginBottom: 16, ...vaultSectionFrameStyle(SECTION_TONES.cash) }}>
                    <div
                        title="Excluded from the Portfolio Snapshot total. Values still show in Assets."
                    >
                        <CategoryRow
                            title="Assets"
                            icon={<Wallet size={14} color={assetHeaderAccent} />}
                            color={assetHeaderAccent}
                            count={`${otherAssets.length} ${otherAssets.length === 1 ? "asset" : "assets"}`}
                            action={
                                excludedOtherAssetCount > 0 ? (
                                    <span
                                        title={`${excludedOtherAssetCount} excluded from the Portfolio Snapshot total. Values still show in Assets.`}
                                        style={vaultMetricPillStyle(T.status.amber, { maxWidth: 92 })}
                                    >
                                        {excludedOtherAssetCount} excluded
                                    </span>
                                ) : null
                            }
                            balance={totalCountedOtherAssets > 0 ? formatPortfolioMoney(totalCountedOtherAssets, privacyMode) : "None"}
                            expanded={!collapsedSections.otherAssets}
                            onToggle={() => setCollapsedSections(s => ({ ...s, otherAssets: !s.otherAssets }))}
                            balanceTone={assetHeaderAccent}
                        />
                    </div>

                    {!collapsedSections.otherAssets && (
                        <>
                            {otherAssets.length > 0 && (
                                <div style={{ display: "flex", flexDirection: "column" }}>
                                    {otherAssets.map((asset, i) => {
                                        const isExcluded = excludedOtherAssetIdSet.has(getOtherAssetSourceId(asset, i));
                                        const linkedDebt = asset.linkedDebtId
                                            ? nonCardDebts.find(d => (d.id || d.name) === asset.linkedDebtId)
                                            : null;
                                        const equity = getLinkedAssetDebtEquity(asset, linkedDebt);
                                        if (editingAssetIndex !== i) {
                                            const assetTitle = (
                                                <div data-vault-row="other-asset" style={compactRowSummaryStackStyle}>
                                                    <div data-vault-row-title-line="true" style={rowTitleLineStyle}>
                                                        <span data-vault-row-title="true" style={rowTitleTextStyle(13)}>
                                                            {asset.name || "Unnamed"}
                                                        </span>
                                                        <div data-vault-row-value-action="true" style={rowValueActionStyle}>
                                                            <Mono size={13} weight={700} color={T.accent.copper}>
                                                                {formatPortfolioMoney(asset.value || 0, privacyMode)}
                                                            </Mono>
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.preventDefault();
                                                                    e.stopPropagation();
                                                                    setEditingAssetIndex(i);
                                                                }}
                                                                aria-label={`Edit ${asset.name || "asset"}`}
                                                                style={rowEditIconButtonStyle}
                                                                className="hover-btn"
                                                            >
                                                                <Edit3 size={11} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                    <div data-vault-row-chip-line="true" style={rowChipLineStyle}>
                                                        <Badge
                                                            variant="outline"
                                                            style={{
                                                                fontSize: 8,
                                                                padding: "1px 5px",
                                                                color: asset.liquid ? T.accent.emerald : T.text.dim,
                                                                borderColor: asset.liquid ? `${T.accent.emerald}40` : T.border.default,
                                                            }}
                                                        >
                                                            {asset.liquid ? "LIQUID" : "ILLIQUID"}
                                                        </Badge>
                                                        {linkedDebt && (
                                                            <Badge
                                                                variant="outline"
                                                                style={{ ...linkedBadgeStyle, color: T.status.amber, borderColor: `${T.status.amber}40` }}
                                                            >
                                                                <Link2 size={7} /> {linkedDebt.name}
                                                            </Badge>
                                                        )}
                                                        <span style={inclusionChipStyle(T.accent.copper, isExcluded)}>
                                                            {isExcluded ? "Excluded" : "Counted"}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.preventDefault();
                                                                e.stopPropagation();
                                                                setOtherAssetExcluded(asset, i, !isExcluded);
                                                            }}
                                                            title="Controls whether this asset is included in the Portfolio Snapshot total. The value still shows here."
                                                            style={inclusionButtonStyle(T.accent.copper, isExcluded)}
                                                        >
                                                            {isExcluded ? "Include" : "Exclude"}
                                                        </button>
                                                        {equity !== null && (
                                                            <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 9, fontWeight: 700, color: equity >= 0 ? T.status.green : T.status.red, fontFamily: T.font.mono }}>
                                                                {equity >= 0
                                                                    ? <TrendingUp size={9} color={T.status.green} />
                                                                    : <TrendingDown size={9} color={T.status.red} />
                                                                }
                                                                {equity >= 0 ? "+" : ""}{formatPortfolioMoney(equity, privacyMode)} equity
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                            return (
                                                <div
                                                    key={i}
                                                    data-financial-row="true"
                                                    data-variant="vault-other-asset"
                                                    style={{ ...vaultLeafRowStyle(i >= otherAssets.length - 1), paddingTop: 4, paddingBottom: 5, minWidth: 0 }}
                                                >
                                                    {assetTitle}
                                                </div>
                                            );
                                        }
                                        return (
                                        <div
                                            key={i}
                                            style={{ borderBottom: i < otherAssets.length - 1 ? `1px solid ${T.border.subtle}` : "none" }}
                                        >
                                            <div style={vaultLeafEditorStyle()}>
                                                {editingAssetIndex === i ? (
                                                    <ManualEntryDialog
                                                        open
                                                        onClose={() => setEditingAssetIndex(null)}
                                                        eyebrow="Asset"
                                                        title={`Edit ${asset.name || "asset"}`}
                                                        description="Use a realistic current value and tell Catalyst whether this money is readily available."
                                                        accent={T.accent.copper}
                                                    >
                                                    <ManualEntrySurface compact style={manualEntryDialogSurfaceStyle}>
                                                        <ManualEntrySection label="Asset details" description="A clear name and conservative value keep net worth grounded." accent={T.accent.copper}>
                                                            <div style={{ display: "grid", gap: 12, padding: 14 }}>
                                                                <ManualFieldGrid>
                                                                    <ManualField label="Asset name">
                                                                        <input value={asset.name || ""} onChange={e => updateAsset(i, "name", e.target.value)} placeholder="Vehicle or property" style={manualEntryInputStyle} />
                                                                    </ManualField>
                                                                    <ManualField label="Estimated value">
                                                                        <ManualAffixField prefix="$">
                                                                            <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={asset.value || ""} onChange={e => updateAsset(i, "value", parseFloat(e.target.value) || 0)} placeholder="0.00" style={{ ...manualEntryMonoInputStyle, paddingLeft: 32 }} />
                                                                        </ManualAffixField>
                                                                    </ManualField>
                                                                </ManualFieldGrid>
                                                                <ManualField label="Liquidity" hint="Can you use the value quickly?">
                                                                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                                                        {[
                                                                            { value: true, label: "Liquid", glyph: "💧" },
                                                                            { value: false, label: "Illiquid", glyph: "🔒" },
                                                                        ].map((option) => {
                                                                            const selected = asset.liquid === option.value;
                                                                            return (
                                                                                <button key={option.label} type="button" aria-pressed={selected} onClick={() => updateAsset(i, "liquid", option.value)} style={{ minHeight: 46, borderRadius: 14, border: `1px solid ${selected ? `${T.accent.copper}55` : T.border.default}`, background: selected ? `linear-gradient(180deg, ${T.accent.copper}1C, ${T.accent.copper}0D)` : T.bg.surface, color: selected ? T.accent.copper : T.text.secondary, fontSize: 11, fontWeight: 850, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7 }}>
                                                                                    <UiGlyph glyph={option.glyph} size={12} color={selected ? T.accent.copper : T.text.muted} /> {option.label}
                                                                                </button>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                </ManualField>
                                                                {nonCardDebts.length > 0 && (
                                                                    <ManualField label="Related debt" hint="Optional equity pairing">
                                                                        <select value={asset.linkedDebtId || ""} onChange={e => updateAsset(i, "linkedDebtId", e.target.value || null)} aria-label="Link to debt" style={{ ...manualEntryInputStyle, borderColor: asset.linkedDebtId ? `${T.accent.emerald}66` : T.border.default }}>
                                                                            <option value="">No linked debt</option>
                                                                            {nonCardDebts.map(d => <option key={d.id || d.name} value={d.id || d.name}>{d.name} ({formatPortfolioMoney(d.balance || 0, privacyMode)})</option>)}
                                                                        </select>
                                                                    </ManualField>
                                                                )}
                                                            </div>
                                                        </ManualEntrySection>
                                                        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8 }}>
                                                            <button type="button" onClick={() => setEditingAssetIndex(null)} className="hover-lift" style={{ ...manualEntryPrimaryActionStyle(T.accent.copper), minWidth: 0 }}><Check size={14} /> Done</button>
                                                            <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (window.confirm(`Delete "${asset.name || "this asset"}"?`)) { removeAsset(i); setEditingAssetIndex(null); } }} style={{ ...manualEntrySecondaryActionStyle, color: T.status.red, borderColor: `${T.status.red}32` }}><Trash2 size={13} /></button>
                                                        </div>
                                                    </ManualEntrySurface>
                                                    </ManualEntryDialog>
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                    })}
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* ─── DEBTS SECTION ─── */}
            {showDebts && nonCardDebts.length > 0 && (
                <div style={{ marginBottom: 16, ...vaultSectionFrameStyle(debtHeaderAccent) }}>
                    <CategoryRow
                        title="Debts & Loans"
                        icon={<ReceiptText size={14} color={debtHeaderAccent} />}
                        color={debtHeaderAccent}
                        count={`${nonCardDebts.length} ${nonCardDebts.length === 1 ? "debt" : "debts"}`}
                        action={
                            excludedNonCardDebtCount > 0 ? (
                                <span
                                    title={`${excludedNonCardDebtCount} excluded from the Portfolio Snapshot liability total. Values still show in Debts & Loans.`}
                                    style={vaultMetricPillStyle(debtHeaderAccent, { maxWidth: 92 })}
                                >
                                    {excludedNonCardDebtCount} excluded
                                </span>
                            ) : null
                        }
                        balance={totalDebtBalance === 0 ? "0 Balance" : formatPortfolioMoney(Math.round(totalDebtBalance), privacyMode)}
                        expanded={!collapsedSections.debts}
                        onToggle={() => setCollapsedSections(p => ({ ...p, debts: !p.debts }))}
                        balanceTone={totalDebtBalance > 0 ? debtHeaderAccent : T.text.muted}
                    />

                    <AnimatedCollapse collapsed={Boolean(collapsedSections.debts)}>
                        <>
                            {nonCardDebts.length > 0 && (
                                <div style={{ display: "flex", flexDirection: "column" }}>
                                    {nonCardDebts.map((debt, i) => {
                                            const linkedAsset = debt.linkedAssetId
                                                ? otherAssets.find(a => (a.id || a.name) === debt.linkedAssetId)
                                                : null;
                                            const equity = linkedAsset ? getLinkedAssetDebtEquity(linkedAsset, debt) : null;
                                            const isExcluded = excludedNonCardDebtIdSet.has(getDebtSourceId(debt, i));
                                            const isCollectionDebt = isCollectionsDebtType(debt.type);
                                            if (editingDebt !== i) {
                                                const debtTitle = (
                                                    <div data-vault-row="debt" style={rowSummaryStackStyle}>
                                                        <div data-vault-row-title-line="true" style={rowTitleLineStyle}>
                                                            <span data-vault-row-title="true" style={rowTitleTextStyle(13)}>
                                                                {debt.name || "Unnamed Debt"}
                                                            </span>
                                                            <div data-vault-row-value-action="true" style={rowValueActionStyle}>
                                                                <Mono size={13} weight={700} color={debtHeaderAccent}>
                                                                    {formatPortfolioMoney(debt.balance, privacyMode)}
                                                                </Mono>
                                                                <button type="button"
                                                                    onClick={() => startEditDebt(debt, i)}
                                                                    aria-label={`Edit ${debt.name || "debt"}`}
                                                                    style={rowEditIconButtonStyle}
                                                                    className="hover-btn"
                                                                >
                                                                    <Edit3 size={11} />
                                                                </button>
                                                            </div>
                                                        </div>
                                                        <div data-vault-row-chip-line="true" style={rowChipLineStyle}>
                                                            {debt.type && (
                                                                <Badge
                                                                    variant="outline"
                                                                    style={{
                                                                        fontSize: 8,
                                                                        padding: "1px 5px",
                                                                        color: debtHeaderAccent,
                                                                        borderColor: `${debtHeaderAccent}40`,
                                                                    }}
                                                                >
                                                                    {getDebtTypeLabel(debt.type).toUpperCase()}
                                                                </Badge>
                                                            )}
                                                            {isCollectionDebt && debt.collectionStatus && (
                                                                <Badge
                                                                    variant="outline"
                                                                    style={{
                                                                        fontSize: 8,
                                                                        padding: "1px 5px",
                                                                        color: debtHeaderAccent,
                                                                        borderColor: `${debtHeaderAccent}40`,
                                                                        background: `${debtHeaderAccent}0C`,
                                                                    }}
                                                                >
                                                                    {getCollectionStatusLabel(debt.collectionStatus).toUpperCase()}
                                                                </Badge>
                                                            )}
                                                            {debt._plaidAccountId && (
                                                                <Badge
                                                                    variant="outline"
                                                                    style={{ ...linkedBadgeStyle, color: T.accent.emerald, borderColor: `${T.accent.emerald}40` }}
                                                                >
                                                                    <Link2 size={7} /> Linked
                                                                </Badge>
                                                            )}
                                                            {debt.apr > 0 && (
                                                                <Badge
                                                                    variant="outline"
                                                                    style={{ fontSize: 8, padding: "1px 5px", color: T.text.secondary }}
                                                                >
                                                                    {debt.apr}% APR
                                                                </Badge>
                                                            )}
                                                            {debt.minPayment > 0 && (
                                                                <Badge
                                                                    variant="outline"
                                                                    style={{ fontSize: 8, padding: "1px 5px", color: T.text.dim }}
                                                                >
                                                                    Min {formatPortfolioMoney(debt.minPayment, privacyMode)}
                                                                </Badge>
                                                            )}
                                                            {linkedAsset && (
                                                                <Badge
                                                                    variant="outline"
                                                                    style={{ ...linkedBadgeStyle, color: T.accent.emerald, borderColor: `${T.accent.emerald}40` }}
                                                                >
                                                                    <Link2 size={7} /> {linkedAsset.name}
                                                                </Badge>
                                                            )}
                                                            <span style={inclusionChipStyle(debtHeaderAccent, isExcluded)}>
                                                                {isExcluded ? "Excluded" : "Counted"}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.preventDefault();
                                                                    e.stopPropagation();
                                                                    setDebtExcluded(debt, i, !isExcluded);
                                                                }}
                                                                title="Controls whether this debt is included in the Portfolio Snapshot liability total. The value still shows here."
                                                                style={inclusionButtonStyle(debtHeaderAccent, isExcluded)}
                                                            >
                                                                {isExcluded ? "Include" : "Exclude"}
                                                            </button>
                                                            {equity !== null && (
                                                                <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 9, fontWeight: 700, color: equity >= 0 ? T.status.green : T.status.red, fontFamily: T.font.mono }}>
                                                                    {equity >= 0
                                                                        ? <TrendingUp size={9} color={T.status.green} />
                                                                        : <TrendingDown size={9} color={T.status.red} />
                                                                    }
                                                                    {equity >= 0 ? "+" : ""}{formatPortfolioMoney(equity, privacyMode)} equity
                                                                </span>
                                                            )}
                                                        </div>
                                                        {isCollectionDebt && (debt.collectionAgency || debt.originalCreditor) && (
                                                            <div data-vault-row-meta="true" style={rowMetaLineStyle}>
                                                                {debt.collectionAgency ? `Collector: ${debt.collectionAgency}` : ""}
                                                                {debt.collectionAgency && debt.originalCreditor ? " · " : ""}
                                                                {debt.originalCreditor ? `Original: ${debt.originalCreditor}` : ""}
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                                return (
                                                    <div
                                                        key={debt.id || i}
                                                        data-financial-row="true"
                                                        data-variant="vault-debt"
                                                        style={{ ...vaultLeafRowStyle(i >= nonCardDebts.length - 1), paddingTop: 4, paddingBottom: 5, minWidth: 0 }}
                                                    >
                                                        {debtTitle}
                                                    </div>
                                                );
                                            }
                                            return (
                                            <div
                                                key={debt.id || i}
                                                style={{ borderBottom: i >= nonCardDebts.length - 1 ? "none" : `1px solid ${T.border.subtle}` }}
                                            >
                                                <div style={vaultLeafEditorStyle()}>
                                                    {editingDebt === i ? (
                                                        <ManualEntryDialog
                                                            open
                                                            onClose={() => setEditingDebt(null)}
                                                            eyebrow="Debt account"
                                                            title={`Edit ${editDebtForm.name || "debt account"}`}
                                                            description={debt._plaidAccountId ? "Linked terms stay current where available. Add the planning details your lender does not provide." : "Accurate balance, rate, and payment details make payoff guidance meaningfully better."}
                                                            accent={debtHeaderAccent}
                                                        >
                                                        <ManualEntrySurface compact style={manualEntryDialogSurfaceStyle}>
                                                            <ManualEntrySection label="Debt identity" description="Name the account the way you think about it." accent={debtHeaderAccent}>
                                                                <div style={{ display: "grid", gap: 12, padding: 14 }}>
                                                                    <ManualFieldGrid>
                                                                        <ManualField label="Debt name"><input value={editDebtForm.name} onChange={e => setEditDebtForm(p => ({ ...p, name: e.target.value }))} placeholder="Auto loan" aria-label="Debt name" style={manualEntryInputStyle} /></ManualField>
                                                                        <ManualField label="Debt type">
                                                                            <select value={editDebtForm.type} onChange={e => setEditDebtForm(p => ({ ...p, type: e.target.value }))} aria-label="Debt type" style={manualEntryInputStyle}>
                                                                                {DEBT_TYPE_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                                                                            </select>
                                                                        </ManualField>
                                                                    </ManualFieldGrid>
                                                                    {isCollectionsDebtType(editDebtForm.type) && (
                                                                        <ManualFieldGrid>
                                                                            <ManualField label="Original creditor"><input value={editDebtForm.originalCreditor} onChange={e => setEditDebtForm(p => ({ ...p, originalCreditor: e.target.value }))} placeholder="Original creditor" aria-label="Original creditor" style={manualEntryInputStyle} /></ManualField>
                                                                            <ManualField label="Collection agency"><input value={editDebtForm.collectionAgency} onChange={e => setEditDebtForm(p => ({ ...p, collectionAgency: e.target.value }))} placeholder="Collection agency" aria-label="Collection agency" style={manualEntryInputStyle} /></ManualField>
                                                                            <ManualField label="Collection status">
                                                                                <select value={editDebtForm.collectionStatus} onChange={e => setEditDebtForm(p => ({ ...p, collectionStatus: e.target.value }))} aria-label="Collection status" style={manualEntryInputStyle}>
                                                                                    {COLLECTION_STATUS_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                                                                                </select>
                                                                            </ManualField>
                                                                        </ManualFieldGrid>
                                                                    )}
                                                                </div>
                                                            </ManualEntrySection>
                                                            <ManualEntrySection label="Balance & terms" description="Synced values are intentionally read-only." accent={debtHeaderAccent}>
                                                                <div style={{ display: "grid", gap: 12, padding: 14 }}>
                                                                    <ManualFieldGrid minWidth={125}>
                                                                        <ManualField label="Balance" hint={debt._plaidAccountId ? "Synced" : undefined}>
                                                                            <ManualAffixField prefix="$"><input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editDebtForm.balance} onChange={e => setEditDebtForm(p => ({ ...p, balance: e.target.value }))} placeholder="0.00" readOnly={Boolean(debt._plaidAccountId)} title={debt._plaidAccountId ? "Balance syncs automatically from your linked account" : undefined} style={{ ...manualEntryMonoInputStyle, paddingLeft: 32, opacity: debt._plaidAccountId ? 0.72 : 1 }} /></ManualAffixField>
                                                                        </ManualField>
                                                                        <ManualField label="APR" hint={debt._plaidLiability?.apr != null ? "Synced" : undefined}>
                                                                            <ManualAffixField suffix="%"><input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editDebtForm.apr} onChange={e => setEditDebtForm(p => ({ ...p, apr: e.target.value }))} placeholder="6.5" readOnly={debt._plaidLiability?.apr != null} title={debt._plaidLiability?.apr != null ? "APR syncs automatically from your linked loan" : undefined} style={{ ...manualEntryMonoInputStyle, paddingRight: 34, opacity: debt._plaidLiability?.apr != null ? 0.72 : 1 }} /></ManualAffixField>
                                                                        </ManualField>
                                                                        <ManualField label="Minimum payment" hint={debt._plaidLiability?.minimumPayment != null ? "Synced" : undefined}>
                                                                            <ManualAffixField prefix="$"><input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editDebtForm.minPayment} onChange={e => setEditDebtForm(p => ({ ...p, minPayment: e.target.value }))} placeholder="0.00" readOnly={debt._plaidLiability?.minimumPayment != null} title={debt._plaidLiability?.minimumPayment != null ? "Minimum payment syncs automatically from your linked loan" : undefined} style={{ ...manualEntryMonoInputStyle, paddingLeft: 32, opacity: debt._plaidLiability?.minimumPayment != null ? 0.72 : 1 }} /></ManualAffixField>
                                                                        </ManualField>
                                                                    </ManualFieldGrid>
                                                                    {debt._plaidAccountId && <ManagedValueNotice>Available lender values refresh with Plaid. Your manual details remain yours.</ManagedValueNotice>}
                                                                    {otherAssets.length > 0 && (
                                                                        <ManualField label="Related asset" hint="Optional equity pairing">
                                                                            <select value={editDebtForm.linkedAssetId || ""} onChange={e => setEditDebtForm(p => ({ ...p, linkedAssetId: e.target.value }))} aria-label="Link to asset" style={{ ...manualEntryInputStyle, borderColor: editDebtForm.linkedAssetId ? `${T.accent.emerald}66` : T.border.default }}>
                                                                                <option value="">No linked asset</option>
                                                                                {otherAssets.map(a => <option key={a.id || a.name} value={a.id || a.name}>{a.name} ({formatPortfolioMoney(a.value || 0, privacyMode)})</option>)}
                                                                            </select>
                                                                        </ManualField>
                                                                    )}
                                                                </div>
                                                            </ManualEntrySection>
                                                            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", gap: 8 }}>
                                                                <button type="button" onClick={() => saveEditDebt(i)} style={{ ...manualEntryPrimaryActionStyle(debtHeaderAccent), minWidth: 0 }}><Check size={14} /> Save debt</button>
                                                                <button type="button" onClick={() => setEditingDebt(null)} style={manualEntrySecondaryActionStyle}>Cancel</button>
                                                                <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (window.confirm(`Delete "${editDebtForm.name}"?`)) removeDebt(i); }} style={{ ...manualEntrySecondaryActionStyle, color: T.status.red, borderColor: `${T.status.red}32` }}>Delete</button>
                                                            </div>
                                                        </ManualEntrySurface>
                                                        </ManualEntryDialog>
                                                    ) : null}
                                                </div>
                                            </div>
                                    );
                                    })}
                                </div>
                            )}
                        </>
                    </AnimatedCollapse>
                </div>
            )}
        </>
    );
}
