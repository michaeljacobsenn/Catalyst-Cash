/**
 * Catalyst Cash - Advanced Rewards Catalog (100/100 Implementation)
 *
 * An ultra-precise taxonomy of base multipliers, point valuations, and spending caps
 * for popular credit cards. Used by the Card Wizard AI to calculate the highest mathematical yield.
 *
 * Categories: dining, groceries, gas, travel, transit, online_shopping, home_improvement, wholesale_clubs, streaming, drugstores, utilities, shipping, catch-all
 */

import { inferMerchantIdentity } from "../../shared/merchantIdentity.js";
import { resolveKnownCardProductIdentity } from "./cardProductIdentity.js";
import { getBestRewardOfferBoost } from "./rewardOffers.js";
import { formatIssuerBoostAttribution, getActiveIssuerBoosts, resolveIssuerBoost } from "./issuerBoosts.js";
import { REWARDS_CATALOG_JULY_2026_ENTRIES } from "./rewardsCatalogJuly2026Entries.js";
import {
  REWARDS_EVIDENCE_RECEIPT,
  REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION,
} from "./rewardsEvidenceReceipt.js";

const UNKNOWN_CARD_REWARDS_NOTE = "Rewards unknown. Edit the exact card product for accurate Best Card rankings.";
const HIGH_CONFIDENCE_CAP_ASSUME_AVAILABLE = 100000;
export const REWARD_CARD_PREFERENCES_KEY = "reward-card-preferences";

const CARD_CATALOG_ALIASES = {
  "amazon prime rewards visa signature": "Prime Visa",
  "amazon prime visa": "Prime Visa",
  "chase amazon prime visa": "Prime Visa",
  "chase prime visa": "Prime Visa",
  "prime rewards visa signature": "Prime Visa",
  "amazon rewards visa signature": "Amazon Visa",
  "chase amazon visa": "Amazon Visa",
  "amazon business prime american express": "Amazon Business Prime Card",
  "amazon business prime amex": "Amazon Business Prime Card",
  "amazon business american express": "Amazon Business Card",
  "amazon business amex": "Amazon Business Card",
  "chase apple card": "Apple Card",
  // "Amex" is how users type these, but it never matches "American Express", and
  // the shorthand is usually under the 8-character floor the partial matcher
  // requires. Unmatched cards fall back to a 1x heuristic, so an Amex Gold holder
  // was being modeled at 1x on categories that actually earn 4x.
  "amex gold": "American Express Gold Credit Card",
  "amex gold card": "American Express Gold Credit Card",
  "american express gold": "American Express Gold Credit Card",
  "amex business gold": "American Express Business Gold Card",
  "amex platinum": "The Platinum Card from American Express",
  "amex platinum card": "The Platinum Card from American Express",
  "american express platinum": "The Platinum Card from American Express",
  "amex business platinum": "The Business Platinum Card from American Express",
  "amex green": "American Express Green Card",
  "amex blue cash preferred": "American Express Blue Cash Preferred Card",
  "amex blue cash everyday": "American Express Blue Cash Everyday Card",
  // Capital One catalog keys omit the issuer prefix, so "Capital One <product>"
  // matches nothing. Venture X and VentureOne are distinct products and are
  // mapped separately rather than collapsed into Venture.
  "capital one venture": "Venture Rewards",
  "capital one venture rewards": "Venture Rewards",
  "capital one venture x": "Venture X Rewards",
  "capital one ventureone": "VentureOne Rewards",
  // "Capital One Savor" is intentionally unresolved: the current no-fee Savor
  // and the grandfathered 4% Savor Cash Rewards have materially different terms.
  // A generic label cannot safely identify which product the user holds.
  "capital one savorone": "SavorOne Cash Rewards",
  "capital one quicksilver": "Quicksilver Cash Rewards",
  "capital one quicksilverone": "QuicksilverOne Cash Rewards",
  // Citi Premier was renamed Strata Premier; holders still type the old name.
  "citi premier": "Citi Strata Premier Card",
};
const AMBIGUOUS_PARTIAL_CATALOG_NAMES = new Set(["cash rewards", "platinum rewards", "rewards mastercard", "rewards visa", "travel rewards", "travel rewards plus"]);
const CARD_FAMILY_VARIANT_TOKENS = new Set(["business", "elite", "flex", "infinite", "plus", "preferred", "premium", "reserve", "secured", "student", "unlimited"]);

const BOFA_CUSTOMIZED_CASH_CATEGORIES = ["gas", "online_shopping", "dining", "travel", "drugstores", "home_improvement"];
const US_BANK_CASH_PLUS_CATEGORIES = ["utilities", "streaming", "transit", "drugstores", "gas", "groceries", "dining", "online_shopping"];
const DEFAULT_ROTATING_REWARD_CATEGORIES = ["dining", "groceries", "gas", "travel", "transit", "online_shopping", "home_improvement", "streaming", "wholesale_clubs", "drugstores"];
const DEFAULT_HIGHEST_SPEND_CATEGORIES = ["dining", "groceries", "gas", "travel", "transit", "online_shopping", "streaming", "drugstores", "home_improvement", "utilities", "shipping"];
const asList = (value) => Array.isArray(value) ? value : [value];
const travelBrandTypeBonus = (merchantBrands, merchantTypes, multiplier, extra = {}) => ({ categories: ["travel"], merchantBrands: asList(merchantBrands), merchantTypes: asList(merchantTypes), ...extra, multiplier });
const airlineBonus = (merchantBrands, multiplier) => travelBrandTypeBonus(merchantBrands, "airline", multiplier);
const directAirlineBonus = (merchantBrands, multiplier) => travelBrandTypeBonus(merchantBrands, "airline", multiplier, { directOnly: true });
const directHotelBonus = (merchantBrands, multiplier) => travelBrandTypeBonus(merchantBrands, "hotel", multiplier, { directOnly: true });
const travelTypeBonus = (merchantTypes, multiplier, extra = {}) => ({ categories: ["travel"], merchantTypes: asList(merchantTypes), ...extra, multiplier });
const directTravelTypeBonus = (merchantTypes, multiplier) => travelTypeBonus(merchantTypes, multiplier, { directOnly: true });
const travelBrandBonus = (merchantBrands, multiplier) => ({ categories: ["travel"], merchantBrands: asList(merchantBrands), multiplier });
const travelPortalBonus = (merchantTypes, portalPrograms, multiplier) => travelTypeBonus(merchantTypes, multiplier, { portalOnly: true, portalPrograms: asList(portalPrograms) });

// Point Valuations (Cents Per Point/Mile)
// Used to normalize 3x points vs 3% cash back.
// July 2026 practical-average defaults: these intentionally avoid high-end
// aspirational redemptions and remain user-overridable in Best Card.
export let VALUATIONS = {
  CHASE_UR: 1.5,
  AMEX_MR: 1.5,
  CAPITAL_ONE: 1.45,
  CITI_TYP: 1.5,
  BILT: 1.55,
  CASH: 1.0,
  ONEKEY_CASH: 1.0,
  // Airline & Hotel Currencies
  DELTA_SKYMILES: 1.1,
  UNITED_MILES: 1.3,
  AA_AADVANTAGE: 1.4,
  SOUTHWEST_RR: 1.3,
  HILTON_HONORS: 0.41,
  MARRIOTT_BONVOY: 0.77,
  HYATT_POINTS: 1.65,
  CHOICE_POINTS: 0.5,
  IHG_POINTS: 0.61,
  JETBLUE_POINTS: 1.3,
  ALASKA_MILES: 1.5,
  AEROPLAN: 1.4,
  AVIOS: 1.3,
  WYNDHAM: 0.67,
  AMTRAK_POINTS: 1.0,
  // Other Bank Currencies
  WELLS_FARGO: 1.4,
  DISCOVER: 1.0,
  BOFA_POINTS: 1.0,
  FLYING_BLUE: 1.2,
  EMIRATES_SKYWARDS: 1.1,
  MILES_AND_MORE: 1.2,
  AMTRAK_GUEST_REWARDS: 2.5,
};

const TPG_MONTHLY_VALUATIONS_SOURCE = "https://thepointsguy.com/loyalty-programs/monthly-valuations/";
const TPG_JULY_2026_BENCHMARKS = Object.freeze({
  CHASE_UR: 2.05,
  AMEX_MR: 2.0,
  CAPITAL_ONE: 1.85,
  CITI_TYP: 1.9,
  HILTON_HONORS: 0.4,
  MARRIOTT_BONVOY: 0.8,
  HYATT_POINTS: 1.6,
  FLYING_BLUE: 1.55,
  EMIRATES_SKYWARDS: 1.2,
});

export let VALUATIONS_METADATA = Object.fromEntries(
  Object.keys(VALUATIONS).map((currency) => [
    currency,
    {
      reviewedAt: "2026-05-25",
      source: null,
      evidenceStatus: "EVIDENCE_DEBT",
      methodology: "Catalyst Cash practical-average default awaiting a current approved benchmark.",
    },
  ])
);

for (const [currency, benchmarkCentsPerPoint] of Object.entries(TPG_JULY_2026_BENCHMARKS)) {
  VALUATIONS_METADATA[currency] = {
    reviewedAt: "2026-07-26",
    source: TPG_MONTHLY_VALUATIONS_SOURCE,
    benchmarkCentsPerPoint,
    benchmarkLabel: "TPG July 2026",
    methodology: "Catalyst Cash conservative practical-average default; the cited TPG value is stored as an aspirational redemption benchmark and is not copied into the default.",
  };
}

VALUATIONS_METADATA.MILES_AND_MORE = {
  reviewedAt: "2026-07-26",
  source: null,
  evidenceStatus: "EVIDENCE_DEBT",
  methodology: "Catalyst Cash practical-average default excluded from evidence-gated recommendations because the current TPG monthly valuation page does not publish a Miles & More value.",
};

VALUATIONS_METADATA.ONEKEY_CASH = {
  reviewedAt: "2026-07-26",
  source: "https://creditcards.wellsfargo.com/compare-one-key-credit-cards/",
  methodology: "OneKeyCash is modeled at its nominal eligible-booking value, not as cash; redemption is restricted to Expedia, Hotels.com, and Vrbo.",
};

VALUATIONS_METADATA.AMTRAK_GUEST_REWARDS = {
  reviewedAt: "2026-07-10",
  source: "https://www.thepointcalculator.com/us/amtrak-guest-rewards-points/amtrak-guest-points-value/",
};

VALUATIONS_METADATA.CHOICE_POINTS = {
  reviewedAt: "2026-07-13",
  source: "Catalyst Cash conservative practical-average default, discounted below published upper-bound valuations; official redemption structure: https://www.choicehotels.com/choice-privileges/redeem-points",
};

VALUATIONS_METADATA.AMTRAK_POINTS = {
  reviewedAt: "2026-07-13",
  source: "Catalyst Cash conservative practical-average default from Amtrak's published 2,500 points for a $25 gift card floor: https://www.amtrak.com/guestrewards/ways-to-redeem",
};

function matchesBonusRule(rule, category, merchantProfile) {
  if (!rule) return false;
  const categoryForRule =
    merchantProfile?.merchantBrand && merchantProfile?.rewardCategory
      ? merchantProfile.rewardCategory
      : category;
  if (Array.isArray(rule.categories) && rule.categories.length > 0 && !rule.categories.includes(categoryForRule)) {
    return false;
  }
  if (
    Array.isArray(rule.merchantBrands) &&
    rule.merchantBrands.length > 0 &&
    !rule.merchantBrands.includes(merchantProfile.merchantBrand)
  ) {
    return false;
  }
  if (
    Array.isArray(rule.merchantTypes) &&
    rule.merchantTypes.length > 0 &&
    !rule.merchantTypes.includes(merchantProfile.merchantType)
  ) {
    return false;
  }
  if (
    Array.isArray(rule.rewardCategories) &&
    rule.rewardCategories.length > 0 &&
    !rule.rewardCategories.includes(merchantProfile.rewardCategory)
  ) {
    return false;
  }
  if (
    Array.isArray(rule.mccs) &&
    rule.mccs.length > 0 &&
    !rule.mccs.includes(merchantProfile.merchantMcc)
  ) {
    return false;
  }
  if (rule.portalOnly && !merchantProfile.isTravelPortal) {
    return false;
  }
  if (
    Array.isArray(rule.portalPrograms) &&
    rule.portalPrograms.length > 0 &&
    !rule.portalPrograms.includes(merchantProfile.travelPortalBrand)
  ) {
    return false;
  }
  if (rule.directOnly && !merchantProfile.isDirectTravelMerchant) {
    return false;
  }
  return true;
}

const MERCHANT_DISPLAY_NAMES = {
  amazon: "Amazon",
  "amazon prime": "Amazon Prime",
  netflix: "Netflix",
  apple: "Apple",
  spotify: "Spotify",
  youtube: "YouTube",
  youtubepremium: "YouTube Premium",
  youtubetv: "YouTube TV",
};

function displayMerchantName(merchantProfile, fallbackCategory) {
  const brand = merchantProfile?.merchantBrand || "";
  if (MERCHANT_DISPLAY_NAMES[brand]) return MERCHANT_DISPLAY_NAMES[brand];
  const name = String(merchantProfile?.merchantName || "").trim();
  if (name && !/[*_]/.test(name) && name === name.toLowerCase()) {
    return name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  }
  if (name && !/[*_]/.test(name)) return name;
  return fallbackCategory || "this purchase";
}

function buildRewardReasoning(card, rewardInfo, category, spendAmount = 0) {
  const cardName = card?.name || card?.cardName || "This card";
  const rate = Number(rewardInfo?.effectiveYield ?? rewardInfo?.multiplier ?? 0);
  const categoryLabel = rewardInfo?.merchantDisplayName || category || "this purchase";
  const annualEstimate = spendAmount > 0 ? ` On a ${spendAmount.toLocaleString("en-US", { style: "currency", currency: "USD" })} purchase, that is about ${(spendAmount * rate / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} in rewards.` : "";
  const qualifier = rewardInfo?.rewardOffer
    ? " including an activated offer"
    : rewardInfo?.rotating
      ? " while the rotating category is active"
      : rewardInfo?.cap != null
        ? " subject to tracked category caps"
        : "";
  return `${cardName} earns about ${rate}% on ${categoryLabel}${qualifier}.${annualEstimate}`.trim();
}

function resolveCapDetails(cardRules, capKey) {
  const rawCap = cardRules?.caps?.[capKey];
  if (rawCap == null) {
    return { cap: null, capPeriod: null };
  }

  if (typeof rawCap === "object") {
    const amount = Number(rawCap.amount);
    return {
      cap: Number.isFinite(amount) ? amount : null,
      capPeriod: rawCap.period || cardRules?.capPeriods?.[capKey] || null,
    };
  }

  const amount = Number(rawCap);
  return {
    cap: Number.isFinite(amount) ? amount : null,
    capPeriod: cardRules?.capPeriods?.[capKey] || null,
  };
}

function readTrackedCapAmount(usedCaps, cardId, keys) {
  const tryValue = (value) => {
    if (value == null || value === "") return null;
    const parsed = parseFloat(String(value));
    return Number.isFinite(parsed) ? parsed : null;
  };

  const directCardValue = tryValue(usedCaps?.[cardId]);
  if (directCardValue != null) return { used: directCardValue, hasTrackedCap: true };

  const nested = usedCaps?.[cardId];
  if (nested && typeof nested === "object") {
    for (const key of keys) {
      const nestedValue = tryValue(nested[key]);
      if (nestedValue != null) return { used: nestedValue, hasTrackedCap: true };
    }
  }

  for (const key of keys) {
    const topLevelValue = tryValue(usedCaps?.[key]);
    if (topLevelValue != null) return { used: topLevelValue, hasTrackedCap: true };
  }

  return { used: 0, hasTrackedCap: false };
}

function normalizeRewardCategory(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const aliases = {
    online: "online_shopping",
    shopping: "online_shopping",
    online_shopping_purchases: "online_shopping",
    drug_stores: "drugstores",
    pharmacy: "drugstores",
    pharmacies: "drugstores",
    home_improvement_furnishings: "home_improvement",
    subscription: "catch-all",
    subscriptions: "catch-all",
  };
  return aliases[normalized] || normalized;
}

function resolveRewardCategoryForMerchant(category, merchantProfile = {}) {
  const merchantCategory = normalizeRewardCategory(merchantProfile?.rewardCategory);
  if (merchantCategory) return merchantCategory;
  return normalizeRewardCategory(category || "catch-all") || "catch-all";
}

function normalizeDateKey(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
}

function wasCardOwnedOn(card, transactionDate) {
  const transactionKey = normalizeDateKey(transactionDate);
  const ownedSinceKey = normalizeDateKey(card?.ownedSince);
  if (!transactionKey || !ownedSinceKey) return true;
  return ownedSinceKey <= transactionKey;
}

