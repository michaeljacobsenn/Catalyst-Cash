/**
 * Catalyst Cash - Advanced Rewards Catalog (100/100 Implementation)
 *
 * An ultra-precise taxonomy of base multipliers, point valuations, and spending caps
 * for popular credit cards. Used by the Card Wizard AI to calculate the highest mathematical yield.
 *
 * Categories: dining, groceries, gas, travel, transit, online_shopping, home_improvement, wholesale_clubs, streaming, drugstores, utilities, shipping, catch-all
 */

import { inferMerchantIdentity } from "../../shared/merchantIdentity.js";
import { getBestRewardOfferBoost } from "./rewardOffers.js";
import { formatIssuerBoostAttribution, getActiveIssuerBoosts, resolveIssuerBoost } from "./issuerBoosts.js";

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
  "merrill customized cash rewards": "Bank of America Customized Cash Rewards credit card",
  "merrill lynch customized cash rewards": "Bank of America Customized Cash Rewards credit card",
  "merrill cash rewards": "Bank of America Customized Cash Rewards credit card",
};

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
// Deliberately conservative practical-average defaults avoid high-end,
// aspirational redemption values (including TPG ceilings) and remain
// user-overridable in Best Card.
export let VALUATIONS = {
  CHASE_UR: 1.5,
  AMEX_MR: 1.5,
  CAPITAL_ONE: 1.45,
  CITI_TYP: 1.5,
  BILT: 1.55,
  CASH: 1.0,
  // Airline & Hotel Currencies
  DELTA_SKYMILES: 1.1,
  UNITED_MILES: 1.3,
  AA_AADVANTAGE: 1.4,
  SOUTHWEST_RR: 1.3,
  HILTON_HONORS: 0.4,
  MARRIOTT_BONVOY: 0.8,
  HYATT_POINTS: 1.6,
  CHOICE_POINTS: 0.5,
  IHG_POINTS: 0.61,
  JETBLUE_POINTS: 1.3,
  ALASKA_MILES: 1.5,
  AEROPLAN: 1.4,
  AVIOS: 1.3,
  AMTRAK_POINTS: 1.0,
  WYNDHAM: 0.67,
  // Other Bank Currencies
  WELLS_FARGO: 1.4,
  DISCOVER: 1.0,
  BOFA_POINTS: 1.0,
  ROYAL_ONE_POINTS: 1.0,
};

export let VALUATIONS_METADATA = Object.fromEntries(
  Object.keys(VALUATIONS).map((currency) => [
    currency,
    {
      reviewedAt: ["CHASE_UR", "AMEX_MR", "CAPITAL_ONE", "CITI_TYP", "HILTON_HONORS", "MARRIOTT_BONVOY", "HYATT_POINTS"].includes(currency)
        ? "2026-07-13"
        : "2026-05-25",
      source: ["CHASE_UR", "AMEX_MR", "CAPITAL_ONE", "CITI_TYP", "HILTON_HONORS", "MARRIOTT_BONVOY", "HYATT_POINTS"].includes(currency)
        ? "Catalyst Cash conservative practical-average default; TPG July 2026 valuations are an aspirational upper-bound reference, not the target: https://thepointsguy.com/loyalty-programs/monthly-valuations/"
        : "Catalyst Cash practical-average defaults",
    },
  ])
);

