/**
 * Catalyst Cash - Public Welcome Bonus Catalog
 *
 * Manually reviewed card welcome-bonus offers that ride the same build-free OTA
 * catalog as reward rates and public card perks. This is a browse/reference
 * list for the tracker, not an eligibility engine. The user still confirms and
 * can edit terms before relying on an offer.
 */

export const PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION = 1;
export const PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION = "2026-07-11.1";
export const PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT = "2026-07-12T01:11:38.000Z";

const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const PUBLIC_WELCOME_BONUSES_MAX_AGE_MS = 65 * 24 * 60 * 60 * 1000;
const PUBLIC_WELCOME_BONUSES_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_PUBLIC_WELCOME_BONUSES = 300;

const ISSUER_ALIASES = {
  "american express": ["amex", "american express"],
  chase: ["chase", "jpmorgan chase", "jp morgan chase", "j.p. morgan"],
  "capital one": ["capital one", "capitalone"],
  citi: ["citi", "citibank", "citi bank"],
  "bank of america": ["bank of america", "bofa", "boa"],
  "us bank": ["us bank", "u s bank", "u.s. bank"],
  "wells fargo": ["wells fargo"],
  discover: ["discover"],
};

const TITLE_CASE_OVERRIDES = new Map([
  ["aadvantage", "AAdvantage"],
  ["amex", "Amex"],
  ["citi", "Citi"],
  ["ihg", "IHG"],
  ["tsa", "TSA"],
  ["precheck", "PreCheck"],
  ["tsa precheck", "TSA PreCheck"],
  ["us", "U.S."],
  ["u.s.", "U.S."],
]);

/**
 * @typedef {Object} PublicWelcomeBonus
 * @property {string} id Stable catalog id, prefixed with `bonus:`.
 * @property {string} issuer Institution issuing the offer.
 * @property {string} cardName Card product the offer applies to.
 * @property {string} title Display title.
 * @property {number} rewardAmount Numeric reward amount.
 * @property {string} rewardCurrency Rewards currency key used by signupBonuses.ts.
 * @property {number} spendRequired Required net purchases.
 * @property {number} spendWindowDays Window from account opening.
 * @property {boolean} [isVariableOffer] True for issuer "up to" or preapproved-variable offers.
 * @property {boolean} [limitedTime] True for elevated limited-time promos; the catalog validator requires endsAt when set.
 * @property {boolean} [instantOffer] True for granted-on-approval offers with no spend goal; spendRequired and spendWindowDays must be 0 and the entry is browse-only (not trackable).
 * @property {string} [startsAt] ISO yyyy-mm-dd if the public offer has a published start.
 * @property {string} [endsAt] ISO yyyy-mm-dd if the public offer has a published end.
 * @property {string} [verifiedAt] ISO date when manually reviewed.
 * @property {string} [source] Public source page.
 * @property {string} [notes] Short user-facing caveat.
 * @property {Array<{issuer?: string, names?: string[], requiresProductMatch?: boolean}>} [cardMatchers]
 */