function safeReadJsonStorage(key) {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function addCategoryValue(target, value) {
  if (Array.isArray(value)) {
    value.forEach((entry) => addCategoryValue(target, entry));
    return;
  }
  if (value && typeof value === "object") {
    for (const key of ["categories", "selectedCategories", "choiceCategories", "bonusCategories", "activeCategories", "activeRotatingCategories", "rotatingCategories"]) {
      addCategoryValue(target, value[key]);
    }
    if (typeof value.category === "string") addCategoryValue(target, value.category);
    return;
  }
  const normalized = normalizeRewardCategory(value);
  if (normalized) target.add(normalized);
}

function collectCategories(...values) {
  const categories = new Set();
  values.forEach((value) => addCategoryValue(categories, value));
  return categories;
}

function getRewardCardPreference(card, catalogKey, options = {}) {
  const preferences = options?.rewardCardPreferences || safeReadJsonStorage(REWARD_CARD_PREFERENCES_KEY) || {};
  if (!preferences || typeof preferences !== "object") return null;

  if (Array.isArray(preferences)) {
    const cardId = String(card?.id || "").trim();
    const names = new Set([
      normalizeCatalogCardName(catalogKey),
      normalizeCatalogCardName(card?.name),
      normalizeCatalogCardName(card?.nickname),
    ].filter(Boolean));
    return preferences.find((entry) => {
      if (!entry || typeof entry !== "object") return false;
      if (cardId && String(entry.cardId || entry.id || "").trim() === cardId) return true;
      const entryName = normalizeCatalogCardName(entry.cardName || entry.name || entry.catalogKey);
      return entryName && names.has(entryName);
    }) || null;
  }

  const keys = [
    card?.id,
    catalogKey,
    card?.name,
    card?.nickname,
    normalizeCatalogCardName(catalogKey),
    normalizeCatalogCardName(card?.name),
    normalizeCatalogCardName(card?.nickname),
  ]
    .map((key) => String(key || "").trim())
    .filter(Boolean);

  for (const key of keys) {
    if (preferences[key] != null) return preferences[key];
  }
  return null;
}

function getSelectedBonusCategories(card, catalogKey, options = {}) {
  const preference = getRewardCardPreference(card, catalogKey, options);
  return collectCategories(
    card?.selectedBonusCategories,
    card?.choiceBonusCategories,
    card?.bonusCategories,
    card?.rewardCategories,
    preference?.selectedBonusCategories,
    preference?.choiceBonusCategories,
    preference?.selectedCategories,
    preference?.bonusCategories,
    preference?.categories
  );
}

function getRotatingEntry(source, card, catalogKey) {
  if (!source || typeof source !== "object") return null;
  const keys = [
    card?.id,
    catalogKey,
    card?.name,
    card?.nickname,
    normalizeCatalogCardName(catalogKey),
    normalizeCatalogCardName(card?.name),
  ]
    .map((key) => String(key || "").trim())
    .filter(Boolean);
  for (const key of keys) {
    if (source[key] != null) return source[key];
  }
  return null;
}

function normalizeRotatingCategories(entry) {
  if (!entry) return new Set();
  if (Array.isArray(entry)) return collectCategories(entry);
  if (typeof entry === "object") {
    if (entry.activated === false || entry.active === false || entry.selected === false) return new Set();
    return collectCategories(entry);
  }
  return collectCategories(entry);
}

export function getCurrentRewardQuarter(referenceDate = new Date()) {
  const date = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const year = date.getUTCFullYear();
  const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
  return `${year}-Q${quarter}`;
}

export function getNextRewardQuarter(referenceDate = new Date()) {
  const date = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const year = date.getUTCFullYear();
  const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
  const nextQuarter = quarter === 4 ? 1 : quarter + 1;
  const nextYear = quarter === 4 ? year + 1 : year;
  return `${nextYear}-Q${nextQuarter}`;
}

function getCurrentRotatingCalendarEntry(catalogKey, referenceDate = new Date()) {
  const cardRules = catalogKey ? resolveCatalogRulesByKey(catalogKey) : null;
  const quarter = getCurrentRewardQuarter(referenceDate);
  const entry = cardRules?.rotatingCalendar?.[quarter] || null;
  return entry && typeof entry === "object" ? entry : null;
}

function getCurrentRotatingCalendarCategorySet(catalogKey, referenceDate = new Date()) {
  const entry = getCurrentRotatingCalendarEntry(catalogKey, referenceDate);
  return collectCategories(entry?.categories);
}

export function getRotatingCalendarEntry(cardNameOrKey, referenceDate = new Date()) {
  const catalogKey = resolveCatalogCardKey(cardNameOrKey);
  return catalogKey ? getCurrentRotatingCalendarEntry(catalogKey, referenceDate) : null;
}

export function getRotatingCalendarCategories(cardNameOrKey, referenceDate = new Date()) {
  const catalogKey = resolveCatalogCardKey(cardNameOrKey);
  return catalogKey ? Array.from(getCurrentRotatingCalendarCategorySet(catalogKey, referenceDate)) : [];
}

function getActiveRotatingCategories(card, catalogKey, options = {}) {
  const preference = getRewardCardPreference(card, catalogKey, options);
  if (preference?.rotatingActivated === false || preference?.rotatingActive === false) return new Set();

  const referenceDate = options?.referenceDate || new Date();
  const calendarCategories = getCurrentRotatingCalendarCategorySet(catalogKey, referenceDate);
  const categories = collectCategories(
    card?.activeRotatingCategories,
    card?.rotatingCategories,
    preference?.activeRotatingCategories,
    preference?.rotatingCategories
  );
  const otaSource = options?.rotatingCategories || safeReadJsonStorage("ota_rotating_categories");
  const otaEntry = getRotatingEntry(otaSource, card, catalogKey);
  normalizeRotatingCategories(otaEntry).forEach((category) => categories.add(category));
  if (calendarCategories.size > 0) {
    return new Set(Array.from(categories).filter((category) => calendarCategories.has(category)));
  }
  return categories;
}

function getCardCapUsageMap(usedCaps, card) {
  const cardId = String(card?.id || "").trim();
  const candidates = [
    cardId ? usedCaps?.[cardId] : null,
    card?.name ? usedCaps?.[card.name] : null,
    card?.nickname ? usedCaps?.[card.nickname] : null,
  ];
  const usage = candidates.find((value) => value && typeof value === "object" && !Array.isArray(value));
  return usage || null;
}

function getActiveHighestSpendCategories(card, options = {}) {
  const explicit = collectCategories(
    card?.activeHighestSpendCategories,
    card?.highestSpendCategories,
    options?.activeHighestSpendCategories
  );
  const preference = getRewardCardPreference(card, null, options);
  collectCategories(preference?.activeHighestSpendCategories, preference?.highestSpendCategories).forEach((category) => explicit.add(category));
  if (explicit.size > 0) return explicit;

  const usage = getCardCapUsageMap(options?.usedCaps || {}, card);
  if (!usage) return new Set();

  let maxSpend = 0;
  const entries = [];
  for (const [key, value] of Object.entries(usage)) {
    const category = normalizeRewardCategory(key);
    const amount = Number(value);
    if (!category || !Number.isFinite(amount) || amount <= 0) continue;
    entries.push([category, amount]);
    if (amount > maxSpend) maxSpend = amount;
  }
  return new Set(entries.filter(([, amount]) => amount === maxSpend).map(([category]) => category));
}

function categoriesFromSet(set, fallback = []) {
  const values = Array.from(set || []).filter(Boolean);
  return values.length > 0 ? values : fallback;
}

function getChoiceBonusSelectionLimit(catalogKey) {
  const raw = String(catalogKey || "").toLowerCase();
  const normalized = normalizeCatalogCardName(catalogKey);
  if (raw.includes("cash+") || normalized.includes("cash plus") || normalized.includes("max cash preferred")) return 2;
  if (normalized.includes("customized cash") || normalized.includes("business advantage customized cash")) return 1;
  return null;
}

function getRotatingCategoryChoices(card, catalogKey, options = {}) {
  const referenceDate = options?.referenceDate || new Date();
  const calendarCategories = getCurrentRotatingCalendarCategorySet(catalogKey, referenceDate);
  if (calendarCategories.size > 0) {
    return categoriesFromSet(calendarCategories);
  }
  const calendarEntry = getCurrentRotatingCalendarEntry(catalogKey, referenceDate);
  if (calendarEntry?.status === "tba") {
    return [];
  }
  const otaSource = options?.rotatingCategories || safeReadJsonStorage("ota_rotating_categories");
  const otaEntry = getRotatingEntry(otaSource, card, catalogKey);
  const otaCategories = collectCategories(otaEntry);
  return categoriesFromSet(otaCategories, DEFAULT_ROTATING_REWARD_CATEGORIES);
}

export function getRewardCategoryPreferenceConfig(cardName, options = {}) {
  const catalogKey = resolveCatalogCardKey(cardName);
  if (!catalogKey) return null;
  const cardRules = resolveCatalogRulesByKey(catalogKey);
  if (!cardRules || typeof cardRules !== "object") return null;

  const groups = [];
  const card = options?.card || { name: cardName };

  if (cardRules.rotating) {
    const referenceDate = options?.referenceDate || new Date();
    const calendarEntry = getCurrentRotatingCalendarEntry(catalogKey, referenceDate);
    const calendarCategories = collectCategories(calendarEntry?.categories);
    const metadata = getRewardsCatalogMetadata(referenceDate, { cards: [card] });
    const categories = getRotatingCategoryChoices(card, catalogKey, options);
    const fallbackCategories = categories.length > 0 ? categories : DEFAULT_ROTATING_REWARD_CATEGORIES;
    const requiresManualEntry =
      categories.length === 0 ||
      metadata.status === "stale" ||
      metadata.status === "expired" ||
      metadata.status === "offline";
    groups.push({
      key: "activeRotatingCategories",
      type: "rotating",
      title: "Activated rotating categories",
      description: requiresManualEntry
        ? "Catalyst cannot confirm this quarter's issuer calendar. Enter the categories you activated with the issuer."
        : "Catalyst keeps the current category list updated when available. Select only categories you activated with the issuer.",
      categories,
      fallbackCategories,
      maxSelections: null,
      catalogQuarter: getCurrentRewardQuarter(referenceDate),
      catalogStatus: metadata.status,
      calendarStatus: calendarEntry?.status || (calendarCategories.size > 0 ? "verified" : "missing"),
      requiresManualEntry,
    });
  }

  if (Array.isArray(cardRules.choiceBonuses) && cardRules.choiceBonuses.length > 0) {
    const categorySet = new Set();
    for (const rule of cardRules.choiceBonuses) {
      collectCategories(rule.categories).forEach((category) => categorySet.add(category));
    }
    groups.push({
      key: "selectedBonusCategories",
      type: "choice",
      title: "Selected bonus categories",
      description: "Plaid can link the card, but it cannot tell Catalyst which custom category you picked.",
      categories: categoriesFromSet(categorySet),
      maxSelections: getChoiceBonusSelectionLimit(catalogKey),
    });
  }

  if (cardRules["highest-spend"]) {
    const eligibleHighestSpendCategories = collectCategories(cardRules.highestSpendCategories);
    groups.push({
      key: "activeHighestSpendCategories",
      type: "highest-spend",
      title: "Current top-spend categories",
      description: "Choose the categories currently earning the top-spend rate so Best Card does not overstate rewards.",
      categories: categoriesFromSet(eligibleHighestSpendCategories, DEFAULT_HIGHEST_SPEND_CATEGORIES),
      maxSelections:
        catalogKey === "World of Hyatt Business"
          ? 3
          : catalogKey === "American Express Business Gold Card"
            ? 2
            : 1,
    });
  }

  return groups.length > 0 ? { cardName: catalogKey, groups } : null;
}

export let REWARDS_CATALOG = {

  // ════════════════════════════════════════════════════════════
  // CHASE
  // ════════════════════════════════════════════════════════════
  "Chase Sapphire Reserve": {
    currency: "CHASE_UR",
    dining: 3, travel: 4, "catch-all": 1,
    bonusRules: [
      travelPortalBonus(["hotel", "rental_car", "airline"], "chase_travel", 8),
    ],
    notes: "4x on flights and hotels booked directly with the airline or hotel. 3x dining worldwide. 8x on all Chase Travel purchases. Everything else 1x.",
    lastReviewed: "2026-05-26"
  },
  "Chase Sapphire Preferred": {
    currency: "CHASE_UR",
    dining: 3, travel: 2, gas: 3, streaming: 3, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 5 },
      { categories: ["groceries"], merchantBrands: ["instacart"], multiplier: 3 },
      travelBrandBonus(["airbnb", "vrbo"], 3),
    ],
    source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
    lastReviewed: "2026-07-18",
    notes: "5x on travel booked through Chase Travel. 3x dining, gas and EV charging, top streaming services, eligible online grocery purchases, and vacation homes at supported brands including Airbnb and Vrbo. 2x other travel. 1x otherwise."
  },
  "Chase Freedom Unlimited": {
    currency: "CHASE_UR",
    dining: 3, drugstores: 3, "catch-all": 1.5,
    bonusRules: [
      { categories: ["travel"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 5 },
    ],
    notes: "5x on travel booked through Chase Travel. 1.5x elsewhere."
  },
  "Chase Freedom Flex": {
    currency: "CHASE_UR",
    dining: 3, drugstores: 3, "catch-all": 1,
    rotating: 5,
    caps: { rotating: 1500 },
    capPeriods: { rotating: "quarter" },
    bonusRules: [
      { categories: ["travel"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 5 },
    ],
    rotatingCalendar: {
      "2026-Q1": {
        categories: ["dining"],
        source: "https://media.chase.com/news/chase-freedom-2026-q1-categories",
        verifiedAt: "2025-12-15",
        notes: "Dining is modeled directly. American Heart Association donations and Norwegian Cruise Line purchases are issuer-specific and not broad reward categories.",
      },
      "2026-Q2": {
        categories: ["online_shopping", "groceries"],
        source: "https://media.chase.com/news/chase-freedom-2026-q2-categories",
        verifiedAt: "2026-03-16",
        notes: "Models Amazon as online shopping and Whole Foods as groceries. Chase Travel already has a portal-specific 5x rule; Feeding America is not a broad category.",
      },
      "2026-Q3": {
        categories: ["gas", "transit", "entertainment"],
        source: "https://media.chase.com/news/chase-freedom-2026-q3-categories",
        verifiedAt: "2026-07-02",
        notes: "Models gas stations and EV charging as gas, public transit directly, and select live entertainment directly. United Way donations are issuer-specific and not a broad reward category.",
      },
      "2026-Q4": { categories: [], status: "tba" },
    },
    lastReviewed: "2026-07-02",
    notes: "5% rotating quarterly categories (up to $1,500/quarter, activation required). 3x dining/drugstores. Chase Travel portal bookings earn 5x."
  },
  "Chase Freedom Rise": {
    currency: "CHASE_UR",
    "catch-all": 1.5
  },
  "Slate": {
    currency: "CASH", "catch-all": 0,
    aliases: ["Chase Slate"],
    notes: "0% intro APR card. No rewards program."
  },
  "Chase Slate Edge": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.chase.com/personal/credit-cards/slate/slate-edge",
    lastReviewed: "2026-07-10",
    notes: "Current credit-building and balance-transfer product. Chase does not publish a base rewards program, so rewards are modeled at 0%."
  },
  "Chase Freedom": {
    currency: "CASH", "catch-all": 1, rotating: 5,
    caps: { rotating: 1500 }, capPeriods: { rotating: "quarter" },
    availability: "grandfathered",
    rotatingCalendar: {
      "2026-Q1": { categories: ["dining"], source: "https://media.chase.com/news/chase-freedom-2026-q1-categories", verifiedAt: "2025-12-15" },
      "2026-Q2": { categories: ["online_shopping", "groceries"], source: "https://media.chase.com/news/chase-freedom-2026-q2-categories", verifiedAt: "2026-03-16" },
      "2026-Q3": { categories: ["gas", "transit", "entertainment"], source: "https://media.chase.com/news/chase-freedom-2026-q3-categories", verifiedAt: "2026-07-10" },
      "2026-Q4": { categories: [], status: "tba" },
    },
    source: "https://media.chase.com/news/chase-freedom-2026-q3-categories",
    lastReviewed: "2026-07-10",
    notes: "Closed to new applicants; modeled for existing holders. Earns 5% on activated rotating categories on up to $1,500 in combined purchases each quarter and 1% otherwise. No welcome offer."
  },
  "Prime Visa": {
    source: "https://creditcards.chase.com/cash-back-credit-cards/amazon-prime-rewards",
    lastReviewed: "2026-07-27",
    currency: "CASH",
    dining: 2, gas: 2, transit: 2, "catch-all": 1,
    bonusRules: [
      { merchantBrands: ["amazon", "wholefoods"], multiplier: 5 },
      { categories: ["travel"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 5 },
    ],
    notes: "5% at Amazon.com, Amazon Fresh, Whole Foods Market, and Chase Travel with eligible Prime. 2% gas, restaurants, and local transit/commuting."
  },
  "Amazon Visa": {
    currency: "CASH",
    dining: 2, gas: 2, transit: 2, "catch-all": 1,
    bonusRules: [
      { merchantBrands: ["amazon", "wholefoods"], multiplier: 3 },
      { categories: ["travel"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 3 },
    ],
    notes: "3% at Amazon.com, Amazon Fresh, Whole Foods Market, and Chase Travel. 2% gas, restaurants, and local transit/commuting."
  },
  "DoorDash Rewards Mastercard": {
    currency: "CASH",
    dining: 3, groceries: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["dining"], merchantBrands: ["doordash"], multiplier: 4 },
    ],
    notes: "4% on DoorDash and Caviar orders. 3% on non-DoorDash dining. 2% groceries."
  },
  "Instacart Mastercard": {
    currency: "CASH",
    groceries: 2, "catch-all": 2,
    bonusRules: [
      { categories: ["groceries"], merchantBrands: ["instacart"], multiplier: 5 },
    ],
    notes: "5% on Instacart purchases. 2% everywhere else."
  },
  // Southwest
  "Southwest Rapid Rewards Plus": {
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/plus",
    lastReviewed: "2026-07-27",
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      airlineBonus("southwest", 2),
    ],
    notes: "2x on Southwest and Rapid Rewards hotel/car partners."
  },
  "Southwest Rapid Rewards Priority": {
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/priority",
    lastReviewed: "2026-07-27",
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      airlineBonus("southwest", 2),
    ]
  },
  "Southwest Rapid Rewards Premier": {
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/premier",
    lastReviewed: "2026-07-27",
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      airlineBonus("southwest", 2),
    ]
  },
  // United
  "United Explorer": {
    currency: "UNITED_MILES", dining: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("united", 2),
      directTravelTypeBonus("hotel", 2),
    ],
    notes: "2x on United, dining, and hotel stays booked directly."
  },
  "United Quest": {
    currency: "UNITED_MILES", dining: 3, "catch-all": 1,
    bonusRules: [
      airlineBonus("united", 3),
      directTravelTypeBonus("hotel", 2),
    ]
  },
  "United Gateway": {
    currency: "UNITED_MILES", dining: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("united", 2),
      directTravelTypeBonus("hotel", 2),
    ]
  },
  "United Club Infinite": {
    currency: "UNITED_MILES", dining: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("united", 4),
      directTravelTypeBonus("hotel", 2),
    ]
  },
  // Marriott (Chase)
  "Marriott Bonvoy Boundless": {
    currency: "MARRIOTT_BONVOY",
    groceries: 3, gas: 3, dining: 3, "catch-all": 2,
    bonusRules: [
      directHotelBonus("marriott", 6),
    ],
    notes: "6x at Marriott properties. 3x groceries/gas/dining. 2x all else."
  },
  "Marriott Bonvoy Bountiful": {
    currency: "MARRIOTT_BONVOY",
    dining: 3, gas: 3, groceries: 3, "catch-all": 2,
    bonusRules: [
      directHotelBonus("marriott", 6),
    ]
  },
  "Marriott Bonvoy Bold": {
    currency: "MARRIOTT_BONVOY", "catch-all": 1,
    bonusRules: [
      directHotelBonus("marriott", 3),
    ]
  },
  "Chase Marriott premium co-brand family": {
    abstract: true,
    currency: "MARRIOTT_BONVOY",
    dining: 3,
    "catch-all": 2,
    bonusRules: [
      directHotelBonus("marriott", 6),
      directAirlineBonus([], 3),
      travelTypeBonus("rental_car", 3),
    ],
  },
  // Source: https://marriott.chase.com/ritz-carlton
  // The $450 fee and earning structure are for existing cardmembers; new applications are unavailable.
  "The Ritz-Carlton Credit Card": {
    variantOf: "Chase Marriott premium co-brand family",
    aliases: ["Ritz-Carlton Rewards Credit Card", "J.P. Morgan Ritz-Carlton Credit Card", "Ritz Carlton Credit Card"],
    annualFee: 450,
    availability: "grandfathered",
  },
  // IHG
  "IHG One Rewards Premier": {
    currency: "IHG_POINTS",
    travel: 5, dining: 5, gas: 5, "catch-all": 3,
    bonusRules: [
      directHotelBonus("ihg", 10),
    ]
  },
  "IHG One Rewards Traveler": {
    currency: "IHG_POINTS", dining: 3, gas: 3, utilities: 3, streaming: 3, "catch-all": 2,
    bonusRules: [
      directHotelBonus("ihg", 5),
    ]
  },
  // Hyatt
  "World of Hyatt": {
    currency: "HYATT_POINTS",
    dining: 2, transit: 2, "catch-all": 1,
    bonusRules: [
      directHotelBonus("hyatt", 4),
    ],
    notes: "4x at Hyatt. 2x dining/transit/gym. 1x all else."
  },
  // Other Chase co-brands
  "Aeroplan": {
    currency: "AEROPLAN", dining: 3, groceries: 3, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("air_canada", 3),
    ],
    source: "https://creditcards.chase.com/aeroplan/",
    lastReviewed: "2026-07-22",
  },
  "British Airways Visa Signature": {
    currency: "AVIOS", "catch-all": 1,
    bonusRules: [
      directAirlineBonus(["british_airways", "aer_lingus", "iberia", "level"], 3),
      directTravelTypeBonus("hotel", 2),
    ]
  },
  "Aer Lingus Visa Signature": {
    currency: "AVIOS", "catch-all": 1,
    bonusRules: [
      directAirlineBonus(["aer_lingus", "british_airways", "iberia", "level"], 3),
      directTravelTypeBonus("hotel", 2),
    ],
    source: "https://creditcards.chase.com/avios/aerlingus",
    lastReviewed: "2026-07-22",
  },
  "Iberia Visa Signature": {
    currency: "AVIOS", "catch-all": 1,
    bonusRules: [
      directAirlineBonus(["iberia", "british_airways", "aer_lingus", "level"], 3),
      directTravelTypeBonus("hotel", 2),
    ]
  },
  "Disney Inspire Visa": {
    currency: "CASH", travel: 2, dining: 2, groceries: 2, "catch-all": 1,
    notes: "2% on Disney, dining, groceries. 1% all else."
  },
  "Disney Premier Visa": {
    currency: "CASH", travel: 2, dining: 2, groceries: 2, "catch-all": 1
  },
  "Disney Visa": {
    currency: "CASH", "catch-all": 1
  },
  // Chase Business
  "Sapphire Reserve for Business": {
    currency: "CHASE_UR", dining: 3, travel: 3, "catch-all": 1
  },
  "Ink Business Preferred": {
    source: "https://creditcards.chase.com/small-business-credit-cards/ink-business-preferred",
    lastReviewed: "2026-07-27",
    currency: "CHASE_UR", travel: 3, "catch-all": 1,
    notes: "3x on travel, shipping, internet/cable/phone, social media advertising (first $150k/yr combined)."
  },
  "Ink Business Unlimited": {
    currency: "CHASE_UR", "catch-all": 1.5
  },
  "Ink Business Cash": {
    currency: "CHASE_UR",
    gas: 2, dining: 2, "catch-all": 1,
    notes: "5x on office supply stores, internet/cable/phone services (first $25k/yr combined). 2x gas/dining."
  },
  "Ink Business Premier": {
    currency: "CASH", travel: 2, "catch-all": 2,
    notes: "2.5% on purchases $5k+. 2% on all other purchases."
  },
  "Southwest Rapid Rewards Performance Business": {
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      airlineBonus("southwest", 3),
    ]
  },
  "Southwest Rapid Rewards Premier Business": {
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      airlineBonus("southwest", 2),
    ]
  },
  "United Business": {
    currency: "UNITED_MILES", dining: 2, gas: 2, transit: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("united", 2),
      directTravelTypeBonus("hotel", 2),
    ]
  },
  "United Club Business": {
    currency: "UNITED_MILES", "catch-all": 1,
    bonusRules: [
      airlineBonus("united", 2),
      directTravelTypeBonus("hotel", 2),
    ]
  },
  "IHG One Rewards Premier Business": {
    currency: "IHG_POINTS", travel: 5, dining: 5, gas: 5, "catch-all": 3,
    bonusRules: [
      directHotelBonus("ihg", 10),
    ]
  },
  "World of Hyatt Business": {
    currency: "HYATT_POINTS", "catch-all": 1,
    "highest-spend": 2,
    highestSpendCategories: ["dining", "shipping", "transit", "gas"],
    bonusRules: [
      directHotelBonus("hyatt", 4),
    ],
    source: "https://creditcards.chase.com/business-credit-cards/world-of-hyatt/hyatt-business-card",
    lastReviewed: "2026-07-26",
    notes: "4x at Hyatt and 2x in the cardholder's top three eligible categories each quarter. Chase's full list is dining, shipping, direct airline purchases, local transit and commuting, social-media and search-engine advertising, car rentals, gas, and internet/cable/phone services; fitness clubs and gym memberships separately earn 2x. Catalyst safely automates only dining, shipping, transit, and gas. Direct-airline, rental-car, advertising, telecom, and fitness distinctions remain at 1x because the current category schema cannot isolate them without overstating rewards.",
  },

  // ════════════════════════════════════════════════════════════
  // AMERICAN EXPRESS
  // ════════════════════════════════════════════════════════════
  "American Express Gold Credit Card": {
    currency: "AMEX_MR",
    dining: 4, groceries: 4, "catch-all": 1,
    annualFee: 325,
    caps: { groceries: 25000, dining: 50000 },
    capPeriods: { groceries: "year", dining: "year" },
    bonusRules: [
      travelTypeBonus("airline", 3),
      travelPortalBonus("airline", "amex_travel", 3),
    ],
    notes: "4x dining (up to $50k/yr) and 4x U.S. supermarkets (up to $25k/yr). 3x flights booked directly with airlines or via Amex Travel.",
    source: "https://www.americanexpress.com/us/credit-cards/card/gold-card/",
    lastReviewed: "2026-07-22",
  },
  "The Platinum Card from American Express": {
    currency: "AMEX_MR",
    "catch-all": 1,
    annualFee: 895,
    bonusRules: [
      travelTypeBonus("airline", 5),
      travelPortalBonus("hotel", "amex_travel", 5),
    ],
    notes: "5x on flights booked directly with airlines or via Amex Travel, plus prepaid hotels booked through Amex Travel.",
    source: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
    lastReviewed: "2026-07-22",
  },
  // Source: https://www.schwab.com/credit-cards/platinum-card
  // Invest with Rewards deposits 1.1 cents per Membership Rewards point; current annual fee is $895.
  "American Express Platinum Card for Schwab": {
    variantOf: "The Platinum Card from American Express",
    aliases: ["Schwab Platinum Card", "Charles Schwab Platinum Card", "American Express Platinum Card from Schwab"],
    annualFee: 895,
    pointValuation: 1.1,
  },
  // Source: https://apply.americanexpress.com/amex-morgan-stanley-credit-cards/
  // Eligible deposits redeem 50,000 Membership Rewards points for $500; current annual fee is $895.
  "Morgan Stanley Platinum Card from American Express": {
    variantOf: "The Platinum Card from American Express",
    aliases: ["Morgan Stanley Platinum Card", "Platinum Card from American Express Exclusively for Morgan Stanley"],
    annualFee: 895,
    pointValuation: 1,
  },
  "American Express Green Card": {
    currency: "AMEX_MR",
    travel: 3, transit: 3, "catch-all": 1
  },
  "American Express Blue Cash Preferred Card": {
    currency: "CASH",
    groceries: 6, streaming: 6, transit: 3, gas: 3, "catch-all": 1,
    annualFee: 95,
    caps: { groceries: 6000 },
    capPeriods: { groceries: "year" },
    source: "https://www.americanexpress.com/us/credit-cards/card/blue-cash-preferred/",
    lastReviewed: "2026-07-22",
  },
  "American Express Blue Cash Everyday Card": {
    currency: "CASH",
    groceries: 3, online_shopping: 3, gas: 3, "catch-all": 1,
    annualFee: 0,
    caps: { groceries: 6000, online_shopping: 6000, gas: 6000 },
    capPeriods: { groceries: "year", online_shopping: "year", gas: "year" },
    source: "https://www.americanexpress.com/us/credit-cards/card/blue-cash-everyday/",
    lastReviewed: "2026-07-22",
  },
  "Cash Magnet Card": {
    currency: "CASH", "catch-all": 1.5
  },
  // Delta SkyMiles
  "Delta SkyMiles Reserve American Express Card": {
    currency: "DELTA_SKYMILES", "catch-all": 1,
    annualFee: 650,
    bonusRules: [
      airlineBonus("delta", 3),
    ],
    notes: "3x on Delta purchases. 1x all else.",
    source: "https://www.americanexpress.com/us/credit-cards/card/delta-skymiles-reserve-american-express-card/",
    lastReviewed: "2026-07-22",
  },
  "Delta SkyMiles Platinum American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, groceries: 2, "catch-all": 1,
    annualFee: 350,
    bonusRules: [
      airlineBonus("delta", 3),
      directTravelTypeBonus("hotel", 3),
    ],
    notes: "3x on Delta purchases and hotels booked directly. 2x at restaurants and U.S. supermarkets. 1x all else.",
    source: "https://www.americanexpress.com/us/credit-cards/card/delta-skymiles-platinum-american-express-card/",
    lastReviewed: "2026-07-22",
  },
  "Delta SkyMiles Gold American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, groceries: 2, "catch-all": 1,
    annualFee: 150,
    bonusRules: [
      airlineBonus("delta", 2),
    ],
    source: "https://www.americanexpress.com/us/credit-cards/card/delta-skymiles-gold-american-express-card/",
    lastReviewed: "2026-07-22",
  },
  "Delta SkyMiles Blue American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    annualFee: 0,
    bonusRules: [
      airlineBonus("delta", 2),
    ],
    source: "https://www.americanexpress.com/us/credit-cards/card/delta-skymiles-blue-american-express-card/",
    lastReviewed: "2026-07-22",
  },
  // Hilton
  "Hilton Honors American Express Card": {
    currency: "HILTON_HONORS",
    dining: 5, groceries: 5, gas: 5, "catch-all": 3,
    bonusRules: [
      directHotelBonus("hilton", 7),
    ],
    notes: "7x at Hilton. 5x dining/groceries/gas. 3x all else.",
    source: "https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/",
    lastReviewed: "2026-07-20",
  },
  "Hilton Honors American Express Surpass Card": {
    currency: "HILTON_HONORS",
    dining: 6, groceries: 6, gas: 6, transit: 3, online_shopping: 4, "catch-all": 3,
    bonusRules: [
      directHotelBonus("hilton", 12),
    ],
    notes: "12x at Hilton. 6x at U.S. restaurants, U.S. supermarkets, and U.S. gas stations. 4x on eligible U.S. online retail purchases. 3x all other eligible purchases.",
    source: "https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/",
    lastReviewed: "2026-07-20",
  },
  "Hilton Honors American Express Aspire Card": {
    currency: "HILTON_HONORS",
    dining: 7, "catch-all": 3,
    bonusRules: [
      directHotelBonus("hilton", 14),
      directTravelTypeBonus("airline", 7),
    ],
    notes: "14x at Hilton. 7x flights/dining. 3x all else.",
    source: "https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/",
    lastReviewed: "2026-07-20",
  },
  // Marriott (Amex)
  "Marriott Bonvoy Brilliant American Express Card": {
    currency: "MARRIOTT_BONVOY",
    dining: 3, "catch-all": 2,
    annualFee: 650,
    bonusRules: [
      directHotelBonus("marriott", 6),
      directTravelTypeBonus("airline", 3),
    ],
    notes: "6x at Marriott. 3x on flights and dining. 2x all else.",
    source: "https://www.americanexpress.com/us/credit-cards/card/marriott-bonvoy-brilliant/",
    lastReviewed: "2026-07-22",
  },
  "Marriott Bonvoy Bevy American Express Card": {
    currency: "MARRIOTT_BONVOY",
    dining: 2, groceries: 2, "catch-all": 2,
    annualFee: 250,
    caps: { "bevy-dining-grocery": 15000 },
    capPeriods: { "bevy-dining-grocery": "year" },
    bonusRules: [
      directHotelBonus("marriott", 6),
      { categories: ["dining", "groceries"], multiplier: 4, capKey: "bevy-dining-grocery" },
    ],
    notes: "6x at Marriott. 4x at restaurants and U.S. supermarkets on up to $15,000 in combined calendar-year purchases, then 2x. 2x all else.",
    source: "https://www.americanexpress.com/us/credit-cards/card/marriott-bonvoy-bevy/",
    lastReviewed: "2026-07-22",
  },
  "Marriott Bonvoy American Express Card": {
    currency: "MARRIOTT_BONVOY", dining: 2, "catch-all": 1,
    bonusRules: [
      directHotelBonus("marriott", 4),
    ]
  },
  // Amex Business
  "The Business Platinum Card from American Express": {
    currency: "AMEX_MR", "catch-all": 1,
    annualFee: 895,
    bonusRules: [
      travelPortalBonus("airline", "amex_travel", 5),
      travelPortalBonus("hotel", "amex_travel", 5),
    ],
    notes: "5x on flights and select prepaid hotels booked through American Express Travel. Other current threshold and category bonuses require compatible-client support before publication.",
    source: "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/american-express-business-platinum-credit-card-amex/",
    lastReviewed: "2026-07-22",
  },
  "American Express Business Gold Card": {
    currency: "AMEX_MR",
    "catch-all": 1,
    annualFee: 375,
    "highest-spend": 4,
    bonusRules: [
      travelPortalBonus("airline", "amex_travel", 3),
    ],
    notes: "4x on top 2 spending categories from a predefined list (up to $150k/yr combined). 3x on flights booked through American Express Travel.",
    source: "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/american-express-business-gold-card-amex/",
    lastReviewed: "2026-07-22",
  },
  "American Express Business Green Rewards Card": {
    currency: "AMEX_MR", travel: 2, transit: 2, "catch-all": 1
  },
  "The Plum Card": {
    currency: "CASH", "catch-all": 0,
    aliases: ["American Express Plum Card", "The Plum Card from American Express"],
    source: "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/",
    lastReviewed: "2026-07-10",
    notes: "Offers an unlimited 1.5% statement discount on the portion of eligible charges paid within 10 days of statement close. The conditional early-pay discount is not assumed automatically, so the base reward is modeled at 0%."
  },
  "American Express Blue Business Plus Card": {
    currency: "AMEX_MR", "catch-all": 2,
    annualFee: 0,
    caps: { "catch-all": 50000 },
    capPeriods: { "catch-all": "year" },
    notes: "2x on first $50k/yr in purchases, then 1x.",
    source: "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/american-express-blue-business-plus-credit-card-amex/",
    lastReviewed: "2026-07-22",
  },
  "American Express Blue Business Cash Card": {
    currency: "CASH", "catch-all": 2,
    annualFee: 0,
    caps: { "catch-all": 50000 },
    capPeriods: { "catch-all": "year" },
    notes: "2% on first $50k/yr in purchases, then 1%.",
    source: "https://www.americanexpress.com/en-us/business/credit-cards/blue-business-cash/",
    lastReviewed: "2026-07-22",
  },
  "American Express Graphite Business Cash Unlimited Card": {
    currency: "CASH", "catch-all": 2,
    annualFee: 295,
    bonusRules: [travelPortalBonus(["airline", "hotel"], "amex_travel", 5)],
    source: "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/graphite-business-cash-unlimited-card/",
    lastReviewed: "2026-07-22",
    notes: "Unlimited 5% cash back on eligible flights and prepaid hotels booked through American Express Travel Online. Unlimited 2% cash back on other eligible purchases."
  },
  ...REWARDS_CATALOG_JULY_2026_ENTRIES,
  "Delta SkyMiles Reserve Business American Express Card": {
    currency: "DELTA_SKYMILES", "catch-all": 1,
    annualFee: 650,
    bonusRules: [
      airlineBonus("delta", 3),
    ],
    source: "https://www.americanexpress.com/en-us/business/credit-cards/delta-skymiles-reserve/",
    lastReviewed: "2026-07-22",
  },
  "Delta SkyMiles Platinum Business American Express Card": {
    currency: "DELTA_SKYMILES", "catch-all": 1,
    annualFee: 350,
    bonusRules: [
      airlineBonus("delta", 3),
      directTravelTypeBonus("hotel", 3),
    ],
    notes: "3x on Delta purchases and hotels booked directly. 1x all else.",
    source: "https://www.americanexpress.com/en-us/business/credit-cards/delta-skymiles-platinum/",
    lastReviewed: "2026-07-22",
  },
  "Delta SkyMiles Gold Business American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    annualFee: 150,
    bonusRules: [
      airlineBonus("delta", 2),
    ],
    source: "https://www.americanexpress.com/en-us/business/credit-cards/delta-skymiles-gold/",
    lastReviewed: "2026-07-22",
  },
  "Hilton Honors American Express Business Card": {
    currency: "HILTON_HONORS",
    dining: 6, gas: 6, "catch-all": 3,
    bonusRules: [
      directHotelBonus("hilton", 12),
    ]
  },
  "Marriott Bonvoy Business American Express Card": {
    currency: "MARRIOTT_BONVOY", dining: 4, gas: 4, "catch-all": 2,
    bonusRules: [
      directHotelBonus("marriott", 6),
    ]
  },
  "Lowe's Business Rewards Card": {
    currency: "CASH", dining: 2, office_supply: 2, "catch-all": 1,
    aliases: ["Lowe's Business Rewards Card from American Express"],
    availability: "grandfathered",
    bonusRules: [{ merchantBrands: ["lowes"], multiplier: 2 }],
    source: "https://global.americanexpress.com/card-benefits/terms/lowes-business-rewards",
    lastReviewed: "2026-07-26",
    notes: "Legacy American Express-issued product: 2% back at Lowe's, U.S. restaurants, and U.S. office-supply stores, plus 1% otherwise. Direct U.S. wireless-service purchases also earn 2%, but Catalyst leaves the broad utilities category at 1% because it cannot safely distinguish eligible service from equipment or non-wireless utilities.",
  },
  "MyLowe's Pro Rewards American Express Card": {
    currency: "CASH", "catch-all": 0,
    bonusRules: [{ merchantBrands: ["lowes"], multiplier: 5 }],
    source: "https://www.lowes.com/l/Credit/business-credit-center",
    lastReviewed: "2026-07-26",
    notes: "Current Synchrony-issued product on the American Express network. Catalyst models only the durable 5% Lowe's point-of-sale discount. The separate 2x dining, office-supply, and wireless-service points and 1x other-purchase points are restricted MyLowe's Pro Rewards points with no cash value under the program terms, so they are omitted from cash rankings until a restricted-reward currency is supported.",
  },
  "Lowe's Business Credit Card": {
    currency: "CASH", "catch-all": 1,
    notes: "5% off eligible Lowe's purchases (discount, not points)."
  },

  // ════════════════════════════════════════════════════════════
  // CAPITAL ONE
  // ════════════════════════════════════════════════════════════
  "Savor Cash Rewards": {
    currency: "CASH",
    dining: 4, groceries: 3, streaming: 4, "catch-all": 1
  },
  "SavorOne Cash Rewards": {
    currency: "CASH",
    dining: 3, groceries: 3, streaming: 3, entertainment: 3, "catch-all": 1,
    bonusRules: [
      travelPortalBonus(["hotel", "rental_car"], "capital_one_travel", 5),
    ],
    notes: "3% dining, grocery stores, entertainment, and popular streaming. 5% hotels and rental cars require Capital One Travel."
  },
  "Venture Rewards": {
    currency: "CAPITAL_ONE",
    "catch-all": 2,
    bonusRules: [
      travelPortalBonus(["hotel", "rental_car"], "capital_one_travel", 5),
    ],
    notes: "2x on everyday purchases. Higher travel bonuses require Capital One Travel portal bookings."
  },
  "Venture X Rewards": {
    currency: "CAPITAL_ONE",
    "catch-all": 2,
    bonusRules: [
      travelPortalBonus(["hotel", "rental_car"], "capital_one_travel", 10),
      travelPortalBonus("airline", "capital_one_travel", 5),
    ],
    notes: "10x hotels and rental cars plus 5x flights through Capital One Travel. 2x elsewhere."
  },
  "Quicksilver Cash Rewards": {
    source: "https://www.capitalone.com/credit-cards/cash-back/quicksilver/",
    lastReviewed: "2026-07-27",
    currency: "CASH", "catch-all": 1.5
  },
  "QuicksilverOne Cash Rewards": { currency: "CASH", "catch-all": 1.5 },
  "VentureOne Rewards": {
    currency: "CAPITAL_ONE",
    "catch-all": 1.25,
    bonusRules: [
      travelPortalBonus(["hotel", "rental_car"], "capital_one_travel", 5),
    ],
    notes: "1.25x on everyday purchases. Higher hotel and rental-car bonuses require Capital One Travel."
  },
  "Platinum Mastercard": {
    currency: "CASH", "catch-all": 0,
    aliases: ["Capital One Platinum Credit Card", "Capital One Platinum Mastercard"],
    source: "https://www.capitalone.com/credit-cards/platinum/",
    lastReviewed: "2026-07-10",
    notes: "Capital One credit-building card with no rewards program."
  },
  // Capital One Business
  "Spark Cash Plus": {
    source: "https://www.capitalone.com/small-business/credit-cards/spark-cash-plus/",
    lastReviewed: "2026-07-27",
    currency: "CASH", "catch-all": 2
  },
  "Spark Cash Select": {
    source: "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/",
    lastReviewed: "2026-07-27",
    currency: "CASH", "catch-all": 1.5
  },
  "Capital One Spark Classic for Business": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [travelPortalBonus(["hotel", "rental_car"], "capital_one_travel", 5)],
    source: "https://www.capitalone.com/small-business/credit-cards/no-annual-fee/",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 1% cash back, plus 5% on hotels and rental cars booked through Capital One Business Travel."
  },
  "Spark Miles for Business": { currency: "CAPITAL_ONE", "catch-all": 2 },
  "Spark Miles Select": { currency: "CAPITAL_ONE", "catch-all": 1.5 },
  "Venture X Business": {
    source: "https://www.capitalone.com/small-business/credit-cards/venture-x-business/",
    lastReviewed: "2026-07-27",
    currency: "CAPITAL_ONE", travel: 5, "catch-all": 2
  },

  // ════════════════════════════════════════════════════════════
  // CITI
  // ════════════════════════════════════════════════════════════
  "Citi Double Cash Credit Card": { currency: "CITI_TYP", "catch-all": 2 },
  "Citi Custom Cash Card": {
    currency: "CITI_TYP",
    "catch-all": 1,
    "highest-spend": 5,
    caps: { "highest-spend": 500 },
    capPeriods: { "highest-spend": "statement" },
    availability: "grandfathered",
    source: "https://www.citi.com/credit-cards/citi-custom-cash-credit-card",
    lastReviewed: "2026-07-10",
    notes: "5x on the eligible category with the highest posted spend each billing cycle (up to $500). 1x all else. Closed to new applicants as of May 28, 2026; existing cardmembers are not impacted, and Citi offers the card only by product change."
  },
  "Citi Strata Premier Card": {
    source: "https://www.citi.com/usc/lpaca/citi/rewards/stratapremier/external_1sp25/index.html",
    lastReviewed: "2026-07-27",
    currency: "CITI_TYP",
    dining: 3, groceries: 3, gas: 3, travel: 3, "catch-all": 1,
    notes: "3x restaurants, supermarkets, gas and EV charging stations, air travel, and hotels. 1x all else."
  },
  "Citi Strata Card": {
    currency: "CITI_TYP", groceries: 3, gas: 3, transit: 3, dining: 2, "catch-all": 1,
    aliases: ["Citi Rewards+ Card"],
    choiceBonuses: [{ multiplier: 3, categories: ["streaming", "entertainment"] }],
    bonusRules: [travelPortalBonus(["hotel", "rental_car"], "citi_travel", 5)],
    source: "https://www.citi.com/credit-cards/citi-strata-credit-card",
    lastReviewed: "2026-07-10",
    notes: "5x on eligible hotels and rental cars booked through Citi Travel; 3x supermarkets, select transit, gas and EV charging, plus one self-select category; 2x restaurants; 1x otherwise. Streaming and live entertainment are the self-select categories Catalyst can model directly. Citi treats prior Rewards+ bonuses as part of the same product family."
  },
  "Citi Strata Elite Card": {
    currency: "CITI_TYP",
    dining: 3, groceries: 3, gas: 3, travel: 3, "catch-all": 1,
    notes: "Top-tier Citi card with enhanced travel benefits."
  },
  "Costco Anywhere Visa Card by Citi": {
    currency: "CASH",
    gas: 4, dining: 3, travel: 3, "catch-all": 1,
    caps: { gas: 7000 },
    capPeriods: { gas: "year" },
    bonusRules: [
      { categories: ["gas"], merchantBrands: ["costco"], multiplier: 5, capKey: "gas" },
      { merchantBrands: ["costco"], multiplier: 2 },
    ],
    source: "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card",
    lastReviewed: "2026-07-18",
    notes: "5% at Costco gas and 4% on other eligible gas and EV charging purchases on the first $7,000 combined each year, then 1%. 3% dining and eligible travel. 2% at Costco and Costco.com. 1% otherwise."
  },
  "Costco Anywhere Visa Business Card by Citi": {
    currency: "CASH",
    gas: 4, dining: 3, travel: 3, "catch-all": 1,
    caps: { gas: 7000 },
    capPeriods: { gas: "year" },
    bonusRules: [
      { categories: ["gas"], merchantBrands: ["costco"], multiplier: 5, capKey: "gas" },
      { merchantBrands: ["costco"], multiplier: 2 },
    ],
    source: "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-business-credit-card",
    lastReviewed: "2026-07-18",
    notes: "5% at Costco gas and 4% on other eligible gas and EV charging purchases on the first $7,000 combined each year, then 1%. 3% dining and eligible travel. 2% at Costco and Costco.com. 1% otherwise."
  },
  "Citi / AAdvantage Platinum Select World Elite Mastercard": {
    source: "https://www.citi.com/credit-cards/citi-aadvantage-platinum-select-world-elite-mastercard",
    lastReviewed: "2026-07-27",
    currency: "AA_AADVANTAGE", dining: 2, gas: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 2),
    ]
  },
  "American Airlines AAdvantage MileUp Card": {
    currency: "AA_AADVANTAGE", groceries: 2, "catch-all": 1,
    aliases: ["Citi AAdvantage MileUp Card", "Citi AAdvantage MileUp"],
    bonusRules: [
      directAirlineBonus("american_airlines", 2),
    ],
    source: "https://www.citi.com/credit-cards/aadvantage-mile-up-credit-card",
    lastReviewed: "2026-07-10",
    notes: "2x at grocery stores and on eligible American Airlines purchases; 1x otherwise."
  },
  "Citi / AAdvantage Executive World Elite Mastercard": {
    source: "https://www.citi.com/credit-cards/citi-aadvantage-executive-world-elite-mastercard",
    lastReviewed: "2026-07-27",
    currency: "AA_AADVANTAGE", "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 4),
      travelBrandBonus(["aadvantage_hotels", "aadvantage_cars"], 10),
    ]
  },
  "Citi / AAdvantage Globe Mastercard": {
    source: "https://www.citi.com/credit-cards/citi-aadvantage-globe-mastercard",
    lastReviewed: "2026-07-27",
    currency: "AA_AADVANTAGE", dining: 2, transit: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 3),
      travelBrandBonus("aadvantage_hotels", 6),
    ]
  },
  "Citi / AAdvantage Business World Elite Mastercard": {
    currency: "AA_AADVANTAGE", gas: 2, utilities: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 2),
      travelTypeBonus("rental_car", 2),
    ]
  },
  "Citi Diamond Preferred Card": {
    currency: "CASH", "catch-all": 1,
    notes: "0% intro APR card. No rewards program."
  },
  "Citi Simplicity Card": {
    currency: "CASH", "catch-all": 1,
    notes: "0% intro APR card. No rewards program."
  },
  "Citi Secured Mastercard": {
    currency: "CASH", "catch-all": 1,
    notes: "Secured card. No rewards program."
  },
  "Citi Prestige Card": {
    currency: "CITI_TYP", dining: 5, travel: 3, "catch-all": 1,
    availability: "grandfathered",
    bonusRules: [travelTypeBonus(["airline", "travel_agency"], 5)],
    source: "https://www.cardbenefits.citi.com/-/media/CPP/Files/LegalDocs/TermsAndConditions/PID90_128_Prestige_CRE371_TandC_0126_tagged.pdf",
    lastReviewed: "2026-07-10",
    notes: "Closed to new applicants; modeled for existing holders. 5x at airlines, travel agencies, and restaurants; 3x at hotels and cruise lines; 1x otherwise. Generic travel is modeled conservatively at 3x. No welcome offer."
  },
  // Citi co-brand/store cards (minimal rewards)
  "AT&T Points Plus Card From Citi": {
    source: "https://www.citi.com/credit-cards/citi-att-pointsplus-credit-card",
    lastReviewed: "2026-07-27",
    currency: "CITI_TYP", "catch-all": 1
  },
  "Bloomingdale's Credit Cards": { currency: "CASH", "catch-all": 1 },
  "Exxon Mobil Smart Card+ Credit Card": {
    currency: "CASH", "catch-all": 0,
    aliases: ["ExxonMobil Smart Card+"],
    source: "https://www.citi.com/credit-cards/exxon-mobil-credit-card",
    lastReviewed: "2026-07-10",
    notes: "Saves 10 cents per gallon on regular, mid-grade, and diesel fuel or 12 cents per gallon on Synergy Supreme+; also 5% back on the first $1,200 per year of qualifying non-fuel station purchases. Per-gallon savings and fuel-versus-store item detail cannot be converted safely to a universal percentage, so no automatic rate is modeled."
  },
  "L.L.Bean Mastercard": {
    currency: "CASH", dining: 2, "catch-all": 1,
    aliases: ["LL Bean Mastercard", "Citi LL Bean Mastercard"],
    bonusRules: [{ merchantBrands: ["llbean"], multiplier: 4 }],
    source: "https://www.citi.com/credit-cards/citi-llbean-credit-card",
    lastReviewed: "2026-07-10",
    notes: "4% in Bean Bucks at L.L.Bean, 2% at restaurants, and 1% otherwise. Bean Bucks redeem toward L.L.Bean purchases."
  },
  "My Best Buy Credit Cards": {
    currency: "CASH", "catch-all": 1,
    aliases: ["Best Buy Visa Card", "Best Buy Store Card", "My Best Buy Visa Card", "My Best Buy Credit Card"],
    bonusRules: [
      { merchantBrands: ["bestbuy"], multiplier: 5 },
    ],
    source: "https://www.bestbuy.com/site/misc/my-best-buy-credit-card/pcmcat748300389631.c?id=pcmcat748300389631",
    lastReviewed: "2026-07-10",
    notes: "5% back in rewards on qualifying Best Buy purchases; My Best Buy Plus and Total members can earn 6%. The shared family key uses 1% outside Best Buy for the Visa version."
  },
  "Macy's Credit Cards": { currency: "CASH", "catch-all": 1 },
  "Pro Xtra Credit Card": { currency: "CASH", "catch-all": 1 },
  "The Home Depot Consumer Credit Card": { currency: "CASH", "catch-all": 1 },
  "TSC Store Card": {
    currency: "CASH", "catch-all": 0,
    aliases: ["Tractor Supply Credit Card", "Tractor Supply Store Card"],
    bonusRules: [{ merchantBrands: ["tractor_supply"], multiplier: 5 }],
    source: "https://www.citi.com/credit-cards/citi-tractor-supply-credit-cards",
    lastReviewed: "2026-07-26",
    notes: "5% back in Neighbor's Club rewards on eligible Tractor Supply purchases. Store-only card issued by Citi."
  },
  "TSC Visa Card": {
    currency: "CASH", gas: 3, groceries: 3, "catch-all": 1,
    aliases: ["Tractor Supply Co. Visa", "Tractor Supply Visa Card"],
    bonusRules: [{ merchantBrands: ["tractor_supply"], multiplier: 5 }],
    source: "https://www.citi.com/credit-cards/citi-tractor-supply-credit-cards",
    lastReviewed: "2026-07-26",
    notes: "5% back in Neighbor's Club rewards at Tractor Supply, 3% at gas stations, grocery stores, and eligible veterinary services, and 1% otherwise. Veterinary MCCs are not a fixed catalog category. Issued by Citi."
  },
  "Wayfair's Credit Cards": {
    currency: "CASH", groceries: 3, online_shopping: 2, "catch-all": 1,
    aliases: ["Wayfair Credit Card", "Wayfair Mastercard"],
    bonusRules: [
      { merchantBrands: ["wayfair"], multiplier: 7 },
    ],
    source: "https://www.wayfair.com/wayfaircard",
    lastReviewed: "2026-07-10",
    notes: "Current Citi-issued Wayfair family earns 7% back on qualifying Wayfair Family of Brands purchases when paying with the card. The Mastercard also earns 3% at grocery stores, 2% on other online purchases, and 1% elsewhere. The roster's Comenity issuer is stale."
  },

  // ════════════════════════════════════════════════════════════
  // DISCOVER
  // ════════════════════════════════════════════════════════════
  "Discover it Cash Back": {
    currency: "CASH", "catch-all": 1,
    aliases: ["Discover it"],
    rotating: 5,
    caps: { rotating: 1500 },
    capPeriods: { rotating: "quarter" },
    rotatingCalendar: {
      "2026-Q1": {
        categories: ["groceries", "wholesale_clubs", "streaming"],
        source: "https://www.nerdwallet.com/credit-cards/news/discover-5-percent-bonus-categories-Q2-2026",
        verifiedAt: "2026-04-14",
      },
      "2026-Q2": {
        categories: ["dining", "home_improvement"],
        source: "https://www.nerdwallet.com/credit-cards/news/discover-5-percent-bonus-categories-Q2-2026",
        verifiedAt: "2026-04-14",
      },
      "2026-Q3": {
        categories: ["gas", "transit", "drugstores"],
        source: "https://www.discover.com/credit-cards/cash-back/cashback-calendar.html",
        verifiedAt: "2026-07-02",
        notes: "Models gas stations and EV charging as gas, local commuter transportation as transit, and drugstores directly. Airline purchases are source-confirmed but not modeled as broad travel.",
      },
      "2026-Q4": { categories: [], status: "tba" },
    },
    lastReviewed: "2026-07-02",
    notes: "5% rotating quarterly categories (up to $1,500/quarter, activation required). 1% all else. First-year cashback match doubles all rewards."
  },
  "Discover it Student Cash Back": {
    currency: "CASH", "catch-all": 1,
    rotating: 5,
    caps: { rotating: 1500 },
    capPeriods: { rotating: "quarter" },
    rotatingCalendar: {
      "2026-Q1": {
        categories: ["groceries", "wholesale_clubs", "streaming"],
        source: "https://www.nerdwallet.com/credit-cards/news/discover-5-percent-bonus-categories-Q2-2026",
        verifiedAt: "2026-04-14",
      },
      "2026-Q2": {
        categories: ["dining", "home_improvement"],
        source: "https://www.nerdwallet.com/credit-cards/news/discover-5-percent-bonus-categories-Q2-2026",
        verifiedAt: "2026-04-14",
      },
      "2026-Q3": {
        categories: ["gas", "transit", "drugstores"],
        source: "https://www.discover.com/credit-cards/cash-back/cashback-calendar.html",
        verifiedAt: "2026-07-02",
        notes: "Models gas stations and EV charging as gas, local commuter transportation as transit, and drugstores directly. Airline purchases are source-confirmed but not modeled as broad travel.",
      },
      "2026-Q4": { categories: [], status: "tba" },
    },
    lastReviewed: "2026-07-02",
    notes: "Same as Discover it Cash Back. 5% rotating quarterly categories."
  },
  "Discover it Student Chrome": {
    currency: "CASH", gas: 2, dining: 2, "catch-all": 1
  },
  "Discover it Secured": {
    currency: "CASH", gas: 2, dining: 2, "catch-all": 1,
    notes: "Secured card with cashback."
  },
  "Discover it Miles": {
    currency: "CASH", "catch-all": 1.5,
    notes: "1.5x miles on all purchases. First-year miles match."
  },
  "Discover it Chrome": {
    currency: "CASH", gas: 2, dining: 2, "catch-all": 1
  },
  "Discover NHL Credit Card": {
    currency: "CASH", "catch-all": 1,
    rotating: 5,
    caps: { rotating: 1500 },
    capPeriods: { rotating: "quarter" },
    rotatingCalendar: {
      "2026-Q1": {
        categories: ["groceries", "wholesale_clubs", "streaming"],
        source: "https://www.nerdwallet.com/credit-cards/news/discover-5-percent-bonus-categories-Q2-2026",
        verifiedAt: "2026-04-14",
      },
      "2026-Q2": {
        categories: ["dining", "home_improvement"],
        source: "https://www.nerdwallet.com/credit-cards/news/discover-5-percent-bonus-categories-Q2-2026",
        verifiedAt: "2026-04-14",
      },
      "2026-Q3": {
        categories: ["gas", "transit", "drugstores"],
        source: "https://www.discover.com/credit-cards/cash-back/cashback-calendar.html",
        verifiedAt: "2026-07-02",
        notes: "Models gas stations and EV charging as gas, local commuter transportation as transit, and drugstores directly. Airline purchases are source-confirmed but not modeled as broad travel.",
      },
      "2026-Q4": { categories: [], status: "tba" },
    },
    lastReviewed: "2026-07-02"
  },

  // ════════════════════════════════════════════════════════════
  // BANK OF AMERICA
  // ════════════════════════════════════════════════════════════
  "Bank of America Customized Cash Rewards credit card": {
    currency: "CASH",
    aliases: ["Customized Cash Rewards Visa Signature"],
    groceries: 2, wholesale_clubs: 2, "catch-all": 1,
    choiceBonuses: [
      { multiplier: 3, categories: BOFA_CUSTOMIZED_CASH_CATEGORIES, capKey: "choice" },
    ],
    caps: { choice: 2500 },
    capPeriods: { choice: "quarter" },
    source: "https://www.bankofamerica.com/credit-cards/products/cash-back-credit-card/",
    lastReviewed: "2026-07-18",
    notes: "3% on one chosen category (gas, online, dining, travel, drug stores, home improvement). 2% groceries/wholesale. 1% all else. $2,500/quarter combined cap on 3%+2%."
  },
  "Bank of America Unlimited Cash Rewards credit card": {
    currency: "CASH", "catch-all": 1.5,
    aliases: ["Unlimited Cash Rewards Visa Signature"],
    source: "https://www.bankofamerica.com/credit-cards/products/unlimited-cash-back-credit-card/",
    lastReviewed: "2026-07-18"
  },
  "Bank of America Travel Rewards credit card": {
    currency: "BOFA_POINTS", "catch-all": 1.5,
    notes: "1.5x on all purchases. Points worth 1cpp toward travel."
  },
  "Bank of America Premium Rewards credit card": {
    currency: "BOFA_POINTS", travel: 2, dining: 2, "catch-all": 1.5
  },
  "Bank of America Premium Rewards Elite credit card": {
    currency: "BOFA_POINTS", travel: 2, dining: 2, "catch-all": 1.5,
    notes: "Up to 2x with Preferred Rewards tier. Base is 2x travel/dining, 1.5x all else."
  },
  "Alaska Airlines Visa Signature credit card": {
    currency: "ALASKA_MILES", gas: 2, transit: 2, utilities: 2, streaming: 2, "catch-all": 1,
    aliases: ["Atmos Rewards Ascent", "Atmos Rewards Ascent Visa Signature", "Atmos Rewards Ascent Visa Signature credit card"],
    bonusRules: [
      directAirlineBonus(["alaska_airlines", "hawaiian_airlines"], 3),
    ]
  },
  "Free Spirit Travel More World Elite Mastercard": {
    currency: "CASH", dining: 2, groceries: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("spirit", 3),
    ]
  },
  // BofA Business
  "Business Advantage Customized Cash Rewards Mastercard": {
    currency: "CASH", "catch-all": 1,
    choiceBonuses: [
      { multiplier: 3, categories: [...BOFA_CUSTOMIZED_CASH_CATEGORIES, "office_supply", "shipping"], capKey: "choice" },
    ],
    caps: { choice: 50000 },
    capPeriods: { choice: "year" },
    notes: "3% on chosen category. 2% dining. 1% all else."
  },
  "Business Advantage Unlimited Cash Rewards Mastercard": {
    currency: "CASH", "catch-all": 1.5
  },
  "Business Advantage Travel Rewards World Mastercard": {
    source: "https://business.bankofamerica.com/en/credit-cards/business-advantage-travel-rewards",
    lastReviewed: "2026-07-27",
    currency: "BOFA_POINTS", "catch-all": 1.5
  },
  "Alaska Airlines Visa Business card": {
    currency: "ALASKA_MILES", gas: 2, transit: 2, shipping: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus(["alaska_airlines", "hawaiian_airlines"], 3),
    ]
  },

  // ════════════════════════════════════════════════════════════
  // BARCLAYS
  // ════════════════════════════════════════════════════════════
  "JetBlue Plus Card": {
    currency: "JETBLUE_POINTS",
    dining: 2, groceries: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("jetblue", 6),
    ]
  },
  "JetBlue Card": {
    currency: "JETBLUE_POINTS", dining: 2, groceries: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("jetblue", 3),
    ]
  },
  "JetBlue Business Card": {
    currency: "JETBLUE_POINTS", dining: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("jetblue", 6),
    ]
  },
  "AAdvantage Aviator Red World Elite Mastercard": {
    currency: "AA_AADVANTAGE", "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 2),
    ]
  },
  "AAdvantage Aviator Silver World Elite Mastercard": {
    currency: "AA_AADVANTAGE", "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 3),
      travelTypeBonus(["hotel", "rental_car"], 2),
    ]
  },
  "AAdvantage Aviator Business Mastercard": {
    currency: "AA_AADVANTAGE", utilities: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 2),
      travelTypeBonus("rental_car", 2),
    ]
  },
  "Wyndham Rewards Earner Card": {
    currency: "WYNDHAM", gas: 5, dining: 2, groceries: 2, "catch-all": 1,
    bonusRules: [
      directHotelBonus("wyndham", 5),
    ]
  },
  "Wyndham Rewards Earner Plus Card": {
    currency: "WYNDHAM", gas: 6, dining: 4, groceries: 4, "catch-all": 1,
    bonusRules: [
      directHotelBonus("wyndham", 6),
    ]
  },
  "Wyndham Rewards Earner Business Card": {
    currency: "WYNDHAM", gas: 8, utilities: 5, "catch-all": 1,
    bonusRules: [
      directHotelBonus("wyndham", 8),
    ]
  },
  "Choice Privileges Select Mastercard": {
    currency: "CASH", gas: 5, groceries: 5, home_improvement: 5, utilities: 5, "catch-all": 1,
    bonusRules: [
      directHotelBonus("choice_hotels", 10),
    ]
  },
  "Choice Privileges Mastercard": {
    currency: "CASH", gas: 3, groceries: 3, home_improvement: 3, utilities: 3, "catch-all": 1,
    bonusRules: [
      directHotelBonus("choice_hotels", 5),
    ]
  },
  "Hawaiian Airlines World Elite Mastercard": {
    currency: "CASH", dining: 2, gas: 2, groceries: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus(["hawaiian_airlines", "alaska_airlines"], 3),
    ]
  },
  "Hawaiian Airlines Business Mastercard": {
    currency: "CASH", dining: 2, gas: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus(["hawaiian_airlines", "alaska_airlines"], 3),
    ]
  },
  "Frontier Airlines World Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      directAirlineBonus("frontier_airlines", 5),
    ]
  },
  "Carnival World Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      travelBrandBonus("carnival", 2),
    ]
  },
  "Holland America Line Rewards Visa Card": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      travelBrandBonus("holland_america", 2),
    ]
  },
  "Princess Cruises Rewards Visa Card": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      travelBrandBonus("princess_cruises", 2),
    ]
  },

  // ════════════════════════════════════════════════════════════
  // WELLS FARGO & BILT
  // ════════════════════════════════════════════════════════════
  "Wells Fargo Active Cash Card": { currency: "CASH", "catch-all": 2 },
  "Wells Fargo Autograph Card": {
    currency: "CASH",
    dining: 3, travel: 3, gas: 3, transit: 3, streaming: 3, "catch-all": 1
  },
  "Wells Fargo Autograph Journey Card": {
    currency: "CASH",
    travel: 3, dining: 3, "catch-all": 1,
    bonusRules: [
      travelTypeBonus("hotel", 5),
      travelTypeBonus("airline", 4),
    ],
    source: "https://creditcards.wellsfargo.com/autograph-journey-visa-credit-card/",
    lastReviewed: "2026-07-18",
    notes: "5x hotels, 4x airlines and air carriers, 3x other eligible travel, 3x dining, and 1x otherwise."
  },
  "Wells Fargo Attune Card": {
    currency: "CASH",
    streaming: 4, transit: 4, "catch-all": 1,
    notes: "4x on eligible self-care, entertainment, recreation, pet, transit, and select digital/streaming categories. Only mapped categories are used in Best Card math."
  },
  "Wells Fargo Reflect Card": {
    currency: "CASH", "catch-all": 1,
    notes: "0% intro APR card. No rewards program."
  },
  "Bilt World Elite Mastercard": {
    currency: "BILT",
    dining: 3, travel: 2, "catch-all": 1,
    aliases: ["Wells Fargo Bilt Mastercard", "Wells Fargo Bilt World Elite Mastercard"],
    cardStatus: "discontinued",
    discontinuedAt: "2026-02-07",
    source: "https://support.biltrewards.com/hc/en-us/articles/40834037331085-Bilt-Card-2-0-Transition",
    lastReviewed: "2026-07-10",
    notes: "Retired after February 6, 2026. Transactions on the former Wells Fargo Bilt Mastercard are declined; Wells Fargo accounts that remained open converted to Wells Fargo Autograph cards. This legacy key remains for old portfolio resolution."
  },
  "One Key Card": {
    currency: "ONEKEY_CASH",
    dining: 3, groceries: 3, gas: 3, "catch-all": 1.5,
    bonusRules: [
      travelBrandBonus(["expedia", "hotelsdotcom", "vrbo"], 3),
    ],
    source: "https://creditcards.wellsfargo.com/one-key-credit-card/",
    lastReviewed: "2026-07-26",
    notes: "Earns 3% in OneKeyCash on Expedia, Hotels.com, Vrbo, dining, groceries, and gas, and 1.5% elsewhere. OneKeyCash is not cash and can only be redeemed for eligible bookings on Expedia, Hotels.com, and Vrbo; its 1-cent nominal booking value does not imply cash liquidity."
  },
  "One Key+ Card": {
    currency: "ONEKEY_CASH",
    dining: 3, groceries: 3, gas: 3, "catch-all": 2,
    bonusRules: [
      travelBrandBonus(["expedia", "hotelsdotcom", "vrbo"], 3),
    ],
    source: "https://creditcards.wellsfargo.com/one-key-plus-credit-card/",
    lastReviewed: "2026-07-26",
    notes: "Earns 3% in OneKeyCash on Expedia, Hotels.com, Vrbo, dining, groceries, and gas, and 2% elsewhere. OneKeyCash is not cash and can only be redeemed for eligible bookings on Expedia, Hotels.com, and Vrbo; its 1-cent nominal booking value does not imply cash liquidity."
  },
  // Wells Fargo Business
  "Signify Business Cash Card by Wells Fargo": {
    currency: "CASH", "catch-all": 2
  },

  // ════════════════════════════════════════════════════════════
  // US BANK
  // ════════════════════════════════════════════════════════════
  "U.S. Bank Smartly Visa Signature Card": {
    currency: "CASH",
    "catch-all": 2,
    notes: "2% unlimited baseline. Eligible U.S. Bank Smartly balances can lift the rate up to 4%; model the baseline unless a user records their tier."
  },
  "U.S. Bank Altitude Go Visa Signature Card": {
    currency: "CASH",
    dining: 4, groceries: 2, gas: 2, streaming: 2, "catch-all": 1
  },
  "U.S. Bank Altitude Reserve Visa Infinite Card": {
    currency: "CASH",
    travel: 3, "catch-all": 1,
    mobileWallet: 3,
    notes: "3x on travel and all mobile wallet transactions (Apple Pay, Google Pay, Samsung Pay). 1x all else."
  },
  "U.S. Bank Altitude Connect Visa Signature Card": {
    currency: "CASH",
    travel: 4, gas: 4, dining: 2, streaming: 2, "catch-all": 1
  },
  "U.S. Bank Cash+ Visa Signature Card": {
    currency: "CASH",
    "catch-all": 1,
    choiceBonuses: [
      { multiplier: 5, categories: US_BANK_CASH_PLUS_CATEGORIES, capKey: "choice" },
    ],
    caps: { choice: 2000 },
    capPeriods: { choice: "quarter" },
    notes: "5% on two chosen categories (up to $2k/quarter combined). 2% on one chosen category. 1% all else."
  },
  "U.S. Bank Shopper Cash Rewards Visa Signature Card": {
    currency: "CASH", online_shopping: 3, gas: 2, dining: 2, "catch-all": 1,
    notes: "Up to 6% on first chosen store. 3% on eligible online/in-app purchases. 2% gas/dining."
  },
  "U.S. Bank Cash Rewards Visa Signature Card": {
    currency: "CASH",
    "catch-all": 1.5,
    notes: "Flat cash-back product. Verify exact issuer terms if the card is a legacy or co-branded variant."
  },
  "U.S. Bank Shield Visa Card": {
    currency: "CASH",
    "catch-all": 0,
    notes: "Low-APR / balance-transfer product. Rewards are modeled as 0% unless the user records a specific offer."
  },
  "U.S. Bank Secured Visa Card": {
    currency: "CASH",
    "catch-all": 0,
    notes: "Secured credit-builder product. Rewards are modeled as 0% unless the user records a specific offer."
  },
  "Kroger Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["kroger"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Kroger and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled. The separate cents-per-gallon fuel discount is not converted to a percentage."
  },
  "Ralphs Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["ralphs"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Ralphs and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled. The separate cents-per-gallon fuel discount is not converted to a percentage."
  },
  // US Bank Business
  "U.S. Bank Business Altitude Power World Elite Mastercard": {
    currency: "CASH", "catch-all": 2
  },
  "U.S. Bank Business Altitude Connect World Elite Mastercard": {
    currency: "CASH", travel: 4, gas: 4, dining: 2, "catch-all": 1
  },
  "U.S. Bank Business Leverage Visa Signature Card": {
    currency: "CASH", "catch-all": 1.5
  },
  "U.S. Bank Triple Cash Rewards Visa Business Card": {
    currency: "CASH", gas: 3, dining: 3, utilities: 3, "catch-all": 1,
    aliases: ["U.S. Bank Business Triple Cash Rewards World Elite Mastercard"],
    source: "https://www.usbank.com/business-banking/business-credit-cards.html",
    lastReviewed: "2026-07-10",
    notes: "3% at gas and EV charging stations, office supply stores, cell phone service providers, and restaurants; 1% otherwise. Utilities models eligible cell phone service conservatively."
  },

  // ════════════════════════════════════════════════════════════
  // BREAD FINANCIAL / COMENITY
  // ════════════════════════════════════════════════════════════
  "Bread Cashback American Express Credit Card": {
    currency: "CASH",
    "catch-all": 2
  },
  "Bread Rewards American Express Credit Card": {
    currency: "CASH",
    dining: 3, groceries: 3, gas: 3, utilities: 3, "catch-all": 1,
    notes: "3% dining, groceries, gas, and utilities. Monthly bonus multipliers can vary; Catalyst models the durable base categories."
  },
  "AAA Daily Advantage Visa Signature Credit Card": {
    currency: "CASH",
    groceries: 5, gas: 3, wholesale_clubs: 3, drugstores: 3, streaming: 3, "catch-all": 1,
    caps: { groceries: 10000 },
    capPeriods: { groceries: "year" },
    notes: "5% grocery store purchases on the published annual cap. 3% gas/EV, wholesale clubs, drugstores, and streaming."
  },
  "AAA Travel Advantage Visa Signature Credit Card": {
    currency: "CASH",
    gas: 5, travel: 3, dining: 3, groceries: 3, "catch-all": 1,
    caps: { gas: 7000 },
    capPeriods: { gas: "year" },
    notes: "5% gas/EV on the published annual cap. 3% travel, dining, groceries, and AAA purchases."
  },

  // ════════════════════════════════════════════════════════════
  // SYNCHRONY
  // ════════════════════════════════════════════════════════════
  "Verizon Visa Card": {
    currency: "CASH", groceries: 4, gas: 4, dining: 3, "catch-all": 1,
    notes: "4% groceries/gas. 3% dining. 2% Verizon. 1% all else."
  },
  "Synchrony Premier World Mastercard": {
    currency: "CASH", "catch-all": 2,
    source: "https://www.synchrony.com/financing/synchrony-mastercards",
    lastReviewed: "2026-07-26",
    notes: "Unlimited 2% cash back on eligible purchases."
  },
  "BP Rewards Visa Signature Card": {
    currency: "CASH", groceries: 3, dining: 3, "catch-all": 1,
    aliases: ["BP Visa Credit Card", "BP Rewards Visa"],
    bonusRules: [{ merchantBrands: ["bp_gas"], multiplier: 5 }],
    source: "https://www.card.fnbo.com/bp/features-benefits",
    lastReviewed: "2026-07-10",
    notes: "5% on qualifying non-fuel BP and Amoco purchases, 3% groceries and dining, and 1% otherwise. The separate cents-per-gallon fuel discount is not converted to a percentage."
  },
  "Sam's Club Mastercard": {
    currency: "CASH", gas: 5, dining: 3, wholesale_clubs: 1, "catch-all": 1,
    caps: { gas: 6000 },
    capPeriods: { gas: "year" },
    notes: "5% gas (first $6k/yr). 3% dining. 1% Sam's Club and all else."
  },
  "Sam's Club Business Mastercard": {
    currency: "CASH", gas: 5, dining: 3, wholesale_clubs: 1, "catch-all": 1,
    caps: { gas: 6000 },
    capPeriods: { gas: "year" }
  },
  "PayPal Cashback Mastercard": {
    currency: "CASH", "catch-all": 1.5,
    source: "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard",
    lastReviewed: "2026-07-18",
    notes: "1.5% on eligible purchases. PayPal checkout earns 3%, but Catalyst does not apply that rate automatically because transaction data cannot reliably distinguish eligible checkout purchases from excluded PayPal activity."
  },
  "Venmo Credit Card": {
    currency: "CASH", "catch-all": 1,
    "highest-spend": 3,
    notes: "3% on top spend category (auto-detected). 2% next category. 1% all else."
  },
  "Walgreens Mastercard": {
    currency: "CASH", groceries: 3, drugstores: 3, "catch-all": 1,
    aliases: ["Walgreens Credit Card", "myWalgreens Credit Card", "myWalgreens Mastercard"],
    bonusRules: [{ merchantBrands: ["walgreens"], multiplier: 5 }],
    source: "https://www.walgreens.com/mywalgreens/cards/credit.jsp",
    lastReviewed: "2026-07-10",
    notes: "5% Walgreens Cash on most Walgreens brands and prescription purchases and 10% on Walgreens-branded products; product-level brand detail is unavailable, so 5% is modeled at Walgreens. The Mastercard also earns 3% on eligible grocery and health/wellness purchases outside Walgreens and 1% otherwise."
  },
  "Rakuten Cash Back Visa": {
    currency: "CASH", "catch-all": 1,
    cardStatus: "discontinued",
    historicalSource: "https://help.ebates.com/hc/en-us/articles/7990044444691-Rakuten-Cash-Back-Visa-Credit-Card-Program-FAQ",
    currentDistinctProductSource: "https://www.rakuten.com/help/article/rakuten-card-faq-41496840335891",
    evidenceStatus: "EVIDENCE_DEBT",
    lastReviewed: "2026-07-26",
    notes: "The legacy Synchrony-issued Rakuten Cash Back Visa is retired, but its former first-party FAQ is no longer available. The exact retirement date remains historical evidence debt. Rakuten's current U.S. American Express card is a distinct product and is not used as replacement evidence for this Visa."
  },
  "Amazon Store Card": {
    currency: "CASH", "catch-all": 0,
    aliases: ["Amazon Secured Card", "Prime Store Card", "Amazon Prime Store Card"],
    bonusRules: [
      { merchantBrands: ["amazon"], multiplier: 5 },
    ],
    source: "https://pay.amazon.com/using-amazon-pay/amazon-store-card-earn-points",
    lastReviewed: "2026-07-10",
    notes: "5% on eligible Amazon purchases with an eligible Prime membership for Store Card and Secured Card holders. Promotional financing replaces rewards when selected; no non-Prime base reward is modeled."
  },
  "Lowe's Advantage Card": {
    currency: "CASH", "catch-all": 0,
    aliases: ["MyLowe's Rewards Credit Card", "Lowe's Store Card"],
    bonusRules: [{ merchantBrands: ["lowes"], multiplier: 5 }],
    source: "https://www.lowes.com/l/Credit/consumer-credit-center",
    lastReviewed: "2026-07-10",
    notes: "5% off eligible Lowe's purchases when the discount option is selected; promotional financing cannot be combined. This is a point-of-sale discount, modeled as cash-equivalent value."
  },
  "Menards BIG Card": {
    currency: "CASH", "catch-all": 0,
    bonusRules: [{ merchantBrands: ["menards"], multiplier: 2 }],
    source: "https://www.menards.com/main/credit-services/big-card/c-14304.htm",
    lastReviewed: "2026-07-10",
    notes: "2% rebate on qualifying Menards purchases when promotional financing is not selected. Rebates are issued as Menards merchandise certificates. The current issuer is Capital One, not the roster's Synchrony label."
  },
  "U.S. Bank Altitude Go Secured Card": {
    currency: "CASH", dining: 4, groceries: 2, gas: 2, streaming: 2, "catch-all": 1,
    caps: { dining: 2000 }, capPeriods: { dining: "quarter" },
    source: "https://www.usbank.com/credit-cards/altitude-go-secured-visa-credit-card.html",
    lastReviewed: "2026-07-10",
    notes: "4x points on the first $2,000 in dining purchases each quarter, 2x at eligible grocery stores, gas and EV charging stations, and qualifying streaming services, and 1x otherwise. Points are modeled at 1 cent each."
  },

  // ════════════════════════════════════════════════════════════
  // TD BANK
  // ════════════════════════════════════════════════════════════
  "TD Double Up Credit Card": {
    source: "https://www.td.com/us/en/personal-banking/credit-cards/double-up",
    lastReviewed: "2026-07-27",
    currency: "CASH", "catch-all": 2
  },
  "TD Clear Credit Card": {
    currency: "CASH", "catch-all": 1,
    notes: "No rewards. Low APR card."
  },
  "TD Cash Credit Card": {
    currency: "CASH", dining: 3, groceries: 2, "catch-all": 1
  },
  "Target Circle Credit Card": {
    currency: "CASH", wholesale_clubs: 5, "catch-all": 1,
    notes: "5% off Target purchases (discount). 1% all else."
  },
  "TD Business Solutions Credit Card": { currency: "CASH", "catch-all": 1 },

  // ════════════════════════════════════════════════════════════
  // FNBO
  // ════════════════════════════════════════════════════════════
  "FNBO Evergreen Rewards Visa Card": {
    currency: "CASH", "catch-all": 2,
    aliases: ["Evergreen by FNBO Credit Card"],
    source: "https://www.fnbo.com/personal-banking/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 2% cash back on eligible purchases."
  },
  "FNBO Getaway Rewards Visa Card": {
    currency: "CASH", travel: 3, dining: 3, gas: 3, "catch-all": 1,
    aliases: ["Getaway by FNBO Credit Card"],
    source: "https://www.fnbo.com/personal-banking/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "3x on travel, dining, and gas; 1x otherwise."
  },
  "Evergreen by FNBO Business Credit Card": { currency: "CASH", "catch-all": 2 },
  "Amtrak Guest Rewards Mastercard": {
    currency: "AMTRAK_GUEST_REWARDS", dining: 2, "catch-all": 1,
    bonusRules: [{ merchantBrands: ["amtrak"], multiplier: 2 }],
    source: "https://www.card.fnbo.com/amtrakguestrewards/apply",
    lastReviewed: "2026-07-10",
    notes: "2x on Amtrak travel and dining; 1x otherwise. Includes a 5% points rebate when redeeming for Amtrak travel, which is not added to the earn rate."
  },
  "Amtrak Guest Rewards Preferred Mastercard": {
    currency: "AMTRAK_GUEST_REWARDS", dining: 2, travel: 2, transit: 2, "catch-all": 1,
    bonusRules: [{ merchantBrands: ["amtrak"], multiplier: 3 }],
    source: "https://www.card.fnbo.com/amtrakguestrewards/apply",
    lastReviewed: "2026-07-10",
    notes: "3x on Amtrak travel; 2x dining, travel, transit, and rideshare; 1x otherwise. Includes a 5% points rebate when redeeming for Amtrak travel, which is not added to the earn rate."
  },

  // ════════════════════════════════════════════════════════════
  // GOLDMAN SACHS
  // ════════════════════════════════════════════════════════════
  "Apple Card": { currency: "CASH", "catch-all": 2,
    source: "https://www.apple.com/newsroom/2026/01/chase-to-become-new-issuer-of-apple-card/",
    lastReviewed: "2026-07-10",
    notes: "3% at select merchants via Apple Pay. 2% via Apple Pay everywhere. 1% with physical card. Apple and Chase announced a roughly 24-month issuer transition on January 7, 2026; Goldman Sachs continues to issue and service Apple Card during the transition."
  },
  "My GM Rewards Card": {
    currency: "CASH", "catch-all": 1,
    notes: "Earns GM Rewards points redeemable toward GM vehicles."
  },

  // ════════════════════════════════════════════════════════════
  // HSBC
  // ════════════════════════════════════════════════════════════
  "HSBC Elite Credit Card": { currency: "CASH", travel: 3, "catch-all": 1 },
  "HSBC Premier Credit Card": { currency: "CASH", travel: 3, "catch-all": 1 },

  // ════════════════════════════════════════════════════════════
  // NAVY FEDERAL
  // ════════════════════════════════════════════════════════════
  "cashRewards Credit Card": { currency: "CASH", "catch-all": 1.5, aliases: ["Navy Federal CashRewards Credit Card", "Navy Federal cashRewards Credit Card"] },
  "Platinum Credit Card": { currency: "CASH", "catch-all": 0, aliases: ["Navy Federal Platinum Credit Card"], notes: "Low APR. No rewards." },
  "GO REWARDS Credit Card": { currency: "CASH", dining: 3, "catch-all": 1, aliases: ["Navy Federal GO REWARDS Credit Card"] },
  "More Rewards American Express Card": { currency: "CASH", groceries: 3, gas: 2, "catch-all": 1 },
  "Visa Signature Flagship Rewards Credit Card": { currency: "CASH", travel: 3, "catch-all": 1 },
  "nRewards Secured Credit Card": { currency: "CASH", "catch-all": 1 },

  // ════════════════════════════════════════════════════════════
  // PENFED
  // ════════════════════════════════════════════════════════════
  "PenFed Power Cash Rewards Visa Signature": { currency: "CASH", "catch-all": 2 },
  "PenFed Platinum Rewards Visa Signature": { currency: "CASH", gas: 5, groceries: 3, "catch-all": 1 },
  "PenFed Gold Visa Card": { currency: "CASH", "catch-all": 1, notes: "Low APR. No rewards." },

  // ════════════════════════════════════════════════════════════
  // USAA
  // ════════════════════════════════════════════════════════════
  "USAA Cashback Rewards Plus American Express": { currency: "CASH", "catch-all": 1.5 },
  "USAA Rate Advantage Visa Platinum": { currency: "CASH", "catch-all": 1, notes: "Low APR. No rewards." },
  "USAA Rewards Visa Signature": { currency: "CASH", "catch-all": 1 },

  // ════════════════════════════════════════════════════════════
  // CITIZENS, ELAN, FIFTH THIRD, PNC, TRUIST
  // ════════════════════════════════════════════════════════════
  "Citizens Cash Back Plus World Mastercard": {
    currency: "CASH", dining: 3, groceries: 3, "catch-all": 1.5,
    aliases: ["Citizens Bank Summit World Mastercard", "Citizens Summit World Mastercard"],
    source: "https://www.citizensbank.com/credit-cards/overview.aspx",
    lastReviewed: "2026-07-10",
    notes: "Current Citizens Summit earn structure: 3% unlimited cash back on dining and groceries and 1.5% on all other purchases. Legacy Cash Back Plus name remains the catalog key for portfolio continuity."
  },
  "Citizens Clear Value Mastercard": {
    currency: "CASH", "catch-all": 0,
    aliases: ["Citizens Bank Spring World Mastercard", "Citizens Spring World Mastercard"],
    source: "https://www.citizensbank.com/credit-cards/overview.aspx",
    lastReviewed: "2026-07-10",
    notes: "Current Citizens Spring low-rate card has no rewards. Legacy Clear Value name remains the catalog key for portfolio continuity."
  },
  "Citizens Bank Platinum Card": { currency: "CASH", "catch-all": 1 },
  "Citizens Everyday Business Credit Card": { currency: "CASH", "catch-all": 1.5 },
  "Max Cash Preferred Card": {
    currency: "CASH", "catch-all": 1,
    choiceBonuses: [
      { multiplier: 5, categories: US_BANK_CASH_PLUS_CATEGORIES, capKey: "choice" },
    ],
    caps: { choice: 2000 },
    capPeriods: { choice: "quarter" },
    notes: "5% on two chosen categories (up to $2k/quarter). 1% all else."
  },
  "Everyday Rewards+ Card": { currency: "CASH", "catch-all": 2 },
  "Travel Rewards+ Card": { currency: "CASH", travel: 3, "catch-all": 1 },
  "1.67% Cash/Back Visa": {
    currency: "CASH", "catch-all": 1.67,
    aliases: ["Fifth Third 1.67% Cash/Back Card"],
    source: "https://www.53.com/content/fifth-third/en/personal-banking/bank/credit-cards/fifth-third-cash-back.html",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 1.67% cash back on eligible purchases."
  },
  "Truly Simple Visa": { currency: "CASH", "catch-all": 1, notes: "Low APR card." },
  "Stand By Me Visa": { currency: "CASH", "catch-all": 1 },
  "PNC Cash Rewards Visa": { currency: "CASH", gas: 4, dining: 3, groceries: 2, "catch-all": 1 },
  "PNC Core Visa": { currency: "CASH", "catch-all": 1, notes: "No rewards." },
  "PNC points Visa": { currency: "CASH", "catch-all": 1 },
  "PNC Cash Rewards Visa Signature Business": { currency: "CASH", gas: 4, dining: 3, "catch-all": 1 },
  "PNC points Visa Business": { currency: "CASH", "catch-all": 1 },
  "Truist Enjoy Cash": { currency: "CASH", "catch-all": 1.5 },
  "Truist Enjoy Travel": { currency: "CASH", travel: 3, "catch-all": 1 },
  "Truist Enjoy Beyond": { currency: "CASH", dining: 3, travel: 3, "catch-all": 1 },
  "Truist Future": { currency: "CASH", "catch-all": 1.5 },
  "Truist Business Cash Rewards": { currency: "CASH", "catch-all": 1.5 },
  "Business Rewards Visa": { currency: "CASH", "catch-all": 1 },

  // V6 AUDITED EXPANSION — TIER 1
  "Alliant Cashback Visa Signature Credit Card": {
    currency: "CASH", "catch-all": 1.5,
    aliases: ["Alliant Visa Signature Card"],
    source: "https://www.alliantcreditunion.org/images/uploads/files/CashbackVisaSignatureProgramTermsConditions.pdf",
    lastReviewed: "2026-07-26",
    notes: "Unlimited 1.5% cash back on all eligible purchases per billing cycle. The former 2.5% checking-balance tier and $10,000 billing-cycle cap no longer apply."
  },
  "Amex EveryDay Credit Card": {
    currency: "AMEX_MR", groceries: 2, "catch-all": 1,
    caps: { groceries: 6000 }, capPeriods: { groceries: "year" },
    availability: "grandfathered",
    source: "https://www.americanexpress.com/content/dam/amex/us/rewards/membership-rewards/mr-terms-conditions-june-2026-v2.pdf",
    lastReviewed: "2026-07-18",
    notes: "Closed to new applicants; modeled for existing holders. 2x at U.S. supermarkets on up to $6,000 per year, then 1x. A 20% points bonus after 20 purchases in a billing period is not automatically modeled."
  },
  "Amex EveryDay Preferred Credit Card": {
    currency: "AMEX_MR", groceries: 3, gas: 2, "catch-all": 1,
    caps: { groceries: 6000 }, capPeriods: { groceries: "year" },
    availability: "grandfathered",
    source: "https://www.americanexpress.com/content/dam/amex/us/rewards/membership-rewards/mr-terms-conditions-june-2026-v2.pdf",
    lastReviewed: "2026-07-18",
    notes: "Closed to new applicants; modeled for existing holders. 3x at U.S. supermarkets on up to $6,000 per year, 2x at U.S. gas stations, and 1x otherwise. A 50% points bonus after 30 purchases in a billing period is not automatically modeled."
  },
  "Andrews FCU Titanium Rewards Visa Signature": {
    currency: "CASH", gas: 3, groceries: 3, "catch-all": 1.5,
    aliases: ["Andrews FCU Titanium Rewards"],
    source: "https://www.andrewsfcu.org/credit-cards/titanium-rewards-visa-signature-credit-card",
    lastReviewed: "2026-07-10",
    notes: "3x points at gas pumps and grocery stores and 1.5x on other eligible purchases. Points are modeled at a conservative 1 cent each."
  },
  "Apple FCU Platinum": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.applefcu.org/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "Low-rate card with no rewards program."
  },
  "Apple FCU Signature Rewards": {
    currency: "CASH", gas: 3, groceries: 2, "catch-all": 1,
    source: "https://www.applefcu.org/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "3x points on gas, 2x on groceries, and 1x on other eligible purchases. Points are modeled at a conservative 1 cent each."
  },
  "BECU Cash Back Credit Card": {
    currency: "CASH", "catch-all": 1.5,
    aliases: ["BECU Visa Cash Back Card"],
    source: "https://www.becu.org/everyday-banking/credit-card/low-rate-credit-card",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 1.5% cash back on eligible purchases."
  },
  "BECU Low Rate Credit Card": {
    currency: "CASH", "catch-all": 0,
    aliases: ["BECU Visa Low Rate Card"],
    source: "https://www.becu.org/everyday-banking/credit-card/low-rate-credit-card",
    lastReviewed: "2026-07-10",
    notes: "Low-rate card with no rewards program."
  },
  "BMO Cash Back Credit Card": {
    currency: "CASH", "catch-all": 1,
    aliases: ["BMO Cash Back Mastercard"],
    bonusRules: [
      { categories: ["streaming"], multiplier: 5, capKey: "quarterly_bonus" },
      { categories: ["gas", "groceries"], multiplier: 3, capKey: "quarterly_bonus" },
    ],
    caps: { quarterly_bonus: 1500 }, capPeriods: { quarterly_bonus: "quarter" },
    source: "https://www.bmo.com/en-us/main/personal/credit-cards/",
    lastReviewed: "2026-07-10",
    notes: "5% on eligible streaming, cable, and satellite services and 3% on gas, EV charging, and groceries on the first $1,500 in combined bonus-category purchases each calendar quarter; 1% otherwise."
  },
  "BMO Wealth Management Credit Card": {
    currency: "CASH", dining: 4, travel: 3, transit: 2, "catch-all": 1,
    aliases: ["BMO Wealth Management Mastercard"],
    bonusRules: [directAirlineBonus([], 5)],
    caps: { dining: 4000, travel: 4000, transit: 4000 },
    capPeriods: { dining: "quarter", travel: "quarter", transit: "quarter" },
    source: "https://www.bmo.com/en-ca/main/privatewealth/services/cross-border/us-credit-card/",
    lastReviewed: "2026-07-10",
    notes: "For eligible BMO Private Wealth clients. 5x airfare, 4x dining, 3x hotels, 2x personal transportation, and 1x otherwise, each bonus category capped at $4,000 per calendar quarter. Points are modeled at 1 cent each."
  },
  "Air France KLM Visa Signature Credit Card": {
    currency: "FLYING_BLUE", dining: 3, "catch-all": 1.5,
    aliases: ["Air France KLM World Elite Mastercard"],
    bonusRules: [airlineBonus(["airfrance", "klm"], 3)],
    source: "https://www.bankofamerica.com/credit-cards/products/air-france-credit-card/",
    lastReviewed: "2026-07-18",
    notes: "3x Flying Blue miles on eligible Air France, KLM, and SkyTeam purchases and dining; 1.5x on other eligible purchases. The current issuer product is Visa Signature, not the roster's former Mastercard name."
  },
  "Atmos Rewards Summit Visa Infinite Credit Card": {
    currency: "ALASKA_MILES", dining: 3, "catch-all": 1,
    aliases: ["Alaska Airlines Summit Credit Card"],
    bonusRules: [airlineBonus(["alaska_airlines", "hawaiian_airlines"], 3)],
    source: "https://www.bankofamerica.com/credit-cards/products/alaska-airlines-infinite-credit-card/",
    lastReviewed: "2026-07-10",
    notes: "3x Atmos points on eligible Alaska Airlines and Hawaiian Airlines purchases, dining, and purchases made outside the U.S.; 1x otherwise. Foreign-transaction earn cannot be inferred from a domestic merchant category."
  },
  "Allways Rewards Visa Card": {
    currency: "CASH", dining: 2, "catch-all": 1,
    aliases: ["Allegiant World Mastercard"],
    bonusRules: [airlineBonus(["allegiant"], 3)],
    source: "https://www.bankofamerica.com/credit-cards/products/allegiant-credit-card/",
    lastReviewed: "2026-07-10",
    notes: "3x Allways points on eligible Allegiant purchases, 2x dining, and 1x otherwise. Points redeem at a fixed 1 cent toward Allegiant travel and are modeled as cash-equivalent."
  },
  "Norwegian Cruise Line World Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      travelBrandBonus(["norwegiancruise"], 3),
      travelTypeBonus(["airline", "hotel"], 2),
    ],
    source: "https://www.bankofamerica.com/credit-cards/products/norwegian-cruise-lines-credit-card/",
    lastReviewed: "2026-07-10",
    notes: "3x WorldPoints on eligible Norwegian Cruise Line purchases, 2x eligible air and hotel purchases, and 1x otherwise. Cash-equivalent redemption is modeled at 1 cent per point."
  },
  "Royal ONE Visa Signature Credit Card": {
    currency: "CASH", groceries: 2, gas: 2, "catch-all": 1,
    aliases: ["Royal Caribbean Visa Signature Card"],
    bonusRules: [travelBrandBonus(["royal_caribbean", "celebrity_cruises", "silversea"], 3)],
    source: "https://www.bankofamerica.com/credit-cards/products/royal-one-credit-card/",
    lastReviewed: "2026-07-10",
    notes: "3x MyCruise points with Royal Caribbean, Celebrity Cruises, and Silversea; 2x groceries, gas, and EV charging; 1x otherwise. Points are modeled at their standard 1 cent cruise-redemption value."
  },
  "Royal ONE Plus Visa Signature Credit Card": {
    currency: "CASH", dining: 2, groceries: 2, gas: 2, "catch-all": 1,
    bonusRules: [
      travelBrandBonus(["royal_caribbean", "celebrity_cruises", "silversea"], 4),
      directTravelTypeBonus(["airline", "hotel"], 2),
    ],
    source: "https://www.bankofamerica.com/credit-cards/products/royal-one-credit-card/",
    lastReviewed: "2026-07-13",
    notes: "4x on eligible Royal Caribbean, Celebrity Cruises, and Silversea purchases. 2x on eligible airline, hotel, dining, grocery, gas, and EV charging purchases; EV charging is modeled as gas. 1x all else."
  },
  "Emirates Skywards Premium World Elite Mastercard": {
    currency: "EMIRATES_SKYWARDS", travel: 2, "catch-all": 1,
    bonusRules: [airlineBonus(["emirates"], 3)],
    source: "https://www.emirates.com/us/english/skywards/partners/barclays/",
    lastReviewed: "2026-07-10",
    notes: "3x Skywards miles on eligible Emirates purchases, 2x eligible travel, and 1x otherwise. Issued by Barclays."
  },
  "Emirates Skywards Rewards World Elite Mastercard": {
    currency: "EMIRATES_SKYWARDS", travel: 2, "catch-all": 1,
    bonusRules: [airlineBonus(["emirates"], 3)],
    source: "https://www.emirates.com/us/english/skywards/partners/barclays/",
    lastReviewed: "2026-07-10",
    notes: "3x Skywards miles on eligible Emirates purchases, 2x eligible travel, and 1x otherwise. Issued by Barclays."
  },
  "Miles & More World Elite Mastercard": {
    currency: "MILES_AND_MORE", "catch-all": 1,
    bonusRules: [airlineBonus(["lufthansa"], 2)],
    source: "https://www.miles-and-more.com/content/campaigns/mam-web/en/prod-cc-countrybenefits/pos--us/en-slide.tandt.html",
    lastReviewed: "2026-07-10",
    notes: "2x miles on tickets purchased directly from participating Miles & More airline partners and 1x otherwise. Issued by Barclays."
  },
  "Priceline VIP Rewards Visa Card": {
    currency: "CASH", dining: 2, gas: 2, "catch-all": 1,
    bonusRules: [travelBrandBonus(["priceline"], 5)],
    source: "https://press.priceline.com/barclays-and-priceline-introduce-the-priceline-vip-rewards-visa-card/",
    lastReviewed: "2026-07-10",
    notes: "5x points on eligible Priceline bookings and cruises, 2x gas and restaurants, and 1x otherwise. Points are modeled at their standard 1 cent statement-credit value. Issued by Barclays."
  },
  "Bilt Blue Card": {
    currency: "BILT", "catch-all": 1,
    source: "https://support.biltrewards.com/hc/en-us/articles/42897766682381-Bilt-Card-2-0-Program-Overview",
    lastReviewed: "2026-07-10",
    notes: "1x Bilt points on everyday purchases plus 4% Bilt Cash. Housing payments can earn up to 1x points under the selected housing-reward option; housing and Bilt Cash are not automatically modeled as ordinary purchase yield."
  },
  "Bilt Obsidian Card": {
    currency: "BILT", travel: 2, "catch-all": 1,
    choiceBonuses: [{ multiplier: 3, categories: ["dining", "groceries"], capKey: "chosen_category" }],
    caps: { chosen_category: 25000 }, capPeriods: { chosen_category: "year" },
    source: "https://support.biltrewards.com/hc/en-us/articles/42897766682381-Bilt-Card-2-0-Program-Overview",
    lastReviewed: "2026-07-10",
    notes: "Choose dining or grocery for 3x annually (grocery capped at $25,000 per year), plus 2x travel and 1x otherwise, with 4% Bilt Cash on everyday spend. The shared choice cap is conservative for dining."
  },
  "Bilt Palladium Card": {
    currency: "BILT", "catch-all": 2,
    source: "https://support.biltrewards.com/hc/en-us/articles/42897766682381-Bilt-Card-2-0-Program-Overview",
    lastReviewed: "2026-07-10",
    notes: "2x Bilt points plus 4% Bilt Cash on everyday purchases. Housing payments can earn up to 1x points under the selected housing-reward option; housing and Bilt Cash are not automatically modeled as ordinary purchase yield."
  },
  "Fifth Third 1% Cash/Back Card": {
    currency: "CASH", "catch-all": 1,
    source: "https://www.53.com/content/fifth-third/en/personal-banking/bank/credit-cards/fifth-third-one-percent-cash-back.html",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 1% cash back on eligible purchases."
  },
  "Fifth Third Preferred Cash/Back Card": {
    currency: "CASH", "catch-all": 2,
    source: "https://www.53.com/content/fifth-third/en/personal-banking/bank/credit-cards/fifth-third-preferred-cash-back.html",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 2% cash back for eligible Fifth Third Preferred Banking clients."
  },
  "Fifth Third Private Bank Card": {
    currency: "CASH", "catch-all": 2,
    source: "https://www.53.com/content/fifth-third/en/media-center/press-releases/2022/press-release-2022-11-08.html",
    lastReviewed: "2026-07-10",
    notes: "2% cash back for eligible Fifth Third Private Bank clients."
  },
  "First Citizens Rewards Visa": {
    currency: "CASH", gas: 3, streaming: 3, groceries: 2, drugstores: 2, "catch-all": 1,
    source: "https://www.firstcitizens.com/personal/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "3x points on gas and select streaming services, 2x groceries and drugstores, and 1x otherwise. Points are modeled at a conservative 1 cent each."
  },
  "First Citizens Smart Option Visa": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.firstcitizens.com/personal/credit-cards/low-interest",
    lastReviewed: "2026-07-10",
    notes: "Low-interest card with no rewards program."
  },
  "Huntington Cashback Credit Card": {
    currency: "CASH", "catch-all": 1.5,
    source: "https://www.huntington.com/Personal/credit-card/cash-back-card",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 1.5% cash back on eligible purchases."
  },
  "Huntington Voice Credit Card": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.huntington.com/Personal/credit-card",
    lastReviewed: "2026-07-10",
    notes: "Low-rate Voice card with no rewards program. Distinct from the Voice Rewards card."
  },
  "Huntington Voice Rewards Credit Card": {
    currency: "CASH", "catch-all": 1,
    aliases: ["Huntington Voice Credit Card Rewards"],
    choiceBonuses: [{ multiplier: 3, categories: ["groceries", "gas", "home_improvement", "online_shopping", "travel", "dining", "utilities", "wholesale_clubs"], capKey: "choice" }],
    caps: { choice: 2000 }, capPeriods: { choice: "quarter" },
    source: "https://www.huntington.com/Personal/credit-card/voice-rewards-credit-card",
    lastReviewed: "2026-07-10",
    notes: "3x in one selected category on up to $2,000 in spend per quarter and 1x otherwise. Points redeem at 1 cent each."
  },
  "Huntington Voice Business Credit Card": {
    currency: "CASH", "catch-all": 1,
    choiceBonuses: [{ multiplier: 4, categories: ["gas", "home_improvement", "travel", "dining", "utilities", "shipping"], capKey: "choice" }],
    caps: { choice: 7000 }, capPeriods: { choice: "quarter" },
    source: "https://www.huntington.com/SmallBusiness/voice-business-credit-card",
    lastReviewed: "2026-07-10",
    notes: "4% cash back in one selected business category on up to $7,000 in spend per quarter and 1% otherwise."
  },
  "KeyBank Key2More Rewards Credit Card": {
    currency: "CASH", "catch-all": 1,
    source: "https://www.key.com/personal/credit-cards/key2more-credit-card.html",
    lastReviewed: "2026-07-10",
    notes: "Earns 5 points per dollar, modeled as 1% cash-equivalent based on KeyBank's published 100,000-point = $200 business-card value. Monthly spend bonuses can lift points earned by 25% or 50% and are not automatically modeled."
  },
  "KeyBank Latitude Credit Card": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.key.com/personal/credit-cards/compare-credit-cards.html",
    lastReviewed: "2026-07-10",
    notes: "Low-rate card with no rewards program."
  },
  "KeyBank Business Rewards Mastercard": {
    currency: "CASH", gas: 2, dining: 2, travel: 2, utilities: 2, "catch-all": 1,
    source: "https://www.key.com/content/dam/kco/documents/personal/rewards-point-guide_pdf.pdf",
    lastReviewed: "2026-07-10",
    notes: "5 base points plus 5 additional points per dollar on eligible gas, restaurant, telecommunications, and travel purchases; modeled as 2% cash-equivalent in bonus categories and 1% otherwise."
  },
  "M&T Visa Credit Card with Rewards": {
    currency: "CASH", "catch-all": 1,
    source: "https://www.mtb.com/personal-banking/credit-cards/bank-rewards-card-faqs",
    lastReviewed: "2026-07-10",
    notes: "1 point per dollar on eligible purchases, redeemable for cash back at 1 cent per point."
  },
  "M&T Visa Signature Credit Card": {
    currency: "CASH", "catch-all": 1.5,
    source: "https://www.mtb.com/personal-banking/credit-cards/bank-rewards-card-faqs",
    lastReviewed: "2026-07-10",
    notes: "1.5 points per dollar on eligible purchases, redeemable for cash back at 1 cent per point."
  },
  "M&T Business Credit Card": {
    currency: "CASH", "catch-all": 1.5,
    source: "https://www.mtb.com/personal-banking/credit-cards/bank-rewards-card-faqs",
    lastReviewed: "2026-07-10",
    notes: "M&T Business Rewards earns 1.5 points per dollar on eligible purchases, redeemable for cash back at 1 cent per point."
  },
  "Mission Lane Cash Back Visa": {
    currency: "CASH", "catch-all": 1,
    source: "https://support.missionlane.com/hc/en-us/articles/360062111453-Earn-1-Cash-Back",
    lastReviewed: "2026-07-10",
    notes: "Named Cash Back Visa program earns 1% on qualifying purchases. Mission Lane also publishes offer-specific 1.5%, 2%, and 3% programs; users with those offers should customize the rate."
  },
  "Mission Lane Visa Credit Card": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.missionlane.com/legal/cardholder-agreements",
    lastReviewed: "2026-07-10",
    notes: "Base Mission Lane Visa has offer-specific terms and no universal rewards rate. Modeled with no rewards; use the Cash Back Visa entry or customize when the account has a published cash-back offer."
  },
  "PNC Spend Wise Visa Credit Card": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.pnc.com/en/personal-banking/banking/credit-cards.html",
    lastReviewed: "2026-07-10",
    notes: "Low-interest card with no rewards program."
  },
  "Regions Cash Rewards Visa Signature": {
    currency: "CASH", "catch-all": 1.5,
    source: "https://www.regions.com/personal-banking/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 1.5% cash back on qualifying purchases."
  },
  "Regions Life Visa Credit Card": {
    currency: "CASH", "catch-all": 0,
    source: "https://www.regions.com/personal-banking/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "Low-rate card with no base rewards program; activated Regions Offers are separate merchant offers."
  },
  "Regions Prestige Visa Signature": {
    currency: "CASH", dining: 3, gas: 2, groceries: 2, "catch-all": 1,
    source: "https://www.regions.com/personal-banking/credit-cards",
    lastReviewed: "2026-07-10",
    notes: "3% cash back on dining and entertainment, 2% on gas and groceries, and 1% otherwise. Relationship Rewards Multiplier eligibility is not automatically modeled."
  },
  "Santander Sphere": {
    currency: "CASH", "catch-all": 1,
    availability: "grandfathered",
    source: "https://www.santanderbank.com/card-agreement-sphere",
    lastReviewed: "2026-07-18",
    notes: "Not shown as open to new applicants; modeled for existing holders at 1 reward point per dollar. No welcome offer."
  },
  "Santander Ultimate Cash Back": {
    currency: "CASH", "catch-all": 1.5,
    source: "https://www.santanderbank.com/personal/credit-card",
    lastReviewed: "2026-07-10",
    notes: "3% cash back during the first 12 months on up to $20,000 in qualifying purchases, then unlimited 1.5%. Modeled at the durable 1.5% rate to avoid overstating established accounts."
  },
  "SchoolsFirst FCU Inspire Mastercard": {
    currency: "CASH", "catch-all": 0,
    aliases: ["SchoolsFirst Inspire Mastercard"],
    source: "https://www.schoolsfirstfcu.org/products/credit-cards-personal-loans/credit-cards/inspire-mastercard/",
    lastReviewed: "2026-07-10",
    notes: "Low-rate credit-building card with no rewards program."
  },
  "SchoolsFirst FCU Rewards Mastercard": {
    currency: "CASH", "catch-all": 1.5,
    aliases: ["SchoolsFirst Rewards Mastercard"],
    source: "https://www.schoolsfirstfcu.org/products/member-rewards-program/member-rewards/",
    lastReviewed: "2026-07-10",
    notes: "1.5 points per dollar on eligible purchases. Points are modeled conservatively at 1 cent each."
  },
  "OnePay CashRewards World Mastercard": {
    currency: "CASH", "catch-all": 1.5,
    aliases: ["OnePay Walmart Mastercard", "OnePay Walmart Credit Card"],
    bonusRules: [{ merchantBrands: ["walmart"], multiplier: 3 }],
    source: "https://www.onepay.com/credit-card",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 3% cash back at Walmart and 1.5% elsewhere. Eligible Walmart+ members earn 5% at Walmart; the catalog models the unconditional 3% Walmart rate. Issued by Synchrony, not Wells Fargo."
  },
  "Fred Meyer Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["fredmeyer"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Fred Meyer and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled."
  },
  "Fry's Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["frysfood"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Fry's and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled."
  },
  "Harris Teeter Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["harristeeter"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Harris Teeter and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled."
  },
  "King Soopers Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["kingsoopers"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at King Soopers and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled."
  },
  "Mariano's Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["marianos"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Mariano's and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled."
  },
  "Smith's Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["smithsfood"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Smith's and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled."
  },
  "Pick 'n Save Rewards World Elite Mastercard": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [{ merchantBrands: ["picknsave"], multiplier: 2 }],
    source: "https://www.usbank.com/about-us-bank/company-blog/article-library/us-bank-and-kroger-co-offer-new-credit-card-rewards-and-fuel-discounts.html",
    lastReviewed: "2026-07-10",
    notes: "2% at Pick 'n Save and 1% otherwise. Also earns 5% on mobile-wallet purchases on the first $3,000 each calendar year; payment-method eligibility is not automatically modeled."
  },
  "Upgrade Cash Rewards Visa": {
    currency: "CASH", "catch-all": 1.5,
    source: "https://www.upgrade.com/upgrade-card/cash-rewards/",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 1.5% cash back on eligible purchases when those purchases are repaid."
  },
  "Upgrade Triple Cash Rewards Visa": {
    currency: "CASH", home_improvement: 3, drugstores: 3, "catch-all": 1,
    source: "https://www.upgrade.com/upgrade-card/triple-cash/",
    lastReviewed: "2026-07-10",
    notes: "3% cash back on eligible home, auto, and health purchases and 1% otherwise, earned when purchases are repaid. Home improvement and drugstores are modeled; other qualifying health and auto MCCs may require a custom override."
  },

  // ════════════════════════════════════════════════════════════
  // OTHER / FINTECH
  // ════════════════════════════════════════════════════════════
  "Fidelity Rewards Visa Signature Card": { currency: "CASH", "catch-all": 2 },
  "Robinhood Gold Card": { currency: "CASH", "catch-all": 3 },
  "X1 Card": {
    currency: "CASH",
    "catch-all": 1.5,
    availability: "grandfathered",
    source: "https://x1creditcard.com/legal/reward-terms",
    lastReviewed: "2026-07-10",
    notes: "Closed to new applicants. Existing accounts earn a flat 1.5x on eligible purchases effective November 21, 2025; purchase boosts were eliminated.",
  },
  "Sofi Credit Card": {
    currency: "CASH", "catch-all": 2,
    aliases: ["SoFi Credit Card", "SoFi Unlimited 2% Credit Card"],
    source: "https://support.sofi.com/hc/en-us/articles/28628631867149-What-credit-cards-does-SoFi-offer",
    lastReviewed: "2026-07-10",
    notes: "Unlimited 2% cash back on eligible purchases. SoFi currently offers this product by email invitation rather than general application; existing cardholders remain supported. The separate 3% SoFi Travel rate is not automatically modeled."
  },
  "SoFi Smart Card": {
    currency: "CASH", groceries: 5, "catch-all": 0,
    aliases: ["SoFi Smart Card (charge)"],
    source: "https://www.sofi.com/smart-card/",
    lastReviewed: "2026-07-10",
    notes: "Secured credit card earning unlimited 5% cash back at eligible grocery stores. SoFi does not publish a base earn rate outside groceries, so other purchases are modeled at 0%."
  },
  "BlockFi Rewards Visa Signature Card": {
    currency: "CASH",
    "catch-all": 1.5,
    cardStatus: "discontinued",
    source: "https://blockfi.com/wp-content/uploads/2023/08/BlockFi_Rewards_Program_and_Crypto_Account_Terms_and_Conditions_-FINAL-.pdf",
    retirementSource: "https://blockfi.com/blockfi-platform-shutdown/",
    lastReviewed: "2026-07-26",
    notes: "Official historical terms preserve the legacy 1.5 rewards-per-dollar rate, and BlockFi's shutdown notice proves the platform is retired. The exact card-suspension day remains historical evidence debt, so no unsupported discontinuation date is encoded. This key remains only for old portfolio resolution.",
  },
  "Gemini Credit Card": { currency: "CASH", dining: 3, groceries: 2, "catch-all": 1, notes: "Rewards paid in crypto." },
  "Crypto.com Visa Card": { currency: "CASH", "catch-all": 1, notes: "Up to 5% in CRO based on staking tier." },
  "Coinbase Card": { currency: "CASH", "catch-all": 1, notes: "Debit card with crypto rewards." },
  "Nexo Card": {
    currency: "CASH", "catch-all": 2,
    cardStatus: "discontinued",
    discontinuedAt: "2022-12-05",
    source: "https://nexo.com/blog/nexo-announces-gradual-departure-from-the-united-states",
    lastReviewed: "2026-07-10",
    notes: "Not available in the United States after Nexo began phasing out all U.S. products and services in December 2022. The legacy key remains for old portfolio resolution."
  },
  "Petal 1 Visa Credit Card": { currency: "CASH", "catch-all": 1, notes: "No rewards initially. Cashback unlocks with on-time payments." },
  "Petal 2 Visa Credit Card": { currency: "CASH", "catch-all": 1, notes: "1% to 1.5% back with on-time payments." },
  "Tomo Credit Card": { currency: "CASH", "catch-all": 1 },
  "Deserve EDU Mastercard": { currency: "CASH", "catch-all": 1 },
  "Chime Credit Builder Visa Secured Credit Card": {
    currency: "CASH", "catch-all": 0,
    aliases: ["Chime Card", "Chime Credit Card"],
    choiceBonuses: [{ multiplier: 2, categories: ["utilities", "streaming", "groceries", "gas", "travel", "dining"] }],
    source: "https://www.chime.com/credit/chime-card/",
    lastReviewed: "2026-07-10",
    notes: "Current Chime Card is secured. Chime Plus earns 2% cash back in one chosen monthly category with qualifying direct deposits; Chime Prime earns 5%. Modeled conservatively at the broadly attainable 2% tier, with no base cash back outside the selected category."
  },
  "Varo Believe Secured Credit Card": { currency: "CASH", "catch-all": 1, notes: "Credit-building card. No rewards." },
  "Cred.ai Guaranty Card": { currency: "CASH", "catch-all": 1 },
  // Business Fintech
  "Brex Card": { currency: "CASH", travel: 4, dining: 3, online_shopping: 2, "catch-all": 1, aliases: ["Brex Corporate Card"], notes: "Corporate card. Multipliers vary by Brex plan." },
  "Ramp Card": { currency: "CASH", "catch-all": 1.5, aliases: ["Ramp Corporate Card"], notes: "Corporate card with 1.5% back." },
  "Divvy Corporate Card": { currency: "CASH", "catch-all": 1, notes: "Corporate expense card. Rewards depend on payment schedule." },
};

