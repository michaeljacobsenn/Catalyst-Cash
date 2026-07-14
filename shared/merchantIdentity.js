import {
  getMerchantIdentityRules,
  resetMerchantIdentityRulesForTests,
} from "./merchantIdentityRules.js";

export {
  getMerchantIdentityRules,
  resetMerchantIdentityRulesForTests,
};

const TRAVEL_PORTAL_PATTERNS = [
  "expedia",
  "booking",
  "hotels.com",
  "travelocity",
  "orbitz",
  "priceline",
  "kayak",
  "travel portal",
];

const AIRLINE_BRANDS = new Set([
  "jetblue",
  "united",
  "delta",
  "southwest",
  "american_airlines",
  "alaska_airlines",
  "hawaiian_airlines",
  "spirit",
  "air_canada",
  "british_airways",
  "aer_lingus",
  "iberia",
  "level",
  "frontier_airlines",
]);
const HOTEL_BRANDS = new Set(["marriott", "hilton", "hyatt", "ihg", "wyndham", "choice_hotels"]);

function parseMcc(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.round(numeric);
}

function normalizeMerchantString(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const BILLING_DESCRIPTOR_WORDS = new Set([
  "autopay",
  "bill",
  "billing",
  "card",
  "charge",
  "debit",
  "payment",
  "pos",
  "purchase",
  "recurring",
  "subscription",
  "visa",
  "mastercard",
]);

function stripBusinessSuffixes(value) {
  return String(value || "")
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDescriptorForAliases(value) {
  return normalizeMerchantString(value)
    .replace(/\b\d{2,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactMerchantKey(value) {
  return normalizeDescriptorForAliases(value).replace(/\s+/g, "");
}

function canonicalizeKnownBillingVariant(normalized, compact) {
  if (!normalized && !compact) return "";
  if (/\bnflx\b/.test(normalized) || compact.includes("netflix")) return "netflix";
  if (/\bspot\b/.test(normalized) || compact.includes("spotify")) return "spotify";
  if (compact.includes("applecombill") || /\bapl\s+itunes\b/.test(normalized) || /\bitunes\b/.test(normalized)) return "apple";
  if (compact.includes("amznprime") || /\bamzn\s+prime\b/.test(normalized)) return "amazon prime";
  if (compact.includes("amazonprime") || /\bprime\s+(student|video|music)\b/.test(normalized)) return "amazon prime";
  if (compact.includes("googlyoutube") || compact.includes("googleyoutube")) return "youtube";
  if (/\byoutube\s+premium\b/.test(normalized)) return "youtube premium";
  if (/\byoutube\s+tv\b/.test(normalized)) return "youtube tv";
  return "";
}

export function normalizeMerchantName(rawName, optionalContext = {}) {
  const seenRawParts = new Set();
  const raw = [
    rawName,
    optionalContext?.merchantName,
    optionalContext?.name,
    optionalContext?.description,
  ]
    .map((value) => String(value || "").trim())
    .filter((value) => {
      if (!value) return false;
      const key = value.toLowerCase();
      if (seenRawParts.has(key)) return false;
      seenRawParts.add(key);
      return true;
    })
    .join(" ");
  if (!raw) return "";

  const aliasNormalized = normalizeDescriptorForAliases(raw);
  const compact = compactMerchantKey(raw);
  const knownVariant = canonicalizeKnownBillingVariant(aliasNormalized, compact);
  if (knownVariant) return knownVariant;

  const brand = inferBrand(aliasNormalized);
  if (brand) {
    if (brand === "amazon" && /\bprime\b/.test(aliasNormalized)) return "amazon prime";
    if (brand === "youtubepremium") return "youtube premium";
    if (brand === "youtubetv") return "youtube tv";
    return brand;
  }

  return stripBusinessSuffixes(aliasNormalized)
    .split(/\s+/)
    .filter((token) => token && !BILLING_DESCRIPTOR_WORDS.has(token) && !/^\d+$/.test(token))
    .join(" ")
    .trim();
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function includesAny(normalized, values) {
  if (!Array.isArray(values)) return false;
  normalized = ` ${normalized} `;
  return values.some((value) => normalized.includes(` ${normalizeMerchantString(value)} `));
}

function includesCategoryKeyword(normalized, keyword) {
  const value = String(keyword || "").trim();
  if (!value) return false;
  return new RegExp(`(?:^|\\s)${escapeRegex(value)}(?:\\s|$)`).test(normalized);
}

function inferCategoryFromMcc(mcc) {
  if (mcc == null) return null;
  const mappedCategory = getMerchantIdentityRules().mccCategoryMap[String(mcc)];
  if (mappedCategory) return mappedCategory;
  if (mcc >= 3000 && mcc <= 3299) return "travel";
  if (mcc >= 3300 && mcc <= 3499) return "travel";
  if (mcc >= 3500 && mcc <= 3999) return "travel";
  if (mcc === 4511) return "travel";
  return null;
}

function inferBrand(normalizedName) {
  let bestBrand = null;
  let bestLength = 0;
  normalizedName = ` ${normalizedName} `;
  for (const [brand, aliases] of Object.entries(getMerchantIdentityRules().brandAliases)) {
    for (const alias of aliases) {
      const normalizedAlias = normalizeMerchantString(alias);
      if (normalizedName.includes(` ${normalizedAlias} `) && normalizedAlias.length > bestLength) {
        bestBrand = brand;
        bestLength = normalizedAlias.length;
      }
    }
  }
  return bestBrand;
}

function inferTravelPortalBrand(normalized) {
  if (!normalized) return null;
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.chase_travel)) return "chase_travel";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.capital_one_travel)) return "capital_one_travel";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.amex_travel)) return "amex_travel";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.citi_travel)) return "citi_travel";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.expedia)) return "expedia";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.booking)) return "booking";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.hotelsdotcom)) return "hotelsdotcom";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.travelocity)) return "travelocity";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.orbitz)) return "orbitz";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.priceline)) return "priceline";
  if (includesAny(normalized, getMerchantIdentityRules().brandAliases.kayak)) return "kayak";
  return null;
}

