  import type { Dispatch,SetStateAction } from "react";
  import { useEffect,useMemo,useState } from "react";
  import { Mono } from "../components.js";
  import BrandMark from "../components/BrandMark.js";
  import FinancialRow from "../components/FinancialRow.js";
  import { T } from "../constants.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import { buildDemoTransactions } from "../demoScenario.js";
  import { ChevronDown,DollarSign } from "../icons";
  import { getConnections } from "../plaid/connectionState.js";
  import { getHydratedStoredTransactions, pruneStoredTransactionsForPortfolio } from "../storedTransactions.js";
  import { getPeerTransferDisplayName, isPeerTransferLikeTransaction } from "../tabs/transactionFeed/helpers.js";
  import { Card } from "../ui.js";
  import type { PortfolioCollapsedSections } from "./types.js";
  import {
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

interface StoredTransaction {
    id?: string;
    amount: number;
    description?: string;
    name?: string;
    date: string;
    category?: string;
    subcategory?: string;
    merchantName?: string | null;
    merchantBrand?: string | null;
    merchantWebsite?: string | null;
}

interface StoredTransactionsPayload {
    data: StoredTransaction[];
    fetchedAt: string;
}

interface TransactionsSectionProps {
    collapsedSections: PortfolioCollapsedSections;
    setCollapsedSections: Dispatch<SetStateAction<PortfolioCollapsedSections>>;
    proEnabled?: boolean;
    topSpacing?: number;
}

export default function TransactionsSection({ collapsedSections, setCollapsedSections, proEnabled = false, topSpacing = 0 }: TransactionsSectionProps) {
    const [plaidTxns, setPlaidTxns] = useState<StoredTransaction[]>([]);
    const { cards, bankAccounts } = usePortfolio();
    const { financialConfig } = useSettings();
    const isDemoLedger = Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig);
    const demoLedgerTxns = useMemo(() => {
        if (!isDemoLedger) return [];
        const stage = String((financialConfig as { _demoStage?: string } | null | undefined)?._demoStage || "everyday_momentum");
        return buildDemoTransactions(new Date(), stage) as StoredTransaction[];
    }, [financialConfig, isDemoLedger]);

    useEffect(() => {
        const loadStoredTransactions = async () => {
            try {
                const connections = await getConnections().catch(() => []);
                await pruneStoredTransactionsForPortfolio({ cards, bankAccounts, connections });
                const stored = (await getHydratedStoredTransactions()) as StoredTransactionsPayload | null;
                if (stored?.data) setPlaidTxns(stored.data.slice(0, proEnabled ? 15 : 5));
            } catch {
                // Ignore local cache read failures.
            }
        };
        void loadStoredTransactions();
    }, [bankAccounts, cards, proEnabled]);

    const visibleTxns = isDemoLedger ? demoLedgerTxns.slice(0, proEnabled ? 15 : 8) : plaidTxns;

    if (visibleTxns.length === 0) return null;

    return (
        <div style={{ marginTop: topSpacing }}>
            <div style={{ marginBottom: collapsedSections.transactions ? 8 : 16, ...vaultSectionFrameStyle() }}>
                <div
                    onClick={() => setCollapsedSections(p => ({ ...p, transactions: !p.transactions }))}
                    style={vaultHeaderRowStyle(T.status.blue, Boolean(collapsedSections.transactions))}
                >
                    <div style={vaultIconTileStyle(T.status.blue)}>
                        <DollarSign size={14} color={T.status.blue} />
                    </div>
                    <div style={vaultTitleStackStyle()}>
                        <h2 style={vaultTitleStyle()}>
                            Recent Transactions
                        </h2>
                        <div style={vaultMetricRailStyle()}>
                            <span style={vaultMetricPillStyle(T.text.secondary, { muted: true, maxWidth: 92 })}>
                                {visibleTxns.length} shown
                            </span>
                        </div>
                    </div>
                    <div style={vaultHeaderActionsStyle({ compact: true })}>
                        <ChevronDown
                            size={16}
                            color={T.text.muted}
                            className="chevron-animated"
                            data-open={String(!collapsedSections.transactions)}
                            style={{ ...vaultHeaderChevronStyle, gridColumn: "1" }}
                        />
                    </div>
                </div>
            </div>

            {!collapsedSections.transactions && (
                <Card animate variant="glass" style={{ padding: 0, overflow: "hidden", background: `linear-gradient(180deg, ${T.bg.card}, ${T.bg.elevated})` }}>
                    {visibleTxns.map((txn, i) => {
                        const isPositive = txn.amount < 0;
                        const fallbackMerchant = txn.description || txn.name || "Unknown";
                        const isPeerTransfer = isPeerTransferLikeTransaction(txn);
                        const merchant = isPeerTransfer ? getPeerTransferDisplayName(txn, fallbackMerchant) : fallbackMerchant;
                        const brandIdentifier = txn.merchantBrand || (isPeerTransfer ? "" : merchant);
                        const brandDomain = !isPeerTransfer || txn.merchantBrand ? txn.merchantWebsite : null;
                        const amountColor = isPositive ? T.status.green : T.status.red;
                        return (
                            <FinancialRow
                                key={i}
                                visual={<BrandMark identifier={brandIdentifier} kind="merchant" size="sm" fallback={merchant} domain={brandDomain} allowBrandGlyphs={!isPeerTransfer || Boolean(txn.merchantBrand)} genericFallbackMode="bill" style={{ width: 32, height: 32, minWidth: 32, minHeight: 32, borderRadius: 999, marginTop: 1 }} />}
                                title={
                                    <div
                                        style={{
                                            fontSize: 13,
                                            fontWeight: 750,
                                            color: T.text.primary,
                                            overflowWrap: "anywhere",
                                        }}
                                    >
                                        {merchant}
                                    </div>
                                }
                                meta={
                                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "wrap" }}>
                                        <span style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>{txn.date}</span>
                                        {txn.category && (
                                            <span
                                                style={{
                                                    fontSize: 9,
                                                    color: T.text.secondary,
                                                    padding: "2px 7px",
                                                    borderRadius: 999,
                                                    background: `${T.bg.surface}`,
                                                    border: `1px solid ${T.border.subtle}`,
                                                }}
                                            >
                                                {txn.category}
                                            </span>
                                        )}
                                    </div>
                                }
                                value={
                                    <Mono
                                        size={12}
                                        weight={800}
                                        color={amountColor}
                                        style={{
                                            padding: "5px 8px",
                                            borderRadius: 999,
                                            background: `${amountColor}10`,
                                            border: `1px solid ${amountColor}20`,
                                            marginTop: 1,
                                        }}
                                    >
                                        {isPositive ? "+" : "-"}${Math.abs(txn.amount).toFixed(2)}
                                    </Mono>
                                }
                                gridStyle={{ gridTemplateColumns: "32px minmax(0, 1fr) auto", columnGap: 12 }}
                                style={{
                                    padding: "12px 14px",
                                    border: 0,
                                    borderRadius: 0,
                                    borderBottom: i < visibleTxns.length - 1 ? `1px solid ${T.border.subtle}` : "none",
                                    background: i % 2 === 0 ? "transparent" : `${T.bg.surface}55`,
                                    boxShadow: "none",
                                    transform: "none",
                                }}
                            />
                        );
                    })}
                </Card>
            )}
        </div>
    );
}