function normalizeCatalogCardName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\bbiz\b/g, " business ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(credit card|card)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveCatalogCardKey(name, options = {}) {
  if (REWARDS_CATALOG[name] && !REWARDS_CATALOG[name]?.abstract) return name;

  const normalizedName = normalizeCatalogCardName(name);
  if (!normalizedName) return null;

  const knownIdentity = resolveKnownCardProductIdentity({
    name,
    institution: options?.institution || options?.issuer,
  });
  if (knownIdentity?.catalogKey && REWARDS_CATALOG[knownIdentity.catalogKey]) return knownIdentity.catalogKey;

  const alias = CARD_CATALOG_ALIASES[normalizedName];
  if (alias && REWARDS_CATALOG[alias]) return alias;

  const catalogKeys = Object.keys(REWARDS_CATALOG).filter((key) => !REWARDS_CATALOG[key]?.abstract);
  const exactNormalized = catalogKeys.find((key) => normalizeCatalogCardName(key) === normalizedName);
  if (exactNormalized) return exactNormalized;

  const variantAlias = catalogKeys.find((key) =>
    Array.isArray(REWARDS_CATALOG[key]?.aliases) &&
    REWARDS_CATALOG[key].aliases.some((candidate) => normalizeCatalogCardName(candidate) === normalizedName)
  );
  if (variantAlias) return variantAlias;

  const partialMatches = catalogKeys
    .map((key) => ({ key, normalizedKey: normalizeCatalogCardName(key) }))
    .filter(({ normalizedKey }) => {
      if (!normalizedKey || normalizedName.length < 8) return false;
      const isContained = normalizedKey.includes(normalizedName) || normalizedName.includes(normalizedKey);
      if (!isContained) return false;
      const shorterName = normalizedKey.length <= normalizedName.length ? normalizedKey : normalizedName;
      const shorterTokens = shorterName.split(" ").filter(Boolean);
      if (shorterTokens.length < 2 || AMBIGUOUS_PARTIAL_CATALOG_NAMES.has(shorterName)) return false;
      const longerName = normalizedKey.length > normalizedName.length ? normalizedKey : normalizedName;
      const shorterTokenSet = new Set(shorterTokens);
      const extraTokens = longerName.split(" ").filter((token) => token && !shorterTokenSet.has(token));
      return !extraTokens.some((token) => CARD_FAMILY_VARIANT_TOKENS.has(token));
    })
    .sort((a, b) => {
      const aDelta = Math.abs(a.normalizedKey.length - normalizedName.length);
      const bDelta = Math.abs(b.normalizedKey.length - normalizedName.length);
      if (aDelta !== bDelta) return aDelta - bDelta;
      return a.normalizedKey.length - b.normalizedKey.length;
    });

  return partialMatches[0]?.key || null;
}

