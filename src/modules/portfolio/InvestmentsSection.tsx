  import type { Dispatch,SetStateAction } from "react";
  import { Fragment,useCallback,useEffect,useMemo,useState } from "react";
  import { Cell,Pie,PieChart,ResponsiveContainer } from "recharts";
  import type { CatalystCashConfig,InvestmentBucket,InvestmentHolding,InvestmentHoldings,MarketPriceMap,PlaidInvestmentAccount } from "../../types/index.js";
  import BrandMark from "../components/BrandMark.js";
  import FinancialRow from "../components/FinancialRow.js";
  import { T } from "../constants.js";
  import { Mono } from "../components.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import {
    getManualHoldingSourceId,
    getPlaidInvestmentSourceId,
    isManualHoldingExcluded,
    markManualHoldingDeleted,
    setInvestmentSourceExcluded,
  } from "../investmentHoldings.js";
  import { Check,ChevronDown,Edit3,RefreshCw,Trash2,TrendingUp } from "../icons";
  import { usePrivacyMode } from "../privacyDisplay.js";
  import { Badge } from "../ui.js";
  import { SECTION_TONES } from "../sectionFrame.js";
  import { formatPortfolioMoney } from "./display.js";
  import ManualEntryDialog from "./ManualEntryDialog.js";
  import {
    buildInvestmentAllocation,
    buildInvestmentSourceIds,
    formatAllocationPercent,
    formatPlaidHoldingsSyncDate,
    getInvestmentAccountTypeLabel,
    getInvestmentTotalValue,
    getManualHoldingValue,
    getPlaidHoldingValue,
    getPlaidInvestmentAccountValue,
    getPlaidInvestmentBucket,
    type InvestmentAllocationEntry,
    type InvestmentSectionMeta,
  } from "./investments/model.js";
  import type { PortfolioCollapsedSections } from "./types.js";
  import { CategoryRow } from "./CategoryRow.js";
  import {
    ManualAffixField,
    ManualEntrySection,
    ManualEntrySurface,
    ManualField,
    ManualFieldGrid,
    manualEntryDialogSurfaceStyle,
    manualEntryMonoInputStyle,
    manualEntryPrimaryActionStyle,
    manualEntrySecondaryActionStyle,
  } from "./manualEntry.js";
  import {
    VAULT_ROW_ICON_SIZE,
    VAULT_ROW_LEFT,
    vaultColorAlpha,
    vaultLeafRowStyle,
    vaultMetricPillStyle,
    vaultSectionFrameStyle,
  } from "./vaultHeaderStyles.js";

const loadMarketData = () => import("../marketData.js");

function getAllocationPalette() {
    // Fixed categorical order, CVD-validated on the dark card surface
    // (worst adjacent-pair deutan ΔE 20.8). status.purple is excluded: it is
    // the same hex as accent.primary, so a 5-bucket portfolio would repeat
    // slice colors.
    return [
        T.accent.primary,
        T.accent.emerald,
        T.status.amber,
        T.accent.teal,
        T.status.red,
        T.status.blue,
    ];
}

// The exact total lives in the section-header pill beside the chart, so the
// donut hole shows a compact figure that always fits the 68px hole.
function formatCompactInvestedTotal(value: number, privacyMode: boolean) {
    if (privacyMode) return "$••••";
    if (value >= 100000) return `$${Math.round(value / 1000)}k`;
    return `$${Math.round(value).toLocaleString("en-US")}`;
}

/**
 * Allocation breakdown of investments by account type. Built only from values
 * already shown in the list (manual holdings + Plaid balances), so it is
 * accurate today and never implies a performance trend the app cannot support.
 */
