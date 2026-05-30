/**
 * Catalyst Cash - Public Offers Catalog
 *
 * A curated, broadly-available list of card reward offers that ships to every
 * user via the existing zero-per-user-cost OTA pipeline (rides in the signed
 * catalog envelope as `PUBLIC_OFFERS`, exactly like CANCELLATION_LINKS and
 * NEGOTIATION_TEMPLATES). The user browses these and one-tap "tracks" the ones
 * they have activated, instead of typing ~9 fields per offer.
 *
 * Design notes:
 * - This is a REFERENCE list, not ranking math. It never auto-applies an offer
 *   to a recommendation; the user must explicitly track an offer, which then
 *   flows through the existing rewardOffers.ts matching/utilization logic.
 * - We only list public, broadly-available promos (e.g. "X% back at merchant
 *   for a window"). We do NOT ingest a user's private issuer-targeted offers.
 * - Mirrors negotiation.js: bundled default -> runtime set, replaced in place by
 *   injectOTAPublicOffers when a validated OTA payload is applied. Call sites
 *   read getActivePublicOffers() so OTA updates take effect without changes.
 */

/**
 * @typedef {Object} PublicOffer
 * @property {string} id Stable catalog id (e.g. "pub:amazon-prime-day-2026").
 * @property {string} title Human-readable offer title.
 * @property {string} [merchantName] Merchant the offer applies to.
 * @property {string} [category] One of the RewardOffersPanel category ids.
 * @property {string} [cardName] Optional card the offer is tied to.
 * @property {number} [percentBack] Percent-back value, if applicable.
 * @property {number} [fixedValue] Fixed dollar value, if applicable.
 * @property {number} [minSpend] Minimum spend to qualify, if applicable.
 * @property {number} [maxReward] Reward cap, if applicable.
 * @property {string} [expiresAt] ISO yyyy-mm-dd expiry, if applicable.
 * @property {string} [notes] Short user-facing note.
 * @property {Array<{issuer?: string, names?: string[], requiresProductMatch?: boolean}>} [cardMatchers]
 *   Conservative card eligibility rules. Names match local card names/nicknames;
 *   issuer-only matches are allowed only when requiresProductMatch is false.
 */

export const PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION = 1;
export const PUBLIC_OFFERS_PAYLOAD_VERSION = "2026-05-27.1";
export const PUBLIC_OFFERS_PAYLOAD_GENERATED_AT = "2026-05-27T00:00:00.000Z";

// Accept the same category ids the RewardOffersPanel form uses.
const ALLOWED_CATEGORIES = new Set([
  "dining",
  "groceries",
  "gas",
  "travel",
  "online_shopping",
  "streaming",
  "drugstores",
  "shipping",
  "utilities",
  "catch-all",
]);

const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const PUBLIC_OFFERS_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000; // 180 days
const PUBLIC_OFFERS_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_PUBLIC_OFFERS = 250;

const ISSUER_ALIASES = {
  "american express": ["amex", "american express"],
  chase: ["chase", "jpmorgan chase", "jp morgan chase", "j.p. morgan"],
  "capital one": ["capital one", "capitalone"],
  citi: ["citi", "citibank", "citi bank"],
  "bank of america": ["bank of america", "bofa", "boa"],
  "us bank": ["us bank", "u s bank", "u.s. bank"],
};

const TITLE_CASE_OVERRIDES = new Map([
  ["aadvantage", "AAdvantage"],
  ["ai", "AI"],
  ["amex", "Amex"],
  ["apple", "Apple"],
  ["apple music", "Apple Music"],
  ["apple tv", "Apple TV"],
  ["clear", "CLEAR"],
  ["clear plus", "CLEAR Plus"],
  ["citi", "Citi"],
  ["doordash", "DoorDash"],
  ["dunkin", "Dunkin'"],
  ["espn", "ESPN"],
  ["global entry", "Global Entry"],
  ["hulu", "Hulu"],
  ["lyft", "Lyft"],
  ["peloton", "Peloton"],
  ["resy", "Resy"],
  ["saks", "Saks"],
  ["tsa", "TSA"],
  ["precheck", "PreCheck"],
  ["tsa precheck", "TSA PreCheck"],
  ["uber", "Uber"],
  ["uber cash", "Uber Cash"],
  ["uber one", "Uber One"],
  ["viagogo", "viagogo"],
  ["walmart", "Walmart"],
  ["walmart+", "Walmart+"],
  ["youtube", "YouTube"],
  ["youtube tv", "YouTube TV"],
]);

