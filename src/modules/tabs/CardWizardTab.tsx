  import React,{ lazy,Suspense,useEffect,useMemo,useRef,useState,type CSSProperties } from "react";
  import type { CatalystCashConfig,Card as PortfolioCard } from "../../types/index.js";
  import { classifyMerchant } from "../api.js";
  import { getShortCardLabel } from "../cards.js";
  import { DynamicFitText } from "../components/DynamicFitText.js";
  import BrandMark from "../components/BrandMark.js";
  import EmptyState from "../components/EmptyState.js";
  import EmptyStateTopAnchor, { EMPTY_STATE_ACTION_MIN_WIDTH, EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateDemoAction, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
  import { HeroMetric } from "../components/HeroMetric.js";
  import { T } from "../constants.js";
  import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
  import { buildDemoRewardArtifacts, buildDemoTransactions } from "../demoScenario.js";
  import { trackFirstBestCardLookup } from "../funnelAnalytics.js";
  import { log } from "../logger.js";
  import { inferMerchantIdentity } from "../../../shared/merchantIdentity.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import { getBestRewardOfferBoost, hydrateRewardOffersWithTransactions, isRewardOfferActionable, normalizeRewardOffers } from "../rewardOffers.js";
  import type { RewardOffer } from "../rewardOffers.js";
  import { ACTIVE_OFFERS_KEY, SIGNUP_BONUSES_KEY } from "../rewardsDecisionContext.js";
  import {
    REWARD_RATE_CORRECTIONS_KEY,
    buildRewardRateCorrectionReport,
    normalizeRewardRateCorrectionReports,
  } from "../rewardRateCorrections.js";
  import type { SignupBonus, SignupBonusProgress } from "../signupBonuses.js";
  import { SIGNUP_BONUS_PROGRESS_CACHE_KEY, normalizeSignupBonusProgressCache, normalizeSignupBonuses } from "../signupBonuses.js";
  import { haptic } from "../haptics.js";
  import { maskCurrencyText } from "../privacyDisplay.js";
  import { useValueProof } from "../valueProof/useValueProof.js";
  import CatalogFreshnessPill from "../rewards/CatalogFreshnessPill.js";
  import {
    AlertCircle,
    Check,
    ChevronDown,
    Clock,
    Coffee,
    CreditCard,
    DollarSign,
    Fuel,
    Gift,
    Info,
    BadgePercent,
    Package,
    Pill,
    Plane,
    RefreshCw,
    RotateCw,
    Search,
    Settings2,
    ShoppingCart,
    Smartphone,
    Store,
    Target,
    Train,
    TrendingUp,
    Tv,
    X
  } from "../icons";
  import { extractCategoryByKeywords,MERCHANT_DATABASE } from "../merchantDatabase.js";
  import { getCardMultiplier,VALUATIONS } from "../rewardsCatalog.js";
  import { REWARDS_RUNTIME_UPDATED_EVENT } from "../rewardsRuntime.js";
import { getHydratedStoredTransactions, STORED_TRANSACTIONS_UPDATED_EVENT } from "../storedTransactions.js";
  import { Badge,Card,InlineTooltip,Skeleton } from "../ui.js";
  import { db } from "../utils.js";
  import { estimateRewardCapUsage, getCategoryLabel, shouldHighlightRewardMiss } from "./transactionFeed/helpers";
  import { analyzeTransactionRewards } from "./transactionFeed/derived";
  import { SECTION_TONES, sectionMetricCellStyle, sectionOpenStyle } from "../sectionFrame.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));
const LazyProBanner = lazy(() => import("./ProBanner.js"));
const LazyRewardOffersPanel = lazy(() => import("./RewardOffersPanel.js"));
const LazySignupBonusPanel = lazy(() => import("./SignupBonusPanel.js"));
const LazyGeoSuggestWidget = lazy(() => import("../dashboard/GeoSuggestWidget.js"));

export function isDemoRewardsFinancialConfig(financialConfig: unknown) {
  return Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig);
}

export function buildDemoRewardTransactionsForConfig(financialConfig: unknown, referenceDate = new Date()) {
  if (!isDemoRewardsFinancialConfig(financialConfig)) return null;
  const demoStage = String((financialConfig as { _demoStage?: string } | null | undefined)?._demoStage || "everyday_momentum");
  return buildDemoTransactions(referenceDate, demoStage).filter((transaction) => {
    if (!transaction?.linkedCardId || transaction.isCredit) return false;
    const category = String(transaction.category || "").toLowerCase();
    return !["payments", "payment", "transfer", "income", "interest"].includes(category);
  });
}

export function buildDemoRewardArtifactsForConfig(financialConfig: unknown, referenceDate = new Date()) {
  if (!isDemoRewardsFinancialConfig(financialConfig)) return null;
  const demoStage = String((financialConfig as { _demoStage?: string } | null | undefined)?._demoStage || "everyday_momentum");
  return buildDemoRewardArtifacts(referenceDate, demoStage);
}

export async function getRewardTransactionsForMode({
  financialConfig,
  referenceDate = new Date(),
  loadStoredTransactions = getHydratedStoredTransactions,
}: {
  financialConfig: unknown;
  referenceDate?: Date;
  loadStoredTransactions?: typeof getHydratedStoredTransactions;
}) {
  const demoTransactions = buildDemoRewardTransactionsForConfig(financialConfig, referenceDate);
  if (demoTransactions) {
    return { source: "demo" as const, data: demoTransactions };
  }
  const stored = await loadStoredTransactions();
  return { source: "stored" as const, data: stored.data || [] };
}

// ── Controversial Merchants (coded differently across card issuers) ──
// These are merchants where the same transaction can be categorized under
// different spend categories depending on which card/issuer processes it.
const CONTROVERSIAL_MERCHANTS = {
  // Gas station convenience hybrids — gas at Chase/Citi, often "other" at Capital One/Amex
  "7-eleven":     { issuers: "Chase/Citi → Gas · Capital One → Other", tip: "7-Eleven codes as gas at most issuers but falls into catch-all at Capital One.", overrides: { "chase": "gas", "citi": "gas", "capital one": "catch-all", "amex": "catch-all" } },
  "wawa":         { issuers: "Chase/Citi → Gas · Amex → Other", tip: "Wawa codes as a gas/convenience purchase; category varies by issuer.", overrides: { "chase": "gas", "citi": "gas", "amex": "catch-all" } },
  "sheetz":       { issuers: "Chase → Gas · Capital One → Other", tip: "Sheetz is typically gas but some issuers treat it as general retail.", overrides: { "chase": "gas", "capital one": "catch-all" } },
  "casey's":      { issuers: "Chase → Gas · Others → Varies", tip: "Casey's General Store is often coded as gas but varies by issuer.", overrides: { "chase": "gas" } },
  "quiktrip":     { issuers: "Chase → Gas · Capital One → Other", tip: "QuikTrip typically codes as gas but varies across issuers.", overrides: { "chase": "gas", "capital one": "catch-all" } },
  "buc-ee's":     { issuers: "Chase → Gas · Others → Varies", tip: "Buc-ee's is a large gas/convenience chain; category varies by issuer.", overrides: { "chase": "gas" } },
  "speedway":     { issuers: "Chase → Gas · Others → Varies", tip: "Speedway codes as gas at most issuers but may vary.", overrides: { "chase": "gas" } },
  "circle k":     { issuers: "Chase → Gas · Capital One → Other", tip: "Circle K is often coded as gas but can fall into other categories.", overrides: { "chase": "gas", "capital one": "catch-all" } },
  "racetrac":     { issuers: "Various → Gas or Other", tip: "RaceTrac is a gas/convenience hybrid; coding varies by issuer.", overrides: {} },
  // Superstores — wholesale/superstore (no grocery bonus) at most, but some edge cases
  "walmart":      { issuers: "Most → Wholesale/Other · Amex Gold → Check Notes", tip: "Walmart usually misses grocery bonuses and codes as wholesale/other.", overrides: {} },
  "target":       { issuers: "Most → Wholesale/Other", tip: "Target usually codes as wholesale or general retail.", overrides: {} },
  "meijer":       { issuers: "Some → Groceries · Others → Wholesale", tip: "Meijer is coded as groceries at some issuers but wholesale/other at others.", overrides: { "chase": "groceries", "citi": "groceries" } },
  // Online ambiguity
  "paypal":       { issuers: "Citi/Chase → Online Shopping · Amex/Capital One → Catch-all", tip: "PayPal online-shopping bonuses vary by issuer.", overrides: { "citi": "online_shopping", "chase": "online_shopping", "amex": "catch-all", "capital one": "catch-all" } },
  "venmo":        { issuers: "Most → Catch-all", tip: "Venmo purchases vary widely; many issuers treat them as catch-all.", overrides: {} },
  // Travel ambiguity
  "airbnb":       { issuers: "Chase/Amex → Travel · Capital One → Catch-all", tip: "Airbnb codes as travel at premium cards but catch-all at others.", overrides: { "chase": "travel", "amex": "travel", "capital one": "catch-all" } },
  "vrbo":         { issuers: "Chase → Travel · Others → Catch-all", tip: "VRBO may or may not trigger travel bonuses depending on your card issuer.", overrides: { "chase": "travel", "amex": "travel" } },
  // Warehouse gas — same issuer can split gas vs membership
  "costco gas":   { issuers: "Citi Costco → Gas · Others → Varies", tip: "Costco gas usually codes as gas; membership fees do not.", overrides: { "citi": "gas" } },
  "sam's club":   { issuers: "Most → Wholesale · Walmart Visa → Special rate", tip: "Sam's Club often codes as wholesale clubs, not grocery.", overrides: {} },
};

function getControversialWarning(merchantName) {
  if (!merchantName) return null;
  const lower = merchantName.toLowerCase().trim();
  // Exact match
  if (CONTROVERSIAL_MERCHANTS[lower]) return CONTROVERSIAL_MERCHANTS[lower];
  // Partial match
  const key = Object.keys(CONTROVERSIAL_MERCHANTS).find(k => lower.includes(k) || k.includes(lower));
  return key ? CONTROVERSIAL_MERCHANTS[key] : null;
}

// Returns the category this specific issuer actually uses for a merchant, or null if no override known.
// e.g. getIssuerCategoryOverride("7-Eleven", "Capital One") → "catch-all"
//      getIssuerCategoryOverride("7-Eleven", "Chase") → "gas"
function getIssuerCategoryOverride(merchantName, institution) {
  if (!merchantName || !institution) return null;
  const entry = getControversialWarning(merchantName);
  if (!entry?.overrides || Object.keys(entry.overrides).length === 0) return null;
  const instLower = institution.toLowerCase();
  const matchKey = Object.keys(entry.overrides).find(k => instLower.includes(k) || k.includes(instLower));
  return matchKey ? entry.overrides[matchKey] : null;
}

const QUICK_CATEGORIES = [
  { id: "dining", label: "Dining", icon: Coffee, color: T.status.amber, bg: T.status.amberDim },
  { id: "groceries", label: "Groceries", icon: ShoppingCart, color: T.status.green, bg: T.status.greenDim },
  { id: "gas", label: "Gas", icon: Fuel, color: T.status.red, bg: T.status.redDim },
  { id: "travel", label: "Travel", icon: Plane, color: T.status.blue, bg: T.status.blueDim },
  { id: "transit", label: "Transit", icon: Train, color: T.accent.primary, bg: T.accent.primaryDim },
  { id: "online_shopping", label: "Online", icon: Package, color: T.status.purple, bg: T.status.purpleDim },
  { id: "streaming", label: "Streaming", icon: Tv, color: T.status.blue, bg: T.status.blueDim },
  { id: "wholesale_clubs", label: "Wholesale", icon: Store, color: T.accent.copper, bg: T.accent.copperDim },
  { id: "drugstores", label: "Pharmacy", icon: Pill, color: T.status.green, bg: T.status.greenDim },
];

const REWARD_CATEGORY_LABELS: Record<string, string> = {
  dining: "Dining",
  groceries: "Groceries",
  gas: "Gas",
  travel: "Travel",
  transit: "Transit",
  online_shopping: "Online shopping",
  streaming: "Streaming",
  wholesale_clubs: "Wholesale clubs",
  drugstores: "Pharmacy",
  "catch-all": "Everywhere else",
};

// ── Persistent Search History — stored via db for proper data-layer consistency ──
// Module-level cache so history persists across tab navigation without re-fetching.
const HISTORY_KEY = "cw-search-history";
interface MerchantOption {
  id?: string | number;
  name: string;
  category: string;
  color?: string | null;
}

interface RewardInfo {
  multiplier: number;
  effectiveYield: number;
  isFlexible: boolean;
  potentialMax: number | null;
  base: number;
  currency: string;
  cap: number | null;
  capPeriod?: string | null;
  cpp: number;
  notes: string | null;
  rotating: number | null;
  choiceBonus?: number | null;
  highestSpendActive?: boolean;
  mobileWallet: number | null;
}

type Recommendation = Omit<PortfolioCard, "notes"> & {
  multiplier: number;
  currentMultiplier: number;
  effectiveYield: number;
  isFlexible: boolean;
  potentialMax: number | null;
  baseMultiplier: number;
  currency: string;
  cap: number | null;
  usedCap: number;
  blendedMsg: string | null;
  isCappedOut: boolean;
  cpp: number;
  utilization: number;
  notes?: string;
  rotating: number | null;
  mobileWallet: number | null;
  issuerCategory: string | null;
  effectiveCategory: string;
  rewardOffer?: RewardOffer | null;
  rewardOfferValue?: number;
  rewardOfferYieldBoost?: number;
  signupBonusProgress?: SignupBonusProgress | null;
  signupBonusYield?: number;
};

interface RewardSnapshotSummary {
  analyzedCount: number;
  totalMissedValue: number;
  badTxns: number;
  optimalTxns: number;
  topMissedTransaction: {
    merchant: string;
    bestCard: string;
    delta: number;
    category: string;
  } | null;
  topMissedCategories: Array<{
    category: string;
    delta: number;
    bestCard: string;
  }>;
  topMissedTransactions: Array<{
    merchant: string;
    bestCard: string;
    delta: number;
    category: string;
    amount: number;
    usedPayment: string;
  }>;
}

interface RewardCategoryLeader {
  categoryId: string;
  label: string;
  icon: typeof QUICK_CATEGORIES[number]["icon"];
  color: string;
  bg: string;
  winner: PortfolioCard | null;
  effectiveYield: number;
  rateLabel: string;
}

let searchHistory: MerchantOption[] = [];
// Async load on module init — brief empty state on first render is acceptable
db.get(HISTORY_KEY).then(val => { if (Array.isArray(val)) searchHistory = val as MerchantOption[]; }).catch(() => {});

function addToHistory(merchant: MerchantOption) {
  if (!merchant || !merchant.name) return;
  searchHistory = [merchant, ...searchHistory.filter(m => m.name !== merchant.name)].slice(0, 5);
  db.set(HISTORY_KEY, searchHistory);
}

let cachedQuery = "";
let cachedCategory: string | null = null;
let cachedMerchant: MerchantOption | null = null;

interface CardWizardTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  mode?: "best-card" | "rewards";
  onDemoAudit?: () => void;
}

type UsedCaps = Record<string, number | "">;
export const USED_CAPS_KEY = "cw-used-caps";
type StatementCycleSpendMap = Record<string, Record<string, number>>;

function modernFrameStyle(options: { accent?: string; padding?: string | number } = {}): CSSProperties {
  return {
    padding: options.padding ?? "16px",
  };
}

function iconTileStyle(color: string, size = 34): CSSProperties {
  return {
    width: size,
    height: size,
    borderRadius: T.radius.sm - 1,
    background: `${color}12`,
    border: `1px solid ${color}18`,
    color,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  };
}

function eyebrowStyle(): CSSProperties {
  return {
    fontSize: 10,
    fontWeight: 850,
    color: T.text.dim,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    fontFamily: T.font.mono,
  };
}

function formatRewardNumber(value: number) {
  const normalized = Number.isFinite(value) ? Number.parseFloat(value.toFixed(2)) : 0;
  return Number.isInteger(normalized) ? String(normalized) : normalized.toString();
}

function formatRewardRate(multiplier: number, currency: string) {
  return currency === "CASH"
    ? `${formatRewardNumber(multiplier)}% cash back`
    : `${formatRewardNumber(multiplier)}x points`;
}

function formatRewardRateShort(multiplier: number, currency: string) {
  return currency === "CASH" ? `${formatRewardNumber(multiplier)}%` : `${formatRewardNumber(multiplier)}x`;
}

