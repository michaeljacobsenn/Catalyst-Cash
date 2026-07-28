import type React from "react";
import type { Card as PortfolioCard, CustomValuations, MerchantCategory } from "../../../types/index.js";

import { T } from "../../constants.js";
import { formatIsoDateMmDdYyyy } from "../../dateDisplay.js";
import { inferMerchantIdentity } from "../../../../shared/merchantIdentity.js";
import { rankCardsWithProjectedIncentives } from "../../cardIncentiveRecommendation.js";
import { categoryEvidenceQualifies, type CategoryEvidenceProvenance } from "../../nearbyMerchants.js";
import { getCardMultiplier, getOptimalCard, getVerifiedCardMultiplier, rankOptimalCards } from "../../rewardsCatalog.js";
import type { RewardOffer } from "../../rewardOffers.js";
import { evaluateRewardComparisonEvidence, type RewardComparisonEvidenceMode } from "./rewardEvidence";
import type { CategoryMeta } from "./types";

interface TransactionRewardInput {
  id?: string;
  date?: string;
  amount: number;
  isCredit?: boolean;
  pending?: boolean;
  category?: string | null;
  _categoryUserSet?: boolean;
  categoryEvidence?: CategoryEvidenceProvenance | null;
  subcategory?: string | null;
  accountId?: string | null;
  accountName?: string;
  linkedCardId?: string | null;
  linkedBankAccountId?: string | null;
  institution?: string;
  description?: string;
  merchantName?: string | null;
  merchantId?: string | null;
  merchantMcc?: number | string | null;
  merchantKey?: string | null;
  merchantBrand?: string | null;
  name?: string;
}

interface CsvTransaction {
  date: string;
  description?: string;
  amount: number;
  isCredit?: boolean;
  category?: string;
  subcategory?: string;
  accountId?: string | null;
  accountName?: string;
  linkedCardId?: string | null;
  linkedBankAccountId?: string | null;
  institution?: string;
  merchantName?: string | null;
  merchantId?: string | null;
  merchantMcc?: number | string | null;
  merchantKey?: string | null;
  merchantBrand?: string | null;
  pending?: boolean;
}

type MatchConfidence = "high" | "medium" | "low" | "none" | "bank";
const MIN_REWARD_MISS_INCREMENTAL_VALUE = 0.1;
const MIN_REWARD_MISS_INCREMENTAL_VALUE_UNCERTAIN = 0.25;

type UsedCardMatch = {
  card: PortfolioCard | null;
  confidence: MatchConfidence;
  source: "linked_card_id" | "plaid_account_id" | "last4" | "account_name" | "merchant_descriptor" | "institution" | "none";
};

export type RewardCapSpendMap = Record<string, Record<string, number>>;
export type StatementCycleSpendMap = RewardCapSpendMap;

export const CATEGORY_MAP = {
  "food and drink": { icon: "Utensils", color: "#F59E0B", bg: "rgba(245,158,11,0.10)" },
  groceries: { icon: "ShoppingCart", color: "#F59E0B", bg: "rgba(245,158,11,0.10)" },
  shopping: { icon: "ShoppingCart", color: "#8B5CF6", bg: "rgba(139,92,246,0.10)" },
  travel: { icon: "Plane", color: "#3B82F6", bg: "rgba(59,130,246,0.10)" },
  "gas and transportation": { icon: "Car", color: "#6366F1", bg: "rgba(99,102,241,0.10)" },
  transfer: { icon: "ArrowUpRight", color: "#6B7280", bg: "rgba(107,114,128,0.10)" },
  payments: { icon: "CreditCard", color: "#A855F7", bg: "rgba(168,85,247,0.10)" },
  "home and bills": { icon: "Home", color: "#0EA5E9", bg: "rgba(14,165,233,0.10)" },
  services: { icon: "Briefcase", color: "#14B8A6", bg: "rgba(20,184,166,0.10)" },
  subscriptions: { icon: "Wifi", color: "#A855F7", bg: "rgba(168,85,247,0.10)" },
  streaming: { icon: "Wifi", color: "#A855F7", bg: "rgba(168,85,247,0.10)" },
  "health and wellness": { icon: "Stethoscope", color: "#EF4444", bg: "rgba(239,68,68,0.10)" },
  "personal care": { icon: "Heart", color: "#EC4899", bg: "rgba(236,72,153,0.10)" },
  entertainment: { icon: "Gamepad2", color: "#EC4899", bg: "rgba(236,72,153,0.10)" },
  education: { icon: "GraduationCap", color: "#2563EB", bg: "rgba(37,99,235,0.10)" },
  "gifts and donations": { icon: "Gift", color: "#F43F5E", bg: "rgba(244,63,94,0.10)" },
  income: { icon: "Banknote", color: "#2ECC71", bg: "rgba(46,204,113,0.10)" },
  "fees and interest": { icon: "Building2", color: "#EF4444", bg: "rgba(239,68,68,0.10)" },
  insurance: { icon: "Building2", color: "#38BDF8", bg: "rgba(56,189,248,0.10)" },
  investment: { icon: "PiggyBank", color: "#2ECC71", bg: "rgba(46,204,113,0.10)" },
  childcare: { icon: "Baby", color: "#F59E0B", bg: "rgba(245,158,11,0.10)" },
};

