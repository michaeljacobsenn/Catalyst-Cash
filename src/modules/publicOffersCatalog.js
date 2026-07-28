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

import {
  publicCatalogCardMatcherMatches,
  validatePublicCatalogCardMatchers,
} from "./publicCatalogCardMatcher.js";
import { publicOfferEvidenceForCard } from "./catalogCurrentnessEvidence.js";
import { isPublicOfferEvidenceCurrent } from "./publicOfferEvidencePolicy.js";

export { isPublicOfferEvidenceCurrent };
import { PUBLIC_OFFERS_JULY_2026_EXPANSION } from "./publicOffersJuly2026Data.js";

/**
 * @typedef {Object} PublicOffer
 * @property {string} id Stable catalog id (e.g. "pub:amazon-prime-day-2026").
 * @property {string} title Human-readable legacy title.
 * @property {string} [displayTitle] Optional validated display title whose casing is preserved verbatim.
 * @property {string} [merchantName] Merchant the offer applies to.
 * @property {string} [category] One of the RewardOffersPanel category ids.
 * @property {string} [cardName] Optional card the offer is tied to.
 * @property {number} [percentBack] Percent-back value, if applicable.
 * @property {number} [fixedValue] Fixed dollar value, if applicable.
 * @property {number} [minSpend] Minimum spend to qualify, if applicable.
 * @property {number} [maxReward] Reward cap, if applicable.
 * @property {string} [startsAt] ISO yyyy-mm-dd start date, if applicable.
 * @property {string} [expiresAt] ISO yyyy-mm-dd expiry, if applicable.
 * @property {"once"|"weekly"|"monthly"|"quarterly"|"semiannual"|"annual"} [period] Benefit reset cadence.
 * @property {number} [periodLimit] Reward cap inside the current reset window.
 * @property {string} [notes] Short user-facing note.
 * @property {string} [source] Official source governing the published benefit.
 * @property {string} [secondarySource] Optional second official source when the claim needs it.
 * @property {string} [verifiedAt] ISO date when the governing source was reviewed.
 * @property {string} [evidenceScope] What the source review proves.
 * @property {"VERIFIED"|"EVIDENCE_DEBT"} evidenceStatus Whether benefit-specific source content proves this row.
 * @property {string} [evidenceDebtReason] Why a row remains published but cannot be called current.
 * @property {Array<{issuer?: string, names?: string[], exactNames?: string[], excludedNames?: string[], excludedTokens?: string[], audience?: "personal"|"business", requiresProductMatch?: boolean}>} [cardMatchers]
 *   Conservative card eligibility rules. Names match local card names/nicknames;
 *   issuer-only matches are allowed only when requiresProductMatch is false.
 */

export const PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION = 1;
export const PUBLIC_OFFERS_PAYLOAD_VERSION = "2026-07-22.1";
export const PUBLIC_OFFERS_PAYLOAD_GENERATED_AT = "2026-07-22T18:08:14.000Z";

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

const ALLOWED_OFFER_PERIODS = new Set(["once", "weekly", "monthly", "quarterly", "semiannual", "annual"]);
const ALLOWED_EVIDENCE_STATUSES = new Set(["VERIFIED", "EVIDENCE_DEBT"]);