function inferCategoryFromKeywords(normalized) {
  for (const [category, keywords] of Object.entries(getMerchantIdentityRules().rewardCategoryKeywords)) {
    if (keywords.some((keyword) => includesCategoryKeyword(normalized, keyword))) return category;
  }
  return null;
}

export function inferMerchantIdentity(input = {}) {
  const merchantName = input.merchantName || input.name || input.description || "";
  const fallbackCategory = normalizeMerchantString(input.category || "");
  const fallbackSubcategory = normalizeMerchantString(input.subcategory || "");
  const normalizedName = normalizeMerchantString(merchantName);
  const canonicalName = normalizeMerchantName(merchantName, input);
  const normalizedWebsite = normalizeMerchantString(input.website || input.merchantWebsite || "");
  const normalizedBookingChannel = normalizeMerchantString(input.bookingChannel || input.portal || "");
  const mcc = parseMcc(input.mcc || input.merchantMcc || input.merchantCategoryCode);
  const brand = inferBrand(`${canonicalName} ${normalizedName} ${normalizedWebsite}`.trim());
  const mccCategory = inferCategoryFromMcc(mcc);
  const keywordCategory = inferCategoryFromKeywords(`${normalizedName} ${normalizedWebsite} ${fallbackCategory}`.trim());
  const travelPortalBrand =
    inferTravelPortalBrand(`${normalizedBookingChannel} ${normalizedWebsite} ${normalizedName}`.trim()) ||
    null;
  const isTravelPortal =
    Boolean(travelPortalBrand) ||
    includesAny(normalizedName, TRAVEL_PORTAL_PATTERNS) ||
    includesAny(normalizedWebsite, TRAVEL_PORTAL_PATTERNS) ||
    includesAny(normalizedBookingChannel, TRAVEL_PORTAL_PATTERNS);

  let merchantType = null;
  if (brand && AIRLINE_BRANDS.has(brand)) merchantType = "airline";
  else if (brand && HOTEL_BRANDS.has(brand)) merchantType = "hotel";
  else if (mcc === 7011) merchantType = "hotel";
  else if (mcc === 4511 || (mcc != null && mcc >= 3000 && mcc <= 3299)) merchantType = "airline";
  else if ((mcc != null && mcc >= 3351 && mcc <= 3441) || mcc === 7512) merchantType = "rental_car";
  else if (fallbackCategory === "travel" && keywordCategory === "travel") merchantType = "travel";

  // Priority for reward-category inference (most specific → least specific):
  //   1. MCC (issuer-provided)
  //   2. Brand alias (e.g. "Prime Student" → amazon → online_shopping)
  //   3. Plaid-style category mapping (normalized + alias-cleaned)
  //   4. Keyword scan ("restaurant", "fuel", etc.)
  // We intentionally do NOT fall through to raw `fallbackCategory` anymore.
  // Letting strings like "food drink" or "service" reach ranking caused
  // every card's catch-all multiplier to win by default, which surfaced as
  // "Venture Rewards everywhere." If none of the above match, leave it null
  // and the ranker will use catch-all explicitly with low confidence.
  const brandCategory = brand && getMerchantIdentityRules().brandRewardCategory[brand] ? getMerchantIdentityRules().brandRewardCategory[brand] : null;
  const plaidMappedCategory =
    (fallbackSubcategory && getMerchantIdentityRules().plaidCategoryToReward[fallbackSubcategory]) ||
    (fallbackCategory && getMerchantIdentityRules().plaidCategoryToReward[fallbackCategory]) ||
    null;

  let rewardCategory = mccCategory || brandCategory || plaidMappedCategory || keywordCategory || null;
  if (rewardCategory && !getMerchantIdentityRules().validRewardCategories.includes(rewardCategory)) {
    rewardCategory = null;
  }

  const merchantKey =
    String(input.merchantId || "").trim() ||
    (brand ? `brand:${brand}` : "") ||
    canonicalName ||
    normalizedName ||
    "";

  let confidence = "low";
  if (String(input.merchantId || "").trim() || mcc != null) confidence = "high";
  else if (brand || keywordCategory || plaidMappedCategory) confidence = "medium";

  return {
    merchantId: String(input.merchantId || "").trim() || null,
    merchantName: String(merchantName || "").trim() || null,
    normalizedName,
    merchantKey: merchantKey || null,
    merchantBrand: brand,
    merchantType,
    merchantMcc: mcc,
    rewardCategory: rewardCategory || null,
    isTravelPortal,
    travelPortalBrand,
    isDirectTravelMerchant: Boolean(merchantType === "airline" || merchantType === "hotel") && !isTravelPortal,
    confidence,
  };
}