function resolveCatalogRulesByKey(catalogKey, visited = new Set()) {
  if (!catalogKey || visited.has(catalogKey)) return null;
  const rules = REWARDS_CATALOG[catalogKey];
  if (!rules || typeof rules !== "object") return null;
  visited.add(catalogKey);
  if (!rules.variantOf) return { ...rules };
  const parentKey = REWARDS_CATALOG[rules.variantOf] ? rules.variantOf : resolveCatalogCardKey(rules.variantOf);
  const parentRules = resolveCatalogRulesByKey(parentKey, visited);
  return parentRules ? { ...parentRules, ...rules } : { ...rules };
}

export function getResolvedCatalogCard(cardNameOrKey) {
  const cardKey = resolveCatalogCardKey(cardNameOrKey);
  if (!cardKey) return null;
  const rules = resolveCatalogRulesByKey(cardKey);
  return rules ? { cardKey, rules } : null;
}

export function getCardCatalogDefaults(cardNameOrKey) {
  const resolved = getResolvedCatalogCard(cardNameOrKey);
  if (!resolved) return { annualFee: null, pointValuation: null, variantOf: null };
  return {
    annualFee: Number.isFinite(Number(resolved.rules.annualFee)) ? Number(resolved.rules.annualFee) : null,
    pointValuation: Number.isFinite(Number(resolved.rules.pointValuation)) ? Number(resolved.rules.pointValuation) : null,
    variantOf: resolved.rules.variantOf || null,
  };
}

