  import type { Dispatch,SetStateAction } from "react";
  import { useEffect,useMemo,useState } from "react";
  import type { BankAccount } from "../../types/index.js";
  import AnimatedCollapse from "../components/AnimatedCollapse.js";
  import BrandMark from "../components/BrandMark.js";
  import FinancialRow from "../components/FinancialRow.js";
  import { resolveIssuerPalette,T } from "../constants.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { Check,ChevronDown,Edit3,Landmark,Vault } from "../icons";
  import { detachStoredPlaidAccount } from "../plaid/accountLifecycle.js";
  import { getConnections } from "../plaid/connectionState.js";
  import { formatPlaidSyncDateShort } from "../usePlaidSync.js";
  import { getVaultSyncTone } from "./plaidStatus.js";
  import { usePrivacyMode } from "../privacyDisplay.js";
  import { SECTION_TONES } from "../sectionFrame.js";
  import { formatPortfolioMoney } from "./display.js";
  import ManualEntryDialog from "./ManualEntryDialog.js";
  import type { PortfolioCollapsedSections } from "./types.js";
  import { CategoryRow } from "./CategoryRow.js";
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
    vaultEntityIconStyle,
    vaultInstitutionBannerStyle,
    vaultInstitutionGroupStyle,
    vaultLeafEditorStyle,
    vaultLeafRowStyle,
    vaultSectionFrameStyle,
    vaultTitleMetaTokenStyle,
  } from "./vaultHeaderStyles.js";

interface EditBankForm {
    bank: string;
    accountType: string;
    name: string;
    balance: string;
    apy: string;
    notes: string;
}

interface BankAccountsSectionProps {
    collapsedSections?: PortfolioCollapsedSections;
    setCollapsedSections?: Dispatch<SetStateAction<PortfolioCollapsedSections>>;
    plannedBankBalances?: Record<string, {
        projectedBalance?: number | null;
        remainingAmount?: number | null;
        moveCount?: number;
    }>;
}

interface PlaidConnectionLike {
    id?: string;
    _needsReconnect?: boolean;
}

const optionalNumber = (value: string) => {
    if (value === "") return null;
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
};