/**
 * Bundled default offers — the safe fallback shipped in the app binary.
 *
 * Honesty rules for this list (it is a finance surface):
 * - ONLY broadly-available, durable, publicly-documented card perks belong here.
 *   Targeted promos (Amex Offers / Chase Offers) are user-specific and MUST NOT
 *   be published as universal facts — they belong to the user's own tracking.
 * - Every entry must carry a "verify in your card app" note and, where it
 *   applies to a specific card, name that card so the match is honest.
 * - Keep this list conservative. The live list comes from the OTA
 *   `PUBLIC_OFFERS` payload, which is easy to refresh; do not add anything you
 *   cannot stand behind at build time.
 *
 * The entries below are well-documented, recurring issuer benefits. Treat their
 * values as the published baseline; the OTA payload supersedes them whenever it
 * is fresher.
 * @type {PublicOffer[]}
 */
const BUNDLED_PUBLIC_OFFERS = [
  {
    id: "pub:chase-doordash-nonrestaurant-credit",
    title: "DoorDash Non-Restaurant Credit",
    merchantName: "DoorDash",
    category: "groceries",
    cardName: "Chase Sapphire Preferred",
    fixedValue: 10,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
    notes: "Eligible Chase cards: monthly DoorDash non-restaurant promo. Activate DashPass and verify your card's current terms.",
  },
  {
    id: "pub:chase-sapphire-reserve-doordash-nonrestaurant-credit",
    title: "DoorDash Grocery and Retail Credits",
    merchantName: "DoorDash",
    category: "groceries",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 20,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: two monthly $10 DoorDash promos for groceries, retail orders, and more after DashPass activation. Verify current terms.",
  },
  {
    id: "pub:chase-doordash-restaurant-credit",
    title: "DoorDash Restaurant Credit",
    merchantName: "DoorDash",
    category: "dining",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 5,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: monthly DoorDash restaurant promo. Apply the promo at checkout; confirm current terms in the Chase app.",
  },
  {
    id: "pub:chase-freedom-doordash-quarterly-nonrestaurant-credit",
    title: "DoorDash Quarterly Non-Restaurant Credit",
    merchantName: "DoorDash",
    category: "groceries",
    cardName: "Chase Freedom",
    fixedValue: 10,
    expiresAt: "2027-12-31",
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Unlimited", "Freedom Flex", "Freedom Rise", "Chase Freedom", "Freedom Student"] }],
    notes: "Freedom family: quarterly $10 off one qualifying non-restaurant DoorDash order after DashPass activation through Dec 31, 2027. Verify current terms.",
  },
  {
    id: "pub:amex-gold-uber-cash",
    title: "Uber Cash Credit",
    merchantName: "Uber",
    category: "travel",
    cardName: "American Express Gold Card",
    fixedValue: 10,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold", "Gold Card"] }],
    notes: "Gold Card: monthly Uber Cash for U.S. rides or Uber Eats after adding the card to Uber. Verify enrollment and current terms.",
  },
  {
    id: "pub:amex-gold-dunkin-credit",
    title: "Dunkin' Credit",
    merchantName: "Dunkin'",
    category: "dining",
    cardName: "American Express Gold Card",
    fixedValue: 7,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold", "Gold Card"] }],
    notes: "Gold Card: monthly Dunkin' statement credit after enrollment. Confirm current terms in your Amex account.",
  },
  {
    id: "pub:amex-gold-dining-credit",
    title: "Dining Partner Credit",
    merchantName: "Grubhub",
    category: "dining",
    cardName: "American Express Gold Card",
    fixedValue: 10,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold", "Gold Card"] }],
    notes: "Gold Card: monthly dining credit for eligible partners such as Grubhub, Five Guys, The Cheesecake Factory, Goldbelly, Wine.com, and Wonder. Enrollment required.",
  },
  {
    id: "pub:amex-gold-resy-credit",
    title: "Resy Credit",
    merchantName: "Resy",
    category: "dining",
    cardName: "American Express Gold Card",
    fixedValue: 50,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold", "Gold Card"] }],
    notes: "Gold Card: semiannual Resy credit after enrollment. Verify eligible U.S. Resy restaurants and current terms.",
  },
  {
    id: "pub:amex-platinum-uber-cash",
    title: "Uber Cash Credit",
    merchantName: "Uber",
    category: "travel",
    cardName: "American Express Platinum Card",
    fixedValue: 15,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum", "Platinum Card"] }],
    notes: "Platinum Card: monthly Uber Cash for U.S. rides or orders, with a higher December amount. Add the card to Uber and verify terms.",
  },
  {
    id: "pub:amex-platinum-digital-entertainment-credit",
    title: "Digital Entertainment Credit",
    merchantName: "Disney+",
    category: "streaming",
    cardName: "American Express Platinum Card",
    fixedValue: 25,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum", "Platinum Card"] }],
    notes: "Platinum Card: monthly credit for eligible streaming/news partners such as Disney+, Hulu, ESPN, Peacock, Paramount+, YouTube Premium, YouTube TV, NYT, WSJ, and others. Enrollment required.",
  },
  {
    id: "pub:amex-platinum-walmart-plus-credit",
    title: "Walmart+ Credit",
    merchantName: "Walmart+",
    category: "online_shopping",
    cardName: "American Express Platinum Card",
    fixedValue: 13,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum", "Platinum Card"] }],
    notes: "Platinum Card: monthly Walmart+ membership statement credit after using the card for the auto-renewing membership. Verify terms.",
  },
  {
    id: "pub:amex-platinum-resy-credit",
    title: "Resy Credit",
    merchantName: "Resy",
    category: "dining",
    cardName: "American Express Platinum Card",
    fixedValue: 100,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum", "Platinum Card"] }],
    notes: "Platinum Card: quarterly Resy credit after enrollment. Confirm eligible purchases and current terms in Amex.",
  },
  {
    id: "pub:amex-blue-cash-everyday-disney-credit",
    title: "Disney Streaming Credit",
    merchantName: "Disney+",
    category: "streaming",
    cardName: "Blue Cash Everyday Card",
    fixedValue: 7,
    cardMatchers: [{ issuer: "American Express", names: ["Blue Cash Everyday"] }],
    notes: "Blue Cash Everyday: monthly Disney streaming credit for eligible Disney+, Hulu, or ESPN subscriptions after enrollment.",
  },
  {
    id: "pub:amex-blue-cash-preferred-disney-credit",
    title: "Disney Streaming Credit",
    merchantName: "Disney+",
    category: "streaming",
    cardName: "Blue Cash Preferred Card",
    fixedValue: 10,
    cardMatchers: [{ issuer: "American Express", names: ["Blue Cash Preferred"] }],
    notes: "Blue Cash Preferred: monthly Disney streaming credit for eligible Disney+, Hulu, or ESPN subscriptions after enrollment.",
  },
  {
    id: "pub:amex-business-gold-walmart-plus-credit",
    title: "Walmart+ Credit",
    merchantName: "Walmart+",
    category: "online_shopping",
    cardName: "American Express Business Gold Card",
    fixedValue: 13,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Business Gold", "Business Gold Card"] }],
    notes: "Business Gold: monthly Walmart+ membership credit after enrollment. Verify current terms and eligible membership charges.",
  },
  {
    id: "pub:amex-business-gold-flex-business-credit",
    title: "Flexible Business Credit",
    merchantName: "FedEx",
    category: "shipping",
    cardName: "American Express Business Gold Card",
    fixedValue: 20,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Business Gold", "Business Gold Card"] }],
    notes: "Business Gold: shared monthly credit for eligible U.S. FedEx, Grubhub, and office supply purchases. Track the merchant you expect to use.",
  },
  {
    id: "pub:amex-marriott-brilliant-dining-credit",
    title: "Brilliant Dining Credit",
    merchantName: null,
    category: "dining",
    cardName: "Marriott Bonvoy Brilliant American Express Card",
    fixedValue: 25,
    cardMatchers: [{ issuer: "American Express", names: ["Marriott Bonvoy Brilliant", "Bonvoy Brilliant"] }],
    notes: "Marriott Bonvoy Brilliant: monthly dining statement credit at eligible restaurants worldwide. Verify exclusions and current terms.",
  },
  {
    id: "pub:amex-delta-platinum-resy-credit",
    title: "Resy Credit",
    merchantName: "Resy",
    category: "dining",
    cardName: "Delta SkyMiles Platinum American Express Card",
    fixedValue: 10,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Platinum", "Delta Platinum"] }],
    notes: "Delta SkyMiles Platinum: monthly Resy credit after enrollment. Confirm eligible U.S. Resy purchases in Amex.",
  },
  {
    id: "pub:amex-delta-platinum-rideshare-credit",
    title: "Rideshare Credit",
    merchantName: "Uber",
    category: "travel",
    cardName: "Delta SkyMiles Platinum American Express Card",
    fixedValue: 10,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Platinum", "Delta Platinum"] }],
    notes: "Delta SkyMiles Platinum: monthly U.S. rideshare credit after enrollment. Delivery and non-rideshare services are excluded.",
  },
  {
    id: "pub:amex-delta-reserve-resy-credit",
    title: "Resy Credit",
    merchantName: "Resy",
    category: "dining",
    cardName: "Delta SkyMiles Reserve American Express Card",
    fixedValue: 20,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Reserve", "Delta Reserve"] }],
    notes: "Delta SkyMiles Reserve: monthly Resy credit after enrollment. Confirm eligible U.S. Resy purchases in Amex.",
  },
  {
    id: "pub:amex-delta-reserve-rideshare-credit",
    title: "Rideshare Credit",
    merchantName: "Uber",
    category: "travel",
    cardName: "Delta SkyMiles Reserve American Express Card",
    fixedValue: 10,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Reserve", "Delta Reserve"] }],
    notes: "Delta SkyMiles Reserve: monthly U.S. rideshare credit after enrollment. Delivery and non-rideshare services are excluded.",
  },
  {
    id: "pub:capital-one-venture-x-travel-credit",
    title: "Capital One Travel Credit",
    merchantName: "Capital One Travel",
    category: "travel",
    cardName: "Capital One Venture X",
    fixedValue: 300,
    cardMatchers: [{ issuer: "Capital One", names: ["Venture X", "Venture X Rewards"] }],
    notes: "Venture X: annual travel credit for eligible Capital One Travel bookings. Confirm current terms before relying on it.",
  },
  {
    id: "pub:capital-one-venture-x-business-travel-credit",
    title: "Capital One Travel Credit",
    merchantName: "Capital One Travel",
    category: "travel",
    cardName: "Capital One Venture X Business",
    fixedValue: 300,
    cardMatchers: [{ issuer: "Capital One", names: ["Venture X Business", "Capital One Venture X Business"] }],
    notes: "Venture X Business: annual travel credit for eligible Capital One Travel bookings. Confirm current terms before relying on it.",
  },
  {
    id: "pub:capital-one-venture-global-entry-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Capital One Venture",
    fixedValue: 120,
    cardMatchers: [{ issuer: "Capital One", names: ["Venture", "Venture X", "Venture X Business", "Spark Miles"] }],
    notes: "Eligible Capital One travel cards: statement credit for Global Entry or TSA PreCheck once every four years. Verify card eligibility.",
  },
  {
    id: "pub:citi-strata-premier-hotel-credit",
    title: "Citi Travel Hotel Credit",
    merchantName: "Citi Travel",
    category: "travel",
    cardName: "Citi Strata Premier",
    fixedValue: 100,
    minSpend: 500,
    cardMatchers: [{ issuer: "Citi", names: ["Strata Premier", "Citi Strata Premier", "Citi Premier"] }],
    notes: "Citi Strata Premier: annual hotel savings on a single eligible Citi Travel hotel stay of $500+ before taxes and fees. Verify terms.",
  },
  {
    id: "pub:bofa-premium-rewards-airline-incidental-credit",
    title: "Airline Incidental Credit",
    merchantName: "Airline Fees",
    category: "travel",
    cardName: "Bank of America Premium Rewards",
    fixedValue: 100,
    cardMatchers: [{ issuer: "Bank of America", names: ["Premium Rewards"] }],
    notes: "Premium Rewards: annual airline incidental statement credits for qualifying purchases such as baggage, seat upgrades, in-flight services, and lounge fees.",
  },
  {
    id: "pub:bofa-premium-rewards-elite-lifestyle-credit",
    title: "Lifestyle Credit",
    merchantName: null,
    category: "streaming",
    cardName: "Bank of America Premium Rewards Elite",
    fixedValue: 150,
    cardMatchers: [{ issuer: "Bank of America", names: ["Premium Rewards Elite"] }],
    notes: "Premium Rewards Elite: annual lifestyle statement credits for eligible streaming, food delivery, fitness, and rideshare purchases. Verify current terms.",
  },
  {
    id: "pub:bofa-premium-rewards-elite-airline-incidental-credit",
    title: "Airline Incidental Credit",
    merchantName: "Airline Fees",
    category: "travel",
    cardName: "Bank of America Premium Rewards Elite",
    fixedValue: 300,
    cardMatchers: [{ issuer: "Bank of America", names: ["Premium Rewards Elite"] }],
    notes: "Premium Rewards Elite: annual airline incidental statement credits for qualifying purchases such as baggage, seat upgrades, in-flight services, and lounge fees.",
  },
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9+]+/g, " ")
    .trim();
}