const CATEGORY_ALIASES: Record<string, string> = {
  "atm withdrawal": "transfer",
  automotive: "gas and transportation",
  "bank fees": "fees and interest",
  community: "services",
  dining: "food and drink",
  doctor: "health and wellness",
  restaurants: "food and drink",
  "food and drink": "food and drink",
  fitness: "health and wellness",
  gas: "gas and transportation",
  "gas and transportation": "gas and transportation",
  "general services": "services",
  "government and non profit": "services",
  "government and nonprofit": "services",
  gym: "health and wellness",
  health: "health and wellness",
  healthcare: "health and wellness",
  interest: "fees and interest",
  medical: "health and wellness",
  "online shopping": "shopping",
  parking: "gas and transportation",
  shops: "shopping",
  "general merchandise": "shopping",
  "automotive fuel": "gas and transportation",
  "gas stations": "gas and transportation",
  fuel: "gas and transportation",
  payment: "payments",
  payments: "payments",
  "personal care": "personal care",
  recreation: "entertainment",
  "loan payments": "payments",
  "loan disbursements": "payments",
  service: "services",
  services: "services",
  "transfer in": "transfer",
  "transfer out": "transfer",
  transfer: "transfer",
  transportation: "gas and transportation",
  transport: "gas and transportation",
  "transportation gas": "gas and transportation",
  "transportation gas stations": "gas and transportation",
  transit: "gas and transportation",
  subscription: "subscriptions",
  subscriptions: "subscriptions",
  streaming: "streaming",
  "streaming services": "streaming",
  "entertainment streaming services": "streaming",
  insurance: "insurance",
  investment: "investment",
  investments: "investment",
  utilities: "home and bills",
  "rent and utilities": "home and bills",
  "home improvement": "home and bills",
  "gifts and donations": "gifts and donations",
};

const CATEGORY_LABELS: Record<string, string> = {
  "food and drink": "Food & Drink",
  groceries: "Groceries",
  shopping: "Shopping",
  travel: "Travel",
  "gas and transportation": "Gas & Transportation",
  transfer: "Transfer",
  payments: "Payments",
  "home and bills": "Home & Bills",
  services: "Services",
  subscriptions: "Subscriptions",
  "health and wellness": "Health & Wellness",
  "personal care": "Personal Care",
  entertainment: "Entertainment",
  education: "Education",
  "gifts and donations": "Gifts & Donations",
  income: "Income",
  "fees and interest": "Fees & Interest",
  insurance: "Insurance",
  investment: "Investment",
  childcare: "Childcare",
  other: "Other",
};

const PAYMENT_DESCRIPTION_PATTERNS = [
  /\bmobile payment\b/i,
  /\bonline payment\b/i,
  /\bpayment thank you\b/i,
  /\bthank you\b/i,
  /\bautopay\b/i,
];

const NON_REWARD_CATEGORY_KEYS = new Set([
  "fees and interest",
  "income",
  "investment",
  "payments",
  "transfer",
]);

const NON_REWARD_DESCRIPTION_PATTERNS = [
  /\b(?:ach|wire)?\s*transfer\b/i,
  /\b(?:roth|traditional)?\s*ira\s+contribution\b/i,
  /\b401\s*\(?k\)?\s+contribution\b/i,
  /\b(?:irs|treasury|state|federal|estimated|quarterly|income|property|payroll)?\s*tax(?:es)?\s+(?:payment|paymnt|return|rtn|filing|bill|due)\b/i,
  /\b(?:tax(?:es)?|dtf|department\s+of\s+taxation|franchise\s+tax\s+board)\b.*\b(?:payment|paymnt|return|rtn|bill|filing)\b/i,
  /\b(?:nys\s*dtf|ny\s*state\s*tax|us\s*treas(?:ury)?|irs\s*(?:usataxpymt|payment|direct\s*pay)?)\b/i,
  /\b(?:credit card|card|loan|mortgage)\s+payment\b/i,
  /\b(?:rent|tuition|student\s+loan|mortgage)\s+(?:payment|paymnt)\b/i,
  /\b(?:auto|car|vehicle)\s+(?:loan|lease|payment|financ(?:e|ial|ing))\b/i,
  /\bacura\s+zdx\b/i,
  /\b(?:acura|honda|toyota|ford|ally|gm|hyundai|kia|nissan|mazda|subaru|tesla)\s+(?:financial|finance|credit|payment|lease|loan)\b/i,
  /\bpayment thank you\b/i,
];

