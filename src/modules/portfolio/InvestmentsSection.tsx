  import type { Dispatch,SetStateAction } from "react";
  import { useCallback,useEffect,useMemo,useState } from "react";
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
    setInvestmentSourceExcluded,
  } from "../investmentHoldings.js";
  import { Check,ChevronDown,Edit3,RefreshCw,Trash2,TrendingUp } from "../icons";
  import { Badge } from "../ui.js";
  import { fmt } from "../utils.js";
  import type { PortfolioCollapsedSections } from "./types.js";
  import { CategoryRow } from "./CategoryRow.js";
  import {
    vaultAssetHeaderAccent,
    vaultMetricPillStyle,
    vaultSectionFrameStyle,
  } from "./vaultHeaderStyles.js";

const loadMarketData = () => import("../marketData.js");
const loadPlaidSync = () => import("../plaid.js");

function getPlaidHoldingValue(holding: PlaidInvestmentHolding) {
    const value = Number(holding?.value);
    if (Number.isFinite(value)) return value;
    const quantity = Number(holding?.quantity);
    const price = Number(holding?.price);
    if (Number.isFinite(quantity) && Number.isFinite(price)) return quantity * price;
    return 0;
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
    const assetAccent = vaultAssetHeaderAccent();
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
            return pi.bucket === bucket;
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
    const [syncingHoldings, setSyncingHoldings] = useState(false);
    const [holdingsSyncMessage, setHoldingsSyncMessage] = useState<string | null>(null);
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
        const manualValue = Number(holding?.manualValue ?? (holding as { value?: unknown })?.value);
        if (Number.isFinite(manualValue) && manualValue >= 0) return manualValue;
        const price = investPrices[holding?.symbol]?.price || 0;
        return price * (Number(holding?.shares) || 0);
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

    const plaidInvestmentCount = useMemo(
        () => (financialConfig?.plaidInvestments || []).length,
        [financialConfig?.plaidInvestments]
    );

    const handleSyncPlaidHoldings = useCallback(async () => {
        if (syncingHoldings || plaidInvestmentCount === 0) return;
        setSyncingHoldings(true);
        setHoldingsSyncMessage(null);
        try {
            const { fetchInvestmentHoldings, mergeInvestmentHoldingsIntoPlaidInvestments } = await loadPlaidSync();
            const result = await fetchInvestmentHoldings();
            const currentInvestments = financialConfig?.plaidInvestments || [];
            const previewInvestments = mergeInvestmentHoldingsIntoPlaidInvestments(currentInvestments, result);
            const updatedAccounts = previewInvestments.filter((account: PlaidInvestmentAccount, index: number) => account !== currentInvestments[index]).length;
            setFinancialConfig((prev: CatalystCashConfig) => {
                const base = prev || ({} as CatalystCashConfig);
                return {
                    ...base,
                    plaidInvestments: mergeInvestmentHoldingsIntoPlaidInvestments(base.plaidInvestments || [], result),
                };
            });

            const failedCount = Array.isArray(result?.failedItems) ? result.failedItems.length : 0;
            const refreshedCount = Array.isArray(result?.refreshedItemIds) ? result.refreshedItemIds.length : 0;
            const cachedCount = Array.isArray(result?.cachedItemIds) ? result.cachedItemIds.length : 0;
            if (failedCount > 0 && updatedAccounts === 0) {
                setHoldingsSyncMessage("Holdings need investment permission for one or more institutions.");
            } else if (updatedAccounts > 0) {
                setHoldingsSyncMessage(`${updatedAccounts} account ${updatedAccounts === 1 ? "breakdown" : "breakdowns"} updated.`);
            } else if (refreshedCount + cachedCount > 0) {
                setHoldingsSyncMessage("Plaid did not return holdings for these investment accounts yet.");
            } else {
                setHoldingsSyncMessage("No investment holdings were available.");
            }
        } catch (error) {
            const payload = (error as { payload?: { error?: string; message?: string } })?.payload;
            const message = payload?.error === "upgrade_required"
                ? "Investment holdings sync requires Catalyst Cash Pro."
                : payload?.message || (error instanceof Error ? error.message : "Investment holdings sync failed.");
            setHoldingsSyncMessage(message);
        } finally {
            setSyncingHoldings(false);
        }
    }, [financialConfig?.plaidInvestments, plaidInvestmentCount, setFinancialConfig, syncingHoldings]);

    const investmentSourceIds = useMemo(() => {
        const ids = new Set<string>();
        enabledInvestments.forEach((section) => {
            (holdings[section.key] || []).forEach((holding) => {
                if (holding) ids.add(getManualHoldingSourceId(section.key, holding));
            });
            (financialConfig?.plaidInvestments || []).forEach((pi: PlaidInvestmentAccount) => {
                if (pi?.bucket === section.key) ids.add(getPlaidInvestmentSourceId(pi));
            });
        });
        return [...ids];
    }, [enabledInvestments, financialConfig?.plaidInvestments, holdings]);

    const notCountedInvestmentSourceCount = useMemo(
        () => investmentSourceIds.filter((sourceId) => excludedInvestmentSourceIds.has(sourceId)).length,
        [excludedInvestmentSourceIds, investmentSourceIds]
    );
    const investTotalValue = useMemo(() => {
        return enabledInvestments.reduce((sum, section) => {
            const items = holdings[section.key] || [];
            const manualValue = items.reduce((bucketSum, holding) => {
                return bucketSum + getManualHoldingValue(holding);
            }, 0);
            const plaidValue = (financialConfig?.plaidInvestments || [])
                .filter((pi: PlaidInvestmentAccount) => pi.bucket === section.key)
                .reduce((bucketSum, pi) => {
                    return bucketSum + (pi._plaidBalance || 0);
                }, 0);
            return sum + manualValue + plaidValue;
        }, 0);
    }, [enabledInvestments, holdings, getManualHoldingValue, financialConfig?.plaidInvestments]);

    if (enabledInvestments.length === 0) return null;

    const investmentStatusChipStyle = (activeColor: string, excluded = false) => ({
        height: 20,
        borderRadius: 999,
        border: `1px solid ${excluded ? `${T.status.amber}42` : `${activeColor}2F`}`,
        background: excluded ? `${T.status.amber}10` : `${activeColor}0D`,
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
        border: `1px solid ${excluded ? `${activeColor}38` : `${T.border.subtle}`}`,
        background: excluded ? `${activeColor}12` : `${T.bg.elevated}72`,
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
        padding: "12px 12px",
        borderBottom: last ? "none" : `1px solid ${T.border.subtle}`,
        background: `${T.bg.surface}44`,
    });

    const expandedHeaderActionStyle = (disabled = false) => ({
        height: 28,
        minHeight: 28,
        borderRadius: 999,
        border: `1px solid ${disabled ? T.border.subtle : `${assetAccent}28`}`,
        background: disabled ? `${T.text.muted}10` : `${assetAccent}0E`,
        color: disabled ? T.text.muted : assetAccent,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        padding: "0 10px",
        cursor: disabled ? "not-allowed" : "pointer",
        fontSize: 10,
        fontWeight: 850,
        lineHeight: 1,
        whiteSpace: "nowrap" as const,
        opacity: disabled ? 0.56 : 1,
    });

    return (
        <div style={{ marginBottom: 16, ...vaultSectionFrameStyle() }}>
            <CategoryRow
                title="Investments"
                icon={<TrendingUp size={14} color={assetAccent} />}
                color={assetAccent}
                count={`${investmentSourceIds.length} ${investmentSourceIds.length === 1 ? "source" : "sources"}`}
                balance={fmt(Math.round(investTotalValue))}
                balanceTone={assetAccent}
                expanded={!collapsedSections.investments}
                onToggle={() => setCollapsedSections(p => ({ ...p, investments: !p.investments }))}
            />
            {!collapsedSections.investments && (
                <div style={{ display: "flex", flexDirection: "column" }}>
                    {(plaidInvestmentCount > 0 || allHoldingSymbols.length > 0 || notCountedInvestmentSourceCount > 0) && (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, padding: "10px 12px", flexWrap: "wrap", borderBottom: `1px solid ${T.border.subtle}` }}>
                            {notCountedInvestmentSourceCount > 0 && (
                                <span
                                    title="Excluded from the Portfolio Snapshot total. Values still show in Investments."
                                    style={vaultMetricPillStyle(T.status.amber, { maxWidth: 112 })}
                                >
                                    {notCountedInvestmentSourceCount} excluded
                                </span>
                            )}
                            {plaidInvestmentCount > 0 && (
                                <button type="button"
                                    onClick={() => { void handleSyncPlaidHoldings(); }}
                                    disabled={syncingHoldings}
                                    title={syncingHoldings ? "Syncing holdings..." : "Sync Plaid holdings"}
                                    className="hover-btn"
                                    style={expandedHeaderActionStyle(syncingHoldings)}
                                >
                                    <RefreshCw size={13} strokeWidth={2.35} className={syncingHoldings ? "spin" : ""} />
                                    Sync
                                </button>
                            )}
                            {allHoldingSymbols.length > 0 && plaidInvestmentCount === 0 && (
                                <button type="button"
                                    onClick={() => { void handleRefreshPrices(); }}
                                    disabled={refreshingPrices || !manualRefreshStatus.allowed}
                                    title={refreshingPrices ? "Refreshing prices..." : manualRefreshCooldownLabel}
                                    className="hover-btn"
                                    style={expandedHeaderActionStyle(refreshingPrices || !manualRefreshStatus.allowed)}
                                >
                                    <RefreshCw size={13} strokeWidth={2.35} className={refreshingPrices ? "spin" : ""} />
                                    Refresh
                                </button>
                            )}
                        </div>
                    )}
                    {holdingsSyncMessage && (
                        <div
                            style={{
                                padding: "8px 18px",
                                borderBottom: `1px solid ${T.border.subtle}`,
                                color: holdingsSyncMessage.toLowerCase().includes("failed") || holdingsSyncMessage.toLowerCase().includes("requires")
                                    ? T.status.amber
                                    : T.text.muted,
                                fontSize: 10,
                                lineHeight: 1.45,
                            }}
                        >
                            {holdingsSyncMessage}
                        </div>
                    )}
                    {enabledInvestments.map(({ key, label, color }, iGroup) => {
                        const items = holdings[key] || [];
                        const sortedManualItems = items
                            .map((holding, originalIndex) => ({ holding, originalIndex }))
                            .sort((left, right) => (left.holding.symbol || "").localeCompare(right.holding.symbol || ""));
                        const plaidItems = (financialConfig?.plaidInvestments || [])
                            .filter((pi: PlaidInvestmentAccount) => pi.bucket === key)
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
                            return s + (pi._plaidBalance || 0);
                        }, 0);
                        const sectionValue = manualValue + plaidValue;

                        const percentOfTotal = investTotalValue > 0 ? (sectionValue / investTotalValue) * 100 : 0;
                        const totalCount = items.length + plaidItems.length;
                        const excludedSourceCount = manualExcludedCount + excludedPlaidCount;
                        const isCollapsed = collapsedInvest[key] ?? true;
                        const hasSingleSource = totalCount === 1 && excludedSourceCount === 0;
                        const showSectionValue = sectionValue > 0 && (isCollapsed || !hasSingleSource);
                        const showManualSummary = sortedManualItems.length > 1 || plaidItems.length > 0;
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
                                        padding: "16px 18px",
                                        display: "flex",
                                        flexWrap: "wrap",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        cursor: "pointer",
                                        background: `${color}08`,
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
                                            style={{ fontSize: 8, color, borderColor: `${color}40`, padding: "1px 5px" }}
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
                                                        const balanceRemainder = Number(pi._plaidBalance || 0) - holdingsTotal;
                                                        const hasHoldings = plaidHoldings.length > 0;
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
                                                                    width: 28,
                                                                    height: 28,
                                                                    minWidth: 28,
                                                                    minHeight: 28,
                                                                    borderRadius: 9,
                                                                    background: `${color}15`,
                                                                    border: `1px solid ${color}12`,
                                                                    boxShadow: "none",
                                                                }}
                                                            />
                                                        );
                                                        const plaidTitle = (
                                                            <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.1, overflowWrap: "anywhere" }}>
                                                                {pi.institution || pi.name}
                                                            </span>
                                                        );
                                                        const plaidMeta = (
                                                            <span style={{ fontSize: 9.5, color: T.text.dim, fontWeight: 700, letterSpacing: "0.02em", textTransform: "uppercase" }}>
                                                                {accountTypeLabel}
                                                            </span>
                                                        );
                                                        const plaidValue = (
                                                            <div style={{ display: "grid", justifyItems: "end", gap: 5, minWidth: 112 }}>
                                                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                                                                    <Mono size={12} weight={850} color={color}>
                                                                        {fmt(pi._plaidBalance)}
                                                                    </Mono>
                                                                    <span style={investmentStatusChipStyle(hasHoldings ? T.status.blue : T.status.green)}>
                                                                        {hasHoldings ? "Holdings" : "Balance only"}
                                                                    </span>
                                                                </div>
                                                                <span style={{ fontSize: 8.5, color: T.text.muted, textAlign: "right", lineHeight: 1.3, maxWidth: 170 }}>
                                                                    {hasHoldings
                                                                        ? `${plaidHoldings.length} ${plaidHoldings.length === 1 ? "position" : "positions"}${holdingsUpdatedLabel ? ` · updated ${holdingsUpdatedLabel}` : ""}`
                                                                        : "Awaiting holdings detail"}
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
                                                                {hasHoldings && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.preventDefault();
                                                                            e.stopPropagation();
                                                                            setExpandedPlaidHoldings((prev) => ({
                                                                                ...prev,
                                                                                [sourceId]: !prev[sourceId],
                                                                            }));
                                                                        }}
                                                                        aria-expanded={isHoldingsExpanded}
                                                                        aria-label={`${isHoldingsExpanded ? "Hide" : "Show"} holdings for ${pi.institution || pi.name}`}
                                                                        style={{
                                                                            height: 24,
                                                                            borderRadius: 999,
                                                                            border: `1px solid ${color}32`,
                                                                            background: `${color}10`,
                                                                            color,
                                                                            cursor: "pointer",
                                                                            fontSize: 8.5,
                                                                            fontWeight: 800,
                                                                            letterSpacing: "0.04em",
                                                                            textTransform: "uppercase",
                                                                            padding: "0 8px",
                                                                            display: "inline-flex",
                                                                            alignItems: "center",
                                                                            justifyContent: "center",
                                                                            gap: 4,
                                                                            whiteSpace: "nowrap",
                                                                        }}
                                                                    >
                                                                        {isHoldingsExpanded ? "Hide positions" : "Show positions"}
                                                                        <ChevronDown
                                                                            size={11}
                                                                            color={color}
                                                                            className="chevron-animated"
                                                                            data-open={String(isHoldingsExpanded)}
                                                                        />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        );
                                                        return (
                                                    <FinancialRow
                                                        key={pi.id}
                                                        variant="flat"
                                                        visual={plaidVisual}
                                                        title={plaidTitle}
                                                        meta={plaidMeta}
                                                        value={plaidValue}
                                                        style={{
                                                            position: "relative",
                                                            padding: "12px 12px",
                                                            borderBottom: isLastPlaidRow ? "none" : `1px solid ${T.border.subtle}`,
                                                            background: `${T.bg.surface}44`,
                                                        }}
                                                        gridStyle={{
                                                            gridTemplateColumns: "28px minmax(0, 1fr) auto",
                                                            alignItems: "center",
                                                            gap: 12,
                                                            columnGap: 8,
                                                            rowGap: 3,
                                                        }}
                                                        visualStyle={{ alignSelf: "center" }}
                                                        valueStyle={{ gridRow: "1 / 3" }}
                                                    >
                                                        {hasHoldings && isHoldingsExpanded && (
                                                            <div
                                                                style={{
                                                                    marginTop: 4,
                                                                    padding: "8px 10px",
                                                                    borderRadius: T.radius.md,
                                                                    border: `1px solid ${T.border.subtle}`,
                                                                    background: `${T.surface}66`,
                                                                    display: "flex",
                                                                    flexDirection: "column",
                                                                    gap: 6,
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
                                                                                gridTemplateColumns: "minmax(0, 1fr) auto",
                                                                                alignItems: "center",
                                                                                gap: 10,
                                                                            }}
                                                                        >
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
                                                                            borderTop: `1px solid ${T.border.subtle}`,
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
                                                    </FinancialRow>
                                                        );
                                                    })()
                                                ))}
                                                {showManualSummary && sortedManualItems.length > 0 && (
                                                    <div
                                                        style={{
                                                            padding: "9px 12px",
                                                            borderBottom: `1px solid ${T.border.subtle}`,
                                                            background: `${color}07`,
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
                                                        const sourceId = getManualHoldingSourceId(key, h);
                                                        const holdingExcluded = isManualHoldingExcluded(excludedInvestmentSourceIdsList, key, h);
                                                        const editKey = `${key}:${h.id || originalIndex}`;
                                                        const isEditing = editingHoldingKey === editKey;
                                                        if (!isEditing) {
                                                            const holdingVisual = (
                                                                <div
                                                                    style={{
                                                                        width: 28,
                                                                        height: 28,
                                                                        borderRadius: 9,
                                                                        background: `${color}13`,
                                                                        border: `1px solid ${color}10`,
                                                                        display: "flex",
                                                                        alignItems: "center",
                                                                        justifyContent: "center",
                                                                        flexShrink: 0,
                                                                    }}
                                                                >
                                                                    <TrendingUp size={12} color={color} />
                                                                </div>
                                                            );
                                                            const holdingTitle = (
                                                                <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.1, overflowWrap: "anywhere" }}>
                                                                    {h.symbol?.replace("-USD", "")}
                                                                </span>
                                                            );
                                                            const holdingMeta = (
                                                                <span style={{ fontSize: 9.5, color: T.text.dim, fontWeight: 700, letterSpacing: "0.02em", textTransform: "uppercase" }}>
                                                                    {key === "crypto" ? `${h.shares} units` : `${h.shares} sh`}
                                                                </span>
                                                            );
                                                            const holdingValueNode = (
                                                                <div style={{ display: "grid", justifyItems: "end", gap: 5, minWidth: 112 }}>
                                                                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                                                                        {holdingValue > 0 ? (
                                                                            <>
                                                                                <Mono size={12} weight={850} color={color}>
                                                                                    {fmt(holdingValue)}
                                                                                </Mono>
                                                                                {!hasManualValue && typeof price?.changePct === "number" && (
                                                                                    <span
                                                                                        style={{
                                                                                            fontSize: 8,
                                                                                            fontFamily: T.font.mono,
                                                                                            fontWeight: 700,
                                                                                            marginLeft: 3,
                                                                                            color: price.changePct >= 0 ? T.status.green : T.status.red,
                                                                                        }}
                                                                                    >
                                                                                        {price.changePct >= 0 ? "+" : ""}
                                                                                        {price.changePct.toFixed(1)}%
                                                                                    </span>
                                                                                )}
                                                                            </>
                                                                        ) : (
                                                                            <Mono size={10} color={T.text.muted}>
                                                                                —
                                                                            </Mono>
                                                                        )}
                                                                    </div>
                                                                    {hasManualValue && (
                                                                        <span style={{ fontSize: 8, color: T.text.dim, fontWeight: 750, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                                                            Manual value
                                                                        </span>
                                                                    )}
                                                                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                                                        <span style={investmentStatusChipStyle(color, holdingExcluded)}>
                                                                            {holdingExcluded ? "Not counted" : "Counted"}
                                                                        </span>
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
                                                                </div>
                                                            );

                                                            return (
                                                                <FinancialRow
                                                                    key={h.id || `${h.symbol}-${originalIndex}`}
                                                                    variant="flat"
                                                                    visual={holdingVisual}
                                                                    title={holdingTitle}
                                                                    meta={holdingMeta}
                                                                    value={holdingValueNode}
                                                                    style={{
                                                                        position: "relative",
                                                                        padding: "12px 12px",
                                                                        borderBottom: i === sortedManualItems.length - 1 ? "none" : `1px solid ${T.border.subtle}`,
                                                                        background: `${T.bg.surface}44`,
                                                                    }}
                                                                    gridStyle={{
                                                                        gridTemplateColumns: "28px minmax(0, 1fr) auto",
                                                                        alignItems: "center",
                                                                        gap: 12,
                                                                        columnGap: 8,
                                                                        rowGap: 3,
                                                                    }}
                                                                    visualStyle={{ alignSelf: "center" }}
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
                                                                            padding: "8px 4px",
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
                                                                                style={{ flex: 1, padding: 8, borderRadius: T.radius.sm, border: "none", background: `${color}18`, color, fontSize: 11, fontWeight: 800, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}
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