function normalizeIssuer(value) {
  const normalized = normalizeText(value);
  if (!normalized) return "";
  for (const [issuer, aliases] of Object.entries(ISSUER_ALIASES)) {
    if (aliases.some((alias) => normalized === normalizeText(alias) || normalized.includes(normalizeText(alias)))) {
      return issuer;
    }
  }
  return normalized;
}

function titleCaseWord(word) {
  const lower = word.toLowerCase();
  const clean = lower.replace(/[^a-z0-9+]/g, "");
  if (TITLE_CASE_OVERRIDES.has(clean)) return TITLE_CASE_OVERRIDES.get(clean);
  if (/^\d/.test(word)) return word;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatPublicOfferTitle(value) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  const normalized = normalizeText(text);
  if (TITLE_CASE_OVERRIDES.has(normalized)) return TITLE_CASE_OVERRIDES.get(normalized);
  return text
    .split(" ")
    .map((word) => word.split("-").map(titleCaseWord).join("-"))
    .join(" ")
    .replace(/\bAnd\b/g, "and")
    .replace(/\bOr\b/g, "or")
    .replace(/\bOf\b/g, "of");
}

function isSafeOfferText(value, maxLength) {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    value.length > 0 &&
    value.length <= maxLength &&
    !Array.from(value).some((char) => {
      const code = char.charCodeAt(0);
      return code <= 31 || code === 127;
    })
  );
}

