import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import type { RewardOffer } from "../rewardOffers.js";
import type { MerchantCategoryRule } from "../tabs/transactionFeed/merchantCategoryRules";
import type { TransactionRecord } from "../tabs/transactionFeed/types";

import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import { fromCents, toCents } from "../moneyMath.js";
import { getCategoryLabel, shouldHighlightRewardMiss } from "../tabs/transactionFeed/helpers";
import { analyzeTransactionRewards } from "../tabs/transactionFeed/derived";

export type ValueProofPeriod = "ytd" | "all_time";
export type ValueProofComponent = "realized_rewards" | "missed_rewards" | "renewal_savings" | "signup_bonus" | "move_savings";
export type ValueProofLineKind = "found" | "missed";

export interface ExplicitSavingsOutcome {
  kind: string;
  beforeCents: number;
  afterCents: number;
  ts: number | string;
  renewalId?: string | null;
}

export interface SignupBonusArchiveEntry {
  status?: string | null;
  rewardValue?: number | string | null;
  cardName?: string | null;
  completedAt?: string | null;
  archivedAt?: string | null;
}

export interface ValueProofTransactionDetail {
  id: string; date?: string;
  amountCents: number;
  cardUsed: string;
  bestCardName?: string | null;
  actualRewardCents: number; optimalRewardCents?: number; missedCents?: number;
  earningMath: string; deltaMath?: string;
}

export interface ValueProofLineItem {
  id: string;
  component: ValueProofComponent;
  kind: ValueProofLineKind;
  cents: number;
  label: string;
  detail: string;
  source: string;
  ts?: number;
  estimated?: boolean;
  merchantKey?: string;
  merchantExclusionPattern?: string;
  transactionCount?: number;
  transactionDetails?: ValueProofTransactionDetail[];
  remainderLines?: ValueProofLineItem[];
  isRemainder?: boolean;
}

export interface ValueProofComponentSummary {
  component: ValueProofComponent;
  foundCents: number;
  missedCents: number;
  lines: ValueProofLineItem[];
}

export interface ValueProofResult {
  period: ValueProofPeriod;
  totalFoundCents: number;
  totalMissedCents: number;
  components: ValueProofComponentSummary[];
  foundLines: ValueProofLineItem[];
  missedLines: ValueProofLineItem[];
  excludedDemo: boolean;
}

export interface BuildValueProofInput {
  transactions?: TransactionRecord[] | null;
  cards?: PortfolioCard[] | null;
  customValuations?: CustomValuations | null;
  activeOffers?: RewardOffer[] | null;
  merchantCategoryRules?: MerchantCategoryRule[] | null;
  signupBonusArchive?: SignupBonusArchiveEntry[] | null;
  deletedRenewalKeys?: Iterable<string> | string[] | null;
  explicitSavingsOutcomes?: ExplicitSavingsOutcome[] | null;
  period?: ValueProofPeriod;
  referenceDate?: Date | string | number;
  excludeDemo?: boolean;
}

const COMPONENT_ORDER: ValueProofComponent[] = [
  "realized_rewards",
  "signup_bonus",
  "renewal_savings",
  "move_savings",
  "missed_rewards",
];
const MERCHANT_REWARD_BREAKDOWN_LIMIT = 4;