export function getCatalogCardInheritanceKeys(cardNameOrKey) {
  const cardKey = resolveCatalogCardKey(cardNameOrKey);
  if (!cardKey) return [];
  const keys = [];
  const visited = new Set();
  let currentKey = cardKey;
  while (currentKey && !visited.has(currentKey)) {
    visited.add(currentKey);
    keys.push(currentKey);
    const rules = REWARDS_CATALOG[currentKey];
    const next = rules?.artFallback || rules?.variantOf;
    currentKey = next && REWARDS_CATALOG[next] ? next : null;
  }
  return keys;
}

export function isRewardsCatalogCardDiscontinued(name) {
  return getResolvedCatalogCard(name)?.rules?.cardStatus === "discontinued";
}

/**
 * Returns the expected multiplier and TRUE monetary yield for a card and category.
 * @param {string} cardName The name of the card.
 * @param {string} category The predicted purchase category.
 * @param {object} customValuations Optional user overrides for cents-per-point.
 */
export function getCardMultiplier(cardName, category, customValuations = {}, options = {}) {
  const name = String(cardName || "").trim();
  const merchantProfile = options?.merchantIdentity || inferMerchantIdentity({
    merchantId: options?.merchantId,
    merchantName: options?.merchantName,
    description: options?.description,
    category: options?.merchantCategory || category,
    subcategory: options?.merchantSubcategory || "",
    mcc: options?.merchantMcc,
    website: options?.merchantWebsite,
  });
  const resolvedCategory = resolveRewardCategoryForMerchant(category, merchantProfile);
  const applyRateOverride = (rewardInfo, normalizedCategory) => {
    const rawOverride = options?.card?.rewardRateOverrides?.[normalizedCategory] ?? options?.card?.rewardRateOverrides?.["catch-all"];
    const hasOverride = rawOverride !== null && rawOverride !== undefined && String(rawOverride).trim() !== "";
    const parsedOverride = Number(rawOverride);
    if (!hasOverride || !Number.isFinite(parsedOverride)) return rewardInfo;
    const overrideMultiplier = Math.round(Math.max(0, Math.min(20, parsedOverride)) * 100) / 100;
    const effectiveYield = parseFloat((overrideMultiplier * rewardInfo.cpp).toFixed(2));
    return {
      ...rewardInfo,
      multiplier: overrideMultiplier,
      effectiveYield,
      cap: null,
      capPeriod: null,
      issuerBoostApplied: false,
      issuerBoostTier: null,
      rateOverrideApplied: true,
    };
  };

  const resolveMultiplier = (cardRules, cat, catalogKey) => {
    const normalizedCategory = normalizeRewardCategory(cat);
    let isFlexible = false;
    let potentialMax = null;
    let base = cardRules["catch-all"] ?? 1;
    let multiplier = cardRules[cat];
    let currency = cardRules.currency || "CASH";
    let capDetails = { cap: null, capPeriod: null };
    let capKey = null;
    let rotatingApplied = false;
    let choiceBonusApplied = false;
    let highestSpendApplied = false;
    let issuerBoost = null;
    let rateOverrideApplied = false;

    if (cardRules.rotating && catalogKey) {
      const activeCategories = getActiveRotatingCategories(options?.card, catalogKey, options);
      if (activeCategories.has(normalizedCategory)) {
        multiplier = cardRules.rotating;
        capDetails = resolveCapDetails(cardRules, "rotating");
        capKey = "rotating";
        rotatingApplied = true;
      }
    }

    if (Array.isArray(cardRules.choiceBonuses) && cardRules.choiceBonuses.length > 0) {
      const selectedCategories = getSelectedBonusCategories(options?.card, catalogKey, options);
      for (const rule of cardRules.choiceBonuses) {
        const ruleCategories = collectCategories(rule.categories);
        const categoryIsEligible = ruleCategories.size === 0 || ruleCategories.has(normalizedCategory);
        if (!categoryIsEligible || !selectedCategories.has(normalizedCategory)) continue;
        if (typeof rule.multiplier === "number" && rule.multiplier > (multiplier || base)) {
          multiplier = rule.multiplier;
        }
        capDetails = resolveCapDetails(cardRules, rule.capKey || "choice");
        capKey = rule.capKey || "choice";
        choiceBonusApplied = true;
      }
    }

    if (cardRules["highest-spend"]) {
      isFlexible = true;
      potentialMax = cardRules["highest-spend"];
      const activeHighestSpendCategories = getActiveHighestSpendCategories(options?.card, options);
      const eligibleHighestSpendCategories = collectCategories(cardRules.highestSpendCategories);
      const categoryIsEligibleForHighestSpend =
        eligibleHighestSpendCategories.size === 0 || eligibleHighestSpendCategories.has(normalizedCategory);
      highestSpendApplied = categoryIsEligibleForHighestSpend && activeHighestSpendCategories.has(normalizedCategory);
      if (highestSpendApplied && cardRules["highest-spend"] > (multiplier || base)) {
        multiplier = cardRules["highest-spend"];
      }
      if (!multiplier) multiplier = base;
      if (highestSpendApplied) {
        capDetails = resolveCapDetails(cardRules, "highest-spend");
        capKey = "highest-spend";
      } else if (capDetails.cap == null) {
        capDetails = resolveCapDetails(cardRules, "highest-spend");
        capKey = "highest-spend";
      }
    } else {
      if (!multiplier) multiplier = base;
      if (capDetails.cap == null) {
        capDetails = resolveCapDetails(cardRules, cat);
        capKey = cat;
      }
    }

    if (Array.isArray(cardRules.bonusRules) && cardRules.bonusRules.length > 0) {
      for (const rule of cardRules.bonusRules) {
        if (!matchesBonusRule(rule, cat, merchantProfile)) continue;
        if (typeof rule.multiplier === "number" && rule.multiplier > multiplier) {
          multiplier = rule.multiplier;
        }
        if (rule.capKey) {
          const nextCapDetails = resolveCapDetails(cardRules, rule.capKey);
          if (nextCapDetails.cap != null) {
            capDetails = nextCapDetails;
            capKey = rule.capKey;
          }
        }
      }
    }

    const rawOverride = options?.card?.rewardRateOverrides?.[normalizedCategory] ?? options?.card?.rewardRateOverrides?.["catch-all"];
    const parsedOverride = Number(rawOverride);
    if (Number.isFinite(parsedOverride) && parsedOverride > 0) {
      multiplier = parsedOverride;
      rateOverrideApplied = true;
    } else {
      issuerBoost = resolveIssuerBoost({
        cardName: catalogKey,
        category: normalizedCategory,
        merchantProfile,
        settings: options?.issuerBoosts || getActiveIssuerBoosts(),
      });
      if (issuerBoost) {
        multiplier = parseFloat((multiplier * issuerBoost.factor).toFixed(4));
        if (issuerBoost.cap != null) {
          capDetails = { cap: issuerBoost.cap, capPeriod: issuerBoost.capPeriod };
          capKey = issuerBoost.capKey;
        }
      }
    }

    // Calculate effective yield based on point valuation
    const activeCPP = customValuations[currency] !== undefined ? customValuations[currency] : (cardRules.pointValuation ?? VALUATIONS[currency] ?? 1.0);
    const effectiveYield = parseFloat((multiplier * activeCPP).toFixed(2));

    return applyRateOverride({
      multiplier,
      effectiveYield,
      isFlexible,
      potentialMax,
      base,
      currency,
      cap: capDetails.cap,
      capPeriod: capDetails.capPeriod,
      capKey: isFlexible ? "highest-spend" : (capKey || cat),
      cpp: activeCPP,
      notes: cardRules.notes || null,
      rotating: rotatingApplied ? cardRules.rotating || null : null,
      choiceBonus: choiceBonusApplied ? multiplier : null,
      highestSpendActive: highestSpendApplied,
      mobileWallet: cardRules.mobileWallet || null,
      merchantBrand: merchantProfile.merchantBrand,
      merchantType: merchantProfile.merchantType,
      travelPortalBrand: merchantProfile.travelPortalBrand,
      issuerBoostApplied: Boolean(issuerBoost),
      issuerBoostTier: issuerBoost?.tierLabel || null,
      rateAttribution: formatIssuerBoostAttribution(effectiveYield, issuerBoost),
      rateOverrideApplied,
    }, normalizedCategory);
  };

  const match = resolveCatalogCardKey(name, options?.card || options);
  if (match) {
    return resolveMultiplier(resolveCatalogRulesByKey(match), resolvedCategory, match);
  }

  // Flat-rate fallback heuristics — flat cards earn their rate on ALL categories
  const lowerName = name.toLowerCase();
  if (lowerName.includes("double") || lowerName.includes("active cash") || lowerName.includes("fidelity") || lowerName.includes("apple")) {
    return applyRateOverride({ multiplier: 2, effectiveYield: 2.0, isFlexible: false, potentialMax: null, base: 2, currency: "CASH", cap: null, capPeriod: null, capKey: resolvedCategory, cpp: 1.0, notes: null, rotating: null, choiceBonus: null, highestSpendActive: false, mobileWallet: null }, resolvedCategory);
  }
  if (lowerName.includes("quicksilver") || lowerName.includes("unlimited") || lowerName.includes("freedom") || lowerName.includes("everyday")) {
    return applyRateOverride({ multiplier: 1.5, effectiveYield: 1.5, isFlexible: false, potentialMax: null, base: 1.5, currency: "CASH", cap: null, capPeriod: null, capKey: resolvedCategory, cpp: 1.0, notes: null, rotating: null, choiceBonus: null, highestSpendActive: false, mobileWallet: null }, resolvedCategory);
  }

  // Global floor is 1%
  return applyRateOverride({ multiplier: 1, effectiveYield: 1.0, isFlexible: false, potentialMax: null, base: 1, currency: "CASH", cap: null, capPeriod: null, capKey: resolvedCategory, cpp: 1.0, notes: UNKNOWN_CARD_REWARDS_NOTE, rotating: null, choiceBonus: null, highestSpendActive: false, mobileWallet: null }, resolvedCategory);
}