const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const PUBLIC_OFFERS_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000; // 180 days
const PUBLIC_OFFERS_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_PUBLIC_OFFERS = 250;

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
    id: "pub:chase-sapphire-preferred-hotel-credit",
    title: "Chase Travel Hotel Credit",
    merchantName: "Chase Travel",
    category: "travel",
    cardName: "Chase Sapphire Preferred",
    fixedValue: 100,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
    notes: "Sapphire Preferred: up to $100 in annual statement credits for hotel stays purchased through Chase Travel. Eligible credited purchases do not earn points.",
  },
  {
    id: "pub:chase-sapphire-preferred-trusted-traveler-credit",
    title: "Global Entry, TSA PreCheck, or NEXUS Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Chase Sapphire Preferred",
    fixedValue: 120,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
    notes: "Sapphire Preferred: one trusted traveler application fee statement credit of up to $120 every four years. Pay an eligible provider directly with the card.",
  },
  {
    id: "pub:chase-sapphire-reserve-annual-travel-credit",
    title: "Annual Travel Credit",
    merchantName: "Travel",
    category: "travel",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 300,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: annual statement credits for eligible travel purchases. Purchases that qualify may not earn points.",
  },
  {
    id: "pub:chase-sapphire-reserve-lyft-credit",
    title: "Lyft Monthly Credit",
    merchantName: "Lyft",
    category: "travel",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 10,
    maxReward: 120,
    expiresAt: "2027-09-30",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: monthly in-app Lyft credits through Sep 30, 2027 after adding the eligible card to Lyft. Verify activation terms.",
  },
  {
    id: "pub:chase-sapphire-reserve-trusted-traveler-credit",
    title: "Global Entry, TSA PreCheck, or NEXUS Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 120,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: one trusted traveler application fee statement credit every four years. Pay directly with the card.",
  },
  {
    id: "pub:chase-sapphire-reserve-edit-hotel-credit",
    title: "The Edit Hotel Credit",
    merchantName: "Chase Travel",
    category: "travel",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 250,
    maxReward: 500,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: up to $250 per prepaid booking with The Edit, up to $500 annually. Two-night minimum; verify terms.",
  },
  {
    id: "pub:chase-sapphire-reserve-select-hotel-credit",
    title: "Select Chase Travel Hotel Credit",
    merchantName: "Chase Travel",
    category: "travel",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 250,
    expiresAt: "2026-12-31",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: prepaid Chase Travel credit for eligible select hotel brands through Dec 31, 2026. Two-night minimum.",
  },
  {
    id: "pub:chase-sapphire-reserve-exclusive-tables-credit",
    title: "Sapphire Exclusive Tables Dining Credit",
    merchantName: "OpenTable",
    category: "dining",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 150,
    maxReward: 300,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: semiannual dining credits at Sapphire Exclusive Tables restaurants on OpenTable. Verify eligible restaurants.",
  },
  {
    id: "pub:chase-sapphire-reserve-stubhub-credit",
    title: "StubHub and viagogo Credit",
    merchantName: "StubHub",
    category: "catch-all",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 150,
    maxReward: 300,
    expiresAt: "2027-12-31",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: semiannual statement credits for StubHub and viagogo purchases through Dec 31, 2027. Activation required.",
  },
  {
    id: "pub:chase-sapphire-reserve-apple-subscriptions",
    title: "Apple TV and Apple Music Subscriptions",
    merchantName: "Apple",
    category: "streaming",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 288,
    expiresAt: "2027-06-22",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: complimentary Apple TV and Apple Music subscriptions through Jun 22, 2027. Verify activation terms.",
  },
  {
    id: "pub:chase-sapphire-reserve-peloton-membership-credit",
    title: "Peloton Membership Credit",
    merchantName: "Peloton",
    category: "streaming",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 10,
    maxReward: 120,
    expiresAt: "2027-12-31",
    period: "monthly",
    periodLimit: 10,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: monthly Peloton membership statement credit through Dec 31, 2027 after activation. Verify current terms.",
  },
  {
    id: "pub:chase-ink-instacart-monthly-credit",
    title: "Instacart Monthly Credit",
    merchantName: "Instacart",
    category: "groceries",
    cardName: "Chase Ink Business Cash or Unlimited",
    fixedValue: 20,
    maxReward: 240,
    period: "monthly",
    periodLimit: 20,
    expiresAt: "2027-12-31",
    cardMatchers: [{ issuer: "Chase", names: ["Ink Business Cash", "Ink Business Unlimited"] }],
    notes: "Ink Business Cash and Ink Business Unlimited: $20 monthly Instacart credit through Dec 31, 2027 after enrolling in the complimentary three-month Instacart+ membership. Enrollment required; auto-renews at $99/year unless canceled.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-annual-travel-credit",
    title: "Annual Travel Credit",
    merchantName: "Travel",
    category: "travel",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 300,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: annual statement credits for eligible travel purchases. Purchases that qualify may not earn points.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-trusted-traveler-credit",
    title: "Global Entry, TSA PreCheck, or NEXUS Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 120,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: one trusted traveler application fee statement credit every four years. Pay directly with the card.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-edit-hotel-credit",
    title: "The Edit Hotel Credit",
    merchantName: "Chase Travel",
    category: "travel",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 250,
    maxReward: 500,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: up to $250 per prepaid booking with The Edit, up to $500 annually. Two-night minimum; verify terms.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-select-hotel-credit",
    title: "Select Chase Travel Hotel Credit",
    merchantName: "Chase Travel",
    category: "travel",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 250,
    expiresAt: "2026-12-31",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: prepaid Chase Travel credit for eligible select hotel brands through Dec 31, 2026. Two-night minimum.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-lyft-credit",
    title: "Lyft Monthly Credit",
    merchantName: "Lyft",
    category: "travel",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 10,
    maxReward: 120,
    expiresAt: "2027-09-30",
    period: "monthly",
    periodLimit: 10,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: monthly in-app Lyft credits through Sep 30, 2027. Verify current terms.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-doordash-restaurant-credit",
    title: "DoorDash Restaurant Credit",
    merchantName: "DoorDash",
    category: "dining",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 5,
    maxReward: 60,
    expiresAt: "2027-12-31",
    period: "monthly",
    periodLimit: 5,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: monthly DoorDash restaurant promo after DashPass activation through Dec 31, 2027.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-google-workspace-credit",
    title: "Google Workspace Credit",
    merchantName: "Google Workspace",
    category: "utilities",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 200,
    maxReward: 200,
    period: "annual",
    periodLimit: 200,
    expiresAt: "2027-12-31",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: up to $200 in annual statement credits for purchases made directly with Google Workspace through Dec 31, 2027.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-ziprecruiter-credit",
    title: "ZipRecruiter Credit",
    merchantName: "ZipRecruiter",
    category: "catch-all",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 200,
    maxReward: 400,
    period: "semiannual",
    periodLimit: 200,
    expiresAt: "2027-12-31",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: up to $200 in statement credits from Jan-Jun and again from Jul-Dec for direct ZipRecruiter purchases, up to $400 annually through Dec 31, 2027.",
  },
  {
    id: "pub:chase-sapphire-reserve-business-giftcards-credit",
    title: "Curated Gift Card Credit",
    merchantName: "giftcards.com",
    category: "catch-all",
    cardName: "Chase Sapphire Reserve for Business",
    fixedValue: 50,
    maxReward: 100,
    period: "semiannual",
    periodLimit: 50,
    expiresAt: "2028-10-31",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Sapphire Reserve for Business: up to $50 in statement credits from Jan-Jun and again from Jul-Dec for the eligible giftcards.com Reserve Business collection, up to $100 annually through Oct 31, 2028.",
  },
  {
    id: "pub:chase-doordash-nonrestaurant-credit",
    title: "DoorDash Non-Restaurant Credit",
    merchantName: "DoorDash",
    category: "groceries",
    cardName: "Chase Sapphire Preferred",
    fixedValue: 10,
    maxReward: 120,
    expiresAt: "2027-12-31",
    period: "monthly",
    periodLimit: 10,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
    notes: "Sapphire Preferred: monthly DoorDash non-restaurant promo for groceries, retail orders, and more after DashPass activation through Dec 31, 2027.",
  },
  {
    id: "pub:chase-doordash-restaurant-credit",
    title: "DoorDash Restaurant Credit",
    merchantName: "DoorDash",
    category: "dining",
    cardName: "Chase Sapphire Reserve",
    fixedValue: 5,
    maxReward: 60,
    expiresAt: "2027-12-31",
    period: "monthly",
    periodLimit: 5,
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Sapphire Reserve: monthly DoorDash restaurant promo after DashPass activation through Dec 31, 2027.",
  },
  {
    id: "pub:chase-freedom-doordash-quarterly-nonrestaurant-credit",
    title: "DoorDash Quarterly Non-Restaurant Credit",
    merchantName: "DoorDash",
    category: "groceries",
    cardName: "Chase Freedom",
    fixedValue: 10,
    maxReward: 40,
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
    maxReward: 120,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold"] }],
    notes: "Gold Card: monthly Uber Cash for U.S. rides or Uber Eats after adding the card to Uber. Verify enrollment and current terms.",
  },
  {
    id: "pub:amex-green-clear-plus-credit",
    title: "CLEAR Plus Credit",
    merchantName: "CLEAR Plus",
    category: "travel",
    cardName: "American Express Green Card",
    fixedValue: 209,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Green", "Amex Green", "Green Card"] }],
    notes: "Green Card: annual CLEAR Plus statement credit after paying with the card. Enrollment and CLEAR terms apply.",
  },
  {
    id: "pub:amex-gold-dunkin-credit",
    title: "Dunkin' Credit",
    merchantName: "Dunkin'",
    category: "dining",
    cardName: "American Express Gold Card",
    fixedValue: 7,
    maxReward: 84,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold"] }],
    notes: "Gold Card: monthly Dunkin' statement credit after enrollment. Confirm current terms in your Amex account.",
  },
  {
    id: "pub:amex-gold-dining-credit",
    title: "Dining Partner Credit",
    merchantName: "Grubhub",
    category: "dining",
    cardName: "American Express Gold Card",
    fixedValue: 10,
    maxReward: 120,
    period: "monthly",
    periodLimit: 10,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold"] }],
    notes: "Gold Card: up to $10 monthly at Grubhub (including Seamless), Buffalo Wild Wings, Five Guys, The Cheesecake Factory, and Wonder after enrollment. Goldbelly and Wine.com ceased eligibility June 30, 2026. Verify current terms.",
  },
  {
    id: "pub:amex-gold-resy-credit",
    title: "Resy Credit",
    merchantName: "Resy",
    category: "dining",
    cardName: "American Express Gold Card",
    fixedValue: 50,
    maxReward: 100,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold"] }],
    notes: "Gold Card: semiannual Resy credit after enrollment. Verify eligible U.S. Resy restaurants and current terms.",
  },
  {
    id: "pub:amex-platinum-uber-cash",
    title: "Uber Cash Credit",
    merchantName: "Uber",
    category: "travel",
    cardName: "American Express Platinum Card",
    fixedValue: 15,
    maxReward: 180,
    period: "monthly",
    periodLimit: 15,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: $15 in Uber Cash each month for eligible U.S. rides or orders after adding the card to Uber. Verify current terms.",
  },
  {
    id: "pub:amex-platinum-uber-one-credit",
    title: "Uber One Credit",
    merchantName: "Uber One",
    category: "travel",
    cardName: "American Express Platinum Card",
    fixedValue: 10,
    maxReward: 120,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: monthly statement credit for an auto-renewing Uber One membership after paying with the card. Verify terms.",
  },
  {
    id: "pub:amex-platinum-airline-fee-credit",
    title: "Airline Fee Credit",
    merchantName: "Airline Fees",
    category: "travel",
    cardName: "American Express Platinum Card",
    fixedValue: 200,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: annual statement credits for incidental fees charged by one selected qualifying airline. Enrollment required.",
  },
  {
    id: "pub:amex-platinum-hotel-credit",
    title: "Fine Hotels and The Hotel Collection Credit",
    merchantName: "American Express Travel",
    category: "travel",
    cardName: "American Express Platinum Card",
    fixedValue: 300,
    maxReward: 600,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: semiannual prepaid hotel credits through Amex Travel for Fine Hotels + Resorts or The Hotel Collection. Verify terms.",
  },
  {
    id: "pub:amex-platinum-clear-plus-credit",
    title: "CLEAR Plus Credit",
    merchantName: "CLEAR Plus",
    category: "travel",
    cardName: "American Express Platinum Card",
    fixedValue: 219,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: up to $219 in annual CLEAR Plus statement credits after paying with the card. Enrollment and CLEAR terms apply.",
  },
  {
    id: "pub:amex-platinum-trusted-traveler-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "American Express Platinum Card",
    fixedValue: 120,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: Global Entry statement credit every 4 years or TSA PreCheck credit every 4.5 years. Verify provider terms.",
  },
  {
    id: "pub:amex-platinum-lululemon-credit",
    title: "lululemon Credit",
    merchantName: "lululemon",
    category: "catch-all",
    cardName: "American Express Platinum Card",
    fixedValue: 75,
    maxReward: 300,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: quarterly statement credits for eligible U.S. lululemon retail and lululemon.com purchases. Enrollment required.",
  },
  {
    id: "pub:amex-platinum-oura-ring-credit",
    title: "Oura Ring Credit",
    merchantName: "Oura Ring",
    category: "catch-all",
    cardName: "American Express Platinum Card",
    fixedValue: 200,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: annual statement credit for eligible Oura Ring purchases at ouraring.com. Enrollment required.",
  },
  {
    id: "pub:amex-platinum-equinox-credit",
    title: "Equinox Credit",
    merchantName: "Equinox",
    category: "catch-all",
    cardName: "American Express Platinum Card",
    fixedValue: 300,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: annual statement credits for eligible Equinox club or Equinox+ subscriptions. Enrollment required.",
  },
  {
    id: "pub:amex-platinum-digital-entertainment-credit",
    title: "Digital Entertainment Credit",
    merchantName: "Disney+",
    category: "streaming",
    cardName: "American Express Platinum Card",
    fixedValue: 25,
    maxReward: 300,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: monthly credit for eligible streaming/news partners such as Disney+, Hulu, ESPN, Peacock, Paramount+, YouTube Premium, YouTube TV, NYT, WSJ, and others. Enrollment required.",
  },
  {
    id: "pub:amex-platinum-walmart-plus-credit",
    title: "Walmart+ Credit",
    merchantName: "Walmart+",
    category: "online_shopping",
    cardName: "American Express Platinum Card",
    fixedValue: 12.95,
    maxReward: 155,
    period: "monthly",
    periodLimit: 12.95,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: monthly Walmart+ membership statement credit after using the card for the auto-renewing membership. Verify terms.",
    source: "https://global.americanexpress.com/card-benefits/terms/platinum",
    verifiedAt: "2026-07-22",
  },
  {
    id: "pub:amex-platinum-resy-credit",
    title: "Resy Credit",
    merchantName: "Resy",
    category: "dining",
    cardName: "American Express Platinum Card",
    fixedValue: 100,
    maxReward: 400,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum"] }],
    notes: "Platinum Card: quarterly Resy credit after enrollment. Confirm eligible purchases and current terms in Amex.",
  },
  {
    id: "pub:amex-blue-cash-everyday-disney-credit",
    title: "Disney Streaming Credit",
    merchantName: "Disney+",
    category: "streaming",
    cardName: "Blue Cash Everyday Card",
    fixedValue: 7,
    maxReward: 84,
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
    maxReward: 120,
    cardMatchers: [{ issuer: "American Express", names: ["Blue Cash Preferred"] }],
    notes: "Blue Cash Preferred: monthly Disney streaming credit for eligible Disney+, Hulu, or ESPN subscriptions after enrollment.",
  },
  {
    id: "pub:amex-business-gold-walmart-plus-credit",
    title: "Walmart+ Credit",
    merchantName: "Walmart+",
    category: "online_shopping",
    cardName: "American Express Business Gold Card",
    fixedValue: 12.95,
    maxReward: 155,
    period: "monthly",
    periodLimit: 12.95,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Business Gold", "Business Gold Card"] }],
    notes: "Business Gold: monthly Walmart+ membership credit after enrollment. Verify current terms and eligible membership charges.",
    source: "https://global.americanexpress.com/card-benefits/terms/business-gold",
    verifiedAt: "2026-07-22",
  },
  {
    id: "pub:amex-business-gold-flex-business-credit",
    title: "Flexible Business Credit",
    merchantName: "FedEx",
    category: "shipping",
    cardName: "American Express Business Gold Card",
    fixedValue: 20,
    maxReward: 240,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Business Gold", "Business Gold Card"] }],
    notes: "Business Gold: shared monthly credit for eligible U.S. FedEx, Grubhub, and office supply purchases. Track the merchant you expect to use.",
  },
  {
    id: "pub:amex-business-gold-chatgpt-business-credit",
    title: "ChatGPT Business Credit",
    merchantName: "ChatGPT Business",
    category: "streaming",
    cardName: "American Express Business Gold Card",
    fixedValue: 300,
    cardMatchers: [{ issuer: "American Express", names: ["American Express Business Gold", "Business Gold Card"] }],
    notes: "Business Gold: annual statement credits for eligible U.S. ChatGPT Business subscription purchases. Verify current Amex terms.",
  },
  {
    id: "pub:amex-business-platinum-hotel-credit",
    title: "Fine Hotels and The Hotel Collection Credit",
    merchantName: "American Express Travel",
    category: "travel",
    cardName: "American Express Business Platinum Card",
    fixedValue: 300,
    maxReward: 600,
    cardMatchers: [{ issuer: "American Express", names: ["Business Platinum", "American Express Business Platinum"] }],
    notes: "Business Platinum: semiannual prepaid hotel credits through Amex Travel. The Hotel Collection requires a two-night stay.",
  },
  {
    id: "pub:amex-business-platinum-airline-fee-credit",
    title: "Airline Fee Credit",
    merchantName: "Airline Fees",
    category: "travel",
    cardName: "American Express Business Platinum Card",
    fixedValue: 200,
    cardMatchers: [{ issuer: "American Express", names: ["Business Platinum", "American Express Business Platinum"] }],
    notes: "Business Platinum: annual statement credits for incidental fees charged by one selected qualifying airline. Enrollment required.",
  },
  {
    id: "pub:amex-business-platinum-clear-plus-credit",
    title: "CLEAR Plus Credit",
    merchantName: "CLEAR Plus",
    category: "travel",
    cardName: "American Express Business Platinum Card",
    fixedValue: 219,
    cardMatchers: [{ issuer: "American Express", names: ["Business Platinum", "American Express Business Platinum"] }],
    notes: "Business Platinum: up to $219 in annual CLEAR Plus statement credits after paying with the card. Enrollment and CLEAR terms apply.",
  },
  {
    id: "pub:amex-business-platinum-hilton-credit",
    title: "Hilton for Business Credit",
    merchantName: "Hilton",
    category: "travel",
    cardName: "American Express Business Platinum Card",
    fixedValue: 50,
    maxReward: 200,
    cardMatchers: [{ issuer: "American Express", names: ["Business Platinum", "American Express Business Platinum"] }],
    notes: "Business Platinum: quarterly credits for eligible purchases made directly with Hilton after Hilton for Business enrollment.",
  },
  {
    id: "pub:amex-business-platinum-trusted-traveler-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "American Express Business Platinum Card",
    fixedValue: 120,
    cardMatchers: [{ issuer: "American Express", names: ["Business Platinum", "American Express Business Platinum"] }],
    notes: "Business Platinum: Global Entry statement credit every 4 years or TSA PreCheck credit every 4.5 years. Verify terms.",
  },
  {
    id: "pub:amex-marriott-brilliant-dining-credit",
    title: "Brilliant Dining Credit",
    merchantName: null,
    category: "dining",
    cardName: "Marriott Bonvoy Brilliant American Express Card",
    fixedValue: 25,
    maxReward: 300,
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
    maxReward: 120,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Platinum American Express Card", "Delta Platinum Card"] }],
    notes: "Delta SkyMiles Platinum: monthly Resy credit after enrollment. Confirm eligible U.S. Resy purchases in Amex.",
  },
  {
    id: "pub:amex-delta-platinum-rideshare-credit",
    title: "Rideshare Credit",
    merchantName: "Uber",
    category: "travel",
    cardName: "Delta SkyMiles Platinum American Express Card",
    fixedValue: 10,
    maxReward: 120,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Platinum American Express Card", "Delta Platinum Card"] }],
    notes: "Delta SkyMiles Platinum: monthly U.S. rideshare credit after enrollment. Delivery and non-rideshare services are excluded.",
  },
  {
    id: "pub:amex-delta-reserve-resy-credit",
    title: "Resy Credit",
    merchantName: "Resy",
    category: "dining",
    cardName: "Delta SkyMiles Reserve American Express Card",
    fixedValue: 20,
    maxReward: 240,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Reserve American Express Card", "Delta Reserve Card"] }],
    notes: "Delta SkyMiles Reserve: monthly Resy credit after enrollment. Confirm eligible U.S. Resy purchases in Amex.",
  },
  {
    id: "pub:amex-delta-reserve-rideshare-credit",
    title: "Rideshare Credit",
    merchantName: "Uber",
    category: "travel",
    cardName: "Delta SkyMiles Reserve American Express Card",
    fixedValue: 10,
    maxReward: 120,
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Reserve American Express Card", "Delta Reserve Card"] }],
    notes: "Delta SkyMiles Reserve: monthly U.S. rideshare credit after enrollment. Delivery and non-rideshare services are excluded.",
  },
  {
    id: "pub:capital-one-venture-x-travel-credit",
    title: "Capital One Travel Credit",
    merchantName: "Capital One Travel",
    category: "travel",
    cardName: "Capital One Venture X",
    fixedValue: 300,
    cardMatchers: [{ issuer: "Capital One", names: ["Capital One Venture X Rewards", "Venture X Rewards"] }],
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
    id: "pub:capital-one-venture-x-business-anniversary-miles",
    title: "Anniversary Miles",
    merchantName: "Capital One Travel",
    category: "travel",
    cardName: "Capital One Venture X Business",
    fixedValue: 100,
    cardMatchers: [{ issuer: "Capital One", names: ["Venture X Business", "Capital One Venture X Business"] }],
    notes: "Venture X Business: 10,000 anniversary bonus miles each year after your first account anniversary. Value shown as travel statement value.",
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
    id: "pub:capital-one-venture-x-anniversary-miles",
    title: "Anniversary Miles",
    merchantName: "Capital One Travel",
    category: "travel",
    cardName: "Capital One Venture X",
    fixedValue: 100,
    cardMatchers: [{ issuer: "Capital One", names: ["Capital One Venture X Rewards", "Venture X Rewards"] }],
    notes: "Venture X: 10,000 anniversary bonus miles each year after your first account anniversary. Value shown as travel statement value.",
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
    id: "pub:citi-strata-elite-hotel-credit",
    title: "Citi Travel Hotel Credit",
    merchantName: "Citi Travel",
    category: "travel",
    cardName: "Citi Strata Elite",
    fixedValue: 300,
    cardMatchers: [{ issuer: "Citi", names: ["Strata Elite", "Citi Strata Elite"] }],
    notes: "Citi Strata Elite: annual hotel benefit for eligible Citi Travel hotel stays of two nights or more. Verify current terms.",
  },
  {
    id: "pub:citi-strata-elite-splurge-credit",
    title: "Splurge Credit",
    merchantName: null,
    category: "catch-all",
    cardName: "Citi Strata Elite",
    fixedValue: 200,
    cardMatchers: [{ issuer: "Citi", names: ["Strata Elite", "Citi Strata Elite"] }],
    notes: "Citi Strata Elite: annual statement credits for your selected eligible brands such as American Airlines, Best Buy, or Live Nation.",
  },
  {
    id: "pub:citi-strata-elite-blacklane-credit",
    title: "Blacklane Credit",
    merchantName: "Blacklane",
    category: "travel",
    cardName: "Citi Strata Elite",
    fixedValue: 100,
    maxReward: 200,
    cardMatchers: [{ issuer: "Citi", names: ["Strata Elite", "Citi Strata Elite"] }],
    notes: "Citi Strata Elite: semiannual credits for eligible Blacklane purchases. Verify booking and statement credit terms.",
  },
  {
    id: "pub:citi-aadvantage-executive-trusted-traveler-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Citi / AAdvantage Executive World Elite Mastercard",
    fixedValue: 120,
    cardMatchers: [{ issuer: "Citi", names: ["AAdvantage Executive", "Citi AAdvantage Executive"] }],
    notes: "Citi AAdvantage Executive: Global Entry or TSA PreCheck application fee credit every 4 years. Verify current terms.",
  },
  {
    id: "pub:citi-aadvantage-globe-trusted-traveler-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Citi / AAdvantage Globe Mastercard",
    fixedValue: 120,
    cardMatchers: [{ issuer: "Citi", names: ["AAdvantage Globe", "Citi AAdvantage Globe"] }],
    notes: "Citi AAdvantage Globe: trusted traveler application fee statement credit for eligible Global Entry or TSA PreCheck purchases. Verify current terms.",
  },
  {
    id: "pub:citi-aadvantage-globe-inflight-credit",
    title: "American Airlines Inflight Credit",
    merchantName: "American Airlines",
    category: "travel",
    cardName: "Citi / AAdvantage Globe Mastercard",
    fixedValue: 100,
    cardMatchers: [{ issuer: "Citi", names: ["AAdvantage Globe", "Citi AAdvantage Globe"] }],
    notes: "Citi AAdvantage Globe: annual statement credits for eligible American Airlines inflight purchases. Verify current terms.",
  },
  {
    id: "pub:citi-aadvantage-globe-splurge-credit",
    title: "Lifestyle Credit",
    merchantName: null,
    category: "catch-all",
    cardName: "Citi / AAdvantage Globe Mastercard",
    fixedValue: 100,
    cardMatchers: [{ issuer: "Citi", names: ["AAdvantage Globe", "Citi AAdvantage Globe"] }],
    notes: "Citi AAdvantage Globe: annual statement credits for selected eligible brands such as 1stDibs, AAdvantage Hotels, Future Personal Training, and Live Nation.",
  },
  {
    id: "pub:citi-aadvantage-globe-turo-credit",
    title: "Turo Credit",
    merchantName: "Turo",
    category: "travel",
    cardName: "Citi / AAdvantage Globe Mastercard",
    fixedValue: 30,
    maxReward: 240,
    period: "annual",
    periodLimit: 240,
    cardMatchers: [{ issuer: "Citi", names: ["AAdvantage Globe", "Citi AAdvantage Globe"] }],
    notes: "Citi AAdvantage Globe: up to $30 per completed eligible Turo trip, up to $240 each calendar year, after linking the card through Turo.com/Globe. Verify current terms.",
  },
  {
    id: "pub:wells-fargo-autograph-journey-airline-credit",
    title: "Annual Airline Credit",
    merchantName: "Airlines",
    category: "travel",
    cardName: "Wells Fargo Autograph Journey Card",
    fixedValue: 50,
    minSpend: 50,
    cardMatchers: [{ issuer: "Wells Fargo", names: ["Wells Fargo Autograph Journey", "Autograph Journey"] }],
    notes: "Autograph Journey: one annual statement credit after the first airline purchase of at least $50. Verify merchant category terms.",
  },
  {
    id: "pub:us-bank-altitude-connect-trusted-traveler-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "U.S. Bank Altitude Connect Visa Signature Card",
    fixedValue: 100,
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Altitude Connect", "Altitude Connect"] }],
    notes: "Altitude Connect: statement credit after paying a Global Entry or TSA PreCheck application fee with the card. Verify terms.",
  },
  {
    id: "pub:us-bank-altitude-go-streaming-credit",
    title: "Streaming Service Credit",
    merchantName: "Streaming Services",
    category: "streaming",
    cardName: "U.S. Bank Altitude Go Visa Signature Card",
    fixedValue: 15,
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Altitude Go Visa Signature Card", "Altitude Go Visa Signature Card"] }],
    notes: "Altitude Go: annual streaming service credit for eligible purchases such as Netflix, Apple TV, Spotify, and more. Verify current terms.",
  },
  {
    id: "pub:us-bank-triple-cash-software-credit",
    title: "Software Subscription Credit",
    merchantName: "QuickBooks",
    category: "online_shopping",
    cardName: "U.S. Bank Triple Cash Rewards Visa Business Card",
    fixedValue: 100,
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Triple Cash Rewards Visa Business Card", "Triple Cash Rewards Visa Business Card", "U.S. Bank Triple Cash Business"] }],
    notes: "Triple Cash Business: annual credit for eligible recurring software subscriptions such as FreshBooks or QuickBooks. Verify terms.",
  },
  {
    id: "pub:bofa-premium-rewards-airline-incidental-credit",
    title: "Airline Incidental Credit",
    merchantName: "Airline Fees",
    category: "travel",
    cardName: "Bank of America Premium Rewards",
    fixedValue: 100,
    cardMatchers: [
      { issuer: "Bank of America", names: ["Bank of America Premium Rewards credit card", "Premium Rewards credit card", "Premium Rewards Visa Signature"] },
      { issuer: "Merrill", names: ["Premium Rewards credit card", "Premium Rewards Visa Signature"] },
    ],
    notes: "Premium Rewards: annual airline incidental statement credits for qualifying purchases such as baggage, seat upgrades, in-flight services, and lounge fees.",
  },
  {
    id: "pub:bofa-premium-rewards-trusted-traveler-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Bank of America Premium Rewards",
    fixedValue: 100,
    cardMatchers: [
      { issuer: "Bank of America", names: ["Bank of America Premium Rewards credit card", "Premium Rewards credit card", "Premium Rewards Visa Signature"] },
      { issuer: "Merrill", names: ["Premium Rewards credit card", "Premium Rewards Visa Signature"] },
    ],
    notes: "Premium Rewards: airport security statement credit toward Global Entry or TSA PreCheck application fees every four years.",
  },
  {
    id: "pub:bofa-premium-rewards-elite-lifestyle-credit",
    title: "Lifestyle Credit",
    merchantName: null,
    category: "streaming",
    cardName: "Bank of America Premium Rewards Elite",
    fixedValue: 150,
    cardMatchers: [
      { issuer: "Bank of America", names: ["Premium Rewards Elite"] },
      { issuer: "Merrill", names: ["Premium Rewards Elite Visa Infinite", "Premium Rewards Elite"] },
    ],
    notes: "Premium Rewards Elite: annual lifestyle statement credits for eligible streaming, food delivery, fitness, and rideshare purchases. Verify current terms.",
  },
  {
    id: "pub:bofa-premium-rewards-elite-airline-incidental-credit",
    title: "Airline Incidental Credit",
    merchantName: "Airline Fees",
    category: "travel",
    cardName: "Bank of America Premium Rewards Elite",
    fixedValue: 300,
    cardMatchers: [
      { issuer: "Bank of America", names: ["Premium Rewards Elite"] },
      { issuer: "Merrill", names: ["Premium Rewards Elite Visa Infinite", "Premium Rewards Elite"] },
    ],
    notes: "Premium Rewards Elite: annual airline incidental statement credits for qualifying purchases such as baggage, seat upgrades, in-flight services, and lounge fees.",
  },
  {
    id: "pub:bofa-premium-rewards-elite-trusted-traveler-credit",
    title: "Global Entry or TSA PreCheck Credit",
    merchantName: "Global Entry",
    category: "travel",
    cardName: "Bank of America Premium Rewards Elite",
    fixedValue: 120,
    cardMatchers: [
      { issuer: "Bank of America", names: ["Premium Rewards Elite"] },
      { issuer: "Merrill", names: ["Premium Rewards Elite Visa Infinite", "Premium Rewards Elite"] },
    ],
    notes: "Premium Rewards Elite: airport security statement credit toward Global Entry or TSA PreCheck application fees every four years.",
  },
  ...PUBLIC_OFFERS_JULY_2026_EXPANSION,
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

