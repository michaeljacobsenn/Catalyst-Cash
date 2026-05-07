/**
 * Catalyst Cash - Advanced Rewards Catalog (100/100 Implementation)
 *
 * An ultra-precise taxonomy of base multipliers, point valuations, and spending caps
 * for popular credit cards. Used by the Card Wizard AI to calculate the highest mathematical yield.
 *
 * Categories: dining, groceries, gas, travel, transit, online_shopping, wholesale_clubs, streaming, drugstores, utilities, shipping, catch-all
 */

import { inferMerchantIdentity } from "./merchantIdentity.js";
import { getBestRewardOfferBoost } from "./rewardOffers.js";

const UNKNOWN_CARD_REWARDS_NOTE = "Rewards unknown. Edit the exact card product for accurate Best Card rankings.";
const HIGH_CONFIDENCE_CAP_ASSUME_AVAILABLE = 100000;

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
};

// Point Valuations (Cents Per Point/Mile)
// Used to normalize 3x points vs 3% cash back.
// May 2026 practical-average defaults: these intentionally avoid high-end
// aspirational redemptions and remain user-overridable in Best Card.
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
  HILTON_HONORS: 0.41,
  MARRIOTT_BONVOY: 0.77,
  HYATT_POINTS: 1.65,
  IHG_POINTS: 0.61,
  JETBLUE_POINTS: 1.3,
  ALASKA_MILES: 1.5,
  AEROPLAN: 1.4,
  AVIOS: 1.3,
  WYNDHAM: 0.67,
  // Other Bank Currencies
  WELLS_FARGO: 1.4,
  DISCOVER: 1.0,
  BOFA_POINTS: 1.0,
};

