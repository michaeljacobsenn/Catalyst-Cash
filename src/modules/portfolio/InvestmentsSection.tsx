  import type { Dispatch,SetStateAction } from "react";
  import { useCallback,useEffect,useMemo,useState } from "react";
  import { Cell,Pie,PieChart,ResponsiveContainer } from "recharts";
  import type { CatalystCashConfig,InvestmentBucket,InvestmentHolding,InvestmentHoldings,MarketPriceMap,PlaidInvestmentAccount,PlaidInvestmentHolding } from "../../types/index.js";
  import BrandMark from "../components/BrandMark.js";
  import FinancialRow from "../components/FinancialRow.js";
  import { T } from "../constants.js";
  import { Mono } from "../components.js";
  import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import {
    getManualHoldingSourceId,
    getPlaidInvestmentSourceId,
    isManualHoldingExcluded,
    markManualHoldingDeleted,
    normalizeInvestmentBucket,
    setInvestmentSourceExcluded,
  } from "../investmentHoldings.js";
  import { Check,ChevronDown,Edit3,RefreshCw,Trash2,TrendingUp } from "../icons";
  import { Badge } from "../ui.js";
  import { fmt } from "../utils.js";
  import { SECTION_TONES } from "../sectionFrame.js";
  import type { PortfolioCollapsedSections } from "./types.js";
  import { CategoryRow } from "./CategoryRow.js";
  import {
    VAULT_ROW_ICON_SIZE,
    VAULT_ROW_LEFT,
    vaultColorAlpha,
    vaultLeafRowStyle,
    vaultMetricPillStyle,
    vaultSectionFrameStyle,
  } from "./vaultHeaderStyles.js";

const loadMarketData = () => import("../marketData.js");

function getPlaidHoldingValue(holding: PlaidInvestmentHolding) {
    const value = Number(holding?.value);
    if (Number.isFinite(value)) return value;
    const quantity = Number(holding?.quantity);
    const price = Number(holding?.price);
    if (Number.isFinite(quantity) && Number.isFinite(price)) return quantity * price;
    return 0;
}

function getPlaidInvestmentAccountValue(account: PlaidInvestmentAccount) {
    const accountBalance = Number(account?._plaidBalance ?? (account as { balance?: unknown })?.balance);
    const holdingsTotal = Array.isArray(account?.holdings)
        ? account.holdings.reduce((sum, holding) => sum + getPlaidHoldingValue(holding), 0)
        : 0;
    if (Number.isFinite(accountBalance) && accountBalance > 0) return accountBalance;
    if (holdingsTotal > 0) return holdingsTotal;
    return Number.isFinite(accountBalance) ? Math.max(0, accountBalance) : 0;
}