/**
 * Headless utility to determine the optimal card from a portfolio for a given category.
 * Used by the Transaction Feed to calculate "Missed Opportunities" and show "Best Card" taglets.
 * @param {Array} cards The user's active credit card portfolio.
 * @param {string} category The predicted purchase category.
 * @param {object} customValuations Optional user overrides for cents-per-point.
 * @param {object} usedCaps Optional object mapping cardId to used cap amounts.
 * @param {number} spendAmount Optional spend amount to account for caps.
 */
export function rankOptimalCards(cards, category, customValuations = {}, options = {}) {
  if (!cards || cards.length === 0 || !category) return null;
  const usedCaps = options?.usedCaps || {};
  const spendAmount = Number(options?.spendAmount) || 0;
  const capMode = options?.capMode || "optimistic";
  const merchantIdentity = options?.merchantIdentity || inferMerchantIdentity({
    merchantId: options?.merchantId,
    merchantName: options?.merchantName,
    description: options?.description,
    category,
    subcategory: options?.merchantSubcategory || "",
    mcc: options?.merchantMcc,
    website: options?.merchantWebsite,
  });
  const resolvedCategory = resolveRewardCategoryForMerchant(category, merchantIdentity);
  const manualPreview = options?.evidenceMode === "manual-preview";
  const evidenceReferenceDate = options?.evidenceReferenceDate || options?.referenceDate || new Date();

  const scored = cards.map(card => {
    if (isRewardsCatalogCardDiscontinued(card?.name)) return null;
    if (!wasCardOwnedOn(card, options?.transactionDate)) return null;
    const rewardRuleEvidence = manualPreview
      ? null
      : getHomeRewardRuleEvidence(card?.name, evidenceReferenceDate);
    if (!manualPreview && !rewardRuleEvidence?.eligible) return null;
    const { rewardRateOverrides: _ignoredRewardRateOverrides, ...evidenceSafeCard } = card || {};
    const rankingCard = manualPreview ? card : evidenceSafeCard;
    const rankingValuations = manualPreview ? customValuations : {};
    const rankingOptions = manualPreview
      ? { ...options, card: rankingCard, merchantIdentity }
      : {
          ...options,
          activeOffers: [],
          card: rankingCard,
          issuerBoosts: {},
          merchantIdentity,
        };
    const rewardInfo = getCardMultiplier(
      card.name,
      resolvedCategory,
      rankingValuations,
      rankingOptions
    );
    let finalYield = rewardInfo.effectiveYield;
    const offerBoost = getBestRewardOfferBoost({
      offers: manualPreview ? options?.activeOffers : [],
      card,
      category: resolvedCategory,
      merchantName:
        options?.merchantName ||
        merchantIdentity?.merchantName ||
        merchantIdentity?.merchantBrand ||
        "",
      spendAmount,
      referenceDate: options?.referenceDate,
    });
    if (rewardInfo.cap != null) {
      const capKeys = [rewardInfo.capKey, resolvedCategory, merchantIdentity?.rewardCategory].filter(Boolean);
      const { used, hasTrackedCap } = readTrackedCapAmount(usedCaps, card.id, capKeys);
      const availableCap = Math.max(0, rewardInfo.cap - used);

      if (capMode === "conservative" && !hasTrackedCap && rewardInfo.cap < HIGH_CONFIDENCE_CAP_ASSUME_AVAILABLE) {
        finalYield = parseFloat((rewardInfo.base * rewardInfo.cpp).toFixed(2));
      } else if (spendAmount > 0 && spendAmount > availableCap) {
        const spendAtHighRate = availableCap;
        const spendAtBaseRate = spendAmount - availableCap;

        if (spendAtHighRate === 0) {
          finalYield = parseFloat((rewardInfo.base * rewardInfo.cpp).toFixed(2));
        } else {
          const blendedReturn = (spendAtHighRate * rewardInfo.multiplier * rewardInfo.cpp / 100) + (spendAtBaseRate * rewardInfo.base * rewardInfo.cpp / 100);
          finalYield = parseFloat(((blendedReturn / spendAmount) * 100).toFixed(2));
        }
      } else if (used >= rewardInfo.cap) {
        finalYield = parseFloat((rewardInfo.base * rewardInfo.cpp).toFixed(2));
      }
    }
    if (offerBoost.yieldBoost > 0) {
      finalYield = parseFloat((finalYield + offerBoost.yieldBoost).toFixed(2));
    }
    const rewardReasoning = buildRewardReasoning(
      card,
      {
        ...rewardInfo,
        effectiveYield: finalYield,
        rewardOffer: offerBoost.offer,
        merchantDisplayName: displayMerchantName(merchantIdentity || rewardInfo, resolvedCategory),
      },
      resolvedCategory,
      spendAmount
    );

    return {
      ...card,
      effectiveYield: finalYield,
      yield: finalYield,
      cpp: rewardInfo.cpp,
      multiplier: rewardInfo.multiplier,
      currency: rewardInfo.currency,
      cardName: card.name,
      rewardNotes: rewardInfo.notes,
      rewardOffer: offerBoost.offer,
      rewardOfferValue: offerBoost.value,
      rewardOfferYieldBoost: offerBoost.yieldBoost,
      rewardReasoning,
      rateAttribution: rewardInfo.rateAttribution,
      issuerBoostApplied: rewardInfo.issuerBoostApplied,
      rateOverrideApplied: rewardInfo.rateOverrideApplied,
      rotating: rewardInfo.rotating,
      choiceBonus: rewardInfo.choiceBonus,
      highestSpendActive: rewardInfo.highestSpendActive,
      rewardCap: rewardInfo.cap,
      capPeriod: rewardInfo.capPeriod,
      capKey: rewardInfo.capKey,
      merchantBrand: rewardInfo.merchantBrand,
      merchantType: rewardInfo.merchantType,
      evidenceMode: manualPreview ? "manual-preview" : "verified",
      evidenceQualified: Boolean(rewardRuleEvidence?.eligible),
      rewardRuleEvidence,
      availableCredit:
        Number(card?.limit ?? card?.creditLimit) > 0
          ? Math.max(0, Number(card?.limit ?? card?.creditLimit) - (Number(card?.balance) || 0))
          : null,
      utilization:
        Number(card?.limit ?? card?.creditLimit) > 0
          ? Math.max(0, Number(card?.balance) || 0) / Number(card?.limit ?? card?.creditLimit)
          : 0,
    };
  }).filter(Boolean);

  scored.sort((a, b) => {
    const aCanCover = a.availableCredit == null || spendAmount <= 0 || a.availableCredit >= spendAmount;
    const bCanCover = b.availableCredit == null || spendAmount <= 0 || b.availableCredit >= spendAmount;
    if (aCanCover !== bCanCover) return aCanCover ? -1 : 1;
    if (b.effectiveYield !== a.effectiveYield) return b.effectiveYield - a.effectiveYield;
    if (a.utilization !== b.utilization) return a.utilization - b.utilization;
    return String(a.cardName || "").localeCompare(String(b.cardName || ""));
  });

  return scored;
}

