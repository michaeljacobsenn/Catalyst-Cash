import type { Card } from "../types/index.js";
import { inferMerchantIdentity } from "../../shared/merchantIdentity.js";
import {
  getCardMultiplier,
  getHomeRewardRuleEvidence,
  getVerifiedCardMultiplier,
  getResolvedCatalogCard,
  getRewardsCatalogMetadata,
} from "./rewardsCatalog.js";
import {
  getLoyaltyProgramEstimatedPoints,
  isLoyaltyProgramRecordBound,
  type LoyaltyCardEstimate,
  type LoyaltyEstimateCardLink,
  type LoyaltyEstimateEntry,
  type LoyaltyProgram,
} from "./loyaltyPrograms.js";
import { isRewardEligibleTransaction } from "./tabs/transactionFeed/helpers.js";

interface LoyaltyEstimateTransaction {
  id?: string;
  date?: string;
  amount?: number;
  isCredit?: boolean;
  pending?: boolean;
  category?: string | null;
  subcategory?: string | null;
  linkedCardId?: string | null;
  merchantName?: string | null;
  merchantId?: string | null;
  merchantMcc?: number | string | null;
  merchantKey?: string | null;
  merchantBrand?: string | null;
  description?: string;
  name?: string;
  accountName?: string;
}
interface RewardRateInfo {
  multiplier: number;
  base: number;
  currency: string;
  cap: number | null;
}

function cleanId(value: unknown) {
  return String(value || "").trim();
}