function matchesBonusRule(rule, category, merchantProfile) {
  if (!rule) return false;
  if (Array.isArray(rule.categories) && rule.categories.length > 0 && !rule.categories.includes(category)) {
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

export let REWARDS_CATALOG = {

  // ════════════════════════════════════════════════════════════
  // CHASE
  // ════════════════════════════════════════════════════════════
  "Chase Sapphire Reserve": {
    currency: "CHASE_UR",
    dining: 3, travel: 3, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantTypes: ["hotel", "rental_car"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 10 },
      { categories: ["travel"], merchantTypes: ["airline"], portalOnly: true, portalPrograms: ["chase_travel"], multiplier: 5 },
    ],
    notes: "3x broad travel and dining. Higher Chase Travel portal rates apply only when booked through Chase Travel."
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
      { categories: ["travel"], merchantBrands: ["southwest"], merchantTypes: ["airline"], multiplier: 2 },
    ],
    notes: "2x on Southwest and Rapid Rewards hotel/car partners."
  },
  "Southwest Rapid Rewards Priority": {
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["southwest"], merchantTypes: ["airline"], multiplier: 2 },
    ]
  },
  "Southwest Rapid Rewards Premier": {
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["southwest"], merchantTypes: ["airline"], multiplier: 2 },
    ]
  },
  // United
  "United Explorer": {
    currency: "UNITED_MILES", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["united"], merchantTypes: ["airline"], multiplier: 2 },
      { categories: ["travel"], merchantTypes: ["hotel"], directOnly: true, multiplier: 2 },
    ],
    notes: "2x on United, dining, and hotel stays booked directly."
  },
  "United Quest": {
    currency: "UNITED_MILES", dining: 3, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["united"], merchantTypes: ["airline"], multiplier: 3 },
      { categories: ["travel"], merchantTypes: ["hotel"], directOnly: true, multiplier: 2 },
    ]
  },
  "United Gateway": {
    currency: "UNITED_MILES", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["united"], merchantTypes: ["airline"], multiplier: 2 },
      { categories: ["travel"], merchantTypes: ["hotel"], directOnly: true, multiplier: 2 },
    ]
  },
  "United Club Infinite": {
    currency: "UNITED_MILES", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["united"], merchantTypes: ["airline"], multiplier: 4 },
      { categories: ["travel"], merchantTypes: ["hotel"], directOnly: true, multiplier: 2 },
    ]
  },
  // Marriott (Chase)
  "Marriott Bonvoy Boundless": {
    currency: "MARRIOTT_BONVOY",
    groceries: 3, gas: 3, dining: 3, "catch-all": 2,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["marriott"], merchantTypes: ["hotel"], directOnly: true, multiplier: 6 },
    ],
    notes: "6x at Marriott properties. 3x groceries/gas/dining. 2x all else."
  },
  "Marriott Bonvoy Bountiful": {
    currency: "MARRIOTT_BONVOY",
    dining: 3, gas: 3, groceries: 3, "catch-all": 2,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["marriott"], merchantTypes: ["hotel"], directOnly: true, multiplier: 6 },
    ]
  },
  "Marriott Bonvoy Bold": {
    currency: "MARRIOTT_BONVOY", "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["marriott"], merchantTypes: ["hotel"], directOnly: true, multiplier: 3 },
    ]
  },
  // IHG
  "IHG One Rewards Premier": {
    currency: "IHG_POINTS",
    travel: 5, dining: 3, gas: 3, "catch-all": 1,
    notes: "Up to 26x at IHG hotels. 5x travel. 3x dining/gas."
  },
  "IHG One Rewards Traveler": {
    currency: "IHG_POINTS", travel: 3, dining: 2, gas: 2, "catch-all": 1
  },
  // Hyatt
  "World of Hyatt": {
    currency: "HYATT_POINTS",
    dining: 2, transit: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["hyatt"], merchantTypes: ["hotel"], directOnly: true, multiplier: 4 },
    ],
    notes: "4x at Hyatt. 2x dining/transit/gym. 1x all else."
  },
  // Other Chase co-brands
  "Aeroplan": {
    currency: "AEROPLAN", travel: 3, dining: 2, "catch-all": 1,
    notes: "3x on Air Canada and Star Alliance flights. 2x dining."
  },
  "British Airways Visa Signature": {
    currency: "AVIOS", travel: 3, "catch-all": 1
  },
  "Aer Lingus Visa Signature": {
    currency: "AVIOS", travel: 3, "catch-all": 1
  },
  "Iberia Visa Signature": {
    currency: "AVIOS", travel: 3, "catch-all": 1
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
      { categories: ["travel"], merchantBrands: ["southwest"], merchantTypes: ["airline"], multiplier: 3 },
    ]
  },
  "Southwest Rapid Rewards Premier Business": {
    currency: "SOUTHWEST_RR", "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["southwest"], merchantTypes: ["airline"], multiplier: 2 },
    ]
  },
  "United Business": {
    currency: "UNITED_MILES", dining: 2, gas: 2, transit: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["united"], merchantTypes: ["airline"], multiplier: 2 },
      { categories: ["travel"], merchantTypes: ["hotel"], directOnly: true, multiplier: 2 },
    ]
  },
  "United Club Business": {
    currency: "UNITED_MILES", "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["united"], merchantTypes: ["airline"], multiplier: 2 },
      { categories: ["travel"], merchantTypes: ["hotel"], directOnly: true, multiplier: 2 },
    ]
  },
  "IHG One Rewards Premier Business": {
    currency: "IHG_POINTS", travel: 5, dining: 3, gas: 3, "catch-all": 1
  },
  "World of Hyatt Business": {
    currency: "HYATT_POINTS", travel: 4, dining: 2, transit: 2, "catch-all": 1
  },

  // ════════════════════════════════════════════════════════════
  // AMERICAN EXPRESS
  // ════════════════════════════════════════════════════════════
  "American Express Gold Credit Card": {
    currency: "AMEX_MR",
    dining: 4, groceries: 4, "catch-all": 1,
    caps: { groceries: 25000 },
    capPeriods: { groceries: "year" },
    bonusRules: [
      { categories: ["travel"], merchantTypes: ["airline"], multiplier: 3 },
      { categories: ["travel"], merchantTypes: ["airline"], portalOnly: true, portalPrograms: ["amex_travel"], multiplier: 3 },
    ],
    notes: "4x dining and groceries. 3x flights booked directly with airlines or via Amex Travel."
  },
  "The Platinum Card from American Express": {
    currency: "AMEX_MR",
    "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantTypes: ["airline"], multiplier: 5 },
      { categories: ["travel"], merchantTypes: ["hotel"], portalOnly: true, portalPrograms: ["amex_travel"], multiplier: 5 },
    ],
    notes: "5x on flights booked directly with airlines or via Amex Travel, plus prepaid hotels booked through Amex Travel."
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
      { categories: ["travel"], merchantBrands: ["delta"], merchantTypes: ["airline"], multiplier: 3 },
    ],
    notes: "3x on Delta purchases. 1x all else."
  },
  "Delta SkyMiles Platinum American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["delta"], merchantTypes: ["airline"], multiplier: 3 },
    ]
  },
  "Delta SkyMiles Gold American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, groceries: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["delta"], merchantTypes: ["airline"], multiplier: 2 },
    ]
  },
  "Delta SkyMiles Blue American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["delta"], merchantTypes: ["airline"], multiplier: 2 },
    ]
  },
  // Hilton
  "Hilton Honors American Express Card": {
    currency: "HILTON_HONORS",
    dining: 5, groceries: 5, gas: 5, "catch-all": 3,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["hilton"], merchantTypes: ["hotel"], directOnly: true, multiplier: 7 },
    ],
    notes: "7x at Hilton. 5x dining/groceries/gas. 3x all else."
  },
  "Hilton Honors American Express Surpass Card": {
    currency: "HILTON_HONORS",
    dining: 6, groceries: 6, gas: 6, transit: 6, "catch-all": 3,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["hilton"], merchantTypes: ["hotel"], directOnly: true, multiplier: 12 },
    ],
    notes: "12x at Hilton. 6x dining/groceries/gas/transit. 3x all else."
  },
  "Hilton Honors American Express Aspire Card": {
    currency: "HILTON_HONORS",
    dining: 7, "catch-all": 3,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["hilton"], merchantTypes: ["hotel"], directOnly: true, multiplier: 14 },
      { categories: ["travel"], merchantTypes: ["airline"], directOnly: true, multiplier: 7 },
    ],
    notes: "14x at Hilton. 7x flights/dining. 3x all else."
  },
  // Marriott (Amex)
  "Marriott Bonvoy Brilliant American Express Card": {
    currency: "MARRIOTT_BONVOY",
    dining: 3, groceries: 3, "catch-all": 2,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["marriott"], merchantTypes: ["hotel"], directOnly: true, multiplier: 6 },
      { categories: ["travel"], merchantTypes: ["airline"], directOnly: true, multiplier: 3 },
    ],
    notes: "6x at Marriott. 3x flights/dining/groceries. 2x all else."
  },
  "Marriott Bonvoy Bevy American Express Card": {
    currency: "MARRIOTT_BONVOY",
    dining: 4, "catch-all": 2,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["marriott"], merchantTypes: ["hotel"], directOnly: true, multiplier: 6 },
    ]
  },
  "Marriott Bonvoy American Express Card": {
    currency: "MARRIOTT_BONVOY", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["marriott"], merchantTypes: ["hotel"], directOnly: true, multiplier: 4 },
    ]
  },
  // Amex Business
  "The Business Platinum Card from American Express": {
    currency: "AMEX_MR", "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantTypes: ["airline"], multiplier: 5 },
      { categories: ["travel"], merchantTypes: ["hotel"], portalOnly: true, portalPrograms: ["amex_travel"], multiplier: 5 },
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
      { categories: ["travel"], merchantBrands: ["delta"], merchantTypes: ["airline"], multiplier: 3 },
    ]
  },
  "Delta SkyMiles Platinum Business American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["delta"], merchantTypes: ["airline"], multiplier: 3 },
    ]
  },
  "Delta SkyMiles Gold Business American Express Card": {
    currency: "DELTA_SKYMILES", dining: 2, "catch-all": 1,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["delta"], merchantTypes: ["airline"], multiplier: 2 },
    ]
  },
  "Hilton Honors American Express Business Card": {
    currency: "HILTON_HONORS",
    dining: 6, gas: 6, "catch-all": 3,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["hilton"], merchantTypes: ["hotel"], directOnly: true, multiplier: 12 },
    ]
  },
  "Marriott Bonvoy Business American Express Card": {
    currency: "MARRIOTT_BONVOY", dining: 4, gas: 4, "catch-all": 2,
    bonusRules: [
      { categories: ["travel"], merchantBrands: ["marriott"], merchantTypes: ["hotel"], directOnly: true, multiplier: 6 },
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
    dining: 3, groceries: 3, streaming: 3, "catch-all": 1
  },
  "Venture Rewards": {
    currency: "CAPITAL_ONE",
    "catch-all": 2,
    bonusRules: [
      { categories: ["travel"], merchantTypes: ["hotel", "rental_car"], portalOnly: true, portalPrograms: ["capital_one_travel"], multiplier: 5 },
    ],
    notes: "2x on everyday purchases. Higher travel bonuses require Capital One Travel portal bookings."
  },
  "Venture X Rewards": {
    currency: "CAPITAL_ONE",
    "catch-all": 2,
    bonusRules: [
      { categories: ["travel"], merchantTypes: ["hotel", "rental_car"], portalOnly: true, portalPrograms: ["capital_one_travel"], multiplier: 10 },
      { categories: ["travel"], merchantTypes: ["airline"], portalOnly: true, portalPrograms: ["capital_one_travel"], multiplier: 5 },
    ],
    notes: "10x hotels and rental cars plus 5x flights through Capital One Travel. 2x elsewhere."
  },
  "Quicksilver Cash Rewards": { currency: "CASH", "catch-all": 1.5 },
  "QuicksilverOne Cash Rewards": { currency: "CASH", "catch-all": 1.5 },
  "VentureOne Rewards": {
    currency: "CAPITAL_ONE",
    "catch-all": 1.25,
    bonusRules: [
      { categories: ["travel"], merchantTypes: ["hotel", "rental_car"], portalOnly: true, portalPrograms: ["capital_one_travel"], multiplier: 5 },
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
    capPeriods: { "highest-spend": "statement" }
  },
  "Citi Strata Premier Card": {
    currency: "CITI_TYP",
    dining: 3, groceries: 3, gas: 3, travel: 3, "catch-all": 1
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
    currency: "AA_AADVANTAGE", travel: 2, dining: 2, gas: 2, "catch-all": 1
  },
  "American Airlines AAdvantage MileUp Card": {
    currency: "AA_AADVANTAGE", travel: 2, groceries: 2, "catch-all": 1
  },
  "Citi / AAdvantage Executive World Elite Mastercard": {
    currency: "AA_AADVANTAGE", travel: 4, "catch-all": 1
  },
  "Citi / AAdvantage Globe Mastercard": {
    currency: "AA_AADVANTAGE", travel: 3, "catch-all": 1
  },
  "Citi / AAdvantage Business World Elite Mastercard": {
    currency: "AA_AADVANTAGE", travel: 2, dining: 2, gas: 2, "catch-all": 1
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
    notes: "5% rotating quarterly categories (up to $1,500/quarter, activation required). 1% all else. First-year cashback match doubles all rewards."
  },
  "Discover it Student Cash Back": {
    currency: "CASH", "catch-all": 1,
    rotating: 5,
    caps: { rotating: 1500 },
    capPeriods: { rotating: "quarter" },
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
    capPeriods: { rotating: "quarter" }
  },

  // ════════════════════════════════════════════════════════════
  // BANK OF AMERICA
  // ════════════════════════════════════════════════════════════
  "Bank of America Customized Cash Rewards credit card": {
    currency: "CASH",
    groceries: 2, wholesale_clubs: 2, "catch-all": 1,
    "highest-spend": 3,
    caps: { "highest-spend": 2500 },
    capPeriods: { "highest-spend": "quarter" },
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
    currency: "ALASKA_MILES", travel: 3, "catch-all": 1,
    notes: "3x on Alaska Airlines. 1x all else."
  },
  "Free Spirit Travel More World Elite Mastercard": {
    currency: "CASH", travel: 3, "catch-all": 1
  },
  // BofA Business
  "Business Advantage Customized Cash Rewards Mastercard": {
    currency: "CASH", "highest-spend": 3, "catch-all": 1,
    caps: { "highest-spend": 50000 },
    capPeriods: { "highest-spend": "year" },
    notes: "3% on chosen category. 2% dining. 1% all else."
  },
  "Business Advantage Unlimited Cash Rewards Mastercard": {
    currency: "CASH", "catch-all": 1.5
  },
  "Business Advantage Travel Rewards World Mastercard": {
    currency: "BOFA_POINTS", "catch-all": 1.5
  },
  "Alaska Airlines Visa Business card": {
    currency: "ALASKA_MILES", travel: 3, "catch-all": 1
  },

  // ════════════════════════════════════════════════════════════
  // BARCLAYS
  // ════════════════════════════════════════════════════════════
  "JetBlue Plus Card": {
    currency: "JETBLUE_POINTS",
    travel: 6, dining: 2, gas: 2, groceries: 2, "catch-all": 1,
    notes: "6x on JetBlue. 2x dining/gas/groceries. 1x all."
  },
  "JetBlue Card": {
    currency: "JETBLUE_POINTS", travel: 3, dining: 2, groceries: 2, "catch-all": 1
  },
  "JetBlue Business Card": {
    currency: "JETBLUE_POINTS", travel: 6, dining: 2, gas: 2, "catch-all": 1
  },
  "AAdvantage Aviator Red World Elite Mastercard": {
    currency: "AA_AADVANTAGE", travel: 2, "catch-all": 1
  },
  "AAdvantage Aviator Silver World Elite Mastercard": {
    currency: "AA_AADVANTAGE", travel: 2, "catch-all": 1
  },
  "AAdvantage Aviator Business Mastercard": {
    currency: "AA_AADVANTAGE", travel: 2, "catch-all": 1
  },
  "Wyndham Rewards Earner Card": {
    currency: "WYNDHAM", travel: 3, gas: 2, groceries: 2, "catch-all": 1
  },
  "Wyndham Rewards Earner Plus Card": {
    currency: "WYNDHAM", travel: 6, gas: 2, groceries: 2, "catch-all": 1
  },
  "Wyndham Rewards Earner Business Card": {
    currency: "WYNDHAM", travel: 8, "catch-all": 1
  },
  "Choice Privileges Select Mastercard": {
    currency: "CASH", travel: 3, "catch-all": 1
  },
  "Choice Privileges Mastercard": {
    currency: "CASH", travel: 2, "catch-all": 1
  },
  "Hawaiian Airlines World Elite Mastercard": {
    currency: "CASH", travel: 3, dining: 2, gas: 2, "catch-all": 1
  },
  "Hawaiian Airlines Business Mastercard": {
    currency: "CASH", travel: 3, "catch-all": 1
  },
  "Frontier Airlines World Mastercard": {
    currency: "CASH", travel: 3, "catch-all": 1
  },
  "Carnival World Mastercard": { currency: "CASH", travel: 2, "catch-all": 1 },
  "Holland America Line Rewards Visa Card": { currency: "CASH", travel: 2, "catch-all": 1 },
  "Princess Cruises Rewards Visa Card": { currency: "CASH", travel: 2, "catch-all": 1 },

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
      { categories: ["travel"], merchantTypes: ["hotel"], multiplier: 5 },
      { categories: ["travel"], merchantTypes: ["airline"], multiplier: 4 },
    ],
    notes: "5x hotels, 4x airlines and air carriers, and 3x other travel plus dining/gas/transit/streaming."
  },
  "Wells Fargo Reflect Card": {
    currency: "CASH", "catch-all": 1,
    notes: "0% intro APR card. No rewards program."
  },
  "Bilt World Elite Mastercard": {
    currency: "BILT",
    dining: 3, travel: 2, "catch-all": 1
  },
  // Wells Fargo Business
  "Signify Business Cash Card by Wells Fargo": {
    currency: "CASH", "catch-all": 2
  },

  // ════════════════════════════════════════════════════════════
  // US BANK
  // ════════════════════════════════════════════════════════════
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
    "highest-spend": 5,
    caps: { "highest-spend": 2000 },
    capPeriods: { "highest-spend": "quarter" },
    notes: "5% on two chosen categories (up to $2k/quarter combined). 2% on one chosen category. 1% all else."
  },
  "U.S. Bank Shopper Cash Rewards Visa Signature Card": {
    currency: "CASH", online_shopping: 3, gas: 2, dining: 2, "catch-all": 1,
    notes: "Up to 6% on first chosen store. 3% on eligible online/in-app purchases. 2% gas/dining."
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
  "Max Cash Preferred Card": { currency: "CASH", "highest-spend": 5, "catch-all": 1, caps: { "highest-spend": 2000 }, capPeriods: { "highest-spend": "quarter" }, notes: "5% on two chosen categories (up to $2k/quarter). 1% all else." },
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
  "X1 Card": { currency: "CASH", "catch-all": 2, notes: "2x-4x on purchases depending on referrals and tier." },
  "Sofi Credit Card": { currency: "CASH", "catch-all": 2, notes: "2% on all purchases when redeemed into SoFi Money or Invest accounts." },
  "BlockFi Rewards Visa Signature Card": { currency: "CASH", "catch-all": 1.5, notes: "1.5% back in crypto. Card discontinued but existing holders may still use it." },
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
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(credit card|card)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCatalogCardKey(name) {
  if (REWARDS_CATALOG[name]) return name;

  const normalizedName = normalizeCatalogCardName(name);
  if (!normalizedName) return null;

  const alias = CARD_CATALOG_ALIASES[normalizedName];
  if (alias && REWARDS_CATALOG[alias]) return alias;

  const catalogKeys = Object.keys(REWARDS_CATALOG);
  const exactNormalized = catalogKeys.find((key) => normalizeCatalogCardName(key) === normalizedName);
  if (exactNormalized) return exactNormalized;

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

  const resolveMultiplier = (cardRules, cat, catalogKey) => {
    let isFlexible = false;
    let potentialMax = null;
    let base = cardRules["catch-all"] || 1;
    let multiplier = cardRules[cat];
    let currency = cardRules.currency || "CASH";
    let capDetails = { cap: null, capPeriod: null };
    let capKey = null;

    // Check OTA Config for active rotating categories
    if (cardRules.rotating && catalogKey) {
      try {
        const otaData = localStorage.getItem("ota_rotating_categories");
        if (otaData) {
          const parsedOta = JSON.parse(otaData);
          const activeCategories = parsedOta[catalogKey];
          if (Array.isArray(activeCategories) && activeCategories.includes(cat)) {
            multiplier = cardRules.rotating;
            capDetails = resolveCapDetails(cardRules, "rotating");
            capKey = "rotating";
          }
        }
      } catch {
        // Ignore parse error
      }
    }

    if (cardRules["highest-spend"]) {
      isFlexible = true;
      potentialMax = cardRules["highest-spend"];
      // FIX: Use catch-all base for sorting — the max is conditional on being
      // the user's SINGLE highest spend category, which we cannot verify client-side.
      if (!multiplier) multiplier = base;
      capDetails = resolveCapDetails(cardRules, "highest-spend");
      capKey = "highest-spend";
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

    // Calculate effective yield based on point valuation
    const activeCPP = customValuations[currency] !== undefined ? customValuations[currency] : (VALUATIONS[currency] || 1.0);
    const effectiveYield = parseFloat((multiplier * activeCPP).toFixed(2));

    return {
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
      rotating: cardRules.rotating || null,
      mobileWallet: cardRules.mobileWallet || null,
      merchantBrand: merchantProfile.merchantBrand,
      merchantType: merchantProfile.merchantType,
      travelPortalBrand: merchantProfile.travelPortalBrand,
    };
  };

  const match = resolveCatalogCardKey(name);
  if (match) {
    return resolveMultiplier(REWARDS_CATALOG[match], category, match);
  }

  // Flat-rate fallback heuristics — flat cards earn their rate on ALL categories
  const lowerName = name.toLowerCase();
  if (lowerName.includes("double") || lowerName.includes("active cash") || lowerName.includes("fidelity") || lowerName.includes("apple")) {
    return { multiplier: 2, effectiveYield: 2.0, isFlexible: false, potentialMax: null, base: 2, currency: "CASH", cap: null, capPeriod: null, capKey: category, cpp: 1.0, notes: null, rotating: null, mobileWallet: null };
  }
  if (lowerName.includes("quicksilver") || lowerName.includes("unlimited") || lowerName.includes("freedom") || lowerName.includes("everyday")) {
    return { multiplier: 1.5, effectiveYield: 1.5, isFlexible: false, potentialMax: null, base: 1.5, currency: "CASH", cap: null, capPeriod: null, capKey: category, cpp: 1.0, notes: null, rotating: null, mobileWallet: null };
  }

  // Global floor is 1%
  return { multiplier: 1, effectiveYield: 1.0, isFlexible: false, potentialMax: null, base: 1, currency: "CASH", cap: null, capPeriod: null, capKey: category, cpp: 1.0, notes: UNKNOWN_CARD_REWARDS_NOTE, rotating: null, mobileWallet: null };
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

  const scored = cards.map(card => {
    const rewardInfo = getCardMultiplier(card.name, category, customValuations, options);
    let finalYield = rewardInfo.effectiveYield;
    const offerBoost = getBestRewardOfferBoost({
      offers: options?.activeOffers,
      card,
      category,
      merchantName:
        options?.merchantName ||
        options?.merchantIdentity?.merchantName ||
        options?.merchantIdentity?.merchantBrand ||
        "",
      spendAmount,
      referenceDate: options?.referenceDate,
    });
    if (rewardInfo.cap) {
      const capKeys = [rewardInfo.capKey, category, options?.merchantIdentity?.rewardCategory].filter(Boolean);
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
  });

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
  builtInVersion: "2026.05.07",
  builtInReviewedAt: "2026-05-07T00:00:00.000Z",
  freshnessWindowDays: 7,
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

export function getRewardsCatalogMetadata(referenceDate = new Date()) {
  const otaVersion = readCatalogStorage("ota_catalog_version");
  const otaSyncedAt = readCatalogStorage("ota_catalog_synced_at");
  const otaReviewedAt = readCatalogStorage("ota_catalog_reviewed_at");
  const failedAt = readCatalogStorage("ota_catalog_sync_failed_at");
  const effectiveReviewedAt = otaReviewedAt || otaSyncedAt || REWARDS_CATALOG_METADATA.builtInReviewedAt;
  const ageDays = daysSinceCatalogDate(effectiveReviewedAt, referenceDate);
  const isRuntimeCatalog = Boolean(otaSyncedAt);
  const status =
    ageDays == null
      ? failedAt ? "offline" : "unknown"
      : ageDays <= 1
        ? "fresh"
        : ageDays <= REWARDS_CATALOG_METADATA.freshnessWindowDays
          ? "current"
          : "stale";

  const label =
    status === "fresh"
      ? "Fresh catalog"
      : status === "current"
        ? `${ageDays}d old`
        : status === "stale"
          ? "Catalog stale"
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
    isStale: status === "stale",
    label,
    detail:
      status === "stale"
        ? "Refresh rewards rules before relying on a large purchase recommendation."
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
export function injectOTACatalog(newCatalog, newValuations) {
  if (newCatalog) REWARDS_CATALOG = { ...REWARDS_CATALOG, ...newCatalog };
  if (newValuations) VALUATIONS = { ...VALUATIONS, ...newValuations };
}
