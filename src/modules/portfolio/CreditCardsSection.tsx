  import type { Dispatch,SetStateAction } from "react";
  import { lazy,Suspense,useEffect,useMemo,useState } from "react";
  import type { Card as CardRecord } from "../../types/index.js";
  import { getCardArt } from "../cardArt/index.js";
  import {
    normalizeCardAnnualFeeProvenance,
    setUserConfirmedAnnualFee,
  } from "../cardAnnualFeeProvenance.js";
  import AnimatedCollapse from "../components/AnimatedCollapse.js";
  import BrandMark from "../components/BrandMark.js";
  import FinancialRow from "../components/FinancialRow.js";
  import SearchableSelect from "../SearchableSelect.js";
  import { INSTITUTIONS,resolveIssuerPalette,T } from "../constants.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import DatePickerField from "../DatePickerField.js";
  import { haptic } from "../haptics.js";
  import { ArrowLeft,ArrowRight,Check,ChevronDown,CreditCard,Edit3 } from "../icons";
  import { getCardProductDisplayName } from "../cards.js";
  import { getIssuerCards,getPinnedForIssuer } from "../issuerCards.js";
  import { withManualCardBalanceEvidence } from "../manualCardBalanceEvidence.js";
  import { parseManualFinancialInput } from "../manualFinancialInput.js";
  import { detachStoredPlaidAccount } from "../plaid/accountLifecycle.js";
  import { getConnections } from "../plaid/connectionState.js";
  import RewardCategoryPreferenceEditor, { IssuerBoostTierPicker } from "../rewards/RewardCategoryPreferenceEditor.js";
  import { formatPlaidSyncDateShort } from "../usePlaidSync.js";
  import { getVaultSyncTone } from "./plaidStatus.js";
  import { usePrivacyMode } from "../privacyDisplay.js";
  import { getVisibleCardBalance } from "./cardBalances.js";
  import { formatPortfolioMoney } from "./display.js";
  import CardArtThumbnail from "./CardArtThumbnail.js";
  import ManualEntryDialog from "./ManualEntryDialog.js";
  import {
    ManagedValueNotice,
    ManualAffixField,
    ManualEntrySection,
    ManualEntrySteps,
    ManualEntrySurface,
    ManualField,
    ManualFieldGrid,
    manualEntryInputStyle,
    manualEntryDialogSurfaceStyle,
    manualEntryMonoInputStyle,
    manualEntryPrimaryActionStyle,
    manualEntrySecondaryActionStyle,
  } from "./manualEntry.js";
  import type { PortfolioCollapsedSections } from "./types.js";
  import { CategoryRow } from "./CategoryRow.js";
  import {
    vaultBalanceTone,
    vaultCreditHeaderAccent,
    vaultEntityIconStyle,
    vaultInstitutionBannerStyle,
    vaultInstitutionGroupStyle,
    vaultLeafEditorStyle,
    vaultTitleMetaTokenStyle,
    vaultLeafRowStyle,
    vaultSectionFrameStyle,
  } from "./vaultHeaderStyles.js";

const RewardRateOverrideEditor = lazy(() => import("../rewards/RewardRateOverrideEditor.js"));

type RewardRateOverrides = Record<string, number>;

function readRewardRateOverrides(value: unknown): RewardRateOverrides {
    return value && typeof value === "object" && !Array.isArray(value) ? value as RewardRateOverrides : {};
}

interface EditCardForm {
    institution: string;
    name: string;
    balance: string;
    limit: string;
    annualFee: string;
    annualFeeDue: string;
    annualFeeWaived: boolean;
    ownedSince: string;
    isCancelled: boolean;
    notes: string;
    apr: string;
    nickname: string;
    hasPromoApr: boolean;
    promoAprAmount: string;
    promoAprExp: string;
    statementCloseDay: string;
    paymentDueDay: string;
    minPayment: string;
    selectedBonusCategories: string[];
    activeRotatingCategories: string[];
    activeHighestSpendCategories: string[];
    rewardRateOverrides: RewardRateOverrides;
}

interface CreditCardsSectionProps {
    collapsedSections?: PortfolioCollapsedSections;
    setCollapsedSections?: Dispatch<SetStateAction<PortfolioCollapsedSections>>;
    plannedCardBalances?: Record<string, {
        projectedBalance?: number | null;
        remainingAmount?: number | null;
        moveCount?: number;
    }>;
}

interface PlaidConnectionLike {
    id?: string;
    _needsReconnect?: boolean;
}
const compactInputStyle = manualEntryInputStyle;

const compactMonoInputStyle = {
    ...manualEntryMonoInputStyle,
};

function getCardLastFour(card: Pick<CardRecord, "last4" | "mask" | "notes">) {
    const explicitLast4 = String(card.last4 || "").replace(/\D/g, "").slice(-4);
    if (explicitLast4.length === 4) return explicitLast4;
    const maskLast4 = String(card.mask || "").replace(/\D/g, "").slice(-4);
    if (maskLast4.length === 4) return maskLast4;
    return String(card.notes || "").match(/···(\d{3,4})/)?.[1] || null;
}

const compactMiniInputStyle = {
    ...compactInputStyle,
    minHeight: 44,
    padding: "10px 12px",
    fontSize: 16,
};

const optionalNumber = (value: string) => {
    if (value === "") return null;
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
};

const optionalInteger = (value: string) => {
    if (value === "") return null;
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : null;
};