function cleanDateKey(value: unknown) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) return null;
  const key = raw.slice(0, 10);
  const parsed = new Date(`${key}T12:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) ? key : null;
}

export function getLocalLoyaltyDateKey(value: Date | string | number = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function stableOpaqueKey(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function createAnchorId(programId: string, now: Date) {
  return `anchor-${now.getTime().toString(36)}-${stableOpaqueKey(programId)}`;
}

function getCardRewardCurrency(card: Card) {
  const resolved = getResolvedCatalogCard(card.name);
  return resolved?.rules?.currency ? String(resolved.rules.currency) : null;
}

export function getEligibleLoyaltyEstimateCards(cards: Card[] = [], rewardCurrency: string | null | undefined) {
  const currency = cleanId(rewardCurrency);
  if (!currency) return [];
  return cards
    .filter((card) =>
      !card.isCancelled &&
      Boolean(cleanId(card._plaidAccountId)) &&
      getCardRewardCurrency(card) === currency
    )
    .sort((left, right) =>
      String(left.nickname || left.name).localeCompare(String(right.nickname || right.name))
    );
}

export function getCurrentLoyaltyEstimateCardId(program: LoyaltyProgram) {
  const links = program.cardEstimate?.cardLinks || [];
  return [...links].reverse().find((link) => !link.inactiveOnDate)?.cardId || "";
}

function closeActiveLinks(links: LoyaltyEstimateCardLink[], inactiveOnDate: string) {
  return links.map((link) =>
    link.inactiveOnDate ? link : { ...link, inactiveOnDate }
  );
}

export function configureLoyaltyCardEstimate(
  program: LoyaltyProgram,
  {
    enabled,
    cardId,
    now = new Date(),
  }: {
    enabled: boolean;
    cardId?: string | null;
    now?: Date;
  }
): LoyaltyProgram {
  const selectedCardId = enabled ? cleanId(cardId) : "";
  const nextEnabled = Boolean(enabled && selectedCardId);
  const dateKey = getLocalLoyaltyDateKey(now);
  if (!dateKey) return program;

  const current = program.cardEstimate;
  const currentCardId = getCurrentLoyaltyEstimateCardId(program);
  if (current && current.enabled === nextEnabled && currentCardId === selectedCardId) {
    return program;
  }
  if (!current && !nextEnabled) return program;

  const anchoredAt = current?.anchoredAt || now.toISOString();
  const startsAfterDate = current?.startsAfterDate || dateKey;
  const anchorId = current?.anchorId || createAnchorId(program.id, now);
  const links = closeActiveLinks(current?.cardLinks || [], dateKey);
  if (nextEnabled) {
    links.push({
      cardId: selectedCardId,
      activeAfterDate: dateKey,
      inactiveOnDate: null,
    });
  }

  const cardEstimate: LoyaltyCardEstimate = {
    enabled: nextEnabled,
    anchorId,
    anchoredAt,
    startsAfterDate,
    anchorReason: current?.anchorReason || "initial",
    cardLinks: links,
    entries: current?.entries || [],
    estimatedPoints: getLoyaltyProgramEstimatedPoints(program),
    countedTransactionCount: current?.countedTransactionCount || 0,
    excludedTransactionCount: current?.excludedTransactionCount || 0,
    lastCalculatedAt: current?.lastCalculatedAt || null,
  };
  return { ...program, cardEstimate };
}

export function rebaselineLoyaltyProgramEstimate(
  program: LoyaltyProgram,
  officialBalance: number,
  now = new Date()
): LoyaltyProgram {
  const balance = Math.max(0, Math.round((Number(officialBalance) || 0) * 100) / 100);
  const current = program.cardEstimate;
  if (!current) return { ...program, balance };

  const dateKey = getLocalLoyaltyDateKey(now);
  if (!dateKey) return { ...program, balance };
  const activeLinks = current.cardLinks
    .filter((link) => !link.inactiveOnDate)
    .map((link) => ({ ...link, activeAfterDate: dateKey }));

  return {
    ...program,
    balance,
    cardEstimate: {
      ...current,
      anchorId: createAnchorId(program.id, now),
      anchoredAt: now.toISOString(),
      startsAfterDate: dateKey,
      anchorReason: "official_update",
      cardLinks: activeLinks,
      entries: [],
      estimatedPoints: 0,
      countedTransactionCount: 0,
      excludedTransactionCount: 0,
      lastCalculatedAt: null,
    },
  };
}

function findLinkForTransaction(
  links: LoyaltyEstimateCardLink[],
  cardId: string,
  transactionDate: string,
  startsAfterDate: string
) {
  if (transactionDate <= startsAfterDate) return null;
  return [...links].reverse().find((link) =>
    link.cardId === cardId &&
    transactionDate > link.activeAfterDate &&
    (!link.inactiveOnDate || transactionDate < link.inactiveOnDate)
  ) || null;
}

function getTransactionKey(transaction: LoyaltyEstimateTransaction) {
  const id = cleanId(transaction.id);
  return id ? `txn-${stableOpaqueKey(id)}` : null;
}

function getSourceFingerprint(transaction: LoyaltyEstimateTransaction, card: Card) {
  return stableOpaqueKey(JSON.stringify({
    amount: Number(transaction.amount),
    category: transaction.category || "",
    subcategory: transaction.subcategory || "",
    linkedCardId: transaction.linkedCardId || "",
    merchantId: transaction.merchantId || "",
    merchantMcc: transaction.merchantMcc || "",
    merchantKey: transaction.merchantKey || "",
    merchantBrand: transaction.merchantBrand || "",
    merchantName: transaction.merchantName || transaction.description || transaction.name || "",
    cardName: card.name,
    selectedBonusCategories: card.selectedBonusCategories || [],
    choiceBonusCategories: card.choiceBonusCategories || [],
    activeRotatingCategories: card.activeRotatingCategories || [],
    activeHighestSpendCategories: card.activeHighestSpendCategories || [],
    rewardRateOverrides: card.rewardRateOverrides || {},
  }));
}

function roundPoints(value: number) {
  return Math.round(value * 100) / 100;
}

function estimateEntryMatchesEvidence(entry: LoyaltyEstimateEntry, evidence: ReturnType<typeof getHomeRewardRuleEvidence>) {
  if (!evidence.eligible) return false;
  const entryObservedAt = Date.parse(String(entry.evidenceObservedAt || ""));
  const currentObservedAt = Date.parse(String(evidence.evidenceObservedAt || ""));
  return Number.isFinite(entryObservedAt)
    && Number.isFinite(currentObservedAt)
    && entryObservedAt <= currentObservedAt
    && entry.evidenceCardKey === evidence.cardKey
    && entry.evidenceAlgorithmVersion === evidence.evidenceAlgorithmVersion
    && entry.evidenceRowFactHash === evidence.rowFactHash
    && entry.evidenceClaimSetHash === evidence.claimSetHash
    && entry.evidenceSourcePolicyHash === evidence.sourcePolicyHash;
}

export function updateLoyaltyCardEstimate(
  program: LoyaltyProgram,
  cards: Card[] = [],
  transactions: LoyaltyEstimateTransaction[] = [],
  now = new Date(),
  options: { evidenceMode?: "verified" | "manual-preview" } = {}
) {
  const manualPreview = options.evidenceMode === "manual-preview";
  const tracking = program.cardEstimate;
  if (!tracking?.enabled) {
    return { program, counted: tracking?.countedTransactionCount || 0, excluded: tracking?.excludedTransactionCount || 0, updated: false };
  }
  if (!manualPreview && !isLoyaltyProgramRecordBound(program)) {
    const hasUnboundEstimate = tracking.entries.length > 0
      || tracking.estimatedPoints > 0
      || tracking.countedTransactionCount > 0;
    if (!hasUnboundEstimate) {
      return { program, counted: 0, excluded: transactions.length, updated: false };
    }
    return {
      program: {
        ...program,
        cardEstimate: {
          ...tracking,
          entries: [],
          estimatedPoints: 0,
          countedTransactionCount: 0,
          excludedTransactionCount: transactions.length,
          lastCalculatedAt: now.toISOString(),
        },
      },
      counted: 0,
      excluded: transactions.length,
      updated: true,
    };
  }

  const programCurrency = cleanId(program.rewardCurrency);
  const cardsById = new Map(cards.map((card) => [cleanId(card.id), card]));
  const entriesByKey = new Map(tracking.entries.map((entry) => [entry.transactionKey, entry]));
  let excluded = 0;

  for (const transaction of transactions) {
    const cardId = cleanId(transaction.linkedCardId);
    const transactionDate = cleanDateKey(transaction.date);
    if (!cardId || !transactionDate) continue;
    const link = findLinkForTransaction(tracking.cardLinks, cardId, transactionDate, tracking.startsAfterDate);
    if (!link) continue;

    const transactionKey = getTransactionKey(transaction);
    if (!transactionKey) {
      excluded += 1;
      continue;
    }
    const card = cardsById.get(cardId);
    const cardCurrency = card ? getCardRewardCurrency(card) : null;
    if (
      !card ||
      cardCurrency !== programCurrency ||
      transaction.pending ||
      !isRewardEligibleTransaction(transaction as Parameters<typeof isRewardEligibleTransaction>[0])
    ) {
      entriesByKey.delete(transactionKey);
      excluded += 1;
      continue;
    }

    const referenceDate = new Date(`${transactionDate}T12:00:00.000Z`);
    const rewardRuleEvidence = manualPreview
      ? null
      : getHomeRewardRuleEvidence(card.name, referenceDate, { transactionDate });
    if (!manualPreview && !rewardRuleEvidence?.eligible) {
      entriesByKey.delete(transactionKey);
      excluded += 1;
      continue;
    }

    const sourceFingerprint = getSourceFingerprint(transaction, card);
    const existing = entriesByKey.get(transactionKey);
    if (
      existing?.sourceFingerprint === sourceFingerprint
      && (manualPreview || (rewardRuleEvidence && estimateEntryMatchesEvidence(existing, rewardRuleEvidence)))
    ) continue;

    const merchantIdentity = inferMerchantIdentity({
      merchantId: transaction.merchantId,
      merchantName: transaction.merchantName || transaction.description || transaction.name || transaction.accountName || "",
      description: transaction.description || transaction.name || transaction.accountName || "",
      category: transaction.category || "catch-all",
      subcategory: transaction.subcategory || "",
      mcc: transaction.merchantMcc,
    });
    const rewardCategory = merchantIdentity.rewardCategory || transaction.category || "catch-all";
    const reward = (manualPreview
      ? getCardMultiplier(card.name, rewardCategory, {}, {
          card,
          merchantIdentity,
          transactionDate,
          referenceDate,
        })
      : getVerifiedCardMultiplier(card, rewardCategory, {
          evidenceReferenceDate: referenceDate,
          merchantIdentity,
          transactionDate,
        })) as RewardRateInfo | null;
    if (!reward || reward.currency !== programCurrency) {
      entriesByKey.delete(transactionKey);
      excluded += 1;
      continue;
    }

    // V1 is deliberately conservative around category caps because Catalyst
    // cannot prove how much cap spend occurred before the user's anchor.
    const multiplier = reward.cap != null ? reward.base : reward.multiplier;
    const points = roundPoints((Number(transaction.amount) || 0) * multiplier);
    if (!(points > 0)) {
      entriesByKey.delete(transactionKey);
      excluded += 1;
      continue;
    }

    const metadata = getRewardsCatalogMetadata(referenceDate);
    const entry: LoyaltyEstimateEntry = {
      transactionKey,
      sourceFingerprint,
      cardId,
      date: transactionDate,
      points,
      multiplier: roundPoints(multiplier),
      currency: programCurrency,
      catalogVersion: metadata.version || null,
      category: merchantIdentity.rewardCategory || transaction.category || null,
      evidenceCardKey: rewardRuleEvidence?.cardKey || null,
      evidenceObservedAt: rewardRuleEvidence?.evidenceObservedAt || null,
      evidenceAlgorithmVersion: rewardRuleEvidence?.evidenceAlgorithmVersion || null,
      evidenceRowFactHash: rewardRuleEvidence?.rowFactHash || null,
      evidenceClaimSetHash: rewardRuleEvidence?.claimSetHash || null,
      evidenceSourcePolicyHash: rewardRuleEvidence?.sourcePolicyHash || null,
    };
    entriesByKey.set(transactionKey, entry);
  }

  const entries = [...entriesByKey.values()].sort((left, right) =>
    left.date.localeCompare(right.date) || left.transactionKey.localeCompare(right.transactionKey)
  );
  const estimatedPoints = roundPoints(entries.reduce((sum, entry) => sum + entry.points, 0));
  const cardEstimate: LoyaltyCardEstimate = {
    ...tracking,
    entries,
    estimatedPoints,
    countedTransactionCount: entries.length,
    excludedTransactionCount: excluded,
    lastCalculatedAt: now.toISOString(),
  };
  return {
    program: { ...program, cardEstimate },
    counted: entries.length,
    excluded,
    updated: true,
  };
}