export default function BankAccountsSection({
    collapsedSections: propCollapsed,
    setCollapsedSections: propSetCollapsed,
    plannedBankBalances = {},
}: BankAccountsSectionProps) {
    const { bankAccounts, setBankAccounts } = usePortfolio();
    const privacyMode = usePrivacyMode();

    const [internalCollapsed, internalSetCollapsed] = useState<PortfolioCollapsedSections>({});
    const collapsedSections = propCollapsed || internalCollapsed;
    const setCollapsedSections = propSetCollapsed || internalSetCollapsed;
    const [editingBank, setEditingBank] = useState<string | null>(null);
    const [editBankForm, setEditBankForm] = useState<EditBankForm>({ bank: "", accountType: "", name: "", balance: "", apy: "", notes: "" });
    const [reconnectConnectionIds, setReconnectConnectionIds] = useState<Set<string>>(new Set());
    const [collapsedInstitutionGroups, setCollapsedInstitutionGroups] = useState<Record<string, boolean>>({});

    useEffect(() => {
        let active = true;
        getConnections()
            .then((connections = []) => {
                if (!active) return;
                const nextReconnectIds = new Set(
                    connections
                        .map(connection => connection as PlaidConnectionLike | undefined)
                        .filter(connection => connection?._needsReconnect)
                        .map(connection => connection?.id)
                        .filter(Boolean)
                );
                setReconnectConnectionIds(new Set<string>(Array.from(nextReconnectIds) as string[]));
            })
            .catch(() => { });
        return () => {
            active = false;
        };
    }, [bankAccounts]);

    const removeBankAccount = async (id: string) => {
        const account = bankAccounts.find(a => a.id === id);
        if (account?._plaidAccountId) {
            if (!window.confirm(
                `"${account.name}" is linked to Plaid. Deleting it will stop tracking this account locally and remove its transactions from the local ledger.\n\nTo fully disconnect the bank, go to Settings → Plaid.\n\nDelete anyway?`
            )) return;
            await detachStoredPlaidAccount({
                connectionId: account._plaidConnectionId,
                plaidAccountId: account._plaidAccountId,
                institutionName: account.bank,
                type: "depository",
                subtype: account.accountType,
                name: account.name,
                officialName: account.name,
            }).catch(() => false);
        } else if (!window.confirm(`Delete "${account?.name || "this account"}"?`)) {
            return;
        }
        setBankAccounts(bankAccounts.filter(a => a.id !== id));
    };

    const startEditBank = (acct: BankAccount) => {
        const needsReconnect = !!(acct._plaidConnectionId && reconnectConnectionIds.has(acct._plaidConnectionId));
        const usesManualFallback = !!acct._plaidManualFallback || needsReconnect;
        const hasLivePlaidBalance = !!acct._plaidAccountId && !usesManualFallback && acct._plaidBalance != null;
        setEditingBank(acct.id);
        setEditBankForm({
            bank: acct.bank,
            accountType: acct.accountType,
            name: acct.name,
            balance: String(hasLivePlaidBalance ? (acct._plaidBalance ?? "") : (acct.balance ?? "")),
            apy: acct.apy != null ? String(acct.apy) : "",
            notes: acct.notes || "",
        });
    };

    const saveEditBank = (id: string) => {
        setBankAccounts(
            bankAccounts.map(a =>
                a.id === id
                    ? (() => {
                        const nextAccountType = editBankForm.accountType || a.accountType;
                        return {
                        ...a,
                        bank: editBankForm.bank || a.bank,
                        accountType: nextAccountType,
                        name: (editBankForm.name || "").trim() || a.name,
                        // Lock the name against Plaid auto-naming once the user edits it.
                        ...((editBankForm.name || "").trim() ? { _nameUserSet: true } : {}),
                        balance: editBankForm.balance === "" ? null : optionalNumber(editBankForm.balance) ?? 0,
                        apy: optionalNumber(editBankForm.apy),
                        notes: editBankForm.notes,
                        ...(a._plaidAccountId
                            ? { _plaidAccountTypeOverride: nextAccountType }
                            : a._plaidAccountTypeOverride
                                ? { _plaidAccountTypeOverride: a._plaidAccountTypeOverride }
                                : {}),
                    };
                    })()
                    : a
            )
        );
        setEditingBank(null);
    };

    const getAccountDisplayName = (acct: BankAccount) => {
        const bank = String(acct.bank || "").trim();
        const name = String(acct.name || "").trim();
        if (!bank || !name) return name || bank || "Account";
        if (name.toLowerCase().startsWith(bank.toLowerCase())) {
            const stripped = name.slice(bank.length).replace(/^[\s\-·]+/, "").trim();
            return stripped || name;
        }
        return name;
    };

    const checkingAccounts = useMemo(() =>
        bankAccounts
            .filter(a => a.accountType === "checking")
            .sort((a, b) => {
                const instCmp = (a.bank || "").localeCompare(b.bank || "");
                return instCmp !== 0 ? instCmp : (a.name || "").localeCompare(b.name || "");
            }),
    [bankAccounts]);

    const savingsAccounts = useMemo(() =>
        bankAccounts
            .filter(a => a.accountType === "savings")
            .sort((a, b) => {
                const instCmp = (a.bank || "").localeCompare(b.bank || "");
                return instCmp !== 0 ? instCmp : (a.name || "").localeCompare(b.name || "");
            }),
    [bankAccounts]);

    const getVisibleBalance = (acct: BankAccount) => {
        const needsReconnect = !!(acct._plaidConnectionId && reconnectConnectionIds.has(acct._plaidConnectionId));
        const usesManualFallback = !!acct._plaidManualFallback || needsReconnect;
        return !usesManualFallback && acct._plaidBalance != null ? acct._plaidBalance : Number(acct.balance || 0);
    };

    const checkingTotal = useMemo(
        () => checkingAccounts.reduce((sum, acct) => sum + getVisibleBalance(acct), 0),
        [checkingAccounts, reconnectConnectionIds]
    );

    const savingsTotal = useMemo(
        () => savingsAccounts.reduce((sum, acct) => sum + getVisibleBalance(acct), 0),
        [savingsAccounts, reconnectConnectionIds]
    );
    const assetHeaderAccent = SECTION_TONES.cash;

    const buildInstitutionGroups = (accounts: BankAccount[], sectionKey: string) => {
        const groups = new Map<string, { key: string; institution: string; accounts: BankAccount[]; total: number }>();
        accounts.forEach((account) => {
            const institution = String(account.bank || "Other institution").trim() || "Other institution";
            const normalized = institution.toLowerCase();
            const key = `${sectionKey}:${normalized}`;
            const existing = groups.get(key) || { key, institution, accounts: [], total: 0 };
            existing.accounts.push(account);
            existing.total += getVisibleBalance(account);
            groups.set(key, existing);
        });
        return Array.from(groups.values())
            .map((group) => ({
                ...group,
                accounts: [...group.accounts].sort((left, right) => getAccountDisplayName(left).localeCompare(getAccountDisplayName(right))),
            }))
            .sort((left, right) => left.institution.localeCompare(right.institution));
    };

    const checkingGroups = useMemo(() => buildInstitutionGroups(checkingAccounts, "checking"), [checkingAccounts, reconnectConnectionIds]);
    const savingsGroups = useMemo(() => buildInstitutionGroups(savingsAccounts, "savings"), [savingsAccounts, reconnectConnectionIds]);

    useEffect(() => {
        const activeKeys = new Set([...checkingGroups, ...savingsGroups].map((group) => group.key));
        setCollapsedInstitutionGroups((previous) => {
            let changed = false;
            const next: Record<string, boolean> = {};
            activeKeys.forEach((key) => {
                next[key] = previous[key] ?? true;
                if (previous[key] == null) changed = true;
            });
            Object.keys(previous).forEach((key) => {
                if (!activeKeys.has(key)) changed = true;
            });
            return changed ? next : previous;
        });
    }, [checkingGroups, savingsGroups]);

    useEffect(() => {
        setCollapsedInstitutionGroups((previous) => {
            let changed = false;
            const next = { ...previous };
            checkingGroups.forEach((group) => {
                if (!next[group.key]) {
                    next[group.key] = true;
                    changed = true;
                }
            });
            return changed ? next : previous;
        });
    }, [checkingGroups, collapsedSections.bankAccounts]);

    useEffect(() => {
        setCollapsedInstitutionGroups((previous) => {
            let changed = false;
            const next = { ...previous };
            savingsGroups.forEach((group) => {
                if (!next[group.key]) {
                    next[group.key] = true;
                    changed = true;
                }
            });
            return changed ? next : previous;
        });
    }, [savingsGroups, collapsedSections.savingsAccounts]);

    if (bankAccounts.length === 0) return null;

    const renderAccountRow = (acct: BankAccount, i: number, total: number, sectionColor: string) => {
        const needsReconnect = !!(acct._plaidConnectionId && reconnectConnectionIds.has(acct._plaidConnectionId));
        const usesManualFallback = !!acct._plaidManualFallback || needsReconnect;
        const hasLivePlaidBalance = !!acct._plaidAccountId && !usesManualFallback && acct._plaidBalance != null;
        const liveBalance = !usesManualFallback && acct._plaidBalance != null ? acct._plaidBalance : Number(acct.balance || 0);
        const plaidLastSync = (acct as BankAccount & { _plaidLastSync?: string | number | null })._plaidLastSync;
        const plaidSyncDate = formatPlaidSyncDateShort(plaidLastSync);
        const syncIsStale = !!acct._plaidAccountId && !usesManualFallback && getVaultSyncTone(plaidLastSync) === "stale";
        const plannedState = plannedBankBalances[acct.id];
        const metaChips = [
            needsReconnect ? { label: "Reconnect required", tone: "warning" } : null,
            usesManualFallback ? { label: "Manual", tone: "muted" } : null,
        ].filter(Boolean) as Array<{ label: string; tone: "warning" | "muted" | "good" | "info" }>;
        const isHighBalance = liveBalance > 0;
        const accountTypeMeta = acct.accountType === "checking" ? "Checking" : "Savings";
        const titleMetaTokens = [
            accountTypeMeta,
            acct.apy && acct.apy > 0 ? `${acct.apy}% APY` : null,
            acct._plaidAccountId && !usesManualFallback ? (plaidSyncDate ? `Sync ${plaidSyncDate}` : "Synced") : null,
            plannedState?.remainingAmount ? `Planned ${formatPortfolioMoney(plannedState.projectedBalance || 0, privacyMode)}` : null,
        ].filter(Boolean) as string[];
        if (editingBank !== acct.id) {
            const accountTitle = (
                <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
                    <div
                        style={{
                            fontSize: 12.25,
                            fontWeight: 750,
                            color: isHighBalance ? T.text.primary : T.text.secondary,
                            letterSpacing: "-0.01em",
                            lineHeight: 1.12,
                            overflowWrap: "anywhere",
                        }}
                    >
                        {getAccountDisplayName(acct)}
                    </div>
                    {titleMetaTokens.length || metaChips.length || (acct.notes && !acct._plaidAccountId) ? (
                        <div
                            data-bank-account-title-meta="true"
                            style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 0,
                                flexWrap: "nowrap",
                                minWidth: 0,
                                maxWidth: "100%",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                fontFamily: T.font.mono,
                                fontSize: 8,
                                lineHeight: 1.08,
                            }}
                        >
                            {titleMetaTokens.map((token, index) => (
                                <span
                                    key={`${acct.id}-title-${token}`}
                                    style={vaultTitleMetaTokenStyle(token, index, syncIsStale)}
                                >
                                    {index > 0 ? "· " : ""}
                                    {token}
                                </span>
                            ))}
                            {metaChips.map((chip) => (
                                <span
                                    key={`${acct.id}-${chip.label}`}
                                    style={{
                                        padding: "1px 6px",
                                        borderRadius: 999,
                                        fontSize: 8,
                                        fontWeight: 800,
                                        fontFamily: T.font.mono,
                                        letterSpacing: "0.02em",
                                        border: chip.tone === "warning" ? `1px solid ${T.status.amber}28` : chip.tone === "good" ? `1px solid ${T.accent.emerald}24` : chip.tone === "info" ? `1px solid ${sectionColor}26` : `1px solid ${T.border.subtle}`,
                                        background: chip.tone === "warning" ? `${T.status.amber}12` : chip.tone === "good" ? `${T.accent.emerald}12` : chip.tone === "info" ? `${sectionColor}12` : T.bg.surface,
                                        color: chip.tone === "warning" ? T.status.amber : chip.tone === "good" ? T.accent.emerald : chip.tone === "info" ? sectionColor : T.text.dim,
                                    }}
                                >
                                    {chip.label}
                                </span>
                            ))}
                            {acct.notes && !acct._plaidAccountId && (
                                <span style={{ fontSize: 9, color: T.text.muted, fontFamily: T.font.mono, opacity: 0.8, overflowWrap: "anywhere" }}>
                                    {acct.notes}
                                </span>
                            )}
                        </div>
                    ) : null}
                </div>
            );
            const accountValue = (
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                    <div style={{ textAlign: "right", minWidth: 96 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 850, color: !usesManualFallback && acct._plaidBalance != null ? sectionColor : isHighBalance ? T.text.primary : T.text.muted, fontFamily: T.font.mono, letterSpacing: "-0.01em", lineHeight: 1.08 }}>
                            {formatPortfolioMoney(liveBalance, privacyMode)}
                        </div>
                    </div>
                    <button type="button" onClick={() => startEditBank(acct)} style={{ width: 28, minWidth: 28, maxWidth: 28, height: 28, minHeight: 28, maxHeight: 28, aspectRatio: "1 / 1", padding: 0, boxSizing: "border-box", borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: "transparent", color: T.text.muted, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 0, flexShrink: 0 }} className="hover-btn"><Edit3 size={11} /></button>
                </div>
            );

            return (
                <FinancialRow
                    key={acct.id}
                    variant="flat"
                    density="compact"
                    title={accountTitle}
                    value={accountValue}
                    style={{
                        ...vaultLeafRowStyle(i === total - 1),
                    }}
                    gridStyle={{
                        gridTemplateColumns: "minmax(0, 1fr) auto",
                        columnGap: 8,
                        rowGap: 2,
                        alignItems: "center",
                    }}
                />
            );
        }

        return (
            <div
                key={acct.id}
                style={{
                    borderBottom: i === total - 1 ? "none" : `1px solid ${T.border.subtle}40`,
                    position: "relative",
                }}
            >
                <div
                    style={vaultLeafEditorStyle()}
                >
                <ManualEntryDialog
                    open
                    onClose={() => setEditingBank(null)}
                    eyebrow="Cash account"
                    title={`Edit ${acct.name || "cash account"}`}
                    description={acct._plaidAccountId
                        ? "Linked balances stay current. You can personalize the account and add planning details here."
                        : "A clear name, balance, and yield are enough to keep your cash picture useful."}
                    accent={sectionColor}
                >
                <ManualEntrySurface compact style={manualEntryDialogSurfaceStyle}>
                    <ManualEntrySection label="Account identity" description="Use the name you expect to see when making a money decision." accent={sectionColor}>
                        <div style={{ display: "grid", gap: 12, padding: 14 }}>
                            <ManualFieldGrid>
                                <ManualField label="Institution">
                                    <input
                                        value={editBankForm.bank}
                                        onChange={e => setEditBankForm(p => ({ ...p, bank: e.target.value }))}
                                        placeholder="Chase"
                                        aria-label="Institution name"
                                        style={manualEntryInputStyle}
                                    />
                                </ManualField>
                                <ManualField label="Account name" hint="Make it familiar">
                                    <input
                                        value={editBankForm.name}
                                        onChange={e => setEditBankForm(p => ({ ...p, name: e.target.value }))}
                                        placeholder="Everyday checking"
                                        aria-label="Account name"
                                        style={manualEntryInputStyle}
                                    />
                                </ManualField>
                            </ManualFieldGrid>
                            <ManualField label="Account type">
                                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                    {(["checking", "savings"] as const).map((accountType) => {
                                        const selected = editBankForm.accountType === accountType;
                                        const label = accountType === "checking" ? "Checking" : "Savings";
                                        return (
                                            <button
                                                key={accountType}
                                                type="button"
                                                aria-pressed={selected}
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setEditBankForm(p => ({ ...p, accountType }));
                                                }}
                                                style={{
                                                    minHeight: 46,
                                                    borderRadius: 14,
                                                    border: `1px solid ${selected ? `${sectionColor}55` : T.border.default}`,
                                                    background: selected ? `linear-gradient(180deg, ${sectionColor}1C, ${sectionColor}0D)` : T.bg.surface,
                                                    color: selected ? sectionColor : T.text.secondary,
                                                    fontSize: 11,
                                                    fontWeight: 850,
                                                    cursor: "pointer",
                                                }}
                                            >
                                                {label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </ManualField>
                            {acct._plaidAccountId && editBankForm.accountType !== acct.accountType && (
                                <ManagedValueNotice accent={sectionColor}>
                                    This saves a category override, so future Plaid syncs keep the account under {editBankForm.accountType === "savings" ? "Savings" : "Checking"}.
                                </ManagedValueNotice>
                            )}
                        </div>
                    </ManualEntrySection>

                    <ManualEntrySection label="Balance & planning" description="These details power cash totals and interest estimates." accent={sectionColor}>
                        <div style={{ display: "grid", gap: 12, padding: 14 }}>
                            {!hasLivePlaidBalance ? (
                                <ManualField label="Current balance">
                                    <ManualAffixField prefix="$">
                                        <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editBankForm.balance} onChange={e => setEditBankForm(p => ({ ...p, balance: e.target.value }))} placeholder="0.00" aria-label="Current account balance" style={{ ...manualEntryMonoInputStyle, paddingLeft: 32 }} />
                                    </ManualAffixField>
                                </ManualField>
                            ) : (
                                <ManagedValueNotice>
                                    Current balance is managed by Plaid and stays read-only while this connection is healthy.
                                </ManagedValueNotice>
                            )}
                            <ManualFieldGrid>
                                <ManualField label="APY" hint="Optional">
                                    <ManualAffixField suffix="%">
                                        <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editBankForm.apy} onChange={e => setEditBankForm(p => ({ ...p, apy: e.target.value }))} placeholder="4.25" aria-label="APY percentage" style={{ ...manualEntryMonoInputStyle, paddingRight: 34 }} />
                                    </ManualAffixField>
                                </ManualField>
                                <ManualField label="Notes" hint="Optional and private">
                                    <input value={editBankForm.notes} onChange={e => setEditBankForm(p => ({ ...p, notes: e.target.value }))} placeholder="Emergency fund" aria-label="Account notes" style={manualEntryInputStyle} />
                                </ManualField>
                            </ManualFieldGrid>
                        </div>
                    </ManualEntrySection>

                    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", gap: 8 }}>
                        <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); saveEditBank(acct.id); }} style={{ ...manualEntryPrimaryActionStyle(sectionColor), minWidth: 0 }}><Check size={14} /> Save account</button>
                        <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setEditingBank(null); }} style={manualEntrySecondaryActionStyle}>Cancel</button>
                        <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); void removeBankAccount(acct.id); }} style={{ ...manualEntrySecondaryActionStyle, color: T.status.red, borderColor: `${T.status.red}32` }}>Delete</button>
                    </div>
                </ManualEntrySurface>
                </ManualEntryDialog>
                </div>
            </div>
        );
    };

    const renderSectionHeader = (
        title: string,
        count: string,
        balance: string,
        balanceTone: string,
        expanded: boolean,
        onToggle: () => void,
    ) => (
        <CategoryRow
            title={title}
            icon={title === "Checking" ? <Landmark size={14} color={assetHeaderAccent} /> : <Vault size={14} color={assetHeaderAccent} />}
            color={assetHeaderAccent}
            count={count}
            balance={balance}
            balanceTone={balanceTone}
            expanded={expanded}
            onToggle={onToggle}
        />
    );

    const renderInstitutionGroup = (
        group: { key: string; institution: string; accounts: BankAccount[]; total: number },
        sectionColor: string,
    ) => {
        const groupCollapsed = collapsedInstitutionGroups[group.key] ?? true;
        // Brand-coordinate the container rail/border with the institution;
        // unknown institutions keep the app accent so the treatment stays uniform.
        const groupAccent = resolveIssuerPalette(group.institution)?.accent || T.accent.primary;
        return (
            <div key={group.key} style={vaultInstitutionGroupStyle(groupAccent)}>
                <button
                    type="button"
                    onClick={() => setCollapsedInstitutionGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                    style={vaultInstitutionBannerStyle(groupAccent, { expanded: !groupCollapsed })}
                >
                    <BrandMark
                        identifier={group.institution}
                        kind="institution"
                        size="sm"
                        fallback={group.institution}
                        style={vaultEntityIconStyle(sectionColor)}
                    />
                    <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
                        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, lineHeight: 1.1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {group.institution}
                        </div>
                        <div style={{ fontSize: 9, fontFamily: T.font.mono, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                            {group.accounts.length} {group.accounts.length === 1 ? "account" : "accounts"}
                        </div>
                    </div>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                        <span style={{ fontFamily: T.font.mono, fontSize: 12, fontWeight: 850, color: sectionColor, whiteSpace: "nowrap" }}>
                            {formatPortfolioMoney(group.total, privacyMode)}
                        </span>
                        <ChevronDown size={16} color={sectionColor || T.text.secondary} className="chevron-animated" data-open={String(!groupCollapsed)} />
                    </div>
                </button>
                <AnimatedCollapse collapsed={groupCollapsed}>
                    {group.accounts.map((acct, i) => renderAccountRow(acct, i, group.accounts.length, sectionColor))}
                </AnimatedCollapse>
            </div>
        );
    };

    const checkingSection =
        checkingAccounts.length > 0 ? (
        <div style={vaultSectionFrameStyle(assetHeaderAccent)}>
                {renderSectionHeader(
                    "Checking",
                    `${checkingAccounts.length} ${checkingAccounts.length === 1 ? "account" : "accounts"}`,
                    formatPortfolioMoney(checkingTotal, privacyMode),
                    assetHeaderAccent,
                    !collapsedSections.bankAccounts,
                    () => setCollapsedSections(p => ({ ...p, bankAccounts: !p.bankAccounts })),
                )}

                <AnimatedCollapse collapsed={Boolean(collapsedSections.bankAccounts)} className="stagger-container">
                    {checkingGroups.map((group) => renderInstitutionGroup(group, assetHeaderAccent))}
                </AnimatedCollapse>
        </div>
        ) : null;

    const savingsSection =
        savingsAccounts.length > 0 ? (
        <div style={vaultSectionFrameStyle(assetHeaderAccent)}>
                {renderSectionHeader(
                    "Savings",
                    `${savingsAccounts.length} ${savingsAccounts.length === 1 ? "account" : "accounts"}`,
                    formatPortfolioMoney(savingsTotal, privacyMode),
                    assetHeaderAccent,
                    !collapsedSections.savingsAccounts,
                    () => setCollapsedSections(p => ({ ...p, savingsAccounts: !p.savingsAccounts })),
                )}

                <AnimatedCollapse collapsed={Boolean(collapsedSections.savingsAccounts)} className="stagger-container">
                    {savingsGroups.map((group) => renderInstitutionGroup(group, assetHeaderAccent))}
                </AnimatedCollapse>
        </div>
        ) : null;

    return (
        <>
            {checkingSection}
            {savingsSection}
        </>
    );
}