const PAYMENT_SHAPE_PATTERN = /\b(?:pmt|payment|paymnt|autopay|auto\s*pay|bill\s*pay|e-?pay|online\s+pay(?:ment)?)\b/i;
export const VEHICLE_FINANCE_BRAND_PATTERN = /\b(?:acura|honda|toyota|ford|ally|gm|hyundai|kia|nissan|mazda|subaru|tesla)\b/i;
export const CREDIT_CARD_PAYMENT_ISSUER_PATTERN = /\b(?:american\s+express|amex|bank\s+of\s+america|barclays|capital\s+one|chase|citi(?:bank|cards)?|citibank|discover|wells\s+fargo|synchrony|u\.?s\.?\s+bank|usaa|navy\s+federal|penfed|td\s+bank|fnbo|comenity|credit\s+one|apple\s+card|paypal\s+credit)\b/i;
const INVESTMENT_PROVIDER_PATTERN = /\b(?:vanguard|fidelity|charles\s+schwab|schwab|e\*?trade|etrade|robinhood|merrill(?:\s+lynch|\s+edge)?|td\s+ameritrade|ameritrade|betterment|wealthfront|sofi\s+invest|interactive\s+brokers|ibkr)\b/i;
const INVESTMENT_ACTION_PATTERN = /\b(?:buy|purchase|investment|invest|brokerage|securities|trade|transfer|contribution|deposit|ach)\b/i;

const PEER_TRANSFER_RAIL_PATTERNS = [
  /\bzelle\b/i,
  /\bvenmo\b/i,
  /\bcash\s*app\b/i,
  /\bcashapp\b/i,
  /\bp2p\b/i,
  /\bpeer\s*to\s*peer\b/i,
];

const PEER_TRANSFER_PHRASE_PATTERNS = [
  /\bmoney\s+(?:sent|received)\b/i,
  /\b(?:payment|transfer)\s+(?:to|from)\b/i,
  /\bperson\s*to\s*person\b/i,
];

const PEER_TRANSFER_GENERIC_NAMES = new Set([
  "cash app",
  "cashapp",
  "money sent",
  "money received",
  "payment from",
  "payment to",
  "transfer from",
  "transfer to",
  "venmo",
  "zelle",
]);

export function formatDateHeader(dateStr: string) {
  const d = new Date(dateStr + "T12:00:00");
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return formatIsoDateMmDdYyyy(d, dateStr);
}

export function formatMoney(amount: number, isCredit: boolean) {
  const formatted = amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
  return isCredit ? `+${formatted}` : formatted;
}

export function isTransactionInSameMonth(dateStr: string | null | undefined, referenceDate = new Date()) {
  if (!dateStr) return false;
  const year = referenceDate.getFullYear();
  const month = String(referenceDate.getMonth() + 1).padStart(2, "0");
  return dateStr.startsWith(`${year}-${month}-`);
}