VALUATIONS_METADATA.ROYAL_ONE_POINTS = {
  reviewedAt: "2026-07-13",
  source: "https://www.bankofamerica.com/credit-cards/products/royal-one-credit-card/",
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
      : rewardInfo?.cap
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
      maxSelections: catalogKey === "American Express Business Gold Card" ? 2 : 1,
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
    dining: 3, travel: 2, streaming: 3, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 5 },
      { categories: ["groceries"], merchantBrands: ["instacart"], multiplier: 3 },
    ],
    notes: "5x on travel booked through Chase Travel. 3x dining, select streaming, and eligible online grocery purchases. 2x other travel."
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
    currency: "CASH", "catch-all": 1,
    notes: "0% intro APR card. No rewards program."
  },
  "Prime Visa": {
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
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      airlineBonus("southwest", 2),
    ],
    notes: "2x on Southwest and Rapid Rewards hotel/car partners."
  },
  "Southwest Rapid Rewards Priority": {
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      airlineBonus("southwest", 2),
    ]
  },
  "Southwest Rapid Rewards Premier": {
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
    ]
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
    ]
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
    highestSpendCategories: ["dining", "shipping", "transit", "gas", "utilities"],
    bonusRules: [
      directHotelBonus("hyatt", 4),
    ]
  },

  // ════════════════════════════════════════════════════════════
  // AMERICAN EXPRESS
  // ════════════════════════════════════════════════════════════
  "American Express Gold Credit Card": {
    currency: "AMEX_MR",
    dining: 4, groceries: 4, "catch-all": 1,
    caps: { groceries: 25000, dining: 50000 },
    capPeriods: { groceries: "year", dining: "year" },
    bonusRules: [
      travelTypeBonus("airline", 3),
      travelPortalBonus("airline", "amex_travel", 3),
    ],
    notes: "4x dining (up to $50k/yr) and 4x U.S. supermarkets (up to $25k/yr). 3x flights booked directly with airlines or via Amex Travel."
  },
  "The Platinum Card from American Express": {
    currency: "AMEX_MR",
    "catch-all": 1,
    bonusRules: [
      travelTypeBonus("airline", 5),
      travelPortalBonus("hotel", "amex_travel", 5),
    ],
    notes: "5x on flights booked directly with airlines or via Amex Travel, plus prepaid hotels booked through Amex Travel."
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
    caps: { groceries: 6000 },
    capPeriods: { groceries: "year" }
  },
  "American Express Blue Cash Everyday Card": {
    currency: "CASH",
    groceries: 3, online_shopping: 3, gas: 3, "catch-all": 1,
    caps: { groceries: 6000, online_shopping: 6000, gas: 6000 },
    capPeriods: { groceries: "year", online_shopping: "year", gas: "year" }
  },
  "Cash Magnet Card": {
    currency: "CASH", "catch-all": 1.5
  },
  // Delta SkyMiles
  "Delta SkyMiles Reserve American Express Card": {
    currency: "DELTA_SKYMILES", "catch-all": 1,
    bonusRules: [
      airlineBonus("delta", 3),
    ],
    notes: "3x on Delta purchases. 1x all else."
  },
  "Delta SkyMiles Platinum American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("delta", 3),
    ]
  },
  "Delta SkyMiles Gold American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, groceries: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("delta", 2),
    ]
  },
  "Delta SkyMiles Blue American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("delta", 2),
    ]
  },
  // Hilton
  "Hilton Honors American Express Card": {
    currency: "HILTON_HONORS",
    dining: 5, groceries: 5, gas: 5, "catch-all": 3,
    bonusRules: [
      directHotelBonus("hilton", 7),
    ],
    notes: "7x at Hilton. 5x dining/groceries/gas. 3x all else."
  },
  "Hilton Honors American Express Surpass Card": {
    currency: "HILTON_HONORS",
    dining: 6, groceries: 6, gas: 6, transit: 6, "catch-all": 3,
    bonusRules: [
      directHotelBonus("hilton", 12),
    ],
    notes: "12x at Hilton. 6x dining/groceries/gas/transit. 3x all else."
  },
  "Hilton Honors American Express Aspire Card": {
    currency: "HILTON_HONORS",
    dining: 7, "catch-all": 3,
    bonusRules: [
      directHotelBonus("hilton", 14),
      directTravelTypeBonus("airline", 7),
    ],
    notes: "14x at Hilton. 7x flights/dining. 3x all else."
  },
  // Marriott (Amex)
  "Marriott Bonvoy Brilliant American Express Card": {
    currency: "MARRIOTT_BONVOY",
    dining: 3, groceries: 3, "catch-all": 2,
    bonusRules: [
      directHotelBonus("marriott", 6),
      directTravelTypeBonus("airline", 3),
    ],
    notes: "6x at Marriott. 3x flights/dining/groceries. 2x all else."
  },
  "Marriott Bonvoy Bevy American Express Card": {
    currency: "MARRIOTT_BONVOY",
    dining: 4, "catch-all": 2,
    bonusRules: [
      directHotelBonus("marriott", 6),
    ]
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
    bonusRules: [
      travelTypeBonus("airline", 5),
      travelPortalBonus("hotel", "amex_travel", 5),
    ],
    notes: "5x on flights booked directly or via Amex Travel, plus select prepaid hotels via Amex Travel. 1.5x on purchases $5k+."
  },
  "American Express Business Gold Card": {
    currency: "AMEX_MR",
    "catch-all": 1,
    "highest-spend": 4,
    notes: "4x on top 2 spending categories from a predefined list (up to $150k/yr combined)."
  },
  "American Express Business Green Rewards Card": {
    currency: "AMEX_MR", travel: 2, transit: 2, "catch-all": 1
  },
  "The Plum Card": {
    currency: "CASH", "catch-all": 1,
    notes: "1.5% early-pay discount on eligible purchases. No points-based rewards."
  },
  "American Express Blue Business Plus Card": {
    currency: "AMEX_MR", "catch-all": 2,
    caps: { "catch-all": 50000 },
    capPeriods: { "catch-all": "year" },
    notes: "2x on first $50k/yr in purchases, then 1x."
  },
  "American Express Blue Business Cash Card": {
    currency: "CASH", "catch-all": 2,
    caps: { "catch-all": 50000 },
    capPeriods: { "catch-all": "year" },
    notes: "2% on first $50k/yr in purchases, then 1%."
  },
  "American Express Graphite Business Cash Unlimited Card": {
    currency: "CASH", "catch-all": 2,
    bonusRules: [
      travelPortalBonus(["airline", "hotel"], "amex_travel", 5),
    ],
    lastReviewed: "2026-07-13",
    notes: "Unlimited 5% cash back on eligible flights and prepaid hotels booked through American Express Travel Online. Unlimited 2% cash back on other eligible purchases."
  },
  "Amazon Business Prime Card": {
    currency: "CASH", dining: 2, gas: 2, utilities: 2, "catch-all": 1,
    caps: { amazon_business: { amount: 120000, period: "year" } },
    bonusRules: [
      { merchantBrands: ["amazon", "aws", "wholefoods"], multiplier: 5, capKey: "amazon_business" },
    ],
    notes: "5% at Amazon.com, Amazon Business, AWS, and Whole Foods Market with eligible Prime, up to the issuer cap. 2% U.S. restaurants, gas, and direct wireless services."
  },
  "Amazon Business Card": {
    currency: "CASH", dining: 2, gas: 2, utilities: 2, "catch-all": 1,
    caps: { amazon_business: { amount: 120000, period: "year" } },
    bonusRules: [
      { merchantBrands: ["amazon", "aws", "wholefoods"], multiplier: 3, capKey: "amazon_business" },
    ],
    notes: "3% at Amazon.com, Amazon Business, AWS, and Whole Foods Market, up to the issuer cap. 2% U.S. restaurants, gas, and direct wireless services."
  },
  "Delta SkyMiles Reserve Business American Express Card": {
    currency: "DELTA_SKYMILES", "catch-all": 1,
    bonusRules: [
      airlineBonus("delta", 3),
    ]
  },
  "Delta SkyMiles Platinum Business American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("delta", 3),
    ]
  },
  "Delta SkyMiles Gold Business American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      airlineBonus("delta", 2),
    ]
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
    currency: "CASH", "catch-all": 2,
    notes: "2% on Lowe's purchases."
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
  "Quicksilver Cash Rewards": { currency: "CASH", "catch-all": 1.5 },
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
    currency: "CASH", "catch-all": 1,
    notes: "Secured/basic card. No rewards program."
  },
  // Capital One Business
  "Spark Cash Plus": { currency: "CASH", "catch-all": 2 },
  "Spark Cash Select": { currency: "CASH", "catch-all": 1.5 },
  "Spark Miles for Business": { currency: "CAPITAL_ONE", "catch-all": 2 },
  "Spark Miles Select": { currency: "CAPITAL_ONE", "catch-all": 1.5 },
  "Venture X Business": { currency: "CAPITAL_ONE", travel: 5, "catch-all": 2 },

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
    notes: "5x on the eligible category with the highest posted spend each billing cycle (up to $500). 1x all else."
  },
  "Citi Strata Premier Card": {
    currency: "CITI_TYP",
    dining: 3, groceries: 3, gas: 3, travel: 3, "catch-all": 1,
    notes: "3x restaurants, supermarkets, gas and EV charging stations, air travel, and hotels. 1x all else."
  },
  "Citi Strata Card": { currency: "CITI_TYP", "catch-all": 1 },
  "Citi Strata Elite Card": {
    currency: "CITI_TYP",
    dining: 3, groceries: 3, gas: 3, travel: 3, "catch-all": 1,
    notes: "Top-tier Citi card with enhanced travel benefits."
  },
  "Costco Anywhere Visa Card by Citi": {
    currency: "CASH",
    gas: 4, dining: 3, travel: 3, wholesale_clubs: 2, "catch-all": 1,
    caps: { gas: 7000 },
    capPeriods: { gas: "year" },
    notes: "4% gas (first $7k/yr). 3% dining/travel. 2% Costco/wholesale. 1% all else."
  },
  "Costco Anywhere Visa Business Card by Citi": {
    currency: "CASH",
    gas: 4, dining: 3, travel: 3, wholesale_clubs: 2, "catch-all": 1,
    caps: { gas: 7000 },
    capPeriods: { gas: "year" }
  },
  "Citi / AAdvantage Platinum Select World Elite Mastercard": {
    currency: "AA_AADVANTAGE", dining: 2, gas: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 2),
    ]
  },
  "American Airlines AAdvantage MileUp Card": {
    currency: "AA_AADVANTAGE", groceries: 2, "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 2),
    ]
  },
  "Citi / AAdvantage Executive World Elite Mastercard": {
    currency: "AA_AADVANTAGE", "catch-all": 1,
    bonusRules: [
      directAirlineBonus("american_airlines", 4),
      travelBrandBonus(["aadvantage_hotels", "aadvantage_cars"], 10),
    ]
  },
  "Citi / AAdvantage Globe Mastercard": {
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
  // Citi co-brand/store cards (minimal rewards)
  "AT&T Points Plus Card From Citi": { currency: "CITI_TYP", "catch-all": 1 },
  "Bloomingdale's Credit Cards": { currency: "CASH", "catch-all": 1 },
  "Exxon Mobil Smart Card+ Credit Card": { currency: "CASH", gas: 3, "catch-all": 1 },
  "L.L.Bean Mastercard": { currency: "CASH", "catch-all": 1 },
  "My Best Buy Credit Cards": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      { merchantBrands: ["bestbuy"], multiplier: 5 },
    ],
    notes: "5% back on Best Buy purchases with card. 1% all else."
  },
  "Macy's Credit Cards": { currency: "CASH", "catch-all": 1 },
  "Pro Xtra Credit Card": { currency: "CASH", "catch-all": 1 },
  "The Home Depot Consumer Credit Card": { currency: "CASH", "catch-all": 1 },
  "TSC Store Card": { currency: "CASH", "catch-all": 1 },
  "TSC Visa Card": { currency: "CASH", "catch-all": 1 },
  "Wayfair's Credit Cards": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      { merchantBrands: ["wayfair"], multiplier: 5 },
    ],
    notes: "5% back on Wayfair purchases. 1% all else."
  },

  // ════════════════════════════════════════════════════════════
  // DISCOVER
  // ════════════════════════════════════════════════════════════
  "Discover it Cash Back": {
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
    groceries: 2, wholesale_clubs: 2, "catch-all": 1,
    choiceBonuses: [
      { multiplier: 3, categories: BOFA_CUSTOMIZED_CASH_CATEGORIES, capKey: "choice" },
    ],
    caps: { choice: 2500 },
    capPeriods: { choice: "quarter" },
    notes: "3% on one chosen category (gas, online, dining, travel, drug stores, home improvement). 2% groceries/wholesale. 1% all else. $2,500/quarter combined cap on 3%+2%."
  },
  "Bank of America Unlimited Cash Rewards credit card": {
    currency: "CASH", "catch-all": 1.5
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
  "Royal ONE Visa Signature Credit Card": {
    currency: "ROYAL_ONE_POINTS", groceries: 2, gas: 2, "catch-all": 1,
    bonusRules: [
      travelBrandBonus(["royal_caribbean", "celebrity_cruises", "silversea"], 3),
    ],
    lastReviewed: "2026-07-13",
    notes: "3x on eligible Royal Caribbean, Celebrity Cruises, and Silversea purchases. 2x on grocery, gas, and EV charging purchases; EV charging is modeled as gas. 1x all else."
  },
  "Royal ONE Plus Visa Signature Credit Card": {
    currency: "ROYAL_ONE_POINTS", dining: 2, groceries: 2, gas: 2, "catch-all": 1,
    bonusRules: [
      travelBrandBonus(["royal_caribbean", "celebrity_cruises", "silversea"], 4),
      directTravelTypeBonus(["airline", "hotel"], 2),
    ],
    lastReviewed: "2026-07-13",
    notes: "4x on eligible Royal Caribbean, Celebrity Cruises, and Silversea purchases. 2x on eligible airline, hotel, dining, grocery, gas, and EV charging purchases; EV charging is modeled as gas. 1x all else."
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
    travel: 3, dining: 3, gas: 3, transit: 3, streaming: 3, "catch-all": 1,
    bonusRules: [
      travelTypeBonus("hotel", 5),
      travelTypeBonus("airline", 4),
    ],
    notes: "5x hotels, 4x airlines and air carriers, and 3x other travel plus dining/gas/transit/streaming."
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
    dining: 3, travel: 2, "catch-all": 1
  },
  "One Key Card": {
    currency: "CASH",
    dining: 3, groceries: 3, gas: 3, "catch-all": 1.5,
    bonusRules: [
      travelBrandBonus(["expedia", "hotelsdotcom", "vrbo"], 3),
    ],
    notes: "Modeled as OneKeyCash at cash-like value: 3% on Expedia, Hotels.com, Vrbo, dining, groceries, and gas; 1.5% elsewhere."
  },
  "One Key+ Card": {
    currency: "CASH",
    dining: 3, groceries: 3, gas: 3, "catch-all": 2,
    bonusRules: [
      travelBrandBonus(["expedia", "hotelsdotcom", "vrbo"], 3),
    ],
    notes: "Modeled as OneKeyCash at cash-like value: 3% on Expedia, Hotels.com, Vrbo, dining, groceries, and gas; 2% elsewhere."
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
    currency: "CASH", groceries: 3, gas: 2, "catch-all": 1,
    notes: "5% on Kroger family fuel points. 3% groceries at Kroger. 2% gas."
  },
  "Ralphs Rewards World Elite Mastercard": {
    currency: "CASH", groceries: 3, gas: 2, "catch-all": 1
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
    currency: "CASH", gas: 3, dining: 3, transit: 3, "catch-all": 1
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
    currency: "CASH", "catch-all": 2,
    notes: "3% on PayPal purchases. 2% everywhere else."
  },
  "Venmo Credit Card": {
    currency: "CASH", "catch-all": 1,
    "highest-spend": 3,
    notes: "3% on top spend category (auto-detected). 2% next category. 1% all else."
  },
  "Walgreens Mastercard": {
    currency: "CASH", drugstores: 3, "catch-all": 1,
    notes: "10% Walgreens Rewards on eligible purchases. 3% drugstores. 1% all else."
  },
  "Rakuten Cash Back Visa": {
    currency: "CASH", "catch-all": 1,
    notes: "Earns Rakuten Cash Back on purchases. Standard 1% base."
  },
  "Amazon Store Card": {
    currency: "CASH", "catch-all": 1,
    bonusRules: [
      { merchantBrands: ["amazon"], multiplier: 5 },
    ],
    notes: "5% on eligible Amazon.com purchases with Prime. 0% financing options may replace rewards."
  },
  "Lowe's Advantage Card": {
    currency: "CASH", "catch-all": 1,
    notes: "5% off eligible Lowe's purchases (discount, not points)."
  },

  // ════════════════════════════════════════════════════════════
  // TD BANK
  // ════════════════════════════════════════════════════════════
  "TD Double Up Credit Card": { currency: "CASH", "catch-all": 2 },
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
  "FNBO Evergreen Rewards Visa Card": { currency: "CASH", "catch-all": 2 },
  "FNBO Getaway Rewards Visa Card": { currency: "CASH", travel: 3, "catch-all": 1 },
  "Evergreen by FNBO Business Credit Card": { currency: "CASH", "catch-all": 2 },

  // ════════════════════════════════════════════════════════════
  // GOLDMAN SACHS
  // ════════════════════════════════════════════════════════════
  "Apple Card": { currency: "CASH", "catch-all": 2,
    notes: "3% at select merchants via Apple Pay. 2% via Apple Pay everywhere. 1% with physical card."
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
  "cashRewards Credit Card": { currency: "CASH", "catch-all": 1.5 },
  "Platinum Credit Card": { currency: "CASH", "catch-all": 1, notes: "Low APR. No rewards." },
  "GO REWARDS Credit Card": { currency: "CASH", dining: 3, "catch-all": 1 },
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
  "Citizens Cash Back Plus World Mastercard": { currency: "CASH", "catch-all": 1.8 },
  "Citizens Clear Value Mastercard": { currency: "CASH", "catch-all": 1, notes: "Low APR card." },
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
  "1.67% Cash/Back Visa": { currency: "CASH", "catch-all": 1.67 },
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

  // ════════════════════════════════════════════════════════════
  // OTHER / FINTECH
  // ════════════════════════════════════════════════════════════
  "Fidelity Rewards Visa Signature Card": { currency: "CASH", "catch-all": 2 },
  "Robinhood Gold Card": { currency: "CASH", "catch-all": 3 },
  "X1 Card": {
    currency: "CASH",
    "catch-all": 2,
    cardStatus: "discontinued",
    discontinuedAt: "2024-06-01",
    lastReviewed: "2026-05-13",
    notes: "Acquired by Robinhood; portfolio migrated. Existing holders should verify current terms before relying on rewards.",
  },
  "Sofi Credit Card": { currency: "CASH", "catch-all": 2, notes: "2% on all purchases when redeemed into SoFi Money or Invest accounts." },
  "BlockFi Rewards Visa Signature Card": {
    currency: "CASH",
    "catch-all": 1.5,
    cardStatus: "discontinued",
    discontinuedAt: "2022-11-11",
    lastReviewed: "2026-05-13",
    notes: "1.5% back in crypto. Card discontinued but existing holders may still use it.",
  },
  "Gemini Credit Card": { currency: "CASH", dining: 3, groceries: 2, "catch-all": 1, notes: "Rewards paid in crypto." },
  "Nexo Card": { currency: "CASH", "catch-all": 2, notes: "Up to 2% in crypto rewards." },
  "Crypto.com Visa Card": { currency: "CASH", "catch-all": 1, notes: "Up to 5% in CRO based on staking tier." },
  "Coinbase Card": { currency: "CASH", "catch-all": 1, notes: "Debit card with crypto rewards." },
  "Petal 1 Visa Credit Card": { currency: "CASH", "catch-all": 1, notes: "No rewards initially. Cashback unlocks with on-time payments." },
  "Petal 2 Visa Credit Card": { currency: "CASH", "catch-all": 1, notes: "1% to 1.5% back with on-time payments." },
  "Tomo Credit Card": { currency: "CASH", "catch-all": 1 },
  "Deserve EDU Mastercard": { currency: "CASH", "catch-all": 1 },
  "Chime Credit Builder Visa Secured Credit Card": { currency: "CASH", "catch-all": 1, notes: "Credit-building card. No rewards." },
  "Varo Believe Secured Credit Card": { currency: "CASH", "catch-all": 1, notes: "Credit-building card. No rewards." },
  "Cred.ai Guaranty Card": { currency: "CASH", "catch-all": 1 },
  // Business Fintech
  "Brex Card": { currency: "CASH", travel: 4, dining: 3, online_shopping: 2, "catch-all": 1, notes: "Corporate card. Multipliers vary by Brex plan." },
  "Ramp Card": { currency: "CASH", "catch-all": 1.5, notes: "Corporate card with 1.5% back." },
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

export function resolveCatalogCardKey(name) {
  if (REWARDS_CATALOG[name] && !REWARDS_CATALOG[name]?.abstract) return name;

  const normalizedName = normalizeCatalogCardName(name);
  if (!normalizedName) return null;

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
      return normalizedKey.includes(normalizedName) || normalizedName.includes(normalizedKey);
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
    const parsedOverride = Number(rawOverride);
    if (!Number.isFinite(parsedOverride)) return rewardInfo;
    const overrideMultiplier = Math.round(Math.max(0, Math.min(20, parsedOverride)) * 100) / 100;
    const effectiveYield = parseFloat((overrideMultiplier * rewardInfo.cpp).toFixed(2));
    return {
      ...rewardInfo,
      multiplier: overrideMultiplier,
      effectiveYield,
      cap: null,
      capPeriod: null,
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

  const match = resolveCatalogCardKey(name);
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

  const scored = cards.map(card => {
    if (isRewardsCatalogCardDiscontinued(card?.name)) return null;
    if (!wasCardOwnedOn(card, options?.transactionDate)) return null;
    const rewardInfo = getCardMultiplier(card.name, resolvedCategory, customValuations, { ...options, card, merchantIdentity });
    let finalYield = rewardInfo.effectiveYield;
    const offerBoost = getBestRewardOfferBoost({
      offers: options?.activeOffers,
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
    if (rewardInfo.cap) {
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
      rewardCap: rewardInfo.cap,
      capPeriod: rewardInfo.capPeriod,
      capKey: rewardInfo.capKey,
      merchantBrand: rewardInfo.merchantBrand,
      merchantType: rewardInfo.merchantType,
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

export function getOptimalCard(cards, category, customValuations = {}, options = {}) {
  const scored = rankOptimalCards(cards, category, customValuations, options);
  return scored?.[0] || null;
}

export const REWARDS_CATALOG_METADATA = {
  builtInVersion: "2026.07.03",
  builtInReviewedAt: "2026-07-03T00:00:00.000Z",
  freshnessWindowDays: 14,
  currentWindowDays: 45,
  staleWindowDays: 90,
};
const DAY_MS = 24 * 60 * 60 * 1000;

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
  const effectiveReviewedAt = otaReviewedAt || otaSyncedAt || REWARDS_CATALOG_METADATA.builtInReviewedAt;
  const ageDays = daysSinceCatalogDate(effectiveReviewedAt, referenceDate);
  const isRuntimeCatalog = Boolean(otaSyncedAt);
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
    version: otaVersion || REWARDS_CATALOG_METADATA.builtInVersion,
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
export function injectOTACatalog(newCatalog, newValuations, newValuationsMetadata) {
  if (newCatalog) REWARDS_CATALOG = { ...REWARDS_CATALOG, ...newCatalog };
  if (newValuations) VALUATIONS = { ...VALUATIONS, ...newValuations };
  if (newValuationsMetadata) VALUATIONS_METADATA = { ...VALUATIONS_METADATA, ...newValuationsMetadata };
}