function formatPlaidHoldingsSyncDate(value?: string | null) {
    if (!value) return null;
    const normalized = String(value).includes("T") ? String(value) : `${value}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return null;
    return formatIsoDateMmDdYyyy(date, String(value));
}

function getInvestmentAccountTypeLabel(account: PlaidInvestmentAccount, fallbackLabel: string) {
    const name = String(account?.name || "").toLowerCase();
    if (name.includes("roth")) return "Roth IRA";
    if (name.includes("401")) return "401(k)";
    if (name.includes("hsa") || name.includes("health savings")) return "HSA";
    if (name.includes("crypto")) return "Crypto";
    if (name.includes("brokerage")) return fallbackLabel === "Brokerage" ? "Brokerage account" : `${fallbackLabel} brokerage`;
    return fallbackLabel;
}

interface InvestmentAllocationEntry {
    key: InvestmentBucket;
    label: string;
    color: string;
    value: number;
}

function getAllocationPalette() {
    return [
        T.accent.primary,
        T.accent.emerald,
        T.accent.teal,
        T.status.amber,
        T.status.purple,
        T.status.red,
    ];
}

function formatAllocationPercent(value: number) {
    if (!Number.isFinite(value)) return "0%";
    return value >= 10 ? `${value.toFixed(0)}%` : `${value.toFixed(1)}%`;
}

/**
 * Allocation breakdown of investments by account type. Built only from values
 * already shown in the list (manual holdings + Plaid balances), so it is
 * accurate today and never implies a performance trend the app cannot support.
 */
function InvestmentAllocationChart({
    allocation,
    total,
    accent,
}: {
    allocation: InvestmentAllocationEntry[];
    total: number;
    accent: string;
}) {
    const [expanded, setExpanded] = useState(false);
    const slices = useMemo(
        () => {
            const allocationPalette = getAllocationPalette();
            return allocation
                .slice()
                .sort((left, right) => right.value - left.value)
                .map((entry, index) => ({
                    ...entry,
                    fill: allocationPalette[index % allocationPalette.length],
                    pct: total > 0 ? (entry.value / total) * 100 : 0,
                }));
        },
        [allocation, total, T._mode]
    );
    const topSlice = slices[0] || null;
    const visibleSlices = expanded ? slices : slices.slice(0, 3);

    return (
        <div
            data-vault-allocation-chart="investments"
            style={{
                display: "flex",
                alignItems: "stretch",
                gap: 14,
                margin: "12px 14px 14px",
                padding: 14,
                borderRadius: 8,
                border: `1px solid ${vaultColorAlpha(accent, "26")}`,
                background: T._mode === "light"
                    ? `linear-gradient(135deg, ${vaultColorAlpha(accent, "10")} 0%, ${T.bg.card} 48%, ${vaultColorAlpha(T.accent.primary, "08")} 100%)`
                    : `radial-gradient(circle at 14% 12%, ${vaultColorAlpha(T.accent.primary, "28")}, transparent 32%), radial-gradient(circle at 90% 8%, ${vaultColorAlpha(T.accent.emerald, "1C")}, transparent 30%), linear-gradient(145deg, ${vaultColorAlpha(T.bg.surface, "A8")}, ${vaultColorAlpha(T.bg.card, "F2")})`,
                boxShadow: T._mode === "light"
                    ? "0 12px 24px rgba(15,23,42,0.05), inset 0 1px 0 rgba(255,255,255,0.82)"
                    : "0 16px 34px rgba(0,0,0,0.18), inset 0 1px 0 rgba(255,255,255,0.045)",
                flexWrap: "wrap",
            }}
        >
            <div style={{ position: "relative", width: 132, height: 132, flexShrink: 0, margin: "auto 0" }}>
                <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                        <Pie
                            data={[{ key: "track", value: 1 }]}
                            dataKey="value"
                            innerRadius={43}
                            outerRadius={61}
                            stroke="none"
                            isAnimationActive={false}
                        >
                            <Cell fill={vaultColorAlpha(T.text.secondary, T._mode === "light" ? "20" : "18")} />
                        </Pie>
                        <Pie
                            data={slices}
                            dataKey="value"
                            nameKey="label"
                            innerRadius={44}
                            outerRadius={62}
                            paddingAngle={slices.length > 1 ? 3 : 0}
                            cornerRadius={5}
                            stroke={T.bg.card}
                            strokeWidth={2}
                            isAnimationActive={false}
                        >
                            {slices.map((slice) => (
                                <Cell key={slice.key} fill={slice.fill} />
                            ))}
                        </Pie>
                    </PieChart>
                </ResponsiveContainer>
                <div
                    style={{
                        position: "absolute",
                        inset: 15,
                        borderRadius: "50%",
                        background: T._mode === "light" ? "rgba(255,255,255,0.82)" : "rgba(5,8,18,0.72)",
                        border: `1px solid ${vaultColorAlpha(accent, "18")}`,
                        boxShadow: `0 0 0 7px ${vaultColorAlpha(T.bg.card, T._mode === "light" ? "80" : "5E")}`,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        pointerEvents: "none",
                    }}
                >
                    <div style={{ fontSize: 8, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em" }}>
                        Invested
                    </div>
                    <div style={{ fontFamily: T.font.mono, fontSize: 14, fontWeight: 950, color: accent, lineHeight: 1.05, marginTop: 2 }}>
                        {fmt(Math.round(total))}
                    </div>
                </div>
            </div>

            <div style={{ flex: "1 1 220px", minWidth: 190, display: "grid", gap: 9, alignContent: "center" }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 900, color: T.text.primary, lineHeight: 1.1 }}>Allocation</div>
                        {topSlice ? (
                            <div style={{ marginTop: 4, fontSize: 9.5, color: T.text.dim, fontWeight: 750, lineHeight: 1.3 }}>
                                Largest position: <span style={{ color: topSlice.fill, fontWeight: 900 }}>{topSlice.label}</span>
                            </div>
                        ) : null}
                    </div>
                    <button
                        type="button"
                        onClick={() => setExpanded((prev) => !prev)}
                        aria-expanded={expanded}
                        style={{
                            height: 24,
                            border: `1px solid ${vaultColorAlpha(accent, "24")}`,
                            borderRadius: 999,
                            background: vaultColorAlpha(accent, T._mode === "light" ? "0C" : "10"),
                            color: T.text.secondary,
                            fontSize: 9.5,
                            fontWeight: 850,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            padding: "0 8px",
                            fontFamily: T.font.mono,
                            textTransform: "uppercase",
                            letterSpacing: "0.04em",
                        }}
                    >
                        {expanded ? "Less" : "More"}
                        <ChevronDown size={12} style={{ transform: expanded ? "rotate(180deg)" : "none", transition: "transform 120ms ease" }} />
                    </button>
                </div>
                <div style={{ display: "grid", gap: 8 }}>
                    {visibleSlices.map((slice) => (
                        <div key={slice.key} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "center" }}>
                            <div style={{ minWidth: 0, display: "grid", gap: 5 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                                    <span
                                        style={{
                                            width: 9,
                                            height: 9,
                                            borderRadius: 999,
                                            background: slice.fill,
                                            boxShadow: `0 0 0 3px ${vaultColorAlpha(slice.fill, "17")}`,
                                            flexShrink: 0,
                                        }}
                                    />
                                    <span style={{ flex: 1, minWidth: 0, color: T.text.secondary, fontSize: 11.5, fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                        {slice.label}
                                    </span>
                                </div>
                                <div style={{ height: 3, borderRadius: 999, overflow: "hidden", background: vaultColorAlpha(T.text.secondary, T._mode === "light" ? "20" : "17") }}>
                                    <div
                                        style={{
                                            width: `${Math.max(2, Math.min(100, slice.pct))}%`,
                                            height: "100%",
                                            borderRadius: 999,
                                            background: slice.fill,
                                        }}
                                    />
                                </div>
                            </div>
                            <div style={{ minWidth: expanded ? 116 : 40, display: "flex", alignItems: "baseline", justifyContent: "flex-end", gap: 8 }}>
                                <span style={{ fontWeight: 900, color: T.text.primary, fontVariantNumeric: "tabular-nums", fontSize: 12 }}>
                                    {formatAllocationPercent(slice.pct)}
                                </span>
                                {expanded ? (
                                    <span style={{ color: T.text.dim, fontVariantNumeric: "tabular-nums", minWidth: 62, textAlign: "right", fontFamily: T.font.mono, fontSize: 10, fontWeight: 760 }}>
                                        {fmt(Math.round(slice.value))}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    ))}
                </div>
                {!expanded && slices.length > 3 ? (
                    <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 760, fontFamily: T.font.mono }}>
                        +{slices.length - 3} more sources
                    </div>
                ) : null}
                {topSlice ? (
                    <div style={{ fontSize: 10, color: T.text.dim, lineHeight: 1.35, marginTop: 1 }}>
                        {topSlice.label} holds {formatAllocationPercent(topSlice.pct)} of the portfolio.
                    </div>
                ) : null}
            </div>
        </div>
    );
}

interface InvestmentsSectionProps {
    collapsedSections: PortfolioCollapsedSections;
    setCollapsedSections: Dispatch<SetStateAction<PortfolioCollapsedSections>>;
}

interface InvestmentSectionMeta {
    key: InvestmentBucket;
    label: string;
    enabled: boolean;
    color: string;
}

export default function InvestmentsSection({ collapsedSections, setCollapsedSections }: InvestmentsSectionProps) {
    const { financialConfig, setFinancialConfig } = useSettings();
    const { marketPrices, setMarketPrices } = usePortfolio();

    const holdings: InvestmentHoldings = financialConfig?.holdings || { roth: [], k401: [], brokerage: [], crypto: [], hsa: [] };
    const excludedInvestmentSourceIdsList = financialConfig?.excludedInvestmentSourceIds || [];
    const excludedInvestmentSourceIds = useMemo(
        () => new Set(excludedInvestmentSourceIdsList),
        [excludedInvestmentSourceIdsList]
    );
    const assetAccent = SECTION_TONES.investments;
    const investmentSections: InvestmentSectionMeta[] = [
        { key: "roth", label: "Roth IRA", enabled: !!financialConfig?.trackRothContributions, color: assetAccent },
        { key: "k401", label: "401(k)", enabled: !!financialConfig?.track401k, color: assetAccent },
        { key: "brokerage", label: "Brokerage", enabled: !!financialConfig?.trackBrokerage, color: assetAccent },
        { key: "hsa", label: "HSA", enabled: !!financialConfig?.trackHSA, color: assetAccent },
        {
            key: "crypto",
            label: "Crypto",
            enabled: financialConfig?.trackCrypto !== false && (holdings.crypto?.length ?? 0) > 0,
            color: assetAccent,
        },
    ];

    const hasInvestmentSource = useCallback((bucket: InvestmentBucket) => {
        const manualItems = holdings[bucket] || [];
        const hasManualHolding = manualItems.some(Boolean);
        if (hasManualHolding) return true;

        return (financialConfig?.plaidInvestments || []).some((pi: PlaidInvestmentAccount) => {
            return normalizeInvestmentBucket(pi.bucket) === bucket;
        });
    }, [financialConfig?.plaidInvestments, holdings]);

    const enabledInvestments = investmentSections.filter(s => hasInvestmentSource(s.key));

    const allHoldingSymbols = useMemo(() => {
        const syms = new Set<string>();
        (Object.values(holdings).flat().filter(Boolean) as InvestmentHolding[]).forEach((h) => {
                if (h?.symbol) syms.add(h.symbol);
        });
        return [...syms];
    }, [holdings]);

    const [investPrices, setInvestPrices] = useState<MarketPriceMap>(marketPrices || {});
    const [collapsedInvest, setCollapsedInvest] = useState<Record<string, boolean>>({});
    const [expandedPlaidHoldings, setExpandedPlaidHoldings] = useState<Record<string, boolean>>({});
    const [editingHoldingKey, setEditingHoldingKey] = useState<string | null>(null);
    const [editHoldingForm, setEditHoldingForm] = useState({ symbol: "", shares: "", manualValue: "" });
    const [refreshingPrices, setRefreshingPrices] = useState(false);
    const [, setLastRefresh] = useState<number | null>(null);
    const [manualRefreshStatus, setManualRefreshStatus] = useState<{
        allowed: boolean;
        lastSuccessfulAt: number | null;
        nextAllowedAt: number | null;
        remainingMs: number;
    }>({
        allowed: true,
        lastSuccessfulAt: null,
        nextAllowedAt: null,
        remainingMs: 0,
    });

    // Merge in app-level prices when they arrive
    useEffect(() => {
        if (marketPrices && Object.keys(marketPrices).length > 0) {
            setInvestPrices(prev => ({ ...prev, ...marketPrices }));
        }
    }, [marketPrices]);

    useEffect(() => {
        void loadMarketData()
            .then(({ getManualMarketRefreshStatus }) => getManualMarketRefreshStatus())
            .then(setManualRefreshStatus)
            .catch(() => {});
    }, []);

    const getManualHoldingValue = useCallback((holding: InvestmentHolding) => {
        const shares = Number(holding?.shares) || 0;
        const refreshedPrice = Number(investPrices[holding?.symbol]?.price);
        // Price-locked holdings (deterministic demo fixtures) ignore live quotes.
        if (!holding?.priceLocked && Number.isFinite(refreshedPrice) && refreshedPrice > 0 && shares > 0) {
            return refreshedPrice * shares;
        }
        const manualValue = Number(holding?.manualValue ?? (holding as { value?: unknown })?.value);
        if (Number.isFinite(manualValue) && manualValue >= 0) return manualValue;
        return 0;
    }, [investPrices]);

    // Fetch fresh prices on mount or when symbols change
    useEffect(() => {
        if (allHoldingSymbols.length > 0) {
            void loadMarketData()
                .then(({ fetchMarketPrices }) => fetchMarketPrices(allHoldingSymbols))
                .then((p: MarketPriceMap | null | undefined) => {
                    if (p && Object.keys(p).length > 0) {
                        setInvestPrices(prev => ({ ...prev, ...p }));
                        if (setMarketPrices) setMarketPrices(prev => ({ ...prev, ...p }));
                        setLastRefresh(Date.now());
                    }
                })
                .catch(() => {});
        }
    }, [allHoldingSymbols.join()]);

    // Manual refresh handler
    const handleRefreshPrices = useCallback(async () => {
        if (refreshingPrices || allHoldingSymbols.length === 0) return;
        const { fetchMarketPrices, getManualMarketRefreshStatus } = await loadMarketData();
        const status = await getManualMarketRefreshStatus();
        setManualRefreshStatus(status);
        if (!status.allowed) return;
        setRefreshingPrices(true);
        try {
            const p = await fetchMarketPrices(allHoldingSymbols, true, { reason: "manual" }) as MarketPriceMap | null | undefined;
            if (p && Object.keys(p).length > 0) {
                setInvestPrices(prev => ({ ...prev, ...p }));
                if (setMarketPrices) setMarketPrices(prev => ({ ...prev, ...p }));
                setLastRefresh(Date.now());
                const nextStatus = await getManualMarketRefreshStatus();
                setManualRefreshStatus(nextStatus);
            }
        } catch {
            /* network error, silently fail */
        }
        setRefreshingPrices(false);
    }, [refreshingPrices, allHoldingSymbols, setMarketPrices]);

    const manualRefreshCooldownLabel = useMemo(() => {
        if (manualRefreshStatus.allowed || !manualRefreshStatus.remainingMs) return "Refresh prices";
        const totalMinutes = Math.max(1, Math.ceil(manualRefreshStatus.remainingMs / 60000));
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;
        if (hours > 0 && minutes > 0) return `Next manual refresh in ${hours}h ${minutes}m`;
        if (hours > 0) return `Next manual refresh in ${hours}h`;
        return `Next manual refresh in ${minutes}m`;
    }, [manualRefreshStatus.allowed, manualRefreshStatus.remainingMs]);

    const investmentSourceIds = useMemo(() => {
        const ids = new Set<string>();
        enabledInvestments.forEach((section) => {
            (holdings[section.key] || []).forEach((holding) => {
                if (holding) ids.add(getManualHoldingSourceId(section.key, holding));
            });
            (financialConfig?.plaidInvestments || []).forEach((pi: PlaidInvestmentAccount) => {
                if (normalizeInvestmentBucket(pi?.bucket) === section.key) ids.add(getPlaidInvestmentSourceId(pi));
            });
        });
        return [...ids];
    }, [enabledInvestments, financialConfig?.plaidInvestments, holdings]);

    const notCountedInvestmentSourceCount = useMemo(
        () => investmentSourceIds.filter((sourceId) => excludedInvestmentSourceIds.has(sourceId)).length,
        [excludedInvestmentSourceIds, investmentSourceIds]
    );
    // Per-bucket value, reusing the exact same manual + Plaid math as the grand
    // total below so the allocation chart can never disagree with the list.
    const investmentAllocation = useMemo(() => {
        return enabledInvestments
            .map((section) => {
                const items = holdings[section.key] || [];
                const manualValue = items.reduce((bucketSum, holding) => bucketSum + getManualHoldingValue(holding), 0);
                const plaidValue = (financialConfig?.plaidInvestments || [])
                    .filter((pi: PlaidInvestmentAccount) => normalizeInvestmentBucket(pi.bucket) === section.key)
                    .reduce((bucketSum, pi) => bucketSum + getPlaidInvestmentAccountValue(pi), 0);
                return { key: section.key, label: section.label, color: section.color, value: manualValue + plaidValue };
            })
            .filter((entry) => entry.value > 0);
    }, [enabledInvestments, holdings, getManualHoldingValue, financialConfig?.plaidInvestments]);

    const investTotalValue = useMemo(
        () => investmentAllocation.reduce((sum, entry) => sum + entry.value, 0),
        [investmentAllocation]
    );

    if (enabledInvestments.length === 0) return null;

    const investmentStatusChipStyle = (activeColor: string, excluded = false) => ({
        height: 20,
        borderRadius: 999,
        border: `1px solid ${excluded ? vaultColorAlpha(T.status.amber, "42") : vaultColorAlpha(activeColor, "2F")}`,
        background: excluded ? vaultColorAlpha(T.status.amber, "10") : vaultColorAlpha(activeColor, "0D"),
        color: excluded ? T.status.amber : T.text.dim,
        fontSize: 8,
        fontWeight: 800,
        letterSpacing: "0.04em",
        textTransform: "uppercase" as const,
        padding: "0 7px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        whiteSpace: "nowrap" as const,
    });

    const investmentActionButtonStyle = (activeColor: string, excluded = false) => ({
        height: 20,
        minHeight: 20,
        maxHeight: 20,
        minWidth: 56,
        borderRadius: 999,
        border: `1px solid ${excluded ? vaultColorAlpha(activeColor, "38") : T.border.subtle}`,
        background: excluded ? vaultColorAlpha(activeColor, "12") : vaultColorAlpha(T.bg.elevated, "72"),
        color: excluded ? activeColor : T.text.dim,
        cursor: "pointer",
        fontSize: 8,
        fontWeight: 850,
        letterSpacing: "0.04em",
        textTransform: "uppercase" as const,
        lineHeight: 1,
        padding: "0 7px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        whiteSpace: "nowrap" as const,
        boxSizing: "border-box" as const,
        appearance: "none" as const,
        WebkitAppearance: "none" as const,
        margin: 0,
    });

    const investmentRowStyle = (last = false) => ({
        position: "relative" as const,
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) auto",
        alignItems: "center",
        gap: 12,
        ...vaultLeafRowStyle(last),
        background: `${T.bg.surface}44`,
    });

    const investmentHeaderAction =
        notCountedInvestmentSourceCount > 0 ? (
            <span
                title="Excluded from the Portfolio Snapshot total. Values still show in Investments."
                style={vaultMetricPillStyle(T.status.amber, { maxWidth: 112 })}
            >
                {notCountedInvestmentSourceCount} excluded
            </span>
        ) : null;

    return (
        <div style={{ marginBottom: 16, ...vaultSectionFrameStyle(assetAccent) }}>
            <CategoryRow
                title="Investments"
                icon={<TrendingUp size={14} color={assetAccent} />}
                color={assetAccent}
                count={`${investmentSourceIds.length} ${investmentSourceIds.length === 1 ? "source" : "sources"}`}
                balance={fmt(Math.round(investTotalValue))}
                balanceTone={assetAccent}
                expanded={!collapsedSections.investments}
                onToggle={() => setCollapsedSections(p => ({ ...p, investments: !p.investments }))}
                action={investmentHeaderAction}
            />
            {!collapsedSections.investments && (
                <div style={{ display: "flex", flexDirection: "column" }}>
                    {investmentAllocation.length >= 2 && investTotalValue > 0 && (
                        <InvestmentAllocationChart
                            allocation={investmentAllocation}
                            total={investTotalValue}
                            accent={assetAccent}
                        />
                    )}
                    {enabledInvestments.map(({ key, label, color }, iGroup) => {
                        const isCryptoSection = key === "crypto";
                        const items = holdings[key] || [];
                        const sortedManualItems = items
                            .map((holding, originalIndex) => ({ holding, originalIndex }))
                            .sort((left, right) => (left.holding.symbol || "").localeCompare(right.holding.symbol || ""));
                        const plaidItems = (financialConfig?.plaidInvestments || [])
                            .filter((pi: PlaidInvestmentAccount) => normalizeInvestmentBucket(pi.bucket) === key)
                            .sort((left: PlaidInvestmentAccount, right: PlaidInvestmentAccount) => {
                                const instCmp = (left.institution || "").localeCompare(right.institution || "");
                                return instCmp !== 0 ? instCmp : (left.name || "").localeCompare(right.name || "");
                            });
                        const manualExcludedCount = sortedManualItems.filter(({ holding }) =>
                          isManualHoldingExcluded(excludedInvestmentSourceIdsList, key, holding)
                        ).length;
                        const excludedPlaidCount = plaidItems.filter((pi) => excludedInvestmentSourceIds.has(getPlaidInvestmentSourceId(pi))).length;

                        const manualValue = items.reduce((s, h) => {
                            return s + getManualHoldingValue(h);
                        }, 0);
                        const plaidValue = plaidItems.reduce((s, pi) => {
                            return s + getPlaidInvestmentAccountValue(pi);
                        }, 0);
                        const sectionValue = manualValue + plaidValue;

                        const percentOfTotal = investTotalValue > 0 ? (sectionValue / investTotalValue) * 100 : 0;
                        const totalCount = items.length + plaidItems.length;
                        const excludedSourceCount = manualExcludedCount + excludedPlaidCount;
                        const isCollapsed = collapsedInvest[key] ?? true;
                        const hasSingleSource = totalCount === 1 && excludedSourceCount === 0;
                        const showSectionValue = sectionValue > 0 && (isCollapsed || !hasSingleSource);
                        const showManualSummary = sortedManualItems.length > 1 || plaidItems.length > 0;
                        const canRefreshManualBucket = sortedManualItems.some(({ holding }) => String(holding?.symbol || "").trim());
                        return (
                            <div
                                key={key}
                                style={{
                                    padding: 0,
                                    borderBottom: iGroup === enabledInvestments.length - 1 ? "none" : `1px solid ${T.border.subtle}`,
                                }}
                            >
                                {/* Deliberate CategoryRow exception: this bucket header owns a progress strip, badge cluster, and nested holding semantics; forcing it through CategoryRow would make that primitive a catch-all. */}
                                <div
                                    onClick={() => setCollapsedInvest(p => ({ ...p, [key]: !isCollapsed }))}
                                    className="hover-card"
                                    style={{
                                        padding: `14px 18px 14px ${VAULT_ROW_LEFT}px`,
                                        display: "flex",
                                        flexWrap: "wrap",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        cursor: "pointer",
                                        background: vaultColorAlpha(color, "08"),
                                        borderBottom: isCollapsed ? "none" : `1px solid ${T.border.subtle}`,
                                    }}
                                >
                                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                        <span
                                            style={{
                                                fontSize: 11,
                                                fontWeight: 800,
                                                color,
                                                textTransform: "uppercase",
                                                letterSpacing: "0.04em",
                                            }}
                                        >
                                            {label}
                                        </span>
                                        <Badge
                                            variant="outline"
                                            style={{ fontSize: 8, color, borderColor: vaultColorAlpha(color, "40"), padding: "1px 5px" }}
                                        >
                                            {totalCount}
                                        </Badge>
                                        {excludedSourceCount > 0 && (
                                            <Badge
                                                variant="outline"
                                                style={{ fontSize: 8, color: T.status.amber, borderColor: `${T.status.amber}45`, padding: "1px 5px" }}
                                            >
                                                {excludedSourceCount} Not counted
                                            </Badge>
                                        )}
                                        {canRefreshManualBucket && (
                                            <button
                                                type="button"
                                                aria-label={`Refresh ${label} manual holding prices`}
                                                title={refreshingPrices ? "Refreshing prices..." : manualRefreshCooldownLabel}
                                                disabled={refreshingPrices || !manualRefreshStatus.allowed}
                                                className="hover-btn"
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    void handleRefreshPrices();
                                                }}
                                                style={{
                                                    width: 16,
                                                    height: 16,
                                                    minWidth: 16,
                                                    minHeight: 16,
                                                    maxWidth: 16,
                                                    maxHeight: 16,
                                                    flex: "0 0 16px",
                                                    borderRadius: 5,
                                                    border: `1px solid ${(refreshingPrices || !manualRefreshStatus.allowed) ? T.border.subtle : vaultColorAlpha(color, "45")}`,
                                                    background: `${T.bg.card}88`,
                                                    color: (refreshingPrices || !manualRefreshStatus.allowed) ? T.text.muted : color,
                                                    display: "inline-flex",
                                                    alignItems: "center",
                                                    justifyContent: "center",
                                                    padding: 0,
                                                    lineHeight: 0,
                                                    opacity: (refreshingPrices || !manualRefreshStatus.allowed) ? 0.56 : 1,
                                                    cursor: (refreshingPrices || !manualRefreshStatus.allowed) ? "not-allowed" : "pointer",
                                                }}
                                            >
                                                <RefreshCw size={9} strokeWidth={2.4} className={refreshingPrices ? "spin" : ""} />
                                            </button>
                                        )}
                                    </div>
                                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                        {showSectionValue && (
                                            <Mono size={12} weight={800} color={color}>
                                                {fmt(sectionValue)}
                                            </Mono>
                                        )}
                                        {isCollapsed ? (
                                            <ChevronDown size={14} color={T.text.dim} className="chevron-animated" data-open="false" />
                                        ) : (
                                            <ChevronDown size={14} color={T.text.dim} className="chevron-animated" data-open="true" />
                                        )}
                                    </div>
                                    {enabledInvestments.length > 1 && sectionValue > 0 && (
                                        <div
                                            style={{
                                                width: "100%",
                                                height: 2,
                                                background: `${T.border.default}`,
                                                borderRadius: 2,
                                                marginTop: 6,
                                                overflow: "hidden",
                                                display: "flex",
                                            }}
                                        >
                                            <div
                                                style={{
                                                    width: `${percentOfTotal}%`,
                                                    background: color,
                                                    transition: "width 1s cubic-bezier(0.4, 0, 0.2, 1)",
                                                }}
                                            />
                                        </div>
                                    )}
                                </div>
                                <div className="collapse-section" data-collapsed={String(isCollapsed)}>
                                    <div style={{ padding: 0 }}>
                                        {totalCount === 0 ? (
                                            <p style={{ fontSize: 11, color: T.text.muted, textAlign: "center", padding: "6px 0" }}>
                                                No holdings yet.
                                            </p>
                                        ) : (
                                            <>
                                                {plaidItems.map((pi, plaidIndex) => (
                                                    (() => {
                                                        const sourceId = getPlaidInvestmentSourceId(pi);
                                                        const isExcluded = excludedInvestmentSourceIds.has(sourceId);
                                                        const plaidHoldings = Array.isArray(pi.holdings) ? pi.holdings : [];
                                                        const holdingsTotal = plaidHoldings.reduce((sum, holding) => sum + getPlaidHoldingValue(holding), 0);
                                                        const accountValue = getPlaidInvestmentAccountValue(pi);
                                                        const balanceRemainder = accountValue - holdingsTotal;
                                                        const hasHoldings = plaidHoldings.length > 0;
                                                        const holdingsStatus = pi._plaidHoldingsStatus || null;
                                                        const holdingsUnavailable = holdingsStatus === "unavailable";
                                                        const holdingsEmptySynced = holdingsStatus === "empty";
                                                        const isHoldingsExpanded = Boolean(expandedPlaidHoldings[sourceId]);
                                                        const holdingsUpdatedLabel = formatPlaidHoldingsSyncDate(pi._plaidHoldingsLastSync);
                                                        const accountTypeLabel = getInvestmentAccountTypeLabel(pi, label);
                                                        const isLastPlaidRow = plaidIndex === plaidItems.length - 1 && sortedManualItems.length === 0;
                                                        const plaidInstitution = pi.institution || pi.name;
                                                        const plaidVisual = (
                                                            <BrandMark
                                                                identifier={plaidInstitution}
                                                                kind="institution"
                                                                size="sm"
                                                                fallback={plaidInstitution}
                                                                style={{
                                                                    width: VAULT_ROW_ICON_SIZE,
                                                                    height: VAULT_ROW_ICON_SIZE,
                                                                    minWidth: VAULT_ROW_ICON_SIZE,
                                                                    minHeight: VAULT_ROW_ICON_SIZE,
                                                                    borderRadius: 9,
                                                                    background: vaultColorAlpha(color, "15"),
                                                                    border: `1px solid ${vaultColorAlpha(color, "12")}`,
                                                                    boxShadow: "none",
                                                                }}
                                                            />
                                                        );
                                                        return (
                                                    <div
                                                        key={pi.id}
                                                        data-plaid-investment-account-row="true"
                                                        style={{
                                                            position: "relative",
                                                            display: "grid",
                                                            gridTemplateColumns: "minmax(0, 1fr) auto",
                                                            gap: 10,
                                                            alignItems: "start",
                                                            ...vaultLeafRowStyle(isLastPlaidRow),
                                                            paddingTop: 10,
                                                            paddingBottom: 10,
                                                            background: `${T.bg.surface}44`,
                                                        }}
                                                    >
                                                        <div
                                                            data-plaid-investment-account-identity="true"
                                                            style={{
                                                                minWidth: 0,
                                                                display: "grid",
                                                                gridTemplateColumns: `${VAULT_ROW_ICON_SIZE}px minmax(0, 1fr)`,
                                                                columnGap: 10,
                                                                alignItems: "center",
                                                            }}
                                                        >
                                                            {plaidVisual}
                                                            <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
                                                                <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                                    {pi.institution || pi.name}
                                                                </span>
                                                                <span style={{ fontSize: 9.5, color: T.text.dim, fontWeight: 800, letterSpacing: "0.035em", textTransform: "uppercase", lineHeight: 1.1 }}>
                                                                    {accountTypeLabel}
                                                                </span>
                                                            </div>
                                                        </div>
                                                        <div
                                                            data-plaid-investment-account-actions="true"
                                                            style={{
                                                                minWidth: 118,
                                                                display: "grid",
                                                                justifyItems: "end",
                                                                gap: 5,
                                                            }}
                                                        >
                                                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                                                                <Mono size={12} weight={850} color={color}>
                                                                    {fmt(accountValue)}
                                                                </Mono>
                                                                {hasHoldings ? (
                                                                    <button
                                                                        type="button"
                                                                        data-plaid-investment-details-toggle="true"
                                                                        onClick={(e) => {
                                                                            e.preventDefault();
                                                                            e.stopPropagation();
                                                                            setExpandedPlaidHoldings((prev) => ({
                                                                                ...prev,
                                                                                [sourceId]: !prev[sourceId],
                                                                            }));
                                                                        }}
                                                                        aria-expanded={isHoldingsExpanded}
                                                                        aria-label={`${isHoldingsExpanded ? "Hide" : "Show"} details for ${pi.institution || pi.name}`}
                                                                        style={{
                                                                            minHeight: 20,
                                                                            borderRadius: 0,
                                                                            border: "none",
                                                                            borderBottom: `1px solid ${vaultColorAlpha(color, isHoldingsExpanded ? "88" : "4A")}`,
                                                                            background: "transparent",
                                                                            color,
                                                                            cursor: "pointer",
                                                                            fontSize: 8.5,
                                                                            fontWeight: 850,
                                                                            letterSpacing: "0.04em",
                                                                            textTransform: "uppercase",
                                                                            padding: "1px 0",
                                                                            display: "inline-flex",
                                                                            alignItems: "center",
                                                                            justifyContent: "center",
                                                                            gap: 4,
                                                                            whiteSpace: "nowrap",
                                                                        }}
                                                                    >
                                                                        Details
                                                                        <ChevronDown
                                                                            size={11}
                                                                            color={color}
                                                                            className="chevron-animated"
                                                                            data-open={String(isHoldingsExpanded)}
                                                                        />
                                                                    </button>
                                                                ) : (
                                                                    <span style={investmentStatusChipStyle(holdingsUnavailable ? T.status.amber : T.status.green)}>
                                                                        {holdingsUnavailable ? "Reconnect" : holdingsEmptySynced ? "No positions" : "Balance only"}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <span style={{ fontSize: 8.5, color: T.text.muted, textAlign: "right", lineHeight: 1.3, maxWidth: 170 }}>
                                                                {hasHoldings
                                                                    ? `${plaidHoldings.length} ${plaidHoldings.length === 1 ? "position" : "positions"}${holdingsUpdatedLabel ? ` · updated ${holdingsUpdatedLabel}` : ""}`
                                                                    : holdingsUnavailable
                                                                        ? (pi._plaidHoldingsUnavailableReason || "Reconnect to enable positions.")
                                                                        : holdingsEmptySynced
                                                                            ? `No positions returned${holdingsUpdatedLabel ? ` · checked ${holdingsUpdatedLabel}` : ""}`
                                                                            : "Sync to load holdings detail"}
                                                            </span>
                                                            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
                                                                <span style={investmentStatusChipStyle(color, isExcluded)}>
                                                                    {isExcluded ? "Not counted" : "Counted"}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.preventDefault();
                                                                        e.stopPropagation();
                                                                        setFinancialConfig((prev: CatalystCashConfig) =>
                                                                            setInvestmentSourceExcluded(prev, sourceId, !isExcluded) as CatalystCashConfig
                                                                        );
                                                                    }}
                                                                    aria-label={`${isExcluded ? "Count" : "Stop counting"} ${pi.name} in investment totals`}
                                                                    style={investmentActionButtonStyle(color, isExcluded)}
                                                                >
                                                                    {isExcluded ? "Include" : "Exclude"}
                                                                </button>
                                                            </div>
                                                        </div>
                                                        {hasHoldings && isHoldingsExpanded && (
                                                            <div
                                                                data-plaid-investment-holdings-panel="true"
                                                                style={{
                                                                    gridColumn: "1 / -1",
                                                                    marginTop: 6,
                                                                    padding: "8px 0",
                                                                    borderRadius: 0,
                                                                    borderTop: `1px solid ${vaultColorAlpha(color, "28")}`,
                                                                    borderBottom: `1px solid ${T.border.subtle}`,
                                                                    background: "transparent",
                                                                    display: "flex",
                                                                    flexDirection: "column",
                                                                    gap: 0,
                                                                    maxHeight: 260,
                                                                    overflowY: "auto",
                                                                }}
                                                            >
                                                                {plaidHoldings.map((holding) => {
                                                                    const value = getPlaidHoldingValue(holding);
                                                                    const units = Number(holding.quantity);
                                                                    const unitLabel = Number.isFinite(units) ? units.toLocaleString(undefined, { maximumFractionDigits: 4 }) : null;
                                                                    return (
                                                                        <div
                                                                            key={holding.id}
                                                                            style={{
                                                                                display: "grid",
                                                                                gridTemplateColumns: isCryptoSection ? "24px minmax(0, 1fr) auto" : "minmax(0, 1fr) auto",
                                                                                alignItems: "center",
                                                                                gap: 10,
                                                                                padding: "6px 0",
                                                                                borderBottom: `1px solid ${vaultColorAlpha(T.border.subtle, "36")}`,
                                                                            }}
                                                                        >
                                                                            {isCryptoSection ? (
                                                                                <BrandMark
                                                                                    identifier={holding.symbol || holding.name || "Asset"}
                                                                                    kind="asset"
                                                                                    size="sm"
                                                                                    fallback={holding.symbol || holding.name || "Asset"}
                                                                                    style={{
                                                                                        width: 24,
                                                                                        height: 24,
                                                                                        minWidth: 24,
                                                                                        minHeight: 24,
                                                                                        borderRadius: 8,
                                                                                        background: vaultColorAlpha(color, "13"),
                                                                                        border: `1px solid ${vaultColorAlpha(color, "10")}`,
                                                                                        boxShadow: "none",
                                                                                    }}
                                                                                />
                                                                            ) : null}
                                                                            <div style={{ minWidth: 0 }}>
                                                                                <div style={{ fontSize: 10, fontWeight: 750, color: T.text.primary, overflowWrap: "anywhere" }}>
                                                                                    {holding.symbol || holding.name || "Holding"}
                                                                                </div>
                                                                                <div style={{ fontSize: 8.5, color: T.text.dim, overflowWrap: "anywhere" }}>
                                                                                    {holding.symbol && holding.name ? holding.name : (holding.type || "Position")}
                                                                                    {unitLabel ? ` · ${unitLabel} shares` : ""}
                                                                                </div>
                                                                            </div>
                                                                            <Mono size={10} weight={800} color={color}>
                                                                                {fmt(value)}
                                                                            </Mono>
                                                                        </div>
                                                                    );
                                                                })}
                                                                {Math.abs(balanceRemainder) > 1 && (
                                                                    <div
                                                                        style={{
                                                                            display: "grid",
                                                                            gridTemplateColumns: "minmax(0, 1fr) auto",
                                                                            alignItems: "center",
                                                                            gap: 10,
                                                                            paddingTop: 6,
                                                                        }}
                                                                    >
                                                                        <div style={{ minWidth: 0 }}>
                                                                            <div style={{ fontSize: 10, fontWeight: 750, color: T.text.primary }}>
                                                                                Cash / unclassified
                                                                            </div>
                                                                            <div style={{ fontSize: 8.5, color: T.text.dim }}>
                                                                                Difference between Plaid account balance and reported positions.
                                                                            </div>
                                                                        </div>
                                                                        <Mono size={10} weight={800} color={T.text.muted}>
                                                                            {fmt(balanceRemainder)}
                                                                        </Mono>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                        );
                                                    })()
                                                ))}
                                                {showManualSummary && sortedManualItems.length > 0 && (
                                                    <div
                                                        style={{
                                                            padding: `9px 18px 9px ${VAULT_ROW_LEFT}px`,
                                                            borderBottom: `1px solid ${T.border.subtle}`,
                                                            background: vaultColorAlpha(color, "07"),
                                                        }}
                                                    >
                                                        <div
                                                            style={{
                                                                display: "grid",
                                                                gridTemplateColumns: "minmax(0, 1fr) auto",
                                                                alignItems: "center",
                                                                gap: 10,
                                                            }}
                                                        >
                                                            <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                                                <span style={{ fontSize: 10, fontWeight: 850, color, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                                                    Manual positions
                                                                </span>
                                                                <span style={{ fontSize: 9, color: T.text.dim, fontWeight: 700 }}>
                                                                    {sortedManualItems.length} {sortedManualItems.length === 1 ? "holding" : "holdings"} · {manualExcludedCount} excluded
                                                                </span>
                                                            </div>
                                                            <div style={{ display: "flex", alignItems: "baseline", gap: 6, justifyContent: "flex-end" }}>
                                                                <Mono size={11} weight={850} color={color}>
                                                                    {fmt(manualValue)}
                                                                </Mono>
                                                                <div style={{ fontSize: 8.5, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.04em", fontWeight: 750 }}>
                                                                    Visible
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                                {sortedManualItems.map(({ holding: h, originalIndex }, i) => {
                                                        const price = investPrices[h.symbol];
                                                        const holdingValue = getManualHoldingValue(h);
                                                        const hasManualValue = Number.isFinite(Number(h?.manualValue ?? (h as { value?: unknown })?.value));
                                                        const refreshedPrice = Number(price?.price);
                                                        const hasRefreshedValue = Number.isFinite(refreshedPrice) && refreshedPrice > 0 && (Number(h?.shares) || 0) > 0;
                                                        const sourceId = getManualHoldingSourceId(key, h);
                                                        const holdingExcluded = isManualHoldingExcluded(excludedInvestmentSourceIdsList, key, h);
	                                                        const editKey = `${key}:${h.id || originalIndex}`;
	                                                        const isEditing = editingHoldingKey === editKey;
	                                                        if (!isEditing) {
	                                                            const displaySymbol = h.symbol?.replace("-USD", "") || "Holding";
	                                                            const holdingTitle = (
	                                                                <div style={{ display: "flex", alignItems: "baseline", gap: 7, minWidth: 0, flexWrap: "wrap" }}>
	                                                                    <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.05, overflowWrap: "anywhere" }}>
	                                                                        {displaySymbol}
	                                                                    </span>
	                                                                    {hasRefreshedValue && typeof price?.changePct === "number" && (
	                                                                        <span
	                                                                            style={{
	                                                                                fontSize: 8.5,
	                                                                                fontFamily: T.font.mono,
	                                                                                fontWeight: 800,
	                                                                                color: price.changePct >= 0 ? T.status.green : T.status.red,
	                                                                            }}
	                                                                        >
	                                                                            {price.changePct >= 0 ? "+" : ""}
	                                                                            {price.changePct.toFixed(1)}%
	                                                                        </span>
	                                                                    )}
	                                                                </div>
	                                                            );
	                                                            const holdingMeta = (
	                                                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
	                                                                    <span style={{ fontSize: 9, color: T.text.dim, fontWeight: 750, letterSpacing: "0.02em", textTransform: "uppercase" }}>
	                                                                        {key === "crypto" ? `${h.shares} units` : `${h.shares} sh`}
	                                                                    </span>
	                                                                    {hasManualValue && !hasRefreshedValue && (
	                                                                        <span style={{ fontSize: 8, color: T.text.dim, fontWeight: 750, textTransform: "uppercase", letterSpacing: "0.04em" }}>
	                                                                            Manual
	                                                                        </span>
	                                                                    )}
	                                                                    <span style={investmentStatusChipStyle(color, holdingExcluded)}>
	                                                                        {holdingExcluded ? "Not counted" : "Counted"}
	                                                                    </span>
	                                                                </div>
	                                                            );
	                                                            const holdingValueNode = (
	                                                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "flex-end", minWidth: 160 }}>
	                                                                    {holdingValue > 0 ? (
	                                                                        <Mono size={12} weight={850} color={color}>
	                                                                            {fmt(holdingValue)}
	                                                                        </Mono>
	                                                                    ) : (
	                                                                        <Mono size={10} color={T.text.muted}>
	                                                                            —
	                                                                        </Mono>
	                                                                    )}
	                                                                        <button
	                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.preventDefault();
                                                                                e.stopPropagation();
                                                                                setFinancialConfig((prev: CatalystCashConfig) =>
                                                                                    setInvestmentSourceExcluded(prev, sourceId, !holdingExcluded) as CatalystCashConfig
                                                                                );
                                                                            }}
                                                                            aria-label={`${holdingExcluded ? "Count" : "Stop counting"} ${h.symbol} in investment totals`}
                                                                            style={investmentActionButtonStyle(color, holdingExcluded)}
	                                                                        >
	                                                                            {holdingExcluded ? "Include" : "Exclude"}
	                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.preventDefault();
                                                                                e.stopPropagation();
                                                                                setEditingHoldingKey(editKey);
                                                                                setEditHoldingForm({
                                                                                    symbol: h.symbol?.replace("-USD", "") || "",
                                                                                    shares: String(h.shares ?? ""),
                                                                                    manualValue: h.manualValue == null && (h as { value?: unknown })?.value == null ? "" : String(h.manualValue ?? (h as { value?: unknown })?.value),
                                                                                });
                                                                            }}
                                                                            style={{
                                                                                width: 24,
                                                                                height: 24,
                                                                                borderRadius: T.radius.md,
                                                                                border: "none",
                                                                                background: "transparent",
                                                                                color: T.text.dim,
                                                                                cursor: "pointer",
                                                                                display: "flex",
                                                                                alignItems: "center",
                                                                                justifyContent: "center",
                                                                            }}
                                                                        >
                                                                            <Edit3 size={11} />
                                                                        </button>
                                                                        <button type="button"
                                                                            onClick={(e) => {
                                                                                e.preventDefault();
                                                                                e.stopPropagation();
                                                                                if (window.confirm(`Delete ${h.symbol}?`)) {
                                                                                    setFinancialConfig((prev: CatalystCashConfig) => {
                                                                                        const cur = prev?.holdings || {};
                                                                                        const updated = (cur[key] || []).filter((holding, idx) =>
                                                                                            h?.id ? holding?.id !== h.id : idx !== originalIndex
                                                                                        );
                                                                                        return markManualHoldingDeleted({
                                                                                            ...prev,
                                                                                            holdings: { ...cur, [key]: updated },
                                                                                        }, key, h) as CatalystCashConfig;
                                                                                    });
                                                                                }
                                                                            }}
                                                                            style={{
                                                                                width: 24,
                                                                                height: 24,
                                                                                borderRadius: T.radius.md,
                                                                                border: "none",
                                                                                background: "transparent",
                                                                                color: T.text.dim,
                                                                                cursor: "pointer",
                                                                                display: "flex",
                                                                                alignItems: "center",
                                                                                justifyContent: "center",
                                                                            }}
	                                                                        >
	                                                                            <Trash2 size={11} />
	                                                                        </button>
	                                                                </div>
	                                                            );

	                                                            return (
	                                                                <FinancialRow
	                                                                    key={h.id || `${h.symbol}-${originalIndex}`}
	                                                                    variant="flat"
	                                                                    density="compact"
	                                                                    title={holdingTitle}
	                                                                    meta={holdingMeta}
	                                                                    value={holdingValueNode}
	                                                                    style={{
	                                                                        position: "relative",
                                                                        ...vaultLeafRowStyle(i === sortedManualItems.length - 1),
	                                                                        background: "transparent",
	                                                                    }}
	                                                                    gridStyle={{
	                                                                        gridTemplateColumns: "minmax(0, 1fr) auto",
	                                                                        alignItems: "center",
	                                                                        columnGap: 8,
	                                                                        rowGap: 2,
	                                                                    }}
	                                                                    valueStyle={{ gridRow: "1 / 3" }}
	                                                                />
	                                                            );
                                                        }
                                                        return (
                                                            <div
                                                                key={h.id || `${h.symbol}-${originalIndex}`}
                                                                style={investmentRowStyle(i === sortedManualItems.length - 1)}
                                                            >
                                                                {(
                                                                    <div
                                                                        style={{
                                                                            display: "grid",
                                                                            gridTemplateColumns: "minmax(0, 1fr)",
                                                                            gap: 8,
                                                                            padding: "8px 0",
                                                                        }}
                                                                    >
                                                                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                                                            <input
                                                                                value={editHoldingForm.symbol}
                                                                                onChange={(e) => setEditHoldingForm(p => ({ ...p, symbol: e.target.value.toUpperCase() }))}
                                                                                placeholder="Ticker"
                                                                                aria-label="Investment ticker"
                                                                                style={{ minWidth: 0, fontSize: 12, padding: "8px 10px", borderRadius: T.radius.sm, border: `1px solid ${T.border.default}`, background: T.bg.elevated, color: T.text.primary, fontFamily: T.font.mono, outline: "none" }}
                                                                            />
                                                                            <input
                                                                                type="text"
                                                                                inputMode="decimal"
                                                                                pattern="[0-9]*[.,]?[0-9]*"
                                                                                enterKeyHint="done"
                                                                                value={editHoldingForm.shares}
                                                                                onChange={(e) => setEditHoldingForm(p => ({ ...p, shares: e.target.value }))}
                                                                                placeholder={key === "crypto" ? "Units" : "Shares"}
                                                                                aria-label={key === "crypto" ? "Investment units" : "Investment shares"}
                                                                                style={{ minWidth: 0, fontSize: 12, padding: "8px 10px", borderRadius: T.radius.sm, border: `1px solid ${T.border.default}`, background: T.bg.elevated, color: T.text.primary, fontFamily: T.font.mono, outline: "none" }}
                                                                            />
                                                                        </div>
                                                                        <input
                                                                            type="text"
                                                                            inputMode="decimal"
                                                                            pattern="[0-9]*[.,]?[0-9]*"
                                                                            enterKeyHint="done"
                                                                            value={editHoldingForm.manualValue}
                                                                            onChange={(e) => setEditHoldingForm(p => ({ ...p, manualValue: e.target.value }))}
                                                                            placeholder="Current value"
                                                                            aria-label="Investment current value"
                                                                            style={{ width: "100%", fontSize: 12, padding: "8px 10px", borderRadius: T.radius.sm, border: `1px solid ${T.border.default}`, background: T.bg.elevated, color: T.text.primary, fontFamily: T.font.mono, outline: "none", boxSizing: "border-box" }}
                                                                        />
                                                                        <div style={{ display: "flex", gap: 8 }}>
                                                                            <button
                                                                                type="button"
                                                                onClick={(e) => {
                                                                                    e.preventDefault();
                                                                                    e.stopPropagation();
                                                                                    const nextSymbol = editHoldingForm.symbol.trim().toUpperCase();
                                                                                    if (!nextSymbol) return;
                                                                                    setFinancialConfig((prev: CatalystCashConfig) => {
                                                                                        const cur = prev?.holdings || {};
                                                                                        const updated = (cur[key] || []).map((holding, idx) => {
                                                                                            const isMatch = h?.id ? holding?.id === h.id : idx === originalIndex;
                                                                                            if (!isMatch) return holding;
                                                                                            const manualValue = editHoldingForm.manualValue === "" ? null : parseFloat(editHoldingForm.manualValue) || 0;
                                                                                            return {
                                                                                                ...holding,
                                                                                                symbol: nextSymbol.replace("-USD", "") + (key === "crypto" ? "-USD" : ""),
                                                                                                shares: editHoldingForm.shares === "" ? 0 : parseFloat(editHoldingForm.shares) || 0,
                                                                                                manualValue,
                                                                                            };
                                                                                        });
                                                                                        return { ...prev, holdings: { ...cur, [key]: updated } };
                                                                                    });
                                                                                    setEditingHoldingKey(null);
                                                                                }}
                                                                                style={{ flex: 1, padding: 8, borderRadius: T.radius.sm, border: "none", background: vaultColorAlpha(color, "18"), color, fontSize: 11, fontWeight: 800, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}
                                                                            >
                                                                                <Check size={13} /> Save
                                                                            </button>
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.preventDefault();
                                                                                    e.stopPropagation();
                                                                                    setEditingHoldingKey(null);
                                                                                }}
                                                                                style={{ flex: 1, padding: 8, borderRadius: T.radius.sm, border: `1px solid ${T.border.default}`, background: "transparent", color: T.text.dim, fontSize: 11, cursor: "pointer", fontWeight: 700 }}
                                                                            >
                                                                                Cancel
                                                                            </button>
                                                                        </div>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
