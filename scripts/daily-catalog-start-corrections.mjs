// Limits that official card pages state and the catalog in this repository does not record. The first
// daily catalog carries them, so the daily check finds the limit it reads already on the row.
//
// The catalog compiled into the app stays as it is: its rates are bound to the evidence receipt of that
// exact catalog, and the app does not use them without a checked date from the daily catalog.

const airline = (multiplier) => ({
  categories: ["travel"], merchantTypes: ["airline"], portalOnly: true, portalPrograms: ["capital_one_travel"], multiplier,
});

/** `was` is what the correction replaces. A field set to undefined is removed. */
export const DAILY_START_CORRECTIONS = Object.freeze({
  "Ink Business Preferred": {
    sourceUrl: "https://creditcards.chase.com/small-business-credit-cards/ink-business-preferred",
    observedAt: "2026-12-26",
    quote: "Earn 3 points per $1 on the first $150,000 spent in combined purchases in the following categories each account anniversary year.",
    was: { travel: 3, caps: undefined, capPeriods: undefined },
    now: { caps: { travel: 150000 }, capPeriods: { travel: "year" } },
  },
  "American Express Business Gold Card": {
    sourceUrl: "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/american-express-business-gold-card-amex/",
    observedAt: "2026-12-26",
    quote: "4X points are earned on the first $150,000 in combined purchases each calendar year.",
    was: { "highest-spend": 4, caps: undefined, capPeriods: undefined },
    now: { caps: { "highest-spend": 150000 }, capPeriods: { "highest-spend": "year" } },
  },
  "Venture X Business": {
    sourceUrl: "https://www.capitalone.com/small-business/credit-cards/venture-x-business/",
    observedAt: "2026-12-26",
    quote: "Book through Capital One Business Travel to earn 10X miles on hotels and rentals cars, and 5X miles on flights and vacation rentals.",
    was: { travel: 5, bonusRules: undefined, notes: undefined },
    now: {
      travel: undefined,
      bonusRules: [{ ...airline(10), merchantTypes: ["hotel", "rental_car"] }, airline(5)],
      notes: "10x on hotels and rental cars and 5x on flights, only when booked through Capital One Business Travel. 2x on every other purchase, including travel booked elsewhere. The 5x portal rate on vacation rentals is not automatically modeled.",
    },
  },
  "Citi Prestige Card": {
    sourceUrl: "https://www.cardbenefits.citi.com/-/media/CPP/Files/LegalDocs/TermsAndConditions/PID90_128_Prestige_CRE371_TandC_0126_tagged.pdf",
    observedAt: "2026-12-26",
    quote: "3 ThankYou Points for each $1 spent on purchases at hotels, identified by Merchant Category Code",
    was: { travel: 3, bonusRules: [{ categories: ["travel"], merchantTypes: ["airline", "travel_agency"], multiplier: 5 }] },
    now: {
      travel: undefined,
      bonusRules: [
        { categories: ["travel"], merchantTypes: ["airline", "travel_agency"], multiplier: 5 },
        { categories: ["travel"], merchantTypes: ["hotel"], multiplier: 3 },
      ],
      notes: "Closed to new applicants; modeled for existing holders. 5x at airlines, travel agencies, and restaurants; 3x at hotels and cruise lines; 1x otherwise. Other travel, including cruise lines, is modeled at 1x because the category schema cannot isolate cruise lines. No welcome offer.",
    },
  },
});

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/** The cards with the recorded limits. A correction whose card has moved on is an error, never applied blindly. */
export function correctedStartCards(cards, corrections = DAILY_START_CORRECTIONS) {
  const corrected = { ...cards };
  for (const [name, { sourceUrl, was, now }] of Object.entries(corrections)) {
    const card = cards[name];
    if (card?.source !== sourceUrl || Object.entries(was).some(([field, value]) => !same(card[field], value))) {
      throw new Error(`daily_start_correction_outdated:${name}`);
    }
    corrected[name] = Object.fromEntries(Object.entries({ ...card, ...now }).filter(([, value]) => value !== undefined));
  }
  return corrected;
}