export function rankOptimalCardsForManualPreview(cards, category, customValuations = {}, options = {}) {
  return rankOptimalCards(cards, category, customValuations, {
    ...options,
    evidenceMode: "manual-preview",
  });
}

export function getOptimalCard(cards, category, customValuations = {}, options = {}) {
  const scored = rankOptimalCards(cards, category, customValuations, options);
  return scored?.[0] || null;
}

export function getOptimalCardForManualPreview(cards, category, customValuations = {}, options = {}) {
  const scored = rankOptimalCardsForManualPreview(cards, category, customValuations, options);
  return scored?.[0] || null;
}

export const REWARDS_CATALOG_METADATA = {
  builtInVersion: "2026.07.18",
  builtInReviewedAt: "2026-07-18T23:58:32.000Z",
  freshnessWindowDays: 14,
  currentWindowDays: 45,
  staleWindowDays: 90,
};
const DAY_MS = 24 * 60 * 60 * 1000;
const REWARDS_EVIDENCE_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const EVIDENCE_HASH_PATTERN = /^[a-f0-9]{64}$/;
export const SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION = "rewards-semantic-evidence-v4";
export const HOME_REWARD_RULE_EVIDENCE_MAX_AGE_DAYS = 1;
let activeRewardsEvidenceReceipt = REWARDS_EVIDENCE_RECEIPT;

