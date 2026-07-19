import type { InvestmentBucket, InvestmentHolding, InvestmentHoldings, MarketPriceMap, PlaidInvestmentAccount, PlaidInvestmentHolding } from "../../../types/index.js";
import { formatIsoDateMmDdYyyy } from "../../dateDisplay.js";
import { getManualHoldingSourceId, getPlaidInvestmentSourceId, normalizeInvestmentBucket } from "../../investmentHoldings.js";

export interface InvestmentSectionMeta {
  key: InvestmentBucket;
  label: string;
  enabled: boolean;
  color: string;
}

export interface InvestmentAllocationEntry {
  key: InvestmentBucket;
  label: string;
  color: string;
  value: number;
}

const INVESTMENT_BUCKETS = new Set<InvestmentBucket>(["roth", "k401", "brokerage", "hsa", "crypto"]);

export function getPlaidInvestmentBucket(account: PlaidInvestmentAccount): InvestmentBucket | null {
  const candidates = [account?.bucket, account?.accountType, account?.subtype, account?.type, account?.name];
  for (const candidate of candidates) {
    const normalized = normalizeInvestmentBucket(candidate);
    if (INVESTMENT_BUCKETS.has(normalized as InvestmentBucket)) return normalized as InvestmentBucket;
    if (normalized === "ira" || normalized.includes("individualretirement")) return "roth";
  }
  return null;
}

export function getPlaidHoldingValue(holding: PlaidInvestmentHolding) {
  const value = Number(holding?.value);
  if (Number.isFinite(value)) return value;
  const quantity = Number(holding?.quantity);
  const price = Number(holding?.price);
  if (Number.isFinite(quantity) && Number.isFinite(price)) return quantity * price;
  return 0;
}

export function getPlaidInvestmentAccountValue(account: PlaidInvestmentAccount) {
  const accountBalance = Number(account?._plaidBalance ?? (account as { balance?: unknown })?.balance);
  const holdingsTotal = Array.isArray(account?.holdings)
    ? account.holdings.reduce((sum, holding) => sum + getPlaidHoldingValue(holding), 0)
    : 0;
  if (Number.isFinite(accountBalance) && accountBalance > 0) return accountBalance;
  if (holdingsTotal > 0) return holdingsTotal;
  return Number.isFinite(accountBalance) ? Math.max(0, accountBalance) : 0;
}

export function formatPlaidHoldingsSyncDate(value?: string | null) {
  if (!value) return null;
  const normalized = String(value).includes("T") ? String(value) : `${value}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return null;
  return formatIsoDateMmDdYyyy(date, String(value));
}

export function getInvestmentAccountTypeLabel(account: PlaidInvestmentAccount, fallbackLabel: string) {
  const name = String(account?.name || "").toLowerCase();
  if (name.includes("roth")) return "Roth IRA";
  if (name.includes("401")) return "401(k)";
  if (name.includes("hsa") || name.includes("health savings")) return "HSA";
  if (name.includes("crypto")) return "Crypto";
  if (name.includes("brokerage")) return fallbackLabel === "Brokerage" ? "Brokerage account" : `${fallbackLabel} brokerage`;
  return fallbackLabel;
}

export function formatAllocationPercent(value: number) {
  if (!Number.isFinite(value)) return "0%";
  return value >= 10 ? `${value.toFixed(0)}%` : `${value.toFixed(1)}%`;
}

export function getManualHoldingValue(holding: InvestmentHolding, investPrices: MarketPriceMap = {}) {
  const rawShares = Number(holding?.shares);
  const shares = Number.isFinite(rawShares) && rawShares > 0 ? rawShares : 0;
  const refreshedPrice = Number(investPrices[holding?.symbol]?.price);
  if (!holding?.priceLocked && Number.isFinite(refreshedPrice) && refreshedPrice > 0 && shares > 0) {
    return refreshedPrice * shares;
  }
  const manualValue = Number(holding?.manualValue ?? (holding as { value?: unknown })?.value);
  if (Number.isFinite(manualValue) && manualValue >= 0) return manualValue;
  const fallbackPrice = Number(holding?.lastKnownPrice);
  return Number.isFinite(fallbackPrice) && fallbackPrice > 0 ? shares * fallbackPrice : 0;
}

export function getManualHoldingGainSummary(holding: InvestmentHolding, investPrices: MarketPriceMap = {}) {
  const value = getManualHoldingValue(holding, investPrices);
  const costBasis = Number((holding as { costBasis?: unknown })?.costBasis);
  if (!Number.isFinite(costBasis) || costBasis <= 0) return null;
  const gain = value - costBasis;
  return {
    value,
    costBasis,
    gain,
    gainPct: gain / costBasis * 100,
  };
}

export function buildInvestmentSourceIds(
  enabledInvestments: InvestmentSectionMeta[] = [],
  holdings: InvestmentHoldings = {},
  plaidInvestments: PlaidInvestmentAccount[] = [],
) {
  const ids = new Set<string>();
  enabledInvestments.forEach((section) => {
    (holdings[section.key] || []).forEach((holding) => {
      if (holding) ids.add(getManualHoldingSourceId(section.key, holding));
    });
    plaidInvestments.forEach((account) => {
      if (getPlaidInvestmentBucket(account) === section.key) ids.add(getPlaidInvestmentSourceId(account));
    });
  });
  return [...ids];
}

export function buildInvestmentAllocation(
  enabledInvestments: InvestmentSectionMeta[] = [],
  holdings: InvestmentHoldings = {},
  plaidInvestments: PlaidInvestmentAccount[] = [],
  investPrices: MarketPriceMap = {},
): InvestmentAllocationEntry[] {
  return enabledInvestments
    .map((section) => {
      const items = holdings[section.key] || [];
      const manualValue = items.reduce((bucketSum, holding) => bucketSum + getManualHoldingValue(holding, investPrices), 0);
      const plaidValue = plaidInvestments
        .filter((account) => getPlaidInvestmentBucket(account) === section.key)
        .reduce((bucketSum, account) => bucketSum + getPlaidInvestmentAccountValue(account), 0);
      return { key: section.key, label: section.label, color: section.color, value: manualValue + plaidValue };
    })
    .filter((entry) => entry.value > 0);
}

export function getInvestmentTotalValue(allocation: Array<{ value: number }> = []) {
  return allocation.reduce((sum, entry) => sum + (Number(entry?.value) || 0), 0);
}