function isHttpsUrl(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function normalizeOfferPeriod(value) {
  const key = normalizeText(value).replace(/\s+/g, "_").replace(/-/g, "_");
  if (!key) return null;
  if (key === "none" || key === "one_time" || key === "one_use" || key === "single_use") return "once";
  if (key === "week" || key === "weekly") return "weekly";
  if (key === "month" || key === "monthly") return "monthly";
  if (key === "quarter" || key === "quarterly") return "quarterly";
  if (key === "semiannual" || key === "semi_annually" || key === "semi_annual" || key === "half_year" || key === "twice_yearly") return "semiannual";
  if (key === "year" || key === "yearly" || key === "annual" || key === "annually") return "annual";
  return ALLOWED_OFFER_PERIODS.has(key) ? key : null;
}

function inferPublicOfferPeriod(offer) {
  const explicit = normalizeOfferPeriod(offer?.period);
  if (explicit) return explicit;
  const text = normalizeText(`${offer?.title || ""} ${offer?.notes || ""}`);
  if (/\bweekly\b|\bweek\b/.test(text)) return "weekly";
  if (/\bmonthly\b|\beach month\b|\bper month\b/.test(text)) return "monthly";
  if (/\bquarterly\b|\beach quarter\b|\bper quarter\b/.test(text)) return "quarterly";
  if (/\bsemiannual\b|\bsemi annually\b|\bsemi annual\b|\btwice yearly\b|\btwice a year\b|\bevery six months\b/.test(text)) return "semiannual";
  if (/\bannual\b|\bannually\b|\beach year\b|\bper year\b|\byearly\b|\banniversary\b/.test(text)) return "annual";

  const fixedValue = Number(offer?.fixedValue) || 0;
  const maxReward = Number(offer?.maxReward) || 0;
  if (fixedValue > 0 && maxReward > fixedValue) {
    const ratio = maxReward / fixedValue;
    if (ratio >= 10 && ratio <= 13) return "monthly";
    if (ratio >= 3.5 && ratio <= 4.5) return "quarterly";
    if (ratio >= 1.8 && ratio <= 2.2) return "semiannual";
  }

  return "once";
}

/**
 * @param {PublicOffer[]} [offers]
 * @returns {PublicOffer[]}
 */
function copyPublicOffers(offers = BUNDLED_PUBLIC_OFFERS) {
  return offers.map((offer) => {
    const normalizedExplicitPeriod = offer.period == null ? null : normalizeOfferPeriod(offer.period);
    const period = offer.period != null && !normalizedExplicitPeriod
      ? offer.period
      : inferPublicOfferPeriod(offer);
    const periodLimit = offer.periodLimit == null && period !== "once" && Number(offer.fixedValue) > 0
      ? Number(offer.fixedValue)
      : offer.periodLimit;
    const sourceEvidence = publicOfferEvidenceForCard(offer.cardName, offer.id);
    const evidenceStatus = sourceEvidence?.evidenceStatus
      || (ALLOWED_EVIDENCE_STATUSES.has(offer.evidenceStatus) ? offer.evidenceStatus : "EVIDENCE_DEBT");
    const evidenceDebtReason = sourceEvidence?.evidenceDebtReason
      || offer.evidenceDebtReason
      || "no current benefit-specific official-source proof is attached";
    const copied = {
      ...offer,
      ...(sourceEvidence
        ? {
            source: sourceEvidence.source,
            ...(sourceEvidence.secondarySource ? { secondarySource: sourceEvidence.secondarySource } : {}),
            evidenceStatus: sourceEvidence.evidenceStatus,
            ...(sourceEvidence.reviewedAt ? { verifiedAt: sourceEvidence.reviewedAt } : {}),
            evidenceScope: sourceEvidence.evidenceScope,
          }
        : {}),
      evidenceStatus,
      ...(evidenceStatus === "EVIDENCE_DEBT" ? { evidenceDebtReason } : {}),
      title: offer.displayTitle ?? formatPublicOfferTitle(offer.title),
      period,
      periodLimit,
    };
    if (sourceEvidence?.evidenceStatus === "EVIDENCE_DEBT") delete copied.verifiedAt;
    if (sourceEvidence?.evidenceStatus === "VERIFIED") delete copied.evidenceDebtReason;
    return copied;
  });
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
  if (offer.displayTitle != null && !isSafeOfferText(offer.displayTitle, 120)) return false;

  const hasMerchant = offer.merchantName == null ? false : isSafeOfferText(offer.merchantName, 120);
  if (offer.merchantName != null && !hasMerchant) return false;

  const hasCategory = offer.category == null ? false : ALLOWED_CATEGORIES.has(offer.category);
  if (offer.category != null && !ALLOWED_CATEGORIES.has(offer.category)) return false;

  if (!hasMerchant && !hasCategory) return false;

  if (offer.cardName != null && !isSafeOfferText(offer.cardName, 120)) return false;
  if (offer.notes != null && !isSafeOfferText(offer.notes, 240)) return false;
  if (offer.source != null && !isHttpsUrl(offer.source)) return false;
  if (offer.secondarySource != null && !isHttpsUrl(offer.secondarySource)) return false;
  if (!ALLOWED_EVIDENCE_STATUSES.has(offer.evidenceStatus)) return false;
  if (!isIsoDateOrNull(offer.verifiedAt)) return false;
  if (offer.evidenceScope != null && !isSafeOfferText(offer.evidenceScope, 120)) return false;
  if (offer.evidenceStatus === "VERIFIED") {
    if (!isHttpsUrl(offer.source) || offer.verifiedAt == null || !isSafeOfferText(offer.evidenceScope, 120) || offer.evidenceDebtReason != null) return false;
  } else if (!isSafeOfferText(offer.evidenceDebtReason, 240)) {
    return false;
  }
  if (!validatePublicCatalogCardMatchers(offer.cardMatchers, {
    maxMatchers: 12,
    maxIssuerLength: 80,
    maxNameLength: 120,
  })) return false;

  if (!isNonNegativeNumberOrNull(offer.percentBack)) return false;
  if (!isNonNegativeNumberOrNull(offer.fixedValue)) return false;
  if (!isNonNegativeNumberOrNull(offer.minSpend)) return false;
  if (!isNonNegativeNumberOrNull(offer.maxReward)) return false;
  if (!isNonNegativeNumberOrNull(offer.periodLimit)) return false;
  if (!isIsoDateOrNull(offer.startsAt)) return false;
  if (!isIsoDateOrNull(offer.expiresAt)) return false;
  if (offer.period != null && !normalizeOfferPeriod(offer.period)) return false;
  if (offer.startsAt && offer.expiresAt && offer.startsAt > offer.expiresAt) return false;

  const percentBack = Number(offer.percentBack) || 0;
  const fixedValue = Number(offer.fixedValue) || 0;
  if (percentBack <= 0 && fixedValue <= 0) return false;

  return true;
}

function isValidPublicOffersPayload(offers) {
  if (!Array.isArray(offers) || offers.length === 0 || offers.length > MAX_PUBLIC_OFFERS) return false;
  const normalizedOffers = offers.map((offer) => isPlainObject(offer) ? copyPublicOffers([offer])[0] : offer);
  const seenIds = new Set();
  return normalizedOffers.every((offer) => {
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
  if (offer?.startsAt) {
    const start = new Date(`${offer.startsAt}T00:00:00`);
    if (Number.isFinite(start.getTime()) && start.getTime() > referenceDate.getTime()) return false;
  }
  if (!offer?.expiresAt) return true;
  const parsed = new Date(`${offer.expiresAt}T23:59:59`);
  return Number.isFinite(parsed.getTime()) && parsed.getTime() >= referenceDate.getTime();
}

export function getPublicOfferVaultMatches(offer, cards = []) {
  const matchers = Array.isArray(offer?.cardMatchers) ? offer.cardMatchers : [];
  if (!matchers.length || !Array.isArray(cards) || !cards.length) return [];
  return cards.filter((card) => matchers.some((matcher) => publicCatalogCardMatcherMatches(card, matcher)));
}

export function getBrowseablePublicOffersForCards(cards = [], referenceDate = new Date()) {
  return getActivePublicOffers()
    .filter((offer) => isPublicOfferEvidenceCurrent(offer, referenceDate) && isPublicOfferActive(offer, referenceDate))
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