function cleanCents(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function parseDateMs(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getReferenceDate(value: BuildValueProofInput["referenceDate"]) {
  const date = value ? new Date(value) : new Date();
  return Number.isFinite(date.getTime()) ? date : new Date();
}

function formatDateKey(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getYearStartMs(referenceDate: Date) {
  return new Date(referenceDate.getFullYear(), 0, 1).getTime();
}

function isInPeriod(ts: number | null | undefined, period: ValueProofPeriod, referenceDate: Date) {
  if (period === "all_time") return true;
  if (!Number.isFinite(ts || NaN)) return false;
  return Number(ts) >= getYearStartMs(referenceDate) && Number(ts) <= referenceDate.getTime();
}

function getTransactionTime(transaction: TransactionRecord) {
  return parseDateMs(transaction.date);
}

function transactionLabel(transaction: TransactionRecord, fallback: string) {
  const withMerchant = transaction as TransactionRecord & { merchantName?: string | null };
  return sourceLabel(withMerchant.merchantName || transaction.description || transaction.name, fallback);
}

function sourceLabel(value: unknown, fallback: string) {
  const label = String(value || "").trim();
  return label || fallback;
}

function compactCurrency(cents: number) {
  const dollars = fromCents(cents);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(dollars);
}

function formatEffectiveYield(value: number) {
  const normalized = Math.max(0, Number(value) || 0);
  const rounded = Math.round(normalized * 100) / 100;
  return `${rounded.toLocaleString("en-US", {
    minimumFractionDigits: rounded % 1 === 0 ? 0 : 2,
    maximumFractionDigits: rounded % 1 === 0 ? 0 : 2,
  })}% effective rewards`;
}

function getMerchantKey(label: string) {
  return normalizeMerchantName(label) || label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function buildRewardTransactionDetail(
  transaction: TransactionRecord,
  comparison: NonNullable<TransactionRecord["rewardComparison"]>,
  kind: ValueProofLineKind
): ValueProofTransactionDetail {
  const actualRewardCents = cleanCents(toCents(comparison.actualRewardValue));
  const optimalRewardCents = cleanCents(toCents(comparison.optimalRewardValue));
  const missedCents = cleanCents(toCents(comparison.incrementalRewardValue));
  const usedCard = sourceLabel(comparison.usedDisplayName, "Used payment method");
  const bestCardName = sourceLabel(transaction.optimalCard?.name, "Best known card");
  const categoryLabel = getCategoryLabel(transaction.category, transaction.description).toLowerCase();
  const earningMath = `${formatEffectiveYield(comparison.actualYield)} on ${categoryLabel} with ${usedCard} -> ${compactCurrency(actualRewardCents)} est.`;
  const detail: ValueProofTransactionDetail = {
    id: String(transaction.id || `${transaction.date}:${transaction.amount}:${usedCard}`),
    date: transaction.date,
    amountCents: cleanCents(toCents(transaction.amount)),
    cardUsed: usedCard,
    bestCardName,
    actualRewardCents,
    optimalRewardCents,
    earningMath,
  };
  if (kind === "missed") {
    detail.missedCents = missedCents;
    detail.deltaMath = `earned ${compactCurrency(actualRewardCents)} on ${usedCard}; ${bestCardName} would have earned ${compactCurrency(optimalRewardCents)} -> missed ${compactCurrency(missedCents)} est.`;
  }
  return detail;
}

function normalizeArchiveEntries(value: BuildValueProofInput["signupBonusArchive"]) {
  return Array.isArray(value) ? value.filter((entry): entry is SignupBonusArchiveEntry => Boolean(entry && typeof entry === "object")) : [];
}

function parseRenewalTombstoneKey(rawKey: string) {
  const key = String(rawKey || "");
  const amount = Number(key.match(/(?:^|\|)amount:(\d+)/)?.[1] || 0);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const merchant = key.match(/(?:^|\|)merchant:([^|]+)/)?.[1] || "renewal";
  return {
    amountCents: amount,
    merchantKey: merchant,
    label: merchant
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ") || "Renewal",
  };
}

function addLine(componentMap: Map<ValueProofComponent, ValueProofComponentSummary>, line: ValueProofLineItem) {
  const summary = componentMap.get(line.component);
  if (!summary) return;
  summary.lines.push(line);
  if (line.kind === "found") summary.foundCents += line.cents;
  else summary.missedCents += line.cents;
}

function pluralizePurchase(count: number) {
  return `${count} purchase${count === 1 ? "" : "s"}`;
}

export function aggregateValueProofMerchantLines(
  lines: ValueProofLineItem[],
  component: Extract<ValueProofComponent, "realized_rewards" | "missed_rewards">,
  limit = MERCHANT_REWARD_BREAKDOWN_LIMIT
) {
  type RewardMerchantGroup = {
    key: string;
    label: string;
    cents: number;
    count: number;
    source: string;
    ts: number | undefined;
    unknownUsedCard: boolean;
    details: ValueProofTransactionDetail[];
  };
  const groups = new Map<string, RewardMerchantGroup>();
  const kind: ValueProofLineKind = component === "missed_rewards" ? "missed" : "found";

  for (const line of lines) {
    const normalized = getMerchantKey(line.label);
    const key = normalized || line.label || line.id;
    const existing = groups.get(key) || {
      key,
      label: line.label,
      cents: 0,
      count: 0,
      source: line.source,
      ts: line.ts,
      unknownUsedCard: false,
      details: [],
    };
    existing.cents += line.cents;
    existing.count += line.transactionCount || 1;
    existing.ts = Math.max(existing.ts || 0, line.ts || 0) || existing.ts;
    existing.unknownUsedCard ||= /used card not confirmed/i.test(line.detail);
    existing.details.push(...(line.transactionDetails || []));
    groups.set(key, existing);
  }

  const sortedGroups = [...groups.entries()].sort((left, right) => {
    const valueSort = right[1].cents - left[1].cents;
    if (valueSort !== 0) return valueSort;
    return left[1].label.localeCompare(right[1].label, undefined, { sensitivity: "base" });
  });
  const visibleGroups = sortedGroups.slice(0, limit);
  const hiddenGroups = sortedGroups.slice(limit);
  const toLine = ([key, group]: [string, RewardMerchantGroup]): ValueProofLineItem => ({
    id: `${kind}:merchant:${key}`,
    component,
    kind,
    cents: cleanCents(group.cents),
    label: group.label,
    detail: `${pluralizePurchase(group.count)} · ${compactCurrency(cleanCents(group.cents))} est.${group.unknownUsedCard ? " Used card not confirmed; conservative baseline." : ""}`,
    source: group.source || "Stored ledger",
    ...(group.ts ? { ts: group.ts } : {}),
    estimated: true,
    merchantKey: group.key,
    ...(component === "missed_rewards" ? { merchantExclusionPattern: group.key } : {}),
    transactionCount: group.count,
    transactionDetails: group.details.sort((left, right) => String(right.date || "").localeCompare(String(left.date || ""))),
  });
  const nextLines = visibleGroups.map(toLine);

  if (hiddenGroups.length > 0) {
    const remainderLines = hiddenGroups.map(toLine);
    const hiddenCents = remainderLines.reduce((sum, line) => sum + line.cents, 0);
    const hiddenPurchases = remainderLines.reduce((sum, line) => sum + (line.transactionCount || 0), 0);
    nextLines.push({
      id: `${kind}:merchant:remainder`,
      component,
      kind,
      cents: cleanCents(hiddenCents),
      label: `+${hiddenGroups.length} more`,
      detail: `${pluralizePurchase(hiddenPurchases)} · ${compactCurrency(cleanCents(hiddenCents))} est.`,
      source: "Stored ledger",
      estimated: true,
      transactionCount: hiddenPurchases,
      transactionDetails: remainderLines.flatMap((line) => line.transactionDetails || []),
      remainderLines,
      isRemainder: true,
    });
  }

  return nextLines;
}

function aggregateRewardComponent(component: ValueProofComponentSummary): ValueProofComponentSummary {
  if (!["realized_rewards", "missed_rewards"].includes(component.component) || component.lines.length === 0) return component;
  const rewardLines = component.lines.filter((line) => line.kind === (component.component === "missed_rewards" ? "missed" : "found"));
  const otherLines = component.lines.filter((line) => !rewardLines.includes(line));
  return {
    ...component,
    lines: [
      ...otherLines,
      ...aggregateValueProofMerchantLines(
        rewardLines,
        component.component as Extract<ValueProofComponent, "realized_rewards" | "missed_rewards">
      ),
    ],
  };
}

export function getEmptyValueProof(period: ValueProofPeriod = "ytd", excludedDemo = false): ValueProofResult {
  const components = COMPONENT_ORDER.map((component) => ({ component, foundCents: 0, missedCents: 0, lines: [] }));
  return {
    period,
    totalFoundCents: 0,
    totalMissedCents: 0,
    components,
    foundLines: [],
    missedLines: [],
    excludedDemo,
  };
}

export function buildEmptySavingsOutcomeProvider(): ExplicitSavingsOutcome[] {
  return [];
}

export function buildValueProof(input: BuildValueProofInput = {}): ValueProofResult {
  const period = input.period || "ytd";
  if (input.excludeDemo) return getEmptyValueProof(period, true);

  const referenceDate = getReferenceDate(input.referenceDate);
  const cards = Array.isArray(input.cards) ? input.cards : [];
  const transactions = Array.isArray(input.transactions) ? input.transactions : [];
  const customValuations = input.customValuations || {};
  const activeOffers = Array.isArray(input.activeOffers) ? input.activeOffers : [];
  const merchantCategoryRules = Array.isArray(input.merchantCategoryRules) ? input.merchantCategoryRules : [];
  const componentMap = new Map<ValueProofComponent, ValueProofComponentSummary>(
    COMPONENT_ORDER.map((component) => [component, { component, foundCents: 0, missedCents: 0, lines: [] }])
  );

  if (cards.length > 0 && transactions.length > 0) {
    const referenceDateKey = formatDateKey(referenceDate);
    const { transactions: analyzedTransactions } = analyzeTransactionRewards(
      transactions,
      cards,
      customValuations,
      activeOffers,
      {
        referenceDate,
        ...(period === "ytd" ? { dateFrom: `${referenceDate.getFullYear()}-01-01` } : {}),
        dateTo: referenceDateKey,
        merchantCategoryRules,
      }
    );

    for (const transaction of analyzedTransactions) {
      const ts = getTransactionTime(transaction);
      if (!isInPeriod(ts, period, referenceDate)) continue;
      const comparison = transaction.rewardComparison;
      if (!comparison) continue;

      if (comparison.usedCardMatched) {
        const cents = cleanCents(toCents(comparison.actualRewardValue));
        if (cents > 0) {
          addLine(componentMap, {
            id: `reward:${transaction.id || `${transaction.date}:${transaction.amount}`}`,
            component: "realized_rewards",
            kind: "found",
            cents,
            label: transactionLabel(transaction, "Card rewards"),
            detail: `${compactCurrency(cents)} earned from known-card rewards`,
            source: "Stored ledger",
            ...(ts ? { ts } : {}),
            estimated: true,
            merchantKey: getMerchantKey(transactionLabel(transaction, "Card rewards")),
            transactionCount: 1,
            transactionDetails: [buildRewardTransactionDetail(transaction, comparison, "found")],
          });
        }
      }

      if (shouldHighlightRewardMiss(comparison)) {
        const cents = cleanCents(toCents(comparison.incrementalRewardValue));
        if (cents > 0) {
          const unknownUsedCard = !comparison.usedCardMatched && comparison.usedCardMatchConfidence !== "bank";
          addLine(componentMap, {
            id: `missed:${transaction.id || `${transaction.date}:${transaction.amount}`}`,
            component: "missed_rewards",
            kind: "missed",
            cents,
            label: transactionLabel(transaction, "Missed rewards"),
            detail: `${compactCurrency(cents)} potential incremental rewards versus the best known card${unknownUsedCard ? ". Used card not confirmed; delta uses a conservative baseline" : ""}`,
            source: "Stored ledger",
            ...(ts ? { ts } : {}),
            estimated: true,
            merchantKey: getMerchantKey(transactionLabel(transaction, "Missed rewards")),
            merchantExclusionPattern: getMerchantKey(transactionLabel(transaction, "Missed rewards")),
            transactionCount: 1,
            transactionDetails: [buildRewardTransactionDetail(transaction, comparison, "missed")],
          });
        }
      }
    }
  }

  for (const entry of normalizeArchiveEntries(input.signupBonusArchive)) {
    if (String(entry.status || "").toLowerCase() !== "completed") continue;
    const cents = cleanCents(toCents(entry.rewardValue));
    if (cents <= 0) continue;
    const ts = parseDateMs(entry.completedAt || entry.archivedAt);
    if (!isInPeriod(ts, period, referenceDate)) continue;
    addLine(componentMap, {
      id: `signup:${entry.cardName || "card"}:${ts || cents}`,
      component: "signup_bonus",
      kind: "found",
      cents,
      label: sourceLabel(entry.cardName, "Welcome bonus"),
      detail: `${compactCurrency(cents)} completed welcome bonus`,
      source: "Welcome bonus archive",
      ...(ts ? { ts } : {}),
    });
  }

  const renewalSeen = new Set<string>();
  for (const rawKey of input.deletedRenewalKeys || []) {
    const parsed = parseRenewalTombstoneKey(String(rawKey));
    if (!parsed) continue;
    const dedupeKey = `${parsed.merchantKey}:${parsed.amountCents}`;
    if (renewalSeen.has(dedupeKey)) continue;
    renewalSeen.add(dedupeKey);
    if (period !== "all_time") continue;
    addLine(componentMap, {
      id: `renewal:${dedupeKey}`,
      component: "renewal_savings",
      kind: "found",
      cents: parsed.amountCents,
      label: parsed.label,
      detail: `${compactCurrency(parsed.amountCents)} avoided renewal charge`,
      source: "Renewal tombstone",
      estimated: true,
    });
  }

  for (const outcome of Array.isArray(input.explicitSavingsOutcomes) ? input.explicitSavingsOutcomes : buildEmptySavingsOutcomeProvider()) {
    const beforeCents = cleanCents(Number(outcome.beforeCents));
    const afterCents = cleanCents(Number(outcome.afterCents));
    const cents = cleanCents(beforeCents - afterCents);
    if (cents <= 0) continue;
    const ts = parseDateMs(outcome.ts);
    if (!isInPeriod(ts, period, referenceDate)) continue;
    addLine(componentMap, {
      id: `outcome:${outcome.renewalId || outcome.kind}:${ts || cents}`,
      component: "renewal_savings",
      kind: "found",
      cents,
      label: sourceLabel(outcome.kind, "Confirmed savings"),
      detail: `${compactCurrency(cents)} confirmed savings outcome`,
      source: "Savings outcome provider",
      ...(ts ? { ts } : {}),
    });
  }

  const components = (COMPONENT_ORDER.map((component) => componentMap.get(component)).filter(Boolean) as ValueProofComponentSummary[])
    .map(aggregateRewardComponent);
  const foundLines = components.flatMap((component) => component.lines.filter((line) => line.kind === "found"));
  const missedLines = components.flatMap((component) => component.lines.filter((line) => line.kind === "missed"));
  return {
    period,
    totalFoundCents: foundLines.reduce((sum, line) => sum + line.cents, 0),
    totalMissedCents: missedLines.reduce((sum, line) => sum + line.cents, 0),
    components,
    foundLines,
    missedLines,
    excludedDemo: false,
  };
}