export default function CreditCardsSection({
    collapsedSections: propCollapsed,
    setCollapsedSections: propSetCollapsed,
    plannedCardBalances = {},
}: CreditCardsSectionProps) {
    const { cards, setCards, cardCatalog } = usePortfolio();
    const { financialConfig } = useSettings();
    const annualFeeCurrencyCode = String(financialConfig?.currencyCode || "USD").trim().toUpperCase() || "USD";
    const privacyMode = usePrivacyMode();

    const [internalCollapsed, internalSetCollapsed] = useState({ creditCards: false });
    const collapsedSections = propCollapsed || internalCollapsed;
    const setCollapsedSections = propSetCollapsed || internalSetCollapsed;
    const [editingCard, setEditingCard] = useState<string | null>(null);
    const [editStep, setEditStep] = useState(0);
    const [annualFeeTouched, setAnnualFeeTouched] = useState(false);
    const [reconnectConnectionIds, setReconnectConnectionIds] = useState<Set<string>>(new Set());
    const [collapsedIssuerGroups, setCollapsedIssuerGroups] = useState<Record<string, boolean>>({});
    const [editForm, setEditForm] = useState<EditCardForm>({
        institution: "",
        name: "",
        balance: "",
        limit: "",
            annualFee: "",
            annualFeeDue: "",
            annualFeeWaived: false,
            ownedSince: "",
            isCancelled: false,
            notes: "",
        apr: "",
        nickname: "",
        hasPromoApr: false,
        promoAprAmount: "",
        promoAprExp: "",
        statementCloseDay: "",
        paymentDueDay: "",
        minPayment: "",
        selectedBonusCategories: [],
        activeRotatingCategories: [],
        activeHighestSpendCategories: [],
        rewardRateOverrides: {},
    });

    const sortedCards = useMemo(() =>
        [...cards].sort((a, b) => {
            const instCmp = (a.institution || "").localeCompare(b.institution || "");
            return instCmp !== 0 ? instCmp : (a.name || "").localeCompare(b.name || "");
        }),
    [cards]);

    const getVisibleBalance = (card: CardRecord) => getVisibleCardBalance(card, reconnectConnectionIds);

    const creditCardBalanceTotal = useMemo(
        () => sortedCards.reduce((sum, card) => sum + getVisibleBalance(card), 0),
        [sortedCards, reconnectConnectionIds]
    );

    const issuerGroups = useMemo(() => {
        const groups = new Map<string, { key: string; issuer: string; cards: CardRecord[]; total: number }>();
        sortedCards.forEach((card) => {
            const issuer = String(card.institution || "Other issuer").trim() || "Other issuer";
            const key = issuer.toLowerCase();
            const existing = groups.get(key) || { key, issuer, cards: [], total: 0 };
            existing.cards.push(card);
            existing.total += getVisibleBalance(card);
            groups.set(key, existing);
        });
        return Array.from(groups.values())
            .map((group) => ({
                ...group,
                cards: [...group.cards].sort((left, right) => String(left.nickname || left.name || "").localeCompare(String(right.nickname || right.name || ""))),
            }))
            .sort((left, right) => left.issuer.localeCompare(right.issuer));
    }, [sortedCards, reconnectConnectionIds]);

    useEffect(() => {
        const activeKeys = new Set(issuerGroups.map((group) => group.key));
        setCollapsedIssuerGroups((previous) => {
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
    }, [issuerGroups]);

    useEffect(() => {
        setCollapsedIssuerGroups((previous) => {
            let changed = false;
            const next = { ...previous };
            issuerGroups.forEach((group) => {
                if (!next[group.key]) {
                    next[group.key] = true;
                    changed = true;
                }
            });
            return changed ? next : previous;
        });
    }, [issuerGroups, collapsedSections.creditCards]);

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
    }, [cards]);

    const startEdit = (card: CardRecord) => {
        const needsReconnect = !!(card._plaidConnectionId && reconnectConnectionIds.has(card._plaidConnectionId));
        const usesManualFallback = !!card._plaidManualFallback || needsReconnect;
        const visibleBalance = !usesManualFallback && card._plaidBalance != null
            ? card._plaidBalance
            : (card.balance != null ? Number(card.balance) : null);
        setEditingCard(card.id);
        setEditStep(0);
        setAnnualFeeTouched(false);
        setEditForm({
            institution: card.institution || "",
            name: card.name || "",
            balance: visibleBalance != null ? String(visibleBalance) : "",
            limit: card.limit != null ? String(card.limit) : "",
            annualFee: card.annualFee != null ? String(card.annualFee) : "",
            annualFeeDue: card.annualFeeDue || "",
            annualFeeWaived: !!card.annualFeeWaived,
            ownedSince: card.ownedSince || "",
            isCancelled: !!card.isCancelled,
            notes: card.notes || "",
            apr: card.apr != null ? String(card.apr) : "",
            nickname: card.nickname || "",
            hasPromoApr: !!card.hasPromoApr,
            promoAprAmount: card.promoAprAmount != null ? String(card.promoAprAmount) : "",
            promoAprExp: card.promoAprExp || "",
            statementCloseDay: card.statementCloseDay != null ? String(card.statementCloseDay) : "",
            paymentDueDay: card.paymentDueDay != null ? String(card.paymentDueDay) : "",
            minPayment: card.minPayment != null ? String(card.minPayment) : "",
            selectedBonusCategories: Array.isArray(card.selectedBonusCategories) ? card.selectedBonusCategories : [],
            activeRotatingCategories: Array.isArray(card.activeRotatingCategories) ? card.activeRotatingCategories : [],
            activeHighestSpendCategories: Array.isArray(card.activeHighestSpendCategories) ? card.activeHighestSpendCategories : [],
            rewardRateOverrides: readRewardRateOverrides(card.rewardRateOverrides),
        });
    };

    const saveEdit = async (cardId: string) => {
        const originalCard = cards.find(c => c.id === cardId);
        const nowIso = new Date().toISOString();
        const balanceUsesManualEvidence = Boolean(
            originalCard && (
                !originalCard._plaidAccountId ||
                originalCard._plaidManualFallback === true ||
                (originalCard._plaidConnectionId && reconnectConnectionIds.has(originalCard._plaidConnectionId))
            )
        );
        const manualBalanceInput = parseManualFinancialInput(editForm.balance);
        const parsedManualBalance = manualBalanceInput.valid ? manualBalanceInput.value : null;
        const rewardRateOverrides = readRewardRateOverrides(editForm.rewardRateOverrides);
        const overrideCategoryCount = Object.keys(rewardRateOverrides).length;
        if (editForm.isCancelled && originalCard?._plaidAccountId) {
            await detachStoredPlaidAccount({
                connectionId: originalCard._plaidConnectionId,
                plaidAccountId: originalCard._plaidAccountId,
                institutionName: originalCard.institution,
                type: "credit",
                subtype: "credit card",
                mask: originalCard.mask || originalCard.last4 || undefined,
                name: originalCard.name,
                officialName: originalCard.name,
            }).catch(() => false);
        }
        setCards(
            cards.map(c => {
                if (c.id !== cardId) return c;
                let nextCard: CardRecord = {
                    ...c,
                    institution: editForm.institution || c.institution,
                    name: (editForm.name || "").trim() || c.name,
                    // Lock the name against Plaid auto-naming once the user edits it.
                    ...((editForm.name || "").trim() ? { _nameUserSet: true } : {}),
                    ...(balanceUsesManualEvidence
                        ? withManualCardBalanceEvidence({}, parsedManualBalance, nowIso)
                        : { balance: editForm.balance === "" ? null : parsedManualBalance ?? 0 }),
                    limit: optionalNumber(editForm.limit),
                    ...(editForm.annualFeeDue ? { annualFeeDue: editForm.annualFeeDue } : {}),
                    annualFeeWaived: editForm.annualFeeWaived,
                    isCancelled: editForm.isCancelled,
                    ...(editForm.notes ? { notes: editForm.notes } : {}),
                    apr: optionalNumber(editForm.apr),
                    ...(editForm.nickname ? { nickname: editForm.nickname } : {}),
                    hasPromoApr: editForm.hasPromoApr,
                    promoAprAmount: optionalNumber(editForm.promoAprAmount),
                    ...(editForm.promoAprExp ? { promoAprExp: editForm.promoAprExp } : {}),
                    statementCloseDay: optionalInteger(editForm.statementCloseDay),
                    paymentDueDay: optionalInteger(editForm.paymentDueDay),
                    minPayment: optionalNumber(editForm.minPayment),
                    selectedBonusCategories: editForm.selectedBonusCategories,
                    activeRotatingCategories: editForm.activeRotatingCategories,
                    activeHighestSpendCategories: editForm.activeHighestSpendCategories,
                    ...(overrideCategoryCount > 0 ? { rewardRateOverrides } : {}),
                };
                nextCard = annualFeeTouched
                    ? setUserConfirmedAnnualFee(nextCard, editForm.annualFee, annualFeeCurrencyCode)
                    : normalizeCardAnnualFeeProvenance(nextCard);
                if (overrideCategoryCount === 0) delete nextCard.rewardRateOverrides;
                const ownedSince = editForm.ownedSince.trim();
                if (ownedSince) nextCard.ownedSince = ownedSince;
                else delete nextCard.ownedSince;
                if (ownedSince && c.ownedSinceEstimated && c.ownedSince === ownedSince) nextCard.ownedSinceEstimated = true;
                else delete nextCard.ownedSinceEstimated;
                if (editForm.isCancelled) {
                    nextCard.cancelledAt = c.cancelledAt || nowIso.slice(0, 10);
                    delete nextCard._plaidAccountId;
                    delete nextCard._plaidConnectionId;
                    nextCard._plaidBalance = null;
                    nextCard._plaidAvailable = null;
                    nextCard._plaidLimit = null;
                    nextCard._plaidManualFallback = true;
                    nextCard._plaidDetachedReason = "card_cancelled";
                    nextCard._plaidDetachedAt = nowIso;
                } else {
                    delete nextCard.cancelledAt;
                }
                return nextCard;
            })
        );
        setEditingCard(null);
        setAnnualFeeTouched(false);
    };

    const removeCard = async (cardId: string) => {
        const card = cards.find(c => c.id === cardId);
        if (card?._plaidAccountId) {
            if (!window.confirm(
                "Delete Plaid card?"
            )) return;
            await detachStoredPlaidAccount({
                connectionId: card._plaidConnectionId,
                plaidAccountId: card._plaidAccountId,
                institutionName: card.institution,
                type: "credit",
                subtype: "credit card",
                mask: card.mask || card.last4 || undefined,
                name: card.name,
                officialName: card.name,
            }).catch(() => false);
        } else if (!window.confirm(`Delete "${card?.nickname || card?.name || "this card"}"?`)) {
            return;
        }
        setCards(cards.filter(c => c.id !== cardId));
    };

    const getCardDisplayName = (card: CardRecord) => {
        const nickname = (card.nickname || "").trim();
        if (nickname) return nickname;

        const productName = getCardProductDisplayName(card.name || "", card.institution);
        const isGeneric = !productName || /^(credit card|card)$/i.test(productName);
        if (!isGeneric) {
            const dupes = sortedCards.filter((candidate) => (
                candidate.institution === card.institution && candidate.name === card.name
            ));
            const index = dupes.findIndex((candidate) => candidate.id === card.id);
            return dupes.length > 1 ? `${productName} #${index >= 0 ? index + 1 : 1}` : productName;
        }

        const last4 = getCardLastFour(card);
        if (last4) return `Card •••${last4}`;

        const dupes = sortedCards.filter((candidate) => (
            candidate.institution === card.institution && /^(credit card|card)$/i.test((candidate.name || "").trim())
        ));
        const index = dupes.findIndex((candidate) => candidate.id === card.id);
        return index >= 0 ? `Card ${index + 1}` : "Card";
    };

    const WaivedCheckbox = ({ checked, onChange }: { checked: boolean; onChange: () => void }) => (
        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", padding: "10px 0" }}>
            <div
                style={{
                    width: 20, height: 20, borderRadius: 6, flexShrink: 0,
                    border: checked ? "none" : `2px solid ${T.text.dim}`,
                    background: checked ? T.accent.primary : "transparent",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    transition: "transform .2s, opacity .2s, background-color .2s, border-color .2s, color .2s, box-shadow .2s",
                }}
                onClick={onChange}
            >
                {checked && <Check size={12} color={T.bg.base} strokeWidth={3} />}
            </div>
            <span style={{ fontSize: 12, color: T.text.secondary }}>
                Waived? <span style={{ fontSize: 10, color: T.text.dim }}>(first year free)</span>
            </span>
        </label>
    );

    const PromoCheckbox = ({ checked, onChange }: { checked: boolean; onChange: () => void }) => (
        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", padding: "10px 0" }}>
            <div
                style={{
                    width: 20, height: 20, borderRadius: 6, flexShrink: 0,
                    border: checked ? "none" : `2px solid ${T.text.dim}`,
                    background: checked ? T.accent.emerald : "transparent",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    transition: "transform .2s, opacity .2s, background-color .2s, border-color .2s, color .2s, box-shadow .2s",
                }}
                onClick={onChange}
            >
                {checked && <Check size={12} color={T.bg.base} strokeWidth={3} />}
            </div>
            <span style={{ fontSize: 12, color: T.text.secondary }}>
                Active promo APR payoff window? <span style={{ fontSize: 10, color: T.text.dim }}>(not a rewards bonus)</span>
            </span>
        </label>
    );

    const CancelledCardCheckbox = ({ checked, onChange, linkedByPlaid }: { checked: boolean; onChange: () => void; linkedByPlaid: boolean }) => (
        <label
            style={{
                display: "grid",
                gridTemplateColumns: "20px minmax(0, 1fr)",
                alignItems: "center",
                gap: 8,
                cursor: "pointer",
                padding: "9px 0",
                borderRadius: T.radius.md,
                border: "none",
                background: checked ? `${T.status.red}12` : "transparent",
                transition: "background-color .2s, border-color .2s",
            }}
        >
            <input
                type="checkbox"
                checked={checked}
                onChange={onChange}
                aria-label="Mark card as cancelled"
                style={{ position: "absolute", opacity: 0, pointerEvents: "none" }}
            />
            <span
                aria-hidden="true"
                style={{
                    width: 20,
                    height: 20,
                    borderRadius: 6,
                    border: checked ? "none" : `1px solid ${T.text.dim}`,
                    background: checked ? T.status.red : "transparent",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: "none",
                }}
            >
                {checked && <Check size={12} color={T.bg.base} strokeWidth={3} />}
            </span>
            <span style={{ minWidth: 0, display: "grid", gap: 1 }}>
                <span style={{ fontSize: 11.5, color: checked ? T.status.red : T.text.secondary, fontWeight: 800 }}>
                    Cancelled card
                </span>
                <span style={{ fontSize: 9.5, color: T.text.dim, lineHeight: 1.25 }}>
                    {linkedByPlaid ? "Stops Plaid from re-importing this account." : "Keeps it out of active card picks."}
                </span>
            </span>
        </label>
    );

    if (cards.length === 0) return null;
    const creditHeaderAccent = vaultCreditHeaderAccent();
    const creditTotalTone = vaultBalanceTone(creditCardBalanceTotal, creditHeaderAccent);

    return (
        <div
            style={{
                marginBottom: 16,
                ...vaultSectionFrameStyle(creditHeaderAccent),
            }}
        >
            <CategoryRow
                title="Credit Cards"
                icon={<CreditCard size={14} color={creditHeaderAccent} />}
                color={creditHeaderAccent}
                count={`${sortedCards.length} ${sortedCards.length === 1 ? "card" : "cards"}`}
                countTone={creditHeaderAccent}
                balance={formatPortfolioMoney(creditCardBalanceTotal, privacyMode)}
                balanceTone={creditTotalTone}
                expanded={!collapsedSections.creditCards}
                onToggle={() => setCollapsedSections(p => ({ ...p, creditCards: !p.creditCards }))}
            />

            <AnimatedCollapse collapsed={Boolean(collapsedSections.creditCards)}>
                {sortedCards.length === 0 ? (
                    <div style={{ padding: "16px", textAlign: "center" }}>
                        <p style={{ fontSize: 11, color: T.text.muted }}>No credit cards yet. Tap Add Account to get started.</p>
                    </div>
                ) : (
                    <div className="stagger-container" style={{ padding: "0", display: "flex", flexDirection: "column", gap: 0 }}>
                        {issuerGroups.map((group) => {
                            const groupCollapsed = collapsedIssuerGroups[group.key] ?? true;
                            const groupTotalTone = vaultBalanceTone(group.total, creditHeaderAccent);
                            // Brand-coordinate the container rail/border with the issuer;
                            // unknown issuers keep the app accent so the treatment stays uniform.
                            const groupAccent = resolveIssuerPalette(group.issuer)?.accent || T.accent.primary;
                            return (
                                <div key={group.key} style={vaultInstitutionGroupStyle(groupAccent)}>
                                    <button
                                        type="button"
                                        onClick={() => setCollapsedIssuerGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                                        style={{
                                            ...vaultInstitutionBannerStyle(groupAccent, { expanded: !groupCollapsed }),
                                            gridTemplateColumns: "44px minmax(0, 1fr) auto",
                                        }}
                                    >
                                        <BrandMark
                                            identifier={group.issuer}
                                            kind="issuer"
                                            size="sm"
                                            fallback={group.issuer}
                                            style={vaultEntityIconStyle(creditHeaderAccent)}
                                        />
                                        <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
                                            <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, lineHeight: 1.1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                {group.issuer}
                                            </div>
                                            <div style={{ fontSize: 9, fontFamily: T.font.mono, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                                {group.cards.length} {group.cards.length === 1 ? "card" : "cards"}
                                            </div>
                                        </div>
                                        <div style={{ display: "inline-flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                                            <span style={{ fontFamily: T.font.mono, fontSize: 12, fontWeight: 850, color: groupTotalTone, whiteSpace: "nowrap" }}>
                                                {formatPortfolioMoney(group.total, privacyMode)}
                                            </span>
                                            <ChevronDown size={14} color={T.text.dim} className="chevron-animated" data-open={String(!groupCollapsed)} />
                                        </div>
                                    </button>
                                    <AnimatedCollapse collapsed={groupCollapsed}>
                                        {group.cards.map((card, groupIndex) => {
                            const needsReconnect = !!(card._plaidConnectionId && reconnectConnectionIds.has(card._plaidConnectionId));
                            const usesManualFallback = !!card._plaidManualFallback || needsReconnect;
                            const visibleBalance = !usesManualFallback && card._plaidBalance != null
                                ? card._plaidBalance
                                : Number(card.balance || 0);
                            const plannedState = plannedCardBalances[card.id];
                            const limit = card.limit ?? 0;
                            const utilization = limit > 0 ? Math.max(0, (visibleBalance / limit) * 100) : null;
                            const statusChips = [
                                needsReconnect ? { label: "Reconnect required", tone: "warning" } : null,
                            ].filter(Boolean) as Array<{ label: string; tone: "warning" | "muted" | "good" | "danger" }>;
                            const isZeroBalance = Math.abs(visibleBalance) < 0.01;
                            const balanceColor = visibleBalance > 0.009 ? T.status.red : visibleBalance < -0.009 ? T.accent.emerald : isZeroBalance ? T.text.muted : T.text.primary;
                            const utilizationColor =
                                utilization == null
                                    ? T.text.dim
                                    : utilization >= 50
                                        ? T.status.red
                                        : utilization >= 30
                                            ? T.status.amber
                                            : T.accent.emerald;
                            // An all-zero meter row is noise; the balance/limit line already
                            // says the card is idle.
                            const showUtilizationMeter = utilization != null && limit > 0 && utilization >= 0.5;
                            const valueRailMinWidth = showUtilizationMeter ? 150 : 108;
                            if (editingCard !== card.id) {
	                                const last4 = getCardLastFour(card);
                                    const plaidLastSync = (card as CardRecord & { _plaidLastSync?: string | number | null })._plaidLastSync;
                                    const plaidSyncDate = formatPlaidSyncDateShort(plaidLastSync);
                                    const hasLinkedPlaidBalance = !!card._plaidAccountId && !usesManualFallback;
                                    const syncIsStale = hasLinkedPlaidBalance && getVaultSyncTone(plaidLastSync) === "stale";
                                    const titleMetaTokens = [
                                        last4 ? `•• ${last4}` : null,
                                        hasLinkedPlaidBalance ? (plaidSyncDate ? `Sync ${plaidSyncDate}` : "Synced") : null,
                                    ].filter(Boolean) as string[];
	                                const cardArt = getCardArt(card);
	                                const cardTitleCopy = (
	                                    <div
                                            data-card-title-copy="true"
	                                        style={{
	                                            display: "grid",
	                                            gap: 5,
	                                            minWidth: 0,
	                                        }}
	                                    >
	                                        <span
	                                            style={{
	                                                fontSize: 13,
	                                                fontWeight: 800,
	                                                color: isZeroBalance ? T.text.secondary : T.text.primary,
	                                                letterSpacing: "-0.015em",
	                                                lineHeight: 1.08,
	                                                overflowWrap: "normal",
	                                                wordBreak: "normal",
	                                            }}
	                                        >
	                                            {getCardDisplayName(card)}
	                                        </span>
	                                        {titleMetaTokens.length ? (
                                                <div
                                                    data-card-title-meta="true"
                                                    data-card-last4-line={last4 ? "true" : undefined}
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
                                                            key={`${card.id}-title-${token}`}
                                                            data-card-last4={index === 0 && last4 ? "true" : undefined}
                                                            style={vaultTitleMetaTokenStyle(token, index, syncIsStale)}
                                                        >
                                                            {index > 0 ? "· " : ""}
                                                            {token}
                                                        </span>
                                                    ))}
                                                </div>
	                                        ) : null}
	                                    </div>
	                                );
	                                const cardTitle = (
	                                    <div
                                            data-card-title-stack="true"
	                                        style={{
	                                            display: "grid",
	                                            gridTemplateColumns: cardArt ? "44px minmax(0, 1fr)" : "minmax(0, 1fr)",
	                                            alignItems: "center",
	                                            gap: cardArt ? 8 : 5,
	                                            minWidth: 0,
	                                        }}
	                                    >
                                            {cardArt ? <CardArtThumbnail art={cardArt} card={card} /> : null}
	                                        {cardTitleCopy}
	                                    </div>
	                                );
	                                const cardValue = (
	                                    <div
                                            data-card-value-rail={showUtilizationMeter ? "metered" : "compact"}
	                                        style={{
	                                            display: "flex",
	                                            alignItems: "center",
	                                            justifyContent: "flex-end",
	                                            gap: 6,
	                                            minWidth: valueRailMinWidth,
	                                            flexWrap: "nowrap",
	                                        }}
	                                    >
	                                        <div style={{ textAlign: "right", minWidth: 64, flexShrink: 0 }}>
	                                            <div style={{ fontSize: 13, fontWeight: 850, color: balanceColor, fontFamily: T.font.mono, letterSpacing: "-0.01em", lineHeight: 1.05 }}>
	                                                {formatPortfolioMoney(visibleBalance, privacyMode)}
	                                            </div>
	                                            {limit > 0 && (
	                                                <div style={{ fontSize: 8.25, color: T.text.muted, fontFamily: T.font.mono, marginTop: 1, lineHeight: 1.05 }}>
	                                                    / {formatPortfolioMoney(limit, privacyMode)}
	                                                </div>
	                                            )}
	                                        </div>
	                                        {showUtilizationMeter && (
	                                            <div
	                                                style={{
	                                                    display: "grid",
	                                                    gridTemplateColumns: "38px auto",
	                                                    gap: 4,
	                                                    alignItems: "center",
	                                                    minWidth: 52,
	                                                    flexShrink: 0,
	                                                }}
	                                            >
	                                                <span
	                                                    style={{
	                                                        display: "block",
	                                                        width: "100%",
	                                                        height: 4,
	                                                        borderRadius: 99,
	                                                        background: `${utilizationColor}14`,
	                                                        overflow: "hidden",
	                                                        boxShadow: `inset 0 0 0 1px ${T.border.subtle}`,
	                                                    }}
	                                                >
	                                                    <span
	                                                        style={{
	                                                            display: "block",
	                                                            width: `${Math.min(100, utilization)}%`,
	                                                            height: "100%",
	                                                            borderRadius: 99,
	                                                            background: utilizationColor,
	                                                            transition: "width 0.4s ease",
	                                                        }}
	                                                    />
	                                                </span>
	                                                <span
	                                                    style={{
	                                                        fontSize: 8,
	                                                        fontFamily: T.font.mono,
	                                                        color: utilizationColor,
	                                                        fontWeight: 850,
	                                                        letterSpacing: "-0.01em",
	                                                        whiteSpace: "nowrap",
	                                                    }}
	                                                >
	                                                    {Math.round(utilization)}%
	                                                </span>
	                                            </div>
	                                        )}
	                                        <button type="button"
	                                            onClick={() => startEdit(card)}
	                                            aria-label={`Edit ${getCardDisplayName(card)}`}
	                                            title="Edit"
	                                            style={{ width: 28, minWidth: 28, maxWidth: 28, height: 28, minHeight: 28, maxHeight: 28, aspectRatio: "1 / 1", padding: 0, boxSizing: "border-box", borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: "transparent", color: T.text.muted, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 0, flexShrink: 0 }}
	                                        >
	                                            <Edit3 size={10} />
	                                        </button>
	                                    </div>
	                                );
	                                const hasCardMeta = statusChips.length > 0 || Boolean(plannedState?.remainingAmount);
	                                const cardMeta = (
	                                    <div
                                        style={{
                                            display: "flex",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: 8,
                                            flexWrap: "wrap",
                                            minWidth: 0,
                                            marginTop: 0,
                                        }}
                                    >
                                        {statusChips.map((chip) => (
                                            <span
                                                key={`${card.id}-${chip.label}`}
                                                style={{
                                                    padding: "1px 6px",
                                                    borderRadius: 999,
                                                    fontSize: 8,
                                                    fontWeight: 800,
                                                    fontFamily: T.font.mono,
                                                    letterSpacing: "0.02em",
                                                    border: chip.tone === "warning" ? `1px solid ${T.status.amber}28` : chip.tone === "good" ? `1px solid ${T.accent.emerald}22` : chip.tone === "danger" ? `1px solid ${T.status.red}24` : `1px solid ${T.border.subtle}`,
                                                    background: chip.tone === "warning" ? `${T.status.amber}12` : chip.tone === "good" ? `${T.accent.emerald}12` : chip.tone === "danger" ? `${T.status.red}10` : T.bg.surface,
                                                    color: chip.tone === "warning" ? T.status.amber : chip.tone === "good" ? T.accent.emerald : chip.tone === "danger" ? T.status.red : T.text.dim,
                                                }}
	                                            >
	                                                {chip.label}
	                                            </span>
	                                        ))}
	                                        {plannedState?.remainingAmount && (
	                                            <span style={{ padding: "1px 6px", borderRadius: 999, background: `${T.accent.emerald}12`, border: `1px solid ${T.accent.emerald}1f`, fontSize: 8, fontWeight: 800, fontFamily: T.font.mono, color: T.accent.emerald }}>
	                                                Planned {formatPortfolioMoney(plannedState.projectedBalance || 0, privacyMode)}
	                                            </span>
	                                        )}
	                                    </div>
	                                );

                                return (
                                    <FinancialRow
                                        key={card.id}
	                                        variant="flat"
	                                        density="compact"
	                                        title={cardTitle}
	                                        meta={hasCardMeta ? cardMeta : undefined}
	                                        value={cardValue}
                                        style={{
                                            ...vaultLeafRowStyle(groupIndex === group.cards.length - 1),
                                            paddingLeft: 14,
                                            transition: "opacity 0.2s",
                                        }}
                                        gridStyle={{
	                                            gridTemplateColumns: `minmax(0, 1fr) minmax(${valueRailMinWidth}px, auto)`,
                                            columnGap: 6,
                                            rowGap: 2,
                                            alignItems: "center",
                                        }}
                                        metaStyle={{ gridColumn: "1 / 3" }}
                                    />
                                );
                            }
                            return (
                                <div
                                    key={card.id}
                                    style={{
                                        borderBottom: `1px solid ${T.border.subtle}40`,
                                        transition: "opacity 0.2s",
                                        position: "relative",
                                    }}
                                >
                                    <div
                                        style={{
                                            ...vaultLeafEditorStyle(),
                                            padding: "14px clamp(8px, 2.6vw, 14px) 20px",
                                        }}
                                    >
                                    <ManualEntryDialog
                                        open
                                        onClose={() => setEditingCard(null)}
                                        {...(editStep > 0 ? { onBack: () => { haptic.selection(); setEditStep((step) => Math.max(0, step - 1)); }, backLabel: "Back to previous card step" } : {})}
                                        eyebrow="Card workspace"
                                        title={`Edit ${getCardDisplayName(card)}`}
                                        description={card._plaidAccountId
                                            ? "We keep linked balances current. You control the name, rewards, fees, and billing details."
                                            : "Use the details you know today. Better inputs make payoff and rewards guidance more useful."}
                                        accent={T.accent.primary}
                                    >
                                    <ManualEntrySurface style={{ ...manualEntryDialogSurfaceStyle, gap: 20 }}>
                                        <ManualEntrySteps
                                            steps={[
                                                { label: "Card", filled: !!(editForm.institution || editForm.name || editForm.limit || editForm.balance) },
                                                { label: "Rewards", filled: !!(editForm.annualFee || editForm.apr || Object.keys(editForm.rewardRateOverrides).length) },
                                                { label: "Billing", filled: !!(editForm.paymentDueDay || editForm.statementCloseDay || editForm.minPayment) },
                                            ]}
                                            currentStep={editStep}
                                            accent={T.accent.primary}
                                            ariaLabel="Edit card steps"
                                            variant="line"
                                            onStepChange={(next) => {
                                                haptic.selection();
                                                setEditStep(next);
                                            }}
                                        />

                                        {editStep === 0 && (
                                            <>
                                                <ManualEntrySection
                                                    label="The essentials"
                                                    description="These details identify the card and power utilization guidance."
                                                    variant="plain"
                                                    style={{ gap: 10 }}
                                                >
                                                    <div style={{ display: "grid", gap: 18, padding: "8px 0 0" }}>
                                                        {(() => {
                                                            const hasLivePlaidSync = !!card._plaidAccountId && !card._plaidManualFallback && !needsReconnect && card._plaidBalance != null;
                                                            if (hasLivePlaidSync) {
                                                                return (
                                                                    <ManagedValueNotice>
                                                                        Current balance is securely managed by your linked account and refreshes with Plaid.
                                                                    </ManagedValueNotice>
                                                                );
                                                            }
                                                            return (
                                                                <ManualField label="Current balance" hint="What you owe now">
                                                                    <ManualAffixField prefix="$">
                                                                        <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editForm.balance} onChange={e => setEditForm(p => ({ ...p, balance: e.target.value }))} placeholder="0.00" aria-label="Current card balance" style={{ ...compactMonoInputStyle, paddingLeft: 32 }} />
                                                                    </ManualAffixField>
                                                                </ManualField>
                                                            );
                                                        })()}
                                                        <ManualFieldGrid>
                                                            <ManualField label="Issuer">
                                                                <SearchableSelect value={editForm.institution} onChange={v => setEditForm(p => ({
                                                                    ...p,
                                                                    institution: v,
                                                                    selectedBonusCategories: [],
                                                                    activeRotatingCategories: [],
                                                                    activeHighestSpendCategories: [],
                                                                    rewardRateOverrides: {},
                                                                }))} placeholder="Choose issuer" options={INSTITUTIONS.map(i => ({ value: i, label: i }))} />
                                                            </ManualField>
                                                            <ManualField label="Card product">
                                                                <SearchableSelect value={editForm.name} onChange={v => setEditForm(p => ({
                                                                    ...p,
                                                                    name: v,
                                                                    selectedBonusCategories: [],
                                                                    activeRotatingCategories: [],
                                                                    activeHighestSpendCategories: [],
                                                                    rewardRateOverrides: {},
                                                                }))} placeholder="Choose card" displayValue={editForm.name ? getCardProductDisplayName(editForm.name, editForm.institution) : ""} options={(() => {
                                                                    const list = getIssuerCards(editForm.institution, cardCatalog);
                                                                    const pinned = getPinnedForIssuer(editForm.institution, cardCatalog);
                                                                    const pinnedSet = new Set(pinned.map(p => p.toLowerCase()));
                                                                    const cardProductLabel = (name: string) => getCardProductDisplayName(name, editForm.institution);
                                                                    const pinnedItems = list.filter(c => pinnedSet.has(c.name.toLowerCase()) && c.status !== "discontinued");
                                                                    const restActive = list.filter(c => !pinnedSet.has(c.name.toLowerCase()) && c.status !== "discontinued").sort((a, b) => a.name.localeCompare(b.name));
                                                                    return [...pinnedItems.map(c => ({ value: c.name, label: cardProductLabel(c.name), group: "Popular" })), ...restActive.map(c => ({ value: c.name, label: cardProductLabel(c.name), group: "All Cards" }))];
                                                                })()} />
                                                            </ManualField>
                                                        </ManualFieldGrid>
                                                        <ManualFieldGrid>
                                                            <ManualField label="Credit limit" hint="Optional">
                                                                <ManualAffixField prefix="$">
                                                                    <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editForm.limit} onChange={e => setEditForm(p => ({ ...p, limit: e.target.value }))} placeholder="5,000" aria-label="Credit limit" style={{ ...compactMonoInputStyle, paddingLeft: 32 }} />
                                                                </ManualAffixField>
                                                            </ManualField>
                                                            <ManualField label="Nickname" hint="Make it recognizable">
                                                                <input value={editForm.nickname} onChange={e => setEditForm(p => ({ ...p, nickname: e.target.value }))} placeholder="Travel card" aria-label="Card nickname" style={compactInputStyle} />
                                                            </ManualField>
                                                        </ManualFieldGrid>
                                                        <ManualField label="Owned since" hint={card.ownedSinceEstimated && editForm.ownedSince ? "Estimated from Plaid" : "Helps historical rewards stay honest"}>
                                                            <input type="date" value={editForm.ownedSince} onChange={e => setEditForm(p => ({ ...p, ownedSince: e.target.value }))} aria-label="Owned since" style={compactInputStyle} />
                                                        </ManualField>
                                                    </div>
                                                </ManualEntrySection>

                                                <ManualEntrySection label="Card status" description="Cancelled cards stay in your history but disappear from active card picks." variant="plain" style={{ gap: 10, paddingTop: 18, borderTop: `1px solid ${T.border.subtle}` }}>
                                                    <div style={{ padding: "6px 0 0" }}>
                                                        <CancelledCardCheckbox
                                                            checked={editForm.isCancelled}
                                                            linkedByPlaid={!!card._plaidAccountId}
                                                            onChange={() => setEditForm(p => ({ ...p, isCancelled: !p.isCancelled }))}
                                                        />
                                                    </div>
                                                </ManualEntrySection>
                                            </>
                                        )}

                                        {editStep === 1 && (
                                            <>
                                                <ManualEntrySection label="Fees & interest" description="Optional details that improve true-cost and payoff guidance." variant="plain" style={{ gap: 10 }}>
                                                    <div style={{ display: "grid", gap: 18, padding: "8px 0 0" }}>
                                                        <ManualFieldGrid>
                                                            <ManualField label="Annual fee">
                                                                <ManualAffixField prefix="$">
                                                                    <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editForm.annualFee} onChange={e => { setAnnualFeeTouched(true); setEditForm(p => ({ ...p, annualFee: e.target.value })); }} placeholder="0" aria-label="Annual fee" style={{ ...compactMonoInputStyle, paddingLeft: 32 }} />
                                                                </ManualAffixField>
                                                            </ManualField>
                                                            <ManualField label="Fee due date">
                                                                <DatePickerField compact value={editForm.annualFeeDue} onChange={(annualFeeDue) => setEditForm(p => ({ ...p, annualFeeDue }))} placeholder="Select date" ariaLabel="Annual fee due date" title="Select annual fee due date" style={{ ...compactInputStyle, minHeight: 48 }} />
                                                            </ManualField>
                                                        </ManualFieldGrid>
                                                        <WaivedCheckbox checked={editForm.annualFeeWaived} onChange={() => setEditForm(p => ({ ...p, annualFeeWaived: !p.annualFeeWaived }))} />
                                                        <ManualField label="Standard APR" hint="Purchase APR">
                                                            <ManualAffixField suffix="%">
                                                                <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editForm.apr} onChange={e => setEditForm(p => ({ ...p, apr: e.target.value }))} placeholder="24.99" aria-label="Standard APR percentage" style={{ ...compactMonoInputStyle, paddingRight: 34 }} />
                                                            </ManualAffixField>
                                                        </ManualField>
                                                        <PromoCheckbox checked={editForm.hasPromoApr} onChange={() => setEditForm(p => ({ ...p, hasPromoApr: !p.hasPromoApr }))} />
                                                        {editForm.hasPromoApr && (
                                                            <ManualFieldGrid>
                                                                <ManualField label="Promo APR">
                                                                    <ManualAffixField suffix="%">
                                                                        <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editForm.promoAprAmount} onChange={e => setEditForm(p => ({ ...p, promoAprAmount: e.target.value }))} placeholder="0" aria-label="Promo APR percentage" style={{ ...compactMonoInputStyle, paddingRight: 34 }} />
                                                                    </ManualAffixField>
                                                                </ManualField>
                                                                <ManualField label="Promo expires">
                                                                    <DatePickerField compact value={editForm.promoAprExp} onChange={(promoAprExp) => setEditForm(p => ({ ...p, promoAprExp }))} placeholder="Select date" ariaLabel="Promo APR expiration date" title="Select promo APR expiration date" style={{ ...compactInputStyle, minHeight: 48 }} />
                                                                </ManualField>
                                                            </ManualFieldGrid>
                                                        )}
                                                    </div>
                                                </ManualEntrySection>

                                                <ManualEntrySection label="Rewards profile" description="Catalog rates stay automatic. Only customize what is truly different for your account." variant="plain" style={{ gap: 10, paddingTop: 18, borderTop: `1px solid ${T.border.subtle}` }}>
                                                    <div style={{ display: "grid", gap: 18, padding: "8px 0 0" }}>
                                                        <RewardCategoryPreferenceEditor
                                                            cardName={editForm.name}
                                                            linkedByPlaid={!!card._plaidAccountId}
                                                            compact
                                                            value={{
                                                                selectedBonusCategories: editForm.selectedBonusCategories,
                                                                activeRotatingCategories: editForm.activeRotatingCategories,
                                                                activeHighestSpendCategories: editForm.activeHighestSpendCategories,
                                                            }}
                                                            onChange={(next) => setEditForm(p => ({
                                                                ...p,
                                                                selectedBonusCategories: next.selectedBonusCategories || [],
                                                                activeRotatingCategories: next.activeRotatingCategories || [],
                                                                activeHighestSpendCategories: next.activeHighestSpendCategories || [],
                                                            }))}
                                                        />
                                                        <IssuerBoostTierPicker cardName={editForm.name} institution={editForm.institution} compact />
                                                        <Suspense fallback={null}>
                                                            <RewardRateOverrideEditor
                                                                cardName={editForm.name}
                                                                compact
                                                                value={editForm.rewardRateOverrides}
                                                                onChange={(rewardRateOverrides) => setEditForm(p => ({ ...p, rewardRateOverrides }))}
                                                            />
                                                        </Suspense>
                                                    </div>
                                                </ManualEntrySection>
                                            </>
                                        )}

                                        {editStep === 2 && (
                                            <ManualEntrySection label="Billing rhythm" description="Dates make cash-flow reminders timely instead of generic." variant="plain" style={{ gap: 10 }}>
                                                <div style={{ display: "grid", gap: 18, padding: "8px 0 0" }}>
                                                    <ManualFieldGrid minWidth={150}>
                                                        <ManualField label="Statement closes" hint="Day of month">
                                                            <input type="text" inputMode="numeric" pattern="[0-9]*" min="1" max="31" enterKeyHint="done" value={editForm.statementCloseDay} onChange={e => setEditForm(p => ({ ...p, statementCloseDay: e.target.value.replace(/[^0-9]/g, "") }))} placeholder="20" aria-label="Statement close day" style={compactMiniInputStyle} />
                                                        </ManualField>
                                                        <ManualField label="Payment due" hint="Day of month">
                                                            <input type="text" inputMode="numeric" pattern="[0-9]*" min="1" max="31" enterKeyHint="done" value={editForm.paymentDueDay} onChange={e => setEditForm(p => ({ ...p, paymentDueDay: e.target.value.replace(/[^0-9]/g, "") }))} placeholder="15" aria-label="Payment due day" style={compactMiniInputStyle} />
                                                        </ManualField>
                                                        <ManualField label="Minimum payment" style={{ gridColumn: "1 / -1" }}>
                                                            <ManualAffixField prefix="$">
                                                                <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={editForm.minPayment} onChange={e => setEditForm(p => ({ ...p, minPayment: e.target.value }))} placeholder="35" aria-label="Minimum payment" style={{ ...compactMiniInputStyle, paddingLeft: 30 }} />
                                                            </ManualAffixField>
                                                        </ManualField>
                                                    </ManualFieldGrid>
                                                    <ManualField label="Notes" hint="Optional and private">
                                                        <input value={editForm.notes} onChange={e => setEditForm(p => ({ ...p, notes: e.target.value }))} placeholder="Anything worth remembering about this card" aria-label="Card notes" style={compactMiniInputStyle} />
                                                    </ManualField>
                                                </div>
                                            </ManualEntrySection>
                                        )}

                                        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                                            <button type="button" onClick={() => saveEdit(card.id)} style={{ ...manualEntryPrimaryActionStyle(T.accent.primary), flex: "1 0 100%", minWidth: 0 }}>
                                                <Check size={13} /> Save card
                                            </button>
                                            {editStep > 0 && (
                                                <button type="button" onClick={() => { haptic.selection(); setEditStep(s => s - 1); }} aria-label="Previous page" style={{ ...manualEntrySecondaryActionStyle, flex: "1 1 96px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                                                    <ArrowLeft size={13} /> Back
                                                </button>
                                            )}
                                            {editStep < 2 && (
                                                <button type="button" onClick={() => { haptic.selection(); setEditStep(s => s + 1); }} aria-label="Next page" style={{ ...manualEntrySecondaryActionStyle, flex: "1 1 96px", borderColor: `${T.accent.primary}45`, color: T.accent.primary, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                                                    Next <ArrowRight size={13} />
                                                </button>
                                            )}
                                            <button type="button" onClick={() => setEditingCard(null)} style={{ ...manualEntrySecondaryActionStyle, flex: "1 1 96px" }}>Cancel</button>
                                        </div>
                                        <div style={{ textAlign: "center" }}>
                                            <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); void removeCard(card.id); }} style={{ background: "none", border: "none", color: T.status.red, fontSize: 10, cursor: "pointer", fontWeight: 700, opacity: 0.72, padding: "4px 10px" }}>Delete this card</button>
                                        </div>
                                    </ManualEntrySurface>
                                    </ManualEntryDialog>
                                    </div>
                                </div>
                            );
                        })}
                                    </AnimatedCollapse>
                                </div>
                            );
                        })}
                    </div>
                )}
            </AnimatedCollapse>
        </div>
    );
}
