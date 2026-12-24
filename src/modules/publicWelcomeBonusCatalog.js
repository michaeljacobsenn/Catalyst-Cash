/**
 * Catalyst Cash - Public Welcome Bonus Catalog
 *
 * Manually reviewed card welcome-bonus offers that ride the same build-free OTA
 * catalog as reward rates and public card perks. This is a browse/reference
 * list for the tracker, not an eligibility engine. The user still confirms and
 * can edit terms before relying on an offer.
 */

import { getDecisionRowWindowDays } from "../../shared/recordCurrentnessRuntime.js";
import {
  publicCatalogCardMatcherMatches,
  validatePublicCatalogCardMatchers,
} from "./publicCatalogCardMatcher.js";
import { PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS } from "./publicWelcomeBonusExpansionData.js";

export const PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION = 1;
export const PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION = "2026-09-11.2";
export const PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT = "2026-09-11T13:57:26.000Z";
export const PUBLIC_WELCOME_BONUS_ROW_MAX_AGE_DAYS = 7;
export const RETIRED_PUBLIC_WELCOME_BONUS_IDS = Object.freeze([
  "bonus:amex-gold-100000-6000-180",
  "bonus:andrews-titanium-10000-1500-90",
  "bonus:barclays-princess-20000-1000-90",
  "bonus:us-bank-business-altitude-connect-75000-6000-180",
  "bonus:chase-sapphire-preferred-100000-5000-90", "bonus:chase-world-of-hyatt-business-60000-5000-90", "bonus:chase-freedom-flex-200-500-90", "bonus:chase-ink-business-cash-1000-8000-120", "bonus:chase-ink-business-unlimited-1000-8000-120", "bonus:capital-one-savor-250-500-90", "bonus:wells-fargo-active-cash-200-500-90", "bonus:us-bank-cash-plus-250-1000-90", "bonus:chase-marriott-bonvoy-bold-60000-1000-90", "bonus:chase-ihg-premier-140000-3000-90", "bonus:chase-ihg-traveler-80000-2000-90", "bonus:td-business-solutions-400-3000-90", "bonus:chase-ihg-premier-business-140000-4000-90", "bonus:chase-southwest-premier-business-60000-3000-90", "bonus:chase-united-business-100000-5000-90", "bonus:chase-united-club-business-100000-5000-90", "bonus:chase-united-explorer-50000-3000-90", "bonus:chase-united-quest-60000-4000-90", "bonus:chase-united-gateway-30000-1000-90", "bonus:chase-united-club-infinite-80000-5000-90", "bonus:chase-aeroplan-60000-3000-90", "bonus:chase-world-of-hyatt-45000-5000-90", "bonus:navy-federal-flagship-35000-3500-90", "bonus:amex-delta-gold-business-60000-4000-180", "bonus:amex-delta-platinum-business-70000-6000-180", "bonus:amex-delta-reserve-business-80000-10000-180", "bonus:us-bank-altitude-go-20000-1000-90", "bonus:us-bank-altitude-connect-20000-1000-90", "bonus:amex-delta-gold-80000-2000-180", "bonus:amex-delta-platinum-90000-3000-180", "bonus:amex-delta-reserve-100000-5000-180", "bonus:amex-marriott-brilliant-150000-8000-180", "bonus:amex-marriott-bevy-135000-7000-180",
]);
const RETIRED_PUBLIC_WELCOME_BONUS_ID_SET = new Set(RETIRED_PUBLIC_WELCOME_BONUS_IDS);
const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const PUBLIC_WELCOME_BONUSES_MAX_AGE_MS = 65 * 24 * 60 * 60 * 1000;
const PUBLIC_WELCOME_BONUSES_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_PUBLIC_WELCOME_BONUSES = 300;

const TITLE_CASE_OVERRIDES = new Map([
  ["aaa", "AAA"],
  ["aadvantage", "AAdvantage"],
  ["amex", "Amex"],
  ["att", "AT&T"],
  ["cashrewards", "cashRewards"],
  ["citi", "Citi"],
  ["egift", "eGift"],
  ["ihg", "IHG"],
  ["jetblue", "JetBlue"],
  ["mileup", "MileUp"],
  ["penfed", "PenFed"],
  ["precheck", "PreCheck"],
  ["skymiles", "SkyMiles"],
  ["td", "TD"],
  ["tsa", "TSA"],
  ["tsa precheck", "TSA PreCheck"],
  ["us", "U.S."],
  ["u.s.", "U.S."],
]);

/**
 * @typedef {Object} PublicWelcomeBonus
 * @property {string} id Stable catalog id, prefixed with `bonus:`.
 * @property {string} issuer Legacy institution name.
 * @property {string} [displayIssuer] Optional validated institution display name whose casing is preserved verbatim.
 * @property {string} cardName Card product the offer applies to.
 * @property {string} title Legacy display title.
 * @property {string} [displayTitle] Optional validated display title whose casing is preserved verbatim.
 * @property {number} rewardAmount Numeric reward amount.
 * @property {string} rewardCurrency Rewards currency key used by signupBonuses.ts.
 * @property {number} spendRequired Required net purchases.
 * @property {number} spendWindowDays Window from account opening.
 * @property {boolean} [isVariableOffer] True for issuer "up to" or preapproved-variable offers.
 * @property {boolean} [limitedTime] True for elevated limited-time promos; the catalog validator requires endsAt when set.
 * @property {boolean} [instantOffer] True for granted-on-approval offers with no spend goal; spendRequired and spendWindowDays must be 0 and the entry is browse-only (not trackable).
 * @property {string} [startsAt] ISO yyyy-mm-dd if the public offer has a published start.
 * @property {string} [endsAt] ISO yyyy-mm-dd if the public offer has a published end.
 * @property {string} [endsAtInstant] Exact UTC ISO instant when issuer terms publish a time zone.
 * @property {string} [supersedesId] Retired catalog definition replaced by this materially different offer.
 * @property {Array<{rewardAmount: number, rewardCurrency: string, cumulativeSpendRequired: number, incrementalSpendRequired?: number, spendWindowDays: number}>} [spendStages] Source-published cumulative spend stages.
 * @property {{amountUsd: number, kind: "method_specific"|"maximum", methods: string[]}} [redemptionValue] Issuer-stated redemption value without converting the primary reward to cash.
 * @property {{amountUsd: number, spendRequired: number, spendWindowDays: number}} [statementCredit] Additional statement-credit component.
 * @property {{firstYearAmountUsd: number, ongoingAmountUsd: number, introductoryPeriodMonths: number}} [annualFee] Promotional and ongoing annual fee.
 * @property {string} [verifiedAt] Legacy ISO date when the row was reviewed; this metadata does not prove the monetary terms.
 * @property {string} [source] Primary public source page.
 * @property {string[]} [supportingSources] Additional official sources needed to prove distinct terms.
 * @property {string} [notes] Short user-facing caveat.
 * @property {Array<{issuer?: string, names?: string[], exactNames?: string[], excludedNames?: string[], excludedTokens?: string[], audience?: "personal"|"business", requiresProductMatch?: boolean}>} [cardMatchers]
 */