function InvestmentAllocationChart({
    allocation,
    total,
    privacyMode,
}: {
    allocation: InvestmentAllocationEntry[];
    total: number;
    privacyMode: boolean;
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
    const visibleSlices = expanded ? slices : slices.slice(0, 3);

    const trackColor = vaultColorAlpha(T.text.secondary, T._mode === "light" ? "1C" : "14");

    return (
        <div
            data-vault-allocation-chart="investments"
            style={{
                display: "flex",
                alignItems: "center",
                gap: 14,
                margin: "10px 14px 12px",
                padding: "12px 14px",
                borderRadius: 10,
                border: `1px solid ${vaultColorAlpha(T.border.subtle, "8C")}`,
                background: T._mode === "light" ? T.bg.surface : vaultColorAlpha(T.bg.surface, "55"),
            }}
        >
            <div style={{ position: "relative", width: 88, height: 88, flexShrink: 0 }} aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                        <Pie
                            data={[{ key: "track", value: 1 }]}
                            dataKey="value"
                            innerRadius={34}
                            outerRadius={43}
                            stroke="none"
                            isAnimationActive={false}
                        >
                            <Cell fill={trackColor} />
                        </Pie>
                        <Pie
                            data={slices}
                            dataKey="value"
                            nameKey="label"
                            innerRadius={34}
                            outerRadius={43}
                            paddingAngle={slices.length > 1 ? 3 : 0}
                            cornerRadius={3}
                            stroke="none"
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
                        inset: 0,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        pointerEvents: "none",
                    }}
                >
                    <div style={{ fontSize: 7, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em" }}>
                        Invested
                    </div>
                    <div style={{ fontFamily: T.font.mono, fontSize: 11.5, fontWeight: 900, color: T.text.primary, lineHeight: 1.1, marginTop: 1, fontVariantNumeric: "tabular-nums" }}>
                        {formatCompactInvestedTotal(total, privacyMode)}
                    </div>
                </div>
            </div>

            <div style={{ flex: 1, minWidth: 0, display: "grid", gap: 7, alignContent: "center" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ fontSize: 9.5, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em" }}>
                        Allocation
                    </div>
                    <button
                        type="button"
                        onClick={() => setExpanded((prev) => !prev)}
                        aria-expanded={expanded}
                        style={{
                            height: 20,
                            minHeight: 20,
                            border: "none",
                            borderRadius: 0,
                            background: "transparent",
                            color: T.text.dim,
                            fontSize: 9,
                            fontWeight: 850,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                            padding: 0,
                            fontFamily: T.font.mono,
                            textTransform: "uppercase",
                            letterSpacing: "0.05em",
                        }}
                    >
                        {expanded ? "Less" : "More"}
                        <ChevronDown size={11} style={{ transform: expanded ? "rotate(180deg)" : "none", transition: "transform 120ms ease" }} />
                    </button>
                </div>
                {/* One shared grid so the label, bar, and percent columns align
                    across every row (per-row grids would stagger the bars). */}
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: expanded ? "8px auto minmax(24px, 1fr) auto minmax(58px, auto)" : "8px auto minmax(24px, 1fr) auto",
                        columnGap: 8,
                        rowGap: 6,
                        alignItems: "center",
                    }}
                >
                    {visibleSlices.map((slice) => (
                        <Fragment key={slice.key}>
                            <span
                                style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: 999,
                                    background: slice.fill,
                                    flexShrink: 0,
                                }}
                            />
                            <span style={{ minWidth: 0, maxWidth: 104, color: T.text.secondary, fontSize: 11.5, fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {slice.label}
                            </span>
                            <span style={{ minWidth: 24, height: 3, borderRadius: 999, overflow: "hidden", background: trackColor }}>
                                <span
                                    style={{
                                        display: "block",
                                        width: `${Math.max(2, Math.min(100, slice.pct))}%`,
                                        height: "100%",
                                        borderRadius: 999,
                                        background: slice.fill,
                                    }}
                                />
                            </span>
                            <span style={{ fontWeight: 900, color: T.text.primary, fontVariantNumeric: "tabular-nums", fontSize: 11.5, textAlign: "right", minWidth: 34 }}>
                                {formatAllocationPercent(slice.pct)}
                            </span>
                            {expanded ? (
                                <span style={{ color: T.text.dim, fontVariantNumeric: "tabular-nums", textAlign: "right", fontFamily: T.font.mono, fontSize: 10, fontWeight: 760 }}>
                                    {formatPortfolioMoney(Math.round(slice.value), privacyMode)}
                                </span>
                            ) : null}
                        </Fragment>
                    ))}
                </div>
                {!expanded && slices.length > 3 ? (
                    <div style={{ fontSize: 9.5, color: T.text.dim, fontWeight: 760, fontFamily: T.font.mono }}>
                        +{slices.length - 3} more sources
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

export default function InvestmentsSection({ collapsedSections, setCollapsedSections }: InvestmentsSectionProps) {
    const { financialConfig, setFinancialConfig } = useSettings();
    const { marketPrices, setMarketPrices } = usePortfolio();
    const privacyMode = usePrivacyMode();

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
            return getPlaidInvestmentBucket(pi) === bucket;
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
        return buildInvestmentSourceIds(enabledInvestments, holdings, financialConfig?.plaidInvestments || []);
    }, [enabledInvestments, financialConfig?.plaidInvestments, holdings]);

    const notCountedInvestmentSourceCount = useMemo(
        () => investmentSourceIds.filter((sourceId) => excludedInvestmentSourceIds.has(sourceId)).length,
        [excludedInvestmentSourceIds, investmentSourceIds]
    );
    // Per-bucket value, reusing the exact same manual + Plaid math as the grand
    // total below so the allocation chart can never disagree with the list.
    const investmentAllocation = useMemo(() => {
        return buildInvestmentAllocation(enabledInvestments, holdings, financialConfig?.plaidInvestments || [], investPrices);
    }, [enabledInvestments, holdings, financialConfig?.plaidInvestments, investPrices]);

    const investTotalValue = useMemo(
        () => getInvestmentTotalValue(investmentAllocation),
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
                balance={formatPortfolioMoney(Math.round(investTotalValue), privacyMode)}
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
                            privacyMode={privacyMode}
                        />
                    )}
                    {enabledInvestments.map(({ key, label, color }, iGroup) => {
                        const isCryptoSection = key === "crypto";
                        const items = holdings[key] || [];
                        const sortedManualItems = items
                            .map((holding, originalIndex) => ({ holding, originalIndex }))
                            .sort((left, right) => (left.holding.symbol || "").localeCompare(right.holding.symbol || ""));
                        const plaidItems = (financialConfig?.plaidInvestments || [])
                            .filter((pi: PlaidInvestmentAccount) => getPlaidInvestmentBucket(pi) === key)
                            .sort((left: PlaidInvestmentAccount, right: PlaidInvestmentAccount) => {
                                const instCmp = (left.institution || "").localeCompare(right.institution || "");
                                return instCmp !== 0 ? instCmp : (left.name || "").localeCompare(right.name || "");
                            });
                        const manualExcludedCount = sortedManualItems.filter(({ holding }) =>
                          isManualHoldingExcluded(excludedInvestmentSourceIdsList, key, holding)
                        ).length;
                        const excludedPlaidCount = plaidItems.filter((pi) => excludedInvestmentSourceIds.has(getPlaidInvestmentSourceId(pi))).length;

                        const manualValue = items.reduce((s, h) => {
                            return s + getManualHoldingValue(h, investPrices);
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
                                                {formatPortfolioMoney(sectionValue, privacyMode)}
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
                                                                    {formatPortfolioMoney(accountValue, privacyMode)}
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
                                                                                {formatPortfolioMoney(value, privacyMode)}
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
                                                                            {formatPortfolioMoney(balanceRemainder, privacyMode)}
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
                                                                    {formatPortfolioMoney(manualValue, privacyMode)}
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
                                                        const holdingValue = getManualHoldingValue(h, investPrices);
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
	                                                                            {formatPortfolioMoney(holdingValue, privacyMode)}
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
                                                                                minHeight: 24,
                                                                                minWidth: 24,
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
                                                                                minHeight: 24,
                                                                                minWidth: 24,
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
                                                                <ManualEntryDialog
                                                                    open
                                                                    onClose={() => setEditingHoldingKey(null)}
                                                                    eyebrow="Manual holding"
                                                                    title={`Edit ${h.symbol?.replace("-USD", "") || "holding"}`}
                                                                    description="Use shares for market pricing, or enter a current value when you want full control."
                                                                    accent={color}
                                                                >
                                                                <ManualEntrySurface compact style={manualEntryDialogSurfaceStyle}>
                                                                    <ManualEntrySection label="Position details" description="Ticker and quantity identify what you own." accent={color}>
                                                                        <div style={{ display: "grid", gap: 12, padding: 14 }}>
                                                                            <ManualFieldGrid>
                                                                                <ManualField label="Ticker or symbol">
                                                                                    <input
                                                                                        value={editHoldingForm.symbol}
                                                                                        onChange={(e) => setEditHoldingForm(p => ({ ...p, symbol: e.target.value.toUpperCase() }))}
                                                                                        placeholder="VTI"
                                                                                        aria-label="Investment ticker"
                                                                                        style={manualEntryMonoInputStyle}
                                                                                    />
                                                                                </ManualField>
                                                                                <ManualField label={key === "crypto" ? "Units" : "Shares"}>
                                                                                    <input
                                                                                        type="text"
                                                                                        inputMode="decimal"
                                                                                        pattern="[0-9]*[.,]?[0-9]*"
                                                                                        enterKeyHint="done"
                                                                                        value={editHoldingForm.shares}
                                                                                        onChange={(e) => setEditHoldingForm(p => ({ ...p, shares: e.target.value }))}
                                                                                        placeholder="0.00"
                                                                                        aria-label={key === "crypto" ? "Investment units" : "Investment shares"}
                                                                                        style={manualEntryMonoInputStyle}
                                                                                    />
                                                                                </ManualField>
                                                                            </ManualFieldGrid>
                                                                            <ManualField label="Current value" hint="Optional manual override">
                                                                                <ManualAffixField prefix="$">
                                                                                    <input
                                                                                        type="text"
                                                                                        inputMode="decimal"
                                                                                        pattern="[0-9]*[.,]?[0-9]*"
                                                                                        enterKeyHint="done"
                                                                                        value={editHoldingForm.manualValue}
                                                                                        onChange={(e) => setEditHoldingForm(p => ({ ...p, manualValue: e.target.value }))}
                                                                                        placeholder="0.00"
                                                                                        aria-label="Investment current value"
                                                                                        style={{ ...manualEntryMonoInputStyle, paddingLeft: 32 }}
                                                                                    />
                                                                                </ManualAffixField>
                                                                            </ManualField>
                                                                        </div>
                                                                    </ManualEntrySection>
                                                                    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8 }}>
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
                                                                                style={{ ...manualEntryPrimaryActionStyle(color), minWidth: 0 }}
                                                                            >
                                                                                <Check size={13} /> Save holding
                                                                            </button>
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.preventDefault();
                                                                                    e.stopPropagation();
                                                                                    setEditingHoldingKey(null);
                                                                                }}
                                                                                style={manualEntrySecondaryActionStyle}
                                                                            >
                                                                                Cancel
                                                                            </button>
                                                                    </div>
                                                                </ManualEntrySurface>
                                                                </ManualEntryDialog>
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