/** @type {PublicWelcomeBonus[]} */
const BUNDLED_PUBLIC_WELCOME_BONUSES = [
  {
    id: "bonus:fnbo-amtrak-preferred-25000-1500-three-cycles",
    issuer: "FNBO",
    cardName: "Amtrak Guest Rewards Preferred Mastercard",
    title: "Amtrak Preferred points bonus",
    rewardAmount: 25000,
    rewardCurrency: "AMTRAK_GUEST_REWARDS",
    spendRequired: 1500,
    spendWindowDays: 92,
    verifiedAt: "2026-07-10",
    endsAt: "2026-09-02",
    source: "https://www.card.fnbo.com/amtrakguestrewards/apply",
    cardMatchers: [{ issuer: "FNBO", names: ["Amtrak Guest Rewards Preferred Mastercard"] }],
    notes: "Public FNBO offer provides 25,000 points after $1,500 in the first three billing cycles. An additional 5,000 points for adding an authorized user is not included in the tracked spend bonus.",
  },
  {
    id: "bonus:fnbo-amtrak-15000-1000-three-cycles",
    issuer: "FNBO",
    cardName: "Amtrak Guest Rewards Mastercard",
    title: "Amtrak points bonus",
    rewardAmount: 15000,
    rewardCurrency: "AMTRAK_GUEST_REWARDS",
    spendRequired: 1000,
    spendWindowDays: 92,
    verifiedAt: "2026-07-10",
    endsAt: "2026-09-02",
    source: "https://www.card.fnbo.com/amtrakguestrewards/apply",
    cardMatchers: [{ issuer: "FNBO", names: ["Amtrak Guest Rewards Mastercard"] }],
    notes: "Public FNBO offer provides 15,000 points after $1,000 in the first three billing cycles. An additional 5,000 points for adding an authorized user is not included in the tracked spend bonus.",
  },
  {
    id: "bonus:chase-sapphire-reserve-100000-6000-90",
    issuer: "Chase",
    cardName: "Chase Sapphire Reserve",
    title: "Sapphire Reserve welcome bonus",
    rewardAmount: 100000,
    rewardCurrency: "CHASE_UR",
    spendRequired: 6000,
    spendWindowDays: 90,
    verifiedAt: "2026-06-18",
    source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve", "Chase Sapphire Reserve"] }],
    notes: "Public Chase page showed 100,000 points after $6,000 in purchases in the first 3 months. Sapphire-family restrictions apply.",
  },
  {
    id: "bonus:chase-sapphire-preferred-100000-5000-90",
    issuer: "Chase",
    cardName: "Chase Sapphire Preferred",
    title: "Sapphire Preferred welcome bonus",
    rewardAmount: 100000,
    rewardCurrency: "CHASE_UR",
    spendRequired: 5000,
    spendWindowDays: 90,
    verifiedAt: "2026-06-18",
    source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
    cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
    notes: "Public Chase page showed 100,000 points after $5,000 in purchases in the first 3 months. Sapphire-family restrictions apply.",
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
    verifiedAt: "2026-07-08",
    source: "https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited",
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Unlimited", "Chase Freedom Unlimited"] }],
    notes: "Public Chase page showed $200 after $500 in 3 months. Verify 24-month product bonus limits.",
  },
  {
    id: "bonus:chase-freedom-flex-200-500-90",
    issuer: "Chase",
    cardName: "Chase Freedom Flex",
    title: "Freedom Flex cash bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-07-08",
    source: "https://creditcards.chase.com/cash-back-credit-cards/freedom/flex",
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Flex", "Chase Freedom Flex"] }],
    notes: "Public Chase page showed $200 after $500 in 3 months. Verify current offer details.",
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
    verifiedAt: "2026-07-08",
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
    verifiedAt: "2026-07-08",
    source: "https://creditcards.chase.com/cash-back-credit-cards/amazon-rewards",
    cardMatchers: [{ issuer: "Chase", names: ["Prime Visa", "Amazon Prime Rewards Visa", "Amazon Prime Visa"] }],
    notes: "$150 Amazon gift card loaded on approval with an eligible Prime membership ($50 on the non-Prime Amazon Visa). No spend requirement; amount varies over the year, so check the page before applying.",
  },
  {
    id: "bonus:chase-ink-business-cash-1000-8000-120",
    issuer: "Chase",
    cardName: "Ink Business Cash",
    title: "Ink Business Cash Bonus",
    rewardAmount: 1000,
    rewardCurrency: "CASH",
    spendRequired: 8000,
    spendWindowDays: 120,
    verifiedAt: "2026-07-01",
    source: "https://creditcards.chase.com/business-credit-cards/ink/cash",
    cardMatchers: [{ issuer: "Chase", names: ["Ink Business Cash"] }],
    notes: "Public Chase page showed $1,000 cash back after $8,000 in purchases in the first 4 months. Purchase APR was 0% introductory for 12 months, then 16.74%-24.74% variable. Business-card eligibility applies.",
  },
  {
    id: "bonus:chase-ink-business-unlimited-1000-8000-120",
    issuer: "Chase",
    cardName: "Ink Business Unlimited",
    title: "Ink Business Unlimited Bonus",
    rewardAmount: 1000,
    rewardCurrency: "CASH",
    spendRequired: 8000,
    spendWindowDays: 120,
    verifiedAt: "2026-07-01",
    source: "https://creditcards.chase.com/business-credit-cards/ink/unlimited",
    cardMatchers: [{ issuer: "Chase", names: ["Ink Business Unlimited"] }],
    notes: "Public Chase page showed $1,000 cash back after $8,000 in purchases in the first 4 months. Purchase APR was 0% introductory for 12 months, then 16.74%-24.74% variable. Business-card eligibility applies.",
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
    verifiedAt: "2026-06-01",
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
    verifiedAt: "2026-06-18",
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
    verifiedAt: "2026-07-02",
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
    verifiedAt: "2026-07-02",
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
    verifiedAt: "2026-07-02",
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
    verifiedAt: "2026-07-08",
    source: "https://www.capitalone.com/credit-cards/venture/",
    cardMatchers: [{ issuer: "Capital One", names: ["Venture Rewards", "Capital One Venture Rewards"] }],
    notes: "Public Capital One page showed 75,000 miles after $4,000 in 3 months. Verify before tracking.",
  },
  {
    id: "bonus:capital-one-ventureone-20000-500-90",
    issuer: "Capital One",
    cardName: "VentureOne Rewards",
    title: "VentureOne miles bonus",
    rewardAmount: 20000,
    rewardCurrency: "CAPITAL_ONE",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-06-01",
    source: "https://www.capitalone.com/credit-cards/",
    cardMatchers: [{ issuer: "Capital One", names: ["VentureOne Rewards", "Capital One VentureOne Rewards", "VentureOne"] }],
    notes: "Public Capital One page showed 20,000 miles after $500 in 3 months. Verify Venture-family 48-month limits.",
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
    verifiedAt: "2026-06-11",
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
    verifiedAt: "2026-06-11",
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
    verifiedAt: "2026-06-11",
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
    verifiedAt: "2026-06-11",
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
    verifiedAt: "2026-07-01",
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
    verifiedAt: "2026-06-01",
    source: "https://www.capitalone.com/small-business/credit-cards/venture-x-business/",
    cardMatchers: [{ issuer: "Capital One", names: ["Venture X Business", "Capital One Venture X Business"] }],
    notes: "Public Capital One page showed 150,000 miles after $30,000 in 3 months. Business-card eligibility applies.",
  },
  {
    id: "bonus:capital-one-savor-250-500-90",
    issuer: "Capital One",
    cardName: "Savor Cash Rewards",
    title: "Savor cash bonus",
    rewardAmount: 250,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-07-08",
    source: "https://www.capitalone.com/credit-cards/savor/",
    cardMatchers: [{ issuer: "Capital One", names: ["Savor Cash Rewards", "Capital One Savor Cash Rewards"] }],
    notes: "Public Capital One page showed $250 after $500 in 3 months for eligible Savor primary account holders (raised from $200; re-verified 2026-07-08).",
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
    verifiedAt: "2026-07-11",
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
    verifiedAt: "2026-07-11",
    source: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
    cardMatchers: [{ issuer: "American Express", names: ["The Platinum Card from American Express", "American Express Platinum Card", "Amex Platinum"] }],
    notes: "Public Amex page showed an as-high-as 175,000 point offer after $12,000 in 6 months. Edit amount if your approved offer differs.",
  },
  {
    id: "bonus:amex-gold-100000-6000-180",
    issuer: "American Express",
    cardName: "American Express Gold Card",
    title: "Gold Card welcome offer",
    rewardAmount: 100000,
    rewardCurrency: "AMEX_MR",
    spendRequired: 6000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-06-01",
    source: "https://www.americanexpress.com/us/credit-cards/card/gold-card/",
    cardMatchers: [{ issuer: "American Express", names: ["American Express Gold", "Amex Gold", "Gold Card"] }],
    notes: "Public Amex page showed an as-high-as 100,000 point offer after $6,000 in 6 months. Edit amount if approved offer differs.",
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
    verifiedAt: "2026-07-11",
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
    verifiedAt: "2026-07-11",
    source: "https://www.americanexpress.com/us/credit-cards/card/blue-cash-everyday/",
    cardMatchers: [{ issuer: "American Express", names: ["Blue Cash Everyday", "American Express Blue Cash Everyday Card"] }],
    notes: "Public Amex page showed an as-high-as $200 cash back offer after $2,000 in 6 months. Edit amount if your approved offer differs.",
  },
  {
    id: "bonus:amex-delta-gold-80000-2000-180",
    issuer: "American Express",
    cardName: "Delta SkyMiles Gold American Express Card",
    title: "Delta Gold miles welcome offer",
    rewardAmount: 80000,
    rewardCurrency: "DELTA_SKYMILES",
    spendRequired: 2000,
    spendWindowDays: 180,
    isVariableOffer: true,
    verifiedAt: "2026-07-11",
    source: "https://www.americanexpress.com/us/credit-cards/card/delta-skymiles-gold-american-express-card/",
    cardMatchers: [{ issuer: "American Express", names: ["Delta SkyMiles Gold American Express Card", "Delta Gold"] }],
    notes: "Public Amex page showed an as-high-as 80,000 mile offer after $2,000 in 6 months. Edit amount if your approved offer differs.",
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
    verifiedAt: "2026-06-01",
    limitedTime: true,
    endsAt: "2026-07-29",
    source: "https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/",
    cardMatchers: [{ issuer: "American Express", names: ["Hilton Honors American Express Card"] }],
    notes: "Limited-time public Amex page showed 100,000 Hilton points plus a $100 statement credit after $2,000 in 6 months.",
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
    verifiedAt: "2026-06-01",
    limitedTime: true,
    endsAt: "2026-07-29",
    source: "https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/",
    cardMatchers: [{ issuer: "American Express", names: ["Hilton Honors American Express Surpass", "Hilton Surpass"] }],
    notes: "Limited-time public Amex page showed 130,000 Hilton points after $3,000 in 6 months. Offer ends July 29, 2026.",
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
    verifiedAt: "2026-06-01",
    limitedTime: true,
    endsAt: "2026-07-29",
    source: "https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/",
    cardMatchers: [{ issuer: "American Express", names: ["Hilton Honors American Express Aspire", "Hilton Aspire"] }],
    notes: "Limited-time public Amex page showed 175,000 Hilton points after $6,000 in 6 months. Offer ends July 29, 2026.",
  },
  {
    id: "bonus:amex-marriott-brilliant-150000-8000-180",
    issuer: "American Express",
    cardName: "Marriott Bonvoy Brilliant American Express Card",
    title: "Marriott Bonvoy Brilliant welcome offer",
    rewardAmount: 150000,
    rewardCurrency: "MARRIOTT_BONVOY",
    spendRequired: 8000,
    spendWindowDays: 180,
    verifiedAt: "2026-06-01",
    source: "https://www.americanexpress.com/us/credit-cards/card/marriott-bonvoy-brilliant/",
    cardMatchers: [{ issuer: "American Express", names: ["Marriott Bonvoy Brilliant", "Bonvoy Brilliant"] }],
    notes: "Public Amex page showed 100,000 Marriott points after $6,000 plus 50,000 more after an additional $2,000 in 6 months.",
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
    verifiedAt: "2026-07-08",
    source: "https://www.citi.com/usc/lpaca/citi/rewards/stratapremier/external_1sp25/index.html",
    cardMatchers: [{ issuer: "Citi", names: ["Citi Strata Premier", "Strata Premier"] }],
    notes: "Citi landing page showed 60,000 ThankYou points after $4,000 in the first 3 months. 48-month Premier/Strata Premier bonus limits apply; offers vary by entry path.",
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
    verifiedAt: "2026-07-11",
    source: "https://www.citi.com/credit-cards/no-annual-fee-credit-cards",
    cardMatchers: [{ issuer: "Citi", names: ["Citi Double Cash", "Double Cash"] }],
    notes: "Public Citi page showed $200 after $1,500 in 6 months. Verify current acquisition path.",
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
    verifiedAt: "2026-07-11",
    source: "https://www.bankofamerica.com/credit-cards/products/cash-back-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Customized Cash Rewards"] }],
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
    verifiedAt: "2026-06-01",
    source: "https://www.bankofamerica.com/credit-cards/cash-back-credit-cards/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Bank of America Unlimited Cash Rewards credit card", "Unlimited Cash Rewards"] }],
    notes: "Public Bank of America page showed a $200 online cash rewards bonus. Verify current application path and terms.",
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
    verifiedAt: "2026-07-11",
    source: "https://www.bankofamerica.com/credit-cards/products/premium-rewards-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Bank of America Premium Rewards credit card", "Premium Rewards credit card"] }],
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
    verifiedAt: "2026-06-01",
    source: "https://www.bankofamerica.com/credit-cards/travel-credit-cards/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Bank of America Travel Rewards credit card", "Travel Rewards credit card"] }],
    notes: "Public Bank of America page showed 25,000 online bonus points after $1,000 in 90 days. Verify current terms.",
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
    verifiedAt: "2026-06-01",
    source: "https://www.bankofamerica.com/credit-cards/products/premium-rewards-elite-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Premium Rewards Elite"] }],
    notes: "Public Bank of America page showed 75,000 online bonus points after $5,000 in 90 days. Verify current terms.",
  },
  {
    id: "bonus:wells-fargo-active-cash-200-500-90",
    issuer: "Wells Fargo",
    cardName: "Wells Fargo Active Cash Card",
    title: "Active Cash cash rewards bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 500,
    spendWindowDays: 90,
    verifiedAt: "2026-07-11",
    source: "https://www.wellsfargo.com/credit-cards/active-cash/terms/",
    cardMatchers: [{ issuer: "Wells Fargo", names: ["Wells Fargo Active Cash Card", "Active Cash Card"] }],
    notes: "Public Wells Fargo terms showed $200 cash rewards after $500 in net purchases within 3 months. 48-month product bonus limits apply.",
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
    verifiedAt: "2026-06-01",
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
    verifiedAt: "2026-07-11",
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
    verifiedAt: "2026-06-01",
    source: "https://www.wellsfargo.com/biz/business-credit/credit-cards/signify-business-cash-credit-card-terms-conditions/",
    cardMatchers: [{ issuer: "Wells Fargo", names: ["Signify Business Cash", "Signify Business Cash Card"] }],
    notes: "Public Wells Fargo terms showed $500 cash rewards after $5,000 in qualifying purchases within 3 months.",
  },
  {
    id: "bonus:us-bank-altitude-go-20000-1000-90",
    issuer: "US Bank",
    cardName: "U.S. Bank Altitude Go Visa Signature Card",
    title: "Altitude Go points bonus",
    rewardAmount: 20000,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-11",
    source: "https://www.usbank.com/credit-cards/altitude-go-visa-signature-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Altitude Go Visa Signature Card", "Altitude Go Visa Signature Card"] }],
    notes: "Public U.S. Bank page showed 20,000 bonus points after $1,000 in 90 days. Verify current product terms.",
  },
  {
    id: "bonus:us-bank-altitude-connect-20000-1000-90",
    issuer: "US Bank",
    cardName: "U.S. Bank Altitude Connect Visa Signature Card",
    title: "Altitude Connect points bonus",
    rewardAmount: 20000,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-11",
    source: "https://www.usbank.com/credit-cards/altitude-connect-visa-signature-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Altitude Connect Visa Signature Card", "Altitude Connect Visa Signature Card"] }],
    notes: "Public U.S. Bank page showed 20,000 bonus points after $1,000 in 90 days. Verify five-year product bonus limits.",
  },
  {
    id: "bonus:us-bank-cash-plus-250-1000-90",
    issuer: "US Bank",
    cardName: "U.S. Bank Cash+ Visa Signature Card",
    title: "Cash+ rewards bonus",
    rewardAmount: 250,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-11",
    source: "https://www.usbank.com/credit-cards/cash-plus-visa-signature-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Cash+ Visa Signature Card", "Cash+ Visa Signature Card"] }],
    notes: "Public U.S. Bank page showed a $250 rewards bonus after $1,000 in 90 days. Verify current terms before tracking.",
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
    verifiedAt: "2026-07-11",
    source: "https://www.usbank.com/credit-cards.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Shopper Cash Rewards Visa Signature Card", "Shopper Cash Rewards Visa Signature Card"] }],
    notes: "Public U.S. Bank credit-card page showed a $250 bonus after $2,000 in net purchases within 120 days.",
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
    verifiedAt: "2026-06-01",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-triple-cash-back-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Triple Cash Rewards Visa Business Card", "Triple Cash Rewards"] }],
    notes: "Public U.S. Bank page showed $750 cash back after $6,000 in eligible purchases within 180 days.",
  },
  {
    id: "bonus:us-bank-business-altitude-connect-75000-6000-180",
    issuer: "US Bank",
    cardName: "U.S. Bank Business Altitude Connect Visa Signature Card",
    title: "Business Altitude Connect bonus",
    rewardAmount: 75000,
    rewardCurrency: "CASH",
    spendRequired: 6000,
    spendWindowDays: 180,
    verifiedAt: "2026-06-01",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-altitude-connect-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Business Altitude Connect", "Business Altitude Connect"] }],
    notes: "Public U.S. Bank page showed 75,000 bonus points after $6,000 in eligible purchases within 180 days.",
  },
  {
    id: "bonus:us-bank-business-leverage-60000-6000-120",
    issuer: "US Bank",
    cardName: "U.S. Bank Business Leverage Visa Signature Card",
    title: "Business Leverage bonus",
    rewardAmount: 60000,
    rewardCurrency: "CASH",
    spendRequired: 6000,
    spendWindowDays: 120,
    verifiedAt: "2026-06-11",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-leverage-rewards-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Business Leverage", "Business Leverage Visa Signature"] }],
    notes: "Public U.S. Bank page showed 60,000 bonus points, up to a $600 value, after $6,000 in eligible purchases within 120 days.",
  },
  {
    id: "bonus:us-bank-business-altitude-power-75000-10000-120",
    issuer: "US Bank",
    cardName: "U.S. Bank Business Altitude Power Visa Signature Card",
    title: "Business Altitude Power bonus",
    rewardAmount: 75000,
    rewardCurrency: "CASH",
    spendRequired: 10000,
    spendWindowDays: 120,
    verifiedAt: "2026-06-11",
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-altitude-power-credit-card.html",
    cardMatchers: [{ issuer: "US Bank", names: ["U.S. Bank Business Altitude Power", "Business Altitude Power"] }],
    notes: "Public U.S. Bank page showed 75,000 bonus points, up to a $750 value, after $10,000 in purchases within the first 120 days.",
  },
  {
    id: "bonus:andrews-titanium-10000-1500-90",
    issuer: "Andrews FCU",
    cardName: "Andrews FCU Titanium Rewards Visa Signature",
    title: "Titanium Rewards points bonus",
    rewardAmount: 10000,
    rewardCurrency: "CASH",
    spendRequired: 1500,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.andrewsfcu.org/credit-cards/titanium-rewards-visa-signature-credit-card",
    cardMatchers: [{ issuer: "Andrews FCU", names: ["Andrews FCU Titanium Rewards", "Titanium Rewards Visa Signature"] }],
    notes: "Issuer page showed 10,000 bonus points after $1,500 in purchases within 90 days. Points are represented as cash-equivalent at 1 cent each.",
  },
  {
    id: "bonus:becu-cash-back-200-2000-90",
    issuer: "BECU",
    cardName: "BECU Cash Back Credit Card",
    title: "BECU Cash Back bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 2000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.becu.org/everyday-banking/credit-card/low-rate-credit-card",
    cardMatchers: [{ issuer: "BECU", names: ["BECU Cash Back Credit Card", "BECU Visa Cash Back Card"] }],
    notes: "Issuer page showed $200 cash back after $2,000 in purchases within the first three months. Existing and recent prior cardholder restrictions apply.",
  },
  {
    id: "bonus:bofa-air-france-klm-50000-2000-90",
    issuer: "Bank of America",
    cardName: "Air France KLM Visa Signature Credit Card",
    title: "Air France KLM welcome bonus",
    rewardAmount: 50000,
    rewardCurrency: "FLYING_BLUE",
    spendRequired: 2000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.bankofamerica.com/credit-cards/products/air-france-klm-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Air France KLM Visa Signature", "Air France KLM World Elite Mastercard"] }],
    notes: "Issuer page showed 50,000 Flying Blue miles plus 100 XP after $2,000 in purchases within 90 days. The tracker represents the mileage portion only.",
  },
  {
    id: "bonus:bofa-atmos-summit-100000-6500-90",
    issuer: "Bank of America",
    cardName: "Atmos Rewards Summit Visa Infinite Credit Card",
    title: "Atmos Rewards Summit welcome bonus",
    rewardAmount: 100000,
    rewardCurrency: "ALASKA_MILES",
    spendRequired: 6500,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.bankofamerica.com/credit-cards/products/alaska-airlines-infinite-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Atmos Rewards Summit", "Alaska Airlines Summit"] }],
    notes: "Issuer page showed 100,000 points after $6,500 in purchases within 90 days, plus companion and discount benefits not represented in the numeric tracker.",
  },
  {
    id: "bonus:bofa-allways-30000-1500-90",
    issuer: "Bank of America",
    cardName: "Allways Rewards Visa Card",
    title: "Allways Rewards welcome bonus",
    rewardAmount: 30000,
    rewardCurrency: "CASH",
    spendRequired: 1500,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.bankofamerica.com/credit-cards/products/allegiant-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Allways Rewards Visa", "Allegiant World Mastercard"] }],
    notes: "Issuer page showed 30,000 bonus points after $1,500 in purchases within 90 days, modeled as $300 of fixed-value Allegiant travel credit.",
  },
  {
    id: "bonus:bofa-ncl-20000-1000-90",
    issuer: "Bank of America",
    cardName: "Norwegian Cruise Line World Mastercard",
    title: "Norwegian Cruise Line welcome bonus",
    rewardAmount: 20000,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.bankofamerica.com/credit-cards/products/norwegian-cruise-lines-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Norwegian Cruise Line World Mastercard"] }],
    notes: "Issuer page showed 20,000 bonus WorldPoints after $1,000 in purchases within 90 days, modeled at the standard $200 cash-equivalent value.",
  },
  {
    id: "bonus:bofa-royal-one-45000-2000-90",
    issuer: "Bank of America",
    cardName: "Royal ONE Visa Signature Credit Card",
    title: "Royal ONE welcome bonus",
    rewardAmount: 45000,
    rewardCurrency: "CASH",
    spendRequired: 2000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.bankofamerica.com/credit-cards/products/royal-one-credit-card/",
    cardMatchers: [{ issuer: "Bank of America", names: ["Royal ONE Visa Signature", "Royal Caribbean Visa Signature"] }],
    notes: "Issuer page showed 45,000 MyCruise bonus points after $2,000 in purchases within 90 days, modeled at the standard $450 cruise-redemption value.",
  },
  {
    id: "bonus:keybank-business-rewards-100000-1000-60",
    issuer: "KeyBank",
    cardName: "KeyBank Business Rewards Mastercard",
    title: "KeyBank Business Rewards bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 60,
    verifiedAt: "2026-07-10",
    source: "https://www.key.com/small-business/banking/credit-cards/card-comparison.html",
    cardMatchers: [{ issuer: "KeyBank", names: ["KeyBank Business Rewards Mastercard", "KeyBank Business Rewards Card"] }],
    notes: "Issuer page showed 100,000 points, stated as a $200 value, after $1,000 in purchases within 60 days. Represented as $200 cash-equivalent.",
  },
  {
    id: "bonus:onepay-cashrewards-35-instant",
    issuer: "Synchrony",
    cardName: "OnePay CashRewards World Mastercard",
    title: "OnePay CashRewards opening bonus",
    rewardAmount: 35,
    rewardCurrency: "CASH",
    spendRequired: 0,
    spendWindowDays: 0,
    instantOffer: true,
    verifiedAt: "2026-07-10",
    source: "https://www.onepay.com/credit-card",
    cardMatchers: [{ issuer: "Synchrony", names: ["OnePay CashRewards", "OnePay Walmart Mastercard", "OnePay Walmart Credit Card"] }],
    notes: "Current OnePay page showed $35 cash back upon account opening, with no spend requirement.",
  },
  {
    id: "bonus:regions-cash-rewards-200-1000-90",
    issuer: "Regions Bank",
    cardName: "Regions Cash Rewards Visa Signature",
    title: "Regions Cash Rewards bonus",
    rewardAmount: 200,
    rewardCurrency: "CASH",
    spendRequired: 1000,
    spendWindowDays: 90,
    verifiedAt: "2026-07-10",
    source: "https://www.regions.com/personal-banking/credit-cards",
    cardMatchers: [{ issuer: "Regions Bank", names: ["Regions Cash Rewards Visa Signature", "Regions Cash Rewards Visa"] }],
    notes: "Issuer page showed a $200 bonus after $1,000 in purchases within the first 90 days.",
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

function bonusCardMatcherMatches(card, matcher) {
  if (!card || !isPlainObject(matcher)) return false;
  if (!cardIssuerMatches(card, matcher.issuer)) return false;
  const names = Array.isArray(matcher.names) ? matcher.names : [];
  const requiresProductMatch = matcher.requiresProductMatch !== false && names.length > 0;
  if (!requiresProductMatch) return true;
  return cardProductMatches(card, names);
}

function copyPublicWelcomeBonuses(bonuses = BUNDLED_PUBLIC_WELCOME_BONUSES) {
  return bonuses.map((bonus) => ({
    ...bonus,
    title: formatPublicWelcomeBonusTitle(bonus.title),
    issuer: formatPublicWelcomeBonusTitle(bonus.issuer),
  }));
}

function isValidPublicWelcomeBonus(bonus) {
  if (!isPlainObject(bonus)) return false;
  if (!isSafeOfferText(bonus.id, 140) || !bonus.id.startsWith("bonus:")) return false;
  if (!isSafeOfferText(bonus.title, 140)) return false;
  if (!isSafeOfferText(bonus.issuer, 100)) return false;
  if (!isSafeOfferText(bonus.cardName, 140)) return false;
  if (!isSafeOfferText(bonus.rewardCurrency, 60)) return false;
  if (bonus.notes != null && !isSafeOfferText(bonus.notes, 320)) return false;
  if (!isSafeUrlOrNull(bonus.source)) return false;
  if (!isValidCardMatchers(bonus.cardMatchers)) return false;
  if (!isNonNegativeNumberOrNull(bonus.rewardAmount) || Number(bonus.rewardAmount) <= 0) return false;
  if (!isNonNegativeNumberOrNull(bonus.spendRequired)) return false;
  if (!isNonNegativeNumberOrNull(bonus.spendWindowDays) || Number(bonus.spendWindowDays) > 730) return false;
  if (!isIsoDateOrNull(bonus.startsAt)) return false;
  if (!isIsoDateOrNull(bonus.endsAt)) return false;
  if (!isIsoDateOrNull(bonus.verifiedAt)) return false;
  if (bonus.isVariableOffer != null && typeof bonus.isVariableOffer !== "boolean") return false;
  if (bonus.limitedTime != null && typeof bonus.limitedTime !== "boolean") return false;
  if (bonus.instantOffer != null && typeof bonus.instantOffer !== "boolean") return false;
  return true;
}

function isValidPublicWelcomeBonusesPayload(bonuses) {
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

export function getActivePublicWelcomeBonuses() {
  return copyPublicWelcomeBonuses(RUNTIME_PUBLIC_WELCOME_BONUSES);
}

export function isPublicWelcomeBonusActive(bonus, referenceDate = new Date()) {
  const startsAt = bonus?.startsAt ? new Date(`${bonus.startsAt}T00:00:00`) : null;
  const endsAt = bonus?.endsAt ? new Date(`${bonus.endsAt}T23:59:59`) : null;
  if (startsAt && Number.isFinite(startsAt.getTime()) && startsAt.getTime() > referenceDate.getTime()) return false;
  if (endsAt && Number.isFinite(endsAt.getTime()) && endsAt.getTime() < referenceDate.getTime()) return false;
  return true;
}

export function getPublicWelcomeBonusVaultMatches(bonus, cards = []) {
  const matchers = Array.isArray(bonus?.cardMatchers) ? bonus.cardMatchers : [];
  if (!matchers.length || !Array.isArray(cards) || !cards.length) return [];
  return cards.filter((card) => matchers.some((matcher) => bonusCardMatcherMatches(card, matcher)));
}

export function getBrowseablePublicWelcomeBonusesForCards(cards = [], referenceDate = new Date()) {
  return getActivePublicWelcomeBonuses()
    .filter((bonus) => isPublicWelcomeBonusActive(bonus, referenceDate))
    .flatMap((bonus) => {
      const matches = getPublicWelcomeBonusVaultMatches(bonus, cards);
      if (!matches.length) return [];
      const primary = matches[0];
      return [{
        ...bonus,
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
  return true;
}

export function resetPublicWelcomeBonusesToBundled() {
  RUNTIME_PUBLIC_WELCOME_BONUSES = copyPublicWelcomeBonuses();
}