/** @type {PublicWelcomeBonus[]} */
const BUNDLED_PUBLIC_WELCOME_BONUSES = [
  {
    id: "bonus:chase-sapphire-reserve-100000-6000-90",
    issuer: "Chase",
    cardName: "Chase Sapphire Reserve",
    title: "Sapphire Reserve welcome bonus",
    rewardAmount: 100000,
    rewardCurrency: "CHASE_UR",
    spendRequired: 6000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Public Chase page showed 100,000 points after $6,000 in purchases in the first 3 months. Sapphire-family restrictions apply.",
  },
  {
    id: "bonus:chase-sapphire-preferred-75000-5000-90",
    supersedesId: "bonus:chase-sapphire-preferred-100000-5000-90",
    issuer: "Chase",
    cardName: "Chase Sapphire Preferred",
    title: "Sapphire Preferred welcome bonus",
    rewardAmount: 75000,
    rewardCurrency: "CHASE_UR",
    spendRequired: 5000,
    spendWindowDays: 90,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
    notes: "Public Chase page showed 75,000 points after $5,000 in purchases in the first 3 months. The offer is unavailable while this card is open; prior ownership or a prior bonus for this card may affect eligibility, and Chase may consider cards opened and closed.",
  },
  {
    id: "bonus:chase-freedom-unlimited-200-500-90",
    issuer: "Chase",
    cardName: "Chase Freedom Unlimited",
    title: "Freedom Unlimited cash bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited",
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Unlimited", "Chase Freedom Unlimited"] }],
    notes: "Public Chase page showed $200 after $500 in 3 months. Verify 24-month product bonus limits.",
  },
  {
    id: "bonus:chase-freedom-flex-250-500-90", supersedesId: "bonus:chase-freedom-flex-200-500-90",
    issuer: "Chase",
    cardName: "Chase Freedom Flex",
    title: "Freedom Flex cash bonus",
    rewardAmount: 250,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://creditcards.chase.com/cash-back-credit-cards/freedom/flex",
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Flex", "Chase Freedom Flex"] }],
    notes: "Public Chase page showed $250 after $500 in purchases in the first 3 months. Current holders and prior recipients within 24 months are excluded; verify eligibility.",
  },
  {
    id: "bonus:chase-ink-business-preferred-100000-8000-90",
    issuer: "Chase",
    cardName: "Ink Business Preferred",
    title: "Ink Preferred business bonus",
    rewardAmount: 100000,
    rewardCurrency: "CHASE_UR",
    spendRequired: 8000,
    spendWindowDays: 90,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/small-business-credit-cards/ink-business-preferred",
    cardMatchers: [{ issuer: "Chase", names: ["Ink Business Preferred"] }],
    notes: "Public Chase page showed a 100,000-point new offer after $8,000 in 3 months. Business-card eligibility applies.",
  },
  {
    id: "bonus:chase-prime-visa-150-instant",
    issuer: "Chase",
    cardName: "Prime Visa",
    title: "Prime Visa Amazon gift card on approval",
    rewardAmount: 150,
    rewardCurrency: "CASH",
    spendRequired: 0,
    spendWindowDays: 0,
    instantOffer: true,
    isVariableOffer: true,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/cash-back-credit-cards/amazon-prime-rewards",
    cardMatchers: [{ issuer: "Chase", names: ["Prime Visa", "Amazon Prime Rewards Visa", "Amazon Prime Visa"] }],
    notes: "$150 Amazon gift card loaded on approval with an eligible Prime membership ($50 on the non-Prime Amazon Visa). No spend requirement; amount varies over the year, so check the page before applying.",
  },
  {
    id: "bonus:chase-disney-inspire-300-instant",
    issuer: "Chase",
    cardName: "Disney Inspire Visa",
    title: "Disney Inspire eGift on approval",
    rewardAmount: 300,
    rewardCurrency: "CASH",
    spendRequired: 0,
    spendWindowDays: 0,
    instantOffer: true,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/rewards-credit-cards/disney/inspire",
    cardMatchers: [{ issuer: "Chase", names: ["Disney Inspire Visa", "Disney Inspire Visa Card"] }],
    notes: "Public Chase page showed a $300 Disney Gift Card eGift available upon approval. This is the instant portion of the current $500 cardmember offer.",
  },
  {
    id: "bonus:chase-disney-inspire-200-1000-90",
    issuer: "Chase",
    cardName: "Disney Inspire Visa",
    title: "Disney Inspire statement credit",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/rewards-credit-cards/disney/inspire",
    cardMatchers: [{ issuer: "Chase", names: ["Disney Inspire Visa", "Disney Inspire Visa Card"] }],
    notes: "Public Chase page showed a $200 statement credit after $1,000 in purchases in the first 3 months. This is the spend-based portion of the current $500 cardmember offer.",
  },
  {
    id: "bonus:chase-ink-business-cash-750-6000-90", supersedesId: "bonus:chase-ink-business-cash-1000-8000-120",
    issuer: "Chase",
    cardName: "Ink Business Cash",
    title: "Ink Business Cash Bonus",
    rewardAmount: 750,
    rewardCurrency: "CASH",
    spendRequired: 6000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://creditcards.chase.com/business-credit-cards/ink/cash",
    cardMatchers: [{ issuer: "Chase", names: ["Ink Business Cash"] }],
    notes: "Public Chase page showed $750 cash back after $6,000 in purchases in the first 3 months. Prior ownership of this card or another Chase business card without an annual fee may affect bonus eligibility.",
  },
  {
    id: "bonus:chase-ink-business-unlimited-750-6000-90", supersedesId: "bonus:chase-ink-business-unlimited-1000-8000-120",
    issuer: "Chase",
    cardName: "Ink Business Unlimited",
    title: "Ink Business Unlimited Bonus",
    rewardAmount: 750,
    rewardCurrency: "CASH",
    spendRequired: 6000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://creditcards.chase.com/business-credit-cards/ink/unlimited",
    cardMatchers: [{ issuer: "Chase", names: ["Ink Business Unlimited"] }],
    notes: "Public Chase page showed $750 cash back after $6,000 in purchases in the first 3 months. Prior ownership of this card or another Chase business card without an annual fee may affect bonus eligibility.",
  },
  {
    id: "bonus:chase-ink-business-premier-1000-10000-90",
    issuer: "Chase",
    cardName: "Ink Business Premier",
    title: "Ink Business Premier bonus",
    rewardAmount: 1000,
    rewardCurrency: "CASH",
    spendRequired: 10000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://creditcards.chase.com/business-credit-cards/ink/premier",
    cardMatchers: [{ issuer: "Chase", names: ["Ink Business Premier"] }],
    notes: "Public Chase page showed $1,000 cash back after $10,000 in 3 months. Business-card eligibility applies.",
  },
  {
    id: "bonus:chase-sapphire-reserve-business-200000-30000-180",
    issuer: "Chase",
    cardName: "Chase Sapphire Reserve for Business",
    title: "Sapphire Reserve Business welcome bonus",
    rewardAmount: 200000,
    rewardCurrency: "CHASE_UR",
    spendRequired: 30000,
    spendWindowDays: 180,
    verifiedAt: "2026-10-04",
    source: "https://creditcards.chase.com/business-credit-cards/sapphire/reserve",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve for Business", "Chase Sapphire Reserve Business"] }],
    notes: "Public Chase page showed 200,000 points after $30,000 in purchases in the first 6 months. Business-card eligibility applies.",
  },
  {
    id: "bonus:chase-southwest-priority-60000-2000-90",
    issuer: "Chase",
    cardName: "Southwest Rapid Rewards Priority",
    title: "Southwest Priority Bonus",
    rewardAmount: 60000,
    rewardCurrency: "SOUTHWEST_RR",
    spendRequired: 2000,
    spendWindowDays: 90,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/priority",
    cardMatchers: [{ issuer: "Chase", names: ["Southwest Rapid Rewards Priority", "Southwest Priority"] }],
    notes: "Public Chase page showed 60,000 bonus points after $2,000 in purchases in the first 3 months. Purchase APR was 19.24%-27.74% variable and the annual fee was $229. Southwest card restrictions apply.",
  },
  {
    id: "bonus:chase-southwest-premier-55000-1500-90",
    issuer: "Chase",
    cardName: "Southwest Rapid Rewards Premier",
    title: "Southwest Premier Bonus",
    rewardAmount: 55000,
    rewardCurrency: "SOUTHWEST_RR",
    spendRequired: 1500,
    spendWindowDays: 90,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/premier",
    cardMatchers: [{ issuer: "Chase", names: ["Southwest Rapid Rewards Premier", "Southwest Premier"] }],
    notes: "Public Chase page showed 55,000 bonus points after $1,500 in purchases in the first 3 months. Purchase APR was 19.24%-27.74% variable and the annual fee was $149. Southwest card restrictions apply.",
  },
  {
    id: "bonus:chase-southwest-plus-50000-1000-90",
    issuer: "Chase",
    cardName: "Southwest Rapid Rewards Plus",
    title: "Southwest Plus Bonus",
    rewardAmount: 50000,
    rewardCurrency: "SOUTHWEST_RR",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-09-11",
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/plus",
    cardMatchers: [{ issuer: "Chase", names: ["Southwest Rapid Rewards Plus", "Southwest Plus"] }],
    notes: "Public Chase page showed 50,000 bonus points after $1,000 in purchases in the first 3 months. Purchase APR was 19.24%-27.74% variable and the annual fee was $99. Southwest card restrictions apply.",
  },
  {
    id: "bonus:capital-one-venture-x-75000-4000-90",
    issuer: "Capital One",
    cardName: "Venture X Rewards",
    title: "Venture X miles bonus",
    rewardAmount: 75000,
    rewardCurrency: "CAPITAL_ONE",
    spendRequired: 4000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-08",
    source: "https://www.capitalone.com/credit-cards/venture-x/",
    cardMatchers: [{ issuer: "Capital One", names: ["Venture X", "Venture X Rewards"] }],
    notes: "Public Capital One page showed 75,000 miles after $4,000 in 3 months. Verify Venture-family 48-month limits.",
  },
  {
    id: "bonus:capital-one-venture-75000-4000-90",
    issuer: "Capital One",
    cardName: "Venture Rewards",
    title: "Venture miles bonus",
    rewardAmount: 75000,
    rewardCurrency: "CAPITAL_ONE",
    spendRequired: 4000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/credit-cards/venture/",
    cardMatchers: [{ issuer: "Capital One", names: ["Venture Rewards", "Capital One Venture Rewards"] }],
    notes: "Public Capital One page showed 75,000 miles after $4,000 in 3 months. Verify before tracking.",
  },
  {
    id: "bonus:capital-one-venture-business-100000-10000-90",
    issuer: "Capital One",
    cardName: "Venture Business",
    title: "Venture Business miles bonus",
    rewardAmount: 100000,
    rewardCurrency: "CAPITAL_ONE",
    spendRequired: 10000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/small-business/credit-cards/venture-business/",
    cardMatchers: [{ issuer: "Capital One", names: ["Venture Business", "Capital One Venture Business"] }],
    notes: "Public Capital One page showed 100,000 bonus miles after $10,000 in the first 3 months. Purchase APR shown on the source page was 24.49% variable. Business-card eligibility applies.",
  },
  {
    id: "bonus:capital-one-ventureone-business-50000-4500-90",
    issuer: "Capital One",
    cardName: "VentureOne Business",
    title: "VentureOne Business miles bonus",
    rewardAmount: 50000,
    rewardCurrency: "CAPITAL_ONE",
    spendRequired: 4500,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/small-business/credit-cards/ventureone-business/",
    cardMatchers: [{ issuer: "Capital One", names: ["VentureOne Business", "Capital One VentureOne Business"] }],
    notes: "Public Capital One page showed 50,000 miles after $4,500 in the first 3 months. Purchase APR shown on the source page was 16.74% to 22.74% variable. Business-card eligibility applies.",
  },
  {
    id: "bonus:capital-one-spark-cash-1000-10000-90",
    issuer: "Capital One",
    cardName: "Spark Cash",
    title: "Spark Cash business bonus",
    rewardAmount: 1000,
    rewardCurrency: "CASH",
    spendRequired: 10000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/small-business/credit-cards/spark-cash/",
    cardMatchers: [{ issuer: "Capital One", names: ["Spark Cash", "Capital One Spark Cash"] }],
    notes: "Public Capital One page showed a $1,000 cash bonus after $10,000 in the first 3 months. Purchase APR shown on the source page was 24.49% variable. Business-card eligibility applies.",
  },
  {
    id: "bonus:capital-one-spark-cash-select-750-6000-90",
    issuer: "Capital One",
    cardName: "Spark Cash Select",
    title: "Spark Cash Select business bonus",
    rewardAmount: 750,
    rewardCurrency: "CASH",
    spendRequired: 6000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/",
    cardMatchers: [{ issuer: "Capital One", names: ["Spark Cash Select", "Capital One Spark Cash Select"] }],
    notes: "Public Capital One page showed a $750 cash bonus after $6,000 in the first 3 months. Purchase APR shown on the source page was 16.74% to 22.74% variable. Business-card eligibility applies.",
  },
  {
    id: "bonus:capital-one-spark-cash-plus-2000-30000-90",
    issuer: "Capital One",
    cardName: "Spark Cash Plus",
    title: "Spark Cash Plus Business Bonus",
    rewardAmount: 2000,
    rewardCurrency: "CASH",
    spendRequired: 30000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/small-business/credit-cards/spark-cash-plus/",
    cardMatchers: [{ issuer: "Capital One", names: ["Spark Cash Plus", "Capital One Spark Cash Plus"] }],
    notes: "Public Capital One page showed a $2,000 cash bonus after $30,000 in the first 3 months, plus an additional $2,000 for every $500,000 spent in the first year. The card is designed to be paid in full and has no preset spending limit.",
  },
  {
    id: "bonus:capital-one-venture-x-business-150000-30000-90",
    issuer: "Capital One",
    cardName: "Venture X Business",
    title: "Venture X Business miles bonus",
    rewardAmount: 150000,
    rewardCurrency: "CAPITAL_ONE",
    spendRequired: 30000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/small-business/credit-cards/venture-x-business/",
    cardMatchers: [{ issuer: "Capital One", names: ["Venture X Business", "Capital One Venture X Business"] }],
    notes: "Public Capital One page showed 150,000 miles after $30,000 in 3 months. Business-card eligibility applies.",
  },
  {
    id: "bonus:capital-one-savor-200-500-90", supersedesId: "bonus:capital-one-savor-250-500-90",
    issuer: "Capital One",
    cardName: "Savor Cash Rewards",
    title: "Savor cash bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/credit-cards/savor/",
    cardMatchers: [{ issuer: "Capital One", names: ["Savor Cash Rewards", "Capital One Savor Cash Rewards"] }],
    notes: "Public Capital One page showed $200 after $500 in purchases in the first 3 months for eligible Savor primary account holders applying through that page.",
  },
  {
    id: "bonus:capital-one-quicksilver-200-500-90",
    issuer: "Capital One",
    cardName: "Quicksilver Cash Rewards",
    title: "Quicksilver cash bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.capitalone.com/credit-cards/cash-back/quicksilver/",
    cardMatchers: [{ issuer: "Capital One", names: ["Quicksilver Cash Rewards", "Capital One Quicksilver Cash Rewards"] }],
    notes: "Public Capital One page showed $200 after $500 in 3 months. Verify product eligibility.",
  },
  {
    id: "bonus:amex-platinum-175000-12000-180",
    issuer: "American Express",
    cardName: "The Platinum Card from American Express",
    title: "Platinum Card welcome offer",
    rewardAmount: 175000,
    rewardCurrency: "AMEX_MR",
    spendRequired: 12000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
    cardMatchers: [{ issuer: "American Express", names: ["The Platinum Card from American Express", "American Express Platinum Card", "Amex Platinum"] }],
    notes: "Public Amex page showed an as-high-as 175,000 point offer after $12,000 in 6 months. Edit amount if your approved offer differs.",
  },
  {
    id: "bonus:amex-gold-100000-8000-180",
    supersedesId: "bonus:amex-gold-100000-6000-180",
    issuer: "American Express",
    cardName: "American Express Gold Card",
    title: "Gold Card welcome offer",
    rewardAmount: 100000,
    rewardCurrency: "AMEX_MR",
    spendRequired: 8000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-07-26",
    source: "https://www.americanexpress.com/en-us/credit-cards/apply/terms/personal/gold-card/25330-10-0/",
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold", "Gold Card"] }],
    notes: "Amex terms showed an as-high-as 100,000 Membership Rewards offer after $8,000 in 6 months. Approved offers vary; confirm your exact offer before tracking.",
  },
  {
    id: "bonus:amex-blue-cash-preferred-300-3000-180",
    issuer: "American Express",
    cardName: "American Express Blue Cash Preferred Card",
    title: "Blue Cash Preferred welcome offer",
    rewardAmount: 300,
    rewardCurrency: "CASH",
    spendRequired: 3000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/us/credit-cards/card/blue-cash-preferred/",
    cardMatchers: [{ issuer: "American Express", names: ["Blue Cash Preferred", "American Express Blue Cash Preferred Card"] }],
    notes: "Public Amex page showed an as-high-as $300 cash back offer after $3,000 in 6 months. Edit amount if your approved offer differs.",
  },
  {
    id: "bonus:amex-blue-cash-everyday-200-2000-180",
    issuer: "American Express",
    cardName: "American Express Blue Cash Everyday Card",
    title: "Blue Cash Everyday welcome offer",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 2000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/us/credit-cards/card/blue-cash-everyday/",
    cardMatchers: [{ issuer: "American Express", names: ["Blue Cash Everyday", "American Express Blue Cash Everyday Card"] }],
    notes: "Public Amex page showed an as-high-as $200 cash back offer after $2,000 in 6 months. Edit amount if your approved offer differs.",
  },
  {
    id: "bonus:amex-delta-gold-80000-3000-180",
    issuer: "American Express",
    cardName: "Delta SkyMiles Gold American Express Card",
    title: "Delta Gold miles welcome offer",
    rewardAmount: 80000,
    rewardCurrency: "DELTA_SKYMILES",
    spendRequired: 3000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-10-04", supersedesId: "bonus:amex-delta-gold-80000-2000-180", statementCredit: {"amountUsd":250,"spendRequired":3000,"spendWindowDays":180}, endsAt: "2026-11-04", limitedTime: true,
    source: "https://www.delta.com/us/en/skymiles/airline-credit-cards/american-express-personal-cards",
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Gold American Express Card", "Delta Gold"] }],
    notes: "Delta's official gold card section showed an as-high-as 80,000-mile offer plus a $250 statement credit after $3,000 in eligible purchases in the first 6 months. Offers vary and applicants may be ineligible. Offer ends November 4, 2026.",
  },
  {
    id: "bonus:amex-delta-reserve-50000-10000-180",
    issuer: "American Express",
    cardName: "Delta SkyMiles Reserve American Express Card",
    title: "Delta Reserve miles welcome offer",
    rewardAmount: 50000,
    rewardCurrency: "DELTA_SKYMILES",
    spendRequired: 10000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-10-04", supersedesId: "bonus:amex-delta-reserve-100000-5000-180", endsAt: "2026-11-04", limitedTime: true,
    source: "https://www.delta.com/us/en/skymiles/airline-credit-cards/american-express-personal-cards",
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Reserve American Express Card", "Delta Reserve"] }],
    notes: "Delta's official Reserve section showed 50,000 miles plus two round-trip Delta Comfort flight certificates after $10,000 in purchases in the first 6 months. This record covers only the miles; certificates are not represented. Offers vary and eligibility applies. Offer ends November 4, 2026.",
  },
  {
    id: "bonus:amex-delta-platinum-90000-4000-180",
    issuer: "American Express",
    cardName: "Delta SkyMiles Platinum American Express Card",
    title: "Delta Platinum miles welcome offer",
    rewardAmount: 90000,
    rewardCurrency: "DELTA_SKYMILES",
    spendRequired: 4000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-10-04", supersedesId: "bonus:amex-delta-platinum-90000-3000-180", statementCredit: {"amountUsd":300,"spendRequired":4000,"spendWindowDays":180}, endsAt: "2026-11-04", limitedTime: true,
    source: "https://www.delta.com/us/en/skymiles/airline-credit-cards/american-express-personal-cards",
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Platinum American Express Card", "Delta Platinum"] }],
    notes: "Delta's official platinum card section showed an as-high-as 90,000-mile offer plus a $300 statement credit after $4,000 in eligible purchases in the first 6 months. Offers vary and applicants may be ineligible. Offer ends November 4, 2026.",
  },
  {
    id: "bonus:amex-hilton-honors-100000-2000-180",
    issuer: "American Express",
    cardName: "Hilton Honors American Express Card",
    title: "Hilton Honors welcome offer",
    rewardAmount: 100000,
    rewardCurrency: "HILTON_HONORS",
    spendRequired: 2000,
    spendWindowDays: 180,
    verifiedAt: "2026-07-26",
    limitedTime: true,
    endsAt: "2026-07-29",
    endsAtInstant: "2026-07-30T06:59:00.000Z",
    statementCredit: { amountUsd: 100, spendRequired: 2000, spendWindowDays: 180 },
    source: "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/hilton-honors-credit-card/25330-10-0",
    cardMatchers: [{ issuer: "American Express", names: ["Hilton Honors American Express Card"] }],
    notes: "Amex terms showed 100,000 Hilton points plus a $100 statement credit after $2,000 in 6 months. Offer ends July 29, 2026 at 11:59 PM MST.",
  },
  {
    id: "bonus:amex-hilton-surpass-130000-3000-180",
    issuer: "American Express",
    cardName: "Hilton Honors American Express Surpass Card",
    title: "Hilton Surpass welcome offer",
    rewardAmount: 130000,
    rewardCurrency: "HILTON_HONORS",
    spendRequired: 3000,
    spendWindowDays: 180,
    verifiedAt: "2026-07-26",
    limitedTime: true,
    endsAt: "2026-07-29",
    endsAtInstant: "2026-07-30T06:59:00.000Z",
    annualFee: { firstYearAmountUsd: 0, ongoingAmountUsd: 150, introductoryPeriodMonths: 12 },
    source: "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/hilton-honors-surpass-credit-card/25330-10-0",
    cardMatchers: [{ issuer: "American Express", names: ["Hilton Honors American Express Surpass", "Hilton Surpass"] }],
    notes: "Amex terms showed 130,000 Hilton points after $3,000 in 6 months, with a $0 first-year annual fee then $150. Offer ends July 29, 2026 at 11:59 PM MST.",
  },
  {
    id: "bonus:amex-hilton-aspire-175000-6000-180",
    issuer: "American Express",
    cardName: "Hilton Honors American Express Aspire Card",
    title: "Hilton Aspire welcome offer",
    rewardAmount: 175000,
    rewardCurrency: "HILTON_HONORS",
    spendRequired: 6000,
    spendWindowDays: 180,
    verifiedAt: "2026-07-26",
    limitedTime: true,
    endsAt: "2026-07-29",
    endsAtInstant: "2026-07-30T06:59:00.000Z",
    source: "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/hilton-honors-aspire-credit-card/25330-10-0",
    cardMatchers: [{ issuer: "American Express", names: ["Hilton Honors American Express Aspire", "Hilton Aspire"] }],
    notes: "Amex terms showed 175,000 Hilton points after $6,000 in 6 months. Offer ends July 29, 2026 at 11:59 PM MST.",
  },
  {
    id: "bonus:amex-marriott-brilliant-100000-6000-180",
    issuer: "American Express",
    cardName: "Marriott Bonvoy Brilliant American Express Card",
    title: "Marriott Bonvoy Brilliant welcome offer",
    rewardAmount: 100000,
    rewardCurrency: "MARRIOTT_BONVOY",
    spendRequired: 6000,
    spendWindowDays: 180,
    verifiedAt: "2026-10-05", supersedesId: "bonus:amex-marriott-brilliant-150000-8000-180",
    source: "https://www.marriott.com/credit-cards/american-express-credit-cards.mi",
    cardMatchers: [{ issuer: "American Express", names: ["Marriott Bonvoy Brilliant", "Bonvoy Brilliant"] }],
    notes: "Marriott's current Brilliant card section showed 100,000 bonus points after $6,000 in purchases within the first 6 months. The prior additional 50,000-point spending stage is absent from this current offer.",
  },
  {
    id: "bonus:amex-business-platinum-300000-20000-90",
    issuer: "American Express",
    cardName: "The Business Platinum Card from American Express",
    title: "Business Platinum welcome offer",
    rewardAmount: 300000,
    rewardCurrency: "AMEX_MR",
    spendRequired: 20000,
    spendWindowDays: 90,
    isVariableOffer: true,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/en-us/business/credit-cards/campaign/home/compare/",
    cardMatchers: [{ issuer: "American Express", names: ["The Business Platinum Card from American Express", "American Express Business Platinum", "Business Platinum"] }],
    notes: "Public Amex business comparison page showed an as-high-as 300,000-point offer after $20,000 in purchases in the first 3 months. Approved offers may vary.",
  },
  {
    id: "bonus:amex-business-gold-200000-15000-90",
    issuer: "American Express",
    cardName: "American Express Business Gold Card",
    title: "Business Gold welcome offer",
    rewardAmount: 200000,
    rewardCurrency: "AMEX_MR",
    spendRequired: 15000,
    spendWindowDays: 90,
    isVariableOffer: true,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/en-us/business/credit-cards/campaign/home/compare/",
    cardMatchers: [{ issuer: "American Express", names: ["American Express Business Gold Card", "American Express Business Gold", "Business Gold"] }],
    notes: "Public Amex business comparison page showed an as-high-as 200,000-point offer after $15,000 in purchases in the first 3 months. Approved offers may vary.",
  },
  {
    id: "bonus:amex-blue-business-plus-15000-3000-90",
    issuer: "American Express",
    cardName: "American Express Blue Business Plus Card",
    title: "Blue Business Plus welcome offer",
    rewardAmount: 15000,
    rewardCurrency: "AMEX_MR",
    spendRequired: 3000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/en-us/business/credit-cards/campaign/home/compare/",
    cardMatchers: [{ issuer: "American Express", names: ["American Express Blue Business Plus Card", "Blue Business Plus"] }],
    notes: "Public Amex business comparison page showed 15,000 Membership Rewards points after $3,000 in eligible purchases in the first 3 months.",
  },
  {
    id: "bonus:amex-blue-business-cash-250-3000-90",
    issuer: "American Express",
    cardName: "American Express Blue Business Cash Card",
    title: "Blue Business Cash welcome offer",
    rewardAmount: 250,
    rewardCurrency: "CASH",
    spendRequired: 3000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/en-us/business/credit-cards/campaign/home/compare/",
    cardMatchers: [{ issuer: "American Express", names: ["American Express Blue Business Cash Card", "Blue Business Cash"] }],
    notes: "Public Amex business comparison page showed a $250 statement credit after $3,000 in eligible purchases in the first 3 months.",
  },
  {
    id: "bonus:amex-graphite-business-cash-1500-50000-180",
    issuer: "American Express",
    cardName: "American Express Graphite Business Cash Unlimited Card",
    title: "Graphite Business Cash Welcome Offer",
    rewardAmount: 1500,
    rewardCurrency: "CASH",
    spendRequired: 50000,
    spendWindowDays: 180,
    verifiedAt: "2026-07-13",
    source: "https://www.americanexpress.com/en-us/business/credit-cards/campaign/home/compare/",
    cardMatchers: [{ issuer: "American Express", names: ["American Express Graphite Business Cash Unlimited Card", "Graphite Business Cash Unlimited Card", "Graphite Business Cash Unlimited"] }],
    notes: "Public Amex business comparison page showed $1,500 cash back after $50,000 in purchases in the first 6 months.",
  },
  {
    id: "bonus:citi-strata-premier-60000-4000-90",
    issuer: "Citi",
    cardName: "Citi Strata Premier Card",
    title: "Strata Premier points bonus",
    rewardAmount: 60000,
    rewardCurrency: "CITI_TYP",
    spendRequired: 4000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.citi.com/usc/lpaca/citi/rewards/stratapremier/external_1sp25/index.html",
    cardMatchers: [{ issuer: "Citi", names: ["Citi Strata Premier", "Strata Premier"] }],
    notes: "Citi landing page showed 60,000 ThankYou points after $4,000 in the first 3 months. 48-month Premier/Strata Premier bonus limits apply; offers vary by entry path.",
  },
  {
    id: "bonus:citi-strata-20000-1000-90",
    issuer: "Citi",
    cardName: "Citi Strata Card",
    title: "Citi Strata points bonus",
    rewardAmount: 20000,
    rewardCurrency: "CITI_TYP",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.citi.com/credit-cards/citi-strata-credit-card",
    cardMatchers: [{ issuer: "Citi", names: ["Citi Strata Card", "Citi Strata"] }],
    notes: "Public Citi page rendered 20,000 ThankYou points after $1,000 in purchases in the first 3 months. The 48-month Strata/Rewards+ product-family restriction applies.",
  },
  {
    id: "bonus:citi-strata-elite-75000-6000-90",
    issuer: "Citi",
    cardName: "Citi Strata Elite Card",
    title: "Citi Strata Elite points bonus",
    rewardAmount: 75000,
    rewardCurrency: "CITI_TYP",
    spendRequired: 6000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.citi.com/credit-cards/citi-strata-elite-credit-card",
    cardMatchers: [{ issuer: "Citi", names: ["Citi Strata Elite Card", "Citi Strata Elite", "Strata Elite"] }],
    notes: "Public Citi page rendered 75,000 ThankYou points after $6,000 in purchases in the first 3 months. A 48-month Strata Elite bonus restriction applies.",
  },
  {
    id: "bonus:citi-aadvantage-globe-60000-4000-90",
    issuer: "Citi",
    cardName: "Citi / AAdvantage Globe Mastercard",
    title: "AAdvantage Globe miles bonus",
    rewardAmount: 60000,
    rewardCurrency: "AA_AADVANTAGE",
    spendRequired: 4000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.citi.com/credit-cards/citi-aadvantage-globe-mastercard",
    cardMatchers: [{ issuer: "Citi", names: ["Citi / AAdvantage Globe Mastercard", "Citi AAdvantage Globe", "AAdvantage Globe"] }],
    notes: "Public Citi page rendered 60,000 AAdvantage miles after $4,000 in purchases in the first 3 months. A 48-month Globe product bonus restriction applies.",
  },
  {
    id: "bonus:citi-aadvantage-platinum-select-80000-3500-120",
    issuer: "Citi",
    cardName: "Citi / AAdvantage Platinum Select World Elite Mastercard",
    title: "AAdvantage Platinum Select miles bonus",
    rewardAmount: 80000,
    rewardCurrency: "AA_AADVANTAGE",
    spendRequired: 3500,
    spendWindowDays: 120,
    verifiedAt: "2026-07-13",
    source: "https://www.citi.com/credit-cards/citi-aadvantage-platinum-select-world-elite-mastercard",
    cardMatchers: [{ issuer: "Citi", names: ["Citi / AAdvantage Platinum Select World Elite Mastercard", "Citi AAdvantage Platinum Select", "AAdvantage Platinum Select"] }],
    notes: "Public Citi page rendered 80,000 AAdvantage miles after $3,500 in purchases in the first 4 months. A 48-month Platinum Select product bonus restriction applies.",
  },
  {
    id: "bonus:citi-aadvantage-executive-70000-7000-90",
    issuer: "Citi",
    cardName: "Citi / AAdvantage Executive World Elite Mastercard",
    title: "AAdvantage Executive miles bonus",
    rewardAmount: 70000,
    rewardCurrency: "AA_AADVANTAGE",
    spendRequired: 7000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.citi.com/credit-cards/citi-aadvantage-executive-world-elite-mastercard",
    cardMatchers: [{ issuer: "Citi", names: ["Citi / AAdvantage Executive World Elite Mastercard", "Citi AAdvantage Executive", "AAdvantage Executive"] }],
    notes: "Public Citi page rendered 70,000 AAdvantage miles after $7,000 in purchases in the first 3 months. A 48-month Executive product bonus restriction applies.",
  },
  {
    id: "bonus:citi-att-points-plus-200-1000-90",
    issuer: "Citi",
    cardName: "AT&T Points Plus Card From Citi",
    title: "AT&T Points Plus statement credit",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.citi.com/credit-cards/citi-att-pointsplus-credit-card",
    cardMatchers: [{ issuer: "Citi", names: ["AT&T Points Plus Card From Citi", "AT&T Points Plus Card", "AT&T Points Plus"] }],
    notes: "Public Citi page rendered a $200 statement credit after $1,000 in purchases in the first 3 months. This is separate from the card's recurring monthly statement credit.",
  },
  {
    id: "bonus:citi-custom-cash-200-1500-180",
    issuer: "Citi",
    cardName: "Citi Custom Cash Card",
    title: "Custom Cash welcome bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1500,
    spendWindowDays: 180,
    verifiedAt: "2026-07-13",
    source: "https://www.citi.com/credit-cards/citi-custom-cash-credit-card",
    cardMatchers: [{ issuer: "Citi", names: ["Citi Custom Cash", "Custom Cash"] }],
    notes: "Public Citi page showed $200 after $1,500 in 6 months on some acquisition paths. Offers vary by entry path.",
  },
  {
    id: "bonus:citi-double-cash-200-1500-180",
    issuer: "Citi",
    cardName: "Citi Double Cash Credit Card",
    title: "Double Cash welcome bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1500,
    spendWindowDays: 180,
    verifiedAt: "2026-10-05",
    source: "https://www.citi.com/credit-cards/citi-double-cash-credit-card",
    cardMatchers: [{ issuer: "Citi", names: ["Citi Double Cash", "Double Cash"] }],
    notes: "Public Citi product page showed $200 after $1,500 in purchases in the first 6 months.",
  },
  {
    id: "bonus:bofa-customized-cash-200-1000-90",
    issuer: "Bank of America",
    cardName: "Bank of America Customized Cash Rewards credit card",
    title: "Customized Cash online bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-19",
    source: "https://www.bankofamerica.com/credit-cards/products/cash-back-credit-card/",
    cardMatchers: [
      { issuer: "Bank of America", names: ["Customized Cash Rewards"] },
      { issuer: "Merrill", names: ["Customized Cash Rewards Visa Signature", "Customized Cash Rewards"] },
    ],
    notes: "Public Bank of America product page showed a $200 online cash rewards bonus after $1,000 in purchases in the first 90 days.",
  },
  {
    id: "bonus:bofa-unlimited-cash-200-1000-90",
    issuer: "Bank of America",
    cardName: "Bank of America Unlimited Cash Rewards credit card",
    title: "Unlimited Cash online bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-19",
    source: "https://www.bankofamerica.com/credit-cards/products/unlimited-cash-back-credit-card/",
    cardMatchers: [
      { issuer: "Bank of America", names: ["Bank of America Unlimited Cash Rewards credit card", "Unlimited Cash Rewards"] },
      { issuer: "Merrill", names: ["Unlimited Cash Rewards Visa Signature", "Unlimited Cash Rewards"] },
    ],
    notes: "Public Bank of America product page showed a $200 online cash rewards bonus after $1,000 in purchases in the first 90 days.",
  },
  {
    id: "bonus:bofa-premium-rewards-60000-4000-90",
    issuer: "Bank of America",
    cardName: "Bank of America Premium Rewards credit card",
    title: "Premium Rewards online bonus",
    rewardAmount: 60000,
    rewardCurrency: "BOFA_POINTS",
    spendRequired: 4000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-13",
    source: "https://www.bankofamerica.com/credit-cards/products/premium-rewards-credit-card/",
    cardMatchers: [
      { issuer: "Bank of America", names: ["Bank of America Premium Rewards credit card", "Premium Rewards credit card"] },
      { issuer: "Merrill", names: ["Premium Rewards Visa Signature", "Premium Rewards credit card"] },
    ],
    notes: "Public Bank of America product page showed 60,000 online bonus points after $4,000 in purchases in the first 90 days.",
  },
  {
    id: "bonus:bofa-travel-rewards-25000-1000-90",
    issuer: "Bank of America",
    cardName: "Bank of America Travel Rewards credit card",
    title: "Travel Rewards online bonus",
    rewardAmount: 25000,
    rewardCurrency: "BOFA_POINTS",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-18",
    source: "https://www.bankofamerica.com/credit-cards/products/travel-rewards-credit-card/",
    cardMatchers: [
      { issuer: "Bank of America", names: ["Bank of America Travel Rewards credit card", "Travel Rewards credit card"] },
      { issuer: "Merrill", names: ["Travel Rewards Visa Signature", "Travel Rewards credit card"] },
    ],
    notes: "Public Bank of America product page showed 25,000 online bonus points after $1,000 in purchases in the first 90 days.",
  },
  {
    id: "bonus:bofa-premium-rewards-elite-75000-5000-90",
    issuer: "Bank of America",
    cardName: "Bank of America Premium Rewards Elite credit card",
    title: "Premium Rewards Elite online bonus",
    rewardAmount: 75000,
    rewardCurrency: "BOFA_POINTS",
    spendRequired: 5000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-18",
    source: "https://www.bankofamerica.com/credit-cards/products/premium-rewards-elite-credit-card/",
    cardMatchers: [
      { issuer: "Bank of America", names: ["Premium Rewards Elite"] },
      { issuer: "Merrill", names: ["Premium Rewards Elite Visa Infinite", "Premium Rewards Elite"] },
    ],
    notes: "Public Bank of America product page showed 75,000 online bonus points after $5,000 in purchases in the first 90 days.",
  },
  {
    id: "bonus:wells-fargo-active-cash-100-500-90", supersedesId: "bonus:wells-fargo-active-cash-200-500-90",
    issuer: "Wells Fargo",
    cardName: "Wells Fargo Active Cash Card",
    title: "Active Cash cash rewards bonus",
    rewardAmount: 100,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.wellsfargo.com/credit-cards/active-cash/terms/",
    cardMatchers: [{ issuer: "Wells Fargo", names: ["Wells Fargo Active Cash Card", "Active Cash Card"] }],
    notes: "Public Wells Fargo terms showed a $100 cash rewards bonus after $500 in purchases in the first 3 months.",
  },
  {
    id: "bonus:wells-fargo-autograph-20000-1000-90",
    issuer: "Wells Fargo",
    cardName: "Wells Fargo Autograph Card",
    title: "Autograph points bonus",
    rewardAmount: 20000,
    rewardCurrency: "WELLS_FARGO",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.wellsfargo.com/credit-cards/autograph-visa/terms/",
    cardMatchers: [{ issuer: "Wells Fargo", names: ["Wells Fargo Autograph Card", "Wells Fargo Autograph Visa Card", "Autograph Card"] }],
    notes: "Public Wells Fargo terms showed 20,000 points after $1,000 in net purchases within 3 months. 48-month product bonus limits apply.",
  },
  {
    id: "bonus:wells-fargo-autograph-journey-60000-4000-90",
    issuer: "Wells Fargo",
    cardName: "Wells Fargo Autograph Journey Card",
    title: "Autograph Journey points bonus",
    rewardAmount: 60000,
    rewardCurrency: "WELLS_FARGO",
    spendRequired: 4000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.wellsfargo.com/credit-cards/autograph-journey-visa/terms/",
    cardMatchers: [{ issuer: "Wells Fargo", names: ["Wells Fargo Autograph Journey Card", "Autograph Journey Card"] }],
    notes: "Public Wells Fargo terms showed 60,000 points after $4,000 in 3 months. 48-month product bonus limits apply.",
  },
  {
    id: "bonus:wells-fargo-signify-business-cash-500-5000-90",
    issuer: "Wells Fargo",
    cardName: "Signify Business Cash Card by Wells Fargo",
    title: "Signify Business Cash bonus",
    rewardAmount: 500,
    rewardCurrency: "CASH",
    spendRequired: 5000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04",
    source: "https://www.wellsfargo.com/biz/business-credit/credit-cards/signify-business-cash-credit-card-terms-conditions/",
    cardMatchers: [{ issuer: "Wells Fargo", names: ["Signify Business Cash", "Signify Business Cash Card"] }],
    notes: "Public Wells Fargo terms showed $500 cash rewards after $5,000 in qualifying purchases within 3 months.",
  },
  {
    id: "bonus:us-bank-altitude-go-20000-us-bank-points-1000-90",
    issuer: "US Bank",
    cardName: "U.S. Bank Altitude Go Visa Signature Card",
    title: "Altitude Go points bonus",
    rewardAmount: 20000,
    rewardCurrency: "US_BANK_POINTS",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04", supersedesId: "bonus:us-bank-altitude-go-20000-1000-90",
    source: "https://www.usbank.com/credit-cards/altitude-go-visa-signature-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Altitude Go Visa Signature Card", "Altitude Go Visa Signature Card"] }],
    notes: "U.S. Bank showed 20,000 bonus points after $1,000 in eligible net purchases within 90 days. This record retains raw issuer points; no current dollar redemption value is represented. Existing/previous product cardmembers who received its bonus within five years are ineligible.",
  },
  {
    id: "bonus:us-bank-altitude-connect-20000-us-bank-points-1000-90",
    issuer: "US Bank",
    cardName: "U.S. Bank Altitude Connect Visa Signature Card",
    title: "Altitude Connect points bonus",
    rewardAmount: 20000,
    rewardCurrency: "US_BANK_POINTS",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04", supersedesId: "bonus:us-bank-altitude-connect-20000-1000-90",
    source: "https://www.usbank.com/credit-cards/altitude-connect-visa-signature-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Altitude Connect Visa Signature Card", "Altitude Connect Visa Signature Card"] }],
    notes: "U.S. Bank showed 20,000 bonus points after $1,000 in eligible net purchases within 90 days. This record retains raw issuer points; no current dollar redemption value is represented. Existing/previous product cardmembers who received its bonus within five years are ineligible.",
  },
  {
    id: "bonus:us-bank-cash-plus-200-1000-90",
    issuer: "US Bank",
    cardName: "U.S. Bank Cash+ Visa Signature Card",
    title: "Cash+ rewards bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-10-04", supersedesId: "bonus:us-bank-cash-plus-250-1000-90",
    source: "https://www.usbank.com/credit-cards/cash-plus-visa-signature-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Cash+ Visa Signature Card", "Cash+ Visa Signature Card"] }],
    notes: "Public U.S. Bank page showed a $200 rewards bonus after $1,000 in eligible purchases in the first 90 days.",
  },
  {
    id: "bonus:us-bank-shopper-cash-250-2000-120",
    issuer: "US Bank",
    cardName: "U.S. Bank Shopper Cash Rewards Visa Signature Card",
    title: "Shopper Cash Rewards bonus",
    rewardAmount: 250,
    rewardCurrency: "CASH",
    spendRequired: 2000,
    spendWindowDays: 120,
    verifiedAt: "2026-07-13",
    source: "https://www.usbank.com/credit-cards.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Shopper Cash Rewards Visa Signature Card", "Shopper Cash Rewards Visa Signature Card"] }],
    notes: "Public U.S. Bank card comparison terms showed a $250 bonus after $2,000 in eligible purchases in the first 120 days.",
  },
  {
    id: "bonus:us-bank-triple-cash-business-750-6000-180",
    issuer: "US Bank",
    cardName: "U.S. Bank Triple Cash Rewards Visa Business Card",
    title: "Triple Cash Business bonus",
    rewardAmount: 750,
    rewardCurrency: "CASH",
    spendRequired: 6000,
    spendWindowDays: 180,
    verifiedAt: "2026-10-04",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-triple-cash-back-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Triple Cash Rewards Visa Business Card", "Triple Cash Rewards"] }],
    notes: "Public U.S. Bank page showed $750 cash back after $6,000 in eligible purchases within 180 days.",
  },
  {
    id: "bonus:us-bank-business-altitude-connect-75000-us-bank-points-6000-180",
    supersedesId: "bonus:us-bank-business-altitude-connect-75000-6000-180",
    issuer: "US Bank",
    cardName: "U.S. Bank Business Altitude Connect Visa Signature Card",
    title: "Business Altitude Connect bonus",
    rewardAmount: 75000,
    rewardCurrency: "US_BANK_POINTS",
    spendRequired: 6000,
    spendWindowDays: 180,
    verifiedAt: "2026-10-04",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-altitude-connect-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Business Altitude Connect", "Business Altitude Connect"] }],
    notes: "U.S. Bank showed 75,000 bonus points after $6,000 in eligible net purchases on the account owner's card within 180 days. This record retains raw issuer points; the observed offer states eligible maximum-value redemption methods without a current dollar amount.",
  },
  {
    id: "bonus:us-bank-business-leverage-60000-6000-120",
    issuer: "US Bank",
    cardName: "U.S. Bank Business Leverage Visa Signature Card",
    title: "Business Leverage bonus",
    rewardAmount: 600,
    rewardCurrency: "CASH",
    spendRequired: 6000,
    spendWindowDays: 120,
    verifiedAt: "2026-07-18",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-leverage-rewards-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Business Leverage", "Business Leverage Visa Signature"] }],
    notes: "Public U.S. Bank page showed 60,000 bonus points, up to a $600 value, after $6,000 in eligible purchases within 120 days.",
  },
  {
    id: "bonus:us-bank-business-altitude-power-75000-10000-120",
    issuer: "US Bank",
    cardName: "U.S. Bank Business Altitude Power Visa Signature Card",
    title: "Business Altitude Power bonus",
    rewardAmount: 750,
    rewardCurrency: "CASH",
    spendRequired: 10000,
    spendWindowDays: 120,
    verifiedAt: "2026-07-18",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-altitude-power-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Business Altitude Power", "Business Altitude Power"] }],
    notes: "Public U.S. Bank page showed 75,000 bonus points, up to a $750 value, after $10,000 in purchases within the first 120 days.",
  },
  ...PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS,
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
  const clean = lower.replace(/[^a-z0-9.]+/g, "");
  if (TITLE_CASE_OVERRIDES.has(clean)) return TITLE_CASE_OVERRIDES.get(clean);
  if (/^\d/.test(word)) return word;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatPublicWelcomeBonusTitle(value) {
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

function isSafeUrlOrNull(value) {
  if (value == null) return true;
  if (typeof value !== "string" || value.length > 240) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

function hasOnlyKeys(value, allowedKeys) {
  return Object.keys(value).every((key) => allowedKeys.has(key));
}

function isIsoInstantOrNull(value) {
  if (value == null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return false;
  const normalized = new Date(timestamp).toISOString();
  return normalized === value || normalized === value.replace(/Z$/, ".000Z");
}

function isValidSupportingSources(value) {
  if (value == null) return true;
  if (!Array.isArray(value) || value.length === 0 || value.length > 4) return false;
  const seen = new Set();
  return value.every((source) => {
    if (!isSafeUrlOrNull(source)) return false;
    const normalized = source.toLowerCase();
    if (seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function isValidSpendStages(value, bonus) {
  if (value == null) return true;
  if (!Array.isArray(value) || value.length < 2 || value.length > 6) return false;
  let cumulativeReward = 0;
  let priorSpend = 0;
  for (const stage of value) {
    if (!isPlainObject(stage) || !hasOnlyKeys(stage, new Set([
      "rewardAmount",
      "rewardCurrency",
      "cumulativeSpendRequired",
      "incrementalSpendRequired",
      "spendWindowDays",
    ]))) return false;
    if (!isNonNegativeNumberOrNull(stage.rewardAmount) || Number(stage.rewardAmount) <= 0) return false;
    if (stage.rewardCurrency !== bonus.rewardCurrency) return false;
    if (!isNonNegativeNumberOrNull(stage.cumulativeSpendRequired) || Number(stage.cumulativeSpendRequired) <= priorSpend) return false;
    const increment = Number(stage.cumulativeSpendRequired) - priorSpend;
    if (stage.incrementalSpendRequired != null && Number(stage.incrementalSpendRequired) !== increment) return false;
    if (!isNonNegativeNumberOrNull(stage.spendWindowDays) || Number(stage.spendWindowDays) !== Number(bonus.spendWindowDays)) return false;
    cumulativeReward += Number(stage.rewardAmount);
    priorSpend = Number(stage.cumulativeSpendRequired);
  }
  return cumulativeReward === Number(bonus.rewardAmount) && priorSpend === Number(bonus.spendRequired);
}

function isValidRedemptionValue(value) {
  if (value == null) return true;
  if (!isPlainObject(value) || !hasOnlyKeys(value, new Set(["amountUsd", "kind", "methods"]))) return false;
  if (!isNonNegativeNumberOrNull(value.amountUsd) || Number(value.amountUsd) <= 0) return false;
  if (!["method_specific", "maximum"].includes(value.kind)) return false;
  if (!Array.isArray(value.methods) || value.methods.length === 0 || value.methods.length > 8) return false;
  const seen = new Set();
  return value.methods.every((method) => {
    if (typeof method !== "string" || !/^[a-z0-9_]{1,60}$/.test(method) || seen.has(method)) return false;
    seen.add(method);
    return true;
  });
}

function isValidStatementCredit(value) {
  if (value == null) return true;
  if (!isPlainObject(value) || !hasOnlyKeys(value, new Set(["amountUsd", "spendRequired", "spendWindowDays"]))) return false;
  return isNonNegativeNumberOrNull(value.amountUsd) &&
    Number(value.amountUsd) > 0 &&
    isNonNegativeNumberOrNull(value.spendRequired) &&
    isNonNegativeNumberOrNull(value.spendWindowDays) &&
    Number(value.spendWindowDays) > 0 &&
    Number(value.spendWindowDays) <= 730;
}

function isValidAnnualFee(value) {
  if (value == null) return true;
  if (!isPlainObject(value) || !hasOnlyKeys(value, new Set([
    "firstYearAmountUsd",
    "ongoingAmountUsd",
    "introductoryPeriodMonths",
  ]))) return false;
  return isNonNegativeNumberOrNull(value.firstYearAmountUsd) &&
    isNonNegativeNumberOrNull(value.ongoingAmountUsd) &&
    Number.isInteger(value.introductoryPeriodMonths) &&
    value.introductoryPeriodMonths > 0 &&
    value.introductoryPeriodMonths <= 24;
}

function copyPublicWelcomeBonuses(bonuses = BUNDLED_PUBLIC_WELCOME_BONUSES) {
  return bonuses.map((bonus) => ({
    ...bonus,
    title: bonus.displayTitle ?? formatPublicWelcomeBonusTitle(bonus.title),
    issuer: bonus.displayIssuer ?? formatPublicWelcomeBonusTitle(bonus.issuer),
    ...(Array.isArray(bonus.cardMatchers) ? { cardMatchers: structuredClone(bonus.cardMatchers) } : {}),
    ...(Array.isArray(bonus.spendStages) ? { spendStages: bonus.spendStages.map((stage) => ({ ...stage })) } : {}),
    ...(bonus.redemptionValue ? {
      redemptionValue: {
        ...bonus.redemptionValue,
        methods: [...bonus.redemptionValue.methods],
      },
    } : {}),
    ...(bonus.statementCredit ? { statementCredit: { ...bonus.statementCredit } } : {}),
    ...(bonus.annualFee ? { annualFee: { ...bonus.annualFee } } : {}),
    ...(Array.isArray(bonus.supportingSources) ? { supportingSources: [...bonus.supportingSources] } : {}),
  }));
}

function isValidPublicWelcomeBonus(bonus) {
  if (!isPlainObject(bonus)) return false;
  if (!isSafeOfferText(bonus.id, 140) || !bonus.id.startsWith("bonus:")) return false;
  if (!isSafeOfferText(bonus.title, 140)) return false;
  if (bonus.displayTitle != null && !isSafeOfferText(bonus.displayTitle, 140)) return false;
  if (!isSafeOfferText(bonus.issuer, 100)) return false;
  if (bonus.displayIssuer != null && !isSafeOfferText(bonus.displayIssuer, 100)) return false;
  if (!isSafeOfferText(bonus.cardName, 140)) return false;
  if (!isSafeOfferText(bonus.rewardCurrency, 60)) return false;
  if (bonus.notes != null && !isSafeOfferText(bonus.notes, 320)) return false;
  if (!isSafeUrlOrNull(bonus.source)) return false;
  if (!isValidSupportingSources(bonus.supportingSources)) return false;
  if (bonus.supersedesId != null && (
    !isSafeOfferText(bonus.supersedesId, 140) ||
    !bonus.supersedesId.startsWith("bonus:") ||
    bonus.supersedesId === bonus.id ||
    !RETIRED_PUBLIC_WELCOME_BONUS_ID_SET.has(bonus.supersedesId)
  )) return false;
  if (RETIRED_PUBLIC_WELCOME_BONUS_ID_SET.has(bonus.id)) return false;
  if (!validatePublicCatalogCardMatchers(bonus.cardMatchers, {
    maxMatchers: 12,
    maxIssuerLength: 80,
    maxNameLength: 120,
  })) return false;
  if (!isNonNegativeNumberOrNull(bonus.rewardAmount) || Number(bonus.rewardAmount) <= 0) return false;
  if (!isNonNegativeNumberOrNull(bonus.spendRequired)) return false;
  if (!isNonNegativeNumberOrNull(bonus.spendWindowDays) || Number(bonus.spendWindowDays) > 730) return false;
  if (!isIsoDateOrNull(bonus.startsAt)) return false;
  if (!isIsoDateOrNull(bonus.endsAt)) return false;
  if (!isIsoInstantOrNull(bonus.endsAtInstant)) return false;
  if (bonus.endsAtInstant != null && bonus.endsAt == null) return false;
  if (!isValidSpendStages(bonus.spendStages, bonus)) return false;
  if (!isValidRedemptionValue(bonus.redemptionValue)) return false;
  if (!isValidStatementCredit(bonus.statementCredit)) return false;
  if (!isValidAnnualFee(bonus.annualFee)) return false;
  if (!isIsoDateOrNull(bonus.verifiedAt)) return false;
  if (bonus.isVariableOffer != null && typeof bonus.isVariableOffer !== "boolean") return false;
  if (bonus.limitedTime != null && typeof bonus.limitedTime !== "boolean") return false;
  if (bonus.limitedTime === true && bonus.endsAt == null && bonus.endsAtInstant == null) return false;
  if (bonus.instantOffer != null && typeof bonus.instantOffer !== "boolean") return false;
  return true;
}

export function isValidPublicWelcomeBonusesPayload(bonuses) {
  if (!Array.isArray(bonuses) || bonuses.length === 0 || bonuses.length > MAX_PUBLIC_WELCOME_BONUSES) return false;
  const seenIds = new Set();
  return bonuses.every((bonus) => {
    if (!isValidPublicWelcomeBonus(bonus)) return false;
    const idKey = bonus.id.toLowerCase();
    if (seenIds.has(idKey)) return false;
    seenIds.add(idKey);
    return true;
  });
}

let RUNTIME_PUBLIC_WELCOME_BONUSES = copyPublicWelcomeBonuses();
let RUNTIME_PUBLIC_WELCOME_BONUSES_VERSION = PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION;

export function getActivePublicWelcomeBonuses() {
  return copyPublicWelcomeBonuses(RUNTIME_PUBLIC_WELCOME_BONUSES);
}

export function isPublicWelcomeBonusActive(bonus, referenceDate = new Date()) {
  const startsAt = bonus?.startsAt ? new Date(`${bonus.startsAt}T00:00:00`) : null;
  const exactEndsAt = bonus?.endsAtInstant ? new Date(String(bonus.endsAtInstant)) : null;
  const fallbackEndsAt = bonus?.endsAt ? new Date(`${bonus.endsAt}T23:59:59.999`) : null;
  const endsAt = exactEndsAt && Number.isFinite(exactEndsAt.getTime()) ? exactEndsAt : fallbackEndsAt;
  if (startsAt && Number.isFinite(startsAt.getTime()) && startsAt.getTime() > referenceDate.getTime()) return false;
  if (endsAt && Number.isFinite(endsAt.getTime()) && endsAt.getTime() < referenceDate.getTime()) return false;
  return true;
}

/**
 * Enforces the PUBLIC_WELCOME_BONUSES seven-day window for browse references.
 * A recent review date and reachable URL are not content-bound terms evidence.
 */
export function isPublicWelcomeBonusFresh(bonus, referenceDate = new Date()) {
  const verifiedAt = String(bonus?.verifiedAt || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(verifiedAt)) return false;
  const [year, month, day] = verifiedAt.split("-").map(Number);
  const verifiedDay = Date.UTC(year, month - 1, day);
  const parsedVerifiedAt = new Date(verifiedDay);
  if (!Number.isFinite(verifiedDay) ||
      parsedVerifiedAt.getUTCFullYear() !== year ||
      parsedVerifiedAt.getUTCMonth() !== month - 1 ||
      parsedVerifiedAt.getUTCDate() !== day ||
      !Number.isFinite(referenceDate.getTime())) return false;
  const referenceDay = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const ageDays = Math.floor((referenceDay - verifiedDay) / (24 * 60 * 60 * 1000));
  // The signed catalog may shorten the window or switch the section off (0), never lengthen it.
  const windowDays = Math.min(PUBLIC_WELCOME_BONUS_ROW_MAX_AGE_DAYS, getDecisionRowWindowDays("PUBLIC_WELCOME_BONUSES") ?? PUBLIC_WELCOME_BONUS_ROW_MAX_AGE_DAYS);
  return windowDays > 0 && ageDays >= 0 && ageDays <= windowDays;
}

export function getPublicWelcomeBonusVaultMatches(bonus, cards = []) {
  const matchers = Array.isArray(bonus?.cardMatchers) ? bonus.cardMatchers : [];
  if (!matchers.length || !Array.isArray(cards) || !cards.length) return [];
  return cards.filter((card) => matchers.some((matcher) => publicCatalogCardMatcherMatches(card, matcher)));
}

export function getBrowseablePublicWelcomeBonusesForCards(cards = [], referenceDate = new Date()) {
  return getActivePublicWelcomeBonuses()
    .filter((bonus) => isPublicWelcomeBonusActive(bonus, referenceDate) && isPublicWelcomeBonusFresh(bonus, referenceDate))
    .flatMap((bonus) => {
      const matches = getPublicWelcomeBonusVaultMatches(bonus, cards);
      if (!matches.length) return [];
      const primary = matches[0];
      const { verifiedAt: catalogReviewedAt, ...trackingReference } = bonus;
      return [{
        ...trackingReference,
        catalogVersion: RUNTIME_PUBLIC_WELCOME_BONUSES_VERSION,
        catalogReviewedAt,
        termsEvidenceStatus: "unverified",
        evidenceDebtReason: "content_bound_surface_receipt_missing",
        trackingOnly: true,
        decisionEligible: false,
        matchedCardId: primary?.id == null ? null : String(primary.id),
        matchedCardName: primary?.nickname || primary?.name || bonus.cardName || null,
        matchedCardCount: matches.length,
      }];
    })
    .sort((left, right) => {
      const issuerCompare = String(left.issuer || "").localeCompare(String(right.issuer || ""));
      if (issuerCompare) return issuerCompare;
      return String(left.cardName || "").localeCompare(String(right.cardName || ""));
    });
}

export function getPublicWelcomeBonusesFromOtaEnvelope(envelope) {
  if (!isPlainObject(envelope)) return null;
  if (Array.isArray(envelope.PUBLIC_WELCOME_BONUSES)) return envelope.PUBLIC_WELCOME_BONUSES;
  if (Array.isArray(envelope.payload?.PUBLIC_WELCOME_BONUSES)) return envelope.payload.PUBLIC_WELCOME_BONUSES;
  return null;
}

export function getBundledPublicWelcomeBonusesPayloadEnvelope() {
  return {
    schemaVersion: PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION,
    publicWelcomeBonusesVersion: PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION,
    generatedAt: PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT,
    payload: {
      PUBLIC_WELCOME_BONUSES: copyPublicWelcomeBonuses(),
    },
  };
}

function publicWelcomeBonusesEnvelopeFailure(reason) {
  return { valid: false, reason };
}

function validatePublicWelcomeBonusesEnvelopeMetadata(envelope, options = {}) {
  if (!isPlainObject(envelope)) return publicWelcomeBonusesEnvelopeFailure("envelope_not_object");
  const expectedSchemaVersion = Number.isInteger(options.expectedSchemaVersion)
    ? options.expectedSchemaVersion
    : PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION;
  if (envelope.schemaVersion !== expectedSchemaVersion) return publicWelcomeBonusesEnvelopeFailure("unsupported_schema_version");

  const envelopeVersion = envelope.publicWelcomeBonusesVersion || envelope.catalogVersion || envelope.version;
  if (typeof envelopeVersion !== "string" || !SAFE_VERSION_PATTERN.test(envelopeVersion.trim())) {
    return publicWelcomeBonusesEnvelopeFailure("invalid_catalog_version");
  }

  const generatedAt = new Date(String(envelope.generatedAt || ""));
  if (!Number.isFinite(generatedAt.getTime())) return publicWelcomeBonusesEnvelopeFailure("invalid_generated_at");

  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const maxAgeMs = Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : PUBLIC_WELCOME_BONUSES_MAX_AGE_MS;
  const futureSkewMs = Number.isFinite(options.futureSkewMs) ? options.futureSkewMs : PUBLIC_WELCOME_BONUSES_MAX_FUTURE_SKEW_MS;
  if (generatedAt.getTime() > now.getTime() + futureSkewMs) return publicWelcomeBonusesEnvelopeFailure("generated_at_in_future");
  if (maxAgeMs >= 0 && now.getTime() - generatedAt.getTime() > maxAgeMs) {
    return publicWelcomeBonusesEnvelopeFailure("generated_at_stale");
  }

  if (envelope.signature != null && !isPlainObject(envelope.signature)) return publicWelcomeBonusesEnvelopeFailure("invalid_signature_metadata");
  if (envelope.publicKey != null && !isPlainObject(envelope.publicKey)) return publicWelcomeBonusesEnvelopeFailure("invalid_public_key_metadata");

  return {
    valid: true,
    schemaVersion: envelope.schemaVersion,
    catalogVersion: String(envelopeVersion),
    generatedAt: generatedAt.toISOString(),
    signed: Boolean(envelope.signature),
  };
}

export function validatePublicWelcomeBonusesOtaEnvelope(envelope, options = {}) {
  const metadata = validatePublicWelcomeBonusesEnvelopeMetadata(envelope, options);
  if (!metadata.valid) return metadata;
  const bonuses = getPublicWelcomeBonusesFromOtaEnvelope(envelope);
  if (!isValidPublicWelcomeBonusesPayload(bonuses)) {
    return publicWelcomeBonusesEnvelopeFailure("invalid_public_welcome_bonuses");
  }
  return {
    valid: true,
    schemaVersion: metadata.schemaVersion,
    publicWelcomeBonusesVersion: metadata.catalogVersion,
    generatedAt: metadata.generatedAt,
    count: bonuses.length,
    signed: metadata.signed,
  };
}

export function getPublicWelcomeBonusesWithBundledFallback(envelope, options = {}) {
  const validation = validatePublicWelcomeBonusesOtaEnvelope(envelope, options);
  if (!validation.valid) return copyPublicWelcomeBonuses();
  const bonuses = getPublicWelcomeBonusesFromOtaEnvelope(envelope);
  return isValidPublicWelcomeBonusesPayload(bonuses) ? copyPublicWelcomeBonuses(bonuses) : copyPublicWelcomeBonuses();
}

export function injectOTAPublicWelcomeBonuses(payload) {
  const bonuses = Array.isArray(payload) ? payload : getPublicWelcomeBonusesFromOtaEnvelope(payload);
  if (!isValidPublicWelcomeBonusesPayload(bonuses)) return false;
  RUNTIME_PUBLIC_WELCOME_BONUSES = copyPublicWelcomeBonuses(bonuses);
  const suppliedVersion = Array.isArray(payload)
    ? "runtime-unversioned"
    : payload?.publicWelcomeBonusesVersion || payload?.catalogVersion || payload?.version;
  RUNTIME_PUBLIC_WELCOME_BONUSES_VERSION = SAFE_VERSION_PATTERN.test(String(suppliedVersion || "").trim())
    ? String(suppliedVersion).trim()
    : "runtime-unversioned";
  return true;
}

export function resetPublicWelcomeBonusesToBundled() {
  RUNTIME_PUBLIC_WELCOME_BONUSES = copyPublicWelcomeBonuses();
  RUNTIME_PUBLIC_WELCOME_BONUSES_VERSION = PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION;
}