function formatCompactCurrency(value: number | null | undefined) {
  const numeric = Number(value) || 0;
  if (Math.abs(numeric) >= 1000) {
    const short = Math.abs(numeric) >= 10000 ? (numeric / 1000).toFixed(0) : (numeric / 1000).toFixed(1);
    return `$${short}k`;
  }
  return numeric.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

export function buildRewardsOperationalSummary({
  signupBonuses = [],
  activeOffers = [],
}: {
  signupBonuses?: SignupBonus[];
  activeOffers?: RewardOffer[];
}) {
  const activeBonuses = signupBonuses.filter((bonus) => {
    if (!bonus) return false;
    if (bonus.endDate) {
      const deadline = new Date(`${bonus.endDate}T23:59:59`);
      if (Number.isFinite(deadline.getTime()) && deadline.getTime() < Date.now()) return false;
    }
    return true;
  });
  const nextDeadline = activeBonuses
    .filter((bonus) => bonus.endDate)
    .sort((left, right) => String(left.endDate).localeCompare(String(right.endDate)))[0]?.endDate || null;

  const actionableOffers = activeOffers.filter((offer) => isRewardOfferActionable(offer));

  return [
    { label: "Active bonuses", value: String(activeBonuses.length), detail: activeBonuses.length === 1 ? "offer tracked" : "offers tracked" },
    { label: "Active offers", value: String(actionableOffers.length), detail: actionableOffers.length === 1 ? "card offer" : "card offers" },
    { label: "Next deadline", value: nextDeadline ? formatIsoDateMmDdYyyy(nextDeadline, nextDeadline) : "None", detail: nextDeadline ? "welcome offer" : "no deadlines" },
  ];
}

type RewardsOperationalSummaryMetric = ReturnType<typeof buildRewardsOperationalSummary>[number];

interface RewardsTrackerHeaderProps {
  denseEmbedded?: boolean;
  embedded?: boolean;
  isNarrowPhone?: boolean;
  rewardsTrackerTitleSize?: number;
  summary: RewardsOperationalSummaryMetric[];
}

export function RewardsTrackerHeader({
  denseEmbedded = false,
  embedded = false,
  isNarrowPhone = false,
  rewardsTrackerTitleSize = 28,
  summary,
}: RewardsTrackerHeaderProps) {
  const hasSummaryActivity = summary.some((metric) => metric.value !== "0" && metric.value !== "None");
  return (
    <div className="fade-in" data-rewards-tracker-header="true" style={{ marginTop: embedded ? 0 : 8, display: "grid", gap: 12, paddingBottom: 4, borderBottom: `1px solid ${T.border.subtle}` }}>
      <div style={eyebrowStyle()}>
        Rewards
      </div>
      <h1 style={{ fontSize: rewardsTrackerTitleSize, fontWeight: 900, color: T.text.primary, margin: 0, letterSpacing: 0, lineHeight: 1.08 }}>
        Bonuses and activated offers
      </h1>
      <p style={{ fontSize: denseEmbedded ? 11.5 : 12.5, color: T.text.secondary, maxWidth: 520, lineHeight: 1.45, margin: 0 }}>
        Track welcome bonuses and the few issuer offers worth remembering. Best-card search lives in the Best Card tab.
      </p>
      {hasSummaryActivity && (
        <div
          data-rewards-operational-summary="true"
          style={{
            display: "grid",
            gridTemplateColumns: isNarrowPhone ? "repeat(3, minmax(0, 1fr))" : "repeat(3, minmax(120px, 1fr))",
            gap: 8,
            paddingTop: 2,
          }}
        >
          {summary.map((metric) => (
            <div
              key={metric.label}
              style={{
                minWidth: 0,
                padding: "10px 0",
                borderTop: `1px solid ${T.border.subtle}`,
              }}
            >
              <div style={{ color: T.text.dim, fontSize: 10, fontWeight: 850, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {metric.label}
              </div>
              <div style={{ marginTop: 4, color: T.text.primary, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
                {metric.value}
              </div>
              <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 10.5, lineHeight: 1.25, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {metric.detail}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function formatRewardCategoryLabel(value: string | null | undefined) {
  const key = String(value || "").trim();
  if (!key) return "Everyday spending";
  return REWARD_CATEGORY_LABELS[key] || key.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatTightCardLabel(value: string | null | undefined) {
  const cleaned = String(value || "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\b(?:card|rewards|signature|cash rewards)\b/gi, "")
    .replace(/\bBlue Cash Everyday\b/i, "Blue Cash")
    .replace(/\bFreedom Unlimited\b/i, "Freedom")
    .replace(/\bSavorOne\b/i, "Savor")
    .replace(/\bVenture X\b/i, "Venture X")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean);
  return words.length > 3 ? words.slice(0, 3).join(" ") : cleaned;
}

function toTitleCaseLabel(value: string) {
  const lowerCaseWords = new Set(["and", "of", "for", "the", "to", "at", "on", "in"]);
  return value
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((token) => {
      if (lowerCaseWords.has(token)) return token;
      if (token.length <= 3 && /^[a-z]+$/.test(token) && token !== "pay") return token.toUpperCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    })
    .join(" ");
}

function formatMerchantSurfaceLabel(value: string | null | undefined, categoryId?: string | null) {
  const raw = String(value || "")
    .replace(/[*_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return categoryId ? `${formatRewardCategoryLabel(categoryId)} purchase` : "Purchase";

  const cleaned = raw
    .replace(/\b(?:debit|purchase|checkcard|pending|withdrawal|recurring|payment|online|visa|mastercard|pos)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const display = toTitleCaseLabel(cleaned || raw);
  const tokens = display.split(" ").filter(Boolean);
  const looksLikeInternalCode =
    /\b(?:IRS|DMV|DTF|PIT|ACH|NYS)\b/i.test(raw) ||
    (tokens.length >= 3 && tokens.every((token) => token.length <= 4));

  if (looksLikeInternalCode && categoryId) {
    return `${formatRewardCategoryLabel(categoryId)} purchase`;
  }
  return display;
}

function getCardAccent(card: Pick<PortfolioCard, "institution" | "name">) {
  const label = `${card.institution || ""} ${card.name || ""}`.toLowerCase();
  if (label.includes("chase") || label.includes("sapphire") || label.includes("freedom")) return "#6D8ED9";
  if (label.includes("capital one") || label.includes("venture") || label.includes("quicksilver") || label.includes("savor")) return "#E87284";
  if (label.includes("american express") || label.includes("amex")) return "#4AC7E8";
  if (label.includes("citi")) return "#4EA8DE";
  if (label.includes("discover")) return "#F2A65A";
  if (label.includes("wells")) return "#D35D5D";
  return T.accent.primary;
}

function BestCardFace({ card, label, compact }: { card: PortfolioCard; label: string; compact: boolean }) {
  const cardFaceAccent = getCardAccent(card);
  const winnerLastFour = String(card.last4 || card.mask || "").replace(/\D/g, "").slice(-4);
  const cardIssuer = card.issuer || card.institution || card.name;
  return (
    <div
      data-best-card-result-card-face="true"
      aria-hidden="true"
      style={{
        justifySelf: compact ? "end" : "end",
        alignSelf: "center",
        width: compact ? 132 : 164,
        height: compact ? 82 : 98,
        borderRadius: T.radius.lg,
        border: `1px solid ${cardFaceAccent}30`,
        background: `linear-gradient(135deg, ${cardFaceAccent}20, ${T.bg.surface} 54%, ${cardFaceAccent}10)`,
        boxShadow: "none",
        overflow: "hidden",
        position: "relative",
      }}
    >
      <div style={{ position: "absolute", inset: 0, borderTop: `2px solid ${cardFaceAccent}55` }} />
      <div style={{ position: "relative", zIndex: 1, height: "100%", padding: compact ? "11px 12px" : "12px 14px", display: "grid", alignContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <BrandMark
            identifier={cardIssuer}
            kind="issuer"
            size="sm"
            fallback={cardIssuer}
            imageFit="contain"
            imageLoading="eager"
            imagePadding={0}
            style={{
              width: 24,
              height: 24,
              minWidth: 24,
              minHeight: 24,
              borderRadius: 8,
              border: "none",
              background: "transparent",
              boxShadow: "none",
            }}
          />
          <span style={{ color: cardFaceAccent, fontSize: 8.5, fontWeight: 900, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: 0 }}>
            Card
          </span>
        </div>
        <div style={{ display: "grid", gridTemplateRows: compact ? "25px auto" : "28px auto", gap: 5, minWidth: 0, alignItems: "end" }}>
          <DynamicFitText
            dataRole="best-card-face-name"
            title={label}
            steps={[
              { fontSize: compact ? 10.5 : 11.5, lineHeight: 1.08 },
              { fontSize: compact ? 9.5 : 10.5, lineHeight: 1.08 },
              { fontSize: compact ? 8.5 : 9.5, lineHeight: 1.08 },
              { fontSize: compact ? 7.5 : 8.5, lineHeight: 1.08 },
            ]}
            style={{
              color: T.text.primary,
              fontWeight: 900,
              letterSpacing: 0,
              overflow: "hidden",
              textOverflow: "clip",
              whiteSpace: "nowrap",
              alignSelf: "center",
              maxHeight: compact ? 25 : 28,
            }}
          >
            {label}
          </DynamicFitText>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ width: 34, height: 3, borderRadius: 999, background: `${cardFaceAccent}38` }} />
            {winnerLastFour.length === 4 ? (
              <span style={{ color: T.text.secondary, fontFamily: T.font.mono, fontSize: 10, fontWeight: 850, fontVariantNumeric: "tabular-nums" }}>
                •••• {winnerLastFour}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function formatMatchSourceLabel(value: string) {
  if (value === "ai") return "AI match";
  if (value === "keyword") return "Suggested category";
  if (value === "category") return "Manual category";
  if (value === "nearby") return "Nearby pick";
  return "Saved merchant";
}

const VALUATION_SHORT_LABELS: Record<string, string> = {
  CHASE_UR: "Chase",
  AMEX_MR: "Amex",
  CAPITAL_ONE: "Cap One",
  CITI_TYP: "Citi",
  BILT: "Bilt",
  CASH: "Cash",
  DELTA_SKYMILES: "Delta",
  UNITED_MILES: "United",
  AA_AADVANTAGE: "AA",
  SOUTHWEST_RR: "Southwest",
  HILTON_HONORS: "Hilton",
  MARRIOTT_BONVOY: "Marriott",
  HYATT_POINTS: "Hyatt",
  IHG_POINTS: "IHG",
  JETBLUE_POINTS: "JetBlue",
  ALASKA_MILES: "Alaska",
  AEROPLAN: "Aeroplan",
  AVIOS: "Avios",
};

function formatValuationLabel(currency: string) {
  return VALUATION_SHORT_LABELS[currency] || currency.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function parseCatalogDateLike(value: string | null) {
  const match = String(value || "").match(/\d{4}-\d{2}-\d{2}/);
  if (!match) return null;
  const date = new Date(`${match[0]}T00:00:00`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function formatCatalogDateLabel(value: string | null) {
  const date = parseCatalogDateLike(value);
  if (!date) return null;
  return date.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
}

function formatLatestCatalogDateLabel(values: Array<string | null>) {
  const latest = values
    .map((value) => parseCatalogDateLike(value))
    .filter((date): date is Date => Boolean(date))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (!latest) return null;
  return latest.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
}

function readCatalogServerDate(value: string | null) {
  return String(value || "").match(/\.server-(\d{4}-\d{2}-\d{2})$/)?.[1] || null;
}

function buildCatalogRuntimeDetailLines({
  catalogVersion,
  reviewedAt,
  syncedAt,
}: {
  catalogVersion: string | null;
  reviewedAt: string | null;
  syncedAt: string | null;
}) {
  const serverDate = readCatalogServerDate(catalogVersion);
  const reviewedDate = formatLatestCatalogDateLabel([reviewedAt, catalogVersion, serverDate]);
  const refreshedDate = formatCatalogDateLabel(serverDate) || formatCatalogDateLabel(syncedAt);
  if (reviewedDate && refreshedDate && reviewedDate !== refreshedDate) {
    return [`Reviewed ${reviewedDate}`, `Refreshed ${refreshedDate}`];
  }
  if (reviewedDate) return [`Reviewed ${reviewedDate}`];
  if (refreshedDate) return [`Refreshed ${refreshedDate}`];
  return ["Live reward rules loaded"];
}

function readRewardsRuntimeStatus() {
  if (typeof window === "undefined") {
    return {
      catalogVersion: null,
      syncedAt: null,
      statusLabel: "Built-in rules",
      detailLabel: "Using Catalyst's on-device reward rules.",
      detailLines: ["Using Catalyst's on-device reward rules."],
    };
  }

  const catalogVersion = localStorage.getItem("ota_catalog_version");
  const catalogReviewedAt = localStorage.getItem("ota_catalog_reviewed_at");
  const catalogSyncedAt = localStorage.getItem("ota_catalog_synced_at");
  const detailLines = catalogVersion
    ? buildCatalogRuntimeDetailLines({ catalogVersion, reviewedAt: catalogReviewedAt, syncedAt: catalogSyncedAt })
    : ["Using Catalyst's on-device reward rules."];

  return {
    catalogVersion,
    syncedAt: catalogSyncedAt,
    statusLabel: catalogVersion
      ? "Live rules"
      : "Built-in rules",
    detailLabel: detailLines.join(" "),
    detailLines,
  };
}

export default function CardWizardTab({ proEnabled = false, embedded = false, privacyMode = false, mode = "best-card", onDemoAudit }: CardWizardTabProps) {
  const { cards } = usePortfolio();
  const { current } = useAudit();
  const { financialConfig, setFinancialConfig, aiConsent, setShowAiConsent } = useSettings();

  const [showPaywall, setShowPaywall] = useState(false);

  const [query, setQuery] = useState(cachedQuery);
  const [isTyping, setIsTyping] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [categorizing, setCategorizing] = useState(false);
  const [resolvedCategory, setResolvedCategory] = useState<string | null>(cachedCategory);
  const [resolvedMerchant, setResolvedMerchant] = useState<MerchantOption | null>(cachedMerchant);
  const [matchSource, setMatchSource] = useState(""); // "instant" | "keyword" | "ai"
  const [error, setError] = useState("");
  const [showValuations, setShowValuations] = useState(false);
  const [spendAmount, setSpendAmount] = useState("");
  const [showAllRunners, setShowAllRunners] = useState(false);
  const [selectedInsight, setSelectedInsight] = useState<"missed" | null>(null);
  const [nearbySearchExpanded, setNearbySearchExpanded] = useState(false);
  const [rewardsStatusExpanded, setRewardsStatusExpanded] = useState(false);
  const [rateReportSavedAt, setRateReportSavedAt] = useState<string | null>(null);
  const [valuationDrafts, setValuationDrafts] = useState<Record<string, string>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bestCardLookupTrackedRef = useRef(false);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === "undefined" ? 390 : window.innerWidth,
    height: typeof window === "undefined" ? 844 : window.innerHeight,
  }));
  const [runtimeStatus, setRuntimeStatus] = useState(readRewardsRuntimeStatus);
  const [rewardSnapshot, setRewardSnapshot] = useState<RewardSnapshotSummary>({
    analyzedCount: 0,
    totalMissedValue: 0,
    badTxns: 0,
    optimalTxns: 0,
    topMissedTransaction: null,
    topMissedCategories: [],
    topMissedTransactions: [],
  });
  const rewardsTrackerOnly = mode === "rewards";
  const valueProof = useValueProof();
  const ytdRewardsCents = valueProof.ytd.components.find((component) => component.component === "realized_rewards")?.foundCents || 0;
  const ytdRewardsLabel = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: ytdRewardsCents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: ytdRewardsCents % 100 === 0 ? 0 : 2,
  }).format(ytdRewardsCents / 100);
  const displayYtdRewardsLabel = privacyMode ? maskCurrencyText(ytdRewardsLabel) : ytdRewardsLabel;
  const showYtdRewardsContext = !valueProof.loading && !valueProof.ytd.excludedDemo && ytdRewardsCents >= valueProof.minDisplayCents;

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const syncViewport = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    syncViewport();
    window.addEventListener("resize", syncViewport);
    window.addEventListener("orientationchange", syncViewport);
    return () => {
      window.removeEventListener("resize", syncViewport);
      window.removeEventListener("orientationchange", syncViewport);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const syncRuntime = () => setRuntimeStatus(readRewardsRuntimeStatus());
    syncRuntime();
    window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, syncRuntime as EventListener);
    return () => window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, syncRuntime as EventListener);
  }, []);

  // 150/100 Feature: Quarterly Cap Tracker — persisted via db (consistent with app data layer)
  const [usedCaps, setUsedCaps] = useState<UsedCaps>({});
  const [statementCycleSpend, setStatementCycleSpend] = useState<StatementCycleSpendMap>({});
  const [activeOffers, setActiveOffers] = useState<RewardOffer[]>([]);
  const [signupBonuses, setSignupBonuses] = useState<SignupBonus[]>([]);
  const [signupBonusProgress, setSignupBonusProgress] = useState<SignupBonusProgress[]>([]);
  const [signupBonusProgressCache, setSignupBonusProgressCache] = useState(() => normalizeSignupBonusProgressCache(null));
  const [rewardTransactions, setRewardTransactions] = useState<unknown[]>([]);
  const demoRewardArtifacts = useMemo(() => buildDemoRewardArtifactsForConfig(financialConfig), [financialConfig]);
  useEffect(() => {
    if (demoRewardArtifacts) {
      setUsedCaps({ ...(demoRewardArtifacts.usedCaps || {}) } as UsedCaps);
      return undefined;
    }
    let cancelled = false;
    db.get(USED_CAPS_KEY).then(val => {
      if (!cancelled) setUsedCaps(val && typeof val === "object" ? val as UsedCaps : {});
    }).catch(() => {
      if (!cancelled) setUsedCaps({});
    });
    return () => {
      cancelled = true;
    };
  }, [demoRewardArtifacts]);
  useEffect(() => {
    if (demoRewardArtifacts) {
      setActiveOffers(normalizeRewardOffers(demoRewardArtifacts.activeOffers || []));
      return undefined;
    }
    let cancelled = false;
    db.get(ACTIVE_OFFERS_KEY)
      .then(val => {
        if (!cancelled) setActiveOffers(normalizeRewardOffers(val));
      })
      .catch(() => {
        if (!cancelled) setActiveOffers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [demoRewardArtifacts]);
  useEffect(() => {
    if (demoRewardArtifacts) {
      setSignupBonuses(normalizeSignupBonuses(demoRewardArtifacts.signupBonuses || []));
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const val = await db.get(SIGNUP_BONUSES_KEY);
      if (!cancelled) setSignupBonuses(normalizeSignupBonuses(val));
    })().catch(() => {
      if (!cancelled) setSignupBonuses([]);
    });
    return () => {
      cancelled = true;
    };
  }, [demoRewardArtifacts]);
  useEffect(() => {
    let cancelled = false;
    db.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY)
      .then((value) => {
        if (!cancelled) setSignupBonusProgressCache(normalizeSignupBonusProgressCache(value));
      })
      .catch(() => {
        if (!cancelled) setSignupBonusProgressCache(normalizeSignupBonusProgressCache(null));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleUpdateUsedCap = (cardId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const newCaps: UsedCaps = { ...usedCaps, [cardId]: val === "" ? "" : parseFloat(val) };
    setUsedCaps(newCaps);
    if (!demoRewardArtifacts) db.set(USED_CAPS_KEY, newCaps);
  };

  const persistActiveOffers = (nextOffers: RewardOffer[]) => {
    const normalized = normalizeRewardOffers(nextOffers);
    setActiveOffers(normalized);
    if (!demoRewardArtifacts) db.set(ACTIVE_OFFERS_KEY, normalized);
  };

  const persistSignupBonuses = async (nextBonuses: SignupBonus[]) => {
    const normalized = normalizeSignupBonuses(nextBonuses);
    setSignupBonuses(normalized);
    if (!demoRewardArtifacts) db.set(SIGNUP_BONUSES_KEY, normalized);
  };

  const filteredMerchants = useMemo(() => {
    if (!query.trim()) return [];
    const lower = query.toLowerCase().replace(/[^a-z0-9]/g, "");
    return (MERCHANT_DATABASE as MerchantOption[]).filter(m => 
      m.name.toLowerCase().replace(/[^a-z0-9]/g, "").includes(lower) || 
      m.category.includes(lower)
    ).slice(0, 5);
  }, [query]);

  useEffect(() => {
    cachedQuery = query;
  }, [query]);

  useEffect(() => {
    cachedCategory = resolvedCategory;
    cachedMerchant = resolvedMerchant;
  }, [resolvedCategory, resolvedMerchant]);

  const activeCreditCards = useMemo<PortfolioCard[]>(() => {
    return cards.filter(c => !c.isCancelled && (c.type === "credit" || !c.type));
  }, [cards]);

  const compactEmbedded = embedded && viewport.height <= 820;
  const denseEmbedded = embedded && viewport.height <= 760;
  const pageGap = denseEmbedded ? 12 : compactEmbedded ? 16 : embedded ? 18 : 24;
  const headerTitleSize = denseEmbedded ? 22 : compactEmbedded ? 24 : 28;
  const rewardsTrackerTitleSize = denseEmbedded ? 22 : compactEmbedded ? 24 : 28;
  const headerCopySize = denseEmbedded ? 12 : 13.5;
  const searchHeight = denseEmbedded ? 48 : compactEmbedded ? 50 : 52;
  const searchButtonLabel = denseEmbedded ? "See" : compactEmbedded ? "See best card" : "See best card";
  const valuationButtonLabel = showValuations ? "Hide values" : "Point values";
  const categoryTileHeight = denseEmbedded ? 92 : compactEmbedded ? 98 : 108;

  useEffect(() => {
    let cancelled = false;
    const isDemoRewardsMode = isDemoRewardsFinancialConfig(financialConfig);
    const syncRewardTransactions = () => {
      (async () => {
      const stored = await getRewardTransactionsForMode({ financialConfig });
      if (cancelled) return;
      setRewardTransactions(stored.data || []);
      const spendMap = estimateRewardCapUsage(
        activeCreditCards,
        stored.data as unknown as Parameters<typeof estimateRewardCapUsage>[1]
      );
      setStatementCycleSpend(spendMap);
      })().catch(() => {
        if (cancelled) return;
        setRewardTransactions([]);
        setStatementCycleSpend({});
      });
    };
    const startupTimer = typeof window !== "undefined"
      ? window.setTimeout(syncRewardTransactions, 250)
      : null;
    if (startupTimer == null) syncRewardTransactions();
    if (!isDemoRewardsMode && typeof window !== "undefined") {
      window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, syncRewardTransactions);
    }
    return () => {
      cancelled = true;
      if (startupTimer != null) window.clearTimeout(startupTimer);
      if (!isDemoRewardsMode && typeof window !== "undefined") {
        window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, syncRewardTransactions);
      }
    };
  }, [activeCreditCards, financialConfig]);

  const customValuations = (financialConfig?.customValuations || {}) as CatalystCashConfig["customValuations"];
  const isNarrowPhone = viewport.width <= 430;
  const isTablet = viewport.width >= 768;
  const isLargeTablet = viewport.width >= 1100;
  const quickGridColumns = isLargeTablet ? "repeat(4, minmax(0, 1fr))" : isTablet ? "repeat(3, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))";
  const earningsProfileColumns = isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(5, minmax(0, 1fr))";
  const valuationGridColumns = isNarrowPhone ? "repeat(2, minmax(108px, 128px))" : "repeat(3, minmax(108px, 132px))";
  const walletValuationEntries = useMemo(() => {
    const walletCurrencies = new Set<string>();
    activeCreditCards.forEach((card) => {
      try {
        const rewardInfo = getCardMultiplier(card.name, "catch-all", customValuations) as RewardInfo;
        if (rewardInfo.currency) walletCurrencies.add(rewardInfo.currency);
      } catch {
        walletCurrencies.add("CASH");
      }
    });

    Object.keys(customValuations || {}).forEach((currency) => walletCurrencies.add(currency));
    const entries = Object.entries(VALUATIONS).filter(([currency]) => walletCurrencies.has(currency));
    return entries.length > 0 ? entries : Object.entries(VALUATIONS).slice(0, 6);
  }, [activeCreditCards, customValuations]);
  const toggleValuations = () => {
    haptic.selection();
    setShowValuations((current) => !current);
  };
  const PointValuesButton = () => (
    <button
      type="button"
      className="hover-btn"
      onClick={toggleValuations}
      aria-expanded={showValuations}
      style={{
        minHeight: 28,
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: denseEmbedded ? "0 3px" : "0 4px",
        borderRadius: 0,
        background: "transparent",
        border: "none",
        borderTop: `1px solid ${showValuations ? `${T.accent.primary}70` : T.border.subtle}`,
        borderBottom: `1px solid ${showValuations ? `${T.accent.primary}70` : T.border.subtle}`,
        color: showValuations ? T.accent.primary : T.text.secondary,
        fontSize: 10.5,
        fontWeight: 850,
        whiteSpace: "nowrap",
        boxShadow: "none",
        cursor: "pointer",
      }}
    >
      <Settings2 size={12} />
      {valuationButtonLabel}
      <ChevronDown
        size={12}
        style={{
          transform: showValuations ? "rotate(180deg)" : "rotate(0deg)",
          transition: "transform 0.2s ease",
        }}
      />
    </button>
  );
  useEffect(() => {
    let cancelled = false;
    if (!proEnabled || signupBonuses.length === 0) {
      setSignupBonusProgress([]);
      return undefined;
    }
    (async () => {
      const { buildSignupBonusProgressList } = await import("../signupBonuses.js");
      const progress = buildSignupBonusProgressList({
        bonuses: signupBonuses,
        cards: activeCreditCards,
        transactions: rewardTransactions as never[],
        customValuations,
        progressCache: signupBonusProgressCache,
      });
      if (!cancelled) setSignupBonusProgress(progress);
    })().catch(() => {
      if (!cancelled) setSignupBonusProgress([]);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCreditCards, customValuations, proEnabled, rewardTransactions, signupBonuses, signupBonusProgressCache]);
  const activeSignupBonusByCard = useMemo(() => {
    const map = new Map<string, SignupBonusProgress>();
    signupBonusProgress.forEach((progress) => {
      if (progress.status === "completed" || progress.status === "expired" || progress.remainingSpend <= 0) return;
      const cardId = String(progress.card?.id || progress.bonus.cardId || "").trim();
      if (!cardId || map.has(cardId)) return;
      map.set(cardId, progress);
    });
    return map;
  }, [signupBonusProgress]);
  const trackedActiveOffers = useMemo(
    () => hydrateRewardOffersWithTransactions(activeOffers, rewardTransactions as never[]),
    [activeOffers, rewardTransactions]
  );

  useEffect(() => {
    let cancelled = false;
    const resetSnapshot = () => {
      if (!cancelled) {
        setRewardSnapshot({
          analyzedCount: 0,
          totalMissedValue: 0,
          badTxns: 0,
          optimalTxns: 0,
          topMissedTransaction: null,
          topMissedCategories: [],
          topMissedTransactions: [],
        });
      }
    };
    const analyze = () => {
      const analysis = analyzeTransactionRewards(
        rewardTransactions as never[],
        activeCreditCards,
        customValuations,
        trackedActiveOffers
      );

      const topMissedTransaction = (analysis.transactions as Array<{
        merchantName?: string | null;
        description?: string;
        name?: string;
        category?: string | null;
        optimalCard?: { name?: string } | null;
        amount?: number;
        rewardComparison?: { incrementalRewardValue?: number } | null;
      }>)
        .filter((transaction) => shouldHighlightRewardMiss(transaction.rewardComparison))
        .map((transaction) => ({
          merchant: String(transaction.merchantName || transaction.description || transaction.name || "Recent merchant").trim(),
          bestCard: String(transaction.optimalCard?.name || "Better card").trim(),
          delta: Number(transaction.rewardComparison?.incrementalRewardValue || 0),
          category: getCategoryLabel(transaction.category, transaction.description),
        }))
        .sort((left, right) => right.delta - left.delta)[0] || null;

      const topMissedTransactions = (analysis.transactions as Array<{
        merchantName?: string | null;
        description?: string;
        name?: string;
        category?: string | null;
        amount?: number;
        optimalCard?: { name?: string } | null;
        rewardComparison?: {
          incrementalRewardValue?: number;
          usedDisplayName?: string;
        } | null;
      }>)
        .filter((transaction) => shouldHighlightRewardMiss(transaction.rewardComparison))
        .map((transaction) => ({
          merchant: String(transaction.merchantName || transaction.description || transaction.name || "Recent purchase").trim(),
          bestCard: String(transaction.optimalCard?.name || "Better card").trim(),
          delta: Number(transaction.rewardComparison?.incrementalRewardValue || 0),
          category: getCategoryLabel(transaction.category, transaction.description),
          amount: Number(transaction.amount || 0),
          usedPayment: String(transaction.rewardComparison?.usedDisplayName || "Current payment method").trim(),
        }))
        .sort((left, right) => right.delta - left.delta)
        .slice(0, 6);

      const categoryMissMap = new Map<string, { delta: number; bestCard: string }>();
      (analysis.transactions as Array<{
        category?: string | null;
        description?: string;
        optimalCard?: { name?: string } | null;
        rewardComparison?: { incrementalRewardValue?: number } | null;
      }>).forEach((transaction) => {
        if (!shouldHighlightRewardMiss(transaction.rewardComparison)) return;
        const label = getCategoryLabel(transaction.category, transaction.description);
        const current = categoryMissMap.get(label) || { delta: 0, bestCard: String(transaction.optimalCard?.name || "Better card").trim() };
        current.delta += Number(transaction.rewardComparison?.incrementalRewardValue || 0);
        if (!current.bestCard) current.bestCard = String(transaction.optimalCard?.name || "Better card").trim();
        categoryMissMap.set(label, current);
      });

      if (cancelled) return;
      setRewardSnapshot({
        analyzedCount: analysis.summary.totalTxns,
        totalMissedValue: analysis.summary.totalMissedValue,
        badTxns: analysis.summary.badTxns,
        optimalTxns: analysis.summary.optimalTxns,
        topMissedTransaction,
        topMissedCategories: [...categoryMissMap.entries()]
          .map(([category, value]) => ({ category, delta: value.delta, bestCard: value.bestCard }))
          .sort((left, right) => right.delta - left.delta)
          .slice(0, 3),
        topMissedTransactions,
      });
    };
    const analyzeSafely = () => {
      try {
        analyze();
      } catch {
        resetSnapshot();
      }
    };
    const timer = typeof window !== "undefined" ? window.setTimeout(analyzeSafely, 120) : null;
    if (timer == null) analyzeSafely();
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [activeCreditCards, customValuations, rewardTransactions, trackedActiveOffers]);

  const categoryLeaders = useMemo<RewardCategoryLeader[]>(() => {
    return QUICK_CATEGORIES.slice(0, 6)
      .flatMap((category) => {
        const sorted = activeCreditCards
          .map((card) => {
            const rewardInfo = getCardMultiplier(card.name, category.id, customValuations, {
              card,
              usedCaps: { [String(card.id)]: statementCycleSpend[String(card.id)] || {} },
            }) as RewardInfo;
            return {
              card,
              effectiveYield: rewardInfo.effectiveYield,
              rateLabel: formatRewardRateShort(rewardInfo.multiplier, rewardInfo.currency),
            };
          })
          .sort((left, right) => right.effectiveYield - left.effectiveYield);
        const leader = sorted[0];
        if (!leader) return [];
        return [{
          categoryId: category.id,
          label: category.label,
          icon: category.icon,
          color: category.color,
          bg: category.bg,
          winner: leader.card,
          effectiveYield: leader.effectiveYield,
          rateLabel: leader.rateLabel,
        }];
      });
  }, [activeCreditCards, customValuations, statementCycleSpend]);

  const trackBestCardLookupOnce = (category: string | null, source: string) => {
    if (rewardsTrackerOnly || bestCardLookupTrackedRef.current) return;
    bestCardLookupTrackedRef.current = true;
    void trackFirstBestCardLookup({
      mode,
      category: category || "unknown",
      matchSource: source || "unknown",
      hasAmount: Boolean(spendAmount.trim()),
      demo: isDemoRewardsFinancialConfig(financialConfig),
    });
  };

  const handleSearch = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;

    haptic.selection();
    setError("");
    setCategorizing(true);
    setResolvedCategory(null);
    setResolvedMerchant(null);
    setIsTyping(false);
    setShowSuggestions(false);

    // 1. Robust Offline Match Check
    const normalizedQ = q.toLowerCase().replace(/[^a-z0-9]/g, "");
    const offlineMatch = MERCHANT_DATABASE.find(m => m.name.toLowerCase().replace(/[^a-z0-9]/g, "") === normalizedQ);
    
    if (offlineMatch) {
      setResolvedCategory(offlineMatch.category);
      setResolvedMerchant({ ...offlineMatch, name: offlineMatch.name }); // Keep original capitalization
      setMatchSource("instant");
      addToHistory(offlineMatch);
      setCategorizing(false);
      setShowValuations(false);
      setShowAllRunners(false);
      haptic.success();
      trackBestCardLookupOnce(offlineMatch.category, "instant");
      return;
    }

    // 2. Ultra-Fast Keyword Heuristic Match
    const heuristicCategory = extractCategoryByKeywords(q);
    if (heuristicCategory) {
      setResolvedCategory(heuristicCategory);
      const merchant: MerchantOption = { name: query, category: heuristicCategory, color: null };
      setResolvedMerchant(merchant);
      setMatchSource("keyword");
      addToHistory(merchant);
      setCategorizing(false);
      setShowValuations(false);
      setShowAllRunners(false);
      haptic.success();
      trackBestCardLookupOnce(heuristicCategory, "keyword");
      return;
    }

    // 3. AI Fallback
    if (!aiConsent) {
      setShowAiConsent(true);
      setError("Approve AI Data Consent before sending merchant text to OpenAI, or pick a category below.");
      setCategorizing(false);
      return;
    }

    try {
      const category = await classifyMerchant(q) as string;
      setResolvedCategory(category);
      const merchant: MerchantOption = { name: query, category, color: null };
      setResolvedMerchant(merchant);
      setMatchSource("ai");
      addToHistory(merchant);
      setShowValuations(false);
      setShowAllRunners(false);
      haptic.success();
      trackBestCardLookupOnce(category, "ai");
    } catch (err) {
      void log.warn("card-wizard", "AI categorization failed", { error: err });
      setError("Pick the closest category below.");
    } finally {
      setCategorizing(false);
    }
  };

  const handleSelectMerchant = (merchant: MerchantOption, source = "instant") => {
    haptic.selection();
    setQuery(merchant.name);
    setError("");
    setIsTyping(false);
    setShowSuggestions(false);
    setShowValuations(false);
    setShowAllRunners(false);
    setResolvedCategory(merchant.category);
    setResolvedMerchant(merchant);
    setMatchSource(source);
    addToHistory(merchant);
    trackBestCardLookupOnce(merchant.category, source);
  };

  const handleQuickSelect = (categoryId: string) => {
    haptic.selection();
    setQuery("");
    setError("");
    setIsTyping(false);
    setShowSuggestions(false);
    setShowValuations(false);
    setShowAllRunners(false);
    setMatchSource("category");
    setResolvedCategory(categoryId);
    setResolvedMerchant({ name: categoryId.replace("_", " "), category: categoryId, color: null });
    trackBestCardLookupOnce(categoryId, "category");
  };

  const handleManualCategory = (categoryId: string) => {
    haptic.selection();
    setError("");
    setShowAllRunners(false);
    setResolvedCategory(categoryId);
    setResolvedMerchant({ name: query || categoryId.replace("_", " "), category: categoryId, color: null });
    if (query) addToHistory({ name: query, category: categoryId, color: null });
    trackBestCardLookupOnce(categoryId, "manual");
  };

  const updateCPP = (currency: string, valStr: string) => {
    const val = parseFloat(valStr);
    if (!isNaN(val) && val >= 0.1 && val <= 5.0) {
      setFinancialConfig(prev => ({
        ...prev,
        customValuations: {
          ...prev.customValuations,
          [currency]: val
        }
      }));
    }
  };

  const commitCPPDraft = (currency: string, fallbackValue: number) => {
    const draft = valuationDrafts[currency];
    if (draft === undefined) return;
    const val = parseFloat(draft);
    if (!isNaN(val) && val >= 0.1 && val <= 5.0) {
      updateCPP(currency, draft);
    }
    setValuationDrafts((prev) => {
      const next = { ...prev };
      delete next[currency];
      return next;
    });
    if (isNaN(val) || val < 0.1 || val > 5.0) {
      window.toast?.info?.(`Point value reset to ${fallbackValue}¢. Enter a value from 0.1¢ to 5.0¢.`);
    }
  };

  const updateCPPToDefault = (currency: string) => {
    setFinancialConfig(prev => {
      const copy = { ...prev.customValuations };
      delete copy[currency];
      return { ...prev, customValuations: copy };
    });
    setValuationDrafts((prev) => {
      const next = { ...prev };
      delete next[currency];
      return next;
    });
  };

  const renderPointValuesPanel = () => (
    <div className="fade-in" style={{ marginTop: compactRewardsHeader ? -2 : -4 }}>
      <div className="collapse-section" data-collapsed={!showValuations}>
        <Card
          style={{
            ...modernFrameStyle({ accent: T.accent.primary, padding: denseEmbedded ? 12 : 14 }),
            borderRadius: 0,
            border: "none",
            borderTop: `1px solid ${T.accent.primary}36`,
            borderBottom: `1px solid ${T.accent.emerald}30`,
            background: `linear-gradient(90deg, ${T.accent.primary}07, ${T.accent.emerald}06)`,
            boxShadow: "none",
            display: "grid",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={eyebrowStyle()}>
                Point values
              </div>
              <div style={{ marginTop: 4, fontSize: 12, color: T.text.secondary, lineHeight: 1.4 }}>
                Adjust only currencies you redeem differently than Catalyst defaults.
              </div>
            </div>
            {Object.keys(customValuations).length > 0 && (
              <button
                type="button"
                className="hover-btn"
                onClick={() => {
                  haptic.selection();
                  setFinancialConfig((prev) => ({ ...prev, customValuations: {} }));
                }}
                style={{
                  minHeight: 28,
                  padding: "0 2px",
                  borderRadius: 0,
                  background: `${T.status.red}10`,
                  border: "none",
                  borderTop: `1px solid ${T.status.red}45`,
                  borderBottom: `1px solid ${T.status.red}45`,
                  color: T.status.red,
                  fontSize: 10.5,
                  fontWeight: 800,
                  whiteSpace: "nowrap",
                }}
              >
                Reset all
              </button>
            )}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: valuationGridColumns, gap: 8, justifyContent: "center" }}>
            {walletValuationEntries.map(([currency, defaultVal]) => {
              const isCustom = customValuations[currency] !== undefined;
              const currentVal = isCustom ? customValuations[currency] : defaultVal;
              const inputValue = valuationDrafts[currency] ?? String(currentVal);
              return (
                <label
                  key={currency}
                  style={{
                    minWidth: 0,
                    display: "grid",
                    gap: 6,
                    padding: "8px 0 9px",
                    borderRadius: 0,
                    background: "transparent",
                    border: "none",
                    borderTop: `1px solid ${isCustom ? `${T.accent.primary}42` : T.border.subtle}`,
                    borderBottom: `1px solid ${isCustom ? `${T.accent.emerald}34` : T.border.subtle}`,
                    boxShadow: "none",
                    textAlign: "center",
                    justifyItems: "center",
                  }}
                >
                  <span
                    title={currency.replace(/_/g, " ")}
                    style={{
                      minWidth: 0,
                      fontSize: 9,
                      color: isCustom ? T.accent.primary : T.text.dim,
                      fontWeight: 850,
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      textAlign: "center",
                    }}
                  >
                    {formatValuationLabel(currency)}
                  </span>
                  <span style={{ position: "relative", display: "block", width: 76 }}>
                    <input
                      type="text"
                      inputMode="decimal"
                      enterKeyHint="done"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-label={`Point value for ${currency.replace(/_/g, " ")}`}
                      value={inputValue}
                      onChange={(e) => {
                        const next = e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
                        setValuationDrafts((prev) => ({ ...prev, [currency]: next }));
                      }}
                      onBlur={() => commitCPPDraft(currency, Number(currentVal))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.currentTarget.blur();
                        }
                      }}
                      style={{
                        width: 76,
                        minHeight: 34,
                        padding: "6px 18px 6px 8px",
                        borderRadius: 0,
                        border: "none",
                        borderBottom: `1px solid ${isCustom ? T.accent.primary : T.border.subtle}`,
                        background: "transparent",
                        color: T.text.primary,
                        fontSize: 13,
                        fontWeight: 850,
                        textAlign: "center",
                        outline: "none",
                      }}
                    />
                    <span style={{ position: "absolute", right: 7, top: "50%", transform: "translateY(-50%)", fontSize: 10, color: T.text.dim }}>
                      ¢
                    </span>
                  </span>
                  {isCustom ? (
                    <button
                      type="button"
                      className="hover-btn"
                      onClick={() => updateCPPToDefault(currency)}
                      style={{
                        justifySelf: "center",
                        padding: 0,
                        background: "transparent",
                        border: "none",
                        color: T.text.dim,
                        fontSize: 9.5,
                        fontWeight: 750,
                        cursor: "pointer",
                      }}
                    >
                      Reset
                    </button>
                  ) : (
                    <span style={{ fontSize: 9.5, color: T.text.muted, fontWeight: 700, textAlign: "center" }}>
                      Market
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </Card>
      </div>
    </div>
  );

  const recommendations = useMemo<Recommendation[]>(() => {
    if (!resolvedCategory || activeCreditCards.length === 0) return [];

    const merchantName = resolvedMerchant?.name;
    const merchantIdentity = inferMerchantIdentity({
      merchantName: merchantName || "",
      category: resolvedCategory,
    });

    const scored = activeCreditCards.map(card => {
      // Per-card issuer category: some merchants code differently depending on which bank issues the card
      const issuerCategory = getIssuerCategoryOverride(merchantName, card.institution);
      const identityCategory = merchantIdentity.rewardCategory || null;
      const baseCategory = identityCategory || resolvedCategory;
      const effectiveCategory = issuerCategory || baseCategory;
      const rewardInfo = getCardMultiplier(card.name, effectiveCategory, customValuations, {
        card,
        usedCaps: { [String(card.id)]: statementCycleSpend[String(card.id)] || {} },
        merchantIdentity: {
          ...merchantIdentity,
          rewardCategory: identityCategory || effectiveCategory,
        },
      }) as RewardInfo;
      // Business cards don't report utilization to personal bureaus; treat as 0% for tie-breakers to protect personal scores
      const balance = Number(card.balance) || 0;
      const limit = Number(card.limit) || 0;
      const utilization = card.type !== "business" && limit > 0 ? balance / limit : 0;

      let finalYield = rewardInfo.effectiveYield;
      let blendedMsg: string | null = null;
      let isCappedOut = false;
      const spend = parseFloat(spendAmount) || 0;
      const offerBoost = getBestRewardOfferBoost({
        offers: trackedActiveOffers,
        card,
        category: effectiveCategory,
        merchantName: merchantName || null,
        spendAmount: spend,
      });
      const signupProgress = proEnabled ? activeSignupBonusByCard.get(String(card.id)) || null : null;
      const autoTrackedCap = statementCycleSpend[String(card.id)]?.[effectiveCategory] || 0;
      const usedCapValue = usedCaps[card.id] === "" || usedCaps[card.id] == null
        ? autoTrackedCap
        : parseFloat(String(usedCaps[card.id] ?? 0)) || 0;

      if (rewardInfo.cap) {
        const used = usedCapValue;
        const availableCap = Math.max(0, rewardInfo.cap - used);
        
        if (spend > 0 && spend > availableCap) {
          const spendAtHighRate = availableCap;
          const spendAtBaseRate = spend - availableCap;
          
          if (spendAtHighRate === 0) {
            isCappedOut = true;
            finalYield = parseFloat((rewardInfo.base * rewardInfo.cpp).toFixed(2));
            blendedMsg = `Cap exhausted. Base ${formatRewardRate(rewardInfo.base, rewardInfo.currency)}.`;
          } else {
            const blendedReturn = (spendAtHighRate * rewardInfo.multiplier * rewardInfo.cpp / 100) + (spendAtBaseRate * rewardInfo.base * rewardInfo.cpp / 100);
            finalYield = parseFloat(((blendedReturn / spend) * 100).toFixed(2));
            blendedMsg = `Blended: $${spendAtHighRate} at ${formatRewardRate(rewardInfo.multiplier, rewardInfo.currency)} + $${spendAtBaseRate} at ${formatRewardRate(rewardInfo.base, rewardInfo.currency)}.`;
          }
        } else if (used >= rewardInfo.cap) {
          isCappedOut = true;
          finalYield = parseFloat((rewardInfo.base * rewardInfo.cpp).toFixed(2));
          blendedMsg = `Cap exhausted. Base ${formatRewardRate(rewardInfo.base, rewardInfo.currency)}.`;
        }
      }
      if (offerBoost.yieldBoost > 0) {
        finalYield = parseFloat((finalYield + offerBoost.yieldBoost).toFixed(2));
      }
      let signupBonusYield = 0;
      let signupBonusPurchaseValue = 0;
      if (signupProgress && signupProgress.remainingSpend > 0) {
        const eligibleSpend = spend > 0 ? Math.min(spend, signupProgress.remainingSpend) : signupProgress.remainingSpend;
        const valuePerDollar = signupProgress.bonus.spendRequired > 0 ? signupProgress.rewardValue / signupProgress.bonus.spendRequired : 0;
        signupBonusPurchaseValue = Math.round((eligibleSpend * valuePerDollar) * 100) / 100;
        signupBonusYield = spend > 0 ? Math.round(((signupBonusPurchaseValue / spend) * 100) * 100) / 100 : signupProgress.bonusYield;
      }
      if (signupBonusYield > 0) {
        finalYield = parseFloat((finalYield + signupBonusYield).toFixed(2));
      }

      const recommendation: Recommendation = {
        ...card,
        multiplier: rewardInfo.multiplier,
        currentMultiplier: isCappedOut ? rewardInfo.base : rewardInfo.multiplier,
        effectiveYield: finalYield,
        isFlexible: rewardInfo.isFlexible,
        potentialMax: rewardInfo.potentialMax,
        baseMultiplier: rewardInfo.base,
        currency: rewardInfo.currency,
        cap: rewardInfo.cap,
        usedCap: usedCapValue,
        blendedMsg,
        isCappedOut,
        cpp: rewardInfo.cpp,
        utilization,
        rotating: rewardInfo.rotating,
        mobileWallet: rewardInfo.mobileWallet,
        rewardOffer: offerBoost.offer,
        rewardOfferValue: offerBoost.value,
        rewardOfferYieldBoost: offerBoost.yieldBoost,
        signupBonusProgress: signupProgress,
        signupBonusYield,
        // Issuer-specific category scoring
        issuerCategory: issuerCategory || null,
        effectiveCategory,
      };
      const reviewNote = card._plaidReviewRequired
        ? "Imported card needs review. Confirm the exact product name so Best Card rankings use the right rewards."
        : null;
      const recommendationNotes = [rewardInfo.notes, reviewNote].filter(Boolean).join(" ");
      return recommendationNotes ? { ...recommendation, notes: recommendationNotes } : recommendation;
    });

    scored.sort((a, b) => {
      if (b.effectiveYield !== a.effectiveYield) {
        return b.effectiveYield - a.effectiveYield;
      }
      return a.utilization - b.utilization;
    });

    return scored;
  }, [resolvedCategory, resolvedMerchant, activeCreditCards, activeSignupBonusByCard, customValuations, proEnabled, spendAmount, statementCycleSpend, trackedActiveOffers, usedCaps]);

  const dollarReturn = (yield_: number) => {
    const amt = parseFloat(spendAmount);
    if (!amt || amt <= 0) return null;
    return ((amt * yield_) / 100).toFixed(2);
  };
  const spendPresets = useMemo(() => {
    const presetsByCategory: Record<string, number[]> = {
      dining: [25, 75, 150, 250],
      groceries: [60, 120, 180, 250],
      gas: [35, 60, 90, 125],
      travel: [150, 350, 750, 1500],
      transit: [10, 25, 60, 120],
      online_shopping: [40, 120, 250, 500],
      streaming: [15, 25, 50, 100],
      wholesale_clubs: [80, 160, 250, 400],
      drugstores: [15, 35, 75, 120],
      "catch-all": [25, 75, 200, 500],
    };
    return presetsByCategory[resolvedCategory || ""] || [25, 75, 150, 300];
  }, [resolvedCategory]);

  const winner = recommendations[0];
  const runnerUp = recommendations[1];
  const winnerLabel = winner ? formatTightCardLabel(getShortCardLabel(activeCreditCards, winner) || winner.name) : "";
  const runnerUpLabel = runnerUp ? formatTightCardLabel(getShortCardLabel(activeCreditCards, runnerUp) || runnerUp.name) : "";
  const resolvedCategoryLabel = formatRewardCategoryLabel(winner?.effectiveCategory || resolvedCategory);
  const winnerValueLabel = winner ? `${formatRewardNumber(winner.effectiveYield)}%` : "";
  const winnerRateDetail = winner
    ? `${formatRewardRate(winner.currentMultiplier, winner.currency)} on ${formatRewardCategoryLabel(winner.effectiveCategory || resolvedCategory)}`
    : "";
  const resolvedMerchantLabel = formatMerchantSurfaceLabel(resolvedMerchant?.name, resolvedCategory);
  useEffect(() => {
    setRateReportSavedAt(null);
  }, [resolvedCategory, resolvedMerchant?.name, winner?.id]);
  const rewardsOperationalSummary = useMemo(
    () => buildRewardsOperationalSummary({ signupBonuses, activeOffers: trackedActiveOffers }),
    [signupBonuses, trackedActiveOffers]
  );
  const openVaultForAccounts = () => {
    haptic.selection();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("switch-portfolio-view", { detail: "vault" }));
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent("portfolio-open-add-account"));
      }, 0);
    }
  };
  const openVaultForPlaid = () => {
    haptic.selection();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("switch-portfolio-view", { detail: "vault" }));
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent("portfolio-link-with-plaid"));
      }, 0);
    }
  };

  if (activeCreditCards.length === 0) {
    const emptyTitle = mode === "rewards" ? "No Rewards Wallet Yet" : "No Cards to Compare";
    const emptyDescription = mode === "rewards"
      ? "Add your cards in Vault to track offers, bonuses, and category rewards in one place."
      : "Add your cards in Vault so Catalyst can rank the best card for each purchase.";
    const emptyProLabel = mode === "rewards" ? "Rewards Wallet Pro" : "Best Card Pro";
    const emptyProSublabel = mode === "rewards"
      ? "Pro unlocks bonus tracking, offer strategy, and deeper rewards guidance"
      : "Pro unlocks every ranked card, missed rewards, and smarter purchase guidance";
    return (
      <div className="safe-scroll-body page-body" style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%", maxWidth: EMPTY_STATE_STAGE_MAX_WIDTH, margin: "0 auto", flex: 1 }}>
        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source={mode === "rewards" ? "rewards" : "cardwizard"} />
          </Suspense>
        )}
        {!proEnabled ? (
          <EmptyStateProBannerFrame
            data-best-card-empty-pro-banner={mode === "best-card" ? "compact" : undefined}
            data-rewards-empty-pro-banner={mode === "rewards" ? "compact" : undefined}
          >
            <Suspense fallback={null}>
              <LazyProBanner compact onUpgrade={() => setShowPaywall(true)} label={emptyProLabel} sublabel={emptyProSublabel} />
            </Suspense>
          </EmptyStateProBannerFrame>
        ) : null}
        <EmptyStateTopAnchor>
            <EmptyState
              icon={mode === "rewards" ? Gift : CreditCard}
              variant="firstUse"
              glowTone={mode === "rewards" ? "green" : "purple"}
              iconFrame={false}
              topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
              title={emptyTitle}
              description={emptyDescription}
              action={
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 9 }}>
                  <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={openVaultForAccounts}
                      style={{
                        minHeight: 44,
                        height: 44,
                        minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                        padding: "0 18px",
                        borderRadius: 20,
                        border: `1px solid ${T.accent.emerald}30`,
                        background: `linear-gradient(135deg, ${T.accent.primary}, ${T.accent.emerald})`,
                        color: "#fff",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 13,
                        fontWeight: 900,
                        lineHeight: 1,
                        cursor: "pointer",
                        boxShadow: "0 14px 32px rgba(0,0,0,0.22)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Add an account
                    </button>
                    <button
                      type="button"
                      onClick={openVaultForPlaid}
                      style={{
                        minHeight: 44,
                        height: 44,
                        minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                        padding: "0 18px",
                        borderRadius: 20,
                        border: `1px solid ${T.border.default}`,
                        background: T.bg.elevated,
                        color: T.text.primary,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 13,
                        fontWeight: 900,
                        lineHeight: 1,
                        cursor: "pointer",
                        boxShadow: "0 14px 32px rgba(0,0,0,0.16)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Link with Plaid
                    </button>
                  </div>
                  <EmptyStateDemoAction onDemoAudit={onDemoAudit} demoActive={Boolean(current?.isTest)} />
                </div>
              }
            />
        </EmptyStateTopAnchor>
      </div>
    );
  }


  const runnersToShow = showAllRunners ? recommendations.slice(1) : recommendations.slice(1, 4);
  const recentMerchantChips = searchHistory.slice(0, 4);
  const spendAmountValue = parseFloat(spendAmount) || 0;
  const winnerEdge = winner && runnerUp ? Math.max(0, winner.effectiveYield - runnerUp.effectiveYield) : 0;
  const winnerReturn = winner && spendAmountValue > 0 ? ((spendAmountValue * winner.effectiveYield) / 100).toFixed(2) : null;
  const runnerUpReturn = runnerUp && spendAmountValue > 0 ? ((spendAmountValue * runnerUp.effectiveYield) / 100).toFixed(2) : null;
  const rewardGap = winnerReturn && runnerUpReturn ? (Number(winnerReturn) - Number(runnerUpReturn)).toFixed(2) : null;
  const hasSearchContext = Boolean(query.trim() || resolvedCategory || categorizing);
  const compactRewardsHeader = hasSearchContext;
  const activePageGap = compactRewardsHeader ? Math.max(12, pageGap - 8) : pageGap;
  const activeSearchHeight = compactRewardsHeader ? (denseEmbedded ? 46 : compactEmbedded ? 48 : 50) : searchHeight;
  const topMissedPurchaseLabel = rewardSnapshot.topMissedTransaction
    ? formatMerchantSurfaceLabel(rewardSnapshot.topMissedTransaction.merchant, rewardSnapshot.topMissedTransaction.category)
    : null;
  const topMissedCategoryLabel = rewardSnapshot.topMissedTransaction
    ? formatRewardCategoryLabel(rewardSnapshot.topMissedTransaction.category)
    : null;
  const saveRewardRateReport = () => {
    if (!winner || !resolvedCategory || typeof window === "undefined") return;
    const report = buildRewardRateCorrectionReport({
      cardName: winner.name,
      category: resolvedCategory,
      merchantName: resolvedMerchant?.name || null,
      expectedRate: winner.currentMultiplier,
      expectedCurrency: winner.currency,
      catalogVersion: runtimeStatus.catalogVersion,
      notes: winner.notes || winner.blendedMsg || null,
      now: new Date(),
    });
    if (!report) return;

    let existingRaw: unknown = [];
    try {
      existingRaw = JSON.parse(window.localStorage.getItem(REWARD_RATE_CORRECTIONS_KEY) || "[]");
    } catch {
      existingRaw = [];
    }
    const existing = normalizeRewardRateCorrectionReports(existingRaw);
    const duplicate = existing.find((item) =>
      item.cardName === report.cardName &&
      item.category === report.category &&
      item.merchantName === report.merchantName &&
      item.status === "queued"
    );
    const nextReports = duplicate ? existing : [report, ...existing].slice(0, 50);
    window.localStorage.setItem(REWARD_RATE_CORRECTIONS_KEY, JSON.stringify(nextReports));
    setRateReportSavedAt(report.createdAt);
    haptic.success();
  };
  const showRecentMerchantRow = !resolvedCategory && !query.trim() && recentMerchantChips.length > 1;
  const maxContentWidth = isTablet ? 980 : 768;
  const activeCardsLabel = `${activeCreditCards.length} active ${activeCreditCards.length === 1 ? "card" : "cards"}`;
  const compactRewardsOverview = viewport.width <= 390;
  const rewardsOverviewColumns = compactRewardsOverview ? "1fr" : "repeat(2, minmax(0, 1fr))";
  const missedCategoryColumns = viewport.width <= 760 ? "1fr" : "repeat(2, minmax(0, 1fr))";
  const hasMissedRewardInsight = rewardSnapshot.topMissedTransactions.length > 0;
  const topMissedUsedPaymentLabel = rewardSnapshot.topMissedTransactions[0]?.usedPayment;
  const missedInsightButtonLabel = selectedInsight === "missed" ? "Hide missed rewards" : "Review missed rewards";
  const topMissedCardSummary = rewardSnapshot.topMissedTransaction
    ? topMissedUsedPaymentLabel
      ? `Use ${rewardSnapshot.topMissedTransaction.bestCard} instead of ${topMissedUsedPaymentLabel}.`
      : `Use ${rewardSnapshot.topMissedTransaction.bestCard} for purchases like this.`
    : "Your recent purchases are already routing to the right card.";
  const rewardOverviewMetrics = [
    {
      label: "Missed rewards",
      value: rewardSnapshot.totalMissedValue > 0 ? formatCompactCurrency(rewardSnapshot.totalMissedValue) : "$0",
      detail: rewardSnapshot.badTxns > 0 ? `${rewardSnapshot.badTxns} purchases missed a better card` : "No meaningful misses found",
      icon: TrendingUp,
      tone: rewardSnapshot.totalMissedValue > 0 ? T.status.amber : T.status.green,
      action: hasMissedRewardInsight ? "missed" : null,
    },
    {
      label: "Purchases scored",
      value: `${rewardSnapshot.analyzedCount}`,
      detail: rewardSnapshot.optimalTxns > 0 ? `${rewardSnapshot.optimalTxns} matched your best card` : "Link recent card activity to score more purchases",
      icon: Target,
      tone: T.text.primary,
      action: null,
    },
  ];
  const renderLocationControl = () => {
    if (resolvedCategory || showValuations || categorizing) return null;
    return (
      <div
        className="fade-in"
        data-best-card-nearby-entry={nearbySearchExpanded ? "expanded" : "collapsed"}
        style={{ display: "flex", justifyContent: isNarrowPhone ? "flex-start" : "flex-end", width: "100%" }}
      >
        <button
          type="button"
          className="hover-btn"
          data-best-card-nearby-toggle="true"
          aria-expanded={nearbySearchExpanded}
          onClick={() => {
            haptic.selection();
            setNearbySearchExpanded((current) => !current);
          }}
          style={{
            minHeight: 34,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 7,
            padding: "0 3px",
            borderRadius: 0,
            border: "none",
            borderTop: `1px solid ${nearbySearchExpanded ? `${T.accent.emerald}70` : T.border.subtle}`,
            borderBottom: `1px solid ${nearbySearchExpanded ? `${T.accent.primary}70` : T.border.subtle}`,
            background: "transparent",
            color: nearbySearchExpanded ? T.accent.emerald : T.text.secondary,
            fontSize: 12,
            fontWeight: 850,
            cursor: "pointer",
            boxShadow: "none",
          }}
        >
          <Target size={14} />
          Use my location
          <ChevronDown size={13} style={{ transform: nearbySearchExpanded ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.18s ease" }} />
        </button>
      </div>
    );
  };

  const renderLocationPanel = () => {
    if (resolvedCategory || showValuations || categorizing || !nearbySearchExpanded) return null;
    return (
      <div className="fade-in" style={{ marginTop: compactRewardsHeader ? -2 : -4 }}>
        <div className="collapse-section" data-collapsed={!nearbySearchExpanded}>
          <section
            data-best-card-nearby-reveal="true"
            style={{
              ...sectionOpenStyle(SECTION_TONES.cash, { gap: 12, padding: denseEmbedded ? "12px 0 0" : "14px 0 0" }),
              borderTop: `1px solid ${T.accent.emerald}50`,
              borderBottom: `1px solid ${T.accent.primary}34`,
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <div style={eyebrowStyle()}>
                  Search nearby
                </div>
                <div style={{ marginTop: 5, fontSize: 12.5, color: T.text.secondary, lineHeight: 1.45, maxWidth: 460 }}>
                  Pick a nearby merchant, then Catalyst ranks the best card in your wallet.
                </div>
              </div>
              <button
                type="button"
                className="hover-btn"
                onClick={() => {
                  haptic.selection();
                  setNearbySearchExpanded(false);
                }}
                style={{
                  minHeight: 28,
                  padding: "0 2px",
                  border: "none",
                  borderTop: `1px solid ${T.border.subtle}`,
                  borderBottom: `1px solid ${T.border.subtle}`,
                  borderRadius: 0,
                  background: "transparent",
                  color: T.text.dim,
                  fontSize: 10.5,
                  fontWeight: 800,
                  cursor: "pointer",
                }}
              >
                Hide
              </button>
            </div>
            <Suspense fallback={<Skeleton height={132} borderRadius={0} />}>
              <LazyGeoSuggestWidget
                prominent
                onMerchantSelect={(merchant) => {
                  setNearbySearchExpanded(false);
                  handleSelectMerchant(merchant, "nearby");
                }}
              />
            </Suspense>
          </section>
        </div>
      </div>
    );
  };
  return (
    <div ref={scrollRef} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", flex: 1 }}>
      <div className="page-body" style={{ maxWidth: maxContentWidth, margin: "0 auto", width: "100%", display: "flex", flexDirection: "column", gap: activePageGap }}>

        {/* Pro Banner Removed - Teaser is now in the results section */}
        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source="cardwizard" />
          </Suspense>
        )}

        {!rewardsTrackerOnly ? (
          <>
        {/* Header */}
        <div className="fade-in" style={{ marginTop: embedded ? 0 : compactRewardsHeader ? 2 : 8, display: "grid", gap: compactRewardsHeader ? 6 : 12 }}>
          {compactRewardsHeader ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
                <div style={eyebrowStyle()}>
                  Rewards
                </div>
                <div style={{ fontSize: denseEmbedded ? 16 : 18, fontWeight: 850, color: T.text.primary, letterSpacing: 0, lineHeight: 1.12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: isNarrowPhone ? 220 : 420 }}>
                  {resolvedCategory && !isTyping ? `Best card for ${resolvedMerchantLabel}` : "Search rewards"}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <Badge
                  variant="outline"
                  style={{
                    color: runtimeStatus.catalogVersion ? T.status.green : T.accent.primary,
                    borderColor: runtimeStatus.catalogVersion ? `${T.status.green}30` : `${T.accent.primary}30`,
                    background: runtimeStatus.catalogVersion ? `${T.status.green}10` : `${T.accent.primary}10`,
                  }}
                >
                  {runtimeStatus.statusLabel}
                </Badge>
                <PointValuesButton />
              </div>
              {renderLocationControl()}
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: isNarrowPhone ? "wrap" : "nowrap" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ ...eyebrowStyle(), marginBottom: 8 }}>
                  Rewards
                </div>
                <h1 style={{ fontSize: headerTitleSize, fontWeight: 900, color: T.text.primary, marginBottom: denseEmbedded ? 4 : 6, letterSpacing: 0, lineHeight: 1.04 }}>
                  Choose the right card
                </h1>
                <p style={{ fontSize: headerCopySize, color: T.text.secondary, maxWidth: 470, lineHeight: 1.55, margin: 0 }}>
                  Search a merchant or tap a category to see the best card in your wallet, then compare the return before you pay.
                </p>
              </div>
              <div style={{ display: "grid", gap: 8, justifyItems: isNarrowPhone ? "start" : "end" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", justifyContent: isNarrowPhone ? "flex-start" : "flex-end" }}>
                  <Badge
                    variant="outline"
                    style={{
                      color: runtimeStatus.catalogVersion ? T.status.green : T.accent.primary,
                      borderColor: runtimeStatus.catalogVersion ? `${T.status.green}30` : `${T.accent.primary}30`,
                      background: runtimeStatus.catalogVersion ? `${T.status.green}10` : `${T.accent.primary}10`,
                    }}
                  >
                    {runtimeStatus.statusLabel}
                  </Badge>
                  <PointValuesButton />
                </div>
                <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35, textAlign: isNarrowPhone ? "left" : "right", fontFamily: T.font.mono, minWidth: 154, whiteSpace: "nowrap" }}>
                  {runtimeStatus.detailLines.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>
                {renderLocationControl()}
              </div>
            </div>
          )}
        </div>

        {!rewardsTrackerOnly && showValuations && !categorizing && renderPointValuesPanel()}
        {!rewardsTrackerOnly && renderLocationPanel()}

        {/* Search Bar */}
        <form data-best-card-command-area="true" onSubmit={handleSearch} className="scale-in" style={{ position: "relative", zIndex: 20 }}>
          <div style={{ position: "absolute", top: "50%", transform: "translateY(-50%)", left: 16, pointerEvents: "none", display: "flex", alignItems: "center" }}>
            <Search color={T.text.muted} size={20} />
          </div>
          <input
            type="text"
            value={query}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsTyping(true);
              setResolvedCategory(null);
              setResolvedMerchant(null);
              setShowSuggestions(true);
              setError("");
            }}
            placeholder="Amazon, Uber, Starbucks"
            style={{
              width: "100%",
              padding: denseEmbedded ? "12px 92px 12px 42px" : compactEmbedded ? "13px 110px 13px 44px" : "14px 140px 14px 44px",
              background: `linear-gradient(90deg, ${T.accent.primary}08, ${T.accent.emerald}07)`,
              border: "none",
              borderTop: `1px solid ${T.accent.primary}30`,
              borderBottom: `1px solid ${T.accent.emerald}30`,
              borderRadius: 0,
              color: T.text.primary,
              fontSize: compactEmbedded ? 15 : 16,
              fontWeight: 500,
              boxShadow: "none",
              minHeight: activeSearchHeight
            }}
          />
          {resolvedCategory && !isTyping ? (
            <button
              type="button"
              onClick={() => {
                haptic.selection();
                setQuery("");
                setResolvedCategory(null);
                setResolvedMerchant(null);
              }}
              className="hover-btn"
              style={{
                position: "absolute",
                top: "50%", 
                transform: "translateY(-50%)",
                right: 8,
                height: 36,
                width: 36,
                display: "flex", alignItems: "center", justifyContent: "center",
                background: "transparent",
                color: T.text.secondary,
                borderRadius: 999,
                border: "none",
              }}
            >
              <X size={16} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!query.trim() || categorizing}
              className="hover-btn"
              style={{
                position: "absolute",
                top: "50%",
                transform: "translateY(-50%)",
                right: 8,
                height: denseEmbedded ? 34 : 36,
                padding: denseEmbedded ? "0 4px" : "0 5px",
                background: "transparent",
                color: (!query.trim() || categorizing) ? T.text.muted : T.accent.emerald,
                fontWeight: 850,
                borderRadius: 0,
                border: "none",
                borderTop: `1px solid ${(!query.trim() || categorizing) ? T.border.subtle : `${T.accent.emerald}70`}`,
                borderBottom: `1px solid ${(!query.trim() || categorizing) ? T.border.subtle : `${T.accent.primary}70`}`,
                fontSize: 12,
                opacity: (!query.trim() || categorizing) ? 0.5 : 1,
              }}
            >
              {categorizing ? <div className="spin"><div style={{ width: 16, height: 16, border: "2px solid rgba(255,255,255,0.3)", borderTopColor: "#fff", borderRadius: "50%" }} /></div> : searchButtonLabel}
            </button>
          )}

          {/* Auto-Suggest Dropdown */}
          {showSuggestions && query.trim() && filteredMerchants.length > 0 && (
            <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 8, background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`, borderRadius: T.radius.lg, border: `1px solid ${T.border.subtle}`, boxShadow: T.shadow.card, overflow: "hidden", display: "flex", flexDirection: "column", animation: "slideUp .2s cubic-bezier(0.34,1.56,0.64,1) both" }}>
              <div style={{ padding: "8px 14px 4px", fontSize: 9, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: T.font.mono }}>
                Best matches
              </div>
              {filteredMerchants.map((m, idx) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectMerchant(m)}
                  className="hover-btn"
                  style={{
                    display: "flex", alignItems: "center", width: "100%", padding: "12px 16px", background: "transparent", border: "none",
                    borderBottom: idx < filteredMerchants.length - 1 ? `1px solid ${T.border.subtle}` : "none", cursor: "pointer", textAlign: "left"
                  }}
                >
                  <div style={{ width: 12, height: 12, borderRadius: "50%", background: m.color || T.border.subtle, marginRight: 12, flexShrink: 0, boxShadow: `0 0 0 3px ${(m.color || T.border.subtle)}20` }} />
                  <div style={{ minWidth: 0 }}>
                    <span style={{ fontSize: 14, fontWeight: 700, color: T.text.primary, display: "block" }}>{m.name}</span>
                    <span style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: "0.04em" }}>{formatRewardCategoryLabel(m.category)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Search History Dropdown */}
          {showSuggestions && !query.trim() && searchHistory.length > 0 && (
            <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 8, background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`, borderRadius: T.radius.lg, border: `1px solid ${T.border.subtle}`, boxShadow: T.shadow.card, overflow: "hidden", display: "flex", flexDirection: "column", animation: "slideUp .2s cubic-bezier(0.34,1.56,0.64,1) both" }}>
              <p style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, padding: "10px 16px 4px", textTransform: "uppercase", letterSpacing: "0.1em", margin: 0 }}>Recent</p>
              {searchHistory.map((m, idx) => (
                <button
                  key={m.name + idx}
                  type="button"
                  onClick={() => handleSelectMerchant(m)}
                  className="hover-btn"
                  style={{
                    display: "flex", alignItems: "center", width: "100%", padding: "10px 16px", background: "transparent", border: "none",
                    borderBottom: idx < searchHistory.length - 1 ? `1px solid ${T.border.subtle}` : "none", cursor: "pointer", textAlign: "left"
                  }}
                >
                  <Clock size={14} color={T.text.dim} style={{ marginRight: 12, flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <span style={{ fontSize: 14, fontWeight: 700, color: T.text.primary, display: "block" }}>{m.name}</span>
                    <span style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: "0.04em" }}>{formatRewardCategoryLabel(m.category)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </form>

        {showRecentMerchantRow && (
          <div className="fade-in" style={{ display: "flex", alignItems: "center", justifyContent: isNarrowPhone ? "center" : "flex-start", gap: 8, flexWrap: "wrap", marginTop: -4 }}>
            <span style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em" }}>
              Recent
            </span>
            {recentMerchantChips.map((merchant) => (
              <button
                key={`${merchant.name}-${merchant.category}`}
                type="button"
                onClick={() => handleSelectMerchant(merchant)}
                style={{
                  minHeight: 32,
                  padding: "0 12px",
                  borderRadius: 999,
                  border: `1px solid ${T.border.subtle}`,
                  background: T.bg.surface,
                  color: T.text.secondary,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {merchant.name}
              </button>
            ))}
          </div>
        )}
          </>
        ) : (
          <RewardsTrackerHeader
            denseEmbedded={denseEmbedded}
            embedded={embedded}
            isNarrowPhone={isNarrowPhone}
            rewardsTrackerTitleSize={rewardsTrackerTitleSize}
            summary={rewardsOperationalSummary}
          />
        )}

        {rewardsTrackerOnly && (
          <Suspense fallback={null}>
            <LazySignupBonusPanel
              activeCreditCards={activeCreditCards}
              isNarrowPhone={isNarrowPhone}
              bonuses={signupBonuses}
              transactions={rewardTransactions}
              customValuations={customValuations}
              proEnabled={proEnabled || Boolean(demoRewardArtifacts)}
              onChange={persistSignupBonuses}
              onUpgrade={() => setShowPaywall(true)}
            />
          </Suspense>
        )}

        {rewardsTrackerOnly && (
          <Suspense fallback={null}>
            <LazyRewardOffersPanel
              activeCreditCards={activeCreditCards}
              isNarrowPhone={isNarrowPhone}
              activeOffers={activeOffers}
              transactions={rewardTransactions}
              onChange={persistActiveOffers}
            />
          </Suspense>
        )}

        {/* Quick Select Bento Grid */}
        {!rewardsTrackerOnly && !resolvedCategory && !isTyping && !showValuations && !categorizing && !error && (
          <section
            data-best-card-quick-picks="true"
            style={{
              ...sectionOpenStyle(SECTION_TONES.neutral, { gap: 14, padding: "18px 0 4px" }),
              display: "grid",
              gap: 14,
              padding: "18px 0 4px",
              background: "transparent",
              boxShadow: "none",
            }}
          >
            <div style={{ display: "grid", gap: 4 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 2 }}>
                <div style={eyebrowStyle()}>
                  Quick picks
                </div>
                <CatalogFreshnessPill cards={cards} compact />
              </div>
              <div style={{ fontSize: 18, fontWeight: 850, color: T.text.primary, letterSpacing: 0 }}>
                Best card by everyday category
              </div>
              <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.55, maxWidth: 560 }}>
                Tap a category to jump straight into the current winner for that type of purchase.
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: quickGridColumns, gap: 10 }}>
              {categoryLeaders.map((leader) => {
                const Icon = leader.icon;
                return (
                  <button
                    key={leader.categoryId}
                    type="button"
                    onClick={() => handleQuickSelect(leader.categoryId)}
                    className="hover-btn"
                    data-best-card-quick-pick-tile="true"
                    style={{
                      minHeight: categoryTileHeight,
                      padding: 0,
                      borderRadius: T.radius.md,
                      border: `1px solid ${leader.color}22`,
                      borderTop: `2px solid ${leader.color}66`,
                      background: `${leader.color}08`,
                      textAlign: "left",
                      cursor: "pointer",
                      boxShadow: "none",
                      overflow: "hidden",
                    }}
                  >
                    <div style={{ display: "grid", gap: 10, padding: "13px 13px 12px", minHeight: "100%" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <div style={iconTileStyle(leader.color)}>
                          <Icon size={18} color={leader.color} />
                        </div>
                        <span style={{ fontFamily: T.font.mono, fontSize: 12, fontWeight: 950, color: leader.color, fontVariantNumeric: "tabular-nums" }}>
                          {leader.effectiveYield.toFixed(1)}%
                        </span>
                      </div>
                      <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
                        <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                          {leader.label}
                        </div>
                        <div style={{ fontSize: 13.5, fontWeight: 900, color: T.text.primary, lineHeight: 1.2, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                          {leader.winner?.name || "No winner yet"}
                        </div>
                        <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>
                          {leader.rateLabel} current rate
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {!rewardsTrackerOnly && !resolvedCategory && !showValuations && !categorizing && !error && (
          <div
            data-best-card-rewards-status-entry={rewardsStatusExpanded ? "expanded" : "collapsed"}
            style={{ display: "grid", gap: rewardsStatusExpanded ? 10 : 0, justifyItems: "start" }}
          >
            <button
              type="button"
              className="hover-btn"
              data-best-card-rewards-status-toggle="true"
              aria-expanded={rewardsStatusExpanded}
              onClick={() => {
                haptic.selection();
                setRewardsStatusExpanded((current) => !current);
              }}
              style={{
                minHeight: 34,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                padding: "0 12px",
                borderRadius: 999,
                border: `1px solid ${T.border.subtle}`,
                background: "transparent",
                color: T.text.secondary,
                fontSize: 11.5,
                fontWeight: 850,
                cursor: "pointer",
              }}
            >
              <TrendingUp size={14} color={rewardSnapshot.totalMissedValue > 0 ? T.accent.primary : T.status.green} />
              See rewards status
              <span style={{ color: rewardSnapshot.totalMissedValue > 0 ? T.accent.primary : T.status.green, fontFamily: T.font.mono, fontSize: 11, fontWeight: 900 }}>
                {rewardSnapshot.totalMissedValue > 0 ? formatCompactCurrency(rewardSnapshot.totalMissedValue) : "Clear"}
              </span>
              <ChevronDown size={13} style={{ transform: rewardsStatusExpanded ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.18s ease" }} />
            </button>

            {rewardsStatusExpanded && (
              <div data-best-card-rewards-status-reveal="true" style={{ width: "100%", display: "grid", gap: 10 }}>
          <section
            className="fade-in"
            style={{
              ...sectionOpenStyle(rewardSnapshot.totalMissedValue > 0 ? SECTION_TONES.primary : SECTION_TONES.cash, { gap: 14, padding: "14px 0 4px" }),
              borderTop: `2px solid ${rewardSnapshot.totalMissedValue > 0 ? `${T.accent.primary}70` : `${T.status.green}66`}`,
              borderBottom: `1px solid ${T.border.default}`,
            }}
          >
            <div data-best-card-rewards-snapshot="true" style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: isNarrowPhone ? "wrap" : "nowrap" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ ...eyebrowStyle(), marginBottom: 6 }}>
                  Rewards snapshot
                </div>
                <div style={{ fontSize: isNarrowPhone ? 32 : 38, fontWeight: 950, color: rewardSnapshot.totalMissedValue > 0 ? T.accent.primary : T.status.green, letterSpacing: 0, marginBottom: 5, lineHeight: 0.98 }}>
                  {rewardSnapshot.totalMissedValue > 0 ? formatCompactCurrency(rewardSnapshot.totalMissedValue) : "Clear"}
                </div>
                <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.55, maxWidth: 520 }}>
                  {rewardSnapshot.totalMissedValue > 0
                    ? `${rewardSnapshot.badTxns} recent purchases appear to have left rewards on the table.`
                    : "Recent purchases are landing on strong card choices."}
                </div>
              </div>
              <Badge variant="outline" style={{ color: T.accent.primary, borderColor: `${T.accent.primary}35`, background: "transparent" }}>
                {activeCardsLabel}
              </Badge>
            </div>

            <div data-best-card-snapshot-stats="true" style={{ display: "grid", gridTemplateColumns: rewardsOverviewColumns, gap: 8 }}>
              {rewardOverviewMetrics.map((metric) => {
                const Icon = metric.icon;
                const isSelected = metric.action === "missed" && selectedInsight === "missed";
                return (
                  <button
                    key={metric.label}
                    type="button"
                    onClick={() => {
                      if (!metric.action) return;
                      haptic.selection();
                      setSelectedInsight(selectedInsight === "missed" ? null : "missed");
                    }}
                    style={{
                      padding: "12px 10px",
                      borderRadius: 0,
                      border: "none",
                      borderTop: `1px solid ${isSelected ? `${metric.tone}56` : T.border.subtle}`,
                      borderBottom: `1px solid ${isSelected ? `${metric.tone}40` : T.border.subtle}`,
                      background: `${T.bg.surface}40`,
                      boxShadow: `inset 3px 0 0 ${metric.tone}55`,
                      minWidth: 0,
                      textAlign: "left",
                      cursor: metric.action ? "pointer" : "default",
                      display: "grid",
                      gridTemplateColumns: "22px minmax(0, 1fr)",
                      alignItems: "start",
                      columnGap: 8,
                      rowGap: 4,
                      minHeight: 0,
                      overflow: "hidden",
                    }}
                  >
                    <span style={{ color: metric.tone, display: "flex", paddingTop: 1 }}>
                      <Icon size={15} />
                    </span>
                    <span style={{ minWidth: 0, display: "grid", gap: 4 }}>
                      <span style={{ color: T.text.dim, fontSize: 10, fontWeight: 850, lineHeight: 1.2, textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: T.font.mono }}>
                        {metric.label}
                      </span>
                      <span style={{ color: metric.tone, fontSize: 18, fontWeight: 950, lineHeight: 1, letterSpacing: 0, fontFamily: T.font.mono }}>
                        {metric.value}
                      </span>
                      <span style={{ color: T.text.secondary, fontSize: 11.5, lineHeight: 1.35 }}>
                        {metric.action ? `${metric.detail} · ${isSelected ? "Showing" : "Review"}` : metric.detail}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section style={{ ...sectionOpenStyle(SECTION_TONES.neutral, { gap: 14, padding: "18px 0 4px" }), borderTop: `2px solid ${T.accent.primary}5c`, borderBottom: `1px solid ${T.border.default}` }}>
            <div data-best-card-largest-opportunity="true" style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <div style={eyebrowStyle()}>
                  Largest opportunity
                </div>
                <div style={{ fontSize: compactRewardsOverview ? 22 : 24, fontWeight: 900, color: rewardSnapshot.topMissedTransaction ? T.accent.primary : T.status.green, letterSpacing: 0, lineHeight: 1, whiteSpace: "nowrap" }}>
                    {rewardSnapshot.topMissedTransaction ? formatCompactCurrency(rewardSnapshot.topMissedTransaction.delta) : "Clear"}
                </div>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ fontSize: 17, fontWeight: 800, color: T.text.primary, lineHeight: 1.2 }}>
                  {topMissedPurchaseLabel ?? "Your recent purchases are landing on the right card"}
                </div>
                <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
                  {topMissedCardSummary}
                </div>
              </div>

              {rewardSnapshot.topMissedTransaction && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Badge
                    variant="outline"
                    style={{
                      color: T.accent.primary,
                      borderColor: `${T.accent.primary}35`,
                      background: `${T.accent.primary}12`,
                    }}
                  >
                    {topMissedCategoryLabel}
                  </Badge>
                  <span style={{ fontSize: 11.5, color: T.text.secondary }}>
                    Best card: <span style={{ color: T.text.primary, fontWeight: 700 }}>{rewardSnapshot.topMissedTransaction.bestCard}</span>
                  </span>
                  {hasMissedRewardInsight && (
                    <button
                      type="button"
                      onClick={() => {
                        haptic.selection();
                        setSelectedInsight(selectedInsight === "missed" ? null : "missed");
                      }}
                      style={{
                        minHeight: 30,
                        padding: "0 12px",
                        borderRadius: 999,
                        border: "none",
                        borderTop: `1px solid ${selectedInsight === "missed" ? `${T.accent.primary}45` : T.border.subtle}`,
                        borderBottom: `1px solid ${selectedInsight === "missed" ? `${T.accent.primary}45` : T.border.subtle}`,
                        background: "transparent",
                        color: selectedInsight === "missed" ? T.accent.primary : T.text.secondary,
                        fontSize: 10.5,
                        fontWeight: 800,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {missedInsightButtonLabel}
                    </button>
                  )}
                </div>
              )}

            {rewardSnapshot.topMissedCategories.length > 0 && (
              <div style={{ display: "grid", gap: 8 }}>
                <div style={eyebrowStyle()}>
                  Top missed categories
                </div>
                <div style={{ display: "grid", gridTemplateColumns: missedCategoryColumns, gap: 8 }}>
                {rewardSnapshot.topMissedCategories.map((category, index) => (
                  <div
                    key={category.category}
                    style={{
                      minHeight: 76,
                      padding: "12px 10px",
                      borderRadius: 0,
                      borderTop: `1px solid ${T.accent.primary}26`,
                      borderBottom: `1px solid ${T.border.subtle}`,
                      background: `${T.bg.surface}35`,
                      boxShadow: `inset 3px 0 0 ${T.accent.primary}40`,
                      display: "grid",
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>
                          {category.category}
                        </div>
                        <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35, marginTop: 4 }}>
                          Use {category.bestCard}
                        </div>
                      </div>
                      <div style={{ width: 24, height: 24, borderRadius: 0, borderTop: `1px solid ${T.accent.primary}42`, borderBottom: `1px solid ${T.accent.primary}42`, color: T.accent.primary, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 900, flexShrink: 0 }}>
                        {index + 1}
                      </div>
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 950, color: T.accent.primary, letterSpacing: 0, lineHeight: 1 }}>
                      {formatCompactCurrency(category.delta)}
                    </div>
                  </div>
                ))}
                </div>
              </div>
            )}
            </div>
          </section>

            {selectedInsight === "missed" && rewardSnapshot.topMissedTransactions.length > 0 && (
              <section
                data-best-card-missed-details="true"
                style={{
                  ...sectionOpenStyle(SECTION_TONES.watch, { gap: 0, padding: "16px 0 0" }),
                  borderTop: `2px solid ${T.status.amber}55`,
                  borderBottom: `1px solid ${T.border.default}`,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, paddingBottom: 8 }}>
                  <div style={eyebrowStyle()}>
                    Missed reward details
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      haptic.selection();
                      setSelectedInsight(null);
                    }}
                    style={{
                      minHeight: 28,
                      border: "none",
                      borderTop: `1px solid ${T.border.subtle}`,
                      borderBottom: `1px solid ${T.border.subtle}`,
                      borderRadius: 0,
                      background: "transparent",
                      color: T.text.dim,
                      fontSize: 10.5,
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    Hide
                  </button>
                </div>
                <div style={{ display: "grid", gap: 0, borderTop: `1px solid ${T.border.subtle}` }}>
                  {rewardSnapshot.topMissedTransactions.map((transaction, index) => (
                    <div
                      key={`${transaction.merchant}-${transaction.delta}-${index}`}
                      style={{
                        padding: "13px 0",
                        borderBottom: index === rewardSnapshot.topMissedTransactions.length - 1 ? "none" : `1px solid ${T.border.subtle}`,
                        background: "transparent",
                        display: "grid",
                        gridTemplateColumns: isNarrowPhone ? "minmax(0, 1fr) auto" : "minmax(0, 1fr) minmax(170px, auto)",
                        alignItems: "start",
                        columnGap: 12,
                        rowGap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0, display: "grid", gap: 5 }}>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 13.5, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>
                            {formatMerchantSurfaceLabel(transaction.merchant, transaction.category)}
                          </span>
                          <span style={{ fontSize: 10.5, color: T.text.dim, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", fontFamily: T.font.mono }}>
                            {transaction.category}
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45 }}>
                          Use <span style={{ color: T.text.primary, fontWeight: 800 }}>{transaction.bestCard}</span>
                          {transaction.usedPayment ? <> instead of {transaction.usedPayment}</> : null}
                          {transaction.amount > 0 ? <> · {formatCompactCurrency(transaction.amount)} purchase</> : null}
                        </div>
                      </div>
                      <div
                        style={{
                          justifySelf: "end",
                          minWidth: isNarrowPhone ? 44 : 72,
                          display: "grid",
                          justifyItems: "end",
                          gap: 5,
                          borderLeft: isNarrowPhone ? "none" : `1px solid ${T.status.amber}30`,
                          paddingLeft: isNarrowPhone ? 0 : 12,
                        }}
                      >
                        <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 850, textTransform: "uppercase", letterSpacing: "0.04em", fontFamily: T.font.mono }}>
                          Missed
                        </span>
                        <span style={{ fontSize: 17, fontWeight: 950, color: T.status.amber, letterSpacing: 0, lineHeight: 1, fontFamily: T.font.mono }}>
                          {formatCompactCurrency(transaction.delta)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
              </div>
            )}
          </div>
        )}

        {/* Error + Manual Category Selector */}
        {!rewardsTrackerOnly && error && (
          <div className="slide-up" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ padding: 14, borderRadius: 12, background: T.bg.surface, border: `1px solid ${T.border.default}`, display: "flex", alignItems: "flex-start", gap: 12, boxShadow: T.shadow.sm }}>
              <Info size={18} color={T.text.dim} style={{ flexShrink: 0, marginTop: 2 }} />
              <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: T.text.secondary }}>{error}</p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: quickGridColumns, gap: 8 }}>
              {QUICK_CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                return (
                  <button type="button"
                    key={cat.id}
                    onClick={() => handleManualCategory(cat.id)}
                    className="card-press"
                    style={{
                      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                      padding: denseEmbedded ? 8 : 10, borderRadius: 12, background: T.bg.elevated, border: `1px solid ${T.border.default}`,
                      boxShadow: T.shadow.sm, gap: 4
                    }}
                  >
                    <Icon size={denseEmbedded ? 15 : 16} color={cat.color} />
                    <span style={{ fontSize: denseEmbedded ? 9.5 : 10, fontWeight: 700, color: T.text.secondary }}>{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Skeleton State */}
        {!rewardsTrackerOnly && categorizing && (
          <div className="slide-up" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
             <Skeleton height={200} borderRadius={24} />
             <Skeleton height={80} borderRadius={16} />
          </div>
        )}

        {/* ═══ RESULTS ═══ */}
        {!rewardsTrackerOnly && resolvedCategory && recommendations.length > 0 && winner && !isTyping && !categorizing && (
          <div className="stagger-container" style={{ display: "flex", flexDirection: "column", gap: 16 }}>

            <Card
              style={{
                border: "none",
                borderRadius: 0,
                marginBottom: T.spacing.md,
                ...sectionOpenStyle(SECTION_TONES.primary, { gap: 16, padding: "18px 0 0" }),
              }}
            >
              <div data-best-card-consolidated-result="true" style={{ display: "grid", gap: 16 }}>
              <div style={{ display: "grid", gap: 14, alignItems: "start" }}>
                <div style={{ minWidth: 0, display: "grid", gap: 12 }}>
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ ...eyebrowStyle(), marginBottom: 6 }}>
                        Best match
                      </div>
                      <div style={{ fontSize: 18, fontWeight: 900, color: T.text.primary, letterSpacing: 0, lineHeight: 1.15 }}>
                        {resolvedMerchantLabel || "Selected category"}
                      </div>
                      <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45, marginTop: 6 }}>
                        Matched to <span style={{ color: T.text.primary, fontWeight: 800 }}>{resolvedCategoryLabel}</span> and ranked by expected return.
                      </div>
                      {showYtdRewardsContext ? (
                        <div style={{ fontSize: 11, color: T.accent.emerald, lineHeight: 1.45, marginTop: 6, fontWeight: 750 }}>
                          Catalyst has tracked {displayYtdRewardsLabel} in YTD known-card rewards.
                        </div>
                      ) : null}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
                      <CatalogFreshnessPill cards={cards} compact />
                      <Badge variant="purple">{formatMatchSourceLabel(matchSource)}</Badge>
                    </div>
                  </div>

                  <div style={{ display: "grid", alignItems: "center", gap: 12 }}>
                    <div style={{ minWidth: 0, display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: 11, alignItems: "center" }}>
                      <BrandMark
                        identifier={winner.issuer || winner.institution || winner.name}
                        kind="issuer"
                        size="md"
                        fallback={winner.institution || winner.name}
                        imageFit="contain"
                        imageLoading="eager"
                        imagePadding={0}
                        style={{
                          width: isNarrowPhone ? 38 : 40,
                          height: isNarrowPhone ? 38 : 40,
                          minWidth: isNarrowPhone ? 38 : 40,
                          minHeight: isNarrowPhone ? 38 : 40,
                          borderRadius: T.radius.sm,
                          border: "none",
                          background: "transparent",
                          boxShadow: "none",
                        }}
                      />
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 11, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: 0 }}>
                          {winner.institution || "Credit Card"}
                        </span>
                        <Badge variant="teal" size="sm">
                          <Check size={10} style={{ marginRight: 4 }} />
                          Best pick
                        </Badge>
                        <DynamicFitText
                          dataRole="best-card-name"
                          steps={[{ fontSize: isNarrowPhone ? 22 : 24, lineHeight: 1.05 }, T.type.xl, T.type.lg, T.type.base]}
                          style={{ flexBasis: "100%", marginTop: 0, fontWeight: 950, color: T.text.primary, letterSpacing: 0, fontFamily: T.font.display }}
                        >
                          {winnerLabel || winner.name}
                        </DynamicFitText>
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "minmax(0, 1fr) 132px" : "minmax(0, 1fr) 164px", alignItems: "center", gap: 12 }}>
                  <HeroMetric
                    label={winner.signupBonusYield ? "Bonus-adjusted value" : "Expected value"}
                    value={winnerReturn ? `$${winnerReturn}` : winnerValueLabel}
                    support={
                      <>
                        {winnerRateDetail}
                        {winner.cpp !== 1.0 ? ` (${formatRewardNumber(winner.currentMultiplier * winner.cpp)}% value)` : ""}
                        {winner.issuerCategory && winner.issuerCategory !== resolvedCategory ? `, coded as ${formatRewardCategoryLabel(winner.issuerCategory)} at ${winner.institution}` : ""}
                      </>
                    }
                    pill={winner.signupBonusYield ? "Bonus included" : null}
                    pillVariant={winner.signupBonusYield ? "purple" : "outline"}
                    size={isNarrowPhone ? "md" : "lg"}
                    gradient
                    emphasis="high"
                  />
                  <BestCardFace card={winner} label={winnerLabel || winner.name} compact={isNarrowPhone} />
                </div>
              </div>

              <div data-best-card-result-stats="true" style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                <div
                  style={{
                    ...sectionMetricCellStyle(winnerEdge > 0 ? SECTION_TONES.cash : SECTION_TONES.neutral),
                    borderTop: `1px solid ${winnerEdge > 0 ? T.status.green : T.border.subtle}`,
                  }}
                >
                  <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                    Lead over backup
                  </div>
                  <div style={{ marginTop: 6, color: winnerEdge > 0 ? T.status.green : T.text.primary, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
                    {runnerUp ? `${winnerEdge.toFixed(1)}%` : "Only option"}
                  </div>
                  <div style={{ marginTop: 5, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: 1.35 }}>
                    {runnerUp ? rewardGap ? `About $${rewardGap} more than ${runnerUpLabel || runnerUp.name}.` : `${runnerUpLabel || runnerUp.name} is next in line.` : "No second card in this wallet."}
                  </div>
                </div>
                <div
                  style={{
                    ...sectionMetricCellStyle(winnerReturn ? SECTION_TONES.primary : SECTION_TONES.neutral),
                    borderTop: `1px solid ${winnerReturn ? T.accent.primary : T.border.subtle}`,
                  }}
                >
                  <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                    Estimated return
                  </div>
                  <div style={{ marginTop: 6, color: winnerReturn ? T.accent.primary : T.text.primary, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
                    {winnerReturn ? `$${winnerReturn}` : "Add spend"}
                  </div>
                  <div style={{ marginTop: 5, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: 1.35 }}>
                    {winnerReturn ? `On a ${formatCompactCurrency(spendAmountValue)} purchase.` : "Add an amount for dollar estimates."}
                  </div>
                </div>
                <div
                  style={{
                    ...sectionMetricCellStyle(winner.signupBonusYield ? SECTION_TONES.primary : SECTION_TONES.cash),
                    borderTop: `1px solid ${winner.signupBonusYield ? T.accent.primary : T.status.green}`,
                  }}
                >
                  <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                    Effective yield
                  </div>
                  <div style={{ marginTop: 6, color: winner.signupBonusYield ? T.accent.primary : T.status.green, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
                    {`${formatRewardNumber(winner.effectiveYield)}%`}
                  </div>
                  <div aria-hidden="true" style={{ marginTop: 7, height: 4, borderRadius: 999, background: T.bg.surface, overflow: "hidden" }}>
                    <div style={{ width: `${Math.min(100, Math.max(6, winner.effectiveYield * 12))}%`, height: "100%", borderRadius: 999, background: T.accent.gradient }} />
                  </div>
                  <div style={{ marginTop: 5, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: 1.35 }}>
                    {winner.signupBonusYield ? "Includes bonus value" : formatRewardRate(winner.currentMultiplier, winner.currency)}
                  </div>
                </div>
              </div>
              </div>
            </Card>

            {/* Controversial Merchant Warning */}
            {(() => {
              const warning = getControversialWarning(resolvedMerchant?.name);
              if (!warning) return null;
              return (
                <div className="fade-in" style={{ padding: "10px 14px", borderRadius: 12, background: `${T.status.amber}12`, border: `1px solid ${T.status.amber}35`, display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <AlertCircle size={15} color={T.status.amber} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <p style={{ margin: "0 0 3px 0", fontSize: 12, fontWeight: 800, color: T.status.amber }}>Issuer Coding Varies</p>
                    <p style={{ margin: 0, fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>{warning.tip}</p>
                    <p style={{ margin: "4px 0 0 0", fontSize: 10, fontWeight: 700, color: T.text.dim, fontFamily: T.font.mono }}>{warning.issuers}</p>
                  </div>
                </div>
              );
            })()}

            {/* Spend Amount Input */}
            <section className="fade-in" style={{ ...sectionOpenStyle(SECTION_TONES.neutral, { gap: 12, padding: "16px 0 4px" }) }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ ...eyebrowStyle(), marginBottom: 6 }}>
                    Purchase size
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 900, color: T.text.primary, letterSpacing: 0, lineHeight: 1.15 }}>
                    See the return before you tap to pay
                  </div>
                  <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 6, maxWidth: 520 }}>
                    Amount is optional, but it unlocks dollar estimates and shows how much the winning card beats your backup on this exact purchase.
                  </div>
                </div>
                {rewardGap ? (
                  <Badge variant="outline" style={{ color: T.status.green, borderColor: `${T.status.green}35`, background: `${T.status.green}12` }}>
                    +${rewardGap} vs backup
                  </Badge>
                ) : null}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: 10, alignItems: "center" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 4px" }}>
                  <DollarSign size={16} color={T.text.dim} />
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]*[.]?[0-9]*"
                    placeholder="Spend amount (optional)"
                    value={spendAmount}
                    onChange={(e) => setSpendAmount(e.target.value)}
                    style={{
                      flex: 1, padding: "10px 12px", background: "transparent",
                      border: "none",
                      borderBottom: `1px solid ${T.border.default}`,
                      borderRadius: 0,
                      color: T.text.primary, fontSize: 14, minHeight: 42,
                      boxShadow: "none",
                    }}
                  />
                  {spendAmount && (
                    <button type="button" className="hover-btn" onClick={() => setSpendAmount("")}
                      style={{ background: "transparent", border: "none", color: T.text.dim, padding: 4 }}>
                      <X size={14} />
                    </button>
                  )}
                </div>
                {winnerReturn ? (
                  <div style={{ padding: "11px 0", borderRadius: 0, borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}`, background: "transparent", minWidth: 0 }}>
                    <div style={eyebrowStyle()}>
                      Best card earns
                    </div>
                    <div style={{ fontSize: 17, fontWeight: 900, color: T.accent.primary, marginTop: 5, letterSpacing: 0 }}>
                      ${winnerReturn}
                    </div>
                    <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45, marginTop: 4 }}>
                      {runnerUpReturn ? `${runnerUpLabel || runnerUp?.name} earns $${runnerUpReturn}.` : "No backup card to compare."}
                    </div>
                  </div>
                ) : null}
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {spendPresets.map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    onClick={() => {
                      haptic.selection();
                      setSpendAmount(String(amount));
                    }}
                    style={{
                      minHeight: 34,
                      padding: "0 12px",
                      borderRadius: 999,
                      border: "none",
                      borderTop: `1px solid ${spendAmountValue === amount ? `${T.accent.primary}50` : T.border.subtle}`,
                      borderBottom: `1px solid ${spendAmountValue === amount ? `${T.accent.primary}50` : T.border.subtle}`,
                      background: "transparent",
                      color: spendAmountValue === amount ? T.accent.primary : T.text.secondary,
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    {formatCompactCurrency(amount)}
                  </button>
                ))}
              </div>
            </section>

              {/* Disclosures */}
              <div>
                {winner.utilization > 0 && runnerUp && winner.effectiveYield === runnerUp.effectiveYield && (
                  <div className="fade-in" style={{ padding: 10, borderRadius: T.radius.md, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, display: "flex", alignItems: "center", gap: 8, color: T.text.secondary, animationDelay: "0.28s" }}>
                    <Info size={13} color={T.text.dim} />
                    <span style={{ fontSize: 11, fontWeight: 800 }}>Lower balance impact broke the tie.</span>
                  </div>
                )}
                {winner.cpp !== 1.0 && (
                  <p className="fade-in" style={{ fontSize: 12, fontWeight: 500, color: T.text.secondary, display: "flex", alignItems: "center", gap: 6, margin: "16px 0 12px 12px", animationDelay: "0.3s" }}>
                     <Info size={14} color={T.text.dim} />
                     Value assumes <span style={{ color: T.text.primary, fontWeight: 700 }}>{winner.cpp}¢</span> per point ({formatRewardRate(winner.currentMultiplier, winner.currency)} current earn rate).
                  </p>
                )}
                <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                  {winner.blendedMsg && (
                    <div className="fade-in" style={{ padding: 12, borderRadius: 12, background: T.bg.surface, border: `1px solid ${T.status.amber}`, display: "flex", alignItems: "flex-start", gap: 10, animationDelay: "0.35s" }}>
                      <AlertCircle size={16} color={T.status.amber} style={{ marginTop: 2, flexShrink: 0 }} />
                      <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: T.status.amber }}>{winner.blendedMsg}</p>
                    </div>
                  )}
                  {winner.rewardOffer && (
                    <div className="fade-in" style={{ padding: 12, borderRadius: 12, background: `${T.status.green}12`, border: `1px solid ${T.status.green}24`, display: "flex", alignItems: "flex-start", gap: 10, animationDelay: "0.36s" }}>
                      <BadgePercent size={16} color={T.status.green} style={{ marginTop: 2, flexShrink: 0 }} />
                      <p style={{ margin: 0, fontSize: 12, fontWeight: 650, color: T.status.green }}>
                        Active offer included: {winner.rewardOffer.merchantName || formatRewardCategoryLabel(winner.rewardOffer.category)} adds {winner.rewardOfferYieldBoost}% value{winner.rewardOfferValue && winner.rewardOfferValue > 0 ? `, about ${formatCompactCurrency(winner.rewardOfferValue)}` : ""}.
                      </p>
                    </div>
                  )}
                  <div
                    className="fade-in"
                    style={{
                      padding: "12px 0",
                      borderRadius: 0,
                      background: "transparent",
                      borderTop: `1px solid ${T.border.subtle}`,
                      borderBottom: `1px solid ${T.border.subtle}`,
                      display: "grid",
                      gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto",
                      alignItems: "center",
                      gap: 10,
                      animationDelay: "0.37s",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={eyebrowStyle()}>
                        Rewards accuracy
                      </div>
                      <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.45, marginTop: 4 }}>
                        Catalog checked May 25, 2026. This result uses {formatRewardRate(winner.currentMultiplier, winner.currency)}
                        {winner.cpp !== 1.0 ? ` at ${winner.cpp.toFixed(1)}¢ per point` : ""}; report only if the issuer rate or merchant coding looks off.
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                        <Badge variant="outline" style={{ color: T.status.green, borderColor: `${T.status.green}34`, background: "transparent" }}>
                          Issuer rate checked
                        </Badge>
                        <Badge variant="outline" style={{ color: T.accent.primary, borderColor: `${T.accent.primary}32`, background: "transparent" }}>
                          {formatRewardCategoryLabel(winner.effectiveCategory || resolvedCategory)}
                        </Badge>
                        {winner.cpp !== 1.0 && (
                          <Badge variant="outline" style={{ color: T.text.secondary, borderColor: T.border.subtle, background: "transparent" }}>
                            {winner.cpp.toFixed(1)}¢/pt
                          </Badge>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={saveRewardRateReport}
                      style={{
                        minHeight: 36,
                        padding: "0 12px",
                        borderRadius: 999,
                        border: "none",
                        borderTop: `1px solid ${rateReportSavedAt ? `${T.status.green}42` : `${T.accent.primary}42`}`,
                        borderBottom: `1px solid ${rateReportSavedAt ? `${T.status.green}42` : `${T.accent.primary}42`}`,
                        background: "transparent",
                        color: rateReportSavedAt ? T.status.green : T.accent.primary,
                        fontSize: 11.5,
                        fontWeight: 900,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {rateReportSavedAt ? "Saved for review" : "Report rate"}
                    </button>
                  </div>
                  {winner.cap && !winner.isCappedOut && (
                    <div className="fade-in" style={{ padding: "11px 0", borderRadius: 0, background: "transparent", borderTop: `1px solid ${T.status.blue}28`, borderBottom: `1px solid ${T.status.blue}28`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", animationDelay: "0.4s" }}>
                      <div style={{ display: "flex", alignItems: "flex-start", gap: 9, minWidth: 0, flex: "1 1 180px" }}>
                        <Info size={16} color={T.status.blue} style={{ marginTop: 2, flexShrink: 0 }} />
                        <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: T.status.blue }}>Spending Cap: High multiplier limited to <InlineTooltip term={"Spending Cap"}>${winner.cap.toLocaleString()}</InlineTooltip> per cycle.</p>
                      </div>
                      <div style={{ minHeight: 30, display: "flex", alignItems: "center", gap: 6, padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.blue}2E`, background: T.bg.surface }}>
                        <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 850, textTransform: "uppercase", letterSpacing: "0.04em" }}>Used</span>
                        <span style={{ fontSize: 11, color: T.status.blue, fontWeight: 850 }}>$</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          pattern="[0-9]*[.]?[0-9]*"
                          placeholder="0"
                          value={usedCaps[winner.id] || ""}
                          onChange={(e) => handleUpdateUsedCap(winner.id, e)}
                          style={{
                            background: "transparent",
                            border: "none",
                            borderBottom: `1px solid ${T.status.blue}30`,
                            borderRadius: 0,
                            padding: 0,
                            width: 48,
                            minHeight: 22,
                            fontSize: 12,
                            color: T.text.primary,
                            fontWeight: 850,
                            boxShadow: "none",
                          }}
                        />
                        <span style={{ fontSize: 10.5, color: T.text.dim, fontWeight: 750 }}>/ ${winner.cap.toLocaleString()}</span>
                      </div>
                    </div>
                  )}
                  {winner.isFlexible && (
                    <div className="fade-in" style={{ padding: 12, borderRadius: 12, background: T.status.amberDim, border: `1px solid ${T.status.amber}24`, display: "flex", alignItems: "flex-start", gap: 10, animationDelay: "0.5s" }}>
                      <AlertCircle size={16} color={T.status.amber} style={{ marginTop: 2, flexShrink: 0 }} />
                      <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: T.status.amber }}>
                        Conditional bonus: this card can reach {formatRewardRate(winner.potentialMax || winner.currentMultiplier, winner.currency)}
                        ({parseFloat(((winner.potentialMax || winner.currentMultiplier) * winner.cpp).toFixed(2))}% value)
                        if {resolvedCategoryLabel.toLowerCase()} is your top spend category. Otherwise it falls back to {parseFloat((winner.baseMultiplier * winner.cpp).toFixed(2))}%.
                      </p>
                    </div>
                  )}
                  {winner.rotating && (
                    <div className="fade-in" style={{ padding: 12, borderRadius: 12, background: T.status.purpleDim, border: `1px solid ${T.status.purple}24`, display: "flex", alignItems: "flex-start", gap: 10, animationDelay: "0.5s" }}>
                      <RotateCw size={16} color={T.status.purple} style={{ marginTop: 2, flexShrink: 0 }} />
                      <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: T.status.purple }}>
                        Rotating bonus: this card offers {formatRewardRate(winner.rotating, winner.currency)} on quarterly bonus categories. Confirm that {resolvedCategoryLabel.toLowerCase()} qualifies this quarter.
                      </p>
                    </div>
                  )}
                  {winner.mobileWallet && (
                    <div className="fade-in" style={{ padding: 12, borderRadius: 12, background: T.status.blueDim, border: `1px solid ${T.status.blue}24`, display: "flex", alignItems: "flex-start", gap: 10, animationDelay: "0.5s" }}>
                      <Smartphone size={16} color={T.status.blue} style={{ marginTop: 2, flexShrink: 0 }} />
                      <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: T.status.blue }}>
                        Mobile wallet bonus: earns {formatRewardRate(winner.mobileWallet, winner.currency)} when you pay with Apple Pay, Google Pay, or Samsung Pay.
                      </p>
                    </div>
                  )}
                  {winner.notes && (
                    <div className="fade-in" style={{ padding: 12, borderRadius: 12, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, display: "flex", alignItems: "flex-start", gap: 10, animationDelay: "0.6s" }}>
                      <Info size={16} color={T.text.dim} style={{ marginTop: 2, flexShrink: 0 }} />
                      <p style={{ margin: 0, fontSize: 12, fontWeight: 500, color: T.text.secondary }}>{winner.notes}</p>
                    </div>
                  )}
                </div>

                {/* ── Full Earning Profile ── */}
                {(() => {
                  const allCats = ["dining", "groceries", "gas", "travel", "transit", "online_shopping", "streaming", "wholesale_clubs", "drugstores", "catch-all"];
                  const profile = allCats.map(cat => {
                    const info = getCardMultiplier(winner.name, cat, customValuations, {
                      card: winner,
                      usedCaps: { [String(winner.id)]: statementCycleSpend[String(winner.id)] || {} },
                    });
                    return { cat, label: formatRewardCategoryLabel(cat), multiplier: info.multiplier, currency: info.currency, yield: info.effectiveYield, active: cat === (winner.effectiveCategory || resolvedCategory) };
                  });
                  return (
                    <div className="fade-in" style={{ marginTop: 16, animationDelay: "0.5s", ...sectionOpenStyle(SECTION_TONES.neutral, { gap: 10, padding: "12px 0 0" }) }}>
                      <p style={{ ...eyebrowStyle(), marginBottom: 8, paddingLeft: 4 }}>Rewards by category</p>
                      <div style={{ display: "grid", gridTemplateColumns: earningsProfileColumns, gap: 4 }}>
                        {profile.map(p => (
                          <div key={p.cat} style={{
                            padding: "8px 4px", borderRadius: 0, textAlign: "center",
                            background: "transparent",
                            borderTop: `1px solid ${p.active ? `${T.accent.primary}56` : T.border.subtle}`,
                            borderBottom: `1px solid ${p.active ? `${T.accent.primary}56` : T.border.subtle}`,
                          }}>
                            <div style={{ fontSize: 14, fontWeight: 800, color: p.active ? T.accent.primary : T.text.primary }}>{formatRewardRateShort(p.multiplier, p.currency)}</div>
                            <div style={{ fontSize: 8, fontWeight: 700, color: p.active ? T.accent.primary : T.text.dim, textTransform: "uppercase", letterSpacing: "0.02em", marginTop: 2 }}>{p.label}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>

            {/* Runners Up Teaser (Free) */}
            {!proEnabled && recommendations.length > 1 && (
              <div data-best-card-runners-gate="true" style={{ marginTop: 8 }}>
                <Suspense fallback={null}>
                  <LazyProBanner
                    compact
                    onUpgrade={() => setShowPaywall(true)}
                    label="Other strong options"
                    sublabel="Pro shows every ranked card in your wallet for this exact purchase."
                  />
                </Suspense>
              </div>
            )}

            {/* Runners Up (Pro) */}
            {proEnabled && recommendations.length > 1 && (
              <div style={{ marginTop: 8 }}>
                <h3 style={{ ...eyebrowStyle(), marginBottom: 12, paddingLeft: 4 }}>Other strong options</h3>
                <section style={{ ...sectionOpenStyle(SECTION_TONES.neutral, { gap: 0, padding: "0" }) }}>
                  <div data-best-card-runners-list="true" style={{ display: "grid", gap: 0, borderTop: `1px solid ${T.border.subtle}` }}>
                  {runnersToShow.map((card, idx) => (
                    <div key={card.id + idx} className="fade-in" data-best-card-runner-row="true" style={{
                        display: "grid",
                        gridTemplateColumns: "30px 36px minmax(0, 1fr)",
                        alignItems: "center",
                        gap: 12,
                        padding: isNarrowPhone ? "14px 0" : "16px 0",
                        borderBottom: idx === runnersToShow.length - 1 ? "none" : `1px solid ${T.border.subtle}`,
                        animationDelay: `${idx * 0.05}s`
                      }}>
                      <div style={{ width: 28, height: 28, borderRadius: 14, background: "transparent", borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 850, color: T.text.secondary }}>
                        {idx + 2}
                      </div>
                      <BrandMark
                        identifier={card.issuer || card.institution || card.name}
                        kind="issuer"
                        size="sm"
                        fallback={card.institution || card.name}
                        imageFit="contain"
                        imageLoading="lazy"
                        imagePadding={0}
                        style={{
                          width: 34,
                          height: 34,
                          minWidth: 34,
                          minHeight: 34,
                          borderRadius: T.radius.sm,
                          border: "none",
                          background: "transparent",
                          boxShadow: "none",
                        }}
                      />
                      <div style={{ minWidth: 0 }}>
                           <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                             <p style={{ fontSize: 15, fontWeight: 850, color: T.text.primary, margin: 0, lineHeight: 1.15, letterSpacing: 0, minWidth: 0, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{card.name}</p>
                             <span style={{ flexShrink: 0, padding: "3px 7px", borderRadius: 999, background: card.signupBonusYield ? `${T.status.purple}16` : `${T.accent.emerald}12`, color: card.signupBonusYield ? T.status.purple : T.accent.emerald, border: `1px solid ${card.signupBonusYield ? `${T.status.purple}28` : `${T.accent.emerald}24`}`, fontSize: 12, fontWeight: 900, lineHeight: 1 }}>
                               {card.effectiveYield}%
                             </span>
                           </div>
                           <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 7 }}>
                             {card.currency !== "CASH" && card.cpp !== 1.0 && (
                               <Badge variant="gray" style={{ fontSize: 9, padding: "2px 6px" }}>{card.cpp}¢ / pt</Badge>
                             )}
                             <span style={{ fontSize: 11, fontWeight: 500, color: T.text.muted }}>{formatRewardRate(card.currentMultiplier, card.currency)} on {formatRewardCategoryLabel(card.effectiveCategory || resolvedCategory)}</span>
                             {card.issuerCategory && card.issuerCategory !== resolvedCategory && (
                               <Badge variant="amber" style={{ fontSize: 9, padding: "2px 6px" }}>Coded as {formatRewardCategoryLabel(card.issuerCategory)}</Badge>
                             )}
                             {card.blendedMsg && <Badge variant="amber" style={{ fontSize: 9, padding: "2px 6px" }}>Blended rate</Badge>}
                             {card.isFlexible && <Badge variant="amber" style={{ fontSize: 9, padding: "2px 6px" }}>Conditional</Badge>}
                             {card.rotating && <Badge variant="purple" style={{ fontSize: 9, padding: "2px 6px" }}>Rotating</Badge>}
                             {card.cap && <Badge variant="blue" style={{ fontSize: 9, padding: "2px 6px" }}>Cap ${Number(usedCaps[card.id] || 0).toLocaleString()} / ${card.cap.toLocaleString()}</Badge>}
                             {card.mobileWallet && <Badge variant="blue" style={{ fontSize: 9, padding: "2px 6px" }}>{formatRewardRateShort(card.mobileWallet, card.currency)} wallet</Badge>}
                             {card.signupBonusYield ? <Badge variant="purple" style={{ fontSize: 9, padding: "2px 6px" }}>+{card.signupBonusYield}% bonus</Badge> : null}
                           </div>
                      </div>
                      <div style={{ gridColumn: "2 / -1", display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", paddingLeft: isNarrowPhone ? 0 : 0, marginTop: isNarrowPhone ? -2 : -4 }}>
                        {winner && (
                          <span style={{ fontSize: 11, color: T.text.dim, fontWeight: 700 }}>
                            {winner.effectiveYield > card.effectiveYield ? `${(winner.effectiveYield - card.effectiveYield).toFixed(1)}% behind winner` : "Matches winner"}
                          </span>
                        )}
                        {dollarReturn(card.effectiveYield) && (
                          <span style={{ fontSize: 11, color: T.text.muted, fontWeight: 600 }}>
                            ${dollarReturn(card.effectiveYield)} back
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  </div>
                </section>
                {/* Show All Toggle */}
                {recommendations.length > 4 && (
                  <button type="button"
                    className="hover-btn fade-in"
                    onClick={() => { haptic.selection(); setShowAllRunners(!showAllRunners); }}
                    style={{
                      width: "100%", padding: 12, marginTop: 8, borderRadius: 12,
                      background: "transparent", border: `1px solid ${T.border.subtle}`,
                      color: T.text.secondary, fontSize: 13, fontWeight: 700,
                      display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                    }}
                  >
                    <ChevronDown size={14} style={{ transform: showAllRunners ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s ease" }} />
                    {showAllRunners ? "Show fewer" : `Show all ${recommendations.length - 1} options`}
                  </button>
                )}
              </div>
            )}

            {/* Start Over */}
            <div data-best-card-results-footer="true" className="fade-in" style={{ display: "flex", justifyContent: "center", marginTop: 8, animationDelay: "0.6s" }}>
              <button type="button"
                className="hover-btn"
                onClick={() => {
                  haptic.selection();
                  setQuery("");
                  setResolvedCategory(null);
                  setResolvedMerchant(null);
                  setSpendAmount("");
                  setShowAllRunners(false);
                  scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                }}
                style={{
                  minHeight: 44,
                  padding: "0 16px",
                  borderRadius: T.radius.md,
                  background: T.bg.surface,
                  border: `1px solid ${T.border.subtle}`,
                  color: T.text.primary,
                  fontSize: 13,
                  fontWeight: 850,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  cursor: "pointer",
                }}
              >
                <RefreshCw size={16} color={T.text.secondary} />
                Start New Search
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