export function buildCSV(transactions: CsvTransaction[]) {
  const headers = ["Date", "Description", "Amount", "Type", "Category", "Account", "Institution", "Pending"];
  const escapeCell = (value: string | number | boolean | null | undefined) => {
    const text = String(value ?? "");
    const neutralized = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${neutralized.replace(/"/g, '""')}"`;
  };
  const rows = transactions.map(t =>
    [
      t.date,
      escapeCell(t.description || ""),
      t.isCredit ? t.amount : -t.amount,
      t.isCredit ? "Credit" : "Debit",
      escapeCell(getCategoryLabel(t.category, t.description)),
      escapeCell(t.accountName || ""),
      escapeCell(t.institution || ""),
      t.pending ? "Yes" : "No",
    ].join(",")
  );
  return [headers.join(","), ...rows].join("\n");
}

export function normalizeTransactionResult(result: { data?: unknown[]; transactions?: unknown[]; fetchedAt?: string } | null | undefined) {
  return {
    data: result?.data || result?.transactions || [],
    fetchedAt: result?.fetchedAt || "",
  };
}

export function getNormalizedCategoryKey(category: string | null | undefined, description: string | null | undefined = "") {
  const raw = String(category || "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const normalizedDescription = String(description || "").toLowerCase().trim();
  if (PAYMENT_DESCRIPTION_PATTERNS.some((pattern) => pattern.test(normalizedDescription))) {
    return "payments";
  }
  if (!raw) return "other";
  const canonical = CATEGORY_ALIASES[raw] || raw;
  return canonical in CATEGORY_MAP ? canonical : "other";
}

export function isPaymentTransferOrLoanCategory(
  category: string | null | undefined,
  subcategory: string | null | undefined = "",
  description: string | null | undefined = "",
) {
  const normalized = getNormalizedCategoryKey(category, description);
  if (normalized === "payments" || normalized === "transfer") return true;
  return /\b(?:loan|loans|payment|payments|transfer|transfers)\b/i.test(`${category || ""} ${subcategory || ""}`);
}

export function getCategoryLabel(category: string | null | undefined, description: string | null | undefined = "") {
  const key = getNormalizedCategoryKey(category, description);
  return CATEGORY_LABELS[key] || key.replace(/\b\w/g, (char) => char.toUpperCase());
}

export function getKnownTransactionCategoryKeys() {
  return Object.keys(CATEGORY_LABELS).sort();
}

function cleanPeerTransferName(value?: string | null) {
  return String(value || "")
    .replace(/\b(?:zelle|venmo|cash\s*app|cashapp|paypal)\b/gi, " ")
    .replace(/\bmoney\s+(?:sent|received)\b/gi, " ")
    .replace(/\b(?:payment|transfer)\s+(?:to|from)\b/gi, " ")
    .replace(/\bperson\s*to\s*person\b/gi, " ")
    .replace(/\b(?:sent|received)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCaseAllCapsName(value: string) {
  if (!value || value !== value.toUpperCase()) return value;
  return value.toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
}

function hasUsefulCounterpartyName(value: string, fallbackValue: string) {
  const clean = value.replace(/[^a-z0-9]+/gi, " ").trim();
  if (!clean) return false;
  if (PEER_TRANSFER_GENERIC_NAMES.has(clean.toLowerCase())) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && words.length <= 5) return true;
  return clean.length > fallbackValue.replace(/[^a-z0-9]+/gi, " ").trim().length + 2;
}

export function isPeerTransferLikeTransaction(transaction: Pick<TransactionRewardInput, "category" | "subcategory" | "description" | "merchantName" | "name">) {
  const categoryText = `${transaction.category || ""} ${transaction.subcategory || ""}`;
  const descriptorText = `${transaction.description || ""} ${transaction.name || ""} ${transaction.merchantName || ""}`;
  const normalizedCategory = getNormalizedCategoryKey(transaction.category, transaction.description);
  const transferCategory = normalizedCategory === "transfer" || /\btransfer\b/i.test(categoryText);
  const hasPeerRail = PEER_TRANSFER_RAIL_PATTERNS.some(pattern => pattern.test(descriptorText));
  const hasPeerPhrase = PEER_TRANSFER_PHRASE_PATTERNS.some(pattern => pattern.test(descriptorText));
  const hasCounterpartyName = hasUsefulCounterpartyName(cleanPeerTransferName(transaction.name), transaction.description || "");
  return hasPeerRail || (transferCategory && (hasPeerPhrase || hasCounterpartyName));
}

export function getPeerTransferDisplayName(
  transaction: Pick<TransactionRewardInput, "description" | "merchantName" | "name">,
  fallbackValue = "Transfer",
) {
  const fallback = String(fallbackValue || "Transfer").trim() || "Transfer";
  const candidates = [transaction.name, transaction.description, transaction.merchantName, fallback];
  for (const candidate of candidates) {
    const cleaned = cleanPeerTransferName(candidate);
    if (hasUsefulCounterpartyName(cleaned, fallback)) return titleCaseAllCapsName(cleaned);
  }
  return fallback;
}

export function isNonRewardPaymentLikeText(text: string | null | undefined) {
  const description = String(text || "").trim();
  if (!description) return false;
  if (PAYMENT_SHAPE_PATTERN.test(description) && VEHICLE_FINANCE_BRAND_PATTERN.test(description)) return true;
  if (PAYMENT_SHAPE_PATTERN.test(description) && CREDIT_CARD_PAYMENT_ISSUER_PATTERN.test(description)) return true;
  if (INVESTMENT_PROVIDER_PATTERN.test(description) && INVESTMENT_ACTION_PATTERN.test(description)) return true;
  return NON_REWARD_DESCRIPTION_PATTERNS.some((pattern) => pattern.test(description));
}

export function isRewardEligibleTransaction(txn: TransactionRewardInput | null | undefined) {
  if (!txn || txn.pending || txn.isCredit || !txn.category || !(Number(txn.amount) > 0)) return false;
  const description = `${txn.description || ""} ${txn.name || ""} ${txn.merchantName || ""}`.trim();
  const rawCategory = String(txn.category || "").trim();
  const categoryKey = getNormalizedCategoryKey(txn.category, description);
  if (NON_REWARD_CATEGORY_KEYS.has(categoryKey)) return false;
  if (isPeerTransferLikeTransaction(txn)) return false;
  if (/\b(?:auto|automotive|car|vehicle)\b/i.test(rawCategory) && VEHICLE_FINANCE_BRAND_PATTERN.test(description)) return false;
  return !isNonRewardPaymentLikeText(description);
}

export function formatRewardRate(yieldValue: number | null | undefined) {
  if (typeof yieldValue !== "number" || Number.isNaN(yieldValue)) return "0.0%";
  const rounded = Math.round(yieldValue * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded.toFixed(1)}%` : `${rounded}%`;
}

export function formatTransactionTime(dateValue: string | null | undefined) {
  if (!dateValue || /^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return null;
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function findUsedCard(txn: TransactionRewardInput, cards: PortfolioCard[]): UsedCardMatch {
  const normalize = (value: string | null | undefined) =>
    String(value || "")
      .toLowerCase()
      .replace(/\bamex\b/g, " american express ")
      .replace(/\bbiz\b/g, " business ")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\b(credit card|card)\b/g, " ")
      .trim();
  const extractLast4 = (...values: Array<string | null | undefined>) => {
    const joined = values.join(" ");
    const matches = joined.match(/\b\d{4}\b/g);
    return matches?.[matches.length - 1] || "";
  };

  const accountName = normalize(txn.accountName);
  const accountId = String(txn.accountId || "").trim();
  const institution = normalize(txn.institution);
  const descriptor = normalize(txn.merchantName || txn.description || txn.name);
  const observedLast4 = extractLast4(txn.accountName, txn.description, txn.name);
  const linkedCardId = String(txn.linkedCardId || "").trim();

  const cardAliases = (card: PortfolioCard) =>
    [card.nickname, card.name]
      .map(alias => normalize(alias))
      .filter(alias => alias.length >= 4);

  if (linkedCardId) {
    const linkedCard = cards.find(card => String(card.id || "").trim() === linkedCardId);
    if (linkedCard) return { card: linkedCard, confidence: "high", source: "linked_card_id" };
  }

  if (accountId) {
    const plaidMatches = cards.filter(card => String(card._plaidAccountId || "").trim() === accountId);
    if (plaidMatches.length === 1) return { card: plaidMatches[0] || null, confidence: "high", source: "plaid_account_id" };
  }

  if (observedLast4) {
    const last4Matches = cards.filter(card => {
      const digits = String(card.last4 || card.mask || "").replace(/\D/g, "");
      return digits.length >= 4 && digits.endsWith(observedLast4);
    });
    if (last4Matches.length === 1) return { card: last4Matches[0] || null, confidence: "medium", source: "last4" };
  }

  if (accountName) {
    const accountMatches = cards.filter(card =>
      cardAliases(card).some(alias =>
        alias === accountName || alias.includes(accountName) || accountName.includes(alias)
      )
    );
    if (accountMatches.length === 1) return { card: accountMatches[0] || null, confidence: "medium", source: "account_name" };
  }

  if (descriptor) {
    const descriptorMatches = cards.filter(card =>
      cardAliases(card).some(alias => descriptor.includes(alias))
    );
    if (descriptorMatches.length === 1) return { card: descriptorMatches[0] || null, confidence: "low", source: "merchant_descriptor" };
  }

  if (institution) {
    const institutionMatches = cards.filter(card => {
      const cardInstitution = normalize(card.institution);
      return cardInstitution && (cardInstitution === institution || institution.includes(cardInstitution) || cardInstitution.includes(institution));
    });
    if (institutionMatches.length === 1) return { card: institutionMatches[0] || null, confidence: "low", source: "institution" };
  }

  return { card: null, confidence: "none", source: "none" };
}

function applySuperstoreRewardOverride(merchantIdentity: ReturnType<typeof inferMerchantIdentity>) {
  if (merchantIdentity.merchantBrand === "target" || merchantIdentity.merchantBrand === "walmart") {
    merchantIdentity.rewardCategory = "catch-all";
  }
  return merchantIdentity;
}

function resolveTransactionRewardCategoryEvidence(txn: TransactionRewardInput, manualPreview: boolean) {
  const inferredMerchantIdentity = applySuperstoreRewardOverride(inferMerchantIdentity({
    merchantId: txn.merchantId,
    merchantName: txn.merchantName || txn.description || txn.name || txn.accountName || "",
    description: txn.description || txn.name || txn.accountName || "",
    category: txn.category || "catch-all",
    subcategory: txn.subcategory || "",
    mcc: txn.merchantMcc,
  }));
  const mccIdentity = txn.merchantMcc == null
    ? null
    : inferMerchantIdentity({ mcc: txn.merchantMcc });
  const categoryIdentity = inferMerchantIdentity({
    category: txn.category || "",
    subcategory: txn.subcategory || "",
  });
  const evidence = txn.categoryEvidence;
  const providerUsesMcc = Boolean(
    evidence?.origin === "provider-receipt" &&
    evidence.provider === "plaid" &&
    txn.merchantMcc != null
  );
  const expectedCategory = (providerUsesMcc
    ? mccIdentity?.rewardCategory
    : categoryIdentity.rewardCategory) || "catch-all";
  const categoryEvidenceQualified = categoryEvidenceQualifies(evidence, {
    category: expectedCategory as MerchantCategory,
    recordId: txn.id,
    ...(providerUsesMcc ? { providerCategoryCode: txn.merchantMcc } : {}),
  });
  const qualifiedRewardCategory = categoryEvidenceQualified ? evidence.category : null;
  const mccEvidenceQualified = Boolean(categoryEvidenceQualified && providerUsesMcc);
  const rewardCategory = manualPreview
    ? inferredMerchantIdentity.rewardCategory || txn.category || "catch-all"
    : qualifiedRewardCategory || "catch-all";
  const merchantIdentity = manualPreview
    ? inferredMerchantIdentity
    : {
        ...inferredMerchantIdentity,
        merchantId: null,
        merchantKey: null,
        merchantBrand: null,
        merchantType: mccEvidenceQualified ? mccIdentity?.merchantType || null : null,
        merchantMcc: mccEvidenceQualified ? mccIdentity?.merchantMcc ?? null : null,
        rewardCategory,
        isTravelPortal: false,
        travelPortalBrand: null,
        isDirectTravelMerchant: Boolean(mccEvidenceQualified && mccIdentity?.isDirectTravelMerchant),
      };

  return { merchantIdentity, rewardCategory, categoryEvidenceQualified };
}

export function buildRewardComparison(
  txn: TransactionRewardInput,
  cards: PortfolioCard[],
  customValuations: CustomValuations | undefined,
  options: { usedCaps?: Record<string, Record<string, number> | number | string>; activeOffers?: RewardOffer[]; transactionDate?: string | Date; evidenceReferenceDate?: string | Date; cardIncentives?: unknown; evidenceMode?: RewardComparisonEvidenceMode } = {}
) {
  if (!isRewardEligibleTransaction(txn) || !Array.isArray(cards) || cards.length === 0) {
    return null;
  }

  const manualPreview = options.evidenceMode === "manual-preview";
  const {
    merchantIdentity,
    rewardCategory,
    categoryEvidenceQualified,
  } = resolveTransactionRewardCategoryEvidence(txn, manualPreview);
  const rankingOptions = {
    merchantIdentity,
    merchantId: txn.merchantId,
    merchantName: txn.merchantName || txn.description || txn.name || "",
    spendAmount: txn.amount,
    transactionDate: options.transactionDate || txn.date,
    capMode: "conservative",
    usedCaps: options.usedCaps || {},
    activeOffers: manualPreview ? options.activeOffers || [] : [],
    evidenceMode: options.evidenceMode,
  };
  const baseRankedCards = rankOptimalCards(
    cards,
    rewardCategory,
    customValuations,
    rankingOptions
  ) || [];
  const incentiveTransaction: import("./types").TransactionRecord = {
    date: txn.date || new Date(options.transactionDate || Date.now()).toISOString().slice(0, 10),
    amount: txn.amount,
    category: txn.category || "catch-all",
    ...(txn.description ? { description: txn.description } : {}),
    ...(txn.name ? { name: txn.name } : {}),
    ...(txn.merchantName ? { merchantName: txn.merchantName } : {}),
    ...(txn.subcategory ? { subcategory: txn.subcategory } : {}),
    ...(txn.isCredit !== undefined ? { isCredit: txn.isCredit } : {}),
    ...(txn.pending !== undefined ? { pending: txn.pending } : {}),
  };
  const rankedCards = rankCardsWithProjectedIncentives({
    cards: baseRankedCards,
    cardIncentives: manualPreview ? options.cardIncentives : [],
    spendAmountUsd: txn.amount,
    ...(options.transactionDate || txn.date ? { transactionDate: options.transactionDate || txn.date } : {}),
    transaction: incentiveTransaction,
  });
  const bestCard = rankedCards[0] || null;
  if (!bestCard) return null;

  const usedCardMatch = findUsedCard(txn, cards);
  const usedCard = usedCardMatch.card;
  const isKnownBankAccount = Boolean(txn.linkedBankAccountId && !txn.linkedCardId);
  let actualYield: number | null = isKnownBankAccount ? 0.0 : manualPreview ? 1.0 : null;
  let usedCardData: ReturnType<typeof getOptimalCard> = null;

  if (usedCard) {
    usedCardData = getOptimalCard([usedCard], rewardCategory, customValuations, {
      merchantIdentity,
      merchantId: txn.merchantId,
      merchantName: txn.merchantName || txn.description || txn.name || "",
      spendAmount: txn.amount,
      transactionDate: options.transactionDate || txn.date,
      capMode: "conservative",
      usedCaps: options.usedCaps || {},
      activeOffers: manualPreview ? options.activeOffers || [] : [],
      evidenceMode: options.evidenceMode,
    });
    if (usedCardData && Number.isFinite(Number(usedCardData.effectiveYield))) {
      actualYield = Number(usedCardData.effectiveYield);
    }
  }
  const rankedUsedCard = usedCard && actualYield != null
    ? rankCardsWithProjectedIncentives({
        cards: [{
          ...usedCard,
          effectiveYield: actualYield,
        }],
        cardIncentives: manualPreview ? options.cardIncentives : [],
        spendAmountUsd: txn.amount,
        ...(options.transactionDate || txn.date ? { transactionDate: options.transactionDate || txn.date } : {}),
        transaction: incentiveTransaction,
      })[0] || null
    : null;

  const optimalYield = bestCard.effectiveYield || 0;
  const actualRewardValue = actualYield == null ? null : (txn.amount * actualYield) / 100;
  const optimalRewardValue = (txn.amount * optimalYield) / 100;
  const incrementalRewardValue = actualRewardValue == null
    ? null
    : Math.max(0, optimalRewardValue - actualRewardValue);
  const projectedOptimalMatchValue = Number(bestCard.cardIncentiveProjection?.projectedMatchValueUsd || 0);
  const projectedActualMatchValue = Number(rankedUsedCard?.cardIncentiveProjection?.projectedMatchValueUsd || 0);
  const optimalGuidanceValue = optimalRewardValue + projectedOptimalMatchValue;
  const actualGuidanceValue = actualRewardValue == null
    ? null
    : actualRewardValue + projectedActualMatchValue;
  const projectedGuidanceIncrementalValue = actualGuidanceValue == null
    ? null
    : Math.max(0, optimalGuidanceValue - actualGuidanceValue);
  const usedDisplayName =
    usedCard?.name || txn.accountName || txn.institution || "Used payment method";
  const {
    evidenceMode,
    homeEvidenceQualified,
    usedCardEvidenceQualified,
  } = evaluateRewardComparisonEvidence({
    manualPreview,
    categoryEvidenceQualified,
    ...(options.evidenceReferenceDate !== undefined
      ? { evidenceReferenceDate: options.evidenceReferenceDate }
      : {}),
    ...(txn.date !== undefined ? { transactionDate: txn.date } : {}),
    bestCard,
    usedCard,
    usedCardData,
    rankedUsedCard,
    isKnownBankAccount,
    ...(customValuations !== undefined ? { customValuations } : {}),
  });

  return {
    bestCard,
    usedCard,
    usedDisplayName,
    bestCardNotes: bestCard.rewardNotes || null,
    recommendationReasoning: bestCard.rewardReasoning || null,
    actualYield: manualPreview || usedCardEvidenceQualified ? actualYield : null,
    optimalYield: manualPreview || homeEvidenceQualified ? optimalYield : null,
    actualRewardValue: manualPreview || usedCardEvidenceQualified ? actualRewardValue : null,
    optimalRewardValue: manualPreview || homeEvidenceQualified ? optimalRewardValue : null,
    incrementalRewardValue: manualPreview || homeEvidenceQualified ? incrementalRewardValue : null,
    projectedOptimalMatchValue: manualPreview || homeEvidenceQualified ? projectedOptimalMatchValue : null,
    projectedActualMatchValue: manualPreview || usedCardEvidenceQualified ? projectedActualMatchValue : null,
    projectedGuidanceIncrementalValue: manualPreview || homeEvidenceQualified ? projectedGuidanceIncrementalValue : null,
    optimalGuidanceYield: manualPreview || homeEvidenceQualified ? Number(bestCard.guidanceYield || optimalYield) : null,
    actualGuidanceYield: manualPreview || usedCardEvidenceQualified
      ? Number(rankedUsedCard?.guidanceYield ?? actualYield ?? 0)
      : null,
    incentiveProjection: manualPreview || homeEvidenceQualified ? bestCard.cardIncentiveProjection || null : null,
    usedOptimal: Boolean(
      (manualPreview || homeEvidenceQualified) &&
      actualYield != null &&
      Number(bestCard.guidanceYield || optimalYield) <= Number(rankedUsedCard?.guidanceYield ?? actualYield)
    ),
    usedCardMatched: Boolean(usedCard),
    usedCardMatchConfidence: isKnownBankAccount ? "bank" : usedCardMatch.confidence,
    usedCardMatchSource: isKnownBankAccount ? "linked_bank_account_id" : usedCardMatch.source,
    categoryEvidenceQualified,
    usedCardEvidenceQualified,
    homeEvidenceQualified,
    evidenceMode,
    merchantIdentity,
  };
}

export function shouldHighlightRewardMiss(comparison: {
  usedOptimal?: boolean;
  incrementalRewardValue?: number | null;
  usedCardMatched?: boolean;
  usedCardMatchConfidence?: MatchConfidence;
  homeEvidenceQualified?: boolean;
  evidenceMode?: RewardComparisonEvidenceMode;
  potentialExcluded?: boolean;
} | null | undefined) {
  if (
    !comparison ||
    (comparison.evidenceMode !== "manual-preview" && comparison.homeEvidenceQualified !== true) ||
    comparison.usedOptimal ||
    comparison.potentialExcluded
  ) return false;
  const incrementalValue = Number(comparison.incrementalRewardValue || 0);
  if (incrementalValue <= 0) return false;
  if (comparison.usedCardMatched) {
    return incrementalValue >= MIN_REWARD_MISS_INCREMENTAL_VALUE;
  }
  if (comparison.usedCardMatchConfidence === "high" || comparison.usedCardMatchConfidence === "medium") {
    return incrementalValue >= MIN_REWARD_MISS_INCREMENTAL_VALUE;
  }
  return incrementalValue >= MIN_REWARD_MISS_INCREMENTAL_VALUE_UNCERTAIN;
}

export function shouldHighlightProjectedIncentiveOpportunity(comparison: {
  projectedGuidanceIncrementalValue?: number | null;
  incentiveProjection?: unknown;
  homeEvidenceQualified?: boolean;
  evidenceMode?: RewardComparisonEvidenceMode;
  potentialExcluded?: boolean;
} | null | undefined) {
  if (
    !comparison ||
    (comparison.evidenceMode !== "manual-preview" && comparison.homeEvidenceQualified !== true) ||
    !comparison.incentiveProjection ||
    comparison.potentialExcluded
  ) return false;
  return Number(comparison.projectedGuidanceIncrementalValue || 0) >= MIN_REWARD_MISS_INCREMENTAL_VALUE;
}

function padDay(value: number) {
  return String(value).padStart(2, "0");
}

function getStatementCycleStart(card: PortfolioCard, referenceDate = new Date()) {
  const closeDay = Number(card?.statementCloseDay);
  if (!Number.isFinite(closeDay) || closeDay <= 0) return null;

  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const currentClose = new Date(year, month, Math.min(closeDay, 28), 12, 0, 0);
  const effectiveClose = referenceDate.getDate() > closeDay ? currentClose : new Date(year, month - 1, Math.min(closeDay, 28), 12, 0, 0);
  effectiveClose.setDate(effectiveClose.getDate() + 1);
  return `${effectiveClose.getFullYear()}-${padDay(effectiveClose.getMonth() + 1)}-${padDay(effectiveClose.getDate())}`;
}

function getPeriodStart(period: string | null | undefined, card: PortfolioCard, referenceDate = new Date()) {
  if (period === "year") {
    return `${referenceDate.getFullYear()}-01-01`;
  }
  if (period === "quarter") {
    const quarterMonth = Math.floor(referenceDate.getMonth() / 3) * 3;
    return `${referenceDate.getFullYear()}-${padDay(quarterMonth + 1)}-01`;
  }
  if (period === "month") {
    return `${referenceDate.getFullYear()}-${padDay(referenceDate.getMonth() + 1)}-01`;
  }
  return getStatementCycleStart(card, referenceDate);
}

export function estimateRewardCapUsage(
  cards: PortfolioCard[],
  transactions: TransactionRewardInput[],
  referenceDate = new Date(),
  options: { evidenceMode?: RewardComparisonEvidenceMode } = {}
): RewardCapSpendMap {
  const cardMap = new Map<string, PortfolioCard>();
  cards.forEach((card) => {
    const cardId = String(card?.id || "").trim();
    if (cardId) cardMap.set(cardId, card);
  });

  const cycleStarts = new Map<string, string>();

  return transactions.reduce<RewardCapSpendMap>((acc, txn) => {
    if (!isRewardEligibleTransaction(txn)) return acc;
    const linkedCardId = String(txn.linkedCardId || "").trim();
    if (!linkedCardId || !txn.date) return acc;
    const card = cardMap.get(linkedCardId);
    if (!card) return acc;

    const manualPreview = options.evidenceMode === "manual-preview";
    const {
      merchantIdentity,
      rewardCategory,
      categoryEvidenceQualified,
    } = resolveTransactionRewardCategoryEvidence(txn, manualPreview);
    if (!manualPreview && !categoryEvidenceQualified) return acc;
    const rewardInfo = options.evidenceMode === "manual-preview"
      ? getCardMultiplier(card.name, rewardCategory, {}, { merchantIdentity })
      : getVerifiedCardMultiplier(card, rewardCategory, {
          evidenceReferenceDate: referenceDate,
          merchantIdentity,
        });
    if (!rewardInfo?.cap) return acc;
    const capUsageKey = rewardInfo.capKey || rewardCategory;
    const periodKey = `${linkedCardId}:${capUsageKey}`;
    if (!cycleStarts.has(periodKey)) {
      const periodStart = getPeriodStart(rewardInfo.capPeriod, card, referenceDate);
      if (!periodStart) return acc;
      cycleStarts.set(periodKey, periodStart);
    }
    const periodStart = cycleStarts.get(periodKey);
    if (!periodStart || txn.date < periodStart) return acc;

    const nextCard = acc[linkedCardId] || {};
    nextCard[capUsageKey] = Math.round(((nextCard[capUsageKey] || 0) + txn.amount) * 100) / 100;
    acc[linkedCardId] = nextCard;
    return acc;
  }, {});
}

export function estimateStatementCycleSpend(
  cards: PortfolioCard[],
  transactions: TransactionRewardInput[],
  referenceDate = new Date(),
  options: { evidenceMode?: RewardComparisonEvidenceMode } = {}
): StatementCycleSpendMap {
  return estimateRewardCapUsage(cards, transactions, referenceDate, options);
}

type IconComponent = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export function getCategoryMeta(
  category: string | null | undefined,
  iconMap: Record<string, IconComponent>,
  description: string | null | undefined = ""
): CategoryMeta {
  const key = getNormalizedCategoryKey(category, description);
  const meta = CATEGORY_MAP[key as keyof typeof CATEGORY_MAP];
  if (!meta) {
    const fallbackIcon = iconMap.HelpCircle as IconComponent | undefined;
    return fallbackIcon
      ? { icon: fallbackIcon, color: T.text.dim, bg: "rgba(107,114,128,0.08)" }
      : { color: T.text.dim, bg: "rgba(107,114,128,0.08)" };
  }
  const icon = iconMap[meta.icon] as IconComponent | undefined;
  return icon
    ? { icon, color: meta.color, bg: meta.bg }
    : { color: meta.color, bg: meta.bg };
}