function strictHttpsEvidenceUrl(value) {
  if (typeof value !== "string" || !value || value.trim() !== value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.hostname ? parsed.href : null;
  } catch {
    return null;
  }
}

function isPlainEvidenceObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sortEvidenceValue(value) {
  if (Array.isArray(value)) return value.map(sortEvidenceValue);
  if (!isPlainEvidenceObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, sortEvidenceValue(nested)])
  );
}

function canonicalEvidenceJson(value) {
  return JSON.stringify(sortEvidenceValue(value));
}

function resolveEvidenceReceiptRow(catalog, cardName, visited = new Set()) {
  if (visited.has(cardName)) return null;
  const directRow = catalog?.[cardName];
  if (!isPlainEvidenceObject(directRow)) return null;
  const nextVisited = new Set(visited);
  nextVisited.add(cardName);
  if (!directRow.variantOf) {
    return { row: { ...directRow }, inheritanceChain: [cardName] };
  }
  const parent = resolveEvidenceReceiptRow(catalog, String(directRow.variantOf), nextVisited);
  return parent
    ? {
        row: { ...parent.row, ...directRow },
        inheritanceChain: [...parent.inheritanceChain, cardName],
      }
    : { row: { ...directRow }, inheritanceChain: [cardName] };
}

function receiptRowMatchesCatalog(cardName, receiptRow, catalog) {
  if (!isPlainEvidenceObject(receiptRow) || !isPlainEvidenceObject(receiptRow.resolvedRow)) return false;
  if (!Array.isArray(receiptRow.inheritanceChain) || receiptRow.inheritanceChain.length === 0) return false;
  if (!Array.isArray(receiptRow.provedClaimIds) || receiptRow.provedClaimIds.length === 0) return false;
  if (new Set(receiptRow.provedClaimIds).size !== receiptRow.provedClaimIds.length) return false;
  if (!receiptRow.provedClaimIds.every((claimId) => typeof claimId === "string" && claimId.length > 0)) return false;
  if (!Number.isFinite(Date.parse(String(receiptRow.observedAt || "")))) return false;
  if (!strictHttpsEvidenceUrl(receiptRow.sourceUrl)) return false;
  for (const hash of [
    receiptRow.claimSetHash,
    receiptRow.contentHash,
    receiptRow.evidenceCaptureHash,
    receiptRow.rowFactHash,
    receiptRow.sourcePolicyHash,
  ]) {
    if (!EVIDENCE_HASH_PATTERN.test(String(hash || ""))) return false;
  }
  const resolved = resolveEvidenceReceiptRow(catalog, cardName);
  return Boolean(
    resolved
    && canonicalEvidenceJson(resolved.inheritanceChain) === canonicalEvidenceJson(receiptRow.inheritanceChain)
    && canonicalEvidenceJson(resolved.row) === canonicalEvidenceJson(receiptRow.resolvedRow)
    && String(resolved.row.source || "") === receiptRow.sourceUrl
  );
}

export function validateRewardsEvidenceReceipt(receipt, catalog = REWARDS_CATALOG) {
  if (!isPlainEvidenceObject(receipt) || !isPlainEvidenceObject(catalog)) return false;
  if (receipt.schemaVersion !== REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION) return false;
  if (receipt.algorithmVersion !== SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION) return false;
  if (receipt.freshnessSlaDays !== HOME_REWARD_RULE_EVIDENCE_MAX_AGE_DAYS) return false;
  if (receipt.surfaceContractHash !== REWARDS_EVIDENCE_RECEIPT.surfaceContractHash) return false;
  if (!Number.isFinite(Date.parse(String(receipt.generatedAt || "")))) return false;
  if (!isPlainEvidenceObject(receipt.rows) || Object.keys(receipt.rows).length === 0) return false;
  return Object.entries(receipt.rows).every(([cardName, receiptRow]) =>
    receiptRowMatchesCatalog(cardName, receiptRow, catalog)
  );
}

export function validateRewardsCatalogEvidencePackage(newCatalog, receipt) {
  if (!isPlainEvidenceObject(receipt)) return false;
  const candidateCatalog = newCatalog
    ? { ...REWARDS_CATALOG, ...newCatalog }
    : REWARDS_CATALOG;
  return validateRewardsEvidenceReceipt(receipt, candidateCatalog);
}

export function getActiveRewardsEvidenceReceipt() {
  return activeRewardsEvidenceReceipt;
}

export function getHomeRewardRuleEvidence(cardNameOrKey, referenceDate = new Date()) {
  const cardKey = resolveCatalogCardKey(cardNameOrKey);
  if (!cardKey) {
    return { eligible: false, cardKey: null, reason: "reward_rule_unverified" };
  }
  if (!validateRewardsEvidenceReceipt(activeRewardsEvidenceReceipt, REWARDS_CATALOG)) {
    return { eligible: false, cardKey, reason: "evidence_receipt_invalid" };
  }
  const receiptRow = activeRewardsEvidenceReceipt.rows[cardKey];
  if (!receiptRow) {
    return { eligible: false, cardKey, reason: "reward_rule_unverified" };
  }
  const reference = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const referenceMs = reference.getTime();
  const observedMs = Date.parse(receiptRow.observedAt);
  if (!Number.isFinite(referenceMs) || !Number.isFinite(observedMs)) {
    return { eligible: false, cardKey, reason: "evidence_receipt_invalid" };
  }
  const ageMs = referenceMs - observedMs;
  if (ageMs < -REWARDS_EVIDENCE_MAX_FUTURE_SKEW_MS) {
    return { eligible: false, cardKey, reason: "evidence_receipt_from_future" };
  }
  if (ageMs > activeRewardsEvidenceReceipt.freshnessSlaDays * DAY_MS) {
    return { eligible: false, cardKey, reason: "evidence_receipt_stale" };
  }

  const resolvedRules = resolveCatalogRulesByKey(cardKey);
  const currency = String(resolvedRules?.currency || "CASH").trim() || "CASH";
  if (currency !== "CASH") {
    return { eligible: false, cardKey, currency, reason: "valuation_unverified" };
  }
  if (Number(resolvedRules?.rotating) > 0) {
    const quarterPrefix = `rotating:${getCurrentRewardQuarter(reference)}:`;
    if (!receiptRow.provedClaimIds.some((claimId) => claimId.startsWith(quarterPrefix))) {
      return { eligible: false, cardKey, currency, reason: "rotating_rule_unverified" };
    }
  }

  return {
    eligible: true,
    cardKey,
    currency,
    ruleSourceUrl: receiptRow.sourceUrl,
    ruleReviewedAt: receiptRow.observedAt.slice(0, 10),
    evidenceObservedAt: receiptRow.observedAt,
    evidenceAlgorithmVersion: activeRewardsEvidenceReceipt.algorithmVersion,
    rowFactHash: receiptRow.rowFactHash,
    claimSetHash: receiptRow.claimSetHash,
    sourcePolicyHash: receiptRow.sourcePolicyHash,
    valuationSourceUrl: null,
    valuationReviewedAt: null,
  };
}

export function getVerifiedCardMultiplier(card, category, options = {}) {
  const sourceCard = typeof card === "string" ? { name: card } : card;
  const cardName = String(sourceCard?.name || "").trim();
  const evidenceReferenceDate = options?.evidenceReferenceDate || options?.referenceDate || new Date();
  const rewardRuleEvidence = getHomeRewardRuleEvidence(cardName, evidenceReferenceDate);
  if (!rewardRuleEvidence.eligible) return null;

  const { rewardRateOverrides: _ignoredRewardRateOverrides, ...evidenceSafeCard } = sourceCard || {};
  const rewardInfo = getCardMultiplier(cardName, category, {}, {
    ...options,
    activeOffers: [],
    card: evidenceSafeCard,
    issuerBoosts: {},
  });
  return {
    ...rewardInfo,
    evidenceMode: "verified",
    evidenceQualified: true,
    rewardRuleEvidence,
  };
}

export function getBuiltInRewardsCatalogMetadata() {
  return { ...REWARDS_CATALOG_METADATA };
}

function readCatalogStorage(key) {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parseCatalogDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function newestCatalogDate(...values) {
  let selectedValue = null;
  let selectedTime = Number.NEGATIVE_INFINITY;

  for (const value of values) {
    const parsed = parseCatalogDate(value);
    if (!parsed) continue;
    const parsedTime = parsed.getTime();
    if (parsedTime > selectedTime) {
      selectedValue = value;
      selectedTime = parsedTime;
    }
  }

  return selectedValue;
}

function daysSinceCatalogDate(value, referenceDate) {
  const parsed = parseCatalogDate(value);
  if (!parsed) return null;
  return Math.max(0, Math.floor((referenceDate.getTime() - parsed.getTime()) / DAY_MS));
}

export function getCardsMissingCurrentRotatingCalendar(cards = [], referenceDate = new Date()) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const missing = new Set();
  for (const card of cards) {
    const cardName = typeof card === "string" ? card : card?.name;
    const catalogKey = resolveCatalogCardKey(cardName);
    if (!catalogKey) continue;
    const rules = resolveCatalogRulesByKey(catalogKey);
    if (!rules?.rotating || rules.cardStatus === "discontinued") continue;
    const calendarCategories = getCurrentRotatingCalendarCategorySet(catalogKey, referenceDate);
    if (calendarCategories.size === 0) missing.add(catalogKey);
  }
  return Array.from(missing);
}

export function getRewardsCatalogMetadata(referenceDate = new Date(), options = {}) {
  const otaVersion = readCatalogStorage("ota_catalog_version");
  const otaSyncedAt = readCatalogStorage("ota_catalog_synced_at");
  const otaReviewedAt = readCatalogStorage("ota_catalog_reviewed_at");
  const failedAt = readCatalogStorage("ota_catalog_sync_failed_at");
  const runtimeReviewedAt = newestCatalogDate(otaReviewedAt);
  const effectiveReviewedAt =
    newestCatalogDate(runtimeReviewedAt, REWARDS_CATALOG_METADATA.builtInReviewedAt) ||
    REWARDS_CATALOG_METADATA.builtInReviewedAt;
  const ageDays = daysSinceCatalogDate(effectiveReviewedAt, referenceDate);
  const isRuntimeCatalog = Boolean(runtimeReviewedAt && effectiveReviewedAt === runtimeReviewedAt);
  const rotatingGaps = getCardsMissingCurrentRotatingCalendar(options?.cards || [], referenceDate);
  const status = (() => {
    if (rotatingGaps.length > 0) return "expired";
    if (ageDays == null) return failedAt ? "offline" : "unknown";
    if (ageDays <= REWARDS_CATALOG_METADATA.freshnessWindowDays) return "fresh";
    if (ageDays <= REWARDS_CATALOG_METADATA.currentWindowDays) return "current";
    if (ageDays <= REWARDS_CATALOG_METADATA.staleWindowDays) return "stale";
    return "expired";
  })();

  const label =
    status === "fresh"
      ? "Fresh catalog"
      : status === "current"
        ? `${ageDays}d old`
        : status === "stale"
          ? "Catalog stale"
          : status === "expired"
            ? "Catalog expired"
            : status === "offline"
              ? "Offline catalog"
              : "Built-in catalog";

  return {
    builtInVersion: REWARDS_CATALOG_METADATA.builtInVersion,
    version: isRuntimeCatalog ? otaVersion || REWARDS_CATALOG_METADATA.builtInVersion : REWARDS_CATALOG_METADATA.builtInVersion,
    source: isRuntimeCatalog ? "live" : "built-in",
    syncedAt: otaSyncedAt,
    reviewedAt: effectiveReviewedAt,
    ageDays,
    status,
    isStale: status === "stale" || status === "expired",
    label,
    rotatingGaps,
    currentQuarter: getCurrentRewardQuarter(referenceDate),
    detail:
      rotatingGaps.length > 0
        ? `Current-quarter rotating categories are missing for ${rotatingGaps.join(", ")}.`
        : status === "stale"
        ? "Refresh rewards rules before relying on a large purchase recommendation."
        : status === "expired"
          ? "Rewards rules are past the review window. Refresh before relying on a large purchase recommendation."
        : status === "offline"
          ? "Using the last bundled rewards rules because the live catalog could not refresh."
          : status === "unknown"
            ? "Using bundled rewards rules until the live catalog refreshes."
            : "Rewards rules are within the current review window.",
  };
}

/**
 * Updates local constants using an Over-The-Air JSON payload.
 */
export function injectOTACatalog(
  newCatalog,
  newValuations,
  newValuationsMetadata,
  newEvidenceReceipt = null
) {
  if (newCatalog || newEvidenceReceipt) {
    if (!newEvidenceReceipt) return false;
    const candidateCatalog = newCatalog
      ? { ...REWARDS_CATALOG, ...newCatalog }
      : REWARDS_CATALOG;
    if (!validateRewardsEvidenceReceipt(newEvidenceReceipt, candidateCatalog)) return false;
    if (newCatalog) REWARDS_CATALOG = candidateCatalog;
    activeRewardsEvidenceReceipt = newEvidenceReceipt;
  }
  if (newValuations) VALUATIONS = { ...VALUATIONS, ...newValuations };
  if (newValuationsMetadata) VALUATIONS_METADATA = { ...VALUATIONS_METADATA, ...newValuationsMetadata };
  return true;
}