function isNonNegativeNumberOrNull(value) {
  if (value == null) return true;
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isIsoDateOrNull(value) {
  if (value == null) return true;
  if (typeof value !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isFinite(parsed.getTime());
}

function isValidCardMatcher(matcher) {
  if (!isPlainObject(matcher)) return false;
  if (matcher.issuer != null && !isSafeOfferText(matcher.issuer, 80)) return false;
  if (matcher.requiresProductMatch != null && typeof matcher.requiresProductMatch !== "boolean") return false;
  if (matcher.names != null) {
    if (!Array.isArray(matcher.names) || matcher.names.length === 0 || matcher.names.length > 16) return false;
    if (!matcher.names.every((name) => isSafeOfferText(name, 120))) return false;
  }
  return Boolean(matcher.issuer || matcher.names?.length);
}

function isValidCardMatchers(value) {
  if (value == null) return true;
  if (!Array.isArray(value) || value.length === 0 || value.length > 12) return false;
  return value.every(isValidCardMatcher);
}

function isGenericPlaidCardName(value) {
  const text = normalizeText(value);
  return !text || /^card(?:\s+[x0-9*]+)?$/.test(text) || /^credit card(?:\s+[x0-9*]+)?$/.test(text);
}

function getCardProductText(card) {
  return [card?.name, card?.nickname].map((value) => normalizeText(value)).filter(Boolean).join(" ");
}

function containsNormalizedPhrase(text, phrase) {
  const textTokens = normalizeText(text).split(/\s+/).filter(Boolean);
  const phraseTokens = normalizeText(phrase).split(/\s+/).filter(Boolean);
  if (!textTokens.length || !phraseTokens.length || phraseTokens.length > textTokens.length) return false;
  for (let index = 0; index <= textTokens.length - phraseTokens.length; index += 1) {
    if (phraseTokens.every((token, offset) => textTokens[index + offset] === token)) return true;
  }
  return false;
}

function cardIssuerMatches(card, issuer) {
  const expectedIssuer = normalizeIssuer(issuer);
  if (!expectedIssuer) return true;
  const candidates = [card?.issuer, card?.institution, card?.name, card?.nickname].map(normalizeIssuer).filter(Boolean);
  return candidates.some((candidate) => candidate === expectedIssuer || candidate.includes(expectedIssuer) || expectedIssuer.includes(candidate));
}

function cardProductMatches(card, names = []) {
  const productText = getCardProductText(card);
  if (!productText || isGenericPlaidCardName(card?.name)) return false;
  return names.some((name) => {
    const key = normalizeText(name);
    return Boolean(key && containsNormalizedPhrase(productText, key));
  });
}

function offerCardMatcherMatches(card, matcher) {
  if (!card || !isPlainObject(matcher)) return false;
  if (!cardIssuerMatches(card, matcher.issuer)) return false;
  const names = Array.isArray(matcher.names) ? matcher.names : [];
  const requiresProductMatch = matcher.requiresProductMatch !== false && names.length > 0;
  if (!requiresProductMatch) return true;
  return cardProductMatches(card, names);
}

/**
 * @param {PublicOffer[]} [offers]
 * @returns {PublicOffer[]}
 */
function copyPublicOffers(offers = BUNDLED_PUBLIC_OFFERS) {
  return offers.map((offer) => ({ ...offer, title: formatPublicOfferTitle(offer.title) }));
}

/**
 * A single public offer entry is valid when it has a stable id, a human title,
 * at least a merchant or category target, at least one value field, and any
 * present numeric/date fields are well-formed. This keeps the catalog honest
 * and dedupe-able without trusting the remote payload.
 */
function isValidPublicOffer(offer) {
  if (!isPlainObject(offer)) return false;
  if (!isSafeOfferText(offer.id, 120) || !offer.id.startsWith("pub:")) return false;
  if (!isSafeOfferText(offer.title, 120)) return false;

  const hasMerchant = offer.merchantName == null ? false : isSafeOfferText(offer.merchantName, 120);
  if (offer.merchantName != null && !hasMerchant) return false;

  const hasCategory = offer.category == null ? false : ALLOWED_CATEGORIES.has(offer.category);
  if (offer.category != null && !ALLOWED_CATEGORIES.has(offer.category)) return false;

  if (!hasMerchant && !hasCategory) return false;

  if (offer.cardName != null && !isSafeOfferText(offer.cardName, 120)) return false;
  if (offer.notes != null && !isSafeOfferText(offer.notes, 240)) return false;
  if (!isValidCardMatchers(offer.cardMatchers)) return false;

  if (!isNonNegativeNumberOrNull(offer.percentBack)) return false;
  if (!isNonNegativeNumberOrNull(offer.fixedValue)) return false;
  if (!isNonNegativeNumberOrNull(offer.minSpend)) return false;
  if (!isNonNegativeNumberOrNull(offer.maxReward)) return false;
  if (!isIsoDateOrNull(offer.expiresAt)) return false;

  const percentBack = Number(offer.percentBack) || 0;
  const fixedValue = Number(offer.fixedValue) || 0;
  if (percentBack <= 0 && fixedValue <= 0) return false;

  return true;
}

function isValidPublicOffersPayload(offers) {
  if (!Array.isArray(offers) || offers.length === 0 || offers.length > MAX_PUBLIC_OFFERS) return false;
  const seenIds = new Set();
  return offers.every((offer) => {
    if (!isValidPublicOffer(offer)) return false;
    const idKey = offer.id.toLowerCase();
    if (seenIds.has(idKey)) return false;
    seenIds.add(idKey);
    return true;
  });
}

// Runtime public offers. Defaults to the bundled set; replaced in place by
// injectOTAPublicOffers when a validated OTA payload is applied.
let RUNTIME_PUBLIC_OFFERS = copyPublicOffers();

/**
 * Returns the live public offers list (bundled or OTA-injected).
 * @returns {PublicOffer[]}
 */
export function getActivePublicOffers() {
  return copyPublicOffers(RUNTIME_PUBLIC_OFFERS);
}

export function isPublicOfferActive(offer, referenceDate = new Date()) {
  if (!offer?.expiresAt) return true;
  const parsed = new Date(`${offer.expiresAt}T23:59:59`);
  return Number.isFinite(parsed.getTime()) && parsed.getTime() >= referenceDate.getTime();
}

export function getPublicOfferVaultMatches(offer, cards = []) {
  const matchers = Array.isArray(offer?.cardMatchers) ? offer.cardMatchers : [];
  if (!matchers.length || !Array.isArray(cards) || !cards.length) return [];
  return cards.filter((card) => matchers.some((matcher) => offerCardMatcherMatches(card, matcher)));
}

export function getBrowseablePublicOffersForCards(cards = [], referenceDate = new Date()) {
  return getActivePublicOffers()
    .filter((offer) => isPublicOfferActive(offer, referenceDate))
    .flatMap((offer) => {
      const matches = getPublicOfferVaultMatches(offer, cards);
      if (!matches.length) return [];
      const primary = matches[0];
      return [{
        ...offer,
        matchedCardId: primary?.id == null ? null : String(primary.id),
        matchedCardName: primary?.nickname || primary?.name || offer.cardName || null,
        matchedCardCount: matches.length,
      }];
    });
}

export function getPublicOffersFromOtaEnvelope(envelope) {
  if (!isPlainObject(envelope)) return null;
  if (Array.isArray(envelope.PUBLIC_OFFERS)) return envelope.PUBLIC_OFFERS;
  if (Array.isArray(envelope.payload?.PUBLIC_OFFERS)) return envelope.payload.PUBLIC_OFFERS;
  return null;
}

export function getBundledPublicOffersPayloadEnvelope() {
  return {
    schemaVersion: PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION,
    publicOffersVersion: PUBLIC_OFFERS_PAYLOAD_VERSION,
    generatedAt: PUBLIC_OFFERS_PAYLOAD_GENERATED_AT,
    payload: {
      PUBLIC_OFFERS: copyPublicOffers(),
    },
  };
}

function publicOffersEnvelopeFailure(reason) {
  return { valid: false, reason };
}

function validatePublicOffersEnvelopeMetadata(envelope, options = {}) {
  if (!isPlainObject(envelope)) return publicOffersEnvelopeFailure("envelope_not_object");
  const expectedSchemaVersion = Number.isInteger(options.expectedSchemaVersion)
    ? options.expectedSchemaVersion
    : PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION;
  if (envelope.schemaVersion !== expectedSchemaVersion) return publicOffersEnvelopeFailure("unsupported_schema_version");

  const envelopeVersion = envelope.publicOffersVersion || envelope.catalogVersion || envelope.version;
  if (typeof envelopeVersion !== "string" || !SAFE_VERSION_PATTERN.test(envelopeVersion.trim())) {
    return publicOffersEnvelopeFailure("invalid_catalog_version");
  }

  const generatedAt = new Date(String(envelope.generatedAt || ""));
  if (!Number.isFinite(generatedAt.getTime())) return publicOffersEnvelopeFailure("invalid_generated_at");

  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const maxAgeMs = Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : PUBLIC_OFFERS_MAX_AGE_MS;
  const futureSkewMs = Number.isFinite(options.futureSkewMs) ? options.futureSkewMs : PUBLIC_OFFERS_MAX_FUTURE_SKEW_MS;
  if (generatedAt.getTime() > now.getTime() + futureSkewMs) return publicOffersEnvelopeFailure("generated_at_in_future");
  if (maxAgeMs >= 0 && now.getTime() - generatedAt.getTime() > maxAgeMs) {
    return publicOffersEnvelopeFailure("generated_at_stale");
  }

  if (envelope.signature != null && !isPlainObject(envelope.signature)) return publicOffersEnvelopeFailure("invalid_signature_metadata");
  if (envelope.publicKey != null && !isPlainObject(envelope.publicKey)) return publicOffersEnvelopeFailure("invalid_public_key_metadata");

  return {
    valid: true,
    schemaVersion: envelope.schemaVersion,
    catalogVersion: String(envelopeVersion),
    generatedAt: generatedAt.toISOString(),
    signed: Boolean(envelope.signature),
  };
}

export function validatePublicOffersOtaEnvelope(envelope, options = {}) {
  const metadata = validatePublicOffersEnvelopeMetadata(envelope, options);
  if (!metadata.valid) return metadata;
  const offers = getPublicOffersFromOtaEnvelope(envelope);
  if (!isValidPublicOffersPayload(offers)) {
    return publicOffersEnvelopeFailure("invalid_public_offers");
  }
  return {
    valid: true,
    schemaVersion: metadata.schemaVersion,
    publicOffersVersion: metadata.catalogVersion,
    generatedAt: metadata.generatedAt,
    count: offers.length,
    signed: metadata.signed,
  };
}

export function getPublicOffersWithBundledFallback(envelope, options = {}) {
  const validation = validatePublicOffersOtaEnvelope(envelope, options);
  if (!validation.valid) return copyPublicOffers();
  const offers = getPublicOffersFromOtaEnvelope(envelope);
  return isValidPublicOffersPayload(offers) ? copyPublicOffers(offers) : copyPublicOffers();
}

/**
 * Applies a validated OTA public-offers payload to the runtime set.
 * Accepts either a raw array of offers or a full/partial envelope.
 * Returns true if the runtime set was updated, false if the payload was
 * rejected (in which case the bundled set stays active).
 */
export function injectOTAPublicOffers(payload) {
  const offers = Array.isArray(payload) ? payload : getPublicOffersFromOtaEnvelope(payload);
  if (!isValidPublicOffersPayload(offers)) return false;
  RUNTIME_PUBLIC_OFFERS = copyPublicOffers(offers);
  return true;
}

/** Resets the runtime public offers to the bundled set (test/recovery use). */
export function resetPublicOffersToBundled() {
  RUNTIME_PUBLIC_OFFERS = copyPublicOffers();
}
